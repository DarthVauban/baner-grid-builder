import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { copyToClipboard } from '../lib/banner-generator';
import {
  tradeInCalculatorHeaderSnippet, tradeInCalculatorSnippet, tradeInCalculatorWidgets,
  type TradeInCalculatorLibrary, type TradeInCalculatorWidget
} from '../lib/api-trade-in-calculator';
import { useToast } from '../toast/ToastContext';
import { Icon } from '../components/Icon';
import { TradeInAccessorySettings } from '../components/trade-in/TradeInAccessorySettings';
import { TradeInIntakeEditor, tradeInIntakeKey } from '../components/trade-in/TradeInIntakeEditor';
import type { TradeInIntakeSettings } from '../types/trade-in-calculator';
import '../styles/thematic-campaigns.css';
import '../styles/trade-in-intake-editor.css';

const libraryKey = ['trade-in-calculator-widgets'] as const;

export default function TradeInCalculatorsPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const library = useQuery({ queryKey: libraryKey, queryFn: ({ signal }) => tradeInCalculatorWidgets.list(signal) });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [headerLinkUrl, setHeaderLinkUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selected = library.data?.items.find((item) => item.id === selectedId);
  const snippet = selected?.active ? tradeInCalculatorSnippet(selected.publicId, window.location.origin) : '';
  const headerSnippet = selected?.active && selected.headerLinkUrl
    ? tradeInCalculatorHeaderSnippet(selected.publicId, window.location.origin) : '';
  const canSave = Boolean(name.trim()) && name.trim() !== selected?.name;

  function open(widget?: TradeInCalculatorWidget) {
    setSelectedId(widget?.id || null);
    setName(widget?.name || '');
    setHeaderLinkUrl(widget?.headerLinkUrl ?? '');
    setError('');
  }

  async function run(operation: () => Promise<TradeInCalculatorWidget>) {
    setBusy(true);
    setError('');
    try {
      const saved = await operation();
      queryClient.setQueryData<TradeInCalculatorLibrary>(libraryKey, (previous) => previous && ({
        ...previous, items: [saved, ...previous.items.filter((item) => item.id !== saved.id)]
      }));
      open(saved);
      return saved;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не вдалося зберегти калькулятор.');
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canSave) return;
    const value = name.trim();
    void run(() => selected
      ? tradeInCalculatorWidgets.update(selected.id, { name: value, revision: selected.revision })
      : tradeInCalculatorWidgets.create(value));
  }

  async function saveIntake(intake: TradeInIntakeSettings) {
    if (!selected || busy) return;
    const saved = await run(() => tradeInCalculatorWidgets.update(selected.id, { revision: selected.revision, intake }));
    if (saved) {
      await queryClient.invalidateQueries({ queryKey: tradeInIntakeKey(saved.id) });
      showToast('Налаштування приймання збережено.');
    }
  }

  async function saveAccessoryCategories(accessoryCategoryIds: string[] | null) {
    if (!selected || busy) return;
    const saved = await run(() => tradeInCalculatorWidgets.update(selected.id, { revision: selected.revision, accessoryCategoryIds }));
    if (saved) showToast('Налаштування аксесуарів збережено.');
  }

  async function saveHeaderLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || busy) return;
    const value = headerLinkUrl.trim() || null;
    if (value === (selected.headerLinkUrl ?? null)) return;
    const saved = await run(() => tradeInCalculatorWidgets.update(selected.id, { revision: selected.revision, headerLinkUrl: value }));
    if (saved) showToast('Адресу для шапки збережено.');
  }

  async function copy(code: string) {
    try {
      await copyToClipboard(code);
      showToast('Код вставки скопійовано.');
    } catch {
      setError('Не вдалося скопіювати код. Його можна виділити й скопіювати вручну.');
    }
  }

  return <main className="campaign-page">
    <header className="page-heading"><h1>Калькулятор Trade-in</h1>
      <p>Створіть калькулятор для окремої сторінки Хорошопа.</p>
    </header>
    {error && <p className="campaign-error" role="alert">{error}</p>}
    <fieldset className="campaign-layout" disabled={busy || library.isPending || library.isError}>
      <aside className="campaign-panel campaign-library">
        <h2>Мої калькулятори</h2>
        <button type="button" className="button button--secondary" onClick={() => open()}><Icon name="add" size={16} />Новий калькулятор</button>
        {library.isPending && <p role="status">Завантажуємо калькулятори…</p>}
        {library.data?.items.map((item) => <button type="button" key={item.id} className="campaign-library__item"
          aria-current={item.id === selectedId} onClick={() => open(item)}>{item.name}</button>)}
      </aside>
      <div className="campaign-main">
        <form className="campaign-panel" onSubmit={save}>
          <label className="campaign-name">Назва калькулятора
            <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} placeholder="Наприклад, Trade-in iPhone" />
          </label>
          <button type="submit" className="button button--primary" disabled={!canSave}><Icon name="save" size={16} />Зберегти</button>
        </form>
        {selected && <form className="campaign-panel" onSubmit={(event) => void saveHeaderLink(event)}>
          <h2>Trade-in у шапці магазину</h2>
          <label className="campaign-name">Адреса сторінки калькулятора
            <input value={headerLinkUrl} onChange={(event) => setHeaderLinkUrl(event.target.value)}
              inputMode="url" maxLength={2048} placeholder="/trade-in/" aria-describedby="trade-in-header-url-hint" />
          </label>
          <p id="trade-in-header-url-hint">Цю адресу використовують кнопка біля пошуку й пункт меню. Очистьте поле, щоб вимкнути вставку в шапку.</p>
          <div className="campaign-bar">
            <button type="submit" className="button button--primary"
              disabled={(headerLinkUrl.trim() || null) === (selected.headerLinkUrl ?? null)}>
              <Icon name="save" size={16} />Зберегти адресу
            </button>
          </div>
          {headerSnippet ? <div className="campaign-pricing trade-in-embed">
            <p>У адмінці Хорошопа відкрийте «Налаштування → Загальні налаштування → Скрипти» й вставте код перед <code>&lt;/body&gt;</code>. Після зміни адреси код замінювати не потрібно.</p>
            <pre className="embed-code" aria-label="Код для шапки"><code>{headerSnippet}</code></pre>
            <button type="button" className="button button--secondary" onClick={() => void copy(headerSnippet)}>
              <Icon name="copy" size={16} />Скопіювати код для шапки
            </button>
          </div> : selected.headerLinkUrl && <p>Опублікуйте калькулятор, щоб отримати код для шапки.</p>}
        </form>}
        {selected && <TradeInAccessorySettings key={`accessories-${selected.id}`} storeDomain={library.data?.storeDomain ?? null}
          categories={library.data?.accessoryCategories ?? []} savedIds={selected.accessoryCategoryIds ?? null}
          save={(ids) => void saveAccessoryCategories(ids)} />}
        {selected && <TradeInIntakeEditor key={selected.id} widgetId={selected.id} save={(value) => void saveIntake(value)} />}
        {selected && <section className="campaign-panel">
          <h2>Публікація на Хорошопі</h2>
          <p>{selected.active ? 'Опубліковано' : selected.published ? 'Підключення каталогу змінилося. Опублікуйте калькулятор повторно.' : 'Чернетка'}</p>
          {!library.data?.storeDomain && <p>Для публікації підключіть каталог Хорошопа.</p>}
          <div className="campaign-bar">
            <a className="button button--secondary" href={`/trade-in-calculator/preview/${selected.id}`} target="_blank" rel="noreferrer">
              <Icon name="openInNew" size={16} />Прев’ю
            </a>
            <button type="button" className="button button--secondary" disabled={!selected.active && !library.data?.storeDomain}
              onClick={() => void run(() => tradeInCalculatorWidgets.update(selected.id, {
                revision: selected.revision, published: !selected.active
              }))}>{selected.active ? 'Зняти з публікації' : 'Опублікувати'}</button>
          </div>
          {snippet && <div className="campaign-pricing trade-in-embed">
            <p>Вставте цей код у HTML потрібної сторінки Хорошопа.</p>
            <pre className="embed-code" aria-label="Код вставки"><code>{snippet}</code></pre>
            <button type="button" className="button button--secondary" onClick={() => void copy(snippet)}><Icon name="copy" size={16} />Скопіювати код</button>
          </div>}
        </section>}
      </div>
    </fieldset>
    {library.isError && <button type="button" className="button button--secondary" onClick={() => void library.refetch()}>Повторити завантаження</button>}
  </main>;
}
