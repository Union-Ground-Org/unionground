import * as React from 'react';
import { StackRouter } from 'expo-router/build/react-navigation/routers/StackRouter';
import { TabRouter } from 'expo-router/build/react-navigation/routers/TabRouter';
import type { NavigationState, PartialState } from 'expo-router/build/react-navigation/routers/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endHatSwitchCover, hatSwitchArrived, readHatSwitchCover } from '../lib/hatSwitchCover';
import type { HatKey } from '../lib/hatFunctions';
import type { PreviewHatKey } from '../data/preview';

// Offline execution of the real switcher. Native animation/rendering boundaries
// are replaced; this does not establish an iOS accessibility-tree observation.
const host = vi.hoisted(() => ({
  slots: [] as unknown[], cursor: 0, mode: 'sample' as 'sample' | 'preview' | 'live', compact: false,
  activeHat: 'steward' as HatKey, os: 'ios' as 'ios' | 'android', fontScale: 1,
  memberLanguage: 'en' as 'en' | 'es', pathname: '/home',
  switchSampleHat: vi.fn<(key: HatKey) => Promise<boolean>>(),
  reset: vi.fn<(state: PartialState<NavigationState>) => void>(),
  dismissAll: vi.fn<() => void>(),
  holdDemoPill: vi.fn<(active: boolean) => void>(),
}));
vi.mock('react', async (original) => ({
  ...await original<typeof React>(),
  useState: <T,>(initial: T) => {
    const index = host.cursor++;
    if (!(index in host.slots)) host.slots[index] = initial;
    return [host.slots[index] as T, (next: T | ((value: T) => T)) => {
      host.slots[index] = typeof next === 'function' ? (next as (value: T) => T)(host.slots[index] as T) : next;
    }];
  },
  useRef: <T,>(initial: T) => {
    const index = host.cursor++;
    if (!(index in host.slots)) host.slots[index] = { current: initial };
    return host.slots[index] as { current: T };
  },
  useCallback: <T,>(callback: T) => callback,
  useEffect: () => undefined,
  useSyncExternalStore: <T,>(_subscribe: unknown, getSnapshot: () => T) => getSnapshot(),
}));
vi.mock('react-native', () => {
  class Value {
    constructor(public value: number) {}
    setValue(value: number) { this.value = value; }
    interpolate(config: { inputRange: [number, number]; outputRange: [number, number] | [string, string] }) {
      const [from, to] = config.inputRange;
      const [start, end] = config.outputRange;
      if (typeof start !== 'number' || typeof end !== 'number') return start;
      const progress = Math.min(1, Math.max(0, (this.value - from) / (to - from)));
      return start + (end - start) * progress;
    }
    stopAnimation() {}
  }
  const valueOf = (input: number | Value) => typeof input === 'number' ? input : input.value;
  return {
    Animated: {
      Value, View: 'Animated.View',
      subtract: (left: number | Value, right: number | Value) => valueOf(left) - valueOf(right),
      multiply: (left: number | Value, right: number | Value) => valueOf(left) * valueOf(right),
    },
    BackHandler: { addEventListener: () => ({ remove: () => undefined }) },
    Easing: {}, Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
    StyleSheet: { create: <T,>(styles: T) => styles, absoluteFill: {}, hairlineWidth: 1 },
    Platform: { get OS() { return host.os; } },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: host.fontScale }),
  };
});
vi.mock('expo-router', () => ({
  usePathname: () => host.pathname,
  useRouter: () => ({ canDismiss: () => true, dismissAll: host.dismissAll }),
  useNavigationContainerRef: () => ({ reset: host.reset }),
}));
// Named because the pinned Semgrep parser rejects an inline import type as a
// generic argument in original<typeof import(...)>().
type ReadingRegionsModule = typeof import('../lib/readingRegions');
vi.mock('../lib/readingRegions', async (original) => ({
  ...await original<ReadingRegionsModule>(),
  useReadingRegions: () => null,
  useSideTabs: () => false,
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../lib/hatSwitcher', () => ({ useHatSwitcherRequests: () => 0 }));
// The real store, with the switcher's hold recorded (effects do not run here).
type TrailingControlModule = typeof import('../lib/trailingControl');
vi.mock('../lib/trailingControl', async (original) => ({
  ...await original<TrailingControlModule>(),
  useHoldDemoPill: (active: boolean) => host.holdDemoPill(active),
}));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/reduceTransparency', () => ({ useReduceTransparency: () => true }));
vi.mock('../services/haptics', () => ({ haptics: { select: () => undefined } }));
vi.mock('../services/demoRoleTip', () => ({ demoRoleTip: { markSeen: async () => undefined }, useDemoRoleTip: () => 'seen' })); // the one-time tip stays out of these trees
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    mode: host.mode,
    memberLanguage: host.memberLanguage,
    sampleHat: host.mode === 'sample' ? host.activeHat : null,
    switchPreviewHat: () => undefined, switchSampleHat: host.switchSampleHat,
  }),
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('./ShineBorder', () => ({ ShineBorder: 'ShineBorder' }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: 'FrostedCapsule' }));
vi.mock('./ui', () => ({ Body: 'Body' }));
vi.mock('./Text', () => ({ Text: 'Text', TextInput: 'TextInput' })); // the app's Text, as the react-native stand-in draws it (#8928)

