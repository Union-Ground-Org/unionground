import { MemberFileOpeningError } from '../../../../src/lib/memberFileOpening.js';
import { staffCaseCopy } from './staffCaseIntakeCopy';
import { useStaffCaseAccess } from './useStaffCaseAccess';
import { approveAndOpenStaffForm, isReviewableCaseForm } from '../services/staffCaseIntake';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { inReaderLanguage } from '../../../../src/lib/bilingualContent.js';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { SavedWorkWaiting } from '../components/SavedWorkCheckFailed';
import { defineRetainedSurface, useRetainedDraft, type Held } from '../lib/retainedDraft';
import { useClosedSheetWords } from '../lib/closedSheetWords';
import { newOperationID } from '../lib/conversationNamedItems';
import { useBusinessOperation } from '../lib/useBusinessWriter';
import { BUSINESS_SAVED_STALE, checkBusinessContinuation, settleBusinessWrite } from '../lib/businessWriteContinuation';
import { useBusinessRequests, useBusinessWriter, useBusinessState, useBusinessRequestOwner } from '../lib/useBusinessWriter';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../components/Text';

import { CaseRowOpens, CaseRowPressable } from '../components/CaseRowPressable';
import { Body, Button, ButtonRow, Card, Heading, Screen, StateMessage, StatusPill } from '../components/ui';
import { CASE_ROW_ACCESSIBILITY_HINT } from '../lib/caseRowLine';
import { FEATURE_TITLES, type FeatureKey } from '../lib/featureCatalog';
import { shownTemplateVersion } from '../lib/formTemplateScope';
import { chapterMembershipRoleGrants, explicitLiveStaffHat, staffAuthorityScopeKey } from '../lib/hatFunctions';
import { isReadRefusal } from '../lib/readRefusal';
import { lookForSaved } from '../lib/unansweredWrite';
import { readSheetWords, resumeDraftReadsFailed, subscribeResumeDrafts, useRetainedDraftKey } from '../lib/resumeDraftHolder';
import { businessRpcProvenance } from '../services/businessWriters';
import type { NativeUiKey, NativeUiText } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { formatZoneInstant, groupTimeZone } from '../../../../src/lib/zoneTime.js';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { zoneForGroup } from '../../../../src/lib/groupTimeZoneModel.js';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { deviceCalendarDay, parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { haptics } from '../services/haptics';
import {
  loadStewardBroadcasts,
  loadStewardCaseload,
  loadStewardFormsForReview,
  loadStewardRequests,
  loadStewardRequestStatus,
  reviewStewardForm,
  StewardFormChangedError,
  StewardFormReturnBlockedError,
  triageStewardRequest,
  sendStewardRequestMessage,
  stewardRequestMessageOutcome,
  type StewardBroadcastCursor,
  type StewardBroadcastRow,
  type StewardCaseloadCase,
  type StewardCaseloadCursor,
  type StewardFormCursor,
  type StewardFormReviewRow,
  type StewardListPage,
  type StewardRequestCursor,
  type StewardRequestRow,
} from '../services/stewardDeskSections';
import {
  formatFormMoment,
  formatFormSubmittedAt,
  loadStewardFormReviewDetail,
  stewardFormApprovalBlock,
  stewardFormSignatureLines,
  type StewardFormAnswerLine,
  type StewardFormApprovalExpectation,
  type StewardFormReviewDetail,
} from '../services/stewardFormReview';
import { NoticeComposer } from './NoticeComposer';
import { StewardWorkloadSection } from './StewardWorkloadSection';
import { workplaceIssueWords } from '../lib/workplaceIssuesCopy';
import { StewardEmailIntakeSection } from './StewardEmailIntakeSection';
import { CaseHandoffOffersCard, StewardOwnLoad } from './CaseHandoffCard';
import { StewardAwayCard } from './StewardAwayCard';
import { alertForRequest } from '../../../../src/features/memberSupport/openStewardAlerts.js';
import { OpenStewardAlertButton, RequestAlertMark, StewardAlertsAboveRequests, useStewardAlerts } from './StewardAlerts';
import { StewardOpenReports } from './StewardOpenReports';
import { MobileStewardSharedPayProofSection } from './PayAndProofSharedSections';
import { stewardFormName, stewardFormReviewNames, stewardRequestActionName, stewardRequestTargets } from './stewardRowActionNames';
import { rightsCategoryLabel } from '../lib/rightsLessonLanguage';
import { useApp } from '../state/AppProvider';
import { neutralCaseLine } from '../lib/caseStepLabels';
import { SHUT_OFF_AND_LEGAL_THREAT_SWITCH } from '../../../../src/lib/caseTypes.js';
import { useZoneCalendarDay } from '../lib/useZoneCalendarDay';
import { useMemberOrganizationSwitchRead } from '../services/memberSwitches';
import { useOrganizationCaseTypes } from '../services/organizationCaseTypes';
import { STEWARD_DESK_STATUS_TONES, toneFrom } from '../lib/featureStatusTones';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

import { typeface } from '../theme/typeface';
// Record 12808 (ios-steward-062, ios-steward-432, android-steward-018): status
// shows as a pill on its tone, not small grey bold text.
const STATUS_LABEL: Partial<Record<string, NativeUiKey>> = {
  requested: 'Requested',
  acknowledged: 'Acknowledged',
  closed: 'Closed',
  submitted: 'Submitted',
  in_review: 'In review',
  active: 'Active',
  resolved: 'Resolved',
};

// A status the app does not know is never printed as stored (#9529), in
// either language.
function statusLabel(status: string, t: NativeUiText): string {
  const label = Object.hasOwn(STATUS_LABEL, status) ? STATUS_LABEL[status] : undefined;
  return t(label ?? 'Unknown status');
}

function isQueueReadRefusal(error: unknown): boolean {
  const status = businessRpcProvenance(error)?.httpStatus;
  return isReadRefusal(error) || status === 401 || status === 403;
}

export function useDeskScope(): { key: string; userID: string; chapterID: string; role: string | null } {
  const app = useApp();
  const { dashboard, chosenStaffRole, authorizedRoles, chapterMemberships } = app;
  const owner = useBusinessRequestOwner();
  const userID = dashboard?.member.id ?? '';
  const chapterID = (chapterMemberships ?? []).find((entry) => entry.selected)?.chapterID ?? '';
  // A single-role account has no chosen hat (no choice was offered), so its
  // sole server-confirmed role is the desk role.
  const role = chosenStaffRole ?? explicitLiveStaffHat(authorizedRoles);
  const key = staffAuthorityScopeKey(app, [
    chapterMembershipRoleGrants(app),
    userID,
    role,
    owner.workspace ?? null,
  ]);
  return { key, userID, chapterID, role };
}

function appendRows<T extends { id: string }>(current: T[], next: T[]): T[] {
  const seen = new Set(current.map((row) => row.id));
  const added = next.filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
  return added.length === 0 ? current : [...current, ...added];
}

// Match the website Steward desk's bounded page walk (src/views/StewardView.jsx)
// so revalidating an open form past page one cannot walk indefinitely.
const MAX_REVALIDATE_PAGES = 20;

function useStewardQueue<T extends { id: string }, C>(
  scopeKey: string,
  reload: number,
  fallback: string,
  loadPage: (cursor: C | null) => Promise<StewardListPage<T, C>>,
  retainID: string | null = null,
) {
  const app = useApp();
  const writer = useBusinessWriter();
  const providerReadRefused = useSyncExternalStore(
    subscribeResumeDrafts,
    () => resumeDraftReadsFailed() === 'refused',
    () => false,
  );
  const effectiveScope = `${scopeKey}|${providerReadRefused ? 'refused' : 'open'}`;
  const requests = useBusinessRequests(writer, effectiveScope);
  const generation = useRef(0);
  const cursorRef = useRef<C | null>(null);
  const loadingMoreRef = useRef(false);
  // The row a conflict re-read must reach, while that re-read has failed:
  // the footer's Try again runs the re-read again instead of a page that
  // may not exist.
  const failedRefreshRef = useRef<string | null>(null);
  const [rowsState, setRowsState] = useState<{ scope: string; value: T[] } | null>(null);
  const [totalState, setTotalState] = useState<{ scope: string; value: number } | null>(null);
  const [nextCursorState, setNextCursorState] = useState<{ scope: string; value: C } | null>(null);
  const [errorState, setErrorState] = useState<{ scope: string; value: string } | null>(null);
  const [refusedState, setRefusedState] = useState<{ scope: string; value: boolean }>({ scope: effectiveScope, value: false });
  const [loadingMore, setLoadingMore] = useState(false);
  const [revision, setRevision] = useState(0);

  const rows = !providerReadRefused && rowsState?.scope === effectiveScope ? rowsState.value : null;
  const total = !providerReadRefused && totalState?.scope === effectiveScope ? totalState.value : null;
  const nextCursor = !providerReadRefused && nextCursorState?.scope === effectiveScope ? nextCursorState.value : null;
  const error = providerReadRefused
    ? fallback
    : errorState?.scope === effectiveScope ? errorState.value : null;
  const refused = providerReadRefused || (refusedState.scope === effectiveScope && refusedState.value);
  const rowsRef = useRef<T[] | null>(null);
  rowsRef.current = rows;

  const setRows = useCallback((next: T[] | null | ((current: T[] | null) => T[] | null)) => {
    setRowsState((current) => {
      const previous = current?.scope === effectiveScope ? current.value : null;
      const value = typeof next === 'function' ? next(previous) : next;
      return value === null ? null : { scope: effectiveScope, value };
    });
  }, [effectiveScope]);
  const setTotal = useCallback((next: number | null) => {
    setTotalState(next === null ? null : { scope: effectiveScope, value: next });
  }, [effectiveScope]);
  const setNextCursor = useCallback((next: C | null) => {
    setNextCursorState(next === null ? null : { scope: effectiveScope, value: next });
  }, [effectiveScope]);
  const setError = useCallback((next: string | null) => {
    setErrorState(next === null ? null : { scope: effectiveScope, value: next });
  }, [effectiveScope]);

  const retainIDRef = useRef<string | null>(retainID);
  retainIDRef.current = retainID;

  const loadPageRef = useRef(loadPage);
  loadPageRef.current = async (cursor) => {
    const ticket = generation.current;
    try {
      const page = await loadPage(cursor);
      if (generation.current === ticket) setRefusedState({ scope: effectiveScope, value: false });
      return page;
    } catch (reason: unknown) {
      if (generation.current === ticket && isQueueReadRefusal(reason)) {
        cursorRef.current = null;
        failedRefreshRef.current = null;
        setRefusedState({ scope: effectiveScope, value: true });
        setRows(null);
        setTotal(null);
        setNextCursor(null);
      }
      throw reason;
    }
  };

  useEffect(() => {
    const owner = requests.capture();
    const ticket = generation.current + 1;
    generation.current = ticket;
    cursorRef.current = null;
    loadingMoreRef.current = false;
    failedRefreshRef.current = null;
    setRows(null);
    setTotal(null);
    setNextCursor(null);
    setError(null);
    setLoadingMore(false);
    if (providerReadRefused) {
      setError(fallback);
      return;
    }
    const keepID = retainIDRef.current ?? '';
    void (async () => {
      let cursor: C | null = null;
      let collected: T[] = [];
      let pageTotal: number | null = null;
      let first = true;
      let pages = 0;
      const seenCursors = new Set<string>();
      do {
        const page = await loadPageRef.current(cursor);
        if (generation.current !== ticket || !owner.isCurrent()) return;
        collected = appendRows(collected, page.rows);
        if (first || page.total !== null) pageTotal = page.total;
        first = false;
        pages += 1;
        const next = page.nextCursor;
        if (!next) {
          cursor = null;
          break;
        }
        const cursorKey = JSON.stringify(next);
        if (seenCursors.has(cursorKey)) {
          cursor = null;
          break;
        }
        seenCursors.add(cursorKey);
        cursor = next;
      } while (
        keepID !== ''
        && pages < MAX_REVALIDATE_PAGES
        && !collected.some((row) => row.id === keepID)
      );
      cursorRef.current = cursor;
      setRows(collected);
      setTotal(pageTotal);
      setNextCursor(cursor);
    })().catch((reason: unknown) => {
      if (generation.current !== ticket || !owner.isCurrent()) return;
      setError(isQueueReadRefusal(reason) ? fallback : reason instanceof Error ? reason.message : fallback);
    });
  }, [effectiveScope, fallback, providerReadRefused, reload, requests, setError, setNextCursor, setRows, setTotal]);

  const loadMore = useCallback(async () => {
    const owner = requests.capture();
    if (!owner.isCurrent() || providerReadRefused) return;
    if (failedRefreshRef.current !== null) {
      await refreshThroughRef.current(failedRefreshRef.current);
      return;
    }
    const cursor = cursorRef.current;
    if (!cursor || loadingMoreRef.current) return;
    const ticket = generation.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await loadPageRef.current(cursor);
      if (generation.current !== ticket || !owner.isCurrent()) return;
      setRows((current) => appendRows(current ?? [], page.rows));
      if (page.total !== null) setTotal(page.total);
      cursorRef.current = page.nextCursor;
      setNextCursor(page.nextCursor);
    } catch (reason: unknown) {
      if (generation.current !== ticket || !owner.isCurrent()) return;
      setError(isQueueReadRefusal(reason) ? fallback : reason instanceof Error ? reason.message : fallback);
    } finally {
      if (generation.current === ticket) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [fallback, providerReadRefused, requests, setError, setNextCursor, setRows, setTotal]);

  // Reads the queue again from its first page through the page that holds
  // keepID, and at least as many rows as are loaded now, and swaps it in at
  // once: the rows on screen stay until then, so an open review past page one
  // stays open on its re-read row (#8739). A
  // resubmitted form sorts later, past the rows loaded before, so the re-read
  // keeps going until it finds keepID or the queue ends.
  const refreshThrough = useCallback(async (keepID: string = '') => {
    const owner = requests.capture();
    if (!owner.isCurrent()) return false;
    const ticket = generation.current + 1;
    generation.current = ticket;
    failedRefreshRef.current = keepID;
    loadingMoreRef.current = false;
    setLoadingMore(false);
    setError(null);
    const loaded = rowsRef.current?.length ?? 0;
    let cursor: C | null = null;
    let collected: T[] = [];
    let pageTotal: number | null = null;
    let first = true;
    try {
      do {
        const page: StewardListPage<T, C> = await loadPageRef.current(cursor);
        if (generation.current !== ticket || !owner.isCurrent()) return false;
        collected = appendRows(collected, page.rows);
        if (first || page.total !== null) pageTotal = page.total;
        first = false;
        cursor = page.nextCursor;
      } while (cursor && ((keepID !== '' && !collected.some((row) => row.id === keepID)) || collected.length < loaded));
      failedRefreshRef.current = null;
      cursorRef.current = cursor;
      setRows(collected);
      setTotal(pageTotal);
      setNextCursor(cursor);
      setRevision(value => value + 1);
      return true;
    } catch (reason: unknown) {
      if (generation.current !== ticket || !owner.isCurrent()) return false;
      setError(reason instanceof Error ? reason.message : fallback);
      return false;
    }
  }, [fallback, requests, setError, setNextCursor, setRows, setTotal]);
  const refreshThroughRef = useRef(refreshThrough);
  refreshThroughRef.current = refreshThrough;

  const reread = async () => {
    if (!requests.capture().isCurrent() || providerReadRefused) return false;
    return await refreshThrough('');
  };
  const retryProvider = () => {
    if (providerReadRefused) void app.refresh?.('user-refresh');
  };
  return { rows, total, nextCursor, error, refused, loadingMore, loadMore, refreshThrough, reread, revision, retryProvider };
}

function QueueFooter({ shown, total, hasMore, loadingMore, error, onLoadMore, progressText }: {
  shown: number;
  total: number | null;
  hasMore: boolean;
  loadingMore: boolean;
  error: string | null;
  onLoadMore: () => void;
  progressText?: string;
}) {
  const { t } = useNativeUi();
  // A finished list says "End of the list." once, not also "Showing 17 of 17" (#12847, android-steward-039).
  const complete = !hasMore && !error && total !== null && shown >= total;
  const progress = progressText ?? (shown === 0 || complete ? null
    : total === null ? t('Showing {shown}', { shown }) : t('Showing {shown} of {total}', { shown, total }));
  return (
    <>
      {progress ? <Body muted>{progress}</Body> : null}
      {error ? <Failure message={error} onRetry={onLoadMore} /> : null}
      {hasMore ? (
        <Button label={t('Load more')} accessibilityLabel={t('Load more')} variant="quiet" busy={loadingMore} disabled={loadingMore} onPress={onLoadMore} />
      ) : shown > 0 && !error ? <Body muted>{t('End of the list.')}</Body> : null}
    </>
  );
}

export function StewardDeskSectionsScreen({ featureKey }: { featureKey: FeatureKey }) {
  const { catalogLabel } = useNativeUi();
  const title = FEATURE_TITLES[featureKey];
  return (
    <Screen>
      <Heading>{catalogLabel(title)}</Heading>
      {featureKey === 'steward-caseload' ? <><CaseloadSection /><AwaySection /><MobileStewardSharedPayProofSection /></> : null}
      {featureKey === 'steward-requests' ? <RequestsSection /> : null}
      {featureKey === 'steward-forms' ? <><StewardOpenReports /><FormsSection /></> : null}
      {featureKey === 'steward-broadcasts' ? <BroadcastsSection /> : null}
      {featureKey === 'steward-workload' ? <WorkloadSection /> : null}
      {featureKey === 'steward-email-intake' ? <EmailIntakeSection /> : null}
      {featureKey === 'steward-workplace-issues' ? <WorkplaceIssues /> : null}
    </Screen>
  );
}

// Record #14665, area 1: reloads when the desk's scope (account, chapter,
// hat) changes, like the other sections' queues.
function WorkloadSection() {
  const scope = useDeskScope();
  return <StewardWorkloadSection scopeKey={scope.key} />;
}

function EmailIntakeSection() {
  return <StewardEmailIntakeSection scopeKey={useDeskScope().key} />;
}

// #14666 S3: the chapter's workplace issues, for the selected
// chapter. The section (its form keeps drafts and keys) loads when first
// opened, so the desk's other sections keep their light imports.
type IssuesSection = (typeof import('./workplaceIssues/WorkplaceIssuesSection'))['WorkplaceIssuesSection'];
let loadedIssuesSection: IssuesSection | null = null;
function WorkplaceIssues() {
  const { language } = useNativeUi();
  const scope = useDeskScope();
  const [Section, setSection] = useState<IssuesSection | null>(() => loadedIssuesSection);
  useEffect(() => {
    if (Section) return undefined;
    let active = true;
    void import('./workplaceIssues/WorkplaceIssuesSection').then((module) => {
      loadedIssuesSection = module.WorkplaceIssuesSection;
      if (active) setSection(() => module.WorkplaceIssuesSection);
    });
    return () => { active = false; };
  }, [Section]);
  if (!scope.chapterID) return null;
  return Section ? <Section scopeKey={scope.key} chapterID={scope.chapterID} /> : <StateMessage loading title={workplaceIssueWords(language, 'loading')} body={workplaceIssueWords(language, 'loadingBody')} />;
}

function AwaySection() {
  const scope = useDeskScope();
  const { mode } = useApp();
  return mode === 'authenticated' && scope.role === 'steward' && scope.chapterID
    ? <StewardAwayCard key={scope.key} chapter={scope.chapterID} staff /> : null;
}

// #14158 (AS3): the offers come first, also over an empty caseload; accepting one reads the caseload again,
// and so does coming back to this screen, with the rows staying in place until then.
function CaseloadSection() {
  const scope = useDeskScope();
  const { mode } = useApp();
  const [accepted, setAccepted] = useState(0);
  const [returned, setReturned] = useState(0);
  return <>
    {mode === 'authenticated' && scope.role === 'steward' ? <CaseHandoffOffersCard key={`offers-${scope.key}`} onAccepted={() => setAccepted((value) => value + 1)}
      onReturn={() => setReturned((value) => value + 1)} /> : null}
    <CaseloadRows key={accepted} returned={returned} />
  </>;
}

function CaseloadRows({ returned }: { returned: number }) {
  const { catalogLabel, language, t } = useNativeUi();
  const caseTypes = useOrganizationCaseTypes(useApp());
  const theme = useTheme();
  const router = useRouter();
  const scope = useDeskScope();
  const [reload, setReload] = useState(0);
  const queue = useStewardQueue<StewardCaseloadCase, StewardCaseloadCursor>(
    scope.key,
    reload,
    'Your caseload did not load. Try again.',
    (cursor) => loadStewardCaseload(scope.userID, cursor),
  );
  const { refreshThrough, retryProvider } = queue;
  const failedEmpty = Boolean(queue.error) && !queue.rows?.length;
  const seenReturn = useRef(returned);
  useEffect(() => {
    if (seenReturn.current === returned) return;
    seenReturn.current = returned;
    // After a failed read with no row on screen, start over: "No cases assigned" is not known.
    if (failedEmpty) { retryProvider(); setReload((value) => value + 1); } else void refreshThrough();
  }, [failedEmpty, refreshThrough, retryProvider, returned]);

  // A list last read as empty says so only while no later read has failed.
  if (!queue.rows?.length && queue.error) return <Failure message={queue.error} onRetry={() => { queue.retryProvider(); setReload((value) => value + 1); }} />;
  if (queue.rows === null) return <StateMessage loading title={t('Loading your caseload')} body={t('Getting the issues assigned to you.')} />;
  if (queue.rows.length === 0 && !queue.nextCursor) return <StateMessage title={t('No issues assigned')} body={t('Issues a campaign lead assigns to you will appear here.')} />;
  return (
    <>
      <Body muted>{t('Issues a campaign lead assigned to you. Open an issue to read it.')}</Body>
      <StewardOwnLoad key={`load-${scope.key}`} refreshKey={returned} />
      {/* #14648: why a chapter case is not listed, and who can change it. */}
      <Body muted>{t('Why a campaign issue may be missing: a committee member reads the issues assigned to them, and other unrestricted issues in the campaign only when the campaign’s Admin turns on Issue visibility under Roles, units and committees on the website. Restricted issues stay with the campaign lead.')}</Body>
      {queue.rows.map((item) => {
        const status = statusLabel(item.status, t);
        // #9496: an untitled case names its type the organization's way.
        const title = item.neutralTitle ? neutralCaseLine(item, catalogLabel, { catalog: caseTypes, language }) : item.title;
        return <CaseRowPressable
          key={item.id}
          reference={item.reference}
          visible={[title, status]}
          accessibilityHint={t(CASE_ROW_ACCESSIBILITY_HINT)}
          onPress={() => { void haptics.select(); router.push(`/issue/${item.id}` as never); }}
          style={({ pressed }) => [styles.cardPress, { opacity: pressed ? 0.82 : 1 }]}
        >
          <Card>
            <CaseRowOpens>
              <Text style={[styles.reference, { color: theme.primary }]}>{item.reference}</Text>
              <Heading level={3}>{title}</Heading>
              <StatusPill label={status} tone={toneFrom(STEWARD_DESK_STATUS_TONES, item.status)} />
            </CaseRowOpens>
          </Card>
        </CaseRowPressable>;
      })}
      <QueueFooter
        shown={queue.rows.length}
        total={queue.total}
        hasMore={queue.nextCursor !== null}
        loadingMore={queue.loadingMore}
        error={queue.rows.length > 0 ? queue.error : null}
        onLoadMore={() => { void queue.loadMore(); }}
      />
    </>
  );
}

// #16003: the first message from a request this Steward holds. The words and the
// key they were sent with stay with this person until the message is stored; a
// sign-out drops both. The same words sent again after a lost answer are one
// message, changed words a new one.
type RequestMessageResult = 'sent' | 'practice' | 'refused' | 'failed' | 'unconfirmed' | 'timeout';
type RequestAttempt = { words: string; key: string; unconfirmed?: boolean };
type RequestMessageDraft = {
  body: string;
  pending?: RequestAttempt;
  attempts: RequestAttempt[];
  result?: Exclude<RequestMessageResult, 'sent' | 'unconfirmed'>;
};
const requestMessageSurface = defineRetainedSurface<RequestMessageDraft>('steward-request-message');
const REQUEST_MESSAGE_LINES: Record<Exclude<RequestMessageResult, 'sent'>, NativeUiKey> = {
  practice: 'Practice only. The demo did not keep this.',
  refused: 'This request is no longer yours to answer. Your words are still here.',
  failed: 'The message was not sent. Your words are still here.',
  timeout: 'The service is busy. Your words are still here. Try again in a moment.',
  unconfirmed: 'Look in Messages before you send again. If it is not there, send these words again. They are still here.',
};

function RequestMessageBox({ requestID, memberName, sending, busy, onSend }: { requestID: string; memberName: string; sending: boolean; busy: boolean; onSend: (words: string, operationID: string) => Promise<RequestMessageResult | null> }) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const app = useApp();
  const draftKey = useRetainedDraftKey(app, requestMessageSurface, requestID, 'organization');
  const [kept, changeKept] = useClosedSheetWords(requestMessageSurface, requestID, 'organization');
  const body = kept?.body ?? '';
  const words = body.trim();
  const previous = kept?.attempts.find(attempt => attempt.words === words);
  const result = kept?.result;
  const refusal = result === 'failed' && previous?.unconfirmed
    ? t('The service refused this attempt.')
    : result ? t(REQUEST_MESSAGE_LINES[result]) : null;
  const warning = previous?.unconfirmed
    ? t(result ? 'Look in Messages before you send again. We could not confirm your earlier message.' : REQUEST_MESSAGE_LINES.unconfirmed)
    : null;
  const line = [warning, refusal].filter(Boolean).join(' ');
  useAlertAnnouncement(line, previous);
  const waiting = busy || Boolean(kept?.pending);

  async function send() {
    if (!kept || !words || waiting) return;
    // Read synchronously at the press. Even a second mounted copy must still
    // own this exact draft. Practice can be local without a signed-in holder.
    if (!app.sampleHat && !app.storeDemo && !app.sharedDemoVisit && readSheetWords(draftKey) !== kept) return;
    const pending = { words, key: previous?.key ?? newOperationID() };
    changeKept(() => ({ body, attempts: kept.attempts, pending }));
    const next = await onSend(words, pending.key).catch((): RequestMessageResult => 'unconfirmed');
    changeKept((now) => {
      if (now?.pending !== pending) return now;
      const matches = now.body.trim() === words;
      // Only confirmation retires an unanswered key, even if a later retry
      // was refused. Keep other unanswered words separate from this edit.
      const attempts = now.attempts.filter(attempt => attempt.unconfirmed && attempt.words !== words);
      if (next === 'sent') {
        const remaining = matches ? '' : now.body;
        return remaining || attempts.length ? { body: remaining, attempts } : null;
      }
      if (!next) return { body: now.body, attempts: now.attempts };
      attempts.push({ ...pending, unconfirmed: next === 'unconfirmed' || Boolean(previous?.unconfirmed) });
      return matches && next !== 'unconfirmed' ? { body: now.body, attempts, result: next } : { body: now.body, attempts };
    });
  }
  return (
    <View style={styles.requestMessage}>
      <Heading level={3}>{t('Message this worker')}</Heading>
      <Body muted>{t('This opens your Messages conversation with {name}. You can keep writing there once they reply.', { name: memberName })}</Body>
      <TextInput
        accessibilityLabel={t('Message to {name}', { name: memberName })}
        value={body}
        maxLength={4000}
        multiline
        onChangeText={(next) => changeKept((now) => {
          const attempts = next ? now?.attempts ?? [] : now?.attempts.filter(attempt => attempt.unconfirmed) ?? [];
          if (!next && !now?.pending && !attempts.length) return null;
          return { body: next, attempts, pending: now?.pending };
        })}
        placeholderTextColor={theme.quietForeground}
        keyboardAppearance={theme.appearance}
        style={[styles.input, styles.message, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]}
      />
      {line ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{line}</Body> : null}
      <Button label={t('Send message')} accessibilityLabel={t('Send message to {name}', { name: memberName })} busy={sending || Boolean(kept?.pending)} disabled={waiting || !words} disabledReason={waiting ? t('Wait for the current action to finish.') : t('Write a message first.')} onPress={() => { void send(); }} />
    </View>
  );
}

// The request takes no message now: it was closed, or it is not known to be
// this Steward's. Words typed for it, and a send that was never confirmed, stay
// readable here until they are discarded.
function RequestMessageLeftover({ requestID, memberName, closed }: { requestID: string; memberName: string; closed: boolean }) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const [kept, changeKept] = useClosedSheetWords(requestMessageSurface, requestID, 'organization');
  const body = kept?.body.trim() ?? '';
  const pending = kept?.pending;
  const unanswered = kept?.attempts.filter(attempt => attempt.unconfirmed) ?? [];
  const words = [...new Set([...unanswered.map(attempt => attempt.words), ...(pending ? [pending.words] : []), ...(body ? [body] : [])])];
  if (words.length === 0) return null;
  const line: NativeUiKey = unanswered.length > 0 ? 'We could not confirm that your message was sent. Look in Messages. Your words are below.'
    : closed ? 'This request was closed, so your message was not sent. Your words are below.'
      : 'You cannot send from this request right now. Your words are below.';
  return (
    <View style={styles.requestMessage}>
      {pending ? null : <Body>{t(line)}</Body>}
      {words.map(text => <Text key={text} selectable style={{ color: theme.foreground }}>{text}</Text>)}
      <Button label={t('Discard')} accessibilityLabel={t('Discard your message to {name}', { name: memberName })} variant="secondary" disabled={Boolean(pending)} disabledReason={t('Wait for the current action to finish.')} onPress={() => changeKept(() => null)} />
    </View>
  );
}

