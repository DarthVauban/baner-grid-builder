import { useState, type FormEvent } from 'react';
import { hashKey, useQuery } from '@tanstack/react-query';
import { tradeInCalculatorWidgets } from '../../lib/api-trade-in-calculator';
import type { TradeInIntakeModel, TradeInIntakeSettings } from '../../types/trade-in-calculator';
import { StyledSelect } from '../StyledSelect';

const priceLabels = { defects: 'З дефектами', physical: 'Ідеальний, фізична SIM', esim: 'Ідеальний, eSIM' } as const;
const priceKeys = ['defects', 'physical', 'esim'] as const;
const blankRate = () => ({ id: crypto.randomUUID(), storageGb: 0, pricesUah: { defects: 0, physical: 0, esim: 0 } });

function IntakePhotoPicker({ widgetId, model, imageUrl, change }: {
  widgetId: string;
  model: TradeInIntakeModel;
  imageUrl?: string;
  change: (offerId: string | null, imageUrl: string) => void;
}) {
  const [value, setValue] = useState('');
  const [search, setSearch] = useState('');
  const results = useQuery({
    queryKey: ['trade-in-intake-photos', widgetId, search],
    queryFn: ({ signal }) => tradeInCalculatorWidgets.intakePhotos(widgetId, search, signal),
    enabled: search.length >= 2, retry: false
  });
  return <section className="intake-photo">
    <div className="intake-photo__current">
      {imageUrl && <img src={imageUrl} alt="" />}
      <div><strong>Фото моделі</strong><p>{model.photoOfferId ? 'Закріплено з каталогу Хорошопа' : 'Автоматичний підбір із каталогу'}</p></div>
      {model.photoOfferId && <button type="button" className="button button--secondary"
        onClick={() => change(null, '')}>Скинути фото</button>}
    </div>
    <label className="campaign-name">Пошук фото в каталозі
      <input value={value} maxLength={100} placeholder="Назва або артикул" onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); setSearch(value.trim()); }
        }} />
    </label>
    <button type="button" className="button button--secondary" disabled={value.trim().length < 2}
      onClick={() => search === value.trim() ? void results.refetch() : setSearch(value.trim())}>Знайти фото</button>
    {search.length >= 2 && results.isPending && <p role="status">Шукаємо фото…</p>}
    {results.isError && <p role="alert">Не вдалося завантажити фото.</p>}
    {results.data?.length === 0 && <p>Фото за цим запитом не знайдено.</p>}
    {results.data && results.data.length > 0 && <div className="intake-photo__results">
      {results.data.map((photo) => <button className="button button--secondary" key={photo.id} type="button"
        aria-pressed={model.photoOfferId === photo.id} onClick={() => { change(photo.id, photo.imageUrl); setSearch(''); }}>
        <img src={photo.imageUrl} alt="" loading="lazy" /><span>{photo.title}<small>{photo.sku}</small></span>
      </button>)}
    </div>}
  </section>;
}

