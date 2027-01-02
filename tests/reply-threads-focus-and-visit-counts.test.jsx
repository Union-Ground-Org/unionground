// #13574, ledger 1779 F3 and ledger 1782 (website Threads follow-up).
// F3: the automatic list refresh keeps the list and the control a person is
// on; a row that is gone, or a refresh that fails, hands focus to the
// Threads heading instead of dropping it on the page.
// 1782: the shared demo visit lowers an unread total only by marked threads
// the server still lists, still counts unread, and whose newest reply the
// visit's mark covers; a thread whose access ended, or that has a newer reply
// on another page, is never subtracted, and nothing is written.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelReplyReader, ReplyThreadsList } from '../src/features/messaging/ReplyThreads.jsx';
import { countUnreadReplyThreads, loadReplyThreads, markReplyThreadRead } from '../src/features/messaging/replyThreadsApi.js';
import { createVisitReplyReads, visitReplyThreadsClient } from '../src/features/messaging/replyThreadsVisit.js';

const language = vi.hoisted(() => ({ lang: 'en' }));
vi.mock('../src/lib/LanguageContext.jsx', () => ({ useLang: () => ({ lang: language.lang, t: (key) => key }) }));
vi.mock('../src/components/Dialog.jsx', () => ({ Dialog: ({ title, children }) => <section aria-label={title}>{children}</section> }));

const message = (id, at = '2026-12-11T08:00:00Z') => ({ id, body: `${id} text`, body_es: `${id} texto`, author_name: 'Tamarack member', created_at: at });
const row = (rootId, newest, unread = 1) => ({ rootId, channelId: `channel-${rootId}`, threadId: `thread-${rootId}`,
  channelName: `Channel ${rootId}`, channelNameEs: `Canal ${rootId}`, root: { ...message(rootId), id: rootId },
  people: ['Tamarack member'], newestReply: newest, replyCount: 1, unreadReplies: unread, lastActivityAt: newest.created_at });
const page = (items, unreadCount, nextCursor = null) => ({ items, unreadCount, hasMore: Boolean(nextCursor), nextCursor });
const visibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});
afterEach(() => {
  vi.useRealTimers();
  language.lang = 'en';
  if (visibility) Object.defineProperty(document, 'visibilityState', visibility);
  else delete document.visibilityState;
});

async function tick() {
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
}

