import { offerFromRow } from '../product-selections/product-selection.service.js';
import { sourceAccessories } from '../search/horoshop/accessory.repository.js';
import { localizedStringValue } from '../search/horoshop/catalog.normalizer.js';
import { addCatalogSearch } from '../search/horoshop/catalog-selection.repository.js';

const phoneCategory = /смартфон|smartphone|мобільні телефони|мобильные телефоны|^\s*iphone\b/iu;
const accessoryCategory = /аксесуар|аксессуар|accessor|чохл|чехл|скл[оа]|стекл|плівк|пленк|заряд|кабел|ремонт/iu;
const usedLabel = /вживан|вжив\.|уживан|б\s*[/.-]\s*[ву]|\bused\b|відновлен|восстановлен|refurbish/iu;
const phoneTitle = /^(?:смартфон\s+|smartphone\s+|(?:(?:телефон|apple)\s+)*iphone\s+(?:\d{2}|se\b|air\b|duo\b))/iu;
const positiveStock = /^(?:1|true|yes)$|наявност|наявності|наличи|in[\s-]*stock|\bavailable\b|на\s+склад/iu;
const negativeStock = /під\s+замовлен|под\s+заказ|передзамовлен|очікує|pre[\s-]*order|немає|не\s+в\s+наявност|відсут|\bno\b|not[\s-]+(?:available|in[\s-]*stock)|out[\s-]*of[\s-]*stock/iu;
const storageAttributeKeys = new Set([
  'volume', 'storage', 'storagegb', 'storagecapacity', 'internalmemory', 'builtinmemory', 'rom',
  'pamiat', 'vbudovanapamiat', 'obyempamyati', 'вбудованапамять', 'внутрішняпамять', 'обсягпамяті', 'обємпамяті', 'объемвстроеннойпамяти'
]);
const colorAttributeKeys = new Set(['color', 'colour', 'колір', 'цвет']);

function titleText(titles = {}) {
  return titles.uk || titles.ua || titles.ru || titles.en || Object.values(titles).find(Boolean) || '';
}

function breadcrumbs(product, categories) {
  const titles = [];
  const seen = new Set();
  let id = product.category_external_id;
  while (id && !seen.has(id) && categories.has(id)) {
    seen.add(id);
    const category = categories.get(id);
    titles.push(titleText(category.titles));
    id = category.parent_external_id;
  }
  return titles;
}

export function isTradeInPhone(product, categories) {
  const title = titleText(product.product_titles);
  const categoryNames = breadcrumbs(product, categories);
  if (accessoryCategory.test(title)) return false;
  if (categoryNames.some((name) => accessoryCategory.test(name) && !phoneCategory.test(name))) return false;
  return categoryNames.some((name) => phoneCategory.test(name) && !accessoryCategory.test(name))
    || phoneTitle.test(title);
}

export function storageInGb(value) {
  const matches = String(value || '').matchAll(/(\d{1,4}(?:[.,]\d+)?)\s*(гб|gb|тб|tb)(?![\p{L}\d])/giu);
  return Math.max(0, ...Array.from(matches, ([, size, unit]) =>
    Math.round(Number(size.replace(',', '.')) * (/^[тt]/iu.test(unit) ? 1024 : 1)))) || null;
}

function characteristic(attributes, keys) {
  return Object.entries(attributes || {}).find(([key]) => keys.has(key.toLowerCase().replace(/[^\p{L}\d]/gu, '')))?.[1];
}

function storageFromAttributes(attributes, title) {
  const value = localizedStringValue(characteristic(attributes, storageAttributeKeys));
  const gigabytes = /^\d{1,5}$/u.test(value || '') ? Number(value) : null;
  return storageInGb(value) || gigabytes || storageInGb(title);
}

