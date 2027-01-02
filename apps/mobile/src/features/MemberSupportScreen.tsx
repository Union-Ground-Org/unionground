import { useFittedChips } from '../components/useFittedChips';
import { storedEditText } from '../lib/storedEditText';
import { ReasonedPressable } from '../components/ReasonedPressable';
import { withReadDeadline } from '../lib/readDeadline';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { KeptWordsLine, SavedWorkWaiting, keptWordsHint } from '../components/SavedWorkCheckFailed';
import { defineRetainedSurface, useRetainedDraft, useSavedWorkFailure, type Held } from '../lib/retainedDraft';
import { useWordsWithChoices, wordsAreWaiting } from '../lib/keptWords';
import { rebaseUntouched, useRebasedRetainedDraft } from '../lib/rebasedRetainedDraft';
import { readRetainedDraft, readSheetWords, resumeDraftChapterSwitch, resumeDraftReadsConfirmed, type RetainedDraftEntry, retainedDraftIsCurrent, retainedDraftKey, retainedDraftScopeIsActive, retireRetainedDraft, settleRetainedDraft, sheetWordsAreHeld, useRetainedDraftKey, writeRetainedDraft, writeSheetWords } from '../lib/resumeDraftHolder';
import { provesNothingSaved } from '../lib/typedTextStore';
import { needsStepUp } from '../lib/sessionRestriction';
import { BUSINESS_SAVED_STALE, checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { nativeChapterText, readableRecordKey, type NativeUiKey, type NativeUiText } from '../lib/nativeUiCopy';
import { notificationPreferencesCopy } from '../lib/notificationPreferences';
import { useNativeUi } from '../lib/useNativeUi';
import { evenChipColumns, longChipColumns } from '../lib/lineBreaks';
import { mobileConfig } from '../lib/config';
import { deviceCalendarDay, parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import * as Crypto from 'expo-crypto';
import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Alert, Linking, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { Text, TextInput } from '../components/Text';
import { LengthCounter } from '../components/LengthCounter';
import { ActionsWithDock, DockedActions } from '../components/KeyboardActionDock';
import { useKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { InSight } from '../components/InSight';

import { Body, Button, Card, Heading, Notice, Screen, StateMessage, StatusPill, StepMark, useOutcomeAnnouncement } from '../components/ui';
import { DateField } from '../components/DateField';
import {
  ACCOMMODATION_TYPES,
  EMERGENCY_SCENARIOS,
  HR_CONTACT_DISPOSITIONS,
  MEMBER_SUPPORT_STAFF_HATS,
  MEMBER_SUPPORT_TABS,
  alertPairKey,
  attemptOf,
  sameAttempt,
  holdsTypedWork,
  canCloseMentorshipPair,
  stewardsNotifiedCount,
  needsAlertReview,
  createMemberSupportAdapter,
  normalizeMemberSupportActor,
  supportCopyAction,
  supportCopyPdf,
  asksForOwnHandoffs,
  canOpenMemberHandoffs,
  canReadMemberSupport,
  handoffListRefused,
} from '../../../../src/features/memberSupport/index.js';
import type { AlertAttempt } from '../../../../src/features/memberSupport/authorization.js';
import { localeFor } from '../../../../src/lib/i18n/format.js';
import { zoneDay } from '../../../../src/lib/zoneTime.js';
import { queueAccessibilityAnnouncement, useAccessibilityAnnouncementQueue } from '../lib/announce';
import { buildNativeActor } from '../lib/mi1Shared';
import { haptics } from '../services/haptics';
import { getSupabaseClient } from '../services/supabase';
import { loadHrDirectory } from '../services/hrDirectory';
import { hrDirectoryValues, type HrDirectoryValues } from '../../../../src/features/memberSupport/hrDirectory.js';
import { formatConjunctionList } from '../lib/paretoChartCopy';
import { changedFields, checkBeforeSave, newerFields, rememberSent, savedEdit, sentFor, startEdit, storedToName, tellNewer, type SentMemory, type SentSaves, type SharedEdit } from '../../../../src/lib/sharedFormEdit.js';
import { bindBusinessApi } from '../services/businessWriters';
import { useBusinessRequests, useBusinessWriter, useBusinessState, useBusinessOperationCache, useBusinessRequestOwner, useBusinessSubjectState, useLoginID } from '../lib/useBusinessWriter';
import { BallotRetaliationGuide } from './BallotRetaliationGuide';
import { NativeOnboardingOversight } from './NativeOnboardingOversight';
import { onboardingStatusLabel } from './onboardingOversightModel';
import { useApp } from '../state/AppProvider';
import { explicitLiveStaffHat } from '../lib/hatFunctions';
import { useMemberChapterLabel } from '../services/memberSwitches';
import { useNativeGroupClock } from '../lib/useNativeGroupClock';
import { StewardAwayCard } from './StewardAwayCard';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { NativeFeatureGuide } from './guideLayers/GuideLayers';
import { StewardAlertResponses } from './StewardAlertResponses';
import { loadStewardAlertWords } from '../services/stewardAlerts';
import { refusedSince, stewardAlertAccess, workspaceRevision } from '../../../../src/features/memberSupport/stewardAlertAccess.js';
import { INCIDENT_NOTES_READERS, INCIDENT_NOTES_RETENTION, NOT_FOR_EMERGENCIES, STEWARD_ALERT_CONFIRMATION } from '../lib/sensitiveInputDisclosure';
import {
  canInitiateMemberHandoff,
  type HandoffPerson,
  type MemberHandoff,
  type MemberHandoffStatus,
  type PreviewHandoffDirectoryPerson,
} from './memberSupportHandoffs';
import {
  accommodationDenialFailure,
  ALERT_LIMIT,
  ALERT_EARLIER_OPEN,
  ALERT_EARLIER_RESOLVED,
  ALERT_NOT_ARRIVED,
  ALERT_NOT_CONFIRMED,
  ALERT_REACHED_NOBODY,
  ALERT_REACHED_NOBODY_KEPT_NEWER,
  ALERT_SENT_UNSHOWN,
  EMERGENCY_RESOLVE_ERRORS,
  failureNotice,
  NothingSaved,
  PAGE_MAY_BE_OLD,
  settleMemberSupportCommit,
  type MemberSupportNotice,
  type MemberSupportNoticeTone,
  type SuccessMessage,
  handoffSendFailure,
} from './memberSupportNotice';
import { createIntentStamp } from '../lib/intentStamp';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import {
  beginSupportCopyPick,
  discardSupportCopyHandoff,
  failPendingSupportCopy,
  failSupportCopyPick,
  pickSupportCopyFolder,
  settleSupportCopyPick,
  shareSupportPdf,
  subscribeSupportCopyHandoff,
  supportCopyHandoff,
  takeSupportCopyHandoff,
  writeSupportPdfToFolder,
  type SupportCopyFolder,
} from '../services/memberSupportCopy';

import { typeface } from '../theme/typeface';
import { useStepUpText } from '../lib/stepUpText';
import { isBlankWork, READ_FIRST_MS, SLOW_READ_MS, firstWithin, holdsLines, withSavedBelow, type RightsWork } from './memberSupportUnreadPage';
import { newsToPages, subscribePages, tellPages } from './memberSupportPages';
import { decideRightsText, knowsStored, sameWork, sentNew, writtenOver, type RightsTrack } from './memberSupportNewerNotes';
type KeptRightsWork = RightsWork & { extra?: string[] };
// An alert without an answer yet. `blind`: it was sent before anything of the page was read.
type LostAlert = { before: AlertAttempt | null; sent: number; newerKept?: boolean; blind?: boolean };
type RightsTracker = {
  lastAlert: Record<string, RightsWork>;
  /** What went with an alert the server confirmed. `on`: the page as it was read before it.
      `newest`: nothing was sent after it, so it stays readable when an older save lands over it. */
  wentAlong: Record<string, { work: RightsWork; on: unknown; newest: boolean }>;
  /** The situations already decided for each page as it was read. */
  decided: WeakMap<object, Set<string>>;
};
const emergencyChecklistSurface = defineRetainedSurface<Held<{ steps: number[]; notes: string }>>('member-support-emergency-checklist');
const emergencyChecklistKeptSurface = defineRetainedSurface<Held<KeptRightsWork | null>>('member-support-emergency-checklist-kept');
// Words the member did not go on with, readable until closed. Never offered as newer.
const emergencyChecklistLeftSurface = defineRetainedSurface<Held<{ words: string[]; cut?: string }>>('member-support-emergency-checklist-left');
// What the words of the form were typed over, and what went out from here since.
const emergencyChecklistTrackSurface = defineRetainedSurface<RightsTrack>('member-support-emergency-checklist-track');
const accommodationRequestSurface = defineRetainedSurface<Held<{ requestType: string; description: string }>>('member-support-accommodation-request');
const accommodationDecisionSurface = defineRetainedSurface<Held<{ note: string | null }>>('member-support-accommodation-decision');
type HrContactDraft = { purpose: string; note: string; followUpOn: string; channel: string; disposition: string; memberUserId: string };
const hrContactSurface = defineRetainedSurface<Held<HrContactDraft>>('member-support-hr-contact');
type HrDirectoryDraft = { name: string; title: string; department: string; notes: string; email: string; phone: string; hours: string };
const hrDirectorySurface = defineRetainedSurface<Held<HrDirectoryDraft>>('member-support-hr-directory');
const onboardingStepSurface = defineRetainedSurface<Held<{ title: string; description: string; position: string | null }>>('member-support-onboarding-step');
const mentorshipGoalSurface = defineRetainedSurface<Held<{ text: string }>>('member-support-mentorship-goal');
const mentorshipNoteSurface = defineRetainedSurface<Held<{ text: string }>>('member-support-mentorship-note');
const mentorshipOutcomeSurface = defineRetainedSurface<Held<{ text: string }>>('member-support-mentorship-outcome');
const handoffNoteSurface = defineRetainedSurface<Held<{ note: string }>>('member-support-handoff-note');
// Each form below marks the words it sends. The mark stays after a yes and after
// a lost answer, so leaving the page ends those words, also while the page is
// still being read again; only a refusal that proves nothing was saved lifts it.
const EMPTY_ACCOMMODATION_REQUEST = { requestType: 'schedule', description: '' };
const EMPTY_ACCOMMODATION_DECISION = { note: null as string | null };
const EMPTY_HR_CONTACT: HrContactDraft = { purpose: '', note: '', followUpOn: '', channel: 'email', disposition: 'planned', memberUserId: '' };
const HR_CONTACT_WORDS: readonly (keyof HrContactDraft)[] = ['purpose', 'note', 'followUpOn'];
const EMPTY_ONBOARDING_STEP = { title: '', description: '', position: null as string | null };
const EMPTY_SUPPORT_TEXT = { text: '' };
const EMPTY_HANDOFF_NOTE = { note: '' };
const NOTHING_SAVED: RightsWork = { notes: '', completedSteps: [] };
const NOTHING_LEFT: { words: string[]; cut?: string } = { words: [] };

type TabID = 'rights' | 'accommodations' | 'hr' | 'onboarding' | 'mentorship' | 'handoffs';
type SavePlacement = 'contact' | 'hr-directory' | 'onboarding-step' | 'handoff-member' | 'handoff-steward' | 'handoff-send' | 'accommodation-submit'
  | `checklist:${string}` | `alert:${string}` | `resolve:${string}` | `accommodation:${string}` | `mentorship:${string}:${'goal' | 'note' | 'outcome'}`;
type HandoffStatus = MemberHandoffStatus;
type Handoff = MemberHandoff;
type HandoffPage = {
  items: Handoff[];
  nextCursor: { createdAt: string; id: string } | null;
  loadError?: boolean;
};
type SupportMetric = 'accommodations' | 'emergencyAlerts' | 'hrContacts';
type Workspace = {
  refusal?: string;
  configurationStaff: boolean;
  handoffParty?: boolean;
  supportAccess: { mode: 'member' | 'steward' | 'totals'; hasCoveringSteward: boolean | null };
  supportSummary: ({ floor: number } & Record<SupportMetric, number | null>) | null;
  hrTargets: string[];
  state: string;
  viewerUserId: string | null;
  organizationId?: string;
  /** Stands for this one reading of the page: what is changed on the page later keeps it. */
  reading?: object;
  memberCopyAvailable?: boolean;
  memberUserId?: string;
  organizationName?: string;
  memberDisplayName?: string;
  staff: boolean;
  emergencyChecklists: Array<{ id: string; attemptId?: string | null; memberUserId?: string | null; memberLabel?: string; scenario: string; status: string; completedSteps: number[]; notes: string; updatedAt?: string | null; alertedAt: string | null; stewardsNotified?: number | null }>;
  accommodations: Array<{ id: string; memberUserId: string | null; memberLabel: string; canReview?: boolean; requestType: string; description: string; status: string; staffNote: string; submittedAt: string | null; updatedAt?: string | null }>;
  accommodationSummary: { open: number | null };
  hrDirectory: { name: string; title: string; department: string; email: string; phone: string; hours: string; notes: string } | null;
  hrDirectoryHidden?: boolean;
  hrContacts: Array<{ id: string; memberUserId?: string | null; writtenByMe?: boolean; memberLabel: string; channel: string; purpose: string; disposition: string; note: string; occurredAt: string | null; followUpOn: string | null }>;
  onboardingProgram: Array<{ id: string; title: string; description: string; position: number; active: boolean }>;
  onboardingPlan: { id: string; status: string; completedStepIds: string[] } | null;
  onboardingRoster: Array<{ id: string; memberUserId: string; memberLabel: string; status: string; completedStepIds: string[] }>;
  mentorshipPairs: Array<{
    id: string; menteeUserId?: string | null; mentorLabel: string; menteeLabel: string; status: string; startedOn: string | null; outcome: string;
    goals: Array<{ id: string; title: string; completed: boolean }>;
    notes: Array<{ id: string; authorLabel: string; body: string; createdAt: string | null }>;
  }>;
  mentorshipDirectory: PreviewHandoffDirectoryPerson[];
  handoffs: HandoffPage;
};

type Checklist = Workspace['emergencyChecklists'][number];
// Record 16551: one checklist holds one alert after another. This names the one on screen.
type AlertPair = Pick<Checklist, 'id' | 'attemptId' | 'alertedAt'>;
type AnsweredAlerts = { confirmed: ReadonlySet<string>; changed: ReadonlySet<string> };
const ownChecklist = (workspace: Workspace, scenario: string): Checklist | undefined => workspace.emergencyChecklists.find((entry) => entry.scenario === scenario
  && (!entry.memberUserId || entry.memberUserId === workspace.viewerUserId));
const reachedNobody = (entry: Checklist | undefined) => entry?.status === 'alerted' && entry.stewardsNotified === 0;

const accommodationTypes: Readonly<Record<string, NativeUiKey>> = {
  schedule: 'Schedule',
  equipment: 'Equipment',
  workspace: 'Workspace',
  leave: 'Leave',
  communication: 'Communication',
  remote_work: 'Remote work',
  other: 'Other',
};

const hrChannels: Readonly<Record<string, NativeUiKey>> = {
  email: 'Email',
  phone: 'Phone',
  meeting: 'Meeting',
  letter: 'Letter',
  portal: 'Portal',
  other: 'Other',
};

const hrDispositions: Readonly<Record<string, NativeUiKey>> = {
  planned: 'Planned',
  attempted: 'Attempted',
  reached: 'Reached',
  follow_up_due: 'Follow-up due',
  resolved: 'Resolved',
};

function choiceLabel(labels: Readonly<Record<string, NativeUiKey>>, value: string, t: NativeUiText): string {
  return Object.hasOwn(labels, value) ? t(labels[value]!) : readableRecordKey(value);
}

// Keep each choice independently focusable. Android does not consistently speak
// the non-focusable radiogroup parent's role, so include context on each radio.
function radioChoiceLabel(group: string, option: string, index: number, count: number, t?: NativeUiText): string | undefined {
  if (Platform.OS !== 'android') return undefined;
  return t?.('{group}, {option}, {position} of {count}', { group, option, position: index + 1, count })
    ?? `${group}, ${option}, ${index + 1} of ${count}`;
}

// Record 15783: the app's role lists hold only the chosen role. Somebody who
// also holds an organization Member support role finds the handoffs, their own
// included, under that one, so the Steward hat has no Handoffs tab for them,
// as on the website.
type WorkspaceActor = ReturnType<typeof normalizeMemberSupportActor> & { handoffsUnderAnotherRole: boolean };

async function loadWorkspace(
  adapter: ReturnType<typeof createMemberSupportAdapter>,
  actor: WorkspaceActor,
  { confirmed, changed }: AnsweredAlerts,
): Promise<Workspace & { actor: unknown; revision: number | null }> {
  // Record 16562: the adapter writes a refusal down for every screen of this
  // reader. The page keeps under which revision of their access it was read.
  const startedAt = stewardAlertAccess(getSupabaseClient(), actor).verdict().revision;
  const answer = await withReadDeadline(adapter.load(actor)) as Workspace;
  const next = { ...answer, reading: {}, revision: workspaceRevision(actor, answer, startedAt) };
  if (next.state === 'ready') {
    // Record 16551: an older copy of the page does not reopen what was resolved
    // here. Nor does it offer again the alert the server said a newer one
    // replaced, or prove that nobody waits: it is a page that did not load.
    next.emergencyChecklists = next.emergencyChecklists.map((row) => row.status === 'alerted' && confirmed.has(alertPairKey(row)) ? { ...row, status: 'resolved' } : row);
    if (next.emergencyChecklists.some((row) => row.status === 'alerted' && changed.has(alertPairKey(row)))) {
      return { ...next, actor, state: 'error', emergencyChecklists: [], handoffs: { items: [], nextCursor: null } };
    }
  }
  if (next.state === 'ready' && next.configurationStaff) {
    try {
      return { ...next, actor, handoffs: await withReadDeadline(adapter.listHandoffs(actor)) as HandoffPage };
    } catch {
      return { ...next, actor, handoffs: { items: [], nextCursor: null, loadError: true } };
    }
  }
  if (next.state === 'ready' && !actor.handoffsUnderAnotherRole && asksForOwnHandoffs(next)) {
    try {
      return { ...next, actor, handoffParty: true, handoffs: await withReadDeadline(adapter.listHandoffs(actor)) as HandoffPage };
    } catch (error) {
      return { ...next, actor, handoffParty: !handoffListRefused(error), handoffs: { items: [], nextCursor: null, loadError: true } };
    }
  }
  return { ...next, actor, handoffs: { items: [], nextCursor: null } };
}

// Record 16562: what stands in for a page read before access was refused. It
// holds the reason and nothing that was read.
function refusedWorkspace(reason: { state: string; refusal?: string } | null, actor: unknown): Awaited<ReturnType<typeof loadWorkspace>> {
  return {
    state: 'unauthorized', ...reason, actor, revision: null, staff: false, configurationStaff: false, viewerUserId: null,
    supportAccess: { mode: 'member', hasCoveringSteward: null }, supportSummary: null, hrTargets: [], emergencyChecklists: [],
    accommodations: [], accommodationSummary: { open: null }, hrDirectory: null, hrContacts: [], onboardingProgram: [], onboardingPlan: null,
    onboardingRoster: [], mentorshipPairs: [], mentorshipDirectory: [], handoffs: { items: [], nextCursor: null },
  };
}

export function resolveMemberSupportHat(
  mode: string,
  previewHat: string | null,
  authorizedRoles: readonly string[],
  organizationRoles: readonly string[],
): string {
  const staffHats = MEMBER_SUPPORT_STAFF_HATS as readonly string[];
  // The demo takes the hat the switcher shows; a live session takes its grant.
  if (mode === 'preview') {
    return previewHat && previewHat !== 'member'
      && staffHats.includes(previewHat) && authorizedRoles.includes(previewHat)
      ? previewHat
      : 'member';
  }
  // AppProvider narrows both scopes on a choice. Resolve ambiguity before
  // checking scope: an unchosen campaign + organization role is still Worker.
  const selected = explicitLiveStaffHat(authorizedRoles.filter((role) => staffHats.includes(role)));
  return selected && (selected === 'steward' || organizationRoles.includes(selected)) ? selected : 'member';
}

// REQ-UG-HOME-NUDGES-20261001: the Home onboarding nudge opens the
// checklist directly (/feature/member-support?source=onboarding).
// The fictional preview's read-only workspace: every person, plan and record
// below is invented and never leaves the device.
const previewWorkspace: Workspace = {
  state: 'ready',
  viewerUserId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
  staff: false,
  configurationStaff: false,
  supportAccess: { mode: 'member', hasCoveringSteward: null },
  supportSummary: null,
  hrTargets: [],
  emergencyChecklists: [{ id: 'preview-emergency', scenario: 'disciplinary_meeting', status: 'draft', completedSteps: [0], notes: '', alertedAt: null }],
  accommodations: [
    { id: 'preview-accommodation-2025', memberUserId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01', memberLabel: 'Sam Okafor', requestType: 'schedule', description: 'Adjusted start time for a recurring one-on-one.', status: 'approved', staffNote: 'Written schedule confirmed.', submittedAt: '2025-03-18T14:00:00.000Z' },
  ],
  accommodationSummary: { open: 0 },
  hrDirectory: { name: 'People Operations', title: 'Employee relations contact', department: 'Human Resources', email: 'people@example.test', phone: '(555) 014-0188', hours: 'Weekdays, 9 AM–5 PM', notes: 'Use the secure portal for documents.' },
  hrContacts: [
    { id: 'preview-hr-2024', memberLabel: 'Sam Okafor', channel: 'email', purpose: 'Confirm leave paperwork receipt', disposition: 'resolved', note: 'Receipt confirmed in writing.', occurredAt: '2024-11-07T15:30:00.000Z', followUpOn: null },
  ],
  onboardingProgram: [
    { id: 'preview-onboard-1', title: 'Meet your committee', description: 'Review contacts and how to ask for help.', position: 1, active: true },
    { id: 'preview-onboard-2', title: 'Learn core rights', description: 'Complete the workplace-rights introduction.', position: 2, active: true },
    { id: 'preview-onboard-3', title: 'Choose communication preferences', description: 'Set the channels you want the committee to use.', position: 3, active: true },
  ],
  onboardingPlan: { id: 'preview-plan-2024', status: 'completed', completedStepIds: ['preview-onboard-1', 'preview-onboard-2', 'preview-onboard-3'] },
  onboardingRoster: [
    { id: 'preview-plan-2024', memberUserId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01', memberLabel: 'Sam Okafor', status: 'completed', completedStepIds: ['preview-onboard-1', 'preview-onboard-2', 'preview-onboard-3'] },
    { id: 'preview-plan-2026', memberUserId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02', memberLabel: 'Maya Chen', status: 'in_progress', completedStepIds: ['preview-onboard-1'] },
  ],
  mentorshipPairs: [{
    id: 'preview-mentorship-2026', mentorLabel: 'Jordan Lee', menteeLabel: 'Sam Okafor', status: 'active', startedOn: '2026-02-03', outcome: '',
    goals: [{ id: 'preview-goal-1', title: 'Shadow a worker intake', completed: true }, { id: 'preview-goal-2', title: 'Lead a follow-up conversation', completed: false }],
    notes: [{ id: 'preview-note-1', authorLabel: 'Jordan Lee', body: 'Reviewed the next shadowing opportunity and agreed on a debrief.', createdAt: '2026-08-12T17:00:00.000Z' }],
  }],
  mentorshipDirectory: [
    { userId: 'a1111111-1111-4111-8111-111111111111', label: 'Sam Okafor', chapterId: 'wor', roles: ['steward'], switchablePreviewHat: true },
    { userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02', label: 'Maya Chen', chapterId: 'wor', roles: [] },
    { userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03', label: 'Jordan Lee', chapterId: 'wor', roles: ['steward'] },
  ],
  handoffs: {
    items: [
      {
        id: 'preview-handoff-2026', memberId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02', memberName: 'Maya Chen',
        initiatedBy: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03',
        fromStewardId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03',
        fromStewardName: 'Jordan Lee', toStewardName: 'Sam Okafor', direction: 'incoming', status: 'pending',
        toStewardId: 'a1111111-1111-4111-8111-111111111111',
        note: 'Confirm the next worker check-in and acknowledge responsibility.', canAcknowledge: true,
        canDecline: true, canCancel: false, createdAt: '2026-08-19T14:30:00.000Z',
      },
      {
        id: 'preview-handoff-2025', memberId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01', memberName: 'Sam Okafor',
        initiatedBy: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02',
        fromStewardId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02',
        fromStewardName: 'Maya Chen', toStewardName: 'Jordan Lee', direction: 'overseen', status: 'acknowledged',
        toStewardId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03',
        note: 'Completed after the receiving committee member confirmed the transition.', canAcknowledge: false,
        canDecline: false, canCancel: false, createdAt: '2025-10-09T16:00:00.000Z',
      },
    ],
    nextCursor: null,
  },
};

export function MemberSupportScreen({ initialTab, openAlert }: { initialTab?: 'onboarding' | 'accommodations'; openAlert?: string } = {}) {
  const { catalogLabel, language, regionalFormats, t } = useNativeUi();
  const { viewerZone, formatMoment } = useNativeGroupClock();
  const historyDay = (value: string | null) => deviceCalendarDay(
    zoneDay(parseDatabaseTimestamp(value), viewerZone), localeFor(language), { dateOnly: true, regionalFormats },
  );
  const sessionWriter = useBusinessWriter();
  const theme = useTheme();
  const app = useApp();
  const { mode, dashboard, previewHat, sampleHat, authorizedRoles, chapterMemberships, organizationID, organizationRoles, chapterRoles } = app;
  const selectedMembership = chapterMemberships.find((entry) => entry.selected) ?? null;
  const chapterID = selectedMembership?.chapterID ?? dashboard?.member.chapterID ?? null;
  const selectedHat = sampleHat === 'member' ? 'member' : resolveMemberSupportHat(mode, previewHat, authorizedRoles, organizationRoles);
  const supportDraftScope = JSON.stringify([chapterID, selectedHat]);
  // Said once for all forms of the page: each leaves its fields out meanwhile,
  // because words typed then could not be kept.
  const savedWorkFailure = useSavedWorkFailure('organization');
  // Provider refreshes can recreate equivalent role arrays and membership
  // objects. Reload only when their authorization values actually change.
  const actorKey = JSON.stringify(buildNativeActor({
    userId: dashboard?.member.id ?? null,
    organizationId: organizationID,
    chapterId: chapterID,
    roles: authorizedRoles,
    organizationRoles,
    chapterRoles,
    selectedHat,
    authenticated: mode === 'authenticated',
    mfaSatisfied: mode === 'authenticated',
  }));
  // Switching to Member can leave the account and every held role unchanged.
  // A late steward save must not refresh or replace that Member workspace.
  const requests = useBusinessRequests(sessionWriter, selectedHat);
  const staffHats: readonly string[] = MEMBER_SUPPORT_STAFF_HATS;
  const handoffsUnderAnotherRole = !organizationRoles.some((role) => role === selectedHat)
    && (selectedMembership?.organizationRoles ?? []).some((role) => staffHats.includes(role));
  const actor = useMemo<WorkspaceActor>(
    () => ({ ...normalizeMemberSupportActor(JSON.parse(actorKey)), handoffsUnderAnotherRole }),
    [actorKey, handoffsUnderAnotherRole],
  );
  const operationOwner = useBusinessRequestOwner();
  const adapter = useBusinessOperationCache(operationOwner.workspace, () => {
    const client = getSupabaseClient();
    const factory = (bound: typeof client) => createMemberSupportAdapter(bound, { apiOrigin: mobileConfig.portalBaseUrl, randomUUID: Crypto.randomUUID });
    return client ? bindBusinessApi(client, sessionWriter, factory, ['get_member_support_workspace', 'get_member_onboarding_oversight', 'list_member_handoffs_v2', 'search_handoff_members', 'search_handoff_stewards', 'list_member_accommodation_history']) : factory(null);
  });
  const [tab, setTab] = useBusinessDraftState<TabID>(initialTab ?? 'rights');
  // What a member typed comes back in its own tab, so the tab comes back first.
  useStepUpText<TabID>('support-tab', () => (tab === 'handoffs' ? null : tab), setTab);
  // Organization-authored chapter terms come from the member configuration
  // read. This screen's onboarding copy is the separate native gate slice.
  const chapterTerm = useMemberChapterLabel(tab === 'onboarding');
  // A role or chapter can change before the reload effect runs. Never mount
  // the previous reader’s history with the new actor, even for one render.
  const [loaded, setModel] = useBusinessState<Awaited<ReturnType<typeof loadWorkspace>> | null>(null);
  // Record 16562: whatever was read before a refusal is out of date in every
  // render: not after another chapter or role, not after a failed Try again,
  // and not after another screen was let back in. Only a full read brings it back.
  const access = useMemo(() => stewardAlertAccess(getSupabaseClient(), actor), [actor]);
  // Asked before each read again and after each save: a person who is confirmed
  // to be signed out is refused like one the server turned away.
  const writer = useMemo(() => ({
    ...sessionWriter,
    check: async () => {
      const proof = await sessionWriter.check();
      if (proof === 'changed' && sessionWriter.userId) access.begin().refuse({ state: 'unauthorized', refusal: 'sign-in' });
      return proof;
    },
  }), [access, sessionWriter]);
  const verdict = useSyncExternalStore(access.subscribe, access.verdict, access.verdict);
  const model = useMemo(() => loaded?.actor !== actor ? null : refusedSince(verdict, loaded.revision)
    ? refusedWorkspace(verdict.reason, actor) : loaded, [actor, loaded, verdict]);
  const totalsOnly = model?.supportAccess?.mode === 'totals';
  const [workspaceFailed, setWorkspaceFailed] = useBusinessState(false);
  // Record 16060: a page that failed to load, or loads for long, still offers the
  // member's own Emergency rights, so that an alert to a Steward can go out. A
  // refused page does not, and neither does a role that sees totals only.
  const mayAlert = canReadMemberSupport(actor)
    && (selectedHat === 'steward' || !staffHats.includes(selectedHat));
  const readFailed = model === null ? workspaceFailed : model.state === 'error' || model.state === 'unavailable';
  const [unreadFor, setUnreadFor] = useBusinessState<unknown>(null);
  const waitingLong = model === null && !workspaceFailed;
  useEffect(() => {
    if (readFailed) { setUnreadFor(actor); return undefined; }
    if (!waitingLong) return undefined;
    const clock = setTimeout(() => setUnreadFor(actor), SLOW_READ_MS);
    return () => clearTimeout(clock);
  }, [actor, readFailed, setUnreadFor, waitingLong]);
  const unread = mayAlert && (readFailed || (waitingLong && unreadFor === actor));
  const viewerUserId = dashboard?.member.id ?? null;
  const unreadPage = useMemo(() => ({ ...refusedWorkspace({ state: 'ready' }, actor), viewerUserId, unread: true }), [actor, viewerUserId]);
  const rightsPage: (Workspace & { unread?: boolean }) | null = model?.state === 'ready' ? model : unread ? unreadPage : null;
  const [lastResolution, setLastResolution] = useBusinessState<AlertPair | null>(null);
  const reachedAlertRef = useRef<string | undefined>(undefined);
  const soughtAlerts = useRef(false);
  // Record 16040: the open alerts with the member's words, from their own short
  // read. They stand here while the whole workspace loads and when it does not.
  // The short read shows an alert but never proves that there is none. `led`:
  // it was here first, so the list keeps its place when the rest arrives.
  const [alertWords, setAlertWords] = useBusinessState<{ actor: unknown; revision: number | null; rows: Workspace['emergencyChecklists']; led: boolean } | null>(null);
  const [writing, setBusy] = useBusinessState(false);
  const [alerting, setAlerting] = useBusinessState(false);
  // Check my alert waits for no save either: it only reads.
  const [checking, setChecking] = useBusinessState(false);
  const busy = writing || alerting || checking;
  const [checkControl] = useBusinessState(() => ({ current: false }));
  const [control] = useBusinessState(() => ({ current: false }));
  // An alert to a Steward waits for no save, reading or Refresh, so it has a
  // control of its own. `begun` counts them: what was started before one no
  // longer speaks over its answer.
  const [alertControl] = useBusinessState(() => ({ current: false, begun: 0 }));
  const [unconfirmedWrite, setUnconfirmedWrite] = useBusinessSubjectState(JSON.stringify([organizationID, selectedMembership?.chapterID ?? dashboard?.member.chapterID]), false);
  // Held back because of another open page, not of a save from here.
  const [behind, setBehind] = useBusinessState(false);
  useEffect(() => { if (!unconfirmedWrite) setBehind(false); }, [setBehind, unconfirmedWrite]);
  // Alerts resolved from this screen, and alerts the server said were replaced.
  const [answered] = useBusinessState(() => ({ confirmed: new Set<string>(), changed: new Set<string>() }));
  const stillOpen = useCallback((row: AlertPair) => !answered.confirmed.has(alertPairKey(row)) && !answered.changed.has(alertPairKey(row)), [answered]);
  const displayed = useRef<AlertPair[]>([]);
  // The page as it is now. A save that ends judges it by this, not by what was
  // on screen when it began: Try again or the first read can change it meanwhile.
  const pageNow = useRef<Workspace | null>(null);
  const resolvePress = useRef<{ item: AlertPair; overtaken: boolean } | null>(null);
  const [notice, setNotice] = useBusinessDraftState<{ message: string; tone: MemberSupportNoticeTone; alertBy?: string; attempt: number; placement: SavePlacement | null; unread?: boolean }>({ message: '', tone: 'success', attempt: 0, placement: null });
  // Every outcome — the five member panels through commit() and the staff
  // handoff panel through onNotice — lands here. The Android live region below
  // speaks it on TalkBack; iOS has no live-region equivalent, so the same
  // sentence is queued through the shared helper, gated to iOS so TalkBack is
  // not told twice. The attempt counter makes a repeated identical outcome a
  // distinct announcement instead of a silent no-op. A failure carries the
  // error tone and renders through the destructive Notice.
  const publishNotice = useCallback((next: MemberSupportNotice, placement: SavePlacement | null = null) => {
    setNotice((current) => ({ message: next?.message ?? '', tone: next?.tone ?? 'success', alertBy: next?.alertBy, unread: next?.unread, attempt: current.attempt + 1, placement }));
  }, [setNotice]);
  const closeHandoffs = useCallback(() => setModel((current) => current && { ...current, handoffParty: false }), [setModel]);
  const [reload, setReload] = useBusinessDraftState(0);
  // What came of an HR directory save whose answer arrived after an alert was sent:
  // told at its own button, so that it does not take the alert's answer away.
  const [laterTold, setLaterTold] = useBusinessDraftState<MemberSupportNotice | null>(null);
  // Another Member support page can be open over this one. What was sent or read
  // there is not on this page yet: in front again, it reads before it saves anything.
  const inFront = useIsFocused();
  const ownNews = useRef(0);
  const othersNews = useSyncExternalStore(subscribePages, () => newsToPages() - ownNews.current);
  const heardNews = useRef(othersNews);
  const readAgain = useRef<() => void>(() => undefined);
  const tellOthers = useCallback(() => { ownNews.current += 1; tellPages(); }, []);
  useEffect(() => {
    if (!inFront || busy || othersNews === heardNews.current) return;
    heardNews.current = othersNews;
    readAgain.current();
  }, [busy, inFront, othersNews]);
  useEffect(() => { if (model?.state === 'ready') tellOthers(); }, [model, tellOthers]);
  // What the person typed for a situation whose alert left newer saved notes in
  // place (record 16060) lives in the retained-draft holder under organization
  // scope so leaving the screen never loses it until the member chooses.
  const keepTypedWork = useCallback((scenario: string, work: RightsWork) => {
    const key = retainedDraftKey(app, emergencyChecklistKeptSurface, JSON.stringify([supportDraftScope, scenario]), 'organization');
    const earlier = readRetainedDraft(key)?.value.value ?? null;
    return writeRetainedDraft(key, { value: mergeKeptWork(earlier, work), uncertain: false, failed: null, attempt: null, basis: null }) !== null;
  }, [app, supportDraftScope]);
  // Kept words that are stored by now are nothing to choose between any more.
  const dropKeptWork = useCallback((scenario: string, stored: RightsWork) => {
    const key = retainedDraftKey(app, emergencyChecklistKeptSurface, JSON.stringify([supportDraftScope, scenario]), 'organization');
    const kept = readRetainedDraft(key)?.value.value;
    if (kept && !kept.extra?.length && sameWork(kept, stored)) retireRetainedDraft(key);
  }, [app, supportDraftScope]);
  // The alerts of this visit: the newest without an answer, and what went with the last one.
  const [rightsTracker] = useBusinessDraftState<RightsTracker>(() => ({ lastAlert: {}, wentAlong: {}, decided: new WeakMap() }));
  const workspaceReads = useRef(0);
  // The reading that is loading the page: an alert pressed meanwhile takes its answer too.
  const pageReading = useRef<ReturnType<typeof loadWorkspace> | null>(null);
  // Only a reading of this page changes the HR contact and what Call dials (December 30,
  // 2026; record 15526). Every press on Save ends with one, and `contactReading` is the reading
  // it is to replace: while that one is still there, the card says so.
  const [contactBehind, setContactBehind] = useBusinessDraftState(false);
  const [contactReading, setContactReading] = useBusinessDraftState<object | null>(null);
  const directoryMemory = useHrDirectoryMemory();
  const directory: HrDirectoryPage = {
    ...directoryMemory, notRefreshed: !busy && contactReading !== null && contactReading === model?.reading,
    refresh: () => setContactBehind(true),
  };
  // Once nothing else is under way, so that no older reading can end after it.
  const readContact = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!contactBehind || busy) return;
    setContactBehind(false);
    readContact.current();
  }, [busy, contactBehind, setContactBehind]);
  // Alerts without an answer, by situation: the member's own earlier alert, as
  // the page knew it before the first of them, and how many went.
  const [lostAlerts] = useBusinessDraftState(() => new Map<string, LostAlert>());
  const shownNotice = useRef(notice);
  shownNotice.current = notice;
  const tellArrived = useRef<(scenario: string, entry: Checklist | undefined, lost: LostAlert | undefined) => void>(() => undefined);
  const settleLostAlerts = useCallback((next: Workspace) => {
    for (const [scenario, entry] of lostAlerts.entries()) {
      const saved = ownChecklist(next, scenario);
      if (saved?.status === 'alerted' && attemptOf(saved) !== null && !sameAttempt(saved, entry.before)
        && stewardsNotifiedCount(saved.stewardsNotified) !== 0) {
        lostAlerts.delete(scenario);
        // The page shows it now, so it no longer says that it could not.
        // Nor that it is not confirmed: what Check my alert does is done here.
        const { message, placement } = shownNotice.current;
        if (placement !== `alert:${scenario}`) continue;
        if (message === ALERT_SENT_UNSHOWN) publishNotice({ message: entry.newerKept ? ALERT_KEPT_NEWER : ALERT_SENT, tone: 'success' });
        else if (message === ALERT_NOT_CONFIRMED && !alertControl.current) tellArrived.current(scenario, saved, entry);
      }
    }
  }, [alertControl, lostAlerts, publishNotice]);
  // A save that is stored stays saved when the page could not be read after it. That the page
  // may be old is said with it, until the page is read (record 16739).
  const withPageAge = (words: string, unread?: boolean) => unread && unconfirmedWrite ? `${words} ${t(PAGE_MAY_BE_OLD)}` : words;
  // Notices contain app-owned copy. Use the same translation for display and speech.
  const noticeMessage = notice.alertBy
    ? `${t('Your alert was not sent.')} ${t(ALERT_LIMIT, { time: formatMoment(notice.alertBy) ?? t('Date unavailable') })}`
    : withPageAge(catalogLabel(notice.message), notice.unread);
  // Told once by the effect below, wherever its Notice stands.
  const announcedOnce = notice.tone === 'error' && (notice.placement === 'accommodation-submit' || notice.placement === 'hr-directory'
    || notice.placement?.startsWith('alert:') || notice.placement?.startsWith('resolve:'));
  // Only an alert without its answer is looked for. A refused one never went out:
  // an earlier alert found then would be taken for it.
  const checkable = notice.placement?.startsWith('alert:') && (notice.message === ALERT_NOT_CONFIRMED || notice.message === ALERT_EARLIER_OPEN
    || lostAlerts.has(notice.placement.slice('alert:'.length)));
  // Nobody was told: a Refresh does not take that away.
  const refusedAlert = notice.tone === 'error' && notice.placement?.startsWith('alert:') && !checkable ? notice.placement.slice('alert:'.length) : null;
  const outcomeNotice = <Notice key={notice.attempt} announce={!announcedOnce} tone={notice.message === ALERT_SENT_UNSHOWN ? 'good' : 'bad'}>{noticeMessage}</Notice>;
  const errorNotice = noticeMessage && notice.tone === 'error'
    ? checkable ? <View style={styles.revealBlock}>{outcomeNotice}<Button label={t('Check my alert')} variant="secondary" busy={checking || alerting} onPress={() => { void checkAlert(); }} /></View> : outcomeNotice
    : null;
  // A saved HR directory and saved checklist progress are told at their button, and
  // said by the effect below on both phones: TalkBack drops a live region that comes with its words.
  const savedAtButton = notice.tone !== 'error' && (notice.placement === 'hr-directory' || notice.placement?.startsWith('checklist:') === true);
  const told = savedAtButton ? <Body style={{ color: theme.primary }}>{noticeMessage}</Body>
    : <Body style={{ color: theme.primary }}><Text accessibilityLiveRegion="polite">{noticeMessage}</Text></Body>;
  // Only while that form is on the page.
  const toldAtButton = savedAtButton && (notice.placement === 'hr-directory' ? tab === 'hr' && model?.state === 'ready' && model.configurationStaff
    : tab === 'rights' && rightsPage !== null && !totalsOnly);
  const renderSaveFailure = (placement: SavePlacement) => placement === 'hr-directory' && laterTold && notice.placement !== placement
    ? <InSight><Notice tone={laterTold.tone === 'error' ? 'bad' : 'good'}>{withPageAge(catalogLabel(laterTold.message), laterTold.unread)}</Notice></InSight>
    : notice.placement !== placement || !noticeMessage ? null
    : notice.tone === 'error' ? errorNotice : toldAtButton ? <InSight key={notice.attempt} once={notice}>{told}</InSight> : null;
  const handoffsOpen = canOpenMemberHandoffs(model);
  const visibleTabs = MEMBER_SUPPORT_TABS
    .filter((item) => !('staffOnly' in item) || !item.staffOnly || handoffsOpen)
    .map((item) => ({
      id: item.id as TabID,
      label: item.id === 'onboarding' && language === 'es' ? t('memberSupport.tabs.onboarding') : catalogLabel(item.label),
    }));

  // Record 12874, area 8 (ios-member-129): the tabs are an even grid, so no tab is
  // left alone on a row.
  // The tabs share one text size, at which every word fits its half of the row
  // ("emergencia / s", "Incorporació / n" at the largest text size).
  const tabLabels = visibleTabs.map((item) => item.label);
  const tabColumns = evenChipColumns(tabLabels) ?? longChipColumns(tabLabels);
  const tabChips = useFittedChips(tabLabels, tabColumns, {
    gap: spacing.sm, padding: styles.tab.paddingHorizontal, fontSize: styles.tabLabel.fontSize, lineHeight: styles.tabLabel.lineHeight,
  });
  const tabCell = tabColumns === 1 ? chipCell(tabLabels) : tabChips.cell;

  useEffect(() => {
    if (tab === 'handoffs' && !handoffsOpen) setTab('rights');
  }, [handoffsOpen, tab, setTab]);

  useEffect(() => {
    // Announce these failures once per attempt. Their visual Notice remounts
    // when it moves between the keyboard dock and the form.
    if (noticeMessage && (savedAtButton || announcedOnce || (notice.tone !== 'error' && Platform.OS === 'ios'))) {
      return queueAccessibilityAnnouncement(noticeMessage, `member-support:${notice.attempt}`);
    }
    return undefined;
  }, [announcedOnce, savedAtButton, notice.attempt, notice.tone, noticeMessage]);

  useEffect(() => {
    if (mode === 'preview') {
      setModel({ ...previewWorkspace, actor: null, revision: null, viewerUserId: dashboard?.member.id ?? null, staff: Boolean(previewHat && previewHat !== 'member') });
      return undefined;
    }
    const ticket = requests.capture();
    const at = ++workspaceReads.current;
    let current = true;
    setModel(null);
    setWorkspaceFailed(false);
    const isCurrent = () => current && ticket.isCurrent() && at === workspaceReads.current;
    const { revision } = access.verdict();
    let acceptShortRead = true;
    const showWords = (rows: Workspace['emergencyChecklists'] | null, namesOnly = false) => {
      if (rows && isCurrent() && !refusedSince(access.verdict(), revision)) setAlertWords((kept) => {
        const before = kept?.actor === actor && kept.revision === revision ? kept : null;
        const known = before?.rows ?? [];
        // A retry that only looks for a late name fills names on the alerts
        // still open. It never decides which alerts are open: a newer alert
        // stays, and one resolved since the retry began does not come back.
        return { actor, revision, rows: namesOnly ? enrichKnownNames(known, rows) : withKnownNames(rows.filter(stillOpen), known), led: rows.length > 0 || before?.led === true };
      });
    };
    // After a refusal only the whole page may bring the words back.
    if (access.allowed()) void loadStewardAlertWords(actor).then(async (rows) => {
      if (!acceptShortRead) return;
      showWords(rows);
      // The words do not wait for a late name; it is asked for once more.
      if (!rows?.some((row) => !row.memberLabel) || !isCurrent() || refusedSince(access.verdict(), revision)) return;
      const again = await loadStewardAlertWords(actor);
      if (acceptShortRead) showWords(again, true);
    });
    void (pageReading.current = loadWorkspace(adapter, actor, answered)).then((next) => {
      if (!isCurrent()) return;
      acceptShortRead = next.state === 'error';
      setModel(next);
      // What the whole page says replaces the short read, so an alert a
      // colleague resolved cannot come back when a later read fails.
      if (next.state === 'ready') {
        settleLostAlerts(next);
        setAlertWords((before) => ({ actor, revision: next.revision, rows: openStewardAlertRows(next), led: before?.actor === actor && before.led }));
        // This page was read after the last saved change, as Refresh reads it.
        setUnconfirmedWrite(false);
      } else if (!acceptShortRead) setAlertWords(null);
    }).catch(() => {
      if (isCurrent()) setWorkspaceFailed(true);
    });
    return () => { current = false; };
  }, [access, actor, adapter, answered, mode, previewHat, reload, requests, setAlertWords, setModel, setUnconfirmedWrite, setWorkspaceFailed, settleLostAlerts, stillOpen]);

  async function commit(operation: () => Promise<unknown>, success: SuccessMessage, editorCurrent?: () => boolean, failurePlacement?: SavePlacement, resolve?: AlertPair): Promise<boolean> {
    // The fictional preview keeps no records: nothing is sent, and the screen says so.
    if (mode === 'preview') { publishNotice({ message: 'Preview changes are not saved.', tone: 'success' }); return false; }
    const ticket = requests.capture();
    // Record 16551: an answer about an alert whose place a newer one has taken
    // on the page is not told as if it were about the newer one. The page says
    // that the alert changed and reads again: that press may have closed it.
    // Remembered while the answer is out, also when a later reading fails.
    const press = resolve ? { item: resolve, overtaken: false } : null;
    let overtaken = false;
    const screenCurrent = () => ticket.isCurrent() && !overtaken;
    const current = () => screenCurrent() && (editorCurrent?.() ?? true);
    const alert = failurePlacement?.startsWith('alert:') ?? false;
    if ((alert ? alertControl.current : control.current || alertControl.current || checkControl.current || unconfirmedWrite) || !current()) return false;
    const lane = alert ? alertControl : control;
    lane.current = true;
    if (alert) {
      alertControl.begun += 1;
      // A reading that is still out was asked before this alert and settles nothing about it.
      if (control.current || checkControl.current) {
        workspaceReads.current += 1;
        // Nothing loads the page any more, so it offers Try again.
        if (!pageNow.current) setWorkspaceFailed(true);
      }
    }
    const { begun } = alertControl;
    const say = (...words: Parameters<typeof publishNotice>) => {
      if (alertControl.begun === begun) publishNotice(...words);
      else if (failurePlacement === 'hr-directory') setLaterTold(words[0]);
    };
    if (failurePlacement === 'hr-directory') setLaterTold(null);
    if (press) resolvePress.current = press;
    (alert ? setAlerting : setBusy)(true); publishNotice(null);
    const alerted = alert ? failurePlacement!.slice('alert:'.length) : '';
    const resolvedOwnScenario = failurePlacement?.startsWith('resolve:') && model?.state === 'ready'
      ? model.emergencyChecklists.find((row) => `resolve:${row.id}` === failurePlacement
        && (!row.memberUserId || row.memberUserId === model.viewerUserId))?.scenario
      : undefined;
    const stewardResolve = resolve && !resolvedOwnScenario;
    const earlier = alert ? lostAlerts.get(alerted) : undefined;
    // The reading before an alert from an unread page fills in what stood there.
    const asked: LostAlert = earlier ? { ...earlier, sent: earlier.sent + 1 }
      : { before: alert && model ? attemptOf(ownChecklist(model, alerted)) : null, sent: 1, blind: alert && model?.state !== 'ready' };
    if (alert) lostAlerts.set(alerted, asked);
    let pageGone = false;
    // The HR directory already held all of it, so nothing was sent (record 15526).
    let nothingSent = false;
    // The read this save began in place of the one that was loading the page.
    let replacedBy: number | null = null;
    try {
      let needsRefresh = false;
      let writeOk = false;
      let answer: unknown = null;
      let settled = await settleMemberSupportCommit(async () => {
        try {
          answer = await operation(); writeOk = true;
          nothingSent = failurePlacement === 'hr-directory' && answer === false;
          if (resolve) answered.confirmed.add(alertPairKey(resolve));
          return answer;
        } finally {
          overtaken = press?.overtaken ?? false;
          tellOthers();
        }
      }, success, async () => {
        if (!screenCurrent() || nothingSent) return;
        needsRefresh = true;
        if (failurePlacement === 'hr-directory') setContactReading(pageNow.current?.reading ?? null);
        // Records belong to the current workspace. Notices and draft resets
        // belong to the editor that submitted them. A saved Resolve alert took
        // that one alert off the page itself, so it holds up no other alert.
        if (!editorCurrent && !stewardResolve) setUnconfirmedWrite(true);
        replacedBy = ++workspaceReads.current;
        if (await checkBusinessContinuation(writer, screenCurrent) === 'current') {
          const at = replacedBy = ++workspaceReads.current;
          const next = await loadWorkspace(adapter, actor, answered).catch((error: unknown) => {
            // A timed-out reload cannot undo a confirmed resolution.
            if (!resolve) throw error;
            return null;
          });
          if (await writer.isCurrent() && screenCurrent() && at === workspaceReads.current) {
            replacedBy = null;
            if (!next) {
              setModel(null);
              setWorkspaceFailed(true);
              return;
            }
            // A transient read failure must not replace a reopened editor.
            // An authorization refusal still replaces the old workspace.
            // Nor may it take the page away from an alert that was sent, or the alert
            // button away after a save: what the page shows stays, with Refresh.
            if (!pageNow.current || (resolve && current()) || (next.state !== 'error' && next.state !== 'unavailable')) {
              setModel(next);
              pageGone = next.state !== 'ready';
              if (resolve && pageGone && next.state !== 'error') setAlertWords(null);
            }
            if (next.state === 'ready') {
              settleLostAlerts(next);
              setAlertWords((before) => ({ actor, revision: next.revision, rows: openStewardAlertRows(next), led: before?.actor === actor && before.led }));
              needsRefresh = false;
              if (!editorCurrent) setUnconfirmedWrite(false);
            }
          } else if (alert && screenCurrent() && at !== workspaceReads.current) {
            // A save answered meanwhile and reads the page itself. That reading
            // shows this alert, so its answer is told as it is.
            needsRefresh = false;
          }
        }
      }, alert, Boolean(resolve));
      if (overtaken) {
        overtaken = false;
        settled = { ok: false, notice: failureNotice(EMERGENCY_RESOLVE_ERRORS.changed!), staleResolve: true, changedAlert: true };
      }
      let told = settled.notice;
      if (resolvedOwnScenario && writeOk) lostAlerts.delete(resolvedOwnScenario);
      if (settled.staleResolve && screenCurrent()) {
        // Record 16029: when an alert was already resolved or left coverage, refresh
        // the workspace and short alert list so the stale card clears while
        // keeping the refusal notice visible.
        const replaced = settled.changedAlert ? resolve : undefined;
        // Without a fresh page nothing of the replaced alert may be pressed again.
        const pageLost = () => { if (replaced) { setModel(null); setWorkspaceFailed(true); } };
        if (replaced) {
          answered.changed.add(alertPairKey(replaced));
          // Said at once, also when the page moves or cannot be read again.
          say(told, failurePlacement);
          setAlertWords((before) => before && { ...before, rows: before.rows.filter(stillOpen) });
        }
        // The server says that it is not open: it is not offered again, whatever the next reading is.
        if (resolve && settled.alertClosed) {
          answered.confirmed.add(alertPairKey(resolve));
          setAlertWords((before) => before && { ...before, rows: before.rows.filter(stillOpen) });
          closeOnPage(resolve);
        }
        replacedBy = ++workspaceReads.current;
        const continuation = await checkBusinessContinuation(writer, screenCurrent);
        if (continuation === 'unavailable') pageLost();
        if (continuation === 'current') {
          const at = replacedBy = ++workspaceReads.current;
          try {
            const next = await loadWorkspace(adapter, actor, answered);
            const latest = await writer.isCurrent() && screenCurrent() && at === workspaceReads.current;
            // A page that is still loading is told what this reading said.
            if (latest && next.state !== 'ready' && (pageNow.current?.state !== 'ready' || replaced)) { replacedBy = null; setModel(next); }
            if (latest && next.state === 'ready') {
              replacedBy = null;
              settleLostAlerts(next);
              setModel(next);
              setAlertWords((before) => ({ actor, revision: next.revision, rows: openStewardAlertRows(next), led: before?.actor === actor && before.led }));
            }
          } catch {
            // swallow-ok: the refusal notice still explains why the resolve failed.
            if (screenCurrent() && at === workspaceReads.current) pageLost();
          }
          if ((replaced || alertWords?.actor === actor) && access.allowed()) {
            const { revision } = access.verdict();
            const rows = await loadStewardAlertWords(actor);
            if (rows && await writer.isCurrent() && screenCurrent() && at === workspaceReads.current && !refusedSince(access.verdict(), revision)) {
              setAlertWords((before) => ({ actor, revision, rows: withKnownNames(rows.filter(stillOpen), before?.actor === actor ? before.rows : []), led: before?.led ?? false }));
            }
          }
        }
      }
      // No reading came in place of the first one, so the page offers Try again.
      if (replacedBy === workspaceReads.current && screenCurrent() && !pageNow.current) setWorkspaceFailed(true);
      if (settled.changedAlert) return false;
      const nobody = alert && typeof answer === 'object' && answer !== null && 'stewardsNotified' in answer && stewardsNotifiedCount(answer.stewardsNotified) === 0;
      const newerKept = alert && typeof answer === 'object' && answer !== null && 'newerKept' in answer && Boolean(answer.newerKept);
      if (alert && settled.staleResolve) {
        // An earlier send, not this one, is what the server knows. The page says so.
        lostAlerts.delete(alerted);
      } else if (alert && (settled.ok || settled.notice?.message === ALERT_SENT_UNSHOWN)) {
        // It has its answer; only a page that was not read yet still asks for it.
        if (needsRefresh) lostAlerts.set(alerted, { ...asked, sent: 1, newerKept });
        else lostAlerts.delete(alerted);
      } else if (alert && settled.notice?.message !== ALERT_NOT_CONFIRMED) {
        // A refusal says nothing about the earlier one, which a Steward may have.
        if (earlier) {
          lostAlerts.set(alerted, asked);
          told = failureNotice(ALERT_EARLIER_OPEN);
        } else lostAlerts.delete(alerted);
      }
      const proof = await checkBusinessContinuation(writer, needsRefresh ? screenCurrent : current);
      if (proof === 'changed' || !screenCurrent()) return false;
      if (editorCurrent && needsRefresh) setUnconfirmedWrite(true);
      if (told && settled.ok && !alert && !resolve && needsRefresh && !pageGone) told = { ...told, unread: true };
      if (!current()) return false;
      // An alert that told nobody never reads as sent. One the page could not
      // show leaves its button unchanged, so the words stand beside it.
      if (nobody) say(failureNotice(newerKept ? ALERT_REACHED_NOBODY_KEPT_NEWER : ALERT_REACHED_NOBODY), pageGone ? null : failurePlacement);
      else if (alert && settled.ok && needsRefresh && !pageGone) say(failureNotice(ALERT_SENT_UNSHOWN), failurePlacement);
      else if (nothingSent) say(told, failurePlacement);
      else say(settled.ok && !alert && proof === 'unavailable' ? { tone: 'success', message: BUSINESS_SAVED_STALE } : told, settled.ok && (failurePlacement === 'hr-directory' || failurePlacement?.startsWith('checklist:')) && proof !== 'unavailable' ? failurePlacement : settled.ok || settled.staleResolve ? null : failurePlacement);
      if (await writer.isCurrent() && current()) void (settled.ok && !nobody ? haptics.success() : haptics.warning());
      return settled.ok && current();
    } finally { lane.current = false; (alert ? setAlerting : setBusy)(false); }
  }

  // Asked on the press, from a page that was never read: the member's own saved
  // notes, so that the alert does not replace them unread. It holds the alert up
  // for three seconds at most, the session check included.
  async function readSavedFirst(scenario: string): Promise<RightsWork | null> {
    // Whichever is there first: the page's own reading that is still out, or a new
    // one. Read for the person who pressed, so it counts after they left the page.
    const usable = async (reading: ReturnType<typeof loadWorkspace>) => {
      const next = await reading;
      return next.state === 'ready' && next.actor === actor ? next : null;
    };
    const again = async () => (await checkBusinessContinuation(writer) === 'current' ? usable(loadWorkspace(adapter, actor, answered)) : null);
    const next = await firstWithin([again(), ...(waitingLong && pageReading.current ? [usable(pageReading.current)] : [])], READ_FIRST_MS);
    if (!next) return null;
    const entry = ownChecklist(next, scenario);
    const asked = lostAlerts.get(scenario);
    if (asked?.blind && asked.sent === 1) { asked.before = attemptOf(entry); asked.blind = false; }
    return { notes: entry?.notes ?? '', completedSteps: entry?.completedSteps ?? [] };
  }

  // A reading found the alert that had no answer, and the page says so. Which text
  // the form shows is not decided here: the form asks that at every reading.
  function arrivedAlert(scenario: string, entry: Checklist | undefined, lost: LostAlert | undefined) {
    const placement: SavePlacement = `alert:${scenario}`;
    const work = rightsTracker.lastAlert[scenario];
    if (work) rightsTracker.wentAlong[scenario] = { work, on: null, newest: true };
    delete rightsTracker.lastAlert[scenario];
    // Without its answer nobody knows whether notes were kept instead of its own.
    const keptNewer = Boolean(lost?.newerKept);
    const held = readSheetWords(retainedDraftKey(app, emergencyChecklistSurface, JSON.stringify([supportDraftScope, scenario]), 'organization'))?.value;
    const words = held ? { notes: held.notes, completedSteps: held.steps } : work;
    const allSaved = !words || sameWork(words, { notes: entry?.notes ?? '', completedSteps: entry?.completedSteps ?? [] });
    // One of several is resolved: the page cannot tell whether it was the last.
    if (entry?.status !== 'alerted' && lost && lost.sent > 1) publishNotice(failureNotice(ALERT_EARLIER_RESOLVED), placement);
    else if (stewardsNotifiedCount(entry?.stewardsNotified) === 0) publishNotice(failureNotice(keptNewer ? ALERT_REACHED_NOBODY_KEPT_NEWER : allSaved ? ALERT_REACHED_NOBODY : 'No committee member could be notified.'), placement);
    else publishNotice({ tone: 'success', message: keptNewer ? ALERT_KEPT_NEWER : ALERT_SENT });
  }
  tellArrived.current = arrivedAlert;

  // Reads whether an alert without an answer arrived; it never sends one. A
  // read that fails keeps the page, the typed notes and the words on them.
  async function checkAlert() {
    const { placement } = notice;
    if (checkControl.current || alertControl.current || !placement) return;
    const scenario = placement.slice('alert:'.length);
    if (!checkable) return;
    checkControl.current = true;
    setChecking(true);
    try {
      const ticket = requests.capture();
      const at = ++workspaceReads.current;
      const current = () => ticket.isCurrent() && at === workspaceReads.current;
      let next: Awaited<ReturnType<typeof loadWorkspace>> | null = null;
      try {
        if (await checkBusinessContinuation(writer, current) === 'current') next = await loadWorkspace(adapter, actor, answered);
      } catch {
        // swallow-ok: the words already on the page say that nothing is confirmed, and they stay.
      }
      if (!current()) return;
      if (!next || next.state === 'error' || next.state === 'unavailable') {
        // This reading replaced one that was still loading the page.
        if (!pageNow.current) setWorkspaceFailed(true);
        publishNotice(failureNotice(notice.message), placement);
        return;
      }
      setModel(next);
      if (next.state !== 'ready') { publishNotice(failureNotice(notice.message), placement); return; }
      setAlertWords((before) => ({ actor, revision: next.revision, rows: openStewardAlertRows(next), led: before?.actor === actor && before.led }));
      setUnconfirmedWrite(false);
      // It arrived when the alert is open, or a Steward has already resolved it.
      const entry = ownChecklist(next, scenario);
      const lost = lostAlerts.get(scenario);
      lostAlerts.delete(scenario);
      // Sent again after one that told nobody, an alert is a new one.
      const isNew = !lost?.blind && attemptOf(entry) !== null && !sameAttempt(entry, lost?.before);
      const arrived = entry?.status === 'alerted' && !reachedNobody(entry) ? true : isNew;
      if (!arrived) {
        // Nothing was read before it: a resolved alert may be an older one.
        publishNotice(failureNotice(lost?.blind && entry?.status === 'resolved' ? ALERT_EARLIER_RESOLVED : ALERT_NOT_ARRIVED), placement);
      } else {
        arrivedAlert(scenario, entry, lost);
      }
    } finally { checkControl.current = false; setChecking(false); }
  }

  // `quiet`: nobody pressed anything, so it takes no notice off the page and adds none.
  async function refreshAccepted(quiet = false) {
    // After an alert this is the same reading: a failed one keeps the page.
    if (!quiet && checkable) { await checkAlert(); return; }
    if (control.current || alertControl.current || checkControl.current) return;
    control.current = true;
    setBusy(true);
    try {
      const ticket = requests.capture();
      if (!ticket.isCurrent()) return;
      const at = ++workspaceReads.current;
      const current = () => ticket.isCurrent() && at === workspaceReads.current;
      if (await checkBusinessContinuation(writer, current) !== 'current') return;
      const next = await loadWorkspace(adapter, actor, answered).catch(() => null); // swallow-ok: no answer is a reading that failed, which the page says below.
      if (!current()) return;
      // As after a save: a reading that failed takes neither the page nor the alert button away.
      if (!next || (pageNow.current?.state === 'ready' && (next.state === 'error' || next.state === 'unavailable'))) {
        if (!pageNow.current) setWorkspaceFailed(true);
        else if (!quiet && behind) {
          // Held back by another open page: nothing was saved here. The page's own line says that it didn't load.
          // A refused alert's words stay beside it: nobody was told.
          if (refusedAlert === null) publishNotice(null);
          queueAccessibilityAnnouncement(t('The latest worker support information didn’t load.'), `member-support-refresh:${at}`);
        } else if (!quiet && refusedAlert === null) publishNotice({ tone: 'success', message: BUSINESS_SAVED_STALE });
        return;
      }
      setModel(next);
      if (next.state === 'ready') {
        settleLostAlerts(next);
        setAlertWords((before) => ({ actor, revision: next.revision, rows: openStewardAlertRows(next), led: before?.actor === actor && before.led }));
        setUnconfirmedWrite(false);
        const own = refusedAlert === null ? undefined : ownChecklist(next, refusedAlert);
        if (!quiet && (refusedAlert === null || (own?.status === 'alerted' && !reachedNobody(own)))) publishNotice(null);
      } else if (next.state !== 'error') setAlertWords(null);
    } finally { control.current = false; setBusy(false); }
  }
  // News from another page does not cover that a change from here was saved and is not read yet (record 16739).
  readAgain.current = () => { if (!unconfirmedWrite) setBehind(true); setUnconfirmedWrite(true); void refreshAccepted(true); };
  readContact.current = () => { setContactReading(pageNow.current?.reading ?? null); void refreshAccepted(true); };
  // Only the Emergency rights tab has the button; no other one may point to it.
  const alertBelow = unread && tab === 'rights';
  const pageTitle = <Heading>{catalogLabel('Worker support')}</Heading>;
  // The answer to an alert stands at the top, out of sight from its button at the foot of the page.
  const alertAnswered = notice.message === ALERT_SENT || notice.message === ALERT_KEPT_NEWER;
  const outcome = !noticeMessage || toldAtButton ? null : notice.tone === 'error'
      ? (notice.placement === null ? errorNotice : null)
      : alertAnswered ? <InSight key={notice.attempt}>{told}</InSight> : told;
  const availability = model === null && workspaceFailed ? <StateMessage title={t('Worker support is not available')}
      body={t(alertBelow ? ALERT_STILL_POSSIBLE : 'The latest worker support information didn’t load.')}
      action={<Button label={t('Try again')} variant="secondary" onPress={() => setReload((value) => value + 1)} />} />
      : model === null ? <StateMessage loading title={t('Loading worker support')} body={t('Getting your latest information.')} /> : model.state !== 'ready' ? <Card><Heading level={3}>{t('Worker support is not available')}</Heading><Body muted>{t(model.refusal === 'sign-in' ? 'Sign in again.' : busy ? 'Getting your latest information.' : alertBelow ? ALERT_STILL_POSSIBLE : noticeMessage ? 'The latest worker support information didn’t load.' : 'Nothing was changed.')}</Body><Button label={t('Try again')} variant="secondary" onPress={() => setReload((value) => value + 1)} /></Card> : null;
  // Record 15838: pressed Open alert on Home or on a request. That alert, its member
  // and their words come before the page's own introduction, tabs and checklist.
  // Record 16040: so do alerts the short read brought, and they keep that place.
  const shortRead = alertWords?.actor === actor && !refusedSince(verdict, alertWords.revision) ? alertWords : null;
  const waitingRows = model?.state === 'ready' ? openStewardAlertRows(model)
    : model === null || model.state === 'error' ? shortRead?.rows ?? [] : [];
  // Without a checklist, the leading list is the only way back to a survivor.
  useLayoutEffect(() => {
    pageNow.current = model;
    displayed.current = model?.state === 'ready' ? model.emergencyChecklists : waitingRows;
    const press = resolvePress.current;
    if (press && displayed.current.some((row) => row.id === press.item.id && !sameAttempt(row, press.item))) press.overtaken = true;
    // A newer alert on that checklist is somebody waiting again.
    if (lastResolution && displayed.current.some((row) => row.id === lastResolution.id && !sameAttempt(row, lastResolution))) setLastResolution(null);
  });
  const alertsLead = tab === 'rights' && !totalsOnly && (model?.state === 'ready'
    ? model.staff && (openAlert !== undefined || shortRead?.led === true)
    : openAlert !== undefined || waitingRows.length > 0);
  // Record 15752: on the other tabs a Steward still sees that a member's alert
  // is open: how many, never who or what they wrote. Before the page is read,
  // only the Steward's own short read can say so.
  const alertsOnOtherTab = tab !== 'rights' && !totalsOnly && waitingRows.length > 0
    && (model?.state === 'ready' ? model.staff : selectedHat === 'steward');
  // An alert, resolve or HR directory save that failed is told wherever the person went
  // meanwhile: at the top when its panel or card is not on the page.
  const stewardResolveShown = alertsLead
    ? (model?.state === 'ready' || waitingRows.length > 0) && waitingRows.some((row) => `resolve:${row.id}` === notice.placement)
    : model?.state === 'ready' && !totalsOnly && tab === 'rights' && model.staff
      && openStewardAlertRows(model).some((row) => `resolve:${row.id}` === notice.placement);
  const ownResolveShown = model?.state === 'ready' && !totalsOnly && tab === 'rights'
    && EMERGENCY_SCENARIOS.some((entry: { id: string }) => {
      const own = ownChecklist(model, entry.id);
      return own !== undefined && `resolve:${own.id}` === notice.placement;
    });
  const resolveCardShown = Boolean(notice.placement?.startsWith('resolve:') && (stewardResolveShown || ownResolveShown));
  const alertPanelAway = notice.placement?.startsWith('alert:')
    ? !(rightsPage && !totalsOnly && tab === 'rights')
    : notice.placement?.startsWith('resolve:') ? !resolveCardShown
      : notice.placement === 'hr-directory' ? !(model?.state === 'ready' && tab === 'hr' && model.configurationStaff) : false;
  function closeOnPage(alert: AlertPair) {
    setModel((current) => current?.state === 'ready' ? { ...current, emergencyChecklists: current.emergencyChecklists.map((row) => row.id === alert.id && sameAttempt(row, alert) ? { ...row, status: 'resolved' } : row) } : current);
  }
  async function resolveStewardAlert(pressed: AlertPair) {
    const owner = requests.capture();
    const { revision } = verdict;
    const answeredHere = (row: AlertPair) => row.id === pressed.id && sameAttempt(row, pressed);
    const saved = await commit(async () => {
      await adapter.resolveEmergencyChecklist(actor, pressed.id, pressed.attemptId);
      if (!owner.isCurrent()) return;
      setLastResolution(pressed);
      // Record 16535: the whole page may have beaten the first short read. Keep
      // its other alerts available even if the post-write reload fails. They are
      // those of the page as it is now: a Steward's own alert may have renewed it.
      const page = pageNow.current;
      setAlertWords((before) => {
        const cached = before?.actor === actor ? before : null;
        const rows = page?.state === 'ready' ? openStewardAlertRows(page) : cached?.rows ?? [];
        return { actor, revision, rows: rows.filter((row) => !answeredHere(row)), led: cached?.led ?? false };
      });
      // And off the page itself, which stays when it cannot be read again.
      closeOnPage(pressed);
    }, 'Emergency alert resolved.', undefined, `resolve:${pressed.id}`, pressed);
    if (!saved) return;
    // Without the workspace the short read says who is still waiting. The next
    // alert can be answered whether or not it comes.
    if (shortRead && model?.state !== 'ready' && access.allowed()) {
      const ticket = requests.capture(), at = workspaceReads.current;
      const rows = await loadStewardAlertWords(actor);
      if (!rows || !ticket.isCurrent() || at !== workspaceReads.current || refusedSince(access.verdict(), revision)) return;
      // A new alert on the same checklist is a new call for help, not the one answered.
      setAlertWords((before) => ({ actor, revision, rows: withKnownNames(rows.filter(stillOpen), before?.actor === actor ? before.rows : []), led: true }));
    }
  }
  // Another open page can hold this one back too; then no change from here was saved.
  const heldWords: NativeUiKey = !behind ? BUSINESS_SAVED_STALE : busy ? 'Getting your latest information.' : 'The latest worker support information didn’t load.';
  return <Screen>
    {unconfirmedWrite ? <Button label={t('Refresh')} variant="secondary" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => void refreshAccepted()} /> : null}
    {unconfirmedWrite && (!notice.message || refusedAlert !== null) ? <Body>{t(heldWords)}</Body> : null}
    {alertsLead ? <>
      {pageTitle}
      {outcome}
      {model?.state === 'ready' || waitingRows.length > 0 ? <StewardAlertResponses known={model?.state === 'ready'} openAlert={openAlert} reachedRef={reachedAlertRef} sought={soughtAlerts} resolvedHere={openAlert !== undefined && lastResolution?.id === openAlert} alerts={waitingRows} disabled={unconfirmedWrite} busy={busy}
        onResolve={resolveStewardAlert} failure={(id) => renderSaveFailure(`resolve:${id}`)} /> : null}
      {availability}
    </> : null}
    <NativeFeatureGuide feature="member-support" blocksPractice={() => control.current || alertControl.current || checkControl.current || unconfirmedWrite} />
    {alertsLead ? null : pageTitle}
    <Body muted>{t('Urgent guidance, accommodation intake, HR outreach, onboarding, and mentorship in one private place.')}</Body>
    {alertPanelAway ? errorNotice : null}
    <View testID="member-support-tabs" accessibilityRole="tablist" onLayout={tabChips.onLayout} style={styles.tabs}>
      {visibleTabs.map((item) => <Pressable
        key={item.id}
        testID={`member-support-tab-${item.id}`}
        accessibilityRole="button"
        accessibilityState={{ selected: tab === item.id }}
        onPress={() => { soughtAlerts.current = false; setTab(item.id); void haptics.select(); }}
        style={({ pressed }) => [styles.tab, tabCell, { borderColor: tab === item.id ? theme.ring : theme.border, backgroundColor: tab === item.id ? theme.secondary : theme.card, opacity: pressed ? 0.82 : 1 }]}
      ><Text allowFontScaling={tabChips.allowFontScaling} style={[styles.tabLabel, tabChips.fitted, tabCell ? styles.centered : null, { color: tab === item.id ? theme.secondaryForeground : theme.cardForeground }]}>{item.label}</Text></Pressable>)}
    </View>
    {alertsLead ? null : <>{outcome}{availability}</>}
    {alertsOnOtherTab ? <Card testID="member-support-open-alerts-banner" accent={theme.destructive}>
      <StatusPill label={t('Urgent')} tone="danger" />
      <Heading level={2}>{t(waitingRows.length === 1 ? '{count} open committee member alert' : '{count} open committee member alerts', { count: new Intl.NumberFormat(language).format(waitingRows.length) })}</Heading>
      <Body>{waitingRows.length === 1 ? t('A worker’s urgent alert is still open.') : t('{count} urgent worker alerts are still open.', { count: new Intl.NumberFormat(language).format(waitingRows.length) })}</Body>
      <Button label={t(waitingRows.length === 1 ? 'View open alert' : 'View open alerts')} variant="secondary" onPress={() => {
        // The alerts come first on that tab, not below the checklist.
        soughtAlerts.current = true;
        setAlertWords((before) => (before?.actor === actor ? { ...before, led: true } : before));
        setTab('rights');
        void haptics.select();
      }} />
    </Card> : null}
    {model?.state === 'ready' && mode === 'authenticated' && tab === 'rights' && selectedHat === 'worker' && chapterID
      ? <StewardAwayCard key={actorKey} chapter={chapterID} /> : null}
    {model?.state === 'ready' && tab !== 'handoffs' && tab !== 'onboarding'
      ? <SupportReaders model={model} tab={tab} /> : null}
    {model?.state === 'ready' && savedWorkFailure ? <Card><SavedWorkWaiting failure={savedWorkFailure} /></Card> : null}
    {rightsPage && !totalsOnly && tab === 'rights' ? <EmergencyPanel savedHere={toldAtButton} unread={rightsPage.unread === true} readSavedFirst={readSavedFirst} alerting={alerting} draftScope={supportDraftScope} alertsLead={alertsLead} onResolve={resolveStewardAlert} keepTypedWork={keepTypedWork} dropKeptWork={dropKeptWork} rightsTracker={rightsTracker} copyAction={model?.state === 'ready' ? <SupportCopy kind="rights" {...{ model, adapter, actor, viewerZone, busy }} /> : null} model={rightsPage} actor={actor} adapter={adapter} busy={busy} disabled={unconfirmedWrite} commit={commit} renderSaveFailure={renderSaveFailure} /> : null}
    {model?.state === 'ready' && !totalsOnly && tab === 'accommodations' ? <AccommodationPanel draftScope={supportDraftScope} historyDay={historyDay} model={model} actor={actor} adapter={adapter} busy={busy} disabled={unconfirmedWrite} commit={commit} renderSaveFailure={renderSaveFailure} /> : null}
    {model?.state === 'ready' && tab === 'hr' ? <HrPanel heldWords={heldWords} directory={directory} draftScope={supportDraftScope} copyAction={<SupportCopy kind="hr" {...{ model, adapter, actor, viewerZone, busy }} />} historyDay={historyDay} model={model} actor={actor} adapter={adapter} busy={busy} disabled={unconfirmedWrite} commit={commit} renderSaveFailure={renderSaveFailure} /> : null}
    {model?.state === 'ready' && tab === 'onboarding' ? <OnboardingPanel draftScope={supportDraftScope} model={model} actor={actor} adapter={adapter} busy={busy} disabled={unconfirmedWrite} commit={commit} renderSaveFailure={renderSaveFailure} chapterTerm={chapterTerm} /> : null}
    {model?.state === 'ready' && tab === 'mentorship' ? <MentorshipPanel heldWords={heldWords} draftScope={supportDraftScope} model={model} actor={actor} adapter={adapter} busy={busy} disabled={unconfirmedWrite} commit={commit} renderSaveFailure={renderSaveFailure} /> : null}
    {model?.state === 'ready' && handoffsOpen && tab === 'handoffs' ? <HandoffsPanel draftScope={supportDraftScope} historyDay={historyDay} model={model} actor={actor} adapter={adapter} busy={busy} disabled={unconfirmedWrite} commit={commit} renderSaveFailure={renderSaveFailure} selectedHat={selectedHat} onNotice={publishNotice}
      onRefused={closeHandoffs} /> : null}
  </Screen>;
}

const supportMetrics: Record<'rights' | 'accommodations' | 'hr', [SupportMetric, NativeUiKey]> = {
  rights: ['emergencyAlerts', 'Open emergency alerts'],
  accommodations: ['accommodations', 'Accommodation requests (all statuses)'],
  hr: ['hrContacts', 'HR contacts recorded'],
};

// Record 14158 (A5): a member also gets the rights guide's own words on
// retaliation under who can read these records, as Member questions, Voting
// and Collective actions offer it; the guide is US-only, so it shows only there.
function SupportReaders({ model, tab }: { model: Workspace; tab: Exclude<TabID, 'handoffs' | 'onboarding'> }) {
  const mode = model.supportAccess?.mode;
  return <>
    <SupportReadersNote model={model} tab={tab} />
    <BallotRetaliationGuide show={mode !== 'totals' && mode !== 'steward'} />
  </>;
}

function SupportReadersNote({ model, tab }: { model: Workspace; tab: Exclude<TabID, 'handoffs' | 'onboarding'> }) {
  const { t } = useNativeUi();
  const access = model.supportAccess;
  if (tab === 'mentorship') {
    return <Body muted>{t('Only the mentor, the mentee and the committee members who cover the mentee can read mentorship notes.')}</Body>;
  }
  if (access?.mode === 'totals') {
    const [metric, label] = supportMetrics[tab];
    const summary = model.supportSummary;
    const count = summary?.[metric];
    // The server counts distinct people. Never reconstruct a withheld value
    // from rows or status counts, even when the number of records is large.
    const visible = count != null && Number.isSafeInteger(count) && count >= Math.max(25, summary?.floor ?? 25);
    return <Card>
      <Heading level={2}>{t(label)} · {visible ? count : t('staffDesk.hidden')}</Heading>
      {!visible ? <Body>{t('Hidden to protect a small group.')}</Body> : null}
      <Body muted>{t('Only the worker and the committee members who cover them can read individual records. You see totals only.')}</Body>
    </Card>;
  }
  if (access?.mode === 'steward') {
    return <Body muted>{t('You can read your own records and those of workers you cover. You see their checklists only while an alert is open.')}</Body>;
  }
  if (access?.hasCoveringSteward === false) {
    return <Body muted>{t('No committee member currently covers you. Only you can read these records. Other staff see protected totals only.')}</Body>;
  }
  return tab === 'rights' ? null : <Body muted>{t('Only you and the committee members who cover you can read these records.')}</Body>;
}

type PanelProps = { /** Why the page takes no save now, in its own words. */ heldWords?: NativeUiKey; draftScope?: string; copyAction?: ReactNode; historyDay?: (value: string | null) => string | null; model: Workspace; actor: unknown; adapter: ReturnType<typeof createMemberSupportAdapter>; busy: boolean; disabled: boolean; commit: (operation: () => Promise<unknown>, success: SuccessMessage, editorCurrent?: () => boolean, failurePlacement?: SavePlacement, resolve?: AlertPair) => Promise<boolean>; renderSaveFailure?: (placement: SavePlacement) => ReactNode; chapterTerm?: string; directory?: HrDirectoryPage };

function SupportCopy({ kind, model, actor, adapter, viewerZone, busy }: Pick<PanelProps, 'model' | 'actor' | 'adapter' | 'busy'> & {
  kind: 'rights' | 'hr'; viewerZone: string;
}) {
  const { language, regionalFormats, t } = useNativeUi();
  const {
    mode,
    sampleHat,
    chosenStaffRole,
    locked,
    privacyCovered,
    sessionRestricted,
    sessionRestrictionPending,
    assuranceUnavailable,
    signOutBusy,
  } = useApp();
  const writer = useBusinessWriter();
  const action = supportCopyAction(model, actor, kind, language);
  const hat: string = sampleHat ?? chosenStaffRole ?? 'member';
  const sessionClear = mode === 'authenticated'
    && !sessionRestricted
    && !sessionRestrictionPending
    && !assuranceUnavailable
    && !signOutBusy;
  const readerEligible = Boolean(action && hat === 'member' && sessionClear && writer.userId === model.viewerUserId);
  const copyable = readerEligible && !action?.reason;
  const visible = readerEligible && !locked && !privacyCovered;
  const eligible = copyable && !locked && !privacyCovered;
  const ownerScope = useMemo(
    () => (copyable
      ? JSON.stringify([actor, model.organizationId, model.viewerUserId, model.memberUserId, kind])
      : null),
    [actor, copyable, kind, model.memberUserId, model.organizationId, model.viewerUserId],
  );
  const activeScope = useMemo(
    () => (eligible && ownerScope ? `${ownerScope}:active` : null),
    [eligible, ownerScope],
  );
  const requests = useBusinessRequests(writer, activeScope);
  const [saving, setSaving] = useBusinessState<typeof requests | null>(null);
  const [failedScope, setFailedScope] = useBusinessState<string | null>(null);
  const canContinueRef = useRef(false);
  canContinueRef.current = eligible;
  const ownerScopeRef = useRef<string | null>(null);
  const previousOwnerScopeRef = useRef<string | null>(ownerScope);
  ownerScopeRef.current = ownerScope;
  const actionTitle = action?.title ?? '';
  // Android's directory picker backgrounds the host activity: the privacy
  // cover rises and the resume that follows unmounts this screen. The pick is
  // held app-wide (`supportCopyHandoff`), keyed to the reader scope, so the
  // screen that mounts after the resume finishes it or reports its failure.
  const handoff = useSyncExternalStore(subscribeSupportCopyHandoff, supportCopyHandoff, supportCopyHandoff);

  // A lock retires a pick in flight or a chosen folder; the reader sees the
  // retry failure once unlocked.
  useLayoutEffect(() => {
    if (locked) failPendingSupportCopy();
  }, [locked]);

  // A different reader, organization, role or copy on this mounted screen
  // abandons the earlier reader's pick. A scope that only goes blank (the
  // resume's `booting` read) and unmounting both keep it for that reader.
  useLayoutEffect(() => {
    if (ownerScope === null) return;
    const previous = previousOwnerScopeRef.current;
    previousOwnerScopeRef.current = ownerScope;
    if (previous !== null && previous !== ownerScope) discardSupportCopyHandoff(previous);
  }, [ownerScope]);

  const writePickedFolder = useCallback(async (folder: SupportCopyFolder, startScope: string, title: string) => {
    if (!canContinueRef.current || ownerScopeRef.current !== startScope) return;
    const ticket = requests.begin();
    setFailedScope(null);
    setSaving(requests);
    try {
      await writeSupportPdfToFolder(
        () => withReadDeadline(adapter.load(actor)),
        (fresh) => supportCopyPdf(fresh, actor, kind, language, viewerZone, regionalFormats),
        title, folder, ticket, writer, () => canContinueRef.current,
      );
    } catch {
      if (ownerScopeRef.current === startScope) setFailedScope(startScope);
    } finally {
      if (ticket.isCurrent()) setSaving(null);
    }
  }, [actor, adapter, kind, language, regionalFormats, requests, setFailedScope, setSaving, viewerZone, writer]);

  // The same reader's settled pick: a failure shows here (also while locked,
  // so it is waiting after unlock); a chosen folder is written only once this
  // reader is eligible again, behind no cover or lock.
  useEffect(() => {
    if (!handoff || handoff.stage === 'picking' || !ownerScope || handoff.scope !== ownerScope) return;
    if (handoff.stage === 'picked' && (!eligible || !actionTitle)) return;
    const settled = takeSupportCopyHandoff(ownerScope);
    if (settled?.stage === 'failed') setFailedScope(settled.scope);
    else if (settled?.stage === 'picked') void writePickedFolder(settled.folder, settled.scope, actionTitle);
  }, [actionTitle, eligible, handoff, ownerScope, setFailedScope, writePickedFolder]);

  const pendingHere = handoff !== null && handoff.stage !== 'failed' && handoff.scope === ownerScope;
  if (!visible || !action) return null;
  const save = async () => {
    if (!canContinueRef.current || !ownerScope || saving === requests || pendingHere) return;
    const startScope = ownerScope;
    setFailedScope(null);
    if (Platform.OS === 'android') {
      const ticket = requests.begin();
      const pick = beginSupportCopyPick(startScope);
      try {
        // Settled app-wide even when the resume has unmounted this screen.
        settleSupportCopyPick(pick, await pickSupportCopyFolder(ticket, writer, () => canContinueRef.current));
      } catch {
        failSupportCopyPick(pick);
      }
      return;
    }
    const ticket = requests.begin();
    setSaving(requests);
    try {
      await shareSupportPdf(
        () => withReadDeadline(adapter.load(actor)),
        (fresh) => supportCopyPdf(fresh, actor, kind, language, viewerZone, regionalFormats),
        action.title, ticket, writer, () => canContinueRef.current,
      );
    } catch {
      if (ownerScopeRef.current === startScope) setFailedScope(startScope);
    } finally {
      if (ticket.isCurrent()) setSaving(null);
    }
  };
  return <Card>
    <Heading level={2}>{action.title}</Heading>
    <Body muted>{action.detail} {action.control}</Body>
    <Button label={action.button} accessibilityLabel={action.name} variant="secondary"
      busy={saving === requests || pendingHere}
      disabled={busy || !!action.reason} disabledReason={action.reason || t('Wait for the current action to finish.')}
      onPress={() => { void save(); }} />
    {failedScope === ownerScope ? <Notice>{action.failure}</Notice> : null}
  </Card>;
}

// The open alerts of other members this Steward covers.
// The names come from a second read. When only that one is late, a name the
// Steward has already seen stays.
function withKnownNames(rows: Workspace['emergencyChecklists'], before: Workspace['emergencyChecklists']) {
  return rows.map((row) => row.memberLabel ? row : { ...row, memberLabel: before.find((known) => known.id === row.id)?.memberLabel });
}

// Names only. The alerts on screen, their order, notes and times stay; a row
// the screen no longer shows is not put back, and one it shows is not dropped.
function enrichKnownNames(shown: Workspace['emergencyChecklists'], incoming: Workspace['emergencyChecklists']) {
  return shown.map((row) => row.memberLabel ? row : { ...row, memberLabel: incoming.find((named) => named.id === row.id)?.memberLabel || row.memberLabel });
}

function openStewardAlertRows(model: Workspace) {
  return model.emergencyChecklists.filter((entry) => entry.status === 'alerted' && entry.memberUserId !== model.viewerUserId);
}

const EMERGENCY_NOTES_MAX = 4000;

function mergeKeptWork(earlier: KeptRightsWork | null, added: RightsWork): KeptRightsWork {
  if (!earlier || (sameWork(earlier, added) && !earlier.extra?.length)) return added;
  const eNotes = earlier.notes.trim();
  const aNotes = added.notes.trim();
  const completedSteps = [...new Set([...earlier.completedSteps, ...added.completedSteps])].sort((a, b) => a - b);
  const priorExtra = earlier.extra ?? [];
  if (!eNotes) return { notes: aNotes, completedSteps, ...(priorExtra.length ? { extra: priorExtra } : {}) };
  if (!aNotes || holdsLines(eNotes, aNotes)) return { notes: eNotes, completedSteps, ...(priorExtra.length ? { extra: priorExtra } : {}) };
  if (holdsLines(aNotes, eNotes)) return { notes: aNotes, completedSteps, ...(priorExtra.length ? { extra: priorExtra } : {}) };
  const joined = `${eNotes}\n\n${aNotes}`;
  if (joined.length <= EMERGENCY_NOTES_MAX) {
    return { notes: joined, completedSteps, ...(priorExtra.length ? { extra: priorExtra } : {}) };
  }
  const extra = priorExtra.includes(eNotes) ? priorExtra : [...priorExtra, eNotes];
  return { notes: aNotes.slice(0, EMERGENCY_NOTES_MAX), completedSteps, extra };
}

const ALERT_STILL_POSSIBLE = 'You can still alert a committee member below. Press Try again to read this page again.';
const ALERT_SENT = 'Urgent committee member alert sent.';
const ALERT_KEPT_NEWER = 'Urgent committee member alert sent. Something newer was already saved, for example on another device, so the notes and steps from this screen were not saved with it.';

const joinCut = (earlier: string | undefined, rest: string) => (!earlier || holdsLines(rest, earlier) ? rest : holdsLines(earlier, rest) ? earlier : `${earlier}\n\n${rest}`);

/** The draft a send took its words from; a reading before an alert puts the joined words in its place. */
type ChecklistEntry = RetainedDraftEntry<Held<{ steps: number[]; notes: string }>>;
type SubmittedDraft = { current: ChecklistEntry | null };

function EmergencyPanel({ draftScope = '', savedHere, unread, readSavedFirst, alerting, alertsLead, onResolve, keepTypedWork, dropKeptWork, rightsTracker, copyAction, model, actor, adapter, busy, disabled, commit, renderSaveFailure }: PanelProps & {
  /** Saved progress is told under the buttons, and brings itself into view once. */
  savedHere: boolean;
  /** Nothing of this page was read: what is saved is not known here. */
  unread: boolean;
  readSavedFirst: (scenario: string) => Promise<RightsWork | null>;
  alerting: boolean;
  alertsLead: boolean;
  onResolve: (alert: AlertPair) => void;
  keepTypedWork: (scenario: string, work: RightsWork) => boolean;
  dropKeptWork: (scenario: string, stored: RightsWork) => void;
  rightsTracker: RightsTracker;
}) {
  const notesMax = EMERGENCY_NOTES_MAX;
  const app = useApp();
  const loginID = useLoginID();
  const theme = useTheme();
  const { t, catalogLabel } = useNativeUi();
  const notesHint = t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: notesMax });
  const [scenarioId, setScenarioId] = useBusinessDraftState<string>(EMERGENCY_SCENARIOS[0]!.id);
  const scenario = EMERGENCY_SCENARIOS.find((entry: { id: string }) => entry.id === scenarioId) ?? EMERGENCY_SCENARIOS[0]!;
  const saved = model.emergencyChecklists.find((entry) => entry.scenario === scenario.id
    && (!entry.memberUserId || entry.memberUserId === model.viewerUserId));
  const savedNotes = saved?.notes ?? '';
  const savedSteps = (saved?.completedSteps ?? []).join(',');
  const savedStepList = useMemo(() => savedSteps.split(',').filter(Boolean).map(Number), [savedSteps]);
  const draftItem = JSON.stringify([draftScope, scenario.id]);
  const checklistKey = useRetainedDraftKey(app, emergencyChecklistSurface, draftItem, 'organization');
  // An unread page knows no saved text, so it takes nothing out of a draft from
  // before: what the member did not touch in it stays as the draft holds it.
  // Undoing the last change ends the draft; what it stood on stays in view.
  const heldBasis = unread ? readRetainedDraft(checklistKey)?.value.basis ?? null : null;
  const basisOf = JSON.stringify([loginID, checklistKey?.id ?? null, draftItem]);
  const lastBasis = useRef<{ of: string; basis: string } | null>(null);
  if (!unread) lastBasis.current = null;
  else if (heldBasis) lastBasis.current = { of: basisOf, basis: heldBasis };
  const unreadBasis = heldBasis ?? (lastBasis.current?.of === basisOf ? lastBasis.current.basis : null);
  const emptyChecklist = useMemo(() => (unreadBasis ? JSON.parse(unreadBasis) as { steps: number[]; notes: string }
    : { steps: savedStepList, notes: savedNotes }), [savedStepList, savedNotes, unreadBasis]);
  const trackKey = useRetainedDraftKey(app, emergencyChecklistTrackSurface, draftItem, 'organization');
  const checklistDraft = useRebasedRetainedDraft({
    surface: emergencyChecklistSurface,
    item: draftItem,
    saved: emptyChecklist,
    fresh: true,
    scope: 'organization',
  });
  const keptDraft = useRetainedDraft<KeptRightsWork | null>({
    surface: emergencyChecklistKeptSurface,
    item: draftItem,
    empty: null,
    fresh: true,
    scope: 'organization',
  });
  const leftDraft = useRetainedDraft({ surface: emergencyChecklistLeftSurface, item: draftItem, empty: NOTHING_LEFT, fresh: true, scope: 'organization' });
  // Reading the page again brings the saved checklist anew. It replaces only
  // steps and notes nobody touched: words typed after an alert was sent stay
  // when that alert is found.
  const { steps, notes } = checklistDraft.value;
  const putTrack = useCallback((before: RightsTrack['before']) => {
    if (trackKey) writeSheetWords(trackKey, { before, sent: [], late: before.unread ? [] : readSheetWords(trackKey)?.late ?? [] });
  }, [trackKey]);
  const typeWork = useCallback((update: (current: { steps: number[]; notes: string }) => { steps: number[]; notes: string }) => {
    if (!checklistDraft.shown) return;
    // An unread page does not know what is saved, only what the form showed before.
    // Words begun there are not judged by what an earlier visit had sent.
    if (!readSheetWords(trackKey) || (unread && !alerting && !readRetainedDraft(checklistKey))) putTrack({ notes: emptyChecklist.notes, completedSteps: emptyChecklist.steps, ...(unread ? { unread: true } : {}) });
    checklistDraft.set(update);
    // Back at the first text after another one went out: the member took that one
    // back. It stays a text of their own, not a form that nobody touched.
    if (sentNew(readSheetWords(trackKey)) && !readRetainedDraft(checklistKey)) {
      writeRetainedDraft(checklistKey, { value: emptyChecklist, uncertain: false, failed: null, attempt: null, basis: null });
    }
  }, [alerting, checklistDraft, checklistKey, emptyChecklist, putTrack, trackKey, unread]);
  const setSteps = (update: (current: number[]) => number[]) => typeWork((current) => ({ ...current, steps: update(current.steps) }));
  const setNotes = (update: string) => typeWork((current) => ({ ...current, notes: update }));
  const mounted = useRef(true);
  // Two of these screens can be open, one over the other, with one set of kept
  // words between them: only the one in front decides about those or moves them.
  const inFront = useIsFocused();
  const inFrontRef = useRef(inFront);
  inFrontRef.current = inFront;
  const unconfirmedDraft = useRef<ChecklistEntry | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // Record 11071: the notes lift Save progress and the alert buttons with them
  // above the keyboard; iOS lifts only the focused field.
  const notesReveal = useKeyboardRevealBlocks()('notes', { dock: true });
  // Notes go back only over the saved ones they were typed over: a save that
  // landed without an answer changed those, so its words are read from there.
  // Saving the same notes again changes nothing.
  const returned = useRef<{ steps: number[]; notes: string; scenarioId: string } | null>(null);
  useStepUpText<{ steps: number[]; notes: string; over: string; overSteps: number[]; scenarioId: string }>('support-rights',
    () => (notes.trim() && notes !== savedNotes ? { steps, notes, over: savedNotes, overSteps: savedStepList, scenarioId } : null),
    (kept) => {
      if (unread) {
        // Nothing can be compared yet. The words stand in the form, and the page
        // decides about them once it is read, as about any typed while it was not.
        const item = JSON.stringify([draftScope, kept.scenarioId]);
        writeRetainedDraft(retainedDraftKey(app, emergencyChecklistTrackSurface, item, 'organization'), { before: { notes: kept.over, completedSteps: kept.overSteps, unread: true }, sent: [], late: [] });
        writeRetainedDraft(retainedDraftKey(app, emergencyChecklistSurface, item, 'organization'), {
          value: { steps: kept.steps, notes: kept.notes }, uncertain: false, failed: null, attempt: null, basis: JSON.stringify({ steps: kept.overSteps, notes: kept.over }),
        });
        setScenarioId(kept.scenarioId);
        return;
      }
      const now = model.emergencyChecklists.find((entry) => entry.scenario === kept.scenarioId && (!entry.memberUserId || entry.memberUserId === model.viewerUserId));
      if (kept.over !== (now?.notes ?? '')) return;
      returned.current = kept;
      setScenarioId(kept.scenarioId);
      if (kept.scenarioId === scenarioId) checklistDraft.set({ steps: kept.steps, notes: kept.notes });
    });
  const savedWork: RightsWork = { notes: savedNotes, completedSteps: savedStepList };
  const liveWorkRef = useRef<RightsWork>({ notes, completedSteps: steps });
  liveWorkRef.current = { notes, completedSteps: steps };
  const unreadRef = useRef(unread);
  unreadRef.current = unread;
  const scenarioIdRef = useRef(scenarioId);
  scenarioIdRef.current = scenarioId;
  // Which text the form shows is asked at every reading, never remembered from an
  // answer: decideRightsText holds the whole rule. Once for each reading: typing is
  // no news, nor is what another open screen of this form has typed or read.
  useEffect(() => {
    // While the session is checked the words are hidden, and nothing is decided.
    if (!checklistDraft.shown || !inFront) return;
    const held = readRetainedDraft(checklistKey);
    const track = readSheetWords(trackKey);
    if (unread) {
      // What words were typed over means nothing without the words.
      if (!held && track && !track.sent.length && !track.late.length) retireRetainedDraft(trackKey);
      return;
    }
    const stored: RightsWork = { notes: savedNotes, completedSteps: savedStepList };
    const kept = returned.current?.scenarioId === scenarioId ? returned.current : null;
    if (kept) {
      returned.current = null;
      putTrack(stored);
      checklistDraft.set({ steps: kept.steps, notes: kept.notes });
      return;
    }
    // An alert on its way brings a reading of its own.
    if (alerting) return;
    const decidedNow = rightsTracker.decided.get(model) ?? new Set<string>();
    // Words from a page that was not read were typed over nothing this one shows.
    if (decidedNow.has(scenarioId) && !track?.before.unread) return;
    rightsTracker.decided.set(model, decidedNow.add(scenarioId));
    if (!held && (!track || sameWork(track.before, stored))) {
      dropKeptWork(scenarioId, stored);
      if (track && !track.sent.length && !track.late.length) retireRetainedDraft(trackKey);
      return;
    }
    // The page still shows the text from before what was sent: that is no news about it.
    if (track && sentNew(track) && sameWork(track.before, stored) && !track.sent.some((item) => sameWork(item.work, stored))) return;
    const basis = held?.value.basis ? JSON.parse(held.value.basis) as { steps: number[]; notes: string } : null;
    const known: RightsTrack = track ?? { before: basis ? { notes: basis.notes, completedSteps: basis.steps } : stored, sent: [], late: [] };
    const decided = decideRightsText(held ? { notes: held.value.value.notes, completedSteps: held.value.value.steps } : null, known, stored);
    // An older save was stored over what an alert had carried.
    const went = rightsTracker.wentAlong[scenarioId];
    const landed = known.sent.findLastIndex((item) => sameWork(item.work, stored));
    const overtaken = went?.newest && !sameWork(went.work, stored)
      && (known.late.some((work) => sameWork(work, stored)) || (landed >= 0 && known.sent.slice(landed + 1).some((item) => item.work === went.work)));
    if (overtaken) {
      went.newest = false;
      const inForm = holdsTypedWork({ notes: `${decided.work.notes}\n${stored.notes}`, completedSteps: went.work.completedSteps }, went.work);
      const alertNotes = went.work.notes;
      // Other words are in the form by now: what the alert carried stays readable until closed.
      if (alertNotes.trim() && !inForm) leftDraft.set((left) => ({ ...left, words: [...new Set([...left.words, alertNotes])] }));
    }
    // A card with the stored text closes only where the form shows that text.
    if (decided.form === 'stored') dropKeptWork(scenarioId, stored);
    if (decided.form === 'typed') {
      const on = JSON.stringify(emptyChecklist);
      if (held?.value.basis !== on) {
        writeRetainedDraft(checklistKey, { value: { steps: decided.work.completedSteps, notes: decided.work.notes }, uncertain: false, failed: null, attempt: null, basis: on });
      }
    } else {
      // Without a place to keep the typed words they stay where they are.
      if (decided.choose && !keepTypedWork(scenarioId, decided.typed)) { decidedNow.delete(scenarioId); return; }
      // A space or a new line at the end is where the member is writing on.
      if (held && !decided.choose && sameWork(decided.typed, stored) && held.value.value.notes !== savedNotes) {
        writeRetainedDraft(checklistKey, { ...held.value, basis: JSON.stringify(emptyChecklist) });
        if (trackKey) writeSheetWords(trackKey, decided.track);
        return;
      }
      if (held) retireRetainedDraft(checklistKey);
    }
    if (!trackKey || JSON.stringify(track) === JSON.stringify(decided.track)) return;
    if (decided.form === 'stored' && !decided.track.sent.length && !decided.track.late.length) retireRetainedDraft(trackKey);
    else writeSheetWords(trackKey, decided.track);
  }, [savedNotes, savedStepList, scenarioId, checklistKey, trackKey, checklistDraft, dropKeptWork, emptyChecklist, leftDraft, putTrack, rightsTracker, keepTypedWork, unread, alerting, model, inFront]);
  // The alert says which saved text these notes and steps were written over.
  // When another one is stored by now, on the website for example, the server
  // sends the alert, leaves that one and says so (record 16060): the form then shows
  // it, and what was typed here stands above it until the person chooses.
  const kept = keptDraft.shown && !unread ? keptDraft.value : null;
  const typedHere = kept && !(sameWork(kept, savedWork) && sameWork({ notes, completedSteps: steps }, savedWork)) ? kept : null;
  // While both texts are shown, the saved one below is not written over.
  const choosing = Boolean(typedHere) && sameWork({ notes, completedSteps: steps }, savedWork);
  // Nor is a text this phone has not seen before, in the moment before it is decided.
  const heldTrack = readSheetWords(trackKey);
  const undecided = heldTrack !== null && (heldTrack.before.unread === true || !rightsTracker.decided.get(model)?.has(scenarioId)) && !knowsStored(heldTrack, savedWork) && !sameWork({ notes, completedSteps: steps }, savedWork);
  // An unread page has nothing to choose between, so the words of a choice that is
  // still open stand in the form there and go with an alert.
  useEffect(() => {
    const words = unread && inFront && checklistDraft.shown && keptDraft.shown ? keptDraft.value : null;
    if (!words || words.extra?.length || readRetainedDraft(checklistKey)) return;
    putTrack({ ...NOTHING_SAVED, unread: true });
    checklistDraft.set({ steps: words.completedSteps, notes: words.notes });
    keptDraft.discard();
  }, [checklistDraft, checklistKey, inFront, keptDraft, putTrack, unread]);
  const goOnWith = (typed: boolean) => {
    if (!typedHere) return;
    putTrack(savedWork);
    // Words that go neither into the form nor are saved stay readable until closed.
    const left = [...(typed ? typedHere.extra ?? [] : []),
      ...(notes.trim() && notes !== savedNotes && !holdsLines(typedHere.notes, notes) ? [notes] : [])];
    if (typed) {
      checklistDraft.set({ steps: typedHere.completedSteps, notes: typedHere.notes });
    } else checklistDraft.discard();
    keptDraft.discard();
    if (left.length) leftDraft.set({ ...leftDraft.value, words: [...new Set([...leftDraft.value.words, ...left])] });
  };
  const along = rightsTracker.wentAlong[scenario.id];
  const withAlert: RightsWork | null = along?.on === model ? along.work
    : saved?.status === 'alerted' && checklistDraft.shown && (notes !== savedNotes || steps.join(',') !== savedSteps) ? savedWork : null;
  const alertPlacement: SavePlacement = `alert:${scenario.id}`;
  const resolve = (shown: AlertPair) => {
    void commit(
      () => adapter.resolveEmergencyChecklist(actor, shown.id, shown.attemptId),
      'Emergency alert resolved.',
      undefined,
      `resolve:${shown.id}`,
      shown,
    );
  };
  // Record 13805: an alert that told nobody can be sent again, and says what to do meanwhile.
  const unreached = reachedNobody(saved);
  const alerted = saved?.status === 'alerted' && !unreached;
  const administrator = t('Your campaign Admin can name a committee member.');
  const meanwhile = !unreached ? [] : scenario.id === 'disciplinary_meeting'
    ? [t('Read the script out loud and ask for a coworker to be present; the employer may say no. Reach an organizer or, if a union is already recognized, its representative. Your campaign Admin can name a committee member.')]
    : [...scenario.steps.slice(scenario.id === 'unsafe_work' ? 0 : 1, 2).map((step: string) => catalogLabel(step)), administrator];
  const alertFailure = renderSaveFailure?.(alertPlacement);
  // The member may have gone to another situation before the answer came.
  const failedElsewhere = EMERGENCY_SCENARIOS.filter((entry: { id: string }) => entry.id !== scenario.id)
    .map((entry: { id: string }) => renderSaveFailure?.(`checklist:${entry.id}`) ?? renderSaveFailure?.(`alert:${entry.id}`) ?? renderSaveFailure?.(`resolve:${ownChecklist(model, entry.id)?.id}`))
    .find(Boolean) ?? null;
  const checklistFailure = renderSaveFailure?.(`checklist:${scenario.id}`) ?? alertFailure
    ?? (saved ? renderSaveFailure?.(`resolve:${saved.id}`) : null) ?? null;
  const runChecklistWrite = (work: (submittedEntry: SubmittedDraft) => Promise<unknown>, success: SuccessMessage, placement: SavePlacement, submitted: () => RightsWork, keepOnNewer = false) => {
    // Kept words that are not on screen are not part of this send.
    const submittedEntry: SubmittedDraft = { current: checklistDraft.shown ? readRetainedDraft(checklistKey) : null };
    unconfirmedDraft.current = submittedEntry.current;
    let keptNewer = false;
    void commit(async () => {
      try {
        const answer: unknown = await work(submittedEntry);
        keptNewer = keepOnNewer && Boolean((answer as { newerKept?: boolean } | null)?.newerKept);
        // Words that were not saved with the alert stay for the next reading.
        if (!mounted.current && !keptNewer && submittedEntry.current) settleRetainedDraft(submittedEntry.current, null);
        return answer;
      } catch (error) {
        if (storedNothing(error) && unconfirmedDraft.current === submittedEntry.current) unconfirmedDraft.current = null;
        throw error;
      }
    }, success, undefined, placement).then((savedOk) => {
      if (savedOk && !keptNewer) checklistDraft.saved({ steps: submitted().completedSteps, notes: submitted().notes });
    });
  };
  const storedNothing = (error: unknown) => needsStepUp(error) || provesNothingSaved(error) || needsAlertReview(error);
  // What this phone sent stands beside what the words were typed over until a reading
  // shows it: `stored` once the server says so, gone when it says that it is not.
  const changeSent = (key: typeof trackKey, change: (sent: RightsTrack['sent']) => RightsTrack['sent']) => {
    const track = readSheetWords(key);
    if (key && track) writeSheetWords(key, { ...track, sent: change(track.sent) });
  };
  const markStored = (key: typeof trackKey, work: RightsWork) => changeSent(key, (sent) => sent.map((item) => (item.work === work ? { work, stored: true } : item)));
  const forgetSent = (key: typeof trackKey, work: RightsWork) => changeSent(key, (sent) => sent.filter((item) => item.work !== work));
  const saveProgress = () => {
    const saving = scenario.id;
    const work: RightsWork = { notes, completedSteps: steps };
    if (!readSheetWords(trackKey)) putTrack(savedWork);
    changeSent(trackKey, (sent) => [...sent, { work, stored: false }]);
    // From here on this text is the newest one, not what an earlier alert carried.
    const went = rightsTracker.wentAlong[saving];
    if (went) went.newest = false;
    runChecklistWrite(async () => {
      try {
        const result: unknown = await adapter.saveEmergencyChecklist(actor, { scenario: saving, completedSteps: work.completedSteps, notes: work.notes });
        markStored(trackKey, work);
        return result;
      } catch (error) {
        if (storedNothing(error)) forgetSent(trackKey, work);
        throw error;
      }
    }, 'Checklist progress saved.', `checklist:${saving}`, () => work);
  };
  const sendAlert = () => {
    const alerted = scenario.id;
    const wasShown = checklistDraft.shown;
    const alertedTrackKey = retainedDraftKey(app, emergencyChecklistTrackSurface, JSON.stringify([draftScope, alerted]), 'organization');
    const alertedChecklistKey = retainedDraftKey(app, emergencyChecklistSurface, JSON.stringify([draftScope, alerted]), 'organization');
    // While the app checks the session again the form hides what was typed. The words
    // are still held for this person and place, and an alert never goes without them.
    const typedHeld = (): RightsWork | null => {
      const held = readSheetWords(alertedChecklistKey);
      if (!held) return null;
      // What the member did not touch follows the page, as in the form when it is shown.
      const words = unread || !held.basis ? held.value
        : rebaseUntouched(held.value, JSON.parse(held.basis) as typeof held.value, emptyChecklist);
      return { notes: words.notes, completedSteps: words.steps };
    };
    let work: RightsWork = (wasShown ? null : typedHeld()) ?? { notes: notes.slice(0, notesMax), completedSteps: steps };
    // Null: nothing was read, so nobody knows what these words are written over. An
    // unread form without a draft can still show what an earlier one stood on.
    const standsOn: RightsWork = { notes: emptyChecklist.notes, completedSteps: emptyChecklist.steps };
    const track: RightsTrack = readSheetWords(alertedTrackKey) ?? { before: unread ? { ...standsOn, unread: true } : savedWork, sent: [], late: [] };
    const known = writtenOver(track);
    let over: RightsWork | null = known.over.unread && isBlankWork(known.over) ? null : { notes: known.over.notes, completedSteps: known.over.completedSteps };
    const { sent } = known;
    const typedNow = (): RightsWork => {
      const held = typedHeld();
      if (held) return held;
      // Without a draft an unread form shows what it stands on: nothing typed, or taken
      // out since. Once the page is read, here or on one opened over it, the words
      // may stand in the choice instead.
      return mounted.current && inFrontRef.current && unreadRef.current && scenarioIdRef.current === alerted && sheetWordsAreHeld(alertedChecklistKey) ? liveWorkRef.current : work;
    };
    const carry = (next: RightsWork) => {
      changeSent(alertedTrackKey, (items) => items.map((item) => (item.work === work ? { work: next, stored: false } : item)));
      work = next;
      rightsTracker.lastAlert[alerted] = work;
    };
    // Once the saved notes were read, the alert leaves nothing of them out, whatever
    // the form was typed over: the typed words go first, the saved ones below, and
    // the form holds both. What does not fit stays readable.
    const readFirst = async (submittedEntry: SubmittedDraft) => {
      const saved = await readSavedFirst(alerted);
      // Words typed while it was read go with the alert.
      carry(typedNow());
      if (!saved) return;
      over = saved;
      const trackNow = readSheetWords(alertedTrackKey);
      if (alertedTrackKey && trackNow) writeSheetWords(alertedTrackKey, { ...trackNow, before: saved });
      if (isBlankWork(saved) || sameWork(saved, work)) { carry(work); return; }
      const { rest, ...joined } = isBlankWork(work) ? { ...saved, rest: '' } : withSavedBelow(work, saved, t('[Older notes cut here: too long.]'), notesMax);
      carry(joined);
      const held = readSheetWords(alertedChecklistKey);
      if (held && alertedChecklistKey) {
        const both = { ...held, value: { steps: joined.completedSteps, notes: joined.notes } };
        const entry = writeRetainedDraft(alertedChecklistKey, both);
        // Hidden while the session is checked: the form holds both once it is shown again.
        if (!entry) writeSheetWords(alertedChecklistKey, both);
        if (unconfirmedDraft.current === submittedEntry.current) unconfirmedDraft.current = entry;
        if (entry) submittedEntry.current = entry;
      }
      if (rest) {
        const leftKey = retainedDraftKey(app, emergencyChecklistLeftSurface, JSON.stringify([draftScope, alerted]), 'organization');
        const left = readSheetWords(leftKey)?.value ?? NOTHING_LEFT;
        // Something cut from an earlier alert stays until it is closed.
        if (leftKey) writeSheetWords(leftKey, { value: { ...left, cut: joinCut(left.cut, rest) }, uncertain: false, failed: null, attempt: null, basis: null });
      }
    };
    if (alertedTrackKey) writeSheetWords(alertedTrackKey, { ...track, sent: [...track.sent, { work, stored: false }] });
    rightsTracker.lastAlert[alerted] = work;
    runChecklistWrite(async (submittedEntry) => {
      if (unread) await readFirst(submittedEntry);
      const result: { newerKept?: boolean } | null = await adapter.alertEmergencySteward(actor, { scenario: alerted, ...work, over, sent }).catch((error: unknown) => {
        // A replay confirms only the earlier operation, and a refusal none: what
        // did not arrive is not a text that may still be stored.
        if (storedNothing(error)) {
          forgetSent(alertedTrackKey, work);
          delete rightsTracker.lastAlert[alerted];
        }
        throw error;
      });
      delete rightsTracker.lastAlert[alerted];
      if (result?.newerKept) {
        forgetSent(alertedTrackKey, work);
        const went = rightsTracker.wentAlong[alerted];
        if (went) went.newest = false;
        // The server kept something newer: the choice opens now, whenever the page is read.
        const live = typedNow();
        if (!sameWork(live, over ?? NOTHING_SAVED)) keepTypedWork(alerted, live);
      } else {
        markStored(alertedTrackKey, work);
        rightsTracker.wentAlong[alerted] = { work, on: model, newest: true };
      }
      return result;
    }, (result) => ((result as { newerKept?: boolean } | null)?.newerKept ? ALERT_KEPT_NEWER : ALERT_SENT), alertPlacement, () => work, true);
  };
  const checklistWaiting = wordsAreWaiting(checklistKey, unconfirmedDraft.current);
  // Against what the form stands on: a page that was not read knows no saved notes.
  const notesWait = checklistWaiting && notes !== emptyChecklist.notes;
  const stepsWait = checklistWaiting && JSON.stringify(steps) !== JSON.stringify(emptyChecklist.steps);
  const checklistActions = <>{checklistDraft.shown && !typedHere && !undecided && !unread ? <Button label={t('Save progress')} busy={busy} onPress={saveProgress} disabled={disabled || busy} disabledReason={disabled ? t('An earlier change is not confirmed yet. Press Refresh first.') : undefined} /> : null}<Button label={t(alerted ? 'Committee alerted' : 'Alert a committee member now')} variant="danger" disabled={alerted} disabledReason={alerted ? t('A committee member was alerted. Press Mark alert resolved once it is handled.') : undefined} busy={alerting} onPress={() => {
      Alert.alert(catalogLabel(STEWARD_ALERT_CONFIRMATION.title), catalogLabel(STEWARD_ALERT_CONFIRMATION.body), [
        { text: catalogLabel(STEWARD_ALERT_CONFIRMATION.cancelLabel), style: 'cancel' },
        { text: catalogLabel(STEWARD_ALERT_CONFIRMATION.confirmLabel), style: 'destructive', onPress: sendAlert },
      ]);
    }} />
    {/* The page and the keyboard dock share these actions. A press held on one
        alert ends when a newer one takes its place; the notes stay. */}
    {saved?.status === 'alerted' ? <Button key={JSON.stringify([loginID, checklistKey?.id, alertPairKey(saved)])} label={t('Mark alert resolved')} variant="secondary" disabled={disabled || (busy)} disabledReason={disabled ? t('An earlier change is not confirmed yet. Press Refresh first.') : t('Wait for the current action to finish.')} onPress={() => resolve(saved)} /> : null}</>;
  // Record 12874, area 8 (ios-member-129): the three situations stack one to a row.
  const scenarioCell = chipCell(EMERGENCY_SCENARIOS.map((entry: { label: string }) => catalogLabel(entry.label)));
  return <View style={styles.section}>
    <View accessibilityRole="radiogroup" style={styles.choiceRow}>{EMERGENCY_SCENARIOS.map((entry: { id: string; label: string }, index: number, choices: readonly unknown[]) => <Pressable
      key={entry.id}
      accessibilityRole="radio" accessibilityLabel={radioChoiceLabel(t('Emergency scenario'), catalogLabel(entry.label), index, choices.length, t)}
      accessibilityState={{ selected: scenario.id === entry.id }}
      onPress={() => { setScenarioId(entry.id); void haptics.select(); }}
      style={[styles.choice, scenarioCell, { backgroundColor: scenario.id === entry.id ? theme.secondary : theme.card, borderColor: scenario.id === entry.id ? theme.ring : theme.border }]}
    ><Text style={[{ color: theme.foreground }, scenarioCell ? styles.centered : null]}>{catalogLabel(entry.label)}</Text></Pressable>)}</View>
    {failedElsewhere}
    <Card hero>
      <Heading level={2}>{t('Emergency rights checklist')}</Heading>
      <Body muted>{catalogLabel(scenario.summary)}</Body>
      {/* Record 12808 (ios-member-293): progress and the alert's state are a status
          line of pills, not two loose sentences. */}
      <View style={styles.statusRow}>
        <StatusPill label={t('{checked} of {total} steps checked', { checked: steps.length, total: scenario.steps.length })} tone={steps.length === 0 ? 'neutral' : steps.length >= scenario.steps.length ? 'ok' : 'info'} />
        {unreached ? <StatusPill label={t('No committee member notified')} tone="due" /> : saved?.status === 'alerted' ? <StatusPill label={t('Committee alerted')} tone="due" />
          : saved?.status === 'resolved' ? <StatusPill label={t('Alert resolved')} tone="ok" /> : null}
      </View>
    </Card>
    {typedHere ? <Card accent={theme.statusDue}>
      <Heading level={3}>{t('What you typed here')}</Heading>
      <Body muted>{t('Something newer was saved, for example on another device, and it is shown below. Choose which one to go on with. Nothing is saved until you press Save progress.')}</Body>
      <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Private incident notes')}</Text>
      {typedHere.extra?.map((earlierNote, index) => <Body key={`extra-${index}`}>{earlierNote}</Body>)}
      <Body>{typedHere.notes.trim() || t('Nothing')}</Body>
      <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Steps checked')}</Text>
      {typedHere.completedSteps.length === 0 ? <Body>{t('Nothing')}</Body>
        : scenario.steps.map((step: string, index: number) => (typedHere.completedSteps.includes(index) ? <Body key={step}>{`${index + 1}. ${catalogLabel(step)}`}</Body> : null))}
      <Button label={t('Go on with what I typed')} onPress={() => goOnWith(true)} />
      <Button label={t('Go on with what is saved')} variant="secondary" onPress={() => goOnWith(false)} />
    </Card> : null}
    {leftDraft.shown && leftDraft.value.cut ? <Card>
      <Body>{t('This part of your older notes did not fit in the alert, so it is not saved with it. Copy it if you need it.')}</Body>
      <Text selectable style={[styles.selectable, { color: theme.foreground }]}>{leftDraft.value.cut}</Text>
      <Button label={t('Close')} variant="secondary" onPress={() => { if (leftDraft.value.words.length) leftDraft.set({ words: leftDraft.value.words, cut: undefined }); else leftDraft.discard(); }} />
    </Card> : null}
    {leftDraft.shown && leftDraft.value.words.length ? <Card>
      <Heading level={3}>{t('What you typed here')}</Heading>
      {leftDraft.value.words.map((words) => <Body key={words}>{words}</Body>)}
      <Button label={t('Close')} variant="secondary" onPress={() => { if (leftDraft.value.cut) leftDraft.set({ words: [], cut: leftDraft.value.cut }); else leftDraft.discard(); }} />
    </Card> : null}
    {unread ? <Body>{t('This page has not read what you saved before, so it is not shown here. An alert from here carries what you write below. It can replace notes you saved earlier for this situation.')}</Body> : null}
    {model.staff && !alertsLead ? <StewardAlertResponses alerts={openStewardAlertRows(model)} disabled={disabled} busy={busy} onResolve={onResolve} failure={(id) => renderSaveFailure?.(`resolve:${id}`)} /> : null}
    {scenario.steps.map((step: string, index: number) => !checklistDraft.shown ? <Body key={step}>{catalogLabel(step)}</Body> : /* blocked-control: only while the card above asks which of two texts to go on with; it says so */ <Pressable key={step} disabled={choosing} accessibilityRole="checkbox" accessibilityState={{ checked: steps.includes(index), disabled: choosing }} onPress={() => setSteps((current) => current.includes(index) ? current.filter((value) => value !== index) : [...current, index].sort())} style={({ pressed }) => [styles.check, { backgroundColor: theme.card, borderColor: steps.includes(index) ? theme.ring : theme.border, opacity: pressed ? 0.82 : 1 }]}><StepMark done={steps.includes(index)} /><Body style={styles.checkText}>{`${index + 1}. ${catalogLabel(step)}`}</Body></Pressable>)}
    <KeptWordsLine kept={stepsWait && !notesWait && 'save'} />
    {/* What went out with the alert stays readable beside words typed since, and
        always while the page could not be read again after it. */}
    {withAlert ? <View style={styles.revealBlock}>
      <Heading level={3}>{t('Saved with this alert')}</Heading>
      <Body>{withAlert.notes || t('No notes saved.')}</Body>
      <Body muted>{t('{done} of {total} checklist steps saved.', { done: withAlert.completedSteps.length, total: scenario.steps.length })}</Body>
      {scenario.steps.map((step: string, index: number) => withAlert.completedSteps.includes(index) ? <Body key={index}>{catalogLabel(step)}</Body> : null)}
    </View> : null}
    <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Private incident notes')}</Text>
    <Body muted>{catalogLabel(INCIDENT_NOTES_READERS)}</Body>
    {/* What is said of saved notes must not seem to cover words that are not saved. */}
    {notesWait ? <Body muted>{`${t('Not saved yet.')} ${catalogLabel(INCIDENT_NOTES_RETENTION)}`}</Body> : <Body muted>{catalogLabel(INCIDENT_NOTES_RETENTION)}</Body>}
    {/* Record 12808 (ios-member-297, ios-committee member-357, ios-coordinator-376): the one
        safety line is a notice, not the third grey sentence of four. */}
    <Notice announce={false}>{catalogLabel(NOT_FOR_EMERGENCIES)}</Notice>
    <Body muted>{notesHint}</Body>
    <View {...notesReveal.block} style={styles.revealBlock}>
    {checklistDraft.shown ? <>
    <TextInput accessibilityLabel={t('Private incident notes')} accessibilityHint={keptWordsHint(t, notesWait && 'save', notesHint)} multiline editable={!choosing} maxLength={notesMax} value={notes} onChangeText={setNotes} placeholder={t('Private incident notes')} placeholderTextColor={theme.quietForeground} style={[styles.input, styles.multiline, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} {...notesReveal.field} />
    <LengthCounter value={notes} max={notesMax} />
    <KeptWordsLine kept={notesWait && 'save'} />
    </> : null}
    {/* Record 11096: when the page cannot lift these clear of the keyboard,
        they dock on its top edge and these copies are hidden from screen
        readers meanwhile. */}
    <View style={styles.actions} {...notesReveal.hiddenWhileDocked}>{checklistActions}</View>
    {/* The save failure goes with the docked actions, not under the dock
        (pull request 11098). */}
    <DockedActions docked={notesReveal.docked} notice={checklistFailure}>{checklistActions}</DockedActions>
    {checklistFailure ? <View {...notesReveal.hiddenWhileDocked}>{savedHere ? checklistFailure : <InSight>{checklistFailure}</InSight>}</View> : null}
    {unreached ? <View style={styles.revealBlock}>
      {alertFailure ? null : <Notice announce={false}>{t(typedHere || !sameWork({ notes, completedSteps: steps }, savedWork) ? 'No committee member could be notified.' : ALERT_REACHED_NOBODY)}</Notice>}
      {meanwhile.map((line) => <Body key={line}>{line}</Body>)}
    </View> : null}
    </View>
    {copyAction}
  </View>;
}

function accommodationStatusLabel(status: string) {
  switch (status) {
    case 'submitted': return 'Request submitted';
    case 'under_review': return 'Request under review';
    case 'approved': return 'Request approved';
    case 'denied': return 'Request denied';
    case 'withdrawn': return 'Request withdrawn';
    default: return 'Request status unavailable';
  }
}

function AccommodationPanel({ draftScope = '', historyDay, model, actor, adapter, busy, disabled, commit, renderSaveFailure }: PanelProps) {
  const descriptionMax = 4000;
  const app = useApp();
  const theme = useTheme();
  const { t } = useNativeUi();
  const requestKey = useRetainedDraftKey(app, accommodationRequestSurface, draftScope, 'organization');
  const requestDraft = useRetainedDraft({
    surface: accommodationRequestSurface,
    item: draftScope,
    empty: EMPTY_ACCOMMODATION_REQUEST,
    fresh: true,
    scope: 'organization',
  });
  const requestType = requestDraft.value.requestType;
  const description = requestDraft.value.description;
  const setRequestType = (next: string) => requestDraft.set({ requestType: next });
  const setDescription = (update: string | ((current: string) => string)) => {
    requestDraft.set((current) => ({ ...current, description: typeof update === 'function' ? update(current.description) : update }));
  };
  const mounted = useRef(true);
  const unconfirmedRequest = useRef<RetainedDraftEntry<Held<{ requestType: string; description: string }>> | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (unconfirmedRequest.current) settleRetainedDraft(unconfirmedRequest.current, null);
    };
  }, []);
  const typedSend = useStepUpText<{ requestType: typeof requestType; description: string }>('support-request',
    () => (description.trim() ? { requestType, description } : null), (kept) => { requestDraft.set({ requestType: kept.requestType, description: kept.description }); });
  const descriptionHint = t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: descriptionMax });
  // Record 11071: the request lifts Submit request with it above the keyboard.
  const block = useKeyboardRevealBlocks();
  const descriptionReveal = block('description', { dock: true });
  const withdraw = (requestId: string) => {
    void commit(() => adapter.transitionAccommodation(actor, { requestId, status: 'withdrawn' }), 'Request status updated.');
  };
  const submissionFailure = renderSaveFailure?.('accommodation-submit');
  const requestWaits = wordsAreWaiting(requestKey, unconfirmedRequest.current) && description.trim() !== '';
  const submitRequest = <Button label={t('Submit request')} busy={busy} disabled={disabled || (!description.trim())}
    disabledReason={description.trim() ? undefined : t('Describe the request first.')}
    onPress={() => {
      const submitted = description;
      const submittedEntry = readRetainedDraft(requestKey);
      unconfirmedRequest.current = submittedEntry;
      void commit(
        () => typedSend((typed) => typed.description === submitted, async () => {
          try {
            const answer: unknown = await adapter.createAccommodation(actor, { requestType, description: submitted.trim() });
            if (!mounted.current && submittedEntry) settleRetainedDraft(submittedEntry, null);
            return answer;
          } catch (error) {
            if ((needsStepUp(error) || provesNothingSaved(error)) && unconfirmedRequest.current === submittedEntry) {
              unconfirmedRequest.current = null;
            }
            throw error;
          }
        }),
        'Accommodation request submitted.', undefined, 'accommodation-submit',
      ).then((saved) => {
        if (saved) requestDraft.set((current) => current.description === submitted ? EMPTY_ACCOMMODATION_REQUEST : current);
      });
    }} />;
  return <View style={styles.section}><Card><Heading level={2}>{t('Accommodation request')}</Heading><Body muted>{t('Describe the requested change. Do not add a diagnosis or medical record unless the process specifically requires it.')}</Body>
    {requestDraft.shown ? <>
    <View accessibilityRole="radiogroup" style={styles.choiceRow}>{
      ACCOMMODATION_TYPES.map((value, index, choices) => {
        const name = choiceLabel(accommodationTypes, value, t);
        return <Pressable key={value} accessibilityRole="radio"
          accessibilityLabel={radioChoiceLabel(t('Accommodation type'), name, index, choices.length, t)}
          accessibilityState={{ selected: requestType === value }} onPress={() => setRequestType(value)}
          style={[styles.choice, { backgroundColor: requestType === value ? theme.secondary : theme.card, borderColor: requestType === value ? theme.ring : theme.border }]}>
          <Text style={{ color: theme.foreground }}>{name}</Text>
        </Pressable>;
      })
    }</View>
    <Body muted>{descriptionHint}</Body>
    <View {...descriptionReveal.block} style={styles.revealBlock}>
    <TextInput accessibilityLabel={t('Requested accommodation')} accessibilityHint={keptWordsHint(t, requestWaits && 'send', descriptionHint)} multiline maxLength={descriptionMax} value={description} onChangeText={setDescription} placeholder={t('Requested change or support')} placeholderTextColor={theme.quietForeground} style={[styles.input, styles.multiline, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} {...descriptionReveal.field} />
    <LengthCounter value={description} max={descriptionMax} />
    <KeptWordsLine kept={requestWaits && 'send'} />
    {!descriptionReveal.docked ? submissionFailure : null}
    <View {...descriptionReveal.hiddenWhileDocked}>{submitRequest}</View>
    <DockedActions docked={descriptionReveal.docked} notice={submissionFailure}>{submitRequest}</DockedActions>
    </View>
    </> : null}</Card>
    <Heading level={2}>{t('Request history · {count}', { count: model.accommodations.length })}</Heading>
    {model.accommodations.length === 0 ? <StateMessage title={t('No accommodation requests')} body={t('A submitted request and each status change will appear here.')} /> : model.accommodations.map((item) => {
      const reveal = block(`accommodation:${item.id}`, { dock: true });
      const failure = renderSaveFailure?.(`accommodation:${item.id}`);
      const typeLabel = Object.hasOwn(accommodationTypes, item.requestType)
        ? t(accommodationTypes[item.requestType]!)
        : t('Request type unavailable');
      return <Card key={item.id} testID="accommodation-request">
      <Body muted>
        {item.memberLabel} · {typeLabel} · {historyDay?.(item.submittedAt) ?? t('Date unavailable')}
      </Body>
      <Heading level={3} testID="accommodation-request-status">{t(accommodationStatusLabel(item.status))}</Heading><Body>{item.description}</Body>{item.staffNote ? <Body muted>{item.status === 'denied' ? t('Reason: {reason}', { reason: item.staffNote }) : item.staffNote}</Body> : null}
      {item.status !== 'submitted' ? <AccommodationHistory item={item} actor={actor} adapter={adapter} /> : null}
      {item.memberUserId === model.viewerUserId && ['submitted', 'under_review'].includes(item.status) ? <Button label={t('Withdraw request')} variant="destructive" disabled={disabled || (busy)} disabledReason={busy ? t('Saving…') : disabled ? t('An earlier change is not confirmed yet. Press Refresh first.') : undefined} onPress={() => withdraw(item.id)} /> : null}
      {model.staff && model.supportAccess.mode === 'steward' && item.canReview === true && item.status !== 'withdrawn' ? <AccommodationStaffDecision draftScope={draftScope} item={item} actor={actor} adapter={adapter} busy={busy} disabled={disabled} commit={commit} failure={failure} reveal={reveal} /> : null}
    </Card>; })}</View>;
}