describe.each(['en', 'es'])('the automatic Threads refresh keeps keyboard focus (1779 F3, %s)', (lang) => {
  const channel = (id) => (lang === 'es' ? `Canal ${id}` : `Channel ${id}`);
  const first = [row('a', message('reply-a', '2026-12-11T08:05:00Z')), row('b', message('reply-b', '2026-12-11T08:04:00Z'))];

  function listed(answers) {
    language.lang = lang;
    const client = { rpc: vi.fn(() => Promise.resolve(answers.shift())) };
    const view = render(<ReplyThreadsList client={client} scope="alice" onOpen={() => {}} />);
    return { client, ...view };
  }

  it('keeps the row and the focused control mounted when the refreshed page still holds it', async () => {
    let resolveRefresh;
    const { client } = listed([{ data: page(first, 2) }, new Promise((resolve) => { resolveRefresh = resolve; })]);
    const marks = await screen.findAllByRole('button', { name: 'replyThreads.markRead' });
    marks[1].focus();
    await tick();
    expect(client.rpc).toHaveBeenCalledTimes(2);
    // While the refresh is out, the list stays on screen and focus stays put.
    expect(screen.queryByText('replyThreads.loading')).toBeNull();
    expect(document.activeElement).toBe(marks[1]);
    await act(async () => { resolveRefresh({ data: page([first[0], row('b', message('reply-b2', '2026-12-11T08:06:00Z'))], 2) }); });
    expect(await screen.findByText('reply-b2 ' + (lang === 'es' ? 'texto' : 'text'))).toBeInTheDocument();
    expect(document.activeElement).toBe(marks[1]);
    expect(marks[1].isConnected).toBe(true);
    expect(screen.getByRole('button', { name: channel('b') })).toBeInTheDocument();
  });

  it('keeps Older threads focused through the refresh of the first page', async () => {
    const next = { rootId: 'b', lastActivityAt: first[1].lastActivityAt };
    let resolveRefresh;
    listed([{ data: page(first, 2, next) }, new Promise((resolve) => { resolveRefresh = resolve; })]);
    const older = await screen.findByRole('button', { name: 'replyThreads.older' });
    older.focus();
    await tick();
    expect(document.activeElement).toBe(older);
    await act(async () => { resolveRefresh({ data: page(first, 2, next) }); });
    expect(document.activeElement).toBe(older);
  });

  it('hands focus to the Threads heading when the focused row is gone after the refresh', async () => {
    listed([{ data: page(first, 2) }, { data: page([first[1]], 1) }]);
    const replies = await screen.findAllByRole('button', { name: 'replyThreads.reply' });
    replies[0].focus();
    await tick();
    expect(screen.queryByRole('button', { name: channel('a') })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'replyThreads.title' }));
  });

  it('shows the failure, drops the old rows and hands focus to the heading when the refresh fails', async () => {
    listed([{ data: page(first, 2) }, { error: { code: '57014', message: 'soft deadline exceeded' } }, { data: page([first[1]], 1) }]);
    const marks = await screen.findAllByRole('button', { name: 'replyThreads.markRead' });
    marks[0].focus();
    await tick();
    expect(await screen.findByText('replyThreads.loadFailed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: channel('a') })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'replyThreads.title' }));
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.retry' }));
    expect(await screen.findByRole('button', { name: channel('b') })).toBeInTheDocument();
  });

  it('drops a refused list on refresh and shows no row of it again', async () => {
    listed([{ data: page(first, 2) }, { error: { code: '42501', message: 'step-up required' } }]);
    await screen.findByRole('button', { name: channel('a') });
    await tick();
    expect(await screen.findByText('replyThreads.loadFailed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: channel('a') })).toBeNull();
    expect(screen.queryByText(/reply-a/)).toBeNull();
  });

  it('never shows the old account rows after an account change during a refresh', async () => {
    let resolveOld;
    const answers = [{ data: page(first, 2) }, new Promise((resolve) => { resolveOld = resolve; }),
      { data: page([row('c', message('reply-c', '2026-12-11T08:07:00Z'))], 1) }];
    const { rerender, client } = listed(answers);
    await screen.findByRole('button', { name: channel('a') });
    await tick();
    rerender(<ReplyThreadsList client={client} scope="bob" onOpen={() => {}} />);
    expect(await screen.findByRole('button', { name: channel('c') })).toBeInTheDocument();
    await act(async () => { resolveOld({ data: page(first, 2) }); });
    expect(screen.queryByRole('button', { name: channel('a') })).toBeNull();
    expect(screen.getByRole('button', { name: channel('c') })).toBeInTheDocument();
  });

  it('keeps the reader field and More replies focused through its background refresh', async () => {
    language.lang = lang;
    const reader = (replies, hasMore) => ({ data: { parent: message('root'), replies, hasMore } });
    const answers = [reader([message('reply-1')], true), reader([message('reply-1')], true)];
    const client = { rpc: vi.fn((name) => Promise.resolve(name === 'get_my_reply_thread_page' ? answers.shift() : { data: null, error: null })) };
    render(<ChannelReplyReader client={client} messagingApi={{ messageAction: vi.fn() }} scope="alice" rootId="root"
      channelId="channel" threadId="thread" title="Channel" onClose={() => {}} />);
    const more = await screen.findByRole('button', { name: 'replyThreads.moreReplies' });
    more.focus();
    await tick();
    expect(client.rpc.mock.calls.filter(([name]) => name === 'get_my_reply_thread_page')).toHaveLength(2);
    expect(document.activeElement).toBe(more);
  });
});

describe('the shared demo visit lowers unread totals only by threads it can still prove (1782)', () => {
  const reply = (id, minute) => message(id, `2026-12-11T08:${String(minute).padStart(2, '0')}:00Z`);
  function server(initial) {
    const state = { pages: initial.pages, unreadCount: initial.unreadCount, fail: null };
    const session = { rpc: vi.fn(async (name, args = {}) => {
      if (name === 'count_my_unread_reply_threads') return { data: state.unreadCount };
      if (name !== 'list_my_reply_threads') return { data: null, error: null };
      if (state.fail) return { data: null, error: state.fail };
      const at = state.pages.findIndex((items, index) => (index === 0 ? !args.p_after_id : state.pages[index - 1].at(-1).rootId === args.p_after_id));
      const items = state.pages[at] ?? [];
      const next = at < state.pages.length - 1 ? { rootId: items.at(-1).rootId, lastActivityAt: items.at(-1).lastActivityAt } : null;
      return { data: page(items, state.unreadCount, next) };
    }) };
    return { state, session };
  }

  it('counts B again once access to the marked thread A has ended', async () => {
    const { state, session } = server({ pages: [[row('a', reply('ra', 5)), row('b', reply('rb', 4))]], unreadCount: 2 });
    const visit = visitReplyThreadsClient(session, createVisitReplyReads());
    expect((await loadReplyThreads(visit)).unreadCount).toBe(2);
    await markReplyThreadRead(visit, 'a', reply('ra', 5));
    expect(await countUnreadReplyThreads(visit)).toBe(1);
    // Access to A ends: the server lists only B and counts it.
    state.pages = [[row('b', reply('rb', 4))]];
    state.unreadCount = 1;
    expect(await countUnreadReplyThreads(visit)).toBe(1);
    const listed = await loadReplyThreads(visit);
    expect(listed.unreadCount).toBe(1);
    expect(listed.items.map((item) => item.rootId)).toEqual(['b']);
    expect(session.rpc).not.toHaveBeenCalledWith('mark_reply_thread_read', expect.anything());
  });

  it('counts a marked thread again when a newer reply reaches it on a page the visitor is not on', async () => {
    const twenty = Array.from({ length: 20 }, (_, n) => row(`p${n}`, reply(`r${n}`, 40 - n), 0));
    const { state, session } = server({ pages: [twenty, [row('a', reply('ra', 5)), row('b', reply('rb', 4))]], unreadCount: 2 });
    const visit = visitReplyThreadsClient(session, createVisitReplyReads());
    const older = await loadReplyThreads(visit, { rootId: 'p19', lastActivityAt: twenty[19].lastActivityAt });
    expect(older.items.map((item) => item.rootId)).toEqual(['a', 'b']);
    await markReplyThreadRead(visit, 'a', reply('ra', 5));
    // Read from the first page, the walk still finds A on the second and lowers the total.
    expect((await loadReplyThreads(visit)).unreadCount).toBe(1);
    expect(await countUnreadReplyThreads(visit)).toBe(1);
    // A newer reply to A: the count alone must not keep subtracting it.
    state.pages = [twenty, [row('a', reply('ra2', 7), 2), row('b', reply('rb', 4))]];
    expect(await countUnreadReplyThreads(visit)).toBe(2);
    expect((await loadReplyThreads(visit)).unreadCount).toBe(2);
  });

  it('keeps the server total, never a lowered guess, when the walk fails or cannot reach a marked thread', async () => {
    const { state, session } = server({ pages: [[row('a', reply('ra', 5)), row('b', reply('rb', 4))]], unreadCount: 2 });
    const visit = visitReplyThreadsClient(session, createVisitReplyReads());
    await loadReplyThreads(visit);
    await markReplyThreadRead(visit, 'a', reply('ra', 5));
    state.fail = { code: '57014', message: 'soft deadline exceeded' };
    expect(await countUnreadReplyThreads(visit)).toBe(2);
    state.fail = null;
    expect(await countUnreadReplyThreads(visit)).toBe(1);
    // A walk read that throws fails the count; nothing lowered is shown.
    const thrown = visitReplyThreadsClient({ rpc: vi.fn(async (name) => {
      if (name === 'count_my_unread_reply_threads') return { data: 2 };
      throw new Error('network down');
    }) }, { marks: new Map([['a', reply('ra', 5)]]) });
    await expect(countUnreadReplyThreads(thrown)).rejects.toThrow('network down');
    // A marked thread further back than the walk reads is not subtracted.
    const filler = (p) => Array.from({ length: 20 }, (_, n) => row(`f${p}-${n}`, reply(`rf${p}-${n}`, 59), 0));
    state.pages = [...Array.from({ length: 10 }, (_, p) => filler(p)), [row('a', reply('ra', 5)), row('b', reply('rb', 4))]];
    expect(await countUnreadReplyThreads(visit)).toBe(2);
    expect(session.rpc.mock.calls.filter(([name]) => name === 'list_my_reply_threads').length).toBeLessThan(40);
  });

  it('reads no extra page while the visit has marked nothing', async () => {
    const { session } = server({ pages: [[row('a', reply('ra', 5))]], unreadCount: 1 });
    const visit = visitReplyThreadsClient(session, createVisitReplyReads());
    expect(await countUnreadReplyThreads(visit)).toBe(1);
    expect((await loadReplyThreads(visit)).unreadCount).toBe(1);
    expect(session.rpc.mock.calls.map(([name]) => name)).toEqual(['count_my_unread_reply_threads', 'list_my_reply_threads']);
  });

  it('starts a new visit with no marks after an account change', async () => {
    const { session } = server({ pages: [[row('a', reply('ra', 5))]], unreadCount: 1 });
    const first = visitReplyThreadsClient(session, createVisitReplyReads());
    await markReplyThreadRead(first, 'a', reply('ra', 5));
    expect(await countUnreadReplyThreads(first)).toBe(0);
    expect(await countUnreadReplyThreads(visitReplyThreadsClient(session, createVisitReplyReads()))).toBe(1);
  });
});
