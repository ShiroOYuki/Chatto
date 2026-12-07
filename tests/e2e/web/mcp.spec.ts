import { expect, test } from '../fixtures';

// MCP for local AI clients (#33): settings, the questions Chatto asks, and AI drafts.

const mcpState = (page: import('@playwright/test').Page) => page.evaluate(() => window.__chattoMock!.getState().mcp);

test('MCP is off until turned on, then shows how to connect Claude Code and Codex', async ({ panel, page }) => {
  await panel.open('page=settings');
  await page.getByRole('button', { name: '進階' }).click();
  await expect(page.getByText('Claude Code 指令')).toHaveCount(0);
  await page.getByRole('switch', { name: '開啟 MCP' }).click();
  await expect.poll(async () => (await mcpState(page)).enabled).toBe(true);
  const claude = page.getByRole('region', { name: 'Claude Code 指令' });
  await expect(claude).toContainText('claude mcp add chatto -e ELECTRON_RUN_AS_NODE=1 --');
  await expect(page.getByRole('region', { name: 'Codex 設定' })).toContainText('[mcp_servers.chatto]');
  const http = page.getByRole('region', { name: '其他工具（HTTP）' });
  await expect(http).toContainText('a'.repeat(64));
  await http.getByRole('button', { name: '重新產生 token' }).click();
  await expect(http).toContainText('b'.repeat(64));
});

test('the streamer chooses which themes an AI may delete', async ({ panel, page }) => {
  await panel.open('page=overview&library&mcp=delete');
  const dialog = page.getByRole('dialog', { name: 'AI 要把 2 個主題移到垃圾桶' });
  await expect(dialog.getByText('OBS 使用中')).toBeVisible();
  await expect(dialog.getByRole('button', { name: '移到垃圾桶' })).toBeDisabled();
  await dialog.getByRole('switch', { name: 'Loose idea' }).click();
  await expect(dialog.getByRole('button', { name: '移到垃圾桶' })).toBeEnabled();
  await dialog.getByRole('button', { name: '移到垃圾桶' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.__chattoMock!.mcpAnswers())).toEqual([
    { id: 'q1', approved: true, themeIds: ['custom-game'] },
  ]);
});

test('closing an overwrite question declines it', async ({ panel, page }) => {
  await panel.open('page=overview&mcp=overwrite');
  const dialog = page.getByRole('dialog', { name: /AI 要用新版本取代「Game night」/ });
  await expect(dialog.getByText('取代後')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.__chattoMock!.mcpAnswers())).toEqual([{ id: 'q2', approved: false }]);
});

test('AI drafts show on the themes page and open as a new theme in the editor', async ({ panel, page }) => {
  await panel.open('page=themes&mcp');
  const drafts = page.getByRole('region', { name: 'AI 草稿' });
  await expect(drafts.getByRole('heading', { name: 'Neon bubbles (AI)' })).toBeVisible();
  await drafts.getByRole('button', { name: '在編輯器開啟' }).click();
  // The editor loads on first use (CodeMirror), which can take a while on a busy machine.
  await expect(page.getByRole('textbox', { name: '主題名稱' })).toHaveValue('Neon bubbles (AI)', { timeout: 15_000 });
});
