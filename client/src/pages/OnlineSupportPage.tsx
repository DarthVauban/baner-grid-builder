import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { Icon } from '../components/Icon';
import { StyledSelect } from '../components/StyledSelect';
import { SupportAvailabilitySurveySettings } from '../components/SupportAvailabilitySurveySettings';
import { SupportChatMessageContent } from '../components/SupportChatMessageContent';
import { useConfirmDialog } from '../dialogs/ConfirmDialogContext';
import { api } from '../lib/api';
import {
  requestSupportDesktopNotificationPermission,
  setSupportDesktopNotificationsEnabled,
  supportDesktopNotificationPermission,
  supportDesktopNotificationsEnabled,
  type SupportDesktopNotificationPermission
} from '../lib/support-desktop-notifications';
import { useToast } from '../toast/ToastContext';
import type {
  SupportAvailabilityQuestion,
  SupportChatSettingsInput,
  SupportCustomerInput,
  SupportConversation,
  SupportConversationDetail,
  SupportConversationStatus,
  SupportMessage,
  SupportWorkingDayKey
} from '../types/support-chat';
import '../styles/online-support.css';

const statuses: Array<{ value: SupportConversationStatus | ''; label: string }> = [
  { value: '', label: 'Усі діалоги' },
  { value: 'NEW', label: 'Нові' },
  { value: 'OPEN', label: 'У роботі' },
  { value: 'WAITING_CUSTOMER', label: 'Очікуємо покупця' },
  { value: 'RESOLVED', label: 'Вирішені' },
  { value: 'CLOSED', label: 'Закриті' }
];

const workingDays: Array<{ key: SupportWorkingDayKey; label: string }> = [
  { key: 'monday', label: 'Понеділок' },
  { key: 'tuesday', label: 'Вівторок' },
  { key: 'wednesday', label: 'Середа' },
  { key: 'thursday', label: 'Четвер' },
  { key: 'friday', label: 'П’ятниця' },
  { key: 'saturday', label: 'Субота' },
  { key: 'sunday', label: 'Неділя' }
];

const supportTimezones = [
  { value: 'Europe/Kyiv', label: 'Київ (Europe/Kyiv)' },
  { value: 'Europe/Warsaw', label: 'Варшава (Europe/Warsaw)' },
  { value: 'Europe/Chisinau', label: 'Кишинів (Europe/Chisinau)' },
  { value: 'Europe/Bucharest', label: 'Бухарест (Europe/Bucharest)' }
];

const operatorNameOptions = [
  { value: 'workspace', label: 'Ім’я менеджера з робочого простору' },
  { value: 'custom', label: 'Спільне ім’я для всіх менеджерів' }
];

const statusLabels: Record<SupportConversationStatus, string> = {
  NEW: 'Новий',
  OPEN: 'У роботі',
  WAITING_CUSTOMER: 'Очікуємо покупця',
  RESOLVED: 'Вирішено',
  CLOSED: 'Закрито'
};

function visitorLabel(item: SupportConversation) {
  return item.visitor.name || item.visitor.email || item.visitor.phone || `Відвідувач ${item.visitor.id.slice(0, 6)}`;
}

function shortDate(value: string) {
  const date = new Date(value);
  const today = new Date();
  return date.toDateString() === today.toDateString()
    ? new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit' }).format(date)
    : new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: 'short' }).format(date);
}

function messageTime(value: string) {
  return new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

const availabilitySurveyQueryKey = ['online-support-availability-survey'];

function AvailabilitySurveyPanel() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const survey = useQuery({ queryKey: availabilitySurveyQueryKey, queryFn: api.onlineSupport.availabilitySurvey });
  const [draft, setDraft] = useState<SupportAvailabilityQuestion[] | null>(null);
  const save = useMutation({
    mutationFn: api.onlineSupport.saveAvailabilitySurvey,
    onSuccess: (saved, submitted) => {
      queryClient.setQueryData(availabilitySurveyQueryKey, saved);
      setDraft((current) => current === submitted ? null : current);
      showToast('Опитування збережено.', 'success');
    },
    onError: (error) => showToast(error instanceof Error ? error.message : 'Не вдалося зберегти опитування.', 'error')
  });
  const questions = draft ?? survey.data?.questions;

  if (!questions) {
    return survey.isError ? <div className="online-support-state online-support-state--error">
      Не вдалося завантажити опитування.
      <button className="button button--secondary" type="button" onClick={() => void survey.refetch()}>Повторити завантаження</button>
    </div> : <div className="online-support-state">Завантажуємо опитування…</div>;
  }

  return <div className="online-support-survey">
    <form className="online-support-settings__form" onSubmit={(event) => {
      event.preventDefault();
      if (draft && !save.isPending) save.mutate(draft);
    }}>
      <SupportAvailabilitySurveySettings questions={questions} onChange={setDraft} />
      <button className="button button--primary" type="submit" disabled={!draft || save.isPending}>
        <Icon name="save" size={17} /> {save.isPending ? 'Зберігаємо…' : 'Зберегти опитування'}
      </button>
    </form>
  </div>;
}

