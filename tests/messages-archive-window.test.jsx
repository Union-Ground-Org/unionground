// REQ-UG-MESSAGES-ARCHIVE-RECENT-AND-MEMBER-ONLY-DELETE-20261206 (#12620):
// the website's recent window, Archived list with Bring back, and the
// members-only Archive beside Remove.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  ARCHIVE_STATE_BATCH, archivableMessageIds, getMessageArchiveStates, partitionArchivedMessages,
  readArchiveStates, setMessageArchived,
} from '../src/features/messaging/messageArchive.js';
import { MessagesView } from '../src/views/MessagesView.jsx';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (n) => `2026-12-01T10:${String(n).padStart(2, '0')}:00Z`;
const row = (n, extra = {}) => ({ id: id(n), user_id: 'member-1', sender_kind: 'member', sender_name: 'Example member', body: `Message number ${n}`, created_at: at(n), read_at: at(n), ...extra });

describe('the recent window', () => {
  it('archives everything older than the newest window for the reader', () => {
    const messages = Array.from({ length: 12 }, (_, i) => row(i + 1));
    const { visible, archived } = partitionArchivedMessages(messages, { windowSize: 10 });
    expect(archived.map((m) => m.id)).toEqual([id(1), id(2)]);
    expect(visible).toHaveLength(10);
    expect(partitionArchivedMessages(messages, { windowSize: 25 }).archived).toEqual([]);
  });

  it('hides nothing before the window size is known', () => {
    const messages = Array.from({ length: 30 }, (_, i) => row(i + 1));
    expect(partitionArchivedMessages(messages, { windowSize: null })).toEqual({ visible: messages, archived: [] });
  });

  it('never archives unread, saved, reminded, landed or pending messages on its own', () => {
    const messages = [
      row(1, { sender_kind: 'steward', read_at: null }),
      row(2, { saved: true }),
      row(3, { reminder: { id: 'r', status: 'pending' } }),
      row(4),
      row(5),
      row(6, { pending: true }),
      row(7), row(8),
    ];
    const { archived } = partitionArchivedMessages(messages, { windowSize: 2, focusMessageId: id(4) });
    expect(archived.map((m) => m.id)).toEqual([id(5)]);
  });

  it('applies the reader’s own choices: archived inside the window, restored outside it', () => {
    const messages = Array.from({ length: 5 }, (_, i) => row(i + 1));
    const { visible, archived } = partitionArchivedMessages(messages, { windowSize: 2, states: { [id(1)]: 'restored', [id(5)]: 'archived' } });
    expect(archived.map((m) => m.id)).toEqual([id(2), id(3), id(5)]);
    expect(visible.map((m) => m.id)).toEqual([id(1), id(4)]);
  });

  it('sends only stored message ids and reads the answer defensively', () => {
    expect(archivableMessageIds([row(1), row(1), { id: 'local-resource-1' }, row(2, { pending: true })])).toEqual([id(1)]);
    expect(readArchiveStates({ windowSize: 10, canArchive: true, states: [{ messageId: id(1), state: 'archived' }, { messageId: id(2), state: 'gone' }] }))
      .toEqual({ windowSize: 10, canArchive: true, states: { [id(1)]: 'archived' } });
    expect(readArchiveStates(null)).toEqual({ windowSize: null, canArchive: false, states: {} });
    expect(readArchiveStates({ windowSize: 0, canArchive: 'yes' }).windowSize).toBeNull();
  });
});

