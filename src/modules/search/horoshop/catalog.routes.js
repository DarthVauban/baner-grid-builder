import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../../lib/async-handler.js';
import { parseInput } from '../../../lib/validation.js';
import { requireAuth } from '../../../middleware/auth.js';
import { getUserToolAccess, requireToolAccess } from '../../access/access.service.js';
import { horoshopCatalogService } from './catalog.service.js';
import { nextHoroshopCatalogSyncAt } from './catalog.schedule.js';

const router = Router();
const catalogDateSchema = z.union([
  z.literal(''),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, 'Вкажіть дату у форматі РРРР-ММ-ДД.')
]);
const catalogQuerySchema = z.object({
  search: z.string().trim().max(160).optional().default(''),
  category: z.string().trim().max(255).optional().default(''),
  availability: z.string().trim().max(200).optional().default(''),
  visibility: z.enum(['all', 'visible', 'hidden']).optional().default('all'),
  photoStatus: z.enum(['all', 'with_photos', 'without_photos']).optional().default('all'),
  createdFrom: catalogDateSchema.optional().default(''),
  createdTo: catalogDateSchema.optional().default(''),
  state: z.enum(['active', 'inactive', 'all']).optional().default('active'),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(10).max(100).optional().default(25)
}).superRefine((input, context) => {
  if (input.createdFrom && input.createdTo && input.createdFrom > input.createdTo) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['createdTo'],
      message: 'Кінцева дата не може бути ранішою за початкову.'
    });
  }
});

router.use(requireAuth);
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/sync-status', asyncHandler(async (req, res) => {
  const [status, tools] = await Promise.all([
    horoshopCatalogService.syncStatus(), getUserToolAccess(req.user)
  ]);
  res.json({ data: {
    configured: status.configured,
    canSync: tools.includes('horoshop_related_products'),
    status: status.status,
    serverNow: new Date().toISOString(),
    nextScheduledSyncAt: nextHoroshopCatalogSyncAt(status),
    counts: { stickers: status.counts.stickers, products: status.counts.products, modifications: status.counts.modifications },
    latestRun: status.latestRun ? {
      status: status.latestRun.status,
      progressPercentage: status.latestRun.progressPercentage,
      exportItemsReceived: status.latestRun.exportItemsReceived,
      exportItemsTotal: status.latestRun.exportItemsTotal,
      stickersReceived: status.latestRun.stickersReceived,
      productsReceived: status.latestRun.productsReceived,
      modificationsReceived: status.latestRun.modificationsReceived
    } : null
  } });
}));

router.use(requireToolAccess('horoshop_related_products'));

router.get('/catalog', asyncHandler(async (req, res) => {
  const input = parseInput(catalogQuerySchema, req.query);
  res.json({ data: await horoshopCatalogService.catalog(input) });
}));

router.post('/catalog/selection', asyncHandler(async (req, res) => {
  const { filters, productIds } = parseInput(z.object({
    filters: catalogQuerySchema, productIds: z.array(z.string().uuid()).max(5000)
  }).strict(), req.body);
  res.json({ data: await horoshopCatalogService.catalog({ ...filters, productIds }) });
}));

router.post('/sync', asyncHandler(async (req, res) => {
  const started = await horoshopCatalogService.startSync('manual', req.user.id);
  res.status(202).json({
    data: { started, integration: await horoshopCatalogService.status() }
  });
}));

export default router;
