import { fileURLToPath } from 'node:url';
import { Router, static as serveStatic } from 'express';
import { z } from 'zod';
import { query } from '../../db/pool.js';
import { AppError } from '../../lib/app-error.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { parseInput } from '../../lib/validation.js';
import { mobileTrendFrameOrigins, widgetFrameAncestors } from '../../lib/widget-frame-origins.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireToolAccess } from '../access/access.service.js';
import { informationPagesEmbedScript } from './information-page.embed.js';
import { informationPageFrameScript } from './information-page.frame.js';
import { informationPageHtml, sanitizeInformationPageHtml } from './information-page.html.js';

export const informationPagesToolId = 'information_pages';
const id = z.uuid();
const revision = z.object({ revision: z.number().int().positive() }).strict();
const pathname = z.string().trim().max(500).transform((value) => value.replace(/\/+$/u, ''))
  .pipe(z.string().regex(/^(?:\/[\w~-]+(?:\/[\w~-]+)*(?:\.html)?)?$/u, 'Вкажіть шлях сторінки, наприклад /remont-smartfoniv/.'));
const draft = z.object({
  name: z.string().trim().min(1).max(160),
  pathname,
  template: z.enum(['article', 'repair']),
  bodyHtml: z.string().trim().max(100_000),
  formId: id.nullable()
}).strict();
const activeStore = `SELECT generation, store_domain FROM search_horoshop_connections
  WHERE singleton = TRUE AND status IN ('connected', 'syncing')`;
const assets = fileURLToPath(new URL('./assets/', import.meta.url));

function storeOrigins(domain) {
  const origin = `https://${domain}`;
  return mobileTrendFrameOrigins.includes(origin) ? mobileTrendFrameOrigins : [origin];
}

function serialize(row, generation) {
  return {
    id: row.id,
    revision: row.revision,
    draft: row.draft,
    published: row.connection_generation === generation ? row.published : null,
    updatedAt: row.updated_at
  };
}

async function findPage(pageId) {
  const { rows: [row] } = await query('SELECT * FROM information_pages WHERE id = $1', [pageId]);
  if (!row) throw new AppError(404, 'INFORMATION_PAGE_NOT_FOUND', 'Сторінку не знайдено.');
  return row;
}

async function saveRevision(pageId, expected, sql, values) {
  const { rows: [row] } = await query(`UPDATE information_pages
    SET ${sql}, revision = revision + 1, updated_at = NOW()
    WHERE id = $1 AND revision = $2 RETURNING *`, [pageId, expected, ...values]);
  if (!row) throw new AppError(409, 'INFORMATION_PAGE_CHANGED', 'Сторінку вже змінено. Оновіть бібліотеку.');
  return row;
}

function sendFrame(res, page, origins = []) {
  res.set('Cache-Control', 'no-store').set('X-Robots-Tag', 'noindex, nofollow');
  if (origins.length) res.removeHeader('X-Frame-Options');
  else res.set('X-Frame-Options', 'SAMEORIGIN');
  res.set('Content-Security-Policy', [
    "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' https:",
    "font-src 'self'", "base-uri 'none'", "object-src 'none'", widgetFrameAncestors(origins)
  ].join('; '));
  res.type('html').send(informationPageHtml(page));
}

export const informationPageAdminRoutes = Router();
informationPageAdminRoutes.use(requireAuth, requireToolAccess(informationPagesToolId));
informationPageAdminRoutes.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

informationPageAdminRoutes.get('/', asyncHandler(async (_req, res) => {
  const [pages, forms, store] = await Promise.all([
    query('SELECT * FROM information_pages ORDER BY updated_at DESC, id'),
    query(`SELECT id, name, status FROM application_forms WHERE form_type = 'simple'
      AND archived_at IS NULL AND status <> 'archived' ORDER BY name, id`),
    query(activeStore)
  ]);
  const connection = store.rows[0];
  res.json({ data: { pages: pages.rows.map((page) => serialize(page, connection?.generation)), forms: forms.rows, storeDomain: connection?.store_domain || '' } });
}));

informationPageAdminRoutes.post('/', asyncHandler(async (req, res) => {
  const input = parseInput(draft, req.body);
  const { rows: [row] } = await query('INSERT INTO information_pages (draft) VALUES ($1::jsonb) RETURNING *', [JSON.stringify(input)]);
  res.status(201).json({ data: serialize(row) });
}));

informationPageAdminRoutes.put('/:id', asyncHandler(async (req, res) => {
  const pageId = parseInput(id, req.params.id);
  const input = parseInput(revision.extend({ draft }), req.body);
  const row = await saveRevision(pageId, input.revision, 'draft = $3::jsonb', [JSON.stringify(input.draft)]);
  const { rows: [connection] } = await query(activeStore);
  res.json({ data: serialize(row, connection?.generation) });
}));

