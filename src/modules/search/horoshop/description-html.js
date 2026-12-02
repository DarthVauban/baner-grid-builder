import { generate, parse } from 'css-tree';
import { parseFragment } from 'parse5';

export const managedDescriptionBlockClass = 'mt-workspace-product-condition-note';

const blockProperties = new Set([
  'font-weight', 'margin', 'font-size', 'color', 'background-color', 'border',
  'border-radius', 'padding'
]);

function canonicalColors(value) {
  return value
    .replace(/#([a-f\d]{6}|[a-f\d]{3})(?![a-f\d])/giu, (_, hex) =>
      '#' + (hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex).toLowerCase())
    .replace(/\brgba?\(\s*(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})(?:\s*[,/]\s*1(?:\.0+)?)?\s*\)/giu,
      (raw, red, green, blue) => {
        const channels = [red, green, blue].map(Number);
        return channels.every((channel) => channel <= 255)
          ? '#' + channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')
          : raw;
      });
}

function blockValue(property, source) {
  if (property === 'color' || property === 'background-color' || property === 'border') {
    return canonicalColors(source).replace(/\bcurrentcolor\b/giu, 'currentcolor');
  }
  if (property === 'font-weight') {
    const value = source.toLowerCase();
    return { '400': 'normal', '700': 'bold' }[value] ?? value;
  }
  if (['margin', 'padding', 'border-radius'].includes(property)) {
    const lengths = source.split(' ');
    if (lengths.length <= 4 && lengths.every((length) => /^(?:0|\d+px)$/u.test(length))) {
      const [top, right = top, bottom = top, left = right] = lengths;
      return [top, right, bottom, left].map((length) => length === '0px' ? '0' : length).join(' ');
    }
  }
  return source;
}

function styleSignature(source, managed) {
  let malformed = false;
  try {
    const styles = parse(source, { context: 'declarationList', onParseError: () => { malformed = true; } });
    if (malformed) return source;
    const declarations = styles.children.toArray();
    const names = new Set(declarations.map((declaration) => declaration.property?.toLowerCase()));
    // Only our independent, single-use properties can be reordered safely. Other styles retain cascade order.
    if (!managed || names.size !== declarations.length || [...names].some((name) => !blockProperties.has(name))) {
      return generate(styles);
    }
    return declarations.map(({ property, value, important }) => {
      const name = property.toLowerCase();
      return `${name}:${blockValue(name, generate(value))}${important ? '!important' : ''}`;
    }).sort().join(';');
  } catch {
    return source;
  }
}

function isManagedBlock(node) {
  return node.tagName === 'p' && node.attrs.some(({ name, value }) =>
    name === 'class' && value.split(/[\t\n\f\r ]+/u).includes(managedDescriptionBlockClass));
}

function whitespace(node) {
  return node?.nodeName === '#text' && /^[\t\n\f\r ]*$/u.test(node.value);
}

function nodeSignature(node) {
  if (!node.tagName) return [node.nodeName, node.value ?? node.data];
  const managed = isManagedBlock(node);
  const attrs = node.attrs.map(({ name, value, namespace, prefix }) => [
    `${namespace ?? ''}|${prefix ?? ''}|${name}`,
    name === 'style' && !namespace ? styleSignature(value, managed) : value
  ]).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  return [node.namespaceURI, node.tagName, attrs, (node.content ?? node).childNodes.map(nodeSignature)];
}

function fragmentSignature(html) {
  const nodes = parseFragment(html).childNodes;
  if (whitespace(nodes[0])) nodes.shift();
  if (whitespace(nodes.at(-1))) nodes.pop();
  if (nodes[0] && isManagedBlock(nodes[0]) && whitespace(nodes[1])) nodes.splice(1, 1);
  return JSON.stringify(nodes.map(nodeSignature));
}

export function equivalentDescriptionHtml(expected, actual) {
  if (typeof expected !== 'string' || typeof actual !== 'string') return false;
  if (expected === actual) return true;
  try {
    return fragmentSignature(expected) === fragmentSignature(actual);
  } catch {
    return false;
  }
}

export function hasUnmarkedLeadingDescriptionText(html, text) {
  const first = parseFragment(html).childNodes.find((node) => !whitespace(node));
  return first?.tagName === 'p'
    && first.attrs.every(({ name, namespace }) => name === 'style' && !namespace)
    && first.childNodes.length === 1
    && first.childNodes[0].nodeName === '#text'
    && first.childNodes[0].value === text;
}
