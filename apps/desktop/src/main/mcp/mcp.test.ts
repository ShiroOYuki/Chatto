import { PRESET_THEMES } from '@chatto/chat-ui/themes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Confirmations } from './confirmations';
import { applyThemeChanges } from './draft-changes';
import { isLocalFilePath } from './server';

const base = PRESET_THEMES[0]!;

describe('applyThemeChanges', () => {
  it('sets parameters by path and normalizes the result', () => {
    const { theme, errors } = applyThemeChanges(base, [
      { path: 'message.box.radius', value: [12, 12, 12, 12] },
      { path: 'font.size', value: 18 },
      { path: 'customCss', value: '.chatto-author { color: red; }' },
      { path: 'name', value: 'Mine' },
    ]);
    expect(errors).toEqual([]);
    expect(theme.message.box.radius).toEqual([12, 12, 12, 12]);
    expect(theme.font.size).toBe(18);
    expect(theme.customCss).toContain('color: red');
    expect(theme.name).toBe('Mine');
  });

  it('reports unknown paths, wrong types and wrong tuple lengths, and keeps the rest', () => {
    const { theme, errors } = applyThemeChanges(base, [
      { path: 'message.box.radiu', value: 4 },
      { path: 'font.size', value: '18px' },
      { path: 'message.box.padding', value: [1, 2] },
      { path: 'id', value: 'hijack' },
      { path: 'origin', value: {} },
      { path: 'font.weight', value: 700 },
    ]);
    expect(errors).toHaveLength(5);
    expect(errors.join('\n')).toMatch(/radiu: unknown parameter/);
    expect(errors.join('\n')).toMatch(/font\.size: expected a number/);
    expect(errors.join('\n')).toMatch(/expected 4 items, got 2/);
    expect(theme.id).toBe(base.id);
    expect(theme.font.weight).toBe(700);
  });

  it('edits an event on its own, unlinking it from the generic style, and only known events', () => {
    const { theme, errors } = applyThemeChanges(base, [
      { path: 'events.twitch:cheer.style.accentColor', value: '#ff0000' },
      { path: 'events.twitch:nope.style.accentColor', value: '#ff0000' },
    ]);
    expect(errors).toHaveLength(1);
    expect(theme.events['twitch:cheer']).toMatchObject({ linked: false, style: { accentColor: '#ff0000' } });
  });

  it('adds role styles, pinned styles and per-language labels the theme did not have', () => {
    const { theme, errors } = applyThemeChanges(base, [
      { path: 'roles.vip.nameColor', value: '#E040FB' },
      { path: 'pinned.position', value: 'bottom' },
      { path: 'attention.labels.en', value: 'New!' },
      { path: 'roles.nobody.nameColor', value: '#fff' },
    ]);
    expect(errors).toHaveLength(1);
    expect(theme.roles.vip?.nameColor).toBe('#E040FB');
    expect(theme.pinned?.position).toBe('bottom');
    expect(theme.attention.labels?.en).toBe('New!');
  });
});

describe('Confirmations', () => {
  afterEach(() => vi.useRealTimers());

  it('runs the action only when the streamer approves, one question at a time', async () => {
    const onChange = vi.fn();
    const questions = new Confirmations<string, { approved: boolean }, number>(onChange);
    const first = questions.ask('delete a', () => 1, 10_000);
    const second = questions.ask('delete b', () => 2, 10_000);
    expect(questions.current()?.question).toBe('delete a');
    questions.answer(first.id, { approved: true });
    expect(await first.outcome).toEqual({ status: 'done', result: 1 });
    expect(questions.current()?.question).toBe('delete b');
    questions.answer(second.id, { approved: false });
    expect(await second.outcome).toEqual({ status: 'declined' });
    expect(questions.current()).toBeNull();
    expect(onChange).toHaveBeenCalled();
  });

  it('answers pending after the wait, and still acts on a later approval', async () => {
    vi.useFakeTimers();
    const run = vi.fn(() => 'deleted');
    const questions = new Confirmations<string, { approved: boolean }, string>();
    const { id, outcome } = questions.ask('delete', run, 1000);
    vi.advanceTimersByTime(1000);
    expect(await outcome).toEqual({ status: 'pending' });
    expect(questions.status(id)).toEqual({ status: 'pending' });
    questions.answer(id, { approved: true });
    expect(run).toHaveBeenCalled();
    expect(questions.status(id)).toEqual({ status: 'done', result: 'deleted' });
    expect(questions.status('other')).toEqual({ status: 'unknown' });
  });

  it('declines everything open when MCP is turned off', async () => {
    const questions = new Confirmations<string, { approved: boolean }, string>();
    const { outcome } = questions.ask('delete', () => 'x', 10_000);
    questions.declineAll();
    expect(await outcome).toEqual({ status: 'declined' });
  });
});

describe('MCP inputs that reach for more', () => {
  it('refuses paths and values with prototype keys, leaving the theme as it was', () => {
    const { theme, errors } = applyThemeChanges(base, [
      { path: 'message.__proto__', value: { polluted: true } },
      { path: 'message.constructor', value: {} },
      { path: 'message.box', value: JSON.parse('{"__proto__": {"polluted": true}}') },
    ]);
    expect(errors).toHaveLength(3);
    expect(theme.message).toEqual(base.message);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('accepts files on local drives only', () => {
    expect(isLocalFilePath('C:\\Users\\ciel\\a.chattotheme')).toBe(true);
    expect(isLocalFilePath('D:/themes/a.chattotheme')).toBe(true);
    expect(isLocalFilePath('\\\\attacker\\share\\a.chattotheme')).toBe(false);
    expect(isLocalFilePath('\\\\?\\C:\\a.chattotheme')).toBe(false);
    expect(isLocalFilePath('C:\\a.txt:stream.chattotheme')).toBe(false);
    expect(isLocalFilePath('C:\\a\\\\b.chattotheme')).toBe(false);
    expect(isLocalFilePath('relative.chattotheme')).toBe(false);
  });
});
