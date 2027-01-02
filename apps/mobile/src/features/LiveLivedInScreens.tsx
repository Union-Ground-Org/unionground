import { isDemoPractice, PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
import { ReasonedPressable } from '../components/ReasonedPressable';
import { checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { workloadPeriodNote } from '../lib/workloadPeriod';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { useBusinessOperation } from '../lib/useBusinessWriter';
import { useBusinessRequestOwner, useBusinessRequests, useBusinessWriter, useBusinessState } from '../lib/useBusinessWriter';
import { useNativeUi } from "../lib/useNativeUi";
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { withReadDeadline } from '../lib/readDeadline';
import { writeWasNotAnswered } from '../lib/unansweredWrite';
import { defineRetainedSurface, useRetainedDraft, type Held } from '../lib/retainedDraft';
import { AskCompassButton } from '../components/AskCompassButton';
import { WorkRowList, WorkRowContent, WorkRowKindMark, workRowEdge, workRowStyles } from '../components/WorkRow';
import { nativeChapterText, type NativeLanguage, type NativeUiKey, type NativeUiText } from '../lib/nativeUiCopy';
import { checkinEarlierTime } from '../lib/eventCheckinCode';
import { checkinSurface, checkinSurfaceFor, closeCheckinSurface, openCheckinSurface, subscribeCheckinSurface } from './events/checkinSurface';
import { CheckinStation } from './events/CheckinStation';
import { CheckinScanSheet } from './events/CheckinScanSheet';
import { noticeSenderLabel } from '../lib/noticeSender';
import { AppointmentHoursCard } from './AppointmentHoursCard';
import { ScheduleMeetingCard } from './ScheduleMeetingCard';
import { EventRsvpChoices } from './EventRsvpChoices';
import { isAuthoritativeReadRefusal } from '../lib/readRefusal';
import { isUrgentRightsLesson, rightsCategoryLabel, rightsLessonEdition, rightsLessonMatches, rightsLessonProgress, urgentRightsLessonsFirst } from '../lib/rightsLessonLanguage';
import { NativeUnitWorkloadEntry, NativeUnitSettingsEditor } from './NativeUnitSettings';
import { compareEventSchedule, eventRsvpClosedText, eventTypeText } from '../lib/eventModelShared';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useIsFocused, useNavigation } from 'expo-router';
import { Platform, Pressable, StyleSheet, View, type ScrollView } from 'react-native';
import { Text, TextInput } from '../components/Text';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { useScreenKeyboardRevealBlocks, type RevealFieldFocus } from '../components/keyboardRevealBlocks';

import { SavedWorkWaiting } from '../components/SavedWorkCheckFailed';
import { Body, Button, Card, Group, GroupRow, Heading, Notice, Screen, SearchField, StateMessage, StatusPill } from '../components/ui';
import { RightsReferenceLibrary } from './RightsReferenceLibrary';
import { PairedCards } from '../components/PairedCards';
import { SectionBeside, useSectionPair } from '../components/SectionBeside';
import { PayPracticeRights } from './PayPracticeRights';
import { WHERE_TO_FILE_CATEGORIES, WHERE_TO_FILE_OPENERS, whereToFileCategoryForContext, whereToFileShown, type WhereToFileCategory } from '../lib/rightsReference';
import { PAY_PROOF_NOTICE_SOURCE } from '../lib/notificationKinds';
import { PayAndProofLogSection } from './PayAndProofLog';
import { WorkflowActions } from '../components/WorkflowActions';
import { FoldedText } from '../components/FoldedText';
import { connectedWorkflowApi } from '../lib/connectedWorkflows';
import { QuarterlySurveyGate } from '../components/QuarterlySurveyGate';
import { ContextualPulseCard, useNativeContextualPulse } from './ContextualPulseCard';
import { StaffSurveyResults } from './StaffSurveyResults';
import { appointmentDay, appointmentRangeLabel } from '../lib/appointmentBooking';
import { CONTRIBUTIONS_COPY, RECOGNITION_RUNGS, canOpenFeature } from '../lib/featureCatalog';
import { articleBlocks } from '../lib/articleBlocks';
import type { OrganizationRegionalFormats } from '../lib/organizationRegionalFormats';
import { appointmentStatusTone, appointmentSummaryLabels } from '../lib/appointmentCardAccessibility';
import { explicitLiveStaffHat } from '../lib/hatFunctions';
import type { FeatureKey, RecognitionRule, RecognitionRung } from '../lib/featureCatalog';
import {
  checkInMobileEvent,
  describeEventActionRefusal,
  loadMobileChapterDocument,
  loadMobileChapterHistory,
  loadMobileEventsHistory,
  loadMobileContributions,
  loadMobileRightsHistory,
  loadMobileWorkloadHistory,
  loadMobileStewardAppointmentsDesk,
  type LivedInStewardAppointment,
  type LivedInStewardAppointmentsDesk,
  markMobileBroadcastRead,
  prepareAuthorizedEventCalendarExport,
  requestMobileSteward,
  saveMobileRightsProgress,
  scanCheckinRefusalCopy,
  scanMobileEventCheckin,
  setMobileEventRsvp,
  type LivedInChapter,
  type LivedInChapterDocument,
  type LivedInEvent,
  type LivedInRights,
  type MobileEventScanResult,
} from '../services/livedIn';
import { memberStewardRequestReachable } from '../lib/memberOrgContract';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { useScreenBackInterceptor } from '../lib/screenBack';
import { haptics } from '../services/haptics';
import { loadMobileMemberSurveys, saveMobileSurveySession, submitMobileSurveySession } from '../services/memberSurveys';
import { CHAPTER_SURVEY_QUESTION, loadMobileChapterSurveys, submitMobileChapterSurvey } from '../services/chapterSurveys';
import { noticeGuideRead, useNoticeDecisionGuides } from '../services/decisionGuides';
import { DecisionGuideSlot } from '../components/DecisionGuideView';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { useZoneCalendarDay } from '../lib/useZoneCalendarDay';
import {
  SURVEY_TEXT_LIMITS,
  localizeSurvey,
  missingRequiredQuestions,
  pruneHiddenAnswers,
  surveyChoices,
  surveyKicker,
  surveySessionStatus,
  toggleSelection,
  visibleQuestions,
  withAnswer,
  type MemberSurvey,
  type MemberSurveySnapshot,
  type SurveyAnswer,
  type SurveyAnswers,
  type SurveyQuestion,
} from '../lib/memberSurveysShared';
import {
  calendarExportWasSaved,
  exportToDeviceCalendar,
  isCalendarExportAvailable,
} from '../services/nativeCalendarExport';
import { pulsePalette } from '../theme/pulsePalette';
import { useTheme } from '../theme/ThemeProvider';
import { STATUS_PILL_EDGE_WIDTH, statusTonePair, type StatusTone } from '../theme/statusRamp';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { normalizeMemberReportCard } from '../lib/mi1AnalyticsShared';
import { compassSourceMatchesReaderRecord } from '../lib/compassSourceNavigation';
import { loadMobileMemberReportCard, type MobileStaffRole } from '../services/supabase';
import { offersEventCalendarExport } from '../lib/calendarExportOffer';
import { calendarExportFailureText } from '../lib/calendarExportFailure';
import { useMemberChapterLabel, useMemberNavigationLabels, useMemberOrganizationSwitchRead } from '../services/memberSwitches';
import { useApp } from '../state/AppProvider';
import { LearningContentManager } from './learning/LearningContentManager';
import { LearningLibrarySection } from './learning/LearningLibrarySection';
import { NativeFeatureGuide } from './guideLayers/GuideLayers';
import { ContinueReadingCard, RightsReadingSections, rightsBookmarks, useRightsBookmark, useRightsReadingScope } from './RightsResumeReading';
import { QA_RETALIATION_GUIDE_ID } from '../../../../src/features/qa/retaliationGuide.js';
import { resolveRightsResume, rightsBookmarkFor, rightsReaderLesson, resumeRightsReading } from '../lib/rightsResumeReading';
import { deviceCalendarDay, deviceDayRange, evidenceUpdatedMeta, parseDatabaseTimestamp, zoneDateTime } from '../lib/evidenceTimestamp';
import { monthBuckets } from '../lib/monthBuckets';
import { MY_REPORTS_SUMMARY, OWN_RETAINED_HISTORY } from '../lib/scopedMetrics';
import { useTextScale } from '../lib/textScale';
import { useSavedWorkFailure } from '../lib/retainedDraft';
import { addCustomToLayout, arrangeCards, buildMyReportCards, moveInLayout, myReportsCardCopy, removeCustomFromLayout, setHiddenInLayout, type BuiltCards, type ReportBarRow as ReportBarRowData, type ReportFigureCard, type ReportSparkBar } from '../lib/myReportsCards';
import { MyReportsCustomizeSheet, type ChartPick } from './MyReportsCustomizeSheet';
import { useMyReports } from './useMyReports';
import { MyReportExplanation } from './MyReportExplanation';
import { memberCaseTypeLabel } from '../lib/caseStepLabels';
import { claimMyReportsExportOwner, groupZoneDayRange, myReportsCanExport, myReportsCsv, MyReportsExportError, shareMyReportsCsv, type MyReportsExportFailure, type MyReportsExportOwner, type MyReportsShownCard } from '../services/myReportsExport';
import { eventCheckInClosed, eventStatusTone, eventTimingLabel, eventWhenLabel, nextMeetingEnd, splitEventsByTime } from '../lib/eventWhen';
import { keepDashesBack, keepDayHalves, keepHyphenatedWords, wrapMeta, wrapPlace } from '../lib/lineBreaks';
import { ChapterCaseRowTopicCard } from './CaseRowTopicCards';
import { ChapterBudgets } from './ChapterBudgets';

import { typeface } from '../theme/typeface';
import { NoChapterYetMessage, useConfirmedNoChapter } from './NoChapterYet';
import { compareCodeUnits } from '../lib/compareText';
const TAMARACK_CHECK_IN_LABEL = `Check-in code for ${'Tamarack meeting'}`;
export function LiveLivedInScreen({ featureKey, sourceID, chapterLabel, rightsLabel }: { featureKey: FeatureKey; sourceID?: string; chapterLabel?: string; rightsLabel?: string }) {
  if (featureKey === 'events' || featureKey === 'events-desk') return featureKey === 'events-desk' ? <LiveEventsScreen staffDesk sourceID={sourceID} /> : <LiveEventsScreen sourceID={sourceID} />;
  if (featureKey === 'rewards') return <LiveRewardsScreen />;
  if (featureKey === 'workload') return <LiveWorkloadScreen />;
  if (featureKey === 'rights') return <LiveRightsScreen sourceID={sourceID} rightsLabel={rightsLabel} />;
  if (featureKey === 'chapter') return <LiveChapterScreen sourceID={sourceID} chapterLabel={chapterLabel} />;
  if (featureKey === 'numbers') return <LiveReportsScreen />;
  if (featureKey === 'steward-appointments') return <LiveStewardAppointmentsScreen />;
  return null;
}

export function LiveSurveyHistory() {
  const { person, workspace } = useBusinessRequestOwner();
  return <LiveSurveyHistoryForWorkspace key={JSON.stringify([person, workspace])} />;
}

// How long before a time a member must book it, in the unit a person counts in ("4 hours notice", not "240 min notice").
function bookingNotice(minutes: number, t: NativeUiText): string {
  if (minutes < 60 || minutes % 60 !== 0) return t('{count} min notice', { count: minutes });
  return minutes === 60 ? t('{count} hour notice', { count: 1 }) : t('{count} hours notice', { count: minutes / 60 });
}

function LiveSurveyHistoryForWorkspace() {
  const savedWorkFailure = useSavedWorkFailure('organization');
  const theme = useTheme();
  const { language, regionalFormats, t } = useNativeUi();
  const { mode, locked, authorizedRoles, organizationRoles, sessionRestricted, privacyCovered, assuranceUnavailable } = useApp();
  const writer = useBusinessWriter();
  const focused = useIsFocused();
  const chapterTerm = useMemberChapterLabel(focused && !sessionRestricted && language === 'en');
  const [snapshot, setSnapshot] = useState<MemberSurveySnapshot | null>(null);
  const [chapterSurveys, setChapterSurveys] = useState<MemberSurvey[] | null>(null);
  const [error, setError] = useState(false);
  const [chapterError, setChapterError] = useState(false);
  const [reload, setReload] = useState(0);
  const [showResults, setShowResults] = useState(false);
  const staffHat = explicitLiveStaffHat(authorizedRoles);
  const mayReadResults = focused && mode === 'authenticated' && !locked && !sessionRestricted && !privacyCovered && !assuranceUnavailable
    && staffHat !== null && organizationRoles?.includes(staffHat);
  useEffect(() => {
    if (!focused) return;
    let current = true;
    // A refresh after one card saves or submits keeps every card mounted, so
    // answers typed into another survey but not yet saved survive it (review
    // thread on #3442); only the first load shows the loading state.
    setError(false);
    void withReadDeadline(loadMobileMemberSurveys()).then((value) => { if (current) setSnapshot(value); }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [focused, reload]);
  useEffect(() => {
    if (!focused) return;
    let current = true;
    setChapterError(false);
    void withReadDeadline(loadMobileChapterSurveys(writer, language)).then((value) => { if (current) setChapterSurveys(value); }).catch(() => { if (current) setChapterError(true); });
    return () => { current = false; };
  }, [focused, language, reload, writer]);
  const gate = snapshot?.quarterlyGate;
  // The gate RPC filters by organization, cadence, period and status only; the
  // surveys list also applies campaign scope and the open window. Show the
  // notice only when the worker can actually open the gated survey.
  const gateSurveyOpen = Boolean(gate?.surveyId && snapshot?.surveys.some((survey) => survey.id === gate.surveyId));
  const refresh = () => setReload((value) => value + 1);
  // Record 14723: every survey's closing time is shown in the reader's group
  // clock with the organization's regional formats (standards 2.5), read once
  // per visit to the list; saving or submitting a survey does not ask again.
  const { viewerZone } = useSessionViewerTimeZone();
  const loading = (!snapshot && !error) || (!chapterSurveys && !chapterError);
  const empty = snapshot?.surveys.length === 0 && chapterSurveys?.length === 0 && !error && !chapterError;
  return (
    <>
      <Heading level={2}>{t('Your surveys')}</Heading>
      <Body muted>{nativeChapterText(t('Find open surveys from your campaign and organization, along with your saved or submitted answers.'), chapterTerm, language)}</Body>
      <Body muted>{t('Pulse counts organization surveys you still need to answer.')}</Body>
      {mayReadResults ? <>
        <Button label={t(showResults ? 'Close survey results' : 'Survey results')} variant="quiet" onPress={() => setShowResults((value) => !value)} />
        {showResults ? <StaffSurveyResults /> : null}
      </> : null}
      {error || chapterError ? <Card>
        {error ? <Body style={{ color: theme.destructive }}>{t('Organization surveys could not be refreshed.')}</Body> : null}
        {chapterError ? <Body style={{ color: theme.destructive }}>{nativeChapterText(t('Campaign surveys could not be refreshed.'), chapterTerm, language)}</Body> : null}
        <Button label={t('Try again')} onPress={refresh} />
      </Card> : null}
      {gate?.required && !gate.completed && gateSurveyOpen ? <Card>
        <MetaRow label={t('QUARTERLY')} status={t('Required')} />
        <Heading level={3}>{t('Quarterly worker survey')}</Heading>
        <Body muted>{t('Complete this quarter’s survey to finish the worker check-in.')}</Body>
      </Card> : null}
      {loading ? <StateMessage loading title={t('Loading your surveys')} body={t('Checking the surveys open to you and your saved answers.')} /> : null}
      {empty ? <StateMessage title={t('No open surveys')} body={t('Surveys that open to you will appear here.')} /> : null}
      {/* Every survey waits on one check, so it is said once, above them. */}
      {savedWorkFailure && (snapshot?.surveys.length || chapterSurveys?.length) ? <Card><SavedWorkWaiting failure={savedWorkFailure} /></Card> : null}
      {snapshot?.surveys.map((survey) => <LiveSurveyCard key={`organization:${survey.id}`} survey={localizeSurvey(survey, language)} zone={viewerZone} regionalFormats={regionalFormats} onUpdated={refresh} />)}
      {chapterSurveys?.map((survey) => <LiveSurveyCard key={`campaign:${survey.id}`} survey={survey} chapterSurvey zone={viewerZone} regionalFormats={regionalFormats} onUpdated={refresh} />)}
    </>
  );
}

//  pull request D (design R-9240D): unsaved survey answers wait through a
// foreground session check on the shared draft hook (memory only), as the
// learning editor's do. The holder keys them to the person, every role set,
// the hat and the organization; the survey id names the item, and any
// confirmed chapter or organization change, sign-out, another account or MFA
// retires them. Nothing held shows until the provider's reads are back. Both
// writes replace the person's own session for this survey (a save) or close
// it once (a submit), so sending again never makes a second response: an
// answer lost on the way back is a definite failure, and the answers stay.
type SurveyKind = 'save' | 'submit';
const surveyAnswersSurface = defineRetainedSurface<Held<SurveyAnswers>>('survey-answers');
const SURVEY_FAILURE: Readonly<Record<SurveyKind, NativeUiKey>> = { save: 'Survey progress could not be saved.', submit: 'Survey could not be submitted.' };
const SURVEY_FOLD_ITEMS = 40;
const surveyFailureText = (key: string | null): NativeUiKey | null => (key === 'save' || key === 'submit' ? SURVEY_FAILURE[key] : null);

function LiveSurveyCard({ survey, chapterSurvey = false, zone, regionalFormats = null, onUpdated }: {
  survey: MemberSurvey;
  chapterSurvey?: boolean;
  zone: string;
  regionalFormats?: OrganizationRegionalFormats | null;
  onUpdated: () => void;
}) {
  const { language, t } = useNativeUi();
  const writer = useBusinessWriter();
  const subject = chapterSurvey ? `chapter:${survey.id}` : survey.id;
  const requests = useBusinessRequests(writer, subject);
  const theme = useTheme();
  // The answers the server holds, or the ones this card just saved until the
  // fresh snapshot carries them.
  const serverAnswers = survey.session?.answers ?? {};
  const serverBasis = JSON.stringify(serverAnswers);
  const [acknowledged, setAcknowledged] = useBusinessDraftState<{ basis: string; answers: SurveyAnswers } | null>(null, subject);
  const baseline = acknowledged && acknowledged.basis === serverBasis ? acknowledged.answers : serverAnswers;
  const held = useRetainedDraft<SurveyAnswers>({
    surface: surveyAnswersSurface, item: subject, empty: baseline, fresh: true, scope: chapterSurvey ? 'chapter' : 'organization', basis: JSON.stringify(baseline),
  });
  const answers = held.value;
  const [busy, setBusy] = useBusinessState<SurveyKind | null>(null);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, null);
  const [notice, setNotice] = useBusinessDraftState<{ text: NativeUiKey; error: boolean } | null>(null, subject);
  const [acceptedSubmit, setAcceptedSubmit] = useBusinessDraftState(false, subject);
  const submitted = acceptedSubmit || surveySessionStatus(survey) === 'submitted';
  const closed = chapterSurvey && survey.closed;
  const locked = busy !== null || held.pending !== false;
  // #13874 area 13: a button held by a send in flight says so; an earlier
  // send that is still unconfirmed keeps its existing notice and no new claim.
  const surveyWait = busy !== null || held.pending === 'sending' ? t('Wait for the current action to finish.') : undefined;
  const visible = useMemo(() => visibleQuestions(survey, answers) as SurveyQuestion[], [survey, answers]);
  // Record 14904 (as #14400 did for long lists): a survey with more than
  // SURVEY_FOLD_ITEMS questions and choices folds its questions behind one
  // control that names how many there are, so the Voting screen's
  // accessibility tree stays small enough for iPhone accessibility tools.
  const [questionsShown, setQuestionsShown] = useBusinessDraftState(false, subject);
  const surveyItems = visible.reduce((sum, question) => sum + 1 + (Array.isArray(question.options) ? question.options.length : 0), 0);
  const foldable = surveyItems > SURVEY_FOLD_ITEMS;
  const missing = missingRequiredQuestions(survey, answers) as SurveyQuestion[];
  // A response submitted elsewhere never takes the person's unsaved answers
  // with it: they stay on screen, locked, with a notice, until the person
  // discards them. The survey takes one response, so nothing is offered to
  // send them again. A send in flight from this person decides itself.
  const keptAfterSubmit = submitted && held.shown && held.pending !== 'sending' && JSON.stringify(answers) !== JSON.stringify(baseline);
  function setAnswer(questionID: string, value: SurveyAnswer | undefined) {
    held.set((current) => withAnswer(current, questionID, value) as SurveyAnswers);
    setNotice(null);
    // An answer can reveal follow-up questions; a card the person is working
    // in never folds itself away.
    setQuestionsShown(true);
  }
  async function run(kind: SurveyKind) {
    await operate(kind, async () => {
    if (!held.shown || held.pending !== false || keptAfterSubmit) return;
    const current = requests.capture().isCurrent;
    // Unchanged answers (already saved) send without a held attempt.
    const attempt = held.begin();
    // Hidden descendants are pruned from exactly the answers this attempt holds.
    const answers = attempt ? attempt.value : baseline;
    const sent = pruneHiddenAnswers(survey, answers) as SurveyAnswers;
     setNotice(null);
    // #15068: the writes wait for their answer with no read deadline, as on the
    // website: a slow save or submit that landed showed a failure first.
    try {
      if (kind === 'save') {
        await saveMobileSurveySession(writer, survey.id, sent);
        attempt?.settle('done');
        setAcknowledged({ basis: serverBasis, answers: sent });
        setNotice({ text: 'Progress saved.', error: false });
      } else {
        if (chapterSurvey) {
          const choice = sent[CHAPTER_SURVEY_QUESTION];
          if (typeof choice !== 'string') throw new Error('Missing campaign survey answer');
          await submitMobileChapterSurvey(writer, survey, choice);
        } else {
          await submitMobileSurveySession(writer, survey.id, sent);
        }
        attempt?.settle('done');
        setAcceptedSubmit(true);
        setNotice({ text: 'Survey submitted.', error: false });
        if (await writer.isCurrent() && current()) void haptics.success();
      }
      if (await writer.isCurrent() && current()) await onUpdated();
    } catch (failure) {
      attempt?.settle({ failed: kind });
      const closed = chapterSurvey && typeof failure === 'object' && failure !== null && 'message' in failure && failure.message === 'this pulse is closed';
      setNotice({ text: closed ? 'This survey has closed. Your answer was not sent.' : isDemoPractice(failure) ? PRACTICE_ONLY : SURVEY_FAILURE[kind], error: true });
    }

    });
  }
  // A failure line from this mount, or the one held with the answers.
  const heldFailure = surveyFailureText(held.failed);
  const line = notice ?? (heldFailure ? { text: heldFailure, error: true } : null);
  // Never folded while something on the card needs the person's attention:
  // a send in flight, a notice (saved, or failed), kept or stale answers.
  const attention = locked || line !== null || keptAfterSubmit || Boolean(held.stale);
  const folded = foldable && !questionsShown && !attention;
  const foldControl = foldable && !attention
    ? <Button label={questionsShown ? t('Hide the questions') : (visible.length === 1 ? t('Show the question') : t('Show the {count} questions', { count: visible.length }))} variant="secondary" onPress={() => setQuestionsShown((value) => !value)} />
    : null;
  // Record 14689, area 4, and record 14723: organization and chapter surveys
  // give their closing time in one format, in the reader's group clock.
  const closesAt = formatZoneInstant(parseDatabaseTimestamp(survey.closesAt), language, zone, regionalFormats);
  return <Card>
    <MetaRow label={(chapterSurvey ? t('Campaign survey') : surveyKicker(survey, t)).toLocaleUpperCase()} status={submitted ? t('Submitted') : closed ? t('Closed') : survey.session ? t('In progress') : t('Survey open')} />
    <Heading level={3}>{survey.title}</Heading>
    {survey.description ? <Body muted>{survey.description}</Body> : null}
    {survey.floorWaived ? <Body muted>{t('This survey may show results when fewer than 25 people have answered.')}</Body> : null}
    {survey.closesAt ? <Body muted>{closesAt ? t(closed ? 'Closed {when}' : 'Closes {when}', { when: closesAt }) : t('Closing time unavailable')}</Body> : null}
    {/* #14696: the guide sits above the questions. It opens in a sheet over this card,
        so the unsubmitted answers stay held and focus comes back to the guide's button. */}
    <DecisionGuideSlot read={survey.decisionGuide ? { status: 'ready', guide: survey.decisionGuide } : survey.decisionGuideUnreadable ? { status: 'unreadable' } : { status: 'none' }}>
      <Body muted>{t('The guide is optional. Nothing you choose in it answers this survey.')}</Body>
    </DecisionGuideSlot>
    {/* One control in one place, so VoiceOver keeps its focus on it when it is pressed. */}
    {(!submitted || keptAfterSubmit) && held.shown ? foldControl : null}
    {submitted && !keptAfterSubmit ? <Body>{t('Your response is complete.')}</Body> : !held.shown ? (held.readFailure ? null : <Body muted>{t('Loading your answers…')}</Body>) : folded ? null : closed ? <>
      {visible.map((question, index) => <LiveSurveyQuestion
        key={question.id}
        question={question}
        value={answers[question.id]}
        disabled
        disabledReason={t('Closed')}
        sectionTitle={question.sectionTitle && (index === 0 || visible[index - 1]?.sectionKey !== question.sectionKey) ? question.sectionTitle : null}
        onChange={() => undefined}
      />)}
      <Body muted>{t('Closed')}</Body>
    </> : <>
      {visible.map((question, index) => <LiveSurveyQuestion
        key={question.id}
        question={question}
        value={answers[question.id]}
        disabled={locked || keptAfterSubmit}
        disabledReason={keptAfterSubmit ? t('This survey was submitted elsewhere. Your unsaved answers are kept here until you discard them.') : surveyWait ?? t('Resolve the previous submission before editing.')}
        sectionTitle={question.sectionTitle && (index === 0 || visible[index - 1]?.sectionKey !== question.sectionKey) ? question.sectionTitle : null}
        onChange={(value) => setAnswer(question.id, value)}
      />)}
      {keptAfterSubmit ? <><Body accessibilityRole="alert">{t('This survey was submitted elsewhere. Your unsaved answers are kept here until you discard them.')}</Body>
        <Button label={t('Discard my unsaved answers')} variant="destructive" onPress={() => { held.discard(); setNotice(null); }} /></> : <>
      {held.stale ? <><Body>{t('Your saved answers changed while you were away. Your unsaved answers are kept here.')}</Body>
        <Button label={t('Use my saved answers')} variant="secondary" disabled={locked} disabledReason={surveyWait} onPress={() => { held.discard(); setNotice(null); }} /></> : null}
      {line ? <Body accessibilityRole={line.error ? 'alert' : undefined} style={line.error ? { color: theme.destructive } : undefined}>{t(line.text)}</Body> : null}
      {chapterSurvey ? null : <Button label={busy === 'save' ? t('Saving…') : t('Save for later')} variant="secondary" busy={busy === 'save'} disabled={locked} disabledReason={surveyWait} onPress={() => { void run('save'); }} />}
      {/* System B: what is still missing is written under the blocked button. */}
      <Button label={busy === 'submit' ? t('Submitting…') : t('Submit survey')} busy={busy === 'submit'} disabled={locked || missing.length > 0}
        disabledReason={locked ? surveyWait : missing.length === 1
          ? t('1 required question still needs an answer.')
          : t('{count} required questions still need an answer.', { count: missing.length })}
        onPress={() => { void run('submit'); }} />
      </>}
    </>}
  </Card>;
}

function LiveSurveyQuestion({ question, value, disabled, disabledReason, sectionTitle, onChange }: {
  question: SurveyQuestion;
  value: SurveyAnswer | undefined;
  disabled: boolean;
  disabledReason: string;
  sectionTitle: string | null;
  onChange: (value: SurveyAnswer | undefined) => void;
}) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const label = `${question.label}${question.required ? ' *' : ''}`;
  const header = <>
    {sectionTitle ? <Heading level={3}>{sectionTitle}</Heading> : null}
    <Body>{label}</Body>
    {disabled ? <Body muted>{disabledReason}</Body> : null}
  </>;
  if (question.type === 'text' || question.type === 'paragraph') {
    const paragraph = question.type === 'paragraph';
    return <View style={styles.surveyQuestion}>
      {header}
      <TextInput
        accessibilityLabel={label}
        editable={!disabled}
        multiline={paragraph}
        maxLength={paragraph ? SURVEY_TEXT_LIMITS.paragraph : SURVEY_TEXT_LIMITS.text}
        value={typeof value === 'string' ? value : ''}
        onChangeText={(text) => onChange(text === '' ? undefined : text)}
        placeholder={paragraph ? t('Your answer') : undefined}
        placeholderTextColor={theme.quietForeground}
        style={[styles.input, paragraph ? styles.surveyParagraph : null, { borderColor: theme.border, color: theme.cardForeground, backgroundColor: theme.card }]}
      />
    </View>;
  }
  const choices = surveyChoices(question, { yes: t('Yes'), no: t('No answer choice') }) as { value: string | number; label: string }[];
  if (question.type === 'checkbox') {
    const selected = Array.isArray(value) ? value : [];
    return <View style={styles.surveyQuestion}>
      {header}
      {question.maxSelections ? <Body muted>{t('Choose up to {count}.', { count: question.maxSelections })}</Body> : null}
      {!disabled && question.maxSelections && selected.length >= question.maxSelections ? <Body muted>{t('Deselect an answer to choose another.')}</Body> : null}
      {choices.map((choice) => {
        const checked = selected.some((item) => String(item) === String(choice.value));
        const atLimit = Boolean(question.maxSelections && selected.length >= question.maxSelections);
        return <ReasonedPressable
          key={String(choice.value)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked, disabled: disabled || (!checked && atLimit) }}
          disabled={disabled || (!checked && atLimit)} disabledReason={disabled ? disabledReason : t('Deselect an answer to choose another.')} reasonShown
          onPress={() => onChange(toggleSelection(question, selected, choice.value) as SurveyAnswer)}
          style={({ pressed }) => [styles.option, { borderColor: checked ? theme.ring : theme.border, backgroundColor: checked ? theme.secondary : theme.card, opacity: pressed ? 0.82 : 1 }]}
        ><Text style={[styles.optionText, { color: theme.cardForeground }]}>{choice.label}</Text></ReasonedPressable>;
      })}
    </View>;
  }
  return <View style={styles.surveyQuestion}>
    {header}
    {(question.type === 'scale' || question.type === 'rating') && (question.scaleMinLabel || question.scaleMaxLabel)
      ? <Body muted>{[question.scaleMinLabel, question.scaleMaxLabel].filter(Boolean).join(' → ')}</Body> : null}
    {choices.map((choice) => {
      const chosen = String(value ?? '') === String(choice.value);
      return <ReasonedPressable
        key={String(choice.value)}
        accessibilityRole="radio"
        accessibilityState={{ selected: chosen, disabled }}
        disabled={disabled} disabledReason={disabledReason} reasonShown
        onPress={() => onChange(choice.value)}
        style={({ pressed }) => [styles.option, { borderColor: chosen ? theme.ring : theme.border, backgroundColor: chosen ? theme.secondary : theme.card, opacity: pressed ? 0.82 : 1 }]}
      ><Text style={[styles.optionText, { color: theme.cardForeground }]}>{choice.label}</Text></ReasonedPressable>;
    })}
  </View>;
}

