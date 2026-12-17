import { readFile } from 'node:fs/promises';
import { devices, expect, type Page } from '@playwright/test';
import QRCode from 'qrcode';
import { adminTest } from './support/admin-session';

const heading = 'Генератор UTM-міток';
const route = '/tools/utm-generator';

async function expectQrToEncode(page: Page, actualImage: string, link: string) {
  const expectedQr = await QRCode.toDataURL(link, { width: 1024, margin: 4 });
  // Compare rendered pixels since the browser and Node encode identical PNG pixels differently.
  const samePixels = await page.evaluate(async (images) => {
    const normalized = await Promise.all(images.map(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext('2d')?.drawImage(image, 0, 0);
      return canvas.toDataURL();
    }));
    return normalized[0] === normalized[1];
  }, [actualImage, expectedQr]);
  expect(samePixels).toBe(true);
}

adminTest('opens from workspace tools and copies and downloads the tagged address', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/tools');
  const catalog = page.getByRole('region', { name: 'Доступні інструменти' });
  await catalog.getByText('Інструменти робочого простору', { exact: true }).click();
  await catalog.getByRole('link', { name: heading }).click();
  await expect(page).toHaveURL(new RegExp(`${route}$`));
  await expect(page.getByRole('heading', { name: heading })).toBeVisible();

  await page.getByRole('textbox', { name: 'Посилання', exact: true })
    .fill('https://example.com/products?color=blue&color=black&utm_source=old&utm_source=duplicate&utm_term=phone#details');
  await page.getByLabel('Джерело (utm_source)').fill(' instagram ');
  await page.getByLabel('Канал (utm_medium)').fill('social');
  await page.getByLabel('Кампанія (utm_campaign)').fill('Знижки & акції');
  await page.getByRole('button', { name: 'Згенерувати' }).click();

  const campaign = encodeURIComponent('Знижки & акції').replaceAll('%20', '+');
  const expectedLink = `https://example.com/products?color=blue&color=black&utm_source=instagram&utm_term=phone&utm_medium=social&utm_campaign=${campaign}#details`;
  await expect(page.getByLabel('Готова адреса з UTM-мітками')).toHaveText(expectedLink);
  await page.getByRole('button', { name: 'Скопіювати' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(expectedLink);

  const preview = page.getByRole('img', { name: 'QR-код посилання з UTM-мітками' });
  await expect(preview).toBeVisible();
  const downloadLink = page.getByRole('link', { name: 'Завантажити PNG' });
  const downloadPromise = page.waitForEvent('download');
  await downloadLink.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('utm-qr-code.png');
  const png = await readFile(await download.path());
  const downloadedQr = `data:image/png;base64,${png.toString('base64')}`;
  await expect(preview).toHaveAttribute('src', downloadedQr);
  await expectQrToEncode(page, downloadedQr, expectedLink);
});

async function verifyStorefrontQr(page: Page, title: string) {
  await page.goto(route);
  const workspace = new URL(page.url());
  const storefront = new URL('/poster?lang=uk#offer', workspace);
  storefront.hostname = '127.0.0.1';
  await page.getByRole('textbox', { name: 'Посилання', exact: true }).fill(storefront.href);
  storefront.searchParams.set('utm_source', 'print');
  await page.getByLabel('Джерело (utm_source)').fill('print');
  await page.getByRole('button', { name: 'Згенерувати' }).click();
  await page.getByRole('button', { name: 'Зберегти QR-код' }).click();
  const dialog = page.getByRole('dialog', { name: 'Зберегти QR-код' });
  await dialog.getByRole('textbox', { name: 'Назва QR-коду' }).fill(title);
  await dialog.getByRole('checkbox', { name: 'Відстежувати переходи' }).check();
  await dialog.getByRole('button', { name: 'Зберегти', exact: true }).click();

  const detail = page.getByRole('region', { name: title });
  await expect(detail.getByLabel('Кінцева адреса QR-коду')).toHaveText(storefront.href);
  const trackedAddress = detail.getByLabel('Посилання для QR-коду');
  await expect(trackedAddress).toHaveText(/&mt_qr=[a-f\d-]+#offer$/u);
  const trackingLink = (await trackedAddress.textContent()) ?? '';
  const qrLink = new URL(trackingLink);
  const id = qrLink.searchParams.get('mt_qr');
  expect(id).toMatch(/^[a-f\d-]{36}$/u);
  qrLink.searchParams.delete('mt_qr');
  expect(qrLink.href).toBe(storefront.href);
  const pngLink = detail.getByRole('link', { name: 'Завантажити PNG' });
  await expect(pngLink).toHaveAttribute('download', /^utm-qr-[a-f\d]+\.png$/u);
  await expectQrToEncode(page, await pngLink.getAttribute('href') ?? '', trackingLink);

  const stats = page.getByRole('region', { name: 'Статистика переходів' });
  await expect(stats.getByLabel('Усього переходів')).toHaveText('Усього переходів 0');
  await expect(stats.getByRole('table')).toHaveCount(0);
  // The test storefront uses a separate origin and talks to a local workspace server.
  await page.context().grantPermissions(['local-network-access'], { origin: storefront.origin });
  const shop = await page.context().newPage();
  try {
    await shop.bringToFront();
    await shop.addInitScript(() => {
      if (!new URL(location.href).searchParams.has('qr-preview-fixture')) return;
      let visibility = 'hidden';
      Object.defineProperty(document, 'visibilityState', { get: () => visibility });
      document.addEventListener('qr-preview-open', () => {
        visibility = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
      });
    });
    const script = `${workspace.origin}/api/public/utm-qr/embed.js`;
    await shop.route(`${storefront.origin}/poster?*`, (route) => route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><h1>Картка товару</h1><script src="${script}"></script><script src="${script}"></script>`
    }));
    const visitPath = `/api/public/utm-qr/visits/${id}`;
    const preview = new URL(trackingLink);
    preview.searchParams.set('qr-preview-fixture', '1');
    const visits: string[] = [];
    shop.on('request', (request) => {
      if (new URL(request.url()).pathname === visitPath) visits.push(request.url());
    });
    await shop.goto(preview.href);
    expect(visits).toHaveLength(0);

    const [response] = await Promise.all([
      shop.waitForResponse((response) => new URL(response.url()).pathname === visitPath, { timeout: 10_000 }),
      shop.evaluate(() => document.dispatchEvent(new Event('qr-preview-open')))
    ]);
    expect(response.status()).toBe(204);
    const [duplicate] = await Promise.all([
      shop.waitForResponse((response) => new URL(response.url()).pathname === visitPath, { timeout: 10_000 }),
      shop.goto(trackingLink)
    ]);
    expect(duplicate.status()).toBe(204);
    expect(new URL(response.url()).searchParams.get('visitor')).toMatch(/^[a-f\d-]{36}$/u);
    expect(duplicate.url()).toBe(response.url());
    expect((await response.request().allHeaders()).cookie).toBeUndefined();
    await expect(shop).toHaveURL(trackingLink);
    await shop.reload();
  } finally {
    await shop.close();
  }

  await stats.getByRole('button', { name: 'Оновити' }).click();
  await expect(stats.getByLabel('Усього переходів')).toHaveText('Усього переходів 1');
  await page.reload();
  await expect(detail.getByRole('heading', { name: title })).toBeVisible();
  await expect(stats.getByLabel('Усього переходів')).toHaveText('Усього переходів 1');
  await page.getByRole('textbox', { name: 'Пошук QR-кодів' }).fill(title);
  const item = page.getByRole('button', { name: new RegExp(title, 'u') });
  await expect(item).toBeVisible();

  await detail.getByRole('button', { name: 'Видалити QR-код' }).click();
  const confirmation = page.getByRole('dialog', { name: 'Видалити QR-код?' });
  await confirmation.getByRole('button', { name: 'Скасувати' }).click();
  await expect(item).toBeVisible();
  await detail.getByRole('button', { name: 'Видалити QR-код' }).click();
  await confirmation.getByRole('button', { name: 'Видалити QR-код' }).click();
  await expect(item).toHaveCount(0);
  await expect(page).toHaveURL(/\?tab=library$/u);
  await expect(detail).toHaveCount(0);
}

adminTest('saves a direct storefront QR, counts a guest visit and deletes it from the library', async ({ page }) => {
  await verifyStorefrontQr(page, 'Тестовий QR для плаката');
});

adminTest.describe('on mobile', () => {
  const { viewport, userAgent, isMobile, hasTouch } = devices['Pixel 7'];
  adminTest.use({ viewport, userAgent, isMobile, hasTouch });

  adminTest('tracks a guest storefront visit and deletes the saved QR from mobile', async ({ page }) => {
    await verifyStorefrontQr(page, 'Тестовий QR для мобільної вітрини');
  });

  adminTest('validates inputs, stacks the result panels and clears the result', async ({ page }) => {
    await page.goto(route);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    const address = page.getByRole('textbox', { name: 'Посилання', exact: true });
    const generate = page.getByRole('button', { name: 'Згенерувати' });
    await address.fill('ftp://example.com');
    await generate.click();
    await expect(page.getByRole('alert')).toContainText('Введіть повне посилання');
    await address.fill('https://example.com');
    await generate.click();
    await expect(page.getByRole('alert')).toHaveText('Додайте принаймні одну UTM-мітку.');

    await page.getByLabel('Вміст (utm_content)').fill('story');
    await generate.click();
    const output = page.getByLabel('Готова адреса з UTM-мітками');
    await expect(output).toHaveText('https://example.com/?utm_content=story');
    await expect(page.getByRole('link', { name: 'Завантажити PNG' })).toBeVisible();
    expect((await output.boundingBox())?.y).toBeGreaterThan((await generate.boundingBox())?.y ?? 0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);

    await page.getByRole('button', { name: 'Очистити' }).click();
    await expect(address).toHaveValue('');
    await expect(page.getByLabel('Вміст (utm_content)')).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Скопіювати' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Завантажити PNG' })).toBeDisabled();
  });

  adminTest('saves a direct PNG in the responsive library', async ({ page }) => {
    await page.goto(route);
    await page.getByRole('textbox', { name: 'Посилання', exact: true }).fill('https://example.com');
    await page.getByLabel('Вміст (utm_content)').fill('leaflet');
    await page.getByRole('button', { name: 'Згенерувати' }).click();
    await page.getByRole('button', { name: 'Зберегти QR-код' }).click();
    const dialog = page.getByRole('dialog', { name: 'Зберегти QR-код' });
    await dialog.getByRole('textbox', { name: 'Назва QR-коду' }).fill('Тестовий прямий QR');
    await expect(dialog.getByRole('checkbox', { name: 'Відстежувати переходи' })).not.toBeChecked();
    await dialog.getByRole('button', { name: 'Зберегти', exact: true }).click();
    const detail = page.getByRole('region', { name: 'Тестовий прямий QR' });
    await expect(detail.getByLabel('Кінцева адреса QR-коду')).toHaveText('https://example.com/?utm_content=leaflet');
    await expect(detail.getByRole('link', { name: 'Завантажити PNG' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Статистика переходів' })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  });
});
