import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConfirmDialog } from '../../dialogs/ConfirmDialogContext';
import { useToast } from '../../toast/ToastContext';
import { api } from '../../lib/api';
import { horoshopSelectionDestinations } from '../../lib/tools';
import type { SelectionDetails, SelectionSummary } from '../../types/horoshop-selections';
import { SelectionBuilder, SelectionRows } from './SelectionBuilder';
import '../../styles/horoshop-selections.css';

const library = api.horoshopSelections;

function info(item: SelectionSummary) {
  return [item.mode === 'fixed' ? 'Фіксована' : 'Динамічна', item.owned ? 'Моя' : item.owner,
    new Date(item.createdAt).toLocaleDateString('uk-UA')].join(' · ');
}

function Contents({ item, edit, copy, close, refresh }: {
  item: SelectionDetails; edit: () => void; copy: () => void; close: () => void; refresh: () => void
}) {
  const confirm = useConfirmDialog();
  const access = useQuery({ queryKey: ['tool-access'], queryFn: ({ signal }) => api.users.toolAccess(signal) });
  const [email, setEmail] = useState('');
  const [excluded, setExcluded] = useState(new Set<string>());
  const action = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: () => { setEmail(''); setExcluded(new Set()); refresh(); }
  });
  async function remove() {
    if (await confirm({ title: 'Видалити «' + item.name + '»?', tone: 'danger', confirmLabel: 'Видалити',
      message: 'Вибірка зникне для всіх учасників. Робочі черги фото й товари в Хорошопі залишаться.' })) {
      action.mutate(() => library.remove(item.id, item.revision), { onSuccess: close });
    }
  }
  async function exclude() {
    if (await confirm({ title: 'Вилучити позиції з вибірки?', tone: 'danger', confirmLabel: 'Вилучити',
      message: 'Знято відміток — ' + excluded.size + '. Зміни побачать усі учасники.' })) {
      action.mutate(() => library.update(item.id, { revision: item.revision, exclude: item.items
        .filter((row) => excluded.has(row.modificationId || row.productId))
        .map(({ productId, modificationId }) => ({ productId, modificationId })) }));
    }
  }
  const stats = [['Товари', item.productCount], ['Модифікації', item.modificationCount],
    ['Позиції з фото', item.withPhotos + ' / ' + item.itemCount], ['Google Merchant', item.googleCount + ' / ' + item.productCount],
    ['Facebook', item.facebookCount + ' / ' + item.productCount]];
  return <fieldset className="gs-detail" disabled={action.isPending}>
    <section className="gs-panel">
      <div className="gs-heading">
        <div><h2>{item.name}</h2><small>{info(item)}</small></div>
        <div className="gs-actions">
          <button type="button" className="button button--secondary" onClick={copy}>Створити копію</button>
          {item.owned && <><button type="button" className="button button--secondary" onClick={edit}>Редагувати</button>
            <button type="button" className="gs-link gs-danger" onClick={() => void remove()}>Видалити</button></>}
        </div>
      </div>
      <div className="gs-stats">{stats.map(([title, value]) => <div key={title}><small>{title}</small><b>{value}</b></div>)}</div>
      {item.mode === 'dynamic' && <small>Склад перераховується за фільтрами за даними синхронізованого каталогу.</small>}
      {item.unavailableCount > 0 && <p role="status">Недоступні в каталозі позиції пропущено · {item.unavailableCount}</p>}
      {item.partialProductCount > 0 && <p className="gs-note">Частково вибрано товарів · {item.partialProductCount}.
        Для фото й модифікованих параметрів буде враховано лише вибрані позиції. В інших інструментах дія охопить усі модифікації товару.</p>}
      {item.itemCount > 0 && <div className="gs-actions"><b>Відкрити в інструменті</b>
        {horoshopSelectionDestinations.filter((tool) => access.data?.includes(tool.id)).map((tool) =>
          <Link key={tool.id} className="button button--secondary" to={tool.path + '?globalSelection=' + item.id}>{tool.name}</Link>)}
      </div>}
      {item.owned && <details><summary>Доступ · {item.sharedWith.length || 'Лише я'}</summary>
        <p>Учасники зможуть переглядати, застосовувати й копіювати вибірку. Змінювати її може лише власник.</p>
        <form className="gs-actions" onSubmit={(event) => { event.preventDefault(); action.mutate(() => library.share(item.id, { email: email.trim() })); }}>
          <input type="email" required aria-label="Електронна пошта учасника" placeholder="Електронна пошта" value={email} onChange={(event) => setEmail(event.target.value)} />
          <button type="submit" className="button button--secondary">Надати доступ</button>
        </form>
        {item.sharedWith.map((member) => <div className="gs-item" key={member.id}><span>{member.name}</span>
          <button type="button" className="gs-link gs-danger" onClick={() => action.mutate(() => library.share(item.id, { revokeUserId: member.id }))}>Відкликати доступ</button>
        </div>)}
      </details>}
      {action.error && <p role="alert">{action.error.message}</p>}
    </section>
    <section className="gs-panel">
      <div className="gs-heading"><h2>Склад вибірки</h2>
        {excluded.size > 0 && <button type="button" className="button button--secondary gs-danger" onClick={() => void exclude()}>Вилучити невибрані ({excluded.size})</button>}
      </div>
      <SelectionRows items={item.items} excluded={excluded} onExclude={item.owned ? setExcluded : undefined} />
    </section>
  </fieldset>;
}

