import type { ChatEvent, ChatTheme } from '@chatto/core';
import { act, render, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatView } from './ChatView';
import type { FeedItem } from './feed';
import { createSpecimenEvents } from './mock';
import { MOCK_USERS, mockMessage } from './mockData';
import { PRESET_THEMES, getPresetTheme } from './themes';
import { useChatFeed } from './useChatFeed';

const theme = (patch: (draft: ChatTheme) => void = () => undefined): ChatTheme => {
  const draft = structuredClone(getPresetTheme('matcha-glass')!);
  patch(draft);
  return draft;
};

const toItems = (events: ChatEvent[]): FeedItem[] =>
  events.flatMap((event, index): FeedItem[] => {
    if (event.type === 'message') return [{ kind: 'message', key: `m${index}`, receivedAt: 0, message: event.message }];
    if (event.type === 'notice') return [{ kind: 'notice', key: `n${index}`, receivedAt: 0, notice: event.notice }];
    return [];
  });

const message = (text: string, author = MOCK_USERS[1]!) =>
  ({ type: 'message', message: mockMessage(author, [{ type: 'text', text }]) }) as const;

describe('ChatView', () => {
  it('renders every specimen part with the public chatto-* classes', () => {
    const { container } = render(<ChatView theme={theme()} items={toItems(createSpecimenEvents())} />);
    for (const className of [
      'chatto-root',
      'chatto-list',
      'chatto-message',
      'chatto-notice',
      'chatto-author',
      'chatto-body',
      'chatto-badges',
      'chatto-emote',
      'chatto-mention',
      'chatto-link',
      'chatto-reply',
      'chatto-event-title',
    ]) {
      expect(container.querySelector(`.${className}`), className).not.toBeNull();
    }
  });

  it('exposes roles, events and actions as data attributes', () => {
    const { container } = render(<ChatView theme={theme()} items={toItems(createSpecimenEvents())} />);
    expect(container.querySelector('.chatto-message[data-roles~="broadcaster"]')).not.toBeNull();
    expect(container.querySelector('.chatto-message[data-action]')).not.toBeNull();
    expect(container.querySelector('.chatto-message[data-highlight~="first-message"]')).not.toBeNull();
    expect(container.querySelector('[data-event="twitch:cheer"]')).not.toBeNull();
    const root = container.querySelector('.chatto-root')!;
    expect(root.getAttribute('data-theme-id')).toBe('matcha-glass');
  });

  it('marks the root with the chat language, so custom CSS can use :lang()', () => {
    const { container, rerender } = render(<ChatView theme={theme()} items={[]} locale="en" />);
    const root = container.querySelector('.chatto-root')!;
    expect(root.getAttribute('lang')).toBe('en');
    expect(root.matches(':lang(zh)')).toBe(false);
    rerender(<ChatView theme={theme()} items={[]} locale="zh-TW" />);
    expect(root.getAttribute('lang')).toBe('zh-TW');
    expect(root.matches(':lang(zh)')).toBe(true);
  });

  it('every preset renders the specimen without throwing', () => {
    for (const preset of PRESET_THEMES) {
      const { unmount, container } = render(<ChatView theme={preset} items={toItems(createSpecimenEvents())} />);
      expect(container.querySelectorAll('.chatto-message').length).toBeGreaterThan(0);
      unmount();
    }
  });

  it('renders chat text as text, never as markup', () => {
    const { container } = render(
      <ChatView theme={theme()} items={toItems([message('<img src=x onerror=alert(1)><b>bold</b>')])} />,
    );
    expect(container.querySelector('.chatto-body img')).toBeNull();
    expect(container.querySelector('.chatto-body b')).toBeNull();
    expect(container.querySelector('.chatto-body')!.textContent).toBe('<img src=x onerror=alert(1)><b>bold</b>');
  });

  it('passes the user colour through a CSS variable', () => {
    const { container } = render(<ChatView theme={theme()} items={toItems([message('hi')])} />);
    const author = container.querySelector<HTMLElement>('.chatto-author')!;
    expect(author.style.getPropertyValue('--chatto-user-color')).toBe(MOCK_USERS[1]!.color);
  });

  it('hides avatars, timestamps and badges when the theme turns them off', () => {
    const items = toItems([message('hi', MOCK_USERS[0]!)]);
    const shown = render(
      <ChatView
        theme={theme((t) => {
          t.avatar.show = true;
          t.timestamp.show = true;
          t.badges.show = true;
        })}
        items={items}
      />,
    );
    expect(shown.container.querySelector('.chatto-avatar')).not.toBeNull();
    expect(shown.container.querySelector('.chatto-time')).not.toBeNull();
    expect(shown.container.querySelector('.chatto-badges')).not.toBeNull();
    shown.unmount();

    const hidden = render(
      <ChatView
        theme={theme((t) => {
          t.avatar.show = false;
          t.timestamp.show = false;
          t.badges.show = false;
        })}
        items={items}
      />,
    );
    expect(hidden.container.querySelector('.chatto-avatar')).toBeNull();
    expect(hidden.container.querySelector('.chatto-time')).toBeNull();
    expect(hidden.container.querySelector('.chatto-badges')).toBeNull();
  });

  it('puts the newest message first for top-down lists', () => {
    const items = toItems([message('first'), message('second')]);
    const { container } = render(
      <ChatView
        theme={theme((t) => {
          t.list.direction = 'top-down';
        })}
        items={items}
      />,
    );
    const bodies = [...container.querySelectorAll('.chatto-body')].map((node) => node.textContent);
    expect(bodies).toEqual(['second', 'first']);
  });

  it('scopes custom CSS to its own root so two views do not leak into each other', () => {
    const custom = theme((t) => {
      t.customCss = '.chatto-author { color: red; }';
    });
    const { container } = render(
      <>
        <ChatView theme={custom} items={[]} />
        <ChatView theme={theme()} items={[]} />
      </>,
    );
    const [first, second] = [...container.querySelectorAll<HTMLElement>('.chatto-root')];
    const css = first!.querySelector('style')!.textContent!;
    expect(css).toContain(`[data-chatto-id="${first!.dataset.chattoId}"]`);
    expect(css).toContain('color: red');
    expect(second!.querySelector('style')?.textContent ?? '').not.toContain('color: red');
  });

  it('a blank theme emits no generated styles, only the custom CSS', () => {
    const blank = { ...theme(), base: 'blank' as const, customCss: '' };
    const { container } = render(<ChatView theme={blank} items={toItems([message('hi')])} />);
    expect(container.querySelector('style')).toBeNull();
    expect(container.querySelector('.chatto-message')).not.toBeNull();
  });
});

