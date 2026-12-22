import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'pg-mem://horoshop-catalog-tests';
process.env.JWT_SECRET = '0123456789abcdef0123456789abcdef';
process.env.COOKIE_SECURE = 'false';

const { pool, query } = await import('../src/db/pool.js');
const { runMigrations } = await import('../src/db/migrate.js');
const {
  HoroshopApiError,
  HoroshopClient,
  normalizeHoroshopStoreDomain
} = await import('../src/modules/search/horoshop/horoshop.client.js');
const {
  normalizeHoroshopProducts,
  normalizeHoroshopStickers
} = await import('../src/modules/search/horoshop/catalog.normalizer.js');
const {
  HoroshopCatalogRepository
} = await import('../src/modules/search/horoshop/catalog.repository.js');
const {
  HoroshopCatalogService
} = await import('../src/modules/search/horoshop/catalog.service.js');
const { nextHoroshopCatalogSyncAt } = await import('../src/modules/search/horoshop/catalog.schedule.js');

before(async () => {
  await runMigrations();
});

after(async () => {
  await pool.end();
});

test('automatic sync due time follows the configured interval and last successful run', () => {
  const status = {
    configured: true, status: 'connected', lastSyncAt: '2026-10-07T10:00:00.000Z', pollingIntervalMinutes: 30
  };
  assert.equal(nextHoroshopCatalogSyncAt(status), '2026-10-07T10:30:00.000Z');
  assert.equal(nextHoroshopCatalogSyncAt({ ...status, status: 'syncing' }), null);
  assert.equal(nextHoroshopCatalogSyncAt({ ...status, lastSyncAt: null }), null);
  assert.equal(nextHoroshopCatalogSyncAt({ ...status, configured: false }), null);
});

test('Horoshop client validates public HTTPS domains and follows API envelopes and pagination', async () => {
  assert.equal(normalizeHoroshopStoreDomain('Shop.Example.COM').hostname, 'shop.example.com');
  assert.throws(() => normalizeHoroshopStoreDomain('http://shop.example.com'), /plain HTTPS/u);
  assert.throws(() => normalizeHoroshopStoreDomain('https://127.0.0.1'), /Private network/u);
  assert.throws(() => normalizeHoroshopStoreDomain('https://shop.example.com/path'), /plain HTTPS/u);

  const calls = [];
  const responses = [
    { status: 'OK', response: { token: 'session-token' } },
    { status: 'OK', response: { pages: [{ id: 10 }] } },
    { status: 'OK', response: { pages: [{ id: 11, parent: 10 }] } },
    { status: 'OK', response: { icons: [{ id: 14, title: 'Вживаний', enabled: 1 }] } },
    { status: 'OK', response: { products: [{ id: 1 }], total: 2 } },
    { status: 'OK', response: { imported: 1 } }
  ];
  const client = new HoroshopClient('shop.example.com', {
    fetchImplementation: async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response(JSON.stringify(responses.shift()), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    },
    lookupImplementation: async () => [{ address: '93.184.216.34', family: 4 }],
    sleep: async () => {}
  });

  const token = await client.authenticate('api-admin', 'secret');
  assert.equal(token, 'session-token');
  assert.deepEqual(await client.exportCategories(token), [{ id: 10 }]);
  assert.deepEqual(await client.exportCategories(token, 10), [{ id: 11, parent: 10 }]);
  assert.deepEqual(await client.exportStickers(token), [{ id: 14, title: 'Вживаний', enabled: 1 }]);
  assert.deepEqual(await client.exportCatalog(token, 0, 1), {
    products: [{ id: 1 }],
    nextOffset: 1,
    total: 2
  });
  assert.deepEqual(await client.importCatalog(token, [{ article: 'PHONE-1', accessories: ['CASE-1'] }]), {
    imported: 1
  });
  assert.deepEqual(calls.map((call) => new URL(call.url).pathname), [
    '/api/auth/', '/api/pages/export/', '/api/pages/export/', '/api/icons/export/',
    '/api/catalog/export/', '/api/catalog/import/'
  ]);
  assert.deepEqual(calls[1].body, { token: 'session-token', parent: 0 });
  assert.deepEqual(calls[2].body, { token: 'session-token', parent: 10 });
  assert.deepEqual(calls[3].body, { token: 'session-token' });
  assert.deepEqual(calls[4].body, { token: 'session-token', offset: 0, limit: 1 });
  assert.deepEqual(calls[5].body, {
    token: 'session-token', products: [{ article: 'PHONE-1', accessories: ['CASE-1'] }]
  });
});

