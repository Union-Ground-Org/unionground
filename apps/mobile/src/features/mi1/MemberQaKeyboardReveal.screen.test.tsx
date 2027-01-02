// @vitest-environment jsdom
// #11071: iOS lifts only a focused field above the keyboard. On phone
// Questions the search, question and reply fields each lift their button with
// them, and each limit line sits above its field, read before typing.
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type as typeText, type Rendered } from '../../testing/reactNativeStandIn';
import { blurField, focusField, keyboardActionDock, keyboardReveal, lastRevealedBlock, lastRevealTarget, liftLeavesCovered, resetKeyboardReveal } from '../../testing/keyboardRevealStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';
import palette from '../../theme/palette.json';
import { syncResumeDraftContext } from '../../lib/resumeDraftHolder';
import { buildNativeQaActor, qaText } from '../../lib/mi1QaShared';

const question = { id: '11111111-1111-4111-8111-111111111111', title: 'Overtime pay', body: 'A body', status: 'open', authoredByMe: true, replies: [] };
let detailRead: Promise<void> | null = null;
const client = { rpc: async (name: string) => {
  if (name.startsWith('get')) await detailRead;
  return { data: name.startsWith('get') ? question : [question], error: null };
} };
const app = () => ({ mode: 'authenticated', session: { user: { id: 'p' }, access_token: 'fixture' }, organizationID: 'o' });
const nav = vi.hoisted(() => ({ back: vi.fn(), setOptions: vi.fn(), backHandlers: new Set<() => boolean>() }));
vi.mock('expo-router', () => ({
  useRouter: () => ({ canGoBack: () => true, back: nav.back }),
  useIsFocused: () => true,
  useNavigation: () => ({ setOptions: nav.setOptions }),
}));
vi.mock('react-native', async () => {
  const standIn: typeof import('../../testing/keyboardRevealStandIn') = await import('../../testing/keyboardRevealStandIn');
  const { reactNativeWithRevealBlocks, TextInputWithChangingRef } = standIn;
  return { ...reactNativeWithRevealBlocks, TextInput: TextInputWithChangingRef, BackHandler: {
    addEventListener: (_event: string, handler: () => boolean) => {
      nav.backHandlers.add(handler);
      return { remove: () => nav.backHandlers.delete(handler) };
    },
  } };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../../components/TopChrome', () => ({
  FrostedCapsule: ({ children }: { children?: ReactNode }) => h('div', null, children),
  withAlpha: (hex: string) => hex,
}));
vi.mock('../../components/ui', async () => (await import('../../testing/keyboardRevealStandIn')).uiWithRevealScreen);
vi.mock('../../components/ScreenKeyboardReveal', async () => (await import('../../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
const say = vi.hoisted(() => vi.fn((_: string) => () => {}));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => say }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({ ...app(), memberLanguage: lang }) }));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../../services/supabase', () => ({ getSupabaseClient: () => client,
  captureSessionWriter: () => ({ ...stubSessionWriter(() => client, 'p'), check: async () => 'current' }) }));