const { HatSwitcher } = await import('./HatSwitcher');
const { homeScrollOffset, resetHomeScrollOffset, setDockSuppressed, syncHomeAwayFromTop, syncHomeDrawerReveal } = await import('../lib/chrome');
const { SAMPLE_HATS } = await import('../services/sampleSession');
type Element = React.ReactElement<{
  ref?: { current: unknown }; contentContainerStyle?: { paddingBottom: number };
  onLayout?: (event: { nativeEvent: { layout: { y: number; height: number } } }) => void;
  onContentSizeChange?: (width: number, height: number) => void;
  onScroll?: (event: { nativeEvent: { contentOffset: { y: number } } }) => void;
  children?: React.ReactNode; accessible?: boolean; accessibilityRole?: string;
  accessibilityElementsHidden?: boolean; pointerEvents?: string; style?: { opacity?: number };
  accessibilityLabel?: string; accessibilityHint?: string;
  accessibilityState?: { expanded?: boolean; selected?: boolean; disabled?: boolean };
  disabled?: boolean; accessibilityViewIsModal?: boolean; onPress?: () => void; onAccessibilityTap?: () => void;
  adjustsFontSizeToFit?: boolean; maxFontSizeMultiplier?: number; minimumFontScale?: number; numberOfLines?: number; allowFontScaling?: boolean;
}>;
function elements(node: React.ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!React.isValidElement(node)) return [];
  const element = node as Element;
  return [element, ...elements(element.props.children)];
}
function render(pathname = host.compact ? '/account' : '/home') {
  host.cursor = 0;
  host.pathname = pathname;
  return elements(HatSwitcher({ scrollsWithHome: pathname === '/home' }));
}
function labelled(tree: Element[], label: string) {
  const element = tree.find(node => node.props.accessibilityLabel === label);
  if (!element) throw new Error(`Missing control: ${label}`);
  return element;
}
beforeEach(() => {
  resetHomeScrollOffset();
  syncHomeDrawerReveal(0);
  setDockSuppressed(false);
  host.slots = []; host.cursor = 0; host.mode = 'sample'; host.compact = false;
  host.memberLanguage = 'en';
  host.activeHat = 'steward'; host.os = 'ios'; host.fontScale = 1;
  host.switchSampleHat.mockReset().mockImplementation(async (key) => { const switched = host.activeHat !== key; host.activeHat = key; return switched; });
  host.holdDemoPill.mockReset();
  host.reset.mockReset();
  host.dismissAll.mockReset();
  vi.stubGlobal('React', React);
});

