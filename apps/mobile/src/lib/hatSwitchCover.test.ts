import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { beginHatSwitchCover, endHatSwitchCover, hatSwitchArrived, readHatSwitchCover, subscribeHatSwitchCover } from './hatSwitchCover';

// Record 12805: the store behind the demo role switch cover.
afterEach(() => endHatSwitchCover());

describe('the role switch cover store', () => {
  it('holds the role being opened until the switch ends, telling each listener once per change', () => {
    const listener = vi.fn();
    const stop = subscribeHatSwitchCover(listener);
    expect(readHatSwitchCover()).toBeNull();
    beginHatSwitchCover('steward', 'Committee');
    expect(readHatSwitchCover()).toEqual({ target: 'steward', label: 'Committee' });
    endHatSwitchCover();
    endHatSwitchCover();
    expect(readHatSwitchCover()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    beginHatSwitchCover('member', 'Worker');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('counts the new role as arrived only on its own Home with its data', () => {
    const arrived = (sampleHat: string | null, pathname: string, dashboardReady: boolean, sessionCheckShowing = false) =>
      hatSwitchArrived('steward', { sampleHat, pathname, dashboardReady, sessionCheckShowing });
    expect(arrived('steward', '/home', true)).toBe(true);
    expect(arrived('member', '/home', true)).toBe(false);
    expect(arrived(null, '/', false)).toBe(false);
    expect(arrived('steward', '/', true)).toBe(false);
    expect(arrived('steward', '/home', false)).toBe(false);
    // Record 13510: not while the session check still covers the screen.
    expect(arrived('steward', '/home', true, true)).toBe(false);
  });
});

describe('where the cover is wired', () => {
  const read = (path: string) => readFileSync(resolve(__dirname, path), 'utf8');

  it('starts when a role is pressed and ends when the switch fails', () => {
    const menu = read('../components/HatSwitcher.tsx');
    const begin = menu.indexOf('beginHatSwitchCover(key,');
    const attempt = menu.indexOf('await switchSampleHat(key);');
    const failure = menu.indexOf('endHatSwitchCover(attempt);', menu.indexOf('} catch', attempt));
    expect(begin).toBeGreaterThan(-1);
    expect(attempt).toBeGreaterThan(begin);
    expect(failure).toBeGreaterThan(attempt);
    expect(menu.slice(attempt, failure)).toMatch(/\} catch(?: \(\w+\))? \{/);
  });

  it('draws over the navigator, and the session check under a switch names the same role', () => {
    const layout = read('../../app/_layout.tsx');
    expect(layout.indexOf('<RoleSwitchCover ')).toBeGreaterThan(layout.indexOf('</Stack>'));
    expect(layout).toContain('{roleSwitch ? <RoleSwitchStatus label={roleSwitch.label} /> : <SessionCheckStatus label={coverLabel} onRetry={retrySessionAuthentication} busy={sessionRetryBusy} />}');
  });

  // motion-ios-021: React Navigation's default canvas is rgb(242, 242, 242);
  // the navigators draw the app's own instead.
  it('gives the navigators the app canvas', () => {
    const layout = read('../../app/_layout.tsx');
    expect(layout).toContain('colors: { ...base.colors, background: theme.background }');
    expect(layout.indexOf('<NavigationThemeProvider value={navigationTheme}>')).toBeLessThan(layout.indexOf('<Stack screenOptions'));
  });
});
