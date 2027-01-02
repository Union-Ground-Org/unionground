// @vitest-environment jsdom
import { act, createElement as h, useState, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert, exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { ReadingRegions } from '../lib/readingRegions';
import { nativeUiText } from '../lib/nativeUiCopy';
import { onTaskCreated } from '../lib/taskCreated';
import type { MoreChoice } from '../lib/moreMenu';
import palette from '../theme/palette.json';

type Menu = { options: string[] };
const port = vi.hoisted(() => ({
  window: { width: 390, height: 844, fontScale: 1 },
  insets: { top: 59, bottom: 34, left: 0, right: 0 },
  keyboard: Infinity,
  choices: ['meeting', 'message', 'task', 'reminder'],
  chosen: [] as string[], dismissed: [] as string[], back: 0,
  pushed: [] as unknown[], take: 'meeting',
  menu: null as null | string[], mounts: 0, language: 'en' as 'en' | 'es', app: {} as Record<string, unknown>,
  task: null as null | { onCreated: (made: object) => void },
}));
vi.mock('react-native', async () => ({
  ...await import('../testing/reactNativeStandIn'),
  useWindowDimensions: () => port.window,
  ActionSheetIOS: { showActionSheetWithOptions: ({ options }: Menu) => { port.menu = options; } },
}));
vi.mock('react-native-safe-area-context', async () => {
  const { createContext, useContext } = await import('react');
  const SafeAreaInsetsContext = createContext<typeof port.insets | null>(null);
  return { SafeAreaInsetsContext, useSafeAreaInsets: () => useContext(SafeAreaInsetsContext) ?? port.insets };
});
vi.mock('expo-router', () => ({
  useIsFocused: () => true,
  usePathname: () => '/issue/case-1',
  useRouter: () => ({ back: () => { port.back += 1; }, canGoBack: () => true, replace: vi.fn(), push: (to: unknown) => { port.pushed.push(to); }, dismissTo: (path: string) => { port.dismissed.push(path); } }),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name }: { name: string }) => h('i', { 'data-icon': name }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ language: port.language, t: nativeUiText(port.language) }) };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../services/supabase', () => ({}));
vi.mock('../lib/toolKeyboard', () => ({ useToolKeyboardTop: () => port.keyboard }));
vi.mock('../components/Text', async () => ({ Text: (await import('../testing/reactNativeStandIn')).Text }));
vi.mock('../components/TopChrome', () => ({ FrostedCapsule: ({ children }: { children?: ReactNode }) => h('div', null, children), withAlpha: (hex: string) => hex }));
vi.mock('./usePlusChooser', () => ({ usePlusChooser: () => ({ choices: port.choices.map((key) => ({ key, label: key, usual: false, icon: 'add', systemImage: 'plus' })), choose: (key: string) => { port.chosen.push(key); } }) }));
vi.mock('../components/PlusChooser', () => ({ PlusChooser: ({ choices, onChoose }: { choices: { key: string }[]; onChoose: (key: string) => void }) => h('button', { 'aria-label': 'Add', 'data-choices': choices.map(({ key }) => key).join(' '), onClick: () => onChoose(port.take) }) }));
vi.mock('../components/ScheduleMeetingSheet', () => ({ ScheduleMeetingSheet: () => null }));
vi.mock('../components/PersonalReminderSheet', () => ({ PersonalReminderSheet: () => null }));
vi.mock('../components/TaskQuickAddSheet', () => ({ TaskQuickAdd: (props: NonNullable<typeof port.task> & { requested: boolean }) => { port.task = props; return h('p', null, props.requested ? 'New task sheet' : ''); } }));
vi.mock('./OpenedMoreSheet', () => ({ default: ({ choices }: { choices: MoreChoice[] }) => h('ul', { 'aria-label': 'More sheet' }, choices.map(({ label }) => h('li', { key: label }, label))) }));

const { OpenedScreen } = await import('./OpenedScreen');
const { PinnedHeader } = await import('../components/PinnedHeader');
const { haptics } = await import('../services/haptics');

