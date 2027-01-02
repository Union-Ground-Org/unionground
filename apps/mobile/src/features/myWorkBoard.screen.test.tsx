// @vitest-environment jsdom
// #13660: the board in the phone's My work : tasks
// and cases by stage, one column at a time with the stages
// named across the top; a task card moves by hold and drag or by Move to in
// the shared sheet, with Saved and Undo, only for someone the server lets
// change a task's status; a case never moves here.
import { act, createElement as h, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MyWorkStage } from '../lib/myWorkBoard';
import { nativeUiText } from '../lib/nativeUiCopy';
import type { MyWorkKindsRead } from '../services/myWorkKinds';
import type { MyWorkTask } from '../services/myWorkTasks';
import { gestureOf, panEvent } from '../testing/gestureHandlerStandIn';
import { exposedNames, getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import palette from '../theme/palette.json';
import { MyWorkBoard } from './MyWorkBoard';
import WorkScreen from './WorkScreen';

const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  push: vi.fn(),
  load: vi.fn<(userID: string, chapterID: string | null) => Promise<MyWorkTask[]>>(),
  kinds: vi.fn<(userID: string, language: string) => Promise<MyWorkKindsRead>>(),
  setStatus: vi.fn<(writer: unknown, task: { id: string; updatedAt: string }, status: string) => Promise<MyWorkTask>>(),
  stageAt: vi.fn<(rects: unknown, x: number, y: number) => MyWorkStage | null>(),
  writer: { client: vi.fn(), isCurrent: vi.fn() },
  announce: vi.fn(),
  route: {} as { add?: string; view?: string },
  setRoute: undefined as ((params: { add?: string; view?: string }) => void) | undefined,
  readDisplay: vi.fn<() => Promise<string | null>>(),
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', async () => (await import('../testing/uiStandIn')));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ open, title, children }: { open: boolean; title: string; children?: ReactNode }) => (open ? h('div', { role: 'dialog', 'aria-label': title }, children) : null),
}));
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: port.push, setParams: (params: typeof port.route) => { port.setRoute?.(params); } }),
  useIsFocused: () => true,
  useLocalSearchParams: () => {
    const [params, setParams] = useState(port.route);
    port.setRoute = (next) => setParams((current) => ({ ...current, ...next }));
    return params;
  },
}));
vi.mock('expo-secure-store', () => ({ getItemAsync: port.readDisplay }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../components/DateField', () => ({ DateField: () => null }));
vi.mock('../components/StaffQuickCapture', () => ({ StaffQuickCapture: () => null }));
vi.mock('../components/StaffRolePicker', () => ({ StaffRolePicker: () => null }));
vi.mock('../data/useChannels', () => ({ useChannelStore: () => ({ subscribe: () => () => {}, getVersion: () => 0 }) }));
vi.mock('../lib/chrome', () => ({ useNativeTabContentInset: () => 0 }));
vi.mock('../services/memberSwitches', () => ({ useMemberSwitchRead: () => null, useMemberChapterLabel: () => undefined }));
vi.mock('../services/taskQuickAdd', () => ({ loadTaskPlaces: async () => ['General'] }));
vi.mock('../services/ownNewTask', () => ({ newestOwnTaskTime: async () => null }));
vi.mock('../services/taskEditing', async (original) => ({
  ...(await original() as typeof import('../services/taskEditing')),
  loadTaskAssignees: async () => [],
}));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeOrgStartGuide: () => null }));
vi.mock('./guideLayers/StaffGuides', () => ({ NativeStaffGuides: () => null }));
vi.mock('./mi1/neuroMapSwitch', () => ({ NEURO_MAP_SWITCH_KEY: 'neuro' }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => port.announce }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York' }) }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => null }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({}), captureSessionWriter: () => port.writer }));
vi.mock('../services/myWorkKinds', () => ({ loadMyWorkKinds: port.kinds }));
vi.mock('../services/myWorkTasks', async (original) => ({
  ...(await original() as typeof import('../services/myWorkTasks')),
  loadMyWorkTasks: port.load,
  setMyWorkTaskStatus: port.setStatus,
}));
// Where each stage's name sits is measured on the device; here the test says
// which name the finger is over.
vi.mock('../lib/myWorkBoard', async (original) => ({
  ...(await original() as typeof import('../lib/myWorkBoard')),
  myWorkStageAt: port.stageAt,
}));

const NO_OTHER_KINDS: MyWorkKindsRead = { forms: [], templates: [], reminders: [], personalReminders: [], ballots: [], appointments: [] };
const WITH_A_FORM: MyWorkKindsRead = {
  ...NO_OTHER_KINDS,
  forms: [{ id: 'form-1', templateKey: 'grievance', templateVersion: 1, status: 'draft', answers: {}, step: 0, reviewNote: '', updatedAt: '2026-12-01T14:00:00Z', signed: false, signatureCurrent: false, sealedMarker: false, sealedPlaintext: false, storedAnswers: {} }],
};

const task = (extra: Partial<MyWorkTask> = {}): MyWorkTask => ({
  id: 'task-1', title: 'Call Luis about overtime', status: 'to_do', priority: 'high', workstream: 'Night shift',
  dueDate: '2026-12-11', doneAt: null, updatedAt: '2026-12-01T14:00:00Z', ...extra,
});
const memberCase = {
  id: 'case-1', reference: 'GR-2026-41960', title: 'Overtime denied, night shift', status: 'active',
  caseType: 'Pay', step: 'Step 2', updatedAt: '2026-12-01T14:00:00Z', deadline: '2026-12-11', ulpDeadline: null,
};
const cases = [memberCase] as never;

function app(roles: string[], language: 'en' | 'es' = 'en') {
  return {
    mode: 'authenticated', memberLanguage: language,
    session: { user: { id: 'member-a' } },
    dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: [memberCase] },
    authorizedRoles: roles, regionalFormats: null,
  };
}

