import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'pg-mem://banner-builder-tests';
process.env.JWT_SECRET = '0123456789abcdef0123456789abcdef';
process.env.COOKIE_SECURE = 'false';
process.env.APP_BUILD_SHA = 'test-build-sha';
delete process.env.STOREFRONT_ORIGIN;
delete process.env.TRADE_IN_ORIGIN;
process.env.ADMIN_NAME = 'Test Admin';
process.env.ADMIN_EMAIL = 'admin@test.local';
process.env.ADMIN_PASSWORD = 'AdminPassword123!';

const { default: app } = await import('../src/app.js');
const { pool, query } = await import('../src/db/pool.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { ensureBootstrapAdmin } = await import('../src/modules/users/user.service.js');

before(async () => {
  await runMigrations();
  await ensureBootstrapAdmin();
});

after(async () => {
  await pool.end();
});

test('standalone storefront hostname exposes public APIs but blocks workspace routes', async () => {
  await query(
    'UPDATE used_smartphone_storefront_settings SET public_origin = $1 WHERE id = TRUE',
    ['https://used.example.test']
  );
  await request(app)
    .get('/api/storefront/settings')
    .set('Host', 'used.example.test')
    .expect(200);
  await request(app)
    .get('/api/auth/me')
    .set('Host', 'used.example.test')
    .expect(404);
  await request(app)
    .get('/login')
    .set('Host', 'used.example.test')
    .expect(404);
  await request(app)
    .get('/api/auth/me')
    .expect(401);
});

test('workspace catalog sync status is authenticated and exposes only display fields', async () => {
  await request(app).get('/api/search/horoshop/sync-status').expect(401);
  const member = request.agent(app);
  const registration = await registerAndVerify({
    firstName: 'Catalog', lastName: 'Viewer', email: 'catalog-viewer@test.local',
    password: 'ViewerPassword123!'
  });
  assert.equal(registration.body.data.status, 'approved');
  await member.post('/api/auth/login').send({ email: 'catalog-viewer@test.local', password: 'ViewerPassword123!' }).expect(200);
  const response = await member.get('/api/search/horoshop/sync-status').expect(200);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.deepEqual(Object.keys(response.body.data).sort(), [
    'canSync', 'configured', 'counts', 'latestRun', 'nextScheduledSyncAt', 'serverNow', 'status'
  ]);
  assert.equal(response.body.data.configured, false);
  assert.deepEqual(response.body.data.counts, { stickers: 0, products: 0, modifications: 0 });
  assert.equal(response.body.data.canSync, false);
  assert.equal(response.body.data.nextScheduledSyncAt, null);
  assert.equal(Date.parse(response.body.data.serverNow) > 0, true);
  await member.get('/api/search/horoshop/catalog').expect(403);
  await member.post('/api/search/horoshop/sync').expect(403);
  const admin = request.agent(app);
  await admin.post('/api/auth/login').send({ email: 'admin@test.local', password: 'AdminPassword123!' }).expect(200);
  const adminStatus = await admin.get('/api/search/horoshop/sync-status').expect(200);
  assert.equal(adminStatus.body.data.canSync, true);
  await admin.post('/api/search/horoshop/sync').expect(409);

  const connectionId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const runId = crypto.randomUUID();
  const productId = crypto.randomUUID();
  try {
    await query(`INSERT INTO search_horoshop_connections (id, generation, store_domain, encrypted_credentials, status)
      VALUES ($1, $2, 'header.example.test', 'fixture-only', 'syncing')`, [connectionId, generation]);
    await query(`INSERT INTO search_horoshop_sync_runs
      (id, connection_id, generation, mode, stickers_received, products_received, modifications_received, pages_received)
      VALUES ($1, $2, $3, 'manual', 15, 431, 500, 9)`, [runId, connectionId, generation]);
    await query(`INSERT INTO search_horoshop_stickers
      (connection_id, generation, external_id, title, last_seen_sync_id, active)
      VALUES ($1, $2, 'S1', 'Active sticker', $3, TRUE), ($1, $2, 'S2', 'Archived sticker', $3, FALSE)`,
    [connectionId, generation, runId]);
    await query(`INSERT INTO search_horoshop_products
      (id, connection_id, generation, external_id, sku, last_seen_sync_id, active)
      VALUES ($1, $2, $3, 'ACTIVE', 'ACTIVE', $4, TRUE), ($5, $2, $3, 'ARCHIVED', 'ARCHIVED', $4, FALSE)`,
    [productId, connectionId, generation, runId, crypto.randomUUID()]);
    await query(`INSERT INTO search_horoshop_modifications
      (connection_id, generation, product_id, external_id, sku, last_seen_sync_id, active)
      VALUES ($1, $2, $3, 'M1', 'M1', $4, TRUE), ($1, $2, $3, 'M2', 'M2', $4, TRUE),
             ($1, $2, $3, 'M3', 'M3', $4, FALSE)`, [connectionId, generation, productId, runId]);
    const running = await member.get('/api/search/horoshop/sync-status').expect(200);
    assert.deepEqual(running.body.data.counts, { stickers: 1, products: 1, modifications: 2 });
    assert.deepEqual(running.body.data.latestRun, {
      status: 'running', progressPercentage: null, exportItemsReceived: 0, exportItemsTotal: null,
      stickersReceived: 15, productsReceived: 431, modificationsReceived: 500
    });
    assert.deepEqual(Object.keys(running.body.data).sort(), Object.keys(response.body.data).sort());
    await query("UPDATE search_horoshop_connections SET status = 'connected', last_sync_at = NOW() WHERE id = $1", [connectionId]);
    await query("UPDATE search_horoshop_sync_runs SET status = 'succeeded', completed_at = NOW() WHERE id = $1", [runId]);
    const idle = await member.get('/api/search/horoshop/sync-status').expect(200);
    assert.deepEqual(idle.body.data.counts, { stickers: 1, products: 1, modifications: 2 });
    assert.ok(idle.body.data.nextScheduledSyncAt);
  } finally {
    await query('DELETE FROM search_horoshop_connections WHERE id = $1', [connectionId]);
  }
});

async function registerAndVerify(input) {
  const registration = await request(app)
    .post('/api/auth/register')
    .send(input)
    .expect(202);
  assert.match(registration.body.data.devCode, /^\d{6}$/);
  const verified = await request(app)
    .post('/api/auth/register/verify')
    .send({ email: input.email, code: registration.body.data.devCode })
    .expect(201);
  return verified;
}

const base32Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(secret) {
  const normalized = secret.replace(/\s+/g, '').replace(/=+$/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes = [];

  for (const char of normalized) {
    const index = base32Alphabet.indexOf(char);
    assert.notEqual(index, -1);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

function currentTotpCode(secret) {
  const counter = Math.floor(Date.now() / 1000 / 30);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuffer.writeUInt32BE(counter >>> 0, 4);
  const digest = crypto.createHmac('sha1', base32Decode(secret)).update(counterBuffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24)
    | ((digest[offset + 1] & 0xff) << 16)
    | ((digest[offset + 2] & 0xff) << 8)
    | (digest[offset + 3] & 0xff);

  return String(binary % 1_000_000).padStart(6, '0');
}

test('health endpoint exposes the exact running build revision', async () => {
  await request(app)
    .get('/api/health')
    .expect(200)
    .expect('X-MT-Build-Sha', 'test-build-sha')
    .expect((response) => {
      assert.deepEqual(response.body.data, { status: 'ok', buildSha: 'test-build-sha' });
      assert.match(response.headers['content-security-policy'], /style-src 'self' 'unsafe-inline'/);
      assert.match(response.headers['content-security-policy'], /script-src 'self'/);
    });
});

test('portal Trade-in preview is protected and uses the canonical storefront route', async () => {
  await request(app)
    .get('/trade-in/preview/storefront')
    .expect(401);

  const admin = request.agent(app);
  await admin
    .post('/api/auth/login')
    .send({ email: 'admin@test.local', password: 'AdminPassword123!' })
    .expect(200);

  await admin
    .get('/trade-in/preview')
    .expect(308)
    .expect('Location', '/trade-in/preview/storefront');

  const preview = await admin.get('/trade-in/preview/storefront');
  assert.ok([200, 503].includes(preview.status));
  assert.equal(preview.headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal(preview.headers['cache-control'], 'no-store');
});

test('Trade-in redirect retires the public form independently of draft, publication and preview', async () => {
  const endpoint = '/api/trade-in/redirect';
  const target = 'https://shop.example.com/exchange/?source=legacy#calculator';
  const originalHost = 'tradein.mobiletrend.com.ua';
  const admin = request.agent(app);
  await request(app).put(endpoint).send({ redirectUrl: target }).expect(401);
  await admin.post('/api/auth/login').send({ email: 'admin@test.local', password: 'AdminPassword123!' }).expect(200);
  const initial = (await admin.get('/api/trade-in/settings').expect(200)).body.data;
  assert.equal(initial.redirectUrl, '');
  assert.equal(initial.publicOrigin, '');
  assert.equal(initial.redirectOrigin, 'https://' + originalHost);
  for (const redirectUrl of ['javascript:alert(1)', '//shop.example.com', '/exchange', 'https://login:pass@shop.example.com',
    'https://TRADEIN.mobiletrend.com.ua./', 'http://127.0.0.1/trade-in.html', 'https://shop.example.com/\r\nx:hello']) {
    await admin.put(endpoint).send({ redirectUrl }).expect(422);
  }
  const enabled = (await admin.put(endpoint).send({ redirectUrl: target }).expect(200)).body.data;
  assert.equal(enabled.redirectUrl, target);
  assert.deepEqual(enabled.draftConfig, initial.draftConfig);
  assert.equal(enabled.publishedConfig, null);
  await request(app).get('/?next=https://other.example.org').set('Host', originalHost)
    .expect(302).expect('Location', target).expect('Cache-Control', 'no-store');
  await request(app).head('/trade-in').set('X-Forwarded-Host', originalHost).expect(302).expect('Location', target);
  await request(app).get('/trade-in.html').expect(302).expect('Location', target);
  await request(app).get('/trade-in/editor').set('Host', originalHost).expect(404);
  await request(app).get('/trade-in/preview/storefront').expect(401);
  await admin.get('/api/trade-in/preview-settings').expect(200);
  const payload = { publicOrigin: 'https://legacy.example.com', config: initial.draftConfig };
  await admin.put('/api/trade-in/settings').send({ ...payload, publicOrigin: 'https://shop.example.com' }).expect(422);
  await admin.put('/api/trade-in/settings').send(payload).expect(200);
  await admin.post('/api/trade-in/publish').send(payload).expect(200);
  await request(app).get('/trade-in').set('Host', 'legacy.example.com').expect(302).expect('Location', target);
  await admin.put(endpoint).send({ redirectUrl: 'https://legacy.example.com/path' }).expect(422);
  const changed = 'https://shop.example.com/new-trade-in/';
  await admin.put(endpoint).send({ redirectUrl: changed }).expect(200);
  await request(app).get('/').set('Host', 'legacy.example.com').expect(302).expect('Location', changed);
  await request(app).get('/api/public/trade-in/settings').expect(410).expect('Cache-Control', 'no-store');
  const stale = await request(app).post('/api/public/trade-in/applications').send({ values: {} }).expect(410);
  assert.equal(stale.body.error.code, 'TRADE_IN_REDIRECT');
  assert.deepEqual(stale.body.error.details, { redirectUrl: changed });
  const disabled = (await admin.put(endpoint).send({ redirectUrl: '' }).expect(200)).body.data;
  assert.equal(disabled.redirectUrl, '');
  assert.equal(disabled.status, 'published');
  await request(app).get('/trade-in').set('Host', 'legacy.example.com').expect(308).expect('Location', '/');
  await request(app).get('/api/public/trade-in/settings').expect(200);
});

test('approval flow and shared banner storage work through REST API', async () => {
  const registration = await registerAndVerify({
    firstName: 'Test', lastName: 'User', email: 'user@test.local',
    password: 'UserPassword123!', avatarDataUrl: 'data:image/png;base64,AA=='
  });

  assert.equal(registration.body.data.status, 'approved');
  assert.equal(registration.body.data.role, 'content_manager');
  assert.equal(registration.body.data.firstName, 'Test');
  assert.equal(registration.body.data.lastName, 'User');
  assert.equal(registration.body.data.twoFactorEnabled, false);
  assert.ok(registration.headers['set-cookie']?.some((cookie) => cookie.startsWith('mt_session=')));
  assert.match(registration.body.data.avatarUrl, /^\/api\/users\/.+\/avatar\?v=/);

  await request(app)
    .post('/api/auth/login')
    .send({ email: 'user@test.local', password: 'UserPassword123!' })
    .expect(200);

  const admin = request.agent(app);
  const adminLogin = await admin
    .post('/api/auth/login')
    .send({ email: 'admin@test.local', password: 'AdminPassword123!' })
    .expect(200);
  assert.equal(adminLogin.body.data.role, 'admin');
  await admin.get(registration.body.data.avatarUrl).expect(200).expect('Content-Type', /image\/png/);

  const systemMetrics = await admin
    .get('/api/admin/system/metrics')
    .expect(200)
    .expect('Cache-Control', 'no-store');
  assert.match(systemMetrics.body.data.sampledAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(['operational', 'degraded', 'critical'].includes(systemMetrics.body.data.status));
  assert.ok(Array.isArray(systemMetrics.body.data.issues));
  assert.equal(systemMetrics.body.data.runtime.buildSha, 'test-build-sha');
  assert.equal(typeof systemMetrics.body.data.cpu.usagePercent, 'number');
  assert.equal(typeof systemMetrics.body.data.memory.totalBytes, 'number');
  assert.equal(typeof systemMetrics.body.data.storage.writable, 'boolean');
  assert.equal(systemMetrics.body.data.database.status, 'operational');
  assert.deepEqual(
    systemMetrics.body.data.services.map((service) => service.id),
    ['api', 'database', 'storage', 'photo-parser', 'backups']
  );

  const initialPermissions = await admin.get('/api/admin/permissions').expect(200);
  assert.equal(initialPermissions.body.data.some((item) => item.resource === 'product_tables'), false);

  const directory = await admin.get('/api/admin/directory?page=1&pageSize=10').expect(200);
  assert.equal(directory.body.data.page, 1);
  assert.equal(directory.body.data.pageSize, 10);
  assert.ok(directory.body.data.summary.total >= 2);
  assert.ok(directory.body.data.items.some((candidate) => candidate.email === 'admin@test.local'));

  const initialIntegrations = await admin.get('/api/admin/integrations').expect(200);
  assert.equal(initialIntegrations.body.data.mailtrap.configured, false);
  await admin
    .put('/api/admin/integrations/mailtrap')
    .send({
      senderEmail: 'hello@mt-panel.sbs',
      senderName: 'MT Panel',
      token: 'mailtrap_test_token_1234567890'
    })
    .expect(200)
    .expect((response) => {
      assert.equal(response.body.data.configured, true);
      assert.equal(response.body.data.senderEmail, 'hello@mt-panel.sbs');
      assert.equal(response.body.data.domain, 'mt-panel.sbs');
      assert.equal(Object.hasOwn(response.body.data, 'token'), false);
    });
  const storedIntegration = await pool.query(
    'SELECT public_config, secret_ciphertext FROM integration_settings WHERE key = $1',
    ['mailtrap']
  );
  assert.equal(storedIntegration.rows[0].public_config.senderEmail, 'hello@mt-panel.sbs');
  assert.notEqual(storedIntegration.rows[0].secret_ciphertext, 'mailtrap_test_token_1234567890');
  const configuredIntegrations = await admin.get('/api/admin/integrations').expect(200);
  assert.equal(configuredIntegrations.body.data.mailtrap.token, 'mailtrap_test_token_1234567890');
  assert.equal(configuredIntegrations.headers['cache-control'], 'no-store');
  await admin.delete(`/api/admin/users/${adminLogin.body.data.id}`).expect(400)
    .expect((response) => assert.equal(response.body.error.code, 'SELF_DELETE'));
  const disposable = await registerAndVerify({
    name: 'Disposable User',
    email: 'delete-me@test.local',
    password: 'DeletePassword123!'
  });
  await admin.delete(`/api/admin/users/${disposable.body.data.id}`).expect(204);
  await request(app)
    .post('/api/auth/login')
    .send({ email: 'delete-me@test.local', password: 'DeletePassword123!' })
    .expect(401);

  const users = await admin.get('/api/admin/users?status=approved').expect(200);
  const pendingUser = users.body.data.find((user) => user.email === 'user@test.local');
  assert.ok(pendingUser);

  await admin
    .patch(`/api/admin/users/${pendingUser.id}/status`)
    .send({ status: 'rejected' })
    .expect(200)
    .expect((response) => assert.equal(response.body.data.status, 'rejected'));
  await request(app)
    .post('/api/auth/login')
    .send({ email: 'user@test.local', password: 'UserPassword123!' })
    .expect(403)
    .expect((response) => assert.equal(response.body.error.code, 'ACCOUNT_REJECTED'));
  await admin
    .patch(`/api/admin/users/${pendingUser.id}/status`)
    .send({ status: 'approved' })
    .expect(200)
    .expect((response) => assert.equal(response.body.data.status, 'approved'));

  await admin
    .patch(`/api/admin/users/${pendingUser.id}/role`)
    .send({ role: 'editor' })
    .expect(200)
    .expect((response) => assert.equal(response.body.data.role, 'editor'));
  await admin
    .patch(`/api/admin/users/${pendingUser.id}/role`)
    .send({ role: 'content_manager' })
    .expect(200);
  await admin
    .put(`/api/admin/users/${pendingUser.id}/tool-access`)
    .send({ tools: ['banner_grid', 'blog_publications', 'product_selection'] })
    .expect(200);

  const user = request.agent(app);
  await user
    .post('/api/auth/login')
    .send({ email: 'user@test.local', password: 'UserPassword123!' })
    .expect(200);
  await user.get('/api/admin/system/metrics').expect(403);

  const profile = await user.put('/api/users/profile').send({
    firstName: 'Test', lastName: 'User', email: 'user@test.local',
    department: 'Marketing', position: 'Editor', avatarDataUrl: 'data:image/webp;base64,AA=='
  }).expect(200);
  assert.equal(profile.body.data.department, 'Marketing');
  assert.equal(profile.body.data.position, 'Editor');
  assert.match(profile.body.data.avatarUrl, /^\/api\/users\/.+\/avatar\?v=/);
  await user.get(profile.body.data.avatarUrl).expect(200).expect('Content-Type', /image\/webp/);
  await user.put('/api/users/profile/password').send({
    currentPassword: 'WrongPassword123!', newPassword: 'UpdatedPassword123!'
  }).expect(422).expect((response) => assert.equal(response.body.error.code, 'INVALID_CURRENT_PASSWORD'));
  await user.put('/api/users/profile/password').send({
    currentPassword: 'UserPassword123!', newPassword: 'UpdatedPassword123!'
  }).expect(204);
  await request(app).post('/api/auth/login')
    .send({ email: 'user@test.local', password: 'UserPassword123!' }).expect(401);
  await request(app).post('/api/auth/login')
    .send({ email: 'user@test.local', password: 'UpdatedPassword123!' }).expect(200);

  const bannerData = {
    title: 'Sale -20%',
    endDate: '2026-12-31',
    endTime: '20:00',
    imageUrl: 'https://example.com/banner.jpg',
    targetUrl: 'https://example.com/sale',
    disableWhenExpired: true
  };

  const createdBanner = await user
    .post('/api/banners')
    .send({ name: 'Sale banner', banner: bannerData })
    .expect(201);
  assert.equal(createdBanner.body.data.banner.title, 'Sale -20%');

  await request(app).get('/api/banners/link-templates').expect(401);
  const createdTemplate = await user.post('/api/banners/link-templates')
    .send({ name: 'Mobile Trend', baseUrl: 'https://mobiletrend.com.ua/' }).expect(201);
  assert.equal(createdTemplate.body.data.baseUrl, 'https://mobiletrend.com.ua');
  const templateId = createdTemplate.body.data.id;
  await user.post('/api/banners/link-templates')
    .send({ name: 'mobile trend', baseUrl: 'https://other.example.com' }).expect(409);
  await user.post('/api/banners/link-templates')
    .send({ name: 'Unsafe', baseUrl: 'javascript:alert(1)' }).expect(422);
  assert.deepEqual((await user.get('/api/banners/link-templates').expect(200)).body.data.map((item) => item.name), ['Mobile Trend']);

  const createdGrid = await user
    .post('/api/grids')
    .send({ name: 'Main grid', shareDescription: 'Campaign', banners: [bannerData] })
    .expect(201);
  assert.equal(createdGrid.body.data.banners.length, 1);

  const gridId = createdGrid.body.data.id;
  const publicEmbed = await request(app)
    .get(`/api/public/banner-grids/${gridId}/embed.js`)
    .set('Origin', 'https://shop.example.com')
    .expect(200)
    .expect('Content-Type', /application\/javascript/)
    .expect('Access-Control-Allow-Origin', '*');
  assert.match(publicEmbed.text, new RegExp(gridId));
  assert.match(publicEmbed.text, /https:\/\/example\.com\/banner\.jpg/);
  assert.match(publicEmbed.text, /data-mt-grid-id/);
  assert.doesNotMatch(publicEmbed.text, /Campaign/);

  await user
    .put(`/api/grids/${gridId}`)
    .send({ name: 'Updated grid', shareDescription: 'Updated', banners: [bannerData] })
    .expect(200)
    .expect((response) => assert.equal(response.body.data.name, 'Updated grid'));

  const grids = await user.get('/api/grids?search=Updated').expect(200);
  assert.equal(grids.body.data.length, 1);
  assert.equal(grids.body.data[0].isOwner, true);
  assert.equal(grids.body.data[0].owner.name, 'Test User');

  const secondRegistration = await registerAndVerify({ name: 'Second User', email: 'second@test.local', password: 'SecondPassword123!' });
  assert.equal(secondRegistration.body.data.status, 'approved');

  const approvedUsers = await admin.get('/api/admin/users?status=approved').expect(200);
  const secondPendingUser = approvedUsers.body.data.find((candidate) => candidate.email === 'second@test.local');
  assert.ok(secondPendingUser);

  const secondUser = request.agent(app);
  await secondUser
    .post('/api/auth/login')
    .send({ email: 'second@test.local', password: 'SecondPassword123!' })
    .expect(200);

  const defaultToolAccess = await secondUser.get('/api/users/tool-access').expect(200);
  assert.deepEqual(defaultToolAccess.body.data, []);
  const initialCatalog = await secondUser.get('/api/users/tool-catalog').expect(200);
  assert.equal(initialCatalog.body.data.tools.find(({ toolId }) => toolId === 'utm_generator').accessible, false);

  await admin.put(`/api/admin/users/${secondPendingUser.id}/tool-access`).send({ tools: [] }).expect(200);
  await secondUser.get('/api/grids').expect(403)
    .expect((response) => assert.equal(response.body.error.code, 'TOOL_ACCESS_DENIED'));
  await secondUser.get('/api/banners/link-templates').expect(403);
  await admin.put(`/api/admin/users/${secondPendingUser.id}/tool-access`).send({
    tools: ['banner_grid', 'blog_publications', 'product_selection'],
    canManageToolAccess: true
  }).expect(200);
  await secondUser.get('/api/admin/directory?page=1&pageSize=10').expect(200);
  await secondUser.get('/api/admin/integrations').expect(403);
  await secondUser.put(`/api/admin/users/${pendingUser.id}/tool-access`).send({
    tools: ['banner_grid', 'blog_publications', 'product_selection'],
    requiresTwoFactorTools: ['banner_grid']
  }).expect(403).expect((response) => assert.equal(response.body.error.code, 'PRIMARY_ADMIN_REQUIRED'));
  await secondUser.patch(`/api/admin/users/${pendingUser.id}/role`).send({ role: 'editor' }).expect(403);
  await admin.put(`/api/admin/users/${secondPendingUser.id}/tool-access`).send({
    tools: ['banner_grid', 'blog_publications', 'product_selection', 'utm_generator'],
    canManageToolAccess: false
  }).expect(200);
  const grantedCatalog = await secondUser.get('/api/users/tool-catalog').expect(200);
  assert.equal(grantedCatalog.body.data.tools.find(({ toolId }) => toolId === 'utm_generator').accessible, true);

  const initialTwoFactorStatus = await secondUser.get('/api/users/profile/2fa').expect(200);
  assert.equal(initialTwoFactorStatus.body.data.enabled, false);
  const twoFactorSetup = await secondUser.post('/api/users/profile/2fa/setup').expect(200);
  assert.match(twoFactorSetup.body.data.qrCodeDataUrl, /^data:image\/png;base64,/);
  assert.equal(twoFactorSetup.body.data.issuer, 'MT Panel');
  const secondUserTotpSecret = twoFactorSetup.body.data.manualKey.replace(/\s+/g, '');
  const twoFactorConfirm = await secondUser
    .post('/api/users/profile/2fa/confirm')
    .send({ code: currentTotpCode(secondUserTotpSecret) })
    .expect(200);
  assert.equal(twoFactorConfirm.body.data.user.twoFactorEnabled, true);
  assert.equal(twoFactorConfirm.body.data.recoveryCodes.length, 10);
  const initialPasskeys = await secondUser.get('/api/users/profile/passkeys').expect(200);
  assert.deepEqual(initialPasskeys.body.data, []);
  const registrationOptions = await secondUser
    .post('/api/users/profile/passkeys/options')
    .send({ code: twoFactorConfirm.body.data.recoveryCodes[0], name: 'Test phone' })
    .expect(200);
  assert.match(registrationOptions.body.data.challengeId, /^[0-9a-f-]{36}$/i);
  assert.equal(registrationOptions.body.data.name, 'Test phone');
  assert.deepEqual(registrationOptions.body.data.options.hints, ['hybrid']);
  assert.equal(registrationOptions.body.data.options.user.name, 'second@test.local');

  const fakeCredentialId = Buffer.from('fake-passkey-credential').toString('base64url');
  await query(
    `INSERT INTO user_passkeys
       (user_id, credential_id, public_key, counter, device_type, backed_up, transports, name)
     VALUES ($1, $2, $3, 0, 'multiDevice', TRUE, $4::JSONB, 'Test phone')`,
    [secondPendingUser.id, fakeCredentialId, Buffer.from('fake-public-key').toString('base64url'), JSON.stringify(['hybrid'])]
  );
  const configuredPasskeys = await secondUser.get('/api/users/profile/passkeys').expect(200);
  assert.equal(configuredPasskeys.body.data.length, 1);
  assert.equal(configuredPasskeys.body.data[0].name, 'Test phone');
  const directoryAfterTwoFactor = await admin.get('/api/admin/directory?search=second@test.local').expect(200);
  assert.equal(directoryAfterTwoFactor.body.data.items[0].twoFactorEnabled, true);

  await secondUser.post('/api/auth/logout').expect(204);
  const secondUserChallenge = await secondUser
    .post('/api/auth/login')
    .send({ email: 'second@test.local', password: 'SecondPassword123!' })
    .expect(202);
  assert.equal(secondUserChallenge.body.data.twoFactorRequired, true);
  assert.equal(secondUserChallenge.body.data.passkeyAvailable, true);
  const passkeyLoginOptions = await secondUser
    .post('/api/auth/login/passkey/options')
    .send({ challengeToken: secondUserChallenge.body.data.challengeToken })
    .expect(200);
  assert.deepEqual(passkeyLoginOptions.body.data.options.hints, ['hybrid']);
  assert.equal(passkeyLoginOptions.body.data.options.allowCredentials[0].id, fakeCredentialId);
  await secondUser
    .post('/api/auth/login/2fa')
    .send({
      challengeToken: secondUserChallenge.body.data.challengeToken,
      code: `${currentTotpCode(secondUserTotpSecret)}1`
    })
    .expect(422);
  await secondUser
    .post('/api/auth/login/2fa')
    .send({
      challengeToken: secondUserChallenge.body.data.challengeToken,
      code: currentTotpCode(secondUserTotpSecret)
    })
    .expect(200)
    .expect((response) => assert.equal(response.body.data.twoFactorEnabled, true));

  const privateGrids = await secondUser.get('/api/grids?search=Updated').expect(200);
  assert.equal(privateGrids.body.data.length, 0);
  const privateBanners = await secondUser.get('/api/banners?search=Sale').expect(200);
  assert.equal(privateBanners.body.data.length, 0);
  assert.deepEqual((await secondUser.get('/api/banners/link-templates').expect(200)).body.data, []);
  await secondUser.put(`/api/banners/link-templates/${templateId}`)
    .send({ name: 'Changed', baseUrl: 'https://other.example.com' }).expect(404);

  await admin
    .patch('/api/admin/permissions')
    .send({ role: 'content_manager', resource: 'banner_grids', canViewAll: true })
    .expect(200);
  await admin
    .patch('/api/admin/permissions')
    .send({ role: 'content_manager', resource: 'saved_banners', canViewAll: true })
    .expect(200);

  const sharedGrids = await secondUser.get('/api/grids?search=Updated').expect(200);
  assert.equal(sharedGrids.body.data.length, 1);
  assert.equal(sharedGrids.body.data[0].isOwner, false);
  assert.equal(sharedGrids.body.data[0].owner.name, 'Test User');

  const sharedBanners = await secondUser.get('/api/banners?search=Sale').expect(200);
  assert.equal(sharedBanners.body.data.length, 1);
  assert.equal(sharedBanners.body.data[0].isOwner, false);
  assert.equal(sharedBanners.body.data[0].owner.name, 'Test User');

  await secondUser.get(`/api/grids/${gridId}`).expect(200);
  await secondUser.get(`/api/banners/${createdBanner.body.data.id}`).expect(200);
  await secondUser
    .put(`/api/grids/${gridId}`)
    .send({ name: 'Forbidden update', shareDescription: '', banners: [bannerData] })
    .expect(404);
  await secondUser.delete(`/api/grids/${gridId}`).expect(404);
  await secondUser.delete(`/api/banners/${createdBanner.body.data.id}`).expect(404);
  await request(app).get('/api/grids').expect(401);
  await user.get('/api/product-tables').expect(404);
  await user.delete(`/api/grids/${gridId}`).expect(204);
  await request(app).get(`/api/public/banner-grids/${gridId}/embed.js`).expect(404);
  await user.delete(`/api/banners/${createdBanner.body.data.id}`).expect(204);
  await user.put(`/api/banners/link-templates/${templateId}`)
    .send({ name: 'Mobile Trend — promotions', baseUrl: 'https://mobiletrend.com.ua/promo/' })
    .expect(200).expect((response) => assert.equal(response.body.data.baseUrl, 'https://mobiletrend.com.ua/promo'));
  await secondUser.delete(`/api/banners/link-templates/${templateId}`).expect(404);
  await user.delete(`/api/banners/link-templates/${templateId}`).expect(204);
  const securityUpdate = await admin.put(`/api/admin/users/${pendingUser.id}/tool-access`).send({
    tools: ['banner_grid', 'blog_publications', 'product_selection'],
    canManageToolAccess: false,
    requiresTwoFactorTools: ['banner_grid']
  }).expect(200);
  assert.deepEqual(securityUpdate.body.data.requiresTwoFactorTools, ['banner_grid']);

  const blockedCatalog = await user.get('/api/users/tool-catalog').expect(200);
  const blockedBannerTool = blockedCatalog.body.data.tools.find((tool) => tool.toolId === 'banner_grid');
  assert.equal(blockedBannerTool.granted, true);
  assert.equal(blockedBannerTool.accessible, false);
  assert.equal(blockedBannerTool.blockedByTwoFactor, true);
  await user.get('/api/grids').expect(403)
    .expect((response) => assert.equal(response.body.error.code, 'TOOL_2FA_REQUIRED'));
  await admin.get('/api/grids').expect(403)
    .expect((response) => assert.equal(response.body.error.code, 'TOOL_2FA_REQUIRED'));
  await secondUser.get('/api/grids').expect(200);
});
