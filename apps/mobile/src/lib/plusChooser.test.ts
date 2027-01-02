// @vitest-environment jsdom
import { act, createContext, createElement, useContext, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import TabLayout from '../../app/(tabs)/_layout';
import { PlusChooser } from '../components/PlusChooser';
import { usePlusChooser, type PlusChoice } from '../features/usePlusChooser';
import type { useApp } from '../state/AppProvider';
import { exposedNames, getExposed, Platform, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import { nativeUiSpanish } from './nativeUiCopy';
import {
  PLUS_CHOICE_ORDER,
  PLUS_CHOICE_WORDS,
  PLUS_FEEDBACK_CHOICE,
  plusChoiceHandler,
  plusChoiceSection,
  plusChoicesFor,
  plusTabFor,
  registerPlusChoiceHandler,
  usePlusChoiceHandler,
  type PlusChoiceKey,
  type PlusTab,
} from './plusChooser';
import { usePublishWorkStrip } from './tabBarAction';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const every = new Set<PlusChoiceKey>(PLUS_CHOICE_ORDER);
const keys = (list: { key: PlusChoiceKey }[]) => list.map((choice) => choice.key);

// #13762: + fans out the things to add.
describe('which choices + shows, nearest the thumb first', () => {
  it("puts the screen's usual add first and marks it", () => {
    expect(plusChoicesFor('campaign', every)[0]).toEqual({ key: 'checkin', usual: true });
    expect(plusChoicesFor('work', every)[0]).toEqual({ key: 'task', usual: true });
    expect(keys(plusChoicesFor('home', every))).toEqual(['task', 'meeting', 'reminder', 'call', 'issue', 'case', 'message']);
    expect(plusChoicesFor('work', every).filter((choice) => choice.usual)).toHaveLength(1);
  });

  it('keeps the record order on Home, which has no usual add, and offers Check in only on Pulse', () => {
    expect(plusChoicesFor('home', every)).toEqual(['task', 'meeting', 'reminder', 'call', 'issue', 'case', 'message'].map((key) => ({ key, usual: false })));
    expect(keys(plusChoicesFor('work', every))).not.toContain('checkin');
    expect(keys(plusChoicesFor('campaign', every))).toEqual(['checkin', 'task', 'meeting', 'reminder', 'call', 'issue', 'case', 'message']);
  });

  it('shows only what the person may make, and no + when that is nothing', () => {
    const member = new Set<PlusChoiceKey>(['message']);
    expect(plusChoicesFor('work', member)).toEqual([{ key: 'message', usual: false }]);
    expect(keys(plusChoicesFor('home', member))).not.toContain('call');
    expect(keys(plusChoicesFor('home', member))).not.toContain('meeting');
    expect(plusChoicesFor('home', new Set())).toEqual([]);
    // A staff briefing hat has no composer: Messages then offers Task, unmarked.
    expect(plusChoicesFor('home', new Set<PlusChoiceKey>(['task']))).toEqual([{ key: 'task', usual: false }]);
  });

  it('names the tab in front and no tab for a pushed screen', () => {
    expect(plusTabFor('/campaign')).toBe('campaign');
    // Messages is a pushed screen here, so it has no + of its own.
    expect(plusTabFor('/messages')).toBeNull();
    expect(plusTabFor('/work/')).toBe('work');
    expect(plusTabFor('/conversation/1')).toBeNull();
    expect(plusTabFor(null)).toBeNull();
  });

  // #13905 area 2: App feedback is its own group, last on every tab.
  it('puts App feedback last on every tab, after the usual add and the rest, and never marks it', () => {
    const withFeedback = new Set<PlusChoiceKey>([...PLUS_CHOICE_ORDER, PLUS_FEEDBACK_CHOICE]);
    const tabs: PlusTab[] = ['home', 'home', 'campaign', 'work'];
    for (const tab of tabs) {
      const shown = plusChoicesFor(tab, withFeedback);
      expect(shown.at(-1)).toEqual({ key: 'feedback', usual: false });
      expect(keys(shown).slice(0, -1)).toEqual(keys(plusChoicesFor(tab, every)));
    }
    expect(plusChoicesFor('campaign', withFeedback)).toHaveLength(9);
    expect(plusChoicesFor('home', new Set<PlusChoiceKey>(['feedback']))).toEqual([{ key: 'feedback', usual: false }]);
    expect(PLUS_CHOICE_ORDER).not.toContain('feedback');
    expect(plusChoiceSection('feedback')).toBe('feedback');
    expect(PLUS_CHOICE_ORDER.map(plusChoiceSection)).toEqual(PLUS_CHOICE_ORDER.map(() => 'add'));
  });

  it('draws a thin line between the things to add and App feedback in the column, and nowhere else', async () => {
    setPlatform('android');
    const column = [
      { key: 'message', usual: true, label: 'Message', icon: 'chatbubble-outline', systemImage: 'message', section: 'add' },
      { key: 'task', usual: false, label: 'Task', icon: 'checkbox-outline', systemImage: 'checklist', section: 'add' },
      { key: 'feedback', usual: false, label: 'App feedback', icon: 'chatbox-ellipses-outline', systemImage: 'exclamationmark.bubble', section: 'feedback' },
    ] satisfies PlusChoice[];
    const shown = await render(createElement(PlusChooser, { choices: column, onChoose: () => undefined, inPage: true }));
    await press(getExposed(shown.container, 'Add'));
    const order = [...shown.container.querySelectorAll('[data-testid^="plus-choice-"]')].map((node) => node.getAttribute('data-testid'));
    expect(order).toEqual(['plus-choice-feedback', 'plus-choice-divider', 'plus-choice-task', 'plus-choice-message']);
    await shown.unmount();
    setPlatform('ios');
  });

  it('has Spanish for every choice', () => {
    for (const word of Object.values(PLUS_CHOICE_WORDS)) expect(nativeUiSpanish[word]).toBeTruthy();
    expect(nativeUiSpanish['Usual here']).toBe('Lo habitual aquí');
  });
});

describe('a page taking a choice in place', () => {
  it('answers with the newest registration, and the one under it again when it goes', () => {
    const first = vi.fn();
    const second = vi.fn();
    const withdrawFirst = registerPlusChoiceHandler('message', first);
    const withdrawSecond = registerPlusChoiceHandler('message', second);
    plusChoiceHandler('message')!();
    expect(second).toHaveBeenCalledTimes(1);
    withdrawSecond();
    plusChoiceHandler('message')!();
    expect(first).toHaveBeenCalledTimes(1);
    withdrawFirst();
    withdrawFirst();
    expect(plusChoiceHandler('message')).toBeNull();
    expect(plusChoiceHandler('task')).toBeNull();
  });
});

// #13600: a case pushes a second Messages tab host over the first.
describe('two Messages tab hosts at once', () => {
  let root: Root | null = null;
  afterEach(() => { act(() => root?.unmount()); root = null; });

  function Host({ focused, onPress }: { focused: boolean; onPress: () => void }) {
    usePlusChoiceHandler('message', focused ? onPress : null);
    return null;
  }

  function render(hosts: { key: string; focused: boolean; onPress: () => void }[]) {
    root ??= createRoot(document.createElement('div'));
    act(() => root!.render(createElement('div', null, hosts.map(({ key, ...props }) => createElement(Host, { key, ...props })))));
  }

  it('takes Message in the focused host, and in the first again after the pushed one goes back', () => {
    const firstPress = vi.fn();
    const pushedPress = vi.fn();
    render([{ key: 'first', focused: true, onPress: firstPress }]);
    render([
      { key: 'first', focused: false, onPress: firstPress },
      { key: 'pushed', focused: true, onPress: pushedPress },
    ]);
    plusChoiceHandler('message')!();
    expect(pushedPress).toHaveBeenCalledTimes(1);
    expect(firstPress).not.toHaveBeenCalled();
    render([{ key: 'first', focused: true, onPress: firstPress }]);
    plusChoiceHandler('message')!();
    expect(firstPress).toHaveBeenCalledTimes(1);
    render([{ key: 'first', focused: false, onPress: firstPress }]);
    expect(plusChoiceHandler('message')).toBeNull();
  });
});

// The UIKit host mounts both accessory placements. Keep the real chooser
// and tab layout mounted and let only the platform stub send menu events.
const placement = createContext<'regular' | 'inline'>('regular');
const slots = { regular: true, inline: true };
const choice = { key: 'task', usual: true, label: 'Task', icon: 'checkbox-outline', systemImage: 'checklist' } satisfies PlusChoice;
const workStrip = createElement('button', null, 'Filter work');

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', async () => ({
  SafeAreaInsetsContext: (await import('react')).createContext(null),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
const navigate = vi.hoisted(() => vi.fn<(destination: unknown) => void>());
const pathname = vi.hoisted(() => ({ current: '/work' }));
vi.mock('expo-router', () => {
  const host = { key: 'work-tabs', name: '(tabs)' };
  return {
    usePathname: () => pathname.current, useRouter: () => ({ navigate }),
    useNavigation: () => ({ getState: () => ({ routes: [host] }) }),
    useRoute: () => host,
  };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => useContext(ChooserAppContext) }));
vi.mock('../data/useChannels', () => ({ useChannelStore: () => ({
  subscribe: () => () => {}, getVersion: () => 0, channels: () => [], status: () => 'idle',
}) }));
vi.mock('./screenReader', () => ({ useScreenReader: () => false }));
vi.mock('./reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../services/haptics', () => ({ haptics: { select: () => Promise.resolve() } }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string }; access_token?: string } | null) => ({
    userId: session?.user?.id && session.access_token ? session.user.id : null,
    isCurrent: async () => Boolean(session?.user?.id && session.access_token),
  }),
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../../modules/plus-menu/src/PlusMenuButton', () => ({
  PlusMenuButton: ({ onMenuOpenChange }: { onMenuOpenChange: (event: { nativeEvent: { open: boolean } }) => void }) =>
    createElement('div', null,
      createElement('button', { onClick: () => onMenuOpenChange({ nativeEvent: { open: true } }) }, 'Report open'),
      createElement('button', { onClick: () => onMenuOpenChange({ nativeEvent: { open: false } }) }, 'Report closed')),
}));
vi.mock('expo-router/unstable-native-tabs', () => {
  type HostProps = { children?: ReactNode };
  const Host = ({ children }: HostProps) => createElement('div', null, children);
  const BottomAccessory = ({ children }: HostProps) => createElement('div', null,
    slots.regular && createElement(placement.Provider, { value: 'regular' }, createElement('section', { id: 'regular' }, children)),
    slots.inline && createElement(placement.Provider, { value: 'inline' }, createElement('section', { id: 'inline' }, children)));
  return { NativeTabs: Object.assign(Host, {
    BottomAccessory: Object.assign(BottomAccessory, { usePlacement: () => useContext(placement) }),
    Trigger: Object.assign(() => null, { Icon: () => null, Label: () => null, Badge: () => null }),
  }) };
});

