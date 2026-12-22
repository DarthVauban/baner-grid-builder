import { pool } from '../../../db/pool.js';
import { AppError } from '../../../lib/app-error.js';
import { titleOf } from './catalog-selection.domain.js';
import { parameterContext, transaction } from './selections.service.js';
import { createParameterInventory } from './parameter-keys.js';
import { buildRegistry, updateDictionary, updateMappings } from './parameter-registry.domain.js';
import { auditStandard, setStandard } from './parameter-standards.js';

const conflict = () => new AppError(409, 'PARAMETER_REGISTRY_STALE', 'Довідник або підключення змінилися. Оновіть дані та повторіть дію.');

// Existing installations have a synchronized catalog before the first run with this migration.
async function bootstrap(db, args) {
  const inventory = createParameterInventory();
  const { rows: products } = await db.query(`SELECT id, category_external_id FROM search_horoshop_products
    WHERE connection_id = $1 AND generation = $2 AND active = TRUE`, args);
  const categories = new Map(products.map((row) => [row.id, row.category_external_id]));
  const parents = new Set(categories.keys());
  let after = null;
  do {
    const { rows } = await db.query(`SELECT id, product_id, source_data, attributes FROM search_horoshop_modifications
      WHERE connection_id = $1 AND generation = $2 AND active = TRUE ${after ? 'AND id > $3' : ''} ORDER BY id LIMIT 500`,
    after ? [...args, after] : args);
    for (const row of rows) {
      if (!categories.has(row.product_id)) continue;
      parents.delete(row.product_id);
      inventory.collect(categories.get(row.product_id), { characteristics: row.attributes, ...row.source_data });
    }
    after = rows.length === 500 ? rows.at(-1).id : null;
  } while (after);
  const ids = [...parents];
  for (let offset = 0; offset < ids.length; offset += 500) {
    const batch = ids.slice(offset, offset + 500);
    const { rows } = await db.query(`SELECT id, source_data, characteristics FROM search_horoshop_products
      WHERE connection_id = $1 AND generation = $2 AND id IN (${batch.map((_, i) => '$' + (i + 3)).join(',')})`,
    [...args, ...batch]);
    for (const row of rows) inventory.collect(categories.get(row.id), { characteristics: row.characteristics, ...row.source_data });
  }
  return inventory.fields();
}

export async function readRegistry(connection, db = pool) {
  const args = [connection.id, connection.generation];
  const { rows: [saved] } = await db.query(`SELECT revision, settings FROM search_horoshop_parameter_registry
    WHERE connection_id = $1 AND generation = $2`, args);
  const { rows: [snapshot] } = await db.query(`SELECT fields FROM search_horoshop_parameter_observations
    WHERE connection_id = $1 AND generation = $2`, args);
  const observed = snapshot?.fields ?? await bootstrap(db, args);
  return buildRegistry(observed, saved?.settings ?? { bindings: [], fields: [], dictionaries: [] }, saved?.revision ?? 0);
}

