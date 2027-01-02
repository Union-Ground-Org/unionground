// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// #13581: use the real message action component and its authorization reads.
const port = vi.hoisted(() => ({
  rpc: vi.fn(), task: vi.fn(), openLinked: vi.fn(), push: vi.fn(), current: vi.fn(async () => true),
  app: {} as Record<string, unknown>,
  focused: true,
  context: vi.fn(),
  client: null as unknown,
  lastQuickAddProps: null as null | {
    source: unknown;
    returnFocusRef?: { current: unknown };
    onDismiss?: () => void;
    onOpenTask?: (task: { id: string; href?: string | null }) => void;
    onCreated?: (result: { task: { id: string; title: string }; assigneeId: string | null; place: string; created?: boolean }) => void;
  },
  connectedVisible: false,
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => ({ ...stubSessionWriter(() => ({ rpc: port.rpc }), 'member-1'), isCurrent: port.current }),
  getSupabaseClient: () => port.client,
}));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => true, useScreenReaderKnownOff: () => false }));
vi.mock('./MessageHoldMenu', () => ({ MessageHoldMenu: ({ anchor, items }: { anchor: unknown; items: { id: string; label: string; onPress: () => void }[] }) => anchor ? h('section', null, items.map((item) => h('button', { key: item.id, onClick: item.onPress }, item.label))) : null }));
vi.mock('./ReminderPicker', () => ({ ReminderPicker: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: port.push }), useIsFocused: () => port.focused }));
vi.mock('./ConnectedRecordActions', () => ({
  ConnectedRecordActions: ({ visible }: { visible?: boolean }) => {
    port.connectedVisible = Boolean(visible);
    return visible ? h('section', { 'data-connected-sheet': 'open' }, 'Connected sheet') : null;
  },
}));
vi.mock('./TaskQuickAddSheet', () => ({
  TaskQuickAdd: (props: {
    source: unknown;
    returnFocusRef?: { current: unknown };
    onDismiss?: () => void;
    onOpenTask?: (task: { id: string; href?: string | null }) => void;
    onCreated?: (result: { task: { id: string; title: string }; assigneeId: string | null; place: string; created?: boolean }) => void;
  }) => {
    port.lastQuickAddProps = props;
    return h('section', { 'data-task-source': JSON.stringify(props.source) }, 'Shared task sheet');
  },
}));
vi.mock('../lib/chapterTaskAccess', () => ({ useChapterTaskTools: () => ({ canCreate: true }) }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => ({ context: port.context }), connectedStaffAccess: () => true }));

