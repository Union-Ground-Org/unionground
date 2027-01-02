// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NavigationContext } from 'expo-router/build/react-navigation/core/NavigationContext';
import { AccessibilityInfo, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { AppCoverContext, type WindowsUnderCover } from './appCover';
import { NoticeAnnouncementsDeferred } from './hatSwitchCover';
import { useAlertAnnouncement } from './useAlertAnnouncement';

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));

// #10918, #11105: a live region does not reach TalkBack under
// Fabric for a freshly mounted line, so the hook announces explicitly on both
// platforms through the real shared queue: VoiceOver's queued announcement on
// iOS, TalkBack's announcement on Android. These are the native calls.
function Line({ message, attempt }: { message: string | null; attempt?: unknown }) {
  useAlertAnnouncement(message, attempt);
  return null;
}

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); vi.restoreAllMocks(); });

describe.each<'ios' | 'android'>(['ios', 'android'])('an alert line on %s', (os) => {
  const spy = () => (os === 'ios'
    ? vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    : vi.spyOn(AccessibilityInfo, 'announceForAccessibility'));
  const spoken = (calls: unknown[][], text: string) => calls.filter(([message]) => message === text).length;

  it('is announced through the platform call once, again only for a new attempt, and never when empty', async () => {
    setPlatform(os);
    const speak = spy();
    const other = os === 'ios' ? vi.spyOn(AccessibilityInfo, 'announceForAccessibility') : vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    const first = { id: 1 };
    screen = await render(h(Line, { message: 'Save refused.', attempt: first }));
    await vi.waitFor(() => expect(spoken(speak.mock.calls as unknown[][], 'Save refused.')).toBe(1));
    if (os === 'ios') expect(speak).toHaveBeenCalledWith('Save refused.', { queue: true });
    await screen.rerender(h(Line, { message: 'Save refused.', attempt: first }));
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(spoken(speak.mock.calls as unknown[][], 'Save refused.')).toBe(1);
    await screen.rerender(h(Line, { message: 'Save refused.', attempt: { id: 2 } }));
    await vi.waitFor(() => expect(spoken(speak.mock.calls as unknown[][], 'Save refused.')).toBe(2));
    await screen.rerender(h(Line, { message: null }));
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(speak).toHaveBeenCalledTimes(2);
    expect(other).not.toHaveBeenCalled();
  });

  // Direct announcements go through a cover, so the line waits as notices do.
  const later = () => new Promise((resolve) => { setTimeout(resolve, 5); });
  const heard = () => {
    const said: string[] = [];
    const hear = (...words: unknown[]) => { said.push(String(words[0])); };
    vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(hear);
    vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(hear);
    return said;
  };
  const under = (cover: WindowsUnderCover, switching: boolean, message: string | null, attempt: unknown = 1) =>
    h(AppCoverContext.Provider, { value: cover }, h(NoticeAnnouncementsDeferred.Provider, { value: switching }, h(Line, { message, attempt })));

  it.each<[string, WindowsUnderCover, boolean]>([
    ['the app lock, the session check or a sign-out', 'covered', false],
    ['a role switch', 'none', true],
  ])('waits behind %s, and is said once when that goes', async (_name, cover, switching) => {
    setPlatform(os);
    const said = heard();
    screen = await render(under(cover, switching, 'Save refused.'));
    await later();
    expect(said).toEqual([]);
    await screen.rerender(under('none', false, 'Save refused.'));
    await vi.waitFor(() => expect(said).toEqual(['Save refused.']));
    // Locked and unlocked again: it was said.
    await screen.rerender(under(cover, switching, 'Save refused.'));
    await screen.rerender(under('none', false, 'Save refused.'));
    await later();
    expect(said).toEqual(['Save refused.']);
    // A new attempt behind the cover is a new line; one that is gone by then is not said.
    await screen.rerender(under(cover, switching, 'Save refused.', 2));
    await screen.rerender(under('none', false, 'Save refused.', 2));
    await vi.waitFor(() => expect(said).toEqual(['Save refused.', 'Save refused.']));
    await screen.rerender(under(cover, switching, 'Read failed.', 3));
    await screen.rerender(under(cover, switching, null, 3));
    await screen.rerender(under('none', false, null, 3));
    await later();
    expect(said).toHaveLength(2);
  });

  it('is not said when the phone locks before it was handed over, but afterwards', async () => {
    setPlatform(os);
    const said = heard();
    vi.useFakeTimers();
    try {
      screen = await render(under('none', false, 'Save refused.'));
      await screen.rerender(under('covered', false, 'Save refused.'));
      await vi.runOnlyPendingTimersAsync();
      expect(said).toEqual([]);
      await screen.rerender(under('none', false, 'Save refused.'));
      await vi.runOnlyPendingTimersAsync();
      expect(said).toEqual(['Save refused.']);
    } finally { vi.useRealTimers(); }
  });

  it('waits while another page is in front', async () => {
    setPlatform(os);
    const said = heard();
    let focused = false;
    const listeners = new Map<string, Set<() => void>>();
    const navigation = {
      isFocused: () => focused,
      addListener: (event: string, listener: () => void) => {
        const set = listeners.get(event) ?? new Set();
        listeners.set(event, set.add(listener));
        return () => { set.delete(listener); };
      },
    };
    const page = (message: string | null, attempt: unknown) => h(NavigationContext.Provider, { value: navigation as never }, h(Line, { message, attempt }));
    const turn = async (to: boolean) => { focused = to; await act(async () => { listeners.get(to ? 'focus' : 'blur')?.forEach((listener) => { listener(); }); }); };
    screen = await render(page('Save refused.', 1));
    await later();
    expect(said).toEqual([]);
    await turn(true);
    await vi.waitFor(() => expect(said).toEqual(['Save refused.']));
    await turn(false);
    await turn(true);
    await later();
    expect(said).toEqual(['Save refused.']);
  });
});
