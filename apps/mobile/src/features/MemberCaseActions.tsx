import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { QA_RETALIATION_GUIDE_NATIVE_ROUTE } from '../../../../src/features/qa/retaliationGuide.js';
import { normalizeCaseMemberLabel } from '../../../../src/lib/caseMemberLabel.js';
import { formatZoneInstant, zoneDay, zoneLabel, zoneWallClockInstant } from '../../../../src/lib/zoneTime.js';
import { DateTimeField } from '../components/DateTimeField';
import { useRevealAboveKeyboard } from '../components/ScreenKeyboardReveal';
import { TextInput } from '../components/Text';
import { Body, Button, Card, Heading } from '../components/ui';
import { mobileRegionalFormatter } from '../lib/organizationRegionalFormats';
import { defineRetainedSurface, useRetainedDraft, type Held, type RetainedDraft } from '../lib/retainedDraft';
import { readRetainedDraft, resumeDraftChapterSwitch, retainedDraftKey, retainedWordsWait, retireRetainedDraft, subscribeResumeDrafts, type RetainedDraftKey } from '../lib/resumeDraftHolder';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import {
  addMemberCaseUpdate, CASE_NOTE_DATE_RANGE, CASE_NOTE_MAX, guardChapterSwitch, listMemberRetaliationReports, memberCaseRefresh, noteProblem,
  RETALIATION_FIELDS, RETALIATION_LIMITS, retaliationProblem, submitMemberRetaliationReport, verifyMemberCaseAccess, withdrawMemberRetaliationReport, withdrawalProblem,
  type CaseActionPort, type CaseNoteDraft, type MemberCaseScope, type RetaliationDraft, type RetaliationReport, type WithdrawalDraft,
} from '../services/memberCaseActions';
import type { MemberCaseUpdate } from '../models/member';
import type { MobileSessionWriter } from '../services/supabase';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { CaseTabPanel } from './caseDetailTabs';
import { useKeptOnCasePage } from './casePageKept';
import { memberCaseActionsCopy, type MemberCaseActionsCopy } from './memberCaseActionsCopy';

const draftScope = 'member-chapter';
// `known`: the notes in the timeline when this one was sent.
type SentNoteDraft = CaseNoteDraft & { known?: readonly string[] };
export const noteSurface = defineRetainedSurface<Held<SentNoteDraft>>('member-case-note');
const reportSurface = defineRetainedSurface<Held<RetaliationDraft>>('member-case-retaliation');
const withdrawalSurface = defineRetainedSurface<Held<WithdrawalDraft>>('member-case-withdrawal');
// Whether the member has typed something on their own case that was not saved (useWordsDropped).
export function memberCaseWordsWait(caseID: string): boolean {
  const ofCase = (item: string) => (JSON.parse(item) as unknown[])[0] === caseID;
  return retainedWordsWait(noteSurface, ofCase) || retainedWordsWait(reportSurface, ofCase) || retainedWordsWait(withdrawalSurface, ofCase);
}
const emptyNote: SentNoteDraft = { body: '', occurredOn: '' };
// Is the note that was sent among these? Not one that was there before, and
// without a chosen day the server stores the day of posting.
function noteArrived(draft: SentNoteDraft, updates: readonly MemberCaseUpdate[]): boolean {
  const { known, body, occurredOn } = draft;
  return known !== undefined && updates.some(update => !known.includes(update.id) && update.body.trim() === body.trim()
    && (!occurredOn || update.occurredOn === occurredOn));
}
const emptyReport: RetaliationDraft = { incidentAt: '', managementPerson: '', protectedActivity: '', adverseAction: '', requestedSupport: '' };
const emptyWithdrawal: WithdrawalDraft = { reportID: '', reason: '' };
let lastCase: { caseID: string; practice: boolean; retire: () => void } | null = null;

function retireUnsent<T>(key: RetainedDraftKey<Held<T>> | null) {
  const entry = readRetainedDraft(key);
  if (entry && !entry.pending && !entry.value.uncertain) retireRetainedDraft(key);
}

// The route calls this even when the new case is not readable or is loading.
export function retirePreviousMemberCaseDrafts(caseID: string | null, practice: boolean) {
  if (!lastCase || (lastCase.caseID === caseID && lastCase.practice === practice)) return;
  lastCase.retire();
  lastCase = null;
}

