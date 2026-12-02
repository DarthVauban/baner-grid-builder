import app from './app.js';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { ensureBootstrapAdmin } from './modules/users/user.service.js';
import { startReminderWorker } from './modules/tasks/reminder.worker.js';
import { startPublicationWorker } from './modules/publications/publication.worker.js';
import { startBackupWorker } from './modules/backups/backup.worker.js';
import { startPhotoParserWorker } from './modules/catalog/photo-parser.worker.js';
import { startMobilePushWorker } from './modules/mobile/mobile-push.worker.js';
import { startHoroshopCatalogWorker } from './modules/search/horoshop/catalog.worker.js';
import { startHoroshopStickerWorker } from './modules/search/horoshop/sticker.service.js';
import { startHoroshopPopularityWorker } from './modules/search/horoshop/popularity.service.js';
import { startHoroshopFeedWorker } from './modules/search/horoshop/feeds.service.js';
import { startHoroshopProductFieldsWorker } from './modules/search/horoshop/product-fields.service.js';
import { startSmartSearchSsoCleanupWorker } from './modules/search/smart-search-sso.worker.js';
import { syncTelegramLocalApiRuntimeCredentials } from './modules/integrations/integration.service.js';

await runMigrations();
await ensureBootstrapAdmin();
await syncTelegramLocalApiRuntimeCredentials().catch((error) => {
  console.error('Could not synchronize Telegram Local Bot API credentials:', error?.message || error);
});

const server = app.listen(env.PORT, () => {
  console.log(`MT Workspace is running on port ${env.PORT}`);
});
const stopReminderWorker = env.NODE_ENV === 'test' ? () => {} : startReminderWorker();
const stopPublicationWorker = env.NODE_ENV === 'test' ? () => {} : startPublicationWorker();
const stopBackupWorker = env.NODE_ENV === 'test' ? () => {} : startBackupWorker();
const stopPhotoParserWorker = env.NODE_ENV === 'test' ? async () => {} : startPhotoParserWorker();
const stopMobilePushWorker = env.NODE_ENV === 'test' ? async () => {} : startMobilePushWorker();
const stopHoroshopCatalogWorker = env.NODE_ENV === 'test' ? () => {} : startHoroshopCatalogWorker();
const stopHoroshopStickerWorker = env.NODE_ENV === 'test' ? async () => {} : startHoroshopStickerWorker();
const stopHoroshopPopularityWorker = env.NODE_ENV === 'test' ? async () => {} : startHoroshopPopularityWorker();
const stopHoroshopFeedWorker = env.NODE_ENV === 'test' ? async () => {} : startHoroshopFeedWorker();
const stopHoroshopProductFieldsWorker = env.NODE_ENV === 'test' ? async () => {} : startHoroshopProductFieldsWorker();
const stopSmartSearchSsoCleanupWorker = env.NODE_ENV === 'test' ? () => {} : startSmartSearchSsoCleanupWorker();

async function shutdown(signal) {
  console.log(`${signal} received. Shutting down...`);
  stopReminderWorker();
  stopPublicationWorker();
  stopBackupWorker();
  await stopPhotoParserWorker();
  await stopMobilePushWorker();
  stopHoroshopCatalogWorker();
  await stopHoroshopStickerWorker();
  await stopHoroshopPopularityWorker();
  await stopHoroshopFeedWorker();
  await stopHoroshopProductFieldsWorker();
  stopSmartSearchSsoCleanupWorker();
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });

  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
