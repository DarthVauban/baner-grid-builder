import express, { Router } from 'express';
import { mcpAuthMetadataRouter } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { authorizationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/authorize.js';
import { clientRegistrationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/register.js';
import { tokenHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/token.js';
import { revocationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/revoke.js';
import { z } from 'zod';
import { AppError } from '../../../lib/app-error.js';
import { asyncHandler } from '../../../lib/async-handler.js';
import { parseInput } from '../../../lib/validation.js';
import { requireAuth } from '../../../middleware/auth.js';
import {
  horoshopPhotoMcpOAuthService, photoMcpIssuer, photoMcpResource, photoMcpScope, validPhotoMcpRedirectUri
} from './photo-mcp-oauth.service.js';

const provider = horoshopPhotoMcpOAuthService;
const router = Router();
const endpoint = (name) => `/mcp/oauth/${name}`;
const endpointUrl = (name) => new URL(endpoint(name), photoMcpIssuer).href;
const oauthMetadata = {
  issuer: photoMcpIssuer,
  authorization_endpoint: endpointUrl('authorize'),
  token_endpoint: endpointUrl('token'),
  registration_endpoint: endpointUrl('register'),
  revocation_endpoint: endpointUrl('revoke'),
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none'],
  revocation_endpoint_auth_methods_supported: ['none'],
  scopes_supported: [photoMcpScope]
};

function noStore(_req, res, next) {
  res.set('Cache-Control', 'no-store');
  res.set('Pragma', 'no-cache');
  res.set('Referrer-Policy', 'no-referrer');
  next();
}

router.use(mcpAuthMetadataRouter({
  oauthMetadata, resourceServerUrl: new URL(photoMcpResource),
  resourceName: 'MT Workspace — Horoshop photos', scopesSupported: [photoMcpScope]
}));

router.use(endpoint('authorize'), noStore, (req, res, next) => {
  if (req.method !== 'GET') return res.set('Allow', 'GET').status(405).json({ error: 'invalid_request' });
  const redirect = req.query.redirect_uri;
  if (redirect !== undefined && !validPhotoMcpRedirectUri(redirect)) {
    return res.status(400).json({ error: 'invalid_request' });
  }
  next();
}, authorizationHandler({ provider }));

function formRequest(req, res, next) {
  if (req.method === 'POST' && (!req.is('application/x-www-form-urlencoded') || req.originalUrl.includes('?'))) {
    return res.status(400).json({ error: 'invalid_request' });
  }
  next();
}

const form = express.urlencoded({ extended: false, limit: '8kb', inflate: false });
router.use(endpoint('token'), noStore, formRequest, form, (req, res, next) => {
  if (req.method === 'POST' && req.body?.grant_type === 'authorization_code'
    && (typeof req.body.code_verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/u.test(req.body.code_verifier))) {
    return res.status(400).json({ error: 'invalid_grant' });
  }
  next();
}, tokenHandler({ provider }));
router.use(endpoint('revoke'), noStore, formRequest, form, revocationHandler({ provider }));
router.use(endpoint('register'), noStore, express.json({ limit: '16kb', inflate: false }), clientRegistrationHandler({
  clientsStore: provider.clientsStore
}));
router.use('/mcp/oauth', (_req, res) => res.status(404).json({ error: 'invalid_request' }));
router.use('/mcp/oauth', (error, _req, res, _next) => {
  if (error?.status === 400 || error?.status === 413 || error?.status === 415) {
    return res.status(error.status).json({ error: 'invalid_request' });
  }
  console.error('Photo MCP OAuth request failed.');
  return res.status(503).json({ error: 'temporarily_unavailable' });
});

export const photoMcpConsentRoutes = Router();
const requestParams = z.object({ id: z.string().uuid() });
photoMcpConsentRoutes.use(noStore, requireAuth);
photoMcpConsentRoutes.get('/:id', asyncHandler(async (req, res) => {
  const { id } = parseInput(requestParams, req.params);
  res.json({ data: await provider.consentRequest(id) });
}));
photoMcpConsentRoutes.post('/:id', asyncHandler(async (req, res) => {
  if (req.get('Origin') !== photoMcpIssuer || !req.is('application/json')) {
    throw new AppError(403, 'PHOTO_MCP_OAUTH_ORIGIN', 'Підтвердьте доступ на сторінці робочого простору.');
  }
  const { id } = parseInput(requestParams, req.params);
  const { approved } = parseInput(z.object({ approved: z.boolean() }), req.body);
  res.json({ data: await provider.decide(id, req.user.id, approved) });
}));

export default router;
