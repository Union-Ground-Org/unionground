import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { contrastRatio } from '../theme/contrast';
import { elevation } from '../theme/elevation';
import { resolveTheme, themeKeys, type ThemeKey } from '../theme/tokens';
import type { LiveStaffRole } from '../lib/hatFunctions';
import type { MemberDashboard } from '../models/member';
import { DRAWER_SPRING_DEADLINE_MS } from '../lib/drawerRecovery';

type Gesture = { dx: number; dy: number; vx: number };
type DrawerPan = {
  onMoveShouldSetPanResponder: (event: { nativeEvent: { pageX: number } }, gesture: Gesture) => boolean;
  onPanResponderGrant: () => void;
  onPanResponderMove: (event: unknown, gesture: Gesture) => void;
  onPanResponderRelease: (event: unknown, gesture: Gesture) => void;
  onPanResponderTerminate: () => void;
  onPanResponderReject: () => void;
};

// Execute HomeCarousel's actions and state transitions with native boundaries
// replaced. This is offline component evidence, not a VoiceOver device run.
const host = vi.hoisted(() => ({
  slots: [] as unknown[], cursor: 0, effects: [] as (() => void)[],
  window: { width: 390, height: 844, fontScale: 1 },
  app: {
    dashboard: null as MemberDashboard | null, mode: 'live', sessionRestricted: false,
    chosenStaffRole: null as LiveStaffRole | null,
    authorizedRoles: [] as LiveStaffRole[], chapterRoles: [] as LiveStaffRole[], organizationRoles: [] as LiveStaffRole[],
  },
  // Home's shared scroll offset and its measured handle row (#9607).
  rowTop: 0, os: 'ios', awayFromTop: false, screenReader: false,
  dockSuppressed: false,
  homeRequests: 0,
  exitBand: false,
  reduceMotion: true,
  snaps: [] as { frame: (value: number) => void; finish: (finished: boolean) => void }[],
  blur: null as null | (() => void),
  hardwareBack: null as null | (() => boolean),
  positionReads: [] as number[],
  offset: { listener: null as ((event: { value: number }) => void) | null },
}));
vi.mock('react', async (original) => ({
  ...await original<typeof React>(),
  useContext: () => null,
  useState: <T,>(initial: T) => {
    const index = host.cursor++;
    if (!(index in host.slots)) host.slots[index] = initial;
    // Functional updates run against the stored value, as React runs them.
    return [host.slots[index] as T, (next: T | ((current: T) => T)) => { host.slots[index] = typeof next === 'function' ? (next as (current: T) => T)(host.slots[index] as T) : next; }];
  },
  useRef: <T,>(initial: T) => {
    const index = host.cursor++;
    if (!(index in host.slots)) host.slots[index] = { current: initial };
    return host.slots[index] as { current: T };
  },
  useMemo: <T,>(factory: () => T) => factory(),
  useCallback: <T,>(callback: T) => callback,
  useEffect: (effect: () => void | (() => void)) => {
    const index = host.cursor++;
    if (!(index in host.slots)) {
      host.slots[index] = true;
      host.effects.push(effect);
    }
  },
  useLayoutEffect: (effect: () => void) => { host.effects.push(effect); },
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => number) => snapshot(),
}));
vi.mock('react-native', () => {
  class Value {
    listeners = new Map<string, (event: { value: number }) => void>();
    constructor(public value: number) {}
    addListener(listener: (event: { value: number }) => void) {
      this.listeners.set('listener', listener);
      return 'listener';
    }
    removeListener(id: string) { this.listeners.delete(id); }
    setValue(value: number) {
      this.value = value;
      this.listeners.forEach(listener => listener({ value }));
    }
  }
  return {
    Platform: { get OS() { return host.os; } },
    Animated: {
      Value, View: 'Animated.View', multiply: (by: unknown, factor: unknown) => ({ factor, by }),
      // Record 12805: the drawers snap on a spring; it behaves here as the
      // timing did (a frame clock the test drives, then one completion).
      spring: (value: Value, { toValue }: { toValue: number }) => {
        let stopped = false;
        return {
          start: (onEnd: (result: { finished: boolean }) => void) => {
            host.snaps.push({
              frame: (offset) => value.setValue(offset),
              finish: (finished) => {
                if (finished && !stopped) value.setValue(toValue);
                onEnd({ finished });
              },
            });
          },
          stop: () => { stopped = true; },
        };
      },
      timing: (value: Value, { toValue }: { toValue: number }) => {
        let stopped = false;
        return {
          start: (onEnd: (result: { finished: boolean }) => void) => {
            host.snaps.push({
              frame: (offset) => value.setValue(offset),
              // A stopped animation's completion may arrive after its replacement.
              finish: (finished) => {
                if (finished && !stopped) value.setValue(toValue);
                onEnd({ finished });
              },
            });
          },
          stop: () => { stopped = true; },
        };
      },
    },
    Easing: { bezier: () => undefined },
    BackHandler: { addEventListener: (_event: string, handler: () => boolean) => {
      host.hardwareBack = handler;
      return { remove: () => { if (host.hardwareBack === handler) host.hardwareBack = null; } };
    } },
    Keyboard: { dismiss: vi.fn() },
    PanResponder: { create: (panHandlers: DrawerPan) => ({ panHandlers }) },
    Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 0.5 },
    useWindowDimensions: () => host.window,
  };
});
vi.mock('expo-router', () => ({
  useFocusEffect: (focus: () => () => void) => {
    if (host.blur) return;
    const cleanup = focus();
    host.blur = () => { host.blur = null; cleanup(); };
  },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: host.os === 'android' ? 24 : 34, left: 0, right: 0 }),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-svg', () => ({
  default: () => null, Defs: () => null, LinearGradient: () => null,
  Path: () => null, RadialGradient: () => null, Rect: () => null, Stop: () => null,
}));
vi.mock('../lib/chrome', () => ({
  contentStartInset: (top: number) => top + 28,
  homeScrollOffset: {
    addListener: (listener: (event: { value: number }) => void) => { host.offset.listener = listener; return 'listener'; },
    removeListener: () => undefined,
    interpolate: (config: unknown) => ({ interpolated: config }),
  },
  nativeTabContentInset: () => 12, setDockSuppressed: vi.fn(),
  syncHomeDrawerReveal: vi.fn(), useHomeHandleRowTop: () => host.rowTop,
  readHomeScrollPosition: () => host.positionReads.shift() ?? 0,
  useDockSuppressed: () => host.dockSuppressed,
  useHomeAwayFromTop: () => host.awayFromTop,
  useHomeScrollToTopRequests: () => host.homeRequests,
}));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => host.reduceMotion }));
vi.mock('../lib/tabRootExitBand', () => ({ useTabRootExitBand: () => host.exitBand }));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => host.screenReader }));
vi.mock('../state/AppProvider', () => ({
  useApp: () => host.app,
}));
vi.mock('../features/onboardingGuide/useOnboardingGuide', () => ({
  useOnboardingGuide: () => ({ guide: { progressiveDisclosureActive: false }, showAll: true, setShowAll: vi.fn() }),
}));
vi.mock('../features/onboardingGuide/OnboardingGuideCard', () => ({ GuidedListToggle: () => null }));
vi.mock('../lib/onboardingGuide', () => ({ guidedDestinationGroups: <T,>(groups: T) => groups }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('./FunctionDeck', () => ({ FunctionDeck: () => null }));
vi.mock('./TopChrome', () => ({ TopRamp: () => null }));
vi.mock('./Text', () => ({ Text: 'Text', TextInput: 'TextInput' })); // the app's Text, as the react-native stand-in draws it (#8928)

const { HomeCarousel } = await import('./HomeCarousel');
const { haptics } = await import('../services/haptics');
const { setDockSuppressed, syncHomeDrawerReveal } = await import('../lib/chrome');
type Element = React.ReactElement<Partial<DrawerPan> & {
  children?: React.ReactNode; accessibilityLabel?: string; accessibilityRole?: string; testID?: string;
  accessibilityActions?: { name: string; label: string }[];
  accessibilityElementsHidden?: boolean; importantForAccessibility?: string;
  pointerEvents?: string; disabled?: boolean; onPress?: () => void;
  style?: unknown; numberOfLines?: number; maxFontSizeMultiplier?: number; adjustsFontSizeToFit?: boolean;
  topPad?: number;
  onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
}>;
function elements(node: React.ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!React.isValidElement(node)) return [];
  const element = node as Element;
  return [element, ...elements(element.props.children)];
}
function render() {
  host.cursor = 0;
  const tree = HomeCarousel({ children: React.createElement('HomeFeed') });
  host.effects.splice(0).forEach(effect => effect());
  return elements(tree);
}
function control(tree: Element[], label: string) {
  const element = tree.find(node => node.props.accessibilityLabel === label);
  if (!element) throw new Error(`Missing control: ${label}`);
  return element;
}
function flattenStyle(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle));
  return style && typeof style === 'object' ? style as Record<string, unknown> : {};
}
function visibleText(element: Element): string[] {
  return elements(element.props.children)
    .filter(node => node.type === 'Text')
    .map(node => React.Children.toArray(node.props.children).join(''));
}
// Record 12805 (motion-ios-002): each pill's opacity is its own scroll fade
// times the pull fade (Animated.multiply(pull, own)); the mock multiply keeps
// its second factor, so these checks read the pill's own fade.
function pillOpacityOf(column: Element) {
  const opacity = flattenStyle(column.props.style).opacity as unknown;
  return opacity && typeof opacity === 'object' && 'factor' in opacity ? (opacity as { factor: unknown }).factor : opacity;
}