describe('role menu opening with measured rows', () => {
  // Text-size effects enter through native row measurements, not estimated
  // font metrics. The opening algorithm must handle either measured layout.
  const cases = [
    // Seven roles in this edition's demo roster (Organizer second).
    { size: 'default', heights: [64, 70, 82, 64, 64, 100, 70], viewport: 350 },
    { size: 'largest', heights: [88, 120, 132, 96, 96, 164, 128], viewport: 274 },
  ];
  for (const scenario of cases) {
    it.each(SAMPLE_HATS)(`opens $label on a row boundary at ${scenario.size} text`, (hat) => {
      host.activeHat = hat.key;
      labelled(render(), `Demo, switch role, ${hat.label}`).props.onPress!();
      let opened = render();
      const list = opened.find(node => node.type === 'ScrollView')!;
      const scrollTo = vi.fn<(options: { y: number; animated: boolean }) => void>();
      list.props.ref!.current = { scrollTo, flashScrollIndicators: vi.fn() };
      const content = scenario.heights.reduce((sum, height) => sum + height, 0);
      list.props.onLayout!({ nativeEvent: { layout: { y: 0, height: scenario.viewport } } });
      list.props.onContentSizeChange!(320, content);
      let top = 0;
      const tops = scenario.heights.map((height) => {
        const y = top;
        top += height;
        return y;
      });
      // Native measurements can arrive with the selected last role first.
      const order = scenario.size === 'largest' ? [6, 2, 0, 5, 1, 4, 3] : [0, 1, 2, 3, 4, 5, 6];
      for (const index of order) {
        labelled(opened, SAMPLE_HATS[index]!.label).props.onLayout!({ nativeEvent: { layout: { y: tops[index]!, height: scenario.heights[index]! } } });
      }
      opened = render();
      const padding = opened.find(node => node.type === 'ScrollView')!.props.contentContainerStyle?.paddingBottom ?? 0;
      if (padding > 0) expect(scrollTo, 'wait for native trailing-space layout').not.toHaveBeenCalled();
      list.props.onContentSizeChange!(320, content + padding);
      const offset = scrollTo.mock.lastCall?.[0].y ?? 0;
      expect(tops, 'opening must not cut the first visible role').toContain(offset);
      const index = SAMPLE_HATS.findIndex(item => item.key === hat.key);
      expect(offset).toBeLessThanOrEqual(tops[index]!);
      expect(tops[index]! + scenario.heights[index]!).toBeLessThanOrEqual(offset + scenario.viewport);
      expect(offset).toBeLessThanOrEqual(content + padding - scenario.viewport);
      if (hat.key === 'vp') expect(offset).toBe(scenario.size === 'largest' ? 696 : 216);
      // Scrolling still updates both hidden-role cues independently.
      list.props.onScroll!({ nativeEvent: { contentOffset: { y: 0 } } });
      expect(render().some(node => node.props.children === 'More above')).toBe(false);
      expect(render().some(node => typeof node.type === 'function' && node.type.name === 'FoldHint')).toBe(true);
      list.props.onScroll!({ nativeEvent: { contentOffset: { y: content + padding - scenario.viewport } } });
      expect(render().some(node => node.props.children === 'More above')).toBe(true);
      expect(render().some(node => typeof node.type === 'function' && node.type.name === 'FoldHint')).toBe(false);
    });
  }
});
afterEach(() => {
  endHatSwitchCover();
  vi.unstubAllGlobals();
});

