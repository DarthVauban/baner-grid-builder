import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { newDb } from 'pg-mem';
import { defaultDescriptionBlockSettings, planDescriptionBlock } from '../src/modules/search/horoshop/description-block.domain.js';
import { HoroshopDescriptionBlockService } from '../src/modules/search/horoshop/description-block.service.js';

const settings = { ...defaultDescriptionBlockSettings, enabled: true };
const originalHtml = ' \r\n<style>.details{padding:5px}</style><div class="details">Опис &amp; фото</div>  ';
const product = { article: 'PHONE' };

function mockCatalog(rows, normalize = (html) => html) {
  const products = new Map(rows.map((row) => [row.article, row]));
  const reads = [];
  const writes = [];
  const client = {
    exportCatalog: async (_token, offset, _limit, articles, options) => {
      assert.equal(offset, 0);
      assert.deepEqual(options, { includedParams: ['description'] });
      reads.push(articles);
      return { products: structuredClone([...products.values()].filter((row) => articles.includes(row.article)
        || articles.includes(row.parent_article))), nextOffset: null };
    },
    importCatalog: async (_token, payload, options) => {
      assert.deepEqual(options, { maxAttempts: 1 });
      writes.push(payload);
      for (const update of payload) {
        const record = products.get(update.article);
        const previous = typeof record.description === 'string' ? {} : record.description;
        const key = Object.hasOwn(previous, 'uk') ? 'uk' : 'ua';
        record.description = { ...previous, [key]: normalize(update.description.ua, update.article) };
      }
    }
  };
  return { reads, writes, products, client };
}

test('updates only the parent Ukrainian description byte-for-byte around the managed block', async () => {
  const service = new HoroshopDescriptionBlockService();
  const child = { article: 'PHONE-SILVER', parent_article: 'PHONE', description: { ua: '<p>Опис варіанта</p>' } };
  const otherHtml = '<p>Existing translated description</p>';
  const catalog = mockCatalog([{ ...product, description: { uk: originalHtml, en: otherHtml } }, child]);
  const next = planDescriptionBlock(originalHtml, settings, true).html;
  const add = await service.syncGroups(catalog.client, 'test-token', [product], settings, true);
  assert.equal(add.get('PHONE').status, 'updated');
  assert.deepEqual(catalog.writes, [[{ article: 'PHONE', description: { ua: next } }]]);
  assert.deepEqual(catalog.products.get('PHONE').description, { uk: next, en: otherHtml });
  assert.deepEqual(catalog.products.get(child.article), child);

  const repeat = await service.syncGroups(catalog.client, 'test-token', [product], settings, true);
  assert.equal(repeat.get('PHONE').status, 'unchanged');
  assert.equal(catalog.writes.length, 1);

  const remove = await service.syncGroups(catalog.client, 'test-token', [product], settings, false);
  assert.equal(remove.get('PHONE').status, 'updated');
  assert.deepEqual(catalog.writes[1], [{ article: 'PHONE', description: { ua: originalHtml } }]);
});

test('confirms equivalent HTML serialization and avoids rewriting the same block again', async () => {
  const service = new HoroshopDescriptionBlockService();
  const styled = {
    ...settings,
    text: 'Стан товару: вживаний (Б/В) & комплект',
    fontSize: 15,
    textColor: '#ffcc00',
    backgroundColor: '#000000',
    borderRadius: 10,
    paddingX: 12,
    paddingY: 8,
    marginBottom: 6
  };
  const source = '<div id="details" class="details"><p>Опис &amp; фото</p></div>';
  const storedNote = '<p style="padding: 8px 12px; border-radius: 10px; background-color: rgb(0, 0, 0);'
    + ' color: rgb(255, 204, 0); font-size: 15px; margin: 0 0 6px; font-weight: bold;"'
    + ' class=\'mt-workspace-product-condition-note\'>Стан товару: вживаний (Б/В) &#38; комплект</p>';
  const storedBody = '<div class="details" id="details"><p>Опис &#38; фото</p></div>';
  const catalog = mockCatalog([{ ...product, description: { ua: source } }], (html) =>
    html.replace(/^<p class="mt-workspace-product-condition-note"[^>]*>[^<]*<\/p>/u, storedNote).replace(source, storedBody));

  const added = await service.syncGroups(catalog.client, 'test-token', [product], styled, true);
  assert.equal(added.get('PHONE').status, 'updated');
  assert.equal(catalog.products.get('PHONE').description.ua, storedNote + storedBody);
  assert.equal(catalog.writes[0][0].description.ua, planDescriptionBlock(source, styled, true).html);

  const repeated = await service.syncGroups(catalog.client, 'test-token', [product], styled, true);
  assert.equal(repeated.get('PHONE').status, 'unchanged');
  assert.equal(catalog.writes.length, 1);

  const removed = await service.syncGroups(catalog.client, 'test-token', [product], styled, false);
  assert.equal(removed.get('PHONE').status, 'updated');
  assert.equal(catalog.products.get('PHONE').description.ua, storedBody);
});

test('rechecks only an article with stale readback without submitting the import again', async () => {
  const service = new HoroshopDescriptionBlockService();
  const ready = { article: 'READY' };
  const catalog = mockCatalog([product, ready].map(({ article }) => ({ article, description: { ua: originalHtml } })));
  const read = catalog.client.exportCatalog;
  catalog.client.exportCatalog = async (...args) => {
    const result = await read(...args);
    if (catalog.reads.length === 2) {
      result.products.find(({ article }) => article === product.article).description.ua = originalHtml;
    }
    return result;
  };

  const result = await service.syncGroups(catalog.client, 'test-token', [product, ready], settings, true);

  assert.equal(result.get('PHONE').status, 'updated');
  assert.equal(result.get('READY').status, 'updated');
  assert.deepEqual(catalog.reads, [['PHONE', 'READY'], ['PHONE', 'READY'], ['PHONE']]);
  const expectedDescription = { ua: planDescriptionBlock(originalHtml, settings, true).html };
  assert.deepEqual(catalog.writes, [[{ article: 'PHONE', description: expectedDescription },
    { article: 'READY', description: expectedDescription }]]);
});

