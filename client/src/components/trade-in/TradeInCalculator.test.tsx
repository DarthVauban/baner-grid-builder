import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TradeInCalculator } from './TradeInCalculator';
import type { TradeInOffer, TradeInQuote } from '../../types/trade-in-calculator';

const api = vi.hoisted(() => ({ data: vi.fn(), accessories: vi.fn(), quote: vi.fn(), submit: vi.fn() }));
vi.mock('../../lib/api-trade-in-calculator', () => ({ tradeInCalculatorApi: () => api }));

const smartphone: TradeInOffer = {
  productId: 'phone-group', id: 'phone-variant', title: 'iPhone 16 · 128 ГБ',
  sku: 'APPLE-16-128', imageUrl: 'https://example.test/phone.webp', pageUrl: 'https://example.test/iphone',
  price: 2000000, oldPrice: null, used: false, storageGb: 128, availability: 'В наявності',
  inStock: true, color: null,
  externalProductId: '16', externalModificationId: '16:128'
};
const cover: TradeInOffer = {
  ...smartphone, productId: 'cover-group', id: 'cover-variant', title: 'Сумісний чохол',
  sku: 'CASE-16', price: 120000, storageGb: null, imageUrl: 'https://example.test/case.webp'
};
const quote: TradeInQuote = {
  mode: 'exchange', payout: 0,
  devices: [
    { model: 'iPhone 14 Pro', rateId: '14-128', storageGb: 128, condition: 'ideal', sim: 'physical', amount: 1800000 },
    { model: 'iPhone 13', rateId: '13-128', storageGb: 128, condition: 'defects', sim: 'esim', amount: 950000 }
  ],
  items: [{ offer: smartphone, quantity: 1, forProductId: null }, { offer: cover, quantity: 1, forProductId: 'phone-group' }],
  deviceTotal: 2750000, itemTotal: 2120000, due: 0, remaining: 630000, token: 'confirmed'
};

function renderCalculator() {
  return render(<QueryClientProvider client={new QueryClient()}>
    <TradeInCalculator widgetId="published-widget" preview={false} />
  </QueryClientProvider>);
}

function chooseOption(label: string, value: string) {
  fireEvent.click(screen.getByRole('button', { name: label }));
  fireEvent.click(screen.getByRole('option', { name: value }));
}

async function addDevice(model: string, condition: string, sim: string) {
  chooseOption('Модель', model);
  chooseOption('Пам’ять', '128 ГБ');
  fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
  fireEvent.click(screen.getByRole('radio', { name: condition }));
  fireEvent.click(screen.getByRole('radio', { name: sim }));
  fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
  expect(await screen.findByRole('heading', { name: 'Ваші iPhone оцінено' })).toBeVisible();
}

