import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { StyledSelect } from '../../components/StyledSelect';
import { StandardForm } from './StandardForm';
import { useConfirmDialog } from '../../dialogs/ConfirmDialogContext';
import { api } from '../../lib/api';
import type { DictionaryOption, ParameterType, ParameterScope, RegistryField, RegistryPage } from '../../types/horoshop-parameters';

const service = api.horoshopParameters;
const types = {
  text: 'Рядок', textarea: 'Текстове поле', number: 'Число', boolean: 'Так / Ні',
  select: 'Вибір зі списку', multi: 'Мультивибір', color: 'Колір'
};
const scopes = { variant: 'Модифікація', common: 'Увесь товар' };
interface EditorProps { page: RegistryPage; close: (saved: boolean) => void }

function Lock({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="gs-item mp-lock"><input type="checkbox" checked={checked}
    onChange={(event) => onChange(event.target.checked)} /> Захистити від перезапису через MCP</label>;
}

function Actions({ cancel, pending, error }: { cancel: () => void; pending: boolean; error: Error | null }) {
  return <>
    {error && <p role="alert">{error.message}</p>}
    <div className="gs-actions">
      <button type="submit" className="button button--primary" disabled={pending}>{pending ? 'Зберігаємо…' : 'Зберегти'}</button>
      <button type="button" className="button button--secondary" onClick={cancel} disabled={pending}>Скасувати</button>
      <small>Зміни зберігаються лише в робочому просторі.</small>
    </div>
  </>;
}

function MappingForm({ page, item, close }: EditorProps & { item: RegistryField }) {
  const confirm = useConfirmDialog();
  const [template, setTemplate] = useState(item.template);
  const [label, setLabel] = useState(item.label || (item.key === 'color' ? 'Колір' : ''));
  const [type, setType] = useState(item.type);
  const [scope, setScope] = useState<ParameterScope>(item.scope);
  const [dictionary, setDictionary] = useState(item.dictionary);
  const [locked, setLocked] = useState(true);
  const choices = ['color', 'select', 'multi'].includes(type);
  const save = useMutation({
    mutationFn: (bindOnly: boolean) => {
      if (!template.trim()) throw new Error('Укажіть назву шаблону.');
      if (!bindOnly && (!scope || !label.trim())) throw new Error('Вкажіть українську назву й рівень поля.');
      return service.map({ generation: page.generation, revision: page.revision, categoryIds: [item.categoryId],
        template: template.trim(), fields: bindOnly ? [] : [{ key: item.key, label: label.trim(), type,
          scope: scope || 'common', dictionary: choices && dictionary ? dictionary : undefined, locked }] });
    }, onSuccess: () => close(true)
  });
  const bindOnly = item.template !== template.trim() && page.templates.includes(template.trim());
  async function submit(event: FormEvent) {
    event.preventDefault();
    if ((bindOnly || item.template && item.template !== template.trim()) &&
      !await confirm({ title: 'Змінити шаблон категорії?', message: 'Усі товари категорії «' + item.category +
        '» отримають налаштування шаблону «' + template.trim() + '».', confirmLabel: 'Прив’язати' })) return;
    save.mutate(bindOnly);
  }
  return <form className="gs-panel mp-settings" onSubmit={submit}>
    <div><small>{item.category} · ID {item.categoryId || '—'}</small><h2>{item.key}</h2>
      <small>Приклади з каталогу · {item.examples.join(', ') || 'поки немає значень'}</small></div>
    <label>Шаблон товарів<input value={template} list="mp-templates" required maxLength={180}
      placeholder="Назва шаблону в Хорошопі" onChange={(e) => setTemplate(e.target.value)} /></label>
    <datalist id="mp-templates">{page.templates.map((name) => <option key={name} value={name} />)}</datalist>
    {bindOnly ? <p className="gs-note">Буде застосовано наявні зіставлення цього шаблону. Після прив’язки відкрийте потрібне поле окремо.</p> : <>
      <div className="mp-form-grid">
        <label>Українська назва<input required maxLength={180} value={label} onChange={(e) => setLabel(e.target.value)} /></label>
        <div className="mp-choice">Тип поля
          <StyledSelect ariaLabel="Тип поля" value={type} disabled={item.key === 'color'}
            onChange={(value) => setType(value as ParameterType)}
            options={Object.entries(types).filter(([value]) => (value === 'color') === (item.key === 'color'))
              .map(([value, label]) => ({ value, label }))} />
        </div>
        <div className="mp-choice">Рівень поля
          <StyledSelect ariaLabel="Рівень поля" value={scope} disabled={item.key === 'color'}
            placeholder="Оберіть рівень" onChange={(value) => setScope(value as ParameterScope)}
            options={Object.entries(scopes).map(([value, label]) => ({ value, label }))} />
        </div>
        {choices && <div className="mp-choice">Довідник значень
          <StyledSelect ariaLabel="Довідник значень" value={dictionary} onChange={setDictionary} searchable
            options={[{ value: '', label: 'Відомі значення з каталогу' },
              ...page.dictionaries.map((d) => ({ value: d.name, label: d.name + ' (' + d.count + ')' }))]} />
        </div>}
      </div>
      <small>Зіставлення діє для всіх категорій з цим шаблоном. Спільні поля доступні лише для перегляду.</small>
      <Lock checked={locked} onChange={setLocked} />
    </>}
    <Actions pending={save.isPending} error={save.error} cancel={() => close(false)} />
  </form>;
}

function DictionaryForm({ page, original, close }: EditorProps & { original: string }) {
  const confirm = useConfirmDialog();
  const [name, setName] = useState(original);
  const [text, setText] = useState<string>();
  const [locked, setLocked] = useState(true);
  const source = useQuery({
    queryKey: ['parameter-dictionary', original, page.generation, page.revision], enabled: !!original,
    refetchOnWindowFocus: false, retry: false,
    queryFn: async ({ signal }) => {
      const lines: string[] = [];
      let offset: number | null = 0;
      while (offset !== null) {
        const part = await service.dictionaryValues(original, offset, signal);
        if (part.revision !== page.revision || part.generation !== page.generation) throw new Error('Список змінено. Відкрийте його ще раз.');
        for (const item of part.items) {
          lines.push(item.id || item.hex ? [item.id || '', item.label, item.hex || ''].join('\t') : item.label);
        }
        offset = part.nextOffset;
      }
      return lines.join('\n');
    }
  });
  const content = text ?? source.data ?? '';
  const save = useMutation({
    mutationFn: () => {
      if (!original && page.dictionaries.some((d) => d.name === name.trim())) throw new Error('Список з такою назвою вже існує.');
      const options = content.split(/\r?\n/).filter((line) => line.trim()).map((line): DictionaryOption => {
        const parts = line.split('\t').map((v) => v.trim());
        if (parts.length > 3) throw new Error('Очікується до трьох колонок.');
        return parts.length === 1 ? { label: parts[0] } : { id: parts[0] || undefined, label: parts[1], hex: parts[2] || undefined };
      });
      return service.saveDictionary({ generation: page.generation, revision: page.revision, name: name.trim(),
        options, locked, replace: !!original });
    }, onSuccess: () => close(true)
  });
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (original && !await confirm({ title: 'Оновити список значень?', confirmLabel: 'Оновити',
      message: 'Буде замінено вміст списку «' + original + '» для всіх пов’язаних шаблонів.' })) return;
    save.mutate();
  }
  return <form className="gs-panel mp-settings" onSubmit={submit}>
    <h2>{original || 'Новий список значень'}</h2>
    <label>Назва довідника<input value={name} disabled={!!original} required maxLength={180} onChange={(e) => setName(e.target.value)} /></label>
    <label>Значення<textarea value={content} required disabled={!!original && !source.data} rows={10}
      placeholder={'Чорний\nБілий\nСиній'} onChange={(e) => setText(e.target.value)} /></label>
    <small>Одне значення на рядок. Можна вставити колонки з таблиці через табуляцію — ID, українська назва, колір #RRGGBB. Третя колонка необов’язкова.</small>
    {source.isLoading && <p role="status">Читаємо значення…</p>}
    <Lock checked={locked} onChange={setLocked} />
    <Actions cancel={() => close(false)} pending={save.isPending || (!!original && !source.data)} error={source.error || save.error} />
  </form>;
}

