import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError } from '../../lib/api-client';
import { tradeInCalculatorApi } from '../../lib/api-trade-in-calculator';
import { newestIPhoneFirst } from '../../lib/trade-in-model-order';
import type {
  TradeInCalculatorIntake, TradeInCartLine, TradeInConditionChoice, TradeInContact, TradeInDeviceAction,
  TradeInDeviceSelection, TradeInEstimatedDevice, TradeInOffer, TradeInQuote, TradeInSelection, TradeInSim, TradeInStore
} from '../../types/trade-in-calculator';
import { Icon } from '../Icon';
import { StyledSelect } from '../StyledSelect';
import {
  defaultShopFilters, TradeInCatalog, TradeInProductImage, TradeInProductPages, tradeInMoney, tradeInStorage
} from './TradeInCalculatorShop';

type Step = 'device' | 'condition' | 'estimate' | 'catalog' | 'accessories' | 'review' | 'checkout' | 'success';
const stageFor: Record<Step, number> = {
  device: 0, condition: 1, estimate: 1, catalog: 2, accessories: 2, review: 2, checkout: 3, success: 3
};
const blankDevice: { rateId: string; colorId?: string; condition: TradeInConditionChoice | ''; sim: TradeInSim | '' } = {
  rateId: '', colorId: undefined, condition: '', sim: ''
};
interface CalculatorHistoryEntry {
  step: Step;
  accessoryPhoneId: string;
  savedDevice?: { draft: TradeInDeviceSelection; editing: number | null; model: string };
}
const blankContact: TradeInContact = { name: '', phone: '', comment: '', storeId: '' };
const payoutLabel = 'Попередня сума викупу';

function phoneHasValidFormat(value: string) {
  return /^(?:\+?38)?0\d{9}$/.test(value.replace(/[\s().-]/g, ''));
}

interface SummaryDraft {
  title: string;
  condition: string;
  amount: number;
  maximum: boolean;
}

function deviceTitle(device: TradeInEstimatedDevice) {
  return [device.model, tradeInStorage(device.storageGb), device.color].filter(Boolean).join(' · ');
}

function SummaryPhones({ title, devices, children }: { title: string; devices: TradeInEstimatedDevice[]; children?: ReactNode }) {
  return <div className="tic-summary__group tic-summary__trade-in">
    <h3>{title}</h3>
    {devices.length > 0 && <ul>{devices.map((device, index) => <li key={index}>
      <span>{deviceTitle(device)}</span>
      <span className="tic-summary__price">{tradeInMoney(device.amount)}</span>
    </li>)}</ul>}
    {children}
  </div>;
}

