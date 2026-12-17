import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { TradeInCatalogOffer, TradeInOffer, TradeInProductGroup } from '../../types/trade-in-calculator';
import { Icon } from '../Icon';
import { StyledSelect } from '../StyledSelect';

const formatter = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 });
export const tradeInMoney = (value: number) => `${formatter.format(value / 100)} ₴`;
export const tradeInStorage = (gb: number) => gb >= 1024 ? `${gb / 1024} ТБ` : `${gb} ГБ`;

function canAdd(offer?: TradeInCatalogOffer): offer is TradeInOffer {
  return offer?.inStock === true && offer.price !== null;
}

function compareOfferPrice(a: TradeInCatalogOffer, b: TradeInCatalogOffer, descending = false) {
  if (a.price === null) return b.price === null ? 0 : 1;
  if (b.price === null) return -1;
  return descending ? b.price - a.price : a.price - b.price;
}

type ThumbnailSize = 96 | 320;

function horoshopThumbnail(imageUrl: string, size: ThumbnailSize) {
  let url;
  try { url = new URL(imageUrl); } catch { return imageUrl; }
  const photo = /^\/content\/images\/(\d+)\/(?:\d+x\d+l\d+[a-z0-9]+\/)?(\d+)(?:_(?:\+|%2b)[\da-f]+)?\.(?:jpe?g|png|webp)$/iu.exec(url.pathname);
  if (url.protocol !== 'https:' || !photo) return imageUrl;
  url.pathname = `/content/images/${photo[1]}/${size}x${size}l80nn0/${photo[2]}.webp`;
  return url.href;
}

export function TradeInProductImage({ imageUrl, alt, thumbnailSize, priority = false }: {
  imageUrl?: string;
  alt: string;
  thumbnailSize?: ThumbnailSize;
  priority?: boolean;
}) {
  const [attempt, setAttempt] = useState<'thumbnail' | 'original' | 'placeholder'>('thumbnail');
  const src = imageUrl && thumbnailSize && attempt === 'thumbnail' ? horoshopThumbnail(imageUrl, thumbnailSize) : imageUrl;
  return src && attempt !== 'placeholder'
    ? <img src={src} alt={alt} decoding="async" loading={priority ? 'eager' : 'lazy'} fetchPriority={priority ? 'high' : undefined}
      onError={() => setAttempt(src === imageUrl ? 'placeholder' : 'original')} />
    : <span className="tic-image-placeholder" aria-label={alt} role="img"><Icon name="phone" size={30} /></span>;
}

export interface ShopFilters {
  search: string;
  brand: string;
  storage: string;
  order: 'popular' | 'newest' | 'price' | 'expensive';
  min: string;
  max: string;
}

export const defaultShopFilters: ShopFilters = {
  search: '', brand: '', storage: '', order: 'popular', min: '', max: ''
};

