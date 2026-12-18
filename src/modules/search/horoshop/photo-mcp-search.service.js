import { randomUUID } from 'node:crypto';
import { AppError } from '../../../lib/app-error.js';
import { targetKey } from './photo.service.js';

const claimDurationMs = 10 * 60 * 1_000;
const maximumSourceAttempts = 3;
const processedStatuses = new Set(['queued', 'parsing', 'ready_for_review', 'transferred', 'partially_transferred']);

const keyOf = (target) => targetKey(target.productId, target.modificationId);

function emptyTask(target, normalizeSource) {
  const found = processedStatuses.has(target.status);
  const previousSource = normalizeSource(target.sourceUrl);
  return {
    status: found ? 'found' : 'pending',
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
    if (task.status === 'pending' && processedStatuses.has(target.status)
      && (!sourceUrl || !task.attemptedSources.includes(sourceUrl))) {
      task.status = 'found';
      task.sourceUrl = sourceUrl || target.sourceUrl;
    }
    if (task.status === 'found' && target.status === 'needs_attention' && sourceUrl
      && sourceUrl === normalizeSource(task.sourceUrl)) {
      if (!task.attemptedSources.includes(sourceUrl)) task.attemptedSources.push(sourceUrl);
      task.status = task.attempts < maximumSourceAttempts ? 'pending' : 'not_found';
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
      id,
      status: current ? 'searching' : worker ? 'idle' : 'waiting',
      currentTarget: current ? { title: current.title, sku: current.sku } : null,
      checked: worker?.checked ?? 0,
      found: worker?.found ?? 0
    };
  });
  const pendingCount = tasks.filter((task) => task.status === 'pending').length;
  const searchingCount = tasks.filter((task) => task.claim).length;
  const foundCount = tasks.filter((task) => task.status === 'found').length;
  const notFoundCount = tasks.filter((task) => task.status === 'not_found').length;
  const waitingParserCount = targets.filter((target) =>
    state.tasks[keyOf(target)]?.status === 'found' && ['queued', 'parsing'].includes(target.status)).length;
  const readyCount = targets.filter((target) => target.status === 'ready_for_review').length;
  const receivedCount = targets.filter((target) => target.transferredCount > 0).length;
  const preparedCount = targets.filter((target) =>
    target.status === 'ready_for_review' || target.transferredCount > 0).length;
  const attentionCount = targets.filter((target) =>
    state.tasks[keyOf(target)]?.status === 'not_found' || target.status === 'needs_attention'
    || target.status === 'partially_transferred' || target.previewErrorCount > 0).length;
  const status = row.finished_at ? 'completed'
    : pendingCount || searchingCount ? 'searching'
      : waitingParserCount ? 'waiting_for_parser' : 'ready_to_finish';
  return {
    id: row.search_id, status, startedAt: row.started_at, finishedAt: row.finished_at,
    workerLimit: row.worker_limit, activeWorkers: workers.filter((worker) => worker.status === 'searching').length,
    total: tasks.length, pendingCount, searchingCount, foundCount, notFoundCount,
    waitingParserCount, readyCount, receivedCount, preparedCount, attentionCount, workers
  };
}

export class HoroshopPhotoMcpSearchService {
  constructor({ database, loadSelection, submitSources, normalizeSource, now = Date.now }) {
    this.db = database;
    this.loadSelection = loadSelection;
    this.submitSources = submitSources;
    this.normalizeSource = normalizeSource;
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
      if (!row.finished_at) reconcile(state, selection.targets, this.normalizeSource, this.now());
      const result = await action(row, state);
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
    const selection = await this.loadSelection(userId, selectionId);
    return this.edit(selection, null, (row, state) => describeSearch(row, state, selection.targets), {
      startLimit: workerLimit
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
      state.workers[worker] ??= { checked: 0, found: 0 };
      const existing = selection.targets.find((target) => state.tasks[keyOf(target)].claim?.worker === worker);
      const target = existing ?? selection.targets.find((target) => state.tasks[keyOf(target)].status === 'pending');
      if (!target) return { status: 'idle', target: null, search: describeSearch(row, state, selection.targets) };
      const task = state.tasks[keyOf(target)];
      if (!task.claim) {
        task.status = 'searching';
        task.claim = { id: randomUUID(), worker, expiresAt: this.now() + claimDurationMs };
      } else {
        task.claim.expiresAt = this.now() + claimDurationMs;
      }
      return {
        status: 'claimed', claimId: task.claim.id, expiresAt: new Date(task.claim.expiresAt),
        target, attemptedSources: task.attemptedSources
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
      if (!task || task.claim.worker !== worker) {
        throw new AppError(409, 'PHOTO_MCP_SEARCH_CLAIM_INVALID', 'Ця позиція більше не закріплена за виконавцем.');
      }
      if (normalized && task.attemptedSources.includes(normalized)) {
        throw new AppError(422, 'PHOTO_MCP_SEARCH_SOURCE_REPEATED', 'Це джерело вже перевіряли. Знайдіть іншу сторінку.');
      }
      if (task.status === 'submitting' && task.claim.sourceUrl !== normalized) {
        throw new AppError(409, 'PHOTO_MCP_SEARCH_SUBMITTING', 'Попереднє посилання ще передається до парсера.');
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
      task.status = normalized || alreadyHandled ? 'found' : 'not_found';
      task.sourceUrl = alreadyHandled ? target.sourceUrl : normalized || '';
      task.reason = alreadyHandled ? target.reason : reason;
      task.attempts += 1;
      if (normalized) task.attemptedSources.push(normalized);
      task.claim = null;
      state.workers[worker].checked += 1;
      if (normalized && accepted) state.workers[worker].found += 1;
      task.receipt = {
        claimId, worker, sourceUrl: normalized, accepted: true,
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
