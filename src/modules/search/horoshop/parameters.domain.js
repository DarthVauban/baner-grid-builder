import { z } from 'zod';
import { AppError } from '../../../lib/app-error.js';

const uuid = z.string().uuid();
const fieldName = /^[\p{L}\p{N}_][\p{L}\p{N}_ .()/+%-]{0,127}$/u;
const safeName = (key) => fieldName.test(key) && !['__proto__', 'constructor', 'prototype'].includes(key);
const fieldKey = z.string().refine((key) => key === 'color' ||
  (key.startsWith('characteristics.') && safeName(key.slice(16))));
export const readParameters = z.object({
  selectionId: uuid,
  offset: z.number().int().min(0).max(5000).default(0),
  search: z.string().trim().max(160).default(''),
  live: z.boolean().default(true)
}).strict();
export const previewParameters = z.object({
  selectionId: uuid,
  revision: z.number().int().positive(),
  changes: z.array(z.object({
    productId: uuid, modificationId: uuid.nullable(), sku: z.string().trim().min(1).max(500),
    key: fieldKey, before: z.string().max(500), value: z.string().trim().min(1).max(500)
  }).strict()).min(1).max(100)
}).strict();
export const publishParameters = z.object({ operationId: uuid, confirm: z.literal(true) }).strict();
export const parametersHistory = z.object({ selectionId: uuid }).strict();
export const parameterTarget = (item) => item.productId + ':' + (item.modificationId || 'product');

function scalar(value, depth = 0) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (depth > 4 || typeof value !== 'object') return null;
  if (Array.isArray(value)) return value.length === 0 ? '' : value.length === 1 ? scalar(value[0], depth + 1) : null;
  if (Object.hasOwn(value, 'value')) return scalar(value.value, depth + 1);
  for (const key of ['uk', 'ua', 'title', 'name', 'label', 'ru', 'en']) {
    if (value[key] !== null && value[key] !== undefined) return scalar(value[key], depth + 1);
  }
  return Object.keys(value).length === 0 ? '' : null;
}

function characteristics(record) {
  const data = record?.characteristics;
  if (!data || typeof data !== 'object') return {};
  if (!Array.isArray(data)) return data;
  const fields = {};
  for (const entry of data) {
    const key = entry?.key ?? entry?.alias ?? entry?.code;
    if (typeof key !== 'string' || !safeName(key)) continue;
    fields[key] = Object.hasOwn(fields, key) ? [fields[key], entry] : entry;
  }
  return fields;
}

const labels = new Map([['size', 'Розмір'], ['color', 'Колір'], ['memory', 'Обсяг пам’яті'],
  ['volume', 'Об’єм'], ['capacity', 'Ємність'], ['length', 'Довжина']]);

// A parameter may be blank on this SKU and present on its siblings. Never infer keys from the title.
export function describeParameters(record, siblings = []) {
  const own = characteristics(record);
  const fields = [{ key: 'color', label: 'Колір', value: scalar(record.color), kind: 'color' }];
  const groups = [own, ...siblings.map(characteristics)];
  const names = new Set(groups.flatMap((group) => Object.keys(group).filter(safeName)));
  for (const name of names) {
    const values = groups.map((group) => Object.hasOwn(group, name) ? group[name] : undefined);
    const metadata = values.find((item) => item && typeof item === 'object' && Object.hasOwn(item, 'value'));
    const label = scalar(metadata?.name ?? metadata?.title);
    const flags = values.map((item) => item?.is_modification ?? item?.isModification);
    if (flags.some((flag) => [false, 0, '0', 'false'].includes(flag))) continue;
    const variant = flags.some((flag) => [1, true, '1', 'true'].includes(flag));
    const normalized = values.map((item) => scalar(item));
    const options = [...new Set(normalized.filter(Boolean))].slice(0, 50);
    const kind = variant ? 'variant' : options.length > 1 ? 'different' : 'characteristic';
    const value = !normalized[0] && normalized.includes(null) ? null : normalized[0];
    fields.push({ key: 'characteristics.' + name, label: label || labels.get(name) || name,
      value, kind, options });
  }
  for (const field of fields) {
    if (field.key === 'color') field.options = [...new Set(siblings.map((item) => scalar(item.color)).filter(Boolean))].slice(0, 50);
    field.editable = field.value !== null && field.value.length <= 500;
    if (field.value === null) field.value = 'Складене значення';
  }
  return fields;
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
      result.set(article, { ...row, parent });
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
    if (!field?.editable) throw new AppError(422, 'PARAMETERS_FIELD', 'Цей параметр недоступний для зміни у ' + row.sku + '.');
    if (seen.has(id + ':' + field.key) || change.before === change.value) {
      throw new AppError(422, 'PARAMETERS_NO_CHANGE', 'Приберіть повтори та незмінені значення.');
    }
    seen.add(id + ':' + field.key);
    if (change.before !== field.value) {
      throw new AppError(409, 'PARAMETERS_STALE', 'Для ' + row.sku + ' значення «' + field.label + '» вже змінилося. Оновіть з Хорошопа.');
    }
    return { ...change, label: field.label, kind: field.kind, title: row.title, productSku: row.productSku };
  });
}

export function parameterPayload(changes) {
  const records = new Map();
  for (const { sku, key, value } of changes) {
    const record = records.get(sku) ?? { article: sku };
    if (key === 'color') record.color = value;
    else {
      record.characteristics ??= {};
      record.characteristics[key.slice(16)] = value;
    }
    records.set(sku, record);
  }
  return [...records.values()];
}
