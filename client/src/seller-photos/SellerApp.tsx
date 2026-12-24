import { useEffect, useRef, useState } from 'react';
import AddPhotoAlternateOutlined from '@mui/icons-material/AddPhotoAlternateOutlined';
import AddRounded from '@mui/icons-material/AddRounded';
import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import ChevronLeftRounded from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import CloudUploadRounded from '@mui/icons-material/CloudUploadRounded';
import DeleteOutlineRounded from '@mui/icons-material/DeleteOutlineRounded';
import GridViewRounded from '@mui/icons-material/GridViewRounded';
import PhotoCameraRounded from '@mui/icons-material/PhotoCameraRounded';
import PhotoLibraryRounded from '@mui/icons-material/PhotoLibraryRounded';
import StorefrontRounded from '@mui/icons-material/StorefrontRounded';
import ViewListRounded from '@mui/icons-material/ViewListRounded';
import ZoomOutMapRounded from '@mui/icons-material/ZoomOutMapRounded';
import { ApiError } from '../lib/api-client';
import { sellerLinkApi } from '../lib/api-seller-photos';
import type { SellerSelection } from '../types/seller-photos';
import { Camera } from './Camera';
import { Photo } from './Photo';
import { PhotoSlider } from './PhotoSlider';
import { putDraft, removeDraft, restoreItems, type Draft, type Product } from './drafts';

const setting = 'mt.seller-photos.layout';
const warning = 'Чернетки не вдалося зберегти на телефоні. Завантажте фото перед закриттям сторінки.';
const shutter = <><PhotoCameraRounded />Зробити фото</>;
const message = (error: unknown) => error instanceof Error ? error.message : 'Перевірте з’єднання з інтернетом.';

function Name({ item }: { item: Product }) {
  return <span className="sf-name">
    {!item.name && <small>Артикул</small>}
    <strong>{item.name || item.sku}</strong>
    {item.sku && item.name && <small>Артикул {item.sku}</small>}
  </span>;
}

function frameId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (n, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + n.toString(16).padStart(2, '0')).join('');
}

