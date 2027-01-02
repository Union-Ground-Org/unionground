// The Activity screen filtered on the PREVIEW kind
// vocabulary (case / message / vote) while the live producer stores
// member_notifications.kind from the check constraint below, so on SAMPLE the
// Votes filter read "No votes updates right now" with vote rows present and
// "Case deadline approaching" (kind deadlines) never matched Cases; and live
// rows carried no destination, so opening a notification never reached the
// protected screen it was about. One vocabulary lives here: both the preview
// and the live kinds map onto the Activity filter families, the glyph roles
// and a kind-based destination. No protected content is copied into the
// notification; the destination screens keep their own reauthorization.


// member_notifications_kind_check as of
// supabase/migrations/20260831110100_mi1_dues_ledger_mutations.sql.
export type LiveNotificationKind =
  | 'general' | 'deadlines' | 'cases' | 'forms' | 'votes' | 'events' | 'tasks' | 'appointments' | 'workload' | 'dues';
export const LIVE_NOTIFICATION_KINDS: readonly LiveNotificationKind[] = [
  'general', 'deadlines', 'cases', 'forms', 'votes', 'events', 'tasks', 'appointments', 'workload', 'dues',
];

// The seeded preview rows (src/data/preview.ts) speak the singular forms.
export type PreviewNotificationKind =
  | 'vote' | 'case' | 'rights' | 'message' | 'chapter' | 'appointment' | 'form' | 'report' | 'admin';
export const PREVIEW_NOTIFICATION_KINDS: readonly PreviewNotificationKind[] = [
  'vote', 'case', 'rights', 'message', 'chapter', 'appointment', 'form', 'report', 'admin',
];

export type NotificationKindFamily = 'cases' | 'messages' | 'votes' | 'other';

export function notificationKindFamily(kind: string): NotificationKindFamily {
  switch (kind) {
    case 'case':
    case 'cases':
    case 'deadlines':
      return 'cases';
    case 'message':
    case 'messages':
      return 'messages';
    case 'vote':
    case 'votes':
      return 'votes';
    default:
      return 'other';
  }
}

// The glyph role the Activity screen draws for a kind. Live kinds fold onto
// the preview roles so the icon vocabulary (and its contrast-checked tints)
// stays one set.
export type NotificationGlyphRole =
  | 'vote' | 'case' | 'rights' | 'message' | 'chapter' | 'appointment' | 'form' | 'report' | 'admin' | 'general';

export function notificationGlyphRole(kind: string): NotificationGlyphRole {
  switch (kind) {
    case 'vote': case 'votes': return 'vote';
    case 'case': case 'cases': case 'deadlines': case 'tasks': case 'workload': return 'case';
    case 'message': case 'messages': return 'message';
    case 'chapter': case 'events': return 'chapter';
    case 'appointment': case 'appointments': return 'appointment';
    case 'form': case 'forms': return 'form';
    case 'report': case 'dues': return 'report';
    case 'rights': return 'rights';
    case 'admin': return 'admin';
    default: return 'general';
  }
}

