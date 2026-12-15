# DOM-контракт вітрини Хорошоп: desktop і mobile

Актуально станом на 2026-09-15. Це канонічний cross-cutting контракт для всіх скриптів, які
вбудовуються у публічну вітрину Хорошопа: `popup-banners`, `horoshop-cart-theme`,
`horoshop-catalog-menu`, `product-selections` та майбутніх storefront-адаптерів.
`horoshop-title-labels` і `horoshop-checkout-telegram` також підпорядковуються цьому контракту.

Класи й структура DOM Хорошопа не є нашим публічним API та можуть змінитися після оновлення
платформи або теми. Фактичний код і перевірена розмітка мають пріоритет, але будь-яка розбіжність
із цим документом вважається зміною контракту: код, fixtures, тести й цей документ оновлюються
разом.

## Головне правило

**Мобільна вітрина Хорошопа — окрема DOM- та interaction-поверхня, а не лише responsive-варіант
desktop DOM.**

Звідси випливають обов'язкові правила:

1. Не переносити desktop-селектори, DOM-переміщення або сценарії кліку на mobile без окремої
   перевірки мобільної розмітки.
2. Не визначати surface лише через `innerWidth`, CSS breakpoint або viewport. У поточній вітрині
   Хорошоп може віддавати інший HTML залежно від User-Agent; viewport без mobile User-Agent не є
   валідною мобільною перевіркою.
3. Визначати surface за її семантичним DOM-коренем. Якщо обидва корені присутні одночасно,
   обробляти кожен своїм адаптером і не вважати прихований desktop/mobile корінь активним.
4. Будь-яка інтеграція має або підтримувати й тестувати обидві поверхні, або бути явно позначена
   як `desktop-only` чи `mobile-only` і не змінювати DOM іншої поверхні.
5. Селектори Хорошопа централізуються у відповідному embed-адаптері. Не розкидати альтернативні
   селектори по event handlers і не використовувати глобальний «перший схожий елемент».

CSS media queries дозволено використовувати для візуального компонування вже визначеної
поверхні. Вони не замінюють DOM-discovery та перевірку функціонального сценарію.

## Калькулятор Trade-in

Код із Workspace вставляється в HTML окремої сторінки. Він монтує iframe всередині
явно вказаного `data-mt-trade-in-calculator` і працює з цим контейнером на desktop та mobile.
На десктопі вкладеність `.layout > .layout-main > .layout-main-inner > section.page` визначає
сторінку з калькулятором. Після монтування iframe скрипт приховує сусідній `aside.layout-aside`
з `nav.sideMenu` та прибирає лівий відступ у `.layout-main-inner`, як у тематичних акціях.
Мобільний шаблон `section.blog > .blog__inner` не має цієї бокової колонки. Заголовок,
навігаційний шлях і головне меню вітрини залишаються доступними на обох поверхнях.

Висота й прокручування узгоджуються повідомленнями між iframe і вітриною. Повідомлення
перевіряються за origin, вікном-джерелом та ідентифікатором калькулятора. Тести покривають
окрему розмітку десктопа й мобільної версії з mobile User-Agent і viewport.

## Сторінка тематичної акції

У шаблоні звичайної сторінки заголовок є сусідом `.page-content` на десктопі й `.text`
усередині `.blog__inner` на мобільному. У шаблоні публікації блогу заголовок і метадані
знаходяться всередині `.article`. На десктопі публікація має окремий `aside.layout-aside`
у тому самому `.layout`, а `.layout-main-inner` додає відступ між меню й контентом.
Мобільна публікація використовує `.blog__inner > .article` без цього бічного блоку.

Коли в контенті є `.mt-campaign`, стилі акції приховують заголовок, метадані та коментарі
відповідної публікації. Блок коментарів має селектор `#comments-container` на десктопі
й `.blog__comments` на мобільному. На десктопі також прибираються `aside.layout-aside`
та відступ до нього.
Навігаційний шлях залишається в межах контенту. Звичайні сторінки з акцією приховують свій
заголовок за окремими правилами.

## Поточна матриця поверхонь

