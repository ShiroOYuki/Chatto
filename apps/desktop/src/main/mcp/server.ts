import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  normalizeAlertSettings,
  type AlertSettings,
  type ChatTheme,
  type Locale,
  type ViewerTarget,
} from '@chatto/core';
import { EVENT_CATALOG } from '@chatto/chat-ui/events';
import { ATTRIBUTE_REFERENCE, CLASS_REFERENCE, EVENT_REFERENCE, VARIABLE_REFERENCE } from '@chatto/chat-ui/reference';
import { BASE_THEME, duplicateTheme, localizeTheme } from '@chatto/chat-ui/themes';
import {
  SHARE_CATEGORIES,
  type ShareCategory,
  type ShareQuery,
  type ShareResult,
  type ShareThemeDetail,
  type SharePage,
} from '@chatto/share';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, isAbsolute } from 'node:path';
import * as z from 'zod';
import { normalizeOverlayLook, type OverlayLook } from '../../shared/overlayLook';
import type { ThemeLibrary } from '../../shared/themeLibrary';
import type { OverlayWindowId } from '../../shared/ipc';
import type { ConfirmStatus, Confirmations } from './confirmations';
import { applyThemeChanges } from './draft-changes';
import type { DraftStore } from './drafts';
import themingGuide from '../../../../../docs/theming.md?raw';

/** What Chatto asks the streamer before an AI client deletes or overwrites themes. */
/** A theme in a delete question: where it is and what uses it, since the AI could have renamed it. */
export interface McpQuestionTheme {
  id: string;
  name: string;
  folder: string | null;
  usedBy: ViewerTarget[];
  fromSharing: boolean;
}

export type McpQuestion =
  | { kind: 'delete'; themes: McpQuestionTheme[] }
  | { kind: 'overwrite'; themeId: string; name: string; before: ChatTheme; after: ChatTheme };
/** The streamer's answer; `themeIds` are the themes left ticked in a delete question. */
export interface McpAnswer {
  approved: boolean;
  themeIds?: string[];
}
export type McpOutcome = Record<string, unknown>;

/** Everything the MCP tools may touch, supplied by the app controller. Nothing here reaches chat or accounts. */
export interface McpHost {
  version: string;
  themes(): ChatTheme[];
  library(): ThemeLibrary;
  selectedThemes(): Record<ViewerTarget, string>;
  locale(): Locale;
  saveTheme(theme: ChatTheme): void;
  /** Replaces a custom theme, keeping its id; the old version goes to the trash. */
  overwriteTheme(themeId: string, theme: ChatTheme): void;
  deleteTheme(themeId: string): void;
  exportPackage(theme: ChatTheme): Uint8Array;
  importPackage(bytes: Uint8Array): ChatTheme;
  alerts(): AlertSettings;
  setAlerts(settings: AlertSettings): void;
  overlayLook(window: OverlayWindowId): OverlayLook;
  setOverlayLook(window: OverlayWindowId, look: OverlayLook): void;
  share?: {
    list(query: ShareQuery): Promise<ShareResult<SharePage>>;
    get(id: string): Promise<ShareResult<ShareThemeDetail>>;
  };
  /** A JPEG of the theme on sample chat, or null when it cannot be drawn now. */
  renderPreview(theme: ChatTheme, sample: 'messages' | 'all'): Promise<Uint8Array | null>;
  drafts: DraftStore;
  confirmations: Confirmations<McpQuestion, McpAnswer, McpOutcome>;
  /** Brings Chatto to the front for a question. */
  showWindow(): void;
  newThemeId(): string;
}

/** How long a tool waits for the streamer's answer before replying "pending" (Codex gives tools 60 s by default). */
export const CONFIRM_WAIT_MS = 45_000;
/** At most this many questions wait in Chatto; an AI cannot bury the streamer in dialogs. */
export const MAX_WAITING_QUESTIONS = 3;
/** Largest `.chattotheme` read for import, as everywhere else. */
const MAX_PACKAGE_BYTES = 64 * 1024 * 1024;

