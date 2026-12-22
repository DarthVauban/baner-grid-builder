import { pool } from '../../../db/pool.js';
import { AppError } from '../../../lib/app-error.js';
import { getUserToolAccess } from '../../access/access.service.js';
import { titleOf } from './catalog-selection.domain.js';
import { horoshopPhotoService, targetKey } from './photo.service.js';
import {
  buildSelectionCatalog, checkSize, filteredKeys, resolveSelectionEntries, selectionCounts,
  selectionItems, selectionToolIds, targetId
} from './selections.domain.js';

export async function transaction(run) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await run(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

export async function selectionUserTools(db, userId) {
  const { rows: [user] } = await db.query("SELECT id, role, two_factor_enabled FROM users WHERE status = 'approved' AND id = $1", [userId]);
  if (!user) return [];
  return getUserToolAccess({ id: user.id, role: user.role, twoFactorEnabled: user.two_factor_enabled }, db);
}

async function context(db, userId, tool) {
  const tools = await selectionUserTools(db, userId);
  if (!tools.includes('horoshop_selections') || (tool && !tools.includes(selectionToolIds[tool]))) {
    throw new AppError(403, 'TOOL_ACCESS_DENIED', 'Немає доступу до вибірок або вибраного інструмента.');
  }
  const connection = await horoshopPhotoService.connection(db);
  return { db, userId, connection, tools };
}

async function catalog({ db, connection }, ids) {
  const values = [connection.id, connection.generation];
  if (ids && !ids.length) return buildSelectionCatalog([], []);
  const scope = ids?.length ? ids.map((id) => '$' + values.push(id)).join(', ') : '';
  const fields = `id, sku, titles, visible, availability, has_photos, created_at, horoshop_created_at, stickers,
    source_data -> 'export_to_marketplace' AS marketplaces, source_data ? 'export_to_marketplace' AS has_marketplaces`;
  const where = 'connection_id = $1 AND generation = $2 AND active = TRUE';
  const { rows: products } = await db.query(`SELECT ${fields}, primary_image_url, brand, category_external_id
    FROM search_horoshop_products WHERE ${where} ${scope ? `AND id IN (${scope})` : ''} ORDER BY sku, id`, values);
  const { rows: variants } = await db.query(`SELECT ${fields}, product_id, image_url
    FROM search_horoshop_modifications WHERE ${where} ${scope ? `AND product_id IN (${scope})` : ''} ORDER BY sku, id`, values);
  return buildSelectionCatalog(products, variants);
}

function scopeOf(rows) {
  if (rows.some((row) => row.mode === 'dynamic')) return undefined;
  const ids = new Set(rows.flatMap((row) => row.included.map((key) => key.split(':')[0])));
  return ids.size > 5000 ? undefined : [...ids];
}

async function accessible({ db, connection, userId }, id, { lock = false, ownerOnly = false } = {}) {
  if (lock) await db.query('SELECT id FROM search_horoshop_selections WHERE id = $1 FOR UPDATE', [id]);
  const values = [connection.id, connection.generation, userId];
  const clause = id ? 'AND s.id = $4' : '';
  if (id) values.push(id);
  const { rows } = await db.query(`SELECT s.*, m.pinned, m.opened_at, u.name AS owner_name
    FROM search_horoshop_selections s
    JOIN search_horoshop_selection_members m ON m.selection_id = s.id
    JOIN users u ON u.id = s.owner_id
    WHERE s.connection_id = $1 AND s.generation = $2 AND m.user_id = $3 ${clause}
    ORDER BY m.pinned DESC, s.created_at DESC, s.id`, values);
  if (!id) return rows;
  if (!rows.length) throw new AppError(404, 'SELECTION_NOT_FOUND', 'Вибірка недоступна або її видалено.');
  if (ownerOnly && rows[0].owner_id !== userId) {
    throw new AppError(403, 'SELECTION_OWNER_ONLY', 'Лише власник може змінювати цю вибірку.');
  }
  return rows[0];
}

function summary(row, userId, items) {
  return {
    id: row.id, name: row.name, revision: row.revision, mode: row.mode,
    owner: row.owner_name, owned: userId === row.owner_id, pinned: row.pinned === true,
    isNew: !row.opened_at, createdAt: row.created_at, updatedAt: row.updated_at,
    unavailableCount: row.mode === 'fixed' ? row.included.length - items.length : 0,
    ...selectionCounts(items)
  };
}

async function list(userId) {
  const ctx = await context(pool, userId);
  const rows = await accessible(ctx);
  const data = await catalog(ctx, scopeOf(rows));
  return rows.map((row) => summary(row, userId, selectionItems(row, data)));
}

async function options(userId) {
  const ctx = await context(pool, userId);
  const data = await catalog(ctx);
  const items = [...data.targetsById.values()];
  const unique = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'uk'));
  const { rows } = await pool.query(`SELECT external_id, titles FROM search_horoshop_categories
    WHERE connection_id = $1 AND generation = $2 AND active = TRUE`, [ctx.connection.id, ctx.connection.generation]);
  return {
    categories: rows.map((row) => ({ value: row.external_id, label: titleOf(row.titles, row.external_id) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'uk')),
    brands: unique(items.map((item) => item.brand)), availability: unique(items.map((item) => item.availability)),
    stickers: unique(items.flatMap((item) => item.stickers))
  };
}

