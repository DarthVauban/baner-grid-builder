import assert from 'node:assert/strict';
import express from 'express';
import { HoroshopClient } from '../../../src/modules/search/horoshop/horoshop.client.js';
import { handleStorefrontQr } from '../../../edge/horoshop-qr.js';

const fixtureDomain = 'qr-storefront.example.test';

export function createQrStorefrontFixtureApplication(app) {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(process.env.DATABASE_URL.startsWith('pg-mem://'));
  const wrapper = express();
  const originalHead = HoroshopClient.prototype.headStorePath;
  function storefrontRequest(path, init) {
    const request = new Request(new URL(path, `https://${fixtureDomain}`), init);
    return handleStorefrontQr(request, { WORKSPACE_ORIGIN: 'https://qr-workspace.example.test' },
      (url, options) => fetch(new URL(url.pathname, process.env.APP_ORIGIN), options));
  }
  HoroshopClient.prototype.headStorePath = function (path, headers) {
    if (this.storeDomain === 'qr-unrouted.example.test') return Promise.resolve(new Response(null, { status: 404 }));
    if (this.storeDomain !== fixtureDomain || path !== '/q/_mt-qr-check') return originalHead.call(this, path, headers);
    return storefrontRequest(path, { method: 'HEAD', headers });
  };

  wrapper.use(async (req, res, next) => {
    if (req.hostname !== fixtureDomain) return next();
    const response = await storefrontRequest(req.originalUrl, { method: req.method, headers: req.headers });
    res.set(Object.fromEntries(response.headers)).status(response.status).end();
  });
  wrapper.use(app);
  return { app: wrapper, restore: () => { HoroshopClient.prototype.headStorePath = originalHead; } };
}