beforeEach(() => {
  // Record 12805: a drawer's spring starts on the next frame; here that frame
  // comes at once, so each snap is registered as it is asked for.
  vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => { callback(0); return 0; });
  host.slots = []; host.effects = []; host.cursor = 0;
  host.window = { width: 390, height: 844, fontScale: 1 };
  host.app = { dashboard: null, mode: 'live', sessionRestricted: false, chosenStaffRole: null, authorizedRoles: [], chapterRoles: [], organizationRoles: [] };
  host.rowTop = 0; host.os = 'ios'; host.awayFromTop = false; host.offset.listener = null; host.dockSuppressed = false; host.homeRequests = 0; host.exitBand = false; host.positionReads = [];
  host.reduceMotion = true; host.screenReader = false; host.snaps = []; host.blur = null; host.hardwareBack = null;
  vi.mocked(setDockSuppressed).mockClear();
  vi.mocked(syncHomeDrawerReveal).mockClear();
  vi.stubGlobal('React', React);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// #11061, #11072: under the store demo's labelled Exit demo (pathname
// stays /home while a drawer is open), the drawer starts below that control's
// 48pt tap band, so All features' first row, Close and return to home (the
// first child of FunctionDeck's ScrollView, which starts at topPad), never sits
// where a tap ends the demo. Insets: 59 top here; the band runs from
// max(59 - 8, 4) = 51 for max(48 + 8, 87 - 51) = 56, to 107.
describe('Home drawers under the store demo Exit demo', () => {
  it.each(['ios', 'android'])('starts All tools below the Exit tap band on %s, and on the one line without it', (os) => {
    host.os = os;
    // All features (FunctionDeck), Home's one drawer since the Work page was retired.
    const starts = () => render().filter(node => typeof node.props.topPad === 'number').map(node => node.props.topPad as number);
    expect(starts()).toEqual([87]);
    host.slots = []; host.effects = []; host.blur = null;
    host.exitBand = true;
    const banded = starts();
    expect(banded).toHaveLength(1);
    for (const start of banded) {
      expect(start).toBeGreaterThanOrEqual(51 + 56);
      // The pushed-screen line: band bottom + 16.
      expect(start).toBe(123);
    }
  });
});

describe('Home drawer interruption', () => {
  const closeLabel = 'Close drawer and return to Home';
  const feedInput = (tree: Element[]) => tree.find(node =>
    React.isValidElement(node.props.children) && node.props.children.type === 'HomeFeed',
  )?.props.pointerEvents;

  function pan(tree: Element[]) {
    const props = tree.find(node => node.props.pointerEvents === 'auto' && node.props.onPanResponderGrant)?.props;
    const { onMoveShouldSetPanResponder, onPanResponderGrant, onPanResponderMove, onPanResponderRelease, onPanResponderTerminate, onPanResponderReject } = props ?? {};
    if (!onMoveShouldSetPanResponder || !onPanResponderGrant || !onPanResponderMove || !onPanResponderRelease || !onPanResponderTerminate || !onPanResponderReject) {
      throw new Error('Missing active drawer responder');
    }
    return { onMoveShouldSetPanResponder, onPanResponderGrant, onPanResponderMove, onPanResponderRelease, onPanResponderTerminate, onPanResponderReject };
  }

  function release(dx: number, vx = 0) {
    const gesture = { dx, dy: 0, vx };
    const drag = pan(render());
    drag.onPanResponderGrant();
    if (dx) drag.onPanResponderMove(null, gesture);
    drag.onPanResponderRelease(null, gesture);
  }

  function expectHome() {
    const tree = render();
    expect(feedInput(tree)).toBe('auto');
    expect(tree.some(node => node.props.accessibilityLabel === 'Home navigation')).toBe(true);
    expect(tree.some(node => node.props.accessibilityLabel === closeLabel)).toBe(false);
    expect(syncHomeDrawerReveal).toHaveBeenLastCalledWith(0);
    expect(setDockSuppressed).toHaveBeenLastCalledWith(false);
  }

  it('keeps the Home peek and a working close target when an open iPhone drawer changes width', () => {
    host.os = 'ios';
    control(render(), 'Open All tools').props.onPress!();
    for (const width of [951, 433, 466]) {
      host.window = { width, height: 669, fontScale: 1 };
      render(); // Deliver the size change and the layout effect.
      const open = render();
      const card = open.find(node => 'onTouchCancel' in node.props && node.props.pointerEvents === 'none');
      const transform = flattenStyle(card?.props.style).transform as { translateX: number }[];
      expect(transform[0]!.translateX).toBeCloseTo(width * 0.83);
      expect(control(open, closeLabel).props.disabled).not.toBe(true);
      expect(syncHomeDrawerReveal).toHaveBeenLastCalledWith(1);
    }
    control(render(), closeLabel).props.onPress!();
    expectHome();
  });

  it('returns to Home on Android Back after Open All tools', () => {
    host.os = 'android';
    control(render(), 'Open All tools').props.onPress!();
    expect(control(render(), closeLabel).props.disabled).not.toBe(true);

    expect(host.hardwareBack?.() ?? false).toBe(true);

    expectHome();
    expect(host.hardwareBack?.()).toBe(false);
    host.blur!();
    expect(host.hardwareBack).toBeNull();
  });

  it('consumes Android Back even before the drawer opening animation draws a frame', () => {
    host.os = 'android'; host.reduceMotion = false;
    control(render(), 'Open All tools').props.onPress!();

    expect(host.hardwareBack?.() ?? false).toBe(true);
    expect(host.hardwareBack?.()).toBe(true);

    expect(host.snaps).toHaveLength(2);
    host.snaps[0]!.finish(true);
    host.snaps[1]!.finish(true);
    expectHome();
    expect(host.hardwareBack?.()).toBe(false);
  });

  it('restores input when a released swipe stops as Home settles', () => {
    host.reduceMotion = false;
    release(16);
    const snap = host.snaps[0]!;
    snap.frame(0);
    expect(feedInput(render())).toBe('none');
    expect(setDockSuppressed).toHaveBeenLastCalledWith(true);
    snap.finish(false);
    expectHome();
  });

  it('restores Home when the closing snap never reports completion', () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => { callback(0); return 0; });
    control(render(), 'Open All tools').props.onPress!();
    host.reduceMotion = false;
    control(render(), closeLabel).props.onPress!();
    host.snaps[0]!.frame(15);

    // Record 12805: the closing spring has DRAWER_SPRING_DEADLINE_MS to report.
    vi.advanceTimersByTime(DRAWER_SPRING_DEADLINE_MS - 1);
    expect(feedInput(render())).toBe('none');
    vi.advanceTimersByTime(1);

    expectHome();
    host.snaps[0]!.finish(true);
    expectHome();
  });

  // BUG-UNIONGROUND-NATIVE-IOS-VERTICAL-SCROLL-FREEZE-20261201 (#11264): the
  // owner's thumb scrolls the feed, then drifts sideways in the same touch. The
  // card's pan asks for the gesture, React Native runs its grant, the scrolled
  // feed refuses to let go, and the pan gets a reject and nothing else.
  const homeCard = (tree: Element[]) => tree.find(node => node.props.onPanResponderGrant && node.props.pointerEvents === 'auto' && 'onTouchCancel' in node.props);
  function expectNoLockout(tree: Element[]) {
    expect(feedInput(tree)).toBe('auto');
    expect(homeCard(tree)?.props.accessibilityElementsHidden).toBe(false);
    expect(setDockSuppressed).not.toHaveBeenCalledWith(true);
  }

  it('leaves the feed, VoiceOver and the tab bar alone when the scrolled feed refuses a granted drag', () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => { callback(0); return 0; });
    const drag = pan(render());
    drag.onPanResponderGrant();
    // The grant alone changes nothing a member can see.
    expectNoLockout(render());

    drag.onPanResponderReject();

    // Home is back at once: no timer advance, and no recovery timer left over.
    expect(vi.getTimerCount()).toBe(0);
    expectHome();
    expectNoLockout(render());
    // A late move or release from the refused gesture does not move the sheet.
    const late = { dx: 250, dy: 0, vx: 2 };
    drag.onPanResponderMove(null, late);
    drag.onPanResponderRelease(null, late);
    expectHome();
    expect(host.snaps).toHaveLength(0);
  });

  it('keeps Home scrolling through repeated refused grants in one touch', () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => { callback(0); return 0; });
    host.reduceMotion = false;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const drag = pan(render());
      drag.onPanResponderGrant();
      expectNoLockout(render());
      drag.onPanResponderReject();
    }
    expect(vi.getTimerCount()).toBe(0);
    expect(host.snaps).toHaveLength(0);
    expectHome();
    expectNoLockout(render());
  });

  it('sends a snap the refused grant stopped on to its destination (opening All tools)', () => {
    host.reduceMotion = false;
    control(render(), 'Open All tools').props.onPress!();
    const opening = host.snaps[0]!;
    opening.frame(100);

    const drag = pan(render());
    drag.onPanResponderGrant();
    drag.onPanResponderReject();
    // The stopped snap's late completion is ignored; a new snap carries on.
    opening.finish(false);
    expect(host.snaps).toHaveLength(2);
    expect(feedInput(render())).toBe('none');
    host.snaps[1]!.finish(true);

    const open = render();
    expect(syncHomeDrawerReveal).toHaveBeenLastCalledWith(1);
    expect(control(open, closeLabel).props.disabled).not.toBe(true);
  });

  it('sends a closing snap the refused grant stopped back to Home', () => {
    control(render(), 'Open All tools').props.onPress!();
    host.reduceMotion = false;
    control(render(), closeLabel).props.onPress!();
    host.snaps[0]!.frame(100);

    const drag = pan(render());
    drag.onPanResponderGrant();
    drag.onPanResponderReject();
    host.snaps[0]!.finish(false);
    host.snaps[1]!.finish(true);
    expectHome();
  });

  it('settles at once when the stopped snap had already reached its destination', () => {
    host.reduceMotion = false;
    control(render(), 'Open All tools').props.onPress!();
    const drawerWidth = 390 * 0.83;
    host.snaps[0]!.frame(drawerWidth);

    const drag = pan(render());
    drag.onPanResponderGrant();
    drag.onPanResponderReject();

    expect(host.snaps).toHaveLength(1);
    expect(control(render(), closeLabel).props.disabled).not.toBe(true);
  });

  it('still tracks and settles a real sideways drag, locking the feed only once the sheet moves', async () => {
    const { Keyboard } = await import('react-native');
    vi.mocked(Keyboard.dismiss).mockClear();
    const drag = pan(render());
    drag.onPanResponderGrant();
    expect(Keyboard.dismiss).not.toHaveBeenCalled();
    drag.onPanResponderMove(null, { dx: 60, dy: 4, vx: 0 });
    const moving = render();
    expect(feedInput(moving)).toBe('none');
    expect(homeCard(moving)?.props.accessibilityElementsHidden).toBe(true);
    expect(setDockSuppressed).toHaveBeenLastCalledWith(true);
    expect(Keyboard.dismiss).toHaveBeenCalledTimes(1);
    drag.onPanResponderMove(null, { dx: 90, dy: 4, vx: 0 });
    expect(Keyboard.dismiss).toHaveBeenCalledTimes(1);
    drag.onPanResponderRelease(null, { dx: 90, dy: 4, vx: 1 });
    expect(control(render(), closeLabel).props.disabled).not.toBe(true);
  });

  it('recovers an abandoned drag and ignores moves and release after recovery', () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => { callback(0); return 0; });
    const drag = pan(render());
    drag.onPanResponderGrant();
    vi.advanceTimersByTime(1500);
    drag.onPanResponderMove(null, { dx: 30, dy: 0, vx: 0 });
    vi.advanceTimersByTime(1500);
    expect(feedInput(render())).toBe('none');

    vi.advanceTimersByTime(600);
    expectHome();
    const late = { dx: 250, dy: 0, vx: 2 };
    drag.onPanResponderMove(null, late);
    drag.onPanResponderRelease(null, late);
    expectHome();
  });

  it.each(['ios', 'android'])(
    'opens All tools from a center swipe on %s and leaves vertical drags to the feed',
    (os) => {
      host.os = os;
      const shouldClaim = pan(render()).onMoveShouldSetPanResponder;
      const claim = (startX: number, dx: number, dy = 0) =>
        shouldClaim({ nativeEvent: { pageX: startX + dx } }, { dx, dy, vx: 0 });
      expect(claim(195, -24, 32)).toBe(false);
      expect(claim(195, 8)).toBe(false);
      expect(claim(195, 75, 18)).toBe(true);
      release(130, 1);
      expect(control(render(), closeLabel).props.disabled).not.toBe(true);
      // With All features open, a drag toward the left closes it.
      expect(pan(render()).onMoveShouldSetPanResponder({ nativeEvent: { pageX: 105 } }, { dx: -55, dy: 0, vx: 0 })).toBe(true);
    },
  );

  // At rest, a drag toward the left is
  // not Home's. It goes on to the app-wide Compass drawer above Home, and the
  // sheet never moves left of rest.
  it.each(['ios', 'android'])('leaves a leftward drag at rest to Guide on %s', (os) => {
    host.os = os;
    const shouldClaim = pan(render()).onMoveShouldSetPanResponder;
    for (const startX of [195, 360, 388]) {
      expect(shouldClaim({ nativeEvent: { pageX: startX - 75 } }, { dx: -75, dy: 0, vx: 0 })).toBe(false);
    }
    expect(shouldClaim({ nativeEvent: { pageX: 270 } }, { dx: 75, dy: 0, vx: 0 })).toBe(true);
    // A drag that starts rightward and swings back past rest stays at rest.
    const drag = pan(render());
    drag.onPanResponderGrant();
    drag.onPanResponderMove(null, { dx: -200, dy: 0, vx: 0 });
    const translate = flattenStyle(homeCard(render())?.props.style).transform as { translateX: number }[];
    expect(translate[0]!.translateX).toBe(0);
    drag.onPanResponderRelease(null, { dx: -200, dy: 0, vx: -2 });
    expectHome();
  });

  it.each([{ side: 'All tools', direction: 1 }])(
    'settles $side at its endpoint and restores Home after an interrupted close',
    ({ direction }) => {
      host.reduceMotion = false;
      release(direction * 50, direction);
      host.snaps[0]!.finish(false);
      const open = render();
      expect(syncHomeDrawerReveal).toHaveBeenLastCalledWith(1);
      expect(control(open, closeLabel).props.disabled).not.toBe(true);
      expect(feedInput(open)).toBe('none');
      expect(setDockSuppressed).toHaveBeenLastCalledWith(true);
      control(open, closeLabel).props.onPress!();
      host.snaps[1]!.frame(direction * 50);
      host.snaps[1]!.finish(false);
      expectHome();
    },
  );

  it('ignores an old snap completion while a newer drag owns the sheet', () => {
    host.reduceMotion = false;
    control(render(), 'Open All tools').props.onPress!();
    const drag = pan(render());
    drag.onPanResponderGrant();
    host.snaps[0]!.finish(true);
    const moving = render();
    expect(feedInput(moving)).toBe('none');
    expect(setDockSuppressed).toHaveBeenLastCalledWith(true);
    expect(moving.some(node => node.props.accessibilityLabel === 'Home navigation')).toBe(true);
    drag.onPanResponderTerminate();
    host.snaps[1]!.finish(true);
    expectHome();
  });

  it('keeps the newer snap when a replaced snap reports completion', () => {
    host.reduceMotion = false;
    const tree = render();
    control(tree, 'Open All tools').props.onPress!();
    control(tree, 'Open All tools').props.onPress!();
    host.snaps[0]!.finish(true);
    expect(render().some(node => node.props.accessibilityLabel === 'Home navigation')).toBe(true);
    host.snaps[1]!.finish(true);
    expect(control(render(), closeLabel).props.disabled).not.toBe(true);
  });

  it('keeps Home reset when blur is followed by a late completion', () => {
    host.reduceMotion = false;
    control(render(), 'Open All tools').props.onPress!();
    host.blur!();
    host.snaps[0]!.finish(true);
    expectHome();
    expect(pan(render())).toBeDefined();
  });

  it('ignores drag release meetings that arrive after blur resets Home', () => {
    host.reduceMotion = false;
    const drag = pan(render());
    drag.onPanResponderGrant();
    host.blur!();
    const lateGesture = { dx: 95, dy: 0, vx: 1 };
    drag.onPanResponderMove(null, lateGesture);
    drag.onPanResponderRelease(null, lateGesture);
    expect(host.snaps).toHaveLength(0);
    expectHome();
  });

  it('keeps a Reduced Motion replacement settled when the old snap completes', () => {
    host.reduceMotion = false;
    const tree = render();
    control(tree, 'Open All tools').props.onPress!();
    host.reduceMotion = true;
    render();
    control(tree, 'Open All tools').props.onPress!();
    host.snaps[0]!.finish(true);
    expect(host.snaps).toHaveLength(1);
    const open = render();
    expect(control(open, closeLabel).props.disabled).not.toBe(true);
    control(open, closeLabel).props.onPress!();
    expectHome();
  });
});

