import { linkifyFragments, type ChatEvent, type Emote, type MessageFragment } from '@chatto/core';
import { describe, expect, it } from 'vitest';
import {
  applyThirdPartyEmotes,
  emoteLists,
  emoteTable,
  normalizeEmoteServices,
  parse7tvSet,
  parse7tvUser,
  parseBttvList,
  parseBttvUser,
  parseFfzGlobal,
  parseFfzRoom,
  withThirdPartyEmotes,
} from './thirdPartyEmotes';

// Trimmed from real answers of each service (2026-12).
const SEVENTV_GLOBAL = {
  id: '01HKQT8EWR000ESSWF3625XCS4',
  name: 'Global Emotes',
  emotes: [
    {
      id: '01F6NACCD80006SZ7ZW5FMWKWK',
      name: 'EZ',
      flags: 0,
      data: {
        animated: false,
        host: {
          url: '//cdn.7tv.app/emote/01F6NACCD80006SZ7ZW5FMWKWK',
          files: [{ name: '1x.webp' }, { name: '2x.webp' }, { name: '3x.webp' }, { name: '4x.webp' }],
        },
      },
    },
    {
      id: '01GB9W9NF80003H4E4X9AQ6BJ5',
      name: 'RainTime',
      flags: 1,
      data: { animated: true, host: { url: '//cdn.7tv.app/emote/01GB9W9NF80003H4E4X9AQ6BJ5', files: [] } },
    },
    { id: 'broken', name: 'NoHost', flags: 0, data: {} },
  ],
};

const BTTV_GLOBAL = [
  { id: '54fa925e01e468494b85b54d', code: 'OhMyGoodness', imageType: 'png', animated: false },
  { id: '5e76d338d6581c3724c0f0b2', code: 'cvHazmat', imageType: 'png', animated: false },
  { id: '../../x', code: 'Evil', imageType: 'png' },
];

const FFZ_GLOBAL = {
  default_sets: [3],
  sets: {
    '3': {
      emoticons: [
        {
          id: 25927,
          name: 'CatBag',
          urls: {
            '1': 'https://cdn.frankerfacez.com/emote/25927/1',
            '2': 'https://cdn.frankerfacez.com/emote/25927/2',
          },
        },
      ],
    },
    '4330': { emoticons: [{ id: 1, name: 'AddonOnly', urls: { '1': 'https://cdn.frankerfacez.com/emote/1/1' } }] },
  },
};

const word = (text: string): MessageFragment[] => linkifyFragments([{ type: 'text', text }]);
const emote = (name: string, source: Emote['source'] = '7tv', zeroWidth = false): Emote => ({
  id: name,
  name,
  source,
  image: { x1: `https://cdn.example/${name}` },
  ...(zeroWidth ? { zeroWidth } : {}),
});

