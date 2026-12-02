import { setTimeout as delay } from 'node:timers/promises';
import { pool as defaultPool } from '../../../db/pool.js';
import { AppError } from '../../../lib/app-error.js';
import { defaultDescriptionBlockSettings, descriptionBlockSettingsInput, planDescriptionBlock } from './description-block.domain.js';
import { equivalentDescriptionHtml } from './description-html.js';
import { horoshopCatalogExportPageSize } from './horoshop.client.js';

const batchSize = 100;
const ukrainianKeys = ['ua', 'uk'];
const unavailableDescription = 'Хорошоп не повернув однозначний український опис батьківського товару.';
const exportFailedMessage = 'Не вдалося прочитати описи вибраних товарів із Хорошопа.';
const verificationFailedMessage = 'Хорошоп не підтвердив збереження блоку й решти опису.';
const translationsChangedMessage = 'Хорошоп повернув змінений опис іншою мовою після оновлення.';
const readbackDelays = [0, 500, 1_000];

function readDescription(value) {
  // Legacy exports can return a single description. Imports always use the localized form.
  if (typeof value === 'string') return { html: value, otherLanguages: null };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;

  const ukrainian = ukrainianKeys.filter((key) => Object.hasOwn(value, key)).map((key) => value[key]);
  if (!ukrainian.length || ukrainian.some((html) => !equivalentDescriptionHtml(ukrainian[0], html))) {
    return null;
  }
  const otherLanguages = Object.entries(value).filter(([key]) => !ukrainianKeys.includes(key));
  if (otherLanguages.some(([, html]) => html !== null && typeof html !== 'string')) return null;
  return { html: ukrainian[0], otherLanguages: new Map(otherLanguages) };
}

function verificationIssue(expectedHtml, before, after) {
  if (!after) return 'Хорошоп не повернув український опис для перевірки після запису.';
  if (!equivalentDescriptionHtml(expectedHtml, after.html)) return verificationFailedMessage;
  if (before.otherLanguages === null) return null;
  const observed = after.otherLanguages ?? new Map();
  const languages = new Set([...before.otherLanguages.keys(), ...observed.keys()]);
  for (const language of languages) {
    if (!equivalentDescriptionHtml(before.otherLanguages.get(language) ?? '', observed.get(language) ?? '')) {
      return translationsChangedMessage;
    }
  }
  return null;
}

async function exportDescriptions(client, token, articles) {
  const wanted = new Set(articles);
  const descriptions = new Map();
  let offset = 0;
  for (let page = 0; page < 250; page += 1) {
    const { products, nextOffset } = await client.exportCatalog(token, offset, horoshopCatalogExportPageSize, articles,
      { includedParams: ['description'] });
    for (const product of products) {
      const article = String(product?.article ?? '').trim();
      const parent = String(product?.parent_article ?? '').trim() || article;
      if (!wanted.has(article)) {
        if (wanted.has(parent)) continue;
        throw new AppError(502, 'HOROSHOP_DESCRIPTION_BLOCK_EXPORT', exportFailedMessage);
      }
      const description = article === parent && !descriptions.has(article) ? readDescription(product.description) : null;
      descriptions.set(article, description);
    }
    if (nextOffset === null) return descriptions;
    if (!Number.isInteger(nextOffset) || nextOffset <= offset) break;
    offset = nextOffset;
  }
  throw new AppError(502, 'HOROSHOP_DESCRIPTION_BLOCK_EXPORT', exportFailedMessage);
}

export class HoroshopDescriptionBlockService {
  constructor({ pool = defaultPool } = {}) {
    this.pool = pool;
  }

  async settings(connection) {
    const result = await this.pool.query(`
      SELECT settings FROM search_horoshop_description_block_settings
      WHERE connection_id = $1 AND generation = $2`, [connection.id, connection.generation]);
    return result.rows.length ? descriptionBlockSettingsInput.parse(result.rows[0].settings) : { ...defaultDescriptionBlockSettings };
  }

  async saveSettings(connection, config) {
    const settings = descriptionBlockSettingsInput.parse(config);
    const result = await this.pool.query(`
      INSERT INTO search_horoshop_description_block_settings (connection_id, generation, settings)
      SELECT id, generation, $3::jsonb FROM search_horoshop_connections WHERE id = $1 AND generation = $2
      ON CONFLICT (connection_id, generation) DO UPDATE SET settings = EXCLUDED.settings, updated_at = NOW()
      RETURNING settings`, [connection.id, connection.generation, JSON.stringify(settings)]);
    if (!result.rows.length) {
      throw new AppError(409, 'HOROSHOP_DESCRIPTION_BLOCK_CONNECTION_CHANGED', 'Підключення до Хорошопа змінилося.');
    }
    return result.rows[0].settings;
  }

  async syncGroups(client, token, items, settings, include) {
    const itemsByArticle = new Map(items.map((item) => [item.article, item]));
    const articles = [...itemsByArticle.keys()];
    const results = new Map();

    for (let start = 0; start < articles.length; start += batchSize) {
      const batch = articles.slice(start, start + batchSize);
      let descriptions;
      try {
        descriptions = await exportDescriptions(client, token, batch);
      } catch {
        for (const article of batch) results.set(article, { status: 'failed', message: exportFailedMessage });
        continue;
      }

      const changes = [];
      for (const article of batch) {
        const before = descriptions.get(article);
        if (!before) {
          results.set(article, { status: 'failed', message: unavailableDescription });
          continue;
        }
        try {
          const shouldInclude = typeof include === 'function' ? include(itemsByArticle.get(article)) : include;
          const plan = planDescriptionBlock(before.html, settings, shouldInclude);
          if (plan.changed && !equivalentDescriptionHtml(plan.html, before.html)) changes.push({ article, before, html: plan.html });
          else results.set(article, { status: 'unchanged', message: 'Опис уже відповідає налаштуванню.' });
        } catch {
          results.set(article, { status: 'failed', message: 'Не вдалося безпечно підготувати блок в описі.' });
        }
      }
      if (!changes.length) continue;

      try {
        await client.importCatalog(token, changes.map(({ article, html }) => ({
          article, description: { ua: html }
        })), { maxAttempts: 1 });
      } catch {
        // A failed transport may already have committed the import. Confirm with a fresh export.
      }

      let pending = changes;
      for (const milliseconds of readbackDelays) {
        if (!pending.length) break;
        if (milliseconds) await delay(milliseconds);
        let verified;
        try {
          verified = await exportDescriptions(client, token, pending.map(({ article }) => article));
        } catch {
          for (const { article } of pending) results.set(article, { status: 'failed', message: exportFailedMessage });
          continue;
        }
        pending = pending.filter(({ article, before, html }) => {
          const message = verificationIssue(html, before, verified.get(article));
          results.set(article, message ? { status: 'failed', message }
            : { status: 'updated', message: 'Український опис оновлено й перевірено.' });
          return message !== null;
        });
      }
    }
    return results;
  }
}

export const horoshopDescriptionBlockService = new HoroshopDescriptionBlockService();
