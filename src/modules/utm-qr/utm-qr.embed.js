import { utmQrParameter } from './utm-qr.service.js';

export const utmQrEmbedPath = '/api/public/utm-qr/embed.js';

export function utmQrEmbedScript() {
  return `(() => {
  'use strict';
  const script = document.currentScript;
  const id = new URLSearchParams(location.search).get(${JSON.stringify(utmQrParameter)});
  if (!script?.src || !id || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu.test(id)) return;
  if (window.top !== window || window.__mtUtmQrTracked || performance.getEntriesByType('navigation')[0]?.type === 'reload') return;
  window.__mtUtmQrTracked = true;
  const endpoint = new URL('/api/public/utm-qr/visits/' + id, script.src);
  const getVisitor = () => {
    const key = 'mt-utm-qr-visitor';
    try {
      const now = Date.now();
      const stored = JSON.parse(localStorage.getItem(key));
      const visitor = stored?.expiresAt > now ? stored.id : crypto.randomUUID();
      localStorage.setItem(key, JSON.stringify({ id: visitor, expiresAt: now + 60_000 }));
      return visitor;
    } catch {
      return null;
    }
  };
  const track = () => {
    if (document.prerendering || document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', track);
    document.removeEventListener('prerenderingchange', track);
    const visitor = getVisitor();
    if (visitor) endpoint.searchParams.set('visitor', visitor);
    void fetch(endpoint, {
      method: 'POST',
      credentials: 'omit',
      keepalive: true,
      referrerPolicy: 'no-referrer'
    }).catch(() => {});
  };
  document.addEventListener('visibilitychange', track);
  document.addEventListener('prerenderingchange', track);
  track();
})();`;
}
