import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { featureGroupsForRoles, staffAuthorizedForScopes } from '../lib/hatFunctions';

const drawer = readFileSync(fileURLToPath(new URL('./QuickActionsDrawer.tsx', import.meta.url)), 'utf8');
const staffCapture = readFileSync(fileURLToPath(new URL('./StaffQuickCapture.tsx', import.meta.url)), 'utf8');
const layout = readFileSync(fileURLToPath(new URL('../../app/_layout.tsx', import.meta.url)), 'utf8');
const config = readFileSync(fileURLToPath(new URL('../../app.config.ts', import.meta.url)), 'utf8');
const capture = readFileSync(fileURLToPath(new URL('../services/quickCapture.ts', import.meta.url)), 'utf8');
const optionalFs = readFileSync(fileURLToPath(new URL('../services/optionalFileSystem.ts', import.meta.url)), 'utf8');
const optionalAudio = readFileSync(fileURLToPath(new URL('../services/optionalAudio.ts', import.meta.url)), 'utf8');

describe('right-edge quick-actions drawer contract', () => {
  it('wraps every routed screen from the root layout', () => {
    expect(layout).toContain('<QuickActionsDrawer>');
    expect(layout.indexOf('<QuickActionsDrawer>')).toBeLessThan(layout.indexOf('<Stack screenOptions'));
    expect(layout.indexOf('</Stack>')).toBeLessThan(layout.indexOf('</QuickActionsDrawer>'));
  });

  it('opens with a right-edge pan wide enough to clear the Android back band', () => {
    // Android gesture navigation consumes drags starting in its ~28px system
    // strip (Pixel 10a), so the Android band arms past it.
    expect(drawer).toContain("EDGE_PAN_WIDTH = Platform.select({ android: 64, default: 40 })");
    expect(drawer).not.toContain('PanResponder');
    expect(drawer).toContain('quickActionsPathEligible(pathname)');
    expect(drawer).toContain('Keyboard.dismiss()');
  });

  it('yields the bottom edge band to the platform-native tab bar', () => {
    expect(drawer).toContain('quickActionsGestureBandTop(height, insets.bottom, platform, nativeTabPath(pathname) && !sideTabs)');
    expect(drawer).not.toContain('TAB_BAR_HEIGHT');
  });

  it('stays disarmed while the session is locked or privacy-covered', () => {
    expect(drawer).toContain('&& !locked');
    expect(drawer).toContain('&& !privacyCovered');
  });

  it('hides background content from assistive tech as soon as the drawer engages', () => {
    expect(drawer).toContain('accessibilityElementsHidden={engaged}');
    expect(drawer).toContain("importantForAccessibility={engaged ? 'no-hide-descendants' : 'auto'}");
  });

  it('surfaces and rolls back failed task persistence', () => {
    expect(staffCapture).toContain('persistTasks');
    expect(staffCapture).toContain('setTaskError');
    expect(staffCapture).toContain('if (optimistic) setTaskLists(taskLists);');
  });

  it('scopes captured content to the stable account and selected campaign', () => {
    expect(drawer).toContain('quickCaptureScope(');
    expect(drawer).toContain('session?.user.id ?? null');
    expect(drawer).toContain("chapterMemberships.find((entry) => entry.selected)?.chapterID ?? null");
  });

  it('gives assistive tech and Android back hardware paths into and out of the drawer', () => {
    expect(drawer).toContain("{ name: 'magicTap', label: 'Open the Guide' }");
    expect(drawer).toContain("BackHandler.addEventListener('hardwareBackPress'");
  });

  it('opens Guide for every hat', () => {
    expect(drawer).toContain('<CompassPanel');
    expect(drawer).toContain("<PanelClose label={t('Close the Guide')}");
    expect(drawer).not.toContain('<QuickActionsPanel');
    expect(drawer).not.toContain('Open shortcuts');
    expect(drawer).not.toContain('Close shortcuts');
  });

  it('gives an organization-scope grant with no campaign role the same staff answer as the deck', () => {
    // BUG-UG-ORG-WIDE-STAFF-ORG-ROLE-GRANT-CHAPTER-ROLE-RENDERED-STAFF-20260921:
    // get_my_mobile_staff_scope can return roles=['admin'] with chapterRoles=[]
    // (organization role grant, no member_role_chapters row). The deck renders
    // that person's Organization group and the Work tab its staff desks, so the
    // drawer must not answer 'member' and drop them to Compass.
    const STAFF_GROUP_KEYS = ['staff', 'chapter-work', 'organization'];
    const deckShowsStaff = (
      chapterRoles: Parameters<typeof featureGroupsForRoles>[0],
      organizationRoles: Parameters<typeof featureGroupsForRoles>[1],
    ) => featureGroupsForRoles(chapterRoles, organizationRoles).some((group) => STAFF_GROUP_KEYS.includes(group.key));

    expect(deckShowsStaff([], ['admin'])).toBe(true);
    expect(staffAuthorizedForScopes([], ['admin'])).toBe(true);

    // One projection for both surfaces across every scope shape the RPC returns.
    const cases: Parameters<typeof featureGroupsForRoles>[] = [
      [[], []],
      [[], ['admin']],
      [[], ['vp']],
      [[], ['steward']],
      [['steward'], []],
      [['admin'], []],
      [['admin'], ['admin']],
      [['steward'], ['admin']],
    ];
    for (const [chapterRoles, organizationRoles] of cases) {
      expect(staffAuthorizedForScopes(chapterRoles, organizationRoles)).toBe(deckShowsStaff(chapterRoles, organizationRoles));
    }

    // Members and ambiguous multi-hat sessions stay on Compass.
    expect(staffAuthorizedForScopes([], [])).toBe(false);
    expect(staffAuthorizedForScopes(['steward'], ['admin'])).toBe(false);
    // Chapter grants keep the answer they already had.
    expect(staffAuthorizedForScopes(['steward'], [])).toBe(true);
  });

  it('keeps notes and tasks inline in Work quick capture', () => {
    // Section labels follow the saved member language .
    expect(staffCapture).toContain("{t('Quick note').toLocaleUpperCase(locale)}");
    expect(staffCapture).toContain("{t('Quick task').toLocaleUpperCase(locale)}");
    expect(staffCapture).toContain('addQuickNote');
    expect(staffCapture).toContain('saveQuickTasks');
  });

  it('offers a staff role no member-voice message composer', () => {
    // UX-UG-NATIVE-STAFF-WORK-TAB-BURIES-DESKS-UNDER-MEMBER-QUICK-CAPTURE-20261108:
    // quick capture renders only for staff, and its composer posted into the
    // member's own steward thread ("Message your steward"). Staff reach members
    // from Messages; capture keeps notes, tasks and pinned destinations.
    for (const memberVoice of ['Message the committee', 'Message your campaign committee members', 'MESSAGE', 'sendMemberMessage', 'startMemberConversation', 'sendPreviewMessage', 'startPreviewConversation']) {
      expect(staffCapture).not.toContain(memberVoice);
    }
    expect(staffCapture).not.toContain(".from('");
  });

  it('loads expo-audio lazily so older dev clients keep text capture', () => {
    expect(optionalAudio).toContain("require('expo-audio')");
    expect(staffCapture).not.toMatch(/^import \{[^}]*\} from 'expo-audio';$/m);
    expect(staffCapture).toContain("import type { AudioPlayer, AudioRecorder } from 'expo-audio';");
    expect(staffCapture).toContain('requestRecordingPermissionsAsync');
    expect(optionalFs).toContain("require('expo-file-system/legacy')");
  });

  it('records at the flattened HIGH_QUALITY preset and cleans up recording files', () => {
    expect(staffCapture).toContain('prepareToRecordAsync(audio.RecordingPresets.HIGH_QUALITY)');
    expect(staffCapture).toContain('deleteVoiceRecording');
    expect(staffCapture).toContain('void deleteVoiceRecording(voiceMemoRef.current?.uri ?? null);');
    // A full active list never trims saved captures to make room (#9536).
    // The storage suite verifies voice files survive archive and are purged on sign-out.
    expect(capture).not.toMatch(/\.slice\(0, MAX_QUICK_(NOTES|TASKS)\)/);
    expect(staffCapture).not.toMatch(/\.slice\(0, MAX_QUICK_(NOTES|TASKS)\)/);
    expect(capture).toContain("deleteAsync(uri, { idempotent: true })");
    expect(capture).toContain('serializedPerScope');
  });

  it('declares the microphone permissions the voice shortcut needs', () => {
    expect(config).toContain('NSMicrophoneUsageDescription');
    expect(config).toContain("'RECORD_AUDIO'");
    expect(config).toContain("'expo-audio',");
  });

  it('meets touch-target and keyboard chrome conventions', () => {
    const inputs = staffCapture.match(/<TextInput/g)?.length ?? 0;
    const themedKeyboards = staffCapture.match(/keyboardAppearance=\{theme\.appearance\}/g)?.length ?? 0;
    expect(inputs).toBeGreaterThan(0);
    expect(themedKeyboards).toBe(inputs);
    expect(staffCapture).toContain('minimumTouchTarget');
  });


  it('opens the Guide for every hat per the product policy', () => {
    expect(drawer).toContain('<CompassPanel');
    expect(drawer).not.toContain('<QuickActionsPanel');
    expect(drawer).not.toContain('Open shortcuts');
    expect(drawer).not.toContain('Close shortcuts');
  });
});