function RequestsSection() {
  const { viewerZone } = useSessionViewerTimeZone();
  const { language, t } = useNativeUi();
  const router = useRouter();
  const app = useApp();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, null);
  const theme = useTheme();
  const scope = useDeskScope();
  const [busyID, setBusyID] = useBusinessState<string | null>(null);
  const [operate] = useBusinessOperation<typeof busyID>(setBusyID, null);
  const [acceptedRequests, setAcceptedRequests] = useBusinessState<Record<string, string>>({});
  // #16003: the chat a first message just opened, until the list names it itself.
  const [openedChats, setOpenedChats] = useBusinessState<Record<string, string>>({});
  const [actionError, setActionError] = useBusinessDraftState<string | null>(null, scope.key);
  const [reload, setReload] = useBusinessDraftState(0, scope.key);
  const queue = useStewardQueue<StewardRequestRow, StewardRequestCursor>(
    scope.key,
    reload,
    'Worker requests did not load. Try again.',
    (cursor) => loadStewardRequests(cursor),
  );
  // #15838: the open alerts, and which of these requests each one created;
  // read again with every reading of the list.
  const alerts = useStewardAlerts(scope.role === 'steward', queue.rows);

  useEffect(() => { setActionError(null); }, [scope.key, reload, setActionError]);

  // What became of a press whose answer was lost or that was refused, said on
  // the request's own card (record 16114).
  const [outcome, setOutcome] = useBusinessDraftState<{ id: string; tone: 'status' | 'error'; text: string } | null>(null, scope.key);
  useAlertAnnouncement(outcome?.text, outcome);
  const outcomeLine = useOutcomeInView(outcome, busyID !== null);

  async function triage(item: StewardRequestRow, action: 'acknowledge' | 'close') {
    await operate(`${action}:${item.id}`, async () => {
    if (acceptedRequests[item.id]) return;
    const current = requests.capture().isCurrent;

    setActionError(null);
    setOutcome(null);
    const accept = async (status: string) => {
      setAcceptedRequests(previous => ({ ...previous, [item.id]: status }));
      await settleBusinessWrite(writer, { current, accepted: () => {}, stale: () => setActionError(BUSINESS_SAVED_STALE), refresh: async () => { const fresh = await queue.reread(); if (fresh && current()) { setAcceptedRequests({}); void haptics.success(); } return fresh; } });
    };
    try {
      await triageStewardRequest(writer, item.id, action);
      await accept(action === 'acknowledge' ? 'acknowledged' : 'closed');
    } catch (nextError) {
      // Lost, or refused because the request is past this step already: a
      // press whose answer was lost is refused so ever after (record 16114).
      // The request itself says where it stands.
      const looked = await lookForSaved(writer, current, () => loadStewardRequestStatus(item.id));
      if (typeof looked === 'object' && (looked.entry === 'closed' || (action === 'acknowledge' && looked.entry === 'acknowledged'))) {
        setOutcome({ id: item.id, tone: 'status', text: looked.entry === 'closed' ? t('This request is closed.') : t('This request is acknowledged.') });
        await accept(looked.entry);
        return;
      }
      if (looked === 'unread' && !(nextError instanceof WriterSessionChanged)) {
        setOutcome({ id: item.id, tone: 'error', text: action === 'acknowledge'
          ? t('We could not confirm that this request was acknowledged, and it could not be read. When you are connected, press Acknowledge again: nothing is done twice.')
          : t('We could not confirm that this request was closed, and it could not be read. When you are connected, press Close request again: nothing is done twice.') });
        return;
      }
      setActionError(nextError instanceof Error ? nextError.message : 'That request was not updated. Try again.');
      if (looked === 'absent') await queue.reread();
    }

    });
  }

  // #16003: the first message to the member of a request this Steward holds. A
  // send whose answer never came back is never called unsent.
  async function sendRequestMessage(item: StewardRequestRow, words: string, operationID: string): Promise<RequestMessageResult | null> {
    // Null when another action held the page and nothing was sent.
    let result: RequestMessageResult | null = null;
    await operate(`message:${item.id}`, async () => {
      if (app.sampleHat || app.storeDemo || app.sharedDemoVisit) { result = 'practice'; return; }
      const current = requests.capture().isCurrent;
      setActionError(null);
      setOutcome(null);
      try {
        const chat = await sendStewardRequestMessage(writer, item.id, words, operationID);
        if (chat && current()) setOpenedChats(previous => ({ ...previous, [item.id]: chat }));
        // Stored, whatever becomes of the page or of the reading after it.
        result = 'sent';
      } catch (nextError) {
        result = stewardRequestMessageOutcome(nextError);
        return;
      }
      if (!current()) return;
      setOutcome({ id: item.id, tone: 'status', text: t('Message sent.') });
      void haptics.success();
      // The conversation belongs in Messages from now.
      void app.refresh();
    });
    return result;
  }

  async function refreshAccepted() {
    await operate('refresh', async () => {
      const current = requests.capture().isCurrent;
      if (await checkBusinessContinuation(writer, current) === 'current' && await queue.reread() && current()) {
        setAcceptedRequests({}); setActionError(null);
      }
    });
  }
  const recovery = Object.keys(acceptedRequests).length > 0
    ? <Button label={t('Refresh')} busy={busyID === 'refresh'} disabled={busyID !== null} disabledReason={t('Wait for the current action to finish.')} variant="secondary" onPress={() => void refreshAccepted()} /> : null;
  if (queue.rows === null && queue.error) return <>{recovery}<StewardAlertsAboveRequests state={alerts} /><Failure message={queue.error} onRetry={() => { queue.retryProvider(); setReload((value) => value + 1); }} /></>;
  if (queue.rows === null) return <>{recovery}<StewardAlertsAboveRequests state={alerts} /><StateMessage loading title={t('Loading worker requests')} body={t('Getting asks for committee support.')} /></>;
  const requestTargets = stewardRequestTargets(queue.rows, t, language);
  const formatter = new Intl.NumberFormat(language, { useGrouping: true });
  const shown = formatter.format(queue.rows.length);
  const total = queue.total === null ? null : formatter.format(queue.total);
  // list_steward_requests uses p_status=all: this total includes closed asks.
  const progressText = total === null
    ? t('Showing {shown} requests (open and closed)', { shown })
    : t('Showing {shown} of {total} requests (open and closed)', { shown, total });
  return (
    <>
      {recovery}
      <StewardAlertsAboveRequests state={alerts} />
      <Body muted>{t('Acknowledge a new request, or close one that is finished.')}</Body>
      {actionError ? actionError === BUSINESS_SAVED_STALE ? <Card><Body>{t('The change was saved. Tap Refresh to see it.')}</Body></Card> : <Failure message={actionError} onDismiss={() => setActionError(null)} /> : null}
      {queue.rows.length === 0 && !queue.nextCursor ? <StateMessage title={t('No worker requests')} body={t('New asks for committee support will appear here.')} /> : null}
      {queue.rows.map((item) => {
        const requestedAt = formatZoneInstant(parseDatabaseTimestamp(item.createdAt), language, viewerZone);
        const status = acceptedRequests[item.id] ?? item.status;
        const chat = item.conversationId ?? openedChats[item.id];
        const label = status === 'closed' && language === 'es'
          ? t('steward.requests.status.closed')
          : statusLabel(status, t);
        // Only a server without the link field needs the old member-and-time match.
        const alert = item.alertId === null ? null : alertForRequest(alerts.alerts, item);
        return <Card key={item.id}>
          <Heading level={3}>{item.memberName}</Heading>
          {alert ? <RequestAlertMark alert={alert} /> : null}
          {item.topic ? <Body>{rightsCategoryLabel(item.topic, language)}</Body> : null}
          {requestedAt ? <Body muted>{t('Requested {when}', { when: requestedAt })}</Body> : null}
          <StatusPill label={label} tone={toneFrom(STEWARD_DESK_STATUS_TONES, status)} />
          <ButtonRow>
            {alert ? <OpenStewardAlertButton alert={alert} variant="secondary" label={t('Open alert')} /> : null}
            {status === 'requested' ? (
              <Button label={t('Acknowledge')} accessibilityLabel={stewardRequestActionName('acknowledge', requestTargets.get(item) ?? '', t)} busy={busyID === `acknowledge:${item.id}`} disabled={busyID !== null || Boolean(acceptedRequests[item.id])} disabledReason={acceptedRequests[item.id] ? t('Saved. Refresh to change this request again.') : t('Wait for the current action to finish.')} onPress={() => { void triage(item, 'acknowledge'); }} />
            ) : null}
            {status !== 'closed' ? (
              <Button label={t('Close request')} accessibilityLabel={stewardRequestActionName('close', requestTargets.get(item) ?? '', t)} variant="secondary" busy={busyID === `close:${item.id}`} disabled={busyID !== null || Boolean(acceptedRequests[item.id])} disabledReason={acceptedRequests[item.id] ? t('Saved. Refresh to change this request again.') : t('Wait for the current action to finish.')} onPress={() => { void triage(item, 'close'); }} />
            ) : null}
          </ButtonRow>
          {item.heldByMe && status === 'acknowledged' ? (
            <>
              {chat ? (
                <Button label={t('Open chat')} accessibilityLabel={t('Open the conversation with {name}', { name: item.memberName })} variant="secondary" disabled={busyID !== null} disabledReason={t('Wait for the current action to finish.')} onPress={() => { void haptics.select(); router.push(`/conversation/${chat}` as never); }} />
              ) : null}
              <RequestMessageBox requestID={item.id} memberName={item.memberName} sending={busyID === `message:${item.id}`} busy={busyID !== null} onSend={(words, operationID) => sendRequestMessage(item, words, operationID)} />
            </>
          ) : <RequestMessageLeftover requestID={item.id} memberName={item.memberName} closed={status === 'closed'} />}
          {outcome?.id === item.id ? <View ref={outcomeLine} collapsable={false}>
            <Body accessibilityRole={outcome.tone === 'error' ? 'alert' : undefined} style={outcome.tone === 'error' ? { color: theme.destructive } : undefined}>{outcome.text}</Body>
          </View> : null}
        </Card>;
      })}
      <QueueFooter
        shown={queue.rows.length}
        total={queue.total}
        progressText={progressText}
        hasMore={queue.nextCursor !== null}
        loadingMore={queue.loadingMore}
        error={queue.rows.length > 0 ? queue.error : null}
        onLoadMore={() => { void queue.loadMore(); }}
      />
    </>
  );
}

