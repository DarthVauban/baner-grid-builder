import { devices, expect, test } from '@playwright/test';

for (const name of ['Desktop Chrome', 'iPhone 13']) {
  const device = devices[name];
  test.describe('Horoshop parameters ' + name, () => {
    test.use({ userAgent: device.userAgent, viewport: device.viewport, isMobile: device.isMobile,
      hasTouch: device.hasTouch, deviceScaleFactor: device.deviceScaleFactor });
    test.afterEach(async ({ request }) => { await request.post('/__e2e/horoshop-feeds/clear'); });

    test('previews an exact variant and changes only the confirmed values', async ({ page, request }) => {
      await request.post('/__e2e/horoshop-feeds/reset', { data: {} });
      await page.goto('/login');
      await page.getByLabel('Email').fill('e2e-admin@test.local');
      await page.locator('input[name="password"]').fill('E2E-admin-password-2026');
      await page.getByRole('button', { name: 'Увійти' }).click();
      await expect(page.getByRole('heading', { name: 'Вітаємо, E2E' })).toBeVisible();
      const created = await page.request.post('/api/search/horoshop/selections', {
        headers: { Origin: new URL(page.url()).origin }, data: { name: 'Варіанти', entries: ['FEED-001'] }
      });
      expect(created.status()).toBe(201);
      const { data } = await created.json();
      await page.goto('/tools');
      const category = page.locator('details.tool-category').filter({ hasText: 'Керування Хорошопом через API' });
      await category.locator('summary').click();
      await expect(category.getByRole('link', { name: /Модифіковані параметри товарів/ }))
        .toHaveAttribute('href', '/tools/horoshop-modification-parameters');
      await page.goto('/tools/horoshop-modification-parameters?globalSelection=' + data.id);
      await page.getByRole('button', { name: 'Списки значень' }).click();
      await page.getByRole('button', { name: 'Новий список' }).click();
      await page.getByLabel('Назва довідника').fill('Кольори магазину');
      await page.getByLabel('Значення', { exact: true }).fill('Чорний\nБілий\n3\tСиній\t#0000ff');
      await page.getByRole('button', { name: 'Зберегти', exact: true }).click();
      await expect(page.locator('.mp-dictionary')).toContainText('Захищено');
      await page.getByRole('button', { name: 'Довідник параметрів' }).click();
      await page.locator('.mp-mapping').filter({ hasText: 'color' }).getByRole('button', { name: 'Зіставити' }).click();
      await page.getByLabel('Шаблон товарів').fill('Аксесуари');
      await page.getByLabel('Довідник значень').click();
      await page.getByRole('option', { name: /Кольори магазину/ }).click();
      await page.getByRole('button', { name: 'Зберегти', exact: true }).click();
      await expect(page.locator('.mp-mapping').filter({ hasText: 'color' })).toContainText('Аксесуари');
      await page.getByRole('button', { name: 'Редактор', exact: true }).click();
      await page.getByRole('button', { name: 'Застосувати вибірку' }).click();
      const color = page.getByLabel('Колір · FEED-001-BLACK', { exact: true });
      const size = page.getByLabel('Розмір · FEED-001-BLACK', { exact: true });
      await expect(color).toHaveText('Чорний');
      await expect(size).toHaveValue('');
      await expect(page.getByLabel('Колір · FEED-001-WHITE', { exact: true })).toHaveText('Білий');
      await color.click();
      await page.getByRole('option', { name: 'Синій' }).click();
      await size.fill('XL');
      await page.getByRole('button', { name: 'Перевірити зміни' }).click();
      const preview = page.getByRole('region', { name: 'Перевірка змін' });
      await expect(preview).toContainText('Чорний');
      await expect(preview).toContainText('Синій');
      await expect(preview).toContainText('XL');
      await preview.getByRole('button', { name: 'Передати в Хорошоп' }).click();
      const state = async () => (await (await request.get('/__e2e/horoshop-feeds/state')).json()).imports;
      expect(await state()).toEqual([]);
      await page.getByRole('dialog').getByRole('button', { name: 'Передати в Хорошоп' }).click();
      await expect(preview.getByRole('heading', { name: 'Підтверджено' })).toBeVisible();
      expect(await state()).toEqual([[{ article: 'FEED-001-BLACK', color: 'Синій', characteristics: { size: 'XL' } }]]);
      await expect(size).toHaveValue('XL');
      await page.getByRole('button', { name: 'Мої передачі' }).click();
      await expect(page.locator('.mp-page summary')).toContainText('Підтверджено');
      await page.getByRole('button', { name: 'Автозаповнення', exact: true }).click();
      await page.getByRole('button', { name: 'Створити чергу' }).click();
      await expect(page.getByText(/Опрацьовано 0 із/)).toBeVisible();
      await page.getByRole('button', { name: 'Призупинити', exact: true }).click();
      await page.getByRole('button', { name: 'Відновити чергу' }).click();
      await expect(page.getByRole('button', { name: 'Призупинити', exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.getByRole('button', { name: 'Стандарти характеристик' }).click();
      await page.locator('.mp-mapping').filter({ hasText: 'color' }).getByRole('button', { name: 'Перевірити формат' }).click();
      await page.getByLabel('Еталон формату').click();
      await page.getByRole('option', { name: 'Синій' }).click();
      await page.getByRole('button', { name: 'Зберегти стандарт' }).click();
      await expect(page.getByText('Збережено в робочому просторі.')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.goto('/tools/horoshop-selections');
      await page.getByRole('button', { name: 'Видалити вибірку Варіанти' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Видалити', exact: true }).click();
      await expect(page.getByText(/Створіть першу вибірку за списком/)).toBeVisible();
      expect(await state()).toHaveLength(1);
    });
  });
}
