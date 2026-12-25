import { pool } from '../../../db/pool.js';
import { AppError } from '../../../lib/app-error.js';
import { decryptHoroshopCredentials } from './credential-cipher.js';
import { HoroshopClient, horoshopCatalogExportPageSize } from './horoshop.client.js';
import { horoshopCatalogService } from './catalog.service.js';
import { HoroshopProductFieldsOperationsRepository } from './product-fields-operations.repository.js';
import { readRegistry } from './parameter-registry.service.js';
import { cacheOffers, cachedOffers, checkOperation, localValues } from './parameter-verification.js';
import { parameterSelection } from './selections.service.js';
import { describeParameters, indexOffers, parameterPayload, parameterTarget, validateChanges } from './parameters.domain.js';

const pageSize = 25;
const unavailable = () => new AppError(409, 'PARAMETERS_EXPIRED', 'Перегляд недоступний, застарів або вже використаний. Підготуйте новий.');
const stale = () => new AppError(409, 'PARAMETERS_SELECTION_CHANGED', 'Вибірку змінено. Застосуйте її повторно.');
const remoteFailure = () => new AppError(502, 'PARAMETERS_EXPORT', 'Не вдалося прочитати параметри з Хорошопа. Перевірте підключення.');
const lock = new HoroshopProductFieldsOperationsRepository();
const changed = ({ before, value }) => before !== value;
const limited = error => error?.httpStatus === 429 || ['rate_limited', 'subscription_limit'].includes(error?.code);

function selectTargets(selection, changes, revision) {
  if (selection.revision !== revision) throw stale();
  const targets = new Map(selection.items.map(item => [parameterTarget(item), item]));
  const items = new Map();
  for (const change of changes) {
    const id = parameterTarget(change);
    const item = targets.get(id);
    if (!item || item.sku !== change.sku || (change.productSku && change.productSku !== item.productSku)) throw stale();
    items.set(id, item);
  }
  return [...items.values()];
}

async function readOffers(session, items) {
  const offers = new Map();
  for (let i = 0; i < items.length; i += horoshopCatalogExportPageSize) {
    const part = await readPage(session, items.slice(i, i + horoshopCatalogExportPageSize));
    for (const [sku, row] of part) offers.set(sku, row);
  }
  return offers;
}

async function readPage({ client, token, invalidate }, items) {
  if (!items.length) return new Map();
  const wanted = new Set(items.map((item) => item.sku));
  if (wanted.size !== items.length) throw stale();
  const products = [];
  let offset = 0;
  try {
    do {
      // A new top-level template alias can exist before the next catalog sync.
      const result = await client.exportCatalog(token, offset, horoshopCatalogExportPageSize, [...wanted], {});
      products.push(...result.products);
      if (result.nextOffset !== null && (result.nextOffset <= offset || products.length > horoshopCatalogExportPageSize)) {
        throw remoteFailure();
      }
      offset = result.nextOffset;
    } while (offset !== null);
  } catch { invalidate(); throw remoteFailure(); }
  return indexOffers(products, wanted);
}

async function describe(selection, items, session, snapshot) {
  const groups = await localValues(selection.connection, items);
  const registry = snapshot ?? await readRegistry(selection.connection);
  const remote = session ? await readOffers(session, items) : await cachedOffers(selection.connection, items);
  if (session) await cacheOffers(selection.connection, remote);
  const byTarget = new Map();
  for (const item of items) {
    const local = groups.get(item.productId)?.get(item.modificationId);
    const offer = remote.get(item.sku);
    const valid = offer && offer.parent === item.productSku && (!offer.category || offer.category === item.category);
    const current = valid ? offer : session ? null : local;
    if (local?.article !== item.sku || !current) continue;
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
    delivery: row.delivery ?? null, checkedAt: row.checked_at ?? null,
    status: row.delivery === 'sent' && !row.checked_at ? 'sent' : row.status, changes: row.changes, results: row.results || [], createdAt: row.created_at,
    finishedAt: row.finished_at, expiresAt: new Date(new Date(row.created_at).getTime() + 30 * 60_000).toISOString()
  };
}

