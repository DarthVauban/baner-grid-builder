# Десктопний парсер фото Хорошоп

## Підготовка фото через Codex

MCP з транспортом Streamable HTTP працює на `/mcp` у тому самому контейнері, що й MT Workspace.
Для OAuth-підключення додайте адресу MCP у Codex. Приклад конфігурації `config.toml`:

```toml
[mcp_servers.horoshop-photo]
url = "https://<адреса-workspace>/mcp"
auth = "oauth"
```

Команда `codex mcp login horoshop-photo` відкриває браузерну авторизацію. Codex реєструє OAuth-клієнта,
Workspace просить увійти через наявну систему авторизації та підтвердити доступ до фото Хорошоп, після
чого Codex отримує короткостроковий токен через обмін одноразового коду з PKCE. OAuth-підключення діє
30 днів, токен доступу діє до однієї години й оновлюється з ротацією refresh token.
У вкладці «Фото товарів → Підключення MCP» можна переглянути й відкликати активні OAuth-підключення.
Якщо сервер уже налаштований із `bearer_token_env_var` або `http_headers_helper`, який передає ручний
заголовок Authorization, при переході на OAuth приберіть відповідний параметр.

Ручний токен також доступний у цій вкладці, його можна передати через `MT_PHOTO_MCP_TOKEN`.
Обидва способи дають доступ лише до власних вибірок Хорошоп відповідно до актуальних прав користувача.
OAuth використовує discovery `/.well-known/oauth-protected-resource/mcp` та
`/.well-known/oauth-authorization-server`, динамічну реєстрацію публічного клієнта й PKCE S256.
Callback обмежений локальними адресами Codex та OAuth-адресами ChatGPT. Токени зберігаються в БД у вигляді хешів.

1. У Workspace відкрийте вибірку й натисніть «Скопіювати завдання для Codex».
2. Вставте завдання в Codex. Головний агент читає всі сторінки вибірки через `horoshop_photo_selection`,
   перевіряє доступність Chrome через Browser Use, відкриває `horoshop_photo_start_search` та запускає
   до восьми субагентів для магазинів, обмежених кількістю позицій для пошуку. Кожен з них має номер
   від 1 до 8, створює одну вкладку Chrome на Google та повторно використовує її для всіх своїх позицій.
   Після готовності вкладок координатор запускає пошук одночасно. У режимі `workerLimit=10` є
   ще дві ролі для розширеного пошуку оригіналу й редагування зображення.
3. Субагенти отримують наступну вільну позицію через `horoshop_photo_claim_search_target`.
   Для Google використовують `target.searchQuery`. MCP зберігає оригінал у `target.title`, а із запиту
   прибирає службові позначки пакування, наприклад `(Тех.Пак)`, `[тех-пак]` та `технічне пакування`.
   Позначення моделі, кольору та комплектації в дужках залишаються. У Фото парсері 0.9.11 така сама
   обробка діє для кнопки Google, гарячої клавіші та збору посилань.

   У своїй вкладці виконавець перевіряє перші релевантні результати через браузерні API та DOM.
   Якщо збіг не знайдено, скорочує запит до бренду й моделі та перевіряє решту пріоритетних доменів.
   Порядок магазинів — Rozetka, ALLO, COMFY, Foxtrot. Лише потім перевіряють Prom.
   На кінцевій картці звіряють бренд і модель, вказаний код виробника, колір, потужність, силу струму,
   тип і кількість портів, модифікацію та явно зазначені аксесуари. Внутрішній артикул Хорошоп,
   мова й порядок слів не впливають на збіг. Альтернативна назва серії прийнятна за підтвердженої
   ідентичності моделі та варіанта. Не вимагайте кабелю, якщо у вибірці його не зазначено.
   Після перевірки виконавець одразу передає кінцеве посилання та доказ збігу через
   `horoshop_photo_submit_search_result`. Після прийняття
   результату субагент бере наступну позицію. Блок «Прогрес Codex» відображає останній збережений
   стан пошуку, поточні товари субагентів, кількість джерел, готові фото та час роботи.
   Якщо Google показує CAPTCHA або вкладка стає недоступною, виконавець повідомляє координатора
   про технічний блокер, зберігаючи або звільняючи незавершене резервування.
   Після завершення виконавець закриває лише власну тимчасову вкладку.
   `horoshop_photo_release_search_worker` звільняє завдання перерваного виконавця.
   Резервування відновлюються за `searchId` і мають обмежений строк дії. До трьох підтверджених
   альтернативних джерел на позицію можна перевірити в одній сесії, якщо парсер відхилив попередні.
   Головний агент викликає `horoshop_photo_finish_search`, коли черга пошуку і підготовка фото завершилися.
