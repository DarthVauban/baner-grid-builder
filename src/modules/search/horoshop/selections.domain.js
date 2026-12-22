import { z } from 'zod';
import { AppError } from '../../../lib/app-error.js';
import { maximumCatalogSelection, normalizeCatalogSearch, titleOf } from './catalog-selection.domain.js';
import { feedState, marketplaceNames } from './feeds.domain.js';
import { resolveHoroshopPhotoSelection } from './photo-selection.js';
import { targetKey } from './photo.service.js';

const uuid = z.string().uuid();
const date = z.union([z.literal(''), z.iso.date()]);
const names = z.array(z.string().trim().min(1).max(255)).max(100);
const feed = z.enum(['', 'enabled', 'disabled', 'unknown', 'mixed']);
export const selectionFilters = z.object({
  search: z.string().trim().max(160).optional(),
  categories: names.optional(), brands: names.optional(), stickers: names.optional(),
  availability: z.string().trim().max(200).optional(),
  visibility: z.enum(['all', 'visible', 'hidden']).optional(),
  photoStatus: z.enum(['all', 'with_photos', 'without_photos']).optional(),
  createdFrom: date.optional(), createdTo: date.optional(),
  google: feed.optional(), facebook: feed.optional()
}).strict().refine((f) => !f.createdFrom || !f.createdTo || f.createdFrom <= f.createdTo, 'Перевірте діапазон дат.');
const targets = z.array(z.object({ productId: uuid, modificationId: uuid.nullable() }).strict()).max(maximumCatalogSelection);
const selectionName = z.string().trim().min(1).max(160);
export const selectionSource = z.object({
  filters: selectionFilters.optional(),
  entries: z.array(z.string().trim().min(1).max(500)).max(maximumCatalogSelection).optional(),
  targets: targets.optional(),
  exclude: targets.optional(),
  sourceIds: z.array(uuid).max(30).optional(),
  photoSelectionId: uuid.optional()
}).strict();
export const previewSelectionInput = selectionSource.extend({ previewEditId: uuid.optional() });
export const createSelectionInput = selectionSource.extend({
  name: selectionName, mode: z.enum(['fixed', 'dynamic']).default('fixed')
});
export const selectionRevision = z.number().int().positive();
export const updateSelectionInput = selectionSource.omit({ photoSelectionId: true }).extend({
  name: selectionName.optional(), revision: selectionRevision
});
export const shareSelectionInput = z.union([
  z.object({ email: z.string().trim().email().max(255) }).strict(),
  z.object({ revokeUserId: uuid }).strict()
]);
export const selectionToolIds = {
  parameters: 'horoshop_modification_parameters',
  photos: 'horoshop_photo_parser', feeds: 'horoshop_feeds', stickers: 'horoshop_stickers',
  popularity: 'horoshop_popularity', fields: 'horoshop_product_fields', related: 'horoshop_related_products'
};
export const selectionTool = z.enum(Object.keys(selectionToolIds));

export function targetId(item) {
  return targetKey(item.productId, item.modificationId);
}

export function checkSize(count) {
  if (count > maximumCatalogSelection) {
    throw new AppError(422, 'SELECTION_TOO_LARGE', `У вибірці ${count} позицій. Уточніть фільтри, щоб залишилося до ${maximumCatalogSelection}.`);
  }
}

