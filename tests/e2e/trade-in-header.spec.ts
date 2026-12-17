import { devices, expect, test, type Locator } from '@playwright/test';
import { horoshopWidgetEmbedPath, horoshopWidgetLoaderScript } from '../../src/modules/horoshop-widgets/widget.service.js';
import {
  tradeInStorefrontConfigPath, tradeInStorefrontEmbedPath, tradeInStorefrontEmbedScript
} from '../../src/modules/trade-in-calculator/storefront.embed.js';

const store = 'https://trade-in-store.test';
const workspace = 'https://trade-in-workspace.test';
const sharedScript = workspace + horoshopWidgetEmbedPath;
const target = '/trade-in/?from=header';

async function expectCenteredContent(control: Locator) {
  const offsets = await control.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const arrows = element.querySelector('.mt-trade-in-header-arrows')!.getBoundingClientRect();
    const label = element.querySelector('.mt-trade-in-header-button__label, .mt-trade-in-header-nav__label')!.getBoundingClientRect();
    const centerY = box.top + box.height / 2;
    const contentRight = label.width ? label.right : arrows.right;
    return {
      horizontal: Math.abs((arrows.left + contentRight) / 2 - (box.left + box.width / 2)),
      arrows: Math.abs(arrows.top + arrows.height / 2 - centerY),
      label: label.width ? Math.abs(label.top + label.height / 2 - centerY) : 0
    };
  });
  expect(offsets.horizontal).toBeLessThanOrEqual(1);
  expect(offsets.arrows).toBeLessThanOrEqual(1);
  expect(offsets.label).toBeLessThanOrEqual(1);
}

function desktopHeader(legacy: boolean, current: boolean) {
  return `<header class="header">
    <div class="header__top"><nav class="site-menu j-site-menu">
      <span class="site-menu__item"><a class="site-menu__link" href="/about/">Про нас</a></span>
      <span class="site-menu__item"><a class="site-menu__link" href="/delivery/">Оплата і доставка</a></span>
      ${legacy ? `<span class="site-menu__item"><a class="site-menu__link${current ? ' __active' : ''}" href="/previous-trade-in/">Trade-In</a></span>` : ''}
    </nav></div>
    <div class="header__layout header__layout--middle"><div class="header__column">
      <div class="header__section header__section--search"><form><input type="search" aria-label="Пошук товарів"></form></div>
    </div></div>
  </header>`;
}

function mobileHeader(legacy: boolean, current: boolean) {
  return `<header id="header" class="header">
    <div class="header__left"><button type="button" onclick="document.getElementById('menu').hidden = false">Меню</button></div>
    <div class="header__right">
      <div class="search"><button type="button">Пошук</button></div><div class="search-results"></div>
      <button type="button">Кошик</button>
    </div>
  </header>
  <div id="menu" class="menu" hidden><div id="start" class="menu__block mm-panel"><div class="mm-body"><div class="mm-viewport">
    <div class="menu__section j-catalog-nav"><ul class="main-nav main-nav--catalog-with-icon"><li>Каталог</li></ul></div>
    <div class="menu__section"><ul class="main-nav" data-panel-content>
      <li class="main-nav__item"><a class="main-nav__link" href="/about/">Про нас</a></li>
      <li class="main-nav__item"><a class="main-nav__link" href="/delivery/">Оплата і доставка</a></li>
      ${legacy ? `<li class="main-nav__item${current ? ' __active' : ''}"><a class="main-nav__link" href="/previous-trade-in/">Trade-In</a></li>` : ''}
    </ul></div>
  </div></div></div></div>`;
}

