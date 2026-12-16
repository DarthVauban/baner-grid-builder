import { useEffect, useState, type FormEvent } from 'react';
import { hashKey, useMutation, useQuery } from '@tanstack/react-query';
import { tradeInCalculatorWidgets } from '../../lib/api-trade-in-calculator';
import type { TradeInIntakeColor, TradeInIntakeModel, TradeInIntakePhotoAsset, TradeInIntakeSettings } from '../../types/trade-in-calculator';
import { Icon } from '../Icon';

type EditableModel = Omit<TradeInIntakeModel, 'colorIds'> & { colors: TradeInIntakeColor[] };
type PhotoSource = 'catalog' | 'upload';
type PhotoChoice = TradeInIntakePhotoAsset & { source: PhotoSource };
const priceLabels = { defects: 'З дефектами', physical: 'Ідеальний, фізична SIM', esim: 'Ідеальний, eSIM' } as const;
const priceKeys = ['defects', 'physical', 'esim'] as const;
const blankRate = () => ({ id: crypto.randomUUID(), storageGb: 0, pricesUah: { defects: 0, physical: 0, esim: 0 } });
const validHex = (value: string) => /^#[0-9a-f]{6}$/iu.test(value);
const nameKey = (value: string) => value.trim().toLocaleLowerCase('uk-UA');
const validNumber = (value: number, max: number) => Number.isInteger(value) && value > 0 && value <= max;

function editableModels(settings: TradeInIntakeSettings): EditableModel[] {
  const colors = new Map(settings.colors.map((color) => [color.id, color]));
  return settings.models.map(({ colorIds, ...model }) => ({
    ...model, colors: colorIds.flatMap((id) => {
      const color = colors.get(id);
      return color ? [color] : [];
    })
  }));
}

function saveSettings(models: EditableModel[], initial: TradeInIntakeSettings): TradeInIntakeSettings {
  const savedColors = new Map(initial.colors.map((color) => [color.id, color]));
  const uses = new Map<string, number>();
  for (const model of initial.models) {
    for (const id of model.colorIds) uses.set(id, (uses.get(id) ?? 0) + 1);
  }
  const colors = new Map(initial.colors.filter((color) => !uses.has(color.id)).map((color) => [color.id, color]));
  const savedModels = models.map(({ colors: modelColors, ...model }) => {
    const colorIds = modelColors.map((color) => {
      const saved = savedColors.get(color.id);
      const name = color.name.trim();
      // A color from the old shared list may still belong to another model.
      const sharedEdit = (uses.get(color.id) ?? 0) > 1 && (saved?.name !== name || saved?.hex !== color.hex);
      const id = sharedEdit ? crypto.randomUUID() : color.id;
      colors.set(id, { ...color, id, name });
      return id;
    });
    return { ...model, name: model.name.trim(), colorIds };
  });
  return { models: savedModels, colors: [...colors.values()] };
}

function modelIssue(model: EditableModel, models: EditableModel[]) {
  if (!/^iPhone\s+\S/iu.test(model.name.trim())) return 'Вкажіть назву моделі iPhone.';
  if (models.some((other) => other.id !== model.id && nameKey(other.name) === nameKey(model.name))) return 'Така модель уже є у списку.';
  if (model.colors.some(({ name, hex }) => !name.trim() || (hex && !validHex(hex)))) {
    return 'Вкажіть назви кольорів. HEX можна залишити порожнім або вказати у форматі #RRGGBB.';
  }
  if (new Set(model.colors.map(({ name }) => nameKey(name))).size !== model.colors.length) return 'Назви кольорів моделі мають бути унікальними.';
  if (!model.rates.length || model.rates.some(({ storageGb, pricesUah }) =>
    !validNumber(storageGb, 16384) || priceKeys.some((key) => !validNumber(pricesUah[key], 1_000_000)))) {
    return 'Заповніть обсяг пам’яті та три оцінки для кожного варіанта.';
  }
  if (new Set(model.rates.map(({ storageGb }) => storageGb)).size !== model.rates.length) return 'Обсяги пам’яті моделі мають бути унікальними.';
  return '';
}

function photoKey(model?: Pick<TradeInIntakeModel, 'photoAssetId' | 'photoOfferId'>) {
  if (model?.photoAssetId) return `upload:${model.photoAssetId}`;
  return model?.photoOfferId ? `catalog:${model.photoOfferId}` : '';
}

