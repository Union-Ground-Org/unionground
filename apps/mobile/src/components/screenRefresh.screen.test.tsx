// @vitest-environment jsdom
import { act, createElement as h, isValidElement, useImperativeHandle, type ComponentProps, type PropsWithChildren, type ReactNode, type Ref } from 'react';
import type { LayoutChangeEvent, View, ViewProps } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveTheme } from '../theme/tokens';
import type * as ScreenRevealModule from './ScreenKeyboardReveal';

type ActionEvent = Parameters<NonNullable<ViewProps['onAccessibilityAction']>>[0];
type PullControl = { refreshing: boolean; onRefresh: () => void };
const runtime = vi.hoisted(() => ({
  actionTarget: null as ViewProps | null,
  pullControl: null as PullControl | null,
  contentStyle: [] as unknown[],
  scrollLayout: null as (() => void) | null,
  viewportTop: 0,
  revealTop: 0,
  screenReaderKnownOff: false,
}));

vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  function ScreenScroll({ ref, onLayout, refreshControl, contentContainerStyle, children }: PropsWithChildren<{
    ref?: Ref<{ getNativeScrollRef: () => Pick<View, 'measureInWindow'> }>;
    onLayout?: (event: Pick<LayoutChangeEvent, 'nativeEvent'>) => void;
    refreshControl?: ReactNode;
    contentContainerStyle?: unknown;
  }>) {
    useImperativeHandle(ref, () => ({
      getNativeScrollRef: () => ({ measureInWindow: (measure) => measure(0, runtime.viewportTop, 320, 340) }),
    }), []);
    runtime.scrollLayout = onLayout ? () => onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 340 } } }) : null;
    runtime.pullControl = isValidElement<PullControl>(refreshControl) ? refreshControl.props : null;
    runtime.contentStyle = Array.isArray(contentContainerStyle) ? contentContainerStyle.flat() : [contentContainerStyle];
    return h('div', null, children);
  }
  return {
    ...native,
    Animated: { ...native.Animated, ScrollView: ScreenScroll },
    View: (props: ViewProps) => {
      if (props.accessibilityLabel === 'Refresh' || props.accessibilityLabel === 'Actualizar') {
        runtime.actionTarget = props;
      }
      return h(native.View, props);
    },
  };
});

vi.mock('react-native-safe-area-context', async () => ({
  SafeAreaView: (await import('../testing/reactNativeStandIn')).View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../lib/screenReader', () => ({ useScreenReaderKnownOff: () => runtime.screenReaderKnownOff }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground') }));

vi.mock('./ScreenKeyboardReveal', async (importOriginal) => {
  const actual = await importOriginal<typeof ScreenRevealModule>();
  return {
    ...actual,
    ScreenKeyboardReveal: ({ children, minTop }: ComponentProps<typeof actual.ScreenKeyboardReveal>) => {
      runtime.revealTop = minTop;
      return children;
    },
  };
});

import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { Button, Screen } from './ui';
import { NativeLanguageContext } from '../lib/nativeLanguageContext';
import { RefreshButtonPreferenceContext } from '../lib/refreshButtonPreference';

function invokeRefreshAction(actionName = 'refresh') {
  return act(async () => runtime.actionTarget?.onAccessibilityAction?.({ nativeEvent: { actionName } } as ActionEvent));
}

let view: Rendered | null = null;
afterEach(async () => {
  await view?.unmount();
  view = null;
  runtime.actionTarget = null;
  runtime.pullControl = null;
  runtime.scrollLayout = null;
  runtime.viewportTop = 0;
  runtime.revealTop = 0;
  runtime.screenReaderKnownOff = false;
  setPlatform('ios');
});

