// @vitest-environment jsdom
// BUG-UNIONGROUND-COMPASS-DEFAULT-SUGGESTIONS-REFUSED-20261211 (#14106), phone
// half: the full Compass screen offered its starters to a signed-in member and
// then answered "I don't have a verified source". It now offers only the ones a
// published, verified article can ground, nothing while that is unknown, and
// nothing after a failed read or a switch to an organization without them.
import { act, createElement as h, type ReactNode } from 'react';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compassAssistantCatalogue } from '../../../../src/lib/i18n/compassAssistant.js';
import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { DEFAULT_MEMBER_SUGGESTED_QUESTIONS, MEMBER_SUGGESTED_QUESTIONS_KEY } from '../lib/compassSuggestions';
import { memberNudgesFrom } from '../lib/compassNudges';
import palette from '../theme/palette.json';

const port = vi.hoisted(() => ({ app: {} as Record<string, unknown>, history: vi.fn(), ask: vi.fn(), save: vi.fn(), configuration: vi.fn(), grounded: vi.fn(), nudges: vi.fn() }));
vi.mock('react-native', async () => ({ ...await import('../testing/reactNativeStandIn'), Easing: { bezier: () => undefined } }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../services/livedIn', () => ({ loadMobileCompassHistory: port.history, saveMobileCompassExchange: port.save }));
vi.mock('../services/compassSuggestions', () => ({ loadCompassSwitchConfiguration: port.configuration, loadCompassGroundedQuestions: port.grounded, loadCompassMemberNudges: port.nudges }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user: { id: string } } | null) => stubSessionWriter(() => null, session?.user.id ?? 'signed-out'), COMPASS_QUESTION_WITHHELD_MESSAGE: 'Withheld', compassQuestionWithheldMessage: () => 'Withheld', compassErrorLabel: (text: string, label: (value: string) => string) => label(text), compassRateLimitMessage: () => 'Rate limited', isCompassPausedError: () => false, isCompassQuestionWithheldError: () => false, isCompassRateLimitError: () => false }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('./PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h('div', null, children), usePinnedHeaderChrome: () => null }));
vi.mock('./TopChrome', () => ({ TopRamp: () => null }));

import { CompassPanel } from './CompassPanel';

const overtime = 'What can we ask for in a first contract?';
const spanishOvertime = '¿Qué podemos pedir en un primer contrato?';
const weingarten = 'Can I talk with coworkers about organizing on my break?';
const spanishMeeting = '¿Cuáles son mis derechos de organización si me llaman a una reunión con un gerente?';
// What Compass's own retrieval grounds, as loadCompassGroundedQuestions reports it.
const grounds = (...kept: string[]) => async (_session: unknown, list: readonly string[]) => new Set(list.filter((question) => kept.includes(question)));
let view: Rendered | null = null;
const text = () => view!.container.textContent ?? '';
const offered = () => [...DEFAULT_MEMBER_SUGGESTED_QUESTIONS, spanishOvertime, spanishMeeting].filter((question) => text().includes(question));
async function settle() {
  for (let turn = 0; turn < 4; turn += 1) await act(async () => { await Promise.resolve(); });
}

function signIn(language: 'en' | 'es') {
  port.app = { mode: 'authenticated', session: { user: { id: 'member-a' } }, memberLanguage: language, dashboard: { member: { id: 'member-a', firstName: 'Ana', chapterID: 'chapter-a', language } }, organizationID: 'org-a', authorizedRoles: [], askCompass: port.ask, locked: false, privacyCovered: false };
}

beforeEach(() => {
  port.history.mockReset().mockResolvedValue({ threadID: null, title: null, messages: [], threads: [] });
  port.ask.mockReset();
  port.save.mockReset();
  port.configuration.mockReset().mockResolvedValue({ switches: {} });
  port.grounded.mockReset().mockImplementation(grounds());
  port.nudges.mockReset().mockResolvedValue([]);
});
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); });