informationPageAdminRoutes.post('/:id/publish', asyncHandler(async (req, res) => {
  const pageId = parseInput(id, req.params.id);
  const input = parseInput(revision, req.body);
  const { draft: content } = await findPage(pageId);
  const requiresForm = content.template === 'article';
  if (!content.pathname || (requiresForm && !sanitizeInformationPageHtml(content.bodyHtml).trim())) {
    throw new AppError(422, 'INFORMATION_PAGE_INCOMPLETE', 'Додайте шлях і вміст сторінки.');
  }
  const [store, form] = await Promise.all([
    query(activeStore),
    requiresForm ? query(`SELECT id FROM application_forms WHERE id = $1 AND form_type = 'simple' AND status = 'published' AND archived_at IS NULL`, [content.formId]) : null
  ]);
  const connection = store.rows[0];
  if (!connection) throw new AppError(409, 'HOROSHOP_STORE_REQUIRED', 'Спочатку підключіть магазин Хорошопа.');
  if (requiresForm && !form?.rows.length) throw new AppError(422, 'INFORMATION_PAGE_FORM_REQUIRED', 'Оберіть опубліковану просту форму заявок.');
  try {
    const row = await saveRevision(pageId, input.revision, 'published = draft, published_path = $3, connection_generation = $4', [content.pathname, connection.generation]);
    res.json({ data: serialize(row, connection.generation) });
  } catch (error) {
    if (error.code === '23505') throw new AppError(409, 'INFORMATION_PAGE_PATH_USED', 'Цей шлях уже зайнято іншою опублікованою сторінкою.');
    throw error;
  }
}));

informationPageAdminRoutes.post('/:id/unpublish', asyncHandler(async (req, res) => {
  const { revision: expected } = parseInput(revision, req.body);
  const row = await saveRevision(parseInput(id, req.params.id), expected, 'published = NULL, published_path = NULL, connection_generation = NULL', []);
  res.json({ data: serialize(row) });
}));

informationPageAdminRoutes.get('/:id/preview', asyncHandler(async (req, res) => {
  const row = await findPage(parseInput(id, req.params.id));
  sendFrame(res, { content: row.draft, publicId: row.public_id, preview: true });
}));

const publishedPages = `SELECT page.public_id, page.published, connection.store_domain, form.public_id AS form_public_id
  FROM information_pages AS page
  JOIN search_horoshop_connections AS connection ON connection.generation = page.connection_generation
  LEFT JOIN application_forms AS form ON form.id::text = (page.published->>'formId')
    AND (page.published->>'template') = 'article'
    AND form.form_type = 'simple' AND form.status = 'published' AND form.archived_at IS NULL
  WHERE connection.singleton = TRUE AND connection.status IN ('connected', 'syncing') AND page.published IS NOT NULL`;

export const informationPagePublicRoutes = Router();
informationPagePublicRoutes.use('/assets', serveStatic(assets, { index: false, maxAge: '1h' }));
informationPagePublicRoutes.get('/storefront.js', (_req, res) => {
  res.type('application/javascript').set('Cache-Control', 'public, max-age=300').send(informationPagesEmbedScript());
});
informationPagePublicRoutes.get('/frame.js', (_req, res) => {
  res.type('application/javascript').set('Cache-Control', 'no-cache').send(informationPageFrameScript());
});

informationPagePublicRoutes.get('/placement', asyncHandler(async (req, res) => {
  const path = pathname.safeParse(req.query.pathname);
  res.set('Cache-Control', 'no-store');
  if (!path.success || !path.data) return res.json({ data: null });
  const { rows: [page] } = await query(`${publishedPages} AND page.published_path = $1`, [path.data]);
  const origins = page ? storeOrigins(page.store_domain) : [];
  if (!origins.includes(req.get('origin'))) return res.json({ data: null });
  res.json({ data: {
    publicId: page.public_id,
    name: page.published.name,
    template: page.published.template,
    formPublicId: page.form_public_id,
    storeOrigins: origins
  } });
}));

informationPagePublicRoutes.get('/:publicId/frame', asyncHandler(async (req, res) => {
  const { rows: [page] } = await query(`${publishedPages} AND page.public_id = $1`, [parseInput(id, req.params.publicId)]);
  if (!page) throw new AppError(404, 'INFORMATION_PAGE_NOT_FOUND', 'Сторінку не знайдено.');
  const origins = storeOrigins(page.store_domain);
  const parentOrigin = origins.includes(req.query.parentOrigin) ? req.query.parentOrigin : '';
  sendFrame(res, { content: page.published, publicId: page.public_id, parentOrigin, acceptsApplications: Boolean(page.form_public_id) }, origins);
}));
