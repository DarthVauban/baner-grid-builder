import { Router, json } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { AppError } from '../../../lib/app-error.js';
import { asyncHandler } from '../../../lib/async-handler.js';
import { horoshopPhotoMcpService, photoSourceDomains } from './photo-mcp.service.js';
import { photoMcpResourceMetadataUrl, photoMcpScope } from './photo-mcp-oauth.service.js';
import { maxImageBytes, referencePriority, referenceSources } from './photo-mcp-images.js';

const router = Router();
const selectionId = z.string().uuid();
const searchId = z.string().uuid();
const worker = z.number().int().min(1).max(10);
const imageClaim = { selectionId, searchId, claimId: z.string().uuid() };
const referenceInstructions = [
  `Worker 9 searches Google in its own Chrome Browser Use tab in this order: ${referenceSources.map(({ label }) => label).join(' → ')}.`,
  'Move on only if no usable exact reference exists at the current priority. Check distributor authorization. For international sites use targeted site: queries and the exact model code, including local-language queries when useful.',
  'Open the live individual product page after redirects. Confirm exact model, SKU or manufacturer code when available, colour, modification and included accessories. Reject any unconfirmed or conflicting variant detail or product code supplied by the selection. Confirm the image belongs to the selected variant and shows the unobstructed product. Never accept a similar item, ambiguous variants, snippets, search results or lists.',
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
  'Read every page of the selection. Verify Chrome Browser Use. Start with workerLimit=10 for the full workflow. Roles 1–8 search stores. With eight slots and at least eight positions start all eight in parallel. Reserve 9 for extended reference search and 10 for ImageGen editing. Start these roles as manufacturerCount and illustratorCount become positive, even while stores are busy. On smaller pools reuse freed slots with the same role numbers. Assign each worker selectionId, searchId and worker number.',
  'Workers 1–8 must find at least one usable clean product photo, without boxes or advertising overlays. If no suitable exact store card exists after all five stores, submit null with evidence to queue role 9. The following Google workflow applies to store search.',
  browserMethod,
  'Each worker creates one new Chrome tab on https://www.google.com/, reports its tab ID to the coordinator, and reuses only that tab for the entire claim/search/submit loop. Wait until the workers are ready, then start them together. Never claim, navigate, or close existing user tabs or another worker’s tab. Close your own temporary tab when your work is completed.',
  'Repeatedly claim one target. Start its search with the exact full product title as returned by the selection, navigating the worker tab to https://www.google.com/search?q= followed by the URL-encoded full title. Read the visible Google results in that tab.',
  sourcePriority,
  'As soon as an exact card is verified on a priority store, submit it. If the first Google results do not give a verified source, use focused Google queries for the remaining priority domains (site:domain plus model, variant and colour) before searching Prom. Try alternate brand spellings or model names when the exact title produces no reliable result.',
  'Open the candidate in the same Chrome tab, inspect the actual rendered individual product card and its final URL after redirects, and verify exact model, SKU or manufacturer code when present, colour, modification and included accessories. An out-of-stock item is acceptable if its exact card and photos are accessible. Reject categories, search results, lists, other products, homepages, inaccessible pages and error pages. Search snippets, cached or stale snapshots alone are insufficient.',
  'Immediately submit the confirmed final product URL and concise match evidence, or null with a concise reason only after the permitted store search has failed to establish an exact match. For Prom or null, include which priority stores were checked. After acceptance, take the next claim in the same Chrome tab. For rejected parser sources, try a different product page.',
  'If Chrome Browser Use is unavailable, a tab is lost, Google displays a CAPTCHA or a technical failure interrupts the search, report the blocker to the coordinator and preserve or release the unfinished claim. Do not substitute a different search method or record a technical blocker as an exhaustively searched not-found result.',
  referenceInstructions,
  'Role 10 gets horoshop_photo_get_reference, inspects that image and edits it with ImageGen using that exact reference. Pure white #FFFFFF, product alone, remove packaging and promotional text. Preserve geometry, colour, ports, controls, accessories and factory markings. Never invent hidden details. Compare the result to the original and call horoshop_photo_submit_illustration. Use null for unsuitable references, never for unavailable tools. Pass image bytes programmatically, never print Base64.',
  'Never duplicate a reservation. The coordinator monitors live preview status, redistributes released or expired work, starts replacement workers for rejected or unfinished sources when Chrome is available, and finishes only when the search and parser have reached terminal states or reports a concrete blocker. The human selects and sends photographs in Photo Parser.'
].join(' ');

