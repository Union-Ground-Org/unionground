// @vitest-environment jsdom
import { act, createElement as h, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import { attachBusinessRpcProvenance } from '../services/businessWriters';

// #12168: the server completes a quick check once. A member who answered on
// one device and presses Not now on another (or the other way round) gets the
// server's refusal that the check-in is gone. The card closes and says so,
// instead of offering a retry that could never succeed. Any other failure
// keeps the card so a failed write never looks like success.
const app = vi.hoisted(() => ({ memberLanguage: 'en' as 'en' | 'es' }));
const service = vi.hoisted(() => ({ evaluate: vi.fn(), configuration: vi.fn(), respond: vi.fn() }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: app.memberLanguage, dashboard: null, sampleHat: null }) }));
vi.mock('../lib/useBusinessWriter', () => ({ useBusinessWriter: () => 'writer', useBusinessState: useState }));
vi.mock('../lib/useBusinessDraftState', () => ({ useBusinessDraftState: useState }));
vi.mock('../lib/businessWriteContinuation', () => ({ checkBusinessContinuation: async () => 'current' }));
vi.mock('../services/contextualPulse', () => ({
  evaluateNativePulse: service.evaluate,
  loadPulseConfiguration: service.configuration,
  markNativePulseSessionUsed: () => undefined,
  nativePulseSessionUsed: () => false,
  respondNativePulse: service.respond,
}));
// The engagement model reaches the web feature switches, which resolve the
// shared core from the repository root; read the same module from the package.

import { ContextualPulseCard, useNativeContextualPulse } from './ContextualPulseCard';

function Reader() {
  const pulse = useNativeContextualPulse('rights.page', true);
  return h('div', null,
    h('button', { 'data-testid': 'scrolled', onClick: () => pulse.onScrollProgress(100) }),
    h(ContextualPulseCard, { pulse }));
}

// PostgREST's own refusal body: code, message, details and hint.
const refusal = (code: string, message: string) => attachBusinessRpcProvenance({ code, message, details: null, hint: null }, 404);

let screen: Rendered | null = null;
beforeEach(() => {
  app.memberLanguage = 'en';
  service.evaluate.mockReset();
  service.configuration.mockReset();
  service.respond.mockReset();
  service.configuration.mockResolvedValue({ switches: { 'features.engagement_voice.contextual_pulses': true } });
  service.evaluate.mockResolvedValue({ eligible: true, eventId: 'event-1', question: 'Was this guide useful?', options: ['Yes', 'No'] });
});
afterEach(async () => { await screen?.unmount(); screen = null; });

const flush = async () => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); };
async function showCheckIn() {
  screen = await render(h(Reader));
  await act(flush);
  await act(async () => { (screen!.container.querySelector('[data-testid="scrolled"]') as HTMLElement).click(); await flush(); });
  expect(screen.container.textContent).toContain('Was this guide useful?');
}
async function choose(label: string) {
  await press(getExposed(screen!.container, label));
  await act(flush);
}

