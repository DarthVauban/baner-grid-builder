import { Router } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { AppError } from '../../../lib/app-error.js';
import { asyncHandler } from '../../../lib/async-handler.js';
import { horoshopPhotoMcpService, photoSourceDomains } from './photo-mcp.service.js';
import { photoMcpResourceMetadataUrl, photoMcpScope } from './photo-mcp-oauth.service.js';

const router = Router();
const selectionId = z.string().uuid();
const searchId = z.string().uuid();
const worker = z.number().int().min(1).max(100);
const sourceUrl = z.string().max(2_000).nullable().describe('The final HTTPS URL from a successful live opening of the exact individual product card after all redirects. Never a cached-only URL, catalogue, category, search result, product list, or error page. Use null when the current card cannot be verified.');
const reason = z.string().trim().min(1).max(500);
const source = z.object({
  productId: z.string().uuid(),
  modificationId: z.string().uuid().nullable().optional(),
  sourceUrl,
  reason
});

function toolResult(data, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], isError };
}

function runTool(action) {
  return async (args) => {
    try {
      return toolResult(await action(args));
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return toolResult({ code: error.code, message: error.message }, true);
    }
  };
}

export function buildPhotoMcpServer(userId, service = horoshopPhotoMcpService) {
  const server = new McpServer({ name: 'mt-workspace-horoshop-photos', version: '1.1.0' }, {
    instructions: 'Read the selection before searching. For a photo search task, explicitly delegate independent search work to the maximum number of available Codex subagents, up to the number of pending targets. Start a search session, assign each agent a unique worker number, and let agents repeatedly claim one target, verify its exact model/SKU/modification via web search, and submit a result immediately. Before submitting, open the candidate in a live background request and check the final URL after all redirects and the actual individual product card (title, model, variant and product code when available). Search snippets, cached or stale snapshots cannot establish that the card is currently available. Reject redirects to categories, search results, lists, other products, homepages and error pages. Try another retailer or submit null with the reason if the live card cannot be confirmed. Never duplicate a reservation. The main agent coordinates, monitors live preview status, redistributes released or expired work, retries rejected sources, and finishes only when the search and parser have reached terminal states or reports a concrete blocker. The human selects and sends photographs in Photo Parser.'
  });
  server.registerTool('horoshop_photo_selection', {
    description: 'Read targets, overall search-session progress and live parser status for one owned Horoshop selection. ready_for_review means the desktop reported usable local previews. Follow nextOffset for larger selections.',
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
    description: 'Queue live-verified final HTTPS product page URLs for exact targets. Confirm the rendered individual card and final URL after redirects; never submit category/search/list URLs, stale snapshots, or an inaccessible card. Use null and a reason if no exact live source was verified. For failed or rejected jobs correct the source using a different product page. This action prepares previews locally for manual review.',
    inputSchema: { selectionId, sources: z.array(source).min(1).max(25) },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  }, runTool(({ selectionId: id, sources }) => service.submitSources(userId, id, sources)));
  server.registerTool('horoshop_photo_start_search', {
    description: 'Coordinator: start or resume a durable parallel search session. Pass the maximum number of available subagents (only as many as useful pending targets). Returns search id, task counts, worker slots, and live parser counts.',
    inputSchema: { selectionId, workerLimit: worker },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  }, runTool(({ selectionId: id, workerLimit }) => service.search.start(userId, id, workerLimit)));
  server.registerTool('horoshop_photo_claim_search_target', {
    description: 'Subagent: claim the next unassigned product or modification using your unique worker number. Search only this target. Returns its claimId, exact identity and previously tried URLs. Submit a result before claiming the next target. Idle means no target is currently available; the coordinator may resume work after parser failures.',
    inputSchema: { selectionId, searchId, worker },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, runTool(({ selectionId: id, searchId: session, worker: slot }) => service.search.claim(userId, id, session, slot)));
  server.registerTool('horoshop_photo_submit_search_result', {
    description: 'Subagent: immediately queue the final live-verified individual product page for your claimed target, with a concise reason proving the exact match and successful opening after redirects. Cached snapshots and snippets alone are insufficient. Reject categories, search results, lists, other products and unavailable pages. Use null with evidence if no exact live source exists. Continue claiming targets after accepted=true. If rejected, try an alternative without reusing previously tried URLs.',
    inputSchema: { selectionId, searchId, worker, claimId: z.string().uuid(), sourceUrl, reason },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  }, runTool(({ selectionId: id, searchId: session, worker: slot, claimId, ...result }) =>
    service.search.submit(userId, id, session, slot, claimId, result)));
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

router.all('/', asyncHandler(async (req, res) => {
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
  const server = buildPhotoMcpServer(userId);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.once('close', () => void server.close());
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}));

export default router;
