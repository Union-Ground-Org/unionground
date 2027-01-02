import { isDemoPractice, PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
import { REGISTRY_SEARCH_MIN_LENGTH } from '../../../../src/features/unionCatalog/registryQuery.js';
import { PairedCards } from '../components/PairedCards';
import { useBusinessRequests, useBusinessOperationCache, useBusinessRequestOwner } from '../lib/useBusinessWriter';
import { BUSINESS_SAVED_STALE, checkBusinessContinuation, settleBusinessWrite } from '../lib/businessWriteContinuation';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { useBusinessOperation, useBusinessWriter, useBusinessState, useBusinessSubjectState } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { rowNameRoom } from '../lib/lineBreaks';
import { useReadingFrame } from '../lib/readingRegions';
import { useTextScale } from '../lib/textScale';
import { nativeChapterText, type NativeUiKey } from '../lib/nativeUiCopy';
import { usePendingNoticeSend } from './noticePendingSend';
import { withReadDeadline } from '../lib/readDeadline';
import { CaseStepNamesNotice } from '../components/CaseStepNamesNotice';
import { lookForSaved } from '../lib/unansweredWrite';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { findOwnCoachingEntry } from '../services/ownCoachingEntry';
import { isReadRefusal } from '../lib/readRefusal';
import { defineRetainedSurface, useRetainedDraft, type Held, type RetainedAttempt } from '../lib/retainedDraft';
import * as Crypto from 'expo-crypto';
import { Redirect, useRouter } from 'expo-router';
import { loadPublishedBallotOptions, type PublishedBallotOption } from '../services/campaignRegistry';
import { Fragment, Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { AccessibilityInfo, Alert, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text, TextInput } from '../components/Text';
import { ActionsWithDock } from '../components/KeyboardActionDock';
import { useScreenKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { LengthCounter } from '../components/LengthCounter';

import {
  TransactionalButton,
  TransactionalReveal,
  useTransactionalAction,
  type TransactionalAction,
} from '../components/TransactionalAction';
import { CaseRowOpens, CaseRowPressable } from '../components/CaseRowPressable';
import { ChapterConnectionVerification } from '../components/ChapterVerificationControls';
import {
  chapterConnectionIsVerifiable,
  chapterConnectionProviderLine,
  enterpriseControlsCopy,
  isPlannedChapterCapability,
  verifiableConnectionChapter,
} from '../lib/chapterAdministration';
import { Body, Button, Card, Heading, Notice, Screen, StateMessage, StatusPill } from '../components/ui';
import { caseListStatus, openCasesFirst } from '../lib/caseListStatus';
import { useZoneCalendarDay } from '../lib/useZoneCalendarDay';
import { caseDeadlineZones } from '../lib/whatMattersShared';
import { AGREEMENT_STATUS_TONES, CONNECTION_STATUS_TONES, ballotStatusTone, toneFrom } from '../lib/featureStatusTones';
import { DateField } from '../components/DateField';
import { LiveAppointmentsFeature } from './LiveAppointmentsFeature';
import { LiveLivedInScreen, LiveSurveyHistory } from './LiveLivedInScreens';
import { chapterTasksHref } from '../lib/myWorkFilters';
import { StewardGroupDirectory } from './StewardGroupDirectory';
import { PresidentReviewHistory } from './PresidentReviewHistory';
import { PresidentTrends } from './PresidentTrends';
import { PresidentChapterHistory } from './PresidentChapterHistory';
import { MemberSupportScreen } from './MemberSupportScreen';
import { stewardAlertFromSource } from '../lib/stewardAlertLink';
import { ChapterMembershipsScreen } from './ChapterMembershipsScreen';
import { MemberImportScreen } from './MemberImportScreen';
import { OrganizationGroupsScreen } from './OrganizationGroupsScreen';
import { OrgStructureScreen } from './OrgStructureScreen';
import { PayToolsRoute } from './mi1/PayToolsScreen';
import { Mi1FeatureScreen } from './mi1/Mi1FeatureScreen';
import { Mi1AnalyticsScreen } from './mi1/Mi1AnalyticsScreen';
import { ChapterConnectionsBack, ConnectionSuggestionsPanel } from './mi1/ConnectionSuggestionsPanel';
import type { ConnectionHandshakeSubmission } from './mi1/ConnectionHandshakeRequest';
import { nativeConnectionCopy } from '../lib/connectionSuggestionsShared';
import { unionOrganizationSearchable } from '../lib/chapterLifecycle';
import { CollectiveActionsPage } from './mi1/CollectiveActionsPage';
import { OrganizationIntelligenceScreen } from './mi1/OrganizationIntelligenceScreens';
import { Mi1QaFeatureScreen } from './mi1/Mi1QaFeatureScreen';
import { canOpenFeature, featureTitle, isStewardDeskSectionKey, type FeatureKey } from '../lib/featureCatalog';
import { chapterHealthReadMessage, HEALTH_DRIVER_FIELDS, healthDriverRows, healthSnapshotOverwrite, healthSnapshotOverwriteMessage, validHealthDate } from '../lib/chapterHealth';
import { pulseTier } from '../lib/pulseCatalog';
import { COACHING_ATTENTION_TONES } from '../lib/featureStatusTones';
import { chapterLifecycleCopy, HANDSHAKE_LIST_LIMIT } from '../lib/chapterLifecycleCopy';
import { chapterMembershipRoleLabels, chapterOfficeLabels } from '../lib/chapterAdministrationCopy';
import { LIVE_STAFF_ROLE_LABELS, chapterHealthMembershipGrants, explicitLiveStaffHat, selectedChapterIDFromApp, staffAuthorityScopeKey } from '../lib/hatFunctions';
import { resumeDraftReadsFailed, subscribeResumeDrafts } from '../lib/resumeDraftHolder';
import { StaffRolePicker } from '../components/StaffRolePicker';
import { SavedWorkCheckFailed } from '../components/SavedWorkCheckFailed';
import { isMi1FeatureKey } from '../lib/mi1Shared';
import { memberCaseLabels } from '../lib/caseStepLabels';
import { useOrganizationCaseTypes } from '../services/organizationCaseTypes';
import { ShutOffCaseIntakeCard } from './ShutOffCaseIntakeCard';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useFeaturePageView } from '../lib/useFeaturePageView';
import { removalOutcomeLabel, removalRoleLabel, type OfficerRemovalDetail } from '../lib/governanceShared';
import { loadMobileOfficerRemovalDetails } from '../services/governance';
import { caseDueLine, casesByDeadline, MAX_DASHBOARD_CASES, type MemberCase } from '../models/member';
import { ballotsInDateOrder } from '../lib/ballotOrder';
import { haptics } from '../services/haptics';
import {
  addMobileHealthCoaching,
  closeMobileHandshake,
  countersignMobileHandshake,
  loadMobileBallots,
  loadEarlierMemberCases,
  refreshMemberCaseProjections,
  loadMobileConnectionReadiness,
  loadMobileHandshakeTargets,
  loadMobileHandshakes,
  loadMobileChapterBinding,
  loadMobileHandshakeDocuments,
  loadMobileHealthPortfolio,
  recordMobileFeaturePageView,
  recordMobileHealthSnapshot,
  requestMobileConnectionSetup,
  requestMobileChapterBinding,
  requestMobileHandshake,
  respondMobileHandshake,
  searchMobileUnionOrganizations,
  shareMobileHandshakeDocument,
  submitMobileBallotVote,
  type MemberCaseHistoryPage,
  type MobileBallot,
  type MobileConnectionReadiness,
  type MobileHandshake,
  type MobileChapterBinding,
  type MobileHandshakeDocument,
  type MobileHandshakeTarget,
  type MobileUnionOrganization,
  type MobileHealthChapter,
  type MobileHealthDrivers,
} from '../services/supabase';
import { useApp } from '../state/AppProvider';
import { DeskFeature, PreviewFeatureScreen } from './PreviewFeatureScreen';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { gatePageViewRecorder, useProductAnalyticsEnabled } from '../services/analyticsPreference';
import { captureNativeScreen } from '../services/observability';
import { useScimReleased } from '../services/scimRelease';
import { useSsoReleased } from '../services/ssoRelease';
import { deviceCalendarDay, deviceDay, formatBallotClosingTime, groupMoment } from '../lib/evidenceTimestamp';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { zoneForGroup } from '../../../../src/lib/groupTimeZoneModel.js';
import { BALLOT_FINAL_HINT, BALLOT_RECEIPT_SENTENCE, BALLOT_STORAGE_SENTENCE, ballotCastConfirmation } from '../lib/ballotDisclosure';
import { BallotRetaliationGuide } from './BallotRetaliationGuide';
import { NativeFeatureGuide } from './guideLayers/GuideLayers';
import { StewardDeskSectionsScreen } from './StewardDeskSectionsScreen';
import { ChapterNoticesScreen } from './ChapterNoticesScreen';
import { ChapterInvitationsScreen } from './ChapterInvitationsScreen';
import { AdvisorChapterScreen, AdvisorLocal, AdvisorRoles } from './AdvisorLocal';
import { CoordinatorPeopleScreen } from './CoordinatorPeopleScreen';
import { createHandshakeOperations } from './handshakeOperations';
import { LiveBeHeardScreen, LiveCampaignsScreen, LiveCaseQueueScreen, LiveCaseworkDeskScreen, LiveFormsScreen, LiveSearchScreen, type FormEdit, type FormOutcome } from './LiveFeatureScreens';
import { useKeptFormEditor } from './forms/keptFormEditor';
import { KeptDraftsContext, useKeptDrafts } from '../lib/keptDrafts';
import { mfaChallengeKey } from '../lib/mfaChallengeKey';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { businessRpcProvenance } from '../services/businessWriters';

import { typeface } from '../theme/typeface';
import { inReaderLanguage } from '../../../../src/lib/bilingualContent.js';
// The member's Product analytics switch gates the request itself
// (REQ-UNIONGROUND-VISIBLE-ANALYTICS-OPT-OUT-20261016).
// The same gate covers the pseudonymous PostHog screen view (#6247).


type FeatureScreenProps = {
  featureKey: FeatureKey; sourceID?: string; chapterID?: string; visitID?: string; chapterLabel?: string; chaptersLabel?: string; casesLabel?: string; rightsLabel?: string;
  /** My issues opened by Open an issue under + or on My work: the form opens once. */
  openCaseRequested?: boolean; onOpenCaseRequested?: () => void;
};

// The fictional preview draws its own screens; a live session never does.
export function FeatureScreen(props: FeatureScreenProps) {
  const { mode } = useApp();
  return mode === 'preview'
    ? <PreviewFeatureScreen featureKey={props.featureKey} sourceID={props.sourceID} />
    : <LiveFeatureScreen {...props} />;
}

function LiveFeatureScreen({ featureKey, sourceID, chapterID, visitID, chapterLabel, chaptersLabel, casesLabel, rightsLabel, openCaseRequested, onOpenCaseRequested }: FeatureScreenProps) {
  const { catalogLabel, language, t } = useNativeUi();
  const {
    dashboard, error, refreshing, refresh, mode, session, authorizedRoles, staffRoleChoices, chosenStaffRole,
    chapterRoles, organizationRoles, organizationID, chapterMemberships, locked, assuranceUnavailable,
    notificationHistoryScope, sessionRestricted, sessionRestrictionPending, sampleHat, sharedDemoVisit,
  } = useApp();
  const writer = useBusinessWriter();
  const recordFeaturePageView = useMemo(() => gatePageViewRecorder((page, hat, signal) => {
    captureNativeScreen(page);
    return recordMobileFeaturePageView(writer, page, hat, signal);
  }), [writer]);
  const partnerScope = JSON.stringify([mode, dashboard?.member.id, organizationID,
    chapterMemberships.find((entry) => entry.selected)?.chapterID ?? dashboard?.member.chapterID,
    authorizedRoles, locked, assuranceUnavailable]);
  // The open Forms editor survives the gates below while a return to the
  // foreground re-checks the session (#8724): kept for
  // the signed-in member in the scope the app settles on, and dropped on
  // sign-out, a refused resume, another member or a real scope change.
  const settledScope = mode === 'authenticated' && dashboard
    ? JSON.stringify([dashboard.member.id, organizationID,
      chapterMemberships.find((entry) => entry.selected)?.chapterID ?? dashboard.member.chapterID, authorizedRoles])
    : null;
  const formsEditor = useKeptFormEditor<FormEdit, FormOutcome>(session?.user.id ?? null, mode, settledScope);
  // #15131: the Dues and Chapter memberships drafts, kept the same way through
  // a return to the foreground, when the gate below unmounts their screens,
  // and which saved form's Share window is open on Forms (#16082).
  const keptDrafts = useKeptDrafts(session?.user.id ?? null, mode, settledScope);
  // A shipping address belongs to this sign-in, not just this account.
  // Keep it above the lock key and the temporary foreground loading gate.
  const rewardLogin = featureKey === 'rewards' && session && !sessionRestricted ? mfaChallengeKey(session) : null;
  const rewardDrafts = useKeptDrafts(rewardLogin,
    mode, settledScope && JSON.stringify([settledScope, sampleHat, Boolean(sharedDemoVisit), chosenStaffRole]));
  // AUTHENTICATED PAGE-VIEW PRODUCER: a live session
  // records one page view per feature screen focus.
  // While Product analytics is off the hook stays idle, so turning it back on
  // records the screen in view instead of a skipped view blocking it a minute.
  const productAnalytics = useProductAnalyticsEnabled();
  useFeaturePageView(featureKey, mode === 'authenticated' && productAnalytics === true, recordFeaturePageView);
  const title = featureTitle(featureKey);
  const noticeEntry = featureKey === 'chapter-notices' || featureKey === 'steward-broadcasts';
  const heldNotice = usePendingNoticeSend(noticeEntry && session?.user.id
    ? `${session.user.id}|${chapterMemberships.find(row => row.selected)?.chapterID ?? ''}` : '');

  // While the app checks the session, on every return to it, no role is known
  // yet. The cover says so; a refusal drawn behind it was read out by TalkBack.
  if (mode === 'booting') return <Screen>{null}</Screen>;
  if (!canOpenFeature(mode, featureKey, chapterRoles, organizationRoles) && !(mode === 'authenticated' && noticeEntry && heldNotice)) {
    if (featureKey === 'integrations') {
      return (
        <AuthorizationGate
          title={t('{title} is not open to your role', { title: catalogLabel(title) })}
          body={catalogLabel('Only organization Admins and the campaign chair set up connected services. This role cannot start a connection.')}
          rolePicker={staffRoleChoices.length > 1}
        />
      );
    }
    return (
      <AuthorizationGate
        title={t('{title} is not open to your role', { title: catalogLabel(title) })}
        body={staffRoleChoices.length > 1
          ? chosenStaffRole
            ? t('Working as {role} does not open this destination. Choose another role to continue.', { role: catalogLabel(LIVE_STAFF_ROLE_LABELS[chosenStaffRole]) })
            : t('This account holds more than one staff role. Choose which one to work as to open staff work.')
          : t('Your current campaign role does not grant this destination. Ask a campaign Admin if your assignment changed.')}
        rolePicker={staffRoleChoices.length > 1}
        asked
      />
    );
  }

  if (isMi1FeatureKey(featureKey)) {
    return <Mi1FeatureScreen featureKey={featureKey} />;
  }

  if (featureKey === 'analytics') {
    return <Mi1AnalyticsScreen />;
  }

  // #14961: these organization-scoped routes, like their keyed neighbours,
  // start afresh on a member, organization, chapter, role or lock change, so
  // no screen keeps the previous organization's data after a switch.
  if (featureKey === 'organization-map') return <KeptDraftsContext.Provider value={keptDrafts}><OrganizationIntelligenceScreen key={partnerScope} /></KeptDraftsContext.Provider>;

  if (featureKey === 'actions') return <KeptDraftsContext.Provider value={keptDrafts}><CollectiveActionsPage key={partnerScope} /></KeptDraftsContext.Provider>;

  if (featureKey === 'qa') {
    return <Mi1QaFeatureScreen />;
  }

  if (featureKey === 'member-support') {
    // REQ-UG-HOME-NUDGES-20261001: ?source=onboarding opens the checklist.
    // Record 14110: an accommodation status notice opens the requests (?source=accommodations).
    if (sourceID === 'accommodations') return <MemberSupportScreen initialTab="accommodations" />;
    // #15838: Open alert on the Steward's Home and requests opens that alert first.
    const openAlert = stewardAlertFromSource(sourceID);
    if (openAlert) return <MemberSupportScreen openAlert={openAlert} />;
    return sourceID === 'onboarding' ? <MemberSupportScreen initialTab="onboarding" /> : <MemberSupportScreen />;
  }

  // REQ-UG-MEMBER-ORG-STRUCTURE-VIEW-20260922: member-facing, read-only,
  // and handled before the dashboard gate because the structure does not depend
  // on the member's own case workspace.
  if (featureKey === 'org-structure') return <OrgStructureScreen key={partnerScope} />;


  if (featureKey === 'chapter-memberships' && sourceID === 'import') return <MemberImportScreen />;

  if (featureKey === 'chapter-memberships') return <KeptDraftsContext.Provider value={keptDrafts}><ChapterMembershipsScreen key={partnerScope} /></KeptDraftsContext.Provider>;


  if (featureKey === 'organization-groups') return <OrganizationGroupsScreen key={partnerScope} />;

  if (!dashboard) {
    // BUG-UNIONGROUND-LOADING-NEVER-ENDS-AND-NO-RETRY-20261122 (#9459, M1-19):
    // a failed workspace load used to leave every feature screen on its
    // loading copy for as long as it stayed open. AppProvider records the
    // failure in `error`; say so, offer Try again, and let pull-to-refresh
    // retry, as Messages and Activity do. Only a signed-in session passes the
    // role gate above, so refresh() always has a session to act on here.
    const retry = () => { void refresh('user-refresh'); };
    const name = casesLabel ?? rightsLabel ?? nativeChapterText(catalogLabel(title), chapterLabel, language, chaptersLabel);
    return (
      <Screen refreshing={refreshing} onRefresh={retry}>
        <StateMessage
          title={error ? t('{title} could not load', { title: name }) : t('{title} is loading', { title: name })}
          body={error ? catalogLabel(error) : t('Getting your latest information.')}
          action={error
            ? <Button label={t('Try again')} variant="secondary" disabled={refreshing} busy={refreshing} onPress={retry} />
            : null}
        />
      </Screen>
    );
  }

  if (featureKey === 'pay') return <KeptDraftsContext.Provider value={keptDrafts}><PayToolsRoute key={partnerScope} /></KeptDraftsContext.Provider>;


  // Live sessions never reuse SAMPLE fixtures or local-success mutations.
  // Every route below refreshes a current RLS projection.
  if (featureKey === 'cases') {
    const scope = JSON.stringify([notificationHistoryScope, partnerScope, sessionRestricted, sessionRestrictionPending]);
    return <CasesFeature key={scope} organizationLabel={casesLabel} writer={writer} requested={openCaseRequested} onRequested={onOpenCaseRequested} />;
  }
  if (featureKey === 'voting') return <LiveVotingFeature key={JSON.stringify([session?.user.id, partnerScope])} chapterLabel={chapterLabel} />;
  if (featureKey === 'appointments') return <LiveAppointmentsFeature key={partnerScope} />;
  if (featureKey === 'partners') return <LivePartnersFeature key={partnerScope} />;
  if (featureKey === 'vp' && sourceID === 'chapter-history') {
    return <PresidentChapterHistory key={partnerScope} chapterLabel={chapterLabel} />;
  }
  if (featureKey === 'chapter-health' || featureKey === 'advisor' || featureKey === 'vp') {
    const advisor = featureKey === 'advisor' && session && organizationID && !locked && !sessionRestricted && !sessionRestrictionPending && !assuranceUnavailable
      ? { organizationWide: organizationRoles.includes('advisor'), chapterId: chapterMemberships.find(row => row.selected)?.chapterID ?? dashboard.member.chapterID ?? null }
      : null;
    if (advisor) {
      const namedChapter = advisor.organizationWide && chapterID ? chapterID : null;
      const key = JSON.stringify([partnerScope, session?.user.id, advisor, namedChapter, visitID ?? null]);
      if (sourceID === 'chapter' && namedChapter) {
        const ownChapterName = chapterMemberships.find(row => row.selected)?.name ?? null;
        return <AdvisorChapterScreen key={key} chapterId={namedChapter} ownChapterName={ownChapterName} />;
      }
      if (sourceID === 'roles') return <AdvisorRoles key={key} scope={advisor} initialChapter={namedChapter} initialChapterVisit={visitID ?? null} />;
      if (sourceID === 'invite') return <ChapterInvitationsScreen key={key} title={t('Invite people')} advisor={advisor} initialChapter={namedChapter} initialChapterVisit={visitID ?? null} />;
    }
    return <LiveHealthFeature title={title} homeChapterFirst={featureKey !== 'chapter-health'} showPortfolioSummary={featureKey === 'chapter-health'} showPresidentReviews={featureKey === 'vp'} chapterLabel={chapterLabel} chaptersLabel={chaptersLabel}
      advisorDesk={Boolean(advisor)} />;
  }
  if (featureKey === 'chapters') return <ChaptersFeature chapterLabel={chapterLabel} chaptersLabel={chaptersLabel} />;
  if (featureKey === 'chapter') return <LiveLivedInScreen key={partnerScope} featureKey={featureKey} sourceID={sourceID} chapterLabel={chapterLabel} />;
  // #13579 area 3: the tasks address opens My work under Chapter (or a linked
  // task on its own screen); app/feature/[key].tsx sends it there first.
  if (featureKey === 'tasks') return <Redirect href={chapterTasksHref(sourceID) as never} />;
  if (featureKey === 'rewards') return <KeptDraftsContext.Provider value={rewardDrafts}><LiveLivedInScreen key={partnerScope} featureKey={featureKey} /></KeptDraftsContext.Provider>;
  if (['events', 'events-desk', 'numbers', 'workload', 'rights', 'steward-appointments'].includes(featureKey)) return <LiveLivedInScreen key={partnerScope} featureKey={featureKey} sourceID={sourceID} chapterLabel={chapterLabel} rightsLabel={rightsLabel} />;
  if (isStewardDeskSectionKey(featureKey)) return <StewardDeskSectionsScreen featureKey={featureKey} />;
  if (featureKey === 'admin') return <ChapterAdminScreen title={title} authorizedRoles={authorizedRoles} chapterLabel={chapterLabel} />;
  if (featureKey === 'chapter-notices') return <ChapterNoticesScreen key={partnerScope} title={nativeChapterText(title, language === 'en' ? chapterLabel : undefined, language)} />;
  if (featureKey === 'chapter-invitations') return <ChapterInvitationsScreen key={partnerScope} title={title} />;
  // Keyed by scope like the neighbouring live routes, so a chapter,
  // organization or account switch while one stays mounted reloads it
  // instead of mixing two scopes (#8654).
  if (featureKey === 'campaigns') return <LiveCampaignsScreen key={partnerScope} />;
  if (featureKey === 'voice') return <LiveBeHeardScreen key={partnerScope} />;
  if (featureKey === 'search') return <LiveSearchScreen key={partnerScope} />;
  // #14923: a new organization or person draws a fresh desk, so the coverage
  // line never keeps the previous organization's regions.
  if (featureKey === 'steward') return <LiveCaseworkDeskScreen key={partnerScope} />;
  if (featureKey === 'coordinator') return <LiveCaseQueueScreen key={partnerScope} />;
  if (featureKey === 'coordinator-cases') return <LiveCaseQueueScreen key={partnerScope} source="cases" />;
  if (featureKey === 'coordinator-people') {
    const selectedChapterID = chapterMemberships.find(
      (entry) => entry.selected && (organizationID === null || entry.organizationID === null || entry.organizationID === organizationID),
    )?.chapterID ?? dashboard?.member.chapterID ?? null;
    const selectedPublishedChapterCoord = selectedChapterID !== null && chapterMemberships.some(
      (entry) => entry.chapterID === selectedChapterID
        && (organizationID === null || entry.organizationID === null || entry.organizationID === organizationID)
        && entry.chapterRoles.includes('coordinator'),
    );
    const selectedPublishedOrgCoord = selectedChapterID !== null && chapterMemberships.some(
      (entry) => entry.chapterID === selectedChapterID
        && (organizationID === null || entry.organizationID === null || entry.organizationID === organizationID)
        && entry.organizationRoles.includes('coordinator'),
    );
    const peopleScope = JSON.stringify([
      partnerScope,
      selectedPublishedChapterCoord,
      selectedPublishedOrgCoord,
      [...chapterRoles].sort(),
      [...organizationRoles].sort(),
      chosenStaffRole,
      sessionRestricted,
      sessionRestrictionPending,
    ]);
    return <CoordinatorPeopleScreen key={peopleScope} />;
  }
  if (featureKey === 'forms') return <KeptDraftsContext.Provider value={keptDrafts}><LiveFormsScreen key={partnerScope} kept={formsEditor} /></KeptDraftsContext.Provider>;
  // The organizing desk has no server read of its own yet; it opens the shared
  // desk screen, which the organizer role gates.
  if (featureKey === 'organizer') return <DeskFeature title={title} expectedHat="organizer" currentHat={null} authorizedRoles={authorizedRoles} mode={mode} />;
  return <UnbuiltFeatureScreen title={title} />;
}

/**
 * The authorization-gate template. Three parts, in this order, and no gate may
 * ship a fourth or drop one (IA-wave-A review; b06-17 filed the template):
 *
 * 1. **Destination title.** The specific thing the member tried to open, named
 *    first — `${title} opens under another hat`, never a generic "Not
 *    authorized".
 * 2. **Who opens it.** The caller's filed sentence: a live session has no hat
 *    switcher and no hat inventory (AGENTS.md demo-origin contract), so the
 *    sentence names the human route.
 * 3. **Action button.** The real control, or nothing. A live gate states the
 *    human route in its sentence and shows no button, because the control it
 *    would describe does not exist there; an account holding several staff
 *    roles gets the role picker.
 */
function AuthorizationGate({ title, body, rolePicker = false, asked = false }: {
  title: string;
  body: string;
  /** Offers the live staff role choice to an account that holds several roles. */
  rolePicker?: boolean;
  /** `body` already asks for a role, so the picker does not ask again. */
  asked?: boolean;
}) {
  return (
    <Screen>
      <StateMessage
        title={title}
        body={body}
        action={rolePicker ? <StaffRolePicker asked={asked} /> : undefined}
      />
    </Screen>
  );
}

const BALLOT_PAGE_SIZE = 10;
const INITIAL_BALLOT_LIMITS: Record<'open' | 'closed', number> = { open: BALLOT_PAGE_SIZE, closed: BALLOT_PAGE_SIZE };

function LiveVotingFeature({ chapterLabel }: { chapterLabel?: string }) {
  const { catalogLabel, language, t } = useNativeUi();
  const { viewerZone, zones } = useSessionViewerTimeZone();
  const writer = useBusinessWriter();
  const theme = useTheme();
  const { dashboard, sampleHat } = useApp();
  const chapterID = dashboard?.member.chapterID;
  // Record 14904 (as #14400 did for Events and My chapter): open and closed
  // ballots each show a page of 10, so the screen's accessibility tree stays
  // small enough for iPhone accessibility tools and VoiceOver.
  const [limits, setLimits] = useBusinessDraftState<Record<'open' | 'closed', number>>(INITIAL_BALLOT_LIMITS);
  const [ballots, setBallots] = useBusinessDraftState<MobileBallot[] | null>(null);
  // REQ-UG-OFFICER-REMOVAL-BALLOTS-20261001: officer, reason and recorded
  // result of published removal ballots.
  const [removalDetails, setRemovalDetails] = useBusinessState<Map<string, OfficerRemovalDetail>>(() => new Map());
  const [removalDetailsFailed, setRemovalDetailsFailed] = useBusinessState(false);
  const [selected, setSelected] = useBusinessDraftState<Record<string, string>>({});
  // #9504: the picks on a ballot that lets each voter choose several options.
  const [picks, setPicks] = useBusinessDraftState<Record<string, string[]>>({});
  const [busy, setBusy] = useBusinessState<string | null>(null);
  const [operate, voteInProgress] = useBusinessOperation<typeof busy>(setBusy, null);
  const [error, setError] = useBusinessDraftState<string | null>(null);
  const [reload, setReload] = useBusinessDraftState(0);

  useEffect(() => {
    let active = true;
    setLimits(INITIAL_BALLOT_LIMITS);
    setBallots(null);
    setSelected({});
    setPicks({});
    setError(null);
    setRemovalDetails(new Map());
    setRemovalDetailsFailed(false);
    void withReadDeadline(loadMobileBallots(sampleHat ? writer : undefined)).then((items) => {
      if (!active) return;
      setBallots(items);
      const detailRead = loadMobileOfficerRemovalDetails(items.map((item) => item.id), sampleHat ? writer : undefined);
      void (sampleHat ? withReadDeadline(detailRead) : detailRead).then((details) => {
        if (active) setRemovalDetails(details);
      }).catch(() => {
        if (active) setRemovalDetailsFailed(true);
      });
    }).catch(() => {
      if (active) setError('Votes didn’t load. Try again.');
    });
    return () => { active = false; };
  }, [chapterID, reload, sampleHat, writer, setLimits, setBallots, setSelected, setPicks, setError, setRemovalDetails, setRemovalDetailsFailed]);

  function clearBallotChoice(ballotID: string) {
    setSelected((current) => {
      const next = { ...current };
      delete next[ballotID];
      return next;
    });
    setPicks((current) => {
      const next = { ...current };
      delete next[ballotID];
      return next;
    });
  }

  async function castVote(ballot: MobileBallot) {
    if (sampleHat) return;
    await operate(ballot.id, async () => {
    const many = (ballot.maxSelections ?? 1) > 1;
    const choice: string | string[] | undefined = many ? picks[ballot.id] : selected[ballot.id];
    if (!choice || choice.length === 0 || ballot.closed || ballot.receiptCode) return;

    setError(null);
    try {
      const receiptCode = await submitMobileBallotVote(writer, ballot.id, choice);
      clearBallotChoice(ballot.id);
      setBallots((current) => current?.map((item) => item.id === ballot.id ? { ...item, receiptCode } : item) ?? null);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : 'The vote was not confirmed.');
      // Rethrown so the primitive returns the button to idle with the warning
      // haptic: a vote that failed must not settle into a success state the
      // member never earned. The message on screen is unchanged.
      throw nextError;
    }

    });
  }

  // Ledger 1154: both lists are in date order (open closing soonest first,
  // then closed most recent first). Open ballots come first, each list paged.
  const datedBallots = ballots ? ballotsInDateOrder(ballots) : ballots;
  const openBallots = datedBallots?.filter((ballot) => !ballot.closed) ?? [];
  const closedBallots = datedBallots?.filter((ballot) => ballot.closed) ?? [];
  const visibleBallots = datedBallots ? [...openBallots.slice(0, limits.open), ...closedBallots.slice(0, limits.closed)] : datedBallots;
  const showMoreBallots = (section: 'open' | 'closed') => setLimits((current) => ({ ...current, [section]: current[section] + BALLOT_PAGE_SIZE }));
  // A paged list says how many it holds and how to show the rest.
  const morePrompt = (section: 'open' | 'closed') => {
    const all = section === 'open' ? openBallots : closedBallots;
    if (all.length <= limits[section]) return null;
    return <>
      <Body muted>{section === 'open'
        ? t('Showing {shown} of {total} open votes.', { shown: limits.open, total: all.length })
        : t('Showing {shown} of {total} closed votes.', { shown: limits.closed, total: all.length })}</Body>
      {section === 'open'
        ? <Button label={t('Show more open votes')} variant="quiet" onPress={() => showMoreBallots('open')} />
        : <Button label={t('Show earlier closed votes')} variant="quiet" onPress={() => showMoreBallots('closed')} />}
    </>;
  };

  return (
    <Screen>
      <NativeFeatureGuide feature="ballots" blocksPractice={() => voteInProgress.current} />
      <Heading>{catalogLabel('Voting')}</Heading>
      {/* #12873: the demo's practice note shows once for the page, not on every ballot. */}
      {!sampleHat ? <Body muted>{t(BALLOT_STORAGE_SENTENCE)}</Body>
        : visibleBallots?.some((ballot) => !ballot.closed && ballot.options.length > 0) ? <Body muted fitWords>{t('Demo practice: you can choose an answer without casting or saving a vote.')}</Body> : null}
      <BallotRetaliationGuide show={visibleBallots?.some((ballot) => !ballot.closed && !ballot.receiptCode) === true} />
      {error || removalDetailsFailed ? (
        <Card>
          <Body accessibilityRole="alert" style={{ color: theme.destructive }}>
            {error ? catalogLabel(error) : t('Officer removal details didn’t load. Try again.')}
          </Body>
          <Button label={t('Refresh votes')} onPress={() => setReload((value) => value + 1)} />
        </Card>
      ) : null}
      {!error && ballots === null ? <StateMessage loading title={t('Loading votes')} body={nativeChapterText(t('Checking campaign eligibility and your private receipt state.'), language === 'en' ? chapterLabel : undefined, language)} /> : ballots?.length === 0 ? <StateMessage title={t('No votes')} body={t('Eligible open and retained closed votes will appear here.')} /> : visibleBallots?.map((ballot, index) => (
        // #12829 (ios-steward-456, ios-coordinator-335, ios-advisor-277, ios-vp-346):
        // open and closed ballots ran on as one list; each group now has a heading.
        <Fragment key={ballot.id}>
        {index === 0 || visibleBallots[index - 1]?.closed !== ballot.closed ? <>
          {ballot.closed && index > 0 ? morePrompt('open') : null}
          <Heading level={2}>{t(ballot.closed ? 'Closed votes' : 'Open votes')}</Heading>
        </> : null}
        <LiveBallotCard
          ballot={ballot}
          viewerZone={viewerZone}
          ballotZone={String(zoneForGroup(zones, { chapterId: ballot.chapterId ?? null }))}
          removal={removalDetails.get(ballot.id) ?? null}
          singleChoice={selected[ballot.id]}
          practice={Boolean(sampleHat)}
          // One vote at a time across the screen, as before. The ballot being
          // cast is held inert by its own button's busy state, so it is only
          // the other ballots that this flag has to refuse.
          otherBusy={busy !== null && busy !== ballot.id}
          onChoose={(optionID) => setSelected((current) => ({ ...current, [ballot.id]: optionID }))}
          onClear={() => clearBallotChoice(ballot.id)}
          picks={picks[ballot.id] ?? []}
          onToggle={(optionID) => setPicks((current) => {
            const now = current[ballot.id] ?? [];
            if (now.includes(optionID)) return { ...current, [ballot.id]: now.filter((id) => id !== optionID) };
            return now.length >= (ballot.maxSelections ?? 1) ? current : { ...current, [ballot.id]: [...now, optionID] };
          })}
          onCast={() => castVote(ballot)}
        />
        </Fragment>
      ))}
      {/* Keep the paging button mounted when a different ballot becomes the last row. */}
      {morePrompt(closedBallots.length ? 'closed' : 'open')}
      <LiveSurveyHistory />
      <Card><Heading level={3}>{t('Verify a receipt')}</Heading><Body muted>{t('Use the public receipt checker on the Union Ground verify page. Verification never shows how the vote was cast.')}</Body></Card>
    </Screen>
  );
}

/**
 * The app's one real async write on the shared primitive (triage F2). A ballot
 * is one transactional control, so it is its own component: the hook holds the
 * busy state of the button that was pressed rather than a screen-wide flag,
 * the spinner lands inside that button instead of the label swapping to
 * "Casting final vote…", and the success haptic is the hook's alone.
 *
 * Nothing else moves: the same copy, the same receipt line, and the same
 * privacy boundary — the receipt is the only thing this screen ever shows.
 */
function LiveBallotCard({ ballot, viewerZone, ballotZone, removal, singleChoice, picks, practice, otherBusy, onChoose, onToggle, onClear, onCast }: {
  ballot: MobileBallot;
  viewerZone: string;
  /** The clock of the chapter or organization the ballot belongs to. */
  ballotZone: string;
  removal: OfficerRemovalDetail | null;
  singleChoice: string | undefined;
  picks: string[];
  practice: boolean;
  otherBusy: boolean;
  onChoose: (optionID: string) => void;
  onToggle: (optionID: string) => void;
  onClear: () => void;
  onCast: () => Promise<void>;
}) {
  const { catalogLabel, language, t } = useNativeUi();
  const theme = useTheme();
  const outcome = removalOutcomeLabel(removal?.outcome ?? null);
  const cast = useTransactionalAction(onCast);
  const [practised, setPractised] = useBusinessDraftState(false);
  const announcePractice = useAccessibilityAnnouncementQueue(`ballot-practice:${ballot.id}`);
  const practiceDone = t('Practice complete. No vote was cast or saved.');
  const title = inReaderLanguage(language, ballot.title, ballot.titleEs) as string;
  const optionLabel = (option: MobileBallot['options'][number]) =>
    inReaderLanguage(language, option.label, option.labelEs) as string;
  // Votes are final, so the cast press asks first and names the choice on the
  // voter's own screen; only the confirmation starts the write.
  // #9504: a ballot can let each voter choose up to maxSelections options.
  const maxPicks = ballot.maxSelections ?? 1;
  const many = maxPicks > 1;
  const pickedOptions = many ? ballot.options.filter((item) => picks.includes(item.id)) : [];
  const atLimit = many && pickedOptions.length >= maxPicks;
  // Something is chosen: the one choice, or the first of several.
  const choice = many ? pickedOptions[0]?.id : singleChoice;
  const confirmCast: TransactionalAction = {
    ...cast,
    perform: () => {
      const chosen = many ? pickedOptions : ballot.options.filter((item) => item.id === singleChoice);
      if (chosen.length === 0) return;
      const confirmation = ballotCastConfirmation(chosen.map(optionLabel).join(', '), language);
      Alert.alert(confirmation.title, confirmation.body, [
        { text: confirmation.cancelLabel, style: 'cancel' },
        { text: confirmation.confirmLabel, onPress: cast.perform },
      ]);
    },
  };
  const voted = Boolean(ballot.receiptCode);
  const disabled = ballot.closed || voted;
  const canPractise = practice && !disabled && ballot.options.length > 0;
  // The reader's own group time, and the ballot's group's beside it on another clock (#9446).
  const closesAt = [...new Set([viewerZone, ballotZone].map((zone) => formatBallotClosingTime(ballot.closesAt, language, zone, ballot.closed)))].filter(Boolean).join(' · ') || null;
  return (
    <Card>
      <View style={[styles.workChipRow, { flexWrap: 'wrap' }]}>
        <Text style={[styles.eyebrow, { color: theme.primary }]}>{t('Vote').toUpperCase()}</Text>
        {/* #12808: the ballot's state on its tone (voted ok, open info, closed neutral). */}
        <StatusPill
          label={t(voted ? 'Voted' : ballot.closed ? 'Votes closed' : practice
            ? canPractise ? 'Open for voting' : 'No choices available'
            : 'Open for voting')}
          tone={ballotStatusTone({ voted, closed: ballot.closed, canVote: practice ? canPractise : true })}
        />
      </View>
      <Heading level={3}>{title}</Heading>
      {removal ? (
        <View testID="officer-removal-summary">
          <Text style={[styles.eyebrow, { color: theme.primary }]}>{t('OFFICER REMOVAL')}</Text>
          <Body>{t('Officer: {name} ({role})', { name: removal.targetName, role: catalogLabel(removalRoleLabel(removal.targetRole)) })}</Body>
          {removal.reason ? <Body muted>{t('Reason: {reason}', { reason: removal.reason })}</Body> : null}
          {outcome ? <Body>{catalogLabel(outcome)}</Body> : null}
        </View>
      ) : null}
      <Body muted>{closesAt
        ? t(ballot.closed ? 'Closed {when}' : 'Closes {when}', { when: closesAt })
        : t(ballot.closed ? 'Closed' : 'Closing time unavailable')}</Body>
      {ballot.receiptCode ? (
        // The live ballot's receipt is the arrival for this write, so it lands
        // on the same primitive the preview flow uses: it animates only when
        // this session cast the vote, and it speaks only the receipt. The
        // selection is never in the announcement — a ballot read aloud is a
        // ballot no longer secret.
        <TransactionalReveal enabled={cast.done} announce={t('Recorded. Receipt {code}.', { code: ballot.receiptCode })}>
          {/* Record 12862 (ios-coordinator-337): the receipt and its sentence
              keep the card's spacing.sm step instead of touching. */}
          <View style={styles.optionStack}>
            <Body>{t('Receipt:')} {ballot.receiptCode}</Body>
            <Body muted>{t(BALLOT_RECEIPT_SENTENCE)}</Body>
          </View>
        </TransactionalReveal>
      // A closed ballot already says "Voting closed" and offers its results; no extra read-only line (#12847).
      ) : ballot.closed ? null : (
        <View style={styles.optionStack} accessibilityRole={many ? undefined : 'radiogroup'} accessibilityLabel={t('Options for {name}', { name: title })}>
          {!practice || canPractise ? <Body>{many
            ? t(atLimit ? 'You have chosen {count}, the most this vote allows.' : 'Choose up to {count} options.', { count: maxPicks })
            : t('Choose one response')}</Body> : null}
          {ballot.options.map((option) => {
            const checked = many ? picks.includes(option.id) : singleChoice === option.id;
            const label = optionLabel(option);
            return (
              <Pressable
                key={option.id}
                accessibilityRole={many ? 'checkbox' : 'radio'}
                // TalkBack reads a radio's choice from `checked`; VoiceOver reads
                // `selected` and would hear `checked` again as the value (#10918).
                // A checkbox reads `checked` on both. At the limit an unchosen
                // option stays pressable and the line above says why it holds.
                accessibilityState={many ? { checked } : Platform.OS === 'android' ? { checked } : { selected: checked }}
                accessibilityLabel={label}
                onPress={() => {
                  if (many) onToggle(option.id);
                  else onChoose(option.id);
                  if (practised) setPractised(false);
                }}
                style={({ pressed }) => [styles.optionRow, { borderColor: checked ? theme.ring : theme.border, backgroundColor: checked ? theme.secondary : theme.card, opacity: pressed ? 0.82 : 1 }]}
              >
                {/* UX-UNIONGROUND-AUDIT-APPS-CONTROL-UNCLEAR-OR-DEAD-20261207
                    (#12816, ios-steward-450): a "choose up to N" ballot was
                    announced as checkboxes but drawn with round radio dots.
                    It now draws a square box that fills with a check. */}
                {many
                  ? <View style={[styles.optionBox, { borderColor: checked ? theme.primary : theme.mutedForeground, backgroundColor: checked ? theme.primary : 'transparent' }]}>{checked ? <Text accessible={false} style={[styles.optionCheck, { color: theme.primaryForeground }]}>✓</Text> : null}</View>
                  : <View style={[styles.optionDot, { borderColor: checked ? theme.primary : theme.mutedForeground }]}>{checked ? <View style={[styles.optionDotFill, { backgroundColor: theme.primary }]} /> : null}</View>}
                <Text style={[styles.optionLabel, { color: theme.cardForeground }]}>{label}</Text>
              </Pressable>
            );
          })}
          {practice ? canPractise ? (
            <>
              <Button label={t('Practice vote')} disabled={!choice} disabledReason={many ? t('Choose up to {count} options.', { count: maxPicks }) : t('Choose one response')} onPress={() => {
                if (!ballot.options.some((option) => option.id === choice)) return;
                onClear();
                setPractised(true);
                announcePractice(practiceDone);
              }} />
              {practised ? <Body>{practiceDone}</Body> : null}
            </>
          ) : null : (
            <>
              <Body muted>{t(BALLOT_FINAL_HINT)}</Body>
              <TransactionalButton label={t('Cast final vote')} action={confirmCast} disabled={otherBusy || disabled || !choice}
                disabledReason={otherBusy ? t('Wait for your other vote to finish.') : ballot.closed ? t('This vote is closed.') : voted ? t('You already voted in this vote.') : !choice ? t('Choose an option to cast your vote.') : undefined} />
            </>
          )}
        </View>
      )}
      {ballot.closed ? <ClosedBallotResults ballotID={ballot.id} title={title} /> : null}
    </Card>
  );
}

type BallotResultsState =
  | { phase: 'idle' | 'loading' | 'failed' | 'unavailable' }
  | { phase: 'ready'; options: PublishedBallotOption[] };

function ClosedBallotResults({ ballotID, title }: { ballotID: string; title: string }) {
  const { language, locale, t } = useNativeUi();
  const [state, setState] = useState<BallotResultsState>({ phase: 'idle' });
  const loading = state.phase === 'loading';

  useEffect(() => {
    if (!loading) return;
    let active = true;
    void loadPublishedBallotOptions(ballotID).then(
      (options) => { if (active) setState(options?.length ? { phase: 'ready', options } : { phase: 'unavailable' }); },
      () => { if (active) setState({ phase: 'failed' }); },
    );
    return () => { active = false; };
  }, [ballotID, loading]);

  // A failed or unavailable tally is announced when it appears, on both
  // platforms (#10918); each load is its own attempt, so a retry that fails
  // the same way is heard again.
  const failure = state.phase === 'failed' ? t('Could not load vote results.')
    : state.phase === 'unavailable' ? t('Vote results are unavailable.') : null;
  useAlertAnnouncement(failure, state);

  if (state.phase === 'ready') {
    const formatter = new Intl.NumberFormat(locale);
    return (
      <View style={styles.optionStack} accessibilityLiveRegion="polite">
        <Body accessibilityRole="header">{t('Vote results')}</Body>
        {state.options.map((option) => (
          <Body key={option.optionId}>
            {inReaderLanguage(language, option.label, option.labelEs) as string}
            {' · '}{t('Votes: {count}', { count: formatter.format(option.votes) })}
          </Body>
        ))}
      </View>
    );
  }

  const retry = state.phase === 'failed' || state.phase === 'unavailable';
  return (
    <View style={styles.optionStack}>
      {failure ? <Body accessibilityRole="alert">{failure}</Body> : null}
      <Button
        label={retry ? t('Try again') : t('View results')}
        // The spoken name starts with the words on the button, so a retry is
        // not announced as View results.
        accessibilityLabel={retry ? t('Try again, results for {ballot}', { ballot: title }) : t('View results for {ballot}', { ballot: title })}
        variant="secondary"
        busy={loading}
        onPress={() => setState({ phase: 'loading' })}
      />
    </View>
  );
}

// The live fallback for a feature address with no phone screen of its own.
// The route table (featureRouteTable.test.ts) fails if any address the phone
// pushes reaches it; until #8630 the generic evidence list stood here and
// seven addresses opened only that.
function UnbuiltFeatureScreen({ title }: { title: string }) {
  const { catalogLabel, t } = useNativeUi();
  return (
    <Screen>
      <Heading>{catalogLabel(title)}</Heading>
      <StateMessage title={t('{title} is not on the phone yet', { title: catalogLabel(title) })} body={t('Open it on the website.')} />
    </Screen>
  );
}

// Chapter admin is its optional connections and nothing else, so it lists no
// records above them (UX-UNIONGROUND-NATIVE-CHAPTER-ADMIN-SHOWS-RAW-CAPABILITY-KEYS-20261109).
// It was drawn by the generic evidence screen until
// BUG-UNIONGROUND-NATIVE-SEVEN-FEATURE-KEYS-OPEN-ONLY-THE-GENERIC-SCREEN-20261113
// (#8630) gave it this screen of its own. The readiness rows are the server's
// current chapter (their read policy), so they re-load on a chapter switch, and
// an organization administrator records a provider's outcome only against the
// row's own chapter while it is the one this phone shows. The generic screen
// had hidden that control since #3335 scoped its chapter to casework.
// The server's capability list (the chapter_connection_readiness check, which
// MobileConnectionReadiness mirrors) still names the retired Notion value:
// narrowing it takes a migration, and SAMPLE holds older seeded rows. The owner
// dropped Notion (#14688), so the phone draws only the shipped connections.
type ChapterAdminCapability = Exclude<MobileConnectionReadiness['capability'], 'notion'>;
const CHAPTER_ADMIN_CAPABILITIES: ChapterAdminCapability[] = ['sms', 'calendar_google', 'calendar_microsoft', 'cba', 'enterprise'];
const CONNECTION_STATUS_LABELS: Record<MobileConnectionReadiness['status'], NativeUiKey> = {
  unset: 'Not set up', configuring: 'Setup in progress', active: 'Active', error: 'Needs attention', disabled: 'Turned off',
};
const CONNECTION_LOAD_FAILED = 'These connections didn’t load. Try again.';
// The setup request writes this exact message. Keep chapter-authored notes as written.
const STORED_SETUP_MESSAGE = 'Setup requested. An operator must verify the chapter-owned provider before activation.';

function ChapterAdminScreen({ title, authorizedRoles, chapterLabel }: { title: string; authorizedRoles: readonly string[]; chapterLabel?: string }) {
  const { catalogLabel, language, t } = useNativeUi();
  const chapterText = (text: string) => nativeChapterText(text, language === 'en' ? chapterLabel : undefined, language);
  const writer = useBusinessWriter();
  const theme = useTheme();
  const { dashboard, refreshChapterMemberships } = useApp();
  const chapterID = dashboard?.member.chapterID;
  const [connections, setConnections] = useBusinessDraftState<MobileConnectionReadiness[] | null>(null);
  const [error, setError] = useBusinessDraftState<typeof CONNECTION_LOAD_FAILED | null>(null);
  const [reload, setReload] = useBusinessDraftState(0);
  const requests = useBusinessRequests(writer, chapterID);
  const [refreshingChapter, setRefreshingChapter] = useBusinessState(false);
  const [operateRefresh] = useBusinessOperation<boolean>(setRefreshingChapter, false);
  const [refreshFailures, setRefreshFailures] = useBusinessDraftState(0, chapterID ?? null);
  const [connectionBusy, setConnectionBusy] = useBusinessState<string | null>(null);
  const [operateConnection] = useBusinessOperation<typeof connectionBusy>(setConnectionBusy, null);
  // #15532: one notice per connection. `savedAt` is the newest read begun when
  // the request saved; only a read begun after it shows the saved status.
  const [setupNotices, setSetupNotices] = useBusinessDraftState<Partial<Record<MobileConnectionReadiness['capability'],
    { kind: 'requested'; savedAt: number | null; alreadyActive: boolean } | { kind: 'failed'; text: string }>>>({});
  const newestRead = useRef(0);
  const shownRead = useRef(0);
  const readConnections = useCallback(async () => {
    const read = ++newestRead.current;
    return { read, rows: await loadMobileConnectionReadiness() };
  }, []);
  const showConnections = useCallback(({ read, rows }: { read: number; rows: MobileConnectionReadiness[] }) => {
    // An earlier read that lands late never replaces newer rows.
    if (read < shownRead.current) return;
    shownRead.current = read;
    setConnections(rows);
    setSetupNotices((notices) => {
      const next = { ...notices };
      for (const capability of CHAPTER_ADMIN_CAPABILITIES) {
        const notice = next[capability];
        if (notice?.kind === 'requested' && notice.savedAt !== null && read > notice.savedAt) next[capability] = { ...notice, savedAt: null };
      }
      return next;
    });
  }, [setConnections, setSetupNotices]);
  // Enterprise controls names single sign-on and directory sync only once a
  // read says each is released.
  const ssoReleased = useSsoReleased();
  const scimReleased = useScimReleased();

  useEffect(() => {
    let active = true;
    setConnections(null);
    setError(null);
    void readConnections().then((answer) => {
      if (active) showConnections(answer);
    }).catch(() => {
      if (active) setError(CONNECTION_LOAD_FAILED);
    });
    return () => { active = false; };
  }, [chapterID, reload, readConnections, showConnections, setConnections, setError]);
  // An answer ends once a read of this chapter contradicts it: "not confirmed"
  // when the connection is in progress or active, as a lost answer may have been
  // saved (#15544); "already active" when it is anything else (#15575).
  useEffect(() => {
    if (!connections || connections.some((entry) => entry.chapterID !== chapterID)) return;
    const ended = CHAPTER_ADMIN_CAPABILITIES.filter((capability) => {
      const notice = setupNotices[capability];
      const status = connections.find((entry) => entry.capability === capability)?.status ?? 'unset';
      if (notice?.kind === 'failed') return ['configuring', 'active'].includes(status);
      return notice?.kind === 'requested' && notice.alreadyActive && notice.savedAt === null && status !== 'active';
    });
    if (ended.length) setSetupNotices((notices) => ({ ...notices, ...Object.fromEntries(ended.map((capability) => [capability, undefined])) }));
  }, [chapterID, connections, setupNotices, setSetupNotices]);

  async function refreshChapter() {
    await operateRefresh(true, async () => {
      const current = requests.capture().isCurrent;
      if (!current()) return;
      try {
        await refreshChapterMemberships();
        if (!current()) return;
        // If the chapter changed, its effect owns the read. Otherwise reread
        // the connections here, even when the membership refresh did not reload.
        const answer = await readConnections();
        if (!current()) return;
        showConnections(answer);
        setRefreshFailures(0);
      } catch {
        if (current()) setRefreshFailures((count) => count + 1);
      }
    });
  }

  // The request holds its control through the write and the reread, and
  // reads the connections again only on current session proof (ledger 688).
  async function requestSetup(capability: MobileConnectionReadiness['capability']) {
    await operateConnection(capability, async () => {
      const current = requests.capture().isCurrent;
      setSetupNotices((notices) => ({ ...notices, [capability]: undefined }));
      try {
        const { alreadyActive } = await requestMobileConnectionSetup(writer, capability);
        // #15544: no `current` here. A request saved while another chapter shows
        // still leaves its hint for the return; only the reread needs the screen.
        await settleBusinessWrite(writer, {
          accepted: () => {
            const savedAt = newestRead.current;
            setSetupNotices((notices) => ({ ...notices, [capability]: { kind: 'requested', savedAt, alreadyActive } }));
          },
          // The saved notice already asks for a refresh.
          stale: () => {},
          refresh: async () => {
            if (!current()) return;
            const answer = await readConnections();
            if (current()) showConnections(answer);
          },
        });
      } catch (nextError) {
        const text = nextError instanceof Error ? nextError.message : 'Setup review was not confirmed.';
        // Kept for the chapter it was made for, whichever one shows (#15575).
        setSetupNotices((notices) => ({ ...notices, [capability]: { kind: 'failed', text } }));
      }
    });
  }

  return (
    <Screen>
      <Heading>{chapterText(catalogLabel(title))}</Heading>
      <Body muted>{chapterText(t('Optional connections your campaign can set up, each with its status.'))}</Body>
      {error ? (
        <Card><Heading level={3}>{t('Connections unavailable')}</Heading><Body muted>{t(error)}</Body><Button label={t('Try again')} onPress={() => setReload((value) => value + 1)} /></Card>
      ) : connections === null ? (
        <StateMessage loading title={chapterText(t('Loading campaign admin'))} body={t('Getting the latest connection status.')} />
      ) : (
        <>
          <Heading level={2}>{t('Optional connections')}</Heading>
          <Body muted>{chapterText(t('Your campaign chooses its providers. An organization Admin checks each connection before it goes live. Keep sign-in details out of this app.'))}</Body>
          {connections.some((entry) => entry.chapterID !== chapterID) ? (
            <Card>
              <Body>{chapterText(t('The campaign selected elsewhere differs from the one shown on this phone. Refresh your campaign before recording a decision.'))}</Body>
              <Button label={chapterText(t('Refresh campaign'))} variant="secondary" busy={refreshingChapter} onPress={() => { void refreshChapter(); }} />
              {!refreshingChapter && refreshFailures > 0 ? <Notice key={refreshFailures}>{chapterText(t('Your campaign could not be refreshed. Try again.'))}</Notice> : null}
            </Card>
          ) : null}
          <PairedCards>
            {CHAPTER_ADMIN_CAPABILITIES.map((capability) => {
              const connection = connections.find((entry) => entry.capability === capability);
              const verifyChapter = verifiableConnectionChapter(connection?.chapterID, chapterID);
              const status = connection?.status ?? 'unset';
              const statusLabel = CONNECTION_STATUS_LABELS[status];
              const planned = isPlannedChapterCapability(capability);
              const canRequest = !planned && authorizedRoles.includes('admin') && !['configuring', 'active'].includes(status);
              const capabilityLabel = t(connectionLabel(capability));
              const requesting = connectionBusy === capability;
              const setupNotice = setupNotices[capability];
              const requestStale = setupNotice?.kind === 'requested' && setupNotice.savedAt !== null && !requesting;
              // #15535: approved while this screen showed older rows. A later
              // read with another status ends this answer.
              const alreadyActive = setupNotice?.kind === 'requested' && setupNotice.alreadyActive;
              const connectionNotice = alreadyActive && !requestStale && status !== 'active' ? undefined : setupNotice;
              const requestLabel = t(requesting ? 'Requesting…' : 'Request setup review');
              const publicMessage = connection?.publicMessage === STORED_SETUP_MESSAGE
                ? t('An organization Admin must check the connection before it can go live.')
                : connection?.publicMessage;
              return (
                <Card key={capability}>
                  <View style={[styles.workChipRow, { flexWrap: 'wrap' }]}>
                    <Heading level={3}>{capabilityLabel}</Heading>
                    {/* Record 12808 (ios-admin-005): a planned card said "· planned" in
                        its title beside a "Not set up" chip; it now states one status. */}
                    {planned && status === 'unset'
                      ? <StatusPill label={t('Planned')} tone="neutral" />
                      : <StatusPill label={t(statusLabel ?? 'Status unavailable')} tone={toneFrom(CONNECTION_STATUS_TONES, status)} />}
                  </View>
                  {/* Record 12808 (ios-admin-211): the provider line sat under the
                      button; the card now reads title, provider, reason, actions. */}
                  {connection && chapterConnectionIsVerifiable(capability, status) ? (
                    <Body>{chapterConnectionProviderLine(connection.providerLabel ?? '', language, chapterLabel)}</Body>
                  ) : null}
                  {/* While single sign-on or directory sync (SCIM) is held, the
                      Enterprise card keeps its own wording whatever the server
                      message says, so no server text can name a held feature
                      before its release (ledger 177, #9045; #9037). */}
                  <Body muted>{capability === 'enterprise' && !(ssoReleased && scimReleased)
                    ? chapterText(t(enterpriseControlsCopy(ssoReleased, scimReleased)))
                    : publicMessage || chapterText(t(connectionReadinessCopy(capability, ssoReleased, scimReleased)))}</Body>
                  {canRequest ? <Button testID={`chapter-admin-request-review-${capability.replaceAll('_', '-')}`} label={requestLabel} accessibilityLabel={requesting ? `${capabilityLabel}: ${requestLabel}` : `${requestLabel}: ${capabilityLabel}`} busy={requesting} disabled={connectionBusy !== null || requestStale} disabledReason={t(requestStale ? 'Refresh the saved change before making another change.' : 'Wait for the current action to finish.')} onPress={() => { void requestSetup(capability); }} /> : null}
                  {verifyChapter && chapterConnectionIsVerifiable(capability, status)
                    ? <ChapterConnectionVerification chapterID={verifyChapter} capability={capability} onRecorded={() => setReload((value) => value + 1)} />
                    : null}
                  {connectionNotice ? <Body>{connectionNotice.kind === 'failed' ? catalogLabel(connectionNotice.text)
                    : alreadyActive ? t(requestStale ? 'This connection is already active. Refresh to see the latest status.' : 'This connection is already active. Nothing was changed.')
                      : t(requestStale ? 'Setup review requested. Refresh to see the latest status.' : 'Setup review requested.')}</Body> : null}
                  {requestStale ? <Button label={t('Refresh')} accessibilityLabel={`${t('Refresh')}: ${capabilityLabel}`} variant="secondary" onPress={() => setReload((value) => value + 1)} /> : null}
                </Card>
              );
            })}
          </PairedCards>
        </>
      )}
      {/* #9491: a chapter's own Admin opens its groups and places people in departments here. */}
      <StewardGroupDirectory chapterAdmin />
    </Screen>
  );
}

function connectionLabel(capability: ChapterAdminCapability): NativeUiKey {
  const labels: Record<ChapterAdminCapability, NativeUiKey> = {
    sms: 'SMS delivery', calendar_google: 'Google free/busy', calendar_microsoft: 'Microsoft free/busy',
    cba: 'Campaign reference library', enterprise: 'Enterprise controls',
  };
  return labels[capability];
}

function connectionReadinessCopy(capability: MobileConnectionReadiness['capability'], ssoReleased: boolean, scimReleased: boolean): NativeUiKey {
  if (capability === 'cba') return 'Campaign staff prepare and verify the library after your organization finishes setting up.';
  if (capability === 'enterprise') return enterpriseControlsCopy(ssoReleased, scimReleased);
  if (capability.startsWith('calendar')) return 'Your campaign sets up calendar access with its provider so Union Ground can see when people are free or busy.';
  return 'Before texting can start, your campaign must register its sender, test delivery, and check how to turn texting off and protect worker data.';
}

// What a partners or health refresh did with its read (ledger 690).
type RefreshResult = 'loaded' | 'failed' | 'superseded';

// #9240 pull request C (design R-9240D, row C): an unsent partnership request
// and the organization search text wait through a foreground session check on
// the shared draft hook (memory only), keyed to the person, every role set,
// the hat, the organization and the chapter; any confirmed chapter or
// organization change, sign-out, another account, MFA or an authoritative
// refusal of the partners read retires them, and nothing held shows until that
// read is back. The request keeps the partner it was written to: an
// unconfirmed request whose partner is no longer verified is not sent again.
// The request is deduplicated by its key, so the held attempt's key is the
// request's idempotency key: a send with no answer stays locked as unconfirmed,
// and a deliberate Send again carries the same key, so it cannot file a second
// request. Every send ends at the 20-second deadline. Search results are a
// fresh read and are never held.
type PartnershipDraft = { open: boolean; partnerOrgID: string; title: string; purpose: string; dataScope: MobileHandshake['dataScope'] };
const PARTNERSHIP_PURPOSE_MAX = 4000;
const PARTNERSHIP_EMPTY: PartnershipDraft = { open: false, partnerOrgID: '', title: '', purpose: '', dataScope: 'docs_only' };
const partnershipSurface = defineRetainedSurface<Held<PartnershipDraft>>('partnership-request');
type PartnerSearchDraft = { query: string };
const PARTNER_SEARCH_EMPTY: PartnerSearchDraft = { query: '' };
const partnerSearchSurface = defineRetainedSurface<Held<PartnerSearchDraft>>('partner-organization-search');
// Ledger 714: only the WriterSessionChanged object the session writer itself
// throws before sending proves nothing was sent, never an answer that merely
// carries its 'writer_session_changed' marker.
const sessionRefused = (error: unknown) => error instanceof WriterSessionChanged && businessRpcProvenance(error) === null;

function partnershipRequestReply(error: unknown): string | null {
  const provenance = businessRpcProvenance(error);
  if (!provenance?.postgrestShape || provenance.httpStatus < 400 || provenance.httpStatus > 499) return null;
  const { code, message } = error as { code: string; message: string };
  return `${code}:${message}`;
}

export function LivePartnersFeature() {
  const { language, t } = useNativeUi();
  const { block, relay } = useScreenKeyboardRevealBlocks();
  const searchReveal = block('search-union-organization', { dock: true });
  const requestReveal = block('send-partnership', { dock: true });
  const writer = useBusinessWriter();
  const theme = useTheme();
  const { dashboard, authorizedRoles, chapterMemberships, organizationID } = useApp();
  const chapterID = chapterMemberships.find((entry) => entry.selected)?.chapterID ?? dashboard?.member.chapterID;
  // #14797: the President's and the Admin's inter-local agreement requests.
  const agreementMode = authorizedRoles.includes('admin') ? 'admin' : authorizedRoles.includes('vp') ? 'president' : null;
  const copy = chapterLifecycleCopy[language];
  const connectionTr = nativeConnectionCopy(language);
  const [showConnections, setShowConnections] = useBusinessDraftState(false);
  const closeConnections = useCallback(() => setShowConnections(false), [setShowConnections]);
  const [items, setItems] = useBusinessDraftState<MobileHandshake[] | null>(null);
  const [targets, setTargets] = useBusinessDraftState<MobileHandshakeTarget[] | null>(null);
  const [binding, setBinding] = useBusinessDraftState<MobileChapterBinding | null>(null);
  // #9983 (carved from #9465, M1-6): a search that matched nothing and a
  // search that failed each say so beside the search, not nothing and not the
  // binding request's error. An outcome belongs to the chapter and query that
  // produced it (`id` counts completed searches, for one announcement each).
  const [searchOutcome, setSearchOutcome] = useBusinessDraftState<{ chapterID: string | null; query: string; state: 'empty' | 'failed'; id: number } | null>(null);
  const searchCount = useRef(0);
  const [documents, setDocuments] = useBusinessDraftState<MobileHandshakeDocument[]>([]);
  const [selectedDocumentID, setSelectedDocumentID] = useBusinessDraftState('');
  const [organizationResults, setOrganizationResults] = useBusinessDraftState<MobileUnionOrganization[]>([]);
  const [selectedOrganizationID, setSelectedOrganizationID] = useBusinessDraftState('');
  const [unconfirmedWrite, setUnconfirmedWrite] = useBusinessSubjectState(JSON.stringify([organizationID, chapterID]), false);
  const [notice, setNotice] = useBusinessDraftState<string | null>(null);
  const [error, setError] = useBusinessDraftState<string | null>(null);
  const requests = useBusinessRequests(writer);
  const [busy, setBusy] = useBusinessState<string | null>(null);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, null);
  const [confirming, setConfirming] = useBusinessDraftState<{ item: MobileHandshake; action: 'decline' | 'close' } | null>(null);
  const partnership = useRetainedDraft<PartnershipDraft>({ surface: partnershipSurface, item: chapterID ?? 'none', empty: PARTNERSHIP_EMPTY, fresh: targets !== null });
  const organizationSearch = useRetainedDraft<PartnerSearchDraft>({ surface: partnerSearchSurface, item: chapterID ?? 'none', empty: PARTNER_SEARCH_EMPTY, fresh: items !== null });
  const refusedDrafts = useRef((error: unknown) => { partnership.refused(error); organizationSearch.refused(error); });
  refusedDrafts.current = (error: unknown) => { partnership.refused(error); organizationSearch.refused(error); };
  const { title, purpose, dataScope } = partnership.value;
  const purposeHint = t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: PARTNERSHIP_PURPOSE_MAX });
  const composing = partnership.shown && partnership.value.open;
  // The partner the request was written to while it is still verified; an
  // untouched request starts on the first verified partner, as before.
  const heldPartnerVerified = (targets ?? []).some((target) => target.id === partnership.value.partnerOrgID);
  const partnerOrgID = heldPartnerVerified ? partnership.value.partnerOrgID : partnership.value.partnerOrgID && partnership.pending !== false ? '' : targets?.[0]?.id ?? '';
  const requestUncertain = partnership.pending === 'uncertain';
  const requestLocked = busy !== null || partnership.pending !== false;
  const requestFailure = partnership.failed === 'request' ? copy.requestError : copy.requestRefusals.get(partnership.failed ?? '');
  const organizationQuery = organizationSearch.value.query;
  // The chapter and query on screen now, read by a search when its answer lands.
  const searchSubject = useRef({ chapterID: chapterID ?? null, query: organizationQuery });
  searchSubject.current = { chapterID: chapterID ?? null, query: organizationQuery };
  const shownSearchOutcome = searchOutcome && searchOutcome.chapterID === (chapterID ?? null) && searchOutcome.query === organizationQuery ? searchOutcome : null;
  // The no-match line is announced politely once per completed search, as the
  // shared Notice announces its message: a polite live region, and on iOS the
  // shared announcement queue, here through its owner hook (one attempt per call).
  const emptySearchId = shownSearchOutcome?.state === 'empty' ? shownSearchOutcome.id : null;
  const announceSearch = useAccessibilityAnnouncementQueue(`partner-search:${chapterID ?? ''}`);
  useEffect(() => {
    if (emptySearchId === null || Platform.OS !== 'ios') return undefined;
    return announceSearch(copy.bindingSearchEmpty);
  }, [emptySearchId, copy.bindingSearchEmpty, announceSearch]);
  const queueAnnouncement = useAccessibilityAnnouncementQueue(`partners:${chapterID ?? 'none'}`);
  const staff = explicitLiveStaffHat(authorizedRoles) !== null;
  const admin = authorizedRoles.includes('admin');
  const savedWorkCheckFailed = (admin && binding?.status !== 'verified' && organizationSearch.checkFailed)
    || (admin && Boolean(targets?.length) && partnership.checkFailed);
  // Returning to a confirmed workspace reuses its unresolved retry keys.
  const operationOwner = useBusinessRequestOwner();
  const handshakes = useBusinessOperationCache(operationOwner.workspace, () => createHandshakeOperations({
    request: (...args) => requestMobileHandshake(writer, ...args), respond: (...args) => respondMobileHandshake(writer, ...args), countersign: (...args) => countersignMobileHandshake(writer, ...args),
    close: (...args) => closeMobileHandshake(writer, ...args), shareDocument: (...args) => shareMobileHandshakeDocument(writer, ...args),
  }, Crypto.randomUUID));
  const readSequence = useRef(0);
  // A refresh says whether its read loaded, failed or was superseded, so a
  // write's follow-up can tell a failed reread from a good one (ledger 690, 691).
  // #15575: the read on arrival keeps an error that landed while another chapter
  // showed; one already read is cleared on leaving.
  async function refresh(confirmAccepted = false, arriving = false): Promise<RefreshResult> {
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return 'superseded';
    const at = ++readSequence.current;
    const current = () => at === readSequence.current && ticket.isCurrent();
    if (!chapterID) {
      setError(null);
      setItems([]);
      setTargets([]);
      setBinding(null);
      setDocuments([]);
      return 'loaded';
    }
    if (!arriving) setError(null);
    try {
      const [nextItems, nextTargets, nextBinding, nextDocuments] = await Promise.all([
        loadMobileHandshakes(chapterID), loadMobileHandshakeTargets(chapterID),
        loadMobileChapterBinding(chapterID), loadMobileHandshakeDocuments(chapterID),
      ]);
      if (!current()) return 'superseded';
      setItems(nextItems);
      setTargets(nextTargets);
      setBinding(nextBinding);
      setDocuments(nextDocuments);
      setSelectedDocumentID((current) => nextDocuments.some((document) => document.id === current) ? current : nextDocuments[0]?.id || '');
      if (confirmAccepted) {
        setUnconfirmedWrite(false);
        setNotice(previous => previous === BUSINESS_SAVED_STALE ? null : previous);
      }
      return 'loaded';
    } catch (error) {
      if (!current()) return 'superseded';
      setError(copy.refreshError);
      refusedDrafts.current(error);
      return 'failed';
    }
  }
  async function refreshView() {
    await operate('refresh', async () => {
      const current = requests.capture().isCurrent;
      if (await checkBusinessContinuation(writer, current) === 'current') await refresh(true);
    });
  }

  useEffect(() => {
    void refresh(false, true);
    return () => { readSequence.current += 1; setError(null); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Reload for chapter, writer, or request scope changes. The refresh function is recreated on render.
  }, [chapterID, writer, requests]);
  async function transition(item: MobileHandshake, action: 'accept' | 'decline' | 'countersign' | 'close') {
    if (unconfirmedWrite) return;
    await operate(`${item.id}:${action}`, async () => {
    const current = requests.capture().isCurrent;

    setError(null);
    try {
      await handshakes.transition(item.id, action);
      setUnconfirmedWrite(true);
      setConfirming(null);
      await settleBusinessWrite(writer, { current,
        accepted: () => setNotice('The change was saved.'),
        stale: () => setNotice(BUSINESS_SAVED_STALE),
        refresh: async () => {
          const result = await refresh(true);
          if (result === 'loaded' && await checkBusinessContinuation(writer, current) === 'current') void haptics.success();
          return result !== 'failed';
        },
      });
    } catch { setError(copy.transitionError); }


    });
  }
  async function sendRequest() {
    if (unconfirmedWrite) return;
    await operate('request', async () => {
    const current = requests.capture().isCurrent;
    if (!partnership.shown || partnership.pending === 'sending' || !partnerOrgID || !title.trim() || !purpose.trim()) return;
    // An untouched partner choice is the one shown; a retry keeps its own.
    if (!requestUncertain && partnership.value.partnerOrgID !== partnerOrgID) partnership.set({ partnerOrgID });
    // One attempt at a time, held through an unmount and settled after it.
    const attempt = partnership.begin();
    if (!attempt) return;

    setError(null);
    try {
      // Record 15068: this request keeps the read deadline. It carries its
      // idempotency key, so Save again after an unconfirmed send cannot create
      // a second handshake: the server drops a repeat with the same key.
      await withReadDeadline(requestMobileHandshake(writer, {
        partnerOrgID: attempt.value.partnerOrgID, title: attempt.value.title, purpose: attempt.value.purpose, dataScope: attempt.value.dataScope, idempotencyKey: attempt.key,
      }));
      attempt.settle('done');
      setUnconfirmedWrite(true);
      await settleBusinessWrite(writer, { current,
        accepted: () => setNotice('The change was saved.'),
        stale: () => setNotice(BUSINESS_SAVED_STALE),
        refresh: async () => {
          const result = await refresh(true);
          if (result === 'loaded' && await checkBusinessContinuation(writer, current) === 'current') void haptics.success();
          return result !== 'failed';
        },
      });
    } catch (nextError) {
      const reply = partnershipRequestReply(nextError);
      const refusal = reply ? copy.requestRefusals.get(reply) : undefined;
      if (reply && refusal) {
        // A refusal on a retry cannot settle the original send. The holder
        // keeps the original key and uncertainty in that case.
        if (attempt.settle({ failed: reply }) && !requestUncertain && current()) queueAnnouncement(refusal);
        return;
      }
      const definite = sessionRefused(nextError) || isDemoPractice(nextError);
      attempt.settle(definite ? { failed: 'request' } : 'uncertain');
      if (definite) setError(copy.requestError);
    }


    });
  }
  async function searchOrganizations() {
    await operate('organization-search', async () => {
    if (!unionOrganizationSearchable(organizationQuery)) return;
     setError(null); setNotice(null); setSearchOutcome(null);
    const started = { chapterID: chapterID ?? null, query: organizationQuery };
    const id = ++searchCount.current;
    // A late answer for another chapter or an edited query says nothing.
    const stillAsked = () => searchSubject.current.chapterID === started.chapterID && searchSubject.current.query === started.query;
    try {
      const result = await searchMobileUnionOrganizations(organizationQuery);
      setOrganizationResults(result);
      setSelectedOrganizationID((current) => result.some((organization) => organization.id === current) ? current : '');
      if (stillAsked()) setSearchOutcome(result.length ? null : { ...started, state: 'empty', id });
    } catch {
      if (stillAsked()) { setOrganizationResults([]); setSelectedOrganizationID(''); setSearchOutcome({ ...started, state: 'failed', id }); }
    }


    });
  }
  async function requestBinding() {
    if (unconfirmedWrite) return;
    await operate('binding-request', async () => {
    const current = requests.capture().isCurrent;
    if (!selectedOrganizationID) return;
     setError(null); setNotice(null);
    try {
      await requestMobileChapterBinding(writer, selectedOrganizationID);
      setUnconfirmedWrite(true);
      setNotice(copy.bindingRequested);
      await settleBusinessWrite(writer, { current,
        accepted: () => setNotice('The change was saved.'),
        stale: () => setNotice(BUSINESS_SAVED_STALE),
        refresh: async () => {
          const result = await refresh(true);
          if (result === 'loaded' && await checkBusinessContinuation(writer, current) === 'current') void haptics.success();
          return result !== 'failed';
        },
      });
    } catch { setError(copy.bindingRequestError); }


    });
  }
  async function shareDocument(handshakeID: string) {
    if (unconfirmedWrite) return;
    await operate(`document:${handshakeID}`, async () => {
    const current = requests.capture().isCurrent;
    if (!selectedDocumentID) return;
     setError(null); setNotice(null);
    try {
      await handshakes.shareDocument(handshakeID, selectedDocumentID);
      setUnconfirmedWrite(true);
      setNotice(copy.documentShared);
      await settleBusinessWrite(writer, { current,
        accepted: () => setNotice('The change was saved.'),
        stale: () => setNotice(BUSINESS_SAVED_STALE),
        refresh: async () => {
          const result = await refresh(true);
          if (result === 'loaded' && await checkBusinessContinuation(writer, current) === 'current') void haptics.success();
          return result !== 'failed';
        },
      });
    } catch { setError(copy.documentError); }


    });
  }
  function requestConfirmation(item: MobileHandshake, action: 'decline' | 'close') {
    setConfirming({ item, action });
    queueAnnouncement(copy.confirmAnnouncement(action));
  }
  // The connections panel calls back after its own request settles. The
  // ticket is the one captured with the render that handed the panel this
  // callback, before that request, so a retired workspace changes nothing
  // here (ledger 689).
  const connectionHold = unconfirmedWrite ? t('Refresh the saved change before making another change.') : t('Wait for the current action to finish.');
  const handshakeTicket = requests.capture();
  function handshakeReturned({ noticeKey }: ConnectionHandshakeSubmission) {
    if (!handshakeTicket.isCurrent()) return;
    setNotice(connectionTr(noticeKey)); queueAnnouncement(connectionTr(noticeKey));
    setShowConnections(false); void refresh();
  }
  const searchNotice = shownSearchOutcome?.state === 'empty' ? <View accessibilityLiveRegion="polite"><Body muted>{copy.bindingSearchEmpty}</Body></View>
    : shownSearchOutcome?.state === 'failed' ? <Notice>{copy.bindingSearchFailed}</Notice> : null;
  const requestNotice = requestUncertain ? <Body accessibilityRole="alert">{t('We could not confirm this request was sent. Sending it again will not make a second request.')}</Body>
    : requestFailure && !error ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{requestFailure}</Body> : null;
  if (showConnections) return <Screen>
    <ChapterConnectionsBack onClose={closeConnections} />
    <Button label={connectionTr('closeConnections')} variant="secondary" onPress={closeConnections} />
    <ConnectionSuggestionsPanel onHandshakeRequested={handshakeReturned} />
  </Screen>;
  return (
    <Screen>
      {relay}
      <Heading>{copy.title}</Heading>
      {unconfirmedWrite ? <Button label={t('Refresh')} variant="secondary" disabled={busy !== null} disabledReason={t('Wait for the current action to finish.')} onPress={() => void refreshView()} /> : null}
      {unconfirmedWrite && !notice ? <Body>{t('The change was saved. Tap Refresh to see it.')}</Body> : null}
      <Body muted>{copy.subtitle}</Body>
      {staff && <Button label={connectionTr('browseConnections')} variant="secondary" disabled={busy !== null || unconfirmedWrite} disabledReason={connectionHold} onPress={() => setShowConnections(true)} />}
      {error ? <Card><Body style={{ color: theme.destructive }}>{error}{items !== null ? copy.staleSuffix : ''}</Body><Button label={copy.refresh} onPress={() => { void refreshView(); }} /></Card> : null}
      {notice ? <Card><Body>{notice === BUSINESS_SAVED_STALE ? t('The change was saved. Tap Refresh to see it.') : notice === 'The change was saved.' ? t('The change was saved.') : notice}</Body></Card> : null}
      {admin ? <Card>
        <View style={[styles.workChipRow, { flexWrap: 'wrap' }]}><Heading level={3}>{copy.bindingTitle}</Heading>{binding ? <StatusPill label={copy.status[binding.status]} state={binding.status === 'verified' ? 'done' : binding.status === 'rejected' ? 'attention' : 'queued'} /> : null}</View>
        <Body muted>{copy.bindingBody}</Body>
        {binding ? <Body>{binding.organizationName}{binding.publicNote ? ` · ${binding.publicNote}` : ''}</Body> : <Body muted>{copy.bindingEmpty}</Body>}
        {binding?.status !== 'verified' ? <>
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{copy.bindingSearchLabel}</Text>
          {organizationSearch.shown ? <View {...searchReveal.block} style={styles.formFields}>
            <TextInput {...searchReveal.field} accessibilityLabel={copy.bindingSearchLabel} keyboardAppearance={theme.appearance} editable={busy === null} value={organizationQuery} onChangeText={(value) => { organizationSearch.set({ query: value }); setOrganizationResults([]); setSelectedOrganizationID(''); setSearchOutcome(null); }} placeholder={copy.bindingSearchPlaceholder} placeholderTextColor={theme.quietForeground} style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
            <ActionsWithDock reveal={searchReveal} notice={searchNotice}>
              <Button label={busy === 'organization-search' ? copy.bindingSearching : copy.bindingSearch} variant="secondary" disabled={busy !== null || !unionOrganizationSearchable(organizationQuery)} disabledReason={busy ? t('Wait for the current action to finish.') : t('Enter a union office number or at least {count} characters.', { count: REGISTRY_SEARCH_MIN_LENGTH })} busy={busy === 'organization-search'} onPress={() => { void searchOrganizations(); }} />
            </ActionsWithDock>
            {!searchReveal.docked && searchNotice}
          </View> : null}
          {organizationResults.length ? <><Text style={[styles.fieldLabel, { color: theme.foreground }]}>{copy.bindingResults}</Text><View style={styles.wrap}>{organizationResults.map((organization) => <Pressable key={organization.id} accessibilityRole="radio" accessibilityState={{ selected: selectedOrganizationID === organization.id }} onPress={() => setSelectedOrganizationID(organization.id)} style={({ pressed }) => [styles.chip, { backgroundColor: selectedOrganizationID === organization.id ? theme.primary : theme.secondary, opacity: pressed ? 0.82 : 1 }]}><Text style={[styles.chipText, { color: selectedOrganizationID === organization.id ? theme.primaryForeground : theme.secondaryForeground }]}>{organization.name}{organization.location ? ` · ${organization.location}` : ''}</Text></Pressable>)}</View></> : null}
          <Button label={busy === 'binding-request' ? copy.bindingRequesting : copy.bindingRequest} disabled={busy !== null || !selectedOrganizationID} disabledReason={busy ? t('Wait for the current action to finish.') : t('Select an organization from the search results.')} busy={busy === 'binding-request'} onPress={() => { void requestBinding(); }} />
        </> : null}
      </Card> : null}
      {savedWorkCheckFailed ? <SavedWorkCheckFailed fitWords /> : null}
      {admin && targets !== null && partnership.shown ? (
        targets.length > 0 ? <Button label={composing ? copy.cancelRequest : copy.startRequest} variant={composing ? 'secondary' : 'primary'} disabled={partnership.pending !== false} disabledReason={requestUncertain ? t('Send the request again or discard it first.') : t('Wait for the current action to finish.')} onPress={() => partnership.set((value) => ({ ...value, open: !value.open }))} />
          : <Card><Heading level={3}>{copy.noPartnersTitle}</Heading><Body muted>{copy.noPartnersBody}</Body></Card>
      ) : null}
      {admin && composing ? (
        <Card><View {...requestReveal.block} style={styles.formFields}>
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{copy.partnerLabel}</Text>
          <View style={styles.wrap}>{(targets ?? []).map((target) => <Pressable key={target.id} accessibilityRole="button" accessibilityState={{ selected: partnerOrgID === target.id }} onPress={() => partnership.set({ partnerOrgID: target.id })} style={({ pressed }) => [styles.chip, { backgroundColor: partnerOrgID === target.id ? theme.primary : theme.secondary, opacity: pressed ? 0.82 : 1 }]}><Text style={[styles.chipText, { color: partnerOrgID === target.id ? theme.primaryForeground : theme.secondaryForeground }]}>{target.name}{target.location ? ` · ${target.location}` : ''}</Text></Pressable>)}</View>
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{copy.requestTitleLabel}</Text>
          <TextInput {...requestReveal.fieldFor('title')} accessibilityLabel={copy.requestTitleA11y} keyboardAppearance={theme.appearance} maxLength={160} value={title} editable={!requestLocked} onChangeText={(value) => partnership.set({ title: value })} placeholder={copy.requestTitlePlaceholder} placeholderTextColor={theme.quietForeground} style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{copy.purposeLabel}</Text>
          <TextInput {...requestReveal.fieldFor('purpose')} accessibilityLabel={copy.purposeA11y} accessibilityHint={purposeHint} keyboardAppearance={theme.appearance} multiline maxLength={PARTNERSHIP_PURPOSE_MAX} value={purpose} editable={!requestLocked} onChangeText={(value) => partnership.set({ purpose: value })} placeholder={copy.purposePlaceholder} placeholderTextColor={theme.quietForeground} style={[styles.input, styles.multiline, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
          <Body muted>{purposeHint}</Body>
          <LengthCounter value={purpose} max={PARTNERSHIP_PURPOSE_MAX} />
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{copy.dataBoundary}</Text>
          <View style={styles.wrap}>{(Object.keys(copy.scopes) as MobileHandshake['dataScope'][]).map((scope) => <Pressable key={scope} accessibilityRole="radio" accessibilityState={{ selected: dataScope === scope }} onPress={() => partnership.set({ dataScope: scope })} style={({ pressed }) => [styles.chip, { backgroundColor: dataScope === scope ? theme.primary : theme.secondary, opacity: pressed ? 0.82 : 1 }]}><Text style={[styles.chipText, { color: dataScope === scope ? theme.primaryForeground : theme.secondaryForeground }]}>{copy.scopes[scope]}</Text></Pressable>)}</View>
          {!requestReveal.docked && requestNotice}
          <ActionsWithDock reveal={requestReveal} notice={requestNotice} style={styles.formFields}>
            <Button label={busy === 'request' || partnership.pending === 'sending' ? copy.sending : requestUncertain ? t('Send again') : copy.send} disabled={busy !== null || partnership.pending === 'sending' || !partnerOrgID || !title.trim() || !purpose.trim()} disabledReason={busy ? t('Wait for the current action to finish.') : !partnerOrgID ? t('Choose a partner organization.') : t('Enter a title and purpose for the request.')} busy={busy === 'request' || partnership.pending === 'sending'} onPress={() => { void sendRequest(); }} />
            {requestUncertain ? <Button label={t('Discard this request')} variant="secondary" disabled={busy !== null} disabledReason={t('Wait for the current action to finish.')} onPress={() => partnership.discard()} /> : null}
          </ActionsWithDock>
        </View></Card>
      ) : null}
      {documents.length > 0 ? <Card>
        <Heading level={3}>{copy.documentTitle}</Heading>
        <Body muted>{copy.documentBody}</Body>
        {documents.length >= HANDSHAKE_LIST_LIMIT ? <View accessibilityLiveRegion="polite"><Body muted>{copy.documentListLimit}</Body></View> : null}
        <View style={styles.wrap}>{documents.map((document) => <Pressable key={document.id} accessibilityRole="radio" accessibilityState={{ selected: selectedDocumentID === document.id }} onPress={() => setSelectedDocumentID(document.id)} style={({ pressed }) => [styles.chip, { backgroundColor: selectedDocumentID === document.id ? theme.primary : theme.secondary, opacity: pressed ? 0.82 : 1 }]}><Text style={[styles.chipText, { color: selectedDocumentID === document.id ? theme.primaryForeground : theme.secondaryForeground }]}>{document.title}</Text></Pressable>)}</View>
        {selectedDocumentID ? <Body muted>{copy.documentSelected(documents.find((document) => document.id === selectedDocumentID)?.title || '')}</Body> : null}
      </Card> : staff ? <Card><Heading level={3}>{copy.documentTitle}</Heading><Body muted>{copy.documentEmpty}</Body></Card> : null}
      {items && items.length >= HANDSHAKE_LIST_LIMIT ? <View accessibilityLiveRegion="polite"><Body muted>{copy.handshakeListLimit}</Body></View> : null}
      {items === null && !error ? <StateMessage loading title={copy.loadingTitle} body={copy.loadingBody} /> : items !== null && items.length === 0 ? <StateMessage title={copy.emptyTitle} body={copy.emptyBody} /> : (items ?? []).map((item) => (
        <Card key={item.id}>
          <View style={[styles.workChipRow, { flexWrap: 'wrap' }]}><Text style={[styles.eyebrow, { color: theme.primary }]}>{copy.directions[item.direction] ?? t('Unknown direction')}</Text><StatusPill label={copy.agreementStates[item.status] ?? t('Unknown status')} tone={toneFrom(AGREEMENT_STATUS_TONES, item.status)} /></View>
          <Heading level={3}>{item.title}</Heading><Body muted>{item.partnerName} · {copy.scopes[item.dataScope] ?? t('Unknown scope')}</Body><Body>{item.purpose}</Body>
          {confirming?.item.id === item.id ? (
            // It holds the request's title: no live region, or TalkBack could say it.
            <View accessibilityRole="alert">
              <Heading level={3}>{confirming.action === 'decline' ? copy.confirmDeclineTitle(item.title) : copy.confirmCloseTitle(item.title)}</Heading>
              <Body muted>{confirming.action === 'decline' ? copy.confirmDeclineBody : copy.confirmCloseBody}</Body>
              <View style={styles.buttonPair}>
                <Button label={busy ? copy.working : confirming.action === 'decline' ? copy.confirmDecline : copy.confirmClose} variant="danger" disabled={busy !== null || unconfirmedWrite} disabledReason={connectionHold} onPress={() => { void transition(item, confirming.action); }} />
                <Button label={copy.cancel} variant="secondary" disabled={busy !== null || unconfirmedWrite} disabledReason={connectionHold} onPress={() => setConfirming(null)} />
              </View>
            </View>
          ) : (
            <>
              {staff && item.direction === 'incoming' && item.status === 'requested' ? <View style={styles.buttonPair}><Button label={busy ? copy.working : copy.accept} disabled={busy !== null || unconfirmedWrite} disabledReason={connectionHold} onPress={() => { void transition(item, 'accept'); }} /><Button label={copy.decline} variant="secondary" disabled={busy !== null || unconfirmedWrite} disabledReason={connectionHold} onPress={() => requestConfirmation(item, 'decline')} /></View> : null}
              {staff && item.direction === 'outgoing' && item.status === 'accepted' ? <Button label={busy ? copy.working : copy.activate} disabled={busy !== null || unconfirmedWrite} disabledReason={connectionHold} onPress={() => { void transition(item, 'countersign'); }} /> : null}
              {staff && item.status === 'active' && item.dataScope === 'docs_only' && selectedDocumentID ? <Button label={busy === `document:${item.id}` ? copy.sharingDocument : copy.shareDocument} disabled={busy !== null || unconfirmedWrite} disabledReason={connectionHold} busy={busy === `document:${item.id}`} onPress={() => { void shareDocument(item.id); }} /> : null}
              {staff && ['requested', 'accepted', 'active'].includes(item.status) ? <Button label={copy.close} variant="secondary" disabled={busy !== null || unconfirmedWrite} disabledReason={connectionHold} onPress={() => requestConfirmation(item, 'close')} /> : null}
            </>
          )}
        </Card>
      ))}
    </Screen>
  );
}

type HealthDriverDraft = Record<keyof MobileHealthDrivers, string>;
const HEALTH_DRIVER_MAX = 100;
// The score history shows at most a year of monthly measurements, so every bar fits the card (#12780).
const HEALTH_TREND_POINTS = 12;

function emptyHealthDriverDraft(): HealthDriverDraft {
  return {
    participation: '',
    caseTimeliness: '',
    stewardCapacity: '',
    trainingCoverage: '',
    communicationReach: '',
    governanceReadiness: '',
  };
}

function healthDriverDraftFor(chapter: MobileHealthChapter, correction: boolean): HealthDriverDraft {
  if (!correction || !chapter.drivers) return emptyHealthDriverDraft();
  return Object.fromEntries(HEALTH_DRIVER_FIELDS.map(({ key }) => [key, String(chapter.drivers?.[key] ?? '')])) as HealthDriverDraft;
}

function healthDriverValue(raw: string): number | null {
  const value = Number(raw);
  return raw.trim() && Number.isInteger(value) && value >= 0 && value <= HEALTH_DRIVER_MAX ? value : null;
}

function healthDriversFromDraft(draft: HealthDriverDraft): MobileHealthDrivers | null {
  const entries = HEALTH_DRIVER_FIELDS.map(({ key }): [typeof key, number | null] => [key, healthDriverValue(draft[key])]);
  return entries.some(([, value]) => value === null)
    ? null
    : Object.fromEntries(entries) as MobileHealthDrivers;
}

// Moves screen-reader focus once the target's native view exists.
function moveAccessibilityFocus(node: View | TextInput | null | undefined) {
  if (!node) return;
  requestAnimationFrame(() => AccessibilityInfo.sendAccessibilityEvent(node, 'focus'));
}

const COACHING_SUMMARY_MIN = 8;
const COACHING_SUMMARY_MAX = 1000;

// #9240 pull request C (design R-9240D, row C): an open coaching entry and an
// open health measurement wait through a foreground session check on the
// shared draft hook (memory only), each with the chapter it was typed for.
// The organization kind keys them to the person, every role set, the hat and
// the organization, so an organization-wide leader with no chapter keeps them
// too; any confirmed chapter or organization change, sign-out, another
// account, MFA or an authoritative refusal of the portfolio read retires them,
// and nothing held shows until that read is back. A coaching entry inserts a
// new row with no key, so a save with no answer is looked for among the person's
// own notes (record 16114): one that is there is saved, otherwise the entry
// stays locked (Save again, which looks first, and Cancel). A measurement or correction
// save that may have committed (no answer, the deadline, or any error that
// does not prove it was refused before sending) is locked the same way, with
// Save again and Discard, and is never sent again on its own; only the
// writer's session refusal returns it editable (#9439). A
// correction is typed against the latest snapshot: when that snapshot changed
// meanwhile, the measures stay, the form says so, and nothing is saved over
// it. Every save ends at the 20-second deadline.
// `after`: the newest note the chapter had when the entry was first sent, held
// with it so a look after a lost answer never takes an older note for it.
type CoachingDraft = { chapter: string | null; summary: string; nextAction: string; attentionLevel: string; after?: string | null };
const COACHING_EMPTY: CoachingDraft = { chapter: null, summary: '', nextAction: '', attentionLevel: 'support' };
const coachingSurface = defineRetainedSurface<Held<CoachingDraft>>('health-coaching');
type SnapshotDraft = { chapter: string | null; mode: 'new' | 'correct'; measuredOn: string; drivers: HealthDriverDraft; basis: string | null };
const SNAPSHOT_EMPTY: SnapshotDraft = { chapter: null, mode: 'new', measuredOn: '', drivers: emptyHealthDriverDraft(), basis: null };
const snapshotSurface = defineRetainedSurface<Held<SnapshotDraft>>('health-snapshot');
const snapshotBasis = (chapter: MobileHealthChapter) => JSON.stringify([chapter.measuredOn, chapter.revisedAt ?? chapter.recordedAt ?? null]);
const SNAPSHOT_FAILED = 'The measurement was not saved. Your sign-in changed before it was sent.';
const COACHING_FAILED = 'The coaching note was not confirmed.';
const UNAVAILABLE_HEALTH_DRAFT_COPY: Record<'en' | 'es', { notice: string; blocked: string }> = {
  en: {
    notice: 'An earlier health entry for a campaign that is no longer available could not be confirmed. It may already have been saved, and discarding it does not undo a saved entry.',
    blocked: 'Discard the unconfirmed health entry above first.',
  },
  es: {
    notice: 'No se pudo confirmar un registro de salud anterior de una campaña que ya no está disponible. Es posible que ya se haya guardado y descartarlo no deshace un registro guardado.',
    blocked: 'Descarta primero el registro de salud sin confirmar de arriba.',
  },
};

/** Chapter health rows, lowest score first; a chapter with no score shown keeps its place after them (item 3 A). */
export function healthPortfolioOrder<T extends { score: number | null; cohortProtected?: boolean | null; measuredOn?: string | null }>(chapters: readonly T[]): T[] {
  const shown = (chapter: T) => chapter.cohortProtected === false && Boolean(chapter.measuredOn) && chapter.score !== null;
  return [...chapters.filter(shown).sort((a, b) => (a.score ?? 0) - (b.score ?? 0)), ...chapters.filter((chapter) => !shown(chapter))];
}

// What the screen, the card and the row take from the window's width on both sides, with their hairlines.
const HEALTH_ROW_INSET = 2 * (spacing.lg + spacing.lg + spacing.md) + 4;

export function LiveHealthFeature({ title, homeChapterFirst = false, showPortfolioSummary = false, showPresidentReviews = false, chapterLabel, chaptersLabel, advisorDesk = false }: {
  advisorDesk?: boolean;
  title: string; homeChapterFirst?: boolean; showPortfolioSummary?: boolean; showPresidentReviews?: boolean; chapterLabel?: string; chaptersLabel?: string;
}) {
  const { catalogLabel, language, locale, regionalFormats, t } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const chapterText = (text: string) => language === 'en' ? nativeChapterText(text, chapterLabel, language, chaptersLabel) : text;
  const { block, relay } = useScreenKeyboardRevealBlocks();
  const textScale = useTextScale();
  const windowWidth = useWindowDimensions().width;
  // On a phone opened flat the page can have one side of the fold only.
  const pageWidth = useReadingFrame()?.contentWidth ?? windowWidth;
  const snapshotReveal = block('save-health-snapshot', { dock: true });
  const router = useRouter();
  const coachingReveal = block('save-coaching-entry', { dock: true });
  const coachingSummaryReveal = coachingReveal.fieldFor('summary');
  const writer = useBusinessWriter();
  const theme = useTheme();
  const app = useApp();
  const providerReadRefused = useSyncExternalStore(
    subscribeResumeDrafts,
    () => resumeDraftReadsFailed() === 'refused',
    () => false,
  );
  const chapterID = selectedChapterIDFromApp(app) ?? undefined;
  const healthScope = useMemo(
    () => staffAuthorityScopeKey(app, [chapterHealthMembershipGrants(app), providerReadRefused]),
    [app, providerReadRefused],
  );
  const requests = useBusinessRequests(writer, healthScope);
  type HealthError = string | { message: string; attempt: number } | null;
  const [chaptersSnapshot, setChaptersSnapshot] = useBusinessDraftState<{ scope: string; chapters: MobileHealthChapter[] } | null>(null);
  const [selectedSnapshot, setSelectedSnapshot] = useBusinessDraftState<{ scope: string; chapterID: string } | null>(null);
  const [errorSnapshot, setErrorSnapshot] = useBusinessDraftState<{ scope: string; value: HealthError }>({ scope: healthScope, value: null });
  const [noticeSnapshot, setNoticeSnapshot] = useBusinessDraftState<{ scope: string; value: string | null }>({ scope: healthScope, value: null });
  const chapters = !providerReadRefused && chaptersSnapshot?.scope === healthScope ? chaptersSnapshot.chapters : null;
  const selectedChapterID = !providerReadRefused && selectedSnapshot?.scope === healthScope ? selectedSnapshot.chapterID : null;
  const error: HealthError = providerReadRefused
    ? 'The service refused access to campaign health.'
    : errorSnapshot.scope === healthScope ? errorSnapshot.value : null;
  const notice = !providerReadRefused && noticeSnapshot.scope === healthScope ? noticeSnapshot.value : null;
  const setChapters = useCallback((next: MobileHealthChapter[] | null) => {
    setChaptersSnapshot(next === null ? null : { scope: healthScope, chapters: next });
  }, [healthScope, setChaptersSnapshot]);
  const setSelectedChapterID = useCallback((next: string | null) => {
    setSelectedSnapshot(next === null ? null : { scope: healthScope, chapterID: next });
  }, [healthScope, setSelectedSnapshot]);
  const setError = useCallback((next: HealthError | ((previous: HealthError) => HealthError)) => {
    setErrorSnapshot((current) => {
      const previous = current.scope === healthScope ? current.value : null;
      const value = typeof next === 'function' ? next(previous) : next;
      return { scope: healthScope, value };
    });
  }, [healthScope, setErrorSnapshot]);
  const readSequence = useRef(0);
  // #15544: the newest read begun when the saved notice was set; only a read
  // begun after it shows that save, and the notice then only says it was saved.
  const savedRead = useRef(0);
  const setNotice = useCallback((next: string | null | ((previous: string | null) => string | null)) => {
    if (next === BUSINESS_SAVED_STALE) savedRead.current = readSequence.current;
    setNoticeSnapshot((current) => {
      const previous = current.scope === healthScope ? current.value : null;
      const value = typeof next === 'function' ? next(previous) : next;
      return { scope: healthScope, value };
    });
  }, [healthScope, setNoticeSnapshot]);
  const coaching = useRetainedDraft<CoachingDraft>({ surface: coachingSurface, item: 'coaching', empty: COACHING_EMPTY, fresh: chapters !== null, scope: 'organization' });
  const snapshot = useRetainedDraft<SnapshotDraft>({ surface: snapshotSurface, item: 'snapshot', empty: SNAPSHOT_EMPTY, fresh: chapters !== null, scope: 'organization' });
  const savedWorkCheckFailed = Boolean(chapters?.length) && (coaching.checkFailed || snapshot.checkFailed);
  const clearOnRefusal = (nextError: unknown) => {
    coaching.refused(nextError);
    snapshot.refused(nextError);
    const refusedStatus = businessRpcProvenance(nextError)?.httpStatus;
    if (isReadRefusal(nextError) || refusedStatus === 401 || refusedStatus === 403) {
      setChapters(null);
      setSelectedChapterID(null);
      setNotice(null);
    }
  };
  const refusedDrafts = useRef(clearOnRefusal);
  refusedDrafts.current = clearOnRefusal;
  // Nothing held shows while the session check or the portfolio read is out,
  // or for a chapter no longer authorized in the freshly loaded portfolio.
  const chapterIDs = useMemo(() => new Set((chapters ?? []).map((item) => item.chapterId)), [chapters]);
  const coachingChapter = coaching.shown && coaching.value.chapter && chapterIDs.has(coaching.value.chapter) ? coaching.value.chapter : null;
  const { summary, nextAction, attentionLevel } = coaching.value;
  const coachingSummaryHint = [
    t('Non-sensitive support context, at least {count} characters.', { count: COACHING_SUMMARY_MIN }),
    t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: COACHING_SUMMARY_MAX }),
  ].join(' ');
  const snapshotChapter = snapshot.shown && snapshot.value.chapter && chapterIDs.has(snapshot.value.chapter) ? snapshot.value.chapter : null;
  const draftChapter = snapshotChapter ?? coachingChapter;
  // The chapter of an entry that has just opened, or came back, is selected.
  // One that was open all along beside another (#16138) does not take it again.
  const openedDrafts = useRef<{ snapshot: string | null; coaching: string | null }>({ snapshot: null, coaching: null });
  useEffect(() => {
    const before = openedDrafts.current;
    openedDrafts.current = { snapshot: snapshotChapter, coaching: coachingChapter };
    const opened = snapshotChapter !== before.snapshot && snapshotChapter
      ? snapshotChapter : coachingChapter !== before.coaching ? coachingChapter : null;
    if (showPortfolioSummary && opened) setSelectedChapterID(opened);
  }, [snapshotChapter, coachingChapter, setSelectedChapterID, showPortfolioSummary]);
  const snapshotMode = snapshot.value.mode;
  const measuredOn = snapshot.value.measuredOn;
  const driverDraft = snapshot.value.drivers;
  const coachingUncertain = coaching.pending === 'uncertain';
  const coachingWritten = coachingChapter !== null && (summary.trim() !== '' || nextAction.trim() !== '');
  const coachingLocked = coaching.pending !== false;
  const snapshotUncertain = snapshot.pending === 'uncertain';
  const healthHeld = coaching.pending !== false || snapshot.pending !== false;
  const unavailableSnapshotUncertain = chapters !== null && !providerReadRefused && snapshot.shown && snapshotUncertain && snapshotChapter === null;
  const unavailableCoachingUncertain = chapters !== null && !providerReadRefused && coaching.shown && coachingUncertain && coachingChapter === null;
  const unavailableHealthEntry = unavailableSnapshotUncertain || unavailableCoachingUncertain;
  const unavailableHealthCopy = UNAVAILABLE_HEALTH_DRAFT_COPY[language];
  // What the last look for an unconfirmed entry found; null before the first.
  const [coachingLooked, setCoachingLooked] = useBusinessDraftState<{ result: 'absent' | 'unread' } | null>(null, healthScope);
  const [coachingFound, setCoachingFound] = useBusinessDraftState<{ chapter: string; text: string } | null>(null, healthScope);
  const setSummary = (value: string) => coaching.set({ summary: value });
  const setNextAction = (value: string) => coaching.set({ nextAction: value });
  const setAttentionLevel = (value: string) => coaching.set({ attentionLevel: value });
  const setMeasuredOn = (value: string) => snapshot.set({ measuredOn: value });
  const setDriverDraft = (update: (current: HealthDriverDraft) => HealthDriverDraft) => snapshot.set((current) => ({ ...current, drivers: update(current.drivers) }));
  // A correction typed against a snapshot that changed meanwhile.
  const snapshotTarget = chapters?.find((item) => item.chapterId === snapshotChapter);
  const snapshotStale = snapshotMode === 'correct' && snapshotTarget !== undefined && snapshot.value.basis !== snapshotBasis(snapshotTarget);
  const [busy, setBusy] = useBusinessState(false);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, false);
  const healthEntryStartReason = unavailableHealthEntry
    ? unavailableHealthCopy.blocked
    : snapshotUncertain || coachingUncertain
      ? t('Finish or close the open health entry first.')
      : busy || healthHeld ? t('Wait for the current action to finish.') : undefined;
  let snapshotInputReason: string | undefined;
  if (snapshotTarget) {
    const date = snapshotMode === 'correct' ? snapshotTarget.measuredOn ?? '' : measuredOn;
    if (!validHealthDate(date, snapshotTarget.databaseDate)) {
      snapshotInputReason = t('Enter a real date (YYYY-MM-DD) on or before {date}.', {
        date: deviceCalendarDay(snapshotTarget.databaseDate, locale, { dateOnly: true, regionalFormats }) ?? snapshotTarget.databaseDate,
      });
    } else {
      const invalidDriver = HEALTH_DRIVER_FIELDS.find(({ key }) => healthDriverValue(driverDraft[key]) === null);
      if (invalidDriver) {
        snapshotInputReason = t('Enter a whole number from 0 to {limit} for this measure: {measure}.', {
          limit: HEALTH_DRIVER_MAX, measure: catalogLabel(invalidDriver.label),
        });
      }
    }
  }
  const [refreshing, setRefreshing] = useBusinessState(false);
  // UX-UNIONGROUND-NATIVE-CHAPTER-HEALTH-COACHING-FORM-OPENS-OFF-SCREEN-UNLABELLED-20261109:
  // the coaching form opens under the chapter's actions with focus on its
  // first field, and Cancel hands focus back to Add coaching entry.
  const coachingSummaryRef = useRef<null | TextInput>(null);
  const attachCoachingSummary = useCallback((node: TextInput | null) => {
    coachingSummaryRef.current = node;
    coachingSummaryReveal.ref(node);
  }, [coachingSummaryReveal]);
  const coachingButtonRefs = useRef(new Map<string, View>());
  const coachingFocusReturn = useRef<string | null>(null);
  // An entry can stay open while a measurement opens and closes beside it
  // (#16138): only an entry that has just opened takes the focus.
  const coachingFocused = useRef<string | null>(null);
  useEffect(() => {
    const opened = coachingChapter !== null && coachingChapter !== coachingFocused.current;
    coachingFocused.current = coachingChapter;
    if (opened) {
      moveAccessibilityFocus(coachingSummaryRef.current);
      return;
    }
    const returnTo = coachingFocusReturn.current;
    coachingFocusReturn.current = null;
    if (returnTo) moveAccessibilityFocus(coachingButtonRefs.current.get(returnTo));
  }, [coachingChapter, snapshotChapter]);
  // A refresh says whether its read loaded, failed or was superseded; a failed
  // portfolio read no longer reads as a good one to a write's follow-up
  // (ledger 690, 691).
  async function refresh(): Promise<RefreshResult> {
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return 'superseded';
    const at = ++readSequence.current;
    const current = () => at === readSequence.current && ticket.isCurrent();
    setError(null);
    try {
      const next = await loadMobileHealthPortfolio();
      if (!current()) return 'superseded';
      setChapters(next); setNotice(previous => previous === BUSINESS_SAVED_STALE && at > savedRead.current ? 'The change was saved.' : previous);
      return 'loaded';
    } catch (error) {
      if (!current()) return 'superseded';
      setError({ message: chapterHealthReadMessage(error), attempt: at });
      refusedDrafts.current(error);
      return 'failed';
    }
  }
  async function refreshView() {
    await operate(true, async () => {
      setRefreshing(true);
      try {
        const current = requests.capture().isCurrent;
        if (await checkBusinessContinuation(writer, current) === 'current') {
          if (providerReadRefused) await app.refresh?.('user-refresh');
          await refresh();
        }
      } finally { setRefreshing(false); }
    });
  }

  useEffect(() => {
    if (providerReadRefused) {
      setChapters(null);
      setSelectedChapterID(null);
      setNotice(null);
      return undefined;
    }
    void refresh();
    return () => { readSequence.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Reload for chapter, role-authority scope, writer, or request scope changes. The refresh function is recreated on render.
  }, [chapterID, healthScope, providerReadRefused, writer, requests]);
  function closeCoaching() {
    setCoachingLooked(null);
    coaching.discard();
  }
  function returnFocusToCoachingButton(chapter: string | null) {
    if (showPortfolioSummary && chapter) setSelectedChapterID(chapter);
    coachingFocusReturn.current = chapter;
  }
  function cancelCoaching() {
    returnFocusToCoachingButton(coachingChapter);
    closeCoaching();
  }
  // A health form whose save is in flight or unconfirmed keeps its text and
  // its lock: opening the other form is refused while it does, so a switch
  // never discards held work; only that form's own Discard (or a confirmed
  // save) releases it (#9442).
  function openCoaching(nextChapterID: string) {
    if (healthHeld) return;
    // The entry begun for this chapter is still open further down, also after
    // the page was left and opened again: go to it, never replace it (#16138).
    if (coachingChapter === nextChapterID) {
      moveAccessibilityFocus(coachingSummaryRef.current);
      return;
    }
    if (coachingWritten) return;
    snapshot.discard();
    setCoachingLooked(null);
    setCoachingFound(null);
    coaching.set(() => ({ ...COACHING_EMPTY, chapter: nextChapterID }));
  }
  function openSnapshot(chapter: MobileHealthChapter, nextMode: 'new' | 'correct') {
    if (healthHeld) return;
    snapshot.set(() => ({
      chapter: chapter.chapterId, mode: nextMode,
      measuredOn: nextMode === 'correct' && chapter.measuredOn ? chapter.measuredOn : chapter.databaseDate,
      drivers: healthDriverDraftFor(chapter, nextMode === 'correct'), basis: snapshotBasis(chapter),
    }));
    if (!coachingWritten) closeCoaching();
  }
  function closeSnapshot() {
    if (showPortfolioSummary) returnFocusToCoachingButton(snapshotChapter);
    snapshot.discard();
  }
  function discardUnavailableHealthEntry() {
    if (unavailableSnapshotUncertain) snapshot.discard();
    if (unavailableCoachingUncertain) coaching.discard();
  }
  // A save that lands on a date already holding a snapshot replaces measures
  // other staff read, so it states its effect and confirms first, in either
  // form mode (audit MOB-ADVISOR-10, MOB-VP-10; #7001).
  function confirmSaveSnapshot() {
    if (snapshotStale) return;
    const chapter = chapters?.find((item) => item.chapterId === snapshotChapter);
    const snapshotDate = snapshotMode === 'correct' ? chapter?.measuredOn : measuredOn;
    const overwrite = chapter && snapshotDate ? healthSnapshotOverwrite(chapter, snapshotDate) : null;
    if (!overwrite || !snapshotDate) { void saveSnapshot(); return; }
    const date = deviceCalendarDay(snapshotDate, locale, { dateOnly: false, regionalFormats }) ?? t('Date unavailable');
    Alert.alert(
      t(overwrite === 'replaces' ? 'Replace this measurement?' : 'Save a measurement for an earlier date?'),
      chapterText(healthSnapshotOverwriteMessage(overwrite, date, t)),
      [
        { text: t('Keep editing'), style: 'cancel' },
        { text: t(snapshotMode === 'correct' ? 'Save correction' : 'Save measurement'), onPress: () => { void saveSnapshot(); } },
      ],
    );
  }
  async function saveSnapshot() {
    await operate(true, async () => {
    const current = requests.capture().isCurrent;
    const selectedChapterID = snapshotChapter;
    if (!selectedChapterID || snapshotStale) return;
    const chapter = chapters?.find((item) => item.chapterId === selectedChapterID);
    const snapshotDate = snapshotMode === 'correct' ? chapter?.measuredOn : measuredOn;
    if (!chapter || !snapshotDate || !validHealthDate(snapshotDate, chapter.databaseDate)) return;
    if (!healthDriversFromDraft(driverDraft)) return;
    // Save again on an unconfirmed save: the first write is still unresolved.
    const retrying = snapshot.pending === 'uncertain';
    // One attempt at a time, held through an unmount and settled after it.
    const attempt = snapshot.begin();
    const drivers = attempt ? healthDriversFromDraft(attempt.value.drivers) : null;
    if (!attempt || !drivers) return;
     setError(null);
    try {
      // Record 15068: the save waits for its answer with no read deadline, as on
      // the website: a timer that does not stop the request locked a slow save
      // as unconfirmed while it still landed.
      await recordMobileHealthSnapshot(writer, selectedChapterID, snapshotDate, drivers);
      if (showPortfolioSummary && current()) returnFocusToCoachingButton(selectedChapterID);
      attempt.settle('done');
      // #15575: no `current`, so a save that ends while another chapter shows
      // still leaves its notice here; only the reread needs the screen.
      await settleBusinessWrite(writer, {
        accepted: () => setNotice('The change was saved.'),
        stale: () => setNotice(BUSINESS_SAVED_STALE),
        refresh: async () => {
          if (!current()) return false;
          const result = await refresh();
          if (result === 'loaded' && await checkBusinessContinuation(writer, current) === 'current') void haptics.success();
          return result !== 'failed';
        },
      });
    } catch (nextError) {
      // Only a refusal before sending is definite; anything else (no answer,
      // a server error the service cannot tell apart) may have
      // saved, so the scores stay locked until a deliberate Save again or
      // Discard.
      const definite = sessionRefused(nextError);
      if (retrying) {
        // A refusal of Save again, even one made before sending, says nothing
        // about the first write, so the lock stays: only a confirmed save or
        // Discard releases it. The held attempt stays unknown (the shared
        // hook never turns an unknown outcome into a definite one), and the
        // refusal shows beside Save again and Discard (#9439).
        attempt.settle(definite ? { failed: 'retry-refused' } : 'uncertain');
        return;
      }
      attempt.settle(definite ? { failed: 'snapshot' } : 'uncertain');
      if (definite) setError(nextError instanceof Error ? nextError.message : SNAPSHOT_FAILED);
    }

    });
  }
  // Looks among the person's own notes for an entry whose answer was lost. One
  // that is there is saved: it is named where the form was, and the list is
  // read again. Otherwise the caller says whether the attempt goes on.
  async function lookForCoaching(attempt: RetainedAttempt<CoachingDraft>, current: () => boolean): Promise<'found' | 'absent' | 'unread'> {
    const { chapter, after = null, ...words } = attempt.value;
    if (!chapter) return 'unread';
    const result = await lookForSaved(writer, current, () => findOwnCoachingEntry(writer.userId, { ...words, chapter, after }));
    if (typeof result === 'string') { setCoachingLooked({ result }); return result; }
    attempt.settle('done');
    setCoachingLooked(null);
    const when = groupMoment(result.entry.createdAt, viewerZone, locale, regionalFormats) ?? t('time unavailable');
    setCoachingFound({ chapter, text: t('Your coaching entry was saved: {when}.', { when }) });
    if (showPortfolioSummary && current()) returnFocusToCoachingButton(chapter);
    await settleBusinessWrite(writer, {
      accepted: () => {},
      stale: () => setNotice(BUSINESS_SAVED_STALE),
      refresh: async () => {
        if (!current()) return false;
        const read = await refresh();
        if (read === 'loaded') void haptics.success();
        return read !== 'failed';
      },
    });
    return 'found';
  }
  async function saveCoaching() {
    await operate(true, async () => {
    const current = requests.capture().isCurrent;
    if (!coachingChapter || coaching.pending === 'sending') return;
    const retrying = coaching.pending === 'uncertain';
    // Held with the entry from its first send on: the chapter's newest note now.
    if (!retrying) coaching.set({ after: chapters?.find((item) => item.chapterId === coachingChapter)?.coaching[0]?.createdAt ?? null });
    // One attempt at a time, held through an unmount and settled after it.
    const attempt = coaching.begin();
    const entry = attempt?.value;
    if (!attempt || !entry?.chapter) return;
     setError(null);
    setCoachingFound(null);
    if (retrying) {
      const earlier = await lookForCoaching(attempt, current);
      if (earlier === 'found') return;
      if (earlier === 'unread') { attempt.settle('uncertain'); return; }
    }
    try {
      // Record 15068: no read deadline, as for the snapshot above: a slow entry
      // that landed was locked as unconfirmed, and Save again added it twice.
      await addMobileHealthCoaching(writer, entry.chapter, entry.summary, entry.nextAction, entry.attentionLevel);
      if (showPortfolioSummary && current()) returnFocusToCoachingButton(entry.chapter);
      attempt.settle('done');
      // #15575: no `current`, so a save that ends while another chapter shows
      // still leaves its notice here; only the reread needs the screen.
      await settleBusinessWrite(writer, {
        accepted: () => setNotice('The change was saved.'),
        stale: () => setNotice(BUSINESS_SAVED_STALE),
        refresh: async () => {
          if (!current()) return false;
          const result = await refresh();
          if (result === 'loaded' && await checkBusinessContinuation(writer, current) === 'current') void haptics.success();
          return result !== 'failed';
        },
      });
    }
    catch (nextError) {
      // Only a refusal before sending is definite; anything else may have
      // added the entry, so it stays locked until a deliberate tap.
      const definite = sessionRefused(nextError) || isDemoPractice(nextError);
      if (!definite && await lookForCoaching(attempt, current) === 'found') return;
      attempt.settle(definite ? { failed: 'coaching' } : 'uncertain');
      if (definite) setError(isDemoPractice(nextError) ? PRACTICE_ONLY : nextError instanceof Error ? nextError.message : COACHING_FAILED);
    }


    });
  }
  const portfolio = chapters ?? [];
  const homeChapter = homeChapterFirst && chapterID ? portfolio.find((chapter) => chapter.chapterId === chapterID) : undefined;
  const orderedPortfolio = homeChapter ? [homeChapter, ...portfolio.filter((chapter) => chapter !== homeChapter)] : portfolio;
  const portfolioSelection = selectedChapterID ?? draftChapter;
  const detailChapters = showPortfolioSummary
    ? orderedPortfolio.filter(({ chapterId }) => chapterId === portfolioSelection || chapterId === snapshotChapter || chapterId === coachingChapter)
    : orderedPortfolio;
  const snapshotFailed = snapshot.failed === 'snapshot' && !error;
  const snapshotNotice = snapshotStale || snapshotUncertain || snapshotFailed ? <>
    {snapshotStale ? <Body accessibilityRole="alert">{t('The measurement changed while you were away. Your scores are still here. Cancel to start from the latest measurement.')}</Body> : null}
    {snapshotUncertain ? <Body accessibilityRole="alert">{chapterText(t('We could not confirm these scores were saved. Check the campaign’s latest measurement first. Saving again replaces the scores for that date.'))}</Body> : null}
    {snapshotUncertain && snapshot.failed === 'retry-refused' ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t('Save again was refused before it was sent. The first save is still unconfirmed, so the scores stay locked.')}</Body> : null}
    {snapshotFailed ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t(SNAPSHOT_FAILED)}</Body> : null}
  </> : null;
  const coachingUncertainText = !coachingUncertain || !coachingChapter ? null : chapterText(
    coachingLooked?.result === 'absent' ? t('We could not confirm this coaching entry was saved. We read the campaign’s coaching notes again and it is not there. Save again looks once more before it saves.')
      : coachingLooked?.result === 'unread' ? t('We could not confirm this coaching entry was saved, and the campaign’s coaching notes could not be read. When you are connected, Save again looks there first, so it is not saved twice.')
        : t('We could not confirm this coaching entry was saved. Save again looks in the campaign’s coaching notes first, so it is not saved twice.'));
  useAlertAnnouncement(coachingUncertainText, coachingLooked);
  useAlertAnnouncement(coachingFound?.text, coachingFound);
  const coachingUncertainLine = useOutcomeInView(coachingUncertain && !coachingReveal.docked ? coachingLooked : null, busy);
  const coachingFoundLine = useOutcomeInView(coachingFound, busy);
  const coachingNotice = coachingUncertainText ? <View ref={coachingUncertainLine} collapsable={false}><Body accessibilityRole="alert">{coachingUncertainText}</Body></View>
    : coaching.failed === 'coaching' && !error ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t(COACHING_FAILED)}</Body> : null;
  const refreshError = typeof error === 'object' ? error : null;
  const errorLabel = error ? catalogLabel(typeof error === 'string' ? error : error.message) : null;
  const errorText = refreshError && errorLabel ? chapterText(errorLabel) : errorLabel;
  const errorBody = errorText && `${errorText}${chapters?.length ? ` ${t('Showing the last confirmed portfolio.')}` : ''}`;
  useAlertAnnouncement(refreshError ? errorBody : null, refreshError?.attempt);
  return (
    <Screen>
      {relay}
      <Heading>{catalogLabel(title)}</Heading>
      <PairedCards>
        {advisorDesk && !providerReadRefused ? <AdvisorLocal key={healthScope} organization={app.organizationRoles.includes('advisor') ? app.organizationID : null} /> : null}
        <View style={{ gap: spacing.lg }}>
          {notice ? <View accessibilityLiveRegion="polite"><Body>{t(notice === BUSINESS_SAVED_STALE ? BUSINESS_SAVED_STALE : 'The change was saved.')}</Body>{notice === BUSINESS_SAVED_STALE ? <Button label={t('Refresh')} disabled={busy} disabledReason={t('Wait for the current action to finish.')} variant="secondary" onPress={() => void refreshView()} /> : null}</View> : null}
          <Body muted>{chapterText(t('Six observed measures describe how the campaign is doing, not what will happen next. Scores and comparisons stay hidden when a group does not meet the organization\'s privacy minimum.'))}</Body>
        </View>
        {showPresidentReviews ? <PresidentReviewHistory chapterText={chapterText} /> : null}
      </PairedCards>
      {showPresidentReviews ? <PresidentTrends chapterText={chapterText} /> : null}
      {showPresidentReviews ? <Button variant="secondary" label={chapterText(t('Campaign history'))}
        onPress={() => router.push('/feature/vp?source=chapter-history')} /> : null}
      {error ? <Card>
        <View accessibilityRole="alert">
          <Body style={{ color: theme.destructive }}>{errorBody}</Body>
        </View>
        <Button label={t('Try again')} onPress={() => { void refreshView(); }} />
      </Card> : null}
      {savedWorkCheckFailed ? <SavedWorkCheckFailed fitWords retryLabel={error ? t('Check saved work again') : undefined} /> : null}
      {unavailableHealthEntry ? (
        <Card>
          <Notice accessibilityRole="alert">{chapterText(unavailableHealthCopy.notice)}</Notice>
          <Button
            label={t('Discard')}
            variant="destructive"
            disabled={busy || snapshot.pending === 'sending' || coaching.pending === 'sending'}
            disabledReason={t('Wait for the current action to finish.')}
            onPress={discardUnavailableHealthEntry}
          />
        </Card>
      ) : null}
      {showPortfolioSummary && orderedPortfolio.length > 0 ? (
        <Card>
          <Heading level={2}>{chapterText(t('Campaigns'))}</Heading>
          <Body muted>{chapterText(t('Choose a campaign to see its health summary.'))}</Body>
          {/* Record #12818,
              android-advisor-316, android-vp-331: the chapters are rows with
              lines between them, the score and band at the right, lowest score
              first; a chapter with no score shown comes last. Each row still
              chooses the chapter whose summary shows. */}
          <View accessibilityRole="radiogroup" style={[styles.healthPortfolioRows, { borderColor: theme.border }]}>
            {healthPortfolioOrder(orderedPortfolio).map((chapter, index) => {
              const score = chapter.cohortProtected === false && chapter.measuredOn ? chapter.score : null;
              const band = score !== null
                ? pulseTier(score, language).label
                : t(chapter.measuredOn ? 'Hidden for a small group' : 'No measurement recorded');
              const selected = chapter.chapterId === portfolioSelection;
              return <Pressable key={chapter.chapterId} accessibilityRole="radio" accessibilityState={{ checked: selected, selected }}
                accessibilityLabel={[chapter.chapterName, score !== null ? String(score) : null, band].filter(Boolean).join(', ')}
                onPress={() => setSelectedChapterID(chapter.chapterId)}
                style={({ pressed }) => [styles.healthPortfolioRow, index === 0 ? null : { borderTopColor: theme.border, borderTopWidth: StyleSheet.hairlineWidth }, { backgroundColor: selected ? theme.secondary : pressed ? theme.muted : theme.card }]}>
                <Text style={[styles.healthPortfolioName, { minWidth: rowNameRoom(textScale, pageWidth - HEALTH_ROW_INSET), color: selected ? theme.secondaryForeground : theme.cardForeground }]}>{chapter.chapterName}</Text>
                <View style={styles.healthPortfolioEnd}>
                  {score !== null ? <Text style={[styles.healthPortfolioScore, { color: theme.foreground }]}>{score}</Text> : null}
                  <Text style={[styles.healthPortfolioBand, { color: theme.mutedForeground }]}>{band}</Text>
                  <Ionicons name="chevron-forward" size={18} color={theme.mutedForeground} accessibilityElementsHidden importantForAccessibility="no" />
                </View>
              </Pressable>;
            })}
          </View>
        </Card>
      ) : null}
      {chapters === null && !error ? <StateMessage loading title={chapterText(t('Loading campaign health'))} body={chapterText(t('Loading campaign health for your role.'))} /> : chapters !== null && chapters.length === 0 ? <StateMessage title={chapterText(t('No campaign health to show'))} body={chapterText(t('Campaign health is for Advisors, Admins, and campaign chairs. A campaign with no measures yet shows no score.'))} /> : detailChapters.map((chapter) => (
        <Fragment key={chapter.chapterId}>
        <Card>
          {/* A11Y-UNIONGROUND-NATIVE-CHAPTER-HEALTH-SCORE-CLIPPED-AT-LARGEST-TEXT-20261109:
              the score wraps below the chapter name when the two do not fit
              side by side, never past the card edge. */}
          <View style={styles.healthSummaryRow}><View style={styles.healthSummaryTitle}><Text style={[styles.eyebrow, { color: theme.primary }]}>{t('SUMMARY')} · {deviceCalendarDay(chapter.measuredOn, locale, { dateOnly: false, regionalFormats }) ?? t(chapter.measuredOn == null ? 'No measurement recorded' : 'Date unavailable')}</Text><Heading level={3}>{chapter.chapterName}</Heading></View>{chapter.score === null ? <View style={[styles.liveStatus, { backgroundColor: theme.muted }]}><Text style={[styles.liveStatusText, { color: theme.mutedForeground }]}>{t(chapter.measuredOn ? 'Hidden for a small group' : 'No measurement recorded')}</Text></View> : <View accessible accessibilityLabel={t('Overall score {score} out of 100', { score: chapter.score })}><Text style={[styles.healthScore, { color: theme.primary }]}>{chapter.score}</Text><Text style={[styles.sparkDate, { color: theme.mutedForeground }]}>{t('out of 100')}</Text></View>}</View>
          {/* A score with no scale could not be read (audit MOB-ADVISOR-10). */}
          {chapter.score !== null ? <Body muted>{t('Overall score out of 100, summarizing the six measures below.')}</Body> : null}
          {chapter.recordedAt ? <Body muted>{t('Recorded by {name} · {time}', { name: chapter.recordedBy ?? t('Former staff member'), time: groupMoment(chapter.recordedAt, viewerZone, locale, regionalFormats) ?? t('time unavailable') })}</Body> : null}
          {chapter.revisedAt ? <Body muted>{t('Last revised by {name} · {time}', { name: chapter.revisedBy ?? t('Former staff member'), time: groupMoment(chapter.revisedAt, viewerZone, locale, regionalFormats) ?? t('time unavailable') })}</Body> : null}
          {chapter.drivers ? healthDriverRows(chapter.drivers).map(({ key, label, value }) => <View key={key} style={styles.driverRow} accessible accessibilityLabel={`${chapterText(catalogLabel(label))}: ${value}`}><View style={styles.driverHead}><Text style={[styles.driverLabel, { color: theme.foreground }]}>{chapterText(catalogLabel(label))}</Text><Text style={[styles.driverValue, { color: theme.foreground }]}>{value}</Text></View><View style={[styles.driverTrack, { backgroundColor: theme.muted }]}><View style={[styles.driverFill, { width: `${Math.max(3, Math.min(100, value))}%`, backgroundColor: theme.primary }]} /></View></View>) : <Body muted>{t(chapter.measuredOn ? 'Scores are hidden because this group does not meet the organization\'s privacy minimum.' : 'No measurement yet. Record one when you have scores for the six measures.')}</Body>}
          {/* BUG-UNIONGROUND-AUDIT-APPS-TEXT-CUT-OFF-20261207 (#12780,
              ios-advisor-001, ios-vp-005, android-advisor-309): the history
              was a sideways scroll of fixed-width bars, oldest first, so it
              ran past the card edge and hid the newest months. It now fits
              the card: the latest measurements, newest at the right edge,
              month names alone under the bars, and the years once in a
              range line ("Jan 26" read as a day). */}
          {chapter.trend.length ? <View><Heading level={3}>{t('Score over time')}</Heading>{(() => {
            const points = chapter.trend.slice(-HEALTH_TREND_POINTS);
            const monthYear = (measuredOn: string | undefined) => { const day = measuredOn ? deviceDay(measuredOn) : null; return day ? day.toLocaleDateString(locale, { month: 'short', year: 'numeric' }) : null; };
            const from = monthYear(points[0]?.measuredOn), to = monthYear(points.at(-1)?.measuredOn);
            return <>
              <View accessibilityLabel={chapterText(t('Campaign health score history'))} style={styles.sparkRow}>{points.map((point) => {
                const day = deviceDay(point.measuredOn);
                const label = deviceCalendarDay(point.measuredOn, locale, { dateOnly: false, regionalFormats }) ?? t('Date unavailable');
                const month = day ? day.toLocaleDateString(locale, { month: 'short' }) : label;
                return <View key={point.measuredOn} style={styles.sparkPoint} accessible accessibilityLabel={t('{date}, score {score}', { date: label, score: point.score })}><Text style={[styles.sparkValue, { color: theme.foreground }]}>{point.score}</Text><View style={[styles.sparkBar, { height: Math.max(10, point.score), backgroundColor: theme.primary }]} /><Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.sparkDate, { color: theme.mutedForeground }]}>{month}</Text></View>;
              })}</View>
              {points.length > 1 && from && to && from !== to ? <Body muted style={styles.sparkRange}>{t('Measurements from {from} to {to}', { from, to })}</Body> : null}
            </>;
          })()}</View> : null}
          {snapshotChapter === chapter.chapterId ? <View {...snapshotReveal.block} style={styles.coachingForm}>
            <Heading level={3}>{t(snapshotMode === 'correct' ? 'Correct latest measurement' : 'Record measurement')}</Heading>
            <Body muted>{t(snapshotMode === 'correct' ? 'Update the six scores from 0 to 100. The date stays the same.' : 'Enter six scores from 0 to 100. If there are already scores for that date, saving replaces them and records the change under your name.')}</Body>
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Measured date')}</Text>
            <DateField label={t(snapshotMode === 'correct' ? 'Latest measured date, read only' : 'Measured date')} value={measuredOn} onChange={setMeasuredOn} editable={snapshotMode !== 'correct'} maximumDate={chapter.databaseDate} fallback={<TextInput {...snapshotReveal.fieldFor('date')} accessibilityLabel={t(snapshotMode === 'correct' ? 'Latest measured date, read only' : 'Measured date, year month day')} accessibilityState={{ disabled: snapshotMode === 'correct' }} editable={snapshotMode !== 'correct'} keyboardAppearance={theme.appearance} autoCapitalize="none" maxLength={10} value={measuredOn} onChangeText={setMeasuredOn} placeholder={t('YYYY-MM-DD')} placeholderTextColor={theme.quietForeground} style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />} />
            {HEALTH_DRIVER_FIELDS.map((field) => {
              const measure = chapterText(catalogLabel(field.label));
              return <View key={field.key} style={styles.healthDriverInputRow}>
                <Text style={[styles.healthDriverInputLabel, { color: theme.foreground }]}>{measure}</Text>
                <TextInput {...snapshotReveal.fieldFor(field.key)} accessibilityLabel={t('{measure}, 0 to {limit}', { measure, limit: HEALTH_DRIVER_MAX })} keyboardAppearance={theme.appearance} keyboardType="number-pad" inputMode="numeric" maxLength={3} selectTextOnFocus editable={snapshot.pending === false} value={driverDraft[field.key]} onChangeText={(value) => setDriverDraft((current) => ({ ...current, [field.key]: value.replace(/[^0-9]/g, '').slice(0, 3) }))} placeholder="0–100" placeholderTextColor={theme.quietForeground} style={[styles.healthDriverInput, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
              </View>;
            })}
            <Body muted>{t('Use a real date no later than {date} and whole-number measures.', { date: deviceCalendarDay(chapter.databaseDate, locale, { dateOnly: true, regionalFormats }) ?? chapter.databaseDate })}</Body>
            {!snapshotReveal.docked && snapshotNotice}
            <ActionsWithDock reveal={snapshotReveal} notice={snapshotNotice} style={styles.formFields}>
            <Button
              label={t(busy || snapshot.pending === 'sending' ? 'Saving…' : snapshotUncertain ? 'Save again' : snapshotMode === 'correct' ? 'Save correction' : 'Save measurement')}
              disabled={busy || snapshotStale || snapshot.pending === 'sending' || Boolean(snapshotInputReason)}
              disabledReason={busy || snapshotStale || snapshot.pending !== false ? undefined : snapshotInputReason}
              onPress={confirmSaveSnapshot} />
            <Button label={t(snapshotUncertain ? 'Discard' : 'Cancel')} variant={snapshotUncertain ? 'destructive' : 'quiet'} disabled={busy || snapshot.pending === 'sending'} disabledReason={t('Wait for the current action to finish.')} onPress={closeSnapshot} />
            </ActionsWithDock>
          </View> : savedWorkCheckFailed || chapter.canManage === false ? null : <View style={styles.buttonPair}>
            <Button label={t('Record measurement')} disabled={busy || healthHeld} disabledReason={healthEntryStartReason} onPress={() => openSnapshot(chapter, 'new')} />
            {chapter.measuredOn ? <Button label={t('Correct latest measurement')} variant="secondary" disabled={busy || healthHeld} disabledReason={healthEntryStartReason} onPress={() => openSnapshot(chapter, 'correct')} /> : null}
            <Button label={t('Add coaching entry')} variant="secondary" disabled={busy || healthHeld || (coachingWritten && coachingChapter !== chapter.chapterId)} disabledReason={healthEntryStartReason ?? t('Finish or close the open health entry first.')} focusRef={(node) => { if (node) coachingButtonRefs.current.set(chapter.chapterId, node); else coachingButtonRefs.current.delete(chapter.chapterId); }} onPress={() => openCoaching(chapter.chapterId)} />
          </View>}
          {coachingChapter === chapter.chapterId ? <View {...coachingReveal.block} style={styles.coachingForm}>
            <Heading level={3}>{t('Add coaching entry')}</Heading>
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Coaching summary')}</Text>
            <Body muted>{coachingSummaryHint}</Body>
            <TextInput {...coachingSummaryReveal} ref={attachCoachingSummary} accessibilityLabel={t('Coaching summary')} accessibilityHint={coachingSummaryHint} keyboardAppearance={theme.appearance} multiline maxLength={COACHING_SUMMARY_MAX} editable={!coachingLocked} value={summary} onChangeText={setSummary} style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
            <LengthCounter value={summary} max={COACHING_SUMMARY_MAX} />
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Next authorized action (optional)')}</Text>
            <TextInput {...coachingReveal.fieldFor('next-action')} accessibilityLabel={t('Next authorized action, optional')} keyboardAppearance={theme.appearance} maxLength={500} editable={!coachingLocked} value={nextAction} onChangeText={setNextAction} style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
            <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Attention level')}</Text>
            <View style={styles.wrap} accessibilityRole="radiogroup">{['watch', 'support', 'urgent', 'resolved'].map((level) => <Pressable key={level} accessibilityRole="radio" accessibilityState={{ selected: attentionLevel === level }} onPress={() => setAttentionLevel(level)} style={({ pressed }) => [styles.chip, { backgroundColor: attentionLevel === level ? theme.primary : theme.secondary, opacity: pressed ? 0.82 : 1 }]}><Text style={[styles.chipText, { color: attentionLevel === level ? theme.primaryForeground : theme.secondaryForeground }]}>{catalogLabel(level)}</Text></Pressable>)}</View>
            {!coachingReveal.docked && coachingNotice}
            <ActionsWithDock reveal={coachingReveal} notice={coachingNotice} style={styles.formFields}>
            <Button
              label={t(busy || coaching.pending === 'sending' ? 'Saving…' : coachingUncertain ? 'Save again' : 'Save coaching entry')}
              disabled={busy || coaching.pending === 'sending' || summary.trim().length < COACHING_SUMMARY_MIN}
              disabledReason={!busy && !coachingLocked ? t('Use at least {count} characters for the summary.', { count: COACHING_SUMMARY_MIN }) : undefined}
              onPress={() => { void saveCoaching(); }}
            />
            <Button label={t('Cancel')} variant="quiet" disabled={busy || coaching.pending === 'sending'} disabledReason={t('Wait for the current action to finish.')} onPress={cancelCoaching} />
            </ActionsWithDock>
          </View> : null}
          {coachingFound?.chapter === chapter.chapterId ? <View ref={coachingFoundLine} collapsable={false}><Body>{coachingFound.text}</Body></View> : null}
          {chapter.coaching.map((note) => <View key={note.id} style={[styles.coachingNote, { borderColor: theme.border }]}><StatusPill label={catalogLabel(note.attentionLevel)} tone={toneFrom(COACHING_ATTENTION_TONES, note.attentionLevel)} /><Body>{note.summary}</Body>{note.nextAction ? <Body muted>{t('Next: {action}', { action: note.nextAction })}</Body> : null}<Body muted>{note.authorName ? `${note.authorName} · ` : ''}{groupMoment(note.createdAt, viewerZone, locale, regionalFormats) ?? t('time unavailable')}</Body></View>)}
        </Card>
        {/* The score the desk is opened for comes first; the settlements are the selected chapter's, so they follow its card. */}
        </Fragment>
      ))}
      {homeChapterFirst ? <StewardGroupDirectory /> : null}
      {/* #14680 part (a): the website's President overview ends with its Union Ground resources card (#14560). */}
    </Screen>
  );
}