| Область | Desktop | Mobile | Правило |
| --- | --- | --- | --- |
| Корінь кошика | `.popup.__cart`, fallback `#cart.popup` | `#cart-drawer.cart`, fallback `#cart-drawer` | Surface визначається коренем, а не шириною екрана |
| Затемнення кошика | найближчий `.overlay` | не використовувати desktop overlay-контракт | Стан overlay синхронізується лише з desktop popup |
| Список товарів кошика | `.cart-content`, `.cart-items`, `.cart-section`, `.cart-item` | `.cart__block`, `.cart__body`, mobile cart items | Власником вертикального scroll має бути внутрішній контейнер відповідної surface |
| Рекомендації кошика | `.j-cart-additional`, `.cart-recommended`, `.productsSlider*` | `.cart__related-goods`, `.carousel*`, `.catalog-card--small` | Desktop carousel controller не підключати до mobile carousel |
| Оформлення замовлення | `.cart-btnOrder .btn` у `.cart-foot` | `.cart__order` | Не переносити desktop footer DOM у mobile drawer |
| Підтвердження замовлення | `section.checkout.__success > .checkout-main`; ізольований slot створюється у вільній зоні праворуч | `.checkout-success` безпосередньо в `main.wrapper`; блок додається наступним sibling | Адаптери запускаються лише на `/checkout/complete/<id>/` і не читають дані замовлення |
| Головний buy box товару | `.product-order__block--buy`, compatibility fallback-и `.product-order` і `.product__section--order` | `.product__block--orderBox [data-view-block="orderBox"] .product-card--main[itemprop="offers"] .product-card__buy-button` | Кнопка має бути scoped до головного товару |
| Ціна на сторінці товару | box `.product-price__box`, поточна ціна `.product-price__item` | box `.product-card__price-box`, поточна ціна `.product-card__price` | Числове значення читається з `meta[itemprop="price"]`; desktop/mobile адаптери незалежні |
| Назва сторінки товару | `h1.product-title[itemprop="name"]` | `h1.heading.heading--xl[itemprop="name"]` | Лейбл додається окремим першим дочірнім вузлом; текст заголовка не переписується |
| Назва картки товару | `.productsSlider-title`, `.catalogCard-title`, `.productsList-title` | `.catalog-card__title`; URL береться з `.catalog-card__link[href]` | Визначення лейбла робиться через опубліковану URL-мапу, а не через viewport |
| Назва товару в кошику | контейнер `.popup.__cart .cart-title`, URL із вкладеного `.cart-title a[href]` (fallback `.cart-image a[href]`) | `#cart-drawer .cart-item__link[href]` | У кошику стікери відсутні, тому джерелом є синхронізований каталог і URL товару |
| Меню каталогу | `.j-products-menu` і `.productsMenu-*` | не модифікується | Поточний catalog-menu adapter є `desktop-only` і обмежений `min-width: 1024px` |

`horoshop-cart-theme` позначає знайдені roots атрибутом `data-mt-cart-surface="desktop|mobile"`.
Він може мінімально перемістити вже наявний desktop footer для компонування, але не відтворює
native markup через `innerHTML` і не замінює нативні вузли, посилання чи event handlers.

Desktop-адаптер `horoshop-catalog-menu` тимчасово фіксує `body` зі збереженим
scroll offset, доки відкрите штатне меню. Наявний scrollbar на `html` залишається
видимим: резервувати порожній `scrollbar-gutter` після його приховування не можна.
Закриття меню відновлює позицію сторінки й прибирає власні класи та CSS-змінні.
Правила обмежені `min-width: 1024px`; нативний mobile-каталог не змінюється.

## Сторінка товару та кнопка «Купити»

### Desktop

Кнопку головного товару шукаємо в такому порядку:

```css
.product-order__block--buy .j-buy-button-add[id^="j-buy-button-widget-"]
.product-order .j-buy-button-add[id^="j-buy-button-widget-"]
.product__section--order .j-buy-button-add[id^="j-buy-button-widget-"]
```

Для стану «вже в кошику» використовуються ті самі контейнери з
`.j-buy-button-remove[id^="j-buy-button-widget-"]`.

### Mobile

Основна кнопка має бути обмежена mobile order box і `.product-card--main`:

```css
.product__block--orderBox [data-view-block="orderBox"]
  .product-card--main[itemprop="offers"]
  .product-card__buy-button > .j-buy-button-add[id^="j-buy-button-widget-"]
```

Стан «вже в кошику» визначається відповідною `.j-buy-button-remove`. Допускається семантичний
fallback усередині `[itemtype$="/Product"] [itemprop="offers"] .product-card__buy-button`, але не
глобальний `.j-buy-button-add`: перед головним buy box можуть бути кнопки слайдерів або супутніх
товарів.

### Native descriptor

- нативний cart ID береться тільки з `id="j-buy-button-widget-<digits>"`;
- `buyId` із нашого каталогу може бути артикулом/SKU. Ненумерований `buyId` **ніколи** не можна
  передавати в кошик як native ID;
- для додавання `data-quantity` має бути числом більше нуля; заборонено мовчки підставляти `1`;
- тип береться з `data-cartproducttype` (`dataset.cartproducttype`), а не hardcode-иться за
  зовнішньою назвою товару;
- `data-skin` відрізняється між surface (`mobile`, `small_mobile` тощо) і не є ознакою головного
  товару;
- URL рекомендації, артикул сторінки та числовий native ID, якщо він наданий, перевіряються до
  будь-якої операції запису.

Артикул сторінки визначається через налаштований `data-article-selector`, потім через
`[itemprop="sku"]`, `meta[property="product:retailer_item_id"]`, `[data-product-article]` або JSON-LD.
Ці fallback-и є спільними, але їх треба перевіряти окремо на desktop і mobile HTML.

Стан наявності спочатку визначається через
`.product-header__availability--out-of-stock` або `[data-availability="out-of-stock"]`, а далі —
через семантичні `itemprop`, `href`, `data-product-availability`, `data-availability` і текст.
Відсутність buy button сама по собі не означає `out_of_stock`: потрібний вузол може просто мати
іншу структуру на mobile.

## Native cart contract

Для desktop і mobile використовується нативний runtime Хорошопа, якщо він підтримує обидва методи
`appendProduct` і `getProductById`:

```js
const instance = window.AjaxCart?.getInstance?.();
const cart = [instance, instance?.Cart].find((candidate) => candidate
  && typeof candidate.appendProduct === 'function'
  && typeof candidate.getProductById === 'function');

window.AjaxCart.openCartOnAdd = true;
cart.appendProduct({ type, quantity: Number(quantity), id }, []);
```

Факт успішного виклику `appendProduct` ще не означає успіх. Додавання підтверджується тільки після
того, як `getProductById(id, type)` повернув товар або збільшену кількість. Поточний timeout
спостереження — 4,5 секунди.

Заборонено:

- викликати приватний `_widget/ajax_cart` напряму;
- емулювати native ID з артикулу, URL чи локального UUID;
- створювати приховану proxy-кнопку замість перевіреного native descriptor;
- вважати cart operation успішною лише тому, що клік або метод не кинув exception;
- повторно додавати товар, якщо native cart або `.j-buy-button-remove` уже показує його в кошику.

## Вибірки товарів і косметична стара ціна

`product-selections` не переробляє нативний слайдер рекомендацій Хорошопа. Збережена вибірка
містить стабільні зовнішні ID товарів/модифікацій і порядок, а публічний `embed.js` на кожен запит
читає актуальну синхронізовану проєкцію `search_horoshop_*`. Недоступні, приховані або видалені
позиції пропускаються без блокування сторінки.

Вибірки товарів і тематичні акції використовують однакові режими розрахункової старої ціни та спільний
промозавантажувач. Посилання картки отримує лише непрозорий `mt_promo=<uuid>`. Відсоток або сума
надбавки не передаються у відкритих URL-параметрах. Спільний скрипт віджетів, встановлений у desktop- і mobile-шаблоні,
підключає `promo-loader.js` лише за наявності токена. Промозавантажувач перевіряє цільовий host/path
і лише після цього застосовує оформлення. Без токена промомодуль не завантажується.

Правила price adapter:

- значення поточної ціни читається з `meta[itemprop="price"]`, а не парситься з довільного тексту;
- стара ціна додається новим sibling-вузлом у відповідний price box; нативний price node не
  переміщується й не переписується через `innerHTML`;
