import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { AppError } from '../../../lib/app-error.js';
import { publicLookup } from './horoshop.client.js';

const productPaths = {
  'rozetka.com.ua': /^\/(?:(?:ua|ru)\/)?[^/]+\/(p\d+)\/?$/iu,
  'comfy.ua': /^\/(?:(?:ua|ru)\/)?([^/]+\.html)\/?$/iu,
  'allo.ua': /^\/(?:(?:ua|ru)\/)?([^/]+\/[^/]+\.html)\/?$/iu,
  'foxtrot.com.ua': /^\/(?:(?:uk|ua|ru)\/)?(shop\/[^/]+\.html)\/?$/iu,
  'prom.ua': /^\/(?:(?:ua|ru)\/)?(p\d+|m-?\d+)(?:-[^/]+)?\.html\/?$/iu
};

function marketplace(url) {
  return Object.keys(productPaths).find((domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`));
}

function productIdentity(value) {
  try {
    const url = new URL(value);
    const domain = marketplace(url);
    if (!domain || url.protocol !== 'https:' || url.username || url.password || url.port) return '';
    const match = productPaths[domain].exec(url.pathname);
    return match ? `${domain}/${match[1]}` : '';
  } catch {
    return '';
  }
}

export function isPhotoMcpProductPage(value) {
  return Boolean(productIdentity(value));
}

function pageHeaders(url, signal) {
  return new Promise((resolve, reject) => {
    const outgoing = request(url, {
      signal,
      lookup: publicLookup((hostname) => lookup(hostname, { all: true, verbatim: true })),
      headers: { Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'uk-UA,uk;q=0.9' }
    }, (response) => {
      resolve({ status: response.statusCode, location: response.headers.location, contentType: response.headers['content-type'] });
      // Only the live HTTP status and redirect destination are needed here.
      response.destroy();
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
}

function invalidPage(message) {
  return new AppError(422, 'PHOTO_MCP_INVALID_PRODUCT_PAGE', message);
}

export async function checkPhotoMcpProductPage(value, readHeaders = pageHeaders) {
  const expected = productIdentity(value);
  if (!expected) {
    throw invalidPage('Потрібне пряме посилання на картку окремого товару, без категорій, списків і пошуку.');
  }
  let url = new URL(value);
  const signal = AbortSignal.timeout(5_000);
  for (let redirects = 0; redirects <= 4; redirects += 1) {
    let response;
    try {
      response = await readHeaders(url, signal);
    } catch {
      // Some marketplaces block server requests. The agent must verify a live
      // product page, and the desktop checks the actual landing page before parsing.
      return;
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      try {
        url = new URL(response.location || '', url);
      } catch {
        throw invalidPage('Магазин повернув некоректну адресу перенаправлення.');
      }
      if (!response.location || productIdentity(url) !== expected) {
        throw invalidPage('Посилання перенаправляє на категорію, список або іншу сторінку. Знайдіть актуальну картку товару.');
      }
      continue;
    }
    if ([404, 410].includes(response.status) || (response.status >= 200 && response.status < 300
      && response.contentType && !/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/iu.test(response.contentType))) {
      throw invalidPage('За посиланням немає доступної картки товару.');
    }
    return;
  }
  throw invalidPage('Посилання має надто багато перенаправлень. Знайдіть актуальну картку товару.');
}
