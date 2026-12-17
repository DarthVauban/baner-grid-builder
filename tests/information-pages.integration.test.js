import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'pg-mem://information-pages';
process.env.COOKIE_SECURE = 'false';
process.env.ADMIN_NAME = 'Information Pages Admin';
process.env.ADMIN_EMAIL = 'information-pages@test.local';
process.env.ADMIN_PASSWORD = 'InformationFixture234!';

const { default: app } = await import('../src/app.js');
const { pool } = await import('../src/db/pool.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { ensureBootstrapAdmin } = await import('../src/modules/users/user.service.js');
const admin = request.agent(app);
const adminBase = '/api/information-pages';
const publicBase = '/api/public/information-pages';
const storefront = 'https://mobiletrend.com.ua';

before(async () => {
  await runMigrations();
  await ensureBootstrapAdmin();
  await pool.query(`INSERT INTO search_horoshop_connections (store_domain, encrypted_credentials)
    VALUES ('mobiletrend.com.ua', 'fixture')`);
  await admin.post('/api/auth/login').send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }).expect(200);
});

after(async () => pool.end());

test('publishes the repair draft for its text page and sends requests to workspace applications', async () => {
  await request(app).get(adminBase).expect(401);
  const list = (await admin.get(adminBase).expect(200)).body.data;
  const repair = list.pages.find(({ draft }) => draft.template === 'repair');
  assert.ok(list.forms.some(({ id, status }) => id === repair.draft.formId && status === 'draft'));
  const preview = await admin.get(`${adminBase}/${repair.id}/preview`).expect(200);
  assert.equal(preview.headers['x-frame-options'], 'SAMEORIGIN');
  assert.match(preview.headers['content-security-policy'], /frame-ancestors 'self'$/u);
  assert.match(preview.text, /Ремонт смартфонів/u);
  assert.match(preview.text, /\+380 63 959 21 26/u);
  assert.doesNotMatch(preview.text, /class="(?:site-header|breadcrumbs)"/u);

  const repairPath = '/remont-smartfoniv';
  const placement = (origin = storefront) => request(app).get(`${publicBase}/placement`).query({ pathname: `${repairPath}/` }).set('Origin', origin);
  const edit = (await admin.put(`${adminBase}/${repair.id}`).send({ revision: repair.revision, draft: { ...repair.draft, pathname: `${repairPath}/` } }).expect(200)).body.data;
  const publish = (revision) => admin.post(`${adminBase}/${repair.id}/publish`).send({ revision });
  await publish(edit.revision).expect(422);
  assert.equal((await placement().expect(200)).body.data, null);
  const form = (await admin.patch(`/api/forms/${repair.draft.formId}/publish`).expect(200)).body.data;
  const published = (await publish(edit.revision).expect(200)).body.data;
  const publicPage = (await placement().expect(200)).body.data;
  assert.equal(publicPage.formPublicId, form.publicId);
  assert.equal((await placement('https://another-store.test').expect(200)).body.data, null);
  const frame = await request(app).get(`${publicBase}/${publicPage.publicId}/frame`).query({ parentOrigin: storefront }).expect(200);
  assert.match(frame.headers['content-security-policy'], /frame-ancestors 'self' https:\/\/mobiletrend\.com\.ua/u);
  assert.match(frame.text, /data-accepts-applications="true"/u);

  const submitted = (await request(app).post(`/api/public/application-forms/${form.publicId}/applications`).send({
    values: { service: 'screen', device_model: 'iPhone 16', issue: 'Тріснуло скло', contact_phone: '+380501234567' },
    context: { sourceUrl: `${storefront}${repairPath}/` }
  }).expect(201)).body.data;
  const application = (await admin.get(`/api/applications/${submitted.id}`).expect(200)).body.data;
  assert.equal(application.formName, 'Ремонт смартфона');
  assert.equal(application.status, 'new');
  assert.ok(application.values.some(({ key, value }) => key === 'service' && value === 'screen'));

  const changed = (await admin.put(`${adminBase}/${repair.id}`).send({ revision: published.revision, draft: { ...published.draft, name: 'Нова назва чернетки' } }).expect(200)).body.data;
  assert.equal((await placement().expect(200)).body.data.name, published.draft.name);
  await publish(published.revision).expect(409);
  await admin.post(`${adminBase}/${repair.id}/unpublish`).send({ revision: changed.revision }).expect(200);
  await request(app).get(`${publicBase}/${publicPage.publicId}/frame`).expect(404);
});

test('accepts separate article drafts and renders only supported markup', async () => {
  const saved = (await admin.post(adminBase).send({ name: 'Доставка', pathname: '/service-info/', template: 'article', formId: null,
    bodyHtml: '<h2>Доставка</h2><details><summary>Умови</summary><p>Доступна щодня</p></details><iframe src="https://example.test"></iframe>'
  }).expect(201)).body.data;
  const preview = await admin.get(`${adminBase}/${saved.id}/preview`).expect(200);
  assert.match(preview.text, /<details><summary>Умови<\/summary>/u);
  assert.doesNotMatch(preview.text, /<iframe/u);
});
