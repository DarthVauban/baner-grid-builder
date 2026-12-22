import { useState, type ComponentType } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { StyledSelect } from '../../components/StyledSelect';
import { useConfirmDialog } from '../../dialogs/ConfirmDialogContext';
import { api } from '../../lib/api';
import type { FillFilter, FillItem, ParameterOperation } from '../../types/horoshop-parameters';
import type { ParameterSelectionResult } from '../../types/horoshop-selections';

const service = api.horoshopParameters;
const filters: Record<FillFilter, string> = { all: 'Усі позиції', ready: 'Заповнено', partial: 'Частково',
  missing: 'Без пропозицій', created: 'Нові значення', issues: 'Пропуски й помилки', pending: 'У черзі',
  working: 'У роботі', unchanged: 'Без змін' };
const reasons: Record<string, string> = { missing: 'Не знайдено', conflict: 'Джерела суперечать одне одному',
  format: 'Не підтверджено формат', protected: 'Довідник захищено', unmapped: 'Перевірте зіставлення і тип поля',
  unconfirmed: 'Недостатньо підтверджень', verified: 'Підтверджено в Хорошопі', failed: 'Значення не збігається',
  unverified: 'Передачу не перевірено', running: 'Передається' };
const states = { running: 'Пошук', paused: 'На паузі', finished: 'Завершено' };
const confidence = { high: 'висока', medium: 'середня', low: 'низька' };
type Props = { selection: ParameterSelectionResult; Values: ComponentType<{ operation: ParameterOperation }>;
  onBusy: (busy: boolean) => void };

function Evidence({ field }: { field: FillItem['fields'][number] }) {
  return <div className="mp-evidence">
    <b>{field.label}</b>
    {field.value && <strong>{field.value.split(';').join(', ')}</strong>}
    {field.created.length > 0 && <small className="mp-ok">Додано до довідника · {field.created.join(', ')}</small>}
    {field.issue && <span className="mp-skip">{reasons[field.issue]}{field.proposed.length ? ' · ' + field.proposed.join(', ') : ''}</span>}
    {field.publication && <span>{reasons[field.publication]}</span>}
    {field.evidence && <small>{field.evidence}</small>}
    <div className="gs-actions">{field.confidence && <small>Впевненість · {confidence[field.confidence]}</small>}
      {field.sources.map((url, index) => <a key={index} className="gs-link" href={url} target="_blank" rel="noreferrer">
        {new URL(url).hostname} ↗</a>)}
    </div>
  </div>;
}