function CatalogPhotoPicker({ widgetId, photoOfferId, select }: {
  widgetId: string;
  photoOfferId: string | null;
  select: (photo: PhotoChoice) => void;
}) {
  const [value, setValue] = useState('');
  const [search, setSearch] = useState('');
  const term = value.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(term), 180);
    return () => window.clearTimeout(timer);
  }, [term]);
  const current = term.length >= 2 && term === search;
  const results = useQuery({
    queryKey: ['trade-in-intake-photos', widgetId, search],
    queryFn: ({ signal }) => tradeInCalculatorWidgets.intakePhotos(widgetId, search, signal),
    enabled: current, retry: false, staleTime: 60_000
  });
  return <>
    <label className="campaign-name">Пошук фото в каталозі
      <input type="search" value={value} maxLength={100} placeholder="Назва або артикул"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }} />
    </label>
    {term.length >= 2 && (!current || results.isPending) && <p role="status">Шукаємо фото…</p>}
    {current && results.isError && <p role="alert">Не вдалося завантажити фото.</p>}
    {current && results.data?.length === 0 && <p>Фото за цим запитом не знайдено.</p>}
    {current && results.data && results.data.length > 0 && <ul className="intake-photo__results" aria-label="Фото з каталогу">
      {results.data.map((photo) => <li key={photo.id}>
        <button className="intake-photo__result" type="button" aria-pressed={photoOfferId === photo.id}
          onClick={() => { select({ id: photo.id, imageUrl: photo.imageUrl, source: 'catalog' }); setValue(''); }}>
          <img src={photo.imageUrl} alt="" loading="lazy" />
          <span><strong>{photo.title}</strong><small>{photo.sku}</small></span>
        </button>
      </li>)}
    </ul>}
  </>;
}

function IntakePhotoPicker({ widgetId, model, imageUrl, select, upload, busy, error }: {
  widgetId: string;
  model: EditableModel;
  imageUrl?: string;
  select: (photo: PhotoChoice | null) => void;
  upload: (file: File) => void;
  busy: boolean;
  error: string;
}) {
  const [source, setSource] = useState<PhotoSource>(model.photoAssetId ? 'upload' : 'catalog');
  const currentPhoto = model.photoAssetId ? 'Власне фото завантажено' : model.photoOfferId ? 'Фото закріплено з каталогу'
    : imageUrl ? 'Фото підібрано автоматично' : 'Додайте фото для плашки «Ваш телефон».';
  return <fieldset className="intake-editor__section intake-photo" disabled={busy}>
    <legend>Фото моделі</legend>
    <div className="intake-photo__current">
      {imageUrl && <img src={imageUrl} alt="" />}
      <span>{currentPhoto}</span>
      {(model.photoAssetId || model.photoOfferId) && <button type="button" className="button button--secondary button--small"
        onClick={() => select(null)}>Скинути фото</button>}
    </div>
    <div className="intake-photo__sources" role="group" aria-label="Джерело фото">
      <button type="button" className="button button--secondary button--small" aria-pressed={source === 'catalog'}
        onClick={() => setSource('catalog')}>Каталог Хорошопа</button>
      <button type="button" className="button button--secondary button--small" aria-pressed={source === 'upload'}
        onClick={() => setSource('upload')}>Власне фото</button>
    </div>
    {source === 'catalog' ? <CatalogPhotoPicker widgetId={widgetId} photoOfferId={model.photoOfferId} select={select} /> : <>
      <label className="campaign-name">Завантажити фото моделі
        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) upload(file);
        }} />
      </label>
      <p>JPG, PNG або WebP до 15 МБ.</p>
      {error && <p role="alert">{error}</p>}
    </>}
  </fieldset>;
}