describe.each<'ios' | 'android'>(['ios', 'android'])('Guide starters on %s (#14106)', (platform) => {
  describe.each<'en' | 'es'>(['en', 'es'])('%s', (language) => {
    const group = language === 'es' ? 'Preguntas sugeridas' : 'Suggested questions';
    const groundedOvertime = language === 'es' ? spanishOvertime : overtime;
    beforeEach(() => {
      setPlatform(platform);
      signIn(language);
    });

    it('offers no default its retrieval does not ground (the refusals)', async () => {
      view = await render(h(CompassPanel));
      await settle();
      expect(offered()).toEqual([]);
      expect(exposedNames(view.container)).not.toContain(group);
    });

    it('offers only the defaults its retrieval grounds, and a chip only fills the composer', async () => {
      port.grounded.mockImplementation(grounds(groundedOvertime));
      view = await render(h(CompassPanel, { origin: 'rights' }));
      await settle();
      expect(port.grounded.mock.lastCall?.[1]).toContain(groundedOvertime);
      expect(offered()).toEqual([groundedOvertime]);
      await press(getExposed(view.container, groundedOvertime));
      expect(view.container.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe(groundedOvertime);
      expect(port.ask).not.toHaveBeenCalled();
    });

    it('offers nothing while the check runs or after it fails', async () => {
      let finish!: (kept: Set<string>) => void;
      port.grounded.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      view = await render(h(CompassPanel));
      await settle();
      expect(offered()).toEqual([]);
      expect(text()).not.toContain(weingarten);
      await act(async () => { finish(new Set([groundedOvertime])); });
      await settle();
      expect(offered()).toEqual([groundedOvertime]);
      await view.unmount();
      port.grounded.mockRejectedValueOnce(new Error('offline'));
      view = await render(h(CompassPanel));
      await settle();
      expect(offered()).toEqual([]);
    });

    it('filters the built-in starters the same way when the organization list does not load', async () => {
      port.configuration.mockResolvedValue(null);
      port.grounded.mockImplementation(grounds(weingarten));
      view = await render(h(CompassPanel));
      await settle();
      expect(text()).toContain(weingarten);
      expect(text()).not.toContain('How long do I have to file an issue?');
    });

    // #14145: figures topic words do not remove a question.
    it('offers an admin-edited question exactly when retrieval grounds it, figures topic words included', async () => {
      const steps = 'How many steps does an issue have under the contract?';
      const days = 'How many vacation days do workers get under the contract?';
      const unchecked = 'How is overtime assigned?';
      port.configuration.mockResolvedValue({ switches: { [MEMBER_SUGGESTED_QUESTIONS_KEY]: [steps, days, unchecked] } });
      port.grounded.mockImplementation(grounds(steps, days));
      view = await render(h(CompassPanel));
      await settle();
      expect(text()).toContain(steps);
      expect(text()).toContain(days);
      expect(text()).not.toContain(unchecked);
      expect(port.grounded).toHaveBeenCalledWith(port.app.session, [steps, days, unchecked]);
    });

    // #14145: the nudges wait only on the switches.
    it('shows the attention nudge while the retrieval check is still pending', async () => {
      port.configuration.mockResolvedValue({ switches: { 'features.ai_assistant.contextual_nudges': true } });
      port.grounded.mockImplementation(() => new Promise(() => undefined));
      port.nudges.mockResolvedValue([{ id: 'retaliation-flag', label: 'Retaliation report open', prompt: 'What protects me from retaliation?', urgent: true }]);
      view = await render(h(CompassPanel));
      await settle();
      expect(text()).toContain('Retaliation report open');
      expect(offered()).toEqual([]);
    });

    it('drops the starters when the worker switches to an organization whose source is gone', async () => {
      port.grounded.mockImplementationOnce(grounds(groundedOvertime)).mockImplementationOnce(grounds());
      view = await render(h(CompassPanel));
      await settle();
      expect(offered()).toEqual([groundedOvertime]);
      port.app = { ...port.app, organizationID: 'org-b' };
      await view.rerender(h(CompassPanel));
      await settle();
      expect(offered()).toEqual([]);
    });
  });

  // #15549, #15551: the chip and its question are in the reader's language, in
  // the website's own words, which the Compass question check knows.
  it.each<['en' | 'es', string, string]>([
    ['en', 'Open retaliation report', compassAssistantCatalogue.en['compass.nudge.prompt.retaliationFlag']],
    ['es', 'Denuncia de represalias abierta', compassAssistantCatalogue.es['compass.nudge.prompt.retaliationFlag']],
  ])('names the retaliation nudge and fills in its question in %s', async (language, label, question) => {
    setPlatform(platform);
    signIn(language);
    port.configuration.mockResolvedValue({ switches: { 'features.ai_assistant.contextual_nudges': true } });
    port.nudges.mockResolvedValue(memberNudgesFrom({ enabled: true, member: [{ id: 'retaliation-flag', count: 1 }] }));
    view = await render(h(CompassPanel));
    await settle();
    const chip = getExposed(view.container, `${label}. ${language === 'es' ? 'Requiere atención' : 'Needs attention'}`);
    expect(chip.textContent).toBe(label);
    await press(chip);
    expect(view.container.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe(question);
  });

  it('rechecks the signed-in defaults in the new language and preserves the composer draft', async () => {
    setPlatform(platform);
    signIn('en');
    port.grounded.mockImplementationOnce(grounds(overtime));
    let finish!: (kept: Set<string>) => void;
    port.grounded.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    view = await render(h(CompassPanel, { origin: 'rights' }));
    await settle();
    await press(getExposed(view.container, overtime));
    port.app = { ...port.app, memberLanguage: 'es' };
    await view.rerender(h(CompassPanel, { origin: 'rights' }));
    await settle();
    expect(Array.from(view.container.querySelectorAll('[role="button"]'), (button) => button.textContent)).not.toContain(overtime);
    expect(port.grounded.mock.lastCall?.[1]).toContain(spanishMeeting);
    expect(view.container.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe(overtime);
    await act(async () => { finish(new Set([spanishMeeting])); });
    await settle();
    await press(getExposed(view.container, spanishMeeting));
    expect(view.container.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe(spanishMeeting);
    expect(port.ask).not.toHaveBeenCalled();
  });
});