describe('the archive calls', () => {
  it('reads states in batches the server accepts and merges them', async () => {
    const ids = Array.from({ length: ARCHIVE_STATE_BATCH + 5 }, (_, i) => id(i + 1));
    const rpc = vi.fn(async (_name, { p_message_ids }) => ({ data: { windowSize: 10, canArchive: true, states: [{ messageId: p_message_ids[0], state: 'archived' }] }, error: null }));
    const result = await getMessageArchiveStates({ rpc }, ids);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[0]).toEqual(['get_member_message_archive_states', { p_message_ids: ids.slice(0, ARCHIVE_STATE_BATCH) }]);
    expect(rpc.mock.calls[1][1].p_message_ids).toHaveLength(5);
    expect(result.states.map((s) => s.messageId)).toEqual([id(1), id(ARCHIVE_STATE_BATCH + 1)]);
  });

  it('throws the server refusal and an unconfirmed write', async () => {
    const refusal = { code: '42501', message: 'archive is for workers' };
    await expect(setMessageArchived({ rpc: async () => ({ data: null, error: refusal }) }, id(1), true)).rejects.toBe(refusal);
    await expect(setMessageArchived({ rpc: async () => ({ data: {}, error: null }) }, id(1), true)).rejects.toThrow('Archive not confirmed.');
    const rpc = vi.fn(async () => ({ data: { messageId: id(1), state: 'restored' }, error: null }));
    await expect(setMessageArchived({ rpc }, id(1), false)).resolves.toEqual({ messageId: id(1), state: 'restored' });
    expect(rpc).toHaveBeenCalledWith('set_member_message_archived', { p_message_id: id(1), p_archived: false });
  });
});

