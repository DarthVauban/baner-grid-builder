import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extractBackupArchive } from './backup-archive.js';
import {
  BackupError,
  BACKUP_FORMAT,
  MAX_BACKUP_METADATA_BYTES,
  MAX_BACKUP_ROW_BYTES,
  MAX_BACKUP_SOURCE_BYTES,
  signManifest
} from './backup-format.js';

const legacySourceLimitBytes = 512 * 1024 * 1024;
const invalidArchiveMessage = 'Архів резервної копії пошкоджений або має невідомий формат.';
const invalidDatabaseMessage = 'Архів містить некоректні дані бази.';

function invalidDatabase() {
  return new BackupError(422, 'INVALID_BACKUP_DATABASE', invalidDatabaseMessage);
}

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isName(value) {
  return typeof value === 'string' && value.length > 0 && !value.includes('\0');
}

async function parseJsonEntry(entry, code, maxBytes = MAX_BACKUP_METADATA_BYTES) {
  try {
    if (entry.size > maxBytes) throw new Error('ENTRY_TOO_LARGE');
    return JSON.parse(await readFile(entry.filePath, 'utf8'));
  } catch {
    throw new BackupError(422, code, invalidArchiveMessage);
  }
}

function checkManifest(manifest) {
  if (!isObject(manifest) || manifest.format !== BACKUP_FORMAT || ![1, 2].includes(manifest.formatVersion)) {
    throw new BackupError(422, 'UNSUPPORTED_BACKUP_FORMAT', 'Ця версія формату резервної копії не підтримується.');
  }
  const { signature, ...unsignedManifest } = manifest;
  if (typeof signature !== 'string' || !/^[a-f\d]{64}$/iu.test(signature)
    || !crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(signManifest(unsignedManifest), 'hex'))) {
    throw new BackupError(422, 'INVALID_BACKUP_SIGNATURE', 'Підпис архіву недійсний. Використайте оригінальний архів цієї інсталяції.');
  }
  if (!Number.isSafeInteger(manifest.tableCount) || manifest.tableCount < 0
    || typeof manifest.schemaMigration !== 'string' || typeof manifest.createdAt !== 'string'
    || !Number.isFinite(Date.parse(manifest.createdAt)) || !Array.isArray(manifest.media)) {
    throw new BackupError(422, 'INVALID_BACKUP_MANIFEST', invalidArchiveMessage);
  }
}

function checkTable(table, names) {
  if (!isObject(table) || !isName(table.name) || names.has(table.name) || !Array.isArray(table.columns)) {
    throw invalidDatabase();
  }
  const columns = new Set();
  for (const column of table.columns) {
    if (!isObject(column) || !isName(column.name) || !isName(column.udtName) || columns.has(column.name)) {
      throw invalidDatabase();
    }
    columns.add(column.name);
  }
  names.add(table.name);
}

async function* readTableLines(filePath) {
  let partial = [];
  let length = 0;
  for await (const chunk of createReadStream(filePath)) {
    let offset = 0;
    while (offset < chunk.length) {
      const newline = chunk.indexOf(10, offset);
      const end = newline === -1 ? chunk.length : newline;
      const piece = chunk.subarray(offset, end);
      length += piece.length;
      if (length > MAX_BACKUP_ROW_BYTES) {
        throw new BackupError(422, 'BACKUP_ROW_TOO_LARGE', 'Окремий запис резервної копії перевищує допустимий розмір.');
      }
      if (newline === -1) {
        partial.push(piece);
        break;
      }
      yield partial.length ? Buffer.concat([...partial, piece], length) : piece;
      length = 0;
      partial = [];
      offset = newline + 1;
    }
  }
  if (length) yield Buffer.concat(partial, length);
}

async function* readRows(filePath, expectedCount) {
  let count = 0;
  try {
    for await (const line of readTableLines(filePath)) {
      const row = JSON.parse(line.toString('utf8'));
      if (!isObject(row) || ++count > expectedCount) throw invalidDatabase();
      yield row;
    }
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw invalidDatabase();
  }
  if (count !== expectedCount) throw invalidDatabase();
}

