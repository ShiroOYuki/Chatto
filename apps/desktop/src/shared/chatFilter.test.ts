import { linkifyFragments, type ChatMessage, type UserRole } from '@chatto/core';
import { describe, expect, it } from 'vitest';
import {
  chatFilterFromThemes,
  chatFilterMatcher,
  defaultChatFilter,
  filterRuleCount,
  hasLink,
  keywordMatcher,
  normalizeChatFilter,
  type ChatFilterSettings,
} from './chatFilter';

function say(text: string, login = 'viewer', roles: UserRole[] = []): ChatMessage {
  return {
    id: text,
    platform: 'twitch',
    channelId: 'c',
    timestamp: 0,
    author: { id: login, login, displayName: login, badges: [], roles },
    fragments: linkifyFragments([{ type: 'text', text }]),
    text,
    isAction: false,
    highlights: [],
  };
}

const filter = (patch: Partial<ChatFilterSettings>) =>
  chatFilterMatcher({ ...normalizeChatFilter({}), hiddenUsers: [], hiddenPrefixes: [], ...patch });

describe('chatFilterMatcher', () => {
  it('passes everything with no rules', () => {
    expect(filter({})(say('hello https://example.com'))).toBeNull();
  });

  it('hides users, whoever they are', () => {
    const match = filter({ hiddenUsers: ['nightbot'] });
    expect(match(say('hi', 'nightbot', ['moderator']))).toBe('user');
    expect(match(say('hi', 'NightBot'))).toBe('user');
    expect(match(say('hi', 'viewer'))).toBeNull();
  });

  it('hides messages starting with a prefix, after leading spaces', () => {
    const match = filter({ hiddenPrefixes: ['!'] });
    expect(match(say('!uptime'))).toBe('prefix');
    expect(match(say('  !uptime'))).toBe('prefix');
    expect(match(say('wow!'))).toBeNull();
  });

  it('matches keywords anywhere, ignoring case and full/half width', () => {
    const match = filter({ keywords: ['spam', '劇透'] });
    expect(match(say('buy SPAM now'))).toBe('keyword');
    expect(match(say('ｓｐａｍ'))).toBe('keyword');
    expect(match(say('別劇透啦'))).toBe('keyword');
    expect(match(say('hello'))).toBeNull();
  });

  it('lets * stand for anything in a keyword', () => {
    const match = filter({ keywords: ['free*followers'] });
    expect(match(say('get FREE twitch followers here'))).toBe('keyword');
    expect(match(say('freefollowers'))).toBe('keyword');
    expect(match(say('followers for free'))).toBeNull();
  });

  it('hides links except from exempt roles', () => {
    const match = filter({ hideLinks: true, linkExempt: ['moderator', 'vip'] });
    expect(match(say('see https://example.com'))).toBe('link');
    expect(match(say('see bit.ly/abc'))).toBe('link');
    expect(match(say('see https://example.com', 'mod', ['moderator']))).toBeNull();
    expect(match(say('see https://example.com', 'host', ['broadcaster']))).toBeNull();
    expect(match(say('see https://example.com', 'sub', ['subscriber']))).toBe('link');
    expect(filter({ hideLinks: false })(say('https://example.com'))).toBeNull();
  });

  it('checks users first, then prefixes, keywords and links', () => {
    const match = filter({ hiddenUsers: ['bot'], hiddenPrefixes: ['!'], keywords: ['x'], hideLinks: true });
    expect(match(say('!x https://a.com', 'bot'))).toBe('user');
    expect(match(say('!x https://a.com'))).toBe('prefix');
    expect(match(say('x https://a.com'))).toBe('keyword');
  });
});

describe('keywordMatcher', () => {
  it('ignores a keyword that would match everything', () => {
    expect(keywordMatcher('*')).toBeNull();
    expect(keywordMatcher(' * ')).toBeNull();
  });

  it('treats regex characters literally', () => {
    expect(keywordMatcher('a.b')!('axb')).toBe(false);
    expect(keywordMatcher('a.b')!('a.b')).toBe(true);
  });
});

describe('hasLink', () => {
  it('finds links with and without a scheme, not e-mail-like or dotted words', () => {
    expect(hasLink(say('https://example.com/x'))).toBe(true);
    // A message whose platform did not split out the link.
    expect(hasLink({ ...say('x'), text: 'see https://example.com' })).toBe(true);
    expect(hasLink(say('go to example.com now'))).toBe(true);
    expect(hasLink(say('www.example.net'))).toBe(true);
    expect(hasLink(say('me@example.com'))).toBe(false);
    expect(hasLink(say('wait... ok.'))).toBe(false);
    expect(hasLink(say('version 1.2.3'))).toBe(false);
  });
});

describe('normalizeChatFilter', () => {
  it('starts from the defaults and cleans saved lists', () => {
    expect(normalizeChatFilter(undefined)).toEqual(defaultChatFilter());
    expect(
      normalizeChatFilter({
        hiddenUsers: [' @NightBot ', 'nightbot', '', 3 as unknown as string],
        hiddenPrefixes: ['!', ' ! '],
        keywords: [' spam '],
        hideLinks: true,
        linkExempt: ['vip', 'nobody' as never],
      }),
    ).toEqual({
      hiddenUsers: ['nightbot'],
      hiddenPrefixes: ['!'],
      keywords: ['spam'],
      hideLinks: true,
      linkExempt: ['vip'],
    });
  });
});

describe('chatFilterFromThemes', () => {
  it('joins the hidden users and prefixes of the themes in use', () => {
    const result = chatFilterFromThemes([
      { hiddenUsers: ['nightbot', 'moobot'], hiddenPrefixes: ['!'] },
      { hiddenUsers: ['MyBot'], hiddenPrefixes: [] },
      {},
    ]);
    expect(result.hiddenUsers).toEqual(['nightbot', 'moobot', 'mybot']);
    expect(result.hiddenPrefixes).toEqual(['!']);
    expect(result.keywords).toEqual([]);
    expect(result.hideLinks).toBe(false);
  });

  it('keeps an emptied list empty', () => {
    expect(chatFilterFromThemes([{ hiddenUsers: [], hiddenPrefixes: [] }]).hiddenPrefixes).toEqual([]);
  });
});

describe('filterRuleCount', () => {
  it('counts every list item and the link rule', () => {
    expect(filterRuleCount(defaultChatFilter())).toBe(4);
    expect(filterRuleCount({ ...defaultChatFilter(), hideLinks: true, keywords: ['a'] })).toBe(6);
  });
});