vi.mock('../ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => ({}) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => question.id }));
import { MemberQaScreen } from './MemberQaScreen';

let view: Rendered;
let lang: 'en' | 'es' = 'en';
async function open(language: 'en' | 'es' = 'en') {
  lang = language;
  syncResumeDraftContext(app());
  const actor = buildNativeQaActor({ userId: 'p', organizationId: 'o', chapterId: 'c', authenticated: true, mfaSatisfied: true });
  const body = h(MemberQaScreen, { actor, live: true, language });
  view = await render(body);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
const field = (label: string) => view.container.querySelector<HTMLElement>(`:is(input, textarea)[aria-label="${qaText(lang, label)}"]`)!;
beforeEach(() => resetKeyboardReveal());
afterEach(async () => {
  await view.unmount(); detailRead = null; nav.back.mockClear(); nav.setOptions.mockClear();
  syncResumeDraftContext({ ...app(), mode: 'signed-out', session: null });
});

const button = (label: string) => getExposed(view.container, qaText(lang, label));
const caps = {
  en: 'Up to 10000 characters. Pasted text beyond the limit is cut.',
  es: 'Hasta 10000 caracteres. Si pegas más, se recorta lo que sobra.',
};
// The limit line is a sibling read before the field, outside the lifted block.
function limitLineBefore(block: HTMLElement, input: HTMLElement) {
  const line = Array.from(view.container.querySelectorAll('*')).find((node) => node.children.length === 0 && node.textContent === caps[lang]
    && (node.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    && (node.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_CONTAINED_BY) === 0
    && !block.contains(node));
  expect(line).toBeTruthy();
}

describe.each<'ios' | 'android'>(['ios', 'android'])('phone Questions keep each button above the keyboard (%s)', platform => {
  it.each<'en' | 'es'>(['en', 'es'])('lifts the question title with Post in %s', async (language) => {
    setPlatform(platform); await open(language);
    await focusField(field('titleLabel'));
    expect(lastRevealedBlock().contains(button('post'))).toBe(true);
  });

  it.each<'en' | 'es'>(['en', 'es'])('lifts the question with Post, its limit line above it (%s)', async (language) => {
    setPlatform(platform); await open(language);
    const input = field('bodyLabel');
    await focusField(input);
    const block = lastRevealedBlock();
    const target = lastRevealTarget();
    expect(block.contains(input)).toBe(true);
    expect(block.contains(button('post'))).toBe(true);
    expect(block.contains(field('titleLabel'))).toBe(true);
    expect([...block.querySelectorAll('*')].some((node) => node.textContent === caps[lang]
      && (node.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)).toBe(true);
    await blurField(input);
    expect(keyboardReveal.release).toHaveBeenCalledExactlyOnceWith(target);
  });

  it.each<'en' | 'es'>(['en', 'es'])('lifts the search with its Search button (%s)', async (language) => {
    setPlatform(platform); await open(language);
    const input = field('searchLabel');
    await focusField(input);
    const block = lastRevealedBlock();
    const target = lastRevealTarget();
    expect(block.contains(input)).toBe(true);
    expect(block.contains(getExposed(block, qaText(language, 'searchLabel')))).toBe(true);
    expect(block.contains(button('post'))).toBe(false);
    await blurField(input);
    expect(keyboardReveal.release).toHaveBeenCalledExactlyOnceWith(target);
  });

  it.each<'en' | 'es'>(['en', 'es'])('lifts a follow-up with Send reply, its limit line above it (%s)', async (language) => {
    setPlatform(platform); await open(language);
    await press(getExposed(view.container, question.title)); await act(async () => {});
    const input = field('replyFollowUp');
    await focusField(input);
    const block = lastRevealedBlock();
    const target = lastRevealTarget();
    expect(block.contains(input)).toBe(true);
    expect(block.contains(button('sendReply'))).toBe(true);
    limitLineBefore(block, input);
    await blurField(input);
    expect(keyboardReveal.release).toHaveBeenCalledExactlyOnceWith(target);
  });
});

// #11096: at the largest text on a short iPhone a near-limit question or reply
// and its counter leave Post or Send reply under the keyboard; the button then
// docks on the keyboard and the page's copy is hidden from screen readers.
describe.each<'ios' | 'android'>(['ios', 'android'])('phone Questions dock a covered button on the keyboard (%s)', platform => {
  it.each<'en' | 'es'>(['en', 'es'])('keeps Post at the keyboard after typing in the title in %s', async (language) => {
    setPlatform(platform); await open(language);
    const input = field('titleLabel');
    await focusField(input);
    await liftLeavesCovered();
    expect(keyboardActionDock(view.container)?.contains(button('post'))).toBe(true);
    await typeText(input, 'a');
    expect(document.activeElement).toBe(input);
    const post = button('post');
    expect(keyboardActionDock(view.container)?.contains(post)).toBe(true);
    expect(post.getAttribute('aria-disabled')).toBe('true');
    await blurField(input);
    expect(keyboardActionDock(view.container)).toBeNull();
  });

  it.each<'en' | 'es'>(['en', 'es'])('docks Post for the question and gives it back on blur (%s)', async (language) => {
    setPlatform(platform); await open(language);
    const input = field('bodyLabel');
    await focusField(input);
    expect(keyboardActionDock(view.container)).toBeNull();
    await liftLeavesCovered();
    const dock = keyboardActionDock(view.container)!;
    expect(getExposed(dock, qaText(language, 'post'))).toBeTruthy();
    // Only the docked Post is announced.
    expect(dock.contains(button('post'))).toBe(true);
    await blurField(input);
    expect(keyboardActionDock(view.container)).toBeNull();
    expect(view.container.contains(button('post'))).toBe(true);
  });

  it.each<'en' | 'es'>(['en', 'es'])('docks Send reply for a follow-up (%s)', async (language) => {
    setPlatform(platform); await open(language);
    await press(getExposed(view.container, question.title)); await act(async () => {});
    await focusField(field('replyFollowUp'));
    await liftLeavesCovered();
    expect(getExposed(keyboardActionDock(view.container)!, qaText(language, 'sendReply'))).toBeTruthy();
  });
});
