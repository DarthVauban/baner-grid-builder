import { devices, expect, test } from '@playwright/test';

const originalLabel = "Повідомити, коли з'явиться";
const availability = '<link id="stock" itemprop="availability" href="https://schema.org/OutOfStock">';
const storefronts = [
  {
    name: 'desktop',
    device: devices['Desktop Chrome'],
    markup: (title: string) => `<section class="product" itemscope itemtype="https://schema.org/Product">
      <h1 class="product-title" itemprop="name">${title}</h1><meta itemprop="sku" content="P0000035198">
      <div class="product__section--order"><div class="product-order__block--buy">
      <a class="btn j-widget-favorites-add" data-skin="waiting_list" href="#">${originalLabel}</a>
      </div></div><div itemprop="offers">${availability}</div></section>`
  },
  {
    name: 'mobile',
    device: devices['Pixel 7'],
    markup: (title: string) => `<div class="product wrapper" itemscope itemtype="https://schema.org/Product">
      <h1 class="heading heading--xl" itemprop="name">${title}</h1><meta itemprop="sku" content="P0000035198">
      <div class="product-card product-card--main" itemprop="offers">${availability}<div class="product-card__buy-button">
      <div class="product-card__notify"><button class="btn btn--block j-widget-favorites-add" data-skin="presence_notification-mobile">${originalLabel}</button></div>
      </div></div></div>`
  }
];

