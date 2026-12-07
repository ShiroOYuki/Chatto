import type { ViewerTarget } from '@chatto/core';
import { AppWindow, ArrowRight, Eraser, Info, Move, Pause, PartyPopper, Play, RotateCcw, Tv } from 'lucide-react';
import { useState } from 'react';
import type { AppState } from '../../../shared/ipc';
import { useMessages, useThemeName } from '../i18n';
import { alerts } from '../services/alerts';
import { overlay } from '../services/overlay';
import { themes } from '../services/themes';
import type { PageId } from '../components/Sidebar';
import { Stagger } from '../components/motion';
import { LiveThemePreview } from '../components/ThemePreview';
import { ObsPluginPanel } from './outputs/ObsPluginPanel';
import { OverlayLookFields } from './outputs/OverlayLookFields';
import { themeSections } from './themes/library';
import { ActionNote, Badge, Button, CopyField, Field, Hint, PageHeader, Select, Tile, Toggle } from '../components/kit';

/** The theme picker, grouped like the themes page: built-in, each folder, unfiled (#42). */
function ThemeSelect({ state, target }: { state: AppState; target: ViewerTarget }) {
  const messages = useMessages();
  const m = messages.outputs;
  const library = messages.themes.library;
  const themeName = useThemeName();
  const sections = themeSections(state.themes, state.themeLibrary).filter((section) => section.themes.length > 0);
  const groups = sections.map((section) => ({
    // One group needs no heading.
    label:
      sections.length < 2
        ? undefined
        : section.kind === 'folder'
          ? section.folder.name
          : section.kind === 'built-in'
            ? library.builtIn
            : library.unfiled,
    options: section.themes.map((theme) => ({ value: theme.id, label: themeName(theme) })),
  }));
  return (
    <Field label={m.theme}>
      <Select value={state.selectedThemes[target]} groups={groups} onChange={(id) => themes.select(target, id)} />
    </Field>
  );
}

function themeOf(state: AppState, target: ViewerTarget) {
  return state.themes.find((theme) => theme.id === state.selectedThemes[target]) ?? state.themes[0]!;
}

/** Move / reset buttons for a desktop window; disabled while the window is off. */
function PositionControls({
  enabled,
  editing,
  resetLabel,
  onEdit,
  onReset,
}: {
  enabled: boolean;
  editing: boolean;
  resetLabel: string;
  onEdit: (editing: boolean) => void;
  onReset: () => void;
}) {
  const m = useMessages().outputs;
  return (
    <Field label={m.positionAndSize}>
      <div className="flex gap-2">
        <Button
          className="flex-1"
          variant={editing ? 'primary' : 'secondary'}
          disabled={!enabled}
          onClick={() => onEdit(!editing)}
        >
          <Move /> {editing ? m.finishAdjusting : m.adjust}
        </Button>
        <Hint label={resetLabel}>
          <Button variant="ghost" disabled={!enabled} aria-label={resetLabel} onClick={onReset}>
            <RotateCcw />
          </Button>
        </Hint>
      </div>
    </Field>
  );
}

/** Pause or clear what the overlays and OBS show (#53); global shortcuts do the same. */
function ChatOnScreenControls({ paused, onCleared }: { paused: boolean; onCleared: () => void }) {
  const m = useMessages().outputs;
  return (
    <div className="flex shrink-0 gap-2">
      <Hint label={m.pauseHint}>
        <Button
          variant={paused ? 'primary' : 'secondary'}
          aria-pressed={paused}
          onClick={() => overlay.setChatPaused(!paused)}
        >
          {paused ? <Play /> : <Pause />}
          {paused ? m.resumeChat : m.pauseChat}
        </Button>
      </Hint>
      <Hint label={m.clearScreenHint}>
        <Button
          onClick={() => {
            overlay.clearChatOnScreen();
            onCleared();
          }}
        >
          <Eraser /> {m.clearScreen}
        </Button>
      </Hint>
    </div>
  );
}

