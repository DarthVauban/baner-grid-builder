import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import TradeInCalculatorsPage from './TradeInCalculatorsPage';
import type { TradeInCalculatorWidget } from '../lib/api-trade-in-calculator';

const mocks = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), copy: vi.fn(), intake: vi.fn(), intakePhotos: vi.fn(), uploadIntakePhoto: vi.fn() }));
vi.mock('../lib/api-trade-in-calculator', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/api-trade-in-calculator')>(),
  tradeInCalculatorWidgets: { list: mocks.list, create: mocks.create, update: mocks.update, intake: mocks.intake,
    intakePhotos: mocks.intakePhotos, uploadIntakePhoto: mocks.uploadIntakePhoto }
}));
vi.mock('../lib/banner-generator', () => ({ copyToClipboard: mocks.copy }));
vi.mock('../toast/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

describe('Trade-in calculator tool', () => {
  it('creates a draft, opens its own preview and copies the published embed code', async () => {
    const widget: TradeInCalculatorWidget = {
      id: '7494498c-0541-417c-a6bf-80ed98f89992', publicId: '2669bf42-3b07-4656-bb31-6f886839897f',
      name: 'Trade-in для вітрини', revision: 1, active: false, published: false, accessoryCategoryIds: null, headerLinkUrl: null
    };
    mocks.list.mockResolvedValue({ items: [], storeDomain: 'mobiletrend.com.ua', accessoryCategories: [] });
    mocks.intake.mockResolvedValue({ settings: { models: [], colors: [] }, images: {} });
    mocks.create.mockResolvedValue(widget);
    mocks.update
      .mockResolvedValueOnce({ ...widget, active: true, published: true, revision: 2 })
      .mockResolvedValueOnce({ ...widget, revision: 3 });
    mocks.copy.mockResolvedValue(undefined);
    render(<QueryClientProvider client={new QueryClient()}><TradeInCalculatorsPage /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByLabelText('Назва калькулятора')).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Назва калькулятора'), { target: { value: widget.name } });
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByRole('link', { name: 'Прев’ю' })).toHaveAttribute('href', `/trade-in-calculator/preview/${widget.id}`);
    expect(screen.queryByLabelText('Код вставки')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Опублікувати' }));
    const code = await screen.findByLabelText('Код вставки');
    expect(code).toHaveClass('embed-code');
    expect(code.textContent).toContain(`<div data-mt-trade-in-calculator="${widget.publicId}"></div>`);
    expect(code.textContent).toContain(`/api/public/trade-in-calculators/${widget.publicId}/embed.js`);
    fireEvent.click(screen.getByRole('button', { name: 'Скопіювати код' }));
    expect(mocks.copy).toHaveBeenCalledWith(code.textContent);
    fireEvent.click(screen.getByRole('button', { name: 'Зняти з публікації' }));
    await waitFor(() => expect(screen.queryByLabelText('Код вставки')).not.toBeInTheDocument());
  });

  it('saves and clears the storefront header address and copies a stable global script', async () => {
    const widget: TradeInCalculatorWidget = {
      id: '7494498c-0541-417c-a6bf-80ed98f89992', publicId: '2669bf42-3b07-4656-bb31-6f886839897f',
      name: 'Trade-in для магазину', revision: 1, active: true, published: true, accessoryCategoryIds: null, headerLinkUrl: null
    };
    mocks.list.mockResolvedValue({ items: [widget], storeDomain: 'mobiletrend.com.ua', accessoryCategories: [] });
    mocks.intake.mockResolvedValue({ settings: { models: [], colors: [] }, images: {} });
    mocks.copy.mockClear().mockResolvedValue(undefined);
    mocks.update.mockReset()
      .mockResolvedValueOnce({ ...widget, headerLinkUrl: '/trade-in/', revision: 2 })
      .mockResolvedValueOnce({ ...widget, headerLinkUrl: 'https://mobiletrend.com.ua/exchange/', revision: 3 })
      .mockResolvedValueOnce({ ...widget, revision: 4 });
    render(<QueryClientProvider client={new QueryClient()}><TradeInCalculatorsPage /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: widget.name }));
    const address = screen.getByLabelText('Адреса сторінки калькулятора');
    const save = screen.getByRole('button', { name: 'Зберегти адресу' });
    expect(save).toBeDisabled();
    expect(screen.queryByLabelText('Код для шапки')).not.toBeInTheDocument();
    fireEvent.change(address, { target: { value: '/trade-in/' } });
    fireEvent.click(save);
    const code = await screen.findByLabelText('Код для шапки');
    const snippet = code.textContent;
    expect(mocks.update).toHaveBeenCalledWith(widget.id, { revision: 1, headerLinkUrl: '/trade-in/' });
    expect(snippet).toContain(`/api/public/trade-in-calculators/${widget.publicId}/header.js`);
    fireEvent.click(screen.getByRole('button', { name: 'Скопіювати код для шапки' }));
    expect(mocks.copy).toHaveBeenCalledWith(snippet);

    fireEvent.change(address, { target: { value: 'https://mobiletrend.com.ua/exchange/' } });
    fireEvent.click(save);
    await waitFor(() => expect(save).toBeDisabled());
    expect(code.textContent).toBe(snippet);
    fireEvent.change(address, { target: { value: '' } });
    fireEvent.click(save);
    expect(mocks.update).toHaveBeenLastCalledWith(widget.id, { revision: 3, headerLinkUrl: null });
    await waitFor(() => expect(screen.queryByLabelText('Код для шапки')).not.toBeInTheDocument());
  });

  it('edits model cards, creates model colors and finds photos while typing', async () => {
    const widget = {
      id: '7494498c-0541-417c-a6bf-80ed98f89992', publicId: '2669bf42-3b07-4656-bb31-6f886839897f',
      name: 'Trade-in iPhone', revision: 1, active: false, published: false, accessoryCategoryIds: null
    };
    const photo = { id: 'a543be42-f2e9-4e9d-8087-ffb43647f227', title: 'iPhone 16 Blue', sku: 'BLUE-16', imageUrl: 'https://example.test/blue.webp' };
    const model = { id: 'iphone-16', name: 'iPhone 16', photoOfferId: null, colorIds: ['blue'],
      rates: [{ id: 'iphone-16-128', storageGb: 128, pricesUah: { physical: 16000, esim: 15000, defects: 13000 } }] };
    const other = { ...model, id: 'iphone-15', name: 'iPhone 15', rates: [{ ...model.rates[0], id: 'iphone-15-128' }] };
    const blue = { id: 'blue', name: 'Blue', hex: '#334477' };
    mocks.list.mockResolvedValue({ items: [widget], storeDomain: 'mobiletrend.com.ua', accessoryCategories: [] });
    mocks.intake.mockResolvedValue({ settings: { models: [model, other], colors: [blue] }, images: {} });
    mocks.intakePhotos.mockResolvedValue([photo]);
    mocks.update.mockReset().mockResolvedValue({ ...widget, revision: 2 });
    render(<QueryClientProvider client={new QueryClient()}><TradeInCalculatorsPage /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: widget.name }));
    const modelButton = await screen.findByRole('button', { name: 'iPhone 16' });
    expect(modelButton).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(modelButton);
    fireEvent.change(screen.getByLabelText('Назва кольору'), { target: { value: 'Ocean Blue' } });
    fireEvent.click(screen.getByRole('button', { name: 'Додати колір' }));
    const colors = within(screen.getByRole('group', { name: 'Кольори' }));
    fireEvent.change(colors.getAllByLabelText('Назва кольору')[1], { target: { value: 'Natural' } });
    const hex = colors.getAllByLabelText('HEX')[1];
    const picker = colors.getAllByLabelText('Палітра')[1];
    expect(picker).toHaveAttribute('type', 'color');
    fireEvent.change(hex, { target: { value: '#E1D5C3' } });
    expect(picker).toHaveValue('#e1d5c3');
    fireEvent.change(picker, { target: { value: '#b9c3d7' } });
    expect(hex).toHaveValue('#b9c3d7');
    fireEvent.change(screen.getByLabelText('Пошук фото в каталозі'), { target: { value: photo.sku } });
    fireEvent.click(await screen.findByRole('button', { name: /iPhone 16 Blue/ }));
    expect(mocks.intakePhotos).toHaveBeenCalledWith(widget.id, photo.sku, expect.objectContaining({ aborted: false }));
    fireEvent.change(screen.getByLabelText('Обсяг, ГБ'), { target: { value: '256' } });
    fireEvent.click(screen.getByRole('button', { name: 'iPhone 15' }));
    expect(screen.getByLabelText('Назва кольору')).toHaveValue(blue.name);
    fireEvent.click(screen.getByRole('button', { name: 'iPhone 16' }));
    expect(screen.getByLabelText('Обсяг, ГБ')).toHaveValue(256);
    fireEvent.click(screen.getByRole('button', { name: 'Додати модель' }));
    expect(screen.getByRole('button', { name: 'Нова модель' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.change(screen.getByLabelText('Назва моделі'), { target: { value: 'iPhone 17' } });
    fireEvent.change(screen.getByLabelText('Обсяг, ГБ'), { target: { value: '512' } });
    fireEvent.change(screen.getByLabelText('З дефектами'), { target: { value: '12000' } });
    fireEvent.change(screen.getByLabelText('Ідеальний, фізична SIM'), { target: { value: '15500' } });
    fireEvent.change(screen.getByLabelText('Ідеальний, eSIM'), { target: { value: '14500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти налаштування приймання' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(widget.id, {
      revision: 1,
      intake: {
        showModelListPhotos: true,
        colors: [{ id: expect.any(String), name: 'Ocean Blue', hex: blue.hex }, { id: expect.any(String), name: 'Natural', hex: '#b9c3d7' }, blue],
        models: [
          { id: expect.any(String), name: 'iPhone 17', photoOfferId: null, colorIds: [],
            rates: [{ id: expect.any(String), storageGb: 512, pricesUah: { defects: 12000, physical: 15500, esim: 14500 } }] },
          { ...model, photoOfferId: photo.id, colorIds: [expect.not.stringMatching(/^blue$/), expect.any(String)],
            rates: [{ ...model.rates[0], storageGb: 256 }] }, other
        ]
      }
    }));
  }, 15_000);

  it('replaces a catalog photo with an uploaded file on save', async () => {
    const widget = {
      id: '7494498c-0541-417c-a6bf-80ed98f89992', publicId: '2669bf42-3b07-4656-bb31-6f886839897f',
      name: 'Trade-in iPhone', revision: 1, active: false, published: false, accessoryCategoryIds: null
    };
    const model = { id: 'iphone-16', name: 'iPhone 16', photoOfferId: 'catalog-photo', colorIds: [],
      rates: [{ id: 'iphone-16-128', storageGb: 128, pricesUah: { physical: 16000, esim: 15000, defects: 13000 } }] };
    const uploaded = { id: 'new-photo', imageUrl: '/media/catalog/library/model.webp' };
    mocks.list.mockResolvedValue({ items: [widget], storeDomain: 'mobiletrend.com.ua', accessoryCategories: [] });
    mocks.intake.mockResolvedValue({ settings: { models: [model], colors: [] }, images: { [model.id]: '/catalog/iphone.webp' } });
    mocks.uploadIntakePhoto.mockReset().mockRejectedValueOnce(new Error('Не вдалося прочитати фото.')).mockResolvedValueOnce(uploaded);
    mocks.update.mockReset().mockResolvedValue({ ...widget, revision: 2 });
    render(<QueryClientProvider client={new QueryClient()}><TradeInCalculatorsPage /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: widget.name }));
    fireEvent.click(await screen.findByRole('button', { name: model.name }));
    fireEvent.click(screen.getByRole('button', { name: 'Власне фото' }));
    const input = screen.getByLabelText('Завантажити фото моделі');
    const file = new File(['image'], 'iphone.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Не вдалося прочитати фото.');
    expect(screen.getByText('Фото закріплено з каталогу')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Зберегти налаштування приймання' })).toBeDisabled();

    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText('Власне фото завантажено')).toBeVisible();
    expect(mocks.uploadIntakePhoto).toHaveBeenLastCalledWith(widget.id, file);
    expect(screen.getByRole('group', { name: 'Фото моделі' }).querySelector('img')).toHaveAttribute('src', uploaded.imageUrl);
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти налаштування приймання' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(widget.id, {
      revision: 1, intake: { models: [{ ...model, photoOfferId: null, photoAssetId: uploaded.id }], colors: [], showModelListPhotos: true }
    }));
  });

  it('saves the model list display mode independently of model changes', async () => {
    const widget = {
      id: '7494498c-0541-417c-a6bf-80ed98f89992', publicId: '2669bf42-3b07-4656-bb31-6f886839897f',
      name: 'Trade-in iPhone', revision: 1, active: true, published: true, accessoryCategoryIds: null
    };
    const model = { id: 'iphone-16', name: 'iPhone 16', photoOfferId: 'catalog-photo', colorIds: [],
      rates: [{ id: 'iphone-16-128', storageGb: 128, pricesUah: { physical: 16000, esim: 15000, defects: 13000 } }] };
    const settings = { models: [model], colors: [] };
    const images = { [model.id]: '/catalog/iphone.webp' };
    mocks.list.mockResolvedValue({ items: [widget], storeDomain: 'mobiletrend.com.ua', accessoryCategories: [] });
    mocks.intake.mockResolvedValueOnce({ settings, images });
    const savedSettings = { ...settings, showModelListPhotos: false };
    mocks.intake.mockResolvedValue({ settings: savedSettings, images });
    mocks.update.mockReset().mockResolvedValue({ ...widget, revision: 2 });
    render(<QueryClientProvider client={new QueryClient()}><TradeInCalculatorsPage /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: widget.name }));

    const modes = within(await screen.findByRole('group', { name: 'Фото у випадаючому списку моделей' }));
    const save = screen.getByRole('button', { name: 'Зберегти налаштування приймання' });
    expect(modes.getByRole('radio', { name: 'З фото' })).toBeChecked();
    expect(save).toBeDisabled();
    fireEvent.click(modes.getByRole('radio', { name: 'Без фото' }));
    expect(save).toBeEnabled();
    fireEvent.click(save);

    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(widget.id, { revision: 1, intake: savedSettings }));
    await waitFor(() => expect(save).toBeDisabled());
    expect(modes.getByRole('radio', { name: 'Без фото' })).toBeChecked();
  });

  it('selects accessory categories from the catalog and saves them for the current calculator', async () => {
    const widget = {
      id: '7494498c-0541-417c-a6bf-80ed98f89992', publicId: '2669bf42-3b07-4656-bb31-6f886839897f',
      name: 'Trade-in для магазину', revision: 1, active: false, published: false, accessoryCategoryIds: null
    };
    const categories = [
      { id: 'cases', title: 'Аксесуари / Чохли', productCount: 5 },
      { id: 'chargers', title: 'Зарядні пристрої', productCount: 1 },
      { id: 'old', title: 'Старий каталог', productCount: 0 }
    ];
    mocks.list.mockResolvedValue({ items: [widget], storeDomain: 'mobiletrend.com.ua', accessoryCategories: categories });
    mocks.intake.mockResolvedValue({ settings: { models: [], colors: [] }, images: {} });
    mocks.update.mockReset().mockResolvedValue({ ...widget, revision: 2, accessoryCategoryIds: ['cases', 'chargers'] });
    render(<QueryClientProvider client={new QueryClient()}><TradeInCalculatorsPage /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: widget.name }));
    expect(screen.getByRole('radio', { name: 'Супутні товари смартфона з Хорошопа' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Товари з вибраних категорій' }));
    expect(screen.getByText('Каталог mobiletrend.com.ua. Кількість доступних товарів враховує підкатегорії.')).toBeVisible();
    expect(screen.queryByRole('checkbox', { name: /Старий каталог/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Аксесуари / Чохли Доступно 5' }));
    const search = screen.getByRole('searchbox', { name: 'Пошук категорії' });
    fireEvent.change(search, { target: { value: 'зарядні' } });
    expect(screen.queryByRole('checkbox', { name: /Аксесуари \/ Чохли/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Зарядні пристрої Доступно 1' }));
    expect(screen.getByText('Вибрано категорій · 2')).toBeVisible();
    const save = screen.getByRole('button', { name: 'Зберегти налаштування аксесуарів' });
    fireEvent.click(save);
    await waitFor(() => expect(save).toBeDisabled());
    expect(mocks.update).toHaveBeenCalledWith(widget.id, { revision: 1, accessoryCategoryIds: ['cases', 'chargers'] });
    fireEvent.change(search, { target: { value: '' } });
    expect(screen.getByRole('checkbox', { name: /Аксесуари \/ Чохли/ })).toBeChecked();
  });
});