function renderConversation(api, count = 12) {
  const messages = Array.from({ length: count }, (_, i) => row(i + 1, i === count - 1 ? { sender_kind: 'steward', sender_name: 'Chapter steward', user_id: 'member-1', read_at: at(count) } : {}));
  const data = { member: { id: 'member-1' }, conversations: [{ id: 'conv-1', counterpartRole: 'steward', sender: 'Chapter steward', initials: 'CS', preview: `Message number ${count}`, dateLabel: 'Dec 1', unread: 0, scheduled: [], messages }], broadcasts: [], product: { spaces: [], documents: [] } };
  const onNotice = vi.fn();
  render(<MessagesView data={data} desktop messagingApi={{ toggleReaction: vi.fn(), toggleSaved: vi.fn(), remind: vi.fn(), redactMessage: vi.fn(), ...api }} onNotice={onNotice} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn().mockResolvedValue(null)} onOpenTopics={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Message your committee contact' }));
  return { pane: screen.getByRole('region', { name: 'Message detail' }), onNotice };
}

describe('a member’s conversation on the website', () => {
  it('shows the newest ten, lists the rest under Archived and brings one back', async () => {
    const setArchived = vi.fn(async (messageId, archived) => ({ messageId, state: archived ? 'archived' : 'restored' }));
    const archiveStates = vi.fn(async () => ({ windowSize: 10, canArchive: true, states: [] }));
    const { pane } = renderConversation({ archiveStates, setArchived });
    const toggle = await within(pane).findByRole('button', { name: 'Archived (2)' });
    expect(archiveStates).toHaveBeenCalledWith(expect.arrayContaining([id(1), id(12)]));
    const thread = pane.querySelector('.inbox-thread');
    expect(within(thread).queryByText('Message number 1')).not.toBeInTheDocument();
    expect(within(thread).getByText('Message number 3')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    const list = within(pane).getByRole('region', { name: 'Archived messages' });
    expect(within(list).getByText('Message number 1')).toBeVisible();
    fireEvent.click(within(list).getAllByRole('button', { name: 'Bring back' })[0]);
    await waitFor(() => expect(setArchived).toHaveBeenCalledWith(id(1), false));
    await waitFor(() => expect(within(thread).getByText('Message number 1')).toBeInTheDocument());
    expect(within(pane).getByRole('button', { name: 'Archived (1)' })).toBeInTheDocument();
  });

  it('offers Archive beside Remove to a member and hides the row for them', async () => {
    const setArchived = vi.fn(async (messageId, archived) => ({ messageId, state: archived ? 'archived' : 'restored' }));
    const { pane, onNotice } = renderConversation({ archiveStates: async () => ({ windowSize: 10, canArchive: true, states: [] }), setArchived });
    await within(pane).findByRole('button', { name: 'Archived (2)' });
    const article = pane.querySelector(`[id$="-message-${id(5)}"]`);
    const group = within(article).getByText('Remove').closest('.inbox-msg-actions');
    fireEvent.click(within(group).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(setArchived).toHaveBeenCalledWith(id(5), true));
    await waitFor(() => expect(within(pane).getByRole('button', { name: 'Archived (3)' })).toBeInTheDocument());
    expect(within(pane.querySelector('.inbox-thread')).queryByText('Message number 5')).not.toBeInTheDocument();
    expect(onNotice).toHaveBeenCalledWith('Message archived for you. Bring it back from Archived at the top of this conversation.');
  });

  it('gives no Archive to someone the server does not let archive, and keeps their 25', async () => {
    const { pane } = renderConversation({ archiveStates: async () => ({ windowSize: 25, canArchive: false, states: [] }), setArchived: vi.fn() });
    await waitFor(() => expect(within(pane.querySelector('.inbox-thread')).getByText('Message number 1')).toBeInTheDocument());
    expect(within(pane).queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
    expect(within(pane).queryByRole('button', { name: /^Archived/ })).not.toBeInTheDocument();
  });

  it('shows every message when the archive cannot be read, and says so only for a real failure', async () => {
    const failing = vi.fn().mockRejectedValueOnce(new Error('network down')).mockResolvedValue({ windowSize: 10, canArchive: true, states: [] });
    const { pane } = renderConversation({ archiveStates: failing, setArchived: vi.fn() });
    const note = await within(pane).findByText('Archived messages could not be checked, so every message is shown.');
    expect(within(pane.querySelector('.inbox-thread')).getByText('Message number 1')).toBeInTheDocument();
    fireEvent.click(within(note).getByRole('button', { name: 'Try again' }));
    expect(await within(pane).findByRole('button', { name: 'Archived (2)' })).toBeInTheDocument();
  });

  it('stays quiet for a refused read (a PIN session that must step up)', async () => {
    const refused = vi.fn().mockRejectedValue({ code: '42501', message: 'step-up required' });
    const { pane } = renderConversation({ archiveStates: refused, setArchived: vi.fn() });
    await waitFor(() => expect(refused).toHaveBeenCalled());
    expect(within(pane.querySelector('.inbox-thread')).getByText('Message number 1')).toBeInTheDocument();
    expect(within(pane).queryByText(/could not be checked/)).not.toBeInTheDocument();
  });

  it('changes nothing for an api without the archive calls', () => {
    const { pane } = renderConversation({});
    expect(within(pane.querySelector('.inbox-thread')).getByText('Message number 1')).toBeInTheDocument();
    expect(within(pane).queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
  });
});

describe('the steward desk', () => {
  it('shows staff the newest 25, lists the rest under Archived with Bring back, and offers no Archive', async () => {
    const { StewardView } = await import('../src/views/StewardView.jsx');
    const thread = { id: 't1', memberName: 'Devon Pratt', memberInitials: 'DP', preview: 'Latest note', updatedAt: '2026-12-01T12:00:00Z', awaitingReply: false };
    const desk = {
      caseload: [], caseloadUnavailable: false, caseloadTruncated: false, caseUpdatesUnavailable: false,
      queue: [], queueCursor: null, queueTotal: 0, threads: [thread], threadsCursor: null, threadsTotal: 1,
      broadcasts: [], broadcastsCursor: null, broadcastsTotal: 0, formsInbox: [], formsCursor: null, formsTotal: 0, formTemplateVersions: [],
      kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 0, broadcasts30d: 0 },
    };
    const page = { rows: [], nextCursor: null, total: 0 };
    const rows = Array.from({ length: 27 }, (_, i) => row(i + 1, i === 26 ? { sender_kind: "steward" } : {}));
    const setArchived = vi.fn(async (messageId, archived) => ({ messageId, state: archived ? 'archived' : 'restored' }));
    const api = {
      loadDesk: vi.fn().mockResolvedValue(desk), triage: vi.fn(), reply: vi.fn(), publish: vi.fn(), retract: vi.fn(),
      startFormReview: vi.fn(), approveForm: vi.fn(), returnForm: vi.fn(), approveAndOpenCase: vi.fn(), scan: vi.fn(),
      loadRequests: vi.fn().mockResolvedValue(page), loadThreads: vi.fn().mockResolvedValue({ ...page, rows: [thread], total: 1 }),
      loadForms: vi.fn().mockResolvedValue(page), loadBroadcasts: vi.fn().mockResolvedValue(page),
      loadThreadMessages: vi.fn().mockResolvedValue({ messages: rows, earlierCursor: null, total: 27 }),
      toggleReaction: vi.fn(), toggleSaved: vi.fn(), remind: vi.fn(),
      archiveStates: vi.fn(async () => ({ windowSize: 25, canArchive: false, states: [] })), setArchived,
    };
    render(<StewardView data={{ member: { id: 'steward-1', initials: 'SO' }, events: [] }} api={api} onNotice={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /Devon Pratt/ }));
    const toggle = await screen.findByRole('button', { name: 'Archived (2)' });
    const dialog = toggle.closest('[role="dialog"]') || document.body;
    expect(within(dialog.querySelector('.thread-list')).queryByText('Message number 1')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
    fireEvent.click(toggle);
    fireEvent.click(within(within(dialog).getByRole('region', { name: 'Archived messages' })).getAllByRole('button', { name: 'Bring back' })[1]);
    await waitFor(() => expect(setArchived).toHaveBeenCalledWith(id(2), false));
    await waitFor(() => expect(within(dialog.querySelector('.thread-list')).getByText('Message number 2')).toBeInTheDocument());
  });
});

// Follow-ups of #13970 ((b), (c) and (d)).
describe('ledger 1634: archive follow-ups', () => {
  // Rows exactly as the steward desk's adapter shapes them: no read_at and no
  // redaction metadata (a removed body arrives as "").
  async function stewardAdapterRows(spec) {
    const { loadStewardThreadMessages } = await import('../src/lib/memberApi.js');
    const wire = spec.map(([kind, body], i) => ({
      id: id(i + 1), sender_kind: kind, sender_name: kind === 'steward' ? 'Chapter steward' : 'Devon Pratt',
      body, created_at: at(i + 1), reactions: [], saved: false, reminder: null, resource: null, total_count: spec.length,
    })).reverse();
    const client = { rpc: vi.fn(async () => ({ data: wire, error: null })) };
    return (await loadStewardThreadMessages(client, 't1', { limit: 50 })).messages;
  }

  it('(b) a failed re-read after a good one shows every message again, with Try again', async () => {
    const { renderHook } = await import('@testing-library/react');
    const { useMessageArchive } = await import('../src/features/messaging/useMessageArchive.js');
    const archiveStates = vi.fn()
      .mockResolvedValueOnce({ windowSize: 2, canArchive: true, states: [] })
      .mockRejectedValueOnce(new Error('network down'));
    const api = { archiveStates, setArchived: vi.fn() };
    const first = Array.from({ length: 4 }, (_, i) => row(i + 1));
    const { result, rerender } = renderHook(({ messages }) => useMessageArchive({ api, messages, scopeKey: 'me:conv-1' }), { initialProps: { messages: first } });
    await waitFor(() => expect(result.current.archived).toHaveLength(2));
    rerender({ messages: [...first, row(5)] });
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.archived).toEqual([]);
    expect(result.current.visible).toHaveLength(5);
  });

  it('(c) bringing back the last archived message keeps focus in the conversation', async () => {
    const setArchived = vi.fn(async (messageId, archived) => ({ messageId, state: archived ? 'archived' : 'restored' }));
    const { pane } = renderConversation({ archiveStates: async () => ({ windowSize: 10, canArchive: true, states: [] }), setArchived }, 11);
    fireEvent.click(await within(pane).findByRole('button', { name: 'Archived (1)' }));
    fireEvent.click(within(pane).getByRole('button', { name: 'Bring back' }));
    await waitFor(() => expect(within(pane.querySelector('.inbox-thread')).getByText('Message number 1')).toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toHaveTextContent('Every archived message is back in the conversation.'));
    expect(pane.contains(document.activeElement)).toBe(true);
  });

  // #15800: the Archived control is drawn with the first archived row.
  it('moves focus to Archived when the first message is archived by hand', async () => {
    const setArchived = vi.fn(async (messageId, archived) => ({ messageId, state: archived ? 'archived' : 'restored' }));
    const { pane } = renderConversation({ archiveStates: async () => ({ windowSize: 10, canArchive: true, states: [] }), setArchived }, 3);
    fireEvent.click((await within(pane).findAllByRole('button', { name: 'Archive' }))[0]);
    await waitFor(() => expect(within(pane).getByRole('button', { name: 'Archived (1)' })).toHaveFocus());
  });

  it('(c, d) the steward desk shows a removed message as removed in Archived and keeps focus on its own list', async () => {
    const { StewardView } = await import('../src/views/StewardView.jsx');
    const thread = { id: 't1', memberName: 'Devon Pratt', memberInitials: 'DP', preview: 'Latest note', updatedAt: '2026-12-01T12:00:00Z', awaitingReply: false };
    const desk = {
      caseload: [], caseloadUnavailable: false, caseloadTruncated: false, caseUpdatesUnavailable: false,
      queue: [], queueCursor: null, queueTotal: 0, threads: [thread], threadsCursor: null, threadsTotal: 1,
      broadcasts: [], broadcastsCursor: null, broadcastsTotal: 0, formsInbox: [], formsCursor: null, formsTotal: 0, formTemplateVersions: [],
      kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 0, broadcasts30d: 0 },
    };
    const page = { rows: [], nextCursor: null, total: 0 };
    // Member rows as the desk's adapter shapes them; the oldest was removed, so its body arrives as "".
    const spec = Array.from({ length: 28 }, (_, i) => [i === 27 ? 'steward' : 'member', i === 0 ? '' : `Message number ${i + 1}`]);
    const rows = await stewardAdapterRows(spec);
    const setArchived = vi.fn(async (messageId, archived) => ({ messageId, state: archived ? 'archived' : 'restored' }));
    const api = {
      loadDesk: vi.fn().mockResolvedValue(desk), triage: vi.fn(), reply: vi.fn(), publish: vi.fn(), retract: vi.fn(),
      startFormReview: vi.fn(), approveForm: vi.fn(), returnForm: vi.fn(), approveAndOpenCase: vi.fn(), scan: vi.fn(),
      loadRequests: vi.fn().mockResolvedValue(page), loadThreads: vi.fn().mockResolvedValue({ ...page, rows: [thread], total: 1 }),
      loadForms: vi.fn().mockResolvedValue(page), loadBroadcasts: vi.fn().mockResolvedValue(page),
      loadThreadMessages: vi.fn().mockResolvedValue({ messages: rows, earlierCursor: null, total: 28 }),
      toggleReaction: vi.fn(), toggleSaved: vi.fn(), remind: vi.fn(),
      archiveStates: vi.fn(async () => ({ windowSize: 25, canArchive: false, states: [] })), setArchived,
    };
    render(<StewardView data={{ member: { id: 'steward-1', initials: 'SO' }, events: [] }} api={api} onNotice={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /Devon Pratt/ }));
    const toggle = await screen.findByRole('button', { name: 'Archived (3)' });
    const dialog = toggle.closest('[role="dialog"]') || document.body;
    fireEvent.click(toggle);
    const list = within(dialog).getByRole('region', { name: 'Archived messages' });
    expect(within(list).getByText('Message removed')).toBeInTheDocument();
    fireEvent.click(within(list).getAllByRole('button', { name: 'Bring back' })[1]);
    await waitFor(() => expect(setArchived).toHaveBeenCalledWith(id(2), false));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Archived (2)' })).toHaveFocus());
  });
});
