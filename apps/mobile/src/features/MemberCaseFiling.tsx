import { readRetainedDraft, retainedDraftKey, resumeDraftChapterSwitch, subscribeResumeDrafts } from '../lib/resumeDraftHolder';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, Keyboard, StyleSheet, View } from 'react-native';

import { caseTypeChoices } from '../../../../src/lib/caseTypes.js';
import { zoneForGroup } from '../../../../src/lib/groupTimeZoneModel.js';
import { addDays, zoneDay } from '../../../../src/lib/zoneTime.js';
import { BottomSheet } from '../components/BottomSheet';
import { DateField, calendarDayDate } from '../components/DateField';
import { Text, TextInput } from '../components/Text';
import { Body, Button, Card, Heading, Notice } from '../components/ui';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { memberCaseTypeLabel } from '../lib/caseStepLabels';
import { deviceCalendarDay } from '../lib/evidenceTimestamp';
import { endSentFiling, forgetSentFilings, memberCaseFilingSurface, readSentFilings, subscribeSentFilings, trackSentFiling } from '../lib/memberCaseFilingDraft';
import { memberCaseFilingScope, memberCaseFilingShown } from '../lib/memberCaseFilingAccess';
import { useRetainedDraft } from '../lib/retainedDraft';
import { useLoginID } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { useZoneCalendarDay } from '../lib/useZoneCalendarDay';
import { CASE_FILING_LIMITS, EMPTY_MEMBER_CASE_DRAFT, fileMemberCase, type FilingRefusal, type MemberCaseFilingClient, type MemberCaseDraft, type MemberCaseReceipt, type MemberCaseScope } from '../services/memberCaseFiling';
import { clearOrganizationCaseTypes, useOrganizationCaseTypeRead } from '../services/organizationCaseTypes';
import { useApp } from '../state/AppProvider';
import { SystemBButtons } from '../theme/buttonSystem';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { useTheme } from '../theme/ThemeProvider';
import { BallotRetaliationGuide } from './BallotRetaliationGuide';
import { memberCaseAudience, memberCaseAudienceSummary, memberCaseFilingCopy, memberCaseReaders } from './memberCaseFilingCopy';
import { CaseReaderFilingNotice } from './CaseReaderNotice';

type EditorProps = {
  writer: { readonly userId: string | null; client(): Promise<MemberCaseFilingClient>; check(): Promise<'current' | 'changed' | 'unavailable'> };
  onRefresh: (scope: MemberCaseScope) => Promise<boolean>;
  onOpenCase: (caseId: string) => void;
  /** The person chose Open a case under + or on My work: the form opens once. */
  requested?: boolean;
  onRequested?: () => void;
};
type Outcome = MemberCaseReceipt | 'practice';
type Step = 0 | 1 | 2;
// The database takes an incident up to ten years back and one day ahead, and a
// deadline within ten years either way (open_member_case).
const DATE_RANGE_DAYS = 3650;

export function MemberCaseFiling(props: EditorProps) {
  const app = useApp();
  const { language } = useNativeUi();
  const userId = app.session?.user.id;
  const sessionId = useLoginID();
  const readSwitch = useCallback(() => resumeDraftChapterSwitch(userId, sessionId), [userId, sessionId]);
  const { revision: switchGeneration, pending: switching } = useSyncExternalStore(subscribeResumeDrafts, readSwitch, readSwitch);
  const practice = Boolean(app.sampleHat || app.storeDemo || app.sharedDemoVisit);
  const shown = memberCaseFilingShown(app);
  const scope = memberCaseFilingScope(app);
  const refused = shown && (!scope || switching);
  const { requested, onRequested } = props;
  // A request the page cannot take ends here, so the form never opens later on
  // its own, for another chapter.
  useEffect(() => { if (requested && refused) onRequested?.(); }, [requested, refused, onRequested]);
  if (!shown) return null;
  const copy = memberCaseFilingCopy[language];
  // Reset the sheet on a changed view or login; the holder gives the draft
  // its own member scope so a reset does not discard the text or retry lock.
  const item = JSON.stringify([app.notificationHistoryScope, userId, app.organizationID, scope?.chapterId, practice]);
  return <SystemBButtons>{scope && !switching ? <>
    <FilingEditor key={JSON.stringify([item, switchGeneration])} {...props} item={item} scope={scope} sessionId={sessionId} practice={practice} />
  </> : (
    <Button label={copy.open} disabled disabledReason={switching ? copy.switchingChapter : copy.scopeUnavailable} fitWords onPress={() => {}} />
  )}</SystemBButtons>;
}

