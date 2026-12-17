import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import request from 'supertest';
import sharp from 'sharp';

const mediaDir = await mkdtemp(path.join(tmpdir(), 'mt-trade-in-model-photos-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'pg-mem://trade-in-calculator-tests';
process.env.COOKIE_SECURE = 'false';
process.env.CATALOG_MEDIA_DIR = mediaDir;
process.env.ADMIN_NAME = 'Trade-in widget tester';
process.env.ADMIN_EMAIL = 'trade-in-widget@test.local';
process.env.ADMIN_PASSWORD = 'TradeInFixture234!';

const { default: app } = await import('../src/app.js');
const { pool } = await import('../src/db/pool.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { ensureBootstrapAdmin } = await import('../src/modules/users/user.service.js');
const adminBase = '/api/trade-in-calculators';
const parent = '4b791e3d-3cb0-4bca-8cde-e98b1a278517';
const phone = 'd923e9d4-18cc-4f55-8b4d-8716dd2de550';
const unavailablePhone = 'fe0d5b5d-5854-4128-9633-507d979a10a7';
const other = '39cc8a95-40e7-46ef-b954-5ce33550e744';
const accessory = '6f855fbe-db32-42af-a3c3-637dfccc2134';
const hidden = '9bee07c3-74aa-4390-9a88-306b0b65ece1';
const unpublishedAccessory = 'd4fe27aa-4829-4062-811e-bde27bad39fd';
const charger = '4cda51ae-0459-4753-8f62-97af66d9781a';
const unavailableAccessory = 'fedb9a4e-de56-4f98-9357-6145846fe135';
const accessoryRoot = '486d5fdd-b536-46fe-b80a-3b4b932be015';
const caseCategory = '1b9b12e8-4d8c-400b-9ed4-2be5acaabbb9';
const chargerCategory = 'ab0f17c9-0063-4f81-8d57-4a552f380ae7';
const emptyCategory = 'ce9c49ad-ad5c-409f-98d1-beefb7199e18';
const store = '462e377b-9433-4823-8916-06aa2780432b';

before(async () => {
  await runMigrations();
  await ensureBootstrapAdmin();
  const { rows: [connection] } = await pool.query(`
    INSERT INTO search_horoshop_connections (store_domain, encrypted_credentials)
    VALUES ('example-store.test', 'fixture') RETURNING id, generation`);
  const prefix = [connection.id, connection.generation, '29c4112d-6fcc-4657-9186-c901368676b9'];
  await pool.query(`
    INSERT INTO search_horoshop_categories (connection_id, generation, last_seen_sync_id, external_id, titles)
    VALUES ($1, $2, $3, 'phones', '{"uk":"Смартфони"}')`, prefix);
  await pool.query(`
    INSERT INTO search_horoshop_categories (connection_id, generation, last_seen_sync_id, id, external_id, parent_external_id, titles)
    VALUES ($1, $2, $3, $4, 'accessories', 'catalog', '{"uk":"Аксесуари","ru":"Аксессуары"}'),
           ($1, $2, $3, $5, 'cases', 'accessories', '{"uk":"Чохли","ru":"Чехлы"}'),
           ($1, $2, $3, $6, 'chargers', 'catalog', '{"uk":"Зарядні пристрої"}'),
           ($1, $2, $3, $7, 'empty', 'accessories', '{"uk":"Кабелі зі старого асортименту"}'),
           ($1, $2, $3, gen_random_uuid(), 'catalog', NULL, '{"uk":"Каталог"}')`,
  [...prefix, accessoryRoot, caseCategory, chargerCategory, emptyCategory]);
  await pool.query(`
    INSERT INTO search_horoshop_products (
      connection_id, generation, last_seen_sync_id, id, external_id, sku, titles, category_external_id,
      price, currency, availability, brand, primary_image_url, source_data, visible
    ) VALUES
      ($1, $2, $3, $4, '1', 'APPLE-16', '{"uk":"iPhone 16"}', 'phones', '32999', 'UAH', 'В наявності', 'Apple',
       'https://example-store.test/iphone16.webp', '{"accessories":[{"article":"CASE-16"}]}', TRUE),
      ($1, $2, $3, $5, '2', 'SAMSUNG-A16', '{"uk":"Samsung Galaxy A16 128GB"}', 'phones', '6999', 'UAH', 'В наявності', 'Samsung',
       'https://example-store.test/a16.webp', '{}', TRUE),
      ($1, $2, $3, $6, '3', 'CASE-16', '{"uk":"Чохол для iPhone 16"}', 'cases', '699.50', 'UAH', 'В наявності', '',
       'https://example-store.test/case.webp', '{"alt_parent":[{"id":"accessories"}]}', TRUE),
      ($1, $2, $3, $7, '4', 'HIDDEN-16', '{"uk":"iPhone 16 прихований"}', 'phones', '2000', 'UAH', 'В наявності', '',
       NULL, '{}', FALSE),
      ($1, $2, $3, $8, '5', 'OTHER-CASE', '{"uk":"Чохол із текстовим шляхом"}', NULL, '100', 'UAH', 'В наявності', '',
       NULL, $11::jsonb, TRUE),
      ($1, $2, $3, $9, '6', 'CHARGER-20', '{"uk":"Зарядний пристрій 20 Вт"}', NULL, '850', 'UAH', 'В наявності', '',
       NULL, '{"alt_parent":[{"id":"chargers"},"Зарядні пристрої"]}', TRUE),
      ($1, $2, $3, $10, '7', 'CASE-SOLD', '{"uk":"Кабель розпродано"}', 'empty', '200', 'UAH', 'Немає в наявності', '',
       NULL, '{}', TRUE)`, [...prefix, parent, other, accessory, hidden, unpublishedAccessory, charger, unavailableAccessory,
    JSON.stringify({ parent: 'Аксессуары\\Чехлы' })]);
  await pool.query(`
    INSERT INTO search_horoshop_modifications (
      connection_id, generation, last_seen_sync_id, id, product_id, external_id, sku, titles, price, currency, availability, image_url,
      attributes, source_data
    ) VALUES
      ($1, $2, $3, $4, $5, '1:APPLE-16-128', 'APPLE-16-128', '{"uk":"iPhone 16 128GB"}',
       '25999.90', 'UAH', 'В наявності', 'https://example-store.test/iphone16-blue.webp',
       '{"volume":"128 ГБ"}', '{"color":{"title":{"ua":"Синій"},"hex":"#315a9e"}}'),
      ($1, $2, $3, $6, $5, '1:APPLE-16-256', 'APPLE-16-256', '{"uk":"iPhone 16 Black"}',
       '26999', 'UAH', 'Немає в наявності', 'https://example-store.test/iphone16-black.webp',
       '{"volume":{"ua":"256 ГБ"}}', '{"color":"Black"}')`, [...prefix, phone, parent, unavailablePhone]);
  await pool.query(`
    INSERT INTO store_map_points (id, name, normalized_name, city, normalized_city, address, latitude, longitude, publication_status)
    VALUES ($1, 'Mobile Trend', 'mobile trend', 'Київ', 'київ', 'вул. Прикладна, 5', 50.4, 30.5, 'ACTIVE')`, [store]);
});

after(async () => {
  await pool.end();
  await rm(mediaDir, { recursive: true, force: true });
});

test('calculator saves intake models, color assignments, prices and a photo from the imported catalog', async () => {
  const client = request(app);
  const admin = request.agent(app);
  await admin.post('/api/auth/login').send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }).expect(200);
  const widget = (await admin.post(adminBase).send({ name: 'Налаштування приймання' }).expect(201)).body.data;
  const config = `${adminBase}/${widget.id}/intake`;
  await client.get(config).expect(401);
  const initial = (await admin.get(config).expect(200)).body.data;
  const initialModel = initial.settings.models.find(({ name }) => name === 'iPhone 16');
  assert.equal(initial.settings.showModelListPhotos, true);
  assert.equal(initialModel.rates.find(({ storageGb }) => storageGb === 128).id, 'iphone-16-128');
  assert.deepEqual(initial.settings.colors, []);
  assert.deepEqual(initialModel.colorIds, []);
  const photos = (await admin.get(`${config}/photos`).query({ q: 'APPLE-16-256' }).expect(200)).body.data;
  assert.deepEqual(photos.map(({ id }) => id), [unavailablePhone]);
  const partial = (await admin.get(`${config}/photos`).query({ q: 'iphone black' }).expect(200)).body.data;
  assert.deepEqual(partial.map(({ id }) => id), [unavailablePhone]);
  const color = { id: 'custom-blue', name: 'Темно-синій', hex: '#274073' };
  const rate = { id: 'custom-16-512', storageGb: 512, pricesUah: { defects: 10000, physical: 12000, esim: 11000 } };
  const model = { id: 'custom-iphone-16', name: 'iPhone 16', photoOfferId: photos[0].id, colorIds: [color.id], rates: [rate] };
  const intake = { colors: [color], models: [model] };
  await admin.put(`${adminBase}/${widget.id}`).send({
    revision: widget.revision, intake: { colors: [], models: [model] }
  }).expect(422);
  const active = (await admin.put(`${adminBase}/${widget.id}`).send({ revision: widget.revision, intake, published: true }).expect(200)).body.data;
  const base = `/api/public/trade-in-calculators/${active.publicId}`;
  const catalog = (await client.get(base).expect(200)).body.data;
  assert.equal(catalog.showModelListPhotos, true);
  assert.deepEqual(catalog.models, [{ id: model.id, name: model.name, imageUrl: photos[0].imageUrl, colors: [color] }]);
  assert.deepEqual(catalog.devices.map(({ id, storageGb }) => [id, storageGb]), [[rate.id, 512]]);
  const { products, stores, catalogReady, ...intakeData } = catalog;
  const previewBase = `${adminBase}/${widget.id}/preview`;
  await client.get(`${previewBase}/intake`).expect(401);
  for (const response of [await client.get(`${base}/intake`).expect(200), await admin.get(`${previewBase}/intake`).expect(200)]) {
    assert.deepEqual(response.body.data, intakeData);
  }
  const catalogResponse = await client.get(`${base}/catalog`).set('Accept-Encoding', 'identity').expect(200);
  assert.deepEqual(catalogResponse.body.data, { products, catalogReady });
  assert.equal(catalogResponse.headers['content-encoding'], undefined);
  const compressed = await client.get(`${base}/catalog`).set('Accept-Encoding', 'gzip')
    .expect(200).expect('Content-Encoding', 'gzip').expect('Vary', /Accept-Encoding/iu);
  assert.deepEqual(compressed.body, catalogResponse.body);
  assert.deepEqual((await client.get(`${base}/stores`).expect(200)).body.data, stores);
  assert.deepEqual((await admin.get(config).expect(200)).body.data.settings, { ...intake, showModelListPhotos: true });
  const updateMode = (revision, showModelListPhotos) => admin.put(`${adminBase}/${widget.id}`).send({
    revision, intake: { ...intake, showModelListPhotos }
  });
  await updateMode(active.revision, 'false').expect(422);
  const textList = (await updateMode(active.revision, false).expect(200)).body.data;
  const legacyUpdate = (await updateMode(textList.revision, undefined).expect(200)).body.data;
  assert.equal((await admin.get(config).expect(200)).body.data.settings.showModelListPhotos, false);
  for (const response of [await client.get(base).expect(200), await admin.get(`${adminBase}/${widget.id}/preview`).expect(200)]) {
    assert.equal(response.body.data.showModelListPhotos, false);
    assert.equal(response.body.data.models[0].imageUrl, photos[0].imageUrl);
  }
  await updateMode(legacyUpdate.revision, true).expect(200);
  assert.equal((await client.get(base).expect(200)).body.data.showModelListPhotos, true);
  const device = { rateId: rate.id, condition: 'ideal', sim: 'esim' };
  const requestSelection = (choice) => ({ devices: [choice], items: [{ productId: parent, offerId: phone, quantity: 1 }] });
  for (const choice of [device, { ...device, colorId: 'wrong' }]) {
    const rejected = await client.post(`${base}/quote`).send(requestSelection(choice)).expect(422);
    assert.equal(rejected.body.error.code, 'TRADE_IN_UNKNOWN_COLOR');
  }
  const selection = requestSelection({ ...device, colorId: color.id });
  const quote = (await client.post(`${base}/quote`).send(selection).expect(200)).body.data;
  assert.equal(quote.devices[0].color, color.name);
  assert.equal(quote.deviceTotal, 1100000);
  const application = (await client.post(`${base}/applications`).send({
    ...selection, quoteToken: quote.token, storeId: store, name: 'Олена', phone: '0501112233',
    idempotencyKey: '44a0d520-8a04-47d5-87f9-a64d9d06f215'
  }).expect(201)).body.data;
  const { rows } = await pool.query("SELECT value FROM application_values WHERE application_id = $1 AND field_key_snapshot = 'trade_in_phone_1'", [application.id]);
  assert.match(rows[0].value, /Темно-синій/u);
});

test('calculator allows switching between an uploaded model photo and the Horoshop catalog', async () => {
  const client = request(app);
  const admin = request.agent(app);
  await admin.post('/api/auth/login').send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }).expect(200);
  const widget = (await admin.post(adminBase).send({ name: 'Фото моделей iPhone' }).expect(201)).body.data;
  const editor = `${adminBase}/${widget.id}`;
  const uploadPath = `${editor}/intake/photos`;
  const png = await sharp({ create: { width: 80, height: 120, channels: 3, background: '#fbdd13' } }).png().toBuffer();
  await client.post(uploadPath).set('Content-Type', 'image/png').send(png).expect(401);
  await admin.post(uploadPath).set('Content-Type', 'image/svg+xml').send('<svg/>').expect(415);
  const uploaded = (await admin.post(uploadPath).set('Content-Type', 'image/png').send(png).expect(201)).body.data;
  assert.match(uploaded.imageUrl, /^\/media\/catalog\/library\/.+\.webp$/u);
  const served = await client.get(uploaded.imageUrl).expect(200).expect('Content-Type', /image\/webp/u);
  assert.equal((await sharp(served.body).metadata()).format, 'webp');
  const model = { id: 'photo-iphone', name: 'iPhone 16', photoOfferId: null, photoAssetId: uploaded.id, colorIds: [],
    rates: [{ id: 'photo-rate', storageGb: 128, pricesUah: { physical: 15000, esim: 14000, defects: 9000 } }] };
  const update = (revision, nextModel, published) => admin.put(editor).send({ revision, published, intake: { models: [nextModel], colors: [] } });
  await update(widget.revision, { ...model, photoOfferId: phone }).expect(422);
  await update(widget.revision, { ...model, photoAssetId: hidden }).expect(422);
  const published = (await update(widget.revision, model, true).expect(200)).body.data;
  const publicUrl = `/api/public/trade-in-calculators/${widget.publicId}`;
  const options = (await client.get(publicUrl).expect(200)).body.data;
  assert.equal(options.models[0].imageUrl, uploaded.imageUrl);
  assert.equal(options.devices[0].imageUrl, uploaded.imageUrl);
  assert.equal((await client.get(`${publicUrl}/intake`).expect(200)).body.data.models[0].imageUrl, uploaded.imageUrl);
  assert.equal((await admin.get(`${editor}/preview`).expect(200)).body.data.models[0].imageUrl, uploaded.imageUrl);
  const saved = (await admin.get(`${editor}/intake`).expect(200)).body.data;
  assert.equal(saved.settings.models[0].photoAssetId, uploaded.id);
  assert.equal(saved.images[model.id], uploaded.imageUrl);

  const catalog = (await admin.get(uploadPath).query({ q: 'APPLE-16-256' }).expect(200)).body.data[0];
  await update(published.revision, { ...model, photoAssetId: null, photoOfferId: catalog.id }).expect(200);
  assert.equal((await client.get(publicUrl).expect(200)).body.data.models[0].imageUrl, catalog.imageUrl);
});

