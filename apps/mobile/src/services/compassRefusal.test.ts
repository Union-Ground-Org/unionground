import { stubSessionWriter } from '../testing/stubSessionWriter';
import { nativeCatalogLabel } from '../lib/nativeUiCopy';
import { getSupabaseClient as protocolTestClient } from './supabase';
const testWriter = stubSessionWriter(protocolTestClient);
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const backend = vi.hoisted(() => ({
  getSession: vi.fn(),
  fetchImpl: vi.fn(),
}));

vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getSession: backend.getSession },
  }),
  processLock: vi.fn(),
}));
vi.mock('../lib/config', () => ({
  mobileConfig: {
    backendConfigured: true,
    supabaseUrl: 'https://unionground-sample.supabase.co',
    supabasePublishableKey: 'sb_publishable_test-key',
    compassNetworkEnabled: true,
    previewEnabled: false,
    portalBaseUrl: 'https://sample.unionground.example',
  },
}));
vi.mock('../lib/secureSessionStorage', () => ({
  createBackendScopedSessionStorage: () => ({}),
}));

import {
  askCompass,
  askCompassAboutCase,
  COMPASS_QUESTION_WITHHELD_MESSAGE,
  CompassPausedError,
  CompassQuestionWithheldError,
  CompassRateLimitError,
  compassErrorLabel,
  compassQuestionWithheldMessage,
  compassRateLimitMessage,
  isCompassPausedError,
  isCompassQuestionWithheldError,
  isCompassRateLimitError,
} from './supabase';


const compassSource = readFileSync(
  fileURLToPath(new URL('../components/CompassPanel.tsx', import.meta.url)),
  'utf8',
);
const supabaseSource = readFileSync(
  fileURLToPath(new URL('./supabase.ts', import.meta.url)),
  'utf8',
);

const UNAVAILABLE = 'The Guide is unavailable right now.';
// CompassPanel shows its own generic failure sentence under the Guide name.
const PANEL_UNAVAILABLE = 'The Guide is unavailable right now.';
// #14362: what the panel shows when an answer fails, with its next step.
const UNANSWERED = 'Guide couldn’t answer right now. Try again shortly.';
const PAUSED = 'The Guide is paused by your organization’s Admin or by Union Ground.';
const ROLE_LIMIT = compassRateLimitMessage('role');
const SHARED_LIMIT = compassRateLimitMessage('shared');

function jsonRefusal(status: number, code: string) {
  return {
    ok: false,
    status,
    json: async () => ({ code }),
  };
}

function jsonResponse(status: number, body: Record<string, unknown>) {
  return {
    ok: false,
    status,
    json: async () => body,
  };
}


