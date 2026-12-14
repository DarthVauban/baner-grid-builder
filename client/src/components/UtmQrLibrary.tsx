import { useDeferredValue, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { Icon } from './Icon';
import { UtmQrPreview } from './UtmQrPreview';

interface UtmQrLibraryProps {
  selectedId: string;
  onSelect: (id: string) => void;
  onGenerate: () => void;
  onCopy: (link: string) => void;
}

const numberFormat = new Intl.NumberFormat('uk-UA');
const dateFormat = new Intl.DateTimeFormat('uk-UA', { dateStyle: 'medium', timeZone: 'Europe/Kyiv' });

export function UtmQrLibrary({ selectedId, onSelect, onGenerate, onCopy }: UtmQrLibraryProps) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const deferredSearch = useDeferredValue(search.trim());
  const library = useQuery({
    queryKey: ['utm-qr', 'library', deferredSearch, page],
    queryFn: ({ signal }) => api.utmQr.list({ search: deferredSearch, page }, signal)
  });
  const details = useQuery({
    queryKey: ['utm-qr', 'detail', selectedId],
    queryFn: ({ signal }) => api.utmQr.detail(selectedId, signal),
    enabled: Boolean(selectedId)
  });
  const code = details.data;

  return <div className="utm-generator__layout">
    <section className="tool-panel" aria-labelledby="utm-qr-library-heading">
      <header className="tool-panel__header">
        <h2 id="utm-qr-library-heading">Бібліотека QR-кодів</h2>
      </header>
      <div className="library-toolbar">
        <label className="task-search">
          <Icon name="search" size={18} />
          <input aria-label="Пошук QR-кодів" placeholder="Назва або посилання" value={search} maxLength={120}
            onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        </label>
      </div>
      {library.isPending && <div className="task-list-state" role="status"><span className="loading-screen__pulse" /><p>Завантажуємо QR-коди…</p></div>}
      {library.isError && <div className="task-list-state task-list-state--error" role="alert">
        <p>Не вдалося завантажити бібліотеку.</p>
        <button className="button button--secondary task-list-state__action" type="button" onClick={() => void library.refetch()}>Спробувати ще</button>
      </div>}
      {library.data && <div className="workspace-library">
        {!library.data.items.length && <div className="task-list-state">
          <span className="task-list-state__icon"><Icon name="qrCode" size={28} /></span>
          <p>{search.trim() ? 'За цим запитом QR-кодів не знайдено.' : 'У бібліотеці ще немає збережених QR-кодів.'}</p>
          {!search.trim() && <button className="button button--secondary task-list-state__action" type="button" onClick={onGenerate}>Створити QR-код</button>}
        </div>}
        {library.data.items.map((item) => <button key={item.id} type="button"
          className="button button--secondary utm-qr-library__item" aria-pressed={item.id === selectedId}
          onClick={() => onSelect(item.id)}>
          <Icon name="qrCode" size={21} />
          <span>
            <strong>{item.title}</strong>
            <time dateTime={item.createdAt}>{dateFormat.format(new Date(item.createdAt))}</time>
          </span>
          <small>{item.trackingEnabled ? `Переходів ${numberFormat.format(item.totalVisits)}` : 'Прямий QR'}</small>
        </button>)}
        {(page > 1 || library.data.hasNext) && <div className="utm-generator__actions" aria-label="Сторінки бібліотеки">
          <button className="button button--secondary button--small" type="button" disabled={page === 1}
            onClick={() => setPage(page - 1)}><Icon name="chevronLeft" size={16} /> Попередня</button>
          <button className="button button--secondary button--small" type="button" disabled={!library.data.hasNext}
            onClick={() => setPage(page + 1)}>Наступна <Icon name="chevronRight" size={16} /></button>
        </div>}
      </div>}
    </section>

    <div className="utm-generator__stack">
      {!selectedId && <div className="task-list-state">
        <span className="task-list-state__icon"><Icon name="qrCode" size={28} /></span>
        <p>Виберіть QR-код, щоб переглянути посилання, PNG і статистику.</p>
      </div>}
      {selectedId && details.isPending && <div className="task-list-state" role="status"><span className="loading-screen__pulse" /><p>Завантажуємо QR-код…</p></div>}
      {selectedId && details.isError && <div className="task-list-state task-list-state--error" role="alert">
        <p>{details.error.message}</p>
        <button className="button button--secondary task-list-state__action" type="button" onClick={() => void details.refetch()}>Спробувати ще</button>
      </div>}
      {code && <section className="tool-panel" aria-labelledby="utm-qr-detail-heading">
        <header className="tool-panel__header">
          <h2 id="utm-qr-detail-heading" className="utm-qr-library__title">{code.title}</h2>
        </header>
        <div className="utm-generator__stack">
          <div className="field">
            <span>Кінцева адреса</span>
            <output className="code-output utm-generator__link" aria-label="Кінцева адреса QR-коду" tabIndex={0}>{code.destinationUrl}</output>
          </div>
          {code.trackingUrl && <div className="field">
            <span>Посилання для QR-коду</span>
            <output className="code-output utm-generator__link" aria-label="Посилання для QR-коду" tabIndex={0}>{code.trackingUrl}</output>
          </div>}
          {code.trackingEnabled && !code.trackingUrl
            ? <p className="form-message form-message--error" role="status">
              {code.trackingStoreOrigin
                ? `Завантаження QR-коду стане доступним, коли маршрут /q/… на домені ${new URL(code.trackingStoreOrigin).hostname} підключиться до цього робочого простору.`
                : 'Для завантаження QR-коду з відстеженням підключіть магазин Хорошоп.'}
            </p>
            : <UtmQrPreview address={code.trackingUrl ?? code.destinationUrl} filename={`utm-qr-${code.id.slice(0, 8)}.png`}>
              <button className="button button--secondary" type="button" onClick={() => onCopy(code.trackingUrl ?? code.destinationUrl)}>
                <Icon name="copy" size={17} /> Скопіювати посилання
              </button>
            </UtmQrPreview>}
        </div>
      </section>}
      {code?.trackingEnabled && <section className="tool-panel" aria-labelledby="utm-qr-visits-heading">
        <header className="tool-panel__header">
          <div>
            <h2 id="utm-qr-visits-heading">Статистика переходів</h2>
            <p>Останні 30 днів за київським часом</p>
          </div>
          <button className="button button--secondary button--small" type="button" disabled={details.isFetching}
            onClick={() => { void details.refetch(); void library.refetch(); }}>Оновити</button>
        </header>
        <div className="utm-generator__stack">
          <output aria-label="Усього переходів">Усього переходів <strong>{numberFormat.format(code.totalVisits)}</strong></output>
          <div className="utm-qr-library__visits">
            <table className="analytics-table" aria-label="Переходи за днями">
              <thead><tr><th scope="col">Дата</th><th scope="col">Переходи</th></tr></thead>
              <tbody>{[...code.daily].reverse().map(({ date, visits }) => <tr key={date}>
                <td><time dateTime={date}>{dateFormat.format(new Date(`${date}T12:00:00Z`))}</time></td>
                <td>{numberFormat.format(visits)}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </div>
      </section>}
    </div>
  </div>;
}
