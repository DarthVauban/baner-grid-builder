import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'pg-mem://horoshop-product-fields-tests';
process.env.JWT_SECRET = 'product-fields-test-secret-01234567890123456789';
process.env.COOKIE_SECURE = 'false';
process.env.ADMIN_NAME = 'Product Fields Admin';
process.env.ADMIN_EMAIL = 'product-fields-admin@test.local';
process.env.ADMIN_PASSWORD = 'AdminPassword123!';

const { default: app } = await import('../src/app.js');
const { pool } = await import('../src/db/pool.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { ensureBootstrapAdmin } = await import('../src/modules/users/user.service.js');
const { encryptHoroshopCredentials } = await import('../src/modules/search/horoshop/credential-cipher.js');
const { horoshopProductFieldsService: service } = await import('../src/modules/search/horoshop/product-fields.service.js');
const { defaultDescriptionBlockSettings } = await import('../src/modules/search/horoshop/description-block.domain.js');

const admin = request.agent(app);
const base = '/api/search/horoshop/product-fields';
const emptyFilters = { search: '', stickerIds: [], condition: null };
const newCondition = 'Новий';
const usedCondition = 'б/в';
const hitSticker = { id: '1', title: 'Хіт' };
const saleSticker = { id: '11', title: 'Акція' };
const originalHtml = '\n<div class="product-copy" style="color: #fc0">\n  <p>Характеристики &amp; комплект</p>\n</div>';
const secondaryHtml = '<p>Другое описание</p>';
let phoneId;
let headsetId;
let cableId;
let remote;
let imports;
let exportCalls;

before(async () => {
  await runMigrations();
  await ensureBootstrapAdmin();
  await admin.post('/api/auth/login').send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }).expect(200);
});
after(() => pool.end());

beforeEach(async () => {
  await pool.query('DELETE FROM search_horoshop_connections');
  const connection = randomUUID();
  const generation = randomUUID();
  const syncId = randomUUID();
  phoneId = randomUUID();
  headsetId = randomUUID();
  cableId = randomUUID();
  imports = [];
  exportCalls = 0;

  const phone = { article: 'PHONE', title: { uk: 'Розумний телефон' }, condition: newCondition,
    description: { ua: originalHtml, ru: secondaryHtml }, modifications: [
    { article: 'PHONE-BLACK', title: { uk: 'Чорний' }, condition: newCondition, price: 1000 },
    { article: 'PHONE-WHITE', title: { uk: 'Білий' }, condition: newCondition, price: 1200 }
  ] };
  const headset = { article: 'HEADSET', title: { uk: 'Бездротові навушники' }, condition: usedCondition,
    description: { ua: originalHtml } };
  const cable = { article: 'CABLE', title: { uk: 'Кабель USB' }, condition: '' };
  remote = [phone, headset, cable];

  await pool.query(`INSERT INTO search_horoshop_connections
    (id, generation, store_domain, encrypted_credentials, status, last_sync_at)
    VALUES ($1, $2, 'shop.example.com', $3, 'connected', NOW())`,
  [connection, generation, encryptHoroshopCredentials({ login: 'fixture', password: 'fixture' })]);
  for (const sticker of [hitSticker, saleSticker]) {
    await pool.query(`INSERT INTO search_horoshop_stickers
      (connection_id, generation, external_id, title, enabled, last_seen_sync_id) VALUES ($1, $2, $3, $4, TRUE, $5)`,
    [connection, generation, sticker.id, sticker.title, syncId]);
  }
  for (const [id, product, stickers] of [[phoneId, phone, [hitSticker]], [headsetId, headset, [saleSticker]], [cableId, cable, []]]) {
    await pool.query(`INSERT INTO search_horoshop_products
      (id, connection_id, generation, external_id, sku, titles, stickers, condition_label, source_data, last_seen_sync_id)
      VALUES ($1, $2, $3, $4, $4, $5::jsonb, $6::jsonb, $7, $8::jsonb, $9)`,
    [id, connection, generation, product.article, JSON.stringify(product.title), JSON.stringify(stickers),
      product.condition || null, JSON.stringify(product), syncId]);
    for (const offer of product.modifications || []) {
      await pool.query(`INSERT INTO search_horoshop_modifications
        (connection_id, generation, product_id, external_id, sku, titles, condition_label, source_data, last_seen_sync_id)
        VALUES ($1, $2, $3, $4, $4, $5::jsonb, $6, $7::jsonb, $8)`,
      [connection, generation, id, offer.article, JSON.stringify(offer.title), offer.condition, JSON.stringify(offer), syncId]);
    }
  }

  service.clientFactory = () => ({
    authenticate: async () => 'fixture-token',
    exportCatalog: async (_token, _offset, _limit, articles) => {
      exportCalls += 1;
      const products = articles ? remote.filter((product) => articles.includes(product.article)) : remote;
      return { products: structuredClone(products), nextOffset: null };
    },
    importCatalog: async (_token, payload) => {
      imports.push(...structuredClone(payload));
      for (const update of payload) {
        if (Object.hasOwn(update, 'description')) {
          const product = remote.find(({ article }) => article === update.article);
          assert.ok(product, `Unexpected product ${update.article}`);
          product.description = { ...product.description, ...update.description };
          continue;
        }
        const offer = remote.flatMap((product) => product.modifications || [product]).find(({ article }) => article === update.article);
        assert.ok(offer, `Unexpected article ${update.article}`);
        offer.condition = update.condition;
      }
      return {};
    }
  });
});

