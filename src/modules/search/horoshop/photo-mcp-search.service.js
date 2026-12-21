import { randomUUID } from 'node:crypto';
import { AppError } from '../../../lib/app-error.js';
import { targetKey } from './photo.service.js';
import { checkReferencePriority, decodeIllustration, imageHash, prepareImage, referencePriority, referenceUrl } from './photo-mcp-images.js';

const claimDurationMs = 10 * 60 * 1_000;
const maximumSourceAttempts = 3;
const processedStatuses = new Set(['queued', 'parsing', 'ready_for_review', 'transferred', 'partially_transferred']);

const keyOf = (target) => targetKey(target.productId, target.modificationId);
const roleOf = (worker) => worker === 9 ? 'manufacturer' : worker === 10 ? 'illustrator' : 'marketplace';
const stageOf = (task) => task.stage || 'marketplace';
const isStoreTask = (task) => ['marketplace', 'recheck'].includes(stageOf(task));
const maxReferences = 2;

function requestRecheck(task, worker) {
  task.stage = 'recheck';
  task.firstStoreWorker = worker;
  task.status = 'pending';
  task.claim = null;
}

// A worker keeps its number for the entire session. Its current claim determines
// which tool may submit the result, including when it helps the reference queue.
function nextTarget(targets, state, worker) {
  const pending = targets.filter((target) => state.tasks[keyOf(target)].status === 'pending');
  const find = (role) => pending.find((target) => stageOf(state.tasks[keyOf(target)]) === role);
  if (worker >= 9) return find(roleOf(worker));
  const store = find('marketplace');
  if (store || !state.illustrations) return store;
  const review = pending.find((target) => {
    const task = state.tasks[keyOf(target)];
    return stageOf(task) === 'recheck' && task.firstStoreWorker !== worker;
  });
  if (review) return review;
  // Keep one item for the dedicated researcher when it is free.
  const references = pending.filter((target) => stageOf(state.tasks[keyOf(target)]) === 'manufacturer');
  const researcherBusy = Object.values(state.tasks).some((task) => task.claim?.worker === 9);
  return references.length > 1 || researcherBusy ? references[0] : undefined;
}

function nextReference(task) {
  task.stage = 'manufacturer';
  task.status = (task.attemptedReferences?.length || 0) < maxReferences ? 'pending' : 'not_found';
  task.reference = null;
}

function emptyTask(target, normalizeSource) {
  const found = processedStatuses.has(target.status);
  const previousSource = normalizeSource(target.sourceUrl);
  return {
    status: found ? 'found' : 'pending',
    ...(target.sourceKind === 'generated' && found ? { stage: 'illustrator', illustrationId: target.illustrationId } : {}),
    ...(target.referenceUrl ? { attemptedReferences: [target.referenceUrl] } : {}),
    sourceUrl: found ? target.sourceUrl : '',
    attemptedSources: target.status === 'needs_attention' && previousSource ? [previousSource] : [],
    attempts: 0,
    reason: '',
    claim: null,
    receipt: null
  };
}

function releaseTask(task) {
  task.status = 'pending';
  task.claim = null;
}

