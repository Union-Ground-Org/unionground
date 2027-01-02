// @vitest-environment jsdom
// Ledger 1697: a question's own screen cut its title ("Who approv…") at the
// largest text size. The title is drawn by the real shared Heading here, so
// its line cap and word fit are the ones the phones run; the pushed screen's
// title row (the screen name) and the list rows are read beside it.
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../../testing/reactNativeStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';
import palette from '../../theme/palette.json';
import { syncResumeDraftContext } from '../../lib/resumeDraftHolder';
import { harnessApp } from '../../testing/retainedDraftHarness';
import { buildNativeQaActor } from '../../lib/mi1QaShared';
import { wordFitMultiplier } from '../../lib/wordFit';
import { PinnedHeaderNameContext } from '../../components/pinnedHeaderContext';

const TITLES = {
  en: 'Who approves overtime when the shift supervisor is out on leave and the posted schedule changes after the week starts?',
  es: '¿Quién aprueba las horas extra cuando la supervisora del turno está de licencia y el horario cambia después de empezar la semana?',
} as const;
const SCREEN_NAME = { en: 'Worker questions', es: 'Preguntas de trabajadores' } as const;
const port = vi.hoisted(() => (((globalThis as { __DEV__?: boolean }).__DEV__ = false), { fontScale: 1, layouts: new Map<string, (event: { nativeEvent: { layout: { width: number; height: number } } }) => void>() }));
let lang: 'en' | 'es' = 'en';
let title: string = TITLES.en;
const question = () => ({
  id: '11111111-1111-4111-8111-111111111111', organizationId: 'o', chapterId: 'c', title, body: 'A body',
  status: 'open', authoredByMe: false, createdAt: '2026-03-08T07:55:00Z', updatedAt: '2026-12-11T12:00:00Z', upvoteCount: 2, replyCount: 0,
  replies: [],
});
const client = { rpc: async (name: string) => ({ data: name === 'list_member_qa_officer_queue' ? { questions: [] }
  : name.startsWith('get_group') ? null : name.startsWith('get') ? question() : name.startsWith('list') ? [question()] : null, error: null }) };
const app = () => ({ ...harnessApp(), memberLanguage: lang });
const person = () => harnessApp().session?.user.id ?? '';
// The stand-in Text drops styles and line caps; this records them on a wrapper.
vi.mock('react-native', async () => {
  const rn = await import('../../testing/reactNativeStandIn');
  type Recorded = { numberOfLines?: number; allowFontScaling?: boolean; style?: unknown; onLayout?: unknown; children?: ReactNode };
  const Text = (props: Recorded & Parameters<typeof rn.Text>[0]) => {
    if (typeof props.onLayout === 'function' && typeof props.children === 'string') port.layouts.set(props.children, props.onLayout as never);
    return h('div', {
      'data-lines': props.numberOfLines,
      'data-scaling': props.allowFontScaling === false ? 'off' : 'on',
      'data-style': JSON.stringify(rn.StyleSheet.flatten(props.style) ?? {}),
    }, h(rn.Text, props));
  };
  return {
    ...rn, Text,
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    useWindowDimensions: () => ({ ...rn.Dimensions.get(), fontScale: port.fontScale }),
  };
});
vi.mock('expo-router', () => ({ useRouter: () => ({ canGoBack: () => true, back: vi.fn() }), useIsFocused: () => true, useNavigation: () => ({ setOptions: vi.fn() }) }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children?: ReactNode }) => h('div', null, children) }));
vi.mock('../../components/TopChrome', () => ({ FrostedCapsule: ({ children }: { children?: ReactNode }) => h('div', null, children), TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: ({ children }: { children?: ReactNode }) => h('div', null, children) }));
vi.mock('expo-router/build/react-navigation/core/NavigationContext', async () => ({ NavigationContext: (await import('react')).createContext(undefined) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// The shared stand-in for everything but Heading, which is the real one.
vi.mock('../../components/ui', async () => ({
  ...await import('../../testing/uiStandIn'),
  Heading: ((await vi.importActual('../../components/ui')) as { Heading: unknown }).Heading,
}));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => () => {} }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => app() }));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../../services/supabase', () => ({ getSupabaseClient: () => client, createCapturedSessionRpcClient: () => client,
  captureSessionWriter: () => ({ ...stubSessionWriter(() => client, person()), check: async () => 'current' }) }));