test('catalog export defaults to 500 records and continues from the returned page boundary', async () => {
  const requests = [];
  const client = new HoroshopClient('shop.example.com', {
    fetchImplementation: async (_url, init) => {
      const input = JSON.parse(init.body);
      requests.push(input);
      const products = Array.from({ length: input.offset === 0 ? 500 : 1 }, (_, index) => ({ id: input.offset + index + 1 }));
      return new Response(JSON.stringify({ status: 'OK', response: { products, total: 501 } }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    },
    lookupImplementation: async () => [{ address: '93.184.216.34', family: 4 }]
  });

  const first = await client.exportCatalog('token');
  assert.equal(first.products.length, 500);
  assert.equal(first.nextOffset, 500);
  const second = await client.exportCatalog('token', first.nextOffset);
  assert.deepEqual(second.products, [{ id: 501 }]);
  assert.equal(second.nextOffset, null);
  assert.deepEqual(requests.map(({ offset, limit }) => ({ offset, limit })), [
    { offset: 0, limit: 500 }, { offset: 500, limit: 500 }
  ]);
});

test('catalog export can filter by exact parent articles without changing unfiltered requests', async () => {
  const requests = [];
  const client = new HoroshopClient('shop.example.com', {
    fetchImplementation: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ status: 'OK', response: { products: [] } }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    },
    lookupImplementation: async () => [{ address: '93.184.216.34', family: 4 }]
  });
  await client.exportCatalog('token');
  await client.exportCatalog('token', 0, 500, ['P1', 'P2']);
  assert.deepEqual(requests, [
    { token: 'token', offset: 0, limit: 500 },
    { token: 'token', offset: 0, limit: 500, expr: { article: ['P1', 'P2'] } }
  ]);
});

test('Horoshop client preserves a safe API rejection message for diagnostics', async () => {
  const client = new HoroshopClient('shop.example.com', {
    fetchImplementation: async () => new Response(JSON.stringify({
      status: 'ERROR',
      response: { message: 'Accessory article CASE-MISSING was not found' }
    }), { status: 200, headers: { 'content-type': 'application/json' } }),
    lookupImplementation: async () => [{ address: '93.184.216.34', family: 4 }],
    sleep: async () => {}
  });

  await assert.rejects(client.importCatalog('session-token', [{ article: 'PHONE-1', accessories: ['CASE-MISSING'] }]), (error) => {
    assert.equal(error instanceof HoroshopApiError, true);
    assert.equal(error.code, 'api_rejected');
    assert.equal(error.apiMessage, 'Accessory article CASE-MISSING was not found');
    return true;
  });
});