function SettingsPanel() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const settings = useQuery({ queryKey: ['online-support-settings'], queryFn: api.onlineSupport.settings });
  const preference = useQuery({ queryKey: ['online-support-notification-preference', user?.id], queryFn: api.onlineSupport.notificationPreference, refetchOnWindowFocus: true });
  const changePreference = useMutation({ mutationFn: (enabled: boolean) => api.onlineSupport.setNotificationPreference(enabled, preference.data!.version) });
  const [draft, setDraft] = useState<SupportChatSettingsInput | null>(null);
  const [origins, setOrigins] = useState('');
  const save = useMutation({ mutationFn: api.onlineSupport.saveSettings });
  const panelRef = useRef<HTMLDivElement>(null);
  const draftReady = draft !== null;
  const [desktopPermission, setDesktopPermission] = useState<SupportDesktopNotificationPermission>(() => supportDesktopNotificationPermission());
  const [desktopNotifications, setDesktopNotifications] = useState(() => supportDesktopNotificationsEnabled(user?.id || ''));

  useEffect(() => {
    setDesktopPermission(supportDesktopNotificationPermission());
    setDesktopNotifications(supportDesktopNotificationsEnabled(user?.id || ''));
  }, [user?.id]);

  useEffect(() => {
    if (!settings.data) return;
    setDraft({
      name: settings.data.name,
      operatorDisplayName: settings.data.operatorDisplayName ?? null,
      enabled: settings.data.enabled,
      allowedOrigins: settings.data.allowedOrigins,
      accentColor: settings.data.accentColor,
      welcomeText: settings.data.welcomeText,
      autoReplyText: settings.data.autoReplyText,
      contactFormEnabled: settings.data.contactFormEnabled,
      contactFormPrompt: settings.data.contactFormPrompt,
      workingHoursEnabled: settings.data.workingHoursEnabled,
      workingHoursTimezone: settings.data.workingHoursTimezone,
      workingHoursSchedule: settings.data.workingHoursSchedule,
      offlineReplyText: settings.data.offlineReplyText
    });
    setOrigins(settings.data.allowedOrigins.join('\n'));
  }, [settings.data]);

  useEffect(() => {
    if (!draftReady) return undefined;
    const frame = requestAnimationFrame(() => { if (panelRef.current) panelRef.current.scrollTop = 0; });
    return () => cancelAnimationFrame(frame);
  }, [draftReady]);

  if (settings.isLoading || !draft) return <div className="online-support-state">Завантажуємо налаштування…</div>;
  if (settings.isError) return <div className="online-support-state online-support-state--error">Не вдалося завантажити налаштування віджета.</div>;

  const horoshopEmbedCode = `<script async src="${window.location.origin}/api/public/horoshop-widgets/embed.js"></script>`;
  const standaloneEmbedCode = `<script src="${window.location.origin}/api/public/support-chat/embed.js" data-site="${settings.data?.publicId || ''}" async></script>`;

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const next = await save.mutateAsync({
        ...draft!,
        allowedOrigins: origins.split(/\r?\n/).map((value) => value.trim()).filter(Boolean)
      });
      await settings.refetch();
      setOrigins(next.allowedOrigins.join('\n'));
      showToast('Налаштування онлайн-підтримки збережено.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Не вдалося зберегти налаштування.', 'error');
    }
  }

  async function toggleDesktopNotifications(enabled: boolean) {
    if (!user?.id) return;
    if (!enabled) {
      setSupportDesktopNotificationsEnabled(user.id, false);
      setDesktopNotifications(false);
      showToast('Сповіщення Windows для онлайн-підтримки вимкнено.', 'success');
      return;
    }
    const permission = await requestSupportDesktopNotificationPermission();
    setDesktopPermission(permission);
    if (permission !== 'granted') {
      setSupportDesktopNotificationsEnabled(user.id, false);
      setDesktopNotifications(false);
      showToast(permission === 'unsupported'
        ? 'Цей браузер не підтримує системні сповіщення.'
        : 'Дозвіл на сповіщення не надано. Увімкніть його в налаштуваннях браузера.', 'error');
      return;
    }
    setSupportDesktopNotificationsEnabled(user.id, true);
    setDesktopNotifications(true);
    showToast('Нові повідомлення підтримки з’являтимуться у центрі сповіщень Windows.', 'success');
  }

  async function toggleSubscription(enabled: boolean) {
    try {
      await changePreference.mutateAsync(enabled);
      await preference.refetch();
      showToast(enabled ? 'Підписку на підтримку увімкнено для цього акаунта.' : 'Сповіщення підтримки вимкнено у браузерах і на телефонах.', 'success');
    } catch (error) {
      await preference.refetch();
      showToast(error instanceof Error ? error.message : 'Не вдалося змінити підписку.', 'error');
    }
  }

  return <div className="online-support-settings" ref={panelRef}>
    <form className="online-support-settings__form" onSubmit={(event) => void submit(event)}>
      <section className="online-support-card">
        <header><div><p className="eyebrow">Віджет</p><h2>Основні налаштування</h2></div><label className="online-support-switch"><input type="checkbox" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} /><span />{draft.enabled ? 'Увімкнено' : 'Вимкнено'}</label></header>
        <div className="online-support-settings__grid">
          <label className="field"><span>Назва підтримки</span><input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} maxLength={160} required /></label>
          <label className="field online-support-color"><span>Акцентний колір</span><div><input type="color" value={draft.accentColor} onChange={(event) => setDraft({ ...draft, accentColor: event.target.value })} /><input value={draft.accentColor} onChange={(event) => setDraft({ ...draft, accentColor: event.target.value })} pattern="#[0-9a-fA-F]{6}" /></div></label>
          <div className="field">
            <span>Підпис відповідей у віджеті</span>
            <StyledSelect ariaLabel="Підпис відповідей у віджеті" options={operatorNameOptions}
              value={draft.operatorDisplayName === null ? 'workspace' : 'custom'}
              onChange={(mode) => setDraft({ ...draft, operatorDisplayName: mode === 'custom' ? draft.operatorDisplayName ?? '' : null })} />
          </div>
          {draft.operatorDisplayName !== null && <label className="field">
            <span>Ім’я, яке бачитимуть клієнти</span>
            <input value={draft.operatorDisplayName} onChange={(event) => setDraft({ ...draft, operatorDisplayName: event.target.value })}
              maxLength={160} pattern={String.raw`.*\S.*`} required />
          </label>}
          <label className="field field--wide"><span>Привітання до першого повідомлення</span><textarea value={draft.welcomeText} onChange={(event) => setDraft({ ...draft, welcomeText: event.target.value })} maxLength={500} required /></label>
          <label className="field field--wide"><span>Автоматична відповідь після першого повідомлення</span><textarea value={draft.autoReplyText} onChange={(event) => setDraft({ ...draft, autoReplyText: event.target.value })} maxLength={1000} required /></label>
          <label className="online-support-check field--wide"><input type="checkbox" checked={draft.contactFormEnabled} onChange={(event) => setDraft({ ...draft, contactFormEnabled: event.target.checked })} /><span><strong>Показувати необов’язкову форму контактів у робочий час</strong><small>Поза робочим часом форма показується завжди й просить обов’язково залишити ім’я та телефон.</small></span></label>
          {draft.contactFormEnabled && <label className="field field--wide"><span>Текст над email і телефоном</span><textarea value={draft.contactFormPrompt} onChange={(event) => setDraft({ ...draft, contactFormPrompt: event.target.value })} maxLength={500} required /></label>}
        </div>
      </section>

      <section className="online-support-card online-support-hours-card">
        <header><div><p className="eyebrow">Доступність</p><h2>Робочий час</h2></div><label className="online-support-switch"><input type="checkbox" checked={draft.workingHoursEnabled} onChange={(event) => setDraft({ ...draft, workingHoursEnabled: event.target.checked })} /><span />{draft.workingHoursEnabled ? 'Графік увімкнено' : 'Без обмежень'}</label></header>
        <p className="online-support-hours-note">Коли графік увімкнено, повідомлення поза вказаними годинами отримають окрему автовідповідь, а форма попросить ім’я та номер телефону.</p>
        <label className="field"><span>Часовий пояс</span><StyledSelect value={draft.workingHoursTimezone} options={supportTimezones} onChange={(workingHoursTimezone) => setDraft({ ...draft, workingHoursTimezone })} ariaLabel="Часовий пояс онлайн-підтримки" /></label>
        <div className="online-support-hours" aria-label="Графік роботи">
          {workingDays.map(({ key, label }) => {
            const day = draft.workingHoursSchedule[key];
            const updateDay = (changes: Partial<typeof day>) => setDraft({
              ...draft,
              workingHoursSchedule: {
                ...draft.workingHoursSchedule,
                [key]: { ...day, ...changes }
              }
            });
            return <div className={`online-support-hours__day${day.enabled ? ' is-enabled' : ''}`} key={key}>
              <label><input type="checkbox" checked={day.enabled} onChange={(event) => updateDay({ enabled: event.target.checked })} /><strong>{label}</strong></label>
              <div><input type="time" value={day.start} onChange={(event) => updateDay({ start: event.target.value })} disabled={!day.enabled} aria-label={`${label}: початок`} /><span>—</span><input type="time" value={day.end} onChange={(event) => updateDay({ end: event.target.value })} disabled={!day.enabled} aria-label={`${label}: завершення`} /></div>
            </div>;
          })}
        </div>
        <label className="field"><span>Автовідповідь поза робочим часом</span><textarea value={draft.offlineReplyText} onChange={(event) => setDraft({ ...draft, offlineReplyText: event.target.value })} maxLength={1000} required /><small>Текст має пояснювати, коли відповість менеджер, і просити обов’язково залишити ім’я та номер телефону.</small></label>
      </section>

      <section className="online-support-card">
        <header><div><p className="eyebrow">Безпека</p><h2>Дозволені сайти</h2></div></header>
        <label className="field"><span>По одному origin у рядку</span><textarea value={origins} onChange={(event) => setOrigins(event.target.value)} placeholder={'https://mobiletrend.com.ua\nhttps://www.mobiletrend.com.ua'} /><small>Якщо список порожній, віджет можна відкрити з будь-якого сайту.</small></label>
      </section>

      <button className="button button--primary" type="submit" disabled={save.isPending}><Icon name="save" size={17} /> {save.isPending ? 'Зберігаємо…' : 'Зберегти налаштування'}</button>
    </form>

    <aside className="online-support-settings__aside">
      <section className="online-support-card">
        <header><div><p className="eyebrow">Для цього акаунта</p><h2>Сповіщення підтримки</h2></div><label className="online-support-switch"><input aria-label="Підписка на сповіщення підтримки" type="checkbox" checked={preference.data?.enabled === true} disabled={!preference.data || changePreference.isPending} onChange={(event) => void toggleSubscription(event.target.checked)} /><span />{preference.data?.enabled ? 'Увімкнено' : 'Вимкнено'}</label></header>
        <p>Єдина підписка для браузерів і MT Workspace на телефоні. Дозвіл ОС налаштовується окремо. Сповіщення про форми заявок не змінюються.</p>
        {preference.data?.configured === false && <small>Підписку ще не обрано. Увімкніть її явно, щоб отримувати сповіщення підтримки.</small>}
        {preference.isError && <button type="button" className="button button--secondary" onClick={() => void preference.refetch()}>Повторити завантаження підписки</button>}
      </section>
      <section className="online-support-card online-support-desktop-notifications">
        <header><div><p className="eyebrow">На цьому пристрої</p><h2>Сповіщення Windows</h2></div><label className="online-support-switch"><input type="checkbox" checked={desktopNotifications && desktopPermission === 'granted'} disabled={desktopPermission === 'unsupported'} onChange={(event) => void toggleDesktopNotifications(event.target.checked)} /><span />{desktopNotifications && desktopPermission === 'granted' ? 'Увімкнено' : 'Вимкнено'}</label></header>
        <p>Нові повідомлення покупців з’являтимуться безпосередньо у центрі сповіщень Windows, навіть коли відкрита інша сторінка робочого простору.</p>
        {desktopPermission === 'denied' && <small>Браузер заблокував сповіщення. Дозвольте їх для цього сайту в налаштуваннях браузера й увімкніть опцію ще раз.</small>}
        {desktopPermission === 'unsupported' && <small>Системні сповіщення недоступні у цьому браузері.</small>}
      </section>
      <section className="online-support-card online-support-install">
        <p className="eyebrow">Встановлення</p><h2>Хорошоп</h2><p>Додайте спільний код віджетів перед <code>&lt;/body&gt;</code> у desktop- і mobile-шаблонах.</p>
        <pre>{horoshopEmbedCode}</pre>
        <button className="button button--secondary" type="button" onClick={() => void navigator.clipboard.writeText(horoshopEmbedCode).then(() => showToast('Спільний код віджетів скопійовано.', 'success'))}><Icon name="copy" size={17} /> Копіювати</button>
        <details><summary>Код для іншого сайту</summary><p>Якщо підтримка потрібна поза Хорошопом, встановіть окремий код на тому сайті.</p><pre>{standaloneEmbedCode}</pre><button className="button button--secondary" type="button" onClick={() => void navigator.clipboard.writeText(standaloneEmbedCode).then(() => showToast('Код підтримки скопійовано.', 'success'))}><Icon name="copy" size={17} /> Копіювати</button></details>
      </section>
      <section className="online-support-card online-support-preview">
        <header><div><p className="eyebrow">Preview</p><h2>Віджет покупця</h2></div><a href={`/support-chat/widget?site=${settings.data?.publicId}&open=1&embedOrigin=${encodeURIComponent(window.location.origin)}`} target="_blank" rel="noreferrer"><Icon name="openInNew" size={16} /></a></header>
        <iframe title="Попередній перегляд онлайн-підтримки" src={`/support-chat/widget?site=${settings.data?.publicId}&open=1&embedOrigin=${encodeURIComponent(window.location.origin)}`} />
      </section>
    </aside>
  </div>;
}

