import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DataType, newDb } from 'pg-mem';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'pg-mem://utm-qr-tests';
process.env.JWT_SECRET = 'utm-qr-test-secret-with-at-least-32-characters';
process.env.COOKIE_SECURE = 'false';
process.env.APP_ORIGIN = 'https://workspace.example.test';
process.env.ADMIN_NAME = 'QR Admin';
process.env.ADMIN_EMAIL = 'qr-admin@test.local';
process.env.ADMIN_PASSWORD = 'QrAdminPassword123!';

const { default: app } = await import('../src/app.js');
const { pool } = await import('../src/db/pool.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { ensureBootstrapAdmin } = await import('../src/modules/users/user.service.js');

const admin = request.agent(app);
const member = request.agent(app);
const visitor = request(app);
const endpoint = '/api/utm-qr';
const destinationOrigin = 'https://shop.example.test';
const destinationUrl = `${destinationOrigin}/products?color=black&utm_source=print#details`;
let memberId;

before(async () => {
  await runMigrations();
  await ensureBootstrapAdmin();
  await admin.post('/api/auth/login').send({
    email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD
  }).expect(200);
  const memberCredentials = { email: 'qr-member@test.local', password: 'QrMemberPassword123!' };
  const registration = await visitor.post('/api/auth/register').send({ name: 'QR Member', ...memberCredentials }).expect(202);
  const verified = await visitor.post('/api/auth/register/verify').send({
    email: memberCredentials.email, code: registration.body.data.devCode
  }).expect(201);
  memberId = verified.body.data.id;
  await member.post('/api/auth/login').send(memberCredentials).expect(200);
});

after(() => pool.end());

test('storefront QR links preserve the destination and count visits only from that storefront', async () => {
  const input = { requestId: randomUUID(), title: 'Winter promotion', destinationUrl, trackVisits: true };
  await visitor.post(endpoint).send(input).expect(401);
  await member.get(endpoint).expect(403);
  await admin.post(endpoint).send({ ...input, destinationUrl: `${process.env.APP_ORIGIN}/tools` }).expect(422);

  const created = await admin.post(endpoint).send({
    ...input, destinationUrl: destinationUrl.replace('#', '&mt_qr=older-code#')
  }).expect(201);
  const qr = created.body.data;
  assert.equal(qr.destinationUrl, destinationUrl);
  assert.equal(qr.trackingEnabled, true);
  assert.equal(qr.totalVisits, 0);
  assert.equal(qr.trackingMode, 'storefront');
  const trackingUrl = destinationUrl.replace('#', `&mt_qr=${qr.id}#`);
  assert.equal(qr.trackingUrl, trackingUrl);
  const retry = await admin.post(endpoint).send(input).expect(201);
  assert.equal(retry.body.data.id, qr.id);
  await admin.post(endpoint).send({ ...input, title: 'Different request' }).expect(409);

  const visitPath = `/api/public/utm-qr/visits/${qr.id}`;
  const browserVisitPath = `${visitPath}?visitor=${randomUUID()}`;
  await visitor.get(`/q/${qr.id}`).expect(404);
  await visitor.post(browserVisitPath).expect(204);
  await visitor.post(browserVisitPath).set('Origin', 'https://other.example').expect(204);
  await visitor.post(browserVisitPath).set('Origin', destinationOrigin).set('Sec-Purpose', 'prefetch;prerender').expect(204);
  await visitor.post(visitPath).set('Origin', destinationOrigin).set('User-Agent', 'Twitterbot/1.0').expect(204);
  await visitor.post(browserVisitPath).set('Origin', 'https://www.shop.example.test').expect(204)
    .expect('Access-Control-Allow-Origin', '*').expect('Cache-Control', 'no-store');
  await Promise.all(Array.from({ length: 4 }, () => visitor.post(browserVisitPath).set('Origin', destinationOrigin).expect(204)));
  await visitor.post(`${visitPath}?visitor=${randomUUID()}`).set('Origin', destinationOrigin).expect(204);
  const detail = (await admin.get(`${endpoint}/${qr.id}`).expect(200)).body.data;
  assert.equal(detail.trackingUrl, trackingUrl);
  assert.equal(detail.totalVisits, 2);
  assert.equal('daily' in detail, false);

  const postWithoutBrowserId = () => visitor.post(visitPath)
    .set('Origin', destinationOrigin).set('User-Agent', 'Legacy embed browser').expect(204);
  await Promise.all([postWithoutBrowserId(), postWithoutBrowserId()]);
  assert.equal((await admin.get(`${endpoint}/${qr.id}`).expect(200)).body.data.totalVisits, 3);

  await pool.query("UPDATE utm_qr_recent_visits SET expires_at = '2000-01-01' WHERE qr_code_id = $1", [qr.id]);
  await visitor.post(browserVisitPath).set('Origin', destinationOrigin).expect(204);

  const library = (await admin.get(endpoint).query({ search: 'winter' }).expect(200)).body.data;
  assert.deepEqual(library.items.map(({ id, totalVisits }) => ({ id, totalVisits })), [{ id: qr.id, totalVisits: 4 }]);
  assert.equal(library.items[0].trackingUrl, trackingUrl);
  assert.equal(library.hasNext, false);
  await admin.put(`/api/admin/users/${memberId}/tool-access`).send({ tools: ['utm_generator'] }).expect(200);
  await member.get(`${endpoint}/${qr.id}`).expect(404);
  const otherLibrary = (await member.get(endpoint).expect(200)).body.data;
  assert.equal(otherLibrary.items.length, 0);
  await member.delete(`${endpoint}/${qr.id}`).expect(404);
  await visitor.delete(`${endpoint}/${qr.id}`).expect(401);
  await admin.delete(`${endpoint}/${qr.id}`).expect(204);
  await visitor.post(visitPath).set('Origin', destinationOrigin).expect(204);
  await admin.get(`${endpoint}/${qr.id}`).expect(404);
  await admin.delete(`${endpoint}/${qr.id}`).expect(404);
  const afterDelete = (await admin.get(endpoint).query({ search: 'winter' }).expect(200)).body.data;
  assert.deepEqual(afterDelete.items, []);
});

test('legacy printed QR links keep redirecting and counting their visits until deleted', async () => {
  const id = randomUUID();
  const redirectPath = `/q/${id}`;
  await pool.query(
    `INSERT INTO utm_qr_codes (id, owner_id, request_id, title, destination_url, tracking_origin, total_visits)
     SELECT $1, id, $2, 'Legacy print', $3, $4, 7 FROM users WHERE email = $5`,
    [id, randomUUID(), destinationUrl, destinationOrigin, process.env.ADMIN_EMAIL]
  );
  await visitor.head(redirectPath).expect(302).expect('Location', destinationUrl).expect('X-MT-QR-Redirect', '1');
  await visitor.get(redirectPath).set('Sec-Purpose', 'prefetch;prerender').expect(302);
  await visitor.get(redirectPath).set('User-Agent', 'Twitterbot/1.0').expect(302);
  await visitor.post(`/api/public/utm-qr/visits/${id}`).set('Origin', destinationOrigin).expect(204);
  await visitor.get(`${redirectPath}?destination=https://other.example`).expect(302).expect('Location', destinationUrl)
    .expect('Cache-Control', 'no-store').expect('Referrer-Policy', 'no-referrer');
  await visitor.get(redirectPath).expect(302).expect('Location', destinationUrl);
  await visitor.get('/q/not-a-code').expect(404);
  const detail = (await admin.get(`${endpoint}/${id}`).expect(200)).body.data;
  assert.equal(detail.trackingUrl, `${process.env.APP_ORIGIN}${redirectPath}`);
  assert.equal(detail.trackingMode, 'redirect');
  assert.equal(detail.totalVisits, 8);
  await admin.delete(`${endpoint}/${id}`).expect(204);
  await visitor.get(redirectPath).expect(404);
});

test('direct codes are saved without a redirect and invalid destinations are rejected', async () => {
  const input = { requestId: randomUUID(), title: 'Direct QR', destinationUrl, trackVisits: false };
  const response = await admin.post(endpoint).send(input).expect(201);
  const qr = response.body.data;
  assert.equal(qr.destinationUrl, destinationUrl);
  assert.equal(qr.trackingEnabled, false);
  assert.equal(qr.trackingUrl, null);
  await visitor.get(`/q/${qr.id}`).expect(404);
  await visitor.post(`/api/public/utm-qr/visits/${qr.id}`).set('Origin', destinationOrigin).expect(204);
  const detail = (await admin.get(`${endpoint}/${qr.id}`).expect(200)).body.data;
  assert.equal(detail.trackingUrl, null);
  assert.equal(detail.totalVisits, 0);
  assert.equal('daily' in detail, false);

  await admin.post(endpoint).send({ ...input, requestId: randomUUID(), destinationUrl: 'javascript:alert(1)' }).expect(422);
  await admin.post(endpoint).send({ ...input, requestId: randomUUID(), destinationUrl: 'https://user:pass@shop.example.test/' }).expect(422);
  await admin.post(endpoint).send({ ...input, requestId: randomUUID(), destinationUrl: `https://shop.example.test/${'a'.repeat(7500)}` }).expect(422);
  await admin.post(endpoint).send({ ...input, requestId: randomUUID(), trackVisits: true, destinationUrl: `https://shop.example.test/${'a'.repeat(7500)}` }).expect(422);
});

test('the migration preserves lifetime totals when removing the daily table', async () => {
  const schema = newDb().public;
  schema.registerFunction({ name: 'gen_random_uuid', returns: DataType.uuid, implementation: randomUUID, impure: true });
  schema.none('CREATE TABLE users (id UUID PRIMARY KEY)');
  schema.none(await readFile(new URL('../src/migrations/124_utm_qr_library.sql', import.meta.url), 'utf8'));
  const trackedId = randomUUID();
  const directId = randomUUID();
  schema.none(`INSERT INTO utm_qr_codes (id, request_id, title, destination_url, tracking_origin) VALUES
    ('${trackedId}', '${randomUUID()}', 'Tracked', '${destinationUrl}', '${destinationOrigin}'),
    ('${directId}', '${randomUUID()}', 'Direct', '${destinationUrl}', NULL)`);
  schema.none(`INSERT INTO utm_qr_daily_visits VALUES ('${trackedId}', '2020-01-01', 3), ('${trackedId}', '2026-12-14', 4)`);
  schema.none(await readFile(new URL('../src/migrations/125_utm_qr_storefront_tracking.sql', import.meta.url), 'utf8'));
  assert.deepEqual(schema.many('SELECT title, total_visits, storefront_tracking FROM utm_qr_codes ORDER BY title'), [
    { title: 'Direct', total_visits: 0, storefront_tracking: false },
    { title: 'Tracked', total_visits: 7, storefront_tracking: false }
  ]);
  assert.throws(() => schema.many('SELECT * FROM utm_qr_daily_visits'), /does not exist/u);
});
