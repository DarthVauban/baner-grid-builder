import { useState } from 'react';
import type { TradeInAccessoryCategory } from '../../lib/api-trade-in-calculator';
import '../../styles/trade-in-accessory-settings.css';

export function TradeInAccessorySettings({ categories, storeDomain, savedIds, save }: {
  categories: TradeInAccessoryCategory[];
  storeDomain: string | null;
  savedIds: string[] | null;
  save: (ids: string[] | null) => void;
}) {
  const [useCategories, setUseCategories] = useState(savedIds !== null);
  const [checked, setChecked] = useState(() => new Set(savedIds ?? []));
  const [search, setSearch] = useState('');
  const selectedCategories = categories.filter(({ id }) => checked.has(id));
  const selected = selectedCategories.map(({ id }) => id);
  const saved = new Set(savedIds ?? []);
  const hasMissingCategories = categories.filter(({ id }) => saved.has(id)).length < saved.size;
  const changed = savedIds === null ? useCategories
    : !useCategories || selected.length !== saved.size || selected.some((id) => !saved.has(id));
  const canSave = changed && (!useCategories || Boolean(storeDomain));
  const match = search.trim().toLocaleLowerCase('uk');
  const options = categories.filter(({ id, productCount }) => productCount > 0 || checked.has(id));
  const visible = options.filter(({ title }) => title.toLocaleLowerCase('uk').includes(match));
  const selectionIsEmpty = selected.length > 0 && selectedCategories.every(({ productCount }) => productCount === 0);

  function toggle(id: string, enabled: boolean) {
    setChecked((previous) => {
      const next = new Set(previous);
      if (enabled) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return <form className="campaign-panel trade-in-accessory-settings" onSubmit={(event) => {
    event.preventDefault();
    if (canSave) save(useCategories ? selected : null);
  }}>
    <h2>Аксесуари</h2>
    <fieldset>
      <legend>Які товари показувати</legend>
      <label className="trade-in-accessory-option">
        <input type="radio" name="accessory-source" checked={!useCategories} onChange={() => setUseCategories(false)} />
        Супутні товари смартфона з Хорошопа
      </label>
      <label className="trade-in-accessory-option">
        <input type="radio" name="accessory-source" checked={useCategories} onChange={() => setUseCategories(true)} />
        Товари з вибраних категорій
      </label>
    </fieldset>
    {useCategories && <>
      {!storeDomain ? <p>Підключіть каталог Хорошопа, щоб вибрати категорії.</p> : <>
        <p>Каталог {storeDomain}. Кількість доступних товарів враховує підкатегорії.</p>
        {hasMissingCategories && <p>Деякі раніше вибрані категорії більше відсутні в каталозі.</p>}
        {selectionIsEmpty && <p>У вибраних категоріях зараз немає товарів для обміну.</p>}
        {options.length ? <>
          <label className="campaign-name">Пошук категорії
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }} />
          </label>
          <p role="status">Вибрано категорій · {selected.length}</p>
          {visible.length ? <ul className="trade-in-accessory-categories" aria-label="Категорії Хорошопа">
            {visible.map(({ id, title, productCount }) => <li key={id}>
              <label className="trade-in-accessory-option">
                <input type="checkbox" checked={checked.has(id)} onChange={(event) => toggle(id, event.target.checked)} />
                <span>{title}</span>{' '}<small>Доступно {productCount}</small>
              </label>
            </li>)}
          </ul> : <p>За цим запитом категорій не знайдено.</p>}
        </> : <p>У каталозі наразі немає категорій з доступними аксесуарами.</p>}
      </>}
    </>}
    <button type="submit" className="button button--primary" disabled={!canSave}>Зберегти налаштування аксесуарів</button>
  </form>;
}
