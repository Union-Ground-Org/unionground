import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ReplyThreadsList, ChannelReplyReader, useReplyThreadsCount } from '../src/features/messaging/ReplyThreads.jsx';
import { loadReplyThreads, loadReplyThreadPage, countUnreadReplyThreads, markReplyThreadRead } from '../src/features/messaging/replyThreadsApi.js';
import { channelUnreadCount } from '../src/features/messaging/unread.js';

vi.mock('../src/lib/LanguageContext.jsx', () => ({ useOrganizationTranslator: () => (_lang, key) => key, useLang: () => ({ lang: 'en', regionalFormats: undefined, t: (key, values = {}) => `${key}${Object.values(values).length ? ` ${Object.values(values).join(' ')}` : ''}` }) }));
vi.mock('../src/components/Dialog.jsx', () => ({ Dialog: ({ title, children }) => <section aria-label={title}>{children}</section> }));

const message = (id, body = 'Thread body') => ({ id, body, author_name: 'Tamarack member', created_at: '2026-12-10T12:00:00Z' });
const row = (id = 'root-1') => ({ rootId: id, channelId: 'space-1', channelName: 'Tamarack channel', threadId: 'thread-1', root: message(id), people: ['Tamarack member'], newestReply: message('reply-1', 'Latest reply'), replyCount: 2, unreadReplies: 1, lastActivityAt: '2026-12-10T12:00:00Z' });
const page = (items = [row()], extra = {}) => ({ items, unreadCount: 1, hasMore: false, nextCursor: null, ...extra });

describe('reply thread API', () => {
  it('refuses unavailable clients, server refusals and invalid targeted pages', async () => {
    for (const operation of [() => loadReplyThreads(null), () => countUnreadReplyThreads(null),
      () => loadReplyThreadPage(null, 'root', 'channel'), () => markReplyThreadRead(null, 'root', message('reply'))]) {
      await expect(operation()).rejects.toThrow();
    }
    const client = { rpc: vi.fn().mockResolvedValue({ error: new Error('refused') }) };
    for (const operation of [() => loadReplyThreads(client), () => countUnreadReplyThreads(client),
      () => loadReplyThreadPage(client, 'root', 'channel'), () => markReplyThreadRead(client, 'root', message('reply'))]) {
      await expect(operation()).rejects.toThrow('refused');
    }
    await expect(markReplyThreadRead(client, '', message('reply'))).rejects.toThrow();
    await expect(markReplyThreadRead(client, 'root', { id: 'invalid' })).rejects.toThrow();
    for (const data of [page([row()], { hasMore: true }), page([{ ...row(), people: [null] }]),
      page([{ ...row(), root: message('different-root') }]), page([{ ...row(), newestReply: message('reply', null) }])]) {
      client.rpc.mockResolvedValue({ data });
      await expect(loadReplyThreads(client)).rejects.toThrow();
    }
    for (const data of [{ parent: message('different'), replies: [], hasMore: false },
      { parent: message('root'), replies: [], hasMore: true },
      { parent: message('root'), replies: [{ id: 'bad' }], hasMore: false }]) {
      client.rpc.mockResolvedValue({ data });
      await expect(loadReplyThreadPage(client, 'root', 'channel')).rejects.toThrow();
    }
    client.rpc.mockResolvedValue({ data: 3 });
    await expect(countUnreadReplyThreads(client)).resolves.toBe(3);
  });
  it('counts website channel posts once, leaving replies to Threads', () => {
    const posts = [{ ...message('root'), author_id: 'bob' }, { ...message('reply'), author_id: 'bob', parent_post_id: 'root' }];
    expect(channelUnreadCount(posts, null, 'alice', { includeReplies: false })).toBe(1);
    // Native opts into the website predicate when its Threads destination ships.
    expect(channelUnreadCount(posts, null, 'alice')).toBe(2);
  });
  it('keeps a failed or malformed list/count distinct from an empty one', async () => {
    await expect(loadReplyThreads({ rpc: vi.fn().mockResolvedValue({ data: null }) })).rejects.toThrow();
    await expect(loadReplyThreads({ rpc: vi.fn().mockResolvedValue({ data: { items: [] } }) })).rejects.toThrow();
    await expect(countUnreadReplyThreads({ rpc: vi.fn().mockResolvedValue({ data: null }) })).rejects.toThrow();
    const client = { rpc: vi.fn().mockResolvedValue({ data: page([]) }) };
    await expect(loadReplyThreads(client)).resolves.toEqual(page([]));
  });
  it('uses the server cursor and the exact displayed reply watermark', async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: page() }) };
    const cursor = { lastActivityAt: row().lastActivityAt, rootId: 'root-2' };
    await loadReplyThreads(client, cursor);
    expect(client.rpc).toHaveBeenCalledWith('list_my_reply_threads', { p_after_at: cursor.lastActivityAt, p_after_id: cursor.rootId, p_limit: 20 });
    client.rpc.mockResolvedValue({ data: null, error: null });
    await markReplyThreadRead(client, 'root-1', row().newestReply);
    expect(client.rpc).toHaveBeenLastCalledWith('mark_reply_thread_read', { p_root_id: 'root-1', p_read_through_at: row().newestReply.created_at, p_read_through_id: 'reply-1' });
  });
});

