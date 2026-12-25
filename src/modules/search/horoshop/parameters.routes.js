import { Router } from 'express';
import { requireAuth } from '../../../middleware/auth.js';
import { requireToolAccess } from '../../access/access.service.js';
import { asyncHandler } from '../../../lib/async-handler.js';
import { parseInput } from '../../../lib/validation.js';
import { parameterRegistry } from './parameter-registry.service.js';
import { fillSchemas } from './parameter-fill.domain.js';
import { parameterFill } from './parameter-fill.service.js';
import { standardInput, readStandard } from './parameter-standards.js';
import { registryQuery, mapFields, saveDictionary } from './parameter-registry.domain.js';
import { horoshopParameters } from './parameters.service.js';
import { readParameters, previewParameters, publishParameters, verifyParameters, parametersHistory } from './parameters.domain.js';

const router = Router();
router.use(requireAuth, requireToolAccess('horoshop_selections'), requireToolAccess('horoshop_modification_parameters'));
router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

for (const [action, schema] of Object.entries({
  list: readParameters, preview: previewParameters, publish: publishParameters, verify: verifyParameters, history: parametersHistory
})) {
  router.post('/' + action, asyncHandler(async (req, res) => {
    const input = parseInput(schema, req.body);
    res.json({ data: await horoshopParameters[action](req.user.id, input) });
  }));
}

router.post('/fill/draft', asyncHandler(async (req, res) => {
  const input = parseInput(parametersHistory, req.body);
  res.json({ data: await parameterFill.draft(req.user.id, input) });
}));

const editorPreview = fillSchemas.preview.extend({ edits: previewParameters.shape.changes.optional() });
router.post('/fill/preview', asyncHandler(async (req, res) => {
  const { edits, ...input } = parseInput(editorPreview, req.body);
  res.json({ data: await parameterFill.preview(req.user.id, input, edits) });
}));

for (const action of ['start','status','control','review','retry']) {
  router.post('/fill/' + action, asyncHandler(async (req, res) => {
    const input = parseInput(fillSchemas[action], req.body);
    res.json({ data: await parameterFill[action](req.user.id, input) });
  }));
}

for (const [action, schema] of Object.entries({ registry: registryQuery, map: mapFields, dictionary: saveDictionary,
  audit: readStandard, standard: standardInput })) {
  router.post('/' + action, asyncHandler(async (req, res) => {
    const input = parseInput(schema, req.body);
    res.json({ data: await parameterRegistry[action](req.user.id, input, true) });
  }));
}

export default router;