// BUG-UG-NATIVE-DEMO-ENTRY-RESTORED-20261107: a live SAMPLE persona
// session carries the hat switcher again, over every role the server mints.
// Removing the native accessibility activation or exposing the decoration
// instead of the button breaks these cases, even while touch still works.
describe('SAMPLE demo hat switch accessibility', () => {
  it('uses Spanish for the role pill, choices, switch hint, and dismiss action', () => {
    host.memberLanguage = 'es';
    const closed = render();
    const trigger = labelled(closed, 'Demostración, cambiar de rol, Comité');
    expect(trigger.props.accessibilityHint).toBe('Abre el menú de roles de demostración');
    expect(closed.some(node => Array.isArray(node.props.children) && node.props.children.join('') === 'DEMO · Comité')).toBe(true);
    trigger.props.onPress!();
    const opened = render();
    expect(labelled(opened, 'Cambiar de rol')).toBeDefined();
    expect(labelled(opened, 'Cerrar el menú de roles')).toBeDefined();
    const steward = labelled(opened, 'Comité');
    expect(steward.props.accessibilityState?.selected).toBe(true);
    expect(steward.props.accessibilityHint).toBe('Cambia el rol de demostración a Comité. Solicitudes de trabajadores, gestión de asuntos y horas de atención');
    expect(elements(steward).some(node => node.props.children === 'Comité')).toBe(true);
  });

  it('keeps the campaign chair switcher available off Home while Home still owns drawer and scroll state', () => {
    host.activeHat = 'vp';
    const label = 'Demo, switch role, Campaign chair';
    const visibility = (tree: Element[]) => {
      const trigger = labelled(tree, label);
      const animated = tree.find(node => node.type === 'Animated.View' && elements(node).includes(trigger));
      const anchor = tree.find(node => node.type === 'View' && node.props.children === animated);
      return {
        opacity: animated?.props.style?.opacity,
        pointerEvents: anchor?.props.pointerEvents,
        accessibilityHidden: Boolean(anchor?.props.accessibilityElementsHidden || animated?.props.accessibilityElementsHidden),
      };
    };
    const visible = { opacity: 1, pointerEvents: 'box-none', accessibilityHidden: false };

    expect(visibility(render('/home'))).toEqual(visible);
    homeScrollOffset.setValue(180);
    syncHomeAwayFromTop(180);
    syncHomeDrawerReveal(1);
    setDockSuppressed(true);
    const hidden = { opacity: 0, pointerEvents: 'none', accessibilityHidden: true };
    expect(visibility(render('/home'))).toEqual(hidden);
    // The shell can select a route before the retained Home scene publishes
    // its blur cleanup. Non-Home routes must be independent of either value.
    expect.soft(visibility(render('/feature/chapter-invitations'))).toEqual(visible);
    expect(visibility(render('/home'))).toEqual(hidden);
    // The dock can already be back while a Home animation value is still
    // present. Work must paint its pill even in that state.
    setDockSuppressed(false);
    expect.soft(visibility(render('/work'))).toEqual(visible);

    syncHomeDrawerReveal(0);
    expect(visibility(render('/work'))).toEqual(visible);
    expect(visibility(render('/home'))).toEqual(hidden);
  });

  it('opens the role choices through accessibility and touch in either placement', () => {
    host.mode = 'sample';
    const label = 'Demo, switch role, Committee';
    const activations: readonly ('onAccessibilityTap' | 'onPress')[] = ['onAccessibilityTap', 'onPress'];
    for (const compact of [false, true]) {
      host.compact = compact;
      for (const via of activations) {
        const closed = render();
        expect(closed.some(node => node.props.accessibilityLabel === 'Switch role')).toBe(false);
        const trigger = labelled(closed, label);
        expect(trigger.props).toMatchObject({ accessible: true, accessibilityRole: 'button', accessibilityState: { expanded: false } });
        expect(trigger.props[via]).toEqual(expect.any(Function));
        trigger.props[via]!();
        const opened = render();
        expect(labelled(opened, label).props.accessibilityState?.expanded).toBe(true);
        expect(opened.some(node => node.props.accessibilityViewIsModal)).toBe(true);
        // Buttons use an actionable native iOS trait; radio mapped to a cell.
        expect(labelled(opened, 'Switch role').props.accessibilityRole).toBeUndefined();
        const choices = SAMPLE_HATS.map(hat => labelled(opened, hat.label));
        expect(choices.map(node => node.props.accessibilityLabel)).toEqual([
          'Worker', 'Organizer', 'Committee', 'Campaign lead', 'Advisor', 'Admin', 'Campaign chair',
        ]);
        expect(choices.filter(node => node.props.accessibilityState?.selected).map(node => node.props.accessibilityLabel)).toEqual(['Committee']);
        labelled(opened, 'Close role menu').props.onPress!();
        expect(render().some(node => node.props.accessibilityLabel === 'Switch role')).toBe(false);
      }
    }
  });

  it.each(SAMPLE_HATS)('renders actionable, named options with $label selected', (active) => {
    host.activeHat = active.key;
    labelled(render(), `Demo, switch role, ${active.label}`).props.onPress!();
    const opened = render();
    for (const hat of SAMPLE_HATS) {
      expect(labelled(opened, hat.label).props).toMatchObject({
        accessible: true,
        accessibilityRole: 'button',
        accessibilityLabel: hat.label,
        accessibilityHint: `Switches the demo to ${hat.label}. ${hat.description}`,
        accessibilityState: { selected: hat.key === active.key, disabled: false },
        disabled: false,
        onPress: expect.any(Function),
      });
    }
  });

  // #12805 (motion-ios-015): the chosen role is selected as soon as it is
  // pressed, while the switch runs; the menu does not grow a status line.
  it('disables choices while switching, selects the chosen role at once and keeps it after success', async () => {
    let finish!: () => void;
    host.switchSampleHat.mockImplementationOnce((key) => new Promise<boolean>((resolve) => {
      finish = () => { host.activeHat = key; resolve(true); };
    }));
    labelled(render(), 'Demo, switch role, Committee').props.onPress!();
    labelled(render(), 'Worker').props.onPress!();
    expect(host.switchSampleHat).toHaveBeenCalledExactlyOnceWith('member');
    for (const hat of SAMPLE_HATS) {
      expect(labelled(render(), hat.label).props).toMatchObject({
        accessibilityRole: 'button', disabled: true,
        accessibilityState: { selected: hat.key === 'member', disabled: true },
      });
    }
    finish();
    await Promise.resolve();
    labelled(render(), 'Demo, switch role, Worker').props.onPress!();
    const reopened = render();
    expect(SAMPLE_HATS.filter(hat => labelled(reopened, hat.label).props.accessibilityState?.selected).map(hat => hat.label)).toEqual(['Worker']);
    expect(labelled(reopened, 'Worker').props.accessibilityState?.disabled).toBe(false);
  });

  // A case can push a second tab host for Messages. Exercise the selected
  // tab and Back with Expo's routers, not just the number of navigation calls.
  it.each<['ios' | 'android', 'en' | 'es', string, string[]]>([
    ['ios', 'en', 'work', ['issue/[id]']],
    ['ios', 'es', 'messages', ['conversation/[id]']],
    ['android', 'en', 'work', ['issue/[id]', '(tabs)', 'conversation/[id]']],
    ['android', 'es', 'pulse', []],
    ['ios', 'en', 'home', []],
    ['android', 'es', 'work', ['issue/[id]']],
  ])('opens the new Home from %s %s /%s without waiting for the cover limit', async (os, language, tab, pushed) => {
    host.os = os;
    host.memberLanguage = language;
    host.activeHat = 'member';
    const stack = StackRouter({});
    const options = { routeNames: ['(tabs)', 'issue/[id]', 'conversation/[id]'], routeParamList: {}, routeGetIdList: {} };
    const tabs = TabRouter({ initialRouteName: 'home', backBehavior: os === 'android' ? 'history' : 'initialRoute' });
    const tabOptions = { routeNames: ['home', 'messages', 'pulse', 'work'], routeParamList: {}, routeGetIdList: {} };
    let root = stack.getRehydratedState({
      routes: [{ name: '(tabs)', state: { routes: [{ name: tab }] } }, ...pushed.map(name => ({ name }))],
    }, options);
    host.dismissAll.mockImplementation(() => {
      const next = stack.getStateForAction(root, { type: 'POP_TO_TOP' }, options);
      if (next?.stale === false) root = next;
    });
    host.reset.mockImplementation(payload => {
      // The focused tabs do not own "(tabs)"; RESET bubbles to the app stack.
      if (!pushed.length) {
        const active = tabs.getRehydratedState({ routes: [{ name: tab }] }, tabOptions);
        expect(tabs.getStateForAction(active, { type: 'RESET', payload }, tabOptions)).toBeNull();
      }
      const next = stack.getStateForAction(root, { type: 'RESET', payload }, options);
      if (next) root = stack.getRehydratedState(next, options);
    });

    const from = pushed.at(-1)?.replace('[id]', 'example') ?? tab;
    labelled(render('/' + from), language === 'es' ? 'Demostración, cambiar de rol, Trabajador' : 'Demo, switch role, Worker').props.onPress!();
    labelled(render('/' + from), language === 'es' ? 'Comité' : 'Committee').props.onPress!();
    await Promise.resolve();
    expect(root.routes.map(route => route.name)).toEqual(['(tabs)']);
    const nested = root.routes[0]!.state!;
    const selected = tabs.getRehydratedState({ routes: nested.routes.map(({ name }) => ({ name })), index: nested.index ?? 0 }, tabOptions);
    const pathname = '/' + selected.routes[selected.index]!.name;
    expect(pathname).toBe('/home');
    expect(host.reset).toHaveBeenCalledOnce();
    expect(stack.getStateForAction(root, { type: 'GO_BACK' }, options)).toBeNull();
    expect(tabs.getStateForAction(selected, { type: 'GO_BACK' }, tabOptions)).toBeNull();
    expect(readHatSwitchCover()?.target).toBe('steward');
    expect(hatSwitchArrived('steward', { sampleHat: host.activeHat, pathname, dashboardReady: true, sessionCheckShowing: false })).toBe(true);
  });

  it('keeps the issue after failure and only resets on a successful retry', async () => {
    host.switchSampleHat.mockRejectedValueOnce(new Error('switch failed'));
    labelled(render('/issue/example'), 'Demo, switch role, Committee').props.onPress!();
    labelled(render('/issue/example'), 'Worker').props.onPress!();
    await Promise.resolve();
    expect(host.reset).not.toHaveBeenCalled();
    expect(readHatSwitchCover()).toBeNull();
    labelled(render('/issue/example'), 'Worker').props.onPress!();
    await Promise.resolve();
    expect(host.reset).toHaveBeenCalledOnce();
    expect(readHatSwitchCover()?.target).toBe('member');
  });

  it('keeps the issue and clears the cover when the chosen role is already worn', async () => {
    labelled(render('/issue/example'), 'Demo, switch role, Committee').props.onPress!();
    labelled(render('/issue/example'), 'Committee').props.onPress!();
    await Promise.resolve();
    expect(host.switchSampleHat).toHaveBeenCalledExactlyOnceWith('steward');
    expect(host.reset).not.toHaveBeenCalled();
    expect(readHatSwitchCover()).toBeNull();
  });

  // #12805 (motion-ios-015): a failed switch puts the radio back on the role
  // still worn and says why; while it runs, "Switching…" takes the caption's
  // line in place of "Switch role", never a new line inserted in the menu.
  it('says it is switching on the caption line and puts the selection back after a failure', async () => {
    let fail!: () => void;
    host.switchSampleHat.mockImplementationOnce(() => new Promise<boolean>((_resolve, reject) => {
      fail = () => reject(new Error('switch failed'));
    }));
    labelled(render(), 'Demo, switch role, Committee').props.onPress!();
    labelled(render(), 'Worker').props.onPress!();
    const texts = (tree: Element[]) => tree.map(node => React.Children.toArray(node.props.children).filter(child => typeof child === 'string').join('')).filter(Boolean);
    const during = render();
    expect(texts(during).filter(text => text === 'Switching…')).toHaveLength(1);
    expect(texts(during)).not.toContain('Switch role');
    fail();
    await Promise.resolve();
    await Promise.resolve();
    const after = render();
    expect(SAMPLE_HATS.filter(hat => labelled(after, hat.label).props.accessibilityState?.selected).map(hat => hat.label)).toEqual(['Committee']);
    expect(texts(after)).toContain('Could not switch roles. Try again.');
    expect(texts(after)).toContain('Switch role');
  });

  it('renders no switcher or demo choices for a live account', () => {
    host.mode = 'live';
    expect(render()).toEqual([]);
  });
});

