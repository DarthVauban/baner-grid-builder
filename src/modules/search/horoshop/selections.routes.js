import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../../middleware/auth.js';
import { asyncHandler } from '../../../lib/async-handler.js';
import { parseInput } from '../../../lib/validation.js';
import { requireToolAccess } from '../../access/access.service.js';
import {
  createSelectionInput, selectionRevision, previewSelectionInput, selectionTool, shareSelectionInput, updateSelectionInput
} from './selections.domain.js';
import { horoshopSelections as selections } from './selections.service.js';

const router = Router();
const params = z.object({ id: z.string().uuid() });
router.use(requireAuth, requireToolAccess('horoshop_selections'));
router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/', asyncHandler(async (req, res) => {
  res.json({ data: await selections.list(req.user.id) });
}));
router.get('/options', asyncHandler(async (req, res) => {
  res.json({ data: await selections.options(req.user.id) });
}));
router.post('/preview', asyncHandler(async (req, res) => {
  res.json({ data: await selections.preview(req.user.id, parseInput(previewSelectionInput, req.body)) });
}));
router.post('/', asyncHandler(async (req, res) => {
  res.status(201).json({ data: await selections.save(req.user.id, parseInput(createSelectionInput, req.body)) });
}));
router.get('/:id', asyncHandler(async (req, res) => {
  const { id } = parseInput(params, req.params);
  res.json({ data: await selections.detail(req.user.id, id) });
}));
router.post('/:id/open', asyncHandler(async (req, res) => {
  const { id } = parseInput(params, req.params);
  res.json({ data: await selections.detail(req.user.id, id, { opened: true }) });
}));
router.patch('/:id', asyncHandler(async (req, res) => {
  const { id } = parseInput(params, req.params);
  res.json({ data: await selections.save(req.user.id, parseInput(updateSelectionInput, req.body), id) });
}));
router.delete('/:id', asyncHandler(async (req, res) => {
  const { id } = parseInput(params, req.params);
  const { revision } = parseInput(z.object({ revision: selectionRevision }).strict(), req.body);
  res.json({ data: await selections.remove(req.user.id, id, revision) });
}));
router.post('/:id/share', asyncHandler(async (req, res) => {
  const { id } = parseInput(params, req.params);
  res.json({ data: await selections.share(req.user.id, id, parseInput(shareSelectionInput, req.body)) });
}));
router.put('/:id/pin', asyncHandler(async (req, res) => {
  const { id } = parseInput(params, req.params);
  const { pinned } = parseInput(z.object({ pinned: z.boolean() }).strict(), req.body);
  res.json({ data: await selections.pin(req.user.id, id, pinned) });
}));
router.post('/:id/apply', asyncHandler(async (req, res) => {
  const { id } = parseInput(params, req.params);
  const { tool, fresh } = parseInput(z.object({ tool: selectionTool, fresh: z.boolean().optional() }).strict(), req.body);
  res.json({ data: await selections.apply(req.user.id, id, tool, fresh) });
}));

export default router;
