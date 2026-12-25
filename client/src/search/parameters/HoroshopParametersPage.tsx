import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { useConfirmDialog } from '../../dialogs/ConfirmDialogContext';
import { api } from '../../lib/api';
import type { ParameterField, ParameterOperation, ParameterChange, ParameterRow } from '../../types/horoshop-parameters';
import type { ParameterSelectionResult } from '../../types/horoshop-selections';
import { ParameterRegistry } from './ParameterRegistry';
import { ParameterFill } from './ParameterFill';
import { ParameterTransferDialog } from './ParameterTransferDialog';
import { FieldControl } from './FieldControl';
import { SelectionPicker } from '../selections/SelectionPicker';
import '../../styles/horoshop-parameters.css';

const parameters = api.horoshopParameters;
const statuses = { preview: 'Попередній перегляд', running: 'Передається', verified: 'Підтверджено', sent: 'Передано',
  unverified: 'Не вдалося перевірити', partial: 'Частково підтверджено', failed: 'Не збігається' };
const fieldKinds = { color: 'Колір', variant: 'Параметр модифікації', different: 'Відрізняється у варіантів',
  characteristic: 'Характеристика шаблону' };

function cellKey(row: ParameterRow | ParameterChange, key: string) {
  return (row.modificationId || row.productId) + ':' + key;
}

function deliveryNote(op: ParameterOperation) {
  if (!op.delivery || op.checkedAt) return '';
  return { sent: 'Передано. Перевіримо під час синхронізації.',
    timeout: 'Час очікування відповіді вичерпано. Перевірте результат перед повторною передачею.',
    rate_limited: 'Хорошоп повідомив про ліміт запитів. Дочекайтеся синхронізації.',
    unknown: 'Результат передачі невідомий. Перевірте його перед повторною передачею.' }[op.delivery];
}

function Values({ operation }: { operation: ParameterOperation }) {
  return <div className="mp-values">
    {operation.changes.map((change, index) => {
      const result = operation.results[index];
      return <div key={change.sku + ':' + change.key} className="mp-change">
        <span><b>{change.title}</b><small>{change.sku} · {change.label}</small>
          {change.scope === 'common' ? <small>Увесь товар</small> :
            ['different', 'characteristic'].includes(change.kind) && <small>Звірте призначення поля в шаблоні</small>}</span>
        <span className="mp-pair"><del>{change.before || 'Не заповнено'}</del> → <strong>{change.value}</strong></span>
        {operation.status === 'sent' ? <span>Очікує перевірки</span> : result && <span className={result.status === 'verified' ? 'mp-ok' : 'gs-danger'}>
          {statuses[result.status]}{result.status === 'failed' && <small>У магазині — {result.actual || 'порожньо'}</small>}</span>}
      </div>;
    })}
  </div>;
}

