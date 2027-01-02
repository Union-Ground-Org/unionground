// @vitest-environment jsdom
import { act, createElement as h, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accessibilityEscape, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { gestureOf, panEvent } from '../testing/gestureHandlerStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';

const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>, push: vi.fn(), focused: true, fontScale: 1,
  rpc: vi.fn<(name: string, args: Record<string, unknown>) => Promise<unknown>>(),
  unlock: vi.fn<() => Promise<void>>(),
  row: {} as LaterRowProps, rows: new Map<string, LaterRowProps>(),
  focusTargets: [] as unknown[], announced: [] as string[],
}));
type LaterRowProps = { accessibilityLabel: string; onPress?: () => void; onLongPress: () => void;
  onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => void };
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  return { ...rn, useWindowDimensions: () => ({ ...rn.Dimensions.get(), fontScale: port.fontScale }),
    AccessibilityInfo: { ...rn.AccessibilityInfo, sendAccessibilityEvent: (node: unknown) => { port.focusTargets.push(node); } } };
});
vi.mock('expo-router', () => ({ useRouter: () => ({ push: port.push }), useIsFocused: () => port.focused, Redirect: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// Ledger 1778: each focus target is a handle naming what it is, so a test can
// see where the shared sheet and the screen send screen reader focus.
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, Button: ({ focusRef, ...props }: { label: string; focusRef?: Ref<unknown> }) => {
    useImperativeHandle(focusRef, () => ({ part: props.label }));
    return h(ui.Button, props);
  } };
});
vi.mock('../components/PressableScale', async () => {
  const { Pressable } = await import('../testing/reactNativeStandIn');
  return { PRESS_SPRING_UI: {}, PressableScale: ({ ref, ...props }: LaterRowProps & { ref?: Ref<unknown> }) => {
    useImperativeHandle(ref, () => ({ row: props.accessibilityLabel }));
    port.row = props;
    port.rows.set(props.accessibilityLabel, props);
    return h(Pressable, props);
  } };
});
vi.mock('../lib/announce', async importOriginal => {
  // No type argument on importOriginal: Semgrep cannot parse that form (#13756).
  const actual: Record<string, unknown> = await importOriginal();
  const real = actual.useAccessibilityAnnouncementQueue as (owner: string) => (message: string, onDispatch?: () => void) => () => void;
  return { ...actual, useAccessibilityAnnouncementQueue: (owner: string) => {
    const queue = real(owner);
    return (message: string, onDispatch?: () => void) => { port.announced.push(message); return queue(message, onDispatch); };
  } };
});
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children: ReactNode }) => children }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/Los_Angeles' }) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
// The real shared sheet (ledger 1778), without the safe-area package.
vi.mock('../lib/windowInsets', () => ({ useWindowBottomInset: () => 34 }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => {
  const writer = stubSessionWriter(() => ({ rpc: port.rpc }));
  return { ...writer, client: async () => { await port.unlock(); return writer.client(); } };
} }));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => true, useScreenReaderKnownOff: () => false }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock('../components/MessageHoldMenu', () => ({ MessageHoldMenu: ({ anchor, items }: {
  anchor: unknown; items: { label: string; onPress: () => void }[];
}) => anchor ? items.map(item => h('button', { key: item.label, onClick: item.onPress }, item.label)) : null }));
vi.mock('../components/ReminderPicker', () => ({ ReminderPicker: () => null }));

import Later from '../../app/later';
import { NativeMessageActions } from '../components/NativeMessageActions';
import { useLaterTile } from './useLaterTile';

