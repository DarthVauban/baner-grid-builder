import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import sharp from 'sharp';
import { AppError } from '../../../lib/app-error.js';
import { publicLookup } from './horoshop.client.js';

export const maxImageBytes = 8 * 1024 * 1024;
export const imageHash = (buffer) => createHash('sha256').update(buffer).digest('hex');

// Worker 9 uses a separate priority list from the five stores used by workers 1–8.
export const referenceSources = [
  { id: 'manufacturer', label: 'official manufacturer catalogue' },
  { id: 'official_distributor', label: 'official distributors' },
  { id: 'specialist_store', label: 'specialist online stores' },
  { id: 'alibaba', label: 'Alibaba', domains: ['alibaba.com'] },
  { id: 'aliexpress', label: 'AliExpress', domains: ['aliexpress.com', 'aliexpress.us'] },
  { id: 'marketplace_1688', label: '1688', domains: ['1688.com'] },
  { id: 'other_international', label: 'other international marketplaces' }
];
export const referencePriority = referenceSources.map(({ id }) => id);

export function checkReferencePriority(catalogUrl, checkedSources) {
  const invalid = !Array.isArray(checkedSources) || !checkedSources.length
    || checkedSources.some((source, index) => source !== referencePriority[index])
    || (!catalogUrl && checkedSources.length !== referencePriority.length);
  if (invalid) {
    throw new AppError(422, 'PHOTO_MCP_REFERENCE_PRIORITY', 'Перевірте джерела в порядку referencePriority до першого точного збігу. Для двох null потрібен повний список.');
  }
  if (!catalogUrl) return;
  // Check the product page, not the photo CDN. A platform seller's storefront
  // is still a marketplace, even when the seller is the manufacturer.
  const host = new URL(catalogUrl).hostname;
  const known = referenceSources.find(({ domains }) =>
    domains?.some((domain) => host === domain || host.endsWith(`.${domain}`)));
  const selected = referenceSources[checkedSources.length - 1];
  if ((known || selected.domains) && known !== selected) {
    throw new AppError(422, 'PHOTO_MCP_REFERENCE_DOMAIN', 'Домен картки товару не збігається з останнім перевіреним джерелом.');
  }
}

function invalidImage(message) {
  return new AppError(422, 'PHOTO_MCP_INVALID_IMAGE', message);
}

export function referenceUrl(value) {
  let url;
  try { url = new URL(value); } catch { /* handled below */ }
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password
    || !url.hostname.includes('.') || isIP(url.hostname) || url.hostname.includes(':') || url.hostname.endsWith('.')
    || /(?:^|\.)(?:local|localhost|internal|home|lan)\.?$/iu.test(url.hostname)
    || url.pathname === '/' || url.href.length > 2_000) {
    throw invalidImage('Потрібне пряме HTTPS-посилання на загальнодоступне джерело.');
  }
  url.hash = '';
  return url.href;
}

// Only retrieve the final image URL seen by the researcher. No redirects,
// ambient cookies or credentials. Resolve public addresses at connect time.
export async function downloadReference(value) {
  const url = referenceUrl(value);
  try {
    const response = await new Promise((resolve, reject) => {
      const outgoing = request(url, {
        signal: AbortSignal.timeout(15_000),
        agent: false,
        lookup: publicLookup((hostname) => lookup(hostname, { all: true, verbatim: true })),
        headers: { Accept: 'image/jpeg,image/png,image/webp' }
      }, resolve);
      outgoing.on('error', reject);
      outgoing.end();
    });
    if (response.statusCode !== 200 || !/^image\/(jpeg|png|webp)(?:;|$)/iu.test(response.headers['content-type'] || '')
      || Number(response.headers['content-length']) > maxImageBytes) {
      response.destroy();
      throw invalidImage('Перевірте кінцеву адресу файлу. Потрібне фото JPEG, PNG або WebP до 8 МіБ.');
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response) {
      bytes += chunk.length;
      if (bytes > maxImageBytes) throw invalidImage('Вихідне фото перевищує 8 МіБ.');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw invalidImage('Не вдалося завантажити вихідне фото. Перевірте доступність файлу.');
  }
}

export function decodeIllustration(encoded) {
  if (!encoded || encoded.length > Math.ceil(maxImageBytes / 3) * 4) throw invalidImage('Передайте фото до 8 МіБ.');
  const buffer = Buffer.from(encoded, 'base64');
  if (!buffer.length || buffer.length > maxImageBytes || buffer.toString('base64') !== encoded) {
    throw invalidImage('Файл має бути закодований у Base64 без префікса data URL.');
  }
  return buffer;
}

// A conservative check for an empty canvas or a clearly non-white backdrop.
// Product identity and fine detail still require the editor and human review.
async function checkBackground(buffer) {
  const sample = await sharp(buffer).resize(64, 64, { fit: 'fill' }).removeAlpha().toColourspace('srgb').raw().toBuffer();
  const corners = [0, 63, 64 * 63, 64 * 64 - 1];
  const white = corners.every((index) => sample.subarray(index * 3, index * 3 + 3).every((channel) => channel >= 245));
  if (!white || !sample.some((channel) => channel < 230)) {
    throw invalidImage('Потрібне фото з видимим товаром на чистому білому фоні та вільними кутами.');
  }
}

export async function prepareImage(input, generated = false) {
  try {
    if (!input?.length || input.length > maxImageBytes) throw invalidImage('Потрібне фото до 8 МіБ.');
    const image = sharp(input, { failOn: 'warning', limitInputPixels: 24_000_000 });
    const { width, height, pages, format } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format) || pages > 1 || Math.min(width, height) < 200) {
      throw invalidImage('Потрібне одне статичне фото JPEG, PNG або WebP від 200 × 200 пікселів.');
    }
    const side = generated ? 2200 : 1600;
    const output = await image.rotate().flatten({ background: '#fff' })
      .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 95 }).toBuffer();
    if (output.length > maxImageBytes) throw invalidImage('Фото перевищує 8 МіБ після обробки.');
    if (generated) await checkBackground(output);
    return output;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw invalidImage('Файл пошкоджено або він не є підтримуваним фото.');
  }
}
