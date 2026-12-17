import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { StyledSelect } from '../components/StyledSelect';
import { informationPagesApi } from '../lib/api-information-pages';
import { useToast } from '../toast/ToastContext';
import type { InformationPage, InformationPageContent, InformationPageLibrary } from '../types/information-page';
import '../styles/thematic-campaigns.css';
import '../styles/information-pages.css';

const libraryKey = ['information-pages'] as const;
const emptyDraft: InformationPageContent = { name: '', pathname: '', template: 'article', bodyHtml: '', formId: null };
const formStatuses = { draft: 'чернетка', published: 'опублікована', disabled: 'вимкнена' };

function equalContent(a: InformationPageContent, b: InformationPageContent) {
  return a.name === b.name && a.pathname === b.pathname && a.template === b.template
    && a.bodyHtml === b.bodyHtml && a.formId === b.formId;
}

function PagePreview({ page }: { page: InformationPage }) {
  const observer = useRef<ResizeObserver | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const url = informationPagesApi.previewUrl(page);

  useEffect(() => () => observer.current?.disconnect(), []);

  function fit(frame: HTMLIFrameElement) {
    observer.current?.disconnect();
    const content = frame.contentDocument?.querySelector('[data-information-page]');
    if (!content) {
      setFailed(true);
      return;
    }
    const resize = () => {
      frame.style.height = `${Math.max(1, Math.ceil(content.getBoundingClientRect().height))}px`;
    };
    resize();
    observer.current = new ResizeObserver(resize);
    observer.current.observe(content);
  }

  return <section className="information-page-preview" aria-label="Макет сторінки">
    {failed ? <div className="campaign-panel" role="alert">
      <p>Не вдалося завантажити сторінку.</p>
      <button className="button button--secondary" type="button" onClick={() => { setFailed(false); setAttempt((value) => value + 1); }}>Спробувати ще</button>
    </div> : <iframe key={attempt} title={page.draft.name} src={url} onLoad={(event) => fit(event.currentTarget)} />}
  </section>;
}

interface PageSettingsProps {
  page: InformationPage | null;
  library: InformationPageLibrary;
  busy: boolean;
  onSave: (draft: InformationPageContent) => void;
  onPublish: (page: InformationPage) => void;
  onUnpublish: (page: InformationPage) => void;
}

function PageSettings({ page, library, busy, onSave, onPublish, onUnpublish }: PageSettingsProps) {
  const [draft, setDraft] = useState<InformationPageContent>(page?.draft ?? emptyDraft);
  const dirty = !page || !equalContent(draft, page.draft);
  const readyToPublish = page && !dirty && (!page.published || !equalContent(page.draft, page.published));
  const requiresForm = draft.template === 'article';
  const form = library.forms.find((item) => item.id === draft.formId);
  const formReady = !requiresForm || form?.status === 'published';
  const { storeDomain } = library;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave(draft);
  }

  return <fieldset className="information-page-settings" disabled={busy}>
    <form className="campaign-panel" onSubmit={save}>
      <h2>{page ? 'Налаштування сторінки' : 'Нова сторінка'}</h2>
      <label className="campaign-name">Назва<input required maxLength={160} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      <label className="campaign-name">Шлях у Хорошопі<input placeholder="/remont-smartfoniv/" maxLength={500} value={draft.pathname} onChange={(event) => setDraft({ ...draft, pathname: event.target.value })} /></label>
      {draft.template === 'article' && <label className="campaign-name">Вміст HTML
        <textarea rows={9} maxLength={100_000} value={draft.bodyHtml} placeholder="<p>Текст сторінки</p>" onChange={(event) => setDraft({ ...draft, bodyHtml: event.target.value })} />
      </label>}
      {requiresForm && <label className="campaign-name">Форма заявок
        <StyledSelect ariaLabel="Форма заявок" value={form ? form.id : ''} onChange={(formId) => setDraft({ ...draft, formId: formId || null })}
          options={[{ value: '', label: 'Оберіть форму' }, ...library.forms.map((item) => ({ value: item.id, label: `${item.name} (${formStatuses[item.status]})` }))]} />
      </label>}
      {!formReady && <p>Для публікації потрібна активна форма. <Link to="/tools/forms">Відкрити конструктор форм</Link></p>}
      <div className="campaign-bar">
        <button className="button button--primary" type="submit" disabled={!dirty || !draft.name.trim()}><Icon name="save" size={16} /> Зберегти чернетку</button>
      </div>
    </form>
    {page && <section className="campaign-panel">
      <h2>Розміщення на Хорошопі</h2>
      <p>Створіть текстову сторінку в Хорошопі за вказаним шляхом. Вміст підтягується через <Link to="/tools/horoshop-widgets">спільний скрипт</Link> після публікації.</p>
      {!storeDomain && <p>Для публікації підключіть магазин Хорошопа.</p>}
      {page.published && storeDomain && <a href={`https://${storeDomain}${page.published.pathname}/`} target="_blank" rel="noreferrer">Відкрити сторінку на вітрині</a>}
      <div className="campaign-bar">
        <button className="button button--primary" type="button" disabled={!readyToPublish || !storeDomain || !draft.pathname || !formReady} onClick={() => onPublish(page)}>
          {page.published ? 'Опублікувати зміни' : 'Опублікувати сторінку'}
        </button>
        {page.published && <button className="button button--secondary" type="button" disabled={dirty} onClick={() => onUnpublish(page)}>Вимкнути публікацію</button>}
      </div>
    </section>}
  </fieldset>;
}

