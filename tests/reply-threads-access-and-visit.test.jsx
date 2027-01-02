// #13574 (ledger 1779): F2, a reader whose access ends after it showed the
// thread, and F1, the shared demo visit's Threads marks.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChannelReplyReader } from '../src/features/messaging/ReplyThreads.jsx';
import { countUnreadReplyThreads, loadReplyThreads, markReplyThreadRead } from '../src/features/messaging/replyThreadsApi.js';
import { createVisitReplyReads, visitReplyThreadsClient } from '../src/features/messaging/replyThreadsVisit.js';

vi.mock('../src/lib/LanguageContext.jsx', () => ({ useLang: () => ({ lang: 'en', t: (key) => key }) }));
vi.mock('../src/components/Dialog.jsx', () => ({ Dialog: ({ title, children }) => <section aria-label={title}>{children}</section> }));

const message = (id, at = '2026-12-11T08:00:00Z') => ({ id, body: `${id} text`, author_name: 'Tamarack member', created_at: at });
const readerPage = (replies, hasMore = false) => ({ parent: message('root'), replies, hasMore });
const readerProps = { scope: 'alice', rootId: 'root', channelId: 'channel', threadId: 'thread', title: 'Tamarack channel', onClose: () => {} };
const refused = { code: '42501', message: 'message unavailable' };
const visibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
afterEach(() => {
  vi.useRealTimers();
  if (visibility) Object.defineProperty(document, 'visibilityState', visibility);
  else delete document.visibilityState;
});

async function readyReader(pages) {
  const client = { rpc: vi.fn((name) => Promise.resolve(name === 'get_my_reply_thread_page' ? pages.shift() : { data: null, error: null })) };
  const api = { messageAction: vi.fn() };
  render(<ChannelReplyReader client={client} messagingApi={api} {...readerProps} />);
  await screen.findByText('root text');
  const field = screen.getByRole('textbox', { name: 'replyThreads.write' });
  fireEvent.change(field, { target: { value: 'Typed before the refusal' } });
  expect(screen.getByRole('button', { name: 'replyThreads.send' })).not.toBeDisabled();
  return { client, api, field };
}

describe('a reader that loses access after it showed the thread (F2)', () => {
  it('clears the thread and stops Send when a background refresh is refused, keeping the draft', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    const { api, field } = await readyReader([{ data: readerPage([message('reply-1')]) }, { error: refused }]);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(await screen.findByText('inbox.sourceUnavailable')).toBeInTheDocument();
    expect(screen.queryByText('root text')).toBeNull();
    expect(screen.queryByText('reply-1 text')).toBeNull();
    expect(screen.getByRole('button', { name: 'replyThreads.send' })).toBeDisabled();
    expect(field).toHaveValue('Typed before the refusal');
    fireEvent.submit(field.closest('form'));
    expect(api.messageAction).not.toHaveBeenCalled();
  });

  it('clears the thread and stops Send when the next page is refused', async () => {
    const { field } = await readyReader([{ data: readerPage([message('reply-1')], true) }, { error: refused }]);
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.moreReplies' }));
    expect(await screen.findByText('inbox.sourceUnavailable')).toBeInTheDocument();
    expect(screen.queryByText('reply-1 text')).toBeNull();
    expect(screen.getByRole('button', { name: 'replyThreads.send' })).toBeDisabled();
    expect(field).toHaveValue('Typed before the refusal');
  });

  it('keeps the page and Send through a transient failure, and shows the thread again when access returns', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await readyReader([{ data: readerPage([message('reply-1')]) }, { error: { code: '57014', message: 'soft deadline exceeded' } },
      { error: refused }, { data: readerPage([message('reply-1')]) }]);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(await screen.findByText('replyThreads.loadFailed')).toBeInTheDocument();
    expect(screen.getByText('reply-1 text')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'replyThreads.send' })).not.toBeDisabled();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(await screen.findByText('inbox.sourceUnavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.retry' }));
    expect(await screen.findByText('reply-1 text')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'replyThreads.send' })).not.toBeDisabled();
  });
});

describe('the shared demo visit keeps Threads marks on the page (F1)', () => {
  const row = (newest, unread = 1) => ({ rootId: 'root', channelId: 'channel', threadId: 'thread', channelName: 'Tamarack channel',
    root: message('root'), people: ['Tamarack member'], newestReply: newest, replyCount: 1, unreadReplies: unread, lastActivityAt: newest.created_at });

  it('writes no marker, lowers the list and count for this visit only, and shows a newer reply unread again', async () => {
    let server = { items: [row(message('reply-1', '2026-12-11T08:05:00Z'))], unreadCount: 2, hasMore: false, nextCursor: null };
    const session = { rpc: vi.fn(async (name) => (name === 'list_my_reply_threads' ? { data: server }
      : name === 'count_my_unread_reply_threads' ? { data: server.unreadCount } : { data: null, error: null })) };
    const visit = visitReplyThreadsClient(session, createVisitReplyReads());
    expect((await loadReplyThreads(visit)).unreadCount).toBe(2);
    await markReplyThreadRead(visit, 'root', message('reply-1', '2026-12-11T08:05:00Z'));
    expect(session.rpc).not.toHaveBeenCalledWith('mark_reply_thread_read', expect.anything());
    const lowered = await loadReplyThreads(visit);
    expect(lowered.items[0].unreadReplies).toBe(0);
    expect(lowered.unreadCount).toBe(1);
    expect(await countUnreadReplyThreads(visit)).toBe(1);
    // Another visitor's client (the same persona) still reads the server.
    expect(await countUnreadReplyThreads(visitReplyThreadsClient(session, createVisitReplyReads()))).toBe(2);
    expect(await countUnreadReplyThreads(session)).toBe(2);
    // An older mark never moves the visit's watermark back.
    await markReplyThreadRead(visit, 'root', message('reply-0', '2026-12-11T08:01:00Z'));
    expect((await loadReplyThreads(visit)).items[0].unreadReplies).toBe(0);
    // A newer reply arrives: it is unread again and counted again.
    server = { ...server, items: [row(message('reply-2', '2026-12-11T08:09:00Z'))] };
    const newer = await loadReplyThreads(visit);
    expect(newer.items[0].unreadReplies).toBe(1);
    expect(newer.unreadCount).toBe(2);
    expect(await countUnreadReplyThreads(visit)).toBe(2);
  });

  it('passes server refusals and malformed answers through unchanged', async () => {
    const session = { rpc: vi.fn().mockResolvedValueOnce({ error: refused }).mockResolvedValueOnce({ data: 'x' }) };
    const visit = visitReplyThreadsClient(session, createVisitReplyReads());
    await expect(loadReplyThreads(visit)).rejects.toMatchObject({ code: '42501' });
    await expect(countUnreadReplyThreads(visit)).rejects.toThrow('Threads unavailable');
    // Only the four Threads calls are answered; anything else never reaches the session.
    await expect(visit.rpc('mark_chapter_space_read', { p_space_id: 'space' })).resolves.toMatchObject({ error: { code: '42501' } });
    expect(session.rpc).toHaveBeenCalledTimes(2);
    expect(visitReplyThreadsClient(session, null)).toBe(session);
    expect(visitReplyThreadsClient(null, createVisitReplyReads())).toBeNull();
  });
});