type AccommodationItem = Workspace['accommodations'][number];
type AccommodationHistoryRow = { fromStatus: string; toStatus: string; role: string; changedAt: string; hasReason: boolean };

// Record 14110 (the phone part of record 13840):
// staff who may review a request set its status, and change it after an
// outcome, as on the website; the server allows any change but from Withdrawn.
// A denial needs a written reason the member reads, so Deny waits for one and
// says why. The field starts from the saved note or reason, since a change
// saves the field as the request's note. A refused or unconfirmed denial keeps
// the typed reason.
function AccommodationStaffDecision({ draftScope = '', item, actor, adapter, busy, disabled, commit, failure, reveal }: Pick<PanelProps, 'draftScope' | 'actor' | 'adapter' | 'busy' | 'disabled' | 'commit'> & {
  item: AccommodationItem; failure: ReactNode; reveal: ReturnType<ReturnType<typeof useKeyboardRevealBlocks>>;
}) {
  const app = useApp();
  const theme = useTheme();
  const { t } = useNativeUi();
  const decided = item.status === 'approved' || item.status === 'denied';
  const [changing, setChanging] = useBusinessDraftState(false, `accommodation-change:${item.id}`);
  const decisionItem = JSON.stringify([draftScope, item.id]);
  const decisionKey = useRetainedDraftKey(app, accommodationDecisionSurface, decisionItem, 'organization');
  const decisionDraft = useRetainedDraft({
    surface: accommodationDecisionSurface,
    item: decisionItem,
    empty: EMPTY_ACCOMMODATION_DECISION,
    fresh: true,
    scope: 'organization',
  });
  const note = decisionDraft.value.note;
  const setNote = (next: string) => decisionDraft.set({ note: next === item.staffNote ? null : next });
  const mounted = useRef(true);
  const unconfirmedDecision = useRef<RetainedDraftEntry<Held<{ note: string | null }>> | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (unconfirmedDecision.current) settleRetainedDraft(unconfirmedDecision.current, null);
    };
  }, []);
  const value = note ?? item.staffNote;
  const reasonMissing = !value.trim();
  const transition = (status: 'under_review' | 'approved' | 'denied') => {
    const sent = value;
    const submittedEntry = readRetainedDraft(decisionKey);
    unconfirmedDecision.current = submittedEntry;
    const write = async () => {
      try {
        const answer: unknown = await adapter.transitionAccommodation(actor, { requestId: item.id, status, staffNote: sent });
        if (!mounted.current && submittedEntry) settleRetainedDraft(submittedEntry, null);
        return answer;
      } catch (error) {
        if ((needsStepUp(error) || provesNothingSaved(error)) && unconfirmedDecision.current === submittedEntry) {
          unconfirmedDecision.current = null;
        }
        throw error;
      }
    };
    void commit(
      status === 'denied' ? () => write().catch((error: unknown) => { throw accommodationDenialFailure(error); }) : write,
      'Request status updated.', undefined, `accommodation:${item.id}`,
    ).then((saved) => {
      if (!saved) return;
      decisionDraft.set((current) => current.note === null || current.note === sent ? EMPTY_ACCOMMODATION_DECISION : current);
      setChanging(false);
    });
  };
  // Why a status control waits: another change is saving, or an earlier one
  // is unconfirmed and the screen's Refresh comes first.
  const held = busy ? t('Saving…') : disabled ? t('An earlier change is not confirmed yet. Press Refresh first.') : undefined;
  if (!decisionDraft.shown) return null;
  if (decided && !changing && note === null) {
    return <Button label={t('Update status')} accessibilityLabel={t('Update status for {name}', { name: item.memberLabel })} variant="secondary" expanded={false}
      disabled={disabled || busy} disabledReason={held} onPress={() => setChanging(true)} />;
  }
  const noteWaits = wordsAreWaiting(decisionKey, unconfirmedDecision.current);
  const denialHint = t('A denial needs a written reason. The worker reads it on the request.');
  return <View {...reveal.block} style={styles.revealBlock}>
    <TextInput {...reveal.field} accessibilityLabel={t('Accommodation staff note')} accessibilityHint={keptWordsHint(t, noteWaits && 'save', denialHint)} multiline maxLength={2000}
      value={value} onChangeText={setNote}
      placeholder={t('Staff update')} placeholderTextColor={theme.quietForeground}
      style={[styles.input, styles.multiline, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
    <LengthCounter value={value} max={2000} />
    <KeptWordsLine kept={noteWaits && 'save'} />
    <Body muted>{denialHint}</Body>
    {!reveal.docked && failure}
    <ActionsWithDock reveal={reveal} notice={failure} style={styles.actions}>
      <Button label={t('Review')} variant="secondary" disabled={disabled || busy} disabledReason={held} onPress={() => transition('under_review')} />
      <Button label={t('Approve')} disabled={disabled || busy} disabledReason={held} onPress={() => transition('approved')} />
      <Button label={t('Deny')} variant="destructive" disabled={disabled || busy || reasonMissing}
        disabledReason={held ?? (reasonMissing ? t('Write the reason before you save a denial.') : undefined)} onPress={() => transition('denied')} />
      {decided ? <Button label={t('Cancel')} variant="quiet" onPress={() => { decisionDraft.discard(); setChanging(false); }} /> : null}
    </ActionsWithDock>
  </View>;
}

const accommodationHistoryStatus: Readonly<Record<string, readonly [string, NativeUiKey]>> = {
  submitted: ['Submitted', 'memberSupport.accommodation.history.submitted'],
  under_review: ['Under review', 'memberSupport.accommodation.history.under_review'],
  approved: ['Approved by the employer', 'memberSupport.accommodation.history.approved'],
  denied: ['Denied by the employer', 'memberSupport.accommodation.history.denied'],
  withdrawn: ['Withdrawn', 'memberSupport.accommodation.history.withdrawn'],
};
const accommodationRecordedBy: Readonly<Record<string, NativeUiKey>> = {
  member: 'Recorded by the worker', steward: 'Recorded by a committee member', coordinator: 'Recorded by a campaign lead',
  advisor: 'Recorded by an Advisor', admin: 'Recorded by an Admin', vp: 'Recorded by the campaign chair',
};

// Record 14110 (record 13840): a changed request carries a History fold,
// closed at first, the same for the member and staff: each change, newest
// first, from and to, who recorded it by role, when, and whether a reason was
// given. Only the change the card itself was read with shows the reason's
// words; any other reads "Reason given" until the protected reveal path ships.
// A failed read is named, with Try again, never shown as no history.
function AccommodationHistory({ item, actor, adapter }: { item: AccommodationItem; actor: unknown; adapter: PanelProps['adapter'] }) {
  const theme = useTheme();
  const { language, t } = useNativeUi();
  const [open, setOpen] = useBusinessDraftState(false, `accommodation-history:${item.id}`);
  const [attempt, setAttempt] = useBusinessDraftState(0, `accommodation-history-read:${item.id}`);
  const [history, setHistory] = useBusinessState<{ state: 'loading' | 'ready' | 'error'; rows: readonly AccommodationHistoryRow[] }>({ state: 'loading', rows: [] });
  // Ledger 1690: each change's time in the reader's group zone, as the website.
  const { formatMoment } = useNativeGroupClock(open);
  useEffect(() => {
    let live = true;
    setHistory((current) => ({ state: 'loading', rows: current.rows }));
    withReadDeadline(adapter.listAccommodationHistory(actor, item.id)).then(
      (rows) => { if (live) setHistory({ state: 'ready', rows: rows as AccommodationHistoryRow[] }); },
      () => { if (live) setHistory((current) => ({ state: 'error', rows: current.rows })); },
    );
    return () => { live = false; };
  }, [actor, adapter, item.id, item.status, item.staffNote, item.updatedAt, attempt, setHistory]);
  const ready = history.state === 'ready';
  const label = ready ? t('History ({count})', { count: history.rows.length }) : t('History');
  const rows = [...history.rows].reverse();
  // The card and its history are separate reads: the card's words go only on
  // the newest change with the card's status at the card's saved time.
  const ownIndex = item.staffNote && item.updatedAt
    ? rows.findIndex((row) => row.toStatus === item.status && row.changedAt === item.updatedAt)
    : -1;
  const statusName = (status: string) => {
    const entry = accommodationHistoryStatus[status];
    if (!entry) return t('Request status unavailable');
    return language === 'es' ? t(entry[1]) : entry[0];
  };
  return <View style={styles.history}>
    <Button label={label} accessibilityLabel={t('{label}, {name}’s request', { label, name: item.memberLabel })} variant="quiet" expanded={open} onPress={() => setOpen((value) => !value)} />
    {!open ? null : history.state === 'error'
      ? <><Notice>{t('The history could not be loaded.')}</Notice><Button label={t('Try again')} variant="secondary" onPress={() => setAttempt((value) => value + 1)} /></>
      : !ready ? <Body muted>{t('Loading the history…')}</Body>
        : rows.length === 0 ? <Body muted>{t('No change is recorded yet. Changes made before December 11, 2026 were not kept.')}</Body>
          : <View testID="accommodation-history">{rows.map((row, index) => {
            const change = t('{from} to {to}', { from: statusName(row.fromStatus), to: statusName(row.toStatus) });
            const recordedBy = Object.hasOwn(accommodationRecordedBy, row.role) ? t(accommodationRecordedBy[row.role]!) : t('Request status unavailable');
            const when = formatMoment(row.changedAt) ?? t('Date unavailable');
            const reason = !row.hasReason ? null : index === ownIndex ? t('Reason: {reason}', { reason: item.staffNote }) : t('Reason given');
            const details = [recordedBy, when, reason].filter(Boolean).join(' · ');
            return <View key={`${row.changedAt}-${index}`} accessible accessibilityLabel={`${change}. ${details}`}
              style={[styles.historyRow, index > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border } : null]}>
              <Body>{change}</Body>
              <Body muted>{details}</Body>
            </View>;
          })}</View>}
  </View>;
}