- поточна ціна отримує службовий клас для червоного кольору тільки коли це ввімкнено у вибірці чи акції;
- desktop `.product-price__box` і mobile `.product-card__price-box` обробляються різними adapter
  descriptors; breakpoint або `innerWidth` не визначає surface;
- дозволений лише observer конкретного знайденого price box. Body-wide `MutationObserver` для
  косметичної ціни заборонений;
- візуальна стара ціна ніколи не змінює ціну, яку Хорошоп/1С передає до кошика або замовлення.

## Лейбли назв товарів за стікерами

`horoshop-title-labels` зберігає впорядкований набір правил. Кожне правило містить текст і стиль
лейбла та один або кілька стабільних ключів стікерів. Якщо товар відповідає кільком активним
правилам, усі відповідні лейбли додаються до назви у порядку правил. Вони є звичайними inline-
вузлами, тому переносяться разом із назвою й не накладаються один на одного як графічні стікери.

Розмір тексту зберігається в правилі окремо для трьох груп поверхонь: сторінка товару,
картка товару та кошик. Дозволений діапазон — `8–32px`. Одне значення сторінки товару
використовують незалежні desktop/mobile product adapters, значення картки — незалежні
desktop/mobile card adapters, а значення кошика — незалежні desktop/mobile cart adapters.
Embed передає розмір конкретному вузлу через inline CSS-змінну `--mt-label-font-size`; визначати
тип поверхні лише за шириною viewport заборонено.

Публічний embed не читає стікери з випадкової ділянки HTML. На момент запиту скрипта сервер:

1. читає опубліковані правила;
2. бере поточне покоління `search_horoshop_products` і `search_horoshop_modifications`;
3. об'єднує стікери товару й модифікації;
4. будує same-store URL-мапу `path → label`;
5. вбудовує мапу та перевірені стилі у відповідь `embed.js`.

Завдяки цьому кошик підтримується навіть тоді, коли його DOM не містить жодного стікера. Після
синхронізації каталогу нові товари автоматично потрапляють під уже опубліковані правила без
повторного збереження конструктора.

Окремі adapter families:

- desktop product: `h1.product-title[itemprop="name"]`;
- desktop cards: `.productsSlider-i`, `.catalogCard`, `.productsList-item`;
- desktop cart: `.popup.__cart .cart-item.j-cart-product`, контейнер назви `.cart-title` і вкладене посилання `.cart-title a[href]` (fallback `.cart-image a[href]`);
- mobile product: `h1.heading.heading--xl[itemprop="name"]`;
- mobile cards: `.catalog-card`, `.catalog-card__title`, `.catalog-card__link[href]`;
- mobile cart: `#cart-drawer .cart__item.j-cart-product` і `.cart-item__link[href]`.

Embed додає лише власний `span[data-mt-title-label="v1"]`, є idempotent, спостерігає AJAX-заміни
карток/кошика через `MutationObserver` та ніколи не замінює нативний title/link через `innerHTML`.
Текст записується через `textContent`, кольори проходять серверну валідацію `#RRGGBB`, а URL
приймаються лише для домену підключеного магазину. Помилка або відсутній URL-мапінг означає
fail-open: нативна назва залишається без змін.

## Telegram-блок після замовлення

`horoshop-checkout-telegram` працює лише на URL виду `/checkout/complete/<id>/`. Опублікована
конфігурація містить одне HTTPS-посилання `t.me`/`telegram.me`, текст і візуальні параметри кнопки.
Сервер генерує QR як self-contained `data:image/png` для того самого нормалізованого URL, тому
клієнтський embed не звертається до стороннього QR-сервісу й не передає дані замовлення.

Розмір QR-коду та шрифт кнопки налаштовуються незалежно для desktop і mobile. Допустимий розмір
QR — ціле число `160–320 px`, шрифт кнопки — `12–24 px`, спільне скруглення кнопки — `0–32 px`.
Workspace показує ці межі біля кожного поля та не надсилає чернетку або публікацію з невалідним
значенням. Для конфігурацій, створених до появи mobile-полів, mobile успадковує відповідні desktop
значення. Публічний payload містить окремі PNG для потрібної щільності кожної поверхні.

