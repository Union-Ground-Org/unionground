// @vitest-environment jsdom
import { act, createElement as h, createRef, type ReactNode, type RefObject } from 'react';
import type { View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';
import { nativeUiText } from '../lib/nativeUiCopy';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import palette from '../theme/palette.json';
import type { MyWorkTask } from '../services/myWorkTasks';
import type { MessageTaskSource } from '../services/taskQuickAdd';

const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>, action: null as null | { onPress: () => void },
  create: vi.fn(), places: vi.fn(), people: vi.fn(), made: vi.fn(), current: true,
  // #16114: the person's newest task when the sheet opened, and the look for a lost one.
  newest: vi.fn(), find: vi.fn(),
  focused: true,
  sheetReturnFocusRef: null as RefObject<View | null> | null,
  sheetOnClosed: null as null | (() => void),
  sheetOpen: false,
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('expo-router', () => ({ useIsFocused: () => port.focused, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('./BottomSheet', () => ({
  BottomSheet: ({ open, title, children, footer, onClose, onClosed, returnFocusRef }: {
    open: boolean; title: string; children: ReactNode; footer: ReactNode;
    onClose: () => void; onClosed?: () => void; returnFocusRef?: RefObject<View | null>;
  }) => {
    port.sheetOpen = open;
    port.sheetReturnFocusRef = returnFocusRef ?? null;
    port.sheetOnClosed = onClosed ?? null;
    return open ? h('section', { role: 'dialog', 'aria-label': title }, children, footer, h('button', { onClick: onClose }, 'Close sheet')) : null;
  },
}));
vi.mock('./DateField', () => ({ DateField: ({ onChange }: { onChange: (day: string) => void }) => h('button', { onClick: () => onChange('2026-12-22') }, 'Calendar: December 22') }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp(port.app) };
});
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({ check: async () => port.current ? 'current' : 'changed' }) }));
vi.mock('../services/taskEditing', () => ({
  TASK_TITLE_MAX: 160,
  isTaskTitle: (title: string) => title.trim().length > 0 && title.trim().length <= 160,
  loadTaskAssignees: port.people,
  taskEditFailure: (error: { code?: string }) => error.code === '42501' ? 'not_allowed' : 'failed',
}));
vi.mock('../services/taskQuickAdd', () => ({ createQuickAddTask: port.create, loadTaskPlaces: port.places, quickAddMayRetry: (error: { code?: string }) => Boolean(error.code) }));
vi.mock('../services/ownNewTask', () => ({ newestOwnTaskTime: port.newest, findOwnNewTask: port.find }));
vi.mock('../lib/tabBarAction', () => ({ barCarriesPageAction: () => true }));
// #13762: the sheet takes +'s Task choice in place.
vi.mock('../lib/plusChooser', () => ({ usePlusChoiceHandler: (_key: string, handler: (() => void) | null) => { port.action = handler ? { onPress: handler } : null; } }));
import { TaskQuickAdd } from './TaskQuickAddSheet';
import { taskCreatedText } from '../lib/taskLabels';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';