describe('parsing', () => {
  it('reads 7TV sets with https images, animation and the zero-width flag', () => {
    const [ez, rain, ...rest] = parse7tvSet(SEVENTV_GLOBAL);
    expect(rest).toEqual([]);
    expect(ez).toEqual({
      id: '01F6NACCD80006SZ7ZW5FMWKWK',
      name: 'EZ',
      source: '7tv',
      image: {
        x1: 'https://cdn.7tv.app/emote/01F6NACCD80006SZ7ZW5FMWKWK/1x.webp',
        x2: 'https://cdn.7tv.app/emote/01F6NACCD80006SZ7ZW5FMWKWK/2x.webp',
        x4: 'https://cdn.7tv.app/emote/01F6NACCD80006SZ7ZW5FMWKWK/4x.webp',
      },
    });
    expect(rain).toMatchObject({ name: 'RainTime', animated: true, zeroWidth: true });
    expect(parse7tvUser({ id: 'u', emote_set: SEVENTV_GLOBAL })).toHaveLength(2);
    expect(parse7tvUser({ id: 'u', emote_set: null })).toEqual([]);
  });

  it('reads BetterTTV lists, knows its overlay emotes and refuses odd ids', () => {
    const emotes = parseBttvList(BTTV_GLOBAL);
    expect(emotes.map((item) => item.name)).toEqual(['OhMyGoodness', 'cvHazmat']);
    expect(emotes[0]!.image.x1).toBe('https://cdn.betterttv.net/emote/54fa925e01e468494b85b54d/1x');
    expect(emotes[1]!.zeroWidth).toBe(true);
    expect(parseBttvUser({ channelEmotes: [BTTV_GLOBAL[0]], sharedEmotes: [BTTV_GLOBAL[1]] })).toHaveLength(2);
  });

  it('reads FrankerFaceZ global default sets only, and every set of a room', () => {
    expect(parseFfzGlobal(FFZ_GLOBAL).map((item) => item.name)).toEqual(['CatBag']);
    expect(parseFfzGlobal(FFZ_GLOBAL)[0]!.image).toEqual({
      x1: 'https://cdn.frankerfacez.com/emote/25927/1',
      x2: 'https://cdn.frankerfacez.com/emote/25927/2',
    });
    expect(parseFfzRoom({ room: { set: 4330 }, sets: FFZ_GLOBAL.sets }).map((item) => item.name)).toEqual([
      'CatBag',
      'AddonOnly',
    ]);
  });

  it('ignores answers that are not what the services send', () => {
    for (const parse of [parse7tvSet, parseBttvList, parseFfzGlobal, parseFfzRoom, parseBttvUser, parse7tvUser]) {
      expect(parse(null)).toEqual([]);
      expect(parse('nope')).toEqual([]);
    }
  });
});

describe('emoteLists', () => {
  it('asks only the services that are on, for the channel by its Twitch id', () => {
    const lists = emoteLists('123', { '7tv': true, bttv: false, ffz: true });
    expect(lists.map((list) => `${list.service}:${list.scope}`)).toEqual([
      'ffz:global',
      '7tv:global',
      'ffz:channel',
      '7tv:channel',
    ]);
    expect(lists.at(-1)!.url).toBe('https://7tv.io/v3/users/twitch/123');
  });
});

describe('applying', () => {
  const table = emoteTable([[emote('KEKW', 'ffz')], [emote('KEKW'), emote('RainTime', '7tv', true)]]);

  it('lets later lists win and matches whole, case-sensitive words only', () => {
    const fragments = applyThirdPartyEmotes(word('KEKW kekw KEKW, (KEKW) KEKW'), table);
    expect(fragments.map((fragment) => fragment.type)).toEqual(['emote', 'text', 'emote']);
    const [first] = fragments;
    expect(first?.type === 'emote' && first.emote.source).toBe('7tv');
    expect(fragments[1]!.text).toBe(' kekw KEKW, (KEKW) ');
    expect(fragments.map((fragment) => fragment.text).join('')).toBe('KEKW kekw KEKW, (KEKW) KEKW');
  });

  it('keeps zero-width emotes flagged next to the emote they cover', () => {
    const fragments = applyThirdPartyEmotes(word('KEKW RainTime'), table);
    expect(fragments[2]).toMatchObject({ type: 'emote', emote: { zeroWidth: true } });
  });

  it('leaves events alone when nothing matches or no list loaded', () => {
    const event: ChatEvent = {
      type: 'message',
      message: {
        id: 'm',
        platform: 'twitch',
        channelId: 'c',
        timestamp: 0,
        author: { id: 'u', login: 'u', displayName: 'u', badges: [], roles: [] },
        fragments: word('hello there'),
        text: 'hello there',
        isAction: false,
        highlights: [],
      },
    };
    expect(withThirdPartyEmotes(event, table)).toBe(event);
    expect(withThirdPartyEmotes(event, new Map())).toBe(event);
    const withEmote = { ...event, message: { ...event.message, fragments: word('hi KEKW') } };
    const result = withThirdPartyEmotes(withEmote, table);
    expect(result.type === 'message' && result.message.fragments[1]!.type).toBe('emote');
  });
});

describe('normalizeEmoteServices', () => {
  it('turns every service on unless saved off', () => {
    expect(normalizeEmoteServices(undefined)).toEqual({ '7tv': true, bttv: true, ffz: true });
    expect(normalizeEmoteServices({ bttv: false, ffz: 'no' })).toEqual({ '7tv': true, bttv: false, ffz: true });
  });
});