describe('native Add chooser teardown (ledger 1818)', () => {
  let screen: Rendered | undefined;
  const previousVersion = Platform.Version;

  beforeEach(() => {
    setPlatform('ios');
    Platform.Version = 26;
    pathname.current = '/work';
    slots.regular = slots.inline = true;
  });
  afterEach(async () => {
    await screen?.unmount();
    screen = undefined;
    Platform.Version = previousVersion;
  });

  function WorkTabs() {
    usePublishWorkStrip(workStrip);
    return createElement(ChooserAppContext.Provider, { value: coordinator }, createElement(TabLayout));
  }

  it('restores the Work strip when the open chooser unmounts', async () => {
    screen = await render(createElement(WorkTabs));
    expect(exposedNames(screen.container)).toContain('Filter work');
    await press(getExposed(screen.container.querySelector('#inline')!, 'Report open'));
    expect(exposedNames(screen.container)).not.toContain('Filter work');

    slots.inline = false;
    await screen.rerender(createElement(WorkTabs));
    expect(exposedNames(screen.container)).toContain('Filter work');
  });

  it('keeps the Work strip hidden when only the inactive twin unmounts', async () => {
    screen = await render(createElement(WorkTabs));
    await press(getExposed(screen.container.querySelector('#regular')!, 'Report open'));
    expect(exposedNames(screen.container)).not.toContain('Filter work');

    slots.inline = false;
    await screen.rerender(createElement(WorkTabs));
    expect(exposedNames(screen.container)).not.toContain('Filter work');
    await press(getExposed(screen.container, 'Report closed'));
    expect(exposedNames(screen.container)).toContain('Filter work');
  });

  it('does not report closed again after ordinary dismissal', async () => {
    const onOpenChange = vi.fn<(open: boolean) => void>();
    screen = await render(createElement(PlusChooser, { choices: [choice], onChoose: () => undefined, onOpenChange }));
    await press(getExposed(screen.container, 'Report open'));
    await press(getExposed(screen.container, 'Report closed'));
    await screen.rerender(null);

    expect(onOpenChange.mock.calls).toEqual([[true], [false]]);
  });
});

