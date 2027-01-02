import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-splash-screen', () => ({ preventAutoHideAsync: vi.fn(), hideAsync: vi.fn(), setOptions: vi.fn() }));

import { LAUNCH_SPLASH_FADE_MS, LAUNCH_SPLASH_LIMIT_MS, holdLaunchSplash, releaseLaunchSplash } from './launchSplash';

const controls = () => ({
  preventAutoHideAsync: vi.fn(async () => true),
  hideAsync: vi.fn(async () => undefined),
  setOptions: vi.fn(),
});

// #12779, the App launch area.
describe('launch splash hand-off', () => {
  it('holds the splash with a short one-time fade, and releases it once', () => {
    const splash = controls();
    const timers: Array<[() => void, number]> = [];
    holdLaunchSplash(splash, (run, ms) => timers.push([run, ms]));
    expect(splash.setOptions).toHaveBeenCalledWith({ fade: true, duration: LAUNCH_SPLASH_FADE_MS });
    expect(splash.preventAutoHideAsync).toHaveBeenCalledTimes(1);
    expect(releaseLaunchSplash(splash)).toBe(true);
    expect(releaseLaunchSplash(splash)).toBe(false);
    expect(splash.hideAsync).toHaveBeenCalledTimes(1);
    // The safety release finds it already hidden.
    timers[0]![0]();
    expect(splash.hideAsync).toHaveBeenCalledTimes(1);
  });

  it('never keeps the splash past the limit when no screen releases it', () => {
    const splash = controls();
    const timers: Array<[() => void, number]> = [];
    holdLaunchSplash(splash, (run, ms) => timers.push([run, ms]));
    expect(timers).toHaveLength(1);
    expect(timers[0]![1]).toBe(LAUNCH_SPLASH_LIMIT_MS);
    expect(LAUNCH_SPLASH_LIMIT_MS).toBeLessThanOrEqual(4000);
    timers[0]![0]();
    expect(splash.hideAsync).toHaveBeenCalledTimes(1);
  });

  it('keeps holding when the fade option is missing on the platform', () => {
    const splash = { ...controls(), setOptions: vi.fn(() => { throw new Error('unsupported'); }) };
    expect(() => holdLaunchSplash(splash, () => undefined)).not.toThrow();
    expect(splash.preventAutoHideAsync).toHaveBeenCalledTimes(1);
  });
});
