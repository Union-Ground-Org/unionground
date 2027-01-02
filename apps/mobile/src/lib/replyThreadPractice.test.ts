import { describe, expect, it } from 'vitest';
import { parseThreadPracticeMarks, practiceCovers, practiceMarksStillRead, practiseThreadRead, threadPracticeMarks, threadsPageForVisit, visitUnreadTotal } from './replyThreadPractice';
import type { ReplyThread, ReplyThreadPage } from './nativeReplyThreads';

function visit() {
  const v = { choices: {} as Record<string, string>, choose(key: string, value: string) { v.choices = { ...v.choices, [key]: value }; } };
  return v;
}
const reply = (id: string, at: string) => ({ id, body: 'Reply', author_name: 'Dana', created_at: at });
const row = (rootId: string, newest: ReturnType<typeof reply>, unreadReplies = 2): ReplyThread => ({
  rootId, channelId: 'space-a', threadId: `thread-${rootId}`, channelName: 'Safety', root: reply(rootId, '2026-12-01T12:00:00Z'),
  people: ['Dana'], newestReply: newest, replyCount: 3, unreadReplies, lastActivityAt: newest.created_at,
} as ReplyThread);

describe('shared demo Threads practice marks', () => {
  it('keeps a mark to its scope and never moves it back', () => {
    const v = visit();
    expect(practiseThreadRead(v, 'scope-a', row('r1', reply('x2', '2026-12-12T12:00:00.000002+00:00')), reply('x2', '2026-12-12T12:00:00.000002+00:00'))).toBe(true);
    expect(practiseThreadRead(v, 'scope-a', row('r1', reply('x1', '2026-12-12T12:00:00.000001+00:00')), reply('x1', '2026-12-12T12:00:00.000001+00:00'))).toBe(true);
    expect(threadPracticeMarks(v, 'scope-a')).toEqual([{ rootId: 'r1', channelId: 'space-a', at: '2026-12-12T12:00:00.000002+00:00', id: 'x2' }]);
    expect(threadPracticeMarks(v, 'scope-b')).toEqual([]);
    expect(threadPracticeMarks(null, 'scope-a')).toEqual([]);
  });

  it('orders by microseconds and then id, as the server does', () => {
    const mark = { rootId: 'r1', channelId: 'space-a', at: '2026-12-12T12:00:00.000001Z', id: 'b' };
    expect(practiceCovers(mark, row('r1', reply('b', '2026-12-12T12:00:00.000001Z')))).toBe(true);
    expect(practiceCovers(mark, row('r1', reply('a', '2026-12-12T12:00:00.000001Z')))).toBe(true);
    expect(practiceCovers(mark, row('r1', reply('c', '2026-12-12T12:00:00.000001Z')))).toBe(false);
    expect(practiceCovers(mark, row('r1', reply('a', '2026-12-12T12:00:00.000002Z')))).toBe(false);
    expect(practiceCovers(mark, row('r1', reply('b', '2026-12-12T12:00:00.000001Z'), 0))).toBe(false);
    expect(practiceCovers(mark, row('r1', reply('b', 'not a time')))).toBe(false);
    expect(practiceCovers(undefined, row('r1', reply('b', '2026-12-12T12:00:00.000001Z')))).toBe(false);
  });

  it('overlays only covered rows and lowers the count by the marks that still hold', async () => {
    const marks = [{ rootId: 'r1', channelId: 'space-a', at: '2026-12-12T12:00:00Z', id: 'x1' }, { rootId: 'r9', channelId: 'space-a', at: '2026-12-12T12:00:00Z', id: 'x9' }];
    const page: ReplyThreadPage = { items: [row('r1', reply('x1', '2026-12-12T12:00:00Z')), row('r2', reply('x2', '2026-12-12T12:00:00Z'))], unreadCount: 3, hasMore: true, nextCursor: { rootId: 'r2', lastActivityAt: '2026-12-12T12:00:00Z' } };
    const held = await practiceMarksStillRead(marks, async () => false);
    const seen = threadsPageForVisit(page, marks, held);
    // Two marks hold, one of them on a thread of another page.
    expect(seen.unreadCount).toBe(1);
    expect(seen.items.map((item) => item.unreadReplies)).toEqual([0, 2]);
    expect(threadsPageForVisit(page, [], 0)).toBe(page);
    await expect(practiceMarksStillRead(marks, async () => { throw new Error('refused'); })).rejects.toThrow('refused');
    expect(await practiceMarksStillRead(marks, async (mark) => mark.rootId === 'r1')).toBe(1);
  });

  it('drops malformed marks and keys', () => {
    const v = visit();
    v.choose('not json', 'x');
    v.choose(JSON.stringify(['reply-thread-read', 'scope-a', 'r1']), JSON.stringify(['space-a', 1, 'x']));
    v.choose(JSON.stringify(['peer-read', 'scope-a', 'r2']), JSON.stringify(['space-a', 'at', 'x']));
    expect(threadPracticeMarks(v, 'scope-a')).toEqual([]);
    expect(parseThreadPracticeMarks('nope')).toEqual([]);
    expect(parseThreadPracticeMarks(JSON.stringify([{ rootId: 'r1', channelId: 'c', at: 'a', id: 'i' }, { rootId: 1 }, null]))).toEqual([{ rootId: 'r1', channelId: 'c', at: 'a', id: 'i' }]);
    expect(parseThreadPracticeMarks('{}')).toEqual([]);
    expect(practiseThreadRead(v, 'scope-a', row('r3', reply('x', 'bad')), reply('x', 'bad'))).toBe(false);
  });

  // Ledger 1782: the total and the marks are taken from one moment.
  it('reads the total again after the mark checks and never lowers an older total', async () => {
    const marks = [{ rootId: 'r1', channelId: 'space-a', at: '2026-12-12T12:00:00Z', id: 'x1' }];
    const held = async () => false;
    expect(await visitUnreadTotal(4, [], held, async () => { throw new Error('not read'); })).toEqual({ total: 4, held: 0 });
    expect(await visitUnreadTotal(1, marks, held, async () => 1)).toEqual({ total: 1, held: 1 });
    // A reply lands elsewhere while the mark is checked: the new total, checked again.
    const totals = [2, 2];
    expect(await visitUnreadTotal(1, marks, held, async () => totals.shift()!)).toEqual({ total: 2, held: 1 });
    // A total that keeps moving: the server's newest total, nothing taken off.
    let n = 1;
    expect(await visitUnreadTotal(1, marks, held, async () => { n += 1; return n; })).toEqual({ total: 4, held: 0 });
  });
});
