import type { SellerProduct } from '../types/seller-photos';

export const maxProducts = 300;
export const lengthError = 'Максимальна довжина назви — 200 символів, артикулу — 100.';

export function parseTable(text: string, remaining: number, singleColumn: keyof SellerProduct = 'name') {
  const products: SellerProduct[] = [];
  const fail = (error: string) => ({ products: [], error });
  for (const line of text.split(/\r\n?|\n/)) {
    if (!line.trim()) continue;
    const columns = line.split('\t').map(cell => cell.trim());
    if (columns.length > 2) return fail('Скопіюйте лише назви або дві колонки — назву й артикул.');
    const [name, sku = ''] = columns.length === 1 && singleColumn === 'sku' ? ['', columns[0]] : columns;
    if (name.length > 200 || sku.length > 100) return fail(lengthError);
    if (products.length >= remaining) return fail('У вибірці може бути до 300 товарів. Залишилося місць — ' + remaining + '.');
    products.push({ name, sku });
  }
  return { products, error: '' };
}