const INSTRUCTIONS = `Chatto is a Twitch chat overlay and OBS chat app. These tools read and edit its chat themes, a few alert and overlay settings, and search its theme sharing site.

Workflow for designing a theme: read chatto://reference/theme-guide and chatto://reference/theme-defaults, call create_draft from an existing theme, change it with update_draft, look at the result with preview_draft (an image), then save_draft_as_new_theme. The streamer sees your drafts live on Chatto's themes page.

Rules:
- Ask the user in the conversation before update_alert_settings or update_overlay_look; there is no undo.
- overwrite_theme_with_draft and delete_themes ask the streamer inside Chatto. If they answer "pending", tell the user to answer the dialog in Chatto, then call get_confirmation.
- Chatto never lets these tools change which theme is on stream, read chat, or touch accounts.`;

const text = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});
const fail = (message: string): CallToolResult => ({ content: [{ type: 'text', text: message }], isError: true });

/** Folder names and targets, with each theme, so the AI can talk about them the way the streamer does. */
function themeSummaries(host: McpHost) {
  const library = host.library();
  const folders = new Map(library.folders.map((folder) => [folder.id, folder.name]));
  const selected = host.selectedThemes();
  return host.themes().map((theme) => ({
    id: theme.id,
    name: localizeTheme(theme, host.locale()).name,
    builtIn: Boolean(theme.builtIn),
    folder: theme.builtIn ? 'built-in' : (folders.get(library.folderOf[theme.id] ?? '') ?? null),
    usedBy: (Object.keys(selected) as ViewerTarget[]).filter((target) => selected[target] === theme.id),
    fromSharing: Boolean(theme.origin),
  }));
}

/**
 * A file on a local drive (`C:\\…`). Network shares (`\\\\server\\…`) would make Windows send the
 * account's credentials to that server, and device paths or alternate data streams have no place here.
 */
export const isLocalFilePath = (path: string): boolean =>
  /^[A-Za-z]:[\\/]/.test(path) && !path.slice(2).includes(':') && !/[\\/]{2}/.test(path.slice(2));

const tooManyQuestions = (host: McpHost) =>
  host.confirmations.waiting >= MAX_WAITING_QUESTIONS
    ? fail('Chatto already has questions waiting for the streamer. Ask them to answer those first.')
    : null;

const findTheme = (host: McpHost, id: string) => host.themes().find((theme) => theme.id === id);
const findCustom = (host: McpHost, id: string) => host.themes().find((theme) => theme.id === id && !theme.builtIn);

async function confirmOutcome(outcome: Promise<ConfirmStatus<McpOutcome>>, id: string): Promise<CallToolResult> {
  const state = await outcome;
  if (state.status === 'pending') {
    return text({
      status: 'pending',
      requestId: id,
      message:
        'Waiting for the streamer to answer in Chatto. Ask them to, then call get_confirmation with this requestId.',
    });
  }
  if (state.status === 'declined') return text({ status: 'declined', message: 'The streamer said no in Chatto.' });
  return text({ status: 'done', ...(state.status === 'done' ? state.result : {}) });
}

