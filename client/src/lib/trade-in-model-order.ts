// Named models and mid-generation releases are placed between the numbered generations.
const namedModels = new Map([
  ['duo', 18.9], ['air', 17.3],
  ['se 2022', 13.9], ['se 3rd generation', 13.9], ['se 3', 13.9],
  ['se 2020', 11.9], ['se 2nd generation', 11.9], ['se 2', 11.9],
  ['se 2016', 6.9], ['se 1st generation', 6.9], ['se', 6.9],
  ['xr', 10.8], ['xs max', 10.7], ['xs', 10.6], ['x', 10]
]);
const editions = new Map([
  ['e', 0.8], ['s plus', 0.7], ['s', 0.6], ['pro max', 0.5], ['pro', 0.4],
  ['air', 0.3], ['plus', 0.2], ['mini', 0.1], ['c', 0.1]
]);
const alphabetical = new Intl.Collator('uk', { numeric: true, sensitivity: 'base' });

function releaseOrder(name: string) {
  const model = name.toLowerCase().trim().replace(/^iphone\s*/u, '').replace(/[()]/gu, '').replace(/\s+/gu, ' ');
  const numbered = model.match(/^(\d{1,2})([esc])?(?:\s+(.*))?$/u);
  if (!numbered) return namedModels.get(model) ?? -1;
  const [, generation, suffix, variant] = numbered;
  return Number(generation) + (editions.get([suffix, variant].filter(Boolean).join(' ')) ?? 0);
}

export function newestIPhoneFirst(a: { name: string }, b: { name: string }) {
  return releaseOrder(b.name) - releaseOrder(a.name) || alphabetical.compare(a.name, b.name);
}