describe.each([
  { os: 'ios' as const, language: 'en' as const, label: 'Refresh' },
  { os: 'android' as const, language: 'es' as const, label: 'Actualizar' },
])('shared Screen refresh on $os', ({ language, label, os }) => {
  it('hides the button by default and keeps pull to refresh and the translated action', async () => {
    setPlatform(os);
    const refresh = vi.fn();
    view = await render(h(NativeLanguageContext.Provider, { value: language },
      h(Screen, { onRefresh: refresh }, h(Button, { label: 'Content action', onPress: vi.fn() }))));

    const target = getExposed(view.container, label);
    expect(target.getAttribute('role')).toBe('button');
    expect(target.textContent).toBe('');
    // The focus target reserves its own row. An absolute overlay can land
    // on the same native bounds as the first trailing control.
    expect(runtime.actionTarget?.style).toMatchObject({ width: 48, height: 48 });
    expect(runtime.actionTarget?.style).not.toHaveProperty('position');
    expect(exposedNames(view.container)).toContain('Content action');
    expect(runtime.actionTarget?.accessibilityActions).toContainEqual({ name: 'refresh', label });
    expect(runtime.pullControl?.refreshing).toBe(false);
    await act(async () => runtime.pullControl?.onRefresh());
    expect(refresh).toHaveBeenCalledOnce();
    await invokeRefreshAction();
    if (os === 'ios') {
      await act(async () => runtime.actionTarget?.onAccessibilityTap?.());
    } else {
      expect(runtime.actionTarget?.accessibilityActions).toContainEqual({ name: 'activate' });
      await invokeRefreshAction('activate');
    }
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('shows the translated button when enabled and preserves both activation routes', async () => {
    setPlatform(os);
    runtime.screenReaderKnownOff = true;
    const refresh = vi.fn();
    view = await render(h(NativeLanguageContext.Provider, { value: language },
      h(RefreshButtonPreferenceContext.Provider, { value: { showButton: true, status: 'ready', retryLoad: vi.fn(), setShowButton: vi.fn() } },
        h(Screen, { onRefresh: refresh }, h(Button, { label: 'Content action', onPress: vi.fn() })))));

    const target = getExposed(view.container, label);
    expect(target.textContent).toBe(label);
    expect(exposedNames(view.container).filter((name) => name === label)).toHaveLength(1);
    expect(exposedNames(view.container)).toContain('Content action');
    expect(runtime.actionTarget?.accessibilityActions).toContainEqual({ name: 'refresh', label });
    const button = target.querySelector('[role="button"]');
    expect(button).not.toBeNull();
    await press(button!);
    await invokeRefreshAction();
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});

it('omits the extra row when the screen reader is off and restores it when enabled', async () => {
  runtime.screenReaderKnownOff = true;
  const refresh = vi.fn();
  const screen = () => h(Screen, { onRefresh: refresh }, h(Button, { label: 'Content action', onPress: vi.fn() }));
  view = await render(screen());
  expect(exposedNames(view.container)).toEqual(['Content action']);
  expect(runtime.actionTarget).toBeNull();
  expect(runtime.pullControl?.onRefresh).toBeTypeOf('function');

  runtime.screenReaderKnownOff = false;
  await view.rerender(screen());
  expect(exposedNames(view.container)).toEqual(['Refresh', 'Content action']);
  await invokeRefreshAction();
  expect(refresh).toHaveBeenCalledOnce();
});

it.each([false, true])('guards repeat activation and removes the action without a callback (button %s)', async (showButton) => {
  const onRefresh = vi.fn();
  view = await render(h(RefreshButtonPreferenceContext.Provider, { value: { showButton, status: 'ready', retryLoad: vi.fn(), setShowButton: vi.fn() } },
    h(Screen, { refreshing: true, onRefresh })));
  const target = getExposed(view.container, 'Refresh');
  expect(target.getAttribute('aria-disabled')).toBe('true');
  expect(runtime.actionTarget?.accessibilityActions).toBeUndefined();
  expect(runtime.pullControl?.refreshing).toBe(true);
  await invokeRefreshAction();
  const button = target.querySelector('[role="button"]');
  if (button) await press(button);
  expect(onRefresh).not.toHaveBeenCalled();

  await view.rerender(h(Screen));
  expect(exposedNames(view.container)).not.toContain('Refresh');
  expect(runtime.pullControl).toBeNull();
});

it.each<'ios' | 'android'>(['ios', 'android'])('keeps reveal below the measured panel viewport on %s', async (os) => {
  setPlatform(os);
  runtime.viewportTop = 142;
  view = await render(h(Screen, { layout: 'panel' }));
  await act(async () => runtime.scrollLayout?.());
  expect(runtime.revealTop).toBe(142);

  runtime.viewportTop = 180;
  await act(async () => runtime.scrollLayout?.());
  expect(runtime.revealTop).toBe(180);
});

const pageIndicator = (container: HTMLElement) => container.querySelector('[role="progressbar"]')?.getAttribute('aria-label') ?? null;

// #12782: Android drew its pull disc over the page title for loads nobody
// pulled, and it stayed there after the load ended (audit android-member-163,
// android-vp-340, android-steward-096, android-coordinator-274).
describe.each<{ language: 'en' | 'es'; busyLabel: string }>([
  { language: 'en', busyLabel: 'Refreshing' },
  { language: 'es', busyLabel: 'Actualizando' },
])('pull disc on Android in $language (#12782)', ({ language, busyLabel }) => {
  it('raises the disc only for a refresh the person pulled; a page load shows the in-page indicator', async () => {
    setPlatform('android');
    const refresh = vi.fn();
    const screen = (refreshing: boolean) => h(NativeLanguageContext.Provider, { value: language },
      h(Screen, { refreshing, onRefresh: refresh }, h(Button, { label: 'Content action', onPress: vi.fn() })));

    view = await render(screen(true));
    expect(runtime.pullControl?.refreshing).toBe(false);
    expect(pageIndicator(view.container)).toBe(busyLabel);

    await view.rerender(screen(false));
    expect(pageIndicator(view.container)).toBeNull();
    await act(async () => runtime.pullControl?.onRefresh());
    expect(refresh).toHaveBeenCalledOnce();
    await view.rerender(screen(true));
    expect(runtime.pullControl?.refreshing).toBe(true);
    expect(pageIndicator(view.container)).toBeNull();

    // The pulled refresh ends; the next load the page starts itself keeps the disc down.
    await view.rerender(screen(false));
    expect(runtime.pullControl?.refreshing).toBe(false);
    await view.rerender(screen(true));
    expect(runtime.pullControl?.refreshing).toBe(false);
    expect(pageIndicator(view.container)).toBe(busyLabel);
  });
});

it('keeps the iOS refresh control as it was: it follows every load, with no second indicator (#12782)', async () => {
  setPlatform('ios');
  const refresh = vi.fn();
  view = await render(h(Screen, { refreshing: true, onRefresh: refresh }));
  expect(runtime.pullControl?.refreshing).toBe(true);
  expect(pageIndicator(view.container)).toBeNull();
  await view.rerender(h(Screen, { refreshing: false, onRefresh: refresh }));
  expect(runtime.pullControl?.refreshing).toBe(false);
});

// #12802: a page may fill the screen's height, so a spacer can dock a reply
// field at the bottom of a short conversation; every other page is unchanged.
it.each([false, true])('fills the screen height only when asked (fillHeight %s)', async (fillHeight) => {
  view = await render(h(Screen, { fillHeight }));
  const grows = runtime.contentStyle.some((style) => typeof style === 'object' && style !== null && 'flexGrow' in style && style.flexGrow === 1);
  expect(grows).toBe(fillHeight);
});

// #14617: a paired Duo pane reads no inset at the window edge it
// does not touch, so the full-height chat keeps its fitted layout from the
// window's own side insets.
it.each([[0, 100], [54, 0]])('fits a full-height pinned chat by the window side inset (left %i)', async (left, paddingTop) => {
  const { PinnedHeaderContext } = await import('./pinnedHeaderContext');
  const { WindowEdges } = await import('../lib/readingRegions');
  const chrome = { contentInset: 100, title: null, hasBack: true, onTitleLayout: () => undefined };
  view = await render(h(WindowEdges.Provider, { value: { top: 0, bottom: 0, left, right: 0 } },
    h(PinnedHeaderContext.Provider, { value: chrome }, h(Screen, { fillHeight: true }))));
  const tops = runtime.contentStyle.flatMap((style) =>
    typeof style === 'object' && style !== null && 'paddingTop' in style ? [style.paddingTop] : []);
  expect(tops.at(-1)).toBe(paddingTop);
  expect(runtime.revealTop).toBe(100);
});
