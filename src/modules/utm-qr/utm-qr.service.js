import { randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import { env } from '../../config/env.js';
import { pool, query } from '../../db/pool.js';
import { AppError } from '../../lib/app-error.js';

const workspaceOrigin = new URL(env.APP_ORIGIN || env.mobilePublicOrigin).origin;
const pageSize = 20;
const duplicateVisitWindowMs = 5_000;
export const utmQrParameter = 'mt_qr';

function storefrontOrigin(url) {
  const origin = new URL(url.origin);
  origin.hostname = origin.hostname.replace(/^www\./u, '');
  if (origin.protocol === 'http:' && !origin.port) origin.protocol = 'https:';
  return origin.origin;
}

export function isQrWorkspaceUrl(value) {
  const hostname = (url) => new URL(url).hostname.replace(/^www\./u, '');
  return hostname(value) === hostname(workspaceOrigin);
}

function storefrontTrackingUrl(destinationUrl, id) {
  const url = new URL(destinationUrl);
  url.search += `${url.search ? '&' : '?'}${utmQrParameter}=${id}`;
  return url.href;
}

function serialize(row) {
  const trackingMode = row.storefront_tracking ? 'storefront' : row.tracking_origin ? 'redirect' : null;
  const trackingUrl = row.storefront_tracking
    ? storefrontTrackingUrl(row.destination_url, row.id)
    : row.tracking_origin ? new URL(`/q/${row.id}`, workspaceOrigin).href : null;
  return {
    id: row.id,
    title: row.title,
    destinationUrl: row.destination_url,
    trackingEnabled: Boolean(trackingMode),
    trackingMode,
    trackingUrl,
    totalVisits: Number(row.total_visits),
    createdAt: row.created_at
  };
}

function validateDirectQr(destinationUrl) {
  try {
    QRCode.create(destinationUrl);
  } catch {
    throw new AppError(422, 'QR_DESTINATION_TOO_LONG', 'Скоротіть посилання, щоб зберегти QR-код.');
  }
}

export async function createUtmQrCode(ownerId, { requestId, title, destinationUrl, trackVisits }) {
  if (trackVisits && isQrWorkspaceUrl(destinationUrl)) {
    throw new AppError(422, 'QR_WORKSPACE_DESTINATION', 'Для QR-коду з відстеженням вкажіть публічну адресу призначення.');
  }
  const destination = new URL(destinationUrl);
  if (destination.searchParams.has(utmQrParameter)) destination.searchParams.delete(utmQrParameter);
  const trackingOrigin = trackVisits ? storefrontOrigin(destination) : null;
  const id = randomUUID();
  validateDirectQr(trackVisits ? storefrontTrackingUrl(destination.href, id) : destination.href);

  const inserted = await query(
    `INSERT INTO utm_qr_codes (id, owner_id, request_id, title, destination_url, tracking_origin, storefront_tracking)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (owner_id, request_id) DO NOTHING
     RETURNING *`,
    [id, ownerId, requestId, title, destination.href, trackingOrigin, trackVisits]
  );
  let row = inserted.rows[0];
  if (!row) {
    const existing = await query(
      'SELECT * FROM utm_qr_codes WHERE owner_id = $1 AND request_id = $2',
      [ownerId, requestId]
    );
    row = existing.rows[0];
  }
  if (!row || row.title !== title || row.destination_url !== destination.href || Boolean(row.tracking_origin) !== trackVisits) {
    throw new AppError(409, 'QR_SAVE_CONFLICT', 'Цей запит уже використано. Відкрийте форму збереження повторно.');
  }
  return serialize(row);
}

export async function listUtmQrCodes(ownerId, { search, page }) {
  const result = await query(
    `SELECT * FROM utm_qr_codes
     WHERE owner_id = $1 AND ($2 = '' OR title ILIKE '%' || $2 || '%' OR destination_url ILIKE '%' || $2 || '%')
     ORDER BY created_at DESC, id DESC
     LIMIT $3 OFFSET $4`,
    [ownerId, search, pageSize + 1, (page - 1) * pageSize]
  );
  return {
    items: result.rows.slice(0, pageSize).map(serialize),
    hasNext: result.rows.length > pageSize
  };
}

export async function getUtmQrCode(ownerId, id) {
  const result = await query('SELECT * FROM utm_qr_codes WHERE owner_id = $1 AND id = $2', [ownerId, id]);
  const row = result.rows[0];
  if (!row) throw new AppError(404, 'QR_CODE_NOT_FOUND', 'QR-код не знайдено.');
  return serialize(row);
}

export async function deleteUtmQrCode(ownerId, id) {
  const result = await query('DELETE FROM utm_qr_codes WHERE owner_id = $1 AND id = $2 RETURNING id', [ownerId, id]);
  if (!result.rows.length) throw new AppError(404, 'QR_CODE_NOT_FOUND', 'QR-код не знайдено.');
}

export async function getUtmQrDestination(id) {
  const result = await query(
    'SELECT destination_url FROM utm_qr_codes WHERE id = $1 AND tracking_origin IS NOT NULL AND storefront_tracking = FALSE',
    [id]
  );
  return result.rows[0]?.destination_url ?? null;
}

export async function recordUtmQrVisit(id, visitorKey, origin = null) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const code = await client.query(
      `SELECT id FROM utm_qr_codes
       WHERE id = $1 AND storefront_tracking = $2 AND tracking_origin IS NOT NULL
         AND ($3::text IS NULL OR tracking_origin = $3)
       FOR UPDATE`,
      [id, origin !== null, origin]
    );
    if (code.rows.length) {
      const now = new Date();
      await client.query('DELETE FROM utm_qr_recent_visits WHERE qr_code_id = $1 AND expires_at <= $2', [id, now]);
      const accepted = await client.query(
        `INSERT INTO utm_qr_recent_visits (qr_code_id, visitor_key, expires_at)
         VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING
         RETURNING qr_code_id`,
        [id, visitorKey, new Date(now.getTime() + duplicateVisitWindowMs)]
      );
      if (accepted.rows.length) {
        await client.query('UPDATE utm_qr_codes SET total_visits = total_visits + 1 WHERE id = $1', [id]);
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function recordUtmQrStorefrontVisit(id, visitorKey, originHeader) {
  if (!originHeader) return;
  const origin = URL.parse(originHeader);
  if (!origin || originHeader !== origin.origin || !['http:', 'https:'].includes(origin.protocol)) return;
  await recordUtmQrVisit(id, visitorKey, storefrontOrigin(origin));
}
