import { pool } from '../../db/pool.js';
import { AppError } from '../../lib/app-error.js';
import { mobileTrendFrameOrigins } from '../../lib/widget-frame-origins.js';
import { calculatorAccessoryCategoryOptions, calculatorCategories, calculatorConnection } from './calculator-catalog.js';
import { assertIntakePhotos } from './intake.js';

export const tradeInCalculatorToolId = 'trade_in_calculator';

const notFound = () => new AppError(404, 'TRADE_IN_CALCULATOR_NOT_FOUND', 'Калькулятор Trade-in не знайдено.');

function serialize(row, connection) {
  return {
    id: row.id,
    publicId: row.public_id,
    name: row.name,
    revision: row.revision,
    accessoryCategoryIds: row.accessory_category_ids ?? null,
    headerLinkUrl: row.header_link_url ?? null,
    published: Boolean(row.connection_generation),
    active: Boolean(connection && row.connection_generation === connection.generation)
  };
}

export async function listCalculatorWidgets(userId) {
  const [{ rows }, connection] = await Promise.all([
    pool.query('SELECT * FROM trade_in_calculators WHERE user_id = $1 ORDER BY updated_at DESC, id', [userId]),
    calculatorConnection(pool)
  ]);
  const savedCategoryIds = rows.flatMap((row) => row.accessory_category_ids ?? []);
  const accessoryCategories = connection
    ? await calculatorAccessoryCategoryOptions(pool, connection, await calculatorCategories(pool, connection), savedCategoryIds) : [];
  return { items: rows.map((row) => serialize(row, connection)), storeDomain: connection?.store_domain || null, accessoryCategories };
}

export async function ownedCalculatorWidget(userId, id) {
  const { rows } = await pool.query('SELECT * FROM trade_in_calculators WHERE id = $1 AND user_id = $2', [id, userId]);
  if (!rows[0]) throw notFound();
  return rows[0];
}

export async function createCalculatorWidget(userId, name) {
  const { rows } = await pool.query('INSERT INTO trade_in_calculators (user_id, name) VALUES ($1, $2) RETURNING *', [userId, name]);
  return serialize(rows[0], null);
}

export async function updateCalculatorWidget(userId, id, input) {
  const [widget, connection] = await Promise.all([ownedCalculatorWidget(userId, id), calculatorConnection(pool)]);
  if (input.published === true && !connection) {
    throw new AppError(409, 'TRADE_IN_CATALOG_UNAVAILABLE', 'Підключіть каталог Horoshop перед публікацією.');
  }
  const generation = input.published === undefined ? widget.connection_generation
    : input.published ? connection.generation : null;
  const intake = input.intake ? { ...widget.intake_settings, ...input.intake } : widget.intake_settings;
  if (input.intake) await assertIntakePhotos(pool, input.intake, widget.intake_settings, userId);
  const accessoryCategoryIds = input.accessoryCategoryIds === undefined ? widget.accessory_category_ids : input.accessoryCategoryIds;
  const headerLinkUrl = input.headerLinkUrl === undefined ? widget.header_link_url : input.headerLinkUrl;
  const headerLinkChanged = headerLinkUrl !== widget.header_link_url;
  if (input.accessoryCategoryIds?.length) {
    if (!connection) throw new AppError(409, 'TRADE_IN_CATALOG_UNAVAILABLE', 'Підключіть каталог Хорошопа, щоб вибрати категорії.');
    const categories = await calculatorCategories(pool, connection);
    const availableIds = new Set([...categories.values()].map((category) => category.id));
    if (input.accessoryCategoryIds.some((id) => !availableIds.has(id))) {
      throw new AppError(422, 'TRADE_IN_UNKNOWN_CATEGORY', 'Одна з категорій більше недоступна. Оновіть список калькуляторів.');
    }
  }
  const { rows } = await pool.query(`
    UPDATE trade_in_calculators
    SET name = $1, connection_generation = $2, intake_settings = $6::jsonb, accessory_category_ids = $7::jsonb,
        header_link_url = $8,
        header_link_configured_at = CASE WHEN $9 THEN NOW() ELSE header_link_configured_at END,
        revision = revision + 1, updated_at = NOW()
    WHERE id = $3 AND user_id = $4 AND revision = $5
    RETURNING *`, [input.name ?? widget.name, generation, id, userId, input.revision,
    intake ? JSON.stringify(intake) : null, accessoryCategoryIds ? JSON.stringify(accessoryCategoryIds) : null,
    headerLinkUrl, headerLinkChanged]);
  if (!rows[0]) throw new AppError(409, 'TRADE_IN_CALCULATOR_CHANGED', 'Калькулятор вже змінено. Оновіть список.');
  return serialize(rows[0], connection);
}

export async function publishedCalculatorWidget(publicId) {
  const { rows } = await pool.query(`
    SELECT widget.*, connection.store_domain
    FROM trade_in_calculators AS widget
    JOIN search_horoshop_connections AS connection ON connection.generation = widget.connection_generation
    WHERE widget.public_id = $1 AND connection.singleton = TRUE AND connection.status IN ('connected', 'syncing')`, [publicId]);
  if (!rows[0]) throw notFound();
  return rows[0];
}

export async function tradeInStorefrontConfig() {
  const { rows } = await pool.query(`
    SELECT widget.public_id, widget.header_link_url, connection.store_domain
    FROM trade_in_calculators AS widget
    JOIN search_horoshop_connections AS connection ON connection.generation = widget.connection_generation
    WHERE connection.singleton = TRUE AND connection.status IN ('connected', 'syncing')
    ORDER BY widget.header_link_configured_at DESC NULLS LAST, widget.id`);
  if (!rows.length) return null;
  const storeOrigins = calculatorFrameOrigins(rows[0].store_domain);
  const placements = [];
  for (const widget of rows) {
    if (!widget.header_link_url) continue;
    const url = URL.parse(widget.header_link_url, storeOrigins[0]);
    if (url && storeOrigins.includes(url.origin)) {
      placements.push({ publicId: widget.public_id, pathname: url.pathname });
    }
  }
  return {
    storeOrigins,
    headerLinkUrl: rows.find((widget) => widget.header_link_url)?.header_link_url ?? null,
    publicIds: rows.map((widget) => widget.public_id),
    placements
  };
}

export function calculatorFrameOrigins(storeDomain) {
  const origin = `https://${storeDomain}`;
  return mobileTrendFrameOrigins.includes(origin) ? mobileTrendFrameOrigins : [origin];
}
