import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

// Demo walk R44: an older ballot needs the year as well as the phone zone.
const CLOSES_AT = '2025-07-24T04:30:00+00:00';
const DEVICE_ZONE = 'America/Los_Angeles';
const GROUP_ZONE = 'America/New_York';

const backend = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  language: 'en' as 'en' | 'es',
}));

// The survey card, the unit editors (#9240 pull request D), the campaign draft and Be heard (pull request C) import the shared draft hook, whose attempt keys come from expo-crypto.
// CaseRowOpens (#12816) draws a chevron; the icon set does not load under Node.
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
// #13433: Be heard draws the chapter desk's Pareto chart (react-native-svg).
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }), useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn() } }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../lib/hatFunctions', async (importOriginal) => ({
  ...(await importOriginal() as typeof import('../lib/hatFunctions')),
  STAFF_HAT_FUNCTIONS: { steward: [] },
}));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    mode: 'authenticated', memberLanguage: backend.language, session: { user: { id: 'steward-fixture' } },
    dashboard: { member: { id: 'steward-fixture', chapterID: 'chapter-fixture', language: backend.language } },
    authorizedRoles: ['steward'], chapterRoles: ['steward'], organizationRoles: [],
  }),
}));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => ({
    rpc: async (name: string) => (name === 'get_staff_vote_campaigns'
      ? { data: { campaigns: backend.rows, counts: { all: backend.rows.length, draft: 1, open: 1, closed: 1 }, nextCursor: null, canManageChapter: true, canManageUnion: false }, error: null }
      : { data: null, error: { code: 'PGRST202', message: `unexpected ${name}` } }),
  }), session?.user?.id ?? 'member-a'),
  getSupabaseClient: () => ({
    rpc: async (name: string) => (name === 'get_staff_vote_campaigns'
      ? { data: { campaigns: backend.rows, counts: { all: backend.rows.length, draft: 1, open: 1, closed: 1 }, nextCursor: null, canManageChapter: true, canManageUnion: false }, error: null }
      : { data: null, error: { code: 'PGRST202', message: `unexpected ${name}` } }),
  }),
}));
// LiveFeatureScreens also holds Forms and Casework, which reach native modules.
vi.mock('../services/attachments', () => ({ pickAuthorizedDocument: vi.fn() }));
vi.mock('../services/privateFileAccess', () => ({ PrivateFileError: class extends Error {}, requestPrivateFileInspection: vi.fn(), downloadPrivateObjectToFile: vi.fn(), privateFileApiOrigin: () => 'https://sample.unionground.example' }));
vi.mock('../components/SignaturePad', () => ({ SignaturePad: () => null }));
vi.mock('../services/unitSettings', () => ({ loadNativeUnitSettings: vi.fn(), loadNativeUnitEditor: vi.fn(), saveNativeUnitWorkload: vi.fn(), saveNativeUnitOverrides: vi.fn(), saveNativeChapterUnitSettings: vi.fn() }));

import { LiveCampaignsScreen } from './LiveFeatureScreens';

function row(id: string, state: 'draft' | 'open' | 'closed') {
  return { id, kind: 'ballot', state, scope: 'chapter', titleEn: `Vote ${id}`, titleEs: '', bodyEn: '', closesAt: CLOSES_AT, quorumTarget: 1, options: [{}, {}], optionCount: 2 };
}

let view: Rendered | null = null;
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); vi.unstubAllEnvs(); });

describe.each<'ios' | 'android'>(['ios', 'android'])('the Campaigns list close time on %s', (os) => {
  it.each<{ language: 'en' | 'es'; closed: string; closes: string }>([
    { language: 'en', closed: 'Closed', closes: 'Closes' },
    { language: 'es', closed: 'Cerró el', closes: 'Cierra el' },
  ])('shows the year, date and group clock in $language away from the group', async ({ language, closed, closes }) => {
    vi.stubEnv('TZ', DEVICE_ZONE);
    setPlatform(os);
    backend.language = language;
    backend.rows = [row('d1', 'draft'), row('o1', 'open'), row('c1', 'closed')];
    view = await render(h(LiveCampaignsScreen));
    for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    // The shared formatter spells the Spanish meridiem with a space.
    const text = (view.container.textContent ?? '').replace(/a\.\s*m\./gu, 'a.m.');
    const clock = new Intl.DateTimeFormat(language === 'es' ? 'es-US' : 'en-US', {
      timeZone: GROUP_ZONE, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    }).format(new Date(CLOSES_AT)).replace(/[\u202F\u00A0]/g, ' ').replace(/a\.\s*m\./gu, 'a.m.');
    const expected = `${clock} EDT`;
    expect(text).toContain(`${closed} ${expected}`);
    if (language === 'en') expect(text).toContain('Closed Jul 24, 2025, 12:30 AM EDT');
    expect(text).toContain(`${closes} ${expected}`);
  });
});

// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122, tooling ledger
// 1069 (#12423): the list names each campaign through the
// shared rule; a Spanish title of only spaces shows the English one.
describe('the Campaigns list titles in the reader\'s language', () => {
  it('shows the Spanish title, and the English one where the Spanish is only spaces', async () => {
    backend.language = 'es';
    backend.rows = [{ ...row('o1', 'open'), titleEs: 'Votación o1' }, { ...row('o2', 'open'), titleEs: '   ' }];
    view = await render(h(LiveCampaignsScreen));
    for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const text = view.container.textContent ?? '';
    expect(text).toContain('Votación o1');
    expect(text).toContain('Vote o2');
  });
});

