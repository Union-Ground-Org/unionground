// @vitest-environment jsdom
import { act, createElement as h, forwardRef, useImperativeHandle, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  exposedNames,
  getExposed,
  Platform,
  press,
  render,
  setPlatform,
  type Rendered,
} from '../testing/reactNativeStandIn';
import { ReadingRegions } from '../lib/readingRegions';
import { staffCaseTestSession } from '../testing/staffCaseFixtures';
import { resolveTheme } from '../theme/tokens';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  pathname: '/work',
  language: 'en' as 'en' | 'es',
  hidden: false,
  homeAwayFromTop: false,
  locked: false,
  restricted: false,
  screenReader: false,
  inline: false,
  pushedFromCase: false,
  reduceMotion: true,
  authorizedRoles: ['steward'] as string[],
  chapterRoles: ['steward'] as string[],
  chapterID: 'chapter-1',
  booting: false,
  hasConfirmedChapter: true,
  nativeMenuRendered: 0,
  navigate: vi.fn(),
  handledTask: vi.fn(),
  handledMessage: vi.fn(),
  registerTaskHandler: true,
  registerMessageHandler: false,
  capturedChoose: null as ((key: 'task' | 'message') => void) | null,
}));

vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  const BaseView = standIn.View;
  const MeasurableView = forwardRef<
    { measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void },
    Parameters<typeof BaseView>[0]
  >(function MeasurableView(props, ref) {
    useImperativeHandle(ref, () => ({
      measureInWindow: (cb) => cb(326, 700, 48, 48),
    }), []);
    return h(BaseView, props);
  });
  return { ...standIn, View: MeasurableView };
});
vi.mock('expo-router', () => ({
  useIsFocused: () => true,
  usePathname: () => state.pathname,
  useRouter: () => ({ navigate: state.navigate }),
  useNavigation: () => ({
    getState: () => ({
      routes: state.pushedFromCase
        ? [{ key: 'case-1', name: 'issue/[id]' }, { key: 'tabs-host', name: '(tabs)' }]
        : [{ key: 'tabs-host', name: '(tabs)' }],
    }),
  }),
  useRoute: () => ({ key: 'tabs-host' }),
}));

vi.mock('react-native-safe-area-context', async () => ({
  SafeAreaInsetsContext: (await import('react')).createContext(null),
   useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 34, left: 0 }),
}));

vi.mock('@expo/vector-icons', () => ({
  Ionicons: ({ name }: { name: string }) => h('span', { 'data-icon': name }),
}));

vi.mock('../../modules/plus-menu/src/PlusMenuButton', () => {
  function NativeMenu({ onMenuOpenChange }: { onMenuOpenChange: (event: { nativeEvent: { open: boolean } }) => void }) {
    state.nativeMenuRendered += 1;
    return h('button', {
      'data-native-plus-menu': 'true',
      onClick: () => onMenuOpenChange({ nativeEvent: { open: true } }),
      onBlur: () => onMenuOpenChange({ nativeEvent: { open: false } }),
    }, 'NativeMenu');
  }
  return { get PlusMenuButton() { return Platform.OS === 'ios' ? NativeMenu : null; } };
});

vi.mock('expo-router/unstable-native-tabs', () => {
  type Props = { children?: ReactNode; hidden?: boolean; accessibilityLabel?: string; minimizeBehavior?: string };
  const Tabs = ({ children, hidden, minimizeBehavior }: Props) => (hidden ? null : h('nav', { 'data-native-tabs': 'true', 'data-minimize': minimizeBehavior }, children));
  const Trigger = ({ children, accessibilityLabel }: Props) => h('div', { 'aria-label': accessibilityLabel }, children);
  const Badge = ({ children, hidden }: Props) => (hidden ? null : h('span', null, children));
  const BottomAccessory = ({ children }: Props) => h('div', { 'data-bottom-accessory': 'true' }, children);
  return {
    NativeTabs: Object.assign(Tabs, {
      BottomAccessory: Object.assign(BottomAccessory, { usePlacement: () => state.inline ? 'inline' : 'regular' }),
      Trigger: Object.assign(Trigger, { Icon: () => null, Label: () => null, Badge }),
    }),
  };
});