export function ParameterFill({ selection, Values, onBusy }: Props) {
  const { selectionId, revision } = selection;
  const [filter, setFilter] = useState<FillFilter>('all');
  const [offset, setOffset] = useState(0);
  const [copied, setCopied] = useState('');
  const [operation, setOperation] = useState<ParameterOperation & { remaining?: number }>();
  const client = useQueryClient();
  const confirm = useConfirmDialog();
  const key = ['parameter-fill', selectionId, revision];
  const page = useQuery({
    queryKey: [...key, filter, offset],
    queryFn: ({ signal }) => service.fillStatus(selectionId, filter, offset, signal),
    refetchInterval: result => result.state.data?.fillId && result.state.data.status === 'running' ? 5000 : false,
    retry: false
  });
  const data = page.data?.fillId ? page.data : undefined;
  const ref = { selectionId, fillId: data?.fillId || '' };
  const draft = { ...ref, reviewRevision: data?.reviewRevision || 0 };
  const done = data?.status === 'finished';
  const change = useMutation({
    mutationFn: async (run: () => Promise<unknown>) => { await run(); },
    onMutate: () => onBusy(true),
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: key });
      void client.invalidateQueries({ queryKey: ['parameter-registry'] });
      void client.invalidateQueries({ queryKey: ['horoshop-parameters'] });
      onBusy(false);
    }
  });
  const busy = change.isPending;
  const command = 'Mobile Trend Workspace, автоматично заповни порожні характеристики вибірки Хорошоп ' +
    selectionId + ' за допомогою 10 субагентів. Підготуй звіт без передачі в магазин.';
  async function copy() {
    try { await navigator.clipboard.writeText(command); setCopied('Завдання скопійовано'); }
    catch { setCopied(command); }
  }
  async function retry(item: FillItem) {
    if (await confirm({ title: 'Повторити пошук для ' + item.sku + '?',
      message: 'Попередні пропозиції цієї позиції буде скинуто. Для пошуку запустіть завдання в Codex.', confirmLabel: 'Повторити' })) {
      change.mutate(async () => { await service.retryFill(draft, [item.jobId]); setFilter('all'); setOffset(0); });
    }
  }
  async function publish(op: ParameterOperation) {
    if (await confirm({ title: 'Передати зміни в Хорошоп?', confirmLabel: 'Передати в Хорошоп',
      message: 'Вибірка «' + op.selectionName + '». Буде передано лише показані зміни (' + op.changes.length + ').' })) {
      change.mutate(async () => { setOperation(undefined); setOperation(await service.publish(op.operationId)); });
    }
  }
  if (page.data && page.data.revision !== revision) return <p role="alert">Вибірка змінилася. Застосуйте її знову.</p>;
  return <section className="gs-panel mp-fill">
    <div className="gs-heading">
      <h2>Автозаповнення {data && '· ' + states[data.status]}</h2>
      <button className="gs-link" disabled={busy || page.isFetching} onClick={() => void page.refetch()}>Оновити звіт</button>
    </div>
    {page.isPending && <p role="status">Завантажуємо чергу…</p>}
    {(page.error || change.error) && <p role="alert">{(page.error || change.error)?.message}</p>}
    {operation ? <>
      <h3>{operation.status === 'preview' ? 'Перевірте перед передачею' : 'Результат передачі'}</h3>
      <Values operation={operation} />
      {!!operation.remaining && <p>Після цієї групи залишиться ще {operation.remaining} змін.</p>}
      <div className="gs-actions">
        {operation.status === 'preview' && <button className="button button--primary" disabled={busy}
          onClick={() => void publish(operation)}>Передати в Хорошоп</button>}
        <button className="gs-link" disabled={busy} onClick={() => setOperation(undefined)}>До звіту</button>
      </div>
    </> : <>
      {!done && <div className="gs-note">
        <p>Запустіть пошук у Codex із плагіном Mobile Trend Workspace. До 10 виконавців перевірятимуть лише порожні поля модифікацій.
          Нові значення автоматично потраплять у довідник робочого простору. Передачу в магазин ви підтверджуєте окремо.</p>
        <div className="gs-actions">
          {page.data?.fillId === null && <button className="button button--primary" disabled={busy}
            onClick={() => change.mutate(() => service.startFill(selectionId, revision))}>Створити чергу</button>}
          <button className="button button--secondary" onClick={() => void copy()}>Скопіювати завдання для Codex</button>
          {data && <button className="gs-link" disabled={busy} onClick={() => change.mutate(() =>
            service.controlFill(ref, data.status === 'paused' ? 'resume' : 'pause'))}>
            {data.status === 'paused' ? 'Відновити чергу' : 'Призупинити'}</button>}
          {data && data.done === data.total && <button className="gs-link" disabled={busy}
            onClick={() => change.mutate(() => service.controlFill(ref, 'finish'))}>Завершити</button>}
        </div>
        {copied && <small role="status">{copied}</small>}
      </div>}
      {data && <>
        <div className="gs-heading"><b>Опрацьовано {data.done} із {data.total}</b>
          <small>Виконавців у роботі · {data.working} із {data.workerLimit} · У черзі {data.pending}</small></div>
        <progress value={data.done} max={data.total} aria-label="Опрацьовані позиції" />
        {data.workers.length > 0 && <div className="gs-actions">{data.workers.map(w =>
          <span key={w.worker} className="mp-worker">№{w.worker} · {w.sku}</span>)}</div>}
        <div className="mp-metrics">{Object.entries({ 'Пропозицій': data.proposed, 'Додано значень': data.created,
          'Пропущено полів': data.skipped, 'Вже заповнено': data.skippedExisting, 'Відібрано': data.accepted,
          'Підтверджено': data.published }).map(([label, count]) => <div key={label}><small>{label}</small><b>{count}</b></div>)}</div>
        <div className="gs-heading">
          <div className="mp-categories"><StyledSelect ariaLabel="Фільтр звіту" value={filter}
            onChange={v => { setFilter(v as FillFilter); setOffset(0); }}
            options={Object.entries(filters).map(([value, label]) => ({ value, label }))} /></div>
          {done && <div className="gs-actions">
            {[true, false].map(accept => <button key={String(accept)} className="gs-link"
              disabled={busy || (accept ? data.proposed <= data.accepted + data.published : !data.accepted)}
              onClick={() => change.mutate(() => service.reviewFill(draft, accept))}>
              {accept ? 'Вибрати весь звіт' : 'Зняти всі позначки'}</button>)}
            <button className="button button--primary" disabled={busy || !data.accepted}
              onClick={() => change.mutate(async () => setOperation(await service.previewFill(draft)))}>
              Перевірити зміни ({Math.min(100, data.accepted)})</button>
          </div>}
        </div>
        {!data.items.length && <p>За цим фільтром позицій немає.</p>}
        {data.items.map(item => <article className="mp-row" key={item.jobId}>
          <div><b>{item.title}</b><small>{item.sku} · {filters[item.status]}</small>
            {item.lastIssue && <small className="gs-danger">{item.lastIssue}</small>}
            {done && !item.fields.some(f => f.publication) && <button className="gs-link" disabled={busy}
              onClick={() => void retry(item)}>Повторити пошук</button>}</div>
          <div className="mp-values">
            {!!item.skippedExisting && <small>Залишено без змін · {item.skippedExisting}</small>}
            {item.fields.map(field => <div className="mp-answer" key={field.key}>
              {field.value && !field.publication && <input type="checkbox" aria-label={field.label + ' · ' + item.sku}
                checked={field.accepted} disabled={!done || busy} onChange={() =>
                  change.mutate(() => service.reviewFill(draft, !field.accepted, item.jobId, field.key))} />}
              <Evidence field={field} />
            </div>)}
          </div>
        </article>)}
        {(offset > 0 || data.nextOffset !== null) && <div className="gs-heading">
          <button className="gs-link" disabled={!offset} onClick={() => setOffset(offset - 15)}>Назад</button>
          <span>{offset + 1}–{offset + data.items.length} із {data.matched}</span>
          <button className="gs-link" disabled={data.nextOffset === null} onClick={() => setOffset(data.nextOffset ?? offset)}>Далі</button>
        </div>}
      </>}
    </>}
  </section>;
}
