// @vitest-environment jsdom
// REQ-UNIONGROUND-PAY-PRACTICE-RIGHTS-CARDS-20261214 (#14373): native "Pay and
// proof" sheet on iOS and Android in English and Spanish, hidden while
// features.rights.pay_practice_cards is held/off.
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, press, render, setPlatform, type as typeInto, type Rendered } from '../testing/reactNativeStandIn';
import { loadPayPracticeDeck, PAY_PRACTICE_CARDS_SWITCH } from '../lib/payPracticeRights';

const state = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', enabled: false }));
const router = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({ useRouter: () => router }));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? h('div', { role: 'dialog' }, children) : null),
}));
vi.mock('../components/SourceLine', () => ({
  SourceLine: ({ provenance }: { provenance: unknown }) => h('span', null, provenance ? 'source-present' : 'source-missing'),
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ border: '#888888', card: '#ffffff', muted: '#eeeeee' }) }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: state.language }) }));
vi.mock('../services/memberSwitches', () => ({
  useMemberOrganizationSwitchRead: (key: string) => (key === PAY_PRACTICE_CARDS_SWITCH ? state.enabled : false),
}));

import { PayPracticeRights } from './PayPracticeRights';

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  setPlatform('ios');
  router.push.mockReset();
  vi.restoreAllMocks();
});

const names = () => exposedNames(screen!.container);
const named = (label: string) => Array.from(screen!.container.querySelectorAll<HTMLElement>('[aria-label]')).find((e) => e.getAttribute('aria-label') === label)!;

describe.each(['ios', 'android'] as const)('PayPracticeRights on %s', (platform) => {
  it('renders nothing while features.rights.pay_practice_cards is held or off', async () => {
    setPlatform(platform);
    state.language = 'en';
    state.enabled = false;
    screen = await render(h(PayPracticeRights));
    expect(screen.container.textContent).toBe('');
  });

  it.each([
    ['en', 'Open Pay and proof', 'algorithmic', 'Algorithmic pay (app-set pay)', 'Tell a committee member', 'Start an issue', 'not legal advice'],
    ['es', 'Abrir Pago y pruebas', 'algoritmico', 'Pago algorítmico (pago fijado por una aplicación)', 'Avisa al comité', 'Inicia un asunto', 'no asesoría legal'],
  ] as const)('opens the sheet, searches, renders sources and routes next steps in %s', async (language, openLabel, query, cardTitle, tellLabel, caseLabel, disclaimer) => {
    setPlatform(platform);
    state.language = language;
    state.enabled = true;
    screen = await render(h(PayPracticeRights));

    await act(async () => {
      await press(named(openLabel));
      await loadPayPracticeDeck();
    });
    expect(screen.container.textContent).toContain(disclaimer);

    await typeInto(screen.container.querySelector('input')!, query);
    expect(names()).toContain(cardTitle);
    await press(named(cardTitle));

    expect(screen.container.textContent).toContain('source-present');
    expect(screen.container.textContent).not.toContain('source-missing');
    expect(screen.container.textContent).toContain(disclaimer);

    await press(named(tellLabel));
    expect(router.push).toHaveBeenCalledExactlyOnceWith('/messages');

    // Reopen and follow Start a case.
    await act(async () => {
      await press(named(openLabel));
    });
    await press(named(cardTitle));
    await press(named(caseLabel));
    expect(router.push).toHaveBeenLastCalledWith('/feature/cases');
  });

  it('hides Tell a committee member and shows the fallback note when no committee member can receive messages', async () => {
    setPlatform(platform);
    state.language = 'en';
    state.enabled = true;
    screen = await render(h(PayPracticeRights, { noSteward: true }));

    await act(async () => {
      await press(named('Open Pay and proof'));
      await loadPayPracticeDeck();
    });
    await press(named('Wage theft (unpaid wages)'));

    expect(names()).not.toContain('Tell a committee member');
    expect(screen.container.textContent).toContain('No committee member is currently able to receive messages for your campaign.');
    await press(named('Start an issue'));
    expect(router.push).toHaveBeenCalledExactlyOnceWith('/feature/cases');
  });

  it('shows a failure notice and retries when deck loading fails', async () => {
    setPlatform(platform);
    state.language = 'en';
    state.enabled = true;
    const realDeck = await loadPayPracticeDeck();
    const loadDeck = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(realDeck);
    screen = await render(h(PayPracticeRights, { loadDeck }));

    await act(async () => {
      await press(named('Open Pay and proof'));
    });
    expect(screen.container.textContent).toContain('Pay and proof guides could not be loaded.');

    await act(async () => {
      await press(named('Try again'));
    });
    expect(names()).toContain('Wage theft (unpaid wages)');
    expect(loadDeck).toHaveBeenCalledTimes(2);
  });

  it('renders the missing-source line once without a Sources heading when derived_from is unresolved', async () => {
    setPlatform(platform);
    state.language = 'en';
    state.enabled = true;
    const realDeck = await loadPayPracticeDeck();
    const brokenDeck = {
      ...realDeck,
      cards: [{
        ...realDeck.cards[0]!,
        provenance: { provenance_id: 'prov-broken', derived_from: ['prov-missing-source'] },
      }],
    };
    screen = await render(h(PayPracticeRights, { loadDeck: async () => brokenDeck }));

    await act(async () => {
      await press(named('Open Pay and proof'));
    });
    await press(named('Wage theft (unpaid wages)'));

    expect(screen.container.textContent).toContain('source-missing');
    expect(screen.container.textContent).not.toContain('Sources');
    expect(screen.container.textContent?.match(/source-missing/g)).toHaveLength(1);
  });
});
