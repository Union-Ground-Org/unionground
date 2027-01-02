import { afterEach, describe, expect, it, vi } from 'vitest';

import { nextTrailScope } from '../../../../src/lib/actionTrail.js';

import {
  nativeAppVersion, nativePlatform, nativeTroubleshootingTrail, noteNativeError, noteNativeRequestResult, noteNativeScreen,
  resetNativeTroubleshootingCaptureForTests, setNativeErrorReportSender, setNativeTroubleshootingCapture,
} from './troubleshootingCapture';

const REQUEST = '9d8e7f60-2222-4bcd-9eaf-ba9876543210';

afterEach(() => { resetNativeTroubleshootingCaptureForTests(); });

// #12625 part 4b: the phone keeps the same in-memory trail and sends a report
// only while capture is on and a signed-in sender is set.
describe('phone action trail', () => {
  it('notes screens by screen id and failed requests by endpoint, never an address', () => {
    noteNativeScreen('p.cases');
    noteNativeScreen('/conversation/7d1e');
    noteNativeRequestResult({ id: REQUEST, url: 'https://x.supabase.co/rest/v1/member_cases?id=eq.5', status: 403, ms: 40 });
    const steps = nativeTroubleshootingTrail.snapshot().map(({ t, ...step }) => step);
    expect(steps.slice(-2)).toEqual([
      { kind: 'screen', page: 'p.cases' },
      { kind: 'request-failed', page: 'p.cases', endpoint: 'rest/member_cases', status: 403, ms: 40, request: REQUEST },
    ]);
    expect(JSON.stringify(steps)).not.toMatch(/conversation|eq\.5/);
  });

  const changes: { change: string; login: string; facts: (string | boolean | null)[]; kept: boolean }[] = [
    { change: 'a session check', login: 'login-a', facts: ['org-1', false], kept: true },
    { change: 'another organization', login: 'login-a', facts: ['org-2', false], kept: false },
    { change: 'another account', login: 'login-b', facts: ['org-1', false], kept: false },
    { change: 'signing out', login: 'null', facts: [null, null], kept: false },
  ];
  for (const { change, login, facts, kept } of changes) it(`${kept ? 'keeps' : 'clears'} the trail after ${change}`, () => {
    let scope = nextTrailScope(null, 'login-a', ['org-1', false]);
    const enter = (screen: string) => noteNativeScreen(screen, String(scope.id));
    enter('p.cases');
    noteNativeRequestResult({ id: REQUEST, url: 'https://x.supabase.co/rest/v1/member_cases', status: 403, ms: 40 });
    const session = nativeTroubleshootingTrail.session;
    // Every return to the app first clears what the provider knows.
    scope = nextTrailScope(scope, 'login-a', [null, null]);
    enter('p.cases');
    scope = nextTrailScope(scope, login, facts);
    enter('p.account');
    expect(nativeTroubleshootingTrail.snapshot().some(step => step.request === REQUEST)).toBe(kept);
    expect(nativeTroubleshootingTrail.session === session).toBe(kept);
  });

  it('sends nothing while capture is off, and a report with the platform once it is on', () => {
    const send = vi.fn();
    setNativeErrorReportSender(send);
    noteNativeScreen('p.messages');
    noteNativeError(new TypeError('x'));
    expect(send).not.toHaveBeenCalled();
    setNativeTroubleshootingCapture(true);
    noteNativeRequestResult({ id: REQUEST, url: 'https://x.supabase.co/rest/v1/rpc/send_member_message', error: new TypeError('Network request failed'), ms: 3000 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatchObject({ platform: expect.stringMatching(/^(ios|android)$/), page: 'p.messages', error: 'TypeError', request: REQUEST, endpoint: 'rpc/send_member_message' });
  });

  it('reads the platform without loading react-native at import, and falls back when it cannot', () => {
    expect(nativePlatform(() => ({ Platform: { OS: 'ios' } }))).toBe('ios');
    expect(nativePlatform(() => { throw new Error('Flow is not supported'); })).toBe('ios');
  });

  it('reads the app version and falls back when it cannot', () => {
    expect(nativeAppVersion(() => ({ expoConfig: { version: '0.1.4' } }))).toBe('0.1.4');
    expect(nativeAppVersion(() => ({ expoConfig: { version: 'not a version!' } }))).toBe('app');
    expect(nativeAppVersion(() => { throw new Error('no native module'); })).toBe('app');
  });

  it('never reports a failure of the report function itself', () => {
    const send = vi.fn();
    setNativeErrorReportSender(send);
    setNativeTroubleshootingCapture(true);
    noteNativeScreen('p.home');
    noteNativeRequestResult({ id: REQUEST, url: 'https://x.supabase.co/rest/v1/rpc/record_client_error', status: 503, ms: 20 });
    expect(send).not.toHaveBeenCalled();
  });

  // #12660: Hermes has no globalThis.crypto. Loading the module must
  // not throw, and the trail keeps working without a session id.
  it('loads and keeps a trail on a phone without globalThis.crypto', async () => {
    vi.resetModules();
    vi.stubGlobal('crypto', undefined);
    try {
      const fresh = await import('./troubleshootingCapture');
      fresh.noteNativeScreen('p.cases');
      fresh.noteNativeError(new TypeError('x'));
      expect(fresh.nativeTroubleshootingTrail.snapshot().map((step) => step.kind)).toEqual(['screen', 'error']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it('drops the previous account’s trail and does not record its own report failures', () => {
  noteNativeScreen('p.cases', 'first');
  noteNativeScreen('p.home', 'second');
  noteNativeRequestResult({ id: REQUEST, url: 'https://x.supabase.co/rest/v1/rpc/submit_problem_report', status: 500, ms: 20 });
  expect(nativeTroubleshootingTrail.snapshot()).toEqual([{ kind: 'screen', page: 'p.home', t: 0 }]);
});