// ---------------------------------------------------------------------------
// Reduce Motion (A11Y-UG-QUICK-ACTIONS-DRAWER-IGNORES-REDUCE-MOTION-20260920)
//
// The contract block above reads the drawer as text. This block runs it: the
// mobile package tests in plain node with no React renderer and no DOM
// (vitest.config.mts), so the smallest honest harness is a synchronous hook
// host plus stubs for the native and service boundaries the drawer imports.
// Everything under test — snapTo, the pan responder, the Android back
// handler, the magic-tap opener and the scrim's close button — is the shipped
// code, reached through the same entry points a device uses.
// ---------------------------------------------------------------------------

const harness = vi.hoisted(() => {
  type EffectSlot = { deps: readonly unknown[] | undefined; cleanup: (() => void) | void };
  const state = {
    reduceMotion: false,
    exitBand: false,
    compassEngaged: false,
    pathname: '/messages',
    homeDrawerReveal: 0,
    insetRight: 0,
    app: { mode: 'authenticated', chapterRoles: [] as string[], organizationRoles: [] as string[], previewHat: null as string | null, locked: false, privacyCovered: false, session: { user: { id: 'member-1' } }, chapterMemberships: [] },
    slots: [] as unknown[],
    effects: [] as EffectSlot[],
    queue: [] as Array<() => void>,
    index: 0,
    effectIndex: 0,
    tree: null as React.ReactNode,
    body: (() => null) as () => React.ReactNode,
    rendering: false,
  };
  const renderAgain = Symbol('render-again');

  function sameDeps(left: readonly unknown[] | undefined, right: readonly unknown[] | undefined) {
    if (!left || !right || left.length !== right.length) return false;
    return left.every((value, index) => Object.is(value, right[index]));
  }

  function render() {
    // React restarts a render-phase state update before rendering children.
    // The held-scope hook uses that pattern; recursing into this fake render
    // instead would let the abandoned call allocate a second set of slots.
    for (let attempt = 0; attempt < 25; attempt += 1) {
      state.index = 0;
      state.effectIndex = 0;
      state.rendering = true;
      try { state.tree = state.body(); break; }
      catch (error: unknown) { if (error !== renderAgain) throw error; }
      finally { state.rendering = false; }
      if (attempt === 24) throw new Error('Too many render-phase updates');
    }
    // Effects commit after the render, as React runs them.
    for (const run of state.queue.splice(0)) run();
    return state.tree;
  }

  const hooks = {
    useState<T>(initial: T): [T, (next: T | ((previous: T) => T)) => void] {
      const index = state.index++;
      if (index >= state.slots.length) state.slots[index] = initial;
      const set = (next: T | ((previous: T) => T)) => {
        const previous = state.slots[index] as T;
        const value = typeof next === 'function' ? (next as (value: T) => T)(previous) : next;
        if (Object.is(value, previous)) return;
        state.slots[index] = value;
        if (state.rendering) throw renderAgain;
        render();
      };
      return [state.slots[index] as T, set];
    },
    useRef<T>(initial: T) {
      const index = state.index++;
      if (index >= state.slots.length) state.slots[index] = { current: initial };
      return state.slots[index] as { current: T };
    },
    useMemo<T>(factory: () => T, deps: readonly unknown[]) {
      const index = state.index++;
      const previous = state.slots[index] as { value: T; deps: readonly unknown[] } | undefined;
      if (previous && sameDeps(previous.deps, deps)) return previous.value;
      const value = factory();
      state.slots[index] = { value, deps };
      return value;
    },
    useCallback<T>(callback: T, deps: readonly unknown[]): T {
      return hooks.useMemo(() => callback, deps);
    },
    useEffect(fn: () => (() => void) | void, deps?: readonly unknown[]) {
      const index = state.effectIndex++;
      const previous = state.effects[index];
      if (previous && sameDeps(previous.deps, deps)) return;
      state.effects[index] = { deps, cleanup: previous?.cleanup };
      state.queue.push(() => {
        if (previous?.cleanup) previous.cleanup();
        state.effects[index] = { deps, cleanup: fn() };
      });
    },
  };

  function reset() {
    state.reduceMotion = false;
    state.slots = [];
    state.effects = [];
    state.queue = [];
    state.index = 0;
    state.effectIndex = 0;
    state.tree = null;
    state.rendering = false;
  }

  return { state, hooks, render, reset };
});

