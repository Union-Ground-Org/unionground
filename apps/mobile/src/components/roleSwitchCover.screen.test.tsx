// @vitest-environment jsdom
import { createElement as h } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Record 12805 (motion-ios-021, motion-ios-022, motion-ios-027): a demo role
// switch passes through the signed-out screen, the demo wait, an empty frame
// and a placeholder Home. One cover names the role being opened over all of
// them and lifts only when the new role's Home has its data.
const now = vi.hoisted(() => ({
  sampleHat: 'member' as string | null,
  pathname: '/home',
  dashboard: { member: { id: 'member' } } as { member: { id: string } } | null,
  privacyCovered: false,
  reduceMotion: false,
  language: 'en' as 'en' | 'es',
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-router', () => ({ usePathname: () => now.pathname }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  sampleHat: now.sampleHat, session: now.sampleHat ? { user: { id: now.sampleHat } } : null,
  dashboard: now.dashboard, privacyCovered: now.privacyCovered,
}) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => now.reduceMotion }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('./ui', async () => {
  const { Text } = await import('../testing/reactNativeStandIn');
  return { Body: Text };
});
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ language: now.language, t: nativeUiText(now.language) }) };
});

import { Animated, render, type Rendered } from '../testing/reactNativeStandIn';
import { HAT_SWITCH_COVER_LIMIT_MS, beginHatSwitchCover, endHatSwitchCover, readHatSwitchCover, useHatSwitchCover } from '../lib/hatSwitchCover';
import { RoleSwitchCover as Cover } from './RoleSwitchCover';

function RoleSwitchCover() {
  return h(Cover, useHatSwitchCover());
}