const HR_DIRECTORY_FIELD_MAX = 160;
const HR_DIRECTORY_NOTES_MAX = 2000;

function hrPhoneUrl(value: string): string | null {
  // Never turn an extension, a second number or dial commands into base digits.
  // Dial only the base; the full authored contact keeps its extension visible.
  if (/[\r\n\t]/u.test(value)) return null;
  const parts = value.trim().match(/^(\+?[\d(). -]+?)(?:\s*(?:extension|ext\.?|x|#|;ext=)\s*(\d+))?$/iu);
  if (!parts) return null;
  const base = parts[1] ?? '';
  if (!/^\+?[\d .-]+$/u.test(base.replace(/\(\d+\)/gu, ''))) return null;
  const number = base.replace(/[(). -]/gu, '');
  // International optional trunk prefixes need human interpretation, whether
  // the number uses + or an explicit 00/011 international access prefix.
  if (/^(?:\+|00|011)/u.test(number) && /\(0\)/u.test(base)) return null;
  if (!/^\+?[0-9]{1,15}$/u.test(number) || number.startsWith('+0')) return null;
  return `tel:${number}`;
}

const HR_DIRECTORY_LABELS: Readonly<Record<keyof HrDirectoryValues, NativeUiKey>> = {
  name: 'HR contact name', title: 'HR contact title', department: 'HR contact department', notes: 'HR contact notes',
  email: 'HR contact email', phone: 'HR contact phone', hours: 'HR contact hours', enabled: 'Show this HR directory to workers',
};
// What the page keeps while the form is not on it, because another tab is open:
// what was sent, what was read, and what the form had taken in and warned about.
type HrDirectoryKnown = { model: Workspace; organizationID: string; values: HrDirectoryValues };
type HrDirectoryMemory = {
  sent: SentMemory; known: Map<string, HrDirectoryKnown>;
  forms: Map<string, HrDirectoryTaken>;
};
// What the form had taken in, warned about and not named yet. While typed words wait beside a
// colleague's newer value it waits with them, also when the whole page is left (record 15526).
type HrDirectoryTaken = Pick<SharedEdit<HrDirectoryValues>, 'read' | 'stored' | 'newer' | 'kept' | 'untold' | 'older'>;
const hrDirectoryWarned = defineRetainedSurface<Held<HrDirectoryTaken>>('member-support-hr-directory-warned');
const newHrDirectoryMemory = (): HrDirectoryMemory => ({ sent: new Map<string, SentSaves>(), known: new Map(), forms: new Map() });
type HrDirectoryProps = Pick<PanelProps, 'draftScope' | 'model' | 'actor' | 'adapter' | 'busy' | 'disabled' | 'commit' | 'renderSaveFailure' | 'heldWords'> & { directory: HrDirectoryPage };

// What a save kept because a colleague had changed it, until the form has named it.
type HrDirectoryKept = { organizationID: string; names: (keyof HrDirectoryValues)[] };
// Kept above the tabs, so that a save whose tab was left has somewhere to tell it.
function useHrDirectoryMemory() {
  const [memory] = useBusinessDraftState(newHrDirectoryMemory);
  const [kept, setKept] = useBusinessDraftState<HrDirectoryKept | null>(null);
  return { memory, kept, setKept };
}
type HrDirectoryPage = ReturnType<typeof useHrDirectoryMemory> & {
  /** Asks the page to read itself again; `notRefreshed` when that did not work. */
  refresh: () => void; notRefreshed: boolean;
};

// Record 15526: what the form starts from and follows. The page leaves a hidden
// directory out, so its details are read here and the form opens once they are
// known: over blanks, a save would wipe what the person was never shown.
function HrDirectorySettings({ model, directory, ...form }: HrDirectoryProps) {
  const { memory } = directory;
  const app = useApp();
  const { t } = useNativeUi();
  const organizationID = model.organizationId ?? '';
  const hidden = !model.hrDirectory && model.hrDirectoryHidden === true;
  const shown = useMemo(() => hrDirectoryValues(model.hrDirectory, { enabled: !hidden }), [hidden, model.hrDirectory]);
  // Read on its own: by this form before a save, or because it is hidden. For the form only.
  const [known, setKnownHere] = useBusinessDraftState<HrDirectoryKnown | null>(() => memory.known.get(organizationID) ?? null);
  const setKnown = useCallback((next: HrDirectoryKnown) => { memory.known.set(next.organizationID, next); setKnownHere(next); }, [memory, setKnownHere]);
  const [failed, setFailed] = useBusinessDraftState(false);
  const [attempt, setAttempt] = useBusinessDraftState(0);
  useEffect(() => {
    if (!hidden) return undefined;
    let live = true;
    setFailed(false);
    void loadHrDirectory(organizationID, shown).then((values) => {
      if (!live) return;
      if (values) setKnown({ model, organizationID, values }); else setFailed(true);
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [attempt, hidden, model, organizationID, setFailed, setKnown, shown]);
  const row = known && known.organizationID === organizationID && (hidden || known.model === model) ? known.values : hidden ? null : shown;
  // While a session check hides the kept words, a form would start without them and end them.
  if (row && !resumeDraftReadsConfirmed(app)) return null;
  if (row) return <HrDirectoryForm {...form} directory={directory} model={model} row={row} onRead={(values) => setKnown({ model, organizationID, values })} />;
  // Without the form there is no button either, and what came of the last save still has to be said (record 15526).
  const lastSave = form.renderSaveFailure?.('hr-directory');
  return failed ? <>{lastSave}<Notice>{t('The HR directory is hidden, and its details couldn’t be loaded. Try again to change it.')}</Notice>
    <Button label={t('Try again')} variant="secondary" onPress={() => setAttempt((value) => value + 1)} /></>
    : <>{lastSave}<Body muted>{t('Loading the HR directory…')}</Body></>;
}

const hrDirectoryWords = ({ name, title, department, notes, email, phone, hours }: HrDirectoryValues): HrDirectoryDraft =>
  ({ name, title, department, notes, email, phone, hours });

// The warning shows the colleague's value, but only the field is said by itself:
// the value can be the name of a contact that is hidden from the members (record 15979).
function HrDirectoryClash({ spoken, children }: { spoken: string; children: string }) {
  useOutcomeAnnouncement(spoken);
  return <Notice announce={false}>{children}</Notice>;
}

// The save function replaces the whole directory, so a save first reads what is
// stored, sends the stored value of every field the person left alone, and stops
// when somebody else changed a field the person changed too. A change that lands
// between that read and the write is still replaced: only the database could refuse it.
function HrDirectoryForm({ heldWords = BUSINESS_SAVED_STALE, draftScope = '', model, actor, adapter, busy, disabled, commit, renderSaveFailure, directory, row, onRead }: HrDirectoryProps & { row: HrDirectoryValues; onRead: (values: HrDirectoryValues) => void }) {
  const app = useApp();
  const loginID = useLoginID();
  const theme = useTheme();
  const { language, t } = useNativeUi();
  const reveal = useKeyboardRevealBlocks()('hr-directory', { dock: true });
  const key = useRetainedDraftKey(app, hrDirectorySurface, draftScope, 'organization');
  const saved = useMemo(() => hrDirectoryWords(row), [row]);
  const draft = useRebasedRetainedDraft({ surface: hrDirectorySurface, item: draftScope, saved, fresh: true, scope: 'organization' });
  const organizationID = model.organizationId ?? '';
  const { memory, kept, setKept } = directory;
  // Words kept from an earlier visit were typed over the row of that visit. The
  // same page also knows what the form had read since, and its warnings.
  const warnedKey = useRetainedDraftKey(app, hrDirectoryWarned, draftScope, 'organization');
  const [edit, setEdit] = useBusinessDraftState<SharedEdit<HrDirectoryValues>>(() => {
    const basis = readRetainedDraft(key)?.value.basis, before = memory.forms.get(organizationID) ?? readRetainedDraft(warnedKey)?.value.value;
    return basis && before ? { ...startEdit(row), ...before } : startEdit(basis ? { ...row, ...JSON.parse(basis) as HrDirectoryDraft } : row);
  });
  // What was sent is the person's own change, not a colleague's.
  const [sent] = useBusinessDraftState(() => rememberSent<HrDirectoryValues>(sentFor(memory.sent, organizationID)));
  // The phone has no switch for "Show to members": it stays as it is stored (record 13808).
  const now: SharedEdit<HrDirectoryValues> = { ...edit, draft: { ...draft.value, enabled: edit.stored.enabled } };
  const latest = useRef(now);
  // What the person changed is told by what the form showed before a newer row,
  // so this comes first. The kept words are rewritten the same way: kept over an
  // older row, a value that is stored by now would count as typed, hide a
  // colleague's next one and put itself back over it.
  useLayoutEffect(() => {
    const before = sent.own(latest.current, row), follow = sent.follow(row);
    const held = readRetainedDraft(key)?.value, value = hrDirectoryWords(before.draft), basis = JSON.stringify(hrDirectoryWords(before.stored));
    if (JSON.stringify(value) === basis) retireRetainedDraft(key);
    else if (key && (held?.basis !== basis || JSON.stringify(held.value) !== JSON.stringify(value))) {
      writeRetainedDraft(key, { uncertain: false, failed: null, attempt: null, ...held, value, basis });
    }
    setEdit((current) => follow({ ...current, draft: before.draft }));
  }, [key, row, sent, setEdit]);
  useLayoutEffect(() => { latest.current = now; });
  const clashes = newerFields(now), named = storedToName(now);
  const warned = clashes.length > 0;
  useLayoutEffect(() => {
    const { read, stored, newer, kept, untold, older } = edit;
    const value: HrDirectoryTaken = { read, stored, newer, kept, untold, older };
    memory.forms.set(organizationID, value);
    if (warned && warnedKey) writeRetainedDraft(warnedKey, { value, uncertain: false, failed: null, attempt: null, basis: null });
    else retireRetainedDraft(warnedKey);
  }, [edit, memory, organizationID, warned, warnedKey]);
  // What the last save left as a colleague had changed it. The page keeps it, so it is
  // named also when the answer came on another tab; once the form is left, no more.
  const keptHere = kept?.organizationID === organizationID ? kept.names : null;
  useLayoutEffect(() => { if (keptHere) setEdit((current) => tellNewer(current, keptHere)); }, [keptHere, setEdit]);
  useEffect(() => () => setKept(null), [setKept]);
  const quoted = (name: keyof HrDirectoryValues) => storedEditText(language, 'fieldName', { field: t(HR_DIRECTORY_LABELS[name]) });
  function clashText(name: keyof HrDirectoryValues): string {
    const theirs = String(named[name]);
    const long = theirs.length > 200 || theirs.includes('\n');
    const words = storedEditText(language, long ? 'clashLong' : theirs ? 'clash' : 'clashBlank', { field: t(HR_DIRECTORY_LABELS[name]), now: theirs });
    return long ? `${words}\n${theirs}` : words;
  }
  const mounted = useRef(true);
  const unconfirmed = useRef<RetainedDraftEntry<Held<HrDirectoryDraft>> | null>(null);
  // Leaving drops no words, also while a save is on its way: it can still be
  // refused. The save itself ends them once it is stored.
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  async function save(submitted: SharedEdit<HrDirectoryValues>, entry: RetainedDraftEntry<Held<HrDirectoryDraft>> | null) {
    let stored: HrDirectoryValues;
    const chapterSwitch = () => resumeDraftChapterSwitch(app.session?.user.id, loginID);
    const switchAt = chapterSwitch();
    try {
      const read = await loadHrDirectory(model.organizationId ?? '', edit.stored);
      if (!read && (model.hrDirectory || model.hrDirectoryHidden)) throw new Error('HR directory missing');
      stored = read ?? hrDirectoryValues(null);
    } catch (error) {
      // Refused because the sign-in or the access ended: trying again does not help, so that is said.
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
      if (/^(?:42501|PGRST30[1-3])$/u.test(code)) throw error;
      throw new NothingSaved(storedEditText(language, 'unchecked'));
    }
    // The save function writes for the organization selected as it runs, and the
    // server may be in another one before the app shows it. Leaving the page does
    // not stop a save; otherwise the words stay as a draft of where they were typed.
    if (switchAt.pending || switchAt !== chapterSwitch()) throw new NothingSaved(t('You’re switching campaigns, so nothing was saved. Try again when the switch is done.'));
    if (!retainedDraftScopeIsActive(key)) throw new NothingSaved(storedEditText(language, 'unchecked'));
    // This reading is for the form alone. A stored save is followed by a reading of the page,
    // and every other end from here on asks for one: only that changes the contact card.
    const back = sent.changedBack(stored);
    const checked = checkBeforeSave(sent.own(submitted, stored), stored);
    setEdit(sent.take(stored)(latest.current));
    onRead(stored);
    const changed = !back && !checked.clashes.length && changedFields(checked.edit).length > 0;
    if (!changed) directory.refresh();
    if (back) {
      sent.clear();
      throw new NothingSaved(t('Nothing was saved this time. This changed after your last save, which got no answer; that may have been your own save. Check it and save again.'));
    }
    if (checked.clashes.length) throw new NothingSaved(storedEditText(language, 'changed'));
    if (changed) {
      const values = checked.edit.draft;
      sent.add(checked.edit, stored, values);
      unconfirmed.current = entry;
      try {
        await adapter.saveHrDirectory(actor, values);
      } catch (error) {
        sent.refused(error);
        directory.refresh();
        if ((needsStepUp(error) || provesNothingSaved(error)) && unconfirmed.current === entry) unconfirmed.current = null;
        throw error;
      }
      sent.confirmed();
      if (!mounted.current && entry) settleRetainedDraft(entry, null);
      const typed = latest.current.draft;
      setEdit((current) => savedEdit({ ...current, draft: typed }, values));
      onRead(values);
    }
    // Also what an earlier save that stopped, or the page, had taken in and no line has named yet.
    const mine = changedFields(checked.edit), untold = checked.edit.untold.filter((name) => !mine.includes(name));
    if (untold.length) setKept({ organizationID, names: untold });
    return changed;
  }
  const refreshReason = disabled ? t(heldWords) : undefined;
  const failure = renderSaveFailure?.('hr-directory');
  const notice = failure ?? (!busy && refreshReason ? <Notice>{refreshReason}</Notice> : null);
  const inputStyle = [styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }];
  const waits = wordsAreWaiting(key, unconfirmed.current) && JSON.stringify(draft.value) !== JSON.stringify(saved);
  const button = <Button label={t('Save HR directory')} busy={busy} disabled={disabled || busy}
    disabledReason={refreshReason} disabledReasonInline={!reveal.docked} onPress={() => {
    const entry = readRetainedDraft(key);
    setKept(null);
    void commit(() => save(now, entry), (changed) => changed ? 'HR directory saved.' : 'There was nothing to save. The HR directory already has these details.', undefined, 'hr-directory').then((done) => {
      if (done) draft.saved(entry?.value.value ?? draft.value);
    });
  }} />;
  return draft.shown ? <>
      <View {...reveal.block} style={styles.revealBlock}>
        <TextInput accessibilityLabel={t('HR contact name')} maxLength={160} value={draft.value.name} onChangeText={(name) => draft.set({ name })} placeholder={t('Contact name')} placeholderTextColor={theme.quietForeground} style={inputStyle} {...reveal.fieldFor('name')} />
        <Body muted>{t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: HR_DIRECTORY_FIELD_MAX })}</Body>
        <TextInput accessibilityLabel={t('HR contact title')} accessibilityHint={t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: HR_DIRECTORY_FIELD_MAX })} maxLength={HR_DIRECTORY_FIELD_MAX} value={draft.value.title} onChangeText={(title) => draft.set({ title })} placeholder={t('HR contact title')} placeholderTextColor={theme.quietForeground} style={inputStyle} {...reveal.fieldFor('title')} />
        <LengthCounter value={draft.value.title} max={HR_DIRECTORY_FIELD_MAX} />
        <Body muted>{t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: HR_DIRECTORY_FIELD_MAX })}</Body>
        <TextInput accessibilityLabel={t('HR contact department')} accessibilityHint={t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: HR_DIRECTORY_FIELD_MAX })} maxLength={HR_DIRECTORY_FIELD_MAX} value={draft.value.department} onChangeText={(department) => draft.set({ department })} placeholder={t('HR contact department')} placeholderTextColor={theme.quietForeground} style={inputStyle} {...reveal.fieldFor('department')} />
        <LengthCounter value={draft.value.department} max={HR_DIRECTORY_FIELD_MAX} />
        <Body muted>{t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: HR_DIRECTORY_NOTES_MAX })}</Body>
        <TextInput accessibilityLabel={t('HR contact notes')} accessibilityHint={keptWordsHint(t, waits && 'save', t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: HR_DIRECTORY_NOTES_MAX }))} multiline maxLength={HR_DIRECTORY_NOTES_MAX} value={draft.value.notes} onChangeText={(notes) => draft.set({ notes })} placeholder={t('HR contact notes')} placeholderTextColor={theme.quietForeground} style={inputStyle} {...reveal.fieldFor('notes')} />
        <LengthCounter value={draft.value.notes} max={HR_DIRECTORY_NOTES_MAX} />
        <TextInput accessibilityLabel={t('HR contact email')} autoCapitalize="none" keyboardType="email-address" maxLength={320} value={draft.value.email} onChangeText={(email) => draft.set({ email })} placeholder={t('Email')} placeholderTextColor={theme.quietForeground} style={inputStyle} {...reveal.fieldFor('email')} />
        <TextInput accessibilityLabel={t('HR contact phone')} keyboardType="phone-pad" maxLength={80} value={draft.value.phone} onChangeText={(phone) => draft.set({ phone })} placeholder={t('Phone')} placeholderTextColor={theme.quietForeground} style={inputStyle} {...reveal.fieldFor('phone')} />
        <TextInput accessibilityLabel={t('HR contact hours')} maxLength={500} value={draft.value.hours} onChangeText={(hours) => draft.set({ hours })} placeholder={t('Hours')} placeholderTextColor={theme.quietForeground} style={inputStyle} {...reveal.fieldFor('hours')} />
        <KeptWordsLine kept={waits && 'save'} />
        {clashes.map((name) => <HrDirectoryClash key={`${name} ${String(named[name])}`} spoken={storedEditText(language, 'clashLong', { field: t(HR_DIRECTORY_LABELS[name]) })}>{clashText(name)}</HrDirectoryClash>)}
        {keptHere ? <Notice tone="good">{storedEditText(language, keptHere.length === 1 ? 'keptOne' : 'kept', { fields: formatConjunctionList(keptHere.map(quoted), language) })}</Notice> : null}
        <View {...reveal.hiddenWhileDocked}>{button}{reveal.docked ? null : failure}</View>
      </View>
      <DockedActions docked={reveal.docked} notice={notice}>{button}</DockedActions>
  </> : null;
}

