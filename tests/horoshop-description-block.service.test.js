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

test('reports failed verification if Horoshop removes the managed class or changes any original HTML', async () => {
  const service = new HoroshopDescriptionBlockService();
  const catalog = mockCatalog([
    { article: 'STRIPPED', description: { ua: originalHtml } },
    { article: 'REWRITTEN', description: { ua: originalHtml } }
  ], (html, article) => article === 'STRIPPED'
    ? html.replace(/ class="mt-workspace-product-condition-note"/u, '')
    : html.replace('Опис &amp; фото', 'Змінено сервером'));
  const result = await service.syncGroups(catalog.client, 'test-token', [...catalog.products.values()], settings, true);
  assert.equal(result.get('STRIPPED').status, 'failed');
  assert.equal(result.get('REWRITTEN').status, 'failed');
  assert.equal(catalog.writes.length, 1);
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