function ConversationListItem({ item, active, onSelect, onPrepare }: { item: SupportConversation; active: boolean; onSelect: () => void; onPrepare: () => void }) {
  return <button className={`online-support-conversation${active ? ' is-active' : ''}`} type="button" onClick={onSelect} onPointerEnter={onPrepare} onFocus={onPrepare}>
    <span className="online-support-avatar">{visitorLabel(item).slice(0, 1).toUpperCase()}</span>
    <span className="online-support-conversation__copy"><span><strong>{visitorLabel(item)}</strong><time>{shortDate(item.updatedAt)}</time></span><small>{item.lastMessage?.body || 'Новий діалог'}</small><span><em className={`is-${item.status.toLowerCase()}`}>{statusLabels[item.status]}</em>{item.assignedUser && <b>{item.assignedUser.name}</b>}</span></span>
    {item.unreadCount > 0 && <i>{item.unreadCount > 99 ? '99+' : item.unreadCount}</i>}
  </button>;
}

type OutgoingSupportMessage = {
  input: { id: string; body: string; clientMessageId: string };
  message: SupportMessage;
  delivery: 'sending' | 'sent' | 'failed';
};

function matchesOutgoingMessage(message: SupportMessage, outgoing: OutgoingSupportMessage) {
  return message.id === outgoing.message.id || (message.senderType === 'operator'
    && message.clientMessageId === outgoing.input.clientMessageId);
}

