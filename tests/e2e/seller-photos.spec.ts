import { randomUUID } from 'node:crypto';
import { devices, expect } from '@playwright/test';
import sharp from 'sharp';
import { adminTest } from './support/admin-session';

adminTest('seller can capture, switch layouts, recover drafts and send each frame once', async ({ page, browser }) => {
  adminTest.setTimeout(65_000);
  await page.goto('/tools');
  await page.getByText('Інструменти робочого простору', { exact: true }).click();
  await page.getByRole('link', { name: 'Фото від продавців' }).click();
  await page.getByLabel('Торгова точка').fill('Львів · ТРЦ Forum');
  await page.getByLabel('Назва товару 1').fill('AirPods Max');
  await page.getByLabel('Артикул 1').fill('MX432');
  await page.getByRole('button', { name: 'Додати товар' }).click();
  await page.getByLabel('Артикул 2').fill('AC-2048');
  await page.getByRole('button', { name: 'Додати товар' }).click();
  await page.getByLabel('Назва товару 3').fill('Чохол MagSafe');
  await page.getByRole('button', { name: 'Зберегти й отримати посилання' }).click();
  const link = await page.getByLabel('Посилання для продавця').inputValue();

  const phone = await browser.newContext({ ...devices['iPhone 13'], storageState: { cookies: [], origins: [] } });
  try {
    const seller = await phone.newPage();
    await seller.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 240;
        const stream = canvas.captureStream(12);
        const context = canvas.getContext('2d')!;
        const draw = () => {
          context.fillStyle = '#6d5dfc';
          context.fillRect(0, 0, 320, 240);
          if (stream.active) requestAnimationFrame(draw);
        };
        draw();
        return stream;
      };
    });
    let requests = 0;
    let release!: () => void;
    const holdSecond = new Promise<void>(resolve => { release = resolve; });
    await seller.route('**/api/public/seller-photos/items/**', async route => {
      requests++;
      if (requests !== 2) return route.continue();
      await holdSecond;
      return route.abort();
    });
    await seller.goto(link);
    const button = (name: string) => seller.getByRole('button', { name, exact: true });
    const upload = seller.getByRole('button', { name: /Завантажити фото/ });
    await expect(seller.getByText('Львів · ТРЦ Forum')).toBeVisible();
    await expect(button('Список')).toHaveAttribute('aria-pressed', 'true');
    await button('Сітка').click();
    await expect(seller.locator('.sf-grid article')).toHaveCount(3);
    expect(await seller.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    await button('Оглянути AirPods Max').click();
    await button('Наступний товар').click();
    await expect(seller.getByText('AC-2048')).toBeVisible();
    await button('Попередній товар').click();
    await button('Зробити фото').click();
    for (let i = 1; i <= 3; i++) {
      await button('Зняти кадр').click();
      await expect(seller.getByText(i + ' фото', { exact: true })).toBeVisible();
    }
    await button('Готово').click();
    seller.once('dialog', dialog => dialog.accept());
    await button('Видалити кадр').click();
    await button('До списку товарів').click();
    await expect(upload).toContainText('2');
    expect(requests).toBe(0);
    await seller.reload();
    await expect(button('Сітка')).toHaveAttribute('aria-pressed', 'true');
    await expect(upload).toContainText('2');
    await button('Список').click();
    await button('Галерея AirPods Max').click();
    await button('Наступне фото').click();
    await expect(seller.getByText('2 із 2')).toBeVisible();
    await button('Закрити повноекранний перегляд').click();
    const slides = seller.locator('.sf-preview .swiper-wrapper');
    await slides.evaluate(node => node.addEventListener('transitionrun', () => {
      node.setAttribute('data-slide-animated', 'true');
    }));
    await button('Кадр 1').click();
    await expect(slides).toHaveAttribute('data-slide-animated', 'true');
    await expect(button('Кадр 1')).toHaveAttribute('aria-pressed', 'true');
    await expect(slides).toHaveCSS('transition-duration', '0s');
    const bounds = (await slides.boundingBox())!;
    const touch = await phone.newCDPSession(seller);
    const y = bounds.y + bounds.height / 2;
    for (const position of [0.9, 0.7, 0.5, 0.3, 0.1]) {
      await touch.send('Input.dispatchTouchEvent', {
        type: position === 0.9 ? 'touchStart' : 'touchMove', touchPoints: [{ x: bounds.x + bounds.width * position, y }]
      });
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(button('Кадр 2')).toHaveAttribute('aria-pressed', 'true');
    await button('До списку товарів').click();
    await upload.click();
    const sending = seller.locator('.sf-upload[aria-busy=true]');
    try {
      await expect(sending).toContainText(/2 із 2.*%/);
      await expect.poll(() => sending.locator('.sf-upload-fill').evaluate(fill => fill.getBoundingClientRect().width)).toBeGreaterThan(20);
      await expect(sending).toBeDisabled();
    } finally {
      release();
    }
    await expect(seller.getByRole('alert')).toContainText('Залишилося завантажити: 1');
    await upload.click();
    await expect(seller.getByRole('status')).toContainText('Завантажено фото: 1');
    expect(requests).toBe(3);
    await seller.reload();
    await expect(upload).toBeDisabled();
    await expect(seller.locator('.sf-thumb img')).toHaveJSProperty('naturalWidth', 320);
    await page.getByRole('button', { name: 'Оновити', exact: true }).click();
    await expect(page.getByRole('link', { name: 'WebP' })).toHaveCount(2);
    await page.getByRole('button', { name: 'AirPods Max · фото 2' }).click();
    const viewer = page.getByRole('dialog', { name: 'Перегляд фото' });
    await expect(viewer).toContainText('2 / 2');
    await page.keyboard.press('ArrowLeft');
    await expect(viewer).toContainText('1 / 2');
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'PNG' }).first().click();
    expect((await download).suggestedFilename()).toBe('AirPods Max-1.png');
    await page.getByRole('button', { name: 'Вимкнути посилання' }).click();
    await page.getByRole('button', { name: 'Вимкнути', exact: true }).click();
    await expect(page.getByText('Створити нове посилання')).toBeVisible();
    await seller.reload();
    await expect(seller.getByRole('alert')).toContainText('посилання вже не діє');
  } finally {
    await phone.close();
  }
});