const native = vi.hoisted(() => {
  type Listener = (event: { value: number }) => void;
  class Value {
    private listeners = new Map<string, Listener>();
    private nextId = 1;
    constructor(public value: number) {}
    setValue(next: number) {
      native.setValues.push(next);
      this.value = next;
      for (const listener of this.listeners.values()) listener({ value: next });
    }
    addListener(listener: Listener) {
      const id = `${this.nextId++}`;
      this.listeners.set(id, listener);
      return id;
    }
    removeListener(id: string) { this.listeners.delete(id); }
    stopAnimation(callback?: (value: number) => void) { callback?.(this.value); }
    interpolate({ inputRange, outputRange }: { inputRange: number[]; outputRange: number[] }) {
      const source = this;
      return {
        // Read live, so a test sees exactly what the panel would paint.
        get current() {
          const [inLow = 0, inHigh = 1] = inputRange;
          const [outLow = 0, outHigh = 1] = outputRange;
          const ratio = (source.value - inLow) / (inHigh - inLow);
          return outLow + (outHigh - outLow) * ratio;
        },
      };
    }
  }
  type Timing = {
    value: Value;
    config: { toValue: number; duration: number; useNativeDriver: boolean };
    callback: ((result: { finished: boolean }) => void) | null;
    stopped: boolean;
  };
  const native = {
    Value,
    os: 'ios' as string,
    timings: [] as Timing[],
    setValues: [] as number[],
    backHandlers: [] as Array<() => boolean>,
  };
  return native;
});

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  ...harness.hooks,
}));
vi.mock('react-native', () => ({
  Animated: {
    Value: native.Value,
    timing: (value: InstanceType<typeof native.Value>, config: { toValue: number; duration: number; useNativeDriver: boolean }) => {
      const entry = { value, config, callback: null as ((result: { finished: boolean }) => void) | null, stopped: false };
      native.timings.push(entry);
      return {
        start: (callback?: (result: { finished: boolean }) => void) => { entry.callback = callback ?? null; },
        stop: () => {
          if (entry.stopped) return;
          entry.stopped = true;
          entry.callback?.({ finished: false });
        },
      };
    },
    View: 'Animated.View',
  },
  BackHandler: {
    addEventListener: (_name: string, handler: () => boolean) => {
      native.backHandlers.push(handler);
      return { remove: () => { native.backHandlers = native.backHandlers.filter((entry) => entry !== handler); } };
    },
  },
  Easing: { bezier: () => (part: number) => part },
  Keyboard: { dismiss: () => undefined },
  Platform: {
    get OS() { return native.os; },
    select: (map: Record<string, unknown>) => map[native.os] ?? map.default,
  },
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: { create: (sheet: unknown) => sheet, absoluteFill: {}, hairlineWidth: 1 },
  Text: 'Text',
  TextInput: 'TextInput',
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  View: 'View',
}));
vi.mock('react-native-gesture-handler', async () => await import('../testing/panGestureStandIn'));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => harness.state.reduceMotion }));
type ReadingRegionsModule = typeof import('../lib/readingRegions');
vi.mock('../lib/readingRegions', async (original) => ({
  ...await original<ReadingRegionsModule>(),
  useReadingRegions: () => null,
  useSideTabs: () => harness.state.insetRight > 0,
}));
vi.mock('../lib/tabRootExitBand', () => ({ useTabRootExitBand: () => harness.state.exitBand }));
vi.mock('../lib/chrome', () => ({
  contentStartInset: (safeAreaTop: number) => safeAreaTop + 28,
  quickActionsGestureBandTop: () => 800,
  setCompassDrawerEngaged: (next: boolean) => { harness.state.compassEngaged = next; },
  readHomeDrawerReveal: () => harness.state.homeDrawerReveal,
  useHomeDrawerShown: () => harness.state.homeDrawerReveal > 0,
}));
vi.mock('expo-router', () => ({ usePathname: () => harness.state.pathname, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: harness.state.insetRight }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('./CompassPanel', () => ({ CompassPanel: () => null }));
// expo-blur, expo-linear-gradient and masked-view are native modules that ship
// untranspiled JSX; the ramp's own contract is asserted in chromeContract.test.ts.
vi.mock('./TopChrome', () => ({ TopRamp: () => null }));
vi.mock('./ui', () => ({ Body: () => null, Button: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ appearance: 'light' }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), warning: vi.fn(), impact: vi.fn() } }));
vi.mock('../services/supabase', () => ({ sendMemberMessage: vi.fn(), startMemberConversation: vi.fn() }));
vi.mock('../services/quickCapture', () => ({
  addQuickNote: vi.fn(),
  createQuickTask: vi.fn(),
  deleteVoiceRecording: vi.fn(),
  loadQuickNoteLists: vi.fn(async () => ({ active: [], archived: [] })),
  loadQuickTaskLists: vi.fn(async () => ({ active: [], archived: [] })),
  setQuickNoteArchived: vi.fn(),
  saveQuickTasks: vi.fn(),
  MAX_QUICK_TASKS: 5,
  QUICK_NOTE_BODY_LIMIT: 500,
  QUICK_TASK_TITLE_LIMIT: 80,
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => harness.state.app }));

