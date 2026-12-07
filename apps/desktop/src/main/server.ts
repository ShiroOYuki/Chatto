import {
  decodeClientFrame,
  encodeFrame,
  PROTOCOL_VERSION,
  type AlertCue,
  type ChatEvent,
  type ChatMessage,
  type ChatTheme,
  type Locale,
  type ViewerTarget,
} from '@chatto/core';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ChatHub } from './chat-hub';
import type { ThemeAssets } from './theme-assets';
import { PLUGIN_API_VERSION, tokenMatches } from './server-info';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

/** What one output receives for an event: the event (possibly adjusted) and an alert cue, or nothing. */
export type Routed = { event: ChatEvent; alert?: AlertCue } | null;

/** URL path of theme frame images; matches `defaultAssetUrl` in @chatto/chat-ui. */
export const THEME_ASSET_PATH = '/theme-assets/';

/** Names of user sound files in the sounds folder. */
export const SOUND_FILE = /^[\w-]+\.(mp3|ogg|wav)$/;

/** A theme as `/api/themes` lists it: nothing beyond what a picker shows. */
export interface ThemeSummary {
  id: string;
  name: string;
}

/** `/api/ping` identifies the server, so the OBS plugin does not mistake another app on the port for Chatto. */
export const PING_APP = 'chatto';

/** What OBS reports about its outputs (#49). */
export interface ObsOutputs {
  streaming: boolean;
  recording: boolean;
  virtualcam: boolean;
}

/**
 * The control API (#43) for the OBS plugin: `POST /api/control/<action>`. Each call needs the
 * token from `server.json` and is refused when it comes from a web page (it carries an Origin).
 */
export interface ControlApi {
  /** Sends sample messages to OBS only, for laying out the source (#45). */
  testMessages(): void;
  /** #46, like the shortcuts of #53 and #52. */
  clearChat(): void;
  setPaused(paused: boolean): void;
  unpin(): void;
  /** Brings Chatto up with this theme's editor; empty for the OBS theme (#47). */
  openTheme(themeId: string): void;
  /** OBS is streaming or recording (#49). */
  obsOutputs(outputs: ObsOutputs): void;
}

/** Largest control request body; the requests are tiny JSON objects. */
const MAX_CONTROL_BODY = 4096;

/** One connected viewer. */
interface Client {
  target: ViewerTarget;
  /** The theme the viewer asked for, while it exists. */
  themeId?: string;
  /** The theme last sent, as JSON, so unchanged themes are not resent. */
  sentTheme: string;
}

export interface LocalServerOptions {
  /** 0 picks a free port; read it from `port` after `start()`. */
  port: number;
  /** Folder with the built viewer (apps/viewer/dist). */
  viewerDir: string;
  /** The events viewers get: the chat hub, or the output feed that can pause and clear it. */
  hub: Pick<ChatHub, 'subscribe' | 'backlog'>;
  /**
   * The theme a viewer renders: `themeId` when the viewer asked for one that
   * exists, otherwise the target's selected theme.
   */
  themeFor(target: ViewerTarget, themeId?: string): ChatTheme;
  /** Themes listed at `/api/themes` for the OBS plugin's theme picker. */
  themeList?(): ThemeSummary[];
  /** Reported at `/api/ping`. */
  appVersion?: string;
  /** Language of event texts on every output. */
  locale?(): Locale;
  /** Adjusts or drops events per output; every output gets every event when omitted. */
  route?(target: ViewerTarget, event: ChatEvent): Routed;
  /** Folder with the user's alert sounds, served at `/sounds/<file>`. */
  soundsDir?: string;
  /** Theme frame images, served at `/theme-assets/<file>` (the viewer's own build uses `/assets/`). */
  assets?: ThemeAssets;
  /** The message pinned to the stream (#52), sent to chat outputs as they connect. */
  pinned?(): ChatMessage | null;
  /** Handles `/mcp` (#33); without it the path is not found. */
  mcp?(request: IncomingMessage, response: ServerResponse): void;
  /** The control API and its token (#43); without them every control call is refused. */
  control?: ControlApi;
  controlToken?: string;
}

/**
 * Localhost-only HTTP + WebSocket server. Serves the viewer pages and streams
 * normalized chat events to the overlay window and OBS browser sources.
 */
export class LocalServer {
  #http: Server | null = null;
  #wss: WebSocketServer | null = null;
  #clients = new Map<WebSocket, Client>();
  #unsubscribe: (() => void) | null = null;

  constructor(private readonly options: LocalServerOptions) {}

  /** The bound port once started (the requested one before that). */
  get port(): number {
    const address = this.#http?.address();
    return address && typeof address === 'object' ? address.port : this.options.port;
  }

  url(target: ViewerTarget): string {
    return `http://127.0.0.1:${this.port}/${target}`;
  }

