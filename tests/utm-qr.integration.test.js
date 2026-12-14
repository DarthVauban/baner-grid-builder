import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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

test('tracked QR codes use the workspace origin and retain statistics for older records', async () => {
  const input = { requestId: randomUUID(), title: 'Winter promotion', destinationUrl, trackVisits: true };
  await visitor.post(endpoint).send(input).expect(401);
  await member.get(endpoint).expect(403);
  await admin.post(endpoint).send({ ...input, destinationUrl: `${process.env.APP_ORIGIN}/tools` }).expect(422);

  const created = await admin.post(endpoint).send(input).expect(201);
  const qr = created.body.data;
  assert.equal(qr.destinationUrl, destinationUrl);
  assert.equal(qr.trackingEnabled, true);
  assert.equal(qr.totalVisits, 0);
  const trackingUrl = `${process.env.APP_ORIGIN}/q/${qr.id}`;
  assert.equal(qr.trackingUrl, trackingUrl);
  const retry = await admin.post(endpoint).send(input).expect(201);
  assert.equal(retry.body.data.id, qr.id);
  await admin.post(endpoint).send({ ...input, title: 'Different request' }).expect(409);

  const initialDetail = (await admin.get(`${endpoint}/${qr.id}`).expect(200)).body.data;
  assert.equal(initialDetail.trackingUrl, trackingUrl);
  const redirectPath = new URL(trackingUrl).pathname;
  await visitor.head(redirectPath).expect(302).expect('Location', destinationUrl).expect('X-MT-QR-Redirect', '1');
  await visitor.get(redirectPath).set('Sec-Purpose', 'prefetch;prerender').expect(302);
  await visitor.get(redirectPath).set('User-Agent', 'Twitterbot/1.0').expect(302);
  await Promise.all(Array.from({ length: 4 }, () => visitor.get(`${redirectPath}?destination=https://other.example`)
    .expect(302).expect('Location', destinationUrl).expect('Cache-Control', 'no-store').expect('Referrer-Policy', 'no-referrer')));
  await visitor.get('/q/not-a-code').expect(404);
  await visitor.get(`/q/${randomUUID()}`).expect(404);

  await pool.query(
    "INSERT INTO utm_qr_daily_visits (qr_code_id, day, visit_count) VALUES ($1, '2020-01-01', 3)",
    [qr.id]
  );
  const detail = (await admin.get(`${endpoint}/${qr.id}`).expect(200)).body.data;
  assert.equal(detail.daily.length, 30);
  assert.equal(detail.daily.reduce((sum, day) => sum + day.visits, 0), 4);
  assert.match(detail.daily.at(-1).date, /^\d{4}-\d{2}-\d{2}$/u);
  assert.equal(detail.totalVisits, 7);

  // Reissuing a saved storefront QR keeps its ID, redirect destination and visits.
  await pool.query('UPDATE utm_qr_codes SET tracking_origin = $1 WHERE id = $2', [destinationOrigin, qr.id]);
  await pool.query(
    'INSERT INTO search_horoshop_connections (store_domain, encrypted_credentials) VALUES ($1, $2)',
    ['connected-shop.example.test', 'fixture']
  );
  const reissued = (await admin.get(`${endpoint}/${qr.id}`).expect(200)).body.data;
  assert.equal(reissued.trackingUrl, trackingUrl);
  assert.equal(reissued.destinationUrl, destinationUrl);
  assert.equal(reissued.totalVisits, 7);

  const library = (await admin.get(endpoint).query({ search: 'winter' }).expect(200)).body.data;
  assert.deepEqual(library.items.map(({ id, totalVisits }) => ({ id, totalVisits })), [{ id: qr.id, totalVisits: 7 }]);
  assert.equal(library.items[0].trackingUrl, trackingUrl);
  assert.equal(library.hasNext, false);
  await admin.put(`/api/admin/users/${memberId}/tool-access`).send({ tools: ['utm_generator'] }).expect(200);
  await member.get(`${endpoint}/${qr.id}`).expect(404);
  const otherLibrary = (await member.get(endpoint).expect(200)).body.data;
  assert.equal(otherLibrary.items.length, 0);
});

test('direct codes are saved without a redirect and invalid destinations are rejected', async () => {
  const input = { requestId: randomUUID(), title: 'Direct QR', destinationUrl, trackVisits: false };
  const response = await admin.post(endpoint).send(input).expect(201);
  const qr = response.body.data;
  assert.equal(qr.destinationUrl, destinationUrl);
  assert.equal(qr.trackingEnabled, false);
  assert.equal(qr.trackingUrl, null);
  await visitor.get(`/q/${qr.id}`).expect(404);
  const detail = (await admin.get(`${endpoint}/${qr.id}`).expect(200)).body.data;
  assert.equal(detail.trackingUrl, null);
  assert.deepEqual(detail.daily, []);

  await admin.post(endpoint).send({ ...input, requestId: randomUUID(), destinationUrl: 'javascript:alert(1)' }).expect(422);
  await admin.post(endpoint).send({ ...input, requestId: randomUUID(), destinationUrl: 'https://user:pass@shop.example.test/' }).expect(422);
  await admin.post(endpoint).send({ ...input, requestId: randomUUID(), destinationUrl: `https://shop.example.test/${'a'.repeat(7500)}` }).expect(422);
});