async function preview(productIds, condition = usedCondition) {
  return (await admin.post(`${base}/operations/preview`).send({ productIds, condition }).expect(201)).body.data;
}

async function apply(operation) {
  await admin.post(`${base}/operations/${operation.id}/apply`).expect(202);
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const { body: { data } } = await admin.get(`${base}/operations/${operation.id}`).expect(200);
    if (!['queued', 'running'].includes(data.status) && !service.running) return data;
    await delay(10);
  }
  assert.fail('Product condition operation did not complete');
}

test('resolves and selects product groups like feeds while combining parent stickers and condition', async () => {
  const entries = ['PHONE-WHITE', 'PHONE-BLACK', 'бездротові навушники', 'UNKNOWN'];
  const feeds = await admin.post('/api/search/horoshop/feeds/resolve').send({ entries }).expect(200);
  const resolved = (await admin.post(`${base}/resolve`).send({ entries }).expect(200)).body.data;
  assert.deepEqual(resolved, feeds.body.data);
  assert.deepEqual(resolved.matched.map(({ productId }) => productId), [phoneId, headsetId]);
  assert.deepEqual(resolved.unmatched, ['UNKNOWN']);

  const query = new URLSearchParams({ search: 'phone-wh', condition: newCondition });
  query.append('stickerId', hitSticker.id);
  query.append('stickerId', saleSticker.id);
  const catalog = (await admin.get(`${base}/catalog?${query}`).expect(200)).body.data;
  assert.equal(catalog.total, 1);
  assert.equal(catalog.items[0].id, phoneId);
  assert.deepEqual(catalog.items[0].stickers, [hitSticker]);
  assert.deepEqual(catalog.items[0].modifications.map(({ sku }) => sku), ['PHONE-BLACK', 'PHONE-WHITE']);
  assert.ok(catalog.conditionOptions.includes(usedCondition));

  const filters = { ...emptyFilters, stickerIds: [hitSticker.id, saleSticker.id] };
  const selected = (await admin.post(`${base}/select`).send({ filters }).expect(200)).body.data;
  assert.deepEqual(new Set(selected.productIds), new Set([headsetId, phoneId]));
  const ids = resolved.matched.map(({ productId }) => productId);
  const scoped = (await admin.post(`${base}/catalog/selection`).send({ productIds: ids,
    filters: { ...filters, condition: usedCondition } }).expect(200)).body.data;
  assert.deepEqual(scoped.matchingProductIds, [headsetId]);
  const emptyCondition = (await admin.get(`${base}/catalog?condition=`).expect(200)).body.data;
  assert.deepEqual(emptyCondition.items.map(({ id }) => id), [cableId]);
});