// A11Y-UG-NATIVE-ANDROID-HAT-PILL-LABEL-SHRINKS-AT-LARGE-TEXT-20261108:
// Android's shrink-to-fit collapsed the Home pill's "DEMO · <role>" label to a
// few pixels at font scale 2.0, so on Android the label only stops at its cap.
describe('labelled hat pill text at large text sizes', () => {
  const pillLabel = (tree: Element[]) => {
    const label = tree.find(node => node.type === 'Text' && node.props.minimumFontScale === 0.7);
    if (!label) throw new Error('Missing labelled pill text');
    return label;
  };

  it('never shrinks the label on Android and keeps one capped line', () => {
    host.os = 'android';
    expect(pillLabel(render()).props).toMatchObject({ adjustsFontSizeToFit: false, maxFontSizeMultiplier: 1.4, numberOfLines: 1 });
  });

  it('keeps shrink-to-fit on iOS', () => {
    host.os = 'ios';
    expect(pillLabel(render()).props).toMatchObject({ adjustsFontSizeToFit: true, maxFontSizeMultiplier: 1.4, numberOfLines: 1 });
  });

  // BUG-UNIONGROUND-ANDROID-DEMO-PILL-LABEL-CLIPPED-AT-LARGEST-TEXT-20261219
  // (#14949): Android capped the font but not the line height, so at the
  // largest text the label was drawn through the 26pt capsule's lower edge.
  const flatStyle = (label: Element) => Object.assign({}, ...[label.props.style].flat(Infinity).filter(Boolean)) as { fontSize?: number; lineHeight?: number };

  it('draws the Android label at explicit sizes capped at 1.4x, line height included', () => {
    host.os = 'android';
    host.fontScale = 2;
    try {
      const label = pillLabel(render());
      expect(label.props.allowFontScaling).toBe(false);
      expect(flatStyle(label)).toMatchObject({ fontSize: 12 * 1.4, lineHeight: 16 * 1.4 });
    } finally { host.fontScale = 1; }
  });

  it('leaves the iPhone label to the system text size, as before', () => {
    host.os = 'ios';
    host.fontScale = 2;
    try {
      const label = pillLabel(render());
      expect(label.props.allowFontScaling).toBeUndefined();
      expect(flatStyle(label)).toMatchObject({ fontSize: 12, lineHeight: 16 });
    } finally { host.fontScale = 1; }
  });
});