4. Запущений і підключений Windows-парсер автоматично готує прев’ю. Статус «До перегляду» означає,
   що він підтвердив доступні прев’ю. Виберіть кадри у вкладці «Робочий простір → До перегляду».
5. «Повернути на пошук» повідомляє Codex, що потрібне інше джерело. «Передати фото» створює чернетку
   у Workspace з вибраними кадрами. Публікація в Хорошоп залишається самостійною дією у вебінструменті.

Якщо десктопний клієнт вимкнений, посилання чекають у черзі. Після закриття парсера локальні попередні
перегляди відновлюються повторним отриманням фото з того самого завдання.

Для одночасної роботи всіх ролей задайте `agents.max_concurrent_threads_per_session = 10` у конфігурації
Codex і перезапустіть клієнт. За меншої кількості доступних місць координатор запускає ролі по черзі.
Значення `workerLimit` від 1 до 8 зберігають попередній режим пошуку лише в магазинах.
Інструмент `horoshop_photo_submit_sources` залишається доступним для прямої передачі посилань.

### Розширений пошук та фото на білому фоні

Потрібен Фото парсер 0.9.8 або новіший. У режимі `workerLimit=10` перша відповідь `sourceUrl: null`
з поясненням ставить позицію в чергу `recheck` без створення помилки в парсері. Інший субагент
1–8 незалежно перевіряє картки з альтернативним запитом. Координатор відстежує `recheckCount` і
за потреби запускає виконавця, номер якого відрізняється від `recheckExcludedWorker`, навіть якщо
позиція лише одна. Другий `null` переводить товар до розширеного пошуку. Для джерел, відхилених
парсером, третю спробу також виконує інший пошуковець. Після трьох відхилених джерел або
натискання «Розширений пошук» («Шукати у виробника» у версіях 0.9.8–0.9.9) позиція також потрапляє
до черги виконавця 9. Якщо Codex завершив сесію, запустіть скопійоване завдання ще раз.
MCP не запускає клієнт Codex самостійно.

1. Координатор стежить за `manufacturerCount` та `illustratorCount`. Обидві резервні ролі отримують
   окремі завдання через `horoshop_photo_claim_search_target` зі своїм номером. Порожня черга однієї ролі
   не завершує пошук. Повторне отримання завдання продовжує резервування на 10 хвилин.
2. Після кожного резервування перевіряйте `claim.role`. Для `marketplace` й `recheck` передавайте результат
   через `horoshop_photo_submit_search_result`. Коли вільних завдань магазину й доступних повторних
   перевірок немає, виконавці 1–8 допомагають виконавцю 9. Вони отримують роль `manufacturer` і
   користуються `horoshop_photo_submit_manufacturer` під своїм номером. Якщо виконавець 9 вільний,
   остання позиція цієї черги залишається для нього. Лише виконавець 10 може редагувати фото.

   Усі виконавці розширеного пошуку використовують Google у власній вкладці Chrome Browser Use за порядком `referencePriority` із завдання.
   Спочатку перевіряють офіційний каталог виробника, потім офіційних дистриб’юторів, спеціалізовані
   інтернет-магазини, Alibaba, AliExpress, 1688 та інші міжнародні майданчики. До наступного джерела
   переходять лише за відсутності придатного точного збігу. Перевіряють повноваження дистриб’ютора.
   Відкривають кінцеву картку одного товару після перенаправлень та звіряють модель, код виробника за наявності,
   колір, модифікацію, комплектацію й належність фото до конкретного варіанта.

   Через `horoshop_photo_submit_manufacturer` передають `catalogUrl`, пряму публічну HTTPS-адресу `imageUrl`,
   доказ збігу, причини відхилення попередніх джерел і `checkedSources` від початку списку до збігу включно.
   Для Alibaba це `["manufacturer", "official_distributor", "specialist_store", "alibaba"]`.
   Два `null` дозволені лише після перевірки всього списку включно з `aliexpress`, `marketplace_1688` і `other_international`.
   Сервер перевіряє порядок заявлених джерел і домен картки для Alibaba, AliExpress та 1688.
   За технічної помилки або CAPTCHA виконавець повідомляє координатора та зберігає або звільняє завдання.
3. Виконавець 10 отримує фото через `horoshop_photo_get_reference`. У Codex з підтримкою програмних
   викликів показує блок зображення через `image(result.content[0])`, перевіряє фото й редагує його
   в ImageGen з `num_last_images_to_include: 1`. Прибирає коробку і рекламні написи, залишає білий фон
   #FFFFFF, зберігає колір, форму, роз’єми та заводське маркування. Якщо частини товару приховані,
   передає `imageBase64: null` з поясненням. Протягом сесії доступні дві різні вихідні фотографії
   на позицію. Відсутність ImageGen або недоступність передачі файлу є технічним блокером.