import { NativeMessageActions } from './NativeMessageActions';
import { WorkflowMessageActions } from './WorkflowActions';
let screen: Rendered | null = null;
beforeEach(() => {
  port.app = {
    mode: 'authenticated',
    session: { user: { id: 'member-1' } },
    organizationID: 'org-a',
    chapterRoles: ['steward'],
    organizationRoles: [],
    authorizedRoles: ['steward'],
    dashboard: { member: { chapterID: 'chapter-a' } },
  };
  port.focused = true;
  port.lastQuickAddProps = null;
  port.connectedVisible = false;
});
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  port.rpc.mockReset();
  port.task.mockReset();
  port.openLinked.mockReset();
  port.push.mockReset();
  port.context.mockReset();
  setPlatform('ios');
});
it('offers Make a task after the message and its task capability are authorized', async () => {
  port.rpc.mockResolvedValue({ data: { canEdit: false, saved: false, reminders: [], reactions: [] }, error: null });
  screen = await render(h(NativeMessageActions, {
    sourceKind: 'private', messageID: 'm1', accessibilityLabel: 'Message',
    onCompose: () => undefined, children: h('span', null, 'Message body'),
    readTaskAction: async () => true, onMakeTask: port.task,
  } as Parameters<typeof NativeMessageActions>[0]));
  await press(screen.container.querySelector('[aria-label="Message"]')!);
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  expect(screen.container.textContent).toContain('Make a task');
});
const state = { data: { canEdit: false, saved: false, reminders: [], reactions: [] }, error: null };
const view = (readTaskAction: () => Promise<boolean>) => h(NativeMessageActions, {
  sourceKind: 'private', messageID: 'm1', accessibilityLabel: 'Message',
  onCompose: () => undefined, children: h('span', null, 'Message body'), readTaskAction, onMakeTask: port.task,
});
const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
it.each(['ios', 'android'])('opens only after menu dismissal and a fresh capability check on %s', async (os) => {
  setPlatform(os as 'ios' | 'android');
  vi.useFakeTimers();
  try {
    port.rpc.mockResolvedValue(state);
    const read = vi.fn().mockResolvedValue(true);
    screen = await render(view(read));
    await press(screen.container.querySelector('[aria-label="Message"]')!);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await press([...screen.container.querySelectorAll('button')].find((node) => node.textContent === 'Make a task')!);
    expect(port.task).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(port.task).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});
it.each<['ios' | 'android', 'en' | 'es']>([
  ['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es'],
])('retires Make a task on a role switch during the final session check on %s (%s)', async (os, language) => {
  setPlatform(os);
  vi.useFakeTimers();
  try {
    port.app = { ...port.app, memberLanguage: language, authorizedRoles: ['steward', 'advisor'], chosenStaffRole: 'steward' };
    port.rpc.mockResolvedValue(state);
    let finish!: (current: boolean) => void;
    let finalCheckPending = false;
    const pending = new Promise<boolean>(resolve => { finish = resolve; });
    const read = vi.fn().mockResolvedValueOnce(true).mockImplementationOnce(async () => {
      port.current.mockImplementationOnce(() => { finalCheckPending = true; return pending; });
      return true;
    });
    screen = await render(view(read));
    await press(screen.container.querySelector('[aria-label="Message"]')!);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    const label = language === 'es' ? 'Crear una tarea' : 'Make a task';
    await press([...screen.container.querySelectorAll('button')].find(node => node.textContent === label)!);
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(finalCheckPending).toBe(true);
    port.app = { ...port.app, chosenStaffRole: 'advisor' };
    await screen.rerender(view(read));
    await act(async () => { finish(true); });
    expect(port.task).not.toHaveBeenCalled();
  } finally { port.current.mockReset(); vi.useRealTimers(); }
});
it('keeps task creation absent when the source capability is denied', async () => {
  port.rpc.mockResolvedValue(state);
  screen = await render(view(async () => false));
  await press(screen.container.querySelector('[aria-label="Message"]')!); await flush();
  expect(screen.container.textContent).not.toContain('Make a task');
  expect(screen.container.textContent).toContain('Reply');
});
it('discards a capability read that completes after a campaign switch', async () => {
  port.rpc.mockResolvedValue(state);
  let finish: (value: boolean) => void = () => undefined;
  const read = () => new Promise<boolean>((resolve) => { finish = resolve; });
  screen = await render(view(read));
  await press(screen.container.querySelector('[aria-label="Message"]')!);
  port.app = { ...port.app, dashboard: { member: { chapterID: 'chapter-b' } } };
  await screen.rerender(view(read));
  await act(async () => { finish(true); }); await flush();
  expect(screen.container.textContent).not.toContain('Make a task');
  expect(port.task).not.toHaveBeenCalled();
});
it('uses Spanish for the message task action', async () => {
  port.app = { ...port.app, memberLanguage: 'es' };
  port.rpc.mockResolvedValue(state);
  screen = await render(view(async () => true));
  await press(screen.container.querySelector('[aria-label="Message"]')!); await flush();
  expect(screen.container.textContent).toContain('Crear una tarea');
});
it.each(['private', 'channel'] as const)('hands the exact %s source, scope, and message trigger ref to the shared sheet', async (sourceKind) => {
  setPlatform('android');
  port.rpc.mockResolvedValue(state);
  port.context.mockResolvedValue({ available: true, canCreateTask: true, linkedTask: null });
  screen = await render(h(WorkflowMessageActions, { sourceKind, messageID: 'm1', accessibilityLabel: 'Message', onCompose: () => undefined, children: h('span', null, 'Body') }));
  const trigger = screen.container.querySelector('[aria-label="Message"]')!;
  await press(trigger); await flush();
  await press([...screen.container.querySelectorAll('button')].find((node) => node.textContent === 'Make a task')!); await flush();
  const source = { kind: sourceKind === 'private' ? 'private_message' : 'channel_post', id: 'm1', chapterId: 'chapter-a', organizationId: 'org-a' };
  expect(port.context).toHaveBeenCalledWith(source);
  expect(JSON.parse(screen.container.querySelector('[data-task-source]')!.getAttribute('data-task-source')!)).toEqual(source);
  expect(port.lastQuickAddProps?.returnFocusRef?.current).toBe(trigger);
  // Dismissing (such as on blur or after BottomSheet onClosed) lets Make a task reopen the sheet.
  await act(async () => { port.lastQuickAddProps?.onDismiss?.(); });
  expect(screen.container.querySelector('[data-task-source]')).toBeNull();
  await press(trigger); await flush();
  await press([...screen.container.querySelectorAll('button')].find((node) => node.textContent === 'Make a task')!); await flush();
  expect(screen.container.querySelector('[data-task-source]')).not.toBeNull();
  port.app = { ...port.app, organizationID: 'org-b' };
  await screen.rerender(h(WorkflowMessageActions, { sourceKind, messageID: 'm1', accessibilityLabel: 'Message', onCompose: () => undefined, children: h('span', null, 'Body') }));
  expect(screen.container.querySelector('[data-task-source]')).toBeNull();
});

it('offers Open linked task instead of Make a task when the message already has a linked task', async () => {
  setPlatform('android');
  port.rpc.mockResolvedValue(state);
  // Main returns both linkedTask and canCreateTask: true on an already-linked message.
  port.context.mockResolvedValue({
    available: true,
    canCreateTask: true,
    linkedTask: { id: 'task-existing', title: 'Existing follow-up', status: 'to_do', href: '/m/tasks?task=task-existing' },
  });
  screen = await render(h(WorkflowMessageActions, { sourceKind: 'private', messageID: 'm-linked', accessibilityLabel: 'Message', onCompose: () => undefined, children: h('span', null, 'Body') }));
  await press(screen.container.querySelector('[aria-label="Message"]')!); await flush();
  expect(screen.container.textContent).toContain('Open linked task');
  expect(screen.container.textContent).not.toContain('Make a task');
  await press([...screen.container.querySelectorAll('button')].find((node) => node.textContent === 'Open linked task')!); await flush();
  expect(port.push).toHaveBeenCalledWith('/task/task-existing');
  expect(screen.container.querySelector('[data-task-source]')).toBeNull();
});

it('opens the linked task instead of the blank sheet when another staff member links one before tap', async () => {
  setPlatform('android');
  port.rpc.mockResolvedValue(state);
  port.context
    .mockResolvedValueOnce({ available: true, canCreateTask: true, linkedTask: null })
    .mockResolvedValueOnce({
      available: true,
      canCreateTask: true,
      linkedTask: { id: 'task-race', title: 'Race winner', status: 'backlog', href: '/m/tasks?task=task-race' },
    });
  screen = await render(h(WorkflowMessageActions, { sourceKind: 'channel', messageID: 'm-race', accessibilityLabel: 'Message', onCompose: () => undefined, children: h('span', null, 'Body') }));
  await press(screen.container.querySelector('[aria-label="Message"]')!); await flush();
  await press([...screen.container.querySelectorAll('button')].find((node) => node.textContent === 'Make a task')!); await flush();
  expect(port.push).toHaveBeenCalledWith('/task/task-race');
  expect(screen.container.querySelector('[data-task-source]')).toBeNull();
});

const namedActions = (element: Element): { name: string; label?: string }[] =>
  JSON.parse(element.getAttribute('data-accessibility-actions') ?? '[]') as { name: string; label?: string }[];

it.each([true, false])('names the screen-reader action Open linked task after creation outcome created=%s without reopening the menu', async (created) => {
  setPlatform('android');
  port.rpc.mockResolvedValue(state);
  port.context.mockResolvedValue({ available: true, canCreateTask: true, linkedTask: null });
  screen = await render(h(WorkflowMessageActions, { sourceKind: 'private', messageID: `m-outcome-${String(created)}`, accessibilityLabel: 'Message', onCompose: () => undefined, children: h('span', null, 'Body') }));
  const trigger = screen.container.querySelector('[aria-label="Message"]')!;
  await press(trigger); await flush();
  expect(namedActions(trigger)).toContainEqual({ name: 'makeTask', label: 'Make a task' });
  expect(namedActions(trigger).some((action) => action.name === 'openTask')).toBe(false);
  await press([...screen.container.querySelectorAll('button')].find((node) => node.textContent === 'Make a task')!); await flush();
  expect(port.lastQuickAddProps?.onCreated).toBeDefined();
  await act(async () => {
    port.lastQuickAddProps?.onCreated?.({
      task: { id: 'task-confirmed', title: 'Confirmed follow-up' },
      assigneeId: null,
      place: 'General',
      created,
    });
    port.lastQuickAddProps?.onDismiss?.();
  });
  // Without reopening the hold menu, the refocused message trigger advertises Open linked task.
  expect(namedActions(trigger)).toContainEqual({ name: 'openTask', label: 'Open linked task' });
  expect(namedActions(trigger).some((action) => action.name === 'makeTask')).toBe(false);
});

it('invalidates a pending post-dismissal context read on navigation blur so a late linked result cannot push over another screen', async () => {
  setPlatform('android');
  port.rpc.mockResolvedValue(state);
  let resolveSecond: (value: unknown) => void = () => undefined;
  port.context
    .mockResolvedValueOnce({ available: true, canCreateTask: true, linkedTask: null })
    .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));
  const tree = () => h(WorkflowMessageActions, { sourceKind: 'private', messageID: 'm-blur-race', accessibilityLabel: 'Message', onCompose: () => undefined, children: h('span', null, 'Body') });
  screen = await render(tree());
  await press(screen.container.querySelector('[aria-label="Message"]')!); await flush();
  await press([...screen.container.querySelectorAll('button')].find((node) => node.textContent === 'Make a task')!); await flush();
  expect(port.context).toHaveBeenCalledTimes(2);
  // Leave the mounted conversation before the post-dismissal read completes.
  port.focused = false;
  await screen.rerender(tree());
  await act(async () => {
    resolveSecond({
      available: true,
      canCreateTask: true,
      linkedTask: { id: 'task-late', title: 'Late linked task', status: 'to_do', href: '/m/tasks?task=task-late' },
    });
  });
  await flush();
  expect(port.push).not.toHaveBeenCalled();
  expect(screen.container.querySelector('[data-task-source]')).toBeNull();
  // Returning afterward must not replay the invalidated pre-blur result either.
  port.focused = true;
  await screen.rerender(tree());
  await flush();
  expect(port.push).not.toHaveBeenCalled();
  expect(screen.container.querySelector('[data-task-source]')).toBeNull();
});
