import { z } from 'zod';
import { AppError } from '../../../lib/app-error.js';
import { validParameterKey } from './parameter-keys.js';

const name = z.string().trim().min(1).max(180);
const categoryId = z.string().max(180);
const edit = { generation: z.string().uuid(), revision: z.number().int().nonnegative() };
const locked = z.boolean().optional();
export const registryQuery = z.object({
  categoryId: categoryId.optional(), onlyNew: z.boolean().default(false),
  search: z.string().trim().max(180).default(''), offset: z.number().int().nonnegative().default(0),
  dictionary: name.optional()
}).strict();

export const mapFields = z.object({
  ...edit, categoryIds: z.array(categoryId).min(1).max(100), template: name,
  fields: z.array(z.object({
    key: z.string().refine(validParameterKey), label: name,
    type: z.enum(['text', 'textarea', 'number', 'boolean', 'select', 'multi', 'color']),
    scope: z.enum(['variant', 'common']), dictionary: name.optional(), locked
  }).strict()).max(100)
}).strict();

export const saveDictionary = z.object({
  ...edit, name, locked, replace: z.boolean().default(false),
  options: z.array(z.object({
    id: z.string().trim().min(1).max(120).optional(), label: z.string().trim().min(1).max(500),
    hex: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional()
  }).strict()).min(1).max(5000)
}).strict();

const invalid = (message) => { throw new AppError(422, 'PARAMETER_REGISTRY_INVALID', message); };
const protectedEntry = (entry, manual) => {
  if (entry?.locked && !manual) throw new AppError(409, 'PARAMETER_REGISTRY_LOCKED', 'Ручне зіставлення захищене від оновлення через MCP.');
};
const byName = (value) => value.trim().toLocaleLowerCase('uk-UA');

export function updateDictionary(settings, input, manual) {
  const index = settings.dictionaries.findIndex((d) => d.name === input.name);
  const old = settings.dictionaries[index];
  protectedEntry(old, manual);
  const options = new Map();
  const ids = new Set();
  for (const option of input.options) {
    const key = byName(option.label);
    if (option.label.includes(';') || options.has(key) || (option.id && ids.has(option.id))) {
      invalid('Значення та їхні ID мають бути унікальними. Крапка з комою зарезервована для мультивибору.');
    }
    options.set(key, option);
    if (option.id) ids.add(option.id);
  }
  if (!input.replace) {
    for (const option of old?.options ?? []) {
      if (option.id && ids.has(option.id)) continue;
      const next = options.get(byName(option.label));
      if (next && option.id && option.id !== next.id) invalid('Назва вже існує з іншим ID. Звірте довідник.');
      if (!next) options.set(byName(option.label), option);
    }
  }
  const value = { name: input.name, options: [...options.values()], locked: manual && (input.locked ?? true) };
  if (index < 0) settings.dictionaries.push(value);
  else settings.dictionaries[index] = value;
}

export function updateMappings(settings, input, observed, manual) {
  const categories = new Set(input.categoryIds);
  if (categories.size !== input.categoryIds.length || new Set(input.fields.map((f) => f.key)).size !== input.fields.length) {
    invalid('Приберіть повтори полів або категорій.');
  }
  for (const category of categories) {
    if (!observed.some((row) => row.categoryId === category)) invalid('Категорії немає в поточному каталозі.');
    const binding = settings.bindings.find((row) => row.categoryId === category);
    if (binding && binding.template !== input.template && !manual) {
      invalid('Категорія вже має інший шаблон. Змінити прив’язку можна у робочому просторі.');
    }
    if (binding) binding.template = input.template;
    else settings.bindings.push({ categoryId: category, template: input.template });
  }
  for (const field of input.fields) {
    if (!observed.some((row) => categories.has(row.categoryId) && row.key === field.key)) {
      invalid('Ключ не знайдено в обраних категоріях.');
    }
    if ((field.type === 'color') !== (field.key === 'color') || (field.key === 'color' && field.scope !== 'variant')) {
      invalid('Для системного кольору виберіть тип «Колір» і рівень модифікації.');
    }
    if (field.dictionary && (!['select','multi','color'].includes(field.type) ||
        !settings.dictionaries.some((item) => item.name === field.dictionary))) invalid('Перевірте тип поля та назву довідника.');
    const index = settings.fields.findIndex((item) => item.template === input.template && item.key === field.key);
    protectedEntry(settings.fields[index], manual);
    const value = { ...field, template: input.template, locked: manual && (field.locked ?? true) };
    if (index < 0) settings.fields.push(value);
    else settings.fields[index] = value;
  }
}

export function buildRegistry(observed, settings, revision) {
  const templates = new Map(settings.bindings.map((v) => [v.categoryId, v.template]));
  const fields = new Map(settings.fields.map((v) => [JSON.stringify([v.template, v.key]), v]));
  const dictionaries = new Map(settings.dictionaries.map((v) => [v.name, v]));
  const options = new Map();
  const keys = new Map();
  const hints = new Map();
  const byTemplate = new Map();
  for (const field of settings.fields) {
    if (!byTemplate.has(field.template)) byTemplate.set(field.template, []);
    byTemplate.get(field.template).push(field.key);
  }
  for (const [category, template] of templates) keys.set(category, new Set(byTemplate.get(template)));
  function group(category, key) {
    if (key === 'color') return 'color';
    const template = templates.get(category);
    return JSON.stringify([template ? 'template' : 'category', template || category, key]);
  }
  for (const entry of observed) {
    if (!keys.has(entry.categoryId)) keys.set(entry.categoryId, new Set());
    keys.get(entry.categoryId).add(entry.key);
    const id = group(entry.categoryId, entry.key);
    if (entry.multi) hints.set(id, 'multi');
    else if (entry.list && !hints.has(id)) hints.set(id, 'select');
    if (!options.has(id)) options.set(id, new Set());
    for (const value of entry.values) options.get(id).add(value);
  }
  function lookup(category, key) {
    const template = templates.get(category);
    const field = template && fields.get(JSON.stringify([template, key]));
    const dictionary = field?.dictionary ? dictionaries.get(field.dictionary) : null;
    const id = group(category, key);
    return { template, field, dictionary, values: options.get(id), hint: hints.get(id) };
  }
  return { observed, settings, revision, templates, dictionaries, lookup, keys };
}
