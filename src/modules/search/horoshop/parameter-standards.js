import { z } from 'zod';
import { AppError } from '../../../lib/app-error.js';
import { validParameterKey } from './parameter-keys.js';

const label = z.string().trim().min(1).max(500).regex(/^[^;\r\n\t]+$/u);
export const standardInput = z.object({
  generation: z.string().uuid(), revision: z.number().int().nonnegative(),
  template: z.string().trim().min(1).max(180), key: z.string().refine(validParameterKey),
  sample: label.optional(), aliases: z.array(z.object({ from: label, to: label }).strict()).max(200).default([])
}).strict();
export const readStandard = standardInput.pick({ template: true, key: true });

const number = /\d+(?:[.,]\d+)?/gu;
const clean = (s) => s.normalize('NFC').trim().replace(/\s+/gu, ' ');
const units = new Map([
  ['hz','гц'],['w','вт'],['mah','маг'],['ghz','ггц'],['khz','кгц'],['mhz','мгц'],
  ['gb','гб'],['tb','тб'],['mm','мм'],['cm','см'],['kg','кг'],['inch','″'],['inches','″'],['"','″']
]);
// Only spelling and spacing. Never convert magnitudes, strip qualifiers or split compound names.
export function equivalent(s) {
  return clean(s).replace(/(\d),(?=\d)/gu, '$1.')
    .replace(/(\d)\s*(hz|гц|mah|ма[·⋅]?г|w|вт|ghz|ггц|khz|кгц|mhz|мгц|gb|гб|tb|тб|mm|мм|cm|см|kg|кг|inch|inches|["″])(?=$|[^\p{L}])/giu,
      (_, n, unit) => n + (units.get(unit.toLowerCase()) || unit.replace(/[·⋅]/gu,'')))
    .replace(/(\d)\s*[xх×]\s*(?=\d)/giu,'$1×')
    .replace(/(\d)\s+(?=[\p{L}%″])/gu,'$1').toLowerCase();
}
const pattern = s => equivalent(s).replace(number, '#');
const shape = s => clean(s).replace(number, '#');
const unique = values => [...new Set(values)];
const valid = s => label.safeParse(s).success;
const style = s => /^[A-Z][a-z]+(?: [A-Z][a-z]+)*$/u.test(s) ? 'en'
  : /^[А-ЯІЇЄҐ][а-яіїєґ’'-]+(?: [а-яіїєґ’'-]+)*$/u.test(s) ? 'uk'
    : /^[A-Z]+$/u.test(s) ? 'upper' : '';

export function ruleFor(registry, template, key) {
  return registry.settings.standards?.find(x => x.template === template && x.key === key);
}
export function auditStandard(registry, template, key) {
  const category = [...registry.templates].find(([, value]) => value === template)?.[0];
  const data = category === undefined ? null : registry.lookup(category, key);
  if (!data?.field) throw new AppError(404, 'STANDARD_FIELD', 'Поле не знайдено у шаблоні.');
  const { field, dictionary, values } = data;
  const observed = [...(values || [])].filter(valid);
  const options = dictionary?.options.map(o => o.label) || [];
  const all = unique([...observed,...options]);
  const groups = new Map();
  for (const value of all) {
    const k = equivalent(value);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(value);
  }
  const rule = ruleFor(registry, template, key);
  return { revision: registry.revision, template, key, label: field.label, observed, options,
    sample: rule?.sample || '', aliases: rule?.aliases || [], duplicates: [...groups.values()].filter(g => g.length > 1) };
}

export function setStandard(registry, input) {
  const info = auditStandard(registry, input.template, input.key);
  const { template, key, sample, aliases } = input;
  const values = [...info.observed, ...info.options];
  const targets = info.options.length ? info.options : values;
  if ((sample && !values.includes(sample)) || aliases.some(a => !targets.includes(a.to)) ||
      new Set(aliases.map(a => equivalent(a.from))).size !== aliases.length ||
      aliases.some(a => aliases.some(b => equivalent(a.to) === equivalent(b.from) && b.to !== a.to))) {
    throw new AppError(422, 'STANDARD_INVALID', 'Звірте еталон і відповідники. Ціль має бути наявним значенням, без суперечностей.');
  }
  const standards = registry.settings.standards ??= [];
  const index = standards.findIndex(x => x.template === template && x.key === key);
  const next = { template, key, sample, aliases };
  if (index < 0) standards.push(next);
  else standards[index] = next;
}

function numericStyle(s, samples) {
  const exact = samples.filter(x => pattern(x) === pattern(s));
  const formats = unique(exact.map(shape));
  if (formats.length !== 1) return null;
  const sep = unique(exact.flatMap(x => x.match(/\d[.,]\d/gu) || []).map(x => x[1]));
  const digits = s.match(number) ?? [];
  if (digits.some(x => /[.,]/u.test(x)) && sep.length !== 1) return null;
  return formats[0].replace(/#/gu, () => digits.shift()?.replace(/[.,]/u, sep[0] || '.') || '');
}

// All workers resolve under the same store lock against the latest shared dictionary.
export function canonical(raw, field, data, rule) {
  const input = clean(raw);
  if (!valid(input)) return null;
  const { dictionary, values } = data;
  const observed = [...(values ?? [])].filter(valid);
  const options = dictionary ? dictionary.options.map(o => o.label) : field.options;
  const isChoice = ['color', 'select', 'multi', 'boolean'].includes(field.type);
  const available = isChoice ? options : observed;
  const normalized = equivalent(input);
  const matches = available.filter(x => equivalent(x) === normalized);
  const alias = rule?.aliases.find(a => equivalent(a.from) === equivalent(input));
  if (alias) return available.includes(alias.to) ? alias.to : null;
  const sample = rule?.sample;
  const measured = /\d/u.test(input);
  // With no template examples the first sourced value establishes the format.
  if (!sample && !observed.length && !available.length && field.type !== 'boolean') return input;
  if (sample && ![...observed,...available].includes(sample)) return null;
  if (sample && equivalent(sample) === equivalent(input) && available.includes(sample)) return sample;
  const local = observed.filter(x => equivalent(x) === normalized);
  if (!measured) {
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) return local.length === 1 && matches.includes(local[0]) ? local[0] : null;
    if (field.type === 'number' || field.type === 'boolean') return null;
    const anchor = sample ? [sample] : observed.length ? observed : available;
    return anchor.length && style(input) && anchor.every(x=>style(x)===style(input)) ? input : null;
  }
  const anchors = sample ? [sample] : observed.some(x=>pattern(x)===pattern(input)) ? observed : available;
  const rendered = numericStyle(input, anchors);
  if (rendered && valid(rendered) && equivalent(rendered)===equivalent(input)) {
    if (!matches.length || matches.includes(rendered)) return rendered;
    return null;
  }
  if (sample && pattern(input)!==pattern(sample)) return null;
  if (matches.length === 1 && (!local.length || local.includes(matches[0]))) return matches[0];
  return null;
}
