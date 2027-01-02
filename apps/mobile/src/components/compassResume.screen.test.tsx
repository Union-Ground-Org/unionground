import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h, useImperativeHandle, type ComponentProps, type ReactNode, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetPasswordSignIn, passwordSignIn } from '../testing/passwordSignIn';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { MEMBER_SUGGESTED_QUESTIONS_KEY } from '../lib/compassSuggestions';
import palette from '../theme/palette.json';
import { ReadingRegions } from '../lib/readingRegions';
import { dragPan, edgePan } from '../testing/panGestureStandIn';
import { forgetCompassVisits } from '../lib/compassVisit';

type FrameListener = (event: { endCoordinates: { screenY: number } }) => void;
const port = vi.hoisted(() => ({
  frames: new Set<FrameListener>(), lift: 0, duo: false,
  app: {} as Record<string, unknown>, history: vi.fn(), ask: vi.fn(), save: vi.fn(),
  configuration: vi.fn(), grounded: vi.fn(), scrollTo: vi.fn(), scrollToEnd: vi.fn(),
  push: vi.fn(), params: {} as Record<string, string>,
}));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  function ScrollView({ ref, ...props }: ComponentProps<typeof native.ScrollView> & { ref?: Ref<unknown> }) {
    useImperativeHandle(ref, () => ({ scrollTo: port.scrollTo, scrollToEnd: port.scrollToEnd }), []);
    return h(native.ScrollView, props);
  }
  function View(props: ComponentProps<typeof native.View>) {
    if (port.duo && props.onLayout) {
      const style: { marginBottom?: number } = native.StyleSheet.flatten(props.style);
      if (style.marginBottom !== undefined) port.lift = style.marginBottom;
    }
    return h(native.View, props);
  }
  return { ...native, ScrollView, View,
    useWindowDimensions: () => port.duo ? { width: 951, height: 669, fontScale: 1 } : native.useWindowDimensions(),
    LayoutAnimation: { ...native.LayoutAnimation, Types: { keyboard: 'keyboard' } },
    Keyboard: { ...native.Keyboard, addListener(name: string, listener: FrameListener) {
      if (name === 'keyboardWillChangeFrame') port.frames.add(listener);
      return { remove: () => port.frames.delete(listener) };
    } },
    Easing: { bezier: () => (part: number) => part } };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: port.duo ? 24 : 0, left: 0, right: port.duo ? 84 : 0 }) }));