describe('Home drawer accessibility', () => {
  it('clips only the sibling handle plane while the Home feed keeps its full height', () => {
    const tree = render();
    expect(flattenStyle(tree[0]!.props.style).marginBottom ?? 0).toBe(0);
    const clip = tree.find(node => node.props.testID === 'home-drawer-handle-clip');
    expect(clip).toBeDefined();
    expect(flattenStyle(clip!.props.style)).toMatchObject({ bottom: 95, overflow: 'hidden' });
    const children = elements(clip!.props.children);
    expect(children.some(node => node.type === 'HomeFeed')).toBe(false);
    expect(flattenStyle(children[0]!.props.style).bottom).toBe(-95);
    for (const label of ['Open All tools']) expect(control(children, label)).toBeDefined();
    expect(tree.some(node => node.type === 'HomeFeed')).toBe(true);
  });

  // iPhone 17e-like: 844pt tall, 34pt home indicator, so the clip ends 95pt
  // above the bottom edge and is 749pt tall. A row at 720pt with 48pt pills
  // reaches 768pt, 19pt past the clip: on Main the lower half of each pill
  // was cut there.
  type Layoutable = Element & { props: { onLayout?: (event: unknown) => void } };
  const layout = (node: Element | undefined, height: number) => (node as Layoutable | undefined)?.props.onLayout?.({ nativeEvent: { layout: { height } } });
  function pillTree(pillHeight: number | null) {
    host.rowTop = 720;
    let tree = render();
    layout(tree.find(node => node.props.testID === 'home-drawer-handle-clip'), 749);
    if (pillHeight !== null) for (const label of ['Open All tools']) layout(control(tree, label), pillHeight);
    tree = render();
    return tree;
  }
  const columnsOf = (tree: Element[]) => tree.filter(node => node.type === 'Animated.View' && elements(node.props.children).some(child => /^Open All tools$/.test(child.props.accessibilityLabel ?? '')));

  it('keeps Android pills out of the visible tab bar while the feed stays full height', () => {
    host.os = 'android';
    host.window = { width: 411, height: 914, fontScale: 1 };
    // The A4-3 frame maps to 838pt down on a 2.625x Pixel 7.
    host.rowTop = 838;
    const clipOf = (tree: Element[]) => tree.find(node => node.props.testID === 'home-drawer-handle-clip');
    let tree = render();
    const clip = clipOf(tree);
    const bottom = flattenStyle(clip?.props.style).bottom;
    layout(clip, host.window.height - Number(bottom));
    for (const label of ['Open All tools']) layout(control(tree, label), 48);
    tree = render();
    expect(bottom).toBe(24 + 80 + 12);
    for (const column of columnsOf(tree)) expect(column.props.pointerEvents).toBe('none');

    host.rowTop = 700;
    tree = render();
    for (const column of columnsOf(tree)) expect(column.props.pointerEvents).toBe('box-none');

    host.awayFromTop = true;
    tree = render();
    expect(flattenStyle(clipOf(tree)?.props.style).bottom).toBe(24 + 24 + 48 + 12);
    expect(flattenStyle(tree[0]!.props.style).marginBottom ?? 0).toBe(0);
    expect(tree.some(node => node.type === 'HomeFeed')).toBe(true);
  });

  it.each([320, 411])('keeps drawer pills above the full Android tabs with TalkBack at %spt', (width) => {
    host.os = 'android';
    host.window = { width, height: width === 320 ? 780 : 914, fontScale: 1 };
    host.rowTop = host.window.height - 134;
    host.awayFromTop = true;
    host.screenReader = true;
    const clipOf = (tree: Element[]) => tree.find(node => node.props.testID === 'home-drawer-handle-clip');
    let tree = render();
    const visibleTabInset = 24 + 80 + 12;
    expect(flattenStyle(clipOf(tree)?.props.style).bottom).toBe(visibleTabInset);
    layout(clipOf(tree), host.window.height - visibleTabInset);
    for (const label of ['Open All tools']) layout(control(tree, label), 48);
    host.offset.listener?.({ value: 26 });
    tree = render();
    expect(columnsOf(tree).map(column => column.props.pointerEvents)).toEqual(['none']);
    host.offset.listener?.({ value: 31 });
    expect(columnsOf(render()).map(column => column.props.pointerEvents)).toEqual(['box-none']);
    host.offset.listener?.({ value: 26 });
    host.screenReader = false;
    tree = render();
    expect(flattenStyle(clipOf(tree)?.props.style).bottom).toBe(24 + 24 + 48 + 12);
    expect(columnsOf(tree).map(column => column.props.pointerEvents)).toEqual(['box-none']);
  });

  it('draws each drawer pill whole or not at all, never cut by the clip above the tab bar (#9607)', () => {
    let tree = pillTree(48);
    expect(columnsOf(tree)).toHaveLength(1);
    for (const column of columnsOf(tree)) {
      // Hidden, not cut: no opacity until the whole pill is inside the clip,
      // and the fade only starts there, so no frame
      // shows a sliver; a hidden pill takes no tap.
      expect(pillOpacityOf(column)).toEqual({ interpolated: { inputRange: [19, 19.5], outputRange: [0, 1], extrapolate: 'clamp' } });
      expect(column.props.pointerEvents).toBe('none');
    }
    // Scrolled 19pt the pills are whole but still at opacity 0; they act and
    // are announced only where the fade ends, at 19.5pt ( split).
    for (const value of [19, 19.49]) {
      host.offset.listener?.({ value });
      tree = render();
      for (const column of columnsOf(tree)) {
        expect(column.props.pointerEvents).toBe('none');
        expect(column.props.importantForAccessibility).toBe('no-hide-descendants');
      }
    }
    vi.mocked(haptics.select).mockClear();
    control(tree, 'Open All tools').props.onPress!();
    expect(haptics.select).not.toHaveBeenCalled();
    host.offset.listener?.({ value: 19.5 });
    tree = render();
    for (const column of columnsOf(tree)) {
      expect(column.props.pointerEvents).toBe('box-none');
      expect(column.props.importantForAccessibility).toBeUndefined();
    }
    control(tree, 'Open All tools').props.onPress!();
    expect(haptics.select).toHaveBeenCalledTimes(1);
    // Back at rest, or pulled down past the top, they hide again.
    for (const value of [0, -40]) {
      host.offset.listener?.({ value });
      tree = render();
      for (const column of columnsOf(tree)) expect(column.props.pointerEvents).toBe('none');
    }
    // A row that fits at rest is whole from the start.
    host.rowTop = 600;
    tree = render();
    for (const column of columnsOf(tree)) expect(column.props.pointerEvents).toBe('box-none');
  });

  it('measures each pill as it is now, so a pill that gets shorter is whole again (#9630)', () => {
    // At a large text size an 80pt pill reaches 64pt below its row: whole
    // from a 35pt scroll.
    let tree = pillTree(80);
    host.offset.listener?.({ value: 30 });
    tree = render();
    for (const column of columnsOf(tree)) expect(column.props.pointerEvents).toBe('none');
    // Back at the default size the pills are 48pt again and fit at 30pt;
    // keeping the tallest height ever measured left them hidden and
    // unpressable here.
    for (const label of ['Open All tools']) layout(control(tree, label), 48);
    tree = render();
    for (const column of columnsOf(tree)) {
      expect(column.props.pointerEvents).toBe('box-none');
      expect(pillOpacityOf(column)).toEqual({ interpolated: { inputRange: [19, 19.5], outputRange: [0, 1], extrapolate: 'clamp' } });
    }
  });

  it('hides a hidden pill from VoiceOver and TalkBack, and its press does nothing (#9630)', () => {
    let tree = pillTree(48);
    for (const column of columnsOf(tree)) {
      expect(column.props.accessibilityElementsHidden).toBe(true);
      expect(column.props.importantForAccessibility).toBe('no-hide-descendants');
    }
    vi.mocked(haptics.select).mockClear();
    control(tree, 'Open All tools').props.onPress!();
    expect(haptics.select).not.toHaveBeenCalled();
    // Drawn again, the pill is announced and opens its drawer.
    host.offset.listener?.({ value: 19.5 });
    tree = render();
    for (const column of columnsOf(tree)) {
      expect(column.props.accessibilityElementsHidden).toBeUndefined();
      expect(column.props.importantForAccessibility).toBeUndefined();
    }
    control(tree, 'Open All tools').props.onPress!();
    expect(haptics.select).toHaveBeenCalledTimes(1);
  });

  it('waits for fresh measurements after a text size change, never using the old bounds (#9630)', () => {
    let tree = pillTree(48);
    host.offset.listener?.({ value: 19.5 });
    tree = render();
    for (const column of columnsOf(tree)) expect(column.props.pointerEvents).toBe('box-none');
    // A larger text size: the old clip and pill heights no longer count.
    host.window = { ...host.window, fontScale: 1.4 };
    tree = render();
    for (const column of columnsOf(tree)) {
      expect(pillOpacityOf(column)).toBe(0);
      expect(column.props.pointerEvents).toBe('none');
    }
    // Measured again at the new size, they are drawn against the new bounds.
    layout(tree.find(node => node.props.testID === 'home-drawer-handle-clip'), 749);
    for (const label of ['Open All tools']) layout(control(tree, label), 64);
    tree = render();
    for (const column of columnsOf(tree)) expect(pillOpacityOf(column)).toEqual({ interpolated: { inputRange: [27, 27.5], outputRange: [0, 1], extrapolate: 'clamp' } });
  });

  it('takes the clip height across a drawer from Home\'s height, never the old one, and keeps the pills and their views (#9630)', () => {
    // Measured while a drawer was moving: the dock stands down and the clip
    // runs to the bottom edge (844pt, inset 0).
    host.dockSuppressed = true;
    let tree = pillTree(48);
    layout(tree.find(node => node.props.testID === 'home-drawer-handle-clip'), 844);
    const clipBefore = tree.find(node => node.props.testID === 'home-drawer-handle-clip')!;
    // Closed again: the clip is back above the 95pt tab band. Its height is
    // 844 + 0 - 95 = 749 at once, not 844, with no new report and no remount:
    // the pills stay drawn on the same views.
    host.dockSuppressed = false;
    tree = render();
    expect(tree.find(node => node.props.testID === 'home-drawer-handle-clip')!.key).toBe(clipBefore.key);
    for (const column of columnsOf(tree)) expect(pillOpacityOf(column)).toEqual({ interpolated: { inputRange: [19, 19.5], outputRange: [0, 1], extrapolate: 'clamp' } });
    host.offset.listener?.({ value: 19.5 });
    tree = render();
    for (const column of columnsOf(tree)) expect(column.props.pointerEvents).toBe('box-none');
  });

  it('draws a pill that fits exactly at rest from the start, as on Main (Sol answer 7)', () => {
    // A 48pt pill on a row at 701pt reaches the 749pt clip line exactly.
    host.rowTop = 701;
    let tree = render();
    layout(tree.find(node => node.props.testID === 'home-drawer-handle-clip'), 749);
    for (const label of ['Open All tools']) layout(control(tree, label), 48);
    for (const value of [0, -0.25]) {
      host.offset.listener?.({ value });
      tree = render();
      for (const column of columnsOf(tree)) {
        expect(pillOpacityOf(column)).toBe(1);
        expect(column.props.pointerEvents).toBe('box-none');
        expect(column.props.importantForAccessibility).toBeUndefined();
      }
    }
  });

  // Record 12805 (motion-ios-002): during the top bounce the pills travel
  // with the feed (they used to stop and let the feed slide under them), and
  // wherever they would cross the clip above the tab bar they are already
  // faded out, so no cut pill is drawn (#9607 still holds).
  it.each([[320, 780, 0], [390, 844, 4]])('moves iPhone pills with the feed in the top bounce and fades them before the clip at %spt', (width, height, spare) => {
    host.window = { width, height, fontScale: 1 };
    const clipHeight = height - 95;
    host.rowTop = clipHeight - 48 - spare;
    let tree = render();
    layout(tree.find(node => node.props.testID === 'home-drawer-handle-clip'), clipHeight);
    for (const label of ['Open All tools']) layout(control(tree, label), 48);
    tree = render();
    const travelAt = (offset: number, column: Element) => {
      const [{ translateY }] = flattenStyle(column.props.style).transform as [{ translateY: {
        factor?: number;
        interpolated?: { inputRange: [number, number]; outputRange: [number, number]; extrapolateLeft: string };
      } }];
      if (!translateY.interpolated) return offset * (translateY.factor ?? 0);
      const { inputRange, outputRange, extrapolateLeft } = translateY.interpolated;
      const [at, next] = inputRange;
      const [value, nextValue] = outputRange;
      const bounded = extrapolateLeft === 'clamp' ? Math.max(at, offset) : offset;
      return value + (bounded - at) * (nextValue - value) / (next - at);
    };
    const fadeAt = (offset: number, column: Element) => {
      const { by } = flattenStyle(column.props.style).opacity as { by: { interpolated: { inputRange: [number, number]; outputRange: [number, number] } } };
      const { inputRange, outputRange } = by.interpolated;
      const [from, to] = inputRange;
      const [low, high] = outputRange;
      const bounded = Math.min(to, Math.max(from, offset));
      return low + (bounded - from) * (high - low) / (to - from);
    };
    host.offset.listener?.({ value: -18 });
    for (const column of columnsOf(render())) {
      expect(travelAt(-18, column)).toBeCloseTo(18);
      for (const pull of [-1, -6, -12, -18, -40]) {
        if (host.rowTop + 48 + travelAt(pull, column) > clipHeight) expect(fadeAt(pull, column)).toBe(0);
      }
      expect(fadeAt(0, column)).toBe(1);
      expect(fadeAt(12, column)).toBe(1);
      expect(column.props.pointerEvents).toBe('box-none');
      expect(travelAt(0, column)).toBeCloseTo(0);
      expect(travelAt(12, column)).toBeCloseTo(-12);
    }
  });

  it('draws an unmeasured row centred and whole, as before (the cold-start frame)', () => {
    const tree = render();
    for (const column of columnsOf(tree)) {
      expect(flattenStyle(column.props.style)).toMatchObject({ top: '50%', marginTop: -24 });
      expect(pillOpacityOf(column)).toBeUndefined();
      expect(column.props.pointerEvents).toBe('box-none');
    }
  });

  it('reads the live offset at the press, and the position again when the listener attaches (Sol answers 1 and 6)', () => {
    // Home moved to 30pt between the first read (0) and the listener.
    host.positionReads = [0, 30];
    host.rowTop = 720;
    let tree = render();
    layout(tree.find(node => node.props.testID === 'home-drawer-handle-clip'), 749);
    for (const label of ['Open All tools']) layout(control(tree, label), 48);
    tree = render();
    for (const column of columnsOf(tree)) expect(column.props.pointerEvents).toBe('box-none');
    // Scrolled back to 10pt: the press from the last drawn render does nothing.
    host.offset.listener?.({ value: 10 });
    vi.mocked(haptics.select).mockClear();
    control(tree, 'Open All tools').props.onPress!();
    expect(haptics.select).not.toHaveBeenCalled();
  });

  // React Native's own rule: a view reports onLayout when it mounts or when
  // its frame moves, never because a value in a parent changed. Nothing here
  // calls onLayout for a view that neither mounted nor moved.
  function platformLayout(tree: Element[], seen: { mount?: React.Key | null; clip?: number; pills?: number }, clipHeight: number, pillHeight: number) {
    const clip = tree.find(node => node.props.testID === 'home-drawer-handle-clip')!;
    const mounted = !('mount' in seen) || seen.mount !== clip.key;
    if (mounted || seen.clip !== clipHeight) layout(clip, clipHeight);
    if (mounted || seen.pills !== pillHeight) for (const label of ['Open All tools']) layout(control(tree, label), pillHeight);
    Object.assign(seen, { mount: clip.key, clip: clipHeight, pills: pillHeight });
  }

  it('brings the pill back after a text size change or a drawer that leaves its frame where it was (#9630 split, part 2)', () => {
    host.rowTop = 720;
    const seen = {};
    const settle = (clipHeight: number) => { platformLayout(render(), seen, clipHeight, 48); return render(); };
    const whole = (tree: Element[]) => columnsOf(tree).every(column => column.props.pointerEvents === 'box-none' && column.props.importantForAccessibility === undefined);
    let tree = settle(749);
    host.offset.listener?.({ value: 19.5 });
    tree = render();
    expect(whole(tree)).toBe(true);
    // A small text size step: the pills stay 48pt tall and the clip does not move.
    const before = tree;
    host.window = { ...host.window, fontScale: 1.1 };
    tree = settle(749);
    expect(whole(tree)).toBe(true);
    // Back to the first size (A, B, A): a late report from the first mount is
    // dropped, though its layout matches again (Sol answer 4).
    host.window = { ...host.window, fontScale: 1 };
    tree = settle(749);
    expect(whole(tree)).toBe(true);
    layout(before.find(node => node.props.testID === 'home-drawer-handle-clip'), 600);
    for (const label of ['Open All tools']) layout(control(before, label), 120);
    tree = render();
    expect(whole(tree)).toBe(true);
    // A drawer: the dock stands down and the clip runs to the bottom edge,
    // then comes back above the tab band. The pills' frames never move.
    host.dockSuppressed = true;
    tree = settle(844);
    host.dockSuppressed = false;
    tree = settle(749);
    expect(whole(tree)).toBe(true);
    vi.mocked(haptics.select).mockClear();
    control(tree, 'Open All tools').props.onPress!();
    expect(haptics.select).toHaveBeenCalledTimes(1);
  });

  it('keeps a measured row hidden until its clip and its pill are measured, so no first frame is cut', () => {
    const tree = pillTree(null);
    for (const column of columnsOf(tree)) {
      expect(pillOpacityOf(column)).toBe(0);
      expect(column.props.pointerEvents).toBe('none');
    }
  });

  // Home's Work page is retired, so Home offers
  // one drawer action and one labelled button; its right edge opens Compass.
  it('names navigation neutrally and retains the labelled action and button', () => {
    const tree = render();
    const navigation = control(tree, 'Home navigation');
    expect(navigation.props.accessibilityRole).toBe('summary');
    expect(navigation.props.accessibilityActions).toEqual([
      { name: 'openFeatures', label: 'Open All tools' },
    ]);
    expect(tree.some(node => node.props.accessibilityLabel === 'Open Work')).toBe(false);
    expect(tree.some(node => /swipe/i.test(node.props.accessibilityLabel ?? ''))).toBe(false);
    for (const label of ['Open All tools']) {
      expect(control(tree, label).props).toMatchObject({ accessibilityRole: 'button', onPress: expect.any(Function) });
    }
  });

  // UX-UG-NATIVE-HOME-DRAWERS-UNLABELED-CHEVRONS-20261018: a sighted
  // member finds each drawer by its words, not by guessing what an edge
  // chevron means; the words sit inside the same 48pt button that opens it.
  it.each([
    { label: 'Open All tools', text: 'All tools' },
  ])('$label shows "$text" as visible text inside the 48pt button', ({ label, text }) => {
    const handle = control(render(), label);
    expect(handle.type).toBe('Pressable');
    expect(handle.props.accessibilityRole).toBe('button');
    expect(visibleText(handle)).toEqual([text]);
    const style = flattenStyle(handle.props.style);
    expect(style.minHeight).toBeGreaterThanOrEqual(48);
    expect(style.minWidth).toBeGreaterThanOrEqual(48);
    expect(style.flexDirection).toBe('row');
    // The label is painted in the audited secondary pair with its hairline
    // edge, the same recipe as every secondary button in ./ui.
    expect(style.borderWidth).toBe(0.5);
    expect(style).toHaveProperty('backgroundColor');
    expect(style).toHaveProperty('borderColor');
  });

  // #4750: the pill stops one 48pt control column and a gap
  // short of the row's right end, so at any text size it never reaches the
  // right edge where a swipe opens Compass (the last 28pt on iPhone, 64pt on
  // Android); the label scales like the hat pill, fits, then truncates.
  // #14689 area 2: half the row cut Spanish's "Todas las funciones".
  it.each([
    { width: 320, fontScale: 3.12, name: 'AX5 on the narrowest phone' },
    { width: 390, fontScale: 3.12, name: 'AX5 at 390pt' },
    { width: 430, fontScale: 1, name: 'default type at 430pt' },
  ])('keeps the handle clear of the Guide edge ($name)', ({ width, fontScale }) => {
    host.window = { width, height: 844, fontScale };
    const tree = render();
    const budget = Math.floor(width - 16 * 2 - 48 - 8);
    // The handle starts at the 16pt inset; its right end stays left of the
    // widest Compass edge zone (Android, 64pt).
    expect(16 + budget).toBeLessThanOrEqual(width - 64);
    let occupied = 16 * 2 + 48 + 8;
    for (const label of ['Open All tools']) {
      const handle = control(tree, label);
      const style = flattenStyle(handle.props.style);
      expect(style.maxWidth).toBe(budget);
      expect(style.minWidth).toBeLessThanOrEqual(budget);
      occupied += budget;
      const [text] = elements(handle.props.children).filter(node => node.type === 'Text');
      expect(text!.props).toMatchObject({ numberOfLines: 1, maxFontSizeMultiplier: 1.4, ellipsizeMode: 'tail' });
      expect(flattenStyle(text!.props.style).flexShrink).toBe(1);
    }
    expect(occupied).toBeLessThanOrEqual(width);
  });

  it('exposes no drawer close control while Home is at rest', () => {
    expect(render().some(node => node.props.accessibilityLabel === 'Close drawer and return to Home')).toBe(false);
  });

  // BUG-UG-NATIVE-HOME-HANDLE-PILL-LABELS-MISSING-LARGEST-LIGHT-20261103:
  // at the largest size both pills drew only their chevrons. The labels no
  // longer run iOS's fit-to-width pass; they cap at 1.4x and truncate, inside
  // a text box that still holds a letter and an ellipsis at the narrowest
  // width, and they are measured again whenever the text size changes.
  it.each([
    { label: 'Open All tools', text: 'All tools' },
  ])('draws "$text" at the largest size on the narrowest phone', ({ label, text }) => {
    host.window = { width: 320, height: 568, fontScale: 3.12 };
    const handle = control(render(), label);
    const style = flattenStyle(handle.props.style);
    const [node] = elements(handle.props.children).filter(element => element.type === 'Text');
    expect(visibleText(handle)).toEqual([text]);
    expect(node!.props).not.toHaveProperty('adjustsFontSizeToFit');
    expect(node!.props).not.toHaveProperty('minimumFontScale');
    const labelStyle = flattenStyle(node!.props.style);
    const drawn = (labelStyle.fontSize as number) * node!.props.maxFontSizeMultiplier!;
    expect(drawn).toBe(21);
    // Pill budget less its padding, chevron and gap: room for "A…" at 21pt.
    const textBox = (style.maxWidth as number) - (style.paddingHorizontal as number) * 2 - 18 - (style.gap as number) - 1;
    expect(textBox).toBeGreaterThanOrEqual(drawn * 2);
  });

  //  Android draws siblings by elevation before zIndex,
  // and the moving sheet carries the level-3 elevation, so the handle layer
  // must sit above it or the handle vanishes under the sheet mid-motion.
  it('keeps the handle above the moving sheet on Android', () => {
    const tree = render();
    const columns = tree.filter(node => node.type === 'Animated.View' && flattenStyle(node.props.style).zIndex === 3);
    expect(columns).toHaveLength(1);
    const sheet = tree.find(node => node.type === 'View' && flattenStyle(node.props.style).zIndex === 2 && 'transform' in flattenStyle(node.props.style));
    expect(sheet).toBeTruthy();
    // At rest the sheet casts nothing; once moving it takes level 3.
    expect(flattenStyle(sheet!.props.style).elevation).toBe(0);
    for (const column of columns) {
      expect(flattenStyle(column.props.style).elevation).toBeGreaterThan(elevation.level3.elevation!);
      expect(column.props.pointerEvents).toBe('box-none');
    }
  });

  it('measures the label again when the text size changes', () => {
    const keys = (fontScale: number) => {
      host.window = { width: 390, height: 844, fontScale };
      const tree = render();
      return ['Open All tools'].map(label => elements(control(tree, label).props.children).find(node => node.type === 'Text')!.key);
    };
    const before = keys(1);
    expect(before[0]).toBe('font-scale-1000');
    expect(keys(1)).toEqual(before);
    expect(keys(3.12)).not.toEqual(before);
  });

  it.each(themeKeys.flatMap((key): [ThemeKey, boolean][] => [[key, false], [key, true]]))('paints the labels at 4.5:1 or more on the pill (%s, dark %s)', (key, dark) => {
    const theme = resolveTheme(key, dark);
    expect(contrastRatio(theme.secondaryForeground, theme.secondary)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the visible labels in sync with the spoken drawer actions', () => {
    const tree = render();
    const actions = control(tree, 'Home navigation').props.accessibilityActions!;
    for (const { label } of actions) {
      const handle = control(tree, label);
      const [text] = visibleText(handle);
      expect(label).toBe(`Open ${text}`);
    }
  });

  it.each([
    { action: 'openFeatures', label: 'Open All tools', drawerIndex: 0 },
  ])('$action and its button open only the intended drawer and can return Home', ({ action, label, drawerIndex }) => {
    for (const via of ['action', 'button']) {
      const home = render();
      if (via === 'action') control(home, 'Home navigation').props.onAccessibilityAction!({ nativeEvent: { actionName: action } });
      else control(home, label).props.onPress!();
      const opened = render();
      // The pinned drawer is the first root child after the action target
      // unmounts, and the moving sheet the second. Assert exposed state, not
      // an internal hook-slot value.
      const drawers = elements(opened[0]!.props.children).filter(node => node.props.importantForAccessibility === 'auto' && node.props.pointerEvents === 'auto');
      expect(drawers).toHaveLength(2); // selected drawer and Home's close target
      const rootChildren = React.Children.toArray(opened[0]!.props.children).filter(React.isValidElement) as Element[];
      expect(rootChildren[drawerIndex]!.props).toMatchObject({ accessibilityElementsHidden: false, importantForAccessibility: 'auto', pointerEvents: 'auto' });
      expect(rootChildren[1 - drawerIndex]!.props).toMatchObject({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants', pointerEvents: 'none' });
      expect(opened.some(node => node.props.accessibilityLabel === 'Home navigation')).toBe(false);
      const close = control(opened, 'Close drawer and return to Home');
      expect(close.props.disabled).not.toBe(true);
      close.props.onPress!();
      expect(control(render(), 'Home navigation')).toBeDefined();
    }
  });
});