type FormReviewAction = 'start' | 'approve' | 'approveCase' | 'return';

const stewardFormReviewNoteSurface = defineRetainedSurface<Held<{ formID: string; note: string }>>('steward-form-review-note');
const EMPTY_FORM_REVIEW_NOTE = { formID: '', note: '' };

function FormsSection() {
  const app = useApp();
  const owner = useBusinessRequestOwner();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, null);
  const theme = useTheme();
  const { catalogLabel, language, regionalFormats, t } = useNativeUi();
  const copy = staffCaseCopy[language];
  const { access, allowed, switching } = useStaffCaseAccess('steward');
  const router = useRouter();
  const [caseReceipt, setCaseReceipt] = useBusinessDraftState<string | null>(null, access?.key ?? null);
  useAlertAnnouncement(caseReceipt ? copy.formCaseOpened : null, caseReceipt ?? undefined);
  const { viewerZone, zones } = useSessionViewerTimeZone();
  const scope = useDeskScope();
  const userID = scope.userID;
  // Separate unsent review-draft identity from cross-chapter queue invalidation
  // so an unrelated non-selected chapter grant change hides the open review
  // while re-reading and preserves the note if the same form stays authorized.
  const draftScope = JSON.stringify([
    app.session?.user.id ?? null,
    app.organizationID ?? null,
    userID,
    scope.chapterID,
    scope.role,
    owner.workspace ?? null,
  ]);
  const previousDraftScopeRef = useRef(draftScope);
  const sameDraftOwner = previousDraftScopeRef.current === draftScope;
  const [acceptedForms, setAcceptedForms] = useBusinessState<Record<string, string>>({});
  const [refusedForms, setRefusedForms] = useBusinessState<Record<string, 'queue' | 'detail'>>({});
  const [openID, setOpenID] = useBusinessDraftState<string | null>(null, draftScope);
  const noteDraft = useRetainedDraft({
    surface: stewardFormReviewNoteSurface,
    item: JSON.stringify([scope.chapterID, scope.role]),
    empty: EMPTY_FORM_REVIEW_NOTE,
    fresh: true,
    scope: 'organization',
  });
  // Each refusal names the form it came from and shows only in that form's
  // review (#9199): "this member already has a draft" is about one member.
  // No refusal is dropped: one whose review is not open shows at the top,
  // with the member named.
  const [actionError, setActionError] = useBusinessDraftState<{ formID: string; memberName: string; message: string; saved?: true; unconfirmed?: true } | null>(null, scope.key);
  // A reviewed form leaves this list. What became of it stands in its place,
  // so it does not vanish under the Steward's finger without a word.
  const [finished, setFinished] = useBusinessDraftState<{ formID: string; at: number; text: string; spoken: string; opened: boolean } | null>(null, scope.key);
  // An opened case is spoken with its own receipt, above. The line names the
  // member; it is said without the name.
  useAlertAnnouncement(finished?.opened ? null : finished?.spoken, finished);
  // While a form action is pending no other review opens (its Review button
  // is disabled, as the open review's own buttons are), so the reply lands in
  // the review it came from.
  const [busy, setBusy] = useBusinessState<string | null>(null);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, null);
  const [reload, setReload] = useBusinessDraftState(0, scope.key);
  const retainedFormID = noteDraft.value.formID && noteDraft.value.note !== '' ? noteDraft.value.formID : null;
  const effectiveOpenID = openID ?? retainedFormID;
  const queue = useStewardQueue<StewardFormReviewRow, StewardFormCursor>(
    scope.key,
    reload,
    'Forms waiting for review did not load. Try again.',
    (cursor) => loadStewardFormsForReview(cursor),
    sameDraftOwner ? effectiveOpenID : null,
  );
  const listedOpenID = openID ?? (retainedFormID && queue.rows?.some((row) => row.id === retainedFormID) ? retainedFormID : null);
  const note = listedOpenID && noteDraft.value.formID === listedOpenID ? noteDraft.value.note : '';
  const setNote = useCallback((next: string) => {
    if (!listedOpenID || next === '') { if (!listedOpenID || noteDraft.value.formID === listedOpenID) noteDraft.discard(); }
    else noteDraft.set({ formID: listedOpenID, note: next });
  }, [listedOpenID, noteDraft]);

  useEffect(() => {
    setActionError(null);
    setFinished(null);
  }, [scope.key, setActionError, setFinished]);

  // A form that comes back into the list is waiting again: what became of it
  // before is no longer true.
  const finishedListed = finished !== null && queue.rows !== null && queue.rows.some((row) => row.id === finished.formID);
  const finishedLeft = useRef(false);
  useEffect(() => {
    if (finished === null) { finishedLeft.current = false; return; }
    if (!finishedListed) { if (queue.rows !== null) finishedLeft.current = true; return; }
    if (finishedLeft.current) setFinished(null);
  }, [finished, finishedListed, queue.rows, setFinished]);
  // The long review folds away, so the line can stand far above the screen.
  const finishedLine = useOutcomeInView(queue.rows !== null && !finishedListed ? finished : null, busy !== null);

  useEffect(() => {
    previousDraftScopeRef.current = draftScope;
    setOpenID(null);
  }, [draftScope, setOpenID]);

  useEffect(() => {
    if (!queue.refused && (queue.rows === null || listedOpenID === null || queue.rows.some((row) => row.id === listedOpenID))) return;
    setOpenID(null);
    if (noteDraft.value.formID === listedOpenID) noteDraft.discard();
  }, [listedOpenID, noteDraft, queue.refused, queue.rows, setOpenID]);

  useEffect(() => {
    if (queue.rows === null) return;
    const missing = Object.keys(refusedForms).filter(id => refusedForms[id] === 'detail' && !queue.rows!.some(row => row.id === id));
    if (missing.length === 0) return;
    setRefusedForms(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => !missing.includes(id))));
    setOpenID(previous => previous && missing.includes(previous) ? null : previous);
  }, [queue.rows, refusedForms, setRefusedForms, setActionError, setOpenID]);

  async function refreshRefused(formID: string, current: () => boolean) {
    if (!current()) return false;
    const fresh = await queue.refreshThrough(formID);
    if (current()) setRefusedForms(previous => ({ ...previous, [formID]: fresh ? 'detail' : 'queue' }));
    return fresh;
  }

  function detailLoaded(formID: string) {
    if (refusedForms[formID] !== 'detail') return;
    setRefusedForms(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => id !== formID)));
    setActionError(previous => previous?.formID === formID && !previous.unconfirmed ? { ...previous, message: t('This filing changed after you opened it (it was resubmitted, or a co-signer joined or withdrew), so it was not approved. What is on file now is shown; review it again before approving.') } : previous);
  }

  async function review(item: StewardFormReviewRow, action: FormReviewAction, shown: StewardFormApprovalExpectation | null) {
    const formID = item.id;
    const { memberName } = item;
    await operate(`${action}:${formID}`, async () => {
    if (acceptedForms[formID] || refusedForms[formID]) return;
    const current = requests.capture().isCurrent;
    const at = queue.rows?.findIndex((row) => row.id === formID) ?? 0;

    setActionError(null);
    setFinished(null);
    try {
      if (action === 'approveCase') {
        const caseScope = access?.capture();
        if (!caseScope) return;
        setCaseReceipt(null);
        const result = await approveAndOpenStaffForm(caseScope, item, note, shown);
        if (!current() || !caseScope.current() || result.kind === 'stale') return;
        if (result.kind === 'refused' && result.cause === 'form-changed') throw new StewardFormChangedError();
        if (result.kind !== 'confirmed') {
          if (result.kind === 'unconfirmed') setRefusedForms(previous => ({ ...previous, [formID]: 'queue' }));
          const message = result.kind === 'refused' ? copy.errors[result.cause]
            : result.kind === 'practice' ? copy.practiceDone : copy.formCaseUncertain;
          setActionError({ formID, memberName, message, ...(result.kind === 'unconfirmed' ? { unconfirmed: true } : {}) });
          return;
        }
        setCaseReceipt(result.id);
      } else {
        await reviewStewardForm(writer, formID, action, note, shown);
      }
      setAcceptedForms(previous => ({ ...previous, [formID]: action }));
      if (await writer.isCurrent() && current()) void haptics.success();
      if (action !== 'start') {
        setOpenID(null);
        setNote('');
        const line = action !== 'return' ? '{name}’s form is approved.'
          : note.trim() ? 'The form is back with {name}, with your note. They can change it and send it again.'
            : 'The form is back with {name}. They can change it and send it again.';
        setFinished({ formID, at: Math.max(0, at), opened: action === 'approveCase', text: t(line, { name: memberName }), spoken: t(line, { name: t('this person') }) });
      }
      await settleBusinessWrite(writer, { current, accepted: () => {}, stale: () => setActionError({ formID, memberName, message: BUSINESS_SAVED_STALE, saved: true }), refresh: async () => { const fresh = await queue.refreshThrough(formID); if (fresh && current()) setAcceptedForms({}); return fresh; } });
    } catch (nextError) {
      if (nextError instanceof StewardFormChangedError) {
        setRefusedForms(previous => ({ ...previous, [formID]: 'queue' }));
        setActionError({ formID, memberName, message: t('This filing changed after you opened it, so it was not approved. Refresh it before reviewing again.') });
        if (await checkBusinessContinuation(writer, current) === 'current') await refreshRefused(formID, current);
        return;
      }
      if (nextError instanceof StewardFormReturnBlockedError) {
        // The website names this refusal; a bare "not updated" left stewards
        // pressing Return again (#9158). Nothing was returned.
        setActionError({ formID, memberName, message: t('This worker already has a draft of this form open, so it was not returned. Approve it, or ask them to finish that draft first.') });
        return;
      }
      setActionError({ formID, memberName, message: nextError instanceof Error ? nextError.message : 'That form was not updated. Try again.' });
    }

    });
  }

  async function refreshAccepted() {
    await operate('refresh', async () => {
      const current = requests.capture().isCurrent;
      if (await checkBusinessContinuation(writer, current) !== 'current') return;
      const refused = Object.keys(refusedForms);
      if (refused.length > 0) {
        for (const formID of refused) {
          if (await checkBusinessContinuation(writer, current) !== 'current') return;
          if (!await refreshRefused(formID, current)) return;
        }
      } else if (await queue.reread() && current()) {
        setAcceptedForms({}); setActionError(null);
      }
    });
  }
  const recovery = Object.keys(acceptedForms).length > 0 || Object.keys(refusedForms).length > 0
    ? <Button label={t('Refresh')} busy={busy === 'refresh'} disabled={busy !== null} disabledReason={t('Wait for the current action to finish.')} variant="secondary" onPress={() => void refreshAccepted()} /> : null;
  if (queue.rows === null && queue.error) return <>{recovery}<Failure message={queue.error} onRetry={() => { queue.retryProvider(); setReload((value) => value + 1); }} /></>;
  if (queue.rows === null) return <>{recovery}<StateMessage loading title={t('Loading forms review')} body={t('Getting submitted forms.')} /></>;
  function formZoneOf(item: StewardFormReviewRow): string | null {
    const group = item.group;
    return group && zones.released && zones.chapters.some(chapter => chapter.chapterId === group.chapterId)
      ? zoneForGroup(zones, { chapterId: group.chapterId, unitId: zones.units.some(unit => unit.unitId === group.unitId && unit.chapterId === group.chapterId) ? group.unitId : null })
      : null;
  }
  function submittedLabel(item: StewardFormReviewRow, value: string | null = item.submittedAt) {
    return formatFormSubmittedAt(value, language, viewerZone, regionalFormats, formZoneOf(item));
  }
  const reviewNames = stewardFormReviewNames(queue.rows, language, submittedLabel);
  const listed = new Set(queue.rows.map((row) => row.id));
  const withFinished = (cards: ReactNode[]) => finished && !listed.has(finished.formID)
    ? [...cards.slice(0, finished.at), <View key="finished" ref={finishedLine} collapsable={false}><Card><Body>{finished.text}</Body></Card></View>, ...cards.slice(finished.at)] : cards;
  // A refusal shows inside the open review, beside the buttons the steward
  // just pressed; at the top of a long list it was off screen (#9158).
  // A refusal whose review is no longer listed stays at the top.
  const refusalInReview = actionError !== null && actionError.formID === listedOpenID
    && queue.rows.some((row) => row.id === listedOpenID);
  return (
    <>
      {recovery}
      {caseReceipt && access ? <Card>
        <Body>{copy.formCaseOpened}</Body>
        <Button label={copy.view} variant="secondary" onPress={() => {
          if (access.capture().current()) router.push(`/issue/${encodeURIComponent(caseReceipt)}` as never);
        }} />
      </Card> : null}
      <Body muted>{t('Submitted worker forms waiting for review. Drafts stay with the worker.')}</Body>
      {actionError && (actionError.saved || !refusalInReview) ? actionError.saved ? <Card><Body>{t('The change was saved. Tap Refresh to see it.')}</Body></Card> : <Failure message={t("{name}'s form: {message}", { name: actionError.memberName, message: catalogLabel(actionError.message) })} onDismiss={() => setActionError(null)} /> : null}
      {queue.rows.length === 0 && !queue.nextCursor ? <StateMessage title={t('No forms waiting')} body={t('Submitted forms will appear here for review.')} /> : null}
      {withFinished(queue.rows.map((item) => {
        const open = listedOpenID === item.id;
        const own = item.userID !== '' && item.userID === userID;
        const caseBlocked = !access ? (switching ? copy.switching : copy.scopeUnavailable)
          : item.group && item.group.chapterId !== scope.chapterID ? copy.errors.changed : undefined;
        return (
          <Card key={item.id}>
            <Heading level={3}>{item.memberName}</Heading>
            <Body>{stewardFormName(item.templateLabel, item.templateLabelEs, language, item.templateBuiltIn)}</Body>
            {'unitName' in item && item.unitName ? <Body>{item.unitName}</Body> : null}
            <StatusPill label={statusLabel(item.status, t)} tone={toneFrom(STEWARD_DESK_STATUS_TONES, item.status)} />
            {open ? (
              <FormReview
                waiting={noteDraft.shown ? null : <SavedWorkWaiting failure={noteDraft.readFailure} line={t('Checking your current access…')} />}
                // A new read after each action, so a refusal shows the stored form.
                key={`${item.id}:${reload}:${queue.revision}`}
                item={item}
                submittedLabel={(value) => submittedLabel(item, value)}
                signedTime={(value) => formatFormMoment(value, language, viewerZone, regionalFormats, formZoneOf(item))}
                own={own}
                note={note}
                setNote={setNote}
                busy={busy}
                disabled={Boolean(acceptedForms[item.id] || refusedForms[item.id])}
                requiresProof={Boolean(refusedForms[item.id])}
                onLoaded={() => detailLoaded(item.id)}
                refusal={actionError?.formID === item.id && !actionError.saved ? actionError.message : null}
                caseOpening={allowed && isReviewableCaseForm(item) ? { practice: Boolean(access?.practice), blocked: caseBlocked } : null}
                onReview={(action, shown) => { void review(item, action, shown); }}
              />
            ) : (
              <Button label={t('Review')} accessibilityLabel={reviewNames.get(item)} disabled={busy !== null || Boolean(acceptedForms[item.id]) || refusedForms[item.id] === 'queue'} disabledReason={acceptedForms[item.id] || refusedForms[item.id] === 'queue' ? t('Refresh to review this form again.') : t('Wait for the current action to finish.')} onPress={() => { void haptics.select(); setActionError(null); setOpenID(item.id); }} />
            )}
          </Card>
        );
      }))}
      <QueueFooter
        shown={queue.rows.length}
        total={queue.total}
        hasMore={queue.nextCursor !== null}
        loadingMore={queue.loadingMore}
        error={queue.rows.length > 0 ? queue.error : null}
        onLoadMore={() => { void queue.loadMore(); }}
      />
    </>
  );
}