Desktop і mobile використовують незалежні adapter families:

- desktop: `section.checkout.__success` із прямим дочірнім `.checkout-main`; оскільки Хорошоп не
  створює aside-вузол на success page, адаптер додає власний absolute slot у фактичну вільну зону
  праворуч і перераховує її геометрію при resize, не змінюючи `.checkout-main`;
- mobile: `.checkout-success` безпосередньо в `main.main.wrapper`; картка додається одразу після native
  success-блоку й не використовує desktop `.checkout-aside`;
- обидва посилання — QR і кнопка — ведуть на один опублікований Telegram URL та відкриваються з
  `noopener noreferrer`;
- marker `data-mt-checkout-telegram="v1"` гарантує idempotency. Відсутність потрібного кореня або
  інший path означають fail-open без змін сторінки.

Станом на 2026-09-15 live desktop checkout `1920×1080` підтвердив корінь
`section.checkout.__success`, прямий `.checkout-main` шириною близько `890px` і вільну праву зону
близько `550px`; штатного `.checkout-aside` на сторінці немає. Окремий mobile mode при viewport
`390×844` підтвердив `.checkout-success` безпосередньо в `main.wrapper`. Регресійні fixtures не
об’єднують ці поверхні; перевірка через примусовий mobile mode не підміняє окремий прогін із
mobile User-Agent після зміни платформи.

## Discovery та fallback

Безпечний порядок для кнопки в popup-рекомендації:

1. Нормалізувати same-store URL. `www` та apex можуть вважатися одним магазином, але foreign origin
   заборонений; path і query цільового товару мають збігатися точно.
2. Спробувати знайти кнопку у вже наявній картці цього самого товару в поточному DOM.
3. Якщо її немає, виконати same-origin `fetch` сторінки товару з timeout 4,5 секунди. Fetch
   успадковує поточний User-Agent, тому mobile browser має отримати mobile HTML.
4. Перевірити redirect URL, артикул і, коли `buyId` числовий, native ID.
5. Розібрати descriptor за окремими desktop/mobile selector families.
6. Викликати native cart і дочекатися підтвердженої зміни.

Для операцій запису діє **fail-closed**: якщо surface, товар, quantity, ID або native cart не
підтверджені, товар не додається, popup залишається відкритим і показує «Спробувати ще».
Звичайні посилання на назві та фото товару залишаються працездатним fail-open шляхом до його
сторінки. Помилка embed-адаптера не повинна блокувати нативну вітрину.

## Неблокуючий товарний промобанер

Кампанія `product_promo` принципово відрізняється від modal-попапів:

- не створює повноекранний `.backdrop` або інший overlay;
- не змінює `body/html overflow` і не блокує scroll сторінки;
- host займає лише геометрію самої плаваючої панелі, має `pointer-events: none`, а взаємодію
  повертає лише власній картці через `pointer-events: auto`;
- не перехоплює фокус під час появи, має `role="complementary"` та `aria-modal="false"`;
- положення задається незалежно для desktop (`top_left`, `top_right`, `bottom_left`,
  `bottom_right`) і mobile (`top`, `bottom`); mobile-панель завжди центрується по горизонталі;
- формат задається пресетом `notification`, `compact`, `standard`, `wide` або `custom`.
  Кожен формат одночасно показує рівно один товар із повним набором: фото, назва, ціна та
  кнопка «Купити»; різниця між форматами полягає в геометрії, а не в кількості карток.
  `notification` наслідує патерн ненав'язливого sales-notification віджета, але не залежить
  від стороннього сервісу;
- формат `notification` приймає лише необов’язкові заголовок та основний текст; порожні поля не
  створюють плейсхолдерів або порожніх відступів, а надзаголовок і загальне зображення кампанії
  в цьому форматі ігноруються. Товарний ряд має фіксовані grid-зони `media`, `product-title`,
  `price` і `buy`, тому тексти кампанії не можуть переставити фото, ціну чи кнопку;
- у форматі `compact` параметр `showPromoTitle` керує лише заголовком кампанії і не впливає на
  основний текст або назву товару. Інші формати показують налаштований текст кампанії;
