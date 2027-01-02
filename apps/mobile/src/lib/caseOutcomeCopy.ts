// The recorded case outcome on the native case screen (#7195). Kept inside
// apps/mobile so the screen reaches no shared catalogue bytes; the web words
// live in src/lib/i18n/caseOutcome.js.
export const CASE_OUTCOME_TITLE = 'How your issue ended';
export const CASE_OUTCOME_TITLE_ES = 'Cómo terminó tu asunto';

export type CaseOutcomeLanguage = 'en' | 'es';

type OutcomeKind = 'upheld' | 'settled' | 'withdrawn' | 'denied' | 'other';
const OUTCOME_LABELS: Readonly<Record<CaseOutcomeLanguage, Readonly<Record<OutcomeKind, string>>>> = Object.freeze({
  en: Object.freeze({
    upheld: 'Upheld',
    settled: 'Settled',
    withdrawn: 'Withdrawn',
    denied: 'Denied',
    other: 'Other',
  }),
  es: Object.freeze({
    upheld: 'Sostenido',
    settled: 'Acuerdo',
    withdrawn: 'Retirado',
    denied: 'Denegado',
    other: 'Otro',
  }),
});

const OUTCOME_KINDS: readonly OutcomeKind[] = ['upheld', 'settled', 'withdrawn', 'denied', 'other'];

export function caseOutcomeTitle(language: CaseOutcomeLanguage = 'en'): string {
  return language === 'es' ? CASE_OUTCOME_TITLE_ES : CASE_OUTCOME_TITLE;
}

// An unknown value reads as Other rather than a raw key.
export function caseOutcomeLabel(outcome: string, language: CaseOutcomeLanguage = 'en'): string {
  const table = OUTCOME_LABELS[language === 'es' ? 'es' : 'en'];
  return table[OUTCOME_KINDS.find((kind) => kind === outcome) ?? 'other'];
}

export function caseOutcomeRecordedLine(date: string, language: CaseOutcomeLanguage = 'en'): string {
  return language === 'es' ? `Registrado el ${date}` : `Recorded ${date}`;
}

// Only a resolved case shows its outcome: reopening keeps the earlier outcome
// row, which is not how an active case ended.
export function shownCaseOutcome<T>(status: string, outcome: T | null | undefined): T | null {
  return status.toLowerCase() === 'resolved' && outcome ? outcome : null;
}
