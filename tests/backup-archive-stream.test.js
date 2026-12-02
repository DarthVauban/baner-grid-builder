import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import {
  createBackupArchive,
  extractBackupArchive,
  readBackupArchive,
  writeBackupArchive
} from '../src/modules/backups/backup-archive.js';

async function workspace(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'mt-backup-archive-test-'));
  t.after(async () => {
    for (const name of await readdir(directory)) await unlink(path.join(directory, name));
    await rmdir(directory);
  });
  return directory;
}

test('streams files and buffers into a compatible tar and hashes extracted entries', async (t) => {
  const directory = await workspace(t);
  const sourcePath = path.join(directory, 'source');
  const archivePath = path.join(directory, 'backup.tar.gz');
  const source = Buffer.alloc(200_019);
  for (let index = 0; index < source.length; index += 1) source[index] = index % 251;
  await writeFile(sourcePath, source);

  const { sizeBytes } = await writeBackupArchive([
    { name: 'manifest.json', data: Buffer.from('{}') },
    { name: 'media/фото.webp', filePath: sourcePath, size: source.length },
    { name: 'database/empty.ndjson', data: Buffer.alloc(0) }
  ], archivePath);

  const compressed = await readFile(archivePath);
  assert.equal(sizeBytes, compressed.length);
  assert.deepEqual(readBackupArchive(compressed).get('media/фото.webp'), source);
  const extracted = await extractBackupArchive(compressed, directory);
  assert.equal(extracted.size, 3);
  const media = extracted.get('media/фото.webp');
  assert.equal(media.size, source.length);
  assert.equal(media.sha256, createHash('sha256').update(source).digest('hex'));
  assert.deepEqual(await readFile(media.filePath), source);
  assert.equal((await readFile(extracted.get('database/empty.ndjson').filePath)).length, 0);
});

test('stops output at the compressed byte limit', async (t) => {
  const directory = await workspace(t);
  const archivePath = path.join(directory, 'limited.tar.gz');
  await assert.rejects(
    writeBackupArchive([{ name: 'database.json', data: Buffer.from('{}') }], archivePath, { maxCompressedBytes: 32 }),
    (error) => error.code === 'BACKUP_ARCHIVE_TOO_LARGE' && error.sizeBytes > 32
  );
  assert.ok((await readFile(archivePath)).length <= 32);
});

test('reads legacy archives and rejects truncated tar and unsafe entry names', async (t) => {
  const directory = await workspace(t);
  const data = Buffer.from('{"tables":[]}');
  const legacy = createBackupArchive([{ name: 'database.json', data }]);
  const extracted = await extractBackupArchive(legacy, directory);
  assert.deepEqual(await readFile(extracted.get('database.json').filePath), data);
  await unlink(extracted.get('database.json').filePath);

  const invalid = [
    gzipSync(gunzipSync(legacy).subarray(0, -512)),
    legacy.subarray(0, -1),
    createBackupArchive([{ name: 'media//unsafe', data }]),
    createBackupArchive([{ name: 'database.json', data }, { name: 'database.json', data }])
  ];
  for (const archive of invalid) {
    await assert.rejects(extractBackupArchive(archive, directory), { code: 'INVALID_BACKUP_ARCHIVE' });
    for (const name of await readdir(directory)) await unlink(path.join(directory, name));
  }
});

test('rejects non-regular tar entries even with a valid header checksum', async (t) => {
  const directory = await workspace(t);
  const tar = gunzipSync(createBackupArchive([{ name: 'database.json', data: Buffer.from('{}') }]));
  const header = tar.subarray(0, 512);
  header[156] = '2'.charCodeAt(0);
  header.fill(32, 148, 156);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8);

  await assert.rejects(extractBackupArchive(gzipSync(tar), directory), { code: 'INVALID_BACKUP_ARCHIVE' });
  assert.deepEqual(await readdir(directory), []);
});