adminTest('large seller photos fit above the lightbox controls after navigation and resize', async ({ page }) => {
  const store = 'Перевірка розмірів фото';
  const result = await page.request.post('/api/seller-photos', { data: { store, items: [{ name: 'Чохол' }] } });
  expect(result.status()).toBe(201);
  const { data } = await result.json();
  for (const [width, height] of [[1200, 1600], [1600, 1200]]) {
    const upload = await page.request.post(`/api/public/seller-photos/items/${data.items[0].id}/photos/${randomUUID()}`, {
      headers: { 'X-Selection-Token': data.sharePath.split('#')[1], 'Content-Type': 'image/jpeg' },
      data: await sharp({ create: { width, height, channels: 3, background: '#6d5dfc' } }).jpeg().toBuffer()
    });
    expect(upload.status()).toBe(201);
  }
  await page.setViewportSize({ width: 1920, height: 912 });
  await page.goto('/tools/seller-photos');
  await page.getByRole('button', { name: new RegExp(store) }).click();
  await page.getByRole('button', { name: 'Чохол · фото 1' }).click();
  const viewer = page.getByRole('dialog', { name: 'Перегляд фото' });
  async function expectFit(index: number, width: number, height: number) {
    const photo = viewer.getByRole('img', { name: 'Чохол · фото ' + index });
    await expect(photo).toHaveJSProperty('naturalWidth', width);
    const box = (await photo.boundingBox())!;
    const counter = (await viewer.getByText(index + ' / 2').boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(counter.y);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(Math.abs(box.width - box.height * width / height)).toBeLessThan(2);
  }
  await expectFit(1, 1200, 1600);
  await viewer.getByRole('button', { name: 'Наступне фото' }).click();
  await expectFit(2, 1600, 1200);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectFit(2, 1600, 1200);
  await page.keyboard.press('ArrowLeft');
  await expectFit(1, 1200, 1600);
});

adminTest('bulk paste appends names and articles, deleting invalidates new and legacy links', async ({ page, browser }) => {
  await page.goto('/tools/seller-photos');
  await page.getByLabel('Торгова точка').fill('Тест таблиці');
  await page.getByLabel('Назва товару 1').fill('Перша позиція');
  const paste = page.getByRole('button', { name: 'Вставити таблицю' });
  const table = page.getByRole('table', { name: 'Масова вставка' });
  const cell = (name: string) => table.getByRole('textbox', { name, exact: true });
  async function pasteAt(name: string, text: string) {
    await cell(name).focus();
    await cell(name).evaluate((input, value) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', value);
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, text);
  }
  await paste.click();
  await expect(table.getByRole('columnheader')).toHaveText(['Артикул', 'Назва товару']);
  await expect(cell('Артикул 1')).toBeFocused();
  await pasteAt('Назва товару 2', 'Кабель USB-C\n\nСкло');
  await expect(cell('Назва товару 3')).toHaveValue('');
  await expect(cell('Назва товару 4')).toHaveValue('Скло');
  await pasteAt('Артикул 2', '0001\r\n\r\n0045\r\n');
  await expect(cell('Артикул 4')).toHaveValue('0045');
  await expect(cell('Назва товару 2')).toHaveValue('Кабель USB-C');
  await cell('Артикул 4').fill('');
  await cell('Артикул 4').press('Enter');
  await expect(cell('Артикул 5')).toBeFocused();
  await page.getByRole('button', { name: 'Додати до вибірки · 2' }).click();
  await expect(page.getByLabel('Назва товару 1')).toHaveValue('Перша позиція');
  await expect(page.getByLabel('Артикул 2')).toHaveValue('0001');
  await expect(page.getByLabel('Назва товару 3')).toHaveValue('Скло');
  await expect(page.getByLabel('Артикул 3')).toHaveValue('');
  await paste.click();
  await pasteAt('Артикул 6', '0042\tЧохол\nAX-32\tНавушники');
  await expect(cell('Назва товару 7')).toHaveValue('Навушники');
  await pasteAt('Назва товару 6', '998\tЗаміна');
  await expect(page.getByRole('alert')).toContainText('почніть вставку');
  await expect(cell('Назва товару 6')).toHaveValue('Чохол');
  await cell('Назва товару 6').fill('Чохол MagSafe');
  await page.getByRole('button', { name: 'Додати до вибірки · 2' }).click();
  await expect(page.getByLabel('Артикул 4')).toHaveValue('0042');
  await expect(page.getByLabel('Назва товару 4')).toHaveValue('Чохол MagSafe');
  await expect(page.getByLabel('Артикул 5')).toHaveValue('AX-32');
  await paste.click();
  await cell('Артикул 1').fill('Зайвий');
  await page.getByRole('button', { name: 'Скасувати' }).click();
  await expect(page.getByLabel('Артикул 6')).toHaveCount(0);
  await page.getByRole('button', { name: 'Зберегти й отримати посилання' }).click();
  const link = await page.getByLabel('Посилання для продавця').inputValue();
  const seller = await browser.newPage({ storageState: { cookies: [], origins: [] } });
  try {
    const remove = page.getByRole('button', { name: 'Видалити вибірку' });
    await remove.click();
    await page.getByRole('button', { name: 'Скасувати' }).click();
    expect((await seller.goto(link))?.status()).toBe(200);
    await expect(seller.locator('.sf-items article')).toHaveCount(5);
    await remove.click();
    await page.getByRole('button', { name: 'Видалити', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Нова вибірка' })).toBeVisible();
    await expect(page.getByText('Тест таблиці')).toHaveCount(0);
    expect((await seller.reload())?.status()).toBe(404);
    await expect(seller.getByRole('alert')).toContainText('404');
    await seller.goto(link.replace(/\?id=[^#]+/, ''));
    await expect(seller.getByRole('alert')).toContainText('404');
    expect((await seller.reload())?.status()).toBe(404);
  } finally {
    await seller.close();
  }
});

adminTest('search filters selection names without closing the open selection or losing a draft', async ({ page }) => {
  for (const store of ['Кам’янець Подільський · Центр', 'Луцьк · ПортCity', '']) {
    const result = await page.request.post('/api/seller-photos', { data: { store, items: [{ name: 'Кабель' }] } });
    expect(result.status()).toBe(201);
  }
  await page.goto('/tools/seller-photos');
  const search = page.getByRole('searchbox', { name: 'Пошук вибірок за назвою' });
  const clear = page.getByRole('button', { name: 'Очистити пошук' });
  const first = page.getByRole('button', { name: /Кам’янець Подільський/ });
  const second = page.getByRole('button', { name: /Луцьк · ПортCity/ });
  await expect(second).toBeVisible();
  await search.fill("  М'ЯНЕЦЬ   поді  ");
  await expect(first).toBeVisible();
  await expect(second).toHaveCount(0);
  await first.click();
  const title = page.getByRole('heading', { name: /Кам’янець Подільський/ });
  await expect(title).toBeVisible();
  await search.fill('Невідома точка');
  await expect(page.getByText('Вибірок із такою назвою не знайдено.')).toBeVisible();
  await expect(title).toBeVisible();
  await clear.click();
  await expect(search).toBeFocused();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(second).toBeVisible();
  await page.getByRole('button', { name: 'Нова', exact: true }).click();
  await page.getByLabel('Торгова точка').fill('Чернівці · Головна');
  await page.getByLabel('Артикул 1').fill('0007');
  await search.fill('без назви');
  await expect(page.getByRole('button', { name: /Без назви точки/ }).first()).toBeVisible();
  await expect(second).toHaveCount(0);
  await page.getByRole('button', { name: 'Зберегти й отримати посилання' }).click();
  await expect(search).toHaveValue('');
  await expect(page.getByRole('button', { name: /Чернівці · Головна/ })).toHaveAttribute('aria-pressed', 'true');
  const link = await page.getByLabel('Посилання для продавця').inputValue();
  expect((await page.request.get(link)).status()).toBe(200);
});

adminTest('selection filters combine with search and update when the first photo arrives', async ({ page }) => {
  const store = 'Бровари · Центр';
  const result = await page.request.post('/api/seller-photos', {
    data: { store, items: [{ name: 'Кабель' }, { name: 'Чохол' }] }
  });
  expect(result.status()).toBe(201);
  const { data } = await result.json();
  const empty = await page.request.post('/api/seller-photos', {
    data: { store: 'Бровари · Парк', items: [{ sku: '0412' }] }
  });
  expect(empty.status()).toBe(201);
  await page.goto('/tools/seller-photos');
  const search = page.getByRole('searchbox', { name: 'Пошук вибірок за назвою' });
  const filters = page.getByRole('group', { name: 'Вибірки за наявністю фото' });
  const all = filters.getByRole('button', { name: /^Усі/ });
  const photos = filters.getByRole('button', { name: /^З фото/ });
  const blanks = filters.getByRole('button', { name: /^Порожні/ });
  const center = page.getByRole('button', { name: /Бровари · Центр/ });
  const park = page.getByRole('button', { name: /Бровари · Парк/ });
  await search.fill('бровари');
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await expect(filters.locator('span')).toHaveText(['2', '0', '2']);
  await photos.click();
  await expect(page.getByText('Вибірок із фото немає.')).toBeVisible();
  await blanks.click();
  await center.click();
  await expect(page.getByRole('heading', { name: store })).toBeVisible();
  const upload = await page.request.post(`/api/public/seller-photos/items/${data.items[0].id}/photos/${randomUUID()}`, {
    headers: { 'X-Selection-Token': data.sharePath.split('#')[1], 'Content-Type': 'image/jpeg' },
    data: await sharp({ create: { width: 64, height: 64, channels: 3, background: '#6d5dfc' } }).jpeg().toBuffer()
  });
  expect(upload.status()).toBe(201);
  await page.getByRole('button', { name: 'Оновити', exact: true }).click();
  await expect(filters.locator('span')).toHaveText(['2', '1', '1']);
  await expect(center).toHaveCount(0);
  await expect(park).toBeVisible();
  await expect(page.getByRole('heading', { name: store })).toBeVisible();
  await photos.click();
  await expect(center).toHaveAttribute('aria-pressed', 'true');
  await expect(center).toContainText('Товарів із фото 1 із 2');
  await expect(park).toHaveCount(0);
  await search.fill('Бровари · Парк');
  await expect(filters.locator('span')).toHaveText(['1', '0', '1']);
  await expect(photos).toHaveAttribute('aria-pressed', 'true');
  await all.click();
  await expect(park).toBeVisible();
  await expect(center).toHaveCount(0);
});

adminTest('seller can use phone capture when the browser camera is blocked', async ({ page, browser }) => {
  const result = await page.request.post('/api/seller-photos', { data: {
    items: [{ sku: 'SKU-01' }, { name: 'Кабель USB-C' }]
  } });
  expect(result.status()).toBe(201);
  const selection = (await result.json()).data;
  const phone = await browser.newContext({ ...devices['Pixel 5'], viewport: { width: 320, height: 640 },
    storageState: { cookies: [], origins: [] } });
  try {
    const seller = await phone.newPage();
    await seller.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('No permission', 'NotAllowedError'); };
    });
    await seller.goto(new URL(selection.sharePath, result.url()).href);
    await seller.getByRole('button', { name: 'Зробити фото' }).last().click();
    await expect(seller.getByText('Камера телефона')).toBeVisible();
    await seller.locator('input[capture="environment"]').setInputFiles({
      name: 'camera.jpg', mimeType: 'image/jpeg',
      buffer: await sharp({ create: { width: 36, height: 48, channels: 3, background: '#6d5dfc' } }).jpeg().toBuffer()
    });
    await expect(seller.getByText('1 фото', { exact: true })).toBeVisible();
    await seller.getByRole('button', { name: 'Готово' }).click();
    await seller.getByRole('button', { name: 'Сітка' }).click();
    expect(await seller.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await seller.getByRole('button', { name: 'Завантажити фото' }).click();
    await expect(seller.getByRole('status')).toContainText('Завантажено фото: 1');
    const detail = await page.request.get('/api/seller-photos/' + selection.id);
    const { data } = await detail.json();
    expect(data.items.map((item: { photos: unknown[] }) => item.photos.length)).toEqual([0, 1]);
  } finally {
    await phone.close();
  }
});
