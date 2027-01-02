import { beforeEach, describe, expect, it, vi } from 'vitest';

// Ledger 1509: the Supabase client puts every fetch that threw at status 0, a
// certificate refusal and a refused redirect among them. The appointment
// history and the saved Pulse charts read status 0 by its words, so only a
// lost connection asks the member to check it. Each failure here comes back
// through the real client; only the network under it is a stand-in.
const network = vi.hoisted(() => ({ answer: null as null | ((url: string) => Promise<Response>) }));
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('@supabase/supabase-js', async (importOriginal) => {
  const actual: typeof import('@supabase/supabase-js') = await importOriginal();
  return {
    ...actual,
    createClient: (url: string, key: string) => actual.createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      db: { retry: false },
      global: {
        fetch: (input: unknown) => {
          if (!network.answer) throw new Error('no network answer set');
          return network.answer(String(input));
        },
      },
    }),
  };
});
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'https://status-zero-test.invalid', supabasePublishableKey: 'sb_publishable_test' } }));
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));
import { getSupabaseClient, loadMobileAppointmentHistory } from './supabase';
import { ChartReadError, ChartSaveError, ChartShareError, loadChart, saveChart, shareChart } from './savedPulseCharts';
import { appointmentHistoryFailureText } from '../lib/calendarExportFailure';
import { NEW_CHART } from '../lib/savedPulseCharts';

const ID = '11111111-1111-4111-8111-111111111111';
// The devices' own words (#13618 probe, Dec 9, 2026, and the #13712 cases).
const IPHONE_NO_ANSWER = 'fetch failed: UnexpectedException: Could not connect to the server. (at ExpoModulesCore/Promise.swift:56)';
const NOT_THE_CONNECTION = [
  'fetch failed: UnexpectedException: The certificate for this server is invalid. (at ExpoModulesCore/Promise.swift:56)',
  'fetch failed: javax.net.ssl.SSLHandshakeException: java.security.cert.CertPathValidatorException: Trust anchor for certification path not found.',
  "fetch failed: Redirect is not allowed when redirect mode is 'error'",
];

function thrown(words: string) {
  network.answer = async () => { throw new Error(words); };
}

async function failure(read: () => Promise<unknown>): Promise<unknown> {
  return read().then(() => { throw new Error('the read succeeded'); }, (error: unknown) => error);
}

beforeEach(() => { network.answer = null; });

describe('one-on-one history at status 0, through the real client and loader', () => {
  const read = () => failure(() => loadMobileAppointmentHistory(ID));

  it('asks the worker to check the connection only when the request got no answer', async () => {
    thrown(IPHONE_NO_ANSWER);
    expect(appointmentHistoryFailureText(await read())).toBe('That one-on-one history could not be loaded. Check your connection and try again.');
  });

  it.each(NOT_THE_CONNECTION)('keeps the general failure for %s', async (words) => {
    thrown(words);
    expect(appointmentHistoryFailureText(await read())).toBe('That one-on-one history could not be loaded. Try again.');
  });

  it('keeps a gateway reply the server sent as the service’s side', async () => {
    network.answer = async () => new Response('upstream request aborted: connection reset by peer', { status: 502 });
    expect(appointmentHistoryFailureText(await read())).toBe('The service couldn’t load the one-on-one history. Try again in a moment.');
  });
});

describe('saved Pulse charts at status 0, through the real client', () => {
  // The chart service takes its client; the real one reaches the same stand-in network.
  const client = (): Parameters<typeof loadChart>[0] => {
    const real = getSupabaseClient();
    if (!real) throw new Error('no client');
    return real;
  };
  const chart: Parameters<typeof saveChart>[2] = { id: ID, title: 'Recorded', spec: { ...NEW_CHART, measure: 'published_actions' }, scope: 'chapter', pinned: false, home: false };
  const reasons = async () => {
    const read = await failure(() => loadChart(client(), 'member', ID));
    const saved = await failure(() => saveChart(client(), 'member', chart));
    const shared = await failure(() => shareChart(client(), 'member', ID, 'chapter', ID));
    expect(read).toBeInstanceOf(ChartReadError);
    expect(saved).toBeInstanceOf(ChartSaveError);
    expect(shared).toBeInstanceOf(ChartShareError);
    return [read, saved, shared].map((error) => (error as { reason: string }).reason);
  };

  it('reads a request that got no answer as a lost connection', async () => {
    thrown(IPHONE_NO_ANSWER);
    expect(await reasons()).toEqual(['connection', 'connection', 'connection']);
  });

  it.each(NOT_THE_CONNECTION)('keeps %s off the lost connection', async (words) => {
    thrown(words);
    expect(await reasons()).toEqual(['unknown', 'unconfirmed', 'unconfirmed']);
  });
});
