import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  InvalidClientMetadataError, InvalidGrantError, InvalidRequestError, InvalidScopeError,
  InvalidTargetError, InvalidTokenError
} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { env } from '../../../config/env.js';
import { pool } from '../../../db/pool.js';
import { AppError } from '../../../lib/app-error.js';
import { assertUserPhotoAccess } from './photo-desktop.service.js';

export const photoMcpScope = 'horoshop:photos';
export const photoMcpIssuer = new URL(env.APP_ORIGIN || env.mobilePublicOrigin).origin;
export const photoMcpResource = new URL('/mcp', photoMcpIssuer).href;
export const photoMcpConsentPath = '/mcp-connect';
export const photoMcpResourceMetadataUrl = new URL('/.well-known/oauth-protected-resource/mcp', photoMcpIssuer).href;

const accessLifetimeSeconds = 60 * 60;
const grantLifetimeMs = 30 * 24 * 60 * 60 * 1_000;
const requestLifetimeMs = 15 * 60 * 1_000;
const codeLifetimeMs = 3 * 60 * 1_000;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const codePattern = /^[A-Za-z0-9_-]{43}$/u;
const accessTokenPattern = /^mtphoto_oauth_[A-Za-z0-9_-]{43}$/u;
const refreshTokenPattern = /^mtphoto_refresh_[A-Za-z0-9_-]{43}$/u;
const loopbackHosts = new Set(['127.0.0.1', '[::1]', 'localhost']);
const callbackParameters = ['code', 'state', 'error', 'error_description', 'iss'];

function digest(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function secret(prefix = '') {
  return prefix + randomBytes(32).toString('base64url');
}

export function validPhotoMcpRedirectUri(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\\\u0000-\u0020\u007f]/u.test(value)) return false;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash || callbackParameters.some((key) => url.searchParams.has(key))) return false;
    if (loopbackHosts.has(url.hostname)) return ['http:', 'https:'].includes(url.protocol);
    return url.origin === 'https://chatgpt.com' && !url.search
      && (url.pathname === '/connector_platform_oauth_redirect' || /^\/connector\/oauth\/[A-Za-z0-9_-]+$/u.test(url.pathname));
  } catch {
    return false;
  }
}

function resourceFor(resource) {
  if (resource !== undefined && resource.href !== photoMcpResource) {
    throw new InvalidTargetError('This authorization server only issues tokens for the Workspace photo MCP.');
  }
  return photoMcpResource;
}

function checkScope(scopes) {
  if (scopes?.length && (scopes.length !== 1 || scopes[0] !== photoMcpScope)) {
    throw new InvalidScopeError('Only horoshop:photos access is supported.');
  }
}

function expired(value) {
  return !value || new Date(value).getTime() <= Date.now();
}

async function checkAccess(db, userId) {
  try {
    return await assertUserPhotoAccess(db, userId);
  } catch (error) {
    if (error instanceof AppError) throw new InvalidGrantError('The user no longer has access to Horoshop photos.');
    throw error;
  }
}

function callbackUrl(request, values) {
  const url = new URL(request.redirect_uri);
  for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
  if (request.state !== null) url.searchParams.set('state', request.state);
  return url.href;
}

function clientInfo(row) {
  return {
    client_id: row.id,
    client_id_issued_at: Math.floor(new Date(row.created_at).getTime() / 1_000),
    client_name: row.name,
    redirect_uris: row.redirect_uris,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: photoMcpScope
  };
}

export class HoroshopPhotoMcpOAuthService {
  constructor(database = pool) {
    this.db = database;
    this.clientsStore = {
      getClient: (id) => this.getClient(id),
      registerClient: (client) => this.registerClient(client)
    };
  }