test('selected accessory categories drive preview, storefront availability, quotes and applications', async () => {
  const client = request(app);
  const admin = request.agent(app);
  await admin.post('/api/auth/login').send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }).expect(200);
  const widget = (await admin.post(adminBase).send({ name: 'Категорії аксесуарів' }).expect(201)).body.data;
  const editor = `${adminBase}/${widget.id}`;
  const base = `/api/public/trade-in-calculators/${widget.publicId}`;
  const lookup = (path, productId = parent) => `${path}/accessories/${productId}`;
  const selection = (productId) => ({
    devices: [{ rateId: 'iphone-16-128', condition: 'ideal', sim: 'physical' }],
    items: [{ productId: parent, offerId: phone, quantity: 1 }, { productId, offerId: productId, quantity: 1, forProductId: parent }]
  });
  assert.equal(widget.accessoryCategoryIds, null);
  const { accessoryCategories } = (await admin.get(adminBase).expect(200)).body.data;
  assert.deepEqual(accessoryCategories.find(({ id }) => id === caseCategory), {
    id: caseCategory, title: 'Каталог / Аксесуари / Чохли', productCount: 2
  });
  assert.equal(accessoryCategories.find(({ id }) => id === accessoryRoot)?.productCount, 2);
  assert.equal(accessoryCategories.find(({ id }) => id === chargerCategory)?.productCount, 1);
  assert.equal(accessoryCategories.some(({ id }) => id === emptyCategory), false);
  assert.equal(accessoryCategories.some(({ title }) => title === 'Смартфони'), false);
  await admin.put(editor).send({ revision: widget.revision, accessoryCategoryIds: [accessoryRoot, accessoryRoot] }).expect(422);
  await admin.put(editor).send({ revision: widget.revision, accessoryCategoryIds: [store] }).expect(422);

  const configured = (await admin.put(editor).send({ revision: widget.revision, accessoryCategoryIds: [accessoryRoot, emptyCategory], published: true }).expect(200)).body.data;
  assert.deepEqual(configured.accessoryCategoryIds, [accessoryRoot, emptyCategory]);
  const savedOptions = (await admin.get(adminBase).expect(200)).body.data.accessoryCategories;
  assert.equal(savedOptions.find(({ id }) => id === emptyCategory)?.productCount, 0);
  for (const response of [await admin.get(lookup(`${editor}/preview`)).expect(200), await client.get(lookup(base)).expect(200),
    await client.get(lookup(base, other)).expect(200)]) {
    assert.deepEqual(new Set(response.body.data.map(({ id }) => id)), new Set([accessory, unpublishedAccessory]));
  }
  const quoted = (await client.post(`${base}/quote`).send(selection(unpublishedAccessory)).expect(200)).body.data;
  await client.post(`${base}/quote`).send(selection(charger)).expect(409);

  const switched = (await admin.put(editor).send({ revision: configured.revision, accessoryCategoryIds: [chargerCategory] }).expect(200)).body.data;
  assert.deepEqual((await client.get(lookup(base)).expect(200)).body.data.map(({ id }) => id), [charger]);
  await client.post(`${base}/quote`).send(selection(charger)).expect(200);
  const stale = await client.post(`${base}/applications`).send({ ...selection(unpublishedAccessory), quoteToken: quoted.token, storeId: store,
    name: 'Олена', phone: '0501112233', idempotencyKey: '9a21e1b3-674d-4d59-aab6-76af12e5e425' }).expect(409);
  assert.equal(stale.body.error.code, 'TRADE_IN_ITEM_UNAVAILABLE');
  const disabled = (await admin.put(editor).send({ revision: switched.revision, accessoryCategoryIds: [] }).expect(200)).body.data;
  assert.deepEqual(disabled.accessoryCategoryIds, []);
  const renamed = (await admin.put(editor).send({ revision: disabled.revision, name: 'Оновлений калькулятор' }).expect(200)).body.data;
  assert.deepEqual(renamed.accessoryCategoryIds, []);
  assert.deepEqual((await client.get(lookup(base)).expect(200)).body.data, []);
  await admin.put(editor).send({ revision: renamed.revision, accessoryCategoryIds: null }).expect(200);
  assert.deepEqual((await client.get(lookup(base)).expect(200)).body.data.map(({ id }) => id), [accessory]);
});

