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
    await seller.route('**/api/public/seller-photos/items/**', route => {
      requests++;
      return requests === 2 ? route.abort() : route.continue();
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
    await button('До списку товарів').click();
    await upload.click();
    await expect(seller.getByRole('alert')).toContainText('Залишилося завантажити: 1');
    await upload.click();
    await expect(seller.getByRole('status')).toContainText('Завантажено фото: 1');
    expect(requests).toBe(3);
    await seller.reload();
    await expect(upload).toBeDisabled();
    await expect(seller.locator('.sf-thumb img')).toHaveJSProperty('naturalWidth', 320);
    await page.getByRole('button', { name: 'Оновити', exact: true }).click();
    await expect(page.getByRole('link', { name: 'WebP' })).toHaveCount(2);
    await page.getByRole('button', { name: 'Вимкнути посилання' }).click();
    await page.getByRole('button', { name: 'Вимкнути', exact: true }).click();
    await expect(page.getByText('Створити нове посилання')).toBeVisible();
    await seller.reload();
    await expect(seller.getByRole('alert')).toContainText('посилання вже не діє');
  } finally {
    await phone.close();
  }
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
