import { createHash } from 'node:crypto';
import { pool } from '../../db/pool.js';
import { AppError } from '../../lib/app-error.js';
import { createPublicApplication } from '../applications/public.routes.js';
import { serializePublicStoreMapPoint } from '../store-map/store-map.service.js';
import { calculatorAccessories, calculatorCategories, calculatorConnection, calculatorProducts } from './calculator-catalog.js';
import { intakeModels, intakeProducts, intakeRates, loadIntakeSettings } from './intake.js';

const storeSql = `
  SELECT id, name, city, address, hours_text, schedule, open_status_override, latitude, longitude
  FROM store_map_points
  WHERE archived_at IS NULL AND publication_status = 'ACTIVE'`;

async function intakeData(db, settings, connection, products = null) {
  const models = await intakeModels(db, settings, products, connection);
  const images = new Map(models.map(({ id, imageUrl }) => [id, imageUrl]));
  return {
    devices: intakeRates(settings).map(({ colors: _colors, ...rate }) => ({ ...rate, imageUrl: images.get(rate.modelId) || '' })),
    models,
    showModelListPhotos: settings.showModelListPhotos,
    storeUrl: connection ? `https://${connection.store_domain}` : ''
  };
}

export async function calculatorIntake({ generation = null, intake = null, db = pool } = {}) {
  const [settings, connection] = await Promise.all([loadIntakeSettings(db, intake), calculatorConnection(db, generation)]);
  return intakeData(db, settings, connection);
}

export async function calculatorCatalog({ generation = null, db = pool } = {}) {
  const { connection, products } = await intakeProducts(db, generation);
  return { products, catalogReady: Boolean(connection) };
}

export async function calculatorStores(db = pool) {
  const { rows } = await db.query(storeSql + ' ORDER BY normalized_city, normalized_name, id');
  return rows.map(serializePublicStoreMapPoint).map(({ id, name, city, address, hoursText }) => ({ id, name, city, address, hoursText }));
}

export async function calculatorData({ generation = null, intake = null, db = pool } = {}) {
  const [settings, stores, { connection, products }] = await Promise.all([
    loadIntakeSettings(db, intake), calculatorStores(db), intakeProducts(db, generation)
  ]);
  return { ...await intakeData(db, settings, connection, products), products, stores, catalogReady: Boolean(connection) };
}

export async function accessoryOptions(productId, { generation = null, accessoryCategoryIds = null, db = pool } = {}) {
  const connection = await calculatorConnection(db, generation);
  if (!connection) return [];
  return calculatorAccessories(db, connection, await calculatorCategories(db, connection), productId, { categoryIds: accessoryCategoryIds });
}

export function quoteDevices(rates, devices, requireColor = false) {
  const byId = new Map(rates.map((row) => [row.id, row]));
  return devices.map(({ rateId, condition, sim, colorId }) => {
    const rate = byId.get(rateId);
    if (!rate) throw new AppError(422, 'TRADE_IN_UNKNOWN_DEVICE', 'Для однієї з вибраних модифікацій немає ціни приймання.');
    const colors = rate.colors ?? [];
    const color = colors.find((item) => item.id === colorId);
    if (!color && (colorId || (requireColor && colors.length))) {
      throw new AppError(422, 'TRADE_IN_UNKNOWN_COLOR', 'Оберіть доступний колір для моделі iPhone.');
    }
    const amount = condition === 'defects' ? rate.prices.defects : rate.prices[sim];
    return { rateId, model: rate.model, storageGb: rate.storageGb, condition, sim, amount,
      ...(color ? { colorId, color: color.name } : {}) };
  });
}

export function calculatorTotals(devices, items) {
  const deviceTotal = devices.reduce((total, device) => total + device.amount, 0);
  const itemTotal = items.reduce((total, { offer, quantity }) => total + offer.price * quantity, 0);
  return { deviceTotal, itemTotal, due: Math.max(0, itemTotal - deviceTotal), remaining: Math.max(0, deviceTotal - itemTotal) };
}

export function calculatorDeviceActions({ devices, mode = 'exchange' }) {
  return devices.map(({ action }) => action ?? mode);
}

function applicationMode(actions) {
  if (!actions.includes('sale')) return 'exchange';
  return actions.includes('exchange') ? 'mixed' : 'sale';
}