async function members(ctx, id) {
  const { rows } = await ctx.db.query(`SELECT u.id, u.name FROM users u
    JOIN search_horoshop_selection_members m ON u.id = m.user_id
    WHERE m.selection_id = $1 AND u.id <> $2 ORDER BY u.name`, [id, ctx.userId]);
  return rows;
}

async function detail(userId, id, { opened = false } = {}) {
  const ctx = await context(pool, userId);
  const row = await accessible(ctx, id);
  const data = await catalog(ctx, scopeOf([row]));
  const items = selectionItems(row, data);
  if (opened) {
    await markOpened(ctx, id);
    row.opened_at = new Date();
  }
  return { ...summary(row, userId, items), filters: row.filters, items,
    sharedWith: row.owner_id === userId ? await members(ctx, id) : [] };
}

async function markOpened({ db, userId }, id) {
  await db.query(`UPDATE search_horoshop_selection_members SET opened_at = NOW()
    WHERE selection_id = $1 AND user_id = $2 AND opened_at IS NULL`, [id, userId]);
}

async function additions(ctx, data, input) {
  const { keys, ambiguous, unmatched } = resolveSelectionEntries(data, input.entries);
  for (const target of input.targets || []) {
    const key = targetId(target);
    if (data.targetsById.has(key)) keys.push(key);
    else if (!target.modificationId && data.groups.has(target.productId)) {
      keys.push(...data.groups.get(target.productId).map(targetId));
    } else throw new AppError(409, 'SELECTION_STALE', 'Склад каталогу змінився. Оновіть попередній перегляд.');
  }
  for (const id of input.sourceIds || []) {
    const source = await accessible(ctx, id);
    keys.push(...selectionItems(source, data).map(targetId));
  }
  if (input.photoSelectionId) {
    if (!ctx.tools.includes('horoshop_photo_parser')) throw new AppError(403, 'TOOL_ACCESS_DENIED', 'Немає доступу до фото.');
    const photo = await horoshopPhotoService.assertSelection(input.photoSelectionId, ctx.connection, { db: ctx.db });
    if (photo.created_by !== ctx.userId) throw new AppError(404, 'SELECTION_NOT_FOUND', 'Вибірка фото недоступна.');
    const targets = await horoshopPhotoService.selectionTargetRows(ctx.db, photo.id, ctx.connection);
    for (const item of targets.sort((a, b) => a.sort_order - b.sort_order)) {
      if (data.targetsById.has(item.key)) keys.push(item.key);
    }
  }
  return { keys, ambiguous, unmatched };
}

