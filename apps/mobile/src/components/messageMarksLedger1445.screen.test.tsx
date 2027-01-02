// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { press, render, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// Tooling ledger 1445 (record #13576 follow-up, the final's leftovers on
// #13599): a reminder set or cleared in the Reminders and linked tasks sheet
// reaches the bubble's bell when the sheet closes, and the saved and reminder
// marks read with the thread do not blink off while a new message loads.
const port = vi.hoisted(() => ({
  rpc: vi.fn(),
  client: null as unknown,
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ session: { user: { id: 'member-1' } } }) }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => ({ rpc: port.rpc }), 'member-1'),
  getSupabaseClient: () => port.client,
}));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => true, useScreenReaderKnownOff: () => false }));
vi.mock('./MessageHoldMenu', () => ({ MessageHoldMenu: () => null }));
vi.mock('./ReminderPicker', () => ({ ReminderPicker: () => null }));

import { NativeMessageActions, type MessageActionState } from './NativeMessageActions';
import { useMessageMarks, type MessageMarks } from '../lib/messageMarks';

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; port.rpc.mockReset(); port.client = null; });
const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });

describe('the bell after the Reminders and linked tasks sheet', () => {
  it('re-reads the message state when the screen says it changed elsewhere', async () => {
    const seen: Array<MessageActionState | null> = [];
    const state = (reminders: { id: string }[]): MessageActionState => ({ canEdit: false, saved: false, reminders, reactions: [] });
    port.rpc.mockResolvedValueOnce({ data: state([]), error: null });
    const view = (revision: number) => h(NativeMessageActions, {
      sourceKind: 'private', messageID: 'm1', onCompose: () => undefined, accessibilityLabel: 'Dylan, 1:47 PM: Hello', quiet: true, stateRevision: revision,
      onConnectedActions: () => undefined,
      children: (current: MessageActionState | null) => { seen.push(current); return h('span', null, current?.reminders.length ? 'bell' : 'no bell'); },
    } as Parameters<typeof NativeMessageActions>[0] & { children: (current: MessageActionState | null) => ReactNode });
    screen = await render(view(0));
    // The menu reads the state (with a screen reader, a press opens it).
    await press(screen.container.querySelector('[aria-label="Dylan, 1:47 PM: Hello"]')!); await flush();
    expect(screen.container.textContent).toContain('no bell');
    // A reminder is set in the sheet; it closes and the screen bumps the revision.
    port.rpc.mockResolvedValueOnce({ data: state([{ id: 'r1' }]), error: null });
    await screen.rerender(view(1)); await flush();
    expect(port.rpc).toHaveBeenLastCalledWith('get_member_message_actions', { p_source_kind: 'private', p_message_id: 'm1' });
    expect(screen.container.textContent).toContain('bell');
    expect(screen.container.textContent).not.toContain('no bell');
  });

  // Tooling ledger 1457 (b): the sheet also opens from a screen reader's named
  // action, before the menu has read anything, so a new revision reads then too.
  it('reads the state on a new revision before the menu has read it', async () => {
    const view = (revision: number) => bellView(revision, 'Row');
    screen = await render(view(0));
    expect(port.rpc).not.toHaveBeenCalled();
    port.rpc.mockResolvedValueOnce({ data: bellState([{ id: 'r1' }]), error: null });
    await screen.rerender(view(1)); await flush();
    expect(port.rpc).toHaveBeenCalledTimes(1);
    expect(screen.container.textContent).toContain('bell');
    expect(screen.container.textContent).not.toContain('no bell');
  });

  it('runs a re-read that arrives while the menu is reading once the menu has its state (ledger 1457 b)', async () => {
    let answer: ((value: unknown) => void) | null = null;
    port.rpc.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const view = (revision: number) => bellView(revision, 'Row');
    screen = await render(view(0));
    await press(screen.container.querySelector('[aria-label="Row"]')!);
    // The sheet closes while the menu's read is still out: nothing is read yet.
    await screen.rerender(view(1)); await flush();
    expect(port.rpc).toHaveBeenCalledTimes(1);
    port.rpc.mockResolvedValueOnce({ data: bellState([{ id: 'r1' }]), error: null });
    await act(async () => { answer!({ data: bellState([]), error: null }); }); await flush(); await flush();
    expect(port.rpc).toHaveBeenCalledTimes(2);
    expect(screen.container.textContent).toContain('bell');
    expect(screen.container.textContent).not.toContain('no bell');
  });

  it('never lets an older re-read overwrite the state a newer read set (ledger 1457 c)', async () => {
    let late: ((value: unknown) => void) | null = null;
    port.rpc.mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }));
    const view = (revision: number) => bellView(revision, 'Row');
    screen = await render(view(0));
    await screen.rerender(view(1)); await flush();
    // The menu opens and reads the newer state while the re-read is still out.
    port.rpc.mockResolvedValueOnce({ data: bellState([]), error: null });
    await press(screen.container.querySelector('[aria-label="Row"]')!); await flush();
    expect(screen.container.textContent).toContain('no bell');
    await act(async () => { late!({ data: bellState([{ id: 'r1' }]), error: null }); }); await flush();
    expect(screen.container.textContent).toContain('no bell');
  });
});