vi.mock('../features/PeerInbox', () => ({
  usePeerInbox: () => ({ items: [], pending: false, failed: false, reload: vi.fn() }),
}));

vi.mock('../data/useChannels', () => ({
  useChannelStore: () => ({
    subscribe: () => () => undefined,
    getVersion: () => 0,
    channels: () => [],
    status: () => 'ready',
  }),
}));

vi.mock('../lib/chrome', () => ({
  requestHomeScrollToTop: () => undefined,
  useDockSuppressed: () => state.hidden,
  useHomeAwayFromTop: () => state.homeAwayFromTop,
}));

vi.mock('../lib/screenReader', () => ({
  useScreenReader: () => state.screenReader,
}));

vi.mock('../lib/reduceMotion', () => ({
  useReduceMotion: () => state.reduceMotion,
}));

vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await import('../lib/nativeUiCopy');
  return {
    useNativeUi: () => ({
      language: state.language,
      t: nativeUiText(state.language),
    }),
  };
});

vi.mock('../theme/ThemeProvider', () => ({
  useTheme: () => resolveTheme('union-ground', false),
}));

vi.mock('../services/haptics', () => ({
  haptics: { select: async () => undefined },
}));

vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ open, title, testID, onClose }: { open: boolean; title: string; testID?: string; onClose?: () => void }) => (
    open
      ? h('div', { 'data-testid': testID === 'task-quick-add-sheet' ? 'task-quick-add-open' : (testID ?? 'sheet-open') },
        title,
        onClose ? h('button', { 'aria-label': `Close ${testID ?? 'sheet'}`, onClick: onClose }, 'Close') : null)
      : null
  ),
}));
vi.mock('./ScheduleMeetingSheetBody', () => ({
  ScheduleMeetingSheetBody: () => h('div', { 'data-testid': 'schedule-meeting-body' }, 'MeetingBody'),
}));
vi.mock('./LogCallSheetBody', () => ({
  LogCallSheetBody: () => h('div', { 'data-testid': 'log-call-body' }, 'CallBody'),
}));
vi.mock('../components/DateField', () => ({ DateField: () => null }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string }; access_token?: string } | null) => ({
    userId: session?.user?.id && session.access_token ? session.user.id : null,
    isCurrent: () => Promise.resolve(true),
  }),
}));
vi.mock('../services/taskQuickAdd', () => ({
  createQuickAddTask: vi.fn(),
  loadTaskPlaces: vi.fn(async () => ['General']),
  quickAddMayRetry: () => true,
}));
vi.mock('../services/ownNewTask', () => ({ newestOwnTaskTime: vi.fn(async () => null), findOwnNewTask: vi.fn(async () => null) }));
vi.mock('../services/taskEditing', () => ({
  isTaskTitle: () => true,
  loadTaskAssignees: vi.fn(async () => []),
  TASK_TITLE_MAX: 160,
  taskEditFailure: () => 'unknown',
}));

const captureAccountSessionGuard = (id: string | null) => () => id === 'staff-1' && !state.booting;
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    mode: state.booting ? 'booting' : 'authenticated',
    session: staffCaseTestSession('staff-1'),
    captureAccountSessionGuard,
    organizationID: 'org-1',
    confirmedMembershipScope: { organizationID: 'org-1', chapterID: state.chapterID },
    sessionRestricted: state.restricted,
    locked: state.locked,
    privacyCovered: false,
    sampleHat: null,
    chosenStaffRole: null,
    authorizedRoles: state.authorizedRoles,
    chapterRoles: state.chapterRoles,
    organizationRoles: [],
    chapterMemberships: state.hasConfirmedChapter
      ? [{ organizationID: 'org-1', chapterID: state.chapterID, selected: true }]
      : [],
    refresh: vi.fn(),
    dashboard: state.booting ? null : {
      member: { id: 'staff-1', chapterID: state.hasConfirmedChapter ? state.chapterID : null },
      conversations: [],
    },
  }),
}));

