// @vitest-environment jsdom
import { act, createElement as h, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NavigationContext } from 'expo-router/build/react-navigation/core/NavigationContext';

import type { View as StandInView } from '../testing/reactNativeStandIn';

type StandInViewProps = ComponentProps<typeof StandInView> & { accessibilityLiveRegion?: string };

// A11Y-UNIONGROUND-NATIVE-SCREEN-READER-MISSES-OUTCOMES-AND-CONTROLS-20261129
// (#10918): the shared Notice and StateMessage relied on an Android live region
// on a view mounted with its words already set, which Fabric drops, so
// TalkBack heard no newly shown outcome (Home's "That couldn't be marked
// read", a failed channel, a refused save). Both now queue their words through
// the shared announcement queue on iOS and Android, and carry no live region.
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  // A live region shows as aria-live, so a test can tell it is gone.
  const View = ({ accessibilityLiveRegion, ...props }: StandInViewProps) => (accessibilityLiveRegion
    ? h('div', { 'aria-live': accessibilityLiveRegion }, h(native.View, props))
    : h(native.View, props));
  return { ...native, View };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));

import { AccessibilityInfo } from 'react-native';
import { render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { Notice, StateMessage } from './ui';
import { NoticeAnnouncementsDeferred } from '../lib/hatSwitchCover';
import { AppCoverContext, appCover } from '../lib/appCover';
import { queueAccessibilityAnnouncement } from '../lib/announce';
import { inboxChannelLoadNotice, messageInboxCopy } from '../lib/messageInboxCopy';
import { messagesHomeCopy } from '../lib/messageWorkflow';

const direct = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
const queued = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
let view: Rendered | null = null;

beforeEach(() => { direct.mockClear(); queued.mockClear(); });
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); vi.useRealTimers(); });

// The queue flushes on the next macrotask.
const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
function spokenOn(platform: 'ios' | 'android'): string[] {
  return platform === 'ios' ? queued.mock.calls.map(([message]) => message) : direct.mock.calls.map(([message]) => message);
}

