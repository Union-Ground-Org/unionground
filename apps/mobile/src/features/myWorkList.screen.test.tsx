// @vitest-environment jsdom
// #13579 area 1: My work is one list of the person's tasks and cases, grouped
// by when each is due, in quiet rows.
// The check circle completes a task with Undo; a refusal puts
// the row back and says why; a failed read never shows as an empty list.
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keepDayHalves } from '../lib/lineBreaks';
import type { MyWorkKindsRead } from '../services/myWorkKinds';
import type { MyWorkTask } from '../services/myWorkTasks';
import { exposedNames, getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { createReminder, refreshPersonalReminders } from '../services/personalReminders';
import { nativeUiText } from '../lib/nativeUiCopy';
import { announceTaskCreated } from '../lib/taskCreated';
import { useMyWork } from './useMyWork';
import { MyWorkList } from './MyWorkList';

const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  push: vi.fn(),
  load: vi.fn<(userID: string, chapterID: string | null) => Promise<MyWorkTask[]>>(),
  kinds: vi.fn<(userID: string, language: string) => Promise<MyWorkKindsRead>>(),
  setStatus: vi.fn<(writer: unknown, task: { id: string; updatedAt: string }, status: string) => Promise<MyWorkTask>>(),
  rpc: vi.fn<(name: string) => Promise<{ data: unknown }>>(),
  writer: { userId: 'member-a' as string | null, client: vi.fn(), isCurrent: vi.fn() },
  clock: { viewerZone: 'America/New_York', zones: { released: true, personTimeZone: 'Asia/Kathmandu' } as Record<string, unknown> | undefined },
  announce: vi.fn(),
}));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ title, children }: { title: string; children: ReactNode }) => h('section', { role: 'dialog' }, title, children),
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', async () => (await import('../testing/uiStandIn')));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: port.push }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => port.announce }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => port.clock }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => null }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({}) }));
vi.mock('../lib/useBusinessWriter', () => ({ useBusinessWriter: () => port.writer }));
vi.mock('../services/myWorkTasks', async (original) => ({
  ...(await original() as typeof import('../services/myWorkTasks')),
  loadMyWorkTasks: port.load,
  loadChapterWorkTasks: async () => [],
  setMyWorkTaskStatus: port.setStatus,
}));
vi.mock('../services/myWorkKinds', () => ({ loadMyWorkKinds: port.kinds }));

const NO_OTHER_KINDS: MyWorkKindsRead = { forms: [], templates: [], reminders: [], personalReminders: [], ballots: [], appointments: [] };
// #13579 area 2: one of each kind that needs the person, and one of each that does not.
const OTHER_KINDS: MyWorkKindsRead = {
  forms: [
    { id: 'form-1', templateKey: 'grievance', templateVersion: 1, status: 'returned', answers: {}, step: 0, reviewNote: '', updatedAt: '2026-12-01T14:00:00Z', signed: false, signatureCurrent: false, sealedMarker: false, sealedPlaintext: false, storedAnswers: {} },
    { id: 'form-2', templateKey: 'grievance', templateVersion: 1, status: 'submitted', answers: {}, step: 0, reviewNote: '', updatedAt: '2026-12-01T14:00:00Z', signed: false, signatureCurrent: false, sealedMarker: false, sealedPlaintext: false, storedAnswers: {} },
  ],
  templates: [{ key: 'grievance', version: 1, label: 'Workplace issue report', blurb: '', steps: [], active: true, startable: true, ownedByOrganization: false }],
  personalReminders: [],
  reminders: [{
    id: 'reminder-1', kind: 'private_message', sourceId: null, remindAt: '2026-12-09T20:00:00Z', note: 'Bring the schedule', status: 'scheduled', snoozeCount: 0,
    completedAt: null, createdAt: '2026-12-01T14:00:00Z', updatedAt: '2026-12-01T14:00:00Z', available: true, sourceState: 'available', href: null, title: 'Reply to Ana',
  }],
  ballots: [
    { id: 'ballot-1', title: 'Contract survey', titleEs: 'Encuesta del contrato', closesAt: '2026-12-11T22:00:00Z', closed: false, receiptCode: null, options: [] },
    { id: 'ballot-2', title: 'Officer election', closesAt: '2026-12-11T22:00:00Z', closed: false, receiptCode: 'R-1', options: [] },
  ],
  appointments: [
    { id: 'appointment-1', startsAt: '2026-12-10T19:30:00Z', endsAt: '2026-12-10T20:00:00Z', status: 'confirmed', appointmentType: 'office_hours' },
    { id: 'appointment-2', startsAt: '2026-12-10T19:30:00Z', endsAt: '2026-12-10T20:00:00Z', status: 'cancelled', appointmentType: 'onboarding' },
  ],
};
// The clock as the row says it, in the person's zone (ICU spaces the AM/PM its own way).
// Record 15003: the time as Appointments writes it ("5:00 p. m. ET" in Spanish).
const CLOCKS: Record<string, Record<string, string>> = {
  '2026-12-11T22:00:00Z': { 'en-US': '5:00 PM ET', 'es-US': '5:00 p. m. ET' },
  '2026-12-10T19:30:00Z': { 'en-US': '2:30 PM ET', 'es-US': '2:30 p. m. ET' },
};
const clock = (value: string, locale = 'en-US') => CLOCKS[value]?.[locale] ?? `missing clock ${value} ${locale}`;

