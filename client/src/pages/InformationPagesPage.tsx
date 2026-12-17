import { useState, type FormEvent } from 'react';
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

export default function InformationPagesPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const library = useQuery({ queryKey: libraryKey, queryFn: ({ signal }) => informationPagesApi.list(signal) });
  const [selected, setSelected] = useState<InformationPage | null>(null);
  const [draft, setDraft] = useState<InformationPageContent>(emptyDraft);
  const [error, setError] = useState('');

  function open(page: InformationPage | null) {
    setSelected(page);
    setDraft(page?.draft || emptyDraft);
    setError('');
  }

  const operation = useMutation({
    mutationFn: ({ run }: { run: () => Promise<InformationPage>; message: string }) => run(),
    onMutate: () => setError(''),
    onSuccess: (page, { message }) => {
      queryClient.setQueryData<InformationPageLibrary>(libraryKey, (previous) => previous && ({
        ...previous, pages: [page, ...previous.pages.filter((item) => item.id !== page.id)]
      }));
      open(page);
      showToast(message, 'success');
    },
    onError: (reason) => setError(reason.message)
  });

  const dirty = selected ? !equalContent(draft, selected.draft) : true;
  const pendingPublication = selected && (!selected.published || !equalContent(selected.draft, selected.published));
  const form = library.data?.forms.find((item) => item.id === draft.formId);
  const storeDomain = library.data?.storeDomain;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    operation.mutate({
      run: () => selected ? informationPagesApi.update(selected, draft) : informationPagesApi.create(draft),
      message: 'Чернетку збережено.'
    });
  }

  return <main className="campaign-page information-pages-tool">
    <header className="page-heading">
      <Link to="/tools/horoshop-widgets"><Icon name="chevronLeft" size={16} /> Віджети Хорошопа</Link>
      <h1>Інформаційні сторінки</h1>
      <p>Керуйте вмістом текстових сторінок Хорошопа й підключайте форми робочого простору.</p>
    </header>
    {library.isError && <p className="campaign-error" role="alert">{library.error.message} <button type="button" onClick={() => void library.refetch()}>Спробувати ще</button></p>}
    {error && <p className="campaign-error" role="alert">{error}</p>}
    <fieldset className="campaign-layout" disabled={operation.isPending || library.isPending || library.isError}>
      <aside className="campaign-panel campaign-library">
        <h2>Сторінки</h2>
        <button className="button button--secondary" type="button" onClick={() => open(null)}><Icon name="add" size={16} /> Нова сторінка</button>
        {library.isPending && <p role="status">Завантажуємо сторінки…</p>}
        {library.data?.pages.map((page) => <button type="button" key={page.id} className="campaign-library__item" aria-current={page.id === selected?.id} onClick={() => open(page)}>
          <span>{page.draft.name}</span><small>{page.published ? 'Опубліковано' : 'Чернетка'}</small>
        </button>)}
      </aside>
      <div className="campaign-main">
        <form className="campaign-panel" onSubmit={save}>
          <h2>{selected ? 'Налаштування сторінки' : 'Нова сторінка'}</h2>
          <label className="campaign-name">Назва<input required maxLength={160} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <label className="campaign-name">Шлях у Хорошопі<input placeholder="/remont-smartfoniv/" maxLength={500} value={draft.pathname} onChange={(event) => setDraft({ ...draft, pathname: event.target.value })} /></label>
          <label className="campaign-name">Оформлення
            <StyledSelect ariaLabel="Оформлення" value={draft.template} onChange={(template) => setDraft({ ...draft, template: template as InformationPageContent['template'] })}
              options={[{ value: 'article', label: 'Інформаційна стаття' }, { value: 'repair', label: 'Лендинг ремонту Mobile Trend' }]} />
          </label>
          {draft.template === 'article' && <label className="campaign-name">Вміст HTML
            <textarea rows={9} maxLength={100_000} value={draft.bodyHtml} placeholder="<p>Текст сторінки</p>" onChange={(event) => setDraft({ ...draft, bodyHtml: event.target.value })} />
            <small>Можна додавати заголовки, списки, таблиці, посилання, зображення й акордеони.</small>
          </label>}
          <label className="campaign-name">Форма заявок
            <StyledSelect ariaLabel="Форма заявок" value={form ? form.id : ''} onChange={(formId) => setDraft({ ...draft, formId: formId || null })}
              options={[{ value: '', label: 'Оберіть форму' }, ...(library.data?.forms || []).map((item) => ({ value: item.id, label: `${item.name} (${formStatuses[item.status]})` }))]} />
          </label>
          {form?.status !== 'published' && <p>Для публікації потрібна активна форма. <Link to="/tools/forms">Відкрити конструктор форм</Link></p>}
          <div className="campaign-bar">
            <button className="button button--primary" type="submit" disabled={!dirty || !draft.name.trim()}><Icon name="save" size={16} /> Зберегти чернетку</button>
            {selected && <a className="button button--secondary" href={informationPagesApi.previewUrl(selected)} target="_blank" rel="noreferrer"><Icon name="openInNew" size={16} /> Переглянути збережене</a>}
          </div>
        </form>
        {selected && <section className="campaign-panel">
          <h2>Розміщення на Хорошопі</h2>
          <p>Створіть текстову сторінку в Хорошопі за вказаним шляхом. Вміст підтягується через <Link to="/tools/horoshop-widgets">спільний скрипт</Link> після публікації. Якщо магазин використовує версійний скрипт, встановіть випуск із віджетом «Інформаційні сторінки».</p>
          {!storeDomain && <p>Для публікації підключіть магазин Хорошопа.</p>}
          {selected.published && storeDomain && <a href={`https://${storeDomain}${selected.published.pathname}/`} target="_blank" rel="noreferrer">Відкрити сторінку на вітрині</a>}
          <div className="campaign-bar">
            <button className="button button--primary" type="button" disabled={dirty || !pendingPublication || !storeDomain || !draft.pathname || form?.status !== 'published'}
              onClick={() => operation.mutate({ run: () => informationPagesApi.publish(selected), message: 'Сторінку опубліковано для вітрини.' })}>
              {selected.published ? 'Опублікувати зміни' : 'Опублікувати сторінку'}
            </button>
            {selected.published && <button className="button button--secondary" type="button" disabled={dirty}
              onClick={() => operation.mutate({ run: () => informationPagesApi.unpublish(selected), message: 'Публікацію вимкнено.' })}>Вимкнути публікацію</button>}
          </div>
        </section>}
      </div>
    </fieldset>
  </main>;
}
