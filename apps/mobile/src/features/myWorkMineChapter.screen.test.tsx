// @vitest-environment jsdom
// #13579 area 3: on My work, staff switch between Mine and Chapter under the
// title; members never see the switch. Chapter shows the chapter's tasks in the
// same list; a link to the retired Chapter tasks screen opens it
// (?scope=chapter); its text filter is named on the page with Reset filter; and
// the Display sheet, under Chapter only, carries Saved filters and Archived
// tasks for the people who had them on the old screen. The reads are stood in
// (useMyWork); the switch, the store, the page and the sheet are real.
import { createElement as h, useEffect, useRef, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { resetMyWorkFilters, setMyWorkFilters, type MyWorkScope } from '../lib/myWorkFilters';
import { taskRow, type MyWorkRow } from '../lib/myWorkList';
import type { MyWorkTask } from '../services/myWorkTasks';
import { useWorkStrip } from '../lib/tabBarAction';
import { exposedNames, getExposed, Platform, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

const task = (id: string, title: string): MyWorkTask => ({
  id, title, status: 'to_do', priority: null, workstream: 'Committee members', dueDate: null, doneAt: null, updatedAt: '2026-12-01T14:00:00Z',
});
const port = vi.hoisted(() => ({
  planning: false, rpc: vi.fn(),
  push: vi.fn(), setParams: vi.fn(), params: {} as Record<string, string>, app: {} as Record<string, unknown>,
  tools: { canSeeChapter: true, canKeepFilters: true, canArchive: true, canCreate: true },
  reads: [] as string[], returns: 0, retry: vi.fn(), showDone: true, focused: true,
  rows: {} as Record<string, unknown[]>,
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, Screen: ({ children }: { children?: ReactNode }) => h('div', null, children) };
});
vi.mock('../lib/useBusinessWriter', () => ({ useBusinessWriter: () => ({ client: async () => ({ rpc: port.rpc }) }) }));
vi.mock('expo-router', () => ({ useIsFocused: () => port.focused, useRouter: () => ({ push: port.push, setParams: port.setParams }), useLocalSearchParams: () => port.params }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// As the real sheet, it says when it has gone: Display's links wait for that on an iPhone (#16015).
vi.mock('../components/BottomSheet', () => ({ BottomSheet: ({ open, children, onClosed }: { open: boolean; children?: ReactNode; onClosed?: () => void }) => {
  const was = useRef(open);
  useEffect(() => { if (was.current && !open) onClosed?.(); was.current = open; });
  return open ? h('div', { role: 'dialog' }, children) : null;
} }));
vi.mock('../components/TaskQuickAddSheet', () => ({ TaskQuickAdd: ({ namesUnanswered }: { namesUnanswered?: boolean }) => (namesUnanswered ? h('p', { 'data-names-unanswered': '' }) : null) }));
vi.mock('../components/StaffQuickCapture', () => ({ StaffQuickCapture: () => null }));
vi.mock('../components/StaffRolePicker', () => ({ StaffRolePicker: () => null }));
vi.mock('../data/useChannels', () => ({ useChannelStore: () => ({ subscribe: () => () => {}, getVersion: () => 0 }) }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => undefined }));
vi.mock('../lib/chrome', () => ({ useNativeTabContentInset: () => 0 }));
vi.mock('../services/displayPreference', async () => {
  const { workDisplaySpec } = await import('../lib/workDisplay');
  return { useDisplayPreference: () => [{ ...workDisplaySpec.defaults, showDone: port.showDone }, async () => undefined] };
});
vi.mock('../services/memberSwitches', () => ({ useMemberSwitchRead: (key: string) => key === 'features.ai_assistant.enabled' && port.planning, useMemberChapterLabel: () => undefined }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeOrgStartGuide: () => null }));
vi.mock('./guideLayers/StaffGuides', () => ({ NativeStaffGuides: () => null }));
vi.mock('./mi1/neuroMapSwitch', () => ({ NEURO_MAP_SWITCH_KEY: 'neuro' }));
vi.mock('./MyWorkBoard', () => ({ MyWorkBoard: () => null }));
vi.mock('./unansweredBookings', () => ({ UnansweredBookingNotice: () => null }));
vi.mock('../lib/chapterTaskAccess', () => ({ useChapterTaskTools: () => port.tools }));
vi.mock('./useMyWork', () => ({
  useMyWork: (_cases: unknown, _enabled: boolean, scope: MyWorkScope, _contents: string, returns: number) => {
    port.reads.push(scope);
    port.returns = returns;
    return { rows: port.rows[scope] ?? [], today: '2026-12-11', weekEnd: '2026-12-13', loading: false, failedReads: [], retry: port.retry, replaceTask: vi.fn() };
  },
}));
// The list draws each row's title, and says when it is the Chapter view.
vi.mock('./MyWorkList', () => ({
  MyWorkList: ({ work, chapter, filtered }: { work: { rows: MyWorkRow[] }; chapter: boolean; filtered: boolean }) => h('ul', { 'data-chapter': String(chapter), 'data-filtered': String(filtered) },
    work.rows.map((row) => h('li', { key: row.key }, row.title))),
}));

import WorkScreen from './WorkScreen';

const staff = {
  mode: 'authenticated', session: { user: { id: 'staff-a' } }, memberLanguage: 'en', organizationID: 'org-a',
  authorizedRoles: ['steward'], chapterRoles: ['steward'], organizationRoles: [], staffRoleChoices: [],
  dashboard: { cases: [], member: { chapterID: 'chapter-a' } }, refreshing: false, refresh: vi.fn(), error: null,
};

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  resetMyWorkFilters();
  port.params = {};
  port.planning = false;
  port.rpc.mockReset();
  port.reads = [];
  port.push.mockReset();
  port.setParams.mockReset();
  port.retry.mockReset();
  port.tools = { canSeeChapter: true, canKeepFilters: true, canArchive: true, canCreate: true };
  setPlatform('ios');
  Platform.Version = 18;
  port.showDone = true;
  port.focused = true;
});