vi.mock('react-native-gesture-handler', async () => await import('../testing/panGestureStandIn'));
vi.mock('expo-router', () => ({ useIsFocused: () => true, usePathname: () => '/messages', useRouter: () => ({ push: port.push }), useLocalSearchParams: () => port.params }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../services/livedIn', () => ({ loadMobileCompassHistory: port.history, saveMobileCompassExchange: port.save }));
vi.mock('../services/compassSuggestions', () => ({ loadCompassSwitchConfiguration: port.configuration, loadCompassGroundedQuestions: port.grounded, loadCompassMemberNudges: async () => [] }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user: { id: string } } | null) => stubSessionWriter(() => null, session?.user.id ?? 'signed-out'), COMPASS_QUESTION_WITHHELD_MESSAGE: 'Withheld', compassQuestionWithheldMessage: () => 'Withheld', compassErrorLabel: (text: string, label: (value: string) => string) => label(text), compassRateLimitMessage: () => 'Rate limited', isCompassPausedError: () => false, isCompassQuestionWithheldError: () => false, isCompassRateLimitError: () => false }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('./ui', async () => ({ ...await import('../testing/uiStandIn'), StateMessage: ({ title, body }: { title: string; body: string }) => h('section', null, title, body) }));
vi.mock('./PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h('div', null, children), usePinnedHeaderChrome: () => null }));
vi.mock('./TopChrome', () => ({ TopRamp: () => null }));

import { AskCompassButton } from './AskCompassButton';
import CompassScreen from '../../app/(tabs)/compass';
import { QuickActionsDrawer } from './QuickActionsDrawer';

const history = () => ({ threadID: 'thread-a', title: 'My rights', messages: [{ id: 'old-answer', role: 'assistant', body: 'Protected Guide history' }], threads: [{ id: 'thread-a', title: 'My rights', creationOrder: 0, messages: [{ id: 'old-answer', role: 'assistant', body: 'Protected Guide history' }] }] });
let screen: Rendered | null = null;
const field = () => screen!.container.querySelector<HTMLTextAreaElement>('textarea[placeholder="Ask the Guide"]')!;
const text = () => screen!.container.textContent ?? '';
beforeEach(() => {
  port.duo = false;
  port.history.mockReset().mockResolvedValue(history());
  port.save.mockReset().mockResolvedValue('thread-a');
  port.ask.mockReset();
  port.configuration.mockReset().mockResolvedValue(null);
  // #14106: a starter is offered only when Compass's retrieval grounds it.
  port.grounded.mockReset().mockImplementation(async (_session: unknown, list: readonly string[]) => new Set(list));
  port.scrollTo.mockClear();
  port.params = {};
  forgetCompassVisits();
  port.scrollToEnd.mockClear();
  port.app = { mode: 'authenticated', session: { user: { id: 'member-a' } }, dashboard: { member: { id: 'member-a', chapterID: 'chapter-a' } }, organizationID: 'org-a', authorizedRoles: [], chapterMemberships: [{ chapterID: 'chapter-a', selected: true }], askCompass: port.ask, locked: false, privacyCovered: false };
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

describe('Guide quick questions', () => {
  const title = 'Can my supervisor change my schedule without notice?';
  const starter = 'How do I contact my committee member?';
  const savedMessages = [
    { id: 'first-q', role: 'user', body: 'First question in this conversation' },
    { id: 'first-a', role: 'assistant', body: 'First answer' },
    { id: 'latest-q', role: 'user', body: 'Latest question' },
    { id: 'latest-a', role: 'assistant', body: 'Latest answer' },
  ];
  const savedHistory = {
    threadID: 'thread-a',
    title,
    messages: savedMessages,
    threads: [
      { id: 'thread-a', title, creationOrder: 1, messages: savedMessages },
      { id: 'thread-b', title, creationOrder: 0, messages: [{ id: 'different', role: 'assistant', body: 'Answer from the other saved conversation' }] },
    ],
  };

  async function openDrawer() {
    screen = await render(h(QuickActionsDrawer, null, h('p', null, 'Messages')));
    await act(async () => { dragPan(edgePan(), -200, -1000); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }

  it('keeps the Guide draft and Send above an unchanged keyboard as a Duo unfolds', async () => {
    setPlatform('ios');
    port.duo = true;
    const drawer = (folded: boolean) => h(ReadingRegions.Provider, { value: {
      width: 951, height: 669, occlusions: [], divisions: folded ? [{ x: 0, y: 320, width: 951, height: 19 }] : [],
    } }, h(QuickActionsDrawer, null, 'Messages'));
    screen = await render(drawer(true));
    await act(async () => { dragPan(edgePan(), -200, -1000); });
    const input = field();
    await type(input, 'My unsent question');
    await act(async () => { for (const listener of port.frames) listener({ endCoordinates: { screenY: 374 } }); });
    expect(port.lift).toBe(36);
    await screen.rerender(drawer(false));
    expect(669 - port.lift).toBeLessThan(374);
    expect(field()).toBe(input);
    expect(input.value).toBe('My unsent question');
    getExposed(screen.container, 'Send question');
    await screen.rerender(drawer(true));
    expect(port.lift).toBe(36);
  });

  it.each<'ios' | 'android'>(['ios', 'android'])('opens the drawer on the latest exchange without a scroll on %s', async (os) => {
    setPlatform(os);
    port.history.mockResolvedValue(savedHistory);
    await openDrawer();
    expect(port.scrollTo).not.toHaveBeenCalled();
    expect(port.scrollToEnd).not.toHaveBeenCalled();
    expect(text()).toContain('Latest question');
    expect(text()).toContain('Latest answer');
    expect(text()).not.toContain('First answer');
    expect(text()).not.toContain(title);
    getExposed(screen!.container, 'New conversation');
    await type(field(), 'Quick follow-up');
    port.ask.mockResolvedValueOnce({ answer: 'Quick answer', sources: [] });
    await press(getExposed(screen!.container, 'Send question'));
    expect(text()).toContain('Quick answer');
    expect(port.ask).toHaveBeenCalledWith('Quick follow-up', savedMessages, expect.anything(), 'messages');
  });

  describe.each<'ios' | 'android'>(['ios', 'android'])('1A on %s', os => {
    it.each(['en', 'es'])('keeps the drawer clean, opens supported questions from Rights, and returns to chat (%s)', async language => {
      setPlatform(os);
      port.push.mockClear();
      port.app = { ...port.app, memberLanguage: language };
      const sources = [
        { id: 'one', kind: 'other', title: 'Note', ref: 'A', destination: null },
        { id: 'kb:two', kind: 'article', title: 'Article', ref: 'B', destination: '/feature/rights?source=kb%3Atwo' },
      ];
      const answer = { ...history(), messages: [{ id: 'a', role: 'assistant', body: 'Approved answer', sources }] };
      port.history.mockResolvedValue(answer);
      await openDrawer();
      expect(text()).toContain('Note');
      expect(exposedNames(screen!.container)).not.toContain('Note, A');
      expect(port.configuration).not.toHaveBeenCalled();
      await press(getExposed(screen!.container, 'Article, B'));
      expect(port.push).toHaveBeenCalledWith(sources[1]!.destination);
      await screen!.unmount();
      screen = await render(h(AskCompassButton));
      await press(getExposed(screen.container, language === 'es' ? 'Preguntar a la Guía' : 'Ask the Guide'));
      expect(port.push).toHaveBeenLastCalledWith('/compass');
      await screen.unmount();
      port.history.mockResolvedValue({ threadID: null, title: null, messages: [], threads: [] });
      const supported = language === 'es' ? '¿Qué debo hacer si recibo un aviso disciplinario?' : 'What should I do if I get a disciplinary notice?';
      port.configuration.mockResolvedValue({ switches: { [MEMBER_SUGGESTED_QUESTIONS_KEY]: [supported, 'Unsupported'] } });
      port.grounded.mockResolvedValueOnce(new Set([supported])).mockResolvedValue(new Set());
      screen = await render(h(CompassScreen));
      expect(text()).not.toContain('Unsupported');
      await press(getExposed(screen.container, supported));
      expect(screen.container.querySelector('textarea')?.value).toBe(supported);
      expect(port.ask).not.toHaveBeenCalled();
      port.app = { ...port.app, chosenStaffRole: 'steward' };
      await screen.rerender(h(CompassScreen));
      expect(exposedNames(screen.container)).not.toContain(language === 'es' ? 'Preguntas sugeridas' : 'Suggested questions');
      expect(screen.container.querySelector('textarea')?.value).toBe(supported);
      expect(port.grounded).toHaveBeenCalledTimes(2);
      await screen.unmount();
      port.history.mockResolvedValue(answer);
      await openDrawer();
      expect(text()).toContain('Approved answer');
      expect(text()).not.toContain(supported);
      expect(port.grounded).toHaveBeenCalledTimes(2);
    });
  });

  // UX-UNIONGROUND-PHONE-COMPASS-HARD-TO-FIND-AND-OPEN-20261224.
  describe('the quick panel is easy to find and open', () => {
    it('shows earlier questions on request and opens one whole', async () => {
      port.history.mockResolvedValue(savedHistory);
      await openDrawer();
      expect(exposedNames(screen!.container)).not.toContain(title);
      await press(getExposed(screen!.container, 'Earlier questions'));
      await press(getExposed(screen!.container, title));
      expect(text()).toContain('Answer from the other saved conversation');
      expect(exposedNames(screen!.container)).toContain('Earlier questions');
      port.ask.mockResolvedValueOnce({ answer: 'Next answer', sources: [] });
      await type(field(), 'Next question');
      await press(getExposed(screen!.container, 'Send question'));
      expect(port.save).toHaveBeenCalledWith(expect.anything(), 'thread-b', 'Next question', 'Next answer', []);
    });

    it('offers no earlier questions when there are none', async () => {
      port.history.mockResolvedValue({ threadID: null, title: null, messages: [], threads: [] });
      await openDrawer();
      expect(exposedNames(screen!.container)).not.toContain('Earlier questions');
      getExposed(screen!.container, 'Open full Guide');
    });

    it('opens full Guide on the same conversation, with the words already typed', async () => {
      port.history.mockResolvedValue(savedHistory);
      await openDrawer();
      await type(field(), 'Half a question');
      port.push.mockClear();
      await press(getExposed(screen!.container, 'Open full Guide'));
      expect(port.push).toHaveBeenCalledWith({ pathname: '/compass', params: { from: 'messages', thread: 'thread-a' } });
      await screen!.unmount();
      port.history.mockResolvedValue({ ...savedHistory, threadID: 'thread-b', messages: savedHistory.threads[1]!.messages });
      port.params = { from: 'messages', thread: 'thread-a' };
      screen = await render(h(CompassScreen));
      expect(text()).toContain('First question in this conversation');
      expect(field().value).toBe('Half a question');
    });

    it('starts full Guide empty after New, and saves the question to a conversation of its own', async () => {
      port.history.mockResolvedValue(savedHistory);
      await openDrawer();
      await press(getExposed(screen!.container, 'New conversation'));
      await type(field(), 'A separate question');
      await press(getExposed(screen!.container, 'Open full Guide'));
      expect(port.push).toHaveBeenLastCalledWith({ pathname: '/compass', params: { from: 'messages', thread: 'new' } });
      await screen!.unmount();
      port.params = { from: 'messages', thread: 'new' };
      screen = await render(h(CompassScreen));
      expect(text()).not.toContain('Latest answer');
      expect(field().value).toBe('A separate question');
      port.ask.mockResolvedValueOnce({ answer: 'Separate answer', sources: [] });
      await press(getExposed(screen.container, 'Send question'));
      expect(port.ask).toHaveBeenLastCalledWith('A separate question', [], expect.anything(), 'messages');
      expect(port.save).toHaveBeenLastCalledWith(expect.anything(), null, 'A separate question', 'Separate answer', []);
    });

    // #16239: leaving the app and coming back reads history again.
    it.each([
      ['a new conversation', 'new', null],
      ['an older conversation', 'thread-b', 'thread-b'],
    ])('stays in %s when the person returns to the app', async (_name, thread, savedTo) => {
      port.history.mockResolvedValue(savedHistory);
      port.params = { from: 'messages', thread };
      screen = await render(h(CompassScreen));
      const actor = port.app;
      port.app = { ...actor, mode: 'booting' };
      await screen.rerender(h(CompassScreen));
      port.app = actor;
      await screen.rerender(h(CompassScreen));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(port.history).toHaveBeenCalledTimes(2);
      expect(text()).not.toContain('Latest answer');
      port.ask.mockResolvedValueOnce({ answer: 'Kept apart', sources: [] });
      await type(field(), 'A question here');
      await press(getExposed(screen.container, 'Send question'));
      expect(port.save).toHaveBeenLastCalledWith(expect.anything(), savedTo, 'A question here', 'Kept apart', []);
    });

    it.each([
      ['en', 'You’re on Messages. Do you have a question about it?'],
      ['es', 'Estás en Mensajes. ¿Tienes alguna pregunta sobre esto?'],
    ])('names the page it was opened from and sends nothing by itself (%s)', async (language, line) => {
      port.app = { ...port.app, memberLanguage: language };
      port.history.mockResolvedValue({ threadID: null, title: null, messages: [], threads: [] });
      await openDrawer();
      expect(text()).toContain(line);
      const offered = exposedNames(screen!.container).includes('How do I message an officer?');
      // The server takes how-to questions in English only (record #16137).
      expect(offered).toBe(language === 'en');
      if (offered) {
        await press(getExposed(screen!.container, 'How do I message an officer?'));
        expect(field().value).toBe('How do I message an officer?');
      }
      expect(port.ask).not.toHaveBeenCalled();
    });

    it('answers "take me to my forms" with a button to the page, and sends nothing', async () => {
      port.history.mockResolvedValue({ threadID: null, title: null, messages: [], threads: [] });
      await openDrawer();
      await type(field(), 'Take me to my forms');
      await press(getExposed(screen!.container, 'Send question'));
      expect(port.ask).not.toHaveBeenCalled();
      expect(port.push).not.toHaveBeenCalledWith('/feature/forms');
      await press(getExposed(screen!.container, 'Open Forms'));
      expect(port.push).toHaveBeenLastCalledWith('/feature/forms');
    });

    it('keeps the button with its words when the conversation goes on', async () => {
      port.app = { ...port.app, liveSampleBackend: true, sampleHat: 'member' };
      port.history.mockResolvedValue({ threadID: null, title: null, messages: [], threads: [] });
      port.ask.mockResolvedValueOnce({ answer: 'Visit answer', sources: [] });
      await openDrawer();
      for (const words of ['Take me to my forms', 'What are my rights?']) {
        await type(field(), words);
        await press(getExposed(screen!.container, 'Send question'));
      }
      await press(getExposed(screen!.container, 'Open full Guide'));
      const { params } = port.push.mock.lastCall![0] as { params: Record<string, string> };
      await screen!.unmount();
      port.params = params;
      screen = await render(h(CompassScreen));
      expect(text()).toContain('Here is the page.');
      getExposed(screen.container, 'Open Forms');
    });

    it('goes on in the conversation it began when a session check mounts the page again', async () => {
      port.history.mockResolvedValueOnce(savedHistory);
      port.params = { from: 'messages', thread: 'new' };
      screen = await render(h(CompassScreen));
      port.ask.mockResolvedValue({ answer: 'First of its own', sources: [] });
      port.save.mockResolvedValue('thread-c');
      await type(field(), 'Begun here');
      await press(getExposed(screen.container, 'Send question'));
      await screen.unmount();
      port.history.mockResolvedValue({ ...savedHistory, threads: [...savedHistory.threads, { id: 'thread-c', title: 'Begun here', creationOrder: 2, messages: [{ id: 'c1', role: 'user', body: 'Begun here' }] }] });
      screen = await render(h(CompassScreen));
      await type(field(), 'And then?');
      await press(getExposed(screen.container, 'Send question'));
      expect(port.save).toHaveBeenLastCalledWith(expect.anything(), 'thread-c', 'And then?', 'First of its own', []);
    });

    it('stays in the conversation chosen on the page when a session check mounts it again', async () => {
      port.history.mockResolvedValue(savedHistory);
      port.params = { from: 'messages', thread: 'thread-a' };
      screen = await render(h(CompassScreen));
      await press(getExposed(screen.container, 'New conversation'));
      await screen.unmount();
      screen = await render(h(CompassScreen));
      expect(text()).not.toContain('First question in this conversation');
      port.ask.mockResolvedValue({ answer: 'Its own answer', sources: [] });
      await type(field(), 'A separate question');
      await press(getExposed(screen.container, 'Send question'));
      expect(port.save).toHaveBeenLastCalledWith(expect.anything(), null, 'A separate question', 'Its own answer', []);
      // Opened again from the quick panel, it starts where the panel was.
      await screen.unmount();
      port.params = { from: 'messages' };
      await openDrawer();
      await press(getExposed(screen!.container, 'Open full Guide'));
      await screen!.unmount();
      port.params = { from: 'messages', thread: 'thread-a' };
      screen = await render(h(CompassScreen));
      expect(text()).toContain('First question in this conversation');
    });

    it('answers "Where are my forms?" and offers the page beside the answer', async () => {
      port.history.mockResolvedValue({ threadID: null, title: null, messages: [], threads: [] });
      port.ask.mockResolvedValueOnce({ answer: 'Your forms are in Forms.', sources: [] });
      await openDrawer();
      await type(field(), 'Where are my forms?');
      await press(getExposed(screen!.container, 'Send question'));
      expect(text()).toContain('Your forms are in Forms.');
      getExposed(screen!.container, 'Open Forms');
      await press(getExposed(screen!.container, 'New conversation'));
      expect(exposedNames(screen!.container)).not.toContain('Open Forms');
    });

    it('keeps what a demo visitor asked for this visit, in the panel and on the full page', async () => {
      port.app = { ...port.app, liveSampleBackend: true, sampleHat: 'member' };
      port.history.mockResolvedValue(savedHistory);
      port.ask.mockResolvedValueOnce({ answer: 'Visit answer', sources: [] });
      await openDrawer();
      await type(field(), 'A question on this visit');
      await press(getExposed(screen!.container, 'Send question'));
      expect(port.save).not.toHaveBeenCalled();
      await screen!.unmount();
      await openDrawer();
      expect(text()).toContain('Visit answer');
      await press(getExposed(screen!.container, 'Earlier questions'));
      getExposed(screen!.container, title);
      await screen!.unmount();
      port.app = { ...port.app, mode: 'signedOut', session: null };
      screen = await render(h(QuickActionsDrawer, null, 'Sign in'));
      await screen.unmount();
      port.app = { ...port.app, mode: 'authenticated', session: { user: { id: 'member-a' } } };
      await openDrawer();
      expect(text()).not.toContain('Visit answer');
    });

    it('keeps an offered page for the demo visit too, on the full page and in the panel', async () => {
      port.app = { ...port.app, liveSampleBackend: true, sampleHat: 'member' };
      port.history.mockResolvedValue(savedHistory);
      await openDrawer();
      await press(getExposed(screen!.container, 'New conversation'));
      await type(field(), 'Take me to my forms');
      await press(getExposed(screen!.container, 'Send question'));
      expect(port.ask).not.toHaveBeenCalled();
      await press(getExposed(screen!.container, 'Open full Guide'));
      const { params } = port.push.mock.lastCall![0] as { params: Record<string, string> };
      await screen!.unmount();
      port.params = params;
      screen = await render(h(CompassScreen));
      expect(text()).toContain('Take me to my forms');
      expect(text()).toContain('Here is the page.');
      await screen.unmount();
      port.params = { from: 'messages' };
      await openDrawer();
      expect(text()).toContain('Take me to my forms');
      expect(port.save).not.toHaveBeenCalled();
    });
  });

  it('starts a separate conversation from the drawer without sending old context', async () => {
    port.history.mockResolvedValue(savedHistory);
    await openDrawer();
    await press(getExposed(screen!.container, 'New conversation'));
    expect(text()).not.toContain('Latest answer');
    expect(exposedNames(screen!.container)).not.toContain('New conversation');

    port.ask.mockResolvedValueOnce({ answer: 'Separate answer', sources: [] });
    port.save.mockResolvedValueOnce('thread-c');
    await type(field(), 'A different question');
    await press(getExposed(screen!.container, 'Send question'));
    expect(port.ask).toHaveBeenCalledWith('A different question', [], expect.anything(), 'messages');
    expect(port.save).toHaveBeenCalledWith(expect.objectContaining({ userId: 'member-a' }), null, 'A different question', 'Separate answer', []);
    expect(text()).toContain('Separate answer');
  });

  it('keeps every newest saved message visible when separate exchanges have the same timestamp', async () => {
    const persistedAt = '2026-11-02T16:00:00.123456Z';
    port.history.mockResolvedValue({
      ...savedHistory,
      messages: [
        { id: 'earlier', role: 'assistant', body: 'Already covered', persistedAt: '2026-11-02T16:00:00.123455Z' },
        { id: 'q1', role: 'user', body: 'First tied question', persistedAt },
        { id: 'q2', role: 'user', body: 'Second tied question', persistedAt },
        { id: 'a1', role: 'assistant', body: 'First tied answer', persistedAt },
        { id: 'a2', role: 'assistant', body: 'Second tied answer', persistedAt },
      ],
    });
    await openDrawer();
    expect(text()).toContain('First tied question');
    expect(text()).toContain('Second tied question');
    expect(text()).toContain('First tied answer');
    expect(text()).toContain('Second tied answer');
    expect(text()).not.toContain('Already covered');
    expect(port.scrollTo).not.toHaveBeenCalled();
    expect(port.scrollToEnd).not.toHaveBeenCalled();
  });

  it('keeps the empty drawer free of suggestions and leaves the composer ready', async () => {
    port.history.mockResolvedValue({ threadID: null, title: null, messages: [], threads: [] });
    await openDrawer();
    expect(text()).toContain('What can I help you find?');
    expect(field()).not.toBeNull();
    expect(text()).not.toContain(starter);
    expect(port.configuration).not.toHaveBeenCalled();
  });

  it('keeps same-title history selectable and unique starters editable on the full screen', async () => {
    port.history.mockResolvedValue(savedHistory);
    port.configuration.mockResolvedValue({ switches: { [MEMBER_SUGGESTED_QUESTIONS_KEY]: [starter, '  how do I contact my committee member? '] } });
    screen = await render(h(CompassScreen));
    expect(text()).toContain('First answer');
    await press(getExposed(screen!.container, title));
    expect(text()).toContain('Answer from the other saved conversation');
    await press(getExposed(screen!.container, 'New conversation'));
    expect(exposedNames(screen!.container).filter((name) => name.toLowerCase() === starter.toLowerCase())).toEqual([starter]);
    await press(getExposed(screen!.container, starter));
    expect(field().value).toBe(starter);
    expect(port.ask).not.toHaveBeenCalled();
  });

  it('keeps creation numbers stable after conversations move in the full screen', async () => {
    port.history.mockResolvedValue(savedHistory);
    screen = await render(h(CompassScreen));
    await press(getExposed(screen!.container, title));
    port.save.mockResolvedValueOnce('thread-b');
    port.ask.mockResolvedValueOnce({ answer: 'Reply on the oldest thread', sources: [] });
    await type(field(), 'Reply on the oldest thread');
    await press(getExposed(screen!.container, 'Send question'));
    const labels = () => exposedNames(screen!.container).filter((name) => name.startsWith(title));
    expect(labels()).toEqual([title, title + ' (2)']);

    await press(getExposed(screen!.container, 'New conversation'));
    port.save.mockResolvedValueOnce('thread-c');
    port.ask.mockResolvedValueOnce({ answer: 'Reply on the third thread', sources: [] });
    await type(field(), title);
    await press(getExposed(screen!.container, 'Send question'));
    expect(labels()).toEqual([title + ' (3)', title, title + ' (2)']);
    await press(getExposed(screen!.container, title + ' (2)'));
    expect(text()).toContain('Latest answer');
  });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('Guide foreground checks on %s', (os) => {
  beforeEach(() => { setPlatform(os); });
  describe.each<'route' | 'drawer'>(['route', 'drawer'])('%s', (surface) => {
    const tree = () => surface === 'route' ? h(CompassScreen) : h(QuickActionsDrawer, null, h('p', null, 'Messages'));
    async function open() {
      screen = await render(tree());
      if (surface === 'drawer') await act(async () => { dragPan(edgePan(), -200, -1000); });
      expect(field()).not.toBeNull();
      expect(text()).toContain('Protected Guide history');
    }
    it.each<'draft' | 'answer'>(['draft', 'answer'])('R9256E retires the old %s on confirmed organization-only membership during a staff outage', async (phase) => {
      port.app = { ...port.app, organizationID: null, staffScopeAvailable: false, dashboard: { member: { id: 'member-a', chapterID: null } }, confirmedMembershipScope: [{ chapterID: null, organizationID: 'org-a' }] };
      await open();
      await type(field(), 'Original organization question');
      let finish!: (value: { answer: string; sources: [] }) => void;
      if (phase === 'answer') {
        port.ask.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
        await press(getExposed(screen!.container, 'Send question'));
      }
      port.app = { ...port.app, confirmedMembershipScope: [{ chapterID: null, organizationID: 'org-b' }] };
      await screen!.rerender(tree());
      if (phase === 'answer') await act(async () => { finish({ answer: 'Old organization answer', sources: [] }); });
      expect(field()?.value ?? '').toBe('');
      expect(text()).not.toContain('Original organization question');
      expect(text()).not.toContain('Old organization answer');
      expect(port.save).not.toHaveBeenCalled();
    });
    async function boot() {
      const actor = port.app;
      if (surface === 'drawer') {
        // Background privacy cover arrives before the foreground booting
        // transition. It must disarm/conceal without losing the draft owner.
        port.app = { ...actor, privacyCovered: true };
        await screen!.rerender(tree());
        expect(() => getExposed(screen!.container, 'Send question')).toThrow();
        expect(() => getExposed(screen!.container, 'Close Guide')).toThrow();
      }
      port.app = { ...actor, mode: 'booting', dashboard: null, organizationID: null, chapterMemberships: [], authorizedRoles: [], privacyCovered: true };
      await screen!.rerender(tree());
      expect(field()).toBeNull();
      expect(text()).not.toContain('Protected Guide history');
      return actor;
    }
    it('keeps the exact unfinished question, hidden until fresh history access succeeds', async () => {
      await open();
      await type(field(), 'Unfinished Guide question');
      const actor = await boot();
      let allow!: (value: ReturnType<typeof history>) => void;
      port.history.mockImplementationOnce(() => new Promise((resolve) => { allow = resolve; }));
      port.app = actor;
      await screen!.rerender(tree());
      expect(field()).toBeNull();
      expect(text()).not.toContain('Protected Guide history');
      await act(async () => { allow(history()); });
      expect(field().value).toBe('Unfinished Guide question');
      expect(port.ask).not.toHaveBeenCalled();
      expect(port.save).not.toHaveBeenCalled();
    });

    it('keeps a pending answer owned through resume and saves it once', async () => {
      await open();
      let finish!: (value: { answer: string; sources: [] }) => void;
      port.ask.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      await type(field(), 'Question in flight');
      await press(getExposed(screen!.container, 'Send question'));
      port.app = await boot();
      await screen!.rerender(tree());
      expect(getExposed(screen!.container, 'Send question').getAttribute('aria-disabled')).toBe('true');
      expect(text()).toContain('Question in flight');
      await act(async () => { finish({ answer: 'Fresh answer', sources: [] }); });
      expect(text()).toContain('Fresh answer');
      expect(port.ask).toHaveBeenCalledTimes(1);
      expect(port.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ userId: 'member-a' }), 'thread-a', 'Question in flight', 'Fresh answer', []);
    });

    it('keeps an answer that finishes during booting hidden until the fresh history read succeeds', async () => {
      await open();
      let finish!: (value: { answer: string; sources: [] }) => void;
      let saved!: () => void;
      port.save.mockImplementationOnce(() => new Promise<string>((resolve) => { saved = () => resolve('thread-a'); }));
      port.ask.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      await type(field(), 'Answer while away');
      await press(getExposed(screen!.container, 'Send question'));
      const actor = await boot();
      await act(async () => { finish({ answer: 'Finished under the cover', sources: [] }); });
      expect(text()).not.toContain('Finished under the cover');
      expect(port.save).not.toHaveBeenCalled();
      let allow!: (value: ReturnType<typeof history>) => void;
      port.history.mockImplementationOnce(() => new Promise((resolve) => { allow = resolve; }));
      port.app = actor;
      await screen!.rerender(tree());
      expect(text()).not.toContain('Finished under the cover');
      await act(async () => { allow(history()); });
      await act(async () => { saved(); });
      expect(text()).toContain('Finished under the cover');
      expect(port.save).toHaveBeenCalledTimes(1);
    });

    it('never saves a returned answer while the organization is being checked or after it changes', async () => {
      await open();
      let finish!: (value: { answer: string; sources: [] }) => void;
      port.ask.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      await type(field(), 'Question for the original organization');
      await press(getExposed(screen!.container, 'Send question'));
      const actor = await boot();
      await act(async () => { finish({ answer: 'Original organization answer', sources: [] }); });
      expect(port.save).not.toHaveBeenCalled();
      port.history.mockResolvedValue({ threadID: null, title: null, messages: [], threads: [] });
      port.app = { ...actor, organizationID: 'org-b' };
      await screen!.rerender(tree());
      expect(field().value).toBe('');
      expect(text()).not.toContain('Original organization answer');
      expect(port.save).not.toHaveBeenCalled();
    });

    it('keeps an unsaved answer and its explicit save decision across resume', async () => {
      await open();
      port.ask.mockResolvedValue({ answer: 'Answer needing a save', sources: [] });
      port.save.mockRejectedValueOnce(new Error('offline'));
      await type(field(), 'Keep my answer');
      await press(getExposed(screen!.container, 'Send question'));
      getExposed(screen!.container, 'Try saving again');
      port.app = await boot();
      await screen!.rerender(tree());
      expect(text()).toContain('Answer needing a save');
      expect(port.save).toHaveBeenCalledTimes(1);
      await press(getExposed(screen!.container, 'Try saving again'));
      expect(port.save).toHaveBeenCalledTimes(2);
      expect(text()).not.toContain('Discard unsaved answer');
    });

    it('retires a removed Guide conversation and its pending answer on the fresh read', async () => {
      await open();
      let finish!: (value: { answer: string; sources: [] }) => void;
      port.ask.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      await type(field(), 'Question in removed history');
      await press(getExposed(screen!.container, 'Send question'));
      const actor = await boot();
      port.history.mockResolvedValue({ threadID: null, title: null, messages: [], threads: [] });
      port.app = actor;
      await screen!.rerender(tree());
      await act(async () => { finish({ answer: 'Retired answer', sources: [] }); });
      expect(text()).not.toContain('Protected Guide history');
      expect(text()).not.toContain('Question in removed history');
      expect(text()).not.toContain('Retired answer');
      expect(field().value).toBe('');
      expect(port.save).not.toHaveBeenCalled();
    });

    it.each(['answer', 'save'])('retires a refused Guide owner before access is restored (pending %s)', async (pending) => {
      await open();
      let finish!: () => void;
      if (pending === 'answer') port.ask.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ answer: 'Retired answer', sources: [] }); }));
      else {
        port.ask.mockResolvedValue({ answer: 'Retired answer', sources: [] });
        port.save.mockImplementationOnce(() => new Promise<string>((resolve) => { finish = () => resolve('thread-a'); }));
      }
      await type(field(), 'Retired question');
      await press(getExposed(screen!.container, 'Send question'));
      const actor = await boot();
      port.history.mockRejectedValueOnce({ code: '42501' });
      port.app = actor;
      await screen!.rerender(tree());
      expect(field()).toBeNull();
      port.history.mockResolvedValue(history());
      await press(getExposed(screen!.container, 'Try again'));
      await type(field(), 'New question after access returns');
      await act(async () => { finish(); });
      expect(field().value).toBe('New question after access returns');
      expect(text()).not.toContain('Retired question');
      expect(text()).not.toContain('Retired answer');
      expect(port.save).toHaveBeenCalledTimes(pending === 'answer' ? 0 : 1);
    });

    it('does not save a first account answer after sign-out and another account signs in', async () => {
      await open();
      let finish!: (value: { answer: string; sources: [] }) => void;
      port.ask.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      await type(field(), 'First account question');
      await press(getExposed(screen!.container, 'Send question'));
      port.app = { ...port.app, mode: 'signedOut', session: null, dashboard: null };
      await screen!.rerender(tree());
      port.app = { ...port.app, mode: 'authenticated', session: { user: { id: 'member-b' } }, dashboard: { member: { chapterID: 'chapter-a' } } };
      await screen!.rerender(tree());
      if (surface === 'drawer') await act(async () => { dragPan(edgePan(), -200, -1000); });
      await type(field(), 'Second account question');
      await act(async () => { finish({ answer: 'First account answer', sources: [] }); });
      expect(field().value).toBe('Second account question');
      expect(text()).not.toContain('First account question');
      expect(text()).not.toContain('First account answer');
      expect(port.save).not.toHaveBeenCalled();
    });

    it.each<'role changed' | 'campaign changed' | 'organization changed' | 'access refused'>(['role changed', 'campaign changed', 'organization changed', 'access refused'])('does not show held Guide content when %s', async (change) => {
      await open();
      await type(field(), 'Do not carry this question');
      const actor = await boot();
      if (change === 'access refused') port.history.mockRejectedValue(new Error('permission denied'));
      port.app = { ...actor,
        ...(change === 'role changed' ? { authorizedRoles: ['steward'] } : {}),
        ...(change === 'campaign changed' ? { dashboard: { member: { chapterID: 'chapter-b' } }, chapterMemberships: [{ chapterID: 'chapter-b', selected: true }] } : {}),
        ...(change === 'organization changed' ? { organizationID: 'org-b' } : {}),
      };
      await screen!.rerender(tree());
      expect(field()?.value ?? '').toBe('');
      expect(text()).not.toContain('Do not carry this question');
      if (change === 'access refused') expect(text()).not.toContain('Protected Guide history');
      expect(port.ask).not.toHaveBeenCalled();
    });
  });
});

// #14107: full Compass opened from Know your rights offers only
// the supported questions that fit it; opened from Home (a known screen with no
// subject) it offers none; only /compass with no screen named keeps the
// member's list. The drawer still offers none.
describe.each<'ios' | 'android'>(['ios', 'android'])('2A on %s', (os) => {
  const lists: Record<'en' | 'es', { fits: readonly string[]; other: readonly string[] }> = {
    en: { fits: ['What are my Weingarten rights during a disciplinary meeting?', 'What should I do if I get a disciplinary notice?'], other: ["How's org health trending?", 'How do I find my committee member?'] },
    es: { fits: ['¿Cuáles son mis derechos Weingarten en una reunión disciplinaria?', '¿Qué debo hacer si recibo un aviso disciplinario?'], other: ['¿Cómo evoluciona la salud de la organización?', '¿Cómo encuentro a mi miembro del comité?'] },
  };
  it.each<'en' | 'es'>(['en', 'es'])('offers only rights questions from Organizing rights, none from Home, and the full list with no screen named (%s)', async (language) => {
    setPlatform(os);
    port.app = { ...port.app, memberLanguage: language };
    port.history.mockResolvedValue({ threadID: null, title: null, messages: [], threads: [] });
    const { fits, other } = lists[language];
    port.configuration.mockResolvedValue({ switches: { [MEMBER_SUGGESTED_QUESTIONS_KEY]: [...fits, ...other] } });
    screen = await render(h(AskCompassButton, { origin: 'rights' }));
    await press(getExposed(screen.container, language === 'es' ? 'Preguntar a la Guía' : 'Ask the Guide'));
    expect(port.push).toHaveBeenLastCalledWith({ pathname: '/compass', params: { from: 'rights' } });
    await screen.unmount();
    port.params = { from: 'rights' };
    screen = await render(h(CompassScreen));
    const names = () => exposedNames(screen!.container);
    for (const question of fits) expect(names()).toContain(question);
    for (const question of other) expect(text()).not.toContain(question);
    // Compass from Home names Home, which no question fits.
    port.params = { from: 'home' };
    await screen.rerender(h(CompassScreen));
    expect(names()).not.toContain(language === 'es' ? 'Preguntas sugeridas' : 'Suggested questions');
    for (const question of [...fits, ...other]) expect(text()).not.toContain(question);
    // /compass with no screen named (a shortcut or the route itself): the whole grounded list.
    port.params = {};
    await screen.rerender(h(CompassScreen));
    for (const question of [...fits, ...other]) expect(names()).toContain(question);
    port.params = { from: 'rights' };
    await screen.rerender(h(CompassScreen));
    for (const question of other) expect(text()).not.toContain(question);
    port.params = { from: 'events' };
    await screen.rerender(h(CompassScreen));
    expect(names()).not.toContain(language === 'es' ? 'Preguntas sugeridas' : 'Suggested questions');
    for (const question of [...fits, ...other]) expect(text()).not.toContain(question);
    expect(port.ask).not.toHaveBeenCalled();
  });
});

// #15526: a PIN session is asked for the password; the page is drawn again.
describe('a question typed for Guide, through the password sign-in', () => {
  afterEach(forgetPasswordSignIn);
  it('is back unasked, once', async () => {
    screen = await render(h(CompassScreen));
    await type(field(), 'How long do I have to file?');
    await passwordSignIn(() => screen!.unmount());
    screen = await render(h(CompassScreen));
    expect(field().value).toBe('How long do I have to file?');
    expect(port.ask).not.toHaveBeenCalled();
    await screen.unmount();
    screen = await render(h(CompassScreen));
    expect(field().value).toBe('');
  });
});
