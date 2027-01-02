import { describe, expect, it } from 'vitest';

import { contrastRatio } from '../theme/contrast';
import { themePalette } from '../theme/tokens';
import { composerMaxHeight, conversationCountShows, conversationGroups, spokenMessage } from './conversationGroups';

// REQ-UNIONGROUND-PHONE-CONVERSATION-MUSE-LOOK-20261209 (#13576).
type Row = { id: string; who: string; day: string };
const rows = (...entries: [string, string, string][]): Row[] => entries.map(([id, who, day]) => ({ id, who, day }));
const group = (messages: Row[]) => conversationGroups(messages, (row) => row.who, (row) => row.day)
  .map(({ message, groupStart, newDay }) => `${message.id}:${groupStart ? 'start' : 'in'}${newDay ? '+day' : ''}`);

describe('conversation groups', () => {
  it('groups one person\'s messages in a row and starts a group at every change of sender', () => {
    expect(group(rows(['a', 'dana', 'd1'], ['b', 'dana', 'd1'], ['c', 'me', 'd1'], ['d', 'dana', 'd1'])))
      .toEqual(['a:start+day', 'b:in', 'c:start', 'd:start']);
  });

  it('starts a new group, naming the day, when the day changes under the same sender', () => {
    expect(group(rows(['a', 'dana', 'd1'], ['b', 'dana', 'd2'], ['c', 'dana', 'd2'])))
      .toEqual(['a:start+day', 'b:start+day', 'c:in']);
  });

  it('has nothing to group in an empty conversation', () => {
    expect(group([])).toEqual([]);
  });
});

describe('the character count', () => {
  it('shows only from 90% of the limit', () => {
    expect(conversationCountShows(0, 4000)).toBe(false);
    expect(conversationCountShows(3599, 4000)).toBe(false);
    expect(conversationCountShows(3600, 4000)).toBe(true);
    expect(conversationCountShows(4000, 4000)).toBe(true);
  });
});

describe('soft bubbles', () => {
  // Theirs on `muted`, the reader's own on the green tint `secondary`, both in
  // `foreground`; Edited and a removed message's notice in `mutedForeground`.
  it.each(Object.keys(themePalette) as (keyof typeof themePalette)[])('keeps bubble text at 4.5 to 1 or better on %s', (key) => {
    const theme = themePalette[key];
    for (const fill of [theme.muted, theme.secondary]) {
      expect(contrastRatio(fill, theme.foreground)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(fill, theme.mutedForeground)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('the message field at large text sizes', () => {
  it('grows to three lines of the reader\'s text before it scrolls', () => {
    expect(composerMaxHeight(1)).toBe(120);
    expect(composerMaxHeight(2)).toBe(152);
    expect(composerMaxHeight(3.2)).toBe(232);
    expect(composerMaxHeight(Number.NaN)).toBe(120);
  });
});

describe('a message\'s spoken name', () => {
  it('reads sender, time and text, then Edited and the reactions, with one stop between each', () => {
    expect(spokenMessage(['Dana, 9:12 AM: Can you bring it?', 'Edited', 'Thumbs up 2'])).toBe('Dana, 9:12 AM: Can you bring it? Edited. Thumbs up 2');
    expect(spokenMessage(['Dana, 9:12 AM: Room 2.', null, 'Issue 1'])).toBe('Dana, 9:12 AM: Room 2. Issue 1');
    expect(spokenMessage(['Dana, 9:12 AM: Room 2', '', undefined])).toBe('Dana, 9:12 AM: Room 2');
  });
});