// The case as last read; a new object for every read.
type CaseRevision = { updates?: readonly { id: string }[] };
type Props = {
  caseID: string;
  actorID: string;
  sessionID: string | null;
  viewerZone: string | null;
  retryClock: () => void;
  caseVerified: boolean;
  caseRevision: CaseRevision;
  writer: MobileSessionWriter;
  clientForSession: (session: Session) => SupabaseClient;
  prepareNoteRefresh: () => (updates: MemberCaseUpdate[]) => boolean;
  /**
   * On the case screen the note sits under Timeline and the retaliation reports
   * under Safety. Both cards stay mounted under one scope, so a draft, a
   * pending write and the session checks hold while the other section shows.
   * Left out, both show.
   */
  shown?: { note: boolean; safety: boolean };
};

export function MemberCaseActions(props: Props) {
  const app = useApp();
  const selectedChapter = app.chapterMemberships?.find(row => row.selected);
  const chapterID = selectedChapter && (!selectedChapter.organizationID || selectedChapter.organizationID === app.organizationID)
    ? selectedChapter.chapterID : null;
  const practice = Boolean(app.sampleHat || app.storeDemo || app.sharedDemoVisit);
  const scope: MemberCaseScope = {
    actorID: props.actorID, sessionID: props.sessionID, organizationID: app.organizationID, chapterID,
    caseID: props.caseID, practice,
  };
  // Hat and language are presentation choices. Neither changes ownership of
  // a member's own case, in-flight request, draft, or published recovery read.
  const access = JSON.stringify([scope.actorID, scope.sessionID, scope.organizationID, scope.chapterID, practice]);
  const item = JSON.stringify([scope.caseID, practice]);
  return <ScopedMemberCaseActions key={JSON.stringify([access, item])} {...props} scope={scope} access={access} item={item} />;
}

function ScopedMemberCaseActions({ scope, access, item, writer, clientForSession, prepareNoteRefresh, viewerZone, retryClock, caseVerified, caseRevision, shown }: Props & {
  scope: MemberCaseScope; access: string; item: string;
}) {
  const app = useApp();
  const { language, regionalFormats } = useNativeUi();
  const copy = memberCaseActionsCopy[language];
  const router = useRouter();
  const getSwitch = useCallback(() => resumeDraftChapterSwitch(scope.actorID, scope.sessionID), [scope.actorID, scope.sessionID]);
  const chapterSwitch = useSyncExternalStore(subscribeResumeDrafts, getSwitch, getSwitch);
  const operable = app.mode === 'authenticated' && !app.sessionRestricted && !app.sessionRestrictionPending
    && !app.signOutBusy && !app.locked && !app.privacyCovered && !app.assuranceUnavailable
    && !chapterSwitch.pending && caseVerified
    && (!app.resumeDraftReads || (app.resumeDraftReads.dashboard && app.resumeDraftReads.memberships && app.resumeDraftReads.staff))
    && Boolean(scope.sessionID && scope.organizationID && scope.chapterID);
  const allowed = useRef(false);
  useLayoutEffect(() => { allowed.current = operable; }, [operable]);
  const requests = useRequestGeneration(access);
  const sameLogin = app.captureAccountSessionGuard(scope.actorID);

  const rememberCase = useEffectEvent(() => {
    const note = retainedDraftKey(app, noteSurface, item, draftScope);
    const report = retainedDraftKey(app, reportSurface, item, draftScope);
    const withdrawal = retainedDraftKey(app, withdrawalSurface, item, draftScope);
    lastCase = { caseID: scope.caseID, practice: scope.practice, retire: () => {
      requests.invalidate();
      // Dispatched attempts stay with their original case and login. Only
      // the old screen's callbacks and ordinary unsent drafts are retired.
      retireUnsent(note); retireUnsent(report); retireUnsent(withdrawal);
    } };
  });
  useLayoutEffect(() => {
    retirePreviousMemberCaseDrafts(scope.caseID, scope.practice);
    if (operable) rememberCase();
  }, [access, item, operable, scope.caseID, scope.practice]);

  function capture(): CaseActionPort {
    const ticket = requests.capture();
    const current = () => ticket.isCurrent() && sameLogin();
    return guardChapterSwitch({ scope, current, canDispatch: () => current() && allowed.current, writer, clientForSession });
  }

  return <>
    <CaseTabPanel shown={shown?.note ?? true} testID="case-member-note">
      <NoteCard item={item} capture={capture} operable={operable} switchRevision={chapterSwitch.revision} copy={copy} viewerZone={viewerZone} retryClock={retryClock} practice={scope.practice} prepareNoteRefresh={prepareNoteRefresh} caseRevision={caseRevision} />
    </CaseTabPanel>
    <CaseTabPanel shown={shown?.safety ?? true} testID="case-member-safety">
    <SafetyCard item={item} capture={capture} operable={operable} copy={copy} viewerZone={viewerZone} practice={scope.practice}
      caseRevision={caseRevision} switchRevision={chapterSwitch.revision} retryClock={retryClock}
      formatTime={(stamp) => viewerZone ? formatZoneInstant(stamp, language, viewerZone, regionalFormats, true) ?? copy.timeUnavailable : copy.timeUnavailable}
      openGuide={regionalFormats?.country === 'US' ? () => router.push(QA_RETALIATION_GUIDE_NATIVE_ROUTE as never) : undefined} />
    </CaseTabPanel>
  </>;
}

