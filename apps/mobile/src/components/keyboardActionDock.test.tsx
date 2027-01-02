// @vitest-environment jsdom
import { act, createElement as h, type PropsWithChildren, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// UX-UNIONGROUND-NATIVE-LARGEST-TEXT-SHORT-IPHONE-ACTION-STAYS-UNDER-KEYBOARD-20261130:
// the real ScreenKeyboardReveal, keyboard reveal hook and keyboard action dock
// against a fake keyboard, scroll view and measured frames. At the largest
// text size on compact windows a block whose actions cannot clear the
// keyboard docks them on the keyboard's top edge, and the page keeps the
// field's last rows in view above that row (#11092).

type ShowEvent = { endCoordinates: { screenY: number; height: number } };
type Frame = { top: number; height: number };
type Measure = (x: number, y: number, width: number, height: number) => void;
const native = vi.hoisted(() => ({
  platform: 'ios' as 'ios' | 'android',
  visible: false,
  keyboardTop: 0,
  windowHeight: 667,
  listeners: [] as { event: string; handler: (event: ShowEvent) => void; removed: boolean }[],
  frames: { block: { top: 0, height: 0 }, field: { top: 0, height: 0 } } as Record<'block' | 'field', Frame>,
  dockLayout: null as ((event: { nativeEvent: { layout: { height: number } } }) => void) | null,
  // Screen's dock frame in the window (its bottom may sit above the window's,
  // over a tab bar or home indicator), and its layout event.
  hostFrame: null as Frame | null,
  hostLayout: null as (() => void) | null,
  // The page sheet's own size, as AdaptiveModal is told it.
  sheetLayout: null as ((event: { nativeEvent: { layout: { width: number; height: number } } }) => void) | null,
}));
const scroll = vi.hoisted(() => ({ offset: { current: 0 }, scrollTo: vi.fn<(options: { y: number; animated: boolean }) => void>() }));

vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  const measured = (frame: () => Frame) => ({ measureInWindow: (callback: Measure) => { const { top, height } = frame(); callback(0, top - scroll.offset.current, 390, height); } });
  const targets: Record<string, ReturnType<typeof measured>> = {
    block: measured(() => native.frames.block),
    field: measured(() => native.frames.field),
  };
  const windowFrame = { measureInWindow: (callback: Measure) => { const frame = native.hostFrame ?? { top: 0, height: native.windowHeight }; callback(0, frame.top, 390, frame.height); } };
  const refs = new Map<unknown, (node: unknown) => void>();
  const attach = (ref: unknown, node: unknown) => {
    if (typeof ref === 'function') ref(node);
    else if (ref && typeof ref === 'object') (ref as { current: unknown }).current = node;
  };
  function View({ ref, testID, onLayout, ...props }: PropsWithChildren<Record<string, unknown> & { ref?: unknown; testID?: string; onLayout?: (event: { nativeEvent: { layout: { width?: number; height: number } } }) => void }>) {
    if (testID === 'page-sheet-frame') native.sheetLayout = onLayout ?? null;
    if (testID === 'keyboard-action-dock') native.dockLayout = onLayout ?? null;
    if (props.pointerEvents === 'box-none') native.hostLayout = onLayout ? () => onLayout({ nativeEvent: { layout: { height: 0 } } }) : null;
    const bottom = (standIn.StyleSheet.flatten(props.style) as { bottom?: number }).bottom;
    let wrapper = refs.get(ref);
    if (ref && !wrapper) {
      wrapper = (node: unknown) => attach(ref, node ? (testID && targets[testID]) || windowFrame : null);
      refs.set(ref, wrapper);
    }
    return h('div', { ref: wrapper, 'data-testid': testID, 'data-bottom': bottom, 'aria-hidden': props.accessibilityElementsHidden ? 'true' : undefined }, props.children as ReactNode);
  }
  // A vertical scroll area shows its height cap, as the dock's notice uses one.
  function ScrollView({ testID, style, horizontal, children }: PropsWithChildren<{ testID?: string; style?: unknown; horizontal?: boolean }>) {
    const maxHeight = (standIn.StyleSheet.flatten(style) as { maxHeight?: number }).maxHeight;
    return h('div', { 'data-testid': testID, 'data-max-height': maxHeight, 'data-horizontal': horizontal ? 'true' : undefined }, children as ReactNode);
  }
  return {
    ...standIn,
    View,
    ScrollView,
    Platform: { get OS() { return native.platform; } },
    Keyboard: {
      isVisible: () => native.visible,
      metrics: () => (native.visible ? { screenX: 0, screenY: native.keyboardTop, width: 390, height: native.windowHeight - native.keyboardTop } : undefined),
      addListener: (event: string, handler: (event: ShowEvent) => void) => {
        const entry = { event, handler, removed: false };
        native.listeners.push(entry);
        return { remove: () => { entry.removed = true; } };
      },
    },
  };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ card: '#FFFFFF', border: '#827486' }) }));

