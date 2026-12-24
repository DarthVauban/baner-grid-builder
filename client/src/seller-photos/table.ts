import type { SellerProduct } from '../types/seller-photos';

export const maxProducts = 300;
export const lengthError = 'Максимальна довжина назви — 200 символів, артикулу — 100.';

export const emptyRow = (): SellerProduct => ({ sku: '', name: '' });
export const hasProduct = (row: SellerProduct) => Boolean(row.sku.trim() || row.name.trim());

export function pasteProducts(
  rows: SellerProduct[], text: string, start: number, field: keyof SellerProduct, limit: number
) {
  const fail = (error: string) => ({ rows, error });
  // Excel and Sheets quote cells containing line breaks. Inputs hold a single line.
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '')
    .replace(/(^|[\t\n])"((?:[^"]|"")*)"(?=[\t\n]|$)/g, (_, prefix: string, value: string) =>
      prefix + value.replace(/""/g, '"').replace(/[\t\n]/g, ' '))
    .split('\n');
  if (start + lines.length > limit) {
    return fail('У вибірці може бути до 300 товарів. З цієї комірки можна вставити до ' + (limit - start) + ' рядків.');
  }
  const next = [...rows];
  for (const [offset, line] of lines.entries()) {
    const cells = line.split('\t').map(cell => cell.trim());
    if (cells.length > 2) return fail('Скопіюйте щонайбільше дві колонки — артикул і назву товару.');
    if (cells.length === 2 && field === 'name') return fail('Для двох колонок почніть вставку з комірки «Артикул».');
    const index = start + offset;
    const row = { ...(next[index] ?? emptyRow()), [field]: cells[0] };
    if (cells.length === 2) row.name = cells[1];
    if (row.name.length > 200 || row.sku.length > 100) return fail(lengthError);
    // Keep gaps until confirmation so the second column can be pasted separately.
    next[index] = row;
  }
  return { rows: next, error: '' };
}