function Editor({ selection, onBusy }: { selection: ParameterSelectionResult; onBusy: (busy: boolean) => void }) {
  const id = selection.selectionId;
  const confirm = useConfirmDialog();
  const client = useQueryClient();
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState('');
  const [text, setText] = useState('');
  const [live, setLive] = useState(false);
  const [history, setHistory] = useState(false);
  const [edits, setEdits] = useState<Record<string, ParameterChange>>({});
  const [result, setResult] = useState<ParameterOperation>();
  const changes = Object.values(edits);
  const draft = useQuery({
    queryKey: ['parameter-fill', id, selection.revision, 'editor'],
    queryFn: ({ signal }) => parameters.draft(id, signal),
    refetchInterval: query => query.state.data?.status === 'running' ? 5000 : false,
    retry: false
  });
  const suggestions = new Map(draft.data?.changes.map(c => [cellKey(c, c.key), c]));
  const count = suggestions.size + changes.filter(c => !suggestions.has(cellKey(c, c.key))).length;
  const page = useQuery({
    queryKey: ['horoshop-parameters', id, selection.revision, offset, search, live],
    queryFn: ({ signal }) => parameters.list(id, offset, search, live, signal),
    enabled: !history, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false
  });
  const operations = useQuery({
    queryKey: ['horoshop-parameter-history', id], queryFn: ({ signal }) => parameters.history(id, signal),
    enabled: history, retry: false
  });
  const preview = useMutation({
    onMutate: () => { onBusy(true); setResult(undefined); },
    mutationFn: () => {
      const manual = changes.map(change => ({ ...change, value: change.value.trim() }));
      const ref = draft.data;
      return ref?.fillId && ref.reviewRevision && suggestions.size
        ? parameters.previewFill({ selectionId: id, fillId: ref.fillId, reviewRevision: ref.reviewRevision }, manual)
        : parameters.preview(id, selection.revision, manual);
    },
    retry: false
  });
  async function refreshLocal() {
    setLive(false);
    await Promise.all([
      client.invalidateQueries({ queryKey: ['horoshop-parameters', id], refetchType: 'none' }),
      client.invalidateQueries({ queryKey: ['horoshop-parameter-history', id] }),
      client.invalidateQueries({ queryKey: ['parameter-fill', id] }),
      ...(!live && !history ? [page.refetch()] : [])
    ]);
  }
  const verify = useMutation({
    mutationFn: parameters.verify, retry: false,
    onSuccess: async operation => {
      if (operation.operationId === result?.operationId) setResult(operation);
      await refreshLocal();
    }
  });
  function checkButton(operation: ParameterOperation) {
    if (!deliveryNote(operation)) return null;
    return <div className="gs-actions">
      <button type="button" className="button button--secondary" disabled={verify.isPending || publish.isPending}
        onClick={() => verify.mutate(operation.operationId)}>
        {verify.isPending && verify.variables === operation.operationId ? 'Звіряємо…' : 'Перевірити в Хорошопі'}
      </button>
      {verify.variables === operation.operationId && verify.error && <small role="alert">{verify.error.message}</small>}
    </div>;
  }
  const publish = useMutation({
    mutationFn: (operationId: string) => parameters.publish(operationId), retry: false,
    onSuccess: async (operation) => {
      setResult(operation);
      setEdits({});
      preview.reset();
      await refreshLocal();
      onBusy(false);
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: ['horoshop-parameter-history', id] });
    }
  });
  const pending = preview.isPending || publish.isPending || verify.isPending;
  const reviewing = !preview.isIdle;
  const stale = (!!page.data && page.data.revision !== selection.revision) ||
    (!!draft.data && draft.data.revision !== selection.revision);
  const invalid = changes.some((change) => !change.value.trim());
  function changeField(row: ParameterRow, field: ParameterField, value: string) {
    const key = cellKey(row, field.key);
    const updated = { ...edits };
    const before = field.value;
    if (value === (suggestions.get(key)?.value ?? before)) delete updated[key];
    else updated[key] = { productId: row.productId, modificationId: row.modificationId, sku: row.sku,
      key: field.key, before, value };
    setEdits(updated);
    onBusy(Object.keys(updated).length > 0);
    setResult(undefined);
    preview.reset();
    publish.reset();
  }
  async function reset() {
    if (!await confirm({ title: 'Скасувати зміни?', message: 'Введені значення на всіх сторінках цієї вибірки буде втрачено.',
      confirmLabel: 'Скасувати зміни', cancelLabel: 'Залишити' })) return;
    setEdits({}); setResult(undefined); preview.reset(); publish.reset(); onBusy(false);
    void page.refetch();
  }
  function closePreview() {
    const unchanged = preview.data?.status === 'unchanged';
    if (unchanged) setEdits({});
    onBusy(!unchanged && changes.length > 0);
    preview.reset();
    publish.reset();
    if (unchanged || preview.isError || publish.isError) {
      void draft.refetch();
      if (!live) void page.refetch();
    }
  }
  function searchRows(event: FormEvent) {
    event.preventDefault();
    setSearch(text.trim());
    setOffset(0);
  }
  function input(row: ParameterRow, field: ParameterField) {
    const key = cellKey(row, field.key);
    const manual = edits[key];
    const auto = suggestions.get(key);
    const proposed = manual ?? auto;
    const changed = proposed && proposed.value !== field.value;
    return <div className={'mp-input' + (changed ? ' is-changed' : '')} key={key}>
      <span title={field.key}>{field.label}</span>
      <FieldControl field={field} sku={row.sku} value={proposed?.value ?? field.value}
        disabled={!field.editable || stale || pending || reviewing || draft.isPending} onChange={(value) => changeField(row, field, value)} />
      {manual || changed ? <small>{field.scope === 'common' && 'Увесь товар · '}{!manual && 'Авто · '}Було · {field.value || 'порожньо'}
        {manual && <button type="button" className="gs-link" disabled={pending}
          onClick={() => changeField(row, field, auto?.value ?? field.value)}>Скасувати</button>}</small>
        : <small>{!field.editable ? 'Лише перегляд' : field.scope === 'common' ? 'Спільна для всіх модифікацій' :
          field.dictionary || (['select','multi'].includes(field.type) && field.options.length ? 'Варіанти з каталогу' : fieldKinds[field.kind])}</small>}
    </div>;
  }
  return <>
    <div className="gs-heading">
      <div className="gs-tabs">
        <button type="button" aria-pressed={!history} disabled={pending} onClick={() => setHistory(false)}>Параметри</button>
        <button type="button" aria-pressed={history} disabled={pending} onClick={() => setHistory(true)}>Мої передачі</button>
      </div>
      <small>{page.data?.name}</small>
    </div>
    {history ? <section className="gs-panel">
      <h2>Останні передачі цієї вибірки</h2>
      {operations.isFetching && <p role="status">Завантажуємо історію…</p>}
      {operations.error && <p role="alert">{operations.error.message}</p>}
      {operations.data?.operations.length === 0 && <p>Ще немає передач.</p>}
      {operations.data?.operations.map((op) => <details key={op.operationId}>
        <summary>{new Date(op.createdAt).toLocaleString('uk-UA')} · {deliveryNote(op) || statuses[op.status]} · {op.changes.length} змін</summary>
        {checkButton(op)}
        <Values operation={op} />
      </details>)}
    </section> : <>
      <section className="gs-panel mp-actions">
        <div className="gs-heading">
          <div>
            <strong>{count ? 'Відібрано полів · ' + count : 'Змін немає'}</strong>
            <small>{draft.isPending ? 'Завантажуємо чернетку…' : suggestions.size
              ? 'Автозаповнення · ' + suggestions.size + ' · Ручні правки · ' + changes.length
              : 'Ручні правки та відібрані характеристики з усіх сторінок'}</small>
          </div>
          <div className="gs-actions">
            {changes.length > 0 && <button type="button" className="gs-link" disabled={pending}
              onClick={() => void reset()}>Скасувати ручні правки</button>}
            <button type="button" className="button button--primary"
              disabled={!count || pending || stale || invalid || draft.isPending || draft.isError}
              onClick={() => preview.mutate()}>Передати в Хорошоп</button>
          </div>
        </div>
        {invalid && <p role="alert">Заповніть непорожні значення.</p>}
        {draft.error && <p role="alert">{draft.error.message} <button className="gs-link" onClick={() => void draft.refetch()}>Оновити</button></p>}
        {result && <div role="status">
          <strong>{deliveryNote(result) || statuses[result.status] + ' · ' + result.results.filter(r => r.status === 'verified').length + ' із ' + result.changes.length}</strong>
          {checkButton(result)}
          {result.status !== 'verified' && <details><summary>Результати передачі</summary><Values operation={result} /></details>}
        </div>}
      </section>
      {reviewing && <ParameterTransferDialog preview={preview.data} sending={publish.isPending}
        error={preview.error?.message ?? (publish.error ? publish.error.message + ' Перевірте результат у «Мої передачі».' : undefined)}
        onClose={closePreview} onConfirm={operationId => publish.mutate(operationId)} />}
      <section className="gs-panel">
        <div className="gs-heading">
          <form className="gs-actions" onSubmit={searchRows}>
            <input type="search" aria-label="Назва або артикул" placeholder="Назва або артикул" value={text} onChange={(event) => setText(event.target.value)} />
            <button className="button button--secondary" type="submit">Знайти</button>
            {search && <button type="button" className="gs-link" onClick={() => { setText(''); setSearch(''); setOffset(0); }}>Скинути</button>}
          </form>
          <div className="gs-actions">
            <label className="mp-source"><input type="checkbox" checked={live} disabled={changes.length > 0}
              onChange={(event) => setLive(event.target.checked)} /> Дані з Хорошопа</label>
            <button className="button button--secondary" type="button" disabled={pending || page.isFetching}
              onClick={() => { void page.refetch(); void draft.refetch(); }}>Оновити</button>
          </div>
        </div>
        <small>{live ? 'Поточні значення з API Хорошопа' : 'Локальні дані останньої синхронізації або ручної перевірки.'}
          {' · '}{page.data?.total || 0} позицій. Кожний артикул редагується окремо.</small>
        {stale && <p role="alert">Склад вибірки змінено. Скасуйте незбережені зміни й застосуйте вибірку повторно.</p>}
        {page.isFetching && <p role="status">Завантажуємо параметри…</p>}
        {page.error && <p role="alert">{page.error.message}</p>}
        {page.data?.items.length === 0 && <p>Позицій не знайдено.</p>}
        {page.data?.items.map((row) => {
          const main = row.fields.filter((field) => field.kind === 'color' || field.kind === 'variant' || field.kind === 'different');
          const extra = row.fields.filter((field) => !main.includes(field));
          return <article key={row.modificationId || row.productId} className="mp-row">
            <div className="mp-product">
              {row.imageUrl ? <img alt="" loading="lazy" src={row.imageUrl} /> : <Icon name="productCard" size={24} />}
              <div><b>{row.title}</b><small>{row.sku} · {row.modificationId ? 'Модифікація' : 'Товар'}</small>
                {row.template && <small>Шаблон · {row.template}</small>}
                {row.productSku !== row.sku && <small>Батьківський артикул · {row.productSku}</small>}</div>
            </div>
            <div>{row.error && <p role="alert">{row.error}</p>}
              <div className="mp-fields">{main.map((field) => input(row, field))}</div>
              {extra.length > 0 && <details className="mp-extra">
                <summary>Інші характеристики ({extra.length})</summary>
                <small>Перевірте в шаблоні, які з них визначають модифікацію. Спільні характеристики можуть стосуватися всього товару.</small>
                <div className="mp-fields">{extra.map((field) => input(row, field))}</div>
              </details>}
            </div>
          </article>;
        })}
        {page.data && (offset > 0 || page.data.nextOffset !== null) && <div className="gs-heading">
          <button type="button" className="button button--secondary" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 25))}>Назад</button>
          <span>{offset + 1}–{offset + page.data.items.length} із {page.data.total}</span>
          <button type="button" className="button button--secondary" disabled={page.data.nextOffset === null}
            onClick={() => setOffset(page.data?.nextOffset ?? offset)}>Далі</button>
        </div>}
      </section>
    </>}
  </>;
}