  async transaction(work) {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async getClient(id) {
    if (!uuidPattern.test(id)) return undefined;
    const { rows: [row] } = await this.db.query(
      'SELECT * FROM search_horoshop_photo_mcp_oauth_clients WHERE id = $1', [id]
    );
    return row ? clientInfo(row) : undefined;
  }

  async registerClient(client) {
    const redirects = client.redirect_uris;
    if ((client.token_endpoint_auth_method && client.token_endpoint_auth_method !== 'none')
      || !redirects.length || redirects.length > 5 || redirects.some((uri) => !validPhotoMcpRedirectUri(uri))
      || (client.grant_types && (!client.grant_types.includes('authorization_code')
        || client.grant_types.some((grant) => !['authorization_code', 'refresh_token'].includes(grant))))
      || (client.response_types && (client.response_types.length !== 1 || client.response_types[0] !== 'code'))) {
      throw new InvalidClientMetadataError('Use a public OAuth client with a registered Codex loopback or ChatGPT callback.');
    }
    checkScope(client.scope?.split(' '));
    const name = String(client.client_name || 'MCP client').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 120) || 'MCP client';
    const { rows: [row] } = await this.db.query(`
      INSERT INTO search_horoshop_photo_mcp_oauth_clients (id, name, redirect_uris)
      VALUES ($1, $2, $3::jsonb) RETURNING *
    `, [randomUUID(), name, JSON.stringify([...new Set(redirects)])]);
    return clientInfo(row);
  }

  async authorize(client, params, res) {
    if (!validPhotoMcpRedirectUri(params.redirectUri) || !codePattern.test(params.codeChallenge)
      || (params.state !== undefined && (typeof params.state !== 'string' || params.state.length > 1024))) {
      throw new InvalidRequestError('Invalid OAuth authorization parameters.');
    }
    checkScope(params.scopes);
    const resource = resourceFor(params.resource);
    await this.cleanupExpired();
    const id = randomUUID();
    await this.db.query(`
      INSERT INTO search_horoshop_photo_mcp_oauth_requests (id, client_id, redirect_uri, state, code_challenge, resource, expires_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `, [id, client.client_id, params.redirectUri, params.state ?? null, params.codeChallenge, resource,
      new Date(Date.now() + requestLifetimeMs)]);
    res.redirect(302, `${photoMcpConsentPath}/${id}`);
  }

  async consentRequest(id) {
    const { rows: [request] } = await this.db.query(`
      SELECT request.id, request.redirect_uri, request.expires_at, request.status, client.name AS client_name
      FROM search_horoshop_photo_mcp_oauth_requests AS request
      INNER JOIN search_horoshop_photo_mcp_oauth_clients AS client ON client.id = request.client_id
      WHERE request.id = $1
    `, [id]);
    if (!request || request.status !== 'pending' || expired(request.expires_at)) {
      throw new AppError(410, 'PHOTO_MCP_OAUTH_REQUEST_EXPIRED', 'Запит на підключення вже використано або його термін дії завершився.');
    }
    return {
      id: request.id, clientName: request.client_name, redirectUri: request.redirect_uri,
      expiresAt: request.expires_at, scope: photoMcpScope
    };
  }

  async decide(id, userId, approved) {
    if (approved) await assertUserPhotoAccess(this.db, userId);
    const code = approved ? secret() : null;
    const { rows: [request] } = await this.db.query(`
      UPDATE search_horoshop_photo_mcp_oauth_requests
      SET status = $2, user_id = $3, code_hash = $4, code_expires_at = $5
      WHERE id = $1 AND status = 'pending' AND expires_at > NOW()
      RETURNING *
    `, [id, approved ? 'approved' : 'denied', userId, code ? digest(code) : null,
      code ? new Date(Date.now() + codeLifetimeMs) : null]);
    if (!request) {
      throw new AppError(410, 'PHOTO_MCP_OAUTH_REQUEST_EXPIRED', 'Запит на підключення вже використано або його термін дії завершився.');
    }
    return { redirectUrl: callbackUrl(request, code ? { code } : { error: 'access_denied' }) };
  }

  async challengeForAuthorizationCode(client, code) {
    if (!codePattern.test(code)) throw new InvalidGrantError('Invalid authorization code.');
    const { rows: [request] } = await this.db.query(`
      SELECT code_challenge FROM search_horoshop_photo_mcp_oauth_requests
      WHERE code_hash = $1 AND client_id = $2 AND status = 'approved' AND code_expires_at > NOW()
    `, [digest(code), client.client_id]);
    if (!request) throw new InvalidGrantError('Invalid or expired authorization code.');
    return request.code_challenge;
  }

