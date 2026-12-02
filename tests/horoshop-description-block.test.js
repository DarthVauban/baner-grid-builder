import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaultDescriptionBlockSettings,
  descriptionBlockSettingsInput,
  planDescriptionBlock
} from '../src/modules/search/horoshop/description-block.domain.js';

const original = ' \r\n<style>.product-detail{color:#333}</style>\r\n'
  + '<div class="product-detail" style="padding: 16px;"><p>Опис &amp; характеристики</p></div>  ';
const marker = 'mt-workspace-product-condition-note';
const defaultBlock = `<p class="${marker}" style="font-weight:bold;margin:0 0 0px">Стан товару: вживаний (Б/В)</p>`;

test('prepends one managed paragraph and preserves the complete original HTML', () => {
  const result = planDescriptionBlock(original, defaultDescriptionBlockSettings, true);
  assert.deepEqual(result, { html: defaultBlock + original, changed: true });
  assert.deepEqual(planDescriptionBlock(result.html, defaultDescriptionBlockSettings, true), {
    html: result.html, changed: false
  });
});

test('updates only the managed paragraph when changing text and styles', () => {
  const settings = {
    ...defaultDescriptionBlockSettings,
    text: 'Товар був у використанні',
    fontSize: 14,
    fontWeight: 'normal',
    textColor: '#4a1',
    backgroundColor: '#FEF4CF',
    borderColor: '#888',
    borderWidth: 1,
    borderRadius: 6,
    paddingX: 14,
    paddingY: 9,
    marginBottom: 10
  };
  const styles = 'font-weight:normal;margin:0 0 10px;font-size:14px;color:#4a1;'
    + 'background-color:#FEF4CF;border:1px solid #888;border-radius:6px;padding:9px 14px';
  const styledBlock = `<p class="${marker}" style="${styles}">Товар був у використанні</p>`;
  assert.deepEqual(planDescriptionBlock(defaultBlock + original, settings, true), {
    html: styledBlock + original, changed: true
  });
  assert.deepEqual(planDescriptionBlock(styledBlock + original, settings, false), {
    html: original, changed: true
  });
});

test('escapes text content including tags, quotes and ampersands', () => {
  const settings = { ...defaultDescriptionBlockSettings, text: '<strong title="x">Б/В & \'текст\'</strong>' };
  const expected = `<p class="${marker}" style="font-weight:bold;margin:0 0 0px">`
    + '&lt;strong title=&quot;x&quot;&gt;Б/В &amp; &#39;текст&#39;&lt;/strong&gt;</p>';
  assert.deepEqual(planDescriptionBlock('', settings, true), { html: expected, changed: true });
});

test('recognizes a normalized managed prefix and preserves surrounding whitespace', () => {
  const snapshot = `\r\n<P style="font-weight: bold" CLASS='${marker}'>Попередній текст</P>` + original;
  assert.deepEqual(planDescriptionBlock(snapshot, defaultDescriptionBlockSettings, true), {
    html: '\r\n' + defaultBlock + original, changed: true
  });
  assert.deepEqual(planDescriptionBlock(snapshot, defaultDescriptionBlockSettings, false), {
    html: '\r\n' + original, changed: true
  });
});

test('leaves unmarked paragraphs and marker-like attribute contents alone', () => {
  const handmade = `<p title='class="${marker}"'>Стан товару: вживаний (Б/В)</p>`
    + `<!--${defaultBlock}--><style>.example{content:'${defaultBlock}'}</style>` + original;
  assert.deepEqual(planDescriptionBlock(handmade, defaultDescriptionBlockSettings, false), {
    html: handmade, changed: false
  });
  assert.deepEqual(planDescriptionBlock(handmade, defaultDescriptionBlockSettings, true), {
    html: defaultBlock + handmade, changed: true
  });
});

test('refuses to rewrite a duplicate, misplaced, or malformed managed block', () => {
  for (const unexpected of [
    defaultBlock + defaultBlock + original,
    original + defaultBlock,
    `<div class="${marker}">Стан товару: вживаний (Б/В)</div>` + original,
    `<p class="${marker}"><span>Стан товару: вживаний (Б/В)</span></p>` + original,
    `<p class="${marker}"`
  ]) {
    assert.throws(() => planDescriptionBlock(unexpected, defaultDescriptionBlockSettings, true), TypeError);
    assert.throws(() => planDescriptionBlock(unexpected, defaultDescriptionBlockSettings, false), TypeError);
  }
});

test('preserves identical unmarked text at the top without adding or removing a paragraph', () => {
  const snapshot = '\r\n<p>Стан товару: вживаний (Б/В)</p>' + original;
  assert.deepEqual(planDescriptionBlock(snapshot, defaultDescriptionBlockSettings, true), {
    html: snapshot, changed: false
  });
  assert.deepEqual(planDescriptionBlock(snapshot, defaultDescriptionBlockSettings, false), {
    html: snapshot, changed: false
  });
});

test('validates bounded styling and refuses to plan a write from a missing description', () => {
  assert.deepEqual(descriptionBlockSettingsInput.parse(defaultDescriptionBlockSettings), defaultDescriptionBlockSettings);
  for (const overrides of [
    { text: ' ' },
    { usedCondition: '' },
    { fontSize: 73 },
    { borderWidth: -1 },
    { paddingX: 2.5 },
    { backgroundColor: '#abc;position:fixed' },
    { html: '<p>Custom HTML</p>' }
  ]) {
    assert.equal(descriptionBlockSettingsInput.safeParse({ ...defaultDescriptionBlockSettings, ...overrides }).success, false);
  }
  assert.throws(() => planDescriptionBlock(undefined, defaultDescriptionBlockSettings, true), TypeError);
});