test('shares published calculator placements and the last configured header address with the common loader', async () => {
  const client = request(app);
  const admin = request.agent(app);
  await admin.post('/api/auth/login').send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }).expect(200);
  const widget = (await admin.post(adminBase).send({ name: 'Trade-in у шапці' }).expect(201)).body.data;
  const editor = `${adminBase}/${widget.id}`;
  const endpoint = '/api/public/trade-in-calculators/storefront-config';
  const update = async (revision, values) => (await admin.put(editor).send({ revision, ...values }).expect(200)).body.data;
  const getConfig = async () => (await client.get(endpoint).expect('Cache-Control', 'no-store').expect(200)).body.data;
  assert.equal(widget.headerLinkUrl, null);
  for (const headerLinkUrl of ['javascript:alert(1)', '//other.example/trade-in', '/\\other.example', 'https://user:pass@other.example/']) {
    await admin.put(editor).send({ revision: widget.revision, headerLinkUrl }).expect(422);
  }
  let saved = await update(widget.revision, { headerLinkUrl: ' /trade-in/ ' });
  assert.equal(saved.headerLinkUrl, '/trade-in/');
  assert.ok(!(await getConfig())?.publicIds.includes(widget.publicId));
  saved = await update(saved.revision, { published: true });
  const config = await getConfig();
  assert.deepEqual(config.storeOrigins, ['https://example-store.test']);
  assert.equal(config.headerLinkUrl, '/trade-in/');
  assert.ok(config.publicIds.includes(widget.publicId));
  assert.deepEqual(config.placements.filter(({ publicId }) => publicId === widget.publicId), [
    { publicId: widget.publicId, pathname: '/trade-in/' }
  ]);
  const renamed = await update(saved.revision, { name: 'Оновлений Trade-in' });
  assert.equal(renamed.headerLinkUrl, '/trade-in/');
  assert.equal((await admin.get(adminBase).expect(200)).body.data.items.find(({ id }) => id === widget.id).headerLinkUrl, '/trade-in/');

  saved = await update(renamed.revision, { headerLinkUrl: 'https://example-store.test/exchange/?from=header' });
  const other = (await admin.post(adminBase).send({ name: 'Інший калькулятор' }).expect(201)).body.data;
  const otherPublished = (await admin.put(`${adminBase}/${other.id}`).send({
    revision: other.revision, headerLinkUrl: '/another-trade-in/', published: true
  }).expect(200)).body.data;
  const multiple = await getConfig();
  assert.equal(multiple.headerLinkUrl, '/another-trade-in/');
  assert.deepEqual(multiple.placements.slice(0, 2), [
    { publicId: other.publicId, pathname: '/another-trade-in/' },
    { publicId: widget.publicId, pathname: '/exchange/' }
  ]);
  saved = await update(saved.revision, { name: 'Зміна без редагування адреси' });
  assert.equal((await getConfig()).headerLinkUrl, '/another-trade-in/');
  await admin.put(`${adminBase}/${other.id}`).send({ revision: otherPublished.revision, published: false }).expect(200);
  const unpublished = await getConfig();
  assert.equal(unpublished.headerLinkUrl, 'https://example-store.test/exchange/?from=header');
  assert.ok(!unpublished.placements.some(({ publicId }) => publicId === other.publicId));
  saved = await update(saved.revision, { headerLinkUrl: 'https://other.example/trade-in/' });
  assert.equal((await getConfig()).headerLinkUrl, 'https://other.example/trade-in/');
  assert.ok(!(await getConfig()).placements.some(({ publicId }) => publicId === widget.publicId));
  saved = await update(saved.revision, { headerLinkUrl: null });
  assert.equal((await getConfig()).headerLinkUrl, null);
  assert.ok((await getConfig()).publicIds.includes(widget.publicId));
  await update(saved.revision, { published: false });
  assert.ok(!(await getConfig())?.publicIds.includes(widget.publicId));
  await client.get(`/api/public/trade-in-calculators/${widget.publicId}/header.js`).expect(204);
});

