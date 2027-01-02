import { describe, expect, it } from 'vitest';

import {
  CATCH_UP_COPY,
  cardsLeft,
  catchUpQueue,
  currentCard,
  isCaughtUp,
  keepUnread,
  markReadFailed,
  markReadStarted,
  markReadSucceeded,
  startCatchUp,
  catchUpTileCount,
  catchUpWriteTargets,
  channelsBySpace,
  reconcileCatchUp,
} from './catchUp';
import { buildMessageInbox } from './messageInbox';
import type { DemoChannel } from '../data/demoChannels';
import type { MessageInboxItem } from './messageInbox';

function item(key: string, overrides: Partial<MessageInboxItem> = {}): MessageInboxItem {
  return {
    key,
    id: key,
    kind: 'direct',
    title: `Committee ${key}`,
    meta: 'Private conversation',
    preview: `Newest message in ${key}`,
    initials: 'SR',
    unread: 1,
    timestamp: 0,
    fallbackTime: '9:00 AM',
    ...overrides,
  };
}

const inbox: MessageInboxItem[] = [
  item('old', { timestamp: 100, unread: 2 }),
  item('read', { timestamp: 500, unread: 0 }),
  item('new', { timestamp: 300 }),
  item('peer', { timestamp: 400, peer: true, unread: 0 }),
  item('channel', { timestamp: 600, kind: 'channel', unread: 4 }),
];

describe('Catch up queue', () => {
  it('holds unread committee member conversations and channels, newest first, without read private chats', () => {
    expect(catchUpQueue(inbox).map((card) => card.key)).toEqual(['channel', 'new', 'old']);
  });

  it('keeps to the kinds it is asked for', () => {
    expect(catchUpQueue(inbox, ['direct']).map((card) => card.key)).toEqual(['new', 'old']);
  });

  it('breaks a tie in time by key, so the order is stable', () => {
    expect(catchUpQueue([item('b', { timestamp: 1 }), item('a', { timestamp: 1 })]).map((card) => card.key)).toEqual(['a', 'b']);
  });
});

describe('Catch up choices', () => {
  it('moves on after Keep unread and counts it, writing nothing', () => {
    let state = startCatchUp(inbox, ['direct']);
    expect(currentCard(state)?.key).toBe('new');
    expect(cardsLeft(state)).toBe(2);
    state = keepUnread(state);
    expect(currentCard(state)?.key).toBe('old');
    expect(cardsLeft(state)).toBe(1);
    expect(state.kept).toBe(1);
  });

  it('moves on after Mark as read only once the write succeeds', () => {
    let state = markReadStarted(startCatchUp(inbox, ['direct']));
    expect(state.pending).toBe('new');
    expect(cardsLeft(state)).toBe(2);
    // Keep unread is refused while the write is on its way.
    expect(keepUnread(state)).toBe(state);
    state = markReadSucceeded(state, 'new');
    expect(currentCard(state)?.key).toBe('old');
    expect(state.read).toBe(1);
    expect(state.pending).toBeNull();
  });

  it('keeps the card and the count when the write fails, and says so', () => {
    let state = markReadStarted(startCatchUp(inbox, ['direct']));
    state = markReadFailed(state, 'new');
    expect(currentCard(state)?.key).toBe('new');
    expect(cardsLeft(state)).toBe(2);
    expect(state.read).toBe(0);
    expect(state.failed).toBe('new');
    // Trying again clears the failure.
    state = markReadStarted(state);
    expect(state.failed).toBeNull();
    expect(state.pending).toBe('new');
  });

  it('ignores an answer for a card that is no longer current', () => {
    const started = markReadStarted(startCatchUp(inbox, ['direct']));
    expect(markReadSucceeded(started, 'old')).toBe(started);
    expect(markReadFailed(started, 'old')).toBe(started);
  });

  it('ends on all caught up, where no choice changes anything', () => {
    let state = startCatchUp(inbox, ['direct']);
    state = keepUnread(state);
    state = markReadSucceeded(markReadStarted(state), 'old');
    expect(isCaughtUp(state)).toBe(true);
    expect(currentCard(state)).toBeNull();
    expect(keepUnread(state)).toBe(state);
    expect(markReadStarted(state)).toBe(state);
    expect({ kept: state.kept, read: state.read }).toEqual({ kept: 1, read: 1 });
  });

  it('starts caught up when nothing is unread', () => {
    expect(isCaughtUp(startCatchUp([item('x', { unread: 0 })]))).toBe(true);
  });
});