test('preview and confirmed changes cover all articles in a selected product group', async () => {
  const { body: { data: resolved } } = await admin.post(`${base}/resolve`).send({ entries: ['PHONE-WHITE'] }).expect(200);
  const plan = await preview(resolved.matched.map(({ productId }) => productId));
  assert.equal(plan.status, 'draft');
  assert.equal(exportCalls, 0);
  assert.equal(imports.length, 0);
  assert.deepEqual(plan.items.map(({ productId, articles }) => [productId, articles]), [[phoneId, ['PHONE-BLACK', 'PHONE-WHITE']]]);
  assert.deepEqual(plan.items[0].before.map(({ condition }) => condition), [newCondition, newCondition]);

  const result = await apply(plan);
  assert.equal(result.status, 'completed', `${result.errorMessage} ${result.items[0].message}`.trim());
  assert.equal(result.counts.succeeded, 1);
  assert.ok(exportCalls >= 2, 'remote export verifies the requested result');
  assert.deepEqual(imports, [
    { article: 'PHONE-BLACK', condition: usedCondition }, { article: 'PHONE-WHITE', condition: usedCondition }
  ]);

  const history = (await admin.get(`${base}/operations`).expect(200)).body.data;
  assert.ok(history.some(({ id, status, confirmed }) => id === plan.id && status === 'completed' && confirmed === 1));
  const query = new URLSearchParams({ condition: usedCondition });
  const catalog = (await admin.get(`${base}/catalog?${query}`).expect(200)).body.data;
  assert.deepEqual(new Set(catalog.items.map(({ id }) => id)), new Set([phoneId, headsetId]));
});

test('a condition changed in Horoshop after preview stops the entire group write', async () => {
  const plan = await preview([phoneId]);
  remote[0].modifications[1].condition = 'Відновлений';

  const result = await apply(plan);
  assert.equal(result.status, 'conflict');
  assert.equal(result.counts.conflict, 1);
  assert.equal(imports.length, 0);
});

test('a missing upstream condition blocks the operation across selected groups', async () => {
  const plan = await preview([phoneId, cableId]);
  delete remote[0].modifications[1].condition;

  const result = await apply(plan);
  assert.equal(result.status, 'failed');
  assert.match(result.errorMessage, /Хорошоп не надав поточний стан/u);
  const statusByProduct = new Map(result.items.map((item) => [item.productId, item]));
  assert.equal(statusByProduct.get(phoneId).status, 'failed');
  assert.match(statusByProduct.get(phoneId).message, /не повернув поточний стан/u);
  assert.equal(statusByProduct.get(cableId).status, 'cancelled');
  assert.equal(imports.length, 0);
});

test('product condition operations require an allowed value and tool permission', async () => {
  for (const condition of ['', null, 'Некоректний стан']) {
    await admin.post(`${base}/operations/preview`).send({ productIds: [phoneId], condition }).expect(422);
  }
  await request(app).get(`${base}/catalog`).expect(401);
  const editorId = randomUUID();
  const email = 'product-fields-editor@test.local';
  await pool.query(`INSERT INTO users (id, name, email, password_hash, role, status)
    SELECT $1, 'Product Fields Editor', $2, password_hash, 'editor', 'approved' FROM users WHERE email = $3`,
  [editorId, email, process.env.ADMIN_EMAIL]);
  const editor = request.agent(app);
  await editor.post('/api/auth/login').send({ email, password: process.env.ADMIN_PASSWORD }).expect(200);
  await editor.get(`${base}/catalog`).expect(403);
  await editor.get(`${base}/description-block`).expect(403);
  await editor.post(`${base}/operations/preview`).send({ productIds: [phoneId], condition: usedCondition }).expect(403);
  await pool.query("INSERT INTO user_tool_access (user_id, tool_id) VALUES ($1, 'horoshop_product_fields')", [editorId]);
  await editor.get(`${base}/catalog`).expect(200);
  assert.equal(imports.length, 0);
});

