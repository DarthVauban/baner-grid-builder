import { parameterRegistry } from './parameter-registry.service.js';
import { fillSchemas } from './parameter-fill.domain.js';
import { parameterFill } from './parameter-fill.service.js';
import { readStandard } from './parameter-standards.js';
import { registryQuery, mapFields, saveDictionary } from './parameter-registry.domain.js';
import { horoshopParameters } from './parameters.service.js';
import { readParameters, previewParameters, publishParameters, verifyParameters, parametersHistory } from './parameters.domain.js';

export function registerParameterTools(server, userId, runTool) {
  server.registerTool('horoshop_parameters_list', {
    title: 'Модифіковані параметри за артикулами',
    description: 'Read selected SKUs from Workspace by default. Follow nextOffset. Use live=true only for requested store reads. All fields except color are editable, including common and unmapped fields. A common field can affect all variants. Use exact labels and separate multi values with a semicolon and one space (A; B). Only update existing values on direct user request.',
    inputSchema: readParameters, annotations: { readOnlyHint: true, openWorldHint: true }
  }, runTool((args) => horoshopParameters.list(userId, args)));
  server.registerTool('horoshop_parameters_preview', {
    title: 'Перевірити зміни параметрів',
    description: 'Preview all edits together for 30 minutes using local Workspace values. No store read. Show before and proposed after values. Confirmed edits overwrite store values. Equal fields are skipped. If unchanged, do not publish.',
    inputSchema: previewParameters, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  }, runTool((args) => horoshopParameters.preview(userId, args)));
  server.registerTool('horoshop_parameters_publish', {
    title: 'Передати перевірені параметри в Хорошоп',
    description: 'Only after explicit user approval of this exact preview, send all edits in one store import using operationId and confirm=true. Never retry automatically. Sent is not verified. Verification runs at the next catalog sync or manually on request via horoshop_parameters_verify.',
    inputSchema: publishParameters, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true }
  }, runTool((args) => horoshopParameters.publish(userId, args)));
  server.registerTool('horoshop_parameters_verify', {
    title: 'Звірити передані характеристики з Хорошопом',
    description: 'Only on explicit request, read back a pending operation by operationId and save per-field results. Never writes to the store. Prefer local history after synchronization.',
    inputSchema: verifyParameters, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
  }, runTool(args => horoshopParameters.verify(userId, args)));
  server.registerTool('horoshop_parameters_history', {
    title: 'Історія передачі параметрів',
    description: 'Read the last ten publication outcomes for the current user and the selected global list.',
    inputSchema: parametersHistory, annotations: { readOnlyHint: true, openWorldHint: false }
  }, runTool((args) => horoshopParameters.history(userId, args)));
  server.registerTool('horoshop_parameters_registry', {
    title: 'Довідник параметрів і шаблонів',
    description: 'Read synchronized category IDs, field keys, Ukrainian labels, templates, locks and dictionary summaries. Filter onlyNew to inspect unknown fields. Unmapped types are hints only. Pass dictionary for its options. Follow nextOffset. No selection needed.',
    inputSchema: registryQuery, annotations: { readOnlyHint: true, openWorldHint: false }
  }, runTool((args) => parameterRegistry.registry(userId, args)));
  server.registerTool('horoshop_parameters_map', {
    title: 'Зіставити параметри шаблону в робочому просторі',
    description: 'Save verified Ukrainian field labels, types, scope (variant or common) and dictionary links in Workspace only. Bind only verified categoryIds to the exact template. Use generation, revision and exact keys from registry. Never guess from aliases. Protected entries cannot be overwritten. Settings are shared by all categories of a template.',
    inputSchema: mapFields, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
  }, runTool((args) => parameterRegistry.map(userId, args)));
  server.registerTool('horoshop_parameters_dictionary', {
    title: 'Зберегти значення довідника в робочому просторі',
    description: 'Save confirmed options from Horoshop administration in Workspace only. Use generation, revision, name and options with original label, optional string id and optional #RRGGBB hex. Merge by default. Replace only after explicit approval of the complete list. Manual locks are enforced.',
    inputSchema: saveDictionary, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
  }, runTool((args) => parameterRegistry.dictionary(userId, args)));
  server.registerTool('horoshop_parameters_audit', {
    title: 'Перевірити формат характеристики й дублікати',
    description: 'Inspect one mapped template/key, examples, options, pinned sample, aliases and potential duplicate groups. Never merge automatically.',
    inputSchema: readStandard, annotations: { readOnlyHint: true, openWorldHint: false }
  }, runTool(args => parameterRegistry.audit(userId, args)));
  const actions = {
    start: ['Розпочати автозаповнення', 'Start or retrieve a persistent draft for the selected revision. Always exclude color from automatic filling, including retries and legacy drafts. Request 10 workers. Codex must launch workerLimit independent subagents, one per worker number.'],
    status: ['Прогрес і звіт автозаповнення', 'Read counters, worker leases and paged evidence. Follow nextOffset for the report. No fillId means no draft for this revision.'],
    claim: ['Отримати одну позицію', 'Claim one SKU or renew the same worker lease. Research returned fields including common and unmapped fields. Empty fields only by default. Only on explicit user request pass includeExisting with the requested keys, or true for all existing values. Never process color. Repeat the same scope on renewal. Report verifying via fill_progress. waiting means temporarily busy, empty means no unclaimed work.'],
    progress: ['Повідомити етап перевірки характеристик', 'Only for your live claim. Use verifying when checking sources and searching when returning to search. Renew the lease, never submit a result through this command.'],
    submit: ['Зберегти характеристики в чернетці', 'Worker submits just its current claim. One entry per key, values as individual strings, exact variant URLs, evidence and confidence. Omit unknowns or give issue. Canonicalizes and extends unlocked local dictionaries automatically. No shop write.'],
    release: ['Звільнити перерване завдання', 'Release an interrupted worker by its exact active claimId only. Never release a working agent.'],
    control: ['Керувати автозаповненням', 'Coordinator only. Pause cancels active leases. Resume after a requested pause only when authorized. Finish after all jobs have reports.'],
    retry: ['Повторити пошук для вибраних позицій', 'Only on explicit user request. Discards selected unpublished job reports and reopens those positions. Never retry missing fields automatically.'],
    review: ['Відібрати зміни', 'Adjust the finished draft after user review. Specify jobId and key for one field, jobId for a row, neither for all. Invalidates previews.'],
    preview: ['Попередній перегляд автозаповнення', 'Show all accepted changes together using local before values, without a store read. One import only after explicit approval. If unchanged, do not publish.']
  };
  for (const [action, [title, description]] of Object.entries(actions)) {
    server.registerTool('horoshop_parameters_fill_' + action, {
      title, description, inputSchema: fillSchemas[action],
      annotations: { readOnlyHint: action === 'status', destructiveHint: ['retry','control','review'].includes(action),
        openWorldHint: ['claim','submit'].includes(action) }
    }, runTool(args => parameterFill[action](userId, args)));
  }
}
