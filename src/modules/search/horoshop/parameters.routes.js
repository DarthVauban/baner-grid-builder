import { Router } from 'express';
import { requireAuth } from '../../../middleware/auth.js';
import { requireToolAccess } from '../../access/access.service.js';
import { asyncHandler } from '../../../lib/async-handler.js';
import { parseInput } from '../../../lib/validation.js';
import { horoshopParameters } from './parameters.service.js';
import { readParameters, previewParameters, publishParameters, parametersHistory } from './parameters.domain.js';

const router = Router();
router.use(requireAuth, requireToolAccess('horoshop_selections'), requireToolAccess('horoshop_modification_parameters'));
router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

for (const [action, schema] of Object.entries({
  list: readParameters, preview: previewParameters, publish: publishParameters, history: parametersHistory
})) {
  router.post('/' + action, asyncHandler(async (req, res) => {
    const input = parseInput(schema, req.body);
    res.json({ data: await horoshopParameters[action](req.user.id, input) });
  }));
}

export default router;