async function list(userId, input) {
  const { connection } = await parameterContext(userId);
  const registry = await readRegistry(connection);
  const { observed, settings, revision, templates, dictionaries, lookup } = registry;
  const result = { generation: connection.generation, revision, offset: input.offset };
  const search = input.search.toLocaleLowerCase('uk-UA');
  if (input.dictionary) {
    const dictionary = dictionaries.get(input.dictionary);
    if (!dictionary) throw new AppError(404, 'DICTIONARY_MISSING', 'Довідник не знайдено.');
    const values = dictionary.options.filter((option) => option.label.toLocaleLowerCase('uk-UA').includes(search));
    const end = input.offset + 200;
    return { ...result, name: dictionary.name, locked: dictionary.locked, total: values.length,
      items: values.slice(input.offset, end), nextOffset: end < values.length ? end : null };
  }
  const { rows } = await pool.query(`SELECT external_id, titles FROM search_horoshop_categories
    WHERE connection_id = $1 AND generation = $2 AND active = TRUE`, [connection.id, connection.generation]);
  const titles = new Map(rows.map((row) => [row.external_id, titleOf(row.titles, row.external_id)]));
  const categories = [...new Set(observed.map((item) => item.categoryId))].map((id) => ({
    id, title: titles.get(id) || (id ? 'Категорія ' + id : 'Без категорії'), template: templates.get(id) || ''
  })).sort((a, b) => a.title.localeCompare(b.title, 'uk'));
  const selected = observed.filter((item) => input.categoryId === undefined || item.categoryId === input.categoryId);
  const items = selected.map((item) => {
    const { field, template, values } = lookup(item.categoryId, item.key);
    const suggested = item.key === 'color' ? 'color' : item.multi ? 'multi' : item.list ? 'select' : 'text';
    return { categoryId: item.categoryId, key: item.key, count: item.count,
      category: titles.get(item.categoryId) || item.categoryId || 'Без категорії',
      template: template || '', label: field?.label || '', type: field?.type || suggested,
      scope: field?.scope || (item.key === 'color' ? 'variant' : ''), dictionary: field?.dictionary || '',
      locked: !!field?.locked, isNew: !field, examples: item.values.slice(0, 4), observedCount: values.size };
  });
  const matches = items.filter((item) => (!input.onlyNew || item.isNew) &&
    [item.key, item.label, item.template, item.category, item.dictionary].some((s) => s.toLocaleLowerCase('uk-UA').includes(search)))
    .sort((a, b) => a.category.localeCompare(b.category, 'uk') || a.key.localeCompare(b.key));
  const end = input.offset + 25;
  return { ...result, categories, templates: [...new Set([...templates.values(), ...settings.fields.map((v) => v.template)])],
    dictionaries: settings.dictionaries.map(({ name, options, locked }) => ({ name, count: options.length, locked })),
    newCount: items.filter((item) => item.isNew).length, total: matches.length,
    items: matches.slice(input.offset, end), nextOffset: end < matches.length ? end : null };
}

export async function saveRegistry(db, args, userId, registry, source, input) {
  const next = registry.revision + 1;
  await db.query(`INSERT INTO search_horoshop_parameter_registry (connection_id,generation,revision,settings,updated_by)
    VALUES ($1,$2,$3,$4::jsonb,$5) ON CONFLICT (connection_id,generation)
    DO UPDATE SET revision = EXCLUDED.revision, settings = EXCLUDED.settings, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
  [...args, next, JSON.stringify(registry.settings), userId]);
  await db.query(`INSERT INTO search_horoshop_parameter_registry_events (connection_id,generation,revision,actor_id,source,changes)
    VALUES ($1,$2,$3,$4,$5,$6::jsonb)`, [...args, next, userId, source, JSON.stringify(input)]);
  return next;
}

async function write(userId, input, manual, operation) {
  return transaction(async (db) => {
    const { connection } = await parameterContext(userId, db);
    const args = [connection.id, connection.generation];
    if (input.generation !== connection.generation) throw conflict();
    const current = await db.query(`SELECT id FROM search_horoshop_connections
      WHERE id = $1 AND generation = $2 AND status = 'connected' FOR UPDATE`, args);
    if (!current.rowCount) throw conflict();
    const registry = await readRegistry(connection, db);
    const { revision, observed, settings } = registry;
    if (revision !== input.revision) throw conflict();
    if (operation === 'dictionary') updateDictionary(settings, input, manual);
    else if (operation === 'standard') setStandard(registry, input);
    else updateMappings(settings, input, observed, manual);
    const next = await saveRegistry(db, args, userId, registry, manual ? 'manual' : 'mcp', input);
    return { generation: connection.generation, revision: next, operation,
      count: operation === 'dictionary' ? settings.dictionaries.find((d) => d.name === input.name).options.length : input.fields?.length ?? 1 };
  });
}

export const parameterRegistry = {
  audit: async (userId, { template, key }) => {
    const { connection } = await parameterContext(userId);
    return { generation: connection.generation, ...auditStandard(await readRegistry(connection), template, key) };
  },
  standard: (userId, input, manual = false) => write(userId, input, manual, 'standard'),
  registry: list,
  map: (userId, input, manual = false) => write(userId, input, manual, 'map'),
  dictionary: (userId, input, manual = false) => write(userId, input, manual, 'dictionary')
};
