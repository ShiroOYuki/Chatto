import type { ChatTheme } from '@chatto/core';
import { Bot, PencilLine, Trash2 } from 'lucide-react';
import type { McpDraftView } from '../../../../shared/ipc';
import { StaticThemePreview } from '../../components/ThemePreview';
import { Button } from '../../components/kit';
import { useMessages, useThemeName } from '../../i18n';
import { mcp } from '../../services/mcp';

/**
 * Themes an AI client is drafting over MCP (#33), redrawn as it changes them. Apart from the
 * editor on purpose: the AI never edits a theme the streamer has open. "Open in editor" turns a
 * draft into an unsaved new theme the streamer can finish by hand.
 */
export function McpDrafts({
  drafts,
  themes,
  onOpen,
}: {
  drafts: McpDraftView[];
  themes: ChatTheme[];
  onOpen: (theme: ChatTheme) => void;
}) {
  const m = useMessages().mcp;
  const themeName = useThemeName();
  if (drafts.length === 0) return null;
  return (
    <section aria-label={m.drafts} className="mb-4 rounded-2xl border border-matcha/30 bg-matcha-soft/15 p-3">
      <div className="mb-2 flex items-center gap-2">
        <Bot className="size-4 text-matcha-strong dark:text-matcha" />
        <span className="text-sm font-medium">{m.drafts}</span>
        <span className="text-xs text-ink-faint">{m.draftsHint}</span>
      </div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
        {drafts.map((draft) => {
          const base = themes.find((theme) => theme.id === draft.baseThemeId);
          return (
            <li key={draft.id} className="flex flex-col gap-2 rounded-xl bg-tile p-2">
              <div className="h-40 overflow-hidden rounded-lg">
                <StaticThemePreview theme={draft.theme} />
              </div>
              <div className="min-w-0 px-1">
                <h2 className="truncate text-sm font-semibold">{draft.theme.name}</h2>
                {base ? <p className="truncate text-xs text-ink-faint">{m.from(themeName(base))}</p> : null}
              </div>
              <div className="flex gap-1.5">
                <Button size="sm" variant="primary" onClick={() => onOpen(draft.theme)}>
                  <PencilLine /> {m.openDraft}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={m.discardDraft}
                  onClick={() => mcp.discardDraft(draft.id)}
                >
                  <Trash2 /> {m.discardDraft}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
