import { createHash } from 'node:crypto';
import { z } from 'zod';
import { calculatorCategories, calculatorConnection, calculatorProducts } from './calculator-catalog.js';

const key = z.string().trim().min(1).max(80);
const amount = z.number().int().positive().max(1_000_000);
export const intakeInput = z.object({
  colors: z.array(z.object({
    id: key,
    name: z.string().trim().min(1).max(80),
    hex: z.union([z.literal(''), z.string().regex(/^#[0-9a-f]{6}$/iu)])
  }).strict()).max(250),
  models: z.array(z.object({
    id: key,
    name: z.string().trim().max(80).regex(/^iPhone\s+\S/iu, 'Укажіть назву моделі iPhone.'),
    photoOfferId: z.uuid().nullable(),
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
  const colorIds = new Set(colors.map(({ id }) => id));
  if (!distinct(colors.map(({ id }) => id)) || !distinct(names(colors))) {
    context.addIssue({ code: 'custom', path: ['colors'], message: 'Кольори мають бути унікальними.' });
  }
  if (!distinct(models.map(({ id }) => id)) || !distinct(names(models)) || !distinct(models.flatMap(({ rates }) => rates.map(({ id }) => id)))) {
    context.addIssue({ code: 'custom', path: ['models'], message: 'Моделі та ідентифікатори оцінок мають бути унікальними.' });
  }
  models.forEach((model, index) => {
    if (!distinct(model.rates.map(({ storageGb }) => storageGb))) {
      context.addIssue({ code: 'custom', path: ['models', index, 'rates'], message: 'Обсяги пам’яті моделі мають бути унікальними.' });
    }
    if (!distinct(model.colorIds) || model.colorIds.some((id) => !colorIds.has(id))) {
      context.addIssue({ code: 'custom', path: ['models', index, 'colorIds'], message: 'Виберіть кольори зі списку калькулятора.' });
    }
  });
});

const normalized = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();
const seedKey = (kind, name) => kind + '-' + createHash('sha256').update(name.toLowerCase()).digest('hex').slice(0, 24);
const hexColor = (hex) => hex?.length === 4 ? '#' + [...hex.slice(1)].map((digit) => digit + digit).join('') : hex || '';

function offersForModel(name, offers) {
  const pattern = new RegExp(`(?:^| )${normalized(name)}(?:$| (?:\\d+ ?(?:гб|gb|тб|tb))(?: |$))`, 'u');
  return offers.filter((offer) => pattern.test(normalized(offer.title)));
}

export async function intakeProducts(db, generation = null) {
  const connection = await calculatorConnection(db, generation);
  const products = connection ? await calculatorProducts(db, connection, await calculatorCategories(db, connection)) : [];
  return { connection, products };
}

export async function loadIntakeSettings(db, saved, offers = []) {
  if (saved) return saved;
  const { rows } = await db.query(`
    SELECT id, model, storage_gb, defects_uah, ideal_physical_sim_uah, ideal_esim_uah
    FROM trade_in_iphone_prices ORDER BY model, storage_gb`);
  const models = new Map();
  const colors = new Map();
  for (const row of rows) {
    if (!models.has(row.model)) {
      const matches = offersForModel(row.model, offers);
      const colorIds = [];
      for (const { color } of matches) {
        if (!color?.label) continue;
        const id = seedKey('color', color.label);
        const hex = hexColor(color.hex);
        if (!colors.has(id) || (!colors.get(id).hex && hex)) colors.set(id, { id, name: color.label, hex });
        if (!colorIds.includes(id)) colorIds.push(id);
      }
      models.set(row.model, { id: seedKey('model', row.model), name: row.model, photoOfferId: null, colorIds, rates: [] });
    }
    models.get(row.model).rates.push({
      id: row.id, storageGb: row.storage_gb,
      pricesUah: { defects: row.defects_uah, physical: row.ideal_physical_sim_uah, esim: row.ideal_esim_uah }
    });
  }
  return { models: [...models.values()], colors: [...colors.values()] };
}

export function intakeModels(settings, offers) {
  const colors = new Map(settings.colors.map((color) => [color.id, color]));
  const photos = new Map(offers.filter((offer) => offer.imageUrl).map((offer) => [offer.id, offer.imageUrl]));
  return settings.models.map((model) => ({
    id: model.id,
    name: model.name,
    imageUrl: photos.get(model.photoOfferId) || offersForModel(model.name, offers).find((offer) => offer.imageUrl)?.imageUrl || '',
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
  const offers = products.flatMap((product) => product.offers);
  const settings = await loadIntakeSettings(db, saved, offers);
  const models = intakeModels(settings, offers);
  return { settings, images: Object.fromEntries(models.map(({ id, imageUrl }) => [id, imageUrl])) };
}

export async function searchIntakePhotos(db, query) {
  const { products } = await intakeProducts(db);
  const words = query.toLocaleLowerCase('uk-UA').split(/\s+/u);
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
