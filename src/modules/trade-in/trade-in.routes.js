import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { AppError } from '../../lib/app-error.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { parseInput } from '../../lib/validation.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireToolAccess } from '../access/access.service.js';
import { cleanText, serializeForm } from '../applications/application.service.js';
import { createPublicApplication } from '../applications/public.routes.js';
import { cacheSavedTradeInOrigin, isStandaloneTradeInRequest, normalizeTradeInOrigin, tradeInHostFromOrigin } from './trade-in.domain.js';
import { normalizeTradeInConfig, normalizeTradeInHeaderUrl } from './trade-in.defaults.js';
import {
  ensureTradeInWorkflowForm,
  hydrateTradeInWorkflow,
  loadTradeInRouting,
  loadTradeInSettings,
  submissionForm,
  tradeInRedirectOrigin,
  tradeInToolId
} from './trade-in.service.js';

const adminRouter = Router();
const publicRouter = Router();

const redirectSchema = z.object({ redirectUrl: z.string().trim().max(2000) }).strict();

function checkRedirectLoop(origin, url) {
  if (url && tradeInHostFromOrigin(origin) === tradeInHostFromOrigin(url)) {
    throw new AppError(422, 'TRADE_IN_REDIRECT_LOOP', 'Нова сторінка має бути на іншому домені, ніж стара сторінка Trade-in.');
  }
}

async function validatedOrigin(value) {
  const origin = normalizeTradeInOrigin(value);
  if (value && !origin) {
    throw new AppError(422, 'TRADE_IN_ORIGIN_INVALID', 'Вкажіть коректну адресу з http:// або https://.');
  }
  const { redirectUrl } = await loadTradeInRouting();
  checkRedirectLoop(tradeInRedirectOrigin(origin), redirectUrl);
  return origin;
}

async function sendUpdatedSettings(res) {
  const settings = await loadTradeInSettings();
  cacheSavedTradeInOrigin(settings.redirectUrl ? settings.redirectOrigin : settings.publicOrigin);
  res.json({ data: settings });
}

// Run before express.static so a link directly to the old HTML entry point is covered too.
export const redirectTradeInPage = asyncHandler(async (req, res, next) => {
  if (!req.isStandaloneTradeIn && req.path.toLowerCase() !== '/trade-in.html') return next();
  res.setHeader('Cache-Control', 'no-store');
  const { redirectUrl } = await loadTradeInRouting();
  if (!redirectUrl) return next();
  if (isStandaloneTradeInRequest(req, redirectUrl) &&
      (req.isStandaloneTradeIn || new URL(redirectUrl).pathname.toLowerCase() === '/trade-in.html')) {
    throw new AppError(503, 'TRADE_IN_REDIRECT_LOOP', 'Перевірте адресу перенаправлення Trade-in.');
  }
  res.setHeader('Referrer-Policy', 'no-referrer');
  return res.redirect(302, redirectUrl);
});

function requirePublicForm(settings, res) {
  if (settings.redirectUrl) {
    res.setHeader('Cache-Control', 'no-store');
    throw new AppError(410, 'TRADE_IN_REDIRECT', 'Сторінка Trade-in змінилася. Оновіть сторінку, щоб перейти за новою адресою.',
      { redirectUrl: settings.redirectUrl });
  }
  if (!settings.publishedConfig) {
    throw new AppError(404, 'TRADE_IN_NOT_PUBLISHED', 'Сторінка Trade-in ще не опублікована.');
  }
}