const MemberCaseFiling = lazy(async () => ({ default: (await import('./MemberCaseFiling')).MemberCaseFiling }));

const memberCaseHistoryCopy = {
  en: { load: 'Load older issues', failed: 'Older issues could not be loaded.', refused: 'This session cannot read older issues.' },
  es: { load: 'Cargar asuntos anteriores', failed: 'No se pudieron cargar los asuntos anteriores.', refused: 'Esta sesión no puede consultar los asuntos anteriores.' },
};

type MemberCaseHistoryState = MemberCaseHistoryPage & {
  source: string;
  state: 'loading' | 'ready' | 'error' | 'refused';
};

function CasesFeature({ organizationLabel, writer, requested, onRequested }: { organizationLabel?: string; writer: ReturnType<typeof useBusinessWriter>; requested?: boolean; onRequested?: () => void }) {
  const { catalogLabel, language, t } = useNativeUi();
  const caseTypes = useOrganizationCaseTypes(useApp());
  const router = useRouter();
  const theme = useTheme();
  const {
    dashboard, refresh, refreshMyCases, refreshing, mode, session,
    sessionRestricted, sessionRestrictionPending, locked, assuranceUnavailable, privacyCovered, captureAccountSessionGuard,
  } = useApp();
  const recent = dashboard?.cases;
  // An equivalent dashboard reload keeps the paging boundary. Changes to
  // the recent rows start a new read so earlier snapshots cannot overlap it.
  const source = useMemo(() => JSON.stringify(recent?.map(({ id, updatedAt }) => [id, updatedAt])), [recent]);
  const [history, setHistory] = useState<MemberCaseHistoryState | null>(null);
  const request = useRef<MemberCaseHistoryState | null>(null);
  const currentHistory = history?.source === source ? history : null;
  useLayoutEffect(() => {
    if (history?.state !== 'loading') request.current = null;
  }, [history]);
  const oldestRecent = recent && recent.length >= MAX_DASHBOARD_CASES ? recent.at(-1) : null;
  const cursor = currentHistory ? currentHistory.earlierCursor : oldestRecent;
  const canReadHistory = mode === 'authenticated' && session?.user.id === dashboard?.member.id
    && !sessionRestricted && !sessionRestrictionPending && !locked && !assuranceUnavailable && !privacyCovered;
  const copy = memberCaseHistoryCopy[language];

  async function loadOlder() {
    if (!canReadHistory || !source || !cursor || !session || request.current?.source === source) return;
    const userID = session.user.id;
    const ownsSession = captureAccountSessionGuard(userID);
    if (!ownsSession()) return;
    const boundary = { id: cursor.id, updatedAt: cursor.updatedAt };
    const pending: MemberCaseHistoryState = {
      source, cases: currentHistory?.cases ?? [], earlierCursor: boundary, state: 'loading',
    };
    request.current = pending;
    setHistory(pending);
    const ownsRequest = () => request.current === pending && ownsSession();
    try {
      const page = await withReadDeadline(loadEarlierMemberCases(userID, boundary));
      if (ownsRequest()) {
        const rows = new Map([...pending.cases, ...page.cases].map(item => [item.id, item]));
        setHistory({ source, cases: [...rows.values()], earlierCursor: page.earlierCursor, state: 'ready' });
      }
    } catch (error) {
      if (ownsRequest()) {
        // A scope refusal invalidates copies of earlier rows. Transport
        // errors keep those rows in place so the same page can be retried.
        const refused = isReadRefusal(error);
        const earliest = oldestRecent ? { id: oldestRecent.id, updatedAt: oldestRecent.updatedAt } : null;
        setHistory({
          ...pending, cases: refused ? [] : pending.cases, earlierCursor: refused ? earliest : boundary, state: refused ? 'refused' : 'error',
        });
      }
    }
  }

  const recentIDs = new Set(recent?.map(({ id }) => id));
  const older = canReadHistory ? currentHistory?.cases.filter(({ id }) => !recentIDs.has(id)) : undefined;
  const listed = [...(recent ?? []), ...(older ?? [])];
  const now = useZoneCalendarDay(listed.flatMap(caseDeadlineZones));
  const cases = casesByDeadline(listed, now);
  const loadingHistory = currentHistory?.state === 'loading';

  async function retryStepNames() {
    const ids = older?.filter(item => item.stepNameUnavailable).map(item => item.id) ?? [];
    if (!currentHistory || !session || !ids.length) {
      await refresh('user-refresh');
      return;
    }
    if (request.current?.source === currentHistory.source) return;
    const userID = session.user.id;
    const ownsSession = captureAccountSessionGuard(userID);
    if (!ownsSession()) return;
    const pending: MemberCaseHistoryState = { ...currentHistory, state: 'loading' };
    request.current = pending;
    setHistory(pending);
    const ownsRequest = () => request.current === pending && ownsSession();
    let reloaded: MemberCase[];
    try {
      [reloaded] = await Promise.all([
        withReadDeadline(refreshMemberCaseProjections(userID, ids)),
        refresh('user-refresh'),
      ]);
    } catch (error) {
      if (ownsRequest()) {
        setHistory(isReadRefusal(error)
          ? { ...currentHistory, cases: [], earlierCursor: oldestRecent ?? null, state: 'refused' }
          : { ...currentHistory });
      }
      return;
    }
    if (!ownsRequest()) return;
    const requested = new Set(ids);
    const refreshed = new Map(reloaded.map(item => [item.id, item]));
    const updatedCases = currentHistory.cases.flatMap(item => {
      if (!requested.has(item.id)) return [item];
      const updated = refreshed.get(item.id);
      return updated ? [updated] : [];
    });
    setHistory({ ...currentHistory, cases: updatedCases });
  }

  return (
    <Screen>
      <Heading>{organizationLabel ?? catalogLabel('My issues')}</Heading>
      <Body muted>{t('The issues and issue files you can open.')}</Body>
      <ShutOffCaseIntakeCard />
      <Suspense fallback={null}><MemberCaseFiling writer={writer} onRefresh={refreshMyCases} requested={requested} onRequested={onRequested}
        onOpenCase={(caseId) => router.push(`/issue/${caseId}`)} /></Suspense>
      <CaseStepNamesNotice cases={cases} language={language} busy={refreshing || loadingHistory} onRetry={retryStepNames} />
      {cases.length === 0 ? <StateMessage title={t('No issues')} body={t('Active issues will appear here.')} /> : (() => {
        const { open, closed } = openCasesFirst(cases);
        const row = (item: (typeof cases)[number]) => {
          const due = caseDueLine(item, now, language);
          const labels = memberCaseLabels(item, catalogLabel, { catalog: caseTypes, language });
          const line = `${labels.type} · ${labels.step}${due ? ` · ${due}` : ''}`;
          const status = caseListStatus(item, now);
          return (
            <CaseRowPressable key={item.id} reference={item.reference} visible={[t(status.key), item.title, line]} onPress={() => { void haptics.select(); router.push(`/issue/${item.id}`); }}>
              {({ pressed }) => (
                <Card style={{ opacity: pressed ? 0.82 : 1 }}>
                  <CaseRowOpens>
                    <View style={styles.caseRowTop}>
                      <Text style={[styles.eyebrow, styles.caseRowReference, { color: theme.primary }]}>{item.reference}</Text>
                      <StatusPill label={t(status.key)} tone={status.tone} />
                    </View>
                    <Heading level={3}>{item.title}</Heading>
                    <Body muted>{line}</Body>
                  </CaseRowOpens>
                </Card>
              )}
            </CaseRowPressable>
          );
        };
        return <>
          {open.map(row)}
          {closed.length ? <Heading level={2}>{t('Closed issues')}</Heading> : null}
          {closed.map(row)}
        </>;
      })()}
      {canReadHistory && currentHistory?.state === 'error' ? <Notice>{copy.failed}</Notice> : null}
      {canReadHistory && currentHistory?.state === 'refused' ? <Notice>{copy.refused}</Notice> : null}
      {canReadHistory && cursor ? (
        <Button label={copy.load} variant="secondary" busy={loadingHistory} onPress={() => void loadOlder()} />
      ) : null}
    </Screen>
  );
}

