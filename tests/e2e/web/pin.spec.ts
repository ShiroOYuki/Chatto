import { MOCK_USERS } from '@chatto/chat-ui';
import { chatMessage, expect, test, VIEWER_URL } from '../fixtures';

// Pinning a chat message to the stream (#52), from the chat page's log.

const pinState = (page: import('@playwright/test').Page) =>
  page.evaluate(() => window.__chattoMock!.getState().pin);

test('a message is pinned from the log, its time set, and unpinned', async ({ panel, page }) => {
  await panel.open('page=chat');
  const viewer = MOCK_USERS[1]!;
  await panel.emit(chatMessage('第一則', viewer), chatMessage('第二則', viewer));

  await page.getByText('第一則').hover();
  await page.getByRole('button', { name: '釘選到直播畫面' }).first().click();
  await expect.poll(async () => (await pinState(page)).message?.text).toBe('第一則');
  const bar = page.getByRole('region', { name: '釘選在直播畫面' });
  await expect(bar).toContainText('第一則');

  // Another message replaces the pin.
  await page.getByText('第二則').hover();
  await page.getByRole('button', { name: '釘選到直播畫面' }).last().click();
  await expect(bar).toContainText('第二則');

  await bar.getByRole('combobox', { name: '顯示時間' }).click();
  await page.getByRole('option', { name: '30 秒' }).click();
  await expect.poll(async () => (await pinState(page)).seconds).toBe(30);

  await bar.getByRole('button', { name: '取消釘選' }).click();
  await expect(bar).toHaveCount(0);
  expect((await pinState(page)).message).toBeNull();
});

test('the viewer shows a pinned message above the chat', async ({ page }) => {
  await page.goto(`${VIEWER_URL}/overlay?specimen&pinned`);
  const pinned = page.locator('.chatto-pinned');
  await expect(pinned).toHaveAttribute('data-position', 'top');
  await expect(pinned.locator('.chatto-message')).toHaveCount(1);
  const [pinBox, listBox] = await Promise.all([pinned.boundingBox(), page.locator('.chatto-list').boundingBox()]);
  expect(pinBox!.y).toBeLessThan(listBox!.y);
});
