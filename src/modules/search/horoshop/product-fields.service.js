import { createHash } from 'node:crypto';
import { AppError } from '../../../lib/app-error.js';
import { maximumCatalogSelection, normalizeCatalogSearch } from './catalog-selection.domain.js';
import { horoshopDescriptionBlockService } from './description-block.service.js';
import { horoshopCatalogService } from './catalog.service.js';
import { decryptHoroshopCredentials } from './credential-cipher.js';
import { HoroshopClient, horoshopCatalogExportPageSize } from './horoshop.client.js';
import { HoroshopProductFieldsCatalogRepository } from './product-fields-catalog.repository.js';
import { HoroshopProductFieldsOperationsRepository } from './product-fields-operations.repository.js';

function conditionValue(value, depth = 0) {
  if (value === null) return null;
  if (typeof value === 'string') return value.trim() || null;
  if (!value || typeof value !== 'object' || depth >= 4) return undefined;
  if (Array.isArray(value)) return value.length === 1 ? conditionValue(value[0], depth + 1) : undefined;
  for (const key of ['uk', 'ua', 'ru', 'en', 'value', 'label', 'title', 'name']) {
    const label = conditionValue(value[key], depth + 1);
    if (typeof label === 'string') return label;
  }
  return undefined;
}

function exportedCondition(record) {
  const condition = conditionValue(record.condition);
  const label = conditionValue(record.condition_label);
  if (typeof label === 'string' && typeof condition === 'string' && label !== condition) return undefined;
  if (typeof label === 'string') return label;
  if (condition !== undefined) return condition;
  return record.condition === undefined && label === null ? null : undefined;
}

function articleOf(record) {
  return String(record?.article ?? record?.sku ?? '').trim();
}

function collectRemoteGroups(products, groups, owners, parents, watchedArticles) {
  for (const raw of products) {
    const article = articleOf(raw);
    const parent = String(raw?.parent_article ?? article).trim() || article;
    if (!parent) continue;
    const variants = Array.isArray(raw.modifications) ? raw.modifications : Array.isArray(raw.variants) ? raw.variants : [];
    const offers = variants.length ? variants : [raw];
    if (!parents.has(parent) && !offers.some((offer) => watchedArticles.has(articleOf(offer)))) continue;

    let group = groups.get(parent);
    if (!group) {
      group = { invalid: false, offers: new Map(), parentConditions: new Set() };
      groups.set(parent, group);
    }
    if (article === parent || variants.length) {
      const condition = exportedCondition(raw);
      if (condition !== undefined) group.parentConditions.add(condition);
    }
    for (const offer of offers) {
      const sku = articleOf(offer);
      if (!sku || group.offers.has(sku)) {
        group.invalid = true;
        continue;
      }
      const owner = owners.get(sku);
      if (owner && owner !== group) {
        owner.invalid = true;
        group.invalid = true;
      }
      owners.set(sku, group);
      group.offers.set(sku, exportedCondition(offer));
    }
  }
}

function sameMembership(group, articles) {
  if (!group || group.invalid || group.offers.length !== articles.length) return false;
  const expected = new Set(articles);
  return group.offers.every((offer) => expected.has(offer.article));
}

function sameConditions(left, right) {
  const byArticle = new Map(right.map((offer) => [offer.article, offer.condition]));
  return left.every((offer) => byArticle.has(offer.article) && byArticle.get(offer.article) === offer.condition);
}

function localSnapshot(products, condition) {
  const parents = new Set();
  const usedArticles = new Set();
  return products.map((product) => {
    const offers = product.modifications.length ? product.modifications : [product];
    const before = offers.map((offer) => ({ article: offer.sku, condition: offer.condition ?? null }));
    const articles = before.map((offer) => offer.article).sort();
    if (!product.sku || parents.has(product.sku) || new Set(articles).size !== articles.length
      || articles.some((article) => !article || usedArticles.has(article))) {
      throw new AppError(409, 'HOROSHOP_PRODUCT_FIELDS_ARTICLES', `Артикули товару «${product.title}» відсутні або перетинаються. Оновіть каталог.`);
    }
    parents.add(product.sku);
    for (const article of articles) usedArticles.add(article);
    return {
      productId: product.id,
      article: product.sku,
      title: product.title,
      articles,
      before,
      target: condition === null ? before : before.map((offer) => ({ article: offer.article, condition }))
    };
  });
}