let view: Rendered | null = null;
const cover = () => view!.container.querySelector('[data-testid="role-switch-cover"]');

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => { callback(0); return 0; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(async () => {
  await view?.unmount();
  view = null;
  act(() => endHatSwitchCover());
  Object.assign(now, { sampleHat: 'member', pathname: '/home', dashboard: { member: { id: 'member' } }, privacyCovered: false, reduceMotion: false, language: 'en' });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// The switch is under way: the old persona is signed out, the router is on
// the signed-out screen and nothing is loaded.
async function midSwitch() {
  Object.assign(now, { sampleHat: null, pathname: '/', dashboard: null });
  await view!.rerender(h(RoleSwitchCover));
}

describe('the role switch cover', () => {
  it('draws nothing while no role switch runs', async () => {
    view = await render(h(RoleSwitchCover));
    expect(cover()).toBeNull();
  });

  it('names the role being opened over the switch and lifts once that role’s Home has its data', async () => {
    view = await render(h(RoleSwitchCover));
    await act(async () => beginHatSwitchCover('steward', 'Committee'));
    expect(cover()?.textContent).toContain('Opening the Committee view…');
    await midSwitch();
    expect(cover()?.textContent).toContain('Opening the Committee view…');
    // The new role is worn and the router is on Home, but Home has no data yet.
    Object.assign(now, { sampleHat: 'steward', pathname: '/home', dashboard: null });
    await view.rerender(h(RoleSwitchCover));
    expect(cover()).not.toBeNull();
    expect(readHatSwitchCover()).not.toBeNull();
    // A late snapshot for the previous session cannot uncover Home.
    now.dashboard = { member: { id: 'member' } };
    await view.rerender(h(RoleSwitchCover));
    expect(cover()).not.toBeNull();
    now.dashboard = { member: { id: 'steward' } };
    await view.rerender(h(RoleSwitchCover));
    expect(readHatSwitchCover()).toBeNull();
    expect(cover()).toBeNull();
  });

  // Record 13510: on Android the new role, Home and a dashboard were briefly all
  // there while the session check still covered the screen.
  it('stays up until the session check has lifted', async () => {
    view = await render(h(RoleSwitchCover));
    await act(async () => beginHatSwitchCover('steward', 'Committee'));
    Object.assign(now, { sampleHat: 'steward', pathname: '/home', dashboard: { member: { id: 'steward' } }, privacyCovered: true });
    await view.rerender(h(RoleSwitchCover));
    expect(readHatSwitchCover()).not.toBeNull();
    expect(cover()?.textContent).toContain('Opening the Committee view…');
    now.privacyCovered = false;
    await view.rerender(h(RoleSwitchCover));
    expect(readHatSwitchCover()).toBeNull();
  });

  it('stays up while the old role’s Home is still showing', async () => {
    view = await render(h(RoleSwitchCover));
    await act(async () => beginHatSwitchCover('steward', 'Committee'));
    // Still the member's Home with its data: not the role that was asked for.
    await view.rerender(h(RoleSwitchCover));
    expect(cover()).not.toBeNull();
  });

  it('says it in Spanish', async () => {
    now.language = 'es';
    view = await render(h(RoleSwitchCover));
    await act(async () => beginHatSwitchCover('steward', 'miembro del comité'));
    expect(cover()?.textContent).toContain('Abriendo la vista de miembro del comité…');
  });

  it('lifts when the switch fails', async () => {
    view = await render(h(RoleSwitchCover));
    await act(async () => beginHatSwitchCover('steward', 'Committee'));
    await midSwitch();
    await act(async () => endHatSwitchCover());
    expect(cover()).toBeNull();
  });

  it('never covers the app for longer than its limit', async () => {
    vi.useFakeTimers();
    view = await render(h(RoleSwitchCover));
    await act(async () => beginHatSwitchCover('steward', 'Committee'));
    await midSwitch();
    await act(async () => { await vi.advanceTimersByTimeAsync(HAT_SWITCH_COVER_LIMIT_MS - 1); });
    expect(cover()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(readHatSwitchCover()).toBeNull();
    expect(cover()).toBeNull();
  });

  it('ignores a stopped fade and a late failure even when retrying the same role', async () => {
    const completions: (() => void)[] = [];
    vi.spyOn(Animated, 'timing').mockImplementation(() => {
      let interrupt: (() => void) | undefined;
      return {
        start: callback => {
          completions.push(() => callback?.({ finished: true }));
          interrupt = () => callback?.({ finished: false });
        },
        stop: () => interrupt?.(), reset: () => {},
      };
    });
    view = await render(h(RoleSwitchCover));
    await act(async () => { beginHatSwitchCover('steward', 'Committee'); });
    const first = readHatSwitchCover();
    await act(async () => endHatSwitchCover(first));
    expect(completions).toHaveLength(1);
    await act(async () => { beginHatSwitchCover('steward', 'Committee'); });
    const retry = readHatSwitchCover();
    expect(retry).not.toBe(first);
    await act(async () => endHatSwitchCover(first));
    expect(readHatSwitchCover()).toBe(retry);
    expect(cover()?.textContent).toContain('Committee');
    await act(async () => endHatSwitchCover(retry));
    await act(async () => completions[0]!());
    expect(cover()?.textContent).toContain('Committee');
    await act(async () => completions[1]!());
    expect(cover()).toBeNull();
  });

  it('restarts the two arrival frames for a replacement and ignores stale frame callbacks', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn));
    view = await render(h(RoleSwitchCover));
    await act(async () => { beginHatSwitchCover('member', 'Worker'); });
    frames.shift()!(0);
    await act(async () => { beginHatSwitchCover('member', 'Worker'); });
    const retry = readHatSwitchCover();
    await act(async () => frames.shift()!(1));
    expect(readHatSwitchCover()).toBe(retry);
    frames.shift()!(2);
    await act(async () => frames.shift()!(3));
    expect(cover()).toBeNull();
  });

  it('gives a replacement its own full timeout even when both switches name the same role', async () => {
    vi.useFakeTimers();
    view = await render(h(RoleSwitchCover));
    await act(async () => { beginHatSwitchCover('steward', 'Committee'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(HAT_SWITCH_COVER_LIMIT_MS - 1); });
    await act(async () => { beginHatSwitchCover('steward', 'Committee'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(cover()?.textContent).toContain('Committee');
    await act(async () => { await vi.advanceTimersByTimeAsync(HAT_SWITCH_COVER_LIMIT_MS - 1); });
    expect(cover()).toBeNull();
  });

  it('drops an in-flight fade immediately if Reduce Motion becomes enabled', async () => {
    const stop = vi.fn();
    vi.spyOn(Animated, 'timing').mockReturnValue({ start: () => {}, stop, reset: () => {} });
    view = await render(h(RoleSwitchCover));
    await act(async () => { beginHatSwitchCover('steward', 'Committee'); });
    await act(async () => endHatSwitchCover());
    expect(cover()).not.toBeNull();
    now.reduceMotion = true;
    await view.rerender(h(RoleSwitchCover));
    expect(cover()).toBeNull();
    expect(stop).toHaveBeenCalledOnce();
  });

  it('fades out once, and goes at once under Reduce Motion', async () => {
    const timing = vi.spyOn(Animated, 'timing');
    view = await render(h(RoleSwitchCover));
    await act(async () => beginHatSwitchCover('steward', 'Committee'));
    Object.assign(now, { sampleHat: 'steward', dashboard: { member: { id: 'steward' } } });
    await view.rerender(h(RoleSwitchCover));
    expect(cover()).toBeNull();
    expect(timing).toHaveBeenCalledTimes(1);
    expect((timing.mock.calls[0] as unknown[] | undefined)?.[1]).toMatchObject({ toValue: 0, duration: 200, useNativeDriver: true });

    timing.mockClear();
    now.reduceMotion = true;
    Object.assign(now, { sampleHat: 'member' });
    await view.rerender(h(RoleSwitchCover));
    await act(async () => beginHatSwitchCover('steward', 'Committee'));
    Object.assign(now, { sampleHat: 'steward', dashboard: { member: { id: 'steward' } } });
    await view.rerender(h(RoleSwitchCover));
    expect(cover()).toBeNull();
    expect(timing).not.toHaveBeenCalled();
  });
});
