import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { HoroshopCatalogSyncProgress } from '../../components/HoroshopCatalogSyncProgress';
import { HoroshopProductSearchDialog } from '../../components/HoroshopProductSearchDialog';
import { Icon } from '../../components/Icon';
import { ModalDialog } from '../../components/ModalDialog';
import { StyledSelect } from '../../components/StyledSelect';
import { api } from '../../lib/api';
import { SelectionPicker } from '../selections/SelectionPicker';
import { useToast } from '../../toast/ToastContext';
import type { FeedResolution } from '../../types/horoshop-feeds';
import type { DescriptionBlockSettings, ProductFieldFilters, ProductFieldOperation, ProductFieldProduct } from '../../types/horoshop-product-fields';
import { statusLabels } from '../feeds/FeedOperationRows';
import { DescriptionBlockPreview, DescriptionBlockSettingsDialog } from './DescriptionBlockSettingsDialog';
import '../../styles/horoshop-popularity.css';
import '../../styles/horoshop-feeds.css';
import './product-fields.css';

const emptyFilters: ProductFieldFilters = { search: '', stickerIds: [], condition: null };
const catalogKey = ['horoshop-product-fields-catalog'];
const descriptionBlockKey = ['horoshop-product-fields-description-block'];
const historyKey = ['horoshop-product-fields-history'];
const operationKey = (id: string) => ['horoshop-product-fields-operation', id];
const maximumSelection = 5000;
const allConditions = 'any';
const conditionPrefix = 'condition:';
const itemLabels = {
  pending: 'Очікує', writing: 'Перевіряємо запис', succeeded: 'Підтверджено', unchanged: 'Без змін',
  failed: 'Не підтверджено', conflict: 'Конфлікт', cancelled: 'Не записано'
};
const descriptionBlockLabels = {
  updated: 'Оновлено', unchanged: 'Без змін', skipped: 'Пропущено', failed: 'Не підтверджено'
};
const completedStatuses = ['succeeded', 'unchanged', 'failed', 'conflict', 'cancelled'] as const;
const number = (value: number) => value.toLocaleString('uk-UA');
const date = (value: string) => new Date(value).toLocaleString('uk-UA');
const active = (status?: string) => status === 'queued' || status === 'running';
const conditionLabel = (value: string | null) => value || 'Не вказано';
type Display = 'catalog' | 'preview' | 'progress' | 'result' | 'history';
type ChangeInput = { productIds: string[]; condition: string } | { productIds: string[]; descriptionBlock: true };

function conditionSummary(offers: Array<{ condition: string | null }>) {
  const values = [...new Set(offers.map((offer) => conditionLabel(offer.condition)))];
  return values.length > 1 ? 'Різний у модифікацій' : values[0] ?? '—';
}