  async exchangeAuthorizationCode(client, code, _codeVerifier, redirectUri, resource) {
    if (!codePattern.test(code) || !redirectUri || !validPhotoMcpRedirectUri(redirectUri)) {
      throw new InvalidGrantError('Invalid authorization code or redirect URI.');
    }
    const audience = resourceFor(resource);
    return this.transaction(async (db) => {
      const { rows: [request] } = await db.query(`
        UPDATE search_horoshop_photo_mcp_oauth_requests SET status = 'consumed'
        WHERE code_hash = $1 AND client_id = $2 AND redirect_uri = $3 AND resource = $4
          AND status = 'approved' AND code_expires_at > NOW()
        RETURNING *
      `, [digest(code), client.client_id, redirectUri, audience]);
      if (!request) throw new InvalidGrantError('Invalid or expired authorization code.');
      await checkAccess(db, request.user_id);
      const grantId = randomUUID();
      const now = Date.now();
      const accessToken = secret('mtphoto_oauth_');
      const refreshToken = secret('mtphoto_refresh_');
      await db.query(`
        INSERT INTO search_horoshop_photo_mcp_oauth_grants
          (id, user_id, client_id, resource, redirect_uri, access_hash, access_expires_at, refresh_expires_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `, [grantId, request.user_id, client.client_id, audience, redirectUri, digest(accessToken),
        new Date(now + accessLifetimeSeconds * 1_000), new Date(now + grantLifetimeMs)]);
      await db.query(`
        INSERT INTO search_horoshop_photo_mcp_oauth_refresh_tokens (token_hash, grant_id) VALUES ($1, $2)
      `, [digest(refreshToken), grantId]);
      return this.tokens(accessToken, refreshToken);
    });
  }

  tokens(accessToken, refreshToken, expiresIn = accessLifetimeSeconds) {
    return {
      access_token: accessToken, token_type: 'Bearer', expires_in: expiresIn,
      refresh_token: refreshToken, scope: photoMcpScope
    };
  }

  async exchangeRefreshToken(client, refreshToken, scopes, resource) {
    if (!refreshTokenPattern.test(refreshToken)) throw new InvalidGrantError('Invalid refresh token.');
    checkScope(scopes);
    const audience = resourceFor(resource);
    const result = await this.transaction(async (db) => {
      const hash = digest(refreshToken);
      const { rows: [token] } = await db.query(
        'SELECT grant_id FROM search_horoshop_photo_mcp_oauth_refresh_tokens WHERE token_hash = $1', [hash]
      );
      if (!token) return null;
      const { rows: [grant] } = await db.query(`
        SELECT * FROM search_horoshop_photo_mcp_oauth_grants
        WHERE id = $1 AND client_id = $2 AND resource = $3 FOR UPDATE
      `, [token.grant_id, client.client_id, audience]);
      if (!grant || grant.revoked_at || expired(grant.refresh_expires_at)) return null;
      await checkAccess(db, grant.user_id);
      const consumed = await db.query(`
        UPDATE search_horoshop_photo_mcp_oauth_refresh_tokens SET used_at = NOW()
        WHERE token_hash = $1 AND used_at IS NULL RETURNING token_hash
      `, [hash]);
      if (!consumed.rows.length) {
        // A rotated public-client refresh token was replayed. Revoke its grant.
        await db.query('UPDATE search_horoshop_photo_mcp_oauth_grants SET revoked_at = NOW() WHERE id = $1', [grant.id]);
        return null;
      }
      const accessToken = secret('mtphoto_oauth_');
      const newRefreshToken = secret('mtphoto_refresh_');
      const now = Date.now();
      const expiresIn = Math.max(1, Math.min(accessLifetimeSeconds, Math.floor((new Date(grant.refresh_expires_at).getTime() - now) / 1_000)));
      await db.query(`
        UPDATE search_horoshop_photo_mcp_oauth_grants
        SET access_hash = $2, access_expires_at = $3, updated_at = NOW()
        WHERE id = $1
      `, [grant.id, digest(accessToken), new Date(now + expiresIn * 1_000)]);
      await db.query(`
        INSERT INTO search_horoshop_photo_mcp_oauth_refresh_tokens (token_hash, grant_id) VALUES ($1, $2)
      `, [digest(newRefreshToken), grant.id]);
      return this.tokens(accessToken, newRefreshToken, expiresIn);
    });
    if (!result) throw new InvalidGrantError('Invalid, expired or revoked refresh token.');
    return result;
  }