const task = (extra: Partial<MyWorkTask> = {}): MyWorkTask => ({
  id: 'task-1', title: 'Call Luis about overtime', status: 'to_do', priority: 'high', workstream: 'Night shift',
  dueDate: '2026-12-09', doneAt: null, updatedAt: '2026-12-01T14:00:00Z', ...extra,
});
const memberCase = {
  id: 'case-1', reference: 'GR-2026-41960', title: 'Overtime denied, night shift', status: 'active',
  caseType: 'Pay', step: 'Step 2', updatedAt: '2026-12-01T14:00:00Z', deadline: '2026-12-11', ulpDeadline: null,
};

function app(roles: string[], language: 'en' | 'es' = 'en') {
  return {
    mode: 'authenticated', memberLanguage: language,
    session: { access_token: 'token', user: { id: 'member-a' } },
    dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: [memberCase] },
    authorizedRoles: roles, regionalFormats: null,
  };
}

let screen: Rendered | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T15:00:00Z')); // 10 AM Wednesday in New York
  port.writer.userId = 'member-a';
  port.rpc.mockReset().mockResolvedValue({
    data: { released: true, organization: { timeZone: 'America/New_York' }, personTimeZone: 'Asia/Kathmandu', chapters: [] },
  });
  port.writer.client.mockReset().mockResolvedValue({ rpc: port.rpc });
  port.writer.isCurrent.mockReset().mockResolvedValue(true);
  port.clock = { viewerZone: 'America/New_York', zones: { released: true, personTimeZone: 'Asia/Kathmandu' } };
  port.app = app(['steward']);
  port.kinds.mockResolvedValue(NO_OTHER_KINDS);
  port.load.mockResolvedValue([
    task(),
    task({ id: 'task-2', title: 'Post the swap list', priority: 'medium', dueDate: '2026-12-07', status: 'in_progress', workstream: 'Committee members' }),
    task({ id: 'task-3', title: 'Book room 2', status: 'done', doneAt: '2026-12-08T10:00:00Z', dueDate: null, priority: 'low' }),
  ]);
});
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function settle() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