function includesDescriptionBlock(item: ProductFieldOperation['items'][number], settings: DescriptionBlockSettings) {
  const offers = item.resolvedTarget ?? item.target;
  const key = (value: string | null) => (value ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('uk-UA');
  const used = key(settings.usedCondition);
  return offers.length > 0 && offers.every((offer) => key(offer.condition) === used);
}

function OperationRows({ operation, showResults = false }: { operation: ProductFieldOperation; showResults?: boolean }) {
  const { items, descriptionBlockSettings } = operation;
  const descriptionOnly = operation.mode === 'description_block';
  const showBlock = descriptionOnly || Boolean(descriptionBlockSettings?.enabled);
  const [limit, setLimit] = useState(50);
  return <>
    <div className="hp-table-wrap">
      <table>
        <thead><tr><th>Товар</th>
          {descriptionOnly ? <th>Стан товару</th> : <><th>Було</th><th>Має стати</th></>}
          {showResults && !descriptionOnly && <th>Фактичний стан</th>}
          {showBlock && <th>Блок в описі</th>}
          {showResults && <th>Результат</th>}
        </tr></thead>
        <tbody>{items.slice(0, limit).map((item) => {
          const before = item.resolvedBefore ?? item.before;
          const target = item.resolvedTarget ?? item.target;
          const targets = new Map(target.map((offer) => [offer.article, offer]));
          const observed = new Map(item.observed?.map((offer) => [offer.article, offer]));
          return <tr key={item.id}>
            <td>
              <strong>{item.title}</strong><small>{item.article}</small>
              <details className="hf-offers">
                <summary>За артикулами ({item.articles.length})</summary>
                {before.map((offer) => {
                  const targetOffer = targets.get(offer.article);
                  const observedOffer = observed.get(offer.article);
                  return <div key={offer.article}>
                    <strong>{offer.article}</strong>
                    <small>{descriptionOnly ? 'Стан' : 'Було'}: {conditionLabel(offer.condition)}</small>
                    {!descriptionOnly && targetOffer && <small>Має стати: {conditionLabel(targetOffer.condition)}</small>}
                    {!descriptionOnly && observedOffer && <small>Фактичний стан: {conditionLabel(observedOffer.condition)}</small>}
                  </div>;
                })}
              </details>
            </td>
            <td>{conditionSummary(before)}</td>
            {!descriptionOnly && <td><strong>{conditionSummary(target)}</strong></td>}
            {showResults && !descriptionOnly && <td>{conditionSummary(item.observed ?? [])}</td>}
            {showBlock && <td>
              {showResults ? <>
                {item.descriptionBlockStatus ? descriptionBlockLabels[item.descriptionBlockStatus] : '—'}
                {item.descriptionBlockMessage && <small>{item.descriptionBlockMessage}</small>}
              </> : descriptionBlockSettings &&
                (includesDescriptionBlock(item, descriptionBlockSettings) ? 'Додати або оновити' : 'Прибрати, якщо є')}
            </td>}
            {showResults && <td><span className={`hp-item-status is-${item.status}`}>{itemLabels[item.status]}</span>
              {item.message && item.message !== item.descriptionBlockMessage && <small>{item.message}</small>}
            </td>}
          </tr>;
        })}</tbody>
      </table>
    </div>
    {items.length > limit && <button className="button button--secondary hp-show-more" type="button"
      onClick={() => setLimit((current) => current + 50)}>Показати ще 50</button>}
  </>;
}

export function HoroshopProductFieldsPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [filters, setFilters] = useState<ProductFieldFilters>(emptyFilters);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allFiltered, setAllFiltered] = useState(false);
  const [listIds, setListIds] = useState<string[] | null>(null);
  const [resolution, setResolution] = useState<FeedResolution | null>(null);
  const [resolved, setResolved] = useState<Record<string, string>>({});
  const [searchText, setSearchText] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [descriptionSettingsOpen, setDescriptionSettingsOpen] = useState(false);
  const [searchDraft, setSearchDraft] = useState('');
  const [stickerSearch, setStickerSearch] = useState('');
  const stickerRef = useRef<HTMLDetailsElement>(null);
  const [actionScope, setActionScope] = useState<'bulk' | ProductFieldProduct | null>(null);
  const [condition, setCondition] = useState('');
  const [display, setDisplay] = useState<Display>('catalog');
  const [draft, setDraft] = useState<ProductFieldOperation | null>(null);
  const [operationId, setOperationId] = useState('');
  const [pendingPreview, setPendingPreview] = useState<ChangeInput | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const catalog = useQuery({
    queryKey: [...catalogKey, filters, page, pageSize, listIds],
    queryFn: ({ signal }) => listIds === null ? api.horoshopProductFields.catalog(filters, page, pageSize, signal)
      : api.horoshopProductFields.catalogSelection(listIds, filters, page, pageSize, signal),
    placeholderData: (previous) => previous,
    refetchInterval: (query) => query.state.data?.integration.status === 'syncing'
      || query.state.data?.integration.latestRun?.status === 'running' ? 2_000 : false
  });
  const history = useQuery({
    queryKey: historyKey,
    queryFn: ({ signal }) => api.horoshopProductFields.history(signal),
    enabled: display === 'history', refetchOnMount: 'always',
    refetchInterval: (query) => query.state.data?.some((item) => active(item.status)) ? 2_000 : false
  });
  const operationQuery = useQuery({
    queryKey: operationKey(operationId),
    queryFn: ({ signal }) => api.horoshopProductFields.operation(operationId, signal),
    enabled: Boolean(operationId) && display !== 'preview',
    refetchInterval: (query) => active(query.state.data?.status) ? 1_500 : false
  });
  const operation = operationQuery.data ?? draft;
  const previewBlockSettings = operation?.descriptionBlockSettings;
  const operationFinished = operation && !active(operation.status) && operation.status !== 'draft';
  const operationDisplay = display === 'progress' && operationFinished ? 'result' : display;
  const data = catalog.data;
  const integration = data?.integration;
  const descriptionSettings = useQuery({
    queryKey: descriptionBlockKey,
    queryFn: ({ signal }) => api.horoshopProductFields.descriptionBlockSettings(signal),
    enabled: Boolean(integration?.configured)
  });
  const descriptionPreview = pendingPreview !== null && 'descriptionBlock' in pendingPreview;
  const syncing = integration?.status === 'syncing' || integration?.latestRun?.status === 'running';
  const canSelect = !busy && !catalog.isFetching && !catalog.isError && !syncing && integration?.status === 'connected';
  const pageItems = data?.items ?? [];
  const total = data?.total ?? 0;
  const pageCount = data?.pageCount || 1;
  const pageSelected = pageItems.length > 0 && pageItems.every((item) => selected.has(item.id));
  const somePageSelected = pageItems.some((item) => selected.has(item.id));
  const stickerOptions = data?.stickers ?? [];
  const conditionOptions = (data?.conditionOptions ?? []).filter((value) => value.trim());
  const visibleStickers = stickerOptions.filter((item) => item.title.toLocaleLowerCase('uk-UA')
    .includes(stickerSearch.trim().toLocaleLowerCase('uk-UA')));
  const selectedStickerLabels = stickerOptions.filter((item) => filters.stickerIds.includes(item.id)).map((item) => item.title);
  const single = actionScope && actionScope !== 'bulk' ? actionScope : null;
  const actionCount = single ? 1 : selected.size;
  const done = operation ? completedStatuses.reduce((total, status) => total + (operation.counts[status] ?? 0), 0) : 0;

  useEffect(() => {
    const current = operationQuery.data;
    if (!current || active(current.status) || current.status === 'draft') return;
    void queryClient.invalidateQueries({ queryKey: catalogKey });
    void queryClient.invalidateQueries({ queryKey: historyKey });
  }, [operationQuery.data, queryClient]);

  useEffect(() => {
    if (listIds === null || catalog.isPlaceholderData || !data?.matchingProductIds) return;
    const matching = new Set(data.matchingProductIds);
    setSelected((current) => [...current].every((id) => matching.has(id)) ? current
      : new Set([...current].filter((id) => matching.has(id))));
  }, [listIds, catalog.isPlaceholderData, data?.matchingProductIds]);

  useEffect(() => {
    function closeOutside(event: Event) {
      if (stickerRef.current?.open && !stickerRef.current.contains(event.target as Node)) {
        stickerRef.current.open = false;
      }
    }
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
    };
  }, []);

  const fail = (value: unknown) => setError(value instanceof Error ? value.message : 'Не вдалося виконати операцію.');

  function clearSelection() {
    setSelected(new Set());
    setAllFiltered(false);
  }

  function changeFilters(change: Partial<ProductFieldFilters>) {
    setFilters((current) => ({ ...current, ...change }));
    setPage(1);
    clearSelection();
    setResolution(null);
    setResolved({});
    setError('');
  }

  function toggleSelection(ids: string[], checked: boolean) {
    setAllFiltered(false);
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function selectAll() {
    if (allFiltered) {
      clearSelection();
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api.horoshopProductFields.select(filters, listIds ?? undefined);
      setSelected(new Set(result.productIds));
      setAllFiltered(true);
    } catch (value) { fail(value); } finally { setBusy(false); }
  }

  function openSearch() {
    setSearchDraft(searchText);
    setSearchOpen(true);
    setError('');
  }

  async function search() {
    const value = searchDraft.trim();
    const entries = value.split(/\r?\n/u).map((entry) => entry.trim()).filter(Boolean);
    if (entries.length < 2) {
      setSearchText(value);
      setListIds(null);
      changeFilters({ search: value });
      setSearchOpen(false);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api.horoshopProductFields.resolve(entries);
      const ids = result.matched.map((item) => item.productId);
      changeFilters({ search: '' });
      setSearchText(value);
      setResolution(result);
      setListIds(ids);
      setSelected(new Set(ids));
      setSearchOpen(false);
    } catch (value) { fail(value); } finally { setBusy(false); }
  }

  function openAction(scope: ProductFieldProduct | 'bulk') {
    setActionScope(scope);
    setCondition('');
    setError('');
  }

  async function prepare(input: ChangeInput) {
    setPendingPreview(input);
    setActionScope(null);
    setDraft(null);
    setOperationId('');
    setDisplay('preview');
    setBusy(true);
    setError('');
    try {
      const result = 'descriptionBlock' in input
        ? await api.horoshopProductFields.previewDescriptionBlock(input.productIds)
        : await api.horoshopProductFields.preview(input.productIds, input.condition);
      setDraft(result);
      setOperationId(result.id);
    } catch (value) { fail(value); } finally { setBusy(false); }
  }

  async function apply() {
    if (!operation || operation.status !== 'draft') return;
    setBusy(true);
    setError('');
    try {
      const result = await api.horoshopProductFields.apply(operation.id);
      queryClient.setQueryData(operationKey(result.id), result);
      setDraft(result);
      setOperationId(result.id);
      setDisplay('progress');
      void queryClient.invalidateQueries({ queryKey: historyKey });
      void queryClient.invalidateQueries({ queryKey: operationKey(result.id) });
    } catch (value) { fail(value); } finally { setBusy(false); }
  }

  async function sync() {
    setBusy(true);
    setError('');
    try {
      const result = await api.horoshopProductFields.sync();
      clearSelection();
      showToast(result.started ? 'Синхронізацію каталогу запущено.' : 'Каталог уже синхронізується або зайнятий іншою операцією.', result.started ? 'success' : 'error');
      await queryClient.invalidateQueries({ queryKey: catalogKey });
    } catch (value) { fail(value); } finally { setBusy(false); }
  }

  function go(next: Display) {
    setError('');
    setDisplay(next);
  }

  async function saveDescriptionSettings(settings: DescriptionBlockSettings) {
    await queryClient.cancelQueries({ queryKey: descriptionBlockKey });
    const saved = await api.horoshopProductFields.saveDescriptionBlockSettings(settings);
    queryClient.setQueryData(descriptionBlockKey, saved);
    setDescriptionSettingsOpen(false);
    showToast('Налаштування блока збережено.', 'success');
  }

  return <div className="hp-page hf-page product-fields-page">
    <header className="hp-heading">
      <div><p className="eyebrow">Інструменти / Хорошоп</p><h1>Службові поля товарів</h1><p>Переглядайте та змінюйте стан товарів у каталозі Хорошопа.</p></div>
      <div className="hp-heading-actions">
        <button className="button button--secondary" type="button" disabled={busy || !integration?.configured}
          onClick={() => setDescriptionSettingsOpen(true)}>Блок стану в описі</button>
        <button className="button button--secondary" type="button" disabled={busy} onClick={() => go('history')}>Історія змін</button>
        <button className="button button--secondary" type="button" disabled={busy || syncing || !integration?.configured}
          onClick={() => void sync()}><Icon name="refresh" size={16} />{syncing ? 'Синхронізуємо…' : 'Оновити каталог'}</button>
      </div>
    </header>
    {catalog.isLoading && <div className="hp-panel hp-center">Завантажуємо каталог…</div>}
    {catalog.isError && <div className="hf-error" role="alert">Не вдалося завантажити каталог. <button className="hp-link" type="button" onClick={() => void catalog.refetch()}>Повторити</button></div>}
    {integration && !integration.configured && <section className="hp-panel hp-empty">
      <h2>Підключіть магазин Хорошоп</h2><p>Інструмент використовує спільний каталог магазину.</p>
      <Link to="/admin/integrations" className="button button--primary">Налаштування інтеграції</Link>
    </section>}
    {integration?.configured && <>
      <div className="hp-status"><span className="hp-status-dot" />{syncing ? 'Каталог синхронізується' : 'Магазин підключено'} · {number(integration.counts?.products ?? total)} товарів
        {integration.lastSyncAt && <> · Синхронізовано {date(integration.lastSyncAt)}</>}
      </div>
      {(syncing || integration.status === 'error') && <HoroshopCatalogSyncProgress integration={integration} />}
      <nav className="hp-tabs" aria-label="Розділи інструмента">
        <button className={display === 'history' ? '' : 'is-active'} type="button" disabled={busy} onClick={() => go('catalog')}>Каталог</button>
        <button className={display === 'history' ? 'is-active' : ''} type="button" disabled={busy} onClick={() => go('history')}>Історія операцій</button>
      </nav>
      {error && !actionScope && !searchOpen && <div className="hf-error" role="alert">{error}</div>}

      {display === 'catalog' && <SelectionPicker tool="fields" disabled={busy} onProducts={({ articles, productIds }) => {
        changeFilters(emptyFilters);
        setSearchText(articles.join('\n'));
        setListIds(productIds);
        setSelected(new Set(productIds));
      }} />}
      {display === 'catalog' && <section className="hp-panel" aria-label="Каталог товарів">
        <div className="hp-filters product-fields-filters">
          <div className="hp-search hp-filter-field">
            <span>Назва або артикул</span>
            <button className="hp-search-trigger" type="button" aria-label="Назва або артикул" disabled={busy} onClick={openSearch}>
              <span>{listIds === null ? searchText || 'Введіть назву або артикул' : `Список із ${searchText.split(/\r?\n/u).length} значень`}</span><Icon name="chevronRight" size={16} />
            </button>
          </div>
          <details ref={stickerRef} className="hp-brand-filter" onToggle={(event) => { if (!event.currentTarget.open) setStickerSearch(''); }}
            onKeyDown={(event) => { if (event.key === 'Escape' && event.currentTarget.open) { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); } }}>
            <summary><span>Стікери</span><strong>{selectedStickerLabels.join(', ') || 'Будь-які стікери'}<Icon name="chevronRight" size={16} /></strong></summary>
            <div>
              <input className="hp-brand-search" type="search" aria-label="Пошук стікера" disabled={busy} placeholder="Знайти стікер"
                value={stickerSearch} onChange={(event) => setStickerSearch(event.target.value)} />
              {visibleStickers.map((sticker) => <label key={sticker.id}>
                <input type="checkbox" disabled={busy} checked={filters.stickerIds.includes(sticker.id)} onChange={(event) => changeFilters({
                  stickerIds: event.target.checked ? [...filters.stickerIds, sticker.id] : filters.stickerIds.filter((id) => id !== sticker.id)
                })} />{sticker.title}
              </label>)}
              {!visibleStickers.length && <p>Стікерів не знайдено.</p>}
              {filters.stickerIds.length > 0 && <button type="button" disabled={busy} onClick={() => changeFilters({ stickerIds: [] })}>Очистити</button>}
            </div>
          </details>
          <label><span>Стан товару</span>
            <StyledSelect ariaLabel="Стан товару" disabled={busy} value={filters.condition === null ? allConditions : `${conditionPrefix}${filters.condition}`}
              options={[{ value: allConditions, label: 'Будь-який стан' }, { value: conditionPrefix, label: 'Не вказано' },
                ...conditionOptions.map((value) => ({ value: `${conditionPrefix}${value}`, label: value }))]}
              onChange={(value) => changeFilters({ condition: value === allConditions ? null : value.slice(conditionPrefix.length) })} />
          </label>
        </div>

        {listIds !== null && <div className="hp-paste-action"><span>Вибірка зі списку: {listIds.length} товарів.</span><div>
          <button className="button button--secondary" type="button" disabled={busy} onClick={openSearch}>Редагувати список</button>
          <button className="button button--secondary" type="button" disabled={busy} onClick={() => {
            setListIds(null); setSearchText(''); changeFilters({ search: '' });
          }}>Очистити вибірку</button>
        </div></div>}
        {resolution && <div className="hp-resolution" aria-live="polite">
          <strong>Знайдено товарів: {resolution.matched.length}</strong>
          {resolution.unmatched.length > 0 && <p>Не знайдено: {resolution.unmatched.join(', ')}</p>}
          {resolution.ambiguous.map((entry) => <div key={entry.input}>
            <span>«{entry.input}» — кілька збігів:</span>
            {entry.candidates.map((item) => <button className="button button--secondary" type="button" key={item.productId}
              disabled={busy || Boolean(resolved[entry.input])} onClick={() => {
                setResolved((current) => ({ ...current, [entry.input]: item.productId }));
                setListIds((current) => [...new Set([...(current ?? []), item.productId])]);
                toggleSelection([item.productId], true);
              }}>{item.title} · {item.sku}{resolved[entry.input] === item.productId ? ' ✓' : ''}</button>)}
          </div>)}
        </div>}

        <div className="hp-selection" role="region" aria-label="Дії з вибіркою">
          <strong>{selected.size ? `${number(selected.size)} товарів вибрано` : 'Виберіть товари для масової дії'}</strong>
          <div>
            {selected.size > 0 && <button type="button" disabled={busy} onClick={clearSelection}>Зняти вибір</button>}
            <button type="button" disabled={!canSelect || !total || total > maximumSelection} onClick={() => void selectAll()}>
              {allFiltered ? 'Вибрано всі за фільтром' : `Вибрати всі ${number(total)} за фільтром`}
            </button>
            {descriptionSettings.data?.enabled && <button className="button button--secondary" type="button"
              disabled={!canSelect || !selected.size || selected.size > maximumSelection}
              onClick={() => void prepare({ productIds: [...selected], descriptionBlock: true })}>Оновити блок в описі</button>}
            <button className="button button--primary" type="button" disabled={!canSelect || !selected.size || selected.size > maximumSelection}
              onClick={() => openAction('bulk')}>Масова дія</button>
          </div>
        </div>
        <div className="hp-list-meta"><strong>Товари · {number(total)}</strong><span>Один рядок = товар з усіма модифікаціями</span></div>
        {catalog.isFetching && <p className="hp-updating" role="status">Оновлюємо список…</p>}
        {!catalog.isFetching && !pageItems.length && <p className="hp-center">За цими умовами товарів не знайдено.</p>}
        {!catalog.isPlaceholderData && <div className="hp-table-wrap"><table>
          <thead><tr>
            <th><input type="checkbox" aria-label="Вибрати товари на сторінці" disabled={!canSelect || !pageItems.length} checked={pageSelected}
              ref={(element) => { if (element) element.indeterminate = somePageSelected && !pageSelected; }}
              onChange={(event) => toggleSelection(pageItems.map((item) => item.id), event.target.checked)} /></th>
            <th>Товар</th><th>Стікери</th><th>Стан товару</th><th>Дія</th>
          </tr></thead>
          <tbody>{pageItems.map((product) => <tr key={product.id}>
            <td><input type="checkbox" aria-label={`Вибрати ${product.sku}`} disabled={!canSelect} checked={selected.has(product.id)}
              onChange={(event) => toggleSelection([product.id], event.target.checked)} /></td>
            <td><div className="hp-product">
              {product.imageUrl ? <img src={product.imageUrl} alt="" loading="lazy" /> : <span><Icon name="productCard" size={18} /></span>}
              <div><strong>{product.title}</strong><small>{product.sku} · Модифікацій: {product.modifications.length || 1}</small></div>
            </div></td>
            <td>{product.stickers.map((sticker) => sticker.title).join(', ') || '—'}</td>
            <td>
              {conditionSummary(product.modifications.length ? product.modifications : [product])}
              {product.modifications.length > 0 && <details className="hf-offers">
                <summary>За артикулами</summary>
                {product.modifications.map((offer) => <small key={offer.sku}>{offer.sku} · {conditionLabel(offer.condition)}</small>)}
              </details>}
            </td>
            <td><button className="hp-link" type="button" disabled={!canSelect} onClick={() => openAction(product)}>Змінити</button></td>
          </tr>)}</tbody>
        </table></div>}
        <div className="hp-pager"><span>Сторінка {page} із {pageCount}</span><div>
          <StyledSelect ariaLabel="Товарів на сторінці" disabled={busy} compact value={pageSize}
            options={[10, 25, 50, 100].map((value) => ({ value, label: String(value) }))} onChange={(value) => { setPageSize(value); setPage(1); }} />
          <button className="button button--secondary" type="button" disabled={busy || page <= 1 || catalog.isFetching} onClick={() => setPage((value) => value - 1)}>Назад</button>
          <button className="button button--secondary" type="button" disabled={busy || page >= pageCount || catalog.isFetching} onClick={() => setPage((value) => value + 1)}>Далі</button>
        </div></div>
      </section>}

      {display === 'preview' && <section className="hp-panel hp-operation" aria-label="Перегляд майбутніх змін">
        <div className="hp-section-head"><div><h2>Перевірте зміни</h2>
          <p>{descriptionPreview ? 'Перегляньте зміни блока в українських описах вибраних товарів.' : 'Перегляньте поточний і новий стан для кожної модифікації.'}</p>
        </div>
          <button className="button button--secondary" type="button" disabled={busy} onClick={() => go('catalog')}>Повернутися</button>
        </div>
        {busy && !operation && <p className="hp-center" role="status">Готуємо перегляд змін…</p>}
        {!busy && !operation && error && pendingPreview && <button className="button button--secondary" type="button"
          onClick={() => void prepare(pendingPreview)}>Повторити підготовку</button>}
        {operation && <>
          <div className="hp-summary"><div><small>Товарів</small><strong>{number(operation.total)}</strong></div>
            <div><small>Артикулів</small><strong>{number(operation.items.reduce((count, item) => count + item.articles.length, 0))}</strong></div>
            {operation.mode !== 'description_block' && <div><small>Новий стан товару</small><strong>{operation.condition}</strong></div>}
          </div>
          {previewBlockSettings?.enabled && operation.items.some((item) => includesDescriptionBlock(item, previewBlockSettings)) &&
            <DescriptionBlockPreview settings={previewBlockSettings} />}
          <OperationRows key={operation.id} operation={operation} />
          <div className="hp-actions"><button className="button button--primary" type="button" disabled={busy || operation.status !== 'draft'}
            onClick={() => void apply()}>{busy ? 'Запускаємо…' : 'Застосувати зміни'}</button></div>
        </>}
      </section>}

      {operationDisplay === 'progress' && operation && <section className="hp-panel hp-operation">
        <div className="hp-section-head"><div><h2>Застосовуємо зміни</h2><p>Операція {operation.id.slice(0, 8)}</p></div>
          <span className="hp-item-status is-running">{statusLabels[operation.status]}</span></div>
        <div className="hp-progress" role="progressbar" aria-label="Прогрес операції" aria-valuenow={done} aria-valuemin={0} aria-valuemax={operation.total}>
          <span style={{ width: `${operation.total ? Math.round(done / operation.total * 100) : 0}%` }} />
        </div>
        <p>{number(done)} з {number(operation.total)} завершено · {number(operation.counts.writing ?? 0)} перевіряється після запису</p>
        <button className="button button--secondary" type="button" onClick={() => go('history')}>До історії</button>
      </section>}
      {(display === 'progress' || display === 'result') && operationQuery.isError && <div className="hf-error" role="alert">
        Не вдалося оновити стан операції. <button className="hp-link" type="button" onClick={() => void operationQuery.refetch()}>Повторити</button>
      </div>}
      {(display === 'progress' || display === 'result') && !operation && !operationQuery.isError && <p className="hp-center">Завантажуємо операцію…</p>}
      {operationDisplay === 'result' && operation && <section className="hp-panel hp-operation">
        <div className="hp-section-head"><div>
          <h2>{operation.status === 'conflict' ? 'Дані товарів змінилися' : 'Результат операції'}</h2>
          <p>{statusLabels[operation.status]} · {number(operation.total)} товарів · {date(operation.createdAt)}</p>
        </div><span className={`hp-item-status is-${operation.status}`}>{statusLabels[operation.status]}</span></div>
        {operation.errorMessage && <p className="hf-error" role="alert">{operation.errorMessage}</p>}
        <OperationRows key={operation.id} operation={operation} showResults />
        <div className="hp-actions">
          <button className="button button--secondary" type="button" onClick={() => go('history')}>До історії</button>
          <button className="button button--primary" type="button" onClick={() => go('catalog')}>До каталогу</button>
        </div>
      </section>}
      {display === 'history' && <section className="hp-panel">
        <div className="hp-section-head"><div><h2>Історія операцій</h2></div>
          <button className="button button--secondary" type="button" onClick={() => void history.refetch()}>Оновити історію</button>
        </div>
        {history.isLoading && <p className="hp-center">Завантажуємо історію…</p>}
        {history.isError && <p className="hf-error" role="alert">Не вдалося завантажити історію. <button className="hp-link" type="button" onClick={() => void history.refetch()}>Повторити</button></p>}
        {!history.isLoading && !history.isError && !history.data?.length && <p className="hp-center">Підтверджених операцій ще немає.</p>}
        {history.data?.length ? <div className="hp-table-wrap"><table>
          <thead><tr><th>Дата</th><th>Зміна</th><th>Підтверджено</th><th>Статус</th><th>Деталі</th></tr></thead>
          <tbody>{history.data.map((item) => <tr key={item.id}>
            <td>{date(item.createdAt)}</td><td>{item.mode === 'description_block' ? 'Блок в описі' : item.condition}</td><td>{number(item.confirmed)} із {number(item.total)}</td>
            <td><span className={`hp-item-status is-${item.status}`}>{statusLabels[item.status]}</span></td>
            <td><button className="hp-link" type="button" onClick={() => {
              setDraft(null); setOperationId(item.id); go(active(item.status) ? 'progress' : 'result');
            }}>Деталі</button></td>
          </tr>)}</tbody>
        </table></div> : null}
      </section>}
    </>}

    {descriptionSettingsOpen && (descriptionSettings.data
      ? <DescriptionBlockSettingsDialog settings={descriptionSettings.data} conditionOptions={conditionOptions}
        onSave={saveDescriptionSettings} onClose={() => setDescriptionSettingsOpen(false)} />
      : <ModalDialog ariaLabelledBy="product-fields-description-loading" eyebrow="Службові поля товарів"
        title="Блок стану в описі" onClose={() => setDescriptionSettingsOpen(false)}>
        {descriptionSettings.isError
          ? <div className="hf-error" role="alert">Не вдалося завантажити налаштування. <button className="hp-link" type="button"
            onClick={() => void descriptionSettings.refetch()}>Повторити</button></div>
          : <p role="status">Завантажуємо налаштування…</p>}
      </ModalDialog>)}

    {searchOpen && <HoroshopProductSearchDialog title="Пошук за назвою або артикулом"
      description="Введіть одне значення або вставте список із таблиці — по одному значенню на рядок." value={searchDraft}
      errorMessage={error} onValueChange={(value) => { setSearchDraft(value); setError(''); }} placeholder="Назви або артикули"
      busy={busy} confirmLabel={searchDraft.trim().includes('\n') ? 'Створити вибірку зі списку' : 'Застосувати пошук'}
      onConfirm={() => void search()} onClose={() => setSearchOpen(false)} />}
    {actionScope && <ModalDialog ariaLabelledBy="product-fields-action-title" eyebrow="Службові поля товарів"
      title={single ? 'Змінити стан товару' : 'Масова дія'} className="hf-bulk-action" onClose={() => setActionScope(null)} closeDisabled={busy}
      footer={<>
        <button className="button button--secondary" type="button" disabled={busy} onClick={() => setActionScope(null)}>Скасувати</button>
        <button className="button button--primary" type="button" disabled={busy || !actionCount || !conditionOptions.includes(condition)} onClick={() => void prepare({
          productIds: single ? [single.id] : [...selected], condition
        })}>Перевірити зміни</button>
      </>}>
      <p className="hf-bulk-action-count">{number(actionCount)} товарів вибрано</p>
      {single && <div className="hp-drawer-product"><strong>{single.title}</strong><small>{single.sku} · Модифікацій: {single.modifications.length || 1}</small></div>}
      <div className="hf-actions"><label><span>Новий стан товару</span>
        <StyledSelect ariaLabel="Новий стан товару" disabled={busy} value={condition} placeholder="Оберіть стан"
          options={conditionOptions.map((value) => ({ value, label: value }))} onChange={setCondition} />
      </label></div>
      {error && <p className="hf-error" role="alert">{error}</p>}
      <p className="hp-note">Зміна стосується всіх модифікацій вибраних товарів.</p>
    </ModalDialog>}
  </div>;
}
