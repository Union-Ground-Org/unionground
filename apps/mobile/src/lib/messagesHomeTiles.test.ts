import { describe, expect, it } from 'vitest';

import {
  MESSAGES_TILE_DASH,
  MESSAGES_TILE_ORDER,
  messagesTileAccessibilityLabel,
  messagesTileCountText,
  shownMessagesTiles,
  type MessagesTile,
} from './messagesHomeTiles';

// #13582: the rules of the Messages tile row, apart from its drawing.
const tile = (key: MessagesTile['key'], count: MessagesTile['count'] = 1, label: string = key): MessagesTile =>
  ({ key, label, count, onPress: () => {} });
const t = (key: 'Loading' | 'count could not be loaded') => key;

describe('the Messages tile row rules', () => {
  it('keeps the order Catch up, Threads, Later, Drafts', () => {
    expect(MESSAGES_TILE_ORDER).toEqual(['catchUp', 'threads', 'later', 'drafts']);
    expect(shownMessagesTiles([tile('drafts'), tile('threads'), tile('later'), tile('catchUp')]).map((item) => item.key))
      .toEqual(['catchUp', 'threads', 'later', 'drafts']);
  });

  it('leaves out a tile whose function cannot be used, and keeps one tile per key', () => {
    const first = tile('later', 2, 'first');
    expect(shownMessagesTiles([null, undefined, first, tile('later', 3, 'second')])).toEqual([first]);
    expect(shownMessagesTiles([])).toEqual([]);
    expect(shownMessagesTiles([{ ...tile('later'), key: 'unknown' as MessagesTile['key'] }])).toEqual([]);
  });

  it('shows a read count, nothing while loading, and a dash for a count it could not read', () => {
    expect(messagesTileCountText(0)).toBe('0');
    expect(messagesTileCountText(12)).toBe('12');
    expect(messagesTileCountText('loading')).toBe('');
    expect(messagesTileCountText('failed')).toBe(MESSAGES_TILE_DASH);
    // Never a wrong figure: a count that is not a whole number of things is a dash.
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(messagesTileCountText(bad)).toBe(MESSAGES_TILE_DASH);
  });

  it('names the tile with its count, or says why there is none', () => {
    expect(messagesTileAccessibilityLabel({ ...tile('later', 2, 'Later'), spokenCount: '2 in progress' }, t)).toBe('Later, 2 in progress');
    expect(messagesTileAccessibilityLabel(tile('threads', 1, 'Threads'), t)).toBe('Threads, 1');
    expect(messagesTileAccessibilityLabel(tile('catchUp', 'loading', 'Catch up'), t)).toBe('Catch up, Loading');
    expect(messagesTileAccessibilityLabel(tile('drafts', 'failed', 'Drafts'), t)).toBe('Drafts, count could not be loaded');
    expect(messagesTileAccessibilityLabel(tile('drafts', -3, 'Drafts'), t)).toBe('Drafts, count could not be loaded');
  });
});
