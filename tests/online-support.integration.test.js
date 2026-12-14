import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { once } from 'node:events';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'pg-mem://online-support-tests';
process.env.JWT_SECRET = '0123456789abcdef0123456789abcdef';
process.env.COOKIE_SECURE = 'false';
process.env.APP_ORIGIN = 'http://localhost:3000';
process.env.ADMIN_NAME = 'Support Admin';
process.env.ADMIN_EMAIL = 'support-admin@test.local';
process.env.ADMIN_PASSWORD = 'AdminPassword123!';

const { default: app } = await import('../src/app.js');
const { pool } = await import('../src/db/pool.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { ensureBootstrapAdmin } = await import('../src/modules/users/user.service.js');
const { sendSupportOperatorMessage } = await import('../src/modules/support-chat/support-chat.operator.service.js');

const admin = request.agent(app);
let siteId;
let visitorToken;
let conversationId;

const visitorAuth = () => ({ Authorization: `Bearer ${visitorToken}` });

before(async () => {
  await runMigrations();
  await ensureBootstrapAdmin();
  await admin.post('/api/auth/login')
    .send({ email: 'support-admin@test.local', password: 'AdminPassword123!' })
    .expect(200);
  const connectionId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const syncId = crypto.randomUUID();
  const productId = crypto.randomUUID();
  await pool.query(`
    INSERT INTO search_horoshop_connections (
      id, generation, store_domain, encrypted_credentials, status
    ) VALUES ($1, $2, 'mobiletrend.com.ua', 'ciphertext', 'connected')
  `, [connectionId, generation]);
  await pool.query(`
    INSERT INTO search_horoshop_products (
      id, connection_id, generation, external_id, sku, titles, brand, price,
      old_price, currency, availability, visible, primary_image_url,
      canonical_url, active, last_seen_sync_id
    ) VALUES (
      $1, $2, $3, 'iphone-16', 'IPHONE-16', $4::JSONB, 'Apple', '35999',
      '37999', 'UAH', 'В наявності', TRUE, 'https://cdn.example/iphone-16.jpg',
      'https://mobiletrend.com.ua/apple-iphone-16/', TRUE, $5
    )
  `, [productId, connectionId, generation, JSON.stringify({ uk: 'Apple iPhone 16 128GB Black' }), syncId]);
  await pool.query(`
    INSERT INTO search_horoshop_modifications (
      id, connection_id, product_id, generation, external_id, sku, titles,
      price, currency, availability, visible, image_url, page_url, active, last_seen_sync_id
    ) VALUES
      ($1, $2, $3, $4, 'iphone-16:black', 'IPHONE-16-B', $5::JSONB, '35999', 'UAH', 'В наявності', TRUE, 'https://cdn.example/iphone-16-black.jpg', 'https://mobiletrend.com.ua/apple-iphone-16/', TRUE, $6),
      ($7, $2, $3, $4, 'iphone-16:white', 'IPHONE-16-W', $8::JSONB, '35999', 'UAH', 'В наявності', TRUE, 'https://cdn.example/iphone-16-white.jpg', 'https://mobiletrend.com.ua/apple-iphone-16/', TRUE, $6)
  `, [
    crypto.randomUUID(), connectionId, productId, generation,
    JSON.stringify({ uk: 'Apple iPhone 16 128GB Black' }), syncId,
    crypto.randomUUID(), JSON.stringify({ uk: 'Apple iPhone 16 128GB White' })
  ]);
});

after(async () => pool.end());

test('widget creates a persistent conversation with one automatic reply and optional contacts', async () => {
  const defaultSettings = await admin.get('/api/support-chat/settings').expect(200);
  assert.equal(defaultSettings.body.data.workingHoursEnabled, true);
  const settings = await admin.put('/api/support-chat/settings').send({
    ...defaultSettings.body.data,
    workingHoursEnabled: false
  }).expect(200);
  siteId = settings.body.data.publicId;
  assert.equal(settings.body.data.contactFormEnabled, true);

  const embed = await request(app)
    .get('/api/public/support-chat/embed.js')
    .set('Host', 'mt-panel.sbs')
    .set('X-Forwarded-Proto', 'https')
    .expect('Content-Type', /javascript/)
    .expect(200);
  assert.match(embed.text, /support-chat\/widget/);
  assert.match(embed.text, /iframe/);

  const session = await request(app).post('/api/public/support-chat/session').send({
    siteId,
    embedOrigin: 'https://mobiletrend.com.ua',
    pageUrl: 'https://mobiletrend.com.ua/apple-iphone-16/',
    pageTitle: 'Apple iPhone 16'
  }).expect(200);
  visitorToken = session.body.data.token;
  assert.ok(visitorToken.length >= 32);
  assert.equal(session.body.data.conversation, null);

  const firstMessageId = crypto.randomUUID();
  const first = await request(app).post('/api/public/support-chat/messages')
    .set(visitorAuth())
    .send({
      body: 'Чи є цей смартфон у наявності?',
      clientMessageId: firstMessageId,
      pageUrl: 'https://mobiletrend.com.ua/apple-iphone-16/',
      pageTitle: 'Apple iPhone 16'
    })
    .expect(201);
  conversationId = first.body.data.id;
  assert.equal(first.body.data.messages.length, 2);
  assert.deepEqual(first.body.data.messages.map((item) => item.senderType), ['visitor', 'system']);
  assert.match(first.body.data.messages[1].body, /зачекайте/i);
  assert.equal(first.body.data.messages[0].productCards.length, 1);
  assert.equal(first.body.data.messages[0].productCards[0].title, 'Apple iPhone 16 128GB Black');
  assert.equal(first.body.data.messages[0].productCards[0].modificationId, null);
  assert.equal(first.body.data.messages[0].productCards[0].source, 'page');

  const duplicate = await request(app).post('/api/public/support-chat/messages')
    .set(visitorAuth())
    .send({ body: 'Чи є цей смартфон у наявності?', clientMessageId: firstMessageId })
    .expect(201);
  assert.equal(duplicate.body.data.messages.length, 2);

  const second = await request(app).post('/api/public/support-chat/messages')
    .set(visitorAuth())
    .send({ body: 'Цікавить чорний колір.', clientMessageId: crypto.randomUUID() })
    .expect(201);
  assert.equal(second.body.data.messages.length, 3);
  assert.equal(second.body.data.messages.filter((item) => item.senderType === 'system').length, 1);
  assert.equal(second.body.data.messages.at(-1).productCards.length, 0);

  await request(app).put('/api/public/support-chat/contact')
    .set(visitorAuth())
    .send({ name: 'Ірина Коваль', email: 'buyer@example.com', phone: '+380671234567' })
    .expect(200);

  const resumed = await request(app).get('/api/public/support-chat/session')
    .set(visitorAuth())
    .expect(200);
  assert.equal(resumed.body.data.visitor.name, 'Ірина Коваль');
  assert.equal(resumed.body.data.visitor.email, 'buyer@example.com');
  assert.equal(resumed.body.data.visitor.phone, '+380671234567');
  assert.equal(resumed.headers['cache-control'], 'no-store');
  assert.equal(resumed.body.data.token, undefined);
  assert.equal(resumed.body.data.conversation.messages.length, 3);
});

test('operator can claim, read, reply and change support conversation status', async () => {
  const unread = await admin.get('/api/support-chat/unread-count').expect(200);
  assert.equal(unread.body.data, 2);

  const feed = await admin.get('/api/support-chat/conversations').expect(200);
  assert.equal(feed.body.data.length, 1);
  assert.equal(feed.body.data[0].visitor.email, 'buyer@example.com');
  assert.equal(feed.body.data[0].unreadCount, 2);

  const detail = await admin.get(`/api/support-chat/conversations/${conversationId}`).expect(200);
  assert.equal(detail.body.data.messages.length, 3);
  assert.equal(detail.body.data.conversation.visitor.lastPageUrl, 'https://mobiletrend.com.ua/apple-iphone-16/');
  assert.equal(detail.body.data.conversation.visitor.lastPageTitle, '');

  const customer = await admin.patch(`/api/support-chat/conversations/${conversationId}/customer`).send({
    name: 'Ірина Ковальчук',
    email: 'iryna@example.com',
    phone: '+380931112233'
  }).expect(200);
  assert.equal(customer.body.data.visitor.name, 'Ірина Ковальчук');
  assert.equal(customer.body.data.visitor.email, 'iryna@example.com');
  assert.equal(customer.body.data.visitor.phone, '+380931112233');

  const claimed = await admin.post(`/api/support-chat/conversations/${conversationId}/claim`).expect(200);
  assert.equal(claimed.body.data.status, 'OPEN');
  assert.equal(claimed.body.data.assignedUser.name, 'Support Admin');

  await admin.post(`/api/support-chat/conversations/${conversationId}/read`)
    .send({ lastReadMessageId: detail.body.data.messages.at(-1).id }).expect(204);
  const read = await admin.get('/api/support-chat/unread-count').expect(200);
  assert.equal(read.body.data, 0);

  const reply = await admin.post(`/api/support-chat/conversations/${conversationId}/messages`).send({
    body: 'Так, чорний iPhone 16 зараз у наявності: https://mobiletrend.com.ua/apple-iphone-16/',
    clientMessageId: crypto.randomUUID()
  }).expect(201);
  assert.equal(reply.body.data.senderType, 'operator');
  assert.equal(reply.body.data.productCards.length, 1);
  assert.equal(reply.body.data.productCards[0].source, 'message');

  const publicSession = await request(app).get('/api/public/support-chat/session')
    .set(visitorAuth())
    .expect(200);
  assert.equal(publicSession.body.data.conversation.messages.at(-1).productCards[0].url, 'https://mobiletrend.com.ua/apple-iphone-16/');
  assert.equal(publicSession.body.data.visitor.name, 'Ірина Ковальчук');

  for (const status of ['OPEN', 'WAITING_CUSTOMER', 'CLOSED', 'RESOLVED']) {
    const changed = await admin.patch(`/api/support-chat/conversations/${conversationId}/status`)
      .send({ status })
      .expect(200);
    assert.equal(changed.body.data.status, status);
  }
  const statusEvents = await pool.query(
    `SELECT payload FROM support_chat_events
     WHERE conversation_id = $1 AND event_type = 'STATUS_CHANGED'
     ORDER BY created_at`,
    [conversationId]
  );
  assert.deepEqual(statusEvents.rows.slice(-4).map((row) => row.payload.status), [
    'OPEN', 'WAITING_CUSTOMER', 'CLOSED', 'RESOLVED'
  ]);

  await request(app).post('/api/public/support-chat/messages')
    .set(visitorAuth())
    .send({ body: 'А чи можна забронювати?', clientMessageId: crypto.randomUUID() })
    .expect(201);
  const reopened = await admin.get(`/api/support-chat/conversations/${conversationId}`).expect(200);
  assert.equal(reopened.body.data.conversation.status, 'NEW');
});

test('a shared widget name applies to the history from every operator', async () => {
  const settings = (await admin.get('/api/support-chat/settings').expect(200)).body.data;
  assert.equal(settings.operatorDisplayName, null);
  const secondOperator = (await pool.query(`INSERT INTO users (name, email, password_hash, role, status)
    VALUES ('Second operator', 'second-operator@test.local', 'test-only', 'manager', 'approved') RETURNING id, name`)).rows[0];
  await sendSupportOperatorMessage(conversationId, {
    body: 'Можу допомогти оформити замовлення.',
    clientMessageId: crypto.randomUUID()
  }, secondOperator);

  const readPublicMessages = async () => (await request(app).get('/api/public/support-chat/session')
    .set(visitorAuth()).expect(200)).body.data.conversation.messages;
  const operatorNames = (messages) => messages.filter((item) => item.senderType === 'operator').map((item) => item.senderName);
  const actualNames = ['Support Admin', 'Second operator'];
  assert.deepEqual(operatorNames(await readPublicMessages()), actualNames);

  const invalid = await admin.put('/api/support-chat/settings').send({ ...settings, operatorDisplayName: '   ' }).expect(422);
  assert.equal(invalid.body.error.details[0].field, 'operatorDisplayName');
  const sharedName = 'Команда Mobile Trend';
  try {
    const updated = await admin.put('/api/support-chat/settings').send({ ...settings, operatorDisplayName: ` ${sharedName} ` }).expect(200);
    assert.equal(updated.body.data.operatorDisplayName, sharedName);
    const legacySettings = { ...updated.body.data };
    delete legacySettings.operatorDisplayName;
    const legacyUpdate = await admin.put('/api/support-chat/settings').send(legacySettings).expect(200);
    assert.equal(legacyUpdate.body.data.operatorDisplayName, sharedName);

    const messages = await readPublicMessages();
    assert.deepEqual(operatorNames(messages), [sharedName, sharedName]);
    assert.ok(messages.filter((item) => item.senderType === 'operator').every((item) => item.senderUserId === null));
    assert.equal(messages.find((item) => item.senderType === 'system').senderName, 'Автоматична відповідь');

    const visitorReply = await request(app).post('/api/public/support-chat/messages').set(visitorAuth())
      .send({ body: 'Дякую за допомогу.', clientMessageId: crypto.randomUUID() }).expect(201);
    assert.deepEqual(operatorNames(visitorReply.body.data.messages), [sharedName, sharedName]);

    const detail = await admin.get(`/api/support-chat/conversations/${conversationId}`).expect(200);
    assert.deepEqual(operatorNames(detail.body.data.messages), actualNames);
  } finally {
    await admin.put('/api/support-chat/settings').send(settings).expect(200);
  }
  assert.deepEqual(operatorNames(await readPublicMessages()), actualNames);
});

test('availability surveys validate choices and store one historical card in the support conversation', async () => {
  const surveyPath = '/api/support-chat/availability-survey';
  await request(app).get(surveyPath).expect(401);
  await request(app).put(surveyPath).send({ questions: [] }).expect(401);
  const settings = (await admin.get('/api/support-chat/settings').expect(200)).body.data;
  assert.equal(settings.availabilitySurvey.questions[0].prompt, 'Що вас цікавить?');
  assert.deepEqual((await admin.get(surveyPath).expect(200)).body.data, settings.availabilitySurvey);
  const first = { id: crypto.randomUUID(), prompt: 'Що цікавить?', mode: 'single', options: [
    { id: crypto.randomUUID(), label: 'Дата надходження' }
  ] };
  const second = { id: crypto.randomUUID(), prompt: 'Які варіанти розглядаєте?', mode: 'multiple', options: [
    { id: crypto.randomUUID(), label: 'Інший колір' }, { id: crypto.randomUUID(), label: 'Інший обсяг пам’яті' }
  ] };
  const restore = async () => admin.put(surveyPath).send({ questions: settings.availabilitySurvey.questions }).expect(200);
  try {
    await admin.put(surveyPath).send({ questions: [{ ...first, prompt: '' }] }).expect(422);
    const saved = (await admin.put(surveyPath).send({ questions: [first, second] }).expect(200)).body.data;
    assert.deepEqual(saved.questions, [first, second]);
    const afterSurveySave = (await admin.get('/api/support-chat/settings').expect(200)).body.data;
    assert.deepEqual(afterSurveySave, { ...settings, availabilitySurvey: saved, updatedAt: afterSurveySave.updatedAt });
    const olderClient = (await admin.put('/api/support-chat/settings').send(settings).expect(200)).body.data;
    assert.deepEqual(olderClient.availabilitySurvey, saved);

    const { data: session } = (await request(app).post('/api/public/support-chat/session')
      .send({ siteId, embedOrigin: 'https://mobiletrend.com.ua' }).expect(200)).body;
    assert.equal(session.settings.availabilitySurvey.version, saved.version);
    const auth = { Authorization: `Bearer ${session.token}` };
    const send = (data) => request(app).post('/api/public/support-chat/messages').set(auth).send(data);
    const product = { url: 'https://mobiletrend.com.ua/apple-iphone-16/?tracking=1', title: 'Apple iPhone 16', article: 'IPHONE-16' };
    const answers = [
      { questionId: first.id, optionIds: [], customAnswer: 'Чи можна забронювати?' },
      { questionId: second.id, optionIds: second.options.map((option) => option.id), customAnswer: 'До 35 000 грн' }
    ];
    const input = { clientMessageId: crypto.randomUUID(), availabilitySurvey: { version: saved.version, product, answers } };
    await send({ ...input, availabilitySurvey: { ...input.availabilitySurvey, answers: [
      { ...answers[0], optionIds: [first.options[0].id] }, answers[1]
    ] } }).expect(422);
    await send({ ...input, availabilitySurvey: { ...input.availabilitySurvey, answers: [answers[0],
      { ...answers[1], optionIds: [crypto.randomUUID()] }
    ] } }).expect(422);

    const result = (await send(input).expect(201)).body.data;
    const reply = result.messages.find((message) => message.clientMessageId === input.clientMessageId);
    assert.deepEqual(reply.availabilitySurvey, {
      product: { ...product, url: 'https://mobiletrend.com.ua/apple-iphone-16/' },
      answers: [
        { question: first.prompt, selections: [], customAnswer: answers[0].customAnswer },
        { question: second.prompt, selections: second.options.map((option) => option.label), customAnswer: answers[1].customAnswer }
      ]
    });
    assert.match(reply.body, /Запит про наявність/u);
    assert.match(reply.body, /До 35 000 грн/u);

    await admin.put(surveyPath).send({ questions: [{ ...first, prompt: 'Нове формулювання' }, second]
    }).expect(200);
    const replay = (await send(input).expect(201)).body.data;
    assert.equal(replay.messages.filter((message) => message.availabilitySurvey).length, 1);
    assert.equal(replay.messages.find((message) => message.availabilitySurvey).id, reply.id);
    const stale = await send({ ...input, clientMessageId: crypto.randomUUID() }).expect(409);
    assert.equal(stale.body.error.code, 'SUPPORT_SURVEY_CHANGED');
    const detail = (await admin.get(`/api/support-chat/conversations/${result.id}`).expect(200)).body.data;
    assert.deepEqual(detail.messages.find((message) => message.id === reply.id).availabilitySurvey, reply.availabilitySurvey);
    const disabled = await admin.put(surveyPath).send({ questions: [] }).expect(200);
    assert.deepEqual(disabled.body.data.questions, []);
  } finally {
    await restore();
  }
});

test('allowed origin setting blocks unknown embedding sites', async () => {
  const current = await admin.get('/api/support-chat/settings').expect(200);
  await admin.put('/api/support-chat/settings').send({
    ...current.body.data,
    allowedOrigins: ['https://mobiletrend.com.ua']
  }).expect(200);

  await request(app).post('/api/public/support-chat/session').send({
    siteId,
    embedOrigin: 'https://unknown.example'
  }).expect(403);

  await request(app).post('/api/public/support-chat/session').send({
    siteId,
    embedOrigin: 'https://mobiletrend.com.ua'
  }).expect(200);
});

test('outside working hours uses the offline reply once and exposes the required-contact state', async () => {
  const current = await admin.get('/api/support-chat/settings').expect(200);
  const closedSchedule = Object.fromEntries(Object.keys(current.body.data.workingHoursSchedule).map((day) => [
    day,
    { enabled: false, start: '09:00', end: '18:00' }
  ]));
  const offlineReplyText = 'Зараз неробочий час. Менеджер відповість за графіком. Обов’язково залиште ім’я та номер телефону.';
  const updated = await admin.put('/api/support-chat/settings').send({
    ...current.body.data,
    workingHoursEnabled: true,
    workingHoursTimezone: 'Europe/Kyiv',
    workingHoursSchedule: closedSchedule,
    offlineReplyText
  }).expect(200);
  assert.equal(updated.body.data.workingHoursEnabled, true);
  assert.equal(updated.body.data.isWithinWorkingHours, false);

  const session = await request(app).post('/api/public/support-chat/session').send({
    siteId,
    embedOrigin: 'https://mobiletrend.com.ua',
    pageUrl: 'https://mobiletrend.com.ua/apple-iphone-16/',
    pageTitle: 'Apple iPhone 16'
  }).expect(200);
  visitorToken = session.body.data.token;
  assert.equal(session.body.data.settings.isWithinWorkingHours, false);

  const first = await request(app).post('/api/public/support-chat/messages')
    .set(visitorAuth())
    .send({ body: 'Напишіть мені завтра.', clientMessageId: crypto.randomUUID() })
    .expect(201);
  assert.deepEqual(first.body.data.messages.map((item) => item.senderType), ['visitor', 'system']);
  assert.equal(first.body.data.messages[1].body, offlineReplyText);

  const second = await request(app).post('/api/public/support-chat/messages')
    .set(visitorAuth())
    .send({ body: 'Мій номер залишу нижче.', clientMessageId: crypto.randomUUID() })
    .expect(201);
  assert.equal(second.body.data.messages.filter((item) => item.senderType === 'system').length, 1);
});

test('cookie bootstrap migrates a legacy visitor and rejects cross-origin cookie access', async () => {
  const payload = { siteId, embedOrigin: 'https://mobiletrend.com.ua' };
  const legacy = await request(app).post('/api/public/support-chat/session').send(payload).expect(200);
  const previous = legacy.body.data;
  await pool.query("UPDATE support_chat_visitors SET session_transport = 'legacy' WHERE id = $1", [previous.visitor.id]);
  const safeOrigin = { Host: 'mt-panel.sbs', 'X-Forwarded-Proto': 'https', Origin: 'https://mt-panel.sbs', 'Sec-Fetch-Site': 'same-origin' };
  const session = await request(app).post('/api/public/support-chat/session').set(safeOrigin).send({
    ...payload, transport: 'cookie', visitorToken: previous.token,
    pageUrl: 'https://mobiletrend.com.ua/apple-iphone-16/?recipient=private#private', pageTitle: 'Private title'
  }).expect(200);
  assert.equal(session.body.data.visitor.id, previous.visitor.id);
  assert.equal(session.body.data.token, undefined);
  assert.equal(session.headers['cache-control'], 'no-store');
  const cookie = session.headers['set-cookie'][0];
  assert.match(cookie, /^__Host-mt-support-/);
  for (const attribute of ['HttpOnly', 'Secure', 'Partitioned', 'SameSite=None', 'Path=/']) assert.ok(cookie.includes(attribute));
  const scoped = { ...safeOrigin, Cookie: cookie.split(';')[0], 'X-Support-Chat-Site': siteId };
  const restored = await request(app).get('/api/public/support-chat/session').set(scoped).expect(200);
  assert.equal(restored.body.data.visitor.lastPageUrl, 'https://mobiletrend.com.ua/apple-iphone-16/');
  assert.equal(restored.body.data.visitor.lastPageTitle, '');
  assert.equal(restored.body.data.token, undefined);
  await request(app).post('/api/public/support-chat/read').set({ ...scoped, Origin: 'https://unknown.example', 'Sec-Fetch-Site': 'cross-site' }).expect(403);
  await request(app).get('/api/public/support-chat/session/transport').set({ ...safeOrigin,
    Origin: 'https://unknown.example', 'X-Forwarded-Host': 'unknown.example' }).expect(403);
  await request(app).get('/api/public/support-chat/session').set('Authorization', `Bearer ${previous.token}`).expect(401).expect('Cache-Control', 'no-store');
  const submitted = await request(app).post('/api/public/support-chat/messages').set(scoped).send({
    body: 'Тестове звернення', clientMessageId: crypto.randomUUID(),
    pageUrl: 'https://mobiletrend.com.ua/checkout/complete/nonpublic-id?email=private', pageTitle: 'Private order title'
  }).expect(201);
  const persisted = await pool.query('SELECT last_page_url, last_page_title FROM support_chat_visitors WHERE id = $1', [previous.visitor.id]);
  assert.deepEqual(persisted.rows[0], { last_page_url: 'https://mobiletrend.com.ua/apple-iphone-16/', last_page_title: '' });
  assert.equal(submitted.body.data.messages[0].productCards.length, 0);
});

test('independent visitor sessions remain isolated and revocation closes an active stream', async () => {
  const path = '/api/public/support-chat';
  const createSession = async () => (await request(app).post(`${path}/session`).send({ siteId, embedOrigin: 'https://mobiletrend.com.ua' }).expect(200)).body.data;
  const first = await createSession();
  const second = await createSession();
  const auth = (session) => ({ Authorization: `Bearer ${session.token}` });
  const sent = await request(app).post(`${path}/messages`).set(auth(first)).send({
    body: 'Перший приватний діалог', clientMessageId: crypto.randomUUID()
  }).expect(201);
  const other = await request(app).get(`${path}/session`).set(auth(second)).expect(200);
  assert.equal(other.body.data.conversation, null);
  const revokePath = `/api/support-chat/conversations/${sent.body.data.id}/revoke-visitor-session`;
  await request(app).post(revokePath).set(auth(second)).expect(401);

  const server = app.listen(0, '127.0.0.1');
  const controller = new AbortController();
  try {
    await once(server, 'listening');
    const stream = await fetch(`http://127.0.0.1:${server.address().port}${path}/stream`, {
      headers: auth(first), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)])
    });
    assert.equal(stream.headers.get('cache-control'), 'no-store, no-transform');
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    assert.match(decoder.decode((await reader.read()).value), /event: connected/u);
    await admin.post(revokePath).expect(204);
    assert.match(decoder.decode((await reader.read()).value), /event: session_ended/u);
    assert.equal((await reader.read()).done, true);
  } finally {
    controller.abort();
    server.closeAllConnections();
    server.close();
  }
  await request(app).get(`${path}/session`).set(auth(first)).expect(401);
  await request(app).put(`${path}/contact`).set(auth(first)).send({ name: 'Тест' }).expect(401);
  await request(app).get(`${path}/session`).set(auth(second)).expect(200);
  await pool.query('UPDATE support_chat_visitors SET last_seen_at = $1 WHERE id = $2', [new Date(Date.now() - 3 * 3600_000), second.visitor.id]);
  await request(app).get(`${path}/session`).set(auth(second)).expect(401);
  const renewed = await request(app).post(`${path}/session`).send({ siteId, embedOrigin: 'https://mobiletrend.com.ua', visitorToken: second.token }).expect(200);
  assert.notEqual(renewed.body.data.visitor.id, second.visitor.id);
  assert.equal(renewed.body.data.conversation, null);
});
