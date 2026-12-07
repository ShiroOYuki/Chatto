import { ROLE_KEYS, type ChatTheme } from '@chatto/core';
import { findEvent } from '@chatto/chat-ui/events';
import { DEFAULT_PINNED, normalizeTheme, resolveEventStyle } from '@chatto/chat-ui/themes';

/**
 * Typed edits of a theme draft for the MCP tools (#33). The AI names a parameter by its dotted
 * path (`message.box.radius`) and gives a value; each change is checked against what the theme
 * already holds there (same kind of value, same tuple length), so a typo or a wrong type is an
 * error the AI can read and fix, never a silently broken theme.
 */
export interface ThemeChange {
  path: string;
  value: unknown;
}

/** Top-level fields the tools may change; identity and provenance stay Chatto's. */
const EDITABLE = new Set([
  'name',
  'base',
  'font',
  'text',
  'list',
  'message',
  'author',
  'body',
  'avatar',
  'badges',
  'timestamp',
  'emote',
  'mention',
  'reply',
  'notice',
  'events',
  'eventText',
  'roles',
  'animation',
  'attention',
  'pinned',
  'options',
  'customCss',
]);

/** Optional role fields a theme may not hold yet, with the kind of value they take. */
const ROLE_FIELDS: Record<string, 'string' | 'image'> = {
  nameColor: 'string',
  nameBackground: 'string',
  surfaceBackground: 'string',
  borderColor: 'string',
  frame: 'image',
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Keys that reach an object's prototype; never valid in a theme. */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function hasForbiddenKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasForbiddenKey);
  if (!isObject(value)) return false;
  return Object.keys(value).some((key) => FORBIDDEN_KEYS.has(key) || hasForbiddenKey(value[key]));
}

function walk(value: unknown, keys: string[]): unknown {
  let current = value;
  for (const key of keys) {
    if (!isObject(current) || !Object.hasOwn(current, key)) return undefined;
    current = current[key];
  }
  return current;
}

/** What may sit at a path: the current value, or a template for parts the theme may not hold yet. */
function template(theme: ChatTheme, keys: string[]): unknown {
  const [top, key, ...rest] = keys;
  if (top === 'pinned') return walk(theme.pinned ?? DEFAULT_PINNED, keys.slice(1));
  if (top === 'events' && key !== undefined) {
    if (!findEvent(key)) return undefined;
    const override = theme.events[key] ?? { linked: true, style: resolveEventStyle(theme, key) };
    return walk(override, rest);
  }
  if (top === 'eventText' && key !== undefined) return rest.length === 0 && findEvent(key) ? '' : undefined;
  if (top === 'roles' && key !== undefined) {
    if (!(ROLE_KEYS as readonly string[]).includes(key)) return undefined;
    const role = (theme.roles[key as (typeof ROLE_KEYS)[number]] ?? {}) as Record<string, unknown>;
    if (rest.length === 0)
      return Object.fromEntries(Object.keys(ROLE_FIELDS).map((field) => [field, role[field] ?? null]));
    const field = rest[0]!;
    if (!ROLE_FIELDS[field]) return undefined;
    if (rest.length === 1) return role[field] ?? (ROLE_FIELDS[field] === 'string' ? '' : null);
    return walk(role[field], rest.slice(1));
  }
  if (top === 'attention' && key === 'labels') {
    if (rest.length === 0) return theme.attention.labels ?? {};
    return rest.length === 1 ? '' : undefined;
  }
  return walk(theme, keys);
}

/** Why `value` cannot replace `expected`, or null when it fits. */
function mismatch(expected: unknown, value: unknown): string | null {
  if (expected === null)
    return value === null || isObject(value) || typeof value === 'string' ? null : 'expected an object or null';
  if (Array.isArray(expected)) {
    if (!Array.isArray(value)) return `expected an array of ${expected.length}`;
    if (value.length !== expected.length) return `expected ${expected.length} items, got ${value.length}`;
    for (const [index, item] of value.entries()) {
      const problem = mismatch(expected[index], item);
      if (problem) return `item ${index}: ${problem}`;
    }
    return null;
  }
  if (isObject(expected)) {
    if (!isObject(value)) return 'expected an object';
    // An empty template (labels, a role without styles) takes any keys; normalizing cleans them.
    if (Object.keys(expected).length === 0) return null;
    for (const [key, item] of Object.entries(value)) {
      if (!Object.hasOwn(expected, key)) return `unknown key "${key}"`;
      const problem = mismatch(expected[key], item);
      if (problem) return `${key}: ${problem}`;
    }
    return null;
  }
  if (typeof expected === 'number') {
    return typeof value === 'number' && Number.isFinite(value) ? null : 'expected a number';
  }
  if (typeof expected === 'string') return typeof value === 'string' ? null : 'expected a string';
  if (typeof expected === 'boolean') return typeof value === 'boolean' ? null : 'expected true or false';
  return 'not editable';
}

function setAt(target: Record<string, unknown>, keys: string[], value: unknown): void {
  let current = target;
  for (const key of keys.slice(0, -1)) {
    if (!isObject(current[key])) current[key] = {};
    current = current[key] as Record<string, unknown>;
  }
  const last = keys.at(-1)!;
  current[last] = isObject(value) && isObject(current[last]) ? { ...current[last], ...value } : value;
}

/**
 * Applies changes in order; a change that does not fit is skipped and reported. The result is
 * normalized like any stored theme, so ranges and images are cleaned the same way.
 */
export function applyThemeChanges(theme: ChatTheme, changes: ThemeChange[]): { theme: ChatTheme; errors: string[] } {
  const draft = structuredClone(theme) as unknown as Record<string, unknown>;
  const errors: string[] = [];
  for (const { path, value } of changes) {
    const keys = path.split('.').filter(Boolean);
    if (
      !keys.length ||
      !EDITABLE.has(keys[0]!) ||
      keys.some((key) => FORBIDDEN_KEYS.has(key)) ||
      hasForbiddenKey(value)
    ) {
      errors.push(`${path}: not a theme parameter that can be changed`);
      continue;
    }
    const current = draft as unknown as ChatTheme;
    const expected = template(current, keys);
    if (expected === undefined) {
      errors.push(`${path}: unknown parameter (see the chatto://reference/theme-defaults resource)`);
      continue;
    }
    const problem = mismatch(expected, value);
    if (problem) {
      errors.push(`${path}: ${problem}`);
      continue;
    }
    // An event style edited on its own stops following the generic event style.
    if (keys[0] === 'events' && keys[1]) {
      const events = draft.events as ChatTheme['events'];
      const key = keys[1];
      events[key] ??= { linked: true, style: resolveEventStyle(current, key) };
      if (keys[2] === 'style') events[key]!.linked = false;
    }
    if (keys[0] === 'pinned' && !draft.pinned) draft.pinned = structuredClone(DEFAULT_PINNED);
    if (keys[0] === 'roles' && keys[1]) {
      const roles = draft.roles as Record<string, unknown>;
      roles[keys[1]] ??= {};
    }
    try {
      setAt(draft, keys, structuredClone(value));
    } catch (error) {
      errors.push(`${path}: ${String(error)}`);
    }
  }
  try {
    return { theme: normalizeTheme(draft), errors };
  } catch (error) {
    return { theme, errors: [...errors, `the result is not a valid theme: ${String(error)}`] };
  }
}
