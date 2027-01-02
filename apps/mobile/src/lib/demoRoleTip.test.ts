import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { DEMO_ROLE_TIP_CARET, DEMO_ROLE_TIP_KEY, createDemoRoleTipStore, demoRoleTipShort, demoRoleTipShown, demoRoleTipTop, demoRoleTipWidth } from './demoRoleTip';
import { floatingControlHitHeight, floatingControlTop } from './chromeGeometry';

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: vi.fn(async (key: string) => items.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => { items.set(key, value); }),
  };
}

describe('DEMO pill one-time tip', () => {
  it('shows on a phone that has never seen it, and never again once spent', async () => {
    const storage = memoryStorage();
    const first = createDemoRoleTipStore(storage);
    expect(first.get()).toBe('loading');
    await first.load();
    expect(first.get()).toBe('show');
    const heard = vi.fn();
    first.subscribe(heard);
    await first.markSeen();
    expect(first.get()).toBe('seen');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(storage.items.get(DEMO_ROLE_TIP_KEY)).toBe('seen');

    // The next app run reads the marker and stays quiet.
    const next = createDemoRoleTipStore(storage);
    await next.load();
    expect(next.get()).toBe('seen');
  });

  it('reads the marker once per run and writes it once', async () => {
    const storage = memoryStorage();
    const store = createDemoRoleTipStore(storage);
    await Promise.all([store.load(), store.load()]);
    await store.markSeen();
    await store.markSeen();
    expect(storage.getItem).toHaveBeenCalledTimes(1);
    expect(storage.setItem).toHaveBeenCalledTimes(1);
  });

  it('a tip closed while the marker is still being read stays closed', async () => {
    let release: (value: string | null) => void = () => {};
    const store = createDemoRoleTipStore({
      getItem: () => new Promise((resolve) => { release = resolve; }),
      setItem: async () => {},
    });
    const loading = store.load();
    await store.markSeen();
    release(null);
    await loading;
    expect(store.get()).toBe('seen');
  });

  it('shows when the store cannot be read, and hides for the run when it cannot be written', async () => {
    const store = createDemoRoleTipStore({
      getItem: async () => { throw new Error('locked'); },
      setItem: async () => { throw new Error('locked'); },
    });
    await store.load();
    expect(store.get()).toBe('show');
    await expect(store.markSeen()).resolves.toBeUndefined();
    expect(store.get()).toBe('seen');
  });

  it('appears only under the centred labelled pill with nothing else on top', () => {
    const base = { state: 'show' as const, hasRole: true, compact: false, menuOpen: false, drawerOpen: false, pillOffScreen: false };
    expect(demoRoleTipShown(base)).toBe(true);
    expect(demoRoleTipShown({ ...base, state: 'loading' })).toBe(false);
    expect(demoRoleTipShown({ ...base, state: 'seen' })).toBe(false);
    expect(demoRoleTipShown({ ...base, hasRole: false })).toBe(false);
    expect(demoRoleTipShown({ ...base, compact: true })).toBe(false);
    expect(demoRoleTipShown({ ...base, menuOpen: true })).toBe(false);
    expect(demoRoleTipShown({ ...base, drawerOpen: true })).toBe(false);
    expect(demoRoleTipShown({ ...base, pillOffScreen: true })).toBe(false);
  });

  // #12338: at 360 and 390pt the 280pt bubble's
  // close button covered Home's Account avatar. The bubble now ends at or
  // before the leading edge of a 48pt control inside the 16pt side padding.
  it('never reaches the 48pt controls at either edge of the top band', () => {
    for (const windowWidth of [320, 360, 375, 390, 407, 408, 430, 1024]) {
      const width = demoRoleTipWidth({ windowWidth, menuWidth: 280, sidePadding: 16, edgeControl: 48 });
      const right = (windowWidth + width) / 2;
      expect(right).toBeLessThanOrEqual(windowWidth - 16 - 48);
      expect(width).toBe(Math.min(280, windowWidth - 128));
    }
    expect(demoRoleTipWidth({ windowWidth: 100, menuWidth: 280, sidePadding: 16, edgeControl: 48 })).toBe(0);
  });

  // Ledger 1178 (#12667): the bubble, close button included,
  // starts below the pill's whole tap band; only the caret's upper half,
  // which takes no taps, reaches into it.
  it('starts the bubble at the bottom of the pill\'s tap band on every safe-area top', () => {
    for (const safeTop of [0, 20, 24, 44, 47, 59, 62]) {
      const pillTop = floatingControlTop(safeTop, 4);
      const band = floatingControlHitHeight(safeTop, pillTop);
      const top = demoRoleTipTop(pillTop, band);
      expect(top + DEMO_ROLE_TIP_CARET / 2).toBe(pillTop + band);
    }
  });

  // Ledgers 1178 and 1180, re-measured for #14689: English takes the
  // short sentence below a 400pt phone, Spanish below a 404pt phone.
  it('uses the short sentence only where the full one would run five or more lines', () => {
    const width = (windowWidth: number) => demoRoleTipWidth({ windowWidth, menuWidth: 280, sidePadding: 16, edgeControl: 48 });
    for (const windowWidth of [320, 340, 360, 375, 390, 399]) expect(demoRoleTipShort(width(windowWidth), 'en')).toBe(true);
    for (const windowWidth of [400, 402, 414, 430, 1024]) expect(demoRoleTipShort(width(windowWidth), 'en')).toBe(false);
    for (const windowWidth of [320, 360, 375, 390, 402, 403]) expect(demoRoleTipShort(width(windowWidth), 'es')).toBe(true);
    for (const windowWidth of [404, 414, 430, 440, 1024]) expect(demoRoleTipShort(width(windowWidth), 'es')).toBe(false);
  });

  // #12338: React Native hit-tests a view at
  // opacity 0, so the tip took taps (and spent itself) while still invisible.
  it('takes no touch and stays out of the accessibility tree until it has arrived', () => {
    const switcher = readFileSync(new URL('../components/HatSwitcher.tsx', import.meta.url), 'utf8');
    expect(switcher).toContain("if (!tipShown) { tipIn.setValue(0); setTipReady(false); return; }");
    expect(switcher).toContain('if (reduceMotion) { tipIn.setValue(1); setTipReady(true); return; }');
    expect(switcher).toContain('arrival.start(({ finished }) => { if (finished) setTipReady(true); });');
    const host = switcher.slice(switcher.indexOf('{tipShown ? ('), switcher.indexOf('<DemoRoleTip onOpenMenu'));
    expect(host).toContain("pointerEvents={tipReady ? 'box-none' : 'none'}");
    expect(host).toContain('accessibilityElementsHidden={!tipReady}');
    expect(host).toContain("importantForAccessibility={tipReady ? 'auto' : 'no-hide-descendants'}");
    expect(switcher).toContain('width={tipWidth}');
  });

  it('is spent by opening the role menu from anywhere, and its targets are 48pt', () => {
    const switcher = readFileSync(new URL('../components/HatSwitcher.tsx', import.meta.url), 'utf8');
    const openMenu = switcher.slice(switcher.indexOf('const openMenu = useCallback'), switcher.indexOf('const requests = useHatSwitcherRequests'));
    expect(openMenu).toContain('demoRoleTip.markSeen()');
    expect(switcher).toContain('<DemoRoleTip onOpenMenu={openMenu}');
    const tip = readFileSync(new URL('../components/DemoRoleTip.tsx', import.meta.url), 'utf8');
    expect(tip.match(/minHeight: minimumTouchTarget/g)?.length).toBeGreaterThanOrEqual(3);
    expect(tip).toContain('width: minimumTouchTarget');
  });
  // Follow-ups to #12338.
  it('steps aside while the app-wide Guide drawer is up', () => {
    const switcher = readFileSync(new URL('../components/HatSwitcher.tsx', import.meta.url), 'utf8');
    expect(switcher).toContain('const compassDrawerOpen = useCompassDrawerEngaged();');
    expect(switcher).toContain('drawerOpen: drawerOpen || compassDrawerOpen');
    const drawer = readFileSync(new URL('../components/QuickActionsDrawer.tsx', import.meta.url), 'utf8');
    expect(drawer).toContain('setCompassDrawerEngaged(active && engaged);');
    expect(drawer).toContain('return () => { setCompassDrawerEngaged(false); };');
  });

  it('lets taps on its caret strip reach the pill and keeps its words at the pill cap', () => {
    const tip = readFileSync(new URL('../components/DemoRoleTip.tsx', import.meta.url), 'utf8');
    expect(tip).toContain('<View pointerEvents="box-none" style={[styles.wrap, { width }]}>');
    expect(tip).toContain('const TIP_TEXT_CAP = 1.4;');
  });
});