export function HoroshopSelectionsPage() {
  const client = useQueryClient();
  const { showToast } = useToast();
  const confirm = useConfirmDialog();
  const [id, setId] = useState('');
  const [builder, setBuilder] = useState<{ initial?: SelectionDetails; sources?: SelectionSummary[] }>();
  const [merge, setMerge] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState('Усі');
  const list = useQuery({ queryKey: ['horoshop-selections'], queryFn: library.list });
  const detail = useQuery({ queryKey: ['horoshop-selection', id], queryFn: () => library.detail(id), enabled: !!id });
  function refresh() {
    void client.invalidateQueries({ queryKey: ['horoshop-selections'] });
    void client.invalidateQueries({ queryKey: ['horoshop-selection'] });
  }
  const open = useMutation({ mutationFn: library.open, onSuccess: (result) => {
    client.setQueryData(['horoshop-selection', result.id], result);
    setId(result.id);
    void client.invalidateQueries({ queryKey: ['horoshop-selections'] });
  } });
  const pin = useMutation({ mutationFn: (row: SelectionSummary) => library.pin(row.id, !row.pinned), onSuccess: refresh });
  const rows = (list.data ?? []).filter((row) => (tab === 'Усі' || (tab === 'Мої' ? row.owned : !row.owned)) &&
    (row.name + ' ' + row.owner).toLowerCase().includes(search.trim().toLowerCase()));
  const sources = (list.data ?? []).filter((row) => merge.includes(row.id));
  const remove = useMutation({
    mutationFn: async (items: SelectionSummary[]) => {
      for (const row of items) {
        await library.remove(row.id, row.revision);
        client.removeQueries({ queryKey: ['horoshop-selection', row.id] });
        setMerge((current) => current.filter((value) => value !== row.id));
      }
      return items.length;
    },
    onSuccess: (count) => showToast('Видалено вибірок — ' + count, 'success'),
    onSettled: refresh
  });
  async function removeOwned(items: SelectionSummary[]) {
    if (!items.length || !items.every((item) => item.owned)) return;
    if (await confirm({
      title: items.length === 1 ? 'Видалити «' + items[0].name + '»?' : 'Видалити вибірки (' + items.length + ')?',
      tone: 'danger', confirmLabel: 'Видалити',
      message: 'Вибірки зникнуть у всіх учасників. Черги фото й товари в Хорошопі залишаться.' +
        (items.length > 1 ? ' Обрано ' + items.map((item) => '«' + item.name + '»').join(', ') + '.' : '')
    })) remove.mutate(items);
  }
  const error = list.error || pin.error || open.error || detail.error || remove.error;
  return <div className="gs-page">
    <header className="gs-heading">
      <div><p className="eyebrow">Керування Хорошопом через API</p><h1>Вибірки товарів Хорошоп</h1>
        <p>Збережіть список один раз і використовуйте його в різних інструментах.</p></div>
      {!builder && <div className="gs-actions">
        {id && <button className="gs-link" type="button" onClick={() => setId('')}>До списку</button>}
        <button className="button button--secondary" type="button" onClick={refresh}>Оновити</button>
        {!id && <button className="button button--primary" disabled={open.isPending || remove.isPending} type="button" onClick={() => setBuilder({})}>Створити вибірку</button>}
      </div>}
    </header>
    {error && <p role="alert">{error.message}</p>}
    {builder ? <SelectionBuilder {...builder} onCancel={() => setBuilder(undefined)} onSaved={(item) => {
      if (!builder.initial) { setId(''); setSearch(''); setTab('Усі'); }
      setMerge([]); setBuilder(undefined); refresh(); showToast('Вибірку «' + item.name + '» збережено.', 'success');
    }} /> : id ? detail.data && <Contents item={detail.data} key={id + detail.data.revision} refresh={refresh}
      close={() => setId('')} edit={() => setBuilder({ initial: detail.data })} copy={() => setBuilder({ sources: [detail.data!] })} />
    : <fieldset className="gs-panel gs-library" disabled={remove.isPending || open.isPending}>
      <div className="gs-heading">
        <div className="gs-tabs">{['Усі', 'Мої', 'Надані мені'].map((label) =>
          <button key={label} type="button" aria-pressed={tab === label} onClick={() => setTab(label)}>{label}</button>)}</div>
        <input type="search" aria-label="Знайти вибірку" placeholder="Назва або власник" value={search} onChange={(event) => setSearch(event.target.value)} />
      </div>
      {merge.length > 0 && <div className="gs-actions">
        <button type="button" className="button button--secondary" disabled={!sources.length} onClick={() => setBuilder({ sources })}>
          {sources.length > 1 ? 'Об’єднати у нову вибірку (' + sources.length + ')' : 'Створити копію'}</button>
        {sources.length > 1 && sources.every((row) => row.owned) &&
          <button type="button" className="gs-link gs-danger" onClick={() => void removeOwned(sources)}>Видалити вибрані ({sources.length})</button>}
        <button type="button" className="gs-link" onClick={() => setMerge([])}>Скасувати вибір</button>
      </div>}
      {list.isLoading ? <p role="status">Завантажуємо вибірки…</p> : !rows.length && !error &&
        <p>{list.data?.length ? 'За цими умовами немає вибірок.' : 'Створіть першу вибірку за списком артикулів або фільтрами каталогу.'}</p>}
      <div>{rows.map((row) => <article key={row.id} className="gs-item">
        <input type="checkbox" aria-label={'Вибрати ' + row.name} checked={merge.includes(row.id)} disabled={merge.length >= 30 && !merge.includes(row.id)}
          onChange={(event) => setMerge(event.target.checked ? [...merge, row.id] : merge.filter((value) => value !== row.id))} />
        <button type="button" className="gs-open" disabled={open.isPending} onClick={() => open.mutate(row.id)}>
          <span><b>{row.name}</b>{row.isNew && <em>Нова</em>}<small>{info(row)}</small></span>
          <span>{row.productCount} товарів · {row.modificationCount} модифікацій<small>З фото {row.withPhotos} із {row.itemCount}</small></span>
        </button>
        <div className="gs-row-actions">
          <button className="gs-link" type="button" disabled={pin.isPending} aria-pressed={row.pinned} onClick={() => pin.mutate(row)}>
            {row.pinned ? 'Відкріпити' : 'Закріпити'}</button>
          {row.owned && <button type="button" className="gs-link gs-danger" aria-label={'Видалити вибірку ' + row.name}
            onClick={() => void removeOwned([row])}>Видалити</button>}
        </div>
      </article>)}</div>
    </fieldset>}
  </div>;
}
