import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChannelReplyReader, ReplyThreadsList, useReplyThreadsCount } from '../src/features/messaging/ReplyThreads.jsx';

vi.mock('../src/lib/LanguageContext.jsx', () => ({ useLang: () => ({ lang: 'en', t: (key) => key }) }));
vi.mock('../src/components/Dialog.jsx', () => ({ Dialog: ({ title, children }) => <section aria-label={title}>{children}</section> }));

const message = (id, body = id) => ({ id, body, author_name: 'Tamarack member', created_at: '2026-12-11T08:00:00Z' });
const thread = { rootId: 'root', channelId: 'channel', threadId: 'thread', channelName: 'Tamarack channel',
  root: message('root'), people: ['Tamarack member'], newestReply: message('reply-1'), replyCount: 1,
  unreadReplies: 1, lastActivityAt: '2026-12-11T08:00:00Z' };
const listPage = { items: [thread], unreadCount: 1, hasMore: false, nextCursor: null };
const readerPage = (replies, hasMore = false) => ({ parent: message('root'), replies, hasMore });
const readerProps = { scope: 'alice', rootId: 'root', channelId: 'channel', title: 'Tamarack channel', onClose: () => {} };
const visibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
afterEach(() => {
  vi.useRealTimers();
  if (visibility) Object.defineProperty(document, 'visibilityState', visibility);
  else delete document.visibilityState;
});

it('refreshes the mounted badge while visible and recovers a failed count', async () => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  const client = { rpc: vi.fn().mockResolvedValueOnce({ data: 0 })
    .mockResolvedValueOnce({ error: new Error('offline') }).mockResolvedValue({ data: 2 }) };
  const hook = renderHook(() => useReplyThreadsCount(client, 'alice'));
  await act(async () => {});
  expect(hook.result.current[0]).toBe(0);
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(client.rpc).toHaveBeenCalledTimes(2);
  expect(hook.result.current[0]).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(hook.result.current[0]).toBe(2);
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(client.rpc).toHaveBeenCalledTimes(3);
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  await act(async () => { fireEvent(document, new Event('visibilitychange')); });
  expect(client.rpc).toHaveBeenCalledTimes(4);
  hook.unmount();
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(client.rpc).toHaveBeenCalledTimes(4);
});

it('refreshes the displayed reply page without moving pages or replacing the draft', async () => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  let incoming = false, failNext = false;
  const client = { rpc: vi.fn((name, args) => {
    if (name !== 'get_my_reply_thread_page') return Promise.resolve({ data: null });
    if (failNext) { failNext = false; return Promise.reject(new Error('offline')); }
    return Promise.resolve({ data: args.p_after_id
      ? readerPage([message('reply-2'), ...(incoming ? [message('reply-3', 'An incoming reply')] : [])])
      : readerPage([message('reply-1')], true) });
  }) };
  render(<ChannelReplyReader {...readerProps} client={client} messagingApi={{ messageAction: vi.fn() }} />);
  await act(async () => {});
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'replyThreads.moreReplies' })); });
  const field = screen.getByRole('textbox');
  fireEvent.change(field, { target: { value: 'My unsent draft' } });
  field.focus();
  incoming = true;
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(screen.getByText('An incoming reply')).toBeTruthy();
  expect(field).toHaveValue('My unsent draft');
  expect(field).toHaveFocus();
  const reads = client.rpc.mock.calls.filter(([name]) => name === 'get_my_reply_thread_page');
  expect(reads.at(-1)[1].p_after_id).toBe('reply-1');
  expect(screen.getByRole('button', { name: 'replyThreads.firstReplies' })).toBeTruthy();
  failNext = true;
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(screen.getByRole('alert')).toHaveTextContent('replyThreads.loadFailed');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'replyThreads.retry' })); });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(field).toHaveValue('My unsent draft');
  expect(client.rpc.mock.calls.filter(([name]) => name === 'get_my_reply_thread_page').at(-1)[1].p_after_id).toBe('reply-1');
});

it('releases Mark as read pending state after a concurrent list refresh', async () => {
  let finishMark;
  const client = { rpc: vi.fn((name) => name === 'mark_reply_thread_read'
    ? new Promise(resolve => { finishMark = resolve; }) : Promise.resolve({ data: listPage })) };
  render(<ReplyThreadsList client={client} scope="alice" onOpen={vi.fn()} />);
  await screen.findByRole('button', { name: 'replyThreads.markRead' });
  fireEvent.click(screen.getByRole('button', { name: 'replyThreads.markRead' }));
  expect(screen.getByRole('button', { name: 'replyThreads.markRead' })).toHaveAttribute('aria-busy', 'true');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'replyThreads.refresh' })); });
  await act(async () => { finishMark({ data: null }); });
  expect(screen.getByRole('button', { name: 'replyThreads.markRead' })).not.toHaveAttribute('aria-busy', 'true');
});

