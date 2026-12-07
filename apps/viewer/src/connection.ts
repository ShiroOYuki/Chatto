import {
  decodeServerFrame,
  encodeFrame,
  PROTOCOL_VERSION,
  type AlertCue,
  type ChatEvent,
  type ChatMessage,
  type ChatTheme,
  type Locale,
  type ViewerTarget,
} from '@chatto/core';

export interface ViewerConnectionHandlers {
  onHello(theme: ChatTheme, backlog: ChatEvent[], locale?: Locale, pinned?: ChatMessage): void;
  /** `alert` is set for the alert overlay: how long the card stays and what it plays. */
  onEvent(event: ChatEvent, alert?: AlertCue): void;
  onTheme(theme: ChatTheme): void;
  /** The chat language changed in the desktop app. */
  onLocale(locale: Locale): void;
  /** The streamer emptied the chat on screen. */
  onClear?(): void;
  /** A message was pinned to the stream, or taken down (`null`). */
  onPin?(message: ChatMessage | null): void;
  onStatus(connected: boolean): void;
}

/**
 * Connects to the desktop app's local WebSocket and keeps reconnecting, so an
 * OBS source survives the app restarting.
 */
export function connectToApp(
  url: string,
  target: ViewerTarget,
  handlers: ViewerConnectionHandlers,
  /** A theme of this viewer's own instead of the target's selected one. */
  themeId?: string,
): () => void {
  let socket: WebSocket | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let stopped = false;

  const open = () => {
    socket = new WebSocket(url);
    socket.addEventListener('open', () => {
      attempt = 0;
      handlers.onStatus(true);
      socket?.send(encodeFrame({ v: PROTOCOL_VERSION, type: 'subscribe', target, ...(themeId ? { themeId } : {}) }));
    });
    socket.addEventListener('message', (message) => {
      const frame = decodeServerFrame(String(message.data));
      if (!frame) return;
      if (frame.type === 'hello') handlers.onHello(frame.theme, frame.backlog, frame.locale, frame.pinned);
      else if (frame.type === 'event') handlers.onEvent(frame.event, frame.alert);
      else if (frame.type === 'theme') handlers.onTheme(frame.theme);
      else if (frame.type === 'clear') handlers.onClear?.();
      else if (frame.type === 'pin') handlers.onPin?.(frame.message);
      else handlers.onLocale(frame.locale);
    });
    socket.addEventListener('close', () => {
      handlers.onStatus(false);
      if (stopped) return;
      attempt += 1;
      retry = setTimeout(open, Math.min(10_000, 500 * 2 ** attempt));
    });
    socket.addEventListener('error', () => socket?.close());
  };

  open();
  return () => {
    stopped = true;
    if (retry) clearTimeout(retry);
    socket?.close();
  };
}
