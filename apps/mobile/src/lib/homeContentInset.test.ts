import { describe, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({ os: 'android', bottom: 24, side: false }));
vi.mock('react-native', () => ({
  Animated: { Value: class { constructor(_value: number) {} } },
  Platform: { get OS() { return runtime.os; } },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: runtime.bottom }),
}));

vi.mock('./readingRegions', () => ({ useSideTabs: () => runtime.side }));

const { useNativeTabContentInset } = await import('./chrome');

describe('full-height Home inset opt-in', () => {
  it.each([
    // #12788 (option B): every Android tab root reserves the floating tab
    // capsule's band, so the other tabs end as clear of it as Home does.
    { os: 'android', bottom: 24, home: 116, other: 116 },
    { os: 'android', bottom: 48, home: 140, other: 140 },
    { os: 'ios', bottom: 34, home: 66, other: 66 },
    // Record 15462: an open foldable draws its tabs beside the page.
    { os: 'android', bottom: 24, side: true, home: 56, other: 56 },
  ])('reserves the tab chrome on $os with inset $bottom', ({ os, bottom, home, other, side = false }) => {
    runtime.os = os; runtime.bottom = bottom; runtime.side = side;
    expect(useNativeTabContentInset(true)).toBe(home);
    expect(useNativeTabContentInset()).toBe(other);
  });
});