export function HoroshopParametersPage() {
  const access = useQuery({ queryKey: ['tool-access'], queryFn: ({ signal }) => api.users.toolAccess(signal) });
  const [active, setActive] = useState<ParameterSelectionResult>();
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [params] = useSearchParams();
  const initial = params.get('tab');
  const [tab, setTab] = useState<'editor' | 'fields' | 'lists' | 'fill' | 'standards'>(
    initial === 'fields' || initial === 'lists' || initial === 'fill' || initial === 'standards' ? initial : 'editor');
  return <div className="gs-page mp-page">
    <header><p className="eyebrow">Керування Хорошопом через API</p>
      <h1>Модифіковані параметри товарів</h1>
      <p>Перегляньте результати автозаповнення, внесіть правки й передайте їх у Хорошоп.</p>
    </header>
    {access.data && !access.data.includes('horoshop_selections') ? <p role="alert">Для роботи потрібен також доступ до вибірок товарів Хорошоп.</p> : <>
      <div className="gs-tabs mp-navigation" aria-label="Розділи параметрів">
        {([['editor', 'Редактор'], ['fill', 'Автозаповнення'], ['fields', 'Довідник параметрів'],
          ['lists', 'Списки значень'], ['standards', 'Стандарти характеристик']] as const).map(([id, title]) =>
          <button key={id} type="button" disabled={busy && tab !== id} aria-pressed={tab === id}
            onClick={() => setTab(id)}>{title}</button>)}
      </div>
      {tab !== 'editor' && tab !== 'fill' ? <ParameterRegistry key={tab} lists={tab === 'lists'} standards={tab === 'standards'} onBusy={setBusy} /> : <>
      <SelectionPicker tool="parameters" disabled={busy} onParameters={(selection) => {
        setActive(selection); setVersion((value) => value + 1);
      }} />
      {active && tab === 'fill' ? <ParameterFill key={version} selection={active} onEditor={() => setTab('editor')} onBusy={setBusy} /> :
        active ? <Editor key={version} selection={active} onBusy={setBusy} /> :
        <section className="gs-panel mp-empty">
          <Icon name="viewList" size={28} /><h2>Оберіть глобальну вибірку</h2>
          <p>Після застосування тут з’являться модифікації та значення їхніх параметрів.</p>
          <Link className="gs-link" to="/tools/horoshop-selections">Перейти до вибірок</Link>
        </section>}
      </>}
    </>}
  </div>;
}