let screen: Rendered | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T15:00:00Z')); // 10 AM Wednesday in New York
  port.app = app(['steward']);
  port.route = {};
  port.readDisplay.mockResolvedValue(null);
  port.kinds.mockResolvedValue(WITH_A_FORM);
  port.stageAt.mockReturnValue(null);
  port.load.mockResolvedValue([
    task(),
    task({ id: 'task-2', title: 'Post the swap list', priority: 'medium', status: 'needs_review', dueDate: null, workstream: 'Committee members' }),
    task({ id: 'task-3', title: 'Book room 2', status: 'done', doneAt: '2026-12-08T10:00:00Z', dueDate: null, priority: 'low' }),
  ]);
  port.setStatus.mockImplementation(async (_writer, saved, status) => task({ id: saved.id, status: status as MyWorkTask['status'], updatedAt: '2026-12-09T15:01:00Z' }));
});
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  port.setRoute = undefined;
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function settle() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

async function board(props: Record<string, unknown> = {}) {
  screen = await render(h(MyWorkBoard, { cases, ...props }));
  await settle();
  return screen;
}

it.each(['linked Board', 'saved Board'])('opens + / Task on the first populated column on a first visit to %s', async (entry) => {
  port.app = {
    ...app(['coordinator']), chapterRoles: ['coordinator'], organizationRoles: [], staffRoleChoices: [],
    organizationID: 'org-a', chapterMemberships: [{ organizationID: 'org-a', chapterID: 'chapter-a', selected: true }],
  };
  port.route = entry === 'linked Board' ? { add: 'task', view: 'board' } : { add: 'task' };
  let finishTasks!: (tasks: MyWorkTask[]) => void;
  port.load.mockReturnValue(new Promise<MyWorkTask[]>((resolve) => { finishTasks = resolve; }));
  // Non-board reads are still in flight when the new task opens.
  port.kinds.mockReturnValue(new Promise<MyWorkKindsRead>(() => undefined));
  let finishDisplay!: (settings: string | null) => void;
  if (entry === 'saved Board') port.readDisplay.mockReturnValue(new Promise((resolve) => { finishDisplay = resolve; }));

  screen = await render(h(WorkScreen));
  expect(screen.container.querySelector('[role="dialog"][aria-label="New task"]')).toBeNull();
  await act(async () => { finishTasks([task({ status: 'in_progress' })]); });
  if (entry === 'saved Board') {
    expect(screen.container.querySelector('[role="dialog"][aria-label="New task"]')).toBeNull();
    await act(async () => { finishDisplay(JSON.stringify({ view: 'board' })); });
  }

  expect(getExposed(screen.container, 'In progress, 2').getAttribute('aria-selected')).toBe('true');
  const sheet = screen.container.querySelector('[role="dialog"][aria-label="New task"]');
  expect(sheet).not.toBeNull();
  expect(exposedNames(sheet!)).toContain('Status: In progress');
});