import TabLayout from '../../app/(tabs)/_layout';
import { TaskQuickAdd } from '../components/TaskQuickAddSheet';
import { usePlusChooser } from './usePlusChooser';
import { plusChoiceHandler, usePlusChoiceHandler } from '../lib/plusChooser';
import {
  barCarriesPageAction,
  IOS_TAB_ACCESSORY_RESERVE,
  usePlusAccessoryReserve,
  usePublishTabStrip,
  usePublishWorkStrip,
  useTabStripReserve,
} from '../lib/tabBarAction';
import { syncTabRootScroll } from '../lib/tabRootScroll';

const workStrip = h('button', { 'aria-label': 'Filter work' }, 'Filter work');
const messagesStrip = h('button', { 'aria-label': 'Filter messages' }, 'Filter messages');
const pulseStrip = h('button', { 'aria-label': 'Filter pulse' }, 'Filter pulse');

function PreIos26Host({
  publishStrip,
  publishMessagesStrip = false,
  publishPulseStrip = false,
}: {
  publishStrip: boolean;
  publishMessagesStrip?: boolean;
  publishPulseStrip?: boolean;
}) {
  usePublishWorkStrip(publishStrip ? workStrip : null);
  usePublishTabStrip('messages', publishMessagesStrip ? messagesStrip : null);
  usePublishTabStrip('pulse', publishPulseStrip ? pulseStrip : null);
  usePlusChoiceHandler('task', state.registerTaskHandler ? state.handledTask : null);
  usePlusChoiceHandler('message', state.registerMessageHandler ? state.handledMessage : null);
  const probe = usePlusChooser('work');
  state.capturedChoose = probe.choose as (key: 'task' | 'message') => void;
  const reserve = usePlusAccessoryReserve('work');
  const messagesReserve = usePlusAccessoryReserve('messages');
  const pulseReserve = useTabStripReserve('pulse', publishPulseStrip);
  return h(
    'div',
    {
      'data-work-reserve': String(reserve),
      'data-messages-reserve': String(messagesReserve),
      'data-pulse-reserve': String(pulseReserve),
    },
    h(TabLayout),
  );
}

