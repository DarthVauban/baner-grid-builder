import { describe, expect, it } from 'vitest';
import { emptyRow, hasProduct, maxProducts, pasteProducts } from './table';

describe('seller photo table paste', () => {
  it('pastes columns independently and keeps empty rows aligned until confirmation', () => {
    const input = [{ sku: '12', name: 'Перший' }, emptyRow()];
    const skus = pasteProducts(input, '007\r\n\r\nMX10\r\n', 1, 'sku', maxProducts);
    const names = pasteProducts(skus.rows, ' Case; green, 6.1" \n\nКабель\nЧохол', 1, 'name', maxProducts);
    expect(names.rows).toEqual([
      input[0], { sku: '007', name: 'Case; green, 6.1"' }, emptyRow(),
      { sku: 'MX10', name: 'Кабель' }, { sku: '', name: 'Чохол' }
    ]);
    expect(names.rows.filter(hasProduct)).toHaveLength(4);
    expect(input[1]).toEqual(emptyRow());
  });

  it('updates only the targeted cells when pasting over filled rows', () => {
    const { rows } = pasteProducts([emptyRow()], '007\tНавушники\r\nSKU1\t\r\n\tФутляр', 0, 'sku', 3);
    expect(rows).toEqual([
      { sku: '007', name: 'Навушники' }, { sku: 'SKU1', name: '' }, { sku: '', name: 'Футляр' }
    ]);
    expect(pasteProducts(rows, 'A4\n00012', 1, 'sku', 3).rows).toEqual([
      rows[0], { sku: 'A4', name: '' }, { sku: '00012', name: 'Футляр' }
    ]);
    expect(pasteProducts(rows, 'Чохол', 0, 'name', 3).rows[0]).toEqual({ sku: '007', name: 'Чохол' });
  });

  it('keeps quoted spreadsheet cells with embedded line breaks on one row', () => {
    const result = pasteProducts([emptyRow()], 'A1\t"Кабель\nUSB-C 6"""\nA2\tСкло', 0, 'sku', 2);
    expect(result.rows).toEqual([{ sku: 'A1', name: 'Кабель USB-C 6"' }, { sku: 'A2', name: 'Скло' }]);
  });

  it('rejects overflow, extra columns or long values without changing any rows', () => {
    const original = [emptyRow(), { sku: '123', name: 'Товар' }];
    for (const source of ['A\nB\nC', 'A\nB\t002\tC', 'A\n' + 'x'.repeat(101), 'A\t' + 'x'.repeat(201)]) {
      const result = pasteProducts(original, source, 1, 'sku', 3);
      expect(result.error).toBeTruthy();
      expect(result.rows).toBe(original);
    }
    expect(pasteProducts(original, 'A\tB', 1, 'name', 3).error).toContain('Артикул');
  });
});