const block = { choices: () => [{ label: 'Block', destructive: true, run: () => undefined }] };
function Page() {
  const [id] = useState(() => { port.mounts += 1; return port.mounts; });
  return h('div', { 'data-page': id }, h(PinnedHeader, { title: 'Rosa Delgado', more: block }));
}
const poses = {
  phone: { width: 390, height: 844, edge: 0, insets: { top: 59, bottom: 34, left: 0, right: 0 } },
  upright: { width: 466, height: 678, edge: 2, insets: { top: 0, bottom: 24, left: 0, right: 84 } },
  sideways: { width: 678, height: 466, edge: 2, insets: { top: 0, bottom: 24, left: 0, right: 84 } },
  open: { width: 951, height: 669, edge: 2, insets: { top: 0, bottom: 24, left: 0, right: 84 } },
  openLeft: { width: 951, height: 669, edge: 1, insets: { top: 0, bottom: 24, left: 84, right: 0 } },
} as const;
const scene = (pose: keyof typeof poses, page: ReactNode = h(Page)) => {
  const { width, height, edge, insets } = poses[pose];
  port.window = { width, height, fontScale: 1 };
  port.insets = { ...insets };
  return h(ReadingRegions.Provider, { value: { width, height, verticalEdge: edge, divisions: [], occlusions: [] } },
    h(OpenedScreen, { tab: 'messages', openedFrom: 'home', children: page }));
};
const TABS = ['Home, 1 of 5', 'My work, 2 of 5', 'Guide, 3 of 5', 'Campaign, 4 of 5', 'Account, 5 of 5'];

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  setPlatform('ios');
  Object.assign(port, { keyboard: Infinity, choices: ['meeting', 'message', 'task', 'reminder'], chosen: [], dismissed: [], pushed: [], take: 'meeting', back: 0, menu: null, mounts: 0, language: 'en', app: {}, task: null });
  vi.restoreAllMocks();
});
const edge = () => screen!.container.querySelector('[data-testid^="opened-edge-"]');