// On iPhone the DEMO label went blank after the system
// text size changed with the app open, until a restart (iOS kept the
// shrink-to-fit size it computed for the old text size). The label is keyed
// by the font scale, so a mounted switcher draws a new label at the new size.
describe('the DEMO label across a text size change', () => {
  // The pill text is a fragment ("DEMO · {label}"), so read its words through it.
  const words = (value: unknown): string => typeof value === 'string' || typeof value === 'number' ? String(value)
    : Array.isArray(value) ? value.map(words).join('')
      : React.isValidElement(value) ? words((value.props as { children?: unknown }).children) : '';
  const label = (tree: Element[]) => {
    const found = tree.find(node => node.props.adjustsFontSizeToFit !== undefined && words(node.props.children).startsWith('DEMO'));
    if (!found) throw new Error('Missing DEMO label');
    return found;
  };
  it.each([false, true])('draws a fresh label at the new size (compact pill: %s)', (compact) => {
    host.mode = 'sample';
    host.compact = compact;
    const before = label(render());
    expect(render().map(node => node.key)).toContain(before.key);
    host.fontScale = 1.35;
    const after = label(render());
    expect(after.key).not.toBe(before.key);
    expect(words(after.props.children)).toMatch(/^DEMO/);
    host.fontScale = 1;
    expect(label(render()).key).toBe(before.key);
  });
});

