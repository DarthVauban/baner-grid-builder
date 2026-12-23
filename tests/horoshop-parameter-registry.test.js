import assert from 'node:assert/strict';
import test from 'node:test';
import { createParameterInventory } from '../src/modules/search/horoshop/parameter-keys.js';
import { buildRegistry, updateDictionary, updateMappings } from '../src/modules/search/horoshop/parameter-registry.domain.js';
import { describeParameters, parameterPayload, validateChanges } from '../src/modules/search/horoshop/parameters.domain.js';

const source = {
  article: 'SKU-A', price: 77, quantity: 12, seo_keywords: 'private', gallery_common: [], supplier: 'internal',
  characteristics: { title: '', vaga: { ua: '80 г' }, material: { ua: 'ABS' }, features: ['А', 'Б'] },
  volumeAlias: { id: 2, value: { ua: '32 ГБ', ru: '32 GB' } },
  devices: [{ id: 1, value: { ua: 'Телефон' } }, { id: 2, value: { ua: 'Камера' } }]
};
function setup() {
  const inventory = createParameterInventory();
  inventory.collect('A', source);
  inventory.collect('B', { characteristics: { vaga: { ua: '40 г' } } });
  inventory.collect('C', { characteristics: { vaga: { ua: '20 г' } } });
  const observed = inventory.fields();
  const settings = { fields: [], dictionaries: [], bindings: [] };
  const template = { template: 'Пам’ять', categoryIds: ['A', 'B'], fields: [
    { key: 'characteristics.vaga', type: 'text', scope: 'common', label: 'Вага' },
    { key: 'top.volumeAlias', type: 'select', scope: 'variant', label: 'Об’єм', dictionary: 'Об’єми' },
    { key: 'top.devices', type: 'multi', scope: 'variant', label: 'Пристрої' },
    { key: 'characteristics.features', type: 'multi', scope: 'variant', label: 'Особливості' }
  ] };
  const dictionary = { name: 'Об’єми', options: [{ id: '2', label: '32 ГБ' }, { id: '5', label: '128 ГБ' }] };
  updateDictionary(settings, dictionary, true);
  updateMappings(settings, template, observed, true);
  return { observed, settings, template, dictionary, registry: buildRegistry(observed, settings, 2) };
}

test('parameter registry preserves exact template boundaries, excludes system fields and retains unused dictionary entries', () => {
  const { registry, observed } = setup();
  assert.deepEqual(observed.filter((item) => item.categoryId === 'A').map((item) => item.key),
    ['color','characteristics.vaga','characteristics.material','characteristics.features','top.volumeAlias','top.devices']);
  assert.equal(registry.lookup('B', 'characteristics.vaga').field.label, 'Вага');
  assert.equal(registry.lookup('C', 'characteristics.vaga').field, undefined);
  assert.deepEqual([...registry.lookup('A', 'characteristics.vaga').values], ['80 г', '40 г']);
  const fields = describeParameters(source, [], registry, 'A');
  assert.equal(fields.find((field) => field.label === 'Вага').editable, true);
  assert.deepEqual(fields.filter(f=>!f.editable).map(f=>f.key),['color']);
  const volume = fields.find((field) => field.label === 'Об’єм');
  assert.equal(volume.value, '32 ГБ');
  assert.deepEqual(volume.options, ['32 ГБ', '128 ГБ']);
  const devices = describeParameters(source, [], registry, 'C').find((field) => field.key === 'top.devices');
  assert.equal(devices.editable, true);
  assert.equal(devices.type, 'multi');
  assert.equal(devices.value, 'Камера; Телефон');
});

test('parameter registry enforces manual locks, exact keys, dictionary ID uniqueness and explicit merges', () => {
  const { settings, template, dictionary, observed } = setup();
  assert.throws(() => updateDictionary(settings, dictionary, false), { code: 'PARAMETER_REGISTRY_LOCKED' });
  assert.throws(() => updateMappings(settings, template, observed, false), { code: 'PARAMETER_REGISTRY_LOCKED' });
  assert.throws(() => updateMappings(settings, { ...template, fields: [{ ...template.fields[0], key: 'top.price' }] }, observed, true));
  assert.throws(() => updateDictionary(settings, { ...dictionary, options: [...dictionary.options, { id: '2', label: 'X' }] }, true));
  updateDictionary(settings, { ...dictionary, locked: false }, true);
  updateDictionary(settings, { name: dictionary.name, options: [{ id: '6', label: '256 ГБ' }] }, false);
  assert.equal(settings.dictionaries[0].options.length, 3);
});

test('boolean store flags match their labels without converting numeric fields', () => {
  const registry = { lookup: (_category, key) => ({ field: { type: key.endsWith('size') ? 'number' : 'boolean' } }) };
  const fields = describeParameters({ characteristics: { speakers: '1', light: 0, size: '1' } }, [], registry);
  assert.deepEqual(fields.filter(f => f.key.startsWith('characteristics.')).map(f=>f.value), ['Так', 'Ні', '1']);
});

test('mapped single and multi values validate against lists and serialize to their original API locations', () => {
  const { registry } = setup();
  const target = { productId: 'p', modificationId: 'm', sku: source.article };
  const fields = describeParameters(source, [], registry, 'A');
  const rows = [{ ...target, fields, registryRevision: 2, categoryId: 'A' }];
  const volume = { ...target, key: 'top.volumeAlias', before: '32 ГБ', value: '128 ГБ' };
  assert.throws(() => validateChanges(rows, [{ ...volume, value: '64 ГБ' }]), { code: 'PARAMETERS_VALUE' });
  assert.equal(validateChanges(rows, [{ ...volume, key: 'characteristics.vaga', value: '100 г' }])[0].value, '100 г');
  assert.throws(() => validateChanges(rows, [{ ...volume, key: 'color' }]), { code: 'PARAMETERS_FIELD' });
  assert.equal(fields.find(f => f.key === 'top.devices').value, 'Камера; Телефон');
  const empty = fields.map(f => ({ ...f, value: '' }));
  const multi = validateChanges([{ ...rows[0], fields: empty }], [
    { ...target, key: 'top.devices', before: '', value: 'Телефон;Камера' },
    { ...target, key: 'characteristics.features', before: '', value: 'А;   Б' }
  ]);
  assert.deepEqual(parameterPayload(multi), [{ article: 'SKU-A', devices: ['Камера','Телефон'],
    characteristics: { features: 'А; Б' } }]);
  const changes = validateChanges(rows, [volume, { ...target, key: 'top.devices', before: 'Камера;Телефон', value: 'Камера' },
    { ...target, key: 'characteristics.features', before: 'А;Б', value: 'Б' }]);
  assert.deepEqual(parameterPayload(changes), [{ article: 'SKU-A', volumeAlias: '128 ГБ',
    devices: ['Камера'], characteristics: { features: 'Б' } }]);
});
