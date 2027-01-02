import { useEffect, useRef } from 'react';
import type { FormWords } from '../lib/formWords';
import type { Held } from '../lib/retainedDraft';
import { defineRetainedSurface, resumeDraftReadsConfirmed, retainedDraftKey, retainedWordsWait, retireRetainedDraft, type ResumeScopeKind, type RetainedSurface } from '../lib/resumeDraftHolder';
import { useApp } from '../state/AppProvider';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import type { CaseOutcome, StaffCaseStatus, ContactDirection, ContactParty, ContactType } from '../services/coordinatorCaseWrites';

// #9240 pull request E (design R-9240D, row E): the case cards' unsent text
// waits in memory through a session check for the same person in the same
// place, hat and roles, keyed by the case. The case screen keys each card on
// its route-authorization generation (app/issue/[id].tsx, the R-9228 boundary),
// so a card always remounts and reads afresh; only the typed value waits here.
//
// Scope: organization, so a chapterless coordinator keeps a draft too. Any
// confirmed chapter or organization change, another account, another role or
// hat, sign-out and an MFA challenge still clear every entry (the holder).
export const CASE_DRAFT_SCOPE: ResumeScopeKind = 'organization';

// A keyed write's retry key, held with the text it was made for: a retry of
// the same payload after a lost reply reuses it, as before, also after the
// card remounted.
export type CaseRetry = { key: string; payload: string } | null;

// `known`: the notes on the case before this one was first sent. It waits with
// the draft, so a card drawn again after a session check can still tell the
// new note from an older one with the same words (#15893).
export type CaseNoteDraft = { body: string; known?: readonly string[] };
// #14158 (AS5): what a Steward chose to share with the member. `body` is the
// message as sent, so a retry after a lost answer sends the same words.
export type MemberShareDraft = { chosen: string[]; language: 'en' | 'es' | null; body: string };
export type CoordinatorNoteDraft = { note: string; known?: readonly string[] };
// #12809 (ios-coordinator-149): type and direction start unchosen, never silently preset.
// With whom it was starts unchosen too (#15869). `key` names this one contact: set
// when it is first sent, and sent again with it after a lost answer.
export type CoordinatorContactDraft = { contactWith?: ContactParty | null; contactType: ContactType | null; direction: ContactDirection | null; contactedAt: Date | null; summary: string; key?: string };
// `from`: the date on the case when this change was first sent. It says which
// way the change went when it is looked for after a lost answer.
export type CoordinatorDeadlineDraft = { deadline: Date | null; reason: string; from?: string | null };

export const caseNoteSurface = defineRetainedSurface<Held<CaseNoteDraft>>('case-steward-note');
export const memberShareSurface = defineRetainedSurface<Held<MemberShareDraft>>('case-member-share');
export const coordinatorNoteSurface = defineRetainedSurface<Held<CoordinatorNoteDraft>>('case-coordinator-note');
export const coordinatorContactSurface = defineRetainedSurface<Held<CoordinatorContactDraft>>('case-coordinator-contact');
export const coordinatorDeadlineSurface = defineRetainedSurface<Held<CoordinatorDeadlineDraft>>('case-coordinator-deadline');

/** `over`: when the outcome was recorded that was on screen as this one was confirmed, null for none. */
export type FormalOutcomeDraft = { outcome: CaseOutcome | null; summary: string; confirmed: boolean; over: string | null };
export type StaffStatusDraft = { status: StaffCaseStatus | null; reason: string };
/** `replaces`: typed for a case that is restricted already, so it replaces the saved reason. */
export type StaffRestrictionDraft = { reason: string; replaces: boolean };
export type StaffGrantDraft = { reason: string; person: string | null };
export type FollowUpDraft = { title: string; at: Date | null };

export const formalOutcomeSurface = defineRetainedSurface<Held<FormalOutcomeDraft>>('case-formal-outcome');
export const staffStatusSurface = defineRetainedSurface<Held<StaffStatusDraft>>('case-staff-status');
export const staffRestrictionSurface = defineRetainedSurface<Held<StaffRestrictionDraft>>('case-staff-restriction');
export const staffGrantSurface = defineRetainedSurface<Held<StaffGrantDraft>>('case-staff-grant');
export const followUpSurface = defineRetainedSurface<Held<FollowUpDraft>>('case-follow-up-reminder');

const CASE_SURFACES: readonly RetainedSurface<unknown>[] = [
  caseNoteSurface, memberShareSurface,
  coordinatorNoteSurface, coordinatorContactSurface, coordinatorDeadlineSurface,
  formalOutcomeSurface, staffStatusSurface, staffRestrictionSurface, staffGrantSurface, followUpSurface,
];

