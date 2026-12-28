import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pool, query } from '../../db/pool.js';
import { AppError } from '../../lib/app-error.js';
import { catalogMediaDir } from '../catalog/catalog.media.js';
import { optimizeMediaImage } from '../media/media.storage.js';

// The persistent volume is shared, but express.static ignores dot directories.
// Files are only served through the checked owner / link routes.
const root = path.join(catalogMediaDir, '.seller-photos');
const shareToken = () => randomBytes(32).toString('base64url');
const missing = () => new AppError(404, 'SELECTION_NOT_FOUND', 'Вибірку не знайдено або посилання вже не діє.');
const missingFile = () => new AppError(404, 'PHOTO_NOT_FOUND', 'Фотографію не знайдено.');

function folderName(value, used) {
  const safe = value.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/gu, '_');
  let base = '';
  for (const char of safe) {
    if (Buffer.byteLength(base + char) > 220) break;
    base += char;
  }
  base = base.replace(/^[. ]+|[. ]+$/gu, '') || 'Товар';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(base)) base = '_' + base;
  let result = base;
  for (let i = 2; used.has(result.toLowerCase()); i++) result = base + ' (' + i + ')';
  used.add(result.toLowerCase());
  return result;
}

async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function summary(row) {
  return {
    id: row.id, store: row.store, createdAt: row.created_at, active: !!row.share_token
  };
}

export async function createSelection(owner, { store, items }) {
  const row = await transaction(async (client) => {
    const { rows: [selection] } = await client.query(
      'INSERT INTO seller_photo_selections (owner_id,store,share_token) VALUES ($1,$2,$3) RETURNING *',
      [owner, store, shareToken()]
    );
    const used = new Set();
    const values = [selection.id];
    const tuples = items.map(({ name, sku }, index) => {
      const end = values.push(index, name, sku, folderName(name || sku, used));
      return `($1, $${end - 3}, $${end - 2}, $${end - 1}, $${end})`;
    });
    await client.query(
      'INSERT INTO seller_photo_items (selection_id,position,name,sku,folder) VALUES ' + tuples.join(','),
      values
    );
    return selection;
  });
  return selectionDetail(row, true);
}

export async function listSelections(owner) {
  const { rows } = await query(
    `SELECT s.id, s.created_at, s.store, s.share_token, COUNT(i.id) AS items,
            COUNT(p.item_id) AS covered, COALESCE(SUM(p.total), 0) AS photos
     FROM seller_photo_selections s
     JOIN seller_photo_items i ON i.selection_id = s.id
     LEFT JOIN (SELECT item_id, COUNT(*) AS total FROM seller_photos GROUP BY item_id) p ON p.item_id = i.id
     WHERE s.owner_id = $1
     GROUP BY s.id, s.created_at, s.store, s.share_token ORDER BY s.created_at DESC`, [owner]
  );
  return rows.map(row => ({
    ...summary(row), itemCount: Number(row.items), covered: Number(row.covered), photoCount: Number(row.photos)
  }));
}

export async function ownedSelection(owner, id) {
  const { rows: [row] } = await query('SELECT * FROM seller_photo_selections WHERE owner_id=$1 AND id=$2', [owner, id]);
  if (!row) throw missing();
  return selectionDetail(row, true);
}

export async function removeSelection(owner, id) {
  // DELETE waits for the same selection lock held by savePhoto. Both child tables cascade.
  const { rows: [removed] } = await query(
    'DELETE FROM seller_photo_selections WHERE id=$1 AND owner_id=$2 RETURNING id', [id, owner]
  );
  if (!removed) throw missing();
  // The committed deletion revokes all access even if the disk is unavailable.
  await rm(path.join(root, removed.id), { recursive: true, force: true, maxRetries: 3 }).catch(error => {
    console.error('Seller photo folder cleanup failed', removed.id, error.code);
  });
}

