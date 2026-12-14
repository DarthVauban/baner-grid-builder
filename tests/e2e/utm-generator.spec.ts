import { readFile } from 'node:fs/promises';
import { devices, expect } from '@playwright/test';
import QRCode from 'qrcode';
import { adminTest } from './support/admin-session';

const heading = 'Генератор UTM-міток';
const route = '/tools/utm-generator';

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

  // Compare rendered pixels since the browser and Node encode identical PNG pixels differently.
  const expectedQr = await QRCode.toDataURL(expectedLink, { width: 1024, margin: 4 });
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
  }, [downloadedQr, expectedQr]);
  expect(samePixels).toBe(true);
});

adminTest.describe('on mobile', () => {
  const { viewport, userAgent, isMobile, hasTouch } = devices['Pixel 7'];
  adminTest.use({ viewport, userAgent, isMobile, hasTouch });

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
});