const MEETING_SCHEDULER_ROLES: readonly MobileStaffRole[] = ['steward', 'coordinator', 'advisor', 'vp', 'admin'];
// #14589: the roles scan_event_checkin admits (private.event_checkin_staff).
const EVENT_CHECKIN_ROLES: readonly MobileStaffRole[] = ['steward', 'advisor', 'admin'];

const EVENTS_LIST_COPY = {
  en: {
    loading: 'Loading meetings',
    loadingBody: 'Reading the campaign calendar and your attendance history.',
    // #12824 (android-advisor-036): the staff desk reads the calendar, not the viewer's own attendance.
    deskLoadingBody: 'Reading the campaign calendar.',
    empty: 'No meetings',
    emptyBody: 'Published campaign meetings will appear here.',
    upcoming: 'Upcoming',
    noUpcoming: 'No upcoming meetings.',
    recentlyEnded: 'Recently ended meetings',
    cancelledUpcoming: 'Cancelled upcoming meetings',
    past: 'Past',
  },
  es: {
    loading: 'Cargando reuniones',
    loadingBody: 'Consultando el calendario de la campaña y tu historial de asistencia.',
    deskLoadingBody: 'Consultando el calendario de la campaña.',
    empty: 'No hay reuniones',
    emptyBody: 'Aquí aparecerán las reuniones publicadas de la campaña.',
    upcoming: 'Próximas reuniones',
    noUpcoming: 'No hay próximas reuniones.',
    recentlyEnded: 'Reuniones recién terminadas',
    cancelledUpcoming: 'Próximas reuniones canceladas',
    past: 'Reuniones pasadas',
  },
};

const EVENT_CHECK_IN_CLOSES_AFTER_MS = 4 * 60 * 60 * 1_000;
// #14400: keep Events and My chapter well under iOS's 5,000-node accessibility
// tree cap by rendering a bounded slice per section behind explicit "Show earlier"
// / "Show more" controls while preserving headings, totals, reading and focus order.
const LIVED_IN_LIST_PAGE_SIZE = 10;
type EventListSection = 'upcoming' | 'recentlyEnded' | 'cancelledUpcoming' | 'past';
const INITIAL_EVENT_LIST_LIMITS: Record<EventListSection, number> = {
  upcoming: LIVED_IN_LIST_PAGE_SIZE,
  recentlyEnded: LIVED_IN_LIST_PAGE_SIZE,
  cancelledUpcoming: LIVED_IN_LIST_PAGE_SIZE,
  past: LIVED_IN_LIST_PAGE_SIZE,
};
type ChapterListSection = 'documents' | 'records' | 'broadcasts';
const INITIAL_CHAPTER_LIST_LIMITS: Record<ChapterListSection, number> = {
  documents: LIVED_IN_LIST_PAGE_SIZE,
  records: LIVED_IN_LIST_PAGE_SIZE,
  broadcasts: LIVED_IN_LIST_PAGE_SIZE,
};

// Ledger 1845 & 1849: past the upcoming page's cut, keep at most one extra page
// of cards in schedule order. Focus and recent actions count against that same
// allowance before open check-ins and Going events fill remaining vacancies, so
// repeated RSVP changes never grow the list past the bound (#14400).
function upcomingPinnedPastCut<T extends { id: string }>(
  rest: readonly T[],
  keptInPriorityOrder: readonly string[],
  needs: ReadonlyArray<(event: T) => boolean>,
  cap = LIVED_IN_LIST_PAGE_SIZE,
): Set<string> {
  const pinned = new Set<string>();
  const restIDs = new Set(rest.map((event) => event.id));
  for (const id of keptInPriorityOrder) {
    if (pinned.size >= cap) return pinned;
    if (restIDs.has(id)) pinned.add(id);
  }
  for (const need of needs) {
    for (const event of rest) {
      if (pinned.size >= cap) return pinned;
      if (!pinned.has(event.id) && need(event)) pinned.add(event.id);
    }
  }
  return pinned;
}

// Ledger 1849: advance past already-visible pinned cards so every "Show more"
// press reveals hidden events rather than re-showing the same slice.
function nextUpcomingLimit<T extends { id: string }>(
  items: readonly T[],
  currentLimit: number,
  alreadyVisiblePastCut: ReadonlySet<string>,
  pageSize = LIVED_IN_LIST_PAGE_SIZE,
): number {
  let revealed = 0;
  let index = Math.min(currentLimit, items.length);
  while (index < items.length && revealed < pageSize) {
    const item = items[index];
    if (item && !alreadyVisiblePastCut.has(item.id)) revealed += 1;
    index += 1;
  }
  return Math.max(currentLimit + pageSize, index);
}

// The button on an event's card that an outcome belongs to (#16114).
type EventPlace = { eventID: string; action: 'rsvp' | 'check-in' };

// What became of the press, under its button; the page shows it whole.
function EventAnswer({ attempt, busy, failed = false, children }: { attempt: unknown; busy: boolean; failed?: boolean; children: ReactNode }) {
  const theme = useTheme();
  const line = useOutcomeInView(attempt, busy);
  return <View ref={line} collapsable={false}><Body accessibilityRole={failed ? 'alert' : undefined} style={failed ? { color: theme.destructive } : undefined}>{children}</Body></View>;
}

function meetingCheckInWindowOpen(event: LivedInEvent, nowMs: number): boolean {
  const start = Date.parse(event.startsAt);
  return (event.eventKind ?? 'meeting') === 'meeting'
    && nowMs >= start - 2 * 60 * 60 * 1_000 && nowMs <= start + EVENT_CHECK_IN_CLOSES_AFTER_MS;
}