describe.each<'ios' | 'android'>(['ios', 'android'])('shared outcome lines on %s', (platform) => {
  it('keeps the cover in charge of Home loading and drops obsolete page outcomes', async () => {
    setPlatform(platform);
    vi.useFakeTimers();
    const screen = (covered: boolean, loaded: boolean) => h(NoticeAnnouncementsDeferred.Provider, { value: covered },
      loaded ? null : h(StateMessage, { title: 'Your home is getting ready', body: 'Loading your home.' }),
      h(StateMessage, { title: 'Inbox', body: loaded ? 'Ready' : 'Loading', loading: !loaded, skeletonRows: 0 }),
    );
    view = await render(screen(false, false));
    await view.rerender(screen(true, false));
    await vi.runOnlyPendingTimersAsync();
    expect(spokenOn(platform)).toEqual([]);
    await view.rerender(screen(true, true));
    await vi.runOnlyPendingTimersAsync();
    expect(spokenOn(platform)).toEqual([]);
    await view.rerender(screen(false, true));
    await view.rerender(screen(true, true));
    await vi.runOnlyPendingTimersAsync();
    expect(spokenOn(platform)).toEqual([]);
    await view.rerender(screen(false, true));
    await vi.runOnlyPendingTimersAsync();
    await view.rerender(screen(true, true));
    await view.rerender(screen(false, true));
    await vi.runOnlyPendingTimersAsync();
    expect(spokenOn(platform)).toEqual(['Inbox. Ready']);
  });

  // UX-UNIONGROUND-PHONE-SAVE-RESULTS-NOT-SAID-ALOUD-20261230: hidden views do not
  // hold back a direct announcement, so the shared way waits for the app's cover.
  it.each<[string, Partial<Parameters<typeof appCover>[0]>]>([['the lock', { locked: true }], ['the session check', { privacyCovered: true }], ['a sign-out', { signingOut: true }]])('holds a notice back under %s and says it once after it', async (_name, over) => {
    setPlatform(platform);
    const screen = (covered: boolean, words: string | null) => h(AppCoverContext.Provider, {
      value: appCover({ deletionShown: false, privacyCovered: false, locked: false, signingOut: false, pathname: '/home', ...(covered ? over : {}) }).windows,
    }, words === null ? null : h(Notice, { children: words }));
    view = await render(screen(true, 'Old'));
    await flush();
    await view.rerender(screen(true, 'Saved'));
    await flush();
    expect(spokenOn(platform)).toEqual([]);
    await view.rerender(screen(false, 'Saved'));
    await flush();
    await view.rerender(screen(true, 'Saved')); await view.rerender(screen(false, 'Saved'));
    await flush();
    expect(spokenOn(platform)).toEqual(['Saved']);
    // Gone before the cover is: nothing is left to say.
    await view.rerender(screen(true, 'Refused')); await view.rerender(screen(true, null)); await view.rerender(screen(false, null));
    await flush();
    expect(spokenOn(platform)).toEqual(['Saved']);
  });

  it('lets the saved guides speak, which are open in front of the lock', async () => {
    setPlatform(platform);
    view = await render(h(AppCoverContext.Provider, {
      value: appCover({ deletionShown: false, privacyCovered: false, locked: true, signingOut: false, pathname: '/offline' }).windows,
    }, h(Notice, { children: 'Guide saved' })));
    await flush();
    expect(spokenOn(platform)).toEqual(['Guide saved']);
  });

  it('does not release another tab’s hidden message over the focused page', async () => {
    setPlatform(platform);
    let focused = false;
    const listeners = new Map<string, () => void>();
    const inactive = {
      isFocused: () => focused,
      addListener: (event: string, callback: () => void) => {
        listeners.set(event, callback);
        return () => { listeners.delete(event); };
      },
    };
    const screen = (covered: boolean) => h(NoticeAnnouncementsDeferred.Provider, { value: covered },
      h(NavigationContext.Provider, { value: inactive as never }, h(StateMessage, { title: 'Work', body: 'Not ready' })),
      h(StateMessage, { title: 'Home', body: 'Ready' }),
    );
    view = await render(screen(true));
    await flush();
    expect(spokenOn(platform)).toEqual([]);
    await view.rerender(screen(false));
    await flush();
    expect(spokenOn(platform)).toEqual(['Home. Ready']);
    // Once the user actually opens Work, the still-current message belongs
    // to it. Returning again must not replay an already delivered outcome.
    const changeFocus = async (next: boolean) => {
      focused = next;
      await act(async () => { listeners.get(next ? 'focus' : 'blur')?.(); });
      await flush();
    };
    await changeFocus(true);
    await changeFocus(false);
    await changeFocus(true);
    expect(spokenOn(platform)).toEqual(['Home. Ready', 'Work. Not ready']);
  });

  it('cancels a released message when its screen blurs before the queue flush', async () => {
    setPlatform(platform);
    vi.useFakeTimers();
    let blur!: () => void;
    const remove = vi.fn();
    const navigation = {
      isFocused: () => true,
      addListener: (event: string, callback: () => void) => {
        if (event === 'focus') return () => {};
        expect(event).toBe('blur');
        blur = callback;
        return remove;
      },
    };
    const screen = (covered: boolean) => h(NavigationContext.Provider, { value: navigation as never },
      h(NoticeAnnouncementsDeferred.Provider, { value: covered }, h(StateMessage, { title: 'Home', body: 'Ready' })));
    view = await render(screen(true));
    await view.rerender(screen(false));
    blur();
    await vi.runOnlyPendingTimersAsync();
    expect(spokenOn(platform)).toEqual([]);
    await view.rerender(null);
    expect(remove).toHaveBeenCalledOnce();
  });

  it('defers only covered notices, dispatches the surviving Messages batch once and never replays it', async () => {
    setPlatform(platform);
    const sections = messagesHomeCopy.en.sectionFailed;
    const errors = [inboxChannelLoadNotice(messageInboxCopy.en, null, true)!, sections.unread, sections.channels];
    const screen = (covered: boolean) => h('div', null,
      h(NoticeAnnouncementsDeferred.Provider, { value: covered }, errors.map(children => h(Notice, { key: children, children }))),
      h(Notice, { children: 'Outside' }),
    );
    view = await render(screen(true));
    await flush();
    queueAccessibilityAnnouncement('Direct', 'unrelated-outcome');
    await flush();
    expect(spokenOn(platform)).toEqual(['Outside', 'Direct']);
    await view.rerender(screen(false));
    await flush();
    await view.rerender(screen(true));
    await view.rerender(screen(false));
    await flush();
    expect(spokenOn(platform)).toEqual(['Outside', 'Direct', errors.join(' ')]);
  });

  it('cancels a pending dispatch and drops changed, unmounted and disabled notices while covered', async () => {
    setPlatform(platform);
    vi.useFakeTimers();
    const screen = (covered: boolean, latest: boolean) => h(NoticeAnnouncementsDeferred.Provider, { value: covered },
      h(Notice, { children: latest ? 'Current' : 'Superseded' }),
      latest ? null : h(Notice, { children: 'Removed' }),
      h(Notice, { children: 'Disabled', announce: !latest }),
    );
    view = await render(screen(false, false));
    await view.rerender(screen(true, false));
    await vi.runOnlyPendingTimersAsync();
    expect(spokenOn(platform)).toEqual([]);
    await view.rerender(screen(true, true));
    await vi.runOnlyPendingTimersAsync();
    expect(spokenOn(platform)).toEqual([]);
    await view.rerender(screen(false, true));
    await vi.runOnlyPendingTimersAsync();
    expect(spokenOn(platform)).toEqual(['Current']);
  });

  it.each<{ language: string; text: string }>([
    { language: 'en', text: 'That couldn’t be marked read. Try again.' },
    { language: 'es', text: 'No se pudo marcar como leído. Vuelve a intentarlo.' },
  ])('speaks a newly shown Notice once and carries no live region ($language)', async ({ text }) => {
    setPlatform(platform);
    view = await render(h('div', null, null));
    await view.rerender(h('div', null, h(Notice, { children: text })));
    await flush();
    expect(spokenOn(platform)).toEqual([text]);
    // One channel per platform: the other call is never made.
    expect(platform === 'ios' ? direct : queued).not.toHaveBeenCalled();
    expect(view.container.querySelector('[aria-live]')).toBeNull();
    // Re-rendering with the same words is not a new outcome.
    await view.rerender(h('div', null, h(Notice, { children: text })));
    await flush();
    expect(spokenOn(platform)).toEqual([text]);
    // A remount for a new attempt is spoken again.
    await view.rerender(h('div', null, h(Notice, { key: 'attempt-2', children: text })));
    await flush();
    expect(spokenOn(platform)).toEqual([text, text]);
  });

  it('speaks a StateMessage’s title and body once', async () => {
    setPlatform(platform);
    view = await render(h(StateMessage, { title: 'Channel could not load', body: 'Check your connection, then try again.' }) as ReactNode);
    await flush();
    expect(spokenOn(platform)).toEqual(['Channel could not load. Check your connection, then try again.']);
    expect(view.container.querySelector('[aria-live]')).toBeNull();
  });
});
