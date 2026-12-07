import { expect, test } from '../fixtures';

// What the OBS plugin can ask of the control panel (#47, #49).

test('a built-in theme the OBS plugin asks to edit is offered as a copy first', async ({ panel, page }) => {
  await panel.open('page=overview&edit=matcha-glass');
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('是內建主題');
  await dialog.getByRole('button', { name: '複製並編輯' }).click();
  await expect(page.getByRole('textbox', { name: '主題名稱' })).toHaveValue(/抹茶玻璃/);
  expect(await page.evaluate(() => window.__chattoMock!.getState().themeEditRequest)).toBeNull();
});

test('a custom theme the OBS plugin asks to edit opens straight in the editor', async ({ panel, page }) => {
  await panel.open('page=overview&library&edit=custom-game');
  await expect(page.getByRole('textbox', { name: '主題名稱' })).toHaveValue('Game night');
});

test('the title bar shows when OBS is live', async ({ panel, page }) => {
  await panel.open('live');
  await expect(page.getByRole('status').filter({ hasText: 'OBS 直播中' })).toBeVisible();
});
