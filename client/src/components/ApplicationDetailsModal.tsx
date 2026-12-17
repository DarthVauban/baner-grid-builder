import { useEffect, useState } from 'react';
import { applicationStatusLabels, formatApplicationDate } from '../lib/application';
import { copyToClipboard } from '../lib/banner-generator';
import { tradeInApplicationDetails } from '../lib/trade-in-application';
import { useToast } from '../toast/ToastContext';
import type { ApplicationRecord, ApplicationStatus } from '../types/application';
import { Icon } from './Icon';
import { StyledSelect } from './StyledSelect';
import { TradeInApplicationDetails } from './TradeInApplicationDetails';

interface Props {
  application: ApplicationRecord;
  busy?: boolean;
  onClose: () => void;
  onShare: (application: ApplicationRecord) => void;
  onStatus: (application: ApplicationRecord, status: ApplicationStatus, comment: string) => void;
  onClaim: (application: ApplicationRecord) => void;
  onComment: (application: ApplicationRecord, text: string) => void;
  canDelete?: boolean;
  deleteBusy?: boolean;
  onDelete?: (application: ApplicationRecord, code: string) => Promise<void> | void;
}

function ProductImagePreview({ src }: { src?: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [src]);

  if (!src || failed) return <span><Icon name="productSelection" size={30} /></span>;
  return <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

export function ApplicationDetailsModal({ application, busy, onClose, onShare, onStatus, onClaim, onComment, canDelete = false, deleteBusy = false, onDelete }: Props) {
  const [status, setStatus] = useState<ApplicationStatus>(application.status);
  const [statusComment, setStatusComment] = useState('');
  const [comment, setComment] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteCode, setDeleteCode] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const { showToast } = useToast();

  useEffect(() => setStatus(application.status), [application.status]);
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (deleteOpen) setDeleteOpen(false);
      else onClose();
    };
    document.addEventListener('keydown', close);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', close);
    };
  }, [deleteOpen, onClose]);

  const productTitle = application.product?.title || application.pageTitle || 'Товар не визначено';
  const sourceUrl = application.product?.url || application.sourceUrl;
  const productCode = application.product?.productCode || '';
  const legacyCustomerName = [application.customer.firstName, application.customer.lastName].filter(Boolean).join(' ');
  const dialogTitle = legacyCustomerName || application.campaignName || application.formName;
  const utmEntries = Object.entries(application.utm || {}).filter(([, value]) => value);
  const canClaim = application.status === 'new' && !application.assignedManager;
  const tradeIn = tradeInApplicationDetails(application);
  const detailValues = tradeIn ? application.values.filter((value) => !tradeIn.displayedKeys.has(value.key)) : application.values;
  const storeIdField = tradeIn ? detailValues.find(({ key }) => key === 'trade_in_store_id') : undefined;
  const summaryValues = detailValues.filter((value) => (value.showInSummary || value === storeIdField) && !value.systemFieldType);
  const workflowValues = detailValues.filter((value) => value.stepId || value.stepTitle);
  const additionalValues = detailValues.filter((value) => (
    !value.showInSummary
    && value !== storeIdField
    && !value.systemFieldType
    && !value.stepId
    && !value.stepTitle
  ));
  const workflowSteps = Array.from(workflowValues.reduce((groups, value) => {
    const key = value.stepId || value.stepTitle || 'workflow-step';
    const existing = groups.get(key);
    if (existing) existing.values.push(value);
    else groups.set(key, {
      id: key,
      title: value.stepTitle || 'Крок форми',
      description: value.stepDescription || '',
      sortOrder: value.stepSortOrder ?? Number.MAX_SAFE_INTEGER,
      values: [value]
    });
    return groups;
  }, new Map<string, {
    id: string;
    title: string;
    description: string;
    sortOrder: number;
    values: typeof application.values;
  }>()).values()).sort((left, right) => left.sortOrder - right.sortOrder);

  async function copyProductText(label: string, value: string) {
    const text = value.trim();
    if (!text) return;
    try {
      await copyToClipboard(text);
      showToast(`${label} скопійовано.`);
    } catch {
      showToast(`Не вдалося скопіювати ${label.toLowerCase()}.`, 'error');
    }
  }

  async function confirmDelete() {
    if (!onDelete || !deleteCode.trim()) return;
    setDeleteError('');
    try {
      await onDelete(application, deleteCode.trim());
      setDeleteCode('');
      setDeleteOpen(false);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Не вдалося видалити заявку.');
    }
  }

  const statusBadge = <span className={`application-status application-status--${application.status}`}>{application.statusLabel}</span>;
  const managerBadge = <span className={application.assignedManager ? 'application-manager-pill' : 'application-manager-pill application-manager-pill--empty'}>
    {application.assignedManager?.name || 'Не взято в роботу'}
  </span>;
  const claimButton = canClaim && <button className="button button--primary" type="button" disabled={busy} onClick={() => onClaim(application)}>Взяти в роботу</button>;
  const productPreview = <section className="application-product-preview">
    <ProductImagePreview src={application.product?.imageProxyUrl || application.product?.imageUrl} />
    <div>
      {!tradeIn && <div className="application-details-modal__badges">{statusBadge}{managerBadge}</div>}
      <div className="application-product-preview__title">
        <h3>{productTitle}</h3>
        <button className="icon-button application-product-preview__copy" type="button" onClick={() => void copyProductText('Назву товару', productTitle)} aria-label="Скопіювати назву товару" title="Скопіювати назву товару"><Icon name="copy" size={15} /></button>
      </div>
      <dl>
        {application.product?.price && <><dt>Ціна</dt><dd>{application.product.price} {application.product.currency}</dd></>}
        {application.product?.oldPrice && <><dt>Стара ціна</dt><dd>{application.product.oldPrice}</dd></>}
        {application.product?.sku && <><dt>SKU</dt><dd>{application.product.sku}</dd></>}
        {application.product?.productCode && <><dt>Код</dt><dd>{application.product.productCode}</dd></>}
        {application.product?.externalModificationId && <><dt>ID модифікації</dt><dd>{application.product.externalModificationId}</dd></>}
        {application.product?.availability && <><dt>Наявність</dt><dd>{application.product.availability}</dd></>}
        {application.product?.domain && <><dt>Домен</dt><dd>{application.product.domain}</dd></>}
      </dl>
      {(sourceUrl || productCode) && <div className="application-product-preview__actions">
        {sourceUrl && <a className="button button--secondary button--small" href={sourceUrl} target="_blank" rel="noreferrer">Перейти до товару <Icon name="openInNew" size={14} /></a>}
        {productCode && <button className="button button--secondary button--small" type="button" onClick={() => void copyProductText('Код товару', productCode)}><Icon name="copy" size={14} /> Скопіювати код товару</button>}
      </div>}
    </div>
  </section>;

  const mainInformation = <div className="task-details-grid">
    {!tradeIn && legacyCustomerName && <div><Icon name="users" size={18} /><span><small>Покупець</small><strong>{legacyCustomerName}</strong></span></div>}
    {!tradeIn && application.customer.phone && <div><Icon name="phone" size={18} /><span><small>Телефон</small><strong><a href={`tel:${application.customer.phone}`}>{application.customer.phone}</a></strong></span></div>}
    {application.customer.bankLabel && <div><Icon name="publication" size={18} /><span><small>Банк</small><strong>{application.customer.bankLabel}</strong></span></div>}
    <div><Icon name="schedule" size={18} /><span><small>Створено</small><strong>{formatApplicationDate(application.createdAt)}</strong></span></div>
    <div><Icon name="edit" size={18} /><span><small>Форма</small><strong>{application.formName}</strong></span></div>
    {application.campaignName && <div><Icon name="productPage" size={18} /><span><small>Розміщення</small><strong>{application.campaignName}</strong></span></div>}
    <div><Icon name="calendar" size={18} /><span><small>Оновлено</small><strong>{formatApplicationDate(application.updatedAt)}</strong></span></div>
    <div><Icon name="users" size={18} /><span><small>Менеджер</small><strong>{application.assignedManager ? application.assignedManager.name : 'Не взято в роботу'}</strong></span></div>
    <div><Icon name="schedule" size={18} /><span><small>Взято в роботу</small><strong>{application.assignedManager?.assignedAt ? formatApplicationDate(application.assignedManager.assignedAt) : '—'}</strong></span></div>
    {summaryValues.map((value) => <div key={value.id}><Icon name="edit" size={18} /><span><small>{value.label}</small><strong>{value.optionLabel || value.value || 'Не заповнено'}</strong></span></div>)}
  </div>;

  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className={`modal application-details-modal${tradeIn ? ' application-details-modal--trade-in' : ''}`}
      role="dialog" aria-modal="true" aria-labelledby="application-details-title">
      <header className="modal__header">
        <div>
          <p className="eyebrow">Заявка №{application.number}{tradeIn && (application.source === 'trade_in_demo' ? ' · Демо Trade-in' : ' · Trade-in')}</p>
          <h2 id="application-details-title">{dialogTitle}</h2>
          {tradeIn && <time dateTime={application.createdAt} className="trade-in-application__created">{formatApplicationDate(application.createdAt)}</time>}
        </div>
        {tradeIn && <div className="trade-in-application__status">
          {tradeIn.mode !== 'exchange' && <span className="application-status application-status--new">
            {tradeIn.mode === 'mixed' ? 'Обмін і викуп iPhone' : 'Викуп б/в iPhone'}
          </span>}
          {!canClaim && statusBadge}{managerBadge}
        </div>}
        <button className="icon-button" type="button" onClick={onClose} aria-label="Закрити"><Icon name="close" size={20} /></button>
      </header>
      <div className="application-details-modal__content">
        {tradeIn
          ? <><TradeInApplicationDetails details={tradeIn} phone={application.customer.phone} />
            <details className="trade-in-application__disclosure">
              <summary>Службова інформація</summary>
              {mainInformation}
            </details></>
          : <>{productPreview}
            <section className="application-main-information">
              <h3>Основна інформація</h3>{mainInformation}
            </section></>}
        <section className="task-details-section">
          <h3>Джерело заявки</h3>
          <div className="application-source-grid">
            <article><small>Сторінка</small>{application.sourceUrl ? <a href={application.sourceUrl} target="_blank" rel="noreferrer">{application.sourceUrl}</a> : <strong>Не вказано</strong>}</article>
            <article><small>Заголовок</small><strong>{application.pageTitle || 'Не вказано'}</strong></article>
            <article><small>Referrer</small>{application.referrer ? <a href={application.referrer} target="_blank" rel="noreferrer">{application.referrer}</a> : <strong>Не вказано</strong>}</article>
            <article><small>UTM</small>{utmEntries.length ? <div className="application-utm-list">{utmEntries.map(([key, value]) => <span key={key}>{key}: {value}</span>)}</div> : <strong>Не передано</strong>}</article>
          </div>
          {tradeIn && tradeIn.mode !== 'sale' && application.product && <details className="trade-in-application__disclosure">
            <summary>Дані основного товару</summary>{productPreview}
          </details>}
        </section>

        {workflowSteps.length > 0 && <section className="task-details-section application-workflow-answers">
          <h3>Відповіді за кроками <span>{workflowSteps.length}</span></h3>
          <div className="application-workflow-steps">
            {workflowSteps.map((step, stepIndex) => <article className="application-workflow-step" key={step.id}>
              <header>
                <span>{String(stepIndex + 1).padStart(2, '0')}</span>
                <div><h4>{step.title}</h4>{step.description && <p>{step.description}</p>}</div>
              </header>
              <div className="application-workflow-table-wrap">
                <table className="application-workflow-table">
                  <thead>
                    <tr><th scope="col">Відповідь</th><th scope="col">Питання</th></tr>
                  </thead>
                  <tbody>
                    {step.values.sort((left, right) => left.sortOrder - right.sortOrder).map((value) => <tr key={value.id}>
                      <td>{value.optionLabel || value.value || 'Не заповнено'}</td>
                      <th scope="row">{value.label}</th>
                    </tr>)}
                  </tbody>
                </table>
              </div>
            </article>)}
          </div>
        </section>}

        {additionalValues.length > 0 && <section className="task-details-section">
          <h3>Додаткові відповіді <span>{additionalValues.length}</span></h3>
          <div className="application-answer-list">
            {additionalValues.map((value) => <article key={value.id}><small>{value.label}</small><strong>{value.optionLabel || value.value || 'Не заповнено'}</strong></article>)}
          </div>
        </section>}

        <section className="task-details-section application-status-editor">
          <h3>Статус</h3>
          <div>
            <div className="field"><span>Новий статус</span><StyledSelect value={status} options={Object.entries(applicationStatusLabels).map(([value, label]) => ({ value: value as ApplicationStatus, label }))} onChange={setStatus} ariaLabel="Новий статус заявки" /></div>
            <label className="field"><span>Коментар до зміни</span><input value={statusComment} onChange={(event) => setStatusComment(event.target.value)} maxLength={1000} placeholder="Необовʼязково" /></label>
            <button className="button button--primary" type="button" disabled={busy || status === application.status} onClick={() => { onStatus(application, status, statusComment); setStatusComment(''); }}>Змінити статус</button>
          </div>
        </section>

        <section className="task-details-section">
          <h3>Внутрішні коментарі <span>{application.comments.length}</span></h3>
          <div className="application-comments">
            {application.comments.map((item) => <article key={item.id}><strong>{item.user.name}</strong><p>{item.text}</p><time>{formatApplicationDate(item.createdAt)}</time></article>)}
            {!application.comments.length && <p className="task-details-section__muted">Коментарів поки немає.</p>}
          </div>
          <form className="application-comment-form" onSubmit={(event) => { event.preventDefault(); if (comment.trim()) { onComment(application, comment.trim()); setComment(''); } }}>
            <textarea value={comment} onChange={(event) => setComment(event.target.value)} maxLength={3000} placeholder="Додати внутрішній коментар" rows={3} />
            <button className="button button--secondary" type="submit" disabled={busy || !comment.trim()}>Додати</button>
          </form>
        </section>

        <section className="task-details-section">
          <h3>Історія статусів</h3>
          <div className="application-history">
            {application.history.map((item) => <article key={item.id}><span>{item.newStatusLabel}</span><small>{formatApplicationDate(item.createdAt)}{item.changedBy?.name ? ` · ${item.changedBy.name}` : ''}</small>{item.comment && <p>{item.comment}</p>}</article>)}
          </div>
        </section>
      </div>

      <footer className="task-details-modal__footer">
        {canDelete && <button className="button button--danger" type="button" disabled={busy || deleteBusy} onClick={() => { setDeleteCode(''); setDeleteError(''); setDeleteOpen(true); }}><Icon name="delete" size={17} /> Видалити заявку</button>}
        {!tradeIn && claimButton}
        <button className="button button--secondary" type="button" onClick={() => onShare(application)}><Icon name="share" size={17} /> Поділитися</button>
        <button className="button button--secondary" type="button" onClick={onClose}>Закрити</button>
        {tradeIn && claimButton}
      </footer>
    </section>
    {deleteOpen && <div className="modal-backdrop modal-backdrop--nested" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setDeleteOpen(false)}>
      <section className="modal application-delete-modal" role="dialog" aria-modal="true" aria-labelledby="application-delete-title">
        <header className="modal__header">
          <div>
            <p className="eyebrow">Видалення заявки №{application.number}</p>
            <h2 id="application-delete-title">Підтвердіть дію</h2>
          </div>
          <button className="icon-button" type="button" onClick={() => setDeleteOpen(false)} aria-label="Закрити"><Icon name="close" size={20} /></button>
        </header>
        <div className="application-delete-modal__content">
          <div className="form-message form-message--error" role="alert">Заявку буде повністю видалено із системи. Цю дію неможливо скасувати.</div>
          {deleteError && <div className="form-message form-message--error" role="alert">{deleteError}</div>}
          <label className="field">
            <span>Код із застосунку аутентифікатора</span>
            <input value={deleteCode} onChange={(event) => setDeleteCode(event.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" minLength={6} maxLength={6} autoFocus placeholder="6-значний код" />
          </label>
        </div>
        <footer className="modal__footer application-delete-modal__footer">
          <button className="button button--secondary" type="button" disabled={deleteBusy} onClick={() => setDeleteOpen(false)}>Скасувати</button>
          <button className="button button--danger" type="button" disabled={deleteBusy || deleteCode.trim().length !== 6} onClick={() => void confirmDelete()}><Icon name="delete" size={17} /> Видалити назавжди</button>
        </footer>
      </section>
    </div>}
  </div>;
}
