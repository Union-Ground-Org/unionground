import { CasePageKept, useCasePageMemory } from '../../src/features/casePageKept';
import { captureSessionWriter, createCapturedSessionRpcClient } from '../../src/services/supabase';
import { SystemBButtons } from '../../src/theme/buttonSystem';
import { useRequestGeneration } from '../../src/lib/useRequestGeneration';
import { Ionicons } from '@expo/vector-icons';
import { Redirect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ReadDeadlineError, withReadDeadline } from '../../src/lib/readDeadline';
import { Keyboard, StyleSheet, View, type View as NativeView } from 'react-native';
import { Text } from '../../src/components/Text';

import { PinnedHeaderScreen } from '../../src/components/PinnedHeader';
import { AttachmentPanel, type AttachmentChoice } from '../../src/components/AttachmentPanel';
import { BottomSheet } from '../../src/components/BottomSheet';
import { ShutOffResponseStepsCard } from '../../src/components/ShutOffResponseStepsCard';
import { CompassCaseHelp } from '../../src/components/CompassCaseHelp';
import { WageClaimDeadlinesCard } from '../../src/components/WageClaimDeadlinesCard';
import { isShutOffOrLegalThreatCaseType, SHUT_OFF_AND_LEGAL_THREAT_SWITCH } from '../../../../src/lib/caseTypes.js';
import { SavedWorkWaiting } from '../../src/components/SavedWorkCheckFailed';
import { Body, Button, Card, Heading, Notice, Screen, StateMessage, StatusPill } from '../../src/components/ui';
import { titleAndTail } from '../../src/lib/lineBreaks';
import { useWordFit } from '../../src/components/useWordFit';
import { CaseRowTopicCard } from '../../src/features/CaseRowTopicCards';
import { CaseHandoffCard } from '../../src/features/CaseHandoffCard';
import { CaseReaderUnassigned, useMyCaseReaders } from '../../src/features/CaseReaderNotice';
import { caseReadersText } from '../../src/lib/caseReadersCopy';
import { chapterBudgetCopy } from '../../src/lib/chapterBudgetCopy';
import { caseWordsWait } from '../../src/features/caseRetainedDrafts';
import { isCasePart, onAccessDoubted } from '../../src/lib/accessDoubt';
import { isAuthoritativeReadRefusal, signInRanOut } from '../../src/lib/readRefusal';
import { useStaffPageKey, useWordsDropped } from '../../src/lib/rolesHeld';
import { useAppActive } from '../../src/state/useAppActive';
import { CaseStewardAssignment } from '../../src/features/CaseStewardAssignment';
import { MemberCaseActions, memberCaseWordsWait, retirePreviousMemberCaseDrafts } from '../../src/features/MemberCaseActions';
import { StewardHelpCard } from '../../src/features/StewardEscalationCards';
import { CaseIntakeCard } from '../../src/features/CaseIntakeCard';
import { MemberCasePacket } from '../../src/features/MemberCasePacket';
import { resumeDraftReadsConfirmed } from '../../src/lib/resumeDraftHolder';
import { useSavedWorkFailure } from '../../src/lib/retainedDraft';
import { isCivilDate, reconcileMemberCaseUpdates } from '../../src/services/memberCaseActions';
import { StewardCaseNoteCard, type StewardNoteReread } from '../../src/features/StewardCaseNoteCard';
import type { CaseNoteFinder } from '../../src/lib/caseNoteLookup';
import { useAssignedStewardCase } from '../../src/features/useAssignedStewardCase';
import { CoordinatorCaseWritesCard } from '../../src/features/CoordinatorCaseWritesCard';
import { CoordinatorStaffCaseTools } from '../../src/features/CoordinatorStaffCaseTools';
import { StewardCaseAccessLimits } from '../../src/features/StewardCaseAccessLimits';
import { StaffCaseWorkflowTools } from '../../src/features/StaffCaseWorkflowTools';
import { CaseSectionSwitch, CaseTabPanel, caseTabs, shownCaseTab, type CaseTabSlot } from '../../src/features/caseDetailTabs';
import { haptics } from '../../src/services/haptics';
import { MemberContactLogCard } from '../../src/features/MemberContactLogCard';
import { MobileCaseAttachedPayProofSection } from '../../src/features/PayAndProofSharedSections';
import { memberCaseLabels } from '../../src/lib/caseStepLabels';
import { attachmentPanelMounted, caseDetailPresence, shouldClearLoadedCaseDetail } from '../../src/lib/caseDetailPresence';
import { explicitLiveStaffHat } from '../../src/lib/hatFunctions';
import { useApp } from '../../src/state/AppProvider';
import { previewCaseDetail } from '../../src/data/preview';
import { useTheme } from '../../src/theme/ThemeProvider';
import { caseDeadlinePassed, caseListStatus } from '../../src/lib/caseListStatus';
import { radii, spacing } from '../../src/theme/tokens';
import type { MemberCaseDetail } from '../../src/models/member';
import { caseIsOpen, loadCaseDetail } from '../../src/services/supabase';
import { CASE_ACCESS_FAILURE_COPY, caseAccessScope, recordCaseAccess, type CaseAccessOutcome } from '../../src/services/caseAccessHistory';
import { sessionIDFromAccessToken } from '../../src/lib/sessionLineage';
import { useNativeUi } from '../../src/lib/useNativeUi';
import { mobileScreenFormatter, type OrganizationRegionalFormats } from '../../src/lib/organizationRegionalFormats';
import { useSessionViewerTimeZone } from '../../src/lib/useSessionViewerTimeZone';
import { useZoneCalendarDay } from '../../src/lib/useZoneCalendarDay';
import type { NativeUiKey } from '../../src/lib/nativeUiCopy';
import { caseDetailLoadError } from '../../src/lib/caseDetailLoadError';
import { caseOutcomeLabel, caseOutcomeRecordedLine, caseOutcomeTitle, shownCaseOutcome } from '../../src/lib/caseOutcomeCopy';
import { WHERE_TO_FILE_OPENERS, whereToFileCategoryForCase, whereToFileShown } from '../../src/lib/rightsReference';
import { useMemberOrganizationSwitchRead } from '../../src/services/memberSwitches';

import { typeface } from '../../src/theme/typeface';
import { zoneDay } from '../../../../src/lib/zoneTime.js';

// At the largest iPhone text size a case number (GR-2026-78078, ledger 381) and
// a step name ("investigation", in Public Sans) split between letters: these
// lines grow only while their longest word fits the line.
function FittedText({ children, style, color }: { children: string; style: typeof styles.value | typeof styles.reference; color: string }) {
  const fit = useWordFit(true, children, style);
  return (
    <Text onLayout={fit.onLayout} allowFontScaling={fit.allowFontScaling} style={[style, { color }, fit.style]}>
      {children}
    </Text>
  );
}

// Said of a case that stays on screen because nobody answered whether it still may.
const UNCHECKED: NativeUiKey = 'We couldn’t check whether you can still open this issue. Try again.';

// The server's no to the case itself. A part of it that was refused is none, and
// neither is a sign-in that ran out: the app renews that and asks again (#16929).
const closesCase = (error: unknown): boolean => !isCasePart(error) && isAuthoritativeReadRefusal(error);
// A renewed sign-in that is refused as well is not renewed over and over.
const RENEW_AGAIN_MS = 60_000;

type Refusal = { of: string; count: number; reason: NativeUiKey | null };
type CaseAsked = { staff: boolean; as: string | null };
type CasePageProps = { ended: boolean; wordsErased: boolean; refused: Refusal | null; onRefused: (reason: NativeUiKey | null) => void };