function reconcile(state, targets, normalizeSource, now) {
  // Membership is always derived from the current Workspace selection.
  const current = new Set(targets.map(keyOf));
  for (const key of Object.keys(state.tasks)) {
    if (!current.has(key)) delete state.tasks[key];
  }
  for (const target of targets) {
    const key = keyOf(target);
    const task = state.tasks[key] ??= emptyTask(target, normalizeSource);
    if (task.claim && task.claim.expiresAt <= now) releaseTask(task);
    const sourceUrl = normalizeSource(target.sourceUrl);
    // Resume untouched, single-miss tasks from older sessions. Preserve any
    // active leases, manual requests, completed research and illustration retries.
    if (state.illustrations && task.stage === 'manufacturer' && task.status === 'pending'
      && !task.firstStoreWorker && !task.attemptedReferences?.length && !target.manufacturerRequested
      && task.receipt?.worker <= 8 && task.receipt.sourceUrl === null && task.receipt.nextStage === 'manufacturer') {
      requestRecheck(task, task.receipt.worker);
      task.receipt.nextStage = 'recheck';
      task.receipt.recheckExcludedWorker = task.firstStoreWorker;
    }
    if (state.illustrations && (target.manufacturerRequested || (target.sourceKind === 'generated' && target.status === 'needs_attention'))
      && isStoreTask(task)
      && !task.claim && task.status !== 'not_found') {
      nextReference(task);
      task.reason = target.reason;
    }
    if (!isStoreTask(task) && processedStatuses.has(target.status)) {
      task.status = 'found';
      task.claim = null;
      task.sourceUrl = target.sourceUrl;
      task.illustrationId = target.illustrationId;
    }
    if (state.illustrations && task.status === 'found' && target.status === 'needs_attention' && target.sourceKind === 'generated'
      && target.illustrationId === task.illustrationId) {
      nextReference(task);
      task.reason = target.reason;
    }
    if (task.status === 'pending' && processedStatuses.has(target.status)
      && (!sourceUrl || !task.attemptedSources.includes(sourceUrl))) {
      if (stageOf(task) === 'recheck') task.stage = 'marketplace';
      task.status = 'found';
      task.sourceUrl = sourceUrl || target.sourceUrl;
    }
    if (stageOf(task) === 'marketplace' && task.status === 'found' && target.status === 'needs_attention' && sourceUrl
      && sourceUrl === normalizeSource(task.sourceUrl)) {
      if (!task.attemptedSources.includes(sourceUrl)) task.attemptedSources.push(sourceUrl);
      task.status = task.attempts < maximumSourceAttempts ? 'pending' : 'not_found';
      if (state.illustrations && task.attempts === maximumSourceAttempts - 1 && task.receipt?.worker) {
        requestRecheck(task, task.receipt.worker);
      }
      if (task.status === 'not_found' && state.illustrations) nextReference(task);
      task.reason = target.reason;
    }
  }
}

function describeSearch(row, state, targets) {
  if (row.finished_at && state.completed) return state.completed;
  const tasks = Object.values(state.tasks);
  const workers = Array.from({ length: row.worker_limit }, (_, index) => {
    const id = index + 1;
    const current = targets.find((target) => state.tasks[keyOf(target)]?.claim?.worker === id);
    const worker = state.workers[id];
    return {
      id, role: current ? stageOf(state.tasks[keyOf(current)]) : roleOf(id),
      status: current ? 'searching' : worker ? 'idle' : 'waiting',
      currentTarget: current ? { title: current.title, sku: current.sku } : null,
      checked: worker?.checked ?? 0,
      found: worker?.found ?? 0,
      activity: worker?.activity ?? null
    };
  });
  const pendingCount = tasks.filter((task) => task.status === 'pending').length;
  const searchingCount = tasks.filter((task) => task.claim).length;
  const stageCount = (stage) => tasks.filter((task) => stageOf(task) === stage
    && (task.status === 'pending' || task.claim)).length;
  const foundCount = tasks.filter((task) => task.status === 'found').length;
  const notFoundCount = tasks.filter((task) => task.status === 'not_found').length;
  const waitingParserCount = targets.filter((target) =>
    state.tasks[keyOf(target)]?.status === 'found' && ['queued', 'parsing'].includes(target.status)).length;
  const readyCount = targets.filter((target) => target.status === 'ready_for_review').length;
  const receivedCount = targets.filter((target) => target.transferredCount > 0).length;
  const preparedCount = targets.filter((target) =>
    target.status === 'ready_for_review' || target.transferredCount > 0).length;
  const attentionCount = targets.filter((target) =>
    state.tasks[keyOf(target)]?.status === 'not_found' || (target.status === 'needs_attention'
      && stageOf(state.tasks[keyOf(target)]) === 'marketplace')
    || target.status === 'partially_transferred' || target.previewErrorCount > 0).length;
  const status = row.finished_at ? 'completed' : state.pausedAt ? 'paused'
    : pendingCount || searchingCount ? 'searching'
      : waitingParserCount ? 'waiting_for_parser' : 'ready_to_finish';
  return {
    id: row.search_id, status, startedAt: row.started_at, finishedAt: row.finished_at, pausedAt: state.pausedAt ?? null,
    workerLimit: row.worker_limit, activeWorkers: workers.filter((worker) => worker.status === 'searching').length,
    total: tasks.length, pendingCount, searchingCount, foundCount, notFoundCount,
    recheckCount: stageCount('recheck'), manufacturerCount: stageCount('manufacturer'), illustratorCount: stageCount('illustrator'),
    waitingParserCount, readyCount, receivedCount, preparedCount, attentionCount, workers
  };
}

