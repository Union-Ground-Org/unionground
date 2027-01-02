import { isDemoPractice, PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
import { PairedCards } from '../components/PairedCards';
import { StaffCaseIntake } from './StaffCaseIntake';
import { StewardCaseloadCard } from './StewardCaseloadCard';
import { UnassignedChapterCases } from './StaffCaseSources';
import { ActionsWithDock } from '../components/KeyboardActionDock';
import { useScreenKeyboardRevealBlocks, type RevealFieldFocus } from '../components/keyboardRevealBlocks';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { useBusinessOperation } from '../lib/useBusinessWriter';
import { evenChipColumns } from '../lib/lineBreaks';
import { BUSINESS_SAVED_STALE, checkBusinessContinuation, settleBusinessWrite } from '../lib/businessWriteContinuation';
import { useBusinessRequestOwner, useBusinessRequests, useBusinessWriter, useBusinessState } from '../lib/useBusinessWriter';
// Live screens for feature addresses that opened only the generic evidence
// screen (BUG-UG-NATIVE-SEVEN-FEATURE-KEYS-OPEN-ONLY-THE-GENERIC-SCREEN-20261113,
//): Campaigns, Be heard, Search, Casework, Case queue and Forms. Each
// reads and writes through the same server authorities the web pages use;
// preview sessions keep their own fixture screens in FeatureScreen.
import { campaignPublishWithdrawn, isCampaignCloseDateRefusal } from '../../../../src/lib/campaignPublish.js';
import { groupTimeZone } from '../../../../src/lib/zoneTime.js';
import { homeViewerTimeZone } from '../../../../src/lib/homeFeed.js';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { mobileRegionalDeadline } from '../lib/organizationRegionalFormats';
import { CampaignDraftCard, useCampaignDraftRefusal } from './CampaignDraftCard';
import { ArchivedCampaignDraftsCard } from './ArchivedCampaignDraftsCard';
import { useIsFocused, useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Alert, AppState, Keyboard, Platform, Pressable, StyleSheet, View, useWindowDimensions, type ScrollView, type ViewStyle } from 'react-native';
import { Text, TextInput } from '../components/Text';
import { useWordFit, type WordFitLine } from '../components/useWordFit';
import { usePinnedHeaderChrome } from '../components/pinnedHeaderContext';

import { CaseRowOpens, CaseRowPressable } from '../components/CaseRowPressable';
import { SavedWorkWaiting } from '../components/SavedWorkCheckFailed';
import { Body, Button, Card, Group, GroupRow, Heading, InnerTile, Notice, Screen, StateMessage, StatusPill } from '../components/ui';
import { DateField } from '../components/DateField';
import { ChapterReportsByType, showsChapterReportsByType } from './ChapterReportsByType';
import { LengthCounter } from '../components/LengthCounter';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { caseRowLine } from '../lib/caseRowLine';
import { deviceCalendarDay, evidenceUpdatedMeta, formatBallotClosingTime, groupMoment, parseDatabaseTimestamp, sentMeta } from '../lib/evidenceTimestamp';
import { formTemplateBlurb } from '../lib/featureCatalog';
import { healthNoticeFor } from '../lib/formHealthNotice';
import { formStatusTone, returnedFormsFirst } from '../lib/formStatusTone';
import { caseStageTone } from '../lib/featureStatusTones';
import { BE_HEARD_READERS, BE_HEARD_RETENTION, BE_HEARD_URGENT_ROUTE } from '../lib/sensitiveInputDisclosure';
import { knownCaseStep } from '../../../../src/lib/caseStepName.js';
import { memberCaseLabels, memberCaseStep } from '../lib/caseStepLabels';
import { SHUT_OFF_AND_LEGAL_THREAT_SWITCH } from '../../../../src/lib/caseTypes.js';
import { useZoneCalendarDay } from '../lib/useZoneCalendarDay';
import { useOrganizationCaseTypes } from '../services/organizationCaseTypes';
import { useWorkplaceIssuesReleased, withoutHeldWorkplaceIssueGroups, withoutHeldWorkplaceIssues } from './workplaceIssues/workplaceIssuesRelease';
import { chapterMembershipRoleGrants, selectedChapterIDFromApp, STAFF_HAT_FUNCTIONS, staffAuthorityScopeKey, staffDeskHomeRole, type HatFunction } from '../lib/hatFunctions';
import { isReadRefusal } from '../lib/readRefusal';
import { resumeDraftReadsFailed, subscribeResumeDrafts } from '../lib/resumeDraftHolder';
import { nativeCatalogLabel, nativeChapterText, nativeUiText, readableRecordKey, type NativeUiKey } from '../lib/nativeUiCopy';
import { type SignatureStrokes } from '../lib/signatureStrokes';
import { useNativeUi } from '../lib/useNativeUi';
import { announceWorkChanged } from '../lib/workChanged';
import { withReadDeadline } from '../lib/readDeadline';
import type { RequestGeneration } from '../lib/requestGeneration';
import { defineRetainedSurface, useRetainedDraft, type Held } from '../lib/retainedDraft';
import { useStaffPageKey } from '../lib/rolesHeld';
import { useScreenBackInterceptor } from '../lib/screenBack';
import { lookForSaved } from '../lib/unansweredWrite';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { useScreenReader } from '../lib/screenReader';
import {
  BE_HEARD_CATEGORIES,
  BE_HEARD_DETAILS_MAX,
  BE_HEARD_SENT_LIMIT,
  BE_HEARD_TITLE_MAX,
  beHeardCategoryLabel,
  beHeardDraftProblem,
  beHeardStatusLabel,
  BE_HEARD_SEND_FAILED_CONNECTION,
  BE_HEARD_SEND_REFUSED,
  BE_HEARD_RETIRED,
  findMySentReport,
  loadMyBeHeardReports,
  sendBeHeardReport,
  type BeHeardDraft,
  type BeHeardReport,
} from '../services/beHeard';
import { newOperationID } from '../lib/conversationNamedItems';
import { feedbackDestination, readAppFeedbackContext } from '../services/appFeedback';
import { useFeedbackDestination } from '../../../../src/features/appFeedback/feedbackDestination.js';
import { appFeedbackScope, useRefreshFeedbackOnActive } from './appFeedbackAccess';
import { useFeedbackOwner } from '../../../../src/features/appFeedback/useFeedbackOwner.js';
import {
  changeCampaign,
  loadCampaignQuorum,
  loadCampaignRegistryPage,
  type CampaignAction,
  type CampaignFilter,
  type CampaignQuorum,
  type CampaignRegistryPage,
  type StaffCampaign,
} from '../services/campaignRegistry';
import {
  CHAPTER_CASE_LIMIT,
  loadChapterActiveCases,
  loadChapterCaseDeadlines,
  loadDeadlineEscalations,
  loadChapterCases,
  loadChapterCasesWithMore,
  articlePageFailure,
  loadCoordinatorFunnel,
  loadEarlierChapterCases,
  loadOlderChapterCases,
  type ChapterActiveCases,
  type ArticleCursor,
  type ChapterCaseCursor,
  type ChapterCaseDeadline,
  type DeadlineEscalation,
  type EarlierCaseCursor,
  type ChapterCaseRow,
} from '../services/chapterCaseQueue';
import { haptics } from '../services/haptics';
import { useMemberChapterLabel, useMemberNavigationLabels, useMemberOrganizationSwitchRead } from '../services/memberSwitches';
import {
  COSIGNED_FORM_TEMPLATE_KEYS,
  FORM_DATE_PATTERN,
  FormActionError,
  cleanFormAnswers,
  formIsEditable,
  formIsSealed,
  formStatusLabel,
  formTemplateForNewStart,
  loadFormTemplates,
  loadMyForms,
  loadMyOpenFormDraft,
  missingRequiredFields,
  myFormWasFiled,
  openFormAnswers,
  readStoredFormAnswers,
  sameStoredAnswers,
  saveMyFormDraft,
  signMyForm,
  startableFormTemplates,
  submitMyForm,
  templateForForm,
  unsavedAnswerFields,
  type FormAnswerValue,
  type FormAnswers,
  type FormSaved,
  type FormField,
  type FormTemplate,
  type MemberForm,
  type MemberFormCursor,
  type OpenedForm,
  type StoredAnswers,
} from '../services/memberForms';
import { formIsScoped, savedFormName } from '../lib/formTemplateScope';
import { FormFileError, listFormFiles, reviewedManifest, shareFilingCopy, type FormFile, type FormFileTarget } from '../services/formFiles';
import { loadCosigning, type Cosigning } from '../services/formCosigners';
import { LiveCosignRequests } from './forms/LiveCosignRequests';
import { LiveFormCosigners } from './forms/LiveFormCosigners';
import { startFormFileRead } from './forms/LiveFormAttachments';
import { LIVE_SEARCH_SOURCES, LIVE_SEARCH_SOURCE_LIMIT, loadLiveSearchIndex, type LiveSearchIndex, type LiveSearchRow, type LiveSearchScope } from '../services/memberSearch';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { chartPalette } from '../theme/chartPalette';
import { type StatusTone } from '../theme/statusRamp';
import { campaignStateLabel } from '../lib/campaignStateLabel';
import { NativeUnitChoice, useNativeUnitContext } from './NativeUnitSettings';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { LiveFormFiling } from './forms/LiveFormFiling';
import { sentSignatureText, useTypedSignatureNames } from './forms/sentFormSignature';
import { LazyConversationFormReader } from './conversationItems/LazyConversationItemSheets';
import type { KeptFormEditor } from './forms/keptFormEditor';
import { eventSearchDay, presentSearchRow, pressSearchRow, searchRowParts } from './searchRowPresentation';
import { matchingSearchTools, searchableToolGroups } from './searchTools';
import { SearchResultList, SearchResultRow, searchRowEdge } from '../components/SearchResultRow';
import { StewardGroupDirectory } from './StewardGroupDirectory';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { businessRpcProvenance } from '../services/businessWriters';

import { typeface } from '../theme/typeface';
import { fittedChipGrid } from '../lib/wordFit';
import { ShareItemAction, ShareItemWindowSheet, useShareItemWindow } from './conversationItems/ShareItemAction';
import { inReaderLanguage } from '../../../../src/lib/bilingualContent.js';
import { DEFAULT_LANGUAGE, isShippedLanguage } from '../../../../src/lib/languages.js';
import { searchFinds } from '../../../../src/lib/nameSearch.js';
function ChoiceChips<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly { key: T; label: string }[];
  value: T | null;
  onChange: (next: T) => void;
}) {
  const theme = useTheme();
  // #12874: a short set of choices is an even grid, so no choice is left alone on a row.
  // #15416: a percentage width, not flexBasis, which drew one or two to a row on iPhone.
  // Three to a row goes to two where larger text would break a word between
  // letters ("Formulari / os" on the iPhone Duo's cover); a word still too
  // wide then sets one smaller size for the whole set (src/lib/wordFit.ts).
  const { fontScale } = useWindowDimensions();
  const [rowWidth, setRowWidth] = useState(0);
  const labels = options.map((item) => item.label);
  const { columns, multiplier } = fittedChipGrid(labels, evenChipColumns(labels),
    { rowWidth, gap: spacing.sm, padding: spacing.md, fontSize: styles.chipText.fontSize, fontScale });
  const fitted = multiplier === null ? null : { fontSize: styles.chipText.fontSize * multiplier, lineHeight: styles.chipText.lineHeight * multiplier };
  const cell: ViewStyle | null = columns === null ? null : { flexGrow: 1, width: columns === 2 ? '48%' : '31%' };
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)} style={styles.wrap}>
      {options.map((item) => {
        const selected = value === item.key;
        return (
          <Pressable
            key={item.key}
            accessibilityRole="radio"
            accessibilityLabel={item.label}
            accessibilityState={{ selected, checked: selected }}
            onPress={() => { void haptics.select(); onChange(item.key); }}
            style={({ pressed }) => [styles.chip, cell, { backgroundColor: selected ? theme.primary : theme.secondary, opacity: pressed ? 0.82 : 1 }]}
          >
            <Text allowFontScaling={fitted === null} style={[styles.chipText, cell ? styles.chipTextCentered : null, fitted, { color: selected ? theme.primaryForeground : theme.secondaryForeground }]}>{item.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** `spoken`: said instead of a text that holds what the person typed. */
type Outcome = { text: string; spoken?: string; error: boolean; campaignKey?: string; startTemplateKey?: string };
export type FormOutcome = Outcome;

// An outcome line that VoiceOver also speaks: the live region below it does
// nothing on iOS, and the control the person pressed has just changed state.
function useAnnouncedOutcome(owner: string): [Outcome | null, (next: Outcome | null) => void] {
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const announce = useAccessibilityAnnouncementQueue(owner);
  const set = useCallback((next: Outcome | null) => {
    setOutcome(next);
    if (next) announce(next.spoken ?? next.text);
  }, [announce]);
  return [outcome, set];
}

function useBusinessOutcome(owner: string): [Outcome | null, (next: Outcome | null) => void] {
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, owner);
  const [outcome, setOutcome] = useBusinessDraftState<Outcome | null>(null);
  const announce = useAccessibilityAnnouncementQueue(`${owner}:${writer.userId ?? 'signed-out'}`);
  const set = useCallback((next: Outcome | null) => {
    const ticket = requests.capture();
    setOutcome(next);
    if (next) void writer.isCurrent().then((current) => { if (current && ticket.isCurrent()) announce(next.spoken ?? next.text); });
  }, [announce, setOutcome, writer, requests]);
  return [outcome, set];
}

// #12808 (standards 2.8): one status pill on every staff screen here. The
// mint chip gave Draft, Open and Closed one look; the word now sits on its
// tone's soft colour, named by the caller when it knows the meaning.
function StatusChip({ label, tone }: { label: string; tone?: StatusTone }) {
  return <StatusPill label={label} tone={tone} />;
}

// ---------------------------------------------------------------- Campaigns

function campaignActionFailure(error: unknown, action: CampaignAction, closesAt: StaffCampaign['closesAt'], expiredDraftNotice: NativeUiKey): NativeUiKey {
  if (action === 'publish' && isCampaignCloseDateRefusal(error, closesAt)) {
    return expiredDraftNotice;
  }
  const code: unknown = error && typeof error === 'object' ? Reflect.get(error, 'code') : null;
  const message: unknown = error && typeof error === 'object' ? Reflect.get(error, 'message') : null;
  if (isDemoPractice(error)) return PRACTICE_ONLY;
  if (code === '42501') return 'Your role does not allow this campaign change.';
  if (code === 'PT409' || code === '40001') return 'The campaign changed. Refresh to see what actions are available.';
  if (code === '22023' && message === 'campaign not found') return 'The campaign is no longer available for this action.';
  if (action === 'publish' && code === '22023' && message === 'campaign is not ready to publish') {
    return 'Before publishing, check the close time, choices and any required quorum.';
  }
  return 'We could not confirm the change. Refresh the campaign list before trying again.';
}

const CAMPAIGN_FILTERS: Record<CampaignFilter, { label: NativeUiKey; empty: NativeUiKey }> = {
  all: { label: 'All {count}', empty: 'No campaigns yet' },
  draft: { label: 'Drafts {count}', empty: 'No draft campaigns' },
  open: { label: 'Open {count}', empty: 'No open campaigns' },
  closed: { label: 'Closed {count}', empty: 'No closed campaigns' },
};
// The web registry's own confirmation copy (campaigns.confirm.* in
// src/lib/i18n/locales/en), so a staff member reads the same promise on both.
const CAMPAIGN_CONFIRM: Record<CampaignAction, Record<'title' | 'body' | 'button' | 'done', NativeUiKey>> = {
  publish: { title: 'Publish campaign?', body: 'Publishing opens responses and locks the campaign copy and options.', button: 'Publish now', done: 'Campaign published.' },
  close: { title: 'Close campaign?', body: 'Closing stops responses. Eligible workers can see vote results immediately.', button: 'Close now', done: 'Campaign closed.' },
  deleteDraft: { title: 'Archive this draft?', body: 'This draft was never published, so no worker has seen it. It moves to Archived drafts with its options, and you can restore it as a draft.', button: 'Archive draft', done: 'Draft archived. You can restore it under Archived drafts.' },
};

// The website's line (campaigns.organizationVotesElsewhere), with the phone's
// names for the hats and the members' Voting screen. Its last sentence names
// ballots only: the phone's Voting screen has no list of campaign pulses.
const CAMPAIGNS_ORGANIZATION_VOTES_ELSEWHERE = 'Votes and pulses for the whole organization are run by an organization-wide Admin or Campaign chair, so they are not listed here. Workers find the votes under Voting.';

function campaignKey(campaign: Pick<StaffCampaign, 'kind' | 'id'>): string {
  return `${campaign.kind}-${campaign.id}`;
}

function OpenCampaignQuorum({ ballotId, deadline, requests, fallback }: {
  ballotId: string;
  deadline: number;
  requests: RequestGeneration;
  fallback: string;
}) {
  const { t } = useNativeUi();
  const [turnout, setTurnout] = useState<{ requests: RequestGeneration; quorum: CampaignQuorum } | null>(null);
  useEffect(() => {
    let disposed = false;
    const ticket = requests.capture();
    const canRead = () => !disposed && ticket.isCurrent() && Date.now() < deadline;
    async function read() {
      // Give cleanup a chance to run before dispatch, including StrictMode replay.
      await Promise.resolve();
      if (!canRead()) return;
      const quorum = await loadCampaignQuorum(ballotId);
      if (quorum && canRead()) setTurnout({ requests, quorum });
    }
    void read();
    return () => { disposed = true; };
  }, [ballotId, deadline, requests]);

  if (turnout?.requests !== requests) return fallback;
  const { totalVotes, quorumTarget } = turnout.quorum;
  const wording = totalVotes >= quorumTarget
    ? 'Quorum reached: {votes} votes, {target} needed'
    : '{votes} of {target} votes needed for quorum';
  return t(wording, { votes: totalVotes, target: quorumTarget });
}

function isLiveScreenReadRefusal(error: unknown): boolean {
  const status = businessRpcProvenance(error)?.httpStatus;
  return isReadRefusal(error) || status === 401 || status === 403;
}

export function LiveCampaignsScreen() {
  const { viewerZone } = useSessionViewerTimeZone();
  const app = useApp();
  const providerReadRefused = useSyncExternalStore(
    subscribeResumeDrafts,
    () => resumeDraftReadsFailed() === 'refused',
    () => false,
  );
  const campaignScope = useMemo(
    () => staffAuthorityScopeKey(app, [chapterMembershipRoleGrants(app), providerReadRefused]),
    [app, providerReadRefused],
  );
  const writer = useBusinessWriter();
  const theme = useTheme();
  const [filter, setFilter] = useBusinessDraftState<CampaignFilter>('all');
  const [registryEpoch, setRegistryEpoch] = useBusinessDraftState(0, campaignScope);
  const registryEpochRef = useRef(registryEpoch);
  registryEpochRef.current = registryEpoch;
  const [archiveConcealed, setArchiveConcealed] = useBusinessDraftState(false, campaignScope);
  const archiveAllowed = !providerReadRefused && !archiveConcealed;
  const pageSubject = JSON.stringify([campaignScope, filter]);
  const requests = useBusinessRequests(writer, pageSubject);
  const [pageSnapshot, setPageSnapshot] = useBusinessDraftState<{ epoch: number; value: CampaignRegistryPage } | null>(null, pageSubject);
  const page = !providerReadRefused && pageSnapshot?.epoch === registryEpoch ? pageSnapshot.value : null;
  const setPage = useCallback((next: CampaignRegistryPage | null | ((previous: CampaignRegistryPage | null) => CampaignRegistryPage | null)) => {
    setPageSnapshot((current) => {
      const previous = current?.epoch === registryEpochRef.current ? current.value : null;
      const value = typeof next === 'function' ? next(previous) : next;
      return value === null ? null : { epoch: registryEpochRef.current, value };
    });
  }, [setPageSnapshot]);
  const invalidateRegistry = useCallback(() => {
    const nextEpoch = registryEpochRef.current + 1;
    registryEpochRef.current = nextEpoch;
    setRegistryEpoch(nextEpoch);
    setArchiveConcealed(true);
    setPageSnapshot(null);
  }, [setArchiveConcealed, setPageSnapshot, setRegistryEpoch]);
  const [error, setError] = useBusinessDraftState<string | null>(null, pageSubject);
  const [reload, setReload] = useBusinessDraftState(0, campaignScope);
  const [moreBusy, setMoreBusy] = useBusinessState(false);
  const [busy, setBusy] = useBusinessState<string | null>(null);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, null);
  const [notice, setNotice] = useBusinessOutcome('campaigns-live');
  const request = useRef(0);
  //  part 3: who may write a draft, kept apart from the page so a filter
  // change or a reload does not close a draft being written.
  const [authoring, setAuthoring] = useBusinessDraftState<{ chapter: boolean; union: boolean } | null>(null, campaignScope);
  // R-9224 R1: once offered, the draft card stays mounted, so a refreshed
  // answer that withdraws authority cannot remove an open or unconfirmed
  // draft; the card itself withdraws Save and says why.
  const [draftCardShown, setDraftCardShown] = useBusinessDraftState(false);
  // Ledger 1162: the archive card starts fresh for each person and workspace,
  // and an open archive list reads again after a draft is archived here.
  const archiveOwner = useBusinessRequestOwner();
  const [archiveVersion, setArchiveVersion] = useBusinessDraftState(0, campaignScope);
  const { t, catalogLabel, language } = useNativeUi();
  const chapterTerm = useMemberChapterLabel(language === 'en' && (page !== null || draftCardShown));
  // #9240 pull request C: an authoritative refusal of the registry read
  // retires a held campaign draft.
  const draftRefusal = useCampaignDraftRefusal();
  const refuseDraft = useRef(draftRefusal);
  refuseDraft.current = draftRefusal;

  const reread = useCallback(async () => {
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return false;
    const at = ++request.current;
    setPage(null); setError(null);
    if (providerReadRefused) {
      setAuthoring(null);
      setArchiveConcealed(true);
      setError('The campaigns didn’t load. Try again.');
      return false;
    }
    try {
      const next = await loadCampaignRegistryPage(filter);
      if (at !== request.current || !ticket.isCurrent()) return false;
      setPage(next); setAuthoring({ chapter: next.canManageChapter, union: next.canManageUnion });
      setArchiveConcealed(false);
      if (next.canManageChapter || next.canManageUnion) setDraftCardShown(true);
      return true;
    } catch (error) {
      if (at === request.current && ticket.isCurrent()) {
        if (isLiveScreenReadRefusal(error)) {
          setAuthoring(null);
          invalidateRegistry();
        }
        setError('The campaigns didn’t load. Try again.');
        refuseDraft.current(error);
      }
      return false;
    }
  }, [filter, invalidateRegistry, providerReadRefused, requests, setArchiveConcealed, setPage, setError, setAuthoring, setDraftCardShown]);
  useEffect(() => { void reread(); return () => { request.current += 1; }; }, [reread, reload]);

  async function loadMore() {
    if (!page?.nextCursor || moreBusy || providerReadRefused) return;
    const at = request.current;
    const ticket = requests.capture();
    setMoreBusy(true);
    try {
      const next = await loadCampaignRegistryPage(filter, page.nextCursor);
      if (at !== request.current || !ticket.isCurrent()) return;
      setPage((current) => {
        if (!current) return next;
        // A campaign that changed state can reappear on a later page; it is
        // listed once, in its latest form.
        const seen = new Set(next.campaigns.map(campaignKey));
        return { ...next, campaigns: [...current.campaigns.filter((item) => !seen.has(campaignKey(item))), ...next.campaigns] };
      });
    } catch (loadMoreError) {
      if (at === request.current && ticket.isCurrent()) {
        if (isLiveScreenReadRefusal(loadMoreError)) {
          request.current += 1;
          setAuthoring(null);
          invalidateRegistry();
          setError('The campaigns didn’t load. Try again.');
          refuseDraft.current(loadMoreError);
        } else {
          setNotice({ text: 'More campaigns didn’t load. Try again.', error: true });
        }
      }
    } finally {
      setMoreBusy(false);
    }
  }

  function confirm(action: CampaignAction, campaign: StaffCampaign, title: string) {
    const copy = CAMPAIGN_CONFIRM[action];
    Alert.alert(t(copy.title), `${title}\n\n${t(copy.body)}`, [
      { text: t('Cancel'), style: 'cancel' },
      { text: t(copy.button), style: action === 'publish' ? 'default' : 'destructive', onPress: () => { void run(action, campaign); } },
    ]);
  }

  function expiredDraftNotice(campaign: StaffCampaign): NativeUiKey {
    const canWrite = campaign.scope === 'union' ? authoring?.union : authoring?.chapter;
    return canWrite && campaign.draftActions?.deleteDraft !== false
      ? 'This draft has expired. Archive it and write a new one.'
      : 'This draft has expired.';
  }

  async function run(action: CampaignAction, campaign: StaffCampaign) {
    await operate(`${action}:${campaignKey(campaign)}`, async () => {
    const current = requests.capture().isCurrent;

    setNotice(null);
    try {
      await changeCampaign(writer, action, campaign);
      if (current()) request.current += 1;
      if (action === 'deleteDraft') setArchiveVersion(version => version + 1);
      setPage(previous => previous ? { ...previous, campaigns: action === 'deleteDraft'
        ? previous.campaigns.filter(item => campaignKey(item) !== campaignKey(campaign))
        : previous.campaigns.map(item => campaignKey(item) === campaignKey(campaign) ? { ...item, state: action === 'publish' ? 'open' : 'closed' } : item) } : previous);
      if (await writer.isCurrent() && current()) void haptics.success();
      setNotice({ text: t(CAMPAIGN_CONFIRM[action].done), error: false });
      await settleBusinessWrite(writer, { current, accepted: () => {}, stale: () => setNotice({ text: t('The change was saved. Tap Refresh to see it.'), error: false }), refresh: reread });
    } catch (error) {
      setNotice({ text: t(campaignActionFailure(error, action, campaign.closesAt, expiredDraftNotice(campaign))), error: true, campaignKey: campaignKey(campaign) });
    }

    });
  }

  const noticeCampaignKey = notice?.campaignKey;
  const noticeHasCard = noticeCampaignKey && !error && page?.campaigns.some((campaign) => campaignKey(campaign) === noticeCampaignKey);
  const options = (Object.keys(CAMPAIGN_FILTERS) as CampaignFilter[]).map((key) => ({
    key,
    label: t(CAMPAIGN_FILTERS[key].label, { count: page?.counts[key] ?? '' }).trimEnd(),
  }));
  return (
    <Screen>
      <Heading>{catalogLabel('Campaigns')}</Heading>
      <Body muted>{t('Write a vote or pulse, choose who can answer, and publish it. The vote ends at the closing time, or earlier if you close it.')}</Body>
      {authoring && draftCardShown ? (
        <CampaignDraftCard canManageChapter={authoring.chapter} canManageUnion={authoring.union} chapterTerm={chapterTerm} listed={page?.campaigns.map((campaign) => campaign.id)} onSaved={() => { setFilter('all'); setReload((value) => value + 1); }} />
      ) : null}
      {/*  (B-43), twin of the website's: the organization's ballots
          and pulses are not in this list for a reader who cannot manage that
          scope. Members still see the ballots on Voting, so the screen says
          where; the phone has no pulse list, so it names ballots only. */}
      {page?.organizationVotesElsewhere ? <Body muted>{t(CAMPAIGNS_ORGANIZATION_VOTES_ELSEWHERE)}</Body> : null}
      <Button label={t('Refresh')} disabled={busy !== null} disabledReason={t('Wait for the current action to finish.')} busy={busy === 'refresh'} variant="quiet" onPress={() => void operate('refresh', async () => { const current = requests.capture().isCurrent; if (await checkBusinessContinuation(writer, current) === 'current') await reread(); })} />
      <ChoiceChips label={t('Filter campaigns')} options={options} value={filter} onChange={setFilter} />
      {notice && !noticeHasCard ? (
        <View accessibilityLiveRegion="polite" accessibilityRole={notice.error ? 'alert' : 'text'}>
          <Body style={notice.error ? { color: theme.destructive } : undefined}>{catalogLabel(notice.text)}</Body>
        </View>
      ) : null}
      {error ? (
        <Card><Heading level={3}>{t('Campaigns unavailable')}</Heading><Body muted>{catalogLabel(error)}</Body><Button label={t('Try again')} onPress={() => { if (providerReadRefused) void app.refresh?.('user-refresh'); setReload((value) => value + 1); }} /></Card>
      ) : page === null ? (
        <StateMessage loading title={t('Loading campaigns')} body={t('Getting the campaigns your role can manage.')} />
      ) : page.campaigns.length === 0 ? (
        <StateMessage title={t(CAMPAIGN_FILTERS[filter].empty)} body={t('A draft you write appears here, ready to publish.')} />
      ) : (
        <>
          {page.campaigns.map((campaign) => {
            const title = inReaderLanguage(language, campaign.titleEn, campaign.titleEs) as string;
            const closes = formatBallotClosingTime(campaign.closesAt, language, viewerZone);
            const rowBusy = busy === `${campaign.state === 'draft' ? 'publish' : 'close'}:${campaignKey(campaign)}`;
            const target = campaign.quorumTarget;
            const deadline = Date.parse(campaign.closesAt);
            const readTurnout = campaign.kind === 'ballot' && campaign.scope === 'chapter'
              && campaign.state === 'open' && campaign.active && target !== null
              && Number.isSafeInteger(target) && target > 0 && deadline > Date.now();
            const quorum = target === null ? null : `${t('Quorum')} ${target}`;
            // #15904: the server never publishes a ballot without a quorum, so a
            // draft that has none says so here instead of offering Publish.
            const needsQuorum = campaign.state === 'draft' && campaign.kind === 'ballot' && target === null && !campaignPublishWithdrawn(campaign.closesAt);
            const stateLabel = campaignStateLabel(campaign.state, deadline, Date.now(), campaign.state === 'draft' && campaignPublishWithdrawn(campaign.closesAt));
            return (
              <Card key={campaignKey(campaign)}>
                <View style={styles.row}>
                  <Text style={[styles.eyebrow, { color: theme.primary }]}>{t(campaign.kind === 'ballot' ? 'Vote' : 'Pulse survey')}</Text>
                  <StatusChip label={t(stateLabel.key)} tone={stateLabel.tone} />
                </View>
                <Heading level={3}>{title}</Heading>
                <Body muted>{campaign.scope === 'union' ? t('All eligible union workers') : nativeChapterText(t('Workers in your campaign'), chapterTerm, language)}</Body>
                <Body muted>{[
                  closes ? t(campaign.state === 'closed' || (campaign.state === 'open' && deadline <= Date.now()) ? 'Closed {when}' : 'Closes {when}', { when: closes }) : null,
                  t(campaign.optionCount === 1 ? '{count} option' : '{count} options', { count: campaign.optionCount }),
                ].filter(Boolean).join(' · ')}{quorum === null ? null : <> · {readTurnout
                  ? <OpenCampaignQuorum ballotId={campaign.id} deadline={deadline} requests={requests} fallback={quorum} />
                  : quorum}</>}</Body>
                {campaign.state === 'draft' && campaignPublishWithdrawn(campaign.closesAt) ? <Notice announce={false}>{t(expiredDraftNotice(campaign))}</Notice> : null}
                {needsQuorum ? <Notice announce={false}>{t('This vote has no quorum, so it cannot be published. Edit the draft on the website to add one.')}</Notice> : null}
                {campaign.draftActions?.unverified ? <Body muted>{t('Vote actions could not be verified. Refresh to try again.')}</Body> : null}
                {campaign.state === 'draft' ? (
                  <View style={styles.actions}>
                    {campaign.draftActions?.publish !== false && !needsQuorum && !campaignPublishWithdrawn(campaign.closesAt) && <Button label={t(rowBusy ? 'Working…' : 'Publish')} accessibilityLabel={t('Publish {title}', { title })} disabled={busy !== null} disabledReason={t('Wait for the current action to finish.')} busy={rowBusy} onPress={() => confirm('publish', campaign, title)} />}
                    {campaign.draftActions?.deleteDraft !== false && <Button label={t('Archive draft')} accessibilityLabel={t('Archive draft {title}', { title })} variant="secondary" busy={busy === `deleteDraft:${campaignKey(campaign)}`} disabled={busy !== null} disabledReason={busy !== null ? t('Another campaign change is still saving. Try again when it finishes.') : undefined} onPress={() => confirm('deleteDraft', campaign, title)} />}
                  </View>
                ) : campaign.state === 'open' && !campaignPublishWithdrawn(campaign.closesAt) ? (
                  // #16165: after the close time there is nothing left to close. The
                  // button waits out the shared five-minute allowance first, so a phone
                  // whose clock runs a little fast cannot take it away from a live vote.
                  // #12821 (android-vp-034, android-advisor-329): Close ends a live
                  // ballot or pulse for every member, so it takes the destructive
                  // style, not the twin of Archive draft and Refresh; it still asks first.
                  <Button label={t(rowBusy ? 'Working…' : 'Close')} accessibilityLabel={t('Close {title}', { title })} variant="destructive" disabled={busy !== null} disabledReason={t('Wait for the current action to finish.')} busy={rowBusy} onPress={() => confirm('close', campaign, title)} />
                ) : null}
                {notice?.campaignKey === campaignKey(campaign) ? (
                  <View accessibilityLiveRegion="polite" accessibilityRole="alert">
                    <Body style={{ color: theme.destructive }}>{notice.text}</Body>
                  </View>
                ) : null}
              </Card>
            );
          })}
          {page.nextCursor ? <Button label={t(moreBusy ? 'Loading…' : 'Show more campaigns')} variant="secondary" busy={moreBusy} onPress={() => { void loadMore(); }} /> : null}
        </>
      )}
      {/* #12411: outside the list branches, so it stays reachable when
          the list is empty (for example after archiving the last draft) and keeps
          its confirmation while the list reloads. */}
      {archiveAllowed ? (
        <ArchivedCampaignDraftsCard key={JSON.stringify([archiveOwner.person, archiveOwner.workspace, campaignScope, registryEpoch])} onRestored={reread} refreshKey={archiveVersion} />
      ) : null}
    </Screen>
  );
}

// ---------------------------------------------------------------- Be heard

//  pull request C (design R-9240D, row C): an unsent report waits through
// a foreground session check on the shared draft hook (memory only), keyed to
// the person, every role set, the hat, the organization and the chapter; any
// confirmed chapter or organization change, sign-out, another account, MFA or
// an authoritative refusal of the sent-reports read retires it. The composer
// needs no read of its own (a failed history read never hid it), so only the
// provider's reads conceal it. A report goes under a key that waits with it, so a
// send with no answer stays locked as unconfirmed (Send again, Discard) until
// a deliberate tap, after an unmount too; nothing is sent again on its own.
// Record 15068: a send waits for its answer with no read deadline, as on the
// website, so a slow report that lands is shown as sent.
const beHeardSurface = defineRetainedSurface<Held<BeHeardDraft>>('be-heard');
const BE_HEARD_EMPTY: BeHeardDraft = { category: null, title: '', details: '' };
// The service names a refusal the server gave, and an incomplete report it
// never sent; anything else (no answer) may have landed.
function beHeardOutcomeUnknown(error: unknown): boolean {
  // Ledger 714: the writer's own refusal before sending, never a copied marker.
  if (error instanceof WriterSessionChanged && businessRpcProvenance(error) === null) return false;
  if (!(error instanceof Error)) return true;
  return error.message !== BE_HEARD_RETIRED && error.message !== BE_HEARD_SEND_REFUSED && error.message !== 'The report is not complete.';
}

// A pushed screen has no + menu, so its availability is not release
// evidence. Ask the same server for this exact person, chapter and hat.
function useFeedbackCutover(app: ReturnType<typeof useApp>, writer: ReturnType<typeof useBusinessWriter>) {
  const scope = writer.userId && writer.userId === app.session?.user.id ? appFeedbackScope(app) : null;
  const focused = useIsFocused();
  // Where the topic goes does not depend on the person's role, so someone
  // with no single role to send under is still asked about it.
  const key = focused ? scope?.key ?? JSON.stringify([writer.userId]) : null;
  const owner = useFeedbackOwner(writer, writer.userId, scope?.login, key);
  const read = useCallback(async () => {
    if (!writer.userId) return 'chapter';
    const route = await feedbackDestination(owner);
    if (route !== 'developers') return route;
    // Retired for everyone, and this person has no role to send under: no
    // topic, no pointer to a + choice they do not have, and nothing failed.
    if (!scope) return 'retired';
    return (await readAppFeedbackContext(owner, scope)).released ? 'developers' : 'suspended';
    // The key contains every field of the scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, owner]);
  const route = useFeedbackDestination(key, read);
  useRefreshFeedbackOnActive(route.retry);
  return route;
}

// The end of the words and buttons a press changed: the page shows it (#16114).
function OutcomeEnd({ outcome, busy }: { outcome: unknown; busy: boolean }) {
  const line = useOutcomeInView(outcome, busy);
  return <View ref={line} collapsable={false} />;
}

export function LiveBeHeardScreen() {
  const { viewerZone } = useSessionViewerTimeZone();
  const { block, relay } = useScreenKeyboardRevealBlocks();
  const reportReveal = block('be-heard-report', { dock: true });
  const { catalogLabel, language, t } = useNativeUi();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, null);
  const theme = useTheme();
  const app = useApp();
  const { dashboard, sampleHat } = app;
  const deskHat = staffDeskHomeRole(app);
  const deskScope = JSON.stringify([dashboard?.member.id ?? '', app.organizationID ?? '', dashboard?.member.chapterID ?? '', deskHat]);
  const practice = Boolean(sampleHat);
  const userID = dashboard?.member.id ?? '';
  const draft = useRetainedDraft<BeHeardDraft>({ surface: beHeardSurface, item: 'report', empty: BE_HEARD_EMPTY, fresh: true });
  const { destination, checking, retry } = useFeedbackCutover(app, writer);
  const chapterTopic = destination === 'chapter';
  const topics = chapterTopic ? BE_HEARD_CATEGORIES : BE_HEARD_CATEGORIES.filter((item) => item.key !== 'app_feedback');
  // A retained draft might predate cutover. Keep the words, but require
  // an explicit new topic before they can go to the chapter.
  const { title, details } = draft.value;
  const category = !chapterTopic && draft.value.category === 'app_feedback' ? null : draft.value.category;
  const refused = useRef(draft.refused);
  refused.current = draft.refused;
  const [sending, setSending] = useBusinessState(false);
  const [operate] = useBusinessOperation<typeof sending>(setSending, false);
  const [notice, setNotice] = useBusinessOutcome('be-heard-live');
  const [sent, setSent] = useBusinessDraftState<BeHeardReport[] | null>(null);
  const [sentError, setSentError] = useBusinessDraftState(false);
  const [reload, setReload] = useBusinessDraftState(0);

  const reads = useRef(0);
  const reread = useCallback(async () => {
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return false;
    const at = ++reads.current;
    setSentError(false);
    try { const reports = await loadMyBeHeardReports(userID); if (at !== reads.current || !ticket.isCurrent()) return false; setSent(reports); }
    catch (error) { if (at === reads.current && ticket.isCurrent()) { setSentError(true); refused.current(error); } return false; }
    return true;
  }, [userID, requests, setSent, setSentError]);
  useEffect(() => { void reread(); return () => { reads.current += 1; }; }, [reread, reload]);

  // #16114: what the last look for an unanswered report found; a new object for
  // each look, so the same words after another press are spoken again.
  const [looked, setLooked] = useBusinessDraftState<{ result: 'absent' | 'unread' } | null>(null);
  const problem = beHeardDraftProblem({ category, title, details });
  async function send(practiceOnly = false) {
    await operate(true, async () => {
    const current = requests.capture().isCurrent;
    if (problem !== null || sending || !draft.shown) return;
    const retrying = draft.pending === 'uncertain';
    // Without the newest report from before, an older one with the same words
    // would pass for this one after a lost answer: it is read first, and nothing
    // is sent when it cannot be.
    if (!retrying && !practiceOnly) {
      let known = sent;
      if (known === null) {
        try { known = await withReadDeadline(loadMyBeHeardReports(userID)); }
        catch { if (current()) setNotice({ text: catalogLabel(BE_HEARD_SEND_FAILED_CONNECTION), error: true }); return; }
        if (!current()) return;
      }
      draft.set({ after: known[0]?.createdAt ?? '', operationKey: newOperationID() });
    }
    // One attempt at a time, held through an unmount and settled after it.
    const attempt = draft.begin();
    if (!attempt) return;

    setNotice(null);
    // #16114: looks for this report among the person's own. One that is there
    // was sent: it is named and the form clears.
    const look = async (): Promise<'found' | 'absent' | 'unread'> => {
      const result = await lookForSaved(writer, current, () => findMySentReport(userID, attempt.value));
      if (typeof result === 'string') { setLooked({ result }); return result; }
      attempt.settle('done');
      setLooked(null);
      void haptics.success();
      setNotice({ text: t('Your report was sent: {title}. {stamp}', { title: result.entry.title, stamp: sentMeta(result.entry.createdAt, viewerZone, language) }), spoken: t('Your report was sent.'), error: false });
      await reread();
      return 'found';
    };
    if (retrying) {
      const earlier = await look();
      if (earlier === 'found') return;
      // Not sent while the list cannot be read: the first send may be there.
      if (earlier === 'unread') { attempt.settle('uncertain'); return; }
    }
    if (practiceOnly) {
      attempt.settle('done');
      setNotice({ text: t('Practice complete. Your report was not sent or saved.'), error: false });
      return;
    }
    try {
      await sendBeHeardReport(writer, attempt.value);
      // A sent report never becomes the next one's silent default.
      attempt.settle('done');
      if (await writer.isCurrent() && current()) void haptics.success();
      setNotice({ text: t('Sent to your campaign. A committee member or campaign lead reads it; a reply is not guaranteed.'), error: false });
      await settleBusinessWrite(writer, { current, accepted: () => {}, stale: () => setNotice({ text: t(BUSINESS_SAVED_STALE), error: false }), refresh: reread });
    } catch (nextError) {
      const unknown = beHeardOutcomeUnknown(nextError);
      const retired = nextError instanceof Error && nextError.message === BE_HEARD_RETIRED;
      if (retired && current()) retry();
      if (unknown) {
        const later = await look();
        if (later === 'found') return;
        attempt.settle('uncertain');
        if (later === 'absent') await reread();
        return;
      }
      attempt.settle({ failed: retired ? 'retired' : 'refused' });
      setNotice({ text: nextError instanceof Error ? catalogLabel(nextError.message) : t('Your report was not sent.'), error: true });
    }

    });
  }

  const inputStyle = [styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }];
  const uncertain = draft.pending === 'uncertain';
  const sendBusy = sending || draft.pending === 'sending';
  const blockedReason = problem ? catalogLabel(problem) : undefined;
  const locked = sending || draft.pending !== false;
  // A refusal held with the report shows after a remount too.
  const heldFailure = notice ? null : draft.failed === 'retired' ? (chapterTopic ? 'Your report was not sent.' : BE_HEARD_RETIRED)
    : draft.failed === 'refused' ? BE_HEARD_SEND_REFUSED : null;
  const uncertaintyText = !uncertain ? null
    : looked?.result === 'absent' ? t('We could not confirm your report was sent. We read What you sent again and it is not there. Send again looks once more before it sends.')
      : looked?.result === 'unread' ? t('We could not confirm your report was sent, and What you sent could not be read. When you are connected, Send again looks there first, so it is not sent twice.')
        : t('We could not confirm your report was sent. Send again looks in What you sent first, so it is not sent twice.');
  useAlertAnnouncement(sendBusy ? null : uncertaintyText, looked);
  const uncertaintyNotice = uncertaintyText ? <Body accessibilityRole="alert">{uncertaintyText}</Body> : null;
  const validationNotice = blockedReason ? <Body muted>{blockedReason}</Body> : null;
  const refusalNotice = heldFailure ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{catalogLabel(heldFailure)}</Body> : null;
  // Spoken on both phones: a live region reaches TalkBack only (#10918).
  const noticeText = notice ? chapterTopic && draft.failed === 'retired' ? t('Your report was not sent.') : notice.text : null;
  useAlertAnnouncement(sendBusy ? null : noticeText === notice?.text ? notice?.spoken ?? noticeText : noticeText, notice);
  const sendNotice = notice ? (
    <View accessibilityRole={notice.error ? 'alert' : 'text'}>
      <Body style={notice.error ? { color: theme.destructive } : undefined}>{noticeText}</Body>
    </View>
  ) : null;
  const dockNotice = uncertaintyNotice || validationNotice || refusalNotice || sendNotice
    ? <>{uncertaintyNotice}{validationNotice}{refusalNotice}{sendNotice}</>
    : null;
  return (
    <Screen>
      {relay}
      <Heading>{catalogLabel('Be heard')}</Heading>
      {chapterTopic ? <Body muted>{t('Report a worksite issue, raise a safety concern, ask a question, or send app feedback to your campaign.')}</Body>
        : destination === 'developers' ? <Body muted>{t('To reach Union Ground instead of your campaign, tap + on any tab and choose App feedback.')}</Body>
          : checking || destination === 'retired' ? null : <><Body accessibilityRole="alert">{t('We could not verify App feedback. Try again or update the app. You can still report other topics.')}</Body>
            <Button label={t('Try again')} variant="secondary" onPress={retry} /></>}
      <Card><Body>{catalogLabel(BE_HEARD_READERS)}</Body><Body muted>{catalogLabel(BE_HEARD_RETENTION)}</Body><Body muted>{catalogLabel(BE_HEARD_URGENT_ROUTE)}</Body></Card>
      {/* Nothing held shows while the session check is unresolved. */}
      {draft.shown ? <View {...reportReveal.block} style={styles.reportForm}>
      {practice ? <Body fitWords>{t('Demo practice: your report is not sent or saved.')}</Body> : null}
      <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Choose one topic')}</Text>
      <ChoiceChips label={t('Topic')} options={topics.map((item) => ({ ...item, label: catalogLabel(item.label) }))} value={category} onChange={(next) => draft.set({ category: next })} />
      {/* #12809 (ios-steward-446, ios-coordinator-379, ios-advisor-371, android-advisor-294):
          each field keeps a visible label, so its purpose stays after typing. */}
      <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Title')}</Text>
      <TextInput
        {...reportReveal.fieldFor('title')}
        accessibilityLabel={t('Title')}
        maxLength={BE_HEARD_TITLE_MAX}
        keyboardAppearance={theme.appearance}
        selectionColor={theme.primary}
        value={title}
        onChangeText={(next) => draft.set({ title: next })}
        editable={!locked}
        placeholder={t('A few words about it')}
        placeholderTextColor={theme.quietForeground}
        style={inputStyle}
      />
      </View>
      <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Your message')}</Text>
      <TextInput
        {...reportReveal.fieldFor('details')}
        accessibilityLabel={t('Your message')}
        multiline
        maxLength={BE_HEARD_DETAILS_MAX}
        keyboardAppearance={theme.appearance}
        selectionColor={theme.primary}
        value={details}
        onChangeText={(next) => draft.set({ details: next })}
        editable={!locked}
        placeholder={t('What should the campaign know?')}
        placeholderTextColor={theme.quietForeground}
        style={[...inputStyle, styles.multiline]}
      />
      <LengthCounter value={details} max={BE_HEARD_DETAILS_MAX} showFromStart />
      </View>
      {!reportReveal.docked ? uncertaintyNotice : null}
      <ActionsWithDock reveal={reportReveal} notice={dockNotice} style={styles.reportForm}>
        <Button label={t(practice ? 'Practice sending' : sendBusy ? 'Sending…' : uncertain ? 'Send again' : 'Send to the campaign')}
          busy={sendBusy} disabled={problem !== null} disabledReason={blockedReason} disabledReasonInline={false} onPress={() => { void send(practice); }} />
        {uncertain ? <Button label={t('Discard this report')} variant="secondary" disabled={sending} disabledReason={t('Wait for the current action to finish.')} onPress={() => { draft.discard(); setNotice(null); setLooked(null); }} /> : null}
      </ActionsWithDock>
      {!reportReveal.docked ? <>{validationNotice}{refusalNotice}{sendNotice}</> : null}
      </View> : <>{sendNotice}<SavedWorkWaiting failure={draft.readFailure} /></>}
      {/* #13433: the chapter desk's reports by type, above the list, as on the website's Voice panel. */}
      <OutcomeEnd outcome={reportReveal.docked ? null : uncertain ? looked : notice} busy={sendBusy} />
      {showsChapterReportsByType(deskHat, app.chapterRoles)
        ? <ChapterReportsByType key={deskScope} groupStep={deskHat === 'steward'} refresh={sent?.map((report) => report.id).join('|') ?? ''} /> : null}
      <Heading level={2}>{t('What you sent')}</Heading>
      {sentError ? (
        <Card><Body muted>{t('Your sent reports didn’t load.')}</Body><Button label={t('Try again')} variant="secondary" onPress={() => setReload((value) => value + 1)} /></Card>
      ) : sent === null ? (
        <StateMessage loading title={t('Loading your reports')} body={t('Getting the reports you sent.')} />
      ) : sent.length === 0 ? (
        <StateMessage compact title={t('Nothing sent yet')} body={t('Reports you send appear here with their status.')} />
      ) : (
        <>
          <Body>{t('This list shows up to {limit} of your most recently sent reports.', { limit: BE_HEARD_SENT_LIMIT })}</Body>
          {sent.map((report) => (
            <Card key={report.id}>
              <View style={styles.row}>
                <Text style={[styles.eyebrow, { color: theme.primary }]}>{catalogLabel(beHeardCategoryLabel(report.category))}</Text>
                <StatusChip label={catalogLabel(beHeardStatusLabel(report.status))} />
              </View>
              <Heading level={3}>{report.title}</Heading>
              {/* The send time Be heard has shown since REQ-UNIONGROUND-LOVABLE-AUDIT-NATIVE-FIXES-BALLOT-FIRST-20261103. */}
              <Body muted>{sentMeta(report.createdAt, viewerZone, language)}</Body>
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}

// ---------------------------------------------------------------- Search

const LIVE_SEARCH_SCOPES: readonly { key: 'all' | LiveSearchScope; label: NativeUiKey }[] = [
  { key: 'all', label: 'All' },
  { key: 'cases', label: 'Issues' },
  { key: 'forms', label: 'Forms' },
  { key: 'events', label: 'Meetings' },
  { key: 'rights', label: 'Rights' },
  { key: 'ballots', label: 'Votes' },
];
const LIVE_SEARCH_RECENTS_CAP = 3;
// #12837 (android-member-315, android-steward-371, android-coordinator-305,
// android-advisor-298): "Showing 3 of 193" led nowhere. With nothing typed,
// each press of Show more adds this many more of the searchable items.
const LIVE_SEARCH_MORE_STEP = 20;
const SOURCE_NAMES: Record<'en' | 'es', Record<LiveSearchScope, string>> = {
  en: { cases: 'issues', forms: 'forms', events: 'meetings', rights: 'rights articles', ballots: 'votes' },
  es: { cases: 'asuntos', forms: 'formularios', events: 'reuniones', rights: 'artículos sobre derechos', ballots: 'votaciones' },
};

// Record 12808 (ios-vp-339, android-advisor-297) and standards 2.8: a case
// result put its stage in the grey caption beside its type, so a closed case
// read as live as its open neighbours. The stage is now a status pill: a
// finished case is neutral, a live stage info.
type SearchCaseStage = { type: string; step: string; tone: StatusTone };

function searchCaseStage(item: object): SearchCaseStage | undefined {
  const stage: unknown = 'caseStage' in item ? item.caseStage : undefined;
  return stage && typeof stage === 'object' && 'step' in stage ? stage as SearchCaseStage : undefined;
}

// The drawer's own rows for these three can carry an organization's names.
function isChapterTool(item: HatFunction) { return item.href === '/feature/chapter' && item.label === 'My campaign'; }
function isCasesTool(item: HatFunction) { return item.href === '/feature/cases' && item.key === 'cases'; }
function isRightsTool(item: HatFunction) { return item.href === '/feature/rights' && item.key === 'rights'; }

export function LiveSearchScreen() {
  const { block, relay } = useScreenKeyboardRevealBlocks();
  const reveal = block('search-scope', { dock: true });
  const { catalogLabel, language, locale, t } = useNativeUi();
  const app = useApp();
  const caseTypes = useOrganizationCaseTypes(app);
  const theme = useTheme();
  const router = useRouter();
  const { dashboard } = app;
  const providerReadRefused = useSyncExternalStore(
    subscribeResumeDrafts,
    () => resumeDraftReadsFailed() === 'refused',
    () => false,
  );
  const searchScope = useMemo(
    () => staffAuthorityScopeKey(app, [chapterMembershipRoleGrants(app), providerReadRefused]),
    [app, providerReadRefused],
  );
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'all' | LiveSearchScope>('all');
  const [recentLimit, setRecentLimit] = useState(LIVE_SEARCH_RECENTS_CAP);
  // A new scope starts again from its first few items.
  const chooseScope = useCallback((next: 'all' | LiveSearchScope) => { setScope(next); setRecentLimit(LIVE_SEARCH_RECENTS_CAP); }, []);
  const [indexSnapshot, setIndexSnapshot] = useState<{ scope: string; value: LiveSearchIndex } | null>(null);
  const [failedSnapshot, setFailedSnapshot] = useState<{ scope: string; value: boolean }>({ scope: searchScope, value: false });
  const [reload, setReload] = useState(0);
  const index = !providerReadRefused && indexSnapshot?.scope === searchScope ? indexSnapshot.value : null;
  const { zones, viewerZone } = useSessionViewerTimeZone(reload);
  const chapterId = selectedChapterIDFromApp(app);
  // The open chapter's member clock takes precedence over the home clock.
  const eventZone: string = chapterId ? homeViewerTimeZone(zones, chapterId) : viewerZone;
  const failed = providerReadRefused || (failedSnapshot.scope === searchScope && failedSnapshot.value);

  const isFocused = useIsFocused();
  useEffect(() => {
    if (isFocused) return () => Keyboard.dismiss();
  }, [isFocused]);

  useEffect(() => {
    let active = true;
    if (providerReadRefused) {
      setIndexSnapshot(null);
      setFailedSnapshot({ scope: searchScope, value: true });
      return () => { active = false; };
    }
    setIndexSnapshot((current) => (current?.scope === searchScope ? current : null));
    setFailedSnapshot({ scope: searchScope, value: false });
    void loadLiveSearchIndex().then((next) => {
      if (active) setIndexSnapshot({ scope: searchScope, value: next });
    }).catch(() => {
      if (active) {
        setIndexSnapshot(null);
        setFailedSnapshot({ scope: searchScope, value: true });
      }
    });
    return () => { active = false; };
  }, [providerReadRefused, reload, searchScope]);

  const haystack = useMemo(() => {
    const rows: (LiveSearchRow & { storedBody?: string; caseStage?: SearchCaseStage; reference?: string })[] = (dashboard?.cases ?? []).map((item) => {
      const { type, step } = memberCaseLabels(item, (label) => nativeCatalogLabel(language, label), { catalog: caseTypes, language });
      return {
        id: `cases:${item.id}`,
        scope: 'cases',
        // #12812 (ios-admin-096, item 1 B): the title is the subject; the number is said once, in the grey line.
        title: item.title,
        reference: item.reference,
        body: `${type} · ${step}`,
        caseStage: { type, step, tone: caseStageTone(item) },
        // Keep the original search terms available after translating the row.
        storedBody: `${item.caseType} · ${memberCaseStep(item)}`,
        href: `/issue/${item.id}`,
      };
    });
    const t = nativeUiText(language);
    const indexed = (index?.rows ?? []).map((row) => {
      if (row.ballot) {
        const { closesAtMs, closed, titleEs } = row.ballot;
        const when = formatBallotClosingTime(closesAtMs, language, viewerZone, closed);
        const title = inReaderLanguage(language, row.title, titleEs) as string;
        const alternateTitle = title === row.title ? titleEs : row.title;
        return {
          ...row,
          title,
          ...(alternateTitle && alternateTitle !== title ? { alternateTitle } : {}),
          body: when ? t(closed ? 'Closed {when}' : 'Closes {when}', { when }) : t(closed ? 'Closed' : 'Voting is open'),
        };
      }
      if (row.form) {
        const name = inReaderLanguage(language, row.form.name, row.form.nameEs) as string;
        const status = row.formStatusKey;
        return {
          ...row,
          title: name ?? t('Form name unavailable'),
          body: t(status ?? row.form.status ?? 'Status unavailable'),
          ...(status ? { storedBody: status } : {}),
        };
      }
      const day = row.scope === 'events' ? eventSearchDay(row, eventZone) : null;
      return day
        ? { ...row, body: [deviceCalendarDay(day, locale, { dateOnly: true }), row.body].filter(Boolean).join(' · ') }
        : row;
    });
    return [...rows, ...indexed];
  }, [caseTypes, dashboard, eventZone, index, language, locale, viewerZone]);
  // Record #14728: with All chosen, typed text also finds a tool the drawer
  // lists for this role and chapter, by its name or the drawer's own search
  // words, and tools come first.
  const { chapterRoles, organizationRoles, coordinatorNotices, duesContext } = app;
  const runsDues = duesContext?.runsDues ?? null;
  const issuesReleased = useWorkplaceIssuesReleased();
  const toolGroups = useMemo(() => withoutHeldWorkplaceIssueGroups(searchableToolGroups(chapterRoles, organizationRoles, coordinatorNotices, runsDues), issuesReleased), [chapterRoles, organizationRoles, coordinatorNotices, runsDues, issuesReleased]);
  const toolItems = toolGroups.flatMap((group) => group.items);
  // The drawer's names: an organization's own menu labels, its chapter word, and Settings for the account row.
  const { chapterTerm, casesLabel, rightsLabel } = useMemberNavigationLabels({
    chapter: toolItems.some(isChapterTool),
    cases: toolItems.some(isCasesTool) && language === 'en',
    rights: toolItems.some(isRightsTool) && language === 'en',
  });
  const tools = useMemo(() => scope === 'all' ? matchingSearchTools(toolGroups, query, (item) => {
    if (isChapterTool(item)) return nativeChapterText(t('My campaign'), chapterTerm, language);
    if (isCasesTool(item) && casesLabel) return casesLabel;
    if (isRightsTool(item) && rightsLabel) return rightsLabel;
    if (item.key === 'settings' && item.href === '/account') return t('Settings');
    return catalogLabel(item.label);
  }) : [], [casesLabel, catalogLabel, chapterTerm, language, query, rightsLabel, scope, t, toolGroups]);
  const needle = query.trim();
  const scoped = scope === 'all' ? haystack : haystack.filter((item) => item.scope === scope);
  const records = needle ? scoped.filter((item) => (
    searchFinds(needle, `${item.title} ${item.body}`)
    || ('alternateTitle' in item && searchFinds(needle, `${item.alternateTitle} ${item.body}`))
    || ('storedBody' in item && searchFinds(needle, `${item.title} ${item.storedBody}`))
    || ('reference' in item && typeof item.reference === 'string' && searchFinds(needle, item.reference))
  )) : scoped.slice(0, recentLimit);
  const results = needle ? [...tools, ...records] : records;
  const unavailable = (index?.unavailable ?? []).filter((source) => scope === 'all' || scope === source);
  const full = index ? LIVE_SEARCH_SOURCES.filter((source) => (scope === 'all' || scope === source) && index.rows.filter((row) => row.scope === source).length >= LIVE_SEARCH_SOURCE_LIMIT) : [];
  const open = useCallback((href: string) => { router.push(href as never); }, [router]);
  const searchPending = index === null && !failed && scope !== 'cases';
  const countKnown = scope === 'cases' || (index !== null && !failed && unavailable.length === 0);

  const failure = failed ? <Body muted>{t('Search didn’t load. Your issues are still searchable.')}</Body> : null;
  const partialFailure = unavailable.length ? <Body muted>{t('These didn’t load, so they are not searched: {sources}.', { sources: unavailable.map((source) => SOURCE_NAMES[language][source]).join(', ') })}</Body> : null;
  const retry = failed || unavailable.length ? <Button label={t('Try again')} variant="secondary" onPress={() => { if (providerReadRefused) void app.refresh?.('user-refresh'); setReload((value) => value + 1); }} /> : null;

  return (
    <Screen>
      {relay}
      <Heading>{catalogLabel('Search')}</Heading>
      <Body muted>{t('Search the tools, issues, forms, meetings, rights articles and votes you can already open.')}</Body>
      <View {...reveal.block} style={styles.field}>
        <TextInput
          {...reveal.field}
          accessibilityLabel={t('Search')}
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          returnKeyType="search"
          value={query}
          onChangeText={setQuery}
          placeholder={t('Overtime or an issue number')}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        />
        <ActionsWithDock reveal={reveal} notice={failure || partialFailure ? <>{failure}{partialFailure}</> : null} style={styles.actions}>
          {reveal.docked ? retry : null}
          <ChoiceChips label={t('Search in')} options={LIVE_SEARCH_SCOPES.map((item) => ({ ...item, label: t(item.label) }))} value={scope} onChange={chooseScope} />
          {failed && !reveal.docked ? <Card>{failure}{retry}</Card> : null}
        </ActionsWithDock>
      </View>
      {!failed && index === null && scope !== 'cases' ? (
        <StateMessage loading skeletonRows={1} title={t('Loading search')} body={t('Getting the records you can open.')} />
      ) : null}
      {!reveal.docked && partialFailure ? <Card>{partialFailure}{failed ? null : retry}</Card> : null}
      {needle && full.length ? <Body muted>{t('Only the latest {limit} {sources} are searched here.', { limit: LIVE_SEARCH_SOURCE_LIMIT, sources: full.map((source) => SOURCE_NAMES[language][source]).join(', ') })}</Body> : null}
      {countKnown ? <Text accessibilityRole="header" style={[styles.eyebrow, { color: theme.mutedForeground }]}>
        {needle ? t(results.length === 1 ? '{count} result' : '{count} results', { count: results.length })
          : results.length < scoped.length ? t('Showing {shown} of {total}', { shown: results.length, total: scoped.length }) : t('Items you can search')}
      </Text> : null}
      {/* "No matches" waits until every source has answered successfully; until then only
          cases have been searched (#8654). */}
      {results.length === 0 ? (searchPending
        ? <Body muted>{t('No issue matches yet. Forms, meetings, rights articles and votes are still loading.')}</Body>
        : countKnown ? <StateMessage title={t('No matches you can open')} body={t('Try another word from a tool, issue, form, meeting, rights article or vote.')} /> : null) : <SearchResultList>{results.map((item, index) => {
        const stage = searchCaseStage(item);
        const parts = searchRowParts(item, t, stage);
        const row = presentSearchRow(item, parts.spoken);
        const drawn = <SearchResultRow mark={parts.mark} title={item.title} meta={parts.meta} stage={stage ? { step: stage.step, tone: stage.tone } : null} opens={row.kind === 'pressable'} />;
        if (row.kind === 'pressable') {
          return (
            <Pressable key={item.id} accessibilityRole={row.accessibilityRole} accessibilityLabel={row.accessibilityLabel} onPress={() => { void haptics.select(); pressSearchRow(row, open); }} style={({ pressed }) => [searchRowEdge(index === 0, theme.border), pressed ? { backgroundColor: theme.muted } : null]}>
              {drawn}
            </Pressable>
          );
        }
        return (
          <View key={item.id} accessible accessibilityRole={row.accessibilityRole} accessibilityLabel={row.accessibilityLabel} style={searchRowEdge(index === 0, theme.border)}>
            {drawn}
          </View>
        );
      })}</SearchResultList>}
      {!needle && countKnown && results.length > 0 && results.length < scoped.length ? (
        <Button
          label={t('Show {count} more', { count: Math.min(LIVE_SEARCH_MORE_STEP, scoped.length - results.length) })}
          variant="secondary"
          onPress={() => setRecentLimit((value) => value + LIVE_SEARCH_MORE_STEP)}
        />
      ) : null}
    </Screen>
  );
}

// ---------------------------------------------------------------- Casework (steward desk)

// The steward's own Workload log row sits with the desk sections (W2B).
const STEWARD_DESK_SECTIONS = STAFF_HAT_FUNCTIONS.steward.filter((item) => item.key.startsWith('steward-') || item.key === 'events-desk' || item.key === 'workload');

// TEST-UNIONGROUND-PHONE-COORDINATOR-SCREENS-DEVICE-READ-AFTER-14903-20261219
// (#14909): at the largest text the case queue and Active cases split a case
// reference mid-number ("GR-2026-828 / 97") and a step name mid-word
// ("Superviso / r meeting"). The reference keeps the whole-word fit as the
// desk card's kicker does; beside the status chip it reads only wrapped
// layouts, as a Button label does (useWordFit 'wrapped').
function CaseReference({ text, line = 'layout' }: { text: string; line?: WordFitLine }) {
  const theme = useTheme();
  const fit = useWordFit(true, text, styles.eyebrow, 'heading', line);
  return <Text key={fit.remountKey} onLayout={fit.onLayout} onTextLayout={fit.onTextLayout} allowFontScaling={fit.allowFontScaling}
    style={[styles.eyebrow, { color: theme.primary }, fit.style]}>{text}</Text>;
}

function ChapterCaseCard({ item, zone, onOpen }: { item: ChapterCaseRow; zone: string; onOpen: (id: string) => void }) {
  const { catalogLabel, language, t } = useNativeUi();
  const caseTypes = useOrganizationCaseTypes(useApp());
  // Record 12812 (ios-steward-048, ios-coordinator-259): English showed the
  // stored key ('resolved', 'in_review'); both languages now read its label.
  const status = catalogLabel(readableRecordKey(item.status));
  // Ledger 1021: a step can be typed by a steward. Only an app-known stage
  // goes through the catalogue; other step text stays exactly as entered.
  const labels = memberCaseLabels(item, catalogLabel, { catalog: caseTypes, language });
  const title = item.title ?? caseRowLine(item.caseType ? labels.type : catalogLabel('Issue'), labels.step);
  const updatedMeta = evidenceUpdatedMeta(item.updatedAt, zone, language);
  // The queue's rows carry the Steward on the case; a coordinator who hands
  // out cases sees which one still waits without opening every row.
  const steward = item.stewardID === undefined || item.status !== 'active' ? null
    : item.stewardID === null ? t('No committee member yet') : item.stewardName ? t('Assigned committee member: {name}', { name: item.stewardName }) : null;
  const meta = [item.chapterName, steward, updatedMeta].filter(Boolean).join(' · ');
  return (
    <CaseRowPressable reference={item.reference} visible={[status, title, meta]} onPress={() => { void haptics.select(); onOpen(item.id); }}>
      {({ pressed }) => (
        <Card style={{ opacity: pressed ? 0.82 : 1 }}>
          <CaseRowOpens>
            <View style={styles.row}>
              <CaseReference text={item.reference} line="wrapped" />
              <StatusChip label={status} />
            </View>
            <Heading level={3} fitWords>{title}</Heading>
            {item.chapterName ? <Body fitWords>{item.chapterName}</Body> : null}
            {steward ? item.stewardID === null ? <StatusPill label={steward} tone="due" /> : <Body fitWords>{steward}</Body> : null}
            <Body muted fitWords>{updatedMeta}</Body>
          </CaseRowOpens>
        </Card>
      )}
    </CaseRowPressable>
  );
}

// lookahead (#12335 line 2): the Casework desk reads one row past its first
// page so it offers older cases only when some exist; the Case queue keeps
// its read as it was.
// held (#16739): the key of the roles the rows were read under (useStaffPageKey).
// Rows of another key are not shown, from the first drawing on, and are read again.
function useChapterCases(lookahead = false, held = ''): { chapterID: string | null; cases: ChapterCaseRow[] | null; more: boolean; error: string | null; retry: () => void } {
  const { dashboard } = useApp();
  const chapterID = dashboard?.member.chapterID ?? null;
  const [page, setPage] = useState<{ held: string; rows: ChapterCaseRow[]; more: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    setPage(null);
    setError(null);
    const read = lookahead ? loadChapterCasesWithMore(chapterID) : loadChapterCases(chapterID).then((rows) => ({ rows, more: false }));
    void read.then(({ rows, more }) => {
      if (active) setPage({ held, rows, more });
    }).catch((nextError: unknown) => {
      if (active) setError(nextError instanceof Error && nextError.message.startsWith('Select a campaign') ? nextError.message : 'The campaign’s issues didn’t load. Try again.');
    });
    return () => { active = false; };
  }, [chapterID, held, lookahead, reload]);
  const shown = page?.held === held ? page : null;
  return { chapterID, cases: shown?.rows ?? null, more: shown?.more ?? false, error, retry: () => setReload((value) => value + 1) };
}

export function LiveCaseworkDeskScreen() {
  const { viewerZone } = useSessionViewerTimeZone();
  const { catalogLabel, t } = useNativeUi();
  const router = useRouter();
  const shutOffEnabled = useMemberOrganizationSwitchRead(SHUT_OFF_AND_LEGAL_THREAT_SWITCH, false) === true;
  const issuesReleased = useWorkplaceIssuesReleased();
  const payPatterns = useMemberOrganizationSwitchRead('features.intelligence.pay_practice_signals', false) === true;
  // #16739: the server answers by every role a person holds, not by the one they
  // look through. A Steward who was also a coordinator loses the chapter's other
  // cases with that role; what they are typing on this desk stays.
  const held = useStaffPageKey('casework-desk').key;
  const { chapterID, cases, more, error, retry } = useChapterCases(true, held);
  return (
    <Screen>
      <Heading>{catalogLabel('Committee desk')}</Heading>
      <Body muted>{t('The committee work, with the campaign’s issues below.')}</Body>
      <StaffCaseIntake role="steward" onChanged={retry} payPatterns={payPatterns} />
      <PairedCards>
        <UnassignedChapterCases key={held} onChanged={retry} />
        {withoutHeldWorkplaceIssues(STEWARD_DESK_SECTIONS, issuesReleased).map((item) => {
          const label = catalogLabel(item.label);
          const hint = item.blurb && catalogLabel(item.blurb);
          return (
            <Pressable key={item.key} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} onPress={() => { void haptics.select(); router.push(item.href as never); }}>
              {({ pressed }) => <Card style={{ opacity: pressed ? 0.82 : 1 }}><Heading level={3}>{label}</Heading>{hint ? <Body muted>{hint}</Body> : null}</Card>}
            </Pressable>
          );
        })}
      </PairedCards>
      <StewardGroupDirectory />
      <Heading level={2}>{t('Campaign issues')}</Heading>
      <Body muted>{t('Current issues in your selected campaign.')}</Body>
      {error ? (
        <Card><Body muted>{catalogLabel(error)}</Body><Button label={t('Try again')} variant="secondary" onPress={retry} /></Card>
      ) : cases === null ? (
        <StateMessage loading title={t('Loading issues')} body={t('Getting the campaign’s issues.')} />
      ) : cases.length === 0 ? (
        <StateMessage compact title={t('No issues yet')} body={t('Issues opened in this campaign appear here.')} />
      ) : <>
        {cases.map((item) => <ChapterCaseCard key={item.id} item={item} zone={viewerZone} onOpen={(id) => router.push(`/issue/${id}` as never)} />)}
        <CaseworkOlderCases viewerZone={viewerZone} chapterID={chapterID} newest={cases} hasOlder={more} onOpen={(id) => router.push(`/issue/${id}` as never)} />
      </>}
    </Screen>
  );
}

// ---------------------------------------------------------------- Case queue (coordinator desk)

const CASE_HISTORY_COPY = {
  en: {
    load: 'Load older issues',
    error: 'Older issues didn’t load. Try again.',
    done: 'No more issues to load.',
  },
  es: {
    load: 'Cargar asuntos anteriores',
    error: 'No se cargaron los asuntos anteriores. Inténtalo de nuevo.',
    done: 'No quedan más asuntos para cargar.',
  },
};

function chapterCaseCursor(rows: ChapterCaseRow[]): ChapterCaseCursor | null {
  const last = rows.at(-1);
  return rows.length === CHAPTER_CASE_LIMIT && last ? { updatedAt: last.updatedAt, id: last.id } : null;
}

function ChapterCaseHistory({ chapterID, newest, viewerZone, onOpen }: { viewerZone: string; chapterID: string | null; newest: ChapterCaseRow[]; onOpen: (id: string) => void }) {
  const { language, t } = useNativeUi();
  const copy = CASE_HISTORY_COPY[language];
  const [rows, setRows] = useState(() => newest.filter((item) => item.status !== 'active'));
  const [cursor, setCursor] = useState(() => chapterCaseCursor(newest));
  const [status, setStatus] = useState<'idle' | 'error' | 'done'>('idle');
  const [busy, setBusy] = useState(false);
  const [run] = useBusinessOperation<boolean>(setBusy, false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function loadOlder() {
    if (!cursor || !mounted.current) return;
    await run(true, async () => {
      setStatus('idle');
      try {
        const next = await withReadDeadline(loadOlderChapterCases(chapterID, cursor));
        if (!mounted.current) return;
        setRows((previous) => {
          const seen = new Set(previous.map((item) => item.id));
          return [...previous, ...next.filter((item) => !seen.has(item.id))];
        });
        const nextCursor = chapterCaseCursor(next);
        setCursor(nextCursor);
        if (!nextCursor) setStatus('done');
      } catch {
        if (mounted.current) setStatus('error');
      }
    });
  }

  if (!rows.length && !cursor && status === 'idle') return null;
  return <>
    <Heading level={2}>{t('Other issues')}</Heading>
    {rows.map((item) => <ChapterCaseCard key={item.id} item={item} zone={viewerZone} onOpen={onOpen} />)}
    {status === 'error' ? <Notice>{copy.error}</Notice> : null}
    {status === 'done' ? <Notice tone="good">{copy.done}</Notice> : null}
    {cursor ? <Button label={copy.load} busy={busy} variant="secondary" onPress={() => void loadOlder()} /> : null}
  </>;
}

// #12335 line 2: the steward Casework desk's Chapter cases list shows the
// chapter's newest cases of every status; this continues it with the older
// ones, every status, walked by creation time so a case edited between reads
// is neither skipped nor shown twice (loadEarlierChapterCases).
function CaseworkOlderCases({ chapterID, newest, hasOlder, viewerZone, onOpen }: { viewerZone: string; chapterID: string | null; newest: ChapterCaseRow[]; hasOlder: boolean; onOpen: (id: string) => void }) {
  const { language } = useNativeUi();
  const copy = CASE_HISTORY_COPY[language];
  const [rows, setRows] = useState<ChapterCaseRow[]>([]);
  const [started, setStarted] = useState(false);
  const [cursor, setCursor] = useState<EarlierCaseCursor | null>(null);
  const [status, setStatus] = useState<'idle' | 'error' | 'done'>('idle');
  const [busy, setBusy] = useState(false);
  const [run] = useBusinessOperation<boolean>(setBusy, false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // The first page's look-ahead row, then each older page's, say whether more exist.
  const more = started ? cursor !== null : hasOlder;

  async function loadOlder() {
    if (!more || !mounted.current) return;
    await run(true, async () => {
      setStatus('idle');
      try {
        const page = await withReadDeadline(loadEarlierChapterCases(chapterID, newest, started ? cursor : null));
        if (!mounted.current) return;
        setRows((previous) => {
          const seen = new Set([...newest, ...previous].map((item) => item.id));
          return [...previous, ...page.rows.filter((item) => !seen.has(item.id))];
        });
        setStarted(true);
        setCursor(page.next);
        if (!page.next) setStatus('done');
      } catch {
        if (mounted.current) setStatus('error');
      }
    });
  }

  return <>
    {rows.map((item) => <ChapterCaseCard key={item.id} item={item} zone={viewerZone} onOpen={onOpen} />)}
    {status === 'error' ? <Notice>{copy.error}</Notice> : null}
    {status === 'done' ? <Notice tone="good">{copy.done}</Notice> : null}
    {more ? <Button label={copy.load} busy={busy} variant="secondary" onPress={() => void loadOlder()} /> : null}
  </>;
}

export function LiveCaseQueueScreen({ source }: { source?: string }) {
  const { session, dashboard, organizationID, chosenStaffRole, mode, sessionRestricted, authorizedRoles, notificationHistoryScope } = useApp();
  // #12047: the role in use, as Home and Work read it: the pick, else the one
  // staff role the account holds. A coordinator who never had to pick (and the
  // demo Coordinator) works as Coordinator too.
  const staffRole = staffDeskHomeRole({ mode, sessionRestricted, chosenStaffRole, authorizedRoles });
  const chapterID = dashboard?.member.chapterID;
  const canFilter = staffRole === 'coordinator' && authorizedRoles?.includes('coordinator') && !!session?.user.id;
  // The provider's history scope changes on a replacement login, even for
  // the same account, but stays stable through ordinary token refreshes.
  const scope = JSON.stringify([notificationHistoryScope, session?.user.id, dashboard?.member.id, chapterID, organizationID, chosenStaffRole, staffRole, sessionRestricted, canFilter]);
  return <ScopedCaseQueue key={JSON.stringify([scope, source])} source={source} chapter={canFilter ? chapterID : null} loading={!dashboard} />;
}

// #14646 area 4: a queue view that needs the selected chapter says so with the
// shared state message and a working Refresh, and shows the loading message,
// not the refusal, while the workspace is still loading.
function UnconfirmedQueueChapter({ loading }: { loading: boolean }) {
  const { t } = useNativeUi();
  // The app's refresh re-reads the selected chapter; the queue above remounts
  // on the new scope, so nothing here needs to retry.
  const { refreshingSelection, refreshSelection } = useQueueSelectionRefresh(() => undefined);
  return <Screen>
    {loading
      ? <StateMessage loading fitWords title={t('Loading the queue')} body={t('Getting your latest information.')} />
      : <StateMessage
        title={t('Your selected campaign could not be confirmed.')}
        body={t('Refresh to load the queue for the selected campaign.')}
        action={<Button label={t('Refresh')} variant="secondary" busy={refreshingSelection} onPress={() => void refreshSelection()} />}
      />}
  </Screen>;
}

function ScopedCaseQueue({ chapter, source, loading = false }: { chapter?: string | null; source?: string; loading?: boolean }) {
  const { catalogLabel, t } = useNativeUi();
  const [caseChanges, setCaseChanges] = useState(0);
  if (source && !chapter) return <UnconfirmedQueueChapter loading={loading} />;
  if (source === 'funnel' && chapter) return <Screen><CoordinatorFunnel chapter={chapter} /></Screen>;
  if (source === 'cases' || source === 'deadlines') return <Screen>
    <Heading>{catalogLabel(source === 'cases' ? 'Active issues' : 'Upcoming deadlines')}</Heading>
    {source === 'cases' && <StaffCaseIntake role="coordinator" onChanged={() => setCaseChanges((value) => value + 1)} />}
    <CaseQueueVisit key={caseChanges} section={source} />
  </Screen>;
  return (
    <Screen>
      <Heading>{catalogLabel('Issue queue')}</Heading>
      <Body muted>{t('Your Issue queue: active issues and the step deadlines coming up.')}</Body>
      <StewardGroupDirectory />
      <StaffCaseIntake role="coordinator" onChanged={() => setCaseChanges((value) => value + 1)} />
      <CaseQueueVisit key={caseChanges} />
    </Screen>
  );
}

const STAGE_NAMES: Record<string, NativeUiKey> = {
  'coordinator.stepIntake': 'Intake',
  'coordinator.stepClosed': 'Closed',
};

function CoordinatorFunnel({ chapter }: { chapter: string }) {
  const userID = useApp().session?.user.id;
  const { catalogLabel, t, locale } = useNativeUi();
  const theme = useTheme();
  // #14829 area 1: from large text (font scale 1.3) the step name takes its own
  // line above its count and bar; in one row the count and bar left the name
  // no width at the largest size, so no step name was drawn.
  const stacked = useWindowDimensions().fontScale >= 1.3;
  const [rows, setRows] = useState<Awaited<ReturnType<typeof loadCoordinatorFunnel>> | null | 'failed' | 'selection'>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = () => { setRows(null); setAttempt((n) => n + 1); };
  const { refreshingSelection, refreshSelection } = useQueueSelectionRefresh(retry);
  useEffect(() => {
    let current = true;
    void withReadDeadline(loadCoordinatorFunnel(chapter, userID)).then((steps) => {
      if (current) setRows(steps);
    }).catch((error: unknown) => {
      if (current) setRows(error instanceof Error && error.name === 'ChapterSelectionChangedError' ? 'selection' : 'failed');
    });
    return () => { current = false; };
  }, [attempt, chapter, userID]);
  const most = Array.isArray(rows) ? rows.reduce((max, row) => Math.max(max, row.count), 1) : 1;
  return <Card>
    <Heading>{catalogLabel('Issue progress')}</Heading>
    <Body muted>{t('Open issues by step.')}</Body>
    {rows === null ? <StateMessage loading fitWords skeletonRows={0} title={t('Loading the queue')} body={t('Getting your latest information.')} /> : rows === 'selection'
      ? <StateMessage compact title={t('Your selected campaign could not be confirmed.')} body={t('Refresh to load the queue for the selected campaign.')}
        action={<Button label={t('Refresh')} variant="secondary" busy={refreshingSelection} onPress={() => void refreshSelection()} />} />
      : rows === 'failed'
        // #14826 area 1 (from the #14804 and #14822 reviews): a failed count load is announced.
        ? <View accessibilityLiveRegion="polite" accessibilityRole="alert">
          <StateMessage compact title={t('Issue counts by step didn’t load.')} body={t('Check your connection and try again.')}
            action={<Button label={t('Try again')} variant="secondary" onPress={retry} />} />
        </View>
        : rows.length === 0 ? <StateMessage compact title={t('No open issues to show.')} body={t('Open issues appear here by step once one is opened.')} /> : rows.map(({ step, count }) => {
      const known = knownCaseStep(step);
      const name = known && STAGE_NAMES[known.key];
      const label = known?.key === 'coordinator.stepN' ? t('Step {number}', { number: known.vars.n })
        : name ? t(name) : step;
      const figure = <>
        <Body>{t(count === 1 ? '{count} issue' : '{count} issues', { count: count.toLocaleString(locale) })}</Body>
        <View style={[funnelStyles.track, { backgroundColor: theme.border }]}>
          <View style={[funnelStyles.fill, { width: `${Math.max(4, Math.round(count * 100 / most))}%`, backgroundColor: chartPalette(theme)[0] }]} />
        </View>
      </>;
      return stacked
        ? <View key={step} style={funnelStyles.stack}>
          <Body fitWords style={funnelStyles.stackName}>{label}</Body>
          <View style={funnelStyles.end}>{figure}</View>
        </View>
        : <View key={step} style={funnelStyles.row}>
          <Body fitWords style={funnelStyles.name}>{label}</Body>
          {figure}
        </View>;
    })}
  </Card>;
}

const ARTICLE_GROUP_PAGE = 5;

const funnelStyles = StyleSheet.create({
  row: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  name: { flex: 1, fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  stack: { minHeight: minimumTouchTarget, gap: spacing.xs, paddingVertical: spacing.sm },
  stackName: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  end: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 0 },
  track: { width: 72, height: 8, borderRadius: radii.pill, overflow: 'hidden' },
  fill: { height: 8, borderRadius: radii.pill },
});

function useQueueSelectionRefresh(retry: () => void) {
  const { refresh } = useApp();
  const [refreshingSelection, setRefreshingSelection] = useState(false);
  async function refreshSelection() {
    setRefreshingSelection(true);
    try {
      await refresh('user-refresh');
    } finally {
      setRefreshingSelection(false);
      retry();
    }
  }
  return { refreshingSelection, refreshSelection };
}

function CaseQueueVisit({ section }: { section?: 'deadlines' | 'cases' }) {
  const { viewerZone } = useSessionViewerTimeZone();
  const { catalogLabel, language, locale, regionalFormats, t } = useNativeUi();
  const router = useRouter();
  const { session } = useApp();
  const userID = session?.user.id ?? null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const refreshTime = () => setNow(Date.now());
    const timer = setInterval(refreshTime, 60000);
    // A mounted queue can survive suspended JavaScript timers. Recompute
    // its local clock immediately on return, without fetching the queue.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshTime();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  const shutOffEnabled = useMemberOrganizationSwitchRead(SHUT_OFF_AND_LEGAL_THREAT_SWITCH, false) === true;
  const { chapterID, cases, error, retry } = useChapterCases();
  // Every active case of the chapter, whatever its age, read apart from the
  // newest 100 cases the list below shows (ledger 173); it is read again with
  // them, so Try again reads both.
  // 'selection': the server's chapter selection is not the one this phone
  // shows (changed on another device); Try again alone would fail the same way.
  const [activeCases, setActiveCases] = useState<ChapterActiveCases | null | 'failed' | 'selection'>(null);
  useEffect(() => {
    if (cases === null) {
      setActiveCases(null);
      return undefined;
    }
    let live = true;
    setActiveCases(null);
    void loadChapterActiveCases(chapterID, userID).then((rows) => {
      if (live) setActiveCases(rows);
    }).catch((nextError: unknown) => {
      if (live) setActiveCases(nextError instanceof Error && nextError.name === 'ChapterSelectionChangedError' ? 'selection' : 'failed');
    });
    return () => { live = false; };
  }, [cases, chapterID, userID]);
  const activeRows = activeCases && typeof activeCases === 'object' ? activeCases.rows : null;
  // #11178, #16459: active cases of other chapters the coordinator covers or that
  // are shared with them, from the same read as the website's queue.
  const otherRows = useMemo(() => (activeCases && typeof activeCases === 'object' ? activeCases.others ?? [] : []), [activeCases]);
  // Ledger 474: a failed active-case read keeps the newest cases already
  // loaded; only the active section says it did not load, listing the active
  // cases among those newest ones.
  const activeFailed = activeCases === 'failed' || activeCases === 'selection';
  const selectionChanged = activeCases === 'selection';
  const { refreshingSelection, refreshSelection } = useQueueSelectionRefresh(retry);
  // #9533: a read stopped at its page cap counts only the rows it read.
  const activeCapped = activeCases !== null && typeof activeCases === 'object' && activeCases.capped;
  const [deadlines, setDeadlines] = useState<ChapterCaseDeadline[] | null | 'failed'>(null);
  const activeIDs = useMemo(() => [...(activeRows ?? []), ...otherRows].map((item) => item.id), [activeRows, otherRows]);
  useEffect(() => {
    if (section === 'cases' || activeRows === null) {
      setDeadlines(null);
      return undefined;
    }
    let active = true;
    setDeadlines(null);
    void loadChapterCaseDeadlines(activeIDs).then((rows) => {
      if (active) setDeadlines(rows ?? 'failed');
    }).catch(() => {
      if (active) setDeadlines('failed');
    });
    return () => { active = false; };
  }, [activeRows, activeIDs, section]);
  const references = useMemo(() => new Map([...(cases ?? []), ...(activeRows ?? []), ...otherRows].map((item) => [item.id, item.reference])), [cases, activeRows, otherRows]);
  const chapterNames = useMemo(() => new Map(otherRows.map((item) => [item.id, item.chapterName ?? ''])), [otherRows]);
  const shownActive = useMemo(
    () => activeRows ?? (activeFailed ? (cases ?? []).filter((item) => item.status === 'active') : []),
    [activeRows, activeFailed, cases],
  );
  // The case nobody holds is the one a coordinator has to act on. The active
  // list goes by deadline, and a new case has none, so it stood last.
  const waiting = section ? [] : [...shownActive, ...otherRows].filter((item) => item.stewardID === null);
  const open = (id: string) => router.push(`/issue/${id}` as never);

  return (
    <>
      {error ? (
        <Card><Body muted>{catalogLabel(error)}</Body><Button label={t('Try again')} variant="secondary" onPress={retry} /></Card>
      ) : cases === null || (activeRows === null && !activeFailed) ? (
        <StateMessage loading fitWords title={t('Loading the queue')} body={t('Getting your latest information.')} />
      ) : (
        <>
          {waiting.length > 0 ? <>
            {/* As below (#9533): a failed or capped read shows no number. New cases
                without a deadline are the last in the server's order, so they are cut first. */}
            <Heading level={2}>{activeFailed || activeCapped ? t('Waiting for a committee member') : t('Waiting for a committee member ({count})', { count: waiting.length })}</Heading>
            {waiting.map((item) => <ChapterCaseCard key={item.id} item={item} zone={viewerZone} onOpen={open} />)}
          </> : null}
          {section !== 'cases' && <>
          <Heading level={2}>{Array.isArray(deadlines) && !activeCapped
            ? t('Upcoming deadlines ({count})', { count: deadlines.length })
            : t('Upcoming deadlines')}</Heading>
          {activeFailed ? (
            section ? <Card>
              <Body muted>{selectionChanged ? t('Your selected campaign changed. Refresh to load its deadlines.') : t('The deadlines didn’t load with the active issues.')}</Body>
              {selectionChanged ? <Button label={t('Refresh')} busy={refreshingSelection} onPress={() => void refreshSelection()} />
                : <Button label={t('Try again')} onPress={retry} />}
            </Card> : <Body muted>{t('The deadlines didn’t load with the active issues.')}</Body>
          ) : deadlines === null ? (
            <StateMessage loading fitWords skeletonRows={1} title={t('Loading deadlines')} body={t('Getting the open step deadlines.')} />
          ) : deadlines === 'failed' ? (
            <Card>
              <Body muted>{section ? t('The deadlines didn’t load.') : t('The deadlines didn’t load. The issues below are still current.')}</Body>
              <Button label={t('Try again')} variant="secondary" onPress={retry} />
            </Card>
          ) : deadlines.length === 0 ? (
            activeCapped ? null : <Body muted>{t('No open step deadlines on active issues.')}</Body>
          ) : deadlines.map((item) => {
            // Match the website's procedural clocks: a missed clock, or an
            // elapsed instant (including earlier today), needs attention.
            const overdue = item.status === 'missed' || Date.parse(item.dueAt) < now;
            const stamp = mobileRegionalDeadline(parseDatabaseTimestamp(item.dueAt), language, groupTimeZone(item.timeZone), regionalFormats);
            const due = t('Due {date}', { date: stamp ?? t('time unavailable') });
            return <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`${references.get(item.caseID) ?? t('Issue')}, ${item.label}, ${chapterNames.get(item.caseID) ? `${chapterNames.get(item.caseID)}, ` : ''}${due}${overdue ? `, ${t('Overdue')}` : ''}`} onPress={() => { void haptics.select(); open(item.caseID); }}>
              {({ pressed }) => (
                <Card style={{ opacity: pressed ? 0.82 : 1 }}>
                  <CaseReference text={references.get(item.caseID) ?? 'Issue'} />
                  <Heading level={3} fitWords>{item.label || t('Step deadline')}</Heading>
                  {overdue ? <StatusPill label={t('Overdue')} tone="danger" /> : null}
                  {chapterNames.get(item.caseID) ? <Body fitWords>{chapterNames.get(item.caseID)}</Body> : null}
                  <Body muted>{due}</Body>
                </Card>
              )}
            </Pressable>;
          })}
          {section && activeCapped ? <Body muted>{t('Only deadlines for the first {count} active issues are shown.', { count: activeIDs.length.toLocaleString(locale) })}</Body> : null}
          </>}
          {/* #14676: caseload by committee member, from the same
              complete active-issue read as the list below. */}
          {!section && activeRows ? <StewardCaseloadCard chapterID={chapterID ?? null} rows={activeRows} others={otherRows} deadlines={deadlines} capped={activeCapped} onRefresh={retry} /> : null}
          {section !== 'deadlines' && <>
          {/* #9533: this list is the open campaign's active issues; those of other
              campaigns follow in their own section (#11178, #16459). A failed
              or capped read shows no number here: the notice below says what is
              shown. */}
          <Heading level={2}>{activeFailed || activeCapped ? t('Active issues in this campaign') : t('Active issues in this campaign ({count})', { count: shownActive.length })}</Heading>
          {activeFailed ? (
            selectionChanged
              ? <Card><Body muted>{t('Your selected campaign changed on another device. Refresh to load the queue for the campaign selected now. Below are the active issues among this campaign’s newest.')}</Body><Button label={t('Refresh')} variant="secondary" busy={refreshingSelection} onPress={() => void refreshSelection()} /></Card>
              : <Card><Body muted>{t('Older active issues didn’t load. Below are the active issues among the campaign’s newest. Try again to load them all.')}</Body><Button label={t('Try again')} variant="secondary" onPress={retry} /></Card>
          ) : null}
          {/* Ledger 472: the read stops at its page cap; say so instead of a
              silent count. The cap covers this campaign's issues and the others
              together (#11178), so the notice speaks for both sections
              and neither claims to be empty. */}
          {activeCapped ? <Body muted>{t('Showing the first {count} active issues. More issues may not be listed here.', { count: (shownActive.length + otherRows.length).toLocaleString(locale) })}</Body> : null}
          {shownActive.length === 0 && !activeFailed ? (activeCapped ? null : <Body muted>{t('No active issues in this campaign.')}</Body>) : shownActive.map((item) => <ChapterCaseCard key={item.id} item={item} zone={viewerZone} onOpen={open} />)}
          {otherRows.length > 0 ? <>
            <Heading level={2}>{activeCapped ? t('Active issues in other campaigns') : t('Active issues in other campaigns ({count})', { count: otherRows.length })}</Heading>
            <Body muted>{t('These issues are part of your Issue queue.')}</Body>
            {otherRows.map((item) => <ChapterCaseCard key={item.id} item={item} zone={viewerZone} onOpen={open} />)}
          </> : null}
          {!section && <ChapterCaseHistory viewerZone={viewerZone} chapterID={chapterID} newest={cases} onOpen={open} />}
          </>}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Forms

// The co-signed alliance grievance and attachments stay on the website until
// the second part of REQ-UG-NATIVE-FORMS-FULL-PARITY-WITH-THE-WEBSITE-20261113 .

// One open editor. ownerID is the member it was opened for and generation
// tells it apart from any editor opened before or after it, so a save, sign or
// submit that finishes late changes only the editor that started it.
// dataVersion is a sealed form's stored envelope
// version, the baseline its next save names; dirty marks answers not yet saved.
export type FormEdit = {
  ownerID: string;
  generation: number;
  template: FormTemplate;
  formID: string | null;
  answers: FormAnswers;
  step: number;
  // The step the editor opened at: a draft resumed past step 0 shows the full
  // GINA notice on every step (#12847, #13317).
  openedStep: number;
  dataVersion: string | null;
  status: string;
  reviewNote: string;
  signatureCurrent: boolean;
  signatureStale: boolean;
  // The person asked to replace a saved signature and has not decided yet. Kept
  // here, so going back a step or a session check does not send the earlier one.
  replacingSignature?: boolean;
  dirty: boolean;
  // Answers of saves whose reply never came.
  unconfirmed: FormAnswers[];
  // An ordinary form's answers as last known to be stored, which its next
  // save names as its base: {} for a new form . Absent on an editor
  // kept from an older build, which then saves as before.
  baseAnswers?: StoredAnswers;
  // An ordinary form's answers typed here that a refusal did not save, kept
  // beside the stored ones until the member uses or drops them ( G7-3).
  rejected?: FormAnswers | null;
  // The server refused a save because this form is no longer the member's
  // editable one. That refusal is final: nothing is sent for this editor
  // again .
  closed: boolean;
  // The attachments the member was shown, which a signature covers; null
  // until they are read (part 2 of).
  files: FormFile[] | null;
  // The unit a resumed form was made for; its saves keep it.
  boundUnit?: { unitId: string | null };
};

// The newest few unconfirmed sealed saves are kept; an older one could only
// match stored answers that a newer save has already been checked against.
const UNCONFIRMED_SAVE_LIMIT = 5;

const FORM_FAILURE_TEXT: Record<Exclude<FormActionError['reason'], 'failed'>, NativeUiKey> = {
  unavailable: 'This form’s answers can’t be opened right now. Nothing was changed. Try again later, or ask your campaign for help.',
  'session-changed': 'You were signed out or switched accounts, so this form was not saved.',
  'signature-required': 'Draw and save your signature before submitting.',
  'attachments-pending': 'Wait until every attachment has finished uploading and its safety check, then submit again.',
  closed: 'This form was already submitted or replaced, so nothing was saved. Go back to All forms to see it.',
  'union-left': 'This form was not submitted. You are not an active member of the union it belongs to, so no committee member there could read it. Your draft is still here. If the form has a deadline, contact that union’s officers now, such as the campaign chair or an Admin.',
  'form-changed': 'This form was changed on another device. Review the answers below, then sign again.',
  'attachments-changed': 'The attachments changed on another device. Review them below, then sign again.',
  'unit-required': 'Choose the unit for this form first.',
};

// Whether two lists name the same confirmed files, the ones a signature covers.
function sameManifest(left: readonly FormFile[], right: readonly FormFile[]): boolean {
  return JSON.stringify(reviewedManifest(left)) === JSON.stringify(reviewedManifest(right));
}

function formFailureText(error: unknown, fallback: NativeUiKey, action?: 'draft-save'): NativeUiKey {
  if (!(error instanceof FormActionError) || error.reason === 'failed') return fallback;
  if (error.reason === 'session-changed') {
    if (error.draftSaveOutcome === 'conflict-refused') return 'The form changed, so this save was refused. We couldn’t verify your sign-in to check the latest answers.';
    if (error.draftSaveOutcome === 'read-back-changed') return 'The stored form has changed. We couldn’t verify your sign-in to confirm this save. Check the form before saving again.';
    if (error.draftSaveOutcome === 'sent') return 'We couldn’t verify your sign-in after sending your answers. Check the form before saving again.';
    if (action === 'draft-save') return 'We couldn’t verify your sign-in, so your form answers weren’t sent.';
  }
  return FORM_FAILURE_TEXT[error.reason];
}

function FormFieldInput({ field, value, onChange, reveal }: {
  field: FormField; value: FormAnswerValue | undefined; onChange: (next: FormAnswerValue) => void; reveal: RevealFieldFocus;
}) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const label = field.required ? t('{label} (required)', { label: field.label }) : field.label;
  if (field.type === 'select' || field.type === 'radio') {
    return (
      <View style={styles.field}>
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{label}</Text>
        <ChoiceChips label={field.label} options={field.options.map((option) => ({ key: option.value, label: option.label }))} value={typeof value === 'string' ? value : null} onChange={onChange} />
      </View>
    );
  }
  if (field.type === 'multiselect') {
    const chosen = Array.isArray(value) ? value : [];
    return (
      <View style={styles.field}>
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{label}</Text>
        <View accessibilityLabel={field.label} style={styles.wrap}>
          {field.options.map((option) => {
            const selected = chosen.includes(option.value);
            return (
              <Pressable
                key={option.value}
                accessibilityRole="checkbox"
                accessibilityLabel={option.label}
                accessibilityState={{ checked: selected }}
                onPress={() => { void haptics.select(); onChange(selected ? chosen.filter((item) => item !== option.value) : [...chosen, option.value]); }}
                style={({ pressed }) => [styles.chip, { backgroundColor: selected ? theme.primary : theme.secondary, opacity: pressed ? 0.82 : 1 }]}
              >
                <Text style={[styles.chipText, { color: selected ? theme.primaryForeground : theme.secondaryForeground }]}>{option.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }
  if (field.type === 'checkbox') {
    const checked = value === true;
    return (
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={field.label}
        accessibilityState={{ checked }}
        onPress={() => { void haptics.select(); onChange(!checked); }}
        style={({ pressed }) => [styles.checkRow, { opacity: pressed ? 0.82 : 1 }]}
      >
        <View style={[styles.checkBox, { borderColor: checked ? theme.primary : theme.mutedForeground, backgroundColor: checked ? theme.primary : 'transparent' }]}>
          {checked ? <Text style={[styles.checkMark, { color: theme.primaryForeground }]}>✓</Text> : null}
        </View>
        <Text style={[styles.fieldLabel, styles.switchLabel, { color: theme.foreground }]}>{label}</Text>
      </Pressable>
    );
  }
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{label}</Text>
      {field.type === 'date' ? <DateField label={field.label} value={typeof value === 'string' ? value : ''} onChange={onChange} fallback={<TextInput
        {...reveal}
        accessibilityLabel={field.label}
        keyboardAppearance={theme.appearance}
        selectionColor={theme.primary}
        value={typeof value === 'string' ? value : ''}
        onChangeText={onChange}
        placeholder="YYYY-MM-DD"
        placeholderTextColor={theme.quietForeground}
        style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
      />} /> : <TextInput
        {...reveal}
        accessibilityLabel={field.label}
        multiline={field.type === 'textarea'}
        maxLength={field.maxLength ?? undefined}
        keyboardType={field.type === 'number' ? 'numeric' : 'default'}
        keyboardAppearance={theme.appearance}
        selectionColor={theme.primary}
        value={typeof value === 'string' ? value : ''}
        onChangeText={onChange}
        placeholderTextColor={theme.quietForeground}
        style={[styles.input, field.type === 'textarea' ? styles.multiline : null, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
      />}
      {field.type === 'date' && typeof value === 'string' && value.trim() && !FORM_DATE_PATTERN.test(value.trim()) ? <Body muted>{t('Write the date as year-month-day, for example 2026-11-13.')}</Body> : null}
    </View>
  );
}

// REQ-UG-NATIVE-FMLA-FORMS-SHOW-GINA-NOTICE-AND-NO-DIAGNOSIS-HINT-20261113
//: the GINA safe-harbor notice and the no-diagnosis hint, in the
// member's language, wherever the phone shows an FMLA form: on its cards, and
// before the first step of its editor, as on the web (#8699).
// On the Forms list the notice is one tap away on each FMLA card instead of
// printed in full on every one (#12847: android-member-120 and others); the
// editor still shows it in full before the first step.
const HEALTH_NOTICE_TOGGLE: Readonly<Record<'en' | 'es', { show: string; hide: string }>> = {
  en: { show: 'Read the health information notice (GINA)', hide: 'Hide the health information notice' },
  es: { show: 'Leer el aviso sobre información de salud (GINA)', hide: 'Ocultar el aviso sobre información de salud' },
};

function FormHealthNotice({ templateKey, language, collapsed = false }: { templateKey: string; language: 'en' | 'es'; collapsed?: boolean }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const lines = healthNoticeFor(templateKey, language);
  if (!lines.length) return null;
  // The one inner tile of its card, with no border (#12884, standards 2.12).
  const tile = (
    <InnerTile testID="form-health-notice">
      {lines.map((text, index) => <Body key={text} style={index ? styles.healthHint : undefined}>{text}</Body>)}
    </InnerTile>
  );
  if (!collapsed) return tile;
  const copy = HEALTH_NOTICE_TOGGLE[language];
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} testID="form-health-notice-toggle"
        onPress={() => setOpen((value) => !value)} style={styles.healthToggle}>
        <Text style={[styles.healthHint, { color: theme.primary }]}>{open ? copy.hide : copy.show}</Text>
      </Pressable>
      {open ? tile : null}
    </>
  );
}

// kept: the feature route's hold on the open editor across a return to the
// foreground, when this screen unmounts and mounts again;
// see forms/keptFormEditor.ts.
// Every editor opened in this app run takes a generation no earlier editor
// had, across every Forms screen: a screen that mounts after a return to the
// foreground counts on from here, so work started for a closed editor can
// never match the next one (ledger 223).
let lastFormEditorGeneration = 0;
// #16001, by form: a new signature asked for and not saved, or sent and never
// confirmed. Kept for this app run, past All forms, a return to the foreground
// and leaving Forms, so Continue does not pass off the earlier one.
export const newFormSignatures = new Map<string, 'unsaved' | 'unconfirmed'>();
function nextFormEditorGeneration(after: number): number {
  lastFormEditorGeneration = Math.max(lastFormEditorGeneration, after) + 1;
  return lastFormEditorGeneration;
}

const formHistoryCopy = {
  en: { load: 'Load older forms', loading: 'Loading older forms…', error: 'Older forms could not be loaded.' },
  es: { load: 'Cargar formularios anteriores', loading: 'Cargando formularios anteriores…', error: 'No se pudieron cargar los formularios anteriores.' },
};

// Stay mounted under Screen while Submit clears the footer. The reveal hook
// needs the field focused at the press, even if the reply is batched with it.
function FormNotice({ notice, busy, press, footer }: { notice: Outcome | null; busy: boolean; press: number; footer: boolean }) {
  const theme = useTheme();
  const refusal = footer && notice?.error ? notice : null;
  const line = useOutcomeInView(refusal, busy, press);
  return notice ? (
    <View accessibilityLiveRegion="polite" accessibilityRole={notice.error ? 'alert' : 'text'}>
      <Body style={notice.error ? { color: theme.destructive } : undefined}>{notice.text}</Body>
      {/* Deadline advice is at the end of a refusal, even at large text. */}
      {refusal ? <View ref={line} collapsable={false} /> : null}
    </View>
  ) : null;
}

export function LiveFormsScreen({ kept }: { kept?: KeptFormEditor<FormEdit, Outcome> } = {}) {
  const { viewerZone } = useSessionViewerTimeZone();
  const largerText = useWindowDimensions().fontScale >= 1.3;
  const { block, relay } = useScreenKeyboardRevealBlocks();
  const answerReveal = block('form-editor-answers', { dock: true });
  const theme = useTheme();
  const { language, locale, regionalFormats, t } = useNativeUi();
  const { dashboard, duesContext, session, mode, sampleHat } = useApp();
  const authenticatedMode = mode === 'authenticated';
  const userID = dashboard?.member.id ?? '';
  // The signed-in member. Unlike the dashboard, it stays set while a return
  // to the foreground re-checks the session and reloads the dashboard.
  const sessionUserID = session?.user.id ?? '';
  const runsDues = duesContext?.runsDues ?? null;
  const share = useShareItemWindow('form');
  const [templates, setTemplates] = useState<FormTemplate[] | null>(null);
  const [forms, setForms] = useState<MemberForm[] | null>(null);
  const [formsOwner, setFormsOwner] = useState<string | null>(null);
  const [formHistory, setFormHistory] = useState<{ cursor: MemberFormCursor | null; read: number; status: 'ready' | 'loading' | 'failed' } | null>(null);
  // Co-signers on the member's forms and their invitations to co-sign; null
  // while unread or when the read failed, which hides only those sections.
  const [cosigning, setCosigning] = useState<Cosigning | null>(null);
  // The approved form whose filing copy is being prepared, and whether the
  // last try needs the member to verify it is them first.
  const [filing, setFiling] = useState<string | null>(null);
  const [filingStepUp, setFilingStepUp] = useState(false);
  const [error, setError] = useState<NativeUiKey | null>(null);
  const [reload, setReload] = useState(0);
  // The kept editor as this screen first rendered it. Work can change the
  // kept editor between that render and the subscription below,
  // so the subscription reads it again.
  const [firstRead] = useState<FormEdit | null>(() => kept?.read() ?? null);
  const [editing, setEditingState] = useState<FormEdit | null>(firstRead);
  // True while the screen may still show firstRead after the kept editor moved
  // on: nothing is written back until the newer editor is on screen.
  const behindKept = useRef(false);
  const reconciled = useRef(false);
  // The editor as last rendered or set here, for the async save, sign and
  // submit steps, which must send the answers on screen.
  const editingRef = useRef<FormEdit | null>(null);
  editingRef.current = editing;
  // A save, signature or submission an earlier Forms screen started for this
  // member is still running: none starts here until it
  // ends and its result has reached the kept editor.
  const [heldAtMount] = useState(() => kept?.busy(sessionUserID) ?? false);
  const [saving, setSaving] = useState(heldAtMount);
  const [submitting, setSubmitting] = useState(false);
  const [submitPress, setSubmitPress] = useState(0);
  // Whether the notice answers a step turn (drawn at the top) or a button at the foot of the form.
  const [turned, setTurned] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [starting, setStarting] = useState<string | null>(null);
  // The newest request to open the editor. A Start lookup that finishes after
  // the member opened another form is ignored.
  const openRequest = useRef(0);
  // A kept editor keeps its generation; the next one opened counts on from it.
  const editorGeneration = useRef(editing?.generation ?? 0);
  // The newest list read. A signature saved while a read is pending makes
  // that read stale, so an unsigned row it carries never replaces the signed
  // one.
  const listRead = useRef(0);
  // A page request must not invalidate a pending invitation read. A full
  // list refresh starts a new scope; within it the newest confirmed result
  // wins, so a failed co-signing refresh cannot displace an earlier reply.
  const cosigningScope = useRef({ issued: 0, applied: 0 });
  const [notice, setNoticeState] = useAnnouncedOutcome('forms-live');

  // Work this screen started can finish after it unmounts, when a return to
  // the foreground re-checks the session. Its
  // changes to the editor and its notice then go to the editor the route
  // keeps, or to the Forms screen showing it now, instead of vanishing.
  const mounted = useRef(true);
  const keptRef = useRef(kept);
  keptRef.current = kept;
  const ownerRef = useRef(sessionUserID);
  ownerRef.current = sessionUserID;
  // A new login can precede the dashboard change that remounts Forms.
  // Each operation keeps the lineage of the render that started it.
  const lineage = kept?.lineage() ?? 0;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // A plain value replaces only the editor it was meant for: the one on screen
  // before the change, whose generation is read before editingRef moves.
  const setEditing = (next: FormEdit | null | ((current: FormEdit | null) => FormEdit | null), generation = editingRef.current?.generation) => {
    if (mounted.current) {
      setEditingState(next);
      return;
    }
    keptRef.current?.relay(lineage, ownerRef.current, typeof next === 'function'
      ? next
      : (current) => (current && current.generation === generation ? next : current));
  };
  const setNotice = useCallback((next: Outcome | null) => {
    if (mounted.current) setNoticeState(next);
    else if (next) keptRef.current?.relayNotice(lineage, ownerRef.current, next);
  }, [lineage, setNoticeState]);
  const showNotice = useRef(setNoticeState);
  showNotice.current = setNoticeState;
  const heldOpen = useRef(heldAtMount);
  useEffect(() => {
    if (!kept) return undefined;
    // Only work an earlier screen started; this screen's own work settles itself.
    const ended = () => {
      if (!heldOpen.current) return;
      heldOpen.current = false;
      setSaving(false);
      setSubmitting(false);
      listRead.current += 1;
      setReload((value) => value + 1);
    };
    const relayed = kept.takeNotice(sessionUserID);
    if (relayed) showNotice.current(relayed);
    const unlisten = kept.listen(sessionUserID, {
      update: (update) => setEditingState(update),
      notice: (next) => showNotice.current(next),
      idle: ended,
    });
    // Work that ended between this screen's first render and now: its changes
    // are in the kept editor (a new version, or a close after a submission),
    // and its hold has gone.
    if (!reconciled.current) {
      reconciled.current = true;
      const latest = kept.read();
      if (latest !== firstRead) {
        behindKept.current = true;
        setEditingState(latest);
      }
    }
    if (!kept.busy(sessionUserID)) ended();
    return unlisten;
  }, [kept, sessionUserID]);
  // Per-unit settings: a member of several units picks the unit before
  // the new-form picker shows that unit's forms. Held, the context is legacy
  // and the screen is unchanged.
  const unitWorkflow = useNativeUnitContext();
  const unitContext = unitWorkflow.context && !unitWorkflow.context.legacy ? unitWorkflow.context : null;
  const unitLoading = authenticatedMode && !unitWorkflow.context && !unitWorkflow.error;
  const unitChosen = Boolean(unitContext?.effective && !unitContext.needsChoice);

  useEffect(() => { setCosigning(null); }, [sessionUserID]);

  const refreshCosigning = useCallback((ownerID: string, rows: MemberForm[], clearOnFailure: boolean) => {
    const scope = cosigningScope.current;
    const order = ++scope.issued;
    const apply = (value: Cosigning | null) => {
      if (!mounted.current || ownerRef.current !== ownerID || cosigningScope.current !== scope || order <= scope.applied) return;
      scope.applied = order;
      setCosigning(value);
    };
    void loadCosigning(ownerID, new Set(rows.map(({ id }) => id))).then(apply, () => {
      if (clearOnFailure) apply(null);
    });
  }, []);

  useEffect(() => {
    let active = true;
    const read = ++listRead.current;
    cosigningScope.current = { issued: 0, applied: 0 };
    const current = () => active && read === listRead.current && ownerRef.current === sessionUserID;
    setError(null);
    setFormHistory(null);
    void Promise.all([loadFormTemplates(language), loadMyForms(userID)]).then(([nextTemplates, page]) => {
      if (!current()) return;
      setTemplates(nextTemplates);
      setForms(page.forms);
      setFormsOwner(userID);
      setFormHistory({ cursor: page.earlierCursor, read, status: 'ready' });
      refreshCosigning(userID, page.forms, true);
    }).catch(() => {
      if (current()) setError('Your forms didn’t load. Try again.');
    });
    return () => { active = false; };
  }, [language, userID, sessionUserID, reload, refreshCosigning]);

  const historyCopy = formHistoryCopy[language];
  async function openOlderForms() {
    if (!forms || !formHistory?.cursor || formHistory.read !== listRead.current || formHistory.status === 'loading'
      || !userID || formsOwner !== userID || sessionUserID !== userID) return;
    // Own the same list generation as refreshes and editor writes, so an
    // older page cannot reinsert forms from a superseded list or account.
    const read = ++listRead.current;
    const current = () => mounted.current && read === listRead.current && ownerRef.current === userID;
    setFormHistory({ ...formHistory, read, status: 'loading' });
    try {
      const page = await withReadDeadline(loadMyForms(userID, formHistory.cursor));
      if (!current()) return;
      const known = new Set(forms.map(({ id }) => id));
      const next = [...forms, ...page.forms.filter(({ id }) => !known.has(id))];
      setForms(next);
      setFormHistory({ cursor: page.earlierCursor, read, status: 'ready' });
      refreshCosigning(userID, next, false);
    } catch {
      if (current()) setFormHistory({ ...formHistory, read, status: 'failed' });
    }
  }

  const unitForms = unitChosen ? unitContext?.effective?.forms ?? null : null;
  const startable = useMemo(() => {
    const all = startableFormTemplates(templates ?? []);
    return unitForms ? all.filter((template) => unitForms.includes(template.key)) : all;
  }, [templates, unitForms]);
  const formName = (form: MemberForm) => savedFormName(form, templates ?? [], startable);
  const labelFor = (form: MemberForm) => formName(form) || t('this form');

  const updateEditing = (next: FormEdit | null) => {
    const generation = editingRef.current?.generation;
    editingRef.current = next;
    setEditing(next, generation);
  };

  // An editor opened for one member closes when another signs in, or on
  // sign-out. It follows the signed-in session, not the dashboard: every
  // return to the foreground (after the file picker or a share sheet) clears
  // the dashboard while the session is re-checked, and that moment is not
  // another member . Each request still runs on the session pinned
  // for it and stops when the member changes (services/memberForms.ts).
  useEffect(() => {
    if (editingRef.current && editingRef.current.ownerID !== sessionUserID) {
      editingRef.current = null;
      setEditing(null);
      setNotice(null);
    }
  }, [sessionUserID, setNotice]);

  // The route keeps the open editor, and nothing once it closes, for the
  // signed-in member only.
  useEffect(() => {
    if (behindKept.current && editing === firstRead) return;
    behindKept.current = false;
    kept?.write(editing && editing.ownerID === sessionUserID ? editing : null);
  }, [editing, firstRead, kept, sessionUserID]);

  // Saves the open editor's answers when they changed, or when the form has no
  // id yet, and resolves to the form's id. Answers typed while the save is
  // pending stay on screen and stay unsaved (dirty); a closed editor stays
  // closed. Signing and submitting pass always, so
  // they save first: a sealed save names the version the editor opened, so answers
  // changed on the website since then refuse the save and stop the signature,
  // and an ordinary save makes the stored answers the ones on screen; an
  // unchanged save keeps an earlier signature.
  async function persist(always = false): Promise<FormSaved> {
    const snapshot = editingRef.current;
    if (!snapshot) throw new FormActionError('failed');
    if (snapshot.closed) throw new FormActionError('closed');
    if (snapshot.formID && !snapshot.dirty && !always) return { formID: snapshot.formID, dataVersion: snapshot.dataVersion, answers: cleanFormAnswers(snapshot.template, snapshot.answers) };
    // Per-unit settings: a member of several units saves only once the
    // unit for this work is chosen; a resumed form keeps the unit it was made
    // for. Held, the context is legacy and this is skipped.
    const bound = snapshot.boundUnit;
    if (unitLoading || (unitContext && !unitChosen && !bound)) throw new FormActionError('unit-required');
    const unit = unitContext ? { unitId: bound ? bound.unitId : unitContext.unitId, actorId: unitContext.actorId, chapterId: unitContext.chapterId, organizationId: unitContext.organizationId } : null;
    // The first save makes the form this unit's: the open editor keeps that
    // unit from then on and stops offering the unit choice (ledger 231).
    const binding = unit && !bound ? { boundUnit: { unitId: unit.unitId } } : {};
    const { generation } = snapshot;
    let saved: FormSaved;
    try {
      saved = await saveMyFormDraft(snapshot.template, snapshot.answers, snapshot.step, {
        ownerID: snapshot.ownerID,
        formID: snapshot.formID,
        dataVersion: snapshot.dataVersion,
        unconfirmed: snapshot.unconfirmed,
        ...(snapshot.baseAnswers ? { baseAnswers: snapshot.baseAnswers } : {}),
        onFormID: (formID) => setEditing((current) => (current && current.generation === generation ? { ...current, formID, ...binding } : current)),
        ...(unit ? { unit } : {}),
      });
    } catch (nextError) {
      // A sealed save with no answer may have stored what it sent; the next
      // save recognises those answers before sending newer ones.
      // An earlier one it found stored becomes the baseline at once, so later
      // failures can never evict the only snapshot that matches storage, and
      // a retry of the same answers is kept once.
      if (nextError instanceof FormActionError && nextError.reason === 'closed') {
        if (editingRef.current?.generation === generation) editingRef.current = { ...editingRef.current, closed: true };
        setEditing((current) => (current && current.generation === generation ? { ...current, closed: true } : current));
        throw nextError;
      }
      const sent = nextError instanceof FormActionError ? nextError.sent : null;
      const baseline = nextError instanceof FormActionError ? nextError.baseline : null;
      if (sent || baseline) {
        setEditing((current) => {
          if (!current || current.generation !== generation) return current;
          const kept = baseline ? [] : current.unconfirmed;
          const unconfirmed = sent && !kept.some((earlier) => sameStoredAnswers(current.template, earlier, sent)) ? [...kept, sent] : kept;
          return { ...current, dataVersion: baseline ?? current.dataVersion, unconfirmed: unconfirmed.slice(-UNCONFIRMED_SAVE_LIMIT) };
        });
      }
      throw nextError;
    }
    // The saved row carries the answers just sent (the cleaned answers are
    // what the server stores), so All forms then Continue reopens them and not
    // the copy read before the save. A sealed
    // form reopens through the server either way.
    const savedAnswers = formIsSealed(snapshot.template.key) ? {} : cleanFormAnswers(snapshot.template, snapshot.answers);
    // Changed answers cleared the stored signature, so the cached row loses its
    // current signature too and reopens asking for a new one, even while the
    // list refresh is pending or fails.
    setForms((current) => (current ? current.map((form) => (form.id === saved.formID ? {
      ...form, answers: savedAnswers, step: snapshot.step, updatedAt: new Date().toISOString(), sealedMarker: formIsSealed(form.templateKey),
      // What this save stored is the base a reopened editor names, even
      // before the list is read again.
      ...(formIsSealed(form.templateKey) ? {} : { storedAnswers: saved.answers }),
      ...(snapshot.dirty ? { signatureCurrent: false } : {}),
      ...(form.boundUnit ? {} : binding),
    } : form)) : current));
    setEditing((current) => (current && current.generation === generation ? { ...current, ...(current.boundUnit ? {} : binding), formID: saved.formID, dataVersion: saved.dataVersion, unconfirmed: [], dirty: current.answers !== snapshot.answers, ...(formIsSealed(snapshot.template.key) ? {} : { baseAnswers: saved.answers }) } : current));
    setReload((value) => value + 1);
    return saved;
  }

  async function save() {
    const snapshot = editingRef.current;
    if (!snapshot || saving) return;
    setSaving(true);
    const release = kept?.hold(sessionUserID);
    setNotice(null);
    try {
      // An unchanged draft needs no write. For a shared visitor its existing
      // answers belong to the demo, not to a save by this visitor.
      if (sampleHat && !snapshot.closed && snapshot.formID && !snapshot.dirty) {
        setNotice({ text: t(PRACTICE_ONLY), error: true });
        return;
      }
      await persist();
      // The editor may have remounted during the save. Never buzz for a
      // former chapter, a closed form or an earlier sign-in.
      const current = mounted.current ? editingRef.current : keptRef.current?.read();
      if (ownerRef.current !== snapshot.ownerID || current?.generation !== snapshot.generation
        || (keptRef.current && keptRef.current.lineage() !== lineage)) return;
      // Report the answers sent by this save, not edits made while it was pending.
      const omitted = unsavedAnswerFields(snapshot.template, snapshot.answers);
      if (omitted.length) {
        setNotice({ text: t('These fields weren’t saved: {fields}. Correct the format and save again.', { fields: omitted.join(', ') }), error: true });
        return;
      }
      if (current.answers !== snapshot.answers) {
        setNotice({ text: t('Earlier answers saved. Save again to include your latest changes.'), error: false });
        return;
      }
      void haptics.success();
      setNotice({ text: t('Saved.'), error: false });
    } catch (nextError) {
      if (!isCurrentEditor(snapshot)) return;
      if (nextError instanceof FormActionError && nextError.reason === 'form-changed') await showStoredAfterChange(snapshot);
      else setNotice({ text: t(formFailureText(nextError, 'We couldn’t confirm your form was saved. Try saving again.', 'draft-save')), error: true });
    } finally {
      setSaving(false);
      release?.();
    }
  }

  // A step change saves changed answers, as the web's editor does.
  function goToStep(next: number) {
    const current = editingRef.current;
    if (!current || saving) return;
    setTurned(true);
    updateEditing({ ...current, step: Math.max(0, Math.min(current.template.steps.length, next)) });
    if (current.dirty) void save();
  }

  // The list, the editor and each of its steps share one page. Every new one
  // starts at its top, where its title, and after a submission the outcome, is.
  const [readingForm, setReadingForm] = useState<string | null>(null);
  const typedSignature = useTypedSignatureNames(formsOwner === sessionUserID ? forms : null, sessionUserID);
  const page = useRef<ScrollView | null>(null);
  const pageShown = editing ? `${editing.generation}:${editing.step}` : 'list';
  const lastPage = useRef(pageShown);
  useLayoutEffect(() => {
    if (lastPage.current === pageShown) return;
    lastPage.current = pageShown;
    page.current?.scrollTo({ y: 0, animated: false });
  }, [pageShown]);

  const isFocused = useIsFocused();
  const navigation = useNavigation<{ setOptions: (options: { gestureEnabled: boolean }) => void }>();
  const focusedRef = useRef(isFocused);
  focusedRef.current = isFocused;
  const pendingDiscard = useRef<symbol | null>(null);
  const signatureDraft = useRef(false);
  const signatureChanged = useCallback((dirty: boolean) => {
    signatureDraft.current = dirty;
    pendingDiscard.current = null;
  }, []);
  // A native alert can answer after the draft changed. A background read of
  // the attachment list alone doesn't change what the member would discard.
  useLayoutEffect(() => {
    pendingDiscard.current = null;
  }, [editing?.generation, editing?.formID, editing?.step, editing?.answers, editing?.rejected,
    editing?.replacingSignature, sessionUserID, saving, isFocused]);

  function leaveForm(destination: 'list' | 'previous') {
    const current = editingRef.current;
    if (!current || saving) return;
    const previous = destination === 'previous' && current.step > 0;
    const leave = () => {
      if (!mounted.current || !focusedRef.current || ownerRef.current !== current.ownerID
        || editingRef.current?.generation !== current.generation) return;
      if (previous) {
        goToStep(current.step - 1);
        return;
      }
      updateEditing(null);
      setNotice(null);
    };

    // Back between steps keeps answers but unmounts the signature pad.
    if (!signatureDraft.current && (previous || (!current.dirty && !current.rejected
      && !unsavedAnswerFields(current.template, current.answers).length))) {
      leave();
      return;
    }
    if (pendingDiscard.current) return;
    const confirmation = Symbol();
    pendingDiscard.current = confirmation;
    const cancel = () => { if (pendingDiscard.current === confirmation) pendingDiscard.current = null; };
    // Android limits a native alert title to two lines. Keep the full
    // question in the scrolling message and use the shorter action label.
    const android = Platform.OS === 'android';
    const question = previous ? t('Discard your unsaved signature?') : t('Discard unsaved changes to this form?');
    Alert.alert(android ? t('Forms') : question, android ? question : undefined, [
      { text: t('Cancel'), style: 'cancel', onPress: cancel },
      { text: android || previous ? t('Discard') : t('Discard my changes'), style: 'destructive', onPress: () => {
        if (pendingDiscard.current !== confirmation) return;
        cancel();
        leave();
      } },
    ], { cancelable: true, onDismiss: cancel });
  }
  function returnWithinForms(): boolean {
    const current = editingRef.current;
    if (!current) return false;
    leaveForm('previous');
    return true;
  }
  const formBackRef = useRef(returnWithinForms);
  formBackRef.current = returnWithinForms;
  const backWithinForms = useCallback(() => formBackRef.current(), []);
  const editorOwnsBack = isFocused && editing !== null;
  useScreenBackInterceptor(editorOwnsBack ? backWithinForms : null);
  useEffect(() => {
    if (!editorOwnsBack || Platform.OS !== 'ios') return undefined;
    navigation.setOptions({ gestureEnabled: false });
    return () => navigation.setOptions({ gestureEnabled: true });
  }, [navigation, editorOwnsBack]);

  function answer(key: string, next: FormAnswerValue) {
    setEditing((current) => current ? {
      ...current,
      answers: { ...current.answers, [key]: next },
      dirty: true,
      // The server clears the signature when the saved answers change.
      signatureCurrent: false,
      signatureStale: current.signatureStale || current.signatureCurrent,
    } : current);
  }

  // The session can move before the dashboard. Across a foreground check,
  // the route's kept editor, not the unmounted screen, owns the pending save.
  function isCurrentEditor(owner: FormEdit) {
    const current = mounted.current ? editingRef.current : keptRef.current?.read();
    return ownerRef.current === owner.ownerID && current?.generation === owner.generation;
  }

  // Answers stored by another device replace the editor's for review, and
  // Submit waits for a signature over them.
  // A save, signature or submission the server refused because the form
  // changed since this review: the stored form goes on screen. When it cannot
  // be read, the editor keeps its answers but its signature no longer counts,
  // so Submit stays off either way and nothing is sent again.
  async function showStoredAfterChange(owner: FormEdit) {
    let formID = (editingRef.current?.generation === owner.generation ? editingRef.current.formID : null) ?? owner.formID;
    // A refused first save knew no form: the draft another session made is
    // the member's open form of this template, and this editor now writes it,
    // so its next save and Close are checked against it (, the website's
    // gate final on).
    if (!formID && !formIsSealed(owner.template.key)) {
      const draft = await loadMyOpenFormDraft(owner.ownerID, owner.template.key).catch(() => null); // swallow-ok: unread, the review is still asked for below
      if (!isCurrentEditor(owner)) return;
      if (draft) {
        formID = draft.id;
        const bound = draft.id;
        setEditing((current) => (current && current.generation === owner.generation && !current.formID ? { ...current, formID: bound } : current));
      }
    }
    const stored = formID ? await readStoredFormAnswers(owner.template.key, formID, owner.ownerID).catch(() => null) : null; // swallow-ok: unread, the signature is cleared and the review is still asked for below
    if (!isCurrentEditor(owner)) return;
    if (stored) {
      showChanged(owner, stored);
      return;
    }
    setEditing((current) => (current && current.generation === owner.generation ? { ...current, signatureCurrent: false, signatureStale: true } : current));
    setNotice({ text: t(FORM_FAILURE_TEXT['form-changed']), error: true });
  }

  function showChanged(owner: FormEdit, stored: OpenedForm) {
    setEditing((current) => {
      if (!current || current.generation !== owner.generation) return current;
      // The member's own answers are never lost to the refusal: an ordinary
      // form keeps them for an explicit choice ( G7-3). A sealed form
      // adopts the stored version, as before.
      const kept = !formIsSealed(current.template.key)
        && (unsavedAnswerFields(current.template, current.answers).length > 0
          || !sameStoredAnswers(current.template, current.answers, stored.answers))
        ? current.answers : null;
      return {
        ...current, answers: stored.answers, dataVersion: stored.dataVersion ?? current.dataVersion, dirty: false, unconfirmed: [],
        ...(stored.stored ? { baseAnswers: stored.stored } : {}),
        rejected: kept ?? current.rejected ?? null,
        signatureCurrent: false, signatureStale: true,
      };
    });
    listRead.current += 1;
    setReload((value) => value + 1);
    setNotice({ text: t('This form was changed on another device. Review the answers below, then sign again.'), error: true });
  }

  const fileTarget = (owner: FormEdit, formID: string): FormFileTarget => ({ formID, templateKey: owner.template.key, ownerID: owner.ownerID });

  // The form's attachments now, against those the member was shown. A
  // difference puts the new list on screen, clears the signature and stops
  // the step; an unfinished upload stops it too, as the server would.
  // The list is put on screen only while it is the newest read of this form:
  // a later read by the attachments section, here or on a screen mounted
  // since, keeps its newer list (ledger 223).
  async function attachmentsAsShown(owner: FormEdit, formID: string): Promise<FormFile[]> {
    const newest = startFormFileRead(fileTarget(owner, formID));
    const current = await listFormFiles(fileTarget(owner, formID));
    const shown = editingRef.current?.generation === owner.generation ? editingRef.current.files ?? [] : owner.files ?? [];
    const changed = !sameManifest(current, shown);
    setEditing((editor) => (editor && editor.generation === owner.generation && editor.formID === formID ? {
      ...editor, ...(newest() ? { files: current } : {}), ...(changed ? { signatureCurrent: false, signatureStale: editor.signatureStale || editor.signatureCurrent } : {}),
    } : editor));
    if (changed) throw new FormActionError('attachments-changed');
    if (current.some((file) => !file.confirmed)) throw new FormActionError('attachments-pending');
    return current;
  }

  // The attachments section reports every list it reads or changes. A change
  // to the confirmed files clears the signature, as the server does.
  // Only for the editor and form the list was read for (ledger 223).
  function filesRead(generation: number, formID: string | null, files: FormFile[]) {
    setEditing((current) => {
      if (!current || current.generation !== generation || current.formID !== formID) return current;
      const changed = current.files !== null && !sameManifest(current.files, files);
      return { ...current, files, ...(changed ? { signatureCurrent: false, signatureStale: current.signatureStale || current.signatureCurrent } : {}) };
    });
  }

  async function sign(strokes: SignatureStrokes): Promise<boolean> {
    setTurned(false);
    if (saving) return false;
    setSaving(true);
    const release = kept?.hold(sessionUserID);
    setNotice(null);
    let signingStarted = false;
    try {
      const owner = editingRef.current;
      if (!owner) return false;
      const saved = await persist(true);
      const formID = saved.formID;
      const shown = await attachmentsAsShown(owner, formID);
      // Signed as reviewed: the server refuses, signing nothing, when the form
      // holds other answers or attachments by now (#8702).
      signingStarted = true;
      await signMyForm(owner.template.key, strokes, true, owner.ownerID, { saved, attachmentIDs: reviewedManifest(shown).map((file) => file.id) });
      // The signature covers every confirmed attachment the form holds when it
      // is stored. One added or removed on another device while it was on its
      // way is put on screen, and Submit waits for a new signature.
      // A list that cannot be read is
      // read again before Submit.
      const newestAfter = startFormFileRead(fileTarget(owner, formID));
      const after = await listFormFiles(fileTarget(owner, formID)).catch(() => null); // swallow-ok: Submit reads the attachments again and refuses on any difference
      if (after && !sameManifest(after, shown)) {
        setEditing((current) => (current && current.generation === owner.generation ? { ...current, ...(newestAfter() ? { files: after } : {}), signatureCurrent: false, signatureStale: true } : current));
        listRead.current += 1;
        setReload((value) => value + 1);
        setNotice({ text: t(FORM_FAILURE_TEXT['attachments-changed']), error: true });
        return true;
      }
      // The signature covers whatever the form held when it was stored. It is
      // read back: answers changed on another device since this review are
      // shown for review again, and Submit waits for a new signature over
      // them (the server fix is). A
      // read-back that fails changes nothing here; the save before Submit
      // still refuses answers changed elsewhere.
      const stored = await readStoredFormAnswers(owner.template.key, formID, owner.ownerID).catch(() => null); // swallow-ok: an unreadable form keeps the signature as saved; Submit saves against it again
      if (stored && (!sameStoredAnswers(owner.template, stored.answers, owner.answers) || (saved.dataVersion !== null && stored.dataVersion !== saved.dataVersion))) {
        showChanged(owner, stored);
        // The pad clears, so the next signature is drawn and consented to
        // for the answers now shown.
        return true;
      }
      setEditing((current) => (current && current.generation === owner.generation ? { ...current, signatureCurrent: true, signatureStale: false } : current));
      // The list reopens this form signed. A
      // read started before the signature is dropped, and the list is read
      // again now that the signature is stored.
      listRead.current += 1;
      setForms((current) => (current ? current.map((form) => (form.id === formID ? { ...form, signed: true, signatureCurrent: true } : form)) : current));
      setReload((value) => value + 1);
      void haptics.success();
      setNotice({ text: t('Signature saved for this version.'), error: false });
      return true;
    } catch (nextError) {
      // The server found the form changed since this review and signed
      // nothing: the stored answers go on screen for review .
      const owner = editingRef.current;
      if (owner && nextError instanceof FormActionError && nextError.reason === 'form-changed') {
        await showStoredAfterChange(owner);
        return true;
      }
      // The signing adapter does not distinguish most refusals from a lost
      // reply. Once it was called, the signature may already be stored.
      // So the earlier one can no longer be kept: only a confirmed save counts.
      if (owner?.formID && signingStarted) {
        newFormSignatures.set(owner.formID, 'unconfirmed');
        setEditing((current) => (current && current.generation === owner.generation ? { ...current, signatureCurrent: false } : current));
      }
      const fallback = signingStarted
        ? 'We couldn’t confirm your signature was saved. Check the form before signing again.'
        : 'Your signature was not saved. The form could not be prepared for signing. Try again.';
      setNotice({ text: t(formFailureText(nextError, fallback)), error: true });
      return false;
    } finally {
      setSaving(false);
      release?.();
    }
  }

  async function submit() {
    if (saving) return;
    setSaving(true);
    setSubmitPress((count) => count + 1);
    setSubmitting(true);
    setTurned(false);
    const release = kept?.hold(sessionUserID);
    setNotice(null);
    const owner = editingRef.current;
    let submissionStarted = false;
    const submitted = (text: string) => {
      void haptics.success();
      // Closes the editor this submission came from, here or, after Forms
      // unmounted, the one the route kept.
      if (owner) {
        if (editingRef.current?.generation === owner.generation) editingRef.current = null;
        setEditing((current) => (current && current.generation === owner.generation ? null : current));
      }
      setNotice({ text, error: false });
      setReload((value) => value + 1);
      announceWorkChanged();
    };
    try {
      if (!owner) return;
      const saved = await persist(true);
      const shown = await attachmentsAsShown(owner, saved.formID);
      // Filed as reviewed: the server refuses, filing nothing, when the form
      // holds other content or attachments by now (#8705).
      submissionStarted = true;
      const unreadSince = await submitMyForm(owner.template.key, owner.ownerID, { saved, attachmentIDs: reviewedManifest(shown).map((file) => file.id) });
      submitted(unreadSince
        ? t('Your form was received on {when}. Nobody is assigned to read it yet. To reach someone now, contact your campaign’s officers, such as the campaign chair or an Admin.', { when: groupMoment(unreadSince, viewerZone, locale, regionalFormats) ?? unreadSince })
        : t('Form submitted — in review'));
    } catch (nextError) {
      // The server found the form changed since this review, even if signed
      // again elsewhere, and filed nothing: the stored answers go on screen
      // for review, and Submit waits for a new signature over them. Nothing
      // is sent again.
      if (owner && nextError instanceof FormActionError && nextError.reason === 'form-changed') {
        await showStoredAfterChange(owner);
        return;
      }
      // A submission whose reply was lost may have filed the form. Its own
      // form is read back, so a retry closes the editor rather than filing a
      // second copy.
      const formID = (editingRef.current && editingRef.current.generation === owner?.generation ? editingRef.current.formID : null) ?? owner?.formID;
      if (owner && formID && !(nextError instanceof FormActionError && nextError.reason === 'session-changed')
        && await myFormWasFiled(formID, owner.ownerID).catch(() => false)) { // swallow-ok: an unreadable status keeps the submission's own failure, shown below
        // The lost reply may have said that nobody can read it yet.
        submitted(t('Your form was submitted.'));
        return;
      }
      if (nextError instanceof FormActionError && nextError.reason === 'signature-required') {
        setEditing((current) => (current ? { ...current, signatureCurrent: false } : current));
      }
      // The status read can be unavailable or arrive before a delayed write.
      const fallback = submissionStarted
        ? 'We couldn’t confirm your form was submitted. Check All forms before trying again.'
        : 'We couldn’t prepare your form for submission. Try again.';
      setNotice({ text: t(formFailureText(nextError, fallback)), error: true });
    } finally {
      setSaving(false);
      setSubmitting(false);
      release?.();
    }
  }

  const footer = Boolean(editing && editing.step >= editing.template.steps.length && !turned && !answerReveal.docked);
  const noticeView = notice || footer
    ? <FormNotice notice={notice} busy={saving} press={submitPress} footer={footer} /> : null;

  const turnNotice = turned ? noticeView : null;
  if (editing) {
    const total = editing.template.steps.length;
    const reviewing = editing.step >= total;
    const step = editing.template.steps[editing.step];
    const blurb = formTemplateBlurb(editing.template, runsDues, language);
    const cosigned = COSIGNED_FORM_TEMPLATE_KEYS.has(editing.template.key);
    const formCosigners = cosigned && editing.formID ? cosigning?.cosigners[editing.formID] ?? [] : [];
    const acceptedCosigners = formCosigners.filter((cosigner) => cosigner.status === 'accepted').length;
    return (
      <Screen scrollEnabled={!drawing} scrollRef={page}>
        {relay}
        <Button label={t('All forms')} variant="secondary" disabled={saving} disabledReason={t('Wait for the current action to finish.')} onPress={() => leaveForm('list')} />
        <Heading>{editing.template.label}</Heading>
        {blurb ? <Body muted>{blurb}</Body> : null}
        {editing.status === 'returned' && editing.reviewNote ? <Body>{t('Returned — {note}', { note: editing.reviewNote })}</Body> : null}
        {editing.rejected ? (
          <Card>
            <Body>{t('The answers you typed on this phone were not saved. The stored answers are shown below. Use your answers to replace them, or keep the stored answers.')}</Body>
            <Button label={t('Use my answers')} disabled={saving} disabledReason={t('Wait for the current action to finish.')} onPress={() => {
              const mine = editing.rejected;
              setEditing((current) => (current && current.generation === editing.generation && mine ? { ...current, answers: mine, dirty: true, rejected: null, signatureCurrent: false } : current));
            }} />
            <Button label={t('Keep the stored answers')} variant="secondary" disabled={saving} disabledReason={t('Wait for the current action to finish.')} onPress={() => {
              setEditing((current) => (current && current.generation === editing.generation ? { ...current, rejected: null } : current));
            }} />
          </Card>
        ) : null}
        {acceptedCosigners > 0 && !reviewing ? (
          <Body muted>{t('{n} co-signed this issue report as written. If you change any answer, their co-signatures are put on hold ("Needs re-affirm") and each co-signer is notified to review and re-affirm the new version. Reviewing without changing answers keeps every co-signature intact.', { n: acceptedCosigners })}</Body>
        ) : null}
        <Body muted>{t('Step {current} of {total}', { current: Math.min(editing.step, total) + 1, total: total + 1 })}</Body>
        {/* A step turn starts the next step at its top (#15916), so the answer to its save stands there. */}
        {answerReveal.docked ? null : turnNotice}
        {/* A draft that resumed past step 0 (a saved step, or a returned form at
            review) shows the full notice on every step, review included, so it
            is on screen wherever the member can enter health information
            (#12847, #13317). */}
        {reviewing && editing.openedStep > 0 ? <FormHealthNotice templateKey={editing.template.key} language={language} /> : null}
        {reviewing ? (
          <LiveFormFiling
            template={editing.template}
            answers={cleanFormAnswers(editing.template, editing.answers)}
            missing={missingRequiredFields(editing.template, cleanFormAnswers(editing.template, editing.answers))}
            unsaved={unsavedAnswerFields(editing.template, editing.answers)}
            attachments={{
              target: editing.formID ? fileTarget(editing, editing.formID) : null,
              files: editing.files,
              onFiles: (files) => filesRead(editing.generation, editing.formID, files),
            }}
            signatureCurrent={editing.signatureCurrent}
            signatureStale={editing.signatureStale}
            replacing={editing.replacingSignature === true}
            onReplacing={(replacingSignature) => {
              if (editing.formID && replacingSignature) newFormSignatures.set(editing.formID, 'unsaved');
              else if (editing.formID) newFormSignatures.delete(editing.formID);
              setEditing((current) => (current && current.generation === editing.generation ? { ...current, replacingSignature } : current));
            }}
            busy={saving}
            submitting={submitting}
            onSign={sign}
            onSubmit={() => { void submit(); }}
            onDrawingChange={setDrawing}
            onSignatureDraftChange={signatureChanged}
          />
        ) : null}
        {reviewing && cosigned ? (
          <LiveFormCosigners formID={editing.formID} ownerID={editing.ownerID} cosigners={formCosigners} busy={saving} onChanged={() => setReload((value) => value + 1)} />
        ) : null}
        <View {...answerReveal.block} style={styles.answerForm}>
          {!reviewing && step ? (
            <View style={styles.field}>
              {step.title ? <Heading level={2}>{step.title}</Heading> : null}
              {editing.step === 0 || editing.openedStep > 0 ? <FormHealthNotice templateKey={editing.template.key} language={language} /> : null}
              {step.fields.map((field) => (
                <FormFieldInput key={field.key} field={field} value={editing.answers[field.key]} onChange={(next) => answer(field.key, next)} reveal={answerReveal.fieldFor(field.key)} />
              ))}
            </View>
          ) : null}
          {editing.boundUnit ? null : <NativeUnitChoice workflow={unitWorkflow} disabled={saving} />}
          <ActionsWithDock reveal={answerReveal} notice={noticeView} style={styles.actions}>
            {reviewing ? null : <Button label={editing.step === total - 1 ? t('Review & submit') : t('Next')} disabled={saving} disabledReason={t('Wait for the current action to finish.')} onPress={() => goToStep(editing.step + 1)} />}
            {editing.step > 0 ? <Button label={t('Back')} variant="secondary" disabled={saving} disabledReason={t('Wait for the current action to finish.')} onPress={() => leaveForm('previous')} /> : null}
            <Button label={saving && !submitting ? t('Saving…') : t('Save')} variant="secondary" busy={saving && !submitting} disabled={saving} disabledReason={t('Wait for the current action to finish.')} onPress={() => { setTurned(false); void save(); }} />
          </ActionsWithDock>
          {!answerReveal.docked && !turned ? noticeView : null}
        </View>
      </Screen>
    );
  }

  const openDraft = (template: FormTemplate, form: MemberForm | null, opened: OpenedForm | null = null) => {
    openRequest.current += 1;
    setNotice(null);
    const asked = form ? newFormSignatures.get(form.id) : undefined;
    editorGeneration.current = nextFormEditorGeneration(editorGeneration.current);
    updateEditing({
      ownerID: userID,
      generation: editorGeneration.current,
      template,
      formID: form?.id ?? null,
      answers: opened?.answers ?? form?.answers ?? {},
      step: Math.max(0, Math.min(template.steps.length, form?.step ?? 0)),
      openedStep: Math.max(0, Math.min(template.steps.length, form?.step ?? 0)),
      dataVersion: opened?.dataVersion ?? null,
      status: form?.status ?? 'draft',
      reviewNote: form?.reviewNote ?? '',
      signatureCurrent: Boolean(form?.signatureCurrent) && asked !== 'unconfirmed',
      replacingSignature: asked === 'unsaved',
      signatureStale: Boolean(form?.signed && !form.signatureCurrent),
      dirty: false,
      unconfirmed: [],
      baseAnswers: opened?.stored ?? form?.storedAnswers ?? {},
      closed: false,
      ...(form?.boundUnit ? { boundUnit: form.boundUnit } : {}),
      files: null,
    });
  };

  // A sealed form's answers are opened through the sensitive-content API
  // before its editor opens; one that cannot be opened never opens.
  async function openForm(template: FormTemplate, form: MemberForm, request = ++openRequest.current) {
    if (!formIsSealed(form.templateKey)) { openDraft(template, form); return; }
    setStarting(form.templateKey);
    try {
      const opened = await openFormAnswers(form, userID);
      if (request === openRequest.current) openDraft(template, form, opened);
    } catch (nextError) {
      if (request === openRequest.current) setNotice({ text: t(formFailureText(nextError, 'The form didn’t open. Check your connection and try again.')), error: true });
    } finally {
      setStarting(null);
    }
  }

  // Ledger 1527 (#9300): a saved form opens under the exact template it was
  // filed with. One that names its template scope never borrows the startable
  // template of the same key, which may be another schema; with its row
  // unreadable it says it cannot be opened. Unscoped forms keep the fallback.
  async function openSavedForm(fallback: FormTemplate, form: MemberForm, request = ++openRequest.current) {
    const pinned = templateForForm(templates ?? [], form);
    if (!pinned && formIsScoped(form)) {
      setNotice({ text: t("This form can't be opened until its template is available."), error: true });
      return;
    }
    await openForm(pinned ?? fallback, form, request);
  }

  // A new form starts from the member's open draft of that template when one
  // exists outside the recent list, because save_form_draft would otherwise
  // replace that draft's answers with this empty form's.
  // Only a genuinely new form drops the Dues choice.
  async function startForm(template: FormTemplate) {
    if (starting) return;
    setStarting(template.key);
    setNotice(null);
    const request = ++openRequest.current;
    try {
      let draft: MemberForm | null;
      try {
        draft = await loadMyOpenFormDraft(userID, template.key);
      } catch {
        if (request !== openRequest.current) return;
        setNotice({ text: t('We couldn’t check for an existing draft. Try opening the form again.'), error: true, startTemplateKey: template.key });
        return;
      }
      if (request !== openRequest.current) return;
      if (draft) await openSavedForm(template, draft, request);
      else openDraft(formTemplateForNewStart(template, runsDues), null);
    } finally {
      setStarting(null);
    }
  }

  // An approved form's official filing copy goes to the device's share sheet,
  // as the website offers it (part 2 of).
  async function shareFiling(form: MemberForm) {
    if (filing) return;
    setFiling(form.id);
    setFilingStepUp(false);
    setNotice(null);
    try {
      await shareFilingCopy(form.id, userID, isShippedLanguage(language) ? language : DEFAULT_LANGUAGE);
    } catch (nextError) {
      if (nextError instanceof FormFileError && nextError.reason === 'step-up') setFilingStepUp(true);
      else setNotice({ text: t('Could not prepare the filing copy. Try again.'), error: true });
    } finally {
      setFiling(null);
    }
  }

  return (
    <Screen scrollEnabled={!drawing} scrollRef={page}>
      <Heading>{t('Forms')}</Heading>
      <Body muted>{t('Start, fill in, sign and submit your forms here.')}</Body>
      {notice?.startTemplateKey ? null : noticeView}
      {error ? (
        <Card><Body muted>{t(error)}</Body><Button label={t('Try again')} variant="secondary" onPress={() => setReload((value) => value + 1)} /></Card>
      ) : templates === null || forms === null || formsOwner !== sessionUserID ? (
        <StateMessage loading title={t('Loading forms')} body={t('Getting your forms.')} />
      ) : (
        <>
          {cosigning ? (
            <LiveCosignRequests
              requests={cosigning.requests}
              templateFor={(request) => (request.grievance ? templateForForm(templates, request.grievance) : null)}
              ownerID={userID}
              drawingChange={setDrawing}
              onChanged={() => setReload((value) => value + 1)}
            />
          ) : null}
          <Heading level={2}>{t('Your forms')}</Heading>
          {forms.length === 0 ? <StateMessage compact title={t('No forms yet')} body={t('Forms you start appear here with their status.')} /> : returnedFormsFirst(forms).map((form) => {
            const template = templateForForm(templates, form);
            const unfinished = form.status === 'draft' || form.status === 'returned';
            const updatedAt = groupMoment(form.updatedAt, viewerZone, locale, regionalFormats);
            const signature = sentSignatureText(form, typedSignature(form), { t, timeZone: viewerZone, locale, regionalFormats });
            return (
              <Card key={form.id}>
                {/* #13103 (android-steward-137): a long form name wrapped the shared
                    row and dropped its status chip under the title on the left. The
                    name now wraps beside the chip, which stays on its first line
                    (the chip and a heading-3 line are both 23 pt tall). */}
                <View style={[styles.titleRow, largerText ? styles.titleStack : null]}>
                  <View style={largerText ? null : styles.titleText}><Heading level={3}>{formName(form) || t('Form name unavailable')}</Heading></View>
                  <StatusPill label={nativeCatalogLabel(language, formStatusLabel(form.status))} tone={formStatusTone(form.status)} />
                </View>
                {updatedAt ? <Body muted>{t('Updated {when}', { when: updatedAt })}</Body> : null}
                {signature ? <Body muted>{signature}</Body> : null}
                {/* #12808 (ios-admin-279, android-admin-284): the steward's note is the one thing to act on, so it is a notice. */}
                {form.status === 'returned' && form.reviewNote ? <Notice announce={false}>{t('Committee note: {note}', { note: form.reviewNote })}</Notice> : null}
                {formIsEditable(form) && template ? (
                  <Button label={t('Continue')} accessibilityLabel={t('Continue {form}', { form: labelFor(form) })} variant="secondary" onPress={() => { void openForm(template, form); }} />
                ) : null}
                {/* As on the website, a form that was sent can still be read. */}
                {!unfinished ? (
                  <Button label={t('Read submitted form')} accessibilityLabel={t('Read the submitted form {form}', { form: labelFor(form) })} variant="secondary" onPress={() => setReadingForm(form.id)} />
                ) : null}
                {form.status === 'approved' ? (
                  <Button
                    label={filing === form.id ? t('Preparing filing copy…') : t('Download filing copy')}
                    accessibilityLabel={t('Download the filing copy of {form}', { form: labelFor(form) })}
                    variant="secondary"
                    busy={filing === form.id}
                    disabled={filing !== null}
                    disabledReason={t('Wait for the current action to finish.')}
                    onPress={() => { void shareFiling(form); }}
                  />
                ) : null}
                {/* #14123: a saved form can be named in a conversation. */}
                <ShareItemAction share={share} id={form.id} accessibilityLabel={t('Share {form} in a conversation', { form: labelFor(form) })} />
                {unfinished ? <FormHealthNotice templateKey={form.templateKey} language={language} collapsed /> : null}
              </Card>
            );
          })}
          {formHistory?.status === 'failed' ? <Body accessibilityRole="alert">{historyCopy.error}</Body> : null}
          {formHistory?.cursor ? <Button
            label={formHistory.status === 'loading' ? historyCopy.loading : historyCopy.load}
            variant="secondary"
            busy={formHistory.status === 'loading'}
            onPress={() => { void openOlderForms(); }}
          /> : null}
          <Heading level={2}>{t('Start a form')}</Heading>
          <NativeUnitChoice workflow={unitWorkflow} disabled={starting !== null} />
          {/* Ledger 1466 (a): while one form opens, the other rows are unavailable
              and say why, as the Start button did before #13657. */}
          {starting !== null ? <Body muted>{t('Wait until the form that is opening has loaded.')}</Body> : null}
          {/* The list row Pay and Work compose too, part for part (ledger 1424
              folds the three into one shared part once the phone Kit exists, 2.16). */}
          {/* #12813: the forms to start are one list
              of rows a group, each starting (or continuing) its form when
              pressed. The genetic-information notice is on each FMLA form's
              first screen, so the row carries none. */}
          {unitContext && !unitChosen ? <Body muted>{t('Choose the unit for this work to see its forms.')}</Body> : startable.length === 0 ? <StateMessage compact title={t('No forms to start')} body={t('Your organization has no forms open right now.')} /> : formStartGroups(startable).map((group) => (
            <View key={group.key} style={styles.formGroup}>
              <Heading level={3}>{t(group.label)}</Heading>
              <Group>{group.templates.map((template, index) => {
                const draft = forms.find((form) => form.templateKey === template.key && formIsEditable(form));
                const blurb = formTemplateBlurb(template, runsDues, language);
                const label = draft ? t(draft.status === 'returned' ? 'Fix and resubmit {form}' : 'Continue your draft of {form}', { form: template.label }) : t('Start {form}', { form: template.label });
                const waiting = starting !== null && starting !== template.key;
                return (
                  <GroupRow key={`${template.key}-${template.version}`} last={index === group.templates.length - 1}>
                    {/* blocked-control: "Wait until the form that is opening has loaded." shows above the groups while one opens, and is this row's hint */}
                    <Pressable accessibilityRole="button" accessibilityLabel={label}
                      accessibilityHint={waiting ? t('Wait until the form that is opening has loaded.') : blurb || undefined}
                      accessibilityState={{ busy: starting === template.key, disabled: waiting }} disabled={waiting}
                      // One form opens at a time; the other rows are unavailable meanwhile.
                      onPress={() => { if (starting !== null) return; if (draft) void openSavedForm(template, draft); else void startForm(template); }}
                      style={({ pressed }) => [styles.formRow, { opacity: pressed ? 0.7 : 1 }]}>
                      <View style={styles.titleText}>
                        <Text style={[styles.fieldLabel, { color: waiting ? theme.mutedForeground : theme.foreground }]}>{template.label}</Text>
                        {blurb ? <Body muted>{blurb}</Body> : null}
                      </View>
                      {starting === template.key ? <Body muted>{t('Opening…')}</Body>
                        : draft ? <StatusPill label={t(draft.status === 'returned' ? 'Returned to you' : 'Draft')} tone={draft.status === 'returned' ? 'due' : 'neutral'} /> : null}
                      <Text accessibilityElementsHidden importantForAccessibility="no" style={[styles.fieldLabel, { color: theme.mutedForeground }]}>›</Text>
                    </Pressable>
                    {notice?.startTemplateKey === template.key ? noticeView : null}
                  </GroupRow>
                );
              })}</Group>
            </View>
          ))}
        </>
      )}
      <ShareItemWindowSheet share={share} />
      {readingForm ? <LazyConversationFormReader key={`${sessionUserID}:${readingForm}`} formID={readingForm} own onClose={() => setReadingForm(null)} /> : null}
    </Screen>
  );
}

// #12813: the forms to start, grouped. The organization's own
// forms and any form not named here are requests and reports.
type FormStartGroup = { key: 'grievances' | 'leave' | 'requests'; label: 'Issues' | 'Leave' | 'Requests and reports'; templates: FormTemplate[] };
const GRIEVANCE_FORM_KEYS = new Set(['grievance', 'alliance_grievance', 'non_selection']);
function formStartGroups(templates: readonly FormTemplate[]): FormStartGroup[] {
  const groups: FormStartGroup[] = [
    { key: 'grievances', label: 'Issues', templates: [] },
    { key: 'leave', label: 'Leave', templates: [] },
    { key: 'requests', label: 'Requests and reports', templates: [] },
  ];
  for (const template of templates) {
    const group = GRIEVANCE_FORM_KEYS.has(template.key) ? groups[0]! : template.key.startsWith('fmla_') ? groups[1]! : groups[2]!;
    group.templates.push(template);
  }
  return groups.filter((group) => group.templates.length > 0);
}

const styles = StyleSheet.create({
  formGroup: { gap: spacing.sm },
  formRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: minimumTouchTarget },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { minHeight: minimumTouchTarget, borderRadius: radii.pill, paddingHorizontal: spacing.md, justifyContent: 'center' },
  chipText: { fontSize: 14, lineHeight: 18, ...typeface.controlStrong },
  chipTextCentered: { textAlign: 'center' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, justifyContent: 'space-between' },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  // At larger text the chip left the name a column a few letters wide ("Rep / orte").
  titleStack: { flexDirection: 'column' },
  titleText: { flex: 1, minWidth: 0 },
  eyebrow: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  fieldLabel: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, lineHeight: 22 },
  multiline: { minHeight: 120, textAlignVertical: 'top' },
  actions: { gap: spacing.sm },
  field: { gap: spacing.sm },
  reportForm: { gap: spacing.lg },
  switchLabel: { flex: 1 },
  checkRow: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  checkBox: { width: 24, height: 24, borderWidth: 2, borderRadius: radii.sm, alignItems: 'center', justifyContent: 'center' },
  checkMark: { fontSize: 15, lineHeight: 18, ...typeface.controlStrong },
  healthHint: { ...typeface.controlStrong },
  healthToggle: { minHeight: minimumTouchTarget, justifyContent: 'center' },
  answerForm: { gap: spacing.lg },
});
