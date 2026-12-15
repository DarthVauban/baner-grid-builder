import { createHash } from 'node:crypto';
import { pool } from '../../db/pool.js';
import { AppError } from '../../lib/app-error.js';
import { createPublicApplication } from '../applications/public.routes.js';
import { serializePublicStoreMapPoint } from '../store-map/store-map.service.js';
import { calculatorAccessories, calculatorCategories, calculatorConnection, calculatorProducts } from './calculator-catalog.js';

const storeSql = `
  SELECT id, name, city, address, hours_text, schedule, open_status_override, latitude, longitude
  FROM store_map_points
  WHERE archived_at IS NULL AND publication_status = 'ACTIVE'`;

async function readPrices(db) {
  const { rows } = await db.query(`
    SELECT id, model, storage_gb, defects_uah, ideal_physical_sim_uah, ideal_esim_uah
    FROM trade_in_iphone_prices ORDER BY model, storage_gb`);
  return rows.map((row) => ({
    id: row.id, model: row.model, storageGb: row.storage_gb,
    prices: { defects: row.defects_uah * 100, physical: row.ideal_physical_sim_uah * 100, esim: row.ideal_esim_uah * 100 }
  }));
}

function comparableTitle(value) {
  return String(value || '').toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();
}

function addDeviceImages(rates, products) {
  const images = products.flatMap((product) => product.offers.filter((offer) => offer.imageUrl)
    .map((offer) => ({ ...offer, titleKey: comparableTitle(offer.title || product.title) })));
  return rates.map((rate) => {
    const key = comparableTitle(rate.model);
    const modelAndCapacity = new RegExp(`(?:^| )${key} (?:\\d+ ?(?:гб|gb|тб|tb))(?: |$)`, 'u');
    const image = images.find((offer) => offer.storageGb === rate.storageGb
      && modelAndCapacity.test(offer.titleKey));
    return { ...rate, imageUrl: image?.imageUrl || '' };
  });
}

export async function calculatorData(config, db = pool) {
  const [rates, stores, connection] = await Promise.all([
    readPrices(db),
    db.query(storeSql + ' ORDER BY normalized_city, normalized_name, id'),
    calculatorConnection(db)
  ]);
  const categories = connection ? await calculatorCategories(db, connection) : null;
  const products = connection ? await calculatorProducts(db, connection, categories) : [];
  return {
    devices: addDeviceImages(rates, products),
    products,
    stores: stores.rows.map(serializePublicStoreMapPoint).map(({ id, name, city, address, hoursText }) => ({
      id, name, city, address, hoursText
    })),
    storeUrl: config.header.storeButtonUrl || (connection ? `https://${connection.store_domain}` : config.header.logoLink),
    catalogReady: Boolean(connection)
  };
}

export async function accessoryOptions(productId, db = pool) {
  const connection = await calculatorConnection(db);
  if (!connection) return [];
  return calculatorAccessories(db, connection, await calculatorCategories(db, connection), productId);
}

export function quoteDevices(rates, devices) {
  const byId = new Map(rates.map((row) => [row.id, row]));
  return devices.map(({ rateId, condition, sim }) => {
    const rate = byId.get(rateId);
    if (!rate) throw new AppError(422, 'TRADE_IN_UNKNOWN_DEVICE', 'Для однієї з вибраних модифікацій немає ціни приймання.');
    const amount = condition === 'defects' ? rate.prices.defects : rate.prices[sim];
    return { rateId, model: rate.model, storageGb: rate.storageGb, condition, sim, amount };
  });
}

export function calculatorTotals(devices, items) {
  const deviceTotal = devices.reduce((total, device) => total + device.amount, 0);
  const itemTotal = items.reduce((total, { offer, quantity }) => total + offer.price * quantity, 0);
  return { deviceTotal, itemTotal, due: Math.max(0, itemTotal - deviceTotal), remaining: Math.max(0, deviceTotal - itemTotal) };
}

async function quoteItems(items, db) {
  if (!items.length) return [];
  const connection = await calculatorConnection(db);
  if (!connection) throw new AppError(409, 'TRADE_IN_CATALOG_UNAVAILABLE', 'Каталог товарів тимчасово недоступний.');
  const categories = await calculatorCategories(db, connection);
  const phoneIds = [...new Set(items.filter((item) => !item.forProductId).map((item) => item.productId))];
  const accessoryParents = [...new Set(items.map((item) => item.forProductId).filter(Boolean))];
  const [phones, ...accessories] = await Promise.all([
    calculatorProducts(db, connection, categories, phoneIds),
    ...accessoryParents.map((id) => calculatorAccessories(db, connection, categories, id))
  ]);
  const phoneOffers = new Map(phones.flatMap((product) => product.offers.map((offer) => [offer.id, offer])));
  const accessoryOffers = new Map(accessoryParents.map((id, index) => [
    id, new Map(accessories[index].flatMap((product) => product.offers.map((offer) => [offer.id, offer])))
  ]));

  return items.map(({ productId, offerId, quantity, forProductId }) => {
    const offer = forProductId && phoneIds.includes(forProductId)
      ? accessoryOffers.get(forProductId)?.get(offerId)
      : !forProductId ? phoneOffers.get(offerId) : null;
    if (!offer || offer.productId !== productId) {
      throw new AppError(409, 'TRADE_IN_ITEM_UNAVAILABLE', 'Один із товарів більше недоступний для цього обміну.', { offerId });
    }
    return { offer, quantity, forProductId: forProductId || null };
  });
}

