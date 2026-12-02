import crypto from 'node:crypto';
import { constants as fsConstants, createReadStream, createWriteStream, openAsBlob } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chmod, copyFile, mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { env } from '../../config/env.js';
import { pool, query } from '../../db/pool.js';
import { catalogMediaDir } from '../catalog/catalog.media.js';
import { getTelegramCredentials, telegramApiRequest } from '../integrations/integration.service.js';
import { writeBackupArchive } from './backup-archive.js';
import { writeDatabaseSnapshot } from './backup-database-export.js';
import {
  BACKUP_FORMAT, BACKUP_FORMAT_VERSION, BackupError, MAX_BACKUP_METADATA_BYTES, MAX_BACKUP_SOURCE_BYTES, MAX_RESTORE_ARCHIVE_BYTES,
  backupSourceTooLargeMessage, quoteIdentifier, sha256, signManifest
} from './backup-format.js';
import { verifyWorkspaceBackup } from './backup-verify.js';
import { enterMaintenance, getMaintenanceReason, leaveMaintenance } from './maintenance.service.js';

export { BackupError } from './backup-format.js';

const TELEGRAM_DOCUMENT_LIMIT_BYTES = 50 * 1024 * 1024;
const SAFE_TELEGRAM_DOCUMENT_LIMIT_BYTES = 49 * 1024 * 1024;
const LOCAL_TELEGRAM_DOCUMENT_LIMIT_BYTES = 2_000 * 1024 * 1024;
const SAFE_LOCAL_TELEGRAM_DOCUMENT_LIMIT_BYTES = 1_990 * 1024 * 1024;
const LOCAL_TELEGRAM_UPLOAD_TIMEOUT_MS = 30 * 60 * 1000;
const BACKUP_ENVIRONMENTS = Object.freeze({
  development: Object.freeze({ key: 'development', slug: 'dev', label: 'DEV', marker: '🟦' }),
  production: Object.freeze({ key: 'production', slug: 'prod', label: 'PROD', marker: '🟩' })
});
const excludedDataTables = new Set(['schema_migrations']);
let backupOperationActive = false;

function appHostname(origin) {
  try {
    return new URL(String(origin || '')).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function resolveBackupEnvironment({
  appEnvironment = env.APP_ENVIRONMENT,
  appOrigin = env.APP_ORIGIN,
  nodeEnvironment = env.NODE_ENV
} = {}) {
  const hostname = appHostname(appOrigin);
  const developmentHostname = hostname === 'localhost'
    || hostname === '127.0.0.1'
    || /^(dev|development|staging|stage|test|preview)[.-]/.test(hostname);
  const key = appEnvironment
    || (developmentHostname || nodeEnvironment !== 'production' ? 'development' : 'production');
  return { ...BACKUP_ENVIRONMENTS[key], hostname };
}

function deserializeDatabaseValue(value) {
  if (value && typeof value === 'object' && !Array.isArray(value) && value.__mtBackupType === 'buffer') {
    return Buffer.from(String(value.base64 || ''), 'base64');
  }
  return value;
}

function validateTimezone(timezone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date());
    return timezone;
  } catch {
    throw new BackupError(422, 'INVALID_TIMEZONE', 'Вкажіть коректний часовий пояс.');
  }
}

function zonedParts(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.year), month: Number(values.month), day: Number(values.day),
    hour: Number(values.hour), minute: Number(values.minute), second: Number(values.second)
  };
}

function zonedDateTimeToUtc(parts, timezone) {
  const desired = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0);
  let guess = desired;
  for (let iteration = 0; iteration < 4; iteration += 1) {
    const actual = zonedParts(new Date(guess), timezone);
    const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, 0);
    const adjustment = desired - actualAsUtc;
    guess += adjustment;
    if (adjustment === 0) break;
  }
  return new Date(guess);
}