for (const surface of storefronts) {
  test.describe(`availability survey on ${surface.name}`, () => {
    const { userAgent, viewport, isMobile, hasTouch, deviceScaleFactor } = surface.device;
    test.use({ userAgent, viewport, isMobile, hasTouch, deviceScaleFactor });

    test('opens guest survey from the Horoshop stock button and shows answers in the manager chat', async ({ page, browser, baseURL }) => {
      const manager = await browser.newContext({ baseURL });
      const shopOrigin = 'https://shop.availability-test.example';
      const panelOrigin = 'https://panel.availability-test.example';
      const shopUrl = `${shopOrigin}/oppo-a3-${surface.name}/`;
      const title = `Oppo A3 ${surface.name}`;
      const questions = [
        { id: crypto.randomUUID(), prompt: 'Що цікавить?', mode: 'single', options: [
          { id: crypto.randomUUID(), label: 'Дата надходження' }
        ] },
        { id: crypto.randomUUID(), prompt: 'Які альтернативи розглядаєте?', mode: 'multiple', options: [
          { id: crypto.randomUUID(), label: 'Інший колір' }, { id: crypto.randomUUID(), label: 'Інша пам’ять' }
        ] }
      ];
      const login = await manager.request.post('/api/auth/login', { data: { email: 'e2e-admin@test.local', password: 'E2E-admin-password-2026' } });
      expect(login.ok()).toBe(true);
      const current = (await (await manager.request.get('/api/support-chat/settings')).json()).data;
      try {
        const settings = await manager.request.put('/api/support-chat/settings', { data: { ...current,
          availabilitySurveyQuestions: questions, allowedOrigins: [shopOrigin], workingHoursEnabled: false, enabled: true } });
        expect(settings.ok()).toBe(true);
        await page.route(shopUrl, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
          <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
          ${surface.markup(title)}
          <script src="${panelOrigin}/api/public/support-chat/embed.js" data-site="${current.publicId}"></script>` }));
        await page.route(`${panelOrigin}/**`, async (route) => {
          const browserRequest = route.request();
          const url = new URL(browserRequest.url());
          if (url.pathname.endsWith('/stream')) return route.fulfill({ status: 204 });
          const response = await route.fetch({
            url: new URL(`${url.pathname}${url.search}`, baseURL).href,
            maxRetries: browserRequest.method() === 'GET' ? 2 : 0,
            headers: { ...await browserRequest.allHeaders(), Host: new URL(panelOrigin).host, 'X-Forwarded-Proto': 'https' }
          });
          await route.fulfill({ response });
        });
        await page.goto(shopUrl);

        const openSurvey = page.getByRole('button', { name: 'Запитати про наявність' });
        await expect(openSurvey).toBeVisible();
        await expect(page.getByText(originalLabel)).toBeHidden();
        await page.locator('#stock').evaluate((node) => node.setAttribute('href', 'https://schema.org/InStock'));
        await expect(openSurvey).toHaveCount(0);
        await expect(page.getByText(originalLabel)).toBeVisible();
        await page.locator('#stock').evaluate((node) => node.setAttribute('href', 'https://schema.org/OutOfStock'));

        const embed = page.locator('iframe[title="Онлайн-підтримка"]');
        const chat = page.frameLocator('iframe[title="Онлайн-підтримка"]');
        await chat.getByRole('button', { name: 'Відкрити онлайн-підтримку' }).click();
        await expect(chat.getByPlaceholder('Напишіть повідомлення…')).toBeVisible();
        await expect(chat.getByRole('heading', { name: 'Запит про наявність' })).toHaveCount(0);
        await chat.getByRole('button', { name: 'Згорнути чат' }).click();
        await expect(embed).toHaveCSS('width', '76px');
        await openSurvey.click();
        await expect(chat.getByRole('heading', { name: 'Запит про наявність' })).toBeVisible();
        if (isMobile) {
          await expect(embed).toHaveCSS('width', `${viewport.width}px`);
          await expect(embed).toHaveCSS('height', `${viewport.height}px`);
          await expect(embed).toHaveCSS('transition-duration', '0s');
        }
        const custom = chat.getByRole('textbox', { name: 'Свій варіант' });
        await expect(custom).toHaveCount(2);
        async function chooseAnswer(role: 'radio' | 'checkbox', name: string) {
          await chat.getByText(name, { exact: true }).click();
          await expect(chat.getByRole(role, { name })).toBeChecked();
        }
        await chooseAnswer('radio', 'Дата надходження');
        await custom.nth(0).fill('Чи можна забронювати?');
        await expect(chat.getByRole('radio', { name: 'Дата надходження' })).not.toBeChecked();
        await chooseAnswer('checkbox', 'Інший колір');
        await chooseAnswer('checkbox', 'Інша пам’ять');
        await custom.nth(1).fill('До 6000 грн');
        await chat.getByRole('button', { name: 'Надіслати менеджеру' }).click();
        await expect(chat.locator('.support-availability-card').getByText('Чи можна забронювати?', { exact: false })).toBeVisible();

        const dashboard = await manager.newPage();
        await dashboard.goto('/tools/online-support');
        await dashboard.locator('.online-support-conversation').first().click();
        const card = dashboard.locator('.support-availability-card');
        await expect(card.getByRole('link', { name: title })).toHaveAttribute('href', shopUrl);
        await expect(card).toContainText('Артикул P0000035198');
        await expect(card).toContainText('Що цікавить?');
        await expect(card).toContainText('Чи можна забронювати?');
        await expect(card).toContainText('Інший колір');
        await expect(card).toContainText('Інша пам’ять');
        await expect(card).toContainText('До 6000 грн');

        if (isMobile) await dashboard.setViewportSize(viewport);
        await dashboard.getByRole('button', { name: 'Опитування про наявність' }).click();
        const firstQuestion = dashboard.getByRole('group', { name: 'Запитання 1' }).getByLabel('Текст запитання');
        await expect(firstQuestion).toHaveValue('Що цікавить?');
        await firstQuestion.fill('Уточніть, що саме вас цікавить');
        await dashboard.getByRole('button', { name: 'Зберегти опитування' }).click();
        await expect(dashboard.getByText('Опитування збережено.')).toBeVisible();

        const disabled = await manager.request.put('/api/support-chat/settings', { data: {
          ...current, allowedOrigins: [shopOrigin], enabled: true, availabilitySurveyQuestions: []
        } });
        expect(disabled.ok()).toBe(true);
        await page.reload();
        await openSurvey.click();
        await expect(chat.getByPlaceholder('Напишіть повідомлення…')).toHaveValue(`Підкажіть, будь ласка, коли ${title} буде в наявності?`);
        await expect(chat.getByRole('heading', { name: 'Запит про наявність' })).toHaveCount(0);
      } finally {
        await manager.request.put('/api/support-chat/settings', { data: { ...current,
          availabilitySurveyQuestions: current.availabilitySurvey.questions } });
        await manager.close();
      }
    });
  });
}