function colorFromCatalog(rawColor, attributes, rawHex) {
  const value = rawColor || characteristic(attributes, colorAttributeKeys);
  const label = localizedStringValue(value?.title ?? value?.name ?? value?.label ?? value);
  const hex = [value?.hex, value?.code, value?.value, rawHex, label]
    .find((candidate) => typeof candidate === 'string' && /^#[\da-f]{3}(?:[\da-f]{3})?$/iu.test(candidate)) || null;
  const name = label && !/^\d+$/u.test(label) ? label : hex;
  return name ? { label: name, hex } : null;
}

function priceInKopecks(price, currency) {
  const code = String(currency || '').trim();
  if (code && !/^(?:uah|грн\.?|₴|980)$/iu.test(code)) return null;
  const value = String(price || '').replace(/\s/gu, '').replace(/(?:uah|грн\.?|₴)$/iu, '').replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/u.test(value)) return null;
  const amount = Math.round(Number(value) * 100);
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

function publicOffer(row, modification, categories) {
  if (modification?.modification_active === false) return null;
  const offer = offerFromRow({
    ...row,
    ...modification,
    item_id: modification?.modification_id || row.product_id
  });
  const price = priceInKopecks(offer.price, offer.currency);
  if (!offer.visible) return null;
  const inStock = offer.available && positiveStock.test(offer.availability) && !negativeStock.test(offer.availability);
  const attributes = modification ? modification.modification_attributes : row.product_characteristics;
  const used = [modification?.condition_label, row.condition_label, offer.title, ...breadcrumbs(row, categories)]
    .some((value) => usedLabel.test(value || ''));
  return {
    id: offer.id,
    productId: row.product_id,
    externalProductId: offer.productExternalId,
    externalModificationId: offer.modificationExternalId,
    sku: offer.sku,
    title: offer.title,
    imageUrl: offer.imageUrl,
    pageUrl: offer.pageUrl,
    price,
    oldPrice: priceInKopecks(offer.oldPrice, offer.currency),
    availability: offer.availability,
    inStock,
    used,
    storageGb: storageFromAttributes(attributes, offer.title),
    color: colorFromCatalog(
      modification ? modification.modification_color : row.product_color,
      attributes,
      modification ? modification.modification_color_hex : row.product_color_hex
    )
  };
}

const productsSql = `
  SELECT product.id AS product_id, product.external_id AS product_external_id, product.sku AS product_sku,
         product.titles AS product_titles, product.price AS product_price, product.old_price AS product_old_price,
         product.currency AS product_currency, product.availability AS product_availability,
         product.visible AS product_visible, product.primary_image_url, product.canonical_url,
         product.category_external_id, product.brand, product.popularity, product.horoshop_created_at,
         product.characteristics AS product_characteristics, product.source_data -> 'color' AS product_color,
         product.source_data -> 'color_hex' AS product_color_hex,
         product.condition_label, product.source_data -> 'accessories' AS imported_accessories
  FROM search_horoshop_products AS product
  WHERE product.connection_id = $1 AND product.generation = $2 AND product.active = TRUE AND product.visible = TRUE`;

function connectionParameters(connection) {
  return [connection.id, connection.generation];
}

function matchesAny(column, values, params) {
  if (!values.length) return 'FALSE';
  const placeholders = values.map((value) => `$${params.push(value)}`);
  return `${column} IN (${placeholders.join(', ')})`;
}

export async function calculatorConnection(db, generation = null) {
  const { rows } = await db.query(`
    SELECT id, generation, store_domain FROM search_horoshop_connections
    WHERE singleton = TRUE AND status IN ('connected', 'syncing')${generation ? ' AND generation = $1' : ''}`,
  generation ? [generation] : []);
  return rows[0] || null;
}

export async function calculatorCategories(db, connection) {
  const { rows } = await db.query(`
    SELECT id, external_id, parent_external_id, titles FROM search_horoshop_categories
    WHERE connection_id = $1 AND generation = $2 AND active = TRUE`, connectionParameters(connection));
  return new Map(rows.map((row) => [row.external_id, row]));
}

export function calculatorAccessoryCategoryOptions(categories) {
  return [...categories.values()].map(({ id, external_id }) => ({
    id,
    title: breadcrumbs({ category_external_id: external_id }, categories).reverse().filter(Boolean).join(' / ') || external_id
  })).sort((a, b) => a.title.localeCompare(b.title, 'uk'));
}

export async function productOffers(db, connection, categories, products) {
  if (!products.length) return [];
  const params = connectionParameters(connection);
  const matchingProducts = matchesAny('product_id', products.map((row) => row.product_id), params);
  const { rows } = await db.query(`
    SELECT product_id, id AS modification_id, external_id AS modification_external_id, sku AS modification_sku,
           titles AS modification_titles, price AS modification_price, old_price AS modification_old_price,
           currency AS modification_currency, availability AS modification_availability, visible AS modification_visible,
           image_url AS modification_image_url, page_url AS modification_page_url, active AS modification_active, condition_label,
           attributes AS modification_attributes, source_data -> 'color' AS modification_color,
           source_data -> 'color_hex' AS modification_color_hex
    FROM search_horoshop_modifications
    WHERE connection_id = $1 AND generation = $2 AND ${matchingProducts}
    ORDER BY sku, id`, params);
  const byProduct = new Map();
  for (const row of rows) {
    if (!byProduct.has(row.product_id)) byProduct.set(row.product_id, []);
    byProduct.get(row.product_id).push(row);
  }
  return products.flatMap((row) => {
    const offers = (byProduct.get(row.product_id) || [null])
      .map((modification) => publicOffer({ ...row, store_domain: connection.store_domain }, modification, categories))
      .filter(Boolean);
    if (!offers.length) return [];
    return [{
      id: row.product_id,
      title: titleText(row.product_titles) || offers[0].title,
      brand: row.brand || '',
      popularity: Number(row.popularity) || 0,
      createdAt: row.horoshop_created_at || null,
      offers
    }];
  });
}

export async function calculatorProducts(db, connection, categories, ids = null, searchTerms = []) {
  if (ids?.length === 0) return [];
  const params = connectionParameters(connection);
  const clauses = ids ? [matchesAny('product.id', ids, params)] : [];
  for (const word of searchTerms) addCatalogSearch(clauses, (value) => `$${params.push(value)}`, word);
  const where = clauses.length ? ` AND ${clauses.join(' AND ')}` : '';
  const { rows } = await db.query(productsSql + where + ' ORDER BY product.id', params);
  const phones = rows.filter((row) => isTradeInPhone(row, categories));
  return productOffers(db, connection, categories, phones);
}

function categoryTree(categories, roots) {
  const included = new Set(roots);
  const children = new Map();
  for (const category of categories.values()) {
    if (!children.has(category.parent_external_id)) children.set(category.parent_external_id, []);
    children.get(category.parent_external_id).push(category.external_id);
  }
  for (const id of included) {
    for (const child of children.get(id) || []) included.add(child);
  }
  return [...included];
}

export async function calculatorAccessories(db, connection, categories, productId, { categoryIds = null, productIds } = {}) {
  if (categoryIds?.length === 0) return [];
  const params = [...connectionParameters(connection), productId];
  const [parents, references] = await Promise.all([
    db.query(productsSql + ' AND product.id = $3', params),
    categoryIds === null ? db.query(`
      SELECT accessory_set.published_at, link.accessory_product_id, category.external_id AS accessory_category
      FROM search_horoshop_accessory_sets AS accessory_set
      LEFT JOIN search_horoshop_accessory_links AS link ON link.set_id = accessory_set.id AND link.published = TRUE
      LEFT JOIN search_horoshop_categories AS category ON category.id = link.accessory_category_id AND category.active = TRUE
      WHERE accessory_set.connection_id = $1 AND accessory_set.generation = $2 AND accessory_set.product_id = $3
      ORDER BY link.position, link.id`, params) : null
  ]);
  const parent = parents.rows[0];
  if (!parent || !isTradeInPhone(parent, categories)) return [];
  const links = references?.rows ?? [];
  const ids = links.map((link) => link.accessory_product_id).filter(Boolean);
  const roots = links.map((link) => link.accessory_category).filter(Boolean);
  const imported = !references || links.some((link) => link.published_at) ? []
    : sourceAccessories({ accessories: parent.imported_accessories }).items;
  const articles = imported.filter((item) => item.type === 'article').map((item) => item.value);
  roots.push(...imported.filter((item) => item.type === 'category').map((item) => item.value));
  if (categoryIds !== null) {
    const selected = new Set(categoryIds);
    for (const category of categories.values()) {
      if (selected.has(category.id)) roots.push(category.external_id);
    }
  }
  if (!ids.length && !roots.length && !articles.length) return [];
  const targetCategories = matchesAny('product.category_external_id', categoryTree(categories, roots), params);
  const scope = categoryIds !== null ? targetCategories : `(
    ${matchesAny('product.id', ids, params)} OR ${targetCategories} OR ${matchesAny('product.sku', articles, params)}
    OR product.id IN (SELECT product_id FROM search_horoshop_modifications
                      WHERE connection_id = $1 AND generation = $2 AND active = TRUE AND ${matchesAny('sku', articles, params)})
  )`;
  const requestedProducts = productIds ? ` AND ${matchesAny('product.id', productIds, params)}` : '';
  const { rows } = await db.query(productsSql + `
    AND product.id <> $3 AND ${scope}${requestedProducts} ORDER BY product.id`, params);
  const products = await productOffers(db, connection, categories, rows.filter((row) => !isTradeInPhone(row, categories)));
  return products.filter((product) => product.offers.some((offer) => offer.inStock && offer.price !== null));
}
