import type { ChatTheme, Locale } from '@chatto/core';
import { BrowserWindow } from 'electron';
import type { McpConnection } from '../../shared/ipc';
import type { McpSettings } from '../settings';

const PREVIEW_WIDTH = 420;
const PREVIEW_MAX_HEIGHT = 1400;

/**
 * A JPEG of a theme on sample chat (#33), for an AI client to look at its own work: the viewer's
 * specimen page in an offscreen window, given the theme directly (it is not saved anywhere).
 */
export async function renderThemePreview(
  port: number,
  theme: ChatTheme,
  sample: 'messages' | 'all',
  locale: Locale,
): Promise<Uint8Array | null> {
  const window = new BrowserWindow({
    show: false,
    width: PREVIEW_WIDTH,
    height: PREVIEW_MAX_HEIGHT,
    webPreferences: { offscreen: true, sandbox: true },
  });
  try {
    const specimen = sample === 'messages' ? 'messages' : '';
    await window.loadURL(`http://127.0.0.1:${port}/embed?specimen=${specimen}&pinned&backdrop&lang=${locale}`);
    // The page sets its hook once React has mounted, which can be after the load event.
    const height = (await window.webContents.executeJavaScript(
      `new Promise((resolve, reject) => {
        const started = Date.now();
        const ready = () => {
          if (window.__chattoPreviewTheme) return resolve();
          if (Date.now() - started > 5000) return reject(new Error('the preview page did not start'));
          setTimeout(ready, 50);
        };
        ready();
      })
        .then(() => window.__chattoPreviewTheme(${JSON.stringify(theme)}))
        .then(() => {
          // The chat fills its window; measure what it holds so the picture has no empty middle.
          const root = document.querySelector('.chatto-root');
          const list = root?.querySelector('.chatto-list');
          const pin = root?.querySelector('.chatto-pinned');
          return (list?.scrollHeight ?? 0) + (pin ? pin.getBoundingClientRect().height + 8 : 0);
        })`,
    )) as number;
    const target = Math.max(200, Math.min(PREVIEW_MAX_HEIGHT, Math.ceil(height) + 24));
    window.setContentSize(PREVIEW_WIDTH, target);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const image = await window.webContents.capturePage({ x: 0, y: 0, width: PREVIEW_WIDTH, height: target });
    return image.toJPEG(85);
  } finally {
    window.destroy();
  }
}

/**
 * How an AI client reaches Chatto: the HTTP endpoint with the token, or this app's executable
 * running the stdio bridge (which reads the token from server.json, so configs hold no token).
 */
export function mcpConnection(mcp: McpSettings, port: number, bridgePath: string): McpConnection | null {
  if (!mcp.enabled) return null;
  const userData = process.env.CHATTO_USER_DATA;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    token: mcp.token,
    command: process.execPath,
    args: process.defaultApp ? [bridgePath] : [bridgePath],
    env: { ELECTRON_RUN_AS_NODE: '1', ...(userData ? { CHATTO_USER_DATA: userData } : {}) },
  };
}