it('groups tasks and issues by when they are due, with counts, and Done folded at first', async () => {
  screen = await render(h(MyWorkList, { cases: [memberCase] as never }));
  await settle();
  const names = exposedNames(screen.container);
  expect(names).toEqual(expect.arrayContaining(['Overdue, 1', 'Today, 1', 'This week, 1', 'Done, 1']));
  expect(names.indexOf('Overdue, 1')).toBeLessThan(names.indexOf('Today, 1'));
  expect(names.indexOf('Today, 1')).toBeLessThan(names.indexOf('This week, 1'));
  // The rows: kind, title, where it belongs, a status word only when not To do,
  // the due day, and the priority.
  expect(names).toContain('Task, Post the swap list, Committee members, In progress, Overdue, was due Dec 7, Normal priority');
  expect(names).toContain('Task, Call Luis about overtime, Night shift, Due Today, High priority');
  expect(names).toContain('Issue GR-2026-41960, Overtime denied, night shift, Step 2, Due Fri');
  expect(screen.container.textContent).toContain('Task · Night shift');
  expect(screen.container.textContent).toContain('Issue · Step 2');
  // Done starts folded; pressing its heading opens it.
  expect(screen.container.textContent).not.toContain('Book room 2');
  expect(getExposed(screen.container, 'Done, 1').getAttribute('aria-expanded')).toBe('false');
  await press(getExposed(screen.container, 'Done, 1'));
  expect(screen.container.textContent).toContain('Book room 2');
  await press(getExposed(screen.container, 'Today, 1'));
  expect(screen.container.textContent).not.toContain('Call Luis about overtime');
});

// #13570: the person's Display choice. Grouping and order stay as the one list rules.
it('hides the Done group when the person turns Show Done off', async () => {
  screen = await render(h(MyWorkList, { cases: [memberCase] as never, showDone: false }));
  await settle();
  const names = exposedNames(screen.container);
  expect(names).toEqual(expect.arrayContaining(['Overdue, 1', 'Today, 1', 'This week, 1']));
  expect(names.some((name) => name.startsWith('Done,'))).toBe(false);
});

it('shows only the row details the person keeps, on screen and to a screen reader', async () => {
  screen = await render(h(MyWorkList, { cases: [memberCase] as never, shows: ['priority'] }));
  await settle();
  const names = exposedNames(screen.container);
  expect(names).toContain('Task, Call Luis about overtime, High priority');
  expect(names).toContain('Task, Post the swap list, In progress, Normal priority');
  expect(screen.container.textContent).not.toContain('Task · Night shift');
});

it('puts an issue with a missed step deadline under Overdue, as My issues dates it (10d)', async () => {
  port.load.mockResolvedValue([]);
  const missed = { ...memberCase, deadline: '2026-12-20', nextDeadline: { kind: 'step', label: 'Step 2 answer', dueOn: '2026-12-08', missed: true, timeZone: 'America/New_York' } };
  screen = await render(h(MyWorkList, { cases: [missed] as never }));
  await settle();
  expect(exposedNames(screen.container)).toEqual(expect.arrayContaining(['Overdue, 1']));
  expect(exposedNames(screen.container)).toContain('Issue GR-2026-41960, Overtime denied, night shift, Step 2, Overdue, was due Dec 8');
});

it('reads the person\'s own tasks for their campaign', async () => {
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  expect(port.load).toHaveBeenCalledWith('member-a', 'chapter-a');
});

it('opens a task on its own screen and an issue on its issue screen', async () => {
  screen = await render(h(MyWorkList, { cases: [memberCase] as never }));
  await settle();
  await press(getExposed(screen.container, 'Task, Call Luis about overtime, Night shift, Due Today, High priority'));
  expect(port.push).toHaveBeenLastCalledWith('/task/task-1');
  await press(getExposed(screen.container, 'Issue GR-2026-41960, Overtime denied, night shift, Step 2, Due Fri'));
  expect(port.push).toHaveBeenLastCalledWith('/issue/case-1');
});