const lateFilingOwner = (scope: MemberCaseScope, sessionId: string | null) =>
  JSON.stringify([scope.userId, sessionId, scope.organizationId, scope.chapterId]);

function useSentFilings(owner: string) {
  const read = useCallback(() => readSentFilings(owner), [owner]);
  return useSyncExternalStore(subscribeSentFilings, read, read);
}

function FilingEditor({ item, scope, sessionId, practice, writer, onRefresh, onOpenCase, requested, onRequested }: EditorProps & {
  item: string; scope: MemberCaseScope; sessionId: string | null; practice: boolean;
}) {
  const app = useApp();
  const theme = useTheme();
  const { language, locale, regionalFormats, catalogLabel, t } = useNativeUi();
  const copy = memberCaseFilingCopy[language];
  const latestCopy = useRef(copy);
  const announce = useAccessibilityAnnouncementQueue(item);
  const entry = useRef<View>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => { latestCopy.current = copy; }, [copy]);
  const draftItem = practice ? 'practice-case' : 'new-case';
  const draft = useRetainedDraft({ surface: memberCaseFilingSurface, item: draftItem, scope: 'member-chapter', empty: EMPTY_MEMBER_CASE_DRAFT, fresh: true });
  const owner = lateFilingOwner(scope, sessionId);
  const filings = useSentFilings(owner);
  const [open, setOpen] = useState(false);
  const openRef = useRef(open);
  useLayoutEffect(() => { openRef.current = open; }, [open]);
  const catalogRead = useOrganizationCaseTypeRead(open && !practice ? app : null);
  const catalogStatus = catalogRead.status;
  const caseTypes = catalogRead.catalog;
  const [step, setStep] = useState<Step>(0);
  const [choosingType, setChoosingType] = useState(false);
  const [showFiling, setShowFiling] = useState(false);
  const [disclosure, setDisclosure] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [checkingCases, setCheckingCases] = useState(false);
  const [checkedCases, setCheckedCases] = useState<{ previousCaseID: string | null } | null>(null);
  const [refreshError, setRefreshError] = useState(false);
  const checkingRef = useRef(false);
  const navigateOnClose = useRef<(() => void) | null>(null);
  const { value } = draft;
  const types: string[] = practice || caseTypes ? caseTypeChoices(caseTypes) : [];
  const catalogProblem = !practice && catalogStatus !== 'ready'
    ? catalogStatus === 'failed' ? copy.catalogFailed : copy.catalogLoading
    : !types.length ? copy.noTypes : undefined;
  const defaultType = types.includes('Other') ? 'Other' : '';
  const chosenType = value.caseType || defaultType;
  const typeAvailable = types.includes(chosenType);
  const typeLabel = (key: string) => memberCaseTypeLabel(key, catalogLabel, { catalog: caseTypes, language });
  const uncertain = draft.pending === 'uncertain';
  const sending = draft.pending === 'sending';
  // The answer was lost, and by now the list holds a case with these words that
  // was not in it before: that is the case, and opening it again makes a second.
  const landed = uncertain && value.known ? app.dashboard?.cases?.find((listed) => !value.known?.includes(listed.id)
    && (listed.ownerID ?? scope.userId) === scope.userId && listed.title.trim() === value.title.trim()) ?? null : null;
  const landedID = landed?.id ?? null;
  // Only this draft's attempt is accounted for. A lost filing from before a
  // chapter switch can still need its own warning, even when this one was seen.
  const landedAttempt = landed ? readRetainedDraft(retainedDraftKey(app, memberCaseFilingSurface, draftItem, 'member-chapter'))?.value.attempt : null;
  useEffect(() => { if (landedID) announce(latestCopy.current.landed); }, [landedID, announce]);
  // A newly found case already speaks for the refresh. A completed press still
  // says the list refreshed when that same case was already on screen.
  const announceRefresh = useEffectEvent((previousCaseID: string | null) => {
    if (!landedID || landedID === previousCaseID) announce(latestCopy.current.refreshed);
  });
  useEffect(() => {
    if (checkedCases) announceRefresh(checkedCases.previousCaseID);
  }, [checkedCases]);
  const endings = [...new Set(filings.filter(({ id }) => id !== landedAttempt).map(({ state }) => state))].filter((state) => state !== 'sending');
  // On its way without a draft: sent before a chapter switch.
  const elsewhere = !sending && filings.some(({ state }) => state === 'sending');
  const heldFailure = draft.failed && Object.hasOwn(copy.refusal, draft.failed) ? copy.refusal[draft.failed as FilingRefusal] : null;
  const over = (field: keyof typeof CASE_FILING_LIMITS) => [...value[field].trim()].length > CASE_FILING_LIMITS[field];
  const tooLong = (field: keyof typeof CASE_FILING_LIMITS) => copy.tooLong(CASE_FILING_LIMITS[field]);
  const dateInvalid = (field: 'incidentDate' | 'deadline') => Boolean(value[field].trim() && !calendarDayDate(value[field]));
  // The chapter's own calendar day, as the database reads it. Without a clock
  // from the server the database decides. The range is stated under each date
  // and checked here, not given to the calendar: it would open an empty field
  // on the earliest day, ten years back.
  const { zones, resolvedViewerZone } = useSessionViewerTimeZone();
  const zone: string | null = resolvedViewerZone ? String(zoneForGroup(zones, { chapterId: scope.chapterId })) : null;
  const now = useZoneCalendarDay(zone ? [zone] : []);
  const today: string | null = zone ? String(zoneDay(now, zone)) : null;
  const dateRange: Record<'incidentDate' | 'deadline', [string, string]> | null = today ? {
    incidentDate: [String(addDays(today, -DATE_RANGE_DAYS)), String(addDays(today, 1))],
    deadline: [String(addDays(today, -DATE_RANGE_DAYS)), String(addDays(today, DATE_RANGE_DAYS))],
  } : null;
  const dateOutside = (field: 'incidentDate' | 'deadline') => Boolean(dateRange && value[field].trim()
    && (value[field].trim() < dateRange[field][0] || value[field].trim() > dateRange[field][1]));
  const factsProblem = !value.title.trim() ? copy.refusal.title : over('title') ? tooLong('title')
    : over('description') ? tooLong('description') : dateInvalid('incidentDate') ? copy.dateInvalid
      : dateOutside('incidentDate') ? copy.refusal.incidentDate : undefined;
  const contractProblem = catalogProblem || (!typeAvailable ? copy.requiredType
    : dateInvalid('deadline') ? copy.dateInvalid
      : dateOutside('deadline') ? copy.refusal.deadline : undefined);
  const reviewProblem = factsProblem || contractProblem || (over('remedySought') ? tooLong('remedySought') : undefined);
  const retryProblem = catalogProblem || (!typeAvailable ? copy.retryTypeUnavailable : undefined);
  const changeStep = (next: Step) => {
    Keyboard.dismiss();
    setStep(next);
    announce(`${latestCopy.current.progress(next + 1)}. ${latestCopy.current.steps[next]}`);
  };
  const close = () => { Keyboard.dismiss(); setOpen(false); setChoosingType(false); };
  const goToList = () => { setOutcome(null); setRefreshError(false); setStep(0); close(); };

  function captureOwner() {
    const snapshot = () => resumeDraftChapterSwitch(scope.userId, sessionId);
    const switchAt = snapshot();
    const login = app.captureAuthenticatedSessionGuard();
    const account = app.captureAccountSessionGuard(scope.userId);
    return () => login() && account() && switchAt === snapshot() && !switchAt.pending;
  }

  async function submit(retry: boolean) {
    if (!draft.shown || sending || checkingRef.current
      || (uncertain ? !retry || !(checkedCases || landed) || Boolean(retryProblem) : retry || Boolean(reviewProblem))) return;
    const owns = captureOwner();
    if (!owns()) return;
    if (!retry && !practice) draft.set({ known: app.dashboard?.cases?.map(({ id }) => id) });
    const attempt = draft.begin();
    if (!attempt) return;
    if (!practice) trackSentFiling(owner, attempt.key);
    Keyboard.dismiss();
    setCheckedCases(null);
    setRefreshError(false);
    if (!practice) announce(latestCopy.current.busy);
    const result = await fileMemberCase({
      scope, practice,
      isCurrent: () => owns() && attempt.isRetained(),
      client: () => writer.userId === scope.userId ? writer.client() : Promise.resolve(null),
      sessionUnavailable: async () => await writer.check() === 'unavailable',
    }, { ...attempt.value, caseType: chosenType });

    if (result.kind === 'practice') {
      if (!attempt.settle('done') || !owns() || !mounted.current) return;
      setOutcome('practice');
      announce(latestCopy.current.practiceDone);
      return;
    }
    // A sign-in check, an app switch or a chapter switch may have interrupted
    // the wait. Use the server's answer when it gave one; with none, nothing
    // was sent.
    const answer = result.kind === 'retired' ? result.answer ?? { kind: 'refused' as const, reason: 'sessionInterrupted' as const } : result;
    const kept = attempt.settle(answer.kind === 'confirmed' ? 'done' : answer.kind === 'refused' ? { failed: answer.reason } : 'uncertain');
    const here = kept && mounted.current && owns();
    const words = latestCopy.current;
    // Said on My cases whenever the person is not looking at the form: closed,
    // left, or in another chapter. A refused retry says nothing about the
    // first attempt, which may have opened a case.
    const sayLater = () => endSentFiling(owner, attempt.key, answer.kind === 'refused' && retry ? 'unconfirmed' : answer.kind);
    const seen = () => forgetSentFilings(owner, ({ id }) => id === attempt.key);
    if (answer.kind === 'confirmed') {
      if (!here) {
        sayLater();
        if (mounted.current) goToList();
        // A resume that is reading the dashboard already must not be overtaken.
        if (kept && owns()) await refreshList();
        return;
      }
      if (openRef.current) seen(); else sayLater();
      setOutcome(answer.receipt);
      announce(words.confirmed);
      const refreshed = await refreshList();
      if (!refreshed && owns() && mounted.current) {
        setRefreshError(true);
        announce(latestCopy.current.receiptRefreshFailed);
      }
      return;
    }
    if (here && openRef.current) seen(); else sayLater();
    // Also for a form that is opened again later: the refused type is gone.
    if (answer.kind === 'refused' && answer.reason === 'type') clearOrganizationCaseTypes();
    if (!kept || !mounted.current) return;
    if (answer.kind === 'refused') {
      if (answer.reason === 'type') catalogRead.retry();
      if (!retry) {
        if (['title', 'description', 'incidentDate'].includes(answer.reason)) setStep(0);
        if (['type', 'deadline'].includes(answer.reason)) setStep(1);
      }
      announce(words.refusal[answer.reason]);
    } else announce(words.uncertain);
  }

  async function refreshList() {
    try {
      return await onRefresh(scope);
    } catch { // swallow-ok: return a failed refresh so the owning panel explains it in the member’s language
      return false;
    }
  }

  async function checkMyCases() {
    if (checkingRef.current) return;
    const owns = captureOwner();
    if (!owns()) return;
    // Also asked on My cases itself: a form opened meanwhile stays open.
    const fromSheet = openRef.current;
    checkingRef.current = true;
    setCheckingCases(true);
    setCheckedCases(null);
    setRefreshError(false);
    announce(latestCopy.current.refreshing);
    try {
      const refreshed = await refreshList();
      if (!mounted.current) return;
      if (refreshed && owns()) {
        // Leave the sheet so the member can actually inspect the refreshed
        // list. Opening the retained draft again reveals the separate retry.
        setCheckedCases({ previousCaseID: landedID });
        if (fromSheet) close();
      } else {
        setRefreshError(true);
        announce(latestCopy.current.refreshFailed);
      }
    } finally {
      checkingRef.current = false;
      if (mounted.current) setCheckingCases(false);
    }
  }

  function openForm() {
    navigateOnClose.current = null;
    if (outcome) forgetSentFilings(owner, ({ state }) => state === 'confirmed');
    setOpen(true);
    setShowFiling(Boolean(value.filingStatus || value.deadline));
  }
  const takeRequest = useRef(() => {});
  useLayoutEffect(() => { takeRequest.current = () => {
    onRequested?.();
    // A case on its way keeps the form shut, as its button does; the page says so.
    if (!elsewhere && captureOwner()()) openForm();
  }; });
  useEffect(() => { if (requested) takeRequest.current(); }, [requested]);

  function discard() {
    const owns = captureOwner();
    Alert.alert(copy.discardTitle, uncertain ? copy.discardUncertain : copy.discardBody, [
      { text: copy.keep, style: 'cancel' },
      { text: copy.confirmDiscard, style: 'destructive', onPress: () => {
        if (!owns() || !mounted.current) return;
        draft.discard();
        forgetSentFilings(owner, ({ state }) => state === 'refused');
        setCheckedCases(null);
        setRefreshError(false);
        setShowFiling(false);
        setDisclosure(false);
        goToList();
      } },
    ]);
  }

  // The sent case is open: its form is done with, whichever way it is left.
  function finishLanded(caseId: string | null) {
    const owns = captureOwner();
    navigateOnClose.current = () => {
      if (!owns() || !mounted.current) return;
      draft.discard();
      forgetSentFilings(owner, ({ id }) => id === landedAttempt);
      setCheckedCases(null);
      setStep(0);
      if (caseId) onOpenCase(caseId);
    };
    if (open) { setRefreshError(false); close(); return; }
    navigateOnClose.current();
    navigateOnClose.current = null;
  }

  function askAgain() {
    Alert.alert(copy.againTitle, copy.againBody, [
      { text: copy.againCancel, style: 'cancel' },
      { text: copy.retry, onPress: () => { if (mounted.current) void submit(true); } },
    ]);
  }

  const details = [
    [copy.title, value.title.trim()], [copy.description, value.description.trim()],
    [copy.incidentDate, deviceCalendarDay(value.incidentDate, locale, { dateOnly: true, regionalFormats })],
    [copy.type, chosenType ? typeLabel(chosenType) : null],
    [copy.filingStatus, value.filingStatus ? copy[value.filingStatus] : null],
    [copy.deadline, deviceCalendarDay(value.deadline, locale, { dateOnly: true, regionalFormats })],
  ] as const;
  const busyLabel = checkingCases ? copy.refreshing : copy.busy;
  const refreshButton = <Button label={copy.refresh} busy={checkingCases} variant="secondary" onPress={() => void checkMyCases()} fitWords />;
  const discardButton = <Button label={copy.discard} variant="destructive" disabled={checkingCases} disabledReason={busyLabel} onPress={discard} fitWords />;
  const catalogFeedback = !practice && catalogStatus === 'failed' ? <>
    <Notice accessibilityRole="alert">{copy.catalogFailed}</Notice>
    <Button label={copy.retryCatalog} variant="secondary" fitWords onPress={catalogRead.retry} />
  </> : !practice && catalogStatus === 'loading' ? <Notice>{copy.catalogLoading}</Notice>
    : !practice && !types.length ? <>
      <Notice>{copy.noTypes}</Notice>
      <Button label={copy.retryCatalog} variant="secondary" fitWords onPress={catalogRead.retry} />
    </> : null;

  const endingLines = endings.length ? <Card>
    {endings.map((state) => <Notice key={state} accessibilityRole="alert">{copy.late[state]}</Notice>)}
    {endings.includes('confirmed') && !open && refreshError ? <Notice announce={false} accessibilityRole="alert">{copy.listRefreshFailed}</Notice> : null}
    {endings.includes('confirmed') ? refreshButton : null}
    <Button label={copy.lateDone} variant="secondary" fitWords onPress={() => forgetSentFilings(owner, ({ state }) => state !== 'sending')} />
  </Card> : null;

  return <>
    {filings.some(({ state }) => state === 'sending') && !open ? <Notice>{copy.late.sending}</Notice> : null}
    {open ? null : endingLines}
    {landed && !open ? <Card>
      <Body>{copy.landed}</Body>
      <Body muted>{landed.reference}</Body>
      <CaseReaderFilingNotice practice={practice} caseId={landed.id} />
      <Button label={copy.openNew} fitWords onPress={() => finishLanded(landed.id)} />
    </Card> : null}
    <Button label={outcome ? copy.receipt : uncertain ? copy.resume : copy.open} focusRef={entry} fitWords variant={landed ? 'secondary' : 'primary'}
      disabled={elsewhere} disabledReason={elsewhere ? copy.late.sending : undefined} onPress={() => {
      if (!captureOwner()()) return;
      openForm();
    }} />
    <BottomSheet open={open} title={choosingType ? copy.chooseType : copy.open} onClose={close} returnFocusRef={entry}
      page={outcome ? 'receipt' : landed ? 'landed' : uncertain ? 'uncertain' : choosingType ? 'types' : step} onClosed={() => {
      const afterClose = navigateOnClose.current;
      navigateOnClose.current = null;
      afterClose?.();
    }} testID="member-case-filing">
      {endingLines}
      {outcome ? <>
        <Body muted>{copy.progress(4)}</Body>
        <Heading level={2} fitWords>{outcome === 'practice' ? copy.practiceDone : copy.confirmed}</Heading>
        {outcome !== 'practice' ? <>
          <Body muted>{copy.reference}</Body>
          <Body>{outcome.caseNumber ?? copy.pendingReference}</Body>
          <CaseReaderFilingNotice caseId={outcome.caseId} />
          {refreshError ? <Notice announce={false} accessibilityRole="alert">{copy.receiptRefreshFailed}</Notice> : null}
          <Button label={copy.openNew} fitWords onPress={() => {
            const owns = captureOwner();
            navigateOnClose.current = () => { if (owns() && mounted.current) onOpenCase(outcome.caseId); };
            goToList();
          }} />
        </> : null}
        <Button label={copy.return} variant="secondary" fitWords onPress={goToList} />
      </> : sending ? <Button label={copy.busy} busy fitWords onPress={() => {}} /> : !draft.shown ? <>
        <Notice announce={false}>{refreshError ? copy.refreshFailed : draft.checkFailed ? copy.checkFailed : copy.checking}</Notice>
        {draft.checkFailed || refreshError || checkingCases ? refreshButton : null}
      </> : landed ? <>
        <Heading level={2} fitWords>{copy.landed}</Heading>
        <Body>{value.title}</Body>
        <Body muted>{copy.reference}</Body>
        <Body>{landed.reference}</Body>
        {open ? <CaseReaderFilingNotice practice={practice} caseId={landed.id} /> : null}
        {heldFailure ? <Notice announce={false} accessibilityRole="alert">{heldFailure}</Notice> : null}
        <Button label={copy.openNew} fitWords onPress={() => finishLanded(landed.id)} />
        <Button label={copy.return} variant="secondary" fitWords onPress={() => finishLanded(null)} />
        <Button label={copy.retry} variant="quiet" disabled={checkingCases || Boolean(retryProblem)} disabledReason={checkingCases ? copy.refreshing : retryProblem} fitWords onPress={askAgain} />
      </> : uncertain ? <>
        <Notice announce={false} accessibilityRole="alert">{copy.uncertain}</Notice>
        <Body>{value.title}</Body>
        {heldFailure ? <Body>{heldFailure} {copy.stillUncertain}</Body> : null}
        {refreshError ? <Notice announce={false} accessibilityRole="alert">{copy.refreshFailed}</Notice> : null}
        {refreshButton}
        {checkedCases ? <>
          {catalogFeedback}
          <Button label={copy.retry} disabled={Boolean(retryProblem)} disabledReason={retryProblem} fitWords onPress={() => void submit(true)} />
        </> : null}
        {discardButton}
      </> : choosingType ? <>
        {defaultType ? <Button label={copy.unspecified} variant="secondary" selected={!value.caseType} fitWords onPress={() => { draft.set({ caseType: '' }); setChoosingType(false); }} /> : null}
        {types.map((type) => <Button key={type} label={typeLabel(type)} variant="secondary" selected={value.caseType === type} fitWords
          onPress={() => { draft.set({ caseType: type }); setChoosingType(false); }} />)}
        {catalogFeedback ?? (catalogProblem ? <Body>{catalogProblem}</Body> : null)}
        <Button label={copy.back} variant="quiet" fitWords onPress={() => setChoosingType(false)} />
      </> : <>
        {practice ? <Body muted>{copy.practice}</Body> : null}
        <Body muted>{copy.progress(step + 1)}</Body>
        <Heading level={2} fitWords>{copy.steps[step]}</Heading>
        {heldFailure ? <Notice announce={false} accessibilityRole="alert">{heldFailure}</Notice> : null}
        {step > 0 ? catalogFeedback : null}
        {step === 0 ? <>
          <Body muted>{copy.facts}</Body>
          <FilingText label={copy.title} value={value.title} limit={CASE_FILING_LIMITS.title} onChange={(title) => draft.set({ title })} />
          <FilingText label={copy.description} value={value.description} limit={CASE_FILING_LIMITS.description} multiline onChange={(description) => draft.set({ description })} />
          <FilingDate label={copy.incidentDate} help={copy.incidentHelp} error={dateOutside('incidentDate') ? copy.refusal.incidentDate : null} value={value.incidentDate} onChange={(incidentDate) => draft.set({ incidentDate })} />
        </> : step === 1 ? <>
          <Text style={[styles.label, { color: theme.foreground }]}>{copy.type}</Text>
          {defaultType ? <Body muted>{copy.typeHelp}</Body> : null}
          <Button label={value.caseType ? typeLabel(value.caseType) : defaultType ? copy.unspecified : copy.chooseType}
            accessibilityLabel={`${copy.type}: ${value.caseType ? typeLabel(value.caseType) : defaultType ? copy.unspecified : copy.chooseType}`}
            variant="secondary" disabled={Boolean(catalogProblem)} disabledReason={catalogProblem} fitWords onPress={() => { Keyboard.dismiss(); setChoosingType(true); }} />
          <Button label={copy.filing} expanded={showFiling} variant="quiet" fitWords onPress={() => setShowFiling(!showFiling)} />
          {showFiling ? <>
            <Body muted>{copy.filingHelp}</Body>
            <Text style={[styles.label, { color: theme.foreground }]}>{copy.filingStatus}</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel={copy.filingStatus} style={styles.group}>
              {(['', 'informal', 'filed'] as const).map((filingStatus) => <Button key={filingStatus} label={filingStatus ? copy[filingStatus] : copy.unspecified}
                variant="secondary" selected={value.filingStatus === filingStatus} fitWords onPress={() => draft.set({ filingStatus })} />)}
            </View>
            <FilingDate label={copy.deadline} help={copy.deadlineHelp} error={dateOutside('deadline') ? copy.refusal.deadline : null} value={value.deadline} onChange={(deadline) => draft.set({ deadline })} />
          </> : null}
        </> : <>
          <FilingText label={copy.remedy} value={value.remedySought} limit={CASE_FILING_LIMITS.remedySought} multiline onChange={(remedySought) => draft.set({ remedySought })} />
          <Card>
            <Heading level={3} fitWords>{copy.review}</Heading>
            {details.map(([label, text]) => <View key={label} style={styles.detail}><Body muted>{label.replace(/ \([^)]*\)$/u, '')}</Body><Body>{text || copy.none}</Body></View>)}
          </Card>
          <CaseReaderFilingNotice practice={practice} />
          <Heading level={3} fitWords>{t('Who can see this issue')}</Heading>
          <Body>{t(memberCaseReaders)}</Body>
          <Button label={t('See exact access details')} expanded={disclosure} variant="quiet" fitWords onPress={() => setDisclosure(!disclosure)} />
          {disclosure ? <><Body>{t(memberCaseAudienceSummary)}</Body><Body>{t(memberCaseAudience)}</Body></> : null}
          <BallotRetaliationGuide show leave={(go) => { navigateOnClose.current = go; close(); }} />
        </>}
        {step === 2
          ? <Button label={practice ? copy.practiceSubmit : copy.submit} disabled={checkingCases || Boolean(reviewProblem)} disabledReason={checkingCases ? copy.refreshing : reviewProblem} fitWords onPress={() => void submit(false)} />
          : <Button label={copy.next} disabled={Boolean(step === 0 ? factsProblem : contractProblem)} disabledReason={step === 0 ? factsProblem : contractProblem}
            fitWords onPress={() => changeStep(step === 0 ? 1 : 2)} />}
        {step > 0 ? <Button label={copy.back} variant="quiet" fitWords onPress={() => changeStep(step === 2 ? 1 : 0)} /> : null}
        {Object.entries(value).some(([field, typed]) => field !== 'known' && typed) ? discardButton : null}
      </>}
    </BottomSheet>
  </>;
}