function LiveEventsScreen({ staffDesk = false, sourceID }: { staffDesk?: boolean; sourceID?: string }) {
  // A place kept on one line at normal text is wider than the card at the
  // largest: Android then cut "Union Hall" between two letters.
  const placeRoom = Math.floor(28 / Math.max(1, useTextScale()));
  void TAMARACK_CHECK_IN_LABEL;
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, sourceID);
  const theme = useTheme();
  const { catalogLabel, language, locale, t } = useNativeUi();
  // The no-chapter setup directions name website labels, which take the plural term too (#11793).
  const { chapterTerm, chaptersTerm } = useMemberNavigationLabels({ chapter: language === 'en' });
  const chapterText = (text: string) => nativeChapterText(text, chapterTerm, language);
  const eventLanguage = language;
  const { viewerZone, zones } = useSessionViewerTimeZone();
  // #12824: the staff desk's loading line names the calendar, not the viewer's own attendance.
  const listCopy = staffDesk ? { ...EVENTS_LIST_COPY[language], loadingBody: EVENTS_LIST_COPY[language].deskLoadingBody } : EVENTS_LIST_COPY[language];
  // #11708: the event read lists only the reader's chapter's events, so for a
  // person in no chapter "No events" hides why.
  const noChapter = useConfirmedNoChapter();
  const { captureAuthenticatedSessionGuard, authorizedRoles, dashboard, mode, sampleHat, liveSampleBackend } = useApp();
  const { sharedDemoVisit } = useApp();
  const [events, setEvents] = useBusinessDraftState<LivedInEvent[] | null>(null);
  const datedChapters = new Set(events?.filter((event) => event.eventDate).map((event) => event.chapterID));
  useZoneCalendarDay(zones?.released ? zones.chapters.filter((chapter) => datedChapters.has(chapter.chapterId))
    .map((chapter) => chapter.timeZone ?? zones.organization.timeZone) : []);
  const [focusedCheckInEventID, setFocusedCheckInEventID] = useBusinessDraftState<string | null>(null, sourceID ?? null);
  const [eventLimits, setEventLimits] = useBusinessDraftState<Record<EventListSection, number>>(INITIAL_EVENT_LIST_LIMITS, sourceID ?? null);
  const showMoreEvents = (section: EventListSection, nextLimit?: number) => {
    setEventLimits((current) => ({
      ...current,
      [section]: Math.max(current[section] + LIVED_IN_LIST_PAGE_SIZE, nextLimit ?? 0),
    }));
  };
  // Ledger 1845 & 1849: a card the person answered or checked in on stays where
  // it is, ordered newest action first so recent actions keep pin priority.
  const [actedEventIDs, setActedEventIDs] = useBusinessDraftState<string[]>([], sourceID ?? null);
  const keepEventShown = (id: string) => setActedEventIDs((current) => [id, ...current.filter((item) => item !== id)]);
  const [eventClock, setEventClock] = useState(0);
  useEffect(() => {
    const nowMs = Date.now();
    const focusStart = events?.find((event) => event.id === focusedCheckInEventID)?.startsAt;
    const focusClose = Date.parse(focusStart ?? '') + EVENT_CHECK_IN_CLOSES_AFTER_MS + 1;
    // rsvp_to_event refuses once a meeting has started (event_past), so the
    // screen also redraws at the next meeting start to take Going away then.
    const nextStart = (events ?? []).reduce((next, event) => {
      const start = Date.parse(event.startsAt);
      return !event.cancelled && (event.eventKind ?? 'meeting') === 'meeting' && start > nowMs && start < next ? start : next;
    }, Infinity);
    const wait = Math.min(nextMeetingEnd(events ?? [], nowMs), nextStart, focusClose > nowMs ? focusClose : Infinity) - nowMs;
    if (!Number.isFinite(wait)) return undefined;
    const timer = setTimeout(() => setEventClock(Date.now()), Math.min(wait, 2_147_000_000));
    return () => clearTimeout(timer);
  }, [events, eventClock, focusedCheckInEventID]);
  const [eventsSource, setEventsSource] = useBusinessDraftState<string | undefined>(undefined);
  const [draftReadRefused, setDraftReadRefused] = useBusinessDraftState<{ sourceID: string | undefined } | null>(null);
  const [code, setCode] = useBusinessDraftState<Record<string, string>>({});
  const [busy, setBusy] = useBusinessState<string | null>(null);
  const [operate, eventActionInProgress] = useBusinessOperation<typeof busy>(setBusy, null);
  const [errorText, setError] = useBusinessDraftState<string | null>(null);
  const error = errorText ? catalogLabel(errorText) : null;
  // `errorAt` names the button that an error belongs to; null: the page.
  const [errorAt, setErrorAt] = useBusinessDraftState<EventPlace | null>(null, sourceID ?? null);
  const [answer, setAnswer] = useBusinessDraftState<(EventPlace & { failed: boolean; text: string }) | null>(null, sourceID ?? null);
  // #14589: the event whose camera Scan or check-in station is open, held
  // above the route for this reader (checkinSurface.ts) so the camera
  // prompt's resume re-check does not close it. Only an authenticated reader
  // has a scope; a different reader, organization, chapter or role on this
  // mounted desk drops the earlier reader's surface.
  // The scope also names this sign-in (a new sign-in by the same person
  // starts clean) and this desk's source, so two stacked
  // desks never both open one station.
  const surfaceOwner = useBusinessRequestOwner();
  const surfaceSignIn = useApp().session?.user?.last_sign_in_at ?? null;
  const surfaceScope = mode === 'authenticated' && surfaceOwner.person
    ? JSON.stringify([surfaceOwner.person, surfaceOwner.workspace, surfaceSignIn, sourceID ?? null]) : null;
  // Opened by a press on this mounted desk (it slides in) rather than
  // restored after the resume re-check (it appears at once).
  const surfacePressed = useRef(false);
  const openSurface = useSyncExternalStore(subscribeCheckinSurface, checkinSurface, checkinSurface);
  const previousSurfaceScope = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (surfaceScope === null) return;
    const previous = previousSurfaceScope.current;
    previousSurfaceScope.current = surfaceScope;
    if (previous !== null && previous !== surfaceScope) closeCheckinSurface(previous);
  }, [surfaceScope]);
  const scanSheetEventID = staffDesk ? checkinSurfaceFor(openSurface, surfaceScope, 'scan') : null;
  const stationEventID = staffDesk ? checkinSurfaceFor(openSurface, surfaceScope, 'station') : null;
  const setScanSheetEventID = (eventID: string | null) => {
    surfacePressed.current = eventID !== null;
    if (eventID === null) closeCheckinSurface(surfaceScope ?? undefined);
    else if (surfaceScope !== null) openCheckinSurface(surfaceScope, eventID, 'scan');
  };
  const setStationEventID = (eventID: string | null) => {
    surfacePressed.current = eventID !== null;
    if (eventID === null) closeCheckinSurface(surfaceScope ?? undefined);
    else if (surfaceScope !== null) openCheckinSurface(surfaceScope, eventID, 'station');
  };
  const scanSheetEvent = scanSheetEventID ? events?.find((event) => event.id === scanSheetEventID) ?? null : null;
  const stationEvent = stationEventID ? events?.find((event) => event.id === stationEventID) ?? null : null;
  const [scanResults, setScanResults] = useBusinessDraftState<Record<string, MobileEventScanResult>>({});
  const [reload, setReload] = useBusinessDraftState(0);
  // The scan outcome is spoken through the shared announcement queue, so each
  // scan is a distinct attempt that supersedes this desk's previous pending
  // line and is cancelled if the desk unmounts before VoiceOver reaches it.
  const queueScanAnnouncement = useAccessibilityAnnouncementQueue(staffDesk ? 'events-desk-scan' : 'events-scan');
  const queueCalendarAnnouncement = useAccessibilityAnnouncementQueue(staffDesk ? 'events-desk-calendar' : 'events-calendar');
  // A check-in code field lifts its Check in or Scan check-in button with it
  // above the keyboard (#11056): each row holds one block that lifts.
  // This screen renders the Screen, so its relay goes inside it (#11076).
  const checkInReveal = useScreenKeyboardRevealBlocks();
  const revealCheckIn = checkInReveal.block;
  // The staff desk only offers the steward scan workflow when the loaded
  // staff scope proves a steward grant; any other route renders nothing and
  // issues no RPC. The server re-checks the grant inside scan_event_checkin.
  // #14589: the server admits the Steward, Advisor and Admin of the event's
  // chapter (private.event_checkin_staff, 20261216120000), and the phone
  // offers check-in, Scan and the station to the same roles.
  const stewardScanAllowed = staffDesk && EVENT_CHECKIN_ROLES.some((role) => authorizedRoles.includes(role));
  // #9099 part 1: the roles private.member_can_manage_events admits may
  // schedule a chapter meeting here; the RPC checks the role again.
  const meetingScheduleAllowed = staffDesk && MEETING_SCHEDULER_ROLES.some((role) => authorizedRoles.includes(role));
  // The feed also carries public and cross-agency meetings owned by other
  // campaigns, but scan_event_checkin only accepts meetings in the committee
  // member's own campaign. Offer the scan control only where a token can actually be taken.
  const stewardChapterID = dashboard?.member.chapterID ?? null;
  function stewardCanScan(event: LivedInEvent) {
    return stewardScanAllowed && stewardChapterID !== null && event.chapterID === stewardChapterID;
  }
  // #14589: a held Scan comes back only while the event still takes
  // check-ins, as the desk's own buttons require; a held station
  // comes back closed instead (#15017, below).
  function checkinSurfaceAllowed(event: LivedInEvent) {
    return stewardCanScan(event) && !event.cancelled && event.checkInOffered && meetingCheckInWindowOpen(event, Date.now());
  }
  // #15017: a station stays on after its event stops taking
  // check-ins (the window closes or the event is cancelled), so the desk never
  // shows on a phone left at the door without the Leave question; it says
  // check-in has closed and reads no more codes. Only a person who can no
  // longer check people in to the event loses it at once. The desk redraws as
  // the window closes so the station shows that without waiting for a reload.
  const stationClosed = stationEvent !== null && !checkinSurfaceAllowed(stationEvent);
  const stationCloseAt = stationEvent && !stationClosed ? Date.parse(stationEvent.startsAt) + EVENT_CHECK_IN_CLOSES_AFTER_MS + 1 : null;
  // eventClock re-arms the timer if it fires early, before the window closes.
  useEffect(() => {
    if (stationCloseAt === null) return undefined;
    const timer = setTimeout(() => setEventClock(Date.now()), Math.min(Math.max(stationCloseAt - Date.now(), 0), 2_147_000_000));
    return () => clearTimeout(timer);
  }, [stationCloseAt, eventClock]);
  const eventReads = useRef(0);
  const refreshEvents = useCallback(async () => {
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return false;
    const at = ++eventReads.current;
    const current = () => at === eventReads.current && ticket.isCurrent(); setEvents(null); setFocusedCheckInEventID(null); setError(null); setErrorAt(null); setAnswer(null);
    let missingSource = false;
    return await withReadDeadline((async () => {
      if (sourceID) {
        const source = await connectedWorkflowApi()?.context({ kind: 'event', id: sourceID });
        if (!source?.available) { missingSource = source?.available === false; throw new Error('Source unavailable'); }
      }
      if (!current()) return [];
      const value = await loadMobileEventsHistory();
      if (sourceID && !value.some((event) => event.id === sourceID)) { missingSource = true; throw new Error('Source unavailable'); }
      return value;
    })()).then((value) => {
      if (!current()) return false;
      setEventsSource(sourceID); setDraftReadRefused(null); setEvents(sourceID ? value.filter((event) => event.id === sourceID) : value);
      return true;
    }).catch((error: unknown) => { if (current()) { if (missingSource || isAuthoritativeReadRefusal(error)) setDraftReadRefused({ sourceID }); setError('Meetings could not be refreshed.'); } return false; });
  }, [sourceID, requests, setEventsSource, setDraftReadRefused, setEvents, setFocusedCheckInEventID, setError, setErrorAt, setAnswer]);
  useEffect(() => { void refreshEvents(); return () => { eventReads.current += 1; }; }, [reload, refreshEvents]);
  // A saved RSVP or check-in updates only that card. Bumping the reload key
  // would swap the list for "Loading meetings" and remount it at the oldest
  // meeting, far above the card the worker just acted on.
  function updateEvent(eventID: string, patch: Partial<LivedInEvent>) {
    setEvents((current) => current?.map((item) => item.id === eventID ? { ...item, ...patch } : item) ?? current);
  }
  // BUG-UNIONGROUND-PHONE-DEMO-SHARED-WRITES-INHERITED-BY-NEXT-VISITOR-20261125:
  // every demo visitor is the same shared persona, so a demo visit keeps its
  // RSVP and check-in in visit state and sends nothing, as the rights steward
  // request does (#10141). Outside the demo the real writes are unchanged.
  const practice = Boolean(sampleHat);
  const announcePractice = useAccessibilityAnnouncementQueue(staffDesk ? 'events-desk-practice' : 'events-practice');
  function practiseEvent(event: LivedInEvent, kind: 'rsvp' | 'checkin', value: string) {
    sharedDemoVisit?.choose(`event-${kind}:${event.id}`, value);
    if (kind === 'checkin') setCode((current) => { const next = { ...current }; delete next[event.id]; return next; });
    announcePractice(t(PRACTICE_KEPT));
    void haptics.success();
  }
  function pressRsvp(event: LivedInEvent, status: 'going' | 'not_going') {
    keepEventShown(event.id);
    if (practice) practiseEvent(event, 'rsvp', status); else void changeRsvp(event, status);
  }
  function pressCheckIn(event: LivedInEvent) {
    keepEventShown(event.id);
    if (practice) practiseEvent(event, 'checkin', new Date().toISOString()); else void checkIn(event);
  }
  // The stored card with this visit's practice answers laid over it. The
  // Events desk shows the stored card: it has no practice note, and its scan
  // is a real staff write.
  function eventInVisit(event: LivedInEvent): LivedInEvent {
    if (staffDesk || !practice || !sharedDemoVisit) return event;
    const rsvp = sharedDemoVisit.choices[`event-rsvp:${event.id}`];
    const checkedInAt = sharedDemoVisit.choices[`event-checkin:${event.id}`];
    return { ...event, ...(rsvp === 'going' || rsvp === 'not_going' ? { rsvp } : {}), ...(checkedInAt ? { checkedInAt } : {}) };
  }
  // #16114: what became of an RSVP or a check-in stands beside the button that
  // was pressed; at the top of the page nobody on a lower card saw it.
  useAlertAnnouncement(busy !== null ? null : (errorAt && error) || answer?.text, answer ?? errorAt);
  const saidBeside = (event: LivedInEvent, action: EventPlace['action']) => {
    const here = (place: EventPlace | null) => place?.eventID === event.id && place.action === action;
    const failed = (here(errorAt) && error) || (here(answer) && answer?.failed && answer.text);
    if (failed) return <EventAnswer attempt={here(answer) ? answer : errorAt} busy={busy !== null} failed>{failed}</EventAnswer>;
    return here(answer) ? <EventAnswer attempt={answer} busy={busy !== null}>{answer?.text}</EventAnswer> : null;
  };
  // After a lost answer: reads the events again, brings this card up to date
  // and gives its stored state. Null: they could not be read.
  async function readEventAgain(eventID: string): Promise<LivedInEvent | null> {
    const ticket = requests.capture();
    if (await checkBusinessContinuation(writer, ticket.isCurrent) !== 'current') return null;
    try {
      const fresh = (await withReadDeadline(loadMobileEventsHistory())).find((item) => item.id === eventID);
      if (!fresh || !ticket.isCurrent()) return null;
      updateEvent(eventID, fresh);
      return fresh;
    } catch { return null; } // swallow-ok: the words beside the button say that the event could not be read.
  }
  // True once the change is saved. After a lost answer the event is read again
  // and what it holds is said beside the button; a refusal is thrown on.
  async function savedOnEvent(place: EventPlace, work: () => Promise<void>, holds: (stored: LivedInEvent) => boolean, copy: { saved: NativeUiKey; absent: NativeUiKey; unread: NativeUiKey }): Promise<boolean> {
    setError(null); setErrorAt(place); setAnswer(null);
    try { await work(); return true; }
    // Named again: the list may have been read again meanwhile, which clears it.
    catch (failure) { if (!writeWasNotAnswered(failure)) { setErrorAt(place); throw failure; } }
    const stored = await readEventAgain(place.eventID);
    const saved = stored !== null && holds(stored);
    setAnswer({ ...place, failed: !saved, text: t(saved ? copy.saved : stored ? copy.absent : copy.unread) });
    return saved;
  }
  async function changeRsvp(event: LivedInEvent, status: 'going' | 'not_going') {
    await operate(event.id, async () => {
    try {
      const saved = await savedOnEvent({ eventID: event.id, action: 'rsvp' }, async () => { await setMobileEventRsvp(writer, event.id, status); }, (stored) => stored.rsvp === status, {
        saved: status === 'going' ? 'Your answer is saved: you are going.' : 'Your answer is saved: you are not going.',
        absent: 'We couldn’t confirm your answer. We read the meeting again and it is not saved yet. Choose it again.',
        unread: 'We couldn’t confirm your answer, and the meeting could not be read again. Choose it again when you are connected. It never counts twice.',
      });
      if (saved) { updateEvent(event.id, { rsvp: status }); if (await writer.isCurrent()) void haptics.success(); }
    }
    catch (refusal) { setError(describeEventActionRefusal(refusal, 'rsvp')); }

    });
  }
  async function checkIn(event: LivedInEvent) {
    await operate(event.id, async () => {
    try {
      const saved = await savedOnEvent({ eventID: event.id, action: 'check-in' }, async () => { await checkInMobileEvent(writer, event.id, code[event.id] ?? ''); }, (stored) => stored.checkedInAt !== null, {
        saved: 'Your check-in is saved.',
        absent: 'We couldn’t confirm your check-in. We read the meeting again and you are not checked in yet. Try again.',
        unread: 'We couldn’t confirm your check-in, and the meeting could not be read again. Try again when you are connected. You are never checked in twice.',
      });
      if (saved) { updateEvent(event.id, { checkedInAt: new Date().toISOString() }); if (await writer.isCurrent()) void haptics.success(); }
    }
    catch (refusal) { setError(describeEventActionRefusal(refusal, 'check-in')); }

    });
  }
  async function scanCheckIn(event: LivedInEvent, scannedToken?: string) {
    await operate(event.id, async () => {
    if (!stewardCanScan(event)) return;
     setError(null); setErrorAt(null); setAnswer(null);
    // A new attempt retires this event's prior confirmation so a rejected
    // token can never sit beside a stale success for the same event.
    setScanResults((current) => { const next = { ...current }; delete next[event.id]; return next; });
    try {
      const result = await scanMobileEventCheckin(writer, event.id, scannedToken ?? code[event.id] ?? '');
      setScanResults((current) => ({ ...current, [event.id]: result }));
      // The single-use token is consumed on success; clear it so the next
      // worker can be entered without resubmitting a guaranteed-invalid code.
      setCode((current) => { const next = { ...current }; delete next[event.id]; return next; });
      // The line on the page names the member, so it is no live region: the
      // shared announcement path says the outcome without the name, to
      // VoiceOver and TalkBack alike.
      queueScanAnnouncement(scanResultCopy({ ...result, memberName: '' }, t, language));
      if (await writer.isCurrent()) void haptics.success();
    } catch (error) {
      const copy = scanCheckinRefusalCopy(error);
      setError(copy);
      if (Platform.OS === 'ios') queueScanAnnouncement(catalogLabel(copy));
    }


    });
  }
  const calendarReady = useMemo(() => isCalendarExportAvailable(), []);
  // Item 4 of the calendar-export record: SAMPLE/PREVIEW fixtures never offer
  // export into a real device calendar.
  const calendarOffer = useMemo(() => ({
    mode, sampleHat, liveSampleBackend, calendarReady,
  }), [calendarReady, liveSampleBackend, mode, sampleHat]);
  async function addToCalendar(event: LivedInEvent) {
    await operate(event.id, async () => {
     setError(null); setErrorAt(null); setAnswer(null);
    try {
      const sessionStillCurrent = captureAuthenticatedSessionGuard();
      const payload = await prepareAuthorizedEventCalendarExport(event.id, Date.now());
      const result = await exportToDeviceCalendar(payload, sessionStillCurrent);
      if (result === 'unavailable') setError('No calendar app on this phone could take that meeting.');
      else if (calendarExportWasSaved(result)) void haptics.success();
    } catch (failure) {
      const copy = catalogLabel(calendarExportFailureText(failure, 'event'));
      setError(copy);
      // The error line is a polite live region for TalkBack; VoiceOver hears it here.
      if (Platform.OS === 'ios') queueCalendarAnnouncement(copy);
    }

    });
  }
  const range = groupZoneDayRange(events?.map((item) => item.eventDate || item.startsAt) ?? [], locale, viewerZone);
  const eventCount = events?.length;
  const calendarDescription = staffDesk ? chapterText(t('Schedule campaign meetings and see every meeting on the campaign calendar.'))
    : practice ? t('Demo practice: your RSVP and check-in stay in this visit, and nothing is saved.')
    : t('See campaign meetings, say whether you are going, and check in.');
  return <Screen>
    {checkInReveal.relay}
    {staffDesk ? null : <NativeFeatureGuide feature="events" blocksPractice={() => eventActionInProgress.current} />}
    <Heading>{catalogLabel(staffDesk ? 'Meetings desk' : 'Meetings')}</Heading>
    {/* #12874 (ios-member-347): the count and the demo note are two lines, not one paragraph ending on a lone word. */}
    {/* #12797 (ios-steward-345, ios-admin-091): the count line keeps its place while the list loads, so nothing below it moves down when it arrives. */}
    {eventCount === undefined ? (error ? null : <Body muted accessibilityElementsHidden importantForAccessibility="no-hide-descendants" numberOfLines={1} testID="events-count-placeholder">{' '}</Body>) : <Body muted>{`${t(eventCount === 1 ? '{count} meeting' : '{count} meetings', { count: eventCount })}${range ? ` · ${range}` : ''}`}</Body>}
    {/* #12873: a demo visitor reads what Events is for before the practice note. */}
    {practice && !staffDesk ? <Body muted fitWords>{chapterText(t('See campaign meetings and RSVP.'))}</Body> : null}
    <Body muted fitWords>{calendarDescription}</Body>
    {meetingScheduleAllowed ? <ScheduleMeetingCard freshAccess={events !== null && error === null && eventsSource === sourceID} accessRetired={draftReadRefused !== null && draftReadRefused.sourceID === sourceID} resumeItemID={sourceID ?? 'new'} onScheduled={refreshEvents} /> : null}
    {error && !errorAt ? <Card><View accessibilityLiveRegion="polite"><Body style={{ color: theme.destructive }}>{catalogLabel(error)}</Body></View><Button label={t('Try again')} onPress={() => setReload((value) => value + 1)} /></Card> : null}
    {events === null ? !error && <StateMessage loading title={listCopy.loading} body={chapterText(listCopy.loadingBody)} /> : events.length === 0 ? (!staffDesk && noChapter ? <NoChapterYetMessage place="events" language={language} chapterText={(text) => nativeChapterText(text, chapterTerm, language, chaptersTerm)} /> : <StateMessage title={listCopy.empty} body={chapterText(listCopy.emptyBody)} />) : (() => {
      const nowMs = Date.now();
      const split = splitEventsByTime(events, nowMs, zones);
      const upcomingEvents = split.upcoming;
      const focusedEnded = split.recentlyEnded.find((event) => event.id === focusedCheckInEventID);
      const focusedEvent = focusedEnded ? eventInVisit(focusedEnded) : null;
      const held = focusedEvent?.checkInOffered && meetingCheckInWindowOpen(focusedEvent, nowMs)
        && (staffDesk ? stewardCanScan(focusedEvent) : !focusedEvent.checkedInAt);
      // Moving the native input can drop its keyboard even with a stable key.
      // Let the person leave the field before regrouping their meeting.
      if (held && focusedEnded) upcomingEvents.push(focusedEnded);
      if (stewardChapterID !== null || held) {
        upcomingEvents.sort((a, b) => (
          (stewardChapterID === null ? 0 : Number(b.chapterID === stewardChapterID) - Number(a.chapterID === stewardChapterID))
          || compareEventSchedule(a, b)
        ));
      }
      const firstOtherEvent = stewardChapterID === null ? -1
        : upcomingEvents.findIndex((event) => event.chapterID !== stewardChapterID);
      const recentlyEnded = held ? split.recentlyEnded.filter((event) => event.id !== focusedCheckInEventID) : split.recentlyEnded;
      const renderEvent = (stored: LivedInEvent) => {
      const event = eventInVisit(stored);
      const timing = event.cancelled ? null : eventTimingLabel(event, nowMs, language);
      const eventTime = Date.parse(event.startsAt);
      const upcoming = (event.eventKind ?? 'meeting') === 'meeting' && eventTime > Date.now();
      const checkInOpen = event.checkInOffered && meetingCheckInWindowOpen(event, nowMs);
      const checkInFocus = {
        onFocus: () => setFocusedCheckInEventID(upcomingEvents.includes(stored) ? event.id : null),
        onBlur: () => setFocusedCheckInEventID((current) => current === event.id ? null : current),
      };
      // Tamarack's seeded-event flow substitutes this exact title token at run time.
      // Check-in code for {env:TAMARACK_EVENT_TITLE}
      const scanAllowedHere = stewardCanScan(event);
      // UIKit has no radio-button trait. Use a button with selected state
      // and speak the event on that control, even when reached out of order.
      const rsvpAccessibility: { accessibilityRole?: 'button'; accessibilityValue?: { text: string } } = Platform.OS === 'ios'
        ? { accessibilityRole: 'button', accessibilityValue: { text: event.title } }
        : {};
      // #12808 (ios-advisor-430, ios-member-309): the event pill takes its tone
      // (eventStatusTone), so an unanswered meeting is due only where it can be
      // answered, not the RSVP buttons' mint.
      const rsvpStatus = t(event.rsvp === 'going' ? 'Going' : event.rsvp === 'not_going' ? 'Not Going' : 'No RSVP');
      const status = event.cancelled ? t('event.status.cancelled')
        : event.eventKind && event.eventKind !== 'meeting' ? eventTypeText(eventLanguage, event.eventKind)
        : event.checkedInAt ? t('Checked in') : rsvpStatus;
      return <Card key={event.id}>
      <MetaRow label={t('EVENT')} status={status} preserveStatusCase tone={eventStatusTone(event, nowMs, staffDesk)} />
      <Heading level={3}>{keepDashesBack(event.title)}</Heading>
      {/* #12874: the place keeps together instead of stranding its last word or a house number, and the agenda never breaks a word at its hyphen. */}
      <Body muted>{keepDayHalves(eventWhenLabel(event, eventLanguage, viewerZone, zones))}{timing ? ` · ${timing}` : null}{'\u00a0· '}{wrapPlace(event.location, placeRoom)}</Body>{event.summary ? <FoldedText text={keepHyphenatedWords(event.summary)} moreLabel={t('Show the whole agenda')} lessLabel={t('Show less of the agenda')} /> : null}{event.cancelled && event.cancellationReason ? <Body muted>{t('Cancellation note: {reason}', { reason: event.cancellationReason })}</Body> : null}
      {!event.checkInOffered ? <Body muted>{t('No check-in')}</Body> : eventCheckInClosed(event) ? <Body muted>{t('Check-in closed. This meeting has ended.')}</Body> : null}
      {!staffDesk && !event.cancelled && upcoming && event.rsvpOpen !== false ? <View accessibilityRole="radiogroup" accessibilityLabel={t('RSVP for {title}', { title: event.title })}>
        <EventRsvpChoices rsvp={event.rsvp} busy={busy !== null} accessibility={rsvpAccessibility} onChoose={(status) => pressRsvp(event, status)} />
      </View> : null}
      {/* Staff switched RSVP collection off: say so instead of offering a Going the server would refuse. A member who already said yes can still withdraw, as on web. */}
      {!staffDesk && !event.cancelled && upcoming && event.rsvpOpen === false ? <><Body muted>{eventRsvpClosedText(eventLanguage)}</Body>{event.rsvp === 'going' ? <View style={styles.actions}><Button {...rsvpAccessibility} label={t("Can't go")} variant="secondary" disabled={busy !== null} disabledReason={t('Wait for the current action to finish.')} onPress={() => pressRsvp(event, 'not_going')} /></View> : null}</> : null}
      {saidBeside(event, 'rsvp')}
      {offersEventCalendarExport(calendarOffer, event, Date.now()) ? <View style={styles.actions}><Button label={t('Add to calendar')} variant="secondary" disabled={busy !== null} disabledReason={t('Wait for the current action to finish.')} onPress={() => { void addToCalendar(event); }} /></View> : null}
      {!staffDesk && !event.cancelled && checkInOpen && !event.checkedInAt ? <View style={styles.inline}><View {...revealCheckIn(`member:${event.id}`).block} style={styles.inline}><TextInput {...withReveal(checkInFocus, revealCheckIn(`member:${event.id}`).field)} accessibilityLabel={t('Check-in code for {title}', { title: event.title })} autoCapitalize="characters" maxLength={32} value={code[event.id] ?? ''} onChangeText={(value) => setCode((current) => ({ ...current, [event.id]: value }))} placeholder={t('Meeting code')} placeholderTextColor={theme.quietForeground} style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} /><Button label={t('Check in')} disabled={busy !== null || !(code[event.id] ?? '').trim()} disabledReason={busy !== null ? t('Wait for the current action to finish.') : t('Type the check-in code first.')} onPress={() => pressCheckIn(event)} /></View></View> : null}
      {saidBeside(event, 'check-in')}
      {practice && !staffDesk && !event.cancelled && checkInOpen && !event.checkedInAt ? <Body muted fitWords>{t('Demo practice: any code works here.')}</Body> : null}
      {scanAllowedHere && !event.cancelled && checkInOpen ? <View style={styles.inline}><View {...revealCheckIn(`scan:${event.id}`).block} style={styles.inline}><TextInput {...withReveal(checkInFocus, revealCheckIn(`scan:${event.id}`).field)} accessibilityLabel={t('Worker check-in code for {title}', { title: event.title })} autoCapitalize="characters" maxLength={32} value={code[event.id] ?? ''} onChangeText={(value) => setCode((current) => ({ ...current, [event.id]: value }))} placeholder={t('Worker code')} placeholderTextColor={theme.quietForeground} style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} /><Button label={t('Check in')} disabled={busy !== null || !(code[event.id] ?? '').trim()} disabledReason={busy !== null ? t('Wait for the current action to finish.') : t('Type the check-in code first.')} onPress={() => { void scanCheckIn(event); }} /></View><View style={styles.inline}><Button variant="secondary" label={t('Scan')} accessibilityLabel={t('Scan a check-in code with the camera for {title}', { title: event.title })} disabled={busy !== null} disabledReason={t('Wait for the current action to finish.')} onPress={() => setScanSheetEventID(event.id)} /><Button variant="secondary" label={t('Start station')} accessibilityLabel={t('Start a check-in station for {title}', { title: event.title })} disabled={busy !== null} disabledReason={t('Wait for the current action to finish.')} onPress={() => setStationEventID(event.id)} /></View></View> : null}
      {scanAllowedHere && scanResults[event.id] ? <Body>{scanResultCopy(scanResults[event.id]!, t, language)}</Body> : null}
      {/* Record 12862 (ios-advisor-067, ios-steward-339, ios-advisor-326): the record's
          actions close the card, after its RSVP and calendar buttons, instead of
          sitting under the title far above the buttons they do not label. */}
      {/* #13103 (ios-coordinator-383): the trigger's 48 pt touch row centres its
          words, so 14 pt of it sat empty under "Meeting actions" on top of the
          card's padding, and every card ended bottom-heavy. That half-band now
          overlaps the padding; the whole target stays inside the card. */}
      <EventActionsEnd>
        <WorkflowActions kind="event" id={event.id} recordTitle={event.title} eventSchedule={event} />
      </EventActionsEnd>
    </Card>; };
      // Keep cards keyed under one parent even when the campaign subheadings
      // change because another meeting ended.
      // Ledger 1845: an open check-in, a Going event, a card acted on and the
      // check-in field being typed in stay shown past the cut (bounded).
      const checkInWaiting = (stored: LivedInEvent) => {
        const event = eventInVisit(stored);
        return !event.cancelled && event.checkInOffered && meetingCheckInWindowOpen(event, nowMs)
          && ((!staffDesk && !event.checkedInAt) || stewardCanScan(event));
      };
      const goingTo = (stored: LivedInEvent) => !staffDesk && !stored.cancelled && eventInVisit(stored).rsvp === 'going';
      const answerDue = (stored: LivedInEvent) => !staffDesk && eventStatusTone(eventInVisit(stored), nowMs, false) === 'due';
      const pastUpcomingCut = upcomingEvents.slice(eventLimits.upcoming);
      const keptEventIDs = focusedCheckInEventID ? [focusedCheckInEventID, ...actedEventIDs] : actedEventIDs;
      const pinnedUpcoming = upcomingPinnedPastCut(pastUpcomingCut, keptEventIDs, [checkInWaiting, goingTo]);
      const hiddenUpcoming = pastUpcomingCut.filter((event) => !pinnedUpcoming.has(event.id));
      const shownUpcoming = [...upcomingEvents.slice(0, eventLimits.upcoming), ...pastUpcomingCut.filter((event) => pinnedUpcoming.has(event.id))];
      const shownOtherAt = firstOtherEvent > 0 ? shownUpcoming.findIndex((event) => event.chapterID !== stewardChapterID) : -1;
      const shownOwnCount = shownOtherAt < 0 ? shownUpcoming.length : shownOtherAt;
      const hiddenGoing = hiddenUpcoming.filter(goingTo).length;
      const hiddenWaiting = hiddenUpcoming.filter((event) => answerDue(event) || (!staffDesk && checkInWaiting(event))).length;
      const group = (key: string, section: EventListSection, label: string, items: LivedInEvent[], moreLabel: string) => {
        if (items.length === 0) return [];
        const shown = items.slice(0, eventLimits[section]);
        return [
          <Heading key={key} level={2}>{label} · {items.length}</Heading>,
          ...shown.map(renderEvent),
          ...(items.length > shown.length ? [
            <Button key={`${key}:more`} label={moreLabel} variant="secondary" onPress={() => showMoreEvents(section)} />,
          ] : []),
        ];
      };
      const rows = [
        <Heading key="section:upcoming" level={2}>{listCopy.upcoming} · {upcomingEvents.length}</Heading>,
        ...(upcomingEvents.length === 0 ? [<Body key="section:empty" muted>{listCopy.noUpcoming}</Body>] : firstOtherEvent > 0 ? [
          <Heading key="section:campaign" level={3}>{chapterText(t('Meetings in this campaign'))}</Heading>,
          ...shownUpcoming.slice(0, shownOwnCount).map(renderEvent),
          ...(shownUpcoming.length > shownOwnCount ? [
            <Heading key="section:other" level={3}>{t('Other meetings')}</Heading>,
            ...shownUpcoming.slice(shownOwnCount).map(renderEvent),
          ] : []),
        ] : shownUpcoming.map(renderEvent)),
        ...(hiddenGoing > 0 ? [
          <Body key="section:upcoming:going" muted>{t(hiddenGoing === 1 ? "You're going to 1 more meeting below." : "You're going to {count} more meetings below.", { count: hiddenGoing })}</Body>,
        ] : []),
        ...(hiddenWaiting > 0 ? [
          <Body key="section:upcoming:waiting" muted>{t(hiddenWaiting === 1 ? '1 more meeting below needs your RSVP or check-in.' : '{count} more meetings below need your RSVP or check-in.', { count: hiddenWaiting })}</Body>,
        ] : []),
        ...(hiddenUpcoming.length > 0 ? [
          <Button key="section:upcoming:more" label={t('Show more upcoming meetings')} variant="secondary" onPress={() => showMoreEvents('upcoming', nextUpcomingLimit(upcomingEvents, eventLimits.upcoming, pinnedUpcoming))} />,
        ] : []),
        ...group('section:ended', 'recentlyEnded', listCopy.recentlyEnded, recentlyEnded, t('Show more recently ended meetings')),
        ...group('section:cancelled', 'cancelledUpcoming', listCopy.cancelledUpcoming, split.cancelledUpcoming, t('Show more cancelled meetings')),
        ...group('section:past', 'past', listCopy.past, split.past, t('Show earlier meetings')),
      ];
      return staffDesk ? <PairedCards pairOnly={Card}>{rows}</PairedCards> : rows;
    })()}
    {/* #14589: the camera Scan for one code, and the full-screen check-in
        station; both only for an event this person can check people in to. */}
    {scanSheetEvent && checkinSurfaceAllowed(scanSheetEvent) ? <CheckinScanSheet
      eventTitle={scanSheetEvent.title}
      animated={surfacePressed.current}
      onCode={(token) => { setScanSheetEventID(null); void scanCheckIn(scanSheetEvent, token); }}
      onClose={() => setScanSheetEventID(null)} /> : null}
    {stationEvent && stewardCanScan(stationEvent) ? <CheckinStation
      eventTitle={stationEvent.title}
      animated={surfacePressed.current}
      closed={stationClosed}
      language={language}
      scan={(token) => scanMobileEventCheckin(writer, stationEvent.id, token)}
      onLeave={() => setStationEventID(null)} /> : null}
  </Screen>;
}