function IntakeForm({ widgetId, initial, initialImages, save }: {
  widgetId: string;
  initial: TradeInIntakeSettings;
  initialImages: Record<string, string>;
  save: (value: TradeInIntakeSettings) => void;
}) {
  const [settings, setSettings] = useState(initial);
  const [pickedPhotos, setPickedPhotos] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<'models' | 'colors'>('models');
  const [selectedId, setSelectedId] = useState(initial.models[0]?.id);
  const model = settings.models.find(({ id }) => id === selectedId) ?? settings.models[0];
  const savedModel = initial.models.find(({ id }) => id === model?.id);
  const imageUrl = model?.photoOfferId && pickedPhotos[model.photoOfferId]
    || (savedModel?.photoOfferId === model?.photoOfferId && model ? initialImages[model.id] : '');
  const dirty = hashKey([settings]) !== hashKey([initial]);
  const valid = settings.models.length > 0 && settings.colors.every(({ name, hex }) => name.trim() && (!hex || /^#[0-9A-F]{6}$/iu.test(hex)))
    && settings.models.every(({ name, rates }) => /^iPhone\s+\S/iu.test(name.trim()) && rates.length > 0
      && rates.every(({ storageGb, pricesUah }) => Number.isInteger(storageGb) && storageGb > 0 && storageGb <= 16384
        && priceKeys.every((key) => Number.isInteger(pricesUah[key]) && pricesUah[key] > 0 && pricesUah[key] <= 1_000_000)));

  function updateModel(patch: Partial<TradeInIntakeModel>) {
    setSettings((value) => ({ ...value, models: value.models.map((item) => item.id === model.id ? { ...item, ...patch } : item) }));
  }

  function addModel() {
    const added = { id: crypto.randomUUID(), name: '', photoOfferId: null, colorIds: [], rates: [blankRate()] };
    setSettings((value) => ({ ...value, models: [...value.models, added] }));
    setSelectedId(added.id);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (dirty && valid) {
      const value = {
        models: settings.models.map((model) => ({ ...model, name: model.name.trim() })),
        colors: settings.colors.map((color) => ({ ...color, name: color.name.trim() }))
      };
      setSettings(value);
      save(value);
    }
  }

  return <form className="intake-editor" onSubmit={submit}>
    <div className="intake-editor__buttons" aria-label="Налаштування приймання">
      <button className="button button--secondary" type="button" aria-pressed={tab === 'models'}
        onClick={() => setTab('models')}>Моделі iPhone</button>
      <button className="button button--secondary" type="button" aria-pressed={tab === 'colors'}
        onClick={() => setTab('colors')}>Кольори</button>
    </div>
    {tab === 'models' ? <>
      <div className="intake-editor__buttons">
        <StyledSelect ariaLabel="Модель для редагування" searchable value={model?.id ?? ''} onChange={setSelectedId}
          options={settings.models.map(({ id, name }) => ({ value: id, label: name || 'Нова модель' }))} />
        <button type="button" className="button button--secondary" disabled={settings.models.length >= 120} onClick={addModel}>Додати модель</button>
      </div>
      {model && <>
        <label className="campaign-name">Назва моделі
          <input value={model.name} maxLength={80} placeholder="iPhone 17 Pro" onChange={(event) => updateModel({ name: event.target.value })} />
        </label>
        <IntakePhotoPicker key={model.id} widgetId={widgetId} model={model} imageUrl={imageUrl}
          change={(photoOfferId, imageUrl) => {
            updateModel({ photoOfferId });
            if (photoOfferId) setPickedPhotos((value) => ({ ...value, [photoOfferId]: imageUrl }));
          }} />
        <fieldset className="intake-editor__section">
          <legend>Кольори моделі</legend>
          {settings.colors.length === 0 && <p>Додайте кольори у вкладці «Кольори».</p>}
          <div className="intake-editor__colors">
            {settings.colors.map((color) => <label key={color.id}>
              <input type="checkbox" checked={model.colorIds.includes(color.id)} onChange={(event) => updateModel({
                colorIds: event.target.checked ? [...model.colorIds, color.id] : model.colorIds.filter((id) => id !== color.id)
              })} /><span className="intake-color-dot" style={color.hex ? { backgroundColor: color.hex } : undefined} />{color.name}
            </label>)}
          </div>
        </fieldset>
        <fieldset className="intake-editor__section">
          <legend>Пам’ять та оцінка, грн</legend>
          {model.rates.map((rate, index) => <div key={rate.id} className="intake-rate">
            <label className="campaign-name">ГБ
              <input type="number" min={1} max={16384} value={rate.storageGb || ''} onChange={(event) => updateModel({
                rates: model.rates.map((item) => item.id === rate.id ? { ...item, storageGb: Number(event.target.value) } : item)
              })} />
            </label>
            {priceKeys.map((key) => <label className="campaign-name" key={key}>{priceLabels[key]}
              <input type="number" min={1} max={1000000} value={rate.pricesUah[key] || ''} onChange={(event) => updateModel({
                rates: model.rates.map((item) => item.id === rate.id
                  ? { ...item, pricesUah: { ...item.pricesUah, [key]: Number(event.target.value) } } : item)
              })} />
            </label>)}
            <button type="button" className="button button--secondary" aria-label={`Прибрати обсяг пам’яті ${index + 1}`}
              disabled={model.rates.length === 1} onClick={() => updateModel({ rates: model.rates.filter(({ id }) => id !== rate.id) })}>×</button>
          </div>)}
          <button type="button" className="button button--secondary" disabled={model.rates.length >= 24}
            onClick={() => updateModel({ rates: [...model.rates, blankRate()] })}>Додати обсяг пам’яті</button>
        </fieldset>
        <button type="button" className="button button--secondary" disabled={settings.models.length === 1}
          onClick={() => setSettings((value) => ({ ...value, models: value.models.filter(({ id }) => model.id !== id) }))}>Прибрати модель</button>
      </>}
    </> : <>
      {settings.colors.map((color, index) => <div key={color.id} className="intake-color">
        <label className="campaign-name">Назва кольору
          <input value={color.name} maxLength={80} onChange={(event) => setSettings((value) => ({
            ...value, colors: value.colors.map((item) => item.id === color.id ? { ...item, name: event.target.value } : item)
          }))} />
        </label>
        <label className="campaign-name">HEX
          <input value={color.hex} maxLength={7} placeholder="#1F2633" onChange={(event) => setSettings((value) => ({
            ...value, colors: value.colors.map((item) => item.id === color.id ? { ...item, hex: event.target.value } : item)
          }))} />
        </label>
        <span className="intake-color-dot" style={color.hex ? { backgroundColor: color.hex } : undefined} />
        <button type="button" className="button button--secondary" aria-label={`Прибрати колір ${index + 1}`}
          onClick={() => setSettings((value) => ({
            colors: value.colors.filter((item) => item.id !== color.id),
            models: value.models.map((item) => ({ ...item, colorIds: item.colorIds.filter((id) => id !== color.id) }))
          }))}>×</button>
      </div>)}
      <button type="button" className="button button--secondary" disabled={settings.colors.length >= 250}
        onClick={() => setSettings((value) => ({ ...value, colors: [...value.colors, { id: crypto.randomUUID(), name: '', hex: '' }] }))}>Додати колір</button>
    </>}
    {dirty && !valid && <p role="status">Заповніть назви, обсяги пам’яті та всі ціни. HEX можна залишити порожнім.</p>}
    <button type="submit" className="button button--primary" disabled={!dirty || !valid}>Зберегти налаштування приймання</button>
  </form>;
}

export const tradeInIntakeKey = (id: string) => ['trade-in-intake', id] as const;

export function TradeInIntakeEditor({ widgetId, save }: {
  widgetId: string;
  save: (value: TradeInIntakeSettings) => void;
}) {
  const query = useQuery({ queryKey: tradeInIntakeKey(widgetId), queryFn: ({ signal }) => tradeInCalculatorWidgets.intake(widgetId, signal) });
  return <section className="campaign-panel">
    <h2>iPhone для приймання</h2>
    {query.isPending && <p role="status">Завантажуємо моделі…</p>}
    {query.isError && <button type="button" className="button button--secondary" onClick={() => void query.refetch()}>Повторити завантаження моделей</button>}
    {query.data && <IntakeForm widgetId={widgetId} initial={query.data.settings} initialImages={query.data.images} save={save} />}
  </section>;
}
