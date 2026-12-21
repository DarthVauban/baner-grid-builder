import sharp from 'sharp';
import { z } from 'zod';
import { AppError } from '../../../lib/app-error.js';

export const maxPreviewSide = 320;
export const maxPreviewBytes = 48 * 1024;
const maxBase64 = Math.ceil(maxPreviewBytes / 3) * 4;
const thumbnail = z.string().min(1).max(maxBase64).regex(/^[A-Za-z0-9+/]+={0,2}$/u);

export const reviewPreviewsSchema = z.object({
  sourceKind: z.enum(['store', 'generated', 'local-files']),
  sourceUrl: z.string().trim().max(4_000).refine((value) => {
    if (!value) return true;
    try { return new URL(value).protocol === 'https:'; } catch { return false; }
  }),
  total: z.number().int().min(0).max(10_000),
  images: z.array(z.object({
    data: thumbnail,
    width: z.number().int().min(1).max(100_000),
    height: z.number().int().min(1).max(100_000)
  })).max(40),
  reference: thumbnail.nullable().optional().default(null)
}).refine(({ images, total, sourceKind, sourceUrl, reference }) =>
  images.length <= total && (sourceKind === 'local-files' ? !sourceUrl : !images.length || Boolean(sourceUrl))
    && (!reference || (sourceKind === 'generated' && images.length === 1)),
{ message: 'Некоректна кількість або тип мініатюр.' });

async function sanitizeThumbnail(data) {
  try {
    const buffer = Buffer.from(data, 'base64');
    if (buffer.length > maxPreviewBytes || buffer.toString('base64') !== data) throw new Error('size');
    const metadata = await sharp(buffer, { limitInputPixels: maxPreviewSide ** 2, failOn: 'warning' }).metadata();
    if (metadata.format !== 'webp' || !metadata.width || !metadata.height
      || metadata.width > maxPreviewSide || metadata.height > maxPreviewSide || (metadata.pages || 1) !== 1) {
      throw new Error('format');
    }
    // Re-encode to discard ancillary metadata and confirm the pixels decode.
    return (await sharp(buffer, { limitInputPixels: maxPreviewSide ** 2, failOn: 'warning' })
      .webp({ quality: 78 }).toBuffer()).toString('base64');
  } catch {
    throw new AppError(422, 'PHOTO_DESKTOP_PREVIEW_INVALID', 'Передайте коректну статичну мініатюру WebP до 320 × 320 пікселів.');
  }
}

export async function prepareReviewPreviews({ sourceKind, sourceUrl, total, images, reference }) {
  const prepared = [];
  for (const { data, width, height } of images) {
    prepared.push({ data: await sanitizeThumbnail(data), width, height });
  }
  return { sourceKind, sourceUrl, total, images: prepared, reference: reference ? await sanitizeThumbnail(reference) : null };
}

export async function illustrationReviewPreviews(reference, generated) {
  if (!reference || !generated) return null;
  const resize = async (buffer) => {
    const image = sharp(buffer, { limitInputPixels: 40_000_000 });
    const { width, height } = await image.metadata();
    const data = (await image.rotate().resize({ width: maxPreviewSide, height: maxPreviewSide, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78 }).toBuffer()).toString('base64');
    return { data, width, height };
  };
  const [original, result] = await Promise.all([resize(reference), resize(generated)]);
  return { sourceKind: 'generated', total: 1, images: [result], reference: original.data };
}