it('names every stage across the top with its count, empty ones too, and opens on the first with work', async () => {
  const { container } = await board();
  const names = exposedNames(container);
  expect(names).toEqual(expect.arrayContaining(['Backlog, 0', 'To do, 1', 'In progress, 1', 'Review, 1', 'Done, 1']));
  expect(getExposed(container, 'To do, 1').getAttribute('aria-selected')).toBe('true');
  expect(container.querySelector('[data-testid="my-work-column-to_do"]')?.textContent).toContain('Call Luis about overtime');
  // The quiet row as a card: kind and place, due day, priority.
  expect(names).toContain('Task, Call Luis about overtime, Night shift, Due Fri, High priority');
  // The form has no stage: it stays in the list, and the board says so.
  expect(container.textContent).toContain('One item in your list has no stage, so it is not on the board.');
  expect(container.textContent).not.toContain('Workplace issue report');
});

it('changes the column by a tap on a stage name or a sideways swipe', async () => {
  const { container } = await board();
  await press(getExposed(container, 'In progress, 1'));
  expect(container.querySelector('[data-testid="my-work-column-in_progress"]')?.textContent).toContain('Overtime denied, night shift');
  // A case card names its case and opens it; it never moves here.
  expect(exposedNames(container)).toContain('Issue GR-2026-41960, Overtime denied, night shift, Step 2, Due Fri');
  expect(exposedNames(container).some((name) => name.startsWith('Move Overtime denied'))).toBe(false);
  await press(getExposed(container, 'Issue GR-2026-41960, Overtime denied, night shift, Step 2, Due Fri'));
  expect(port.push).toHaveBeenLastCalledWith('/issue/case-1');

  await act(async () => { gestureOf('my-work-column-in_progress').handlers.onEnd?.(panEvent({ translationX: -80 })); });
  expect(getExposed(container, 'Review, 1').getAttribute('aria-selected')).toBe('true');
  await act(async () => { gestureOf('my-work-column-needs_review').handlers.onEnd?.(panEvent({ translationX: 20 })); });
  expect(getExposed(container, 'Review, 1').getAttribute('aria-selected')).toBe('true');
  await act(async () => { gestureOf('my-work-column-needs_review').handlers.onEnd?.(panEvent({ translationX: 80 })); });
  expect(getExposed(container, 'In progress, 1').getAttribute('aria-selected')).toBe('true');
});

it.each(['steward', 'member'])('opens a task card on its field-row screen for %s', async (role) => {
  port.app = app([role]);
  const { container } = await board();
  await press(getExposed(container, 'Task, Call Luis about overtime, Night shift, Due Fri, High priority'));
  expect(port.push).toHaveBeenLastCalledWith('/task/task-1');
  expect(port.setStatus).not.toHaveBeenCalled();
});

