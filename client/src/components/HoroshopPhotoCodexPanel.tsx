import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useToast } from '../toast/ToastContext';
import type { HoroshopPhotoCodexSelection } from '../types/horoshop-photo';

type Target = HoroshopPhotoCodexSelection['targets'][number];

const labels: Record<Target['status'], string> = {
  needs_source: 'Очікує джерело', needs_attention: 'Потребує уваги', queued: 'У черзі', parsing: 'Збираємо фото',
  ready_for_review: 'До перегляду', transferred: 'У робочому просторі', partially_transferred: 'Передано частково'
};

function codexPrompt(id: string) {
  return `Підготуй фото для вибірки Хорошоп ${id} через MCP mt-workspace-horoshop-photos. `
    + 'Прочитай усі сторінки вибірки. Шукай сторінки товарів лише на Rozetka, COMFY, ALLO, Foxtrot або Prom. '
    + 'Звір модель і точну модифікацію. Для кожної позиції передай посилання й коротке пояснення збігу, '
    + 'або познач відсутність підтвердженого джерела. Перевіряй статус парсингу й доступність локальних прев’ю. '
    + 'Якщо джерело відхилено або парсер не підготував фото, спробуй іншу відповідну сторінку. '
    + 'Підсумуй позиції, готові до ручного перегляду, та позиції, які потребують уваги.';
}

export function HoroshopPhotoCodexPanel({ selectionId }: { selectionId: string }) {
  const [open, setOpen] = useState(false);
  const [credentialsOpen, setCredentialsOpen] = useState(false);
  const [token, setToken] = useState('');
  const { showToast } = useToast();
  const cache = useQueryClient();
  const key = ['horoshop-photo-mcp-token'];
  const credentials = useQuery({ queryKey: key, queryFn: () => api.horoshopPhotos.codexToken(), enabled: credentialsOpen });
  const progress = useQuery({
    queryKey: ['horoshop-photo-mcp-selection', selectionId],
    queryFn: () => api.horoshopPhotos.codexSelection(selectionId),
    enabled: Boolean(selectionId) && open, refetchInterval: open ? 4_000 : false, retry: false
  });
  const issue = useMutation({ mutationFn: () => api.horoshopPhotos.issueCodexToken(), onSuccess: (value) => {
    setToken(value.token);
    cache.setQueryData(key, { expiresAt: value.expiresAt });
  } });
  const revoke = useMutation({ mutationFn: () => api.horoshopPhotos.revokeCodexToken(), onSuccess: () => {
    setToken('');
    cache.setQueryData(key, { expiresAt: null });
  } });
  const targets = progress.data?.targets;
  const receivedCount = targets?.filter((target) => target.transferredCount > 0).length ?? 0;
  useEffect(() => {
    if (receivedCount) void cache.invalidateQueries({ queryKey: ['horoshop-photo-selection', selectionId] });
  }, [cache, receivedCount, selectionId]);

  async function copy(value: string, message: string) {
    try {
      await navigator.clipboard.writeText(value);
      showToast(message, 'success');
    } catch {
      showToast('Не вдалося скопіювати в буфер обміну.', 'error');
    }
  }

  return <section className="horoshop-photo-desktop horoshop-photo-codex">
    <div className="horoshop-photo-codex__actions">
      {selectionId && <button className="button button--secondary" type="button" onClick={() => {
        setOpen(true);
        void copy(codexPrompt(selectionId), 'Завдання скопійовано. Вставте його в Codex.');
      }}>Скопіювати завдання для Codex</button>}
      {selectionId && <button className="button button--secondary" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Згорнути прогрес' : 'Прогрес Codex'}
      </button>}
      <button className="button button--secondary" type="button" aria-expanded={credentialsOpen} onClick={() => {
        if (credentialsOpen) setToken('');
        setCredentialsOpen(!credentialsOpen);
      }}>Підключення Codex</button>
    </div>
    {credentialsOpen && <div className="horoshop-photo-codex__settings">
      <label>Адреса MCP <input readOnly value={`${window.location.origin}/mcp`} /></label>
      <p>У Codex виберіть Streamable HTTP. Передайте токен через змінну середовища <code>MT_PHOTO_MCP_TOKEN</code>.</p>
      {credentials.data?.expiresAt && <p>Токен чинний до {new Date(credentials.data.expiresAt).toLocaleDateString('uk-UA')}.</p>}
      {token && <label>Новий токен <input readOnly value={token} type="password" /> <button className="button button--secondary" type="button"
        onClick={() => void copy(token, 'Токен скопійовано.')}>Скопіювати токен</button></label>}
      <div className="horoshop-photo-codex__actions">
        <button className="button button--secondary" type="button" disabled={credentials.isPending || issue.isPending || revoke.isPending}
          onClick={() => issue.mutate()}>{credentials.data?.expiresAt ? 'Замінити токен' : 'Створити токен'}</button>
        {credentials.data?.expiresAt && <button className="button button--danger" type="button" disabled={issue.isPending || revoke.isPending}
          onClick={() => revoke.mutate()}>Відкликати токен</button>}
      </div>
      {(issue.error || revoke.error || credentials.error) && <p role="alert">{(issue.error || revoke.error || credentials.error)?.message}</p>}
    </div>}
    {open && selectionId && <div aria-label="Прогрес вибірки Codex">
      {progress.isPending && <p>Завантажуємо прогрес…</p>}
      {progress.error && <p role="alert">{progress.error.message}</p>}
      {targets && <>
        <p>{targets.filter((target) => target.status === 'ready_for_review').length} до перегляду у Фото Парсері · {receivedCount} у робочому просторі</p>
        <ul className="horoshop-photo-codex__targets">{targets.map((target) => <li key={`${target.productId}:${target.modificationId}`}>
          <span><strong>{target.title}</strong> {target.sku}</span>
          <span>{labels[target.status]}{target.previewCount > 0 && ` · ${target.previewCount} фото`}{target.previewErrorCount > 0 && ` · Без прев’ю ${target.previewErrorCount}`}</span>
          {target.sourceUrl.startsWith('https://') && <a href={target.sourceUrl} target="_blank" rel="noreferrer">Сторінка джерела</a>}
          {target.reason && <small>{target.reason}</small>}
        </li>)}</ul>
      </>}
    </div>}
  </section>;
}