test('photo file verification requires available images without redirects or credentials', async () => {
  const calls = [];
  const client = new HoroshopClient('shop.example.com', {
    lookupImplementation: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImplementation: async (url, options) => {
      calls.push({ url: String(url), options });
      return new Response(null, { status: 200, headers: { 'content-type': 'image/webp', 'content-length': '1000' } });
    }
  });
  await client.verifyPhotoFiles(['https://cdn.example.com/photo.webp']);
  assert.equal(calls[0].options.method, 'HEAD');
  assert.equal(calls[0].options.redirect, 'error');
  assert.deepEqual(calls[0].options.headers, { accept: 'image/*' });
  for (const response of [
    new Response(null, { status: 404 }),
    new Response(null, { status: 302, headers: { location: 'https://workspace.example/source.webp' } }),
    new Response(null, { status: 200, headers: { 'content-type': 'text/html' } }),
    new Response(null, { status: 200, headers: { 'content-type': 'image/webp', 'content-length': '0' } })
  ]) {
    client.fetchImplementation = async () => response;
    await assert.rejects(() => client.verifyPhotoFiles(['https://cdn.example.com/photo.webp']));
  }
  client.fetchImplementation = async () => new Response(null, { status: 200, headers: { 'content-type': 'image/webp' } });
  for (const url of ['http://cdn.example.com/photo.webp', 'https://127.0.0.1/photo.webp', 'https://user:secret@cdn.example.com/photo.webp']) {
    await assert.rejects(() => client.verifyPhotoFiles([url]));
  }
  client.lookupImplementation = async () => [{ address: '127.0.0.1', family: 4 }];
  await assert.rejects(() => client.verifyPhotoFiles(['https://cdn.example.com/photo.webp']), { code: 'EACCES' });
});

test('Horoshop catalog import forwards request timeout and retry options', async () => {
  const client = new HoroshopClient('shop.example.com');
  let capturedCall = null;
  client.post = async (functionName, body, options) => {
    capturedCall = { functionName, body, options };
    return { imported: 1 };
  };

  const products = [{ article: 'PHONE-1', images: { links: ['https://cdn.example.com/phone.jpg'] } }];
  assert.deepEqual(await client.importCatalog('session-token', products, {
    timeoutMilliseconds: 180_000,
    maxAttempts: 1
  }), { imported: 1 });
  assert.deepEqual(capturedCall, {
    functionName: 'catalog/import',
    body: { token: 'session-token', products },
    options: { timeoutMilliseconds: 180_000, maxAttempts: 1 }
  });
});

test('Horoshop catalog import does not retry transport failures when maxAttempts is one', async (context) => {
  const failures = [
    Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }),
    Object.assign(new Error('Connection reset'), { code: 'ECONNRESET' })
  ];

  for (const failure of failures) {
    await context.test(failure.name === 'AbortError' ? 'abort' : 'network error', async () => {
      let calls = 0;
      let sleeps = 0;
      const client = new HoroshopClient('shop.example.com', {
        fetchImplementation: async () => {
          calls += 1;
          throw failure;
        },
        lookupImplementation: async () => [{ address: '93.184.216.34', family: 4 }],
        sleep: async () => {
          sleeps += 1;
        }
      });

      await assert.rejects(
        client.importCatalog('session-token', [{ article: 'PHONE-1' }], { maxAttempts: 1 }),
        (error) => error === failure
      );
      assert.equal(calls, 1);
      assert.equal(sleeps, 0);
    });
  }
});

test('Horoshop requests share a host queue and respect Retry-After after a rate limit', async () => {
  const releases = [];
  let secondStarted = false;
  const first = new HoroshopClient('queue-one.example.com', {
    fetchImplementation: async () => new Promise((resolve) => {
      releases.push(() => resolve(new Response(JSON.stringify({ status: 'OK', response: { token: 'first' } }))));
    })
  });
  const second = new HoroshopClient('queue-one.example.com', {
    fetchImplementation: async () => {
      secondStarted = true;
      return new Response(JSON.stringify({ status: 'OK', response: { token: 'second' } }));
    }
  });
  const firstRequests = Array.from({ length: 4 }, () => first.authenticate('user', 'password'));
  while (releases.length < 4) await new Promise((resolve) => setImmediate(resolve));
  const secondRequest = second.authenticate('user', 'password');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(secondStarted, false);
  for (const release of releases) release();
  assert.deepEqual(await Promise.all([...firstRequests, secondRequest]), ['first', 'first', 'first', 'first', 'second']);

  let attempts = 0;
  const limited = new HoroshopClient('queue-two.example.com', {
    fetchImplementation: async () => {
      attempts += 1;
      return attempts === 1
        ? new Response('Rate limit', { status: 429, headers: { 'Retry-After': '0.02' } })
        : new Response(JSON.stringify({ status: 'OK', response: { token: 'recovered' } }));
    }
  });
  const started = Date.now();
  assert.equal(await limited.authenticate('user', 'password'), 'recovered');
  assert.equal(attempts, 2);
  assert.ok(Date.now() - started >= 15);
});

