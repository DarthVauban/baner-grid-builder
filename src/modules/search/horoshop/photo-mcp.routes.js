import { Router, json } from 'express';
import { workspaceAppHtml } from './workspace-app.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { AppError } from '../../../lib/app-error.js';
import { asyncHandler } from '../../../lib/async-handler.js';
import { horoshopPhotoMcpService, photoSourceDomains } from './photo-mcp.service.js';
import { photoMcpIssuer, photoMcpResourceMetadataUrl, photoMcpScope } from './photo-mcp-oauth.service.js';
import { maxImageBytes, referencePriority, referenceSources } from './photo-mcp-images.js';
import { registerSelectionTools } from './selections.mcp.js';
import { registerParameterTools } from './parameters.mcp.js';
import { selectionUserTools } from './selections.service.js';
import { photoFeedSelectionInput } from './photo-feed-selection.js';

const router = Router();
const workspaceAppUri = 'ui://mobile-trend-workspace/workspace-v7';
const selectionId = z.string().uuid();
const searchId = z.string().uuid();
const worker = z.number().int().min(1).max(10);
const imageClaim = { selectionId, searchId, claimId: z.string().uuid() };
const matchRules = [
  'Compare the actual product, ignoring word order, translations, abbreviations and packaging notes such as (Тех.Пак). Use target.searchQuery for all searches. Never require the internal Horoshop SKU on a store page.',
  'Verify brand and model, any explicit manufacturer part number, colour, power, current, port count and types, variant and explicitly listed accessories. A series alias is acceptable only if the same model and variant are proven. Do not invent a cable requirement or assume a different bundle. Reject conflicting or ambiguous products, including unbranded lookalikes.'
].join(' ');
const storeWorkflow = [
  'For marketplace and recheck claims, open https://www.google.com/search?q= plus the URL-encoded target.searchQuery in your own tab. Inspect the leading relevant results first. Submit the first verified priority match immediately.',
  'If needed, simplify to brand plus model, check aliases and focus site: queries on the remaining stores. For recheck, independently verify the strongest candidates using an alternative query. Submit via horoshop_photo_submit_search_result. Never reuse rejected URLs.'
].join(' ');
const dispatchRules = [
  'Follow claim.role on every claim. With workerLimit=10 a first store miss goes to recheck by a different subagent numbered 1–8. Monitor recheckCount and recheckExcludedWorker. Even for one item dispatch another eligible worker if needed.',
  'When store work runs out, workers 1–8 help worker 9 on manufacturer claims in their own tabs. Keep the original worker number, use horoshop_photo_submit_manufacturer. Redispatch idle helpers for pending references. Only worker 10 illustrates.'
].join(' ');
const referenceInstructions = [
  `For manufacturer claims, worker 9 and helpers search Google in their own Chrome Browser Use tabs in this order: ${referenceSources.map(({ label }) => label).join(' → ')}.`,
  'Move on only if no usable exact reference exists at the current priority. Check distributor authorization. For international sites use targeted site: queries and the exact model code, including local-language queries when useful.',
  'Open the live individual product page after redirects. Confirm the image belongs to the selected variant and shows the unobstructed product. Never accept a similar item, ambiguous variants, snippets, search results or lists.',
  'Submit the first verified page and direct image URL via horoshop_photo_submit_manufacturer. Include exact match evidence and why earlier sources failed. Set checkedSources to the ordered prefix of claim.referencePriority through the selected source. Use both URLs null only after checking the entire list. Report CAPTCHA and technical blockers instead of guessing or claiming absence.'
].join(' ');
const sourcePriority = `Search Google for ${photoSourceDomains.slice(0, -1).join(', ')} in that order. Use ${photoSourceDomains.at(-1)} only after no exact live product card was confirmed on the four priority stores.`;
const browserMethod = 'Use Google through Codex Browser Use in Chrome, targeting the dedicated tab assigned to your worker. Use tab-scoped browser APIs and DOM inspection. Do not use native desktop Computer Use, built-in web search, shell requests, or pre-cached results.';
const sourceUrl = z.string().max(2_000).nullable().describe('The final HTTPS URL from a successful live opening of the exact individual product card in the Chrome worker tab after all redirects. Never a cached-only URL, catalogue, category, search result, product list, or error page. Use null when the current card cannot be verified after completing the store search.');
const reason = z.string().trim().min(1).max(500);
const source = z.object({
  productId: z.string().uuid(),
  modificationId: z.string().uuid().nullable().optional(),
  sourceUrl,
  reason
});

