import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { Router, raw } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { parseInput } from '../../lib/validation.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireToolAccess } from '../access/access.service.js';
import { createMediaAsset } from '../media/media.service.js';
import {
  accessoryOptions, calculatorCatalog, calculatorData, calculatorDeviceActions, calculatorIntake, calculatorQuote,
  calculatorStores, submitCalculatorApplication
} from './calculator.service.js';
import { intakeForEditor, intakeInput, searchIntakePhotos } from './intake.js';
import { pool } from '../../db/pool.js';
import { tradeInCalculatorEmbed } from './widget.embed.js';
import { tradeInStorefrontEmbedScript } from './storefront.embed.js';
import {
  calculatorFrameOrigins, createCalculatorWidget, listCalculatorWidgets, ownedCalculatorWidget,
  publishedCalculatorWidget, tradeInCalculatorToolId, tradeInStorefrontConfig, updateCalculatorWidget
} from './widget.service.js';

const gzipAsync = promisify(gzip);

const itemSchema = z.object({
  productId: z.uuid(),
  offerId: z.uuid(),
  quantity: z.number().int().min(1).max(10),
  forProductId: z.uuid().nullable().optional()
});
const deviceAction = z.enum(['exchange', 'sale']);
const selectionFields = {
  mode: deviceAction.optional(),
  devices: z.array(z.object({
    rateId: z.string().trim().min(1).max(80),
    condition: z.enum(['ideal', 'defects']),
    sim: z.enum(['physical', 'esim']),
    colorId: z.string().trim().min(1).max(80).optional(),
    action: deviceAction.optional()
  })).min(1).max(10),
  items: z.array(itemSchema).max(30)
};

function validCart(selection, context) {
  const { devices, items, mode } = selection;
  if (devices.some(({ action }) => action !== undefined)
    && devices.some(({ action }) => !action || (mode && action !== mode))) {
    context.addIssue({ code: 'custom', path: ['devices'], message: 'Оберіть дію для кожного iPhone.' });
    return;
  }
  if (!calculatorDeviceActions(selection).includes('exchange')) {
    if (items.length) context.addIssue({ code: 'custom', path: ['items'], message: 'Заявка на викуп містить лише телефони, які ви продаєте.' });
    return;
  }
  const phones = new Set(items.filter((item) => !item.forProductId).map((item) => item.productId));
  if (!phones.size || items.some((item) => item.forProductId && !phones.has(item.forProductId))) {
    context.addIssue({ code: 'custom', path: ['items'], message: 'Оберіть смартфон для обміну, щоб додати до нього аксесуари.' });
  }
  const keys = items.map((item) => `${item.forProductId || ''}:${item.offerId}`);
  if (new Set(keys).size !== keys.length) {
    context.addIssue({ code: 'custom', path: ['items'], message: 'Об’єднайте однакові позиції кошика.' });
  }
}

const quoteInput = z.object(selectionFields).superRefine(validCart);
const submitInput = z.object({
  ...selectionFields,
  storeId: z.uuid(),
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().max(30)
    .transform((value) => value.replace(/[\s().-]/gu, ''))
    .pipe(z.string().regex(/^(?:\+?38)?0\d{9}$/u, 'Вкажіть коректний номер телефону.'))
    .transform((number) => `+38${number.slice(-10)}`),
  comment: z.string().trim().max(500).default(''),
  quoteToken: z.string().regex(/^[0-9a-f]{64}$/u),
  idempotencyKey: z.uuid(),
  honeypot: z.string().trim().max(200).default('')
}).superRefine(validCart);

const readLimiter = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Зачекайте хвилину та спробуйте знову.' } }
});

