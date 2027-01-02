import { CoordinatorStaffCaseTools } from './CoordinatorStaffCaseTools';
import { useBusinessWriter, useBusinessState, useBusinessRequests, useBusinessSubjectState } from '../lib/useBusinessWriter';
import { checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { DateTimeField } from '../components/DateTimeField';
import { LengthCounter } from '../components/LengthCounter';
import { DockedActions } from '../components/KeyboardActionDock';
import { useKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { Text, TextInput } from '../components/Text';
import { Body, Button, Card, Heading, Notice } from '../components/ui';
import { useNativeUi } from '../lib/useNativeUi';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { deviceCalendarDay, parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { useRetainedDraft, type RetainedAttempt } from '../lib/retainedDraft';
import { withReadDeadline } from '../lib/readDeadline';
import { lookForSaved } from '../lib/unansweredWrite';
import {
  CASE_DRAFT_SCOPE, CASE_RETRY_REFUSED, caseRefusalOutcome, caseWriteRefusedBeforeSending, coordinatorContactSurface, coordinatorDeadlineSurface, coordinatorNoteSurface, useCaseDraftOwner,
  type CoordinatorContactDraft, type CoordinatorDeadlineDraft, type CoordinatorNoteDraft,
} from './caseRetainedDrafts';
import { caseNoteUnconfirmedKey, type CaseNoteFinder, type CaseNoteLooked } from '../lib/caseNoteLookup';
import type { MemberCaseDetail } from '../models/member';
import {
  CHANGE_REASON_MAX,
  CONTACT_DIRECTIONS,
  CONTACT_PARTIES,
  CONTACT_SUMMARY_MAX,
  CONTACT_TYPES,
  COORDINATOR_NOTE_MAX,
  CoordinatorWriteError,
  addCoordinatorCaseNote,
  calendarDay,
  caseDeadlineChangeProblem,
  coordinatorContactProblem,
  coordinatorNoteProblem,
  changeCaseDeadline,
  deadlineMovesEarlier,
  findOwnCaseContact,
  findOwnDeadlineChange,
  logCoordinatorCaseContact,
  readCaseDeadline,
  type ContactDirection,
  type ContactParty,
  type ContactType,
  type CoordinatorWriteFailure,
} from '../services/coordinatorCaseWrites';
import { nativeRandomUUID } from '../services/nativeRandomUUID';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { zoneForGroup } from '../../../../src/lib/groupTimeZoneModel.js';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { pickedInstant, typingClock } from '../lib/dateTimeChoice';
import { GroupClockNote, useGroupClockReason } from './GroupClockNote';

type Saved = 'note' | 'contact' | 'deadline';
// refreshing: saved, the case is being read again; saved: the reread shows it;
// stale: saved, but the reread failed (as the other case cards). The case
// screen's onChanged first writes the updated_case access-history entry
// (#9120) and shows its own notice when that entry could not be logged.
// #16114: an entry found after its answer was lost, named in the message.
type Found = { saved: 'contact'; type: string; contactedAt: string } | { saved: 'deadline'; day: string };
type Status = { kind: 'ready' }
  | { kind: 'deadlineMissing' }
  | { kind: 'refreshing' | 'saved' | 'stale'; saved: Saved }
  | { kind: 'failed'; reason: CoordinatorWriteFailure };

// BUG-UG-NATIVE-IOS-STEWARD-CANNOT-WORK-AN-ASSIGNED-CASE-20261117
// (#9091), part 4: the coordinator's case writes on the phone, the twin of the
// website's coordinator case panel: Add case note, Log contact and a later
// case deadline with a reason for the change.
// onRefresh only rereads: the Refresh retry after a saved write uses it, so
// the write's updated_case entry is written once (review R-9239 rule).
//
// #9240 pull request E: the note, the contact (type, direction, time,
// summary) and the new deadline with its reason wait in memory through a
// session check (caseRetainedDrafts.ts). The case screen mounts this card only
// on a case it holds; the card shows held text from its first settled render
// on, never on the render that mounted it. A refused deadlines or steps read
// on the same case retires everything held for it. A write in flight keeps its
// form locked and settles after an unmount: saved, it is gone; refused, it
// All three are new rows or changes, and only the contact has a key (#15869), which
// a database before 20261221067259 does not take, so a write that may have gone
// through (no answer, or any answer, whatever code or text it carries) is never
// sent again on its own. A contact or a deadline change is looked for on the
// case (#16114): one that is there is saved and named. Otherwise it stays locked
// as unconfirmed, with Save again, which looks once more before it sends, and
// Discard; only the session writer's own refusal before
// sending returns it as editable text (caseWriteRefusedBeforeSending). Each
// form's input is checked before an attempt begins. Leaving the
// case for another discards what it holds.
const EMPTY_NOTE: CoordinatorNoteDraft = { note: '' };
const EMPTY_CONTACT: CoordinatorContactDraft = { contactWith: null, contactType: null, direction: null, contactedAt: null, summary: '' };
const EMPTY_DEADLINE: CoordinatorDeadlineDraft = { deadline: null, reason: '' };

// A contact is in the past: in the first pass of a repeated hour the second one
// is still to come, so the time that was picked stands.
function contactInstant(picked: Date, zone: string): Date | null {
  const later = pickedInstant(picked, zone);
  return later && later.getTime() > Date.now() ? picked : later;
}

export function CoordinatorCaseWritesCard({ caseID, chapterID = null, currentDeadline, onChanged, onRefresh, finder, staffTools = true }: {
  caseID: string;
  /** The case's chapter: a contact is typed on its clock, as on the website (#9446). */
  chapterID?: string | null;
  currentDeadline: string | null;
  onChanged: () => Promise<MemberCaseDetail | null>;
  onRefresh: () => Promise<MemberCaseDetail | null>;
  /** As on the Steward's note card: finds a note whose answer was lost. */
  finder?: CaseNoteFinder;
  /** The case screen draws the outcome, status and access tools under its Tools section instead. */
  staffTools?: boolean;
}) {
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, caseID);
  const { t, language, locale, regionalFormats } = useNativeUi();
  const theme = useTheme();
  const [clockAttempt, setClockAttempt] = useState(0);
  const { viewerZone, resolvedViewerZone, zones, clockReading } = useSessionViewerTimeZone(clockAttempt);
  // Null until the group clock is read: no time is typed on a guess.
  const contactZone: string | null = resolvedViewerZone ? typingClock(zoneForGroup(zones, { chapterId: chapterID })) : null;
  const clockReason = useGroupClockReason(clockReading);
  const [busy, setBusy] = useBusinessState(false);
  const [writing] = useBusinessState(() => ({ current: false }));
  const [status, setStatus] = useBusinessSubjectState<Status>(caseID, { kind: 'ready' });
  const [settled, setSettled] = useState(false);
  useEffect(() => { setSettled(true); }, []);
  const notes = useRetainedDraft<CoordinatorNoteDraft>({ surface: coordinatorNoteSurface, item: caseID, empty: EMPTY_NOTE, fresh: settled, scope: CASE_DRAFT_SCOPE });
  const contact = useRetainedDraft<CoordinatorContactDraft>({ surface: coordinatorContactSurface, item: caseID, empty: EMPTY_CONTACT, fresh: settled, scope: CASE_DRAFT_SCOPE });
  const { note } = notes.value;
  const noteHint = t('Enter a note of up to {count} characters. Extra pasted text is cut.', { count: COORDINATOR_NOTE_MAX });
  const { contactWith, contactType, direction, contactedAt, summary } = contact.value;
  useCaseDraftOwner(caseID);
  // Locked: sending, or unconfirmed (Save again and Discard only).
  const noteLocked = notes.pending !== false;
  const contactLocked = contact.pending !== false;
  const [unconfirmed, setUnconfirmed] = useBusinessSubjectState<Saved | null>(caseID, null);
  // The Steward's note card asks the same way after a lost answer.
  const [noteLooked, setNoteLooked] = useBusinessSubjectState<CaseNoteLooked>(caseID, null);
  // What the last look for an unconfirmed contact or deadline change found; a
  // new object for each look, so the same words after another press are spoken again.
  const [looked, setLooked] = useBusinessSubjectState<Partial<Record<Saved, { result: 'absent' | 'unread' }>>>(caseID, {});
  const [found, setFound] = useBusinessSubjectState<Found | null>(caseID, null);
  const [acceptedDeadline, setAcceptedDeadline] = useBusinessSubjectState<{ from: string | null; value: string | null } | null>(caseID, null);
  const baselineDeadline = acceptedDeadline?.from === currentDeadline ? acceptedDeadline.value : currentDeadline;
  // The new day was chosen over the date on the case: that one is its basis.
  const change = useRetainedDraft<CoordinatorDeadlineDraft>({ surface: coordinatorDeadlineSurface, item: caseID, empty: EMPTY_DEADLINE, fresh: settled, scope: CASE_DRAFT_SCOPE, basis: baselineDeadline ?? '' });
  const { deadline, reason } = change.value;
  const deadlineLocked = change.pending !== false;
  // A date this card has named as new, so it is not said twice (#15869).
  const [toldDate, setToldDate] = useBusinessSubjectState<{ date: string | null } | null>(caseID, null);
  useEffect(() => {
    if (acceptedDeadline && acceptedDeadline.from !== currentDeadline) setAcceptedDeadline(null);
  }, [currentDeadline, acceptedDeadline, setAcceptedDeadline]);


  // A date that was not the one on screen, and a reread that failed: the card
  // offers the refresh its words ask for.
  const [dateUnread, setDateUnread] = useBusinessSubjectState(caseID, false);
  // How often a deadline was sent: a question asked before that is answered to nothing.
  const deadlineSends = useRef(0);

  // The date a reread shows is the one the next change starts from, also when
  // the screen had that very date before an accepted save.
  const takeDate = (fresh: MemberCaseDetail) => { setAcceptedDeadline({ from: currentDeadline, value: fresh.item.deadline }); };

  function showReread(saved: Saved, fresh: MemberCaseDetail | null) {
    if (fresh) {
      setUnconfirmed(null);
      takeDate(fresh);
    }
    setStatus({ kind: fresh ? 'saved' : 'stale', saved });
  }

  async function refresh(saved: Saved) {
    if (writing.current) return;
    const ticket = requests.capture();
    writing.current = true; setBusy(true);
    try {
      if (await checkBusinessContinuation(writer, ticket.isCurrent) !== 'current') return;
      setStatus({ kind: 'refreshing', saved });
      const fresh = await onRefresh();
      showReread(saved, ticket.isCurrent() ? fresh : null);
    } finally { writing.current = false; setBusy(false); }
  }

  // Looks for a contact or a deadline change on the case. What it finds is
  // named; otherwise `looked` says beside the button that it is not there, or
  // that the case could not be read.
  const lookOn = <T,>(saved: Saved, read: (value: T) => Promise<Found | null>) => async (value: T, current: () => boolean): Promise<Found | 'absent' | 'unread'> => {
    const result = await lookForSaved(writer, current, () => read(value));
    setLooked((now) => ({ ...now, [saved]: typeof result === 'object' ? undefined : { result } }));
    return typeof result === 'object' ? result.entry : result;
  };

  async function rereadDate() {
    if (writing.current) return;
    const ticket = requests.capture();
    writing.current = true; setBusy(true);
    try {
      if (await checkBusinessContinuation(writer, ticket.isCurrent) !== 'current') return;
      const fresh = await onRefresh();
      if (fresh && ticket.isCurrent()) { takeDate(fresh); setToldDate({ date: fresh.item.deadline }); setDateUnread(false); }
    } finally { writing.current = false; setBusy(false); }
  }

  // The attempt is begun by the caller in the press's own turn, after the
  // same refusal checks, so a second press finds it pending.
  const writeRefused = () => writing.current || status.kind === 'refreshing';

  // retrying: Save again from an unconfirmed write; a refusal of it keeps the lock.
  // look: whether the case holds the write by now, asked before a Save again
  // and after a lost answer. One that is there is saved and not sent again; an
  // entry it gives back is named (#16114). Null: there is no way to look.
  // stands: whether the case still has the date the person saw, read right
  // before a send. Nothing is sent for another date, or for one not read.
  // question: asked instead of a Save again that the look did not find, when
  // it now needs the person's word; their yes starts the write again.
  async function write<T>(saved: Saved, attempt: RetainedAttempt<T>, action: (value: T) => Promise<void>, clear: () => void = () => {}, retrying = false, look?: (value: T, current: () => boolean) => Promise<Found | 'found' | 'absent' | 'unread' | null>, question?: () => void, stands?: () => Promise<'same' | 'moved' | 'unread' | 'refused'>) {
    if (writing.current || status.kind === 'refreshing') return;
    const ticket = requests.capture();
    let accepted = false;
    writing.current = true;
    setBusy(true);
    setFound(null); setDateUnread(false);
    const ask = async (): Promise<Found | 'found' | 'absent' | 'unread'> => await look?.(attempt.value, ticket.isCurrent) ?? 'absent';
    const stayUnconfirmed = () => { attempt.settle('uncertain'); if (ticket.isCurrent()) setStatus({ kind: 'ready' }); };
    const refuseForDate = async () => {
      // On a Save again the first try may have gone through and been replaced
      // since: the words say nothing about it.
      const reason = retrying ? 'deadlineReplaced' : 'deadlineChanged';
      const fresh = await onRefresh();
      attempt.settle({ failed: reason, afterRead: { value: attempt.value, basis: fresh?.item.deadline ?? '' } });
      if (ticket.isCurrent()) { if (fresh) takeDate(fresh); else setDateUnread(true); }
      return new CoordinatorWriteError(reason);
    };
    try {
      let earlier: Found | 'found' | 'absent' | 'unread' = retrying ? await ask() : 'absent';
      // Not sent while the case cannot be read: the first save may be there.
      if (earlier === 'unread') { stayUnconfirmed(); return; }
      if (earlier === 'absent' && stands) {
        const date = await stands();
        if (date === 'moved') throw await refuseForDate();
        if (date === 'unread' && retrying) { stayUnconfirmed(); return; }
        if (date !== 'same') {
          attempt.settle(caseRefusalOutcome(retrying));
          if (retrying) { if (ticket.isCurrent()) setStatus({ kind: 'ready' }); return; }
          throw new CoordinatorWriteError('failed');
        }
      }
      if (earlier === 'absent' && question) { stayUnconfirmed(); if (ticket.isCurrent()) question(); return; }
      // #15068: a write waits for its answer with no read deadline, as on the
      // website: a timer that does not stop the request could lock the form as
      // unconfirmed while the write still lands, and Save again would send it twice.
      try { if (earlier === 'absent') await action(attempt.value); }
      catch (error) {
        if (!caseWriteRefusedBeforeSending(error)) {
          // It may have saved: looked for, and locked as unconfirmed until
          // Save again or Discard when it is not found.
          earlier = await ask();
          // Refused for another date (#15840). Nothing of this is saved, unless
          // an earlier lost try may be: then only the look can say so. The form
          // is free, and the case is read again so that it shows its date.
          if (saved === 'deadline' && error instanceof CoordinatorWriteError && error.reason === 'deadlineChanged' && (earlier === 'absent' || (earlier === 'unread' && !retrying))) {
            throw await refuseForDate();
          }
          if (earlier === 'absent' || earlier === 'unread') { stayUnconfirmed(); return; }
        } else {
          attempt.settle(caseRefusalOutcome(retrying));
          if (retrying) { if (ticket.isCurrent()) setStatus({ kind: 'ready' }); return; }
          throw error;
        }
      }
      if (typeof earlier === 'object') setFound(earlier);
      attempt.settle('done');
      accepted = true;
      setUnconfirmed(saved);
      clear();
      setStatus({ kind: 'stale', saved });
      if (!ticket.isCurrent()) return;
      const proof = await writer.check();
      if (!ticket.isCurrent() || proof !== 'current') return;
      setStatus({ kind: 'refreshing', saved });
      // Keep the lock through the receipt and the guarded reread.
      const fresh = await onChanged();
      showReread(saved, ticket.isCurrent() ? fresh : null);
    } catch (error) {
      if (accepted || ticket.isCurrent()) setStatus(accepted ? { kind: 'stale', saved } : { kind: 'failed', reason: error instanceof CoordinatorWriteError ? error.reason : 'failed' });
    } finally {
      writing.current = false; setBusy(false);
    }
  }

  const typeLabel = (value: ContactType) => ({ phone: t('Phone'), email: t('Email'), meeting: t('Meeting'), letter: t('Letter'), other: t('Other') })[value];
  const failureText = (reason: CoordinatorWriteFailure): string => {
    switch (reason) {
      case 'coordinatorRole': return t('Only a campaign lead can make this change, so nothing was saved.');
      case 'unavailable': return t('This issue is no longer available to you, so nothing was saved.');
      case 'mfa': return t('This change needs two-step verification on this account, so nothing was saved.');
      case 'stepUp': return t('Sign in with your password to change this issue. Nothing was saved.');
      case 'refused': return t('You can’t change this issue, so nothing was saved.');
      case 'noteInvalid': return t('Write a note of 1 to 4,000 characters.');
      case 'contactInvalid': return t('Choose a contact type and direction and write a summary of 1 to 2,000 characters.');
      case 'contactTime': return t('Choose when the contact happened; it can’t be in the future.');
      case 'contactWith': return t('Choose with whom the contact was.');
      case 'contactInternalMember': return t('An internal contact is not with the worker. Change the direction or with whom it was.');
      case 'deadlineChanged': return t('This did not go through: the deadline on this issue is no longer the one you started from. Check the date now on the issue, and save again if it still has to change.');
      case 'deadlineReplaced': return t('Nothing was saved this time: this issue has another deadline now. Your earlier save got no clear answer, so it may have gone through before that. Check the date now on the issue, and save again if it still has to change.');
      case 'reasonInvalid': return t('Give a reason for the change of 1 to 1,000 characters.');
      case 'invalid': return t('That change was not accepted, so nothing was saved.');
      case 'failed': return t('The issue was not saved. Try again in a moment.');
    }
  };
  const savedText = (saved: Saved): string => {
    if (found?.saved === 'contact' && saved === 'contact') {
      return t('The contact was logged: {type}, {when}.', { type: typeLabel(found.type as ContactType), when: formatZoneInstant(parseDatabaseTimestamp(found.contactedAt), language, contactZone ?? viewerZone, regionalFormats) ?? t('Time unavailable') });
    }
    if (found?.saved === 'deadline' && saved === 'deadline') return t('The issue deadline was changed to {date}.', { date: deviceCalendarDay(found.day, locale) ?? found.day });
    return ({ note: t('Issue note saved.'), contact: t('Contact logged.'), deadline: t('Issue deadline changed.') })[saved];
  };
  // A write that failed after the card was unmounted says why once it is back.
  const heldFailure = ([notes.failed, contact.failed, change.failed].find((failed) => failed && failed !== CASE_RETRY_REFUSED) ?? null) as CoordinatorWriteFailure | null;
  const retryRefused = (pending: string | false, failed: string | null) => pending === 'uncertain' && failed === CASE_RETRY_REFUSED
    ? <Notice accessibilityRole="alert">{t('Save again was refused before it was sent. The first save is still unconfirmed, so it stays locked.')}</Notice> : null;
  // Each press with no date is its own refusal, spoken again (#11148).
  const [missingDatePresses, setMissingDatePresses] = useState(0);
  const message = status.kind === 'deadlineMissing' ? null
    : status.kind === 'ready' && heldFailure ? failureText(heldFailure)
    : status.kind === 'failed' ? failureText(status.reason)
    : status.kind === 'ready' ? null
      : status.kind === 'saved' ? savedText(status.saved)
        : status.kind === 'refreshing' ? t('Saved. Updating the issue…')
          : `${savedText(status.saved)} ${t('This screen could not be refreshed. Refresh the issue to see the change.')}`;
  const good = status.kind === 'saved' || status.kind === 'refreshing';
  // A11Y-UNIONGROUND-NATIVE-SCREEN-READER-MISSES-OUTCOMES-AND-CONTROLS-20261129:
  // the outcome is spoken on both platforms once the attempt ends, and again
  // when a later attempt ends the same way. Its line had only a live region,
  // which iOS does not have and Android drops on a line mounted with its
  // words, so neither screen reader heard it (#10918).
  useAlertAnnouncement(busy ? null : message, status);
  const partyLabel = (value: ContactParty) => ({ member: t('The worker'), management: t('Management'), other: t('Someone else') })[value];
  const directionLabel = (value: ContactDirection) => ({ outbound: t('Outbound'), inbound: t('Inbound'), internal: t('Internal') })[value];
  const summaryHint = t('Enter a summary of up to {count} characters. Extra pasted text is cut.', { count: CONTACT_SUMMARY_MAX });
  const input = [styles.textInput, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }];
  const reasonHint = t('Enter a reason of up to {count} characters. Extra pasted text is cut.', { count: CHANGE_REASON_MAX });
  // Record 11071: iOS lifts only a focused field above the keyboard. Each
  // field here lifts its Save button (and Save again and Discard) with it;
  // each limit line sits above its field, read before typing.
  const revealBlock = useKeyboardRevealBlocks();
  const noteReveal = revealBlock('note', { dock: true });
  const summaryReveal = revealBlock('summary', { dock: true });
  const reasonReveal = revealBlock('reason', { dock: true });

  // #16114: what is known about an unconfirmed contact or deadline change; no
  // look yet on a card drawn again. Each look is spoken, also with the same words.
  const contactWarning = contact.pending !== 'uncertain' ? null
    : looked.contact?.result === 'absent' ? t('We could not confirm this contact was logged. We read the issue’s contacts again and it is not there. Save again looks once more before it saves.')
      : looked.contact?.result === 'unread' ? t('We could not confirm this contact was logged, and the issue’s contacts could not be read. When you are connected, Save again looks there first, so it is not logged twice.')
        : t('We could not confirm this contact was logged. Save again looks in the issue’s contacts first, so it is not logged twice.');
  const deadlineWarning = change.pending !== 'uncertain' ? null
    : looked.deadline?.result === 'absent' ? t('We could not confirm the issue deadline was changed. We read the issue again and the change is not there. Save again looks once more before it saves.')
      : looked.deadline?.result === 'unread' ? t('We could not confirm the issue deadline was changed, and the issue could not be read. When you are connected, Save again looks there first, so the change is not recorded twice.')
        : t('We could not confirm the issue deadline was changed. Save again looks in the issue first, so the change is not recorded twice.');
  useAlertAnnouncement(busy ? null : contactWarning, looked.contact);
  useAlertAnnouncement(busy ? null : deadlineWarning, looked.deadline);
  // The words come in above the buttons, or at the end of the card, and can be off the screen.
  const outcomeLine = useOutcomeInView(found && (status.kind === 'saved' || status.kind === 'stale') ? status : null, busy);
  const contactLine = useOutcomeInView(contactWarning && !summaryReveal.docked ? looked.contact : null, busy);
  const deadlineLine = useOutcomeInView(deadlineWarning && !reasonReveal.docked ? looked.deadline : null, busy);

  // Record 11096: each block's Save and Discard, shown in the page and docked
  // on the keyboard when the lift cannot clear them.
  const noteActions = {
    warning: notes.pending === 'uncertain' ? <Notice accessibilityRole="alert">{t(caseNoteUnconfirmedKey(noteLooked, finder !== undefined))}</Notice> : null,
    refused: retryRefused(notes.pending, notes.failed),
    save: <Button label={notes.pending === 'sending' ? t('Saving…') : notes.pending === 'uncertain' ? t('Save again') : t('Add issue note')} busy={busy || notes.pending === 'sending'} onPress={() => {
        if (writeRefused()) return;
        const problem = coordinatorNoteProblem(note);
        if (problem) { setStatus({ kind: 'failed', reason: problem }); return; }
        const retrying = notes.pending === 'uncertain';
        if (!retrying) setNoteLooked(null);
        if (!retrying && finder) notes.set({ known: finder.known() });
        const attempt = notes.begin();
        if (!attempt) return;
        const look = async (value: CoordinatorNoteDraft) => {
          const found = await finder?.find(value.note, value.known ?? []) ?? null;
          const answer = found && typeof found === 'object' ? 'found' : found;
          setNoteLooked(answer === 'found' ? null : answer);
          return answer;
        };
        void write('note', attempt, (value) => addCoordinatorCaseNote(writer, caseID, value.note), undefined, retrying, look);
      }} />,
    discard: notes.pending === 'uncertain' ? <Button label={t('Discard')} variant="destructive" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => { notes.discard(); setNoteLooked(null); }} /> : null,
  };
  const summaryActions = {
    warning: contactWarning ? <Notice accessibilityRole="alert" announce={false}>{contactWarning}</Notice> : null,
    refused: retryRefused(contact.pending, contact.failed),
    save: <Button label={contact.pending === 'sending' ? t('Saving…') : contact.pending === 'uncertain' ? t('Save again') : t('Log contact')} busy={busy || contact.pending === 'sending'}
      // A time the form cannot show is not sent; one that was sent already may be looked for and sent again.
      disabled={!contactZone && contact.pending !== 'uncertain' && contactedAt !== null} disabledReason={clockReason} onPress={() => {
        if (writeRefused()) return;
        if (!contactType || !direction) { setStatus({ kind: 'failed', reason: 'contactInvalid' }); return; }
        if (!contactedAt) { setStatus({ kind: 'failed', reason: 'contactTime' }); return; }
        const problem = coordinatorContactProblem({ with: contactWith, direction, summary, contactedAt });
        if (!contactWith || problem) { setStatus({ kind: 'failed', reason: problem ?? 'contactWith' }); return; }
        const retrying = contact.pending === 'uncertain';
        // Save again sends the same contact, so under the same key (#15869).
        const key = (retrying ? contact.value.key : undefined) ?? nativeRandomUUID();
        if (!retrying) contact.set({ key });
        const attempt = contact.begin();
        // As before, the chosen type and direction stay for the next contact. With whom it was is asked again.
        const entry = (value: CoordinatorContactDraft) => ({ caseID, key, with: value.contactWith ?? contactWith, type: value.contactType ?? contactType, direction: value.direction ?? direction, summary: value.summary, contactedAt: value.contactedAt ?? contactedAt });
        if (attempt) void write('contact', attempt, (value) => logCoordinatorCaseContact(writer, entry(value)),
          () => { contact.set({ contactType: attempt.value.contactType, direction: attempt.value.direction }); }, retrying, lookOn('contact', async (value: CoordinatorContactDraft) => {
            const logged = await findOwnCaseContact(writer, entry(value));
            return logged ? { saved: 'contact', ...logged } : null;
          }));
      }} />,
    discard: contact.pending === 'uncertain' ? <Button label={t('Discard')} variant="destructive" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => { contact.discard(); setLooked((current) => ({ ...current, contact: undefined })); }} /> : null,
  };
  const reasonActions = {
    warning: deadlineWarning ? <Notice accessibilityRole="alert" announce={false}>{deadlineWarning}</Notice> : null,
    refused: retryRefused(change.pending, change.failed),
    save: <Button label={change.pending === 'sending' ? t('Saving…') : change.pending === 'uncertain' ? t('Save again') : t('Save the new deadline')} busy={busy || change.pending === 'sending'} onPress={() => {
        if (writeRefused()) return;
        if (!deadline) { setStatus({ kind: 'deadlineMissing' }); setMissingDatePresses((value) => value + 1); return; }
        const problem = caseDeadlineChangeProblem({ reason });
        if (problem) { setStatus({ kind: 'failed', reason: problem }); return; }
        const earlierDay = baselineDeadline !== null && deadlineMovesEarlier(baselineDeadline, deadline);
        // #15869: the page has read another date since this day was chosen, and nobody said so yet.
        // The first press saves nothing and says it; the question about an earlier day names both dates itself.
        if (change.stale && change.pending === false && toldDate?.date !== baselineDeadline && !earlierDay) {
          const attempt = change.begin();
          attempt?.settle({ failed: 'deadlineChanged', afterRead: { value: attempt.value, basis: baselineDeadline ?? '' } });
          setStatus({ kind: 'failed', reason: 'deadlineChanged' });
          return;
        }
        const send = (agreed: boolean) => {
          if (writeRefused()) return;
          deadlineSends.current += 1;
          const retrying = change.pending === 'uncertain';
          if (!retrying) change.set({ from: baselineDeadline });
          const attempt = change.begin();
          const chosen = attempt?.value.deadline ?? deadline;
          if (attempt) void write('deadline', attempt, (value) => changeCaseDeadline(writer, { caseID, currentDeadline: baselineDeadline, deadline: chosen, reason: value.reason }),
            () => { setAcceptedDeadline({ from: currentDeadline, value: calendarDay(chosen) }); }, retrying, lookOn('deadline', async (value: CoordinatorDeadlineDraft) => {
              const changed = await findOwnDeadlineChange(writer, { caseID, currentDeadline: value.from ?? null, deadline: chosen, reason: value.reason });
              return changed ? { saved: 'deadline', ...changed } : null;
            }), earlierDay && !agreed ? ask : undefined, async () => {
              // #15869: the page has read another date since the first send, and nobody said so yet.
              // A move to an earlier day is asked about instead, with both dates.
              if (retrying && !earlierDay && (attempt.value.from ?? null) !== baselineDeadline && toldDate?.date !== baselineDeadline) return 'moved';
              try { return await withReadDeadline(readCaseDeadline(writer, caseID)) === baselineDeadline ? 'same' : 'moved'; }
              catch (error) { return caseWriteRefusedBeforeSending(error) ? 'refused' : 'unread'; } // swallow-ok: the card says that nothing was saved, or that the first save is unconfirmed.
            });
        };
        // An earlier day is asked about once, with both dates (#15840).
        const day = (value: string) => deviceCalendarDay(value, locale, { dateOnly: true, regionalFormats }) ?? value;
        const ask = () => { const sends = deadlineSends.current; Alert.alert(t('Move this deadline to an earlier day?'),
          [t('The deadline goes from {from} to {to}, an earlier day.', { from: day(baselineDeadline ?? ''), to: day(calendarDay(deadline)) }), t('Reminders follow the new date.'), t('Both dates and your reason stay in the issue history.')].join('\n\n'),
          [{ text: t('Cancel'), style: 'cancel' }, { text: t('Move it to {to}', { to: day(calendarDay(deadline)) }), onPress: () => { if (sends === deadlineSends.current) send(true); } }]); };
        // Save again looks for the first save before it asks anything.
        if (earlierDay && change.pending !== 'uncertain') ask(); else send(false);
      }} />,
    discard: change.pending === 'uncertain' ? <Button label={t('Discard')} variant="destructive" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => { change.discard(); setLooked((current) => ({ ...current, deadline: undefined })); }} /> : null,
  };
  return (
    <Card>
      {/* #12824 (ios-coordinator-148): the heading names the task, not the role. */}
      <Heading level={2}>{t('Notes, contacts and deadline')}</Heading>

      {!notes.shown ? <Body muted>{t('Loading your work')}</Body> : <>
      <View style={styles.form}>
        <Heading level={3}>{t('Add an issue note')}</Heading>
        <Body muted>{noteHint}</Body>
        <View {...noteReveal.block} style={styles.form}>
        <TextInput accessibilityLabel={t('Issue note')} accessibilityHint={noteHint} multiline maxLength={COORDINATOR_NOTE_MAX} editable={!busy && !noteLocked} keyboardAppearance={theme.appearance} selectionColor={theme.primary} value={note} onChangeText={(value) => notes.set(() => ({ note: value }))} style={[...input, styles.multiline]} {...noteReveal.field} />
        <LengthCounter value={note} max={COORDINATOR_NOTE_MAX} />
        {noteActions.warning ? <View {...noteReveal.hiddenWhileDocked}>{noteActions.warning}</View> : null}
        <View {...noteReveal.hiddenWhileDocked}>{noteActions.save}</View>
        {noteActions.refused ? <View {...noteReveal.hiddenWhileDocked}>{noteActions.refused}</View> : null}
        <View {...noteReveal.hiddenWhileDocked}>{noteActions.discard}</View>
        <DockedActions docked={noteReveal.docked} notice={noteActions.warning || noteActions.refused ? <>{noteActions.warning}{noteActions.refused}</> : undefined}>{noteActions.save}{noteActions.discard}</DockedActions>
        </View>
      </View>

      <View style={styles.form}>
        <Heading level={3}>{t('Log a contact')}</Heading>
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('With whom')}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={t('With whom')} style={styles.options}>
          {CONTACT_PARTIES.map((value) => <Button fitWords keepPill key={value} label={partyLabel(value)} variant={contactWith === value ? 'primary' : 'secondary'} selected={contactWith === value} disabled={busy || contactLocked} disabledReason={contact.pending === 'uncertain' ? t('Save this contact again or discard it first.') : t('Wait for the current action to finish.')} onPress={() => contact.set({ contactWith: value })} />)}
        </View>
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Contact type')}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={t('Contact type')} style={styles.options}>
          {CONTACT_TYPES.map((value) => <Button fitWords keepPill key={value} label={typeLabel(value)} variant={contactType === value ? 'primary' : 'secondary'} selected={contactType === value} disabled={busy || contactLocked} disabledReason={contact.pending === 'uncertain' ? t('Save this contact again or discard it first.') : t('Wait for the current action to finish.')} onPress={() => contact.set({ contactType: value })} />)}
        </View>
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Direction')}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={t('Direction')} style={styles.options}>
          {CONTACT_DIRECTIONS.map((value) => <Button fitWords keepPill key={value} label={directionLabel(value)} variant={direction === value ? 'primary' : 'secondary'} selected={direction === value} disabled={busy || contactLocked} disabledReason={contact.pending === 'uncertain' ? t('Save this contact again or discard it first.') : t('Wait for the current action to finish.')} onPress={() => contact.set({ direction: value })} />)}
        </View>
        <GroupClockNote zone={contactZone} reading={clockReading} busy={busy} onRetry={() => setClockAttempt((value) => value + 1)}>
          {(zone) => <DateTimeField key={zone} label={t('Contacted at')} timeZone={zone} value={contactedAt} disabled={busy || contactLocked} onChange={(value) => contact.set({ contactedAt: contactInstant(value, zone) })} />}
        </GroupClockNote>
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Contact summary')}</Text>
        <Body muted>{summaryHint}</Body>
        <View {...summaryReveal.block} style={styles.form}>
        <TextInput accessibilityLabel={t('Contact summary')} accessibilityHint={summaryHint} multiline maxLength={CONTACT_SUMMARY_MAX} editable={!busy && !contactLocked} keyboardAppearance={theme.appearance} selectionColor={theme.primary} value={summary} onChangeText={(value) => contact.set({ summary: value })} style={[...input, styles.multiline]} {...summaryReveal.field} />
        <LengthCounter value={summary} max={CONTACT_SUMMARY_MAX} />
        {summaryActions.warning ? <View {...summaryReveal.hiddenWhileDocked}>{summaryActions.warning}</View> : null}
        <View {...summaryReveal.hiddenWhileDocked}>{summaryActions.save}</View>
        {summaryActions.refused ? <View {...summaryReveal.hiddenWhileDocked}>{summaryActions.refused}</View> : null}
        <View {...summaryReveal.hiddenWhileDocked}>{summaryActions.discard}</View>
        <View ref={contactLine} collapsable={false} />
        <DockedActions docked={summaryReveal.docked} notice={summaryActions.warning || summaryActions.refused ? <>{summaryActions.warning}{summaryActions.refused}</> : undefined}>{summaryActions.save}{summaryActions.discard}</DockedActions>
        </View>
      </View>

      <View style={styles.form}>
        <Heading level={3}>{t('Change the issue deadline')}</Heading>
        <DateTimeField label={t('Next deadline')} mode="date" value={deadline} disabled={busy || deadlineLocked} onChange={(value) => {
          change.set({ deadline: value });
          if (status.kind === 'deadlineMissing') setStatus({ kind: 'ready' });
        }} />
        {status.kind === 'deadlineMissing' ? <Notice key={missingDatePresses} accessibilityRole="alert">{t('Choose a date for the new deadline.')}</Notice> : null}
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Reason for change')}</Text>
        <Body muted>{reasonHint}</Body>
        <View {...reasonReveal.block} style={styles.form}>
        <TextInput accessibilityLabel={t('Reason for change')} accessibilityHint={reasonHint} multiline maxLength={CHANGE_REASON_MAX} editable={!busy && !deadlineLocked} keyboardAppearance={theme.appearance} selectionColor={theme.primary} value={reason} onChangeText={(value) => change.set({ reason: value })} style={[...input, styles.multiline]} {...reasonReveal.field} />
        <LengthCounter value={reason} max={CHANGE_REASON_MAX} />
        {reasonActions.warning ? <View {...reasonReveal.hiddenWhileDocked}>{reasonActions.warning}</View> : null}
        <View {...reasonReveal.hiddenWhileDocked}>{reasonActions.save}</View>
        {reasonActions.refused ? <View {...reasonReveal.hiddenWhileDocked}>{reasonActions.refused}</View> : null}
        <View {...reasonReveal.hiddenWhileDocked}>{reasonActions.discard}</View>
        <View ref={deadlineLine} collapsable={false} />
        <DockedActions docked={reasonReveal.docked} notice={reasonActions.warning || reasonActions.refused ? <>{reasonActions.warning}{reasonActions.refused}</> : undefined}>{reasonActions.save}{reasonActions.discard}</DockedActions>
        </View>
      </View>
      </>}

      {message ? (
        <View ref={outcomeLine} collapsable={false}><Body style={good ? undefined : { color: theme.destructive }}>{message}</Body></View>
      ) : null}
      {dateUnread && !unconfirmed ? <Button label={t('Refresh the issue')} variant="secondary" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => { void rereadDate(); }} /> : null}
      {unconfirmed || status.kind === 'stale' ? <Button label={t('Refresh the issue')} variant="secondary" busy={status.kind === 'refreshing'} disabled={busy || status.kind === 'refreshing'} disabledReason={t('Wait for the current action to finish.')} onPress={() => { void refresh(unconfirmed ?? (status.kind === 'stale' ? status.saved : 'note')); }} /> : null}
      {staffTools ? <CoordinatorStaffCaseTools caseID={caseID} onChanged={onChanged} onRefresh={onRefresh} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm },
  fieldLabel: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  options: { gap: spacing.sm },
  textInput: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16, lineHeight: 22 },
  multiline: { minHeight: minimumTouchTarget * 2, paddingVertical: spacing.sm, textAlignVertical: 'top' },
});
