import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseFragment } from 'parse5';

const repairHtml = readFileSync(new URL('./repair.html', import.meta.url), 'utf8');
const styleVersion = createHash('sha256').update(readFileSync(new URL('./assets/page.css', import.meta.url))).digest('hex').slice(0, 12);
const contentElements = new Set('article section div h2 h3 h4 h5 p ul ol li strong b em i br a img figure figcaption blockquote code pre details summary hr table caption thead tbody tr th td'.split(' '));
const voidElements = new Set(['br', 'img', 'hr']);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/gu, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function safeUrl(value, image) {
  if (!image && /^#[\w-]+$/u.test(value)) return value;
  const url = URL.parse(value);
  if (url?.protocol === 'https:' && !url.username && !url.password) return url.href;
  if (!image && url && ['mailto:', 'tel:'].includes(url.protocol)) return url.href;
  return '';
}

function renderNode(node, depth = 0) {
  if (depth > 60) return '';
  if (node.nodeName === '#text') return escapeHtml(node.value);
  const tag = node.tagName;
  if (!contentElements.has(tag) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') return '';
  const attributes = new Map(node.attrs.map(({ name, value }) => [name, value]));
  const id = attributes.get('id');
  let attrs = id && /^[\w-]+$/u.test(id) ? ` id="${id}"` : '';
  if (tag === 'img') {
    const src = safeUrl(attributes.get('src') || '', true);
    if (!src) return '';
    attrs += ` src="${escapeHtml(src)}" alt="${escapeHtml(attributes.get('alt'))}" loading="lazy" referrerpolicy="no-referrer"`;
  }
  if (tag === 'a') {
    const href = safeUrl(attributes.get('href') || '', false);
    if (href) attrs += ` href="${escapeHtml(href)}"${href.startsWith('#') ? '' : ' target="_blank" rel="noopener noreferrer"'}`;
  }
  const opening = `<${tag}${attrs}>`;
  return voidElements.has(tag) ? opening : `${opening}${node.childNodes.map((child) => renderNode(child, depth + 1)).join('')}</${tag}>`;
}

export function sanitizeInformationPageHtml(html) {
  return parseFragment(html).childNodes.map((node) => renderNode(node)).join('');
}

export function informationPageHtml({ content, publicId, parentOrigin = '', acceptsApplications = false, preview = false }) {
  const title = escapeHtml(content.name);
  const action = acceptsApplications || preview
    ? '<button type="button" class="button" data-application-trigger>Залишити заявку</button>'
    : '';
  const body = content.template === 'repair'
    ? repairHtml
    : `<article class="information-article"><h1>${title}</h1>${sanitizeInformationPageHtml(content.bodyHtml)}${action}</article>`;
  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><link rel="stylesheet" href="/api/public/information-pages/assets/page.css?v=${styleVersion}">
<script src="/api/public/information-pages/frame.js" defer></script></head>
<body><main class="shell" data-information-page data-public-id="${escapeHtml(publicId)}" data-parent-origin="${escapeHtml(parentOrigin)}" data-accepts-applications="${acceptsApplications}" data-preview="${preview}">${body}</main></body></html>`;
}