function ChaptersFeature({ chapterLabel, chaptersLabel }: { chapterLabel?: string; chaptersLabel?: string }) {
  const { catalogLabel, language, t } = useNativeUi();
  const { chapterMemberships } = useApp();
  const theme = useTheme();
  const chapterText = (text: string) => language === 'en' ? nativeChapterText(text, chapterLabel, language, chaptersLabel) : text;
  return (
    <Screen>
      <Heading>{chapterText(catalogLabel('Campaigns'))}</Heading>
      <Body muted>{chapterText(t('Campaigns connected to your membership.'))}</Body>
      {chapterMemberships.length === 0 ? (
        <StateMessage title={chapterText(t('No campaign memberships yet'))} body={chapterText(t('A campaign Admin can add your first campaign membership.'))} />
      ) : chapterMemberships.map((entry) => (
        <Card key={entry.chapterID}>
          <View style={styles.workChipRow}>
            <Heading level={3}>{entry.name}</Heading>
            {/* The current chapter is a check in the arrow
                column, not a word pill; a screen reader still hears "current
                chapter". */}
            {entry.selected ? (
              <View accessible accessibilityLabel={chapterText(t('Current campaign'))}>
                <Ionicons name="checkmark" size={16} color={theme.statusOk} />
              </View>
            ) : null}
          </View>
          {entry.region ? <Body muted>{entry.region}</Body> : null}
          <Body muted>{[...chapterMembershipRoleLabels(entry).map((role) => chapterText(catalogLabel(role))), ...chapterOfficeLabels(entry, language)].join(' · ') || t('Worker')}</Body>
        </Card>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  formFields: { gap: spacing.md },
  eyebrow: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  caseRowTop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  caseRowReference: { flexShrink: 1 },
  fieldLabel: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, lineHeight: 22 },
  multiline: { minHeight: 120, textAlignVertical: 'top' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  // A pill on one line; on three lines the corners stay this size, clear of the words.
  chip: { minHeight: minimumTouchTarget, borderRadius: minimumTouchTarget / 2, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, justifyContent: 'center' },
  chipText: { fontSize: 14, lineHeight: 18, ...typeface.controlStrong },
  workChipRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, justifyContent: 'space-between' },
  liveStatus: { borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 4 },
  liveStatusText: { fontSize: 11, lineHeight: 15, ...typeface.controlStrong, textTransform: 'capitalize' },
  optionStack: { gap: spacing.sm },
  optionRow: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  optionDot: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  optionDotFill: { width: 10, height: 10, borderRadius: 5 },
  optionBox: { width: 20, height: 20, borderRadius: 4, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  optionCheck: { fontSize: 13, lineHeight: 16, ...typeface.controlStrong },
  optionLabel: { flex: 1, fontSize: 16, lineHeight: 22, ...typeface.controlStrong },
  buttonPair: { gap: spacing.sm },
  timelineRow: { minHeight: 58, flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  timelineDot: { width: 10, height: 10, borderRadius: 5, marginTop: 5 },
  timelineLine: { position: 'absolute', left: -17, top: 23, bottom: -15, width: StyleSheet.hairlineWidth },
  timelineAction: { fontSize: 14, lineHeight: 19, ...typeface.controlStrong, textTransform: 'capitalize' },
  healthScore: { fontSize: 44, lineHeight: 48, ...typeface.controlStrong, letterSpacing: -2 },
  healthPortfolioRows: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.lg, overflow: 'hidden' },
  // Beside a name with less than its room (rowNameRoom), the score and band take the next line.
  healthPortfolioRow: { minHeight: minimumTouchTarget, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  healthPortfolioName: { flex: 1, maxWidth: '100%', fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  healthPortfolioEnd: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1 },
  healthPortfolioScore: { fontSize: 17, lineHeight: 22, ...typeface.controlStrong, fontVariant: ['tabular-nums'] },
  // Gives way at the largest text, or the arrow stood outside the card.
  healthPortfolioBand: { flexShrink: 1, fontSize: 13, lineHeight: 18, ...typeface.control },
  healthSummaryRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: spacing.sm, rowGap: spacing.xs },
  healthSummaryTitle: { flexShrink: 1 },
  // The measure name keeps its natural width (never a fixed column that breaks
  // it inside a word); the meter moves below it when both do not fit. Record #12818, ios-advisor-235, ios-vp-167:
  // the label sits above its meter with the value at the right of the label
  // line, and the meter takes the full width.
  driverRow: { gap: 4 },
  driverHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.sm },
  // As written in the catalogue: capitalizing each word drew "Apoyo Para Delegados/As".
  driverLabel: { flex: 1, fontSize: 12, lineHeight: 16, ...typeface.control },
  driverTrack: { height: 8, borderRadius: radii.pill, overflow: 'hidden' },
  driverFill: { height: '100%', borderRadius: radii.pill },
  driverValue: { minWidth: 28, fontSize: 12, lineHeight: 16, ...typeface.controlStrong, textAlign: 'right', fontVariant: ['tabular-nums'] },
  healthDriverInputRow: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  healthDriverInputLabel: { flex: 1, fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  healthDriverInput: { width: 96, minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16, lineHeight: 22, textAlign: 'right', fontVariant: ['tabular-nums'] },
  sparkRow: { minHeight: 108, flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xs, paddingTop: spacing.md },
  // Every point spans the row's height, so VoiceOver reads the months left to right (it orders by each frame's top).
  sparkPoint: { flex: 1, minWidth: 0, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.xs },
  sparkRange: { marginTop: spacing.xs, marginBottom: spacing.md },
  sparkBar: { width: '70%', maxWidth: 18, borderTopLeftRadius: 5, borderTopRightRadius: 5 },
  sparkValue: { fontSize: 11, lineHeight: 15, ...typeface.controlStrong, fontVariant: ['tabular-nums'] },
  sparkDate: { fontSize: 11, lineHeight: 15, ...typeface.controlStrong },
  coachingNote: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.md, gap: 3 },
  coachingForm: { gap: spacing.sm },
});
