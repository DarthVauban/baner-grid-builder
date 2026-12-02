import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../../lib/async-handler.js';
import { parseInput } from '../../../lib/validation.js';
import { requireAuth } from '../../../middleware/auth.js';
import { requireToolAccess } from '../../access/access.service.js';
import { maximumCatalogSelection } from './catalog-selection.domain.js';
import { descriptionBlockSettingsInput } from './description-block.domain.js';
import { horoshopProductFieldsService } from './product-fields.service.js';

const uuid = z.string().uuid();
const productIds = z.array(uuid).max(maximumCatalogSelection);
const search = z.string().trim().max(160).default('');
const stickerId = z.string().trim().min(1).max(255);
const stickerIds = z.array(stickerId).max(100).default([]);
const condition = z.string().trim().max(255).nullable().default(null);
const filters = z.object({ search, stickerIds, condition }).strict();
const catalogQuery = z.object({
  search, condition, stickerId: z.union([stickerId, stickerIds]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(25)
}).strict();
const selectionCatalogInput = z.object({
  productIds, filters, page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(10).max(100).default(25)
}).strict();
const resolveInput = z.object({ entries: z.array(z.string().trim().min(1).max(500)).min(1).max(2000) }).strict();
const selectInput = z.object({ filters, productIds: productIds.optional() }).strict();
const previewInput = z.object({ productIds: productIds.min(1), condition: z.string().trim().min(1).max(255) }).strict();
const descriptionBlockPreviewInput = z.object({ productIds: productIds.min(1) }).strict();

export function createProductFieldsRouter(service = horoshopProductFieldsService) {
  const repository = service.catalogRepository;
  const catalogService = service.catalogService;
  const router = Router();
  router.use(requireAuth, requireToolAccess('horoshop_product_fields'));
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  async function readCatalog(input, scopeIds) {
    const { filters, page, pageSize } = input;
    const integration = await catalogService.status();
    if (!integration.configured || integration.status !== 'connected') {
      return {
        integration, items: [], stickers: [], conditionOptions: [], total: 0, page, pageSize, pageCount: 0,
        ...(scopeIds === null ? {} : { matchingProductIds: [] })
      };
    }
    const connection = await repository.connection();
    return { integration, ...await repository.catalog(connection, filters, scopeIds, page, pageSize) };
  }

  router.get('/catalog', asyncHandler(async (req, res) => {
    const input = parseInput(catalogQuery, req.query);
    const selectedStickers = typeof input.stickerId === 'string' ? [input.stickerId] : input.stickerId || [];
    const filters = { search: input.search, stickerIds: selectedStickers, condition: input.condition };
    res.json({ data: await readCatalog({ filters, page: input.page, pageSize: input.pageSize }, null) });
  }));

  router.post('/catalog/selection', asyncHandler(async (req, res) => {
    const input = parseInput(selectionCatalogInput, req.body);
    res.json({ data: await readCatalog(input, input.productIds) });
  }));

  router.post('/resolve', asyncHandler(async (req, res) => {
    const input = parseInput(resolveInput, req.body);
    res.json({ data: await repository.resolve(await repository.connection(), input.entries) });
  }));

  router.post('/select', asyncHandler(async (req, res) => {
    const input = parseInput(selectInput, req.body);
    res.json({ data: await repository.select(await repository.connection(), input.filters, input.productIds ?? null) });
  }));

  router.post('/sync', asyncHandler(async (req, res) => {
    const started = await catalogService.startSync('manual', req.user.id);
    res.status(202).json({ data: { started, integration: await catalogService.status() } });
  }));

  router.get('/description-block', asyncHandler(async (req, res) => {
    res.json({ data: await service.descriptionBlockSettings() });
  }));

  router.put('/description-block', asyncHandler(async (req, res) => {
    res.json({ data: await service.saveDescriptionBlockSettings(parseInput(descriptionBlockSettingsInput, req.body)) });
  }));

  router.post('/description-block/preview', asyncHandler(async (req, res) => {
    const input = parseInput(descriptionBlockPreviewInput, req.body);
    res.status(201).json({ data: await service.previewDescriptionBlock(input.productIds, req.user.id) });
  }));

  router.get('/operations', asyncHandler(async (req, res) => {
    res.json({ data: await service.history() });
  }));

  router.post('/operations/preview', asyncHandler(async (req, res) => {
    const input = parseInput(previewInput, req.body);
    res.status(201).json({ data: await service.preview(input.productIds, input.condition, req.user.id) });
  }));

  router.get('/operations/:id', asyncHandler(async (req, res) => {
    res.json({ data: await service.operation(parseInput(uuid, req.params.id)) });
  }));

  router.post('/operations/:id/apply', asyncHandler(async (req, res) => {
    res.status(202).json({ data: await service.apply(parseInput(uuid, req.params.id)) });
  }));

  return router;
}

export default createProductFieldsRouter();
