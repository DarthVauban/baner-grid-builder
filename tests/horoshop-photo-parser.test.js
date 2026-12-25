import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test, { after, before } from 'node:test';
import sharp from 'sharp';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'pg-mem://horoshop-photo-parser-tests';
process.env.JWT_SECRET = '0123456789abcdef0123456789abcdef';
process.env.COOKIE_SECURE = 'false';
process.env.ADMIN_NAME = 'Photo Parser Admin';
process.env.ADMIN_EMAIL = 'photo-parser-admin@test.local';
process.env.ADMIN_PASSWORD = 'PhotoParserAdmin123!';

const { pool } = await import('../src/db/pool.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { encryptHoroshopCredentials } = await import('../src/modules/search/horoshop/credential-cipher.js');
const { HoroshopCatalogRepository } = await import('../src/modules/search/horoshop/catalog.repository.js');
const { HoroshopCatalogService } = await import('../src/modules/search/horoshop/catalog.service.js');
const { resolveHoroshopPhotoSelection } = await import('../src/modules/search/horoshop/photo-selection.js');
const { HoroshopPhotoService } = await import('../src/modules/search/horoshop/photo.service.js');
const { HoroshopFeedService } = await import('../src/modules/search/horoshop/feeds.service.js');
const { HoroshopPhotoDesktopService } = await import('../src/modules/search/horoshop/photo-desktop.service.js');
const { horoshopPhotoMcpService } = await import('../src/modules/search/horoshop/photo-mcp.service.js');
const { photoSearchQuery } = await import('../src/modules/search/horoshop/photo-search-query.js');
const { checkReferencePriority } = await import('../src/modules/search/horoshop/photo-mcp-images.js');
const { checkPhotoMcpProductPage } = await import('../src/modules/search/horoshop/photo-mcp-product-page.js');
const { photoMcpIssuer, photoMcpResource, photoMcpScope } = await import('../src/modules/search/horoshop/photo-mcp-oauth.service.js');
const { createAccessToken } = await import('../src/lib/jwt.js');
const { env } = await import('../src/config/env.js');
const { default: app } = await import('../src/app.js');
const { ensureBootstrapAdmin } = await import('../src/modules/users/user.service.js');

const expectedReferencePriority = ['manufacturer', 'official_distributor', 'specialist_store', 'alibaba', 'aliexpress', 'marketplace_1688', 'other_international'];
const ids = {
  connection: randomUUID(),
  generation: randomUUID(),
  sync: randomUUID(),
  phone: randomUUID(),
  duplicatePhone: randomUUID(),
  black: randomUUID(),
  blue: randomUUID()
};

before(async () => {
  await runMigrations();
  await ensureBootstrapAdmin();
  const admin = await pool.query(`
    UPDATE users SET two_factor_enabled = TRUE
    WHERE email = 'photo-parser-admin@test.local'
    RETURNING id
  `);
  ids.admin = admin.rows[0].id;
  await pool.query(`
    INSERT INTO search_horoshop_connections (
      id, generation, store_domain, encrypted_credentials, status, last_sync_at
    ) VALUES ($1, $2, 'photo-shop.example', $3, 'connected', NOW())
  `, [ids.connection, ids.generation, encryptHoroshopCredentials({ login: 'owner', password: 'secret' })]);
  for (const product of [
    {
      id: ids.phone,
      externalId: 'phone-1',
      sku: 'PHONE-1',
      title: 'Смартфон Example One',
      source: { gallery_common: { links: ['https://photo-shop.example/current-common.webp'] } }
    },
    {
      id: ids.duplicatePhone,
      externalId: 'phone-2',
      sku: 'PHONE-2',
      title: 'Смартфон з однаковою назвою',
      source: { gallery_common: { links: ['https://photo-shop.example/current-phone-2.webp'] } }
    }
  ]) {
    await pool.query(`
      INSERT INTO search_horoshop_products (
        id, connection_id, generation, external_id, sku, titles, source_data,
        active, visible, last_seen_sync_id
      ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, TRUE, TRUE, $8)
    `, [
      product.id, ids.connection, ids.generation, product.externalId, product.sku,
      JSON.stringify({ uk: product.title }), JSON.stringify(product.source), ids.sync
    ]);
  }
  for (const modification of [
    { id: ids.black, externalId: 'phone-1-black', sku: 'PHONE-1-BLACK', title: 'Example One Black' },
    { id: ids.blue, externalId: 'phone-1-blue', sku: 'PHONE-1-BLUE', title: 'PHONE-1-BLUE' }
  ]) {
    await pool.query(`
      INSERT INTO search_horoshop_modifications (
        id, connection_id, product_id, generation, external_id, sku, titles,
        source_data, active, visible, last_seen_sync_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, TRUE, TRUE, $9)
    `, [
      modification.id, ids.connection, ids.phone, ids.generation, modification.externalId,
      modification.sku, JSON.stringify({ uk: modification.title }),
      JSON.stringify({ images: { links: [`https://photo-shop.example/${modification.externalId}.webp`] } }), ids.sync
    ]);
  }
});

after(async () => pool.end());

test('global selections preserve variants, manual changes, per-user access and independent photo queues', async () => {
  const base = '/api/search/horoshop/selections';
  const other = randomUUID();
  const cookie = (id, role) => `${env.COOKIE_NAME}=${createAccessToken({ id, role })}`;
  const admin = cookie(ids.admin, 'admin');
  const editor = cookie(other, 'editor');
  const send = (method, path, input, actor = admin) => request(app)[method](base + path)
    .set('Cookie', actor).set('Origin', new URL(photoMcpIssuer).origin).send(input);
  await pool.query(`INSERT INTO users (id, name, email, password_hash, role, status)
    SELECT $1, 'Test Editor', 'selection-editor@test.local', password_hash, 'editor', 'approved' FROM users WHERE id = $2`, [other, ids.admin]);
  await send('get', '', undefined, editor).expect(403);
  await pool.query("INSERT INTO user_tool_access (user_id, tool_id) VALUES ($1, 'horoshop_selections')", [other]);
  const preview = await send('post', '/preview', { entries: ['PHONE-1', 'PHONE-1-BLACK', 'missing'] }).expect(200);
  assert.equal(preview.body.data.itemCount, 2);
  assert.deepEqual(preview.body.data.unmatched, ['missing']);
  const filters = { search: 'PHONE-1', photoStatus: 'without_photos' };
  const fixed = (await send('post', '', { name: 'Batch', filters }).expect(201)).body.data;
  const dynamic = (await send('post', '', { name: 'Without photos', mode: 'dynamic', filters }).expect(201)).body.data;
  const path = '/' + fixed.id;
  const dynamicPath = '/' + dynamic.id;
  assert.equal(fixed.itemCount, 2);
  assert.equal(fixed.productCount, 1);
  await pool.query('UPDATE search_horoshop_modifications SET has_photos = TRUE WHERE id = $1', [ids.blue]);
  try {
    const list = (await send('get', '').expect(200)).body.data;
    await send('put', path + '/pin', { pinned: true }).expect(200);
    assert.equal((await send('get', '')).body.data[0].id, fixed.id);
    await send('patch', dynamicPath, { revision: 1, exclude: [{ productId: ids.phone, modificationId: ids.black }] }).expect(200);
    const edited = await send('post', '/preview', { filters: {}, previewEditId: dynamic.id }).expect(200);
    assert.ok(edited.body.data.items.every((item) => item.modificationId !== ids.black));
    const scoped = await request(app).post('/api/search/horoshop/catalog/selection')
      .set('Cookie', admin).set('Origin', new URL(photoMcpIssuer).origin)
      .send({ filters: {}, productIds: [ids.phone] }).expect(200);
    assert.deepEqual(scoped.body.data.items.map((item) => item.id), [ids.phone]);
    assert.equal(list.find((s) => s.id === fixed.id).itemCount, 2);
    assert.equal(list.find((s) => s.id === dynamic.id).itemCount, 1);
    assert.deepEqual((await send('get', '', undefined, editor).expect(200)).body.data, []);
    await send('get', path, undefined, editor).expect(404);
    await send('post', path + '/share', { email: 'selection-editor@test.local' }).expect(200);
    await send('post', path + '/open', {}, editor).expect(200);
    assert.equal((await send('get', path, undefined, editor)).body.data.isNew, false);
    assert.equal((await send('get', path)).body.data.isNew, true);
    await send('patch', path, { revision: 1, name: 'No' }, editor).expect(403);
    await send('post', path + '/apply', { tool: 'photos' }, editor).expect(403);
    await send('post', path + '/apply', { tool: 'parameters' }, editor).expect(403);
    const copy = (await send('post', '', { name: 'Own copy', sourceIds: [fixed.id, fixed.id] }, editor).expect(201)).body.data;
    assert.equal(copy.itemCount, 2);
    await send('post', path + '/share', { revokeUserId: other }).expect(200);
    await send('get', path, undefined, editor).expect(404);
    const changed = (await send('patch', path, { revision: 1, name: 'New', exclude: [
      { productId: ids.phone, modificationId: ids.blue }
    ] }).expect(200)).body.data;
    assert.equal(changed.itemCount, 1);
    await send('patch', path, { revision: 1, name: 'Stale' }).expect(409);
    const apply = () => send('post', path + '/apply', { tool: 'photos' }).expect(200);
    const first = (await apply()).body.data;
    assert.equal((await apply()).body.data.photoSelectionId, first.photoSelectionId);
    const photo = new HoroshopPhotoService({ databasePool: pool });
    await pool.query("INSERT INTO user_tool_access (user_id, tool_id) VALUES ($1, 'horoshop_photo_parser')", [other]);
    await request(app).get('/api/search/horoshop/photos/selections/' + first.photoSelectionId)
      .set('Cookie', editor).expect(404);
    const cloned = await send('post', '/preview', { photoSelectionId: first.photoSelectionId }).expect(200);
    assert.deepEqual(cloned.body.data.items.map((item) => item.modificationId), [ids.black]);
    const fresh = (await send('post', path + '/apply', { tool: 'photos', fresh: true }).expect(200)).body.data;
    assert.notEqual(fresh.photoSelectionId, first.photoSelectionId);
    assert.equal((await apply()).body.data.photoSelectionId, fresh.photoSelectionId);
    assert.deepEqual((await photo.selection(first.photoSelectionId)).products[0].modifications.map((m) => m.id), [ids.black]);
    await photo.removeSelectionTarget(first.photoSelectionId, ids.phone, ids.black);
    assert.equal((await send('get', path)).body.data.itemCount, 1);
    await send('delete', path, { revision: changed.revision }).expect(200);
    await photo.deleteSelection(first.photoSelectionId);
    await photo.deleteSelection(fresh.photoSelectionId);
    await send('delete', dynamicPath, { revision: 2 }).expect(200);
    await send('delete', '/' + copy.id, { revision: 1 }, editor).expect(200);
  } finally {
    await pool.query('UPDATE search_horoshop_modifications SET has_photos = FALSE WHERE id = $1', [ids.blue]);
    await pool.query('DELETE FROM users WHERE id = $1', [other]);
  }
});

test('modification parameters overwrite confirmed fields on exact SKUs and skip equal values', async (context) => {
  const { horoshopParameters } = await import('../src/modules/search/horoshop/parameters.service.js');
  const cookie = env.COOKIE_NAME + '=' + createAccessToken({ id: ids.admin, role: 'admin' });
  const post = (path, input) => request(app).post('/api/search/horoshop/' + path).set('Cookie', cookie)
    .set('Origin', new URL(photoMcpIssuer).origin).send(input);
  const selection = (await post('selections', { name: 'Parameter sample', entries: ['PHONE-1-BLACK'] }).expect(201)).body.data;
  const target = { selectionId: selection.id, revision: selection.revision };
  const remote = { parent_article: 'PHONE-1', article: 'PHONE-1-BLACK', color: { value: 'Black' },
    characteristics: { size: '', locked: { value: 'Common', is_modification: false }, material: 'Aluminium' } };
  const imports = [];
  let failRead = false;
  let auths = 0, exports = 0;
  const client = {
    authenticate: async () => { auths++; return 'token'; },
    exportCatalog: async (_token, _offset, _limit, articles) => {
      exports++;
      assert.deepEqual(articles, ['PHONE-1-BLACK']);
      if (failRead) throw new Error('timeout');
      return { products: [structuredClone(remote)], nextOffset: null };
    },
    importCatalog: async (_token, records, options) => {
      assert.equal(options.maxAttempts, 1);
      assert.equal(options.timeoutMilliseconds, 120_000);
      imports.push(records);
      if (records[0].characteristics.material) remote.characteristics.material = records[0].characteristics.material;
      if (imports.length === 2) failRead = true;
      throw Object.assign(new Error('uncertain response after partial write'), { name: 'AbortError' });
    }
  };
  context.mock.method(horoshopParameters, 'clientFactory', () => client);
  const registry = (await post('parameters/registry', {}).expect(200)).body.data;
  const dictionary = (await post('parameters/dictionary', { generation: registry.generation, revision: registry.revision,
    name: 'Test colors', options: ['Black', 'White', 'Silver'].map((label) => ({ label })) }).expect(200)).body.data;
  await post('parameters/map', { generation: registry.generation, revision: dictionary.revision, template: 'Example',
    categoryIds: [''], fields: [{ key: 'color', label: 'Колір', type: 'color', scope: 'variant', dictionary: 'Test colors' }] }).expect(200);
  const list = (await post('parameters/list', { selectionId: selection.id, live: true }).expect(200)).body.data;
  assert.equal(list.items.length, 1);
  const item = list.items[0];
  assert.equal(item.fields[0].value, 'Black');
  assert.equal(item.fields.find((field) => field.key === 'characteristics.size').value, '');
  assert.ok(item.fields.find((field) => field.key === 'characteristics.locked').editable);
  assert.equal(item.fields[0].editable, false);
  const color = { productId: ids.phone, modificationId: ids.black, sku: item.sku, key: 'color', before: 'Black', value: 'White' };
  const size = { ...color, key: 'characteristics.size', before: '', value: 'XL' };
  const material = { ...color, key: 'characteristics.material', before: 'Aluminium', value: 'Steel' };
  const preview = (changes) => post('parameters/preview', { ...target, changes });
  const publish = (id) => post('parameters/publish', { operationId: id, confirm: true });
  await preview([{ ...color, modificationId: ids.blue }]).expect(409);
  await preview([{ ...color, key: 'characteristics.unknown' }]).expect(422);
  await preview([{ ...color, key: 'price' }]).expect(422);
  await preview([size, size]).expect(422);
  await preview([color]).expect(422);
  const same = (await preview([{ ...material, before: '', value: 'Aluminium' }]).expect(200)).body.data;
  assert.equal(same.status, 'unchanged');
  assert.equal(same.operationId, null);
  assert.deepEqual(same.changes, []);
  remote.characteristics.size = 'M';
  const op = (await preview([material, size]).expect(200)).body.data;
  assert.equal(op.changes[1].before, '');
  await post('parameters/publish', { operationId: op.operationId }).expect(422);
  remote.characteristics.size = 'L';
  assert.equal(imports.length, 0);
  const pending = (await publish(op.operationId).expect(200)).body.data;
  assert.equal(pending.delivery, 'timeout');
  assert.equal(pending.status, 'unverified');
  assert.equal(auths, 1);
  assert.equal(exports, 1);
  const verify = operationId => post('parameters/verify', { operationId });
  const confirmed = (await verify(op.operationId).expect(200)).body.data;
  assert.equal(confirmed.changes[1].before, '');
  assert.equal(confirmed.status, 'partial');
  assert.deepEqual(confirmed.results.map((item) => item.status), ['verified', 'failed']);
  assert.deepEqual(imports, [[{ article: 'PHONE-1-BLACK', characteristics: { material: 'Steel', size: 'XL' } }]]);
  await publish(op.operationId).expect(409);
  const another = (await preview([material, { ...size, value: 'XS' }]).expect(200)).body.data;
  assert.equal(another.unchanged, 1);
  assert.deepEqual(another.changes.map(c=>c.key),[size.key]);
  assert.equal((await publish(another.operationId).expect(200)).body.data.status, 'unverified');
  await verify(another.operationId).expect(502);
  assert.equal(imports.length, 2);
  assert.equal((await post('parameters/history', { selectionId: selection.id }).expect(200)).body.data.operations.length, 2);
  await request(app).delete('/api/search/horoshop/selections/' + selection.id).set('Cookie', cookie)
    .set('Origin', new URL(photoMcpIssuer).origin).send({ revision: 1 }).expect(200);
});

test('parameter authorization is shared only during the current token lifetime and connection generation', async context => {
  const { HoroshopParametersService } = await import('../src/modules/search/horoshop/parameters.service.js');
  let auths = 0;
  const service = new HoroshopParametersService(() => ({
    authenticate: async (_login, _password, options) => {
      assert.equal(options.maxAttempts, 1);
      return String(++auths);
    }
  }));
  const { rows: [connection] } = await pool.query('SELECT * FROM search_horoshop_connections WHERE id=$1', [ids.connection]);
  let now = Date.now();
  context.mock.method(Date, 'now', () => now);
  const sessions = await Promise.all(Array.from({ length: 10 }, () => service.session({ ...connection })));
  assert.equal(auths, 1);
  now += 589_000;
  assert.equal((await service.session(connection)).token, '1');
  now += 2_000;
  assert.equal((await service.session(connection)).token, '2');
  sessions[0].invalidate();
  assert.equal((await service.session(connection)).token, '2');
  assert.equal((await service.session({ ...connection, generation: randomUUID() })).token, '3');
});

test('400 parameter changes use one import, no store reads and delayed verification on catalog sync', async context => {
  const { horoshopParameters } = await import('../src/modules/search/horoshop/parameters.service.js');
  const { checkSyncedParameters } = await import('../src/modules/search/horoshop/parameter-verification.js');
  const cookie = env.COOKIE_NAME + '=' + createAccessToken({ id: ids.admin, role: 'admin' });
  const post = (path, input) => request(app).post('/api/search/horoshop/' + path).set('Cookie', cookie)
    .set('Origin', new URL(photoMcpIssuer).origin).send(input);
  const skus = ['PHONE-1-BLACK', 'PHONE-1-BLUE'];
  const fields = Array.from({ length: 200 }, (_, i) => 'field' + i);
  const original = (await pool.query('SELECT id, attributes FROM search_horoshop_modifications WHERE product_id=$1', [ids.phone])).rows;
  const selection = (await post('selections', { name: 'All changes', entries: skus }).expect(201)).body.data;
  context.after(async () => {
    for (const row of original) await pool.query('UPDATE search_horoshop_modifications SET attributes=$2::jsonb WHERE id=$1',
      [row.id, JSON.stringify(row.attributes)]);
    await request(app).delete('/api/search/horoshop/selections/' + selection.id).set('Cookie', cookie)
      .set('Origin', new URL(photoMcpIssuer).origin).send({ revision: 1 }).expect(200);
  });
  await pool.query('DELETE FROM search_horoshop_parameter_reads WHERE connection_id=$1',[ids.connection]);
  await pool.query('UPDATE search_horoshop_modifications SET attributes=$2::jsonb WHERE product_id=$1',
    [ids.phone, JSON.stringify(Object.fromEntries(fields.map(key => [key, ''])))]);
  const requests = [];
  let payload;
  let rateLimited = false;
  context.mock.method(horoshopParameters, 'clientFactory', () => ({
    authenticate: async () => { requests.push('auth'); return 'token'; },
    exportCatalog: async () => { requests.push('export'); throw new Error('unexpected export'); },
    importCatalog: async (_token, records, options) => {
      requests.push('import');
      if (rateLimited) throw Object.assign(new Error('limit'), { httpStatus: 429 });
      payload = { records, options };
    }
  }));
  const changes = skus.flatMap((sku, i) => fields.map(key => ({
    productId: ids.phone, modificationId: i ? ids.blue : ids.black, sku, key: 'characteristics.' + key, before: '', value: sku + key
  })));
  const preview = (await post('parameters/preview', { selectionId: selection.id, revision: selection.revision, changes }).expect(200)).body.data;
  assert.equal(preview.changes.length, 400);
  assert.equal(preview.remaining, 0);
  assert.deepEqual(requests, []);
  const send = () => post('parameters/publish', { operationId: preview.operationId, confirm: true });
  const op = (await send().expect(200)).body.data;
  assert.equal(op.status, 'sent');
  assert.equal(op.checkedAt, null);
  await send().expect(409);
  assert.deepEqual(requests, ['auth', 'import']);
  assert.deepEqual(payload.options, { maxAttempts: 1, timeoutMilliseconds: 120000 });
  assert.deepEqual(payload.records.map(row => row.article), skus);
  for (const record of payload.records) {
    assert.equal(Object.keys(record.characteristics).length, 200);
    await pool.query('UPDATE search_horoshop_modifications SET attributes=$2::jsonb WHERE sku=$1',
      [record.article, JSON.stringify(record.characteristics)]);
  }
  await checkSyncedParameters({ id: ids.connection, generation: ids.generation }, new Date(Date.now() + 1000));
  const history = (await post('parameters/history', { selectionId: selection.id }).expect(200)).body.data;
  assert.equal(history.operations[0].status, 'verified');
  assert.ok(history.operations[0].checkedAt);
  assert.equal(history.operations[0].results.filter(row => row.status === 'verified').length, 400);
  await post('parameters/verify', { operationId: op.operationId }).expect(200);
  assert.deepEqual(requests, ['auth', 'import']);
  const next = (await post('parameters/preview', { selectionId: selection.id, revision: selection.revision,
    changes: [{...changes[0], value: 'Another'}] }).expect(200)).body.data;
  rateLimited = true;
  const limited = (await post('parameters/publish', { operationId: next.operationId, confirm: true }).expect(200)).body.data;
  assert.equal(limited.delivery, 'rate_limited');
  await post('parameters/publish', { operationId: next.operationId, confirm: true }).expect(409);
  assert.deepEqual(requests, ['auth', 'import', 'import']);
});

test('parameter registry maps a top-level multi field through MCP and verifies the exact article after publishing', async (context) => {
  const { horoshopParameters } = await import('../src/modules/search/horoshop/parameters.service.js');
  const credential = await horoshopPhotoMcpService.issueToken(ids.admin);
  const original = (await pool.query('SELECT source_data FROM search_horoshop_modifications WHERE id = $1', [ids.blue])).rows[0];
  const offer = { article: 'PHONE-1-BLUE', parent_article: 'PHONE-1', typeOfDevice: [{ id: 1, value: { ua: 'Камера' } }] };
  const imports = [];
  context.mock.method(horoshopParameters, 'clientFactory', () => ({
    authenticate: async () => 'mock',
    exportCatalog: async (_token, _offset, _limit, articles, options) => {
      assert.deepEqual(articles, [offer.article]);
      assert.equal(options.includedParams, undefined);
      return { products: [structuredClone(offer)], nextOffset: null };
    },
    importCatalog: async (_token, records) => {
      imports.push(records);
      offer.typeOfDevice = records[0].typeOfDevice.map((ua, i) => ({ id: i + 1, value: { ua } }));
    }
  }));
  const call = async (name, args) => {
    const response = await request(app).post('/mcp')
      .set('Authorization', 'Bearer ' + credential.token).set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'horoshop_' + name, arguments: args } }).expect(200);
    const result = response.body.result;
    const data = JSON.parse(result.content[0].text);
    assert.ok(!result.isError, JSON.stringify(data));
    return data;
  };
  try {
    await pool.query('UPDATE search_horoshop_modifications SET source_data = $1::jsonb WHERE id = $2',
      [JSON.stringify({ ...original.source_data, ...offer }), ids.blue]);
    const inventory = await call('parameters_registry', { onlyNew: true, search: 'typeOfDevice' });
    assert.equal(inventory.total, 1);
    const item = inventory.items[0];
    assert.equal(item.key, 'top.typeOfDevice');
    const { generation, revision } = inventory;
    const list = await call('parameters_dictionary', { generation, revision, name: 'Пристрої',
      options: [{ id: '1', label: 'Камера' }, { id: '2', label: 'Телефон' }] });
    await call('parameters_map', { generation, revision: list.revision, template: item.template || 'Example',
      categoryIds: [item.categoryId], fields: [{ key: item.key, type: 'multi', scope: 'variant', label: 'Пристрій', dictionary: 'Пристрої' }] });
    assert.equal((await call('parameters_registry', { onlyNew: true, search: 'typeOfDevice' })).total, 0);
    const selection = await call('selections_create', { input: { name: 'Multi', entries: [offer.article] } });
    const selectionId = selection.id;
    const live = await call('parameters_list', { selectionId, live: true });
    const field = live.items[0].fields.find((f) => f.key === item.key);
    assert.equal(field.label, 'Пристрій');
    assert.equal(field.editable, true);
    assert.deepEqual(field.options, ['Камера', 'Телефон']);
    const preview = await call('parameters_preview', { selectionId, revision: live.revision, changes: [{
      productId: ids.phone, modificationId: ids.blue, sku: offer.article, key: item.key, before: field.value, value: 'Телефон;Камера'
    }] });
    assert.deepEqual(imports, []);
    const published = await call('parameters_publish', { operationId: preview.operationId, confirm: true });
    assert.equal(published.status, 'sent');
    assert.equal((await call('parameters_verify', { operationId: published.operationId })).status, 'verified');
    assert.deepEqual(imports, [[{ article: offer.article, typeOfDevice: ['Камера', 'Телефон'] }]]);
    const fill = (action, args = {}) => call('parameters_fill_' + action, { selectionId, ...args });
    const started = await fill('start', { revision: live.revision });
    assert.equal(started.workerLimit, 1);
    const { fillId } = started;
    const ref = { fillId, worker: 1 };
    const job = await fill('claim', ref);
    assert.ok(!job.fields.some(f => f.key === item.key || f.key === 'color'));
    const expanded = await fill('claim', { ...ref, includeExisting: [item.key] });
    assert.equal(expanded.claimId, job.claimId);
    assert.equal(expanded.fields.find(f=>f.key === item.key).currentValue, 'Камера; Телефон');
    assert.ok(!expanded.fields.some(f=>f.key==='color'));
    await fill('progress', { ...ref, claimId: job.claimId, activity: 'verifying' });
    const tracking = await fill('status');
    assert.equal(tracking.workers[0].activity, 'verifying');
    assert.equal(tracking.workers[0].title, job.target.title);
    assert.equal(tracking.clockRunning, true);
    await fill('control', { fillId, action: 'pause' });
    const paused = await fill('status');
    assert.equal(paused.clockRunning, false);
    assert.ok(paused.elapsedMs >= tracking.elapsedMs);
    assert.equal(paused.workers.length, 0);
    await assert.rejects(fill('progress', { ...ref, claimId: job.claimId, activity: 'searching' }));
    assert.equal((await fill('status')).elapsedMs, paused.elapsedMs);
    assert.equal((await fill('claim', ref)).status, 'paused');
    await fill('control', { fillId, action: 'resume' });
    const next = await fill('claim', { ...ref, includeExisting: true });
    assert.notEqual(next.claimId, job.claimId);
    const answers = [{ key: item.key, values: ['камера', 'Планшет'], confidence: 'high',
      sources: ['https://example.com/model'], evidence: 'Точна модифікація та характеристики' }];
    await assert.rejects(fill('submit', { ...ref, claimId: job.claimId, answers }));
    const report = await fill('submit', { ...ref, claimId: next.claimId, answers });
    assert.deepEqual(report.created[0].values, ['Планшет']);
    const stored = await pool.query('SELECT report FROM search_horoshop_parameter_jobs WHERE id=$1',[report.jobId]);
    const legacy = stored.rows[0].report;
    const multi = legacy.fields.find(f => f.key === item.key);
    assert.equal(multi.value, 'Камера; Планшет');
    multi.value = 'Камера;Планшет';
    legacy.fields.push({key:'color',label:'Колір',type:'color',accepted:true,value:'Black',created:[]});
    await pool.query('UPDATE search_horoshop_parameter_jobs SET report=$2::jsonb WHERE id=$1',
      [report.jobId, JSON.stringify(legacy)]);
    assert.equal((await fill('status')).items[0].fields.find(f => f.key === item.key).value, 'Камера; Планшет');
    assert.equal((await fill('claim', ref)).status, 'empty');
    await fill('control', { fillId, action: 'finish' });
    const state = await fill('status');
    assert.equal(state.items[0].fields.find(f=>f.key===item.key).currentValue,'Камера; Телефон');
    assert.ok(!state.items[0].fields.some(f=>f.key==='color'));
    assert.equal(state.done, 1);
    assert.equal(state.accepted, 1);
    assert.equal(state.clockRunning, false);
    assert.ok(state.elapsedMs >= paused.elapsedMs);
    assert.equal((await fill('start', { revision: live.revision })).status, 'finished');
    offer.typeOfDevice = ['Камера'];
    await call('parameters_list', { selectionId, live: true });
    const old = await fill('preview', { fillId, reviewRevision: state.reviewRevision });
    assert.equal(old.changes[0].before,'Камера');
    const rejected = await fill('review', { fillId, reviewRevision: state.reviewRevision, jobId: report.jobId,
      key: item.key, accepted: false });
    await assert.rejects(call('parameters_publish', { operationId: old.operationId, confirm: true }));
    assert.equal(imports.length, 1);
    const accepted = await fill('review', { fillId, reviewRevision: rejected.reviewRevision, accepted: true });
    const editor = (path, args = {}) => request(app).post('/api/search/horoshop/parameters/fill/' + path)
      .set('Cookie', env.COOKIE_NAME + '=' + createAccessToken({ id: ids.admin, role: 'admin' }))
      .set('Origin', new URL(photoMcpIssuer).origin).send({ selectionId, ...args });
    const overlay = (await editor('draft').expect(200)).body.data;
    assert.equal(overlay.fillId, fillId);
    assert.equal(overlay.changes.length, 1);
    const refDraft = { fillId, reviewRevision: overlay.reviewRevision };
    const edit = { ...overlay.changes[0], value: 'Телефон' };
    await editor('preview', { ...refDraft, edits: [edit, edit] }).expect(422);
    await editor('preview', { ...refDraft, edits: [{ ...edit, manual: true }] }).expect(422);
    const combined = (await editor('preview', { ...refDraft, edits: [edit] }).expect(200)).body.data;
    assert.deepEqual(combined.changes.map(c => [c.key, c.before, c.value]), [[item.key, 'Камера', 'Телефон']]);
    assert.equal(imports.length, 1);
    offer.typeOfDevice = ['Планшет', 'Камера'];
    await call('parameters_list', { selectionId, live: true });
    const equal = (await editor('preview', refDraft).expect(200)).body.data;
    assert.equal(equal.status, 'unchanged');
    assert.equal(equal.operationId, null);
    offer.typeOfDevice = ['Телефон'];
    await call('parameters_list', { selectionId, live: true });
    const draft = await fill('preview', { fillId, reviewRevision: accepted.reviewRevision });
    assert.equal(draft.changes.length,1);
    assert.equal(draft.changes[0].value, 'Камера; Планшет');
    const sent = await call('parameters_publish', { operationId: draft.operationId, confirm: true });
    assert.equal(sent.status, 'sent');
    assert.equal((await fill('status')).published, 0);
    assert.equal((await fill('status')).accepted, 0);
    assert.equal((await call('parameters_verify', { operationId: sent.operationId })).status, 'verified');
    assert.equal((await fill('status')).published, 1);
    assert.deepEqual((await editor('draft').expect(200)).body.data.changes, []);
    // A previous version used standalone editor imports even for accepted suggestions.
    await pool.query('UPDATE search_horoshop_parameter_operations SET fill_id=NULL,review_revision=NULL WHERE id=$1',
      [sent.operationId]);
    assert.equal((await fill('status')).published, 1);
    assert.deepEqual((await editor('draft').expect(200)).body.data.changes, []);
    await call('selections_delete', { selectionId, revision: selection.revision });
  } finally {
    await pool.query('UPDATE search_horoshop_modifications SET source_data = $1::jsonb WHERE id = $2',
      [JSON.stringify(original.source_data), ids.blue]);
  }
});