export default function InformationPagesPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const library = useQuery({ queryKey: libraryKey, queryFn: ({ signal }) => informationPagesApi.list(signal) });
  const [pageId, setPageId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const pages = library.data?.pages ?? [];
  const selected = pageId === 'new' ? null : pages.find((page) => page.id === pageId)
    ?? pages.find((page) => page.draft.template === 'repair') ?? pages[0] ?? null;
  const showPage = Boolean(selected) && !editing;
  const revisionKey = selected ? `${selected.id}:${selected.revision}` : 'new';

  const operation = useMutation({
    mutationFn: ({ run }: { run: () => Promise<InformationPage>; message: string }) => run(),
    onSuccess: (page, { message }) => {
      queryClient.setQueryData<InformationPageLibrary>(libraryKey, (current) => current && ({
        ...current, pages: [page, ...current.pages.filter((item) => item.id !== page.id)]
      }));
      if (!selected) setEditing(false);
      setPageId(page.id);
      showToast(message, 'success');
    }
  });

  function open(id: string) {
    operation.reset();
    setPageId(id);
    setEditing(id === 'new');
  }

  return <main className="campaign-page information-pages-tool">
    <header className="page-heading">
      <Link to="/tools/horoshop-widgets"><Icon name="chevronLeft" size={16} /> Віджети Хорошопа</Link>
      <h1>Інформаційні сторінки</h1>
    </header>
    {library.isPending && <p role="status">Завантажуємо сторінки…</p>}
    {library.isError && <p className="campaign-error" role="alert">{library.error.message} <button type="button" onClick={() => void library.refetch()}>Спробувати ще</button></p>}
    {operation.isError && <p className="campaign-error" role="alert">{operation.error.message}</p>}
    {library.data && <>
      <div className="information-page-toolbar">
        {pages.length > 0 && <StyledSelect className="information-page-picker" ariaLabel="Сторінка" value={selected?.id || 'new'} disabled={operation.isPending} onChange={open}
          options={[...pages.map((page) => ({ value: page.id, label: page.draft.name })), ...(selected ? [] : [{ value: 'new', label: 'Нова сторінка' }])]} />}
        {selected && <div className="information-page-actions" role="group" aria-label="Перегляд і налаштування">
          <button type="button" className={`button ${showPage ? 'button--primary' : 'button--secondary'}`} aria-pressed={showPage} onClick={() => setEditing(false)}>Макет сторінки</button>
          <button type="button" className={`button ${editing ? 'button--primary' : 'button--secondary'}`} aria-pressed={editing} onClick={() => setEditing(true)}>Налаштування</button>
        </div>}
        <button type="button" className="button button--secondary information-page-add" disabled={operation.isPending} onClick={() => open('new')}><Icon name="add" size={16} /> Нова сторінка</button>
      </div>
      {showPage && selected && <PagePreview key={revisionKey} page={selected} />}
      <div hidden={showPage}>
        <PageSettings key={revisionKey} page={selected} library={library.data} busy={operation.isPending}
          onSave={(draft) => operation.mutate({ run: () => selected ? informationPagesApi.update(selected, draft) : informationPagesApi.create(draft), message: 'Чернетку збережено.' })}
          onPublish={(page) => operation.mutate({ run: () => informationPagesApi.publish(page), message: 'Сторінку опубліковано для вітрини.' })}
          onUnpublish={(page) => operation.mutate({ run: () => informationPagesApi.unpublish(page), message: 'Публікацію вимкнено.' })} />
      </div>
    </>}
  </main>;
}