describe('askCompass question-path refusals', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    backend.getSession.mockReset();
    backend.fetchImpl.mockReset();
    backend.getSession.mockResolvedValue({
      data: { session: { access_token: 'test-access-token' } },
      error: null,
    });
    globalThis.fetch = backend.fetchImpl as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('raises CompassRateLimitError with scope role for 429 role_rate_limit', async () => {
    backend.fetchImpl.mockResolvedValue(jsonRefusal(429, 'role_rate_limit'));
    await expect(askCompass(testWriter, 'What are my Weingarten rights?', [])).rejects.toSatisfy((error: unknown) => (
      error instanceof CompassRateLimitError
      && isCompassRateLimitError(error)
      && error.scope === 'role'
      && error.message === ROLE_LIMIT
    ));
  });

  it('raises CompassRateLimitError with scope shared for 429 shared_rate_limit', async () => {
    backend.fetchImpl.mockResolvedValue(jsonRefusal(429, 'shared_rate_limit'));
    await expect(askCompass(testWriter, 'What are my Weingarten rights?', [])).rejects.toSatisfy((error: unknown) => (
      error instanceof CompassRateLimitError
      && isCompassRateLimitError(error)
      && error.scope === 'shared'
      && error.message === SHARED_LIMIT
    ));
  });

  it('raises CompassPausedError for 503 compass_paused', async () => {
    backend.fetchImpl.mockResolvedValue(jsonRefusal(503, 'compass_paused'));
    await expect(askCompass(testWriter, 'What are my Weingarten rights?', [])).rejects.toSatisfy((error: unknown) => (
      error instanceof CompassPausedError
      && isCompassPausedError(error)
      && error.message === PAUSED
    ));
  });

  it('raises CompassQuestionWithheldError for 422 question_withheld instead of the outage error', async () => {
    backend.fetchImpl.mockResolvedValue(jsonRefusal(422, 'question_withheld'));
    await expect(askCompass(testWriter, 'When are my committee member office hours?', [])).rejects.toSatisfy((error: unknown) => (
      error instanceof CompassQuestionWithheldError
      && isCompassQuestionWithheldError(error)
      && !(error instanceof CompassPausedError)
      && !(error instanceof CompassRateLimitError)
      && error.message === COMPASS_QUESTION_WITHHELD_MESSAGE
    ));
  });

  // #12562: the API's withheld reason picks the sentence that says what to
  // remove; a missing or unknown reason keeps the general sentence.
  it.each([
    ['private', /personal health, discipline or immigration detail/],
    ['contact', /contact details/],
    ['number', /includes a number/],
    ['name', /seems to include a name/],
  ])('names the %s detail to remove for a withheld question', async (reason, sentence) => {
    backend.fetchImpl.mockResolvedValue(jsonResponse(422, { code: 'question_withheld', reason }));
    await expect(askCompass(testWriter, 'When are my committee member office hours?', [])).rejects.toSatisfy((error: unknown) => (
      isCompassQuestionWithheldError(error) && error.reason === reason && sentence.test(error.message)
    ));
  });

  // Ledger 1130: several kinds are named in one sentence, in the API's order.
  it('names every withheld kind in one sentence', async () => {
    backend.fetchImpl.mockResolvedValue(jsonResponse(422, { code: 'question_withheld', reason: 'private', reasons: ['private', 'contact', 'Dana Ruiz', 'contact'] }));
    await expect(askCompass(testWriter, 'When are my committee member office hours?', [])).rejects.toSatisfy((error: unknown) => (
      isCompassQuestionWithheldError(error)
      && error.reason === 'private'
      && error.reasons.join() === 'private,contact'
      && error.message === "The Guide can't send that question because it includes: a personal health, discipline or immigration detail; contact details, such as a phone number or an email address. Remove them and ask it as a general question about your contract."
      && compassQuestionWithheldMessage(error.reasons) === error.message
      && !error.message.includes('Dana')
    ));
  });

  // #12576: the panel passes its catalogue lookup, so a Spanish member
  // reads every sentence, the combined frame and each clause in Spanish.
  it('reads every withheld sentence through the Spanish catalogue', () => {
    const spanish = (text: string) => nativeCatalogLabel('es', text);
    const english = (text: string) => nativeCatalogLabel('en', text);
    for (const reasons of [[], ['private'], ['contact'], ['number'], ['name'], ['wording']]) {
      const translated = compassQuestionWithheldMessage(reasons, spanish);
      expect(translated, reasons.join()).toMatch(/^La Guía no puede enviar /);
      expect(translated, reasons.join()).not.toBe(compassQuestionWithheldMessage(reasons));
      expect(compassQuestionWithheldMessage(reasons, english)).toBe(compassQuestionWithheldMessage(reasons));
    }
    expect(compassQuestionWithheldMessage(['private', 'contact', 'number', 'name'], spanish)).toBe(
      'La Guía no puede enviar esa pregunta porque incluye: un detalle personal de salud, disciplina o inmigración; '
      + 'datos de contacto, como un número de teléfono o un correo electrónico; un número, como el de un asunto, una identificación o una dirección '
      + '(una fecha, un artículo o una cantidad de horas o días sí se permiten); un nombre. Quítalos y formúlala como una pregunta general sobre el contrato.');
  });

  // Ledger 1133: the stored English sentence renders in the language active
  // at render time, so switching language re-translates a showing refusal.
  it('translates a stored withheld sentence at render time, in either language', () => {
    const spanish = (text: string) => nativeCatalogLabel('es', text);
    const english = (text: string) => nativeCatalogLabel('en', text);
    for (const reasons of [[], ['private'], ['name'], ['private', 'contact'], ['contact', 'number', 'name'], ['private', 'contact', 'number', 'name']]) {
      const stored = compassQuestionWithheldMessage(reasons);
      expect(compassErrorLabel(stored, spanish), reasons.join()).toBe(compassQuestionWithheldMessage(reasons, spanish));
      expect(compassErrorLabel(stored, english), reasons.join()).toBe(stored);
    }
    expect(compassErrorLabel('Guide is unavailable right now.', spanish)).toBe(spanish('Guide is unavailable right now.'));
    expect(compassErrorLabel('Not a catalogue string', spanish)).toBe('Not a catalogue string');
  });

  it.each([undefined, 'wording', 'Dana Ruiz', 7])('keeps the general sentence for the withheld reason %s', async (reason) => {
    backend.fetchImpl.mockResolvedValue(jsonResponse(422, { code: 'question_withheld', reason }));
    await expect(askCompass(testWriter, 'When are my committee member office hours?', [])).rejects.toSatisfy((error: unknown) => (
      isCompassQuestionWithheldError(error) && error.reason === null && error.message === COMPASS_QUESTION_WITHHELD_MESSAGE
    ));
  });

  it('raises the generic availability Error for 503 governance_unavailable', async () => {
    backend.fetchImpl.mockResolvedValue(jsonRefusal(503, 'governance_unavailable'));
    await expect(askCompass(testWriter, 'What are my Weingarten rights?', [])).rejects.toSatisfy((error: unknown) => (
      error instanceof Error
      && !(error instanceof CompassPausedError)
      && !(error instanceof CompassRateLimitError)
      && error.message === UNAVAILABLE
    ));
  });

  it('raises the generic availability Error for an unrecognised code', async () => {
    backend.fetchImpl.mockResolvedValue(jsonRefusal(502, 'no_such_refusal'));
    await expect(askCompass(testWriter, 'What are my Weingarten rights?', [])).rejects.toMatchObject({
      name: 'Error',
      message: UNAVAILABLE,
    });
  });

  it('raises the generic availability Error for a non-JSON body', async () => {
    backend.fetchImpl.mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON');
      },
    });
    await expect(askCompass(testWriter, 'What are my Weingarten rights?', [])).rejects.toSatisfy((error: unknown) => (
      error instanceof Error
      && !(error instanceof CompassPausedError)
      && !(error instanceof CompassRateLimitError)
      && error.message === UNAVAILABLE
    ));
  });

  it('treats gateway_timeout and gateway_unavailable as the same generic failure', async () => {
    backend.fetchImpl.mockResolvedValueOnce(jsonRefusal(504, 'gateway_timeout'));
    const timeout = await askCompass(testWriter, 'What are my Weingarten rights?', []).catch((error: unknown) => error);
    backend.fetchImpl.mockResolvedValueOnce(jsonRefusal(502, 'gateway_unavailable'));
    const unavailable = await askCompass(testWriter, 'What are my Weingarten rights?', []).catch((error: unknown) => error);
    expect(timeout).toBeInstanceOf(Error);
    expect(unavailable).toBeInstanceOf(Error);
    expect(timeout).not.toBeInstanceOf(CompassPausedError);
    expect(timeout).not.toBeInstanceOf(CompassRateLimitError);
    expect(unavailable).not.toBeInstanceOf(CompassPausedError);
    expect(unavailable).not.toBeInstanceOf(CompassRateLimitError);
    expect((timeout as Error).message).toBe(UNAVAILABLE);
    expect((unavailable as Error).message).toBe((timeout as Error).message);
  });

  // Every fixed reply that is not an answer is one of the phone's own sentences, by the server's code.
  it.each([
    [429, 'role_rate_limit', ROLE_LIMIT, 'Alcanzaste tu límite de preguntas a la Guía por hora. El cupo se libera a medida que transcurre la hora.'],
    [429, 'shared_rate_limit', SHARED_LIMIT, 'La Guía ha alcanzado el límite compartido por hora. El cupo se libera a medida que transcurre la hora.'],
    [503, 'compass_paused', PAUSED, 'Union Ground o quien es Administrador/a de tu organización pausó la Guía.'],
    [422, 'question_withheld', COMPASS_QUESTION_WITHHELD_MESSAGE, nativeCatalogLabel('es', COMPASS_QUESTION_WITHHELD_MESSAGE)],
    [503, 'retrieval_unavailable', UNAVAILABLE, 'La Guía no está disponible en este momento.'],
    [504, 'gateway_timeout', UNAVAILABLE, 'La Guía no está disponible en este momento.'],
  ])('says the %s %s refusal in English and in Spanish', async (status, code, english, spanish) => {
    backend.fetchImpl.mockResolvedValue(jsonRefusal(status, code));
    const error: unknown = await askCompass(testWriter, 'What are my Weingarten rights?', []).catch((thrown: unknown) => thrown);
    const message = error instanceof Error ? error.message : '';
    expect(compassErrorLabel(message, (text) => nativeCatalogLabel('en', text))).toBe(english);
    expect(compassErrorLabel(message, (text) => nativeCatalogLabel('es', text))).toBe(spanish);
    expect(spanish).not.toBe(english);
  });

  it('keeps the compass_paused source-text decoder the member-data boundary pins', () => {
    expect(supabaseSource).toContain("payload?.code === 'compass_paused'");
    expect(supabaseSource).toContain('throw new CompassPausedError()');
    expect(supabaseSource).not.toContain('payload?.error');
  });
});

