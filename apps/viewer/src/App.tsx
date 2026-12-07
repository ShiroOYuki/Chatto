import {
  ChatView,
  createSpecimenEvents,
  createSpecimenPinned,
  eventKeyOf,
  DEFAULT_THEME_ID,
  getPresetTheme,
  PRESET_THEMES,
  startMockStream,
  useChatFeed,
} from '@chatto/chat-ui';
import type { ChatEvent, ChatMessage, ChatTheme, Locale, ViewerTarget } from '@chatto/core';
import { useEffect, useState } from 'react';
import { AlertsApp } from './AlertsApp';
import { connectToApp } from './connection';
import { initialLocale } from './locale';

const params = new URLSearchParams(location.search);
const target: ViewerTarget = location.pathname.includes('alerts')
  ? 'alerts'
  : location.pathname.includes('embed')
    ? 'embed'
    : 'overlay';
if (target === 'alerts') document.body.dataset.alerts = '';
const isMock = params.has('mock');
/** `?specimen` renders the fixed specimen set once, for screenshots and visual tests. */
const isSpecimen = params.has('specimen');
/** `?specimen=messages` keeps plain chat messages only (smaller pictures for MCP previews, #33). */
const specimenEvents = (): ChatEvent[] =>
  params.get('specimen') === 'messages'
    ? createSpecimenEvents().filter((event) => event.type === 'message' && !eventKeyOf(event.message))
    : createSpecimenEvents();
/** `&pinned` adds a pinned message to the mock or specimen chat (#52). */
const mockPinned = params.has('pinned') ? createSpecimenPinned() : null;
const themeFromQuery = params.get('theme');
const fallbackTheme = getPresetTheme(themeFromQuery ?? DEFAULT_THEME_ID) ?? PRESET_THEMES[0]!;

if (params.has('backdrop')) document.body.dataset.backdrop = '';

/**
 * Viewer page. Online it mirrors the desktop app over WebSocket; `?theme=<id>`
 * asks for that theme instead of the one selected for this output (each OBS
 * source can have its own). With `?mock=1` it runs standalone with fake chat,
 * or with `?specimen` it shows a fixed set covering every part; there
 * `&theme=<preset id>` picks a built-in theme.
 */
export function App() {
  return target === 'alerts' ? <AlertsApp /> : <ChatApp />;
}

function ChatApp() {
  const [theme, setTheme] = useState<ChatTheme>(fallbackTheme);
  const [locale, setLocale] = useState<Locale>(() => initialLocale(params));
  const [pinned, setPinned] = useState<ChatMessage | null>(mockPinned);
  const feed = useChatFeed(theme.options);
  const { push, reset } = feed;

  useEffect(() => {
    if (isSpecimen) {
      // Chatto's MCP preview (#33) draws a theme that is not saved: it hands the theme over here and
      // waits for the next paint before taking the picture.
      window.__chattoPreviewTheme = (next) =>
        new Promise((resolve) => {
          setTheme(next);
          requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 150)));
        });
      return reset(specimenEvents());
    }
    if (isMock) return startMockStream(push);
    const wsUrl = params.get('ws') ?? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    return connectToApp(
      wsUrl,
      target,
      {
        onHello: (nextTheme, backlog, nextLocale, nextPinned) => {
          setTheme(nextTheme);
          if (nextLocale) setLocale(nextLocale);
          setPinned(nextPinned ?? null);
          reset(backlog);
        },
        onEvent: push,
        onTheme: setTheme,
        onLocale: setLocale,
        onClear: () => reset([]),
        onPin: setPinned,
        onStatus: () => undefined,
      },
      themeFromQuery ?? undefined,
    );
  }, [push, reset]);

  return <ChatView theme={theme} items={feed.items} locale={locale} pinned={pinned} />;
}

declare global {
  interface Window {
    /** Specimen pages only: shows this theme, resolving once it is painted (#33). */
    __chattoPreviewTheme?: (theme: ChatTheme) => Promise<void>;
  }
}
