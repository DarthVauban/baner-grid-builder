import assert from 'node:assert/strict';
import { workspaceAppHtml as html } from '../src/modules/search/horoshop/workspace-app.js';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const firstId = '11111111-1111-4111-8111-111111111111';
const secondId = '22222222-2222-4222-8222-222222222222';
const searchId = '33333333-3333-4333-8333-333333333333';
const runId = '44444444-4444-4444-8444-444444444444';

function selection(id, paused = false) {
  return {
    id, name: 'Вибірка ' + id[0], targets: [{
      productId: firstId, modificationId: secondId, runId, title: 'Hoco C143A White', sku: 'SKU-1',
      status: 'ready_for_review', searchStatus: 'found', previewCount: 2, previewErrorCount: 0,
      sourceUrl: 'https://rozetka.com.ua/ua/123/p123/', reviewPreviewUpdatedAt: '2026-12-21'
    }],
    search: {
      id: searchId, status: paused ? 'paused' : 'searching', startedAt: '2026-12-21T08:00:00Z',
      pausedAt: paused ? '2026-12-21T08:01:00Z' : null,
      total: 1, foundCount: 1, notFoundCount: 0, preparedCount: 1, readyCount: 1,
      receivedCount: 0, pendingCount: 0, waitingParserCount: 0, attentionCount: 0,
      activeWorkers: 1, workerLimit: 10,
      workers: [{ id: 1, status: 'searching', role: 'marketplace', currentTarget: { title: 'Hoco C143A White', sku: 'SKU-1' },
        found: 1, checked: 1, activity: { domain: 'rozetka.com.ua', phase: 'verifying' } }]
    }
  };
}

async function waitFor(check) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('UI did not reach the expected state');
}