function formAnswerText({ value, type, options }: StewardFormAnswerLine, { language, locale, t, catalogLabel }: ReturnType<typeof useNativeUi>): string {
  const label = (item: unknown) => {
    const option = options?.find((entry) => entry.value === item);
    return (inReaderLanguage(language, option?.label, option?.labelEs) as string | undefined) ?? String(item);
  };
  if (Array.isArray(value)) return value.length ? value.map(label).join(', ') : '—';
  if (typeof value === 'boolean') return value ? t('Yes') : catalogLabel('No');
  if (value == null || typeof value === 'object' || String(value).trim() === '') return '—';
  if (type === 'date' && typeof value === 'string') return deviceCalendarDay(value, locale, { dateOnly: true }) ?? value;
  return label(value);
}

function FormReview({ item, submittedLabel, signedTime, own, waiting, note, setNote, busy, disabled = false, requiresProof = false, onLoaded, refusal, caseOpening, onReview }: {
  item: StewardFormReviewRow;
  submittedLabel: (value: string | null) => string;
  signedTime: (value: string | null) => string | null;
  own: boolean;
  /** Stands in place of the note and the decisions while kept words are held back. */
  waiting: ReactNode;
  note: string;
  setNote: (value: string) => void;
  busy: string | null;
  disabled?: boolean;
  requiresProof?: boolean;
  onLoaded?: () => void;
  refusal: string | null;
  caseOpening: { practice: boolean; blocked?: string } | null;
  onReview: (action: FormReviewAction, shown: StewardFormApprovalExpectation | null) => void;
}) {
  const theme = useTheme();
  const ui = useNativeUi();
  const { language, t, catalogLabel } = ui;
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, item.id);
  const proofRef = useRef(requiresProof);
  proofRef.current = requiresProof;
  const loadedRef = useRef(onLoaded);
  loadedRef.current = onLoaded;
  // The detail is kept with the row it was read for, so an approval never
  // names a read of an earlier row.
  const [read, setRead] = useState<{ item: StewardFormReviewRow; detail: StewardFormReviewDetail } | null>(null);
  const [failed, setFailed] = useState<false | 'read' | 'refused' | 'unionless' | 'unrecorded'>(false);
  const [attempt, setAttempt] = useState(0);
  const detail = read?.item === item ? read.detail : null;

  useEffect(() => {
    let active = true;
    const ticket = requests.capture();
    const current = () => active && ticket.isCurrent();
    setRead(null);
    setFailed(false);
    void (async () => {
      if (proofRef.current && await checkBusinessContinuation(writer, current) !== 'current') {
        if (current()) setFailed('read');
        return;
      }
      const next = await loadStewardFormReviewDetail(item, own, writer);
      if (current()) { setRead({ item, detail: next }); loadedRef.current?.(); }
    })().catch((error: unknown) => { if (current()) setFailed(error instanceof MemberFileOpeningError ? error.reason : 'read'); });
    return () => { active = false; };
  }, [attempt, item, own, writer, requests]);

  if (!detail && !failed) return <StateMessage loading title={t('Loading the submitted form')} body={t('Reading the answers and attachments.')} />;
  if (!detail && (failed === 'refused' || failed === 'unionless')) {
    return <Card><Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t(failed === 'refused' ? 'This form did not open, because you do not have access to it.'
      : 'This form did not open, because no union is recorded for it.')}</Body></Card>;
  }
  if (!detail) return <Failure message={t(failed === 'unrecorded' ? 'This form did not open, because the opening could not be written to the worker’s access history. Try again.' : 'The submitted form did not load. Try again.')} onRetry={() => setAttempt((value) => value + 1)} />;
  const approvalBlock = stewardFormApprovalBlock(detail, t);
  const approvalDisabledReason = disabled ? t('Refresh to review this form again.')
    : busy !== null ? t('Wait for the current action to finish.') : approvalBlock ?? undefined;
  const copy = staffCaseCopy[language];
  return (
    <View style={styles.review}>
      <Body>{stewardFormName(detail.templateLabel, detail.templateLabelEs, language, detail.templateBuiltIn)}</Body>
      <Body>{detail.templateVersion === null ? t('Template version is not recorded.') : t('Template version {version}', { version: shownTemplateVersion(detail.templateVersion) })}</Body>
      <Body>{submittedLabel(detail.submittedAt)}</Body>
      {stewardFormSignatureLines(detail, item.memberName, signedTime, t).map((line) => <Body key={line}>{line}</Body>)}
      {detail.answersUnavailable || detail.templateUnavailable ? <Body>{approvalBlock}</Body> : detail.lines.map((line) => (
        <View key={line.key}>
          <Text style={[styles.status, { color: theme.mutedForeground }]}>{inReaderLanguage(language, line.label, line.labelEs) as string}</Text>
          <Body>{formAnswerText(line, ui)}</Body>
        </View>
      ))}
      {detail.filingUnavailable ? <Body>{t('Filing attachments are unavailable right now.')}</Body> : detail.attachments.length === 0 ? <Body>{t('No filing attachments.')}</Body> : detail.attachments.map((file) => (
        <Body key={file.id || file.filename}>{file.scanCurrent ? file.filename : t('{filename} needs a current check.', { filename: file.filename })}</Body>
      ))}
      {detail.cosigners.length > 0 ? <Body>{t('Co-signed by {names}.', { names: detail.cosigners.map((cosigner) => cosigner.name).join(', ') })}</Body> : null}
      {approvalBlock && !detail.answersUnavailable && !detail.templateUnavailable ? <Body>{approvalBlock}</Body> : null}
      {own ? <Body muted>{t('This form is yours. Another committee member reviews it.')}</Body> : waiting ?? (
        <>
          <TextInput
            accessibilityLabel={t('Note for the worker')}
            value={note}
            onChangeText={setNote}
            placeholder={t('Note, required to return the form')}
            placeholderTextColor={theme.quietForeground}
            keyboardAppearance={theme.appearance}
            multiline
            editable={!disabled && busy === null}
            maxLength={4000}
            style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]}
          />
          {refusal ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{catalogLabel(refusal)}</Body> : null}
          {caseOpening?.practice ? <Body muted>{copy.practice}</Body> : null}
          <View style={styles.actions}>
            {item.status === 'submitted' ? (
              <Button label={t('Start review')} busy={busy === `start:${item.id}`} disabled={disabled || busy !== null} disabledReason={disabled ? t('Refresh to review this form again.') : t('Wait for the current action to finish.')} onPress={() => { onReview('start', null); }} />
            ) : null}
            <Button label={t('Approve')} busy={busy === `approve:${item.id}`} disabled={Boolean(approvalDisabledReason)} disabledReason={approvalDisabledReason} onPress={() => { onReview('approve', detail.expectation); }} />
            {caseOpening ? <Button label={copy.approveCase} busy={busy === `approveCase:${item.id}`}
              disabled={Boolean(caseOpening.blocked || approvalDisabledReason)} disabledReason={caseOpening.blocked ?? approvalDisabledReason}
              onPress={() => { onReview('approveCase', detail.expectation); }} /> : null}
            <Button label={t('Return with note')} variant="secondary" busy={busy === `return:${item.id}`} disabled={disabled || busy !== null || note.trim() === ''} disabledReason={disabled ? t('Refresh to review this form again.') : busy !== null ? t('Wait for the current action to finish.') : t('Write a note to return the form.')} onPress={() => { onReview('return', null); }} />
          </View>
        </>
      )}
    </View>
  );
}

