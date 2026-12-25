import { useEffect, useRef } from 'react';
import type { ParameterPreview } from '../../types/horoshop-parameters';

interface Props {
  preview?: ParameterPreview;
  sending: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: (operationId: string) => void;
}

export function ParameterTransferDialog({ preview, sending, error, onClose, onConfirm }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const changes = preview?.changes ?? [];
  const products = new Map<string, typeof changes>();
  for (const change of changes) {
    const group = products.get(change.sku) ?? [];
    group.push(change);
    products.set(change.sku, group);
  }
  return <dialog className="mp-transfer" ref={ref} aria-labelledby="mp-transfer-title"
    onCancel={event => { event.preventDefault(); if (!sending) onClose(); }}>
    <header className="gs-heading">
      <div>
        <h2 id="mp-transfer-title">Передача в Хорошоп</h2>
        {preview && <small>{preview.selectionName} · Артикулів {products.size} · Змін {changes.length}</small>}
      </div>
      <button type="button" className="gs-link" aria-label="Закрити" disabled={sending} onClick={onClose}>×</button>
    </header>
    <div className="mp-transfer-list">
      {!preview && !error && <p role="status">Порівнюємо з даними робочого простору…</p>}
      {preview?.status === 'unchanged' && <p role="status">Усі значення збігаються з локальними даними. Передавати нічого.</p>}
      {changes.length > 0 && <>
        <div className="mp-diff mp-diff-head"><span>Характеристика</span><span>У робочому просторі</span><span>Передамо</span></div>
        {Array.from(products, ([sku, fields]) => <section key={sku}>
          <h3><span>{sku}</span> {fields[0].title}</h3>
          {fields.map(field => <div className="mp-diff" key={field.key}>
            <span title={field.key}>{field.label}{field.scope === 'common' && <small className="mp-common">Увесь товар</small>}</span>
            <span className="mp-before">{field.before || 'Не заповнено'}</span>
            <strong>{field.value}</strong>
          </div>)}
        </section>)}
      </>}
    </div>
    <footer>
      {error && <p role="alert">{error}</p>}
      {!!changes.length && <small>Усі зміни підуть одним запитом. Локальні дані можуть відрізнятися від значень у магазині.</small>}
      {changes.some(c => c.scope === 'common' || c.kind === 'different' || c.kind === 'characteristic') &&
        <small>Спільні характеристики можуть змінитися для всіх модифікацій товару.</small>}
      <div className="gs-heading">
        <button type="button" className="button button--secondary" disabled={sending} onClick={onClose}>До редагування</button>
        {preview?.operationId && !error &&
          <button type="button" className="button button--primary" disabled={sending}
            onClick={() => onConfirm(preview.operationId)}>
            {sending ? 'Передаємо…' : 'Підтвердити й передати (' + changes.length + ')'}
          </button>}
      </div>
    </footer>
  </dialog>;
}
