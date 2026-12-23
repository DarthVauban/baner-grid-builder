import { pool } from '../../../db/pool.js';
import { AppError } from '../../../lib/app-error.js';
import { decryptHoroshopCredentials } from './credential-cipher.js';
import { HoroshopClient, horoshopCatalogExportPageSize } from './horoshop.client.js';
import { horoshopCatalogService } from './catalog.service.js';
import { HoroshopProductFieldsOperationsRepository } from './product-fields-operations.repository.js';
import { readRegistry } from './parameter-registry.service.js';
import { customAlias } from './parameter-keys.js';
import { parameterSelection } from './selections.service.js';
import { isColor } from './parameter-fill.domain.js';
import { describeParameters, indexOffers, parameterPayload, parameterTarget, validateChanges } from './parameters.domain.js';

const pageSize = 25;
const unavailable = () => new AppError(409, 'PARAMETERS_EXPIRED', 'Перегляд недоступний, застарів або вже використаний. Підготуйте новий.');
const stale = () => new AppError(409, 'PARAMETERS_SELECTION_CHANGED', 'Вибірку змінено. Застосуйте її повторно.');
const remoteFailure = () => new AppError(502, 'PARAMETERS_EXPORT', 'Не вдалося прочитати параметри з Хорошопа. Перевірте підключення.');
const lock = new HoroshopProductFieldsOperationsRepository();
const autoColor = (change) => !change.manual && isColor(change);
const changed = ({ before, value }) => before !== value;

async function localValues(connection, items) {
  if (!items.length) return new Map();
  const ids = [...new Set(items.map((item) => item.productId))];
  const params = [connection.id, connection.generation, ...ids];
  const scope = ids.map((_, index) => '$' + (index + 3)).join(', ');
  const where = 'connection_id = $1 AND generation = $2 AND active = TRUE';
  const { rows } = await pool.query(`SELECT product_id, id, source_data, attributes AS characteristics
    FROM search_horoshop_modifications WHERE ${where} AND product_id IN (${scope})`, params);
  if (items.some((row) => !row.modificationId)) {
    const parents = await pool.query(`SELECT id AS product_id, source_data, characteristics
      FROM search_horoshop_products WHERE ${where} AND id IN (${scope})`, params);
    rows.push(...parents.rows);
  }
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.product_id)) groups.set(row.product_id, new Map());
    groups.get(row.product_id).set(row.id ?? null, { characteristics: row.characteristics, ...row.source_data });
  }
  return groups;
}

function selectTargets(selection, changes, revision) {
  if (selection.revision !== revision) throw stale();
  const ids = new Set(changes.map(parameterTarget));
  const items = selection.items.filter((item) => ids.has(parameterTarget(item)));
  if (items.length !== ids.size || changes.some((entry) => !items.some((item) =>
    parameterTarget(entry) === parameterTarget(item) && entry.sku === item.sku &&
    (!entry.productSku || entry.productSku === item.productSku)))) throw stale();
  return items;
}

async function readOffers({ client, token }, items, full) {
  if (!items.length) return new Map();
  const wanted = new Set(items.map((item) => item.sku));
  if (wanted.size !== items.length) throw stale();
  const products = [];
  let offset = 0;
  try {
    do {
      const result = await client.exportCatalog(token, offset, horoshopCatalogExportPageSize, [...wanted],
        full ? {} : { includedParams: ['color', 'characteristics'] });
      products.push(...result.products);
      if (result.nextOffset !== null && (result.nextOffset <= offset || products.length > horoshopCatalogExportPageSize)) {
        throw remoteFailure();
      }
      offset = result.nextOffset;
    } while (offset !== null);
  } catch { throw remoteFailure(); }
  return indexOffers(products, wanted);
}