async function preview(userId, input) {
  const ctx = await context(pool, userId);
  const data = await catalog(ctx);
  const { keys, ambiguous, unmatched } = await additions(ctx, data, input);
  const base = input.previewEditId ? await accessible(ctx, input.previewEditId, { ownerOnly: true }) : null;
  const items = selectionItems({ mode: 'dynamic', filters: input.filters,
    included: [...(base?.included || []), ...keys],
    excluded: [...(base?.excluded || []), ...(input.exclude || []).map(targetId)] }, data);
  return { items, ambiguous, unmatched, ...selectionCounts(items) };
}

function assertRevision(row, revision) {
  if (row.revision !== revision) throw new AppError(409, 'SELECTION_CHANGED', 'Вибірку вже змінено. Оновіть її та повторіть дію.');
}

async function save(userId, input, id) {
  return transaction(async (db) => {
    const ctx = await context(db, userId);
    const current = id ? await accessible(ctx, id, { lock: true, ownerOnly: true }) : null;
    if (current) assertRevision(current, input.revision);
    const mode = current?.mode || input.mode;
    const filters = input.filters ?? current?.filters;
    if (mode === 'dynamic' && !filters) {
      throw new AppError(422, 'SELECTION_FILTERS_REQUIRED', 'Укажіть фільтри для динамічної вибірки.');
    }
    const needsFullCatalog = input.filters || input.entries?.length || input.sourceIds?.length || input.photoSelectionId || current?.mode === 'dynamic';
    const ids = new Set([...(current?.mode === 'fixed' ? scopeOf([current]) : []), ...(input.targets || []).map((item) => item.productId)]);
    const data = await catalog(ctx, needsFullCatalog ? undefined : [...ids]);
    const { keys, ambiguous, unmatched } = await additions(ctx, data, input);
    if (ambiguous.length || unmatched.length) {
      throw new AppError(422, 'SELECTION_UNRESOLVED', 'Спочатку уточніть збіги у попередньому перегляді.', { ambiguous, unmatched });
    }
    const included = new Set(current?.included || []);
    const excluded = new Set(current?.excluded || []);
    if (mode === 'fixed') keys.push(...filteredKeys(data, input.filters));
    for (const key of keys) {
      included.add(key);
      excluded.delete(key);
    }
    for (const target of input.exclude || []) {
      const key = targetId(target);
      included.delete(key);
      if (mode === 'dynamic') excluded.add(key);
    }
    const items = selectionItems({ mode, filters, included, excluded }, data);
    checkSize(Math.max(items.length, included.size, excluded.size));
    if (mode === 'fixed' && !included.size && !current) {
      throw new AppError(422, 'SELECTION_EMPTY', 'Виберіть хоча б одну позицію.');
    }
    const fields = [input.name ?? current.name, mode === 'dynamic' ? JSON.stringify(filters) : null,
      JSON.stringify([...included]), JSON.stringify([...excluded])];
    if (current) {
      await db.query(`UPDATE search_horoshop_selections SET name = $1, filters = $2::jsonb,
        included = $3::jsonb, excluded = $4::jsonb, revision = revision + 1, updated_at = NOW() WHERE id = $5`, [...fields, id]);
    } else {
      const result = await db.query(`INSERT INTO search_horoshop_selections
        (name, filters, included, excluded, mode, owner_id, connection_id, generation)
        VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5, $6, $7, $8) RETURNING id`,
      [...fields, mode, userId, ctx.connection.id, ctx.connection.generation]);
      id = result.rows[0].id;
      await db.query('INSERT INTO search_horoshop_selection_members (selection_id, user_id) VALUES ($1, $2)', [id, userId]);
    }
    return summary(await accessible(ctx, id), userId, items);
  });
}