function createDesktopHarness() {
  const photoService = new HoroshopPhotoService({ databasePool: pool });
  const desktopService = new HoroshopPhotoDesktopService({
    databasePool: pool,
    photoService,
    createAsset: async ({ buffer, originalName, folderId }, db) => {
      const id = randomUUID();
      const storageKey = `desktop-${id}.webp`;
      const metadata = await sharp(buffer).metadata();
      const result = await db.query(`
        INSERT INTO media_library_assets (
          id, original_name, storage_key, url, mime_type, size_bytes,
          original_size_bytes, width, height, content_sha256, folder_id
        ) VALUES ($1, $2, $3, $4, 'image/webp', $5, $5, $6, $7, $8, $9)
        RETURNING id, url, width, height, size_bytes
      `, [
        id, originalName, storageKey, `/media/catalog/library/${storageKey}`, buffer.length,
        metadata.width || 0, metadata.height || 0, id.replaceAll('-', '').padEnd(64, '0'), folderId
      ]);
      const row = result.rows[0];
      return { ...row, size: Number(row.size_bytes || 0) };
    }
  });
  return { photoService, desktopService };
}

const deletedRozetkaProduct = 'https://rozetka.com.ua/ua/367698396/p367698396/';
const rozetkaCategory = 'https://rozetka.com.ua/ua/mobile_charger/c146341/';

function mockProductPages(context) {
  context.mock.method(horoshopPhotoMcpService, 'checkProductPage', (url) => checkPhotoMcpProductPage(url, async (page) =>
    page.href === deletedRozetkaProduct
      ? { status: 302, location: rozetkaCategory }
      : { status: 200, contentType: 'text/html' }));
}

test('sibling variants wait for the active product and completed positions remain closed', async context => {
  const { parameterFill } = await import('../src/modules/search/horoshop/parameter-fill.service.js');
  const { horoshopSelections } = await import('../src/modules/search/horoshop/selections.service.js');
  const { horoshopParameters } = await import('../src/modules/search/horoshop/parameters.service.js');
  const selected = await horoshopSelections.save(ids.admin, {name:'Siblings',mode:'fixed',targets:[
    {productId:ids.phone,modificationId:ids.blue},{productId:ids.phone,modificationId:ids.black},
    {productId:ids.duplicatePhone,modificationId:null}
  ]});
  context.mock.method(horoshopParameters,'inspect',async ()=>({fields:[],categoryId:'',template:''}));
  const run=(name,args)=>parameterFill[name](ids.admin,{selectionId:selected.id,...args});
  try {
    const {fillId,workerLimit}=await run('start',{revision:selected.revision,workerLimit:10});
    assert.equal(workerLimit,2);
    const jobs=await Promise.all([1,2].map(worker=>run('claim',{fillId,worker})));
    const parent=jobs.find(job=>job.target.productId===ids.phone);
    const other=jobs.find(job=>job.target.productId===ids.duplicatePhone);
    const finish=({worker,claimId})=>run('submit',{fillId,worker,claimId,answers:[]});
    await finish(other);
    assert.equal((await run('claim',{fillId,worker:other.worker})).status,'waiting');
    assert.equal((await run('claim',{fillId,worker:parent.worker})).claimId,parent.claimId);
    await finish(parent);
    const last=await run('claim',{fillId,worker:other.worker});
    assert.equal(last.target.productId,ids.phone);
    assert.notEqual(last.target.sku,parent.target.sku);
    await finish(last);
    assert.equal((await run('status',{filter:'all',offset:0})).done,3);
    assert.equal((await run('claim',{fillId,worker:parent.worker})).status,'empty');
  } finally {
    await horoshopSelections.remove(ids.admin,selected.id,selected.revision);
  }
});

test('ten concurrent parameter workers reserve distinct products, reuse additions and skip completed jobs', async context => {
  const { parameterFill } = await import('../src/modules/search/horoshop/parameter-fill.service.js');
  const { horoshopSelections } = await import('../src/modules/search/horoshop/selections.service.js');
  const { horoshopParameters } = await import('../src/modules/search/horoshop/parameters.service.js');
  const { readRegistry, parameterRegistry } = await import('../src/modules/search/horoshop/parameter-registry.service.js');
  const idsToRemove = Array.from({length:10},()=>randomUUID());
  const key = 'top.frequencyTest';
  const source = { frequencyTest: [] };
  for (const id of idsToRemove) {
    await pool.query(`INSERT INTO search_horoshop_products
      (id,connection_id,generation,external_id,sku,titles,source_data,active,visible,last_seen_sync_id)
      VALUES ($1,$2,$3,$4,$4,$5::jsonb,$6::jsonb,TRUE,TRUE,$7)`,
    [id,ids.connection,ids.generation,id,JSON.stringify({uk:id}),JSON.stringify(source),ids.sync]);
  }
  const selection = await horoshopSelections.save(ids.admin, {name:'Workers',mode:'fixed',
    targets:idsToRemove.map(productId=>({productId,modificationId:null}))});
  const selectionId=selection.id;
  const run=(name,params)=>parameterFill[name](ids.admin,{selectionId,...params});
  context.mock.method(horoshopParameters,'clientFactory',()=>({
    authenticate:async ()=>'mock',
    exportCatalog:async (_token,_offset,_limit,[article])=>({products:[{article,...source}],nextOffset:null})
  }));
  try {
    const inventory=await parameterRegistry.registry(ids.admin,{search:'frequencyTest',offset:0});
    const {generation}=inventory;
    const list=await parameterRegistry.dictionary(ids.admin,{generation,revision:inventory.revision,name:'Test Hz',options:[{label:'60 Гц'}]});
    await parameterRegistry.map(ids.admin,{generation,revision:list.revision,template:inventory.items[0].template || 'Example',
      categoryIds:[inventory.items[0].categoryId],fields:[{key,type:'multi',scope:'variant',label:'Частота',dictionary:'Test Hz'}]});
    const {fillId,workerLimit}=await run('start',{revision:selection.revision,workerLimit:10});
    assert.equal(workerLimit,10);
    const workers=idsToRemove.map((_,i)=>({fillId,worker:i+1}));
    const jobs=await Promise.all(workers.map(w=>run('claim',w)));
    assert.equal(new Set(jobs.map(j=>j.target.productId)).size,10);
    await assert.rejects(run('control',{fillId,action:'finish'}));
    const stale=jobs[0].claimId;
    await run('release',{...workers[0],claimId:stale,reason:'interrupted'});
    jobs[0]=await run('claim',workers[0]);
    assert.notEqual(jobs[0].claimId,stale);
    const reports=await Promise.all(jobs.map((job,i)=>run('submit',{...workers[i],claimId:job.claimId,answers:[{
      key,values:[i%2?'120Hz':'120  ГЦ'],sources:['https://example.com/'+job.target.sku],
      confidence:'high',evidence:'Перевірено модель'
    }]})));
    assert.equal(reports.flatMap(r=>r.created).length,1);
    const registry=await readRegistry({id:ids.connection,generation:ids.generation});
    assert.equal(registry.dictionaries.get('Test Hz').options.filter(o=>o.label==='120 Гц').length,1);
    assert.equal((await run('claim',workers[1])).status,'empty');
    const finished=await run('control',{fillId,action:'finish'});
    await run('retry',{fillId,jobIds:[reports[3].jobId],reviewRevision:finished.reviewRevision});
    const retried=await run('claim',workers[0]);
    assert.equal(retried.target.sku,jobs[3].target.sku);
    assert.equal((await run('claim',workers[1])).status,'empty');
  } finally {
    await horoshopSelections.remove(ids.admin,selectionId,selection.revision);
    for(const id of idsToRemove) await pool.query('DELETE FROM search_horoshop_products WHERE id=$1',[id]);
  }
});

test('MCP source checks reject non-product routes and live redirects to other products', async () => {
  const invalid = { code: 'PHOTO_MCP_INVALID_PRODUCT_PAGE' };
  const neverRequest = async () => assert.fail('A non-product URL must be rejected before an HTTP request');
  await assert.rejects(() => checkPhotoMcpProductPage(rozetkaCategory, neverRequest), invalid);
  await assert.rejects(() => checkPhotoMcpProductPage('https://prom.ua/ua/search?search_term=charger', neverRequest), invalid);
  await assert.rejects(() => checkPhotoMcpProductPage(deletedRozetkaProduct, async () => ({
    status: 302, location: '/ua/another-model/p987654321/'
  })), invalid);
  await assert.rejects(() => checkPhotoMcpProductPage(deletedRozetkaProduct, async () => ({ status: 404 })), invalid);
  const resolved = [];
  await checkPhotoMcpProductPage('https://rozetka.com.ua/367698396/p367698396/', async (url) => {
    resolved.push(url.href);
    return resolved.length === 1 ? { status: 301, location: '/ua/charger/p367698396/' }
      : { status: 200, contentType: 'text/html' };
  });
  assert.deepEqual(resolved, [
    'https://rozetka.com.ua/367698396/p367698396/', 'https://rozetka.com.ua/ua/charger/p367698396/'
  ]);
  // A server-side bot restriction does not establish whether the card exists.
  await checkPhotoMcpProductPage(deletedRozetkaProduct, async () => ({ status: 403 }));
});

