// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { forgetCompassVisits } from '../lib/compassVisit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, StyleSheet, type, type Rendered } from '../testing/reactNativeStandIn';
import { LARGEST_TEXT_SCALE, TextScaleContext } from '../lib/textScale';
import palette from '../theme/palette.json';
import { radii } from '../theme/tokens';

const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>, history: vi.fn(), ask: vi.fn(), save: vi.fn(), config: vi.fn(),
  views: [] as { style?: unknown; accessibilityLabel?: string; children?: unknown }[],
  texts: [] as { children?: unknown; onTextLayout?: (event: { nativeEvent: { lines: object[] } }) => void }[],
  inputs: [] as { style?: unknown; placeholder?: string; maxFontSizeMultiplier?: number; onLayout?: (event: { nativeEvent: { layout: { width: number } } }) => void }[],
}));
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  const View = (props: Parameters<typeof native.View>[0]) => { port.views.push(props as never); return native.View(props); };
  const TextInput = (props: Parameters<typeof native.TextInput>[0]) => { port.inputs.push(props as never); return native.TextInput(props); };
  const Text = (props: Parameters<typeof native.Text>[0]) => { port.texts.push(props as never); return native.Text(props); };
  return { ...native, View, Text, TextInput, Animated: { ...native.Animated, View }, Easing: { bezier: () => undefined } };
});
vi.mock('expo-router', () => ({ useRouter: () => router }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../services/livedIn', () => ({ loadMobileCompassHistory: port.history, saveMobileCompassExchange: port.save }));
vi.mock('../services/compassSuggestions', () => ({ loadCompassSwitchConfiguration: port.config, loadCompassGroundedQuestions: async () => new Set(), loadCompassMemberNudges: async () => [] }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user: { id: string } } | null) => stubSessionWriter(() => null, session?.user.id ?? 'signed-out'), COMPASS_QUESTION_WITHHELD_MESSAGE: 'Withheld', compassQuestionWithheldMessage: () => 'Withheld', compassErrorLabel: (text: string, label: (value: string) => string) => label(text), compassRateLimitMessage: () => 'Rate limited', isCompassPausedError: (error: unknown) => (error as { paused?: unknown } | null)?.paused === true, isCompassQuestionWithheldError: () => false, isCompassRateLimitError: () => false }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('./PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h('div', null, children), usePinnedHeaderChrome: () => null }));
vi.mock('./TopChrome', () => ({ TopRamp: () => null }));

import { CompassPanel } from './CompassPanel';

const history = () => ({ threadID: 'thread-a', title: 'Member-authored title', messages: [{ id: 'old-answer', role: 'assistant', body: 'Member-authored answer' }], threads: [] });
let view: Rendered | null = null;
// As a person reads it, without the unseen character that holds a role name together.
const text = () => (view!.container.textContent ?? '').replaceAll('\u2060', '');
const field = () => view!.container.querySelector<HTMLTextAreaElement>('textarea')!;
async function settle() {
  for (let turn = 0; turn < 4; turn += 1) await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  port.config.mockReset().mockResolvedValue(null);
  port.history.mockReset().mockResolvedValue(history());
  port.ask.mockReset();
  port.save.mockReset().mockResolvedValue('thread-a');
  router.push.mockReset();
});
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); });