export class HoroshopProductFieldsService {
  constructor(options = {}) {
    this.repository = options.repository || new HoroshopProductFieldsOperationsRepository();
    this.catalogRepository = options.catalogRepository || new HoroshopProductFieldsCatalogRepository();
    this.catalogService = options.catalogService || horoshopCatalogService;
    this.descriptionBlock = options.descriptionBlock || horoshopDescriptionBlockService;
    this.clientFactory = options.clientFactory || ((domain) => new HoroshopClient(domain));
    this.running = false;
  }

  async preview(productIds, condition, actorId) {
    return this.createPreview(productIds, condition, actorId, 'condition');
  }

  async descriptionBlockSettings() {
    return this.descriptionBlock.settings(await this.catalogRepository.connection({ readOnly: true }));
  }

  async saveDescriptionBlockSettings(settings) {
    const connection = await this.catalogRepository.connection();
    const options = await this.catalogRepository.conditionOptions(connection);
    if (settings.enabled && !options.includes(settings.usedCondition)) {
      throw new AppError(422, 'HOROSHOP_DESCRIPTION_BLOCK_CONDITION', 'Оберіть доступний стан для вживаних товарів.');
    }
    await this.assertConnection(connection);
    return this.descriptionBlock.saveSettings(connection, settings);
  }

  async previewDescriptionBlock(productIds, actorId) {
    return this.createPreview(productIds, null, actorId, 'description_block');
  }

  async createPreview(productIds, condition, actorId, mode) {
    const ids = [...new Set(productIds)];
    if (!ids.length || ids.length > maximumCatalogSelection) {
      throw new AppError(422, 'HOROSHOP_PRODUCT_FIELDS_SELECTION', `Виберіть від 1 до ${maximumCatalogSelection} товарів.`);
    }
    const connection = await this.catalogRepository.connection();
    const [options, products, settings] = await Promise.all([
      condition === null ? [] : this.catalogRepository.conditionOptions(connection),
      this.catalogRepository.productsByIds(connection, ids),
      this.descriptionBlock.settings(connection)
    ]);
    if (condition !== null && !options.includes(condition)) {
      throw new AppError(422, 'HOROSHOP_PRODUCT_FIELDS_CONDITION', 'Оберіть доступний стан товару.');
    }
    if (mode === 'description_block' && !settings.enabled) {
      throw new AppError(409, 'HOROSHOP_DESCRIPTION_BLOCK_DISABLED', 'Увімкніть і збережіть налаштування блока в описі.');
    }
    const items = localSnapshot(products, condition);
    if (items.length !== ids.length) {
      throw new AppError(409, 'HOROSHOP_PRODUCT_FIELDS_SELECTION_STALE', 'Деякі товари зникли з каталогу. Оновіть вибірку.');
    }
    await this.assertConnection(connection);
    return this.repository.createDraft(connection, actorId, condition ?? settings.usedCondition, items, {
      mode, descriptionBlockSettings: settings.enabled ? settings : null
    });
  }

  async operation(id) {
    return this.repository.operation(id, await this.catalogRepository.connection({ readOnly: true }));
  }

  async history() {
    return this.repository.history(await this.catalogRepository.connection({ readOnly: true }));
  }

  async apply(id) {
    const connection = await this.catalogRepository.connection();
    await this.repository.queue(id, connection);
    const operation = await this.repository.operation(id, connection);
    void this.runNext().catch(logWorkerFailure);
    return operation;
  }

  async assertConnection(connection) {
    const current = await this.catalogRepository.connection();
    if (current.id !== connection.id || current.generation !== connection.generation) {
      throw new AppError(409, 'HOROSHOP_PRODUCT_FIELDS_CONNECTION_CHANGED', 'Підключення до Хорошопа змінилося.');
    }
  }