test('Codex authenticates, queues an exact modification, tracks local review and observes a manual transfer', async (context) => {
  mockProductPages(context);
  const { photoService, desktopService } = createDesktopHarness();
  desktopService.ensureTargetFolder = async () => ({ id: null });
  const selection = await photoService.createSelection({ name: 'Codex gallery', entries: ['PHONE-1-BLACK'], userId: ids.admin });
  const credential = await horoshopPhotoMcpService.issueToken(ids.admin);
  let device;
  const rpc = (method, params) => request(app).post('/mcp')
    .set('Authorization', `Bearer ${credential.token}`).set('Accept', 'application/json, text/event-stream')
    .send({ jsonrpc: '2.0', id: 1, method, params });
  async function call(name, args) {
    const response = await rpc('tools/call', { name, arguments: args }).expect(200);
    assert.ok(response.body.result, JSON.stringify(response.body));
    return { error: response.body.result.isError, data: JSON.parse(response.body.result.content[0].text) };
  }
  const read = () => call('horoshop_photo_selection', { selectionId: selection.id });
  try {
    await request(app).post('/mcp').send({}).expect(401);
    const initialized = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }).expect(200);
    const instructions = initialized.body.result.instructions;
    assert.match(instructions, /start all eight/u);
    assert.match(instructions, /Google through Codex Browser Use in Chrome/u);
    assert.match(instructions, /Each worker creates one new Chrome tab/u);
    assert.match(instructions, /reuses only that tab/u);
    assert.match(instructions, /rozetka\.com\.ua, allo\.ua, comfy\.ua, foxtrot\.com\.ua in that order/u);
    assert.match(instructions, /Use prom\.ua only after no exact live product card was confirmed/u);
    const order = 'official manufacturer catalogue → official distributors → specialist online stores → Alibaba → AliExpress → 1688 → other international marketplaces';
    assert.ok(instructions.includes(order));
    const list = await rpc('tools/list', {}).expect(200);
    assert.deepEqual(list.body.result.tools.map((tool) => tool.name), [
      'mobile_trend_workspace', 'horoshop_photo_list_selections', 'horoshop_photo_workspace_snapshot',
      'horoshop_photo_selection', 'horoshop_photo_set_feeds', 'horoshop_photo_publish_feeds', 'horoshop_photo_feed_operations', 'horoshop_photo_submit_sources', 'horoshop_photo_start_search',
      'horoshop_photo_pause_search', 'horoshop_photo_report_search_progress', 'horoshop_photo_review_gallery',
      'horoshop_photo_claim_search_target', 'horoshop_photo_submit_search_result',
      'horoshop_photo_submit_manufacturer', 'horoshop_photo_get_reference', 'horoshop_photo_submit_illustration',
      'horoshop_photo_release_search_worker', 'horoshop_photo_finish_search',
      'horoshop_selections_list', 'horoshop_selections_options', 'horoshop_selections_preview',
      'horoshop_selections_get', 'horoshop_selections_create', 'horoshop_selections_update',
      'horoshop_selections_pin', 'horoshop_selections_share', 'horoshop_selections_delete', 'horoshop_selections_apply',
      'horoshop_parameters_list', 'horoshop_parameters_preview', 'horoshop_parameters_publish', 'horoshop_parameters_verify', 'horoshop_parameters_history',
      'horoshop_parameters_registry', 'horoshop_parameters_map', 'horoshop_parameters_dictionary', 'horoshop_parameters_audit',
      ...['start','status','claim','progress','submit','release','control','retry','review','preview'].map(name=>'horoshop_parameters_fill_'+name)
    ]);
    const registry = (await call('horoshop_parameters_registry', {})).data;
    const stamp = { generation: registry.generation, revision: registry.revision };
    const colors = registry.items.find((field) => field.key === 'color');
    assert.ok(colors);
    const dictInput = { name: 'MCP colors', options: [{ id: '8', label: 'Black', hex: '#000000' }] };
    const saved = await call('horoshop_parameters_dictionary', { ...stamp, ...dictInput });
    assert.equal(saved.data.count, 1);
    const entries = await call('horoshop_parameters_registry', { dictionary: dictInput.name });
    assert.deepEqual(entries.data.items, dictInput.options);
    assert.equal((await call('horoshop_parameters_dictionary', { ...stamp, ...dictInput })).data.code, 'PARAMETER_REGISTRY_STALE');
    const mapping = await call('horoshop_parameters_map', { ...stamp, revision: saved.data.revision,
      categoryIds: [''], template: colors.template || 'Example', fields: [
        { key: 'color', label: 'Колір', type: 'color', scope: 'variant', dictionary: dictInput.name }
      ] });
    if (colors.locked) assert.equal(mapping.data.code, 'PARAMETER_REGISTRY_LOCKED');
    else assert.equal(mapping.data.count, 1);
    const global = await call('horoshop_selections_create', { input: { name: 'MCP', entries: ['PHONE-1-BLACK'] } });
    assert.equal(global.data.mode, 'fixed', JSON.stringify(global.data));
    const globalId = global.data.id;
    assert.ok((await call('horoshop_selections_list', {})).data.items.some((item) => item.id === globalId && item.isNew));
    const details = await call('horoshop_selections_get', { selectionId: globalId, opened: true });
    assert.equal(details.data.items[0].modificationId, ids.black);
    assert.equal(details.data.isNew, false);
    const parameters = await call('horoshop_selections_apply', { selectionId: globalId, tool: 'parameters' });
    assert.equal(parameters.data.selectionId, globalId);
    assert.equal(parameters.data.modificationCount, 1);
    const values = await call('horoshop_parameters_list', { selectionId: globalId, live: false });
    assert.deepEqual(values.data.items.map((row) => row.modificationId), [ids.black]);
    assert.equal(values.data.items[0].fields[0].key, 'color');
    const { horoshopParameters } = await import('../src/modules/search/horoshop/parameters.service.js');
    const offer = { article: 'PHONE-1-BLACK', parent_article: 'PHONE-1', color: 'Black',
      characteristics: { size: { name: 'Розмір', value: null, is_modification: true } } };
    const writes = [];
    context.mock.method(horoshopParameters, 'clientFactory', () => ({
      authenticate: async () => 'mock',
      exportCatalog: async () => ({ products: [offer], nextOffset: null }),
      importCatalog: async (_token, records) => {
        writes.push(records);
        offer.characteristics.size.value = records[0].characteristics.size;
      }
    }));
    const live = await call('horoshop_parameters_list', { selectionId: globalId, live: true });
    const size = live.data.items[0].fields.find((field) => field.key === 'characteristics.size');
    assert.equal(size.value, '');
    assert.equal(size.kind, 'variant');
    const preview = await call('horoshop_parameters_preview', {
      selectionId: globalId, revision: parameters.data.revision, changes: [{
        productId: ids.phone, modificationId: ids.black, sku: offer.article, key: size.key, before: size.value, value: 'S'
      }]
    });
    assert.equal(preview.data.status, 'preview');
    assert.equal(writes.length, 0);
    const published = await call('horoshop_parameters_publish', { operationId: preview.data.operationId, confirm: true });
    assert.equal(published.data.status, 'sent');
    const checked = await call('horoshop_parameters_verify', { operationId: preview.data.operationId });
    assert.equal(checked.data.status, 'verified');
    assert.deepEqual(writes, [[{ article: offer.article, characteristics: { size: 'S' } }]]);
    const history = await call('horoshop_parameters_history', { selectionId: globalId });
    assert.equal(history.data.operations[0].operationId, preview.data.operationId);
    const projected = await call('horoshop_selections_apply', { selectionId: globalId, tool: 'feeds' });
    assert.deepEqual(projected.data.productIds, [ids.phone]);
    assert.equal(projected.data.partialProductCount, 1);
    assert.equal((await call('horoshop_selections_delete', { selectionId: globalId, revision: 1 })).data.deleted, true);
    const appTool = list.body.result.tools.find((tool) => tool.name === 'mobile_trend_workspace');
    assert.equal(appTool._meta.ui.resourceUri, 'ui://mobile-trend-workspace/workspace-v7');
    assert.deepEqual(appTool._meta['openai/ui'].entrypoints, [{ type: 'global' }, { type: 'thread' }]);
    const resources = await rpc('resources/list', {}).expect(200);
    assert.equal(resources.body.result.resources[0].uri, appTool._meta.ui.resourceUri);
    const appResource = await rpc('resources/read', { uri: appTool._meta.ui.resourceUri }).expect(200);
    assert.equal(appResource.body.result.contents[0].mimeType, 'text/html;profile=mcp-app');
    assert.ok(appResource.body.result.contents[0].text.includes('Mobile Trend Workspace'));
    const selectionList = await call('horoshop_photo_list_selections', {});
    assert.ok(selectionList.data.selections.some((row) => row.id === selection.id && row.itemCount === 1));
    assert.deepEqual((await horoshopPhotoMcpService.listSelections(randomUUID())).selections, []);
    const opened = await rpc('tools/call', { name: 'mobile_trend_workspace', arguments: { selectionId: selection.id } }).expect(200);
    assert.equal(opened.body.result.structuredContent.selectionId, selection.id);
    const dashboard = await call('mobile_trend_workspace', {view:'parameters'});
    assert.equal(dashboard.data.view, 'parameters');
    assert.equal((await call('mobile_trend_workspace', {view:'parameters', selectionId:selection.id})).data.code, 'WORKSPACE_VIEW');
    const snapshot = await rpc('tools/call', { name: 'horoshop_photo_workspace_snapshot', arguments: { selectionId: selection.id } }).expect(200);
    assert.equal(snapshot.body.result._meta.selection.targets[0].modificationId, ids.black);
    assert.equal(JSON.parse(snapshot.body.result.content[0].text).total, 1);
    const claimTool = list.body.result.tools.find((tool) => tool.name === 'horoshop_photo_claim_search_target');
    assert.match(claimTool.description, /Google through Codex Browser Use in Chrome/u);
    assert.match(claimTool.description, /reuse your own Chrome tab/u);
    assert.ok(claimTool.description.includes(order));
    const referenceTool = list.body.result.tools.find((tool) => tool.name === 'horoshop_photo_submit_manufacturer');
    assert.ok(referenceTool.description.includes(order));
    assert.match(referenceTool.description, /brand and model, any explicit manufacturer part number, colour, power, current, port count/u);
    assert.match(instructions, /target.searchQuery/u);
    assert.match(instructions, /simplify to brand plus model/u);
    assert.match(instructions, /Never require the internal Horoshop SKU/u);
    assert.match(instructions, /Do not invent a cable requirement/u);
    assert.match(claimTool.description, /recheck by a different subagent/u);
    assert.match(claimTool.description, /workers 1–8 help worker 9/u);
    assert.equal(referenceTool.inputSchema.properties.worker.maximum, 9);
    assert.ok(referenceTool.inputSchema.required.includes('checkedSources'));
    assert.deepEqual(referenceTool.inputSchema.properties.checkedSources.items.enum, expectedReferencePriority);
    const submitTool = list.body.result.tools.find((tool) => tool.name === 'horoshop_photo_submit_search_result');
    assert.match(submitTool.description, /If submitting Prom or null, explain which priority stores were checked/u);
    const target = { productId: ids.phone, modificationId: ids.black, reason: 'Exact variant and colour' };
    const selectionPage = (await read()).data;
    assert.equal(selectionPage.targets[0].searchQuery, selectionPage.targets[0].title);
    assert.equal(selectionPage.targets[0].status, 'needs_source');
    assert.deepEqual(selectionPage.sourceDomains, ['rozetka.com.ua', 'allo.ua', 'comfy.ua', 'foxtrot.com.ua', 'prom.ua']);
    await assert.rejects(() => horoshopPhotoMcpService.selection(randomUUID(), selection.id), { status: 404 });
    const submit = (sourceUrl, input = target) => call('horoshop_photo_submit_sources', { selectionId: selection.id, sources: [{ ...input, sourceUrl }] });
    assert.equal((await submit('https://comfy.ua.example/fake')).error, true);
    assert.equal((await submit('https://comfy.ua/phone-black.html', { ...target, modificationId: ids.blue })).error, true);
    assert.equal((await submit(rozetkaCategory)).data.code, 'PHOTO_MCP_INVALID_PRODUCT_PAGE');
    assert.equal((await submit(deletedRozetkaProduct)).data.code, 'PHOTO_MCP_INVALID_PRODUCT_PAGE');
    assert.equal((await read()).data.targets[0].status, 'needs_source');
    const queued = await submit('https://comfy.ua/phone-black.html');
    assert.equal(queued.data.targets[0].status, 'queued');
    const id = queued.data.targets[0].runId;
    assert.equal((await submit('https://comfy.ua/phone-black.html')).data.targets[0].runId, id);

    const pairing = await desktopService.createPairing(ids.admin);
    const claimed = await desktopService.claimPairing({ code: pairing.manualCode, deviceName: 'Codex preview test' });
    device = await desktopService.authenticate(claimed.accessToken);
    let job = await desktopService.claimJob(device, id);
    assert.equal(job.codexSource.sourceUrl, 'https://comfy.ua/phone-black.html');
    assert.equal((await read()).data.targets[0].status, 'parsing');
    await desktopService.heartbeat(device, id, { phase: 'photo_review', current: 2, total: 3 });
    const review = (await read()).data.targets[0];
    assert.equal(review.status, 'ready_for_review');
    assert.equal(review.previewCount, 2);
    assert.equal(review.previewErrorCount, 1);
    assert.equal((await photoService.selection(selection.id)).products[0].modifications[0].draft.assets.length, 0);
    const thumb = await sharp({ create: { width: 240, height: 180, channels: 3, background: 'red' } }).webp().toBuffer();
    const previewInput = {
      sourceKind: 'store', sourceUrl: job.codexSource.sourceUrl, total: 3,
      images: [{ data: thumb.toString('base64'), width: 800, height: 600 }, { data: thumb.toString('base64'), width: 800, height: 600 }]
    };
    const previewEndpoint = `/api/desktop/photo-parser/jobs/${id}/previews`;
    const putPreviews = (input) => request(app).put(previewEndpoint)
      .set('Authorization', `Bearer ${claimed.accessToken}`).send(input);
    await putPreviews({ ...previewInput, sourceUrl: 'https://comfy.ua/other.html' }).expect(409);
    await putPreviews({ ...previewInput, images: [{ data: 'YWJj', width: 800, height: 600 }] }).expect(422);
    await putPreviews(previewInput).expect(200);
    assert.ok((await read()).data.targets[0].reviewPreviewUpdatedAt);
    const galleryTool = () => rpc('tools/call', { name: 'horoshop_photo_review_gallery', arguments: { selectionId: selection.id, runId: id } }).expect(200);
    const gallery = (await galleryTool()).body.result;
    assert.equal(gallery.structuredContent.count, 2);
    assert.equal(gallery._meta.gallery.images.length, 2);
    assert.equal((await sharp(Buffer.from(gallery._meta.gallery.images[0].data, 'base64')).metadata()).width, 240);
    assert.equal(JSON.parse(gallery.content[0].text).images, undefined);
    await assert.rejects(() => horoshopPhotoMcpService.reviewGallery(randomUUID(), selection.id, id), { status: 404 });
    assert.equal((await call('horoshop_photo_review_gallery', { selectionId: selection.id, runId: randomUUID() })).error, true);
    await desktopService.saveSource(device, id, { sourceUrl: 'https://comfy.ua/other-black.html' });
    assert.equal((await read()).data.targets[0].status, 'parsing');
    assert.equal((await galleryTool()).body.result.structuredContent.count, 0);
    await desktopService.saveSource(device, id, { sourceUrl: previewInput.sourceUrl });
    await putPreviews(previewInput).expect(200);

    await desktopService.failJob(device, id, { message: 'Wrong colour' });
    assert.equal((await galleryTool()).body.result.structuredContent.count, 0);
    assert.equal((await pool.query('SELECT run_id FROM search_horoshop_photo_review_previews WHERE run_id = $1', [id])).rowCount, 0);
    assert.equal((await read()).data.targets[0].status, 'needs_attention');
    assert.deepEqual((await submit('https://comfy.ua/phone-black.html')).data.updated, []);
    await submit('https://allo.ua/ua/phones/other-black.html');
    job = await desktopService.claimJob(device, id);
    assert.equal(job.codexSource.sourceUrl, 'https://allo.ua/ua/phones/other-black.html');
    const source = { sourceUrl: job.codexSource.sourceUrl, adapterId: 'allo' };
    await desktopService.saveSource(device, id, source);
    const discarded = await sharp({ create: { width: 800, height: 800, channels: 3, background: 'red' } }).webp().toBuffer();
    await desktopService.uploadAsset(device, id, { buffer: discarded, sourceUrl: 'https://allo.ua/red.webp', sortOrder: 1 });
    // The first transfer stopped before completion. Retry with only the first image checked.
    await desktopService.claimJob(device, id);
    await desktopService.saveSource(device, id, source);
    const buffer = await sharp({ create: { width: 800, height: 800, channels: 3, background: '#ab34ee' } }).webp().toBuffer();
    await desktopService.uploadAsset(device, id, { buffer, sourceUrl: 'https://allo.ua/black.webp', sortOrder: 0, originalName: 'black.webp' });
    const completed = await desktopService.completeJob(device, id, { ...source, foundCount: 2 });
    assert.deepEqual(completed, { status: 'success', foundCount: 2, savedCount: 1, errors: [] });
    const finalized = await pool.query('SELECT adapter_id, codex_source FROM search_horoshop_photo_runs WHERE id = $1', [id]);
    assert.equal(finalized.rows[0].adapter_id, 'allo');
    assert.equal(finalized.rows[0].codex_source.sourceUrl, source.sourceUrl);
    assert.equal((await read()).data.targets[0].status, 'transferred');
    const draft = (await photoService.selection(selection.id)).products[0].modifications[0].draft;
    assert.deepEqual(draft.assets.map((asset) => asset.sourceUrl), ['https://allo.ua/black.webp']);
    assert.equal(draft.publishStatus, 'draft');
  } finally {
    if (device) await desktopService.revokeDevice(device.userId, device.id);
    await photoService.deleteSelection(selection.id);
    await horoshopPhotoMcpService.revokeToken(ids.admin);
  }
  await rpc('tools/list', {}).expect(401);
});

test('Codex OAuth discovers the MCP server, consents through Workspace, exchanges PKCE codes, rotates and revokes access', async () => {
  const cookie = `${env.COOKIE_NAME}=${createAccessToken({ id: ids.admin, role: 'admin' })}`;
  const mcp = (token) => {
    const call = request(app).post('/mcp').set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };
  const challengeResponse = await mcp().expect(401);
  assert.match(challengeResponse.headers['www-authenticate'], /resource_metadata=/u);
  const metadata = await request(app).get('/.well-known/oauth-protected-resource/mcp').expect(200);
  assert.equal(metadata.body.resource, photoMcpResource);
  assert.deepEqual(metadata.body.authorization_servers, [photoMcpIssuer]);
  assert.deepEqual(metadata.body.scopes_supported, [photoMcpScope]);
  const discovery = await request(app).get('/.well-known/oauth-authorization-server').expect(200);
  assert.deepEqual(discovery.body.code_challenge_methods_supported, ['S256']);
  assert.deepEqual(discovery.body.token_endpoint_auth_methods_supported, ['none']);
  const pathOf = (field) => new URL(discovery.body[field]).pathname;
  const callback = 'http://127.0.0.1:48291/callback/codex-test';
  const registration = {
    client_name: 'Codex', redirect_uris: ['http://127.0.0.1/callback/codex-test'],
    token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code']
  };
  await request(app).post(pathOf('registration_endpoint'))
    .send({ ...registration, redirect_uris: ['https://untrusted.example/callback'] }).expect(400);
  const registered = await request(app).post(pathOf('registration_endpoint')).send(registration).expect(201);
  const clientId = registered.body.client_id;
  assert.equal(registered.body.token_endpoint_auth_method, 'none');
  assert.equal(registered.body.client_secret, undefined);
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(32).toString('base64url');
  const authorizeInput = {
    client_id: clientId, redirect_uri: callback, response_type: 'code',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    state, resource: photoMcpResource, scope: photoMcpScope
  };
  const authorize = (input = {}) => request(app).get(pathOf('authorization_endpoint')).query({ ...authorizeInput, ...input });
  const token = (input) => request(app).post(pathOf('token_endpoint')).type('form').send({ client_id: clientId, resource: photoMcpResource, ...input });
  const decide = (id, approved, origin = photoMcpIssuer) => request(app).post(`/api/mcp/authorization/${id}`)
    .set('Cookie', cookie).set('Origin', origin).send({ approved });
  async function beginConsent() {
    const authorized = await authorize().expect(302);
    assert.match(authorized.headers.location, /^\/mcp-connect\/[0-9a-f-]+$/u);
    return authorized.headers.location.split('/').at(-1);
  }
  async function consentCode() {
    const id = await beginConsent();
    const decision = await decide(id, true).expect(200);
    const url = new URL(decision.body.data.redirectUrl);
    assert.equal(url.origin, new URL(callback).origin);
    assert.equal(url.pathname, new URL(callback).pathname);
    assert.equal(url.searchParams.get('state'), state);
    assert.equal(url.searchParams.has('access_token'), false);
    return { id, code: url.searchParams.get('code') };
  }
  try {
    await authorize({ redirect_uri: 'http://127.0.0.1:48291/other' }).expect(400);
    const wrongResource = await authorize({ resource: 'https://other.example/mcp' }).expect(302);
    assert.equal(new URL(wrongResource.headers.location).searchParams.get('error'), 'invalid_target');
    const first = await beginConsent();
    await request(app).get(`/api/mcp/authorization/${first}`).expect(401);
    const details = await request(app).get(`/api/mcp/authorization/${first}`).set('Cookie', cookie).expect(200);
    assert.equal(details.body.data.clientName, 'Codex');
    assert.equal(details.body.data.redirectUri, callback);
    assert.equal(details.body.data.code_challenge, undefined);
    await decide(first, true, 'https://untrusted.example').expect(403);
    const approved = await decide(first, true).expect(200);
    const redirect = new URL(approved.body.data.redirectUrl);
    assert.equal(redirect.searchParams.get('state'), state);
    assert.equal(redirect.searchParams.has('access_token'), false);
    await decide(first, true).expect(410);

    const exchange = {
      grant_type: 'authorization_code', code: redirect.searchParams.get('code'),
      redirect_uri: callback, code_verifier: verifier
    };
    await token({ ...exchange, code_verifier: 'a'.repeat(43) }).expect(400);
    await token({ ...exchange, redirect_uri: 'http://127.0.0.1:9999/callback/codex-test' }).expect(400);
    await token({ ...exchange, resource: 'https://other.example/mcp' }).expect(400);
    const issued = (await token(exchange).expect(200)).body;
    assert.equal(issued.token_type, 'Bearer');
    assert.equal(issued.scope, photoMcpScope);
    assert.equal(issued.expires_in, 3600);
    await token(exchange).expect(400);
    await mcp(issued.access_token).expect(200);
    await mcp(issued.refresh_token).expect(401);
    const connections = await request(app).get('/api/search/horoshop/photos/mcp/oauth/connections').set('Cookie', cookie).expect(200);
    assert.equal(connections.body.data.length, 1);
    assert.equal(connections.body.data[0].clientName, 'Codex');
    assert.equal(connections.body.data[0].access_hash, undefined);

    const refreshed = (await token({ grant_type: 'refresh_token', refresh_token: issued.refresh_token }).expect(200)).body;
    assert.notEqual(refreshed.access_token, issued.access_token);
    assert.notEqual(refreshed.refresh_token, issued.refresh_token);
    await mcp(issued.access_token).expect(401);
    await mcp(refreshed.access_token).expect(200);
    await token({ grant_type: 'refresh_token', refresh_token: issued.refresh_token }).expect(400);
    await mcp(refreshed.access_token).expect(401);

    const denied = await decide(await beginConsent(), false).expect(200);
    assert.equal(new URL(denied.body.data.redirectUrl).searchParams.get('error'), 'access_denied');
    assert.equal(new URL(denied.body.data.redirectUrl).searchParams.get('state'), state);

    const second = await consentCode();
    const exchanges = await Promise.all([
      token({ ...exchange, code: second.code }),
      token({ ...exchange, code: second.code })
    ]);
    assert.deepEqual(exchanges.map((response) => response.status).sort(), [200, 400]);
    const again = exchanges.find((response) => response.status === 200).body;
    const active = await request(app).get('/api/search/horoshop/photos/mcp/oauth/connections').set('Cookie', cookie).expect(200);
    assert.equal(active.body.data.length, 1);
    await request(app).delete(`/api/search/horoshop/photos/mcp/oauth/connections/${active.body.data[0].id}`)
      .set('Cookie', cookie).expect(204);
    await mcp(again.access_token).expect(401);
    await token({ grant_type: 'refresh_token', refresh_token: again.refresh_token }).expect(400);

    const third = await consentCode();
    const final = (await token({ ...exchange, code: third.code }).expect(200)).body;
    await pool.query("UPDATE users SET status = 'pending' WHERE id = $1", [ids.admin]);
    try {
      await mcp(final.access_token).expect(401);
      await token({ grant_type: 'refresh_token', refresh_token: final.refresh_token }).expect(400);
    } finally {
      await pool.query("UPDATE users SET status = 'approved' WHERE id = $1", [ids.admin]);
    }
    await request(app).post(pathOf('revocation_endpoint')).type('form')
      .send({ client_id: clientId, token: final.refresh_token, token_type_hint: 'refresh_token' }).expect(200);
    await mcp(final.access_token).expect(401);
  } finally {
    await pool.query('DELETE FROM search_horoshop_photo_mcp_oauth_clients WHERE id = $1', [clientId]);
  }
});