const app = () => ({
  mode: 'authenticated', session: { access_token: 'test-token', user: { id: 'staff-a' } }, memberLanguage: 'en', organizationID: 'org-a',
  chapterRoles: ['steward'], authorizedRoles: ['steward'], organizationRoles: [], sessionRestricted: false,
  dashboard: { member: { chapterID: 'chapter-a' } },
  chapterMemberships: [{ organizationID: 'org-a', chapterID: 'chapter-a', selected: true }],
});
const task: MyWorkTask = { id: 'new-task', title: 'Call Dana', status: 'to_do', priority: 'medium', workstream: 'General', updatedAt: '2026-12-12T04:00:00Z', dueDate: null, doneAt: null };
let screen: Rendered | null = null;
beforeEach(() => {
  port.app = app(); port.action = null; port.current = true; port.focused = true;
  port.sheetReturnFocusRef = null; port.sheetOnClosed = null; port.sheetOpen = false;
  port.create.mockReset().mockResolvedValue({ task, created: true }); port.made.mockReset();
  port.places.mockReset().mockResolvedValue(['General', 'Organizing']);
  port.newest.mockReset().mockResolvedValue('2026-12-11T09:00:00Z'); port.find.mockReset().mockResolvedValue(null);
  port.people.mockReset().mockResolvedValue([{ id: 'dana', label: 'Dana Bell' }, { id: 'rowan', label: 'Rowan Pike' }]);
});
afterEach(async () => { await screen?.unmount(); screen = null; clearHeldDrafts(); setPlatform('ios'); });
async function start() {
  screen = await render(h(TaskQuickAdd, { onCreated: port.made }));
  await act(async () => { port.action!.onPress(); });
}
async function type(label: string, value: string) {
  const field = getExposed(screen!.container, label) as HTMLTextAreaElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!;
    setter.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
it.each(['ios', 'android'])('creates a campaign task with only its focused title on %s', async (os) => {
  setPlatform(os as 'ios' | 'android');
  await start();
  expect(screen!.container.querySelector('[role="dialog"]')).not.toBeNull();
  await type('New task title', 'Call Dana');
  await press(getExposed(screen!.container, 'Create task'));
  expect(port.create).toHaveBeenCalledTimes(1);
  expect(port.create.mock.calls[0]![1]).toEqual({ title: 'Call Dana', status: 'to_do', dueDate: null, assigneeId: null, workstream: 'General' });
  expect(port.made).toHaveBeenCalledWith({ task, assigneeId: null, place: 'General', created: true });
  expect(screen!.container.querySelector('[role="dialog"]')).toBeNull();
});
it('chooses a calendar date, searches people and changes the place without writing until Create', async () => {
  await start(); await type('New task title', 'Call Dana');
  await press(getExposed(screen!.container, 'Due date: No due date'));
  await press(getExposed(screen!.container, 'Calendar: December 22'));
  await press(getExposed(screen!.container, 'Back'));
  await press(getExposed(screen!.container, 'Assignee: Unassigned'));
  await type('Find a person', 'Rowan');
  expect(exposedNames(screen!.container)).not.toContain('Dana Bell');
  await press(getExposed(screen!.container, 'Rowan Pike'));
  await press(getExposed(screen!.container, 'Place: General'));
  await press(getExposed(screen!.container, 'Organizing'));
  expect(port.create).not.toHaveBeenCalled();
  await press(getExposed(screen!.container, 'Create task'));
  expect(port.create.mock.calls[0]![1]).toMatchObject({ assigneeId: 'rowan', dueDate: '2026-12-22', workstream: 'Organizing' });
});
it.each<'en' | 'es'>(['en', 'es'])('labels the search and distinguishes no matching assignee from a failed load in %s', async (language) => {
  port.app = { ...app(), memberLanguage: language };
  const t = nativeUiText(language);
  port.people.mockRejectedValueOnce(new Error('offline'));
  await start();
  const container = screen!.container;
  await press(getExposed(container, `${t('Assignee')}: ${t('Unassigned')}`));
  const find = t('Find a person');
  const none = t('No worker matches that name.');
  expect.soft(getExposed(container, find).getAttribute('placeholder')).toBe(find);
  await type(find, 'Nobody');
  expect(container.textContent).toContain(t('Task choices could not be loaded. Try again.'));
  expect(container.textContent).not.toContain(none);
  await press(getExposed(container, t('Try again')));
  expect(container.textContent).toContain(none);
  expect(container.textContent).not.toContain(t('Search for a name to narrow the list.'));
  await type(find, 'Dana');
  expect(container.textContent).not.toContain(none);
  expect(exposedNames(container)).toContain('Dana Bell');
});

it.each(['Assignee: Unassigned', 'Place: General'])('keeps the failed create answer on the form, out of %s', async (picker) => {
  port.create.mockRejectedValueOnce({ code: '22023' });
  await start();
  const container = screen!.container;
  const failure = 'The task could not be created. Check its title and choices, then retry.';
  await type('New task title', 'Call Dana');
  await press(getExposed(container, 'Create task'));
  expect(container.textContent).toContain(failure);
  await press(getExposed(container, picker));
  expect(container.textContent).not.toContain(failure);
  await press(getExposed(container, 'Back'));
  expect(container.textContent).toContain(failure);
  expect((getExposed(container, 'New task title') as HTMLInputElement).value).toBe('Call Dana');
  expect(exposedNames(container)).toContain('Retry');
});

it('retains the title and offers Retry after a server refusal, and after a lost answer looks before it creates again', async () => {
  port.create.mockRejectedValueOnce({ code: '22023' }).mockRejectedValueOnce(new Error('Network lost'));
  await start(); await type('New task title', 'Call Dana');
  await press(getExposed(screen!.container, 'Create task'));
  expect((getExposed(screen!.container, 'New task title') as HTMLInputElement).value).toBe('Call Dana');
  await press(getExposed(screen!.container, 'Retry'));
  expect(port.create).toHaveBeenCalledTimes(2);
  expect(screen!.container.textContent).toContain('We read the tasks again and it is not there. Retry looks once more before it creates it.');
  expect((getExposed(screen!.container, 'New task title') as HTMLInputElement).disabled).toBe(true);
  expect(port.made).not.toHaveBeenCalled();
  await press(getExposed(screen!.container, 'Retry'));
  expect(port.find).toHaveBeenCalledTimes(2);
  expect(port.create).toHaveBeenCalledTimes(3);
  expect(port.made).toHaveBeenCalledWith({ task, assigneeId: null, place: 'General', created: true });
});

// Record 16114: a create whose answer was lost is looked for among the
// person's own tasks, newer than the newest one they had when the sheet opened.
describe.each<'en' | 'es'>(['en', 'es'])('a task whose answer was lost (%s)', (language) => {
  const t = nativeUiText(language);
  const lose = async () => {
    port.app = { ...app(), memberLanguage: language };
    port.create.mockRejectedValueOnce(new Error('Network lost'));
    await start(); await type(t('New task title'), 'Call Dana');
    await press(getExposed(screen!.container, t('Create task')));
  };

  it('is found, named and never created twice', async () => {
    port.find.mockResolvedValueOnce(task);
    await lose();
    expect(port.find).toHaveBeenCalledWith(expect.anything(), { title: 'Call Dana', status: 'to_do', dueDate: null, workstream: 'General' }, '2026-12-11T09:00:00Z');
    expect(port.create).toHaveBeenCalledTimes(1);
    expect(port.made).toHaveBeenCalledWith({ task, assigneeId: null, place: 'General', created: true, foundTitle: 'Call Dana' });
    expect(taskCreatedText(t, { place: 'General', foundTitle: 'Call Dana' })).toBe(language === 'es' ? 'Tu tarea se creó en General: Call Dana.' : 'Your task was created in General: Call Dana.');
    expect(screen!.container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('is not created again while the tasks cannot be read, also after the sheet was closed, and can be discarded', async () => {
    port.find.mockRejectedValue(new Error('offline'));
    await lose();
    const unread = language === 'es' ? 'no se pudieron leer las tareas' : 'the tasks could not be read';
    expect(screen!.container.textContent).toContain(unread);
    // The newest task is read again when the sheet opens; the look keeps the first one.
    port.newest.mockResolvedValue('2026-12-12T04:00:00Z');
    // So does a place that was renamed meanwhile: the look uses what was sent.
    port.places.mockResolvedValue(['Organizing']);
    await press(getExposed(screen!.container, 'Close sheet'));
    await act(async () => { port.action!.onPress(); });
    await press(getExposed(screen!.container, t('Retry')));
    expect(port.find).toHaveBeenLastCalledWith(expect.anything(), { title: 'Call Dana', status: 'to_do', dueDate: null, workstream: 'General' }, '2026-12-11T09:00:00Z');
    expect(port.create).toHaveBeenCalledTimes(1);
    expect(screen!.container.textContent).toContain(unread);
    await press(getExposed(screen!.container, t('Discard')));
    // A first create that lands later is then older than the next task's look.
    expect(port.newest).toHaveBeenCalledTimes(3);
    const title = getExposed(screen!.container, t('New task title')) as HTMLInputElement;
    expect(title.value).toBe('');
    expect(title.disabled).toBe(false);
  });
});
it.each(['ios', 'android'])('tells the page of a task also when the form was closed before the slow answer (%s)', async (os) => {
  setPlatform(os as 'ios' | 'android');
  let finish: (value: unknown) => void = () => undefined;
  port.create.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await start(); await type('New task title', 'Call Dana');
  await press(getExposed(screen!.container, 'Create task'));
  await press(getExposed(screen!.container, 'Close sheet'));
  await act(async () => { port.sheetOnClosed!(); });
  expect(port.made).not.toHaveBeenCalled();
  await act(async () => { finish({ task, created: true }); });
  expect(port.made).toHaveBeenCalledExactlyOnceWith({ task, assigneeId: null, place: 'General', created: true });
});
it('offers no Add to a worker, a restricted session or the wrong selected campaign', async () => {
  for (const change of [
    { authorizedRoles: ['member'], chapterRoles: ['member'] },
    { sessionRestricted: true },
    { dashboard: { member: { chapterID: 'chapter-b' } } },
  ]) {
    port.app = { ...app(), ...change }; port.action = null;
    screen = await render(h(TaskQuickAdd, { onCreated: port.made }));
    expect(port.action).toBeNull();
    await screen.unmount(); screen = null;
  }
});
it('discards the old sheet and suppresses its completion after a campaign change', async () => {
  let finish: (value: unknown) => void = () => undefined;
  port.create.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await start(); await type('New task title', 'Call Dana');
  await press(getExposed(screen!.container, 'Create task'));
  port.app = { ...app(), organizationID: 'org-b', chapterMemberships: [{ organizationID: 'org-b', chapterID: 'chapter-b', selected: true }], dashboard: { member: { chapterID: 'chapter-b' } } };
  await screen!.rerender(h(TaskQuickAdd, { onCreated: port.made }));
  await act(async () => { finish({ task, created: true }); });
  expect(port.made).not.toHaveBeenCalled();
  await act(async () => { port.action!.onPress(); });
  expect((getExposed(screen!.container, 'New task title') as HTMLInputElement).value).toBe('');
});
it('speaks Spanish in the sheet and its place and failure copy', async () => {
  port.app = { ...app(), memberLanguage: 'es' };
  await start();
  expect(screen!.container.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Nueva tarea');
  expect(exposedNames(screen!.container)).toContain('Lugar: General');
});
// #13762: a task added from a board column starts in that column;
// a kept draft keeps the status already chosen for it.
it('starts a new task in the board column in view', async () => {
  screen = await render(h(TaskQuickAdd, { onCreated: port.made, startStatus: 'in_progress' }));
  await act(async () => { port.action!.onPress(); });
  expect(exposedNames(screen.container)).toContain('Status: In progress');
  await type('New task title', 'Call Dana');
  await press(getExposed(screen.container, 'Close sheet'));
  await screen.rerender(h(TaskQuickAdd, { onCreated: port.made, startStatus: 'backlog' }));
  await act(async () => { port.action!.onPress(); });
  expect(exposedNames(screen.container)).toContain('Status: In progress');
  await press(getExposed(screen.container, 'Create task'));
  expect(port.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ title: 'Call Dana', status: 'in_progress' }), expect.anything(), undefined);
});

it('starts a fresh add in List at To do after closing an untouched Board add', async () => {
  screen = await render(h(TaskQuickAdd, { onCreated: port.made, startStatus: 'in_progress' }));
  await act(async () => { port.action!.onPress(); });
  expect(exposedNames(screen.container)).toContain('Status: In progress');
  await press(getExposed(screen.container, 'Close sheet'));
  await screen.rerender(h(TaskQuickAdd, { onCreated: port.made }));
  await act(async () => { port.action!.onPress(); });
  expect(exposedNames(screen.container)).toContain('Status: To do');
});

it('keeps a status the person picked before typing a title, across Board columns', async () => {
  screen = await render(h(TaskQuickAdd, { onCreated: port.made, startStatus: 'in_progress' }));
  await act(async () => { port.action!.onPress(); });
  await press(getExposed(screen.container, 'Status: In progress'));
  await press(getExposed(screen.container, 'To do'));
  await press(getExposed(screen.container, 'Close sheet'));
  await screen.rerender(h(TaskQuickAdd, { onCreated: port.made, startStatus: 'backlog' }));
  await act(async () => { port.action!.onPress(); });
  expect(exposedNames(screen.container)).toContain('Status: To do');
});

it('drops an add waiting for the board when the selected campaign changes', async () => {
  const consume = vi.fn();
  screen = await render(h(TaskQuickAdd, { onCreated: port.made, requested: true, onRequested: consume, startStatus: null }));
  expect(consume).toHaveBeenCalledTimes(1);
  expect(exposedNames(screen.container)).not.toContain('New task title');
  port.app = {
    ...app(), chapterMemberships: [{ organizationID: 'org-a', chapterID: 'chapter-b', selected: true }],
    dashboard: { member: { chapterID: 'chapter-b' } },
  };
  await screen.rerender(h(TaskQuickAdd, { onCreated: port.made, startStatus: 'in_progress' }));
  expect(exposedNames(screen.container)).not.toContain('New task title');
  expect(port.create).not.toHaveBeenCalled();
});

it.each(['ios', 'android'])('uses the same blank title sheet for a message on %s, without publishing Work Add', async (os) => {
  setPlatform(os as 'ios' | 'android');
  const source: MessageTaskSource = { kind: 'channel_post', id: 'post-a', chapterId: 'chapter-a', organizationId: 'org-a' };
  screen = await render(h(TaskQuickAdd, { source, requested: true, onCreated: port.made }));
  expect(port.action).toBeNull();
  expect((getExposed(screen.container, 'New task title') as HTMLInputElement).value).toBe('');
  expect(screen.container.textContent).toContain('The message will be linked. Its text won’t be copied.');
  await type('New task title', 'Call Dana');
  port.create.mockRejectedValueOnce(new Error('Lost acknowledgement'));
  await press(getExposed(screen.container, 'Create task'));
  expect((getExposed(screen.container, 'New task title') as HTMLInputElement).value).toBe('Call Dana');
  await press(getExposed(screen.container, 'Retry'));
  expect(port.create.mock.calls[1]![3]).toEqual(source);
  expect(port.made).toHaveBeenCalledTimes(1);
});

it('never mounts a message sheet for another campaign or organization', async () => {
  screen = await render(h(TaskQuickAdd, { source: { kind: 'private_message', id: 'm1', chapterId: 'chapter-b', organizationId: 'org-a' }, requested: true, onCreated: port.made }));
  expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  expect(port.create).not.toHaveBeenCalled();
});

it('on a competing creation (created: false) shows the existing task, says new fields were not applied, and opens it after close', async () => {
  const source: MessageTaskSource = { kind: 'private_message', id: 'm-race', chapterId: 'chapter-a', organizationId: 'org-a' };
  const existing: MyWorkTask = {
    id: 'existing-task',
    title: 'Existing linked follow-up',
    status: 'backlog',
    priority: 'medium',
    workstream: 'General',
    updatedAt: '2026-12-12T04:00:00Z',
    dueDate: '2026-12-20',
    doneAt: null,
  };
  const onDismiss = vi.fn<() => void>();
  const onOpenTask = vi.fn<(opened: MyWorkTask) => void>();
  port.create.mockResolvedValueOnce({ task: existing, created: false });
  screen = await render(h(TaskQuickAdd, { source, requested: true, onCreated: port.made, onDismiss, onOpenTask }));
  await type('New task title', 'Different typed title');
  await press(getExposed(screen.container, 'Status: To do'));
  await press(getExposed(screen.container, 'In progress'));
  await press(getExposed(screen.container, 'Due date: No due date'));
  await press(getExposed(screen.container, 'Calendar: December 22'));
  await press(getExposed(screen.container, 'Back'));
  await press(getExposed(screen.container, 'Assignee: Unassigned'));
  await press(getExposed(screen.container, 'Rowan Pike'));
  await press(getExposed(screen.container, 'Place: General'));
  await press(getExposed(screen.container, 'Organizing'));
  await press(getExposed(screen.container, 'Create task'));
  expect(port.made).toHaveBeenCalledWith({ task: existing, assigneeId: 'rowan', place: 'Organizing', created: false });
  expect(screen.container.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Linked task already exists');
  expect(screen.container.textContent).toContain('This message already has a linked task. Your new title and choices were not applied.');
  expect(screen.container.textContent).toContain('Existing linked follow-up');
  expect(screen.container.textContent).toContain('Backlog · General');
  expect(onDismiss).not.toHaveBeenCalled();
  expect(onOpenTask).not.toHaveBeenCalled();
  await press(getExposed(screen.container, 'Open linked task'));
  expect(port.sheetOpen).toBe(false);
  expect(onDismiss).not.toHaveBeenCalled();
  expect(onOpenTask).not.toHaveBeenCalled();
  await act(async () => { port.sheetOnClosed?.(); });
  expect(onDismiss).toHaveBeenCalledTimes(1);
  expect(onOpenTask).toHaveBeenCalledWith(existing);
});

it('speaks Spanish on a competing creation replay', async () => {
  port.app = { ...app(), memberLanguage: 'es' };
  const source: MessageTaskSource = { kind: 'private_message', id: 'm-race-es', chapterId: 'chapter-a', organizationId: 'org-a' };
  const existing: MyWorkTask = { ...task, id: 'existing-es', title: 'Seguimiento existente', status: 'backlog' };
  port.create.mockResolvedValueOnce({ task: existing, created: false });
  screen = await render(h(TaskQuickAdd, { source, requested: true, onCreated: port.made, onOpenTask: vi.fn<(opened: MyWorkTask) => void>() }));
  await type('Título de la nueva tarea', 'Otro título');
  await press(getExposed(screen.container, 'Crear tarea'));
  expect(screen.container.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Ya existe una tarea vinculada');
  expect(screen.container.textContent).toContain('Este mensaje ya tiene una tarea vinculada. No se aplicaron tu título ni tus opciones nuevas.');
  expect(exposedNames(screen.container)).toContain('Abrir tarea vinculada');
});

it('releases the parent request on navigation blur so returning to the screen can reopen the sheet', async () => {
  const source: MessageTaskSource = { kind: 'private_message', id: 'm-blur', chapterId: 'chapter-a', organizationId: 'org-a' };
  const onDismiss = vi.fn<() => void>();
  screen = await render(h(TaskQuickAdd, { source, requested: true, onCreated: port.made, onDismiss }));
  expect(screen.container.querySelector('[role="dialog"]')).not.toBeNull();
  port.focused = false;
  await screen.rerender(h(TaskQuickAdd, { source, requested: true, onCreated: port.made, onDismiss }));
  expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  expect(onDismiss).toHaveBeenCalledTimes(1);
  port.focused = true;
  await screen.rerender(h(TaskQuickAdd, { source, requested: true, onCreated: port.made, onDismiss }));
  expect(screen.container.querySelector('[role="dialog"]')).not.toBeNull();
});

it('keeps mounted until BottomSheet onClosed so focus returns to the supplied trigger ref', async () => {
  const source: MessageTaskSource = { kind: 'channel_post', id: 'post-focus', chapterId: 'chapter-a', organizationId: 'org-a' };
  const triggerRef = createRef<View>();
  const onDismiss = vi.fn<() => void>();
  screen = await render(h(TaskQuickAdd, { source, requested: true, returnFocusRef: triggerRef, onCreated: port.made, onDismiss }));
  expect(port.sheetReturnFocusRef).toBe(triggerRef);
  await press(getExposed(screen.container, 'Close sheet'));
  expect(port.sheetOpen).toBe(false);
  expect(onDismiss).not.toHaveBeenCalled();
  await act(async () => { port.sheetOnClosed?.(); });
  expect(onDismiss).toHaveBeenCalledTimes(1);
});

// Record 15653: on an iPhone es-US wrote "dic 20, 2026" and "dic 22, 2026".
it.each<[string, string, string, string, string, string, string, string]>([
  ['en', 'New task title', 'Due date: No due date', 'Calendar: December 22', 'Back', 'Due date: Dec 22, 2026', 'Create task', 'Dec 20, 2026'],
  ['es', 'Título de la nueva tarea', nativeUiText('es')('Due date') + ': ' + nativeUiText('es')('No due date'), 'Calendar: December 22', nativeUiText('es')('Back'), nativeUiText('es')('Due date') + ': 22 dic 2026', 'Crear tarea', '20 dic 2026'],
])('writes both due dates as an iPhone reader expects in %s', async (memberLanguage, title, noDate, day, back, picked, create, existing) => {
  port.app = { ...app(), memberLanguage };
  const source: MessageTaskSource = { kind: 'private_message', id: `m-date-${memberLanguage}`, chapterId: 'chapter-a', organizationId: 'org-a' };
  port.create.mockResolvedValueOnce({ task: { ...task, id: 'existing-date', title: 'Linked', status: 'backlog', dueDate: '2026-12-20' }, created: false });
  writeSpanishDatesAsAnIphone();
  try {
    screen = await render(h(TaskQuickAdd, { source, requested: true, onCreated: port.made, onOpenTask: vi.fn<(opened: MyWorkTask) => void>() }));
    await type(title, 'Call');
    await press(getExposed(screen.container, noDate));
    await press(getExposed(screen.container, day));
    await press(getExposed(screen.container, back));
    getExposed(screen.container, picked);
    await press(getExposed(screen.container, create));
    expect(screen.container.textContent).toContain(existing);
  } finally {
    vi.mocked(Intl.DateTimeFormat).mockRestore();
    vi.mocked(Date.prototype.toLocaleDateString).mockRestore();
    vi.mocked(Date.prototype.toLocaleString).mockRestore();
  }
});

// Review of PR #17025: the person picks someone else on the reopened sheet
// before the first create is refused. The title comes back; the new pick stays.
it.each<[string, () => Error]>([
  ['a failed session check', () => new WriterSessionChanged()],
  ['a server refusal', () => Object.assign(new Error('no'), { code: '42501' })],
])('keeps the person and status picked on the reopened sheet after %s', async (_name, refusal) => {
  let refuse: (reason: Error) => void = () => undefined;
  port.create.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
  await start();
  await type('New task title', 'Call the hall');
  await press(getExposed(screen!.container, 'Assignee: Unassigned'));
  await press(getExposed(screen!.container, 'Dana Bell'));
  await press(getExposed(screen!.container, 'Due date: No due date'));
  await press(getExposed(screen!.container, 'Calendar: December 22'));
  await press(getExposed(screen!.container, 'Back'));
  await press(getExposed(screen!.container, 'Status: To do'));
  await press(getExposed(screen!.container, 'Done'));
  await press(getExposed(screen!.container, 'Create task'));
  await screen!.unmount();
  await start();
  await press(getExposed(screen!.container, 'Assignee: Unassigned'));
  await press(getExposed(screen!.container, 'Rowan Pike'));
  await act(async () => { refuse(refusal()); });
  expect((getExposed(screen!.container, 'New task title') as HTMLTextAreaElement).value).toBe('Call the hall');
  // Opening the sheet fills in To do by itself; that is not a pick.
  expect(exposedNames(screen!.container)).toEqual(expect.arrayContaining(['Assignee: Rowan Pike', 'Status: Done', 'Due date: Dec 22, 2026']));
  await press(getExposed(screen!.container, 'Create task'));
  expect(port.create.mock.calls[1]![1]).toEqual({ title: 'Call the hall', status: 'done', dueDate: '2026-12-22', assigneeId: 'rowan', workstream: 'General' });
});

// Record 17130, seen on an iPhone 15 Plus: a create without an answer, its
// form left, and the next New task was empty, with no title and no warning.
describe.each<['en' | 'es', 'ios' | 'android']>([['en', 'ios'], ['es', 'ios'], ['en', 'android'], ['es', 'android']])('a create whose answer never came, after its form was left (%s, %s)', (language, os) => {
  const t = nativeUiText(language);
  const named = language === 'es' ? 'No pudimos confirmar que se creó la tarea «Call Dana».' : 'We couldn’t confirm that the task “Call Dana” was created.';
  const asked = language === 'es' ? 'No pudimos confirmar que se creó esta tarea. Reintentar la busca primero' : 'We couldn’t confirm that this task was created. Retry looks for it first';
  const onItsWay = language === 'es' ? 'La tarea «Call Dana» todavía se está enviando.' : 'The task “Call Dana” is still being sent.';
  const timedOut = () => new TypeError('Network request timed out');
  let answer: { yes: () => Promise<void>; no: (reason: unknown) => Promise<void> };
  const words = () => screen!.container.textContent;
  const title = () => getExposed(screen!.container, t('New task title')) as HTMLInputElement;
  const create = () => press(getExposed(screen!.container, t('Create task')));
  const again = () => press(getExposed(screen!.container, t('Retry')));
  const mount = async () => { screen = await render(h(TaskQuickAdd, { onCreated: port.made, namesUnanswered: true })); };
  const open = () => act(async () => { port.action!.onPress(); });
  const sendAndLeave = async () => {
    port.create.mockImplementationOnce(() => new Promise((resolve, reject) => {
      answer = {
        yes: () => act(async () => { resolve({ task, created: true }); }),
        no: (reason) => act(async () => { reject(reason as Error); }),
      };
    }));
    await mount(); await open();
    await type(t('New task title'), 'Call Dana');
    await press(getExposed(screen!.container, `${t('Assignee')}: ${t('Unassigned')}`));
    await press(getExposed(screen!.container, 'Dana Bell'));
    await create();
    await screen!.unmount();
  };
  beforeEach(() => { setPlatform(os); port.app = { ...app(), memberLanguage: language }; });

  it('names the task on My work, and the next form shows it as sent with the warning', async () => {
    await sendAndLeave();
    await answer.no(timedOut());
    await mount();
    expect(words()).toContain(named);
    await open();
    expect(words()).toContain(asked);
    expect(words()).not.toContain(named);
    expect([title().value, title().disabled]).toEqual(['Call Dana', true]);
    expect(exposedNames(screen!.container)).toContain(`${t('Assignee')}: Dana Bell`);
    expect(port.create).toHaveBeenCalledTimes(1);
  });

  it('opens that task from My work, and Discard ends the warning in both places', async () => {
    await sendAndLeave();
    await answer.no(timedOut());
    await mount();
    await press(getExposed(screen!.container, t('Check this task')));
    expect(title().value).toBe('Call Dana');
    await press(getExposed(screen!.container, t('Discard')));
    expect([title().value, title().disabled]).toEqual(['', false]);
    await press(getExposed(screen!.container, 'Close sheet'));
    expect(words()).not.toContain(named);
    await open();
    expect(words()).not.toContain(asked);
  });

  it('names it on My work too when only the sheet was closed', async () => {
    port.create.mockRejectedValueOnce(timedOut());
    await mount(); await open();
    await type(t('New task title'), 'Call Dana');
    await create();
    expect(words()).not.toContain(named);
    await press(getExposed(screen!.container, 'Close sheet'));
    expect(words()).toContain(named);
    await press(getExposed(screen!.container, t('Check this task')));
    expect(words()).not.toContain(named);
    expect([title().value, title().disabled]).toEqual(['Call Dana', true]);
  });

  it('tells the page that the answer came after the sheet was closed, and only then', async () => {
    const onLate = vi.fn<() => void>();
    for (const closed of [true, false]) {
      onLate.mockClear(); port.made.mockClear();
      let yes: () => void = () => undefined;
      port.create.mockImplementationOnce(() => new Promise((resolve) => { yes = () => resolve({ task, created: true }); }));
      screen = await render(h(TaskQuickAdd, { onCreated: port.made, namesUnanswered: true, onLate }));
      await open();
      await type(t('New task title'), 'Call Dana');
      await create();
      if (closed) await press(getExposed(screen.container, 'Close sheet'));
      await act(async () => { yes(); });
      expect(port.made).toHaveBeenCalledExactlyOnceWith({ task, assigneeId: null, place: 'General', created: true });
      expect(onLate).toHaveBeenCalledTimes(closed ? 1 : 0);
      await screen.unmount();
    }
  });

  it('names a task that was stored after all and never creates it twice', async () => {
    await sendAndLeave();
    await answer.no(timedOut());
    port.newest.mockResolvedValue('2026-12-12T04:00:00Z');
    port.find.mockResolvedValueOnce(task);
    await mount(); await open(); await again();
    expect(port.find).toHaveBeenCalledWith(expect.anything(), { title: 'Call Dana', status: 'to_do', dueDate: null, workstream: 'General' }, '2026-12-11T09:00:00Z');
    expect(port.create).toHaveBeenCalledTimes(1);
    expect(port.made).toHaveBeenCalledWith({ task, assigneeId: 'dana', place: 'General', created: true, foundTitle: 'Call Dana' });
    expect(words()).not.toContain(named);
  });

  it('creates it once, as it was sent, when it is not there', async () => {
    await sendAndLeave();
    await answer.no(timedOut());
    await mount(); await open(); await again();
    expect(port.create).toHaveBeenCalledTimes(2);
    expect(port.create.mock.calls[1]![1]).toEqual(port.create.mock.calls[0]![1]);
    expect(port.made).toHaveBeenCalledWith({ task, assigneeId: 'dana', place: 'General', created: true });
    expect(words()).not.toContain(named);
  });

  it('looks for the task also when no place is left for a new one, and then creates nothing', async () => {
    await sendAndLeave();
    await answer.no(timedOut());
    port.places.mockResolvedValue([]);
    await mount(); await open(); await again();
    expect(port.find).toHaveBeenCalledTimes(1);
    expect(port.create).toHaveBeenCalledTimes(1);
    port.find.mockResolvedValueOnce(task);
    await again();
    expect(port.create).toHaveBeenCalledTimes(1);
    expect(port.made).toHaveBeenCalledWith(expect.objectContaining({ foundTitle: 'Call Dana' }));
  });

  it('keeps the warning when the tasks cannot be read, and when the second create is refused', async () => {
    await sendAndLeave();
    await answer.no(timedOut());
    port.find.mockRejectedValueOnce(new Error('offline'));
    await mount(); await open(); await again();
    expect(port.create).toHaveBeenCalledTimes(1);
    expect(words()).toContain(language === 'es' ? 'no se pudieron leer las tareas' : 'the tasks could not be read');
    port.create.mockRejectedValueOnce({ code: '42501' });
    await again();
    expect(words()).toContain(t('You don’t have access to create a campaign task right now.'));
    await screen!.unmount();
    await mount();
    expect(words()).toContain(named);
  });

  it('does not send the same title while the first is on its way, and warns on the open form when no answer comes', async () => {
    await sendAndLeave();
    await mount();
    expect(words()).not.toContain(named);
    await open();
    expect(words()).toContain(onItsWay);
    await type(t('New task title'), 'Call Dana');
    await create();
    expect(port.create).toHaveBeenCalledTimes(1);
    await type(t('New task title'), '');
    await answer.no(timedOut());
    expect(words()).toContain(asked);
    expect(title().value).toBe('Call Dana');
    expect(port.create).toHaveBeenCalledTimes(1);
  });

  it('leaves another task that was begun meanwhile alone', async () => {
    await sendAndLeave();
    await mount(); await open();
    await type(t('New task title'), 'Print the flyers');
    await answer.no(timedOut());
    expect([title().value, title().disabled]).toEqual(['Print the flyers', false]);
    expect(words()).toContain(named);
    await press(getExposed(screen!.container, t('Check this task')));
    expect(title().value).toBe('Call Dana');
    await again();
    expect(port.create.mock.calls[1]![1]).toMatchObject({ title: 'Call Dana', assigneeId: 'dana' });
    await open();
    expect([title().value, title().disabled]).toEqual(['Print the flyers', false]);
  });

  // Record 17249: the title alone made a newer draft the same one, and it went with the lost task.
  const kept = language === 'es' ? 'Lo que escribiste después sigue en Nueva tarea.' : 'What you typed since then is still in New task.';
  const found = language === 'es' ? 'Tu tarea se creó en General: Call Dana.' : 'Your task was created in General: Call Dana.';
  const discarded = language === 'es' ? 'La tarea sin confirmar «Call Dana» se descartó.' : 'The unconfirmed task “Call Dana” was discarded.';
  const person = (name: string) => `${t('Assignee')}: ${name}`;
  const day = `${t('Due date')}: ${language === 'es' ? '22 dic 2026' : 'Dec 22, 2026'}`;
  const pick = async (from: string, name: string) => {
    await press(getExposed(screen!.container, person(from)));
    await press(getExposed(screen!.container, name));
  };
  const beginTheSameTitle = async () => {
    await sendAndLeave();
    await mount(); await open();
    await type(t('New task title'), 'Call Dana');
    await pick(t('Unassigned'), 'Rowan Pike');
    await press(getExposed(screen!.container, `${t('Due date')}: ${t('No due date')}`));
    await press(getExposed(screen!.container, 'Calendar: December 22'));
    await press(getExposed(screen!.container, t('Back')));
    await answer.no(timedOut());
  };
  const expectNewerDraft = () => {
    expect([title().value, title().disabled]).toEqual(['Call Dana', false]);
    expect(exposedNames(screen!.container)).toEqual(expect.arrayContaining([person('Rowan Pike'), day]));
  };

  it('keeps a newer draft with the same title and other details when the lost task is discarded', async () => {
    await beginTheSameTitle();
    await press(getExposed(screen!.container, 'Close sheet'));
    await open();
    expectNewerDraft();
    await press(getExposed(screen!.container, t('Check this task')));
    expect(exposedNames(screen!.container)).toContain(person('Dana Bell'));
    await press(getExposed(screen!.container, t('Discard')));
    expectNewerDraft();
    expect(words()).toContain(`${discarded} ${kept}`);
    await create();
    expect(port.find).not.toHaveBeenCalled();
    expect(port.create).toHaveBeenCalledTimes(2);
    expect(port.create.mock.calls[1]![1]).toEqual({ title: 'Call Dana', status: 'to_do', dueDate: '2026-12-22', assigneeId: 'rowan', workstream: 'General' });
    await open();
    expect(title().value).toBe('');
    expect(words()).not.toContain(discarded);
  });

  it.each<'Check this task' | 'Create task'>(['Check this task', 'Create task'])('keeps it too when the lost task is found after %s, and says which one was found', async (way) => {
    await beginTheSameTitle();
    port.find.mockResolvedValueOnce(task);
    if (way === 'Create task') await create();
    else { await press(getExposed(screen!.container, t(way))); await again(); }
    expect(port.create).toHaveBeenCalledTimes(1);
    expect(port.made).toHaveBeenCalledExactlyOnceWith({ task, assigneeId: 'dana', place: 'General', created: true, foundTitle: 'Call Dana', draftKept: true });
    expect(taskCreatedText(t, { place: 'General', foundTitle: 'Call Dana', draftKept: true })).toBe(`${found} ${kept}`);
    expect(words()).not.toContain(named);
    await open();
    expectNewerDraft();
    expect(words()).toContain(`${found} ${kept}`);
    await press(getExposed(screen!.container, 'Close sheet'));
    await open();
    expectNewerDraft();
    expect(words()).not.toContain(found);
  });

  it('shows the lost task first when it was never stored, and then makes each of the two once', async () => {
    await beginTheSameTitle();
    await create();
    expect(port.create).toHaveBeenCalledTimes(1);
    expect(port.made).not.toHaveBeenCalled();
    expect(words()).toContain(t('We couldn’t confirm that the task was created. We read the tasks again and it is not there. Retry looks once more before it creates it.'));
    expect([title().value, title().disabled]).toEqual(['Call Dana', true]);
    expect(exposedNames(screen!.container)).toContain(person('Dana Bell'));
    await again();
    expect(port.create).toHaveBeenCalledTimes(2);
    expect(port.create.mock.calls[1]![1]).toEqual(port.create.mock.calls[0]![1]);
    expect(port.made).toHaveBeenLastCalledWith({ task, assigneeId: 'dana', place: 'General', created: true, draftKept: true });
    await open();
    expectNewerDraft();
    await create();
    expect(port.create).toHaveBeenCalledTimes(3);
    expect(port.create.mock.calls[2]![1]).toMatchObject({ title: 'Call Dana', dueDate: '2026-12-22', assigneeId: 'rowan' });
    await open();
    expect(title().value).toBe('');
    expect(words()).not.toContain(named);
  });

  it('still clears a draft that is the lost task in every detail, and says that it was discarded', async () => {
    await sendAndLeave();
    await mount(); await open();
    await type(t('New task title'), 'Call Dana');
    await pick(t('Unassigned'), 'Dana Bell');
    await answer.no(timedOut());
    await press(getExposed(screen!.container, t('Check this task')));
    await press(getExposed(screen!.container, t('Discard')));
    expect([title().value, title().disabled]).toEqual(['', false]);
    expect(words()).toContain(discarded);
    expect(words()).not.toContain(kept);
  });

  it('brings the title back without a warning after a late refusal, and says nothing after a late yes', async () => {
    await sendAndLeave();
    await answer.no({ code: '42501' });
    await mount();
    expect(words()).not.toContain(named);
    await open();
    expect([title().value, title().disabled]).toEqual(['Call Dana', false]);
    await type(t('New task title'), '');
    await screen!.unmount();
    await sendAndLeave();
    await answer.yes();
    await mount();
    expect(words()).not.toContain(named);
    await open();
    expect(title().value).toBe('');
    expect(words()).not.toContain(asked);
  });

  it.each<[string, () => Record<string, unknown>]>([
    ['a sign-out and the same login', () => app()],
    ['another login', () => ({ ...app(), session: { access_token: 'b', user: { id: 'staff-b' } } })],
    ['another campaign', () => ({ ...app(), chapterMemberships: [{ organizationID: 'org-a', chapterID: 'chapter-b', selected: true }], dashboard: { member: { chapterID: 'chapter-b' } } })],
  ])('shows nothing of it after %s, whether the answer failed before or after', async (_name, next) => {
    for (const late of [false, true]) {
      port.app = { ...app(), memberLanguage: language };
      await sendAndLeave();
      if (!late) await answer.no(timedOut());
      if (_name.startsWith('a sign-out')) clearHeldDrafts();
      port.app = { ...next(), memberLanguage: language };
      await mount();
      if (late) await answer.no(timedOut());
      expect(words()).not.toContain('Call Dana');
      await open();
      expect(title().value).toBe('');
      expect(words()).not.toContain(asked);
      await screen!.unmount();
      port.app = { ...app(), memberLanguage: language };
      await mount();
      expect(words()).not.toContain('Call Dana');
      await screen!.unmount();
      clearHeldDrafts();
    }
  });

  it('still warns after Android’s last Back closed the screen and the app was opened again', async () => {
    await sendAndLeave();
    syncResumeDraftContext({ mode: 'booting', session: null, organizationID: null });
    await answer.no(timedOut());
    await mount();
    expect(words()).toContain(named);
  });
});
