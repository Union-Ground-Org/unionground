import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { useApp } from '../state/AppProvider';
import type { NativeUiKey } from './nativeUiCopy';
import { useOutcomeAnnouncement } from './outcomeAnnouncement';
import { resumeDraftOwnerFacts, type ResumeDraftOwner } from './resumeDraftOwnership';
import { useLoginID } from './useBusinessWriter';
import { useNativeUi } from './useNativeUi';
import { useRequestGeneration } from './useRequestGeneration';

/**
 * What may be said aloud about something a person saved or sent: a sentence of
 * the app's own catalog with nothing to fill in. A sentence handed to VoiceOver
 * cannot be taken back when the phone locks or changes hands, so no note, name,
 * number, case or union is ever part of it. Those stay on the page.
 */
export type PlainSentence = NativeUiKey extends infer Key ? Key extends `${string}{${string}` ? never : Key : never;

type Hands = { owner: ResumeDraftOwner; login: string | null; roles: string };
/** Draws an outcome and has it said, or does neither. Tells which. */
export type Answer = (outcome: PlainSentence, draw: () => void) => boolean;

// Whose hands the phone is in, since which sign-in, and in which role. A
// workspace has no name without a chapter (resumeDraftScopeOf), so an Admin of
// the organization alone is named by the organization and each kind of role. A
// check of the same person's sign-in is no change, unless its read of the roles
// is in and names others while the rest is still being read.
function useHands(): string {
  const app = useApp();
  const login = useLoginID();
  const previous = useRef<Hands | null>(null);
  const before = previous.current;
  const facts = resumeDraftOwnerFacts(app, before?.owner ?? null);
  const sorted = (roles: readonly string[] = []) => [...roles].sort();
  const roles = JSON.stringify([sorted(app.authorizedRoles), sorted(app.chapterRoles), sorted(app.organizationRoles), app.chosenStaffRole ?? null]);
  const rolesRead = facts.person !== null && app.mode !== 'booting' && app.resumeDraftReads?.staff === true;
  const checking = facts.checkingSamePerson && !facts.knownScopeChange && (login === null || login === before?.login);
  const hands: Hands = before && checking ? { ...before, roles: rolesRead ? roles : before.roles } : { owner: facts, login, roles };
  useLayoutEffect(() => { previous.current = hands; });
  return JSON.stringify([hands.owner.person, hands.login, hands.owner.organization, hands.owner.chapter, hands.roles]);
}

/**
 * Says the result of something a person just saved or sent, once, on both
 * systems, while the page that draws it is in front.
 *
 * `shown` names the outcome the form draws now: null while it draws none. Draw
 * and say it from this one key, so both are in the language shown by then. A
 * page may draw more (a limit, a time, a note); only the key is said.
 *
 *   const press = useSpokenResult(shown);
 *   const answer = press();                               // when the person presses
 *   answer('Saved.', () => { setOutcome('Saved.'); });    // when the answer comes
 *
 * A press belongs to the person, sign-in and role that made it, and to
 * `subject` (the case or list it is about, where a form can change that). A new
 * press retires the one before it. The answer of an older press, or of other
 * hands, is neither drawn nor said, so set what the form draws of it only in
 * `draw`. Only the sentence the press was answered with is said: another one,
 * drawn some other way, is not. What waits is dropped when the hands change,
 * also when that is over again.
 *
 * Call it in the form itself, never in a piece the keyboard dock draws anew,
 * and give the result no live region.
 */
export function useSpokenResult(shown: PlainSentence | null, subject: string | null = null): () => Answer {
  const { t } = useNativeUi();
  // A change of hands and back is a new lane.
  const lane = useRequestGeneration(JSON.stringify([useHands(), subject]));
  const laneNow = useRef<object>(lane);
  useLayoutEffect(() => { laneNow.current = lane; }, [lane]);
  const presses = useRef(0);
  const [answered, setAnswered] = useState<{ press: number; lane: object; outcome: PlainSentence } | null>(null);
  const said = answered !== null && answered.lane === lane && answered.outcome === shown;
  // One press may have two outcomes (saved, then not read again): each once.
  useOutcomeAnnouncement(said ? t(answered.outcome) : null, said ? `${answered.press}:${answered.outcome}` : 'none');
  return useCallback(() => {
    const press = ++presses.current;
    setAnswered(null);
    return (outcome, draw) => {
      if (press !== presses.current || laneNow.current !== lane) return false;
      draw();
      setAnswered({ press, lane, outcome });
      return true;
    };
  }, [lane]);
}