function addLocalDays(parts, days) {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function calculateNextBackupAt(settings, from = new Date()) {
  if (!settings.automaticEnabled) return null;
  const timezone = validateTimezone(settings.timezone);
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(settings.scheduleTime);
  if (!timeMatch) throw new BackupError(422, 'INVALID_SCHEDULE_TIME', 'Вкажіть коректний час резервного копіювання.');
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  if (hour > 23 || minute > 59) throw new BackupError(422, 'INVALID_SCHEDULE_TIME', 'Вкажіть коректний час резервного копіювання.');

  const localNow = zonedParts(from, timezone);
  let dayOffset = 0;
  if (settings.scheduleType === 'weekly') {
    const currentWeekday = new Date(Date.UTC(localNow.year, localNow.month - 1, localNow.day)).getUTCDay() || 7;
    dayOffset = (settings.scheduleWeekday - currentWeekday + 7) % 7;
  }

  let dateParts = addLocalDays(localNow, dayOffset);
  let candidate = zonedDateTimeToUtc({ ...dateParts, hour, minute }, timezone);
  if (candidate.getTime() <= from.getTime()) {
    dateParts = addLocalDays(dateParts, settings.scheduleType === 'weekly' ? 7 : 1);
    candidate = zonedDateTimeToUtc({ ...dateParts, hour, minute }, timezone);
  }
  return candidate;
}

function serializeBackupSettings(row) {
  const scheduleTime = String(row?.schedule_time || '03:00').slice(0, 5);
  return {
    automaticEnabled: row?.automatic_enabled === true,
    scheduleType: row?.schedule_type || 'daily',
    scheduleTime,
    scheduleWeekday: Number(row?.schedule_weekday || 1),
    timezone: row?.timezone || 'Europe/Kyiv',
    nextRunAt: row?.next_run_at || null,
    lastRunAt: row?.last_run_at || null,
    updatedAt: row?.updated_at || null
  };
}

function serializeBackupRun(row) {
  return {
    id: row.id,
    trigger: row.trigger,
    status: row.status,
    fileName: row.file_name || '',
    sizeBytes: Number(row.size_bytes || 0),
    telegramMessageId: row.telegram_message_id === null ? null : Number(row.telegram_message_id),
    errorMessage: row.error_message || '',
    startedAt: row.started_at,
    completedAt: row.completed_at
  };
}

export async function getBackupSettings(db = { query }) {
  const result = await db.query('SELECT * FROM backup_settings WHERE id = TRUE');
  return serializeBackupSettings(result.rows[0]);
}

export async function saveBackupSettings(input, userId) {
  if (input.automaticEnabled && !await getTelegramCredentials()) {
    throw new BackupError(422, 'TELEGRAM_NOT_CONFIGURED', 'Спочатку підключіть Telegram-бота.');
  }
  const normalized = {
    automaticEnabled: input.automaticEnabled,
    scheduleType: input.scheduleType,
    scheduleTime: input.scheduleTime,
    scheduleWeekday: input.scheduleWeekday,
    timezone: validateTimezone(input.timezone)
  };
  const nextRunAt = calculateNextBackupAt(normalized);
  const result = await query(
    `UPDATE backup_settings
     SET automatic_enabled = $1,
         schedule_type = $2,
         schedule_time = $3::time,
         schedule_weekday = $4,
         timezone = $5,
         next_run_at = $6,
         updated_by = $7,
         updated_at = NOW()
     WHERE id = TRUE
     RETURNING *`,
    [normalized.automaticEnabled, normalized.scheduleType, normalized.scheduleTime,
      normalized.scheduleWeekday, normalized.timezone, nextRunAt, userId]
  );
  return serializeBackupSettings(result.rows[0]);
}

export async function listBackupRuns(limit = 12, db = { query }) {
  const result = await db.query(
    `SELECT * FROM backup_runs
     ORDER BY started_at DESC
     LIMIT $1`,
    [limit]
  );
  return result.rows.map(serializeBackupRun);
}

function backupFileName(createdAt, backupEnvironment = resolveBackupEnvironment()) {
  const stamp = createdAt.toISOString().replace(/\.\d{3}Z$/, 'Z').replaceAll(':', '-').replace('T', '_');
  return `mt-workspace-backup_${backupEnvironment.slug}_${stamp}.tar.gz`;
}

async function stageBackupMedia(mediaDir, sourceDir, databaseBytes) {
  const entries = [];
  const media = [];
  let sourceBytes = databaseBytes;
  const directoryEntries = await readdir(mediaDir, { withFileTypes: true }).catch((error) => {
    if (error?.code === 'ENOENT') return [];
    throw error;
  });

  for (const entry of directoryEntries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    const name = `media/${entry.name}`;
    if (path.basename(entry.name) !== entry.name || Buffer.byteLength(name, 'utf8') > 100) continue;
    const filePath = path.join(sourceDir, `media-${entries.length}`);
    const hash = crypto.createHash('sha256');
    let size = 0;
    const measure = new Transform({
      transform(chunk, _encoding, callback) {
        sourceBytes += chunk.length;
        if (sourceBytes > MAX_BACKUP_SOURCE_BYTES) {
          callback(new BackupError(413, 'BACKUP_SOURCE_TOO_LARGE', backupSourceTooLargeMessage(sourceBytes, true)));
          return;
        }
        size += chunk.length;
        hash.update(chunk);
        callback(null, chunk);
      }
    });
    await pipeline(
      createReadStream(path.join(mediaDir, entry.name), { flags: fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) }),
      measure,
      createWriteStream(filePath, { flags: 'wx', mode: 0o600 })
    );
    media.push({ name: entry.name, size, sha256: hash.digest('hex') });
    entries.push({ name, size, filePath });
  }
  return { entries, media };
}