test('photo search ignores packaging notes while retaining model and bundle details', () => {
  const title = 'МЗП ZTE 33W (1 Type-C) + Кабель Type-C to Type-C White';
  for (const note of ['(Тех.Пак)', '( тех. пак. )', '[ТЕХ-ПАК]', '(Технічне пакування)', '(тех. упак.)',
    'техпак ', 'Тех. упаковка ', '(техническая упаковка)', '(Tech Pack)']) {
    assert.equal(photoSearchQuery(note + title), title);
    assert.equal(photoSearchQuery(title + ' ' + note), title);
  }
  assert.equal(photoSearchQuery('Hoco (Тех.Пак) C147A (EU) (20W) + Type-C'), 'Hoco C147A (EU) (20W) + Type-C');
  assert.equal(photoSearchQuery('Proove Silicone Power 2 (Black) 30W'), 'Proove Silicone Power 2 (Black) 30W');
  assert.equal(photoSearchQuery('Супертехпак  (2USB)   White'), 'Супертехпак (2USB) White');
  assert.equal(photoSearchQuery('  (Тех.Пак)  '), '');
});

test('independent store rechecks recover matches and spare workers share only verified fallback work', async (context) => {
  mockProductPages(context);
  const photos = new HoroshopPhotoService({ databasePool: pool });
  const fixture = await createPublicationFixture(photos, 3);
  const id = fixture.selection.id;
  const user = ids.admin;
  const service = horoshopPhotoMcpService;
  const search = service.search;
  const title = '(Тех.Пак)МЗП Example C147A (EU) White';
  const image = await sharp({ create: { width: 420, height: 420, channels: 3, background: 'black' } }).png().toBuffer();
  context.mock.method(service, 'downloadReference', async () => image);
  try {
    await pool.query('UPDATE search_horoshop_modifications SET titles = $1::jsonb WHERE product_id = $2',
      [JSON.stringify({ uk: title }), fixture.productId]);
    const { id: searchId } = await search.start(user, id, 10);
    const claim = (worker) => search.claim(user, id, searchId, worker);
    const submit = (worker, task, sourceUrl = null) => search.submit(user, id, searchId, worker, task.claimId,
      { sourceUrl, reason: sourceUrl ? 'Confirmed variant' : 'No clean image in the five stores' });
    const [one, two, three] = await Promise.all([1, 2, 3].map(claim));
    assert.equal(one.target.title, title);
    assert.equal(one.target.searchQuery, 'МЗП Example C147A (EU) White');
    const first = await submit(1, one);
    assert.equal(first.nextStage, 'recheck');
    assert.deepEqual(await submit(1, one), first);
    assert.equal((await claim(1)).status, 'idle');
    assert.equal((await claim(9)).status, 'idle');
    const progress = await service.selection(user, id);
    const waiting = progress.targets.find((item) => item.modificationId === one.target.modificationId);
    assert.equal(waiting.status, 'needs_source');
    assert.equal(waiting.searchAttempts, 0);
    assert.equal(waiting.recheckExcludedWorker, 1);
    await submit(2, two);
    await submit(3, three);
    assert.equal((await search.start(user, id, 10)).recheckCount, 3);
    const match = await claim(2);
    assert.equal(match.target.modificationId, one.target.modificationId);
    assert.equal((await submit(2, match, 'https://comfy.ua/example-white.html')).targetStatus, 'queued');
    const second = await claim(3);
    assert.equal(second.target.modificationId, two.target.modificationId);
    assert.equal((await submit(3, second)).nextStage, 'manufacturer');
    const third = await claim(1);
    assert.equal(third.role, 'recheck');
    assert.equal((await submit(1, third)).nextStage, 'manufacturer');

    const helper = await claim(4);
    assert.equal(helper.role, 'manufacturer');
    assert.deepEqual(helper.referencePriority, expectedReferencePriority);
    assert.equal((await claim(4)).claimId, helper.claimId);
    await assert.rejects(submit(4, helper), { code: 'PHOTO_MCP_SEARCH_CLAIM_INVALID' });
    const researcher = await claim(9);
    assert.notEqual(researcher.target.modificationId, helper.target.modificationId);
    const active = await search.finish(user, id, searchId);
    assert.equal(active.recheckCount, 0);
    assert.equal(active.manufacturerCount, 2);
    assert.equal(active.workers[3].role, 'manufacturer');
    assert.equal((await claim(5)).status, 'idle');
    const ref = { selectionId: id, searchId, worker: 4, claimId: helper.claimId, checkedSources: ['manufacturer'],
      catalogUrl: 'https://example.org/product', imageUrl: 'https://example.org/image.png', reason: 'Same model' };
    await search.release(user, id, searchId, 4);
    const replacement = await claim(5);
    assert.equal(replacement.target.modificationId, helper.target.modificationId);
    await assert.rejects(search.manufacturer(user, ref), { code: 'PHOTO_MCP_SEARCH_CLAIM_INVALID' });
    const accepted = await search.manufacturer(user, { ...ref, worker: 5, claimId: replacement.claimId });
    assert.equal(accepted.nextStage, 'illustrator');
    assert.equal((await claim(5)).status, 'idle');
    assert.equal((await claim(10)).target.modificationId, helper.target.modificationId);
  } finally {
    await removePublicationFixture(fixture);
  }
});

test('an old unclaimed store miss is rechecked once on resume and failed sources cannot loop', async (context) => {
  mockProductPages(context);
  const { photoService } = createDesktopHarness();
  const { id } = await photoService.createSelection({ name: 'Resume previous session', entries: ['PHONE-1-BLACK'], userId: ids.admin });
  const search = horoshopPhotoMcpService.search;
  try {
    const { id: searchId } = await search.start(ids.admin, id, 10);
    const claim = (worker) => search.claim(ids.admin, id, searchId, worker);
    const prior = await claim(1);
    const { rows: [{ state }] } = await pool.query('SELECT state FROM search_horoshop_photo_mcp_searches WHERE selection_id = $1', [id]);
    const task = Object.values(state.tasks)[0];
    Object.assign(task, { stage: 'manufacturer', status: 'pending', claim: null, attempts: 1,
      receipt: { claimId: prior.claimId, worker: 1, accepted: true, nextStage: 'manufacturer', sourceUrl: null } });
    await pool.query('UPDATE search_horoshop_photo_mcp_searches SET state = $1::jsonb WHERE selection_id = $2', [JSON.stringify(state), id]);
    assert.equal((await search.start(ids.admin, id, 10)).recheckCount, 1);
    assert.equal((await claim(9)).status, 'idle');
    assert.equal((await claim(1)).status, 'idle');
    const reviewer = await claim(2);
    assert.equal(reviewer.role, 'recheck');
    const miss = await search.submit(ids.admin, id, searchId, 2, reviewer.claimId, { sourceUrl: null, reason: 'Checked alternate names' });
    assert.equal(miss.nextStage, 'manufacturer');
    const resumed = await search.start(ids.admin, id, 10);
    assert.equal(resumed.recheckCount, 0);
    assert.equal(resumed.manufacturerCount, 1);
    assert.equal((await claim(9)).role, 'manufacturer');
  } finally {
    await photoService.deleteSelection(id);
  }
});

test('the final parser retry requires a different worker and retains the three-source limit', async (context) => {
  mockProductPages(context);
  const { photoService } = createDesktopHarness();
  const { id } = await photoService.createSelection({ name: 'Repeated rejects', entries: ['PHONE-1-BLACK'], userId: ids.admin });
  const service = horoshopPhotoMcpService;
  try {
    const { id: searchId } = await service.search.start(ids.admin, id, 10);
    const claim = (worker) => service.search.claim(ids.admin, id, searchId, worker);
    for (let i = 1; i <= 3; i += 1) {
      const worker = i === 3 ? 2 : 1;
      if (i === 3) assert.equal((await claim(1)).status, 'idle');
      const item = await claim(worker);
      assert.equal(item.role, i === 3 ? 'recheck' : 'marketplace');
      assert.equal(item.attemptedSources.length, i - 1);
      await service.search.submit(ids.admin, id, searchId, worker, item.claimId, {
        sourceUrl: `https://comfy.ua/example-black-${i}.html`, reason: 'Confirmed variant'
      });
      const [target] = (await service.selection(ids.admin, id)).targets;
      await pool.query("UPDATE search_horoshop_photo_runs SET status = 'failed', error_message = 'No valid preview' WHERE id = $1",
        [target.runId]);
    }
    const progress = await service.search.finish(ids.admin, id, searchId);
    assert.equal(progress.manufacturerCount, 1);
    assert.equal(progress.recheckCount, 0);
    assert.equal((await claim(9)).attemptedSources.length, 3);
  } finally {
    await photoService.deleteSelection(id);
  }
});

test('reference priority accepts each tier in order and rejects skipped or mislabelled platforms', () => {
  const cards = [
    'https://maker.example/phone', 'https://distributor.example/phone', 'https://shop.example/phone',
    'https://www.alibaba.com/product-detail/123.html', 'https://www.aliexpress.com/item/123.html',
    'https://detail.1688.com/offer/123.html', 'https://market.example/phone'
  ];
  for (const [index, card] of cards.entries()) {
    assert.doesNotThrow(() => checkReferencePriority(card, expectedReferencePriority.slice(0, index + 1)));
  }
  for (const sources of [[], ['official_distributor'], ['manufacturer', 'manufacturer'], ['manufacturer', 'specialist_store']]) {
    assert.throws(() => checkReferencePriority(cards[2], sources), { code: 'PHOTO_MCP_REFERENCE_PRIORITY' });
  }
  assert.throws(() => checkReferencePriority('https://alibaba.com.example/item', expectedReferencePriority.slice(0, 4)),
    { code: 'PHOTO_MCP_REFERENCE_DOMAIN' });
  assert.throws(() => checkReferencePriority(cards[5], expectedReferencePriority), { code: 'PHOTO_MCP_REFERENCE_DOMAIN' });
});

test('MCP routes an unsuitable store result through extended search and the illustrator into leased desktop review', async (context) => {
  const { photoService, desktopService } = createDesktopHarness();
  desktopService.ensureTargetFolder = async () => ({ id: null });
  const { id: selectionId } = await photoService.createSelection({ name: 'Manufacturer', entries: ['PHONE-1-BLUE'], userId: ids.admin });
  const token = await horoshopPhotoMcpService.issueToken(ids.admin);
  const reference = await sharp({ create: { width: 500, height: 500, channels: 3, background: 'blue' } }).png().toBuffer();
  context.mock.method(horoshopPhotoMcpService, 'downloadReference', async () => reference);
  const imageBase64 = (await sharp(randomBytes(600 * 600 * 3), { raw: { width: 600, height: 600, channels: 3 } })
    .extend({ top: 60, bottom: 60, left: 60, right: 60, background: 'white' })
    .png().toBuffer()).toString('base64');
  const call = async (name, input = {}, fails = false) => {
    const { body } = await request(app).post('/mcp')
      .set('Authorization', `Bearer ${token.token}`).set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: randomUUID(), method: 'tools/call',
        params: { name: `horoshop_photo_${name}`, arguments: { selectionId, ...input } } }).expect(200);
    const block = body.result.content[0];
    assert.equal(Boolean(body.result.isError), fails, block.text);
    return block.type === 'image' ? Buffer.from(block.data, 'base64') : JSON.parse(block.text);
  };
  let device;
  try {
    const { id: searchId, workers } = await call('start_search', { workerLimit: 10 });
    assert.deepEqual(workers.slice(8).map((worker) => worker.role), ['manufacturer', 'illustrator']);
    const claim = (worker) => call('claim_search_target', { worker, searchId });
    const store = await claim(1);
    assert.equal((await claim(9)).status, 'idle');
    assert.equal((await claim(10)).status, 'idle');
    const result = await call('submit_search_result', { searchId, worker: 1, claimId: store.claimId,
      sourceUrl: null, reason: 'Only packaging after checking five stores' });
    assert.equal(result.nextStage, 'recheck');
    assert.equal((await claim(1)).status, 'idle');
    assert.equal((await claim(9)).status, 'idle');
    assert.equal((await call('finish_search', { searchId })).recheckCount, 1);
    const review = await claim(2);
    assert.equal(review.role, 'recheck');
    assert.equal(review.recheckExcludedWorker, 1);
    assert.equal(review.target.modificationId, store.target.modificationId);
    const second = await call('submit_search_result', { searchId, worker: 2, claimId: review.claimId,
      sourceUrl: null, reason: 'Independently checked the model and variants. Only packaged photos.' });
    assert.equal(second.nextStage, 'manufacturer');
    assert.equal((await claim(2)).status, 'idle');
    assert.equal((await call('finish_search', { searchId })).manufacturerCount, 1);
    const manufacturer = await claim(9);
    assert.deepEqual(manufacturer.referencePriority, expectedReferencePriority);
    const catalog = { searchId, worker: 9, claimId: manufacturer.claimId, catalogUrl: 'https://www.aliexpress.com/item/123.html',
      checkedSources: manufacturer.referencePriority.slice(0, 5), imageUrl: 'https://cdn.example/blue.png',
      reason: 'Exact model, colour and SKU. Earlier sources only show the box.' };
    assert.equal((await call('submit_manufacturer', { ...catalog, checkedSources: ['manufacturer', 'aliexpress'] }, true)).code,
      'PHOTO_MCP_REFERENCE_PRIORITY');
    assert.equal((await call('submit_manufacturer', { ...catalog, checkedSources: ['manufacturer'] }, true)).code,
      'PHOTO_MCP_REFERENCE_DOMAIN');
    assert.equal((await call('submit_manufacturer', { ...catalog, catalogUrl: null, imageUrl: null }, true)).code,
      'PHOTO_MCP_REFERENCE_PRIORITY');
    assert.equal((await call('submit_manufacturer', { ...catalog, catalogUrl: 'https://prom.ua/item' }, true)).code,
      'PHOTO_MCP_MANUFACTURER_INVALID');
    for (const imageUrl of ['http://example.com/a', 'https://127.0.0.1/file', 'https://[::1]/file', 'https://prom.ua/item']) {
      await call('submit_manufacturer', { ...catalog, imageUrl }, true);
    }
    const accepted = await call('submit_manufacturer', catalog);
    assert.equal(accepted.nextStage, 'illustrator');
    assert.deepEqual(accepted.checkedSources, catalog.checkedSources);
    assert.deepEqual(await call('submit_manufacturer', catalog), accepted);
    assert.equal((await call('selection')).search.illustratorCount, 1);
    const first = await claim(10);
    await call('release_search_worker', { searchId, worker: 10 });
    await call('get_reference', { searchId, worker: 10, claimId: first.claimId }, true);
    const editor = await claim(10);
    assert.equal(editor.reference.id, first.reference.id);
    assert.equal(editor.reference.source, 'aliexpress');
    const actor = { searchId, worker: 10, claimId: editor.claimId };
    await call('submit_illustration', { ...actor, referenceId: editor.reference.id, reason: 'Missing original', imageBase64 }, true);
    const original = await call('get_reference', actor);
    assert.equal(createHash('sha256').update(original).digest('hex'), editor.reference.sha256);
    const edited = { ...actor, referenceId: editor.reference.id, reason: 'White background, exact accessories', imageBase64 };
    await call('submit_illustration', { ...edited, referenceId: randomUUID() }, true);
    await call('submit_illustration', { ...edited, imageBase64: 'YWJj' }, true);
    await call('submit_illustration', { ...edited, imageBase64: reference.toString('base64') }, true);
    await call('submit_illustration', { ...edited, imageBase64: original.toString('base64') }, true);
    const receipt = await call('submit_illustration', edited);
    assert.equal(receipt.targetStatus, 'queued');
    assert.deepEqual(await call('submit_illustration', edited), receipt);
    assert.equal((await call('finish_search', { searchId })).status, 'waiting_for_parser');
    const target = (await call('selection')).targets[0];
    assert.equal(target.sourceKind, 'generated');
    assert.equal(target.status, 'queued');
    const generatedGallery = await horoshopPhotoMcpService.reviewGallery(ids.admin, selectionId, target.runId);
    assert.equal(generatedGallery.gallery.sourceKind, 'generated');
    assert.equal(generatedGallery.gallery.images.length, 1);
    assert.ok(generatedGallery.gallery.reference);
    assert.ok((await sharp(Buffer.from(generatedGallery.gallery.images[0].data, 'base64')).metadata()).width <= 320);
    const pairing = await desktopService.createPairing(ids.admin);
    const paired = await desktopService.claimPairing({ code: pairing.manualCode, deviceName: 'Illustration test' });
    device = await desktopService.authenticate(paired.accessToken);
    const id = target.runId;
    const download = (kind, fileId = receipt.illustrationId) => request(app)
      .get(`/api/desktop/photo-parser/jobs/${id}/illustrations/${fileId}/${kind}`)
      .set('Authorization', `Bearer ${paired.accessToken}`);
    await download('reference').expect(409);
    const job = await desktopService.claimJob(device, id);
    assert.equal(job.codexSource.sourceUrl, catalog.catalogUrl);
    assert.equal(job.codexSource.referenceSource, 'aliexpress');
    await download('reference', randomUUID()).expect(404);
    assert.deepEqual((await download('reference').expect(200)).body, original);
    const buffer = (await download('generated').expect('Content-Type', /image\/webp/u).expect(200)).body;
    assert.equal(createHash('sha256').update(buffer).digest('hex'), job.codexSource.generatedSha256);
    await desktopService.heartbeat(device, id, { phase: 'photo_review', current: 1, total: 1 });
    assert.equal((await call('finish_search', { searchId })).readyCount, 1);
    const draft = async () => (await photoService.selection(selectionId)).products[0].modifications[0].draft;
    assert.equal((await draft()).assets.length, 0);
    await desktopService.uploadAsset(device, id, { buffer, sourceUrl: catalog.catalogUrl, sortOrder: 0, originalName: 'approved.webp' });
    await desktopService.completeJob(device, id, { sourceUrl: catalog.catalogUrl, adapterId: 'codex-generated', foundCount: 1 });
    assert.equal((await draft()).assets.length, 1);
    assert.equal((await draft()).publishStatus, 'draft');
    assert.equal((await pool.query('SELECT id FROM search_horoshop_photo_illustrations WHERE run_id = $1', [id])).rowCount, 0);
  } finally {
    if (device) await desktopService.revokeDevice(device.userId, device.id);
    await photoService.deleteSelection(selectionId);
    await horoshopPhotoMcpService.revokeToken(ids.admin);
  }
});

test('a manual manufacturer request survives a completed search and retries only with a new reference', async (context) => {
  mockProductPages(context);
  const { photoService, desktopService } = createDesktopHarness();
  const service = horoshopPhotoMcpService;
  const user = ids.admin;
  const { id } = await photoService.createSelection({ name: 'Manual fallback', entries: ['PHONE-1-BLACK'], userId: user });
  const image = await sharp({ create: { width: 420, height: 420, channels: 3, background: 'black' } }).png().toBuffer();
  context.mock.method(service, 'downloadReference', async () => image);
  let device;
  try {
    const first = await service.search.start(user, id, 10);
    const store = await service.search.claim(user, id, first.id, 1);
    await service.search.submit(user, id, first.id, 1, store.claimId, {
      sourceUrl: 'https://comfy.ua/phone-black.html', reason: 'Exact model'
    });
    const run = (await service.selection(user, id)).targets[0].runId;
    const pairing = await desktopService.createPairing(user);
    const paired = await desktopService.claimPairing({ code: pairing.manualCode, deviceName: 'Manufacturer request' });
    device = await desktopService.authenticate(paired.accessToken);
    await desktopService.claimJob(device, run);
    await desktopService.heartbeat(device, run, { phase: 'photo_review', current: 1, total: 1 });
    assert.equal((await service.search.finish(user, id, first.id)).status, 'completed');
    await desktopService.failJob(device, run, { message: 'Box only', errors: [{ stage: 'manufacturer', message: 'Box only' }] });
    const next = await service.search.start(user, id, 10);
    assert.equal(next.manufacturerCount, 1);
    assert.equal((await service.search.claim(user, id, next.id, 1)).status, 'idle');
    const claim = (worker) => service.search.claim(user, id, next.id, worker);
    const catalog = { selectionId: id, searchId: next.id, claimId: (await claim(9)).claimId, worker: 9,
      checkedSources: ['manufacturer'], catalogUrl: 'https://maker.example/phone', imageUrl: 'https://maker.example/front.png', reason: 'Exact model' };
    await service.search.manufacturer(user, catalog);
    const edit = await claim(10);
    const declined = await service.search.illustrate(user, { selectionId: id, searchId: next.id, claimId: edit.claimId,
      referenceId: edit.reference.id, worker: 10, imageBase64: null, reason: 'Ports obscured' });
    assert.equal(declined.retryManufacturer, true);
    const retry = await claim(9);
    assert.deepEqual(retry.attemptedReferences, [catalog.imageUrl]);
    await assert.rejects(service.search.manufacturer(user, { ...catalog, claimId: retry.claimId }), { code: 'PHOTO_MCP_SEARCH_SOURCE_REPEATED' });
    await service.search.manufacturer(user, { ...catalog, claimId: retry.claimId, catalogUrl: null, imageUrl: null,
      checkedSources: retry.referencePriority, reason: 'No alternate photo' });
    const finished = await service.search.finish(user, id, next.id);
    assert.equal(finished.status, 'completed');
    assert.equal(finished.notFoundCount, 1);
    assert.equal((await pool.query('SELECT id FROM search_horoshop_photo_illustrations WHERE run_id = $1', [run])).rowCount, 0);
  } finally {
    if (device) await desktopService.revokeDevice(device.userId, device.id);
    await photoService.deleteSelection(id);
  }
});

