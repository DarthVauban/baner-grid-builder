import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { writeDatabaseSnapshot } from '../src/modules/backups/backup-database-export.js';

const tableName = 'events"with_quote';

function cursorDatabase(rows) {
  const queries = [];
  let offset = 0;
  const db = {
    async query(sql, params) {
      queries.push(sql);
      if (sql.includes('FROM information_schema.tables')) {
        return { rows: [{ table_name: tableName }, { table_name: 'schema_migrations' }] };
      }
      if (sql.includes('FROM information_schema.columns')) {
        assert.deepEqual(params, [tableName]);
        return { rows: [
          { column_name: 'id', udt_name: 'int4' },
          { column_name: 'payload', udt_name: 'bytea' },
          { column_name: 'created_at', udt_name: 'timestamptz' },
          { column_name: 'title', udt_name: 'text' }
        ] };
      }
      if (sql.startsWith('FETCH FORWARD ')) {
        const size = Number(/^FETCH FORWARD (\d+) FROM mt_backup_rows$/u.exec(sql)?.[1]);
        assert.ok(Number.isSafeInteger(size) && size > 0 && size < rows.length);
        const batch = rows.slice(offset, offset + size);
        offset += batch.length;
        return { rows: batch };
      }
      if (sql.includes('FROM schema_migrations')) return { rows: [{ name: '119_example.sql' }] };
      assert.ok([
        'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
        'DECLARE mt_backup_rows NO SCROLL CURSOR FOR SELECT * FROM public."events""with_quote"',
        'CLOSE mt_backup_rows', 'COMMIT', 'ROLLBACK'
      ].includes(sql), sql);
      return { rows: [] };
    }
  };
  return { db, queries };
}

test('exports bounded cursor batches and preserves row encodings, checksums and the migration name', async (context) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'mt-backup-db-export-test-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const instant = new Date('2026-12-02T03:00:00Z');
  const rows = Array.from({ length: 257 }, (_, id) => ({
    id, payload: Buffer.from('data'), created_at: instant, title: 'Резервна копія\nДругий рядок'
  }));
  const { db, queries } = cursorDatabase(rows);

  const snapshot = await writeDatabaseSnapshot(db, directory);
  const [entry] = snapshot.entries;
  const content = await readFile(entry.filePath);
  const decoded = content.toString('utf8').trimEnd().split('\n').map((line) => JSON.parse(line));
  assert.equal(entry.name, 'database/000001.ndjson');
  assert.equal(entry.sha256, createHash('sha256').update(content).digest('hex'));
  assert.equal(snapshot.sourceBytes, content.length);
  assert.equal(snapshot.schemaMigration, '119_example.sql');
  assert.deepEqual(snapshot.index.tables, [{
    name: tableName, entry: entry.name, size: content.length, sha256: entry.sha256, rowCount: rows.length,
    columns: [
      { name: 'id', udtName: 'int4' }, { name: 'payload', udtName: 'bytea' },
      { name: 'created_at', udtName: 'timestamptz' }, { name: 'title', udtName: 'text' }
    ]
  }]);
  assert.equal(decoded.length, rows.length);
  assert.deepEqual(decoded[0], {
    id: 0, payload: { __mtBackupType: 'buffer', base64: 'ZGF0YQ==' },
    created_at: instant.toISOString(), title: rows[0].title
  });
  assert.equal(decoded.at(-1).id, rows.at(-1).id);
  assert.equal(queries[0], 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.ok(queries.filter((sql) => sql.startsWith('FETCH FORWARD ')).length > 1);
  assert.deepEqual(queries.slice(-3), ['CLOSE mt_backup_rows', 'SELECT name FROM schema_migrations ORDER BY name DESC LIMIT 1', 'COMMIT']);
});

test('rolls back the cursor snapshot when the UTF-8 source limit is exceeded', async (context) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'mt-backup-db-limit-test-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const rows = Array.from({ length: 257 }, () => ({ title: 'Копія' }));
  const { db, queries } = cursorDatabase(rows);
  const maxBytes = JSON.stringify(rows[0]).length + 1;

  await assert.rejects(writeDatabaseSnapshot(db, directory, { maxBytes }), { code: 'BACKUP_SOURCE_TOO_LARGE', status: 413 });
  assert.equal(queries.at(-1), 'ROLLBACK');
  assert.equal(queries.filter((sql) => sql.startsWith('FETCH FORWARD ')).length, 1);
  assert.ok(!queries.includes('COMMIT'));
});
