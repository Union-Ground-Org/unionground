import type { PeerConversation } from '../lib/peerConversations';
import type { DemoChannel } from '../data/demoChannels';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import { mobileScreenFormatter, type OrganizationRegionalFormats } from '../lib/organizationRegionalFormats';
import { nativeInboxUnreadItemCount } from '../lib/messageInbox';
import { calendarDaysUntil, currentNextDeadline, nativeCaseDeadlinePhrase, type CaseNextDeadline } from '../lib/whatMattersShared';
import type { CompassPlace } from '../lib/compassPlaces';
import type { CompassScopeCode } from '../lib/compassScopeNotes';

export type MemberProfile = {
  id: string;
  firstName: string;
  fullName: string;
  initials: string;
  roleLine: string;
  memberSince: number | null;
  chapterID: string | null;
  language: 'en' | 'es';
};

export type MemberNotification = {
  copyKey?: string | null;
  id: string;
  title: string;
  body: string;
  kind: string;
  readAt: string | null;
  createdAt: string;
  href?: string;
  // Ledger 1690: a notice whose destination belongs to one organization
  // (organizationScoped) opens only while that organization is selected.
  organizationScoped?: boolean;
  organizationID?: string | null;
  /** The chapter of the case a notice is about; it names nothing by itself (#16124). */
  sourceChapterID?: string | null;
};

export const MAX_DASHBOARD_NOTIFICATIONS = 200;
export const MAX_DASHBOARD_CASES = 200;
export const MAX_DASHBOARD_CONVERSATIONS = 200;

export type MemberCase = {
  id: string;
  ownerID?: string;
  reference: string;
  title: string;
  deadline: string | null;
  caseType: string;
  step: string;
  status: string;
  updatedAt: string;
  // The zone the issue's dates are counted in; New York's until a
  // group's own zone is delivered.
  timeZone?: string | null;
  // The campaign the issue belongs to, whose clock its new times are typed on (#9446).
  chapterID?: string | null;
  // The procedure's name for `step` when `step` is one of its keys; absent for
  // free text.
  stepLabel?: string;
  // #16739: `step` is a key and the read that names it failed.
  stepNameUnavailable?: boolean;
  // BUG-UNIONGROUND-CASE-DEADLINE-MEMBER-AND-STAFF-READ-DIFFERENT-DATES-20261110:
  // the deadline the case runs to first; absent when it was not read.
  nextDeadline?: CaseNextDeadline | null;
  // #9465: the case's own date remains known, but its open step dates are not.
  stepDeadlinesUnavailable?: boolean;
};

export type MemberCaseUpdate = {
  id: string;
  caseID: string;
  body: string;
  createdAt: string;
  occurredOn?: string | null;
};

export type MemberCaseDetail = {
  item: MemberCase;
  updates: MemberCaseUpdate[];
  // Only projected for the case owner. Staff-only fields never enter exports.
  packetDetails?: {
    articles: string | null;
    description: string | null;
    incidentDate: string | null;
    remedySought: string | null;
    filingStatus: string | null;
    stewardName: string | null;
    coordinatorName: string | null;
  };
  // #15864: what was written when the case was opened, for everyone who may open
  // it, as the website's Case details. The case's own row permission decides.
  intake?: { description: string | null; incidentDate: string | null; remedySought: string | null; filingStatus: string | null };
  // #15864: whose case this is, read under a staff hat only; null when the name
  // could not be read or the person has none.
  memberName?: string | null;
  /** The name could not be read. Without it, null is the server's answer: none for this reader. */
  memberNameUnread?: true;
  // The contract articles on a case read under a staff hat (#14158, AS1); the
  // owner reads theirs from packetDetails.
  articles?: string | null;
  deadlines?: { id: string; kind?: string; label: string; due_at: string; time_zone?: string | null; status: 'active' | 'met' | 'extended' | 'waived' | 'missed' }[];
  transitions?: { id: string; from_step: string; to_step: string; outcome: string | null; created_at: string }[];
  // The case procedure's step key -> label, for the current step and transitions.
  stepLabels?: ReadonlyMap<string, string>;
  // The resolved procedure (casework_get_case_procedure) for the procedure
  // tree (#13236): null when none applies; procedureFailed when the read failed.
  procedure?: Record<string, unknown> | null;
  procedureFailed?: boolean;
  // Who holds the case (the tree's current step): the steward's or else the
  // coordinator's name, "" when no one is assigned, null when an assignee has
  // no stamped name.
  stewardName?: string | null;
  // Both people on the case, as the website's "Assigned to" names them (#14158,
  // AS3): a name, "" when that place is empty, null when nobody can be named.
  assignees?: { steward: string | null; coordinator: string | null };
  // The outcome a coordinator recorded on the member's own case (#7195); null
  // until one is recorded or when the reader is not the case owner.
  outcome?: { outcome: string; summary: string; recorded_at: string; updated_at: string } | null;
};