test('writes explicit empty descriptions while refusing missing or ambiguous Ukrainian content', async () => {
  const service = new HoroshopDescriptionBlockService();
  const catalog = mockCatalog([
    { article: 'EMPTY', description: '' },
    { article: 'MISSING' },
    { article: 'FOREIGN', description: { en: 'Description' } },
    { article: 'AMBIGUOUS', description: { ua: 'A', uk: 'B' } }
  ]);
  const result = await service.syncGroups(catalog.client, 'test-token', [...catalog.products.values()], settings, true);
  assert.equal(result.get('EMPTY').status, 'updated');
  assert.equal(result.get('MISSING').status, 'failed');
  assert.equal(result.get('FOREIGN').status, 'failed');
  assert.equal(result.get('AMBIGUOUS').status, 'failed');
  assert.deepEqual(catalog.reads, [['EMPTY', 'MISSING', 'FOREIGN', 'AMBIGUOUS'], ['EMPTY']]);
  assert.deepEqual(catalog.writes, [[{ article: 'EMPTY', description: { ua: planDescriptionBlock('', settings, true).html } }]]);
});

test('reports failed verification if Horoshop removes the marker or changes the displayed block or original body', async () => {
  const service = new HoroshopDescriptionBlockService();
  const changes = {
    STRIPPED: (html) => html.replace(/ class="mt-workspace-product-condition-note"/u, ''),
    REWRITTEN: (html) => html.replace('Опис &amp; фото', 'Змінено сервером'),
    RESTYLED: (html) => html.replace('font-weight:bold', 'font-weight:normal'),
    REMARKED: (html) => html.replace(settings.text, 'Стан товару: новий'),
    RESTRUCTURED: (html) => html.replace('<div class="details">', '<div class="other-details">'),
    BODY_STYLE_CHANGED: (html) => html.replace('.details{padding:5px}', '.details{padding:50px}')
  };
  const rows = Object.keys(changes).map((article) => ({ article, description: { ua: originalHtml } }));
  const catalog = mockCatalog(rows, (html, article) => changes[article](html));
  const result = await service.syncGroups(catalog.client, 'test-token', [...catalog.products.values()], settings, true);
  for (const article of Object.keys(changes)) assert.equal(result.get(article).status, 'failed', article);
  assert.equal(catalog.writes.length, 1);

  await service.syncGroups(catalog.client, 'test-token', [{ article: 'STRIPPED' }], settings, true);
  assert.equal(catalog.writes.length, 1, 'a visible note without the marker is not duplicated');
});

test('rejects a changed translation and accepts equivalent serialization of another language', async () => {
  const service = new HoroshopDescriptionBlockService();
  const rows = [
    { article: 'CHANGED', description: { ua: originalHtml, ru: '<p>Телефон в комплекте</p>' } },
    { article: 'NORMALIZED', description: { ua: originalHtml, fr: '<p>Étui &amp; téléphone</p>' } }
  ];
  const catalog = mockCatalog(rows);
  const write = catalog.client.importCatalog;
  catalog.client.importCatalog = async (...args) => {
    await write(...args);
    catalog.products.get('CHANGED').description.ru = '<p>Телефон без комплекта</p>';
    catalog.products.get('NORMALIZED').description.fr = '<p>Étui &#38; téléphone</p>';
  };

  const result = await service.syncGroups(catalog.client, 'test-token', rows, settings, true);

  assert.equal(result.get('CHANGED').status, 'failed');
  assert.match(result.get('CHANGED').message, /іншою мовою/u);
  assert.equal(result.get('NORMALIZED').status, 'updated');
  assert.equal(catalog.writes.length, 1);
  assert.ok(catalog.writes[0].every(({ description }) => Object.keys(description).join() === 'ua'));
});

test('settings default to disabled and are persisted per active connection generation', async () => {
  const db = newDb();
  db.public.none('CREATE TABLE search_horoshop_connections (id UUID PRIMARY KEY, generation UUID NOT NULL)');
  db.public.none(await readFile(new URL('../src/migrations/118_horoshop_description_block.sql', import.meta.url), 'utf8'));
  const { Pool } = db.adapters.createPg();
  const pool = new Pool();
  try {
    const service = new HoroshopDescriptionBlockService({ pool });
    const connection = { id: randomUUID(), generation: randomUUID() };
    await pool.query('INSERT INTO search_horoshop_connections (id, generation) VALUES ($1, $2)', [
      connection.id, connection.generation
    ]);
    assert.deepEqual(await service.settings(connection), defaultDescriptionBlockSettings);
    assert.deepEqual(await service.saveSettings(connection, settings), settings);
    assert.deepEqual(await service.settings(connection), settings);
    const updated = { ...settings, text: 'Новий текст блоку' };
    assert.deepEqual(await service.saveSettings(connection, updated), updated);
    assert.deepEqual(await service.settings(connection), updated);

    const inactive = { ...connection, generation: randomUUID() };
    assert.deepEqual(await service.settings(inactive), defaultDescriptionBlockSettings);
    await assert.rejects(service.saveSettings(inactive, settings), {
      code: 'HOROSHOP_DESCRIPTION_BLOCK_CONNECTION_CHANGED'
    });
  } finally {
    await pool.end();
  }
});
