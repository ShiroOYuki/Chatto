import { MOCK_USERS } from '@chatto/chat-ui';
import { chatMessage, expect, test } from '../fixtures';

// The global chat filter (#51): set on the chat page, filtered messages stay in the log, dimmed.

const filterState = (page: import('@playwright/test').Page) =>
  page.evaluate(() => window.__chattoMock!.getState().chatFilter);

test('filtered messages are marked in the log, and the filter is set from the chat page', async ({ panel, page }) => {
  await panel.open('page=chat');
  await panel.emit(chatMessage('!uptime'), chatMessage('大家晚安'));
  const log = page.locator('main');
  await expect(log.getByText('已過濾・開頭字元')).toHaveCount(1);

  // Defaults: the bots and `!` every theme used to hide.
  await page.getByRole('button', { name: /^過濾（4 條規則）/ }).click();
  const dialog = page.getByRole('dialog', { name: '聊天過濾' });
  await expect(dialog).toContainText('nightbot');

  await dialog.getByRole('button', { name: '加入常見機器人' }).click();
  await expect.poll(async () => (await filterState(page)).hiddenUsers).toContain('fossabot');
  await expect(dialog.getByRole('button', { name: '加入常見機器人' })).toBeDisabled();

  await dialog.getByRole('switch', { name: '隱藏含連結的訊息' }).click();
  await dialog.getByRole('switch', { name: '訂閱者' }).click();
  await expect.poll(async () => (await filterState(page)).linkExempt).toEqual(['moderator', 'vip']);
  await dialog.getByRole('button', { name: '關閉' }).first().click();

  await panel.emit(chatMessage('看這個 https://example.com'));
  await expect(log.getByText('已過濾・連結')).toHaveCount(1);
});

test('a viewer is hidden straight from their message in the log', async ({ panel, page }) => {
  await panel.open('page=chat');
  const viewer = MOCK_USERS[1]!;
  await panel.emit(chatMessage('第一則', viewer));
  await page.getByText('第一則').hover();
  await page.getByRole('button', { name: `隱藏 ${viewer.displayName} 的訊息` }).click();
  await expect.poll(async () => (await filterState(page)).hiddenUsers).toContain(viewer.login);

  await panel.emit(chatMessage('第二則', viewer));
  await expect(page.locator('main').getByText('已過濾・隱藏的使用者')).toHaveCount(1);
});