import { Pressable, Text, View } from 'react-native';
import { Modal } from './AdaptiveModal';
import { DockedActions, KeyboardDockHost, noticeRoom } from './KeyboardActionDock';
import { useKeyboardRevealBlocks, REVEAL_FIELD_KEPT } from './keyboardRevealBlocks';
import { KEYBOARD_REVEAL_MARGIN, ScreenKeyboardReveal } from './ScreenKeyboardReveal';
import { Dimensions, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

type Window = { name: string; platform: 'ios' | 'android'; height: number; keyboard: number; minTop: number };
// The compact windows from keyboardRevealBlocks.test.ts.
const SHORT_IPHONE: Window = { name: 'iPhone SE (short)', platform: 'ios', height: 667, keyboard: 260, minTop: 80 };
const SMALL_ANDROID: Window = { name: 'small Android (360 x 640)', platform: 'android', height: 640, keyboard: 300, minTop: 56 };
// The docked row at the largest text size: one line of buttons and padding.
const DOCK_HEIGHT: Record<'ios' | 'android', number> = { ios: 94, android: 72 };

let field: { onFocus: () => void; onBlur: () => void } | null = null;
let view: Rendered | null = null;

function Form({ actions, dock = true, notice }: { actions: string[]; dock?: boolean; notice?: string }) {
  const reveal = useKeyboardRevealBlocks()('notes', { dock });
  field = reveal.field;
  return h(View, { ...reveal.block, testID: 'block' },
    h(View, { ref: reveal.field.ref as never, testID: 'field' }),
    h(View, { ...reveal.hiddenWhileDocked, testID: 'page-actions' }, actions.map((label) => h(Pressable, { key: label, accessibilityLabel: label, onPress: () => undefined }))),
    h(DockedActions, { docked: reveal.docked, notice: notice ? h(Text, null, notice) : undefined }, actions.map((label) => h(Pressable, { key: label, accessibilityLabel: label, onPress: () => undefined }))));
}

async function mount(window: Window, actions: string[], dock = true, notice?: string) {
  native.platform = window.platform;
  native.windowHeight = window.height;
  view = await render(h(KeyboardDockHost, { minTop: window.minTop }, h(ScreenKeyboardReveal, {
    scrollRef: { current: { scrollTo: scroll.scrollTo } as never },
    scrollOffsetRef: scroll.offset,
    minTop: window.minTop,
    animated: false,
  }, h(Form, { actions, dock, notice }))));
}
async function showKeyboard(window: Window) {
  const top = window.height - window.keyboard;
  native.visible = true;
  native.keyboardTop = top;
  await act(async () => {
    for (const entry of native.listeners) if (!entry.removed && entry.event === 'keyboardDidShow') entry.handler({ endCoordinates: { screenY: top, height: window.keyboard } });
  });
}
const lifted = () => scroll.scrollTo.mock.lastCall?.[0].y ?? 0;
const dock = () => view!.container.querySelector('[data-testid="keyboard-action-dock"]');
const named = (root: Element, label: string) => root.querySelector(`[aria-label="${label}"]`);
const pageActions = () => view!.container.querySelector('[data-testid="page-actions"]')!;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => { run(); return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  native.visible = false;
  native.keyboardTop = 0;
  native.listeners = [];
  native.dockLayout = null;
  native.hostFrame = null;
  native.hostLayout = null;
  native.sheetLayout = null;
  scroll.offset.current = 0;
  scroll.scrollTo.mockClear();
  field = null;
});
afterEach(async () => { await view?.unmount(); view = null; vi.unstubAllGlobals(); });