describe('channel cards by space (#13728)', () => {
  const thread = (id: string, space: string | undefined, unread: number, at: string): DemoChannel => ({
    id, name: `Thread ${id}`, topic: 'Posts', unread, messages: [{ id: `${id}-p`, author: 'Dana', initials: 'DC', body: id, time: '', createdAt: at }],
    ...(space ? { spaceID: space, spaceName: `Space ${space}`, spaceNameEs: `Espacio ${space}` } : {}),
  } as DemoChannel);

  it('makes one card per space, named for the space, counting every thread and writing through the newest unread one', () => {
    const cards = channelsBySpace([thread('a', 's1', 2, '2026-12-09T10:00:00Z'), thread('b', 's1', 3, '2026-12-09T11:00:00Z'), thread('c', 's1', 0, '2026-12-09T12:00:00Z'), thread('d', 's2', 1, '2026-12-09T09:00:00Z')]);
    expect(cards.map((card) => [card.id, card.name, card.unread])).toEqual([['space:s1', 'Space s1', 5], ['space:s2', 'Space s2', 1]]);
    expect(catchUpWriteTargets([thread('a', 's1', 2, '2026-12-09T10:00:00Z'), thread('b', 's1', 3, '2026-12-09T11:00:00Z')]).get('space:s1')).toBe('b');
    expect(channelsBySpace([thread('a', 's1', 1, '2026-12-09T10:00:00Z')], 'es')[0]?.name).toBe('Espacio s1');
  });

  it('writes one # for a space stored with its own, in either language', () => {
    const safety = { ...thread('a', 's1', 1, '2026-12-09T10:00:00Z'), spaceName: '#safety', spaceNameEs: '#seguridad' };
    const title = (language: 'en' | 'es') => buildMessageInbox([], channelsBySpace([safety], language))[0]?.title;
    expect([title('en'), title('es')]).toEqual(['# safety', '# seguridad']);
  });

  it('keeps a channel with no space as its own card', () => {
    const lone = thread('x', undefined, 1, '2026-12-09T10:00:00Z');
    expect(channelsBySpace([lone])).toEqual([lone]);
  });
});

describe('a space card through a changing lead thread (#13728)', () => {
  const thread = (id: string, unread: number, at: string): DemoChannel => ({
    id, name: `Thread ${id}`, topic: 'Posts', unread, spaceID: 's1', spaceName: 'Space s1',
    messages: [{ id: `${id}-p`, author: 'Dana', initials: 'DC', body: id, time: '', createdAt: at }],
  } as DemoChannel);

  it('keeps the card when a newer post lands in another thread of the space, and writes through the new lead', () => {
    const before = [thread('a', 2, '2026-12-09T10:00:00Z'), thread('b', 1, '2026-12-09T09:00:00Z')];
    const after = [thread('a', 2, '2026-12-09T10:00:00Z'), thread('b', 2, '2026-12-09T11:00:00Z')];
    const inbox = (rows: DemoChannel[]) => buildMessageInbox([], channelsBySpace(rows));
    let state = startCatchUp(inbox(before));
    expect(currentCard(state)?.key).toBe('channel-space:s1');
    state = reconcileCatchUp(state, inbox(after));
    expect(currentCard(state)?.key).toBe('channel-space:s1');
    expect(currentCard(state)?.unread).toBe(4);
    expect(catchUpWriteTargets(after).get('space:s1')).toBe('b');
  });
});

