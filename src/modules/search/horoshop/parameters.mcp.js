import { horoshopParameters } from './parameters.service.js';
import { readParameters, previewParameters, publishParameters, parametersHistory } from './parameters.domain.js';

export function registerParameterTools(server, userId, runTool) {
  server.registerTool('horoshop_parameters_list', {
    title: 'Модифіковані параметри за артикулами',
    description: 'Read exact selected SKUs. Use live=true for current Horoshop values. Follow nextOffset. Only edit returned keys with editable=true. A characteristic may be shared across the product unless marked variant. Never infer changes from titles alone.',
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
}
