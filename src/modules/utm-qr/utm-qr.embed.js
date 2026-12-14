import { utmQrParameter } from './utm-qr.service.js';

export const utmQrEmbedPath = '/api/public/utm-qr/embed.js';

export function utmQrEmbedScript() {
  return `(() => {
  'use strict';
  const script = document.currentScript;
  const id = new URLSearchParams(location.search).get(${JSON.stringify(utmQrParameter)});
  if (!script?.src || !id || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu.test(id)) return;
  if (window.__mtUtmQrTracked || performance.getEntriesByType('navigation')[0]?.type === 'reload') return;
  window.__mtUtmQrTracked = true;
  const endpoint = new URL('/api/public/utm-qr/visits/' + id, script.src);
  const track = () => {
    void fetch(endpoint, {
      method: 'POST',
      credentials: 'omit',
      keepalive: true,
      referrerPolicy: 'no-referrer'
    }).catch(() => {});
  };
  if (document.prerendering) document.addEventListener('prerenderingchange', track, { once: true });
  else track();
})();`;
}