// Module-level so useLoader's effect sees one stable loader (an inline arrow
// would reload on every render). Rule labels follow the device language.
function loadDeviceContributions() {
  return loadMobileContributions(Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith('es'));
}
const POINTS_COLUMN_GAP = 3;
const POINTS_LABEL_GAP = 4;

// #12813: twelve months of points as columns in the first
// series colour, on a labelled scale; a screen reader hears each month and its
// points in one line. Drawn with views, as the screen's other parts are.
// Ledger 1478: the spoken line names the month and year, says "1 point" for a
// one, and it and the axis write numbers the locale's way; a month that nets
// negative is read as it is but draws no bar.

function formatDay(value: string) { const date = new Date(value); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(); }

function LiveRewardsScreen() {
  const { catalogLabel } = useNativeUi();
  const [data, error, retry] = useLoader(loadDeviceContributions);
  return <Screen><Heading>{catalogLabel('Contributions')}</Heading><Body muted>{CONTRIBUTIONS_COPY.eyebrow}</Body>
    {error ? <LoadError message="Contributions could not be refreshed." onRetry={retry} /> : data === null ? <Loading title="Loading contributions" /> : (
      <ContributionsSections
        currentRung={data.currentRung}
        totalVerified={data.totalVerified}
        recentVerified={data.recentVerified}
        rules={data.rules}
        acknowledgements={data.events.map((event) => ({ id: event.id, recognitionKind: event.recognitionKind, sourceLabel: event.sourceLabel, dateLabel: formatDay(event.occurredAt) }))}
      />
    )}</Screen>;
}

/**
 * The Contributions body shared by the preview desk and a live session,
 * matching the web's RewardsView: the recognition boundary, the participation
 * path, the eligible kinds, recent acknowledgements and what is never
 * recognized. There is no balance, rank, claim or spending history to show.
 */
export function ContributionsSections({ currentRung, totalVerified, recentVerified, rules, acknowledgements }: {
  currentRung: RecognitionRung;
  totalVerified: number;
  recentVerified: number;
  rules: readonly RecognitionRule[];
  acknowledgements: readonly { id: string; recognitionKind: string; sourceLabel: string; dateLabel: string }[];
}) {
  const theme = useTheme();
  return <>
    <Card>
      <Heading level={2}>{CONTRIBUTIONS_COPY.boundaryTitle}</Heading>
      <Body muted>{CONTRIBUTIONS_COPY.boundarySub}</Body>
      <Body>{CONTRIBUTIONS_COPY.noEffect}</Body>
    </Card>
    <Card>
      <MetaRow label={CONTRIBUTIONS_COPY.currentPath.toLocaleUpperCase()} status={`${totalVerified} ${CONTRIBUTIONS_COPY.verified}`} />
      {RECOGNITION_RUNGS.map((rung) => (
        <View key={rung.key} accessible accessibilityLabel={rung.key === currentRung ? `${rung.label}, ${CONTRIBUTIONS_COPY.currentPath}` : rung.label} style={styles.meta}>
          <Text style={[styles.eyebrow, { color: rung.key === currentRung ? theme.primary : theme.mutedForeground }]}>{rung.label}</Text>
          {rung.key === currentRung ? <Text style={[styles.eyebrow, { color: theme.primary }]}>{CONTRIBUTIONS_COPY.currentPath}</Text> : null}
        </View>
      ))}
    </Card>
    <Heading level={2}>{CONTRIBUTIONS_COPY.catalogTitle}</Heading>
    <Body muted>{CONTRIBUTIONS_COPY.catalogSub}</Body>
    {rules.length === 0 ? <Card><Body muted>{CONTRIBUTIONS_COPY.emptyRules}</Body></Card> : rules.map((rule) => (
      <Card key={rule.recognitionKind}><MetaRow label={rule.label} status={CONTRIBUTIONS_COPY.verified} /><Body muted>{rule.description}</Body></Card>
    ))}
    <Heading level={2}>{CONTRIBUTIONS_COPY.recentTitle} · {recentVerified}</Heading>
    <Body muted>{CONTRIBUTIONS_COPY.recentSub}</Body>
    {acknowledgements.length === 0 ? <Card><Body muted>{CONTRIBUTIONS_COPY.emptyAcknowledgements}</Body></Card> : acknowledgements.map((item) => (
      <Card key={item.id}><MetaRow label={item.dateLabel} status={CONTRIBUTIONS_COPY.verified} /><Heading level={3}>{rules.find((rule) => rule.recognitionKind === item.recognitionKind)?.label ?? item.recognitionKind.replaceAll('_', ' ')}</Heading>{item.sourceLabel ? <Body muted>{item.sourceLabel}</Body> : null}</Card>
    ))}
    <Card>
      <Heading level={3}>{CONTRIBUTIONS_COPY.notRecognizedTitle}</Heading>
      <Body muted>{CONTRIBUTIONS_COPY.notRecognizedSub}</Body>
      <Body>{CONTRIBUTIONS_COPY.notRecognizedList}</Body>
    </Card>
  </>;
}

function LiveWorkloadScreen() {
  const { catalogLabel, language, locale, t } = useNativeUi();
  const chapterTerm = useMemberChapterLabel(language === 'en');
  const chapterText = (text: string) => nativeChapterText(text, chapterTerm, language);
  const [data, error, retry] = useLoader(loadMobileWorkloadHistory);
  const months = useMemo(() => monthBuckets(data?.logs ?? [], (item) => item.loggedOn, (item) => item.pending + item.todos, locale), [data, locale]);
  // #12829: the daily list runs by the day logged, newest first (the read orders by entry time).
  const dailyLogs = useMemo(() => [...(data?.logs ?? [])].sort((a, b) => compareCodeUnits(b.loggedOn, a.loggedOn)), [data]);
  const latest = dailyLogs[0];
  // #12813: the page opens on the latest log and
  // the history; the entry form opens from "Log this week" (open by itself when
  // a draft is kept). Month totals and daily logs are rows with a line between
  // them, one list each (standards 2.12).
  return <Screen><Heading>{catalogLabel('Workplace log')}</Heading><Body muted>{chapterText(t('Log your workload and look back over your history.'))}</Body>
    {error ? <LoadError message={{ text: t('Workload history could not be refreshed.'), retryLabel: t('Try again') }} onRetry={retry} />
      : data === null ? <StateMessage loading title={t('Loading workload history')} body={t('Getting your latest history.')} />
        : latest ? <Card hero>
          <Body muted>{t('Last logged {date}', { date: deviceCalendarDay(latest.loggedOn, locale) ?? t('Date unavailable') })}</Body>
          <Heading level={2}>{t(latest.priority === 1 ? '{priority} priority item · {pending} pending · {todos} to do' : '{priority} priority items · {pending} pending · {todos} to do', { priority: latest.priority, pending: latest.pending, todos: latest.todos })}</Heading>
        </Card> : null}
    <NativeUnitWorkloadEntry folded onSaved={retry} />
    {data === null || error ? null : <>
        {/* The History heading shows whenever the read has loaded, an empty
            history included: the function sweep reads it as the loaded mark. */}
        <Heading level={2}>{t('History')}</Heading>
        {data.logs.length
          ? <MetaRow label={deviceDayRange(data.logs.map((item) => item.loggedOn), locale)} status={workloadLogCount(data.logs.length, t)} preserveStatusCase />
          : <Body muted>{t('Nothing logged yet.')}</Body>}
        {/* #12829 (ios-steward-469, ios-coordinator-359, ios-vp-356, ios-advisor-287): the month totals and the daily logs are two lists, each under its own heading. */}
        {months.length ? <><Heading level={3}>{t('Monthly totals')}</Heading>
          <Group>{months.map((month, index) => <GroupRow key={month.key} highlight={false} last={index === months.length - 1}>
            <MetaRow label={month.key === 'unknown' ? t('Unknown date') : month.label} status={workloadLogCount(month.count, t)} preserveStatusCase />
            <Body>{t('{count} pending items and to-dos', { count: month.total })}</Body>
            {/* #13597: the month's bar of its total, kept on the month's row. */}
            <MonthShare total={month.total} peak={monthPeak(months)} />
          </GroupRow>)}</Group></> : null}
        {data.logs.length ? <><Heading level={3}>{t('Daily logs, newest first')}</Heading>
          <Group>{dailyLogs.map((log, index) => <GroupRow key={log.id} highlight={false} last={index === dailyLogs.length - 1}>
            <MetaRow label={deviceCalendarDay(log.loggedOn, locale) ?? t('Date unavailable')} status={t('Priority items: {count}', { count: log.priority })} />
            {log.unitName ? <Body muted>{log.unitName}</Body> : null}
            <Body>{t('{pending} pending · {todos} to do · {referrals} referrals · {requests} assistance requests', {
              pending: log.pending, todos: log.todos, referrals: log.referrals, requests: log.assistanceRequests,
            })}</Body>
            {log.note ? <Body muted>{log.note}</Body> : null}
          </GroupRow>)}</Group></> : null}
        <QuarterlySurveyGate>
          {data.stats.locked === true ? <Button label={chapterText(t('Refresh campaign comparison'))} variant="secondary" onPress={retry} /> : <Card>
            <Body muted>{chapterText(workloadPeriodNote(data.stats, language) ?? (data.stats.enoughData
              ? t('{band} campaign submitters · {period}', { band: String(data.stats.submittersBand), period: String(data.stats.period) })
              : t('Campaign comparison hidden · minimum {count} submitters', { count: String(data.stats.minSubmitters ?? 25) })))}</Body>
          </Card>}
        </QuarterlySurveyGate>
      </>}
  </Screen>;
}

