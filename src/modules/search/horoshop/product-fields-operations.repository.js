import { pool as defaultPool } from '../../../db/pool.js';
import { AppError } from '../../../lib/app-error.js';

// Catalog-writing workers use the same database lock across processes.
const externalWriteLockId = 72914213;

function operationFromRow(row) {
  return {
    id: row.id,
    condition: row.condition,
    mode: row.mode,
    status: row.status,
    actorUserId: row.actor_user_id,
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at
  };
}

function itemFromRow(row) {
  return {
    id: row.id,
    productId: row.product_id,
    article: row.article,
    title: row.title,
    articles: row.articles,
    before: row.before_value,
    target: row.target_value,
    observed: row.observed_value,
    status: row.status,
    message: row.message,
    descriptionBlockStatus: row.description_block_status,
    descriptionBlockMessage: row.description_block_message
  };
}

export class HoroshopProductFieldsOperationsRepository {
  constructor(pool = defaultPool) {
    this.pool = pool;
  }

  async createDraft(connection, actorId, condition, items, { mode = 'condition', descriptionBlockSettings = null } = {}) {
    const db = await this.pool.connect();
    let id;
    try {
      await db.query('BEGIN');
      const result = await db.query(`
        INSERT INTO search_horoshop_product_field_operations
          (connection_id, generation, actor_user_id, condition, mode, description_block_settings)
        VALUES ($1, $2, $3, $4, $5, $6::jsonb) RETURNING id`,
      [connection.id, connection.generation, actorId, condition, mode, descriptionBlockSettings && JSON.stringify(descriptionBlockSettings)]);
      id = result.rows[0].id;
      for (let offset = 0; offset < items.length; offset += 100) {
        const values = [];
        const rows = items.slice(offset, offset + 100).map((item) => {
          const start = values.length + 1;
          values.push(id, item.productId, item.article, item.title,
            JSON.stringify(item.articles), JSON.stringify(item.before), JSON.stringify(item.target));
          return `($${start}, $${start + 1}, $${start + 2}, $${start + 3}, $${start + 4}::jsonb, $${start + 5}::jsonb, $${start + 6}::jsonb)`;
        });
        await db.query(`
          INSERT INTO search_horoshop_product_field_operation_items
            (operation_id, product_id, article, title, articles, before_value, target_value)
          VALUES ${rows.join(', ')}`, values);
      }
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
    return this.operation(id, connection);
  }

  async operation(id, connection) {
    const result = await this.pool.query(`
      SELECT * FROM search_horoshop_product_field_operations
      WHERE id = $1 AND connection_id = $2 AND generation = $3`, [id, connection.id, connection.generation]);
    const row = result.rows[0];
    if (!row) throw new AppError(404, 'HOROSHOP_PRODUCT_FIELDS_OPERATION_NOT_FOUND', 'Операцію не знайдено.');
    const itemResult = await this.pool.query(`
      SELECT * FROM search_horoshop_product_field_operation_items WHERE operation_id = $1 ORDER BY article, id`, [id]);
    const items = itemResult.rows.map(itemFromRow);
    const counts = {};
    for (const item of items) counts[item.status] = (counts[item.status] || 0) + 1;
    return { ...operationFromRow(row), errorMessage: row.error_message, total: items.length, counts, items,
      descriptionBlockSettings: row.description_block_settings };
  }

  async history(connection) {
    const result = await this.pool.query(`
      SELECT * FROM search_horoshop_product_field_operations
      WHERE connection_id = $1 AND generation = $2 AND status <> 'draft'
      ORDER BY created_at DESC, id DESC LIMIT 50`, [connection.id, connection.generation]);
    if (!result.rows.length) return [];
    const ids = result.rows.map((row) => row.id);
    const totals = await this.pool.query(`
      SELECT operation_id, status, description_block_status, COUNT(*)::integer AS total
      FROM search_horoshop_product_field_operation_items
      WHERE operation_id IN (${ids.map((_, index) => `$${index + 1}`).join(', ')})
      GROUP BY operation_id, status, description_block_status`, ids);
    const countsById = new Map(ids.map((id) => [id, { total: 0, confirmed: 0, problems: 0 }]));
    for (const row of totals.rows) {
      const counts = countsById.get(row.operation_id);
      const total = Number(row.total);
      counts.total += total;
      if (row.status === 'succeeded' || row.status === 'unchanged') counts.confirmed += total;
      if (row.status === 'failed' || row.status === 'conflict' || row.description_block_status === 'failed') counts.problems += total;
    }
    return result.rows.map((row) => ({ ...operationFromRow(row), ...countsById.get(row.id) }));
  }

  async queue(id, connection) {
    const result = await this.pool.query(`
      UPDATE search_horoshop_product_field_operations SET status = 'queued'
      WHERE id = $1 AND connection_id = $2 AND generation = $3 AND status = 'draft'
        AND created_at > NOW() - INTERVAL '1 hour' RETURNING id`, [id, connection.id, connection.generation]);
    if (!result.rows.length) {
      throw new AppError(409, 'HOROSHOP_PRODUCT_FIELDS_PREVIEW_STALE', 'Перегляд застарів або операцію вже запущено. Створіть новий перегляд.');
    }
  }

  async nextId(connection, db = this.pool) {
    const result = await db.query(`
      SELECT id FROM search_horoshop_product_field_operations
      WHERE connection_id = $1 AND generation = $2 AND status IN ('queued', 'running')
      ORDER BY created_at, id LIMIT 1`, [connection.id, connection.generation]);
    return result.rows[0]?.id;
  }

  async withWriteLock(run) {
    const db = await this.pool.connect();
    try {
      await db.query('SELECT pg_advisory_lock($1)', [externalWriteLockId]);
      return await run(db);
    } finally {
      await db.query('SELECT pg_advisory_unlock($1)', [externalWriteLockId]).catch(() => {});
      db.release();
    }
  }

  async start(id, db) {
    await db.query(`UPDATE search_horoshop_product_field_operations
      SET status = 'running', started_at = COALESCE(started_at, NOW()) WHERE id = $1`, [id]);
  }

  async setItem(id, status, message = '', observed = null, db = this.pool) {
    await db.query(`UPDATE search_horoshop_product_field_operation_items
      SET status = $2, message = $3, observed_value = $4::jsonb, updated_at = NOW() WHERE id = $1`,
    [id, status, message, observed === null ? null : JSON.stringify(observed)]);
  }

  async recordDescriptionBlock(id, { status, message }) {
    await this.pool.query(`UPDATE search_horoshop_product_field_operation_items
      SET description_block_status = $2, description_block_message = $3, updated_at = NOW() WHERE id = $1`,
    [id, status, message]);
  }

  async confirmItem(connection, item, current, status, message = '') {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const offerValues = [connection.id, connection.generation, item.productId, current.offers[0].condition, ...item.articles];
      const offerPlaceholders = item.articles.map((_, index) => `$${index + 5}`);
      // The original source remains an export snapshot. A future sync must compare the row again.
      await db.query(`UPDATE search_horoshop_modifications
        SET condition_label = $4, sync_signature = NULL, updated_at = NOW()
        WHERE connection_id = $1 AND generation = $2 AND product_id = $3 AND active = TRUE
          AND sku IN (${offerPlaceholders.join(', ')}) AND COALESCE(condition_label, '') <> COALESCE($4, '')`, offerValues);
      if (current.parentCondition !== undefined) {
        await db.query(`UPDATE search_horoshop_products
          SET condition_label = $4, sync_signature = NULL, updated_at = NOW()
          WHERE connection_id = $1 AND generation = $2 AND id = $3 AND active = TRUE
            AND COALESCE(condition_label, '') <> COALESCE($4, '')`, [connection.id, connection.generation, item.productId, current.parentCondition]);
      }
      await this.setItem(item.id, status, message, current.offers, db);
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }

  async failOutstanding(id, message) {
    await this.pool.query(`UPDATE search_horoshop_product_field_operation_items
      SET status = 'failed', message = $2, updated_at = NOW()
      WHERE operation_id = $1 AND status IN ('pending', 'writing')`, [id, message]);
  }

  async finish(id, status, message = '') {
    await this.pool.query(`UPDATE search_horoshop_product_field_operations
      SET status = $2, error_message = $3, completed_at = NOW() WHERE id = $1`, [id, status, message]);
  }
}