// One rule around the whole page, the
// name in the top bar included. When the person, the place or a staff role they
// hold ends, the page starts over, empty, and asks the server again. A refusal
// by the server does the same. Nothing of the old page can come back: an answer
// that is still on its way belongs to a page that is gone.
export default function IssueDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const caseID = typeof id === 'string' ? id : '';
  const { session } = useApp();
  const { key, ended } = useStaffPageKey(`case:${caseID}`);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const refused = refusal?.of === key ? refusal : null;
  const wordsErased = useWordsDropped(JSON.stringify([session?.user.id, caseID]), () => Number(caseWordsWait(caseID)) + Number(memberCaseWordsWait(caseID)));
  // Record #13874, area 12: System B on a case's buttons.
  return (
    <SystemBButtons>
      <CaseDetailContent key={`${key} ${refused?.count ?? 0}`} ended={ended} wordsErased={wordsErased} refused={refused}
        onRefused={(reason) => setRefusal((last) => ({ of: key, count: (last?.count ?? 0) + 1, reason }))} />
    </SystemBButtons>
  );
}

// The bar's name and the page come from one drawing, so they appear and go together.
function CaseDetailContent(props: CasePageProps) {
  const { language, t } = useNativeUi();
  const bar: { name: string | null } = { name: null };
  const page = useCasePage(props, bar);
  return <PinnedHeaderScreen screenName={bar.name ?? t('Issue')} language={language}>{page}</PinnedHeaderScreen>;
}