4. Після звірки з оригіналом ілюстратор викликає `horoshop_photo_submit_illustration` з `referenceId`
   з `claim.reference.id` та `imageBase64` з `result.image_url.split(',')[1]` програмно, без копіювання
   даних у чат. Обидва вхідні зображення мають бути статичними JPEG, PNG або WebP до 8 МіБ кожне,
   від 200 × 200 пікселів до 24 Мп. Сервер перевіряє декодування й світлі кути результату.
5. Обидві копії WebP тимчасово зберігаються окремо від медіатеки. Підключений парсер з активним
   резервуванням отримує їх через `GET /api/desktop/photo-parser/jobs/:id/illustrations/:illustrationId/:kind`
   (`reference` та `generated`), звіряє SHA-256 і показує обидва прев’ю у вкладці «До перегляду».
   З версії 0.9.10 над оригіналом видно домен картки товару. Оригінал доступний лише для порівняння.
   Перевірте дрібні деталі й виберіть згенероване фото вручну.
   Після передавання або відхилення файли порівняння видаляються. Видалення вибірки також очищає їх.

## Ручне завантаження з комп’ютера

У Фото парсері 0.9.9 або новішому відкрийте «Робочий простір» та натисніть «Вибрати файли» біля поля посилання.
Виберіть до 40 фото JPEG, PNG або WebP для однієї позиції, звірте прев’ю та позначте потрібні кадри.
До натискання «Передати в робочий простір» файли залишаються в тимчасовому кеші парсера.
«До посилання» повертає попереднє джерело. Оновлення черги зберігає вибір у поточному сеансі.

Сервер повідомляє про підтримку режиму через `supportsLocalFiles` у завданні десктопного парсера.
Для `source`, `assets` та `complete` парсер передає `adapterId=local-files` без URL та локального шляху.
Робочий простір зберігає чернетку з порожнім посиланням, а кожне фото отримує адресу з медіатеки.
Для звичайного парсингу вимога HTTPS залишається чинною.

## Поточна схема парсера

Статус: web queue, desktop pairing/device API, lease/heartbeat, staging uploads і publication
реалізовані міграціями `063`, `065–070`.

## Призначення

Web-інструмент `/tools/horoshop-photo-parser` формує точну selection товарів/модифікацій із
синхронізованого Horoshop catalog. Завдання може виконати server parser або paired desktop app.
Desktop app шукає source pages, запускає свої adapters і повертає вибрані images. Публікація в
Horoshop завжди лишається окремою web-дією.

## Черга й draft model

- Selection створюється зі списку title/SKU entries або поточних catalog filters.
- Product без modifications отримує `gallery_common` draft.
- Кожна active modification отримує окремий `images` draft.
- Один draft не може одночасно мати більше одного active `queued|running` run.
- Selection items і runs мають стабільний `sort_order`/`queue_position`.
- Batch зберігає provenance: source selection/run, creator, executor і timestamps.

Server worker відновлює interrupted server runs після restart. Desktop run має device lease,
heartbeat, progress і повертається в queue після expiry/revoke/release.

## Pairing

1. Авторизований користувач із `horoshop_photo_parser` створює pairing.
2. Web показує 12-символьний одноразовий code з TTL 10 хвилин.
3. Desktop app обмінює code на opaque 256-bit device token.
4. Backend зберігає лише HMAC token; повторний claim неможливий.
5. Device бачить тільки jobs користувача, який його підключив.

Web management API:

```text
GET    /api/search/horoshop/photos/desktop/devices
POST   /api/search/horoshop/photos/desktop/pairings
GET    /api/search/horoshop/photos/desktop/pairings/:id
DELETE /api/search/horoshop/photos/desktop/devices/:id
```

## Device API

Перший claim не має device token:

```text
POST /api/desktop/photo-parser/pairings/claim
```

Після claim усі requests використовують `Authorization: Bearer <device-token>`:

```text
GET    /api/desktop/photo-parser/session
DELETE /api/desktop/photo-parser/session
GET    /api/desktop/photo-parser/jobs
POST   /api/desktop/photo-parser/jobs/:id/claim
POST   /api/desktop/photo-parser/jobs/:id/heartbeat
PUT    /api/desktop/photo-parser/jobs/:id/source
POST   /api/desktop/photo-parser/jobs/:id/assets
POST   /api/desktop/photo-parser/jobs/:id/complete
POST   /api/desktop/photo-parser/jobs/:id/fail
POST   /api/desktop/photo-parser/jobs/:id/release
```

