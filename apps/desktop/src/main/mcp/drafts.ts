import type { ChatTheme } from '@chatto/core';
import { randomUUID } from 'node:crypto';

/** A theme an AI client is working on (#33), kept in memory until saved or discarded. */
export interface McpDraft {
  id: string;
  /** The theme it started from. */
  baseThemeId: string;
  theme: ChatTheme;
  updatedAt: number;
}

/** At most this many drafts; the oldest goes first. */
const MAX_DRAFTS = 10;

/**
 * Drafts live apart from the theme editor the streamer may have open, so an AI never edits under
 * someone's hands: the themes page shows them live, and they become themes only when saved.
 */
export class DraftStore {
  #drafts = new Map<string, McpDraft>();

  constructor(
    private readonly onChange: () => void = () => undefined,
    private readonly now: () => number = () => Date.now(),
  ) {}

  create(base: ChatTheme, name: string): McpDraft {
    const draft: McpDraft = {
      id: `draft-${randomUUID().slice(0, 8)}`,
      baseThemeId: base.id,
      theme: { ...structuredClone(base), id: `draft-theme-${randomUUID()}`, name, builtIn: false, origin: undefined },
      updatedAt: this.now(),
    };
    delete (draft.theme as Partial<ChatTheme>).origin;
    this.#drafts.set(draft.id, draft);
    if (this.#drafts.size > MAX_DRAFTS) this.#drafts.delete(this.#drafts.keys().next().value!);
    this.onChange();
    return draft;
  }

  get(id: string): McpDraft | undefined {
    return this.#drafts.get(id);
  }

  update(id: string, theme: ChatTheme): McpDraft | undefined {
    const draft = this.#drafts.get(id);
    if (!draft) return undefined;
    // Keep the draft's own id: only parameters change.
    const next = { ...draft, theme: { ...theme, id: draft.theme.id }, updatedAt: this.now() };
    this.#drafts.set(id, next);
    this.onChange();
    return next;
  }

  discard(id: string): boolean {
    const removed = this.#drafts.delete(id);
    if (removed) this.onChange();
    return removed;
  }

  list(): McpDraft[] {
    return [...this.#drafts.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  clear(): void {
    if (this.#drafts.size === 0) return;
    this.#drafts.clear();
    this.onChange();
  }
}
