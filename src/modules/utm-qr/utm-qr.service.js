import QRCode from 'qrcode';
import { query } from '../../db/pool.js';
import { AppError } from '../../lib/app-error.js';
import { getQrStorefront, isQrWorkspaceUrl } from './utm-qr-storefront.js';

const dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Kyiv', dateStyle: 'short' });
const pageSize = 20;
const statsDays = 30;

function serialize(row, totalVisits = 0, storefront = null) {
  const trackingEnabled = Boolean(row.tracking_origin);
  // Resolve the storefront per environment even for codes saved before it had a public QR route.
  const trackingUrl = trackingEnabled && storefront?.ready ? new URL(`/q/${row.id}`, storefront.origin).href : null;
  return {
    id: row.id,
    title: row.title,
    destinationUrl: row.destination_url,
    trackingEnabled,
    trackingUrl,
    totalVisits,
    createdAt: row.created_at
  };
}

function validateDirectQr(destinationUrl) {
  try {
    QRCode.create(destinationUrl);
  } catch {
    throw new AppError(422, 'QR_DESTINATION_TOO_LONG', 'Скоротіть посилання або увімкніть відстеження, щоб зберегти QR-код.');
  }
}

export async function createUtmQrCode(ownerId, { requestId, title, destinationUrl, trackVisits }) {
  if (trackVisits && isQrWorkspaceUrl(destinationUrl)) {
    throw new AppError(422, 'QR_WORKSPACE_DESTINATION', 'Для QR-коду з відстеженням вкажіть публічну адресу призначення.');
  }
  const storefront = trackVisits ? await getQrStorefront({ required: true }) : null;
  const trackingOrigin = storefront?.origin ?? null;
  if (!trackVisits) validateDirectQr(destinationUrl);

  const inserted = await query(
    `INSERT INTO utm_qr_codes (owner_id, request_id, title, destination_url, tracking_origin)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (owner_id, request_id) DO NOTHING
     RETURNING *`,
    [ownerId, requestId, title, destinationUrl, trackingOrigin]
  );
  let row = inserted.rows[0];
  if (!row) {
    const existing = await query(
      'SELECT * FROM utm_qr_codes WHERE owner_id = $1 AND request_id = $2',
      [ownerId, requestId]
    );
    row = existing.rows[0];
  }
  if (!row || row.title !== title || row.destination_url !== destinationUrl || Boolean(row.tracking_origin) !== trackVisits) {
    throw new AppError(409, 'QR_SAVE_CONFLICT', 'Цей запит уже використано. Відкрийте форму збереження повторно.');
  }
  return serialize(row, 0, storefront);
}

export async function listUtmQrCodes(ownerId, { search, page }) {
  const result = await query(
    `SELECT * FROM utm_qr_codes
     WHERE owner_id = $1 AND ($2 = '' OR title ILIKE '%' || $2 || '%' OR destination_url ILIKE '%' || $2 || '%')
     ORDER BY created_at DESC, id DESC
     LIMIT $3 OFFSET $4`,
    [ownerId, search, pageSize + 1, (page - 1) * pageSize]
  );
  const rows = result.rows.slice(0, pageSize);
  const trackedIds = rows.filter((row) => row.tracking_origin).map((row) => row.id);
  const totals = new Map();
  let storefront = null;
  if (trackedIds.length) {
    const placeholders = trackedIds.map((_, index) => `$${index + 1}`).join(', ');
    const [counts, resolvedStorefront] = await Promise.all([
      query(
        `SELECT qr_code_id, SUM(visit_count) AS total
         FROM utm_qr_daily_visits WHERE qr_code_id IN (${placeholders})
         GROUP BY qr_code_id`,
        trackedIds
      ),
      getQrStorefront()
    ]);
    storefront = resolvedStorefront;
    for (const row of counts.rows) totals.set(row.qr_code_id, Number(row.total));
  }
  return {
    items: rows.map((row) => serialize(row, totals.get(row.id), storefront)),
    hasNext: result.rows.length > pageSize
  };
}

function recentDays() {
  const today = new Date(`${dateFormat.format(new Date())}T00:00:00Z`);
  return Array.from({ length: statsDays }, (_, index) => {
    const day = new Date(today);
    day.setUTCDate(today.getUTCDate() + index - statsDays + 1);
    return day.toISOString().slice(0, 10);
  });
}

export async function getUtmQrCode(ownerId, id) {
  const result = await query('SELECT * FROM utm_qr_codes WHERE owner_id = $1 AND id = $2', [ownerId, id]);
  const row = result.rows[0];
  if (!row) throw new AppError(404, 'QR_CODE_NOT_FOUND', 'QR-код не знайдено.');
  if (!row.tracking_origin) return { ...serialize(row), trackingStoreOrigin: null, daily: [] };

  const days = recentDays();
  const [visits, storefront] = await Promise.all([
    query(
      `SELECT to_char(day::timestamptz, 'YYYY-MM-DD') AS day, visit_count
       FROM utm_qr_daily_visits WHERE qr_code_id = $1 AND day >= $2::date
       UNION ALL
       SELECT NULL::text AS day, COALESCE(SUM(visit_count), 0) AS visit_count
       FROM utm_qr_daily_visits WHERE qr_code_id = $1`,
      [id, days[0]]
    ),
    getQrStorefront()
  ]);
  const counts = new Map(visits.rows.map(({ day, visit_count: count }) => [day?.slice(0, 10) ?? null, Number(count)]));
  return {
    ...serialize(row, counts.get(null), storefront),
    trackingStoreOrigin: storefront.origin,
    daily: days.map((date) => ({ date, visits: counts.get(date) ?? 0 }))
  };
}

export async function getUtmQrDestination(id) {
  const result = await query(
    'SELECT destination_url FROM utm_qr_codes WHERE id = $1 AND tracking_origin IS NOT NULL',
    [id]
  );
  return result.rows[0]?.destination_url ?? null;
}

export async function recordUtmQrVisit(id) {
  await query(
    `INSERT INTO utm_qr_daily_visits (qr_code_id, day, visit_count)
     VALUES ($1, $2::date, 1)
     ON CONFLICT (qr_code_id, day) DO UPDATE
     SET visit_count = utm_qr_daily_visits.visit_count + 1`,
    [id, dateFormat.format(new Date())]
  );
}