let screen: Rendered;
const text = () => screen.container.textContent ?? '';
const tap = (name: string | RegExp) => press(getExposed(screen.container, name));
const swipe = async () => act(async () => { gestureOf('later-swipe-saved-1').handlers.onEnd?.(panEvent({ translationX: 108 })); });
const rowOf = (line: string) => [...port.rows].reverse().find(([label]) => label.includes(line))![1];
const named = (actionName: string) => ({ nativeEvent: { actionName } });
// The shared sheet gives focus back a frame after it has gone.
const frames = () => act(async () => {
  for (let i = 0; i < 3; i++) await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
});
function Tile() {
  const tile = useLaterTile();
  return tile ? h('button', { onClick: tile.onPress }, tile.label, ' ', tile.count) : null;
}
const row = {
  id: 'saved-1', status: 'in_progress', sourceKind: 'private', targetId: 'thread', messageId: 'old',
  author: 'Alex', place: 'Shift', sentAt: '2026-01-01T05:30:00Z', firstLine: 'Earlier message', firstLineEs: null,
};
const page = (items: unknown[] = [row], next: unknown = null, total = items.length) =>
  ({ data: { items, next, counts: { inProgress: total, archived: 0, completed: 0 } } });

beforeEach(() => {
  port.app = { mode: 'authenticated', session: { user: { id: 'member-a' }, access_token: 'fixture' },
    dashboard: { member: { id: 'member-a', chapterID: 'chapter-a' } }, organizationID: 'org',
    confirmedMembershipScope: [{ organizationID: 'org', chapterID: 'chapter-a' }], memberLanguage: 'en' };
  port.focused = true;
  port.fontScale = 1;
  port.rpc.mockReset().mockResolvedValue(page());
  port.push.mockReset();
  port.unlock.mockReset().mockResolvedValue(undefined);
  port.rows.clear();
  port.focusTargets = [];
  port.announced = [];
});
afterEach(async () => { await screen?.unmount(); setPlatform('ios'); });