// Measured at the largest text size (iOS AX5, Android 2.0) with a draft near
// its limit: the field, then the counter and each action, 8 pt apart.
type Case = { window: Window; label: string; fieldHeight: number; counter: number; actions: { label: string; height: number }[] };
const CASES: Case[] = [
  // Member support's incident notes in Spanish, an alert open.
  { window: SHORT_IPHONE, label: 'incident notes with an open alert', fieldHeight: 200, counter: 216, actions: [
    { label: 'Guardar progreso', height: 149 }, { label: 'Alerta enviada al miembro del comité', height: 149 }, { label: 'Marcar la alerta como resuelta', height: 149 },
  ] },
  { window: SMALL_ANDROID, label: 'incident notes with an open alert', fieldHeight: 120, counter: 80, actions: [
    { label: 'Save progress', height: 96 }, { label: 'Committee alerted', height: 96 }, { label: 'Mark alert resolved', height: 96 },
  ] },
  // The saved-filter name at its limit (#11076's pinned case).
  { window: SHORT_IPHONE, label: 'a saved-filter name at its limit', fieldHeight: 76, counter: 186, actions: [{ label: 'Guardar filtro actual', height: 200 }] },
  // A question near its limit.
  { window: SHORT_IPHONE, label: 'a question near its limit', fieldHeight: 200, counter: 144, actions: [{ label: 'Publicar', height: 78 }] },
  { window: SHORT_IPHONE, label: 'a reply near its limit', fieldHeight: 200, counter: 216, actions: [{ label: 'Enviar respuesta', height: 140 }] },
  // A coordinator case note near its limit, with a save still unconfirmed.
  { window: SHORT_IPHONE, label: 'an issue note near its limit', fieldHeight: 120, counter: 144, actions: [
    { label: 'Guardar de nuevo', height: 140 }, { label: 'Descartar', height: 78 },
  ] },
  { window: SMALL_ANDROID, label: 'an issue note near its limit', fieldHeight: 96, counter: 80, actions: [
    { label: 'Save again', height: 96 }, { label: 'Discard', height: 56 },
  ] },
];

