import { pool as defaultPool } from '../../../db/pool.js';
import { AppError } from '../../../lib/app-error.js';
import { HoroshopCatalogRepository } from './catalog.repository.js';
import { maximumCatalogSelection, resolveCatalogEntries, titleOf } from './catalog-selection.domain.js';
import { addCatalogSearch, catalogProductScope } from './catalog-selection.repository.js';

const defaultConditions = ['Новий', 'б/в', 'Відновлений'];

function stickersOf(value) {
  return Array.isArray(value) ? value : [];
}

export class HoroshopProductFieldsCatalogRepository {
  constructor(pool = defaultPool) {
    this.pool = pool;
    this.catalogRepository = new HoroshopCatalogRepository(pool);
  }

  async connection({ readOnly = false } = {}) {
    const connection = await this.catalogRepository.getConnection();
    if (!connection) throw new AppError(409, 'HOROSHOP_NOT_CONNECTED', 'Спочатку підключіть магазин Хорошоп.');
    if (!readOnly && connection.status !== 'connected') {
      throw new AppError(409, 'HOROSHOP_CONNECTION_NOT_READY', 'Дочекайтеся завершення синхронізації каталогу Хорошоп.');
    }
    return connection;
  }

  async resolve(connection, entries) {
    return resolveCatalogEntries(entries, await this.catalogRepository.allProductsForResolve(connection));
  }

  async conditionOptions(connection) {
    const result = await this.pool.query(`SELECT condition_label FROM search_horoshop_products
      WHERE connection_id = $1 AND generation = $2 AND active = TRUE AND condition_label IS NOT NULL
      UNION SELECT condition_label FROM search_horoshop_modifications
      WHERE connection_id = $1 AND generation = $2 AND active = TRUE AND condition_label IS NOT NULL`,
    [connection.id, connection.generation]);
    const labels = new Map(defaultConditions.map((label) => [label.toLocaleLowerCase('uk-UA'), label]));
    for (const { condition_label: value } of result.rows) {
      const label = value.trim();
      if (label) labels.set(label.toLocaleLowerCase('uk-UA'), label);
    }
    return [...labels.values()].sort((left, right) => left.localeCompare(right, 'uk'));
  }

  async stickerOptions(connection) {
    const result = await this.pool.query(`SELECT external_id, title FROM search_horoshop_stickers
      WHERE connection_id = $1 AND generation = $2 AND active = TRUE ORDER BY title, external_id`,
    [connection.id, connection.generation]);
    return result.rows.map((row) => ({ id: row.external_id, title: row.title }));
  }

  async matchingIds(connection, filters, scopeIds) {
    const { values, clauses, add } = catalogProductScope(connection, scopeIds);
    addCatalogSearch(clauses, add, filters.search);
    if (filters.condition !== null) {
      const match = add(filters.condition.toLocaleLowerCase('uk-UA'));
      const modifications = `SELECT modification.product_id FROM search_horoshop_modifications AS modification
        WHERE modification.connection_id = $1
          AND modification.generation = $2 AND modification.active = TRUE`;
      clauses.push(`(product.id IN (${modifications} AND LOWER(COALESCE(modification.condition_label, '')) = ${match})
        OR (LOWER(COALESCE(product.condition_label, '')) = ${match} AND product.id NOT IN (${modifications})))`);
    }
    const stickerIds = new Set(filters.stickerIds);
    const result = await this.pool.query(`SELECT product.id${stickerIds.size ? ', product.stickers' : ''}
      FROM search_horoshop_products AS product WHERE ${clauses.join(' AND ')} ORDER BY product.sku, product.id`, values);
    return result.rows.filter((row) => !stickerIds.size
      || stickersOf(row.stickers).some((sticker) => stickerIds.has(sticker.id))).map((row) => row.id);
  }

  async select(connection, filters, scopeIds) {
    const ids = await this.matchingIds(connection, filters, scopeIds);
    if (ids.length > maximumCatalogSelection) {
      throw new AppError(422, 'HOROSHOP_PRODUCT_FIELDS_SELECTION_LIMIT',
        `За один раз можна змінити не більш ніж ${maximumCatalogSelection} товарів.`);
    }
    return { productIds: ids };
  }

  async catalog(connection, filters, scopeIds, page, pageSize) {
    const [ids, stickers, conditionOptions] = await Promise.all([
      this.matchingIds(connection, filters, scopeIds), this.stickerOptions(connection), this.conditionOptions(connection)
    ]);
    const items = await this.productsByIds(connection, ids.slice((page - 1) * pageSize, page * pageSize));
    return {
      items, stickers, conditionOptions, total: ids.length, page, pageSize,
      pageCount: Math.ceil(ids.length / pageSize),
      ...(scopeIds === null ? {} : { matchingProductIds: ids })
    };
  }

  async productsByIds(connection, ids) {
    const products = new Map();
    const modifications = new Map();
    for (let offset = 0; offset < ids.length; offset += 500) {
      const batch = ids.slice(offset, offset + 500);
      const scope = `connection_id = $1 AND generation = $2 AND active = TRUE`;
      const matches = batch.map((_, index) => `$${index + 3}`).join(', ');
      const values = [connection.id, connection.generation, ...batch];
      const [parents, children] = await Promise.all([
        this.pool.query(`SELECT id, external_id, sku, titles, primary_image_url, canonical_url, stickers, condition_label
          FROM search_horoshop_products WHERE ${scope} AND id IN (${matches})`, values),
        this.pool.query(`SELECT product_id, sku, condition_label
          FROM search_horoshop_modifications WHERE ${scope} AND product_id IN (${matches}) ORDER BY sku, id`, values)
      ]);
      for (const row of parents.rows) products.set(row.id, row);
      for (const row of children.rows) {
        const offers = modifications.get(row.product_id) || [];
        offers.push({ sku: row.sku, condition: row.condition_label });
        modifications.set(row.product_id, offers);
      }
    }
    return ids.map((id) => products.get(id)).filter(Boolean).map((row) => ({
      id: row.id, externalId: row.external_id, sku: row.sku, title: titleOf(row.titles, row.sku),
      imageUrl: row.primary_image_url, pageUrl: row.canonical_url, stickers: stickersOf(row.stickers),
      condition: row.condition_label, modifications: modifications.get(row.id) || []
    }));
  }
}
