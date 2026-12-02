import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  BackupError,
  MAX_BACKUP_ROW_BYTES,
  MAX_BACKUP_SOURCE_BYTES,
  backupSourceTooLargeMessage,
  quoteIdentifier
} from './backup-format.js';

const cursorBatchSize = 100;

function serializeDatabaseValue(value) {
  if (Buffer.isBuffer(value)) return { __mtBackupType: 'buffer', base64: value.toString('base64') };
  if (value instanceof Date) return value.toISOString();
  return value;
}

function oversizedRow(tableName) {
  return new BackupError(413, 'BACKUP_ROW_TOO_LARGE',
    `Один запис таблиці ${tableName} перевищує безпечний ліміт розміру рядка резервної копії.`);
}

function serializeRow(row, tableName) {
  try {
    return JSON.stringify(Object.fromEntries(Object.entries(row).map(([key, value]) =>
      [key, serializeDatabaseValue(value)])));
  } catch (error) {
    if (error instanceof RangeError && (error.code === 'ERR_STRING_TOO_LONG' || error.message === 'Invalid string length')) {
      throw oversizedRow(tableName);
    }
    throw error;
  }
}

async function* snapshotRows(db, tableName, useCursor) {
  const identifier = quoteIdentifier(tableName);
  if (!useCursor) {
    const result = await db.query(`SELECT * FROM ${identifier}`);
    yield* result.rows;
    return;
  }

  await db.query(`DECLARE mt_backup_rows NO SCROLL CURSOR FOR SELECT * FROM public.${identifier}`);
  let rows;
  do {
    ({ rows } = await db.query(`FETCH FORWARD ${cursorBatchSize} FROM mt_backup_rows`));
    yield* rows;
  } while (rows.length === cursorBatchSize);
  await db.query('CLOSE mt_backup_rows');
}

export async function writeDatabaseSnapshot(db, directory, { maxBytes = MAX_BACKUP_SOURCE_BYTES, useCursor = true } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError('Invalid database snapshot size limit');

  const fileDirectory = path.join(directory, 'database');
  await mkdir(fileDirectory, { mode: 0o700 });
  if (useCursor) await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const tableResult = await db.query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`
    );
    const tables = [];
    const entries = [];
    let sourceBytes = 0;

    for (const { table_name: tableName } of tableResult.rows) {
      if (tableName === 'schema_migrations') continue;
      const columnsResult = await db.query(
        `SELECT column_name, udt_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
         ORDER BY ordinal_position`,
        [tableName]
      );
      const columns = columnsResult.rows.map(({ column_name: name, udt_name: udtName }) => ({ name, udtName }));
      const fileName = `${String(tables.length + 1).padStart(6, '0')}.ndjson`;
      const entry = `database/${fileName}`;
      const filePath = path.join(fileDirectory, fileName);
      const checksum = createHash('sha256');
      let rowCount = 0;
      let size = 0;

      async function* serializedRows() {
        for await (const row of snapshotRows(db, tableName, useCursor)) {
          const json = serializeRow(row, tableName);
          const rowBytes = Buffer.byteLength(json, 'utf8') + 1;
          if (rowBytes > MAX_BACKUP_ROW_BYTES) throw oversizedRow(tableName);
          sourceBytes += rowBytes;
          if (sourceBytes > maxBytes) {
            throw new BackupError(413, 'BACKUP_SOURCE_TOO_LARGE', backupSourceTooLargeMessage(sourceBytes, false, maxBytes));
          }
          const chunk = Buffer.from(`${json}\n`, 'utf8');
          checksum.update(chunk);
          size += rowBytes;
          rowCount += 1;
          yield chunk;
        }
      }

      await pipeline(Readable.from(serializedRows(), { objectMode: false }), createWriteStream(filePath, {
        flags: 'wx',
        mode: 0o600
      }));
      const sha256 = checksum.digest('hex');
      tables.push({ name: tableName, columns, entry, size, sha256, rowCount });
      entries.push({ name: entry, filePath, size, sha256 });
    }

    const migrationResult = await db.query('SELECT name FROM schema_migrations ORDER BY name DESC LIMIT 1');
    const schemaMigration = migrationResult.rows[0]?.name || '';
    if (useCursor) await db.query('COMMIT');
    return { index: { tables }, entries, sourceBytes, schemaMigration };
  } catch (error) {
    if (useCursor) await db.query('ROLLBACK').catch(() => {});
    throw error;
  }
}
