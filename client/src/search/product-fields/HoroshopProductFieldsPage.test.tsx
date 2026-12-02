import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api';
import { ToastProvider } from '../../toast/ToastContext';
import type { DescriptionBlockSettings, ProductFieldCatalog, ProductFieldFilters, ProductFieldOperation } from '../../types/horoshop-product-fields';
import { HoroshopProductFieldsPage } from './HoroshopProductFieldsPage';

const phone = {
  id: 'phone', externalId: '1', sku: 'PHONE', title: 'Телефон', imageUrl: null, pageUrl: null,
  condition: 'Новий', stickers: [{ id: 'promo', title: 'Акція' }],
  modifications: [{ sku: 'PHONE-BLACK', condition: 'Новий' }, { sku: 'PHONE-WHITE', condition: 'б/в' }]
};
const headset = {
  id: 'headset', externalId: '2', sku: 'HEADSET', title: 'Навушники', imageUrl: null, pageUrl: null,
  condition: 'Новий', stickers: [], modifications: []
};
const tablet = {
  id: 'tablet', externalId: '3', sku: 'TABLET', title: 'Планшет', imageUrl: null, pageUrl: null,
  condition: null, stickers: [{ id: 'outlet', title: 'Розпродаж' }], modifications: []
};
const catalog: ProductFieldCatalog = {
  integration: {
    configured: true, status: 'connected', storeDomain: 'shop.example.com', pollingIntervalMinutes: 15,
    lastSyncAt: '2026-11-11T10:00:00Z', lastError: null,
    counts: { categories: 1, stickers: 2, products: 3, modifications: 2 }, latestRun: null
  },
  items: [phone, headset, tablet], stickers: [...phone.stickers, ...tablet.stickers],
  conditionOptions: ['Новий', 'б/в', 'Відновлений'], total: 3, page: 1, pageSize: 25, pageCount: 1
};
const preview: ProductFieldOperation = {
  id: 'operation', condition: 'Відновлений', status: 'draft', errorMessage: '', actorUserId: null,
  createdAt: '2026-11-11T10:00:00Z', startedAt: null, completedAt: null, counts: { pending: 1 }, total: 1,
  items: [{
    id: 'item', productId: phone.id, article: phone.sku, title: phone.title,
    articles: phone.modifications.map((offer) => offer.sku),
    before: phone.modifications.map((offer) => ({ article: offer.sku, condition: offer.condition })),
    target: phone.modifications.map((offer) => ({ article: offer.sku, condition: 'Відновлений' })),
    status: 'pending', message: ''
  }]
};
const descriptionSettings: DescriptionBlockSettings = {
  enabled: false, usedCondition: 'б/в', text: 'Стан товару: вживаний (Б/В)',
  fontSize: 0, fontWeight: 'bold', textColor: null, backgroundColor: null, borderColor: null,
  borderWidth: 0, borderRadius: 0, paddingX: 0, paddingY: 0, marginBottom: 0
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><ToastProvider>
    <HoroshopProductFieldsPage />
  </ToastProvider></MemoryRouter></QueryClientProvider>);
}