describe('useChatFeed', () => {
  afterEach(() => vi.useRealTimers());

  it('removes deleted, cleared and banned messages from the screen immediately', () => {
    const options = theme().options;
    const { result } = renderHook(() => useChatFeed(options));
    const a = message('a', MOCK_USERS[1]!);
    const b = message('b', MOCK_USERS[2]!);
    const c = message('c', MOCK_USERS[2]!);

    act(() => [a, b, c].forEach((event) => result.current.push(event)));
    expect(result.current.items).toHaveLength(3);

    act(() =>
      result.current.push({ type: 'message-deleted', platform: 'twitch', channelId: '1', messageId: a.message.id }),
    );
    expect(result.current.items.map((item) => item.kind === 'message' && item.message.text)).toEqual(['b', 'c']);

    act(() =>
      result.current.push({ type: 'user-cleared', platform: 'twitch', channelId: '1', userId: MOCK_USERS[2]!.id }),
    );
    expect(result.current.items).toEqual([]);

    act(() => result.current.push(message('d')));
    act(() => result.current.push({ type: 'chat-cleared', platform: 'twitch', channelId: '1' }));
    expect(result.current.items).toEqual([]);
  });

  it('expires messages after the theme lifetime', () => {
    vi.useFakeTimers();
    const options = { ...theme().options, messageLifetime: 2 };
    const { result } = renderHook(() => useChatFeed(options));
    act(() => result.current.push(message('soon gone')));
    expect(result.current.items).toHaveLength(1);
    act(() => void vi.advanceTimersByTime(2600));
    expect(result.current.items).toHaveLength(0);
  });

  it('resets to a backlog, e.g. on the hello frame', () => {
    const { result } = renderHook(() => useChatFeed(theme().options));
    act(() => result.current.push(message('old')));
    act(() => result.current.reset([message('x'), message('y')]));
    expect(result.current.items).toHaveLength(2);
  });
});

describe('ChatView third-party emotes and pins', () => {
  const image = { x1: 'https://cdn.example/e.webp' };

  it('lays a zero-width emote over the emote before it, without the space between (#50)', () => {
    const event = {
      type: 'message',
      message: mockMessage(MOCK_USERS[1]!, [
        { type: 'emote', text: 'KEKW', emote: { id: 'k', name: 'KEKW', source: '7tv', image } },
        { type: 'text', text: ' ' },
        {
          type: 'emote',
          text: 'RainTime',
          emote: { id: 'r', name: 'RainTime', source: '7tv', image, zeroWidth: true },
        },
        { type: 'text', text: ' hi' },
      ]),
    } as const;
    const { container } = render(<ChatView theme={theme()} items={toItems([event])} />);
    const body = container.querySelector('.chatto-body')!;
    expect(body.textContent).toBe(' hi');
    expect(body.querySelectorAll('.chatto-emote[data-source="7tv"]')).toHaveLength(2);
    expect(body.querySelector('.chatto-emote[data-zero-width]')?.getAttribute('alt')).toBe('RainTime');
  });

  it('shows the pinned message apart from the list, where the theme puts it (#52)', () => {
    const pinned = mockMessage(MOCK_USERS[2]!, [{ type: 'text', text: 'pinned!' }]);
    const { container, rerender } = render(<ChatView theme={theme()} items={[]} pinned={pinned} />);
    const root = container.querySelector('.chatto-root')!;
    expect(root.querySelector('.chatto-pinned[data-position="top"] .chatto-message')?.textContent).toContain('pinned!');
    expect(root.querySelector('.chatto-pinned + .chatto-list')).toBeTruthy();
    rerender(
      <ChatView
        theme={theme((draft) => (draft.pinned = { position: 'bottom', scale: 1, box: draft.list.box }))}
        items={[]}
        pinned={pinned}
      />,
    );
    expect(root.querySelector('.chatto-list + .chatto-pinned[data-position="bottom"]')).toBeTruthy();
    rerender(<ChatView theme={theme()} items={[]} pinned={null} />);
    expect(root.querySelector('.chatto-pinned')).toBeNull();
  });
});
