import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useToast } from '../toast/ToastContext';
import type { HoroshopPhotoCodexSelection } from '../types/horoshop-photo';
import { Icon } from './Icon';

type Target = HoroshopPhotoCodexSelection['targets'][number];

const labels: Record<Target['status'], string> = {
  needs_source: 'Очікує джерело', needs_attention: 'Потребує уваги', queued: 'У черзі', parsing: 'Збираємо фото',
  ready_for_review: 'До перегляду', transferred: 'У робочому просторі', partially_transferred: 'Передано частково'
};
const tokenKey = ['horoshop-photo-mcp-token'] as const;

function codexPrompt(id: string) {
  return `Підготуй фото для вибірки Хорошоп ${id} через MCP mt-workspace-horoshop-photos. `
    + 'Прочитай усі сторінки вибірки. Шукай сторінки товарів лише на Rozetka, COMFY, ALLO, Foxtrot або Prom. '
    + 'Звір модель і точну модифікацію. Для кожної позиції передай посилання й коротке пояснення збігу, '
    + 'або познач відсутність підтвердженого джерела. Перевіряй статус парсингу й доступність локальних прев’ю. '
    + 'Якщо джерело відхилено або парсер не підготував фото, спробуй іншу відповідну сторінку. '
    + 'Підсумуй позиції, готові до ручного перегляду, та позиції, які потребують уваги.';
}

function useCodexClipboard() {
  const { showToast } = useToast();

  return async (value: string, message: string) => {
    try {
      await navigator.clipboard.writeText(value);
      showToast(message, 'success');
    } catch {
      showToast('Не вдалося скопіювати в буфер обміну.', 'error');
    }
  };
}

export function HoroshopPhotoCodexPanel({ selectionId, active }: { selectionId: string; active: boolean }) {
  const [open, setOpen] = useState(false);
  const progressId = useId();
  const copy = useCodexClipboard();
  const cache = useQueryClient();
  const progress = useQuery({
    queryKey: ['horoshop-photo-mcp-selection', selectionId],
    queryFn: () => api.horoshopPhotos.codexSelection(selectionId),
    enabled: Boolean(selectionId) && open && active,
    refetchInterval: open && active ? 4_000 : false,
    retry: false
  });
  const targets = progress.data?.targets;
  const receivedCount = targets?.filter((target) => target.transferredCount > 0).length ?? 0;
  useEffect(() => {
    if (receivedCount) void cache.invalidateQueries({ queryKey: ['horoshop-photo-selection', selectionId] });
  }, [cache, receivedCount, selectionId]);

  if (!selectionId) return null;

  return <section className="horoshop-photo-codex" aria-label="Обробка фото через Codex">
    <div className="horoshop-photo-codex__actions">
      <button className="button button--secondary" type="button" onClick={() => {
        setOpen(true);
        void copy(codexPrompt(selectionId), 'Завдання скопійовано. Вставте його в Codex.');
      }}><Icon name="copy" size={16} />Скопіювати завдання для Codex</button>
      <button className="button button--secondary" type="button" aria-expanded={open} aria-controls={progressId} onClick={() => setOpen(!open)}>
        <Icon name={open ? 'arrowUp' : 'arrowDown'} size={16} />{open ? 'Згорнути прогрес' : 'Прогрес Codex'}
      </button>
    </div>
    <div id={progressId} className="horoshop-photo-codex__progress" hidden={!open} aria-label="Прогрес вибірки Codex">
      {open && <>
        {progress.isPending && <p role="status">Завантажуємо прогрес…</p>}
        {progress.error && <p className="horoshop-photo-mcp-alert" role="alert">{progress.error.message}</p>}
        {targets && <>
          <p className="horoshop-photo-codex__summary">{targets.filter((target) => target.status === 'ready_for_review').length} до перегляду у Фото Парсері · {receivedCount} у робочому просторі</p>
          <ul className="horoshop-photo-codex__targets">{targets.map((target) => <li key={`${target.productId}:${target.modificationId}`}>
            <div className="horoshop-photo-codex__target-heading">
              <span><strong>{target.title}</strong> <small>{target.sku}</small></span>
              <span className="horoshop-photo-codex__status" data-status={target.status}>{labels[target.status]}{target.previewCount > 0 && ` · ${target.previewCount} фото`}{target.previewErrorCount > 0 && ` · Без прев’ю ${target.previewErrorCount}`}</span>
            </div>
            {target.reason && <p>{target.reason}</p>}
            {target.sourceUrl.startsWith('https://') && <a href={target.sourceUrl} target="_blank" rel="noreferrer">Сторінка джерела <Icon name="openInNew" size={13} /></a>}
          </li>)}</ul>
        </>}
      </>}
    </div>
  </section>;
}