// Where a LIVE notification of this kind opens. Live rows carry no target
// column (member_notifications: id, user_id, title, body, kind, read_at,
// created_at), so the destination is the feature the kind belongs to; a
// per-row target reference is a separate record if wanted. A null keeps the
// row text-only, as before. Preview rows carry their own explicit href and do
// not pass through here.
//
// BUG-UG-PRIVATE-TWO-PERSON-MESSAGES-SEND-NO-NOTIFICATION-20261118
// (#9173): a private two-person message notice (copy_key 'peer.message') is
// the one live row with a target: peer_conversation_id, the recipient's own
// conversation. It opens that conversation's screen, which reads the member's
// own list and shows "Conversation unavailable" for one it does not list, so
// the notice opens nothing the Messages list would not. A notice without a
// well-formed id opens Messages, as every other message notice does.
export const PEER_MESSAGE_COPY_KEY = 'peer.message';
// #16000: a message between a member and a Steward. The id is optional for
// notices written before migration 20261221067094.
export const MEMBER_CONVERSATION_COPY_KEYS = new Set(['steward.message', 'member.message']);
export const PAY_PROOF_NOTICE_SOURCE = 'pay-and-proof';
export const ACCOMMODATION_NOTICE_COPY_KEY = 'support.accommodation.updated';
export const ACCOMMODATION_NOTICE_DESTINATION = '/feature/member-support?source=accommodations';
// #15838: the notice of an urgent alert's request, and Emergency rights, where
// the open alerts stand.
export const STEWARD_ALERT_NOTICE_COPY_KEY = 'steward.request.alert';
export const STEWARD_ALERT_NOTICE_DESTINATION = '/feature/member-support?source=rights';
// #15912: a chapter's case setup needs a look. The chapters stand on the Admin's
// Home, under Needs your attention, so no other hat has anything to open,
// and Home lists the selected organization's chapters only.
export const CASE_SETUP_NOTICE_COPY_KEY = 'chapter.case_setup';
export const CASE_SETUP_NOTICE_DESTINATION = '/(tabs)/home';
// Ledger 1690: notices whose destination lists one organization's records, as
// the website's organizationScoped destinations (src/lib/notificationDestinations.js).
// #16151: a form waits in a chapter where no Steward can read it. The worn hat
// decides where a Steward is assigned (noticeForHat).
const FORM_STEWARD_COPY_KEYS: ReadonlySet<string> = new Set(['form.steward.missing', 'form.steward.members']);
export const ASSIGN_STEWARD_DESTINATION = '/feature/chapter-memberships';
export const ADVISOR_ASSIGN_STEWARD_DESTINATION = '/feature/advisor?source=roles';
const ORGANIZATION_SCOPED_NOTICE_KEYS: ReadonlySet<string> = new Set([ACCOMMODATION_NOTICE_COPY_KEY, STEWARD_ALERT_NOTICE_COPY_KEY, CASE_SETUP_NOTICE_COPY_KEY, ...FORM_STEWARD_COPY_KEYS]);

const STEWARD_CASE_STATUS_KEYS: ReadonlySet<string> = new Set(['case.steward.closed', 'case.steward.closed.several',
  'case.steward.reopened', 'case.steward.reopened.several']);
const STEWARD_CASELOAD_DESTINATION = '/feature/steward-caseload';

export function isOrganizationScopedNotice(copyKey?: string | null): boolean {
  return typeof copyKey === 'string' && ORGANIZATION_SCOPED_NOTICE_KEYS.has(copyKey);
}

/**
 * An organization-scoped notice opens only while its own organization is
 * selected. One with no organization (written before the server named it) or
 * from another organization stays plain text: the app never switches the
 * selected organization behind the person's back.
 */
export function noticeOpensHere<T extends { href?: string; organizationScoped?: boolean; organizationID?: string | null }>(
  notice: T, selectedOrganizationID: string | null | undefined,
): T {
  if (!notice.organizationScoped || !notice.href) return notice;
  if (notice.organizationID && selectedOrganizationID && notice.organizationID === selectedOrganizationID) return notice;
  const plain: T = { ...notice };
  delete plain.href;
  return plain;
}

/**
 * Role-gated notice destinations:
 * - Form-without-Steward notices open the Admin's or Advisor's screen; under
 *   any other hat they stay text.
 * - Member-to-Steward message notices (#16000) open `/conversation/<id>` only
 *   when the Steward direct audience is active; otherwise they stay plain text
 *   so tapping does not open a member-scoped read that reports the thread
 *   unavailable or mark the notice read without showing the message.
 * - An urgent alert's notice (#15838) opens Emergency rights the same way:
 *   that screen lists the open alerts only to a Steward, and is the reader's
 *   own checklist to everybody else.
 * - The notice about a chapter's case setup (#15912) opens Home under the Admin
 *   hat only: no other Home lists the chapters.
 */
