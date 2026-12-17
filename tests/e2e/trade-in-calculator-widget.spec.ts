import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect, devices } from '@playwright/test';
import sharp from 'sharp';
import { horoshopWidgetEmbedPath, horoshopWidgetLoaderScript } from '../../src/modules/horoshop-widgets/widget.service.js';
import {
  tradeInStorefrontConfigPath, tradeInStorefrontEmbedPath, tradeInStorefrontEmbedScript
} from '../../src/modules/trade-in-calculator/storefront.embed.js';
import { tradeInCalculatorEmbed } from '../../src/modules/trade-in-calculator/widget.embed.js';

const storefront = 'https://trade-in-store.test';
const workspace = 'https://trade-in-workspace.test';
const publicId = '2669bf42-3b07-4656-bb31-6f886839897f';
const api = `${workspace}/api/public/trade-in-calculators/${publicId}`;
const assets = process.env.TRADE_IN_CALCULATOR_WEB_DIR || path.resolve('dist/web');
const originalProductPhoto = storefront + '/content/images/13/13051354450120_+d809880b37.jpg';
const productThumbnail = storefront + '/content/images/13/320x320l80nn0/13051354450120.webp';
const offer = {
  id: 'variant', productId: 'smartphone', title: 'iPhone 16 128 ГБ', sku: 'IP16-128', imageUrl: originalProductPhoto,
  price: 2299900, oldPrice: null, used: false, storageGb: 128, availability: 'В наявності',
  inStock: true, color: { label: 'Чорний', hex: '#000000' }
};
const alternateOffer = {
  ...offer, id: 'variant-256', title: 'iPhone 16 256 ГБ', sku: 'IP16-256', storageGb: 256, price: 2199900,
  color: { label: 'Синій', hex: '#315a9e' }
};
const unavailableOffer = {
  ...alternateOffer, id: 'variant-256-black', title: 'iPhone 16 256 ГБ Black', sku: 'IP16-256-BLACK',
  color: offer.color, price: null, availability: 'Немає в наявності', inStock: false
};
const duplicateCombination = { ...offer, id: 'variant-other-sku', sku: 'IP16-128-OTHER', price: 2399900 };
const accessory = { ...offer, id: 'cover-offer', productId: 'cover', title: 'Чохол з каталогу', sku: 'COVER-16',
  storageGb: null, color: null, price: 79900 };
const accessoryTitles = ['Зарядний пристрій', 'Кабель', 'Захисне скло',
  ...Array.from({ length: 21 }, (_, index) => `Аксесуар для смартфона № ${index + 1}`)];
const accessories = [accessory, ...accessoryTitles.map((title, index) => ({
  ...accessory, id: `accessory-offer-${index}`, productId: `accessory-${index}`, title, sku: `ACCESSORY-${index}`
}))].map((item) => ({ id: item.productId, title: item.title, offers: [item] }));
const products = [
  { id: offer.productId, title: 'iPhone 16', brand: 'Apple', popularity: 1, offers: [alternateOffer, duplicateCombination, offer, unavailableOffer] },
  ...['15', '14', '13', ...Array.from({ length: 21 }, (_, index) => `12 серія ${index + 1}`)].map((model) => ({
    id: `phone-${model}`, title: `iPhone ${model}`, brand: 'Apple', popularity: 0,
    offers: [{ ...offer, id: `variant-${model}`, productId: `phone-${model}`, title: `iPhone ${model} 128 ГБ`, sku: `IP${model}-128` }] }))
];
const device = {
  rateId: 'iphone-14-pro-128', model: 'iPhone 14 Pro', storageGb: 128, condition: 'ideal', sim: 'physical',
  amount: 1800000, colorId: 'space-black', color: 'Space Black'
};
const deviceSelection = { rateId: device.rateId, condition: device.condition, sim: device.sim, colorId: device.colorId, action: 'exchange' };
const pinnedPhoto = '/media/catalog/library/pinned-iphone.webp';
const deviceRate = { id: device.rateId, model: device.model, storageGb: 128, prices: { physical: 1800000, esim: 1650000, defects: 1550000 }, imageUrl: '' };
const otherRates = [
  ...Array.from({ length: 14 }, (_, index) => `iPhone ${index + 4}`),
  'iPhone Duo', 'iPhone 17e', 'iPhone Air', 'iPhone SE (2022)'
].map((model, index) => ({ ...deviceRate, id: `iphone-model-${index}-128`, model }));
const secondRate = otherRates.find(({ model }) => model === 'iPhone 13')!;
const secondSelection = { rateId: secondRate.id, condition: 'defects', sim: 'esim', action: 'sale' };
const store = { id: 'store', name: 'Mobile Trend', city: 'Київ', address: 'вул. Прикладна, 5', hoursText: '10:00–19:00' };