function ModelOptions({ model, update }: { model: EditableModel; update: (patch: Partial<EditableModel>) => void }) {
  function changeColor(id: string, patch: Partial<TradeInIntakeColor>) {
    update({ colors: model.colors.map((color) => color.id === id ? { ...color, ...patch } : color) });
  }

  function changeRate(id: string, patch: Partial<TradeInIntakeModel['rates'][number]>) {
    update({ rates: model.rates.map((rate) => rate.id === id ? { ...rate, ...patch } : rate) });
  }

  return <>
    <fieldset className="intake-editor__section">
      <legend>Кольори</legend>
      {model.colors.length === 0 && <p>Кольори для цієї моделі ще не додано.</p>}
      {model.colors.map((color, index) => <div key={color.id} className="intake-color">
        <label className="campaign-name">Назва кольору
          <input value={color.name} maxLength={80} placeholder="Наприклад, Space Black"
            onChange={(event) => changeColor(color.id, { name: event.target.value })} />
        </label>
        <label className="campaign-name">HEX
          <input value={color.hex} maxLength={7} placeholder="#1F2633"
            onChange={(event) => changeColor(color.id, { hex: event.target.value })} />
        </label>
        <label className="campaign-name intake-color-picker">Палітра
          <input type="color" value={validHex(color.hex) ? color.hex : '#ffffff'}
            onChange={(event) => changeColor(color.id, { hex: event.target.value })} />
        </label>
        <button type="button" className="button button--secondary button--small" aria-label={`Прибрати колір ${index + 1}`}
          onClick={() => update({ colors: model.colors.filter(({ id }) => id !== color.id) })}>×</button>
      </div>)}
      <button type="button" className="button button--secondary button--small" disabled={model.colors.length >= 50}
        onClick={() => update({ colors: [...model.colors, { id: crypto.randomUUID(), name: '', hex: '' }] })}>Додати колір</button>
    </fieldset>
    <fieldset className="intake-editor__section">
      <legend>Пам’ять і оцінки, грн</legend>
      {model.rates.map((rate, index) => <div key={rate.id} className="intake-rate">
        <label className="campaign-name">Обсяг, ГБ
          <input type="number" min={1} max={16384} value={rate.storageGb || ''}
            onChange={(event) => changeRate(rate.id, { storageGb: Number(event.target.value) })} />
        </label>
        {priceKeys.map((key) => <label className="campaign-name" key={key}>{priceLabels[key]}
          <input type="number" min={1} max={1000000} value={rate.pricesUah[key] || ''}
            onChange={(event) => changeRate(rate.id, { pricesUah: { ...rate.pricesUah, [key]: Number(event.target.value) } })} />
        </label>)}
        <button type="button" className="button button--secondary button--small" aria-label={`Прибрати обсяг пам’яті ${index + 1}`}
          disabled={model.rates.length === 1} onClick={() => update({ rates: model.rates.filter(({ id }) => id !== rate.id) })}>×</button>
      </div>)}
      <button type="button" className="button button--secondary button--small" disabled={model.rates.length >= 24}
        onClick={() => update({ rates: [...model.rates, blankRate()] })}>Додати обсяг пам’яті</button>
    </fieldset>
  </>;
}

