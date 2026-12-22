import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { StyledSelect } from '../../components/StyledSelect';
import type {
  SelectionDetails, SelectionFilters, SelectionItem, SelectionMode, SelectionPreview,
  SelectionSource, SelectionSummary, SelectionTarget
} from '../../types/horoshop-selections';

const target = ({ productId, modificationId }: SelectionTarget) => ({ productId, modificationId });
const keyOf = (item: SelectionTarget) => item.modificationId || item.productId;
const feedChoices = [['', 'Усі'], ['enabled', 'Увімкнено'], ['disabled', 'Вимкнено'],
  ['mixed', 'Частково'], ['unknown', 'Немає даних']];

function MultiChoice({ label, options, selected = [], onChange }: {
  label: string; options: { value: string; label: string }[]; selected?: string[]; onChange: (values: string[]) => void
}) {
  const [search, setSearch] = useState('');
  return <details className="gs-multi">
    <summary>{label} · {selected.length || 'Усі'}</summary>
    <div>
      <input type="search" aria-label={`Пошук · ${label}`} placeholder="Пошук" value={search} onChange={(event) => setSearch(event.target.value)} />
      {options.filter((item) => item.label.toLowerCase().includes(search.toLowerCase())).map((item) =>
        <label key={item.value}><input type="checkbox" checked={selected.includes(item.value)}
          onChange={(event) => onChange(event.target.checked ? [...selected, item.value] : selected.filter((value) => value !== item.value))} />
          {item.label}</label>)}
      <button type="button" className="gs-link" onClick={() => onChange([])}>Очистити</button>
    </div>
  </details>;
}

function Filters({ filters, change }: { filters: SelectionFilters; change: (next: SelectionFilters) => void }) {
  const options = useQuery({ queryKey: ['horoshop-selection-options'], queryFn: api.horoshopSelections.options });
  const values = (items: string[] = []) => items.map((item) => ({ value: item, label: item }));
  const select = (label: string, key: 'visibility' | 'photoStatus' | 'availability' | 'google' | 'facebook', choices: string[][]) =>
    <label><span>{label}</span><StyledSelect ariaLabel={label} value={filters[key] ?? choices[0][0]}
      options={choices.map(([value, title]) => ({ value, label: title }))}
      onChange={(value) => change({ ...filters, [key]: value })} /></label>;
  return <div className="gs-filters">
    <label><span>Пошук у каталозі</span><input type="search" placeholder="Назва або артикул" value={filters.search || ''}
      onChange={(event) => change({ ...filters, search: event.target.value })} /></label>
    {select('Наявність', 'availability', [['', 'Усі'], ...(options.data?.availability || []).map((value) => [value, value])])}
    {select('Видимість', 'visibility', [['all', 'Усі'], ['visible', 'Видимі'], ['hidden', 'Приховані']])}
    {select('Фотографії', 'photoStatus', [['all', 'Усі'], ['with_photos', 'З фото'], ['without_photos', 'Без фото']])}
    {select('Google Merchant', 'google', feedChoices)}
    {select('Facebook', 'facebook', feedChoices)}
    <label><span>Створено від</span><input type="date" value={filters.createdFrom || ''} max={filters.createdTo}
      onChange={(event) => change({ ...filters, createdFrom: event.target.value })} /></label>
    <label><span>Створено до</span><input type="date" value={filters.createdTo || ''} min={filters.createdFrom}
      onChange={(event) => change({ ...filters, createdTo: event.target.value })} /></label>
    <MultiChoice label="Категорії" options={options.data?.categories || []} selected={filters.categories}
      onChange={(categories) => change({ ...filters, categories })} />
    <MultiChoice label="Бренди" options={values(options.data?.brands)} selected={filters.brands}
      onChange={(brands) => change({ ...filters, brands })} />
    <MultiChoice label="Стікери" options={values(options.data?.stickers)} selected={filters.stickers}
      onChange={(stickers) => change({ ...filters, stickers })} />
    {options.isError && <p role="alert">{options.error.message}</p>}
  </div>;
}

