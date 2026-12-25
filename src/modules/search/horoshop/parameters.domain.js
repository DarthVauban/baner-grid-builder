import { z } from 'zod';
import { AppError } from '../../../lib/app-error.js';
import { isColor, parameterEntries, parameterValues, scalar, validParameterKey } from './parameter-keys.js';
const uuid = z.string().uuid();
const fieldKey = z.string().refine(validParameterKey);
export const readParameters = z.object({
  selectionId: uuid,
  offset: z.number().int().min(0).max(5000).default(0),
  search: z.string().trim().max(160).default(''),
  live: z.boolean().default(false)
}).strict();
export const previewParameters = z.object({
  selectionId: uuid,
  revision: z.number().int().positive(),
  changes: z.array(z.object({
    productId: uuid, modificationId: uuid.nullable(), sku: z.string().trim().min(1).max(500),
    key: fieldKey, before: z.string(), value: z.string().trim().min(1).max(4000)
  }).strict()).min(1)
}).strict();
export const publishParameters = z.object({ operationId: uuid, confirm: z.literal(true) }).strict();
export const verifyParameters = z.object({ operationId: uuid }).strict();
export const parametersHistory = z.object({ selectionId: uuid }).strict();
export const parameterTarget = (item) => item.productId + ':' + (item.modificationId || 'product');

const labels = new Map([['size', 'Розмір'], ['color', 'Колір'], ['memory', 'Обсяг пам’яті'],
  ['volume', 'Об’єм'], ['capacity', 'Ємність'], ['length', 'Довжина']]);

function formatValue(value, multi) {
  if (!multi) return scalar(value);
  const parts = (Array.isArray(value) ? value : [value]).map((part) => scalar(part));
  if (parts.includes(null)) return null;
  return [...new Set(parts.flatMap((part) => part.split(';')).map((s) => s.trim()).filter(Boolean))].sort().join('; ');
}

export function fieldValue(value, type) {
  const formatted = formatValue(value, type === 'multi');
  if (type === 'boolean' && formatted === '1') return 'Так';
  if (type === 'boolean' && formatted === '0') return 'Ні';
  if (formatted !== null) return formatted;
  // An unfamiliar non-empty value is still existing data. Display it and allow replacement.
  return parameterValues(value).join('; ') || JSON.stringify(value);
}

// Keep API keys distinct even when two fields have the same visible Ukrainian name.
export function describeParameters(record, siblings = [], registry, category = '') {
  const groups = [record, ...siblings].map((item) => new Map(parameterEntries(item)));
  const keys = new Set(groups.flatMap((group) => [...group.keys()]));
  for (const key of registry?.keys?.get(category) ?? []) if (validParameterKey(key)) keys.add(key);
  const fields = [];
  for (const key of keys) {
    const color = key === 'color';
    const name = key.slice(key.indexOf('.') + 1);
    const values = groups.map((group) => group.get(key));
    const { field, dictionary, values: observed, hint } = registry?.lookup(category, key) ?? {};
    const metadata = values.find((item) => item && typeof item === 'object' && Object.hasOwn(item, 'value'));
    const label = scalar(metadata?.title ?? metadata?.name);
    const flags = values.map((item) => item?.is_modification ?? item?.isModification);
    const common = field?.scope === 'common' || flags.some((flag) => [false, 0, '0', 'false'].includes(flag));
    const variant = field?.scope === 'variant' || flags.some((flag) => [1, true, '1', 'true'].includes(flag));
    const type = field?.type || (color ? 'color' : values.some(Array.isArray) ? 'multi' : hint || 'text');
    const multi = type === 'multi';
    const normalized = values.map((item) => fieldValue(item, type));
    const different = new Set(normalized.filter(Boolean)).size > 1;
    const kind = color ? 'color' : variant && !common ? 'variant' : different ? 'different' : 'characteristic';
    const value = normalized[0];
    const choices = ['color', 'select', 'multi'].includes(type);
    const observedValues = [...(observed ?? []), ...values.flatMap(parameterValues)];
    const options = type === 'boolean' ? ['Так', 'Ні'] : dictionary ? dictionary.options.map((option) => option.label)
      : choices ? [...new Set(observedValues.flatMap((v) => multi ? v.split(';').map((s) => s.trim()) : [v]).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'uk', { numeric: true })) : [];
    const title = field?.label || label || labels.get(name) || name;
    fields.push({ key, label: title, type, kind,
      value, editable: !isColor({ key, type, kind, label: title }), options, mapped: !!field,
      dictionary: dictionary?.name || '', scope: common ? 'common' : field?.scope || (color ? 'variant' : ''),
      swatches: color && dictionary ? Object.fromEntries(dictionary.options.filter((opt) => opt.hex).map((opt) => [opt.label, opt.hex])) : {} });
  }
  return fields;
}