it.each<'ios' | 'android'>(['ios', 'android'])('disables More and replaces its dots while busy in the header and on the edge on %s', async (os) => {
  setPlatform(os);
  const onPress = vi.fn();
  const page = (busy: boolean) => h(PinnedHeader, { title: 'Task', more: { onPress, busy } });
  screen = await render(scene('phone', page(false)));
  vi.mocked(haptics.select).mockClear();
  const busyPoses: (keyof typeof poses)[] = ['phone', 'open'];
  for (const pose of busyPoses) {
    await screen.rerender(scene(pose, page(true)));
    const more = getExposed(screen.container, 'More options');
    expect(more.getAttribute('aria-busy')).toBe('true');
    expect(more.getAttribute('aria-disabled')).toBe('true');
    expect(more.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(more.querySelector('[data-icon="ellipsis-horizontal"]')).toBeNull();
    await press(more);
    expect(onPress).not.toHaveBeenCalled();
    expect(haptics.select).not.toHaveBeenCalled();
  }
  await screen.rerender(scene('open', page(false)));
  const ready = getExposed(screen.container, 'More options');
  expect(ready.querySelector('[data-icon="ellipsis-horizontal"]')).not.toBeNull();
  await press(ready);
  expect(onPress).toHaveBeenCalledTimes(1);
});

// #17129: a menu that is open keeps the choices it was opened with. Before a task or a private
// conversation was read it lacked Share, Archive or Block, also after the page had loaded.
describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('More while the page is being read (#17129, %s, %s)', (os, language) => {
  const label = language === 'es' ? 'Más opciones' : 'More options';
  const ADD = ['New task', 'Schedule a meeting', 'Set reminder'];
  const page = (more: ComponentProps<typeof PinnedHeader>['more']) => h(PinnedHeader, { title: 'Task', language, more });
  const more = () => getExposed(screen!.container, label);
  const offered = async () => {
    await press(more());
    if (os === 'ios') return port.menu;
    await vi.waitFor(() => expect(screen!.container.querySelector('[aria-label="More sheet"]')).not.toBeNull());
    return [...screen!.container.querySelectorAll('[aria-label="More sheet"] li')].map((row) => row.textContent);
  };
  beforeEach(() => { setPlatform(os); });

  it('is busy, opens nothing, and holds the whole menu once the page is read', async () => {
    screen = await render(scene('phone', page({ reading: true })));
    expect(more().getAttribute('aria-busy')).toBe('true');
    expect(more().getAttribute('aria-disabled')).toBe('true');
    expect(more().querySelector('[role="progressbar"]')).not.toBeNull();
    await press(more());
    expect(port.menu).toBeNull();
    expect(screen.container.querySelector('[aria-label="More sheet"]')).toBeNull();
    await screen.rerender(scene('phone', page(block)));
    expect(more().getAttribute('aria-busy')).not.toBe('true');
    expect(await offered()).toEqual([...ADD, 'Block', ...(os === 'ios' ? ['Cancel'] : [])]);
  });

  it('still holds what can be added when the page could not be read', async () => {
    screen = await render(scene('phone', page({ reading: true })));
    await screen.rerender(scene('phone', page(null)));
    expect(await offered()).toEqual([...ADD, ...(os === 'ios' ? ['Cancel'] : [])]);
  });

  it('draws no More for somebody who may add nothing, and leaves Add alone on the side edge', async () => {
    port.choices = ['message'];
    screen = await render(scene('phone', page({ reading: true })));
    expect(exposedNames(screen.container)).not.toContain(label);
    port.choices = ['task'];
    await screen.rerender(scene('open', page({ reading: true })));
    expect(exposedNames(screen.container)).toContain('Add');
    expect(exposedNames(screen.container)).not.toContain(label);
  });
});

describe('the side edge of an opened screen', () => {
  it.each(['upright', 'open', 'openLeft'] as const)('keeps the four tabs with Add, More and Back above them: %s', async (pose) => {
    screen = await render(scene(pose));
    const column = edge()!;
    expect(column.getAttribute('data-testid')).toBe(pose === 'openLeft' ? 'opened-edge-left' : 'opened-edge-right');
    expect(exposedNames(column)).toEqual(['Add', 'More options', 'Back', ...TABS]);
    // The page's own Back and More give way: each is there once.
    expect(exposedNames(screen.container).filter((name) => name === 'Back' || name === 'More options')).toHaveLength(2);
    expect(getExposed(column, 'Add').getAttribute('data-choices')).toBe('task meeting reminder');
    await press(getExposed(column, 'Back'));
    expect(port.back).toBe(1);
    await press(getExposed(column, 'More options'));
    expect(port.menu).toEqual(['Block', 'Cancel']);
    await press(getExposed(column, 'Campaign, 4 of 5'));
    expect(port.dismissed).toEqual(['/campaign']);
    // The tab the screen was opened from is the one marked.
    expect(getExposed(column, TABS[0]!).getAttribute('aria-selected')).toBe('true');
  });

  it('leaves Back at the top left when the closed phone is on its side', async () => {
    screen = await render(scene('sideways'));
    expect(exposedNames(edge()!)).toEqual(['Add', 'More options', ...TABS]);
    expect(exposedNames(screen.container).filter((name) => name === 'Back')).toHaveLength(1);
  });

  it('lets the keyboard cover the tabs and keeps the controls above it', async () => {
    port.keyboard = 380;
    screen = await render(scene('upright'));
    expect(exposedNames(edge()!)).toEqual(['Add', 'More options', 'Back']);
    port.keyboard = 180;
    await screen.rerender(scene('sideways'));
    // No room for Add and More together: the header holds them, as on a phone.
    expect(exposedNames(edge()!)).toEqual([]);
    expect(exposedNames(screen.container)).toEqual(expect.arrayContaining(['Back', 'More options']));
  });

  it('opens Task here, and Meeting where the shared chooser takes it', async () => {
    screen = await render(scene('open'));
    await press(getExposed(edge()!, 'Add'));
    expect(port.chosen).toEqual(['meeting']);
  });

  it('opens Guide from the screen in view, not from the tab under it', async () => {
    port.choices = ['message', 'compass'];
    port.take = 'compass';
    screen = await render(scene('open'));
    expect(edge()!.querySelector('[data-choices]')?.getAttribute('data-choices')).toBe('compass');
    await press(getExposed(edge()!, 'Add'));
    expect(port.pushed).toEqual([{ pathname: '/compass', params: { from: 'case' } }]);
    expect(port.chosen).toEqual([]);
  });

  it('shows no Add to a person who may add nothing', async () => {
    port.choices = ['message'];
    screen = await render(scene('open'));
    expect(exposedNames(edge()!)).toEqual(['More options', 'Back', ...TABS]);
  });

  it('never remounts the page as the phone folds or turns', async () => {
    screen = await render(scene('open'));
    for (const pose of ['upright', 'sideways', 'phone', 'open'] as const) await screen.rerender(scene(pose));
    expect(port.mounts).toBe(1);
  });
});

describe('an ordinary phone', () => {
  it('has no edge, and More holds what may be added before its own choices', async () => {
    screen = await render(scene('phone'));
    expect(edge()).toBeNull();
    expect(exposedNames(screen.container)).toEqual(['Rosa Delgado', 'Back', 'More options']);
    await press(getExposed(screen.container, 'More options'));
    expect(port.menu).toEqual(['New task', 'Schedule a meeting', 'Set reminder', 'Block', 'Cancel']);
  });

  it('opens the shared sheet on Android, whose dialog holds only three buttons', async () => {
    setPlatform('android');
    screen = await render(scene('phone'));
    await press(getExposed(screen.container, 'More options'));
    await vi.waitFor(() => expect(screen!.container.querySelector('[aria-label="More sheet"]')?.textContent).toBe('New taskSchedule a meetingSet reminderBlock'));
  });
});

it('gives an open Android foldable the same controls in its own column', async () => {
  setPlatform('android');
  screen = await render(scene('open'));
  const rail = screen.container.querySelector('[data-testid="android-tab-rail"]')!;
  expect(exposedNames(rail)).toEqual(['Add', 'More options', 'Back', ...TABS]);
});

// #15979 (December 30, 2026): a screen reader reads a system alert aloud as it opens, so it names nothing.
describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('the alert after a task was added (%s, %s)', (os, language) => {
  type Choice = { text: string; onPress?: () => void; style?: string };
  const t = nativeUiText(language);
  const officer = (more: Record<string, unknown> = {}) => ({
    mode: 'authenticated', session: { access_token: 'token', user: { id: 'staff-a' } }, organizationID: 'org-a',
    authorizedRoles: ['steward'], chapterRoles: ['steward'], organizationRoles: [], chosenStaffRole: null,
    dashboard: { member: { chapterID: 'chapter-a' } }, chapterMemberships: [{ organizationID: 'org-a', chapterID: 'chapter-a', selected: true }], ...more,
  });
  const add = async (made: object) => {
    setPlatform(os);
    Object.assign(port, { language, take: 'task', app: officer() });
    const alerts: unknown[][] = [];
    vi.spyOn(Alert, 'alert').mockImplementation((...words: unknown[]) => { alerts.push(words); });
    screen = await render(scene('open'));
    await press(getExposed(screen.container, 'Add'));
    await vi.waitFor(() => expect(port.task).not.toBeNull());
    await act(async () => { port.task!.onCreated({ task: { id: 'task 9', title: 'Call Dana' }, assigneeId: 'rowan', created: true, ...made }); });
    expect(alerts).toHaveLength(1);
    const [title, message, choices] = alerts[0] as [string, string | undefined, Choice[]];
    return { title, message, choices };
  };

  it.each<[string, object]>([['at once', { place: 'Organizing' }], ['found after a lost answer', { place: 'Organizing', foundTitle: 'Call Dana' }]])('says only that it was created, with Open and Close (%s)', async (_how, made) => {
    const again = vi.fn<() => void>();
    const stop = onTaskCreated(again);
    const { title, message, choices } = await add(made);
    stop();
    expect(again).toHaveBeenCalledOnce();
    expect(title).toBe(language === 'es' ? 'Tarea creada.' : 'Task created.');
    expect(message).toBeUndefined();
    expect(JSON.stringify([title, message, choices])).not.toMatch(/Dana|Organizing|rowan/iu);
    expect(choices.map(({ text }) => text)).toEqual(language === 'es' ? ['Abrir', 'Cerrar'] : ['Open', 'Close']);
    expect(port.pushed).toEqual([]);
    choices[0]!.onPress!();
    expect(port.pushed).toEqual(['/task/task%209']);
  });

  it('adds, without naming anything, that a newer draft is still in the form (#17249)', async () => {
    const { title, message } = await add({ place: 'Organizing', foundTitle: 'Call Dana', draftKept: true });
    expect([title, message]).toEqual(language === 'es'
      ? ['Tarea creada.', 'Lo que escribiste después sigue en Nueva tarea.']
      : ['Task created.', 'What you typed since then is still in New task.']);
  });

  it.each<[string, Record<string, unknown>]>([
    ['somebody else', { session: { access_token: 'other', user: { id: 'staff-b' } } }],
    ['another organization', { organizationID: 'org-b', dashboard: { member: { chapterID: 'chapter-b' } }, chapterMemberships: [{ organizationID: 'org-b', chapterID: 'chapter-b', selected: true }] }],
    ['another role', { authorizedRoles: ['advisor'], chapterRoles: ['advisor'] }],
  ])('opens nothing once the phone is with %s', async (_who, now) => {
    const { choices } = await add({ place: 'Organizing' });
    port.app = officer(now);
    await screen!.rerender(scene('open'));
    choices[0]!.onPress!();
    expect(port.pushed).toEqual([]);
  });
});
