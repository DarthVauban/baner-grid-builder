import type { ApplicationRecord, ApplicationValue } from '../types/application';

const storedDetails = {
  store: 'trade_in_store',
  comment: 'trade_in_comment',
  estimate: 'trade_in_value',
  itemsTotal: 'trade_in_items_sum',
  surcharge: 'trade_in_surcharge',
  remaining: 'trade_in_remaining',
  payout: 'trade_in_payout'
} as const;
const modeKey = 'trade_in_mode';
const phoneKeyPrefix = 'trade_in_phone_';
const actionKeyPrefix = 'trade_in_phone_action_';

const money = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 });

const fieldText = (field: ApplicationValue) => field.optionLabel || field.value;

function kopecks(text: string): number | null {
  const value = text.replace(/\s+/gu, '').replace(',', '.').match(/^(\d+(?:\.\d{1,2})?)(?:₴|грн\.?|UAH)$/iu)?.[1];
  if (!value) return null;
  const amount = Math.round(Number(value) * 100);
  return Number.isSafeInteger(amount) ? amount : null;
}

function readPhone(field: ApplicationValue) {
  const parts = fieldText(field).split('·').map((part) => part.trim());
  const estimate = parts.pop() ?? '';
  const sim = parts.pop() ?? '';
  const condition = parts.pop() ?? '';
  const storageIndex = parts.findIndex((part) => /^\d+(?:[.,]\d+)?\s*(?:ГБ|ТБ)$/iu.test(part));
  if (storageIndex < 1 || kopecks(estimate) === null || !sim || !condition) return null;
  return {
    model: parts.slice(0, storageIndex).join(' · '),
    details: [...parts.slice(storageIndex), condition, sim].filter(Boolean).join(' · '),
    estimate
  };
}

function readProduct(field: ApplicationValue) {
  const match = fieldText(field).match(/^(.+)\s*·\s*арт\.\s*(.*?)\s*·\s*(\d+)\s*×\s*(.+)$/iu);
  if (!match) return null;
  const [, title, sku, count, price] = match;
  const quantity = Number(count);
  const unitPrice = kopecks(price);
  if (!Number.isSafeInteger(quantity) || quantity < 1 || unitPrice === null || !Number.isSafeInteger(quantity * unitPrice)) return null;
  return { title: title.trim(), sku: sku.trim(), quantity, price: price.trim(), total: `${money.format(quantity * unitPrice / 100)} ₴` };
}

export function tradeInApplicationDetails(application: ApplicationRecord) {
  // The older workflow shares the source. Calculator snapshots have numbered phones and either products or a sale marker.
  if (application.source !== 'trade_in' && application.source !== 'trade_in_demo') return null;
  const ordered = application.values.slice().sort((a, b) => a.sortOrder - b.sortOrder);
  const phones = ordered.filter(({ key }) => /^trade_in_phone_\d+$/u.test(key));
  const products = ordered.filter(({ key }) => /^trade_in_product_\d+$/u.test(key));
  const rawValues = new Map(ordered.map(({ key, value }) => [key, value]));
  const storedMode = rawValues.get(modeKey);
  const mode = storedMode === 'sale' || storedMode === 'mixed' ? storedMode : 'exchange';
  if (!phones.length || (!products.length && mode === 'exchange')) return null;
  const values = new Map(ordered.map((field) => [field.key, fieldText(field)]));
  return {
    mode,
    phones: phones.map((field) => {
      const actionKey = actionKeyPrefix + field.key.slice(phoneKeyPrefix.length);
      const sale = mode === 'sale' || (mode === 'mixed' && rawValues.get(actionKey) === 'sale');
      return { field, data: readPhone(field), sale };
    }),
    products: products.map((field) => ({ field, data: readProduct(field) })),
    read: (name: keyof typeof storedDetails) => values.get(storedDetails[name])?.trim(),
    displayedKeys: new Set([
      modeKey, ...phones.map(({ key }) => key), ...products.map(({ key }) => key), ...Object.values(storedDetails),
      ...ordered.filter(({ key }) => key.startsWith(actionKeyPrefix)).map(({ key }) => key)
    ])
  };
}