const settingsSchema = z.object({
  publicOrigin: z.string().trim().max(500).default(''),
  config: z.record(z.string(), z.unknown()).superRefine((config, context) => {
    const header = config.header && typeof config.header === 'object' && !Array.isArray(config.header)
      ? config.header
      : {};
    for (const key of ['logoLink', 'storeButtonUrl']) {
      const value = header[key];
      if (value === undefined || value === '') continue;
      if (typeof value !== 'string' || !normalizeTradeInHeaderUrl(value)) {
        context.addIssue({
          code: 'custom',
          path: ['header', key],
          message: 'Вкажіть повну адресу з http:// або https:// (до 2000 символів).'
        });
      }
    }
  })
});
const submissionSchema = z.object({
  values: z.record(z.string(), z.unknown()).default({}),
  context: z.record(z.string(), z.unknown()).default({}),
  idempotencyKey: z.string().trim().max(160).optional().default(''),
  honeypot: z.string().trim().max(200).optional().default('')
});
const submitLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Забагато спроб. Спробуйте пізніше.' } }
});

async function createTradeInApplication({
  settings,
  config,
  linkedForm,
  input,
  req,
  source,
  historyComment,
  demo = false
}) {
  const form = submissionForm({
    publicId: settings.publicId,
    publishedConfig: config
  }, input.values, linkedForm);
  if (form.fields.length === 0) {
    throw new AppError(422, 'TRADE_IN_FORM_EMPTY', 'У формі немає доступних полів.');
  }
  const category = cleanText(input.values.category, 120);
  const brand = category === 'apple' ? 'Apple' : cleanText(input.values.brand, 120);
  const model = cleanText(input.values.model, 180);
  const productTitle = [brand, model].filter(Boolean).join(' ') || category || 'Trade-in пристрій';
  const pageTitle = config.seo.title || config.form.title;
  return createPublicApplication({
    publicId: form.publicId,
    input: {
      ...input,
      product: { title: productTitle }
    },
    req,
    formOverride: form,
    skipBankRequirement: true,
    productOverride: { title: productTitle },
    contextOverride: {
      pageTitle: demo ? `[Демо] ${pageTitle}` : pageTitle
    },
    source,
    historyComment
  });
}

adminRouter.use(requireAuth, requireToolAccess(tradeInToolId));

adminRouter.get('/forms', asyncHandler(async (req, res) => {
  await ensureTradeInWorkflowForm(req.user.id);
  const result = await pool.query(
    `SELECT *
     FROM application_forms
     WHERE form_type = 'workflow' AND status <> 'archived'
     ORDER BY updated_at DESC`
  );
  res.json({ data: result.rows.map((row) => serializeForm(row, [])) });
}));

adminRouter.get('/settings', asyncHandler(async (req, res) => {
  await ensureTradeInWorkflowForm(req.user.id);
  res.json({ data: await loadTradeInSettings() });
}));

adminRouter.put('/redirect', asyncHandler(async (req, res) => {
  const input = parseInput(redirectSchema, req.body);
  const redirectUrl = normalizeTradeInHeaderUrl(input.redirectUrl);
  if (input.redirectUrl && (!redirectUrl || !/^https?:\/\/[^/\\]/i.test(input.redirectUrl))) {
    throw new AppError(422, 'TRADE_IN_REDIRECT_INVALID', 'Вкажіть повну адресу сторінки з http:// або https:// без логіна й пароля.');
  }
  const { redirectOrigin } = await loadTradeInRouting();
  checkRedirectLoop(redirectOrigin, redirectUrl);
  if (redirectUrl && isStandaloneTradeInRequest(req, redirectUrl) && new URL(redirectUrl).pathname.toLowerCase() === '/trade-in.html') {
    throw new AppError(422, 'TRADE_IN_REDIRECT_LOOP', 'Не можна перенаправити на стару сторінку Trade-in.');
  }
  await pool.query(
    'UPDATE trade_in_settings SET redirect_url = $1, updated_by = $2, updated_at = NOW() WHERE id = TRUE',
    [redirectUrl, req.user.id]
  );
  await sendUpdatedSettings(res);
}));