test('normalizer keeps product modifications, stock, URLs and raw source data', () => {
  const stickers = normalizeHoroshopStickers([
    { id: 14, title: { ua: 'Вживаний' }, enabled: 1 },
    { id: 18, title: 'Розпродаж', enabled: 'true' }
  ]);
  const [product] = normalizeHoroshopProducts([{
    id: 501,
    parent_article: 'PHONE-501',
    title: { ua: 'Телефон 501', ru: 'Телефон 501 RU' },
    parent: { id: 25 },
    slug: 'phones/501',
    brand: 'Example',
    popularity: 87,
    creation_time: '2026-08-20 12:30:00',
    icons: ['Вживаний'],
    condition: 'Вживаний',
    characteristics: { color: 'black' },
    modifications: [
      {
        article: 'PHONE-501-128', mod_title: { ua: '128 ГБ' }, price: 100, quantity: 3,
        creation_time: 1_776_688_200, images: { links: ['https://cdn.example.com/501-128.webp'] },
        icons: [18]
      },
      { article: 'PHONE-501-256', mod_title: { ua: '256 ГБ' }, price: 120, residues: { 1: 0 } }
    ]
  }], 'shop.example.com', stickers);

  assert.equal(product.externalId, '501');
  assert.equal(product.titles.uk, 'Телефон 501');
  assert.equal(product.categoryExternalId, '25');
  assert.equal(product.canonicalUrl, 'https://shop.example.com/phones/501/');
  assert.equal(product.modifications.length, 2);
  assert.equal(product.modifications[0].availability, 'В наявності');
  assert.equal(product.modifications[1].availability, 'Немає в наявності');
  assert.deepEqual(product.stickers, [{ id: '14', title: 'Вживаний' }]);
  assert.equal(product.conditionLabel, 'Вживаний');
  assert.deepEqual(product.modifications[0].stickers, [{ id: '18', title: 'Розпродаж' }]);
  assert.equal(product.creationTime, '2026-08-20T12:30:00.000Z');
  assert.equal(product.modifications[0].hasPhotos, true);
  assert.equal(product.modifications[1].hasPhotos, false);
  assert.deepEqual(product.source.characteristics, { color: 'black' });
  assert.deepEqual(stickers.map(({ externalId, title, enabled }) => ({ externalId, title, enabled })), [
    { externalId: '14', title: 'Вживаний', enabled: true },
    { externalId: '18', title: 'Розпродаж', enabled: true }
  ]);
});

test('normalizer preserves object and localized brand names instead of dropping them', () => {
  const raw = [
    { id: 1, article: 'A', brand: { id: 20, title: { ua: 'Samsung', ru: 'Самсунг' } } },
    { id: 2, article: 'B', brand: { ua: 'Apple', ru: 'Епл' } },
    { id: 3, article: 'C', brand: { name: 'Xiaomi' } },
    { id: 4, article: 'D', modifications: [{ article: 'D-1', brand: { title: 'Hoco' } }] },
    { id: 5, article: 'E', brand: { id: 999 } }
  ];
  assert.deepEqual(normalizeHoroshopProducts(raw, 'shop.example.com').map((p) => p.brand), ['Samsung', 'Apple', 'Xiaomi', 'Hoco', null]);
});

