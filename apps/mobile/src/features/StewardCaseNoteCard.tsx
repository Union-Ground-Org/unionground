import { checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { useBusinessOperation } from '../lib/useBusinessWriter';
import { useBusinessWriter, useBusinessState, useBusinessRequests, useBusinessSubjectState } from '../lib/useBusinessWriter';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type TextInput as NativeTextInput } from 'react-native';
import { agreedNoteOutline } from '../../../../src/lib/stewardMeetingGuide.js';
import { ActionsWithDock } from '../components/KeyboardActionDock';
import { useKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { Text, TextInput } from '../components/Text';
import { LengthCounter } from '../components/LengthCounter';
import { Body, Button, Card, Heading, Notice } from '../components/ui';
import { StewardFailure } from '../components/StewardFailure';
import { useNativeUi } from '../lib/useNativeUi';
import { caseNoteUnconfirmedKey, type CaseNoteFinder, type CaseNoteLooked } from '../lib/caseNoteLookup';
import { useRetainedDraft } from '../lib/retainedDraft';
import { useKeptOnCasePage } from './casePageKept';
import { CASE_DRAFT_SCOPE, CASE_RETRY_REFUSED, caseNoteSurface, caseRefusalOutcome, caseWriteRefusedBeforeSending, useCaseDraftOwner, type CaseNoteDraft } from './caseRetainedDrafts';
import { STEWARD_CASE_NOTE_MAX, addStewardCaseNote, stewardCaseNoteProblem, type StewardCaseNoteFailure } from '../services/stewardCaseNote';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

// refreshing: saved, the case is being read again; shown: the reread holds the
// saved note; saved: the reread succeeded but its timeline window does not
// hold the note, so the card says only that it was saved, as the website does
// (R-9228); stale: saved, but the reread failed (
// 8b9d97d8), so the card never says the note is in the timeline.
export type StewardNoteReread = 'shown' | 'saved' | 'stale';
type Status = 'ready' | 'refreshing' | StewardNoteReread | StewardCaseNoteFailure;

// BUG-UG-NATIVE-IOS-STEWARD-CANNOT-WORK-AN-ASSIGNED-CASE-20261117
//, part 1: the steward's note on a case assigned to them, the phone
// twin of the website steward case dialog's note form. A saved note goes into
// the case history, so the screen reloads the case and the note shows in the
// case timeline here and on the website. The screen draws it only on a case
// assigned to this steward (useAssignedStewardCase). onSaved gets the saved
// note's id, records the update once and rereads. onRefresh only rereads;
// both answer whether the reread shows the saved note.
//
//  pull request E: the unsent note waits in memory through a session
// check (src/features/caseRetainedDrafts.ts). The case screen mounts this card
// only on a case it holds and, for the steward, after this route generation's
// assignment read; the card shows held text from its first settled render on,
// never on the render that mounted it. A save in flight keeps the note locked
// and settles after an unmount: saved, the note is gone. The note is a new
// row with no key, so a save that may have gone through (no answer, or any
// answer, whatever code or text it carries) stays
// locked as unconfirmed, with Save again and Discard, and is never sent again
// on its own; only the session writer's own refusal before sending returns it
// as editable text (caseWriteRefusedBeforeSending). Leaving the case for another
// discards it. One save at a time: a second press in the same turn finds the
// attempt already begun (ledger 551).
//
// agreedRequest counts the presses of the meeting guide's "Start a note on what
// was agreed" (#14158): each puts that outline under what is typed here, once,
// and moves to the field.
//
// finder: before a note is first sent, the notes on screen are kept with its
// draft. After a lost answer, and before every Save again, also on a card drawn
// again after a session check, the finder says whether the note is in the
// timeline by now: a note that is there is saved, and is not sent again.
export function StewardCaseNoteCard({ caseID, agreedRequest = 0, onSaved, onRefresh, finder }: {
  caseID: string;
  agreedRequest?: number;
  onSaved: (noteID: string | null) => Promise<StewardNoteReread>;
  onRefresh: (noteID: string | null) => Promise<StewardNoteReread>;
  finder?: CaseNoteFinder;
}) {
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, caseID);
  const { language, t } = useNativeUi();
  const noteHint = t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: STEWARD_CASE_NOTE_MAX });
  const theme = useTheme();
  const noteReveal = useKeyboardRevealBlocks()('steward-case-note', { dock: true });
  const [settled, setSettled] = useState(false);
  useEffect(() => { setSettled(true); }, []);
  const draft = useRetainedDraft<CaseNoteDraft>({ surface: caseNoteSurface, item: caseID, empty: { body: '' }, fresh: settled, scope: CASE_DRAFT_SCOPE });
  useCaseDraftOwner(caseID);
  const body = draft.value.body;
  const sending = draft.pending === 'sending';
  const uncertain = draft.pending === 'uncertain';
  const [operation, setOperation] = useBusinessState<'save' | 'refresh' | null>(null);
  const busy = operation !== null;
  const [operate, control] = useBusinessOperation<'save' | 'refresh' | null>(setOperation, null);
  const [{ status, event }, publish] = useBusinessSubjectState<{ status: Status; event: number }>(caseID, { status: 'ready', event: 0 });
  const setStatus = (next: Status) => publish((previous) => ({ status: next, event: previous.event + 1 }));
  const [savedNoteID, setSavedNoteID] = useBusinessSubjectState<string | null>(caseID, null);
  const [unconfirmed, setUnconfirmed] = useBusinessSubjectState(caseID, false);
  const [looked, setLooked] = useBusinessSubjectState<CaseNoteLooked>(caseID, null);

  const input = useRef<NativeTextInput | null>(null);
  const revealField = noteReveal.field.ref;
  const holdInput = useCallback((node: NativeTextInput | null) => { input.current = node; revealField(node); }, [revealField]);
  // A press from before this mount (a session check remounts the card) is done.
  const outlined = useRef(agreedRequest);
  const [outlineTooLong, setOutlineTooLong] = useState(false);
  const [readersOpen, setReadersOpen] = useKeptOnCasePage(caseID, 'note readers', false);
  const noteShown = draft.shown;
  const setNote = draft.set;
  useEffect(() => {
    if (!agreedRequest || outlined.current === agreedRequest || !noteShown) return;
    outlined.current = agreedRequest;
    input.current?.focus();
    const outline = agreedNoteOutline(language);
    if (busy || sending || uncertain || body.includes(outline.split('\n')[0]!)) return;
    const next = body.trim() ? `${body.trimEnd()}\n\n${outline}` : outline;
    setOutlineTooLong(next.length > STEWARD_CASE_NOTE_MAX);
    if (next.length <= STEWARD_CASE_NOTE_MAX) setNote({ body: next });
  }, [agreedRequest, body, busy, language, noteShown, sending, setNote, uncertain]);

  async function reread(noteID: string | null) {
    await operate('refresh', async () => {
      const current = requests.capture().isCurrent;
      if (await checkBusinessContinuation(writer, current) !== 'current') return;
      setStatus('refreshing');
      // Refresh never records an update; a failed reread answers 'stale'.
      const status = await onRefresh(noteID);
      setStatus(current() ? status : 'stale');
      if (current() && status !== 'stale') setUnconfirmed(false);
    });
  }

  async function save() {
    const current = requests.capture().isCurrent;
    // control: a save or Refresh already holds the card, even in this turn.
    if (busy || control.current || status === 'refreshing' || !draft.shown || sending) return;
    // Checked before an attempt begins: nothing is sent for an invalid note.
    const problem = stewardCaseNoteProblem(body);
    if (problem) {
      setStatus(problem);
      return;
    }
    // Save again from an unconfirmed save: a refusal of this retry keeps the lock.
    const retrying = uncertain;
    // Begun in the press's own turn: a second press finds it pending.
    // The notes known before the first send wait with the draft; a Save again
    // keeps that list. The note saved last may not be on screen yet.
    if (!retrying && finder) draft.set({ known: [...finder.known(), ...(savedNoteID ? [savedNoteID] : [])] });
    const attempt = draft.begin();
    if (!attempt) return;
    const look = async () => {
      const found = await finder?.find(attempt.value.body, attempt.value.known ?? []) ?? null;
      if (typeof found === 'object') return found;
      if (current()) setLooked(found);
      return found;
    };
    await operate('save', async () => {
      let saved = false;
      let noteID: string | null = null;
      const accept = (id: string | null) => {
        noteID = id;
        saved = true;
        attempt.settle('done');
        setSavedNoteID(id);
        setUnconfirmed(true);
        setLooked(null);
        setStatus('saved');
      };
      try {
        // Record 15068: the save waits for its answer with no read deadline, as
        // on the website: a timer that does not stop the request locked a slow
        // note as unconfirmed while it still landed, and Save again added it twice.
        const earlier = retrying ? await look() : null;
        // Not sent while the timeline cannot be read: the note may be there.
        if (earlier === 'unread') { attempt.settle('uncertain'); setStatus('ready'); return; }
        accept(earlier && typeof earlier === 'object' ? earlier.noteID : await addStewardCaseNote(writer, caseID, attempt.value.body));
      } catch (error) {
        // Refused before sending: a first save comes back to edit; a refused
        // Save again stays locked beside the earlier unconfirmed save. Anything
        // else may have saved.
        const refused = caseWriteRefusedBeforeSending(error);
        const found = refused ? null : await look();
        if (found && typeof found === 'object') accept(found.noteID);
        else {
          attempt.settle(refused ? caseRefusalOutcome(retrying) : 'uncertain');
          setStatus(refused && !retrying ? 'failed' : 'ready');
        }
      }
      // The only receipt-writing callback call: the acknowledged save.
      if (saved) {
        const proof = await checkBusinessContinuation(writer, current);
        if (proof === 'changed') return;
        if (proof === 'unavailable') { setStatus('stale'); return; }
        setStatus('refreshing');
        const status = await onSaved(noteID);
        setStatus(current() ? status : 'stale');
        if (current() && status !== 'stale') setUnconfirmed(false);
      }
    });
  }

  // A save that failed after the card was unmounted says why once it is back.
  const shownStatus: Status = status === 'ready' && draft.failed && draft.failed !== CASE_RETRY_REFUSED ? draft.failed as StewardCaseNoteFailure : status;
  const message = shownStatus === 'shown' ? t('Issue note saved. It is in the issue timeline.')
    : shownStatus === 'saved' ? t('Issue note saved.')
    : shownStatus === 'refreshing' ? t('Issue note saved. Updating the issue timeline…')
      : shownStatus === 'stale' ? t('Issue note saved, but the issue timeline could not be updated. Refresh the issue to see it.')
        : shownStatus === 'invalid' ? t('Write a note of 1 to 4,000 characters.')
          : shownStatus === 'notYours' ? t('This issue is not assigned to you as committee member, so the note was not saved.')
            : shownStatus === 'stewardRole' ? t('Adding an issue note needs the committee role and two-step verification on this account, so the note was not saved.')
              : shownStatus === 'stepUp' ? t('Sign in with your password to add an issue note. The note was not saved.')
                : shownStatus === 'refused' ? t('Your access to this issue was refused, so the note was not saved.')
                  : shownStatus === 'failed' ? t('Your issue note was not saved. Try again in a moment.')
                    : null;
  const good = status === 'shown' || status === 'saved' || status === 'refreshing';
  const feedback = message ? (
    <View accessibilityLiveRegion={good ? 'polite' : undefined}>
      <Body style={good ? undefined : { color: theme.destructive }}>{message}</Body>
    </View>
  ) : null;
  const unconfirmedWarning = uncertain ? <>
    <Notice accessibilityRole="alert">{t(caseNoteUnconfirmedKey(looked, finder !== undefined))}</Notice>
    {draft.failed === CASE_RETRY_REFUSED ? <Notice accessibilityRole="alert">{t('Save again was refused before it was sent. The first save is still unconfirmed, so it stays locked.')}</Notice> : null}
  </> : null;

  return (
    <Card>
      <Heading level={2}>{t('Add an issue note')}</Heading>
      <Body muted>{t("The worker, the committee member assigned to the issue, the campaign leads and committee members who cover the worker and, if the organization lets Guide read issue notes, the issue's campaign lead and people with the Advisor, Admin or campaign chair role can read this note.")}</Body>
      <Button label={t('See exactly who can read notes')} expanded={readersOpen} variant="quiet" fitWords onPress={() => setReadersOpen(!readersOpen)} />
      {readersOpen ? <Body muted>{t("Notes go into the issue history. The worker, the committee member assigned to the issue and campaign leads who cover the worker can read them. Unless campaign leadership turns off committee access to issues, so can committee members who cover the worker: committee members who cover the whole campaign, committee members of the worker's unit or campaign committee, and committee members in other campaigns of the organization whose campaign lets them see issues across the organization. Staff can see issue details without seeing whether the assigned committee member has hidden the worker's identity. If so, other committee members cannot open the issue just because they cover the worker. If a campaign lead restricts the issue, those committee members lose access. A campaign lead who covers the worker keeps it only as the issue's campaign lead, with the Admin or campaign chair role, or with access given to this issue. If the organization lets Guide read issue notes, people with the Advisor, Admin or campaign chair role in the organization and the issue's campaign lead can also see the issue's three latest notes (the Advisor role only while it is not restricted).")}</Body> : null}
      {draft.shown ? (
        <View {...noteReveal.block} style={styles.field}>
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Issue note')}</Text>
          <TextInput
            {...noteReveal.field}
            ref={holdInput}
            accessibilityLabel={t('Issue note')}
            accessibilityHint={noteHint}
            multiline
            maxLength={STEWARD_CASE_NOTE_MAX}
            editable={!busy && !sending && !uncertain}
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            value={body}
            onChangeText={(value) => {
              // Words typed now belong to no earlier send.
              draft.set(() => ({ body: value }));
              setOutlineTooLong(false);
              if (status !== 'ready' && status !== 'refreshing' && status !== 'stale') setStatus('ready');
            }}
            style={[styles.textInput, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
          />
          <Body muted>{noteHint}</Body>
          <LengthCounter value={body} max={STEWARD_CASE_NOTE_MAX} />
          {outlineTooLong ? <Notice fitWords accessibilityRole="alert">{t('There is no room left in this note for the outline. Shorten the note and try again.')}</Notice> : null}
          {unconfirmedWarning && !noteReveal.docked ? <View style={styles.field}>{unconfirmedWarning}</View> : null}
          <ActionsWithDock reveal={noteReveal} style={styles.field} notice={unconfirmedWarning || feedback ? <>{unconfirmedWarning}{feedback}</> : null}>
            <Button label={operation === 'save' || sending ? t('Saving…') : uncertain ? t('Save again') : t('Save issue note')} busy={busy || sending || status === 'refreshing'} onPress={() => { void save(); }} />
            {uncertain ? <Button label={t('Discard')} variant="destructive" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => { draft.discard(); setLooked(null); setStatus('ready'); }} /> : null}
          </ActionsWithDock>
        </View>
      ) : <Body muted>{t('Loading your work')}</Body>}
      {!good && message && !busy && !sending ? <StewardFailure key={event}>{message}</StewardFailure> : null}
      {!noteReveal.docked ? feedback : null}
      {unconfirmed || status === 'stale' ? <Button label={t('Refresh the issue')} variant="secondary" busy={status === 'refreshing'} disabled={busy || status === 'refreshing'} disabledReason={t('Wait for the current action to finish.')} onPress={() => { void reread(savedNoteID); }} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.sm },
  fieldLabel: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  textInput: {
    minHeight: minimumTouchTarget * 2,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 16,
    lineHeight: 22,
    textAlignVertical: 'top',
  },
});
