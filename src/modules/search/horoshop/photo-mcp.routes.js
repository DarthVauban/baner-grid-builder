import { Router } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { AppError } from '../../../lib/app-error.js';
import { asyncHandler } from '../../../lib/async-handler.js';
import { horoshopPhotoMcpService, photoSourceDomains } from './photo-mcp.service.js';

const router = Router();
const selectionId = z.string().uuid();
const source = z.object({
  productId: z.string().uuid(),
  modificationId: z.string().uuid().nullable().optional(),
  sourceUrl: z.string().max(2_000).nullable(),
  reason: z.string().trim().min(1).max(500)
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
  const server = new McpServer({ name: 'mt-workspace-horoshop-photos', version: '1.0.0' }, {
    instructions: 'Read the selection before searching. Verify exact model, SKU when available, and modification. Submit product pages with evidence. Poll selection status to see usable local previews. The human selects and sends photographs in Photo Parser.'
  });
  server.registerTool('horoshop_photo_selection', {
    description: 'Read targets and live parser status for one owned Horoshop selection. ready_for_review means the desktop reported usable local previews. Follow nextOffset for larger selections.',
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
    description: 'Queue verified HTTPS product page URLs for exact targets. Use null and a reason if no exact source was verified. For failed or rejected jobs correct the source using a different product page. This action prepares previews locally for manual review.',
    inputSchema: { selectionId, sources: z.array(source).min(1).max(25) },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  }, runTool(({ selectionId: id, sources }) => service.submitSources(userId, id, sources)));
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
    if (error.status === 401) res.set('WWW-Authenticate', 'Bearer realm="horoshop-photo-mcp"');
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
