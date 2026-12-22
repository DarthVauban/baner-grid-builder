import { createHash, randomBytes } from 'node:crypto';
import { pool } from '../../../db/pool.js';
import { AppError } from '../../../lib/app-error.js';
import { assertUserPhotoAccess } from './photo-desktop.service.js';
import { horoshopPhotoService, targetKey } from './photo.service.js';
import { HoroshopPhotoMcpSearchService } from './photo-mcp-search.service.js';
import { horoshopPhotoMcpOAuthService } from './photo-mcp-oauth.service.js';
import { InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { checkPhotoMcpProductPage, isPhotoMcpProductPage } from './photo-mcp-product-page.js';
import { downloadReference } from './photo-mcp-images.js';
import { photoSearchQuery } from './photo-search-query.js';
import { illustrationReviewPreviews } from './photo-review-previews.js';
import { canManagePhotoFeeds } from './photo-feed-selection.js';
import { HoroshopFeedRepository } from './feeds.repository.js';

export const photoSourceDomains = ['rozetka.com.ua', 'allo.ua', 'comfy.ua', 'foxtrot.com.ua', 'prom.ua'];

export function normalizePhotoMcpSource(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname === '/') return null;
    if (!photoSourceDomains.some((domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`))) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_|fbclid$|gclid$)/iu.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch {
    return null;
  }
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

export class HoroshopPhotoMcpService {
  constructor({ database = pool, photos = horoshopPhotoService, oauth = horoshopPhotoMcpOAuthService,
    checkProductPage = checkPhotoMcpProductPage } = {}) {
    this.db = database;
    this.photos = photos;
    this.oauth = oauth;
    this.checkProductPage = checkProductPage;
    this.downloadReference = downloadReference;
    this.search = new HoroshopPhotoMcpSearchService({
      database,
      loadSelection: (userId, selectionId) => this.selection(userId, selectionId, { includeSearch: false }),
      submitSources: (userId, selectionId, sources) => this.submitSources(userId, selectionId, sources),
      downloadReference: (url) => this.downloadReference(url),
      saveGenerated: (db, runId, candidate) => this.saveCandidateLocked(db, runId, candidate),
      normalizeSource: normalizePhotoMcpSource
    });
  }

  async tokenStatus(userId) {
    const { rows } = await this.db.query(`
      SELECT expires_at FROM search_horoshop_photo_mcp_tokens WHERE user_id = $1 AND expires_at > NOW()
    `, [userId]);
    return { expiresAt: rows[0]?.expires_at ?? null };
  }

  async issueToken(userId) {
    const token = `mtphoto_${randomBytes(32).toString('base64url')}`;
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1_000);
    await this.db.query(`
      INSERT INTO search_horoshop_photo_mcp_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)
      ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at
    `, [userId, tokenHash(token), expiresAt]);
    return { token, expiresAt };
  }

  async revokeToken(userId) {
    await this.db.query('DELETE FROM search_horoshop_photo_mcp_tokens WHERE user_id = $1', [userId]);
  }

  async authenticate(authorization) {
    const oauthToken = /^Bearer (mtphoto_oauth_[\w-]{43})$/iu.exec(authorization || '')?.[1];
    if (oauthToken) {
      try {
        return (await this.oauth.verifyAccessToken(oauthToken)).extra.userId;
      } catch (error) {
        if (!(error instanceof InvalidTokenError)) throw error;
        throw new AppError(401, 'PHOTO_MCP_INVALID_TOKEN', 'Потрібен чинний токен Codex для фото Хорошоп.');
      }
    }
    const token = /^Bearer (mtphoto_[\w-]{43})$/iu.exec(authorization || '')?.[1];
    if (token) {
      const { rows } = await this.db.query(`
        SELECT user_id FROM search_horoshop_photo_mcp_tokens WHERE token_hash = $1 AND expires_at > NOW()
      `, [tokenHash(token)]);
      if (rows[0]) {
        await assertUserPhotoAccess(this.db, rows[0].user_id);
        return rows[0].user_id;
      }
    }
    throw new AppError(401, 'PHOTO_MCP_INVALID_TOKEN', 'Потрібен чинний токен Codex для фото Хорошоп.');
  }

  async selection(userId, selectionId, { includeSearch = true } = {}) {
    const connection = await this.photos.connection();
    const owner = await this.photos.assertSelection(selectionId, connection);
    if (owner.created_by !== userId) {
      throw new AppError(404, 'HOROSHOP_PHOTO_SELECTION_NOT_FOUND', 'Вибірку товарів не знайдено.');
    }
    const selection = await this.photos.selection(selectionId);
    const { rows } = await this.db.query(`
      SELECT run.id, run.status, run.source_url, run.codex_source, run.progress, run.error_message, run.error_details,
             run.saved_count, run.lease_expires_at, draft.target_key, preview.updated_at AS preview_updated_at
      FROM search_horoshop_photo_runs AS run
      INNER JOIN search_horoshop_photo_batches AS batch ON batch.id = run.batch_id
      INNER JOIN search_horoshop_photo_drafts AS draft ON draft.id = run.draft_id
      LEFT JOIN search_horoshop_photo_review_previews AS preview ON preview.run_id = run.id AND preview.device_id = run.device_id
      WHERE batch.selection_id = $1 AND batch.created_by = $2 AND run.executor = 'desktop'
      ORDER BY CASE WHEN run.status IN ('queued', 'running') THEN 0 ELSE 1 END,
               run.created_at DESC, run.id DESC
    `, [selectionId, userId]);
    const byTarget = new Map();
    for (const row of rows) {
      if (!byTarget.has(row.target_key)) byTarget.set(row.target_key, row);
    }
    const targets = selection.products.flatMap((product) => {
      const details = { productId: product.id, productTitle: product.title, productSku: product.sku, feeds: product.feeds };
      return product.commonDraft
        ? [{ ...details, modificationId: null, title: product.title, sku: product.sku }]
        : product.modifications.map((variant) => ({
          ...details, modificationId: variant.id, title: variant.title, sku: variant.sku
        }));
    }).map((target) => {
      const run = byTarget.get(targetKey(target.productId, target.modificationId));
      const candidate = run?.codex_source;
      let status = 'needs_source';
      if (run?.status === 'failed' || (candidate && !candidate.sourceUrl)) status = 'needs_attention';
      if (candidate?.sourceUrl && run.status === 'queued') status = 'queued';
      if (run?.status === 'running') {
        const leased = run.lease_expires_at && new Date(run.lease_expires_at).getTime() > Date.now();
        const hasPreview = run.progress?.phase === 'photo_review' && Number(run.progress.current) > 0;
        status = !leased ? 'queued' : hasPreview ? 'ready_for_review' : 'parsing';
      }
      if (run?.status === 'success' || run?.status === 'partial') status = run.status === 'success' ? 'transferred' : 'partially_transferred';
      return {
        ...target, searchQuery: photoSearchQuery(target.title), status, runId: run?.id ?? null,
        sourceUrl: candidate?.sourceUrl || run?.source_url || '',
        ...(candidate?.kind === 'generated' ? {
          sourceKind: 'generated', illustrationId: candidate.illustrationId, referenceUrl: candidate.referenceUrl
        } : {}),
        ...(run?.status === 'failed' && run.error_details?.some((error) => error.stage === 'manufacturer')
          ? { manufacturerRequested: true } : {}),
        reason: run?.error_message || candidate?.reason || '',
        previewCount: status === 'ready_for_review' ? Number(run.progress.current || 0) : 0,
        reviewPreviewUpdatedAt: status === 'ready_for_review' ? run.preview_updated_at ?? null : null,
        previewErrorCount: status === 'ready_for_review' ? Math.max(0, Number(run.progress.total || 0) - Number(run.progress.current || 0)) : 0,
        transferredCount: Number(run?.saved_count || 0)
      };
    });
    const result = { id: selection.id, name: selection.name, targets,
      ...(includeSearch ? { canManageFeeds: await canManagePhotoFeeds(this.db, userId) } : {}) };
    return includeSearch ? this.search.decorate(result) : result;
  }

  async assertSelectionFeedAccess(userId, selectionId) {
    const connection = await this.photos.connection();
    const owner = await this.photos.assertSelection(selectionId, connection);
    if (owner.created_by !== userId) {
      throw new AppError(404, 'HOROSHOP_PHOTO_SELECTION_NOT_FOUND', 'Вибірку товарів не знайдено.');
    }
    if (!await canManagePhotoFeeds(this.db, userId)) {
      throw new AppError(403, 'TOOL_ACCESS_DENIED', 'Немає доступу до інструмента товарних фідів Хорошоп.');
    }
  }

  async setSelectionFeeds(userId, selectionId, input) {
    await this.assertSelectionFeedAccess(userId, selectionId);
    const selection = await this.photos.setSelectionFeeds(selectionId, input, userId);
    return { selectionId, products: selection.products.map(({ id, title, sku, feeds }) => ({ id, title, sku, feeds })) };
  }

  async publishSelectionFeeds(userId, selectionId) {
    await this.assertSelectionFeedAccess(userId, selectionId);
    return { selectionId, ...await this.photos.publishSelectionFeeds(selectionId, userId) };
  }

  async feedOperations(userId, selectionId) {
    if (!await canManagePhotoFeeds(this.db, userId)) {
      throw new AppError(403, 'TOOL_ACCESS_DENIED', 'Немає доступу до інструмента товарних фідів Хорошоп.');
    }
    const connection = await this.photos.connection();
    return { operations: await new HoroshopFeedRepository(this.db).history(connection, {
      photoActorId: userId, photoSelectionId: selectionId
    }) };
  }

  async listSelections(userId, offset = 0) {
    const connection = await this.photos.connection();
    const { rows } = await this.db.query(`
      SELECT selection.id, selection.name, selection.personal, selection.created_at, selection.updated_at,
             COUNT(item.id)::INTEGER AS item_count
      FROM search_horoshop_photo_selections AS selection
      LEFT JOIN search_horoshop_photo_selection_items AS item ON item.selection_id = selection.id
      WHERE selection.connection_id = $1 AND selection.generation = $2 AND selection.created_by = $3
      GROUP BY selection.id, selection.name, selection.personal, selection.created_at, selection.updated_at
      ORDER BY selection.updated_at DESC, selection.created_at DESC, selection.id
      LIMIT 51 OFFSET $4
    `, [connection.id, connection.generation, userId, offset]);
    return {
      selections: rows.slice(0, 50).map((row) => ({
        id: row.id, name: row.name, createdAt: row.created_at, updatedAt: row.updated_at,
        personal: row.personal === true, itemCount: Number(row.item_count || 0)
      })),
      nextOffset: rows.length > 50 ? offset + 50 : null,
      canManageFeeds: await canManagePhotoFeeds(this.db, userId)
    };
  }

  async reviewGallery(userId, selectionId, runId) {
    const selection = await this.selection(userId, selectionId, { includeSearch: false });
    const target = selection.targets.find((item) => item.runId === runId);
    if (!target) throw new AppError(404, 'PHOTO_MCP_PREVIEW_NOT_FOUND', 'Ця позиція не належить поточній вибірці.');
    const { rows: [row] } = await this.db.query(`
      SELECT preview.payload, preview.updated_at
      FROM search_horoshop_photo_review_previews AS preview
      INNER JOIN search_horoshop_photo_runs AS run ON run.id = preview.run_id
      INNER JOIN search_horoshop_photo_batches AS batch ON batch.id = run.batch_id
      WHERE run.id = $1 AND batch.selection_id = $2 AND batch.created_by = $3
        AND run.status = 'running' AND run.device_id = preview.device_id
        AND run.lease_expires_at > NOW()
    `, [runId, selectionId, userId]);
    let gallery = row?.payload ?? null;
    if (!gallery && target.sourceKind === 'generated' && ['queued', 'parsing', 'ready_for_review'].includes(target.status)) {
      const { rows: [illustration] } = await this.db.query(`
        SELECT reference_image, generated_image FROM search_horoshop_photo_illustrations
        WHERE run_id = $1 AND selection_id = $2 AND id = $3
      `, [runId, selectionId, target.illustrationId]);
      if (illustration) gallery = await illustrationReviewPreviews(illustration.reference_image, illustration.generated_image);
    }
    return {
      target: { title: target.title, sku: target.sku, status: target.status, sourceUrl: target.sourceUrl },
      gallery, updatedAt: row?.updated_at ?? null
    };
  }

  async submitSources(userId, selectionId, sources) {
    const before = await this.selection(userId, selectionId, { includeSearch: false });
    const existing = new Map(before.targets.map((target) => [targetKey(target.productId, target.modificationId), target]));
    const candidates = new Map();
    for (const source of sources) {
      const key = targetKey(source.productId, source.modificationId);
      const sourceUrl = source.sourceUrl ? normalizePhotoMcpSource(source.sourceUrl) : null;
      if (!existing.has(key) || candidates.has(key) || (source.sourceUrl && !sourceUrl)) {
        throw new AppError(422, 'PHOTO_MCP_INVALID_SOURCE', 'Перевірте належність позицій до вибірки, дублікати та домени посилань.');
      }
      if (sourceUrl && !isPhotoMcpProductPage(sourceUrl)) {
        throw new AppError(422, 'PHOTO_MCP_INVALID_PRODUCT_PAGE', 'Потрібне пряме посилання на картку окремого товару, без категорій, списків і пошуку.');
      }
      candidates.set(key, { sourceUrl, reason: source.reason });
    }
    await Promise.all([...candidates].map(([key, candidate]) => {
      const target = existing.get(key);
      if (candidate.sourceUrl && (target.status === 'needs_source' || candidate.sourceUrl !== normalizePhotoMcpSource(target.sourceUrl))) {
        return this.checkProductPage(candidate.sourceUrl);
      }
    }));
    const missing = [...candidates.keys()].filter((key) => !existing.get(key).runId);
    if (missing.length) {
      try {
        await this.photos.createBatch({ selectionId, userId, targetKeys: missing, executor: 'desktop' });
      } catch (error) {
        if (error.code !== 'HOROSHOP_PHOTO_BATCH_EMPTY' && error.code !== '23505') throw error;
      }
    }
    const current = missing.length ? await this.selection(userId, selectionId, { includeSearch: false }) : before;
    const updated = [];
    for (const target of current.targets) {
      const key = targetKey(target.productId, target.modificationId);
      const candidate = candidates.get(key);
      if (!candidate || !target.runId) continue;
      if (await this.saveCandidate(target.runId, candidate)) updated.push(key);
    }
    const selection = await this.selection(userId, selectionId, { includeSearch: false });
    return {
      updated,
      targets: selection.targets.filter((target) => candidates.has(targetKey(target.productId, target.modificationId)))
    };
  }

  async saveCandidate(runId, candidate) {
    const db = await this.db.connect();
    try {
      await db.query('BEGIN');
      const saved = await this.saveCandidateLocked(db, runId, candidate);
      await db.query('COMMIT');
      return saved;
    } catch (error) {
      await db.query('ROLLBACK');
      if (error.code === '23505') return false;
      throw error;
    } finally {
      db.release();
    }
  }

  async saveCandidateLocked(db, runId, candidate) {
    const result = await db.query(`
      SELECT id, status, source_url, codex_source, draft_id, batch_id
      FROM search_horoshop_photo_runs WHERE id = $1 FOR UPDATE
    `, [runId]);
    const run = result.rows[0];
    let saved = false;
    if (run?.status === 'queued' && (!run.codex_source?.sourceUrl || run.codex_source.sourceUrl === candidate.sourceUrl)) {
      await db.query(`
        UPDATE search_horoshop_photo_runs SET codex_source = $2::jsonb, source_url = COALESCE($3, source_url) WHERE id = $1
      `, [runId, JSON.stringify(candidate), candidate.sourceUrl]);
      saved = true;
    }
    if (run?.status === 'failed' && candidate.sourceUrl && candidate.sourceUrl !== normalizePhotoMcpSource(run.source_url)) {
      const active = await db.query(`
        SELECT id FROM search_horoshop_photo_runs WHERE draft_id = $1 AND status IN ('queued', 'running')
      `, [run.draft_id]);
      if (!active.rows.length) {
        await db.query(`
          UPDATE search_horoshop_photo_runs
          SET codex_source = $2::jsonb, source_url = $3, status = 'queued', progress = '{}'::jsonb,
              started_at = NULL, completed_at = NULL, error_message = '', error_details = '[]'::jsonb
          WHERE id = $1
        `, [runId, JSON.stringify(candidate), candidate.sourceUrl]);
        await db.query(`
          UPDATE search_horoshop_photo_drafts SET parse_status = 'queued', error_message = '', error_details = '[]'::jsonb
          WHERE id = $1
        `, [run.draft_id]);
        await this.photos.refreshBatch(run.batch_id, db);
        saved = true;
      }
    }
    return saved;
  }
}

export const horoshopPhotoMcpService = new HoroshopPhotoMcpService();