type App = ReturnType<typeof useApp>;
type ChooserApp = Pick<App, 'mode' | 'sessionRestricted' | 'locked' | 'privacyCovered' | 'sampleHat'
  | 'chosenStaffRole' | 'authorizedRoles' | 'chapterRoles' | 'organizationRoles' | 'organizationID'> & {
  session: { user: { id: string } } | null;
  dashboard: { member: { chapterID: string | null } } | null;
  chapterMemberships: Pick<App['chapterMemberships'][number], 'chapterID' | 'organizationID' | 'selected'>[];
};

const member: ChooserApp = {
  mode: 'authenticated',
  session: { user: { id: 'member-a' } },
  sessionRestricted: false,
  locked: false,
  privacyCovered: false,
  dashboard: { member: { chapterID: 'chapter-a' } },
  sampleHat: null,
  chosenStaffRole: null,
  authorizedRoles: [],
  chapterRoles: [],
  organizationRoles: [],
  organizationID: 'org-a',
  chapterMemberships: [{ organizationID: 'org-a', chapterID: 'chapter-a', selected: true }],
};
const coordinator: ChooserApp = { ...member, authorizedRoles: ['coordinator'], chapterRoles: ['coordinator'] };
const ChooserAppContext = createContext<ChooserApp>(member);