// Forms whose words outlive the case screen itself (../lib/formWords.ts), each
// under its own case. Another case leaves them alone, unlike the drafts above;
// losing access to their case ends them too.
export type ContactEntry = { at: string; purpose: string; note: string };
export type ContactLogForm = {
  channel: 'phone' | 'in_person' | 'meeting' | 'email' | 'message' | 'other';
  purpose: string; note: string; linkCase: boolean;
  when: Date | null; zone: string | null; zonePicked: boolean;
  uncertain: ContactEntry | null;
  // The list did not hold it when it was read after a lost answer; it can still land.
  tried: ContactEntry | null;
  failed: { key: string; retry?: boolean } | null;
};
// An offer that failed or had no answer: the Steward it named, and why.
export type HandoffForm = { open: boolean; to: string; note: string; reminders: boolean; sentTo: string | null; failed: string };
export const contactLogSurface = defineRetainedSurface<FormWords<ContactLogForm>>('case-contact-log');
export const handoffSurface = defineRetainedSurface<FormWords<HandoffForm>>('case-handoff');
// Whether there is anything in them to lose; a sheet that is only open has nothing.
export const contactLogWritten = (form: ContactLogForm): boolean => Boolean(form.purpose.trim() || form.note.trim() || form.uncertain);
export const handoffWritten = (form: HandoffForm): boolean => Boolean(form.to || form.note.trim());
const CASE_FORMS: readonly RetainedSurface<unknown>[] = [contactLogSurface, handoffSurface];

type DraftContext = Parameters<typeof retainedDraftKey>[0];
const retire = (context: DraftContext, caseID: string, surfaces: readonly RetainedSurface<unknown>[]) => {
  for (const surface of surfaces) retireRetainedDraft(retainedDraftKey(context, surface, caseID, CASE_DRAFT_SCOPE));
};

// Whether a form of this case holds something that was not saved, for
// useWordsDropped (../lib/rolesHeld.ts). A shared demo visit names its own forms.
export function caseWordsWait(caseID: string): boolean {
  const ofCase = (item: string) => item === caseID || item.startsWith(`${caseID}@`);
  return CASE_SURFACES.some((surface) => retainedWordsWait(surface, ofCase))
    || retainedWordsWait(contactLogSurface, (item, kept) => ofCase(item) && contactLogWritten(kept.form))
    || retainedWordsWait(handoffSurface, (item, kept) => ofCase(item) && handoffWritten(kept.form));
}

// Loss of access to one case retires every held draft and attempt for it:
// the steward's assignment read answering that the case is not theirs, or a
// card's own case read refused (refused, or the case no longer visible).
export function retireCaseDrafts(context: DraftContext, caseID: string): void {
  retire(context, caseID, [...CASE_SURFACES, ...CASE_FORMS]);
}

// A card's own case read that shows the case is no longer this person's to
// work: a permission refusal, or the case no longer visible. Two-step
// verification and password step-up are the provider's (an MFA challenge
// retires everything there); a lost or failed read keeps the draft concealed.
export function caseAccessLost(reason: string): boolean {
  return reason === 'refused' || reason === 'notFound';
}

// One case at a time (#9440): a case card shown for another case, in
// a confirmed scope, retires everything held for the case before it, so
// leaving a case for another and coming back starts blank. A session check,
// or the case list and back to the same case, keeps it.
let heldCase: { person: string; caseID: string } | null = null;
export function useCaseDraftOwner(caseID: string): void {
  const app = useApp();
  const context = useRef(app);
  context.current = app;
  const person = app.mode === 'authenticated' && resumeDraftReadsConfirmed(app) ? app.session?.user.id ?? null : null;
  useEffect(() => {
    if (!person) return;
    if (heldCase && heldCase.person === person && heldCase.caseID !== caseID) retire(context.current, heldCase.caseID, CASE_SURFACES);
    heldCase = { person, caseID };
  }, [person, caseID]);
}

// Whether an unkeyed case write that failed is known not to have been saved
// (#9440): only the
// WriterSessionChanged object the session writer itself throws before it
// sends anything (src/lib/sessionBoundWriter.js), never an answer that merely
// carries its 'writer_session_changed' marker, a mapped code (a bare 22023 or
// 42501) or mapped text: a gateway can answer with any of those after the
// write committed. The card checks its input before it begins an attempt, so
// the service's own checks never refuse a write in flight. Everything else
// (no answer, the 20-second deadline, any answer) may have saved: the form
// stays locked as unconfirmed, with Save again and Discard, and nothing is
// sent again on its own.
export function caseWriteRefusedBeforeSending(error: unknown): boolean {
  return error instanceof WriterSessionChanged;
}

// #9443: a pre-send refusal proves only that THIS attempt was not
// sent. A first attempt that is still unconfirmed may have committed, so a
// refused Save again keeps the lock (the holder keeps an unknown outcome
// unknown) and names the refusal beside Save again and Discard; only a
// confirmed save or Discard releases it. A refused first attempt comes back
// editable.
export const CASE_RETRY_REFUSED = 'retry-refused';
export function caseRefusalOutcome(retrying: boolean): { failed: string } {
  return { failed: retrying ? CASE_RETRY_REFUSED : 'failed' };
}