export function noticeForHat<T extends { href?: string; copyKey?: string | null }>(
  notice: T,
  hat: string | null,
  directAudience?: 'member' | 'steward',
  canOpenQueue = false,
): T {
  if (notice.href && notice.copyKey && STEWARD_CASE_STATUS_KEYS.has(notice.copyKey)) {
    return { ...notice, href: hat === 'steward' ? STEWARD_CASELOAD_DESTINATION : '/work' };
  }
  // A saved notice can outlive the selected chapter or the coordinator grant.
  if (notice.href && (notice.copyKey === 'case.queue.new' || notice.copyKey === 'case.queue.new.other_chapter')) {
    return { ...notice, href: canOpenQueue ? '/feature/coordinator' : '/work' };
  }
  if ((notice.copyKey === 'member.message' && notice.href?.startsWith('/conversation/'))
    || (notice.copyKey === STEWARD_ALERT_NOTICE_COPY_KEY && notice.href === STEWARD_ALERT_NOTICE_DESTINATION)) {
    const canOpenAsSteward = directAudience ? directAudience === 'steward' : hat === 'steward';
    if (canOpenAsSteward) return notice;
    const plain: T = { ...notice };
    delete plain.href;
    return plain;
  }
  const caseSetup = notice.copyKey === CASE_SETUP_NOTICE_COPY_KEY && notice.href === CASE_SETUP_NOTICE_DESTINATION;
  if ((notice.href !== ASSIGN_STEWARD_DESTINATION && !caseSetup) || hat === 'admin') return notice;
  if (!caseSetup && hat === 'advisor') return { ...notice, href: ADVISOR_ASSIGN_STEWARD_DESTINATION };
  const plain: T = { ...notice };
  delete plain.href;
  return plain;
}
/**
 * Where a notice about one case leads once the server has said which case it is
 * (#16618): to that case, or to the list as before. Without a staff hat the case
 * screen shows only the reader's own cases, so a Steward's notice opens its case
 * under the Steward or Grievance coordinator hat only.
 */
export function oneCaseHref(found: { caseId: string; part?: string } | null, hat: string | null, list: string): string {
  if (!found) return list;
  const opens = found.part === 'member' || (found.part === 'steward' && (hat === 'steward' || hat === 'coordinator'));
  return opens ? `/issue/${encodeURIComponent(found.caseId)}` : list;
}
export const TASK_MESSAGE_NOTICE_DESTINATION = '/messages?show=tasks';
const conversationIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const staffAppointmentKeys = new Set([
  'appointment.booked.steward', 'appointment.cancelled.steward', 'appointment.rescheduled.steward',
  'appointment.reminder.hour.steward', 'appointment.reassigned.new_steward', 'appointment.reassigned.previous_steward',
]);

// The conversation a notice announces, or null when it is not a peer message
// notice or its id is not a well-formed conversation id.
export function peerNoticeConversation(copyKey?: string | null, peerConversationID?: string | null): string | null {
  if (copyKey !== PEER_MESSAGE_COPY_KEY) return null;
  return typeof peerConversationID === 'string' && conversationIdPattern.test(peerConversationID) ? peerConversationID.toLowerCase() : null;
}

function memberConversationId(copyKey?: string | null, conversationID?: string | null): string | null {
  if (typeof copyKey !== 'string' || !MEMBER_CONVERSATION_COPY_KEYS.has(copyKey)) return null;
  return typeof conversationID === 'string' && conversationIdPattern.test(conversationID) ? conversationID.toLowerCase() : null;
}