const { QuickActionsDrawer } = await import('./QuickActionsDrawer');
const { cancelPan, dragPan, edgePan, panelPan, pans, startsPan } = await import('../testing/panGestureStandIn');
const WINDOW = { width: 390, height: 844 };

type Element = React.ReactElement<{
  children?: React.ReactNode;
  style?: unknown;
  accessibilityLabel?: string;
  accessibilityElementsHidden?: boolean;
  onPress?: () => void;
  onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
}>;

function elements(node: React.ReactNode, visibleOnly = false): Element[] {
  if (Array.isArray(node)) return node.flatMap((child: React.ReactNode) => elements(child, visibleOnly));
  if (!React.isValidElement(node)) return [];
  const element = node as Element;
  // A privacy/session check can retain a concealed owner. Its controls and
  // interpolated positions are not visible or reachable while it is hidden.
  if (visibleOnly && (element.props.accessibilityElementsHidden || styleObjects(element.props.style).some((entry) => entry.display === 'none'))) return [element];
  return [element, ...elements(element.props.children, visibleOnly)];
}

function styleObjects(style: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(style)) return style.flatMap(styleObjects);
  return style && typeof style === 'object' ? [style as Record<string, unknown>] : [];
}

/** The live interpolated number the named animated style would paint, if any. */
function animatedStyle(pick: (entry: Record<string, unknown>) => unknown): number | null {
  for (const element of elements(harness.state.tree, true)) {
    if (element.type !== 'Animated.View') continue;
    for (const entry of styleObjects(element.props.style)) {
      const candidate = pick(entry) as { current?: number } | undefined;
      if (candidate && typeof candidate.current === 'number') return candidate.current;
    }
  }
  return null;
}