function CartSummary({ exchangeDevices, saleDevices, pendingDevices, cart, exchangeTotal, payout, itemTotal,
  draftPhone, addPhone, addingDisabled, nextAction }: {
  exchangeDevices: TradeInEstimatedDevice[];
  saleDevices: TradeInEstimatedDevice[];
  pendingDevices: TradeInEstimatedDevice[];
  cart: TradeInCartLine[];
  exchangeTotal: number;
  payout: number;
  itemTotal: number;
  draftPhone: SummaryDraft | null;
  addPhone?: () => void;
  addingDisabled: boolean;
  nextAction?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const hasExchange = exchangeDevices.length > 0;
  const hasSale = saleDevices.length > 0;
  const saleOnly = hasSale && !hasExchange;
  const title = hasSale ? (hasExchange ? 'Ваш обмін і викуп' : 'Ваш викуп') : 'Ваш обмін';
  const previewAmount = draftPhone?.amount ?? (pendingDevices.length === 1 ? pendingDevices[0].amount : undefined);
  const exchangeLabel = cart.length ? (itemTotal >= exchangeTotal ? 'Доплата в магазині' : 'Залишок оцінки')
    : hasExchange ? 'Оцінка для обміну' : 'Попередня оцінка';
  const exchangeAmount = hasExchange ? tradeInMoney(cart.length ? Math.abs(itemTotal - exchangeTotal) : exchangeTotal)
    : previewAmount !== undefined ? `${draftPhone?.maximum ? 'до ' : ''}${tradeInMoney(previewAmount)}` : '—';

  return <aside className="tic-summary" aria-label={title} data-expanded={expanded}>
    <div className="tic-summary__head">
      <h2><span className="tic-summary__icon"><Icon name="tradeIn" size={20} /></span>{title}</h2>
      <button className="tic-summary__toggle" type="button" aria-expanded={expanded} aria-controls={detailsId}
        onClick={() => setExpanded(!expanded)}>
        <span>Деталі</span><Icon name="chevronRight" size={18} />
      </button>
    </div>
    <div className="tic-summary__body" id={detailsId}>
      {hasExchange && <SummaryPhones title="В обмін" devices={exchangeDevices} />}
      {hasSale && <SummaryPhones title="На викуп" devices={saleDevices} />}
      {(pendingDevices.length > 0 || draftPhone || (!hasExchange && !hasSale)) && <SummaryPhones
        title={pendingDevices.length > 0 ? 'Дію ще не обрано' : 'Попередній вибір'} devices={pendingDevices}>
        {draftPhone && <div className="tic-summary__draft">
          <small>Поточний вибір</small><span>{draftPhone.title}</span>
          {draftPhone.condition && <small>{draftPhone.condition}</small>}
        </div>}
        {!pendingDevices.length && !draftPhone && <p>Оберіть iPhone для оцінки.</p>}
      </SummaryPhones>}
      {!saleOnly && <div className="tic-summary__group tic-summary__cart">
        <h3>Обираєте</h3>
        {cart.length ? <ul className="tic-summary__items" aria-label="Обрані товари" tabIndex={0}>{cart.map(({ offer, quantity, forProductId }) => <li key={`${forProductId}:${offer.id}`}>
          <span>{offer.title}{quantity > 1 && ` × ${quantity}`}</span>
          <span className="tic-summary__price">{tradeInMoney(offer.price * quantity)}</span>
        </li>)}</ul> : <p>Товари ще не обрано.</p>}
      </div>}
      {cart.length > 0 && <dl className="tic-summary__totals">
        <div><dt>Оцінка для обміну</dt><dd>{tradeInMoney(exchangeTotal)}</dd></div>
        <div><dt>Вартість товарів</dt><dd>{tradeInMoney(itemTotal)}</dd></div>
      </dl>}
    </div>
    <div className="tic-summary__amounts" aria-live="polite">
      {!saleOnly && <p className="tic-summary__amount"><span>{exchangeLabel}</span><strong>{exchangeAmount}</strong></p>}
      {hasSale && <p className="tic-summary__amount"><span>{payoutLabel}</span><strong>{tradeInMoney(payout)}</strong></p>}
    </div>
    <p className="tic-summary__note">Остаточну оцінку підтвердимо після огляду в магазині.</p>
    {(addPhone || nextAction) && <div className="tic-summary__footer">
      {addPhone && <button className="tic-summary__add-phone" type="button" onClick={addPhone} disabled={addingDisabled}>
        <span className="tic-summary__icon"><Icon name="add" size={16} /></span>Здати ще один телефон
      </button>}
      {nextAction}
    </div>}
  </aside>;
}

function Checkout({ stores, contact, change, busy, error, submit }: {
  stores: TradeInStore[];
  contact: TradeInContact;
  change: (contact: TradeInContact) => void;
  busy: boolean;
  error: string;
  submit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const [city, setCity] = useState(stores.find((store) => store.id === contact.storeId)?.city || '');
  const cities = [...new Set(stores.map((store) => store.city).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'uk'));
  const patch = (values: Partial<TradeInContact>) => change({ ...contact, ...values });
  return <form id="tic-application" onSubmit={submit} className="tic-checkout">
    <section className="tic-panel">
      <h2>Магазин</h2>
      <div className="tic-field"><span>Місто</span>
        <StyledSelect ariaLabel="Місто" value={city} placeholder="Оберіть місто" searchable searchPlaceholder="Пошук міста"
          options={cities.map((name) => ({ value: name, label: name }))}
          onChange={(name) => { setCity(name); patch({ storeId: '' }); }} />
      </div>
      {cities.length === 0 && <p role="status">Наразі немає доступних відділень.</p>}
      {city && <fieldset className="tic-options"><legend>Відділення</legend>
        {stores.filter((store) => store.city === city).map((store) =>
          <label className="tic-option" key={store.id}>
            <input type="radio" name="tic-store" required value={store.id} checked={contact.storeId === store.id}
              onChange={() => patch({ storeId: store.id })} />
            <span><strong>{store.address || store.name}</strong>{store.hoursText && <small>{store.hoursText}</small>}</span>
          </label>)}
      </fieldset>}
    </section>
    <section className="tic-panel">
      <h2>Контактні дані</h2>
      <label className="tic-field"><span>Ім’я</span>
        <input autoComplete="given-name" name="name" required minLength={2} maxLength={100} value={contact.name}
          onChange={(event) => patch({ name: event.target.value })} />
      </label>
      <label className="tic-field"><span>Номер телефону</span>
        <input type="tel" autoComplete="tel" name="phone" required maxLength={30} value={contact.phone}
          placeholder="+380 XX XXX XX XX" onChange={(event) => patch({ phone: event.target.value })} />
      </label>
      <label className="tic-field"><span>Коментар (необов’язково)</span>
        <textarea name="comment" value={contact.comment} maxLength={500} rows={3}
          onChange={(event) => patch({ comment: event.target.value })} />
      </label>
      <div hidden><label>Вебсайт<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <p className="tic-muted">Залиште номер, щоб менеджер міг узгодити з вами візит.</p>
      {error && <p className="tic-error" role="alert">{error}</p>}
      {busy && <p role="status">Надсилаємо заявку…</p>}
    </section>
  </form>;
}

interface CalculatorProps {
  widgetId: string;
  preview: boolean;
  embedded?: boolean;
  onStepChange?: () => void;
}

export function TradeInCalculator({ widgetId, preview, embedded = false, onStepChange }: CalculatorProps) {
  const api = tradeInCalculatorApi(widgetId, preview);
  const data = useQuery({
    queryKey: ['trade-in-calculator-intake', widgetId, preview], queryFn: ({ signal }) => api.intake(signal), retry: false, staleTime: 60_000
  });
  if (!data.data) return <main className="tic tic--loading">
    <h1>{data.error ? 'Калькулятор тимчасово недоступний' : 'Завантажуємо Trade-in'}</h1>
    {data.error && <button className="tic-button" type="button" onClick={() => void data.refetch()}>Спробувати ще раз</button>}
  </main>;
  return <CalculatorFlow data={data.data} widgetId={widgetId} preview={preview} embedded={embedded} onStepChange={onStepChange} />;
}

function StepDataStatus({ failed, loading, failure, retry }: { failed: boolean; loading: string; failure: string; retry: () => void }) {
  if (!failed) return <p role="status">{loading}</p>;
  return <div className="tic-panel">
    <p role="alert">{failure}</p>
    <button className="tic-button" type="button" onClick={retry}>Спробувати ще раз</button>
  </div>;
}

function CalculatorFlow({ data, widgetId, preview, embedded, onStepChange }: CalculatorProps & { data: TradeInCalculatorIntake }) {
  const api = tradeInCalculatorApi(widgetId, preview);
  const [step, setStep] = useState<Step>('device');
  const [reachedStage, setReachedStage] = useState(0);
  const [history, setHistory] = useState<CalculatorHistoryEntry[]>([]);
  const [devices, setDevices] = useState<TradeInDeviceSelection[]>([]);
  const [model, setModel] = useState('');
  const [draft, setDraft] = useState(blankDevice);
  const [editing, setEditing] = useState<number | null>(null);
  const [cart, setCart] = useState<TradeInCartLine[]>([]);
  const [filters, setFilters] = useState(defaultShopFilters);
  const [accessoryPhoneId, setAccessoryPhoneId] = useState('');
  const [quote, setQuote] = useState<TradeInQuote | null>(null);
  const [contact, setContact] = useState(blankContact);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [number, setNumber] = useState('');
  const [copied, setCopied] = useState(false);
  const idempotency = useRef('');
  const heading = useRef<HTMLHeadingElement>(null);
  const priorStep = useRef<Step>('device');
  const hasExchange = devices.some(({ action }) => action === 'exchange');

  const catalog = useQuery({
    queryKey: ['trade-in-calculator-catalog', widgetId, preview], queryFn: ({ signal }) => api.catalog(signal),
    enabled: reachedStage >= stageFor.condition, retry: false, staleTime: 60_000
  });
  const stores = useQuery({
    queryKey: ['trade-in-calculator-stores', widgetId, preview], queryFn: ({ signal }) => api.stores(signal),
    enabled: step === 'review' || step === 'checkout' || step === 'success', retry: false, staleTime: 60_000
  });

  const accessories = useQuery({
    queryKey: ['trade-in-accessories', widgetId, preview, accessoryPhoneId],
    queryFn: ({ signal }) => api.accessories(accessoryPhoneId, signal),
    enabled: step === 'accessories' && Boolean(accessoryPhoneId), retry: false
  });
  useEffect(() => {
    if (priorStep.current === step) return;
    priorStep.current = step;
    heading.current?.focus({ preventScroll: true });
    if (embedded) onStepChange?.();
    else heading.current?.scrollIntoView?.({ block: 'start' });
  }, [embedded, onStepChange, step]);
  const models = data.models ?? [...new Map(data.devices.map((rate) => [rate.model, {
    id: rate.model, name: rate.model, imageUrl: rate.imageUrl, colors: []
  }])).values()];
  const currentModel = models.find((item) => item.id === model);
  const rates = data.devices.filter((rate) => (rate.modelId ?? rate.model) === model);
  const selectedRate = rates.find((rate) => rate.id === draft.rateId);
  const selectedPhonePhoto = currentModel?.imageUrl || selectedRate?.imageUrl;
  const selectedColor = currentModel?.colors.find(({ id }) => id === draft.colorId);
  const deviceReady = Boolean(selectedRate && (!currentModel?.colors.length || selectedColor));
  const estimates = devices.flatMap((device, index) => {
    const rate = data.devices.find((item) => item.id === device.rateId);
    if (!rate) return [];
    const color = models.find(({ id }) => id === (rate.modelId ?? rate.model))?.colors.find(({ id }) => id === device.colorId)?.name;
    return [{
      index,
      device: { ...device, model: rate.model, storageGb: rate.storageGb, color,
        amount: device.condition === 'defects' ? rate.prices.defects : rate.prices[device.sim] }
    }];
  });
  const shownDevices = quote?.devices ?? estimates.map(({ device }) => device);
  const exchangeDevices = shownDevices.filter(({ action }) => action === 'exchange');
  const saleDevices = shownDevices.filter(({ action }) => action === 'sale');
  const hasSale = devices.some(({ action }) => action === 'sale');
  const exchangeTotal = quote?.exchangeTotal ?? exchangeDevices.reduce((sum, device) => sum + device.amount, 0);
  const payout = quote?.payout ?? saleDevices.reduce((sum, device) => sum + device.amount, 0);
  const shownCart = hasExchange ? quote?.items ?? cart : [];
  const itemTotal = shownCart.reduce((sum, { offer, quantity }) => sum + offer.price * quantity, 0);
  const credit = Math.max(0, exchangeTotal - itemTotal);
  const due = Math.max(0, itemTotal - exchangeTotal);
  const anyPhone = shownCart.some((item) => !item.forProductId);
  const draftPhone: SummaryDraft | null = (step === 'device' || step === 'condition') && selectedRate && deviceReady ? {
    title: [selectedRate.model, tradeInStorage(selectedRate.storageGb), selectedColor?.name].filter(Boolean).join(' · '),
    condition: draft.condition ? (draft.condition === 'ideal' ? 'Ідеальний стан' : 'З дефектами') : '',
    amount: draft.condition && draft.sim ? selectedRate.prices[draft.condition === 'defects' ? 'defects' : draft.sim]
      : Math.max(...Object.values(selectedRate.prices)),
    maximum: !draft.condition || !draft.sim
  } : null;
  const pendingDevices = estimates.filter(({ device, index }) => !device.action && (!draftPhone || index !== editing))
    .map(({ device }) => device);
  const selection: TradeInSelection = {
    devices: devices.filter(({ action }) => action),
    items: shownCart.map(({ offer, quantity, forProductId }) => ({ productId: offer.productId, offerId: offer.id, quantity, forProductId }))
  };
  const devicesReady = devices.length > 0 && selection.devices.length === devices.length;
  const chosenStore = stores.data?.find((store) => store.id === contact.storeId);
  const stage = stageFor[step];
  const stages = ['Ваші iPhone', 'Оцінка стану', hasSale && !hasExchange ? 'Викуп' : 'Покупка', 'Заявка'];
  const availableStages = [true, devices.length > 0 || deviceReady, devicesReady, Boolean(quote) && (!hasExchange || anyPhone) && devicesReady];

  function setDeviceAction(index: number, action: TradeInDeviceAction) {
    setDevices((previous) => previous.map((entry, i) => i === index ? { ...entry, action } : entry));
    setQuote(null);
    setError('');
    idempotency.current = '';
  }

  function go(next: Step, nextAccessoryPhoneId = accessoryPhoneId, savedDevice?: CalculatorHistoryEntry['savedDevice']) {
    setError('');
    if (next !== step) setHistory((previous) => [...previous, { step, accessoryPhoneId, savedDevice }]);
    setAccessoryPhoneId(nextAccessoryPhoneId);
    setReachedStage((previous) => Math.max(previous, stageFor[next]));
    setStep(next);
  }

  function goToStage(index: number) {
    if (index === stage || busy || index > reachedStage || !availableStages[index]) return;
    switch (index) {
      case 0:
        if (!model && devices.length) editDevice(devices.length - 1);
        else go('device');
        break;
      case 1: go(devices.length ? 'estimate' : 'condition'); break;
      case 2: {
        if (!hasExchange) {
          go('review');
          break;
        }
        const lastPurchase = [...history].reverse().find((entry) => stageFor[entry.step] === 2);
        if (lastPurchase?.step === 'accessories' && cart.some(({ offer, forProductId }) =>
          !forProductId && offer.productId === lastPurchase.accessoryPhoneId)) {
          go('accessories', lastPurchase.accessoryPhoneId);
        } else {
          go(lastPurchase?.step === 'catalog' || !anyPhone ? 'catalog' : 'review');
        }
        break;
      }
      case 3: go('checkout'); break;
    }
  }

  function goBack() {
    let previousIndex = history.length - 1;
    while (previousIndex >= 0) {
      const previousStep = history[previousIndex].step;
      const previousStage = stageFor[previousStep];
      if (previousStage < 2 || (availableStages[previousStage] && (hasExchange || (previousStep !== 'catalog' && previousStep !== 'accessories')))) break;
      previousIndex -= 1;
    }
    const previous = history[previousIndex];
    if (!previous || busy) return;
    setHistory(history.slice(0, previousIndex));
    setError('');
    setAccessoryPhoneId(previous.accessoryPhoneId);
    if (previous.savedDevice) {
      setModel(previous.savedDevice.model);
      setDraft(previous.savedDevice.draft);
      setEditing(previous.savedDevice.editing);
    }
    setStep(previous.step);
  }

  function replaceCart(next: TradeInCartLine[]) {
    setQuote(null);
    setCart(next);
    idempotency.current = '';
  }

  function addOffer(offer: TradeInOffer, forProductId: string | null) {
    const index = cart.findIndex((line) => line.offer.id === offer.id && line.forProductId === forProductId);
    if ((index >= 0 && cart[index].quantity >= 10) || (index < 0 && cart.length >= 30)) {
      setError('Досягнуто ліміту товарів для однієї заявки.');
      return;
    }
    const next = index < 0 ? [...cart, { offer, quantity: 1, forProductId }]
      : cart.map((line, i) => i === index ? { ...line, offer, quantity: line.quantity + 1 } : line);
    replaceCart(next);
    go('accessories', forProductId || offer.productId);
  }

  function changeQuantity(line: TradeInCartLine, quantity: number) {
    const next = cart.flatMap((item) => {
      if (item.offer.id !== line.offer.id || item.forProductId !== line.forProductId) return [item];
      return quantity > 0 ? [{ ...item, quantity }] : [];
    });
    const parents = new Set(next.filter((item) => !item.forProductId).map((item) => item.offer.productId));
    replaceCart(next.filter((item) => !item.forProductId || parents.has(item.forProductId)));
  }

  function editDevice(index: number | null) {
    const saved = index === null ? null : devices[index];
    setEditing(index);
    setDraft(saved || blankDevice);
    const rate = saved && data.devices.find((item) => item.id === saved.rateId);
    setModel(rate ? rate.modelId ?? rate.model : '');
    go('device');
  }

  function saveDevice() {
    if (!selectedRate || !deviceReady || !draft.condition || !draft.sim) return;
    const choice = { rateId: selectedRate.id, condition: draft.condition, sim: draft.sim, colorId: selectedColor?.id };
    const index = editing ?? devices.length;
    setDevices(editing === null
      ? [...devices, choice]
      : devices.map((entry, i) => i === editing ? { ...entry, ...choice } : entry));
    setEditing(index);
    setQuote(null);
    idempotency.current = '';
    go('estimate', accessoryPhoneId, { draft: choice, editing: index, model });
  }

  function removeDevice(index: number) {
    const next = devices.filter((_, i) => i !== index);
    setDevices(next);
    setQuote(null);
    idempotency.current = '';
    if (!next.length) {
      setHistory([]);
      setReachedStage(0);
      setEditing(null);
      setDraft(blankDevice);
      setModel('');
      setStep('device');
      return;
    }
    if (editing === index) {
      setDraft(blankDevice);
      setModel('');
    }
    const afterRemoval = (savedIndex: number | null) => savedIndex === index ? null
      : savedIndex !== null && savedIndex > index ? savedIndex - 1 : savedIndex;
    setEditing(afterRemoval);
    setHistory((entries) => entries.map((entry) => !entry.savedDevice ? entry : {
      ...entry, savedDevice: { ...entry.savedDevice, editing: afterRemoval(entry.savedDevice.editing) }
    }));
  }

  async function verifySelection() {
    if (busy || !devicesReady || (hasExchange && !anyPhone)) return;
    setBusy(true);
    setError('');
    try {
      const next = await api.quote(selection);
      setQuote(next);
      if (hasExchange) setCart(next.items);
      go('checkout');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не вдалося перевірити розрахунок.');
    } finally {
      setBusy(false);
    }
  }

  async function sendApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !quote) return;
    if (!chosenStore || !phoneHasValidFormat(contact.phone) || contact.name.trim().length < 2) {
      setError('Перевірте ім’я, номер телефону та відділення.');
      return;
    }
    const honeypot = String(new FormData(event.currentTarget).get('website') || '');
    setBusy(true);
    setError('');
    try {
      idempotency.current ||= globalThis.crypto.randomUUID();
      const result = await api.submit({ ...selection, ...contact, quoteToken: quote.token, idempotencyKey: idempotency.current, honeypot });
      if (!result?.number) return;
      setNumber(result.number);
      go('success');
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === 'TRADE_IN_QUOTE_CHANGED') {
        try {
          const updated = await api.quote(selection);
          setQuote(updated);
          if (hasExchange) setCart(updated.items);
        } catch (refreshError) {
          setError(refreshError instanceof Error ? refreshError.message : reason.message);
          return;
        }
      }
      setError(reason instanceof Error ? reason.message : 'Заявку не надіслано. Спробуйте ще раз.');
    } finally {
      setBusy(false);
    }
  }

  const titles: Record<Step, [string, string]> = {
    device: ['Оцініть свій iPhone', 'Оберіть модель, обсяг пам’яті та колір.'],
    condition: ['У якому стані iPhone?', selectedRate
      ? [selectedRate.model, tradeInStorage(selectedRate.storageGb), selectedColor?.name].filter(Boolean).join(' · ') : ''],
    estimate: ['Ваші iPhone оцінено', 'Оберіть обмін або викуп окремо для кожного iPhone.'],
    catalog: [anyPhone ? 'Додайте ще смартфон' : 'Оберіть смартфон', `Доступно для зарахування ${tradeInMoney(credit)}.`],
    accessories: ['Додайте аксесуари', 'Товари з каталогу магазину. Цей крок можна пропустити.'],
    review: hasExchange && hasSale ? ['Перевірте обмін і викуп', 'Перегляньте пристрої, товари та окремі суми.']
      : hasExchange ? ['Перевірте ваш обмін', 'Перегляньте пристрої, товари та попередню доплату.']
        : ['Перевірте заявку на викуп', 'Перегляньте пристрої та попередню суму викупу.'],
    checkout: ['Оформіть заявку', 'Оберіть магазин і залиште контакти.'],
    success: ['Заявку прийнято', 'Менеджер зв’яжеться з вами щодо візиту.']
  };

  let content: ReactNode;
  let action: ReactNode;
  function next(onClick: () => void, disabled = false) {
    return <button className="tic-button tic-button--primary" type="button" disabled={busy || disabled}
      aria-busy={busy || undefined} onClick={onClick}>Далі</button>;
  }

  switch (step) {
    case 'device':
      content = <section className="tic-panel">
        <h2>Пристрій, який здаєте</h2>
        <div className="tic-fields">
          <div className="tic-field tic-field--model"><span>Модель</span>
            <StyledSelect ariaLabel="Модель" value={model} placeholder="Оберіть модель iPhone" searchable searchPlaceholder="Пошук моделі"
              showSelectedIcon showOptionIcons={data.showModelListPhotos !== false}
              options={[...models].sort(newestIPhoneFirst).map(({ id, name, imageUrl }) => ({
                value: id, label: name,
                icon: imageUrl && <span className="tic-model-thumb"><TradeInProductImage imageUrl={imageUrl} alt="" /></span>
              }))}
              onChange={(id) => { setModel(id); setDraft(blankDevice); }} />
          </div>
          <div className="tic-field"><span>Пам’ять</span>
            <StyledSelect ariaLabel="Пам’ять" value={draft.rateId} disabled={!model} placeholder="Оберіть обсяг"
              options={rates.map((rate) => ({ value: rate.id, label: tradeInStorage(rate.storageGb) }))}
              onChange={(rateId) => setDraft({ ...draft, rateId })} />
          </div>
          <div className="tic-field"><span>Колір</span>
            <StyledSelect ariaLabel="Колір" value={draft.colorId ?? ''} disabled={!currentModel?.colors.length}
              placeholder={currentModel && !currentModel.colors.length ? 'Колір не налаштовано' : 'Оберіть колір'} showSelectedIcon
              options={(currentModel?.colors ?? []).map(({ id, name, hex }) => ({
                value: id, label: name, icon: <span className="tic-color-dot" aria-hidden="true" style={hex ? { backgroundColor: hex } : undefined} />
              }))}
              onChange={(colorId) => setDraft({ ...draft, colorId })} />
          </div>
        </div>
        {deviceReady && selectedRate && <div className="tic-device-preview" role="group" aria-label="Ваш телефон">
          <TradeInProductImage key={selectedPhonePhoto} imageUrl={selectedPhonePhoto} alt={selectedRate.model} />
          <div><small>Ваш телефон</small>
            <h3>{[selectedRate.model, tradeInStorage(selectedRate.storageGb), selectedColor?.name].filter(Boolean).join(' · ')}</h3>
            <strong>до {tradeInMoney(Math.max(...Object.values(selectedRate.prices)))}</strong></div>
        </div>}
        <p className="tic-muted">Не знайшли модель у списку? Її можуть оцінити в магазині.</p>
      </section>;
      action = next(() => go('condition'), !deviceReady);
      break;
    case 'condition':
      content = <section className="tic-panel">
        <fieldset className="tic-options tic-options--choices"><legend>Стан телефона</legend>
          {(['ideal', 'defects'] as const).map((choice) => <label className="tic-option" key={choice}>
            <input type="radio" name="tic-condition" checked={draft.condition === choice}
              onChange={() => setDraft({ ...draft, condition: choice })} />
            <span>{choice === 'ideal' ? 'Ідеальний стан' : 'З дефектами'}</span>
          </label>)}
        </fieldset>
        <fieldset className="tic-options tic-options--choices"><legend>Тип SIM</legend>
          {(['physical', 'esim'] as const).map((choice) => <label className="tic-option" key={choice}>
            <input type="radio" name="tic-sim" checked={draft.sim === choice} onChange={() => setDraft({ ...draft, sim: choice })} />
            <span>{choice === 'physical' ? 'Є фізична SIM (з eSIM або без)' : 'Лише eSIM'}</span>
          </label>)}
        </fieldset>
      </section>;
      action = next(saveDevice, !draft.condition || !draft.sim);
      break;
    case 'estimate':
      content = <section className="tic-panel">
        <h2>Пристрої, які здаєте</h2>
        <ul className="tic-lines">{estimates.map(({ device, index }) => <li key={index}>
          <span><strong>{device.model}</strong><small>{[tradeInStorage(device.storageGb), device.color,
            device.condition === 'ideal' ? 'Ідеальний стан' : 'З дефектами',
            device.sim === 'esim' ? 'Лише eSIM' : 'Фізична SIM'].filter(Boolean).join(' · ')}</small></span>
          <b>{tradeInMoney(device.amount)}</b>
          <button className="tic-button tic-button--small" type="button" onClick={() => editDevice(index)}>Змінити</button>
          <button className="tic-button tic-button--small" type="button" aria-label={`Прибрати ${device.model}`}
            onClick={() => removeDevice(index)}>×</button>
          <fieldset className="tic-options tic-device-actions" aria-label={`Дія для ${deviceTitle(device)}, пристрій ${index + 1}`}>
            <label className="tic-option">
              <input type="radio" name={`tic-action-${index}`} checked={device.action === 'exchange'}
                onChange={() => setDeviceAction(index, 'exchange')} />
              <span>Обміняти</span>
            </label>
            <label className="tic-option">
              <input type="radio" name={`tic-action-${index}`} checked={device.action === 'sale'}
                onChange={() => setDeviceAction(index, 'sale')} />
              <span>Продати як б/в</span>
            </label>
          </fieldset>
        </li>)}</ul>
        <button className="tic-button" type="button" disabled={devices.length >= 10} onClick={() => editDevice(null)}>Додати iPhone</button>
      </section>;
      action = next(() => go(hasExchange ? 'catalog' : 'review'), !devicesReady);
      break;
    case 'catalog':
      content = catalog.data
        ? <TradeInCatalog products={catalog.data.products} filters={filters} setFilters={setFilters} credit={credit}
          onAdd={(offer) => addOffer(offer, null)} ready={catalog.data.catalogReady} onPageChange={onStepChange} />
        : <StepDataStatus failed={catalog.isError} loading="Завантажуємо смартфони…" failure="Каталог смартфонів тимчасово недоступний."
          retry={() => void catalog.refetch()} />;
      action = next(() => go('review'), !anyPhone || !devicesReady);
      break;
    case 'accessories':
      content = <>
        {!accessories.data && <StepDataStatus failed={accessories.isError} loading="Завантажуємо аксесуари…"
          failure="Аксесуари тимчасово недоступні." retry={() => void accessories.refetch()} />}
        {accessories.data?.length === 0 && <p>Наразі немає доступних аксесуарів.</p>}
        {accessories.data && accessories.data.length > 0 && <TradeInProductPages key={accessoryPhoneId}
          products={accessories.data} accessory credit={credit} onPageChange={onStepChange}
          onAdd={(offer) => addOffer(offer, accessoryPhoneId)} />}
      </>;
      action = next(() => go('review'), !anyPhone || !devicesReady);
      break;
    case 'review':
      content = <>
        <section className="tic-panel tic-review">
          <div className="tic-review-head"><h2>Здаєте {exchangeDevices.length + saleDevices.length} iPhone</h2>
            <button className="tic-button tic-button--small" type="button" onClick={() => go('estimate')}>Змінити пристрої</button></div>
          {[
            { label: 'В обмін', devices: exchangeDevices, total: exchangeTotal },
            { label: 'На викуп', devices: saleDevices, total: payout }
          ].map(({ label, devices: group, total }) => group.length > 0 && <section className="tic-review__device-group" key={label} aria-label={label}>
            <div className="tic-review-head"><h3>{label}</h3><strong>{tradeInMoney(total)}</strong></div>
            <ul className="tic-lines">{group.map((device, index) => <li key={index}>
              <span>{deviceTitle(device)}</span>
              <span className="tic-review__price">{tradeInMoney(device.amount)}</span>
            </li>)}</ul>
          </section>)}
        </section>
        {hasExchange && <section className="tic-panel tic-review">
          <h2>Обираєте</h2>
          <ul className="tic-lines">{shownCart.map((line) => <li key={`${line.forProductId}:${line.offer.id}`}>
            <div><span>{line.offer.title}</span><small>Арт. {line.offer.sku}</small></div>
            <div className="tic-review__controls">
              <span className="tic-review__price">{tradeInMoney(line.offer.price * line.quantity)}</span>
              <div className="tic-quantity">
                <button type="button" aria-label={`Зменшити кількість ${line.offer.title}`} onClick={() => changeQuantity(line, line.quantity - 1)}>−</button>
                <span>{line.quantity}</span>
                <button type="button" aria-label={`Збільшити кількість ${line.offer.title}`}
                  disabled={line.quantity >= 10} onClick={() => changeQuantity(line, line.quantity + 1)}>+</button>
              </div>
            </div>
          </li>)}</ul>
          <div className="tic-chips">
            <button className="tic-button" type="button" onClick={() => go('catalog')}>Додати смартфон</button>
            {cart.filter((line, index) => !line.forProductId
              && cart.findIndex((item) => !item.forProductId && item.offer.productId === line.offer.productId) === index).map((line) =>
              <button key={line.offer.productId} className="tic-button" type="button" onClick={() => {
                go('accessories', line.offer.productId);
              }}>Аксесуари до {line.offer.title}</button>)}
          </div>
        </section>}
        {hasExchange && credit > 0 && <p className="tic-notice">Залишок {tradeInMoney(credit)} можна використати на інші товари. Грошима різницю не повертаємо.</p>}
      </>;
      action = next(() => void verifySelection(), (hasExchange && !anyPhone) || !devicesReady);
      break;
    case 'checkout':
      content = stores.data
        ? <Checkout stores={stores.data} contact={contact} change={setContact} submit={(event) => void sendApplication(event)}
          busy={busy} error={error} />
        : <StepDataStatus failed={stores.isError} loading="Завантажуємо магазини…" failure="Список магазинів тимчасово недоступний."
          retry={() => void stores.refetch()} />;
      action = <button className="tic-button tic-button--primary" type="submit" form="tic-application" disabled={busy || !stores.data?.length}>
        {busy ? 'Надсилаємо…' : 'Надіслати заявку'}
      </button>;
      break;
    case 'success':
      content = <section className="tic-panel tic-confirmation">
        <div className="tic-confirmation__number"><Icon name="check" size={28} /><p>Номер вашої заявки</p><strong>{number}</strong>
          {navigator.clipboard && <button className="tic-button" type="button" onClick={() => {
            void navigator.clipboard.writeText(number).then(() => setCopied(true)).catch(() => setCopied(false));
          }}>{copied ? 'Скопійовано' : 'Копіювати номер'}</button>}
        </div>
        {chosenStore && <p><strong>Магазин</strong> {chosenStore.city}, {chosenStore.address || chosenStore.name}</p>}
        {hasExchange && <p><strong>Попередня доплата</strong> {tradeInMoney(due)}</p>}
        {hasSale && <p><strong>{payoutLabel}</strong> {tradeInMoney(payout)}</p>}
        {data.storeUrl && <a className="tic-button" href={data.storeUrl} target={embedded ? '_top' : undefined}>На головну магазину</a>}
      </section>;
      break;
  }
  const showAddPhone = devices.length > 0 && (step === 'estimate' || stage === 2);
  return <div className={`tic${embedded ? ' tic--embedded' : ''}`}>
    {!embedded && <header className="tic-header">
      <div className="tic-brand"><span><Icon name="tradeIn" size={23} /></span><div><strong>MOBILE TREND</strong><small>Trade-in</small></div></div>
      {preview ? <span className="tic-badge">Тестовий режим</span> : data.storeUrl && <a href={data.storeUrl}>До магазину</a>}
    </header>}
    <main className="tic-main">
      {step !== 'success' && <ol className="tic-progress" aria-label="Кроки обміну">
        {stages.map((label, index) => {
          const complete = index !== stage && index < reachedStage && availableStages[index];
          return <li key={label} data-complete={complete} aria-current={index === stage ? 'step' : undefined}>
            <button type="button" className="tic-progress__step" disabled={busy || index === stage || index > reachedStage || !availableStages[index]}
              onClick={() => goToStage(index)}><span aria-hidden="true">{complete ? '✓' : index + 1}</span>{label}</button>
          </li>;
        })}
      </ol>}
      <div className="tic-layout">
        <CartSummary exchangeDevices={exchangeDevices} saleDevices={saleDevices} pendingDevices={pendingDevices}
          cart={shownCart} exchangeTotal={exchangeTotal} payout={payout} itemTotal={itemTotal} draftPhone={draftPhone}
          addPhone={showAddPhone ? () => editDevice(null) : undefined} addingDisabled={busy || devices.length >= 10}
          nextAction={stage === 2 ? action : undefined} />
        <div className="tic-work">
          <header className="tic-work__header">
            <div><h1 ref={heading} tabIndex={-1}>{titles[step][0]}</h1>
              {titles[step][1] && <p className="tic-intro">{titles[step][1]}</p>}</div>
            {step !== 'success' && history.length > 0 && <button className="tic-button tic-button--small"
              type="button" onClick={goBack} disabled={busy}>Назад</button>}
          </header>
          <div className="tic-content">{content}</div>
          {error && step !== 'checkout' && <p className="tic-error" role="alert">{error}</p>}
          {action && <footer className="tic-actions">{action}</footer>}
        </div>
      </div>
    </main>
  </div>;
}
