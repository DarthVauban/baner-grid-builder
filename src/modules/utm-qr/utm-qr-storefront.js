import { createHmac, randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { query } from '../../db/pool.js';
import { AppError } from '../../lib/app-error.js';
import { HoroshopClient, normalizeHoroshopStoreDomain } from '../search/horoshop/horoshop.client.js';

export const qrRouteCheckPath = '/_mt-qr-check';
export const qrChallengeHeader = 'X-MT-QR-Challenge';
export const qrProofHeader = 'X-MT-QR-Proof';
export const qrRedirectHeader = 'X-MT-QR-Redirect';

const workspaceOrigin = new URL(env.APP_ORIGIN || env.mobilePublicOrigin).origin;
const workspaceHostname = new URL(workspaceOrigin).hostname;
let lastProbe;

export function isQrWorkspaceUrl(value) {
  return new URL(value).hostname === workspaceHostname;
}

export function qrProxyProof(challenge) {
  return createHmac('sha256', env.JWT_SECRET).update(`utm-qr-route-v1:${workspaceOrigin}:${challenge}`).digest('hex');
}

async function connectedStoreOrigin() {
  const { rows } = await query(
    `SELECT store_domain FROM search_horoshop_connections
     WHERE singleton = TRUE AND status IN ('connected', 'syncing', 'error')`
  );
  if (!rows[0]?.store_domain) return null;
  try {
    const origin = normalizeHoroshopStoreDomain(rows[0].store_domain).origin;
    return isQrWorkspaceUrl(origin) ? null : origin;
  } catch {
    return null;
  }
}

async function probeQrRoute(origin) {
  const challenge = randomUUID();
  try {
    const response = await new HoroshopClient(origin).headStorePath(`/q${qrRouteCheckPath}`, {
      [qrChallengeHeader]: challenge,
      'Cache-Control': 'no-cache'
    });
    return response.status === 204 && response.headers.get(qrProofHeader) === qrProxyProof(challenge);
  } catch {
    return false;
  }
}

async function routeIsReady(origin) {
  if (lastProbe?.origin === origin && lastProbe.expiresAt > Date.now()) return lastProbe.result;

  const entry = { origin, expiresAt: Infinity, result: probeQrRoute(origin) };
  lastProbe = entry;
  const ready = await entry.result;
  entry.expiresAt = Date.now() + (ready ? 60_000 : 15_000);
  return ready;
}

export async function getQrStorefront({ required = false } = {}) {
  const origin = await connectedStoreOrigin();
  if (!origin) {
    if (required) throw new AppError(409, 'QR_STORE_NOT_CONNECTED', 'Для QR-кодів із відстеженням підключіть магазин Хорошоп.');
    return { origin: null, ready: false };
  }

  const ready = await routeIsReady(origin);
  if (required && !ready) {
    throw new AppError(409, 'QR_STORE_ROUTE_UNAVAILABLE', `Маршрут /q/… на домені ${new URL(origin).hostname} ще не підключено до цього робочого простору.`);
  }
  if (required && origin !== await connectedStoreOrigin()) {
    throw new AppError(409, 'QR_STORE_CHANGED', 'Підключений магазин змінився. Повторіть збереження.');
  }
  return { origin, ready };
}
