// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, render, type Rendered } from '../testing/reactNativeStandIn';
import type { NativeContextualPulse } from './ContextualPulseCard';

// #10230: the member's quick check card kept its own words in English on a
// phone set to Spanish. The question itself comes from the server.
const app = vi.hoisted(() => ({ memberLanguage: 'en' as 'en' | 'es' }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: app.memberLanguage, dashboard: null }) }));
vi.mock('../services/contextualPulse', () => ({}));
vi.mock('../lib/useBusinessWriter', () => ({}));

import { ContextualPulseCard } from './ContextualPulseCard';

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; app.memberLanguage = 'en'; });

const pulse = (state: NativeContextualPulse['state'], prompt: NativeContextualPulse['prompt']): NativeContextualPulse => ({
  prompt, state, busy: false, onScrollProgress: () => undefined, respond: async () => undefined,
});
const question = { eventId: 'event-1', question: 'Was this guide useful?', options: ['Yes', 'No'] };

describe.each<['en' | 'es', Record<'kicker' | 'later' | 'failed' | 'saved' | 'dismissed', string>]>([
  ['en', { kicker: 'Quick check-in', later: 'Not now', failed: 'Your answer could not be saved. Try again.', saved: 'Thanks. Your answer was saved.', dismissed: 'Quick check dismissed.' }],
  ['es', { kicker: 'Consulta rápida', later: 'Ahora no', failed: 'No se pudo guardar tu respuesta. Vuelve a intentarlo.', saved: 'Gracias. Tu respuesta se guardó.', dismissed: 'Consulta rápida descartada.' }],
])('the quick check card in %s', (language, words) => {
  it('shows its kicker, its Not now control and a failed save in the worker language', async () => {
    app.memberLanguage = language;
    screen = await render(h(ContextualPulseCard, { pulse: pulse('failed', question) }));
    const text = screen.container.textContent ?? '';
    expect(text).toContain(words.kicker);
    expect(getExposed(screen.container, words.later)).toBeTruthy();
    expect(text).toContain(words.failed);
    expect(text).toContain('Was this guide useful?');
  });

  it.each<'saved' | 'dismissed'>(['saved', 'dismissed'])('says the answer was %s in the worker language', async (state) => {
    app.memberLanguage = language;
    screen = await render(h(ContextualPulseCard, { pulse: pulse(state, null) }));
    expect(screen.container.textContent).toBe(words[state]);
  });
});
