import crypto from 'node:crypto';
import { env } from '../../config/env.js';

const mebibyte = 1024 * 1024;
export const BACKUP_FORMAT = 'mt-workspace-backup';
export const BACKUP_FORMAT_VERSION = 2;
export const MAX_BACKUP_SOURCE_BYTES = 2_048 * mebibyte;
export const MAX_BACKUP_ROW_BYTES = 64 * mebibyte;
export const MAX_BACKUP_METADATA_BYTES = 32 * mebibyte;
export const MAX_RESTORE_ARCHIVE_BYTES = 520 * mebibyte;
export const MAX_UNCOMPRESSED_BACKUP_BYTES = MAX_BACKUP_SOURCE_BYTES + 128 * mebibyte;

const backupSigningKey = crypto.scryptSync(env.JWT_SECRET, 'mt-workspace-backups-v1', 32);

export class BackupError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'BackupError';
    this.status = status;
    this.code = code;
  }
}

export function quoteIdentifier(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

export function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function backupSourceTooLargeMessage(actualBytes, includesMedia = false, limitBytes = MAX_BACKUP_SOURCE_BYTES) {
  const actualMiB = Math.ceil(actualBytes / mebibyte);
  const limitMiB = limitBytes / mebibyte;
  const source = includesMedia ? 'Дані й медіафайли резервної копії' : 'Дані резервної копії';
  return `${source} займають приблизно ${actualMiB} МіБ і перевищують безпечний ліміт ${limitMiB} МіБ.`;
}

export function signManifest(manifest) {
  return crypto.createHmac('sha256', backupSigningKey).update(JSON.stringify(manifest)).digest('hex');
}