type Editing = { page: RegistryPage } & ({ field: RegistryField } | { dictionary: string });

export function ParameterRegistry({ lists, standards, onBusy }: { lists: boolean; standards: boolean; onBusy: (busy: boolean) => void }) {
  const client = useQueryClient();
  const [editing, setEditing] = useState<Editing>();
  const [offset, setOffset] = useState(0);
  const [category, setCategory] = useState('*');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [onlyNew, setOnlyNew] = useState(false);
  const [saved, setSaved] = useState(false);
  const registry = useQuery({
    queryKey: ['parameter-registry', category, query, onlyNew, offset], retry: false,
    queryFn: ({ signal }) => service.registry({ categoryId: category === '*' ? undefined : category,
      search: query, onlyNew, offset }, signal)
  });
  const page = registry.data;
  function open(value: Editing) {
    setEditing(value); onBusy(true); setSaved(false);
  }
  function close(success: boolean) {
    setEditing(undefined); onBusy(false); setSaved(success);
    if (success) {
      setOffset(0);
      void client.invalidateQueries({ queryKey: ['horoshop-parameters'] });
    }
    void client.invalidateQueries({ queryKey: ['parameter-registry'] });
  }
  if (editing && standards && 'field' in editing) return <StandardForm item={editing.field} close={close} />;
  if (editing) return 'field' in editing ?
    <MappingForm page={editing.page} item={editing.field} close={close} /> :
    <DictionaryForm page={editing.page} original={editing.dictionary} close={close} />;
  const dictionaries = page?.dictionaries.filter((d) => d.name.toLowerCase().includes(search.toLowerCase())) || [];
  return <section className="gs-panel mp-registry">
    <div className="gs-heading">
      <h2>{standards ? 'Стандарти характеристик' : lists ? 'Списки значень' : 'Довідник параметрів'}</h2>
      {page && lists && <button className="button button--primary" type="button" onClick={() => open({ page, dictionary: '' })}>Новий список</button>}
    </div>
    <p>{standards ? 'Оберіть зіставлену характеристику, щоб закріпити формат для шаблону, додати відповідники й перевірити дублікати.' :
      lists ? 'Списки можна використовувати для кількох шаблонів. Тут зберігаються й варіанти, яких ще немає в товарах.' :
      'Ключі надходять із синхронізованого каталогу. Перевірте назву, тип і рівень поля за шаблоном Хорошопа.'}</p>
    {saved && <p className="gs-note" role="status">Збережено в робочому просторі.</p>}
    <form className="gs-actions" onSubmit={(e) => { e.preventDefault(); if (!lists) { setQuery(search.trim()); setOffset(0); } }}>
      <input type="search" aria-label="Пошук у довіднику" placeholder={lists ? 'Назва списку' : 'Ключ, назва або шаблон'}
        value={search} onChange={(e) => setSearch(e.target.value)} />
      {!lists && <>
        <button className="button button--secondary" type="submit">Знайти</button>
        <div className="mp-categories"><StyledSelect ariaLabel="Категорія каталогу" searchable value={category}
          options={[{ value: '*', label: 'Усі категорії' }, ...(page?.categories || []).map((c) => ({
            value: c.id, label: c.title + (c.id ? ' · ' + c.id : '') }))]}
          onChange={(v) => { setOffset(0); setCategory(v); }} /></div>
        <label className="gs-item"><input type="checkbox" checked={onlyNew} onChange={(e) => {
          setOffset(0); setOnlyNew(e.target.checked);
        }} /> Лише нові ({page?.newCount ?? '…'})</label>
      </>}
      <button type="button" className="gs-link" disabled={registry.isFetching} onClick={() => void registry.refetch()}>Оновити</button>
    </form>
    {registry.isFetching && <p role="status">Завантажуємо довідник…</p>}
    {registry.error && <p role="alert">{registry.error.message}</p>}
    {page && (lists ? <>
      {!dictionaries.length && <p>Поки немає списків за цим запитом.</p>}
      {dictionaries.map((d) => <article className="mp-dictionary" key={d.name}>
        <span><b>{d.name}</b><small>Значень · {d.count}{d.locked && ' · Захищено'}</small></span>
        <button className="button button--secondary" onClick={() => open({ page, dictionary: d.name })}>Редагувати</button>
      </article>)}
    </> : <>
      <small>Знайдено полів за категоріями · {page.total}</small>
      {page.items.map((item) => <article key={JSON.stringify([item.categoryId, item.key])} className="mp-mapping">
        <div><strong>{item.label || item.key}</strong>{item.isNew && <em>Новий</em>}
          <small>{item.label && item.key + ' · '}{item.category}</small>
          <small>{item.template || 'Без шаблону'}{item.locked && ' · Захищено'}</small>
        </div>
        <div>{item.isNew ? 'Тип не підтверджено' : types[item.type]}
          <small>{item.scope ? scopes[item.scope] : 'Рівень не визначено'}</small>
          {item.dictionary && <small>{item.dictionary}</small>}
        </div>
        <div><small>У каталозі · {item.observedCount} значень</small>
          <small className="mp-example">{item.examples.join(', ') || 'Порожнє поле'}</small></div>
        <button type="button" className="button button--secondary"
          disabled={standards && item.isNew} onClick={() => open({ page, field: item })}>
          {standards ? item.isNew ? 'Потрібне зіставлення' : 'Перевірити формат' : item.isNew ? 'Зіставити' : 'Редагувати'}</button>
      </article>)}
      {(offset > 0 || page.nextOffset !== null) && <div className="gs-heading">
        <button type="button" className="button button--secondary" disabled={!offset} onClick={() => setOffset(offset - 25)}>Назад</button>
        <span>{offset + 1}–{offset + page.items.length} із {page.total}</span>
        <button type="button" className="button button--secondary" disabled={page.nextOffset === null}
          onClick={() => setOffset(page.nextOffset ?? offset)}>Далі</button>
      </div>}
    </>)}
  </section>;
}