test('eight MCP search workers share a durable queue, submit immediately, and retry parser failures', async (context) => {
  mockProductPages(context);
  const service = new HoroshopPhotoService({ databasePool: pool });
  const fixture = await createPublicationFixture(service, 10);
  const credential = await horoshopPhotoMcpService.issueToken(ids.admin);
  const selectionId = fixture.selection.id;
  const call = async (name, input, expectError = false) => {
    const { body } = await request(app).post('/mcp')
      .set('Authorization', `Bearer ${credential.token}`).set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: randomUUID(), method: 'tools/call', params: { name: `horoshop_photo_${name}`, arguments: { selectionId, ...input } } })
      .expect(200);
    assert.ok(body.result, JSON.stringify(body));
    assert.equal(Boolean(body.result.isError), expectError, JSON.stringify(body.result));
    return JSON.parse(body.result.content[0].text);
  };
  try {
    const started = await call('start_search', { workerLimit: 8 });
    const searchId = started.id;
    assert.equal(started.total, 10);
    assert.equal(started.workerLimit, 8);
    assert.equal(started.pendingCount, 10);
    assert.equal((await call('start_search', { workerLimit: 8 })).id, searchId);
    await assert.rejects(() => horoshopPhotoMcpService.search.start(randomUUID(), selectionId, 8), { status: 404 });

    const claim = (worker) => call('claim_search_target', { searchId, worker });
    const workers = Array.from({ length: 8 }, (_, index) => index + 1);
    const initialClaim = await claim(1);
    const activity = { searchId, worker: 1, claimId: initialClaim.claimId, phase: 'verifying', domain: 'rozetka.com.ua', message: 'Checking product page' };
    assert.deepEqual(await call('report_search_progress', activity), { accepted: true });
    assert.equal((await call('selection', {})).search.workers[0].activity.domain, 'rozetka.com.ua');
    const paused = await call('pause_search', { searchId });
    assert.equal(paused.status, 'paused');
    assert.equal(paused.pendingCount, 10);
    assert.equal(paused.activeWorkers, 0);
    assert.equal((await claim(1)).status, 'paused');
    assert.deepEqual(await call('report_search_progress', activity), { accepted: false, status: 'paused' });
    assert.equal((await call('finish_search', { searchId })).status, 'paused');
    assert.equal((await call('start_search', { workerLimit: 8 })).id, searchId);
    assert.equal((await call('selection', {})).search.pausedAt, null);
    assert.deepEqual(await call('report_search_progress', activity), { accepted: false, status: 'stale' });
    const claims = await Promise.all(workers.map(claim));
    assert.notEqual(claims[0].claimId, initialClaim.claimId);
    assert.equal(new Set(claims.map((item) => item.target.modificationId)).size, 8);
    assert.equal((await claim(1)).claimId, claims[0].claimId);
    const live = await call('selection', {});
    assert.equal(live.search.activeWorkers, 8);
    assert.equal(live.search.pendingCount, 2);
    assert.equal(live.search.workers.filter((item) => item.currentTarget).length, 8);
    assert.equal(live.targets.filter((item) => item.searchStatus === 'searching').length, 8);
    const stored = await pool.query('SELECT state FROM search_horoshop_photo_mcp_searches WHERE selection_id = $1', [selectionId]);
    const expiredState = structuredClone(stored.rows[0].state);
    Object.values(expiredState.tasks).find((task) => task.claim?.worker === 8).claim.expiresAt = 0;
    await pool.query('UPDATE search_horoshop_photo_mcp_searches SET state = $2::jsonb WHERE selection_id = $1',
      [selectionId, JSON.stringify(expiredState)]);
    const expired = claims[7];
    claims[7] = await claim(8);
    assert.equal(claims[7].target.modificationId, expired.target.modificationId);
    assert.notEqual(claims[7].claimId, expired.claimId);

    await call('release_search_worker', { searchId, worker: 1 });
    const reassigned = await claim(1);
    assert.equal(reassigned.target.modificationId, claims[0].target.modificationId);
    assert.notEqual(reassigned.claimId, claims[0].claimId);
    const result = (worker, task, url, expectError = false) => call('submit_search_result', {
      searchId, worker, claimId: task.claimId, sourceUrl: url, reason: 'Перевірена точна модифікація'
    }, expectError);
    const source = (task) => `https://allo.ua/ua/phones/product-${task.target.modificationId}.html`;
    assert.equal((await result(1, claims[0], source(claims[0]), true)).code, 'PHOTO_MCP_SEARCH_CLAIM_INVALID');
    assert.equal((await result(8, expired, source(expired), true)).code, 'PHOTO_MCP_SEARCH_CLAIM_INVALID');
    assert.equal((await result(2, reassigned, source(reassigned), true)).code, 'PHOTO_MCP_SEARCH_CLAIM_INVALID');
    assert.equal((await result(1, reassigned, 'https://other.example/product', true)).code, 'PHOTO_MCP_INVALID_SOURCE');
    assert.equal((await result(1, reassigned, rozetkaCategory, true)).code, 'PHOTO_MCP_INVALID_PRODUCT_PAGE');
    assert.equal((await result(1, reassigned, deletedRozetkaProduct, true)).code, 'PHOTO_MCP_INVALID_PRODUCT_PAGE');
    assert.equal((await claim(1)).claimId, reassigned.claimId);
    const accepted = await result(1, reassigned, source(reassigned));
    assert.equal(accepted.accepted, true);
    assert.deepEqual(await result(1, reassigned, source(reassigned)), accepted);
    const next = await claim(1);
    assert.notEqual(next.target.modificationId, reassigned.target.modificationId);
    assert.equal((await result(1, next, null)).accepted, true);
    const submitted = await Promise.all(claims.slice(1).map((task, index) => result(index + 2, task, source(task))));
    assert.ok(submitted.every((item) => item.accepted));
    const last = await claim(2);
    assert.equal((await result(2, last, source(last))).accepted, true);
    assert.equal((await claim(2)).status, 'idle');

    const pendingParser = await call('finish_search', { searchId });
    assert.equal(pendingParser.status, 'waiting_for_parser');
    assert.equal(pendingParser.foundCount, 9);
    assert.equal(pendingParser.notFoundCount, 1);
    assert.equal(pendingParser.activeWorkers, 0);
    const beforeRetry = await call('selection', {});
    const failed = beforeRetry.targets.find((target) => target.modificationId === reassigned.target.modificationId);
    await pool.query("UPDATE search_horoshop_photo_runs SET status = 'failed', error_message = 'Wrong colour' WHERE id = $1", [failed.runId]);
    assert.equal((await call('selection', {})).search.pendingCount, 1);
    const retry = await claim(3);
    assert.equal(retry.target.modificationId, failed.modificationId);
    assert.deepEqual(retry.attemptedSources, [source(reassigned)]);
    assert.equal((await result(3, retry, source(reassigned), true)).code, 'PHOTO_MCP_SEARCH_SOURCE_REPEATED');
    assert.equal((await result(3, retry, `https://comfy.ua/replacement-${retry.target.modificationId}.html`)).accepted, true);

    for (const target of (await call('selection', {})).targets.filter((item) => item.searchStatus === 'found')) {
      await pool.query("UPDATE search_horoshop_photo_runs SET status = 'running', lease_expires_at = $2, progress = $3::jsonb WHERE id = $1",
        [target.runId, new Date(Date.now() + 60_000), JSON.stringify({ phase: 'photo_review', current: 2, total: 2 })]);
    }
    const finished = await call('finish_search', { searchId });
    assert.equal(finished.status, 'completed');
    assert.equal(finished.readyCount, 9);
    assert.equal(finished.attentionCount, 1);
    assert.ok(finished.finishedAt);
    assert.equal((await call('finish_search', { searchId })).finishedAt, finished.finishedAt);
    assert.equal((await call('selection', {})).search.status, 'completed');
  } finally {
    await service.deleteSelection(selectionId);
    await removePublicationFixture(fixture);
    await horoshopPhotoMcpService.revokeToken(ids.admin);
  }
  assert.equal((await pool.query('SELECT selection_id FROM search_horoshop_photo_mcp_searches WHERE selection_id = $1', [selectionId])).rowCount, 0);
});

test('desktop parser coalesces concurrent media-folder creation', async () => {
  const desktopService = new HoroshopPhotoDesktopService({ databasePool: pool });
  let resolveFactory;
  let calls = 0;
  const factory = async () => {
    calls += 1;
    await new Promise((resolve) => { resolveFactory = resolve; });
    return { id: 'shared-folder' };
  };
  const first = desktopService.ensureFolderOnce('shared-path', factory);
  const second = desktopService.ensureFolderOnce('shared-path', factory);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  resolveFactory();
  assert.deepEqual(await Promise.all([first, second]), [{ id: 'shared-folder' }, { id: 'shared-folder' }]);
});

test('desktop parser limits simultaneous workspace photo persistence', async () => {
  const desktopService = new HoroshopPhotoDesktopService({
    databasePool: pool,
    uploadConcurrency: 2
  });
  let active = 0;
  let peak = 0;
  const order = [];
  desktopService.persistUploadAsset = async (_device, runId) => {
    active += 1;
    peak = Math.max(peak, active);
    order.push(`start-${runId}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    order.push(`end-${runId}`);
    active -= 1;
    return { id: runId };
  };

  const results = await Promise.all(
    ['one', 'two', 'three', 'four', 'five'].map((runId) => desktopService.uploadAsset({}, runId, {}))
  );

  assert.equal(peak, 2);
  assert.deepEqual(results.map((result) => result.id), ['one', 'two', 'three', 'four', 'five']);
  assert.deepEqual(order.slice(0, 2), ['start-one', 'start-two']);
});

async function createPublicationFixture(service, modificationCount = 2) {
  const suffix = randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase();
  const productId = randomUUID();
  const productSku = `PUB-${suffix}`;
  await pool.query(`
    INSERT INTO search_horoshop_products (
      id, connection_id, generation, external_id, sku, titles, source_data,
      active, visible, last_seen_sync_id
    ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, '{}'::jsonb, TRUE, TRUE, $7)
  `, [
    productId, ids.connection, ids.generation, `publication-${suffix}`, productSku,
    JSON.stringify({ uk: `Publication ${suffix}` }), ids.sync
  ]);
  const modifications = [];
  for (let index = 0; index < modificationCount; index += 1) {
    const modification = {
      id: randomUUID(),
      sku: `${productSku}-${index + 1}`,
      externalId: `publication-${suffix}-${index + 1}`
    };
    await pool.query(`
      INSERT INTO search_horoshop_modifications (
        id, connection_id, product_id, generation, external_id, sku, titles,
        source_data, active, visible, last_seen_sync_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, '{}'::jsonb, TRUE, TRUE, $8)
    `, [
      modification.id, ids.connection, productId, ids.generation, modification.externalId,
      modification.sku, JSON.stringify({ uk: `Modification ${index + 1}` }), ids.sync
    ]);
    modifications.push(modification);
  }
  const selection = await service.createSelection({
    name: `Publication ${suffix}`,
    entries: [productSku],
    userId: ids.admin
  });
  const drafts = [];
  for (const modification of modifications) {
    drafts.push(await service.saveDraft({
      productId,
      modificationId: modification.id,
      sourceUrl: `https://supplier.example/${modification.externalId}`,
      userId: ids.admin
    }));
  }
  return { productId, productSku, modifications, selection, drafts, mediaAssetIds: [], photoAssetIds: [] };
}

async function addPublicationAsset(fixture, draftId, options = {}) {
  const mediaAssetId = randomUUID();
  const photoAssetId = randomUUID();
  const storageKey = `publication-${mediaAssetId}.webp`;
  const hash = mediaAssetId.replaceAll('-', '').padEnd(64, 'a');
  const sizeBytes = options.sizeBytes ?? 100;
  const url = options.url ?? `/media/catalog/library/${storageKey}`;
  await pool.query(`
    INSERT INTO media_library_assets (
      id, original_name, storage_key, url, mime_type, size_bytes,
      original_size_bytes, width, height, content_sha256
    ) VALUES ($1, $2, $3, $4, 'image/webp', $5, $5, 1000, 1000, $6)
  `, [mediaAssetId, storageKey, storageKey, url, sizeBytes, hash]);
  await pool.query(`
    INSERT INTO search_horoshop_photo_assets (
      id, draft_id, media_asset_id, source_url, content_sha256, selected, sort_order
    ) VALUES ($1, $2, $3, $4, $5, TRUE, 0)
  `, [photoAssetId, draftId, mediaAssetId, `https://supplier.example/${photoAssetId}.webp`, hash]);
  await pool.query(`
    UPDATE search_horoshop_photo_drafts
    SET parse_status = 'ready', publish_status = 'draft', error_message = ''
    WHERE id = $1
  `, [draftId]);
  fixture.mediaAssetIds.push(mediaAssetId);
  fixture.photoAssetIds.push(photoAssetId);
  return { mediaAssetId, photoAssetId };
}

async function removePublicationFixture(fixture) {
  await pool.query('DELETE FROM search_horoshop_photo_selections WHERE id = $1', [fixture.selection.id]);
  await pool.query('DELETE FROM search_horoshop_products WHERE id = $1', [fixture.productId]);
  if (fixture.mediaAssetIds.length) {
    await pool.query(`
      DELETE FROM media_library_assets
      WHERE id IN (${fixture.mediaAssetIds.map((_, index) => `$${index + 1}`).join(', ')})
    `, fixture.mediaAssetIds);
  }
}

test('selection resolver prioritizes exact article and title matches without guessing', () => {
  const catalog = {
    products: [
      { id: ids.phone, sku: 'PHONE-1', titles: { uk: 'Смартфон Example One' } },
      { id: ids.duplicatePhone, sku: 'PHONE-2', titles: { uk: 'Смартфон з однаковою назвою' } },
      { id: randomUUID(), sku: 'PHONE-3', titles: { uk: 'Смартфон з однаковою назвою' } }
    ],
    modifications: [
      { id: ids.black, product_id: ids.phone, sku: 'PHONE-1-BLACK', titles: { uk: 'Example One Black' } }
    ]
  };
  const result = resolveHoroshopPhotoSelection([
    'PHONE-1-BLACK',
    'Смартфон Example One',
    'Смартфон з однаковою назвою',
    'невідомий товар',
    'phone-1-black'
  ], catalog);

  assert.equal(result.matched.length, 2);
  assert.equal(result.matched[0].matchedBy, 'modification_sku');
  assert.equal(result.matched[0].target.modificationId, ids.black);
  assert.equal(result.matched[1].matchedBy, 'product_title');
  assert.equal(result.ambiguous.length, 1);
  assert.equal(result.ambiguous[0].candidates.length, 2);
  assert.deepEqual(result.unmatched, ['невідомий товар']);

  const articleTitle = resolveHoroshopPhotoSelection(['PHONE-1-BLUE'], {
    products: [{ id: ids.phone, sku: 'PHONE-1', titles: { uk: 'Смартфон Example One' } }],
    modifications: [{
      id: ids.blue,
      product_id: ids.phone,
      sku: 'PHONE-1-BLUE',
      titles: { uk: 'PHONE-1-BLUE' }
    }]
  });
  assert.equal(articleTitle.matched[0].target.title, 'Смартфон Example One');
});

test('manual removal drops only the chosen modification and its queued job', async () => {
  const service = new HoroshopPhotoService({ databasePool: pool });
  const fixture = await createPublicationFixture(service, 2);
  const [removed, kept] = fixture.modifications;
  const other = await service.createSelection({ entries: [removed.sku], userId: ids.admin });
  try {
    await service.addSelectionItem(fixture.selection.id, {
      productId: fixture.productId, modificationId: removed.id, inputValue: removed.sku
    });
    const batch = await service.createBatch({ selectionId: fixture.selection.id, userId: ids.admin, executor: 'desktop' });
    assert.equal(batch.requestedCount, 2);

    const updated = await service.removeSelectionTarget(fixture.selection.id, fixture.productId, removed.id);
    assert.deepEqual(updated.products[0].modifications.map((item) => item.id), [kept.id]);
    assert.equal(updated.products[0].includeAllModifications, false);
    const remainingBatch = await service.loadBatch(batch.id);
    assert.equal(remainingBatch.requestedCount, 1);
    assert.deepEqual(remainingBatch.items.map((item) => item.sku), [kept.sku]);
    assert.equal((await service.selection(other.id)).products[0].modifications[0].id, removed.id);

    const repeat = await service.removeSelectionTarget(fixture.selection.id, fixture.productId, removed.id);
    assert.deepEqual(repeat.products, updated.products);
    const empty = await service.removeSelectionTarget(fixture.selection.id, fixture.productId, kept.id);
    assert.deepEqual(empty.products, []);
    assert.equal((await service.loadBatch(batch.id)).requestedCount, 0);
    assert.equal(await service.activeBatch({ selectionId: fixture.selection.id }), null);
  } finally {
    await service.deleteSelection(other.id);
    await service.deleteSelection(fixture.selection.id);
    await removePublicationFixture(fixture);
  }
});

test('catalog filters can create a selection while direct lists remain available', async () => {
  const calls = [];
  const service = new HoroshopPhotoService({
    databasePool: pool,
    catalogService: {
      async photoTargets(input) {
        calls.push(input);
        return [{
          productId: ids.duplicatePhone,
          modificationId: null,
          sku: 'PHONE-2',
          titles: { uk: 'Смартфон з однаковою назвою' },
          productTitles: { uk: 'Смартфон з однаковою назвою' },
          imageUrl: ''
        }];
      }
    }
  });
  const selection = await service.createFilteredSelection({
    name: 'Приховані товари',
    filters: { search: 'PHONE', category: 'phones', availability: '', visibility: 'hidden' },
    userId: null
  });

  assert.equal(selection.products.length, 1);
  assert.equal(selection.products[0].id, ids.duplicatePhone);
  assert.deepEqual(calls[0], {
    search: 'PHONE', category: 'phones', availability: '', visibility: 'hidden'
  });
  assert.equal(selection.products[0].modifications.length, 0);
  assert.ok(selection.products[0].commonDraft);
  await service.deleteSelection(selection.id);
});

test('an exact selection with no matches fails without persisting an empty selection', async () => {
  const service = new HoroshopPhotoService({ databasePool: pool });
  const before = await pool.query('SELECT COUNT(*)::INTEGER AS total FROM search_horoshop_photo_selections');
  await assert.rejects(
    service.createSelection({ name: 'Не знайдено', entries: ['19156'], userId: null }),
    (error) => error?.status === 422 && error?.code === 'HOROSHOP_PHOTO_SELECTION_NO_MATCHES'
  );
  const afterResult = await pool.query('SELECT COUNT(*)::INTEGER AS total FROM search_horoshop_photo_selections');
  assert.equal(afterResult.rows[0].total, before.rows[0].total);
});

test('photo and creation-date filters select only matching flat modification targets', async () => {
  const productId = randomUUID();
  const withPhotoId = randomUUID();
  const withoutPhotoId = randomUUID();
  await pool.query(`
    INSERT INTO search_horoshop_products (
      id, connection_id, generation, external_id, sku, titles, category_external_id,
      horoshop_created_at, has_photos, active, visible, last_seen_sync_id
    ) VALUES ($1, $2, $3, 'mixed-product', 'MIXED', $4::jsonb, 'tablets', $5, FALSE, TRUE, TRUE, $6)
  `, [
    productId, ids.connection, ids.generation, JSON.stringify({ uk: 'Планшет Mixed' }),
    new Date('2026-08-20T10:00:00.000Z'), ids.sync
  ]);
  for (const modification of [
    { id: withPhotoId, externalId: 'mixed-with', sku: 'MIXED-WITH', hasPhotos: true, createdAt: '2026-08-19T10:00:00.000Z' },
    { id: withoutPhotoId, externalId: 'mixed-without', sku: 'MIXED-WITHOUT', hasPhotos: false, createdAt: '2026-08-21T10:00:00.000Z' }
  ]) {
    await pool.query(`
      INSERT INTO search_horoshop_modifications (
        id, connection_id, product_id, generation, external_id, sku, titles,
        horoshop_created_at, has_photos, active, visible, last_seen_sync_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, TRUE, TRUE, $10)
    `, [
      modification.id, ids.connection, productId, ids.generation, modification.externalId,
      modification.sku, JSON.stringify({ uk: modification.sku }), new Date(modification.createdAt),
      modification.hasPhotos, ids.sync
    ]);
  }

  const service = new HoroshopPhotoService({
    databasePool: pool,
    catalogService: new HoroshopCatalogService({ repository: new HoroshopCatalogRepository(pool) })
  });
  const selection = await service.createFilteredSelection({
    name: 'Без фото',
    filters: {
      search: 'MIXED', category: 'tablets', availability: '', visibility: 'all',
      photoStatus: 'without_photos', createdFrom: '2026-08-21', createdTo: '2026-08-21'
    },
    userId: null
  });

  assert.equal(selection.products.length, 1);
  assert.equal(selection.products[0].includeAllModifications, false);
  assert.deepEqual(selection.products[0].modifications.map((item) => item.id), [withoutPhotoId]);
  await service.deleteSelection(selection.id);
  await pool.query('DELETE FROM search_horoshop_products WHERE id = $1', [productId]);
});

test('creation-date filters fall back to the stable first catalog import date', async () => {
  const productId = randomUUID();
  const firstImportedAt = new Date('2026-08-22T09:30:00.000Z');
  await pool.query(`
    INSERT INTO search_horoshop_products (
      id, connection_id, generation, external_id, sku, titles, category_external_id,
      horoshop_created_at, has_photos, active, visible, last_seen_sync_id, created_at
    ) VALUES ($1, $2, $3, 'fallback-created-product', 'FALLBACK-CREATED', $4::jsonb,
              'tablets', NULL, FALSE, TRUE, TRUE, $5, $6)
  `, [
    productId, ids.connection, ids.generation,
    JSON.stringify({ uk: 'Товар без дати створення в API' }), ids.sync, firstImportedAt
  ]);

  const service = new HoroshopPhotoService({
    databasePool: pool,
    catalogService: new HoroshopCatalogService({ repository: new HoroshopCatalogRepository(pool) })
  });
  const selection = await service.createFilteredSelection({
    name: 'За датою першого імпорту',
    filters: {
      search: 'FALLBACK-CREATED', category: 'tablets', availability: '', visibility: 'all',
      photoStatus: 'without_photos', createdFrom: '2026-08-22', createdTo: '2026-08-22'
    },
    userId: null
  });

  assert.equal(selection.products.length, 1);
  assert.equal(selection.products[0].id, productId);
  await service.deleteSelection(selection.id);
  await pool.query('DELETE FROM search_horoshop_products WHERE id = $1', [productId]);
});

test('saved selection exposes unique modification targets without an article-only title', async () => {
  const service = new HoroshopPhotoService({ databasePool: pool });
  const selection = await service.createSelection({
    name: 'Точкова вибірка',
    entries: ['Смартфон Example One', 'PHONE-1-BLACK', 'відсутній артикул'],
    userId: null
  });
  const list = await service.listSelections();

  assert.equal(list.length, 1);
  assert.equal(list[0].matchedCount, 2);
  assert.equal(list[0].unmatchedCount, 1);
  assert.equal(selection.products.length, 1);
  assert.equal(selection.products[0].includeAllModifications, true);
  assert.equal(selection.products[0].modifications.length, 2);
  assert.equal(selection.products[0].commonDraft, null);
  assert.equal(selection.products[0].modifications.find((item) => item.id === ids.blue).title, 'Смартфон Example One');
  assert.deepEqual(selection.resolution.unmatched, ['відсутній артикул']);
});

