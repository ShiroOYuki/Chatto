import { PRESET_THEMES } from '@chatto/chat-ui';
import { defaultAlertSettings, type ChatEvent, type ChatTheme, type SoundSetting } from '@chatto/core';
import { vi } from 'vitest';
import type { AppState, ChattoApi, CssFileChange } from '../apps/desktop/src/shared/ipc';
import { ControlLog, type LoggedChatEvent } from '../apps/desktop/src/shared/controlLog';
import { DEFAULT_OVERLAY_LOOK } from '../apps/desktop/src/shared/overlayLook';
import { emptyShortcuts } from '../apps/desktop/src/shared/shortcuts';
import { chatFilterMatcher, defaultChatFilter } from '../apps/desktop/src/shared/chatFilter';
import { defaultEmoteServices } from '../apps/desktop/src/shared/thirdPartyEmotes';

export function sampleState(patch: Partial<AppState> = {}): AppState {
  return {
    appInfo: { version: '0.1.0', platform: 'test' },
    update: { status: 'not-available' },
    window: { maximized: false },
    prefs: {
      uiMode: 'full',
      appearance: 'light',
      closeToTray: true,
      launchAtLogin: false,
      editorCommand: '',
      locale: 'zh-TW',
      chatLocale: 'auto',
      obsPluginPromptDismissed: false,
      skippedUpdateVersion: '',
      // A set-up account; tests of the getting-started list turn it back on.
      onboardingDismissed: true,
      visitedThemes: false,
      visitedAlerts: false,
    },
    clientId: { source: 'built-in', hasBuiltIn: true },
    auth: { status: 'signed-in', login: 'shiraine_ciel', redemptionScope: true },
    channel: { login: 'shiraine_ciel', state: 'connected' },
    overlay: { enabled: false, editing: false, look: DEFAULT_OVERLAY_LOOK },
    alertsOverlay: { enabled: false, editing: false, look: DEFAULT_OVERLAY_LOOK },
    alerts: defaultAlertSettings(),
    server: { port: 4820, embedUrl: 'http://127.0.0.1:4820/embed', overlayUrl: 'http://127.0.0.1:4820/overlay' },
    themes: PRESET_THEMES,
    selectedThemes: { overlay: 'matcha-glass', embed: 'washi', alerts: 'bubble' },
    themeLibrary: { folders: [], folderOf: {}, collapsed: [] },
    themeTrash: [],
    share: { session: { status: 'signed-out' }, termsAccepted: 0 },
    openedThemeFiles: [],
    chatPaused: false,
    shortcuts: { bindings: emptyShortcuts(), failed: [] },
    chatFilter: defaultChatFilter(),
    pin: { message: null, seconds: 0 },
    emotes: { services: defaultEmoteServices(), counts: {} },
    themeEditRequest: null,
    obs: null,
    mcp: { enabled: false, drafts: [], question: null },
    ...patch,
  };
}

export type FakeApi = { [K in keyof ChattoApi]: ReturnType<typeof vi.fn> & ChattoApi[K] } & {
  /** Pushes a state update to the renderer, like the main process does over IPC. */
  pushState(patch: Partial<AppState>): void;
  /** Delivers a chat event, like the main process does over IPC. */
  pushChat(event: ChatEvent): void;
  /** Starts a new session log (what `getControlLog` returns and `pushChat` adds to). */
  resetControlLog(): void;
  /** Asks the renderer to play a reminder sound, like the main process does over IPC. */
  pushAlertSound(sound: SoundSetting): void;
  /** Reports a CSS file saved outside Chatto, like the main process does over IPC. */
  pushCssFile(change: CssFileChange): void;
  state: AppState;
};

/**
 * Stand-in for `window.chatto` in renderer tests. Every method is a spy;
 * use it from `vi.mock('<path>/api', ...)`.
 */
