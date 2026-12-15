import { useState } from 'react';
import type { TradeInOffer, TradeInProductGroup } from '../../types/trade-in-calculator';
import { Icon } from '../Icon';
import { StyledSelect } from '../StyledSelect';

const formatter = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 });
export const tradeInMoney = (value: number) => `${formatter.format(value / 100)} ₴`;
export const tradeInStorage = (gb: number) => gb >= 1024 ? `${gb / 1024} ТБ` : `${gb} ГБ`;

export function TradeInProductImage({ imageUrl, alt }: { imageUrl?: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  return imageUrl && !failed
    ? <img src={imageUrl} alt={alt} onError={() => setFailed(true)} loading="lazy" />
    : <span className="tic-image-placeholder" aria-label={alt} role="img"><Icon name="phone" size={30} /></span>;
}

export interface ShopFilters {
  search: string;
  kind: 'all' | 'new' | 'used';
  brand: string;
  storage: string;
  order: 'popular' | 'newest' | 'price' | 'expensive';
  noSurcharge: boolean;
  min: string;
  max: string;
}

export const defaultShopFilters: ShopFilters = {
  search: '', kind: 'all', brand: '', storage: '', order: 'popular', noSurcharge: false, min: '', max: ''
};

export function TradeInCatalog({ products, filters, setFilters, credit, select, ready }: {
  products: TradeInProductGroup[];
  filters: ShopFilters;
  setFilters: (filters: ShopFilters) => void;
  credit: number;
  select: (product: TradeInProductGroup) => void;
  ready: boolean;
}) {
  const [limit, setLimit] = useState(12);
  const brands = [...new Set(products.map((product) => product.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'uk'));
  const sizes = [...new Set(products.flatMap((product) => product.offers.map((offer) => offer.storageGb).filter((value) => value !== null)))].sort((a, b) => a - b);
  const terms = filters.search.toLocaleLowerCase('uk').trim().split(/\s+/).filter(Boolean);
  const results = products.flatMap((product) => {
    if (filters.brand && product.brand !== filters.brand) return [];
    const offers = product.offers.filter((offer) => {
      const name = `${product.title} ${offer.title} ${offer.sku} ${product.brand}`.toLocaleLowerCase('uk');
      return terms.every((term) => name.includes(term))
        && (filters.kind === 'all' || offer.used === (filters.kind === 'used'))
        && (!filters.storage || offer.storageGb === Number(filters.storage))
        && (!filters.noSurcharge || offer.price <= credit)
        && (!filters.min || offer.price >= Number(filters.min) * 100)
        && (!filters.max || offer.price <= Number(filters.max) * 100);
    }).sort((a, b) => a.price - b.price);
    return offers.length ? [{ ...product, offers }] : [];
  }).sort((a, b) => {
    if (filters.order === 'price') return a.offers[0].price - b.offers[0].price;
    if (filters.order === 'expensive') return b.offers[0].price - a.offers[0].price;
    if (filters.order === 'newest') return (b.createdAt || '').localeCompare(a.createdAt || '');
    return b.popularity - a.popularity || a.title.localeCompare(b.title, 'uk');
  });
  const change = (patch: Partial<ShopFilters>) => {
    setFilters({ ...filters, ...patch });
    setLimit(12);
  };
  const reset = () => {
    setFilters(defaultShopFilters);
    setLimit(12);
  };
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
      <div className="tic-chips" aria-label="Стан смартфона">
        {(['all', 'new', 'used'] as const).map((kind) =>
          <button className="tic-chip" key={kind} type="button" aria-pressed={filters.kind === kind}
            onClick={() => change({ kind })}>{{ all: 'Усі', new: 'Нові', used: 'Вживані' }[kind]}</button>)}
        <button className="tic-chip" type="button" aria-pressed={filters.noSurcharge}
          onClick={() => change({ noSurcharge: !filters.noSurcharge })}>Без доплати</button>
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
    {results.length ? <div className="tic-product-grid">
      {results.slice(0, limit).map((product) => {
        const offer = product.offers[0];
        return <button type="button" className="tic-product-card" key={product.id} onClick={() => select(product)}>
          <div className="tic-product-card__image">
            <TradeInProductImage key={offer.imageUrl} imageUrl={offer.imageUrl} alt="" />
            <span className="tic-badge">{offer.used ? 'Вживаний' : 'Новий'}</span>
          </div>
          <strong>{product.title}</strong>
          <span>{product.offers.length > 1 ? `Варіантів: ${product.offers.length}` : offer.sku}</span>
          <b>{product.offers.length > 1 ? 'від ' : ''}{tradeInMoney(offer.price)}</b>
          <span className="tic-green">{offer.price <= credit ? 'Без доплати' : `Доплата ${product.offers.length > 1 ? 'від ' : ''}${tradeInMoney(offer.price - credit)}`}</span>
        </button>;
      })}
    </div> : <div className="tic-panel tic-empty">
      <h2>{ready ? 'Нічого не знайдено' : 'Каталог тимчасово недоступний'}</h2>
      <p>{ready ? 'Спробуйте іншу модель або змініть фільтри.' : 'Спробуйте повернутися до вибору трохи пізніше.'}</p>
      {ready && <button className="tic-button" type="button" onClick={reset}>Скинути фільтри</button>}
    </div>}
    {limit < results.length && <button className="tic-button" type="button" onClick={() => setLimit(limit + 12)}>Показати ще</button>}
  </>;
}

export function TradeInOfferPicker({ group, onAdd, credit, accessory = false }: {
  group: TradeInProductGroup;
  onAdd: (offer: TradeInOffer) => void;
  credit: number;
  accessory?: boolean;
}) {
  const [offerId, setOfferId] = useState(group.offers[0].id);
  const offer = group.offers.find((item) => item.id === offerId) || group.offers[0];
  return <article className={`tic-panel tic-offer${accessory ? ' tic-offer--accessory' : ''}`}>
    <div className="tic-offer__image"><TradeInProductImage key={offer.imageUrl} imageUrl={offer.imageUrl} alt={offer.title} /></div>
    <div className="tic-offer__body">
      <h2>{accessory ? group.title : 'Модифікація'}</h2>
      {group.offers.length > 1 ? <div className="tic-field"><span>Варіант товару</span>
        <StyledSelect ariaLabel="Варіант товару" value={offer.id} onChange={setOfferId}
          options={group.offers.map((item) => ({ value: item.id, label: `${item.title} · ${item.sku} · ${tradeInMoney(item.price)}` }))} />
      </div> : <p>{offer.title}</p>}
      <p className="tic-muted">Артикул {offer.sku}</p>
      <p className="tic-offer__price">{tradeInMoney(offer.price)}
        {offer.oldPrice && offer.oldPrice > offer.price && <del>{tradeInMoney(offer.oldPrice)}</del>}
      </p>
      {!accessory && <p className="tic-green">{offer.price <= credit
        ? `Після додавання залишиться ${tradeInMoney(credit - offer.price)}`
        : `Попередня доплата за цей смартфон ${tradeInMoney(offer.price - credit)}`}</p>}
      <button className="tic-button tic-button--primary" type="button" onClick={() => onAdd(offer)}>
        {accessory ? 'Додати аксесуар' : 'Додати до обміну'}
      </button>
    </div>
  </article>;
}