export class HoroshopParametersService {
  constructor(clientFactory = (domain) => new HoroshopClient(domain)) {
    this.clientFactory = clientFactory;
  }

  // The installation has one active store. A reconnect or credential rotation drops the old token.
  async session(connection) {
    const cached = this.cached;
    if (cached && cached.expires > Date.now() && cached.factory === this.clientFactory &&
        cached.id === connection.id && cached.generation === connection.generation &&
        cached.domain === connection.store_domain && cached.credentials === connection.encrypted_credentials) {
      return cached.pending;
    }
    const entry = { id: connection.id, generation: connection.generation, domain: connection.store_domain,
      factory: this.clientFactory, credentials: connection.encrypted_credentials, expires: Date.now() + 590_000 };
    this.cached = entry;
    const invalidate = () => { if (this.cached === entry) this.cached = null; };
    entry.pending = (async () => {
      const client = this.clientFactory(connection.store_domain);
      const credentials = decryptHoroshopCredentials(connection.encrypted_credentials);
      const token = await client.authenticate(credentials.login, credentials.password, { maxAttempts: 1 });
      return { client, token, invalidate };
    })().catch(error => {
      invalidate();
      if (limited(error)) throw new AppError(429, 'PARAMETERS_AUTH_LIMIT', 'Хорошоп обмежив авторизацію. Зачекайте перед повторною спробою.');
      throw new AppError(502, 'PARAMETERS_AUTH', 'Не вдалося авторизуватися в Хорошопі. Перевірте підключення.');
    });
    return entry.pending;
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
    const targets = selectTargets(selection, changes, revision);
    const rows = await describe(selection, targets);
    const verified = validateChanges(rows, changes).filter(changed);
    const counts = { unchanged: changes.length - verified.length, remaining: 0 };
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

  async verify(userId, { operationId }) {
    const { rows: [row] } = await pool.query(`SELECT * FROM search_horoshop_parameter_operations
      WHERE id=$1 AND actor_id=$2 AND finished_at IS NOT NULL`, [operationId, userId]);
    if (!row?.selection_id) throw unavailable();
    const { connection } = await parameterSelection(userId, row.selection_id, { withItems: false });
    if (row.connection_id !== connection.id || row.generation !== connection.generation) throw stale();
    if (row.checked_at || !row.delivery) return operation(row);
    const items = [...new Map(row.changes.map(change => [change.sku, change])).values()];
    const offers = await readOffers(await this.session(connection), items);
    await cacheOffers(connection, offers);
    return operation(await checkOperation(row, offers));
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
      const current = await describe(selection, items);
      const checked = validateChanges(current, row.changes);
      if (checked.some((change, i) => change.type !== row.changes[i].type ||
        change.registryRevision !== row.changes[i].registryRevision || change.categoryId !== row.changes[i].categoryId)) throw stale();
      const writes = checked.filter(changed);
      const session = writes.length ? await this.session(connection) : null;
      const refreshed = await parameterSelection(userId, row.selection_id);
      if (refreshed.connection.generation !== connection.generation) throw stale();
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

      // Once claimed, never replay the write. A timeout does not establish whether the store applied it.
      let delivery = null;
      if (session) {
        try {
          await session.client.importCatalog(session.token, parameterPayload(writes), { maxAttempts: 1, timeoutMilliseconds: 120_000 });
          delivery = 'sent';
        } catch (error) {
          session.invalidate();
          delivery = limited(error) ? 'rate_limited'
            : ['AbortError', 'TimeoutError'].includes(error?.name) || error?.code === 'ETIMEDOUT' ? 'timeout' : 'unknown';
        }
      }
      const results = checked.map(({ sku, key, before, value }) => ({
        sku, key, actual: before === value ? before : null, status: before === value ? 'verified' : 'unverified'
      }));
      const saved = await db.query(`UPDATE search_horoshop_parameter_operations
        SET status=$2, results=$3::jsonb, delivery=$4, finished_at=NOW() WHERE id=$1 RETURNING *`,
      [operationId, delivery ? 'unverified' : 'verified', JSON.stringify(results), delivery]);
      return operation(saved.rows[0]);
    }));
  }
}

export const horoshopParameters = new HoroshopParametersService();
