import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip, createGunzip, gzipSync, gunzipSync } from 'node:zlib';
import {
  BackupError,
  MAX_RESTORE_ARCHIVE_BYTES,
  MAX_UNCOMPRESSED_BACKUP_BYTES
} from './backup-format.js';

const TAR_BLOCK_SIZE = 512;
const LEGACY_MAX_UNCOMPRESSED_BACKUP_BYTES = 640 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 100_000;
const STREAM_CHUNK_BYTES = 64 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function assertArchivePath(name) {
  if (!name || Buffer.byteLength(name, 'utf8') > 100) throw new Error('INVALID_ARCHIVE_PATH');
  if (name.startsWith('/') || name.includes('\\') || name.split('/').includes('..')) {
    throw new Error('INVALID_ARCHIVE_PATH');
  }
}

function writeString(buffer, offset, length, value) {
  const source = Buffer.from(String(value), 'utf8');
  source.copy(buffer, offset, 0, Math.min(source.length, length));
}

function writeOctal(buffer, offset, length, value) {
  const digits = Math.max(0, Number(value) || 0).toString(8).padStart(length - 1, '0').slice(-(length - 1));
  writeString(buffer, offset, length, `${digits}\0`);
}

function createTarHeader(name, size, modifiedAt = new Date()) {
  assertArchivePath(name);
  const header = Buffer.alloc(TAR_BLOCK_SIZE, 0);
  writeString(header, 0, 100, name);
  writeOctal(header, 100, 8, 0o600);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, Math.floor(modifiedAt.getTime() / 1000));
  header.fill(0x20, 148, 156);
  header[156] = '0'.charCodeAt(0);
  writeString(header, 257, 6, 'ustar');
  writeString(header, 263, 2, '00');
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  const checksumDigits = checksum.toString(8).padStart(6, '0').slice(-6);
  writeString(header, 148, 8, `${checksumDigits}\0 `);
  return header;
}

export function createBackupArchive(entries, { modifiedAt = new Date() } = {}) {
  const chunks = [];

  for (const entry of entries) {
    assertArchivePath(entry.name);
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    chunks.push(createTarHeader(entry.name, data.length, modifiedAt), data);
    const padding = paddingSize(data.length);
    if (padding) chunks.push(Buffer.alloc(padding, 0));
  }

  chunks.push(Buffer.alloc(TAR_BLOCK_SIZE * 2, 0));
  return gzipSync(Buffer.concat(chunks), { level: 9 });
}

function readString(buffer, offset, length) {
  const end = buffer.indexOf(0, offset);
  const boundedEnd = end === -1 || end > offset + length ? offset + length : end;
  return buffer.toString('utf8', offset, boundedEnd).trim();
}

function isEmptyBlock(buffer, offset) {
  for (let index = offset; index < offset + TAR_BLOCK_SIZE; index += 1) {
    if (buffer[index] !== 0) return false;
  }
  return true;
}

