import { defineRetainedSurface } from './resumeDraftHolder';
import type { Held } from './retainedDraft';
import type { FilingEnd, MemberCaseDraft } from '../services/memberCaseFiling';

export const memberCaseFilingSurface = defineRetainedSurface<Held<MemberCaseDraft>>('member-case-filing', { retireOnChapterSwitch: true });

// A chapter switch retires the draft and any late receipt, and leaving My cases
// takes the form off the screen. The person still needs to know that a case is
// on its way, so it is not opened twice, and how it ended. Memory only: the
// state of each filing, never its text, and only for the same person, login,
// organization and chapter. Each filing changes its own entry.
export type SentFiling = { readonly id: string; readonly state: 'sending' | FilingEnd };
const NONE: readonly SentFiling[] = [];
const sent = new Map<string, readonly SentFiling[]>();
const listeners = new Set<() => void>();
function write(owner: string, filings: readonly SentFiling[]): void {
  if (filings.length) sent.set(owner, filings);
  else if (!sent.delete(owner)) return;
  for (const listener of listeners) listener();
}
export const readSentFilings = (owner: string): readonly SentFiling[] => sent.get(owner) ?? NONE;
// A filing replaces its own line, which a retry has from its first attempt, and
// lines that said nothing was opened. What is said about other filings stays.
export function trackSentFiling(owner: string, id: string): void {
  write(owner, [...readSentFilings(owner).filter((filing) => filing.id !== id && filing.state !== 'refused'), { id, state: 'sending' }]);
}
export function endSentFiling(owner: string, id: string, state: FilingEnd): void {
  write(owner, [...readSentFilings(owner).filter((filing) => filing.id !== id), { id, state }]);
}
export function forgetSentFilings(owner: string, gone: (filing: SentFiling) => boolean): void {
  write(owner, readSentFilings(owner).filter((filing) => !gone(filing)));
}
export function subscribeSentFilings(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