async function quoteItems(items, db, generation, accessoryCategoryIds) {
  if (!items.length) return [];
  const connection = await calculatorConnection(db, generation);
  if (!connection) throw new AppError(409, 'TRADE_IN_CATALOG_UNAVAILABLE', 'Каталог товарів тимчасово недоступний.');
  const categories = await calculatorCategories(db, connection);
  const phoneIds = [...new Set(items.filter((item) => !item.forProductId).map((item) => item.productId))];
  const accessoryParents = [...new Set(items.map((item) => item.forProductId).filter(Boolean))];
  const [phones, ...accessories] = await Promise.all([
    calculatorProducts(db, connection, categories, phoneIds),
    ...accessoryParents.map((id) => calculatorAccessories(db, connection, categories, id, {
      categoryIds: accessoryCategoryIds,
      productIds: [...new Set(items.filter((item) => item.forProductId === id).map((item) => item.productId))]
    }))
  ]);
  const phoneOffers = new Map(phones.flatMap((product) => product.offers.map((offer) => [offer.id, offer])));
  const accessoryOffers = new Map(accessoryParents.map((id, index) => [
    id, new Map(accessories[index].flatMap((product) => product.offers.map((offer) => [offer.id, offer])))
  ]));

  return items.map(({ productId, offerId, quantity, forProductId }) => {
    const offer = forProductId && phoneIds.includes(forProductId)
      ? accessoryOffers.get(forProductId)?.get(offerId)
      : !forProductId ? phoneOffers.get(offerId) : null;
    if (!offer?.inStock || offer.price === null || offer.productId !== productId) {
      throw new AppError(409, 'TRADE_IN_ITEM_UNAVAILABLE', 'Один із товарів більше недоступний для цього обміну.', { offerId });
    }
    return { offer, quantity, forProductId: forProductId || null };
  });
}

export async function calculatorQuote(selection, { generation = null, intake = null, accessoryCategoryIds = null, db = pool } = {}) {
  const actions = calculatorDeviceActions(selection);
  const mode = applicationMode(actions);
  const [settings, items] = await Promise.all([
    loadIntakeSettings(db, intake),
    quoteItems(selection.items, db, generation, accessoryCategoryIds)
  ]);
  const pricedDevices = quoteDevices(intakeRates(settings), selection.devices, Boolean(intake));
  const devices = pricedDevices.map((device, index) => ({ ...device, action: actions[index] }));
  const totals = calculatorTotals(devices.filter(({ action }) => action === 'exchange'), items);
  const payout = devices.reduce((total, { action, amount }) => action === 'sale' ? total + amount : total, 0);
  // Pure exchanges and sales retain their existing quote tokens across deployments.
  const token = createHash('sha256').update(JSON.stringify({
    ...(mode === 'exchange' ? {} : { mode }),
    devices: mode === 'mixed' ? devices : pricedDevices,
    items: items.map(({ offer, quantity, forProductId }) => [offer.id, offer.sku, offer.title, offer.price, quantity, forProductId])
  })).digest('hex');
  return {
    mode, devices, items, ...totals, token,
    exchangeTotal: totals.deviceTotal, deviceTotal: totals.deviceTotal + payout, payout
  };
}

const money = new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'UAH', maximumFractionDigits: 2, minimumFractionDigits: 0 });
const formatMoney = (amount) => money.format(amount / 100);