// Ledger 1704 / 1834: Android's shrink-to-fit ignores minimumFontScale and drew
// the compact "DEMO ⌄" at a few points from the largest text sizes down to
// 1.15. On Android above the default size the compact pill grows to hold the
// label at its own (capped) size and never shrinks it; the default size, iPhone
// and the labelled pill are unchanged.
describe('compact DEMO pill width at large text sizes', () => {
  type Styled = { width?: number; minWidth?: number };
  const flat = (style: unknown): Styled => Array.isArray(style)
    ? Object.assign({}, ...style.flat(4).filter(Boolean).map(flat)) as Styled
    : (style ?? {}) as Styled;
  const compactParts = (tree: Element[]) => {
    const label = tree.find(node => node.type === 'Text' && node.key?.startsWith('demo-mode-'));
    const trigger = tree.find(node => (node.props as { testID?: string }).testID === `demo-signed-in-${host.activeHat}`);
    const capsule = tree.find(node => node.type === 'FrostedCapsule');
    if (!label || !trigger || !capsule) throw new Error('Missing compact pill part');
    return { label, target: flat(trigger.props.style), capsule: flat(capsule.props.style) };
  };
  const android = [
    { fontScale: 0.85, width: 58, shrinks: true },
    { fontScale: 1, width: 58, shrinks: true },
    { fontScale: 1.15, width: 65, shrinks: false },
    { fontScale: 1.3, width: 70, shrinks: false },
    { fontScale: 2, width: 70, shrinks: false },
    { fontScale: 3.571, width: 70, shrinks: false },
  ];
  const languages: ('en' | 'es')[] = ['en', 'es'];
  for (const language of languages) {
    it.each(android)(`Android, ${language}: at $fontScale the capsule and its tap column are $width wide`, ({ fontScale, width, shrinks }) => {
      host.os = 'android'; host.compact = true; host.fontScale = fontScale; host.memberLanguage = language;
      const { label, target, capsule } = compactParts(render());
      expect(label.props).toMatchObject({ adjustsFontSizeToFit: shrinks, maxFontSizeMultiplier: 1.27, numberOfLines: 1 });
      const parts = React.Children.toArray(label.props.children);
      expect(parts.filter(part => typeof part === 'string').join('')).toBe('DEMO ');
      expect(parts.filter(part => React.isValidElement(part)).map(part => (part as Element).props as { name?: string })).toMatchObject([{ name: 'chevron-down' }]);
      expect(capsule.width).toBe(width);
      expect(target.width).toBe(width);
      expect(target.width).toBeGreaterThanOrEqual(48);
    });

    it.each([1, 1.3, 3.571])(`iPhone, ${language}: at %s the compact pill holds its 11pt label whole and keeps shrink-to-fit`, (fontScale) => {
      host.os = 'ios'; host.compact = true; host.fontScale = fontScale; host.memberLanguage = language;
      const { label, target, capsule } = compactParts(render());
      expect(label.props).toMatchObject({ adjustsFontSizeToFit: true, maxFontSizeMultiplier: 1.27, minimumFontScale: 0.8, numberOfLines: 1 });
      expect(capsule.width).toBe(58);
      expect(target.width).toBe(58);
    });
  }

  it.each<'android' | 'ios'>(['android', 'ios'])('leaves the labelled pill as it was on %s at the largest size', (os) => {
    host.os = os; host.compact = false; host.fontScale = 3.571;
    const tree = render();
    const capsule = flat(tree.find(node => node.type === 'FrostedCapsule')!.props.style);
    expect(capsule).toMatchObject({ height: 26, minWidth: 140 });
    expect(capsule.width).toBeUndefined();
    expect(tree.some(node => node.key?.startsWith('demo-mode-'))).toBe(false);
  });

  it('holds the header\'s pill column while a role is worn, and not for a live account', () => {
    host.compact = true;
    render();
    expect(host.holdDemoPill).toHaveBeenLastCalledWith(true);
    host.mode = 'live';
    expect(render()).toEqual([]);
    expect(host.holdDemoPill).toHaveBeenLastCalledWith(false);
  });
});