export type MemberConversation = {
  id: string;
  ownerUserId?: string;
  counterpartRole?: 'steward';
  // Null for the general "Chapter steward" thread; set for a thread opened
  // from a selected steward's roster card.
  stewardUserId?: string | null;
  /** The union it was opened in; null on older rows (#15989, src/lib/memberUnions.js). */
  organizationId?: string | null;
  title: string;
  initials: string;
  createdAt: string;
  updatedAt: string;
  unreadCount: number;
  awaitingReply?: boolean;
  latestMessage: string | null;
  latestMessageRemoved?: boolean;
};

export type MemberMessage = {
  reactions?: { kind: string; glyph: string; labelKey: string; count: number; mine: boolean }[];
  id: string;
  conversationID: string;
  senderKind: 'member' | 'steward';
  senderName: string;
  /** The account that wrote it; staff reads only. */
  senderID?: string;
  /** Empty string whenever `redactedAt` is set — the text no longer exists. */
  body: string;
  readAt: string | null;
  createdAt: string;
  // SEC-UG-MESSAGE-BODY-LIFECYCLE-20260904: a removed body is destroyed in
  // the database, so the phone receives a tombstone rather than hidden text and
  // renders the reason in the member's language.
  editedAt?: string | null;
  parentMessageID?: string | null;
  redactedAt?: string | null;
  redactionReason?: string | null;
};

/** The oldest message of a full newest-first page; earlier history is read strictly before it. */
export type MessageHistoryCursor = { createdAt: string; id: string };

export type MemberConversationThread = {
  conversation: MemberConversation;
  messages: MemberMessage[];
  readerIsStaff?: boolean;
  /** Set when the newest page was full, so earlier messages may exist. */
  earlierCursor?: MessageHistoryCursor | null;
};

export type MemberAction = {
  actionKey: string;
  actionKind: string;
  occurredAt: string;
};

export type MemberDashboard = {
  member: MemberProfile;
  notifications: MemberNotification[];
  cases: MemberCase[];
  conversations: MemberConversation[];
  weeklyActions: MemberAction[];
  // Add these to the live rows so local updates still change the metrics.
  unreadNotificationsBeyondList?: number;
  openCasesBeyondList?: number;
};

export type CompassMessage = {
  id: string;
  role: 'user' | 'assistant';
  body: string;
  sources?: CompassSource[];
  /** Pages this answer offers a button to; kept on this phone, never sent or saved. */
  places?: CompassPlace[];
};

export type CompassSource = {
  id: string;
  kind: string;
  title: string;
  ref: string;
  destination: CompassSourceDestination | null;
};

export type CompassSourceDestination =
  | `/feature/rights?source=${string}`
  | `/feature/chapter?source=${string}`
  | `/public/unions/${string}`;

export type CompassReply = {
  answer: string;
  /** The language the answer is in, when the question said it (#16169). */
  answerLanguage?: NativeLanguage;
  sources: CompassSource[];
  /** Where Compass searched, or could not (#15763). */
  scopeCodes?: CompassScopeCode[];
};

export function dashboardUnreadNotificationCount(dashboard: MemberDashboard): number {
  return dashboard.notifications.filter((item) => !item.readAt).length + (dashboard.unreadNotificationsBeyondList ?? 0);
}

// BUG-UG-MOBILE-HOME-MESSAGES-METRIC-COUNTS-CONVERSATIONS-ONLY-20260915:
// `channels` is what the Messages tab badge already counts. Callers that have
// no channel list in hand keep the direct-thread arithmetic they always had.
export const MEMBER_WEEKLY_ACTION_GOAL = 5;

