import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { parseInput } from '../../lib/validation.js';
import { loadTradeInSettings } from './trade-in.service.js';
import { accessoryOptions, calculatorData, calculatorQuote, submitCalculatorApplication } from './calculator.service.js';

const itemSchema = z.object({
  productId: z.uuid(),
  offerId: z.uuid(),
  quantity: z.number().int().min(1).max(10),
  forProductId: z.uuid().nullable().optional()
});
const selectionFields = {
  devices: z.array(z.object({
    rateId: z.string().trim().min(1).max(80),
    condition: z.enum(['ideal', 'defects']),
    sim: z.enum(['physical', 'esim'])
  })).min(1).max(10),
  items: z.array(itemSchema).min(1).max(30)
};

function validCart({ items }, context) {
  const phones = new Set(items.filter((item) => !item.forProductId).map((item) => item.productId));
  if (!phones.size || items.some((item) => item.forProductId && !phones.has(item.forProductId))) {
    context.addIssue({ code: 'custom', path: ['items'], message: 'Оберіть смартфон для обміну та сумісні аксесуари.' });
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

export function tradeInCalculatorRoutes({ preview, submitLimiter }) {
  const router = Router();
  router.use(asyncHandler(async (_req, res, next) => {
    const settings = await loadTradeInSettings();
    const config = preview ? settings.draftConfig : settings.publishedConfig;
    if (!config || (!preview && !config.calculatorEnabled)) {
      throw new AppError(404, 'TRADE_IN_CALCULATOR_NOT_PUBLISHED', 'Калькулятор Trade-in ще не опубліковано.');
    }
    res.locals.tradeInSettings = settings;
    res.locals.tradeInConfig = config;
    res.setHeader('Cache-Control', 'no-store');
    next();
  }));
  router.get('/', readLimiter, asyncHandler(async (_req, res) => {
    res.json({ data: await calculatorData(res.locals.tradeInConfig) });
  }));
  router.get('/accessories/:productId', readLimiter, asyncHandler(async (req, res) => {
    const productId = parseInput(z.uuid(), req.params.productId);
    res.json({ data: await accessoryOptions(productId) });
  }));
  router.post('/quote', readLimiter, asyncHandler(async (req, res) => {
    res.json({ data: await calculatorQuote(parseInput(quoteInput, req.body)) });
  }));
  router.post('/applications', submitLimiter, asyncHandler(async (req, res) => {
    const result = await submitCalculatorApplication({
      settings: res.locals.tradeInSettings,
      config: res.locals.tradeInConfig,
      input: parseInput(submitInput, req.body), req, preview
    });
    if (result.status === 204) return res.status(204).end();
    res.status(result.status).json({ data: result.data });
  }));
  return router;
}
