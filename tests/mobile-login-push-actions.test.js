import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';

process.env.NODE_ENV = 'test';
const nativePostgres = Boolean(process.env.MOBILE_LOGIN_ACTIONS_TEST_DATABASE_URL);
process.env.DATABASE_URL = process.env.MOBILE_LOGIN_ACTIONS_TEST_DATABASE_URL || 'pg-mem://mobile-login-push-actions';
process.env.JWT_SECRET = 'mobile-login-push-actions-test-secret-123456789';
process.env.MOBILE_TOKEN_PEPPER = 'mobile-login-push-actions-test-pepper-123456789';
process.env.MOBILE_PUSH_ENABLED = 'false';

const { default: app } = await import('../src/app.js');
const { pool, query } = await import('../src/db/pool.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { hashDeviceAccessToken } = await import('../src/modules/mobile/mobile-crypto.js');
const devices = [];
let userId;
let otherUserId;

before(async () => {
  await runMigrations();
  for (let i = 0; i < 2; i += 1) {
    const user = (await query(`INSERT INTO users (name,email,password_hash,role,status)
      VALUES ($1,$2,'unused-test-hash','manager','approved') RETURNING id`,
    [`Actions user ${i}`, `actions-user-${i}@test.local`])).rows[0];
    if (i === 0) userId = user.id;
    else otherUserId = user.id;
    for (const platform of i === 0 ? ['android', 'ios'] : ['android']) {
      const token = randomBytes(32).toString('base64url');
      const device = (await query(`INSERT INTO mobile_devices (user_id,name,platform,access_token_hash)
        VALUES ($1,$2,$3,$4) RETURNING id`, [user.id, `Actions ${i} ${platform}`, platform, hashDeviceAccessToken(token)])).rows[0];
      devices.push({ ...device, token, userId: user.id, platform });
    }
  }
});

beforeEach(async () => {
  await query('DELETE FROM mobile_push_outbox');
  await query('DELETE FROM mobile_login_requests');
  await query('UPDATE mobile_devices SET revoked_at=NULL,login_request_actions_contract_version=0');
});
after(async () => { await pool.end(); });

function register(device, input, targetId = device.id) {
  return request(app).put(`/api/mobile/devices/${targetId}/push-token`)
    .set('Authorization', `Bearer ${device.token}`)
    .send({ token: 'synthetic-fcm-token-actions-contract', platform: device.platform, ...input });
}

async function loginRequest(owner = userId, expiresAt = new Date(Date.now() + 240_000)) {
  return (await query(`INSERT INTO mobile_login_requests (user_id,challenge_hash,expires_at)
    VALUES ($1,$2,$3) RETURNING id`, [owner, randomUUID(), expiresAt])).rows[0].id;
}

test('actions version negotiates only Android v1 and downgrades unknown/omitted versions per device', async () => {
  for (const [version, expected] of [[1, 1], [2, 0], [2147483647, 0], [1, 1], [undefined, 0], [0, 0]]) {
    const input = { supportChatContractVersion: 1 };
    if (version !== undefined) input.loginRequestActionsContractVersion = version;
    await register(devices[0], input).expect(204);
    const row = (await query('SELECT * FROM mobile_devices WHERE id=$1', [devices[0].id])).rows[0];
    assert.equal(row.login_request_actions_contract_version, expected);
    assert.equal(row.support_chat_contract_version, 1);
    assert.equal(JSON.stringify(row).includes('synthetic-fcm-token'), false);
    assert.equal((await query('SELECT login_request_actions_contract_version AS version FROM mobile_devices WHERE id=$1', [devices[2].id])).rows[0].version, 0);
  }
  await register(devices[1], { loginRequestActionsContractVersion: 1 }).expect(204);
  assert.equal((await query('SELECT login_request_actions_contract_version AS version FROM mobile_devices WHERE id=$1', [devices[1].id])).rows[0].version, 0);
});

test('capability rejects malformed values and requires the matching active device/platform', async () => {
  await register(devices[0], { loginRequestActionsContractVersion: 1 }).expect(204);
  for (const version of ['1', null, -1, 0.5, 2147483648, true, {}]) {
    await register(devices[0], { loginRequestActionsContractVersion: version }).expect(422);
  }
  await register(devices[0], { loginRequestActionsContractVersion: 1 }, devices[2].id).expect(404);
  await register(devices[0], { platform: 'ios', loginRequestActionsContractVersion: 1 }).expect(422)
    .expect((res) => assert.equal(res.body.error.code, 'DEVICE_PLATFORM_MISMATCH'));
  await request(app).put(`/api/mobile/devices/${devices[0].id}/push-token`)
    .send({ token: 'synthetic-fcm-token-actions-contract', platform: 'android', loginRequestActionsContractVersion: 1 }).expect(401);
  assert.equal((await query('SELECT login_request_actions_contract_version AS version FROM mobile_devices WHERE id=$1', [devices[0].id])).rows[0].version, 1);
  await query('UPDATE mobile_devices SET revoked_at=NOW() WHERE id=$1', [devices[0].id]);
  await register(devices[0], { loginRequestActionsContractVersion: 1 }).expect(401)
    .expect((res) => assert.equal(res.body.error.code, 'DEVICE_REVOKED'));
});

test('notification decisions use existing auth, isolate accounts and keep duplicate decisions idempotent', async () => {
  const requestId = await loginRequest();
  for (const action of ['approve', 'deny']) {
    await request(app).post(`/api/mobile/login-requests/${requestId}/${action}`).expect(401);
    await request(app).post(`/api/mobile/login-requests/${requestId}/${action}`)
      .set('Authorization', `Bearer ${devices[2].token}`).expect(404)
      .expect((res) => assert.equal(res.body.error.code, 'LOGIN_REQUEST_NOT_FOUND'));
  }
  const own = await request(app).get('/api/mobile/login-requests')
    .set('Authorization', `Bearer ${devices[0].token}`).expect(200);
  assert.ok(own.body.data.items.some((item) => item.id === requestId && item.status === 'pending'));
  const other = await request(app).get('/api/mobile/login-requests')
    .set('Authorization', `Bearer ${devices[2].token}`).expect(200);
  assert.equal(other.body.data.items.some((item) => item.id === requestId), false);
  for (let n = 0; n < 2; n += 1) {
    await request(app).post(`/api/mobile/login-requests/${requestId}/approve`)
      .set('Authorization', `Bearer ${devices[0].token}`).expect(200)
      .expect((res) => assert.equal(res.body.data.status, 'approved'));
  }
  await request(app).post(`/api/mobile/login-requests/${requestId}/deny`)
    .set('Authorization', `Bearer ${devices[0].token}`).expect(409)
    .expect((res) => assert.equal(res.body.error.code, 'LOGIN_REQUEST_ALREADY_DECIDED'));
  assert.equal((await query("SELECT COUNT(*)::int AS n FROM mobile_security_events WHERE login_request_id=$1 AND event_type='login_approved'", [requestId])).rows[0].n, 1);

  const deniedId = await loginRequest();
  for (let n = 0; n < 2; n += 1) {
    await request(app).post(`/api/mobile/login-requests/${deniedId}/deny`)
      .set('Authorization', `Bearer ${devices[0].token}`).expect(200);
  }
  await request(app).post(`/api/mobile/login-requests/${deniedId}/approve`)
    .set('Authorization', `Bearer ${devices[0].token}`).expect(409);
  assert.equal((await query("SELECT COUNT(*)::int AS n FROM mobile_security_events WHERE login_request_id=$1 AND event_type='login_denied'", [deniedId])).rows[0].n, 1);
});

test('expired actions persist expiry and revoked devices cannot decide another pending request', async () => {
  const expiredId = await loginRequest(userId, new Date(Date.now() - 60_000));
  for (const action of ['approve', 'deny']) {
    await request(app).post(`/api/mobile/login-requests/${expiredId}/${action}`)
      .set('Authorization', `Bearer ${devices[0].token}`).expect(410)
      .expect((res) => assert.equal(res.body.error.code, 'LOGIN_REQUEST_EXPIRED'));
  }
  assert.equal((await query('SELECT status FROM mobile_login_requests WHERE id=$1', [expiredId])).rows[0].status, 'expired');
  const requestId = await loginRequest(otherUserId);
  await query('UPDATE mobile_devices SET revoked_at=NOW() WHERE id=$1', [devices[2].id]);
  await request(app).post(`/api/mobile/login-requests/${requestId}/approve`)
    .set('Authorization', `Bearer ${devices[2].token}`).expect(401);
  assert.equal((await query('SELECT status FROM mobile_login_requests WHERE id=$1', [requestId])).rows[0].status, 'pending');
});

test('concurrent opposite actions commit exactly one decision in PostgreSQL', { skip: !nativePostgres }, async () => {
  const requestId = await loginRequest();
  const replies = await Promise.all(['approve', 'deny'].map((action) => request(app)
    .post(`/api/mobile/login-requests/${requestId}/${action}`)
    .set('Authorization', `Bearer ${devices[0].token}`)));
  assert.deepEqual(replies.map((res) => res.status).sort(), [200, 409]);
  const winner = replies.find((res) => res.status === 200).body.data.status;
  assert.equal((await query('SELECT status FROM mobile_login_requests WHERE id=$1', [requestId])).rows[0].status, winner);
  assert.equal((await query("SELECT COUNT(*)::int AS n FROM mobile_security_events WHERE login_request_id=$1 AND event_type IN ('login_approved','login_denied')", [requestId])).rows[0].n, 1);
});