function setup(app: Record<string, unknown> = staff) {
  port.app = app;
  port.rows = {
    mine: [taskRow(task('m1', 'Call Dana back'))],
    chapter: [taskRow(task('c1', 'Book room 2')), taskRow(task('c2', 'Post the swap list'))],
  };
}
const text = () => screen!.container.textContent ?? '';
const list = () => screen!.container.querySelector('ul')!;
// The kind filters sit in the tab strip; Work's desks have a Cases heading of their own (#14909).
const strip = () => screen!.container.querySelector('footer')!;

function WithTabHost() {
  const strip = useWorkStrip();
  return h('main', null, h(WorkScreen), h('footer', null, strip));
}

it.each<'ios' | 'android'>(['ios', 'android'])('publishes only readable kinds in Spanish, independently of Add, and withdraws on blur (%s)', async (os) => {
  setPlatform(os);
  Platform.Version = 26;
  setup({ ...staff, memberLanguage: 'es', authorizedRoles: ['member'], chapterRoles: ['member'] });
  port.tools = { canSeeChapter: false, canKeepFilters: false, canArchive: false, canCreate: false };
  port.rows.mine!.push(...['appointment', 'vote', 'reminder', 'case', 'form'].map((kind) => ({ kind, title: kind, key: kind, done: false })));
  screen = await render(h(WithTabHost));
  const host = screen.container.querySelector('footer')!;
  expect(exposedNames(host)).toEqual(['Todo', 'Tareas', 'Asuntos', 'Formularios', 'Recordatorios', 'Votaciones', 'Reuniones individuales']);
  await press(getExposed(host, 'Recordatorios'));
  expect(list().textContent).toBe('reminder');
  port.focused = false;
  await screen.rerender(h(WithTabHost));
  expect(host.textContent).toBe('');
});