function checkMedia(entries, declared) {
  const media = new Map();
  let bytes = 0;
  for (const item of declared) {
    if (!isObject(item) || !isName(item.name) || /[\u0000-\u001f\u007f:\\/]|[. ]$/u.test(item.name) || media.has(item.name)) {
      throw new BackupError(422, 'INVALID_BACKUP_MEDIA', 'Архів містить некоректний шлях медіафайлу.');
    }
    const entry = entries.get(`media/${item.name}`);
    if (!entry || entry.size !== item.size || entry.sha256 !== item.sha256) {
      throw new BackupError(422, 'BACKUP_CHECKSUM_MISMATCH', 'Контрольна сума медіафайлу не збігається.');
    }
    bytes += entry.size;
    media.set(item.name, entry.filePath);
  }
  return { media, bytes };
}

function checkSourceSize(bytes, limit) {
  if (bytes > limit) {
    throw new BackupError(422, 'BACKUP_SOURCE_TOO_LARGE', 'Дані й медіафайли резервної копії перевищують допустимий розмір.');
  }
}

async function verifyDatabase(entries, manifest, mediaBytes) {
  const legacy = manifest.formatVersion === 1;
  const databaseEntry = entries.get(legacy ? 'database.json' : 'database-index.json');
  if (!databaseEntry) throw new BackupError(422, 'INVALID_BACKUP_ARCHIVE', invalidArchiveMessage);
  if (databaseEntry.sha256 !== manifest.databaseSha256) {
    throw new BackupError(422, 'BACKUP_CHECKSUM_MISMATCH', 'Контрольна сума бази даних не збігається.');
  }
  const byteLimit = legacy ? legacySourceLimitBytes : MAX_BACKUP_SOURCE_BYTES;
  let bytes = mediaBytes + databaseEntry.size;
  checkSourceSize(bytes, byteLimit);
  const index = await parseJsonEntry(databaseEntry, 'INVALID_BACKUP_DATABASE', legacy ? legacySourceLimitBytes : MAX_BACKUP_METADATA_BYTES);
  if (!isObject(index) || !Array.isArray(index.tables) || index.tables.length !== manifest.tableCount) throw invalidDatabase();

  const names = new Set();
  const usedPaths = new Set();
  const tables = index.tables.map((table) => {
    checkTable(table, names);
    if (legacy) {
      if (!Array.isArray(table.rows) || table.rows.some((row) => !isObject(row))) throw invalidDatabase();
      return { name: table.name, columns: table.columns, rows: table.rows };
    }
    if (typeof table.entry !== 'string' || !/^database\/\d{6}\.ndjson$/u.test(table.entry)
      || usedPaths.has(table.entry) || !Number.isSafeInteger(table.rowCount) || table.rowCount < 0) {
      throw invalidDatabase();
    }
    const entry = entries.get(table.entry);
    if (!entry || entry.size !== table.size || entry.sha256 !== table.sha256) {
      throw new BackupError(422, 'BACKUP_CHECKSUM_MISMATCH', 'Контрольна сума таблиці бази даних не збігається.');
    }
    usedPaths.add(table.entry);
    bytes += entry.size;
    const rows = { [Symbol.asyncIterator]: () => readRows(entry.filePath, table.rowCount) };
    return { name: table.name, columns: table.columns, rows };
  });
  checkSourceSize(bytes, byteLimit);
  if (!legacy) {
    // Validate every signed row before the caller establishes maintenance mode or touches the database.
    for (const { rows } of tables) {
      const iterator = rows[Symbol.asyncIterator]();
      while (!(await iterator.next()).done) {
        // Iteration is enough to validate the record and its table's final row count.
      }
    }
  }
  return { tables };
}

export async function verifyWorkspaceBackup(archive, directory) {
  let entries;
  try {
    entries = await extractBackupArchive(archive, directory);
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError(422, 'INVALID_BACKUP_ARCHIVE', invalidArchiveMessage);
  }
  const manifestEntry = entries.get('manifest.json');
  if (!manifestEntry) throw new BackupError(422, 'INVALID_BACKUP_ARCHIVE', invalidArchiveMessage);
  const manifest = await parseJsonEntry(manifestEntry, 'INVALID_BACKUP_MANIFEST');
  checkManifest(manifest);
  const { media, bytes } = checkMedia(entries, manifest.media);
  const database = await verifyDatabase(entries, manifest, bytes);
  return { manifest, database, media };
}