test('selection preserves the order entered by the manager', async () => {
  const service = new HoroshopPhotoService({ databasePool: pool });
  const selection = await service.createSelection({
    name: 'Ordered selection',
    entries: ['PHONE-2', 'PHONE-1'],
    userId: null
  });

  assert.deepEqual(selection.products.map((product) => product.sku), ['PHONE-2', 'PHONE-1']);
  await service.deleteSelection(selection.id);
});

test('bulk publication skips a common gallery when a product has unique modification photos', async () => {
  const imports = [];
  const progress = [];
  const service = new HoroshopPhotoService({
    databasePool: pool,
    publicOrigin: 'https://panel.example',
    catalogService: { runExclusiveExternalWrite: (operation) => operation() },
    clientFactory: () => ({
      async authenticate(login, password) {
        assert.equal(login, 'owner');
        assert.equal(password, 'secret');
        return 'token';
      },
      async importCatalog(token, products) {
        imports.push({ token, products });
        return {};
      }
    })
  });
  const selectionId = (await service.listSelections())[0].id;
  const common = await service.saveDraft({
    productId: ids.phone,
    sourceUrl: 'https://supplier.example/example-one',
    userId: null
  });
  const black = await service.saveDraft({
    productId: ids.phone,
    modificationId: ids.black,
    sourceUrl: 'https://supplier.example/example-one-black',
    userId: null
  });
  const rootFolderId = randomUUID();
  const productFolderId = randomUUID();
  await pool.query(`
    INSERT INTO media_library_folders (id, name) VALUES ($1, 'Фото Хорошоп — test'), ($2, 'PHONE-1')
  `, [rootFolderId, productFolderId]);
  await pool.query('UPDATE media_library_folders SET parent_id = $2 WHERE id = $1', [productFolderId, rootFolderId]);
  await pool.query(`
    UPDATE search_horoshop_photo_drafts SET media_folder_id = $3 WHERE id IN ($1, $2)
  `, [common.id, black.id, productFolderId]);
  for (const [index, draft] of [common, black].entries()) {
    const assetId = randomUUID();
    const photoAssetId = randomUUID();
    const hash = String(index + 1).repeat(64);
    await pool.query(`
      INSERT INTO media_library_assets (
        id, original_name, storage_key, url, mime_type, size_bytes,
        original_size_bytes, width, height, content_sha256, folder_id
      ) VALUES ($1, $2, $3, $4, 'image/webp', 100, 120, 1000, 1000, $5, $6)
    `, [assetId, `photo-${index}.webp`, `photo-${index}.webp`, `/media/catalog/library/photo-${index}.webp`, hash, productFolderId]);
    await pool.query(`
      INSERT INTO search_horoshop_photo_assets (
        id, draft_id, media_asset_id, source_url, content_sha256, selected, sort_order
      ) VALUES ($1, $2, $3, $4, $5, TRUE, 0)
    `, [photoAssetId, draft.id, assetId, `https://supplier.example/photo-${index}.jpg`, hash]);
    await pool.query(`
      UPDATE search_horoshop_photo_drafts SET parse_status = 'ready' WHERE id = $1
    `, [draft.id]);
  }

  const result = await service.publishSelection(selectionId, {
    mode: 'append',
    userId: null,
    onProgress: (event) => progress.push(event)
  });

  assert.deepEqual(result, {
    publishedDrafts: 1,
    publishedArticles: 1,
    failedDrafts: 0,
    failedArticles: 0,
    failures: [],
    selectionCleared: false,
    remainingTargets: 1
  });
  assert.equal(imports.length, 1);
  assert.deepEqual(imports[0].products[0], {
    article: 'PHONE-1-BLACK',
    images: { links: ['https://panel.example/media/catalog/library/photo-1.webp'], override: false }
  });
  assert.equal(progress.at(-1).stage, 'completed');
  assert.equal(progress.at(-1).percentage, 100);

  const remainingSelection = await service.selection(selectionId);
  assert.deepEqual(remainingSelection.products[0].modifications.map((item) => item.id), [ids.blue]);
  const batch = await service.createBatch({ selectionId, userId: null, executor: 'desktop' });
  const queued = await pool.query('SELECT draft_id FROM search_horoshop_photo_runs WHERE batch_id = $1', [batch.id]);
  assert.equal(batch.requestedCount, 1);
  assert.deepEqual(queued.rows.map((row) => row.draft_id), [
    (await service.selection(selectionId)).products[0].modifications[0].draft.id
  ]);
  await pool.query('DELETE FROM search_horoshop_photo_runs WHERE batch_id = $1', [batch.id]);
  await pool.query('DELETE FROM search_horoshop_photo_batches WHERE id = $1', [batch.id]);
  await pool.query(`
    UPDATE search_horoshop_photo_drafts
    SET parse_status = 'ready', publish_status = 'published'
    WHERE id = $1
  `, [black.id]);

  const legacyPublishedBatch = await pool.query(`
    INSERT INTO search_horoshop_photo_batches (
      connection_id, generation, selection_id, selection_based, requested_count, created_by
    ) VALUES ($1, $2, $3, TRUE, 1, $4)
    RETURNING id
  `, [ids.connection, ids.generation, selectionId, ids.admin]);
  const legacyPublishedRun = await pool.query(`
    INSERT INTO search_horoshop_photo_runs (batch_id, draft_id, executor, source_url)
    VALUES ($1, $2, 'desktop', '')
    RETURNING id
  `, [legacyPublishedBatch.rows[0].id, black.id]);
  const publishedMedia = await pool.query(`
    SELECT photo.media_asset_id, photo.source_url, photo.content_sha256, photo.sort_order
    FROM search_horoshop_photo_assets AS photo
    WHERE photo.draft_id = $1
  `, [black.id]);
  await pool.query(`
    INSERT INTO search_horoshop_photo_run_uploads (
      run_id, media_asset_id, source_url, content_sha256, sort_order
    ) VALUES ($1, $2, $3, $4, $5)
  `, [
    legacyPublishedRun.rows[0].id,
    publishedMedia.rows[0].media_asset_id,
    publishedMedia.rows[0].source_url,
    publishedMedia.rows[0].content_sha256,
    publishedMedia.rows[0].sort_order
  ]);

  await service.deleteSelection(selectionId);
  const publishedDraft = await pool.query(`
    SELECT publish_status FROM search_horoshop_photo_drafts WHERE id = $1
  `, [black.id]);
  const publishedAssets = await pool.query(`
    SELECT id, media_asset_id FROM search_horoshop_photo_assets WHERE draft_id = $1
  `, [black.id]);
  const preservedMedia = await pool.query('SELECT id FROM media_library_assets WHERE id = $1', [
    publishedMedia.rows[0].media_asset_id
  ]);
  assert.equal(publishedDraft.rows[0].publish_status, 'published');
  assert.equal(publishedAssets.rows.length, 1);
  assert.equal(preservedMedia.rows.length, 1);
});

test('bulk publication continues after one article fails and retries only the failed draft', async () => {
  const imports = [];
  const progress = [];
  let round = 1;
  let callsInRound = 0;
  let failedArticle = '';
  const service = new HoroshopPhotoService({
    databasePool: pool,
    publicOrigin: 'https://panel.example',
    publicationHeartbeatMilliseconds: 2,
    catalogService: { runExclusiveExternalWrite: (operation) => operation() },
    clientFactory: () => ({
      async authenticate() { return 'token'; },
      async importCatalog(token, products, options) {
        const article = products[0].article;
        imports.push({ round, token, products, options });
        await new Promise((resolve) => setTimeout(resolve, 12));
        if (round === 1 && callsInRound++ === 0) {
          failedArticle = article;
          throw new Error('private upstream diagnostics must not be exposed');
        }
        if (round === 3) throw Object.assign(new Error('single draft failed remotely'), { code: 'ETIMEDOUT' });
        return {};
      }
    })
  });
  const fixture = await createPublicationFixture(service, 2);
  try {
    for (const draft of fixture.drafts) await addPublicationAsset(fixture, draft.id);

    const first = await service.publishSelection(fixture.selection.id, {
      mode: 'append',
      userId: ids.admin,
      onProgress: (event) => progress.push(event)
    });
    assert.equal(first.publishedDrafts, 1);
    assert.equal(first.publishedArticles, 1);
    assert.equal(first.failedDrafts, 1);
    assert.equal(first.failedArticles, 1);
    assert.equal(first.failures.length, 1);
    assert.equal(first.failures[0].article, failedArticle);
    assert.equal(first.failures[0].code, 'HOROSHOP_PHOTO_PUBLISH_FAILED');
    assert.doesNotMatch(first.failures[0].message, new RegExp(failedArticle, 'u'));
    assert.doesNotMatch(first.failures[0].message, /private upstream diagnostics/u);
    assert.equal(imports.filter((item) => item.round === 1).length, 2);
    assert.ok(imports.filter((item) => item.round === 1).every((item) => (
      item.token === 'token'
      && item.options.timeoutMilliseconds === 300_000
      && item.options.maxAttempts === 1
    )));
    assert.ok(progress.filter((event) => event.stage === 'publishing').length > 2, 'expected heartbeat progress events');
    assert.equal(progress.at(-1).percentage, 100);
    assert.equal(progress.at(-1).processedDrafts, 2);

    const failedIndex = fixture.modifications.findIndex((item) => item.sku === failedArticle);
    assert.notEqual(failedIndex, -1);
    const publishedIndex = failedIndex === 0 ? 1 : 0;
    assert.deepEqual((await service.selection(fixture.selection.id)).products[0].modifications.map((item) => item.sku), [
      failedArticle
    ]);
    assert.equal((await pool.query(`
      SELECT publish_status FROM search_horoshop_photo_drafts WHERE id = $1
    `, [fixture.drafts[failedIndex].id])).rows[0].publish_status, 'failed');
    assert.equal((await pool.query(`
      SELECT publish_status FROM search_horoshop_photo_drafts WHERE id = $1
    `, [fixture.drafts[publishedIndex].id])).rows[0].publish_status, 'published');

    round = 2;
    callsInRound = 0;
    const retry = await service.publishSelection(fixture.selection.id, {
      mode: 'append',
      userId: ids.admin
    });
    assert.deepEqual(retry, {
      publishedDrafts: 1,
      publishedArticles: 1,
      failedDrafts: 0,
      failedArticles: 0,
      failures: [],
      selectionCleared: true,
      remainingTargets: 0
    });
    assert.deepEqual(imports.filter((item) => item.round === 2).map((item) => item.products[0].article), [failedArticle]);
    await assert.rejects(
      () => service.publishSelection(fixture.selection.id, { mode: 'append', userId: ids.admin }),
      (error) => error?.code === 'HOROSHOP_PHOTO_SELECTION_NOT_FOUND'
    );

    const directIndex = failedIndex;
    await service.selectAssets(fixture.drafts[directIndex].id, [fixture.photoAssetIds[directIndex]]);
    round = 3;
    await assert.rejects(
      () => service.publishDraft(fixture.drafts[directIndex].id, { mode: 'append', userId: ids.admin }),
      (error) => error?.code === 'HOROSHOP_PHOTO_PUBLISH_TIMEOUT'
        && error.message.includes(failedArticle)
        && !error.message.includes('single draft failed remotely')
    );
    const failedDirect = await pool.query(`
      SELECT publish_status FROM search_horoshop_photo_drafts WHERE id = $1
    `, [fixture.drafts[directIndex].id]);
    assert.equal(failedDirect.rows[0].publish_status, 'failed');
  } finally {
    await removePublicationFixture(fixture);
  }
});

test('publishing one draft removes it from the current selection and leaves the other position', async () => {
  const imported = [];
  const service = new HoroshopPhotoService({
    databasePool: pool,
    publicOrigin: 'https://panel.example',
    catalogService: { runExclusiveExternalWrite: (operation) => operation() },
    clientFactory: () => ({
      async authenticate() { return 'token'; },
      async importCatalog(_token, [product]) { imported.push(product.article); return {}; }
    })
  });
  const fixture = await createPublicationFixture(service, 2);
  try {
    const [first, second] = fixture.drafts;
    const options = { selectionId: fixture.selection.id, mode: 'append', userId: ids.admin };
    await addPublicationAsset(fixture, first.id);
    const result = await service.publishDraft(first.id, options);
    assert.equal(result.selectionCleared, false);
    assert.equal(result.remainingTargets, 1);
    assert.deepEqual((await service.selection(fixture.selection.id)).products[0].modifications.map((item) => item.draft.id), [second.id]);

    await addPublicationAsset(fixture, first.id);
    await assert.rejects(() => service.publishDraft(first.id, options), { code: 'HOROSHOP_PHOTO_TARGET_NOT_SELECTED' });
    await addPublicationAsset(fixture, second.id);
    assert.equal((await service.publishDraft(second.id, options)).selectionCleared, true);
    assert.deepEqual(imported, fixture.modifications.map((item) => item.sku));
  } finally {
    await removePublicationFixture(fixture);
  }
});

test('photo feed marks qualify only selected workspace photos and queue both channels for the entire parent after publication', async () => {
  const service = new HoroshopPhotoService({
    databasePool: pool,
    publicOrigin: 'https://panel.example',
    catalogService: { runExclusiveExternalWrite: (operation) => operation() },
    clientFactory: () => ({ async authenticate() { return 'token'; }, async importCatalog() { return {}; } })
  });
  const fixture = await createPublicationFixture(service, 2);
  const selectionId = fixture.selection.id;
  const [first, second] = fixture.drafts;
  const marks = async (input) => (await service.setSelectionFeeds(selectionId, input, ids.admin)).products[0].feeds;
  const operations = async () => (await pool.query('SELECT * FROM search_horoshop_feed_operations WHERE photo_selection_id = $1', [selectionId])).rows;
  const options = { selectionId, mode: 'append', userId: ids.admin };
  try {
    assert.deepEqual(await marks({ allWithPhotos: true }), { google: false, facebook: false, eligible: false });
    await addPublicationAsset(fixture, first.id);
    assert.deepEqual(await marks({ productId: fixture.productId, google: true }), { google: true, facebook: false, eligible: false });
    assert.deepEqual(await marks({ allWithPhotos: true }), { google: true, facebook: false, eligible: false });
    const secondAsset = await addPublicationAsset(fixture, second.id);
    await service.selectAssets(second.id, []);
    assert.deepEqual(await marks({ allWithPhotos: true }), { google: true, facebook: false, eligible: false });
    await service.selectAssets(second.id, [secondAsset.photoAssetId]);
    const marked = await horoshopPhotoMcpService.setSelectionFeeds(ids.admin, selectionId, { allWithPhotos: true });
    assert.deepEqual(marked.products[0].feeds, { google: true, facebook: true, eligible: true });
    assert.equal((await operations()).length, 0);

    const partial = await service.publishDraft(first.id, options);
    assert.equal(partial.remainingTargets, 1);
    assert.equal(partial.feedOperationIds, undefined);
    assert.deepEqual((await service.selection(selectionId)).products[0].feeds, { google: true, facebook: true, eligible: true });
    assert.equal((await operations()).length, 0);

    const final = await service.publishDraft(second.id, options);
    assert.equal(final.selectionCleared, true);
    assert.equal(final.feedOperationIds.length, 1);
    const [operation] = await operations();
    assert.equal(operation.id, final.feedOperationIds[0]);
    assert.equal(operation.status, 'queued');
    assert.equal(operation.photo_requires_published, true);
    assert.deepEqual(operation.action, { google: 'enable', facebook: 'enable' });
    const { rows: [item] } = await pool.query('SELECT * FROM search_horoshop_feed_operation_items WHERE operation_id = $1', [operation.id]);
    assert.equal(item.product_id, fixture.productId);
    assert.deepEqual(item.articles, fixture.modifications.map((modification) => modification.sku).sort());
    const history = await horoshopPhotoMcpService.feedOperations(ids.admin, selectionId);
    assert.equal(history.operations[0].id, operation.id);
    let imports = [];
    const marketplaces = new Map(fixture.modifications.map((modification) => [modification.sku, 'Other feed']));
    const feedService = new HoroshopFeedService({ clientFactory: () => ({
      async authenticate() { return 'token'; },
      async exportCatalog(_token, _offset, _limit, _articles, options) {
        return { nextOffset: null, products: fixture.modifications.map((modification) => ({
          article: modification.sku, parent_article: fixture.productSku,
          export_to_marketplace: marketplaces.get(modification.sku),
          ...(options.includedParams.includes('images') ? { images: ['https://photo-shop.example/published.webp'] } : {})
        })) };
      },
      async importCatalog(_token, products) {
        imports = products;
        for (const product of products) marketplaces.set(product.article, product.export_to_marketplace);
      }
    }) });
    await feedService.processOperation(operation.id, await feedService.repository.connection());
    assert.equal(imports.length, 2);
    for (const item of imports) assert.deepEqual(item.export_to_marketplace.split(';').sort(), ['Facebook Feed', 'Google Feed for Merchant Center', 'Other feed']);
    assert.equal((await feedService.operation(operation.id)).status, 'completed');
  } finally {
    await pool.query('DELETE FROM search_horoshop_feed_operations WHERE photo_selection_id = $1', [selectionId]);
    await removePublicationFixture(fixture);
  }
});

test('marked feeds can be published independently of photos once, preserving the selection and existing channels', async () => {
  let photoImports = 0;
  const service = new HoroshopPhotoService({
    databasePool: pool,
    publicOrigin: 'https://panel.example',
    catalogService: { runExclusiveExternalWrite: (operation) => operation() },
    clientFactory: () => ({ async authenticate() { return 'token'; }, async importCatalog() { photoImports += 1; return {}; } })
  });
  const fixture = await createPublicationFixture(service, 2);
  const selectionId = fixture.selection.id;
  try {
    const marked = await service.setSelectionFeeds(selectionId, { productId: fixture.productId, google: true }, ids.admin);
    assert.deepEqual(marked.products[0].feeds, { google: true, facebook: false, eligible: false });
    const cookie = `${env.COOKIE_NAME}=${createAccessToken({ id: ids.admin, role: 'admin' })}`;
    const response = await request(app).post(`/api/search/horoshop/photos/selections/${selectionId}/feeds/publish`)
      .set('Cookie', cookie).set('Origin', new URL(photoMcpIssuer).origin).expect(202);
    const [operationId] = response.body.data.feedOperationIds;
    assert.ok(operationId);
    const repeat = await horoshopPhotoMcpService.publishSelectionFeeds(ids.admin, selectionId);
    assert.deepEqual(repeat.feedOperationIds, []);
    const selection = await service.selection(selectionId);
    assert.deepEqual(selection.products[0].feeds, { google: false, facebook: false, eligible: false });
    assert.equal(selection.products[0].modifications.length, 2);
    assert.equal(photoImports, 0);

    const marketplaces = new Map(fixture.modifications.map((modification) => [modification.sku, 'Other feed;Facebook Feed']));
    let imported = [];
    const feeds = new HoroshopFeedService({ clientFactory: () => ({
      async authenticate() { return 'token'; },
      async exportCatalog(_token, _offset, _limit, _articles, options) {
        assert.ok(!options.includedParams.includes('images'));
        return { nextOffset: null, products: fixture.modifications.map((modification) => ({
          article: modification.sku, parent_article: fixture.productSku, export_to_marketplace: marketplaces.get(modification.sku)
        })) };
      },
      async importCatalog(_token, products) {
        imported = products;
        for (const product of products) marketplaces.set(product.article, product.export_to_marketplace);
      }
    }) });
    await feeds.processOperation(operationId, await feeds.repository.connection());
    const operation = await feeds.operation(operationId);
    assert.equal(operation.status, 'completed');
    assert.equal(operation.photoRequiresPublished, false);
    assert.deepEqual(operation.action, { google: 'enable', facebook: 'keep' });
    assert.equal(imported.length, 2);
    for (const item of imported) assert.deepEqual(item.export_to_marketplace.split(';').sort(), ['Facebook Feed', 'Google Feed for Merchant Center', 'Other feed']);
    const history = await horoshopPhotoMcpService.feedOperations(ids.admin, selectionId);
    assert.equal(history.operations.length, 1);
    assert.equal(history.operations[0].id, operationId);
    assert.equal(history.operations[0].photoRequiresPublished, false);

    for (const draft of fixture.drafts) await addPublicationAsset(fixture, draft.id);
    const options = { selectionId, mode: 'append', userId: ids.admin };
    for (const draft of fixture.drafts) await service.publishDraft(draft.id, options);
    assert.equal((await horoshopPhotoMcpService.feedOperations(ids.admin, selectionId)).operations.length, 1);
    assert.equal(photoImports, 2);
  } finally {
    await pool.query('DELETE FROM search_horoshop_feed_operations WHERE photo_selection_id = $1', [selectionId]);
    await removePublicationFixture(fixture);
  }
});

test('successful selection publication clears its workspace selection and desktop queue atomically', async () => {
  let importCalls = 0;
  const service = new HoroshopPhotoService({
    databasePool: pool,
    publicOrigin: 'https://panel.example',
    catalogService: { runExclusiveExternalWrite: (operation) => operation() },
    clientFactory: () => ({
      async authenticate() { return 'token'; },
      async importCatalog() { importCalls += 1; return {}; }
    })
  });
  const fixture = await createPublicationFixture(service, 1);
  try {
    await addPublicationAsset(fixture, fixture.drafts[0].id);
    const batch = await service.createBatch({
      selectionId: fixture.selection.id,
      userId: ids.admin,
      executor: 'desktop'
    });
    await pool.query(`
      UPDATE search_horoshop_photo_runs
      SET status = 'success', completed_at = NOW()
      WHERE batch_id = $1
    `, [batch.id]);
    await pool.query(`
      UPDATE search_horoshop_photo_drafts
      SET parse_status = 'ready'
      WHERE id = $1
    `, [fixture.drafts[0].id]);
    await service.refreshBatch(batch.id);

    const result = await service.publishSelection(fixture.selection.id, {
      mode: 'replace',
      userId: ids.admin
    });

    assert.equal(importCalls, 1);
    assert.deepEqual(result, {
      publishedDrafts: 1,
      publishedArticles: 1,
      failedDrafts: 0,
      failedArticles: 0,
      failures: [],
      selectionCleared: true,
      remainingTargets: 0
    });
    assert.equal((await pool.query(
      'SELECT COUNT(*)::INTEGER AS count FROM search_horoshop_photo_selections WHERE id = $1',
      [fixture.selection.id]
    )).rows[0].count, 0);
    assert.equal((await pool.query(
      'SELECT COUNT(*)::INTEGER AS count FROM search_horoshop_photo_batches WHERE id = $1',
      [batch.id]
    )).rows[0].count, 0);
    assert.deepEqual((await pool.query(`
      SELECT publish_status, parse_status
      FROM search_horoshop_photo_drafts
      WHERE id = $1
    `, [fixture.drafts[0].id])).rows[0], {
      publish_status: 'published',
      parse_status: 'ready'
    });
    assert.equal((await pool.query(`
      SELECT COUNT(*)::INTEGER AS count
      FROM search_horoshop_photo_assets
      WHERE draft_id = $1
    `, [fixture.drafts[0].id])).rows[0].count, 1);
  } finally {
    await removePublicationFixture(fixture);
  }
});