export function notificationDestination(kind: string, copyKey?: string | null, peerConversationID?: string | null, noticeID?: string | null, memberConversationID?: string | null): string | null {
  // The connected Reminders list excludes personal reminders. For those, the
  // notice itself holds the fired reminder's title and note.
  if (kind === 'general' && (copyKey === 'workflow.reminder.task' || copyKey === 'workflow.reminder.event')) return '/reminders';
  // #14110 (#13840, P5): an accommodation request's status was set or changed.
  // It opens Member support's requests, as the website does.
  if (kind === 'general' && copyKey === ACCOMMODATION_NOTICE_COPY_KEY) return ACCOMMODATION_NOTICE_DESTINATION;
  if (kind === 'general' && copyKey === CASE_SETUP_NOTICE_COPY_KEY) return CASE_SETUP_NOTICE_DESTINATION;
  // The same screen reads authorized reminders delivered to channel staff.
  if (kind === 'messages' && copyKey === 'reminder.here') return '/reminders';
  // #14987 (T1C, #15112): a Regional rep's name-only mention notice opens no
  // channel; it stays in Activity as text, as its push tap does.
  if (kind === 'messages' && copyKey === 'channel.regional_mention') return null;
  // #15919 / #16430: reported channel posts open the staff review list.
  if (kind === 'messages' && copyKey === 'channel.post_reported') return '/reported-posts';
  const peerConversation = peerNoticeConversation(copyKey, peerConversationID);
  if (peerConversation) return `/peer-conversation/${peerConversation}`;
  // #16000: open the Steward conversation the notice names. Without an id
  // (notices written before migration 20261221067094) it opens Messages.
  const memberConversation = kind === 'messages' ? memberConversationId(copyKey, memberConversationID) : null;
  if (memberConversation) return `/conversation/${memberConversation}`;
  // A task message has no task id on its row, so it opens the Messages tab,
  // whose Task discussions section lists the person's task threads
  // show=tasks selects the Tasks filter and clears any old search.
  if (kind === 'tasks' && copyKey === 'task.message') return TASK_MESSAGE_NOTICE_DESTINATION;
  if (copyKey && FORM_STEWARD_COPY_KEYS.has(copyKey)) return ASSIGN_STEWARD_DESTINATION;
  // Standalone filing reminders have no issue. The log rechecks the worker's
  // current access; the notice carries no entry, topic or jurisdiction.
  if (kind === 'deadlines' && copyKey === 'deadline.private.reminder') return `/feature/rights?source=${PAY_PROOF_NOTICE_SOURCE}`;
  // A worker's outcomes and dates name My issues. Other issue notices can be
  // for the committee, so keep their Work landing rather than opening My issues.
  const memberOutcome = kind === 'cases' && (copyKey === 'case.resolved' || copyKey === 'case.reopened'
    || copyKey === 'case.steward_changed' || copyKey === 'case.steward_first' || Boolean(copyKey?.startsWith('case.member.')));
  const memberDeadline = kind === 'deadlines' && (copyKey === 'deadline.case.days'
    || copyKey === 'deadline.case.tomorrow' || copyKey === 'deadline.case.today');
  if (memberOutcome || memberDeadline) return '/feature/cases';
  // #14158 (AS3): an offered issue, and its answer, are on the committee member's list.
  if (kind === 'cases' && copyKey?.startsWith('case.handoff.')) return '/feature/steward-caseload';
  // A new issue nobody holds yet is in the campaign lead's Issue queue, or in the
  // committee's list of issues waiting for somebody. Notices from other
  // campaigns stay on Work until the screen confirms access.
  if (kind === 'cases' && copyKey === 'case.queue.new') return '/feature/coordinator';
  if (kind === 'cases' && copyKey === 'case.waiting.new') return '/feature/steward-caseload';
  // #16618: an issue of theirs was closed or reopened; their list says which
  // (noticeForHat: only under the Committee hat).
  if (kind === 'cases' && copyKey && STEWARD_CASE_STATUS_KEYS.has(copyKey)) return STEWARD_CASELOAD_DESTINATION;
  // #15838: an urgent alert's request opens Worker support, Emergency rights.
  // A build that does not know the key falls through to the desk at /work.
  if (kind === 'cases' && copyKey === STEWARD_ALERT_NOTICE_COPY_KEY) return STEWARD_ALERT_NOTICE_DESTINATION;
  switch (notificationKindFamily(kind)) {
    case 'cases': return '/work';
    case 'messages': return '/messages';
    // Meeting poll results are on the web, separate from formal ballots.
    case 'votes': return kind === 'votes' && copyKey === 'poll.results' ? null : '/feature/voting';
    default: break;
  }
  switch (kind) {
    // Staff notices don't have a confirmed chapter for opening the steward schedule.
    case 'appointments': return copyKey && staffAppointmentKeys.has(copyKey) ? null : '/feature/appointments';
    case 'events': return '/feature/events';
    // The inert schema still allows kind 'dues', but Union Ground has no
    // dues screen, so such a row stays text-only instead of opening a route
    // that does not exist.
    case 'workload': return '/feature/workload';
    case 'forms': return '/feature/forms';
    case 'tasks': return '/work';
    default:
      return null;
  }
}
