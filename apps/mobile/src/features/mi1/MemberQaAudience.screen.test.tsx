// @vitest-environment jsdom
// #13797: the phone's Ask card and reply card say who will read a question or
// a reply, in the website's own sentence, above the field and so before Post,
// in English and Spanish, on iPhone and Android. Nothing is posted.
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { messageVisibilityCatalogue } from '../../../../../src/lib/i18n/messageVisibility.js';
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
async function open(language: 'en' | 'es', officer = false) {
  lang = language;
  syncResumeDraftContext(app());
  const actor = buildNativeQaActor({
    userId: person(), organizationId: 'o', chapterId: 'c', mfaSatisfied: true,
    ...(officer ? { chapterRoles: ['steward'], roles: ['steward'], selectedHat: 'steward' } : {}),
  });
  view = await render(h(MemberQaScreen, { actor, live: true, language }));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
const sentence = (language: 'en' | 'es') => messageVisibilityCatalogue[language]['visibility.qa'];
// The element whose own text is the sentence, so its place among the card's
// controls is the order a screen reader reaches it.
function sentenceNode(language: 'en' | 'es'): Element {
  const found = [...view!.container.querySelectorAll('*')].filter((node) => node.textContent === sentence(language)
    && ![...node.children].some((child) => child.textContent === sentence(language)));
  expect(found, 'one audience sentence on the screen').toHaveLength(1);
  return found[0]!;
}
const before = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
const fieldFor = (label: string) => view!.container.querySelector<HTMLElement>(`:is(input, textarea)[aria-label="${qaText(lang, label)}"]`)!;
afterEach(async () => {
  await view?.unmount(); view = null; rpc.mockClear();
  syncResumeDraftContext({ ...app(), mode: 'signed-out', session: null });
});

describe('the phone Q&A audience sentence (#13797)', () => {
  it("carries the website's sentence word for word in the native catalogue, in both languages", () => {
    const english = "Questions and replies in Q&A: everyone in your campaign and your organization's officers can read them, shown with your first name and last initial.";
    expect(english).toBe(sentence('en'));
    expect(nativeUiText('en')(english)).toBe(sentence('en'));
    expect(nativeUiText('es')(english)).toBe(sentence('es'));
  });

  describe.each(['ios', 'android'] as const)('on %s', (platform) => {
    it.each(['en', 'es'] as const)('the Ask card says who reads a question before its field and Post (%s)', async (language) => {
      setPlatform(platform); await open(language);
      const audience = sentenceNode(language);
      expect(before(audience, fieldFor('titleLabel'))).toBe(true);
      expect(before(audience, fieldFor('bodyLabel'))).toBe(true);
      expect(before(audience, getExposed(view!.container, qaText(language, 'post')))).toBe(true);
      // Under the card's heading, ahead of both fields.
      const heading = [...view!.container.querySelectorAll('*')].find((node) => node.textContent === qaText(language, 'askTitle') && node.children.length === 0)!;
      expect(before(heading, audience)).toBe(true);
      expect(rpc.mock.calls.some(([name]) => /create|post|add|ask/i.test(String(name)))).toBe(false);
    });

    it.each(['en', 'es'] as const)("the author's follow-up card says it before its field and Send (%s)", async (language) => {
      setPlatform(platform); await open(language);
      await press(getExposed(view!.container, question.title)); await act(async () => {});
      const audience = sentenceNode(language);
      expect(before(audience, fieldFor('replyFollowUp'))).toBe(true);
      expect(before(audience, getExposed(view!.container, qaText(language, 'sendReply')))).toBe(true);
    });

    it.each(['en', 'es'] as const)("an officer's official reply card says it before its field and Send (%s)", async (language) => {
      setPlatform(platform); await open(language, true);
      await press(getExposed(view!.container, question.title)); await act(async () => {});
      const audience = sentenceNode(language);
      expect(before(audience, fieldFor('replyOfficial'))).toBe(true);
      expect(before(audience, getExposed(view!.container, qaText(language, 'sendReply')))).toBe(true);
    });
  });
});
