import { useSyncExternalStore } from 'react';
import { useApp } from '../state/AppProvider';
import { provesNothingSent } from './provesNothingSent';
import {
  changeRetainedDraft, holdThroughRefusal, keptThroughCheck, readRetainedDraft, readSheetWords, sheetWordsAreHeld, subscribeResumeDrafts, useRetainedDraftKey, writeSheetWords,
  type RetainedSurface, type ResumeScopeKind,
} from './resumeDraftHolder';

// A form that is left takes its own state with it, and with it the warning
// that a send was never answered: a quick task went without a word. What was
// sent waits here instead, in the draft holder, until the person's next form
// has found it, sent it again or discarded it. In memory only, for this person
// and place: a sign-out, another login, chapter or role ends it, and a late
// answer then finds nothing to change. While the account is read again they are
// hidden, unless the page they belong to stays open then (`overCheck`).

/** `sending`: the answer may still come. `unanswered`: it may have been saved, and nobody knows. */
export type UnansweredSend<T> = { id: string; sent: T; state: 'sending' | 'unanswered' };

const NONE: readonly never[] = [];
let sends = 0;

export function useUnansweredSends<T>(surface: RetainedSurface<readonly UnansweredSend<T>[]>, item: string, scope: ResumeScopeKind, { overCheck = false }: { overCheck?: boolean } = {}) {
  const key = useRetainedDraftKey(useApp(), surface, item, scope);
  const all = useSyncExternalStore(subscribeResumeDrafts, () => (overCheck ? readSheetWords(key) : readRetainedDraft(key)?.value) ?? NONE, (): readonly UnansweredSend<T>[] => NONE);
  const put = (entry: UnansweredSend<T>) => {
    if (!key) return;
    const add = (list: readonly UnansweredSend<T>[]) => (list.some((row) => row.id === entry.id)
      ? list.map((row) => (row.id === entry.id ? entry : row)) : [...list, entry]);
    // Also while the account is read again, when nothing new can be a draft: the
    // page stays usable then, and its send would leave no trace.
    if (changeRetainedDraft(key, add)) return;
    if (sheetWordsAreHeld(key)) writeSheetWords(key, [entry]);
    else if (overCheck) holdThroughRefusal(key, [entry]);
  };
  /** What is kept, also while it is out of sight: for the page that sent it to know its own send again, never to be drawn. */
  const kept = (): readonly UnansweredSend<T>[] => keptThroughCheck(key) ?? NONE;
  const forget = (id: string) => {
    if (!key) return;
    changeRetainedDraft(key, (list) => {
      const rest = list.filter((row) => row.id !== id);
      return rest.length ? rest : null;
    });
  };
  /** Notes something about a send that still waits; one that is gone stays gone. */
  const note = (id: string, patch: Partial<T>) => {
    if (key) changeRetainedDraft(key, (list) => list.map((row) => (row.id === id ? { ...row, sent: { ...row.sent, ...patch } } : row)));
  };
  /** The entry for one send; `again` is an earlier send of it that got no answer. */
  const entryFor = (sent: T, again: UnansweredSend<T> | null = null): UnansweredSend<T> => {
    sends += 1;
    return { id: again?.id ?? String(sends), sent, state: 'unanswered' };
  };
  /**
   * Keeps `entry` until the answer of `work` is known, also after the form was
   * left. A refusal says nothing about `again`, which then goes on waiting.
   * `judge` names a form's own refusals, and what an answer that is not a yes means.
   * `judge.refused` says what stays of a refused send; without it nothing does.
   */
  const during = async <R>(entry: UnansweredSend<T>, work: () => Promise<R>, judge: { error?: (error: unknown) => boolean; answer?: (answer: R) => 'saved' | 'refused' | 'unanswered'; refused?: (error: unknown) => T | null } = {}, again: UnansweredSend<T> | null = null): Promise<R> => {
    put({ ...entry, state: 'sending' });
    const settle = (outcome: 'saved' | 'refused' | 'unanswered', kept: T | null = null) => {
      const left = outcome === 'saved' ? null : outcome === 'refused' ? again ?? (kept && { ...entry, sent: kept }) : entry;
      // Only what still waits is changed: the login or chapter may have ended.
      if (!left) forget(entry.id);
      else if (key) changeRetainedDraft(key, (list) => list.map((row) => (row.id === entry.id ? left : row)));
    };
    try {
      const answer = await work();
      settle(judge.answer?.(answer) ?? 'saved');
      return answer;
    } catch (error) {
      if (provesNothingSent(error, judge.error)) settle('refused', judge.refused?.(error));
      else settle('unanswered');
      throw error;
    }
  };
  return { sending: all.filter((row) => row.state === 'sending'), unanswered: all.filter((row) => row.state === 'unanswered'), kept, entryFor, during, keep: put, note, forget };
}
