import { applyEmoteTable, type ChatEvent, type Emote, type ImageSet, type MessageFragment } from '@chatto/core';

/**
 * Third-party emotes (#50): 7TV, BetterTTV and FrankerFaceZ. Twitch sends these as plain words;
 * Chatto looks up each word in the services' global and channel lists and turns matches into
 * emote fragments before an event reaches the outputs. Images load straight from each
 * service's CDN; Chatto stores only the lists.
 */

export const EMOTE_SERVICES = ['7tv', 'bttv', 'ffz'] as const;
export type EmoteService = (typeof EMOTE_SERVICES)[number];

/** Which services are on; all of them by default. */
export type EmoteServiceSettings = Record<EmoteService, boolean>;

export const defaultEmoteServices = (): EmoteServiceSettings => ({ '7tv': true, bttv: true, ffz: true });

export function normalizeEmoteServices(raw: unknown): EmoteServiceSettings {
  const base = defaultEmoteServices();
  if (!raw || typeof raw !== 'object') return base;
  const source = raw as Record<string, unknown>;
  for (const service of EMOTE_SERVICES) if (typeof source[service] === 'boolean') base[service] = source[service];
  return base;
}

/** One list to fetch: a service's global emotes, or a channel's. */
export interface EmoteList {
  service: EmoteService;
  scope: 'global' | 'channel';
  url: string;
  parse: (raw: unknown) => Emote[];
}

/** The lists for a Twitch channel (by its user id), in increasing priority. */
export function emoteLists(twitchUserId: string, services: EmoteServiceSettings): EmoteList[] {
  const id = encodeURIComponent(twitchUserId);
  const lists: EmoteList[] = [
    { service: 'ffz', scope: 'global', url: 'https://api.frankerfacez.com/v1/set/global', parse: parseFfzGlobal },
    { service: 'bttv', scope: 'global', url: 'https://api.betterttv.net/3/cached/emotes/global', parse: parseBttvList },
    { service: '7tv', scope: 'global', url: 'https://7tv.io/v3/emote-sets/global', parse: parse7tvSet },
    { service: 'ffz', scope: 'channel', url: `https://api.frankerfacez.com/v1/room/id/${id}`, parse: parseFfzRoom },
    {
      service: 'bttv',
      scope: 'channel',
      url: `https://api.betterttv.net/3/cached/users/twitch/${id}`,
      parse: parseBttvUser,
    },
    { service: '7tv', scope: 'channel', url: `https://7tv.io/v3/users/twitch/${id}`, parse: parse7tvUser },
  ];
  return lists.filter((list) => services[list.service]);
}

// ---------- parsing (each service's JSON → Emote) ----------

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
/** Emote names are single words; anything else could never match and is dropped. */
const validName = (name: string) => name.length > 0 && name.length <= 100 && !/\s/.test(name);
const https = (url: string) => (url.startsWith('//') ? `https:${url}` : url);
const httpsOnly = (url: string) => /^https:\/\//.test(url);

/** 7TV: an emote set (`/emote-sets/global`, or the `emote_set` of a user). Active flag bit 0 = zero-width. */
export function parse7tvSet(raw: unknown): Emote[] {
  if (!isObject(raw)) return [];
  return array(raw.emotes).flatMap((item): Emote[] => {
    if (!isObject(item) || !isObject(item.data) || !isObject(item.data.host)) return [];
    const name = text(item.name);
    const host = https(text(item.data.host.url));
    if (!validName(name) || !httpsOnly(host)) return [];
    const files = new Set(array(item.data.host.files).map((file) => (isObject(file) ? text(file.name) : '')));
    const size = (n: number) => (files.size === 0 || files.has(`${n}x.webp`) ? `${host}/${n}x.webp` : undefined);
    const image: ImageSet = { x1: `${host}/1x.webp`, ...pick({ x2: size(2), x4: size(4) }) };
    const flags = typeof item.flags === 'number' ? item.flags : 0;
    return [
      {
        id: text(item.id) || name,
        name,
        source: '7tv',
        image,
        ...(item.data.animated === true ? { animated: true } : {}),
        ...((flags & 1) !== 0 ? { zeroWidth: true } : {}),
      },
    ];
  });
}

export const parse7tvUser = (raw: unknown): Emote[] => (isObject(raw) ? parse7tvSet(raw.emote_set) : []);

/** BetterTTV's overlay ("zero-width") emotes, which its API does not flag. */
const BTTV_ZERO_WIDTH = new Set([
  'SoSnowy',
  'IceCold',
  'SantaHat',
  'TopHat',
  'ReinDeer',
  'CandyCane',
  'cvMask',
  'cvHazmat',
]);

