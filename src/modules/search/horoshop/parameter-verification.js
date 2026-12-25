import { pool } from '../../../db/pool.js';
import { parameterEntries } from './parameter-keys.js';
import { fieldValue } from './parameters.domain.js';

export async function localValues(connection, items) {
  if (!items.length) return new Map();
  const ids = [...new Set(items.map((item) => item.productId))];
  const params = [connection.id, connection.generation, ...ids];
  const scope = ids.map((_, index) => '$' + (index + 3)).join(', ');
  const where = 'connection_id = $1 AND generation = $2 AND active = TRUE';
  const { rows } = await pool.query(`SELECT product_id, id, sku, source_data, attributes AS characteristics
    FROM search_horoshop_modifications WHERE ${where} AND product_id IN (${scope})`, params);
  if (items.some((row) => !row.modificationId)) {
    const parents = await pool.query(`SELECT id AS product_id, sku, source_data, characteristics
      FROM search_horoshop_products WHERE ${where} AND id IN (${scope})`, params);
    rows.push(...parents.rows);
  }
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.product_id)) groups.set(row.product_id, new Map());
    groups.get(row.product_id).set(row.id ?? null, { characteristics: row.characteristics, ...row.source_data, article: row.sku });
  }
  return groups;
}

// Keep explicit reads local without changing the synchronized catalog or treating submitted values as evidence.
export async function cacheOffers(connection, offers) {
  const records = [...offers];
  for (let start = 0; start < records.length; start += 500) {
    const values = [connection.id, connection.generation];
    const tuples = records.slice(start, start + 500).map(([sku, offer]) => {
      const snapshot = { parent: offer.parent, category: offer.category, characteristics: {} };
      for (const [key, value] of parameterEntries(offer)) {
        if (key.startsWith('characteristics.')) snapshot.characteristics[key.slice(16)] = value;
        else snapshot[key === 'color' ? key : key.slice(4)] = value;
      }
      values.push(sku, JSON.stringify(snapshot));
      return `($1,$2,$${values.length - 1},$${values.length}::jsonb)`;
    });
    await pool.query(`INSERT INTO search_horoshop_parameter_reads (connection_id,generation,sku,snapshot)
      VALUES ${tuples.join(',')} ON CONFLICT (connection_id,generation,sku) DO UPDATE SET snapshot=EXCLUDED.snapshot`, values);
  }
}

export async function cachedOffers(connection, items) {
  if (!items.length) return new Map();
  const { rows } = await pool.query(`SELECT sku,snapshot FROM search_horoshop_parameter_reads
    WHERE connection_id=$1 AND generation=$2 AND sku IN (${items.map((_, i) => '$' + (i + 3)).join(',')})`,
  [connection.id, connection.generation, ...items.map(item => item.sku)]);
  return new Map(rows.map(row => [row.sku, row.snapshot]));
}

export async function checkOperation(row, offers) {
  const fields = new Map();
  const results = row.changes.map(({ sku, key, type, value, productSku, categoryId }) => {
    const offer = offers.get(sku);
    if (offer && (!offer.parent || offer.parent === productSku) &&
        (!offer.category || offer.category === categoryId) && !fields.has(sku)) {
      fields.set(sku, new Map(parameterEntries(offer)));
    }
    const record = fields.get(sku);
    const actual = record?.has(key) ? fieldValue(record.get(key), type) : null;
    return { sku, key, actual, status: actual === null ? 'unverified' : actual === value ? 'verified' : 'failed' };
  });
  const ok = results.filter(result => result.status === 'verified').length;
  const status = ok === results.length ? 'verified' : ok ? 'partial'
    : results.some(result => result.status === 'unverified') ? 'unverified' : 'failed';
  const saved = await pool.query(`UPDATE search_horoshop_parameter_operations SET status=$2, results=$3::jsonb, checked_at=NOW()
    WHERE id=$1 AND checked_at IS NULL AND finished_at IS NOT NULL RETURNING *`, [row.id, status, JSON.stringify(results)]);
  return saved.rows[0] ?? (await pool.query('SELECT * FROM search_horoshop_parameter_operations WHERE id=$1', [row.id])).rows[0];
}

// A successful full sync already has the data. Never call the store from this hook.
export async function checkSyncedParameters(connection, startedAt) {
  const scope = [connection.id, connection.generation];
  await pool.query('DELETE FROM search_horoshop_parameter_reads WHERE connection_id=$1 AND generation=$2', scope);
  const { rows } = await pool.query(`SELECT * FROM search_horoshop_parameter_operations
    WHERE connection_id=$1 AND generation=$2 AND delivery IS NOT NULL AND checked_at IS NULL AND finished_at <= $3`,
  [...scope, startedAt]);
  for (const row of rows) {
    const items = [...new Map(row.changes.map(change => [change.sku, change])).values()];
    const groups = await localValues(connection, items);
    const offers = new Map();
    for (const item of items) {
      const offer = groups.get(item.productId)?.get(item.modificationId);
      if (offer?.article !== item.sku) continue;
      // The lookup already matched both local IDs. Also check the shop's own identifiers when exported.
      const parent = String(offer.parent_article || '').trim();
      const category = String(offer.parent?.id ?? offer.parent_id ?? '');
      offers.set(item.sku, { ...offer, parent, category });
    }
    await checkOperation(row, offers);
  }
}
