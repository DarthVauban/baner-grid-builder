import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.MOBILE_PUSH_WORKER_TEST_DATABASE_URL || 'pg-mem://mobile-push-worker-tests';
process.env.JWT_SECRET = 'mobile-push-worker-test-secret-123456789';
process.env.MOBILE_TOKEN_PEPPER = 'mobile-push-worker-pepper-1234567890';
process.env.MOBILE_PUSH_ENABLED = 'false';
process.env.ADMIN_NAME = 'Push Worker Admin';
process.env.ADMIN_EMAIL = 'push-worker-admin@test.local';
process.env.ADMIN_PASSWORD = 'PushWorkerPassword123!';

const { pool, query } = await import('../src/db/pool.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { ensureBootstrapAdmin } = await import('../src/modules/users/user.service.js');
const { createNotification } = await import('../src/modules/notifications/notification.service.js');
const { encryptMobileValue, hashFcmToken } = await import('../src/modules/mobile/mobile-crypto.js');
const {
  processMobilePushOutbox,
  startMobilePushWorker
} = await import('../src/modules/mobile/mobile-push.worker.js');

let userId;

before(async () => {
  await runMigrations();
  await ensureBootstrapAdmin();
  const user = await query('SELECT id FROM users WHERE email = $1', [process.env.ADMIN_EMAIL]);
  userId = user.rows[0].id;
});

beforeEach(async () => {
  await query('DELETE FROM mobile_push_outbox');
  await query('DELETE FROM notifications');
  await query('DELETE FROM mobile_login_requests');
  await query('DELETE FROM mobile_devices');
});

after(async () => {
  await pool.end();
});

async function createPushDevice(name, token, { platform = 'android', actionsVersion = 0, ownerId = userId } = {}) {
  const encrypted = encryptMobileValue(token, 'fcm-token');
  const result = await query(
    `INSERT INTO mobile_devices (
       user_id, name, platform, access_token_hash,
       fcm_token_ciphertext, fcm_token_iv, fcm_token_tag, fcm_token_hash,
       login_request_actions_contract_version
     ) VALUES ($1, $2, $8, $3, $4, $5, $6, $7, $9)
     RETURNING id`,
    [
      ownerId,
      name,
      `access-hash-${name}`,
      encrypted.ciphertext,
      encrypted.iv,
      encrypted.tag,
      hashFcmToken(token),
      platform,
      actionsVersion
    ]
  );
  return result.rows[0].id;
}

function firebaseError(code) {
  const error = new Error('Firebase rejected a hidden registration token.');
  error.code = code;
  return error;
}

async function queueLoginPush(deviceId, { ownerId = userId, expiresAt, status = 'pending' }) {
  const login = (await query(`INSERT INTO mobile_login_requests (user_id,challenge_hash,expires_at,status)
    VALUES ($1,$2,$3,$4) RETURNING id`, [ownerId, randomUUID(), expiresAt, status])).rows[0];
  await query(`INSERT INTO mobile_push_outbox (device_id,kind,login_request_id,payload)
    VALUES ($1,'login_request',$2,'{}'::JSONB)`, [deviceId, login.id]);
  return login.id;
}

test('push worker delivers a safe workspace notification payload', async () => {
  const token = 'raw-fcm-success-token-that-must-not-be-logged';
  const deviceId = await createPushDevice('success', token);
  const notificationId = await createNotification(pool, {
    userId,
    type: 'application_created',
    title: 'Нова заявка',
    message: 'Надійшла нова заявка.'
  });
  const sent = [];
  const summary = await processMobilePushOutbox({
    messaging: { send: async (message) => { sent.push(message); return 'message-id'; } },
    now: new Date('2030-08-12T12:00:00.000Z')
  });

  assert.deepEqual(summary, { claimed: 1, delivered: 1, retried: 0, failed: 0 });
  assert.deepEqual(sent, [{
    token,
    data: {
      kind: 'workspace_notification',
      notificationId,
      deploymentId: 'mt-workspace-test',
      environment: 'test',
      targetDeviceId: deviceId
    },
    notification: { title: 'Нова заявка', body: 'Надійшла нова заявка.' },
    android: { ttl: 86_400_000 }
  }]);
  const outbox = await query('SELECT status, attempts, processed_at, last_error FROM mobile_push_outbox');
  assert.equal(outbox.rows[0].status, 'delivered');
  assert.equal(outbox.rows[0].attempts, 1);
  assert.ok(outbox.rows[0].processed_at);
  assert.equal(outbox.rows[0].last_error, null);
});

test('push worker retries transient Firebase errors with exponential backoff', async () => {
  await createPushDevice('retry', 'raw-fcm-retry-token-that-must-not-be-logged');
  await createNotification(pool, {
    userId,
    type: 'task_reminder',
    title: 'Нагадування',
    message: 'Перевірте справу.'
  });
  const now = new Date('2030-08-12T12:00:00.000Z');
  const first = await processMobilePushOutbox({
    messaging: { send: async () => { throw firebaseError('messaging/internal-error'); } },
    now
  });
  assert.deepEqual(first, { claimed: 1, delivered: 0, retried: 1, failed: 0 });
  const retry = await query('SELECT status, attempts, available_at, last_error FROM mobile_push_outbox');
  assert.equal(retry.rows[0].status, 'retry');
  assert.equal(retry.rows[0].attempts, 1);
  assert.equal(new Date(retry.rows[0].available_at).toISOString(), '2030-08-12T12:00:30.000Z');
  assert.equal(retry.rows[0].last_error, 'messaging/internal-error');
  assert.equal(JSON.stringify(retry.rows[0]).includes('raw-fcm-retry-token'), false);

  const second = await processMobilePushOutbox({
    messaging: { send: async () => 'message-id' },
    now: new Date('2030-08-12T12:00:31.000Z')
  });
  assert.deepEqual(second, { claimed: 1, delivered: 1, retried: 0, failed: 0 });
});

test('invalid Firebase token is cleared without revoking the device', async () => {
  const deviceId = await createPushDevice('invalid', 'raw-fcm-invalid-token-that-must-not-be-logged');
  await createNotification(pool, {
    userId,
    type: 'publication_updated',
    title: 'Публікацію оновлено',
    message: 'Оновлено дані публікації.'
  });
  const summary = await processMobilePushOutbox({
    messaging: {
      send: async () => { throw firebaseError('messaging/registration-token-not-registered'); }
    },
    now: new Date('2030-08-12T12:00:00.000Z')
  });

  assert.deepEqual(summary, { claimed: 1, delivered: 0, retried: 0, failed: 1 });
  const device = await query('SELECT * FROM mobile_devices WHERE id = $1', [deviceId]);
  assert.equal(device.rows[0].revoked_at, null);
  assert.equal(device.rows[0].fcm_token_ciphertext, null);
  assert.equal(device.rows[0].fcm_token_hash, null);
  const outbox = await query('SELECT status, last_error FROM mobile_push_outbox');
  assert.deepEqual(outbox.rows[0], {
    status: 'failed',
    last_error: 'messaging/registration-token-not-registered'
  });
});

test('login request push contains only request id and respects challenge TTL', async () => {
  const token = 'raw-fcm-login-token-that-must-not-be-logged';
  const deviceId = await createPushDevice('login', token);
  const now = new Date('2030-08-12T12:00:00.000Z');
  const expiresAt = new Date(now.getTime() + 4 * 60 * 1000);
  const loginRequest = await query(
    `INSERT INTO mobile_login_requests (user_id, challenge_hash, expires_at)
     VALUES ($1, 'push-worker-login-challenge', $2)
     RETURNING id`,
    [userId, expiresAt]
  );
  await query(
    `INSERT INTO mobile_push_outbox (device_id, kind, login_request_id, payload)
     VALUES ($1, 'login_request', $2, $3::JSONB)`,
    [
      deviceId,
      loginRequest.rows[0].id,
      JSON.stringify({ kind: 'login_request', requestId: loginRequest.rows[0].id })
    ]
  );
  const sent = [];
  await processMobilePushOutbox({
    messaging: { send: async (message) => { sent.push(message); return 'message-id'; } },
    now
  });

  assert.deepEqual(sent, [{
    token,
    data: {
      kind: 'login_request',
      requestId: loginRequest.rows[0].id,
      deploymentId: 'mt-workspace-test',
      environment: 'test',
      targetDeviceId: deviceId
    },
    notification: {
      title: 'Новий запит на вхід',
      body: 'Відкрийте MT Workspace, щоб підтвердити або відхилити вхід.'
    },
    android: { priority: 'high', ttl: 240_000 }
  }]);
});

test('Android actions v1 is data-only with scoped string routing and actual expiry TTL', async () => {
  const token = 'synthetic-shared-installation-fcm-token';
  const otherUser = (await query(`INSERT INTO users(name,email,password_hash,role,status)
    VALUES('Other account','other-actions@test.local','unused','manager','approved') RETURNING id`)).rows[0].id;
  const first = await createPushDevice('actions-first', token, { actionsVersion: 1 });
  const second = await createPushDevice('actions-second', token, { actionsVersion: 1, ownerId: otherUser });
  const now = new Date('2030-08-12T12:00:00.000Z');
  const expiresAt = new Date(now.getTime() + 123_000);
  const firstRequest = await queueLoginPush(first, { expiresAt });
  const secondRequest = await queueLoginPush(second, { expiresAt, ownerId: otherUser });
  const sent = [];
  const summary = await processMobilePushOutbox({ now,
    messaging: { send: async (message) => { sent.push(message); return 'message-id'; } } });
  assert.equal(summary.delivered, 2);
  for (const [deviceId, requestId] of [[first, firstRequest], [second, secondRequest]]) {
    const message = sent.find((item) => item.data.targetDeviceId === deviceId);
    assert.deepEqual(message, { token, data: {
      kind: 'login_request', requestId, deploymentId: 'mt-workspace-test', environment: 'test',
      targetDeviceId: deviceId, schemaVersion: '1', expiresAt: expiresAt.toISOString()
    }, android: { priority: 'high', ttl: 123_000 } });
    assert.ok(Object.values(message.data).every((value) => typeof value === 'string'));
    assert.equal('notification' in message, false);
  }
});

test('iOS remains legacy even with an unsupported actions capability on its row', async () => {
  const token = 'synthetic-ios-legacy-token';
  const deviceId = await createPushDevice('ios-legacy', token, { platform: 'ios', actionsVersion: 1 });
  const now = new Date('2030-08-12T12:00:00.000Z');
  const requestId = await queueLoginPush(deviceId, { expiresAt: new Date(now.getTime() + 900_000) });
  const sent = [];
  await processMobilePushOutbox({ now, messaging: { send: async (message) => { sent.push(message); return 'id'; } } });
  assert.deepEqual(sent, [{ token, data: { kind: 'login_request', requestId,
    deploymentId: 'mt-workspace-test', environment: 'test', targetDeviceId: deviceId },
  notification: { title: 'Новий запит на вхід', body: 'Відкрийте MT Workspace, щоб підтвердити або відхилити вхід.' },
  android: { priority: 'high', ttl: 300_000 } }]);
});

test('actions pushes suppress expired, decided, revoked and wrong-account targets', async () => {
  const otherUser = (await query(`INSERT INTO users(name,email,password_hash,role,status)
    VALUES('Wrong account','wrong-actions@test.local','unused','manager','approved') RETURNING id`)).rows[0].id;
  const now = new Date('2030-08-12T12:00:00.000Z');
  const pendingExpiry = new Date(now.getTime() + 120_000);
  for (const state of ['expired', 'approved', 'denied', 'revoked', 'wrong-account']) {
    const deviceId = await createPushDevice(`suppressed-${state}`, `synthetic-token-${state}`, { actionsVersion: 1 });
    if (state === 'revoked') await query('UPDATE mobile_devices SET revoked_at=NOW() WHERE id=$1', [deviceId]);
    await queueLoginPush(deviceId, { ownerId: state === 'wrong-account' ? otherUser : userId,
      expiresAt: state === 'expired' ? new Date(now.getTime() - 1) : pendingExpiry,
      status: ['approved', 'denied'].includes(state) ? state : 'pending' });
  }
  let sends = 0;
  const summary = await processMobilePushOutbox({ now, messaging: { send: async () => { sends += 1; return 'id'; } } });
  assert.equal(sends, 0);
  assert.equal(summary.failed, 5);
  const rows = (await query('SELECT last_error FROM mobile_push_outbox')).rows;
  assert.equal(rows.filter((row) => row.last_error === 'LOGIN_REQUEST_EXPIRED').length, 3);
  assert.ok(rows.some((row) => row.last_error === 'DEVICE_REVOKED'));
  assert.ok(rows.some((row) => row.last_error === 'LOGIN_REQUEST_UNAVAILABLE'));
});

test('a transient login push retry does not send an action after request expiry', async () => {
  const deviceId = await createPushDevice('short-expiry', 'synthetic-short-expiry-token', { actionsVersion: 1 });
  const now = new Date('2030-08-12T12:00:00.000Z');
  await queueLoginPush(deviceId, { expiresAt: new Date(now.getTime() + 5000) });
  const first = await processMobilePushOutbox({ now, messaging: { send: async () => { throw firebaseError('messaging/internal-error'); } } });
  assert.equal(first.retried, 1);
  let sends = 0;
  const second = await processMobilePushOutbox({ now: new Date(now.getTime() + 31_000),
    messaging: { send: async () => { sends += 1; return 'id'; } } });
  assert.equal(second.failed, 1);
  assert.equal(sends, 0);
});

test('disabled push processing does not initialize Firebase', async () => {
  assert.deepEqual(await processMobilePushOutbox(), {
    claimed: 0,
    delivered: 0,
    retried: 0,
    failed: 0
  });
});

test('worker stop waits for the active delivery cycle', async () => {
  await createPushDevice('shutdown', 'raw-fcm-shutdown-token-that-must-not-be-logged');
  await createNotification(pool, {
    userId,
    type: 'task_reminder',
    title: 'Нагадування',
    message: 'Перевірте справу.'
  });
  let releaseSend;
  const sendStarted = new Promise((resolve) => {
    releaseSend = resolve;
  });
  let confirmDeliveryStarted;
  const deliveryStarted = new Promise((resolve) => {
    confirmDeliveryStarted = resolve;
  });
  const stop = startMobilePushWorker({
    intervalMs: 60_000,
    messaging: {
      send: async () => {
        confirmDeliveryStarted();
        await sendStarted;
        return 'message-id';
      }
    }
  });

  await deliveryStarted;
  let stopped = false;
  const stopping = stop().then(() => { stopped = true; });
  await Promise.resolve();
  assert.equal(stopped, false);
  releaseSend();
  await stopping;
  assert.equal(stopped, true);
  const outbox = await query('SELECT status FROM mobile_push_outbox');
  assert.equal(outbox.rows[0].status, 'delivered');
});
