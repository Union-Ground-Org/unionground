// @vitest-environment jsdom
// #16275 on the real AppProvider and the real calls to Auth: the server does
// not answer a sign-out. Private pages are covered at once; what is reported
// as done is only what the server has said.
import * as harness from '../testing/lifecycleServer';
import '../testing/lifecycleMocks';
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import { appCover } from '../lib/appCover';
import palette from '../theme/palette.json';
import { SIGNED_OUT_ELSEWHERE_NOTICE } from '../lib/foregroundSessionRevocationWatch';

// The phone's own files; signOutHandler.test.ts covers those steps.
vi.mock('../services/attachments', async (original) => ({
  ...await original<object>(), purgeAttachmentCacheForSignOut: async () => undefined, purgeAttachmentCacheForSessionLoss: async () => true,
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../components/ui', async () => ({ ...await import('../testing/uiStandIn') }));

const { AppProvider, useApp } = await import('./AppProvider');
const { SignOutFailedPanel } = await import('../components/SigningOutStatus');

const PERSON = '2b1d5d4e-0000-4000-8000-00000000000a';
const LOGIN = '6f1a2b3c-0000-4000-8000-0000000000a1';
let screen: Rendered | undefined;
let app: ReturnType<typeof useApp>;
let endedOnServer = false;
function Page() {
  app = useApp();
  // As app/_layout.tsx asks for the cover and lays the panel over the page.
  const signingOut = app.signOutBusy && app.mode !== 'signedOut';
  const { shown } = appCover({ deletionShown: false, privacyCovered: app.privacyCovered, locked: app.locked, signingOut, pathname: '/conversation/1' });
  return h('div', null, h('main', null, shown ? 'Covered' : app.dashboard ? 'Private messages' : 'Sign in'),
    app.session ? h(SignOutFailedPanel, { key: app.session.user.id, signingOut }) : null);
}
const text = () => screen!.container.querySelector('main')!.textContent;
const panel = () => screen!.container.querySelector('main + *')?.textContent ?? '';
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const never = () => new Promise<never>(() => undefined);

beforeEach(async () => {
  vi.useFakeTimers();
  endedOnServer = false;
  // Auth, as the phone reaches it: silent until the server is back.
  vi.stubGlobal('fetch', vi.fn(async (url: unknown) => (endedOnServer && String(url).includes('/auth/v1/user')
    ? new Response(JSON.stringify({ code: 'session_not_found', error_code: 'session_not_found', msg: 'Session from session_id claim in JWT does not exist' }), { status: 403, headers: { 'content-type': 'application/json' } })
    : never())));
  harness.reset(PERSON, LOGIN, 'password');
  harness.server.handlers.delete_my_native_push_installation = () => ({ data: true });
  screen = await render(h(AppProvider, null, h(Page)));
  await pass(200);
  expect(text()).toBe('Private messages');
});
afterEach(async () => { await screen?.unmount(); screen = undefined; harness.appState.listeners.clear(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('covers at once, also after the background, and gives the page back with the reason when no answer comes', async () => {
  harness.server.handlers.prepare_my_signout = never;
  await act(async () => { void app.signOut(); });
  expect(text()).toBe('Covered');
  await pass(5_000);
  await act(async () => { harness.setAppState('background'); });
  expect(text()).toBe('Covered');
  await act(async () => { harness.setAppState('active'); });
  await pass(5_000);
  expect(text()).toBe('Covered');
  await pass(30_000);
  expect(app.signOutBusy).toBe(false);
  expect(app.mode).toBe('authenticated');
  expect(text()).toBe('Private messages');
  expect(app.signOutError).toContain('You are still signed in on this phone');
  // It stays until it is closed, wherever the page behind it has moved to.
  await pass(120_000);
  expect(panel()).toContain('You are still signed in on this phone');
  await press(getExposed(screen!.container, 'Close'));
  expect(panel()).toBe('');
});

it('leads to the sign-in page, not to a half-open app, when the server had ended the session after all', async () => {
  harness.server.handlers.prepare_my_signout = never;
  await act(async () => { void app.signOut(); });
  await pass(27_000);
  expect(app.mode).toBe('authenticated');
  // The server is back, and its next answer is that the session is over.
  endedOnServer = true;
  harness.server.session = null;
  await pass(45_000);
  expect(app.mode).toBe('signedOut');
  expect(app.dashboard).toBeNull();
  expect(app.session).toBeNull();
  expect(app.signedOutNotice).toBe(SIGNED_OUT_ELSEWHERE_NOTICE);
  // The words of the failed try end with the session (this test's phone has no
  // file store, so its offline clean-up may still be named).
  expect(app.signOutError ?? '').not.toContain('still signed in');
  expect(text()).toBe('Sign in');
  expect(panel()).toBe('');
});

it('gives the page back with the reason when the server answers and refuses', async () => {
  harness.server.handlers.prepare_my_signout = () => ({ error: { code: 'PGRST202', message: 'Could not find the function' } });
  await act(async () => { void app.signOut(); });
  await pass(26_000);
  expect(app.mode).toBe('authenticated');
  expect(app.signOutError).toContain('You are still signed in on this phone. Sign-out is incomplete because the service refused');
  expect(panel()).toContain('service refused');
  expect(text()).toBe('Private messages');
});