test('Horoshop category sync expands a catalog root whose technical parent is absent from parent=0', async () => {
  const requestedParents = [];
  const pagesByParent = new Map([
    ['0', [{ id: 100, parent: 900, title: { ua: 'Каталог' } }]],
    ['100', [
      { id: 1474, parent: 100, title: { ua: 'Розпродаж' } },
      { id: 1442, parent: 100, title: { ua: 'Gaming' } },
      { id: 1217, parent: 100, title: { ua: 'Мобільна техніка' } },
      { id: 111, parent: 1217, title: { ua: 'Смартфони' } }
    ]]
  ]);
  const service = new HoroshopCatalogService({ repository: {} });
  const categories = await service.exportCategoryTree({
    async exportCategories(_token, parent) {
      requestedParents.push(parent);
      return pagesByParent.get(String(parent)) || [];
    }
  }, 'token', 'shop.example.com', new AbortController().signal);

  assert.deepEqual(requestedParents, [0, 100]);
  assert.deepEqual(categories.map((category) => ({
    externalId: category.externalId,
    parentExternalId: category.parentExternalId,
    title: category.titles.uk
  })), [
    { externalId: '100', parentExternalId: '900', title: 'Каталог' },
    { externalId: '1474', parentExternalId: '100', title: 'Розпродаж' },
    { externalId: '1442', parentExternalId: '100', title: 'Gaming' },
    { externalId: '1217', parentExternalId: '100', title: 'Мобільна техніка' },
    { externalId: '111', parentExternalId: '1217', title: 'Смартфони' }
  ]);
});