const searchInstructions = [
  'Open the interactive parameter dashboard with mobile_trend_workspace view=parameters and optional user-chosen globalSelectionId. For requested automatic parameter filling only, use horoshop_parameters_fill_start with workerLimit 10, then launch all free worker slots as parallel Codex subagents. Each loops claim, research one assigned SKU using any reliable web sources, report phase changes via horoshop_parameters_fill_progress, submit with evidence or skip. Common and unmapped characteristics are eligible. Always exclude color. Skip existing values unless the user explicitly requests them. Only then set includeExisting on claim to specific keys or true for all. Never touch another worker or completed item. Monitor status, respect pause, finish, report. Do not publish without explicit approval of a fresh preview.',
  'Use horoshop_selections_* for global lists and apply only a user-chosen list. For local templates and dictionary values use horoshop_parameters_registry, horoshop_parameters_map and horoshop_parameters_dictionary without opening a selection. For variant parameters use tool=parameters, read horoshop_parameters_list, preview exact edits and publish only after explicit user approval. Photo search requires the returned photoSelectionId. The following instructions apply to photo search only.',
  'Read every page of the selection. Verify Chrome Browser Use. Start with workerLimit=10 for the full workflow. Roles 1–8 search stores. With eight slots and at least eight positions start all eight in parallel. Reserve 9 for extended reference search and 10 for ImageGen editing. Start these roles as manufacturerCount and illustratorCount become positive, even while stores are busy. On smaller pools reuse freed slots with the same role numbers. Assign each worker selectionId, searchId and worker number.',
  dispatchRules,
  'Store claims require at least one usable clean product photo without boxes or advertising overlays. Only after all five stores fail, submit null with evidence. A second independent miss queues extended research.',
  browserMethod,
  'Each worker creates one new Chrome tab on https://www.google.com/, reports its tab ID to the coordinator, and reuses only that tab for the entire claim/search/submit loop. Wait until the workers are ready, then start them together. Never claim, navigate, or close existing user tabs or another worker’s tab. Close your own temporary tab when your work is completed.',
  matchRules,
  storeWorkflow,
  sourcePriority,
  'Open the candidate in the same Chrome tab and inspect the rendered individual product card and its final URL after redirects. An out-of-stock item is acceptable if its exact card and photos are accessible. Reject categories, search results, lists, other products, homepages, inaccessible pages and error pages. Search snippets, cached or stale snapshots alone are insufficient.',
  'Immediately submit the confirmed final product URL and concise match evidence, or null with a concise reason only after the permitted store search has failed to establish an exact match. For Prom or null, include which priority stores were checked. After acceptance, take the next claim in the same Chrome tab. For rejected parser sources, try a different product page.',
  'If Chrome Browser Use is unavailable, a tab is lost, Google displays a CAPTCHA or a technical failure interrupts the search, report the blocker to the coordinator and preserve or release the unfinished claim. Do not substitute a different search method or record a technical blocker as an exhaustively searched not-found result.',
  referenceInstructions,
  'Role 10 gets horoshop_photo_get_reference, inspects that image and edits it with ImageGen using that exact reference. Pure white #FFFFFF, product alone, remove packaging and promotional text. Preserve geometry, colour, ports, controls, accessories and factory markings. Never invent hidden details. Compare the result to the original and call horoshop_photo_submit_illustration. Use null for unsuitable references, never for unavailable tools. Pass image bytes programmatically, never print Base64.',
  'Never duplicate a reservation. The coordinator monitors live preview status, redistributes released or expired work, starts replacement workers for rejected or unfinished sources when Chrome is available, and finishes only when the search and parser have reached terminal states or reports a concrete blocker. The human selects and sends photographs in Photo Parser.',
  'The Mobile Trend Workspace app can list owned selections, report worker activity and pause the search. When claim or report returns paused or stale, stop claiming in this worker and tell the coordinator. Use horoshop_photo_report_search_progress with the current claim before starting a focused search, verifying an individual card, or illustrating. Report a concrete technical blocker before releasing the claim.'
].join(' ');