describe('reconciling the stack (#13728)', () => {
  it('keeps order and decisions but shows each card to come as it is now, and drops what is gone', () => {
    let state = keepUnread(startCatchUp(inbox, ['direct']));
    const now = [item('new', { timestamp: 300, preview: 'kept' }), item('old', { timestamp: 100, unread: 2, preview: 'Message removed' })];
    state = reconcileCatchUp(state, now, ['direct']);
    expect(state.kept).toBe(1);
    expect(currentCard(state)?.preview).toBe('Message removed');
    expect(reconcileCatchUp(state, now, ['direct'])).toBe(state);
    expect(isCaughtUp(reconcileCatchUp(state, [], ['direct']))).toBe(true);
  });

  it('keeps channel cards as they are while the channels are not fully read, and still updates committee member conversations (#13728)', () => {
    const mixed = [item('chan', { kind: 'channel', timestamp: 600, unread: 3 }), item('new', { timestamp: 300, preview: 'before' })];
    let state = startCatchUp(mixed);
    state = reconcileCatchUp(state, [item('new', { timestamp: 300, preview: 'Message removed' })], undefined, 'keep');
    expect(state.queue.map((card) => card.key)).toEqual(['chan', 'new']);
    expect(state.queue[1]?.preview).toBe('Message removed');
  });

  it('follows a reading whose counts are unsure for which spaces show and what they show, holding only the counts (#13728 third final)', () => {
    const start = [
      item('gone', { kind: 'channel', timestamp: 700, unread: 2 }),
      item('kept', { kind: 'channel', timestamp: 600, unread: 3, preview: 'before' }),
      item('new', { timestamp: 300 }),
    ];
    let state = startCatchUp(start);
    // The space of 'gone' is no longer read; 'kept' reads as zero after a failed recount.
    state = reconcileCatchUp(state, [item('kept', { kind: 'channel', timestamp: 650, unread: 0, preview: 'after' }), item('new', { timestamp: 300 })], undefined, 'counts-uncertain');
    expect(state.queue.map((card) => card.key)).toEqual(['kept', 'new']);
    expect(state.queue[0]).toMatchObject({ unread: 3, preview: 'after', timestamp: 650 });
    // A higher count is taken as it is.
    state = reconcileCatchUp(state, [item('kept', { kind: 'channel', timestamp: 650, unread: 5, preview: 'after' }), item('new', { timestamp: 300 })], undefined, 'counts-uncertain');
    expect(state.queue[0]?.unread).toBe(5);
    // A card whose write is on its way keeps only its key once its space is gone.
    const pending = reconcileCatchUp(markReadStarted(state), [item('new', { timestamp: 300 })], undefined, 'counts-uncertain');
    expect(currentCard(pending)).toMatchObject({ key: 'kept', concealed: true, preview: '' });
  });

  it('still says a failure after its conversation left the stack, until the next choice (#13728)', () => {
    let state = startCatchUp([item('gone', { timestamp: 300 }), item('next', { timestamp: 100 })]);
    state = markReadFailed(markReadStarted(state), 'gone');
    state = reconcileCatchUp(state, [item('next', { timestamp: 100 })]);
    expect(state.lostFailure).toBe(true);
    expect(currentCard(state)?.key).toBe('next');
    expect(keepUnread(state).lostFailure).toBe(false);
  });

  it('says nothing of a failure whose card stays, and a retry or a success ends a lost one', () => {
    let state = startCatchUp([item('kept', { timestamp: 300, unread: 2 }), item('next', { timestamp: 100 })]);
    state = markReadFailed(markReadStarted(state), 'kept');
    // Its count changed, but the card stays: the failure stays on the card.
    state = reconcileCatchUp(state, [item('kept', { timestamp: 300, unread: 3 }), item('next', { timestamp: 100 })]);
    expect(state).toMatchObject({ failed: 'kept', position: 0, read: 0 });
    expect(state.lostFailure).toBeFalsy();
    // Read elsewhere: the card leaves and the failure is still said.
    state = reconcileCatchUp(state, [item('next', { timestamp: 100 })]);
    expect(state).toMatchObject({ failed: null, lostFailure: true, read: 0 });
    // The next Mark as read ends it, whatever its answer.
    expect(markReadStarted(state).lostFailure).toBe(false);
    expect(markReadSucceeded(markReadStarted(state), 'next')).toMatchObject({ lostFailure: false, read: 1 });
  });

  it('keeps a card whose Mark as read is on its way until its answer', () => {
    const state = markReadStarted(startCatchUp(inbox, ['direct']));
    expect(currentCard(reconcileCatchUp(state, [], ['direct']))?.key).toBe('new');
  });
});

