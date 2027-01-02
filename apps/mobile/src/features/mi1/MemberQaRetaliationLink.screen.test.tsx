// @vitest-environment jsdom
// #14158 (A5): under the who-reads line, the Ask card and the asker's follow-up
// card carry the rights guide's "not legal advice" line and a link to its words
// on retaliation, in the website's own words, on iPhone and Android, in English
// and Spanish. The caller passes the link only for a United States
// organization; without it nothing shows, and a steward's official reply card
// never carries it.
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { voiceStrings as voiceEnglish } from '../../../../../src/lib/i18n/locales/en/voice.js';
import { voiceStrings as voiceSpanish } from '../../../../../src/lib/i18n/locales/es/voice.js';
import { getExposed, press, render, setPlatform, type Rendered } from '../../testing/reactNativeStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';
import palette from '../../theme/palette.json';
import { syncResumeDraftContext } from '../../lib/resumeDraftHolder';
import { harnessApp } from '../../testing/retainedDraftHarness';
import { buildNativeQaActor, qaText } from '../../lib/mi1QaShared';
import { nativeUiText } from '../../lib/nativeUiCopy';

const question = {
  id: '11111111-1111-4111-8111-111111111111', organizationId: 'o', chapterId: 'c', title: 'Overtime pay', body: 'A body',
  status: 'open', authoredByMe: true, replies: [], updatedAt: '2026-12-11T12:00:00Z',
};
const rpc = vi.hoisted(() => vi.fn());
const client = { rpc: async (name: string) => {
  rpc(name);
  return { data: name.startsWith('get') ? question : name.startsWith('list') ? [question] : null, error: null };
} };
// The repository's one signed-in phone fixture (an officer of org-a).
const app = () => harnessApp();
const person = () => harnessApp().session?.user.id ?? '';
vi.mock('expo-router', () => ({
  useRouter: () => ({ canGoBack: () => true, back: vi.fn() }),
  useIsFocused: () => true,
  useNavigation: () => ({ setOptions: vi.fn() }),
}));
vi.mock('react-native', async () => ({ ...await import('../../testing/reactNativeStandIn'), BackHandler: {
  addEventListener: () => ({ remove: () => {} }),
} }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/Chicago' }) }));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => () => {} }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({ ...app(), memberLanguage: lang }) }));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../../services/supabase', () => ({ getSupabaseClient: () => client,
  captureSessionWriter: () => ({ ...stubSessionWriter(() => client, person()), check: async () => 'current' }) }));
vi.mock('../ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => ({}) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => question.id }));
import { MemberQaScreen } from './MemberQaScreen';

let view: Rendered | null = null;
let lang: 'en' | 'es' = 'en';
async function open(language: 'en' | 'es', { officer = false, refused = false, onOpen = null as (() => void) | null } = {}) {
  lang = language;
  syncResumeDraftContext(app());
  const actor = buildNativeQaActor({
    userId: refused ? null : person(), organizationId: 'o', chapterId: 'c', mfaSatisfied: true, authenticated: !refused,
    ...(officer ? { chapterRoles: ['steward'], roles: ['steward'], selectedHat: 'steward' } : {}),
  });
  view = await render(h(MemberQaScreen, { actor, live: true, language, onOpenRetaliationGuide: onOpen }));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
const website = { en: voiceEnglish, es: voiceSpanish } as const;
const note = (language: 'en' | 'es') => website[language]['qaProtection.notLegalAdvice'];
const link = (language: 'en' | 'es') => website[language]['qaProtection.retaliationLink'];
const audience = (language: 'en' | 'es') => nativeUiText(language)("Questions and replies in Q&A: everyone in your campaign and your organization's officers can read them, shown with your first name and last initial.");
function textNodes(text: string): Element[] {
  return [...view!.container.querySelectorAll('*')].filter((node) => node.textContent === text
    && ![...node.children].some((child) => child.textContent === text));
}
const before = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
afterEach(async () => {
  await view?.unmount(); view = null; rpc.mockClear();
  syncResumeDraftContext({ ...app(), mode: 'signed-out', session: null });
});

describe('the phone Q&A retaliation guide link (#14158, A5)', () => {
  it("carries the website's two lines word for word in the native catalogue, in both languages", () => {
    const line = 'The rights guide is general information, not legal advice.' as const;
    const label = 'Read what the rights guide says about retaliation' as const;
    expect(line).toBe(voiceEnglish['qaProtection.notLegalAdvice']);
    expect(label).toBe(voiceEnglish['qaProtection.retaliationLink']);
    for (const language of ['en', 'es'] as const) {
      expect(nativeUiText(language)(line)).toBe(note(language));
      expect(nativeUiText(language)(label)).toBe(link(language));
    }
  });

  describe.each(['ios', 'android'] as const)('on %s', (platform) => {
    it.each(['en', 'es'] as const)('the Ask card puts the line and the link under the who-reads line, and the link opens the guide (%s)', async (language) => {
      setPlatform(platform);
      const onOpen = vi.fn();
      await open(language, { onOpen });
      const [who] = textNodes(audience(language));
      const [line] = textNodes(note(language));
      const button = getExposed(view!.container, link(language));
      expect(before(who!, line!)).toBe(true);
      expect(before(line!, button)).toBe(true);
      expect(before(button, getExposed(view!.container, qaText(language, 'post')))).toBe(true);
      await press(button);
      expect(onOpen).toHaveBeenCalledTimes(1);
    });

    it.each(['en', 'es'] as const)('outside the United States (no link passed) nothing about it shows (%s)', async (language) => {
      setPlatform(platform); await open(language);
      expect(textNodes(note(language))).toHaveLength(0);
      expect(textNodes(link(language))).toHaveLength(0);
    });

    it.each(['en', 'es'] as const)("is on the asker's follow-up card (%s)", async (language) => {
      setPlatform(platform); const onOpen = vi.fn(); await open(language, { onOpen });
      await press(getExposed(view!.container, question.title)); await act(async () => {});
      expect(before(textNodes(audience(language))[0]!, textNodes(note(language))[0]!)).toBe(true);
      expect(before(textNodes(note(language))[0]!, getExposed(view!.container, link(language)))).toBe(true);
      expect(before(getExposed(view!.container, link(language)), getExposed(view!.container, qaText(language, 'sendReply')))).toBe(true);
      await press(getExposed(view!.container, link(language))); expect(onOpen).toHaveBeenCalledTimes(1);
    });

    it.each(['en', 'es'] as const)('offers no link or posting action when Q&A access is refused (%s)', async (language) => {
      setPlatform(platform); const onOpen = vi.fn(); await open(language, { refused: true, onOpen });
      expect(textNodes(link(language))).toHaveLength(0);
      expect(textNodes(note(language))).toHaveLength(0);
      expect(onOpen).not.toHaveBeenCalled();
      expect(rpc.mock.calls.some(([name]) => /^(ask|add|post|create|remove|archive|vote)_/u.test(String(name)))).toBe(false);
    });

    it.each(['en', 'es'] as const)("is not on a committee member's official reply card (%s)", async (language) => {
      setPlatform(platform); await open(language, { officer: true, onOpen: vi.fn() });
      await press(getExposed(view!.container, question.title)); await act(async () => {});
      expect(textNodes(audience(language))).toHaveLength(1);
      expect(textNodes(link(language))).toHaveLength(0);
    });
  });
});