it('completes a task from its circle and puts it back with Undo', async () => {
  port.setStatus.mockImplementation(async (_writer, saved, status) => task({ id: saved.id, status: status as MyWorkTask['status'], updatedAt: `2026-12-09T15:0${status === 'done' ? 1 : 2}:00Z`, doneAt: status === 'done' ? '2026-12-09T15:01:00Z' : null }));
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  await press(getExposed(screen.container, 'Mark Call Luis about overtime done'));
  await settle();
  // The write goes through the writer the screen captured (taskEditing.ts).
  expect(port.setStatus).toHaveBeenCalledWith(port.writer, expect.objectContaining({ id: 'task-1', updatedAt: '2026-12-01T14:00:00Z' }), 'done');
  expect(exposedNames(screen.container)).not.toContain('Today, 1');
  expect(exposedNames(screen.container)).toContain('Done, 2');
  // The title is drawn, never said by itself.
  expect(port.announce).toHaveBeenCalledWith('This task is done.');

  await press(getExposed(screen.container, 'Undo'));
  await settle();
  expect(port.announce).toHaveBeenLastCalledWith('This task is back on your list.');
  expect(port.announce.mock.calls.filter((call: unknown[]) => String(call[0]).includes('Luis'))).toEqual([]);
  // Undo writes the earlier status, against the updated_at the completion saved.
  expect(port.setStatus).toHaveBeenLastCalledWith(port.writer, expect.objectContaining({ id: 'task-1', updatedAt: '2026-12-09T15:01:00Z' }), 'to_do');
  expect(exposedNames(screen.container)).toContain('Today, 1');
  expect(exposedNames(screen.container)).not.toContain('Undo');
});