function LiveRightsScreen(props: { sourceID?: string; rightsLabel?: string }) {
  const { rightsLabel } = props;
  const fromFilingNotice = props.sourceID === PAY_PROOF_NOTICE_SOURCE;
  const sourceID = fromFilingNotice ? undefined : props.sourceID;
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer);
  const { t, language, locale, catalogLabel, regionalFormats } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  // Until the current organization reports its country, do not flash the
  // bundled US scripts or open an old lesson link or bookmark.
  const bundledRightsAvailable = regionalFormats?.country === 'US';
  const theme = useTheme();
  const [data, setData] = useBusinessDraftState<LivedInRights | null>(null);
  const [error, setError] = useBusinessState(false);
  const [busy, setBusy] = useBusinessState<string | null>(null);
  const [operate, rightsActionInProgress] = useBusinessOperation<typeof busy>(setBusy, null);
  const [sourceDismissed, setSourceDismissed] = useBusinessDraftState(false);
  const [rightsReload, setRightsReload] = useBusinessDraftState(0);
  const [guideQuery, setGuideQuery] = useBusinessDraftState('');
  // REQ-UNIONGROUND-QUOTES-MINI-LESSONS-20260928: the learning-content manager
  // is a level inside this screen, opened from the mini-lesson section.
  const [managingLearning, setManagingLearning] = useBusinessDraftState(false);
  // REQ-UG-CONTEXTUAL-PULSE-PRODUCT-TRIGGERS-20261001: rights reading is a
  // quick-check screen (live sessions only; this screen never runs in preview).
  const pulse = useNativeContextualPulse('rights.page', !managingLearning);
  // REQ-UG-RIGHTS-RESUME-READING-20261029: one saved place, opened
  // only by Continue reading. It never marks progress; a Compass source wins.
  const readingScope = useRightsReadingScope();
  const place = useRightsBookmark(readingScope);
  const [openedLessonID, setOpenedLessonID] = useBusinessDraftState<string | null>(null);
  const [scrollAnchor, setScrollAnchor] = useBusinessDraftState<string | null>(null);
  const [placeBusy, setPlaceBusy] = useBusinessDraftState(false);
  const [placeStatus, setPlaceStatus] = useBusinessDraftState<{ text: string; warning: boolean } | null>(null);
  const [failedAnchor, setFailedAnchor] = useBusinessDraftState<string | null>(null);
  const announcePlace = useAccessibilityAnnouncementQueue('rights-resume');
  // BUG-UNIONGROUND-PHONE-DEMO-WEINGARTEN-INHERITS-SHARED-REQUEST-20261125: the
  // shared demo persona's stored request belongs to every visitor, so a demo
  // visit practises the request in visit state and sends nothing, as Home's
  // read marks do (#9827). Outside the demo the real request is unchanged.
  const { sampleHat, sharedDemoVisit } = useApp();
  const practice = Boolean(sampleHat);
  const announcePractice = useAccessibilityAnnouncementQueue('rights-practice');
  const scrollRef = useRef<ScrollView | null>(null);
  const [readerTop, setReaderTop] = useState<number | null>(null);
  const scrollAnchorRef = useRef(scrollAnchor);
  scrollAnchorRef.current = scrollAnchor;
  useEffect(() => { let current = true; setData(null); setError(false); void loadMobileRightsHistory().then((value) => { if (current) setData(value); }).catch(() => { if (current) setError(true); }); return () => { current = false; }; }, [rightsReload, setData, setError]);
  async function toggleStep(lesson: LivedInRights['lessons'][number], index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= lesson.steps.length) return;
    const completedSteps = lesson.completedSteps.includes(index)
      ? lesson.completedSteps.filter((step) => step !== index)
      : [...lesson.completedSteps, index].sort((a, b) => a - b);
    if (practice) {
      // The same visit-only choice store as the demo RSVP: no progress write,
      // activity row or points, and no change to the shared demo persona.
      sharedDemoVisit?.choose(practiceCompleteKey(lesson.id), completedSteps.join(','));
      announcePractice(t(PRACTICE_KEPT));
      void haptics.success();
      return;
    }
    await operate(lesson.id, async () => {
    const scopeCurrent = requests.capture().isCurrent;
     setError(false);
    try {
      await saveMobileRightsProgress(writer, lesson.id, completedSteps);
      setData((current) => current ? { ...current, lessons: current.lessons.map((item) => item.id === lesson.id ? { ...item, completedSteps } : item) } : current);
      if (await writer.check() !== 'current' || !scopeCurrent()) return;
      const next = await loadMobileRightsHistory();
      if (await writer.check() !== 'current' || !scopeCurrent()) return;
      setData(next);
      void haptics.success();
    }
    catch { if (scopeCurrent()) setError(true); }

    });
  }
  // A demo press stops here: it never reaches request() and its write.
  function practiseRequest(lessonID: string) {
    sharedDemoVisit?.practise(practiceRequestKey(lessonID));
    announcePractice(t(PRACTICE_REQUEST_DONE));
    void haptics.success();
  }
  async function request(lessonID: string) {
    await operate(lessonID, async () => {
    const scopeCurrent = requests.capture().isCurrent;
     setError(false);
    try {
      const sent = await requestMobileSteward(writer, lessonID);
      const proof = await checkBusinessContinuation(writer, scopeCurrent);
      if (proof === 'changed' || !scopeCurrent()) return;
      setData((current) => current ? { ...current, lessons: current.lessons.map((item) => item.id === lessonID ? { ...item, requestStatus: 'requested', requestNotified: sent?.stewardsNotified ?? null } : item) } : current);
      if (proof !== 'current') return;
      const next = await loadMobileRightsHistory();
      if (await writer.check() !== 'current' || !scopeCurrent()) return;
      setData(next);
      void haptics.success();
    }
    catch { if (scopeCurrent()) setError(true); }

    });
  }
  function showPlaceStatus(text: string, warning: boolean) {
    setPlaceStatus({ text, warning });
    // A Notice announces itself; plain confirmations are announced here.
    if (!warning) announcePlace(text);
  }
  // Closing the sheet or reading a lesson ends the arrival in Where to file:
  // nothing after it opens the sheet again unasked. The topic stays for its
  // next opening.
  const [whereArrivalDone, setWhereArrivalDone] = useState(false);
  const openLesson = useCallback((lessonID: string | null, anchor: string | null = null) => {
    if (lessonID) setWhereArrivalDone(true);
    setOpenedLessonID(lessonID); setScrollAnchor(anchor); setPlaceStatus(null); setFailedAnchor(null);
  }, [setOpenedLessonID, setScrollAnchor, setPlaceStatus, setFailedAnchor]);
  function visibleLessons(rights: LivedInRights | null) {
    return bundledRightsAvailable ? (rights?.lessons ?? []).map((lesson) => rightsLessonEdition(lesson, language)) : [];
  }
  async function continueReading() {
    setPlaceBusy(true); setPlaceStatus(null);
    try {
      const outcome = await resumeRightsReading(rightsBookmarks, readingScope, async () => {
        const fresh = await loadMobileRightsHistory();
        setData(fresh);
        // Anchor and revision checks must use the language the reader saves.
        return visibleLessons(fresh);
      });
      if (outcome.kind === 'open') { openLesson(outcome.lessonID, outcome.anchor); showPlaceStatus(catalogLabel(outcome.message), outcome.changed); return; }
      place.refresh();
      if (outcome.kind === 'unavailable') showPlaceStatus(catalogLabel(outcome.message), true);
    } catch { showPlaceStatus(t('Rights could not be reloaded, so your saved place was kept. Try again.'), true); }
    finally { setPlaceBusy(false); }
  }
  async function savePlace(lesson: LivedInRights['lessons'][number], anchor: string) {
    setPlaceBusy(true); setPlaceStatus(null); setFailedAnchor(null); setScrollAnchor(null);
    try { await place.save(rightsBookmarkFor(lesson, anchor)); announcePlace(t('Place saved. Continue reading from the rights list.')); if (await writer.isCurrent()) void haptics.success(); }
    catch { setFailedAnchor(anchor); if (await writer.isCurrent()) void haptics.warning(); }
    finally { setPlaceBusy(false); }
  }
  async function clearPlace() {
    setPlaceBusy(true); setPlaceStatus(null);
    try { await place.clear(); showPlaceStatus(t('Saved place cleared.'), false); }
    catch { showPlaceStatus(t('Your saved place could not be cleared on this device. Try again.'), true); }
    finally { setPlaceBusy(false); }
  }
  // #11607: each lesson in the language on screen, re-read on every render so
  // a language switch re-localizes without reloading the lessons.
  const lessons = urgentRightsLessonsFirst(visibleLessons(data)).map((lesson) => {
    const visitSteps = practice ? sharedDemoVisit?.choices[practiceCompleteKey(lesson.id)]?.split(',') : undefined;
    // Count and save only steps the reader can actually tick, once per index.
    const completedSteps = lesson.steps.flatMap((_, index) => (
      (visitSteps ? visitSteps.includes(String(index)) : lesson.completedSteps.includes(index)) ? [index] : []
    ));
    return { ...lesson, completedSteps };
  });
  const whereToFileEnabled = whereToFileShown(useMemberOrganizationSwitchRead('features.rights.where_to_file', false), regionalFormats);
  const whereFromSource = Boolean(sourceID && !sourceDismissed && (sourceID === 'where-to-file' || sourceID.startsWith('where-to-file:')));
  const whereSourceCategoryRaw = whereFromSource && sourceID?.includes(':') ? sourceID.split(':')[1] : null;
  const whereSourceCategory: WhereToFileCategory | null = whereSourceCategoryRaw && (WHERE_TO_FILE_CATEGORIES as readonly string[]).includes(whereSourceCategoryRaw)
    ? (whereSourceCategoryRaw as WhereToFileCategory)
    : null;
  const [whereOpenRequest, setWhereOpenRequest] = useState<{ sequence: number; category: WhereToFileCategory | null } | null>(null);
  function openWhereToFile(category: WhereToFileCategory | null) {
    // A second request for the same topic must reopen the dismissed sheet.
    setWhereArrivalDone(false);
    setWhereOpenRequest((previous) => ({ sequence: (previous?.sequence ?? 0) + 1, category }));
  }
  const sourceLesson = !sourceDismissed && sourceID && !whereFromSource
    ? lessons.find((lesson) => compassSourceMatchesReaderRecord(sourceID, 'rights', lesson.id)) ?? null
    : null;
  const selectedArticle = !sourceDismissed && sourceID && !whereFromSource && data
    ? data.articles.find((article) => compassSourceMatchesReaderRecord(sourceID, 'kb', article.slug)) ?? null
    : null;
  const missingSource = Boolean(sourceID && !sourceDismissed && !whereFromSource && data && !sourceLesson && !selectedArticle);
  const readerLessonID = rightsReaderLesson({ sourceLessonID: sourceLesson?.id ?? null, openedLessonID: sourceID && !sourceDismissed && !whereFromSource ? null : openedLessonID });
  const readerLesson = lessons.find((lesson) => lesson.id === readerLessonID) ?? null;
  // On a wide iPhone the lessons stay
  // beside the open lesson, so a reader changes topic without going back.
  // A lesson opened from Compass keeps its own Back to Compass instead.
  const lessonsBeside = useSectionPair() !== null && lessons.length > 1 && readerLesson !== null && readerLesson !== sourceLesson;
  const isFocused = useIsFocused();
  const chapterTerm = useMemberChapterLabel(isFocused && language === 'en');
  const chapterText = (text: string) => nativeChapterText(text, chapterTerm, language);
  const navigation = useNavigation<{ setOptions: (options: { gestureEnabled: boolean }) => void }>();
  // A Compass source has its own route entry; its Back should pop to Compass.
  const readerOwnsBack = Boolean(isFocused && !managingLearning && readerLesson && readerLesson !== sourceLesson);
  const closeOpenedLesson = useCallback(() => { openLesson(null); return true; }, [openLesson]);
  useScreenBackInterceptor(readerOwnsBack ? closeOpenedLesson : null);
  useEffect(() => {
    if (!readerOwnsBack || Platform.OS !== 'ios') return undefined;
    navigation.setOptions({ gestureEnabled: false });
    return () => navigation.setOptions({ gestureEnabled: true });
  }, [navigation, readerOwnsBack]);
  // Index and reader share one scroll surface; a resume target scrolls itself.
  useEffect(() => { if (scrollAnchorRef.current === null) scrollRef.current?.scrollTo({ y: 0, animated: false }); }, [readerLessonID]);
  const placeNotice = placeStatus ? placeStatus.warning ? <Notice>{placeStatus.text}</Notice> : <Body muted>{placeStatus.text}</Body> : null;
  // #13794: where no steward could receive a request (none named, none who can
  // read this member, or the member is the only steward), the words to say
  // stand in the button's place, as on the website (standards 4.1, W1, W2).
  // An unknown roster keeps the button, as the website does.
  const stewardPresence = data?.stewardPresence ?? 'unknown';
  const noStewardLine = memberStewardRequestReachable(stewardPresence) ? null : chapterText(stewardPresence === 'paused'
    ? `${t("Your campaign's committee members can't see requests yet.")} ${t('A committee member sees requests only after setting up two-step sign-in, and only for the workers they cover. Read the script out loud and ask for a coworker to be present; the employer may say no. Reach an organizer or, if a union is already recognized, its representative. Your campaign Admin can help a committee member finish setting up.')}`
    : stewardPresence === 'noChapter'
      ? `${t('No committee member is named for you yet.')} ${t("Read the script out loud and ask for a coworker to be present; the employer may say no. Reach an organizer or, if a union is already recognized, its representative. Your organization's Admin can name a committee member.")}`
      : stewardPresence === 'onlySelf'
        ? `${t('No other committee member is named for your campaign to contact.')} ${t('Read the script out loud and ask for a coworker to be present; the employer may say no. Reach an organizer or, if a union is already recognized, its representative. Your campaign Admin can name another committee member.')}`
        : `${t('No committee member is named for your campaign yet.')} ${t('Read the script out loud and ask for a coworker to be present; the employer may say no. Reach an organizer or, if a union is already recognized, its representative. Your campaign Admin can name a committee member.')}`);

  if (managingLearning) {
    return <LearningContentManager onClose={() => setManagingLearning(false)} />;
  }
  if (readerLesson) {
    const disclaimer = t('This guide is not legal advice.');
    const fromSource = readerLesson === sourceLesson;
    const practised = practice && (sharedDemoVisit?.practised.includes(practiceRequestKey(readerLesson.id)) ?? false);
    const unreached = !practice && readerLesson.requestStatus === 'requested' && readerLesson.requestNotified === 0;
    const requestOpen = practice ? practised : stewardRequestOpen(readerLesson.requestStatus) && !unreached;
    const saved = place.bookmark ? resolveRightsResume(place.bookmark, [readerLesson]) : null;
    // Never a link from that guide to itself; absent where the guides do not hold it.
    const retaliationLesson = lessons.find((lesson) => lesson.id === QA_RETALIATION_GUIDE_ID && lesson !== readerLesson) ?? null;
    const savedAnchor = saved && saved.kind !== 'unavailable' ? saved.anchor : null;
    return <Screen scrollRef={scrollRef} onScrollProgress={pulse.onScrollProgress} wideLayout={lessonsBeside ? 'full' : 'readable'}>
      <SectionBeside testID="rights-lessons-beside" accessibilityLabel={t("All rights lessons")} selected={readerLesson.id}
        onTopChange={setReaderTop}
        options={lessonsBeside ? lessons.map((lesson) => ({ key: lesson.id, label: lesson.title })) : []}
        onSelect={(id) => { void haptics.select(); openLesson(id); }}>
      <Button testID="rights-lesson-back" label={fromSource ? t("All rights sources") : t("All rights lessons")} variant="secondary" onPress={() => { if (fromSource) setSourceDismissed(true); openLesson(null); }} />
      <ContextualPulseCard pulse={pulse} /><View testID="rights-lesson-reader"><Heading>{readerLesson.title}</Heading></View><Body muted>{readerLesson.description}</Body>
      {readerLesson.description.includes(disclaimer) ? null : <Body muted>{disclaimer}</Body>}
      {placeNotice}
      {error ? <Notice>{t('Rights history or the requested change could not be confirmed.')}</Notice> : null}
      {place.available ? null : <Body muted>{chapterText(t("Save my place works once a campaign is selected for this account."))}</Body>}
      {practice ? <Body muted fitWords>{t('Demo practice: step ticks and the committee request stay in this visit, and nothing is sent or saved.')}</Body> : null}
      <RightsReadingSections lesson={readerLesson} readerTop={readerTop} scrollRef={scrollRef} scrollAnchor={scrollAnchor} savedAnchor={savedAnchor} failedAnchor={failedAnchor} saving={placeBusy || !place.available} onSave={(anchor) => { void savePlace(readerLesson, anchor); }} progressBusy={busy !== null} onToggleStep={(index) => { void toggleStep(readerLesson, index); }} />
      <View style={styles.lessonActions}>
        {noStewardLine ? <Body fitWords>{noStewardLine}</Body> : null}
        {unreached && !noStewardLine ? <Body fitWords>{t('No committee member could be notified about your last request.')} {chapterText(t('A committee member sees requests only after setting up two-step sign-in, and only for the workers they cover. Read the script out loud and ask for a coworker to be present; the employer may say no. Reach an organizer or, if a union is already recognized, its representative. Your campaign Admin can help a committee member finish setting up.'))}</Body> : null}
        {/* #14158 (A5): before a member asks, who will see it and the guide's own words on retaliation. */}
        {!noStewardLine && !practice && !requestOpen ? <Body muted fitWords>{t('Only the committee members who cover you see this request.')}</Body> : null}
        {!noStewardLine && !practice && !requestOpen && retaliationLesson ? <Button label={t('Read what the rights guide says about retaliation')} variant="quiet" onPress={() => { if (fromSource) setSourceDismissed(true); openLesson(retaliationLesson.id); }} /> : null}
        {!noStewardLine || requestOpen ? <Button label={practice ? t(practised ? 'Practice request made' : 'Practice a committee member request') : requestOpen ? stewardRequestLabel(readerLesson.requestStatus, catalogLabel) : t('Request a committee member')} variant="secondary" disabled={busy !== null || requestOpen} disabledReason={!requestOpen ? t('Wait for the current action to finish.') : practice ? t('Practice request made') : t('You already have an open request.')} onPress={() => { if (practice) practiseRequest(readerLesson.id); else void request(readerLesson.id); }} /> : null}
        {whereToFileEnabled ? (
          <Button
            label={WHERE_TO_FILE_OPENERS.fromCard[language]}
            variant="secondary"
            onPress={() => {
              const cat = whereToFileCategoryForContext(readerLesson.id || readerLesson.label);
              openWhereToFile(cat);
              if (fromSource) setSourceDismissed(true);
              openLesson(null);
            }}
          />
        ) : null}
      </View>
      {practice && practised ? <Body muted fitWords>{t(PRACTICE_REQUEST_DONE)}</Body> : null}
      {practice && sharedDemoVisit?.choices[practiceCompleteKey(readerLesson.id)] !== undefined ? <Body muted>{t(PRACTICE_KEPT)}</Body> : null}
      </SectionBeside>
    </Screen>;
  }
  if (selectedArticle) {
    return <Screen onScrollProgress={pulse.onScrollProgress}><Button label={t("All rights sources")} variant="secondary" onPress={() => setSourceDismissed(true)} /><ContextualPulseCard pulse={pulse} /><Heading>{selectedArticle.title}</Heading><Body muted>{selectedArticle.ref}</Body><Card><ArticleBody body={selectedArticle.body} /><Body muted>{evidenceUpdatedMeta(selectedArticle.updatedAt, viewerZone, language)}</Body></Card></Screen>;
  }
  if (missingSource) {
    return <Screen><StateMessage title={t("That approved source is unavailable")} body={t("It is no longer available.")} /><Button label={t("All rights sources")} variant="secondary" onPress={() => setSourceDismissed(true)} /></Screen>;
  }

  return <Screen scrollRef={scrollRef} onScrollProgress={pulse.onScrollProgress}>
    {bundledRightsAvailable ? <NativeFeatureGuide feature="rights" blocksPractice={() => rightsActionInProgress.current} /> : null}<Heading>{rightsLabel ?? t("Organizing rights")}</Heading><AskCompassButton origin="rights" />
    {bundledRightsAvailable ? <Body muted>{chapterText(t("Learn your rights, practice what to say, and get help from a committee member."))}</Body> : null}{/* #14158 (A3, W19): the guide's "not legal advice" line, as on the website. */}<Body muted>{t('This guide is not legal advice.')}</Body><ContextualPulseCard pulse={pulse} />
    <Body muted>{chapterText(t('Campaign content is shown in its published language. Spanish learning guides are available below.'))}</Body>
    <LearningLibrarySection onManage={() => setManagingLearning(true)} />
    {!bundledRightsAvailable ? <Card><Body>{t("No local rights lessons are available for your organization yet.")}</Body><Body>{t("Ask the committee which rules apply to your workplace.")}</Body></Card> : null}
    {error ? <Card><Body style={{ color: theme.destructive }}>{t("Rights history or the requested change could not be confirmed.")}</Body><Button label={t("Try again")} onPress={() => setRightsReload((value) => value + 1)} /></Card> : null}
    {bundledRightsAvailable ? placeNotice : null}
    {bundledRightsAvailable && place.readFailed ? <Notice>{t("Your saved place could not be read on this device.")}</Notice> : null}
    {bundledRightsAvailable && place.bookmark ? <ContinueReadingCard title={lessons.find((lesson) => lesson.id === place.bookmark?.lessonID)?.title ?? null} busy={placeBusy} onContinue={() => { void continueReading(); }} onClear={() => { void clearPlace(); }} /> : null}
    {data === null ? <Loading title={t("Loading rights")} /> : <>
      {bundledRightsAvailable ? <SearchField value={guideQuery} onChangeText={setGuideQuery}
        placeholder={language === 'es' ? 'Buscar guías' : 'Search guides'} accessibilityLabel={language === 'es' ? 'Buscar guías' : 'Search guides'} /> : null}
      {bundledRightsAvailable && !lessons.some((lesson) => rightsLessonMatches(lesson, guideQuery)) ? <Body>{language === 'es' ? 'No hay guías que coincidan.' : 'No guides match.'}</Body> : null}
      <WorkRowList testID="rights-lesson-list">
        {lessons.filter((lesson) => rightsLessonMatches(lesson, guideQuery)).map((lesson, index) => {
          const urgent = isUrgentRightsLesson(lesson);
          const progress = rightsLessonProgress(lesson.completedSteps.length, lesson.steps.length);
          const status = lesson.completedSteps.length === 0 ? t('Not started')
            : lesson.steps.length > 0 && lesson.completedSteps.length === lesson.steps.length ? t('Done')
              : t(progress.key, { done: lesson.completedSteps.length, total: lesson.steps.length });
          const category = urgent ? t('{label} · URGENT', { label: rightsCategoryLabel(lesson.label, language).toLocaleUpperCase() })
            : rightsCategoryLabel(lesson.label, language).toLocaleUpperCase();
          return <Pressable key={lesson.id} testID={`rights-lesson-open-${lesson.id}`} accessibilityRole="button"
            accessibilityLabel={`${t('Read lesson')}: ${lesson.title}. ${category}. ${status}`}
            onPress={() => openLesson(lesson.id)}
            style={({ pressed }) => [workRowStyles.row, workRowEdge(index === 0, theme.border), pressed ? { backgroundColor: theme.muted } : null]}>
            <WorkRowKindMark mark={language === 'es' ? 'D' : 'R'} />
            <View style={workRowStyles.rowBody}>
              <WorkRowContent title={lesson.title} meta={`${category} · ${status}`} titleLines={undefined}
                end={urgent ? <StatusPill label={t('Urgent')} tone="due" /> : <Text style={{ color: theme.mutedForeground }}>›</Text>} />
            </View>
          </Pressable>;
        })}
      </WorkRowList>
      <Heading level={2}>{t("Verified articles")}</Heading>{data.articles.map((article) => <Card key={article.id}><MetaRow label={article.ref} status={chapterDate(article.updatedAt, viewerZone, locale, t, regionalFormats)} preserveStatusCase /><Heading level={3}>{article.title}</Heading><ArticleBody body={article.body} /></Card>)}
    </>}
    <PayAndProofLogSection fromFilingNotice={fromFilingNotice && !sourceDismissed}
      onDismissFilingNotice={() => setSourceDismissed(true)} onOpenWhereToFile={whereToFileEnabled ? openWhereToFile : undefined} />
    {bundledRightsAvailable ? <PayPracticeRights noSteward={Boolean(noStewardLine)} /> : null}
    <RightsReferenceLibrary
      key={`${whereOpenRequest?.sequence ?? 0}:${whereFromSource}`}
      initialWhereToFile={(Boolean(whereOpenRequest) || whereFromSource) && !whereArrivalDone}
      initialCategory={whereOpenRequest ? whereOpenRequest.category : whereSourceCategory}
      onWhereToFileClose={() => setWhereArrivalDone(true)}
    />
  </Screen>;
}