  async readRemote(client, token, items) {
    const parents = new Set(items.map((item) => item.article));
    const watchedArticles = new Set(items.flatMap((item) => item.articles));
    const groups = new Map();
    const owners = new Map();
    const offsets = new Set();
    const fingerprints = new Set();
    let offset = 0;
    for (let page = 0; page < 250; page += 1) {
      if (offsets.has(offset)) break;
      offsets.add(offset);
      const result = await client.exportCatalog(token, offset, horoshopCatalogExportPageSize, null, { includedParams: ['condition'] });
      const fingerprint = createHash('sha256').update(JSON.stringify(result.products)).digest('hex');
      if (result.products.length && fingerprints.has(fingerprint)) break;
      fingerprints.add(fingerprint);
      collectRemoteGroups(result.products, groups, owners, parents, watchedArticles);
      if (result.nextOffset === null) {
        return new Map([...groups].map(([parent, group]) => [parent, {
          invalid: group.invalid,
          parentCondition: group.parentConditions.size === 1 ? group.parentConditions.values().next().value : undefined,
          offers: [...group.offers].map(([article, condition]) => ({ article, condition }))
        }]));
      }
      offset = result.nextOffset;
    }
    throw new AppError(502, 'HOROSHOP_PRODUCT_FIELDS_EXPORT', 'Хорошоп не повернув повний каталог товарів.');
  }

  async processOperation(id, connection) {
    const operation = await this.repository.operation(id, connection);
    const items = operation.items.filter((item) => item.status === 'pending' || item.status === 'writing');
    if (!items.length) {
      await this.finishVerified(id, connection);
      return;
    }
    try {
      const credentials = decryptHoroshopCredentials(connection.encryptedCredentials);
      const client = this.clientFactory(connection.storeDomain);
      const token = await client.authenticate(credentials.login, credentials.password);
      const remote = await this.readRemote(client, token, items);
      const ready = [];
      const verified = [];
      let conflict = false;
      let unavailable = false;
      for (const item of items) {
        const current = remote.get(item.article);
        if (!sameMembership(current, item.articles)) {
          conflict = true;
          await this.repository.setItem(item.id, 'conflict', 'Товар або склад його модифікацій змінився. Створіть новий перегляд.');
        } else if (current.offers.some((offer) => offer.condition === undefined)) {
          unavailable = true;
          await this.repository.setItem(item.id, 'failed', 'Хорошоп не повернув поточний стан для всіх артикулів товару.');
        } else if (item.status === 'writing' && sameConditions(current.offers, item.target)) {
          verified.push({ item, current, status: 'succeeded', message: 'Результат підтверджено після повторної перевірки.' });
        } else if (!sameConditions(current.offers, item.before)) {
          conflict = true;
          await this.repository.setItem(item.id, 'conflict', 'Стан товару відрізняється від перегляду. Перевірте модифікації та створіть новий перегляд.', current.offers);
        } else if (sameConditions(current.offers, item.target)) {
          verified.push({ item, current, status: 'unchanged', message: 'Потрібний стан уже встановлено.' });
        } else {
          ready.push(item);
        }
      }
      if (conflict || unavailable) {
        for (const item of ready) {
          await this.repository.setItem(item.id, 'cancelled', 'Запис не розпочато: не всі товари пройшли перевірку.');
        }
        await this.completeItems(connection, operation, verified, null);
        const latest = await this.repository.operation(id, connection);
        const status = latest.counts.succeeded ? 'partial' : unavailable ? 'failed' : 'conflict';
        const message = unavailable ? 'Хорошоп не надав поточний стан усіх товарів. Нові зміни не записано.' : 'Дані товарів змінилися після перегляду.';
        await this.repository.finish(id, status, message);
        return;
      }
      if (ready.length) verified.push(...await this.writeAndVerify(client, token, connection, ready));
      await this.completeItems(connection, operation, verified, { client, token });
      await this.finishVerified(id, connection);
    } catch {
      const message = 'Не вдалося підтвердити результат через API Хорошоп. Перевірте стан товарів перед новою спробою.';
      await this.repository.failOutstanding(id, message);
      const latest = await this.repository.operation(id, connection);
      await this.repository.finish(id, latest.counts.succeeded ? 'partial' : 'failed', message);
    }
  }