export function SelectionRows({ items, excluded, onExclude }: {
  items: SelectionItem[]; excluded: Set<string>; onExclude?: (next: Set<string>) => void
}) {
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const filtered = search ? items.filter((item) => [item.sku, item.productTitle, item.title, item.productSku].join(' ')
    .toLowerCase().includes(search.toLowerCase())) : items;
  const pages = Math.max(1, Math.ceil(filtered.length / 25));
  const index = Math.min(page, pages - 1);
  const visible = filtered.slice(index * 25, index * 25 + 25);
  function toggle(rows: SelectionItem[], selected: boolean) {
    const next = new Set(excluded);
    for (const item of rows) {
      if (selected) next.delete(keyOf(item));
      else next.add(keyOf(item));
    }
    onExclude?.(next);
  }
  return <div className="gs-rows">
    <div className="gs-actions">
      <input type="search" aria-label="Пошук у вибірці" placeholder="Пошук у вибірці" value={search}
        onChange={(event) => { setSearch(event.target.value); setPage(0); }} />
      <strong>Вибрано {items.length - excluded.size} із {items.length}</strong>
      {onExclude && <><button type="button" className="gs-link" onClick={() => toggle(filtered, true)}>Вибрати всі знайдені</button>
        <button type="button" className="gs-link" onClick={() => toggle(filtered, false)}>Зняти вибір зі знайдених</button></>}
    </div>
    {visible.map((item) => <label className="gs-item" key={keyOf(item)}>
      {onExclude && <input type="checkbox" aria-label={item.sku} checked={!excluded.has(keyOf(item))}
        onChange={(event) => toggle([item], event.target.checked)} />}
      {item.imageUrl && <img loading="lazy" alt="" src={item.imageUrl} />}
      <span><b>{item.title}</b><small>{item.sku} · {item.modificationId ? 'Модифікація' : 'Товар'}{item.brand && ' · ' + item.brand}</small></span>
      <small>{item.hasPhotos ? 'З фото' : 'Без фото'}</small>
    </label>)}
    {!visible.length && <p>Позицій не знайдено.</p>}
    {pages > 1 && <div className="gs-actions"><button type="button" className="gs-link" disabled={index === 0}
      onClick={() => setPage(index - 1)}>Назад</button><span>{index + 1} / {pages}</span>
      <button type="button" className="gs-link" disabled={index + 1 === pages} onClick={() => setPage(index + 1)}>Далі</button></div>}
  </div>;
}