it('puts the row back and says why when completing fails', async () => {
  port.setStatus.mockRejectedValue({ code: '22023' });
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  await press(getExposed(screen.container, 'Mark Call Luis about overtime done'));
  await settle();
  expect(exposedNames(screen.container)).toContain('Today, 1');
  expect(screen.container.textContent).toContain('This task is no longer available.');
  expect(exposedNames(screen.container)).not.toContain('Undo');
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
const check = (container: HTMLElement) => press(container.querySelector('[data-testid="my-work-check-task-1"]')!);

it.each<['en' | 'es', boolean]>([['en', true], ['en', false], ['es', true], ['es', false]])(
  'says a completion whose answer was lost is not confirmed and shows what the list then reads, in %s, stored: %s', async (language, stored) => {
    port.app = app(['steward'], language);
    await saveAnswers(LOST);
    const t = nativeUiText(language);
    screen = await render(h(MyWorkList, { cases: [] }));
    await settle();
    const reads = port.load.mock.calls.length;
    port.load.mockResolvedValue([stored ? task({ status: 'done', doneAt: '2026-12-09T15:01:00Z', updatedAt: '2026-12-09T15:01:00Z' }) : task()]);
    await check(screen.container);
    await settle();
    expect(screen.container.textContent).toContain(UNCONFIRMED[language]);
    expect(port.announce).toHaveBeenCalledTimes(1);
    expect(port.announce).toHaveBeenCalledWith(UNCONFIRMED[language]);
    expect(screen.container.textContent).not.toContain(t('The task was not changed. Check your connection and try again.'));
    expect(port.load.mock.calls.length).toBe(reads + 1);
    expect(port.setStatus).toHaveBeenCalledTimes(1);
    const names = exposedNames(screen.container);
    expect(names.includes(`${t('Done')}, 1`)).toBe(stored);
    expect(names.includes(`${t('Today')}, 1`)).toBe(!stored);
    expect(names).not.toContain(t('Undo'));
  },
);

it('shows no row when the list cannot be read after a lost answer', async () => {
  await saveAnswers(LOST);
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  port.load.mockRejectedValue(new Error('offline'));
  await check(screen.container);
  await settle();
  expect(screen.container.textContent).toContain(UNCONFIRMED.en);
  expect(screen.container.textContent).toContain('Some of your work could not be loaded: Tasks.');
  expect(screen.container.textContent).not.toContain('Call Luis about overtime');
});

it.each<[string, { code: string } | null, string]>([
  ['a refusal', { code: '42501' }, 'Only campaign staff can change this task.'],
  ['a failure the database named', { code: '57014' }, 'The task was not changed. Check your connection and try again.'],
  ['a save that was never sent', null, 'The task was not changed. Check your connection and try again.'],
])('keeps the plain words for %s and reads nothing again', async (_name, error, words) => {
  await saveAnswers(async () => ({ data: null, error }), error !== null);
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  const reads = port.load.mock.calls.length;
  await check(screen.container);
  await settle();
  expect(screen.container.textContent).toContain(words);
  expect(screen.container.textContent).not.toContain(UNCONFIRMED.en);
  expect(port.load.mock.calls.length).toBe(reads);
  expect(exposedNames(screen.container)).toContain('Today, 1');
});

it('offers no check circle to someone the server would refuse, and shows the Task mark instead', async () => {
  port.app = app([]);
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  expect(exposedNames(screen.container).some((name) => name.startsWith('Mark '))).toBe(false);
  expect(getExposed(screen.container, 'Task, Call Luis about overtime, Night shift, Due Today, High priority')).toBeTruthy();
});

it('never shows a failed task read as an empty list', async () => {
  port.load.mockRejectedValue(new Error('offline'));
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  expect(screen.container.textContent).toContain('Some of your work could not be loaded: Tasks. Everything else is shown below.');
  expect(screen.container.textContent).not.toContain('Nothing to do');
  port.load.mockResolvedValue([task()]);
  await press(getExposed(screen.container, 'Try again'));
  await settle();
  expect(exposedNames(screen.container)).toContain('Today, 1');
});

// #13579 area 2: forms to finish, reminders, open votes and appointments join the list.
it('lists every kind that needs the person, each row naming its kind and opening its screen', async () => {
  port.load.mockResolvedValue([]);
  port.kinds.mockResolvedValue(OTHER_KINDS);
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  expect(port.kinds).toHaveBeenCalledWith('member-a', 'en', port.writer);
  const names = exposedNames(screen.container);
  expect(names).toEqual(expect.arrayContaining(['Today, 1', 'This week, 2', 'No date, 1']));
  expect(names).toContain('Form, Workplace issue report, Returned to you');
  expect(names).toContain('Reminder, Reply to Ana, Bring the schedule, Due Today');
  expect(names).toContain(`Vote, Contract survey, Closes ${clock('2026-12-11T22:00:00Z')}, Due Fri`);
  expect(names).toContain(`One-on-one, Office hours, ${clock('2026-12-10T19:30:00Z')}, Due Tomorrow`);
  expect(screen.container.textContent).toContain('Form · Returned to you');
  // A sent form, a cast vote and a cancelled appointment need nothing.
  expect(screen.container.textContent).not.toContain('Officer election');
  expect(names.filter((name) => name.startsWith('Form,') || name.startsWith('Vote,') || name.startsWith('One-on-one,'))).toHaveLength(3);

  await press(getExposed(screen.container, 'Form, Workplace issue report, Returned to you'));
  expect(port.push).toHaveBeenLastCalledWith('/feature/forms');
  await press(getExposed(screen.container, 'Reminder, Reply to Ana, Bring the schedule, Due Today'));
  expect(port.push).toHaveBeenLastCalledWith('/reminders');
  await press(getExposed(screen.container, `Vote, Contract survey, Closes ${clock('2026-12-11T22:00:00Z')}, Due Fri`));
  expect(port.push).toHaveBeenLastCalledWith('/feature/voting');
  await press(getExposed(screen.container, `One-on-one, Office hours, ${clock('2026-12-10T19:30:00Z')}, Due Tomorrow`));
  expect(port.push).toHaveBeenLastCalledWith('/feature/appointments');
});

it.each<['en' | 'es', string, string, string]>([
  ['en', 'Reminder', 'Reminder for Ana', 'Overdue, was due Dec 13'],
  ['es', 'Recordatorio', 'Recordatorio para Ana', 'Vencida, vencía: 13 dic'],
])('announces the reminder kind once and keeps distinct titles, notes and dates in %s', async (language, kind, title, due) => {
  vi.setSystemTime(new Date('2026-12-15T15:00:00Z'));
  port.app = app(['member'], language);
  port.load.mockResolvedValue([]);
  const reminder = { ...OTHER_KINDS.reminders![0]!, remindAt: '2026-12-13T20:00:00Z', note: 'Review the shift log' };
  port.kinds.mockResolvedValue({
    ...NO_OTHER_KINDS,
    reminders: [{ ...reminder, title: null }, { ...reminder, id: 'reminder-2', title }],
  });
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  expect(exposedNames(screen.container)).toEqual(expect.arrayContaining([
    `${kind}, Review the shift log, ${due}`,
    `${kind}, ${title}, Review the shift log, ${due}`,
  ]));
});

it('says which kinds could not be read, never shows them as nothing to do, and reads again', async () => {
  port.load.mockResolvedValue([]);
  port.kinds.mockResolvedValue({ ...NO_OTHER_KINDS, reminders: null, ballots: null });
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  expect(screen.container.textContent).toContain('Some of your work could not be loaded: Reminders, Votes. Everything else is shown below.');
  expect(screen.container.textContent).not.toContain('Nothing to do');
  port.kinds.mockResolvedValue(OTHER_KINDS);
  await press(getExposed(screen.container, 'Try again'));
  await settle();
  expect(screen.container.textContent).not.toContain('could not be loaded');
  expect(exposedNames(screen.container)).toContain('Reminder, Reply to Ana, Bring the schedule, Due Today');
});

it('waits for every read before saying there is nothing to do', async () => {
  port.load.mockResolvedValue([]);
  port.kinds.mockReturnValue(new Promise<MyWorkKindsRead>(() => undefined));
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  expect(screen.container.textContent).toContain('Loading your work…');
  expect(screen.container.textContent).not.toContain('Nothing to do');
});

it('says when there is nothing to do', async () => {
  port.load.mockResolvedValue([]);
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  expect(screen.container.textContent).toContain('Nothing to do');
});

it('reads in Spanish', async () => {
  port.app = app(['steward'], 'es');
  screen = await render(h(MyWorkList, { cases: [memberCase] as never }));
  await settle();
  const names = exposedNames(screen.container);
  expect(names).toEqual(expect.arrayContaining(['Vencido, 1', 'Hoy, 1', 'Esta semana, 1', 'Listo, 1']));
  expect(names).toContain('Marcar «Call Luis about overtime» como hecha');
  expect(names).toContain('Tarea, Call Luis about overtime, Night shift, Vence: Hoy, Prioridad alta');
  expect(screen.container.textContent).toContain('Tarea · Night shift');
  expect(screen.container.textContent).toContain('Asunto · Paso 2');
});

it('names the other kinds in Spanish, with a vote\'s Spanish title', async () => {
  port.app = app(['steward'], 'es');
  port.load.mockResolvedValue([]);
  port.kinds.mockResolvedValue(OTHER_KINDS);
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  expect(port.kinds).toHaveBeenCalledWith('member-a', 'es', port.writer);
  const text = screen.container.textContent;
  expect(text).toContain('Formulario · Devuelto a ti');
  expect(text).toContain('Recordatorio · Bring the schedule');
  expect(text).toContain('Encuesta del contrato');
  expect(text).toContain(`Votación · Cierra: ${keepDayHalves(clock('2026-12-11T22:00:00Z', 'es-US'))}`);
  expect(text).toContain(`Reunión individual · ${keepDayHalves(clock('2026-12-10T19:30:00Z', 'es-US'))}`);
});

it('reads again when a task is created on a screen opened over it', async () => {
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  expect(screen.container.textContent).not.toContain('Bring the sign-in sheets');
  port.load.mockResolvedValue([task({ id: 'task-9', title: 'Bring the sign-in sheets' })]);
  await act(async () => { announceTaskCreated(); });
  await settle();
  expect(screen.container.textContent).toContain('Bring the sign-in sheets');
});

it('refreshes Mine after confirmation, opens the personal detail, and reads it again after reload', async () => {
  port.load.mockResolvedValue([]);
  port.kinds.mockResolvedValue(OTHER_KINDS);
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  const item = { id: 'reminder-1', title: 'Bring my notes', remindAt: '2026-12-09T23:00:00Z' };
  port.kinds.mockResolvedValue({ ...OTHER_KINDS, personalReminders: [item] });
  await act(async () => { refreshPersonalReminders('member-b'); });
  expect(screen.container.textContent).not.toContain(item.title);
  const releasedHome = { released: true, organization: { timeZone: 'Europe/Berlin' }, personTimeZone: 'Asia/Kathmandu', chapters: [] };
  const writer = stubSessionWriter(() => ({ rpc: async (name: string) => ({ data: name === 'get_group_time_zones'
    ? releasedHome : name === 'list_personal_reminders' ? { items: [], nextCursor: null }
    : { ...item, status: 'scheduled', repeat: 'none' } }) }));
  await act(async () => {
    expect(await createReminder(writer, item.title, new Date(item.remindAt), 'Asia/Kathmandu', () => true)).toBe('saved');
  });
  await settle();
  await press(getExposed(screen.container, /^Reminder, Bring my notes,/));
  const detail = screen.container.querySelector('[role="dialog"]')?.textContent;
  expect(detail).toContain('Personal reminder');
  expect(detail).toContain('EST');
  expect(detail).toContain('GMT+5:45');
  expect(port.push).not.toHaveBeenCalled();
  await screen.unmount();
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  expect(screen.container.textContent).toContain(item.title);
  await press(getExposed(screen.container, /^Reminder, Reply to Ana,/));
  expect(port.push).toHaveBeenCalledWith('/reminders');
});

it('keeps unverified personal reminder times out of Mine and detail, clears stale zone on failed same-scope refresh, and recovers on retry', async () => {
  const item = { id: 'reminder-clock', title: 'Check shift swap', remindAt: '2026-12-09T23:00:00Z' };
  const releasedDistinct = {
    released: true,
    organization: { timeZone: 'Europe/Berlin' },
    personTimeZone: 'Asia/Kathmandu',
    chapters: [{ chapterId: 'chapter-a', timeZone: 'America/Chicago' }],
    memberClock: { chapterId: 'chapter-a', timeZone: 'America/Phoenix' },
  };
  port.load.mockResolvedValue([]);
  port.kinds.mockResolvedValue({ ...OTHER_KINDS, personalReminders: [item] });
  port.rpc.mockResolvedValueOnce({ data: { released: false } });
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  expect(screen.container.textContent).not.toContain(item.title);
  expect(screen.container.textContent).toContain('Personal reminders');
  expect(screen.container.textContent).toContain('Your home time zone could not be loaded.');

  // Released clock succeeds with distinct viewer (Phoenix/MST) and home (Kathmandu/GMT+5:45) zones.
  port.rpc.mockResolvedValueOnce({ data: releasedDistinct });
  await press(getExposed(screen.container, 'Try again'));
  await settle();
  expect(screen.container.textContent).toContain(item.title);
  expect(screen.container.textContent).not.toContain('Your home time zone could not be loaded.');
  await press(getExposed(screen.container, /^Reminder, Check shift swap,/));
  const detail = screen.container.querySelector('[role="dialog"]')?.textContent;
  expect(detail).toContain('MST');
  expect(detail).toContain('GMT+5:45');

  // Same-scope refresh where the clock fails MUST clear the earlier confirmed zone, close detail, and show clock error with Retry.
  port.rpc.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { refreshPersonalReminders('member-a'); });
  await settle();
  expect(screen.container.textContent).not.toContain(item.title);
  expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  expect(screen.container.textContent).toContain('Personal reminders');
  expect(screen.container.textContent).toContain('Your home time zone could not be loaded.');

  // Recovery via Retry restores the verified row and distinct viewer/home times.
  port.rpc.mockResolvedValueOnce({ data: releasedDistinct });
  await press(getExposed(screen.container, 'Try again'));
  await settle();
  expect(screen.container.textContent).toContain(item.title);
  expect(screen.container.textContent).not.toContain('Your home time zone could not be loaded.');
  await press(getExposed(screen.container, /^Reminder, Check shift swap,/));
  expect(screen.container.querySelector('[role="dialog"]')?.textContent).toContain('MST');

  // Losing bound sign-in proof drops personal rows and closes detail immediately.
  port.writer.userId = null;
  await screen.rerender(h(MyWorkList, { cases: [] }));
  expect(screen.container.textContent).not.toContain(item.title);
  expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
});

it('names a personal failure separately and drops personal rows and details on privacy loss', async () => {
  const item = { id: 'x', title: 'Private notes', remindAt: '2026-12-09T20:00:00Z' };
  port.kinds.mockResolvedValue({ ...OTHER_KINDS, personalReminders: null });
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  expect(screen.container.textContent).toContain('Personal reminders');
  expect(screen.container.textContent).toContain('Reply to Ana');
  port.kinds.mockResolvedValue({ ...OTHER_KINDS, reminders: null, personalReminders: [item] });
  await press(getExposed(screen.container, 'Try again'));
  await press(getExposed(screen.container, /^Reminder, Private notes,/));
  port.app = { ...port.app, privacyCovered: true };
  await screen.rerender(h(MyWorkList, { cases: [] }));
  expect(screen.container.textContent).not.toContain(item.title);
  expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
});

it('shows issues and tasks beside a detail without loading forms, votes, one-on-ones or reminders', async () => {
  function Probe() {
    const work = useMyWork([memberCase], true, 'mine', 'tasks-and-cases');
    return h('main', null, work.rows.map((row) => row.title).join(','));
  }
  screen = await render(h(Probe));
  await settle();
  expect(screen.container.textContent).toContain(memberCase.title);
  expect(screen.container.textContent).toContain('Call Luis about overtime');
  expect(port.kinds).not.toHaveBeenCalled();
});

it('never requests personal items in Campaign or lets a late Mine read cross a switch', async () => {
  function Probe({ chapter }: { chapter: boolean }) {
    const work = useMyWork([], true, chapter ? 'chapter' : 'mine');
    return h('main', null, work.rows.map((row) => row.title).join(','));
  }
  const pending = Promise.withResolvers<MyWorkKindsRead>();
  port.kinds.mockReturnValueOnce(pending.promise);
  screen = await render(h(Probe, { chapter: false }));
  await screen.rerender(h(Probe, { chapter: true }));
  await act(async () => {
    pending.resolve({ ...NO_OTHER_KINDS, personalReminders: [{ id: 'x', title: 'Private', remindAt: '2026-12-09T20:00:00Z' }] });
    refreshPersonalReminders('member-a');
  });
  expect(port.kinds).toHaveBeenCalledTimes(1);
  expect(screen.container.textContent).not.toContain('Private');
  await screen.rerender(h(Probe, { chapter: false }));
  await settle();
  expect(port.kinds).toHaveBeenCalledTimes(2);
  expect(screen.container.textContent).not.toContain('Private');
});

// #16229: nothing is read again when a vote closes or a day ends, so the open list moves by itself.
it('drops a vote that has closed and moves to the next day while the page stays open', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-10T04:58:30Z')); // 11:58 PM Wednesday in New York
  port.kinds.mockResolvedValue({ ...NO_OTHER_KINDS, ballots: [{ ...OTHER_KINDS.ballots![0]!, closesAt: '2026-12-10T04:59:00Z' }] });
  screen = await render(h(MyWorkList, { cases: [] }));
  await settle();
  expect(screen.container.textContent).toContain('Contract survey');
  expect(exposedNames(screen.container)).toContain('Today, 2');
  await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
  expect(screen.container.textContent).not.toContain('Contract survey');
  expect(exposedNames(screen.container)).toContain('Overdue, 2');
  expect(port.load).toHaveBeenCalledOnce();
});

it('moves an open issue at the midnight of its own clock, with nothing read again (#9446)', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-10T07:59:59Z')); // 2:59 AM Thursday in New York, a second before midnight in Los Angeles
  screen = await render(h(MyWorkList, { cases: [{ ...memberCase, deadline: '2026-12-09', nextDeadline: null, timeZone: 'America/Los_Angeles' } as never] }));
  await settle();
  const name = () => exposedNames(screen!.container).find((entry) => entry.includes(memberCase.reference)) ?? '';
  expect(name()).not.toContain('Overdue');
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  expect(name()).toContain('Overdue');
  expect(port.load).toHaveBeenCalledOnce();
});