  async start(): Promise<void> {
    this.#http = createServer((request, response) => {
      let pathname: string;
      try {
        pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      } catch {
        response.writeHead(400).end('Bad request');
        return;
      }
      if (pathname === '/mcp') {
        if (this.options.mcp) this.options.mcp(request, response);
        else response.writeHead(404).end('Not found');
        return;
      }
      if (pathname.startsWith('/api/control/')) {
        void this.#control(pathname.slice('/api/control/'.length), request, response);
        return;
      }
      if (pathname.startsWith('/api/')) {
        this.#api(pathname, request.method ?? 'GET', response);
        return;
      }
      const file = this.#resolve(pathname);
      if (!file) {
        response.writeHead(404).end('Not found');
        return;
      }
      response.writeHead(200, {
        'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      createReadStream(file).pipe(response);
    });

    this.#wss = new WebSocketServer({
      server: this.#http,
      path: '/ws',
      // Chat, pins and themes are for Chatto's own pages (the overlays, OBS): a web page elsewhere
      // could otherwise open the socket and read them. No Origin (OBS, tests) or a local one is fine.
      verifyClient: ({ origin }: { origin?: string }) => isLocalOrigin(origin),
    });
    // ws re-emits the HTTP server's errors; listen() below already rejects with them,
    // so without this a busy port would also surface as an uncaught exception.
    this.#wss.on('error', () => undefined);
    this.#wss.on('connection', (socket) => {
      socket.on('message', (data) => {
        const frame = decodeClientFrame(String(data));
        if (!frame) return;
        const theme = this.options.themeFor(frame.target, frame.themeId);
        const pinned = frame.target === 'alerts' ? null : (this.options.pinned?.() ?? null);
        this.#clients.set(socket, {
          target: frame.target,
          // An unknown id is dropped: the viewer follows the target's theme from then on.
          ...(frame.themeId && theme.id === frame.themeId ? { themeId: frame.themeId } : {}),
          sentTheme: JSON.stringify(theme),
        });
        socket.send(
          encodeFrame({
            v: PROTOCOL_VERSION,
            type: 'hello',
            target: frame.target,
            theme,
            ...(this.options.locale ? { locale: this.options.locale() } : {}),
            backlog: this.#backlogFor(frame.target),
            ...(pinned ? { pinned } : {}),
          }),
        );
      });
      socket.on('close', () => this.#clients.delete(socket));
    });

    this.#unsubscribe = this.options.hub.subscribe((event) => {
      // Encode once per target: outputs may receive different versions of the same event.
      const payloads = new Map<ViewerTarget, string | null>();
      for (const [socket, { target }] of this.#clients) {
        if (!payloads.has(target)) {
          const routed = this.#route(target, event);
          payloads.set(target, routed && encodeFrame({ v: PROTOCOL_VERSION, type: 'event', ...routed }));
        }
        const payload = payloads.get(target);
        if (payload) socket.send(payload);
      }
    });

    await new Promise<void>((resolve, reject) => {
      this.#http!.once('error', reject);
      // Bound to loopback only: nothing on the LAN can read the chat feed.
      this.#http!.listen(this.options.port, '127.0.0.1', () => resolve());
    });
  }

  /** Empties the chat on every overlay and OBS source (#53). */
  broadcastClear(): void {
    const payload = encodeFrame({ v: PROTOCOL_VERSION, type: 'clear' });
    for (const socket of this.#clients.keys()) socket.send(payload);
  }

  /** Shows a pinned message on the chat outputs (the desktop overlay and OBS), or takes it down (#52). */
  broadcastPin(message: ChatMessage | null): void {
    const payload = encodeFrame({ v: PROTOCOL_VERSION, type: 'pin', message });
    for (const [socket, { target }] of this.#clients) if (target !== 'alerts') socket.send(payload);
  }

  /** Tells every viewer the chat language changed. */
  broadcastLocale(locale: Locale): void {
    const payload = encodeFrame({ v: PROTOCOL_VERSION, type: 'locale', locale });
    for (const socket of this.#clients.keys()) socket.send(payload);
  }

  /**
   * Sends every viewer its theme again if it changed: call after a theme is
   * selected, saved or deleted, or the chat language changes. A viewer whose
   * own theme was deleted falls back to its target's theme.
   */
  refreshThemes(): void {
    for (const [socket, client] of this.#clients) {
      const theme = this.options.themeFor(client.target, client.themeId);
      if (client.themeId && theme.id !== client.themeId) delete client.themeId;
      const json = JSON.stringify(theme);
      if (json === client.sentTheme) continue;
      client.sentTheme = json;
      socket.send(encodeFrame({ v: PROTOCOL_VERSION, type: 'theme', theme }));
    }
  }

  async stop(): Promise<void> {
    this.#unsubscribe?.();
    for (const socket of this.#clients.keys()) socket.close();
    this.#wss?.close();
    await new Promise<void>((resolve) => (this.#http ? this.#http.close(() => resolve()) : resolve()));
  }

  /** The small JSON API the OBS plugin reads. Nothing here carries a token or chat content. */
  #api(pathname: string, method: string, response: ServerResponse): void {
    const json = (status: number, body: unknown): void => {
      response
        .writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        .end(JSON.stringify(body));
    };
    if (method !== 'GET') return json(405, { error: 'method not allowed' });
    if (pathname === '/api/ping') {
      return json(200, { app: PING_APP, version: this.options.appVersion ?? '', api: PLUGIN_API_VERSION });
    }
    if (pathname === '/api/themes') return json(200, this.options.themeList?.() ?? []);
    json(404, { error: 'not found' });
  }

  /** Sends events to the viewers of one target only, outside the feed and its backlog (#45). */
  sendTo(target: ViewerTarget, events: ChatEvent[]): void {
    const payloads = events.map((event) => encodeFrame({ v: PROTOCOL_VERSION, type: 'event', event }));
    for (const [socket, client] of this.#clients) {
      if (client.target === target) for (const payload of payloads) socket.send(payload);
    }
  }

  async #control(action: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
    const reply = (status: number, body: unknown = { ok: status === 200 }): void => {
      response
        .writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        .end(JSON.stringify(body));
    };
    const { control, controlToken = '' } = this.options;
    // A web page in any browser could reach 127.0.0.1; only a client that is not a page (the plugin)
    // and holds the token from server.json gets through.
    if (request.headers.origin !== undefined) return reply(403, { error: 'forbidden' });
    if (!control || !tokenMatches(request.headers.authorization, controlToken)) {
      return reply(401, { error: 'unauthorized' });
    }
    if (request.method !== 'POST') return reply(405, { error: 'method not allowed' });
    let body: Record<string, unknown> = {};
    try {
      body = await readJson(request);
    } catch {
      return reply(400, { error: 'bad request' });
    }
    switch (action) {
      case 'test-messages':
        control.testMessages();
        return reply(200);
      case 'clear':
        control.clearChat();
        return reply(200);
      case 'pause':
        control.setPaused(true);
        return reply(200);
      case 'resume':
        control.setPaused(false);
        return reply(200);
      case 'unpin':
        control.unpin();
        return reply(200);
      case 'open-theme': {
        const themeId = typeof body.themeId === 'string' ? body.themeId.slice(0, 128) : '';
        control.openTheme(themeId);
        return reply(200);
      }
      case 'obs-outputs':
        control.obsOutputs({
          streaming: body.streaming === true,
          recording: body.recording === true,
          virtualcam: body.virtualcam === true,
        });
        return reply(200);
      default:
        return reply(404, { error: 'not found' });
    }
  }

  #route(target: ViewerTarget, event: ChatEvent): Routed {
    return this.options.route ? this.options.route(target, event) : { event };
  }

  /** Recent events for a newly opened viewer. Alerts start empty so old alerts never replay. */
  #backlogFor(target: ViewerTarget): ChatEvent[] {
    if (target === 'alerts') return [];
    return this.options.hub.backlog().flatMap((event) => {
      const routed = this.#route(target, event);
      return routed ? [routed.event] : [];
    });
  }

  #resolve(pathname: string): string | null {
    if (pathname.startsWith(THEME_ASSET_PATH)) {
      return this.options.assets?.path(pathname.slice(THEME_ASSET_PATH.length)) ?? null;
    }
    if (pathname.startsWith('/sounds/')) {
      const sound = pathname.slice('/sounds/'.length);
      const { soundsDir } = this.options;
      if (!soundsDir || !SOUND_FILE.test(sound)) return null;
      const file = join(soundsDir, sound);
      return existsSync(file) && statSync(file).isFile() ? file : null;
    }
    const root = normalize(this.options.viewerDir);
    const candidate = normalize(join(root, pathname));
    if (!candidate.startsWith(root + sep) && candidate !== root) return null;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    const index = join(root, 'index.html');
    return existsSync(index) ? index : null;
  }
}

/** A small JSON object body; an empty body reads as `{}`. */
function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_CONTROL_BODY) {
        reject(new Error('too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try {
        const value = JSON.parse(text) as unknown;
        if (value && typeof value === 'object' && !Array.isArray(value)) resolve(value as Record<string, unknown>);
        else reject(new Error('not an object'));
      } catch (error) {
        reject(error);
      }
    });
    request.on('error', reject);
  });
}

/** No Origin (not a browser page), or a page served from this machine. */
export function isLocalOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    const { hostname } = new URL(origin);
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
  } catch {
    return false;
  }
}