// Stand in for the menu's buttons, leaving the real scope checks and chooser
// dispatch in the mounted hook.
function ChooserProbe({ tab, onTask = null }: { tab: PlusTab; onTask?: (() => void) | null }) {
  usePlusChoiceHandler('task', onTask);
  const { choices, choose } = usePlusChooser(tab);
  return createElement('div', null, choices.map(({ key, label }) => (
    createElement('button', { key, onClick: () => choose(key) }, label)
  )));
}

describe('the mounted + chooser', () => {
  let screen: Rendered | undefined;
  afterEach(async () => {
    await screen?.unmount();
    screen = undefined;
    navigate.mockClear();
  });

  async function mount(app: ChooserApp, tab: PlusTab, onTask?: () => void) {
    screen = await render(createElement(ChooserAppContext.Provider, { value: app },
      createElement(ChooserProbe, { tab, onTask })));
    return screen;
  }

  it.each([
    { name: 'allows only Message, and Guide, to the worker', app: member, choices: ['Message', 'Ask the Guide'] },
    { name: 'allows Task, Meeting and Log a call with no Message on the campaign lead briefing', app: coordinator, choices: ['Task', 'Meeting', 'Log a call', 'Ask the Guide'] },
    { name: 'allows neither choice on the SAMPLE committee member briefing without campaign scope', app: { ...member, sampleHat: 'steward' }, choices: ['Ask the Guide'] },
    { name: 'hides Message in a restricted worker session', app: { ...member, sessionRestricted: true }, choices: [] },
    { name: 'hides Task, Meeting and Log a call in a restricted staff session', app: { ...coordinator, sessionRestricted: true }, choices: [] },
    { name: 'hides both when signed out', app: { ...member, mode: 'signedOut', session: null }, choices: [] },
    { name: 'hides both while MFA is required', app: { ...member, mode: 'mfaRequired' }, choices: [] },
    { name: 'hides Task, Meeting and Log a call while locked', app: { ...coordinator, locked: true }, choices: [] },
    { name: 'hides Task, Meeting and Log a call under the privacy cover', app: { ...coordinator, privacyCovered: true }, choices: [] },
    { name: 'hides Task, Meeting and Log a call without a campaign', app: { ...coordinator, dashboard: { member: { chapterID: null } } }, choices: ['Ask the Guide'] },
    { name: 'hides Task, Meeting and Log a call when the selected membership is for another campaign', app: {
      ...coordinator, chapterMemberships: [{ organizationID: 'org-a', chapterID: 'chapter-b', selected: true }],
    }, choices: ['Ask the Guide'] },
    { name: 'hides Meeting and Log a call when committee member and campaign lead have no single staff hat pick (stays worker)', app: {
      ...coordinator, authorizedRoles: ['steward', 'coordinator'], chapterRoles: ['steward', 'coordinator'],
    }, choices: ['Message', 'Ask the Guide'] },
    { name: 'hides Meeting and Log a call when no campaign membership is selected', app: {
      ...coordinator, chapterMemberships: [{ organizationID: 'org-a', chapterID: 'chapter-a', selected: false }],
    }, choices: ['Ask the Guide'] },
    { name: 'hides Meeting and Log a call when the only selected membership belongs to another organization', app: {
      ...coordinator, chapterMemberships: [{ organizationID: 'org-other', chapterID: 'chapter-a', selected: true }],
    }, choices: ['Ask the Guide'] },
    { name: 'hides Meeting and Log a call when session user is absent', app: {
      ...coordinator, session: null,
    }, choices: ['Ask the Guide'] },
  ] satisfies { name: string; app: ChooserApp; choices: string[] }[])('$name', async ({ app, choices }) => {
    const { container } = await mount(app, 'home');
    expect(exposedNames(container)).toEqual(choices);
  });

  const routeCases = [
    { app: coordinator, tab: 'campaign', label: 'Task', destination: { pathname: '/work', params: { add: 'task' } } },
    { app: member, tab: 'work', label: 'Message', destination: { pathname: '/messages', params: { compose: 'steward' } } },
  ] satisfies {
    app: ChooserApp;
    tab: PlusTab;
    label: string;
    destination: { pathname: string; params: Record<string, string> };
  }[];

  it.each(routeCases)('routes $label once from $tab when no page handles it in place', async ({ app, tab, label, destination }) => {
    const { container } = await mount(app, tab);
    await press(getExposed(container, label));
    expect(navigate.mock.calls).toStrictEqual([[destination]]);
  });

  it('opens Task once in the current Work page without navigating', async () => {
    const openTask = vi.fn();
    const { container } = await mount(coordinator, 'work', openTask);
    await press(getExposed(container, 'Task'));
    expect(openTask).toHaveBeenCalledExactlyOnceWith();
    expect(navigate).not.toHaveBeenCalled();
  });
});