vi.mock('../ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => ({}) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => question().id }));
import { MemberQaScreen } from './MemberQaScreen';

let view: Rendered | null = null;
async function open(language: 'en' | 'es') {
  lang = language;
  syncResumeDraftContext(app());
  const actor = buildNativeQaActor({ userId: person(), organizationId: 'o', chapterId: 'c', mfaSatisfied: true,
    chapterRoles: [], roles: ['member'], selectedHat: 'member' });
  // The pushed screen's title row holds the screen name, as FeatureScreen sets it.
  view = await render(h(PinnedHeaderNameContext.Provider, { value: SCREEN_NAME[language] }, h(MemberQaScreen, { actor, live: true, language })));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
const headings = (text: string) => [...view!.container.querySelectorAll('[role="heading"]')].filter((node) => node.textContent === text);
const host = (node: Element | undefined) => {
  if (!node?.parentElement) throw new Error('the title is not drawn');
  return node.parentElement;
};
afterEach(async () => {
  await view?.unmount(); view = null; port.fontScale = 1; port.layouts.clear(); title = TITLES.en;
  syncResumeDraftContext({ ...app(), mode: 'signed-out', session: null });
});

describe.each(['ios', 'android'] as const)('the question screen title on %s (ledger 1697)', (platform) => {
  it.each(['en', 'es'] as const)('shows the whole title, in full words, at the default and the largest text size (%s)', async (language) => {
    for (const fontScale of [1, 3.1]) {
      port.fontScale = fontScale; title = TITLES[language];
      setPlatform(platform); await open(language);
      // The list row already wraps the whole title.
      const [listTitle] = headings(title);
      expect(listTitle).toBeDefined();
      expect(host(listTitle).getAttribute('data-lines')).toBeNull();
      await press(view!.container.querySelector('[role="button"][aria-label^="' + title.slice(0, 20) + '"]')!);
      // The question's own screen: one heading with every word, no line cap.
      const shown = headings(title);
      expect(shown).toHaveLength(1);
      expect(host(shown[0]).getAttribute('data-lines')).toBeNull();
      expect(getExposed(view!.container, title).getAttribute('role')).toBe('heading');
      // Text grows with the phone's size; at the largest size the shared word
      // fit holds it where its longest word still fits the line (never cut).
      const width = 342;
      await act(async () => { port.layouts.get(title)?.({ nativeEvent: { layout: { width, height: 400 } } }); });
      const laidOut = host(headings(title)[0]);
      const style = JSON.parse(laidOut.getAttribute('data-style')!) as { fontSize: number };
      const base = JSON.parse(host(listTitle).getAttribute('data-style')!) as { fontSize: number };
      const cap = wordFitMultiplier(title, style.fontSize, width, 'heading');
      if (laidOut.getAttribute('data-scaling') === 'on') {
        // The phone scales it freely: the longest word fits at this size.
        expect(cap === undefined || cap >= fontScale).toBe(true);
      } else {
        // Held at the size where the longest word just fits, still larger
        // than the default size of the list's own title.
        expect(fontScale).toBeGreaterThan(1);
        expect(cap).toBe(1);
        expect(style.fontSize).toBeGreaterThan(base.fontSize);
      }
      // The title row keeps the screen name; the scene heading of that name
      // is not drawn again (duplicate suppression unchanged).
      expect(headings(SCREEN_NAME[language])).toHaveLength(0);
      await view?.unmount(); view = null; port.layouts.clear();
    }
  });

  it('still leaves out a question titled with the screen name, which the title row shows', async () => {
    setPlatform(platform); title = SCREEN_NAME.en; await open('en');
    await press(view!.container.querySelector('[role="button"][aria-label^="Worker questions,"]')!);
    expect(view!.container.textContent).toContain('A body');
    expect(headings(SCREEN_NAME.en)).toHaveLength(0);
  });
});