describe('website Threads', () => {
  it('fences the badge against a late old-account count and keeps a failed count unknown', async () => {
    let resolveOld;
    const old = { rpc: vi.fn(() => new Promise(resolve => { resolveOld = resolve; })) };
    const next = { rpc: vi.fn().mockResolvedValue({ error: new Error('offline') }) };
    const hook = renderHook(({ client, scope }) => useReplyThreadsCount(client, scope), { initialProps: { client: old, scope: 'alice' } });
    expect(hook.result.current[0]).toBeNull();
    hook.rerender({ client: next, scope: 'bob' });
    await act(async () => { resolveOld({ data: 7 }); });
    expect(hook.result.current[0]).toBeNull();
    next.rpc.mockResolvedValue({ data: 2 });
    hook.rerender({ client: next, scope: 'bob-new-channel' });
    await waitFor(() => expect(hook.result.current[0]).toBe(2));
    hook.rerender({ client: null, scope: 'signed-out' });
    expect(hook.result.current[0]).toBeNull();
  });
  it('retains an unread row after Mark fails and refreshes the active page on return', async () => {
    const cursor = { lastActivityAt: row().lastActivityAt, rootId: 'root-1' };
    const client = { rpc: vi.fn().mockResolvedValue({ data: page([row()], { hasMore: true, nextCursor: cursor }) }) };
    const open = vi.fn();
    render(<ReplyThreadsList client={client} scope="alice" onOpen={open} formatWhen={() => 'Today'} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tamarack channel' }));
    expect(open).toHaveBeenCalledWith(row(), false);
    expect(screen.getByText('Today')).toBeTruthy();
    client.rpc.mockResolvedValue({ error: new Error('refused') });
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.markRead' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('replyThreads.markFailed');
    expect(screen.getByText('replyThreads.unread')).toBeTruthy();
    client.rpc.mockResolvedValue({ data: page() });
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.older' }));
    await screen.findByRole('button', { name: 'replyThreads.newest' });
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.newest' }));
    await waitFor(() => expect(client.rpc).toHaveBeenLastCalledWith('list_my_reply_threads', { p_after_at: null, p_after_id: null, p_limit: 20 }));
    fireEvent(document, new Event('visibilitychange'));
    fireEvent.click(await screen.findByRole('button', { name: 'replyThreads.refresh' }));
    await screen.findByText('Tamarack channel');
  });
  it('shows the real thread, opens Reply in its channel, and marks without removing a read row', async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: page() }) };
    const open = vi.fn();
    render(<ReplyThreadsList client={client} scope="alice" onOpen={open} />);
    expect(await screen.findByText('Tamarack channel')).toBeTruthy();
    expect(screen.getByText(/Latest reply/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.reply' }));
    expect(open).toHaveBeenCalledWith(row(), true);
    client.rpc.mockImplementation((name) => Promise.resolve({ data: name === 'list_my_reply_threads' ? page([{ ...row(), unreadReplies: 0 }], { unreadCount: 0 }) : null }));
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.markRead' }));
    await waitFor(() => expect(screen.queryByText('replyThreads.unread')).toBeNull());
    expect(screen.getByText('Tamarack channel')).toBeTruthy();
  });
  it('shows a failed load with Retry and refuses an old account response', async () => {
    let finish;
    const oldClient = { rpc: vi.fn(() => new Promise((resolve) => { finish = resolve; })) };
    const client = { rpc: vi.fn().mockRejectedValue(new Error('offline')) };
    const view = render(<ReplyThreadsList client={oldClient} scope="alice" onOpen={vi.fn()} />);
    await waitFor(() => expect(finish).toBeTruthy());
    view.rerender(<ReplyThreadsList client={client} scope="bob" onOpen={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('replyThreads.loadFailed');
    finish({ data: page() });
    await Promise.resolve();
    expect(screen.queryByText('Tamarack channel')).toBeNull();
    client.rpc.mockResolvedValue({ data: page([]) });
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.retry' }));
    expect(await screen.findByText('replyThreads.empty')).toBeTruthy();
  });
  it('pages with a bounded cursor and keeps a page failure distinct from an empty list', async () => {
    const cursor = { lastActivityAt: row().lastActivityAt, rootId: 'root-1' };
    const client = { rpc: vi.fn().mockResolvedValueOnce({ data: page([row()], { hasMore: true, nextCursor: cursor }) }).mockRejectedValueOnce(new Error('offline')) };
    render(<ReplyThreadsList client={client} scope="alice" onOpen={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'replyThreads.older' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('replyThreads.loadFailed');
    expect(screen.queryByText('replyThreads.empty')).toBeNull();
    client.rpc.mockResolvedValue({ data: page([row('root-2')], { unreadCount: 0 }) });
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.retry' }));
    await screen.findByText('Tamarack channel');
    expect(client.rpc).toHaveBeenLastCalledWith('list_my_reply_threads', { p_after_at: cursor.lastActivityAt, p_after_id: cursor.rootId, p_limit: 20 });
  });
});

describe('channel reply reader', () => {
  it('shows the place of a removed post and reply, without a name or the fixed sentence as if somebody wrote it', async () => {
    const gone = (id) => ({ ...message(id, 'This post was removed.'), removed_at: '2026-12-24T15:00:00Z' });
    const client = { rpc: vi.fn((name) => Promise.resolve(name === 'mark_reply_thread_read' ? {} : { data: { parent: gone('root-1'), replies: [gone('reply-1'), message('reply-2', 'Still here')], hasMore: false } })) };
    render(<ChannelReplyReader client={client} scope="alice" rootId="root-1" channelId="space-1" title="Channel" messagingApi={{ messageAction: vi.fn() }} onClose={vi.fn()} />);
    expect(await screen.findByText('Still here')).toBeVisible();
    expect(document.querySelectorAll('time[datetime="2026-12-24T15:00:00Z"]')).toHaveLength(2);
    expect(screen.getAllByText('Tamarack member')).toHaveLength(1);
  });
  it('keeps the words and says why when the channel takes no post now', async () => {
    const client = { rpc: vi.fn((name) => Promise.resolve(name === 'mark_reply_thread_read' ? {} : { data: { parent: message('root-1'), replies: [], hasMore: false } })) };
    const api = { messageAction: vi.fn().mockRejectedValue(Object.assign(new Error('no post'), { code: '42501', hint: 'channel-read-only' })) };
    render(<ChannelReplyReader client={client} scope="alice" rootId="root-1" channelId="space-1" title="Channel" messagingApi={api} onClose={vi.fn()} />);
    await screen.findByText('Thread body');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'My answer' } });
    fireEvent.submit(document.querySelector('form'));
    expect(await screen.findByRole('alert')).toHaveTextContent('channelModeration.posting.readOnly');
    expect(screen.getByRole('textbox')).toHaveValue('My answer');
  });
  it('recovers failed initial, read-marker and next-page requests without losing the root', async () => {
    let first = true, markFails = true, nextFails = true;
    const client = { rpc: vi.fn((name, args) => {
      if (name === 'mark_reply_thread_read') return Promise.resolve(markFails ? { error: new Error('refused') } : {});
      if (first) { first = false; return Promise.reject(new Error('offline')); }
      if (args.p_after_id && nextFails) { nextFails = false; return Promise.reject(new Error('offline')); }
      return Promise.resolve({ data: { parent: message('root-1'), replies: [message(args.p_after_id ? 'reply-2' : 'reply-1')], hasMore: !args.p_after_id } });
    }) };
    render(<ChannelReplyReader client={client} scope="alice" rootId="root-1" channelId="space-1" title="Channel" messagingApi={{ messageAction: vi.fn() }} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'replyThreads.retry' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('replyThreads.markFailed');
    markFails = false;
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.moreReplies' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('replyThreads.loadFailed');
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.retry' }));
    fireEvent.click(await screen.findByRole('button', { name: 'replyThreads.firstReplies' }));
    await screen.findByRole('button', { name: 'replyThreads.moreReplies' });
    fireEvent(document, new Event('visibilitychange'));
    await screen.findByRole('button', { name: 'replyThreads.moreReplies' });
  });
  it('keeps typing made during delivery and synchronously prevents a duplicate write', async () => {
    let complete;
    const client = { rpc: vi.fn((name) => Promise.resolve({ data: name === 'get_my_reply_thread_page'
      ? { parent: message('root-1'), replies: [], hasMore: false } : null })) };
    const api = { messageAction: vi.fn(() => new Promise(resolve => { complete = resolve; })) };
    render(<ChannelReplyReader client={client} scope="alice" rootId="root-1" channelId="space-1" title="Channel" messagingApi={api} onClose={vi.fn()} />);
    const field = await screen.findByRole('textbox');
    await waitFor(() => expect(screen.queryByText('replyThreads.loading')).toBeNull());
    fireEvent.change(field, { target: { value: 'First reply' } });
    const form = field.closest('form');
    fireEvent.submit(form); fireEvent.submit(form);
    expect(api.messageAction).toHaveBeenCalledTimes(1);
    fireEvent.change(field, { target: { value: 'My next reply' } });
    await act(async () => { complete(message('sent')); });
    expect(field).toHaveValue('My next reply');
    api.messageAction.mockResolvedValue({});
    fireEvent.submit(form);
    await screen.findByText('replyThreads.unconfirmed');
    expect(field).toHaveValue('My next reply');
  });
  it('sends an unconfirmed reply again under its first key, and says so only for the same words', async () => {
    const client = { rpc: vi.fn((name) => Promise.resolve({ data: name === 'get_my_reply_thread_page'
      ? { parent: message('root-1'), replies: [], count: 0, hasMore: false } : null })) };
    const api = { messageAction: vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(message('reply-9')) };
    render(<ChannelReplyReader client={client} scope="alice" rootId="root-1" channelId="space-1" title="Tamarack channel" messagingApi={api} onClose={vi.fn()} />);
    const field = await screen.findByRole('textbox', { name: 'replyThreads.write' });
    fireEvent.change(field, { target: { value: 'Keep my reply' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'replyThreads.send' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.send' }));
    await screen.findByText('offline.unconfirmedMessage');
    fireEvent.change(field, { target: { value: 'Keep my reply, changed' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/^offline.unconfirmed$/);
    fireEvent.change(field, { target: { value: 'Keep my reply' } });
    await screen.findByText('offline.unconfirmedMessage');
    fireEvent.click(await screen.findByRole('button', { name: 'replyThreads.retrySend' }));
    await screen.findByText('replyThreads.sent');
    expect(field).toHaveValue('');
    const keys = api.messageAction.mock.calls.map((call) => call[4]);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  // #16797: the first reply may be stored. Other words sent after it must not
  // drop its key, or the first one, typed again meanwhile, shows twice.
  it('keeps the key of an unconfirmed reply when it is written again while other words are sent', async () => {
    const client = { rpc: vi.fn((name) => Promise.resolve({ data: name === 'get_my_reply_thread_page'
      ? { parent: message('root-1'), replies: [], count: 0, hasMore: false } : null })) };
    let confirm;
    const api = { messageAction: vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementationOnce(() => new Promise((resolve) => { confirm = () => resolve(message('reply-8')); })).mockResolvedValue(message('reply-9')) };
    render(<ChannelReplyReader client={client} scope="alice" rootId="root-1" channelId="space-1" title="Tamarack channel" messagingApi={api} onClose={vi.fn()} />);
    const field = await screen.findByRole('textbox', { name: 'replyThreads.write' });
    const press = async (name) => { const button = await screen.findByRole('button', { name }); await waitFor(() => expect(button).not.toBeDisabled()); fireEvent.click(button); };
    fireEvent.change(field, { target: { value: 'I can bring the banner' } });
    await press('replyThreads.send');
    await screen.findByText('offline.unconfirmedMessage');
    fireEvent.change(field, { target: { value: 'Who has the keys?' } });
    await press('replyThreads.retrySend');
    fireEvent.change(field, { target: { value: 'I can bring the banner' } });
    await act(async () => { confirm(); });
    expect(field).toHaveValue('I can bring the banner');
    await press('replyThreads.send');
    await waitFor(() => expect(field).toHaveValue(''));
    const calls = api.messageAction.mock.calls.map((call) => [call[3], call[4]]);
    expect(calls.map(([words]) => words)).toEqual(['I can bring the banner', 'Who has the keys?', 'I can bring the banner']);
    expect(calls[2][1]).toBe(calls[0][1]);
    expect(calls[1][1]).not.toBe(calls[0][1]);
    // Stored now: the same words written later are a new reply.
    fireEvent.change(field, { target: { value: 'I can bring the banner' } });
    await press('replyThreads.send');
    await waitFor(() => expect(api.messageAction).toHaveBeenCalledTimes(4));
    expect(api.messageAction.mock.calls[3][4]).not.toBe(calls[0][1]);
  });

  it('keeps a confirmed reply when a list read from before it arrives late', async () => {
    let answerLate, reads = 0;
    const empty = { parent: message('root-1'), replies: [], count: 0, hasMore: false };
    const client = { rpc: vi.fn((name) => {
      if (name !== 'get_my_reply_thread_page') return Promise.resolve({ data: null });
      reads += 1;
      return reads === 2 ? new Promise((resolve) => { answerLate = () => resolve({ data: empty }); }) : Promise.resolve({ data: empty });
    }) };
    const api = { messageAction: vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ ...message('reply-9'), body: 'Kept reply' }) };
    render(<ChannelReplyReader client={client} scope="alice" rootId="root-1" channelId="space-1" title="Tamarack channel" messagingApi={api} onClose={vi.fn()} />);
    const field = await screen.findByRole('textbox', { name: 'replyThreads.write' });
    fireEvent.change(field, { target: { value: 'Kept reply' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'replyThreads.send' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.send' }));
    fireEvent.click(await screen.findByRole('button', { name: 'replyThreads.retrySend' }));
    await screen.findByText('replyThreads.sent');
    expect(within(screen.getByRole('list')).getByText('Kept reply')).toBeInTheDocument();
    await act(async () => { answerLate(); });
    expect(within(screen.getByRole('list')).getByText('Kept reply')).toBeInTheDocument();
  });

  it('reads the list again when a confirmed reply ended the read that was loading it', async () => {
    let confirm, reads = 0;
    const first = { parent: message('root-1'), replies: [message('reply-1')], count: 2, hasMore: true };
    const client = { rpc: vi.fn((name, args) => {
      if (name !== 'get_my_reply_thread_page') return Promise.resolve({ data: null });
      if (args.p_after_id) return Promise.resolve({ data: { ...first, replies: [message('reply-2')], hasMore: false } });
      reads += 1;
      return reads === 2 ? new Promise(() => {}) : Promise.resolve({ data: first });
    }) };
    const api = { messageAction: vi.fn(() => new Promise((resolve) => { confirm = () => resolve(message('reply-9')); })) };
    render(<ChannelReplyReader client={client} scope="alice" rootId="root-1" channelId="space-1" title="Tamarack channel" messagingApi={api} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'replyThreads.moreReplies' }));
    const back = await screen.findByRole('button', { name: 'replyThreads.firstReplies' });
    fireEvent.change(screen.getByRole('textbox', { name: 'replyThreads.write' }), { target: { value: 'Yes' } });
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.send' }));
    fireEvent.click(back);
    await screen.findByText('replyThreads.loading');
    await act(async () => { confirm(); });
    await waitFor(() => expect(screen.queryByText('replyThreads.loading')).toBeNull());
    expect(reads).toBe(3);
  });

  it('locks a reply sent without its key after a gateway answered for the server', async () => {
    const client = { rpc: vi.fn((name) => Promise.resolve({ data: name === 'get_my_reply_thread_page'
      ? { parent: message('root-1'), replies: [], count: 0, hasMore: false } : null })) };
    const api = { messageAction: vi.fn().mockRejectedValue(Object.assign(new Error('Bad gateway'), { status: 502, keyless: true })) };
    render(<ChannelReplyReader client={client} scope="alice" rootId="root-1" channelId="space-1" title="Tamarack channel" messagingApi={api} onClose={vi.fn()} />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'replyThreads.write' }), { target: { value: 'Keep my reply' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'replyThreads.send' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.send' }));
    await screen.findByText('replyThreads.unconfirmed');
    expect(screen.getByRole('button', { name: 'replyThreads.send' })).toBeDisabled();
  });

  it('keeps text sent without a key locked until every reply page has been read again', async () => {
    let recheck = false;
    const client = { rpc: vi.fn((name, args) => Promise.resolve({ data: name === 'get_my_reply_thread_page'
      ? { parent: message('root-1'), replies: [message(args.p_after_id ? 'reply-2' : 'reply-1')], count: 2, hasMore: recheck && !args.p_after_id } : null })) };
    const api = { messageAction: vi.fn().mockRejectedValue(Object.assign(new TypeError('Failed to fetch'), { keyless: true })) };
    render(<ChannelReplyReader client={client} scope="alice" rootId="root-1" channelId="space-1" title="Tamarack channel" messagingApi={api} onClose={vi.fn()} />);
    const field = await screen.findByRole('textbox', { name: 'replyThreads.write' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'replyThreads.send' })).toBeDisabled());
    fireEvent.change(field, { target: { value: 'Keep my reply' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'replyThreads.send' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.send' }));
    await screen.findByText('replyThreads.unconfirmed');
    expect(field).toHaveValue('Keep my reply');
    expect(screen.getByRole('button', { name: 'replyThreads.send' })).toBeDisabled();
    recheck = true;
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.checkDelivery' }));
    await screen.findByRole('button', { name: 'replyThreads.moreReplies' });
    expect(screen.getByRole('button', { name: 'replyThreads.send' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.moreReplies' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'replyThreads.send' })).not.toBeDisabled());
    expect(api.messageAction).toHaveBeenCalledTimes(1);
  });

  it('uses the demo practice writer and leaves the shared persona untouched', async () => {
    const client = { rpc: vi.fn((name) => Promise.resolve({ data: name === 'get_my_reply_thread_page'
      ? { parent: message('root-1'), replies: [], count: 0, hasMore: false } : null })) };
    const api = { messageAction: vi.fn(), practiceMessageAction: vi.fn().mockResolvedValue({ ...message('practice-1', 'My practice reply'), practice: true }) };
    render(<ChannelReplyReader client={client} scope="demo" rootId="root-1" channelId="space-1" threadId="thread-1" title="Tamarack channel" messagingApi={api} onClose={vi.fn()} />);
    const field = await screen.findByRole('textbox', { name: 'replyThreads.write' });
    fireEvent.change(field, { target: { value: 'Practice only' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'replyThreads.send' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.send' }));
    const reply = (await screen.findByText('My practice reply')).closest('li');
    expect(within(reply).getByText('inbox.demoMessageLabel')).toBeTruthy();
    expect(field).toHaveValue('');
    // Nothing was sent, so nothing says it was (#16739).
    expect(screen.queryByText('replyThreads.sent')).toBeNull();
    expect(api.messageAction).not.toHaveBeenCalled();
    expect(api.practiceMessageAction).toHaveBeenCalledWith('channel', expect.objectContaining({ id: 'root-1', thread_id: 'thread-1' }), 'reply', 'Practice only');
  });

  it('shows the practice replies of this visit to the same message when it is opened again', async () => {
    const client = { rpc: vi.fn((name) => Promise.resolve({ data: name === 'get_my_reply_thread_page'
      ? { parent: message('root-1'), replies: [message('reply-1', 'A stored reply')], count: 1, hasMore: false } : null })) };
    const practice = (id, body, root) => ({ ...message(id, body), parent_post_id: root, practice: true });
    render(<ChannelReplyReader client={client} scope="demo" rootId="root-1" channelId="space-1" threadId="thread-1" title="Tamarack channel" messagingApi={{ messageAction: vi.fn(), practiceMessageAction: vi.fn() }}
      practicePosts={[practice('practice-1', 'Mine', 'root-1'), practice('practice-2', 'To another message', 'root-2')]} onClose={vi.fn()} />);
    await screen.findByText('A stored reply');
    expect(screen.getByText('Mine')).toBeTruthy();
    expect(screen.queryByText('To another message')).toBeNull();
  });

  it('focuses Reply, keeps failed text with Retry, and sends only to the selected root', async () => {
    const client = { rpc: vi.fn((name) => Promise.resolve({ data: name === 'get_my_reply_thread_page' ? { parent: message('root-1'), replies: [message('reply-1')], count: 1, hasMore: false } : null })) };
    const api = { messageAction: vi.fn().mockRejectedValueOnce(Object.assign(new Error('refused'), { code: '23514' })).mockResolvedValueOnce(message('reply-2', 'My reply')) };
    render(<ChannelReplyReader client={client} scope="alice" rootId="root-1" channelId="space-1" title="Tamarack channel" readyToReply messagingApi={api} onClose={vi.fn()} />);
    const field = await screen.findByRole('textbox', { name: 'replyThreads.write' });
    await waitFor(() => expect(field).toHaveFocus());
    fireEvent.change(field, { target: { value: 'My reply' } });
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.send' }));
    expect(await screen.findByRole('button', { name: 'replyThreads.retrySend' })).toBeTruthy();
    expect(field).toHaveValue('My reply');
    fireEvent.click(screen.getByRole('button', { name: 'replyThreads.retrySend' }));
    await waitFor(() => expect(field).toHaveValue(''));
    expect(api.messageAction).toHaveBeenCalledTimes(2);
    // The same reply sent again is sent under the same key (#16468).
    const [first, again] = api.messageAction.mock.calls;
    expect(first).toEqual(['channel', 'root-1', 'reply', 'My reply', expect.stringMatching(/^[0-9a-f-]{36}$/)]);
    expect(again).toEqual(first);
  });
});
