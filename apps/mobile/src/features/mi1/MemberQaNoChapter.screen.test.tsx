// @vitest-environment jsdom
// BUG-UNIONGROUND-PHONE-NO-CHAPTER-SCREENS-BLAME-THE-ROLE-OR-NAME-A-CHAPTER-20261202
// (#11708, background #9594): a person in no chapter opened Member questions
// and read "You cannot do that in this role." with an untranslated English body.
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '../../testing/reactNativeStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';
import palette from '../../theme/palette.json';
import { syncResumeDraftContext } from '../../lib/resumeDraftHolder';
import { buildNativeQaActor, qaText } from '../../lib/mi1QaShared';
import { firstChapterSetupCopy } from '../../lib/chapterAdministrationCopy';
import { noChapterYetCopy } from '../../lib/noChapterYetCopy';

const port = vi.hoisted(() => ({ roles: [] as string[], scope: null as unknown, scopeFails: false, scopeReads: 0 }));
const client = { rpc: async () => ({ data: [], error: null }) };
const app = () => ({ mode: 'authenticated', session: { user: { id: 'founder-1' }, access_token: 'fixture' }, organizationID: 'o', organizationRoles: port.roles });
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }) }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }) }));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => () => {} }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => app() }));
vi.mock('../../services/haptics', () => ({ haptics: {} }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../../services/supabase', () => ({
  getSupabaseClient: () => client,
  captureSessionWriter: () => ({ ...stubSessionWriter(() => client, 'founder-1'), check: async () => 'current' }),
  loadMobileAdminChapterScope: async () => {
    port.scopeReads += 1;
    if (port.scopeFails) throw new Error('Your Admin scope could not be confirmed.');
    return port.scope;
  },
}));
vi.mock('../ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => ({}) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '33333333-3333-4333-8333-333333333333' }));
import { MemberQaScreen } from './MemberQaScreen';

let view: Rendered | null = null;
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
async function open(language: 'en' | 'es', organizationRoles: string[]) {
  port.roles = organizationRoles;
  syncResumeDraftContext(app());
  const actor = buildNativeQaActor({ userId: 'founder-1', organizationId: 'o', chapterId: null, organizationRoles, authenticated: true, mfaSatisfied: true });
  view = await render(h(MemberQaScreen, { actor, live: true, language }));
  await settle();
}
const text = () => view?.container.textContent ?? '';
afterEach(async () => {
  await view?.unmount();
  view = null;
  port.roles = []; port.scope = null; port.scopeFails = false; port.scopeReads = 0;
  syncResumeDraftContext({ ...app(), mode: 'signed-out', session: null });
});

describe.each(['en', 'es'] as const)('Worker questions for a person in no campaign, in %s', (language) => {
  const copy = noChapterYetCopy[language];

  it('says questions live in a campaign and who adds workers, not that the role is refused', async () => {
    await open(language, []);
    expect(text()).toContain(copy.title);
    expect(text()).toContain(copy.place.qa);
    expect(text()).toContain(copy.whoAdds);
    expect(text()).not.toContain(qaText(language, 'forbidden'));
    expect(text()).not.toContain('A selected campaign is required.');
    expect(port.scopeReads).toBe(0);
  });

  it('gives an administrator of an organization with no campaigns the first-chapter setup directions', async () => {
    port.scope = { scope: 'organization', chapterID: null, chapters: [] };
    await open(language, ['admin']);
    expect(text()).toContain(firstChapterSetupCopy[language].title);
    expect(text()).toContain(firstChapterSetupCopy[language].directions);
    expect(text()).not.toContain(copy.whoAdds);
    expect(text()).not.toContain(qaText(language, 'forbidden'));
  });

  it('keeps the general wording when the administrator scope read fails or the organization has campaigns', async () => {
    port.scopeFails = true;
    await open(language, ['admin']);
    expect(text()).toContain(copy.title);
    expect(text()).not.toContain(firstChapterSetupCopy[language].title);
    await view?.unmount();
    port.scopeFails = false;
    port.scope = { scope: 'organization', chapterID: null, chapters: [{ id: 'c1', name: 'Fictional North' }] };
    await open(language, ['admin']);
    expect(text()).toContain(copy.title);
    expect(text()).not.toContain(firstChapterSetupCopy[language].title);
  });
});