- внутрішні горизонтальні або вертикальні скроли у `product_promo` заборонені. Геометрія картки,
  зображення і типографіка мають адаптуватися окремо для desktop та mobile так, щоб увесь товар
  залишався видимим;
- якщо вибрано кілька товарів, embed по черзі показує одну картку, а нижня часова лінія відображає
  прогрес до наступного перемикання відповідно до `rotationSeconds`. Колір заповнення і підкладки
  задаються незалежно через `timelineColor` та `timelineTrackColor`. Наведення курсора на банер
  призупиняє і таймер, і анімацію лінії зі збереженням залишку часу; вихід курсора продовжує той
  самий відлік незалежно від того, який елемент банера залишається у фокусі;
- за кількох товарів між контентом і часовою лінією відображається компактна навігація
  «попередній / номер поточного / наступний». Ручне перемикання синхронно змінює товар, ціль
  фонового посилання та починає для нового товару повний відлік `rotationSeconds`;
- радіус кнопки задається через `buttonBorderRadius` і однаково застосовується у прев’ю та
  публічному embed-коді;
- уся площа панелі веде на сторінку поточного товару. Кнопка закриття та «Купити» залишаються
  окремими інтерактивними елементами й не запускають перехід через фонове посилання;
- якщо каталог повернув Horoshop-зображення з технічним суфіксом на кшталт
  `photo_+0d110a42f1.png`, API та embed мають нормалізувати його до канонічного
  `photo.png`. Тест повинен перевіряти саме URL, який реально завантажується з CDN;
- клік поза банером ніколи не закриває його і не перехоплюється ним; закриття виконує лише
  власна кнопка, якщо кампанія дозволяє dismiss;
- список рекламованих товарів (`popup_banner_promo_products`) не є списком сторінок таргетингу
  (`popup_banner_product_targets`). Один банер може рекламувати одну групу товарів, але
  показуватися на іншій групі сторінок;
- кнопка «Купити» використовує той самий окремо перевірений desktop/mobile native-cart discovery,
  що й рекомендації для відсутнього товару. Після підтвердженого додавання неблокуюча панель
  залишається відкритою, щоб покупець міг переглянути інші товари.

Поведінка і розклад кампанії налаштовуються окремо від її вигляду:

- умови показу: затримка після завантаження, відсоток прокручування, бездіяльність або
  намір покупця вийти. Умова «Намір вийти» недоступна для товарного промобанера;
- обмеження: усі пристрої / лише desktop / лише mobile, частота на сесію, через N годин або
  через N днів, а також максимальна кількість показів за одну сесію;
- автоматичне закриття і швидкість ротації товарів у форматі `notification`;
- дати кампанії, часовий пояс, активні дні тижня та щоденний часовий інтервал. Інтервал,
  у якому початок пізніше завершення, вважається нічним і переходить через північ.

Regression-тест для цієї кампанії обов'язково перевіряє desktop User-Agent + viewport і mobile
User-Agent + viewport, відсутність `.backdrop`, незмінний `body.style.overflow`, відсутність
автофокусу та доступність елементів вітрини поза host.

## Умова показу «Намір вийти»

`exit_intent` — це умова показу, а не окремий тип банера. Вона застосовується до звичайного
інформаційного попапа і має бути доступна новим банерним форматам, які не мають власної
несумісної логіки. Вона чітко заборонена для:

- `product_promo` — товарного промобанера;
- `out_of_stock_recommendations` — альтернатив відсутнього товару.

При `exit_intent` банер не показується за звичайною затримкою: `delayMs` визначає лише час,
після якого розпізнавання наміру виходу стає активним. Контент, макет, кнопки та правила цілі
не змінюються: умова керує лише моментом показу.

Desktop і mobile мають незалежні сигнали:

- desktop: курсор залишає viewport через верхню межу (`mouseout` без `relatedTarget`,
  `clientY <= 10`) після завершення періоду активації;
- mobile: після того, як покупець прокрутив сторінку щонайменше на 140 px, швидкий жест униз
  повертає viewport до верхньої ділянки (`scrollY <= 80`), або покупець повертається на вкладку,
  яка була прихована щонайменше 600 мс;
