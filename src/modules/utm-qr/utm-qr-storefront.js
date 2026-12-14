import { createHmac, randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { HoroshopClient } from '../search/horoshop/horoshop.client.js';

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

export async function isQrTrackingRouteReady(origin) {
  if (!origin.startsWith('https://') || isQrWorkspaceUrl(origin)) return false;
  if (lastProbe?.origin === origin && lastProbe.expiresAt > Date.now()) return lastProbe.result;

  const entry = { origin, expiresAt: Infinity, result: probeQrRoute(origin) };
  lastProbe = entry;
  const ready = await entry.result;
  entry.expiresAt = Date.now() + (ready ? 60_000 : 15_000);
  return ready;
}
