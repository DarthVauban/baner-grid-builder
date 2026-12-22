import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api';
import { ToastProvider } from '../../toast/ToastContext';
import { ConfirmDialogProvider } from '../../dialogs/ConfirmDialogContext';
import type { SelectionDetails } from '../../types/horoshop-selections';
import { HoroshopSelectionsPage } from './HoroshopSelectionsPage';
import { SelectionPicker } from './SelectionPicker';

const selection: SelectionDetails = {
  id: 'selection-1', name: 'Новинки', owned: true, owner: 'Андрій', isNew: true, pinned: false,
  mode: 'fixed', revision: 1, unavailableCount: 0, createdAt: '2026-12-20', updatedAt: '2026-12-20',
  itemCount: 1, modificationCount: 1, productCount: 1, partialProductCount: 1, withPhotos: 0, googleCount: 0,
  facebookCount: 0, sharedWith: [], filters: null, items: [{
    productId: 'product', modificationId: 'black', title: 'Phone Black', sku: 'PHONE-BLACK', productSku: 'PHONE',
    productTitle: 'Phone', brand: 'Example', imageUrl: '', availability: '', variantCount: 2, hasPhotos: false,
    google: 'disabled', facebook: 'disabled'
  }]
};

function mount(view: ReactNode, items = [selection]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['tool-access'], ['horoshop_selections', 'horoshop_feeds']);
  vi.spyOn(api.horoshopSelections, 'list').mockResolvedValue(items);
  return render(<QueryClientProvider client={client}><MemoryRouter><ToastProvider><ConfirmDialogProvider>
    {view}
  </ConfirmDialogProvider></ToastProvider></MemoryRouter></QueryClientProvider>);
}

describe('Horoshop selection library', () => {
  afterEach(() => vi.restoreAllMocks());

  it('keeps even a single new selection unselected and warns before a parent-level action', async () => {
    const result = { ...selection, productIds: ['product'], articles: ['PHONE'] };
    const apply = vi.spyOn(api.horoshopSelections, 'apply').mockResolvedValue(result);
    const onProducts = vi.fn();
    mount(<SelectionPicker tool="feeds" onProducts={onProducts} />);
    const picker = screen.getByRole('button', { name: 'Глобальна вибірка' });
    await waitFor(() => expect(picker).toBeEnabled());
    const submit = screen.getByRole('button', { name: 'Застосувати вибірку' });
    expect(submit).toBeDisabled();
    fireEvent.click(picker);
    fireEvent.click(await screen.findByRole('option', { name: /Нова · Новинки/ }));
    expect(screen.getByText(/всіх модифікацій/)).toBeInTheDocument();
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(submit);
    await waitFor(() => expect(onProducts).toHaveBeenCalledWith(result));
    expect(apply).toHaveBeenCalledWith('selection-1', 'feeds');
  });

  it('opens a shared selection explicitly and shows only allowed destinations and copy actions', async () => {
    const shared = { ...selection, owned: false, isNew: false };
    const open = vi.spyOn(api.horoshopSelections, 'open').mockResolvedValue(shared);
    mount(<HoroshopSelectionsPage />);
    const row = await screen.findByRole('button', { name: /^Новинки/ });
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(row);
    expect(await screen.findByText('Phone Black')).toBeInTheDocument();
    expect(open.mock.calls[0][0]).toBe('selection-1');
    expect(screen.getByRole('link', { name: 'Товарні фіди' })).toHaveAttribute('href', '/tools/horoshop-feeds?globalSelection=selection-1');
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByText('Створити копію')).toBeInTheDocument();
    expect(screen.queryByText('Редагувати')).toBeNull();
    expect(screen.queryByText('Видалити')).toBeNull();
  });

  it('deletes owned lists from the library only after confirmation and preserves shared lists', async () => {
    const remove = vi.spyOn(api.horoshopSelections, 'remove').mockResolvedValue({ deleted: true });
    mount(<HoroshopSelectionsPage />, [
      selection, { ...selection, id: 'second', name: 'Старі' }, { ...selection, id: 'shared', name: 'Чужі', owned: false }
    ]);
    await screen.findByText('Чужі');
    expect(screen.queryByLabelText('Видалити вибірку Чужі')).toBeNull();
    fireEvent.click(screen.getByLabelText('Видалити вибірку Новинки'));
    fireEvent.click(screen.getByText('Скасувати'));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Вибрати Новинки'));
    fireEvent.click(screen.getByLabelText('Вибрати Старі'));
    fireEvent.click(screen.getByText('Видалити вибрані (2)'));
    fireEvent.click(screen.getByRole('button', { name: 'Видалити' }));
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(2));
    expect(remove.mock.calls).toEqual([['selection-1', 1], ['second', 1]]);
  });

  it('saves the exact previewed modification as a fixed selection by default', async () => {
    const create = vi.spyOn(api.horoshopSelections, 'create').mockResolvedValue(selection);
    vi.spyOn(api.horoshopSelections, 'preview').mockResolvedValue({ ...selection, ambiguous: [], unmatched: [] });
    mount(<HoroshopSelectionsPage />);
    fireEvent.click(screen.getByText('Створити вибірку'));
    fireEvent.change(screen.getByLabelText('Назва вибірки'), { target: { value: 'Грудень' } });
    fireEvent.change(screen.getByLabelText(/Назви та артикули, по одному/), { target: { value: 'PHONE-BLACK' } });
    fireEvent.click(screen.getByText('Переглянути склад'));
    await screen.findByText('Phone Black');
    fireEvent.click(screen.getByText('Зберегти вибірку'));
    await waitFor(() => expect(create).toHaveBeenCalledWith({
      name: 'Грудень', mode: 'fixed', targets: [{ productId: 'product', modificationId: 'black' }]
    }));
  });
});