type ActionProps = {
  item: string; capture: () => CaseActionPort; operable: boolean; copy: MemberCaseActionsCopy; viewerZone: string | null;
  retryClock: () => void; practice: boolean; switchRevision: number;
};
type Outcome = Awaited<ReturnType<typeof addMemberCaseUpdate>>;
type Refresh = (port: CaseActionPort) => Promise<boolean>;
type Feedback = keyof Pick<MemberCaseActionsCopy, 'noteSaved' | 'reportSaved' | 'reportWithdrawn' | 'practice' | 'savedRefreshFailed' | 'refreshFailed'>;

function useCaseWrite<T>(draft: RetainedDraft<T>, capture: () => CaseActionPort, refresh: Refresh, success: Feedback, recoveryScope: object, onUnverified?: (replaced: boolean) => void, landed?: () => boolean) {
  const held = useRef(false);
  const [busy, setBusy] = useState(false);
  const [readyFor, setReadyFor] = useState<object | null>(null);
  const ready = readyFor === recoveryScope;
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  async function reload() {
    if (held.current) return;
    const port = capture();
    if (!port.canDispatch()) return;
    held.current = true;
    setBusy(true);
    setReadyFor(null);
    setFeedback(null);
    try {
      const published = await refresh(port);
      if (!port.current()) return;
      // Saved: the server said so, or what was sent is in what it shows now.
      if (published && (draft.acknowledged || landed?.())) {
        draft.discard();
        setFeedback(success);
        return;
      }
      setReadyFor(published ? recoveryScope : null);
      if (!published) setFeedback('refreshFailed');
    } finally {
      held.current = false;
      setBusy(false);
    }
  }

  async function send(save: (port: CaseActionPort, value: T, id: string) => Promise<Outcome>, retry = false) {
    if (held.current || draft.acknowledged || draft.pending === 'sending' || (draft.pending === 'uncertain' ? !ready || !retry : retry)) return;
    const port = capture();
    if (!port.canDispatch()) return;
    const attempt = draft.begin();
    if (!attempt) return;
    held.current = true;
    setBusy(true);
    setReadyFor(null);
    setFeedback(null);
    try {
      const answer = await save(port, attempt.value, attempt.key);
      if (answer.kind === 'stale') {
        attempt.settle(answer.replaced ? 'done' : answer.dispatched ? 'uncertain' : { failed: 'verify' });
        if (answer.replaced && port.current()) onUnverified?.(true);
        return;
      }
      if (answer.kind === 'confirmed' && (!answer.verified || !port.current())) {
        attempt.settle('acknowledged');
        if (port.current()) onUnverified?.(false);
        return;
      }
      if (!port.current()) {
        attempt.settle(answer.kind === 'refused' ? { failed: answer.reason } : 'uncertain');
        return;
      }
      if (answer.kind === 'refused') attempt.settle({ failed: answer.reason });
      else if (answer.kind === 'uncertain') attempt.settle('uncertain');
      else if (answer.kind === 'practice') { attempt.settle('done'); setFeedback('practice'); }
      else if (answer.kind === 'confirmed') {
        attempt.settle('done');
        setFeedback(success);
        const published = await refresh(port);
        if (port.current() && !published) setFeedback('savedRefreshFailed');
      }
    } finally {
      held.current = false;
      setBusy(false);
    }
  }

  function discard() {
    draft.discard();
    setReadyFor(null);
    setFeedback(null);
  }

  return {
    send, reload, discard, busy: busy || draft.pending === 'sending', ready: ready && !draft.acknowledged,
    feedback: draft.acknowledged ? 'savedRefreshFailed' as const : feedback,
  };
}

function Status({ message }: { message: string | null }) {
  useAlertAnnouncement(message);
  return message ? <Body fitWords>{message}</Body> : null;
}