export class HoroshopPhotoMcpSearchService {
  constructor({ database, loadSelection, submitSources, normalizeSource, downloadReference, saveGenerated, now = Date.now }) {
    this.db = database;
    this.loadSelection = loadSelection;
    this.submitSources = submitSources;
    this.normalizeSource = normalizeSource;
    this.downloadReference = downloadReference;
    this.saveGenerated = saveGenerated;
    this.now = now;
    this.edits = new Map();
  }

  async decorate(selection) {
    const { rows: [row] } = await this.db.query(
      'SELECT * FROM search_horoshop_photo_mcp_searches WHERE selection_id = $1', [selection.id]
    );
    if (!row) return { ...selection, search: null };
    const state = structuredClone(row.state);
    if (!row.finished_at) reconcile(state, selection.targets, this.normalizeSource, this.now());
    const targets = selection.targets.map((target) => {
      const task = state.tasks[keyOf(target)];
      return {
        ...target,
        searchStatus: task?.status ?? null,
        searchStage: task ? stageOf(task) : null,
        recheckExcludedWorker: task?.stage === 'recheck' ? task.firstStoreWorker : null,
        searchWorker: task?.claim?.worker ?? null,
        searchReason: task?.reason ?? '',
        searchAttempts: task?.attempts ?? 0
      };
    });
    return { ...selection, targets, search: describeSearch(row, state, targets) };
  }

  async edit(selection, searchId, action, { startLimit = null } = {}) {
    // Serialize callers in this process as well as locking the PostgreSQL row.
    // Waiting workers do not occupy database connections.
    const previous = this.edits.get(selection.id) ?? Promise.resolve();
    const operation = previous.catch(() => {}).then(() =>
      this.editLocked(selection, searchId, action, startLimit));
    this.edits.set(selection.id, operation);
    try {
      return await operation;
    } finally {
      if (this.edits.get(selection.id) === operation) this.edits.delete(selection.id);
    }
  }

