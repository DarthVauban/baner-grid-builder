import { useRef, useState, type KeyboardEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../components/Icon';
import { CatalogImageLightbox } from '../components/CatalogImageLightbox';
import { useConfirmDialog } from '../dialogs/ConfirmDialogContext';
import { api } from '../lib/api';
import { useToast } from '../toast/ToastContext';
import type { OwnedSellerSelection, SellerProduct, SellerSelectionSummary } from '../types/seller-photos';
import { emptyRow, hasProduct, lengthError, maxProducts, pasteProducts } from './table';
import './workspace.css';

const libraryKey = ['seller-photos'];
const photoFilters = [
  { id: 'all', label: 'Усі' },
  { id: 'photos', label: 'З фото' },
  { id: 'empty', label: 'Порожні' }
] as const;
const date = (value: string) => new Date(value).toLocaleString('uk-UA', { dateStyle: 'short', timeStyle: 'short' });
const selectionName = (store: string) => store || 'Без назви точки';
const searchText = (value: string) => value.trim().replace(/\s+/g, ' ').replace(/[’ʼ]/g, "'").toLocaleLowerCase('uk-UA');

function CreateSelection({ saved, changed }: {
  saved: (selection: OwnedSellerSelection) => void;
  changed: () => void;
}) {
  const [store, setStore] = useState('');
  const [rows, setRows] = useState<SellerProduct[]>([emptyRow()]);
  const [bulk, setBulk] = useState<SellerProduct[] | null>(null);
  const filled = rows.filter(hasProduct);
  const additions = bulk?.filter(hasProduct) ?? [];
  const remaining = maxProducts - filled.length;
  const [error, setError] = useState('');
  const create = useMutation({ mutationFn: api.sellerPhotos.create, onSuccess: saved });

  function updateProducts(next: SellerProduct[]) {
    setError('');
    if (!bulk) return setRows(next);
    if (next.length < remaining && hasProduct(next[next.length - 1])) next.push(emptyRow());
    setBulk(next);
  }

  function moveInColumn(event: KeyboardEvent<HTMLInputElement>, index: number, field: keyof SellerProduct) {
    if (event.nativeEvent.isComposing || !['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const up = event.key === 'ArrowUp' || (event.key === 'Enter' && event.shiftKey);
    const row = event.currentTarget.closest('tbody')?.rows[index + (up ? -1 : 1)];
    row?.querySelector<HTMLInputElement>(`[data-field="${field}"]`)?.focus();
  }

  function cell(index: number, field: keyof SellerProduct) {
    const active = bulk ?? rows;
    const isSku = field === 'sku';
    return <input data-field={field} aria-label={`${isSku ? 'Артикул' : 'Назва товару'} ${index + 1}`}
      value={active[index][field]} maxLength={isSku ? 100 : 200}
      placeholder={bulk ? undefined : isSku ? 'MX432' : 'AirPods Max'}
      autoFocus={!!bulk && !index && isSku} autoComplete="off"
      onFocus={bulk ? event => event.target.select() : undefined}
      onKeyDown={bulk ? event => moveInColumn(event, index, field) : undefined}
      onChange={event => {
        const next = [...active];
        next[index] = { ...next[index], [field]: event.target.value };
        updateProducts(next);
      }}
      onPaste={event => {
        const text = event.clipboardData.getData('text/plain');
        if (!text || (!bulk && !/[\r\n\t]/.test(text))) return;
        event.preventDefault();
        const result = pasteProducts(active, text, index, field, bulk ? remaining : maxProducts);
        if (result.error) return setError(result.error);
        updateProducts(result.rows);
        changed();
      }} />;
  }

  return <form className="sp-panel" onChange={changed} onSubmit={event => {
    event.preventDefault();
    if (create.isPending || bulk) return;
    const items = filled.map(({ name, sku }) => ({ name: name.trim(), sku: sku.trim() }));
    if (!items.length) return setError('Вкажіть назву або артикул хоча б одного товару.');
    if (items.some(item => item.name.length > 200 || item.sku.length > 100)) {
      return setError(lengthError);
    }
    setError('');
    create.mutate({ store: store.trim(), items });
  }}>
    <h2>Нова вибірка</h2>
    <label>Торгова точка
      <input value={store} maxLength={160} placeholder="Наприклад, Львів · ТРЦ Forum" onChange={e => setStore(e.target.value)} />
    </label>
    <div>
      <div className="sp-actions">
        <h3>Товари · {filled.length} із {maxProducts}</h3>
        {!bulk && <button type="button" className="button button--secondary button--small" disabled={!remaining}
          onClick={() => { setBulk(Array.from({ length: Math.min(6, remaining) }, emptyRow)); setError(''); }}>
          <Icon name="copy" size={17} />Вставити таблицю</button>}
      </div>
      <p>Достатньо назви або артикулу. Порожні рядки пропускаються.</p>
    </div>
    {bulk ? <div className="sp-share sp-bulk">
      <div>
        <h3>Масова вставка</h3>
        <p>Заповнюйте комірки вручну або вставте стовпець з Excel чи Google Таблиць. Щоб вставити обидва стовпці, почніть з артикулу.</p>
      </div>
      <div className="sp-table-editor">
        <table aria-label="Масова вставка">
          <thead><tr><th scope="col">Артикул</th><th scope="col">Назва товару</th></tr></thead>
          <tbody>{bulk.map((_, i) => <tr key={i}>
            <td>{cell(i, 'sku')}</td><td>{cell(i, 'name')}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="sp-actions">
        <button type="button" className="button button--primary" disabled={!additions.length} onClick={() => {
          setRows([...filled, ...additions]);
          setBulk(null);
          setError('');
          changed();
        }}>Додати до вибірки · {additions.length}</button>
        <button type="button" className="button button--secondary" onClick={() => { setBulk(null); setError(''); }}>Скасувати</button>
      </div>
    </div> : <>
      <div className="sp-rows">
        <div className="sp-row"><b>Артикул</b><b>Назва товару</b></div>
        {rows.map((_, index) => <div key={index} className="sp-row">
          {cell(index, 'sku')}{cell(index, 'name')}
          <button className="icon-button" type="button" aria-label={`Прибрати рядок ${index + 1}`}
            onClick={() => setRows(rows.length === 1 ? [emptyRow()] : rows.filter((_, i) => index !== i))}>
            <Icon name="delete" size={18} />
          </button>
        </div>)}
      </div>
      <div className="sp-actions">
        <button type="button" className="button button--secondary" disabled={rows.length >= maxProducts}
          onClick={() => setRows([...rows, emptyRow()])}><Icon name="add" />Додати товар</button>
        <button className="button button--primary" disabled={create.isPending}>
          <Icon name="link" />{create.isPending ? 'Збереження…' : 'Зберегти й отримати посилання'}
        </button>
      </div>
      {(error || create.error) && <p role="alert">{error || create.error?.message}</p>}
    </>}
  </form>;
}

function Collection({ id, saved, removed }: {
  id: string;
  saved: (selection: OwnedSellerSelection) => void;
  removed: (id: string) => void;
}) {
  const confirm = useConfirmDialog();
  const { showToast } = useToast();
  const client = useQueryClient();
  const [viewer, setViewer] = useState<{ itemId: string; index: number } | null>(null);
  const detail = useQuery({
    queryKey: [...libraryKey, id], queryFn: ({ signal }) => api.sellerPhotos.detail(id, signal), refetchInterval: 20_000
  });
  const sharing = useMutation({
    mutationFn: (active: boolean) => api.sellerPhotos.sharing(id, active), onSuccess: saved
  });
  const deletion = useMutation({
    mutationFn: () => api.sellerPhotos.remove(id),
    onSuccess: () => {
      removed(id);
      showToast('Вибірку видалено.');
    }
  });
  const selection = detail.data;
  if (!selection) return <div className="sp-panel">{detail.isLoading ? 'Завантажуємо…' : detail.error?.message}</div>;
  const url = selection.sharePath && new URL(selection.sharePath, window.location.origin).href;
  const viewed = viewer && selection.items.find(item => item.id === viewer.itemId);
  return <section className="sp-panel">
    <div className="sp-actions">
      <h2>{selectionName(selection.store)}</h2>
      <div className="sp-actions">
        <button type="button" className="button button--secondary button--small"
          onClick={() => void client.invalidateQueries({ queryKey: libraryKey })}>
          <Icon name="refresh" size={17} />Оновити</button>
        <button type="button" className="button button--danger button--small" disabled={sharing.isPending || deletion.isPending}
          onClick={async () => {
            if (await confirm({
              title: 'Видалити вибірку?',
              message: `Вибірку «${selection.store || date(selection.createdAt)}» та всі її фото буде видалено назавжди. Посилання для продавця показуватиме сторінку 404.`,
              confirmLabel: 'Видалити', tone: 'danger'
            })) deletion.mutate();
          }}><Icon name="delete" size={17} />Видалити вибірку</button>
      </div>
    </div>
    {deletion.error && <p role="alert">{deletion.error.message}</p>}
    <div className="sp-share">
      {url && <>
        <label>Посилання для продавця<input readOnly onFocus={e => e.target.select()} value={url} /></label>
        <p>Кожен, хто має посилання, може переглядати й додавати фото цієї вибірки без входу.</p>
      </>}
      <div className="sp-actions">
        {url && <button type="button" className="button button--primary" onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            showToast('Посилання скопійовано.');
          } catch {
            showToast('Виділіть посилання і скопіюйте вручну.', 'error');
          }
        }}><Icon name="copy" />Копіювати посилання</button>}
        <button className="button button--secondary" disabled={sharing.isPending || deletion.isPending} onClick={async () => {
          if (url && !await confirm({ title: 'Вимкнути посилання?', message: 'Продавці втратять доступ. Завантажені фото залишаться тут. Старе посилання не відновиться.', confirmLabel: 'Вимкнути' })) return;
          sharing.mutate(!url);
        }}>{url ? 'Вимкнути посилання' : 'Створити нове посилання'}</button>
      </div>
      {sharing.error && <p role="alert">{sharing.error.message}</p>}
    </div>
    <h3>Товарів із фото · {selection.items.filter(item => item.photos.length).length} із {selection.items.length}</h3>
    {selection.items.map(item => <div className="sp-received" key={item.id}>
      <strong>{item.name || item.sku}</strong>
      {item.sku && item.name && <span>Артикул {item.sku}</span>}
      {item.photos.length === 0 ? <p>Очікуємо фото</p> : <div className="sp-files">
        {item.photos.map((photo, index) => <figure key={photo.id}>
          <button type="button" className="sp-open-photo" aria-haspopup="dialog"
            onClick={() => setViewer({ itemId: item.id, index })}>
            <img loading="lazy" alt={`${item.name || item.sku} · фото ${index + 1}`} src={api.sellerPhotos.file(photo.id)} />
          </button>
          <figcaption>{(['webp','png'] as const).map(format =>
            <a key={format} className="button button--secondary button--small" href={api.sellerPhotos.file(photo.id, format)}
              download={`${item.name || item.sku}-${index + 1}.${format}`}>
              <Icon name="download" size={15} />{format === 'png' ? 'PNG' : 'WebP'}
            </a>)}</figcaption>
        </figure>)}
      </div>}
    </div>)}
    {viewer && viewed && <CatalogImageLightbox
      images={viewed.photos.map((photo, index) => ({
        url: api.sellerPhotos.file(photo.id), alt: `${viewed.name || viewed.sku} · фото ${index + 1}`
      }))}
      index={viewer.index} onIndexChange={index => setViewer({ ...viewer, index })} onClose={() => setViewer(null)}
    />}
  </section>;
}

export default function SellerPhotosPage() {
  const client = useQueryClient();
  const [selected, setSelected] = useState('');
  const [dirty, setDirty] = useState(false);
  const [search, setSearch] = useState('');
  const [photoFilter, setPhotoFilter] = useState<(typeof photoFilters)[number]['id']>('all');
  const searchInput = useRef<HTMLInputElement>(null);
  const library = useQuery({ queryKey: libraryKey, queryFn: ({ signal }) => api.sellerPhotos.list(signal), refetchInterval: 20_000 });
  const confirm = useConfirmDialog();
  const query = searchText(search);
  const matches = (item: SellerSelectionSummary | OwnedSellerSelection) => searchText(selectionName(item.store)).includes(query);
  const all = library.data ?? [];
  const matched = query ? all.filter(matches) : all;
  const groups = {
    all: matched,
    photos: matched.filter(item => item.photoCount > 0),
    empty: matched.filter(item => item.photoCount === 0)
  };
  const visible = groups[photoFilter];

  function saved(selection: OwnedSellerSelection) {
    client.setQueryData([...libraryKey, selection.id], selection);
    void client.invalidateQueries({ queryKey: libraryKey });
    if (!selected) {
      if (!matches(selection)) setSearch('');
      if (photoFilter === 'photos') setPhotoFilter('all');
    }
    setDirty(false);
    setSelected(selection.id);
  }

  function removed(id: string) {
    client.removeQueries({ queryKey: [...libraryKey, id] });
    client.setQueryData<SellerSelectionSummary[]>(libraryKey, list => list?.filter(item => item.id !== id));
    void client.invalidateQueries({ queryKey: libraryKey, exact: true });
    setSelected(current => current === id ? '' : current);
  }

  return <div className="sp-workspace">
    <header className="page-heading">
      <p className="eyebrow">Робочий простір</p>
      <h1>Фото від продавців</h1>
      <p>Створіть список без прив’язки до каталогу й надішліть посилання продавцю. Отримані фото з’являться у вибірці.</p>
    </header>
    <div className="sp-columns">
      <aside className="sp-panel">
        <div className="sp-actions">
          <h2>Мої вибірки</h2>
          {selected && <button type="button" className="button button--primary button--small" onClick={() => setSelected('')}>
            <Icon name="add" size={17} />Нова</button>}
        </div>
        <div className="sp-search">
          <Icon name="search" size={18} />
          <input ref={searchInput} type="search" aria-label="Пошук вибірок за назвою" placeholder="Пошук за назвою"
            value={search} onChange={event => setSearch(event.target.value)} />
          {search && <button type="button" className="icon-button" aria-label="Очистити пошук"
            onClick={() => { setSearch(''); searchInput.current?.focus(); }}>
            <Icon name="close" size={17} />
          </button>}
        </div>
        <div className="segmented sp-photo-filter" role="group" aria-label="Вибірки за наявністю фото">
          {photoFilters.map(({ id, label }) => <button key={id} type="button"
            className={photoFilter === id ? 'active' : ''} aria-pressed={photoFilter === id}
            onClick={() => setPhotoFilter(id)}>
            {label}{library.data && <span>{groups[id].length}</span>}
          </button>)}
        </div>
        {library.isLoading && <p>Завантажуємо…</p>}
        {library.error && <p role="alert">{library.error.message}</p>}
        {library.data?.length === 0 && <p>Тут будуть збережені списки товарів.</p>}
        {all.length > 0 && !visible.length && <p role="status">
          {!matched.length ? 'Вибірок із такою назвою не знайдено.'
            : photoFilter === 'photos' ? 'Вибірок із фото немає.' : 'Порожніх вибірок немає.'}
        </p>}
        <div className="sp-saved">{visible.map(item => <button type="button" key={item.id}
          aria-pressed={item.id === selected} onClick={async () => {
            if (dirty && !await confirm({ title: 'Відкрити вибірку?', message: 'Незбережені зміни буде втрачено.', confirmLabel: 'Відкрити' })) return;
            setDirty(false);
            setSelected(item.id);
          }}>
          <strong>{selectionName(item.store)}</strong>
          <span>{date(item.createdAt)}{!item.active && ' · Посилання вимкнено'}</span>
          <span>Товарів із фото {item.covered} із {item.itemCount} · Фото {item.photoCount}</span>
        </button>)}</div>
      </aside>
      {selected ? <Collection key={selected} id={selected} saved={saved} removed={removed} /> : <CreateSelection saved={saved} changed={() => setDirty(true)} />}
    </div>
  </div>;
}