it('moves a task with Move to in the sheet, shows Saved with Undo, and Undo puts it back', async () => {
  const { container } = await board();
  await press(getExposed(container, 'Move Call Luis about overtime to another stage'));
  const sheet = container.querySelector('[role="dialog"][aria-label="Move to"]');
  expect(sheet).toBeTruthy();
  // Every stage is offered; the task's own is checked.
  expect(getExposed(container, 'To do').getAttribute('aria-checked')).toBe('true');
  await press(getExposed(container, 'In progress'));
  await settle();
  expect(port.setStatus).toHaveBeenCalledWith(port.writer, expect.objectContaining({ id: 'task-1', updatedAt: '2026-12-01T14:00:00Z' }), 'in_progress');
  expect(container.textContent).toContain('Call Luis about overtime moved to In progress. Saved.');
  // The title is drawn, never said by itself.
  expect(port.announce).toHaveBeenLastCalledWith('This task moved to In progress. Saved.');
  expect(exposedNames(container)).toEqual(expect.arrayContaining(['To do, 0', 'In progress, 2']));

  await press(getExposed(container, 'Undo'));
  await settle();
  expect(port.setStatus).toHaveBeenLastCalledWith(port.writer, expect.objectContaining({ id: 'task-1', updatedAt: '2026-12-09T15:01:00Z' }), 'to_do');
  expect(exposedNames(container)).toEqual(expect.arrayContaining(['To do, 1', 'In progress, 1']));
  expect(port.announce).toHaveBeenLastCalledWith('This task is back in To do.');
  expect(port.announce.mock.calls.filter((call: unknown[]) => String(call[0]).includes('Luis'))).toEqual([]);
});

it('lifts a held card and drops it on the stage name the finger is over', async () => {
  const { container } = await board();
  const hold = gestureOf('my-work-grip-task-1');
  expect(hold.config.activateAfterLongPress).toBe(350);
  await act(async () => { hold.handlers.onStart?.(panEvent({ absoluteX: 100, absoluteY: 400 })); });
  expect(container.textContent).toContain('Drop it on a stage name to move it there.');
  port.stageAt.mockReturnValue('needs_review');
  await act(async () => { hold.handlers.onUpdate?.(panEvent({ absoluteX: 260, absoluteY: 120 })); });
  await act(async () => { hold.handlers.onEnd?.(panEvent({ absoluteX: 260, absoluteY: 120 })); hold.handlers.onFinalize?.(panEvent()); });
  await settle();
  expect(port.setStatus).toHaveBeenCalledWith(port.writer, expect.objectContaining({ id: 'task-1' }), 'needs_review');
  expect(container.textContent).not.toContain('Drop it on a stage name');
});

it('drops nothing when a held card is let go away from every stage name', async () => {
  const { container } = await board();
  const hold = gestureOf('my-work-grip-task-1');
  await act(async () => {
    hold.handlers.onStart?.(panEvent({ absoluteX: 100, absoluteY: 400 }));
    hold.handlers.onUpdate?.(panEvent({ absoluteX: 100, absoluteY: 500 }));
    hold.handlers.onEnd?.(panEvent());
    hold.handlers.onFinalize?.(panEvent());
  });
  await settle();
  expect(port.setStatus).not.toHaveBeenCalled();
  expect(exposedNames(container)).toContain('To do, 1');
});

it('puts a card back and says why when a move fails', async () => {
  port.setStatus.mockRejectedValue({ code: '22023' });
  const { container } = await board();
  await press(getExposed(container, 'Move Call Luis about overtime to another stage'));
  await press(getExposed(container, 'Done'));
  await settle();
  expect(exposedNames(container)).toEqual(expect.arrayContaining(['To do, 1', 'Done, 1']));
  expect(container.textContent).toContain('This task is no longer available.');
  expect(exposedNames(container)).not.toContain('Undo');
});

const UNCONFIRMED = {
  en: 'The change could not be confirmed. Check the task here before you try again.',
  es: 'No se pudo confirmar el cambio. Revisa la tarea aquí antes de volver a intentarlo.',
};
// #17272: the real save (myWorkTasks.ts, taskEditing.ts) over one answer of the database client.
async function saveAnswers(answer: () => Promise<{ data: unknown; error: unknown }>, client = true) {
  const real: typeof import('../services/myWorkTasks') = await vi.importActual('../services/myWorkTasks');
  const writer = stubSessionWriter(() => (client ? { rpc: answer } : null));
  port.setStatus.mockImplementation((_writer, saved, status) => real.setMyWorkTaskStatus(writer, saved, status as MyWorkTask['status']));
}
// What the client gives when the connection drops: a message and an empty code.
const LOST = async () => ({ data: null, error: { message: 'TypeError: Network request failed', details: '', hint: '', code: '' } });