it('rejects a pre-failure page as delivery proof and unlocks only after a new complete reread', async () => {
  let finishOldPage, nextPages = 0;
  const client = { rpc: vi.fn((name, args) => {
    if (name !== 'get_my_reply_thread_page') return Promise.resolve({ data: null });
    if (!args.p_after_id) return Promise.resolve({ data: readerPage([message('reply-1')], true) });
    if (++nextPages === 1) return new Promise(resolve => { finishOldPage = resolve; });
    return Promise.resolve({ data: readerPage([message('reply-2')]) });
  }) };
  const api = { messageAction: vi.fn().mockRejectedValue(Object.assign(new TypeError('Failed to fetch'), { keyless: true })) };
  render(<ChannelReplyReader {...readerProps} client={client} messagingApi={api} />);
  const field = await screen.findByRole('textbox');
  await screen.findByRole('button', { name: 'replyThreads.moreReplies' });
  fireEvent.change(field, { target: { value: 'Keep this draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'replyThreads.moreReplies' }));
  fireEvent.submit(field.closest('form'));
  await screen.findByText('replyThreads.unconfirmed');
  await act(async () => { finishOldPage({ data: readerPage([message('reply-2')]) }); });
  expect(screen.getByRole('button', { name: 'replyThreads.send' })).toBeDisabled();
  expect(field).toHaveValue('Keep this draft');
  fireEvent.click(screen.getByRole('button', { name: 'replyThreads.checkDelivery' }));
  await screen.findByRole('button', { name: 'replyThreads.moreReplies' });
  expect(screen.getByRole('button', { name: 'replyThreads.send' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'replyThreads.moreReplies' }));
  await act(async () => {});
  expect(screen.getByRole('button', { name: 'replyThreads.send' })).not.toBeDisabled();
  expect(api.messageAction).toHaveBeenCalledTimes(1);
});

it('1638 retries the exact failed background page before offering the next page', async () => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  let failNext = false;
  const client = { rpc: vi.fn((name, args) => {
    if (name !== 'get_my_reply_thread_page') return Promise.resolve({ data: null });
    if (failNext) { failNext = false; return Promise.reject(new Error('offline')); }
    return Promise.resolve({ data: readerPage([message(args.p_after_id === 'reply-2' ? 'reply-3'
      : args.p_after_id ? 'reply-2' : 'reply-1')], true) });
  }) };
  render(<ChannelReplyReader {...readerProps} client={client} messagingApi={{ messageAction: vi.fn() }} />);
  await act(async () => {});
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'replyThreads.moreReplies' })); });
  failNext = true;
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'replyThreads.retry' })); });
  expect(client.rpc.mock.calls.filter(([name]) => name === 'get_my_reply_thread_page').at(-1)[1].p_after_id).toBe('reply-1');
  expect(screen.queryByRole('alert')).toBeNull();
  failNext = true;
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'replyThreads.moreReplies' })); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'replyThreads.retry' })); });
  expect(client.rpc.mock.calls.filter(([name]) => name === 'get_my_reply_thread_page').at(-1)[1].p_after_id).toBe('reply-2');
  expect(screen.getByText('reply-3')).toBeTruthy();
});

it('1638 retains scoped practice replies across refresh and pagination without marking them read', async () => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  const client = { rpc: vi.fn((name, args) => Promise.resolve({ data: name === 'get_my_reply_thread_page'
    ? readerPage([message(args.p_after_id ? 'reply-2' : 'reply-1')], !args.p_after_id) : null })) };
  const api = { messageAction: vi.fn(), practiceMessageAction: vi.fn().mockResolvedValue(message('practice-1', 'My practice reply')) };
  const view = render(<ChannelReplyReader {...readerProps} client={client} messagingApi={api} />);
  await act(async () => {});
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'replyThreads.moreReplies' })); });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'My practice reply' } });
  await act(async () => { fireEvent.submit(screen.getByRole('textbox').closest('form')); });
  expect(screen.getByText('My practice reply')).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(screen.getByText('My practice reply')).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'replyThreads.firstReplies' })); });
  expect(screen.queryByText('My practice reply')).toBeNull();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'replyThreads.moreReplies' })); });
  expect(screen.getByText('My practice reply')).toBeTruthy();
  const marked = client.rpc.mock.calls.filter(([name]) => name === 'mark_reply_thread_read')
    .map(([, args]) => args.p_read_through_id);
  expect(marked).toContain('reply-2');
  expect(marked).not.toContain('practice-1');
  view.rerender(<ChannelReplyReader {...readerProps} scope="bob" client={client} messagingApi={api} />);
  await act(async () => {});
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'replyThreads.moreReplies' })); });
  expect(screen.queryByText('My practice reply')).toBeNull();
  expect(api.messageAction).not.toHaveBeenCalled();
});
