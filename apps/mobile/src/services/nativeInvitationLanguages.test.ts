// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122 (#9520), native
// invitations: the member and chapter invitation sends carry any language in
// the one list and send anything else as the default. A stub third language
// exists only inside this test; the shipped list stays English and Spanish.
import type { Session } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as shipped from '../../../../src/lib/languages.js';

vi.mock('../../../../src/lib/languages.js', async (original) => {
  const real = (await original()) as typeof shipped;
  const LANGUAGE_NAME_KEYS = Object.freeze({ ...real.LANGUAGE_NAME_KEYS, xx: 'auth.langStub' });
  const SHIPPED_LANGUAGES = Object.freeze(Object.keys(LANGUAGE_NAME_KEYS));
  return {
    ...real,
    LANGUAGE_NAME_KEYS,
    SHIPPED_LANGUAGES,
    LANGUAGE_SELF_NAMES: Object.freeze({ ...real.LANGUAGE_SELF_NAMES, xx: 'Stubbish' }),
    isShippedLanguage: (code: unknown) => real.isShippedLanguage(code, SHIPPED_LANGUAGES),
  };
});
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'https://unionground-live.supabase.co', portalBaseUrl: 'https://app.unionground.example' } }));
vi.mock('./privateFileAccess', () => ({ privateFileApiOrigin: () => 'https://app.unionground.example' }));
vi.mock('./supabase', () => ({
  createCapturedSessionRpcClient: () => ({ rpc: vi.fn() }),
  getSupabaseClient: () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: 'member-a' } } }, error: null }) } }),
}));

import type { NativeLanguage } from '../lib/nativeUiCopy';
import { sendChapterInvitation } from './chapterInvitations';
import { sendMemberInvitation } from './memberInvitations';

const session = { access_token: 'member-session-token', user: { id: 'member-a' } } as Session;
const accepted = () => new Response(JSON.stringify({ accepted: true }), { status: 202 });
const sentLocale = (fetcher: ReturnType<typeof vi.fn<typeof fetch>>) => (JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body)) as { locale?: unknown }).locale;

afterEach(() => { vi.unstubAllGlobals(); });

describe('the native invitation languages come from the one list', () => {
  it.each([['xx', 'xx'], ['es', 'es'], ['en', 'en'], ['fr', 'en'], ['ES', 'en'], ['', 'en']])('sends a worker invitation chosen in %j as %s', async (locale, expected) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(accepted());
    vi.stubGlobal('fetch', fetcher);
    await sendMemberInvitation(session, { fullName: 'Alex worker', email: 'alex@example.test', locale });
    expect(sentLocale(fetcher)).toBe(expected);
  });

  it.each([['xx', 'xx'], ['es', 'es'], ['en', 'en'], ['fr', 'en']])('sends a campaign invitation chosen in %s as %s', async (locale, expected) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(accepted());
    vi.stubGlobal('fetch', fetcher);
    await sendChapterInvitation(session, { fullName: 'Alex worker', email: 'alex@example.test', chapterId: 'chapter-a', locale: locale as NativeLanguage });
    expect(sentLocale(fetcher)).toBe(expected);
  });
});
