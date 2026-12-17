import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TradeInCalculator } from './TradeInCalculator';
import { TradeInProductImage } from './TradeInCalculatorShop';
import type { TradeInOffer, TradeInQuote } from '../../types/trade-in-calculator';

const api = vi.hoisted(() => ({ intake: vi.fn(), catalog: vi.fn(), stores: vi.fn(), accessories: vi.fn(), quote: vi.fn(), submit: vi.fn() }));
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
    { model: 'iPhone 14 Pro', rateId: '14-128', storageGb: 128, condition: 'ideal', sim: 'physical', amount: 1800000, action: 'exchange' },
    { model: 'iPhone 13', rateId: '13-128', storageGb: 128, condition: 'defects', sim: 'esim', amount: 950000, action: 'exchange' }
  ],
  items: [{ offer: smartphone, quantity: 1, forProductId: null }, { offer: cover, quantity: 1, forProductId: 'phone-group' }],
  deviceTotal: 2750000, exchangeTotal: 2750000, itemTotal: 2120000, due: 0, remaining: 630000, token: 'confirmed'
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

function actionFor(model: string, action: string) {
  const group = screen.getByRole('group', { name: new RegExp(`Дія для ${model} ·`) });
  return within(group).getByRole('radio', { name: action });
}

describe('Trade-in calculator', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.intake.mockResolvedValue({
      devices: [
        { model: 'iPhone 14 Pro', id: '14-128', storageGb: 128, imageUrl: '', prices: { physical: 1800000, esim: 1650000, defects: 1550000 } },
        { model: 'iPhone 13', id: '13-128', storageGb: 128, imageUrl: '', prices: { physical: 1100000, esim: 1100000, defects: 950000 } }
      ], storeUrl: 'https://example.test'
    });
    api.catalog.mockResolvedValue({
      products: [{ id: 'phone-group', title: 'iPhone 16', brand: 'Apple', popularity: 1, createdAt: null, offers: [smartphone] }],
      catalogReady: true
    });
    api.stores.mockResolvedValue([{ id: 'store', city: 'Київ', address: 'вул. Прикладна, 5', name: 'Mobile Trend', hoursText: '10:00–19:00' }]);
    api.accessories.mockResolvedValue([{ id: cover.productId, title: cover.title, offers: [cover] }]);
    api.quote.mockResolvedValue(quote);
    api.submit.mockResolvedValue({ id: 'application', number: '001045' });
  });

  it('uses small Horoshop photos and retries the catalog original once', () => {
    const imageUrl = 'https://shop.example.test/content/images/13/13051354450120_+d809880b37.jpg';
    render(<>
      <TradeInProductImage imageUrl={imageUrl} alt="Фото товару" thumbnailSize={320} priority />
      <TradeInProductImage imageUrl="https://shop.example.test/content/images/13/65x78l80nn0/13051354450120.webp"
        alt="Палітра" thumbnailSize={96} />
    </>);
    const hero = screen.getByRole('img', { name: 'Фото товару' });
    const thumbnail = screen.getByRole('img', { name: 'Палітра' });
    expect(hero).toHaveAttribute('src', 'https://shop.example.test/content/images/13/320x320l80nn0/13051354450120.webp');
    expect(thumbnail).toHaveAttribute('src', 'https://shop.example.test/content/images/13/96x96l80nn0/13051354450120.webp');
    expect(hero).toHaveAttribute('fetchpriority', 'high');
    expect(thumbnail).toHaveAttribute('loading', 'lazy');
    fireEvent.error(hero);
    expect(hero).toHaveAttribute('src', imageUrl);
    fireEvent.error(hero);
    expect(screen.getByRole('img', { name: 'Фото товару' })).toHaveClass('tic-image-placeholder');
  });

  it('preloads the catalog during condition assessment and retries independently if it fails', async () => {
    api.catalog.mockRejectedValueOnce(new Error('Catalog unavailable'));
    renderCalculator();
    await screen.findByRole('button', { name: 'Модель' });
    expect(api.catalog).not.toHaveBeenCalled();
    expect(api.stores).not.toHaveBeenCalled();
    chooseOption('Модель', 'iPhone 14 Pro');
    chooseOption('Пам’ять', '128 ГБ');
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    await waitFor(() => expect(api.catalog).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('radio', { name: 'Ідеальний стан' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Є фізична SIM (з eSIM або без)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    fireEvent.click(actionFor('iPhone 14 Pro', 'Обміняти'));
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Каталог смартфонів тимчасово недоступний.');
    expect(api.stores).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByRole('article', { name: smartphone.title })).toBeVisible();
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
    fireEvent.click(actionFor('iPhone 14 Pro', 'Обміняти'));
    fireEvent.click(summary().getByRole('button', { name: 'Здати ще один телефон' }));
    expect(screen.getByRole('button', { name: 'Модель' })).toHaveTextContent('Оберіть модель iPhone');
    await addDevice('iPhone 13', 'З дефектами', 'Лише eSIM');
    fireEvent.click(actionFor('iPhone 13', 'Обміняти'));
    expect(summary().getByText(/27\s500/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    const card = await screen.findByRole('article', { name: smartphone.title });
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
    await screen.findByRole('button', { name: 'Місто' });
    chooseOption('Місто', 'Київ');
    fireEvent.click(screen.getByRole('radio', { name: /вул. Прикладна/ }));
    fireEvent.change(screen.getByLabelText('Ім’я'), { target: { value: 'Олена' } });
    fireEvent.change(screen.getByLabelText('Номер телефону'), { target: { value: '0501112233' } });
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати заявку' }));
    expect(await screen.findByText('001045')).toBeVisible();
    await waitFor(() => expect(api.submit).toHaveBeenCalledWith(expect.objectContaining({
      quoteToken: 'confirmed', storeId: 'store',
      devices: [
        { rateId: '14-128', condition: 'ideal', sim: 'physical', action: 'exchange' },
        { rateId: '13-128', condition: 'defects', sim: 'esim', action: 'exchange' }
      ],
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
    fireEvent.click(actionFor('iPhone 14 Pro', 'Обміняти'));
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Додати до обміну' }));
    await screen.findByRole('heading', { name: 'Додайте аксесуари' });
    const steps = within(screen.getByRole('list', { name: 'Кроки обміну' }));
    fireEvent.click(steps.getByRole('button', { name: 'Оцінка стану' }));
    fireEvent.click(actionFor('iPhone 14 Pro', 'Продати як б/в'));
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByRole('heading', { name: 'Перевірте заявку на викуп' })).toBeVisible();
    expect(screen.queryByText(smartphone.title)).not.toBeInTheDocument();
    expect(within(screen.getByRole('complementary', { name: 'Ваш викуп' })).getByText('Попередня сума викупу')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    fireEvent.click(actionFor('iPhone 14 Pro', 'Обміняти'));
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByRole('heading', { name: 'Додайте ще смартфон' })).toBeVisible();
    expect(within(screen.getByRole('complementary', { name: 'Ваш обмін' })).getByText(smartphone.title)).toBeVisible();
  });

  it('keeps the first exchange when a second phone is added for buyback and invalidates a quote after changes', async () => {
    renderCalculator();
    await screen.findByRole('heading', { name: 'Оцініть свій iPhone' });
    await addDevice('iPhone 14 Pro', 'Ідеальний стан', 'Є фізична SIM (з eSIM або без)');
    fireEvent.click(actionFor('iPhone 14 Pro', 'Обміняти'));
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    fireEvent.click(screen.getByRole('button', { name: 'Здати ще один телефон' }));
    await addDevice('iPhone 13', 'З дефектами', 'Лише eSIM');
    expect(actionFor('iPhone 14 Pro', 'Обміняти')).toBeChecked();
    expect(actionFor('iPhone 13', 'Продати як б/в')).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Далі' })).toBeDisabled();
    fireEvent.click(actionFor('iPhone 13', 'Продати як б/в'));
    expect(actionFor('iPhone 14 Pro', 'Обміняти')).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText(/Доступно для зарахування 18\s000 ₴/)).toBeVisible();
    fireEvent.click(await screen.findByRole('button', { name: 'Додати до обміну' }));
    const summary = within(screen.getByRole('complementary', { name: 'Ваш обмін і викуп' }));
    fireEvent.click(summary.getByRole('button', { name: 'Далі' }));
    expect(within(screen.getByRole('region', { name: 'В обмін' })).getByText(/iPhone 14 Pro/)).toBeVisible();
    expect(within(screen.getByRole('region', { name: 'На викуп' })).getByText(/iPhone 13/)).toBeVisible();
    api.quote.mockResolvedValueOnce({
      ...quote, mode: 'mixed', devices: [quote.devices[0], { ...quote.devices[1], action: 'sale' }],
      exchangeTotal: 1800000, payout: 950000, itemTotal: 2000000, due: 200000, remaining: 0, items: [quote.items[0]]
    });
    fireEvent.click(summary.getByRole('button', { name: 'Далі' }));
    await screen.findByRole('heading', { name: 'Оформіть заявку' });
    expect(api.quote).toHaveBeenLastCalledWith(expect.objectContaining({
      devices: [
        { rateId: '14-128', condition: 'ideal', sim: 'physical', action: 'exchange' },
        { rateId: '13-128', condition: 'defects', sim: 'esim', action: 'sale' }
      ]
    }));
    expect(summary.getByText(/2\s000 ₴/)).toBeVisible();

    const steps = within(screen.getByRole('list', { name: 'Кроки обміну' }));
    fireEvent.click(steps.getByRole('button', { name: 'Оцінка стану' }));
    fireEvent.click(actionFor('iPhone 14 Pro', 'Продати як б/в'));
    expect(steps.getByRole('button', { name: 'Заявка' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Прибрати iPhone 14 Pro' }));
    expect(actionFor('iPhone 13', 'Продати як б/в')).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    api.quote.mockResolvedValueOnce({
      ...quote, mode: 'sale', devices: [{ ...quote.devices[1], action: 'sale' }], deviceTotal: 950000,
      exchangeTotal: 0, payout: 950000, itemTotal: 0, due: 0, remaining: 0, items: []
    });
    fireEvent.click(within(screen.getByRole('complementary', { name: 'Ваш викуп' })).getByRole('button', { name: 'Далі' }));
    await screen.findByRole('heading', { name: 'Оформіть заявку' });
    expect(api.quote).toHaveBeenLastCalledWith({
      items: [], devices: [{ rateId: '13-128', condition: 'defects', sim: 'esim', action: 'sale' }]
    });
  });
});