describe.each<'ios' | 'android'>(['ios', 'android'])('Guide copy on %s', (platform) => {
  describe.each<'en' | 'es'>(['en', 'es'])('%s', (language) => {
    const spanish = language === 'es';
    const send = spanish ? 'Enviar pregunta' : 'Send question';
    beforeEach(() => {
      setPlatform(platform);
      port.app = { mode: 'authenticated', session: { user: { id: 'member-a' } }, memberLanguage: language, dashboard: { member: { id: 'member-a', firstName: 'Ana', chapterID: 'chapter-a', language } }, organizationID: 'org-a', authorizedRoles: [], askCompass: port.ask, locked: false, privacyCovered: false };
    });

    it('keeps a committee member’s plan private through practice and clears it when switching hats', async () => {
      port.config.mockResolvedValue({ switches: { 'features.ai_assistant.enabled': true } });
      port.app.authorizedRoles = ['steward'];
      port.app.sampleHat = 'steward';
      const enter = spanish ? 'Planear una acción' : 'Plan an action';
      view = await render(h(CompassPanel, { inDrawer: true }));
      await settle();
      expect(text()).not.toContain(enter);
      await view.rerender(h(CompassPanel));
      await settle();
      const tap = async (label: string) => press(getExposed(view!.container, label));
      await tap(enter);
      await type(field(), 'A private concern');
      const actor = port.app;
      for (const transition of [
        { privacyCovered: true },
        { locked: true },
        { mode: 'booting', dashboard: null, organizationID: null, authorizedRoles: [] },
      ]) {
        port.app = { ...actor, ...transition };
        await view.rerender(h(CompassPanel));
        expect(text()).not.toContain(enter);
        expect(view.container.querySelector('textarea')?.value).not.toBe('A private concern');
      }
      port.app = actor;
      await view.rerender(h(CompassPanel));
      await settle();
      expect(field().value).toBe('A private concern');
      await tap(spanish ? 'Explorar' : 'Explore');
      await tap(spanish ? 'Practicar una conversación' : 'Practice a conversation');
      await tap(spanish ? '¿Prefieres hablar después del turno?' : 'Would you rather talk after the shift?');
      expect(text()).toContain(spanish ? 'en privado' : 'away from the group');
      await tap(spanish ? 'Volver a mi pregunta' : 'Back to my question');
      expect(field().value).toBe('A private concern');
      await tap(spanish ? 'Continuar' : 'Continue');
      await tap(spanish ? 'Ver plan' : 'View plan');
      expect(text()).toContain('A private concern');
      port.app.sampleHat = 'member';
      await view.rerender(h(CompassPanel));
      expect(text()).not.toContain(enter);
      expect(text()).not.toContain('A private concern');
      port.app.sampleHat = 'steward';
      await view.rerender(h(CompassPanel));
      await settle();
      await tap(enter);
      expect(field().value).toBe('');
      expect(port.ask).not.toHaveBeenCalled();
      expect(port.save).not.toHaveBeenCalled();
    });

    it('holds an unsaved plan, hidden, when the switch read fails after a resume (#14473)', async () => {
      const on = { switches: { 'features.ai_assistant.enabled': true } };
      port.config.mockResolvedValue(on);
      port.app.authorizedRoles = ['steward'];
      port.app.sampleHat = 'steward';
      const enter = spanish ? 'Planear una acción' : 'Plan an action';
      view = await render(h(CompassPanel));
      await settle();
      await press(getExposed(view.container, enter));
      await type(field(), 'A private concern');
      const actor = port.app;
      const resume = async () => {
        port.app = { ...actor, mode: 'booting', dashboard: null, organizationID: null, authorizedRoles: [] };
        await view!.rerender(h(CompassPanel));
        await settle();
        port.app = actor;
        await view!.rerender(h(CompassPanel));
        await settle();
      };
      // An unknown switch is not "off": nothing is shown, and nothing is discarded.
      port.config.mockResolvedValue(null);
      await resume();
      expect(text()).not.toContain(enter);
      expect(view.container.querySelector('textarea')?.value).not.toBe('A private concern');
      port.config.mockResolvedValue(on);
      await resume();
      expect(field().value).toBe('A private concern');
      expect(port.save).not.toHaveBeenCalled();
    });

    it('practices listening after low turnout without speaking for a whole shift', async () => {
      port.config.mockResolvedValue({ switches: { 'features.ai_assistant.enabled': true } });
      port.app.authorizedRoles = ['steward'];
      port.app.sampleHat = 'steward';
      view = await render(h(CompassPanel));
      await settle();
      const tap = async (en: string, es: string) => press(getExposed(view!.container, spanish ? es : en));
      await tap('Plan an action', 'Planear una acción');
      await tap('Debrief the action', 'Evaluar la acción');
      await type(field(), 'Only two people told us why');
      await tap('Practice a conversation', 'Practicar una conversación');
      await tap('What was it like for you when the invitation came?', '¿Qué pasó en tu caso cuando llegó la invitación?');
      await tap('I’ll tell the committee that nights won’t sign in.', 'Le diré al comité que el turno de noche no va a registrarse.');
      expect(text()).toContain(spanish ? 'Una experiencia no es una votación' : 'One account is not a vote');
      await tap('Try another response', 'Probar otra respuesta');
      await tap('What was it like for you when the invitation came?', '¿Qué pasó en tu caso cuando llegó la invitación?');
      await tap('What would feel safer? Is there anything you want me to share?', '¿Qué te daría más seguridad? ¿Hay algo que quieras que comparta?');
      expect(text()).toContain(spanish ? 'no des mi nombre' : 'leave my name out');
      await tap('Back to my question', 'Volver a mi pregunta');
      expect(field().value).toBe('Only two people told us why');
      expect(port.ask).not.toHaveBeenCalled();
      expect(port.save).not.toHaveBeenCalled();
    });

    it('shows loading, a history error, retry and the composer in the saved language', async () => {
      let reject!: (error: Error) => void;
      port.history.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
      view = await render(h(CompassPanel));
      expect(text()).toContain(spanish ? 'Cargando las fuentes aprobadas de tu campaña' : 'Loading your approved campaign sources');
      await act(async () => { reject(new Error('offline')); });
      expect(text()).toContain(spanish ? 'El historial de la Guía no está disponible en este momento.' : 'Guide history is unavailable right now.');
      await press(getExposed(view.container, spanish ? 'Reintentar' : 'Try again'));
      await settle();
      expect(field().placeholder).toBe(spanish ? 'Preguntar a la Guía' : 'Ask the Guide');
      expect(text()).toContain('Member-authored answer');
      getExposed(view.container, send);
    });

    // #13633: the demo (SAMPLE backend) answers like a union's own workspace.
    // It opens ready, with no demo card, and a failed answer shows the same
    // honest refusal a signed-in member sees, with the question kept.
    it('opens ready in the demo and refuses a failed answer the way a worker sees it (#13633)', async () => {
      // Ledger 1452 (b): the demo is the SAMPLE backend with a worn hat.
      port.app.liveSampleBackend = true;
      port.app.sampleHat = 'member';
      port.history.mockResolvedValueOnce({ threadID: null, title: null, messages: [], threads: [] });
      view = await render(h(CompassPanel));
      await settle();
      expect(text()).toContain(spanish ? 'Lista para buscar en las fuentes aprobadas de tu campaña' : 'Ready to search your approved campaign sources');
      expect(text()).not.toContain(spanish ? 'demostración' : 'demo');
      port.ask.mockRejectedValueOnce(new Error('offline'));
      await type(field(), 'Keep this member-written question exactly');
      await press(getExposed(view.container, send));
      await settle();
      expect(text()).toContain(spanish ? 'La Guía no pudo responder ahora. Inténtalo de nuevo en breve.' : 'Guide couldn’t answer right now. Try again shortly.');
      expect(text()).not.toContain(spanish ? 'demostración' : 'demo');
      expect(field().value).toBe('Keep this member-written question exactly');
    });

    // #14362: the server sends its no-source reply in English, and a Spanish reader saw it that way on a phone.
    it('answers a question without a source in the saved language, and saves it as shown', async () => {
      view = await render(h(CompassPanel));
      await settle();
      port.ask.mockResolvedValueOnce({ answer: "I don't have a verified source for that question, so I won't guess. Ask your committee member to check it with you.", sources: [] });
      await type(field(), spanish ? 'Qué dice el contrato sobre las vacaciones' : 'What does the contract say about parking');
      await press(getExposed(view.container, send));
      await settle();
      const shown = spanish ? 'No tengo una fuente verificada para esa pregunta, así que no voy a adivinar. Pide al comité que te ayude a verificarlo.'
        : "I don't have a verified source for that question, so I won't guess. Ask your committee member to check it with you.";
      expect(text()).toContain(shown);
      if (spanish) expect(text()).not.toContain('verified source');
      expect(port.save.mock.calls[0]).toContain(shown);
    });

    // #15048: Compass is paused by the organization's Admin (its Compass switch or
    // an hourly limit of 0) or by Union Ground (the platform switch); the message
    // names both, in the saved language.
    it('names who can pause Guide when a question is refused as paused (#15048)', async () => {
      view = await render(h(CompassPanel));
      await settle();
      port.ask.mockRejectedValueOnce(Object.assign(new Error('Guide is paused by your organization’s Admin or by Union Ground.'), { paused: true }));
      await type(field(), 'What does my contract say about overtime?');
      await press(getExposed(view.container, send));
      await settle();
      expect(text()).toContain(spanish
        ? 'Union Ground o quien es Administrador/a de tu organización pausó la Guía.'
        : 'Guide is paused by your organization’s Admin or by Union Ground.');
      expect(text()).toContain(spanish
        ? 'La Guía en pausa por decisión de Union Ground o de quien es Administrador/a de tu organización'
        : 'Paused by your organization’s Admin or Union Ground');
      expect(text()).not.toContain(spanish ? 'Quien es Administrador/a pausó la Guía.' : 'paused by an Admin');
    });

    // #13633: a demo visitor's conversation is not saved;
    // the answer stays in the open conversation and the prepared ones still load.
    it('shows a demo answer without saving it, beside the prepared conversations (#13633)', async () => {
      port.app.liveSampleBackend = true;
      port.app.sampleHat = 'member';
      port.ask.mockResolvedValueOnce({ answer: 'Demo answer text', sources: [] });
      view = await render(h(CompassPanel));
      await settle();
      expect(text()).toContain('Member-authored answer');
      await type(field(), 'A visitor question');
      await press(getExposed(view.container, send));
      await settle();
      expect(text()).toContain('Demo answer text');
      expect(port.save).not.toHaveBeenCalled();
      expect(text()).not.toContain(spanish ? 'Se recibió la respuesta, pero no se guardó el historial de la Guía.' : 'Answer received, but Guide history was not saved.');
    });

    // #13633, #13775: a foreground check reads history again;
    // the unsaved demo answer stays in the open conversation, and a fresh
    // visit starts clean.
    it('keeps an unsaved demo answer through a foreground history check, and not on a fresh visit (#13633)', async () => {
      port.app.liveSampleBackend = true;
      port.app.sampleHat = 'member';
      // The prepared conversation is in the member's list, as on SAMPLE.
      port.history.mockReset().mockResolvedValue({ ...history(), threads: [{ id: 'thread-a', title: 'Member-authored title', messages: history().messages }] });
      port.ask.mockResolvedValueOnce({ answer: 'Demo answer text', sources: [] });
      view = await render(h(CompassPanel));
      await settle();
      await type(field(), 'A visitor question');
      await press(getExposed(view.container, send));
      await settle();
      expect(text()).toContain('Demo answer text');
      const actor = port.app;
      port.app = { ...actor, mode: 'booting' };
      await view.rerender(h(CompassPanel));
      port.app = actor;
      await view.rerender(h(CompassPanel));
      await settle();
      expect(port.history).toHaveBeenCalledTimes(2);
      expect(text()).toContain('A visitor question');
      expect(text()).toContain('Demo answer text');
      expect(port.save).not.toHaveBeenCalled();
      // The same visit: leaving Compass and coming back keeps what was asked.
      await view.unmount();
      view = await render(h(CompassPanel));
      await settle();
      expect(text()).toContain('Demo answer text');
      // The next visitor starts clean.
      await view.unmount();
      forgetCompassVisits();
      view = await render(h(CompassPanel));
      await settle();
      expect(text()).not.toContain('Demo answer text');
      expect(text()).toContain('Member-authored answer');
    });

    // #15763: where Compass searched, or could not, is part of the answer: the
    // website reads the same saved text, so each note is one line of it.
    it('shows, reads out and saves the notes about where it searched with the answer (#15763)', async () => {
      const notes = spanish ? [
        'Otra organización a la que perteneces tiene fuentes que coinciden. Cambia de organización para preguntar allí.',
        'En este momento no se pudo buscar en la biblioteca de documentos sindicales públicos, así que tal vez haya un documento sobre esto. Inténtalo de nuevo en un momento.',
      ] : [
        'Another organization you belong to has matching sources. Switch organizations to ask there.',
        "The library of public union documents couldn't be searched just now, so there may be a document that answers this. Try again in a moment.",
      ];
      const saved = ['Original answer text', ...notes].join('\n');
      port.ask.mockResolvedValueOnce({ answer: 'Original answer text', sources: [], scopeCodes: ['other_organization', 'library_unavailable'] });
      view = await render(h(CompassPanel));
      await settle();
      await type(field(), 'Original question text');
      await press(getExposed(view.container, send));
      await settle();
      expect(text()).toContain(saved);
      const spoken = [...view.container.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label') ?? '');
      expect(spoken.some((label) => /Gu(?:ide|ía)/u.test(label) && label.endsWith(saved))).toBe(true);
      expect(port.save).toHaveBeenCalledWith(expect.objectContaining({ userId: 'member-a' }), 'thread-a', 'Original question text', saved, []);
    });

    // The fixed reply comes in English; with its note it reads in one language.
    it('shows and saves the fixed no-source reply and its note in one language (#15763)', async () => {
      const saved = spanish
        ? 'No tengo una fuente verificada para esa pregunta, así que no voy a adivinar. Pide al comité que te ayude a verificarlo.\nEsta respuesta usa las fuentes locales de tu organización.'
        : "I don't have a verified source for that question, so I won't guess. Ask your committee member to check it with you.\nUsing your organization's local sources for this answer.";
      port.ask.mockResolvedValueOnce({ answer: "I don't have a verified source for that question, so I won't guess. Ask your committee member to check it with you.", sources: [], scopeCodes: ['local_fallback'] });
      view = await render(h(CompassPanel));
      await settle();
      await type(field(), 'Original question text');
      await press(getExposed(view.container, send));
      await settle();
      expect(text()).toContain(saved);
      expect(port.save).toHaveBeenCalledWith(expect.objectContaining({ userId: 'member-a' }), 'thread-a', 'Original question text', saved, []);
    });

    it('localizes a failed answer without translating the worker question', async () => {
      port.ask.mockRejectedValueOnce(new Error('offline'));
      view = await render(h(CompassPanel));
      await settle();
      await type(field(), 'Keep this member-written question exactly');
      await press(getExposed(view.container, send));
      await settle();
      expect(text()).toContain(spanish ? 'La Guía no pudo responder ahora. Inténtalo de nuevo en breve.' : 'Guide couldn’t answer right now. Try again shortly.');
      expect(field().value).toBe('Keep this member-written question exactly');
    });

    it('localizes the explicit unsaved-answer decision and preserves submitted text', async () => {
      port.ask.mockResolvedValueOnce({ answer: 'Original answer text', sources: [] });
      port.save.mockRejectedValueOnce(new Error('offline'));
      view = await render(h(CompassPanel));
      await settle();
      await type(field(), 'Original question text');
      await press(getExposed(view.container, send));
      await settle();
      expect(text()).toContain(spanish ? 'Se recibió la respuesta, pero no se guardó el historial de la Guía.' : 'Answer received, but Guide history was not saved.');
      getExposed(view.container, spanish ? 'Intentar guardar de nuevo' : 'Try saving again');
      getExposed(view.container, spanish ? 'Descartar la respuesta sin guardar' : 'Discard unsaved answer');
      expect(port.save).toHaveBeenCalledWith(expect.objectContaining({ userId: 'member-a' }), 'thread-a', 'Original question text', 'Original answer text', []);
    });

    // #16334: "VISTA PREVIA" took two lines and its V and P crossed the round end of the green pill.
    it.each([
      { said: spanish ? 'VISTA PREVIA' : 'PREVIEW', unsaved: false },
      { said: spanish ? 'DEBE GUARDAR' : 'SAVE NEEDED', unsaved: true },
    ])('keeps $said inside its pill when it takes two lines, and the full pill on one', async ({ said, unsaved }) => {
      port.views.length = 0; port.texts.length = 0;
      view = await render(h(CompassPanel));
      await settle();
      if (unsaved) {
        port.ask.mockResolvedValueOnce({ answer: 'Original answer text', sources: [] });
        port.save.mockRejectedValueOnce(new Error('offline'));
        await type(field(), 'Original question text');
        await press(getExposed(view.container, send));
        await settle();
      }
      const pill = () => {
        const around = port.views.findLast((item) => {
          const inside = (Array.isArray(item.children) ? item.children : [item.children]) as { props?: { children?: unknown } }[];
          return inside.some((child) => child?.props?.children === said);
        });
        return StyleSheet.flatten(around!.style) as Record<string, unknown>;
      };
      const lines = (count: number) => act(async () => {
        port.texts.findLast((item) => item.children === said)!.onTextLayout!({ nativeEvent: { lines: Array.from({ length: count }, () => ({})) } });
      });
      expect(pill().borderRadius).toBe(radii.pill);
      await lines(2);
      const [x, y] = [Number(pill().paddingHorizontal), Number(pill().paddingVertical)];
      expect(pill().borderRadius).toBe(radii.wrappedPill);
      expect(radii.wrappedPill).toBeLessThanOrEqual(x + y + Math.sqrt(2 * x * y));
      await lines(1);
      expect(pill().borderRadius).toBe(radii.pill);
    });

    // #16334: at largest text the PREVIEW badge wraps, the Compass AI card
    // stacks so text gets the full width, and the question hint scales & grows
    // without cutting letters, in drawer and full page; ordinary size is unchanged.
    it.each([false, true])('keeps the badge, status card and question hint whole at largest text without changing ordinary size (drawer %s)', async (inDrawer) => {
      // #16239: in the quick panel the ready card shows before an answer arrives.
      port.history.mockResolvedValue({ ...history(), messages: [] });
      const cardLabel = spanish ? 'La Guía está lista' : 'Guide is ready';
      const placeholder = spanish ? 'Preguntar a la Guía' : 'Ask the Guide';
      const badgeText = spanish ? 'VISTA PREVIA' : 'PREVIEW';
      // Ordinary size: row card, original maxHeight 88, uncapped input font scale.
      port.views.length = 0; port.inputs.length = 0;
      view = await render(h(TextScaleContext.Provider, { value: 1 }, h(CompassPanel, { inDrawer })));
      await settle();
      expect(text()).toContain(badgeText);
      const ordinaryCard = port.views.findLast((item) => item.accessibilityLabel === cardLabel)!;
      expect(StyleSheet.flatten(ordinaryCard.style)).toMatchObject({ flexDirection: 'row' });
      const ordinaryCardNode = view.container.querySelector(`[aria-label="${cardLabel}"]`);
      expect(ordinaryCardNode).toBeTruthy();
      const ordinaryInput = port.inputs.at(-1)!;
      expect(ordinaryInput.placeholder).toBe(placeholder);
      expect(ordinaryInput.maxFontSizeMultiplier).toBeUndefined();
      expect(StyleSheet.flatten(ordinaryInput.style)).toMatchObject({ maxHeight: 88 });

      // Largest iPhone text: badge row wraps, card stacks full-width, input caps word width and grows past 88.
      port.views.length = 0; port.inputs.length = 0;
      await view.rerender(h(TextScaleContext.Provider, { value: LARGEST_TEXT_SCALE.ios }, h(CompassPanel, { inDrawer })));
      await settle();
      const headingRow = port.views.find((item) => {
        const flat = StyleSheet.flatten(item.style) as Record<string, unknown> | undefined;
        return flat?.flexDirection === 'row' && flat?.flexWrap === 'wrap' && flat?.gap === 8;
      });
      expect(headingRow).toBeTruthy();
      const largeCard = port.views.findLast((item) => item.accessibilityLabel === cardLabel)!;
      expect(StyleSheet.flatten(largeCard.style)).toMatchObject({ flexDirection: 'column', alignItems: 'flex-start' });
      // A card drawn anew: an iPhone kept the old widths when the text size changed with Compass open.
      expect(view.container.contains(ordinaryCardNode)).toBe(false);
      const largeInput = port.inputs.at(-1)!;
      expect(largeInput.placeholder).toBe(placeholder);
      // This edition's hint is shorter: it is capped only where its longest word would be cut.
      if (largeInput.maxFontSizeMultiplier !== undefined) {
        expect(largeInput.maxFontSizeMultiplier!).toBeLessThan(LARGEST_TEXT_SCALE.ios);
        expect(largeInput.maxFontSizeMultiplier!).toBeGreaterThanOrEqual(1);
      } else {
        // On a narrow layout, even the English hint caps before a word can break.
        await act(async () => { largeInput.onLayout?.({ nativeEvent: { layout: { width: 180 } } }); });
        const narrowInput = port.inputs.at(-1)!;
        expect(narrowInput.maxFontSizeMultiplier).toBeDefined();
        expect(narrowInput.maxFontSizeMultiplier!).toBeLessThan(LARGEST_TEXT_SCALE.ios);
      }
      expect((StyleSheet.flatten(largeInput.style) as { maxHeight: number }).maxHeight).toBeGreaterThan(88);
      // Card states keep their existing copy at largest text.
      expect(text()).toContain(spanish ? 'Guía' : 'Guide');
      expect(text()).toContain(spanish ? 'LISTO' : 'READY');
      expect(text()).toContain(spanish ? 'Lista para buscar en las fuentes aprobadas de tu campaña' : 'Ready to search your approved campaign sources');
      port.ask.mockRejectedValueOnce(Object.assign(new Error('paused'), { paused: true }));
      await type(field(), 'Check paused copy');
      await press(getExposed(view.container, send));
      await settle();
      expect(text()).toContain(spanish ? 'EN PAUSA' : 'PAUSED');
      expect(text()).toContain(spanish
        ? 'La Guía en pausa por decisión de Union Ground o de quien es Administrador/a de tu organización'
        : 'Paused by your organization’s Admin or Union Ground');
      // Loading and unavailable states keep their existing copy at largest text too.
      let failHistory!: (error: Error) => void;
      port.history.mockImplementationOnce(() => new Promise((_, fail) => { failHistory = fail; }));
      await view.unmount();
      view = await render(h(TextScaleContext.Provider, { value: LARGEST_TEXT_SCALE.ios }, h(CompassPanel, { inDrawer })));
      expect(text()).toContain(spanish ? 'Cargando las fuentes aprobadas de tu campaña' : 'Loading your approved campaign sources');
      await act(async () => { failHistory(new Error('offline')); });
      expect(text()).toContain(spanish ? 'El historial de la Guía no está disponible en este momento.' : 'Guide history is unavailable right now.');
    });
  });
});
