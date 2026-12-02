# Telegram backups

Статус: ручні/планові backup, Telegram delivery і transactional restore реалізовані. Керування
доступне admin-користувачу на `/admin/integrations` і `/admin/backups`.

## Telegram integration

1. Створіть bot через `@BotFather`.
2. Для personal chat натисніть **Start** і використовуйте ID користувача, не bot ID.
3. Для group додайте bot і використовуйте numeric chat ID.
4. Для channel додайте bot як admin із правом публікації та використовуйте `@username` або ID.
5. Відкрийте **Адміністрування → Інтеграції → Telegram** і збережіть token та target у блоці
   **Бот і місце доставки**.

Сервер перевіряє token, відхиляє власний bot ID і виконує безпечну перевірку надсилання документа до
збереження encrypted token.

Хмарний Telegram Bot API приймає documents до 50 MB. MT Workspace залишає safety margin і не
намагається надсилати частковий archive. Для більших production backup можна увімкнути
окремий Local Bot API на тій самій VPS. Офіційний local mode підтримує upload до 2000 MB і
передавання файлу локальним `file://` URI.

Поточний формат підтримує до 2 ГіБ вихідних даних і медіафайлів. PostgreSQL повертає рядки
порціями з одного узгодженого знімка. Архів записується й розпаковується потоково через
тимчасові файли. Стиснений архів обмежений 520 МіБ для сумісності з endpoint відновлення
та reverse proxy. Для хмарного Telegram діє менший ліміт відправлення 49 МіБ.

## Local Telegram Bot API

Docker Compose містить opt-in profile `telegram-local`. Сервіс не публікує порт 8081 на VPS і
доступний лише в приватній Compose network. Docker image зафіксований immutable digest.

У deployment `.env` на VPS додайте:

```dotenv
TELEGRAM_LOCAL_MODE=true
```

У картці **Telegram** заповніть блок **Великі бекапи через Local Bot API**:

```dotenv
Telegram API ID=<api_id from my.telegram.org>
Telegram API Hash=<api_hash from my.telegram.org>
```

Пара шифрується тим самим AES-256-GCM контуром, що й інші integration secrets, і ніколи не
повертається у browser API. Для заміни введіть обидва нові значення. Application записує їх у
приватний runtime volume з правами `0600`; Local Bot API відстежує зміну файла і автоматично
перезапускається. Відкриті значення потрібні в runtime volume, оскільки сам процес Telegram читає
`API_ID/API_HASH` лише під час запуску.

Файл `.telegram-bot-api.env` з режимом `600` залишається необов’язковим bootstrap/rollback способом.
Якщо він існує, container використовує його до першого збереження ключів із робочого простору:

```dotenv
TELEGRAM_API_ID=<api_id from my.telegram.org>
TELEGRAM_API_HASH=<api_hash from my.telegram.org>
```

Шаблон є у `.telegram-bot-api.env.example`, а сам файл доданий до `.gitignore`.

`TELEGRAM_API_BASE_URL` можна не вказувати: у local mode замовчуванням є
`http://telegram-bot-api:8081`. Deployment workflow побачить `TELEGRAM_LOCAL_MODE=true`, завантажить
зафіксований image і запустить profile. Якщо ключі ще не налаштовані, container безпечно очікує їх,
а робочий простір залишається доступним для первинного налаштування.

Якщо `TELEGRAM_LOCAL_MODE` відсутній, deployment після перевірки PostgreSQL відновлює local mode
за наявністю збережених зашифрованих API-ключів у `integration_settings` або валідного bootstrap
файла `.telegram-bot-api.env`. Workflow експортує визначений режим до створення app container,
запускає відповідний Telegram profile і звіряє режим усередині застосунку. Це запобігає поверненню
до 50 MB через втрачений прапорець після перенесення конфігурації. Наявність ключів перевіряється
без виведення секретів; нова інсталяція без ключів використовує cloud API. Явний
`TELEGRAM_LOCAL_MODE=false` має пріоритет і навмисно залишає cloud API. Файл `.env` не змінюється.

Перед першим запуском local API один раз викличте `logOut` у cloud Bot API. Токен не передавайте
у chat і не зберігайте у shell history:

```sh
read -rsp 'Bot token: ' BOT_TOKEN
curl -fsS -X POST "https://api.telegram.org/bot${BOT_TOKEN}/logOut"
unset BOT_TOKEN
```

Після цього використовуйте звичайний manual backup для перевірки.

### Життєвий цикл тимчасового архіву

1. MT Workspace записує знімок у приватний тимчасовий каталог `telegram_backup_transfer` volume.
2. У тому самому каталозі формується підписаний `.tar.gz`. Вихідні тимчасові файли прибираються.
3. Local Bot API читає готовий архів через read-only mount і відправляє його в Telegram.
4. Після відповіді `sendDocument` або помилки MT Workspace видаляє весь тимчасовий
   каталог у `finally`.

На час створення VPS має мати вільне місце під вихідний знімок і готовий стиснений архів.
Відновлення теж використовує тимчасове місце під розпаковані дані та підготовлені медіафайли.

## Формат архіву

Ім’я містить environment marker і timestamp:

```text
mt-workspace-backup_<environment>_<date>.tar.gz
```

Архів містить:

- `manifest.json` — format/version, `APP_ENVIRONMENT`, hostname, build SHA, schema migration,
  checksums і HMAC signature;
- `database-index.json` — список таблиць і колонок, розміри файлів таблиць, контрольні суми та кількість рядків;
- `database/*.ndjson` — один JSON-рядок на запис таблиці. `schema_migrations` зберігається у вигляді номера в маніфесті;
- `media/` — файли локального catalog media volume.

Нові архіви мають версію 2. Підписані архіви версії 1 з `database.json` можна відновити
тим самим endpoint.

Environment також входить у Telegram caption. Не визначайте DEV/PROD за `NODE_ENV`: deployment
передає `APP_ENVIRONMENT=development|production`.

Signing key і integration encryption key походять від `JWT_SECRET`. Після його зміни попередні
архіви навмисно не проходять перевірку. Зберігайте secret стабільним і поза Git.

## Розклад і API

Підтримуються daily/weekly schedule, local `HH:mm`, weekday й IANA timezone. Worker перевіряє due
schedule раз на хвилину та записує success/failure у `backup_runs`.

```text
GET  /api/admin/backups
PUT  /api/admin/backups/settings
POST /api/admin/backups/run
POST /api/admin/backups/restore
PUT  /api/admin/integrations/telegram
PUT  /api/admin/integrations/telegram/local-api
```

Одночасно може виконуватись лише одна backup/restore operation в app process.

## Restore

Restore доступний лише admin і приймає оригінальний `.tar.gz`:

1. перевіряє format/version, HMAC, database checksum і кожен media checksum;
2. переходить у maintenance mode;
3. готує media у staging directory і створює rollback copy;
4. замінює database snapshot в одній PostgreSQL transaction;
5. активує staged media;
6. записує результат у `backup_runs` і виходить із maintenance mode.

Якщо валідація або database transaction не завершилась, попередні media відновлюються. Runtime
staging directories не є користувацькими backup-копіями й не повинні додаватися в Git.

## Перевірка

Після конфігурації:

1. запустіть manual backup і перевірте caption/environment/file name;
2. завантажте archive з Telegram без перепакування;
3. на staging виконайте restore та звірте користувачів, settings і media;
4. перевірте daily/weekly `nextRunAt` у потрібній timezone;
5. переконайтеся, що reverse proxy дозволяє `/api/admin/backups/restore` до 520 MB.
