import type { Session } from '@supabase/supabase-js';
import { afterEach, expect, it, vi } from 'vitest';
import { createCapturedSessionRpcClient, getSupabaseClient } from './supabase';
import { nativeTroubleshootingTrail, noteNativeScreen, setNativeTroubleshootingCapture } from './troubleshootingCapture';
import { buildProblemReport } from '../../../../src/lib/problemReports.js';

// Fictional labels, no token parsing or SDK access. The fake SDK selects a
// label again just before dispatch unless given a captured accessToken.
type Options = { accessToken?: () => Promise<string>; global: { fetch: typeof fetch } };
const sdk = vi.hoisted(() => ({
  checked: vi.fn(), wire: vi.fn(), beforeDispatch: vi.fn(), mutable: 'visit-b:replacement',
  made: new WeakMap<object, Options>(),
}));
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('expo-constants', () => ({ default: { expoConfig: {} } }));
vi.mock('../lib/config', () => ({ mobileConfig: {
  backendConfigured: true, supabaseUrl: 'https://fixture.invalid', supabasePublishableKey: 'fixture',
} }));
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));
vi.mock('../lib/sessionLineage', async importOriginal => {
  const actual: typeof import('../lib/sessionLineage') = await importOriginal();
  return { ...actual, sessionIDFromAccessToken: (value: string) => value.split(':')[0] };
});
vi.mock('@supabase/supabase-js', () => ({
  processLock: vi.fn(),
  createClient: (url: string, _key: string, options: Options) => {
    const client = { auth: { getSession: sdk.checked },
    rpc: (name: string) => ({
      async abortSignal(signal: AbortSignal) {
        sdk.beforeDispatch();
        const label = options.accessToken ? await options.accessToken() : sdk.mutable;
        await options.global.fetch(url + '/rest/v1/rpc/' + name, { signal });
        sdk.wire(label);
      },
    }) };
    sdk.made.set(client, options);
    return client;
  },
}));

const first = { user: { id: 'actor-a' }, access_token: 'visit-a:first' } as Session;
const next = { user: { id: 'actor-a' }, access_token: 'visit-b:replacement' } as Session;
function bind(session: Session, scope: string) {
  noteNativeScreen('p.home', scope, {
    userID: session.user.id, sessionID: session.access_token.split(':')[0]!, current: () => true,
  });
}
const capture = (session: Session) => sdk.made.get(createCapturedSessionRpcClient(session))!;
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  setNativeTroubleshootingCapture(false);
});

it('isolates native captured setup and retries before history and reporting', async () => {
  const sent = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', sent);
  getSupabaseClient();
  const attempt = async (client: Options) => {
    const label = await client.accessToken!();
    const result = await client.global.fetch('https://fixture.invalid/rest/v1/items');
    expect(result.status).toBe(503);
    return label;
  };
  bind(first, 'a');
  const pending = attempt(capture(first));
  bind(next, 'b');
  expect(await pending).toBe(first.access_token);
  const voluntary = buildProblemReport({ page: 'p.home', platform: 'ios', version: 'app', trail: nativeTroubleshootingTrail,
    category: 'other', description: '', includeSteps: true });
  expect.soft(voluntary?.trail?.map(step => step.kind)).toEqual(['screen']);
  setNativeTroubleshootingCapture(true);
  sdk.checked.mockResolvedValue({ data: { session: next } });
  expect(await attempt(capture(first))).toBe(first.access_token);
  expect.soft(sdk.checked).not.toHaveBeenCalled();
  const retrying = capture(next);
  bind({ ...next, access_token: 'visit-b:refresh' }, 'b');
  await attempt(retrying);
  await settle();
  expect(sdk.checked).toHaveBeenCalledTimes(1);
  const third = { ...first, user: { ...first.user, id: 'actor-c' }, access_token: 'visit-c:first' };
  bind(third, 'c');
  sdk.checked.mockResolvedValue({ data: { session: third } });
  expect(await attempt(retrying)).toBe(next.access_token);
  expect.soft(nativeTroubleshootingTrail.snapshot().map(step => step.kind)).toEqual(['screen']);
  expect.soft(sdk.checked).toHaveBeenCalledTimes(1);
  await attempt(capture(third));
  await settle();
  expect(sdk.checked).toHaveBeenCalledTimes(2);
  expect(sent.mock.calls.filter(([url]) => String(url).endsWith('/items'))).toHaveLength(5);
});

it.each(['staged replacement', 'off', 'departed'])('checks the native report at final dispatch: %s', async phase => {
  getSupabaseClient();
  const sent = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', sent);
  bind(first, phase);
  sdk.checked.mockResolvedValue({ data: { session: first } });
  sdk.beforeDispatch.mockImplementation(() => {
    if (phase === 'off') setNativeTroubleshootingCapture(false);
    if (phase === 'departed') bind(next, 'other');
  });
  setNativeTroubleshootingCapture(true);
  await capture(first).global.fetch('https://fixture.invalid/rest/v1/items');
  await settle();
  expect(sdk.beforeDispatch).toHaveBeenCalledTimes(1);
  expect(sdk.checked).toHaveBeenCalledTimes(1);
  if (phase === 'staged replacement') {
    expect(sdk.wire).toHaveBeenCalledExactlyOnceWith(first.access_token);
    expect(sent).toHaveBeenCalledTimes(2);
  } else {
    expect(sdk.wire).not.toHaveBeenCalled();
    expect(sent).toHaveBeenCalledTimes(1);
  }
});
