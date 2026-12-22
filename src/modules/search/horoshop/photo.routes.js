import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../../config/env.js';
import { AppError } from '../../../lib/app-error.js';
import { asyncHandler } from '../../../lib/async-handler.js';
import { parseInput } from '../../../lib/validation.js';
import { requireAuth } from '../../../middleware/auth.js';
import { getUserToolAccess, requireToolAccess } from '../../access/access.service.js';
import { photoFeedSelectionInput } from './photo-feed-selection.js';
import { horoshopCatalogService } from './catalog.service.js';
import { horoshopPhotoDesktopService } from './photo-desktop.service.js';
import { horoshopPhotoMcpService } from './photo-mcp.service.js';
import { horoshopPhotoMcpOAuthService } from './photo-mcp-oauth.service.js';
import { horoshopPhotoService } from './photo.service.js';

const router = Router();
const uuidParams = z.object({ id: z.string().uuid() });
const selectionItemParams = z.object({ id: z.string().uuid(), itemId: z.string().uuid() });
const deviceParams = z.object({ id: z.string().uuid() });
const selectionInputSchema = z.object({
  name: z.string().trim().max(160).optional().default(''),
  entries: z.array(z.string().trim().min(1).max(500)).min(1).max(1_000)
});
const catalogDateSchema = z.union([
  z.literal(''),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, 'Вкажіть дату у форматі РРРР-ММ-ДД.')
]);
const filteredSelectionSchema = z.object({
  name: z.string().trim().max(160).optional().default(''),
  filters: z.object({
    search: z.string().trim().max(160).optional().default(''),
    category: z.string().trim().max(255).optional().default(''),
    availability: z.string().trim().max(200).optional().default(''),
    visibility: z.enum(['all', 'visible', 'hidden']).optional().default('all'),
    photoStatus: z.enum(['all', 'with_photos', 'without_photos']).optional().default('all'),
    createdFrom: catalogDateSchema.optional().default(''),
    createdTo: catalogDateSchema.optional().default('')
  })
}).superRefine((input, context) => {
  if (input.filters.createdFrom && input.filters.createdTo
    && input.filters.createdFrom > input.filters.createdTo) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['filters', 'createdTo'],
      message: 'Кінцева дата не може бути ранішою за початкову.'
    });
  }
});
const selectionTargetSchema = z.object({
  productId: z.string().uuid(),
  modificationId: z.string().uuid().nullable().optional().default(null)
});
const selectionItemSchema = selectionTargetSchema.extend({
  inputValue: z.string().trim().max(500).optional().default('')
});
const draftSchema = z.object({
  productId: z.string().uuid(),
  modificationId: z.string().uuid().nullable().optional().default(null),
  sourceUrl: z.string().trim().max(2_000).refine((value) => {
    if (!value) return true;
    try {
      return new URL(value).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Вкажіть коректне HTTPS-посилання на сторінку товару.')
});
const assetSelectionSchema = z.object({ assetIds: z.array(z.string().uuid()).max(40) });
const publicationSchema = z.object({ mode: z.enum(['append', 'replace']).default('append') });
const draftPublicationSchema = publicationSchema.extend({ selectionId: z.string().uuid().optional() });
const activeBatchQuerySchema = z.object({ selectionId: z.string().uuid().optional() });

function publicAppOrigin() {
  return env.APP_ORIGIN || env.mobilePublicOrigin;
}

async function withFeedAccess(req, selection) {
  const tools = await getUserToolAccess(req.user);
  return { ...selection, canManageFeeds: tools.includes('horoshop_feeds') };
}

router.use(requireAuth, requireToolAccess('horoshop_photo_parser'));
router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.use('/selections/:id', asyncHandler(async (req, _res, next) => {
  if (z.string().uuid().safeParse(req.params.id).success) {
    await horoshopPhotoService.assertPhotoReader(req.params.id, req.user.id);
  }
  next();
}));

router.get('/selections', asyncHandler(async (req, res) => {
  res.json({ data: await horoshopPhotoService.listSelections(req.user.id) });
}));

router.get('/publications', asyncHandler(async (_req, res) => {
  res.json({ data: await horoshopPhotoService.publicationHistory() });
}));

router.get('/catalog/sync', asyncHandler(async (_req, res) => {
  res.json({ data: { integration: await horoshopCatalogService.status() } });
}));

router.post('/catalog/sync', asyncHandler(async (req, res) => {
  const started = await horoshopCatalogService.startSync('manual', req.user.id);
  res.status(202).json({
    data: { started, integration: await horoshopCatalogService.status() }
  });
}));

router.get('/desktop/devices', asyncHandler(async (req, res) => {
  res.json({ data: await horoshopPhotoDesktopService.listDevices(req.user.id) });
}));

router.get('/mcp/token', asyncHandler(async (req, res) => {
  res.json({ data: await horoshopPhotoMcpService.tokenStatus(req.user.id) });
}));

router.get('/mcp/oauth/connections', asyncHandler(async (req, res) => {
  res.json({ data: await horoshopPhotoMcpOAuthService.connections(req.user.id) });
}));

router.delete('/mcp/oauth/connections/:id', asyncHandler(async (req, res) => {
  const { id } = parseInput(uuidParams, req.params);
  await horoshopPhotoMcpOAuthService.revokeConnection(req.user.id, id);
  res.status(204).end();
}));

router.post('/mcp/token', asyncHandler(async (req, res) => {
  if (!req.is('application/json')) throw new AppError(415, 'PHOTO_MCP_MEDIA_TYPE', 'Потрібне тіло application/json.');
  res.status(201).json({ data: await horoshopPhotoMcpService.issueToken(req.user.id) });
}));

router.delete('/mcp/token', asyncHandler(async (req, res) => {
  await horoshopPhotoMcpService.revokeToken(req.user.id);
  res.status(204).end();
}));

router.get('/selections/:id/mcp', asyncHandler(async (req, res) => {
  const { id } = parseInput(uuidParams, req.params);
  res.json({ data: await horoshopPhotoMcpService.selection(req.user.id, id) });
}));

router.post('/desktop/pairings', asyncHandler(async (req, res) => {
  res.status(201).json({ data: await horoshopPhotoDesktopService.createPairing(req.user.id) });
}));

router.get('/desktop/pairings/:id', asyncHandler(async (req, res) => {
  const { id } = parseInput(deviceParams, req.params);
  res.json({ data: await horoshopPhotoDesktopService.pairing(req.user.id, id) });
}));

router.delete('/desktop/devices/:id', asyncHandler(async (req, res) => {
  const { id } = parseInput(deviceParams, req.params);
  await horoshopPhotoDesktopService.revokeDevice(req.user.id, id);
  res.status(204).end();
}));

router.post('/selections', asyncHandler(async (req, res) => {
  const input = parseInput(selectionInputSchema, req.body);
  res.status(201).json({ data: await withFeedAccess(req, await horoshopPhotoService.createSelection({ ...input, userId: req.user.id })) });
}));

router.post('/selections/from-filter', asyncHandler(async (req, res) => {
  const input = parseInput(filteredSelectionSchema, req.body);
  res.status(201).json({ data: await withFeedAccess(req, await horoshopPhotoService.createFilteredSelection({
    ...input,
    userId: req.user.id
  })) });
}));

router.get('/selections/:id', asyncHandler(async (req, res) => {
  const { id } = parseInput(uuidParams, req.params);
  res.json({ data: await withFeedAccess(req, await horoshopPhotoService.selection(id)) });
}));

router.put('/selections/:id/feeds', requireToolAccess('horoshop_feeds'), asyncHandler(async (req, res) => {
  const { id } = parseInput(uuidParams, req.params);
  const selection = await horoshopPhotoService.setSelectionFeeds(id, parseInput(photoFeedSelectionInput, req.body), req.user.id);
  res.json({ data: { ...selection, canManageFeeds: true } });
}));

router.post('/selections/:id/feeds/publish', requireToolAccess('horoshop_feeds'), asyncHandler(async (req, res) => {
  const { id } = parseInput(uuidParams, req.params);
  res.status(202).json({ data: await horoshopPhotoService.publishSelectionFeeds(id, req.user.id) });
}));

router.delete('/selections/:id', asyncHandler(async (req, res) => {
  const { id } = parseInput(uuidParams, req.params);
  await horoshopPhotoService.deleteSelection(id);
  res.status(204).end();
}));

router.post('/selections/:id/items', asyncHandler(async (req, res) => {
  const { id } = parseInput(uuidParams, req.params);
  const input = parseInput(selectionItemSchema, req.body);
  res.json({ data: await withFeedAccess(req, await horoshopPhotoService.addSelectionItem(id, input)) });
}));

router.delete('/selections/:id/items/:itemId', asyncHandler(async (req, res) => {
  const { id, itemId } = parseInput(selectionItemParams, req.params);
  res.json({ data: await withFeedAccess(req, await horoshopPhotoService.removeSelectionItem(id, itemId)) });
}));

router.delete('/selections/:id/targets', asyncHandler(async (req, res) => {
  const { id } = parseInput(uuidParams, req.params);
  const { productId, modificationId } = parseInput(selectionTargetSchema, req.body);
  res.json({ data: await withFeedAccess(req, await horoshopPhotoService.removeSelectionTarget(id, productId, modificationId)) });
}));

router.put('/drafts', asyncHandler(async (req, res) => {
  const input = parseInput(draftSchema, req.body);
  res.json({ data: await horoshopPhotoService.saveDraft({ ...input, userId: req.user.id }) });
}));

router.put('/drafts/:id/assets', asyncHandler(async (req, res) => {
  const { id } = parseInput(uuidParams, req.params);
  const { assetIds } = parseInput(assetSelectionSchema, req.body);
  await horoshopPhotoService.selectAssets(id, assetIds);
  res.json({ data: { updated: true } });
}));

router.post('/selections/:id/parse', asyncHandler(async (req, res) => {
  const { id } = parseInput(uuidParams, req.params);
  await horoshopPhotoDesktopService.assertAvailableDevice(req.user.id);
  res.status(202).json({ data: await horoshopPhotoService.createBatch({
    selectionId: id,
    userId: req.user.id,
    executor: 'desktop'
  }) });
}));

router.post('/drafts/:id/parse', asyncHandler(async (req, res) => {
  const { id } = parseInput(uuidParams, req.params);
  await horoshopPhotoDesktopService.assertAvailableDevice(req.user.id);
  res.status(202).json({ data: await horoshopPhotoService.createBatch({
    draftIds: [id],
    userId: req.user.id,
    executor: 'desktop'
  }) });
}));

router.get('/batches/active', asyncHandler(async (req, res) => {
  const { selectionId } = parseInput(activeBatchQuerySchema, req.query);
  if (selectionId) await horoshopPhotoService.assertPhotoReader(selectionId, req.user.id);
  res.json({ data: await horoshopPhotoService.activeBatch({ selectionId, userId: selectionId ? null : req.user.id }) });
}));

router.get('/batches/:id', asyncHandler(async (req, res) => {
  const { id } = parseInput(uuidParams, req.params);
  res.json({ data: await horoshopPhotoService.loadBatch(id, req.user.id) });
}));

router.post('/drafts/:id/publish', asyncHandler(async (req, res) => {
  const { id } = parseInput(uuidParams, req.params);
  const input = parseInput(draftPublicationSchema, req.body);
  if (input.selectionId) await horoshopPhotoService.assertPhotoReader(input.selectionId, req.user.id);
  res.json({ data: await horoshopPhotoService.publishDraft(id, {
    ...input,
    userId: req.user.id,
    publicOrigin: publicAppOrigin()
  }) });
}));

router.post('/selections/:id/publish/stream', asyncHandler(async (req, res) => {
  const { id } = parseInput(uuidParams, req.params);
  const input = parseInput(publicationSchema, req.body);
  res.status(200);
  res.set({
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-cache, no-store',
    'X-Accel-Buffering': 'no'
  });
  res.flushHeaders();
  const send = (event) => {
    if (!res.destroyed && !res.writableEnded) {
      res.write(`${JSON.stringify(event)}\n`);
      if (typeof res.flush === 'function') res.flush();
    }
  };
  try {
    const data = await horoshopPhotoService.publishSelection(id, {
      ...input,
      userId: req.user.id,
      publicOrigin: publicAppOrigin(),
      onProgress: (progress) => send({ type: 'progress', data: progress })
    });
    send({ type: 'result', data });
  } catch (error) {
    const safeError = error instanceof AppError
      ? error
      : new AppError(500, 'INTERNAL_ERROR', 'Внутрішня помилка сервера.');
    if (!(error instanceof AppError)) console.error(error);
    send({
      type: 'error',
      status: safeError.status,
      error: { code: safeError.code, message: safeError.message, details: safeError.details }
    });
  } finally {
    if (!res.destroyed && !res.writableEnded) res.end();
  }
}));

export default router;