async function submitSearch(user: ReturnType<typeof userEvent.setup>, input: string) {
  await user.click(screen.getByRole('button', { name: 'Назва або артикул' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Назви або артикули' }), { target: { value: input } });
  await user.click(screen.getByRole('button', {
    name: input.includes('\n') ? 'Створити вибірку зі списку' : 'Застосувати пошук'
  }));
}

function filteredCatalog(filters: ProductFieldFilters, ids = catalog.items.map((product) => product.id)): ProductFieldCatalog {
  const items = catalog.items.filter((product) => ids.includes(product.id)
    && (!filters.stickerIds.length || product.stickers.some((sticker) => filters.stickerIds.includes(sticker.id)))
    && (filters.condition === null || (product.condition ?? '') === filters.condition));
  return { ...catalog, items, total: items.length, matchingProductIds: items.map((product) => product.id) };
}

beforeEach(() => {
  vi.spyOn(api.horoshopProductFields, 'descriptionBlockSettings').mockResolvedValue(descriptionSettings);
});
afterEach(() => vi.restoreAllMocks());

describe('HoroshopProductFieldsPage', () => {
  it('requires an explicit condition, previews every variant, and shows verified state after confirmation', async () => {
    const user = userEvent.setup();
    vi.spyOn(api.horoshopProductFields, 'catalog').mockResolvedValue(catalog);
    const prepare = vi.spyOn(api.horoshopProductFields, 'preview').mockResolvedValue(preview);
    const queued: ProductFieldOperation = { ...preview, status: 'queued' };
    const completed: ProductFieldOperation = {
      ...preview, status: 'completed', counts: { succeeded: 1 },
      items: preview.items.map((item) => ({ ...item, status: 'succeeded', observed: item.target }))
    };
    const apply = vi.spyOn(api.horoshopProductFields, 'apply').mockResolvedValue(queued);
    vi.spyOn(api.horoshopProductFields, 'operation').mockResolvedValue(completed);
    vi.spyOn(api.horoshopProductFields, 'history').mockResolvedValue([{ ...completed, confirmed: 1, problems: 0 }]);
    renderPage();

    const phoneRow = await screen.findByRole('row', { name: /Телефон/ });
    expect(within(phoneRow).getByText('Різний у модифікацій')).toBeInTheDocument();
    await user.click(within(phoneRow).getByRole('button', { name: 'Змінити' }));
    const action = screen.getByRole('dialog', { name: 'Змінити стан товару' });
    expect(within(action).getByRole('button', { name: 'Перевірити зміни' })).toBeDisabled();
    await user.click(within(action).getByRole('button', { name: 'Новий стан товару' }));
    expect(screen.queryByRole('option', { name: 'Не вказано' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: 'Відновлений' }));
    await user.click(within(action).getByRole('button', { name: 'Перевірити зміни' }));
    expect(prepare).toHaveBeenCalledWith([phone.id], 'Відновлений');
    const review = await screen.findByRole('region', { name: 'Перегляд майбутніх змін' });
    expect(within(review).getByText('Артикулів').parentElement).toHaveTextContent('2');
    await user.click(within(review).getByText('За артикулами (2)'));
    expect(within(review).getByText('Було: Новий')).toBeInTheDocument();
    expect(within(review).getByText('Було: б/в')).toBeInTheDocument();
    expect(within(review).getAllByText('Має стати: Відновлений')).toHaveLength(2);
    expect(apply).not.toHaveBeenCalled();

    await user.click(within(review).getByRole('button', { name: 'Застосувати зміни' }));
    expect(apply).toHaveBeenCalledWith('operation');
    expect(await screen.findByRole('heading', { name: 'Результат операції' })).toBeInTheDocument();
    const resultRow = screen.getByRole('row', { name: /Телефон/ });
    await user.click(within(resultRow).getByText('За артикулами (2)'));
    expect(within(resultRow).getAllByText('Фактичний стан: Відновлений')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'До історії' }));
    expect(await screen.findByText('1 із 1')).toBeInTheDocument();
  });

  it('keeps pasted IDs scoped across sticker and condition filters and respects manual selection', async () => {
    const user = userEvent.setup();
    const browse = vi.spyOn(api.horoshopProductFields, 'catalog').mockImplementation(async (filters) => filteredCatalog(filters));
    const resolve = vi.spyOn(api.horoshopProductFields, 'resolve').mockResolvedValue({
      matched: catalog.items.map((product) => ({ input: product.sku, productId: product.id, sku: product.sku, title: product.title })),
      ambiguous: [], unmatched: ['UNKNOWN']
    });
    const scoped = vi.spyOn(api.horoshopProductFields, 'catalogSelection').mockImplementation(async (ids, filters) => filteredCatalog(filters, ids));
    const select = vi.spyOn(api.horoshopProductFields, 'select').mockImplementation(async (filters, ids) => ({
      productIds: filteredCatalog(filters, ids).matchingProductIds ?? []
    }));
    const prepare = vi.spyOn(api.horoshopProductFields, 'preview').mockResolvedValue(preview);
    renderPage();
    await screen.findByText(phone.title);

    await submitSearch(user, 'PHONE-BLACK');
    expect(browse).toHaveBeenLastCalledWith({ search: 'PHONE-BLACK', stickerIds: [], condition: null }, 1, 25, expect.anything());
    expect(resolve).not.toHaveBeenCalled();
    await user.click(screen.getByText('Будь-які стікери'));
    await user.click(screen.getByRole('checkbox', { name: 'Акція' }));
    await user.click(screen.getByRole('checkbox', { name: 'Розпродаж' }));

    const ids = [phone.id, headset.id, tablet.id];
    const combined = { search: '', stickerIds: ['promo', 'outlet'], condition: null };
    await submitSearch(user, 'PHONE\nHEADSET\nTABLET\nUNKNOWN');
    expect(await screen.findByText('Не знайдено: UNKNOWN')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('2 товарів вибрано')).toBeInTheDocument());
    expect(scoped).toHaveBeenLastCalledWith(ids, combined, 1, 25, expect.anything());
    expect(screen.getByRole('checkbox', { name: 'Вибрати PHONE' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Вибрати TABLET' })).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'Вибрати HEADSET' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Вибрати PHONE' }));
    expect(screen.getByRole('checkbox', { name: 'Вибрати TABLET' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Вибрати всі 2 за фільтром' }));
    expect(select).toHaveBeenLastCalledWith(combined, ids);
    expect(screen.getByRole('checkbox', { name: 'Вибрати PHONE' })).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Стан товару' }));
    await user.click(screen.getByRole('option', { name: 'Не вказано' }));
    const selectAll = await screen.findByRole('button', { name: 'Вибрати всі 1 за фільтром' });
    expect(scoped).toHaveBeenLastCalledWith(ids, { ...combined, condition: '' }, 1, 25, expect.anything());
    expect(screen.getByRole('button', { name: 'Масова дія' })).toBeDisabled();
    await user.click(selectAll);
    expect(select).toHaveBeenLastCalledWith({ ...combined, condition: '' }, ids);
    await user.click(screen.getByRole('button', { name: 'Масова дія' }));
    await user.click(screen.getByRole('button', { name: 'Новий стан товару' }));
    await user.click(screen.getByRole('option', { name: 'Відновлений' }));
    await user.click(screen.getByRole('button', { name: 'Перевірити зміни' }));
    expect(prepare).toHaveBeenCalledWith([tablet.id], 'Відновлений');
  });

  it('previews styling before saving and previews a description-only update for selected products', async () => {
    const user = userEvent.setup();
    const usedPhone = { ...phone, condition: 'б/в', modifications: phone.modifications.map((offer) => ({ ...offer, condition: 'б/в' })) };
    const offers = usedPhone.modifications.map((offer) => ({ article: offer.sku, condition: offer.condition }));
    const settings: DescriptionBlockSettings = {
      ...descriptionSettings, enabled: true, text: 'Вживаний товар', backgroundColor: '#fff1cc', marginBottom: 12
    };
    vi.spyOn(api.horoshopProductFields, 'catalog').mockResolvedValue({ ...catalog, items: [usedPhone], total: 1 });
    const save = vi.spyOn(api.horoshopProductFields, 'saveDescriptionBlockSettings').mockResolvedValue(settings);
    const update = vi.spyOn(api.horoshopProductFields, 'previewDescriptionBlock').mockResolvedValue({
      ...preview, mode: 'description_block', condition: settings.usedCondition, descriptionBlockSettings: settings,
      items: preview.items.map((item) => ({ ...item, before: offers, target: offers }))
    });
    const apply = vi.spyOn(api.horoshopProductFields, 'apply');
    renderPage();
    await screen.findByText(usedPhone.title);

    await user.click(screen.getByRole('button', { name: 'Блок стану в описі' }));
    const dialog = await screen.findByRole('dialog', { name: 'Блок стану в описі' });
    await user.click(within(dialog).getByRole('checkbox', { name: 'Автоматично додавати блок для вживаних товарів' }));
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Текст блока' }), { target: { value: settings.text } });
    fireEvent.change(within(dialog).getByLabelText('Фон'), { target: { value: settings.backgroundColor } });
    fireEvent.change(within(dialog).getByRole('spinbutton', { name: 'Відступ під блоком' }), { target: { value: '12' } });
    const example = within(dialog).getByRole('region', { name: 'Попередній перегляд оформлення' });
    expect(within(example).getByText(settings.text)).toHaveStyle('background-color: #fff1cc; margin: 0 0 12px');
    expect(save).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Зберегти налаштування' }));
    await waitFor(() => expect(save.mock.calls[0]?.[0]).toEqual(settings));
    await user.click(screen.getByRole('checkbox', { name: 'Вибрати PHONE' }));
    await user.click(screen.getByRole('button', { name: 'Оновити блок в описі' }));
    const review = await screen.findByRole('region', { name: 'Перегляд майбутніх змін' });
    expect(await within(review).findByText('Додати або оновити')).toBeInTheDocument();
    expect(within(review).getByText(settings.text)).toBeInTheDocument();
    expect(within(review).queryByRole('columnheader', { name: 'Має стати' })).not.toBeInTheDocument();
    expect(update).toHaveBeenCalledWith([usedPhone.id]);
    expect(apply).not.toHaveBeenCalled();
  });
});