export async function buildWorkspaceBackup({
  now = new Date(), db, mediaDir = catalogMediaDir, operationDir,
  maxCompressedBytes = MAX_RESTORE_ARCHIVE_BYTES
}) {
  const environment = resolveBackupEnvironment();
  const fileName = backupFileName(now, environment);
  const archivePath = path.join(operationDir, fileName);
  const sourceDir = await mkdtemp(path.join(operationDir, 'source-'));
  try {
    const client = db ?? await pool.connect();
    const useCursor = !db && !(env.NODE_ENV === 'test' && env.DATABASE_URL.startsWith('pg-mem://'));
    let snapshot;
    try {
      snapshot = await writeDatabaseSnapshot(client, sourceDir, { useCursor });
    } finally {
      if (!db) client.release();
    }

    const index = Buffer.from(JSON.stringify(snapshot.index), 'utf8');
    const databaseBytes = snapshot.sourceBytes + index.length;
    if (databaseBytes > MAX_BACKUP_SOURCE_BYTES) {
      throw new BackupError(413, 'BACKUP_SOURCE_TOO_LARGE', backupSourceTooLargeMessage(databaseBytes));
    }
    const { entries, media } = await stageBackupMedia(mediaDir, sourceDir, databaseBytes);
    const unsignedManifest = {
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      createdAt: now.toISOString(),
      buildSha: env.APP_BUILD_SHA,
      environment: environment.key,
      schemaMigration: snapshot.schemaMigration,
      databaseSha256: sha256(index),
      tableCount: snapshot.index.tables.length,
      media
    };
    const manifest = { ...unsignedManifest, signature: signManifest(unsignedManifest) };
    const manifestBytes = Buffer.from(JSON.stringify(manifest), 'utf8');
    if (index.length > MAX_BACKUP_METADATA_BYTES || manifestBytes.length > MAX_BACKUP_METADATA_BYTES) {
      throw new BackupError(413, 'BACKUP_METADATA_TOO_LARGE', 'Службові дані резервної копії перевищують допустимий розмір.');
    }
    const { sizeBytes } = await writeBackupArchive([
      { name: 'manifest.json', data: manifestBytes },
      { name: 'database-index.json', data: index },
      ...snapshot.entries,
      ...entries
    ], archivePath, { modifiedAt: now, maxCompressedBytes });
    return { archivePath, sizeBytes, fileName, environment, createdAt: now, tableCount: manifest.tableCount, mediaCount: media.length };
  } finally {
    await rm(sourceDir, { recursive: true, force: true });
  }
}

