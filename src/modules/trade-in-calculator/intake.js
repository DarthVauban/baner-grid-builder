import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';
import { calculatorCategories, calculatorConnection, calculatorPhotoProducts, calculatorProducts } from './calculator-catalog.js';

const key = z.string().trim().min(1).max(80);
const amount = z.number().int().positive().max(1_000_000);
export const intakeInput = z.object({
  showModelListPhotos: z.boolean().optional(),
  colors: z.array(z.object({
    id: key,
    name: z.string().trim().min(1).max(80),
    hex: z.union([z.literal(''), z.string().regex(/^#[0-9a-f]{6}$/iu)])
  }).strict()).max(6000),
  models: z.array(z.object({
    id: key,
    name: z.string().trim().max(80).regex(/^iPhone\s+\S/iu, 'Укажіть назву моделі iPhone.'),
    photoOfferId: z.uuid().nullable(),
    photoAssetId: z.uuid().transform((value) => value.toLowerCase()).nullish(),
    colorIds: z.array(key).max(50),
    rates: z.array(z.object({
      id: key,
      storageGb: z.number().int().positive().max(16384),
      pricesUah: z.object({ defects: amount, physical: amount, esim: amount }).strict()
    }).strict()).min(1).max(24)
  }).strict()).min(1).max(120)
}).strict().superRefine(({ models, colors }, context) => {
  const distinct = (values) => new Set(values).size === values.length;
  const names = (items) => items.map(({ name }) => name.toLocaleLowerCase('uk-UA'));
  const colorsById = new Map(colors.map((color) => [color.id, color]));
  if (colorsById.size !== colors.length) {
    context.addIssue({ code: 'custom', path: ['colors'], message: 'Ідентифікатори кольорів мають бути унікальними.' });
  }
  if (!distinct(models.map(({ id }) => id)) || !distinct(names(models)) || !distinct(models.flatMap(({ rates }) => rates.map(({ id }) => id)))) {
    context.addIssue({ code: 'custom', path: ['models'], message: 'Моделі та ідентифікатори оцінок мають бути унікальними.' });
  }
  models.forEach((model, index) => {
    if (model.photoOfferId && model.photoAssetId) {
      context.addIssue({ code: 'custom', path: ['models', index, 'photoAssetId'], message: 'Оберіть одне джерело фото для моделі.' });
    }
    if (!distinct(model.rates.map(({ storageGb }) => storageGb))) {
      context.addIssue({ code: 'custom', path: ['models', index, 'rates'], message: 'Обсяги пам’яті моделі мають бути унікальними.' });
    }
    const modelColors = model.colorIds.map((id) => colorsById.get(id)).filter(Boolean);
    if (modelColors.length !== model.colorIds.length || !distinct(names(modelColors))) {
      context.addIssue({ code: 'custom', path: ['models', index, 'colorIds'], message: 'Кольори моделі мають бути унікальними.' });
    }
  });
});

const normalized = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();
const seedKey = (kind, name) => kind + '-' + createHash('sha256').update(name.toLowerCase()).digest('hex').slice(0, 24);

function catalogPhotoCandidates(products) {
  return products.flatMap(({ title, offers }) => {
    const parentTitle = normalized(title);
    return offers.filter(({ imageUrl }) => imageUrl).map(({ title: offerTitle, imageUrl }) => {
      const variantTitle = normalized(offerTitle);
      return { imageUrl, variantTitle, parentTitle: /(?:^| )iphone(?: |$)/u.test(variantTitle) ? '' : parentTitle };
    });
  });
}

function catalogPhotoForModel(name, candidates) {
  const pattern = new RegExp(`(?:^| )${normalized(name)}(?= |$)(?! (?:pro|max|plus|mini|air|ultra|se|e)(?: |$))`, 'u');
  return candidates.find(({ parentTitle, variantTitle }) => pattern.test(variantTitle) || pattern.test(parentTitle))?.imageUrl || '';
}

export async function intakeProducts(db, generation = null) {
  const connection = await calculatorConnection(db, generation);
  const products = connection ? await calculatorProducts(db, connection, await calculatorCategories(db, connection)) : [];
  return { connection, products };
}

export async function loadIntakeSettings(db, saved) {
  if (saved) return { ...saved, showModelListPhotos: saved.showModelListPhotos ?? true };
  const { rows } = await db.query(`
    SELECT id, model, storage_gb, defects_uah, ideal_physical_sim_uah, ideal_esim_uah
    FROM trade_in_iphone_prices ORDER BY model, storage_gb`);
  const models = new Map();
  for (const row of rows) {
    if (!models.has(row.model)) {
      models.set(row.model, { id: seedKey('model', row.model), name: row.model, photoOfferId: null, colorIds: [], rates: [] });
    }
    models.get(row.model).rates.push({
      id: row.id, storageGb: row.storage_gb,
      pricesUah: { defects: row.defects_uah, physical: row.ideal_physical_sim_uah, esim: row.ideal_esim_uah }
    });
  }
  return { models: [...models.values()], colors: [], showModelListPhotos: true };
}

function intakePhotoIds(settings) {
  return [...new Set((settings?.models ?? []).map(({ photoAssetId }) => photoAssetId).filter(Boolean))];
}

async function intakePhotoAssets(db, ids) {
  if (!ids.length) return [];
  const placeholders = ids.map((_, index) => `$${index + 1}`).join(', ');
  const { rows } = await db.query(`SELECT id, url, created_by FROM media_library_assets WHERE id IN (${placeholders})`, ids);
  return rows;
}

export async function assertIntakePhotos(db, settings, previous, userId) {
  const savedIds = new Set(intakePhotoIds(previous));
  const ids = intakePhotoIds(settings).filter((id) => !savedIds.has(id));
  const assets = await intakePhotoAssets(db, ids);
  if (assets.length !== ids.length || assets.some(({ created_by }) => created_by !== userId)) {
    throw new AppError(422, 'TRADE_IN_PHOTO_UNAVAILABLE', 'Власне фото недоступне. Завантажте його ще раз.');
  }
}

export async function intakeModels(db, settings, products, connection = null) {
  const colors = new Map(settings.colors.map((color) => [color.id, color]));
  const uploads = new Map((await intakePhotoAssets(db, intakePhotoIds(settings))).map(({ id, url }) => [id, url]));
  const needsCatalogPhoto = settings.models.filter(({ photoAssetId }) => !uploads.get(photoAssetId));
  const pinnedIds = [...new Set(needsCatalogPhoto.map(({ photoOfferId }) => photoOfferId).filter(Boolean))];
  const catalog = products ?? (connection && needsCatalogPhoto.length
    ? await calculatorPhotoProducts(db, connection, await calculatorCategories(db, connection), pinnedIds) : []);
  const photos = new Map(catalog.flatMap(({ offers }) => offers.filter(({ imageUrl }) => imageUrl).map(({ id, imageUrl }) => [id, imageUrl])));
  let candidates;
  return settings.models.map((model) => ({
    id: model.id,
    name: model.name,
    imageUrl: uploads.get(model.photoAssetId) || photos.get(model.photoOfferId)
      || catalogPhotoForModel(model.name, candidates ??= catalogPhotoCandidates(catalog)),
    colors: model.colorIds.map((id) => colors.get(id)).filter(Boolean)
  }));
}

export function intakeRates(settings) {
  const colors = new Map(settings.colors.map((color) => [color.id, color]));
  return settings.models.flatMap((model) => model.rates.map(({ id, storageGb, pricesUah }) => ({
    id, modelId: model.id, model: model.name, storageGb,
    prices: { defects: pricesUah.defects * 100, physical: pricesUah.physical * 100, esim: pricesUah.esim * 100 },
    colors: model.colorIds.map((colorId) => colors.get(colorId)).filter(Boolean)
  })));
}

export async function intakeForEditor(db, saved) {
  const { products } = await intakeProducts(db);
  const settings = await loadIntakeSettings(db, saved);
  const models = await intakeModels(db, settings, products);
  return { settings, images: Object.fromEntries(models.map(({ id, imageUrl }) => [id, imageUrl])) };
}

export async function searchIntakePhotos(db, query) {
  const connection = await calculatorConnection(db);
  if (!connection) return [];
  const words = query.toLocaleLowerCase('uk-UA').split(/\s+/u);
  const categories = await calculatorCategories(db, connection);
  const products = await calculatorProducts(db, connection, categories, null, words);
  const matches = [];
  for (const product of products) {
    for (const { id, sku, title, imageUrl } of product.offers) {
      const haystack = `${product.title} ${title} ${sku}`.toLocaleLowerCase('uk-UA');
      if (imageUrl && words.every((word) => haystack.includes(word))) matches.push({ id, sku, title, imageUrl });
      if (matches.length >= 24) return matches;
    }
  }
  return matches;
}