function BroadcastsSection() {
  const { t, catalogLabel, language } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const scope = useDeskScope();
  const [reload, setReload] = useState(0);
  const queue = useStewardQueue<StewardBroadcastRow, StewardBroadcastCursor>(
    scope.key,
    reload,
    'Broadcasts did not load. Try again.',
    (cursor) => loadStewardBroadcasts(cursor),
  );
  // #9609: the send time, in the member's language and on the group's clock
  // (docs/contracts/time-zones-per-group.md): the reader's own, named beside the time.
  // A stamp the formatter cannot read gives '' and the row shows no line.
  const sentAt = (value: string | null) => (value ? formatZoneInstant(value, language, viewerZone) : null) ?? '';

  return (
    <>
      <NoticeComposer scope={scope} collapsible onSent={() => setReload((value) => value + 1)} />
      {queue.rows === null && queue.error ? <Failure message={queue.error} onRetry={() => { queue.retryProvider(); setReload((value) => value + 1); }} /> : null}
      {queue.rows === null && !queue.error ? <StateMessage loading title={t('Loading broadcasts')} body={t('Getting broadcasts already sent.')} /> : null}
      {queue.rows?.map((item) => {
        const when = sentAt(item.publishedAt);
        return (
          <Card key={item.id}>
            <Heading level={3}>{item.title}</Heading>
            {when ? <Body muted>{t('Sent {when}', { when })}</Body> : null}
            {item.retracted ? <Body muted>{t('Retracted')}</Body> : null}
          </Card>
        );
      })}
      {queue.rows ? (
        <QueueFooter
          shown={queue.rows.length}
          total={queue.total}
          hasMore={queue.nextCursor !== null}
          loadingMore={queue.loadingMore}
          error={queue.rows.length > 0 ? queue.error : null}
          onLoadMore={() => { void queue.loadMore(); }}
        />
      ) : null}
    </>
  );
}

type FailureAction = { onRetry: () => void; onDismiss?: never } | { onRetry?: never; onDismiss: () => void };

function Failure({ message, onRetry, onDismiss }: { message: string } & FailureAction) {
  const theme = useTheme();
  const { t, catalogLabel } = useNativeUi();
  return (
    <Card>
      <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{catalogLabel(message)}</Body>
      <Button label={t(onDismiss ? 'Dismiss' : 'Try again')} variant="secondary" onPress={onDismiss ?? onRetry} />
    </Card>
  );
}

const styles = StyleSheet.create({
  cardPress: { minHeight: minimumTouchTarget },
  reference: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  status: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  review: { gap: spacing.sm },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, lineHeight: 22 },
  message: { minHeight: 120, textAlignVertical: 'top' },
  requestMessage: { gap: spacing.sm },
});
