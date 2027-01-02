import { isDemoPractice, PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { useBusinessOperation } from '../lib/useBusinessWriter';
import { checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { useBusinessWriter, useBusinessState, useBusinessRequests } from '../lib/useBusinessWriter';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../components/Text';

import { ActionsWithDock } from '../components/KeyboardActionDock';
import { useKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { DisabledStateBoundary } from '../components/DisabledStateBoundary';
import { LengthCounter } from '../components/LengthCounter';
import { Body, Button, Card, Heading } from '../components/ui';
import { SwitchControl } from '../components/SwitchControl';
import { DateField } from '../components/DateField';
import {
  createMeetingArgs,
  emptyMeetingDraft,
  MEETING_MAX_LENGTH,
  MEETING_MIN_LENGTH,
  MEETING_OCCURRENCES,
  MEETING_TIME_ZONE,
  meetingCheckInCode,
  meetingDraftProblem,
  meetingEventId,
  previewMeetingDates,
  stepMeetingDay,
  stepMeetingLength,
  stepMeetingTime,
  type MeetingDraft,
} from '../lib/chapterMeeting';
import { nativeChapterText, type NativeUiKey } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { useMemberChapterLabel } from '../services/memberSwitches';
import { isAuthoritativeReadRefusal, isReadRefusal } from '../lib/readRefusal';
import { meetingSheetItem, useSheetSave } from '../lib/plusSheetDrafts';
import { needsStepUp, STEP_UP_SHEET_TITLE } from '../lib/sessionRestriction';
import { useResumeDraftKey, resumeDraftReadsConfirmed, retireResumeDraft, settleResumeDraft, useResumeDraft, writeResumeDraft } from '../lib/resumeDraftHolder';
import type { MeetingResumeDraft } from '../lib/resumeDraftHolder';
import { useApp } from '../state/AppProvider';
import { oneParagraph } from '../../../../src/lib/eventSummary.js';
import { MEETING_WEEK_INTERVAL, meetingRepeatSchedule } from '../../../../src/lib/meetingRepeat.js';
import { createMobileChapterMeeting, meetingAlreadyExists, meetingRefusal, readChapterMeetingZone } from '../services/chapterMeetings';
import { resumeDraftOwnerFacts } from '../lib/resumeDraftOwnership';
import { withReadDeadline } from '../lib/readDeadline';
import { haptics } from '../services/haptics';
import { useTheme } from '../theme/ThemeProvider';
import { radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { Stepper } from './AppointmentHoursCard';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { businessRpcProvenance } from '../services/businessWriters';

type Outcome = { tone: 'error' | 'status'; text: string } | null;
type MeetingReceipt = { count: number; code: string | null };
const TITLE_MAX = 120;
const LOCATION_MAX = 120;
const SUMMARY_MAX = 500;

// expo-crypto is loaded with a plain require at first use (as ReminderPicker
// loads its picker), so every screen that imports this card does not load the
// native module until a meeting is actually scheduled.
function randomBytes(count: number): Uint8Array {
  const crypto = require('expo-crypto') as typeof import('expo-crypto');
  return crypto.getRandomBytes(count);
}

// BUG-UNIONGROUND-NATIVE-OFFICERS-CANNOT-INVITE-SCHEDULE-OR-DRAFT-ON-THE-PHONE-20261118
// The Events desk's "Schedule a meeting" form. The same RPC creates a
// single chapter meeting or a series and onScheduled reloads the desk.
export function ScheduleMeetingCard({ onScheduled, freshAccess = true, accessRetired = false, resumeItemID = 'new', startOpen = false, embedded = false, onDismiss }: {
  onScheduled: () => void | boolean | Promise<void | boolean>; freshAccess?: boolean; accessRetired?: boolean; resumeItemID?: string;
  startOpen?: boolean; embedded?: boolean; onDismiss?: () => void;
}) {
  const writer = useBusinessWriter();
  const { t, locale, language } = useNativeUi();
  // The saved term has no language tag. Keep the Spanish catalogue wording.
  const chapterTerm = useMemberChapterLabel(language === 'en');
  const chapterCopy = (text: NativeUiKey): string => nativeChapterText(t(text), chapterTerm, language);
  const theme = useTheme();
  const meetingReveal = useKeyboardRevealBlocks()('meeting-scheduler', { dock: true });
  const app = useApp();
  const scopeConfirmed = resumeDraftReadsConfirmed(app);
  const resumeKey = useResumeDraftKey(app, 'meeting', resumeItemID);
  // A partial refresh can produce a non-null projection with temporary roles.
  // Remember only a confirmed key; the item id still retires a different form.
  const confirmedKey = scopeConfirmed ? resumeKey : null;
  const lastKey = useRef({ itemID: resumeItemID, id: confirmedKey?.id ?? null });
  const ownerID = confirmedKey?.id ?? (lastKey.current.itemID === resumeItemID ? lastKey.current.id : null) ?? resumeItemID;
  const chapterID = scopeConfirmed && app.session ? resumeDraftOwnerFacts(app, null).chapter : null;
  const [zoneAttempt, setZoneAttempt] = useState(0);
  const [zoneResult, setZoneResult] = useState<{ key: string; zone: string | null } | null>(null);
  const zoneKey = JSON.stringify([app.session?.user.id, app.organizationID, chapterID, zoneAttempt]);
  const zoneAnswer = zoneResult?.key === zoneKey ? zoneResult : null;
  const zone = chapterID ? zoneAnswer?.zone ?? null : MEETING_TIME_ZONE;
  const zoneReason = zone === null
    ? t(zoneAnswer ? 'The campaign time zone could not be loaded.' : 'Loading the campaign time zone…')
    : undefined;
  useEffect(() => {
    if (!chapterID) return;
    let current = true;
    void withReadDeadline(readChapterMeetingZone(writer, chapterID)).then(
      (zone) => { if (current) setZoneResult({ key: zoneKey, zone }); },
      () => { if (current) setZoneResult({ key: zoneKey, zone: null }); },
    );
    return () => { current = false; };
  }, [chapterID, writer, zoneKey]);
  useLayoutEffect(() => {
    if (confirmedKey || lastKey.current.itemID !== resumeItemID) lastKey.current = { itemID: resumeItemID, id: confirmedKey?.id ?? null };
  }, [confirmedKey, resumeItemID]);
  const requests = useBusinessRequests(writer, JSON.stringify([ownerID, accessRetired]));
  const retained = useResumeDraft(resumeKey, freshAccess && !accessRetired);
  const localOwner = useRef(ownerID);
  const seededZone = useRef<string | null>(null);
  const sameOwner = true; // local state is already keyed by the confirmed ownerID.
  const [localOpen, setOpen] = useBusinessDraftState(startOpen, ownerID);
  const [localDraft, setDraft] = useBusinessDraftState<MeetingDraft>(() => emptyMeetingDraft(new Date()), ownerID);
  // Keep the starting defaults with the work, so a date/length/check-in-only
  // edit remains meaningful even after a remount or after text is emptied.
  const localDefaults = useRef<MeetingResumeDraft['defaults']>(localDraft);
  const defaults = retained?.value.defaults ?? localDefaults.current;
  localDefaults.current = defaults;
  const [localBusy, setBusy] = useBusinessState(false);
  const [operate] = useBusinessOperation<typeof localBusy>(setBusy, false);
  // Which write holds `busy`: only that control shows it (#13874 area 13).
  // Kept per account like `busy`, and set only by an operation `operate`
  // accepted, so a refused second press or another account's write never
  // moves or clears it (ledger 1776).
  const [refreshing, setRefreshing] = useBusinessState(false);
  // R-9216b R2: after an attempt whose answer never arrived, the draft is
  // locked. The officer may only try again with the same details, or cancel,
  // so an "event id already exists" answer can only mean this exact draft
  // was saved.
  const [localLocked, setLocked] = useBusinessDraftState(false, ownerID);
  const open = !accessRetired && ((sameOwner && freshAccess && localOpen) || retained !== null);
  const draft = retained?.value.draft ?? (scopeConfirmed && freshAccess && sameOwner ? localDraft : emptyMeetingDraft(new Date()));
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  const fromPlus = resumeItemID === meetingSheetItem;
  const saveGuard = useSheetSave('meeting', fromPlus ? resumeItemID : null);
  const busy = localBusy || retained?.pending === true || saveGuard.saving;
  const locked = retained?.value.identity?.uncertain ?? (scopeConfirmed && sameOwner && localLocked);
  const frozen = !scopeConfirmed || busy || locked || !freshAccess || accessRetired || zone === null;
  const [needsRefresh, setNeedsRefresh] = useBusinessDraftState(false, ownerID);
  const [savedMeeting, setSavedMeeting] = useBusinessDraftState<MeetingReceipt | null>(null, ownerID);
  const [outcome, setOutcome] = useBusinessDraftState<Outcome>(null, ownerID);
  // A second Schedule before React commits busy is refused here.
  const saving = useRef(false);
  // One creation identity per draft (R-9216 R1), as the website's event form
  // keeps its id across failed submits: the event id and check-in code are
  // made on the first Schedule and reused by every retry, so a save whose
  // response was lost cannot create a second meeting. `uncertain` marks that
  // an earlier attempt with this id may have been saved.
  const identity = useRef<{ id: string; code: string; uncertain: boolean } | null>(null);
  useEffect(() => {
    if (scopeConfirmed) return;
    const empty = emptyMeetingDraft(new Date()); localDefaults.current = empty;
    seededZone.current = null;
    identity.current = null; setDraft(empty); setLocked(false); setOutcome(null);
  }, [scopeConfirmed]);
  useEffect(() => {
    const owner = ownerID;
    if (localOwner.current === owner) return;
    localOwner.current = owner; identity.current = null; seededZone.current = null;
    const empty = emptyMeetingDraft(new Date()); localDefaults.current = empty;
    // Each confirmed owner keeps its own local draft and receipt.
  }, [ownerID]);
  useEffect(() => {
    if (accessRetired) {
      retireResumeDraft(resumeKey); identity.current = null; seededZone.current = null;

      setDraft(emptyMeetingDraft(new Date())); setOpen(false); setLocked(false); setOutcome(null);
    }
  }, [accessRetired, resumeKey]);
  // #13762 (area 4): when opened via startOpen (e.g. + chooser bottom sheet),
  // start() does not run, so the initial draft started in the fallback zone
  // before readChapterMeetingZone resolved. Seed once with the chapter zone if
  // no retained draft or local edit exists.
  useEffect(() => {
    if (!startOpen || !scopeConfirmed || !zone || !chapterID || retained || localLocked || busy || savedMeeting) return;
    const seedKey = `${ownerID}:${zone}`;
    if (seededZone.current === seedKey) return;
    const base = localDefaults.current;
    const untouched = !localDraft.title && !localDraft.location && !localDraft.summary
      && localDraft.startsAt.getTime() === base.startsAt.getTime()
      && localDraft.lengthMinutes === base.lengthMinutes
      && localDraft.checkIn === base.checkIn
      && (localDraft.occurrences ?? '1') === '1'
      && (localDraft.repeatFrequency ?? 'monthly') === 'monthly'
      && localDraft.repeatThrough == null;
    seededZone.current = seedKey;
    if (!untouched) return;
    const empty = emptyMeetingDraft(new Date(), zone);
    localDefaults.current = empty;
    setDraft(empty);
  }, [startOpen, scopeConfirmed, zone, chapterID, ownerID, retained, localLocked, busy, savedMeeting, localDraft, setDraft]);

  function change(patch: Partial<MeetingDraft>) {
    if (frozen) return;
    const next = { ...latestDraft.current, ...patch };
    latestDraft.current = next;
    setOpen(true);
    setDraft(next);
    setOutcome(null);
    const value: MeetingResumeDraft = { draft: next, defaults, identity: retained?.value.identity ?? identity.current, warning: null };
    if (next.title || next.location || next.summary || next.startsAt.getTime() !== defaults.startsAt.getTime()
      || next.lengthMinutes !== defaults.lengthMinutes || next.checkIn !== defaults.checkIn
      || (next.occurrences ?? '1') !== '1' || (next.repeatFrequency ?? 'monthly') !== 'monthly'
      || next.repeatThrough != null) writeResumeDraft(resumeKey, value);
    else retireResumeDraft(resumeKey);
  }

  function start() {
    if (!scopeConfirmed || !freshAccess || accessRetired || busy || !zone) return;
    retireResumeDraft(resumeKey);
    identity.current = null;
    setLocked(false);
    const empty = emptyMeetingDraft(new Date(), zone); localDefaults.current = empty;
    seededZone.current = `${ownerID}:${zone}`;
    setDraft(empty);
    setOutcome(null);
    setOpen(true);
  }

  function scheduledText({ count, code }: MeetingReceipt, refreshed: boolean): string {
    if (count > 1) {
      const message = refreshed ? t('{count} meetings scheduled.', { count }) : t('{count} meetings scheduled. Refresh to see them in Meetings.', { count });
      if (!code) return message;
      return `${message} ${t('First meeting check-in code: {code}', { code })} ${t('For later dates, open Meeting tools for that meeting on the website to find its check-in code.')}`;
    }
    const message = embedded
      ? (refreshed ? t('Meeting scheduled. It is in Meetings.') : t('Meeting scheduled. Refresh to see it in Meetings.'))
      : (refreshed ? t('Meeting scheduled. It is in the list below.') : t('Meeting scheduled. Refresh to see it in the list.'));
    return code ? `${message} ${t('Check-in code: {code}', { code })}` : message;
  }

  async function confirmList(current: () => boolean, receipt: MeetingReceipt) {
    try {
      const refreshed = await onScheduled();
      if (!current() || refreshed === false) return false;
      setNeedsRefresh(false);
      setOutcome({ tone: 'status', text: scheduledText(receipt, true) });
      return true;
    } catch {
      if (current()) setOutcome({ tone: 'status', text: scheduledText(receipt, false) });
      return false;
    }
  }

  async function refresh() {
    if (!savedMeeting) return;
    await operate(true, async () => {
      setRefreshing(true);
      try {
        const current = requests.capture().isCurrent;
        if (await checkBusinessContinuation(writer, current) === 'current') await confirmList(current, savedMeeting);
      } finally { setRefreshing(false); }
    });
  }

  async function schedule() {
    await operate(true, async () => {
    if (!scopeConfirmed || saving.current || busy || !freshAccess || accessRetired || !zone) return;
    const current = requests.capture().isCurrent;
    if (!current()) return;
    const problem = meetingDraftProblem(draft, new Date(), zone);
    if (problem) {
      setOutcome({ tone: 'error', text: problemText(problem) });
      return;
    }
    identity.current = retained?.value.identity ?? identity.current;
    identity.current ??= { id: meetingEventId(draft.startsAt, randomBytes(8), zone), code: meetingCheckInCode(randomBytes(6)), uncertain: false };
    const held = identity.current;
    const args = createMeetingArgs(draft, held.id, held.code, zone);
    const receipt = { count: meetingRepeatSchedule(draft.startsAt, draft, zone).starts.length, code: args.p_check_in_code };
    const finish = saveGuard.begin();
    if (!finish) return;
    const ticket = writeResumeDraft(resumeKey, { draft, defaults, identity: held, warning: null }, true);
    if (resumeKey && !ticket) { finish(); return; }
    saving.current = true;
    setOutcome(null);
    try {
      try {
        await createMobileChapterMeeting(writer, args);
      } catch (error) {
        // The RPC refuses an id that already exists. After an attempt whose
        // answer never arrived, that refusal means the earlier save landed.
        if (!(held.uncertain && meetingAlreadyExists(error))) throw error;
      }
      setDraft(emptyMeetingDraft(new Date())); setLocked(false); setOpen(false);
      setNeedsRefresh(true); setSavedMeeting(receipt);
      setOutcome({ tone: 'status', text: scheduledText(receipt, false) });
      if (ticket && settleResumeDraft(ticket, null) && fromPlus && !current()) {
        // Only the matching restored sheet may announce the save. Keep the
        // check-in code out of an alert after a privacy transition.
        saveGuard.saved(scheduledText({ ...receipt, code: null }, false));
      }
      const proof = await checkBusinessContinuation(writer, current);
      if (!current() || proof === 'changed') return;
      if (proof === 'current') identity.current = null;
      setDraft(emptyMeetingDraft(new Date()));
      setLocked(false);
      if (proof === 'current') void haptics.success();
      setOpen(false);
      if (proof === 'current') await confirmList(current, receipt);
    } catch (error) {
      // A refusal the server named was not saved; anything else may have been.
      // Ledger 714: the writer's own refusal before sending, never a copied
      // marker, which would hide an earlier save that landed.
      const sessionRefused = error instanceof WriterSessionChanged && businessRpcProvenance(error) === null;
      const stepUp = fromPlus && needsStepUp(error);
      const refused = isAuthoritativeReadRefusal(error) && !stepUp;
      const uncertain = !sessionRefused && !refused && !isDemoPractice(error) && (held.uncertain || (!isReadRefusal(error) && meetingRefusal(error) === null && !meetingAlreadyExists(error)));
      const warning = stepUp ? STEP_UP_SHEET_TITLE : uncertain
        ? 'We could not confirm the meeting was saved. Try again with the same details, or cancel and check the list.'
        : isDemoPractice(error) ? PRACTICE_ONLY : 'The meeting could not be scheduled. Try again.';
      if (uncertain) {
        held.uncertain = true;
      }
      if (ticket && !settleResumeDraft(ticket, refused ? null : { draft, defaults, identity: held, warning })) return;
      if (refused && ticket && fromPlus) {
        saveGuard.denied(t('You no longer have permission to edit this draft.'));
        return;
      }
      if (!current()) return;
      setDraft(refused ? emptyMeetingDraft(new Date()) : draft);
      if (refused) identity.current = null;
      setLocked(uncertain);
      setOutcome({
        tone: 'error',
        text: stepUp ? t(STEP_UP_SHEET_TITLE) : uncertain
          ? t('We could not confirm the meeting was saved. Try again with the same details, or cancel and check the list.')
          : meetingRefusal(error) === 'role'
          ? chapterCopy('Your role cannot schedule meetings for this campaign.')
          : meetingRefusal(error) === 'chapter'
            ? chapterCopy('This account is not in a campaign, so it cannot schedule a campaign meeting. Ask a campaign Admin to add you to your campaign.')
            : t(isDemoPractice(error) ? PRACTICE_ONLY : 'The meeting could not be scheduled. Try again.'),
      });
    } finally {
      saving.current = false;
      finish();
    }

    });
  }

  function problemText(problem: NonNullable<ReturnType<typeof meetingDraftProblem>>): string {
    if (problem === 'title') return t('Give the meeting a title of 3 to 120 characters.');
    if (problem === 'past') return t('Pick a time that has not passed.');
    if (problem === 'occurrences') return t('Enter a whole number from {min} to {max}.', MEETING_OCCURRENCES);
    if (problem === 'repeatInterval' || problem === 'repeatFrequency') return t('Enter a whole number from {min} to {max} weeks.', MEETING_WEEK_INTERVAL);
    if (problem === 'repeatThrough') return t('Enter a valid last date in YYYY-MM-DD format.');
    if (problem === 'repeatThroughBeforeStart') return t('Choose a last date on or after the first meeting.');
    if (problem === 'repeatThroughOverLimit') return t('Choose an earlier last date. A series can have at most {max} dates.', MEETING_OCCURRENCES);
    if (problem === 'location') return t('Add where the meeting is, up to 120 characters.');
    return t('Add what the meeting is about, up to 500 characters.');
  }

  const dayText = zone ? draft.startsAt.toLocaleDateString(locale, { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric' }) : '';
  const timeText = zone ? draft.startsAt.toLocaleTimeString(locale, { timeZone: zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : '';
  const lengthText = t('{minutes} min', { minutes: draft.lengthMinutes });
  const context = `${dayText} ${timeText}`;
  const limitHint = (count: number) => t('Up to {count} characters. Pasted text beyond the limit is cut.', { count });
  const titleHint = limitHint(TITLE_MAX);
  const locationHint = limitHint(LOCATION_MAX);
  const summaryHint = limitHint(SUMMARY_MAX);
  const frequency = draft.repeatFrequency ?? 'monthly';
  const weekly = frequency === 'weekly';
  const until = draft.repeatThrough != null;
  // #13874 area 13: what Refresh, Schedule a meeting and Schedule meeting
  // each actually wait for, most basic first. Access being re-checked; the
  // events read refused for this place (Events offers Try again, and a
  // successful read there clears it); Events not read yet or not readable;
  // the chapter time zone (loading or failed, with its own Try again); then
  // another write in flight. Nothing here names a record or a person.
  const accessWait = !scopeConfirmed ? t('Checking your current access…')
    : accessRetired ? t('Meetings could not confirm you can schedule here. Press Try again in Meetings to check again.')
    : undefined;
  const meetingWait = accessWait
    ?? (!freshAccess ? t('Meetings must load before you schedule. If they could not load, press Try again in Meetings.') : zoneReason)
    ?? (busy ? t('Wait for the current action to finish.') : undefined);
  const refreshWait = accessWait ?? (busy && !refreshing ? t('Wait for the current action to finish.') : undefined);
  const repeatDisabledReason = !frozen || busy ? undefined
    : locked ? t('Try again or cancel') : zoneReason ?? t('Checking your current access…');
  const occurrencesLabel = t(frequency === 'monthly' ? 'Monthly dates (including the first)' : 'Dates (including the first)');
  const occurrencesHint = t(frequency === 'monthly'
    ? '{min} to {max} dates. Meetings repeat on the same date each month, or the last day of a shorter month.'
    : '{min} to {max} dates. A single date means a one-time meeting.', MEETING_OCCURRENCES);
  const throughLabel = t('Last date (YYYY-MM-DD)');
  const throughHint = t('Include meetings through this date, up to {max} dates.', MEETING_OCCURRENCES);
  const weeksLabel = t('Repeat every (weeks)');
  const weeksHint = t('Enter a whole number from {min} to {max} weeks.', MEETING_WEEK_INTERVAL);
  const seriesDates = open && zone ? previewMeetingDates(draft, language, zone) : null;
  const inputStyle = [styles.input, { color: theme.foreground, borderColor: theme.border, backgroundColor: theme.card }];
  const heldWarning = retained?.value.warning;
  const outcomeView = heldWarning ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t(heldWarning)}</Body> : scopeConfirmed && sameOwner && outcome
    ? <Body accessibilityRole={outcome.tone === 'error' ? 'alert' : undefined} style={outcome.tone === 'error' ? { color: theme.destructive } : undefined}>{outcome.text}</Body>
    : null;

  const body = (
    <>
      {embedded ? null : <Heading level={3}>{chapterCopy('Campaign meetings')}</Heading>}
      {/* #12824 (android-advisor-146): name what is scheduled instead of an unclear "it". */}
      <Body muted>{chapterCopy('Meetings you schedule here show in Meetings, where workers of your campaign can RSVP.')}</Body>
      {zoneAnswer?.zone === null ? <Button label={t('Try again')} variant="secondary" onPress={() => setZoneAttempt((value) => value + 1)} /> : null}
      {needsRefresh ? <Button label={t('Refresh')} busy={busy && refreshing} disabled={busy || !scopeConfirmed || accessRetired} disabledReason={refreshWait} variant="secondary" onPress={() => void refresh()} /> : null}
      {!open ? <>
        {outcomeView}
        <Button label={t('Schedule a meeting')} disabled={busy || !scopeConfirmed || !freshAccess || accessRetired || !zone} disabledReason={meetingWait} onPress={start} />
      </> : <View {...meetingReveal.block} style={styles.form}>
        <TextInput
          {...meetingReveal.fieldFor('title')}
          accessibilityLabel={t('Meeting title')}
          accessibilityHint={titleHint}
          value={draft.title}
          onChangeText={(title) => change({ title })}
          placeholder={t('Meeting title')}
          placeholderTextColor={theme.quietForeground}
          keyboardAppearance={theme.appearance}
          maxLength={TITLE_MAX}
          editable={!frozen}
          style={inputStyle}
        />
        <Body muted>{titleHint}</Body>
        <LengthCounter value={draft.title} max={TITLE_MAX} />
        <Stepper label={t('Day')} value={dayText} earlier={t('Earlier day')} later={t('Later day')} context={context} disabled={frozen}
          onEarlier={() => change({ startsAt: stepMeetingDay(draft.startsAt, -1, zone ?? undefined) })} onLater={() => change({ startsAt: stepMeetingDay(draft.startsAt, 1, zone ?? undefined) })} />
        <Stepper label={t('Starts')} value={timeText} earlier={t('Start earlier')} later={t('Start later')} context={context} disabled={frozen}
          onEarlier={() => change({ startsAt: stepMeetingTime(draft.startsAt, -1, zone ?? undefined) })} onLater={() => change({ startsAt: stepMeetingTime(draft.startsAt, 1, zone ?? undefined) })} />
        <Stepper label={t('Length')} value={lengthText} earlier={t('Shorter')} later={t('Longer')} context={context} disabled={frozen}
          onEarlier={() => change({ lengthMinutes: stepMeetingLength(draft.lengthMinutes, -1) })}
          onLater={() => change({ lengthMinutes: stepMeetingLength(draft.lengthMinutes, 1) })} />
        {draft.lengthMinutes <= MEETING_MIN_LENGTH || draft.lengthMinutes >= MEETING_MAX_LENGTH
          ? <Body muted>{t('Meetings run 15 minutes to 12 hours.')}</Body> : null}
        <Text style={[styles.label, { color: theme.foreground }]}>{t('Repeat frequency')}</Text>
        {repeatDisabledReason ? <View accessibilityLiveRegion="polite"><Body muted>{repeatDisabledReason}</Body></View> : null}
        <View accessibilityRole="radiogroup" accessibilityLabel={t('Repeat frequency')} style={styles.repeatChoices}>
          <Button label={t('Monthly')} variant={frequency === 'monthly' ? 'primary' : 'secondary'} selected={frequency === 'monthly'} disabled={frozen}
            disabledReason={repeatDisabledReason} disabledReasonInline={false}
            onPress={() => change({ repeatFrequency: 'monthly', repeatInterval: '1' })} />
          <Button label={t('Weekly')} variant={weekly ? 'primary' : 'secondary'} selected={weekly} disabled={frozen}
            disabledReason={repeatDisabledReason} disabledReasonInline={false}
            onPress={() => change({ repeatFrequency: 'weekly' })} />
          <Button label={t('Monthly by weekday')} variant={frequency === 'monthly_nth_weekday' ? 'primary' : 'secondary'} selected={frequency === 'monthly_nth_weekday'} disabled={frozen}
            disabledReason={repeatDisabledReason} disabledReasonInline={false}
            onPress={() => change({ repeatFrequency: 'monthly_nth_weekday', repeatInterval: '1' })} />
        </View>
        {weekly ? <>
          <Text style={[styles.label, { color: theme.foreground }]}>{weeksLabel}</Text>
          <TextInput {...meetingReveal.fieldFor('weeks')} accessibilityLabel={weeksLabel} accessibilityHint={weeksHint} value={draft.repeatInterval ?? '1'}
            onChangeText={(repeatInterval) => change({ repeatInterval })} keyboardType="number-pad"
            keyboardAppearance={theme.appearance} editable={!frozen} style={inputStyle} />
          <Body muted>{weeksHint}</Body>
        </> : null}
        {frequency === 'monthly_nth_weekday' ? <Body muted>{t('The first meeting sets the weekday and week of the month. Months without that date are skipped.')}</Body> : null}
        <Text style={[styles.label, { color: theme.foreground }]}>{t('End the series')}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={t('End the series')} style={styles.repeatChoices}>
          <Button label={t('After a number of dates')} variant={until ? 'secondary' : 'primary'} selected={!until} disabled={frozen}
            disabledReason={repeatDisabledReason} disabledReasonInline={false} onPress={() => change({ repeatThrough: null })} />
          <Button label={t('On a last date')} variant={until ? 'primary' : 'secondary'} selected={until} disabled={frozen}
            disabledReason={repeatDisabledReason} disabledReasonInline={false} onPress={() => change({ repeatThrough: draft.repeatThrough ?? '' })} />
        </View>
        {until ? <>
          <DateField label={t('Last date')} title={t('Last date')} value={draft.repeatThrough ?? ''} onChange={(repeatThrough) => change({ repeatThrough })} editable={!frozen} fallback={<>
            <Text style={[styles.label, { color: theme.foreground }]}>{throughLabel}</Text>
            <TextInput {...meetingReveal.fieldFor('through')} accessibilityLabel={throughLabel} accessibilityHint={throughHint} value={draft.repeatThrough ?? ''}
              onChangeText={(repeatThrough) => change({ repeatThrough })} autoCorrect={false}
              keyboardAppearance={theme.appearance} editable={!frozen} style={inputStyle} />
          </>} />
          <Body muted>{throughHint}</Body>
        </> : <>
        <Text style={[styles.label, { color: theme.foreground }]}>{occurrencesLabel}</Text>
        <TextInput
          {...meetingReveal.fieldFor('occurrences')}
          accessibilityLabel={occurrencesLabel}
          accessibilityHint={occurrencesHint}
          value={draft.occurrences ?? '1'}
          onChangeText={(occurrences) => change({ occurrences })}
          keyboardType="number-pad"
          keyboardAppearance={theme.appearance}
          editable={!frozen}
          style={inputStyle}
        />
        <Body muted>{occurrencesHint}</Body>
        </>}
        {seriesDates && zone ? <Body>{t('The series dates in {zone} are {dates}.', { zone, dates: seriesDates })}</Body> : null}
        <TextInput
          {...meetingReveal.fieldFor('location')}
          accessibilityLabel={t('Location, room, or meeting link')}
          accessibilityHint={locationHint}
          value={draft.location}
          onChangeText={(location) => change({ location })}
          placeholder={t('Union hall or meeting link')}
          placeholderTextColor={theme.quietForeground}
          keyboardAppearance={theme.appearance}
          maxLength={LOCATION_MAX}
          editable={!frozen}
          style={inputStyle}
        />
        <Body muted>{locationHint}</Body>
        <LengthCounter value={draft.location} max={LOCATION_MAX} />
        <TextInput
          {...meetingReveal.fieldFor('summary')}
          accessibilityLabel={t('What the meeting is about')}
          accessibilityHint={summaryHint}
          value={draft.summary}
          onChangeText={(summary) => change({ summary: oneParagraph(summary) })}
          placeholder={t('What the meeting is about')}
          placeholderTextColor={theme.quietForeground}
          keyboardAppearance={theme.appearance}
          maxLength={SUMMARY_MAX}
          multiline
          editable={!frozen}
          style={[...inputStyle, styles.summary]}
        />
        <Body muted>{summaryHint}</Body>
        <LengthCounter value={draft.summary} max={SUMMARY_MAX} />
        <View style={styles.row}>
          <Text style={[styles.label, { color: theme.foreground }]}>{t('Workers check in with a code')}</Text>
          <DisabledStateBoundary disabled={frozen} accessibilityRole="switch" accessibilityLabel={`${t('Workers check in with a code')}, ${busy ? t('Saving…') : t('Try again or cancel')}`} checked={draft.checkIn}>
            <SwitchControl
              accessibilityLabel={t('Workers check in with a code')}
              value={draft.checkIn}
              disabled={frozen}
              busy={busy}
              onValueChange={(checkIn) => change({ checkIn })}
            />
          </DisabledStateBoundary>
        </View>
        {!meetingReveal.docked ? outcomeView : null}
        <ActionsWithDock reveal={meetingReveal} style={styles.actions} notice={outcomeView}>
          <Button label={t('Schedule meeting')} busy={busy && !refreshing} disabled={!scopeConfirmed || busy || !freshAccess || accessRetired || !zone} disabledReason={meetingWait} onPress={() => { void schedule(); }} />
          <Button label={t('Cancel')} variant="quiet" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => { retireResumeDraft(resumeKey); identity.current = null; setDraft(emptyMeetingDraft(new Date())); setLocked(false); setOpen(false); setOutcome(null); onDismiss?.(); }} />
        </ActionsWithDock>
      </View>}
    </>
  );
  return embedded ? <View style={styles.form}>{body}</View> : <Card>{body}</Card>;
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  repeatChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  label: { flexShrink: 1, fontSize: 15, lineHeight: 21, ...typeface.controlStrong },
  input: { minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16 },
  summary: { minHeight: 96, paddingTop: spacing.sm, textAlignVertical: 'top' },
});