it('respects Show Done, Campaign and Board when deciding what can be filtered', async () => {
  setup();
  port.showDone = false;
  port.rows.mine!.push({ kind: 'case', key: 'c', done: true }, { kind: 'form', key: 'f', done: false });
  screen = await render(h(WithTabHost));
  expect(exposedNames(strip())).not.toContain('Issues');
  await press(getExposed(screen.container, 'Forms'));
  await press(getExposed(screen.container, 'Campaign'));
  expect(list().children).toHaveLength(2);
  expect(exposedNames(screen.container)).not.toContain('Forms');
  await press(getExposed(screen.container, 'Mine'));
  expect(getExposed(screen.container, 'All').getAttribute('aria-selected')).toBe('true');
  port.params = { view: 'board' };
  port.showDone = true;
  await screen.rerender(h(WithTabHost));
  expect(exposedNames(strip())).toContain('Issues');
  expect(exposedNames(screen.container)).not.toContain('Forms');
});

it('filters Mine without losing the other choices and clears a vanished kind', async () => {
  setup();
  const form = { kind: 'form', title: 'Travel request', key: 'form:1', done: false };
  port.rows.mine!.push(form);
  screen = await render(h(WithTabHost));
  await press(getExposed(screen.container, 'Forms'));
  expect(list().textContent).toBe('Travel request');
  expect(getExposed(screen.container, 'Forms').getAttribute('aria-selected')).toBe('true');
  expect(exposedNames(strip())).not.toContain('Issues');
  await press(getExposed(screen.container, 'Tasks'));
  expect(list().textContent).toBe('Call Dana back');
  await press(getExposed(screen.container, 'All'));
  expect(list().children).toHaveLength(2);
  await press(getExposed(screen.container, 'Forms'));
  port.rows.mine = [taskRow(task('m2', 'Write notes'))];
  await screen.rerender(h(WithTabHost));
  expect(list().textContent).toBe('Write notes');
  expect(exposedNames(screen.container)).not.toContain('Forms');
  port.rows.mine = [...port.rows.mine, form];
  await screen.rerender(h(WithTabHost));
  expect(getExposed(screen.container, 'All').getAttribute('aria-selected')).toBe('true');
});

it.each<'ios' | 'android'>(['ios', 'android'])('gives staff Mine and Campaign under the title, and Campaign lists the campaign\'s tasks in the same list (%s)', async (os) => {
  setPlatform(os);
  setup();
  screen = await render(h(WorkScreen));
  // Right under the title row (My work and its Display button).
  expect(exposedNames(screen.container).slice(0, 5)).toEqual(['My work', 'Display', 'Whose work', 'Mine', 'Campaign']);
  expect(text()).toContain('Call Dana back');
  expect(list().getAttribute('data-chapter')).toBe('false');
  await press(getExposed(screen.container, 'Campaign'));
  expect(getExposed(screen.container, 'Campaign').getAttribute('aria-selected')).toBe('true');
  expect(text()).toContain('Book room 2');
  expect(text()).not.toContain('Call Dana back');
  expect(list().getAttribute('data-chapter')).toBe('true');
  expect(port.reads.at(-1)).toBe('chapter');
});

it.each<'ios' | 'android'>(['ios', 'android'])('withdraws the work strip over planner controls and restores the selected kind (%s)', async (os) => {
  setPlatform(os);
  Platform.Version = 26;
  setup({ ...staff, chosenStaffRole: 'steward', sampleHat: 'steward' });
  port.planning = true;
  port.rows.mine!.push({ kind: 'reminder', title: 'Call back', key: 'reminder', done: false });
  screen = await render(h(WithTabHost));
  const host = screen.container.querySelector('footer')!;
  await press(getExposed(host, 'Reminders'));
  await press(getExposed(screen.container, 'Plan an action'));
  expect(host.textContent).toBe('');
  await press(getExposed(screen.container, 'Come back later'));
  expect(text()).toContain('What change do workers want?');
  await press(getExposed(screen.container, 'Close planner'));
  expect(getExposed(host, 'Reminders').getAttribute('aria-selected')).toBe('true');
});