export function HrPanel({ heldWords = BUSINESS_SAVED_STALE, draftScope = '', copyAction, historyDay, model, actor, adapter, busy, disabled, commit, renderSaveFailure, directory }: PanelProps) {
  // A retried contact keeps its first press's time, so it reuses its key.
  const [contactStamp] = useBusinessDraftState(createIntentStamp);
  const app = useApp();
  const theme = useTheme();
  const contactKey = useRetainedDraftKey(app, hrContactSurface, draftScope, 'organization');
  const contactDraft = useWordsWithChoices<HrContactDraft>({ surface: hrContactSurface, item: draftScope, empty: EMPTY_HR_CONTACT, words: HR_CONTACT_WORDS, scope: 'organization' });
  const { channel, disposition } = contactDraft.value;
  const setChannel = (next: string) => contactDraft.set({ channel: next });
  const setDisposition = (next: string) => contactDraft.set({ disposition: next });
  const setMemberUserId = (next: string) => contactDraft.set({ memberUserId: next });
  const editorRequests = useRequestGeneration(useBusinessRequestOwner());
  const contactVersions = useRef({ purpose: 0, note: 0, followUpOn: 0 });
  const purpose = contactDraft.value.purpose;
  const note = contactDraft.value.note;
  const followUpOn = contactDraft.value.followUpOn;
  const setPurpose = (value: string) => { contactVersions.current.purpose += 1; contactDraft.set({ purpose: value }); };
  const setNote = (value: string) => { contactVersions.current.note += 1; contactDraft.set({ note: value }); };
  const setFollowUpOn = (value: string) => { contactVersions.current.followUpOn += 1; contactDraft.set({ followUpOn: value }); };
  // Staff pick the member explicitly (Save stays disabled until they do), so a
  // contact is never filed against the steward by default.
  const targets = model.mentorshipDirectory.filter(person =>
    person.userId === model.viewerUserId || model.hrTargets.includes(person.userId));
  const selection = contactDraft.value.memberUserId || (model.staff ? '' : model.viewerUserId ?? '');
  const memberUserId = targets.some(person => person.userId === selection) ? selection : '';
  const [launchFailure, setLaunchFailure] = useBusinessDraftState<'phone' | 'email' | null>(null);
  const mounted = useRef(true);
  const unconfirmedContact = useRef<RetainedDraftEntry<Held<HrContactDraft>> | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (unconfirmedContact.current) settleRetainedDraft(unconfirmedContact.current, null);
    };
  }, []);
  const { t } = useNativeUi();
  const block = useKeyboardRevealBlocks();
  const contactReveal = block('hr-contact', { dock: true });
  const typedSend = useStepUpText<{ channel: typeof channel; disposition: typeof disposition; purpose: string; note: string; followUpOn: string; memberUserId: string }>('support-hr-contact',
    () => (purpose.trim() || note.trim() ? { channel, disposition, purpose, note, followUpOn, memberUserId } : null),
    (kept) => {
      contactDraft.set({ channel: kept.channel, disposition: kept.disposition, memberUserId: kept.memberUserId, purpose: kept.purpose, note: kept.note, followUpOn: kept.followUpOn });
    });
  function saveContact() {
    const submittedPurpose = purpose.trim();
    const followUp = followUpOn || null;
    const submittedVersions = { ...contactVersions.current };
    const submittedEntry = readRetainedDraft(contactKey);
    unconfirmedContact.current = submittedEntry;
    const current = editorRequests.capture().isCurrent;
    void commit(() => {
      const occurredAt = contactStamp.stamp(JSON.stringify([model.staff ? memberUserId : null, channel, submittedPurpose, disposition, note, followUp]));
      return typedSend((typed) => typed.purpose.trim() === submittedPurpose && typed.note === note, async () => {
        try {
          const answer: unknown = await adapter.recordHrContact(actor, {
            memberUserId: model.staff ? memberUserId : null, channel, purpose: submittedPurpose, disposition, note, occurredAt, followUpOn: followUp,
          });
          if (!current() && submittedEntry) settleRetainedDraft(submittedEntry, null);
          return answer;
        } catch (error) {
          if ((needsStepUp(error) || provesNothingSaved(error)) && unconfirmedContact.current === submittedEntry) {
            unconfirmedContact.current = null;
          }
          throw error;
        }
      });
    }, 'HR contact recorded.', current, 'contact').then((saved) => {
      if (!saved || !current()) return;
      contactStamp.settle();
      contactDraft.set((value) => ({
        ...value,
        purpose: contactVersions.current.purpose === submittedVersions.purpose ? '' : value.purpose,
        note: contactVersions.current.note === submittedVersions.note ? '' : value.note,
        followUpOn: contactVersions.current.followUpOn === submittedVersions.followUpOn ? '' : value.followUpOn,
      }));
    });
  }

  // Use the same reason beside Save contact whether it is on the page or docked.
  const contactBlocked = !purpose.trim() || (model.staff && !memberUserId) || (disposition === 'follow_up_due' && !followUpOn);
  const fieldReason = !contactBlocked ? undefined : model.staff && !memberUserId ? t('Choose the worker this contact was with.')
    : !purpose.trim() ? t('Enter the purpose of this contact.') : t('Enter the follow-up date as YYYY-MM-DD.');
  const refreshReason = disabled ? t(heldWords) : undefined;
  const contactReason = refreshReason ?? fieldReason;
  const contactFailure = renderSaveFailure?.('contact');
  const contactNotice = contactFailure ?? (!busy && contactReason ? <Notice>{contactReason}</Notice> : null);
  const inputStyle = [styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }];
  const contactWaits = wordsAreWaiting(contactKey, unconfirmedContact.current);
  const saveContactButton = <Button label={t('Save contact')} busy={busy} disabled={disabled || contactBlocked}
    disabledReason={contactReason} disabledReasonInline={!contactReveal.docked} onPress={saveContact} />;
  // Without a page around it, the panel shows what it was given and has nothing to read again.
  const own = useHrDirectoryMemory(), directoryPage = directory ?? { ...own, refresh: () => undefined, notRefreshed: false };
  const phoneUrl = hrPhoneUrl(model.hrDirectory?.phone ?? '');
  const email = model.hrDirectory?.email.trim() ?? '';
  async function openContact(kind: 'phone' | 'email') {
    const url = kind === 'phone' ? phoneUrl : `mailto:${encodeURIComponent(email)}`;
    if (!url) return;
    const current = editorRequests.capture().isCurrent;
    setLaunchFailure(null);
    try {
      // Only the chosen contact address leaves the app. Never attach private
      // contact history, notes, member identity or workspace/session context.
      await Linking.openURL(url);
    } catch {
      if (current()) setLaunchFailure(kind);
    }
  }
  return <View style={styles.section}>
    {directoryPage.notRefreshed ? <><Notice>{t('This contact could not be refreshed. It may be out of date.')}</Notice>
      {disabled ? null : <Button label={t('Refresh')} variant="secondary" onPress={directoryPage.refresh} />}</> : null}
    {model.hrDirectory ? <Card hero>
    <Heading level={2}>{model.hrDirectory.name}</Heading>
    <Body muted>{[model.hrDirectory.title, model.hrDirectory.department].filter(Boolean).join(' · ')}</Body>
    <Body>{model.hrDirectory.phone}{model.hrDirectory.email ? ` · ${model.hrDirectory.email}` : ''}</Body>
    <Body muted>{model.hrDirectory.hours}</Body>
    {model.hrDirectory.notes ? <Body>{model.hrDirectory.notes}</Body> : null}
    {phoneUrl ? <Button label={t('Call')} variant="secondary" onPress={() => { void openContact('phone'); }} /> : null}
    {email ? <Button label={t('Email')} variant="secondary" onPress={() => { void openContact('email'); }} /> : null}
    {launchFailure ? <Notice>{t(launchFailure === 'phone'
      ? 'Could not open the phone app. Use the phone number shown above.'
      : 'Could not open the email app. Use the email address shown above.')}</Notice> : null}
  </Card> : model.hrDirectoryHidden ? <StateMessage title={t('HR directory is hidden from workers')} body={t('Saving here keeps it hidden. It can be shown again on the website.')} /> : <StateMessage title={t('HR directory is not configured')} body={t('No placeholder organization contact is shown.')} />}
    {model.configurationStaff ? <Card>
      <Heading level={2}>{t('Configure HR directory')}</Heading>
      <HrDirectorySettings {...{ heldWords, draftScope, model, actor, adapter, busy, disabled, commit, renderSaveFailure }} directory={directoryPage} />
    </Card> : null}
    {model.supportAccess.mode !== 'totals' ? <>
    <Card><Heading level={2}>{t('Record HR contact')}</Heading>{model.staff ? <View accessibilityRole="radiogroup" style={styles.choiceRow}>{targets.map((person, index, choices) => <Pressable key={person.userId} accessibilityRole="radio" accessibilityLabel={radioChoiceLabel(t('Worker for HR contact'), person.label, index, choices.length, t)} accessibilityState={{ selected: memberUserId === person.userId }} onPress={() => setMemberUserId(person.userId)} style={[styles.choice, { backgroundColor: memberUserId === person.userId ? theme.secondary : theme.card, borderColor: memberUserId === person.userId ? theme.ring : theme.border }]}><Text style={{ color: theme.foreground }}>{person.label}</Text></Pressable>)}</View> : null}<View accessibilityRole="radiogroup" style={styles.choiceRow}>{
      Object.keys(hrChannels).map((value, index, choices) => {
        const name = choiceLabel(hrChannels, value, t);
        return <Pressable key={value} accessibilityRole="radio"
          accessibilityLabel={radioChoiceLabel(t('HR contact channel'), name, index, choices.length, t)}
          accessibilityState={{ selected: channel === value }} onPress={() => setChannel(value)}
          style={[styles.choice, { backgroundColor: channel === value ? theme.secondary : theme.card, borderColor: channel === value ? theme.ring : theme.border }]}>
          <Text style={{ color: theme.foreground }}>{name}</Text>
        </Pressable>;
      })
    }</View>
    {contactDraft.shown ? <>
    <View {...contactReveal.block} style={styles.revealBlock}>
      <TextInput accessibilityLabel={t('Contact purpose')} accessibilityHint={keptWordsHint(t, contactWaits && 'save')} maxLength={240} value={purpose} onChangeText={setPurpose} placeholder={t('Purpose')} placeholderTextColor={theme.quietForeground} style={inputStyle} {...contactReveal.fieldFor('purpose')} />
      <View accessibilityRole="radiogroup" style={styles.choiceRow}>{
      HR_CONTACT_DISPOSITIONS.map((value, index, choices) => {
        const name = choiceLabel(hrDispositions, value, t);
        return <Pressable key={value} accessibilityRole="radio"
          accessibilityLabel={radioChoiceLabel(t('HR contact disposition'), name, index, choices.length, t)}
          accessibilityState={{ selected: disposition === value }} onPress={() => setDisposition(value)}
          style={[styles.choice, { backgroundColor: disposition === value ? theme.secondary : theme.card, borderColor: disposition === value ? theme.ring : theme.border }]}>
          <Text style={{ color: theme.foreground }}>{name}</Text>
        </Pressable>;
      })
      }</View>
      {disposition === 'follow_up_due' ? <DateField label={t('Follow-up date')} title={t('Follow-up date')} value={followUpOn} onChange={setFollowUpOn} fallback={<>
        <Body>{t('Follow-up date (YYYY-MM-DD)')}</Body>
        <TextInput accessibilityLabel={t('Follow-up date')} maxLength={10} value={followUpOn} onChangeText={setFollowUpOn} placeholder={t('YYYY-MM-DD')} placeholderTextColor={theme.quietForeground} style={inputStyle} {...contactReveal.fieldFor('follow-up')} />
      </>} /> : null}
      <TextInput accessibilityLabel={t('Contact note')} accessibilityHint={keptWordsHint(t, contactWaits && 'save')} multiline maxLength={4000} value={note} onChangeText={setNote} placeholder={t('Optional note')} placeholderTextColor={theme.quietForeground} style={[...inputStyle, styles.multiline]} {...contactReveal.fieldFor('note')} />
      <KeptWordsLine kept={contactWaits && 'save'} />
      <View {...contactReveal.hiddenWhileDocked}>{saveContactButton}{contactReveal.docked ? null : contactFailure}</View>
    </View>
    <DockedActions docked={contactReveal.docked} notice={contactNotice}>{saveContactButton}</DockedActions>
    </> : null}
    </Card>
    {copyAction}
    <Heading level={2}>{t('Contact history · {count}', { count: model.hrContacts.length })}</Heading>
    {model.hrContacts.map((item) => {
      const method = Object.hasOwn(hrChannels, item.channel) ? hrChannels[item.channel]! : 'Contact method unavailable';
      const status = Object.hasOwn(hrDispositions, item.disposition) ? hrDispositions[item.disposition]! : 'Contact status unavailable';
      return <Card key={item.id}>
        <Body muted>{t(method)} · {historyDay?.(item.occurredAt) ?? t('Date unavailable')}</Body>
        <Heading level={3}>{item.purpose}</Heading>
        <Body>{t(status)}</Body>
        {item.note ? <Body muted>{item.note}</Body> : null}
      </Card>;
    })}</> : null}</View>;
}