function applicationFields(quote, store, input) {
  const sale = quote.mode === 'sale';
  const mixed = quote.mode === 'mixed';
  const rows = [
    ...(sale || mixed ? [{
      key: 'trade_in_mode', label: 'Тип заявки', value: quote.mode,
      options: [{ value: quote.mode, label: mixed ? 'Обмін і викуп iPhone' : 'Викуп б/в iPhone' }]
    }] : []),
    { key: 'first_name', label: 'Ім’я', value: input.name, systemFieldType: 'first_name' },
    { key: 'phone', label: 'Телефон', value: input.phone, systemFieldType: 'phone' },
    { key: 'trade_in_store', label: 'Магазин', value: [store.city, store.address, store.name].filter(Boolean).join(' · ') },
    { key: 'trade_in_store_id', label: 'Ідентифікатор магазину', value: store.id, showInSummary: false },
    ...quote.devices.flatMap((device, index) => {
      const number = index + 1;
      const actionLabel = device.action === 'sale' ? 'Викуп' : 'Обмін';
      const phone = {
        key: `trade_in_phone_${number}`,
        label: mixed ? `${actionLabel} · iPhone №${number}` : `Здає iPhone №${number}`,
        value: [device.model, device.storageGb >= 1024 ? `${device.storageGb / 1024} ТБ` : `${device.storageGb} ГБ`, device.color,
          device.condition === 'ideal' ? 'ідеальний стан' : 'з дефектами', device.sim === 'esim' ? 'eSIM' : 'фізична SIM',
          formatMoney(device.amount)].filter(Boolean).join(' · ')
      };
      return mixed ? [phone, {
        key: `trade_in_phone_action_${number}`, label: `Дія для iPhone №${number}`, value: device.action,
        options: [{ value: device.action, label: actionLabel }], showInSummary: false
      }] : [phone];
    }),
    ...quote.items.map(({ offer, quantity }, index) => ({
      key: `trade_in_product_${index + 1}`,
      label: `Товар №${index + 1}`,
      value: `${offer.title} · арт. ${offer.sku} · ${quantity} × ${formatMoney(offer.price)}`
    })),
    { key: 'trade_in_value', label: mixed ? 'Оцінка для обміну' : 'Попередня оцінка',
      value: formatMoney(sale ? quote.payout : quote.exchangeTotal) },
    ...(!sale ? [
      { key: 'trade_in_items_sum', label: 'Вартість товарів', value: formatMoney(quote.itemTotal) },
      { key: 'trade_in_surcharge', label: 'Попередня доплата', value: formatMoney(quote.due) },
      { key: 'trade_in_remaining', label: 'Залишок оцінки', value: formatMoney(quote.remaining) }
    ] : []),
    ...(sale || mixed ? [{ key: 'trade_in_payout', label: 'Попередня сума викупу', value: formatMoney(quote.payout) }] : []),
    { key: 'trade_in_comment', label: 'Коментар', value: input.comment }
  ];
  return {
    values: Object.fromEntries(rows.map((row) => [row.key, row.value])),
    fields: rows.map((row, index) => ({
      key: row.key, label: row.label, active: true, required: row.key !== 'trade_in_comment',
      type: row.options ? 'select' : row.key === 'phone' ? 'phone' : row.key === 'trade_in_comment' ? 'textarea' : 'text',
      systemFieldType: row.systemFieldType || null, options: row.options || [], sortOrder: index,
      showInSummary: row.showInSummary !== false
    }))
  };
}

export async function submitCalculatorApplication({ widget, input, req, preview, db = pool }) {
  if (input.honeypot) return { status: 204, data: null };
  const publicId = widget.public_id;
  const mode = applicationMode(calculatorDeviceActions(input));
  const key = `${preview ? 'calculator-preview' : 'calculator'}:${mode === 'exchange' ? '' : mode + ':'}${input.idempotencyKey}`;
  async function previousSubmission() {
    const { rows } = await db.query(`
      SELECT id, application_number FROM applications WHERE form_public_id = $1 AND idempotency_key = $2
    `, [publicId, key]);
    return rows[0] ? { status: 200, data: { id: rows[0].id, number: rows[0].application_number, duplicate: true } } : null;
  }
  const existing = await previousSubmission();
  if (existing) return existing;
  const [quote, stores] = await Promise.all([
    calculatorQuote(input, {
      db, generation: preview ? null : widget.connection_generation, intake: widget.intake_settings,
      accessoryCategoryIds: widget.accessory_category_ids
    }),
    db.query(storeSql + ' AND id = $1', [input.storeId])
  ]);
  if (quote.token !== input.quoteToken) {
    throw new AppError(409, 'TRADE_IN_QUOTE_CHANGED', 'Ціни оновилися. Перевірте нову суму перед надсиланням заявки.');
  }
  const store = stores.rows[0];
  if (!store) throw new AppError(422, 'TRADE_IN_STORE_UNAVAILABLE', 'Вибране відділення більше недоступне. Оберіть інше.');
  const { values, fields } = applicationFields(quote, store, input);
  const primaryOffer = quote.items.find((item) => !item.forProductId)?.offer;
  const productOverride = primaryOffer
    ? { ...primaryOffer, url: primaryOffer.pageUrl, price: String(primaryOffer.price / 100), currency: 'UAH' }
    : { title: 'Викуп б/в iPhone' };
  try {
    return await createPublicApplication({
      publicId, input: { values, idempotencyKey: key }, req, skipBankRequirement: true,
      formOverride: { id: null, publicId, name: `Trade-in — ${widget.name}`, fields },
      productOverride,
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
