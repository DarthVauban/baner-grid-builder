import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createBackupArchive } from '../src/modules/backups/backup-archive.js';
import { BACKUP_FORMAT, signManifest } from '../src/modules/backups/backup-format.js';
import { verifyWorkspaceBackup } from '../src/modules/backups/backup-verify.js';

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const json = (value) => Buffer.from(JSON.stringify(value));
const createdAt = '2026-12-02T01:00:00.000Z';
const databaseColumns = [{ name: 'name', udtName: 'text' }];

function backupArchive({ formatVersion, database, tables, contents = [], media = [], signature }) {
  const unsigned = {
    format: BACKUP_FORMAT,
    formatVersion,
    createdAt,
    buildSha: 'test',
    environment: 'production',
    schemaMigration: 'test.sql',
    databaseSha256: sha256(database),
    tableCount: tables,
    media: media.map(({ name, data }) => ({ name, size: data.length, sha256: sha256(data) }))
  };
  return createBackupArchive([
    { name: 'manifest.json', data: json({ ...unsigned, signature: signature ?? signManifest(unsigned) }) },
    { name: formatVersion === 1 ? 'database.json' : 'database-index.json', data: database },
    ...contents, ...media.map(({ name, data }) => ({ name: `media/${name}`, data }))
  ]);
}

function indexedTable(name, entry, rows, { data = Buffer.from(rows.map((row) => JSON.stringify(row) + '\n').join('')), rowCount = rows.length } = {}) {
  return {
    index: { name, columns: databaseColumns, entry, size: data.length, sha256: sha256(data), rowCount },
    contents: { name: entry, data }
  };
}

async function extractionDirectory(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'mt-backup-verify-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function readRows(rows) {
  const result = [];
  for await (const row of rows) result.push(row);
  return result;
}

test('verifies and restores the legacy signed database.json and media', async (t) => {
  const tables = [{ name: 'table', columns: databaseColumns, rows: [{ name: 'Резервна копія' }] }];
  const image = Buffer.from([1, 2, 3, 4]);
  const archive = backupArchive({
    formatVersion: 1,
    database: json({ tables }),
    tables: 1,
    media: [{ name: 'photo.webp', data: image }]
  });
  const result = await verifyWorkspaceBackup(archive, await extractionDirectory(t));
  assert.equal(result.manifest.formatVersion, 1);
  assert.deepEqual(result.database.tables, tables);
  assert.deepEqual(await readFile(result.media.get('photo.webp')), image);
});

test('verifies the v2 index and can replay rows across UTF-8 stream chunk boundaries', async (t) => {
  const rows = [{ name: '📝'.repeat(25_000) }, { name: 'Фото\nта відео' }];
  const populated = indexedTable('table', 'database/000001.ndjson', rows);
  const empty = indexedTable('empty', 'database/000002.ndjson', []);
  const archive = backupArchive({
    formatVersion: 2,
    database: json({ tables: [populated.index, empty.index] }),
    tables: 2,
    contents: [populated.contents, empty.contents]
  });
  const result = await verifyWorkspaceBackup(archive, await extractionDirectory(t));
  assert.deepEqual(result.database.tables.map(({ name, columns }) => ({ name, columns })), [
    { name: 'table', columns: databaseColumns }, { name: 'empty', columns: databaseColumns }
  ]);
  assert.deepEqual(await readRows(result.database.tables[0].rows), rows);
  assert.deepEqual(await readRows(result.database.tables[0].rows), rows);
  assert.deepEqual(await readRows(result.database.tables[1].rows), []);
});

test('rejects a modified v2 table and malformed row data before returning a snapshot', async (t) => {
  const valid = indexedTable('table', 'database/000001.ndjson', [{ name: 'original' }]);
  const modified = { ...valid.contents, data: Buffer.from('{"name":"modified"}\n') };
  await assert.rejects(
    verifyWorkspaceBackup(backupArchive({
      formatVersion: 2,
      database: json({ tables: [valid.index] }),
      tables: 1,
      contents: [modified]
    }), await extractionDirectory(t)),
    { code: 'BACKUP_CHECKSUM_MISMATCH' }
  );

  const malformed = indexedTable('table', 'database/000001.ndjson', [], {
    data: Buffer.from('["private fixture value"]\n'),
    rowCount: 1
  });
  await assert.rejects(
    verifyWorkspaceBackup(backupArchive({
      formatVersion: 2,
      database: json({ tables: [malformed.index] }),
      tables: 1,
      contents: [malformed.contents]
    }), await extractionDirectory(t)),
    (error) => {
      assert.equal(error.code, 'INVALID_BACKUP_DATABASE');
      assert.doesNotMatch(error.message, /private fixture value/u);
      return true;
    }
  );
});

test('rejects a false v2 row count and a mismatched manifest signature', async (t) => {
  const table = indexedTable('table', 'database/000001.ndjson', [{ name: 'Present' }], { rowCount: 2 });
  const sample = {
    formatVersion: 2,
    database: json({ tables: [table.index] }),
    tables: 1,
    contents: [table.contents]
  };
  await assert.rejects(verifyWorkspaceBackup(backupArchive(sample), await extractionDirectory(t)), {
    code: 'INVALID_BACKUP_DATABASE'
  });
  await assert.rejects(
    verifyWorkspaceBackup(backupArchive({ ...sample, signature: '0'.repeat(64) }), await extractionDirectory(t)),
    { code: 'INVALID_BACKUP_SIGNATURE' }
  );
});