const DRAWER_WIDTH = Math.min(390 * 0.86, 400);

/** Everything the record's acceptance names, read back off the live tree. */
function resting() {
  const tree = elements(harness.state.tree, true);
  return {
    // `engaged`: the overlay only mounts while the drawer is engaged, and it is
    // what hides the background from assistive tech.
    engaged: tree.some((element) => element.props.accessibilityElementsHidden === true)
      && tree.some((element) => element.props.accessibilityLabel === 'Close the Guide'),
    // `open`: once it rests open the edge no longer listens; the panel does.
    open: !edgePan().on,
    panelOffset: animatedStyle((entry) => (entry.transform as Array<{ translateX?: unknown }> | undefined)?.[0]?.translateX),
    scrimOpacity: animatedStyle((entry) => entry.opacity),
  };
}

function mountDrawer() {
  harness.state.body = () => QuickActionsDrawer({ children: null });
  harness.render();
}

function magicTap() {
  const opener = elements(harness.state.tree).find((element) => element.props.onAccessibilityAction);
  opener!.props.onAccessibilityAction!({ nativeEvent: { actionName: 'magicTap' } });
}

function pressScrimClose() {
  const close = elements(harness.state.tree).find((element) => element.props.accessibilityLabel === 'Close the Guide');
  close!.props.onPress!();
}

function hardwareBack() {
  return native.backHandlers.at(-1)!();
}

/** Run the pending eased transition to its end, as the driver would. */
function finishAnimation() {
  const entry = native.timings.at(-1)!;
  entry.value.setValue(entry.config.toValue);
  entry.callback!({ finished: true });
}

beforeEach(() => {
  harness.reset();
  harness.state.pathname = '/messages';
  harness.state.homeDrawerReveal = 0;
  harness.state.exitBand = false;
  harness.state.insetRight = 0;
  harness.state.app = { mode: 'authenticated', chapterRoles: [], organizationRoles: [], previewHat: null, locked: false, privacyCovered: false, session: { user: { id: 'member-1' } }, chapterMemberships: [] };
  native.timings = [];
  native.setValues = [];
  native.backHandlers = [];
  pans.made = [];
  vi.stubGlobal('React', React);
  mountDrawer();
});

describe('quick-actions drawer honours Reduce Motion', () => {
  it('reads the shared Reduce Motion helper rather than its own probe', () => {
    expect(drawer).toContain("import { useReduceMotion } from '../lib/reduceMotion'");
    expect(drawer).toContain('const reduceMotion = useReduceMotion()');
    // Read through a ref: the back handler and the pan responder both capture
    // a snapTo from an earlier render.
    expect(drawer).toContain('reduceMotionRef.current = reduceMotion;');
    expect(drawer).toContain('if (reduceMotionRef.current) {');
    expect(drawer).not.toContain('AccessibilityInfo');
  });

  it('keeps the 360ms eased transition when the setting is off', () => {
    magicTap();
    expect(native.timings).toHaveLength(1);
    expect(native.timings[0]!.config).toMatchObject({ toValue: 1, duration: 360, useNativeDriver: true });
  });

  it('opens and closes without a timed transition when the setting is on', () => {
    harness.state.reduceMotion = true;
    harness.render();

    magicTap();
    expect(native.timings).toHaveLength(0);
    expect(native.setValues).toContain(1);
    expect(resting()).toMatchObject({ engaged: true, open: true, panelOffset: 0, scrimOpacity: 1 });

    pressScrimClose();
    expect(native.timings).toHaveLength(0);
    expect(native.setValues.at(-1)).toBe(0);
    expect(resting()).toMatchObject({ engaged: false, open: false });
  });

  it('takes the Android hardware-back path immediately too', () => {
    harness.state.reduceMotion = true;
    harness.render();

    magicTap();
    expect(hardwareBack()).toBe(true);
    expect(native.timings).toHaveLength(0);
    expect(native.setValues.at(-1)).toBe(0);
    expect(resting()).toMatchObject({ engaged: false, open: false });
  });

  it('completes a release gesture immediately in both directions', () => {
    harness.state.reduceMotion = true;
    harness.render();

    // Drag most of the way open, then fling open.
    dragPan(edgePan(), -300, -1000);
    expect(native.timings).toHaveLength(0);
    expect(resting()).toMatchObject({ engaged: true, open: true, panelOffset: 0, scrimOpacity: 1 });

    // Drag most of the way closed, then let go.
    dragPan(panelPan(), 250, 500);
    expect(native.timings).toHaveLength(0);
    expect(native.setValues.at(-1)).toBe(0);
    expect(resting()).toMatchObject({ engaged: false, open: false });
  });

  it('settles the panel, scrim and drawer state exactly where the animated path leaves them', () => {
    magicTap();
    finishAnimation();
    const animatedOpen = resting();
    pressScrimClose();
    finishAnimation();
    const animatedClosed = resting();

    harness.reset();
    native.timings = [];
    native.setValues = [];
    native.backHandlers = [];
    pans.made = [];
    mountDrawer();
    harness.state.reduceMotion = true;
    harness.render();

    magicTap();
    expect(resting()).toEqual(animatedOpen);
    pressScrimClose();
    expect(resting()).toEqual(animatedClosed);
  });

  it('applies a mid-session setting change to the next transition with no remount', () => {
    magicTap();
    expect(native.timings).toHaveLength(1);
    finishAnimation();

    // The device setting flips; useReduceMotion republishes and the drawer
    // re-renders. The back handler still holds the snapTo it captured when the
    // drawer engaged, so only the ref can carry the new value into it.
    harness.state.reduceMotion = true;
    harness.render();

    expect(hardwareBack()).toBe(true);
    expect(native.timings).toHaveLength(1);
    expect(native.setValues.at(-1)).toBe(0);
    expect(resting()).toMatchObject({ engaged: false, open: false });
  });
});

