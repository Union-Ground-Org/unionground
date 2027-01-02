import type { ReplyThread, ReplyThreadPage, ThreadMessage } from './nativeReplyThreads';

// #13574 in the shared demo (standards 4.1: a shared demo persona's marks stay
// in that visit). Threads reads as it does live; Mark as read is a practice mark
// kept in the visit's own choices (the private-chat practice marks do the same),
// never mark_reply_thread_read. A mark is keyed to the thread scope, so another
// person, worn role, organization or chapter never sees it, and a new visit
// starts with none. It holds while no reply is newer than the one it read
// through, the server's (created_at, id) order: a newer reply counts again.

type Practice = { choices: Readonly<Record<string, string>>; choose: (key: string, value: string) => void };
export type ThreadPracticeMark = { rootId: string; channelId: string; at: string; id: string };

const PREFIX = 'reply-thread-read';
const keyOf = (scope: string, rootId: string) => JSON.stringify([PREFIX, scope, rootId]);

// Timestamps as microseconds since the epoch, so equal milliseconds still order.
export function instantMicros(value: string): number | null {
  const match = /^(.*T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(.*)$/u.exec(value);
  if (!match) return null;
  const seconds = Date.parse(`${match[1]}${match[3] || 'Z'}`);
  if (!Number.isFinite(seconds)) return null;
  return seconds * 1000 + Number((match[2] ?? '').padEnd(6, '0'));
}

/** -1, 0 or 1 by the server's (created_at, id) order; null when a time cannot be read. */
function compare(a: { created_at: string; id: string }, b: { at: string; id: string }): number | null {
  const left = instantMicros(a.created_at), right = instantMicros(b.at);
  if (left === null || right === null) return null;
  if (left !== right) return left < right ? -1 : 1;
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

export function threadPracticeMarks(visit: Practice | null, scope: string): ThreadPracticeMark[] {
  if (!visit) return [];
  const marks: ThreadPracticeMark[] = [];
  for (const [key, value] of Object.entries(visit.choices)) {
    let parsed: unknown, mark: unknown;
    try { parsed = JSON.parse(key); mark = JSON.parse(value); } catch { continue; } // swallow-ok: another practice choice's key, not a Threads mark
    if (!Array.isArray(parsed) || parsed[0] !== PREFIX || parsed[1] !== scope || typeof parsed[2] !== 'string') continue;
    if (!Array.isArray(mark) || mark.length !== 3) continue;
    const [channelId, at, id]: unknown[] = mark;
    if (typeof channelId !== 'string' || typeof at !== 'string' || typeof id !== 'string') continue;
    marks.push({ rootId: parsed[2], channelId, at, id });
  }
  return marks;
}

/** The marks back from their JSON form (a stable hook dependency); anything malformed is dropped. */
export function parseThreadPracticeMarks(json: string): ThreadPracticeMark[] {
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { return []; } // swallow-ok: our own serialized marks; malformed means none
  if (!Array.isArray(parsed)) return [];
  const items: unknown[] = parsed;
  const marks: ThreadPracticeMark[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const { rootId, channelId, at, id } = item as Record<string, unknown>;
    if (typeof rootId === 'string' && typeof channelId === 'string' && typeof at === 'string' && typeof id === 'string') marks.push({ rootId, channelId, at, id });
  }
  return marks;
}

/** Record that this visit read the thread through `reply`; a later mark never moves it back. */
export function practiseThreadRead(visit: Practice, scope: string, thread: { rootId: string; channelId: string }, reply: Pick<ThreadMessage, 'id' | 'created_at'>): boolean {
  if (instantMicros(reply.created_at) === null) return false;
  const held = threadPracticeMarks(visit, scope).find((mark) => mark.rootId === thread.rootId);
  if (held && (compare(reply, held) ?? 1) <= 0) return true;
  visit.choose(keyOf(scope, thread.rootId), JSON.stringify([thread.channelId, reply.created_at, reply.id]));
  return true;
}

/** True when the visit's mark covers this row: unread on the server, and no reply newer than the mark. */
export function practiceCovers(mark: ThreadPracticeMark | undefined, row: Pick<ReplyThread, 'unreadReplies' | 'newestReply'>): boolean {
  if (!mark || !(row.unreadReplies > 0)) return false;
  const order = compare(row.newestReply, mark);
  return order !== null && order <= 0;
}

/**
 * The list as this visit sees it. `stillRead` is how many of the visit's marks
 * still hold on the server (practiceMarksStillRead), so the page count matches
 * the tile's even for marked threads on another page.
 */
export function threadsPageForVisit(page: ReplyThreadPage, marks: readonly ThreadPracticeMark[], stillRead: number): ReplyThreadPage {
  if (!marks.length) return page;
  const byRoot = new Map(marks.map((mark) => [mark.rootId, mark]));
  return {
    ...page,
    unreadCount: Math.max(0, page.unreadCount - stillRead),
    items: page.items.map((row) => practiceCovers(byRoot.get(row.rootId), row) ? { ...row, unreadReplies: 0 } : row),
  };
}

/**
 * How many marks still hold: the server has no reply newer than each one
 * (`newerThan` asks get_my_reply_thread_page for replies after the mark). Every
 * mark was taken from a thread the server listed unread, and nothing in a demo
 * visit writes a read marker, so a mark with no newer reply still covers an
 * unread thread. Any failed check fails the whole count, as a failed read does.
 */
export async function practiceMarksStillRead(marks: readonly ThreadPracticeMark[], newerThan: (mark: ThreadPracticeMark) => Promise<boolean>): Promise<number> {
  let held = 0;
  for (const mark of marks) if (!(await newerThan(mark))) held += 1;
  return held;
}

/**
 * Ledger 1782: the server total and the marks that still hold, from one
 * moment. The total is read again after the marks are checked; when it moved
 * meanwhile (a reply landed, an access ended), the marks are checked again
 * against the new total. When it keeps moving, the server's newest total
 * stands with nothing taken off it, never a total lowered from an older read.
 */
export async function visitUnreadTotal(total: number, marks: readonly ThreadPracticeMark[], newerThan: (mark: ThreadPracticeMark) => Promise<boolean>,
  recount: () => Promise<number>): Promise<{ total: number; held: number }> {
  if (!marks.length) return { total, held: 0 };
  let read = total;
  for (let tries = 0; tries < 3; tries += 1) {
    const held = await practiceMarksStillRead(marks, newerThan);
    const again = await recount();
    if (again === read) return { total: read, held };
    read = again;
  }
  return { total: read, held: 0 };
}