test('quotes one mixed application with separate exchange credit and payout', async () => {
  const client = request(app);
  const admin = request.agent(app);
  await admin.post('/api/auth/login').send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }).expect(200);
  const widget = (await admin.post(adminBase).send({ name: 'Обмін і викуп' }).expect(201)).body.data;
  await admin.put(`${adminBase}/${widget.id}`).send({ revision: widget.revision, published: true }).expect(200);
  const base = `/api/public/trade-in-calculators/${widget.publicId}`;
  const selection = {
    devices: [
      { rateId: 'iphone-14-pro-128', condition: 'ideal', sim: 'physical', action: 'exchange' },
      { rateId: 'iphone-13-128', condition: 'defects', sim: 'esim', action: 'sale' }
    ],
    items: [
      { productId: parent, offerId: phone, quantity: 1 },
      { productId: accessory, offerId: accessory, quantity: 1, forProductId: parent }
    ]
  };
  await client.post(`${base}/quote`).send({ ...selection, items: [] }).expect(422);
  await client.post(`${base}/quote`).send({
    ...selection, devices: [selection.devices[0], { ...selection.devices[1], action: undefined }]
  }).expect(422);
  await client.post(`${base}/quote`).send({
    ...selection, devices: selection.devices.map((device) => ({ ...device, action: 'sale' }))
  }).expect(422);

  const quote = (await client.post(`${base}/quote`).send(selection).expect(200)).body.data;
  assert.equal(quote.mode, 'mixed');
  assert.deepEqual(quote.devices.map(({ action }) => action), ['exchange', 'sale']);
  assert.equal(quote.deviceTotal, 2750000);
  assert.equal(quote.exchangeTotal, 1800000);
  assert.equal(quote.payout, 950000);
  assert.equal(quote.itemTotal, 2669940);
  assert.equal(quote.due, 869940);
  assert.equal(quote.remaining, 0);

  const input = { ...selection, quoteToken: quote.token, storeId: store, name: 'Олена', phone: '0501112233',
    idempotencyKey: 'ed64a50f-92c1-4ab4-b18b-c41766cd2580' };
  const swapped = selection.devices.map((device) => ({ ...device, action: device.action === 'sale' ? 'exchange' : 'sale' }));
  const stale = await client.post(`${base}/applications`).send({ ...input, devices: swapped }).expect(409);
  assert.equal(stale.body.error.code, 'TRADE_IN_QUOTE_CHANGED');
  const created = (await client.post(`${base}/applications`).send(input).expect(201)).body.data;
  const retry = (await client.post(`${base}/applications`).send(input).expect(200)).body.data;
  assert.equal(retry.number, created.number);
  const application = (await admin.get(`/api/applications/${created.id}`).expect(200)).body.data;
  const values = new Map(application.values.map((field) => [field.key, field]));
  assert.equal(values.get('trade_in_mode').optionLabel, 'Обмін і викуп iPhone');
  assert.equal(values.get('trade_in_phone_action_1').value, 'exchange');
  assert.equal(values.get('trade_in_phone_action_2').value, 'sale');
  assert.match(values.get('trade_in_phone_1').value, /^iPhone 14 Pro ·/u);
  assert.match(values.get('trade_in_phone_2').value, /^iPhone 13 ·/u);
  assert.match(values.get('trade_in_value').value, /18\s000/u);
  assert.match(values.get('trade_in_payout').value, /9\s500/u);
  assert.match(values.get('trade_in_surcharge').value, /8\s699,4/u);
});