// REQ-UG-DEFAULT-NEW-MEMBER-ONBOARDING-PROGRAM-20261006:
// the web starting list, shown while the
// organization has no active step of its own. Content only: never stored and
// never a plan, so there is nothing to start or complete for it.
const DEFAULT_ONBOARDING_NOTE = 'Your campaign has no onboarding steps turned on right now, so here is where most new workers start. When your campaign turns on its own steps, they replace this list.';
const DEFAULT_ONBOARDING_STAFF_NOTE = 'Until you add an active step, workers see the Union Ground starting list (welcome, finish your profile, meet your committee contact, read the organizing guide). Your first active step replaces it. Worker plans start only from your own steps.';
const DEFAULT_ONBOARDING_STEPS: ReadonlyArray<readonly [string, string]> = [
  ['Welcome', 'Union Ground is where you find your organizing rights, your committee contact and your campaign’s news.'],
  ['Finish your profile', 'Open your profile (Settings on the web, Account in the app) and check that your name is right. Then check your campaign (in Settings on the web, at the top of Home in the app), so your committee knows who you are.'],
  ['Meet your committee contact', 'Use Find my committee contact on Home to see who to reach. Send them a short hello in Messages so you know who to ask.'],
  ['Read the organizing guide', 'Open Organizing rights and start with the first lesson.'],
];