function toolResult(data, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], isError };
}

function runTool(action) {
  return async (args) => {
    try {
      const result = await action(args);
      if (result.image) return { content: [{ type: 'image', mimeType: 'image/webp', data: result.image.toString('base64') }] };
      return toolResult(result);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return toolResult({ code: error.code, message: error.message }, true);
    }
  };
}

export function buildPhotoMcpServer(userId, service = horoshopPhotoMcpService) {
  const server = new McpServer({ name: 'mt-workspace-horoshop-photos', version: '1.4.0' }, { instructions: searchInstructions });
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
  server.registerTool('horoshop_photo_submit_sources', {
    description: `Queue live-verified final HTTPS product page URLs for exact targets. ${browserMethod} ${sourcePriority} Confirm the rendered individual card and final URL after redirects. Reject category/search/list URLs, stale snapshots and inaccessible cards. Use null with a reason after the permitted store search failed. For failed or rejected jobs use a different product page. This action prepares previews locally for manual review.`,
    inputSchema: { selectionId, sources: z.array(source).min(1).max(25) },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  }, runTool(({ selectionId: id, sources }) => service.submitSources(userId, id, sources)));
  server.registerTool('horoshop_photo_start_search', {
    description: 'Coordinator: start or resume with workerLimit=10 for 8 store roles, 9 extended reference search and 10 illustrator. These are logical roles, run only as many subagents as available and needed. Use 1–8 only for legacy store-only sessions. Monitor manufacturerCount and illustratorCount and dispatch those roles until all queues and the parser finish.',
    inputSchema: { selectionId, workerLimit: worker },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  }, runTool(({ selectionId: id, workerLimit }) => service.search.start(userId, id, workerLimit)));
  server.registerTool('horoshop_photo_claim_search_target', {
    description: `Claim or renew one target. Workers 1–8 search for exact cards with clean product photos. ${browserMethod} Start with the exact full title and reuse your own Chrome tab. ${sourcePriority} ${referenceInstructions} Worker 10 calls horoshop_photo_get_reference and edits with ImageGen. Submit before claiming another. Idle applies only to your role.`,
    inputSchema: { selectionId, searchId, worker },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, runTool(({ selectionId: id, searchId: session, worker: slot }) => service.search.claim(userId, id, session, slot)));
  server.registerTool('horoshop_photo_submit_search_result', {
    description: `Subagent: immediately queue the final individual product page verified in your own Chrome Browser Use tab, with a concise reason proving the exact match and successful opening after redirects. ${sourcePriority} If submitting Prom or null, explain which priority stores were checked. Cached snapshots and snippets alone are insufficient. Reject categories, search results, lists, other products and inaccessible pages. A live out-of-stock product card is acceptable. Use null only after completing the permitted store search. Report browser failures or CAPTCHA to the coordinator, retaining or releasing the claim. Continue claiming targets after accepted=true. If rejected, try an alternative without reusing previously tried URLs.`,
    inputSchema: { selectionId, searchId, worker, claimId: z.string().uuid(), sourceUrl, reason },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  }, runTool(({ selectionId: id, searchId: session, worker: slot, claimId, ...result }) =>
    service.search.submit(userId, id, session, slot, claimId, result)));
  server.registerTool('horoshop_photo_submit_manufacturer', {
    description: `Worker 9 only. ${referenceInstructions} Use a direct JPEG/PNG/WebP URL. Do not reuse rejected images or the five stores assigned to workers 1–8.`,
    inputSchema: { ...imageClaim, worker: z.literal(9), catalogUrl: z.string().min(1).max(2000).nullable(),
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