describe('Trade-in calculator', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.data.mockResolvedValue({
      devices: [
        { model: 'iPhone 14 Pro', id: '14-128', storageGb: 128, imageUrl: '', prices: { physical: 1800000, esim: 1650000, defects: 1550000 } },
        { model: 'iPhone 13', id: '13-128', storageGb: 128, imageUrl: '', prices: { physical: 1100000, esim: 1100000, defects: 950000 } }
      ],
      products: [{ id: 'phone-group', title: 'iPhone 16', brand: 'Apple', popularity: 1, createdAt: null, offers: [smartphone] }],
      stores: [{ id: 'store', city: 'Київ', address: 'вул. Прикладна, 5', name: 'Mobile Trend', hoursText: '10:00–19:00' }],
      storeUrl: 'https://example.test', catalogReady: true
    });
    api.accessories.mockResolvedValue([{ id: cover.productId, title: cover.title, offers: [cover] }]);
    api.quote.mockResolvedValue(quote);
    api.submit.mockResolvedValue({ id: 'application', number: '001045' });
  });

  it('adds two estimates, uses the balance for an accessory and displays the workspace application number', async () => {
    renderCalculator();
    expect(await screen.findByRole('heading', { name: 'Оцініть свій iPhone' })).toBeVisible();
    const summary = () => within(screen.getByRole('complementary', { name: 'Ваш обмін' }));
    const progress = () => within(screen.getByRole('list', { name: 'Кроки обміну' }));
    expect(progress().getByRole('button', { name: 'Покупка' })).toBeDisabled();
    expect(progress().getByRole('button', { name: 'Заявка' })).toBeDisabled();
    expect(summary().queryByRole('button', { name: 'Здати ще один телефон' })).not.toBeInTheDocument();
    await addDevice('iPhone 14 Pro', 'Ідеальний стан', 'Є фізична SIM (з eSIM або без)');
    fireEvent.click(summary().getByRole('button', { name: 'Здати ще один телефон' }));
    expect(screen.getByRole('button', { name: 'Модель' })).toHaveTextContent('Оберіть модель iPhone');
    await addDevice('iPhone 13', 'З дефектами', 'Лише eSIM');
    expect(summary().getByText(/27\s500/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    const card = screen.getByRole('article', { name: smartphone.title });
    expect(card.querySelector('img')).toHaveAttribute('src', smartphone.imageUrl);
    expect(within(card).queryByRole('button', { name: 'Модифікація' })).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Додати до обміну' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Додати аксесуар' }));
    expect(summary().getByText(/6\s300/)).toBeVisible();
    fireEvent.click(summary().getByRole('button', { name: 'Далі' }));
    fireEvent.click(summary().getByRole('button', { name: 'Здати ще один телефон' }));
    expect(summary().getByText(cover.title)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByRole('heading', { name: 'Перевірте ваш обмін' })).toBeVisible();
    fireEvent.click(summary().getByRole('button', { name: 'Далі' }));
    expect(await screen.findByRole('heading', { name: 'Оформіть заявку' })).toBeVisible();
    fireEvent.click(progress().getByRole('button', { name: 'Ваші iPhone' }));
    expect(screen.getByRole('button', { name: 'Модель' })).toHaveTextContent('iPhone 13');
    fireEvent.click(progress().getByRole('button', { name: 'Оцінка стану' }));
    expect(screen.getAllByRole('button', { name: 'Змінити' })).toHaveLength(2);
    fireEvent.click(progress().getByRole('button', { name: 'Покупка' }));
    expect(screen.getByRole('heading', { name: 'Перевірте ваш обмін' })).toBeVisible();
    expect(summary().getByText(cover.title)).toBeVisible();
    fireEvent.click(progress().getByRole('button', { name: 'Заявка' }));
    expect(await screen.findByRole('heading', { name: 'Оформіть заявку' })).toBeVisible();
    fireEvent.click(progress().getByRole('button', { name: 'Покупка' }));
    fireEvent.click(screen.getByRole('button', { name: `Збільшити кількість ${cover.title}` }));
    fireEvent.click(screen.getByRole('button', { name: `Зменшити кількість ${cover.title}` }));
    expect(progress().getByRole('button', { name: 'Заявка' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByRole('heading', { name: 'Перевірте ваш обмін' })).toBeVisible();
    fireEvent.click(summary().getByRole('button', { name: 'Далі' }));
    expect(await screen.findByRole('heading', { name: 'Оформіть заявку' })).toBeVisible();
    chooseOption('Місто', 'Київ');
    fireEvent.click(screen.getByRole('radio', { name: /вул. Прикладна/ }));
    fireEvent.change(screen.getByLabelText('Ім’я'), { target: { value: 'Олена' } });
    fireEvent.change(screen.getByLabelText('Номер телефону'), { target: { value: '0501112233' } });
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати заявку' }));
    expect(await screen.findByText('001045')).toBeVisible();
    await waitFor(() => expect(api.submit).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'exchange', quoteToken: 'confirmed', storeId: 'store',
      items: [
        { offerId: 'phone-variant', productId: 'phone-group', forProductId: null, quantity: 1 },
        { offerId: 'cover-variant', productId: 'cover-group', forProductId: 'phone-group', quantity: 1 }
      ]
    })));
  });

  it('can review a sale without purchases and keep the exchange cart when switching back', async () => {
    renderCalculator();
    await screen.findByRole('heading', { name: 'Оцініть свій iPhone' });
    await addDevice('iPhone 14 Pro', 'Ідеальний стан', 'Є фізична SIM (з eSIM або без)');
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    fireEvent.click(screen.getByRole('button', { name: 'Додати до обміну' }));
    await screen.findByRole('heading', { name: 'Додайте аксесуари' });
    const steps = within(screen.getByRole('list', { name: 'Кроки обміну' }));
    fireEvent.click(steps.getByRole('button', { name: 'Оцінка стану' }));
    fireEvent.click(screen.getByRole('radio', { name: /Продати як б\/в/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByRole('heading', { name: 'Перевірте заявку на викуп' })).toBeVisible();
    expect(screen.queryByText(smartphone.title)).not.toBeInTheDocument();
    expect(within(screen.getByRole('complementary', { name: 'Ваш викуп' })).getByText('Попередня сума викупу')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    fireEvent.click(screen.getByRole('radio', { name: /Обміняти на смартфон/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByRole('heading', { name: 'Перевірте ваш обмін' })).toBeVisible();
    expect(within(screen.getByRole('complementary', { name: 'Ваш обмін' })).getByText(smartphone.title)).toBeVisible();
  });

  it('recalculates sale selection and requires a new quote when the selected phones change', async () => {
    renderCalculator();
    await screen.findByRole('heading', { name: 'Оцініть свій iPhone' });
    await addDevice('iPhone 14 Pro', 'Ідеальний стан', 'Є фізична SIM (з eSIM або без)');
    fireEvent.click(screen.getByRole('button', { name: 'Додати iPhone' }));
    await addDevice('iPhone 13', 'З дефектами', 'Лише eSIM');
    fireEvent.click(screen.getByRole('radio', { name: /Продати як б\/в/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /iPhone 14 Pro/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /iPhone 13/ }));

    const summary = within(screen.getByRole('complementary', { name: 'Ваш викуп' }));
    expect(summary.getByText(/27\s500 ₴/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    const saleQuote: TradeInQuote = {
      ...quote, mode: 'sale', items: [], itemTotal: 0, remaining: 0, payout: quote.deviceTotal
    };
    api.quote.mockResolvedValueOnce(saleQuote).mockResolvedValueOnce({
      ...saleQuote, devices: [quote.devices[1]], deviceTotal: 950000, payout: 950000
    });
    fireEvent.click(summary.getByRole('button', { name: 'Далі' }));
    await screen.findByRole('heading', { name: 'Оформіть заявку' });

    const steps = within(screen.getByRole('list', { name: 'Кроки обміну' }));
    fireEvent.click(steps.getByRole('button', { name: 'Оцінка стану' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /iPhone 14 Pro/ }));
    expect(steps.getByRole('button', { name: 'Заявка' })).toBeDisabled();
    expect(summary.queryByText(/iPhone 14 Pro/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Прибрати iPhone 14 Pro' }));
    expect(screen.getByRole('checkbox', { name: /iPhone 13/ })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    fireEvent.click(summary.getByRole('button', { name: 'Далі' }));
    await screen.findByRole('heading', { name: 'Оформіть заявку' });
    expect(api.quote).toHaveBeenLastCalledWith({
      mode: 'sale', items: [], devices: [{ rateId: '13-128', condition: 'defects', sim: 'esim' }]
    });
  });
});
