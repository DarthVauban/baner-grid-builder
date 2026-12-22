import { z } from 'zod';
import {
  createSelectionInput, selectionRevision, previewSelectionInput, selectionTool, shareSelectionInput, updateSelectionInput
} from './selections.domain.js';
import { horoshopSelections as selections } from './selections.service.js';

function page(items, offset = 0) {
  const end = offset + 50;
  return { items: items.slice(offset, end), total: items.length, nextOffset: end < items.length ? end : null };
}

export function registerSelectionTools(server, userId, runTool) {
  const selectionId = z.string().uuid().describe('Global selection ID, distinct from a photo queue ID.');
  const offset = z.number().int().nonnegative().optional();
  const read = { readOnlyHint: true, openWorldHint: false };
  const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
  server.registerTool('horoshop_selections_list', {
    title: 'Вибірки товарів Хорошоп', description: 'List personal and shared global selections. Follow nextOffset. Never auto-select based on recency or the New flag.',
    inputSchema: { offset }, annotations: read
  }, runTool(async (args) => page(await selections.list(userId), args.offset)));
  server.registerTool('horoshop_selections_options', {
    title: 'Фільтри каталогу', description: 'Read available category IDs, brands, stickers and availability for global selection filters.',
    inputSchema: {}, annotations: read
  }, runTool(() => selections.options(userId)));
  server.registerTool('horoshop_selections_preview', {
    title: 'Попередній перегляд вибірки', description: 'Resolve exact SKUs and titles (entries), filters, targets, sourceIds or an owned photoSelectionId. Check ambiguous and unmatched entries. A null modificationId selects the whole product.',
    inputSchema: { input: previewSelectionInput, offset }, annotations: read
  }, runTool(async (args) => {
    const { items, ...info } = await selections.preview(userId, args.input);
    return { ...info, ...page(items, args.offset) };
  }));
  server.registerTool('horoshop_selections_get', {
    title: 'Склад вибірки', description: 'Read a global selection by modification, including the current revision. Use opened=true only when the user opens it, to clear their New flag.',
    inputSchema: { selectionId, offset, opened: z.boolean().optional() },
    annotations: { ...write, idempotentHint: true }
  }, runTool(async ({ selectionId: id, offset: start, opened }) => {
    const { items, ...info } = await selections.detail(userId, id, { opened });
    return { ...info, ...page(items, start) };
  }));
  server.registerTool('horoshop_selections_create', {
    title: 'Створити вибірку', description: 'Create a private fixed selection by default. Dynamic mode reevaluates filters on each read. Use sourceIds to copy or merge selections as a fixed snapshot.',
    inputSchema: { input: createSelectionInput }, annotations: write
  }, runTool(({ input }) => selections.save(userId, input)));
  server.registerTool('horoshop_selections_update', {
    title: 'Оновити вибірку', description: 'Owner only. Use current revision to rename, add entries/targets/sourceIds, remove exact targets via exclude or update dynamic filters. Manual changes persist across refreshes.',
    inputSchema: { selectionId, input: updateSelectionInput }, annotations: { ...write, destructiveHint: true }
  }, runTool(({ selectionId: id, input }) => selections.save(userId, input, id)));
  server.registerTool('horoshop_selections_pin', {
    title: 'Закріпити вибірку', description: 'Pin or unpin this selection for the current user.',
    inputSchema: { selectionId, pinned: z.boolean() }, annotations: { ...write, idempotentHint: true }
  }, runTool(({ selectionId: id, pinned }) => selections.pin(userId, id, pinned)));
  server.registerTool('horoshop_selections_share', {
    title: 'Доступ до вибірки', description: 'Only on explicit request, grant read/use access to the specified Workspace email or revoke a named member using revokeUserId. Owner only.',
    inputSchema: { selectionId, input: shareSelectionInput }, annotations: { ...write, destructiveHint: true }
  }, runTool(({ selectionId: id, input }) => selections.share(userId, id, input)));
  server.registerTool('horoshop_selections_delete', {
    title: 'Видалити вибірку', description: 'Only on explicit request, delete an owned global selection at the current revision. Existing working queues remain independent.',
    inputSchema: { selectionId, revision: selectionRevision }, annotations: { ...write, destructiveHint: true }
  }, runTool(({ selectionId: id, revision }) => selections.remove(userId, id, revision)));
  server.registerTool('horoshop_selections_apply', {
    title: 'Відкрити в інструменті', description: 'Apply an explicitly selected global list. photos creates or resumes a personal working copy and returns photoSelectionId for horoshop_photo_* tools. parameters keeps individual modifications and returns the selectionId and revision for horoshop_parameters_list. Other tools resolve unique parent IDs; partialProductCount indicates expanded groups. No external publication.',
    inputSchema: { selectionId, tool: selectionTool, fresh: z.boolean().optional().describe('Only for photos on explicit request. Keep the old queue and create a fresh snapshot.') }, annotations: write
  }, runTool(({ selectionId: id, tool, fresh }) => selections.apply(userId, id, tool, fresh)));
}