test('full import streams pages, reconciles missing rows and purges before another store connects', async () => {
  const catalogs = new Map([
    ['first.example.com', [
      [{
        id: 'p-1', article: 'FIRST-1', title: { ua: 'Перший' }, parent_id: 'cat-1',
        creation_time: '2026-08-19 08:15:00',
        icons: [{ id: 'used', title: { ua: 'Вживаний' } }], condition: { ua: 'Вживаний' },
        modifications: [
          { article: 'FIRST-1-BLACK', price: '100', quantity: 2, icons: [{ id: 'sale', title: 'Розпродаж' }] },
          { article: 'FIRST-1-WHITE', price: '110', quantity: 0, color: 'White',
            characteristics: { vaga: { ua: '80 г' } }, usbType: { id: 1, value: { ua: 'USB-C' } } }
        ]
      }],
      [{ id: 'p-2', article: 'FIRST-2', title: { ua: 'Другий' }, parent_id: 'cat-1' }]
    ]],
    ['second.example.com', [[
      { id: 'p-new', article: 'SECOND-1', title: { ua: 'Новий магазин' }, parent_id: 'cat-new' }
    ]]]
  ]);
  const stickerCatalogs = new Map([
    ['first.example.com', [
      { id: 'used', title: { ua: 'Вживаний' }, enabled: 1 },
      { id: 'sale', title: 'Розпродаж', enabled: true },
      { id: 'new', title: 'Новинка', enabled: true }
    ]],
    ['second.example.com', [{ id: 'featured', title: 'Рекомендовано', enabled: true }]]
  ]);
  const clientFactory = (domain) => ({
    storeDomain: normalizeHoroshopStoreDomain(domain).hostname,
    async authenticate(login, password) {
      assert.ok(login);
      assert.ok(password);
      return 'token';
    },
    async exportCategories() {
      return [{ id: domain.startsWith('first') ? 'cat-1' : 'cat-new', title: { ua: 'Категорія' } }];
    },
    async exportStickers() {
      return stickerCatalogs.get(domain) || [];
    },
    async exportCatalog(_token, offset, limit) {
      assert.equal(limit, 500);
      const pages = catalogs.get(domain);
      const index = offset === 0 ? 0 : 1;
      const products = pages[index] || [];
      return {
        products,
        nextOffset: index + 1 < pages.length ? 500 : null,
        total: pages.reduce((sum, items) => sum + items.length, 0)
      };
    }
  });
  const service = new HoroshopCatalogService({
    repository: new HoroshopCatalogRepository(pool),
    clientFactory
  });

  await service.connect({
    storeDomain: 'first.example.com', login: 'owner', password: 'password', pollingIntervalMinutes: 15
  }, null);
  assert.equal(await service.startSync('full'), true);
  await service.waitForIdle();
  let status = await service.status();
  assert.equal(status.status, 'connected');
  assert.deepEqual(status.counts, { categories: 1, stickers: 3, products: 2, modifications: 3 });
  assert.equal(status.latestRun.stickersReceived, 3);
  assert.equal(status.latestRun.pagesReceived, 2);
  assert.equal(status.latestRun.exportItemsReceived, 2);
  assert.equal(status.latestRun.exportItemsTotal, 2);
  assert.equal(status.latestRun.progressPercentage, 100);
  const syncStatus = await service.syncStatus();
  assert.equal(syncStatus.status, 'connected');
  assert.equal(syncStatus.latestRun.progressPercentage, 100);
  assert.equal(syncStatus.pollingIntervalMinutes, 15);
  assert.deepEqual(syncStatus.counts, { stickers: 3, products: 2, modifications: 3 });
  assert.equal(Object.hasOwn(syncStatus, 'storeDomain'), false);
  const catalogMetadata = await query(`
    SELECT stickers, condition_label, horoshop_created_at
    FROM search_horoshop_products WHERE external_id = 'p-1'
  `);
  assert.deepEqual(catalogMetadata.rows[0].stickers, [{ id: 'used', title: 'Вживаний' }]);
  assert.equal(catalogMetadata.rows[0].condition_label, 'Вживаний');
  assert.equal(catalogMetadata.rows[0].horoshop_created_at.toISOString(), '2026-08-19T08:15:00.000Z');
  const modificationMetadata = await query(`
    SELECT stickers FROM search_horoshop_modifications WHERE sku = 'FIRST-1-BLACK'
  `);
  assert.deepEqual(modificationMetadata.rows[0].stickers, [{ id: 'sale', title: 'Розпродаж' }]);

  const inventory = (await query('SELECT fields FROM search_horoshop_parameter_observations')).rows[0].fields;
  assert.deepEqual(inventory.map((entry) => entry.key).sort(), ['characteristics.vaga', 'color', 'top.usbType']);
  assert.deepEqual(inventory.find((entry) => entry.key === 'top.usbType').values, ['USB-C']);
  const staleTimestamp = new Date('2001-01-01T00:00:00.000Z');
  await query('UPDATE search_horoshop_categories SET updated_at = $1', [staleTimestamp]);
  await query('UPDATE search_horoshop_stickers SET updated_at = $1', [staleTimestamp]);
  await query('UPDATE search_horoshop_products SET updated_at = $1', [staleTimestamp]);
  await query('UPDATE search_horoshop_modifications SET updated_at = $1', [staleTimestamp]);
  const beforeUnchangedSync = await query(`
    SELECT external_id, last_seen_sync_id, sync_signature
    FROM search_horoshop_products
    ORDER BY external_id
  `);
  assert.ok(beforeUnchangedSync.rows.every((row) => /^[a-f0-9]{64}$/u.test(row.sync_signature)));

  await service.updateSettings({ pollingIntervalMinutes: 45 }, null);
  status = await service.status();
  assert.equal(status.pollingIntervalMinutes, 45);
  assert.equal(await service.startSync('scheduled'), true);
  await service.waitForIdle();
  const unchangedRows = await query(`
    SELECT external_id, last_seen_sync_id, updated_at
    FROM search_horoshop_products
    ORDER BY external_id
  `);
  assert.deepEqual(
    unchangedRows.rows.map((row) => ({ externalId: row.external_id, lastSeenSyncId: row.last_seen_sync_id })),
    beforeUnchangedSync.rows.map((row) => ({ externalId: row.external_id, lastSeenSyncId: row.last_seen_sync_id }))
  );
  assert.ok(unchangedRows.rows.every((row) => row.updated_at.toISOString() === staleTimestamp.toISOString()));
  const unchangedCategoryAndModificationRows = await query(`
    SELECT
      (SELECT COUNT(*) FROM search_horoshop_categories WHERE updated_at = $1) AS categories,
      (SELECT COUNT(*) FROM search_horoshop_stickers WHERE updated_at = $1) AS stickers,
      (SELECT COUNT(*) FROM search_horoshop_modifications WHERE updated_at = $1) AS modifications
  `, [staleTimestamp]);
  assert.deepEqual({
    categories: Number(unchangedCategoryAndModificationRows.rows[0].categories),
    stickers: Number(unchangedCategoryAndModificationRows.rows[0].stickers),
    modifications: Number(unchangedCategoryAndModificationRows.rows[0].modifications)
  }, { categories: 1, stickers: 3, modifications: 3 });

  catalogs.set('first.example.com', [[{
    id: 'p-1', article: 'FIRST-1', title: { ua: 'Перший оновлений' }, parent_id: 'cat-1',
    modifications: [{ article: 'FIRST-1-BLACK', price: '95', quantity: 1 }]
  }]]);
  stickerCatalogs.set('first.example.com', [{ id: 'used', title: 'Вживаний', enabled: true }]);
  assert.equal(await service.startSync('manual'), true);
  await service.waitForIdle();
  const activeAfterReconcile = await query(`
    SELECT
      (SELECT COUNT(*) FROM search_horoshop_products WHERE active) AS products,
      (SELECT COUNT(*) FROM search_horoshop_stickers WHERE active) AS stickers,
      (SELECT COUNT(*) FROM search_horoshop_modifications WHERE active) AS modifications
  `);
  assert.equal(Number(activeAfterReconcile.rows[0].products), 1);
  assert.equal(Number(activeAfterReconcile.rows[0].stickers), 1);
  assert.equal(Number(activeAfterReconcile.rows[0].modifications), 1);
  const changedRows = await query(`
    SELECT external_id, active, updated_at
    FROM search_horoshop_products
    ORDER BY external_id
  `);
  assert.ok(changedRows.rows.every((row) => row.updated_at.toISOString() !== staleTimestamp.toISOString()));
  assert.deepEqual(changedRows.rows.map((row) => [row.external_id, row.active]), [
    ['p-1', true], ['p-2', false]
  ]);
  const unchangedCategory = await query('SELECT updated_at FROM search_horoshop_categories');
  assert.equal(unchangedCategory.rows[0].updated_at.toISOString(), staleTimestamp.toISOString());

  const deleted = await service.disconnect('first.example.com', null);
  assert.deepEqual(deleted, { categories: 1, stickers: 3, products: 2, modifications: 3 });
  const purged = await query(`
    SELECT
      (SELECT COUNT(*) FROM search_horoshop_connections) AS connections,
      (SELECT COUNT(*) FROM search_horoshop_stickers) AS stickers,
      (SELECT COUNT(*) FROM search_horoshop_products) AS products,
      (SELECT COUNT(*) FROM search_horoshop_modifications) AS modifications,
      (SELECT COUNT(*) FROM search_horoshop_sync_runs) AS runs
  `);
  assert.deepEqual({
    connections: Number(purged.rows[0].connections),
    stickers: Number(purged.rows[0].stickers),
    products: Number(purged.rows[0].products),
    modifications: Number(purged.rows[0].modifications),
    runs: Number(purged.rows[0].runs)
  }, { connections: 0, stickers: 0, products: 0, modifications: 0, runs: 0 });

  await service.connect({
    storeDomain: 'second.example.com', login: 'owner-2', password: 'password-2', pollingIntervalMinutes: 30
  }, null);
  await service.startSync('full');
  await service.waitForIdle();
  status = await service.status();
  assert.equal(status.storeDomain, 'second.example.com');
  assert.deepEqual(status.counts, { categories: 1, stickers: 1, products: 1, modifications: 1 });
  const articles = await query('SELECT sku FROM search_horoshop_products ORDER BY sku');
  assert.deepEqual(articles.rows.map((row) => row.sku), ['SECOND-1']);
});
