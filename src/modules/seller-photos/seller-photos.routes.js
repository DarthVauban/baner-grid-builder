import { Router, raw } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { AppError } from '../../lib/app-error.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { parseInput } from '../../lib/validation.js';
import { requireToolAccess } from '../access/access.service.js';
import {
  createSelection, listSelections, ownedSelection, photoPath, savePhoto, selectionDetail, setSharing, sharedSelection
} from './seller-photos.service.js';

const id = z.string().uuid();
const text = max => z.string().trim().max(max).refine(value => !value.includes('\0')).default('');
const item = z.object({ name: text(200), sku: text(100) }).strict()
  .refine(value => value.name || value.sku, 'Вкажіть назву або артикул.');
const input = z.object({ store: text(160), items: z.array(item).min(1).max(300) }).strict();
const router = Router();
export const publicSellerPhotoRoutes = Router();

function privateResponse(_req, res, next) {
  res.set({ 'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin' });
  next();
}

function fileRoute(isOwner) {
  return asyncHandler(async (req, res, next) => {
    const file = await photoPath(parseInput(id, req.params.id),
      isOwner ? { owner: req.user.id } : { token: res.locals.selection.share_token });
    res.sendFile(file, { dotfiles: 'allow', cacheControl: false }, error => {
      if (error) next(error.status === 404
        ? new AppError(404, 'PHOTO_NOT_FOUND', 'Фотографію не знайдено.') : error);
    });
  });
}

router.use(privateResponse, requireAuth, requireToolAccess('seller_photos'));
router.get('/', asyncHandler(async (req, res) => {
  res.json({ data: await listSelections(req.user.id) });
}));
router.post('/', asyncHandler(async (req, res) => {
  res.status(201).json({ data: await createSelection(req.user.id, parseInput(input, req.body)) });
}));
router.get('/photos/:id', fileRoute(true));
router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ data: await ownedSelection(req.user.id, parseInput(id, req.params.id)) });
}));
router.put('/:id/sharing', asyncHandler(async (req, res) => {
  const { active } = parseInput(z.object({ active: z.boolean() }).strict(), req.body);
  res.json({ data: await setSharing(req.user.id, parseInput(id, req.params.id), active) });
}));

const limit = rateLimit({
  windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false,
  message: { error: { code: 'UPLOAD_RATE', message: 'Забагато спроб. Повторіть за хвилину.' } }
});

publicSellerPhotoRoutes.use(privateResponse, asyncHandler(async (req, res, next) => {
  res.locals.selection = await sharedSelection(req.get('X-Selection-Token'));
  next();
}));
publicSellerPhotoRoutes.get('/', asyncHandler(async (_req, res) => {
  res.json({ data: await selectionDetail(res.locals.selection) });
}));
publicSellerPhotoRoutes.get('/photos/:id', fileRoute(false));

// Bound memory for simultaneous raw bodies and sharp conversions across links.
let pending = 0;
function reserveUpload(_req, res, next) {
  if (pending >= 4) return next(new AppError(503, 'UPLOAD_BUSY', 'Сервер зайнятий. Повторіть завантаження.'));
  pending++;
  res.once('close', () => { pending--; });
  next();
}

publicSellerPhotoRoutes.post('/items/:itemId/photos/:uploadId', limit, reserveUpload,
  raw({ type: ['image/jpeg', 'image/webp', 'image/png'], limit: '15mb', inflate: false }),
  asyncHandler(async (req, res) => {
    if (!Buffer.isBuffer(req.body)) throw new AppError(415, 'PHOTO_TYPE', 'Оберіть JPEG, PNG або WebP.');
    const result = await savePhoto(
      res.locals.selection, parseInput(id, req.params.itemId), parseInput(id, req.params.uploadId), req.body
    );
    res.status(201).json({ data: result });
  })
);

export default router;