async function describe(selection, items, session, snapshot) {
  const groups = await localValues(selection.connection, items);
  const registry = snapshot ?? await readRegistry(selection.connection);
  const full = [...groups.values()].some((rows) => [...rows.values()].some((r) => Object.keys(r).some(customAlias)));
  const remote = session ? await readOffers(session, items, full) : null;
  const byTarget = new Map();
  for (const item of items) {
    const local = groups.get(item.productId)?.get(item.modificationId);
    const current = remote ? remote.get(item.sku) : local;
    if (!local || !current || (remote && (current.parent !== item.productSku || (current.category && current.category !== item.category)))) continue;
    byTarget.set(parameterTarget(item), current);
    groups.get(item.productId).set(item.modificationId, current);
  }
  return items.map((item) => {
    const record = byTarget.get(parameterTarget(item));
    return {
      productId: item.productId, modificationId: item.modificationId, sku: item.sku, productSku: item.productSku,
      title: item.title, imageUrl: item.imageUrl, categoryId: item.category, registryRevision: registry.revision,
      template: registry.templates.get(item.category) || '',
      error: record ? '' : 'Артикул або батьківський товар не збігається з експортом. Оновіть каталог.',
      fields: record ? describeParameters(record, [...groups.get(item.productId).values()], registry, item.category) : []
    };
  });
}

function operation(row) {
  return {
    operationId: row.id, selectionId: row.selection_id, revision: row.selection_revision, selectionName: row.selection_name,
    status: row.status, changes: row.changes, results: row.results || [], createdAt: row.created_at,
    finishedAt: row.finished_at, expiresAt: new Date(new Date(row.created_at).getTime() + 30 * 60_000).toISOString()
  };
}

export class HoroshopParametersService {
  constructor(clientFactory = (domain) => new HoroshopClient(domain)) {
    this.clientFactory = clientFactory;
  }

  async session(connection) {
    try {
      const client = this.clientFactory(connection.store_domain);
      const credentials = decryptHoroshopCredentials(connection.encrypted_credentials);
      const token = await client.authenticate(credentials.login, credentials.password);
      return { client, token };
    } catch { throw remoteFailure(); }
  }

  async list(userId, { selectionId, offset, search, live }) {
    const selection = await parameterSelection(userId, selectionId);
    const matched = selection.items.filter((item) => [item.sku, item.productSku, item.title, item.productTitle]
      .some((value) => value.toLowerCase().includes(search.toLowerCase())));
    const page = matched.slice(offset, offset + pageSize);
    const session = live && page.length ? await this.session(selection.connection) : null;
    return {
      selectionId, name: selection.name, revision: selection.revision, live, offset, total: matched.length,
      nextOffset: offset + pageSize < matched.length ? offset + pageSize : null,
      items: await describe(selection, page, session)
    };
  }

  async inspect(selection, target, registry) {
    const [row] = await describe(selection, [target], await this.session(selection.connection), registry);
    if (row.error) throw stale();
    return row;
  }

  async preview(userId, { selectionId, revision, changes }, fill) {
    const selection = await parameterSelection(userId, selectionId);
    const { connection } = selection;
    const session = await this.session(connection);
    const verified = [];
    let checked = 0;
    // Equal fields consume no space in the batch. A prefix of 100 matches must not hide later edits.
    while (checked < changes.length && verified.length < 100) {
      const batch = changes.slice(checked, checked + 100);
      const targets = selectTargets(selection, batch, revision);
      const rows = await describe(selection, targets, session);
      for (const change of validateChanges(rows, batch)) {
        if (fill && autoColor(change)) throw stale();
        checked++;
        if (changed(change)) verified.push(change);
        if (verified.length === 100) break;
      }
    }
    const counts = { unchanged: checked - verified.length, remaining: changes.length - checked };
    if (!verified.length) return { ...counts, operationId: null, selectionId, revision, selectionName: selection.name,
      status: 'unchanged', changes: [], results: [] };
    const result = await pool.query(`INSERT INTO search_horoshop_parameter_operations
      (connection_id, generation, actor_id, selection_id, selection_revision, selection_name, changes, fill_id, review_revision)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9) RETURNING *`,
    [connection.id, connection.generation, userId, selectionId, revision, selection.name, JSON.stringify(verified),
      fill?.id ?? null, fill?.review_revision ?? null]);
    return { ...operation(result.rows[0]), ...counts };
  }