const CHAPTER_DOCUMENT_LABELS = new Map([
  ['contract', { en: 'Contract', es: 'Contrato' }],
  ['policy', { en: 'Policy', es: 'Política' }],
  ['minutes', { en: 'Meeting minutes', es: 'Acta de reunión' }],
  ['training', { en: 'Training', es: 'Capacitación' }],
  ['template', { en: 'Template', es: 'Plantilla' }],
]);

const CHAPTER_RECORD_LABELS = new Map([
  ['minutes', { en: 'Meeting minutes', es: 'Acta de reunión' }],
  ['decision', { en: 'Decision', es: 'Decisión' }],
  ['milestone', { en: 'Milestone', es: 'Hito' }],
  ['management_contact', { en: 'Management contact', es: 'Contacto con la gerencia' }],
  ['member_contact', { en: 'Worker contact', es: 'Contacto con un trabajador' }],
]);

function LiveChapterScreen({ sourceID, chapterLabel }: { sourceID?: string; chapterLabel?: string }) {
  const { catalogLabel, language, locale, regionalFormats, t } = useNativeUi();
  const chapterText = (text: string) => nativeChapterText(text, chapterLabel, language);
  const documentKind = (kind: string) => CHAPTER_DOCUMENT_LABELS.get(kind)?.[language]
    ?? (language === 'es' ? 'Documento de la campaña' : 'Campaign document');
  const recordKind = (kind: string) => CHAPTER_RECORD_LABELS.get(kind)?.[language]
    ?? (language === 'es' ? 'Registro de la campaña' : 'Campaign record');
  const documentVersion = (version: number) => `${language === 'es' ? 'Versión' : 'Version'} ${version}`;
  const theme = useTheme();
  const { dashboard, captureAuthenticatedSessionGuard, sampleHat, sharedDemoVisit } = useApp();
  // Ledger 1322: the record list is the selected chapter's own (member_profiles.chapter_id).
  const selectedChapterID = dashboard?.member.chapterID ?? null;
  const writer = useBusinessWriter();
  const [data, setData] = useBusinessDraftState<LivedInChapter | null>(null);
  // A demo visit marks a briefing read in visit state under the key Home's
  // read marks use (#9827), so Home and My chapter agree, and sends nothing.
  const practice = Boolean(sampleHat);
  const announcePractice = useAccessibilityAnnouncementQueue('chapter-practice');
  const readInVisit = (broadcastID: string) => practice && (sharedDemoVisit?.dismissed.includes(`b:${broadcastID}`) ?? false);
  function practiseRead(broadcastID: string) {
    sharedDemoVisit?.dismiss(`b:${broadcastID}`);
    announcePractice(t(PRACTICE_KEPT));
    void haptics.success();
  }
  const [error, setError] = useBusinessDraftState(false);
  const [busy, setBusy] = useBusinessState<string | null>(null);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, null);
  const [sourceDismissed, setSourceDismissed] = useState(false);
  const [sourceDocument, setSourceDocument] = useState<LivedInChapterDocument | null>(null);
  const [sourceDocumentError, setSourceDocumentError] = useState(false);
  const [chapterReload, setChapterReload] = useState(0);
  const { viewerZone } = useSessionViewerTimeZone(chapterReload);
  const briefingTime = (value: string): string => formatZoneInstant(parseDatabaseTimestamp(value), language, viewerZone, regionalFormats) ?? t('Time unavailable');
  // A document opened from the list (not a linked source); its reader returns
  // to the same list (BUG-UG-NATIVE-CHAPTER-DOCUMENTS-HAVE-NO-OPEN-ACTION-20261111).
  const [openedDocumentID, setOpenedDocumentID] = useState<string | null>(null);
  const [documentReload, setDocumentReload] = useState(0);
  const [chapterLimits, setChapterLimits] = useBusinessDraftState<Record<ChapterListSection, number>>(INITIAL_CHAPTER_LIST_LIMITS, selectedChapterID ?? null);
  // #14696: one read for the guides on the briefings shown; a failed read is
  // said once above the briefings, and each briefing stays readable.
  const shownBriefingIDs = data ? data.broadcasts.slice(0, chapterLimits.broadcasts).map((broadcast) => broadcast.id) : [];
  const briefingGuides = useNoticeDecisionGuides(shownBriefingIDs);
  const showMoreChapter = (section: ChapterListSection) => {
    setChapterLimits((current) => ({ ...current, [section]: current[section] + LIVED_IN_LIST_PAGE_SIZE }));
  };
  useEffect(() => { let current = true; setData(null); setError(false); void loadMobileChapterHistory(selectedChapterID).then((value) => { if (current) setData(value); }).catch(() => { if (current) setError(true); }); return () => { current = false; }; }, [chapterReload, selectedChapterID, setData, setError]);
  async function markRead(broadcastID: string) {
    await operate(broadcastID, async () => {
    const scopeCurrent = captureAuthenticatedSessionGuard();
     setError(false);
    try {
      await markMobileBroadcastRead(writer, broadcastID);
      if (!scopeCurrent()) return;
      setData((current) => current ? { ...current, broadcasts: current.broadcasts.map((item) => item.id === broadcastID ? { ...item, readAt: new Date().toISOString() } : item) } : current);
      if (!(await writer.isCurrent()) || !scopeCurrent()) return;
      const next = await loadMobileChapterHistory(selectedChapterID);
      if (!(await writer.isCurrent()) || !scopeCurrent()) return;
      setData(next);
      void haptics.success();
    }
    catch { setError(true); }

    });
  }
  const linkedDocument = !sourceDismissed && sourceID && data
    ? data.documents.find((document) => compassSourceMatchesReaderRecord(sourceID, 'doc', document.id)) ?? null
    : null;
  const openedDocument = openedDocumentID && data ? data.documents.find((document) => document.id === openedDocumentID) ?? null : null;
  const selectedDocument = linkedDocument ?? openedDocument;
  const documentScroll = useRef<ScrollView | null>(null);
  const documentsBeside = useSectionPair() !== null && !linkedDocument && (data?.documents.length ?? 0) > 1;
  useEffect(() => {
    let current = true;
    setSourceDocument(null);
    setSourceDocumentError(false);
    if (selectedDocument) {
      void loadMobileChapterDocument(selectedDocument.id)
        .then((document) => { if (current) setSourceDocument(document); })
        .catch(() => { if (current) setSourceDocumentError(true); });
    }
    return () => { current = false; };
  }, [selectedDocument?.id, documentReload]);
  const missingSource = Boolean(sourceID && !sourceDismissed && data && !linkedDocument);
  // While a document opened from the list is showing, header Back and the
  // Android back button close it and return to the list instead of leaving
  // My chapter. Focus-gated: the interceptor slot is global (FeatureScreen).
  const isFocused = useIsFocused();
  const readerOwnsBack = openedDocumentID !== null && !linkedDocument;
  const closeOpenedDocument = useMemo(() => () => { setOpenedDocumentID(null); return true; }, []);
  useScreenBackInterceptor(isFocused && readerOwnsBack ? closeOpenedDocument : null);
  // The interceptor does not see iOS's left-edge swipe, a gesture on the stack
  // that would pop My chapter past the reader (RightsFeature, FeatureScreen).
  // It stands down only while a list-opened document is showing; the list and
  // a linked source keep the ordinary swipe off the feature.
  const navigation = useNavigation<{ setOptions: (options: { gestureEnabled: boolean }) => void }>();
  useEffect(() => {
    if (!readerOwnsBack) return undefined;
    navigation.setOptions({ gestureEnabled: false });
    return () => navigation.setOptions({ gestureEnabled: true });
  }, [navigation, readerOwnsBack]);
  const backToList = linkedDocument
    ? <Button label={chapterText(t('All campaign sources'))} variant="secondary" onPress={() => setSourceDismissed(true)} />
    : <Button label={chapterText(t('All campaign documents'))} variant="secondary" onPress={() => setOpenedDocumentID(null)} />;
  if (selectedDocument) {
    return <Screen scrollRef={documentScroll} wideLayout={documentsBeside ? 'full' : 'readable'}>
      {backToList}
      <SectionBeside testID="chapter-documents" accessibilityLabel={chapterText(t('All campaign documents'))}
        options={documentsBeside && data ? data.documents.slice(0, chapterLimits.documents).map(doc => ({ key: doc.id, label: doc.title })) : []}
        selected={selectedDocument.id} onSelect={(id) => {
          setSourceDocument(null);
          setSourceDocumentError(false);
          setOpenedDocumentID(id);
          documentScroll.current?.scrollTo({ y: 0, animated: false });
        }}>
        <Heading>{selectedDocument.title}</Heading><Body muted>{documentKind(selectedDocument.kind)} · {documentVersion(selectedDocument.version)}</Body>{selectedDocument.summary ? <Body muted>{selectedDocument.summary}</Body> : null}{sourceDocumentError ? <><StateMessage title={t('That approved source is unavailable')} body={t('It didn’t load. Try again.')} /><Button label={t('Try again')} onPress={() => setDocumentReload((value) => value + 1)} /></> : sourceDocument?.id !== selectedDocument.id ? <Loading title={t('Loading approved source')} /> : <Card><Body>{sourceDocument.body}</Body><Body muted>{evidenceUpdatedMeta(sourceDocument.updatedAt, viewerZone, language)}</Body></Card>}
      </SectionBeside>
    </Screen>;
  }
  if (openedDocumentID && data && !openedDocument) {
    return <Screen><StateMessage title={t('That document is no longer available')} body={t('It was removed or you can no longer read it.')} />{backToList}</Screen>;
  }
  if (missingSource) {
    return <Screen><StateMessage title={t('That approved source is unavailable')} body={t('It is no longer available.')} /><Button label={chapterText(t('All campaign sources'))} variant="secondary" onPress={() => setSourceDismissed(true)} /></Screen>;
  }
  return <Screen><Heading>{chapterText(catalogLabel('My campaign'))}</Heading><Body muted>{chapterText(t('Read your campaign’s documents and worker briefings.'))}</Body>
    <NativeUnitSettingsEditor />
    <ChapterCaseRowTopicCard chapterID={dashboard?.member.chapterID} />
    <ChapterBudgets />
    {error ? <Card><Body style={{ color: theme.destructive }}>{chapterText(t('Campaign history or the read receipt could not be confirmed.'))}</Body><Button label={t('Try again')} onPress={() => setChapterReload((value) => value + 1)} /></Card> : null}
    {/* #12797 (android-member-142, ios-steward-027, ios-steward-329, android-steward-314): skeleton cards and the page's own words, not a bare headline over the generic history line. */}
    {data === null ? error ? null : <StateMessage loading title={chapterText(t('Loading campaign history'))} body={chapterText(t('Getting the campaign’s documents, records and briefings.'))} /> : <>
      <Heading level={2}>{t('Documents · {count}', { count: data.documents.length })}</Heading>
      <PairedCards>
        {data.documents.slice(0, chapterLimits.documents).map((document) => <Card key={document.id}>
          <MetaRow label={documentKind(document.kind)} status={documentVersion(document.version)} preserveStatusCase />
          <Heading level={3}>{document.title}</Heading><Body>{document.summary}</Body>
          <Body muted>{evidenceUpdatedMeta(document.updatedAt, viewerZone, language)}</Body>
          <Button label={t('Read')} accessibilityLabel={t('Read {title}', { title: document.title })} variant="secondary" onPress={() => setOpenedDocumentID(document.id)} />
        </Card>)}
      </PairedCards>
      {data.documents.length > chapterLimits.documents ? <Button label={t('Show more documents')} variant="secondary" onPress={() => showMoreChapter('documents')} /> : null}
      <Heading level={2}>{t('Records · {count}', { count: data.records.length })}</Heading>
      {data.records.map((item) => <Card key={item.id}>
        {/* Record 12808 (ios-member-300, ios-advisor-307): the record's date sat in the
            pill where documents show their version; a date is not a status, so it is
            the grey meta line under the title, as "Updated …" is on documents. */}
        <Text style={[styles.eyebrow, { color: theme.primary }]}>{recordKind(item.kind)}</Text>
        {/* #12813 (ios-member-133, android-member-143, ios-steward-205, ios-admin-036, ios-advisor-063): a record's full minutes fold behind one tap instead of printing two screens per card. */}
        <Heading level={3}>{item.title}</Heading><Body muted>{chapterDate(item.occurredAt, viewerZone, locale, t, regionalFormats)}</Body><FoldedText text={item.body} moreLabel={t('Read the whole record')} lessLabel={t('Show less of the record')} />
      </Card>).slice(0, chapterLimits.records)}
      {data.records.length > chapterLimits.records ? <Button label={t('Show earlier records')} variant="secondary" onPress={() => showMoreChapter('records')} /> : null}
      <Heading level={2}>{t('Briefings · {count}', { count: data.broadcasts.length })}</Heading>{briefingGuides.status === 'failed' ? <DecisionGuideSlot read={{ status: 'failed', retry: briefingGuides.retry }} /> : null}{practice && data.broadcasts.length ? <Body muted fitWords>{t('Demo practice: marking a briefing read stays in this visit, and nothing is saved.')}</Body> : null}{data.broadcasts.slice(0, chapterLimits.broadcasts).map((broadcast) => { const visitRead = readInVisit(broadcast.id); const read = Boolean(broadcast.readAt) || visitRead; return <Card key={broadcast.id}><MetaRow label={noticeSenderLabel(broadcast.sender, t)} status={read ? (language === 'es' ? t('Marked as read') : 'Read') : t('Unread')} /><Heading level={3}>{broadcast.title}</Heading><Body>{broadcast.body}</Body><Body muted>{briefingTime(broadcast.publishedAt)}</Body>{briefingGuides.status === 'ready' ? <DecisionGuideSlot read={noticeGuideRead(briefingGuides, broadcast.id)} /> : null}{!read ? <Button label={t(busy === broadcast.id ? 'Marking read…' : 'Mark read')} disabled={busy !== null} disabledReason={t('Wait for the current action to finish.')} busy={busy === broadcast.id} variant="secondary" onPress={() => { if (practice) practiseRead(broadcast.id); else void markRead(broadcast.id); }} /> : null}{visitRead ? <Body muted>{t(PRACTICE_KEPT)}</Body> : null}</Card>; })}
      {data.broadcasts.length > chapterLimits.broadcasts ? <Button label={t('Show earlier briefings')} variant="secondary" onPress={() => showMoreChapter('broadcasts')} /> : null}
    </>}
  </Screen>;
}

