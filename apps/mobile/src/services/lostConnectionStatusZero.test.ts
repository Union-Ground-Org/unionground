import { TEST_BACKENDS } from '../test/backends';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Ledger 1516: four more places read any status 0 as a lost connection. The
// Supabase client puts every fetch that threw at status 0, a certificate
// refusal and a refused redirect among them, and the email routes' own fetch
// throws the same words. Each failure here comes back through the real client
// (or the real fetch call) and the real loader; only the network is a stand-in.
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
// The email routes send only to the Union Ground portal, so the stand-in
// configuration names it; nothing leaves the test.
vi.mock('../lib/config', async () => {
  return { mobileConfig: {
    backendConfigured: true,
    supabaseUrl: TEST_BACKENDS.live.supabaseUrl,
    portalBaseUrl: TEST_BACKENDS.live.portal,
    supabasePublishableKey: 'sb_publishable_test',
  } };
});
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));
import { getSupabaseClient, loadMobileHealthPortfolio } from './supabase';
import { loadChapterInvitations } from './chapterInvitations';
import { requestEmailPasswordReset } from './emailAuth';
import { deskLoadFailure } from '../lib/invitationDeskLoadFailure';
import { chapterHealthReadMessage } from '../lib/chapterHealth';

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

beforeEach(() => {
  network.answer = null;
  // The email routes call the app's global fetch, Expo's on a phone.
  vi.stubGlobal('fetch', (input: unknown) => {
    if (!network.answer) throw new Error('no network answer set');
    return network.answer(String(input));
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const invitationReader: Parameters<typeof loadChapterInvitations>[0] = {
  client: async () => {
    const real = getSupabaseClient();
    if (!real) throw new Error('no client');
    return real;
  },
};

const places = {
  invitations: async () => deskLoadFailure(await failure(() => loadChapterInvitations(invitationReader))),
  chapterHealth: async () => chapterHealthReadMessage(await failure(() => loadMobileHealthPortfolio())),
  resetRequest: async () => (await requestEmailPasswordReset('member@example.org', 'en')).status,
};

const lostConnection = {
  invitations: 'Couldn’t reach the invitation service. Check your connection and try again.',
  chapterHealth: 'The connection was lost while refreshing campaign health. Try again.',
  resetRequest: 'offline',
};

const generalFailure = {
  invitations: 'Invitations didn’t load. Try again.',
  chapterHealth: 'Campaign health could not be refreshed.',
  resetRequest: 'unavailable',
};

describe.each(Object.keys(places) as (keyof typeof places)[])('%s at status 0, through the real client', (place) => {
  it('names the connection when the request got no answer', async () => {
    thrown(IPHONE_NO_ANSWER);
    expect(await places[place]()).toBe(lostConnection[place]);
  });

  it.each(NOT_THE_CONNECTION)('keeps the general failure for %s', async (words) => {
    thrown(words);
    expect(await places[place]()).toBe(generalFailure[place]);
  });
});