describe('interrupted Guide transitions', () => {
  it('uncovers Messages when the closing animation stops just before the end', () => {
    magicTap();
    finishAnimation();
    pressScrimClose();
    const closing = native.timings.at(-1)!;
    closing.value.setValue(0.04);
    expect(resting()).toMatchObject({ engaged: true, scrimOpacity: 0.04 });

    closing.callback!({ finished: false });

    expect(resting()).toEqual({ engaged: false, open: false, panelOffset: null, scrimOpacity: null });
  });

  it.each([false, true])('ignores a superseded close during a new drag (finished=%s)', (finished) => {
    magicTap();
    finishAnimation();
    pressScrimClose();
    const closing = native.timings.at(-1)!;
    closing.value.setValue(0.4);

    const pan = panelPan();
    pan.start();
    pan.update({ translationX: -80, velocityX: 0 });
    const dragged = resting();
    expect(dragged).toMatchObject({ engaged: true, open: true });

    closing.callback!({ finished });

    expect(resting()).toEqual(dragged);
    pan.end({ translationX: -80, velocityX: -1000 }, true);
    finishAnimation();
    expect(resting()).toMatchObject({ engaged: true, open: true, scrimOpacity: 1 });
  });
});

describe('Guide input recovery', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('uncovers Messages when the closing snap never reports completion', () => {
    magicTap();
    finishAnimation();
    pressScrimClose();
    const closing = native.timings.at(-1)!;
    closing.value.setValue(0.04);

    vi.advanceTimersByTime(360);
    expect(resting().engaged).toBe(true);
    vi.advanceTimersByTime(250);

    expect(resting()).toEqual({ engaged: false, open: false, panelOffset: null, scrimOpacity: null });
    closing.callback!({ finished: true });
    expect(resting().engaged).toBe(false);
  });

  it('recovers an abandoned edge drag and ignores its late release', () => {
    harness.state.reduceMotion = true;
    harness.render();
    const pan = edgePan();
    pan.start();
    vi.advanceTimersByTime(1500);
    pan.update({ translationX: -35, velocityX: 0 });
    vi.advanceTimersByTime(1500);
    expect(resting().engaged).toBe(true);

    vi.advanceTimersByTime(600);
    expect(resting().engaged).toBe(false);
    pan.end({ translationX: -35, velocityX: -2000 }, true);
    expect(resting()).toEqual({ engaged: false, open: false, panelOffset: null, scrimOpacity: null });
  });
});