test('calculator uses the workbook rates, imported modifications and accessories to create a single workspace application', async () => {
  const client = request(app);
  const admin = request.agent(app);
  await client.get(adminBase).expect(401);
  await client.get('/api/public/trade-in/calculator').expect(404);
  await admin.post('/api/auth/login').send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }).expect(200);
  const widget = (await admin.post(adminBase).send({ name: 'Trade-in на сторінці магазину' }).expect(201)).body.data;
  const base = `/api/public/trade-in-calculators/${widget.publicId}`;
  assert.equal(widget.published, false);
  await client.get(base).expect(404);
  await client.get(`${base}/embed.js`).expect(404);
  await client.get(`${adminBase}/${widget.id}/preview`).expect(401);
  await admin.get(`${adminBase}/${widget.id}/preview`).expect(200);
  const published = (await admin.put(`${adminBase}/${widget.id}`).send({ revision: widget.revision, published: true }).expect(200)).body.data;
  assert.equal(published.active, true);
  await admin.put(`${adminBase}/${widget.id}`).send({ revision: widget.revision, name: 'Застарілий запис' }).expect(409);
  const loader = await client.get(`${base}/embed.js`).expect(200);
  assert.match(loader.headers['content-type'], /javascript/u);
  assert.match(loader.text, /data-mt-trade-in-calculator/u);
  assert.match(loader.text, new RegExp(widget.publicId, 'u'));
  const frame = await client.get(`${base}/frame`);
  assert.ok([200, 503].includes(frame.status));
  assert.match(frame.headers['content-security-policy'], /frame-ancestors 'self' https:\/\/example-store\.test/u);
  assert.equal(frame.headers['x-frame-options'], undefined);
  assert.equal(frame.headers['x-robots-tag'], 'noindex, nofollow');
  const catalog = (await client.get(base).expect(200)).body.data;
  assert.equal(catalog.devices.length, 110);
  assert.deepEqual(catalog.devices.find((item) => item.id === 'iphone-14-pro-max-256')?.prices,
    { physical: 2250000, esim: 1950000, defects: 2000000 });
  assert.equal(catalog.stores[0].id, store);
  assert.deepEqual(new Set(catalog.products.map((item) => item.id)), new Set([parent, other]));
  const offers = catalog.products.find((item) => item.id === parent).offers;
  const offer = offers.find((item) => item.id === phone);
  assert.equal(offer.sku, 'APPLE-16-128');
  assert.equal(offer.id, phone);
  assert.equal(offer.price, 2599990);
  assert.equal(offer.inStock, true);
  assert.equal(offer.storageGb, 128);
  assert.deepEqual(offer.color, { label: 'Синій', hex: '#315a9e' });
  assert.equal(offer.imageUrl, 'https://example-store.test/iphone16-blue.webp');
  assert.equal(catalog.devices.find((item) => item.id === 'iphone-16-128').imageUrl, offer.imageUrl);
  const soldOut = offers.find((item) => item.id === unavailablePhone);
  assert.equal(soldOut.inStock, false);
  assert.equal(soldOut.storageGb, 256);
  assert.deepEqual(soldOut.color, { label: 'Black', hex: null });
  const results = (await client.get(`${base}/accessories/${parent}`).expect(200)).body.data;
  assert.deepEqual(results.map((item) => item.id), [accessory]);

  const selection = {
    devices: [
      { rateId: 'iphone-14-pro-256', condition: 'ideal', sim: 'physical' },
      { rateId: 'iphone-13-256', condition: 'ideal', sim: 'esim' }
    ],
    items: [
      { productId: parent, offerId: phone, quantity: 1 },
      { productId: accessory, offerId: accessory, quantity: 1, forProductId: parent },
      { productId: other, offerId: other, quantity: 1 }
    ]
  };
  const withoutSecond = { ...selection, items: selection.items.slice(0, 2) };
  const first = (await client.post(`${base}/quote`).send(withoutSecond).expect(200)).body.data;
  assert.equal(first.remaining, 680060);
  assert.equal(first.due, 0);
  const quoted = (await client.post(`${base}/quote`).send(selection).expect(200)).body.data;
  assert.equal(quoted.deviceTotal, 3350000);
  assert.equal(quoted.itemTotal, 3369840);
  assert.equal(quoted.due, 19840);
  assert.equal(quoted.remaining, 0);
  await client.post(`${base}/quote`).send({
    ...selection, items: [{ productId: unpublishedAccessory, offerId: unpublishedAccessory, quantity: 1, forProductId: parent }, selection.items[0]]
  }).expect(409);
  const unavailable = { ...selection, items: [{ productId: parent, offerId: unavailablePhone, quantity: 1 }] };
  assert.equal((await client.post(`${base}/quote`).send(unavailable).expect(409)).body.error.code, 'TRADE_IN_ITEM_UNAVAILABLE');
  await client.post(`${base}/quote`).send({ ...selection, devices: [{ ...selection.devices[0], rateId: 'missing' }] }).expect(422);

  const input = {
    ...selection, storeId: store, name: 'Олена', phone: '050 111 22 33',
    quoteToken: quoted.token, idempotencyKey: '8aa398cb-c4f7-46e8-842b-002e9309bc11'
  };
  await client.post(`${base}/applications`).send({ ...input, phone: '123' }).expect(422);
  assert.equal((await client.post(`${base}/applications`).send({ ...input, ...unavailable }).expect(409)).body.error.code,
    'TRADE_IN_ITEM_UNAVAILABLE');
  await pool.query('UPDATE search_horoshop_modifications SET availability = $1 WHERE id = $2', ['Не в наявності', phone]);
  assert.equal((await client.post(`${base}/applications`).send(input).expect(409)).body.error.code, 'TRADE_IN_ITEM_UNAVAILABLE');
  await pool.query('UPDATE search_horoshop_modifications SET availability = $1 WHERE id = $2', ['В наявності', phone]);
  await pool.query('UPDATE search_horoshop_modifications SET price = $1 WHERE id = $2', ['26000', phone]);
  const stale = await client.post(`${base}/applications`).send(input).expect(409);
  assert.equal(stale.body.error.code, 'TRADE_IN_QUOTE_CHANGED');
  const current = (await client.post(`${base}/quote`).send(selection).expect(200)).body.data;
  const created = (await client.post(`${base}/applications`).send({ ...input, quoteToken: current.token }).expect(201)).body.data;
  assert.ok(created.number);
  await pool.query('UPDATE search_horoshop_modifications SET active = FALSE WHERE product_id = $1', [parent]);
  const afterRemoval = (await client.get(base).expect(200)).body.data.products;
  assert.equal(afterRemoval.some((item) => item.id === parent), false);
  const duplicate = (await client.post(`${base}/applications`).send(input).expect(200)).body.data;
  assert.equal(duplicate.number, created.number);
  assert.equal(duplicate.duplicate, true);
  const { rows } = await pool.query('SELECT field_key_snapshot, value FROM application_values WHERE application_id = $1', [created.id]);
  const values = Object.fromEntries(rows.map((row) => [row.field_key_snapshot, row.value]));
  assert.equal(values.phone, '+380501112233');
  assert.match(values.trade_in_phone_2, /eSIM/u);
  assert.match(values.trade_in_product_1, /APPLE-16-128/u);
  assert.match(values.trade_in_product_2, /CASE-16/u);
  assert.equal(values.trade_in_store_id, store);
  assert.match(values.trade_in_surcharge, /198,5/u);
  const { rows: [application] } = await pool.query('SELECT source, form_name_snapshot FROM applications WHERE id = $1', [created.id]);
  assert.equal(application.source, 'trade_in');
  assert.equal(application.form_name_snapshot, 'Trade-in — Trade-in на сторінці магазину');
  await admin.put(`${adminBase}/${widget.id}`).send({ revision: published.revision, published: false }).expect(200);
  await client.get(`${base}/embed.js`).expect(404);
  await client.get(`${base}/frame`).expect(404);
  await client.get(`${base}/intake`).expect(404);
  await client.get(`${base}/catalog`).expect(404);
  await client.get(`${base}/stores`).expect(404);
});

