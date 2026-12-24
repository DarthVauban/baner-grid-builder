import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import sharp from 'sharp';

const media = await mkdtemp(path.join(tmpdir(), 'mt-seller-test-'));
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: 'pg-mem://seller-photos', CATALOG_MEDIA_DIR: media,
  JWT_SECRET: randomUUID(), COOKIE_SECURE: 'false', ADMIN_NAME: 'Test Owner',
  ADMIN_EMAIL: 'photos@example.test', ADMIN_PASSWORD: 'TestOwner-123456'
});
const { default: app } = await import('../src/app.js');
const { pool } = await import('../src/db/pool.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { ensureBootstrapAdmin } = await import('../src/modules/users/user.service.js');
const admin = request.agent(app);
const visitor = request(app);
const endpoint = '/api/seller-photos';
const shared = '/api/public/seller-photos';
const input = {
  store: 'Львів · ТРЦ Forum', items: [
    { name: 'AirPods Max', sku: 'MX432' }, { sku: 'AC-2048' }, { name: 'Чохол MagSafe' },
    { name: 'AirPods Max' }, { name: '../bad\\..:file' }
  ]
};
const bytes = await sharp({ create: { width: 80, height: 48, channels: 3, background: 'red' } }).png().toBuffer();
const tokenHeader = 'X-Selection-Token';
function upload(token, item, uploadId = randomUUID(), file = bytes) {
  return visitor.post(shared + '/items/' + item + '/photos/' + uploadId)
    .set(tokenHeader, token).type('image/png').send(file);
}

before(async () => {
  await runMigrations();
  await ensureBootstrapAdmin();
  await admin.post('/api/auth/login').send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }).expect(200);
});

after(async () => {
  await pool.end();
  await rm(media, { recursive: true, force: true });
});

test('independent lists require a grant, valid items and an unguessable public link', async () => {
  await visitor.post(endpoint).send(input).expect(401);
  const member = request.agent(app);
  const credentials = { email: 'seller-owner@test.local', password: 'MemberPassword123!' };
  const signUp = await member.post('/api/auth/register').send({ name: 'Test Member', ...credentials }).expect(202);
  const verified = await member.post('/api/auth/register/verify').send({
    email: credentials.email, code: signUp.body.data.devCode
  }).expect(201);
  await member.post('/api/auth/login').send(credentials).expect(200);
  await member.get(endpoint).expect(403);
  await pool.query("INSERT INTO user_tool_access (user_id,tool_id) VALUES ($1,'seller_photos')", [verified.body.data.id]);
  await admin.post(endpoint).send({ items: [{ name: '  ' }] }).expect(422);
  await admin.post(endpoint).send({ items: [] }).expect(422);
  const { body: { data } } = await admin.post(endpoint).send(input).expect(201);
  assert.equal(data.sharePath.split('#')[0], '/seller-photos?id=' + data.id);
  assert.match(data.sharePath.split('#')[1], /^[\w-]{43}$/u);
  await member.get(endpoint + '/' + data.id).expect(404);
  await member.put(endpoint + '/' + data.id + '/sharing').send({ active: false }).expect(404);
  await visitor.get(shared).expect(404);
  const token = data.sharePath.split('#')[1];
  const { body: { data: list } } = await visitor.get(shared).set(tokenHeader, token).expect(200);
  assert.equal(list.store, input.store);
  assert.equal(list.sharePath, undefined);
  assert.equal(list.items[1].sku, 'AC-2048');
  const other = (await member.post(endpoint).send({ items: [{ sku: 'separate' }] }).expect(201)).body.data;
  await upload(token, other.items[0].id).expect(404);
  await upload(token, list.items[0].id, randomUUID(), Buffer.from('not an image')).expect(415);

  const uploadId = randomUUID();
  const first = (await upload(token, list.items[0].id, uploadId).expect(201)).body.data;
  assert.deepEqual((await upload(token, list.items[0].id, uploadId).expect(201)).body.data, first);
  for (const item of list.items) await upload(token, item.id).expect(201);
  const dir = path.join(media, '.seller-photos', data.id);
  const folders = await readdir(dir);
  for (const name of ['AirPods Max', 'AC-2048', 'Чохол MagSafe', 'AirPods Max (2)']) assert.ok(folders.includes(name));
  assert.equal(folders.length, 5);
  assert.equal((await readdir(path.join(dir, 'AirPods Max'))).length, 2);
  const filePath = '/photos/' + first.id;
  const result = await visitor.get(shared + filePath).set(tokenHeader, token).expect(200);
  assert.equal((await sharp(result.body).metadata()).format, 'webp');
  await visitor.get(shared + filePath).set(tokenHeader, other.sharePath.split('#')[1]).expect(404);
  await visitor.get('/media/catalog/.seller-photos/' + data.id + '/AirPods%20Max/' + first.id + '.webp').expect(404);
  await member.get(endpoint + filePath).expect(404);
  await member.get(endpoint + filePath + '?format=png').expect(404);
  await visitor.get(shared + filePath + '?format=png').set(tokenHeader, token).expect(422);
  await admin.get(endpoint + filePath + '?format=invalid').expect(422);
  const png = await admin.get(endpoint + filePath + '?format=png').expect('Content-Type', /image\/png/).expect(200);
  assert.equal((await sharp(png.body).metadata()).format, 'png');
  assert.deepEqual(await sharp(png.body).raw().toBuffer(), await sharp(result.body).raw().toBuffer());
  assert.equal((await readdir(path.join(dir, 'AirPods Max'))).length, 2);
  const summary = (await admin.get(endpoint).expect(200)).body.data[0];
  assert.deepEqual([summary.itemCount, summary.covered, summary.photoCount], [5, 5, 6]);
  assert.equal((await admin.get(endpoint + '/' + data.id).expect(200)).body.data.items[0].photos.length, 2);
  const sharing = endpoint + '/' + data.id + '/sharing';
  await admin.put(sharing).send({ active: false }).expect(200);
  await visitor.get(shared + filePath).set(tokenHeader, token).expect(404);
  await upload(token, list.items[0].id).expect(404);
  await admin.get(endpoint + filePath).expect(200);
  const renewed = (await admin.put(sharing).send({ active: true }).expect(200)).body.data;
  assert.notEqual(renewed.sharePath, data.sharePath);
  await visitor.get(shared).set(tokenHeader, token).expect(404);

  const newToken = renewed.sharePath.split('#')[1];
  await visitor.delete(endpoint + '/' + data.id).expect(401);
  await member.delete(endpoint + '/' + data.id).expect(404);
  await visitor.get(shared).set(tokenHeader, newToken).expect(200);
  await admin.delete(endpoint + '/' + data.id).expect(204);
  await admin.delete(endpoint + '/' + data.id).expect(404);
  await visitor.get(renewed.sharePath.split('#')[0]).expect(404).expect(/404/);
  await visitor.get(shared).set(tokenHeader, newToken).expect(404);
  await upload(newToken, list.items[0].id).expect(404);
  await admin.get(endpoint + filePath).expect(404);
  await admin.get(endpoint + filePath + '?format=png').expect(404);
  await assert.rejects(readdir(dir), { code: 'ENOENT' });
  assert.equal((await admin.get(endpoint).expect(200)).body.data.length, 0);
  await member.get(endpoint + '/' + other.id).expect(200);
});