describe('a block whose actions cannot clear the keyboard docks them on it', () => {
  it.each(CASES.map((entry) => ({ ...entry, name: `${entry.window.name}: ${entry.label}` })))('$name', async ({ window, fieldHeight, counter, actions }) => {
    const keyboardTop = window.height - window.keyboard;
    const height = fieldHeight + 8 + counter + actions.reduce((sum, action) => sum + 8 + action.height, 0);
    const top = keyboardTop - KEYBOARD_REVEAL_MARGIN - Math.min(fieldHeight, REVEAL_FIELD_KEPT) - 20;
    native.frames = { block: { top, height }, field: { top, height: fieldHeight } };
    await mount(window, actions.map((action) => action.label));
    await act(async () => field!.onFocus());
    await showKeyboard(window);
    // The lift could not clear the actions: they dock on the keyboard.
    const docked = dock();
    expect(docked).not.toBeNull();
    for (const action of actions) expect(named(docked!, action.label)).not.toBeNull();
    // The page's own copies are hidden from VoiceOver and TalkBack meanwhile.
    expect(view!.container.querySelector('[data-testid="page-actions"]')!.getAttribute('aria-hidden')).toBe('true');
    // The docked row lays out; the page keeps the field's last rows above it.
    await act(async () => native.dockLayout!({ nativeEvent: { layout: { height: DOCK_HEIGHT[window.platform] } } }));
    const fieldBottom = top + fieldHeight - lifted();
    expect(fieldBottom + KEYBOARD_REVEAL_MARGIN).toBeLessThanOrEqual(keyboardTop - DOCK_HEIGHT[window.platform]);
    expect(fieldBottom - Math.min(fieldHeight, REVEAL_FIELD_KEPT)).toBeGreaterThanOrEqual(window.minTop);
    // Leaving the field takes the row down and gives the page its buttons back.
    await act(async () => field!.onBlur());
    expect(dock()).toBeNull();
    expect(view!.container.querySelector('[data-testid="page-actions"]')!.getAttribute('aria-hidden')).toBeNull();
  });

  it('docks nothing when the lift clears the actions', async () => {
    const window = SHORT_IPHONE;
    const keyboardTop = window.height - window.keyboard;
    const top = keyboardTop - KEYBOARD_REVEAL_MARGIN - 48;
    native.frames = { block: { top, height: 48 + 8 + 48 }, field: { top, height: 48 } };
    await mount(window, ['Save current filter']);
    await act(async () => field!.onFocus());
    await showKeyboard(window);
    expect(lifted()).toBeGreaterThan(0);
    expect(top + 104 - lifted() + KEYBOARD_REVEAL_MARGIN).toBeLessThanOrEqual(keyboardTop);
    expect(dock()).toBeNull();
    expect(view!.container.querySelector('[data-testid="page-actions"]')!.getAttribute('aria-hidden')).toBeNull();
  });

  it.each([SHORT_IPHONE, SMALL_ANDROID])('takes the row down when the keyboard closes on $name', async (window) => {
    const keyboardTop = window.height - window.keyboard;
    const top = keyboardTop - KEYBOARD_REVEAL_MARGIN - 96 - 20;
    native.frames = { block: { top, height: 200 + 8 + 216 + 8 + 149 }, field: { top, height: 200 } };
    await mount(window, ['Guardar progreso']);
    await act(async () => field!.onFocus());
    await showKeyboard(window);
    expect(dock()).not.toBeNull();
    expect(pageActions().getAttribute('aria-hidden')).toBe('true');
    // Android Back closes the keyboard and leaves the field focused: the row
    // goes and the page's own actions are announced again (#11098).
    native.visible = false;
    await act(async () => {
      for (const entry of native.listeners) if (!entry.removed && entry.event === 'keyboardDidHide') entry.handler({ endCoordinates: { screenY: window.height, height: 0 } });
    });
    expect(dock()).toBeNull();
    expect(pageActions().getAttribute('aria-hidden')).toBeNull();
    // The field kept focus: the next keyboard lifts and docks it again.
    await showKeyboard(window);
    expect(dock()).not.toBeNull();
    expect(pageActions().getAttribute('aria-hidden')).toBe('true');
  });

  it('only lifts a block that does not ask to dock, measuring it whole', async () => {
    const window = SHORT_IPHONE;
    const keyboardTop = window.height - window.keyboard;
    const top = keyboardTop - KEYBOARD_REVEAL_MARGIN - 48 - 20;
    const height = 48 + 8 + 216 + 8 + 149;
    native.frames = { block: { top, height }, field: { top, height: 48 } };
    await mount(window, ['Create task'], false);
    await act(async () => field!.onFocus());
    await showKeyboard(window);
    expect(dock()).toBeNull();
    expect(pageActions().getAttribute('aria-hidden')).toBeNull();
    // Lifted as far as the whole block allows: the field at the page's top line.
    expect(top - lifted()).toBe(window.minTop);
  });

  it('keeps lifting a lift-only block whole after Android remeasures it (#11098)', async () => {
    const window = SMALL_ANDROID;
    const keyboardTop = window.height - window.keyboard;
    const top = keyboardTop - KEYBOARD_REVEAL_MARGIN - 48 - 20;
    const height = 48 + 8 + 48 + 8 + 48;
    native.frames = { block: { top, height }, field: { top, height: 48 } };
    await mount(window, ['Create task', 'Cancel'], false);
    await act(async () => field!.onFocus());
    await showKeyboard(window);
    // The Gboard suggestion strip opens: a taller keyboard frame re-lifts.
    native.keyboardTop = keyboardTop - 40;
    await act(async () => {
      for (const entry of native.listeners) if (!entry.removed && entry.event === 'keyboardDidShow') entry.handler({ endCoordinates: { screenY: keyboardTop - 40, height: window.keyboard + 40 } });
    });
    expect(dock()).toBeNull();
    // Measured whole every time: the last button clears the taller keyboard.
    expect(top + height - lifted() + KEYBOARD_REVEAL_MARGIN).toBeLessThanOrEqual(keyboardTop - 40);
  });

  it('sits on the keyboard\'s top edge inside a Screen that ends above the window bottom, and follows a keyboard frame change', async () => {
    const window = SHORT_IPHONE;
    // The Screen ends 49 pt above the window's bottom (a tab bar).
    native.hostFrame = { top: 0, height: window.height - 49 };
    const keyboardTop = window.height - window.keyboard;
    const top = keyboardTop - KEYBOARD_REVEAL_MARGIN - 96 - 20;
    native.frames = { block: { top, height: 200 + 8 + 216 + 8 + 149 }, field: { top, height: 200 } };
    await mount(window, ['Guardar progreso']);
    await act(async () => native.hostLayout!());
    await act(async () => field!.onFocus());
    await showKeyboard(window);
    // Bottom inset inside the Screen = the Screen's bottom minus the keyboard's top.
    expect(Number(dock()!.getAttribute('data-bottom'))).toBe(window.height - 49 - keyboardTop);
    // The suggestion strip opens: the keyboard's top moves up 44 pt.
    native.keyboardTop = keyboardTop - 44;
    await act(async () => {
      for (const entry of native.listeners) if (!entry.removed && entry.event === 'keyboardDidChangeFrame') entry.handler({ endCoordinates: { screenY: keyboardTop - 44, height: window.keyboard + 44 } });
    });
    expect(Number(dock()!.getAttribute('data-bottom'))).toBe(window.height - 49 - (keyboardTop - 44));
  });

  // #11098: at iOS AX5 on the short iPhone, Member
  // support's Spanish save failure needs about 411 pt (five lines of the
  // Notice's 23 pt line at 3.12x, plus padding). The dock's notice is capped to
  // the room left after the field's kept rows and the action row, scrolls
  // within it, and leaves the focused field visible above the dock.
  // One action on one line is 64 pt at twice the ordinary size, the most the bar
  // draws; two lines under each other are measured in keyboardDockEveryAction.
  it.each([
    { window: SHORT_IPHONE, noticeHeight: 411, rowHeight: 64 },
    { window: SMALL_ANDROID, noticeHeight: 260, rowHeight: 64 },
  ])('caps a long docked notice so the focused field stays above it on $window.name', async ({ window, noticeHeight, rowHeight }) => {
    const keyboardTop = window.height - window.keyboard;
    const top = keyboardTop - KEYBOARD_REVEAL_MARGIN - 96 - 20;
    native.frames = { block: { top, height: 200 + 8 + 216 + 8 + 149 }, field: { top, height: 200 } };
    await mount(window, ['Guardar progreso'], true, 'Revisa tu conexión. No pudimos confirmar este cambio.');
    await act(async () => field!.onFocus());
    await showKeyboard(window);
    const notice = view!.container.querySelector<HTMLElement>('[data-testid="keyboard-action-dock-notice"]')!;
    expect(notice).not.toBeNull();
    expect(notice.textContent).toContain('No pudimos confirmar este cambio.');
    // The cap before the action row has laid out (one touch row assumed)...
    const cap = Number(notice.getAttribute('data-max-height'));
    expect(cap).toBe(noticeRoom(keyboardTop, window.minTop, 48));
    expect(cap).toBeLessThan(noticeHeight);
    // ...and the dock as it lays out: padding, the capped notice, the row.
    const dockHeight = 8 * 3 + Math.min(noticeHeight, noticeRoom(keyboardTop, window.minTop, rowHeight)) + rowHeight;
    await act(async () => native.dockLayout!({ nativeEvent: { layout: { height: dockHeight } } }));
    const fieldBottom = top + 200 - lifted();
    // The field's last rows sit above the dock, and below the page's top line.
    expect(fieldBottom + KEYBOARD_REVEAL_MARGIN).toBeLessThanOrEqual(keyboardTop - dockHeight);
    expect(fieldBottom - Math.min(200, REVEAL_FIELD_KEPT)).toBeGreaterThanOrEqual(window.minTop);
  });
});