describe.each<['en' | 'es', string, string, string]>([
  ['en', 'Not now', 'This quick check is no longer open.', 'Your answer could not be saved. Try again.'],
  ['es', 'Ahora no', 'Esta consulta rápida ya no está abierta.', 'No se pudo guardar tu respuesta. Vuelve a intentarlo.'],
])('a quick check already completed elsewhere (%s)', (language, notNow, closed, failed) => {
  const unconfirmed = language === 'en' ? 'We could not confirm that your choice was saved. You can choose again: it never counts twice.'
    : 'No pudimos confirmar que tu elección se guardó. Puedes elegir de nuevo: nunca cuenta dos veces.';
  const closedAfterLost = language === 'en' ? 'This quick check is no longer open. Your earlier choice may have been saved.'
    : 'Esta consulta rápida ya no está abierta. Es posible que tu elección anterior se haya guardado.';
  it.each<[string, string, boolean]>([
    ['an answer after a dismissal on another device', 'Yes', false],
    ['a dismissal after an answer on another device', notNow, true],
  ])('closes the card for %s', async (_case, label, dismiss) => {
    app.memberLanguage = language;
    service.respond.mockRejectedValue(refusal('P0002', 'not found'));
    await showCheckIn();
    await choose(label);
    expect(service.respond).toHaveBeenCalledExactlyOnceWith('writer', 'event-1', dismiss ? null : 'Yes', dismiss);
    expect(screen!.container.textContent).toContain(closed);
    // Tooling ledger 1089: "not found" also covers a deleted check-in or
    // another organization's, so the card does not say why it closed.
    expect(screen!.container.textContent).not.toMatch(/answered or dismissed|respondió o se descartó/);
    expect(screen!.container.textContent).not.toContain('Was this guide useful?');
    expect(screen!.container.textContent).not.toContain(failed);
  });

  it.each<[string, string]>([['an answer', 'Yes'], ['Not now', notNow]])('closes the card after %s of a demo visitor, which was practice (#16388)', async (_case, label) => {
    app.memberLanguage = language;
    service.respond.mockRejectedValue(attachBusinessRpcProvenance({ code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' }, 403));
    await showCheckIn();
    await choose(label);
    const words = screen!.container.textContent;
    expect(words).not.toContain('Was this guide useful?');
    expect(words).not.toContain(failed);
    expect(words).not.toMatch(/was saved|se guardó/);
  });

  it('keeps the card and offers a retry for a gateway answer that only looks like the refusal', async () => {
    app.memberLanguage = language;
    service.respond.mockRejectedValue(attachBusinessRpcProvenance({ code: 'P0002', message: 'not found' }, 502));
    await showCheckIn();
    await choose('Yes');
    expect(screen!.container.textContent).toContain('Was this guide useful?');
    // A gateway's answer does not say whether the choice was stored (#16739).
    expect(screen!.container.textContent).toContain(unconfirmed);
    expect(screen!.container.textContent).not.toContain(failed);
    expect(screen!.container.textContent).not.toContain(closed);
  });

  // UX-UNIONGROUND-WEEKLY-QUESTION-LOST-ANSWER-CALLED-NOT-SAVED-20270101 (#16739).
  it.each<[string, string]>([['an answer', 'Yes'], ['Not now', notNow]])('does not call %s unsaved when only the reply was lost, and never names the choice', async (_case, label) => {
    app.memberLanguage = language;
    service.respond.mockRejectedValueOnce(attachBusinessRpcProvenance({ code: '', message: 'TypeError: Network request failed' }, 0));
    await showCheckIn();
    await choose(label);
    expect(screen!.container.textContent).toContain('Was this guide useful?');
    expect(screen!.container.textContent).toContain(unconfirmed);
    expect(screen!.container.textContent).not.toContain(failed);
    // Stored after all: the server has closed the check-in.
    service.respond.mockRejectedValueOnce(refusal('P0002', 'not found'));
    await choose('No');
    expect(screen!.container.textContent).toBe(closedAfterLost);
  });

  it('calls a refused answer not saved, and a lost one saved once the next press is answered', async () => {
    app.memberLanguage = language;
    service.respond.mockRejectedValueOnce(attachBusinessRpcProvenance({ code: '42501', message: 'active organization membership required', details: null, hint: null }, 403));
    await showCheckIn();
    await choose('Yes');
    expect(screen!.container.textContent).toContain(failed);
    service.respond.mockRejectedValueOnce(attachBusinessRpcProvenance({ code: '', message: 'TypeError: Network request failed' }, 0));
    await choose('Yes');
    expect(screen!.container.textContent).toContain(unconfirmed);
    service.respond.mockResolvedValueOnce(undefined);
    await choose('Yes');
    expect(screen!.container.textContent).toBe(language === 'en' ? 'Thanks. Your answer was saved.' : 'Gracias. Tu respuesta se guardó.');
  });
});