export async function calculatorQuote(selection, db = pool) {
  const [rates, items] = await Promise.all([readPrices(db), quoteItems(selection.items, db)]);
  const devices = quoteDevices(rates, selection.devices);
  const totals = calculatorTotals(devices, items);
  const token = createHash('sha256').update(JSON.stringify({
    devices,
    items: items.map(({ offer, quantity, forProductId }) => [offer.id, offer.sku, offer.title, offer.price, quantity, forProductId])
  })).digest('hex');
  return { devices, items, ...totals, token };
}

const money = new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'UAH', maximumFractionDigits: 2, minimumFractionDigits: 0 });
const formatMoney = (amount) => money.format(amount / 100);

function applicationFields(quote, store, input) {
  const rows = [
    { key: 'first_name', label: 'Ім’я', value: input.name, systemFieldType: 'first_name' },
    { key: 'phone', label: 'Телефон', value: input.phone, systemFieldType: 'phone' },
    { key: 'trade_in_store', label: 'Магазин', value: [store.city, store.address, store.name].filter(Boolean).join(' · ') },
    { key: 'trade_in_store_id', label: 'Ідентифікатор магазину', value: store.id, showInSummary: false },
    ...quote.devices.map((device, index) => ({
      key: `trade_in_phone_${index + 1}`,
      label: `Здає iPhone №${index + 1}`,
      value: `${device.model} · ${device.storageGb >= 1024 ? `${device.storageGb / 1024} ТБ` : `${device.storageGb} ГБ`} · ${device.condition === 'ideal' ? 'ідеальний стан' : 'з дефектами'} · ${device.sim === 'esim' ? 'eSIM' : 'фізична SIM'} · ${formatMoney(device.amount)}`
    })),
    ...quote.items.map(({ offer, quantity }, index) => ({
      key: `trade_in_product_${index + 1}`,
      label: `Товар №${index + 1}`,
      value: `${offer.title} · арт. ${offer.sku} · ${quantity} × ${formatMoney(offer.price)}`
    })),
    { key: 'trade_in_value', label: 'Попередня оцінка', value: formatMoney(quote.deviceTotal) },
    { key: 'trade_in_items_sum', label: 'Вартість товарів', value: formatMoney(quote.itemTotal) },
    { key: 'trade_in_surcharge', label: 'Попередня доплата', value: formatMoney(quote.due) },
    { key: 'trade_in_remaining', label: 'Залишок оцінки', value: formatMoney(quote.remaining) },
    { key: 'trade_in_comment', label: 'Коментар', value: input.comment }
  ];
  return {
    values: Object.fromEntries(rows.map((row) => [row.key, row.value])),
    fields: rows.map((row, index) => ({
      key: row.key, label: row.label, active: true, required: row.key !== 'trade_in_comment',
      type: row.key === 'phone' ? 'phone' : row.key === 'trade_in_comment' ? 'textarea' : 'text',
      systemFieldType: row.systemFieldType || null, options: [], sortOrder: index,
      showInSummary: row.showInSummary !== false
    }))
  };
}

export async function submitCalculatorApplication({ settings, config, input, req, preview, db = pool }) {
  if (input.honeypot) return { status: 204, data: null };
  const publicId = settings.publicId;
  const key = `${preview ? 'calculator-preview' : 'calculator'}:${input.idempotencyKey}`;
  async function previousSubmission() {
    const { rows } = await db.query(`
      SELECT id, application_number FROM applications WHERE form_public_id = $1 AND idempotency_key = $2
    `, [publicId, key]);
    return rows[0] ? { status: 200, data: { id: rows[0].id, number: rows[0].application_number, duplicate: true } } : null;
  }
  const existing = await previousSubmission();
  if (existing) return existing;
  const [quote, stores, forms] = await Promise.all([
    calculatorQuote(input, db),
    db.query(storeSql + ' AND id = $1', [input.storeId]),
    config.formReference.formId ? db.query(`
      SELECT id, name FROM application_forms WHERE id = $1 AND form_type = 'workflow' AND status <> 'archived'
    `, [config.formReference.formId]) : { rows: [] }
  ]);
  if (quote.token !== input.quoteToken) {
    throw new AppError(409, 'TRADE_IN_QUOTE_CHANGED', 'Ціни оновилися. Перевірте нову суму перед надсиланням заявки.');
  }
  const store = stores.rows[0];
  if (!store) throw new AppError(422, 'TRADE_IN_STORE_UNAVAILABLE', 'Вибране відділення більше недоступне. Оберіть інше.');
  const { values, fields } = applicationFields(quote, store, input);
  const primaryOffer = quote.items.find((item) => !item.forProductId).offer;
  const form = forms.rows[0];
  try {
    return await createPublicApplication({
      publicId, input: { values, idempotencyKey: key }, req, skipBankRequirement: true,
      formOverride: { id: form?.id || null, publicId, name: form?.name || 'Trade-in — калькулятор', fields },
      productOverride: { ...primaryOffer, url: primaryOffer.pageUrl, price: String(primaryOffer.price / 100), currency: 'UAH' },
      contextOverride: { pageTitle: preview ? '[Демо] Калькулятор Trade-in' : 'Калькулятор Trade-in' },
      source: preview ? 'trade_in_demo' : 'trade_in',
      historyComment: preview ? 'Демо-заявку створено з калькулятора Trade-in' : 'Заявку створено з калькулятора Trade-in'
    });
  } catch (error) {
    if (error.code === '23505' && error.constraint === 'applications_form_idempotency_idx') {
      const duplicate = await previousSubmission();
      if (duplicate) return duplicate;
    }
    throw error;
  }
}