function useCasePage({ ended, wordsErased, refused, onRefused }: CasePageProps, bar: { name: string | null }): ReactNode {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const theme = useTheme();
  const app = useApp();
  const { dashboard, mode, session, previewHat, authorizedRoles, memberLanguage, sessionRestricted, organizationID, chapterMemberships } = app;
  const { catalogLabel, language, locale, regionalFormats, t } = useNativeUi();
  const shutOffAndLegalThreatEnabled = useMemberOrganizationSwitchRead(SHUT_OFF_AND_LEGAL_THREAT_SWITCH, false) === true;
  const whereToFileEnabled = whereToFileShown(useMemberOrganizationSwitchRead('features.rights.where_to_file', false), regionalFormats);
  const userID = session?.user.id;
  const sessionID = session?.access_token ? sessionIDFromAccessToken(session.access_token) : null;
  // #9120 (R-9204, finding 3): the person, sign-in and selection a
  // viewed_case entry is written for.
  const receiptWriter = captureSessionWriter(session);
  const selectedChapter = chapterMemberships?.find((entry) => entry.selected);
  const receiptScope = caseAccessScope({
    userID,
    sessionID,
    organizationID,
    chapterID: selectedChapter?.chapterID,
  });
  const practice = Boolean(app.sampleHat || app.storeDemo || app.sharedDemoVisit);
  const focused = useIsFocused();
  useLayoutEffect(() => { if (focused) retirePreviousMemberCaseDrafts(typeof id === 'string' ? id : null, practice); }, [focused, id, practice]);
  const memberReadsReady = mode === 'authenticated' && !sessionRestricted && resumeDraftReadsConfirmed(app);
  const caseRead = useMemo(() => ({ id, receiptScope, memberReadsReady }), [id, receiptScope, memberReadsReady]);
  const [verifiedCaseRead, setVerifiedCaseRead] = useState<typeof caseRead | null>(null);
  const liveStaffHat = mode === 'authenticated' ? explicitLiveStaffHat(authorizedRoles) : null;
  const coordinatorAccess = liveStaffHat === 'coordinator';
  const staffAccess = coordinatorAccess || liveStaffHat === 'steward';
  const dashboardItem = dashboard?.cases.find((candidate) => candidate.id === id) ?? null;
  const [loadedDetail, setDetail] = useState<MemberCaseDetail | null>(null);
  // The receipt scope `loadedDetail` was loaded under. Under a staff hat, a loaded
  // case is shown only to the scope that wrote its viewed_case entry.
  const [detailScope, setDetailScope] = useState<string | null>(null);
  const [loadingCase, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<NativeUiKey | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const renewedAt = useRef<number | null>(null);
  const retryCaseLoad = () => { renewedAt.current = null; setLoadAttempt(attempt => attempt + 1); };
  const { viewerZone, resolvedViewerZone } = useSessionViewerTimeZone(loadAttempt);
  const now = useZoneCalendarDay([(loadedDetail?.item ?? dashboardItem)?.timeZone]);
  // The record id the current `detail` was loaded for. A revalidation re-run
  // for the same id keeps that detail (and the attachment panel under it)
  // mounted; see caseDetailPresence.ts.
  const loadedID = useRef<string | null>(null);
  // Whether this page has shown the case: only then a refusal starts it over. The
  // new page asks once more by itself, and a second refusal stays where it is.
  const wasShown = useRef(false);
  // Ledger 751: automatic reads are numbered; a published reread retires the
  // automatic reads it followed. Rereads are numbered on their own, so the
  // latest-started reread that answers wins and an older answer never
  // replaces it, while a failed reread retires nothing.
  const readSequence = useRef(0);
  const retiredRead = useRef(0);
  const rereadOrder = useRef(0);
  const publishedReread = useRef(0);
  // Every read that can say whether the case is open to this person takes a
  // number as it goes out, whichever it is: the whole case, a reread, or the
  // quiet question. `open` is the newest that said yes, `heard` the newest that
  // came back at all. Answers do not arrive in that order.
  const accessReads = useRef({ sent: 0, open: 0, heard: 0 });
  // #9120: a steward or coordinator opening another member's case leaves one
  // viewed_case entry per opening, written before the case is shown, as on the
  // website. A reload of the same case on this screen (session revalidation,
  // dashboard refresh, token refresh) reuses the entry; another person, sign-in,
  // organization or chapter writes its own before the case shows (R-9204, finding 3).
  // A failed entry is retried by Try again.
  const viewEntry = useRef<{ key: string; receipt: Promise<CaseAccessOutcome> } | null>(null);
  const [updateFailure, setUpdateFailure] = useState<NativeUiKey | null>(null);
  // One Try again write for an updated_case entry at a time (finding 4).
  const updateRetry = useRef<Promise<void> | null>(null);
  const [updateRetryBusy, setUpdateRetryBusy] = useState(false);
  // #9091: a route-authorization generation. It moves forward on every
  // observed change of the route's case, receipt scope, session mode or staff
  // hat, and never moves back, so returning to earlier values (the same
  // session resuming through 'booting', a chapter switched away and back)
  // starts a new generation. A reread after a case-card write starts and
  // commits only in the generation the write's screen was drawn in, so a
  // reply that lands after any such change never puts the case back on
  // screen (R-9228).
  const authorization = JSON.stringify([typeof id === 'string' && id ? id : null, receiptScope, mode, liveStaffHat]);
  const routeAuthorization = useRef({ key: authorization, generation: 0 });
  if (routeAuthorization.current.key !== authorization) {
    routeAuthorization.current = { key: authorization, generation: routeAuthorization.current.generation + 1 };
  }
  const authorizationGeneration = routeAuthorization.current.generation;
  const [documents, setDocuments] = useState<{ generation: number; files: AttachmentChoice[] } | null>(null);
  const shareDocuments = useMemo(() => (files: AttachmentChoice[] | null) => {
    setDocuments(files ? { generation: authorizationGeneration, files } : null);
  }, [authorizationGeneration]);
  // #14158: a change to the case, above all another Steward on it, can end an open offer: the handoff card reads again.
  const [caseWrites, setCaseWrites] = useState(0);
  const continuations = useRequestGeneration('case-route');
  // The section on screen belongs to the case, the receipt scope (person,
  // sign-in, organization, chapter) and the hat, as they read once the session
  // is settled: signed in, with the provider's reads back. A session
  // revalidation passes through 'booting', and a token refresh redraws the
  // screen signed in before its memberships return; both keep the section, the
  // row of sections and the open access notice, as they keep the attachment
  // panel, so a member who picked a file under Evidence returns to Evidence. A
  // settled change of any of them opens the first section. A reread and a
  // resized pane change none of these.
  const sectionScope = JSON.stringify([typeof id === 'string' && id ? id : null, receiptScope, liveStaffHat]);
  const sectionsSettled = mode !== 'booting' && resumeDraftReadsConfirmed(app);
  // The case's forms (notes, contacts, deadlines, reports) all wait on one check.
  // The member's own words outlive a refused staff read, so on their own case
  // that refusal is said too (#16279).
  const ownForms = useSavedWorkFailure('member-chapter'), staffForms = useSavedWorkFailure('organization');
  const sections = useRef<{ key: string; epoch: number; row: { staffView: boolean; lastOffered: boolean } | null }>({ key: sectionScope, epoch: 0, row: null });
  if (sectionsSettled && sections.current.key !== sectionScope) {
    sections.current = { key: sectionScope, epoch: sections.current.epoch + 1, row: null };
  }
  const sectionEpoch = sections.current.epoch;
  const [chosenSection, setChosenSection] = useState<{ epoch: number; slot: CaseTabSlot } | null>(null);
  // M2A: the full access notice opens in the shared sheet and closes with its scope.
  const [privacySheet, setPrivacySheet] = useState<number | null>(null);
  const privacyOpener = useRef<NativeView>(null);
  const [packetFailure, setPacketFailure] = useState<string | null>(null);
  const knownRights = useRef<{ canWrite: boolean; assignedOnly: boolean; hat: typeof liveStaffHat } | null>(null);
  const [topicShown, setTopicShown] = useState(false);
  // #9091: the steward hat's case tools appear only on a case assigned to them.
  // The assignment is read again in every authorization generation, and an
  // answer from an earlier generation is dropped.
  const stewardAssignment = useAssignedStewardCase(
    liveStaffHat === 'steward' && typeof id === 'string' && id ? id : null,
    liveStaffHat === 'steward' ? userID ?? null : null,
    authorizationGeneration,
  );
  // #15869: the cards' open parts and picked choices are kept for as long as the section is. They
  // go with the drafts when a Steward's case turns out to be somebody else's now.
  // Only an answer about a case that is read counts: while the sign-in is checked there is none.
  const [hold, setHold] = useState({ assigned: false, lost: 0 });
  const holds = liveStaffHat === 'steward' && loadedDetail && loadedDetail.item.ownerID !== userID ? stewardAssignment.assignment : null;
  if (holds === 'assigned' && !hold.assigned) setHold({ ...hold, assigned: true });
  if (holds === 'unassigned' && hold.assigned) setHold({ assigned: false, lost: hold.lost + 1 });
  const openParts = useCasePageMemory(`${sectionEpoch} ${hold.lost}`);

  // Whom a read of the case asks for. `staff`: whoever the server lets read it. Otherwise
  // only the person's own case, which finds nobody else's. `as`: the place and the staff
  // role, null while the app is still reading them; that changes no request on its way.
  const asked: CaseAsked = { staff: staffAccess, as: mode === 'authenticated' && resumeDraftReadsConfirmed(app) ? JSON.stringify([receiptScope, liveStaffHat]) : null };
  const page = useRef<{ open: boolean; own: boolean; as: string | null }>({ open: false, own: false, as: null });
  page.current.as = asked.as;
  if (loadedDetail) page.current.own = loadedDetail.item.ownerID === userID;
  useEffect(() => {
    const here = page.current;
    here.open = true;
    return () => { here.open = false; };
  }, []);
  // Every no to the case on screen ends here, whenever it comes: a no still counts when
  // Try again, a newer read, a check of the sign-in or the end of the wait overtook its
  // question. The page is one case and one sign-in, or it would have started over. A
  // refusal is always one. "No such row" is one unless somebody else's case was asked for
  // as if it were the person's own, as happens while the app does not know the roles yet.
  function hearNo(number: number, of: CaseAsked, refused: { why: NativeUiKey } | null, overtaken: boolean): void {
    const here = page.current;
    if (!here.open || !wasShown.current) return;
    if (refused || of.staff || here.own || (of.as !== null && (here.as ?? of.as) === of.as)) hearAccess(number, refused ?? { why: null });
    else if (!overtaken) hearAccess(number, 'lost');
  }
  // The app's own check of this one sign-in, the same as on the return to the app: it
  // renews it, or ends it, and does nothing when another one is in its place. The
  // case is read again after it, as after every check.
  function renewSignIn(number: number): void {
    hearAccess(number, 'lost');
    if (renewedAt.current !== null && Math.abs(Date.now() - renewedAt.current) < RENEW_AGAIN_MS) return;
    const now = Date.now();
    renewedAt.current = now;
    // Declined (a sign-out is under way, say): no check ran, so the next 401 may ask again.
    void app.retrySessionAuthentication().then((ran) => { if (!ran && renewedAt.current === now) renewedAt.current = null; });
  }

  function sendAccessRead(): number { accessReads.current.sent += 1; return accessReads.current.sent; }
  function hearAccess(number: number, answer: 'open' | 'lost' | { why: NativeUiKey | null }): void {
    const known = accessReads.current;
    const newest = number > known.heard;
    known.heard = Math.max(known.heard, number);
    if (answer === 'open') {
      known.open = Math.max(known.open, number);
      if (newest) setLoadError((said) => (said === UNCHECKED ? null : said));
    } else if (answer === 'lost') {
      if (newest) setLoadError(UNCHECKED);
    } else if (number < known.open) {
      // Two reads crossed, and nobody can tell which the server answered last. The
      // no neither takes a good case away nor is forgotten: it is asked once more.
      checkAccess();
    } else onRefused(answer.why);
  }

  useEffect(() => {
    let active = true;
    // Ledger 751: each automatic read takes a number; only the newest one that
    // no published reread has retired may set the case or its load error.
    const sequence = ++readSequence.current;
    const current = () => active && readSequence.current === sequence && retiredRead.current < sequence;
    const nextID = typeof id === 'string' && id ? id : null;
    // Finding 3: under a staff hat a loaded case belongs to the scope that
    // wrote its entry; another scope loads it again and writes its own.
    if (staffAccess && mode === 'authenticated' && detailScope !== receiptScope) loadedID.current = null;
    const keepLoaded = !shouldClearLoadedCaseDetail({ mode, loadedID: loadedID.current, nextID });
    if (!keepLoaded) {
      loadedID.current = null;
      setDetail(null);
      setLoading(true);
    }
    setLoadError(null);
    if (!id) {
      setLoading(false);
      return () => { active = false; };
    }
    // Session revalidation in progress: keep whatever is loaded on screen
    // (the root privacy cover hides it) and reload once authenticated again.
    if (mode === 'booting') return () => { active = false; };
    if (mode === 'preview') {
      const fictional = previewHat ? previewCaseDetail(id, previewHat) : null;
      setDetail(fictional);
      loadedID.current = fictional ? id : null;
      setLoading(false);
      return () => { active = false; };
    }
    if (mode !== 'authenticated' || !userID) {
      return () => { active = false; };
    }
    if (!keepLoaded) setLoading(true);
    const number = sendAccessRead();
    void loadCaseDetail(userID, id, staffAccess).then(async (nextDetail) => {
      if (!current()) { if (!nextDetail) hearNo(number, asked, null, true); return; }
      if (!nextDetail && wasShown.current) { hearNo(number, asked, null, false); return; }
      if (nextDetail) hearAccess(number, 'open');
      if (nextDetail && staffAccess) {
        const key = JSON.stringify([receiptScope, id]);
        if (viewEntry.current?.key !== key) {
          viewEntry.current = {
            key,
            receipt: recordCaseAccess(receiptWriter, 'viewed_case', { caseID: id, subjectUserID: nextDetail.item.ownerID, actorUserID: userID, organizationID }),
          };
        }
        const entry = viewEntry.current;
        const receipt = await entry.receipt;
        if (receipt !== 'recorded' && viewEntry.current === entry) viewEntry.current = null;
        if (!current()) return;
        if (receipt !== 'recorded') {
          setDetail(null);
          setDetailScope(null);
          loadedID.current = null;
          setLoadError(CASE_ACCESS_FAILURE_COPY.viewed_case[receipt]);
          if (wasShown.current) onRefused(CASE_ACCESS_FAILURE_COPY.viewed_case[receipt]);
          return;
        }
      }
      setDetail((current) => keepMemberName(current, nextDetail));
      setVerifiedCaseRead(caseRead.memberReadsReady && nextDetail?.item.ownerID === userID ? caseRead : null);
      setDetailScope(nextDetail ? receiptScope : null);
      loadedID.current = nextDetail ? id : null;
      if (nextDetail) wasShown.current = true;
    }).catch((error: unknown) => {
      if (!current()) { if (closesCase(error)) hearNo(number, asked, { why: caseDetailLoadError(error) }, true); return; }
      setVerifiedCaseRead(null);
      if (wasShown.current && closesCase(error)) hearNo(number, asked, { why: caseDetailLoadError(error) }, false);
      else if (loadedID.current && signInRanOut(error)) renewSignIn(number);
      else if (loadedID.current && !isCasePart(error)) hearAccess(number, 'lost');
      else setLoadError(caseDetailLoadError(error));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
    // A dashboard refresh that replaces this case's row reloads the detail, so
    // a retained route never keeps a stale status, deadline or timeline.
    // detailScope is read only to notice a change of scope; receiptScope
    // carries that change into this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseRead, coordinatorAccess, dashboardItem, id, liveStaffHat, loadAttempt, mode, organizationID, previewHat, receiptScope, staffAccess, userID]);

  useEffect(() => {
    updateRetry.current = null; setUpdateRetryBusy(false); setUpdateFailure(null);
    return () => { updateRetry.current = null; };
  }, [id, receiptScope]);

  // A case loaded under another scope is not shown, from the first render
  // after the change, until this scope's own entry is written (finding 3).
  // A session revalidation ('booting') keeps it, as caseDetailPresence says.
  const scopeCurrent = !staffAccess || mode === 'booting' || detailScope === receiptScope;
  const detail = scopeCurrent ? loadedDetail : null;
  const reading = loadingCase || (loadedDetail !== null && !scopeCurrent);
  // A page that started over says why at once, also while the case is read again.
  const startedOver = ended || refused !== null;
  const loading = reading && !startedOver;
  // Why it started over stands there until the new read says something else.
  const whyNot = loadError ?? (reading ? refused?.reason : null) ?? null;

  // #9091: a write from a case card rereads the case and answers the reread
  // detail, or null when it failed or was dropped, so the card never claims a
  // saved row is on screen when the screen still shows the old case.
  // A reread belongs to the scope whose viewed_case entry the
  // shown case already carries (#9120) and to the authorization generation it
  // was started in; when either changed it is dropped.
  const rereadCase = async (sayUnchecked = false): Promise<MemberCaseDetail | null> => {
    const ticket = continuations.capture();
    if (!ticket.isCurrent()) return null;
    const started = authorizationGeneration;
    const requested = typeof id === 'string' && id ? id : null;
    if (routeAuthorization.current.generation !== started || !requested || !userID || mode !== 'authenticated' || (staffAccess && detailScope !== receiptScope)) return null;
    // The automatic read this reread follows; a newer one started meanwhile wins.
    const following = readSequence.current;
    const order = ++rereadOrder.current;
    const number = sendAccessRead();
    const stillAsked = () => ticket.isCurrent() && routeAuthorization.current.generation === started
      && readSequence.current === following && order >= publishedReread.current;
    const read = loadCaseDetail(userID, requested, staffAccess);
    const refused = (error: unknown, overtaken: boolean) => hearNo(number, asked, { why: caseDetailLoadError(error) }, overtaken);
    try {
      // Ledger 751: a reread that never answers ends at the read deadline, so
      // the card's Try again is released instead of held until the screen closes.
      const nextDetail = await withReadDeadline(read);
      if (!nextDetail) { hearNo(number, asked, null, !stillAsked()); return null; } // nobody's to see any more, or not this person's
      if (!stillAsked()) return null;
      hearAccess(number, 'open');
      retiredRead.current = following;
      publishedReread.current = order;
      setDetail((current) => keepMemberName(current, nextDetail));
      setVerifiedCaseRead(caseRead.memberReadsReady && nextDetail.item.ownerID === userID ? caseRead : null);
      // The whole case was read. Only a newer question without an answer still has something to say.
      setLoadError((said) => (said === UNCHECKED && accessReads.current.heard !== number ? said : null));
      setDetailScope(receiptScope);
      loadedID.current = requested;
      return nextDetail;
    } catch (error) {
      // Nobody waits for it any more, but a no that comes later still counts.
      if (error instanceof ReadDeadlineError) void read.then((late) => { if (!late) hearNo(number, asked, null, true); }, (late: unknown) => { if (closesCase(late)) refused(late, true); });
      if (closesCase(error)) refused(error, !stillAsked());
      else if (!stillAsked()) return null;
      else if (signInRanOut(error)) renewSignIn(number);
      else if (sayUnchecked && isCasePart(error)) setLoadError(caseDetailLoadError(error));
      else if (sayUnchecked) hearAccess(number, 'lost');
      return null;
    }
  };

  // Whether the case on screen is still this person's to open: its row alone is
  // asked for, so no other part of it can answer. It is asked whenever a refused
  // reply raises a doubt (lib/accessDoubt.ts) and on return to the page, and
  // draws nothing anew while the answer is yes: typed words, open tools and a
  // card's own reason stay.
  const askAccess = async (): Promise<void> => {
    const ticket = continuations.capture();
    const started = authorizationGeneration;
    const shown = loadedID.current;
    const stillAsked = () => ticket.isCurrent() && routeAuthorization.current.generation === started && loadedID.current === shown;
    if (!shown || !userID || mode !== 'authenticated' || !stillAsked()) return;
    const number = sendAccessRead();
    const question = caseIsOpen(userID, shown, staffAccess);
    const answered = (open: boolean) => {
      if (!open) hearNo(number, asked, null, !stillAsked());
      else if (stillAsked()) hearAccess(number, 'open');
    };
    const refused = (error: unknown) => hearNo(number, asked, { why: caseDetailLoadError(error) }, !stillAsked());
    try {
      answered(await withReadDeadline(question));
    } catch (error) {
      if (isAuthoritativeReadRefusal(error)) refused(error);
      else if (stillAsked() && signInRanOut(error)) renewSignIn(number);
      else if (stillAsked()) hearAccess(number, 'lost');
      // The page stopped waiting and says that it could not check. What the row says
      // later still counts, in the order above: a no takes the case away, a yes draws
      // nothing. A sign-in that ran out says neither.
      if (error instanceof ReadDeadlineError) {
        void question.then(answered,
          (late: unknown) => { if (isAuthoritativeReadRefusal(late)) refused(late); });
      }
    }
  };
  const newestAsk = useRef(askAccess);
  useLayoutEffect(() => { newestAsk.current = askAccess; });
  // Several refusals at the same moment are one doubt.
  const doubted = useRef(false);
  const checkAccess = useCallback(() => {
    if (doubted.current) return;
    doubted.current = true;
    void Promise.resolve().then(() => { doubted.current = false; return newestAsk.current(); });
  }, []);
  useEffect(() => onAccessDoubted(checkAccess), [checkAccess]);
  // Access can end while another page is in front, and nothing else asks then.
  const wasAway = useRef(false);
  useEffect(() => {
    if (focused && wasAway.current) checkAccess();
    wasAway.current = !focused;
  }, [focused, checkAccess]);

  // The pinned bar names the record before it offers the way back, so the
  // case's own name has to reach the route that renders the bar.
  // Record 12874, area 12 (with #12780): the bar shows the subject; the person
  // after the title's first " · " gets its own line under it.
  const fullCaseName = detail?.item.title ?? (startedOver ? null : dashboardItem?.title) ?? null;
  const caseName = fullCaseName === null ? null : titleAndTail(fullCaseName).subject;
  bar.name = caseName;

  if (mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  const item = detail?.item ?? (mode === 'preview' ? dashboardItem : null);
  const formsFailure = mode === 'authenticated' && (item?.ownerID === userID ? ownForms : staffForms);
  // A case held back for a new scope reads as loading until its entry is written.
  const presence = caseDetailPresence({ mode, loading, hasItem: item !== null });
  const erasedCard = wordsErased ? <Card><Notice fitWords accessibilityRole="alert">{chapterBudgetCopy(language).discardBody}</Notice></Card> : null;
  if (presence === 'loading') return <Screen><StateMessage loading title={t('Loading issue')} body={t('Opening your issue.')} /></Screen>;
  if (!item) {
    return (
      <Screen>
        <StateMessage
          title={t('Issue not available')}
          body={ended ? [t('Your issue access changed. Reopen the issue and try again.'), whyNot && t(whyNot)].filter(Boolean).join(' ') : t(whyNot ?? (mode === 'authenticated' && authorizedRoles.includes('advisor')
            // #14655: an Advisor counts restricted cases and never opens them. #14811: keyed
            // on the held roles, as on the website, and it does not claim this case is restricted.
            ? 'An Advisor cannot open this issue here. Restricted issues are counted on the Advisor desk only, never opened. This record may also have moved, or your access may have changed.'
            : 'This record may have moved, or your access may have changed.'))}
          action={loadError || startedOver ? <Button label={t('Try again')} busy={startedOver && reading} onPress={retryCaseLoad} /> : null}
        />
        {erasedCard}
      </Screen>
    );
  }
  // A reopened case keeps its earlier outcome row; only a resolved case shows it.
  const shownOutcome = shownCaseOutcome(item.status, detail?.outcome);
  // #9120: every staff change to another member's case leaves an updated_case
  // entry after it succeeds, and the screen says so when it could not.
  const recordCaseUpdate = staffAccess && userID ? async () => {
    setCaseWrites((value) => value + 1);
    const ticket = continuations.capture();
    const receipt = await recordCaseAccess(receiptWriter, 'updated_case', { caseID: item.id, subjectUserID: item.ownerID, actorUserID: userID, organizationID });
    if (ticket.isCurrent() && routeAuthorization.current.generation === authorizationGeneration && loadedID.current === item.id) {
      setUpdateFailure(receipt === 'recorded' ? null : CASE_ACCESS_FAILURE_COPY.updated_case[receipt]);
    }
  } : undefined;
  // Two presses before the first write answers send one write (finding 4).
  const retryCaseUpdate = recordCaseUpdate ? () => {
    if (updateRetry.current) return;
    setUpdateRetryBusy(true);
    const retry = recordCaseUpdate().finally(() => {
      if (updateRetry.current !== retry) return;
      updateRetry.current = null;
      setUpdateRetryBusy(false);
    });
    updateRetry.current = retry;
  } : undefined;
  // #9091: a write from a case card leaves an updated_case entry in the
  // member's access history (#9120), then the case is read again, as the
  // website's case dialogs do through onChanged -> recordUpdate -> reload.
  // It answers the reread case, or null when the reread failed or was dropped,
  // so a card claims only what the reread shows.
  const afterCaseWrite = async (): Promise<MemberCaseDetail | null> => {
    if (recordCaseUpdate) await recordCaseUpdate();
    return rereadCase();
  };
  // Every Refresh is read-only, even after a successful write's reread
  // failed. The receipt belongs only to the acknowledged write.
  const refreshCase = (): Promise<MemberCaseDetail | null> => rereadCase(true);
  const refreshNote = async (noteID: string | null): Promise<StewardNoteReread> => {
    const reread = await rereadCase();
    if (!reread) return 'stale';
    return noteID && reread.updates.some((update) => update.id === noteID) ? 'shown' : 'saved';
  };
  const afterNoteSaved = async (noteID: string | null): Promise<StewardNoteReread> => {
    if (recordCaseUpdate) await recordCaseUpdate();
    return refreshNote(noteID);
  };
  // After a note's answer was lost: is a new note with these words in the
  // timeline by now? The notes on screen before it was sent are not it.
  const noteFinder: CaseNoteFinder = {
    known: () => detail?.updates.map((update) => update.id) ?? [],
    find: async (body, known) => {
      const reread = await rereadCase();
      const saved = reread?.updates.find((update) => !known.includes(update.id) && update.body.trim() === body.trim());
      return saved ? { noteID: saved.id } : reread ? 'absent' : 'unread';
    },
  };
  // The steward's tools stay off the steward's own case: the website's
  // caseload leaves those out.
  const canCheckStewardTools = liveStaffHat === 'steward' && item.ownerID !== userID && detail !== null;
  const { assignment, retry } = stewardAssignment;
  const stewardTools = canCheckStewardTools && assignment === 'assigned';
  // While the sign-in is checked, and until the assignment is read again after it, the
  // documents keep the rights they were drawn with: a picked file is not dropped before
  // anybody said no (#16929). The page is covered meanwhile, and the server decides on every file.
  // An answer about the assignment counts at once, whatever else is still being read.
  // Another role picked meanwhile keeps nothing of the role before.
  const documentRights = { canWrite: item.ownerID === userID || coordinatorAccess || stewardTools, assignedOnly: stewardTools && !coordinatorAccess };
  const rightsKnown = canCheckStewardTools ? assignment === 'assigned' || assignment === 'unassigned' : asked.as !== null;
  if (rightsKnown) knownRights.current = { ...documentRights, hat: liveStaffHat };
  const shownRights = knownRights.current && (asked.as === null || knownRights.current.hat === liveStaffHat) ? knownRights.current : documentRights;
  const { type, step } = memberCaseLabels(item, catalogLabel);
  // #9529: the case's status in the reader's language, as the Work tab shows
  // it (#12024); an unfamiliar stored status is never printed as saved.
  // #12808: the same word and tone as
  // My cases and Work: Resolved green, Active blue, an unknown status grey.
  const statusKey = item.status.toLowerCase();
  const caseStatus = caseListStatus({ status: item.status });
  const calendarDate = (day: string | null, month: 'long' | 'short') => {
    const date = day ? new Date(`${day}T12:00:00Z`) : null;
    if (!date || !Number.isFinite(date.getTime())) return t('Date unavailable');
    return mobileScreenFormatter(locale, { year: 'numeric', day: 'numeric', month, timeZone: 'UTC' }, regionalFormats).format(date);
  };
  const updatedDay = zoneDay(item.updatedAt, viewerZone);
  const deadlinePassed = caseDeadlinePassed(item, now);
  const titleParts = titleAndTail(item.title, [item.reference]);
  // A steward or Grievance coordinator reading another member's case gets the
  // staff sections; the member, and anyone on their own case, gets the
  // member's. The same boundary words the access notice.
  const settledStaffView = liveStaffHat !== null && item.ownerID !== userID;
  // Safety holds the member's retaliation reports, which exist only on the
  // member's own case under a verified sign-in. Leaving the screen for a
  // moment (focus), or a reread still on its way after the scope settled,
  // takes the cards away for that moment and does not withdraw the section.
  const safetyOffered = (mode === 'authenticated' || mode === 'booting') && Boolean(userID && sessionID)
    && item.ownerID === userID && item.id === id;
  // The assignment check's failure is said above the sections, so it does not
  // make Tools a section of its own.
  const toolsOffered = mode === 'authenticated' && (coordinatorAccess || stewardTools || topicShown
    || (canCheckStewardTools && assignment === 'loading'));
  // While the session is being checked the hat and the scope read as absent.
  // The row of sections stays the one last settled, so no card changes slot
  // (and remounts) and no section is withdrawn under the privacy cover.
  if (sectionsSettled) sections.current.row = { staffView: settledStaffView, lastOffered: settledStaffView ? toolsOffered : safetyOffered };
  const staffView = sections.current.row?.staffView ?? settledStaffView;
  const tabs = caseTabs({ staffView, lastOffered: sections.current.row?.lastOffered ?? (staffView ? toolsOffered : safetyOffered) });
  const chosenSlot = chosenSection?.epoch === sectionEpoch ? chosenSection.slot : 0;
  const section = shownCaseTab(chosenSlot, tabs);
  const privacyOpen = privacySheet === sectionEpoch;
  const assignmentCards: ReactNode = (
    <>
      {/* #9098 part 2: the coordinator assigns or changes the steward here, as on the website. */}
      {mode === 'authenticated' && coordinatorAccess && detail ? <CaseStewardAssignment caseID={item.id} onSaved={afterCaseWrite} onRefresh={refreshCase} /> : null}
      {/* Each case card is keyed to the authorization generation, so a change
          of case, scope, mode or hat starts it afresh and drops anything it
          was still waiting for. */}
      {canCheckStewardTools && assignment === 'loading' ? <Card><Body muted>{t('Checking issue assignment…')}</Body></Card> : null}
      {/* #14158 (AS3): the case's own Steward offers it to another; a coordinator reads the offer and the notes. */}
      {mode === 'authenticated' && (stewardTools || coordinatorAccess) && item.ownerID !== userID && detail ? <CaseHandoffCard key={`handoff-${authorizationGeneration}`} caseID={item.id} refreshKey={caseWrites} /> : null}
    </>
  );
  const topicCard: ReactNode = (
    <>
      {mode === 'authenticated' && detail ? <CaseRowTopicCard caseID={item.id} onShown={setTopicShown} /> : null}
    </>
  );
  const stewardNoteCard: ReactNode = (
    <>
      {/* On the issue they hold, one tap for help. */}
      {stewardTools && detail && item.status !== 'resolved' ? <StewardHelpCard key={`help-${authorizationGeneration}`} caseID={item.id} reference={item.reference} /> : null}
      {/* #9091: the case's own steward adds a case note, as on the website's
          steward case dialog; the routine checks the hat, MFA and assignment.
          The card says the note is in the timeline only when the reread holds
          it (R-9228). */}
      {stewardTools && detail ? <StewardCaseNoteCard key={`note-${authorizationGeneration}`} caseID={item.id} onSaved={afterNoteSaved} onRefresh={refreshNote} finder={noteFinder} /> : null}
    </>
  );
  const contactLogCard: ReactNode = (
    <>
      {/* #14782: the case member's contact log for the case's own steward or a
          coordinator (the website's MemberContactLog, #14668); never the
          member, and never on the reader's own case. Both come from the staff
          hat worn (liveStaffHat). The server decides who may read and log. */}
      {(stewardTools || coordinatorAccess) && detail && item.ownerID && item.ownerID !== userID ? (
        <MemberContactLogCard key={`contacts-${authorizationGeneration}`} memberID={item.ownerID} caseID={item.id} caseReference={item.reference} />
      ) : null}
    </>
  );
  const coordinatorCard: ReactNode = (
    <>
      {/* #9091 part 4: the coordinator's note, contact log and later case
          deadline, as in the website's coordinator case panel. */}
      {mode === 'authenticated' && coordinatorAccess && detail ? (
        <CoordinatorCaseWritesCard key={`coordinator-${authorizationGeneration}`} caseID={item.id} chapterID={item.chapterID} currentDeadline={item.deadline} onChanged={afterCaseWrite} onRefresh={refreshCase} finder={noteFinder} staffTools={!staffView} />
      ) : null}
    </>
  );
  const wageClaimCards: ReactNode = (
    <>
      {mode === 'authenticated' && session && detail ? (
        <WageClaimDeadlinesCard
          caseID={item.id}
          caseType={item.caseType}
          session={session}
          language={memberLanguage ?? dashboard?.member.language ?? 'en'}
          onChanged={afterCaseWrite}
        />
      ) : null}
    </>
  );
  const timelineCards: ReactNode = (
    <>
      <View style={styles.timelineSection}>
        <Heading level={2}>{t('Issue timeline')}</Heading>
        <Body muted>{t('Updates posted on this issue.')}</Body>
        {detail?.updates.length ? (
          <View style={styles.timeline}>
            {detail.updates.map((update, index) => (
              <View key={update.id} style={styles.timelineRow}>
                <View style={styles.track}>
                  <View style={[styles.timelineDot, { backgroundColor: theme.primary }]} />
                  {index < detail.updates.length - 1 ? <View style={[styles.timelineLine, { backgroundColor: theme.border }]} /> : null}
                </View>
                <Card style={styles.timelineCard}>
                  <Body>{update.body}</Body>
                  {update.occurredOn && isCivilDate(update.occurredOn) ? (
                    <Body muted>{t('Note date')}: {calendarDate(update.occurredOn, 'long')}</Body>
                  ) : null}
                  <Body muted>{formatDateTime(update.createdAt, locale, regionalFormats)}</Body>
                </Card>
              </View>
            ))}
          </View>
        ) : (
          <Card style={styles.emptyCard}>
            <Ionicons name="time-outline" size={18} color={theme.mutedForeground} accessibilityElementsHidden />
            <Body muted>{t('No issue updates have been posted yet.')}</Body>
          </Card>
        )}
      </View>
    </>
  );
  const helpCards: ReactNode = (
    <>
      {mode === 'authenticated' && session && detail ? <CompassCaseHelp caseID={item.id} session={session} /> : null}
      <Card>
        <Heading level={3}>{t('Need to ask a question?')}</Heading>
        {/* #12824 (ios-admin-129, android-admin-141, android-advisor-108): under a
            staff hat the card names Messages, not "your private steward
            conversation"; the member's own wording stays. */}
        <Body muted>{liveStaffHat !== null ? t('Messages are separate from the issue timeline and do not change this issue record.') : t('Your private committee conversation is separate from the issue timeline and does not change this issue record.')}</Body>
        <Button label={t('Open messages')} variant="secondary" onPress={() => router.push({ pathname: '/messages', params: { show: 'case' } })} />
        {whereToFileEnabled ? (
          <Button
            label={WHERE_TO_FILE_OPENERS.fromCase[language]}
            variant="secondary"
            onPress={() => {
              const category = whereToFileCategoryForCase(item.caseType, item.title);
              const sourceParam = category ? `where-to-file:${category}` : 'where-to-file';
              router.push(`/feature/rights?source=${encodeURIComponent(sourceParam)}`);
            }}
          />
        ) : null}
      </Card>
    </>
  );
  return (
    <CasePageKept.Provider value={openParts}><Screen>
      <View style={styles.title}>
        <FittedText style={styles.reference} color={theme.primary}>{item.reference}</FittedText>
        <Heading>{titleParts.subject}</Heading>
        {titleParts.tail ? <Body muted>{titleParts.tail}</Body> : null}
        <View style={styles.chips}>
          <StatusPill label={t(caseStatus.key)} tone={caseStatus.tone} />
          <View style={[styles.chip, { backgroundColor: theme.muted }]}>
            <Text style={[styles.chipText, { color: theme.mutedForeground }]}>{type}</Text>
          </View>
          {/* #12808 (android-member-287, android-steward-166, android-member-288,
              ios-member-359): the date chip names itself ("Due …") and turns
              to danger once an open case's deadline has passed. With no case
              deadline there is no chip; "No deadline" contradicted the legal
              filing deadline shown below. A closed case keeps the plain
              date: it is no longer due. */}
          {item.deadline ? (deadlinePassed
            ? <StatusPill label={`${t('Deadline passed')} · ${calendarDate(item.deadline, 'short')}`} tone="danger" />
            : <View style={[styles.chip, { backgroundColor: theme.muted }]}>
              <Ionicons name="calendar-outline" size={13} color={theme.mutedForeground} accessibilityElementsHidden />
              <Text style={[styles.chipText, styles.chipDate, { color: theme.mutedForeground }]}>{statusKey === 'active' ? t('Due {date}', { date: calendarDate(item.deadline, 'short') }) : calendarDate(item.deadline, 'short')}</Text>
            </View>) : null}
        </View>
        <Body muted>{t('Updated {when}', { when: calendarDate(updatedDay, 'short') })}</Body>
      </View>
      {/* M2A: who can see the case, before any form on any section (1.4 A5, W4).
          One sentence names them; the whole notice (#14389) opens in the shared
          sheet, every sentence kept. */}
      <View style={[styles.privacy, { backgroundColor: theme.muted }]}>
        <Body muted>{staffView
          ? t("The worker, the committee member assigned to the issue and its campaign lead, the campaign leads and committee members who cover the worker, and people with the Advisor, Admin or campaign chair role in the organization can see this issue; not all of them can open its documents.")
          : t("You, the committee member assigned to your issue and its campaign lead, the campaign leads and committee members who cover you, and people with the Advisor, Admin or campaign chair role in the organization can see this issue; not all of them can open your documents.")}</Body>
        <Button label={t('See exact access details')} fitWords variant="secondary" expanded={privacyOpen} focusRef={privacyOpener} onPress={() => setPrivacySheet(sectionEpoch)} />
      </View>
      <BottomSheet open={privacyOpen} title={t('Who can see this issue')} onClose={() => setPrivacySheet(null)} returnFocusRef={privacyOpener} testID="case-privacy-sheet">
        <Body>{staffView
          ? t("In short: the worker, the committee member assigned to the issue, and the campaign leads and committee members who cover the worker. Those who cover the worker can lose that access; the exact details say when. The committee member assigned to the issue and the campaign leads who can see it can also see how it ended, and when. People with the Advisor, Admin or campaign chair role in the organization and the issue's campaign lead can see the issue's details and history, even when it is restricted (the Advisor role only while it is not restricted). If the issue is listed as overdue in the campaign overview, the campaign's Admin and campaign chair can see its reference, step and deadline, but not its title or the worker's name.")
          : t("In short: you, the committee member assigned to your issue, and the campaign leads and committee members who cover you. Those who cover you can lose that access; the exact details say when. The committee member assigned to your issue and the campaign leads who can see it can also see how it ended, and when. People with the Advisor, Admin or campaign chair role in the organization and the issue's campaign lead can see the issue's details and history, even when it is restricted (the Advisor role only while it is not restricted). If your issue is listed as overdue in the campaign overview, your campaign's Admin and campaign chair can see its reference, step and deadline, but not its title or your name.")}</Body>
        <Body>{staffView ? t("The worker, the committee member assigned to the issue and campaign leads who cover the worker can read this issue, its notes and its documents. Unless campaign leadership turns off committee access to issues, so can committee members who cover the worker: committee members who cover the worker's whole campaign, committee members of the worker's unit or campaign committee, and committee members in other campaigns of the organization whose campaign lets them see issues across the organization. Staff can see issue details without seeing whether the assigned committee member has hidden the worker's identity. If so, other committee members cannot open the issue just because they cover the worker. The committee member assigned to the issue and the campaign leads who can see it can also see how it ended, and when. People with the Advisor, Admin or campaign chair role in the organization and the issue's campaign lead can see the issue's details and history, even when it is restricted (the Advisor role only while it is not restricted). If the organization lets Guide read issue notes, they can also see the issue's three latest notes (the Advisor role only while it is not restricted). If a campaign lead restricts the issue, those committee members lose access. A campaign lead who covers the worker keeps it only as the issue's campaign lead, with the Admin or campaign chair role, or with access given to this issue. If the issue is listed as overdue in the campaign overview, the campaign's Admin and campaign chair can see its reference, step and deadline, but not its title or the worker's name. The app does not copy issue details into push notification previews.") : t("You, the committee member assigned to your issue and campaign leads who cover you can read this issue, its notes and its documents. Unless campaign leadership turns off committee access to issues, so can committee members who cover you: committee members who cover your whole campaign, committee members of your unit or campaign committee, and committee members in other campaigns of your organization whose campaign lets them see issues across the organization. Staff can see issue details without seeing whether the assigned committee member has hidden your identity. If so, other committee members cannot open the issue just because they cover you. The committee member assigned to your issue and the campaign leads who can see it can also see how it ended, and when. People with the Advisor, Admin or campaign chair role in the organization and the issue's campaign lead can see the issue's details and history, even when it is restricted (the Advisor role only while it is not restricted). If the organization lets Guide read issue notes, they can also see the issue's three latest notes (the Advisor role only while it is not restricted). If a campaign lead restricts the issue, those committee members lose access. A campaign lead who covers you keeps it only as the issue's campaign lead, with the Admin or campaign chair role, or with access given to this issue. If your issue is listed as overdue in the campaign overview, your campaign's Admin and campaign chair can see its reference, step and deadline, but not its title or your name. The app does not copy issue details into push notification previews.")}</Body>
      </BottomSheet>
      {erasedCard}
      {/* A failure shows on every section, never behind another one. */}
      {loadError ? (
        <Card>
          <Notice fitWords accessibilityRole="alert">{t(loadError)}</Notice>
          <Button label={t('Try again')} fitWords variant="secondary" onPress={retryCaseLoad} />
        </Card>
      ) : null}
      {formsFailure && !loadError ? <Card><SavedWorkWaiting failure={formsFailure} /></Card> : null}
      {updateFailure && retryCaseUpdate ? (
        <Card>
          <Notice accessibilityRole="alert">{t(updateFailure)}</Notice>
          <Button label={t('Try again')} variant="secondary" busy={updateRetryBusy} disabled={updateRetryBusy} onPress={retryCaseUpdate} />
        </Card>
      ) : null}
      {canCheckStewardTools && assignment === 'unknown' ? (
        <Card>
          <Notice accessibilityRole="alert">{t('Issue tools could not be loaded.')}</Notice>
          <Button label={t('Try again')} variant="secondary" onPress={retry} />
        </Card>
      ) : null}
      {packetFailure && section !== 2 ? (
        <Card>
          <Notice fitWords accessibilityRole="alert">{t('Packet export on the Evidence tab: {reason}', { reason: packetFailure })}</Notice>
        </Card>
      ) : null}
      <CaseSectionSwitch
        tabs={tabs}
        shown={section}
        withdrawn={sectionsSettled && section !== chosenSlot}
        t={t}
        onSelect={(slot) => {
          // A field in the section being left would keep focus, and the keyboard, while hidden.
          Keyboard.dismiss();
          void haptics.select();
          setChosenSection({ epoch: sectionEpoch, slot });
        }}
        onWithdrawn={() => setChosenSection(null)}
      />
      {/* Every section stays mounted (CaseTabPanel), and the attachment panel
          keeps the third slot under both rows of sections. */}
      <CaseTabPanel shown={section === 0} testID="case-section-0">
        <Card>
          {/* #15864: whose case it is, as the website's case window names the member. */}
          {staffView && detail?.memberName !== undefined ? <Detail label={t('Worker')} value={detail.memberName ?? t('Name not available')} /> : null}
          <Detail label={t(statusKey === 'resolved' ? 'Step when resolved' : 'Current step')} value={step} />
          {detail?.assignees ? <CaseAssignees detail={detail} assignees={detail.assignees} focused={focused} member={!staffView && statusKey === 'active'} /> : null}
        </Card>
        {/* #15864: what was written when the case was opened, as on the website. */}
        {detail?.intake ? <CaseIntakeCard key={item.id} intake={detail.intake}
/> : null}
        {shownOutcome ? <CaseOutcomeCard outcome={shownOutcome} /> : null}
        {staffView ? (
          <>
            {stewardNoteCard}
            {contactLogCard}
            {coordinatorCard}
            {helpCards}
          </>
        ) : (
          <>
          {liveStaffHat === null && shutOffAndLegalThreatEnabled && isShutOffOrLegalThreatCaseType(item.caseType) ? (
            <ShutOffResponseStepsCard
              language={memberLanguage ?? dashboard?.member.language ?? 'en'}
              onOpenMessages={() => router.push({ pathname: '/messages', params: { show: 'case' } })}
            />
          ) : null}
            {wageClaimCards}
            {/* A Grievance coordinator on their own case keeps the coordinator's cards here. */}
            {assignmentCards}
            {topicCard}
            {stewardNoteCard}
            {contactLogCard}
            {coordinatorCard}
            {helpCards}
          </>
        )}
      </CaseTabPanel>
      {focused && (mode === 'authenticated' || mode === 'booting') && detail && userID && sessionID && item.ownerID === userID && detailScope === receiptScope && item.id === id ? (
        <MemberCaseActions caseID={item.id} actorID={userID} sessionID={sessionID}
          viewerZone={resolvedViewerZone} retryClock={retryCaseLoad}
          caseVerified={memberReadsReady && caseRead === verifiedCaseRead} caseRevision={detail}
          writer={receiptWriter} clientForSession={createCapturedSessionRpcClient}
          shown={{ note: section === 1, safety: section === 3 }}
          prepareNoteRefresh={() => {
            const ticket = continuations.capture();
            const following = readSequence.current;
            const order = ++rereadOrder.current;
            return updates => {
              if (!ticket.isCurrent() || routeAuthorization.current.generation !== authorizationGeneration || loadedID.current !== item.id
                || readSequence.current !== following || order < publishedReread.current) return false;
              retiredRead.current = following;
              publishedReread.current = order;
              setDetail(current => current?.item.id === item.id ? { ...current, updates: reconcileMemberCaseUpdates(current.updates, updates) } : current);
              return true;
            };
          }} />
      ) : null}
      <CaseTabPanel shown={section === 1} testID="case-section-1">
        {timelineCards}
        {staffView ? wageClaimCards : null}
      </CaseTabPanel>
      <CaseTabPanel shown={section === 2} testID="case-section-2">
        {focused && mode === 'authenticated' && liveStaffHat === null && detail && userID
          && item.ownerID === userID && detailScope === receiptScope && item.id === id ? (
            <MemberCasePacket key={JSON.stringify([receiptScope, item.id, practice])} detail={detail} writer={receiptWriter}
              scope={{
                actorID: userID, sessionID, organizationID, caseID: item.id, practice,
                chapterID: selectedChapter?.organizationID === organizationID ? selectedChapter?.chapterID ?? null : null,
              }}
              ready={memberReadsReady && caseRead === verifiedCaseRead && !app.sessionRestrictionPending
                && !app.signOutBusy && !app.locked && !app.assuranceUnavailable}
              covered={app.privacyCovered}
              sameLogin={app.captureAccountSessionGuard(userID)} timeZone={resolvedViewerZone} madeBy={dashboard?.member.fullName}
              typeLabel={catalogLabel} onFailure={setPacketFailure} />
          ) : null}
        {attachmentPanelMounted({ mode, hasLiveDetail: detail !== null }) ? (
          <AttachmentPanel
            target={{ kind: 'case', id: item.id }}
            canWrite={shownRights.canWrite}
            ownCaseUploadsOnly={shownRights.assignedOnly}
            ownCase={Boolean(userID) && item.ownerID === userID}
            onDocuments={stewardTools || coordinatorAccess ? shareDocuments : undefined}
            onChanged={recordCaseUpdate ? () => { void recordCaseUpdate(); } : undefined}
          />
        ) : null}
        {mode === 'authenticated' && detail ? <MobileCaseAttachedPayProofSection caseID={item.id} /> : null}
      </CaseTabPanel>
      <CaseTabPanel shown={section === 3} testID="case-section-3">
        {staffView ? (
          <>
            {assignmentCards}
            {topicCard}
            {(stewardTools || coordinatorAccess) && detail ? (
              <Card><StaffCaseWorkflowTools key={`workflow-${authorizationGeneration}`} caseID={item.id} onChanged={afterCaseWrite} onRefresh={refreshCase} /></Card>
            ) : null}
            {mode === 'authenticated' && coordinatorAccess && detail ? (
              <Card><CoordinatorStaffCaseTools key={`access-${authorizationGeneration}`} caseID={item.id} onChanged={afterCaseWrite} onRefresh={refreshCase} /></Card>
            ) : null}
            {/* #15200: the case's steward sees the restriction and access controls
                disabled with the reason; changing them is a coordinator action. */}
            {mode === 'authenticated' && stewardTools && !coordinatorAccess && detail ? (
              <Card><StewardCaseAccessLimits key={`steward-access-${authorizationGeneration}`} caseID={item.id} onChanged={afterCaseWrite} onRefresh={refreshCase} /></Card>
            ) : null}
          </>
        ) : null}
      </CaseTabPanel>
    </Screen></CasePageKept.Provider>
  );
}

// #15864: the name is read beside the case. A reread of the same case whose
// name could not be read keeps the one this reader was already shown. When the
// server answers that there is none for them, because their role ended, it goes.
function keepMemberName(current: MemberCaseDetail | null, next: MemberCaseDetail | null): MemberCaseDetail | null {
  return next?.memberNameUnread && current?.memberName && current.item.id === next.item.id && current.item.ownerID === next.item.ownerID
    ? { ...next, memberName: current.memberName } : next;
}

// The outcome a coordinator recorded on this case (#7195).
function CaseOutcomeCard({ outcome }: { outcome: NonNullable<MemberCaseDetail['outcome']> }) {
  const { language, locale, regionalFormats } = useNativeUi();
  return (
    <Card>
      <Heading level={2}>{caseOutcomeTitle(language)}</Heading>
      <Detail label={caseOutcomeRecordedLine(formatDateTime(outcome.updated_at || outcome.recorded_at, locale, regionalFormats), language)} value={caseOutcomeLabel(outcome.outcome, language)} />
      <Body>{outcome.summary}</Body>
    </Card>
  );
}

// #14158 (AS1): at every step, the person working the case reads the contract
// clause on it and the date it runs to next. A closed case has none next.
function CaseAssignees({ detail, assignees, focused, member }: { detail: MemberCaseDetail; assignees: NonNullable<MemberCaseDetail['assignees']>; focused: boolean; member: boolean }) {
  const { t, language } = useNativeUi();
  const { steward, coordinator } = assignees;
  const nobody = steward === '' && coordinator === '';
  const active = useAppActive();
  const readers = useMyCaseReaders(member && nobody && focused && active, detail.item.id, detail);
  const names = [
    steward && t('Committee {name}', { name: steward }),
    coordinator && t('Campaign lead {name}', { name: coordinator }),
  ].filter(Boolean).join(' · ');
  return (
    <>
      <Detail label={t('On this issue')} value={names || (nobody
        ? readers?.state === 'open' ? caseReadersText(language)('caseReaders.open') : t('Nobody yet')
        : t('Name not available'))} />
      {member && nobody ? <CaseReaderUnassigned answer={readers} /> : null}
      {member && steward ? <Body muted>{t('{name} is the committee member for this issue now. If that changes, the notes and documents stay on the issue, and your new committee member can read them.', { name: steward })}</Body> : null}
    </>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return <View style={styles.detail}><Text style={[styles.label, { color: theme.mutedForeground }]}>{label}</Text><FittedText style={styles.value} color={theme.foreground}>{value}</FittedText></View>;
}

// Record 14768: through the shared formatter, so Spanish puts the day first on
// every date of this screen, as its header does.
function formatDateTime(value: string, locale: string | undefined, regionalFormats: OrganizationRegionalFormats | null | undefined) {
  return mobileScreenFormatter(locale, { month: 'short', day: 'numeric', year: 'numeric' }, regionalFormats).format(new Date(value));
}

const styles = StyleSheet.create({
  title: { gap: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  chip: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%', borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 4 },
  chipText: { flexShrink: 1, fontSize: 12, lineHeight: 16, ...typeface.controlStrong, textTransform: 'capitalize' },
  // Record 14768: a date reads as a sentence, so Spanish keeps "Vence el 20 dic 2026".
  chipDate: { textTransform: 'none' },
  emptyCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  reference: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong, letterSpacing: 0.5 },
  detail: { gap: spacing.xs, paddingVertical: spacing.sm },
  label: { fontSize: 13, lineHeight: 18, ...typeface.control },
  value: { fontSize: 17, lineHeight: 23, ...typeface.controlStrong },
  timelineSection: { gap: spacing.md },
  timeline: { gap: 0 },
  timelineRow: { flexDirection: 'row', alignItems: 'stretch', gap: spacing.md },
  track: { width: 18, alignItems: 'center' },
  timelineDot: { width: 12, height: 12, borderRadius: 6, marginTop: spacing.lg },
  timelineLine: { width: 2, flex: 1, minHeight: spacing.xxl },
  timelineCard: { flex: 1, marginBottom: spacing.md },
  privacy: { borderRadius: radii.md, padding: spacing.lg, gap: spacing.sm },
});