for (const mobile of [false, true]) {
  test.describe(mobile ? 'Мобільна шапка Хорошопа' : 'Десктопна шапка Хорошопа', () => {
    const device = devices[mobile ? 'Pixel 7' : 'Desktop Chrome'];
    test.use({ viewport: device.viewport, userAgent: device.userAgent, isMobile: mobile, hasTouch: mobile });

    test('installs both links and puts the Trade-in badge first in the menu', async ({ page }) => {
      await page.route(sharedScript, (route) => route.fulfill({
        contentType: 'application/javascript', body: horoshopWidgetLoaderScript({
          storeDomain: new URL(store).hostname,
          widgets: [{ id: 'trade-in-calculator', path: tradeInStorefrontEmbedPath }]
        }, workspace)
      }));
      await page.route(workspace + tradeInStorefrontEmbedPath, (route) => route.fulfill({
        contentType: 'application/javascript; charset=utf-8', body: tradeInStorefrontEmbedScript()
      }));
      await page.route(workspace + tradeInStorefrontConfigPath, (route) => route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: { data: { storeOrigins: [store], headerLinkUrl: target, publicIds: [] } }
      }));
      await page.route(`${store}/**`, async (route) => {
        expect(/Android|Mobile/u.test(route.request().headers()['user-agent'])).toBe(mobile);
        const path = new URL(route.request().url()).pathname;
        const renderHeader = mobile ? mobileHeader : desktopHeader;
        await route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="uk"><head>
          <meta name="viewport" content="width=device-width,initial-scale=1">
          <style>
            .header__column, .header__right { display: flex; align-items: center; gap: 8px; }
            .header__top .site-menu__link.__active, #menu .main-nav__item.__active { opacity: .6; }
          </style>
          <script async src="${sharedScript}"></script><script async src="${sharedScript}"></script>
        </head><body>${renderHeader(path !== '/', path === '/trade-in/')}
          <main><h1>${path === '/trade-in/' ? 'Калькулятор Trade-in' : 'Магазин'}</h1></main>
        </body></html>` });
      });

      const searchPosition = mobile
        ? '#header .mt-trade-in-header-button:has(+ .search + .search-results)'
        : '.header__section--search + .mt-trade-in-header-section > .mt-trade-in-header-button';
      const menu = page.locator(mobile ? '#menu #start .menu__section:not(.j-catalog-nav) > .main-nav' : '.header__top .site-menu');
      for (const path of ['/', '/product/']) {
        await page.goto(store + path);
        const searchLink = page.locator(searchPosition);
        await expect(searchLink).toHaveCount(1);
        await expect(searchLink).toHaveAccessibleName('Trade-in');
        await expect(searchLink).toHaveAttribute('href', store + target);
        await expectCenteredContent(searchLink);
        if (mobile) {
          await expect(searchLink.locator('.mt-trade-in-header-button__icon')).toHaveCSS('background-color', 'rgb(251, 221, 19)');
          await page.getByRole('button', { name: 'Меню' }).click();
        } else {
          await expect(searchLink).toHaveCSS('background-color', 'rgb(251, 221, 19)');
          await searchLink.hover();
          await expect(searchLink).toHaveCSS('color', 'rgb(251, 221, 19)');
        }
        const menuLink = menu.getByRole('link', { name: 'Trade-in', exact: true });
        await expect(menuLink).toHaveCount(1);
        await expect(menuLink).toHaveAttribute('href', store + target);
        const menuLinks = menu.getByRole('link');
        await expect(menuLinks).toHaveCount(3);
        await expect(menuLinks.nth(0)).toHaveAccessibleName('Trade-in');
        await expect(menuLinks.nth(1)).toHaveAccessibleName('Про нас');
        await expect(menuLinks.nth(2)).toHaveAccessibleName('Оплата і доставка');
        const badge = menuLink.locator('.mt-trade-in-header-nav__badge');
        await expect(badge).toHaveCSS('background-color', 'rgb(251, 221, 19)');
        await expect(badge).toHaveCSS('color', 'rgb(0, 0, 0)');
        await expect(badge.locator('[aria-hidden="true"] .mt-trade-in-header-arrows')).toBeVisible();
        await expectCenteredContent(badge);
        if (!mobile) {
          await menuLink.hover();
          await expect(badge).toHaveCSS('color', 'rgb(251, 221, 19)');
        }
        await expect(page.locator('style#mt-trade-in-header-style')).toHaveCount(1);
        await (path === '/' ? searchLink : menuLink).click();
        await expect(page).toHaveURL(store + target);
        await expect(page.getByRole('heading', { name: 'Калькулятор Trade-in' })).toBeVisible();
        const currentItem = menu.locator(':scope > :first-child');
        const currentLink = currentItem.locator('a.mt-trade-in-header-nav');
        await expect(mobile ? currentItem : currentLink).toHaveClass(/__active/);
        await expect(currentItem).toHaveCSS('opacity', '1');
        await expect(currentLink).toHaveCSS('opacity', '1');
      }
    });
  });
}