test('uses a photo from the exact intake model even for catalog titles with codes and colors', async () => {
  const client = request(app);
  const admin = request.agent(app);
  await admin.post('/api/auth/login').send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }).expect(200);
  const { rows: [{ id, generation }] } = await pool.query('SELECT id, generation FROM search_horoshop_connections WHERE singleton = TRUE');
  const sync = '29c4112d-6fcc-4657-9186-c901368676b9';
  const basePhoto = 'https://example-store.test/iphone12.webp';
  const proPhoto = 'https://example-store.test/iphone12-pro.webp';
  await pool.query(`
    INSERT INTO search_horoshop_products (
      connection_id, generation, last_seen_sync_id, id, external_id, sku, titles, category_external_id,
      availability, primary_image_url, visible
    ) VALUES
      ($1, $2, $3, '11111111-1111-4111-8111-111111111111', '12-PRO', 'APPLE-12-PRO',
       '{"uk":"Смартфон Apple iPhone 12 Pro Pacific Blue 256Gb"}', 'phones', 'Немає в наявності', $4, TRUE),
      ($1, $2, $3, '22222222-2222-4222-8222-222222222222', '12', 'APPLE-12-BLACK',
       '{"uk":"Вживаний смартфон Apple iPhone 12 (MGJ73) Black 256Gb"}', 'phones', 'Немає в наявності', $5, TRUE)`,
  [id, generation, sync, proPhoto, basePhoto]);
  const widget = (await admin.post(adminBase).send({ name: 'Фото iPhone 12' }).expect(201)).body.data;
  const editor = `${adminBase}/${widget.id}`;
  const { settings, images } = (await admin.get(`${editor}/intake`).expect(200)).body.data;
  const model = settings.models.find(({ name }) => name === 'iPhone 12');
  assert.equal(images[model.id], basePhoto);
  await admin.put(editor).send({ revision: widget.revision, published: true,
    intake: { ...settings, showModelListPhotos: false } }).expect(200);

  const { data } = (await client.get(`/api/public/trade-in-calculators/${widget.publicId}/intake`).expect(200)).body;
  assert.equal(data.showModelListPhotos, false);
  const photoFor = (name) => data.models.find((entry) => entry.name === name).imageUrl;
  assert.equal(photoFor('iPhone 12'), basePhoto);
  assert.equal(photoFor('iPhone 12 Pro'), proPhoto);
  assert.equal(photoFor('iPhone 12 Pro Max'), '');
  assert.equal(data.devices.find(({ id: rateId }) => rateId === 'iphone-12-256').imageUrl, basePhoto);
});