test('workspace app opens an owned selection, displays live activity and thumbnails, and sends intentional start/pause actions', async () => {
  const calls = [];
  let paused = false;
  let feeds = { google: false, facebook: false, eligible: false };
  const result = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    beforeParse(window) {
      window.postMessage = (message) => {
        calls.push(message);
        if (!message.id) return;
        const send = (response) => window.dispatchEvent(new window.MessageEvent('message', {
          source: window, data: { jsonrpc: '2.0', id: message.id, result: response }
        }));
        queueMicrotask(() => {
          if (message.method === 'ui/initialize') { send({ hostCapabilities: {} }); return; }
          if (['ui/message', 'ui/open-link', 'ui/update-model-context'].includes(message.method)) { send({}); return; }
          const { name, arguments: args } = message.params;
          if (name === 'horoshop_photo_list_selections') {
            send(result({ selections: [{ id: firstId, name: 'Вибірка 1', itemCount: 1 }, { id: secondId, name: 'Вибірка 2', itemCount: 0 }],
              nextOffset: null, canUseSelections: true, canUseParameters: true, canManageFeeds: true, workspaceUrl: 'https://mt-panel.sbs/tools/horoshop-photo-parser' }));
          } else if (name === 'horoshop_selections_list') {
            send(result({ items: [{ id: runId, name: 'Мої аксесуари', isNew: true, itemCount: 1 }], nextOffset: null }));
          } else if (name === 'horoshop_parameters_fill_status') {
            assert.equal(args.selectionId, runId);
            const started=calls.some(entry=>entry.method==='ui/message' && entry.params.content[0].text.includes('horoshop-parameter-fill'));
            send(result(started ? { fillId: firstId, done: 4, total: 12, working: 8, workerLimit: 10, proposed: 9, skipped: 1,
              status:'running', created: 2, pending:0, items:[], workers:[], accepted:9, matched:0 } : {fillId:null,revision:1}));
          } else if (name === 'horoshop_parameters_list') {
            assert.deepEqual({ ...args }, { selectionId: runId, offset: 0, live: true });
            send(result({ name: 'Мої аксесуари', items: [{ sku: 'SKU-1', title: 'Hoco',
              fields: [{ label: 'Колір', value: 'Білий', editable: true }] }], total: 1, nextOffset: null }));
          } else if (name === 'horoshop_selections_apply') {
            assert.deepEqual({ ...args }, { selectionId: runId, tool: 'photos' });
            send(result({ photoSelectionId: firstId, resumed: true }));
          } else if (name === 'horoshop_photo_workspace_snapshot') {
            const current = args.selectionId === firstId ? selection(firstId, paused) : { id: secondId, targets: [], search: null };
            current.canManageFeeds = true;
            if (current.targets.length) current.targets[0].feeds = { ...feeds };
            send({ ...result({ id: current.id }), _meta: { selection: current } });
          } else if (name === 'horoshop_photo_feed_operations') {
            send(result({ operations: [{ id: runId, action: { google: 'enable', facebook: 'enable' }, status: 'queued', total: 1, confirmed: 0 }] }));
          } else if (name === 'horoshop_photo_set_feeds') {
            assert.equal(args.selectionId, firstId);
            if (args.input.allWithPhotos) feeds = { ...feeds, google: true, facebook: true };
            else { assert.equal(args.input.productId, firstId); feeds = { ...feeds, google: args.input.google ?? feeds.google }; }
            send(result({ selectionId: firstId, products: [{ id: firstId, feeds }] }));
          } else if (name === 'horoshop_photo_publish_feeds') {
            assert.equal(args.selectionId, firstId);
            feeds = { ...feeds, google: false, facebook: false };
            send(result({ selectionId: firstId, feedOperationIds: [runId] }));
          } else if (name === 'horoshop_photo_review_gallery') {
            send({ structuredContent: { count: 2 }, _meta: { gallery: { sourceKind: 'generated', reference: 'YWJj',
              images: [{ data: 'YWJj', width: 800, height: 800 }] } } });
          } else if (name === 'horoshop_photo_pause_search') {
            paused = true;
            send(result(selection(firstId, true).search));
          } else assert.fail('Unexpected tool: ' + name);
        });
      };
    }
  });
  try {
    const document = dom.window.document;
    const byId = (id) => document.getElementById(id);
    await waitFor(() => document.querySelector('.row-btn'));
    assert.equal(byId('selection').value, firstId);
    assert.ok(calls.some((entry) => entry.method === 'ui/update-model-context' && entry.params.content[0]?.text.includes(firstId)));
    assert.ok(byId('workers').textContent.includes('rozetka.com.ua'));
    assert.equal(byId('prepared-label').textContent, '1 / 1');
    assert.equal(byId('mark-ready-feeds').disabled, true);
    assert.equal(byId('publish-feeds').disabled, true);
    feeds = { ...feeds, eligible: true };
    await waitFor(() => !byId('refresh').disabled);
    byId('refresh').click();
    await waitFor(() => !byId('mark-ready-feeds').disabled);
    byId('mark-ready-feeds').click();
    await waitFor(() => document.querySelectorAll('.feed-choices input:checked').length === 2);
    assert.ok(calls.some((entry) => entry.params?.name === 'horoshop_photo_set_feeds' && entry.params.arguments.input.allWithPhotos === true));
    await waitFor(() => !document.querySelector('.feed-choices input').disabled);
    document.querySelector('.feed-choices input').click();
    await waitFor(() => calls.some((entry) => entry.params?.name === 'horoshop_photo_set_feeds' && entry.params.arguments.input.google === false));
    await waitFor(() => !byId('refresh').disabled);
    assert.equal(byId('publish-feeds').disabled, false);
    byId('publish-feeds').click();
    await waitFor(() => document.querySelectorAll('.feed-choices input:checked').length === 0 && !byId('refresh').disabled);
    assert.ok(calls.some((entry) => entry.params?.name === 'horoshop_photo_publish_feeds' && entry.params.arguments.selectionId === firstId));
    assert.equal(byId('publish-feeds').disabled, true);
    assert.ok(byId('feed-history').textContent.includes('У черзі'));
    document.querySelector('.row-btn').click();
    await waitFor(() => document.querySelectorAll('.thumb').length === 2);
    assert.ok(byId('detail').textContent.includes('Оригінал'));
    assert.ok(byId('detail').textContent.includes('Згенероване фото'));
    byId('start').click();
    await waitFor(() => calls.some((entry) => entry.method === 'ui/message'));
    assert.ok(calls.find((entry) => entry.method === 'ui/message').params.content[0].text.includes(firstId));
    await waitFor(() => !byId('pause').disabled);
    byId('pause').click();
    await waitFor(() => byId('elapsed').textContent.includes('Призупинено'));
    assert.equal(byId('pause').disabled, true);
    await waitFor(() => !byId('selection').disabled);
    byId('selection').value = secondId;
    byId('selection').dispatchEvent(new dom.window.Event('change'));
    await waitFor(() => byId('message').textContent.includes('0 позицій') && !byId('refresh').disabled);
    assert.equal(document.querySelectorAll('.thumb').length, 0);
    assert.equal(byId('start').disabled, true);
    assert.equal(byId('open-registry').hidden, false);
    byId('open-registry').click();
    await waitFor(() => calls.some((entry) => entry.method === 'ui/open-link' &&
      entry.params.url === 'https://mt-panel.sbs/tools/horoshop-modification-parameters?tab=fields'));
    byId('load-library').click();
    await waitFor(() => !byId('library').hidden);
    const picker = byId('global-selection');
    assert.equal(picker.value, '');
    assert.ok(picker.textContent.includes('Нова'));
    assert.equal(byId('apply-selection').disabled, true);
    picker.value = runId;
    picker.dispatchEvent(new dom.window.Event('change'));
    assert.equal(byId('show-parameters').hidden, false);
    byId('show-parameters').click();
    await waitFor(() => byId('parameter-rows').textContent.includes('Колір — Білий'));
    assert.equal(byId('parameter-next').disabled, true);
    await waitFor(() => !byId('start-fill').disabled);
    byId('start-fill').click();
    await waitFor(() => calls.some(entry => entry.method === 'ui/message' &&
      entry.params.content[0].text.includes('horoshop-parameter-fill') && entry.params.content[0].text.includes(runId)));
    byId('fill-progress').click();
    await waitFor(() => byId('fill-summary').textContent.includes('Виконавців 8/10'));
    byId('fill-parameters').click();
    await waitFor(() => calls.some(entry => entry.method === 'ui/open-link' &&
      entry.params.url.endsWith('globalSelection=' + runId + '&tab=fill')));
    byId('edit-parameters').click();
    await waitFor(() => calls.some((entry) => entry.method === 'ui/open-link' &&
      entry.params.url === 'https://mt-panel.sbs/tools/horoshop-modification-parameters?globalSelection=' + runId));
    byId('tab-photos').click();
    await waitFor(() => !byId('apply-selection').disabled);
    byId('apply-selection').click();
    await waitFor(() => byId('selection').value === firstId && !byId('refresh').disabled);
    assert.equal(byId('library').hidden, true);
    assert.equal(byId('parameter-panel').hidden, true);
  } finally {
    dom.window.close();
  }
});