  async editLocked(selection, searchId, action, startLimit) {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      if (startLimit) {
        await client.query(`
          INSERT INTO search_horoshop_photo_mcp_searches (selection_id, search_id, worker_limit, state)
          VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT (selection_id) DO NOTHING
        `, [selection.id, randomUUID(), startLimit, JSON.stringify({ tasks: {}, workers: {} })]);
      }
      const { rows: [row] } = await client.query(`
        SELECT * FROM search_horoshop_photo_mcp_searches WHERE selection_id = $1 FOR UPDATE
      `, [selection.id]);
      if (!row || (searchId && row.search_id !== searchId)) {
        throw new AppError(409, 'PHOTO_MCP_SEARCH_EXPIRED', 'Пошукова сесія змінилася. Прочитайте актуальний прогрес.');
      }
      if (startLimit && row.finished_at) {
        row.search_id = randomUUID();
        row.worker_limit = startLimit;
        row.started_at = new Date(this.now());
        row.finished_at = null;
        row.state = { tasks: {}, workers: {} };
      }
      if (startLimit) row.worker_limit = Math.max(row.worker_limit, startLimit);
      const state = structuredClone(row.state);
      if (startLimit === 10 && !state.illustrations) {
        state.illustrations = true;
        for (const task of Object.values(state.tasks)) {
          if (task.status !== 'not_found') continue;
          if (task.receipt?.worker && !task.receipt.sourceUrl) requestRecheck(task, task.receipt.worker);
          else nextReference(task);
        }
      }
      if (!row.finished_at) reconcile(state, selection.targets, this.normalizeSource, this.now());
      const result = await action(row, state, client);
      await client.query(`
        UPDATE search_horoshop_photo_mcp_searches
        SET search_id = $2, worker_limit = $3, state = $4::jsonb, started_at = $5, finished_at = $6
        WHERE selection_id = $1
      `, [selection.id, row.search_id, row.worker_limit, JSON.stringify(state), row.started_at, row.finished_at]);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async start(userId, selectionId, workerLimit) {
    if (!Number.isInteger(workerLimit) || workerLimit < 1 || workerLimit > 10 || workerLimit === 9) {
      throw new AppError(422, 'PHOTO_MCP_WORKER_LIMIT', 'Виберіть 1–8 для пошуку в магазинах або 10 для роботи з ілюстратором.');
    }
    const selection = await this.loadSelection(userId, selectionId);
    return this.edit(selection, null, (row, state) => {
      state.pausedAt = null;
      return describeSearch(row, state, selection.targets);
    }, {
      startLimit: workerLimit
    });
  }

  async pause(userId, selectionId, searchId) {
    const selection = await this.loadSelection(userId, selectionId);
    return this.edit(selection, searchId, (row, state) => {
      if (!row.finished_at && !state.pausedAt) {
        state.pausedAt = new Date(this.now()).toISOString();
        // A submission already being committed retains its lease. Other work
        // becomes claimable after resume, with a new reservation ID.
        for (const task of Object.values(state.tasks)) {
          if (task.claim && task.status !== 'submitting') releaseTask(task);
        }
      }
      return describeSearch(row, state, selection.targets);
    });
  }

  async report(userId, selectionId, searchId, worker, claimId, activity) {
    const selection = await this.loadSelection(userId, selectionId);
    return this.edit(selection, searchId, (row, state) => {
      if (row.finished_at || state.pausedAt) return { accepted: false, status: row.finished_at ? 'completed' : 'paused' };
      this.assertWorker(row, worker);
      const task = Object.values(state.tasks).find((item) => item.claim?.id === claimId && item.claim.worker === worker);
      if (!task) return { accepted: false, status: 'stale' };
      state.workers[worker] ??= { checked: 0, found: 0 };
      const now = this.now();
      task.claim.expiresAt = now + claimDurationMs;
      state.workers[worker].activity = { ...activity, updatedAt: new Date(now).toISOString() };
      return { accepted: true };
    });
  }

  assertWorker(row, worker) {
    if (row.finished_at || worker < 1 || worker > row.worker_limit) {
      throw new AppError(409, 'PHOTO_MCP_SEARCH_WORKER_INVALID', 'Пошукова сесія завершена або номер виконавця недійсний.');
    }
  }

  async claim(userId, selectionId, searchId, worker) {
    const selection = await this.loadSelection(userId, selectionId);
    return this.edit(selection, searchId, (row, state) => {
      if (row.finished_at) return { status: 'completed', target: null };
      this.assertWorker(row, worker);
      if (state.pausedAt) return { status: 'paused', target: null, search: describeSearch(row, state, selection.targets) };
      state.workers[worker] ??= { checked: 0, found: 0 };
      const existing = selection.targets.find((target) => state.tasks[keyOf(target)].claim?.worker === worker);
      const target = existing ?? nextTarget(selection.targets, state, worker);
      if (!target) return { status: 'idle', target: null, search: describeSearch(row, state, selection.targets) };
      const task = state.tasks[keyOf(target)];
      const role = stageOf(task);
      if (!task.claim) {
        task.status = 'searching';
        task.claim = { id: randomUUID(), worker, expiresAt: this.now() + claimDurationMs };
        state.workers[worker].activity = null;
      } else {
        task.claim.expiresAt = this.now() + claimDurationMs;
      }
      return {
        status: 'claimed', claimId: task.claim.id, expiresAt: new Date(task.claim.expiresAt),
        target, role, attemptedSources: task.attemptedSources,
        ...(role === 'recheck' ? { recheckExcludedWorker: task.firstStoreWorker } : {}),
        ...(role === 'manufacturer' ? { referencePriority, attemptedReferences: task.attemptedReferences || [] } : {}),
        ...(worker === 10 ? { reference: task.reference } : {})
      };
    });
  }

  async release(userId, selectionId, searchId, worker) {
    const selection = await this.loadSelection(userId, selectionId);
    return this.edit(selection, searchId, (row, state) => {
      if (row.finished_at) return describeSearch(row, state, selection.targets);
      this.assertWorker(row, worker);
      for (const task of Object.values(state.tasks)) {
        // An in-flight submission owns its reservation until it returns or expires.
        if (task.claim?.worker === worker && task.status !== 'submitting') releaseTask(task);
      }
      return describeSearch(row, state, selection.targets);
    });
  }

  async submit(userId, selectionId, searchId, worker, claimId, { sourceUrl, reason }) {
    if (worker > 8) throw new AppError(409, 'PHOTO_MCP_SEARCH_WORKER_INVALID', 'Скористайтеся інструментом своєї ролі.');
    const normalized = sourceUrl ? this.normalizeSource(sourceUrl) : null;
    if (sourceUrl && !normalized) {
      throw new AppError(422, 'PHOTO_MCP_INVALID_SOURCE', 'Вкажіть HTTPS-посилання на дозволений магазин.');
    }
    const selection = await this.loadSelection(userId, selectionId);
    const reserved = await this.edit(selection, searchId, (row, state) => {
      const completed = Object.values(state.tasks).find((task) => task.receipt?.claimId === claimId);
      if (completed) {
        if (completed.receipt.worker !== worker || completed.receipt.sourceUrl !== normalized) {
          throw new AppError(409, 'PHOTO_MCP_SEARCH_CLAIM_INVALID', 'Результат цього завдання вже збережено.');
        }
        return { receipt: completed.receipt };
      }
      this.assertWorker(row, worker);
      const target = selection.targets.find((item) => state.tasks[keyOf(item)].claim?.id === claimId);
      const task = target && state.tasks[keyOf(target)];
      if (!task || task.claim.worker !== worker || !isStoreTask(task)) {
        throw new AppError(409, 'PHOTO_MCP_SEARCH_CLAIM_INVALID', 'Ця позиція більше не закріплена за виконавцем.');
      }
      if (normalized && task.attemptedSources.includes(normalized)) {
        throw new AppError(422, 'PHOTO_MCP_SEARCH_SOURCE_REPEATED', 'Це джерело вже перевіряли. Знайдіть іншу сторінку.');
      }
      if (task.status === 'submitting' && task.claim.sourceUrl !== normalized) {
        throw new AppError(409, 'PHOTO_MCP_SEARCH_SUBMITTING', 'Попереднє посилання ще передається до парсера.');
      }
      if (!normalized && state.illustrations && stageOf(task) === 'marketplace' && !processedStatuses.has(target.status)) {
        // A single miss is internal to the search. Do not create a failed
        // desktop candidate or consume one of the three parser attempts.
        requestRecheck(task, worker);
        task.reason = reason;
        state.workers[worker].checked += 1;
        task.receipt = {
          claimId, worker, sourceUrl: null, accepted: true, nextStage: 'recheck',
          recheckExcludedWorker: worker, targetStatus: target.status
        };
        return { receipt: task.receipt };
      }
      task.status = 'submitting';
      task.claim.sourceUrl = normalized;
      task.claim.expiresAt = this.now() + claimDurationMs;
      return { target };
    });
    if (reserved.receipt) return reserved.receipt;

    // The existing parser queue has its own transactions. Keep the reservation
    // durable, then enqueue outside the search row lock so concurrent workers
    // and the desktop parser do not compete for nested database connections.
    const { productId, modificationId } = reserved.target;
    let result;
    try {
      result = await this.submitSources(userId, selectionId, [{ productId, modificationId, sourceUrl: normalized, reason }]);
    } catch (error) {
      await this.restoreClaim(userId, selectionId, searchId, worker, claimId);
      throw error;
    }
    const latest = await this.loadSelection(userId, selectionId);
    return this.edit(latest, searchId, (row, state) => {
      const key = keyOf(reserved.target);
      const task = state.tasks[key];
      if (task?.receipt?.claimId === claimId) return task.receipt;
      if (task?.claim?.id !== claimId || task.claim.worker !== worker) {
        throw new AppError(409, 'PHOTO_MCP_SEARCH_CLAIM_INVALID', 'Позицію видалено або завдання вже передано іншому виконавцю.');
      }
      const target = latest.targets.find((item) => keyOf(item) === key);
      const accepted = !normalized || result.updated.includes(key) || (
        target && this.normalizeSource(target.sourceUrl) === normalized && processedStatuses.has(target.status)
      );
      const alreadyHandled = (!normalized || !accepted) && target && processedStatuses.has(target.status);
      if (!accepted && !alreadyHandled) {
        task.status = 'searching';
        return { accepted: false, reason: 'Парсер не прийняв посилання. Перевірте статус і спробуйте інше джерело.' };
      }
      task.stage = 'marketplace';
      task.status = normalized || alreadyHandled ? 'found' : 'not_found';
      if (task.status === 'not_found' && state.illustrations) nextReference(task);
      task.sourceUrl = alreadyHandled ? target.sourceUrl : normalized || '';
      task.reason = alreadyHandled ? target.reason : reason;
      task.attempts += 1;
      if (normalized) task.attemptedSources.push(normalized);
      task.claim = null;
      state.workers[worker].checked += 1;
      if (normalized && accepted) state.workers[worker].found += 1;
      task.receipt = {
        claimId, worker, sourceUrl: normalized, accepted: true,
        ...(task.stage === 'manufacturer' ? { nextStage: 'manufacturer' } : {}),
        alreadyHandled: Boolean(alreadyHandled), targetStatus: target?.status ?? null
      };
      reconcile(state, latest.targets, this.normalizeSource, this.now());
      return task.receipt;
    });
  }

  async restoreClaim(userId, selectionId, searchId, worker, claimId) {
    try {
      const selection = await this.loadSelection(userId, selectionId);
      await this.edit(selection, searchId, (_row, state) => {
        const task = Object.values(state.tasks).find((item) => item.claim?.id === claimId && item.claim.worker === worker);
        if (task?.status === 'submitting') task.status = 'searching';
      });
    } catch {
      // The reservation expires automatically if the database or selection is unavailable.
    }
  }

  // Image I/O and decoding happen between two ownership/lease checks, outside
  // the search lock. A released claim can never commit its old result.
  async withImageClaim(userId, { selectionId, searchId, claimId }, worker, fingerprint, prepare, commit) {
    const check = async (write) => {
      const selection = await this.loadSelection(userId, selectionId);
      return this.edit(selection, searchId, async (row, state, db) => {
        const completed = Object.values(state.tasks).find((task) => task.receipt?.claimId === claimId);
        if (completed && completed.receipt.worker === worker && completed.receipt.fingerprint === fingerprint) {
          return completed.receipt;
        }
        this.assertWorker(row, worker);
        const target = selection.targets.find((item) => state.tasks[keyOf(item)].claim?.id === claimId);
        const task = target && state.tasks[keyOf(target)];
        const expectedStage = worker === 10 ? 'illustrator' : 'manufacturer';
        if (!target?.runId || !state.illustrations || task.claim.worker !== worker || stageOf(task) !== expectedStage) {
          throw new AppError(409, 'PHOTO_MCP_SEARCH_CLAIM_INVALID', 'Позицію вже оброблено або резервування закінчилося.');
        }
        if (!write) return { task, runId: target.runId };
        const result = await write(db, target.runId, task);
        if (result.image) return result;
        task.claim = null;
        task.reason = result.reason;
        task.receipt = { claimId, worker, fingerprint, accepted: true, ...result };
        state.workers[worker].checked += 1;
        if (result.nextStage || result.illustrationId) state.workers[worker].found += 1;
        return task.receipt;
      });
    };
    if (!prepare) return check(commit);
    const initial = await check();
    if (initial.accepted) return initial;
    const prepared = await prepare(initial.task);
    return check((db, runId, task) => {
      if (initial.runId !== runId) throw new AppError(409, 'PHOTO_MCP_SEARCH_CLAIM_INVALID', 'Завдання парсера змінилося.');
      return commit(db, runId, task, prepared);
    });
  }

  async manufacturer(userId, args) {
    if (!Number.isInteger(args.worker) || args.worker < 1 || args.worker > 9) {
      throw new AppError(409, 'PHOTO_MCP_SEARCH_WORKER_INVALID', 'Потрібне завдання розширеного пошуку.');
    }
    const { catalogUrl, imageUrl, checkedSources, reason, selectionId } = args;
    const catalog = catalogUrl && referenceUrl(catalogUrl);
    const photo = imageUrl && referenceUrl(imageUrl);
    if (Boolean(catalog) !== Boolean(photo) || (catalog && (this.normalizeSource(catalog) || this.normalizeSource(photo)))) {
      throw new AppError(422, 'PHOTO_MCP_MANUFACTURER_INVALID', 'Вкажіть картку товару та її фото поза п’ятьма основними магазинами або два null.');
    }
    checkReferencePriority(catalog, checkedSources);
    return this.withImageClaim(userId, args, args.worker, imageHash(JSON.stringify([catalog, photo, checkedSources])), async (task) => {
      if (!photo) return null;
      if (task.attemptedReferences?.includes(photo)) {
        throw new AppError(422, 'PHOTO_MCP_SEARCH_SOURCE_REPEATED', 'Потрібне інше вихідне фото.');
      }
      return prepareImage(await this.downloadReference(photo));
    }, async (db, runId, task, buffer) => {
      if (!buffer) {
        task.status = 'not_found';
        return { reason, checkedSources };
      }
      const id = randomUUID();
      await db.query(`
        INSERT INTO search_horoshop_photo_illustrations (run_id, selection_id, id, reference_image)
        VALUES ($1, $2, $3, decode($4, 'base64'))
        ON CONFLICT (run_id) DO UPDATE SET id = EXCLUDED.id, reference_image = EXCLUDED.reference_image, generated_image = NULL
      `, [runId, selectionId, id, buffer.toString('base64')]);
      task.reference = { id, catalogUrl: catalog, imageUrl: photo, sha256: imageHash(buffer), evidence: reason,
        source: checkedSources.at(-1) };
      (task.attemptedReferences ??= []).push(photo);
      task.stage = 'illustrator';
      task.status = 'pending';
      return { nextStage: 'illustrator', reason, checkedSources };
    });
  }

  async reference(userId, args) {
    return this.withImageClaim(userId, args, 10, null, null, async (db, runId, task) => {
      const { rows: [row] } = await db.query(`
        SELECT reference_image FROM search_horoshop_photo_illustrations WHERE run_id = $1 AND id = $2
      `, [runId, task.reference.id]);
      if (!row) throw new AppError(409, 'PHOTO_MCP_REFERENCE_MISSING', 'Вихідне фото більше недоступне.');
      task.claim.referenceRead = task.reference.id;
      task.claim.expiresAt = this.now() + claimDurationMs;
      return { image: row.reference_image };
    });
  }

  async illustrate(userId, args) {
    const { imageBase64, reason, referenceId } = args;
    const input = imageBase64 === null ? null : decodeIllustration(imageBase64);
    return this.withImageClaim(userId, args, 10, imageHash(referenceId + ':' + (input ? imageHash(input) : 'skip')),
      async (task) => {
        if (task.reference.id !== referenceId) {
          throw new AppError(409, 'PHOTO_MCP_REFERENCE_CHANGED', 'Використайте актуальний оригінал товару.');
        }
        if (!input) return null;
        if (task.claim.referenceRead !== referenceId) {
          throw new AppError(409, 'PHOTO_MCP_REFERENCE_REQUIRED', 'Спершу отримайте й перевірте оригінал через horoshop_photo_get_reference.');
        }
        if (imageHash(input) === task.reference.sha256) {
          throw new AppError(422, 'PHOTO_MCP_INVALID_IMAGE', 'Замість результату передано вихідне фото.');
        }
        const output = await prepareImage(input, true);
        if (imageHash(output) === task.reference.sha256) {
          throw new AppError(422, 'PHOTO_MCP_INVALID_IMAGE', 'Результат збігається з вихідним фото.');
        }
        return output;
      }, async (db, runId, task, buffer) => {
        if (!buffer) {
          await db.query('DELETE FROM search_horoshop_photo_illustrations WHERE run_id = $1 AND id = $2', [runId, referenceId]);
          nextReference(task);
          return { reason, retryManufacturer: task.status === 'pending' };
        }
        const candidate = {
          kind: 'generated', sourceUrl: task.reference.catalogUrl, referenceUrl: task.reference.imageUrl,
          illustrationId: referenceId, referenceSha256: task.reference.sha256, generatedSha256: imageHash(buffer),
          evidence: task.reference.evidence, referenceSource: task.reference.source, reason
        };
        const saved = await this.saveGenerated(db, runId, candidate);
        if (!saved) throw new AppError(409, 'PHOTO_MCP_RUN_CHANGED', 'Парсер уже обробляє інше джерело цього товару.');
        const result = await db.query(`
          UPDATE search_horoshop_photo_illustrations SET generated_image = decode($3, 'base64')
          WHERE run_id = $1 AND id = $2 AND generated_image IS NULL RETURNING id
        `, [runId, referenceId, buffer.toString('base64')]);
        if (!result.rows.length) throw new AppError(409, 'PHOTO_MCP_REFERENCE_CHANGED', 'Вихідне фото змінилося.');
        task.status = 'found';
        task.sourceUrl = candidate.sourceUrl;
        task.illustrationId = referenceId;
        return { illustrationId: referenceId, targetStatus: 'queued', reason };
      });
  }

  async finish(userId, selectionId, searchId) {
    const selection = await this.loadSelection(userId, selectionId);
    return this.edit(selection, searchId, (row, state) => {
      const progress = describeSearch(row, state, selection.targets);
      if (progress.status === 'ready_to_finish') {
        row.finished_at = new Date(this.now());
        state.completed = describeSearch(row, state, selection.targets);
      }
      return describeSearch(row, state, selection.targets);
    });
  }
}