describe.each<'ios' | 'android'>(['ios', 'android'])('Later on %s', platform => {
  beforeEach(() => { setPlatform(platform); });

  const cursor = { savedAt: '2026-12-10T15:40:00.123456Z', id: row.id };
  const task = { ...row, id: 'task-save', sourceKind: 'task', messageId: 'note', targetId: 'work',
    place: 'Private meeting', firstLine: 'Task details' };
  const another = { ...row, id: 'other-save', firstLine: 'Still visible' };
  const remove = () => act(async () => port.row.onAccessibilityAction({ nativeEvent: { actionName: 'remove' } }));

  it.each(['en', 'es'])('rechecks earlier pages even when counts have not changed (%s)', async language => {
    port.app.memberLanguage = language;
    const next = { ...cursor, id: another.id };
    const end = page([{ ...row, id: 'last', firstLine: 'Last item' }], null, 2);
    port.rpc.mockResolvedValueOnce(page([task], cursor, 2))
      .mockImplementation(async (_name, args) => args.p_before_id ? end : page([another], next, 2));
    screen = await render(<Later />);
    const stale = port.row;
    expect(text()).toContain(task.place);
    await tap(language === 'es' ? 'Más mensajes' : 'More messages');
    expect(text()).not.toContain(task.place);
    expect(text()).not.toContain(task.firstLine);
    expect(text()).toContain(another.firstLine);
    expect(text()).toContain('Last item');
    expect(port.rpc.mock.calls.at(-1)?.[1]).toMatchObject({ p_before_saved_at: next.savedAt, p_before_id: next.id, p_limit: 50 });
    await act(async () => stale.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }));
    expect(port.push).not.toHaveBeenCalled();
  });

  it.each([['en', 'Deleted account'], ['es', 'Cuenta eliminada']])('names a deleted author in the worker\'s language (%s, #15592)', async (language, words) => {
    port.app.memberLanguage = language;
    port.rpc.mockResolvedValue(page([{ ...row, author: 'Deleted account' }]));
    screen = await render(<Later />);
    expect(text()).toContain(words);
    expect(port.row.accessibilityLabel).toContain(words);
    if (language === 'es') expect(`${text()} ${port.row.accessibilityLabel}`).not.toContain('Deleted account');
  });

  it.each([['en', 'You blocked this person.'], ['es', 'Bloqueaste a esta persona.']])('keeps a saved post of a blocked person in its place and names nobody (%s, #15989)', async (language, words) => {
    port.app.memberLanguage = language;
    port.rpc.mockResolvedValue(page([{ ...row, sourceKind: 'channel', author: '', firstLine: '', place: 'Night shift', hidden: true }]));
    screen = await render(<Later />);
    expect(port.row.accessibilityLabel).toMatch(/^Night shift, /);
    expect(port.row.accessibilityLabel.endsWith(words)).toBe(true);
    expect(text()).toContain(words);
    expect(text()).not.toMatch(/Someone|Alguien/);
  });

  it('discards an inaccessible prefix on an empty continuation', async () => {
    port.rpc.mockResolvedValueOnce(page([task], cursor)).mockResolvedValue(page([]));
    screen = await render(<Later />);
    await tap('More messages');
    expect(text()).not.toContain(task.firstLine);
    expect(text()).toContain('No saved messages in progress.');
  });

  it('retains only a refreshed prefix when the next read is interrupted; a refusal clears it', async () => {
    port.rpc.mockResolvedValueOnce(page([task], cursor)).mockResolvedValueOnce(page([another], cursor))
      .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ error: { code: '42501' } });
    screen = await render(<Later />);
    await tap('More messages');
    expect(text()).not.toContain(task.firstLine);
    expect(text()).toContain(another.firstLine);
    await tap('Try again');
    expect(text()).not.toContain(another.firstLine);
    expect(text()).toContain('Access to these messages');
  });

  it.each([true, false])('revalidates the page after a saved-id removal (removed=%s)', async removed => {
    const replacement = { ...row, id: 'new-save', firstLine: 'Replacement' };
    port.rpc.mockResolvedValueOnce(page([task, row])).mockResolvedValueOnce({ data: { removed } })
      .mockResolvedValueOnce(page(removed ? [] : [replacement]));
    screen = await render(<Later />);
    await remove();
    expect(port.rpc.mock.calls[1]).toEqual(['remove_member_later_item', { p_id: row.id }]);
    expect(text()).not.toContain(task.place);
    expect(text()).not.toContain(row.firstLine);
    expect(text()).toContain(removed ? 'Removed from Later.' : replacement.firstLine);
    expect(port.rpc).toHaveBeenCalledTimes(3);
  });

  it('does not restore a hidden sibling when revalidation after removal fails', async () => {
    port.rpc.mockResolvedValueOnce(page([task, row])).mockResolvedValueOnce({ data: { removed: true } })
      .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(page([another]));
    screen = await render(<Later />);
    await remove();
    expect(text()).not.toContain(task.place);
    expect(text()).toContain('Removed from Later.');
    await tap('Try again');
    expect(text()).toContain(another.firstLine);
  });

  it('keeps an authorized row and failure notice for a failed removal and allows retry', async () => {
    port.rpc.mockResolvedValueOnce(page()).mockResolvedValueOnce({ data: { removed: false } })
      .mockResolvedValueOnce(page()).mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: { removed: true } });
    screen = await render(<Later />);
    await remove();
    expect(text()).toContain(row.firstLine);
    expect(text()).toContain('could not be confirmed');
    await remove();
    expect(text()).toContain(row.firstLine);
    expect(text()).toContain('could not be confirmed');
    await remove();
    expect(text()).toContain('Removed from Later.');
  });

  it.each(['notificationHistoryScope', 'chosenStaffRole'])('discards late pages after %s changes', async field => {
    let resolve!: (value: unknown) => void;
    port.rpc.mockResolvedValueOnce(page([task], cursor)).mockReturnValueOnce(new Promise(done => { resolve = done; }));
    screen = await render(<Later />);
    await tap('More messages');
    port.app[field] = 'new';
    await screen.rerender(<Later />);
    await act(async () => resolve(page([row])));
    expect(text()).not.toContain(task.place);
    expect(text()).not.toContain(row.firstLine);
    expect(text()).toContain('Access to these messages');
  });

  it('rechecks the count in another part when removing the last archived item', async () => {
    port.rpc.mockResolvedValueOnce(page()).mockResolvedValueOnce(page([{ ...task, status: 'archived' }], null, 1))
      .mockResolvedValueOnce({ data: { removed: true } }).mockResolvedValueOnce(page([]));
    screen = await render(<Later />);
    await tap('Archived');
    await remove();
    expect(text()).toContain('In progress (0)');
    expect(text()).not.toContain(task.place);
  });

  it('discards a replay if access changes between its first and last page', async () => {
    port.rpc.mockResolvedValueOnce(page([task], cursor, 2)).mockResolvedValueOnce(page([task], cursor, 2))
      .mockResolvedValueOnce(page([])).mockResolvedValueOnce(page([another]));
    screen = await render(<Later />);
    await tap('More messages');
    expect(text()).not.toContain(task.place);
    await tap('Try again');
    expect(text()).toContain(another.firstLine);
  });

  it('ignores a late removal receipt after membership loss and readmission', async () => {
    let finish!: (value: unknown) => void;
    port.rpc.mockResolvedValueOnce(page([task, row])).mockReturnValueOnce(new Promise(done => { finish = done; }))
      .mockResolvedValueOnce(page([another]));
    screen = await render(<Later />);
    await remove();
    const membership = port.app.confirmedMembershipScope;
    port.app.confirmedMembershipScope = [];
    await screen.rerender(<Later />);
    expect(text()).not.toContain(task.place);
    port.app.confirmedMembershipScope = membership;
    await screen.rerender(<Later />);
    await act(async () => finish({ data: { removed: true } }));
    expect(text()).toContain(another.firstLine);
    expect(text()).not.toContain('Removed from Later.');
    expect(port.rpc).toHaveBeenCalledTimes(3);
  });

  it('retires an unsave while acquiring the client if only the membership changes', async () => {
    port.rpc.mockResolvedValueOnce({ data: { saved: true, reminders: [], reactions: [] } });
    const message = () => <NativeMessageActions sourceKind="private" messageID="old" accessibilityLabel="Note"
      onCompose={() => {}}>Note</NativeMessageActions>;
    screen = await render(message());
    await tap('Note');
    let release!: () => void;
    port.unlock.mockReturnValueOnce(new Promise<void>(resolve => { release = resolve; }));
    await tap('Remove from Later');
    expect(port.unlock).toHaveBeenCalledTimes(2);
    port.app.confirmedMembershipScope = [];
    await screen.rerender(message());
    await act(async () => release());
    expect(port.rpc.mock.calls.map(([name]) => name)).toEqual(['get_member_message_actions']);
  });

  it.each(['en', 'es'])('opens from a confirmed save and shows the exact older post in %s', async language => {
    const es = language === 'es';
    port.app.memberLanguage = language;
    port.fontScale = 3.12;
    const state = { saved: false, reminders: [], reactions: [] };
    port.rpc.mockResolvedValueOnce({ data: state }).mockResolvedValueOnce({ data: { state: { ...state, saved: true } } })
      .mockResolvedValueOnce({ data: { inProgress: 1 } })
      .mockResolvedValueOnce(page([{ ...row, sourceKind: 'channel', firstLineEs: 'Mensaje anterior' }]));
    screen = await render(<NativeMessageActions sourceKind="channel" messageID="old" accessibilityLabel="Post"
      onCompose={() => {}}>Post</NativeMessageActions>);
    await tap('Post');
    await tap(es ? 'Guardar para después' : 'Save for later');
    expect(port.rpc).toHaveBeenCalledWith('act_on_member_message', expect.objectContaining({ p_action: 'save', p_message_id: 'old' }));
    await screen.rerender(<Tile />);
    await tap(es ? 'Para después 1' : 'Later 1');
    expect(port.push).toHaveBeenCalledWith('/later');
    await screen.rerender(<Later />);
    expect(text()).toContain(es ? 'En curso (1)' : 'In progress (1)');
    expect(text()).toContain('Alex · Shift');
    expect(text()).toContain('2025');
    expect(text()).toContain('PST');
    await tap(es ? /Mensaje anterior/ : /Earlier message/);
    expect(port.push).toHaveBeenLastCalledWith('/channel/thread?post=old');
  });

  // Standards 2.17 area 12 (#13874): only the action doing the work is busy; a
  // part tab or More held by a move keeps its label, looks disabled and says
  // what it waits for, and pressing it does nothing else.
  it.each(['en', 'es'])('holds the parts and More with a reason, not a spinner, while a move is in flight (%s)', async language => {
    port.app.memberLanguage = language;
    const es = language === 'es';
    const wait = es ? 'Espera a que termine el cambio.' : 'Wait for the change to finish.';
    let finish: (value: unknown) => void = () => {};
    port.rpc.mockResolvedValueOnce(page([row, another], cursor, 3))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue(page([another], null, 2));
    screen = await render(<Later />);
    await remove();
    const held = es ? ['Archivados', 'Completados', 'Más mensajes'] : ['Archived', 'Completed', 'More messages'];
    for (const name of held) {
      const control = getExposed(screen.container, name);
      expect(control.getAttribute('aria-description')).toBe(wait);
      expect(control.getAttribute('aria-busy')).not.toBe('true');
    }
    const calls = port.rpc.mock.calls.length;
    await tap(held[2]!);
    await tap(held[0]!);
    expect(text()).toContain(wait);
    expect(port.rpc.mock.calls).toHaveLength(calls);
    expect(text()).toContain(another.firstLine);
    await act(async () => finish({ data: { removed: true } }));
    expect(text()).not.toContain(wait);
    expect(getExposed(screen.container, held[0]!).getAttribute('aria-description')).toBeNull();
  });

  // Ledger 1778: only the row being changed is busy. Another row
  // held by that change, or by More, is dimmed and says what it waits for; a
  // press, a hold or a named action on it explains and does nothing else.
  it.each(['en', 'es'])('keeps busy on the changing row and explains the held rows (%s)', async language => {
    port.app.memberLanguage = language;
    const es = language === 'es';
    const waitChange = es ? 'Espera a que termine el cambio.' : 'Wait for the change to finish.';
    const waitMore = es ? 'Espera a que se carguen más mensajes.' : 'Wait for more messages to load.';
    let finish: (value: unknown) => void = () => {};
    let more: (value: unknown) => void = () => {};
    port.rpc.mockResolvedValueOnce(page([row, another], cursor, 3))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(page([row], cursor, 2))
      .mockImplementationOnce(() => new Promise(resolve => { more = resolve; }))
      .mockResolvedValue(page([], null, 2));
    screen = await render(<Later />);
    await act(async () => rowOf(another.firstLine).onAccessibilityAction(named('remove')));
    const changing = getExposed(screen.container, new RegExp(another.firstLine));
    expect(changing.getAttribute('aria-busy')).toBe('true');
    let held = getExposed(screen.container, new RegExp(row.firstLine));
    expect(held.getAttribute('aria-busy')).not.toBe('true');
    expect(held.getAttribute('aria-disabled')).toBe('true');
    expect(held.getAttribute('aria-description')).toBe(waitChange);
    const calls = port.rpc.mock.calls.length;
    const stale = rowOf(row.firstLine);
    await act(async () => stale.onPress?.());
    await act(async () => stale.onLongPress());
    await act(async () => stale.onAccessibilityAction(named('activate')));
    await act(async () => stale.onAccessibilityAction(named('archived')));
    expect(port.announced).toEqual([waitChange, waitChange, waitChange, waitChange]);
    expect(port.push).not.toHaveBeenCalled();
    expect(port.rpc.mock.calls).toHaveLength(calls);
    expect(text()).not.toContain(es ? 'Acciones del mensaje' : 'Message actions');
    await act(async () => finish({ data: { removed: true } }));
    expect(text()).not.toContain(another.firstLine);
    held = getExposed(screen.container, new RegExp(row.firstLine));
    expect(held.getAttribute('aria-description')).toBe(es ? 'Abre el mensaje. Mantén pulsado para ver más acciones.'
      : 'Open the message. Press and hold for more actions.');
    expect(held.getAttribute('aria-disabled')).toBeNull();

    await tap(es ? 'Más mensajes' : 'More messages');
    held = getExposed(screen.container, new RegExp(row.firstLine));
    expect(getExposed(screen.container, es ? 'Más mensajes' : 'More messages').getAttribute('aria-busy')).toBe('true');
    expect(held.getAttribute('aria-busy')).not.toBe('true');
    expect(held.getAttribute('aria-description')).toBe(waitMore);
    port.announced = [];
    await act(async () => rowOf(row.firstLine).onPress?.());
    expect(port.announced).toEqual([waitMore]);
    expect(port.push).not.toHaveBeenCalled();
    await act(async () => more(page([row], cursor, 2)));
    expect(getExposed(screen.container, new RegExp(row.firstLine)).getAttribute('aria-description')).not.toBe(waitMore);
  });

  // Ledger 1778: a sheet a row opened gives focus back to that row
  // while it is on screen. When the change removes the row, before or after
  // the sheet has gone, focus goes to the selected part instead of nowhere.
  it.each(['en', 'es'])('returns focus from the sheet to its row, or to the part once the row is gone (%s)', async language => {
    port.app.memberLanguage = language;
    const es = language === 'es';
    const part = es ? /^En curso/ : /^In progress/;
    let finish: (value: unknown) => void = () => {};
    port.rpc.mockResolvedValueOnce(page([row, another], null, 2))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(page([another], null, 1));
    screen = await render(<Later />);
    await act(async () => rowOf(row.firstLine).onLongPress());
    expect(text()).toContain(es ? 'Acciones del mensaje' : 'Message actions');
    await act(async () => accessibilityEscape());
    await frames();
    expect(text()).not.toContain(es ? 'Acciones del mensaje' : 'Message actions');
    expect(port.focusTargets.at(-1)).toEqual({ row: expect.stringContaining(row.firstLine) });

    await act(async () => rowOf(row.firstLine).onLongPress());
    await tap(es ? 'Marcar como completado' : 'Mark completed');
    await frames();
    expect(port.focusTargets.at(-1)).toEqual({ row: expect.stringContaining(row.firstLine) });
    await act(async () => finish({ data: { id: row.id, status: 'completed' } }));
    await frames();
    expect(text()).not.toContain(row.firstLine);
    expect(port.focusTargets.at(-1)).toEqual({ part: expect.stringMatching(part) });
    const count = port.focusTargets.length;
    await act(async () => rowOf(another.firstLine).onAccessibilityAction(named('activate')));
    await frames();
    expect(port.focusTargets).toHaveLength(count);
  });

  it.each(['en', 'es'])('sends focus to the part when a practice change removed the row before the sheet went (%s)', async language => {
    port.app.memberLanguage = language;
    port.app.sampleHat = 'member';
    const es = language === 'es';
    port.rpc.mockResolvedValueOnce(page([row, another], null, 2));
    screen = await render(<Later />);
    await act(async () => rowOf(row.firstLine).onLongPress());
    await tap(es ? 'Archivar' : 'Archive');
    await frames();
    expect(text()).not.toContain(row.firstLine);
    expect(port.focusTargets.filter(node => node && typeof node === 'object' && 'row' in node)).toEqual([]);
    expect(port.focusTargets.at(-1)).toEqual({ part: expect.stringMatching(es ? /^En curso/ : /^In progress/) });
    // A named action on a focused row that removes it moves focus the same way.
    await act(async () => rowOf(another.firstLine).onAccessibilityAction(named('completed')));
    await frames();
    expect(text()).not.toContain(another.firstLine);
    expect(port.focusTargets.at(-1)).toEqual({ part: expect.stringMatching(es ? /^En curso/ : /^In progress/) });
    expect(port.focusTargets).toHaveLength(2);
    expect(port.rpc.mock.calls.map(([name]) => name)).toEqual(['list_member_later']);
  });

  it('moves by saved id through hold, swipe and a named action; restores completed rows', async () => {
    port.rpc.mockResolvedValueOnce(page()).mockResolvedValueOnce({ data: { id: row.id, status: 'archived' } })
      .mockResolvedValueOnce(page([{ ...row, status: 'archived' }], null, 0))
      .mockResolvedValueOnce({ data: { id: row.id, status: 'completed' } })
      .mockResolvedValueOnce(page([{ ...row, status: 'completed' }], null, 0))
      .mockResolvedValueOnce({ data: { id: row.id, status: 'in_progress' } })
      .mockResolvedValueOnce(page()).mockResolvedValueOnce({ data: { removed: true } });
    screen = await render(<Later />);
    await act(async () => port.row.onLongPress());
    await tap('Archive');
    expect(text()).not.toContain(row.firstLine);
    await tap('Archived');
    await swipe();
    await tap('Completed');
    await swipe();
    await tap(/^In progress \(\d+\)$/);
    expect(text()).toContain(row.firstLine);
    await act(async () => port.row.onAccessibilityAction({ nativeEvent: { actionName: 'remove' } }));
    expect(port.rpc.mock.calls.filter(([name]) => name !== 'list_member_later')).toEqual([
      ['set_member_later_status', { p_id: row.id, p_status: 'archived' }],
      ['set_member_later_status', { p_id: row.id, p_status: 'completed' }],
      ['set_member_later_status', { p_id: row.id, p_status: 'in_progress' }],
      ['remove_member_later_item', { p_id: row.id }],
    ]);
    expect(text()).toContain('Removed from Later.');
  });

  it('uses both cursor fields and the selected message, not just the parent', async () => {
    const cursor = { savedAt: '2026-12-01T11:00:00.000123Z', id: row.id };
    port.rpc.mockResolvedValueOnce(page([row], cursor, 2)).mockResolvedValueOnce(page([row], cursor, 2)).mockResolvedValueOnce(page([
      row, { ...row, sourceKind: 'task', id: 'saved-2', messageId: 'older', firstLine: 'Task note' },
    ]));
    screen = await render(<Later />);
    await tap(/Earlier message/);
    expect(port.push).toHaveBeenCalledWith('/conversation/thread?message=old');
    await tap('More messages');
    expect(port.rpc).toHaveBeenLastCalledWith('list_member_later', {
      p_status: 'in_progress', p_before_saved_at: cursor.savedAt, p_before_id: cursor.id, p_limit: 50,
    });
    expect(text().split(row.firstLine)).toHaveLength(2);
    await tap(/Task note/);
    expect(port.push).toHaveBeenLastCalledWith('/task-conversation/thread?message=older');
  });

  it('distinguishes failure from empty, keeps an unconfirmed row and conceals a refused one', async () => {
    port.rpc.mockResolvedValueOnce({ error: { code: 'offline' } }).mockResolvedValueOnce(page())
      .mockResolvedValueOnce({ error: { code: 'offline' } }).mockResolvedValueOnce({ error: { code: '42501' } });
    screen = await render(<Later />);
    expect(text()).toContain('Saved messages could not be loaded.');
    expect(text()).not.toContain('No saved messages');
    await tap('Try again');
    await swipe();
    expect(text()).toContain('could not be confirmed');
    expect(text()).toContain(row.firstLine);
    await swipe();
    expect(text()).toContain('Access to these messages');
    expect(text()).not.toContain(row.firstLine);
  });

  it('drops redacted messages on return and ignores an older part read', async () => {
    let resolve!: (value: unknown) => void;
    port.rpc.mockResolvedValueOnce(page()).mockReturnValueOnce(new Promise(done => { resolve = done; }))
      .mockResolvedValueOnce(page([]));
    screen = await render(<Later />);
    expect(text()).toContain(row.firstLine);
    port.focused = false;
    await screen.rerender(<Later />);
    expect(text()).not.toContain(row.firstLine);
    port.focused = true;
    await screen.rerender(<Later />);
    await tap('Archived');
    await act(async () => resolve(page()));
    expect(text()).toContain('No archived messages.');
    expect(text()).not.toContain(row.firstLine);
  });

  it('refuses old sheet actions and drops source text on a workspace change', async () => {
    screen = await render(<Later />);
    const previous = port.row;
    await act(async () => previous.onLongPress());
    port.app.organizationID = 'elsewhere';
    await screen.rerender(<Later />);
    expect(text()).not.toContain(row.firstLine);
    expect(text()).not.toContain('Mark completed');
    await act(async () => previous.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }));
    expect(port.push).not.toHaveBeenCalled();
    await act(async () => previous.onAccessibilityAction({ nativeEvent: { actionName: 'remove' } }));
    expect(port.rpc).toHaveBeenCalledTimes(1);
  });

  it('does not dispatch a pending swipe after a membership loss during session confirmation', async () => {
    screen = await render(<Later />);
    let release!: () => void;
    port.unlock.mockReturnValueOnce(new Promise<void>(resolve => { release = resolve; }));
    await swipe();
    port.app.confirmedMembershipScope = [];
    await screen.rerender(<Later />);
    await act(async () => release());
    expect(port.rpc).toHaveBeenCalledTimes(1);
    expect(text()).not.toContain(row.firstLine);
    expect(text()).toContain('Access to these messages');
  });

  it('keeps a page on a network failure but hides it on a refused next page', async () => {
    port.rpc.mockResolvedValueOnce(page([row], { id: row.id, savedAt: row.sentAt }))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ status: 403, error: {} });
    screen = await render(<Later />);
    await tap('More messages');
    expect(text()).toContain(row.firstLine);
    await tap('Try again');
    expect(text()).not.toContain(row.firstLine);
    expect(text()).toContain('Access to these messages');
  });

  it.each([
    ['en', false, 'Save for later'], ['es', false, 'Guardar para después'],
    ['en', true, 'Remove from Later'], ['es', true, 'Quitar de Para después'],
  ] as const)('cancels a pending message toggle on demo entry (%s, saved=%s)', async (language, saved, label) => {
    port.app.memberLanguage = language;
    port.rpc.mockResolvedValueOnce({ data: { saved, reminders: [], reactions: [] } });
    const message = () => <NativeMessageActions sourceKind="private" messageID="old" accessibilityLabel="Note"
      onCompose={() => {}}>Note</NativeMessageActions>;
    screen = await render(message());
    await tap('Note');
    let release!: () => void;
    port.unlock.mockReturnValueOnce(new Promise<void>(resolve => { release = resolve; }));
    await tap(label);
    expect(port.unlock).toHaveBeenCalledTimes(2);
    port.app.sampleHat = 'member';
    await screen.rerender(message());
    await act(async () => release());
    expect(port.rpc.mock.calls.map(([name]) => name)).toEqual(['get_member_message_actions']);
  });

  it('never moves or saves a shared demo message on the server', async () => {
    port.app.sampleHat = 'member';
    port.rpc.mockResolvedValueOnce({ data: { saved: false, reminders: [], reactions: [] } });
    screen = await render(<NativeMessageActions sourceKind="private" messageID="old" accessibilityLabel="Note"
      onCompose={() => {}}>Note</NativeMessageActions>);
    await tap('Note');
    await tap('Save for later');
    expect(text()).toContain('Practice only');
    await screen.rerender(<Later />);
    await swipe();
    expect(text()).toContain('Practice only');
    expect(port.rpc.mock.calls.map(([name]) => name)).toEqual(['get_member_message_actions', 'list_member_later']);
  });
});
