import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import TradeInCalculatorsPage from './TradeInCalculatorsPage';
import type { TradeInCalculatorWidget } from '../lib/api-trade-in-calculator';

const mocks = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), copy: vi.fn(), intake: vi.fn(), intakePhotos: vi.fn() }));
vi.mock('../lib/api-trade-in-calculator', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/api-trade-in-calculator')>(),
  tradeInCalculatorWidgets: { list: mocks.list, create: mocks.create, update: mocks.update, intake: mocks.intake, intakePhotos: mocks.intakePhotos }
}));
vi.mock('../lib/banner-generator', () => ({ copyToClipboard: mocks.copy }));
vi.mock('../toast/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

describe('Trade-in calculator tool', () => {
  it('creates a draft, opens its own preview and copies the published embed code', async () => {
    const widget: TradeInCalculatorWidget = {
      id: '7494498c-0541-417c-a6bf-80ed98f89992', publicId: '2669bf42-3b07-4656-bb31-6f886839897f',
      name: 'Trade-in для вітрини', revision: 1, active: false, published: false
    };
    mocks.list.mockResolvedValue({ items: [], storeDomain: 'mobiletrend.com.ua' });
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
    const code = await screen.findByLabelText<HTMLTextAreaElement>('Код вставки');
    expect(code.value).toContain(`<div data-mt-trade-in-calculator="${widget.publicId}"></div>`);
    expect(code.value).toContain(`/api/public/trade-in-calculators/${widget.publicId}/embed.js`);
    fireEvent.click(screen.getByRole('button', { name: 'Скопіювати код' }));
    expect(mocks.copy).toHaveBeenCalledWith(code.value);
    fireEvent.click(screen.getByRole('button', { name: 'Зняти з публікації' }));
    await waitFor(() => expect(screen.queryByLabelText('Код вставки')).not.toBeInTheDocument());
  });

  it('saves an imported photo, a color and storage prices for the selected calculator', async () => {
    const widget = {
      id: '7494498c-0541-417c-a6bf-80ed98f89992', publicId: '2669bf42-3b07-4656-bb31-6f886839897f',
      name: 'Trade-in iPhone', revision: 1, active: false, published: false
    };
    const photo = { id: 'a543be42-f2e9-4e9d-8087-ffb43647f227', title: 'iPhone 16 Blue', sku: 'BLUE-16', imageUrl: 'https://example.test/blue.webp' };
    const model = { id: 'iphone-16', name: 'iPhone 16', photoOfferId: null, colorIds: [],
      rates: [{ id: 'iphone-16-128', storageGb: 128, pricesUah: { physical: 16000, esim: 15000, defects: 13000 } }] };
    const blue = { id: 'blue', name: 'Blue', hex: '#334477' };
    mocks.list.mockResolvedValue({ items: [widget], storeDomain: 'mobiletrend.com.ua' });
    mocks.intake.mockResolvedValue({ settings: { models: [model], colors: [blue] }, images: {} });
    mocks.intakePhotos.mockResolvedValue([photo]);
    mocks.update.mockReset().mockResolvedValue({ ...widget, revision: 2 });
    render(<QueryClientProvider client={new QueryClient()}><TradeInCalculatorsPage /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: widget.name }));
    fireEvent.click(await screen.findByRole('checkbox', { name: blue.name }));
    fireEvent.change(screen.getByLabelText('Пошук фото в каталозі'), { target: { value: photo.sku } });
    fireEvent.click(screen.getByRole('button', { name: 'Знайти фото' }));
    fireEvent.click(await screen.findByRole('button', { name: /iPhone 16 Blue/ }));
    fireEvent.change(screen.getByLabelText('ГБ'), { target: { value: '256' } });
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти налаштування приймання' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(widget.id, {
      revision: 1, intake: { colors: [blue], models: [{ ...model, photoOfferId: photo.id, colorIds: [blue.id],
        rates: [{ ...model.rates[0], storageGb: 256 }] }] }
    }));
  });
});