// UX-UNIONGROUND-PHONE-COMPASS-HARD-TO-FIND-AND-OPEN-20261224: the swipe was
// often not recognized, or the panel came part of the way and went back.
describe('the swipe that opens Guide', () => {
  const starts = (at: { x: number; y: number }, by: { dx: number; dy: number }) => startsPan(edgePan(), WINDOW, at, by);

  it('starts at the right edge, not in the page or on the tab bar', () => {
    expect(starts({ x: 355, y: 300 }, { dx: -10, dy: 2 })).toBe(true);
    expect(starts({ x: 340, y: 300 }, { dx: -10, dy: 2 })).toBe(false);
    expect(starts({ x: 355, y: 805 }, { dx: -10, dy: 0 })).toBe(false);
  });

  it('starts beside the side tabs of an iPhone Duo, not only under them', () => {
    harness.state.insetRight = 84;
    harness.render();
    // The tabs hold the last 84 points; the finger lands on the page beside them.
    expect(starts({ x: 390 - 84 - 30, y: 300 }, { dx: -10, dy: 2 })).toBe(true);
    expect(starts({ x: 390 - 84 - 60, y: 300 }, { dx: -10, dy: 2 })).toBe(false);
  });

  it('leaves a list that scrolls up or down alone, and changes nothing until a drag starts', () => {
    expect(starts({ x: 380, y: 300 }, { dx: -10, dy: 30 })).toBe(false);
    edgePan().finalize({ translationX: 0, velocityX: 0 }, false);
    expect(native.timings).toHaveLength(0);
    expect(resting()).toEqual({ engaged: false, open: false, panelOffset: null, scrimOpacity: null });
  });

  it('stays the same gesture while the drag it began mounts the panel', () => {
    const pan = edgePan();
    pan.start();
    pan.update({ translationX: -60, velocityX: 0 });
    expect(resting().engaged).toBe(true);
    expect(edgePan()).toBe(pan);
    expect(pan.on).toBe(true);
  });

  it.each([
    { name: 'opens after a slow drag of a quarter', dx: -DRAWER_WIDTH * 0.26, speed: 0, target: 1 },
    { name: 'goes back after a slow drag of less', dx: -DRAWER_WIDTH * 0.2, speed: 0, target: 0 },
    { name: 'opens on a short flick', dx: -30, speed: -600, target: 1 },
    { name: 'goes back when the finger flicks back', dx: -DRAWER_WIDTH * 0.6, speed: 600, target: 0 },
  ])('$name', ({ dx, speed, target }) => {
    dragPan(edgePan(), dx, speed);
    expect(native.timings.at(-1)!.config.toValue).toBe(target);
    finishAnimation();
    expect(resting()).toMatchObject(target === 1 ? { engaged: true, open: true, scrimOpacity: 1 } : { engaged: false, open: false });
  });

  // On an iPhone Duo the listener on the natively driven value stayed at 0
  // through a whole drag, so a slow one always went back.
  it('decides from the finger, never from a listener on the native value', () => {
    expect(drawer).not.toContain('addListener(({ value })');
    dragPan(edgePan(), -DRAWER_WIDTH * 0.6, -40);
    expect(native.timings.at(-1)!.config.toValue).toBe(1);
  });

  it('settles on the nearer side when the system ends the drag', () => {
    const pan = edgePan();
    pan.start();
    pan.update({ translationX: -DRAWER_WIDTH * 0.7, velocityX: 0 });
    cancelPan(pan, -DRAWER_WIDTH * 0.7, 0);
    expect(native.timings.at(-1)!.config.toValue).toBe(1);
  });

  // Android's back swipe starts in the same strip, and the system takes it over.
  it('does not open on the speed of a drag the system took away', () => {
    const pan = edgePan();
    pan.start();
    pan.update({ translationX: -12, velocityX: -900 });
    cancelPan(pan, -12, -900);
    expect(native.timings.at(-1)!.config.toValue).toBe(0);
    finishAnimation();
    expect(resting()).toMatchObject({ engaged: false, open: false });
  });

  it('lets a finger catch the panel while it closes and pull it back out', () => {
    magicTap();
    finishAnimation();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    pressScrimClose();
    // Half of the 360 ms have passed; the native driver reports no position.
    clock.mockReturnValue(1180);
    expect(startsPan(panelPan(), WINDOW, { x: 200, y: 300 }, { dx: -12, dy: 2 })).toBe(true);
    const pan = panelPan();
    pan.start();
    pan.update({ translationX: 0, velocityX: 0 });
    expect(resting().scrimOpacity).toBeCloseTo(0.5);
    pan.update({ translationX: -DRAWER_WIDTH * 0.4, velocityX: 0 });
    pan.end({ translationX: -DRAWER_WIDTH * 0.4, velocityX: 0 }, true);
    expect(native.timings.at(-1)!.config.toValue).toBe(1);
    clock.mockRestore();
  });

  it('knows where the panel is when a close interrupts an opening', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    magicTap();
    clock.mockReturnValue(1270); // three quarters open
    pressScrimClose();
    clock.mockReturnValue(1450); // half of the way back
    const pan = panelPan();
    pan.start();
    pan.update({ translationX: 0, velocityX: 0 });
    expect(resting().scrimOpacity).toBeCloseTo(0.375);
    clock.mockRestore();
  });

  it('is not ended by the other pan, which never started', () => {
    const edge = edgePan();
    const panel = panelPan();
    panel.start();
    panel.update({ translationX: -20, velocityX: 0 });
    const before = native.timings.length;
    edge.finalize({ translationX: 0, velocityX: 0 }, false);
    expect(native.timings).toHaveLength(before);
    expect(resting().engaged).toBe(true);
  });

  it('closes with a drag to the right that starts on the open panel, not with a scroll in it', () => {
    magicTap();
    finishAnimation();
    expect(startsPan(panelPan(), WINDOW, { x: 200, y: 300 }, { dx: 12, dy: 2 })).toBe(true);
    expect(startsPan(panelPan(), WINDOW, { x: 200, y: 300 }, { dx: 12, dy: 40 })).toBe(false);
    dragPan(panelPan(), DRAWER_WIDTH * 0.4, 0);
    finishAnimation();
    expect(resting()).toMatchObject({ engaged: false, open: false });
  });
});