export function OutputsPage({ state, onNavigate }: { state: AppState; onNavigate: (page: PageId) => void }) {
  const m = useMessages().outputs;
  const { enabled, editing } = state.overlay;
  const alertsOverlay = state.alertsOverlay;
  const [cleared, setCleared] = useState(0);

  return (
    <div>
      <PageHeader
        title={m.title}
        description={m.description}
        action={<ChatOnScreenControls paused={state.chatPaused} onCleared={() => setCleared((count) => count + 1)} />}
      />
      {cleared ? (
        <ActionNote key={cleared} tone="ok" className="mb-3">
          {m.clearedScreen}
        </ActionNote>
      ) : null}

      <Stagger className="grid grid-cols-2 gap-3">
        {/* The two desktop windows share a column; OBS has the other. */}
        <div className="flex min-w-0 flex-col gap-3">
          <Tile
            title={m.desktopOverlay}
            icon={<AppWindow />}
            action={<Toggle checked={enabled} label={m.desktopOverlay} onChange={(v) => overlay.setEnabled(v)} />}
          >
            <p className="text-sm text-ink-soft">{m.overlayIntro}</p>
            <div className="my-4 h-64 overflow-hidden rounded-xl">
              <LiveThemePreview theme={themeOf(state, 'overlay')} look={state.overlay.look} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <ThemeSelect state={state} target="overlay" />
              <PositionControls
                enabled={enabled}
                editing={editing}
                resetLabel={m.resetPosition}
                onEdit={(next) => overlay.setEditing(next)}
                onReset={() => overlay.resetBounds()}
              />
            </div>
            {editing ? (
              <p className="mt-3 rounded-xl bg-matcha-soft/40 px-3 py-2 text-xs text-matcha-strong">
                {m.adjustingHint}
              </p>
            ) : null}
            <OverlayLookFields window="overlay" look={state.overlay.look} />
            <p className="mt-3 flex gap-2 text-xs text-ink-faint">
              <Info className="size-4 shrink-0" />
              {m.borderlessHint}
            </p>
          </Tile>

          <Tile
            title={m.alertsOverlay}
            icon={<PartyPopper />}
            action={
              <Toggle
                checked={alertsOverlay.enabled}
                label={m.alertsOverlay}
                onChange={(v) => alerts.setOverlayEnabled(v)}
              />
            }
          >
            <p className="text-sm text-ink-soft">{m.alertsIntro}</p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <ThemeSelect state={state} target="alerts" />
              <PositionControls
                enabled={alertsOverlay.enabled}
                editing={alertsOverlay.editing}
                resetLabel={m.resetAlertsPosition}
                onEdit={(next) => alerts.setOverlayEditing(next)}
                onReset={() => alerts.resetOverlayBounds()}
              />
            </div>
            {alertsOverlay.editing ? (
              <p className="mt-3 rounded-xl bg-matcha-soft/40 px-3 py-2 text-xs text-matcha-strong">
                {m.alertsAdjustingHint}
              </p>
            ) : null}
            <OverlayLookFields window="alerts" look={alertsOverlay.look} />
            <Button size="sm" variant="ghost" className="mt-2 -ml-3 self-start" onClick={() => onNavigate('alerts')}>
              {m.alertRules} <ArrowRight />
            </Button>
          </Tile>
        </div>

        <Tile title={m.obsSource} icon={<Tv />} action={<Badge tone="matcha">{m.autoTransparent}</Badge>}>
          <p className="text-sm text-ink-soft">{m.obsIntro}</p>
          <div className="my-4 h-64 overflow-hidden rounded-xl">
            <LiveThemePreview theme={themeOf(state, 'embed')} backdrop="checker" />
          </div>
          <ThemeSelect state={state} target="embed" />
          <div className="mt-4">
            <ObsPluginPanel />
          </div>
          <h3 className="mt-5 text-sm font-medium text-ink-soft">{m.manualSource}</h3>
          <div className="mt-2">
            <Field label={m.sourceUrl}>
              <CopyField label={m.obsSource} value={state.server.embedUrl} />
            </Field>
          </div>
          <ol className="mt-4 flex flex-col gap-2 text-sm text-ink-soft">
            {m.obsSteps.map((step, index) => (
              <li key={step} className="flex gap-3">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-matcha-soft/60 text-[11px] font-semibold text-matcha-strong">
                  {index + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </Tile>
      </Stagger>
    </div>
  );
}
