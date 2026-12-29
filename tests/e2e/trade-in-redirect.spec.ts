import { expect } from '@playwright/test';
import { adminTest } from './support/admin-session';

adminTest('legacy Trade-in links redirect without publishing the draft or affecting the editor', async ({ page, baseURL }) => {
  const destination = new URL('/tools?source=trade-in', baseURL).href;
  const oldPage = await page.request.get('/trade-in.html');
  async function openSettings() {
    await page.goto('/trade-in/editor');
    await page.getByRole('button', { name: 'Публікація', exact: true }).click();
  }
  const url = page.getByLabel('Адреса нової сторінки');
  const enable = page.getByRole('button', { name: 'Увімкнути редірект' });
  const disable = page.getByRole('button', { name: 'Вимкнути редірект' });
  await openSettings();
  await expect(enable).toBeDisabled();
  await url.fill(destination);
  await enable.click();
  await expect(disable).toBeVisible();
  try {
    await openSettings();
    await expect(url).toHaveValue(destination);
    await expect(page.getByRole('heading', { name: 'Чернетка', exact: true })).toBeVisible();
    await page.goto('/trade-in.html?old=1');
    await expect(page).toHaveURL(destination);
    // A cached copy of the old shell must also follow the new URL via public settings.
    await page.route('**/trade-in.html?cached=1', route => route.fulfill({ response: oldPage }), { times: 1 });
    await page.goto('/trade-in.html?cached=1', { waitUntil: 'commit' });
    await expect(page).toHaveURL(destination);
    await openSettings();
    await url.fill(destination + '&version=2');
    await page.getByRole('button', { name: 'Зберегти редірект' }).click();
    await expect(page.getByRole('link', { name: destination + '&version=2' })).toBeVisible();
    await disable.click();
    await expect(enable).toBeDisabled();
    await expect(url).toHaveValue('');
    expect((await page.request.get('/trade-in.html', { maxRedirects: 0 })).status()).toBe(200);
  } finally {
    await page.request.put('/api/trade-in/redirect', { data: { redirectUrl: '' } });
  }
});
