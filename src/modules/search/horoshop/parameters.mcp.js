import { parameterRegistry } from './parameter-registry.service.js';
import { registryQuery, mapFields, saveDictionary } from './parameter-registry.domain.js';
import { horoshopParameters } from './parameters.service.js';
import { readParameters, previewParameters, publishParameters, parametersHistory } from './parameters.domain.js';

export function registerParameterTools(server, userId, runTool) {
  server.registerTool('horoshop_parameters_list', {
    title: 'Модифіковані параметри за артикулами',
    description: 'Read exact selected SKUs. Use live=true for current Horoshop values. Follow nextOffset. Only edit returned keys with editable=true. Use exact options for lists. Join multi labels with semicolons. Read horoshop_parameters_registry for mappings and dictionaries. A characteristic may be shared across the product unless marked variant. Never infer changes from titles alone.',
    inputSchema: readParameters, annotations: { readOnlyHint: true, openWorldHint: true }
  }, runTool((args) => horoshopParameters.list(userId, args)));
  server.registerTool('horoshop_parameters_preview', {
    title: 'Перевірити зміни параметрів',
    description: 'Create an owner-only 30 minute preview of 1–100 requested field edits. Pass productId, modificationId, sku, key, before and value exactly. Rechecks selection and store. Show the user before and after values and flag unconfirmed characteristic scope before publishing.',
    inputSchema: previewParameters, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
  }, runTool((args) => horoshopParameters.preview(userId, args)));
  server.registerTool('horoshop_parameters_publish', {
    title: 'Передати перевірені параметри в Хорошоп',
    description: 'Writes to the live store. Only after explicit user approval of this exact preview. Pass operationId and confirm=true. Never retry a failed or unverified write automatically. Report each verification result.',
    inputSchema: publishParameters, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true }
  }, runTool((args) => horoshopParameters.publish(userId, args)));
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
}