it('holds My work through a cover without reads and drops the plan on a campaign change', async () => {
  const actor = { ...staff, chosenStaffRole: 'steward' };
  setup(actor);
  port.planning = true;
  port.rpc.mockResolvedValue({ data: { plans: [] } });
  screen = await render(h(WorkScreen));
  await press(getExposed(screen.container, 'Plan an action'));
  await press(getExposed(screen.container, 'Come back later'));
  port.rpc.mockClear();
  port.app = { ...actor, privacyCovered: true };
  await screen.rerender(h(WorkScreen));
  expect(text()).not.toContain('What change do workers want?');
  expect(port.rpc).not.toHaveBeenCalled();
  port.app = actor;
  await screen.rerender(h(WorkScreen));
  expect(text()).toContain('What change do workers want?');
  // One plan list and one read of plans from other chapters (#14473), both after the cover lifts.
  expect(port.rpc.mock.calls.map((call: unknown[]) => call[0])).toEqual(['steward_action_plans', 'steward_former_chapter_plans']);
  port.app = { ...actor, dashboard: { cases: [], member: { chapterID: 'chapter-b' } } };
  await screen.rerender(h(WorkScreen));
  expect(text()).not.toContain('What change do workers want?');
  await press(getExposed(screen.container, 'Plan an action'));
  expect(text()).toContain('What’s happening at work?');
});

it('intersects a private action plan with Mine and Campaign, then resets', async () => {
  setup({ ...staff, chosenStaffRole: 'steward' });
  port.planning = true;
  port.rpc.mockResolvedValue({ data: { plans: [{ id: 'plan', title: 'Scheduling', tasks: [task('c2', 'Post the swap list')] }] } });
  screen = await render(h(WorkScreen));
  const tap = (name: string) => press(getExposed(screen!.container, name));
  await tap('Action plan');
  await tap('Scheduling');
  expect(text()).not.toContain('Call Dana back');
  expect(text()).not.toContain('Post the swap list');
  await tap('Campaign');
  expect(text()).toContain('Post the swap list');
  expect(text()).not.toContain('Book room 2');
  await tap('Action plan: Scheduling');
  await tap('All plans and tasks');
  expect(text()).toContain('Book room 2');
});

it('shows no switch to a worker, and always reads their own work', async () => {
  port.tools = { canSeeChapter: false, canKeepFilters: false, canArchive: false, canCreate: false };
  setup({ ...staff, authorizedRoles: ['member'], chapterRoles: ['member'] });
  // Even a Chapter choice left in the store does not reach a member.
  setMyWorkFilters('staff-a', { scope: 'chapter' });
  screen = await render(h(WorkScreen));
  expect(exposedNames(screen.container)).not.toContain('Mine');
  expect(exposedNames(screen.container)).not.toContain('Campaign');
  expect(port.reads.every((scope) => scope === 'mine')).toBe(true);
  expect(text()).toContain('Call Dana back');
});

it('opens Campaign from a link to the retired Campaign tasks screen', async () => {
  setup();
  port.params = { scope: 'chapter' };
  screen = await render(h(WorkScreen));
  expect(getExposed(screen.container, 'Campaign').getAttribute('aria-selected')).toBe('true');
  expect(text()).toContain('Book room 2');
  // Ledger 1700: the link's scope is spent, so the next link applies again.
  expect(port.setParams).toHaveBeenCalledWith({ scope: undefined });
});

it('names a text filter in force on the page, narrows the campaign\'s tasks, and Reset filter clears it', async () => {
  setup();
  setMyWorkFilters('staff-a', { scope: 'chapter', query: 'room' });
  screen = await render(h(WorkScreen));
  expect(text()).toContain('Showing campaign tasks that match “room”.');
  expect(text()).toContain('Book room 2');
  expect(text()).not.toContain('Post the swap list');
  expect(list().getAttribute('data-filtered')).toBe('true');
  await press(getExposed(screen.container, 'Reset filter'));
  expect(text()).not.toContain('Showing campaign tasks');
  expect(text()).toContain('Post the swap list');
  // The filter belongs to the Chapter view: Mine never names or applies it.
  setMyWorkFilters('staff-a', { scope: 'mine', query: 'room' });
  await screen.rerender(h(WorkScreen));
  expect(text()).not.toContain('Showing campaign tasks');
  expect(text()).toContain('Call Dana back');
});

