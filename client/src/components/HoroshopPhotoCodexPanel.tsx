import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useToast } from '../toast/ToastContext';
import type { HoroshopPhotoCodexSearch, HoroshopPhotoCodexSelection } from '../types/horoshop-photo';
import { Icon } from './Icon';

type Target = HoroshopPhotoCodexSelection['targets'][number];

const labels: Record<Target['status'], string> = {
  needs_source: 'Очікує джерело', needs_attention: 'Потребує уваги', queued: 'У черзі', parsing: 'Збираємо фото',
  ready_for_review: 'До перегляду', transferred: 'У робочому просторі', partially_transferred: 'Передано частково'
};
const tokenKey = ['horoshop-photo-mcp-token'] as const;
const oauthConnectionsKey = ['horoshop-photo-mcp-oauth-connections'] as const;

function codexPrompt(id: string) {
  return `Підготуй фото для вибірки Хорошоп ${id} через MCP mt-workspace-horoshop-photos. `
    + 'Працюй як координатор паралельного пошуку. Прочитай усі сторінки через horoshop_photo_selection. '
    + 'Переконайся, що Chrome доступний через Browser Use у поточній сесії Codex. Визнач доступну кількість субагентів до 10. '
    + 'Відкрий або віднови сесію через horoshop_photo_start_search з workerLimit=10. Для магазинів одночасно запусти до 8 субагентів (worker 1–8), обмежених кількістю позицій. Якщо є 8 позицій і 8 місць, задій усіх вісьмох. '
    + 'Зарезервуй worker 9 для розширеного пошуку оригіналу і worker 10 для ілюстратора. Коли manufacturerCount або illustratorCount більше нуля, запускай відповідного субагента. Якщо місць менше, використовуй вільні місця по черзі зі збереженням номерів ролей. '
    + 'Передай кожному selectionId, searchId, унікальний номер worker і правила його ролі. Правила пошуку для магазинів наведено далі. '
    + 'Якщо всі джерела вже знайдені, задай доступний ліміт для можливих повторів, стеж за парсером і запускай субагентів за потреби. '
    + 'Використовуй Google через Browser Use в Chrome. Працюй через браузерні API та DOM конкретної вкладки. Не використовуй Computer Use, системну мишу, вбудований вебпошук Codex або HTTP-запити із shell для пошуку. '
    + 'Кожен субагент створює одну власну вкладку Chrome на https://www.google.com/, повідомляє координатору її ID і повторно використовує її для всіх отриманих товарів. '
    + 'Коли вкладки готові, запускай пошук одночасно. Не працюй із вкладками користувача чи інших виконавців. Після завершення закрий лише власну тимчасову вкладку. '
    + 'Кожен субагент у циклі викликає horoshop_photo_claim_search_target і перевіряє лише отриману позицію. Після кожного резервування дій за claim.role, зберігай свій номер worker. '
    + 'Для всіх пошуків використовуй target.searchQuery. Ігноруй службові позначки на кшталт (Тех.Пак), порядок слів, мову та скорочення. Внутрішній артикул Хорошоп не потрібно шукати в магазині. '
    + 'Звір бренд, точну модель, вказаний код виробника, колір, потужність, силу струму, кількість і тип портів, модифікацію та явно зазначену комплектацію. Якщо кабель не вказаний, не вимагай його. Альтернативна назва серії допустима лише за доведеного збігу моделі й варіанта. Не вгадуй товар за загальними ознаками. '
    + 'Для marketplace і recheck відкрий https://www.google.com/search?q= з URL-кодованим target.searchQuery у власній вкладці. Перевір перші релевантні результати. '
    + 'Перевіряй магазини за пріоритетом Rozetka, ALLO, COMFY, Foxtrot. Prom використовуй лише якщо серед усіх чотирьох немає підтвердженої точної картки. '
    + 'Якщо першої видачі недостатньо, скороти запит до бренду й моделі. Виконай цільові запити Google з site:rozetka.com.ua, site:allo.ua, site:comfy.ua, site:foxtrot.com.ua для ще не перевірених пріоритетних магазинів. За потреби перевір альтернативне написання бренду або моделі. '
    + 'Перевір наявність хоча б одного чистого фото товару без упаковки й рекламних написів. Якщо всі фото непридатні, продовжуй пошук в інших магазинах. Після виявлення точного джерела з придатним фото передавай його одразу. '
    + 'Обов’язково відкрий знайдене посилання у власній вкладці Chrome, перевір кінцеву адресу після всіх перенаправлень та фактичний вміст картки. '
    + 'Переконайся, що зараз відкривається картка одного потрібного товару. Категорії, списки, результати пошуку, головні сторінки, інші товари та сторінки помилок відхиляй. '
    + 'Збережені або застарілі копії та фрагменти пошукової видачі не підтверджують доступність картки. Картка товару, якого немає в наявності, придатна, якщо вона актуальна, відповідає позиції та має фото. '
    + 'Одразу викликай horoshop_photo_submit_search_result з claimId, '
    + 'підтвердженим кінцевим посиланням і коротким доказом збігу, або null та причиною, якщо після пошуку у дозволених магазинах немає точного джерела з придатним фото. Для Prom або null зазнач, які пріоритетні магазини перевірено. '
    + 'Після першого null товар отримує інший субагент 1–8 для незалежної перевірки (recheck). Спробуй інше формулювання запиту. Координатор стежить за recheckCount і за потреби запускає іншого виконавця з номером, відмінним від recheckExcludedWorker, навіть для однієї позиції. Після другого null починається розширений пошук. '
    + 'Вільні виконавці 1–8 допомагають дев’ятому. При manufacturerCount залучай їх до незайнятих позицій. Кожен із claim.role=manufacturer шукає через Google у власній вкладці Chrome Browser Use у порядку referencePriority. '
    + 'Офіційний каталог виробника → офіційні дистриб’ютори → спеціалізовані інтернет-магазини → Alibaba → AliExpress → 1688 → інші міжнародні майданчики. '
    + 'Переходь далі лише за відсутності придатного точного збігу. Перевір офіційний статус дистриб’ютора. Для міжнародних майданчиків шукай за точним кодом моделі з site:alibaba.com, site:aliexpress.com, site:1688.com і за потреби місцевою мовою. '
    + 'Відкрий кінцеву картку одного товару після перенаправлень і застосуй ті самі правила збігу. На фото має бути чітко видно саме вибраний варіант. Відхиляй схожі моделі, неоднозначні фото, списки й фрагменти видачі. '
    + 'Через horoshop_photo_submit_manufacturer передай картку, пряме посилання на фото, докази збігу та причини відхилення попередніх джерел. У checkedSources переліч ключі з referencePriority від початку до знайденого джерела включно. Лише після перевірки всього списку без збігу передай обидва посилання як null з повним checkedSources і причиною. '
    + 'Worker 10 отримує і переглядає оригінал через horoshop_photo_get_reference та редагує саме його через ImageGen. Залиш товар на чистому білому фоні #FFFFFF без упаковки і рекламних написів. Збережи форму, колір, пропорції, роз’єми, кнопки, комплект і заводське маркування. Не домальовуй приховані деталі. '
    + 'Порівняй результат з оригіналом і програмно передай байти зображення через horoshop_photo_submit_illustration з referenceId. Не виводь Base64 у чат. Для непридатного оригіналу передай null з причиною. За відсутності ImageGen повідом про блокер. Фото вибирає і передає лише користувач у парсері. '
    + 'Якщо Browser Use недоступний, вкладка втрачена, Google показує CAPTCHA або пошук перервано технічною помилкою, повідом координатора про блокер і збережи або звільни резервування. Не замінюй Browser Use іншим способом пошуку і не позначай таку позицію як перевірену без джерела. '
    + 'Після прийняття результату субагент одразу бере наступну позицію, доки черга не порожня. За тривалого пошуку повторний claim того самого worker продовжує резервування. '
    + 'Координатор відстежує стан через horoshop_photo_selection, за потреби звільняє завдання перерваного виконавця '
    + 'через horoshop_photo_release_search_worker і запускає доступних субагентів для повторного пошуку відхилених джерел. '
    + 'Перевіряй парсинг і доступність прев’ю, повторний пошук має використовувати інші сторінки. '
    + 'Виклич horoshop_photo_finish_search після завершення пошуку та перевірки парсера. '
    + 'Якщо сесія ще має завдання, продовжуй роботу до завершення або конкретного блокера. '
    + 'Підсумуй готові до ручного перегляду позиції, проблеми та час роботи.';
}