adminRouter.put('/settings', asyncHandler(async (req, res) => {
  const input = parseInput(settingsSchema, req.body);
  const normalizedConfig = normalizeTradeInConfig(input.config);
  const linked = await hydrateTradeInWorkflow(normalizedConfig);
  if (normalizedConfig.formReference.formId && !linked.form) {
    throw new AppError(422, 'TRADE_IN_FORM_NOT_FOUND', 'Обрану покрокову форму не знайдено.');
  }
  const config = linked.config;
  const publicOrigin = await validatedOrigin(input.publicOrigin);
  await pool.query(
    `UPDATE trade_in_settings
     SET public_origin = $1,
         draft_config = $2::JSONB,
         updated_by = $3,
         updated_at = NOW()
     WHERE id = TRUE`,
    [publicOrigin, JSON.stringify(config), req.user.id]
  );
  await sendUpdatedSettings(res);
}));

adminRouter.post('/publish', asyncHandler(async (req, res) => {
  const input = parseInput(settingsSchema, req.body);
  const normalizedConfig = normalizeTradeInConfig(input.config);
  const linked = await hydrateTradeInWorkflow(normalizedConfig, { publishedOnly: true });
  if (!normalizedConfig.formReference.formId || !linked.form) {
    throw new AppError(422, 'TRADE_IN_FORM_NOT_PUBLISHED', 'Оберіть та опублікуйте покрокову форму перед публікацією сторінки.');
  }
  const config = linked.config;
  const publicOrigin = await validatedOrigin(input.publicOrigin);
  await pool.query(
    `UPDATE trade_in_settings
     SET status = 'published',
         public_origin = $1,
         draft_config = $2::JSONB,
         published_config = $2::JSONB,
         updated_by = $3,
         updated_at = NOW(),
         published_at = NOW()
     WHERE id = TRUE`,
    [publicOrigin, JSON.stringify(config), req.user.id]
  );
  await sendUpdatedSettings(res);
}));

adminRouter.get('/preview-settings', asyncHandler(async (req, res) => {
  const settings = await loadTradeInSettings();
  const linked = await hydrateTradeInWorkflow(settings.draftConfig);
  res.json({ data: {
    config: linked.form ? linked.config : settings.draftConfig,
    status: settings.status,
    updatedAt: settings.updatedAt,
    preview: true
  } });
}));

adminRouter.post('/preview-applications', submitLimiter, asyncHandler(async (req, res) => {
  const input = parseInput(submissionSchema, req.body);
  const settings = await loadTradeInSettings();
  const linked = await hydrateTradeInWorkflow(settings.draftConfig);
  if (!settings.draftConfig.formReference.formId || !linked.form) {
    throw new AppError(422, 'TRADE_IN_FORM_NOT_FOUND', 'Оберіть покрокову форму перед тестовим надсиланням.');
  }
  const result = await createTradeInApplication({
    settings,
    config: linked.config,
    linkedForm: linked.form,
    input,
    req,
    source: 'trade_in_demo',
    historyComment: 'Демо-заявку створено з тестової сторінки Trade-in',
    demo: true
  });
  if (result.status === 204) return res.status(204).end();
  res.status(result.status).json({ data: result.data });
}));

publicRouter.get('/settings', asyncHandler(async (req, res) => {
  const settings = await loadTradeInSettings();
  requirePublicForm(settings, res);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: {
    config: settings.publishedConfig,
    publishedAt: settings.publishedAt
  } });
}));

publicRouter.post('/applications', submitLimiter, asyncHandler(async (req, res) => {
  const settings = await loadTradeInSettings();
  requirePublicForm(settings, res);
  const input = parseInput(submissionSchema, req.body);
  const referenceId = settings.publishedConfig.formReference.formId;
  const linkedResult = referenceId
    ? await pool.query(
      `SELECT *
       FROM application_forms
       WHERE id = $1 AND form_type = 'workflow'`,
      [referenceId]
    )
    : { rows: [] };
  const result = await createTradeInApplication({
    settings,
    config: settings.publishedConfig,
    linkedForm: linkedResult.rows[0] || null,
    input,
    req,
    source: 'trade_in',
    historyComment: 'Заявку створено зі сторінки Trade-in'
  });
  if (result.status === 204) return res.status(204).end();
  res.status(result.status).json({ data: result.data });
}));

export { publicRouter as publicTradeInRoutes };
export default adminRouter;
