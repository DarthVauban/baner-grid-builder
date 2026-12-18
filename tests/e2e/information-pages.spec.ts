import { resolve } from 'node:path';
import { test, expect, devices } from '@playwright/test';
import { loaderScript } from '../../src/modules/applications/public.routes.js';
import { horoshopWidgetEmbedPath, horoshopWidgetLoaderScript } from '../../src/modules/horoshop-widgets/widget.service.js';
import { informationPagesEmbedPath, informationPagesEmbedScript } from '../../src/modules/information-pages/information-page.embed.js';
import { informationPageFrameScript } from '../../src/modules/information-pages/information-page.frame.js';
import { informationPageHtml } from '../../src/modules/information-pages/information-page.html.js';

const storefront = 'https://information-store.test';
const workspace = 'https://information-workspace.test';
const base = `${workspace}/api/public/information-pages`;
const forms = `${workspace}/api/public/application-forms`;
const publicId = '6327e239-a7c3-4d96-bb02-f46f85531198';
const articlePublicId = '7ee51195-39fb-4a29-9398-cebda7591878';
const formPublicId = '4667d6ca-9dbc-44ec-ade7-4396bb5a6307';
const cors = { 'access-control-allow-origin': storefront, 'access-control-allow-headers': 'Content-Type' };

for (const mobile of [false, true]) {
  test.describe(mobile ? 'Мобільний Хорошоп' : 'Десктопний Хорошоп', () => {
    const device = devices[mobile ? 'Pixel 7' : 'Desktop Chrome'];
    test.use({ viewport: device.viewport, userAgent: device.userAgent, isMobile: mobile, hasTouch: mobile });

    test('uses the repair landing layout and keeps the standard article layout and form', async ({ page }) => {
      await page.route(`${storefront}/**`, (route) => {
        expect(/Android|Mobile/u.test(route.request().headers()['user-agent'])).toBe(mobile);
        // The desktop page has its own text container. The equivalent mobile page has no description yet.
        const body = mobile
          ? '<main class="main"><section class="blog wrapper"><div class="blog__inner"><h1>Сервіс магазину</h1></div></section></main>'
          : '<div class="layout"><aside class="layout-aside"><nav class="sideMenu">Меню магазину</nav></aside><div class="layout-main"><div class="layout-main-inner"><section class="page"><nav class="breadcrumbs">Головна</nav><h1>Сервіс магазину</h1><div class="page-content"><div class="article-text text"><p>Опис магазину</p></div></div></section></div></div></div>';
        const header = mobile ? '<header id="header" class="header">' : '<header class="header">';
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
          <style>body{margin:0}.blog__inner{margin:0 16px}.layout{display:flex}.layout-aside{flex:0 0 220px}.layout-main{min-width:0;flex:1}.layout-main-inner{padding:0 20px}
          #header{position:fixed;top:0;width:100%;height:48px;z-index:1;background:white}main.main{padding-top:48px}</style>
          <script async src="${workspace}${horoshopWidgetEmbedPath}"></script>${header}<nav>Навігація вітрини</nav></header>${body}` });
      });
      await page.route(workspace + horoshopWidgetEmbedPath, (route) => route.fulfill({
        contentType: 'application/javascript', body: horoshopWidgetLoaderScript({
          storeDomain: new URL(storefront).hostname,
          widgets: [{ id: 'information-pages', path: informationPagesEmbedPath }]
        }, workspace)
      }));
      await page.route(workspace + informationPagesEmbedPath, (route) => route.fulfill({ contentType: 'application/javascript', body: informationPagesEmbedScript() }));
      await page.route(`${base}/placement?**`, (route) => {
        const pathname = new URL(route.request().url()).searchParams.get('pathname');
        const pages = {
          '/remont/': { publicId, name: 'Ремонт смартфонів', template: 'repair', formPublicId: null, storeOrigins: [storefront] },
          '/delivery/': { publicId: articlePublicId, name: 'Доставка', template: 'article', formPublicId, storeOrigins: [storefront] }
        };
        return route.fulfill({ headers: cors, json: { data: pathname === '/remont/' || pathname === '/delivery/' ? pages[pathname] : null } });
      });
      await page.route(`${base}/${publicId}/frame?**`, (route) => route.fulfill({
        contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': `frame-ancestors ${storefront}` },
        body: informationPageHtml({ content: { template: 'repair', name: 'Ремонт смартфонів' }, publicId, parentOrigin: storefront })
      }));
      await page.route(`${base}/${articlePublicId}/frame?**`, (route) => route.fulfill({
        contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': `frame-ancestors ${storefront}` },
        body: informationPageHtml({ content: { template: 'article', name: 'Доставка', bodyHtml: '<p>Умови доставки</p>' }, publicId: articlePublicId, parentOrigin: storefront, acceptsApplications: true })
      }));
      await page.route(`${base}/frame.js`, (route) => route.fulfill({ contentType: 'application/javascript', body: informationPageFrameScript() }));
      await page.route(`${workspace}/repair-preview`, (route) => route.fulfill({
        contentType: 'text/html; charset=utf-8', body: informationPageHtml({ content: { template: 'repair', name: 'Ремонт смартфонів' }, publicId, preview: true })
      }));
      await page.route(`${workspace}/preview-shell`, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
        <style>body{margin:0}iframe{display:block;width:100%;border:0}</style><iframe src="/repair-preview" onload="const root=this.contentDocument.querySelector('main');new ResizeObserver(()=>{this.style.height=Math.ceil(root.getBoundingClientRect().height)+'px'}).observe(root)"></iframe>` }));
      await page.route(`${base}/assets/*`, (route) => route.fulfill({
        path: resolve('src/modules/information-pages/assets', new URL(route.request().url()).pathname.split('/').at(-1)!)
      }));
      await page.route(`${forms}/loader.js`, (route) => route.fulfill({ contentType: 'application/javascript', body: loaderScript() }));
      await page.route(`${forms}/${formPublicId}`, (route) => route.fulfill({ headers: cors, json: { data: {
        title: 'Питання щодо доставки', buttonText: 'Надіслати', fields: [{ type: 'text', key: 'question', label: 'Запитання' }]
      } } }));
      await page.route(`${forms}/${formPublicId}/applications`, (route) => {
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        expect(route.request().postDataJSON()).toMatchObject({ values: { question: 'Коли доставите?' }, context: { sourceUrl: `${storefront}/delivery/` } });
        return route.fulfill({ status: 201, headers: cors, json: { data: { number: '12345' } } });
      });

      const unmatched = page.waitForResponse((response) => response.url().startsWith(`${base}/placement?`));
      await page.goto(`${storefront}/other/`);
      await unmatched;
      await expect(page.locator('iframe')).toHaveCount(0);
      const sidebar = page.locator('aside.layout-aside');
      const desktopContent = page.locator('.layout-main-inner');
      if (!mobile) {
        await expect(sidebar).toBeVisible();
        await expect(desktopContent).toHaveCSS('padding-left', '20px');
      }
      await page.goto(`${storefront}/remont/?utm_source=test`);
      const host = page.locator(mobile ? '.blog__inner > .text' : '.page-content > .article-text');
      const iframe = host.locator('iframe[data-mt-information-page]');
      const frame = host.frameLocator('iframe');
      await expect(iframe).toBeVisible();
      await expect(page.getByText('Навігація вітрини')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Сервіс магазину' })).toBeVisible();
      await expect(frame.getByRole('heading', { level: 1 })).toContainText('Ремонт смартфонів');
      await expect(frame.getByRole('heading', { name: 'Чому обирають наш сервіс' })).toHaveCount(1);
      await expect(frame.locator('main')).not.toContainText(/Mobile\s+Trend/i);
      await expect(frame.locator('.glass-copy')).toContainText('Переклейка коштує дешевше, ніж заміна всього дисплейного модуля.');
      const phoneNumber = '+380 63 959 21 26';
      const heroPhone = frame.locator('.hero').getByRole('link', { name: mobile ? 'Зв’язатися з нами' : phoneNumber, exact: true });
      await expect(heroPhone).toHaveAttribute('href', 'tel:+380639592126');
      await expect(frame.locator('header, .breadcrumbs')).toHaveCount(0);
      expect((await iframe.boundingBox())?.width).toEqual((await host.boundingBox())?.width);
      await expect.poll(() => frame.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);

      const servicesLink = frame.getByRole('link', { name: 'Переглянути послуги' });
      const servicesHeading = frame.getByRole('heading', { name: 'Послуги з ремонту смартфонів' });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await servicesLink.scrollIntoViewIfNeeded();
      const beforeScroll = await page.evaluate(() => window.scrollY);
      await servicesLink.click();
      const expectedTop = mobile ? 64 : 16;
      await expect.poll(async () => Math.abs(((await servicesHeading.boundingBox())?.y ?? -1000) - expectedTop)).toBeLessThanOrEqual(2);
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(beforeScroll);
      await expect(servicesHeading).toBeFocused();
      await expect(frame.locator('.service-picker')).toBeInViewport({ ratio: 0.2 });

      if (!mobile) {
        await expect(sidebar).toHaveCSS('display', 'none');
        await expect(desktopContent).toHaveCSS('padding-left', '0px');
        await expect(desktopContent).toHaveCSS('padding-right', '20px');
        await expect(host.getByText('Опис магазину')).toBeVisible();
        await frame.locator('.service-choice').filter({ hasText: 'Діагностика' }).click();
      } else {
        await expect(page.locator('[data-mt-information-page-repair]')).toHaveCount(0);
        await frame.locator('.service-select select').selectOption('diagnostics');
      }
      const contact = frame.getByRole('region', { name: 'Зв’яжіться з нами' });
      const contactPhone = contact.getByRole('link', { name: mobile ? 'Зателефонувати' : phoneNumber, exact: true });
      await expect(contactPhone).toBeVisible();
      await expect(contactPhone).toHaveAttribute('href', 'tel:+380639592126');
      await expect(contactPhone).toHaveCSS('min-height', '66px');
      await expect(contactPhone).toHaveCSS('font-size', '17px');
      await expect(contact).toHaveCSS('flex-direction', mobile ? 'column' : 'row');
      expect(await contact.evaluate((element) => element.nextElementSibling?.getAttribute('aria-labelledby'))).toBe('advantages');
      await expect(frame.locator('.phone-number:visible')).toHaveCount(mobile ? 0 : 3);
      await expect(frame.locator('.phone-action:visible')).toHaveCount(mobile ? 3 : 0);

      await page.emulateMedia({ reducedMotion: 'no-preference' });
      const faq = frame.locator('.faq');
      const question = faq.locator('details').nth(1);
      const summary = question.locator('summary');
      await summary.scrollIntoViewIfNeeded();
      await expect(question).toHaveCSS('border-radius', '15px');
      await expect(question).toHaveCSS('overflow', 'clip');
      await expect(summary).toHaveCSS('border-radius', '15px');
      if (!mobile) {
        await summary.hover();
        await expect(summary).toHaveCSS('background-color', 'rgb(255, 243, 189)');
        await expect(summary).toHaveCSS('border-radius', '15px');
      }
      const animated = await faq.evaluate(async (element) => {
        const entries = [...element.querySelectorAll('details')].slice(0, 2);
        const heights = () => entries.map((entry) => entry.getBoundingClientRect().height);
        const start = heights();
        entries[1].querySelector('summary')!.click();
        const samples: number[][] = [];
        const deadline = performance.now() + 600;
        await new Promise<void>((resolve) => {
          function sample(now: number) {
            samples.push(heights());
            if (now < deadline) requestAnimationFrame(sample);
            else resolve();
          }
          requestAnimationFrame(sample);
        });
        const end = heights();
        return start.map((height, index) => samples.some((sample) =>
          sample[index] > Math.min(height, end[index]) + 1 && sample[index] < Math.max(height, end[index]) - 1));
      });
      expect(animated).toEqual([true, true]);
      await expect(faq.locator('details[open]')).toHaveCount(1);
      await expect(summary).toHaveCSS('border-radius', '15px');

      await page.emulateMedia({ reducedMotion: 'reduce' });
      expect(await question.evaluate((element) => getComputedStyle(element, '::details-content').transitionDuration)).toBe('0s');
      await summary.click();
      await expect(faq.locator('details[open]')).toHaveCount(0);
      await expect.poll(async () => {
        const content = await frame.locator('main').boundingBox();
        const bounds = await iframe.boundingBox();
        return Math.abs((content?.height ?? 0) - (bounds?.height ?? -100));
      }).toBeLessThanOrEqual(1);
      const servicePhone = frame.locator('.service-detail:not([hidden])').getByRole('link', { name: mobile ? 'Запитати про ремонт' : phoneNumber, exact: true });
      await expect(servicePhone).toHaveAttribute('href', 'tel:+380639592126');
      await expect(frame.locator('.service-detail a[href="tel:+380639592126"]')).toHaveCount(12);
      await expect(frame.locator('a[href="tel:+380639592126"]')).toHaveCount(14);
      await expect(frame.locator('[data-application-trigger]')).toHaveCount(0);

      await page.goto(`${storefront}/delivery/`);
      await frame.getByRole('button', { name: 'Залишити заявку' }).click();
      if (!mobile) {
        await expect(sidebar).toBeVisible();
        await expect(desktopContent).toHaveCSS('padding-left', '20px');
      }
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('textbox', { name: 'Запитання' }).fill('Коли доставите?');
      await dialog.getByRole('button', { name: 'Надіслати' }).click();
      await expect(dialog.getByText('12345', { exact: true })).toBeVisible();

      await page.goto(`${workspace}/preview-shell`);
      await page.emulateMedia({ reducedMotion: mobile ? 'reduce' : 'no-preference' });
      const previewFrame = page.frameLocator('iframe');
      const previewHeading = previewFrame.getByRole('heading', { name: 'Послуги з ремонту смартфонів' });
      await expect.poll(async () => (await page.locator('iframe').boundingBox())?.height ?? 0).toBeGreaterThan(1000);
      await previewFrame.getByRole('link', { name: 'Переглянути послуги' }).click();
      await expect.poll(async () => Math.abs(((await previewHeading.boundingBox())?.y ?? -1000) - 16)).toBeLessThanOrEqual(2);
      await expect(previewHeading).toBeFocused();
    });
  });
}