- mobile-контракт вимагає одночасно mobile User-Agent і viewport до 600 px. Сам viewport не є
  доказом мобільної вітрини;
- кнопка «Назад» та History API не перехоплюються: умова не додає фіктивних history entries
  і не змушує покупця повторно виходити зі сторінки;
- усі listeners і таймер активації видаляються під час показу, зміни URL або повторного
  `evaluate()`, тому один намір не створює дублікати попапа;
- повторні покази, device targeting і розклад застосовуються тим самим механізмом, що й до інших
  кампаній. Рекомендоване початкове обмеження — один показ за сесію.

Regression-тест `exit_intent` обов'язково перевіряє, що попап відсутній до сигналу, окремо
емулює desktop mouse-exit і mobile touch-exit із mobile User-Agent + viewport та підтверджує
відсутність показу від звичайного руху курсора або недостатнього mobile scroll depth. API-тест також
перевіряє заборону цієї умови для `product_promo` і `out_of_stock_recommendations`.

## Lifecycle і MutationObserver

Кошик та частини сторінки Хорошоп може створювати, видаляти або перемальовувати після завантаження.
Тому адаптер:

- запускає discovery одразу й повторює його після релевантних DOM-змін;
- є idempotent і не додає дублікати style/embed listeners;
- відстежує desktop і mobile roots окремо;
- після закриття/видалення desktop popup скидає власний стан overlay, щоб він не блокував сторінку;
- не реагує нескінченно на власні службові атрибути;
- припиняє асинхронну дію, якщо popup або цільовий host уже видалено.

## Обов'язкова перевірка змін

Кожна зміна Horoshop embed, selector map, cart flow, scroll або layout повинна мати:

1. Окремий desktop fixture і окремий mobile fixture. Один responsive fixture не покриває обидві
   поверхні.
2. Перевірку головного product scope із decoy-кнопкою супутнього товару перед основною кнопкою.
3. Позитивний сценарій і негативні сценарії: відсутній native cart, неправильний артикул/ID,
   невалідна quantity, redirect на інший path, exception та cart без підтвердженої зміни.
4. Перевірку already-in-cart без повторного `appendProduct`.
5. Перевірку збереження native links, nodes і event handlers після підключення теми.
6. Перевірку власника scroll: внутрішній список/сітка прокручується, зовнішній popup не обрізає
   доступний контент, фон сторінки не перехоплює scroll відкритого modal/drawer.
7. Реальну browser-перевірку щонайменше у такій матриці:

| Surface | User-Agent | Viewport | Що перевірити |
| --- | --- | --- | --- |
| Desktop laptop | desktop | `1366×768` | popup/cart уміщується, CTA доступний, список і рекомендації мають правильний scroll |
| Desktop | desktop | `1920×1080` | структура, carousel, overlay lifecycle, додавання в кошик |
| Mobile | mobile Android/iOS | близько `390×844` | саме mobile HTML, сітка popup, touch scroll, native cart count/drawer |

Mobile-перевірка лише через DevTools viewport зі збереженим desktop User-Agent не приймається.
Після зміни теми або platform markup Хорошопа live-перевірка обох поверхонь повторюється, а дата й
нові selectors фіксуються тут разом із regression fixtures.

## Поточне покриття

- `tests/popup-banners.integration.test.js` перевіряє desktop buy box, mobile order box,
  decoy-кнопку, ID/quantity validation, native rejection, already-in-cart і підтверджений cart add;
- `tests/horoshop-cart-theme.integration.test.js` перевіряє обидва корені кошика, збереження markup,
  links та listeners, desktop layout/carousel, mobile scroll і lifecycle overlay;
- `tests/horoshop-checkout-telegram.integration.test.js` окремо перевіряє desktop completion slot,
  mobile success sibling, єдиний URL для QR/кнопки, path guard та незмінність даних замовлення;
- `docs/horoshop-catalog-menu/README.md` описує окремий `desktop-only` контракт меню каталогу.

JSDOM fixtures є regression-контрактом репозиторію, але не замінюють live browser-перевірку після
зміни Хорошопом своєї теми або runtime.