export function SellerApp({ token }: { token: string }) {
  const [selection, setSelection] = useState<SellerSelection>();
  const [items, setItems] = useState<Product[]>([]);
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [volatile, setVolatile] = useState(false);
  const [layout, setLayout] = useState(() => {
    try { return localStorage.getItem(setting) === 'grid' ? 'grid' : 'list'; } catch { return 'list'; }
  });
  const [screen, setScreen] = useState<'products' | 'detail' | 'camera' | 'gallery'>('products');
  const [index, setIndex] = useState(0);
  const [current, setCurrent] = useState(0);
  const [sending, setSending] = useState<{ index: number; count: number; percent: number } | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  const cameraReturn = useRef<'products' | 'detail'>('products');
  const product = items[index];
  const frame = product?.photos[current];
  const pending = items.flatMap(item => item.photos.filter((photo): photo is Draft => 'file' in photo));
  const covered = items.filter(item => item.photos.length).length;

  useEffect(() => {
    const controller = new AbortController();
    setFailed('');
    async function load() {
      try {
        const result = await sellerLinkApi.selection(token, controller.signal);
        const products = await restoreItems(result.id, result.items).catch(() => {
          setVolatile(true);
          return result.items;
        });
        if (controller.signal.aborted) return;
        setItems(products);
        setSelection(result);
      } catch (e) {
        if (controller.signal.aborted) return;
        if (e instanceof ApiError && e.status === 404 && token) {
          window.location.replace('/seller-photos?missing=1');
          return;
        }
        setFailed(message(e));
      }
    }
    void load();
    return () => controller.abort();
  }, [token, attempt]);

  useEffect(() => {
    if (screen === 'products') window.scrollTo(0, scroll.current);
    else window.scrollTo(0, 0);
  }, [screen]);

  useEffect(() => {
    if (screen !== 'detail') return;
    strip.current?.children[current]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current, screen, index]);

  useEffect(() => {
    if (!volatile || !pending.length) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [volatile, pending.length]);

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setScreen(screen === 'gallery' ? 'detail' : screen === 'camera' ? cameraReturn.current : 'products');
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [screen]);

  if (!selection) return <main className="sf-message">
    <span className="sf-mark">MT</span>
    {failed ? <><h1>Не вдалося відкрити вибірку</h1><p role="alert">{failed}</p>
      <button className="button button--primary" onClick={() => setAttempt(attempt + 1)}>Спробувати ще</button>
    </> : <p role="status">Завантажуємо товари…</p>}
  </main>;

  function open(i: number, target: 'detail' | 'camera' | 'gallery') {
    if (screen === 'products') scroll.current = window.scrollY;
    if (target === 'camera') cameraReturn.current = screen === 'products' ? 'products' : 'detail';
    setIndex(i);
    setCurrent(0);
    setScreen(target);
  }

  function advance(delta: number) {
    const count = product.photos.length;
    if (count) setCurrent((current + delta + count) % count);
  }

  async function add(file: Blob) {
    const draft: Draft = { uploadId: frameId(), selectionId: selection!.id, itemId: product.id, file, capturedAt: Date.now() };
    setNotice('');
    setError('');
    setItems(previous => previous.map(item => item.id === draft.itemId ? { ...item, photos: [...item.photos, draft] } : item));
    await putDraft(draft).catch(() => setVolatile(true));
  }

  async function discard() {
    if (!frame || !('file' in frame) || !window.confirm('Видалити цей кадр із чернеток?')) return;
    setItems(previous => previous.map(item => item.id === product.id
      ? { ...item, photos: item.photos.filter(photo => photo.uploadId !== frame.uploadId) } : item));
    setCurrent(Math.max(0, current - 1));
    if (product.photos.length === 1) setScreen('detail');
    await removeDraft(frame.uploadId).catch(() => setVolatile(true));
  }

  async function upload() {
    if (sending || !pending.length) return;
    setNotice('');
    setError('');
    let completed = 0;
    let sentBytes = 0;
    const totalBytes = pending.reduce((sum, draft) => sum + draft.file.size, 0);
    try {
      for (const draft of pending) {
        const progress = (loaded: number) => setSending({
          index: completed + 1, count: pending.length,
          // Only confirmation from the server completes the last frame.
          percent: Math.min(99, Math.floor((sentBytes + loaded) / totalBytes * 100))
        });
        progress(0);
        const photo = await sellerLinkApi.upload(token, draft.itemId, draft.uploadId, draft.file, progress);
        sentBytes += draft.file.size;
        setItems(previous => previous.map(item => item.id === draft.itemId ? {
          ...item, photos: item.photos.map(existing => existing.uploadId === draft.uploadId ? photo : existing)
        } : item));
        completed++;
        await removeDraft(draft.uploadId).catch(() => setVolatile(true));
      }
      setNotice(`Завантажено фото: ${completed}.`);
    } catch (err) {
      setError(`${message(err)} Залишилося завантажити: ${pending.length - completed}.`);
    } finally {
      setSending(null);
    }
  }

  const counter = product.photos.length;
  const slider = frame && <PhotoSlider key={product.id + ':' + counter} product={product} token={token}
    current={current} select={setCurrent} expand={screen === 'detail' ? () => setScreen('gallery') : undefined} />;

  if (screen === 'camera') return <Camera product={product} token={token} add={add}
    done={() => { setCurrent(Math.max(0, counter - 1)); setScreen(cameraReturn.current); }}
    inspect={i => { setCurrent(i); setScreen('detail'); }} />;

  if (screen === 'gallery' && frame) return <div className="sf-gallery">
    <div className="sf-toolbar">
      <button aria-label="Закрити повноекранний перегляд" onClick={() => setScreen('detail')}><CloseRounded /></button>
      <div><strong>{product.name || product.sku}</strong><small>{current + 1} із {counter}</small></div>
      {'file' in frame ? <button aria-label="Видалити кадр" onClick={discard}><DeleteOutlineRounded /></button> : <span />}
    </div>
    <div className="sf-full">{slider}</div>
    {counter > 1 && <nav><button aria-label="Попереднє фото" onClick={() => advance(-1)}><ChevronLeftRounded /></button>
      <button aria-label="Наступне фото" onClick={() => advance(1)}><ChevronRightRounded /></button></nav>}
  </div>;

  if (screen === 'detail') return <main className="sf-app sf-detail">
    <div className="sf-toolbar">
      <button onClick={() => setScreen('products')} aria-label="Назад до товарів"><ArrowBackRounded /></button>
      <strong>Товар {index + 1} із {items.length}</strong>
      {frame && 'file' in frame ? <button className="sf-danger" aria-label="Видалити кадр" onClick={discard}><DeleteOutlineRounded /></button> : <span />}
    </div>
    <section className="sf-detail-body">
      <div className="sf-row"><Name item={product} />
        <div className="sf-pager">
          <button disabled={!index} aria-label="Попередній товар" onClick={() => open(index - 1, 'detail')}><ChevronLeftRounded /></button>
          <button disabled={index + 1 === items.length} aria-label="Наступний товар" onClick={() => open(index + 1, 'detail')}><ChevronRightRounded /></button>
        </div>
      </div>
      {frame ? <div className="sf-preview">
        {slider}
        <span className="sf-expand"><ZoomOutMapRounded /></span>
        <span className="sf-badge">{current + 1} / {counter}</span>
      </div> : <button className="sf-preview" aria-label="Додати перше фото" onClick={() => open(index, 'camera')}>
        <AddPhotoAlternateOutlined />
      </button>}
      <div className="sf-strip" ref={strip}>
        {product.photos.map((photo, i) => <button key={photo.uploadId} aria-pressed={i === current} onClick={() => setCurrent(i)}>
          <Photo frame={photo} token={token} alt={`Кадр ${i + 1}`} />
        </button>)}
        {counter < 30 && <button className="sf-more" aria-label="Додати фото" onClick={() => open(index, 'camera')}><AddRounded /></button>}
      </div>
      {frame && <span className="sf-state">{'file' in frame ? 'Ще не завантажено' : 'Завантажено на сервер'}</span>}
    </section>
    <footer>
      <button className="button button--primary" disabled={counter >= 30} onClick={() => open(index, 'camera')}>{shutter}</button>
      <button className="button button--secondary" onClick={() => setScreen('products')}>До списку товарів</button>
    </footer>
  </main>;

  return <main className="sf-app">
    <header className="sf-brand">
      <b><span className="sf-mark">MT</span>Mobile Trend</b>
      {selection.store && <span><StorefrontRounded />{selection.store}</span>}
    </header>
    <div className="sf-head">
      <div className="sf-row"><h1>Фото товарів</h1>
        <div className="sf-toggle" role="group" aria-label="Вигляд товарів">
          {['list', 'grid'].map(mode => <button key={mode} aria-label={mode === 'list' ? 'Список' : 'Сітка'}
            aria-pressed={layout === mode} onClick={() => {
              setLayout(mode);
              try { localStorage.setItem(setting, mode); } catch { /* Private browsing */ }
            }}>{mode === 'list' ? <ViewListRounded /> : <GridViewRounded />}</button>)}
        </div>
      </div>
      <div className="sf-coverage">Товарів із фото <b>{covered} із {items.length}</b>
        <progress value={covered} max={items.length} /></div>
    </div>
    <section className={`sf-items sf-${layout}`} aria-label="Товари" aria-busy={!!sending}>
      {items.map((item, i) => {
        const count = item.photos.length;
        return <article key={item.id}>
          <button className="sf-card" aria-label={`Оглянути ${item.name || item.sku}`} disabled={!!sending} onClick={() => open(i, 'detail')}><Name item={item} /></button>
          <button className="sf-thumb" disabled={!!sending} aria-label={count ? `Галерея ${item.name || item.sku}` : `Відкрити ${item.name || item.sku}`}
            onClick={() => open(i, count ? 'gallery' : 'detail')}>
            {count ? <><Photo frame={item.photos[0]} token={token} alt="" />
              <span className="sf-badge"><PhotoLibraryRounded />{count}</span>
              {item.photos.every(photo => !('file' in photo)) && <CheckCircleRounded className="sf-check" />}
            </> : <AddPhotoAlternateOutlined />}
          </button>
          <button className="button sf-shoot" disabled={!!sending || count >= 30} onClick={() => open(i, 'camera')}>
            {count >= 30 ? 'Додано 30 фото' : shutter}
          </button>
        </article>;
      })}
    </section>
    <footer>
      {notice && <p role="status">{notice}</p>}
      {volatile && !!pending.length && <p role="alert">{warning}</p>}
      {error && <p role="alert">{error}</p>}
      <button className="button button--primary sf-upload" aria-busy={!!sending} disabled={!!sending || !pending.length} onClick={upload}>
        <span className="sf-upload-fill" aria-hidden="true"
          style={{ transform: `scaleX(${sending ? sending.percent / 100 : notice ? 1 : 0})` }} />
        <CloudUploadRounded />{sending ? `Завантаження · ${sending.index} із ${sending.count}` : 'Завантажити фото'}
        {sending ? <b>{sending.percent}%</b> : pending.length > 0 && <b>{pending.length}</b>}
      </button>
    </footer>
  </main>;
}