test('a completed external publication can finish stale selection cleanup without publishing twice', async () => {
  let importCalls = 0;
  const service = new HoroshopPhotoService({
    databasePool: pool,
    publicOrigin: 'https://panel.example',
    catalogService: { runExclusiveExternalWrite: (operation) => operation() },
    clientFactory: () => ({
      async authenticate() { return 'token'; },
      async importCatalog() { importCalls += 1; return {}; }
    })
  });
  const fixture = await createPublicationFixture(service, 1);
  try {
    await addPublicationAsset(fixture, fixture.drafts[0].id);
    await pool.query(`
      UPDATE search_horoshop_photo_drafts
      SET publish_status = 'published', published_at = NOW(), published_by = $2
      WHERE id = $1
    `, [fixture.drafts[0].id, ids.admin]);

    const result = await service.publishSelection(fixture.selection.id, {
      mode: 'replace',
      userId: ids.admin
    });

    assert.equal(importCalls, 0);
    assert.equal(result.selectionCleared, true);
    assert.equal(result.remainingTargets, 0);
    assert.equal(result.publishedDrafts, 0);
    assert.equal((await pool.query(
      'SELECT COUNT(*)::INTEGER AS count FROM search_horoshop_photo_selections WHERE id = $1',
      [fixture.selection.id]
    )).rows[0].count, 0);
  } finally {
    await removePublicationFixture(fixture);
  }
});

test('publication preflight rejects invalid URLs and oversized assets without leaving publishing state', async () => {
  let importCalls = 0;
  const service = new HoroshopPhotoService({
    databasePool: pool,
    publicOrigin: 'https://panel.example',
    catalogService: { runExclusiveExternalWrite: (operation) => operation() },
    clientFactory: () => ({
      async authenticate() { return 'token'; },
      async importCatalog() { importCalls += 1; return {}; }
    })
  });
  const fixture = await createPublicationFixture(service, 1);
  try {
    await addPublicationAsset(fixture, fixture.drafts[0].id, { url: 'ftp://files.example/photo.webp' });
    await assert.rejects(
      () => service.publishDraft(fixture.drafts[0].id, { mode: 'replace', userId: ids.admin }),
      (error) => error?.code === 'HOROSHOP_PHOTO_URL_INVALID'
        && error.message.includes(fixture.modifications[0].sku)
    );
    assert.equal((await pool.query(`
      SELECT publish_status FROM search_horoshop_photo_drafts WHERE id = $1
    `, [fixture.drafts[0].id])).rows[0].publish_status, 'draft');

    await pool.query(`
      UPDATE media_library_assets
      SET url = '/media/catalog/library/oversized.webp', size_bytes = $2
      WHERE id = $1
    `, [fixture.mediaAssetIds[0], (5 * 1024 * 1024) + 1]);
    await assert.rejects(
      () => service.publishDraft(fixture.drafts[0].id, { mode: 'replace', userId: ids.admin }),
      (error) => error?.code === 'HOROSHOP_PHOTO_ASSET_TOO_LARGE'
        && error.message.includes(fixture.modifications[0].sku)
    );
    assert.equal((await pool.query(`
      SELECT publish_status FROM search_horoshop_photo_drafts WHERE id = $1
    `, [fixture.drafts[0].id])).rows[0].publish_status, 'draft');
    assert.equal(importCalls, 0);
  } finally {
    await removePublicationFixture(fixture);
  }
});

test('publication excludes inactive products and modifications before calling Horoshop', async () => {
  let importCalls = 0;
  const service = new HoroshopPhotoService({
    databasePool: pool,
    publicOrigin: 'https://panel.example',
    catalogService: { runExclusiveExternalWrite: (operation) => operation() },
    clientFactory: () => ({
      async authenticate() { return 'token'; },
      async importCatalog() { importCalls += 1; return {}; }
    })
  });
  const fixture = await createPublicationFixture(service, 1);
  try {
    await addPublicationAsset(fixture, fixture.drafts[0].id);
    await pool.query('UPDATE search_horoshop_products SET active = FALSE WHERE id = $1', [fixture.productId]);
    await assert.rejects(
      () => service.publishSelection(fixture.selection.id, { mode: 'replace', userId: ids.admin }),
      (error) => error?.code === 'HOROSHOP_PHOTO_PUBLICATION_EMPTY'
    );
    await assert.rejects(
      () => service.publishDraft(fixture.drafts[0].id, { mode: 'replace', userId: ids.admin }),
      (error) => error?.code === 'HOROSHOP_PHOTO_TARGET_INACTIVE'
        && error.message.includes(fixture.modifications[0].sku)
    );

    await pool.query('UPDATE search_horoshop_products SET active = TRUE WHERE id = $1', [fixture.productId]);
    await pool.query('UPDATE search_horoshop_modifications SET active = FALSE WHERE id = $1', [fixture.modifications[0].id]);
    await assert.rejects(
      () => service.publishSelection(fixture.selection.id, { mode: 'replace', userId: ids.admin }),
      (error) => error?.code === 'HOROSHOP_PHOTO_PUBLICATION_EMPTY'
    );
    await assert.rejects(
      () => service.publishDraft(fixture.drafts[0].id, { mode: 'replace', userId: ids.admin }),
      (error) => error?.code === 'HOROSHOP_PHOTO_TARGET_INACTIVE'
        && error.message.includes(fixture.modifications[0].sku)
    );
    assert.equal((await pool.query(`
      SELECT publish_status FROM search_horoshop_photo_drafts WHERE id = $1
    `, [fixture.drafts[0].id])).rows[0].publish_status, 'draft');
    assert.equal(importCalls, 0);
  } finally {
    await removePublicationFixture(fixture);
  }
});

test('per-article claim rolls back atomically when one grouped draft becomes stale', async () => {
  let importCalls = 0;
  let staleDraftId = '';
  const service = new HoroshopPhotoService({
    databasePool: pool,
    publicOrigin: 'https://panel.example',
    catalogService: { runExclusiveExternalWrite: (operation) => operation() },
    clientFactory: () => ({
      async authenticate() {
        await pool.query(`
          UPDATE search_horoshop_photo_drafts SET publish_status = 'published' WHERE id = $1
        `, [staleDraftId]);
        return 'token';
      },
      async importCatalog() { importCalls += 1; return {}; }
    })
  });
  const fixture = await createPublicationFixture(service, 1);
  try {
    await pool.query(`
      UPDATE search_horoshop_modifications SET sku = $2 WHERE id = $1
    `, [fixture.modifications[0].id, fixture.productSku]);
    fixture.modifications[0].sku = fixture.productSku;
    await addPublicationAsset(fixture, fixture.drafts[0].id);
    const commonDraft = await service.saveDraft({
      productId: fixture.productId,
      sourceUrl: 'https://supplier.example/common-gallery',
      userId: ids.admin
    });
    await addPublicationAsset(fixture, commonDraft.id);
    staleDraftId = fixture.drafts[0].id;

    const result = await service.publishDraftIds({
      draftIds: [commonDraft.id, fixture.drafts[0].id],
      mode: 'replace',
      userId: ids.admin
    });
    assert.equal(result.publishedDrafts, 0);
    assert.equal(result.publishedArticles, 0);
    assert.equal(result.failedDrafts, 2);
    assert.equal(result.failedArticles, 1);
    assert.equal(result.failures[0].code, 'HOROSHOP_PHOTO_DRAFT_NOT_PUBLISHABLE');
    assert.equal(importCalls, 0);

    const states = await Promise.all([commonDraft.id, fixture.drafts[0].id].map(async (draftId) => (
      await pool.query('SELECT publish_status FROM search_horoshop_photo_drafts WHERE id = $1', [draftId])
    ).rows[0].publish_status));
    assert.deepEqual(states, ['draft', 'published']);
  } finally {
    await removePublicationFixture(fixture);
  }
});

test('background queue reuses the shared scraper engine and stores a reviewable draft', async () => {
  const sourceImage = await sharp({
    create: { width: 800, height: 800, channels: 3, background: '#7656ff' }
  }).png().toBuffer();
  const service = new HoroshopPhotoService({
    databasePool: pool,
    scrape: async ({ url }) => ({
      images: [{ sourceUrl: `${url}/image.jpg`, buffer: sourceImage }],
      errors: [],
      diagnostics: { candidates: 1 }
    }),
    createAsset: async ({ originalName, folderId }, db) => {
      const id = randomUUID();
      const storageKey = `${id}.webp`;
      const inserted = await db.query(`
        INSERT INTO media_library_assets (
          id, original_name, storage_key, url, mime_type, size_bytes,
          original_size_bytes, width, height, content_sha256, folder_id
        ) VALUES ($1, $2, $3, $4, 'image/webp', 100, 120, 20, 20, $5, $6)
        RETURNING id, url
      `, [id, originalName, storageKey, `/media/catalog/library/${storageKey}`, id.replaceAll('-', '').padEnd(64, '0'), folderId]);
      return inserted.rows[0];
    }
  });
  const draft = await service.saveDraft({
    productId: ids.phone,
    modificationId: ids.blue,
    sourceUrl: 'https://supplier.example/example-one-blue',
    userId: null
  });
  const batch = await service.createBatch({ draftIds: [draft.id], userId: null });
  const run = await service.claimNextRun({ lockRows: false });
  const result = await service.processRun(run);
  const detail = await pool.query(`
    SELECT parse_status, media_folder_id FROM search_horoshop_photo_drafts WHERE id = $1
  `, [draft.id]);
  const assets = await pool.query(`
    SELECT COUNT(*)::INTEGER AS asset_count FROM search_horoshop_photo_assets WHERE draft_id = $1
  `, [draft.id]);

  assert.equal(batch.requestedCount, 1);
  assert.equal(result.status, 'success', result.errorMessage);
  assert.equal(detail.rows[0].parse_status, 'ready');
  assert.ok(detail.rows[0].media_folder_id);
  assert.equal(Number(assets.rows[0].asset_count), 1);
});

test('desktop accepts local files without a URL and keeps the selection in a manual draft', async (context) => {
  const { desktopService, photoService } = createDesktopHarness();
  const { horoshopPhotoDesktopService: server } = await import('../src/modules/search/horoshop/photo-desktop.service.js');
  context.mock.method(server, 'createAsset', desktopService.createAsset);
  context.mock.method(server, 'ensureTargetFolder', async () => ({ id: null }));
  const selection = await photoService.createSelection({ name: 'Local uploads', entries: ['PHONE-1-BLUE'], userId: ids.admin });
  const pairing = await desktopService.createPairing(ids.admin);
  const { accessToken } = await desktopService.claimPairing({ code: pairing.manualCode, deviceName: 'Local files' });
  const device = await desktopService.authenticate(accessToken);
  try {
    const job = (await desktopService.listJobs(device)).find((item) => item.selectionId === selection.id);
    assert.equal(job.supportsLocalFiles, true);
    const url = `/api/desktop/photo-parser/jobs/${job.id}`;
    const auth = (call) => call.set('Authorization', `Bearer ${accessToken}`);
    const mode = { adapterId: 'local-files' };
    await pool.query('UPDATE search_horoshop_photo_runs SET codex_source = $2::jsonb WHERE id = $1', [
      job.id, JSON.stringify({ sourceUrl: 'https://comfy.ua/phone-blue.html' })
    ]);
    const source = (input) => auth(request(app).put(`${url}/source`)).send(input);
    const upload = (buffer, sortOrder) => auth(request(app).post(`${url}/assets`))
      .query({ ...mode, sortOrder }).type('image/webp').send(buffer);
    await auth(request(app).post(`${url}/claim`)).expect(200);
    await source({ sourceUrl: '' }).expect(422);
    await source({ ...mode, sourceUrl: 'file:///C:/photo.png' }).expect(422);
    const image = (background) => sharp({ create: { width: 600, height: 600, channels: 3, background } }).webp().toBuffer();
    const blue = await image('blue');
    await upload(blue, 0).expect(409);
    await source(mode).expect(200);
    await upload(blue, 0).expect(201);
    await upload(blue, 0).expect(201);
    await upload(await image('red'), 1).expect(201);
    await auth(request(app).post(`${url}/complete`)).send({ ...mode, foundCount: 2 }).expect(200);
    const finalized = await pool.query('SELECT codex_source FROM search_horoshop_photo_runs WHERE id = $1', [job.id]);
    assert.equal(finalized.rows[0].codex_source, null);
    const draft = (await photoService.selection(selection.id)).products[0].modifications[0].draft;
    assert.equal(draft.sourceKind, 'local-files');
    assert.equal(draft.sourceUrl, '');
    assert.equal(draft.publishStatus, 'draft');
    assert.equal(draft.assets.length, 2);
    assert.ok(draft.assets.every((asset) => asset.sourceUrl === asset.url));
    assert.equal((await horoshopPhotoMcpService.selection(ids.admin, selection.id)).targets[0].status, 'transferred');
  } finally {
    await desktopService.revokeDevice(device.userId, device.id);
    await photoService.deleteSelection(selection.id);
  }
});

test('desktop batch with two modifications advances from 50 to 100 percent without stale runs', async () => {
  const { photoService, desktopService } = createDesktopHarness();
  const selection = await photoService.createSelection({
    name: 'Two modification progress',
    entries: ['PHONE-1'],
    userId: ids.admin
  });
  const pairing = await desktopService.createPairing(ids.admin);
  const claimed = await desktopService.claimPairing({
    code: pairing.manualCode,
    deviceName: 'Two target parser',
    appVersion: '0.9.3',
    installationId: randomUUID(),
    capabilities: { upload: true }
  });
  const device = await desktopService.authenticate(claimed.accessToken);
  const jobs = await desktopService.listJobs(device);
  assert.equal(jobs.length, 2);
  assert.equal(new Set(jobs.map((item) => item.batchId)).size, 1);
  assert.deepEqual(
    jobs.map((item) => item.modificationId),
    selection.products[0].modifications.map((item) => item.id)
  );
  assert.deepEqual(jobs.map((item) => item.queuePosition), [0, 1]);

  const image = await sharp({
    create: { width: 900, height: 900, channels: 3, background: '#3a76ff' }
  }).webp().toBuffer();
  for (const [index, queuedJob] of jobs.entries()) {
    const job = await desktopService.claimJob(device, queuedJob.id);
    await desktopService.uploadAsset(device, job.id, {
      buffer: image,
      sourceUrl: `https://supplier.example/two-targets/${index + 1}.webp`,
      sortOrder: 0,
      originalName: `${job.sku}-${index + 1}.webp`
    });
    await desktopService.completeJob(device, job.id, {
      sourceUrl: `https://supplier.example/two-targets/${index + 1}`,
      adapterId: 'builtin-test',
      foundCount: 1,
      errors: []
    });
    const batch = await pool.query('SELECT status, completed_at FROM search_horoshop_photo_batches WHERE id = $1', [job.batchId]);
    assert.equal(batch.rows[0].status, index === 0 ? 'queued' : 'completed');
    assert.equal(Boolean(batch.rows[0].completed_at), index === 1);
    const progress = await photoService.loadBatch(job.batchId);
    if (index === 0) {
      assert.equal(progress.status, 'queued');
      assert.deepEqual(progress.counts, { queued: 1, running: 0, success: 1, partial: 0, failed: 0 });
    } else {
      assert.equal(progress.status, 'completed');
      assert.deepEqual(progress.counts, { queued: 0, running: 0, success: 2, partial: 0, failed: 0 });
    }
  }

  const finalized = await pool.query(`
    SELECT draft.parse_status, draft.source_run_id, COUNT(asset.id)::INTEGER AS asset_count
    FROM search_horoshop_photo_drafts AS draft
    INNER JOIN search_horoshop_photo_assets AS asset ON asset.draft_id = draft.id
    WHERE draft.source_selection_id = $1
    GROUP BY draft.id, draft.parse_status, draft.source_run_id
    ORDER BY draft.id
  `, [selection.id]);
  assert.equal(finalized.rows.length, 2);
  assert.ok(finalized.rows.every((row) => row.parse_status === 'ready' && row.source_run_id && row.asset_count === 1));
  assert.equal(await photoService.activeBatch({ selectionId: selection.id, userId: ids.admin }), null);
  assert.deepEqual(await desktopService.listJobs(device), []);

  const finalizedMediaIds = await pool.query(`
    SELECT asset.media_asset_id
    FROM search_horoshop_photo_assets AS asset
    INNER JOIN search_horoshop_photo_drafts AS draft ON draft.id = asset.draft_id
    WHERE draft.source_selection_id = $1
  `, [selection.id]);
  await photoService.deleteSelection(selection.id);
  assert.equal((await pool.query(`
    SELECT COUNT(*)::INTEGER AS asset_count
    FROM search_horoshop_photo_assets
    WHERE media_asset_id = ANY($1::uuid[])
  `, [finalizedMediaIds.rows.map((row) => row.media_asset_id)])).rows[0].asset_count, 0);
  assert.equal((await pool.query(`
    SELECT COUNT(*)::INTEGER AS media_count
    FROM media_library_assets
    WHERE id = ANY($1::uuid[])
  `, [finalizedMediaIds.rows.map((row) => row.media_asset_id)])).rows[0].media_count, 0);
  await desktopService.revokeDevice(device.userId, device.id);
});