function IntakeForm({ widgetId, initial, initialImages, save }: {
  widgetId: string;
  initial: TradeInIntakeSettings;
  initialImages: Record<string, string>;
  save: (value: TradeInIntakeSettings) => void;
}) {
  const [models, setModels] = useState(() => editableModels(initial));
  const [showModelListPhotos, setShowModelListPhotos] = useState(initial.showModelListPhotos ?? true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [pickedPhotos, setPickedPhotos] = useState<Record<string, string>>({});
  const uploadPhoto = useMutation({
    mutationFn: ({ file }: { modelId: string; file: File }) => tradeInCalculatorWidgets.uploadIntakePhoto(widgetId, file),
    onSuccess: (photo, { modelId }) => choosePhoto(modelId, { ...photo, source: 'upload' })
  });
  const savedModels = new Map(initial.models.map((model) => [model.id, model]));
  const issues = new Map(models.map((model) => [model.id, modelIssue(model, models)]));
  const invalid = [...issues.values()].filter(Boolean).length;
  const dirty = showModelListPhotos !== (initial.showModelListPhotos ?? true)
    || hashKey([models]) !== hashKey([editableModels(initial)]);
  const visible = models.filter((model) => model.id === expandedId || nameKey(model.name).includes(nameKey(filter)));

  function choosePhoto(modelId: string, photo: PhotoChoice | null) {
    setModels((items) => items.map((item) => item.id === modelId ? {
      ...item, photoOfferId: photo?.source === 'catalog' ? photo.id : null,
      photoAssetId: photo?.source === 'upload' ? photo.id : undefined
    } : item));
    if (photo) setPickedPhotos((previous) => ({ ...previous, [`${photo.source}:${photo.id}`]: photo.imageUrl }));
  }

  function addModel() {
    const id = crypto.randomUUID();
    setModels((value) => [{ id, name: '', photoOfferId: null, colors: [], rates: [blankRate()] }, ...value]);
    setFilter('');
    setExpandedId(id);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || invalid || !models.length || uploadPhoto.isPending) return;
    const value = { ...saveSettings(models, initial), showModelListPhotos };
    setModels(editableModels(value));
    save(value);
  }

  return <form className="intake-editor" onSubmit={submit}>
    <fieldset className="intake-editor__section">
      <legend>Фото у випадаючому списку моделей</legend>
      <div className="intake-editor__list-modes">
        <label><input type="radio" name="model-list-photos" checked={showModelListPhotos}
          onChange={() => setShowModelListPhotos(true)} /> З фото</label>
        <label><input type="radio" name="model-list-photos" checked={!showModelListPhotos}
          onChange={() => setShowModelListPhotos(false)} /> Без фото</label>
      </div>
    </fieldset>
    <div className="intake-editor__toolbar">
      {models.length > 0 && <label className="campaign-name">Моделі iPhone
        <input type="search" value={filter} placeholder="Знайти модель"
          onChange={(event) => { setFilter(event.target.value); setExpandedId(null); }}
          onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }} />
      </label>}
      <button type="button" className="button button--secondary" disabled={models.length >= 120} onClick={addModel}>
        <Icon name="add" size={16} />Додати модель
      </button>
    </div>
    {models.length > 0 && visible.length === 0 && <p>Моделі за цим запитом не знайдено.</p>}
    <div className="intake-models">
      {visible.map((model) => {
        const expanded = expandedId === model.id;
        const sourceKey = photoKey(model);
        const imageUrl = pickedPhotos[sourceKey] || (photoKey(savedModels.get(model.id)) === sourceKey ? initialImages[model.id] : '');
        const uploadsThisModel = uploadPhoto.variables?.modelId === model.id;
        const issue = issues.get(model.id);
        const storage = model.rates.map(({ storageGb }) => storageGb).filter(Boolean).sort((a, b) => a - b);
        const storageSummary = storage.length ? `${storage.join(' / ')} ГБ` : 'Пам’ять не вказано';
        function update(patch: Partial<EditableModel>) {
          setModels((value) => value.map((item) => item.id === model.id ? { ...item, ...patch } : item));
        }
        return <section className="intake-model" key={model.id} data-expanded={expanded}>
          <h3>
            <button type="button" className="intake-model__toggle" aria-expanded={expanded} aria-controls={`intake-model-${model.id}`}
              aria-labelledby={`intake-title-${model.id}`} aria-describedby={`intake-summary-${model.id}`}
              onClick={() => setExpandedId(expanded ? null : model.id)}>
              <span className="intake-model__photo">{imageUrl
                ? <img src={imageUrl} alt="" loading="lazy" /> : <Icon name="phone" size={19} />}</span>
              <span className="intake-model__summary"><strong id={`intake-title-${model.id}`}>{model.name || 'Нова модель'}</strong>
                <small id={`intake-summary-${model.id}`}>{issue ? 'Потрібно заповнити' : `${storageSummary} · Кольорів ${model.colors.length}`}
                  {!imageUrl && ' · Немає фото'}</small></span>
              <span className="intake-model__chevron"><Icon name="chevronRight" size={18} /></span>
            </button>
          </h3>
          <div className="intake-model__body" id={`intake-model-${model.id}`} hidden={!expanded}>
            {expanded && <>
              <label className="campaign-name">Назва моделі
                <input value={model.name} maxLength={80} placeholder="iPhone 17 Pro" autoFocus={!model.name}
                  onChange={(event) => update({ name: event.target.value })} />
              </label>
              <ModelOptions model={model} update={update} />
              <IntakePhotoPicker widgetId={widgetId} model={model} imageUrl={imageUrl} busy={uploadPhoto.isPending}
                error={uploadsThisModel && uploadPhoto.error ? uploadPhoto.error.message : ''}
                select={(photo) => choosePhoto(model.id, photo)} upload={(file) => uploadPhoto.mutate({ modelId: model.id, file })} />
              {issue && <p className="intake-model__issue">{issue}</p>}
              <button type="button" className="button button--secondary button--small" disabled={models.length === 1 || uploadPhoto.isPending}
                onClick={() => setModels((value) => value.filter(({ id }) => id !== model.id))}>Прибрати модель</button>
            </>}
          </div>
        </section>;
      })}
    </div>
    <div className="intake-editor__footer">
      {uploadPhoto.isPending ? <p role="status">Завантажуємо фото…</p>
        : dirty && invalid > 0 && <p role="status">Перевірте моделі з позначкою «Потрібно заповнити».</p>}
      <button type="submit" className="button button--primary" disabled={!dirty || invalid > 0 || !models.length || uploadPhoto.isPending}>
        Зберегти налаштування приймання
      </button>
    </div>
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