describe('every-hat Guide panel and session/route dismissal', () => {
  const hats = ['member', 'steward', 'coordinator', 'advisor', 'admin', 'vp'];
  it.each(hats)('PREVIEW %s opens the Guide from the edge gesture', (hat) => {
    harness.state.app.mode = 'preview';
    harness.state.app.previewHat = hat;
    openFromEdge();
    expectPanel();
  });
  it.each(hats)('SAMPLE/authenticated %s opens the Guide from the edge gesture', (hat) => {
    harness.state.app.chapterRoles = hat === 'member' ? [] : [hat];
    openFromEdge();
    expectPanel();
  });
  it.each(['steward', 'coordinator', 'advisor', 'admin', 'vp'])('organization-only %s opens the Guide', (hat) => {
    harness.state.app.organizationRoles = [hat];
    openFromEdge();
    expectPanel();
  });
  // Home's right edge opens Compass for
  // every hat, as every other screen's does.
  it.each(hats)('SAMPLE/authenticated %s opens Guide from the edge gesture on Home', (hat) => {
    harness.state.app.chapterRoles = hat === 'member' ? [] : [hat];
    harness.state.pathname = '/home';
    openFromEdge();
    expectPanel();
  });
  // #14124: VoiceOver's magic tap stands down while All
  // features shows on Home, as the edge swipe does (the next test).
  it('keeps the magic tap from opening Guide over All tools on Home', () => {
    harness.state.pathname = '/home';
    harness.state.reduceMotion = true;
    harness.state.homeDrawerReveal = 1;
    harness.render();
    magicTap();
    harness.render();
    expect(elements(harness.state.tree).filter((e) => e.type === CompassPanel)).toHaveLength(0);
    harness.state.homeDrawerReveal = 0;
    magicTap();
    harness.render();
    expectPanel();
  });
  // #14101: on a 360 dp Android phone the strip of Home beside an
  // open All features is 61 dp and the Compass edge band 64 dp, so Compass
  // stands down while a Home drawer shows and Home keeps the whole edge.
  it.each([0.02, 1])('leaves the edge to Home while All tools shows (reveal %s)', (reveal) => {
    harness.state.pathname = '/home';
    harness.state.homeDrawerReveal = reveal;
    harness.state.reduceMotion = true;
    harness.render();
    const claimed = () => startsPan(edgePan(), WINDOW, { x: 370, y: 250 }, { dx: -30, dy: 0 });
    expect(claimed()).toBe(false);
    harness.state.homeDrawerReveal = 0;
    harness.render();
    expect(claimed()).toBe(true);
  });
  it.each(['/sign-in', '/mfa-challenge', '/auth/callback', '/compass'])('disarms and dismisses on %s for staff too', (path) => {
    harness.state.app.chapterRoles = ['steward'];
    openFromEdge();
    harness.state.pathname = path;
    harness.render();
    expect(resting().engaged).toBe(false);
    expect(elements(harness.state.tree).filter((e) => e.type === CompassPanel)).toHaveLength(0);
  });
  it.each(['locked', 'privacyCovered'] as Array<'locked' | 'privacyCovered'>)('dismisses immediately on %s', (cover) => {
    openFromEdge();
    harness.render();
    // The DEMO pill's tip steps aside while the panel is up (#12338 follow-up).
    expect(harness.state.compassEngaged).toBe(true);
    harness.state.app[cover] = true;
    harness.render();
    expect(resting().engaged).toBe(false);
    expect(harness.state.compassEngaged).toBe(false);
    expect(native.backHandlers).toHaveLength(0);
  });
  // Ledger 1178 (#12667, nit 3): a normal close hands the DEMO tip back.
  it('clears the Guide flag the DEMO tip reads when the drawer closes normally', () => {
    openFromEdge();
    harness.render();
    expect(harness.state.compassEngaged).toBe(true);
    pressScrimClose();
    harness.render();
    expect(resting().engaged).toBe(false);
    expect(harness.state.compassEngaged).toBe(false);
  });
  it('clears the Guide flag only once an eased close has finished', () => {
    harness.render();
    magicTap();
    finishAnimation();
    harness.render();
    expect(harness.state.compassEngaged).toBe(true);
    pressScrimClose();
    harness.render();
    expect(harness.state.compassEngaged).toBe(true);
    finishAnimation();
    harness.render();
    expect(harness.state.compassEngaged).toBe(false);
  });
});

const { CompassPanel } = await import('./CompassPanel');
function openFromEdge() {
  harness.state.reduceMotion = true;
  harness.render();
  expect(startsPan(edgePan(), WINDOW, { x: 370, y: 250 }, { dx: -30, dy: 0 })).toBe(true);
  dragPan(edgePan(), -300, -1000);
}
function expectPanel() {
  const panels = elements(harness.state.tree).filter((e) => e.type === CompassPanel);
  expect(panels).toHaveLength(1);
  expect(panels[0]?.props).toMatchObject({ inDrawer: true });
  expect(resting().engaged).toBe(true);
  expect(elements(harness.state.tree).some((e) => /shortcuts/i.test(e.props.accessibilityLabel ?? ''))).toBe(false);
}

// #11072: under the store demo's labelled Exit demo (a store-demo
// session with no role pill, on a tab root) Close Compass started on the plain
// content line (59 + 28 = 87), 20pt inside the Exit tap band, which runs from
// max(59 - 8, 4) = 51 for 56pt, to 107. The panel's close row now starts on the
// pushed-screen line below that band, as Screen and Home's drawers do.
describe('Close Guide under the store demo Exit demo', () => {
  const closeRowTop = () => {
    const close = elements(harness.state.tree).find((element) => (element.props as { label?: string }).label === 'Close the Guide');
    return (close!.props as { topPad?: number }).topPad;
  };

  it.each(['/home', '/messages', '/pulse', '/work'])('starts the close row below the Exit tap band on %s, and on the one line without it', (path) => {
    harness.state.pathname = path;
    harness.render();
    magicTap();
    expect(closeRowTop()).toBe(87);
    harness.state.exitBand = true;
    harness.render();
    expect(closeRowTop()).toBeGreaterThanOrEqual(51 + 56);
    expect(closeRowTop()).toBe(123);
  });
});