Asset upload приймає raw `image/*` до 8 MB. На run дозволено до 40 unique images; server перевіряє
source URL, SHA-256, MIME/dimensions і sort order.

## Завершення run

Desktop app:

1. claim-ить job і продовжує lease heartbeat-ами;
2. зберігає validated HTTPS source URL;
3. upload-ить staging assets;
4. `complete` передає source metadata й атомарно замінює local draft assets;
5. `fail` фіксує sanitized error та очищає staging uploads;
6. `release` повертає job у queue без success.

Expired lease, revoked device або app crash не повинні залишати draft у вічному `running`.

## Web publication

```text
POST /api/search/horoshop/photos/drafts/:id/publish
POST /api/search/horoshop/photos/selections/:id/publish/stream
```

Mode — `append` або `replace`. Bulk endpoint повертає NDJSON progress. Publication повторно перевіряє
active connection/generation і серіалізується з іншими Horoshop external writes.

У вкладці «Вибірки» можна вручну видалити окрему позицію через `DELETE /api/search/horoshop/photos/selections/:id/targets`.
Укажіть `productId` і `modificationId` у JSON. Для товару без модифікацій передайте `modificationId: null`.
Після прийняття імпорту Хорошопом опубліковані позиції прибираються з поточної вибірки. Для публікації
однієї чернетки Workspace передає `selectionId` у тілі запиту. Позиції без фото й позиції з помилкою
залишаються у вибірці. Коли опубліковано всі позиції, вибірка закривається.

Міграція `104` додає незалежний журнал `search_horoshop_photo_publications` та durable unlink queue
`search_horoshop_photo_cleanup_files`. Журнал містить артикул, ціль, режим, користувача, час, snapshot
фото й результат передачі/перевірки/очищення. Він не видаляється разом із вибіркою, файлами,
чернеткою чи підключенням. `GET /api/search/horoshop/photos/publications` повертає останні 50 передач
поточного магазину без внутрішніх шляхів і source URLs; web показує їх у «Історія передачі фотографій».

## Security

- source pages і image URLs мусять використовувати HTTPS;
- device token, pairing code і Horoshop credentials не логуються;
- кожен request повторно перевіряє device revoke, user approval, tool access і 2FA requirement;
- desktop token має бути доступний тільки Electron main process;
- на Windows token зберігається через Electron `safeStorage`/DPAPI;
- browser renderer не отримує token або Horoshop credentials;
- device не може claim-ити job іншого user.

## Cleanup

- revoke device повертає його active jobs у queue;
- failed/expired staging uploads видаляються;
- після успішного `catalog/import` виконується живий scoped `catalog/export`: звіряються точний
  артикул/модифікація, окреме поле `images`/`gallery_common`, галереї до та після імпорту;
- очищення дозволено тільки коли з’явилась повна кількість нових незалежних HTTPS-посилань;
  `append` додатково має зберегти попередні фото, `replace` — повернути точну кількість переданих;
- кожен новий файл має відповісти на HTTPS HEAD успішним image Content-Type; redirect, 404,
  нульова довжина чи недоступність зберігають копії. Probes не передають API token та блокують private DNS;
- незмінна галерея, неповний імпорт, невідома структура, відсутня baseline, workspace URL чи помилка
  перевірки залишають фото у сховищі. Збіг лише кількості старих фото не підтверджує передачу;
- після підтвердження видаляються лише snapshot assets успішної чернетки (включно з відхиленими
  користувачем фото), потім порожні папки. Спільні assets інших чернеток/active runs зберігаються;
- worker повторює непідтверджену перевірку до 5 разів з інтервалом щонайменше хвилину, без нового
  імпорту. Відсутня baseline чи 5 невдалих перевірок дають `unconfirmed` і зберігають файли;
- DB cleanup та постановка unlink у чергу транзакційні; фізичне видалення повторюється після
  помилки файлової системи/перезапуску. Успішна передача не стає помилкою через cleanup;
- старі публікації без snapshot/baseline автоматично не очищуються;
- delete selection каскадно прибирає selection-based queue;
- disconnect Horoshop видаляє selections, drafts, runs, pairings і connection-owned media;
- generated/runtime media не додаються в Git.

## Перевірка

Contract tests містяться у `tests/horoshop-photo-parser.test.js` і
`tests/horoshop-routes.integration.test.js`; web interactions — у
`client/src/pages/HoroshopPhotoParserPage.test.tsx`.