export function SelectionBuilder({ initial, sources, photo, onSaved, onCancel }: {
  initial?: SelectionDetails; sources?: SelectionSummary[]; photo?: { id: string; name: string };
  onSaved: (selection: SelectionSummary) => void; onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? photo?.name ?? (sources?.length === 1 ? sources[0].name + ' · копія' : ''));
  const [mode, setMode] = useState<SelectionMode>(initial?.mode ?? 'fixed');
  const [byFilter, setByFilter] = useState(initial?.mode === 'dynamic');
  const [entries, setEntries] = useState('');
  const [filters, setFilters] = useState<SelectionFilters>(initial?.filters ?? {});
  const [preview, setPreview] = useState<SelectionPreview>();
  const [excluded, setExcluded] = useState(new Set<string>());
  const [choices, setChoices] = useState<Record<string, SelectionTarget>>({});
  const copying = Boolean(sources || photo);
  const source: SelectionSource = sources ? { sourceIds: sources.map((item) => item.id) }
    : photo ? { photoSelectionId: photo.id } : byFilter ? { filters }
      : { entries: entries.split(/\r?\n/u).map((value) => value.trim()).filter(Boolean) };
  function reset() {
    setPreview(undefined);
    setExcluded(new Set());
    setChoices({});
  }
  const inspect = useMutation({ mutationFn: () => api.horoshopSelections.preview({ ...source,
    previewEditId: initial?.mode === 'dynamic' && byFilter ? initial.id : undefined }), onSuccess: (result) => {
    reset();
    setPreview(result);
  } });
  const save = useMutation({
    mutationFn: async () => {
      const selected = (preview?.items || []).filter((item) => !excluded.has(keyOf(item))).map(target);
      const changes: SelectionSource = !preview ? {} : byFilter && mode === 'dynamic'
        ? { filters, exclude: preview?.items.filter((item) => excluded.has(keyOf(item))).map(target) }
        : { targets: [...selected, ...Object.values(choices).map(target)] };
      if (initial) return api.horoshopSelections.update(initial.id, { name, revision: initial.revision, ...changes });
      return api.horoshopSelections.create({ name, mode, ...changes });
    },
    onSuccess: onSaved
  });
  const selectedCount = (preview?.items.length ?? 0) - excluded.size + Object.keys(choices).length;
  return <section className="gs-panel gs-builder">
    <div className="gs-heading"><h2>{initial ? 'Змінити вибірку' : 'Нова вибірка'}</h2>
      <button className="gs-link" type="button" onClick={onCancel} disabled={save.isPending}>Скасувати</button></div>
    <fieldset disabled={inspect.isPending || save.isPending}>
      <div className="gs-actions">
        <label className="gs-grow"><span>Назва вибірки</span><input maxLength={160} placeholder="Наприклад, Новинки грудня"
          value={name} onChange={(event) => setName(event.target.value)} /></label>
        {!initial && !copying && <label><span>Тип вибірки</span><StyledSelect ariaLabel="Тип вибірки" value={mode}
          options={[{ value: 'fixed', label: 'Фіксована' }, { value: 'dynamic', label: 'Динамічна' }]}
          onChange={(value) => { setMode(value as SelectionMode); setByFilter(value === 'dynamic'); reset(); }} /></label>}
      </div>
      {mode === 'dynamic' && <small>Склад оновлюється за фільтрами після синхронізації каталогу. Ручні додавання та виключення зберігаються.</small>}
      {copying ? <p>{sources?.map((item) => item.name).join(' + ') ?? photo?.name}</p> : <>
        {(mode === 'fixed' || initial) && <div className="gs-tabs">
          <button type="button" aria-pressed={!byFilter} onClick={() => { setByFilter(false); reset(); }}>{initial ? 'Додати за списком' : 'Назви та артикули'}</button>
          <button type="button" aria-pressed={byFilter} onClick={() => { setByFilter(true); reset(); }}>{initial?.mode === 'fixed' ? 'Додати за фільтрами' : 'Фільтри каталогу'}</button>
        </div>}
        {byFilter ? <Filters filters={filters} change={(value) => { setFilters(value); reset(); }} />
          : <label><span>Назви та артикули, по одному на рядок</span><textarea rows={4} value={entries}
            onChange={(event) => { setEntries(event.target.value); reset(); }} /></label>}
      </>}
      <div className="gs-actions">
        <button type="button" className="button button--secondary" disabled={!copying && !byFilter && !entries.trim()}
          onClick={() => inspect.mutate()}>{inspect.isPending ? 'Шукаємо…' : 'Переглянути склад'}</button>
        {preview && <span>{preview.productCount} товарів · {preview.modificationCount} модифікацій</span>}
      </div>
      {preview && <>
        {preview.unmatched.length > 0 && <p role="status">Не знайдено, буде пропущено — {preview.unmatched.join(' · ')}</p>}
        {preview.ambiguous.map((entry) => <label key={entry.input}><span>Уточніть збіг для «{entry.input}»</span>
          <StyledSelect ariaLabel={entry.input} value={choices[entry.input] ? keyOf(choices[entry.input]) : ''}
            options={entry.candidates.map((item) => ({ value: keyOf(item), label: item.sku + ' · ' + item.title }))}
            placeholder="Оберіть товар" onChange={(id) => {
              const chosen = entry.candidates.find((item) => keyOf(item) === id);
              if (chosen) setChoices({ ...choices, [entry.input]: chosen });
            }} /></label>)}
        <SelectionRows items={preview.items} excluded={excluded} onExclude={setExcluded} />
      </>}
      {(inspect.error || save.error) && <p role="alert">{(inspect.error || save.error)?.message}</p>}
      <div className="gs-actions">
        <button type="button" className="button button--primary" disabled={!name.trim() ||
          (!preview && !(initial && name !== initial.name && !entries.trim() && (!byFilter || filters === initial.filters))) ||
          (preview && ((!selectedCount && mode === 'fixed') || preview.ambiguous.length !== Object.keys(choices).length || selectedCount > 5000))}
          onClick={() => save.mutate()}>{save.isPending ? 'Зберігаємо…' : 'Зберегти вибірку'}</button>
        {selectedCount > 5000 && <small>Виберіть до 5 000 позицій.</small>}
      </div>
    </fieldset>
  </section>;
}