const bellState = (reminders: { id: string }[]): MessageActionState => ({ canEdit: false, saved: false, reminders, reactions: [] });
function bellView(revision: number, label: string) {
  return h(NativeMessageActions, {
    sourceKind: 'private', messageID: 'm1', onCompose: () => undefined, accessibilityLabel: label, quiet: true, stateRevision: revision,
    onConnectedActions: () => undefined,
    children: (current: MessageActionState | null) => h('span', null, current?.reminders.length ? 'bell' : 'no bell'),
  } as Parameters<typeof NativeMessageActions>[0] & { children: (current: MessageActionState | null) => ReactNode });
}

describe('marks read with the thread', () => {
  type Answer = { data: { id: string; private_message_id: string }[]; error: null };
  function fakeClient(answer: (table: string, ids: string[]) => Promise<Answer>) {
    return {
      from(table: string) {
        let ids: string[] = [];
        const query = {
          eq: () => query,
          in: (_column: string, values: string[]) => { ids = values; return query; },
          gt: () => query,
          order: () => query,
          limit: () => ({ returns: () => answer(table, ids) }),
        };
        return { select: () => query };
      },
    };
  }

  it('keeps the marks while a new message loads, and clears them only for another thread', async () => {
    let release: (() => void) | null = null;
    port.client = fakeClient(async (table, ids) => {
      // The second read (two messages) waits until the test lets it go.
      if (ids.length > 1) await new Promise<void>((resolve) => { release = resolve; });
      return { data: table === 'member_saved_messages' ? [{ id: 's1', private_message_id: 'm1' }] : [], error: null };
    });
    const marks: MessageMarks[] = [];
    function Probe({ scope, ids }: { scope: string; ids: string[] }) {
      const read = useMessageMarks('member-1', scope, ids, true);
      marks.push(read);
      return h('span', null, read.saved.has('m1') ? 'saved' : 'none');
    }
    screen = await render(h(Probe, { scope: 'thread-1', ids: ['m1'] })); await flush();
    expect(screen.container.textContent).toBe('saved');
    // A new message arrives: the ids change and a read is in flight.
    await screen.rerender(h(Probe, { scope: 'thread-1', ids: ['m1', 'm2'] })); await flush();
    expect(screen.container.textContent).toBe('saved');
    await act(async () => { release?.(); }); await flush();
    expect(screen.container.textContent).toBe('saved');
    // Another thread starts from nothing.
    port.client = fakeClient(async () => ({ data: [], error: null }));
    await screen.rerender(h(Probe, { scope: 'thread-2', ids: ['m9'] }));
    expect(marks.at(-1)?.saved.size ?? 0).toBe(0);
  });
});