async function share(userId, id, input) {
  return transaction(async (db) => {
    const ctx = await context(db, userId);
    await accessible(ctx, id, { lock: true, ownerOnly: true });
    if (input.email) {
      const { rows: [recipient] } = await db.query(`SELECT id FROM users WHERE LOWER(email) = LOWER($1)
        AND status = 'approved' AND id <> $2`, [input.email, userId]);
      if (!recipient || !(await selectionUserTools(db, recipient.id)).includes('horoshop_selections')) {
        throw new AppError(422, 'SELECTION_RECIPIENT', 'Перевірте адресу та доступ користувача до інструмента вибірок.');
      }
      await db.query(`INSERT INTO search_horoshop_selection_members (selection_id, user_id)
        VALUES ($1, $2) ON CONFLICT (selection_id, user_id) DO NOTHING`, [id, recipient.id]);
    } else {
      await db.query(`DELETE FROM search_horoshop_selection_members
        WHERE selection_id = $1 AND user_id = $2 AND user_id <> $3`, [id, input.revokeUserId, userId]);
    }
    return { sharedWith: await members(ctx, id) };
  });
}

async function remove(userId, id, revision) {
  return transaction(async (db) => {
    const ctx = await context(db, userId);
    const row = await accessible(ctx, id, { lock: true, ownerOnly: true });
    assertRevision(row, revision);
    await db.query('DELETE FROM search_horoshop_selections WHERE id = $1', [id]);
    return { deleted: true };
  });
}

async function pin(userId, id, pinned) {
  const ctx = await context(pool, userId);
  await accessible(ctx, id);
  await pool.query('UPDATE search_horoshop_selection_members SET pinned = $1 WHERE selection_id = $2 AND user_id = $3',
    [pinned, id, userId]);
  return { pinned };
}

export function parameterContext(userId, db = pool) {
  return context(db, userId, 'parameters');
}

export async function parameterSelection(userId, id, { withItems = true } = {}) {
  const ctx = await context(pool, userId, 'parameters');
  const row = await accessible(ctx, id);
  const info = { connection: ctx.connection, id, revision: row.revision, name: row.name };
  if (!withItems) return info;
  const data = await catalog(ctx, scopeOf([row]));
  const items = selectionItems(row, data);
  checkSize(items.length);
  return { ...info, items };
}

async function apply(userId, id, tool, fresh = false) {
  return transaction(async (db) => {
    const ctx = await context(db, userId, tool);
    const row = await accessible(ctx, id, { lock: true });
    await markOpened(ctx, id);
    if (tool === 'photos' && !fresh) {
      const existing = await db.query(`SELECT id FROM search_horoshop_photo_selections
        WHERE global_selection_id = $1 AND created_by = $2`, [id, userId]);
      if (existing.rows.length) return { photoSelectionId: existing.rows[0].id, resumed: true };
    }
    const data = await catalog(ctx, scopeOf([row]));
    const items = selectionItems(row, data);
    if (!items.length) throw new AppError(422, 'SELECTION_EMPTY', 'У вибірці немає доступних позицій.');
    checkSize(items.length);
    if (tool === 'parameters') {
      return { selectionId: id, revision: row.revision, ...selectionCounts(items) };
    }
    if (tool !== 'photos') {
      const parents = new Map(items.map((item) => [item.productId, item.productSku]));
      return { productIds: [...parents.keys()], articles: [...parents.values()], ...selectionCounts(items) };
    }
    if (fresh) {
      // Keep the old queue private and intact when the user requests a new snapshot.
      await db.query(`UPDATE search_horoshop_photo_selections SET global_selection_id = NULL
        WHERE global_selection_id = $1 AND created_by = $2`, [id, userId]);
    }
    const suffix = fresh ? ' · ' + new Intl.DateTimeFormat('uk-UA', {
      dateStyle: 'short', timeStyle: 'medium', timeZone: 'Europe/Kyiv'
    }).format(new Date()) : '';
    const selectionId = await horoshopPhotoService.insertSelection(db, ctx.connection, {
      name: row.name.slice(0, 160 - suffix.length) + suffix, userId, globalSelectionId: id, inputLines: items.map((item) => item.sku),
      resolution: { ambiguous: [], unmatched: [], matched: items.map((item) => ({
        targetKey: targetKey(item.productId, item.modificationId), input: item.sku, matchedBy: 'manual',
        target: { productId: item.productId, modificationId: item.modificationId }
      })) }
    });
    return { photoSelectionId: selectionId, resumed: false };
  });
}

export const horoshopSelections = { list, options, preview, save, detail, share, remove, pin, apply };
