// Only standalone packaging notes are ignored. Parenthesized model, colour
// and bundle details remain part of the query, even next to a packaging note.
const packagingNote = String.raw`(?:тех(?:н(?:ічн[ае]|ическ(?:ая|ий|ое)))?[\s._‐‑–—-]*(?:пак(?:ет|ування|овка)?|уп(?:ак(?:овка)?)?)|tech(?:nical)?[\s._-]*pack(?:aging)?)[.]?`;
const packagingPattern = new RegExp(
  String.raw`(?:\(\s*${packagingNote}\s*\)|\[\s*${packagingNote}\s*\]|(?<![\p{L}\p{N}])${packagingNote}(?![\p{L}\p{N}]))`, 'giu'
);

export function photoSearchQuery(title) {
  return String(title ?? '').replace(packagingPattern, ' ').replace(/\s+/gu, ' ').trim();
}
