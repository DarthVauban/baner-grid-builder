import assert from 'node:assert/strict';
import express from 'express';
import { pool } from '../../../src/db/pool.js';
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
  let originalConnection;
  let fixtureId;
  HoroshopClient.prototype.headStorePath = function (path, headers) {
    if (this.storeDomain !== fixtureDomain || path !== '/q/_mt-qr-check') return originalHead.call(this, path, headers);
    return storefrontRequest(path, { method: 'HEAD', headers });
  };

  wrapper.post('/__e2e/utm-qr/connect', async (_req, res) => {
    const { rows } = await pool.query('SELECT id, store_domain, status FROM search_horoshop_connections WHERE singleton = TRUE');
    originalConnection = rows[0];
    if (originalConnection) {
      await pool.query("UPDATE search_horoshop_connections SET store_domain = $1, status = 'connected' WHERE id = $2",
        [fixtureDomain, originalConnection.id]);
    } else {
      const created = await pool.query(
        'INSERT INTO search_horoshop_connections (store_domain, encrypted_credentials) VALUES ($1, $2) RETURNING id',
        [fixtureDomain, 'qr-fixture']
      );
      fixtureId = created.rows[0].id;
    }
    res.sendStatus(204);
  });
  wrapper.post('/__e2e/utm-qr/restore', async (_req, res) => {
    if (originalConnection) {
      await pool.query('UPDATE search_horoshop_connections SET store_domain = $1, status = $2 WHERE id = $3',
        [originalConnection.store_domain, originalConnection.status, originalConnection.id]);
    } else if (fixtureId) {
      await pool.query('DELETE FROM search_horoshop_connections WHERE id = $1', [fixtureId]);
    }
    originalConnection = undefined;
    fixtureId = undefined;
    res.sendStatus(204);
  });
  wrapper.use(async (req, res, next) => {
    if (req.hostname !== fixtureDomain) return next();
    const response = await storefrontRequest(req.originalUrl, { method: req.method, headers: req.headers });
    res.set(Object.fromEntries(response.headers)).status(response.status).end();
  });
  wrapper.use(app);
  return { app: wrapper, restore: () => { HoroshopClient.prototype.headStorePath = originalHead; } };
}