export function buildSelectionCatalog(products, modifications) {
  const byProduct = new Map();
  for (const row of modifications) {
    const variants = byProduct.get(row.product_id) || [];
    variants.push(row);
    byProduct.set(row.product_id, variants);
  }
  const targetsById = new Map();
  const groups = new Map();
  for (const product of products) {
    const variants = byProduct.get(product.id) || [];
    const rows = variants.length ? variants : [product];
    const offers = rows.map((row) => ({
      marketplaces: marketplaceNames(row.has_marketplaces ? row.marketplaces : product.marketplaces)
    }));
    const google = feedState(offers, 'google');
    const facebook = feedState(offers, 'facebook');
    const productTitle = titleOf(product.titles, product.sku);
    const group = [];
    for (const row of rows) {
      const item = {
        productId: product.id, modificationId: variants.length ? row.id : null,
        sku: row.sku, productSku: product.sku, productTitle, title: titleOf(row.titles, productTitle),
        imageUrl: row.image_url || product.primary_image_url || '',
        brand: product.brand || '', category: product.category_external_id || '',
        availability: row.availability ?? product.availability ?? '', visible: row.visible,
        hasPhotos: row.has_photos, google, facebook, variantCount: variants.length,
        created: new Date(row.horoshop_created_at || row.created_at).toISOString().slice(0, 10),
        stickers: [...new Set([...(product.stickers || []), ...(row.stickers || [])]
          .map((sticker) => sticker.title || sticker.name).filter(Boolean))]
      };
      targetsById.set(targetId(item), item);
      group.push(item);
    }
    groups.set(product.id, group);
  }
  return { products, modifications, targetsById, groups };
}

export function filteredKeys(catalog, filters) {
  if (!filters) return [];
  const search = normalizeCatalogSearch(filters.search);
  const keys = [];
  for (const [key, row] of catalog.targetsById) {
    if (filters.categories?.length && !filters.categories.includes(row.category)) continue;
    if (filters.brands?.length && !filters.brands.includes(row.brand)) continue;
    if (filters.stickers?.length && !row.stickers.some((title) => filters.stickers.includes(title))) continue;
    if (filters.availability && filters.availability !== row.availability) continue;
    if (filters.visibility === 'visible' && !row.visible) continue;
    if (filters.visibility === 'hidden' && row.visible) continue;
    if (filters.photoStatus === 'with_photos' && !row.hasPhotos) continue;
    if (filters.photoStatus === 'without_photos' && row.hasPhotos) continue;
    if (filters.createdFrom && row.created < filters.createdFrom) continue;
    if (filters.createdTo && row.created > filters.createdTo) continue;
    if (filters.google && row.google !== filters.google) continue;
    if (filters.facebook && row.facebook !== filters.facebook) continue;
    if (search && !normalizeCatalogSearch([row.sku, row.productSku, row.title, row.productTitle, row.brand].join(' ')).includes(search)) continue;
    keys.push(key);
  }
  return keys;
}

export function resolveSelectionEntries(catalog, entries) {
  if (!entries?.length) return { keys: [], ambiguous: [], unmatched: [] };
  const { matched, ambiguous, unmatched } = resolveHoroshopPhotoSelection(entries, catalog);
  const keys = matched.flatMap(({ target }) => target.modificationId
    ? [targetId(target)] : catalog.groups.get(target.productId).map(targetId));
  return { keys, ambiguous, unmatched };
}

export function selectionItems(row, catalog) {
  const keys = new Set(row.mode === 'dynamic' ? filteredKeys(catalog, row.filters) : []);
  for (const key of row.included) keys.add(key);
  for (const key of row.excluded) keys.delete(key);
  return [...keys].map((key) => catalog.targetsById.get(key)).filter(Boolean);
}

export function selectionCounts(items) {
  const products = new Map();
  for (const item of items) {
    const product = products.get(item.productId) || { count: 0, total: item.variantCount };
    product.count += 1;
    products.set(item.productId, product);
  }
  return {
    itemCount: items.length, productCount: products.size,
    modificationCount: items.filter((item) => item.modificationId).length,
    partialProductCount: [...products.values()].filter((product) => product.count < product.total).length,
    withPhotos: items.filter((item) => item.hasPhotos).length,
    googleCount: new Set(items.filter((item) => item.google === 'enabled').map((item) => item.productId)).size,
    facebookCount: new Set(items.filter((item) => item.facebook === 'enabled').map((item) => item.productId)).size
  };
}
