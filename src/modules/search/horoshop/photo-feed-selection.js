import { z } from 'zod';
import { AppError } from '../../../lib/app-error.js';
import { getUserToolAccess } from '../../access/access.service.js';
import { feedOperationItems, maximumFeedSelection } from './feeds.domain.js';
import { HoroshopFeedRepository } from './feeds.repository.js';

export const photoFeedSelectionInput = z.union([
  z.object({ allWithPhotos: z.literal(true) }).strict(),
  z.object({ productId: z.string().uuid(), google: z.boolean().optional(), facebook: z.boolean().optional() })
    .strict().refine((input) => input.google !== undefined || input.facebook !== undefined)
]);

export async function canManagePhotoFeeds(db, userId) {
  const { rows } = await db.query('SELECT id, role, status, two_factor_enabled FROM users WHERE id = $1', [userId]);
  const user = rows[0];
  return Boolean(user?.status === 'approved' && (await getUserToolAccess({
    id: user.id, role: user.role, twoFactorEnabled: user.two_factor_enabled
  }, db)).includes('horoshop_feeds'));
}

export function photoFeedDraftReady(draft) {
  return Boolean(draft?.id) && (draft.publishStatus === 'published' || (
    ['ready', 'partial'].includes(draft.parseStatus) && ['draft', 'failed'].includes(draft.publishStatus)
    && draft.assets.some((asset) => asset.selected)
  ));
}

function groupTargets(targets) {
  const groups = new Map();
  for (const target of targets) {
    if (!target.product_active) continue;
    const group = groups.get(target.product_id) || new Map();
    group.set(target.key, target);
    groups.set(target.product_id, group);
  }
  return groups;
}

function targetReady(row) {
  return row.publish_status === 'published' || (['ready', 'partial'].includes(row.parse_status)
    && ['draft', 'failed'].includes(row.publish_status) && row.has_selected_photos === true);
}

export async function updatePhotoFeedSelections(db, selectionId, targets, input, userId) {
  const groups = groupTargets(targets);
  const productIds = input.allWithPhotos
    ? [...groups].filter(([, group]) => [...group.values()].every(targetReady)).map(([id]) => id)
    : [input.productId];
  if (!input.allWithPhotos && !groups.has(input.productId)) {
    throw new AppError(404, 'HOROSHOP_PHOTO_FEED_PRODUCT_NOT_FOUND', 'Товар відсутній у вибірці.');
  }
  if (!productIds.length) return;
  if (input.allWithPhotos) {
    const values = productIds.map((_, index) => `($1, $${index + 3}, TRUE, TRUE, $2)`);
    await db.query(`INSERT INTO search_horoshop_photo_feed_selections
      (selection_id, product_id, google, facebook, marked_by)
      VALUES ${values.join(', ')}
      ON CONFLICT (selection_id, product_id) DO UPDATE SET google = TRUE, facebook = TRUE,
        marked_by = EXCLUDED.marked_by, updated_at = NOW()`, [selectionId, userId, ...productIds]);
    return;
  }
  const { rows } = await db.query(`SELECT product_id, google, facebook FROM search_horoshop_photo_feed_selections
    WHERE selection_id = $1 AND product_id = $2`, [selectionId, input.productId]);
  const current = new Map(rows.map((row) => [row.product_id, row]));
  for (const productId of productIds) {
    const before = current.get(productId);
    const google = input.google ?? before?.google ?? false;
    const facebook = input.facebook ?? before?.facebook ?? false;
    if (google || facebook) {
      await db.query(`INSERT INTO search_horoshop_photo_feed_selections
        (selection_id, product_id, google, facebook, marked_by) VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (selection_id, product_id) DO UPDATE SET google = EXCLUDED.google,
          facebook = EXCLUDED.facebook, marked_by = EXCLUDED.marked_by, updated_at = NOW()`,
      [selectionId, productId, google, facebook, userId]);
    } else {
      await db.query(`DELETE FROM search_horoshop_photo_feed_selections WHERE selection_id = $1 AND product_id = $2`,
        [selectionId, productId]);
    }
  }
}

// Photo publication queues only completed products. Direct feed publication uses
// all marked products, with the requesting user recorded as the operation actor.
export async function queuePhotoFeeds(db, connection, selectionId, selectionOwnerId, targets, {
  requirePublished = true, actorId
} = {}) {
  const groups = groupTargets(targets);
  const eligible = [...groups].filter(([, group]) => !requirePublished || [...group.values()].every((target) => target.publish_status === 'published'))
    .map(([id]) => id);
  if (!eligible.length) return [];
  const eligibleParams = eligible.map((_, index) => `$${index + 2}`).join(', ');
  const { rows } = await db.query(`SELECT * FROM search_horoshop_photo_feed_selections
    WHERE selection_id = $1 AND product_id IN (${eligibleParams})`, [selectionId, ...eligible]);
  if (!rows.length) return [];
  const repository = new HoroshopFeedRepository(db);
  const byAction = new Map();
  for (const row of rows) {
    const key = `${actorId ?? row.marked_by ?? ''}:${row.google}:${row.facebook}`;
    const group = byAction.get(key) || [];
    group.push(row);
    byAction.set(key, group);
  }
  const operations = [];
  for (const group of byAction.values()) {
    const first = group[0];
    const action = { google: first.google ? 'enable' : 'keep', facebook: first.facebook ? 'enable' : 'keep' };
    for (let offset = 0; offset < group.length; offset += maximumFeedSelection) {
      const ids = group.slice(offset, offset + maximumFeedSelection).map((row) => row.product_id);
      const products = await repository.productsByIds(connection, ids, db);
      if (products.length !== ids.length) throw new AppError(409, 'HOROSHOP_FEEDS_SELECTION_STALE', 'Деякі товари зникли з каталогу. Оновіть вибірку.');
      const items = feedOperationItems(products, action);
      operations.push(await repository.insertOperation(db, connection, actorId ?? first.marked_by, action, items, {
        status: 'queued', photoSelectionId: selectionId, photoSelectionOwnerId: selectionOwnerId, photoRequiresPublished: requirePublished
      }));
    }
  }
  const markedParams = rows.map((_, index) => `$${index + 2}`).join(', ');
  await db.query(`DELETE FROM search_horoshop_photo_feed_selections WHERE selection_id = $1 AND product_id IN (${markedParams})`,
    [selectionId, ...rows.map((row) => row.product_id)]);
  return operations;
}
