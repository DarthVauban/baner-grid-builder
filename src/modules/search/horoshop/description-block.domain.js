import { z } from 'zod';
import { hasUnmarkedLeadingDescriptionText, managedDescriptionBlockClass as marker } from './description-html.js';

const hexColor = z.string().regex(/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/iu).nullable();
const spacing = z.number().int().min(0).max(64);
const nonemptyText = (max) => z.string().trim().min(1).max(max).refine((value) => !value.includes('\0'));

export const descriptionBlockSettingsInput = z.object({
  enabled: z.boolean(),
  usedCondition: nonemptyText(255),
  text: nonemptyText(500),
  fontSize: z.number().int().min(0).max(72),
  fontWeight: z.enum(['normal', 'bold']),
  textColor: hexColor,
  backgroundColor: hexColor,
  borderColor: hexColor,
  borderWidth: z.number().int().min(0).max(12),
  borderRadius: spacing,
  paddingX: spacing,
  paddingY: spacing,
  marginBottom: spacing
}).strict();

export const defaultDescriptionBlockSettings = Object.freeze({
  enabled: false,
  usedCondition: 'б/в',
  text: 'Стан товару: вживаний (Б/В)',
  fontSize: 0,
  fontWeight: 'bold',
  textColor: null,
  backgroundColor: null,
  borderColor: null,
  borderWidth: 0,
  borderRadius: 0,
  paddingX: 0,
  paddingY: 0,
  marginBottom: 0
});

const tags = /<!--[\s\S]*?(?:-->|$)|<(?<raw>script|style)(?=\s|>)(?:[^<>"']|"[^"]*"|'[^']*')*>[\s\S]*?(?:<\/\k<raw>\s*>|$)|<(?<element>[a-z][a-z\d:-]*)(?=\s|[/>]|$)(?<attributes>(?:[^<>"']|"[^"]*"|'[^']*')*)(?:>|(?=<|$))/giu;
const textAndClosingTag = /^[^<]*<\/p\s*>/iu;
const attribute = /\s+([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>\x60=]+)))?/gu;
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function splitDescription(html) {
  const unmanaged = { leading: '', content: html, managed: false };
  if (!html.includes(marker)) return unmanaged;
  const leading = /^\s*/u.exec(html)[0];
  let managed;
  for (const match of html.matchAll(tags)) {
    if (!match.groups.attributes?.includes(marker)) continue;
    const classes = [...match.groups.attributes.matchAll(attribute)]
      .filter((item) => item[1].toLowerCase() === 'class')
      .map((item) => item[2] ?? item[3] ?? item[4] ?? '');
    if (!classes.some((value) => value.split(/\s+/u).includes(marker))) continue;
    if (managed || match.index !== leading.length || classes.length !== 1
      || match.groups.element.toLowerCase() !== 'p' || !match[0].endsWith('>')) {
      throw new TypeError('Unexpected position or wrapper for the managed description block.');
    }
    const afterOpeningTag = html.slice(match.index + match[0].length);
    const body = textAndClosingTag.exec(afterOpeningTag);
    if (!body) throw new TypeError('Unexpected markup inside the managed description block.');
    managed = { leading, content: afterOpeningTag.slice(body[0].length), managed: true };
  }
  return managed ?? unmanaged;
}

function renderBlock(settings, escapedText) {
  const { fontSize, fontWeight, textColor, backgroundColor, borderColor, borderWidth,
    borderRadius, paddingX, paddingY, marginBottom } = settings;
  const styles = [`font-weight:${fontWeight}`, `margin:0 0 ${marginBottom}px`];
  if (fontSize) styles.push(`font-size:${fontSize}px`);
  if (textColor) styles.push(`color:${textColor}`);
  if (backgroundColor) styles.push(`background-color:${backgroundColor}`);
  if (borderWidth) styles.push(`border:${borderWidth}px solid ${borderColor ?? 'currentColor'}`);
  if (borderRadius) styles.push(`border-radius:${borderRadius}px`);
  if (paddingX || paddingY) styles.push(`padding:${paddingY}px ${paddingX}px`);
  return `<p class="${marker}" style="${styles.join(';')}">${escapedText}</p>`;
}

export function planDescriptionBlock(descriptionHtml, settings, include) {
  if (typeof descriptionHtml !== 'string') throw new TypeError('Expected the current product description HTML.');
  const { leading, content, managed } = splitDescription(descriptionHtml);
  let block = '';
  if (include) {
    const validated = descriptionBlockSettingsInput.parse(settings);
    const escapedText = validated.text.replace(/[&<>"']/gu, (character) => entities[character]);
    if (!managed && hasUnmarkedLeadingDescriptionText(descriptionHtml, validated.text)) {
      return { html: descriptionHtml, changed: false };
    }
    block = renderBlock(validated, escapedText);
  }
  const html = `${leading}${block}${content}`;
  return { html, changed: html !== descriptionHtml };
}