function Field({ label, hint, value, change, editable, multiline = true }: {
  label: string; hint: string; value: string; change: (value: string) => void; editable: boolean; multiline?: boolean;
}) {
  const theme = useTheme();
  const reveal = useRevealAboveKeyboard();
  const block = useRef<View>(null);
  return <View ref={block} style={styles.stack}>
    <Body fitWords>{label}</Body>
    <Body muted fitWords>{hint}</Body>
    <TextInput value={value} onChangeText={change} editable={editable} multiline={multiline}
      accessibilityLabel={label} accessibilityHint={hint} onFocus={() => reveal.reveal(block.current)} onBlur={() => reveal.release(block.current)}
      keyboardAppearance={theme.appearance} selectionColor={theme.primary}
      style={[styles.field, multiline && styles.multiline, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
  </View>;
}

function Failure({ failed, copy }: { failed: string | null; copy: MemberCaseActionsCopy }) {
  const message = failed === 'sign-in' ? copy.signIn : failed === 'verify' || failed === 'access' || failed === 'invalid' ? copy[failed] : null;
  return <Status message={message} />;
}

function Recovery({ warning, acknowledged, retry, refresh, ready, busy, blocked, retryBlocked = blocked, onRefresh, onRetry, onDiscard, copy }: {
  warning: string; acknowledged: boolean; retry: string; refresh: string; ready: boolean; busy: boolean; blocked?: string; retryBlocked?: string;
  onRefresh: () => void; onRetry: () => void; onDiscard: () => void; copy: MemberCaseActionsCopy;
}) {
  return <>
    {!acknowledged ? <Status message={warning} /> : null}
    <Button label={refresh} fitWords variant="secondary" onPress={onRefresh} busy={busy} disabled={Boolean(blocked)} disabledReason={blocked} />
    {ready ? <Button label={retry} fitWords variant="secondary" onPress={onRetry} busy={busy} disabled={Boolean(retryBlocked)} disabledReason={retryBlocked} /> : null}
    {!acknowledged ? <Button label={copy.discard} fitWords variant="quiet" onPress={onDiscard} busy={busy} /> : null}
  </>;
}

function DraftStatus({ feedback, failed, copy }: { feedback: Feedback | null; failed: string | null; copy: MemberCaseActionsCopy }) {
  return <>
    <Status message={feedback ? copy[feedback] : null} />
    <Failure failed={failed} copy={copy} />
  </>;
}

function NoteCard({ item, capture, operable, copy, viewerZone, retryClock, practice, switchRevision, prepareNoteRefresh, caseRevision }: ActionProps & Pick<Props, 'prepareNoteRefresh' | 'caseRevision'>) {
  const insets = useSafeAreaInsets();
  const { locale, regionalFormats } = useNativeUi();
  const dates = useMemo(() => mobileRegionalFormatter(locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }, regionalFormats), [locale, regionalFormats]); // utc-day: note date bounds are civil dates, not moments.
  const dateRange = copy.noteDayRange(dates.format(new Date(CASE_NOTE_DATE_RANGE.min)), dates.format(new Date(CASE_NOTE_DATE_RANGE.max)));
  const [open, setOpen] = useKeptOnCasePage(item, 'own note', false);
  const [accessAttempt, setAccessAttempt] = useState(0);
  const recoveryScope = useMemo(() => ({ operable, open, switchRevision, accessAttempt }), [operable, open, switchRevision, accessAttempt]);
  const [proof, setProof] = useState<{ scope: typeof recoveryScope; authorized: boolean } | null>(null);
  const verified = proof?.scope === recoveryScope && proof.authorized;
  const verifyCase = useEffectEvent(() => verifyMemberCaseAccess(capture()));
  useEffect(() => {
    if (!recoveryScope.operable || !recoveryScope.open) return;
    let active = true;
    void verifyCase().then(authorized => { if (active) setProof({ scope: recoveryScope, authorized }); });
    return () => { active = false; };
  }, [recoveryScope]);
  const draft = useRetainedDraft({ surface: noteSurface, item, empty: emptyNote, fresh: verified, scope: draftScope });
  // After a lost answer the refreshed timeline can hold the note already;
  // then it is saved, and saving it again would add it twice.
  const inTimeline = useRef(false);
  const state = useCaseWrite(draft, capture, port => {
    const publish = prepareNoteRefresh();
    inTimeline.current = false;
    return memberCaseRefresh(port, updates => { inTimeline.current = noteArrived(draft.value, updates); return publish(updates); });
  }, 'noteSaved', recoveryScope, undefined, () => inTimeline.current);
  const uncertain = draft.pending === 'uncertain';
  const issue = noteProblem(draft.value);
  const trigger = () => { setOpen(value => !value); };
  const reason = !operable ? copy.verify : issue === 'body' ? copy.range(1, CASE_NOTE_MAX) : issue === 'date' ? dateRange
    : draft.value.occurredOn && !viewerZone ? copy.clockUnavailable : undefined;
  const day = draft.value.occurredOn && viewerZone ? zoneWallClockInstant(Date.parse(`${draft.value.occurredOn}T12:00:00Z`), viewerZone) : null;
  const allowEdit = operable && !state.busy && !uncertain;
  return <Card>
    <Button label={copy.note} fitWords expanded={open} onPress={trigger} variant="quiet" />
    {open ? <>
      <Body muted fitWords>{copy.notePrivacy}</Body>
      {practice ? <Body fitWords>{copy.practice}</Body> : null}
      {!draft.shown || !operable ? <>
        <Status message={!operable || proof?.scope === recoveryScope ? copy.verify : copy.checkingDraft} />
        {operable && proof?.scope === recoveryScope ? <Button label={copy.refreshCase} fitWords variant="secondary"
          onPress={() => setAccessAttempt(attempt => attempt + 1)} /> : null}
      </> : <>
        <Field label={copy.noteBody} hint={copy.range(1, CASE_NOTE_MAX)} value={draft.value.body}
          change={body => draft.set({ body })} editable={allowEdit} />
        <Body muted fitWords>{dateRange}</Body>
        {viewerZone ? <DateTimeField key={viewerZone} label={copy.noteDay} mode="date" value={day}
          valueLabel={draft.value.occurredOn || copy.chooseDay} timeZone={viewerZone} isolatedPickerInsets={insets} disabled={!allowEdit}
          onChange={(value) => { const date = zoneDay(value, viewerZone); if (date) draft.set({ occurredOn: date }); }} />
          : <ClockUnavailable copy={copy} retry={retryClock} />}
        {draft.value.occurredOn && allowEdit ? <Button label={copy.clearDay} fitWords variant="quiet" onPress={() => draft.set({ occurredOn: '' })} /> : null}
        <DraftStatus feedback={state.feedback} failed={draft.failed} copy={copy} />
        {uncertain ? <Recovery warning={copy.uncertainNote} acknowledged={draft.acknowledged} refresh={copy.refreshCase} retry={copy.retryNote} copy={copy}
          ready={state.ready} busy={state.busy} blocked={!operable ? copy.verify : undefined} retryBlocked={reason}
          onRefresh={() => void state.reload()} onRetry={() => void state.send(addMemberCaseUpdate, true)} onDiscard={state.discard} />
          : <>
            <Button label={copy.saveNote} fitWords busy={state.busy} disabled={Boolean(reason)} disabledReason={reason} onPress={() => { draft.set({ known: caseRevision.updates?.map(update => update.id) }); void state.send(addMemberCaseUpdate); }} />
            {draft.value.body || draft.value.occurredOn ? <Button label={copy.discard} fitWords variant="quiet" busy={state.busy} onPress={state.discard} /> : null}
            {state.feedback === 'savedRefreshFailed' || state.feedback === 'refreshFailed' ? <Button label={copy.refreshCase} fitWords variant="secondary"
              busy={state.busy} disabled={!operable} disabledReason={!operable ? copy.verify : undefined} onPress={() => void state.reload()} /> : null}
          </>}
      </>}
    </> : null}
  </Card>;
}

type LoadFailure = 'reportsUnavailable' | 'verify' | 'signIn' | 'access' | 'invalid';
type ReportList = { source: object; rows: RetaliationReport[] | null; failure: LoadFailure | null; loading: boolean; draftVerified: boolean };
function ClockUnavailable({ copy, retry }: { copy: MemberCaseActionsCopy; retry: () => void }) {
  return <><Status message={copy.clockUnavailable} /><Button label={copy.retryClock} fitWords variant="quiet" onPress={retry} /></>;
}

function SafetyCard({ item, capture, operable, copy, viewerZone, retryClock, practice, openGuide, formatTime, caseRevision, switchRevision }: ActionProps & {
  openGuide?: () => void; formatTime: (timestamp: string) => string; caseRevision: CaseRevision;
}) {
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useKeptOnCasePage(item, 'own report', false);
  const [published, setList] = useState<ReportList | null>(null);
  const source = useMemo(() => ({ open, operable, caseRevision, viewerZone, switchRevision }), [open, operable, caseRevision, viewerZone, switchRevision]);
  const reads = useRequestGeneration(source);
  const reading = useRef<object | null>(null);
  const list = published?.source === source ? published : null;
  const [confirmation, setConfirmation] = useState<{ source: object; id: string; key: string } | null>(null);
  const [targetFailure, setTargetFailure] = useState<string | null>(null);
  const [withdrawalRecovered, setWithdrawalRecovered] = useState(false);
  const fresh = Boolean(operable && (list?.rows || practice));
  const draftFresh = operable && (practice || list?.draftVerified === true);
  const report = useRetainedDraft({ surface: reportSurface, item, empty: emptyReport, fresh: draftFresh, scope: draftScope });
  const withdrawal = useRetainedDraft({ surface: withdrawalSurface, item, empty: emptyWithdrawal, fresh: draftFresh, scope: draftScope });
  const refresh = async (port: CaseActionPort) => await read(port) !== null;
  function hideRows(replaced: boolean) {
    setList(previous => previous?.source === source ? {
      source, rows: null, loading: false, failure: replaced ? 'verify' : 'reportsUnavailable',
      draftVerified: !replaced && previous.draftVerified,
    } : previous);
  }
  const sending = useCaseWrite(report, capture, refresh, 'reportSaved', source, hideRows);
  const withdrawing = useCaseWrite(withdrawal, capture, refresh, 'reportWithdrawn', source, hideRows);
  const writeBusy = sending.busy || withdrawing.busy;
  const listBusy = list?.loading === true;
  const canEdit = fresh && !writeBusy && !listBusy;
  const pending = report.pending === 'uncertain';
  const withdrawPending = withdrawal.pending === 'uncertain';
  const issue = retaliationProblem(report.value);

  async function read(port: CaseActionPort) {
    if (reading.current === source || !port.canDispatch() || practice) return null;
    const ticket = reads.capture();
    if (!ticket.isCurrent()) return null;
    const current = () => ticket.isCurrent() && port.current() && port.canDispatch();
    reading.current = source;
    setConfirmation(null);
    setTargetFailure(null);
    setList(previous => ({ source, rows: null, loading: true, failure: null, draftVerified: previous?.source === source && previous.draftVerified }));
    try {
      const result = await listMemberRetaliationReports({ ...port, current, canDispatch: current });
      if (!current()) return null;
      if (result.kind === 'stale') {
        setList({ source, rows: null, failure: 'verify', loading: false, draftVerified: false });
        return null;
      }
      if (result.kind === 'failed') {
        const failure = result.reason === 'unavailable' ? 'reportsUnavailable' : result.reason === 'sign-in' ? 'signIn' : result.reason;
        setList(previous => ({
          source, rows: null, failure, loading: false,
          draftVerified: failure === 'reportsUnavailable' && previous?.source === source && previous.draftVerified,
        }));
        return null;
      }
      setList({ source, rows: result.value, failure: null, loading: false, draftVerified: true });
      return result.value;
    } finally {
      if (reading.current === source) reading.current = null;
      if (current()) setList(previous => previous?.source === source && previous.loading ? { ...previous, loading: false } : previous);
    }
  }

  const loadReports = useEffectEvent(() => { void read(capture()); });
  useEffect(() => { if (source.open && source.operable && !practice) loadReports(); }, [source, practice]);

  const recoverWithdrawal = useEffectEvent(() => {
    withdrawal.discard();
    setWithdrawalRecovered(true);
  });
  const nowWithdrawn = withdrawal.pending === 'uncertain' && !list?.failure
    && (list?.rows?.some(row => row.id === withdrawal.value.reportID && row.status === 'withdrawn') ?? false);
  useEffect(() => { if (nowWithdrawn) recoverWithdrawal(); }, [nowWithdrawn]);

  function disclose() {
    setOpen(!open);
    setConfirmation(null);
  }
  const limit = ({ min, max }: { min: number; max: number }) => min ? copy.range(min, max) : copy.max(max);
  const reportBlock = !operable ? copy.verify : !fresh ? copy.reportsUnavailable : !viewerZone ? copy.clockUnavailable
    : issue === 'incidentAt' ? copy.incidentAtInvalid : issue ? `${copy[issue]}: ${limit(RETALIATION_LIMITS[issue])}`
      : report.value.incidentZone !== viewerZone ? copy.recheckIncidentTime : undefined;
  const otherWrite = !canEdit && operable ? copy.wait : undefined;
  const rows = list?.rows ?? [];
  const withdrawingID = withdrawal.value.reportID;
  const selected = rows.find(row => row.id === withdrawingID);
  const labels = (row: RetaliationReport) => [
    copy.retaliationReport, `${copy.reportedAt}: ${formatTime(row.createdAt)}`, `${copy.incidentAt}: ${formatTime(row.incidentAt)}`,
    ...(row.contentUnavailable ? [copy.reportUnavailable] : [row.managementPerson, row.adverseAction]),
  ];
  const reportLabel = (row: RetaliationReport) => labels(row).join(' · ');
  const labelKey = (row: RetaliationReport) => normalizeCaseMemberLabel(reportLabel(row));
  const ambiguous = (target: RetaliationReport, activeRows: RetaliationReport[]) => {
    const key = labelKey(target);
    return activeRows.some(row => row.id !== target.id && row.status !== 'withdrawn' && row.status !== 'closed' && labelKey(row) === key);
  };
  const targetBlock = (row: RetaliationReport | undefined) => !viewerZone ? copy.clockUnavailable
    : !row || row.status !== 'submitted' ? copy.access : ambiguous(row, rows) ? copy.withdrawAmbiguous : undefined;
  const withdrawBlock = !operable ? copy.verify : listBusy || !fresh || list?.failure ? copy.refreshBeforeWithdrawal : targetBlock(selected);
  const confirming = Boolean(confirmation?.source === source && selected && confirmation.id === selected.id && confirmation.key === labelKey(selected));
  const reviewBlock = withdrawBlock ?? otherWrite ?? (withdrawalProblem(withdrawal.value) ? limit(RETALIATION_LIMITS.reason) : undefined);

  function sendWithdrawal(retry: boolean) {
    if (!selected || withdrawBlock || (!retry && !confirming)) return;
    const expected = labelKey(selected);
    const ticket = reads.capture();
    void withdrawing.send(async (port, value) => {
      // Check the same visible identity again before dispatch. A new peer
      // report, changed label or changed status calls for a fresh decision.
      const currentRows = await read(port);
      const target = currentRows?.find(row => row.id === value.reportID);
      if (!currentRows || !target || target.status !== 'submitted' || labelKey(target) !== expected || ambiguous(target, currentRows)) {
        if (port.current()) setTargetFailure(target && currentRows && ambiguous(target, currentRows) ? copy.withdrawAmbiguous : copy.refreshBeforeWithdrawal);
        return { kind: 'refused', reason: 'verify' };
      }
      return withdrawMemberRetaliationReport({
        ...port, current: () => ticket.isCurrent() && port.current(), canDispatch: () => ticket.isCurrent() && port.canDispatch(),
      }, value);
    }, retry);
  }
  let withdrawalControls: ReactNode = null;
  if (withdrawingID) {
    withdrawalControls = <View style={styles.stack}>
      <Field label={copy.withdrawReason} hint={limit(RETALIATION_LIMITS.reason)} value={withdrawal.value.reason}
        change={reason => { setConfirmation(null); withdrawal.set({ reason }); }} editable={canEdit && !withdrawPending && !confirming} />
      {(confirming || withdrawPending) && selected ? <>
        <Body fitWords>{copy.withdrawHelp}</Body>
        <Body fitWords>{reportLabel(selected)}</Body>
      </> : null}
      <Status message={targetFailure ?? (withdrawPending ? withdrawBlock ?? null : null)} />
      <DraftStatus feedback={withdrawing.feedback} failed={withdrawal.failed} copy={copy} />
      {withdrawPending ? <Recovery warning={copy.uncertainWithdrawal} acknowledged={withdrawal.acknowledged} refresh={copy.refreshReports} retry={copy.retryWithdrawal}
        ready={withdrawing.ready && !withdrawBlock} busy={writeBusy || listBusy} copy={copy} blocked={!operable ? copy.verify : undefined}
        onRefresh={() => void withdrawing.reload()} onRetry={() => sendWithdrawal(true)} onDiscard={withdrawing.discard} />
        : <>
          {confirming ? <Button label={copy.confirmWithdrawal} fitWords variant="danger" busy={writeBusy || listBusy}
            disabled={Boolean(reviewBlock)} disabledReason={reviewBlock} onPress={() => sendWithdrawal(false)} />
            : <Button label={copy.reviewWithdrawal} fitWords variant="secondary" busy={writeBusy || listBusy}
              disabled={Boolean(reviewBlock)} disabledReason={reviewBlock} onPress={() => { if (selected && !reviewBlock) setConfirmation({ source, id: selected.id, key: labelKey(selected) }); }} />}
          <Button label={copy.cancel} fitWords variant="quiet" busy={writeBusy} onPress={() => { setConfirmation(null); setTargetFailure(null); withdrawing.discard(); }} />
        </>}
    </View>;
  }

  return <Card>
    <Button label={copy.safety} fitWords expanded={open} onPress={disclose} variant="quiet" />
    {open ? <>
      <Body muted fitWords>{copy.reportPrivacy}</Body>
      {openGuide ? <>
        <Body muted fitWords>{copy.rightsDisclaimer}</Body>
        <Button label={copy.rightsGuide} fitWords variant="quiet" onPress={openGuide} />
      </> : null}
      {practice ? <Body fitWords>{copy.practice}</Body> : null}
      {!practice && (listBusy || list?.failure || !fresh) ? <Status
        message={listBusy ? copy.reportsLoading : list?.failure ? copy[list.failure] : !operable ? copy.verify : copy.checkingDraft} /> : null}
      {!practice && !fresh && !listBusy && !pending && !withdrawPending ? <Button label={copy.refreshReports} fitWords variant="secondary"
        disabled={!operable} disabledReason={!operable ? copy.verify : undefined} onPress={() => void read(capture())} /> : null}
      {!practice && fresh && !listBusy && !list?.failure && rows.length === 0 ? <Body muted fitWords>{copy.reportsEmpty}</Body> : null}
      {rows.map(row => <View style={styles.stack} key={row.id}>
        <Body fitWords>{row.status === 'unknown' ? copy.reportStateUnknown : copy[row.status]}</Body>
        <Body fitWords>{reportLabel(row)}</Body>
        {withdrawal.shown && row.id === withdrawingID ? withdrawalControls
          : withdrawal.shown && row.status === 'submitted' && !withdrawingID ? <Button label={copy.withdraw} fitWords variant="quiet" busy={writeBusy}
            disabled={Boolean(otherWrite || list?.failure || targetBlock(row))}
            disabledReason={otherWrite ?? (list?.failure ? copy.refreshBeforeWithdrawal : targetBlock(row))}
            onPress={() => { setTargetFailure(null); setWithdrawalRecovered(false); withdrawal.set({ reportID: row.id }); }} /> : null}
      </View>)}
      {withdrawal.shown && withdrawingID && !selected ? withdrawalControls : null}
      {!withdrawingID ? <DraftStatus feedback={withdrawalRecovered ? 'reportWithdrawn' : withdrawing.feedback} failed={withdrawal.failed} copy={copy} /> : null}
      {!report.shown && sending.feedback ? <DraftStatus feedback={sending.feedback} failed={null} copy={copy} /> : null}
      {report.shown ? <>
        <Heading level={3} fitWords>{copy.submitReport}</Heading>
        {RETALIATION_FIELDS.map(key => <Field key={key} label={copy[key]} hint={limit(RETALIATION_LIMITS[key])} value={report.value[key]}
          change={value => report.set({ [key]: value })} editable={canEdit && !pending} multiline={key !== 'managementPerson'} />)}
        {viewerZone ? <DateTimeField key={viewerZone} label={`${copy.incidentAt} · ${zoneLabel(report.value.incidentAt || new Date(), viewerZone) ?? viewerZone}`} timeZone={viewerZone} isolatedPickerInsets={insets}
          value={report.value.incidentAt ? new Date(report.value.incidentAt) : null} disabled={!canEdit || pending}
          onChange={date => report.set({ incidentAt: date.toISOString(), incidentZone: viewerZone })} />
          : <ClockUnavailable copy={copy} retry={retryClock} />}
        <DraftStatus feedback={sending.feedback} failed={report.failed} copy={copy} />
        {pending ? <Recovery warning={copy.uncertainReport} acknowledged={report.acknowledged} refresh={copy.refreshReports} retry={copy.retryReport} copy={copy}
          ready={sending.ready && !list?.failure} busy={writeBusy || listBusy} blocked={!operable ? copy.verify : undefined}
          onRefresh={() => void sending.reload()} onRetry={() => void sending.send(submitMemberRetaliationReport, true)} onDiscard={sending.discard} />
          : <>
            <Button label={copy.submitReport} fitWords busy={writeBusy || listBusy} disabled={Boolean(reportBlock)} disabledReason={reportBlock} onPress={() => void sending.send(submitMemberRetaliationReport)} />
            {Object.values(report.value).some(Boolean) ? <Button label={copy.discard} fitWords variant="quiet" busy={writeBusy} onPress={sending.discard} /> : null}
          </>}
      </> : null}
      {!practice && !pending && !withdrawPending && fresh ? <Button label={copy.refreshReports} fitWords variant="secondary" busy={writeBusy || listBusy}
        disabled={!operable} disabledReason={!operable ? copy.verify : undefined} onPress={() => void read(capture())} /> : null}
    </> : null}
  </Card>;
}

const styles = StyleSheet.create({
  stack: { gap: spacing.sm },
  field: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16 },
  multiline: { minHeight: minimumTouchTarget * 2, textAlignVertical: 'top' },
});