// #16478 on the iPhone 14 Pro (393 x 852, the keyboard's top at 524 with its
// word suggestions): Edit chart's sheet starts at 59. React Native measures
// what is in it from there, and gives the keyboard's top in the window, so
// Save chart stood 59 points too low, behind the suggestions.
describe('a page sheet that starts below the clock', () => {
  const WINDOW: Window = { name: 'iPhone 14 Pro', platform: 'ios', height: 852, keyboard: 328, minTop: 16 };
  const KEYBOARD_TOP = 524;
  type Shown = { sheet: { width: number; height: number }; presentationStyle?: 'pageSheet' | 'fullScreen'; pageHeight?: number };
  async function mountSheet(save: string, { sheet, presentationStyle = 'pageSheet', pageHeight = sheet.height }: Shown) {
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 393, height: WINDOW.height, scale: 3, fontScale: 1 });
    native.platform = 'ios';
    setPlatform('ios');
    native.windowHeight = WINDOW.height;
    native.hostFrame = { top: 0, height: pageHeight };
    view = await render(h(Modal, { visible: true, presentationStyle }, h(KeyboardDockHost, { minTop: WINDOW.minTop }, h(ScreenKeyboardReveal, {
      scrollRef: { current: { scrollTo: scroll.scrollTo } as never },
      scrollOffsetRef: scroll.offset,
      minTop: WINDOW.minTop,
      animated: false,
    }, h(Form, { actions: [save] })))));
    await act(async () => { native.sheetLayout?.({ nativeEvent: { layout: sheet } }); native.hostLayout!(); });
  }
  afterEach(() => { vi.restoreAllMocks(); });
  const dockBottom = (sheetTop: number, pageHeight: number) => sheetTop + pageHeight - Number(dock()!.getAttribute('data-bottom'));
  const TITLE = { top: 200, height: 48 };

  it.each([
    { language: 'English', save: 'Save chart', dockHeight: 64, fieldHeight: 48 },
    { language: 'Spanish at the largest text', save: 'Guardar gráfico', dockHeight: 111, fieldHeight: 77 },
  ])('shows all of $save above the word suggestions ($language)', async ({ save, dockHeight, fieldHeight }) => {
    const field_ = { top: 420, height: fieldHeight };
    native.frames = { block: { top: 420, height: 1_400 }, field: field_ };
    await mountSheet(save, { sheet: { width: 393, height: 793 } });
    await act(async () => field!.onFocus());
    await showKeyboard(WINDOW);
    expect(named(dock()!, save)).not.toBeNull();
    expect(dockBottom(59, 793)).toBe(KEYBOARD_TOP);
    // The title typed in stays above the row, and below the sheet's top.
    await act(async () => native.dockLayout!({ nativeEvent: { layout: { height: dockHeight } } }));
    const fieldTop = 59 + field_.top - lifted();
    expect(fieldTop + fieldHeight + KEYBOARD_REVEAL_MARGIN).toBeLessThanOrEqual(KEYBOARD_TOP - dockHeight);
    expect(fieldTop).toBeGreaterThanOrEqual(59 + WINDOW.minTop);
    // Without the word suggestions the keyboard is 44 lower: the row follows.
    await act(async () => {
      for (const entry of native.listeners) if (!entry.removed && entry.event === 'keyboardDidChangeFrame') entry.handler({ endCoordinates: { screenY: KEYBOARD_TOP + 44, height: WINDOW.keyboard - 44 } });
    });
    expect(dockBottom(59, 793)).toBe(KEYBOARD_TOP + 44);
  });

  it('lifts a button the keyboard covers by less than the sheet\'s top', async () => {
    // Ends at 499 in the sheet, so at 558 on the screen: 34 under the keyboard's edge.
    native.frames = { block: { top: 395, height: 104 }, field: { top: 395, height: 48 } };
    await mountSheet('Save chart', { sheet: { width: 393, height: 793 } });
    await act(async () => field!.onFocus());
    await showKeyboard(WINDOW);
    expect(59 + 499 - lifted() + KEYBOARD_REVEAL_MARGIN).toBe(KEYBOARD_TOP);
    expect(dock()).toBeNull();
  });

  it('is right too when something else stands under the page in the sheet', async () => {
    native.frames = { block: { top: 200, height: 1_400 }, field: TITLE };
    await mountSheet('Save chart', { sheet: { width: 393, height: 793 }, pageHeight: 693 });
    await act(async () => field!.onFocus());
    await showKeyboard(WINDOW);
    expect(dockBottom(59, 693)).toBe(KEYBOARD_TOP);
  });

  it.each<Shown & { name: string }>([
    { name: 'a sheet as tall as the window (an iPhone on its side)', sheet: { width: 393, height: 852 } },
    { name: 'a full-screen window', sheet: { width: 393, height: 852 }, presentationStyle: 'fullScreen' },
    { name: 'a sheet narrower than the window, whose place is not known', sheet: { width: 320, height: 852 - 100 }, pageHeight: 852 },
  ])('takes nothing off for $name', async ({ sheet, presentationStyle, pageHeight }) => {
    native.frames = { block: { top: 200, height: 1_400 }, field: TITLE };
    await mountSheet('Save chart', { sheet, presentationStyle, pageHeight });
    await act(async () => field!.onFocus());
    await showKeyboard(WINDOW);
    expect(dockBottom(0, 852)).toBe(KEYBOARD_TOP);
  });
});