describe('Catch up tile count', () => {
  const ready = { conversationsReady: true, conversationsFailed: false, channelStatus: 'ready' as const, cards: 3 };

  it('counts the cards Catch up would open with, a real zero included', () => {
    expect(catchUpTileCount(ready)).toBe(3);
    expect(catchUpTileCount({ ...ready, cards: 0 })).toBe(0);
  });

  it('waits while either half loads, and shows a dash when either failed (standards 3.3)', () => {
    expect(catchUpTileCount({ ...ready, conversationsReady: false })).toBe('loading');
    expect(catchUpTileCount({ ...ready, channelStatus: 'idle' })).toBe('loading');
    expect(catchUpTileCount({ ...ready, channelStatus: 'loading' })).toBe('loading');
    expect(catchUpTileCount({ ...ready, channelStatus: 'error' })).toBe('failed');
    expect(catchUpTileCount({ ...ready, conversationsReady: false, conversationsFailed: true })).toBe('failed');
    expect(catchUpTileCount({ ...ready, hydration: 'pending' })).toBe('loading');
    expect(catchUpTileCount({ ...ready, hydration: 'failed' })).toBe('failed');
  });
});

describe('Catch up copy', () => {
  it('has every line in English and Spanish', () => {
    const keys = (language: 'en' | 'es') => Object.keys(CATCH_UP_COPY[language]).sort();
    expect(keys('es')).toEqual(keys('en'));
    for (const language of ['en', 'es'] as const) {
      for (const [key, value] of Object.entries(CATCH_UP_COPY[language])) {
        const text = typeof value === 'function' ? (value as (...args: unknown[]) => string)(2, 1, '3 unread messages', 'Hello') : value;
        expect(String(text).trim(), `${language} ${key}`).not.toBe('');
      }
    }
  });

  it('counts one and many in both languages', () => {
    expect(CATCH_UP_COPY.en.left(1)).toBe('1 left');
    expect(CATCH_UP_COPY.es.left(1)).toBe('Queda 1');
    expect(CATCH_UP_COPY.es.left(3)).toBe('Quedan 3');
    expect(CATCH_UP_COPY.en.unread(1)).toBe('1 unread message');
    expect(CATCH_UP_COPY.en.doneBody(2, 0)).toBe('Nothing unread is waiting.');
    expect(CATCH_UP_COPY.en.doneBody(0, 2)).toBe('You kept 2 conversations unread to come back to.');
    // A partial stack's end never says nothing unread is waiting; what was kept is still said.
    expect(CATCH_UP_COPY.en.doneBody(2, 0, true)).toBe('Nothing else unread can be shown here right now.');
    expect(CATCH_UP_COPY.es.doneBody(2, 0, true)).toBe('No se puede mostrar nada más sin leer aquí por ahora.');
    expect(CATCH_UP_COPY.es.doneBody(2, 0)).toBe('No queda nada sin leer.');
    expect(CATCH_UP_COPY.en.doneBody(0, 1, true)).toBe('You kept 1 conversation unread to come back to.');
    expect(CATCH_UP_COPY.en.incompleteTitle).toBe('Some conversations couldn’t load');
    expect(CATCH_UP_COPY.es.incompleteTitle).toBe('No se pudieron cargar algunas conversaciones');
    expect(CATCH_UP_COPY.en.doneTitle).toBe('All caught up');
    expect(CATCH_UP_COPY.en.tileCount(1)).toBe('1 unread conversation');
    expect(CATCH_UP_COPY.es.tileCount(3)).toBe('3 conversaciones sin leer');
    // Spanish in the tú register, as the rest of the phone's Messages (#13728).
    expect(JSON.stringify(Object.values(CATCH_UP_COPY.es).map((value) => (typeof value === 'function' ? (value as (...args: unknown[]) => string)(1, 2, 'x', 'y') : value)))).not.toMatch(/\b(Sus|su|Revise|Deje|Abra|Inicie|le esperan|inténtelo)\b/u);
  });
});
