import type { ChatMessage, ChatThemeOptions, UserRole } from '@chatto/core';

/**
 * The global chat filter (#51): which chat messages never reach the overlays and OBS. One set
 * of rules for every output; the control panel still lists filtered messages, dimmed. Only
 * chat messages are filtered (cheers included); notices and the messages they carry (a resub
 * message, an announcement) always pass.
 */
export interface ChatFilterSettings {
  /** Lowercase logins, without `@`. */
  hiddenUsers: string[];
  /** Messages starting with one of these (e.g. `!` commands). */
  hiddenPrefixes: string[];
  /** Hide a message containing one of these; case and full/half width do not matter, `*` matches anything. */
  keywords: string[];
  hideLinks: boolean;
  /** Who may still post links while `hideLinks` is on. */
  linkExempt: LinkExemption[];
}

/** `moderator` covers the broadcaster too; `subscriber` covers founders. */
export type LinkExemption = 'moderator' | 'vip' | 'subscriber';
export const LINK_EXEMPTIONS: readonly LinkExemption[] = ['moderator', 'vip', 'subscriber'];

const EXEMPT_ROLES: Record<LinkExemption, UserRole[]> = {
  moderator: ['broadcaster', 'moderator'],
  vip: ['vip'],
  subscriber: ['subscriber', 'founder'],
};

/** Why a message was filtered, in the order the rules are checked. */
export type FilterReason = 'user' | 'prefix' | 'keyword' | 'link';

/** Common chat bots, offered in one click. */
export const KNOWN_BOTS = [
  'nightbot',
  'streamelements',
  'moobot',
  'fossabot',
  'wizebot',
  'streamlabs',
  'sery_bot',
  'soundalerts',
  'kofistreambot',
];

export const PREFIX_SUGGESTIONS = ['!', '?', '~', '$'];

/** What a new install hides: the same as every theme did before the filter became global. */
export function defaultChatFilter(): ChatFilterSettings {
  return {
    hiddenUsers: ['nightbot', 'streamelements', 'moobot'],
    hiddenPrefixes: ['!'],
    keywords: [],
    hideLinks: false,
    linkExempt: ['moderator', 'vip', 'subscriber'],
  };
}

export const cleanLogin = (text: string): string => text.trim().toLowerCase().replace(/^@/, '');

function strings(raw: unknown, clean: (text: string) => string): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const value = clean(item);
    if (value && !out.includes(value)) out.push(value);
  }
  return out;
}

export function normalizeChatFilter(raw: Partial<ChatFilterSettings> | undefined): ChatFilterSettings {
  const base = defaultChatFilter();
  if (!raw || typeof raw !== 'object') return base;
  return {
    hiddenUsers: strings(raw.hiddenUsers, cleanLogin),
    hiddenPrefixes: strings(raw.hiddenPrefixes, (text) => text.trim()),
    keywords: strings(raw.keywords, (text) => text.trim()),
    hideLinks: raw.hideLinks === true,
    linkExempt: Array.isArray(raw.linkExempt)
      ? LINK_EXEMPTIONS.filter((item) => raw.linkExempt!.includes(item))
      : base.linkExempt,
  };
}

/**
 * The filter for someone upgrading from theme-level rules: the hidden users and prefixes of the
 * themes their outputs use, together, so the stream looks the same as before.
 */
export function chatFilterFromThemes(options: Partial<Pick<ChatThemeOptions, 'hiddenUsers' | 'hiddenPrefixes'>>[]) {
  return normalizeChatFilter({
    ...defaultChatFilter(),
    hiddenUsers: options.flatMap((item) => (Array.isArray(item.hiddenUsers) ? item.hiddenUsers : [])),
    hiddenPrefixes: options.flatMap((item) => (Array.isArray(item.hiddenPrefixes) ? item.hiddenPrefixes : [])),
  });
}

/** Case, full/half width and compatibility forms do not matter when matching keywords. */
const fold = (text: string): string => text.normalize('NFKC').toLowerCase();

/** A keyword as a test on folded text; null for one that would match everything (only `*`). */
export function keywordMatcher(keyword: string): ((folded: string) => boolean) | null {
  const parts = fold(keyword).split('*');
  if (parts.every((part) => !part.trim())) return null;
  if (parts.length === 1) return (folded) => folded.includes(parts[0]!);
  const escaped = parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(escaped.join('[\\s\\S]*'), 'u');
  return (folded) => pattern.test(folded);
}

// Bare domains spammers post without a scheme ("bit.ly/x", "example.com"); `https://` links
// are already link fragments.
const BARE_DOMAIN =
  /(?:^|[^\w@./-])(?:[a-z0-9-]+\.)+(?:com|net|org|tv|gg|io|ly|me|co|cc|xyz|ru|link|app|shop|store|site|online|live|to)(?:\/\S*)?(?=$|[^\w.-])/i;

export function hasLink(message: ChatMessage): boolean {
  return (
    message.fragments.some((fragment) => fragment.type === 'link') ||
    /\bhttps?:\/\/\S/i.test(message.text) ||
    BARE_DOMAIN.test(message.text)
  );
}

/** A function telling why a message is filtered, or null when it passes. Build it once per settings. */
export function chatFilterMatcher(settings: ChatFilterSettings): (message: ChatMessage) => FilterReason | null {
  const users = new Set(settings.hiddenUsers);
  const prefixes = settings.hiddenPrefixes.filter(Boolean);
  const keywords = settings.keywords.map(keywordMatcher).filter((test) => test !== null);
  const exempt = new Set(settings.linkExempt.flatMap((item) => EXEMPT_ROLES[item]));
  return (message) => {
    if (users.has(message.author.login.toLowerCase())) return 'user';
    const text = message.text.trimStart();
    if (prefixes.some((prefix) => text.startsWith(prefix))) return 'prefix';
    if (keywords.length) {
      const folded = fold(message.text);
      if (keywords.some((test) => test(folded))) return 'keyword';
    }
    if (settings.hideLinks && !message.author.roles.some((role) => exempt.has(role)) && hasLink(message)) {
      return 'link';
    }
    return null;
  };
}

/** How many rules are on, for the chat page's filter button. */
export function filterRuleCount(settings: ChatFilterSettings): number {
  return (
    settings.hiddenUsers.length +
    settings.hiddenPrefixes.length +
    settings.keywords.length +
    (settings.hideLinks ? 1 : 0)
  );
}