function FilingText({ label, value, onChange, limit, multiline, help }: {
  label: string; value: string; onChange: (value: string) => void; limit?: number; multiline?: boolean; help?: string;
}) {
  const theme = useTheme();
  const { language } = useNativeUi();
  const copy = memberCaseFilingCopy[language];
  const hint = [help, limit === undefined ? null : copy.limit(limit)].filter(Boolean).join(' ');
  return <View style={styles.detail}>
    <Text style={[styles.label, { color: theme.foreground }]}>{label}</Text>
    {hint ? <Body muted>{hint}</Body> : null}
    <TextInput accessibilityLabel={label} accessibilityHint={hint} value={value} onChangeText={onChange} multiline={multiline}
      keyboardAppearance={theme.appearance} autoCapitalize={limit === undefined ? 'none' : 'sentences'}
      style={[styles.input, multiline ? styles.multiline : null, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
  </View>;
}

function FilingDate({ label, value, onChange, help, error }: {
  label: string; value: string; onChange: (value: string) => void; help: string; error: string | null;
}) {
  const { language } = useNativeUi();
  const copy = memberCaseFilingCopy[language];
  // DateField's inline iOS calendar avoids a covering popover. Android
  // dismissal closes the system dialog without calling onChange.
  return <View style={styles.detail}>
    <DateField label={label} title={label} value={value} onChange={onChange} error={error}
      fallback={<FilingText label={label} value={value} onChange={onChange} help={copy.dateFormat} />} />
    <Body muted>{help}</Body>
  </View>;
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  detail: { gap: spacing.xs },
  // The name above a field, as DateField draws its own.
  label: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, padding: spacing.md, fontSize: 16 },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
});