function OnboardingPanel({ draftScope = '', model, actor, adapter, busy, disabled, commit, renderSaveFailure, chapterTerm }: PanelProps) {
  const app = useApp();
  const theme = useTheme();
  const nativeUi = useNativeUi();
  const { language, t } = nativeUi;
  const router = useRouter();
  const reveal = useKeyboardRevealBlocks()('onboarding-step', { dock: true });
  const failure = renderSaveFailure?.('onboarding-step');
  const editorRequests = useRequestGeneration(useBusinessRequestOwner());
  const stepKey = useRetainedDraftKey(app, onboardingStepSurface, draftScope, 'organization');
  const stepDraft = useRetainedDraft({
    surface: onboardingStepSurface,
    item: draftScope,
    empty: EMPTY_ONBOARDING_STEP,
    fresh: true,
    scope: 'organization',
  });
  const [defaultPosition, setDefaultPosition] = useBusinessDraftState(() => String((model.onboardingProgram.at(-1)?.position ?? 0) + 10));
  const stepVersions = useRef({ title: 0, description: 0, position: 0 });
  const stepTitle = stepDraft.value.title;
  const stepDescription = stepDraft.value.description;
  const stepPosition = stepDraft.value.position ?? defaultPosition;
  const setStepTitle = (title: string) => { stepVersions.current.title += 1; stepDraft.set({ title }); };
  const setStepDescription = (description: string) => { stepVersions.current.description += 1; stepDraft.set({ description }); };
  const setStepPosition = (position: string) => {
    stepVersions.current.position += 1;
    stepDraft.set({ position: position === defaultPosition ? null : position });
  };
  const [memberUserId, setMemberUserId] = useBusinessDraftState(model.mentorshipDirectory[0]?.userId ?? '');
  const unconfirmedStep = useRef<RetainedDraftEntry<Held<{ title: string; description: string; position: string | null }>> | null>(null);
  useEffect(() => () => { if (unconfirmedStep.current) settleRetainedDraft(unconfirmedStep.current, null); }, []);
  const stepWaits = wordsAreWaiting(stepKey, unconfirmedStep.current);
  function saveStep() {
    const position = Number(stepPosition);
    const submittedVersions = { ...stepVersions.current };
    const submittedEntry = readRetainedDraft(stepKey);
    unconfirmedStep.current = submittedEntry;
    const current = editorRequests.capture().isCurrent;
    void commit(async () => {
      try {
        const answer: unknown = await adapter.saveOnboardingStep(actor, {
          title: stepTitle.trim(), description: stepDescription, position, active: true,
        });
        if (!current() && submittedEntry) settleRetainedDraft(submittedEntry, null);
        return answer;
      } catch (error) {
        if ((needsStepUp(error) || provesNothingSaved(error)) && unconfirmedStep.current === submittedEntry) {
          unconfirmedStep.current = null;
        }
        throw error;
      }
    }, 'Onboarding step saved.', current, 'onboarding-step').then((saved) => {
      if (!saved || !current()) return;
      if (stepVersions.current.position === submittedVersions.position) setDefaultPosition(String(position + 10));
      stepDraft.set((value) => ({
        title: stepVersions.current.title === submittedVersions.title ? '' : value.title,
        description: stepVersions.current.description === submittedVersions.description ? '' : value.description,
        position: stepVersions.current.position === submittedVersions.position ? null : value.position,
      }));
    });
  }

  const completed = new Set(model.onboardingPlan?.completedStepIds ?? []);
  const next = model.onboardingProgram.find((step) => step.active && !completed.has(step.id));
  const remindersCopy = notificationPreferencesCopy[language];
  const catalogLabel = (text: string): string => nativeChapterText(nativeUi.catalogLabel(text), chapterTerm, language);
  return <View style={styles.section}>
    <Card hero>
      <Heading level={2}>{t('New worker onboarding')}</Heading>
      <Body muted>{catalogLabel('Set up onboarding on the website: edit, reorder or switch steps, view counts by campaign and set reminders.')}</Body>
      <Body muted>{t('Plans begin only after a worker or a staff member starts one.')}</Body>
      <Body>{t(onboardingStatusLabel(model.onboardingPlan?.status ?? 'not_started'))}</Body>
      <Body>{t('Find “{reminder}” under “{section}”.', {
        reminder: remindersCopy.onboardingReminder, section: remindersCopy.title,
      })}</Body>
      <Button label={t('Open Settings')} variant="secondary" onPress={() => router.push('/account')} />
    </Card>
    {!model.onboardingProgram.some((step) => step.active) ? <><Card><Heading level={3}>{t('Getting started')}</Heading><Body muted>{catalogLabel(DEFAULT_ONBOARDING_NOTE)}</Body></Card>{DEFAULT_ONBOARDING_STEPS.map(([title, description], index) => <Card key={title}><Body muted>{t('Step {number}', { number: index + 1 })}</Body><Heading level={3}>{language === 'es' && title === 'Welcome' ? t('Welcome onboarding step') : catalogLabel(title)}</Heading><Body>{catalogLabel(description)}</Body>{index === DEFAULT_ONBOARDING_STEPS.length - 1 ? <Button label={t('Open Organizing rights')} variant="secondary" onPress={() => router.push('/feature/rights')} /> : null}</Card>)}</> : model.onboardingProgram.filter((step) => step.active).map((step, index) => <Card key={step.id}><Body muted>{completed.has(step.id) ? (language === 'es' ? t('Completed onboarding step') : 'Completed') : t('Step {number}', { number: index + 1 })}</Body><Heading level={3}>{step.title}</Heading><Body>{step.description}</Body></Card>)}
    {!model.onboardingPlan && model.onboardingProgram.some((step) => step.active) ? <Button label={t('Start my onboarding plan')} busy={busy} onPress={() => { void commit(() => adapter.startOnboarding(actor), 'Onboarding plan started.'); }} disabled={disabled || busy} disabledReason={disabled ? t('An earlier change is not confirmed yet. Press Refresh first.') : undefined} /> : null}
    {model.onboardingPlan && next ? <Button label={t('Complete {title}', { title: next.title })} busy={busy} onPress={() => { void commit(() => adapter.completeOnboardingStep(actor, next.id), 'Onboarding step completed.'); }} disabled={disabled || busy} disabledReason={disabled ? t('An earlier change is not confirmed yet. Press Refresh first.') : undefined} /> : null}
    {model.configurationStaff ? <Card><Heading level={2}>{t('Program and oversight')}</Heading>{model.onboardingProgram.some((step) => step.active) ? null : <Body muted>{catalogLabel(DEFAULT_ONBOARDING_STAFF_NOTE)}</Body>}
      {stepDraft.shown ? <View {...reveal.block} style={styles.revealBlock}>
        <TextInput {...reveal.fieldFor('title')} accessibilityLabel={t('Onboarding step title')} accessibilityHint={keptWordsHint(t, stepWaits && 'save')} maxLength={160} value={stepTitle} onChangeText={setStepTitle} placeholder={t('Step title')} placeholderTextColor={theme.quietForeground} style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
        <TextInput {...reveal.fieldFor('description')} accessibilityLabel={t('Onboarding step description')} accessibilityHint={keptWordsHint(t, stepWaits && 'save')} multiline maxLength={2000} value={stepDescription} onChangeText={setStepDescription} placeholder={t('Description')} placeholderTextColor={theme.quietForeground} style={[styles.input, styles.multiline, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
        <TextInput {...reveal.fieldFor('position')} accessibilityLabel={t('Onboarding step position')} keyboardType="number-pad" maxLength={4} value={stepPosition} onChangeText={setStepPosition} placeholder={t('Position')} placeholderTextColor={theme.quietForeground} style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
        <KeptWordsLine kept={stepWaits && 'save'} />
        {!reveal.docked && failure}
        <ActionsWithDock reveal={reveal} notice={failure}>
          <Button label={t('Add onboarding step')} busy={busy} disabled={disabled || (!stepTitle.trim())} disabledReason={disabled ? t('An earlier change is not confirmed yet. Press Refresh first.') : t('Type a step title to add it.')} onPress={saveStep} />
        </ActionsWithDock>
      </View> : null}
      <Heading level={3}>{t('Start a worker plan')}</Heading><View accessibilityRole="radiogroup" style={styles.choiceRow}>{model.mentorshipDirectory.map((person, index, choices) => <Pressable key={person.userId} accessibilityRole="radio" accessibilityLabel={radioChoiceLabel(t('Onboarding worker'), person.label, index, choices.length, t)} accessibilityState={{ selected: memberUserId === person.userId }} onPress={() => setMemberUserId(person.userId)} style={[styles.choice, { backgroundColor: memberUserId === person.userId ? theme.secondary : theme.card, borderColor: memberUserId === person.userId ? theme.ring : theme.border }]}><Text style={{ color: theme.foreground }}>{person.label}</Text></Pressable>)}</View><Button label={t('Start selected worker')} variant="secondary" busy={busy} disabled={disabled || (!memberUserId || !model.onboardingProgram.some((step) => step.active))} disabledReason={disabled ? t('An earlier change is not confirmed yet. Press Refresh first.') : !memberUserId ? t('Choose a worker above to start their plan.') : t('Turn on at least one onboarding step first.')} onPress={() => { void commit(() => adapter.startOnboarding(actor, memberUserId), 'Worker onboarding plan started.'); }} />{(() => {
      const roster = <><Heading level={3}>{t('Roster')}</Heading>{model.onboardingRoster.length === 0 ? <Body muted>{t('No plans have been started.')}</Body> : model.onboardingRoster.map((entry) => <Body key={entry.id}>{entry.memberLabel} · {t(onboardingStatusLabel(entry.status))} · {entry.completedStepIds.length}/{model.onboardingProgram.filter((step) => step.active).length}</Body>)}</>;
      // REQ-UG-ONBOARDING-AUTO-ASSIGN-AND-STEWARD-OVERSIGHT-20261001: live
      // staff get the stalled flag and complete / skip / reset.
      return app.mode === 'preview' ? roster : <NativeOnboardingOversight adapter={adapter} actor={actor} busy={busy} disabled={disabled} commit={commit} reloadKey={model} fallback={roster} />;
    })()}</Card> : null}
  </View>;
}

type MentorshipPairCardProps = Omit<PanelProps, 'model'> & {
  pair: Workspace['mentorshipPairs'][number];
  staff: boolean;
};

function MentorshipPairCard({ heldWords = BUSINESS_SAVED_STALE, draftScope = '', pair, staff, actor, adapter, busy, disabled, commit, renderSaveFailure }: MentorshipPairCardProps) {
  const app = useApp();
  const theme = useTheme();
  const { language, t } = useNativeUi();
  const block = useKeyboardRevealBlocks();
  const goalReveal = block('mentorship-goal', { dock: true });
  const noteReveal = block('mentorship-note', { dock: true });
  const outcomeReveal = block('mentorship-outcome', { dock: true });
  const goalFailure = renderSaveFailure?.(`mentorship:${pair.id}:goal`);
  const noteFailure = renderSaveFailure?.(`mentorship:${pair.id}:note`);
  const outcomeHold = disabled ? t(heldWords) : undefined;
  const outcomeNotice = renderSaveFailure?.(`mentorship:${pair.id}:outcome`)
    ?? (outcomeHold ? <Body>{outcomeHold}</Body> : null);
  const statusLabels = {
    active: 'Active', completed: 'Pairing completed', cancelled: 'Pairing cancelled',
  } satisfies Record<string, NativeUiKey>;
  const statusLabel = Object.hasOwn(statusLabels, pair.status)
    ? statusLabels[pair.status as keyof typeof statusLabels]
    : 'Unknown status';
  const startedDay = deviceCalendarDay(pair.startedOn, localeFor(language), { dateOnly: true });
  const pairItem = JSON.stringify([draftScope, pair.id]);
  const goalKey = useRetainedDraftKey(app, mentorshipGoalSurface, pairItem, 'organization');
  const noteKey = useRetainedDraftKey(app, mentorshipNoteSurface, pairItem, 'organization');
  const outcomeKey = useRetainedDraftKey(app, mentorshipOutcomeSurface, pairItem, 'organization');
  const goalDraft = useRetainedDraft({ surface: mentorshipGoalSurface, item: pairItem, empty: EMPTY_SUPPORT_TEXT, fresh: true, scope: 'organization' });
  const noteDraft = useRetainedDraft({ surface: mentorshipNoteSurface, item: pairItem, empty: EMPTY_SUPPORT_TEXT, fresh: true, scope: 'organization' });
  const outcomeDraft = useRetainedDraft({ surface: mentorshipOutcomeSurface, item: pairItem, empty: EMPTY_SUPPORT_TEXT, fresh: true, scope: 'organization' });
  const goal = goalDraft.value.text;
  const note = noteDraft.value.text;
  const outcome = outcomeDraft.value.text;
  const setGoal = (update: string | ((current: string) => string)) => {
    goalDraft.set((current) => ({ text: typeof update === 'function' ? update(current.text) : update }));
  };
  const setNote = (update: string | ((current: string) => string)) => {
    noteDraft.set((current) => ({ text: typeof update === 'function' ? update(current.text) : update }));
  };
  const setOutcome = (update: string | ((current: string) => string)) => {
    outcomeDraft.set((current) => ({ text: typeof update === 'function' ? update(current.text) : update }));
  };
  const mounted = useRef(true);
  const unconfirmedMentorship = useRef<{
    goal: RetainedDraftEntry<Held<{ text: string }>> | null;
    note: RetainedDraftEntry<Held<{ text: string }>> | null;
    outcome: RetainedDraftEntry<Held<{ text: string }>> | null;
  }>({ goal: null, note: null, outcome: null });
  useEffect(() => {
    mounted.current = true;
    const held = unconfirmedMentorship.current;
    return () => {
      mounted.current = false;
      if (held.goal) settleRetainedDraft(held.goal, null);
      if (held.note) settleRetainedDraft(held.note, null);
      if (held.outcome) settleRetainedDraft(held.outcome, null);
    };
  }, []);
  const goalWaits = wordsAreWaiting(goalKey, unconfirmedMentorship.current.goal);
  const noteWaits = wordsAreWaiting(noteKey, unconfirmedMentorship.current.note);
  const outcomeWaits = wordsAreWaiting(outcomeKey, unconfirmedMentorship.current.outcome);
  const goalSend = useStepUpText<string>(`mentorship-goal:${pair.id}`, () => (goal.trim() ? goal : null), setGoal);
  const noteSend = useStepUpText<string>(`mentorship-note:${pair.id}`, () => (note.trim() ? note : null), setNote);
  return <Card>
    <Body muted>{t(statusLabel)} · {startedDay ? t('Started {date}', { date: startedDay }) : t('Date unavailable')}</Body>
    <Heading level={3}>{pair.mentorLabel} → {pair.menteeLabel}</Heading>
    {pair.outcome ? <Body>{pair.outcome}</Body> : null}
    <Heading level={3}>{t('Goals')}</Heading>
    {pair.goals.map((item) => <ReasonedPressable
      key={item.id}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: item.completed }}
      disabled={disabled || busy} disabledReason={disabled ? t(heldWords) : t('Wait for the current action to finish.')}
      onPress={() => { void commit(
        () => adapter.saveMentorshipGoal(actor, { pairId: pair.id, goalId: item.id, title: item.title, completed: !item.completed }),
        'Mentorship goal updated.',
      ); }}
      style={styles.goal}
    ><StepMark done={item.completed} /><Body style={styles.checkText}>{item.title}</Body></ReasonedPressable>)}
    {goalDraft.shown ? <View {...goalReveal.block} style={styles.revealBlock}>
      <TextInput {...goalReveal.field} accessibilityLabel={t('New goal for {name}', { name: pair.menteeLabel })} accessibilityHint={keptWordsHint(t, goalWaits && 'save')} maxLength={200} value={goal} onChangeText={setGoal} placeholder={t('New goal')} placeholderTextColor={theme.quietForeground} style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
      <KeptWordsLine kept={goalWaits && 'save'} />
      {!goalReveal.docked && goalFailure}
      <ActionsWithDock reveal={goalReveal} notice={goalFailure}>
        <Button label={t('Add goal')} variant="secondary" busy={busy} disabled={disabled || !goal.trim()} disabledReason={goal.trim() ? undefined : t('Write a goal first.')} onPress={() => {
          const submitted = goal; const title = submitted.trim(); const submittedEntry = readRetainedDraft(goalKey);
          unconfirmedMentorship.current.goal = submittedEntry;
          void commit(
            () => goalSend((typed) => typed === submitted, async () => {
              try {
                const answer: unknown = await adapter.saveMentorshipGoal(actor, { pairId: pair.id, title, completed: false });
                if (!mounted.current && submittedEntry) settleRetainedDraft(submittedEntry, null);
                return answer;
              } catch (error) {
                if ((needsStepUp(error) || provesNothingSaved(error)) && unconfirmedMentorship.current.goal === submittedEntry) {
                  unconfirmedMentorship.current.goal = null;
                }
                throw error;
              }
            }),
            'Mentorship goal saved.', undefined, `mentorship:${pair.id}:goal`,
          ).then((saved) => { if (saved) setGoal((current) => current === submitted ? '' : current); });
        }} />
      </ActionsWithDock>
    </View> : null}
    <Heading level={3}>{t('Notes')}</Heading>
    {pair.notes.map((item) => <Body key={item.id} muted>{item.authorLabel}: {item.body}</Body>)}
    {noteDraft.shown ? <View {...noteReveal.block} style={styles.revealBlock}>
      <TextInput {...noteReveal.field} accessibilityLabel={t('New note for {name}', { name: pair.menteeLabel })} accessibilityHint={keptWordsHint(t, noteWaits && 'save')} multiline maxLength={4000} value={note} onChangeText={setNote} placeholder={t('New note')} placeholderTextColor={theme.quietForeground} style={[styles.input, styles.multiline, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
      <KeptWordsLine kept={noteWaits && 'save'} />
      {!noteReveal.docked && noteFailure}
      <ActionsWithDock reveal={noteReveal} notice={noteFailure}>
        <Button label={t('Add note')} variant="secondary" busy={busy} disabled={disabled || !note.trim()} disabledReason={note.trim() ? undefined : t('Write a note first.')} onPress={() => {
          const submitted = note; const body = submitted.trim(); const submittedEntry = readRetainedDraft(noteKey);
          unconfirmedMentorship.current.note = submittedEntry;
          void commit(
            () => noteSend((typed) => typed === submitted, async () => {
              try {
                const answer: unknown = await adapter.addMentorshipNote(actor, { pairId: pair.id, body });
                if (!mounted.current && submittedEntry) settleRetainedDraft(submittedEntry, null);
                return answer;
              } catch (error) {
                if ((needsStepUp(error) || provesNothingSaved(error)) && unconfirmedMentorship.current.note === submittedEntry) {
                  unconfirmedMentorship.current.note = null;
                }
                throw error;
              }
            }),
            'Mentorship note saved.', undefined, `mentorship:${pair.id}:note`,
          ).then((saved) => { if (saved) setNote((current) => current === submitted ? '' : current); });
        }} />
      </ActionsWithDock>
    </View> : null}
    {staff && pair.status === 'active' && outcomeDraft.shown ? <View {...outcomeReveal.block} style={styles.revealBlock}>
      <TextInput {...outcomeReveal.field} accessibilityLabel={t('Outcome for {name}', { name: pair.menteeLabel })} accessibilityHint={keptWordsHint(t, outcomeWaits && 'save')} multiline maxLength={2000} value={outcome} onChangeText={setOutcome} placeholder={t('Outcome summary')} placeholderTextColor={theme.quietForeground} style={[styles.input, styles.multiline, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
      <KeptWordsLine kept={outcomeWaits && 'save'} />
      {!outcomeReveal.docked && outcomeNotice}
      <ActionsWithDock reveal={outcomeReveal} notice={outcomeNotice} style={styles.actions}>
        <Button label={t('Complete pairing')} disabled={disabled || busy} disabledReason={outcomeHold} disabledReasonInline={false} onPress={() => {
          const submitted = outcome; const submittedEntry = readRetainedDraft(outcomeKey);
          unconfirmedMentorship.current.outcome = submittedEntry;
          void commit(async () => {
            try {
              const answer: unknown = await adapter.transitionMentorshipPair(actor, { pairId: pair.id, status: 'completed', outcome: submitted });
              if (!mounted.current && submittedEntry) settleRetainedDraft(submittedEntry, null);
              return answer;
            } catch (error) {
              if ((needsStepUp(error) || provesNothingSaved(error)) && unconfirmedMentorship.current.outcome === submittedEntry) {
                unconfirmedMentorship.current.outcome = null;
              }
              throw error;
            }
          }, 'Mentorship completed.', undefined, `mentorship:${pair.id}:outcome`).then((saved) => {
            if (saved) setOutcome((current) => current === submitted ? '' : current);
          });
        }} />
        <Button label={t('Cancel pairing')} variant="destructive" disabled={disabled || busy} disabledReason={outcomeHold} disabledReasonInline={false} onPress={() => {
          const submitted = outcome; const submittedEntry = readRetainedDraft(outcomeKey);
          unconfirmedMentorship.current.outcome = submittedEntry;
          void commit(async () => {
            try {
              const answer: unknown = await adapter.transitionMentorshipPair(actor, { pairId: pair.id, status: 'cancelled', outcome: submitted });
              if (!mounted.current && submittedEntry) settleRetainedDraft(submittedEntry, null);
              return answer;
            } catch (error) {
              if ((needsStepUp(error) || provesNothingSaved(error)) && unconfirmedMentorship.current.outcome === submittedEntry) {
                unconfirmedMentorship.current.outcome = null;
              }
              throw error;
            }
          }, 'Mentorship cancelled.', undefined, `mentorship:${pair.id}:outcome`).then((saved) => {
            if (saved) setOutcome((current) => current === submitted ? '' : current);
          });
        }} />
      </ActionsWithDock>
    </View> : null}
  </Card>;
}

function MentorshipPanel({ heldWords, draftScope = '', model, actor, adapter, busy, disabled, commit, renderSaveFailure }: PanelProps) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const [mentorUserId, setMentorUserId] = useBusinessDraftState(model.mentorshipDirectory[0]?.userId ?? '');
  const [menteeUserId, setMenteeUserId] = useBusinessDraftState(model.mentorshipDirectory[1]?.userId ?? '');
  return <View style={styles.section}>
    {model.supportAccess.mode !== 'totals' ? <Heading level={2}>{t('Mentorship · {count}', { count: model.mentorshipPairs.length })}</Heading> : null}
    {model.configurationStaff ? <Card><Heading level={2}>{t('Create a pairing')}</Heading><Body muted>{t('Choose two active workers in the selected organization.')}</Body><Heading level={3}>{t('Mentor')}</Heading><View accessibilityRole="radiogroup" style={styles.choiceRow}>{model.mentorshipDirectory.map((person, index, choices) => <Pressable key={`mentor-${person.userId}`} accessibilityRole="radio" accessibilityLabel={radioChoiceLabel(t('Mentorship mentor'), person.label, index, choices.length, t)} accessibilityState={{ selected: mentorUserId === person.userId }} onPress={() => setMentorUserId(person.userId)} style={[styles.choice, { backgroundColor: mentorUserId === person.userId ? theme.secondary : theme.card, borderColor: mentorUserId === person.userId ? theme.ring : theme.border }]}><Text style={{ color: theme.foreground }}>{person.label}</Text></Pressable>)}</View><Heading level={3}>{t('Mentee')}</Heading><View accessibilityRole="radiogroup" style={styles.choiceRow}>{model.mentorshipDirectory.map((person, index, choices) => <Pressable key={`mentee-${person.userId}`} accessibilityRole="radio" accessibilityLabel={radioChoiceLabel(t('Mentorship mentee'), person.label, index, choices.length, t)} accessibilityState={{ selected: menteeUserId === person.userId }} onPress={() => setMenteeUserId(person.userId)} style={[styles.choice, { backgroundColor: menteeUserId === person.userId ? theme.secondary : theme.card, borderColor: menteeUserId === person.userId ? theme.ring : theme.border }]}><Text style={{ color: theme.foreground }}>{person.label}</Text></Pressable>)}</View><Button label={t('Create mentorship pair')} busy={busy} disabled={disabled || (!mentorUserId || !menteeUserId || mentorUserId === menteeUserId)} disabledReason={!mentorUserId || !menteeUserId ? t('Choose a mentor and a mentee first.') : mentorUserId === menteeUserId ? t('The mentor and mentee must be different people.') : undefined} onPress={() => { void commit(() => adapter.createMentorshipPair(actor, { mentorUserId, menteeUserId }), 'Mentorship pair created.'); }} /></Card> : null}
    {model.supportAccess.mode === 'totals' ? null : model.mentorshipPairs.length === 0
      ? <StateMessage title={t('No mentorship pairing')} body={t('A staff member can create a formal pairing.')} />
      : model.mentorshipPairs.map((pair) => <MentorshipPairCard
        key={pair.id}
        draftScope={draftScope}
        pair={pair}
        staff={canCloseMentorshipPair(model, pair)}
        actor={actor}
        adapter={adapter}
        busy={busy}
        disabled={disabled}
        commit={commit}
        renderSaveFailure={renderSaveFailure}
        heldWords={heldWords}
      />)}
  </View>;
}

type HandoffsPanelProps = PanelProps & {
  selectedHat: string;
  onNotice: (notice: MemberSupportNotice, placement?: SavePlacement) => void;
  /** Record 15783: the server stopped admitting this chapter Steward: the tab closes. */
  onRefused: () => void;
};

const HANDOFF_SEARCH_MIN_LENGTH = 2;
const HANDOFF_HISTORY_COPY = {
  en: {
    intro: 'The new committee member takes over only after they confirm the handoff. Completed handoffs stay in history.',
    empty: 'You’ll see the handoffs you sent, received, or can review here.',
  },
  es: {
    intro: 'El nuevo miembro del comité se hace cargo solo después de confirmar el traspaso. Los traspasos completados quedan en el historial.',
    empty: 'Aquí verás los traspasos que hayas enviado, recibido o puedas revisar.',
  },
};
const handoffDirections: Record<Handoff['direction'], NativeUiKey> = {
  incoming: 'Incoming', outgoing: 'Outgoing', overseen: 'Overseen',
};
const handoffStatuses: Record<HandoffStatus, NativeUiKey> = {
  pending: 'Handoff pending', acknowledged: 'Handoff acknowledged',
  declined: 'Handoff declined', cancelled: 'Handoff cancelled',
};

function HandoffsPanel({ draftScope = '', historyDay, model, actor, adapter, busy, disabled, commit, selectedHat, onNotice, onRefused, renderSaveFailure }: HandoffsPanelProps) {
  const app = useApp();
  const theme = useTheme();
  const { language, t } = useNativeUi();
  const historyCopy = HANDOFF_HISTORY_COPY[language];
  const block = useKeyboardRevealBlocks();
  const memberReveal = block('handoff-member', { dock: true });
  const stewardReveal = block('handoff-steward', { dock: true });
  const sendReveal = block('handoff-send', { dock: true });
  const announceSearch = useAccessibilityAnnouncementQueue(useId());
  const shortQueryHint = t('Enter at least {count} characters to search.', { count: HANDOFF_SEARCH_MIN_LENGTH });
  const [memberQuery, setMemberQuery] = useBusinessDraftState('');
  const [stewardQuery, setStewardQuery] = useBusinessDraftState('');
  const [members, setMembers] = useBusinessDraftState<HandoffPerson[]>([]);
  const [stewards, setStewards] = useBusinessDraftState<HandoffPerson[]>([]);
  const [emptySearch, setEmptySearch] = useBusinessDraftState({ member: false, steward: false });
  const [memberId, setMemberId] = useBusinessDraftState('');
  const [stewardId, setStewardId] = useBusinessDraftState('');
  const noteKey = useRetainedDraftKey(app, handoffNoteSurface, draftScope, 'organization');
  const noteDraft = useRetainedDraft({
    surface: handoffNoteSurface,
    item: draftScope,
    empty: EMPTY_HANDOFF_NOTE,
    fresh: true,
    scope: 'organization',
  });
  const note = noteDraft.value.note;
  const setNote = (next: string) => noteDraft.set({ note: next });
  const mounted = useRef(true);
  const unconfirmedNote = useRef<RetainedDraftEntry<Held<{ note: string }>> | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (unconfirmedNote.current) settleRetainedDraft(unconfirmedNote.current, null);
    };
  }, []);
  const noteWaits = wordsAreWaiting(noteKey, unconfirmedNote.current);
  const [status, setStatus] = useBusinessDraftState<'' | HandoffStatus>('');
  const [history, setHistory] = useBusinessDraftState<HandoffPage>(model.handoffs);
  const [searchingPeople, setSearchingPeople] = useBusinessDraftState(false);
  const [loadingHistory, setLoadingHistory] = useBusinessDraftState(false);
  const historyRequestRef = useRef(0);
  const peopleSearchRequestRef = useRef<Record<'member' | 'steward', number>>({ member: 0, steward: 0 });
  const memberQueryRef = useRef(memberQuery);
  const stewardQueryRef = useRef(stewardQuery);
  memberQueryRef.current = memberQuery;
  stewardQueryRef.current = stewardQuery;
  const statusRef = useRef<'' | HandoffStatus>(status);
  statusRef.current = status;
  const canInitiate = model.configurationStaff && canInitiateMemberHandoff(selectedHat === 'member' ? [] : [selectedHat]);

  useEffect(() => {
    const requestId = ++historyRequestRef.current;
    const currentStatus = statusRef.current;
    if (!currentStatus) {
      setHistory({
        items: currentStatus ? model.handoffs.items.filter((item) => item.status === currentStatus) : model.handoffs.items,
        nextCursor: currentStatus ? null : model.handoffs.nextCursor,
        loadError: model.handoffs.loadError,
      });
      setLoadingHistory(false);
      return;
    }
    setHistory({ items: [], nextCursor: null });
    setLoadingHistory(true);
    void withReadDeadline(adapter.listHandoffs(actor, { status: currentStatus })).then((value) => {
      if (historyRequestRef.current !== requestId) return;
      const page = value as HandoffPage;
      setHistory({ ...page, loadError: false });
    }).catch((error: unknown) => {
      if (historyRequestRef.current !== requestId) return;
      if (!model.configurationStaff && handoffListRefused(error)) { onRefused(); return; }
      setHistory({ items: [], nextCursor: null, loadError: true });
      onNotice(failureNotice('Handoff history could not be refreshed.'));
    }).finally(() => {
      if (historyRequestRef.current === requestId) setLoadingHistory(false);
    });
  }, [actor, adapter, model.configurationStaff, model.handoffs, onNotice, onRefused, setHistory, setLoadingHistory]);

  useEffect(() => () => {
    historyRequestRef.current += 1;
    peopleSearchRequestRef.current.member += 1;
    peopleSearchRequestRef.current.steward += 1;
  }, []);

  function updatePeopleQuery(kind: 'member' | 'steward', value: string) {
    peopleSearchRequestRef.current[kind] += 1;
    setSearchingPeople(false);
    setEmptySearch((previous) => ({ ...previous, [kind]: false }));
    if (kind === 'member') {
      memberQueryRef.current = value;
      setMemberQuery(value);
      setMembers([]);
      setMemberId('');
      return;
    }
    stewardQueryRef.current = value;
    setStewardQuery(value);
    setStewards([]);
    setStewardId('');
  }

  function noMatches(kind: 'member' | 'steward', query: string) {
    return t(kind === 'member' ? 'No workers match “{query}”.' : 'No receiving committee members match “{query}”.', { query });
  }

  async function searchPeople(kind: 'member' | 'steward') {
    if (!canInitiate) return;
    const query = (kind === 'member' ? memberQuery : stewardQuery).trim();
    if (query.length < HANDOFF_SEARCH_MIN_LENGTH) return;
    const requestId = ++peopleSearchRequestRef.current[kind];
    setSearchingPeople(true);
    setEmptySearch((previous) => ({ ...previous, [kind]: false }));
    onNotice(null);
    try {
      const result = await (kind === 'member'
        ? adapter.searchHandoffMembers(actor, query)
        : adapter.searchHandoffStewards(actor, query)) as HandoffPerson[];
      const currentQuery = kind === 'member' ? memberQueryRef.current : stewardQueryRef.current;
      if (peopleSearchRequestRef.current[kind] !== requestId || currentQuery.trim() !== query) return;
      const safe = (Array.isArray(result) ? result : []).filter((person) => person?.userId && person?.displayName);
      if (kind === 'member') setMembers(safe);
      else setStewards(safe);
      if (Array.isArray(result) && safe.length === 0) {
        setEmptySearch((previous) => ({ ...previous, [kind]: true }));
        // Drawn with what was typed; said without it.
        announceSearch(t(kind === 'member' ? 'No workers match this search.' : 'No receiving committee members match this search.'));
      }
    } catch {
      const currentQuery = kind === 'member' ? memberQueryRef.current : stewardQueryRef.current;
      if (peopleSearchRequestRef.current[kind] !== requestId || currentQuery.trim() !== query) return;
      onNotice(failureNotice(`${kind === 'member' ? 'Worker' : 'Committee'} search could not be completed.`),
        kind === 'member' ? 'handoff-member' : 'handoff-steward');
    } finally {
      if (peopleSearchRequestRef.current[kind] === requestId) setSearchingPeople(false);
    }
  }

  async function filterHistory(nextStatus: '' | HandoffStatus) {
    const requestId = ++historyRequestRef.current;
    setStatus(nextStatus);
    setHistory({ items: [], nextCursor: null });
    setLoadingHistory(true);
    onNotice(null);
    try {
      const page = await withReadDeadline(adapter.listHandoffs(actor, { status: nextStatus || null })) as HandoffPage;
      if (historyRequestRef.current !== requestId) return;
      setHistory({ ...page, loadError: false });
    } catch (error) {
      if (historyRequestRef.current !== requestId) return;
      if (!model.configurationStaff && handoffListRefused(error)) { onRefused(); return; }
      setHistory({ items: [], nextCursor: null, loadError: true });
      onNotice(failureNotice('Handoff history could not be filtered.'));
    } finally {
      if (historyRequestRef.current === requestId) setLoadingHistory(false);
    }
  }

  async function loadOlder() {
    if (!history.nextCursor) return;
    const requestId = ++historyRequestRef.current;
    const cursor = history.nextCursor;
    const currentStatus = status;
    setLoadingHistory(true);
    onNotice(null);
    try {
      const page = await withReadDeadline(adapter.listHandoffs(actor, {
        status: currentStatus || null,
        beforeCreatedAt: cursor.createdAt,
        beforeId: cursor.id,
      })) as HandoffPage;
      if (historyRequestRef.current !== requestId) return;
      setHistory((current) => ({ items: [...current.items, ...page.items], nextCursor: page.nextCursor, loadError: false }));
    } catch (error) {
      if (historyRequestRef.current !== requestId) return;
      if (!model.configurationStaff && handoffListRefused(error)) { onRefused(); return; }
      setHistory((current) => ({ ...current, loadError: true }));
      onNotice(failureNotice('Older handoffs could not be loaded.'));
    } finally {
      if (historyRequestRef.current === requestId) setLoadingHistory(false);
    }
  }

  function transitionHandoff(item: Handoff, nextStatus: HandoffStatus) {
    const operation = nextStatus === 'acknowledged'
      ? () => adapter.acknowledgeHandoff(actor, item.id)
      : nextStatus === 'declined'
        ? () => adapter.declineHandoff(actor, item.id)
        : () => adapter.cancelHandoff(actor, item.id);
    const success = nextStatus === 'acknowledged'
      ? 'Handoff acknowledged and responsibility updated.'
      : nextStatus === 'declined'
        ? 'Handoff declined.'
        : 'Handoff cancelled.';
    const run = () => { void commit(operation, success); };
    if (nextStatus === 'cancelled') {
      Alert.alert(
        t('Cancel handoff?'),
        t('The receiving committee member will no longer be able to acknowledge this handoff.'),
        [
          { text: t('Keep handoff'), style: 'cancel' },
          { text: t('Cancel handoff'), style: 'destructive', onPress: run },
        ],
      );
      return;
    }
    run();
  }

  const selectedMember = members.find((person) => person.userId === memberId) ?? null;
  const selectedSteward = stewards.find((person) => person.userId === stewardId) ?? null;
  const selfHandoff = Boolean(selectedMember && selectedSteward
    && selectedMember.userId === selectedSteward.userId);
  const loadedPendingCount = model.handoffs.items.filter((item) => item.status === 'pending').length;
  const memberNotice = renderSaveFailure?.('handoff-member') ?? (emptySearch.member ? <Body>{noMatches('member', memberQuery.trim())}</Body> : null);
  const stewardNotice = renderSaveFailure?.('handoff-steward') ?? (emptySearch.steward ? <Body>{noMatches('steward', stewardQuery.trim())}</Body> : null);
  const sendNotice = renderSaveFailure?.('handoff-send');
  const statuses: ReadonlyArray<{ id: '' | HandoffStatus; label: string }> = [
    { id: '', label: language === 'es' ? t('All handoffs') : 'All' },
    { id: 'pending', label: language === 'es' ? t('Pending handoffs') : 'Pending' },
    { id: 'acknowledged', label: language === 'es' ? t('Acknowledged handoffs') : 'Acknowledged' },
    { id: 'declined', label: language === 'es' ? t('Declined handoffs') : 'Declined' },
    { id: 'cancelled', label: language === 'es' ? t('Cancelled handoffs') : 'Cancelled' },
  ];

  return <View style={styles.section}>
    <Card hero>
      <Heading level={2}>{t('Committee handoffs')}</Heading>
      <Body muted>{historyCopy.intro}</Body>
      {history.loadError
        ? <Body>{t('Handoff history needs a refresh.')}</Body>
        : !model.handoffs.loadError ? <Body>{t('Latest page · {count} pending', { count: loadedPendingCount })}</Body> : null}
    </Card>

    {canInitiate ? <Card>
      <Heading level={3}>{t('Start a handoff')}</Heading>
      <View {...memberReveal.block} style={styles.revealBlock}>
      <TextInput {...memberReveal.field} accessibilityLabel={t('Search workers for handoff')} accessibilityHint={shortQueryHint} value={memberQuery} onChangeText={(value) => updatePeopleQuery('member', value)} maxLength={100} placeholder={t('Search workers')} placeholderTextColor={theme.quietForeground} style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
      {memberQuery.trim().length < HANDOFF_SEARCH_MIN_LENGTH ? <Body muted>{shortQueryHint}</Body> : null}
      <ActionsWithDock reveal={memberReveal} notice={memberNotice}>
        <Button label={t('Search workers')} variant="secondary" busy={searchingPeople} disabled={disabled || (busy || searchingPeople || memberQuery.trim().length < HANDOFF_SEARCH_MIN_LENGTH)} disabledReason={memberQuery.trim().length < HANDOFF_SEARCH_MIN_LENGTH ? shortQueryHint : undefined} onPress={() => { void searchPeople('member'); }} />
      </ActionsWithDock>
      {!memberReveal.docked && memberNotice}
      </View>
      {members.length > 0 ? <View accessibilityRole="radiogroup" style={styles.choiceRow}>{members.map((person, index, choices) => <Pressable key={`handoff-member-${person.userId}`} accessibilityRole="radio" accessibilityLabel={radioChoiceLabel(t('Handoff worker'), person.displayName, index, choices.length, t)} accessibilityState={{ selected: memberId === person.userId }} onPress={() => { setMemberId(person.userId); void haptics.select(); }} style={[styles.choice, { backgroundColor: memberId === person.userId ? theme.secondary : theme.card, borderColor: memberId === person.userId ? theme.ring : theme.border }]}><Text style={{ color: memberId === person.userId ? theme.secondaryForeground : theme.cardForeground }}>{person.displayName}</Text></Pressable>)}</View> : null}

      <View {...stewardReveal.block} style={styles.revealBlock}>
      <TextInput {...stewardReveal.field} accessibilityLabel={t('Search receiving committee members')} accessibilityHint={shortQueryHint} value={stewardQuery} onChangeText={(value) => updatePeopleQuery('steward', value)} maxLength={100} placeholder={t('Search receiving committee members')} placeholderTextColor={theme.quietForeground} style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
      {stewardQuery.trim().length < HANDOFF_SEARCH_MIN_LENGTH ? <Body muted>{shortQueryHint}</Body> : null}
      <ActionsWithDock reveal={stewardReveal} notice={stewardNotice}>
        <Button label={t('Search receiving committee members')} variant="secondary" busy={searchingPeople} disabled={disabled || (busy || searchingPeople || stewardQuery.trim().length < HANDOFF_SEARCH_MIN_LENGTH)} disabledReason={stewardQuery.trim().length < HANDOFF_SEARCH_MIN_LENGTH ? shortQueryHint : undefined} onPress={() => { void searchPeople('steward'); }} />
      </ActionsWithDock>
      {!stewardReveal.docked && stewardNotice}
      </View>
      {stewards.length > 0 ? <View accessibilityRole="radiogroup" style={styles.choiceRow}>{stewards.map((person, index, choices) => <Pressable key={`handoff-steward-${person.userId}`} accessibilityRole="radio" accessibilityLabel={radioChoiceLabel(t('Receiving committee member'), person.displayName, index, choices.length, t)} accessibilityState={{ selected: stewardId === person.userId }} onPress={() => { setStewardId(person.userId); void haptics.select(); }} style={[styles.choice, { backgroundColor: stewardId === person.userId ? theme.secondary : theme.card, borderColor: stewardId === person.userId ? theme.ring : theme.border }]}><Text style={{ color: stewardId === person.userId ? theme.secondaryForeground : theme.cardForeground }}>{person.displayName}</Text></Pressable>)}</View> : null}

      {noteDraft.shown ? <View {...sendReveal.block} style={styles.revealBlock}>
      <TextInput {...sendReveal.field} accessibilityLabel={t('Handoff note')} accessibilityHint={keptWordsHint(t, noteWaits && 'send')} multiline value={note} editable={!busy} onChangeText={setNote} maxLength={1000} placeholder={t('Only the context the receiving committee member needs')} placeholderTextColor={theme.quietForeground} style={[styles.input, styles.multiline, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
      {selfHandoff ? <Body muted>{t('The worker and receiving committee member must be different people.')}</Body> : null}
      <KeptWordsLine kept={noteWaits && 'send'} />
      {!sendReveal.docked && sendNotice}
      <ActionsWithDock reveal={sendReveal} notice={sendNotice}>
      <Button label={t('Send handoff')} busy={busy} disabled={disabled || (!selectedMember || !selectedSteward || selfHandoff)} disabledReason={!selectedMember || !selectedSteward ? t('Choose a worker and a receiving committee member first.') : selfHandoff ? t('The worker and receiving committee member must be different people.') : undefined} onPress={() => {
        if (!selectedMember || !selectedSteward || selfHandoff) return;
        const submittedNote = note;
        const submittedEntry = readRetainedDraft(noteKey);
        unconfirmedNote.current = submittedEntry;
        void commit(
          async () => {
            try {
              const answer: unknown = await adapter.initiateHandoff(actor, { memberUserId: selectedMember.userId, toStewardId: selectedSteward.userId, note: submittedNote.trim() })
                .catch((error: unknown) => { throw handoffSendFailure(error); });
              if (!mounted.current && submittedEntry) settleRetainedDraft(submittedEntry, null);
              return answer;
            } catch (error) {
              if ((needsStepUp(error) || provesNothingSaved(error)) && unconfirmedNote.current === submittedEntry) {
                unconfirmedNote.current = null;
              }
              throw error;
            }
          },
          'Handoff sent for acknowledgement.', undefined, 'handoff-send',
        ).then((saved) => {
          if (!saved) return;
          setMemberId('');
          setStewardId('');
          // The note was about this member: the next handoff starts without it.
          noteDraft.set((current) => current.note === submittedNote ? EMPTY_HANDOFF_NOTE : current);
        });
      }} />
      </ActionsWithDock>
      </View> : null}
    </Card> : <StateMessage title={t('Handoff history')} body={model.configurationStaff ? t('This role can review handoffs but cannot start one.') : t('Handoffs sent to you appear here. A campaign lead, Admin or campaign chair starts a handoff.')} />}

    <Heading level={3}>{t('Handoff history')}</Heading>
    <View accessibilityRole="radiogroup" style={styles.choiceRow}>{statuses.map((item, index, choices) => <Pressable key={`handoff-status-${item.id || 'all'}`} accessibilityRole="radio" accessibilityLabel={radioChoiceLabel(t('Handoff status'), item.label, index, choices.length, t)} accessibilityState={{ selected: status === item.id }} onPress={() => { void filterHistory(item.id); void haptics.select(); }} style={[styles.choice, { backgroundColor: status === item.id ? theme.secondary : theme.card, borderColor: status === item.id ? theme.ring : theme.border }]}><Text style={{ color: status === item.id ? theme.secondaryForeground : theme.cardForeground }}>{item.label}</Text></Pressable>)}</View>
    {history.loadError ? <StateMessage title={t('Handoff history is temporarily unavailable')}
      body={t('Other worker-support tools remain available.')}
      action={<Button label={t('Try again')} variant="secondary" busy={loadingHistory} disabled={disabled || busy} disabledReason={disabled ? t('An earlier change is not confirmed yet. Press Refresh first.') : t('Wait for the current action to finish.')}
        onPress={() => { void (history.nextCursor ? loadOlder() : filterHistory(status)); }} />} /> : null}
    {loadingHistory && !history.loadError && history.items.length === 0 ? <StateMessage loading skeletonRows={1} title={t('Loading handoff history')} body={t('Checking handoffs for this filter.')} /> : null}
    {!loadingHistory && !history.loadError && history.items.length === 0 ? <StateMessage
      title={status ? t('No handoffs match this filter') : t('No handoff history')}
      body={status ? t('Choose another status to see other handoffs.') : historyCopy.empty} /> : history.items.map((item) => <Card key={item.id}>
      <Body muted>{item.fromStewardName} → {item.toStewardName} · {t(
        Object.hasOwn(handoffDirections, item.direction) ? handoffDirections[item.direction] : 'Unknown direction',
      )}</Body>
      <Heading level={3}>{item.memberName}</Heading>
      <Body>{t(
        Object.hasOwn(handoffStatuses, item.status) ? handoffStatuses[item.status] : 'Unknown status',
      )}</Body>
      {item.note ? <Body muted>{item.note}</Body> : null}
      <Body muted>{historyDay?.(item.createdAt) ?? t('Date unavailable')}</Body>
      {item.canAcknowledge || item.canDecline || item.canCancel ? <View style={styles.actions}>
        {item.canAcknowledge ? <Button label={t('Acknowledge handoff')} disabled={disabled || (busy)} disabledReason={disabled ? t('An earlier change is not confirmed yet. Press Refresh first.') : t('Wait for the current action to finish.')} onPress={() => transitionHandoff(item, 'acknowledged')} /> : null}
        {item.canDecline ? <Button label={t('Decline handoff')} variant="secondary" disabled={disabled || (busy)} disabledReason={disabled ? t('An earlier change is not confirmed yet. Press Refresh first.') : t('Wait for the current action to finish.')} onPress={() => transitionHandoff(item, 'declined')} /> : null}
        {item.canCancel ? <Button label={t('Cancel handoff')} variant="destructive" disabled={disabled || (busy)} disabledReason={disabled ? t('An earlier change is not confirmed yet. Press Refresh first.') : t('Wait for the current action to finish.')} onPress={() => transitionHandoff(item, 'cancelled')} /> : null}
      </View> : null}
    </Card>)}
    {!history.loadError && history.nextCursor ? <Button label={t('Load older handoffs')} variant="secondary" busy={loadingHistory} disabled={disabled || (busy || loadingHistory)} disabledReason={disabled ? t('An earlier change is not confirmed yet. Press Refresh first.') : t('Wait for the current action to finish.')} onPress={() => { void loadOlder(); }} /> : null}
  </View>;
}

// Record 12874, areas 3 and 8: a short row of choices as an even grid (three, two or
// one to a row), or null for the free wrap.
function chipCell(labels: readonly string[]): ViewStyle | null {
  const columns = evenChipColumns(labels) ?? longChipColumns(labels);
  if (columns === null) return null;
  return { flexGrow: 1, width: columns === 1 ? '100%' : columns === 2 ? '48%' : '31%' };
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tab: { minHeight: minimumTouchTarget, justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.pill, paddingHorizontal: spacing.md },
  tabLabel: { fontSize: 14, lineHeight: 20, ...typeface.controlStrong },
  centered: { textAlign: 'center' },
  section: { gap: spacing.md },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  fieldLabel: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  check: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, padding: spacing.md },
  // The step words take the width left beside the check box and wrap inside the
  // card; without it a one-line step ran past the card's right border
  // (record 12780, findings ios-member-128 and android-member-138).
  checkText: { flex: 1, flexShrink: 1, minWidth: 0 },
  input: { minHeight: minimumTouchTarget, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, lineHeight: 22 },
  selectable: { fontSize: 16, lineHeight: 22 },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  actions: { gap: spacing.sm },
  // A field and its buttons, lifted together above the keyboard (record 11071).
  revealBlock: { gap: spacing.sm },
  history: { gap: spacing.xs },
  historyRow: { gap: 2, paddingVertical: spacing.xs },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  // Half a touch row: a pill on one line, and room for the words when a name takes two at larger text.
  choice: { minHeight: minimumTouchTarget, justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: minimumTouchTarget / 2, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  goal: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs },
});