export function createFakeApi(initial: AppState = sampleState()): FakeApi {
  const stateListeners = new Set<(state: AppState) => void>();
  const chatListeners = new Set<(item: LoggedChatEvent) => void>();
  // The session log the main process keeps; `pushChat` goes through it like the real IPC.
  let log = new ControlLog();
  const soundListeners = new Set<(sound: SoundSetting) => void>();
  const cssFileListeners = new Set<(change: CssFileChange) => void>();
  const resolved = () => vi.fn(async () => undefined);
  const fake = {
    state: initial,
    getState: vi.fn(async () => fake.state),
    onState: vi.fn((listener: (state: AppState) => void) => {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    }),
    onChatEvent: vi.fn((listener: (item: LoggedChatEvent) => void) => {
      chatListeners.add(listener);
      return () => chatListeners.delete(listener);
    }),
    onAlertSound: vi.fn((listener: (sound: SoundSetting) => void) => {
      soundListeners.add(listener);
      return () => soundListeners.delete(listener);
    }),
    getControlLog: vi.fn(async () => log.snapshot()),
    clearChatLog: vi.fn(async () => log.clearChat()),
    dismissRedemption: vi.fn(async (key: string) => log.dismissRedemption(key)),
    setUnsavedWork: resolved(),
    windowMinimize: resolved(),
    windowToggleMaximize: resolved(),
    windowClose: resolved(),
    setPrefs: resolved(),
    setClientId: resolved(),
    signIn: resolved(),
    cancelSignIn: resolved(),
    signOut: resolved(),
    connect: resolved(),
    disconnect: resolved(),
    setOverlayEnabled: resolved(),
    setOverlayEditing: resolved(),
    resetOverlayBounds: resolved(),
    setAlertSettings: resolved(),
    setAlertsOverlayEnabled: resolved(),
    setAlertsOverlayEditing: resolved(),
    resetAlertsOverlayBounds: resolved(),
    setOverlayLook: resolved(),
    importSound: vi.fn(async () => null),
    selectTheme: resolved(),
    saveTheme: resolved(),
    deleteTheme: resolved(),
    updateThemeLibrary: resolved(),
    restoreTheme: vi.fn(async () => 'restored'),
    purgeTrashedTheme: resolved(),
    emptyThemeTrash: resolved(),
    importThemeAsset: vi.fn(async (): Promise<string | null> => null),
    exportThemePackage: vi.fn(async () => true),
    importThemePackage: vi.fn(async (): Promise<ChatTheme> => {
      throw new Error('not stubbed');
    }),
    openCssFile: vi.fn(async (themeId: string) => ({ launched: 'editor', path: `C:\\custom-css\\${themeId}.css` })),
    onCssFileChanged: vi.fn((listener: (change: CssFileChange) => void) => {
      cssFileListeners.add(listener);
      return () => cssFileListeners.delete(listener);
    }),
    openExternal: resolved(),
    getObsPluginStatus: vi.fn(async () => ({ state: 'not-installed' as const, obsFound: true })),
    installObsPlugin: vi.fn(async () => ({
      ok: true as const,
      status: { state: 'installed' as const, obsFound: true },
    })),
    uninstallObsPlugin: vi.fn(async () => ({
      ok: true as const,
      status: { state: 'not-installed' as const, obsFound: true },
    })),
    checkForUpdate: resolved(),
    downloadUpdate: resolved(),
    installUpdate: resolved(),
    dismissUpdatePrompt: resolved(),
    dismissOpenedThemeFile: resolved(),
    setChatPaused: resolved(),
    clearChatOnScreen: resolved(),
    setShortcut: vi.fn(async () => ({ ok: true as const })),
    setChatFilter: resolved(),
    pinMessage: resolved(),
    unpinMessage: resolved(),
    setPinSeconds: resolved(),
    setEmoteServices: resolved(),
    dismissThemeEditRequest: resolved(),
    setMcpEnabled: resolved(),
    regenerateMcpToken: resolved(),
    getMcpConnection: vi.fn(async () => null),
    answerMcpQuestion: resolved(),
    discardMcpDraft: resolved(),
    share: vi.fn(async () => ({ ok: false, error: 'unknown' })),
    captureThumbnail: vi.fn(async () => null),
    exportDiagnostics: vi.fn(async () => true),
    revealDiagnostics: resolved(),
    pushState(patch: Partial<AppState>) {
      fake.state = { ...fake.state, ...patch };
      stateListeners.forEach((listener) => listener(fake.state));
    },
    pushChat(event: ChatEvent) {
      // Marked like the main process does, by the chat filter in the current state.
      const filtered = event.type === 'message' ? chatFilterMatcher(fake.state.chatFilter)(event.message) : null;
      const item = log.receive(event, Date.now(), filtered ?? undefined);
      chatListeners.forEach((listener) => listener(item));
    },
    resetControlLog() {
      log = new ControlLog();
    },
    pushAlertSound(sound: SoundSetting) {
      soundListeners.forEach((listener) => listener(sound));
    },
    pushCssFile(change: CssFileChange) {
      cssFileListeners.forEach((listener) => listener(change));
    },
  };
  return fake as unknown as FakeApi;
}
