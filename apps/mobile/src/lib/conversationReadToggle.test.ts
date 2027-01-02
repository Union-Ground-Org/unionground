import { describe, expect, it } from 'vitest';

import {
  READ_SWIPE_DISTANCE,
  READ_SWIPE_MAX,
  READ_TOGGLE_COPY,
  readSwipeCommits,
  channelUnreadTargets,
  readSwipeOffset,
  readToggleFailure,
  readToggleFor,
  readToggleLabel,
} from './conversationReadToggle';
import type { ChannelMessage, DemoChannel } from '../data/demoChannels';
import type { MessageInboxItem } from './messageInbox';

// Record #13572: which Messages rows can be marked unread
// or read on the phone today, and how far a swipe must go.
const row = (overrides: Partial<MessageInboxItem> = {}): MessageInboxItem => ({
  key: 'direct-1', id: '1', kind: 'direct', title: 'Campaign committee', meta: 'Private conversation', preview: 'Filed',
  initials: 'CS', unread: 0, timestamp: 1, fallbackTime: '', ...overrides,
});

describe('which rows offer Mark as unread or Mark as read', () => {
  it('offers a read committee member conversation Mark as unread and an unread one Mark as read', () => {
    expect(readToggleFor(row())).toBe('unread');
    expect(readToggleFor(row({ unread: 3 }))).toBe('read');
  });

  it('marks private chats under any hat but never a desk row', () => {
    expect(readToggleFor(row({ peer: true }))).toBe('unread');
    expect(readToggleFor(row({ peer: true, unread: 3 }))).toBe('read');
    expect(readToggleFor(row({ ownerUserId: 'member-b' }))).toBeNull();
    expect(readToggleFor(row({ awaitingReply: true }))).toBeNull();
  });
});

describe('channels (#13728 repair)', () => {
  const channelRow = (id: string, unread: number) => row({ key: `channel-${id}`, id, kind: 'channel', unread });
  const post = (id: string, createdAt: string | undefined, mine = false): ChannelMessage => ({ id, author: 'Dana', initials: 'DC', body: '', time: '', createdAt, mine: mine || undefined });
  const thread = (id: string, messages: ChannelMessage[], spaceID?: string): DemoChannel => ({ id, name: id, topic: '', unread: 0, messages, ...(spaceID ? { spaceID } : {}) });

  it('offers Mark as read on an unread channel, and Mark as unread only where it lands', () => {
    expect(readToggleFor(channelRow('a', 2))).toBe('read');
    expect(readToggleFor(channelRow('a', 0))).toBeNull();
    expect(readToggleFor(channelRow('a', 0), new Set(['a']))).toBe('unread');
    expect(readToggleFor({ ...channelRow('a', 0), peer: true }, new Set(['a']))).toBeNull();
  });

  it('names, for each space, the thread with its newest post by someone else', () => {
    const targets = channelUnreadTargets([
      thread('t1', [post('1', '2026-12-09T15:00:00Z'), post('2', '2026-12-09T18:00:00Z', true)], 's1'),
      thread('t2', [post('3', '2026-12-09T16:00:00Z')], 's1'),
      thread('t3', [post('4', '2026-12-09T17:00:00Z', true)], 's2'),
      thread('t4', [post('5', undefined)]),
    ]);
    expect([...targets].sort()).toEqual(['t2', 't4']);
  });

  // Ledger 1687 (b): a space with no post by someone else among the held posts takes the store's own read of it.
  it('takes a quiet space\'s target from the read made apart from the window, and never overrides a held one', () => {
    const outside = new Map([['s1', { thread: 't2', at: 1 }], ['s2', { thread: 't3', at: 5 }], ['s3', { thread: 'gone', at: 9 }]]);
    const targets = channelUnreadTargets([
      thread('t1', [post('1', '2026-12-09T15:00:00Z')], 's1'),
      thread('t2', [], 's1'),
      thread('t3', [post('2', '2026-12-09T15:00:00Z', true)], 's2'),
      thread('t4', [], 's3'),
    ], outside);
    expect([...targets].sort()).toEqual(['t1', 't3']);
  });

  // #16428: the server marks at the newest post, removed or not, and a removed post is never unread.
  it('names no thread for a space whose newest post by someone else was removed', () => {
    const gone = { ...post('2', '2026-12-09T18:00:00Z'), removedAt: '2026-12-09T19:00:00Z' };
    expect([...channelUnreadTargets([thread('t1', [post('1', '2026-12-09T15:00:00Z')], 's1'), thread('t2', [gone], 's1')])]).toEqual([]);
    expect([...channelUnreadTargets([thread('t1', [gone, post('3', '2026-12-09T18:30:00Z')], 's1')])]).toEqual(['t1']);
    // At one moment, the post still there turns unread whichever comes first.
    const there = post('4', '2026-12-09T18:00:00Z');
    expect([...channelUnreadTargets([thread('t1', [gone, there], 's1')])]).toEqual(['t1']);
    expect([...channelUnreadTargets([thread('t1', [there, gone], 's1')])]).toEqual(['t1']);
  });

  it('has a channel\'s own words in both languages', () => {
    expect(readToggleLabel('unread', READ_TOGGLE_COPY.es, 'channel')).toBe('Marcar como no leído');
    expect(readToggleLabel('read', READ_TOGGLE_COPY.es, 'channel')).toBe('Marcar como leído');
    expect(readToggleFailure('unread', READ_TOGGLE_COPY.en, 'channel')).toContain('This channel could not be marked as unread');
    expect(readToggleFailure('read', READ_TOGGLE_COPY.es, 'direct')).toBe(READ_TOGGLE_COPY.es.failed.read);
  });
});

describe('the swipe', () => {
  it('follows the finger only to the right, up to its limit', () => {
    expect(readSwipeOffset(-40)).toBe(0);
    expect(readSwipeOffset(30)).toBe(30);
    expect(readSwipeOffset(500)).toBe(READ_SWIPE_MAX);
    expect(readSwipeOffset(Number.NaN)).toBe(0);
  });

  it('marks only when let go far enough to the right', () => {
    expect(readSwipeCommits(READ_SWIPE_DISTANCE - 1)).toBe(false);
    expect(readSwipeCommits(READ_SWIPE_DISTANCE)).toBe(true);
    expect(readSwipeCommits(-200)).toBe(false);
    expect(READ_SWIPE_DISTANCE).toBeLessThan(READ_SWIPE_MAX);
  });
});

describe('the words', () => {
  it('has every line in English and Spanish', () => {
    const flat = (language: 'en' | 'es') => JSON.stringify(Object.keys(READ_TOGGLE_COPY[language]).sort());
    expect(flat('es')).toBe(flat('en'));
    expect(readToggleLabel('unread', READ_TOGGLE_COPY.en)).toBe('Mark as unread');
    expect(readToggleLabel('read', READ_TOGGLE_COPY.es)).toBe('Marcar como leída');
    for (const language of ['en', 'es'] as const) {
      const copy = READ_TOGGLE_COPY[language];
      for (const text of [copy.markUnread, copy.markRead, copy.menu, copy.nothingToMark, ...Object.values(copy.marking), ...Object.values(copy.failed)]) {
        expect(text.trim()).not.toBe('');
      }
    }
  });
});