function conversationQuery(id: string) {
  return { queryKey: ['online-support-conversation', id],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.onlineSupport.conversation(id, signal),
    staleTime: 30_000 };
}

function MessageBubble({ item, delivery, onRetry, retryDisabled }: {
  item: SupportMessage;
  delivery?: OutgoingSupportMessage['delivery'];
  onRetry?: () => void;
  retryDisabled?: boolean;
}) {
  return <article data-message-id={item.id} className={`online-support-message is-${item.senderType}${item.productCards.length || item.availabilitySurvey ? ' has-product-card' : ''}`}>
    {item.senderType !== 'visitor' && <small>{item.senderName || 'Автоматична відповідь'}</small>}
    <SupportChatMessageContent message={item} />
    {delivery === 'sending' && <span className="online-support-message__delivery" role="status">Надсилання…</span>}
    {delivery === 'failed' && <span className="online-support-message__delivery" role="status">Не надіслано <button type="button" onClick={onRetry} disabled={retryDisabled}>Повторити надсилання</button></span>}
    <time>{messageTime(item.createdAt)}</time>
  </article>;
}

function RevokeVisitorSessionButton({ id, onRevoked }: { id: string; onRevoked: () => Promise<void> }) {
  const confirm = useConfirmDialog();
  const { showToast } = useToast();
  const revoke = useMutation({ mutationFn: api.onlineSupport.revokeVisitorSession });

  async function revokeSession() {
    const accepted = await confirm({ title: 'Завершити сесію покупця?',
      message: 'Покупець втратить доступ до цього діалогу. Історія залишиться доступною операторам.',
      confirmLabel: 'Завершити сесію', tone: 'danger' });
    if (!accepted) return;
    try {
      await revoke.mutateAsync(id);
      await onRevoked();
      showToast('Сесію покупця завершено.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Не вдалося завершити сесію.', 'error');
    }
  }

  return <button className="button button--secondary" type="button" disabled={revoke.isPending} onClick={() => void revokeSession()}>
    Завершити сесію покупця
  </button>;
}