test('desktop parser pairs securely, claims a selection and completes a reviewable draft', async () => {
  const { photoService, desktopService } = createDesktopHarness();
  const selection = await photoService.createSelection({
    name: 'Desktop parser flow',
    entries: ['PHONE-2'],
    userId: ids.admin
  });
  const pairing = await desktopService.createPairing(ids.admin);
  const claimed = await desktopService.claimPairing({
    code: pairing.manualCode,
    deviceName: 'Test Windows parser',
    appVersion: '0.9.0',
    installationId: randomUUID(),
    capabilities: { upload: true }
  });
  const device = await desktopService.authenticate(claimed.accessToken);
  const jobs = await desktopService.listJobs(device);

  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].selectionId, selection.id);
  assert.equal(jobs[0].sku, 'PHONE-2');
  assert.equal(jobs[0].title, 'Смартфон з однаковою назвою');
  assert.deepEqual((await desktopService.listJobs(device)).map((item) => item.id), [jobs[0].id]);

  const job = await desktopService.claimJob(device, jobs[0].id);
  await desktopService.saveSource(device, job.id, {
    sourceUrl: 'https://supplier.example/phone-2',
    adapterId: 'builtin-test'
  });
  const image = await sharp({
    create: { width: 900, height: 900, channels: 3, background: '#ffd500' }
  }).webp().toBuffer();
  await desktopService.uploadAsset(device, job.id, {
    buffer: image,
    sourceUrl: 'https://supplier.example/phone-2/front.webp',
    sortOrder: 0,
    originalName: 'PHONE-2-1.webp'
  });
  const replaceDraftAssets = photoService.replaceDraftAssets.bind(photoService);
  photoService.replaceDraftAssets = async (run, prepared, options) => {
    assert.equal(run.id, job.id);
    assert.equal(prepared.length, 1);
    assert.ok(options?.db, 'asset replacement must share the completion transaction');
    throw new Error('Simulated failure during atomic finalization');
  };
  try {
    await assert.rejects(
      () => desktopService.completeJob(device, job.id, {
        sourceUrl: 'https://supplier.example/phone-2',
        adapterId: 'builtin-test',
        foundCount: 1,
        errors: []
      }),
      /Simulated failure during atomic finalization/
    );
  } finally {
    photoService.replaceDraftAssets = replaceDraftAssets;
  }
  const rolledBack = await pool.query(`
    SELECT run.status, draft.parse_status, COALESCE(upload.upload_count, 0)::INTEGER AS upload_count
    FROM search_horoshop_photo_runs AS run
    INNER JOIN search_horoshop_photo_drafts AS draft ON draft.id = run.draft_id
    LEFT JOIN (
      SELECT run_id, COUNT(*)::INTEGER AS upload_count
      FROM search_horoshop_photo_run_uploads
      GROUP BY run_id
    ) AS upload ON upload.run_id = run.id
    WHERE run.id = $1
  `, [job.id]);
  assert.deepEqual(rolledBack.rows[0], { status: 'running', parse_status: 'running', upload_count: 1 });

  const stagedUpload = await pool.query(`
    SELECT media_asset_id, source_url, content_sha256, sort_order
    FROM search_horoshop_photo_run_uploads
    WHERE run_id = $1
  `, [job.id]);
  await pool.query(`
    INSERT INTO search_horoshop_photo_assets (
      draft_id, media_asset_id, source_url, content_sha256, selected, sort_order
    ) VALUES ($1, $2, $3, $4, TRUE, $5)
  `, [
    jobs[0].draftId,
    stagedUpload.rows[0].media_asset_id,
    stagedUpload.rows[0].source_url,
    stagedUpload.rows[0].content_sha256,
    stagedUpload.rows[0].sort_order
  ]);
  await pool.query(`
    UPDATE search_horoshop_photo_drafts
    SET parse_status = 'ready', source_selection_id = $2, source_run_id = NULL
    WHERE id = $1
  `, [jobs[0].draftId, selection.id]);

  const refreshBatch = photoService.refreshBatch.bind(photoService);
  photoService.refreshBatch = async () => {
    throw new Error('Simulated derived batch refresh failure');
  };
  let completed;
  try {
    completed = await desktopService.completeJob(device, job.id, {
      sourceUrl: 'https://supplier.example/phone-2',
      adapterId: 'builtin-test',
      foundCount: 1,
      errors: []
    });
    const derivedBatch = await photoService.loadBatch(job.batchId);
    assert.equal(derivedBatch.status, 'completed');
    assert.deepEqual(derivedBatch.counts, { queued: 0, running: 0, success: 1, partial: 0, failed: 0 });
  } finally {
    photoService.refreshBatch = refreshBatch;
  }
  await refreshBatch(job.batchId);
  const draft = await pool.query(`
    SELECT parse_status, publish_status, source_url, source_selection_id, source_run_id
    FROM search_horoshop_photo_drafts WHERE id = $1
  `, [jobs[0].draftId]);
  const assets = await pool.query(`
    SELECT media_asset_id FROM search_horoshop_photo_assets WHERE draft_id = $1
  `, [jobs[0].draftId]);

  assert.deepEqual(completed, { status: 'success', foundCount: 1, savedCount: 1, errors: [] });
  assert.equal(draft.rows[0].parse_status, 'ready');
  assert.equal(draft.rows[0].publish_status, 'draft');
  assert.equal(draft.rows[0].source_url, 'https://supplier.example/phone-2');
  assert.equal(draft.rows[0].source_selection_id, selection.id);
  assert.equal(draft.rows[0].source_run_id, job.id);
  assert.equal(assets.rows.length, 1);
  assert.deepEqual(await desktopService.completeJob(device, job.id, {
    sourceUrl: 'https://supplier.example/phone-2',
    adapterId: 'builtin-test',
    foundCount: 1,
    errors: []
  }), completed);
  assert.equal((await pool.query(`
    SELECT COUNT(*)::INTEGER AS asset_count
    FROM search_horoshop_photo_assets
    WHERE draft_id = $1
  `, [jobs[0].draftId])).rows[0].asset_count, 1);

  await pool.query(`
    UPDATE search_horoshop_photo_drafts
    SET source_run_id = NULL, parse_status = 'queued'
    WHERE id = $1
  `, [jobs[0].draftId]);
  const recoveredTerminalBatch = await photoService.loadBatch(job.batchId);
  const recoveredTerminalDraft = await pool.query(`
    SELECT source_run_id, parse_status
    FROM search_horoshop_photo_drafts
    WHERE id = $1
  `, [jobs[0].draftId]);
  assert.equal(recoveredTerminalBatch.status, 'completed');
  assert.deepEqual(recoveredTerminalDraft.rows[0], { source_run_id: job.id, parse_status: 'ready' });

  const finishedRun = await pool.query(`
    SELECT created_at, completed_at
    FROM search_horoshop_photo_runs
    WHERE id = $1
  `, [job.id]);
  const duplicateSelection = await photoService.createSelection({
    name: 'Concurrent selection for the same draft',
    entries: ['PHONE-2'],
    userId: ids.admin
  });
  const duplicateBatch = await pool.query(`
    INSERT INTO search_horoshop_photo_batches (
      connection_id, generation, selection_id, selection_based,
      requested_count, created_by, created_at
    ) VALUES ($1, $2, $3, TRUE, 1, $4, $5)
    RETURNING id
  `, [ids.connection, ids.generation, duplicateSelection.id, ids.admin, finishedRun.rows[0].created_at]);
  const duplicateRun = await pool.query(`
    INSERT INTO search_horoshop_photo_runs (
      batch_id, draft_id, source_url, executor, created_at
    ) VALUES ($1, $2, '', 'desktop', $3)
    RETURNING id
  `, [duplicateBatch.rows[0].id, jobs[0].draftId, finishedRun.rows[0].created_at]);
  await pool.query(`
    UPDATE search_horoshop_photo_drafts
    SET source_run_id = $2
    WHERE id = $1
  `, [jobs[0].draftId, duplicateRun.rows[0].id]);

  const repairedBatch = await photoService.loadBatch(duplicateBatch.rows[0].id);
  assert.equal(repairedBatch.status, 'completed');
  assert.deepEqual(repairedBatch.counts, { queued: 0, running: 0, success: 1, partial: 0, failed: 0 });
  assert.equal(repairedBatch.items[0].savedCount, 1);
  assert.equal((await desktopService.listJobs(device)).length, 0);

  await pool.query(`
    UPDATE search_horoshop_photo_drafts
    SET source_run_id = NULL, source_selection_id = $2, parse_status = 'ready'
    WHERE id = $1
  `, [jobs[0].draftId, selection.id]);
  const intentionalRetry = await photoService.createBatch({
    selectionId: selection.id,
    userId: ids.admin,
    executor: 'desktop'
  });
  assert.equal(intentionalRetry.counts.queued, 1);
  assert.equal((await photoService.loadBatch(intentionalRetry.id)).counts.queued, 1);
  await pool.query('DELETE FROM search_horoshop_photo_batches WHERE id = $1', [intentionalRetry.id]);
  await pool.query("UPDATE search_horoshop_photo_drafts SET parse_status = 'ready' WHERE id = $1", [jobs[0].draftId]);

  await photoService.deleteSelection(selection.id);
  const discardedDraft = await pool.query(`
    SELECT parse_status, publish_status, source_url, source_selection_id, found_count
    FROM search_horoshop_photo_drafts WHERE id = $1
  `, [jobs[0].draftId]);
  const discardedPhotos = await pool.query(`
    SELECT id FROM search_horoshop_photo_assets WHERE draft_id = $1
  `, [jobs[0].draftId]);
  const discardedMedia = await pool.query(`
    SELECT id FROM media_library_assets WHERE id = $1
  `, [assets.rows[0].media_asset_id]);
  assert.deepEqual(discardedDraft.rows[0], {
    parse_status: 'idle',
    publish_status: 'draft',
    source_url: '',
    source_selection_id: null,
    found_count: 0
  });
  assert.equal(discardedPhotos.rows.length, 0);
  assert.equal(discardedMedia.rows.length, 0);

  const recreatedSelection = await photoService.createSelection({
    name: 'Recreated after discarding unpublished photos',
    entries: ['PHONE-2'],
    userId: ids.admin
  });
  assert.deepEqual(recreatedSelection.products[0].commonDraft.assets, []);
  assert.deepEqual(recreatedSelection.products[0].commonDraft.currentImages, [
    'https://photo-shop.example/current-phone-2.webp'
  ]);
  const legacyMediaId = randomUUID();
  const legacyPhotoId = randomUUID();
  const legacyHash = legacyMediaId.replaceAll('-', '').padEnd(64, '0');
  const legacyFolder = await pool.query(`
    SELECT media_folder_id FROM search_horoshop_photo_drafts WHERE id = $1
  `, [jobs[0].draftId]);
  await pool.query(`
    INSERT INTO media_library_assets (
      id, original_name, storage_key, url, mime_type, size_bytes,
      original_size_bytes, width, height, content_sha256, folder_id
    ) VALUES ($1, 'legacy.webp', $2, $3, 'image/webp', 100, 100, 900, 900, $4, $5)
  `, [
    legacyMediaId,
    `legacy-${legacyMediaId}.webp`,
    `/media/catalog/library/legacy-${legacyMediaId}.webp`,
    legacyHash,
    legacyFolder.rows[0].media_folder_id
  ]);
  await pool.query(`
    INSERT INTO search_horoshop_photo_assets (
      id, draft_id, media_asset_id, source_url, content_sha256, selected, sort_order
    ) VALUES ($1, $2, $3, 'https://legacy.example/photo.webp', $4, TRUE, 0)
  `, [legacyPhotoId, jobs[0].draftId, legacyMediaId, legacyHash]);
  await pool.query(`
    UPDATE search_horoshop_photo_drafts
    SET parse_status = 'ready', publish_status = 'draft', source_selection_id = NULL,
        source_run_id = NULL,
        source_url = 'https://legacy.example/product', found_count = 1
    WHERE id = $1
  `, [jobs[0].draftId]);
  await photoService.deleteSelection(recreatedSelection.id);
  const legacyPhotosAfterDelete = await pool.query(`
    SELECT id FROM search_horoshop_photo_assets WHERE id = $1
  `, [legacyPhotoId]);
  const legacyMediaAfterDelete = await pool.query(`
    SELECT id FROM media_library_assets WHERE id = $1
  `, [legacyMediaId]);
  assert.equal(legacyPhotosAfterDelete.rows.length, 0);
  assert.equal(legacyMediaAfterDelete.rows.length, 0);
  await photoService.deleteSelection(duplicateSelection.id);

  const newSelection = await photoService.createSelection({
    name: 'Created after pairing',
    entries: ['PHONE-1-BLUE'],
    userId: ids.admin
  });
  const newJobs = await desktopService.listJobs(device);
  assert.equal(newJobs.length, 1);
  assert.equal(newJobs[0].selectionId, newSelection.id);
  assert.equal(newJobs[0].sku, 'PHONE-1-BLUE');
  assert.equal(newJobs[0].title, 'Смартфон Example One');
  assert.deepEqual((await desktopService.listJobs(device)).map((item) => item.id), [newJobs[0].id]);
  const activeSnapshot = await desktopService.queueSnapshot(device);
  assert.deepEqual(activeSnapshot.jobs.map((item) => item.id), [newJobs[0].id]);
  assert.ok(activeSnapshot.activeSelectionIds.includes(newSelection.id));

  await photoService.deleteSelection(newSelection.id);
  assert.deepEqual(await desktopService.listJobs(device), []);
  const clearedSnapshot = await desktopService.queueSnapshot(device);
  assert.deepEqual(clearedSnapshot.jobs, []);
  assert.equal(clearedSnapshot.activeSelectionIds.includes(newSelection.id), false);
  const deletedBatch = await pool.query('SELECT id FROM search_horoshop_photo_batches WHERE id = $1', [newJobs[0].batchId]);
  assert.equal(deletedBatch.rows.length, 0);

  const cascadedSelection = await photoService.createSelection({
    name: 'Deleted outside photo service',
    entries: ['PHONE-1-BLACK'],
    userId: ids.admin
  });
  const cascadedJobs = await desktopService.listJobs(device);
  assert.equal(cascadedJobs.length, 1);
  assert.equal(cascadedJobs[0].selectionId, cascadedSelection.id);

  await pool.query('DELETE FROM search_horoshop_photo_selections WHERE id = $1', [cascadedSelection.id]);

  assert.deepEqual(await desktopService.listJobs(device), []);
  const cascadedBatch = await pool.query('SELECT id FROM search_horoshop_photo_batches WHERE id = $1', [cascadedJobs[0].batchId]);
  assert.equal(cascadedBatch.rows.length, 0);

  const legacySelection = await photoService.createSelection({
    name: 'Legacy orphaned queue',
    entries: ['PHONE-1'],
    userId: ids.admin
  });
  const legacyJobs = await desktopService.listJobs(device);
  assert.equal(legacyJobs.length, 2);
  await pool.query(`
    UPDATE search_horoshop_photo_runs SET source_url = 'https://supplier.example/legacy'
    WHERE id = $1
  `, [legacyJobs[0].id]);
  await pool.query(`
    UPDATE search_horoshop_photo_batches SET selection_id = NULL WHERE id = $1
  `, [legacyJobs[0].batchId]);
  await pool.query('DELETE FROM search_horoshop_photo_selections WHERE id = $1', [legacySelection.id]);

  assert.equal(await photoService.activeBatch(), null);
  assert.deepEqual(await desktopService.listJobs(device), []);
  const legacyBatch = await pool.query('SELECT id FROM search_horoshop_photo_batches WHERE id = $1', [legacyJobs[0].batchId]);
  assert.equal(legacyBatch.rows.length, 0);

  await desktopService.revokeDevice(device.userId, device.id);
  await assert.rejects(
    () => desktopService.authenticate(claimed.accessToken),
    (error) => error?.code === 'PHOTO_DESKTOP_DEVICE_REVOKED'
  );
});

test('verified publication removes only successful draft media, prunes empty folders and keeps durable history', async () => {
  const removed = [];
  let fixture;
  const remote = new Map();
  const service = new HoroshopPhotoService({
    databasePool: pool, publicOrigin: 'https://panel.example',
    removePublishedImage: async (key) => { removed.push(key); },
    catalogService: { runExclusiveExternalWrite: (operation) => operation() },
    clientFactory: () => ({
      async authenticate() { return 'token'; },
      async verifyPhotoFiles(urls) { assert.ok(urls.every((url) => url.startsWith('https://photo-shop.example/'))); },
      async exportCatalog() { return { products: [{ article: fixture.productSku, modifications:
        fixture.modifications.map((item) => ({ article: item.sku, images: remote.get(item.sku) || [] })) }], nextOffset: null }; },
      async importCatalog(_token, [payload]) {
        if (payload.article === fixture.modifications[1].sku) throw new Error('upstream failure');
        remote.set(payload.article, ['https://photo-shop.example/content/images/upload.webp']);
        return {};
      }
    })
  });
  fixture = await createPublicationFixture(service, 2);
  const rootId = randomUUID();
  const folderId = randomUUID();
  try {
    await pool.query("INSERT INTO media_library_folders (id, name) VALUES ($1, 'Cleanup root')", [rootId]);
    await pool.query("INSERT INTO media_library_folders (id, name, parent_id) VALUES ($1, 'Cleanup product', $2)", [folderId, rootId]);
    for (const draft of fixture.drafts) await addPublicationAsset(fixture, draft.id);
    // An intentionally deselected photo is also temporary once its draft's
    // selected gallery has been confirmed at the destination.
    const extra = await addPublicationAsset(fixture, fixture.drafts[0].id);
    await pool.query('UPDATE search_horoshop_photo_assets SET selected = FALSE WHERE id = $1', [extra.photoAssetId]);
    await pool.query('UPDATE media_library_assets SET folder_id = $2 WHERE id IN ($1, $3)',
      [fixture.mediaAssetIds[0], folderId, extra.mediaAssetId]);
    await pool.query('UPDATE search_horoshop_photo_drafts SET media_folder_id = $2 WHERE id = $1', [fixture.drafts[0].id, folderId]);
    const result = await service.publishSelection(fixture.selection.id, { mode: 'replace', userId: ids.admin });
    assert.equal(result.publishedDrafts, 1);
    assert.equal(result.failedDrafts, 1);
    assert.equal(result.selectionCleared, false);
    assert.equal(removed.length, 2);
    assert.equal((await pool.query('SELECT id FROM media_library_assets WHERE id = $1', [fixture.mediaAssetIds[0]])).rows.length, 0);
    assert.equal((await pool.query('SELECT id FROM media_library_assets WHERE id = $1', [fixture.mediaAssetIds[1]])).rows.length, 1);
    assert.equal((await pool.query('SELECT id FROM media_library_folders WHERE id IN ($1, $2)', [rootId, folderId])).rows.length, 0);
    const history = (await service.publicationHistory()).filter((item) => item.article.startsWith(fixture.productSku));
    assert.equal(history.length, 2);
    const success = history.find((item) => item.outcome === 'published');
    assert.equal(success.photoCount, 1);
    assert.equal(success.verificationStatus, 'verified');
    assert.equal(success.cleanupStatus, 'completed');
    assert.ok(success.publishedAt);
    assert.ok(success.verifiedAt);
    assert.equal(history.find((item) => item.outcome === 'failed').cleanupStatus, 'retained');
    await removePublicationFixture(fixture);
    assert.equal((await service.publicationHistory()).filter((item) => item.article.startsWith(fixture.productSku)).length, 2);
  } finally { await removePublicationFixture(fixture); }
});

test('unconfirmed uploads keep media and are verified again without reimporting', async () => {
  let fixture;
  let imported = 0;
  let confirmed = false;
  let fileAvailable = false;
  const service = new HoroshopPhotoService({
    databasePool: pool, publicOrigin: 'https://panel.example', removePublishedImage: async () => {},
    catalogService: { runExclusiveExternalWrite: (operation) => operation() },
    clientFactory: () => ({
      async authenticate() { return 'token'; },
      async verifyPhotoFiles() { if (!fileAvailable) throw new Error('remote image is unavailable'); },
      async exportCatalog() { return { products: [{ article: fixture.modifications[0].sku,
        parent_article: fixture.productSku, images: [confirmed ? 'https://photo-shop.example/new.webp' : 'https://photo-shop.example/old.webp'] }], nextOffset: null }; },
      async importCatalog() { imported += 1; return {}; }
    })
  });
  fixture = await createPublicationFixture(service, 1);
  try {
    await addPublicationAsset(fixture, fixture.drafts[0].id);
    await service.publishSelection(fixture.selection.id, { mode: 'replace', userId: ids.admin });
    assert.equal((await pool.query('SELECT id FROM media_library_assets WHERE id = $1', [fixture.mediaAssetIds[0]])).rows.length, 1);
    let record = (await service.publicationHistory()).find((row) => row.article === fixture.modifications[0].sku);
    assert.equal(record.verificationStatus, 'pending');
    confirmed = true;
    await pool.query('UPDATE search_horoshop_photo_publications SET next_check_at = $2 WHERE id = $1', [record.id, new Date(Date.now() - 60_000)]);
    await service.processPublicationCleanup();
    assert.equal((await pool.query('SELECT id FROM media_library_assets WHERE id = $1', [fixture.mediaAssetIds[0]])).rows.length, 1);
    fileAvailable = true;
    await pool.query('UPDATE search_horoshop_photo_publications SET next_check_at = $2 WHERE id = $1', [record.id, new Date(Date.now() - 60_000)]);
    await service.processPublicationCleanup();
    assert.equal(imported, 1);
    assert.equal((await pool.query('SELECT id FROM media_library_assets WHERE id = $1', [fixture.mediaAssetIds[0]])).rows.length, 0);
    record = (await service.publicationHistory()).find((row) => row.id === record.id);
    assert.equal(record.verificationStatus, 'verified');
    assert.equal(record.cleanupStatus, 'completed');
  } finally { await removePublicationFixture(fixture); }
});

test('physical cleanup retries after a filesystem failure without losing history or storage keys', async () => {
  let fixture;
  let uploaded = false;
  let writable = false;
  let attempts = 0;
  const service = new HoroshopPhotoService({
    databasePool: pool, publicOrigin: 'https://panel.example',
    removePublishedImage: async () => { attempts += 1; if (!writable) throw new Error('disk unavailable'); },
    catalogService: { runExclusiveExternalWrite: (operation) => operation() },
    clientFactory: () => ({
      async authenticate() { return 'token'; },
      async verifyPhotoFiles() {},
      async exportCatalog() { return { products: [{ article: fixture.modifications[0].sku,
        parent_article: fixture.productSku, images: uploaded ? ['https://photo-shop.example/new.webp'] : [] }], nextOffset: null }; },
      async importCatalog() { uploaded = true; return {}; }
    })
  });
  fixture = await createPublicationFixture(service, 1);
  try {
    await addPublicationAsset(fixture, fixture.drafts[0].id);
    await service.publishSelection(fixture.selection.id, { mode: 'append', userId: ids.admin });
    const history = (await service.publicationHistory()).find((row) => row.article === fixture.modifications[0].sku);
    assert.equal(history.verificationStatus, 'verified');
    assert.equal(history.cleanupStatus, 'pending');
    assert.equal(attempts, 1);
    writable = true;
    await service.publicationCleanup.flushFiles();
    assert.equal(attempts, 2);
    assert.equal((await service.publicationHistory()).find((row) => row.id === history.id).cleanupStatus, 'completed');
  } finally { await removePublicationFixture(fixture); }
});

test('cleanup preserves media referenced by another draft and media belonging to a new parse', async () => {
  for (const changedDraft of [false, true]) {
    let fixture;
    let uploaded = false;
    const removed = [];
    const service = new HoroshopPhotoService({
      databasePool: pool, publicOrigin: 'https://panel.example',
      removePublishedImage: async (key) => { removed.push(key); },
      catalogService: { runExclusiveExternalWrite: (operation) => operation() },
      clientFactory: () => ({
        async authenticate() { return 'token'; },
        async exportCatalog() {
          if (uploaded && changedDraft) await pool.query(
            "UPDATE search_horoshop_photo_drafts SET parse_status = 'running' WHERE id = $1", [fixture.drafts[0].id]);
          return { products: [{ article: fixture.modifications[0].sku, parent_article: fixture.productSku,
            images: uploaded ? ['https://photo-shop.example/shared.webp'] : [] }], nextOffset: null };
        },
        async verifyPhotoFiles() {},
        async importCatalog() { uploaded = true; return {}; }
      })
    });
    fixture = await createPublicationFixture(service, 2);
    try {
      const asset = await addPublicationAsset(fixture, fixture.drafts[0].id);
      if (!changedDraft) {
        const source = (await pool.query('SELECT * FROM search_horoshop_photo_assets WHERE id = $1', [asset.photoAssetId])).rows[0];
        await pool.query(`
          INSERT INTO search_horoshop_photo_assets (draft_id, media_asset_id, source_url, content_sha256)
          VALUES ($1, $2, $3, $4)
        `, [fixture.drafts[1].id, asset.mediaAssetId, source.source_url, source.content_sha256]);
      }
      await service.publishDraft(fixture.drafts[0].id, { mode: 'replace', userId: ids.admin });
      assert.equal(removed.length, 0);
      assert.equal((await pool.query('SELECT id FROM media_library_assets WHERE id = $1', [asset.mediaAssetId])).rows.length, 1);
      const record = (await service.publicationHistory()).find((row) => row.article === fixture.modifications[0].sku);
      assert.equal(record.verificationStatus, 'verified');
      assert.equal(record.cleanupStatus, 'retained');
      assert.equal(record.retainedCount, 1);
    } finally { await removePublicationFixture(fixture); }
  }
});

test('disconnect removes selections, drafts and their generated media', async () => {
  const repository = new HoroshopCatalogRepository(pool);
  const service = new HoroshopCatalogService({ repository });
  let result;
  try {
    result = await service.disconnect('photo-shop.example', null);
  } catch (error) {
    const connection = await repository.getConnection();
    throw new Error(connection?.lastError || error.message, { cause: error });
  }

  assert.deepEqual(result, { categories: 0, stickers: 0, products: 2, modifications: 2 });
  assert.ok((await pool.query('SELECT id FROM search_horoshop_photo_publications LIMIT 1')).rows.length,
    'publication history survives disconnect');
  for (const table of [
    'search_horoshop_photo_selections',
    'search_horoshop_photo_drafts',
    'search_horoshop_photo_assets',
    'media_library_assets',
    'media_library_folders'
  ]) {
    const count = await pool.query(`SELECT COUNT(*) AS count FROM ${table}`);
    assert.equal(Number(count.rows[0].count), 0, table);
  }
});
