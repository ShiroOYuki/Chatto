import type { Emote } from '@chatto/core';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { emoteLists, emoteTable, type EmoteList, type EmoteServiceSettings } from '../shared/thirdPartyEmotes';
import type { EmoteCounts } from '../shared/ipc';

/** A fetched list is used without asking again for this long. */
export const EMOTE_CACHE_MS = 6 * 60 * 60 * 1000;
/** Each request gives up after this long; chat never waits for it. */
const FETCH_TIMEOUT_MS = 10_000;

interface CachedList {
  fetchedAt: number;
  emotes: Emote[];
}

export interface ThirdPartyEmotesOptions {
  /** GETs JSON; rejects on network errors and non-OK answers. A 404 (channel not on the service) resolves to null. */
  fetchJson(url: string): Promise<unknown>;
  /** Folder for the lists on disk, so a restart or a dead connection still has them. */
  cacheDir?: string;
  now?: () => number;
}

/**
 * The third-party emote lists of the connected channel (#50), kept in memory and on disk.
 * A list that fails to load (service down, channel not on it) is simply left out: chat works
 * the same, those words stay text.
 */
export class ThirdPartyEmotes {
  #table = new Map<string, Emote>();
  #counts: EmoteCounts = {};
  #generation = 0;

  constructor(private readonly options: ThirdPartyEmotesOptions) {}

  get table(): ReadonlyMap<string, Emote> {
    return this.#table;
  }

  get counts(): EmoteCounts {
    return this.#counts;
  }

  clear(): void {
    this.#generation += 1;
    this.#table = new Map();
    this.#counts = {};
  }

  /** Loads every enabled list for a Twitch channel; a newer call wins over one still running. */
  async load(twitchUserId: string, services: EmoteServiceSettings): Promise<void> {
    const generation = ++this.#generation;
    const lists = emoteLists(twitchUserId, services);
    const results = await Promise.all(lists.map((list) => this.#list(list)));
    if (generation !== this.#generation) return;
    const counts: EmoteCounts = {};
    lists.forEach((list, index) => {
      counts[list.service] = (counts[list.service] ?? 0) + results[index]!.length;
    });
    this.#table = emoteTable(results);
    this.#counts = counts;
  }

  async #list(list: EmoteList): Promise<Emote[]> {
    const now = this.options.now?.() ?? Date.now();
    const cached = this.#readCache(list.url);
    if (cached && now - cached.fetchedAt < EMOTE_CACHE_MS) return cached.emotes;
    try {
      const raw = await this.options.fetchJson(list.url);
      const emotes = raw === null ? [] : list.parse(raw);
      this.#writeCache(list.url, { fetchedAt: now, emotes });
      return emotes;
    } catch {
      // Offline or the service is down: an old list is better than none.
      return cached?.emotes ?? [];
    }
  }

  #cacheFile(url: string): string | null {
    const { cacheDir } = this.options;
    return cacheDir ? join(cacheDir, `${createHash('sha256').update(url).digest('hex').slice(0, 32)}.json`) : null;
  }

  #readCache(url: string): CachedList | null {
    const file = this.#cacheFile(url);
    if (!file) return null;
    try {
      const data = JSON.parse(readFileSync(file, 'utf8')) as CachedList;
      return typeof data.fetchedAt === 'number' && Array.isArray(data.emotes) ? data : null;
    } catch {
      return null;
    }
  }

  #writeCache(url: string, data: CachedList): void {
    const file = this.#cacheFile(url);
    if (!file) return;
    try {
      mkdirSync(this.options.cacheDir!, { recursive: true });
      writeFileSync(file, JSON.stringify(data));
    } catch {
      // A cache that cannot be written only means fetching again next time.
    }
  }
}

/** `fetchJson` for Electron's main process (Node fetch), with a timeout. */
export async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
