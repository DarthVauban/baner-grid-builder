import { createHmac } from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { parseInput } from '../../lib/validation.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireToolAccess } from '../access/access.service.js';
import { utmQrEmbedScript } from './utm-qr.embed.js';
import {
  createUtmQrCode, deleteUtmQrCode, getUtmQrCode, getUtmQrDestination, isQrWorkspaceUrl, listUtmQrCodes,
  recordUtmQrStorefrontVisit, recordUtmQrVisit
} from './utm-qr.service.js';

const router = Router();
export const publicUtmQrRoutes = Router();
export const publicUtmQrApiRoutes = Router();

const idSchema = z.string().uuid();
const listSchema = z.object({
  search: z.string().trim().max(120).default(''),
  page: z.coerce.number().int().min(1).max(10_000).default(1)
});
const saveSchema = z.object({
  requestId: idSchema,
  title: z.string().trim().min(1, 'Вкажіть назву QR-коду.').max(120),
  trackVisits: z.boolean(),
  destinationUrl: z.string().trim().max(8000).transform((value, context) => {
    if (/^https?:\/\//iu.test(value)) {
      try {
        const url = new URL(value);
        if (!url.username && !url.password && url.href.length <= 8000) return url.href;
      } catch {
        // Report malformed addresses as validation errors.
      }
    }
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Введіть повну адресу HTTP або HTTPS без облікових даних.' });
    return z.NEVER;
  })
});

function noStore(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

router.use(noStore, requireAuth, requireToolAccess('utm_generator'));
router.get('/', asyncHandler(async (req, res) => {
  res.json({ data: await listUtmQrCodes(req.user.id, parseInput(listSchema, req.query)) });
}));
router.post('/', asyncHandler(async (req, res) => {
  res.status(201).json({ data: await createUtmQrCode(req.user.id, parseInput(saveSchema, req.body)) });
}));
router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ data: await getUtmQrCode(req.user.id, parseInput(idSchema, req.params.id)) });
}));
router.delete('/:id', asyncHandler(async (req, res) => {
  await deleteUtmQrCode(req.user.id, parseInput(idSchema, req.params.id));
  res.status(204).end();
}));

function isPreviewRequest(req) {
  const purposes = ['sec-purpose', 'purpose', 'x-purpose'].map((header) => req.get(header)).join(' ');
  return /prefetch|preview|prerender/iu.test(purposes)
    || /bot\b|crawler|spider|facebookexternalhit|slack-imgproxy/iu.test(req.get('User-Agent') ?? '');
}

function visitKey(req, visitorId) {
  const visitor = idSchema.safeParse(visitorId);
  if (visitor.success) return visitor.data.toLowerCase();

  // Saved script releases and redirect links can still send visits without a browser identifier.
  return createHmac('sha256', env.JWT_SECRET)
    .update(JSON.stringify([req.ip, req.get('User-Agent')]))
    .digest('hex');
}

publicUtmQrApiRoutes.get('/embed.js', (req, res) => {
  res.set('Cache-Control', 'public, max-age=60').type('application/javascript').send(utmQrEmbedScript());
});
publicUtmQrApiRoutes.post('/visits/:id', noStore, rateLimit({
  windowMs: 60_000,
  limit: 240,
  standardHeaders: true,
  legacyHeaders: false
}), asyncHandler(async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  if (id.success && !isPreviewRequest(req)) {
    await recordUtmQrStorefrontVisit(id.data, visitKey(req, req.query.visitor), req.get('Origin'));
  }
  res.status(204).end();
}));

const redirect = asyncHandler(async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) return res.status(404).type('text').send('QR-код не знайдено.');
  const destination = await getUtmQrDestination(id.data);
  if (!destination || isQrWorkspaceUrl(destination)) return res.status(404).type('text').send('QR-код не знайдено.');

  if (req.method === 'GET' && !isPreviewRequest(req)) {
    try {
      await recordUtmQrVisit(id.data, visitKey(req));
    } catch (error) {
      console.error(JSON.stringify({ event: 'utm_qr_visit_write_failed', code: error.code }));
    }
  }
  // Existing storefront proxies use this header for QR codes issued before the switch.
  res.set('X-MT-QR-Redirect', '1').redirect(302, destination);
});

publicUtmQrRoutes.use(noStore, (req, res, next) => {
  res.set('Referrer-Policy', 'no-referrer');
  next();
});
publicUtmQrRoutes.route('/:id').head(redirect).get(redirect);
publicUtmQrRoutes.use((req, res) => res.status(404).type('text').send('QR-код не знайдено.'));

export default router;