export async function selectionIsActive(id) {
  const { rows: [row] } = await query(
    'SELECT share_token IS NOT NULL AS active FROM seller_photo_selections WHERE id=$1', [id]
  );
  return row?.active === true;
}

export async function setSharing(owner, id, active) {
  const { rows: [row] } = await query(
    'UPDATE seller_photo_selections SET share_token=$1 WHERE id=$2 AND owner_id=$3 RETURNING *',
    [active ? shareToken() : null, id, owner]
  );
  if (!row) throw missing();
  return selectionDetail(row, true);
}

export async function sharedSelection(token) {
  if (!/^[\w-]{43}$/u.test(token || '')) throw missing();
  const { rows: [row] } = await query('SELECT * FROM seller_photo_selections WHERE share_token=$1', [token]);
  if (!row) throw missing();
  return row;
}

export async function selectionDetail(selection, owner = false) {
  const { rows } = await query(
    `SELECT i.id, i.name, i.sku, p.id AS photo_id, p.upload_id
     FROM seller_photo_items i LEFT JOIN seller_photos p ON p.item_id=i.id
     WHERE i.selection_id=$1 ORDER BY i.position, p.created_at, p.id`, [selection.id]
  );
  const items = new Map();
  for (const row of rows) {
    if (!items.has(row.id)) items.set(row.id, { id: row.id, name: row.name, sku: row.sku, photos: [] });
    if (row.photo_id) items.get(row.id).photos.push({ id: row.photo_id, uploadId: row.upload_id });
  }
  return {
    ...summary(selection), items: [...items.values()],
    ...(owner && { sharePath: selection.share_token ? '/seller-photos?id=' + selection.id + '#' + selection.share_token : null })
  };
}

export async function photoPath(id, { owner, token }) {
  const { rows: [row] } = await query(
    `SELECT i.selection_id, i.folder, p.id FROM seller_photos p
     JOIN seller_photo_items i ON i.id=p.item_id
     JOIN seller_photo_selections s ON s.id=i.selection_id
     WHERE p.id=$1 AND ${owner ? 's.owner_id' : 's.share_token'}=$2`, [id, owner || token]
  );
  if (!row || !row.folder || row.folder.startsWith('.') || /[/\\]/u.test(row.folder)) throw missingFile();
  return path.join(root, row.selection_id, row.folder, row.id + '.webp');
}

export async function savePhoto(selection, itemId, uploadId, bytes) {
  const { rows: [item] } = await query(
    'SELECT folder FROM seller_photo_items WHERE selection_id=$1 AND id=$2', [selection.id, itemId]
  );
  if (!item) throw missing();
  const { buffer } = await optimizeMediaImage(bytes);
  const directory = path.join(root, selection.id, item.folder);
  const id = randomUUID();
  const file = path.join(directory, id + '.webp');
  let written = false;
  try {
    return await transaction(async (client) => {
      // Serialize quota checks and revocation with uploads, including retried mobile requests.
      const locked = await client.query(
        'SELECT id FROM seller_photo_selections WHERE id=$1 AND share_token=$2 FOR UPDATE',
        [selection.id, selection.share_token]
      );
      if (!locked.rows.length) throw missing();
      const { rows } = await client.query('SELECT id, upload_id FROM seller_photos WHERE item_id=$1', [itemId]);
      const previous = rows.find(row => row.upload_id === uploadId);
      if (previous) return { id: previous.id, uploadId };
      if (rows.length >= 30) throw new AppError(409, 'PHOTO_LIMIT', 'Для одного товару можна додати до 30 фото.');
      await mkdir(directory, { recursive: true });
      await writeFile(file, buffer, { flag: 'wx' });
      written = true;
      await client.query('INSERT INTO seller_photos (id,item_id,upload_id) VALUES ($1,$2,$3)', [id, itemId, uploadId]);
      return { id, uploadId };
    });
  } catch (error) {
    if (written) await unlink(file).catch(() => {});
    throw error;
  }
}
