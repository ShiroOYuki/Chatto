import { expect, test } from '../fixtures';

// Third-party emote services (#50) are turned on and off in Settings › General.

test('third-party emote services can be turned off one by one', async ({ panel, page }) => {
  await panel.open('page=settings');
  await expect(page.getByText('第三方表情', { exact: true })).toBeVisible();
  await expect(page.getByText('這個頻道可用 42 個')).toBeVisible();
  await page.getByRole('switch', { name: 'BetterTTV' }).click();
  await expect
    .poll(() => page.evaluate(() => window.__chattoMock!.getState().emotes.services))
    .toEqual({ '7tv': true, bttv: false, ffz: true });
  await expect(page.getByText('這個頻道可用 42 個')).toHaveCount(0);
});