for (const mobile of [false, true]) {
  test.describe(mobile ? 'Мобільна сторінка Хорошопа' : 'Десктопна сторінка Хорошопа', () => {
    const deviceSettings = devices[mobile ? 'Pixel 7' : 'Desktop Chrome'];
    test.use({ viewport: deviceSettings.viewport, userAgent: deviceSettings.userAgent, isMobile: mobile, hasTouch: mobile });

    test('mounts on the configured page without HTML and submits exchange and mixed applications', async ({ page }) => {
      let showModelListPhotos = true;
      let intakeRequests = 0;
      let catalogRequests = 0;
      let storeRequests = 0;
      let originalPhotoRequests = 0;
      const sharedScript = workspace + horoshopWidgetEmbedPath;
      await page.route(storefront + '/**', async (route) => {
        const requestMobile = /Android|Mobile/u.test(route.request().headers()['user-agent']);
        expect(requestMobile).toBe(mobile);
        const manual = new URL(route.request().url()).searchParams.has('manual');
        const snippet = manual ? `<div id="manual-placement" data-mt-trade-in-calculator="${publicId}"></div>` : '';
        const desktopPage = (title: string, snippet: string, menu: string) => `<div class="layout">
          <div class="layout-main"><div class="layout-main-inner"><section class="page">
            <nav class="breadcrumbs" aria-label="Навігаційний шлях">Головна / ${title}</nav>
            <h1 class="main-h">${title}</h1>${snippet
              ? `<div class="page-content"><div class="article-text __fullWidth text">${snippet}</div></div>` : ''}
          </section></div></div>
          <aside class="layout-aside"><div class="layout-aside-inner"><nav class="sideMenu" aria-label="${menu}">
            <a href="/delivery">Оплата і доставка</a>
          </nav></div></aside>
        </div>`;
        const content = requestMobile
          ? `<section class="blog wrapper"><div class="blog__inner">
              <nav class="breadcrumbs" aria-label="Навігаційний шлях">Головна / Trade-in магазину</nav>
              <h1 class="heading">Trade-in магазину</h1>${snippet ? `<div class="text">${snippet}</div>` : ''}
            </div></section>`
          : `<div class="wrapper">${desktopPage('Trade-in магазину', snippet, 'Меню Trade-in')}
              ${desktopPage('Інша сторінка', '', 'Меню іншої сторінки')}</div>`;
        const navigation = '<a href="/catalog">Каталог магазину</a>';
        const header = requestMobile
          ? `<header id="header"><div class="header__right"><div class="search"></div></div>
              <nav aria-label="Головне меню">${navigation}</nav></header>`
          : `<header class="header"><div class="header__top"><nav class="site-menu j-site-menu" aria-label="Головне меню">
              <span class="site-menu__item">${navigation}</span></nav></div></header>`;
        await route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
          <style>
            .layout { display: flex } .layout-main { order: 1; flex-grow: 1; min-width: 0 }
            .layout-main-inner { padding-left: 20px } .layout-aside { flex: 0 0 220px }
          </style>
          <script async src="${sharedScript}"></script>
          ${header}
          <main>${content}<section class="text">Сусідній блок</section></main>` });
      });
      await page.route(sharedScript, (route) => route.fulfill({
        contentType: 'application/javascript', body: horoshopWidgetLoaderScript({
          storeDomain: new URL(storefront).hostname,
          widgets: [{ id: 'trade-in-calculator', path: tradeInStorefrontEmbedPath }]
        }, workspace)
      }));
      await page.route(workspace + tradeInStorefrontEmbedPath, (route) => route.fulfill({
        contentType: 'application/javascript; charset=utf-8', body: tradeInStorefrontEmbedScript()
      }));
      await page.route(workspace + tradeInStorefrontConfigPath, (route) => route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: { data: {
          storeOrigins: [storefront], headerLinkUrl: '/trade-in/', publicIds: [publicId],
          placements: [{ publicId, pathname: '/trade-in/' }]
        } }
      }));
      await page.route(api + '/embed.js', (route) => route.fulfill({
        contentType: 'application/javascript; charset=utf-8', body: tradeInCalculatorEmbed(publicId, [storefront])
      }));
      await page.route(api + '/frame', async (route) => route.fulfill({
        contentType: 'text/html; charset=utf-8',
        headers: { 'content-security-policy': `frame-ancestors ${storefront}`, Link: `<${new URL(api).pathname}/intake>; rel=preload; as=fetch; crossorigin` },
        body: await readFile(path.join(assets, 'trade-in-calculator.html'), 'utf8')
      }));
      await page.route(workspace + '/web-assets/**', (route) => route.fulfill({
        path: path.join(assets, new URL(route.request().url()).pathname)
      }));
      await page.route(workspace + pinnedPhoto, async (route) => route.fulfill({
        contentType: 'image/webp', body: await sharp({ create: { width: 20, height: 24, channels: 3, background: '#fbdd13' } }).webp().toBuffer()
      }));
      await page.route(productThumbnail, async (route) => route.fulfill({
        contentType: 'image/webp', body: await sharp({ create: { width: 32, height: 32, channels: 3, background: '#ffffff' } }).webp().toBuffer()
      }));
      await page.route(originalProductPhoto, (route) => {
        originalPhotoRequests += 1;
        return route.abort();
      });
      await page.route(api + '/intake', (route) => {
        intakeRequests += 1;
        return route.fulfill({ headers: { 'cache-control': 'no-store' }, json: { data: {
          devices: [...otherRates, deviceRate],
          showModelListPhotos,
          models: [
            ...otherRates.map(({ model }) => ({ id: model, name: model, imageUrl: '', colors: [] })),
            { id: device.model, name: device.model, imageUrl: pinnedPhoto, colors: [{ id: device.colorId, name: device.color, hex: '#212121' }] }
          ],
          storeUrl: storefront
        } } });
      });
      await page.route(api + '/catalog', (route) => {
        catalogRequests += 1;
        return route.fulfill({ json: { data: { products, catalogReady: true } } });
      });
      await page.route(api + '/stores', (route) => {
        storeRequests += 1;
        return route.fulfill({ json: { data: [store] } });
      });
      await page.route(api + '/accessories/smartphone', (route) => route.fulfill({ json: { data: accessories } }));
      const purchase = [{ productId: offer.productId, offerId: offer.id, quantity: 1, forProductId: null }];
      await page.route(api + '/quote', (route) => {
        const selection = route.request().postDataJSON();
        const mixed = selection.devices.length === 2;
        expect(selection.devices).toEqual(mixed ? [deviceSelection, secondSelection] : [deviceSelection]);
        expect(selection.items).toEqual(purchase);
        const exchanged = { ...device, action: 'exchange' };
        const sold = { ...secondSelection, model: secondRate.model, storageGb: 128, amount: secondRate.prices.defects };
        return route.fulfill({ json: { data: {
          mode: mixed ? 'mixed' : 'exchange', devices: mixed ? [exchanged, sold] : [exchanged],
          items: [{ offer, quantity: 1, forProductId: null }], deviceTotal: mixed ? 3350000 : 1800000,
          exchangeTotal: 1800000, itemTotal: 2299900, due: 499900, remaining: 0,
          payout: mixed ? sold.amount : 0, token: mixed ? 'mixed-reviewed' : 'reviewed'
        } } });
      });
      await page.route(api + '/applications', async (route) => {
        const input = route.request().postDataJSON();
        const mixed = input.quoteToken === 'mixed-reviewed';
        expect(input).toMatchObject({ storeId: 'store', quoteToken: mixed ? 'mixed-reviewed' : 'reviewed', name: 'Олена' });
        expect(input.items).toEqual(purchase);
        expect(input.devices).toEqual(mixed ? [deviceSelection, secondSelection] : [deviceSelection]);
        await route.fulfill({ status: 201, json: { data: { id: 'application', number: mixed ? '10429' : '10428' } } });
      });

      const container = page.locator(`[data-mt-trade-in-calculator="${publicId}"]`);
      const element = container.locator('iframe');
      await page.goto(storefront + '/trade-in-other/');
      await expect(page.locator('#mt-trade-in-header-style')).toHaveCount(1);
      await expect(container).toHaveCount(0);
      await page.goto(storefront + '/trade-in?utm_source=test');
      await expect(element).toHaveCount(1);
      const placementHost = page.locator(mobile ? 'section.blog > .blog__inner' : 'section.page').filter({ has: container });
      await expect(placementHost.locator(':scope > [data-mt-trade-in-calculator]')).toHaveCount(1);
      await expect(page.getByRole('heading', { name: 'Trade-in магазину' })).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Головне меню' })).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Навігаційний шлях' }).filter({ hasText: 'Trade-in магазину' })).toBeVisible();
      await expect(page.getByText('Сусідній блок')).toBeVisible();
      expect(page.viewportSize()).toEqual(deviceSettings.viewport);
      if (mobile) {
        await expect(page.locator('aside.layout-aside')).toHaveCount(0);
        await expect(page.locator('#mt-trade-in-desktop-layout')).toHaveCount(0);
      } else {
        const layout = page.locator('.layout').filter({ has: container });
        await expect(layout.locator('aside.layout-aside')).toHaveCount(1);
        await expect(layout.locator('aside.layout-aside')).toBeHidden();
        await expect(page.getByRole('navigation', { name: 'Меню іншої сторінки' })).toBeVisible();
        await expect(layout.locator('.layout-main-inner')).toHaveCSS('padding-left', '0px');
        const bounds = await layout.boundingBox();
        expect(await element.boundingBox()).toMatchObject({ x: bounds?.x, width: bounds?.width });
      }
      const frame = container.frameLocator('iframe');
      await expect(frame.getByRole('button', { name: 'Модель', exact: true })).toBeVisible();
      expect(intakeRequests).toBe(1);
      expect(catalogRequests).toBe(0);
      expect(storeRequests).toBe(0);
      const root = frame.locator('#trade-in-calculator-root');
      const sidebar = frame.getByRole('complementary', { name: 'Ваш обмін' });
      const work = root.locator('.tic-work');
      const firstActions = work.getByRole('group', { name: /Дія для iPhone 14 Pro ·/ });
      const exchangeFirst = firstActions.getByRole('radio', { name: 'Обміняти' });
      const amount = sidebar.locator('.tic-summary__amount strong');
      const steps = frame.getByRole('list', { name: 'Кроки обміну' });
      const pageSize = mobile ? 10 : 20;
      async function expectExchangeLayout(title: string) {
        await expect(work.getByRole('heading', { name: title, exact: true })).toBeVisible();
        await expect(sidebar).toBeVisible();
        await expect.poll(async () => {
          const [summaryBox, workBox] = await Promise.all([sidebar.boundingBox(), work.boundingBox()]);
          if (!summaryBox || !workBox) return 0;
          return mobile ? workBox.y - (summaryBox.y + summaryBox.height)
            : summaryBox.x - (workBox.x + workBox.width);
        }).toBeGreaterThan(0);
        if (mobile) {
          const [summaryBox, workBox] = await Promise.all([sidebar.boundingBox(), work.boundingBox()]);
          expect(summaryBox!.width).toBeCloseTo(workBox!.width, 0);
        }
      }

      await expectExchangeLayout('Оцініть свій iPhone');
      await expect(steps.getByRole('button', { name: 'Покупка' })).toBeDisabled();
      await expect(root.locator('.tic')).toHaveCSS('background-color', 'rgb(246, 245, 242)');
      const devicePanel = root.locator('.tic-panel');
      await expect(devicePanel).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(devicePanel).toHaveCSS('border-top-width', '0px');
      await expect(devicePanel).not.toHaveCSS('box-shadow', 'none');
      await expect.poll(async () => {
        const outerHeight = (await element.boundingBox())?.height || 0;
        const innerHeight = (await root.boundingBox())?.height || 0;
        return Math.abs(outerHeight - Math.ceil(innerHeight));
      }).toBeLessThanOrEqual(1);

      await page.evaluate(({ origin, id }) => {
        window.dispatchEvent(new MessageEvent('message', {
          source: window, origin, data: { type: 'mt-trade-in:height', publicId: id, height: 99999 }
        }));
      }, { origin: workspace, id: publicId });
      expect((await element.boundingBox())?.height).toBeLessThan(99999);

      const modelField = frame.getByRole('button', { name: 'Модель' });
      await modelField.click();
      const modelMenu = frame.getByRole('listbox', { name: 'Модель' });
      const modelSearch = modelMenu.getByRole('textbox', { name: 'Пошук моделі' });
      expect((await modelMenu.getByRole('option').allTextContents()).slice(0, 4)).toEqual(['iPhone Duo', 'iPhone 17e', 'iPhone Air', 'iPhone 17']);
      await modelMenu.evaluate((menu) => { menu.scrollTop = 85; });
      expect(await modelMenu.evaluate((menu) => menu.scrollTop)).toBeGreaterThan(0);
      await expect(modelMenu.locator('.custom-select__search')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      expect(await modelMenu.evaluate((menu) => {
        const header = menu.querySelector('.custom-select__search')!;
        return Math.abs(header.getBoundingClientRect().top - menu.getBoundingClientRect().top - menu.clientTop);
      })).toBeLessThanOrEqual(1);
      await modelSearch.fill('14 Pro');
      const modelOption = frame.getByRole('option', { name: 'iPhone 14 Pro' });
      const preview = frame.getByRole('group', { name: 'Ваш телефон' });
      const previewImage = preview.getByRole('img', { name: device.model });
      async function expectPhonePreview() {
        await frame.getByRole('button', { name: 'Пам’ять' }).click();
        await frame.getByRole('option', { name: '128 ГБ' }).click();
        await expect(preview).toHaveCount(0);
        await expect(work.getByRole('button', { name: 'Далі', exact: true })).toBeDisabled();
        await frame.getByRole('button', { name: 'Колір' }).click();
        await frame.getByRole('option', { name: 'Space Black' }).click();
        await expect(previewImage).toHaveAttribute('src', pinnedPhoto);
        await expect.poll(() => previewImage.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(20);
        await expect(preview.getByRole('heading')).toHaveText('iPhone 14 Pro · 128 ГБ · Space Black');
      }
      await expect(modelOption.locator('img')).toHaveAttribute('src', pinnedPhoto);
      await modelOption.click();
      await expect(modelField.locator('img')).toHaveAttribute('src', pinnedPhoto);
      await expectPhonePreview();

      showModelListPhotos = false;
      await page.goto(storefront + '/trade-in/?manual=1');
      await expect(container).toHaveCount(1);
      await expect(page.locator('#manual-placement').locator('iframe')).toHaveCount(1);
      await page.addScriptTag({ url: api + '/embed.js' });
      await expect(element).toHaveCount(1);
      await modelField.click();
      await modelSearch.fill('14 Pro');
      await expect(modelOption).toBeVisible();
      await expect(modelOption.locator('img')).toHaveCount(0);
      await modelOption.click();
      await expect(modelField.locator('img')).toHaveAttribute('src', pinnedPhoto);
      await expectPhonePreview();
      await expect(amount).toHaveText(/до 18\s000 ₴/);
      await work.getByRole('button', { name: 'Далі', exact: true }).click();
      await expectExchangeLayout('У якому стані iPhone?');
      await expect.poll(() => catalogRequests).toBe(1);
      await frame.getByRole('button', { name: 'Назад', exact: true }).click();
      await expect(preview).toBeVisible();
      await work.getByRole('button', { name: 'Далі', exact: true }).click();
      await frame.getByRole('radio', { name: 'Ідеальний стан' }).check();
      await frame.getByRole('radio', { name: 'Лише eSIM' }).check();
      await expect(amount).toHaveText(/16\s500 ₴/);
      await frame.getByRole('radio', { name: 'Є фізична SIM (з eSIM або без)' }).check();
      await work.getByRole('button', { name: 'Далі', exact: true }).click();
      await expectExchangeLayout('Ваші iPhone оцінено');
      await exchangeFirst.check();
      const addTradeInPhone = sidebar.getByRole('button', { name: 'Здати ще один телефон' });
      await expect(addTradeInPhone).toBeVisible();
      if (mobile) await expect(sidebar.getByRole('button', { name: 'Деталі' })).toHaveAttribute('aria-expanded', 'false');
      else {
        await expect(sidebar.locator('.tic-summary__trade-in').getByText(/18\s000 ₴/)).toHaveCSS('font-weight', '400');
        await addTradeInPhone.hover();
        await expect(addTradeInPhone).toHaveCSS('color', 'rgb(251, 221, 19)');
      }
      await addTradeInPhone.click();
      await expect(frame.getByRole('button', { name: 'Модель' })).toContainText('Оберіть модель iPhone');
      await frame.getByRole('button', { name: 'Назад', exact: true }).click();
      await frame.getByRole('button', { name: 'Назад', exact: true }).click();
      await expect(frame.getByRole('radio', { name: 'Ідеальний стан' })).toBeChecked();
      await work.getByRole('button', { name: 'Далі', exact: true }).click();
      await expect(frame.getByRole('button', { name: 'Змінити', exact: true })).toHaveCount(1);
      await work.getByRole('button', { name: 'Далі', exact: true }).click();
      await expectExchangeLayout('Оберіть смартфон');
      await expect(frame.getByRole('button', { name: 'Вживані', exact: true })).toHaveCount(0);
      const cards = frame.getByRole('article');
      await expect(cards).toHaveCount(pageSize);
      await expect(work.getByRole('button', { name: 'Далі', exact: true })).toBeDisabled();
      if (!mobile) {
        await page.setViewportSize({ width: 1050, height: deviceSettings.viewport.height });
        await expect(cards).toHaveCount(15);
        await page.setViewportSize(deviceSettings.viewport);
        await expect(cards).toHaveCount(pageSize);
      }
      await work.getByRole('button', { name: 'Завантажити ще' }).click();
      await expect(cards).toHaveCount(Math.min(pageSize, products.length - pageSize));
      await work.getByRole('button', { name: 'Попередні товари' }).click();
      await expect(cards).toHaveCount(pageSize);
      const card = cards.first();
      await expect(card.getByRole('heading', { name: alternateOffer.title })).toBeVisible();
      const bounds = await cards.evaluateAll((items) => items.map((item) => {
        const { top, left, right, width } = item.getBoundingClientRect();
        return { top, left, right, width };
      }));
      const firstRow = bounds.filter((item) => item.top === bounds[0].top);
      expect(firstRow).toHaveLength(mobile ? 2 : 4);
      expect(firstRow.every((item) => Math.abs(item.width - bounds[0].width) <= 1)).toBe(true);
      const workRect = await work.evaluate((item) => item.getBoundingClientRect().toJSON());
      expect(Math.abs(firstRow[0].left - workRect.left)).toBeLessThanOrEqual(1);
      expect(Math.abs(firstRow[firstRow.length - 1].right - workRect.right)).toBeLessThanOrEqual(1);
      await expect(card.getByText('Новий', { exact: true })).toHaveCount(0);
      await expect(card).toHaveCSS('border-top-width', '0px');
      const productImage = card.locator('.tic-product-card__image');
      await expect(productImage).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      const firstImage = productImage.locator('img');
      await expect(firstImage).toHaveAttribute('src', productThumbnail);
      await expect(firstImage).toHaveAttribute('loading', 'eager');
      await expect(firstImage).toHaveAttribute('fetchpriority', 'high');
      await expect.poll(() => firstImage.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(32);
      await expect(cards.nth(mobile ? 2 : 4).locator('.tic-product-card__image img')).toHaveAttribute('loading', 'lazy');
      expect(originalPhotoRequests).toBe(0);
      const imageHeight = await productImage.evaluate((node) => node.clientHeight);
      const addButton = card.getByRole('button', { name: 'Додати до обміну' });
      if (!mobile) await page.mouse.move(0, 0);
      await expect(addButton).toHaveCSS('background-color', 'rgb(251, 221, 19)');
      if (!mobile) {
        const restingShadow = await card.evaluate((node) => getComputedStyle(node).boxShadow);
        await addButton.hover();
        await expect(addButton).toHaveCSS('background-color', 'rgb(0, 0, 0)');
        await expect(addButton).toHaveCSS('color', 'rgb(251, 221, 19)');
        await expect(card).not.toHaveCSS('box-shadow', restingShadow);
      }
      const black = card.getByRole('button', { name: 'Чорний', exact: true });
      const blue = card.getByRole('button', { name: 'Синій', exact: true });
      const smaller = card.getByRole('button', { name: '128 ГБ', exact: true });
      const larger = card.getByRole('button', { name: '256 ГБ', exact: true });
      await expect(blue).toHaveAttribute('aria-pressed', 'true');
      await expect(blue.locator('.tic-variant__swatch')).toHaveCSS('background-color', 'rgb(49, 90, 158)');
      await expect(black).toHaveAttribute('data-unavailable', 'true');
      await expect(black).toHaveCSS('opacity', '0.5');
      await black.click();
      await expect(card.getByText('Немає в наявності', { exact: true })).toBeVisible();
      await expect(card.getByText(`Арт. ${unavailableOffer.sku}`)).toBeVisible();
      await expect(card.getByText('Ціну уточнюйте', { exact: true })).toBeVisible();
      await expect(addButton).toBeDisabled();
      await expect(smaller).toHaveAttribute('data-unavailable', 'false');
      await smaller.click();
      await expect(card.getByText('В наявності', { exact: true })).toBeVisible();
      await expect(card.getByText(`Арт. ${offer.sku}`)).toBeVisible();
      await expect(card.getByRole('button', { name: 'Модифікація' })).toHaveCount(0);
      await expect(larger).toHaveAttribute('data-unavailable', 'true');
      await expect(blue).toHaveAttribute('data-unavailable', 'true');
      await blue.click();
      await expect(card.getByText('Немає в наявності', { exact: true })).toBeVisible();
      await expect(card.getByText(`Арт. ${alternateOffer.sku}`)).toBeVisible();
      await expect(card.locator('.tic-product-card__price')).toHaveText(/21\s999 ₴/);
      await expect(card.getByText('Дані іншої модифікації · 256 ГБ')).toBeVisible();
      expect(await productImage.evaluate((node) => node.clientHeight)).toBe(imageHeight);
      await expect(addButton).toBeDisabled();
      await black.click();
      await expect(card.getByText(/Доплата 4\s999/)).toBeVisible();
      await expect(frame.getByRole('heading', { name: 'Оберіть смартфон' })).toBeVisible();
      await addButton.click();
      await expectExchangeLayout('Додайте аксесуари');
      const accessoryCard = frame.getByRole('article', { name: accessory.title });
      await expect(accessoryCard.getByText(`Арт. ${accessory.sku}`)).toBeVisible();
      await expect(accessoryCard.getByRole('button', { name: 'Додати аксесуар' })).toBeEnabled();
      await expect(cards).toHaveCount(pageSize);
      await work.getByRole('button', { name: 'Завантажити ще' }).click();
      await expect(cards).toHaveCount(Math.min(pageSize, accessories.length - pageSize));
      await work.getByRole('button', { name: 'Попередні товари' }).click();
      await expect(cards).toHaveCount(pageSize);
      await expect(amount).toHaveText(/4\s999 ₴/);
      await expect(amount).toHaveCSS('color', 'rgb(251, 221, 19)');
      const amountBlock = sidebar.locator('.tic-summary__amount');
      await expect(amountBlock).toHaveCSS('background-color', 'rgb(0, 0, 0)');
      const accessoryRow = await cards.evaluateAll((items) => {
        const first = items[0].getBoundingClientRect();
        const row = items.map((item) => item.getBoundingClientRect()).filter((item) => item.top === first.top);
        return { size: row.length, left: first.left, right: row[row.length - 1].right };
      });
      expect(accessoryRow.size).toBe(mobile ? 2 : 4);
      expect(Math.abs(accessoryRow.left - workRect.left)).toBeLessThanOrEqual(1);
      expect(Math.abs(accessoryRow.right - workRect.right)).toBeLessThanOrEqual(1);
      const introText = frame.getByText('Товари з каталогу магазину. Цей крок можна пропустити.');
      const [introBounds, cardBounds] = await Promise.all([introText.boundingBox(), accessoryCard.boundingBox()]);
      const gap = cardBounds!.y - (introBounds!.y + introBounds!.height);
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(36);
      const selectedPhone = sidebar.getByText(offer.title, { exact: true });
      const toggle = sidebar.getByRole('button', { name: 'Деталі' });
      if (mobile) {
        await expect(selectedPhone).toBeHidden();
        await expect(amount).toBeVisible();
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      }
      await expect(selectedPhone).toBeVisible();
      const [detailsBounds, amountBounds] = await Promise.all([
        sidebar.getByText('Вартість товарів').boundingBox(), amountBlock.boundingBox()
      ]);
      expect(detailsBounds!.y + detailsBounds!.height).toBeLessThan(amountBounds!.y);
      if (mobile) {
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(amount).toBeVisible();
      }
      await steps.getByRole('button', { name: 'Ваші iPhone' }).click();
      await expectExchangeLayout('Оцініть свій iPhone');
      await steps.getByRole('button', { name: 'Оцінка стану' }).click();
      await expectExchangeLayout('Ваші iPhone оцінено');
      await steps.getByRole('button', { name: 'Покупка' }).click();
      await expectExchangeLayout('Додайте аксесуари');

      for (let index = 0; index < 9; index += 1) {
        await cards.nth(index).getByRole('button', { name: 'Додати аксесуар' }).click();
      }
      await element.evaluate((iframe) => window.scrollBy(0, iframe.getBoundingClientRect().top + 520));
      const stickyTop = mobile ? 7 : 16;
      await expect.poll(async () => Math.abs((await sidebar.boundingBox())!.y - stickyTop)).toBeLessThan(3);
      if (mobile) await toggle.click();
      const selectedItems = sidebar.getByRole('list', { name: 'Обрані товари' });
      await expect(selectedItems.getByRole('listitem')).toHaveCount(10);
      await expect.poll(() => selectedItems.evaluate((list) => {
        list.scrollTop = list.scrollHeight;
        return list.scrollTop;
      })).toBeGreaterThan(0);
      const summaryBox = await sidebar.boundingBox();
      expect(summaryBox!.height).toBeLessThanOrEqual(mobile ? deviceSettings.viewport.height * 0.6 + 1 : 704);
      const addAnother = sidebar.getByRole('button', { name: 'Здати ще один телефон' });
      const reviewInSidebar = sidebar.getByRole('button', { name: 'Далі', exact: true });
      expect((await addAnother.boundingBox())!.width).toBeCloseTo((await reviewInSidebar.boundingBox())!.width, 0);
      await expect(work.getByRole('button', { name: 'Далі', exact: true })).toBeVisible();
      await reviewInSidebar.click();
      await expectExchangeLayout('Перевірте ваш обмін');
      if (mobile) await toggle.click();
      for (const { title } of accessories.slice(0, 9)) {
        await work.getByRole('button', { name: `Зменшити кількість ${title}`, exact: true }).click();
      }
      await expect(work.getByText(offer.title, { exact: true })).toHaveCSS('font-weight', '400');
      await expect(work.getByText(/22\s999 ₴/)).toHaveCSS('font-weight', '400');
      await expect(work.getByRole('button', { name: 'Додати смартфон' })).toHaveCSS('font-weight', '400');
      await work.getByRole('button', { name: 'Далі', exact: true }).click();
      await expectExchangeLayout('Оформіть заявку');
      async function submitApplication(number: string) {
        await frame.getByRole('button', { name: 'Місто' }).click();
        await frame.getByRole('option', { name: 'Київ' }).click();
        await frame.getByRole('radio', { name: /вул. Прикладна/ }).check();
        await frame.getByLabel('Ім’я').fill('Олена');
        await frame.getByLabel('Номер телефону').fill('0501112233');
        await frame.getByRole('button', { name: 'Надіслати заявку' }).click();
        await expect(frame.getByText(number)).toBeVisible();
      }
      await submitApplication('10428');
      await expectExchangeLayout('Заявку прийнято');

      await page.reload();
      await modelField.click();
      await modelSearch.fill('14 Pro');
      await modelOption.click();
      await expectPhonePreview();
      await work.getByRole('button', { name: 'Далі', exact: true }).click();
      await frame.getByRole('radio', { name: 'Ідеальний стан' }).check();
      await frame.getByRole('radio', { name: 'Є фізична SIM (з eSIM або без)' }).check();
      await work.getByRole('button', { name: 'Далі', exact: true }).click();
      await exchangeFirst.check();
      await work.getByRole('button', { name: 'Далі', exact: true }).click();
      await expectExchangeLayout('Оберіть смартфон');
      await addTradeInPhone.click();
      await modelField.click();
      await modelSearch.fill('iPhone 13');
      await frame.getByRole('option', { name: 'iPhone 13', exact: true }).click();
      await frame.getByRole('button', { name: 'Пам’ять' }).click();
      await frame.getByRole('option', { name: '128 ГБ' }).click();
      await work.getByRole('button', { name: 'Далі', exact: true }).click();
      await frame.getByRole('radio', { name: 'З дефектами' }).check();
      await frame.getByRole('radio', { name: 'Лише eSIM' }).check();
      await work.getByRole('button', { name: 'Далі', exact: true }).click();

      const sellSecond = work.getByRole('group', { name: /Дія для iPhone 13 ·/ }).getByRole('radio', { name: /Продати як б\/в/ });
      await expect(exchangeFirst).toBeChecked();
      await expect(sellSecond).not.toBeChecked();
      await expect(work.getByRole('button', { name: 'Далі', exact: true })).toBeDisabled();
      await sellSecond.check();
      await expect(exchangeFirst).toBeChecked();
      await work.getByRole('button', { name: 'Далі', exact: true }).click();
      await expect(work.getByText(/Доступно для зарахування 18\s000 ₴/)).toBeVisible();
      await black.click();
      await smaller.click();
      await addButton.click();
      await work.getByRole('button', { name: 'Далі', exact: true }).click();
      await expect(work.getByRole('heading', { name: 'Перевірте обмін і викуп' })).toBeVisible();
      await expect(work.getByRole('region', { name: 'В обмін', exact: true }).getByText(/iPhone 14 Pro/)).toBeVisible();
      await expect(work.getByRole('region', { name: 'На викуп', exact: true }).getByText(/iPhone 13/)).toBeVisible();
      const mixedSummary = frame.getByRole('complementary', { name: 'Ваш обмін і викуп' });
      await expect(mixedSummary.locator('.tic-summary__amount strong')).toHaveText([/4\s999 ₴/, /15\s500 ₴/]);
      await mixedSummary.getByRole('button', { name: 'Далі', exact: true }).click();
      await submitApplication('10429');
      await expect(work.getByText('Попередня сума викупу')).toBeVisible();
    });
  });
}