const submitLimiter = rateLimit({
  windowMs: 10 * 60_000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Забагато спроб. Спробуйте пізніше.' } }
});
const id = z.uuid();
const name = z.string().trim().min(1).max(120);
const intakePhotoTypes = ['image/jpeg', 'image/png', 'image/webp'];
const categoryIds = z.array(id).refine((ids) => new Set(ids).size === ids.length, 'Категорії мають бути унікальними.');
const headerLinkUrl = z.string().trim().min(1).max(2048).refine((value) => {
  if (/[\s\\]/u.test(value)) return false;
  if (value.startsWith('/')) return !value.startsWith('//');
  if (!/^https?:\/\//iu.test(value)) return false;
  const url = URL.parse(value);
  return Boolean(url && !url.username && !url.password);
}, 'Вкажіть повну адресу HTTP(S) або шлях від кореня магазину, наприклад /trade-in/.');
const updateInput = z.object({
  revision: z.number().int().positive(), name: name.optional(), published: z.boolean().optional(), intake: intakeInput.optional(),
  accessoryCategoryIds: categoryIds.nullable().optional(), headerLinkUrl: headerLinkUrl.nullable().optional()
}).strict().refine(({ revision: _revision, ...changes }) => Object.values(changes).some((change) => change !== undefined),
  'Вкажіть, що потрібно змінити.');

const previewWidget = (req) => ownedCalculatorWidget(req.user.id, parseInput(id, req.params.id));
const publishedWidget = (req) => publishedCalculatorWidget(parseInput(id, req.params.publicId));

function calculatorFlow({ preview, resolveWidget }) {
  const router = Router({ mergeParams: true });
  router.use(asyncHandler(async (req, res, next) => {
    res.locals.widget = await resolveWidget(req);
    res.locals.generation = preview ? null : res.locals.widget.connection_generation;
    res.setHeader('Cache-Control', 'no-store');
    next();
  }));
  router.get('/', readLimiter, asyncHandler(async (_req, res) => {
    res.json({ data: await calculatorData({ generation: res.locals.generation, intake: res.locals.widget.intake_settings }) });
  }));
  router.get('/intake', readLimiter, asyncHandler(async (_req, res) => {
    res.json({ data: await calculatorIntake({ generation: res.locals.generation, intake: res.locals.widget.intake_settings }) });
  }));
  router.get('/catalog', readLimiter, asyncHandler(async (req, res) => {
    const body = { data: await calculatorCatalog({ generation: res.locals.generation }) };
    res.vary('Accept-Encoding');
    if (req.acceptsEncodings('gzip', 'identity') === 'gzip') {
      const compressed = await gzipAsync(JSON.stringify(body));
      res.type('json').set('Content-Encoding', 'gzip').send(compressed);
    } else {
      res.json(body);
    }
  }));
  router.get('/stores', readLimiter, asyncHandler(async (_req, res) => {
    res.json({ data: await calculatorStores() });
  }));
  router.get('/accessories/:productId', readLimiter, asyncHandler(async (req, res) => {
    const productId = parseInput(z.uuid(), req.params.productId);
    res.json({ data: await accessoryOptions(productId, {
      generation: res.locals.generation, accessoryCategoryIds: res.locals.widget.accessory_category_ids
    }) });
  }));
  router.post('/quote', readLimiter, asyncHandler(async (req, res) => {
    res.json({ data: await calculatorQuote(parseInput(quoteInput, req.body), {
      generation: res.locals.generation, intake: res.locals.widget.intake_settings,
      accessoryCategoryIds: res.locals.widget.accessory_category_ids
    }) });
  }));
  router.post('/applications', submitLimiter, asyncHandler(async (req, res) => {
    const result = await submitCalculatorApplication({
      widget: res.locals.widget,
      input: parseInput(submitInput, req.body), req, preview
    });
    if (result.status === 204) return res.status(204).end();
    res.status(result.status).json({ data: result.data });
  }));
  return router;
}

export const tradeInCalculatorAdminRoutes = Router();
tradeInCalculatorAdminRoutes.use(requireAuth, requireToolAccess(tradeInCalculatorToolId));
tradeInCalculatorAdminRoutes.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
tradeInCalculatorAdminRoutes.use('/:id/preview', calculatorFlow({ preview: true, resolveWidget: previewWidget }));
tradeInCalculatorAdminRoutes.get('/', asyncHandler(async (req, res) => {
  res.json({ data: await listCalculatorWidgets(req.user.id) });
}));
tradeInCalculatorAdminRoutes.post('/', asyncHandler(async (req, res) => {
  const input = parseInput(z.object({ name }).strict(), req.body);
  res.status(201).json({ data: await createCalculatorWidget(req.user.id, input.name) });
}));
tradeInCalculatorAdminRoutes.get('/:id/intake', asyncHandler(async (req, res) => {
  const widget = await previewWidget(req);
  res.json({ data: await intakeForEditor(pool, widget.intake_settings) });
}));
tradeInCalculatorAdminRoutes.get('/:id/intake/photos', readLimiter, asyncHandler(async (req, res) => {
  await previewWidget(req);
  const search = parseInput(z.string().trim().min(2).max(100), req.query.q);
  res.json({ data: await searchIntakePhotos(pool, search) });
}));
tradeInCalculatorAdminRoutes.post('/:id/intake/photos', raw({ type: intakePhotoTypes, limit: '15mb' }), asyncHandler(async (req, res) => {
  await previewWidget(req);
  const mimeType = req.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!intakePhotoTypes.includes(mimeType)) {
    throw new AppError(415, 'TRADE_IN_PHOTO_TYPE', 'Завантажте фото у форматі JPG, PNG або WebP.');
  }
  let originalName = 'trade-in-iphone';
  try { originalName = decodeURIComponent(req.get('x-file-name') || originalName); } catch { /* use the default name */ }
  const asset = await createMediaAsset({ buffer: req.body, originalName, userId: req.user.id });
  res.status(201).json({ data: { id: asset.id, imageUrl: asset.url } });
}));
tradeInCalculatorAdminRoutes.put('/:id', asyncHandler(async (req, res) => {
  res.json({ data: await updateCalculatorWidget(req.user.id, parseInput(id, req.params.id), parseInput(updateInput, req.body)) });
}));

export function publicTradeInCalculatorRoutes(sendFrame) {
  const router = Router();
  router.get('/storefront.js', (_req, res) => {
    res.type('application/javascript').set('Cache-Control', 'public, max-age=60').send(tradeInStorefrontEmbedScript());
  });
  router.get('/storefront-config', asyncHandler(async (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ data: await tradeInStorefrontConfig() });
  }));
  // Previously installed header tags should stay inert after switching to the shared loader.
  router.get('/:publicId/header.js', (_req, res) => res.set('Cache-Control', 'no-store').status(204).end());
  router.get('/:publicId/embed.js', readLimiter, asyncHandler(async (req, res) => {
    const widget = await publishedWidget(req);
    res.type('application/javascript').set('Cache-Control', 'no-cache').send(
      tradeInCalculatorEmbed(widget.public_id, calculatorFrameOrigins(widget.store_domain))
    );
  }));
  router.get('/:publicId/frame', readLimiter, asyncHandler(async (req, res) => {
    const widget = await publishedWidget(req);
    res.append('Link', `<${req.baseUrl}/${widget.public_id}/intake>; rel=preload; as=fetch; crossorigin`);
    return sendFrame(res, calculatorFrameOrigins(widget.store_domain));
  }));
  router.use('/:publicId', calculatorFlow({ preview: false, resolveWidget: publishedWidget }));
  return router;
}

export function tradeInCalculatorPreviewPage(sendFrame) {
  return [
    requireAuth, requireToolAccess(tradeInCalculatorToolId),
    asyncHandler(async (req, res) => {
      await previewWidget(req);
      return sendFrame(res);
    })
  ];
}