export function TradeInCatalog({ products, filters, setFilters, credit, onAdd, ready, onPageChange }: {
  products: TradeInProductGroup[];
  filters: ShopFilters;
  setFilters: (filters: ShopFilters) => void;
  credit: number;
  onAdd: (offer: TradeInOffer) => void;
  ready: boolean;
  onPageChange?: () => void;
}) {
  const brands = [...new Set(products.map((product) => product.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'uk'));
  const sizes = [...new Set(products.flatMap((product) => product.offers.map((offer) => offer.storageGb).filter((value) => value !== null)))].sort((a, b) => a - b);
  const terms = filters.search.toLocaleLowerCase('uk').trim().split(/\s+/).filter(Boolean);
  const results = products.flatMap((product) => {
    if (filters.brand && product.brand !== filters.brand) return [];
    const offers = product.offers.filter((offer) => {
      const name = `${product.title} ${offer.title} ${offer.sku} ${product.brand} ${offer.color?.label || ''}`.toLocaleLowerCase('uk');
      return terms.every((term) => name.includes(term))
        && (!filters.storage || offer.storageGb === Number(filters.storage))
        && (!filters.min || (offer.price !== null && offer.price >= Number(filters.min) * 100))
        && (!filters.max || (offer.price !== null && offer.price <= Number(filters.max) * 100));
    }).sort((a, b) => Number(canAdd(b)) - Number(canAdd(a)) || compareOfferPrice(a, b));
    return offers.length ? [{ ...product, offers }] : [];
  }).sort((a, b) => {
    const availability = Number(canAdd(b.offers[0])) - Number(canAdd(a.offers[0]));
    if (availability) return availability;
    if (filters.order === 'price' || filters.order === 'expensive') return compareOfferPrice(a.offers[0], b.offers[0], filters.order === 'expensive');
    if (filters.order === 'newest') return (b.createdAt || '').localeCompare(a.createdAt || '');
    return b.popularity - a.popularity || a.title.localeCompare(b.title, 'uk');
  });
  const change = (patch: Partial<ShopFilters>) => setFilters({ ...filters, ...patch });
  return <>
    <section className="tic-panel tic-filters" aria-label="Фільтри каталогу">
      <div className="tic-filters__top">
        <label className="tic-field"><span>Пошук моделі</span>
          <input value={filters.search} onChange={(event) => change({ search: event.target.value })} placeholder="Модель або артикул" />
        </label>
        <div className="tic-field"><span>Сортування</span>
          <StyledSelect<ShopFilters['order']> ariaLabel="Сортування" value={filters.order} onChange={(order) => change({ order })}
            options={[
              { value: 'popular', label: 'Популярні' }, { value: 'newest', label: 'Спочатку нові' },
              { value: 'price', label: 'Спочатку дешевші' }, { value: 'expensive', label: 'Спочатку дорожчі' }
            ]} />
        </div>
      </div>
      <details>
        <summary>Бренд, пам’ять і ціна</summary>
        <div className="tic-fields tic-fields--filters">
          <div className="tic-field"><span>Бренд</span>
            <StyledSelect ariaLabel="Бренд" value={filters.brand} onChange={(brand) => change({ brand })}
              options={[{ value: '', label: 'Усі бренди' }, ...brands.map((brand) => ({ value: brand, label: brand }))]} />
          </div>
          <div className="tic-field"><span>Пам’ять</span>
            <StyledSelect ariaLabel="Пам’ять" value={filters.storage} onChange={(storage) => change({ storage })}
              options={[{ value: '', label: 'Будь-яка' }, ...sizes.map((gb) => ({ value: String(gb), label: tradeInStorage(gb) }))]} />
          </div>
          <label className="tic-field"><span>Ціна від, ₴</span>
            <input type="number" min={0} value={filters.min} onChange={(event) => change({ min: event.target.value })} />
          </label>
          <label className="tic-field"><span>Ціна до, ₴</span>
            <input type="number" min={0} value={filters.max} onChange={(event) => change({ max: event.target.value })} />
          </label>
        </div>
      </details>
    </section>
    {results.length ? <TradeInProductPages key={JSON.stringify(filters)} products={results} credit={credit}
      onAdd={onAdd} onPageChange={onPageChange} /> : <div className="tic-panel tic-empty">
      <h2>{ready ? 'Нічого не знайдено' : 'Каталог тимчасово недоступний'}</h2>
      <p>{ready ? 'Спробуйте іншу модель або змініть фільтри.' : 'Спробуйте повернутися до вибору трохи пізніше.'}</p>
      {ready && <button className="tic-button" type="button" onClick={() => setFilters(defaultShopFilters)}>Скинути фільтри</button>}
    </div>}
  </>;
}

export function TradeInProductPages({ products, credit, onAdd, onPageChange, accessory = false }: {
  products: TradeInProductGroup[];
  credit: number;
  onAdd: (offer: TradeInOffer) => void;
  onPageChange?: () => void;
  accessory?: boolean;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const id = useId();
  const [columns, setColumns] = useState(2);
  const [page, setPage] = useState(0);
  const pageSize = 5 * columns;
  const lastPage = Math.max(0, Math.ceil(products.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);

  useLayoutEffect(() => {
    const node = grid.current;
    if (!node) return;
    const measure = () => setColumns(Number(getComputedStyle(node).getPropertyValue('--tic-product-columns')) || 2);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  function showPage(next: number) {
    setPage(next);
    grid.current?.focus({ preventScroll: true });
    if (onPageChange) onPageChange();
    else grid.current?.scrollIntoView?.({ block: 'start' });
  }

  return <>
    <div className="tic-product-grid" id={id} ref={grid} tabIndex={-1} role="region"
      aria-label={accessory ? 'Товари з каталогу аксесуарів' : 'Товари з каталогу смартфонів'}>
      {products.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((group, index) =>
        <TradeInProductCard key={group.id} group={group} credit={credit} onAdd={onAdd} accessory={accessory}
          prioritizeImage={index < columns} />
      )}
    </div>
    {lastPage > 0 && <div className="tic-shop-pages">
      {currentPage > 0 && <button className="tic-button" type="button" aria-controls={id}
        onClick={() => showPage(currentPage - 1)}>Попередні товари</button>}
      {currentPage < lastPage && <button className="tic-button" type="button" aria-controls={id}
        onClick={() => showPage(currentPage + 1)}>Завантажити ще</button>}
    </div>}
  </>;
}

const colorKey = (offer: TradeInCatalogOffer) => offer.color?.label.normalize('NFKC').toLocaleLowerCase('uk') || '';

export function TradeInProductCard({ group, onAdd, credit, accessory = false, prioritizeImage = false }: {
  group: TradeInProductGroup;
  onAdd: (offer: TradeInOffer) => void;
  credit: number;
  accessory?: boolean;
  prioritizeImage?: boolean;
}) {
  const titleId = useId();
  const [selection, setSelection] = useState<{ color: string; storage: number | null; offerId?: string }>();
  const initial = group.offers.find(canAdd) || group.offers[0];
  const colors = new Map<string, TradeInCatalogOffer>();
  for (const item of group.offers) {
    const key = colorKey(item);
    const current = colors.get(key);
    if (!current || (!current.color?.hex && (item.color?.hex || (!current.imageUrl && item.imageUrl)))) colors.set(key, item);
  }
  const sizes = [...new Set(group.offers.map((item) => item.storageGb))]
    .sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
  const chosen = selection && colors.has(selection.color) && sizes.includes(selection.storage)
    ? selection : { color: colorKey(initial), storage: initial.storageGb };
  const matches = group.offers.filter((item) => colorKey(item) === chosen.color && item.storageGb === chosen.storage);
  const offer = matches.find((item) => item.id === chosen.offerId) || matches.find(canAdd) || matches[0];
  const displayedOffer = offer
    || group.offers.find((item) => colorKey(item) === chosen.color && item.price !== null)
    || colors.get(chosen.color) || initial;
  const { title, imageUrl, price, oldPrice, sku } = displayedOffer;
  const showColors = group.offers.length > 1 && [...colors.keys()].some(Boolean);
  const showStorage = group.offers.length > 1 && sizes.some((size) => size !== null);

  return <article className="tic-product-card" aria-labelledby={titleId}>
    <div className="tic-product-card__image">
      <TradeInProductImage key={imageUrl} imageUrl={imageUrl} alt="" thumbnailSize={320} priority={prioritizeImage} />
    </div>
    <h2 id={titleId}>{title}</h2>
    {(showColors || showStorage) && <div className="tic-variants">
      {showColors && <fieldset>
        <legend>Колір: {colors.get(chosen.color)?.color?.label || 'Не вказано'}</legend>
        <div className="tic-variants__options">{[...colors].map(([key, item]) => {
          const label = item.color?.label || 'Колір не вказано';
          const available = group.offers.some((candidate) =>
            colorKey(candidate) === key && candidate.storageGb === chosen.storage && candidate.inStock);
          return <button key={key} type="button" className="tic-variant" aria-label={label}
            aria-pressed={chosen.color === key} aria-description={available ? undefined : 'Немає в наявності для цієї пам’яті'}
            data-unavailable={!available}
            title={available ? label : `${label} — немає в наявності для цієї пам’яті`}
            onClick={() => setSelection({ color: key, storage: chosen.storage })}>
            {item.color?.hex ? <span aria-hidden="true" className="tic-variant__swatch" style={{ backgroundColor: item.color.hex }} />
              : item.color && item.imageUrl ? <TradeInProductImage key={item.imageUrl} imageUrl={item.imageUrl} alt="" thumbnailSize={96} />
              : label}
          </button>;
        })}</div>
      </fieldset>}
      {showStorage && <fieldset>
        <legend>Вбудована пам’ять</legend>
        <div className="tic-variants__options">{sizes.map((size) => {
          const label = size !== null ? tradeInStorage(size) : 'Не вказано';
          const available = group.offers.some((candidate) =>
            candidate.storageGb === size && colorKey(candidate) === chosen.color && candidate.inStock);
          return <button key={size ?? 'unknown'} type="button" className="tic-variant" aria-pressed={chosen.storage === size}
            aria-description={available ? undefined : 'Немає в наявності в цьому кольорі'} data-unavailable={!available}
            title={available ? label : `${label} — немає в наявності в цьому кольорі`}
            onClick={() => setSelection({ color: chosen.color, storage: size })}>{label}</button>;
        })}</div>
      </fieldset>}
    </div>}
    {accessory && offer && matches.length > 1 && <div className="tic-field">
      <span>Модифікація</span>
      <StyledSelect inline ariaLabel="Модифікація" value={offer.id} onChange={(offerId) => setSelection({ ...chosen, offerId })}
        options={matches.map((item) => ({
          value: item.id,
          label: `${item.sku} · ${item.title}${item.inStock ? '' : ' · Немає в наявності'}`,
          disabled: !item.inStock
        }))} />
    </div>}
    <p className="tic-product-card__availability" data-unavailable={!offer?.inStock} aria-live="polite">
      {offer?.inStock ? 'В наявності' : 'Немає в наявності'}
    </p>
    <p className="tic-muted">Арт. {sku || '—'}{!accessory && displayedOffer.used ? ' · Вживаний' : ''}</p>
    <p className="tic-product-card__price">
      {price !== null ? tradeInMoney(price) : <small>Ціну уточнюйте</small>}
      {price !== null && oldPrice !== null && oldPrice > price && <del>{tradeInMoney(oldPrice)}</del>}
    </p>
    {!offer && <p className="tic-muted">Дані іншої модифікації{displayedOffer.storageGb !== null
      ? ` · ${tradeInStorage(displayedOffer.storageGb)}` : ''}</p>}
    {!accessory && canAdd(offer) && <p className="tic-product-card__due">
      {offer.price <= credit ? 'Без доплати' : `Доплата ${tradeInMoney(offer.price - credit)}`}
    </p>}
    <button className="tic-button tic-button--primary" type="button" disabled={!canAdd(offer)} onClick={() => {
      if (canAdd(offer)) onAdd(offer);
    }}>
      {accessory ? 'Додати аксесуар' : 'Додати до обміну'}
    </button>
  </article>;
}