function ConversationsPanel() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<SupportConversationStatus | ''>('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [customerPanelOpen, setCustomerPanelOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState(false);
  const [customerDraft, setCustomerDraft] = useState<SupportCustomerInput>({ name: '', email: '', phone: '' });
  const transcriptRef = useRef<HTMLDivElement>(null);
  const tailVisible = useRef(true);
  const sendInFlight = useRef(false);
  const [outgoing, setOutgoing] = useState<OutgoingSupportMessage[]>([]);
  const [older, setOlder] = useState<{ items: SupportMessage[]; cursor: string | null } | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const conversations = useQuery({
    queryKey: ['online-support-conversations', search, status],
    queryFn: ({ signal }) => api.onlineSupport.conversations({ search, status }, signal),
    refetchOnMount: 'always'
  });
  const detail = useQuery({
    ...conversationQuery(selectedId || ''),
    enabled: Boolean(selectedId),
    refetchOnMount: true
  });
  const send = useMutation({ mutationFn: ({ id, body, clientMessageId }: { id: string; body: string; clientMessageId: string }) => api.onlineSupport.sendMessage(id, body, clientMessageId) });
  const claim = useMutation({ mutationFn: api.onlineSupport.claim });
  const setConversationStatus = useMutation({ mutationFn: ({ id, next }: { id: string; next: SupportConversationStatus }) => api.onlineSupport.setStatus(id, next) });
  const updateCustomer = useMutation({ mutationFn: ({ id, input }: { id: string; input: SupportCustomerInput }) => api.onlineSupport.updateCustomer(id, input) });
  const current = detail.data?.conversation || conversations.data?.find((item) => item.id === selectedId);
  const persistedMessages = [...(older?.items || []), ...(detail.data?.messages || [])];
  const visibleOutgoing = outgoing.filter((item) => item.input.id === selectedId
    && !persistedMessages.some((message) => matchesOutgoingMessage(message, item)));

  useEffect(() => {
    if (!detail.data || !selectedId) return;
    setOutgoing((items) => {
      const next = items.filter((item) => item.input.id !== selectedId || item.delivery === 'sending'
        || !detail.data.messages.some((message) => matchesOutgoingMessage(message, item)));
      return next.length === items.length ? items : next;
    });
  }, [detail.data, selectedId]);

  useEffect(() => {
    if (selectedId && conversations.data && !conversations.data.some((item) => item.id === selectedId)) {
      setSelectedId(null);
    }
  }, [conversations.data, selectedId]);

  useEffect(() => {
    const last = detail.data?.messages.at(-1);
    if (!selectedId || !last) return;
    const frame = requestAnimationFrame(() => {
      const container = transcriptRef.current;
      if (!container || !tailVisible.current || document.visibilityState !== 'visible') return;
      container.scrollTop = container.scrollHeight;
      const node = container.querySelector(`[data-message-id="${last.id}"]`);
      if (!node || node.getBoundingClientRect().bottom > container.getBoundingClientRect().bottom + 1) return;
      void api.onlineSupport.markRead(selectedId, last.id).then(() => Promise.all([
      queryClient.invalidateQueries({ queryKey: ['online-support-conversations'] }),
      queryClient.invalidateQueries({ queryKey: ['online-support-unread-count'] })
    ])).catch(() => undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [detail.data, queryClient, selectedId]);

  useEffect(() => { setOlder(null); }, [selectedId, detail.dataUpdatedAt]);
  useEffect(() => { tailVisible.current = true; }, [selectedId]);

  async function loadOlder() {
    const cursor = older ? older.cursor : detail.data?.olderCursor;
    if (!selectedId || !cursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await api.onlineSupport.messages(selectedId, cursor);
      setOlder((current) => ({ items: [...page.items, ...(current?.items || [])], cursor: page.nextCursor }));
    } catch (error) { showToast(error instanceof Error ? error.message : 'Не вдалося завантажити історію.', 'error'); }
    finally { setLoadingOlder(false); }
  }

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (transcriptRef.current && tailVisible.current) transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [detail.data?.messages.length, visibleOutgoing.length]);

  useEffect(() => {
    if (!current || editingCustomer) return;
    setCustomerDraft({
      name: current.visitor.name,
      email: current.visitor.email,
      phone: current.visitor.phone
    });
  }, [current, editingCustomer]);

  async function refreshCurrent(id = selectedId) {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['online-support-conversations'] }),
      queryClient.invalidateQueries({ queryKey: ['online-support-conversation', id] }),
      queryClient.invalidateQueries({ queryKey: ['online-support-unread-count'] })
    ]);
  }

  async function deliver(outgoingMessage: OutgoingSupportMessage) {
    if (sendInFlight.current) return;
    sendInFlight.current = true;
    const { input } = outgoingMessage;
    setOutgoing((items) => items.some((item) => item.input.clientMessageId === input.clientMessageId)
      ? items.map((item) => item.input.clientMessageId === input.clientMessageId ? { ...item, delivery: 'sending' } : item)
      : [...items, { ...outgoingMessage, delivery: 'sending' }]);
    tailVisible.current = true;
    try {
      const sent = await send.mutateAsync(input);
      setOutgoing((items) => items.map((item) => item.input.clientMessageId === input.clientMessageId
        ? { ...item, message: sent, delivery: 'sent' } : item));
      // The POST already confirmed the send. A delayed/failed history refresh
      // must not hide the message or turn it into a failed send.
      void refreshCurrent(input.id).catch(() => undefined);
    } catch (error) {
      const confirmed = queryClient.getQueryData<SupportConversationDetail>(['online-support-conversation', input.id])
        ?.messages.find((message) => matchesOutgoingMessage(message, outgoingMessage));
      setOutgoing((items) => items.map((item) => item.input.clientMessageId === input.clientMessageId
        ? { ...item, message: confirmed || item.message, delivery: confirmed ? 'sent' : 'failed' } : item));
      if (confirmed) return;
      showToast(error instanceof Error ? error.message : 'Не вдалося надіслати відповідь.', 'error');
    } finally {
      sendInFlight.current = false;
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body = message.trim();
    if (!selectedId || !body || sendInFlight.current) return;
    const clientMessageId = crypto.randomUUID();
    const next: OutgoingSupportMessage = {
      input: { id: selectedId, body, clientMessageId },
      message: { id: `pending:${clientMessageId}`, conversationId: selectedId,
        senderType: 'operator', senderUserId: user?.id || null, senderName: user?.name || 'Ви',
        body, clientMessageId, productCards: [], createdAt: new Date().toISOString() },
      delivery: 'sending'
    };
    setMessage('');
    await deliver(next);
  }

  async function claimCurrent() {
    if (!selectedId) return;
    try { await claim.mutateAsync(selectedId); await refreshCurrent(); }
    catch (error) { showToast(error instanceof Error ? error.message : 'Не вдалося взяти діалог у роботу.', 'error'); }
  }

  async function changeStatus(next: SupportConversationStatus) {
    if (!selectedId) return;
    try { await setConversationStatus.mutateAsync({ id: selectedId, next }); await refreshCurrent(); }
    catch (error) { showToast(error instanceof Error ? error.message : 'Не вдалося змінити статус.', 'error'); }
  }

  async function saveCustomer(event: FormEvent) {
    event.preventDefault();
    if (!selectedId || updateCustomer.isPending) return;
    try {
      await updateCustomer.mutateAsync({
        id: selectedId,
        input: {
          name: customerDraft.name.trim(),
          email: customerDraft.email.trim(),
          phone: customerDraft.phone.trim()
        }
      });
      setEditingCustomer(false);
      await refreshCurrent();
      showToast('Інформацію про покупця оновлено.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Не вдалося оновити інформацію про покупця.', 'error');
    }
  }

  return <div className="online-support-workspace">
    <aside className="online-support-queue">
      <header><div><p className="eyebrow">Черга</p><h2>Діалоги</h2></div><span>{conversations.data?.length || 0}</span></header>
      <label className="online-support-search"><Icon name="search" size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Пошук контактів…" />{search && <button type="button" onClick={() => setSearch('')}><Icon name="close" size={14} /></button>}</label>
      <div className="online-support-filters">{statuses.map((item) => <button className={status === item.value ? 'is-active' : ''} type="button" onClick={() => setStatus(item.value)} key={item.value || 'all'}>{item.label}</button>)}</div>
      <div className="online-support-conversation-list">
        {conversations.isLoading && <p className="online-support-list-state">Завантажуємо звернення…</p>}
        {!conversations.isLoading && !conversations.data?.length && <p className="online-support-list-state">Діалогів за цим фільтром немає.</p>}
        {conversations.data?.map((item) => <ConversationListItem item={item} active={selectedId === item.id} onSelect={() => setSelectedId(item.id)} onPrepare={() => { void queryClient.prefetchQuery(conversationQuery(item.id)); }} key={item.id} />)}
      </div>
    </aside>

    <section className="online-support-dialog">
      {!selectedId && <div className="online-support-empty"><span><Icon name="chat" size={30} /></span><h2>Оберіть діалог</h2><p>Нові звернення покупців з’являтимуться у черзі зліва.</p></div>}
      {current && <>
        <header className="online-support-dialog__header"><div><span className="online-support-avatar">{visitorLabel(current).slice(0, 1).toUpperCase()}</span><div><strong>{visitorLabel(current)}</strong><small>{current.visitor.lastPageTitle || 'Сторінку не визначено'}</small></div></div><div>{!current.assignedUser && <button className="button button--secondary" type="button" onClick={() => void claimCurrent()} disabled={claim.isPending}>Взяти в роботу</button>}<button className="button button--secondary online-support-customer-trigger" type="button" onClick={() => setCustomerPanelOpen(true)}>Покупець</button><StyledSelect compact className="online-support-status-select" value={current.status} options={statuses.filter((item): item is { value: SupportConversationStatus; label: string } => Boolean(item.value))} onChange={(next) => void changeStatus(next)} disabled={setConversationStatus.isPending} ariaLabel="Статус діалогу" /></div></header>
        <div className="online-support-transcript" ref={transcriptRef} onScroll={(event) => { const node = event.currentTarget; tailVisible.current = node.scrollHeight - node.scrollTop - node.clientHeight <= 32; }}>{detail.isLoading && <p role="status">Завантажуємо повідомлення…</p>}{detail.isError && <div role="alert"><p>Не вдалося завантажити повідомлення.</p><button className="button button--secondary" type="button" onClick={() => void detail.refetch()}>Повторити завантаження</button></div>}{(older ? older.cursor : detail.data?.olderCursor) && <button className="button button--secondary" type="button" disabled={loadingOlder} onClick={() => void loadOlder()}>Раніші повідомлення</button>}{persistedMessages.map((item) => <MessageBubble item={item} key={item.id} />)}{visibleOutgoing.map((item) => <MessageBubble item={item.message} delivery={item.delivery} onRetry={() => void deliver(item)} retryDisabled={send.isPending} key={item.input.clientMessageId} />)}</div>
        {detail.data && <form className="online-support-composer" onSubmit={(event) => void submit(event)}><textarea value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Напишіть відповідь покупцю…" rows={2} maxLength={5000} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} /><button className="button button--primary" type="submit" disabled={!message.trim() || send.isPending}><Icon name="send" size={18} /> {send.isPending ? 'Надсилаємо…' : 'Надіслати'}</button></form>}
      </>}
    </section>

    <aside className={`online-support-customer${customerPanelOpen ? ' is-open' : ''}`}>
      {current ? <>
        <header><div><p className="eyebrow">Покупець</p><h2>Деталі звернення</h2></div><div className="online-support-customer-actions"><button type="button" onClick={() => setEditingCustomer((value) => !value)}>{editingCustomer ? 'Скасувати' : 'Редагувати'}</button><button className="online-support-customer-close" type="button" onClick={() => setCustomerPanelOpen(false)} aria-label="Закрити інформацію про покупця">×</button></div></header>
        {editingCustomer ? <form className="online-support-customer-form" onSubmit={(event) => void saveCustomer(event)}>
          <label><span>Ім’я</span><input value={customerDraft.name} onChange={(event) => setCustomerDraft({ ...customerDraft, name: event.target.value })} maxLength={160} autoComplete="off" placeholder="Не вказано" /></label>
          <label><span>Email</span><input type="email" value={customerDraft.email} onChange={(event) => setCustomerDraft({ ...customerDraft, email: event.target.value })} maxLength={320} autoComplete="off" placeholder="Не вказано" /></label>
          <label><span>Телефон</span><input type="tel" value={customerDraft.phone} onChange={(event) => setCustomerDraft({ ...customerDraft, phone: event.target.value })} maxLength={40} autoComplete="off" placeholder="Не вказано" /></label>
          <button className="button button--primary" type="submit" disabled={updateCustomer.isPending}><Icon name="save" size={15} /> {updateCustomer.isPending ? 'Зберігаємо…' : 'Зберегти'}</button>
        </form> : <dl>
          <div><dt>Ім’я</dt><dd>{current.visitor.name || 'Не вказано'}</dd></div>
          <div><dt>Email</dt><dd>{current.visitor.email || 'Не залишено'}</dd></div>
          <div><dt>Телефон</dt><dd>{current.visitor.phone || 'Не залишено'}</dd></div>
          <div><dt>Оператор</dt><dd>{current.assignedUser?.name || 'Не призначено'}</dd></div>
          <div><dt>Створено</dt><dd>{new Intl.DateTimeFormat('uk-UA', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(current.createdAt))}</dd></div>
        </dl>}
        <section><span>Сторінка товару</span>{current.visitor.lastPageUrl
          ? <a href={current.visitor.lastPageUrl} target="_blank" rel="noreferrer">Відкрити сторінку <Icon name="openInNew" size={14} /></a>
          : <strong>Не визначено</strong>}</section>
        {user?.role === 'admin' && <section>{current.visitor.sessionRevokedAt ? <strong>Сесію покупця завершено</strong>
          : <RevokeVisitorSessionButton id={current.id} onRevoked={refreshCurrent} />}</section>}
      </> : <p className="online-support-list-state">Інформація з’явиться після вибору діалогу.</p>}
    </aside>
  </div>;
}

export function OnlineSupportPage() {
  const [tab, setTab] = useState<'chats' | 'settings' | 'survey'>('chats');
  return <div className={`online-support-page is-${tab}`}>
    <nav className="online-support-toolbar" aria-label="Розділи онлайн-підтримки">
      <div className="online-support-tabs">
        <button className={tab === 'chats' ? 'is-active' : ''} type="button" aria-pressed={tab === 'chats'} onClick={() => setTab('chats')}><Icon name="chat" size={17} /> Діалоги</button>
        <button className={tab === 'settings' ? 'is-active' : ''} type="button" aria-pressed={tab === 'settings'} onClick={() => setTab('settings')}><Icon name="integrations" size={17} /> Налаштування</button>
        <button className={`online-support-tabs__survey${tab === 'survey' ? ' is-active' : ''}`} type="button" aria-pressed={tab === 'survey'} onClick={() => setTab('survey')}><Icon name="tasks" size={17} /> Опитування про наявність</button>
      </div>
    </nav>
    {tab === 'chats' && <ConversationsPanel />}
    {tab === 'settings' && <SettingsPanel />}
    {tab === 'survey' && <AvailabilitySurveyPanel />}
  </div>;
}
