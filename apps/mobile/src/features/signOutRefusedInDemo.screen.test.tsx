// @vitest-environment jsdom
// #15979: in the store demo nothing covers the app during "Sign out everywhere",
// so the panel that says a refusal never learned of the try. Real panel and queue.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { nativeCatalogLabel } from '../lib/nativeUiCopy';
import { beginHatSwitchCover, endHatSwitchCover, readHatSwitchCover } from '../lib/hatSwitchCover';
import { signOutFailureMessage } from '../services/signOutFailure';
import { SignOutFailedPanel } from '../components/SigningOutStatus';

const port = vi.hoisted(() => ({
  memberLanguage: 'en' as 'en' | 'es', mode: 'authenticated', storeDemo: true, storeDemoExitBusy: false,
  signOutBusy: false, signOutError: null as string | null, locked: false, privacyCovered: false,
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => port }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));

const REFUSED = signOutFailureMessage('service', { scope: 'global', serverSignOutPrepared: true });
// As app/_layout.tsx tells the panel of a sign-out.
const Root = () => <SignOutFailedPanel signingOut={port.signOutBusy && port.mode !== 'signedOut' && !port.storeDemo && !readHatSwitchCover()} />;
let screen: Rendered;
async function app(next: Partial<typeof port>) {
  Object.assign(port, next);
  await screen.rerender(<Root />);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
}
const spoken = () => vi.mocked(AccessibilityInfo.announceForAccessibility).mock.calls.flat();

beforeEach(async () => {
  vi.useFakeTimers();
  setPlatform('android');
  Object.assign(port, { memberLanguage: 'en', storeDemo: true, storeDemoExitBusy: false, signOutBusy: false, signOutError: null, locked: false });
  vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
  vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
  screen = await render(<Root />);
});
afterEach(async () => {
  await screen.unmount();
  endHatSwitchCover();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setPlatform('ios');
});

describe.each<'en' | 'es'>(['en', 'es'])('a refused sign-out in %s', (memberLanguage) => {
  const line = nativeCatalogLabel(memberLanguage, REFUSED);

  it.each([['the store demo', true], ['the ordinary app', false]])('is shown and said once for each try, in %s', async (_where, storeDemo) => {
    await app({ memberLanguage, storeDemo, signOutBusy: true });
    expect(spoken()).toEqual([]);
    await app({ signOutBusy: false, signOutError: REFUSED });
    expect(screen.container.textContent).toContain(line);
    expect(spoken()).toEqual([line]);
    // A lock that comes and goes is no new try.
    await app({ locked: true });
    expect(screen.container.textContent).not.toContain(line);
    await app({ locked: false });
    expect(screen.container.textContent).toContain(line);
    expect(spoken()).toEqual([line]);
    await app({ signOutBusy: true, signOutError: null });
    await app({ signOutBusy: false, signOutError: REFUSED });
    expect(spoken()).toEqual([line, line]);
  });
});

it('leaves the iPhone to the card on Settings', async () => {
  setPlatform('ios');
  await app({ signOutBusy: true });
  await app({ signOutBusy: false, signOutError: REFUSED });
  expect(screen.container.textContent).toContain(REFUSED);
  expect(AccessibilityInfo.announceForAccessibilityWithOptions).not.toHaveBeenCalled();
});

it('stays quiet about the sign-out inside Exit demo, also when that outlasts the exit', async () => {
  await app({ storeDemoExitBusy: true });
  await app({ signOutBusy: true });
  await app({ storeDemoExitBusy: false });
  await app({ signOutBusy: false, signOutError: REFUSED });
  expect(screen.container.textContent).toBe('');
  expect(spoken()).toEqual([]);
});

it('stays quiet about the sign-out inside a role switch', async () => {
  const cover = beginHatSwitchCover('steward', 'Committee');
  await app({ signOutBusy: true });
  await act(async () => endHatSwitchCover(cover));
  await app({ signOutBusy: false, signOutError: REFUSED });
  expect(screen.container.textContent).toBe('');
  expect(spoken()).toEqual([]);
});