export function dashboardMetrics(dashboard: MemberDashboard, channels: readonly DemoChannel[] = [], peers: readonly PeerConversation[] = []) {
  return {
    unreadNotifications: dashboardUnreadNotificationCount(dashboard),
    openCases: dashboard.cases.filter((item) => item.status === 'active').length + (dashboard.openCasesBeyondList ?? 0),
    // The total of unread direct messages. The preview Unread stat still adds
    // the channel total to it. It is not the Home Messages metric and must not
    // be published as an unlabelled "unread" count on the Work widget or the
    // reports card.
    unreadMessages: dashboard.conversations.reduce((sum, item) => sum + item.unreadCount, 0),
    // The Messages tab badge counts Unread-filter inbox items — direct threads,
    // private chats and chapter channels — through `nativeInboxUnreadItemCount`. Home's
    // Messages metric summed conversation.unreadCount only, so one inbox
    // reported two numbers to the same member. Anything that must agree with
    // the badge reads this field and passes the same channels the badge sees.
    unreadInboxItems: nativeInboxUnreadItemCount(dashboard.conversations, channels, peers),
    completedThisWeek: Math.min(dashboard.weeklyActions.length, MEMBER_WEEKLY_ACTION_GOAL),
  };
}

export function reportsUnreadMessagesCard(
  dashboard: MemberDashboard,
  channels: readonly DemoChannel[] = [],
): { label: string; value: string } {
  return {
    label: 'Unread messages',
    value: String(dashboardMetrics(dashboard, channels).unreadInboxItems),
  };
}

export function initialsForName(value: string): string {
  return value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase() ?? '')
    .join('');
}

// A case runs to its first open deadline: a step deadline before its own.
function firstDue(item: MemberCase, now: Date): string | null {
  const next = currentNextDeadline(item, now);
  return next?.kind === 'step' ? next.dueOn : item.deadline;
}

function compareCaseDeadlines(left: MemberCase, right: MemberCase, now: Date): number {
  const leftDue = firstDue(left, now);
  const rightDue = firstDue(right, now);
  if (leftDue && !rightDue) return -1;
  if (!leftDue && rightDue) return 1;
  const leftDeadline = leftDue ? Date.parse(`${leftDue}T12:00:00Z`) : Number.POSITIVE_INFINITY;
  const rightDeadline = rightDue ? Date.parse(`${rightDue}T12:00:00Z`) : Number.POSITIVE_INFINITY;
  const deadlineDelta = leftDeadline - rightDeadline;
  if (Number.isFinite(deadlineDelta) && deadlineDelta !== 0) return deadlineDelta;
  return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
}

export function nextActiveCase(cases: MemberCase[], now: Date = new Date()): MemberCase | null {
  const active = cases.filter((item) => item.status.toLowerCase() === 'active');
  active.sort((left, right) => compareCaseDeadlines(left, right, now));
  return active[0] ?? null;
}

// REQ-UG-LOVABLE-AUDIT-NATIVE-FIXES-BALLOT-FIRST-20261103 (audit
// MOB-STEWARD-04): My cases listed cases in load order, so a case due Aug 20
// could sit above one due Aug 18. The list follows the same deadline order as
// Home's next case, and the due date carries its year.
export function casesByDeadline(cases: readonly MemberCase[], now: Date = new Date()): MemberCase[] {
  // Active cases lead, as on Home; deadline order applies inside each group,
  // so a closed case with an old date never sits above open work (#7001).
  const active = (item: MemberCase) => item.status.toLowerCase() === 'active';
  return [...cases].sort((left, right) => Number(active(right)) - Number(active(left)) || compareCaseDeadlines(left, right, now));
}

// My cases: an open step deadline before the case's own deadline is the date
// shown, labeled in the words staff What to do next uses (a missed one reads
// as passed); otherwise the case's own due date, as before.
export function caseDueLine(item: Pick<MemberCase, 'deadline' | 'nextDeadline'>, now: Date, language: NativeLanguage = 'en', formats?: OrganizationRegionalFormats | null): string | null {
  const next = currentNextDeadline(item, now);
  if (next?.kind === 'step') return nativeCaseDeadlinePhrase({ kind: 'step', label: next.label, days: calendarDaysUntil(next.dueOn, now, next.timeZone), dueOn: next.dueOn }, language);
  return caseDueLabel(item.deadline, language, formats);
}

export function caseDueLabel(deadline: string | null, language: NativeLanguage = 'en', formats?: OrganizationRegionalFormats | null): string | null {
  if (!deadline) return null;
  const locale = language === 'es' ? 'es-US' : 'en-US';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(deadline) ? new Date(deadline + 'T12:00:00Z') : null;
  const label = date && Number.isFinite(date.getTime())
    ? mobileScreenFormatter(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }, formats).format(date)
    : deadline;
  return nativeUiText(language)('Due {date}', { date: label });
}