it('puts Saved filters and Archived tasks in the Display sheet under Campaign only, each opening its own page', async () => {
  setup();
  screen = await render(h(WorkScreen));
  await press(getExposed(screen.container, 'Display'));
  expect(exposedNames(screen.container)).not.toContain('Saved filters');
  expect(exposedNames(screen.container)).not.toContain('Archived tasks');
  expect(exposedNames(screen.container)).not.toContain('New task');
  await screen.unmount();
  setMyWorkFilters('staff-a', { scope: 'chapter' });
  screen = await render(h(WorkScreen));
  await press(getExposed(screen.container, 'Display'));
  expect(text()).toContain('Tasks');
  await press(getExposed(screen.container, 'Saved filters'));
  expect(port.push).toHaveBeenLastCalledWith('/feature/tasks?view=filters');
  // Pressing a row closed the sheet; open it again for the other row.
  expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  await press(getExposed(screen.container, 'Display'));
  await press(getExposed(screen.container, 'Archived tasks'));
  expect(port.push).toHaveBeenLastCalledWith('/feature/tasks?view=archived');
  expect(exposedNames(screen.container)).not.toContain('New task');
});

it('offers only the rows the person had on the old screen', async () => {
  setup();
  port.tools = { canSeeChapter: true, canKeepFilters: false, canArchive: false, canCreate: false };
  setMyWorkFilters('staff-a', { scope: 'chapter' });
  screen = await render(h(WorkScreen));
  await press(getExposed(screen.container, 'Display'));
  expect(exposedNames(screen.container)).not.toContain('Saved filters');
  expect(exposedNames(screen.container)).not.toContain('Archived tasks');
  expect(exposedNames(screen.container)).not.toContain('New task');
});

it('reads the campaign\'s tasks again after a restore elsewhere', async () => {
  setup();
  setMyWorkFilters('staff-a', { scope: 'chapter' });
  screen = await render(h(WorkScreen));
  expect(port.retry).not.toHaveBeenCalled();
  setMyWorkFilters('staff-a', { revision: 1 });
  await screen.rerender(h(WorkScreen));
  expect(port.retry).toHaveBeenCalledTimes(1);
});

it('reads in Spanish', async () => {
  setup({ ...staff, memberLanguage: 'es' });
  setMyWorkFilters('staff-a', { scope: 'chapter', query: 'room' });
  screen = await render(h(WorkScreen));
  expect(exposedNames(screen.container)).toEqual(expect.arrayContaining(['Lo mío', 'Campaña', 'Borrar filtro']));
  expect(text()).toContain('Se muestran las tareas de la campaña que coinciden con «room».');
  await press(getExposed(screen.container, 'Visualización'));
  expect(exposedNames(screen.container)).toEqual(expect.arrayContaining(['Filtros guardados', 'Tareas archivadas']));
});

it('filters both reminder sources together under Mine and neither under Campaign', async () => {
  setup();
  port.rows.mine!.push({ kind: 'reminder', key: 'personal:a', personal: true, title: 'Private', done: false },
    { kind: 'reminder', key: 'reminder:b', title: 'Connected', done: false });
  screen = await render(h(WithTabHost));
  await press(getExposed(screen.container, 'Reminders'));
  expect(list().textContent).toBe('PrivateConnected');
  await press(getExposed(screen.container, 'Campaign'));
  expect(list().textContent).toBe('Book room 2Post the swap list');
  expect(exposedNames(screen.container)).not.toContain('Reminders');
});

// #16229: the message check no longer makes this page read again, so a task or
// a form finished on another page is read when the person comes back.
it('reads the lists again when the person comes back to My work, not when it first opens', async () => {
  setup();
  port.focused = false; // the tab is drawn before it is first opened
  screen = await render(h(WorkScreen));
  port.focused = true;
  await screen.rerender(h(WorkScreen));
  expect(port.returns).toBe(0);
  port.focused = false;
  await screen.rerender(h(WorkScreen));
  expect(port.returns).toBe(0);
  port.focused = true;
  await screen.rerender(h(WorkScreen));
  expect(port.returns).toBe(1);
});

// Record 17130: My work names a new task whose answer never came, also while
// nobody opens the form again. What it says: taskQuickAdd.screen.test.tsx.
it('asks the New task form to name a task that was never confirmed', async () => {
  setup();
  screen = await render(h(WorkScreen));
  expect(screen.container.querySelector('[data-names-unanswered]')).not.toBeNull();
});
