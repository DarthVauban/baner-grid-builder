// Only custom Horoshop aliases can be considered as top-level modification fields.
// System product attributes have independent writers and must never enter a template.
const reserved = new Set(`id external_id article parent_article article_for_display parent parent_id alt_parent
  sku title mod_title name brand slug link url color price price_old old_price prices currency discount discounts
  creation_time updated_at created_at updated_time presence availability quantity stock in_stock_for_prom
  display_in_showcase visible is_digital_product images image gallery_common gallery_360 icons stickers
  popularity description short_description countdown_end_time countdown_description marketplace_description
  export_to_marketplace condition condition_label adult pre_order_delivery_time installments_payment monobank_installments_payment
  vchasno_taxes checkbox_taxes pumb_installments_payments uktzed accessories gifts seo_title seo_keywords
  seo_description h1_title supplier gtin mpn unit_of_measurement guarantee_shop guarantee_length
  characteristics attributes modifications variants groups categories category category_id page page_url
  barcode product_id product_template template template_id status sort order enabled active
  cost purchase_price wholesale_price weight width length height dimensions total balance vendor model
  token password login credentials authorization secret api_key __proto__ constructor prototype`.split(/\s+/u));

export function customAlias(name) {
  return /^[\p{L}][\p{L}\p{N}_]{0,127}$/u.test(name) && !reserved.has(name.toLowerCase()) &&
    !/^(?:bind_|novapost_|seo_|gallery_|price_|discount_|stock_|supplier_|marketplace_|export_|image_|payment_|delivery_|utm_|promo_|currency_|product_|google_|facebook_)/i.test(name);
}

export function characteristicAlias(name) {
  return /^[\p{L}\p{N}_][\p{L}\p{N}_ .()/+%-]{0,127}$/u.test(name) &&
    !['__proto__', 'constructor', 'prototype', 'title'].includes(name);
}

export const validParameterKey = (key) => key === 'color' ||
  (key.startsWith('characteristics.') && characteristicAlias(key.slice(16))) ||
  (key.startsWith('top.') && customAlias(key.slice(4)));

export const isColor = field => field.type === 'color' || field.kind === 'color' ||
  /^(?:(?:top|characteristics)\.)?(?:colou?r|колір|kolir|цвет)$/iu.test(field.key) ||
  /^(?:колір|colou?r|цвет)$/iu.test(field.label?.trim() || '');

export function scalar(value, depth = 0) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (typeof value === 'boolean') return value ? 'Так' : 'Ні';
  if (depth > 4 || typeof value !== 'object') return null;
  if (Array.isArray(value)) return value.length === 0 ? '' : value.length === 1 ? scalar(value[0], depth + 1) : null;
  if (Object.hasOwn(value, 'value')) return scalar(value.value, depth + 1);
  for (const key of ['uk', 'ua', 'title', 'name', 'label', 'ru', 'en']) {
    if (value[key] !== null && value[key] !== undefined) return scalar(value[key], depth + 1);
  }
  return Object.keys(value).length === 0 ? '' : null;
}

export function characteristics(record) {
  const data = record?.characteristics ?? record?.attributes;
  if (!data || typeof data !== 'object') return {};
  if (!Array.isArray(data)) return data;
  const fields = {};
  for (const entry of data) {
    const key = entry?.key ?? entry?.alias ?? entry?.code;
    if (typeof key !== 'string' || !characteristicAlias(key)) continue;
    fields[key] = Object.hasOwn(fields, key) ? [fields[key], entry] : entry;
  }
  return fields;
}

export function parameterEntries(record) {
  const entries = [['color', record.color]];
  for (const [name, value] of Object.entries(characteristics(record))) {
    if (characteristicAlias(name)) entries.push(['characteristics.' + name, value]);
  }
  for (const [name, value] of Object.entries(record)) {
    if (customAlias(name)) entries.push(['top.' + name, value]);
  }
  return entries;
}

export function parameterValues(raw) {
  const list = Array.isArray(raw) ? raw : [raw];
  return list.map((item) => scalar(item)).filter((v) => v && v.length <= 500);
}

// One pass over a normal catalog sync. Do not retain full product records.
export function createParameterInventory() {
  const entries = new Map();
  function collect(category, source) {
    for (const [key, raw] of parameterEntries(source)) {
      const categoryId = String(category || '');
      const index = JSON.stringify([categoryId, key]);
      let entry = entries.get(index);
      if (!entry) {
        entry = { categoryId, key, count: 0, values: new Set(), list: false, multi: false };
        entries.set(index, entry);
      }
      entry.count++;
      if (Array.isArray(raw)) entry.multi = true;
      if (raw && typeof raw === 'object' && Object.hasOwn(raw, 'id') && Object.hasOwn(raw, 'value')) entry.list = true;
      for (const value of parameterValues(raw)) entry.values.add(value);
    }
  }
  return {
    collect,
    add(products) {
      for (const product of products) {
        for (const item of product.modifications.length ? product.modifications : [product]) {
          collect(product.categoryExternalId, item.source || {});
        }
      }
    },
    fields: () => Array.from(entries.values(), (entry) => ({ ...entry, values: [...entry.values] }))
  };
}