// Record 12818 (android-admin-300, android-vp-244, ios-admin-293): each report
// card part was a bare "Label: 100" line. It is now the label and score on one
// line over a 0-100 track in the chart's first series colour; a part with no
// score keeps an empty track and a dash.
function ReportScoreRow({ label, score }: { label: string; score: number | null }) {
  const theme = useTheme();
  const shown = score === null ? null : Math.max(0, Math.min(100, score));
  return <View style={styles.reportScore} accessible accessibilityLabel={`${label}: ${score ?? '—'}`}>
    <View style={styles.meta}><Body style={styles.reportScoreLabel}>{label}</Body><Body style={styles.reportScoreValue}>{score ?? '—'}</Body></View>
    <View style={[styles.reportTrack, { backgroundColor: theme.muted }]}>{shown === null ? null : <View style={[styles.reportFill, { width: `${shown}%`, backgroundColor: pulsePalette(theme).series[0] }]} />}</View>
  </View>;
}

// Record #13856, lines 1, 3 and 4: one of the website's figure cards, drawn
// with the phone's card parts (the status pill carries the period).
function ReportFigure({ card, locale }: { card: ReportFigureCard; locale: string }) {
  return <Card>
    <MetaRow label={card.title.toLocaleUpperCase(locale)} status={card.tag} preserveStatusCase />
    <Heading level={3}>{card.big}</Heading>
    {card.delta ? <Body>{card.delta}</Body> : null}
    {card.sub ? <Body muted>{card.sub}</Body> : null}
    {card.rows?.map((row, index) => <ReportBarRow key={index} row={row} />)}
    {card.spark ? <ReportSpark bars={card.spark} title={card.title} /> : null}
    {card.foot ? <Body muted>{card.foot}</Body> : null}
  </Card>;
}

function ReportBarRow({ row }: { row: ReportBarRowData }) {
  const theme = useTheme();
  const shown = Math.max(0, Math.min(100, row.percent));
  return <View style={styles.reportScore} accessible accessibilityLabel={`${row.label}: ${row.value}`}>
    <View style={styles.meta}><Body style={styles.reportScoreLabel}>{row.label}</Body><Body style={styles.reportScoreValue}>{row.value}</Body></View>
    <View style={[styles.reportTrack, { backgroundColor: theme.muted }]}><View style={[styles.reportFill, { width: `${shown}%`, backgroundColor: pulsePalette(theme).series[0] }]} /></View>
  </View>;
}

// Bars over time: one column per point, 6 to 36 points tall against the
// largest, as on the website; the first and last labels sit under the chart
// and a screen reader hears every point.
function ReportSpark({ bars, title }: { bars: readonly ReportSparkBar[]; title: string }) {
  const theme = useTheme();
  const max = Math.max(...bars.map((bar) => bar.value), 1);
  const first = bars[0]?.label ?? '';
  const last = bars[bars.length - 1]?.label ?? '';
  return <View accessible accessibilityLabel={`${title}: ${bars.map((bar) => `${bar.label} ${bar.valueText}`).join(', ')}`} style={styles.reportSpark}>
    <View style={styles.reportSparkBars}>
      {bars.map((bar, index) => <View key={index} style={[styles.reportSparkBar, bar.value === 0
        ? { height: 6, borderWidth: 1, borderColor: theme.border }
        : { height: Math.round(6 + (30 * bar.value) / max), backgroundColor: pulsePalette(theme).series[0] }]} />)}
    </View>
    {bars.length > 1 ? <View style={styles.meta}><Body muted>{first}</Body><Body muted>{last}</Body></View> : null}
  </View>;
}

// The phone keeps its own Participation and Workload cards in the website's
// pts and hours places, so one saved layout orders and hides both.
function withPhoneCards(built: BuiltCards, pts: ReportFigureCard, hours: ReportFigureCard): BuiltCards {
  const cards = [pts, ...built.cards];
  const at = cards.findIndex((card) => card.key === 'learn' || card.key === 'turnout');
  cards.splice(at < 0 ? cards.length : at, 0, hours);
  return { ...built, cards };
}
const NO_REPORT_FIGURES: BuiltCards = { cards: [], byMetric: {}, builderMetrics: [] };
function phoneCardStandIn(key: 'pts' | 'hours', title: string, hasData: boolean): ReportFigureCard {
  return { key, title, tag: '', big: '', delta: '', sub: '', foot: '', hasData, rows: null, spark: null };
}

function figureSnapshot(card: ReportFigureCard): MyReportsShownCard {
  return {
    key: card.key, label: card.title, status: '', heading: card.big, period: card.tag,
    lines: [card.delta, card.sub, card.foot].filter(Boolean),
    parts: card.rows ? card.rows.map((row, index) => ({ key: `row-${index + 1}`, label: row.label, value: row.value }))
      : card.spark ? card.spark.map((bar, index) => ({ key: `bar-${index + 1}`, label: bar.label, value: bar.valueText })) : [],
    hasData: card.hasData,
  };
}