describe('pre-iOS 26 in-page + and strip (#13762 area 8)', () => {
  let screen: Rendered | null = null;
  const originalVersion = Platform.Version;

  beforeEach(() => {
    setPlatform('ios');
    Platform.Version = 18;
    state.pathname = '/work';
    state.language = 'en';
    state.hidden = false;
    state.homeAwayFromTop = false;
    state.locked = false;
    state.restricted = false;
    state.screenReader = false;
    state.pushedFromCase = false;
    state.reduceMotion = true;
    state.authorizedRoles = ['steward'];
    state.chapterRoles = ['steward'];
    state.chapterID = 'chapter-1';
    state.booting = false;
    state.hasConfirmedChapter = true;
    state.inline = false;
    state.nativeMenuRendered = 0;
    state.navigate.mockReset();
    state.handledTask.mockReset();
    state.handledMessage.mockReset();
    state.registerTaskHandler = true;
    state.registerMessageHandler = false;
    state.capturedChoose = null;
    syncTabRootScroll('/work', 0);
    syncTabRootScroll('/messages', 0);
    syncTabRootScroll('/pulse', 0);
  });

  afterEach(async () => {
    await screen?.unmount();
    screen = null;
    syncTabRootScroll('/work', 0);
    syncTabRootScroll('/messages', 0);
    syncTabRootScroll('/pulse', 0);
    Platform.Version = originalVersion;
    setPlatform('ios');
  });

  it('keeps one native + and the active strip as bars move from side to side and back below', async () => {
    Platform.Version = 27;
    // The regions match the stand-in window (390 × 844); an edge reported for
    // another size is stale and ignored (#14617).
    const host = (verticalEdge: 0 | 1 | 2, width = 390) => h(ReadingRegions.Provider, {
      value: { verticalEdge, width, height: 844, divisions: [], occlusions: [] },
    }, h(PreIos26Host, { publishStrip: true }));
    screen = await render(host(0));
    const edges: (0 | 1 | 2)[] = [2, 1, 0];
    for (const edge of edges) {
      await screen.rerender(host(edge));
      expect(Boolean(screen.container.querySelector('[data-bottom-accessory]'))).toBe(!edge);
      expect(screen.container.querySelector('[data-testid="ios-in-page-strip-row"]')).toBeNull();
      const lane = screen.container.querySelector('[data-testid^="ios-side-tools-"]');
      expect(lane?.getAttribute('data-testid')).toBe(edge ? `ios-side-tools-${edge === 1 ? 'left' : 'right'}` : undefined);
      if (edge) {
        // + leads the column, so nothing separates the filters from the tabs.
        const add = lane?.querySelector('[data-native-plus-menu]');
        const filter = lane ? getExposed(lane, 'Filter work') : null;
        expect(add && filter && (add.compareDocumentPosition(filter) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
        expect(screen.container.querySelector('[data-work-reserve]')?.getAttribute('data-work-reserve')).toBe('0');
      }
      expect(screen.container.querySelectorAll('[data-native-plus-menu]')).toHaveLength(1);
      expect(exposedNames(screen.container)).toContain('Filter work');
    }
    await screen.rerender(host(2, 466));
    expect(Boolean(screen.container.querySelector('[data-bottom-accessory]'))).toBe(true);
    expect(screen.container.querySelector('[data-testid="ios-in-page-strip-row"]')).toBeNull();
  });

  it('draws + and the active tab strip inside the page on iOS 18 without NativeTabs.BottomAccessory, opens the column via PlusFab, and reserves inset', async () => {
    expect(barCarriesPageAction('ios', '18.6')).toBe(false);
    screen = await render(h(PreIos26Host, { publishStrip: true }));

    expect(screen.container.querySelector('[data-bottom-accessory]')).toBeNull();
    expect(state.nativeMenuRendered).toBe(0);
    expect(screen.container.querySelector('[data-testid="ios-in-page-strip-row"]')).not.toBeNull();
    expect(screen.container.querySelector('[data-work-reserve]')?.getAttribute('data-work-reserve')).toBe(
      String(IOS_TAB_ACCESSORY_RESERVE),
    );
    expect(exposedNames(screen.container)).toContain('Filter work');
    expect(exposedNames(screen.container)).toContain('Add');

    await press(getExposed(screen.container, 'Add'));
    expect(exposedNames(screen.container)).not.toContain('Filter work');
    expect(exposedNames(screen.container)).toContain('Task');
    expect(exposedNames(screen.container)).toContain('Close');

    await press(getExposed(screen.container, 'Task'));
    expect(state.handledTask).toHaveBeenCalledTimes(1);
    expect(exposedNames(screen.container)).toContain('Filter work');
  });

  it('draws + inside the page for a worker on Home and Campaign on iOS 18, navigating to Messages, or firing in place where the page takes the choice, in both languages', async () => {
    state.authorizedRoles = [];
    state.chapterRoles = [];
    state.registerTaskHandler = false;

    for (const tabPath of ['/home', '/campaign']) {
      state.pathname = tabPath;
      state.registerMessageHandler = false;
      state.navigate.mockReset();
      screen = await render(h(PreIos26Host, { publishStrip: false }));
      expect(screen.container.querySelector('[data-bottom-accessory]')).toBeNull();
      expect(state.nativeMenuRendered).toBe(0);
      expect(screen.container.querySelector('[data-testid="ios-in-page-strip-row"]')).not.toBeNull();
      await press(getExposed(screen.container, 'Add'));
      const messageChoice = screen.container.querySelector('[data-testid="plus-choice-message"]');
      expect(messageChoice?.getAttribute('aria-label')).toBe('Message');
      await press(messageChoice!);
      expect(state.navigate).toHaveBeenCalledWith({ pathname: '/messages', params: { compose: 'steward' } });
      await screen.unmount();
      screen = null;
    }

    // Where the page takes the choice itself, tapping + -> Message invokes its handler in both English and Spanish without navigating.
    state.pathname = '/home';
    state.registerMessageHandler = true;
    const messageCases: ReadonlyArray<['en' | 'es', string, string]> = [
      ['en', 'Add', 'Message'],
      ['es', 'Agregar', 'Mensaje'],
    ];
    for (const [language, addLabel, messageLabel] of messageCases) {
      state.language = language;
      state.handledMessage.mockReset();
      state.navigate.mockReset();
      screen = await render(h(PreIos26Host, { publishStrip: false }));
      await press(getExposed(screen.container, addLabel));
      const messageChoice = screen.container.querySelector('[data-testid="plus-choice-message"]');
      expect(messageChoice?.getAttribute('aria-label')).toBe(messageLabel);
      await press(messageChoice!);
      expect(state.handledMessage).toHaveBeenCalledTimes(1);
      expect(state.navigate).not.toHaveBeenCalled();
      await screen.unmount();
      screen = null;
    }
  });

  it('folds the strip by scroll direction (tabFolded) so scrolling up from 200 to 100 restores the strip even while condensed, respects screen reader/suppression, and translates to Spanish', async () => {
    screen = await render(h(PreIos26Host, { publishStrip: true }));
    expect(exposedNames(screen.container)).toContain('Filter work');

    // Scroll down to 200 -> folded=true, condensed=true -> strip hides while + stays.
    await act(async () => { syncTabRootScroll('/work', 200); });
    expect(exposedNames(screen.container)).not.toContain('Filter work');
    expect(exposedNames(screen.container)).toContain('Add');

    // Scroll up to 100 -> folded=false, condensed=true -> strip MUST return on upward scroll (§3.5).
    await act(async () => { syncTabRootScroll('/work', 100); });
    expect(exposedNames(screen.container)).toContain('Filter work');
    expect(exposedNames(screen.container)).toContain('Add');

    // Scroll down again and confirm screen reader keeps strip visible.
    await act(async () => { syncTabRootScroll('/work', 220); });
    expect(exposedNames(screen.container)).not.toContain('Filter work');

    state.screenReader = true;
    await screen.rerender(h(PreIos26Host, { publishStrip: true }));
    expect(exposedNames(screen.container)).toContain('Filter work');
    expect(exposedNames(screen.container)).toContain('Add');

    state.pushedFromCase = true;
    await screen.rerender(h(PreIos26Host, { publishStrip: true }));
    expect(screen.container.querySelector('[data-testid="ios-in-page-strip-row"]')).toBeNull();

    state.pushedFromCase = false;
    state.hidden = true;
    await screen.rerender(h(PreIos26Host, { publishStrip: true }));
    expect(screen.container.querySelector('[data-testid="ios-in-page-strip-row"]')).toBeNull();

    state.hidden = false;
    await act(async () => { syncTabRootScroll('/work', 0); });
    state.language = 'es';
    await screen.rerender(h(PreIos26Host, { publishStrip: true }));
    expect(exposedNames(screen.container)).toContain('Agregar');
  });

  it.each<['role' | 'chapter', boolean]>([
    ['role', true], ['role', false], ['chapter', true], ['chapter', false],
  ])('rejects a delayed Task choice after a %s switch (in place: %s)', async (change, inPlace) => {
    state.registerTaskHandler = inPlace;
    const host = () => h(PreIos26Host, { publishStrip: false });
    screen = await render(host());
    const earlier = state.capturedChoose!;
    if (change === 'role') {
      state.authorizedRoles = ['coordinator'];
      state.chapterRoles = ['coordinator'];
    } else {
      state.chapterID = 'chapter-2';
    }
    await screen.rerender(host());
    await act(async () => { earlier('task'); });
    expect(state.handledTask).not.toHaveBeenCalled();
    expect(state.navigate).not.toHaveBeenCalled();

    const current = state.capturedChoose!;
    await screen.rerender(host());
    await act(async () => { current('task'); });
    if (inPlace) expect(state.handledTask).toHaveBeenCalledTimes(1);
    else expect(state.navigate).toHaveBeenCalledWith({ pathname: '/work', params: { add: 'task' } });
  });

  it('rejects stale hidden-key dispatches after switching to worker and retires stale ?add=task intents', async () => {
    state.registerTaskHandler = false;
    screen = await render(h(PreIos26Host, { publishStrip: false }));
    const staleChoose = state.capturedChoose!;
    expect(staleChoose).toBeTypeOf('function');

    // Switch to Member (Task is now hidden) with no in-place handler: stale Task dispatch must neither invoke handler nor navigate to /work?add=task.
    state.authorizedRoles = [];
    state.chapterRoles = [];
    await screen.rerender(h(PreIos26Host, { publishStrip: false }));
    await act(async () => { staleChoose('task'); });
    expect(state.handledTask).not.toHaveBeenCalled();
    expect(state.navigate).not.toHaveBeenCalled();

    // A stale ?add=task intent arriving while ineligible (Member) must be retired via onRequested so it cannot pop later.
    const onRequested = vi.fn();
    await screen.unmount();
    screen = await render(h(TaskQuickAdd, {
      requested: true,
      onRequested,
      onCreated: vi.fn(),
      startStatus: 'to_do',
    }));
    expect(onRequested).toHaveBeenCalledTimes(1);
    expect(screen.container.querySelector('[data-testid="task-quick-add-open"]')).toBeNull();
  });

  it('keeps a boot-time Task link until the first eligible selection is ready', async () => {
    state.booting = true;
    const onRequested = vi.fn();
    const sheet = () => h(TaskQuickAdd, { requested: true, onRequested, onCreated: vi.fn() });
    screen = await render(sheet());
    expect(onRequested).not.toHaveBeenCalled();
    state.booting = false;
    await screen.rerender(sheet());
    expect(onRequested).toHaveBeenCalledTimes(1);
    expect(screen.container.querySelector('[data-testid="task-quick-add-open"]')).not.toBeNull();
  });

  it('retires a pending ?add=task intent when eligibility drops or selection changes before the board settles, while keeping the same-selection happy path', async () => {
    // 1. Staff, Work focused, ?add=task, board not settled (startStatus=null) -> role switches steward -> coordinator (different selection, still eligible) -> settles: must NOT open.
    state.authorizedRoles = ['steward'];
    state.chapterRoles = ['steward'];
    let requested = true;
    const onRequested = vi.fn(() => { requested = false; });
    screen = await render(h(TaskQuickAdd, {
      requested,
      onRequested,
      onCreated: vi.fn(),
      startStatus: null,
    }));
    expect(onRequested).toHaveBeenCalledTimes(1);
    expect(screen.container.querySelector('[data-testid="task-quick-add-open"]')).toBeNull();

    state.authorizedRoles = ['coordinator'];
    state.chapterRoles = ['coordinator'];
    await screen.rerender(h(TaskQuickAdd, {
      requested,
      onRequested,
      onCreated: vi.fn(),
      startStatus: 'to_do',
    }));
    expect(screen.container.querySelector('[data-testid="task-quick-add-open"]')).toBeNull();

    // 2. Staff, Work focused, ?add=task (param not cleared yet in flight), board not settled -> lock drops eligibility -> returns unlocked under different selection and settles: must NOT open.
    await screen.unmount();
    state.authorizedRoles = ['steward'];
    state.chapterRoles = ['steward'];
    const onRequestedDelayed = vi.fn();
    screen = await render(h(TaskQuickAdd, {
      requested: true,
      onRequested: onRequestedDelayed,
      onCreated: vi.fn(),
      startStatus: null,
    }));
    expect(onRequestedDelayed).toHaveBeenCalledTimes(1);

    state.locked = true;
    await screen.rerender(h(TaskQuickAdd, {
      requested: true,
      onRequested: onRequestedDelayed,
      onCreated: vi.fn(),
      startStatus: null,
    }));

    state.locked = false;
    state.authorizedRoles = ['coordinator'];
    state.chapterRoles = ['coordinator'];
    await screen.rerender(h(TaskQuickAdd, {
      requested: true,
      onRequested: onRequestedDelayed,
      onCreated: vi.fn(),
      startStatus: 'to_do',
    }));
    expect(screen.container.querySelector('[data-testid="task-quick-add-open"]')).toBeNull();

    // 3. Same-selection happy path: staff stays eligible while board settles -> sheet opens.
    await screen.unmount();
    state.authorizedRoles = ['steward'];
    state.chapterRoles = ['steward'];
    let happyRequested = true;
    const onHappyRequested = vi.fn(() => { happyRequested = false; });
    screen = await render(h(TaskQuickAdd, {
      requested: happyRequested,
      onRequested: onHappyRequested,
      onCreated: vi.fn(),
      startStatus: null,
    }));
    expect(onHappyRequested).toHaveBeenCalledTimes(1);
    expect(screen.container.querySelector('[data-testid="task-quick-add-open"]')).toBeNull();

    await screen.rerender(h(TaskQuickAdd, {
      requested: happyRequested,
      onRequested: onHappyRequested,
      onCreated: vi.fn(),
      startStatus: 'in_progress',
    }));
    expect(screen.container.querySelector('[data-testid="task-quick-add-open"]')).not.toBeNull();
  });

  it('opens Meeting and Log a call sheets in place from the pre-iOS 26 in-page + chooser in English and Spanish and disables both when suppressed', async () => {
    state.pathname = '/home';
    state.authorizedRoles = ['coordinator'];
    state.chapterRoles = ['coordinator'];
    state.registerTaskHandler = false;

    const sheetCases: ReadonlyArray<['en' | 'es', string, string, string]> = [
      ['en', 'Add', 'Schedule a meeting', 'Log a call'],
      ['es', 'Agregar', 'Programar una reunión', 'Registrar una llamada'],
    ];
    for (const [language, addLabel, meetingTitle, callTitle] of sheetCases) {
      state.language = language;
      screen = await render(h(PreIos26Host, { publishStrip: false }));
      expect(screen.container.querySelector('[data-bottom-accessory]')).toBeNull();
      expect(screen.container.querySelector('[data-testid="ios-in-page-strip-row"]')).not.toBeNull();

      await press(getExposed(screen.container, addLabel));
      const meetingChoice = screen.container.querySelector('[data-testid="plus-choice-meeting"]');
      expect(meetingChoice).not.toBeNull();
      await press(meetingChoice!);
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      const meetingSheet = screen.container.querySelector('[data-testid="schedule-meeting-sheet"]');
      expect(meetingSheet?.textContent).toContain(meetingTitle);
      await press(getExposed(screen.container, 'Close schedule-meeting-sheet'));
      expect(screen.container.querySelector('[data-testid="schedule-meeting-sheet"]')).toBeNull();

      await press(getExposed(screen.container, addLabel));
      const callChoice = screen.container.querySelector('[data-testid="plus-choice-call"]');
      expect(callChoice).not.toBeNull();
      await press(callChoice!);
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      const callSheet = screen.container.querySelector('[data-testid="log-call-sheet"]');
      expect(callSheet?.textContent).toContain(callTitle);
      await press(getExposed(screen.container, 'Close log-call-sheet'));
      expect(screen.container.querySelector('[data-testid="log-call-sheet"]')).toBeNull();

      await screen.unmount();
      screen = null;
    }

    // Suppressed dock or pushed-from-case disables both sheets and withdraws their handlers on pre-iOS 26.
    state.language = 'en';
    screen = await render(h(PreIos26Host, { publishStrip: false }));
    expect(plusChoiceHandler('meeting')).not.toBeNull();
    expect(plusChoiceHandler('call')).not.toBeNull();
    expect(plusChoiceHandler('reminder')).not.toBeNull();

    state.pushedFromCase = true;
    await screen.rerender(h(PreIos26Host, { publishStrip: false }));
    expect(plusChoiceHandler('meeting')).toBeNull();
    expect(plusChoiceHandler('call')).toBeNull();
    expect(plusChoiceHandler('reminder')).toBeNull();

    state.pushedFromCase = false;
    state.hidden = true;
    await screen.rerender(h(PreIos26Host, { publishStrip: false }));
    expect(plusChoiceHandler('meeting')).toBeNull();
    expect(plusChoiceHandler('call')).toBeNull();
    expect(plusChoiceHandler('reminder')).toBeNull();
  });

  it('keeps iOS 26 on NativeTabs.BottomAccessory without the pre-iOS 26 in-page row', async () => {
    Platform.Version = 26;
    screen = await render(h(PreIos26Host, { publishStrip: true }));
    expect(screen.container.querySelector('[data-bottom-accessory]')).not.toBeNull();
    expect(screen.container.querySelector('[data-testid="ios-in-page-strip-row"]')).toBeNull();
    expect(state.nativeMenuRendered).toBeGreaterThan(0);
    await act(async () => undefined);
  });
});
