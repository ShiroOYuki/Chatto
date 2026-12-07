import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { defaultEmoteServices } from '../shared/thirdPartyEmotes';
import { EMOTE_CACHE_MS, ThirdPartyEmotes } from './emotes';

const SEVENTV_SET = {
  emotes: [{ id: 'a', name: 'EZ', flags: 0, data: { host: { url: '//cdn.7tv.app/emote/a', files: [] } } }],
};
const BTTV_LIST = [{ id: 'b1', code: 'OhMyGoodness' }];

/** Answers like the services: 7TV and BTTV globals, a 404 for every channel list, FFZ down. */
function fakeFetch() {
  return vi.fn(async (url: string): Promise<unknown> => {
    if (url.includes('frankerfacez')) throw new Error('offline');
    if (url === 'https://7tv.io/v3/emote-sets/global') return SEVENTV_SET;
    if (url === 'https://api.betterttv.net/3/cached/emotes/global') return BTTV_LIST;
    return null;
  });
}

describe('ThirdPartyEmotes', () => {
  it('builds a table from the lists that loaded and counts them per service', async () => {
    const emotes = new ThirdPartyEmotes({ fetchJson: fakeFetch() });
    await emotes.load('42', defaultEmoteServices());
    expect([...emotes.table.keys()].sort()).toEqual(['EZ', 'OhMyGoodness']);
    expect(emotes.counts).toEqual({ ffz: 0, bttv: 1, '7tv': 1 });
  });

  it('skips turned-off services', async () => {
    const fetchJson = fakeFetch();
    const emotes = new ThirdPartyEmotes({ fetchJson });
    await emotes.load('42', { '7tv': false, bttv: true, ffz: false });
    expect(fetchJson.mock.calls.map(([url]) => url).every((url) => url.includes('betterttv'))).toBe(true);
    expect([...emotes.table.keys()]).toEqual(['OhMyGoodness']);
  });

  it('reuses a fresh list from disk, and an old one when the service fails', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'chatto-emotes-'));
    let now = 1_000;
    const first = fakeFetch();
    await new ThirdPartyEmotes({ fetchJson: first, cacheDir, now: () => now }).load('42', defaultEmoteServices());

    const second = fakeFetch();
    await new ThirdPartyEmotes({ fetchJson: second, cacheDir, now: () => now }).load('42', defaultEmoteServices());
    // Only FFZ (never cached, it failed) is asked again.
    expect(second.mock.calls.every(([url]) => url.includes('frankerfacez'))).toBe(true);

    now += EMOTE_CACHE_MS + 1;
    const down = vi.fn(async () => {
      throw new Error('offline');
    });
    const stale = new ThirdPartyEmotes({ fetchJson: down, cacheDir, now: () => now });
    await stale.load('42', defaultEmoteServices());
    expect(stale.table.has('EZ')).toBe(true);
  });

  it('keeps only the newest load when channels change quickly', async () => {
    let release!: () => void;
    const slow = new Promise<void>((resolve) => (release = resolve));
    const fetchJson = vi.fn(async (url: string) => {
      if (url.endsWith('/slow')) await slow;
      return url.includes('7tv.io/v3/emote-sets') ? SEVENTV_SET : null;
    });
    const emotes = new ThirdPartyEmotes({ fetchJson });
    const first = emotes.load('slow', { '7tv': true, bttv: false, ffz: false });
    await emotes.load('42', { '7tv': true, bttv: false, ffz: false });
    emotes.clear();
    release();
    await first;
    expect(emotes.table.size).toBe(0);
  });
});