test('confirmed condition changes add and remove the styled block without modifying the original HTML', async () => {
  const path = `${base}/description-block`;
  const initial = (await admin.get(path).expect(200)).body.data;
  assert.equal(initial.enabled, false);
  const settings = { ...initial, enabled: true, text: 'Стан <Б/В> & комплект', backgroundColor: '#ffcc00', paddingY: 8 };
  await admin.put(path).send({ ...settings, backgroundColor: 'red; display:none' }).expect(422);
  assert.deepEqual((await admin.put(path).send(settings).expect(200)).body.data, settings);

  const applied = await apply(await preview([phoneId]));
  assert.equal(applied.status, 'completed', applied.items[0].descriptionBlockMessage);
  assert.equal(applied.items[0].descriptionBlockStatus, 'updated');
  assert.deepEqual(imports.slice(0, 2), [
    { article: 'PHONE-BLACK', condition: usedCondition }, { article: 'PHONE-WHITE', condition: usedCondition }
  ]);
  const html = remote[0].description.ua;
  assert.match(html, /^<p class="mt-workspace-product-condition-note" style="[^"]*background-color:#ffcc00[^"]*">Стан &lt;Б\/В&gt; &amp; комплект<\/p>/u);
  assert.equal(html.slice(html.indexOf('</p>') + 4), originalHtml);
  assert.deepEqual(imports.slice(2), [{ article: 'PHONE', description: { ua: html } }]);
  assert.equal(remote[0].description.ru, secondaryHtml);

  const removed = await apply(await preview([phoneId], newCondition));
  assert.equal(removed.items[0].descriptionBlockStatus, 'updated');
  assert.deepEqual(remote[0].description, { ua: originalHtml, ru: secondaryHtml });
});

test('description-only reconciliation keeps the approved style and the latest product description', async () => {
  const path = `${base}/description-block`;
  await admin.post(`${path}/preview`).send({ productIds: [headsetId] }).expect(409);
  const first = { ...defaultDescriptionBlockSettings, enabled: true, text: 'Вживаний товар', fontSize: 17 };
  const changed = { ...first, text: 'Стан товару: вживаний (Б/В)', fontSize: 15 };
  await admin.put(path).send(first).expect(200);
  const draft = (await admin.post(`${path}/preview`).send({ productIds: [headsetId] }).expect(201)).body.data;
  assert.equal(draft.mode, 'description_block');
  assert.deepEqual(draft.descriptionBlockSettings, first);
  assert.deepEqual(draft.items[0].before, draft.items[0].target);
  await admin.put(path).send(changed).expect(200);
  const editorHtml = `${originalHtml}<p>Новий абзац редактора</p>`;
  remote[1].description.ua = editorHtml;
  const applied = await apply(draft);
  assert.equal(applied.status, 'completed', applied.items[0].descriptionBlockMessage);
  assert.match(remote[1].description.ua, /font-size:17px">Вживаний товар<\/p>/u);
  assert.ok(remote[1].description.ua.endsWith(editorHtml));

  const updatedDraft = (await admin.post(`${path}/preview`).send({ productIds: [headsetId] }).expect(201)).body.data;
  assert.equal((await apply(updatedDraft)).items[0].descriptionBlockStatus, 'updated');
  assert.match(remote[1].description.ua, /font-size:15px">Стан товару: вживаний \(Б\/В\)<\/p>/u);
  assert.equal(remote[1].description.ua.match(/mt-workspace-product-condition-note/gu)?.length, 1);
  assert.ok(remote[1].description.ua.endsWith(editorHtml));
  assert.ok(imports.every((item) => !Object.hasOwn(item, 'condition')));
  assert.equal(remote[1].condition, usedCondition);
});

test('unavailable product HTML is reported separately after a confirmed condition change', async () => {
  await admin.put(`${base}/description-block`).send({ ...defaultDescriptionBlockSettings, enabled: true }).expect(200);
  delete remote[0].description;
  const result = await apply(await preview([phoneId]));
  assert.equal(result.status, 'partial');
  assert.equal(result.items[0].status, 'succeeded');
  assert.equal(result.items[0].descriptionBlockStatus, 'failed');
  assert.ok(imports.every((item) => !Object.hasOwn(item, 'description')));
});