function LiveReportsScreen() {
  const { catalogLabel, language, locale, t, regionalFormats } = useNativeUi();
  const [rewards, rewardsError, retryRewards] = useLoader(loadDeviceContributions);
  const [workload, workloadError, retryWorkload] = useLoader(loadMobileWorkloadHistory);
  const [rawReportCard, reportError, retryReport] = useLoader(loadMobileMemberReportCard);
  const copy = REPORT_CARD_COPY[language];
  const report = normalizeMemberReportCard(reportError ? null : rawReportCard);
  const { signals = [] }: { signals?: readonly { label: string; value: number }[] } = report ?? {};
  const reportLoading = rawReportCard === null && !reportError;
  // Record #13856 line 2: dates read in the reader's group time zone, and
  // Export shares exactly the text of the cards below, from one snapshot.
  const { viewerZone } = useSessionViewerTimeZone();
  const { captureAuthenticatedSessionGuard, organizationID, chapterMemberships, authorizedRoles, sampleHat, session } = useApp();
  const reportExportScope = [organizationID ?? '', chapterMemberships.find((entry) => entry.selected)?.chapterID ?? '', sampleHat ?? '', authorizedRoles.join(',')].join('|');
  const [reportExportOpenedScope] = useState(reportExportScope);
  // The export's owner lives outside this screen instance: a remount for a new
  // organization, chapter or role, or a scope change in place, retires it.
  const reportExportOwnerRef = useRef<MyReportsExportOwner | null>(null);
  useEffect(() => {
    const { owner, release } = claimMyReportsExportOwner(reportExportScope);
    reportExportOwnerRef.current = owner;
    return release;
  }, [reportExportScope]);
  const [reportExportBusy, setReportExportBusy] = useState(false);
  const [reportExportFailure, setReportExportFailure] = useState<MyReportsExportFailure | null>(null);
  // Record #13856, lines 1, 3 and 4: the website's other cards, its saved
  // layout (Customize and Build a chart), and its turnout and union figures.
  const reportWriter = useBusinessWriter();
  const reportFigures = useMyReports({
    userID: session?.user.id ?? null, language, bundledRightsAvailable: regionalFormats?.country === 'US',
    ready: rewards !== null, writer: reportWriter,
  });
  const reportFigureCopy = myReportsCardCopy(language);
  const [reportCustomizeOpen, setReportCustomizeOpen] = useState(false);
  const reportCustomizeRef = useRef<View>(null);
  const [reportChartPick, setReportChartPick] = useState<ChartPick>({ metric: null, kind: 'spark', range: 'recent' });
  const reportBuilt = withPhoneCards(
    reportFigures.inputs ? buildMyReportCards(reportFigures.inputs, language, locale, viewerZone, new Date(), (caseType) => memberCaseTypeLabel(caseType, catalogLabel, { language })) : NO_REPORT_FIGURES,
    phoneCardStandIn('pts', copy.participationName, (rewards?.totalVerified ?? 0) > 0),
    phoneCardStandIn('hours', copy.workloadName, (workload?.logs.length ?? 0) > 0),
  );
  const reportArranged = arrangeCards(reportBuilt, reportFigures.layout, reportFigureCopy);
  // Only the two visible counts belong in the CSV, in screen order and already formatted.
  const signalParts = !reportError && report?.state === 'ready' ? [
    { key: 'protectedActivities', source: 'Protected activities (180 days)', label: copy.protectedActivities },
    { key: 'daysSinceLastActivity', source: 'Days since last activity', label: copy.daysSinceLastActivity },
  ].flatMap(({ key, source, label }) => {
    const signal = signals.find((item) => item.label === source);
    return signal ? [{ key, label, value: signal.value.toLocaleString(locale) }] : [];
  }) : [];
  const reportCardShown: MyReportsShownCard | null = rewards === null || workload === null ? null : {
    key: 'report-card', label: t('REPORT CARD'),
    status: reportError ? copy.unavailable : report.state === 'ready' ? `${report.overall}/100` : copy.notReady,
    heading: reportError ? copy.unavailableTitle : report.state === 'ready' ? copy.title : copy.emptyTitle,
    lines: [copy.boundary],
    parts: reportError ? [] : [
      ...report.components.map((component: { id: string; score: number | null }) => ({
        key: component.id, label: copy.componentLabels[component.id as keyof typeof copy.componentLabels], value: String(component.score ?? '—'),
      })),
      ...signalParts,
    ],
    hasData: !reportError && report.state === 'ready',
  };
  const participationShown: MyReportsShownCard | null = rewards === null ? null : {
    key: 'participation', label: t('CONTRIBUTIONS'), status: t('{count} in 90 days', { count: rewards.recentVerified }),
    heading: t('{count} verified contributions', { count: rewards.totalVerified }),
    lines: [catalogLabel(OWN_RETAINED_HISTORY), t('Voluntary work another person verified. Never a score or a rank.')],
    period: '',
    parts: [], hasData: rewards.totalVerified > 0,
  };
  const workloadShown: MyReportsShownCard | null = workload === null ? null : {
    key: 'workload', label: t('WORKLOAD'), status: workloadLogCount(workload.logs.length, t),
    heading: t('{count} pending items and to-dos', { count: workload.logs.reduce((sum, log) => sum + log.pending + log.todos, 0) }),
    // A log's day is a calendar day, the same in every zone.
    lines: [catalogLabel(OWN_RETAINED_HISTORY), deviceDayRange(workload.logs.map((item) => item.loggedOn), locale)],
    parts: [], hasData: workload.logs.length > 0,
  };
  // Export shares the cards in the order and with the cards shown.
  const reportCards: MyReportsShownCard[] = !reportCardShown || !participationShown || !workloadShown ? [] : [
    reportCardShown,
    ...reportArranged.visible.map((card) => (card.key === 'pts' ? participationShown : card.key === 'hours' ? workloadShown : figureSnapshot(card))),
  ];
  const reportLayout = reportFigures.layout;
  const reportAllKeys = reportArranged.all.map((card) => card.key);
  async function exportReports() {
    if (reportExportBusy) return;
    const owner = reportExportOwnerRef.current;
    const sessionCurrent = captureAuthenticatedSessionGuard();
    const isCurrent = () => sessionCurrent() && owner !== null && owner.isLive() && owner.scope === reportExportOpenedScope;
    setReportExportFailure(null);
    setReportExportBusy(true);
    try {
      await shareMyReportsCsv(myReportsCsv(reportCards, copy.csvHeader), isCurrent, copy.exportDialogTitle);
    } catch (error) {
      setReportExportFailure(error instanceof MyReportsExportError ? error.code : 'failed');
    } finally {
      setReportExportBusy(false);
    }
  }
  function addReportChart() {
    const metric = reportChartPick.metric && reportBuilt.builderMetrics.includes(reportChartPick.metric) ? reportChartPick.metric : reportBuilt.builderMetrics[0];
    if (!metric) return;
    const id = `c-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    reportFigures.persist(addCustomToLayout(reportLayout, { id, metric, kind: reportChartPick.kind, range: reportChartPick.range }));
  }
  return (
    <Screen>
      <Heading>{catalogLabel('My reports')}</Heading>
      <Body muted>{t(MY_REPORTS_SUMMARY)}</Body>
      <QuarterlySurveyGate>
      {rewardsError || workloadError ? (
        <LoadError message={{ text: t('Reports could not be refreshed.'), retryLabel: t('Try again') }} onRetry={() => { retryRewards(); retryWorkload(); }} />
      ) : rewards === null || workload === null || !reportCardShown || !participationShown || !workloadShown || reportLoading ? (
        <Loading title={t('Loading your reports')} body={t('Getting your latest history.')} />
      ) : <>
        <Button label={copy.customize} variant="secondary" expanded={reportCustomizeOpen} focusRef={reportCustomizeRef} onPress={() => setReportCustomizeOpen(true)} />
        <Card>
          <MetaRow label={reportCardShown.label} status={reportCardShown.status} />
          <Heading level={3}>{reportCardShown.heading}</Heading>
          <Body muted>{copy.boundary}</Body>
          {reportError ? <Button label={copy.retry} variant="secondary" onPress={retryReport} /> : report.components.map((component: { id: string; score: number | null }) => (
            <ReportScoreRow key={component.id} label={copy.componentLabels[component.id as keyof typeof copy.componentLabels]} score={component.score} />
          ))}
          {signalParts.map((part) => <Body key={part.key}>{part.label}: {part.value}</Body>)}
          {!reportError && report?.state === 'ready' ? <Body>{copy.nextStep}</Body> : null}
          <MyReportExplanation key={JSON.stringify([session?.user.id, reportExportScope])}
            writer={reportWriter} organizationID={organizationID} viewerZone={viewerZone} />
        </Card>
        <PairedCards>
          {reportArranged.visible.map((card) => card.key === 'pts' ? <Card key={card.key}>
            <MetaRow label={participationShown.label} status={participationShown.status} preserveStatusCase />
            <Heading level={3}>{participationShown.heading}</Heading>
            <Body muted>{catalogLabel(OWN_RETAINED_HISTORY)}</Body>
            <Body muted>{participationShown.lines[1] ?? ''}</Body>
          </Card> : card.key === 'hours' ? <Card key={card.key}>
            <MetaRow label={workloadShown.label} status={workloadShown.status} preserveStatusCase />
            <Heading level={3}>{workloadShown.heading}</Heading>
            <Body muted>{catalogLabel(OWN_RETAINED_HISTORY)}</Body>
            <Body muted>{deviceDayRange(workload.logs.map((item) => item.loggedOn), locale)}</Body>
          </Card> : <ReportFigure key={card.key} card={card} locale={locale} />)}
        </PairedCards>
        {reportArranged.visible.length === 0 ? <Body muted>{copy.allHidden}</Body> : null}
        {reportFigures.inputs === null ? <Body muted>{copy.figuresLoading}</Body> : null}
        {myReportsCanExport(reportCards)
          ? <Button label={copy.exportLabel} variant="secondary" busy={reportExportBusy} onPress={() => { void exportReports(); }} />
          : <Body muted>{copy.exportEmpty}</Body>}
        {reportExportFailure ? <Notice>{copy.exportFailures[reportExportFailure]}</Notice> : null}
        {reportFigures.saveFailed && !reportCustomizeOpen ? <Notice>{copy.layoutSaveFailed}</Notice> : null}
        <MyReportsCustomizeSheet
          open={reportCustomizeOpen} onClose={() => setReportCustomizeOpen(false)} returnFocusRef={reportCustomizeRef} language={language}
          cards={reportArranged.all.map((card) => ({ key: card.key, title: card.title, hidden: reportLayout.hidden.includes(card.key), custom: Boolean(card.custom) }))}
          builderMetrics={reportBuilt.builderMetrics} customCount={reportLayout.custom.length} pick={reportChartPick} onPick={setReportChartPick}
          saving={reportFigures.saving} saveFailed={reportFigures.saveFailed} layoutState={reportFigures.layoutState} figuresLoading={reportFigures.inputs === null}
          onShow={(key, show) => reportFigures.persist(setHiddenInLayout(reportLayout, key, !show))}
          onMove={(key, delta) => reportFigures.persist(moveInLayout(reportLayout, reportAllKeys, key, delta))}
          onDelete={(key) => reportFigures.persist(removeCustomFromLayout(reportLayout, key))}
          onAdd={addReportChart}
        />
      </>}
      </QuarterlySurveyGate>
    </Screen>
  );
}

const REPORT_CARD_COPY = {
  en: {
    notReady: 'Not ready', unavailable: 'Unavailable',
    title: 'Participation report card', emptyTitle: 'Your report card is warming up',
    nextStep: 'Next step: Take part in a campaign activity, such as voting or signing up for a meeting.',
    unavailableTitle: 'Participation report card could not be refreshed',
    boundary: 'Your own activity only. Issue volume never lowers this score.', retry: 'Try again',
    componentLabels: { participation: 'Participation', profileReadiness: 'Profile readiness', followThrough: 'Follow-through' },
    protectedActivities: 'Protected activities (180 days)',
    daysSinceLastActivity: 'Days since your last recorded participation',
    exportLabel: 'Export reports', exportEmpty: 'There are no reports to export yet.', exportDialogTitle: 'Share your reports',
    customize: 'Customize', participationName: 'Participation', workloadName: 'Workload',
    allHidden: 'All cards are hidden. Tap Customize to bring them back.', figuresLoading: 'Getting the rest of your figures.',
    layoutSaveFailed: 'We couldn’t confirm that your report layout was saved. Open My reports again and make your changes again if needed.',
    csvHeader: ['key', 'title', 'period', 'value', 'detail'],
    exportFailures: {
      unavailable: 'Sharing is not available on this phone, so nothing was exported.',
      changed: 'Your account, organization or role changed, so nothing was shared. Open My reports again to export.',
      failed: 'Your reports could not be exported. Try again.',
    },
  },
  es: {
    notReady: 'No listo', unavailable: 'No disponible',
    title: 'Reporte de participación', emptyTitle: 'Tu reporte se está preparando',
    nextStep: 'Próximo paso: participa en una actividad de la campaña, como votar o inscribirte en una reunión.',
    unavailableTitle: 'No se pudo actualizar el reporte de participación',
    boundary: 'Solo tu propia actividad. La cantidad de asuntos nunca reduce esta puntuación.', retry: 'Intentar de nuevo',
    componentLabels: { participation: 'Participación', profileReadiness: 'Preparación del perfil', followThrough: 'Seguimiento' },
    protectedActivities: 'Actividades protegidas (180 días)',
    daysSinceLastActivity: 'Días desde tu última participación registrada',
    exportLabel: 'Exportar informes', exportEmpty: 'Todavía no hay informes para exportar.', exportDialogTitle: 'Compartir tus informes',
    customize: 'Personalizar', participationName: 'Participación', workloadName: 'Carga de trabajo',
    allHidden: 'Todas las tarjetas están ocultas. Toca Personalizar para recuperarlas.', figuresLoading: 'Obteniendo el resto de tus cifras.',
    layoutSaveFailed: 'No pudimos confirmar que se guardaron los cambios en tus informes. Abre Mis informes de nuevo y vuelve a hacer los cambios si es necesario.',
    csvHeader: ['clave', 'título', 'período', 'valor', 'detalle'],
    exportFailures: {
      unavailable: 'No se puede compartir en este teléfono, así que no se exportó nada.',
      changed: 'Cambió tu cuenta, organización o rol, así que no se compartió nada. Abre Mis informes de nuevo para exportar.',
      failed: 'No se pudieron exportar tus informes. Inténtalo de nuevo.',
    },
  },
} as const;

const CALENDAR_PROVIDER_LABELS = new Map([
  ['google', 'Google Calendar'], ['microsoft', 'Microsoft Outlook'],
]);
const CALENDAR_CONNECTION_COPY = {
  en: {
    calendar: 'Calendar',
    statuses: new Map([['pending', 'Requested'], ['active', 'Connected'], ['error', 'Error'], ['revoked', 'Disconnected']]),
  },
  es: {
    calendar: 'Calendario',
    statuses: new Map([['pending', 'Solicitada'], ['active', 'Conectada'], ['error', 'Error'], ['revoked', 'Desconectada']]),
  },
};

const APPOINTMENT_OUTCOME_COPY: Record<'en' | 'es', { title: string; nextStep: string }> = {
  en: { title: 'Needs an outcome', nextStep: 'Record outcomes under One-on-ones on the Committee desk on the website.' },
  es: { title: 'Pendientes de resultado', nextStep: 'Registra los resultados en Reuniones individuales, en el Escritorio del comité del sitio web.' },
};

function LiveStewardAppointmentsScreen() {
  // Every appointment time reads on the reader's own group clock (#9446).
  const { viewerZone } = useSessionViewerTimeZone();
  const { catalogLabel, language, locale, regionalFormats, t } = useNativeUi();
  const theme = useTheme();
  const calendarCopy = CALENDAR_CONNECTION_COPY[language];
  const chapterTerm = useMemberChapterLabel(language === 'en');
  const chapterText = (text: string) => nativeChapterText(text, chapterTerm, language);
  const { chapterRoles, organizationRoles } = useApp();
  // The desk loads the committee member's own one-on-ones, outcomes, availability and
  // calendar connections. An unauthorized session gets the standard refusal
  // and never reaches the desk RPC — the same gate FeatureScreen applies before
  // this screen can mount.
  const stewardAppointmentsAuthorized = canOpenFeature('authenticated', 'steward-appointments', chapterRoles, organizationRoles);
  const [desk, setDesk] = useState<LivedInStewardAppointmentsDesk | null>(null);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!stewardAppointmentsAuthorized) return;
    let current = true; setDesk(null); setError(false);
    void loadMobileStewardAppointmentsDesk().then((value) => { if (current) setDesk(value); }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [stewardAppointmentsAuthorized, reload]);
  if (!stewardAppointmentsAuthorized) {
    return <Screen><StateMessage title={t('One-on-one desk is not open to your role')} body={chapterText(t('Your current campaign role does not grant the One-on-one desk. Ask a campaign Admin if your assignment changed.'))} /></Screen>;
  }
  const now = Date.now();
  const todayKey = appointmentDay(now, viewerZone);
  const upcoming: LivedInStewardAppointment[] = [];
  const inProgress: LivedInStewardAppointment[] = [];
  const needsOutcome: LivedInStewardAppointment[] = [];
  const timeUnavailable: LivedInStewardAppointment[] = [];
  // The desk includes ended bookings until an outcome is recorded. Keep them
  // visible here, but reserve Upcoming for one-on-ones whose start is ahead.
  for (const appointment of desk?.upcoming ?? []) {
    const start = parseDatabaseTimestamp(appointment.startsAt)?.getTime();
    const end = parseDatabaseTimestamp(appointment.endsAt)?.getTime()
      ?? (start !== undefined && appointment.durationMinutes > 0 ? start + appointment.durationMinutes * 60_000 : undefined);
    if (start !== undefined && end !== undefined && end <= start) timeUnavailable.push(appointment);
    else if (end !== undefined && end <= now) needsOutcome.push(appointment);
    else if (start !== undefined && start > now) upcoming.push(appointment);
    else if (start !== undefined && end !== undefined) inProgress.push(appointment);
    else timeUnavailable.push(appointment);
  }
  // The desk read treats a cancellation as settled even when its start is still ahead.
  const cancelledUpcoming: LivedInStewardAppointment[] = [];
  const recent: LivedInStewardAppointment[] = [];
  for (const appointment of desk?.recent ?? []) {
    const start = appointment.status === 'cancelled' ? parseDatabaseTimestamp(appointment.startsAt) : null;
    if (start && start.getTime() > now) cancelledUpcoming.push(appointment);
    else recent.push(appointment);
  }
  return <Screen>
    <Heading>{catalogLabel('One-on-one desk')}</Heading>
    <Body muted>{t('Your upcoming and recent meetings with workers, and what came of them.')}</Body>
    {error ? <Card><Body style={{ color: theme.destructive }}>{chapterText(t('The committee one-on-one desk could not be refreshed through your current campaign authorization.'))}</Body><Button label={t('Try again')} onPress={() => setReload((value) => value + 1)} /></Card> : desk === null ? <Loading title={t('Loading committee one-on-ones')} /> : <>
      <Heading level={2}>{t('Upcoming · {count}', { count: upcoming.length })}</Heading>
      {upcoming.length === 0 ? <StateMessage title={t('No upcoming one-on-ones')} body={t('Booked worker one-on-ones will appear here.')} /> : upcoming.map((appointment) => <StewardAppointmentCard key={appointment.id} zone={viewerZone} appointment={appointment} todayKey={todayKey} />)}
      {cancelledUpcoming.length > 0 ? <>
        <Heading level={2}>{t('Cancelled upcoming one-on-ones')}</Heading>
        {cancelledUpcoming.map((appointment) => <StewardAppointmentCard key={appointment.id} zone={viewerZone} appointment={appointment} />)}
      </> : null}
      {inProgress.length > 0 ? <>
        <Heading level={2}>{t('In progress')}</Heading>
        {inProgress.map((appointment) => <StewardAppointmentCard key={appointment.id} zone={viewerZone} appointment={appointment} todayKey={todayKey} />)}
      </> : null}
      {needsOutcome.length > 0 ? <>
        <Heading level={2}>{APPOINTMENT_OUTCOME_COPY[language].title}</Heading>
        <Body muted>{APPOINTMENT_OUTCOME_COPY[language].nextStep}</Body>
        {needsOutcome.map((appointment) => <StewardAppointmentCard key={appointment.id} zone={viewerZone} appointment={appointment} outcomeMissing />)}
      </> : null}
      {timeUnavailable.length > 0 ? <>
        <Heading level={2}>{t('Time unavailable')}</Heading>
        {timeUnavailable.map((appointment) => <StewardAppointmentCard key={appointment.id} zone={viewerZone} appointment={appointment} />)}
      </> : null}
      <Heading level={2}>{t('Recent · {count}', { count: recent.length })}</Heading>
      {recent.length === 0 ? <StateMessage title={t('No recent one-on-ones')} body={t('Completed and missed one-on-ones will appear here.')} /> : recent.map((appointment) => <StewardAppointmentCard key={appointment.id} zone={viewerZone} appointment={appointment} />)}
      <Heading level={2}>{t('Outcomes')}</Heading>
      <Card>
        <MetaRow label={t('OUTCOMES · 30 DAYS')} preserveStatusCase status={desk.outcomes.completed30d != null ? t('{count} completed', { count: desk.outcomes.completed30d }) : t('Not available')} />
        <Body>{t('No-shows (30 days): {count}', { count: desk.outcomes.noShows30d ?? '—' })}</Body>
      </Card>
      <Heading level={2}>{t('Availability')}</Heading>
      {/*: the same booking-hours editor as Appointments, so a
          steward on this desk can add, change and remove weekly windows and
          turn bookings on; both screens save and read the same windows. */}
      <AppointmentHoursCard t={t} initial={desk.availability} locale={locale} regionalFormats={regionalFormats} />
      {desk.availability.minNoticeMinutes != null || desk.availability.blackouts.length > 0 ? <Card>
        {desk.availability.minNoticeMinutes != null ? <Body muted>{bookingNotice(desk.availability.minNoticeMinutes, t)}</Body> : null}
        {desk.availability.blackouts.map((blackout) => <Body key={blackout.id} muted>{t('Blackout · {start} → {end}', { start: deviceCalendarDay(blackout.startDate, locale, { dateOnly: true, regionalFormats }) ?? blackout.startDate, end: deviceCalendarDay(blackout.endDate, locale, { dateOnly: true, regionalFormats }) ?? blackout.endDate })}</Body>)}
      </Card> : null}
      <Heading level={2}>{t('Calendar connections')}</Heading>
      {desk.connections.length === 0 ? <StateMessage title={t('No calendar connections')} body={chapterText(t('The campaign connects its own Google or Microsoft calendar before free/busy sync activates.'))} /> : desk.connections.map((connection) => <Card key={connection.id}>
        <MetaRow
          label={CALENDAR_PROVIDER_LABELS.get(connection.provider) ?? calendarCopy.calendar}
          status={calendarCopy.statuses.get(connection.status) ?? t('Not available')}
          preserveStatusCase
        />
        <Body muted>{connection.accountLabel ?? chapterText(t('Campaign-owned provider account'))}</Body>
      </Card>)}
    </>}
  </Screen>;
}

function StewardAppointmentCard({ appointment, outcomeMissing = false, todayKey = null, zone }: { appointment: LivedInStewardAppointment; zone: string; outcomeMissing?: boolean; todayKey?: string | null }) {
  const { locale, regionalFormats, t } = useNativeUi();
  const theme = useTheme();
  const scheduleLabel = appointmentRangeLabel(appointment.startsAt, appointment.endsAt, zone, locale, regionalFormats) ?? t('Time unavailable');
  // Record #12808 (android-steward-145, -029): this desk drew every outcome in
  // one mint chip while Appointments used khaki ones; both now use the shared
  // StatusPill tones, and an ended booking under "Needs an outcome" no longer
  // says Confirmed.
  const status = outcomeMissing && appointment.status === 'confirmed' ? 'unrecorded' : appointment.status;
  const { typeLabel, statusLabel, reasonLabel } = appointmentSummaryLabels({
    appointmentType: appointment.type,
    status,
    reasonCategory: appointment.reasonCategory,
  }, t);
  // Record 12808 (ios-steward-409): the steward's meetings today read exactly
  // like Wednesday's; they now carry the same Today pill as Appointments.
  const today = status === 'confirmed' && todayKey !== null && appointmentDay(appointment.startsAt, zone) === todayKey;
  // As in MetaRow: the pill takes the next line before "HORAS DE OFICINA" stands two letters wide.
  const stacked = useTextScale() > 1;
  return <Card>
    <View style={[styles.meta, stacked && styles.metaStacked]}><Text style={[styles.eyebrow, { color: theme.primary }]}>{typeLabel.toLocaleUpperCase(locale)}</Text><View style={styles.pillRow}>{today ? <StatusPill label={t('Today')} tone="due" /> : null}<StatusPill label={statusLabel} tone={appointmentStatusTone(status, true)} /></View></View>
    <Heading level={3}>{appointment.memberName}</Heading>
    <Body muted>{wrapMeta(scheduleLabel)}{appointment.place ? ` · ${appointment.place}` : ''}</Body>
    {appointment.reasonCategory ? <Body muted>{t('Reason: {reason}', { reason: reasonLabel })}</Body> : null}
  </Card>;
}

/**
 * The end of an event card, holding its record-actions trigger (#13103). The
 * trigger's 48 pt row overlaps the card's padding by its empty half-band, but
 * only while something is drawn: WorkflowActions draws nothing when signed out
 * or when the saved-draft reads failed, and the card then keeps its whole
 * 16 pt bottom padding (#13414).
 */
function EventActionsEnd({ children }: { children: ReactNode }) {
  const [empty, setEmpty] = useState(false);
  return <View testID="event-actions-end" style={empty ? null : styles.eventActionsEnd} onLayout={(event) => setEmpty(event.nativeEvent.layout.height === 0)}>{children}</View>;
}

// #12808 (standards 2.8): a MetaRow that carries a status names its tone, so the
// pill shows the word on that tone's soft colour; a count or a date keeps the
// plain chip. labelTone 'due' marks an urgent eyebrow, whose words say so too.
// Record 12812 (android-coordinator-093, android-steward-149): a verified
// article's light markdown is drawn as headings, paragraphs and list rows
// instead of printing its "-", "1." and "##" marks.
function ArticleBody({ body }: { body: string }) {
  const theme = useTheme();
  return <View style={styles.articleBody}>{articleBlocks(body).map((block, index) => block.kind === 'heading'
    ? <Text key={index} accessibilityRole="header" style={[styles.articleHeading, { color: theme.foreground }]}>{block.text}</Text>
    : block.kind === 'item'
      ? <View key={index} style={styles.articleItem}><Body style={styles.articleMarker}>{block.marker}</Body><Body style={styles.articleItemText}>{block.text}</Body></View>
      : <Body key={index}>{block.text}</Body>)}</View>;
}

function MetaRow({ label, status, preserveStatusCase = false, figure = false, tone, labelTone }: { label?: string; status: string; preserveStatusCase?: boolean; figure?: boolean; tone?: StatusTone; labelTone?: 'due' }) {
  const theme = useTheme();
  // Above the ordinary text size a pill with no room beside its label takes the
  // next line, so a label is not squeezed until a word breaks ("PARTICIPACIÓ / N").
  const stacked = useTextScale() > 1;
  const pair = tone ? statusTonePair(theme, tone) : { surface: theme.secondary, ink: theme.secondaryForeground, edge: theme.secondary };
  return <View style={[styles.meta, stacked && styles.metaStacked, label === undefined && styles.metaStatusOnly]}>{label === undefined ? null : <Text style={[styles.eyebrow, { color: labelTone === 'due' ? theme.statusDue : theme.primary }]}>{label}</Text>}<View style={[styles.pill, figure && styles.pillFigure, { backgroundColor: pair.surface, borderColor: pair.edge }]}><Text style={[styles.pillText, preserveStatusCase && styles.pillSuppliedCase, figure && styles.pillFigureText, { color: pair.ink }]}>{status}</Text></View></View>;
}

function Loading({ title, body }: { title: string; body?: string }) {
  const { t } = useNativeUi();
  // #12797: the shared loading form (spinner, words at the page margin, still skeleton cards), not a bare headline.
  return <StateMessage loading title={title} body={body ?? t('Getting your latest history.')} />;
}
function LoadError({ message, onRetry }: { message: string | { text: string; retryLabel: string }; onRetry: () => void }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  return <Card>
    <Body style={{ color: theme.destructive }}>{typeof message === 'string' ? message : message.text}</Body>
    {typeof message === 'string'
      ? <Button label={t('Try again')} onPress={onRetry} />
      : <Button label={message.retryLabel} onPress={onRetry} />}
  </Card>;
}

function useLoader<T>(loader: () => Promise<T>): [T | null, boolean, () => void] {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => { let current = true; setData(null); setError(false); void withReadDeadline(loader()).then((value) => { if (current) setData(value); }).catch(() => { if (current) setError(true); }); return () => { current = false; }; }, [loader, reload]);
  return [data, error, () => setReload((value) => value + 1)];
}

function chapterDate(value: string, timeZone: string, locale: string, t: NativeUiText, formats?: OrganizationRegionalFormats | null) {
  return zoneDateTime(value, timeZone, locale, formats) ?? t('Time unavailable');
}

function workloadLogCount(count: number, t: NativeUiText) {
  return t(count === 1 ? '{count} log' : '{count} logs', { count });
}

const PRACTICE_REQUEST_DONE = 'Practice only: nothing was sent from the demo. In your own account, this asks a committee member to contact you.';
function withReveal(own: Pick<RevealFieldFocus, 'onFocus' | 'onBlur'>, reveal: RevealFieldFocus): RevealFieldFocus {
  return { ref: reveal.ref, onFocus: () => { own.onFocus(); reveal.onFocus(); }, onBlur: () => { own.onBlur(); reveal.onBlur(); } };
}
function practiceRequestKey(lessonID: string) { return `rights-request:${lessonID}`; }
function practiceCompleteKey(lessonID: string) { return `rights-complete:${lessonID}`; }
const PRACTICE_KEPT = 'Practice only: kept for this demo visit, and nothing was saved.';
function stewardRequestOpen(status: string | null) { return status === 'requested' || status === 'acknowledged'; }
// The open request's state in the saved language ("Steward requested" and
// "Steward acknowledged" are catalogue keys); an unknown state keeps its words.
function stewardRequestLabel(status: string | null, catalogLabel: (label: string) => string) { return catalogLabel(`Committee ${status}`); }
// #14589: in the app's language; a repeat names the original check-in time in
// the event's own time zone with its label.
function scanResultCopy(result: MobileEventScanResult, t: NativeUiText, language: NativeLanguage): string {
  const name = result.memberName.trim() || t('That worker');
  if (result.alreadyCheckedIn) {
    const time = checkinEarlierTime(result.checkedInAt, result.timeZone, language) ?? t('an earlier time');
    return t('{name} is already checked in, since {time}.', { name, time });
  }
  return result.memberAwardedPoints > 0
    ? t('{name} is checked in, +{points} points.', { name, points: result.memberAwardedPoints })
    : t('{name} is checked in.', { name });
}

// The words of the record-actions trigger sit on this line, centred in its
// 48 pt touch row (ConnectedRecordActions `triggerText`).
const RECORD_ACTIONS_TRIGGER_LINE = 20;

const styles = StyleSheet.create({
  // #12813: a Rewards month heading sits on its list; a ledger row puts its points on the right.
  monthGroup: { gap: spacing.sm },
  // Ledger 1478: each column's label block holds the month and, under the
  // first column and each January, the year; the axis ends where the plots do.
  pointsChart: { flexDirection: 'row', gap: spacing.sm },
  pointsAxis: { justifyContent: 'space-between' },
  pointsLabel: { alignItems: 'center' },
  pointsAxisLabel: { fontSize: 11, lineHeight: 13, textAlign: 'right' },
  pointsColumns: { flex: 1, flexDirection: 'row', gap: POINTS_COLUMN_GAP },
  pointsColumn: { flex: 1, alignItems: 'center', gap: POINTS_LABEL_GAP },
  pointsPlot: { flex: 1, width: '100%', justifyContent: 'flex-end' },
  pointsBar: { width: '100%', borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  ledgerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  ledgerText: { flex: 1, gap: 2 },
  // Record 12862 (android-coordinator-242, android-steward-311, android-vp-266):
  // the chip sits on the eyebrow's first line, not midway down a wrapped one.
  meta: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.sm },
  pillRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  articleBody: { gap: spacing.xs },
  articleHeading: { ...typeface.heading, fontSize: 17, lineHeight: 23 },
  articleItem: { flexDirection: 'row', gap: spacing.xs },
  articleMarker: { minWidth: 18 },
  articleItemText: { flex: 1 },
  reportScore: { gap: 6 },
  reportScoreLabel: { flexShrink: 1 },
  reportScoreValue: { fontVariant: ['tabular-nums'], ...typeface.controlStrong },
  reportTrack: { height: 8, borderRadius: radii.pill, overflow: 'hidden' },
  reportFill: { height: '100%', borderRadius: radii.pill },
  reportSpark: { gap: 4 },
  reportSparkBars: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 36 },
  reportSparkBar: { flex: 1, borderRadius: 3 },
  metaStacked: { flexWrap: 'wrap', rowGap: spacing.sm },
  metaStatusOnly: { justifyContent: 'flex-end' },
  eyebrow: { flexShrink: 1, fontSize: 12, lineHeight: 17, ...typeface.controlStrong, letterSpacing: 0.5 },
  referralCode: { fontSize: 22, lineHeight: 28, ...typeface.controlStrong, letterSpacing: 1, fontVariant: ['tabular-nums'] },
  // Record 12862 (ios-member-288): the chip's padding overlaps the card's gap
  // instead of making the eyebrow row 8pt taller than a plain eyebrow, which
  // pushed the title down on cards with a status chip.
  pill: { borderRadius: radii.pill, borderWidth: STATUS_PILL_EDGE_WIDTH, paddingHorizontal: spacing.sm - STATUS_PILL_EDGE_WIDTH, paddingVertical: spacing.xs - STATUS_PILL_EDGE_WIDTH, marginVertical: -spacing.xs },
  pillText: { fontSize: 12, lineHeight: 17, ...typeface.controlStrong, textTransform: 'capitalize' },
  pillSuppliedCase: { textTransform: 'none' },
  // Record 12862 (ios-advisor-262, android-advisor-249, android-coordinator-210,
  // android-vp-223): a month's points chip is at least one touch-target wide
  // with tabular figures, so up to three digits the chips' left edges line up
  // down the month list instead of zig-zagging.
  pillFigure: { minWidth: minimumTouchTarget, alignItems: 'center' },
  pillFigureText: { fontVariant: ['tabular-nums'] },
  // The record-actions trigger's line height (ConnectedRecordActions `triggerText`, pinned by quickActionsLayout.test.tsx).
  eventActionsEnd: { marginBottom: -(minimumTouchTarget - RECORD_ACTIONS_TRIGGER_LINE) / 2 },
  option: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, justifyContent: 'center', paddingHorizontal: spacing.md, marginTop: spacing.sm },
  optionText: { fontSize: 15, lineHeight: 21, ...typeface.control },
  surveyQuestion: { marginTop: spacing.md, gap: spacing.xs },
  surveyParagraph: { minHeight: minimumTouchTarget * 2, paddingTop: spacing.sm, textAlignVertical: 'top' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  lessonActions: { flexDirection: 'column', alignItems: 'stretch', gap: spacing.sm },
  inline: { gap: spacing.sm },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16, lineHeight: 22 },
  monthShareTrack: { height: 6, borderRadius: radii.pill, overflow: 'hidden' },
  monthShareFill: { height: '100%', borderRadius: radii.pill },
});

// Record 12818 (android-admin-285, android-advisor-267, android-vp-242,
// ios-admin-366, android-advisor-250, android-steward-286, android-vp-224):
// every month card looked the same whatever its total, so a +600 month read
// like a +50 one and a rising backlog showed no trend. Each card now carries a
// bar of its total on a scale from zero to the largest month shown, in the
// chart's first series colour; the number above it stays the figure.
function monthPeak(months: readonly { total: number }[]): number {
  return Math.max(0, ...months.map((month) => month.total));
}

function MonthShare({ total, peak }: { total: number; peak: number }) {
  const theme = useTheme();
  if (peak <= 0) return null;
  const share = Math.max(0, Math.min(1, total / peak));
  return <View style={[styles.monthShareTrack, { backgroundColor: theme.muted }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><View style={[styles.monthShareFill, { width: `${share * 100}%`, backgroundColor: pulsePalette(theme).series[0] }]} /></View>;
}