function validateValue(field, raw) {
  const values = field.type === 'multi' ? raw.split(';').map((v) => v.trim()) : [raw];
  const list = field.type === 'select' || field.type === 'multi';
  if ((field.type === 'boolean' || (list && field.dictionary && field.options.length)) && values.some(v => !field.options.includes(v)) ||
    (list && values.some(v => !v || v.length > 500 || /[;\r\n\t]/u.test(v))) ||
    (field.type === 'number' && !/^-?\d+([.,]\d+)?$/.test(raw)) || new Set(values).size !== values.length) {
    throw new AppError(422, 'PARAMETERS_VALUE', 'Перевірте тип або допустимі значення поля «' + field.label + '».');
  }
  return field.type === 'multi' ? values.sort().join('; ') : raw;
}

export function indexOffers(products, wanted) {
  const result = new Map();
  for (const product of products) {
    const nested = product.modifications ?? product.variants;
    const variants = Array.isArray(nested) && nested.length ? nested : [product];
    for (const row of variants) {
      const article = String(row.article ?? row.sku ?? '').trim();
      if (!wanted.has(article)) continue;
      const parent = String(row.parent_article || product.parent_article || product.article || product.sku || '').trim();
      if (result.has(article)) throw new AppError(409, 'PARAMETERS_DUPLICATE', 'В експорті Хорошопа повторюється артикул ' + article + '.');
      const category = row.parent?.id ?? product.parent?.id ?? row.parent_id ?? product.parent_id;
      result.set(article, { ...row, parent, category: category == null ? '' : String(category) });
    }
  }
  return result;
}

export function validateChanges(rows, changes) {
  const targets = new Map(rows.map((row) => [parameterTarget(row), row]));
  const seen = new Set();
  const articles = new Map();
  return changes.map((change) => {
    const id = parameterTarget(change);
    const row = targets.get(id);
    if (!row || row.sku !== change.sku || (articles.has(change.sku) && articles.get(change.sku) !== id)) {
      throw new AppError(409, 'PARAMETERS_TARGET', 'Склад вибірки або артикул змінився. Оновіть вибірку.');
    }
    articles.set(row.sku, id);
    const field = row.fields.find((entry) => entry.key === change.key);
    if (!field || isColor(field) || isColor(change)) throw new AppError(422, 'PARAMETERS_FIELD', 'Цей параметр недоступний для зміни у ' + row.sku + '.');
    const value = validateValue(field, change.value);
    if (seen.has(id + ':' + field.key)) throw new AppError(422, 'PARAMETERS_NO_CHANGE', 'Приберіть повтори полів.');
    seen.add(id + ':' + field.key);
    // Always use the Workspace snapshot, never the caller's untrusted before value.
    return { ...change, before: field.value, value, label: field.label, kind: field.kind, scope: field.scope, type: field.type, title: row.title,
      productSku: row.productSku, registryRevision: row.registryRevision, categoryId: row.categoryId };
  });
}

export function parameterPayload(changes) {
  const records = new Map();
  for (const change of changes) {
    const { sku, key, type, value } = change;
    const record = records.get(sku) ?? { article: sku };
    if (isColor(change) || !validParameterKey(key)) throw new AppError(422, 'PARAMETERS_FIELD', 'Недоступне поле.');
    if (key.startsWith('top.')) record[key.slice(4)] = type === 'multi' ? value.split(';').map(part => part.trim()) : value;
    else {
      record.characteristics ??= {};
      record.characteristics[key.slice(16)] = value;
    }
    records.set(sku, record);
  }
  return [...records.values()];
}
