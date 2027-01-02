// REQ-UNIONGROUND-PAY-PRACTICE-RIGHTS-CARDS-20261214 (#14373): native loader
// and search helper for the shared "Pay and proof" rights cards in
// data/reference/labor-rights/pay-practice-cards.json.

import { inBuildName } from './brand';

export const PAY_PRACTICE_CARDS_SWITCH = 'features.rights.pay_practice_cards';
const SCHEMA = 'union-ground/pay-practice-rights-cards/v1';

export type BilingualText = { en: string; es: string };
export type BilingualList = { en: string[]; es: string[] };

export type PayPracticeCardRecord = {
  id: string;
  title: BilingualText;
  what_it_is: BilingualText;
  signs: BilingualList;
  record_now: BilingualList;
  filing_window: {
    federal: BilingualText;
    state_and_contract: BilingualText;
  };
  next_steps: {
    tell_steward: BilingualText;
    start_case: BilingualText;
  };
  provenance: {
    provenance_id: string;
    derived_from?: string[];
  };
};

export type PayPracticeDeck = {
  schema: string;
  as_of: string;
  disclaimer: BilingualText;
  cards: PayPracticeCardRecord[];
  sources: Map<string, unknown>;
};

export type PayPracticeCardView = {
  id: string;
  title: string;
  whatItIs: string;
  signs: string[];
  recordNow: string[];
  federalWindow: string;
  stateWindow: string;
  tellSteward: string;
  startCase: string;
  sources: unknown[];
  searchText: string;
};

const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export async function loadPayPracticeDeck(): Promise<PayPracticeDeck> {
  const { default: file } = await import('../../../../data/reference/labor-rights/pay-practice-cards.json');
  if (file?.schema !== SCHEMA || !Array.isArray(file?.cards) || !file.cards.length || !Array.isArray(file?.source_records)) {
    throw new Error('pay practice rights cards refused: unexpected file shape');
  }
  const sources = new Map<string, unknown>(
    file.source_records.map((row) => [row.provenance.provenance_id, row.provenance]),
  );
  return {
    schema: file.schema,
    as_of: file.as_of,
    disclaimer: file.disclaimer,
    // The next step says where to start an issue: in this app, by its name.
    cards: file.cards.map((card) => ({
      ...card,
      next_steps: { ...card.next_steps, start_case: { en: inBuildName(card.next_steps.start_case.en), es: inBuildName(card.next_steps.start_case.es) } },
    })),
    sources,
  };
}

export function localizePayPracticeCards(deck: PayPracticeDeck, language: 'en' | 'es'): PayPracticeCardView[] {
  return deck.cards.map((card) => {
    const derived = card.provenance?.derived_from ?? [];
    // All inputs must resolve; an empty array tells the screen to render one
    // missing-source line without a "Sources" heading, matching the web view.
    const resolved = derived.length > 0 && derived.every((id) => deck.sources.has(id))
      ? derived.map((id) => deck.sources.get(id))
      : [];
    const title = card.title[language];
    const whatItIs = card.what_it_is[language];
    const signs = card.signs[language];
    const recordNow = card.record_now[language];
    const federalWindow = card.filing_window.federal[language];
    const stateWindow = card.filing_window.state_and_contract[language];
    const tellSteward = card.next_steps.tell_steward[language];
    const startCase = card.next_steps.start_case[language];
    return {
      id: card.id,
      title,
      whatItIs,
      signs,
      recordNow,
      federalWindow,
      stateWindow,
      tellSteward,
      startCase,
      sources: resolved,
      searchText: fold([card.title.en, card.title.es, whatItIs, ...signs, ...recordNow].join(' ')),
    };
  });
}

export function payPracticeCardMatches(card: PayPracticeCardView, query: string): boolean {
  const needle = fold(query.trim());
  return !needle || card.searchText.includes(needle);
}