export function readBackupArchive(archive) {
  let tar;
  try {
    tar = gunzipSync(archive, { maxOutputLength: LEGACY_MAX_UNCOMPRESSED_BACKUP_BYTES });
  } catch {
    throw new Error('INVALID_BACKUP_ARCHIVE');
  }

  const entries = new Map();
  let offset = 0;

  while (offset + TAR_BLOCK_SIZE <= tar.length) {
    if (isEmptyBlock(tar, offset)) break;
    const name = readString(tar, offset, 100);
    assertArchivePath(name);
    const sizeText = readString(tar, offset + 124, 12);
    const size = Number.parseInt(sizeText || '0', 8);
    const type = String.fromCharCode(tar[offset + 156] || 48);
    if (!Number.isSafeInteger(size) || size < 0 || type !== '0') throw new Error('INVALID_BACKUP_ARCHIVE');

    const dataStart = offset + TAR_BLOCK_SIZE;
    const dataEnd = dataStart + size;
    if (dataEnd > tar.length || entries.has(name)) throw new Error('INVALID_BACKUP_ARCHIVE');
    entries.set(name, Buffer.from(tar.subarray(dataStart, dataEnd)));
    offset = dataStart + Math.ceil(size / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;
  }

  return entries;
}

function invalidArchive() {
  return new BackupError(422, 'INVALID_BACKUP_ARCHIVE', 'Архів резервної копії пошкоджений або має невідомий формат.');
}

function assertStreamEntryName(name) {
  if (typeof name !== 'string' || !name || Buffer.byteLength(name, 'utf8') > 100
    || /[\u0000-\u001f\u007f:\\]/u.test(name)
    || name.split('/').some((segment) => !segment || segment === '.' || segment === '..')) {
    throw invalidArchive();
  }
}

function paddingSize(size) {
  return (TAR_BLOCK_SIZE - (size % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
}

async function* writeTarEntries(entries, modifiedAt) {
  const names = new Set();
  let total = TAR_BLOCK_SIZE * 2;
  for (const entry of entries) {
    const { name, data, filePath } = entry;
    assertStreamEntryName(name);
    const size = Buffer.isBuffer(data) ? data.length : entry.size;
    if (names.has(name) || names.size >= MAX_ARCHIVE_ENTRIES || !Number.isSafeInteger(size) || size < 0
      || (!Buffer.isBuffer(data) && typeof filePath !== 'string')) {
      throw invalidArchive();
    }
    names.add(name);
    const padding = paddingSize(size);
    total += TAR_BLOCK_SIZE + size + padding;
    if (total > MAX_UNCOMPRESSED_BACKUP_BYTES) {
      throw new BackupError(413, 'BACKUP_ARCHIVE_TOO_LARGE', 'Розпакований архів перевищує безпечний ліміт.');
    }
    yield createTarHeader(name, size, modifiedAt);
    if (Buffer.isBuffer(data)) {
      yield data;
    } else {
      let bytes = 0;
      for await (const chunk of createReadStream(filePath, { highWaterMark: STREAM_CHUNK_BYTES })) {
        bytes += chunk.length;
        if (bytes > size) throw invalidArchive();
        yield chunk;
      }
      if (bytes !== size) throw invalidArchive();
    }
    if (padding) yield Buffer.alloc(padding);
  }
  yield Buffer.alloc(TAR_BLOCK_SIZE * 2);
}

export async function writeBackupArchive(entries, archivePath, {
  modifiedAt = new Date(),
  maxCompressedBytes = MAX_RESTORE_ARCHIVE_BYTES
} = {}) {
  if (!Number.isSafeInteger(maxCompressedBytes) || maxCompressedBytes <= 0) {
    throw new TypeError('The archive size limit must be a positive integer.');
  }
  let sizeBytes = 0;
  const limit = new Transform({
    transform(chunk, encoding, callback) {
      sizeBytes += chunk.length;
      if (sizeBytes > maxCompressedBytes) {
        const limitMiB = Math.floor(maxCompressedBytes / (1024 * 1024));
        const error = new BackupError(413, 'BACKUP_ARCHIVE_TOO_LARGE',
          `Стиснений архів перевищує безпечний ліміт ${limitMiB} МіБ.`);
        error.sizeBytes = sizeBytes;
        callback(error);
      } else {
        callback(null, chunk);
      }
    }
  });
  await pipeline(
    Readable.from(writeTarEntries(entries, modifiedAt), { objectMode: false }),
    createGzip({ level: 9 }),
    limit,
    createWriteStream(archivePath, { flags: 'wx', mode: 0o600 })
  );
  return { sizeBytes };
}

function tarReader(source) {
  const chunks = source[Symbol.asyncIterator]();
  let chunk = Buffer.alloc(0);
  let total = 0;

  async function pull() {
    const { done, value } = await chunks.next();
    if (done) return null;
    total += value.length;
    if (total > MAX_UNCOMPRESSED_BACKUP_BYTES) throw invalidArchive();
    return value;
  }

  async function* take(bytes) {
    while (bytes > 0) {
      if (!chunk.length) chunk = await pull();
      if (!chunk) throw invalidArchive();
      const size = Math.min(bytes, chunk.length);
      const next = chunk.subarray(0, size);
      chunk = chunk.subarray(size);
      bytes -= size;
      yield next;
    }
  }

  return {
    take,
    async exact(bytes) {
      const buffer = Buffer.allocUnsafe(bytes);
      let offset = 0;
      for await (const next of take(bytes)) {
        next.copy(buffer, offset);
        offset += next.length;
      }
      return buffer;
    },
    async finish() {
      while (chunk) {
        if (chunk.some((byte) => byte !== 0)) throw invalidArchive();
        chunk = await pull();
      }
    }
  };
}

function parseOctalField(header, offset, length) {
  const digits = header.toString('latin1', offset, offset + length).match(/^[ \0]*([0-7]+)[ \0]*$/u)?.[1];
  if (!digits) throw invalidArchive();
  return Number.parseInt(digits, 8);
}

function describeTarEntry(header) {
  // The backup writer uses regular files and stores the complete name in the 100-byte name field.
  if (![0, 48].includes(header[156]) || header.subarray(345, 500).some((byte) => byte !== 0)) throw invalidArchive();
  const checksum = header.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
  if (parseOctalField(header, 148, 8) !== checksum) throw invalidArchive();
  const nameField = header.subarray(0, 100);
  const nameEnd = nameField.indexOf(0);
  const name = utf8.decode(nameEnd < 0 ? nameField : nameField.subarray(0, nameEnd));
  assertStreamEntryName(name);
  return { name, size: parseOctalField(header, 124, 12) };
}

async function extractTarEntries(source, directory) {
  const entries = new Map();
  const reader = tarReader(source);
  let expectedTotal = TAR_BLOCK_SIZE * 2;
  while (true) {
    const header = await reader.exact(TAR_BLOCK_SIZE);
    if (isEmptyBlock(header, 0)) {
      if (!isEmptyBlock(await reader.exact(TAR_BLOCK_SIZE), 0)) throw invalidArchive();
      await reader.finish();
      return entries;
    }
    const { name, size } = describeTarEntry(header);
    const padding = paddingSize(size);
    expectedTotal += TAR_BLOCK_SIZE + size + padding;
    if (entries.has(name) || entries.size >= MAX_ARCHIVE_ENTRIES || expectedTotal > MAX_UNCOMPRESSED_BACKUP_BYTES) {
      throw invalidArchive();
    }

    const filePath = path.join(directory, `entry-${entries.size}`);
    const hash = createHash('sha256');
    await pipeline(
      reader.take(size),
      async function* (chunks) {
        for await (const chunk of chunks) {
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(filePath, { flags: 'wx', mode: 0o600 })
    );
    if (padding && (await reader.exact(padding)).some((byte) => byte !== 0)) throw invalidArchive();
    entries.set(name, { filePath, size, sha256: hash.digest('hex') });
  }
}

function* bufferChunks(buffer) {
  for (let offset = 0; offset < buffer.length; offset += STREAM_CHUNK_BYTES) {
    yield buffer.subarray(offset, offset + STREAM_CHUNK_BYTES);
  }
}

export async function extractBackupArchive(archive, directory) {
  if (!Buffer.isBuffer(archive) || !archive.length || archive.length > MAX_RESTORE_ARCHIVE_BYTES) {
    throw invalidArchive();
  }
  try {
    return await pipeline(
      Readable.from(bufferChunks(archive), { objectMode: false }),
      createGunzip(),
      (source) => extractTarEntries(source, directory)
    );
  } catch (error) {
    if (error instanceof BackupError) throw error;
    if (['EACCES', 'EMFILE', 'ENOSPC', 'EROFS'].includes(error?.code)) {
      throw new BackupError(503, 'BACKUP_STORAGE_UNAVAILABLE', 'Не вдалося записати тимчасові файли резервної копії.');
    }
    throw invalidArchive();
  }
}

export const backupArchiveLimits = {
  maxUncompressedBytes: LEGACY_MAX_UNCOMPRESSED_BACKUP_BYTES
};