test('quotes a used iPhone sale and saves only the selected phones in public and preview flows', async () => {
  const client = request(app);
  const admin = request.agent(app);
  await admin.post('/api/auth/login').send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }).expect(200);
  const widget = (await admin.post(adminBase).send({ name: 'Викуп iPhone' }).expect(201)).body.data;
  await admin.put(`${adminBase}/${widget.id}`).send({ revision: widget.revision, published: true }).expect(200);
  const selection = {
    mode: 'sale',
    devices: [
      { rateId: 'iphone-14-pro-128', condition: 'ideal', sim: 'physical' },
      { rateId: 'iphone-13-128', condition: 'defects', sim: 'esim' }
    ],
    items: []
  };
  const publicUrl = `/api/public/trade-in-calculators/${widget.publicId}`;
  await client.post(`${publicUrl}/quote`).send({ devices: selection.devices, items: [] }).expect(422);
  await client.post(`${publicUrl}/quote`).send({
    ...selection, items: [{ offerId: phone, productId: parent, quantity: 1 }]
  }).expect(422);

  for (const [session, url, source] of [
    [client, publicUrl, 'trade_in'],
    [admin, `${adminBase}/${widget.id}/preview`, 'trade_in_demo']
  ]) {
    const quote = (await session.post(`${url}/quote`).send(selection).expect(200)).body.data;
    assert.deepEqual(quote.items, []);
    assert.equal(quote.mode, 'sale');
    assert.equal(quote.payout, 2750000);
    assert.equal(quote.due, 0);
    assert.equal(quote.remaining, 0);
    const selected = { ...selection, devices: [selection.devices[1]] };
    const input = {
      ...selected, quoteToken: quote.token, storeId: store, name: 'Олена', phone: '0501112233',
      idempotencyKey: 'f34af83a-6f31-4af4-a740-8c7f760ed93b'
    };
    await session.post(`${url}/applications`).send(input).expect(409);
    const revisedQuote = (await session.post(`${url}/quote`).send(selected).expect(200)).body.data;
    assert.equal(revisedQuote.payout, 950000);
    const submission = { ...input, quoteToken: revisedQuote.token };
    const created = (await session.post(`${url}/applications`).send(submission).expect(201)).body.data;
    const retry = (await session.post(`${url}/applications`).send(submission).expect(200)).body.data;
    assert.equal(retry.number, created.number);
    assert.equal(retry.duplicate, true);
    const application = (await admin.get(`/api/applications/${created.id}`).expect(200)).body.data;
    assert.equal(application.source, source);
    assert.equal(application.product.title, 'Викуп б/в iPhone');
    const values = new Map(application.values.map((field) => [field.key, field]));
    assert.equal(values.get('trade_in_mode').value, 'sale');
    assert.equal(values.get('trade_in_mode').optionLabel, 'Викуп б/в iPhone');
    assert.match(values.get('trade_in_payout').value, /9\s500/u);
    assert.match(values.get('trade_in_phone_1').value, /^iPhone 13 ·/u);
    assert.equal(values.has('trade_in_phone_2'), false);
    assert.equal(values.has('trade_in_product_1'), false);
    assert.equal(values.has('trade_in_surcharge'), false);
    assert.equal(values.has('trade_in_remaining'), false);
  }
});
