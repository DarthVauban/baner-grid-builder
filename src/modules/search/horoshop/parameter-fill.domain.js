import { z } from 'zod';
import { AppError } from '../../../lib/app-error.js';
import { canonical, equivalent, ruleFor } from './parameter-standards.js';
import { validParameterKey } from './parameter-keys.js';

const uuid = z.string().uuid();
const worker = z.number().int().min(1).max(10);
const key = z.string().refine(validParameterKey);
const selectionId = uuid;
const run = { selectionId, fillId: uuid };
const assigned = { ...run, worker };
const claim = { ...assigned, claimId: uuid };
const source = z.string().trim().max(2000).url().refine(s => {
  const url = URL.parse(s);
  return !!url && ['http:', 'https:'].includes(url.protocol) && !url.password && !url.username;
});
const answer = z.object({
  key, values: z.array(z.string().trim().min(1).max(500)).max(60).default([]),
  issue: z.enum(['missing','conflict','format']).optional(),
  sources: z.array(source).max(5).default([]), evidence: z.string().trim().max(1000).default(''),
  confidence: z.enum(['high','medium','low']).optional()
}).strict();
const batch = { ...run, reviewRevision: z.number().int().positive() };
export const fillSchemas = {
  start: z.object({ selectionId, revision: z.number().int().positive(), workerLimit: worker.default(10) }).strict(),
  status: z.object({ selectionId, offset: z.number().int().nonnegative().default(0),
    filter: z.enum(['all','ready','partial','missing','created','issues','pending','working','unchanged']).default('all')
  }).strict(),
  claim: z.object(assigned).strict(),
  progress: z.object({ ...claim, activity: z.enum(['searching','verifying']) }).strict(),
  submit: z.object({ ...claim, answers: z.array(answer).max(250) }).strict(),
  release: z.object({ ...claim, reason: z.string().trim().min(1).max(300) }).strict(),
  control: z.object({ ...run, action: z.enum(['pause','resume','finish']) }).strict(),
  retry: z.object({ ...batch, jobIds: z.array(uuid).min(1).max(100) }).strict(),
  review: z.object({ ...batch, accepted: z.boolean(), jobId: uuid.optional(), key: key.optional() }).strict(),
  preview: z.object(batch).strict()
};
export const fillError = (message, status=409) => new AppError(status,'PARAMETER_FILL',message);
export const fieldId = (sku, name) => JSON.stringify([sku,name]);
export const isColor = field => field.type === 'color' || field.kind === 'color' ||
  /^(?:(?:top|characteristics)\.)?(?:colou?r|колір)$/iu.test(field.key) ||
  /^колір$/iu.test(field.label?.trim() || '');
export const eligible = field => !isColor(field) && field.editable && !field.value &&
  field.scope === 'variant' && field.mapped;
export function reportStatus(fields) {
  const found = fields.filter(f=>f.value).length;
  return !fields.length?'unchanged':!found?'missing':found===fields.length?'ready':'partial';
}

export function describeClaim(row, registry) {
  return row.fields.filter(eligible).map(f => {
    const { values, dictionary } = registry.lookup(row.categoryId, f.key);
    return { key:f.key, label:f.label, type:f.type, dictionary:f.dictionary,
      locked: !!dictionary?.locked, options: f.options, examples:[...(values || [])].slice(0,12),
      standard: ruleFor(registry,row.template,f.key) || null };
  });
}

function resolveAnswer(field, answer, registry, row) {
  const { key, label, dictionary, type } = field;
  const result = { key,label,dictionary,type, sources:answer?.sources || [], evidence:answer?.evidence || '',
    confidence:answer?.confidence || null, proposed:answer?.values || [], created:[], accepted:false };
  const issue = reason => ({ ...result, issue:reason });
  if (!eligible(field)) return issue('unmapped');
  if (!answer || answer.issue || !answer.values.length) return issue(answer?.issue || 'missing');
  if (!answer.sources.length || !answer.evidence || !answer.confidence || answer.confidence==='low') return issue('unconfirmed');
  const data = registry.lookup(row.categoryId,key);
  if (!data.field || data.template !== row.template || data.field.scope !== 'variant' ||
      data.field.type !== type || (data.field.dictionary || '') !== dictionary) return issue('unmapped');
  const rule = ruleFor(registry,row.template,key);
  const resolved = answer.values.map(value => canonical(value, field, data, rule));
  if (resolved.some(v => !v) || (type!=='multi' && resolved.length!==1) ||
      (type==='number' && !/^-?\d+([.,]\d+)?$/u.test(resolved[0]))) return issue('format');
  const distinct = [...new Set(resolved)];
  const value = distinct.sort().join('; ');
  if (value.length>4000 || new Set(distinct.map(equivalent)).size!==distinct.length) return issue('format');
  if (['color','select','multi'].includes(type)) {
    const options = data.dictionary?.options;
    const additions = distinct.filter(v=>!(options ? options.some(o=>o.label===v) : field.options.includes(v)));
    if (additions.length && (!options || data.dictionary.locked)) return issue('protected');
    if (additions.length && (options.length+additions.length>5000 ||
      additions.some(v=>options.some(o=>equivalent(o.label)===equivalent(v))))) return issue('format');
    for (const name of additions) options.push({label:name});
    result.created = additions;
  }
  return { ...result, value, accepted:true };
}

export function reportFor(row, registry, answers, allowed) {
  const byKey = new Map(answers.map(answer=>[answer.key,answer]));
  if (byKey.size!==answers.length || answers.some(a=>!allowed.includes(a.key))) {
    throw fillError('Отримано повтор або поле поза завданням.',422);
  }
  const fields = row.fields.filter(f=>!isColor(f) && !f.value && f.scope!=='common').map(f=>
    resolveAnswer(f,allowed.includes(f.key)?byKey.get(f.key):undefined,registry,row));
  return { status: reportStatus(fields),
    fields, skippedExisting:row.fields.filter(f=>!isColor(f) && f.value && f.scope!=='common').length };
}