describe('CompassPanel withheld-question presentation', () => {
  it('asks the worker to reword or use a suggested question, not that Guide is unavailable', () => {
    expect(COMPASS_QUESTION_WITHHELD_MESSAGE).not.toBe(UNAVAILABLE);
    expect(COMPASS_QUESTION_WITHHELD_MESSAGE).toMatch(/suggested questions/);
    expect(COMPASS_QUESTION_WITHHELD_MESSAGE).toMatch(/committee/);
    expect(compassSource).toContain('} else if (isCompassQuestionWithheldError(nextError)) {');
    expect(compassSource).toContain('const withheldMessage = compassQuestionWithheldMessage(nextError.reasons);');
    expect(compassSource).toContain('{compassErrorLabel(error, catalogLabel)}</Text>');
    expect(compassSource).not.toContain('catalogLabel(error)');
    expect(compassSource).toContain('setError(withheldMessage);');
    const catchStart = compassSource.indexOf('} catch (nextError) {');
    const catchBody = compassSource.slice(catchStart, compassSource.indexOf('} finally {', catchStart));
    expect(catchBody.indexOf('isCompassQuestionWithheldError')).toBeLessThan(catchBody.lastIndexOf(UNANSWERED));
  });
});

describe('CompassPanel rate-limit presentation', () => {
  it('shows distinct hourly-limit copy for role and shared refusals', () => {
    expect(ROLE_LIMIT).not.toBe(SHARED_LIMIT);
    expect(ROLE_LIMIT).not.toBe(UNAVAILABLE);
    expect(ROLE_LIMIT).not.toBe(PAUSED);
    expect(SHARED_LIMIT).not.toBe(UNAVAILABLE);
    expect(SHARED_LIMIT).not.toBe(PAUSED);
    expect(ROLE_LIMIT).toMatch(/hourly Guide question limit/i);
    expect(ROLE_LIMIT).toMatch(/hour rolls over/);
    expect(SHARED_LIMIT).toMatch(/shared hourly limit/i);
    expect(SHARED_LIMIT).toMatch(/hour rolls over/);
  });

  it('maps each rate-limit error onto that copy without pausing or locking the composer', () => {
    expect(compassSource).toContain('} else if (isCompassRateLimitError(nextError)) {');
    expect(compassSource).toContain('setPaused(false);');
    expect(compassSource).toContain('const rateLimitMessage = compassRateLimitMessage(nextError.scope);');
    expect(compassSource).toContain('setError(rateLimitMessage);');
    expect(compassSource).toContain("const pauseMessage = 'The Guide is paused by your organization’s Admin or by Union Ground.';");
    expect(compassSource).toContain("const unavailableMessage = 'The Guide couldn’t answer right now. Try again shortly.';");
    expect(compassSource).not.toContain('nextError.message');
    // Composer availability still follows paused / history / pending-save only.
    expect(compassSource).toContain('editable={historyReady && !paused && pendingSave === null}');
    expect(compassSource).toContain('disabled={!historyReady || paused || pendingSave !== null}');
    expect(compassSource).toContain('if (!trimmed || busy || !historyReady || paused || pendingSave) return;');
  });

  it('does not treat a rate-limit refusal as the paused or generic-unavailable state', () => {
    const catchStart = compassSource.indexOf('} catch (nextError) {');
    const catchEnd = compassSource.indexOf('} finally {', catchStart);
    const catchBody = compassSource.slice(catchStart, catchEnd);
    expect(catchBody).toContain('isCompassPausedError(nextError)');
    expect(catchBody).toContain('isCompassRateLimitError(nextError)');
    expect(catchBody).toContain('setPaused(true);');
    expect(catchBody).toContain('setPaused(false);');
    expect(catchBody.indexOf('isCompassPausedError')).toBeLessThan(catchBody.indexOf('isCompassRateLimitError'));
    expect(catchBody.indexOf('isCompassRateLimitError')).toBeLessThan(catchBody.lastIndexOf(UNANSWERED));
  });
});

// #13633: the demo answers. The SAMPLE build has no card
// of its own; a failed answer there takes the same honest refusal a member
// sees, and the header never names the demo.
describe('CompassPanel in the demo', () => {
  const panel = () => readFileSync(fileURLToPath(new URL('../components/CompassPanel.tsx', import.meta.url)), 'utf8');

  it('keeps no demo-only refusal state, card or header', () => {
    const source = panel();
    expect(source).not.toMatch(/demoUnavailable|demoRefused|COMPASS_DEMO_/);
    expect(source).toContain('const compassReady = historyReady && !paused && pendingSave === null && !busy;');
    const refusal = source.slice(source.indexOf('isCompassQuestionWithheldError(nextError)'), source.indexOf('} finally {', source.indexOf('isCompassQuestionWithheldError(nextError)')));
    expect(refusal).toMatch(/\} else \{\s*const unavailableMessage = 'The Guide couldn’t answer right now\. Try again shortly\.';\s*setError\(unavailableMessage\);\s*\/\/[^\n]*\n\s*if \(Platform\.OS === 'ios'\) queueAnnouncement\(catalogLabel\(unavailableMessage\)\);/);
  });
});