it.each<['en' | 'es', boolean]>([['en', true], ['en', false], ['es', true], ['es', false]])(
  'says a move whose answer was lost is not confirmed and shows the stage the board then reads, in %s, stored: %s', async (language, stored) => {
    port.app = app(['steward'], language);
    await saveAnswers(LOST);
    const t = nativeUiText(language);
    const { container } = await board();
    const reads = port.load.mock.calls.length;
    port.load.mockResolvedValue([stored ? task({ status: 'done', doneAt: '2026-12-09T15:01:00Z', updatedAt: '2026-12-09T15:01:00Z' }) : task()]);
    await press(getExposed(container, t('Move {title} to another stage', { title: 'Call Luis about overtime' })));
    await press(getExposed(container, t('Done')));
    await settle();
    expect(container.textContent).toContain(UNCONFIRMED[language]);
    expect(container.textContent).not.toContain(t('The task was not changed. Check your connection and try again.'));
    expect(port.load.mock.calls.length).toBe(reads + 1);
    expect(port.setStatus).toHaveBeenCalledTimes(1);
    expect(exposedNames(container)).toContain(`${t(stored ? 'Done' : 'To do')}, 1`);
    expect(exposedNames(container)).not.toContain(t('Undo'));
  },
);

it('offers neither way to move to someone the server would refuse', async () => {
  port.app = app([]);
  const { container } = await board();
  expect(exposedNames(container)).toContain('Task, Call Luis about overtime, Night shift, Due Fri, High priority');
  expect(exposedNames(container).some((name) => name.startsWith('Move '))).toBe(false);
  expect(container.querySelector('[data-testid="my-work-grip-task-1"]')).toBeNull();
});

it('keeps Done as a stage when Show Done is off, but shows no finished work', async () => {
  const { container } = await board({ showDone: false });
  await press(getExposed(container, 'Done, hidden'));
  expect(container.textContent).toContain('Finished work is hidden. Turn on Show Done in Display to see it.');
  expect(container.textContent).not.toContain('Book room 2');
});

it('shows only the card details the person keeps', async () => {
  const { container } = await board({ shows: ['priority'] });
  expect(exposedNames(container)).toContain('Task, Call Luis about overtime, High priority');
  expect(container.textContent).not.toContain('Task · Night shift');
});

it('never shows a failed read as an empty board, and reads again', async () => {
  port.load.mockRejectedValue(new Error('offline'));
  const { container } = await board();
  expect(container.textContent).toContain('Some of your work could not be loaded: Tasks. Everything else is shown below.');
  port.load.mockResolvedValue([task()]);
  await press(getExposed(container, 'Try again'));
  await settle();
  expect(container.textContent).not.toContain('could not be loaded');
  expect(exposedNames(container)).toContain('To do, 1');
});

it('says Loading until the reads land', async () => {
  port.kinds.mockReturnValue(new Promise<MyWorkKindsRead>(() => undefined));
  const { container } = await board();
  expect(container.textContent).toContain('Loading your work…');
});

it('reads in Spanish', async () => {
  port.app = app(['steward'], 'es');
  const { container } = await board();
  const names = exposedNames(container);
  expect(names).toEqual(expect.arrayContaining(['Pendiente, 0', 'Por hacer, 1', 'En curso, 1', 'Revisar, 1', 'Listo, 1']));
  expect(names).toContain('Mover «Call Luis about overtime» a otra etapa');
  expect(container.textContent).toContain('Un elemento de tu lista no tiene etapa, así que no está en el tablero.');
  await press(getExposed(container, 'Mover «Call Luis about overtime» a otra etapa'));
  expect(container.querySelector('[role="dialog"][aria-label="Mover a"]')).toBeTruthy();
});