/** One MCP server per request (stateless): tools close over the host and keep nothing themselves. */
export function createMcpServer(host: McpHost): McpServer {
  const server = new McpServer({ name: 'chatto', version: host.version }, { instructions: INSTRUCTIONS });

  // ---------- reference ----------

  server.registerResource(
    'theme-guide',
    'chatto://reference/theme-guide',
    {
      title: 'Theme guide',
      description:
        'How Chatto themes work: every parameter, the HTML structure, custom CSS rules (docs/theming.md, in Traditional Chinese).',
      mimeType: 'text/markdown',
    },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: themingGuide }] }),
  );
  server.registerResource(
    'theme-defaults',
    'chatto://reference/theme-defaults',
    {
      title: 'Theme defaults',
      description: 'The base theme every theme overrides: every parameter path with its default value.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(BASE_THEME, null, 2) }],
    }),
  );
  server.registerResource(
    'selectors',
    'chatto://reference/selectors',
    {
      title: 'CSS selectors',
      description: 'Stable classes, data attributes and CSS variables custom CSS can target.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const en = (items: { selector: string; label: Record<string, string>; description: Record<string, string> }[]) =>
        items.map((item) => ({ selector: item.selector, label: item.label.en, description: item.description.en }));
      const body = {
        classes: en(CLASS_REFERENCE),
        attributes: en(ATTRIBUTE_REFERENCE),
        events: en(EVENT_REFERENCE),
        variables: VARIABLE_REFERENCE.map((item) => ({ name: item.name, description: item.description.en })),
      };
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(body, null, 2) }] };
    },
  );
  server.registerResource(
    'events',
    'chatto://reference/events',
    {
      title: 'Platform events',
      description: 'Event keys (e.g. twitch:cheer) usable in theme.events and theme.eventText.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const body = EVENT_CATALOG.map((group) => ({
        platform: group.platform,
        events: group.events.map((event) => ({
          key: event.key,
          name: event.label.en,
          description: event.description.en,
          ...(event.variables ? { textVariables: event.variables } : {}),
        })),
      }));
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(body, null, 2) }] };
    },
  );

  // ---------- themes: reading ----------

  server.registerTool(
    'list_themes',
    {
      title: 'List themes',
      description:
        'Every chat theme: id, name, folder, whether it is built in (read-only), and which outputs use it (overlay = desktop overlay, embed = OBS, alerts = alert overlay).',
      annotations: { readOnlyHint: true },
    },
    async () => text(themeSummaries(host)),
  );

  server.registerTool(
    'get_theme',
    {
      title: 'Read a theme',
      description: 'The full parameters of a theme, as JSON.',
      inputSchema: { themeId: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ themeId }) => {
      const theme = findTheme(host, themeId);
      return theme ? text(theme) : fail(`No theme "${themeId}". Use list_themes.`);
    },
  );

  // ---------- themes: drafts ----------

  server.registerTool(
    'create_draft',
    {
      title: 'Start a draft',
      description:
        'Starts an editable copy of a theme (built-in ones too). Nothing on stream changes. Returns the draftId and the draft.',
      inputSchema: { fromThemeId: z.string(), name: z.string().max(80).optional() },
    },
    async ({ fromThemeId, name }) => {
      const base = findTheme(host, fromThemeId);
      if (!base) return fail(`No theme "${fromThemeId}". Use list_themes.`);
      const localized = localizeTheme(base, host.locale());
      const draft = host.drafts.create(localized, name ?? `${localized.name} (AI)`);
      return text({ draftId: draft.id, theme: draft.theme });
    },
  );

  server.registerTool(
    'update_draft',
    {
      title: 'Change a draft',
      description:
        'Sets theme parameters by dotted path, e.g. {"path":"message.box.radius","value":[8,8,8,8]} or {"path":"customCss","value":"..."}. Values must match the type at that path (see chatto://reference/theme-defaults). Changes that do not fit are skipped and listed in errors.',
      inputSchema: {
        draftId: z.string(),
        changes: z.array(z.object({ path: z.string().max(200), value: z.unknown() })).max(200),
      },
    },
    async ({ draftId, changes }) => {
      const draft = host.drafts.get(draftId);
      if (!draft) return fail(`No draft "${draftId}". Start one with create_draft.`);
      const { theme, errors } = applyThemeChanges(draft.theme, changes as { path: string; value: unknown }[]);
      host.drafts.update(draftId, theme);
      return text({ applied: changes.length - errors.length, errors });
    },
  );

  server.registerTool(
    'get_draft',
    {
      title: 'Read a draft',
      description: 'The draft as it is now.',
      inputSchema: { draftId: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ draftId }) => {
      const draft = host.drafts.get(draftId);
      return draft ? text(draft.theme) : fail(`No draft "${draftId}".`);
    },
  );

  server.registerTool(
    'preview_draft',
    {
      title: 'Look at a draft',
      description:
        'An image of the draft on sample chat. sample: "messages" (plain chat, smaller) or "all" (every event type too). The streamer also sees the draft live in Chatto.',
      inputSchema: { draftId: z.string(), sample: z.enum(['messages', 'all']).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ draftId, sample }) => {
      const draft = host.drafts.get(draftId);
      if (!draft) return fail(`No draft "${draftId}".`);
      let image: Uint8Array | null;
      try {
        image = await host.renderPreview(draft.theme, sample ?? 'messages');
      } catch (error) {
        return fail(`Chatto could not draw the preview: ${String(error)}`);
      }
      if (!image) return fail('Chatto could not draw the preview right now.');
      return { content: [{ type: 'image', data: Buffer.from(image).toString('base64'), mimeType: 'image/jpeg' }] };
    },
  );

  server.registerTool(
    'discard_draft',
    { title: 'Discard a draft', description: 'Throws a draft away.', inputSchema: { draftId: z.string() } },
    async ({ draftId }) =>
      host.drafts.discard(draftId) ? text({ discarded: draftId }) : fail(`No draft "${draftId}".`),
  );

  server.registerTool(
    'save_draft_as_new_theme',
    {
      title: 'Save a draft as a new theme',
      description:
        'Saves the draft as a new custom theme (nothing on stream changes) and discards the draft. Returns the new theme id.',
      inputSchema: { draftId: z.string(), name: z.string().max(80).optional() },
    },
    async ({ draftId, name }) => {
      const draft = host.drafts.get(draftId);
      if (!draft) return fail(`No draft "${draftId}".`);
      const theme = { ...draft.theme, id: host.newThemeId(), name: name ?? draft.theme.name, builtIn: false };
      host.saveTheme(theme);
      host.drafts.discard(draftId);
      return text({ themeId: theme.id, name: theme.name });
    },
  );

  server.registerTool(
    'overwrite_theme_with_draft',
    {
      title: 'Replace a theme with a draft',
      description:
        'Replaces an existing custom theme with the draft. Chatto asks the streamer first, showing both side by side; the old version goes to Chatto\'s trash. May answer "pending": then ask the user to answer in Chatto and call get_confirmation.',
      inputSchema: { draftId: z.string(), themeId: z.string() },
      annotations: { destructiveHint: true },
    },
    async ({ draftId, themeId }) => {
      const draft = host.drafts.get(draftId);
      const target = findCustom(host, themeId);
      if (!draft) return fail(`No draft "${draftId}".`);
      if (!target)
        return fail(
          `"${themeId}" is not a custom theme. Built-in themes cannot be replaced; save as a new theme instead.`,
        );
      const busy = tooManyQuestions(host);
      if (busy) return busy;
      const after = { ...draft.theme, id: target.id, name: target.name };
      host.showWindow();
      const { id, outcome } = host.confirmations.ask(
        { kind: 'overwrite', themeId, name: target.name, before: target, after },
        () => {
          host.overwriteTheme(themeId, after);
          host.drafts.discard(draftId);
          return { themeId };
        },
        CONFIRM_WAIT_MS,
      );
      return confirmOutcome(outcome, id);
    },
  );

  // ---------- themes: managing ----------

  server.registerTool(
    'duplicate_theme',
    {
      title: 'Duplicate a theme',
      description: 'Copies a theme into a new custom theme.',
      inputSchema: { themeId: z.string(), name: z.string().max(80).optional() },
    },
    async ({ themeId, name }) => {
      const theme = findTheme(host, themeId);
      if (!theme) return fail(`No theme "${themeId}".`);
      const copy = duplicateTheme(theme, name ?? `${localizeTheme(theme, host.locale()).name} copy`, host.locale());
      host.saveTheme(copy);
      return text({ themeId: copy.id, name: copy.name });
    },
  );

  server.registerTool(
    'rename_theme',
    {
      title: 'Rename a theme',
      description: 'Renames a custom theme.',
      inputSchema: { themeId: z.string(), name: z.string().min(1).max(80) },
    },
    async ({ themeId, name }) => {
      const theme = findCustom(host, themeId);
      if (!theme) return fail(`"${themeId}" is not a custom theme.`);
      host.saveTheme({ ...theme, name });
      return text({ themeId, name });
    },
  );

  server.registerTool(
    'export_theme',
    {
      title: 'Export a theme',
      description:
        'Writes a theme, with its images, to a new .chattotheme file at an absolute path. Never replaces an existing file.',
      inputSchema: { themeId: z.string(), path: z.string() },
    },
    async ({ themeId, path }) => {
      const theme = findTheme(host, themeId);
      if (!theme) return fail(`No theme "${themeId}".`);
      if (!isLocalFilePath(path) || !isAbsolute(path) || extname(path).toLowerCase() !== '.chattotheme') {
        return fail('The path must be on a local drive (like C:\\Users\\…) and end in .chattotheme.');
      }
      if (existsSync(path)) return fail('A file is already there; choose another name.');
      if (!existsSync(dirname(path))) return fail('That folder does not exist.');
      writeFileSync(path, host.exportPackage(localizeTheme(theme, host.locale())), { flag: 'wx' });
      return text({ path });
    },
  );

  server.registerTool(
    'import_theme',
    {
      title: 'Import a theme',
      description: 'Adds the theme in a .chattotheme file (absolute path) as a new custom theme.',
      inputSchema: { path: z.string() },
    },
    async ({ path }) => {
      if (!isLocalFilePath(path) || !isAbsolute(path) || extname(path).toLowerCase() !== '.chattotheme') {
        return fail('The path must be on a local drive (like C:\\Users\\…) and end in .chattotheme.');
      }
      if (!existsSync(path) || statSync(path).size > MAX_PACKAGE_BYTES)
        return fail('No theme file there, or it is too large.');
      try {
        const theme = host.importPackage(readFileSync(path));
        const saved = { ...theme, id: host.newThemeId(), builtIn: false };
        host.saveTheme(saved);
        return text({ themeId: saved.id, name: saved.name });
      } catch (error) {
        return fail(`Not a theme file Chatto can read: ${String(error)}`);
      }
    },
  );

  server.registerTool(
    'delete_themes',
    {
      title: 'Delete themes',
      description:
        'Moves custom themes to Chatto\'s trash (kept 30 days, restorable). Chatto asks the streamer first, listing them; they may untick some. May answer "pending": then ask the user to answer in Chatto and call get_confirmation.',
      inputSchema: { themeIds: z.array(z.string()).min(1).max(100) },
      annotations: { destructiveHint: true },
    },
    async ({ themeIds }) => {
      const summaries = themeSummaries(host);
      const themes = themeIds.flatMap((id): McpQuestionTheme[] => {
        const theme = findCustom(host, id);
        const summary = summaries.find((item) => item.id === id);
        return theme && summary
          ? [
              {
                id: theme.id,
                name: theme.name,
                folder: summary.folder,
                usedBy: summary.usedBy,
                fromSharing: summary.fromSharing,
              },
            ]
          : [];
      });
      const unknown = themeIds.filter((id) => !themes.some((theme) => theme.id === id));
      if (themes.length === 0) return fail(`None of these are custom themes: ${unknown.join(', ')}`);
      const busy = tooManyQuestions(host);
      if (busy) return busy;
      host.showWindow();
      const { id, outcome } = host.confirmations.ask(
        { kind: 'delete', themes },
        (answer) => {
          const chosen = new Set(answer.themeIds ?? themes.map((theme) => theme.id));
          const deleted: string[] = [];
          for (const theme of themes) {
            if (!chosen.has(theme.id) || !findCustom(host, theme.id)) continue;
            host.deleteTheme(theme.id);
            deleted.push(theme.id);
          }
          return { deleted, kept: themes.map((theme) => theme.id).filter((id) => !deleted.includes(id)), unknown };
        },
        CONFIRM_WAIT_MS,
      );
      return confirmOutcome(outcome, id);
    },
  );

  server.registerTool(
    'get_confirmation',
    {
      title: 'Check a question in Chatto',
      description: 'The answer to an overwrite or delete question that was still pending.',
      inputSchema: { requestId: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ requestId }) => {
      const state = host.confirmations.status(requestId);
      return text(state.status === 'done' ? { status: 'done', ...state.result } : state);
    },
  );

  // ---------- settings (ask in the conversation first) ----------

  server.registerTool(
    'get_alert_settings',
    {
      title: 'Read alert settings',
      description: 'Quiet-chat reminder, event alerts and sounds.',
      annotations: { readOnlyHint: true },
    },
    async () => text(host.alerts()),
  );

  server.registerTool(
    'update_alert_settings',
    {
      title: 'Change alert settings',
      description:
        'Replaces alert settings with the given ones (deep-merged into the current settings, then checked). ASK THE USER IN THE CONVERSATION BEFORE CALLING: there is no undo.',
      inputSchema: { settings: z.record(z.string(), z.unknown()) },
    },
    async ({ settings }) => {
      const merged = deepMerge(host.alerts(), settings);
      const next = normalizeAlertSettings(merged as Partial<AlertSettings>);
      host.setAlerts(next);
      return text(next);
    },
  );

  server.registerTool(
    'get_overlay_look',
    {
      title: 'Read overlay window look',
      description:
        'Backdrop colour (color, #rrggbb), backdrop opacity (backgroundOpacity, 0–1) and chat opacity (chatOpacity, 0.1–1) of a desktop window (overlay = chat, alerts = alert overlay). Never applies to OBS.',
      inputSchema: { window: z.enum(['overlay', 'alerts']) },
      annotations: { readOnlyHint: true },
    },
    async ({ window }) => text(host.overlayLook(window)),
  );

  server.registerTool(
    'update_overlay_look',
    {
      title: 'Change overlay window look',
      description: 'Sets the look of a desktop window. ASK THE USER IN THE CONVERSATION BEFORE CALLING.',
      inputSchema: {
        window: z.enum(['overlay', 'alerts']),
        look: z.object({
          color: z
            .string()
            .regex(/^#[0-9a-fA-F]{6}$/)
            .optional(),
          backgroundOpacity: z.number().min(0).max(1).optional(),
          chatOpacity: z.number().min(0.1).max(1).optional(),
        }),
      },
    },
    async ({ window, look }) => {
      const next = normalizeOverlayLook({ ...host.overlayLook(window), ...look });
      host.setOverlayLook(window, next);
      return text(next);
    },
  );

  // ---------- theme sharing: search only ----------

  server.registerTool(
    'search_shared_themes',
    {
      title: 'Search shared themes',
      description:
        "Searches Chatto's theme sharing site. Read-only: installing is done by the streamer in Chatto's Explore page.",
      inputSchema: {
        search: z.string().max(100).optional(),
        category: z.enum(SHARE_CATEGORIES as unknown as [ShareCategory, ...ShareCategory[]]).optional(),
        sort: z.enum(['popular', 'newest', 'likes']).optional(),
        page: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ search, category, sort, page }) => {
      if (!host.share) return fail('Theme sharing is not available.');
      const result = await host.share.list({ search, category, sort: sort ?? 'popular', page });
      return result.ok ? text(result.value) : fail(`Theme sharing answered: ${result.error}`);
    },
  );

  server.registerTool(
    'get_shared_theme',
    {
      title: 'Read a shared theme',
      description: 'A shared theme with its parameters, to learn from or describe. Read-only.',
      inputSchema: { id: z.string() },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ id }) => {
      if (!host.share) return fail('Theme sharing is not available.');
      const result = await host.share.get(id);
      return result.ok ? text(result.value) : fail(`Theme sharing answered: ${result.error}`);
    },
  );

  return server;
}

/** Merges a patch from an AI client into settings; keys that reach a prototype are ignored. */
function deepMerge(base: unknown, patch: unknown): unknown {
  if (!isPlain(base) || !isPlain(patch)) return patch === undefined ? base : patch;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    out[key] = deepMerge(out[key], value);
  }
  return out;
}

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