function toolResult(data, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], isError };
}

function runTool(action, format = toolResult) {
  return async (args) => {
    try {
      const result = await action(args);
      if (result.image) return { content: [{ type: 'image', mimeType: 'image/webp', data: result.image.toString('base64') }] };
      return format(result);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return toolResult({ code: error.code, message: error.message }, true);
    }
  };
}

export function buildPhotoMcpServer(userId, service = horoshopPhotoMcpService) {
  const server = new McpServer({ name: 'mt-workspace-horoshop-photos', version: '1.11.0' }, { instructions: searchInstructions });
  server.registerResource('mobile-trend-workspace-photos', workspaceAppUri, {
    title: 'Mobile Trend Workspace · Хорошоп', mimeType: 'text/html;profile=mcp-app'
  }, async () => ({
    contents: [{
      uri: workspaceAppUri, mimeType: 'text/html;profile=mcp-app', text: workspaceAppHtml,
      _meta: {
        ui: { csp: { connectDomains: [], resourceDomains: [] } },
        'openai/ui': { availableDisplayModes: ['inline', 'fullscreen'], preferredDisplayMode: 'fullscreen' }
      }
    }]
  }));
  server.registerTool('mobile_trend_workspace', {
    title: 'Mobile Trend Workspace',
    description: 'Open the interactive Horoshop workspace. Use view=parameters for the live characteristics dashboard, optionally globalSelectionId for a user-chosen global selection. Opening never starts research or publishes. Use selectionId only for an owned photo queue.',
    inputSchema: { selectionId: selectionId.optional(), view: z.enum(['photos','parameters']).optional(),
      globalSelectionId: selectionId.optional() },
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: {
      ui: { resourceUri: workspaceAppUri },
      'openai/ui': { entrypoints: [{ type: 'global' }, { type: 'thread' }] }
    }
  }, runTool(async ({ selectionId: id, view = 'photos', globalSelectionId }) => {
    if ((view === 'parameters' && id) || (view === 'photos' && globalSelectionId)) {
      throw new AppError(422, 'WORKSPACE_VIEW', 'Перевірте тип вибірки для цього розділу.');
    }
    if (view === 'parameters') {
      const tools = await selectionUserTools(service.db, userId);
      if (!tools.includes('horoshop_selections') || !tools.includes('horoshop_modification_parameters')) {
        throw new AppError(403, 'TOOL_ACCESS_DENIED', 'Немає доступу до характеристик.');
      }
    }
    if (id) await service.selection(userId, id, { includeSearch: false });
    return { selectionId: id ?? null, view, globalSelectionId: globalSelectionId ?? null,
      workspaceUrl: new URL('/tools/horoshop-photo-parser', photoMcpIssuer).href };
  }, (data) => ({ ...toolResult(data), structuredContent: data })));
  server.registerTool('horoshop_photo_list_selections', {
    title: 'Вибірки фото товарів',
    description: 'List owned selections in the connected Horoshop catalog. Follow nextOffset. Use the user-selected queue. Do not select a personal copy automatically.',
    inputSchema: { offset: z.number().int().nonnegative().optional() },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, runTool(async ({ offset = 0 }) => {
    const tools = await selectionUserTools(service.db, userId);
    return {
      ...await service.listSelections(userId, offset),
      canUseSelections: tools.includes('horoshop_selections'),
      canUseParameters: tools.includes('horoshop_selections') && tools.includes('horoshop_modification_parameters'),
      workspaceUrl: new URL('/tools/horoshop-photo-parser', photoMcpIssuer).href
    };
  }));
  server.registerTool('horoshop_photo_workspace_snapshot', {
    title: 'Стан вибірки',
    description: 'Read the complete owned selection and live progress for display in the interactive workspace.',
    inputSchema: { selectionId },
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: { ui: { visibility: ['app'] } }
  }, runTool(({ selectionId: id }) => service.selection(userId, id), (data) => ({
    ...toolResult({ id: data.id, name: data.name, total: data.targets.length }),
    _meta: { selection: data }
  })));
  server.registerTool('horoshop_photo_selection', {
    description: `Read targets, sourceDomains in search priority order, overall search-session progress and live parser status for one owned Horoshop selection. ready_for_review means the desktop reported usable local previews. Follow nextOffset for larger selections. ${sourcePriority}`,
    inputSchema: { selectionId, offset: z.number().int().nonnegative().optional() },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, runTool(async ({ selectionId: id, offset = 0 }) => {
    const selection = await service.selection(userId, id);
    const end = offset + 40;
    return {
      ...selection, targets: selection.targets.slice(offset, end), total: selection.targets.length,
      nextOffset: end < selection.targets.length ? end : null, sourceDomains: photoSourceDomains
    };
  }));
  server.registerTool('horoshop_photo_set_feeds', {
    title: 'Відмітити рекламні фіди',
    description: 'Set Google Merchant and Facebook feed preferences for a parent product in an owned photo selection. Use input {productId, google?, facebook?} to change specified preferences, or {allWithPhotos:true} to mark both channels only for parents whose selected photo targets all have actual selected photos in Workspace. Desktop previews alone do not qualify. The marks are sent after successful photo publication in Horoshop or via the separate horoshop_photo_publish_feeds action. Only use on explicit user request; false removes the pending preference, it does not disable an existing feed. Requires access to product feeds.',
    inputSchema: { selectionId, input: photoFeedSelectionInput },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, runTool(({ selectionId: id, input }) => service.setSelectionFeeds(userId, id, input)));
  server.registerTool('horoshop_photo_publish_feeds', {
    title: 'Передати рекламні фіди',
    description: 'Queue activation of all currently marked Google Merchant and Facebook preferences for an owned photo selection, independently of photo readiness or publication. Existing feeds in Horoshop are preserved. Queued marks are consumed and result includes feedOperationIds. Only call on an explicit request to publish advertising feeds. Requires access to product feeds.',
    inputSchema: { selectionId },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, runTool(({ selectionId: id }) => service.publishSelectionFeeds(userId, id)));
  server.registerTool('horoshop_photo_feed_operations', {
    title: 'Статус рекламних фідів вибірки',
    description: 'Read the recent feed activation operations resulting from the user’s marked photo selections. Optionally filter by selectionId, including a completed and removed photo selection. Requires access to product feeds.',
    inputSchema: { selectionId: selectionId.optional() },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, runTool(({ selectionId: id }) => service.feedOperations(userId, id)));
  server.registerTool('horoshop_photo_submit_sources', {
    description: `Queue live-verified final HTTPS product page URLs for exact targets. ${browserMethod} ${sourcePriority} Confirm the rendered individual card and final URL after redirects. Reject category/search/list URLs, stale snapshots and inaccessible cards. Use null with a reason after the permitted store search failed. For failed or rejected jobs use a different product page. This action prepares previews locally for manual review.`,
    inputSchema: { selectionId, sources: z.array(source).min(1).max(25) },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  }, runTool(({ selectionId: id, sources }) => service.submitSources(userId, id, sources)));
  server.registerTool('horoshop_photo_start_search', {
    description: `Coordinator: start or resume with workerLimit=10. Use limits 1–8 for legacy store-only sessions. Monitor manufacturerCount and illustratorCount until all queues and the parser finish. ${dispatchRules}`,
    inputSchema: { selectionId, workerLimit: worker },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  }, runTool(({ selectionId: id, workerLimit }) => service.search.start(userId, id, workerLimit)));
  server.registerTool('horoshop_photo_pause_search', {
    title: 'Призупинити пошук',
    description: 'Pause an owned search. Release unfinished browser claims; in-flight submissions may complete. Prevent new claims until the coordinator resumes with start_search. Existing desktop previews are preserved.',
    inputSchema: { selectionId, searchId },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, runTool(({ selectionId: id, searchId: session }) => service.search.pause(userId, id, session)));
  server.registerTool('horoshop_photo_report_search_progress', {
    description: 'Worker: report activity for the current claim when entering a store, verifying a card, illustrating, or hitting a technical blocker. This updates progress without submitting a source.',
    inputSchema: {
      selectionId, searchId, worker, claimId: z.string().uuid(),
      phase: z.enum(['searching', 'verifying', 'illustrating', 'blocked']),
      domain: z.string().trim().max(120).regex(/^[a-z0-9.-]*$/iu).optional(),
      message: z.string().trim().max(240).optional()
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, runTool(({ selectionId: id, searchId: session, worker: slot, claimId, ...activity }) =>
    service.search.report(userId, id, session, slot, claimId, activity)));
  server.registerTool('horoshop_photo_review_gallery', {
    title: 'Прев’ю фото товару',
    description: 'Return the temporary thumbnail gallery for one owned desktop run, or original and generated illustration previews. The image bytes are for the interactive app only.',
    inputSchema: { selectionId, runId: z.string().uuid() },
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: { ui: { visibility: ['app'] } }
  }, runTool(({ selectionId: id, runId }) => service.reviewGallery(userId, id, runId), ({ target, gallery, updatedAt }) => {
    const data = { target, updatedAt, count: gallery?.images?.length ?? 0, sourceKind: gallery?.sourceKind ?? null };
    return { ...toolResult(data), structuredContent: data, _meta: { gallery } };
  }));
  server.registerTool('horoshop_photo_claim_search_target', {
    description: `Claim or renew one target and reuse your own Chrome tab. ${dispatchRules} ${browserMethod} ${matchRules} ${storeWorkflow} ${sourcePriority} ${referenceInstructions} Worker 10 calls horoshop_photo_get_reference and edits with ImageGen. Submit before claiming another. Idle applies only to your worker.`,
    inputSchema: { selectionId, searchId, worker },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, runTool(({ selectionId: id, searchId: session, worker: slot }) => service.search.claim(userId, id, session, slot)));
  server.registerTool('horoshop_photo_submit_search_result', {
    description: `For marketplace or recheck claims only. Immediately submit the final live card verified in Chrome after redirects with evidence and a clean product photo. ${matchRules} ${sourcePriority} If submitting Prom or null, explain which priority stores were checked. Use null only after the simplified query and remaining stores failed. Report browser failures or CAPTCHA to the coordinator, retaining or releasing the claim. Continue claiming targets after accepted=true.`,
    inputSchema: { selectionId, searchId, worker: worker.max(8), claimId: z.string().uuid(), sourceUrl, reason },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  }, runTool(({ selectionId: id, searchId: session, worker: slot, claimId, ...result }) =>
    service.search.submit(userId, id, session, slot, claimId, result)));
  server.registerTool('horoshop_photo_submit_manufacturer', {
    description: `Only for claim.role=manufacturer. Keep your assigned worker number. ${matchRules} ${referenceInstructions} Use a direct JPEG/PNG/WebP URL. Do not reuse rejected images or the five primary stores.`,
    inputSchema: { ...imageClaim, worker: worker.max(9), catalogUrl: z.string().min(1).max(2000).nullable(),
      checkedSources: z.array(z.enum(referencePriority)).min(1).max(referencePriority.length)
        .describe('In order, starting at manufacturer and ending with the matching source. Include all entries when no match exists.'),
      imageUrl: z.string().min(1).max(2000).nullable(), reason },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  }, runTool((args) => service.search.manufacturer(userId, args)));
  server.registerTool('horoshop_photo_get_reference', {
    description: 'Worker 10 only. Inspect the verified reference image and use it as the image input to ImageGen. In code mode render the returned image content block with image(result.content[0]).',
    inputSchema: { ...imageClaim, worker: z.literal(10) },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, runTool((args) => service.search.reference(userId, args)));
  server.registerTool('horoshop_photo_submit_illustration', {
    description: 'Worker 10 only. Provide referenceId from claim.reference.id. Send edited JPEG/PNG/WebP up to 8 MiB. In code mode retain ImageGen output, inspect it, then pass result.image_url.split(",")[1] programmatically as imageBase64. Never type or print the bytes. Use null with reason only for an unusable reference. Report technical blockers. Queues both photos for manual desktop comparison.',
    inputSchema: { ...imageClaim, worker: z.literal(10), referenceId: z.string().uuid(),
      imageBase64: z.string().min(1).max(Math.ceil(maxImageBytes / 3) * 4).nullable(), reason },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, runTool((args) => service.search.illustrate(userId, args)));
  server.registerTool('horoshop_photo_release_search_worker', {
    description: 'Coordinator: return an interrupted worker’s unfinished claim to the shared search queue so a replacement can claim it. In-flight submissions retain their reservation until completion or expiry.',
    inputSchema: { selectionId, searchId, worker },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, runTool(({ selectionId: id, searchId: session, worker: slot }) => service.search.release(userId, id, session, slot)));
  server.registerTool('horoshop_photo_finish_search', {
    description: 'Coordinator: record completion only when there are no unclaimed or claimed targets, no queued/running parser jobs, and all results have reached review, transfer, or attention. Returns current progress and stays open when more work remains.',
    inputSchema: { selectionId, searchId },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, runTool(({ selectionId: id, searchId: session }) => service.search.finish(userId, id, session)));
  registerSelectionTools(server, userId, runTool);
  registerParameterTools(server, userId, runTool);
  return server;
}

// Authenticate before allowing the larger JSON body used by the illustration tool.
router.all('/', asyncHandler(async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  // This endpoint is for registered MCP clients and does not use browser sessions.
  if (req.get('origin')) {
    res.status(403).json({ error: 'Browser origins are not accepted on this endpoint.' });
    return;
  }
  let userId;
  try {
    userId = await horoshopPhotoMcpService.authenticate(req.get('authorization'));
  } catch (error) {
    if (error.status === 401) {
      res.set('WWW-Authenticate', `Bearer realm="horoshop-photo-mcp", resource_metadata="${photoMcpResourceMetadataUrl}", scope="${photoMcpScope}"`);
    }
    throw error;
  }
  if (req.method !== 'POST') {
    res.set('Allow', 'POST').status(405).end();
    return;
  }
  res.locals.photoMcpUserId = userId;
  next();
}), json({ limit: '12mb', inflate: false }), asyncHandler(async (req, res) => {
  if (req.body?.params?.name !== 'horoshop_photo_submit_illustration'
    && Buffer.byteLength(JSON.stringify(req.body ?? null)) > 128 * 1024) {
    throw new AppError(413, 'PHOTO_MCP_BODY_LIMIT', 'Завеликий запит MCP.');
  }
  const server = buildPhotoMcpServer(res.locals.photoMcpUserId);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.once('close', () => void server.close());
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}));

export default router;