  async history(userId, { selectionId }) {
    const { connection } = await parameterSelection(userId, selectionId);
    const { rows } = await pool.query(`SELECT * FROM search_horoshop_parameter_operations
      WHERE connection_id = $1 AND generation = $2 AND actor_id = $3 AND selection_id = $4
        AND status <> 'preview' ORDER BY created_at DESC LIMIT 10`,
    [connection.id, connection.generation, userId, selectionId]);
    return { operations: rows.map(operation) };
  }

  async publish(userId, { operationId }) {
    return horoshopCatalogService.runExclusiveExternalWrite(() => lock.withWriteLock(async (db) => {
      const { rows: [row] } = await db.query(`SELECT * FROM search_horoshop_parameter_operations
        WHERE id = $1 AND actor_id = $2 AND status = 'preview'`, [operationId, userId]);
      if (!row?.selection_id || Date.parse(operation(row).expiresAt) <= Date.now()) throw unavailable();
      const selection = await parameterSelection(userId, row.selection_id);
      const { connection } = selection;
      if (row.connection_id !== connection.id || row.generation !== connection.generation) throw stale();
      const items = selectTargets(selection, row.changes, row.selection_revision);
      const session = await this.session(connection);
      const current = await describe(selection, items, session);
      const checked = validateChanges(current, row.changes);
      if (row.review_revision != null && (row.changes.some(autoColor) || checked.some(autoColor))) throw stale();
      if (checked.some((change, i) => change.type !== row.changes[i].type ||
        change.registryRevision !== row.changes[i].registryRevision || change.categoryId !== row.changes[i].categoryId)) throw stale();
      const refreshed = await parameterSelection(userId, row.selection_id);
      selectTargets(refreshed, row.changes, row.selection_revision);
      await db.query('BEGIN');
      try {
        if (row.review_revision != null) {
          // Consume this draft revision once, invalidating concurrent previews before external I/O.
          const check = await db.query(`UPDATE search_horoshop_parameter_fills SET review_revision = review_revision + 1
            WHERE id = $1 AND actor_id = $2 AND status = 'finished' AND review_revision = $3`,
          [row.fill_id, userId, row.review_revision]);
          if (!check.rowCount) throw stale();
        }
        const claimed = await db.query(`UPDATE search_horoshop_parameter_operations SET status = 'running', started_at = NOW(), changes = $4::jsonb
          WHERE id = $1 AND status = 'preview' AND selection_id = $2 AND actor_id = $3`, [operationId, selection.id, userId, JSON.stringify(checked)]);
        if (!claimed.rowCount) throw unavailable();
        await db.query('COMMIT');
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      }

      // One import only. A lost response does not establish whether the shop applied the changes.
      const writes = checked.filter(changed);
      let observed = current;
      if (writes.length) {
        try { await session.client.importCatalog(session.token, parameterPayload(writes), { maxAttempts: 1 }); }
        catch { /* Confirm each individual value by reading it back below. */ }
        try { observed = await describe(selection, items, session); }
        catch { observed = []; }
      }
      const results = checked.map((change) => {
        const current = observed.find((item) => parameterTarget(item) === parameterTarget(change));
        const field = current?.fields.find((entry) => entry.key === change.key);
        const actual = field?.editable ? field.value : null;
        return { sku: change.sku, key: change.key, actual,
          status: actual === null ? 'unverified' : actual === change.value ? 'verified' : 'failed' };
      });
      const ok = results.filter((result) => result.status === 'verified').length;
      const status = ok === results.length ? 'verified' : ok ? 'partial'
        : results.some((result) => result.status === 'unverified') ? 'unverified' : 'failed';
      const saved = await db.query(`UPDATE search_horoshop_parameter_operations
        SET status = $2, results = $3::jsonb, finished_at = NOW() WHERE id = $1 RETURNING *`,
      [operationId, status, JSON.stringify(results)]);
      return operation(saved.rows[0]);
    }));
  }
}

export const horoshopParameters = new HoroshopParametersService();
