import { useState, type ClipboardEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../components/Icon';
import { useConfirmDialog } from '../dialogs/ConfirmDialogContext';
import { api } from '../lib/api';
import { useToast } from '../toast/ToastContext';
import type { OwnedSellerSelection, SellerProduct } from '../types/seller-photos';
import './workspace.css';

const libraryKey = ['seller-photos'];
const emptyRow = () => ({ name: '', sku: '' });
const date = (value: string) => new Date(value).toLocaleString('uk-UA', { dateStyle: 'short', timeStyle: 'short' });

function CreateSelection({ saved, changed }: {
  saved: (selection: OwnedSellerSelection) => void;
  changed: () => void;
}) {
  const [store, setStore] = useState('');
  const [rows, setRows] = useState<SellerProduct[]>([emptyRow()]);
  const [error, setError] = useState('');
  const create = useMutation({ mutationFn: api.sellerPhotos.create, onSuccess: saved });

  function paste(event: ClipboardEvent<HTMLInputElement>, index: number, field: keyof SellerProduct) {
    const text = event.clipboardData.getData('text/plain').replace(/\r/g, '').replace(/\n+$/, '');
    if (!/[\n\t]/.test(text)) return;
    event.preventDefault();
    const cells = text.split('\n').filter(line => line.trim()).map(line => line.split('\t'));
    if (cells.some(line => line.length > 2) || index + cells.length > 300) {
      setError('Вставте до 300 рядків і двох колонок — назву та артикул.');
      return;
    }
    const next = [...rows];
    cells.forEach(([first, second], i) => {
      next[index + i] = second === undefined
        ? { ...(next[index + i] ?? emptyRow()), [field]: first.trim() }
        : { name: first.trim(), sku: second.trim() };
    });
    setError('');
    changed();
    setRows(next);
  }

  return <form className="sp-panel" onChange={changed} onSubmit={event => {
    event.preventDefault();
    if (create.isPending) return;
    const items = rows.map(({ name, sku }) => ({ name: name.trim(), sku: sku.trim() })).filter(item => item.name || item.sku);
    if (!items.length) return setError('Вкажіть назву або артикул хоча б одного товару.');
    if (items.some(item => item.name.length > 200 || item.sku.length > 100)) {
      return setError('Максимальна довжина назви — 200 символів, артикулу — 100.');
    }
    setError('');
    create.mutate({ store: store.trim(), items });
  }}>
    <h2>Нова вибірка</h2>
    <label>Торгова точка
      <input value={store} maxLength={160} placeholder="Наприклад, Львів · ТРЦ Forum" onChange={e => setStore(e.target.value)} />
    </label>
    <div>
      <h3>Товари</h3>
      <p>Достатньо назви або артикулу. Можна вставити дві колонки з таблиці. Порожні рядки пропускаються.</p>
    </div>
    <div className="sp-rows">
      <div className="sp-row"><b>Назва товару</b><b>Артикул</b></div>
      {rows.map((row, index) => <div key={index} className="sp-row">
        {(['name', 'sku'] as const).map(field => <input key={field}
          aria-label={`${field === 'name' ? 'Назва товару' : 'Артикул'} ${index + 1}`}
          placeholder={field === 'name' ? 'AirPods Max' : 'MX432'} value={row[field]}
          maxLength={field === 'name' ? 200 : 100} onPaste={e => paste(e, index, field)}
          onChange={e => setRows(rows.map((item, i) => index === i ? { ...item, [field]: e.target.value } : item))} />)}
        <button className="icon-button" type="button" aria-label={`Прибрати рядок ${index + 1}`}
          onClick={() => setRows(rows.length === 1 ? [emptyRow()] : rows.filter((_, i) => index !== i))}>
          <Icon name="delete" size={18} />
        </button>
      </div>)}
    </div>
    <div className="sp-actions">
      <button type="button" className="button button--secondary" disabled={rows.length >= 300}
        onClick={() => setRows([...rows, emptyRow()])}><Icon name="add" />Додати товар</button>
      <button className="button button--primary" disabled={create.isPending}>
        <Icon name="link" />{create.isPending ? 'Збереження…' : 'Зберегти й отримати посилання'}
      </button>
    </div>
    {(error || create.error) && <p role="alert">{error || create.error?.message}</p>}
  </form>;
}

function Collection({ id, saved }: { id: string; saved: (selection: OwnedSellerSelection) => void }) {
  const confirm = useConfirmDialog();
  const { showToast } = useToast();
  const detail = useQuery({
    queryKey: [...libraryKey, id], queryFn: ({ signal }) => api.sellerPhotos.detail(id, signal), refetchInterval: 20_000
  });
  const sharing = useMutation({
    mutationFn: (active: boolean) => api.sellerPhotos.sharing(id, active), onSuccess: saved
  });
  const selection = detail.data;
  if (!selection) return <div className="sp-panel">{detail.isLoading ? 'Завантажуємо…' : detail.error?.message}</div>;
  const url = selection.sharePath && new URL(selection.sharePath, window.location.origin).href;
  return <section className="sp-panel">
    <div className="sp-actions">
      <h2>{selection.store || 'Без назви точки'}</h2>
      <button type="button" className="button button--secondary button--small" onClick={() => void detail.refetch()}>
        <Icon name="refresh" size={17} />Оновити</button>
    </div>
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
        <button className="button button--secondary" disabled={sharing.isPending} onClick={async () => {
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
          <a target="_blank" rel="noreferrer" href={api.sellerPhotos.file(photo.id)}>
            <img loading="lazy" alt={`${item.name || item.sku} · фото ${index + 1}`} src={api.sellerPhotos.file(photo.id)} />
          </a>
          <a className="button button--secondary button--small" href={api.sellerPhotos.file(photo.id)}
            download={`${item.name || item.sku}-${index + 1}.webp`}><Icon name="download" size={17} />WebP</a>
        </figure>)}
      </div>}
    </div>)}
  </section>;
}

export default function SellerPhotosPage() {
  const client = useQueryClient();
  const [selected, setSelected] = useState('');
  const [dirty, setDirty] = useState(false);
  const library = useQuery({ queryKey: libraryKey, queryFn: ({ signal }) => api.sellerPhotos.list(signal), refetchInterval: 20_000 });
  const confirm = useConfirmDialog();
  function saved(selection: OwnedSellerSelection) {
    client.setQueryData([...libraryKey, selection.id], selection);
    void client.invalidateQueries({ queryKey: libraryKey });
    setDirty(false);
    setSelected(selection.id);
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
        {library.isLoading && <p>Завантажуємо…</p>}
        {library.error && <p role="alert">{library.error.message}</p>}
        {library.data?.length === 0 && <p>Тут будуть збережені списки товарів.</p>}
        <div className="sp-saved">{library.data?.map(item => <button type="button" key={item.id}
          aria-pressed={item.id === selected} onClick={async () => {
            if (dirty && !await confirm({ title: 'Відкрити вибірку?', message: 'Незбережені зміни буде втрачено.', confirmLabel: 'Відкрити' })) return;
            setDirty(false);
            setSelected(item.id);
          }}>
          <strong>{item.store || 'Без назви точки'}</strong>
          <span>{date(item.createdAt)}{!item.active && ' · Посилання вимкнено'}</span>
          <span>Товарів із фото {item.covered} із {item.itemCount} · Фото {item.photoCount}</span>
        </button>)}</div>
      </aside>
      {selected ? <Collection key={selected} id={selected} saved={saved} /> : <CreateSelection saved={saved} changed={() => setDirty(true)} />}
    </div>
  </div>;
}
