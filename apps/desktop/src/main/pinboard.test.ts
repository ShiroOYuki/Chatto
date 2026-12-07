import { linkifyFragments, type ChatMessage } from '@chatto/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isPinnableMessage, normalizePinSeconds, Pinboard } from './pinboard';

function say(id: string, userId = 'u1', channelId = 'c1'): ChatMessage {
  return {
    id,
    platform: 'twitch',
    channelId,
    timestamp: 0,
    author: { id: userId, login: `user${userId}`, displayName: `User${userId}`, badges: [], roles: [] },
    fragments: linkifyFragments([{ type: 'text', text: 'hi' }]),
    text: 'hi',
    isAction: false,
    highlights: [],
  };
}

describe('Pinboard', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('replaces the pin and reports each change', () => {
    const changes: (string | null)[] = [];
    const board = new Pinboard((message) => changes.push(message?.id ?? null));
    board.pin(say('a'));
    board.pin(say('b'));
    board.unpin();
    board.unpin();
    expect(changes).toEqual(['a', 'b', null]);
    expect(board.message).toBeNull();
  });

  it('takes itself down when its time is up, and a new pin restarts the clock', () => {
    const board = new Pinboard(() => undefined);
    board.pin(say('a'), 10);
    vi.advanceTimersByTime(6000);
    board.pin(say('b'), 10);
    vi.advanceTimersByTime(6000);
    expect(board.message?.id).toBe('b');
    vi.advanceTimersByTime(4000);
    expect(board.message).toBeNull();
  });

  it('never times out with 0 seconds', () => {
    const board = new Pinboard(() => undefined);
    board.pin(say('a'), 0);
    vi.advanceTimersByTime(3_600_000);
    expect(board.message?.id).toBe('a');
  });

  it('comes down at once when moderation removes the message, its author or the chat', () => {
    const board = new Pinboard(() => undefined);
    const removals = [
      { type: 'message-deleted', platform: 'twitch', channelId: 'c1', messageId: 'a' },
      { type: 'user-cleared', platform: 'twitch', channelId: 'c1', userId: 'u1' },
      { type: 'chat-cleared', platform: 'twitch', channelId: 'c1' },
    ] as const;
    for (const event of removals) {
      board.pin(say('a'));
      board.observe(event);
      expect(board.message).toBeNull();
    }
  });

  it('stays for other messages, users, channels and events', () => {
    const board = new Pinboard(() => undefined);
    board.pin(say('a'));
    board.observe({ type: 'message-deleted', platform: 'twitch', channelId: 'c1', messageId: 'b' });
    board.observe({ type: 'user-cleared', platform: 'twitch', channelId: 'c1', userId: 'u2' });
    board.observe({ type: 'chat-cleared', platform: 'twitch', channelId: 'other' });
    board.observe({ type: 'message', message: say('c') });
    expect(board.message?.id).toBe('a');
  });
});

describe('isPinnableMessage', () => {
  it('accepts a chat message and refuses anything else', () => {
    expect(isPinnableMessage(say('a'))).toBe(true);
    expect(isPinnableMessage(null)).toBe(false);
    expect(isPinnableMessage({ ...say('a'), fragments: 'x' })).toBe(false);
    expect(isPinnableMessage({ ...say('a'), author: null })).toBe(false);
  });
});

describe('normalizePinSeconds', () => {
  it('keeps whole seconds from 0 to 10 minutes', () => {
    expect(normalizePinSeconds(30)).toBe(30);
    expect(normalizePinSeconds(-5)).toBe(0);
    expect(normalizePinSeconds(9999)).toBe(600);
    expect(normalizePinSeconds('30')).toBe(0);
  });
});
