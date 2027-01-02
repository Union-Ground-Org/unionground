// @vitest-environment jsdom
// #16929 on the real AppProvider: the check of the sign-in that an open case asks
// for when the server no longer takes the sign-in (caseSignInRanOut.screen.test.tsx
// has the page). It belongs to one sign-in, and the page is signed in again only
// with every right read anew. The server is a stand-in.
import * as harness from '../testing/lifecycleServer';
import '../testing/lifecycleMocks';
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { sessionIDFromAccessToken } from '../lib/sessionLineage';

const { AppProvider, useApp } = await import('./AppProvider');
const PERSON = '2b1d5d4e-0000-4000-8000-00000000000a';
const LOGIN = '6f1a2b3c-0000-4000-8000-0000000000a1';
const NEXT = '2b1d5d4e-0000-4000-8000-00000000000b';
const NEXT_LOGIN = '6f1a2b3c-0000-4000-8000-0000000000b1';
let screen: Rendered | undefined;
let app: ReturnType<typeof useApp>;
const drawn: string[] = [];
const Page = () => {
  app = useApp();
  const reads = app.resumeDraftReads;
  drawn.push(`${app.mode}${app.mode === 'authenticated' && !(reads?.dashboard && reads.memberships && reads.staff) ? ', rights not read' : ''}`);
  return null;
};
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const renewals = () => harness.server.calls.filter((call) => call.name === 'auth.refresh').length;

beforeEach(async () => {
  vi.useFakeTimers();
  harness.reset(PERSON, LOGIN, 'password');
  screen = await render(h(AppProvider, null, h(Page)));
  await pass(200);
  expect(app.mode).toBe('authenticated');
});
afterEach(async () => { await screen?.unmount(); screen = undefined; harness.appState.listeners.clear(); vi.useRealTimers(); setPlatform('ios'); });

describe.each<'ios' | 'android'>(['ios', 'android'])('the check of a sign-in on %s', (platform) => {
  beforeEach(() => { setPlatform(platform); });

  it('renews the same sign-in once, under the cover, and is signed in only with all rights read again', async () => {
    const before = app.session!.access_token;
    const asked = renewals();
    drawn.length = 0;
    await act(async () => { void app.retrySessionAuthentication(); void app.retrySessionAuthentication(); });
    await pass(1_000);
    expect(renewals()).toBe(asked + 1);
    expect(app.session!.access_token).not.toBe(before);
    expect(sessionIDFromAccessToken(app.session!.access_token)).toBe(LOGIN);
    expect(drawn).toContain('booting');
    expect(drawn.at(-1)).toBe('authenticated');
    expect(drawn.slice(drawn.indexOf('booting'))).not.toContain('authenticated, rights not read');
  });

  it('does nothing to the next person when the one before asked for it', async () => {
    const theOneBefore = app.retrySessionAuthentication;
    harness.server.sessionID = NEXT_LOGIN;
    await act(async () => { harness.emitAuth('SIGNED_IN', harness.sessionFor(NEXT, NEXT_LOGIN, 'password')); });
    await pass(1_000);
    expect(app.session!.user.id).toBe(NEXT);
    const theirs = app.session!.access_token;
    const asked = renewals();
    drawn.length = 0;
    let ran: boolean | undefined;
    await act(async () => { ran = await theOneBefore(); });
    await pass(1_000);
    expect(ran).toBe(false);
    expect(renewals()).toBe(asked);
    expect(app.session!.access_token).toBe(theirs);
    expect(drawn).not.toContain('booting');
  });
});
