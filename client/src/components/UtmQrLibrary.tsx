import { useDeferredValue, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConfirmDialog } from '../dialogs/ConfirmDialogContext';
import { api } from '../lib/api';
import { useToast } from '../toast/ToastContext';
import type { UtmQrCode } from '../types/utm-qr';
import { Icon } from './Icon';
import { UtmQrPreview } from './UtmQrPreview';

interface UtmQrLibraryProps {
  selectedId: string;
  onSelect: (id: string) => void;
  onDeleted: (id: string) => void;
  onGenerate: () => void;
  onCopy: (link: string) => void;
}

const numberFormat = new Intl.NumberFormat('uk-UA');
const dateFormat = new Intl.DateTimeFormat('uk-UA', { dateStyle: 'medium', timeZone: 'Europe/Kyiv' });

export function UtmQrLibrary({ selectedId, onSelect, onDeleted, onGenerate, onCopy }: UtmQrLibraryProps) {
  const confirm = useConfirmDialog();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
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
  const remove = useMutation({
    mutationFn: api.utmQr.remove,
    onSuccess: (result, id) => {
      onDeleted(id);
      if (page > 1 && library.data?.items.length === 1 && library.data.items[0].id === id) setPage(page - 1);
      queryClient.removeQueries({ queryKey: ['utm-qr', 'detail', id] });
      void queryClient.invalidateQueries({ queryKey: ['utm-qr', 'library'] });
      showToast('QR-код видалено.', 'success');
    },
    onError: (error) => showToast(error.message, 'error')
  });

  async function confirmRemoval(item: UtmQrCode) {
    const message = item.trackingMode === 'redirect'
      ? `QR-код «${item.title}» буде видалено разом із лічильником. Його коротке посилання перестане працювати.`
      : `QR-код «${item.title}» буде видалено з бібліотеки разом із даними про переходи.`;
    if (await confirm({ title: 'Видалити QR-код?', message, confirmLabel: 'Видалити QR-код', tone: 'danger' })) {
      remove.mutate(item.id);
    }
  }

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
        <p>Виберіть QR-код, щоб переглянути посилання та завантажити PNG.</p>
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
          <UtmQrPreview address={code.trackingUrl ?? code.destinationUrl} filename={`utm-qr-${code.id.slice(0, 8)}.png`}>
            <button className="button button--secondary" type="button" onClick={() => onCopy(code.trackingUrl ?? code.destinationUrl)}>
              <Icon name="copy" size={17} /> Скопіювати посилання
            </button>
          </UtmQrPreview>
          <div className="utm-generator__actions">
            <button className="button button--danger" type="button" disabled={remove.isPending} onClick={() => void confirmRemoval(code)}>
              <Icon name="delete" size={17} /> {remove.isPending ? 'Видаляємо…' : 'Видалити QR-код'}
            </button>
          </div>
        </div>
      </section>}
      {code?.trackingEnabled && <section className="tool-panel" aria-labelledby="utm-qr-visits-heading">
        <header className="tool-panel__header">
          <h2 id="utm-qr-visits-heading">Статистика переходів</h2>
          <button className="button button--secondary button--small" type="button" disabled={details.isFetching}
            onClick={() => { void details.refetch(); void library.refetch(); }}>Оновити</button>
        </header>
        <output aria-label="Усього переходів">Усього переходів <strong>{numberFormat.format(code.totalVisits)}</strong></output>
      </section>}
    </div>
  </div>;
}