/** BetterTTV: a list of `{ id, code, animated }`. */
export function parseBttvList(raw: unknown): Emote[] {
  return array(raw).flatMap((item): Emote[] => {
    if (!isObject(item)) return [];
    const id = text(item.id);
    const name = text(item.code);
    if (!/^[\w-]+$/.test(id) || !validName(name)) return [];
    const base = `https://cdn.betterttv.net/emote/${id}`;
    return [
      {
        id,
        name,
        source: 'bttv',
        image: { x1: `${base}/1x`, x2: `${base}/2x`, x4: `${base}/3x` },
        ...(item.animated === true ? { animated: true } : {}),
        ...(BTTV_ZERO_WIDTH.has(name) ? { zeroWidth: true } : {}),
      },
    ];
  });
}

/** BetterTTV channel: its own emotes and the ones it shares from others. */
export const parseBttvUser = (raw: unknown): Emote[] =>
  isObject(raw) ? [...parseBttvList(raw.channelEmotes), ...parseBttvList(raw.sharedEmotes)] : [];

/** FrankerFaceZ: the emoticons of the given sets (animated images preferred). */
function parseFfzSets(sets: unknown, ids: string[] | null): Emote[] {
  if (!isObject(sets)) return [];
  const keys = ids ?? Object.keys(sets);
  return keys.flatMap((key) => {
    const set = sets[key];
    if (!isObject(set)) return [];
    return array(set.emoticons).flatMap((item): Emote[] => {
      if (!isObject(item)) return [];
      const name = text(item.name);
      const animated = isObject(item.animated) ? item.animated : null;
      const urls = animated ?? (isObject(item.urls) ? item.urls : null);
      const x1 = urls ? https(text(urls['1'])) : '';
      if (!validName(name) || !httpsOnly(x1)) return [];
      const size = (key: string) => {
        const url = urls ? https(text(urls[key])) : '';
        return httpsOnly(url) ? url : undefined;
      };
      return [
        {
          id: String(item.id ?? name),
          name,
          source: 'ffz',
          image: { x1, ...pick({ x2: size('2'), x4: size('4') }) },
          ...(animated ? { animated: true } : {}),
        },
      ];
    });
  });
}

/** FrankerFaceZ global: only its default sets (the rest belong to add-ons). */
export function parseFfzGlobal(raw: unknown): Emote[] {
  if (!isObject(raw)) return [];
  const ids = array(raw.default_sets).map(String);
  return parseFfzSets(raw.sets, ids);
}

export const parseFfzRoom = (raw: unknown): Emote[] => (isObject(raw) ? parseFfzSets(raw.sets, null) : []);

function pick<T extends Record<string, string | undefined>>(value: T): Partial<Record<keyof T, string>> {
  return Object.fromEntries(Object.entries(value).filter(([, url]) => url)) as Partial<Record<keyof T, string>>;
}

// ---------- applying ----------

/** A lookup table from lists in increasing priority: a channel's emotes beat global ones. */
export function emoteTable(lists: Emote[][]): Map<string, Emote> {
  const table = new Map<string, Emote>();
  for (const emotes of lists) for (const emote of emotes) table.set(emote.name, emote);
  return table;
}

/**
 * Turns words that are third-party emotes into emote fragments. Only whole words separated
 * by spaces match, case-sensitively, as on the services' own extensions (`KEKW,` stays text).
 */
export function applyThirdPartyEmotes(
  fragments: MessageFragment[],
  table: ReadonlyMap<string, Emote>,
): MessageFragment[] {
  if (table.size === 0 || !fragments.some((fragment) => fragment.type === 'text')) return fragments;
  return applyEmoteTable(fragments, (word) => table.get(word));
}

/** The same event with third-party emotes in its chat text; untouched when nothing matches. */
export function withThirdPartyEmotes(event: ChatEvent, table: ReadonlyMap<string, Emote>): ChatEvent {
  if (table.size === 0) return event;
  if (event.type === 'message') {
    const fragments = applyThirdPartyEmotes(event.message.fragments, table);
    return fragments === event.message.fragments || sameFragments(fragments, event.message.fragments)
      ? event
      : { ...event, message: { ...event.message, fragments } };
  }
  if (event.type === 'notice' && event.notice.fragments.length > 0) {
    const fragments = applyThirdPartyEmotes(event.notice.fragments, table);
    return sameFragments(fragments, event.notice.fragments)
      ? event
      : { ...event, notice: { ...event.notice, fragments } };
  }
  return event;
}

const sameFragments = (a: MessageFragment[], b: MessageFragment[]) =>
  a.length === b.length &&
  a.every((fragment, index) => fragment.type === b[index]!.type && fragment.text === b[index]!.text);