const searchLabels: Record<HoroshopPhotoCodexSearch['status'], string> = {
  searching: 'Пошук джерел',
  waiting_for_parser: 'Очікуємо парсер',
  ready_to_finish: 'Результати готові',
  paused: 'Призупинено',
  completed: 'Завершено'
};

function elapsedTime(startedAt: string, end: number) {
  const seconds = Math.max(0, Math.floor((end - new Date(startedAt).getTime()) / 1_000));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function SearchProgressDashboard({ search }: { search: HoroshopPhotoCodexSearch }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (search.finishedAt || search.pausedAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [search.finishedAt, search.pausedAt]);
  const checked = search.foundCount + search.notFoundCount;
  const prepared = Math.min(search.total, search.preparedCount);
  const end = search.finishedAt ? new Date(search.finishedAt).getTime() : search.pausedAt ? new Date(search.pausedAt).getTime() : now;
  return <section className="horoshop-photo-search" aria-label="Паралельний пошук Codex">
    <header className="horoshop-photo-search__header">
      <div><h3>Паралельний пошук</h3><span>{searchLabels[search.status]}</span></div>
      <span className="horoshop-photo-search__time"><Icon name="history" size={17} /><span>Час роботи</span><b>{elapsedTime(search.startedAt, end)}</b></span>
    </header>
    <div className="horoshop-photo-search__bars">
      <div className="horoshop-photo-search__bar">
        <div><span>Пошук джерел</span><strong>{checked} / {search.total}</strong></div>
        <progress aria-label="Пошук джерел" value={checked} max={search.total || 1} />
        <small>{search.foundCount} підтверджено · {search.notFoundCount} потребують уваги</small>
      </div>
      <div className="horoshop-photo-search__bar horoshop-photo-search__bar--photos">
        <div><span>Фото підготовлено</span><strong>{prepared} / {search.total}</strong></div>
        <progress aria-label="Фото підготовлено" value={prepared} max={search.total || 1} />
        <small>{search.readyCount} до перегляду · {search.receivedCount} у Workspace</small>
      </div>
    </div>
    <div className="horoshop-photo-search__counts">
      <div><small>Субагенти активні</small><b>{search.activeWorkers} / {search.workerLimit}</b></div>
      <div><small>Очікують пошуку</small><b>{search.pendingCount}</b></div>
      <div><small>У парсері</small><b>{search.waitingParserCount}</b></div>
      <div><small>Потребують уваги</small><b>{search.attentionCount}</b></div>
    </div>
    <p className="horoshop-photo-search__worker-caption">Джерела знайдено / перевірено
      {search.workerLimit === 10 && <> · Повторна перевірка {search.recheckCount} · Розширений пошук {search.manufacturerCount ?? 0} · В ілюстратора {search.illustratorCount ?? 0}</>}
    </p>
    <ul className="horoshop-photo-search__workers" aria-label="Субагенти Codex">
      {search.workers.map((worker) => <li key={worker.id} data-status={worker.status}>
        <header><span><i /> {worker.role && worker.role !== 'marketplace'
          ? `${worker.id} · ${workerRoles[worker.role]}` : `Субагент ${worker.id}`}</span><b title="Знайдено / перевірено">{worker.found}/{worker.checked}</b></header>
        <strong>{worker.currentTarget?.title || (
          search.status === 'completed' ? (worker.status === 'waiting' ? 'Не залучався' : 'Завершив роботу')
            : search.status === 'paused' ? 'Призупинено' : worker.status === 'waiting' ? 'Очікує запуску' : 'Очікує завдання'
        )}</strong>
        {worker.currentTarget?.sku && <small>{worker.currentTarget.sku}</small>}
        {worker.activity && <small>{[worker.activity.domain, worker.activity.message].filter(Boolean).join(' · ')}</small>}
      </li>)}
    </ul>
  </section>;
}

const workerRoles = { recheck: 'Повторна перевірка', manufacturer: 'Розширений пошук', illustrator: 'Ілюстратор' };

function searchTargetLabel(target: Target) {
  if (target.searchStage === 'recheck') {
    return target.searchWorker ? `Повторно перевіряє субагент ${target.searchWorker}` : 'Очікує перевірки іншим субагентом';
  }
  if (target.searchStage === 'manufacturer' && ['pending', 'searching'].includes(target.searchStatus || '')) {
    return target.searchWorker ? 'Розширений пошук фото' : 'Очікує розширеного пошуку';
  }
  if (target.searchStage === 'illustrator' && ['pending', 'searching'].includes(target.searchStatus || '')) {
    return target.searchWorker ? 'Підготовка зображення на білому фоні' : 'Очікує ілюстратора';
  }
  if (target.searchStatus === 'not_found' && target.searchStage === 'manufacturer') return 'Немає придатного вихідного фото';
  if (target.sourceKind === 'generated' && target.status !== 'needs_attention') return 'Згенеровано ШІ за перевіреним фото';
  if (target.searchStatus === 'searching') return `Шукає субагент ${target.searchWorker}`;
  if (target.searchStatus === 'submitting') return `Субагент ${target.searchWorker} передає посилання`;
  if (target.searchStatus === 'pending') return 'Очікує пошуку';
  if (target.searchStatus === 'not_found') return (target.searchAttempts ?? 0) >= 3 ? 'Вичерпано спроби пошуку' : 'Джерело не підтверджено';
  return '';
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
          {progress.data?.search && <SearchProgressDashboard key={progress.data.search.id} search={progress.data.search} />}
          <p className="horoshop-photo-codex__summary">{targets.filter((target) => target.status === 'ready_for_review').length} до перегляду у Фото Парсері · {receivedCount} у робочому просторі</p>
          <ul className="horoshop-photo-codex__targets">{targets.map((target) => <li key={`${target.productId}:${target.modificationId}`}>
            <div className="horoshop-photo-codex__target-heading">
              <span><strong>{target.title}</strong> <small>{target.sku}</small></span>
              <span className="horoshop-photo-codex__status" data-status={target.status}>
                {target.searchStage && target.searchStage !== 'marketplace' && ['pending', 'searching'].includes(target.searchStatus || '')
                  ? 'У роботі' : labels[target.status]}
                {target.previewCount > 0 && ` · ${target.previewCount} фото`}{target.previewErrorCount > 0 && ` · Без прев’ю ${target.previewErrorCount}`}
              </span>
            </div>
            {searchTargetLabel(target) && <span className="horoshop-photo-search__target-status">{searchTargetLabel(target)}</span>}
            {target.searchQuery && target.searchQuery !== target.title && <small>Запит Google · {target.searchQuery}</small>}
            {target.searchReason && target.searchReason !== target.reason && <p>{target.searchReason}</p>}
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
  const oauthConnections = useQuery({ queryKey: oauthConnectionsKey, queryFn: api.horoshopPhotos.mcpOAuthConnections });
  const revokeOAuth = useMutation({
    mutationFn: (id: string) => api.horoshopPhotos.revokeMcpOAuthConnection(id),
    onSuccess: () => cache.invalidateQueries({ queryKey: oauthConnectionsKey })
  });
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
      <p>У Codex виберіть <strong>Streamable HTTP</strong> і відкрийте підключення через OAuth. Увійдіть у Workspace та підтвердьте доступ на сторінці згоди.</p>
    </div>
    <div className="horoshop-photo-mcp-card__section">
      <div className="horoshop-photo-mcp-card__token-heading">
        <h3>OAuth-підключення</h3>
        {oauthConnections.isPending && <span className="horoshop-photo-mcp-card__status" role="status">Завантажуємо…</span>}
        {oauthConnections.data && <span className="horoshop-photo-mcp-card__status" data-active={oauthConnections.data.length > 0}>
          {oauthConnections.data.length ? `Активні: ${oauthConnections.data.length}` : 'Підключень немає'}
        </span>}
      </div>
      <p>Codex отримує та оновлює токен після підтвердження доступу у Workspace.</p>
      {Boolean(oauthConnections.data?.length) && <ul className="horoshop-photo-mcp-connections">
        {oauthConnections.data?.map((connection) => <li key={connection.id}>
          <div><strong>{connection.clientName}</strong>
            <small>{new URL(connection.redirectUri).host} · Доступ до {new Date(connection.expiresAt).toLocaleDateString('uk-UA')}</small>
          </div>
          <button className="button button--danger button--small" type="button" disabled={revokeOAuth.isPending}
            aria-label={`Відкликати OAuth-підключення ${connection.clientName}`}
            onClick={() => revokeOAuth.mutate(connection.id)}>Відкликати</button>
        </li>)}
      </ul>}
      {(oauthConnections.error || revokeOAuth.error) && <p className="horoshop-photo-mcp-alert" role="alert">
        {(oauthConnections.error || revokeOAuth.error)?.message}
      </p>}
    </div>
    <div className="horoshop-photo-mcp-card__section">
      <div className="horoshop-photo-mcp-card__token-heading">
        <h3>Ручний токен доступу</h3>
        {credentials.isPending && <span className="horoshop-photo-mcp-card__status" role="status">Перевіряємо токен…</span>}
        {credentials.data && <span className="horoshop-photo-mcp-card__status" data-active={Boolean(expiresAt)}>
          {expiresAt ? `Чинний до ${new Date(expiresAt).toLocaleDateString('uk-UA')}` : 'Токен не створено'}
        </span>}
      </div>
      <p>Для ручного підключення передайте токен через змінну середовища <code>MT_PHOTO_MCP_TOKEN</code>.</p>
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