export function HoroshopPhotoMcpSettings() {
  const [token, setToken] = useState('');
  const address = `${window.location.origin}/mcp`;
  const copy = useCodexClipboard();
  const cache = useQueryClient();
  const credentials = useQuery({ queryKey: tokenKey, queryFn: api.horoshopPhotos.codexToken });
  const issue = useMutation({ mutationFn: api.horoshopPhotos.issueCodexToken, onSuccess: (value) => {
    setToken(value.token);
    cache.setQueryData(tokenKey, { expiresAt: value.expiresAt });
  } });
  const revoke = useMutation({ mutationFn: api.horoshopPhotos.revokeCodexToken, onSuccess: () => {
    setToken('');
    cache.setQueryData(tokenKey, { expiresAt: null });
  } });
  const expiresAt = credentials.data?.expiresAt;
  const busy = issue.isPending || revoke.isPending;
  const error = issue.error || revoke.error || credentials.error;

  return <section className="horoshop-photo-mcp-card">
    <header className="horoshop-photo-mcp-card__header">
      <span className="horoshop-photo-mcp-card__icon"><Icon name="integrations" size={23} /></span>
      <h2>Підключення Codex</h2>
    </header>
    <div className="horoshop-photo-mcp-card__section">
      <div className="horoshop-photo-mcp-card__field-row">
        <label className="field"><span>Адреса MCP</span><input readOnly value={address} /></label>
        <button className="button button--secondary" type="button" onClick={() => void copy(address, 'Адресу MCP скопійовано.')}>
          <Icon name="copy" size={16} /> Скопіювати адресу
        </button>
      </div>
      <p>У Codex виберіть <strong>Streamable HTTP</strong> і передайте токен через змінну середовища <code>MT_PHOTO_MCP_TOKEN</code>.</p>
    </div>
    <div className="horoshop-photo-mcp-card__section">
      <div className="horoshop-photo-mcp-card__token-heading">
        <h3>Токен доступу</h3>
        {credentials.isPending && <span className="horoshop-photo-mcp-card__status" role="status">Перевіряємо токен…</span>}
        {credentials.data && <span className="horoshop-photo-mcp-card__status" data-active={Boolean(expiresAt)}>
          {expiresAt ? `Чинний до ${new Date(expiresAt).toLocaleDateString('uk-UA')}` : 'Токен не створено'}
        </span>}
      </div>
      <p>Токен дає Codex доступ до ваших вибірок фото Хорошоп.</p>
      {token && <div className="horoshop-photo-mcp-card__new-token">
        <div className="horoshop-photo-mcp-card__field-row">
          <label className="field"><span>Новий токен</span><input readOnly value={token} type="password" /></label>
          <button className="button button--secondary" type="button" disabled={busy} onClick={() => void copy(token, 'Токен скопійовано.')}>
            <Icon name="copy" size={16} /> Скопіювати токен
          </button>
        </div>
        <p>Скопіюйте токен перед виходом із вкладки.</p>
      </div>}
      <div className="horoshop-photo-codex__actions">
        <button className={`button ${expiresAt ? 'button--secondary' : 'button--primary'}`} type="button"
          disabled={credentials.isPending || busy} onClick={() => issue.mutate()}>
          <Icon name={expiresAt ? 'refresh' : 'add'} size={16} />
          {issue.isPending ? 'Зберігаємо…' : expiresAt ? 'Замінити токен' : 'Створити токен'}
        </button>
        {expiresAt && <button className="button button--danger" type="button" disabled={busy} onClick={() => revoke.mutate()}>
          {revoke.isPending ? 'Відкликаємо…' : 'Відкликати токен'}
        </button>}
      </div>
      {error && <p className="horoshop-photo-mcp-alert" role="alert">{error.message}</p>}
    </div>
  </section>;
}
