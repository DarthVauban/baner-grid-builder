import { describe, expect, it } from 'vitest';
import { maxProducts, parseTable } from './table';

describe('seller photo table paste', () => {
  it('preserves single-column product names with punctuation, skipping blank rows', () => {
    expect(parseTable(' Case; green, 6.1" \r\n \r\nКабель\n', maxProducts).products).toEqual([
      { name: 'Case; green, 6.1"', sku: '' }, { name: 'Кабель', sku: '' }
    ]);
  });

  it('keeps leading zeroes and empty cells in tab-separated columns', () => {
    expect(parseTable('Навушники\t007\r\n\tSKU1\nФутляр\t', 3).products).toEqual([
      { name: 'Навушники', sku: '007' }, { name: '', sku: 'SKU1' }, { name: 'Футляр', sku: '' }
    ]);
    expect(parseTable('00012\nA4', 2, 'sku').products[0]).toEqual({ name: '', sku: '00012' });
  });

  it('rejects the whole paste on overflow, unexpected columns or long values', () => {
    for (const source of ['A\nB\nC', 'A\nB\t002\tC', 'A\n' + 'x'.repeat(201), 'A\t' + 'x'.repeat(101)]) {
      const parsed = parseTable(source, 2);
      expect(parsed.error).toBeTruthy();
      expect(parsed.products).toEqual([]);
    }
  });
});
