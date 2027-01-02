// #14106, LEDGER-1694/1698: the phone asks the portal's suggestion check which
// starters Compass's own question path grounds (api/_lib/compassSuggestionCheck.js).
import type { Session } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { getSession: vi.fn() } }), processLock: vi.fn() }));
vi.mock('../lib/config', () => ({
  mobileConfig: {
    backendConfigured: true,
    supabaseUrl: 'https://unionground-sample.supabase.co',
    supabasePublishableKey: 'sb_publishable_test-key',
    compassNetworkEnabled: true,
    previewEnabled: false,
    portalBaseUrl: 'https://sample.unionground.example',
  },
}));
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));

import { checkCompassSuggestions } from './supabase';

const session = { access_token: 'member-token' } as Session;
const arbitration = 'What does the contract say about arbitration?';
const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
afterEach(() => { vi.unstubAllGlobals(); });

describe('checkCompassSuggestions (#14106, LEDGER-1694)', () => {
  it('posts the starters to /api/guide as the worker and keeps only the ones it sent', async () => {
    const fetcher = vi.fn(async () => reply(200, { grounded: [arbitration, 'Not asked?', 7] }));
    vi.stubGlobal('fetch', fetcher);
    await expect(checkCompassSuggestions(session, [arbitration, 'How do I find my committee member?'])).resolves.toEqual([arbitration]);
    expect(fetcher).toHaveBeenCalledWith('https://sample.unionground.example/api/guide', {
      method: 'POST',
      headers: { Authorization: 'Bearer member-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'suggestion_check', questions: [arbitration, 'How do I find my committee member?'] }),
    });
  });

  it('asks nothing for no starters, and throws on any failure so the panel offers none', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    await expect(checkCompassSuggestions(session, [])).resolves.toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
    for (const answer of [reply(503, { code: 'retrieval_unavailable' }), reply(200, { grounded: 'x' }), reply(200, null), { ok: true, status: 200, json: async () => { throw new Error('html'); } }]) {
      vi.stubGlobal('fetch', vi.fn(async () => answer));
      await expect(checkCompassSuggestions(session, [arbitration])).rejects.toThrow();
    }
  });
});