async function currentDatabaseMetadata(db) {
  const columnsResult = await db.query(
    `SELECT table_name, column_name, udt_name, is_nullable, column_default, ordinal_position
     FROM information_schema.columns
     WHERE table_schema = 'public'
     ORDER BY table_name, ordinal_position`
  );
  const primaryKeysResult = await db.query(
    `SELECT tc.table_name, kcu.column_name, kcu.ordinal_position
     FROM information_schema.table_constraints AS tc
     JOIN information_schema.key_column_usage AS kcu
       ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
     WHERE tc.table_schema = 'public' AND tc.constraint_type = 'PRIMARY KEY'
     ORDER BY tc.table_name, kcu.ordinal_position`
  );
  const foreignKeysResult = await db.query(
    `SELECT tc.table_name, kcu.column_name, ccu.table_name AS foreign_table_name
     FROM information_schema.table_constraints AS tc
     JOIN information_schema.key_column_usage AS kcu
       ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
     JOIN information_schema.constraint_column_usage AS ccu
       ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema
     WHERE tc.table_schema = 'public' AND tc.constraint_type = 'FOREIGN KEY'`
  );
  const tables = new Map();
  for (const column of columnsResult.rows) {
    if (excludedDataTables.has(column.table_name)) continue;
    if (!tables.has(column.table_name)) tables.set(column.table_name, { columns: new Map(), primaryKeys: [], foreignKeys: [] });
    tables.get(column.table_name).columns.set(column.column_name, column);
  }
  for (const key of primaryKeysResult.rows) tables.get(key.table_name)?.primaryKeys.push(key.column_name);
  for (const key of foreignKeysResult.rows) tables.get(key.table_name)?.foreignKeys.push(key);
  return tables;
}

function insertionOrder(metadata) {
  const pending = new Set(metadata.keys());
  const resolved = new Set();
  const order = [];
  while (pending.size) {
    let progressed = false;
    for (const tableName of [...pending]) {
      const table = metadata.get(tableName);
      const dependencies = table.foreignKeys
        .filter((key) => table.columns.get(key.column_name)?.is_nullable === 'NO')
        .map((key) => key.foreign_table_name)
        .filter((name) => name !== tableName && metadata.has(name));
      if (dependencies.every((name) => resolved.has(name))) {
        order.push(tableName);
        resolved.add(tableName);
        pending.delete(tableName);
        progressed = true;
      }
    }
    if (!progressed) throw new BackupError(422, 'BACKUP_SCHEMA_INCOMPATIBLE', 'Не вдалося визначити безпечний порядок відновлення таблиць.');
  }
  return order;
}

function databaseParameter(value, column) {
  const decoded = deserializeDatabaseValue(value);
  if (decoded !== null && ['json', 'jsonb'].includes(column.udt_name)) return JSON.stringify(decoded);
  return decoded;
}

function deferredColumnNames(table) {
  return table.foreignKeys
    .filter((key) => table.columns.get(key.column_name)?.is_nullable === 'YES')
    .map((key) => key.column_name);
}