  async verifyAccessToken(token) {
    if (!accessTokenPattern.test(token)) throw new InvalidTokenError('Invalid MCP access token.');
    const { rows: [grant] } = await this.db.query(`
      SELECT user_id, client_id, access_expires_at FROM search_horoshop_photo_mcp_oauth_grants
      WHERE access_hash = $1 AND resource = $2 AND revoked_at IS NULL
        AND access_expires_at > NOW() AND refresh_expires_at > NOW()
    `, [digest(token), photoMcpResource]);
    if (!grant) throw new InvalidTokenError('Invalid or expired MCP access token.');
    try {
      await assertUserPhotoAccess(this.db, grant.user_id);
    } catch (error) {
      if (error instanceof AppError) throw new InvalidTokenError('The user no longer has access to Horoshop photos.');
      throw error;
    }
    return {
      token, clientId: grant.client_id, scopes: [photoMcpScope], resource: new URL(photoMcpResource),
      expiresAt: Math.floor(new Date(grant.access_expires_at).getTime() / 1_000),
      extra: { userId: grant.user_id }
    };
  }

  async revokeToken(client, { token }) {
    if (accessTokenPattern.test(token)) {
      await this.db.query(`
        UPDATE search_horoshop_photo_mcp_oauth_grants SET revoked_at = COALESCE(revoked_at, NOW())
        WHERE client_id = $1 AND access_hash = $2
      `, [client.client_id, digest(token)]);
    } else if (refreshTokenPattern.test(token)) {
      await this.db.query(`
        UPDATE search_horoshop_photo_mcp_oauth_grants SET revoked_at = COALESCE(revoked_at, NOW())
        WHERE client_id = $1 AND id IN (
          SELECT grant_id FROM search_horoshop_photo_mcp_oauth_refresh_tokens WHERE token_hash = $2
        )
      `, [client.client_id, digest(token)]);
    }
  }

  async connections(userId) {
    const { rows } = await this.db.query(`
      SELECT connection.id, client.name AS client_name, connection.redirect_uri, connection.created_at, connection.refresh_expires_at
      FROM search_horoshop_photo_mcp_oauth_grants AS connection
      INNER JOIN search_horoshop_photo_mcp_oauth_clients AS client ON client.id = connection.client_id
      WHERE connection.user_id = $1 AND connection.revoked_at IS NULL AND connection.refresh_expires_at > NOW()
      ORDER BY connection.created_at DESC
    `, [userId]);
    return rows.map((row) => ({
      id: row.id, clientName: row.client_name, redirectUri: row.redirect_uri,
      createdAt: row.created_at, expiresAt: row.refresh_expires_at
    }));
  }

  async revokeConnection(userId, id) {
    await this.db.query(`
      UPDATE search_horoshop_photo_mcp_oauth_grants SET revoked_at = COALESCE(revoked_at, NOW())
      WHERE id = $1 AND user_id = $2
    `, [id, userId]);
  }

  async cleanupExpired() {
    await this.db.query(`
      DELETE FROM search_horoshop_photo_mcp_oauth_requests
      WHERE expires_at <= NOW() AND (code_expires_at IS NULL OR code_expires_at <= NOW())
    `);
    await this.db.query('DELETE FROM search_horoshop_photo_mcp_oauth_grants WHERE refresh_expires_at <= NOW()');
  }
}

export const horoshopPhotoMcpOAuthService = new HoroshopPhotoMcpOAuthService();