  async writeAndVerify(client, token, connection, items) {
    const payload = [];
    for (const item of items) {
      await this.repository.setItem(item.id, 'writing');
      const before = new Map(item.before.map((offer) => [offer.article, offer.condition]));
      for (const offer of item.target) {
        if (before.get(offer.article) !== offer.condition) payload.push(offer);
      }
    }
    for (let offset = 0; offset < payload.length; offset += 100) {
      await this.assertConnection(connection);
      try {
        await client.importCatalog(token, payload.slice(offset, offset + 100), { maxAttempts: 1 });
      } catch {
        // A transport failure can follow a successful write. The read-back determines the result.
      }
    }
    const verified = await this.readRemote(client, token, items);
    const confirmed = [];
    for (const item of items) {
      const current = verified.get(item.article);
      if (sameMembership(current, item.articles) && sameConditions(current.offers, item.target)) {
        confirmed.push({ item, current, status: 'succeeded', message: '' });
      } else {
        const observed = current?.offers.filter((offer) => offer.condition !== undefined);
        await this.repository.setItem(item.id, 'failed', 'Хорошоп не підтвердив потрібний стан усіх модифікацій.', observed);
      }
    }
    return confirmed;
  }

  async completeItems(connection, operation, verified, remote) {
    if (!verified.length) return;
    const settings = operation.descriptionBlockSettings;
    let results;
    if (settings && remote) {
      const entries = new Map(verified.map((entry) => [entry.item.article, entry]));
      const usedCondition = normalizeCatalogSearch(settings.usedCondition);
      await this.assertConnection(connection);
      results = await this.descriptionBlock.syncGroups(remote.client, remote.token,
        verified.map(({ item }) => item), settings, (item) =>
          entries.get(item.article).current.offers.every((offer) => normalizeCatalogSearch(offer.condition) === usedCondition));
    }
    for (const { item, current, status, message } of verified) {
      const result = settings && (results?.get(item.article) || {
        status: remote ? 'failed' : 'skipped',
        message: remote ? 'Хорошоп не підтвердив блок у цьому описі.' : 'Блок не оновлено через конфлікт у вибірці.'
      });
      if (result) await this.repository.recordDescriptionBlock(item.id, result);
      if (operation.mode === 'description_block') {
        const itemStatus = { updated: 'succeeded', unchanged: 'unchanged', failed: 'failed', skipped: 'cancelled' }[result.status];
        await this.repository.setItem(item.id, itemStatus, '', current.offers);
      } else {
        await this.repository.confirmItem(connection, item, current, status, message);
      }
    }
  }

  async finishVerified(id, connection) {
    const { counts, items, mode } = await this.repository.operation(id, connection);
    let status = 'completed';
    let message = '';
    if (counts.failed || counts.conflict || counts.cancelled) {
      status = counts.succeeded ? 'partial' : counts.failed ? 'failed' : 'conflict';
    }
    if (mode === 'condition' && items.some((item) => item.descriptionBlockStatus === 'failed')) {
      status = 'partial';
      message = 'Для частини товарів Хорошоп не підтвердив блок в описі. Деталі є в результатах.';
    }
    await this.repository.finish(id, status, message);
  }

  async runNext() {
    if (this.running) return;
    this.running = true;
    try {
      const connection = await this.catalogRepository.connection();
      if (!await this.repository.nextId(connection)) return;
      await this.catalogService.runExclusiveExternalWrite(() => this.repository.withWriteLock(async (db) => {
        const active = await this.catalogRepository.connection();
        const id = await this.repository.nextId(active, db);
        if (!id) return;
        await this.repository.start(id, db);
        await this.processOperation(id, active);
      }));
    } catch (error) {
      if (!['HOROSHOP_CATALOG_BUSY', 'HOROSHOP_CONNECTION_NOT_READY', 'HOROSHOP_NOT_CONNECTED'].includes(error?.code)) throw error;
    } finally {
      this.running = false;
    }
  }
}

function logWorkerFailure() {
  console.error(JSON.stringify({ event: 'horoshop_product_fields_worker_failed', message: 'Worker will retry queued operations.' }));
}

export const horoshopProductFieldsService = new HoroshopProductFieldsService();

export function startHoroshopProductFieldsWorker(service = horoshopProductFieldsService) {
  let current = null;
  const tick = () => {
    if (current) return;
    current = service.runNext().catch(logWorkerFailure).finally(() => { current = null; });
  };
  const timer = setInterval(tick, 2_000);
  timer.unref();
  tick();
  return async () => { clearInterval(timer); await current; };
}