async function restoreDatabase(snapshot, schemaMigration) {
  const client = await pool.connect();
  try {
    const migration = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [schemaMigration]);
    if (!migration.rows[0]) {
      throw new BackupError(422, 'BACKUP_FROM_NEWER_VERSION', 'Архів створено новішою версією застосунку. Спочатку оновіть робочий простір.');
    }
    const metadata = await currentDatabaseMetadata(client);
    const snapshotTables = new Map(snapshot.tables.map((table) => [table.name, table]));
    for (const [name, table] of snapshotTables) {
      if (!metadata.has(name) || !Array.isArray(table.columns)) {
        throw new BackupError(422, 'BACKUP_SCHEMA_INCOMPATIBLE', `Таблиця ${name} несумісна з поточною схемою.`);
      }
    }

    await client.query('BEGIN');
    const tableNames = [...metadata.keys()];
    if (tableNames.length) {
      await client.query(`TRUNCATE TABLE ${tableNames.map(quoteIdentifier).join(', ')} CASCADE`);
    }

    for (const tableName of insertionOrder(metadata)) {
      const source = snapshotTables.get(tableName);
      if (!source) continue;
      const table = metadata.get(tableName);
      const sourceColumns = new Set(source.columns.map((column) => column.name));
      const insertColumns = [...table.columns.keys()].filter((name) => sourceColumns.has(name));
      for (const column of table.columns.values()) {
        if (!sourceColumns.has(column.column_name) && column.is_nullable === 'NO' && column.column_default === null) {
          throw new BackupError(422, 'BACKUP_SCHEMA_INCOMPATIBLE', `В архіві немає обов’язкового поля ${tableName}.${column.column_name}.`);
        }
      }
      const nullableForeignKeys = new Set(deferredColumnNames(table));
      const placeholders = insertColumns.map((_, index) => `$${index + 1}`).join(', ');
      const sql = `INSERT INTO ${quoteIdentifier(tableName)} (${insertColumns.map(quoteIdentifier).join(', ')}) VALUES (${placeholders})`;
      for await (const row of source.rows) {
        const values = insertColumns.map((columnName) => nullableForeignKeys.has(columnName)
          ? null
          : databaseParameter(row[columnName], table.columns.get(columnName)));
        await client.query(sql, values);
      }
    }

    for (const [tableName, source] of snapshotTables) {
      const table = metadata.get(tableName);
      const nullableForeignKeys = deferredColumnNames(table);
      if (!nullableForeignKeys.length) continue;
      if (!table.primaryKeys.length) throw new BackupError(422, 'BACKUP_SCHEMA_INCOMPATIBLE', `Таблиця ${tableName} не має ключа для відновлення зв’язків.`);
      for await (const row of source.rows) {
        const fields = nullableForeignKeys.filter((columnName) => row[columnName] !== null && row[columnName] !== undefined);
        if (!fields.length) continue;
        const values = fields.map((columnName) => databaseParameter(row[columnName], table.columns.get(columnName)));
        const whereValues = table.primaryKeys.map((columnName) => databaseParameter(row[columnName], table.columns.get(columnName)));
        const setSql = fields.map((columnName, index) => `${quoteIdentifier(columnName)} = $${index + 1}`).join(', ');
        const whereSql = table.primaryKeys.map((columnName, index) => `${quoteIdentifier(columnName)} = $${fields.length + index + 1}`).join(' AND ');
        await client.query(`UPDATE ${quoteIdentifier(tableName)} SET ${setSql} WHERE ${whereSql}`, [...values, ...whereValues]);
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function stageMedia(media) {
  await mkdir(catalogMediaDir, { recursive: true });
  const suffix = crypto.randomUUID();
  const stagingDir = path.join(catalogMediaDir, `.restore-staging-${suffix}`);
  const previousDir = path.join(catalogMediaDir, `.restore-previous-${suffix}`);
  const stage = { stagingDir, previousDir, movedPrevious: [], movedStaged: [] };
  try {
    await mkdir(stagingDir, { recursive: true, mode: 0o700 });
    await mkdir(previousDir, { recursive: true, mode: 0o700 });
    for (const [name, filePath] of media) {
      await copyFile(filePath, path.join(stagingDir, name), fsConstants.COPYFILE_EXCL);
    }
    return stage;
  } catch (error) {
    await cleanupMediaStage(stage).catch(() => {});
    throw error;
  }
}

async function swapMedia(stage) {
  const { stagingDir, previousDir } = stage;
  const current = await readdir(catalogMediaDir, { withFileTypes: true });
  for (const entry of current) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    await rename(path.join(catalogMediaDir, entry.name), path.join(previousDir, entry.name));
    stage.movedPrevious.push(entry.name);
  }
  const staged = await readdir(stagingDir, { withFileTypes: true });
  for (const entry of staged) {
    if (!entry.isFile()) continue;
    await rename(path.join(stagingDir, entry.name), path.join(catalogMediaDir, entry.name));
    stage.movedStaged.push(entry.name);
  }
}

async function rollbackMedia(stage) {
  for (const name of stage.movedStaged) {
    await rm(path.join(catalogMediaDir, name), { force: true });
  }
  for (const name of stage.movedPrevious) {
    await rename(path.join(stage.previousDir, name), path.join(catalogMediaDir, name));
  }
}

async function cleanupMediaStage(stage) {
  await rm(stage.stagingDir, { recursive: true, force: true });
  await rm(stage.previousDir, { recursive: true, force: true });
}

async function recordBackupRun({ trigger, status, fileName = '', sizeBytes = 0, telegramMessageId = null, errorMessage = '', createdBy = null, startedAt }) {
  const result = await query(
    `INSERT INTO backup_runs (
       trigger, status, file_name, size_bytes, telegram_message_id, error_message,
       created_by, started_at, completed_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
     RETURNING *`,
    [trigger, status, fileName, sizeBytes, telegramMessageId, errorMessage.slice(0, 4000), createdBy, startedAt]
  );
  return serializeBackupRun(result.rows[0]);
}

function readableBackupDate(date, timezone = 'Europe/Kyiv') {
  return new Intl.DateTimeFormat('uk-UA', {
    timeZone: timezone,
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).format(date);
}

async function createBackupDirectory(prefix) {
  await mkdir(env.telegramBackupTempDir, { recursive: true });
  return mkdtemp(path.join(env.telegramBackupTempDir, prefix));
}

async function localTelegramBackupUri(backup, operationDir) {
  await chmod(backup.archivePath, 0o644);
  await chmod(operationDir, 0o755);
  const telegramPath = path.join(env.telegramLocalFileUriDir, path.basename(operationDir), backup.fileName);
  return pathToFileURL(telegramPath).href;
}

export async function createAndSendBackup({ trigger = 'manual', userId = null, now = new Date() } = {}) {
  if (backupOperationActive) throw new BackupError(409, 'BACKUP_BUSY', 'Інша операція з резервною копією вже виконується.');
  backupOperationActive = true;
  const startedAt = now;
  let fileName = '';
  let sizeBytes = 0;
  let transferDir = '';
  const documentLimit = env.telegramLocalMode ? SAFE_LOCAL_TELEGRAM_DOCUMENT_LIMIT_BYTES : SAFE_TELEGRAM_DOCUMENT_LIMIT_BYTES;
  const maxCompressedBytes = Math.min(documentLimit, MAX_RESTORE_ARCHIVE_BYTES);
  try {
    const credentials = await getTelegramCredentials();
    if (!credentials) throw new BackupError(422, 'TELEGRAM_NOT_CONFIGURED', 'Спочатку підключіть Telegram-бота.');
    const settings = await getBackupSettings();
    fileName = backupFileName(now);
    transferDir = await createBackupDirectory('mt-backup-');
    const backup = await buildWorkspaceBackup({ now, operationDir: transferDir, maxCompressedBytes });
    sizeBytes = backup.sizeBytes;
    const environmentOrigin = backup.environment.hostname ? ` · ${backup.environment.hostname}` : '';
    const caption = `${backup.environment.marker} ${backup.environment.label} · Резервна копія MT Workspace\nСередовище: ${backup.environment.label}${environmentOrigin}\nСтворено: ${readableBackupDate(now, settings.timezone)} (${settings.timezone})\nТаблиць: ${backup.tableCount}; медіафайлів: ${backup.mediaCount}`;
    let requestBody;
    if (env.telegramLocalMode) {
      requestBody = {
        chat_id: credentials.chatId,
        caption,
        document: await localTelegramBackupUri(backup, transferDir)
      };
    } else {
      const form = new FormData();
      form.append('chat_id', credentials.chatId);
      form.append('caption', caption);
      form.append('document', await openAsBlob(backup.archivePath, { type: 'application/gzip' }), backup.fileName);
      requestBody = form;
    }
    const message = await telegramApiRequest(credentials.token, 'sendDocument', requestBody, {
      timeoutMs: env.telegramLocalMode ? LOCAL_TELEGRAM_UPLOAD_TIMEOUT_MS : 120_000
    });
    const run = await recordBackupRun({
      trigger, status: 'success', fileName, sizeBytes,
      telegramMessageId: message.message_id ?? null, createdBy: userId, startedAt
    });
    await query('UPDATE backup_settings SET last_run_at = $1 WHERE id = TRUE', [now]);
    return run;
  } catch (cause) {
    let error = cause;
    if (cause?.code === 'BACKUP_ARCHIVE_TOO_LARGE') {
      sizeBytes = cause.sizeBytes ?? 0;
      const limit = maxCompressedBytes / (1024 * 1024);
      const purpose = maxCompressedBytes === documentLimit ? 'Telegram' : 'відновлення';
      error = new BackupError(413, 'BACKUP_TOO_LARGE', `Стиснений архів перевищує ліміт ${purpose} у ${limit} МіБ.`);
    } else if (cause?.code === 'ENOSPC' || cause?.code === 'EDQUOT') {
      error = new BackupError(507, 'BACKUP_STORAGE_FULL', 'Недостатньо вільного місця для тимчасових файлів резервної копії.');
    }
    const message = error instanceof Error ? error.message : 'Невідома помилка резервного копіювання.';
    await recordBackupRun({ trigger, status: 'failed', fileName, sizeBytes, errorMessage: message, createdBy: userId, startedAt }).catch(() => {});
    throw error;
  } finally {
    if (transferDir) {
      await rm(transferDir, { recursive: true, force: true }).catch((error) => {
        console.error('Could not remove temporary backup archive', error);
      });
    }
    backupOperationActive = false;
  }
}

export async function restoreWorkspaceBackup(archive, { userId = null, now = new Date() } = {}) {
  if (backupOperationActive) throw new BackupError(409, 'BACKUP_BUSY', 'Інша операція з резервною копією вже виконується.');
  if (!Buffer.isBuffer(archive) || !archive.length) throw new BackupError(422, 'BACKUP_FILE_REQUIRED', 'Виберіть архів резервної копії.');
  backupOperationActive = true;
  const maintenanceReason = `backup-restore-${crypto.randomUUID()}`;
  let stage;
  let operationDir;
  let mediaSwapStarted = false;
  let restoreCommitted = false;
  try {
    operationDir = await createBackupDirectory('mt-restore-');
    const verified = await verifyWorkspaceBackup(archive, operationDir);
    if (!enterMaintenance(maintenanceReason)) throw new BackupError(409, 'MAINTENANCE_ACTIVE', 'Система вже виконує технічне обслуговування.');
    stage = await stageMedia(verified.media);
    mediaSwapStarted = true;
    await swapMedia(stage);
    await restoreDatabase(verified.database, verified.manifest.schemaMigration);
    restoreCommitted = true;
    await cleanupMediaStage(stage).catch((error) => console.error('Could not remove backup restore staging directories', error));
    stage = null;
    const run = await recordBackupRun({
      trigger: 'restore', status: 'success',
      fileName: backupFileName(
        new Date(verified.manifest.createdAt),
        BACKUP_ENVIRONMENTS[verified.manifest.environment] || resolveBackupEnvironment()
      ),
      sizeBytes: archive.length, createdBy: null, startedAt: now
    });
    return { run, backupCreatedAt: verified.manifest.createdAt };
  } catch (error) {
    if (!restoreCommitted) {
      if (mediaSwapStarted && stage) await rollbackMedia(stage).catch(() => {});
      if (stage) await cleanupMediaStage(stage).catch(() => {});
      await recordBackupRun({
        trigger: 'restore', status: 'failed', sizeBytes: archive.length,
        errorMessage: error instanceof Error ? error.message : 'Невідома помилка відновлення.',
        createdBy: userId, startedAt: now
      }).catch(() => {});
    }
    throw error;
  } finally {
    if (operationDir) await rm(operationDir, { recursive: true, force: true }).catch((error) => {
      console.error('Could not remove temporary restore files', error);
    });
    leaveMaintenance(maintenanceReason);
    backupOperationActive = false;
  }
}

export async function processDueBackups({ now = new Date() } = {}) {
  if (getMaintenanceReason()) return null;
  const client = await pool.connect();
  let settings;
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT * FROM backup_settings
       WHERE id = TRUE AND automatic_enabled = TRUE AND next_run_at <= $1
       FOR UPDATE SKIP LOCKED`,
      [now]
    );
    if (!result.rows[0]) {
      await client.query('COMMIT');
      return null;
    }
    settings = serializeBackupSettings(result.rows[0]);
    const nextRunAt = calculateNextBackupAt(settings, new Date(now.getTime() + 60_000));
    await client.query('UPDATE backup_settings SET next_run_at = $1 WHERE id = TRUE', [nextRunAt]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  return createAndSendBackup({ trigger: 'scheduled', now }).catch((error) => {
    console.error('Scheduled backup failed', error);
    return null;
  });
}

export const backupLimits = {
  sourceBytes: MAX_BACKUP_SOURCE_BYTES,
  restoreArchiveBytes: MAX_RESTORE_ARCHIVE_BYTES,
  telegramDocumentBytes: env.telegramLocalMode
    ? LOCAL_TELEGRAM_DOCUMENT_LIMIT_BYTES
    : TELEGRAM_DOCUMENT_LIMIT_BYTES,
  safeTelegramDocumentBytes: env.telegramLocalMode
    ? SAFE_LOCAL_TELEGRAM_DOCUMENT_LIMIT_BYTES
    : SAFE_TELEGRAM_DOCUMENT_LIMIT_BYTES
};
