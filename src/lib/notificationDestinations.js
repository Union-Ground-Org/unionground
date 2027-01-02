// BUG-UG-NOTIFICATION-ITEMS-DO-NOT-OPEN-WHAT-THEY-ANNOUNCE-20261004.
// A notification opens what it announces only when its copy key names one
// place. Keys not listed here, and rows written before the copy_key column
// (20261005100000), stay plain text rather than a control that goes nowhere.
// A chapter destination shows the member's selected chapter, so it opens only
// when the notice came from that chapter (source_chapter_id); a member in two
// chapters is never sent to the other chapter's record.
const ALERT_REQUEST_KEY = "steward.request.alert";
const DESTINATIONS = Object.freeze({
  "institutional.minutes.published": Object.freeze({ view: "hub", path: "/m/organize/record", chapterScoped: true }),
  // BUG-UG-MEMBER-NEVER-SEES-GRIEVANCE-OUTCOME-20261106: the notice
  // names no case, so it opens the member's Cases list.
  // (N10): the member
  // case-deadline notices say "Open Cases" too, so they open the same list. A
  // reopened case ("Open Cases to see its current status") opens it as well;
  // opening it re-reads the cached case (memberSessionLoader), like
  // case.resolved, so the list shows the case's current status.
  ...Object.fromEntries([
    "case.resolved", "case.reopened", "case.steward_changed", "case.steward_first",
    "deadline.case.days", "deadline.case.tomorrow", "deadline.case.today",
    "case.member.opened", // Staff opened a case for the member.
    "case.member.note", "case.member.step", "case.member.changes",
    "case.member.closed", "case.member.closed.several", "case.member.reopened", "case.member.reopened.several", "case.member.outcome",
  ].map((key) => [key, Object.freeze({ view: "cases", path: "/m/cases" })])),
  // A case was given to a Steward or a Grievance coordinator, or taken
  // from them. The notice names no case, so it opens their own list of cases;
  // under another hat it stays plain text (allowsView).
  ...Object.fromEntries(["case.steward.assigned", "case.steward.ended", "case.steward.several", "case.steward.undone", "case.steward.assigned.other_chapter", "case.steward.several.other_chapter", "case.waiting.new", "case.waiting.new.other_chapter",
    "case.steward.closed", "case.steward.closed.several", "case.steward.reopened", "case.steward.reopened.several"]
    .map((key) => [key, Object.freeze({ view: "steward", path: "/m/steward/caseload" })])),
  // A case given to a Grievance coordinator opens their Case queue.
  // Not the `.other_chapter` forms, whose case the open chapter did not list.
  // Their source_chapter_id is the open chapter of whoever assigned the case, not the
  // case's own, so nothing here can tell when the queue lists it: the words say where.
  ...Object.fromEntries(["case.coordinator.assigned", "case.coordinator.ended", "case.coordinator.several", "case.coordinator.undone"]
    .map((key) => [key, Object.freeze({ view: "coordinator", path: "/m/coordinator/cases/queue" })])),
  // A new case names no case, and the queue is sure to list it only while
  // the case's own chapter is open. Anywhere else the notice is no link: its words
  // say where the case is (notificationPresentation).
  ...Object.fromEntries(["case.queue.new", "case.queue.new.other_chapter"]
    .map((key) => [key, Object.freeze({ view: "coordinator", path: "/m/coordinator/cases/queue", chapterScoped: true })])),
  // An offered case, and its answer, are on the Steward's caseload.
  ...Object.fromEntries([
    "case.handoff.offered", "case.handoff.accepted", "case.handoff.declined",
  ].map((key) => [key, Object.freeze({ view: "steward", path: "/m/steward/caseload" })])),
  // Member handoff offers and answers live on Member support → Handoffs.
  ...Object.fromEntries([
    "member_handoff.offered", "member_handoff.accepted", "member_handoff.declined",
  ].map((key) => [key, Object.freeze({ view: "memberSupport", path: "/m/support/handoffs" })])),
  // N10: the booking member's notices say "Open Appointments". The steward's
  // copies name the steward desk and the reassigned steward's copies a
  // schedule this list does not show, so those stay plain.
  ...Object.fromEntries([
    "appointment.booked", "appointment.cancelled", "appointment.rescheduled",
    "appointment.reassigned.member", "appointment.reminder.day", "appointment.reminder.hour",
  ].map((key) => [key, Object.freeze({ view: "appointments", path: "/m/appointments" })])),
  // N10: event notices say "Open Events". Events also lists organization-wide
  // events from other chapters (memberApi fetchOrganizationWideEventArchive),
  // so an event another chapter announced can be there too: these open
  // Events from any chapter.
  ...Object.fromEntries([
    "event.created", "event.cancelled", "event.rescheduled", "event.restored", "event.reminder",
  ].map((key) => [key, Object.freeze({ view: "events", path: "/m/events" })])),
  // N10: a co-sign invitation says "Open Forms to review and accept or
  // decline"; Forms lists the person's co-sign requests.
  "cosign.invited": Object.freeze({ view: "forms", path: "/m/forms" }),
  // An accommodation request's status was set or changed. The notice
  // names no request and says "Open Member support", so it opens the
  // accommodation list there. That list is the selected organization's, so
  // the notice opens only when it came from that organization; one from another organization, or naming none, stays plain text.
  "support.accommodation.updated": Object.freeze({ view: "memberSupport", path: "/m/support/accommodations", organizationScoped: true }),
  // An urgent alert's request. The notice names no alert, so it opens
  // Member support, Emergency rights. That page is every member's own checklist
  // too and lists the open alerts only under the Steward hat in the alert's own
  // union, so anywhere else the notice stays plain text.
  [ALERT_REQUEST_KEY]: Object.freeze({ view: "memberSupport", path: "/m/support/rights", organizationScoped: true }),
  // Chapter channel notices say "Open Messages to
  // read it"; they open Messages on its chapter channels, only when the notice
  // came from the selected chapter (a notice that names no chapter stays
  // plain). The landing closes the open reader and keeps its draft.
  ...Object.fromEntries([
    "channel.mention", "channel.keyword", "channel.here", "channel.post",
    // The removed post's place in the channel carries the reason.
    "channel.post_removed", "channel.report_kept", "channel.report_removed",
  ].map((key) => [key, Object.freeze({ view: "messages", path: "/m/messages?filter=channel", chapterScoped: true })])),
  // The reported posts stand above the channels on Topics.
  "channel.post_reported": Object.freeze({ view: "hub", path: "/m/organize/organize", chapterScoped: true }),
  ...Object.fromEntries([
    "requests.invitation_suggested", "requests.access_requested",
    "requests.suggestion.approved", "requests.suggestion.declined",
    "requests.access.approved", "requests.access.declined",
  ].map((key) => [key, Object.freeze({ view: "settings", path: "/m/settings/requests" })])),
  // Access history lists each role and region given or taken. A changed
  // scope and an acting officer's days are not in it, so those stay plain text.
  ...Object.fromEntries([
    "role.given", "role.given.regional_rep", "role.ended", "role.all_ended", "role.several",
    "role.region_given", "role.region_ended", "role.undone",
  ].map((key) => [key, Object.freeze({ view: "accessHistory", path: "/m/access-history" })])),
  // "With your Admin role in ..., open Home": Needs your attention there
  // lists the chapters of the selected organization whose case setup needs a look,
  // so the notice opens only in the organization it came from. It names no chapter.
  "chapter.case_setup": Object.freeze({ view: "admin", path: "/m/admin", organizationScoped: true }),
  // The contract-end reminders go to organization administrators and
  // say "Open the Campaign profile", which is on Admin → Organization. That page
  // shows the selected organization's profile, so the notice opens only when
  // it came from that organization; another organization's reminder, or any
  // other hat (allowsView), stays plain text.
  ...Object.fromEntries([
    "contract.expiry.180", "contract.expiry.60",
  ].map((key) => [key, Object.freeze({ view: "admin", path: "/m/admin/organization", organizationScoped: true })])),
});

// A form waits in a chapter where no Steward can read it. The notice
// opens the page where the worn hat assigns one: the Advisor's Roles in the
// local, or the Admin's Roles, units and committees on the Chapter record. That
// record is every member's page too, so the Admin's own desk must be open to
// them. Both show the selected organization, so another one's notice stays text.
const FORM_STEWARD_KEYS = new Set(["form.steward.missing", "form.steward.members"]);
const FORM_STEWARD_PLACES = [
  { hat: ["advisor", "/m/advisor"], view: "advisor", path: "/m/advisor/roles" },
  { hat: ["admin", "/m/admin"], view: "hub", path: "/m/organize/record?part=roles" },
];

// A private two-person message notice opens that conversation. The row names
// it in peer_conversation_id (a participant's own conversation); a notice
// without a well-formed id stays plain text.
const PEER_MESSAGE_KEY = "peer.message";
// A message between a member and a Steward. The row names the
// member's own conversation in member_conversation_id. A notice without a
// well-formed id stays plain text, as a peer notice without its id does.
const MEMBER_CONVERSATION_KEYS = new Set(["steward.message", "member.message"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BALLOT_NOTICE_KEYS = new Set(["vote.opened", "vote.closing", "vote.results"]);
const BID_NOTICE_KEYS = new Set(["bid.results.posted", "bid.results.corrected"]);
const BID_NOTICE_PARAM = "bidNotice";
// The personal list only shows scheduled reminders. A fired personal
// reminder stays readable on its notification row.
const LINKED_REMINDER_KEYS = new Set(["workflow.reminder.task", "workflow.reminder.event"]);

function ballotNoticeId(item) {
  const id = item?.notice_ballot_id;
  return item?.kind === "votes" && BALLOT_NOTICE_KEYS.has(item.copy_key)
    && typeof id === "string" && id.length > 0 ? id : null;
}

export function bidNoticeIdFromSearch(search) {
  const id = new URLSearchParams(search).get(BID_NOTICE_PARAM);
  return id && UUID.test(id) ? id : null;
}

// The notice carries only a reference. A title and an open action come from
// the current reader's ballot list, never from the notification itself.
export function nameReadableBallotNotices(notifications, planItems, votingAvailable) {
  if (!votingAvailable || !notifications.some(ballotNoticeId)) return notifications;
  const ballots = new Map((planItems ?? []).filter((item) => item.kind === "ballot").map((item) => [item.id, item]));
  return notifications.map((item) => {
    const id = ballotNoticeId(item);
    const ballot = id && ballots.get(id);
    return ballot ? { ...item, title: `${item.title} · ${ballot.title}`, openBallotNotice: true } : item;
  });
}

// These notices name no case; public.open_case_notice finds the one a
// notice is about, for its reader and only while they may open it.
const ONE_CASE_NOTICES = new Set(["case.resolved", "case.reopened", "case.member.closed", "case.member.reopened", "case.member.outcome",
  "case.steward.closed", "case.steward.reopened"]);
const LOOKUP_MS = 4000;

/** Whether a notice of this kind is about one case, which `noticeCase` can find. */
export const isOneCaseNotice = (copyKey) => ONE_CASE_NOTICES.has(copyKey);

/**
 * The case a notice is about and the reader's part in it ("member" or "steward"), or
 * null: a notice about several cases, a case the reader may no longer open, no answer
 * in time, or a database that cannot say it yet. The website and both phones ask here.
 */
export async function noticeCase(client, item) {
  if (!ONE_CASE_NOTICES.has(item?.copy_key) || typeof item.id !== "string" || !UUID.test(item.id)) return null;
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), LOOKUP_MS); });
  try {
    const answer = await Promise.race([client.rpc("open_case_notice", { p_notification_id: item.id }), late]);
    const { caseId, part } = (answer && !answer.error ? answer.data : null) ?? {};
    return typeof caseId === "string" && UUID.test(caseId) ? { caseId, part } : null;
  } catch { return null; } finally { clearTimeout(timer); } // swallow-ok: no answer opens the list, as before
}

/**
 * The same destination with the case the notice is about, or unchanged, which opens the list.
 */
export async function withNoticeCase(client, item, destination) {
  const found = await noticeCase(client, item);
  return found ? { ...destination, path: `${destination.path}?${new URLSearchParams({ case: found.caseId })}` } : destination;
}

/**
 * From the list a notice has just opened on to its case. Not when a question about
 * unsaved work held the move, and not once the person has gone elsewhere: `revision`
 * changes with every move, every notice opened and every sign-in, also when the address
 * is the same again. A `?shell=` in the address is no reason to stay.
 */
export async function followNotice({ client, item, destination, revision, open }) {
  const address = () => window.location.pathname + window.location.search;
  const [there, then] = [address(), revision()];
  if (window.location.pathname !== destination.path.split("?")[0]) return;
  const target = await withNoticeCase(client, item, destination);
  if (target !== destination && address() === there && revision() === then) open(target);
}

// `allowsView(view, path)` is the worn hat's own check. A notice opens only a
// place that hat may show, so a staff hat never lands on its refusal page; a
// notice it may not open stays plain text.
export function notificationDestination(item, { chapterId = null, organizationId = null, allowsView = null } = {}) {
  if (FORM_STEWARD_KEYS.has(item?.copy_key)) {
    if (!allowsView || !organizationId || item.organization_id !== organizationId) return null;
    const place = FORM_STEWARD_PLACES.find(({ hat, view, path }) => allowsView(...hat) && allowsView(view, path));
    return place ? { view: place.view, path: place.path } : null;
  }
  const destination = destinationFor(item, chapterId, organizationId);
  if (!destination || (allowsView && !allowsView(destination.view, destination.path))) return null;
  if (item.copy_key === ALERT_REQUEST_KEY && !allowsView?.("steward", "/m/steward")) return null;
  return destination;
}

function destinationFor(item, chapterId, organizationId) {
  const ballotId = item?.openBallotNotice === true ? ballotNoticeId(item) : null;
  if (ballotId) return { view: "voting", path: `/m/voting?${new URLSearchParams({ ballot: ballotId })}` };
  const key = typeof item?.copy_key === "string" ? item.copy_key : "";
  if (item?.kind === "general" && BID_NOTICE_KEYS.has(key)) {
    // The round may belong to another chapter the recipient belongs to.
    // Route with only the notice ID so the server can recheck both grants.
    if (typeof item.id !== "string" || !UUID.test(item.id)) return null;
    return { view: "settings", path: `/m/settings/profile?${new URLSearchParams({ [BID_NOTICE_PARAM]: item.id })}` };
  }
  // The list RPC checks the recipient's access to each channel. This route
  // opens that list without requiring or changing the selected chapter.
  if ((item?.kind === "messages" && key === "reminder.here")
      || (item?.kind === "general" && LINKED_REMINDER_KEYS.has(key))) {
    return { view: "messages", path: "/m/messages?filter=reminder" };
  }
  // The notice has no thread ID; the inbox shows only conversations the
  // current reader can load. A notice for another known chapter stays plain.
  if (item?.kind === "tasks" && key === "task.message" && chapterId
      && (item.source_chapter_id == null || item.source_chapter_id === chapterId)) {
    return { view: "messages", path: "/m/messages?filter=task" };
  }
  if (key === PEER_MESSAGE_KEY) {
    const conversationId = item?.peer_conversation_id;
    if (typeof conversationId !== "string" || !UUID.test(conversationId)) return null;
    return { view: "messages", path: `/m/messages?peerConversation=${encodeURIComponent(conversationId)}` };
  }
  if (item?.kind === "messages" && MEMBER_CONVERSATION_KEYS.has(key)) {
    const conversationId = item?.member_conversation_id;
    if (typeof conversationId !== "string" || !UUID.test(conversationId)) return null;
    const id = encodeURIComponent(conversationId);
    // steward.message goes to the member, who reads it in Messages. member.message
    // goes to a Steward, who is never that conversation's owner, so Messages,
    // which lists only the reader's own conversations, can never show it.
    if (key === "member.message") return { view: "steward", path: `/m/steward?thread=${id}` };
    return { view: "messages", path: `/m/messages?conversation=${id}` };
  }
  if (!Object.hasOwn(DESTINATIONS, key)) return null;
  const destination = DESTINATIONS[key];
  if (destination.chapterScoped && (!chapterId || item.source_chapter_id !== chapterId)) return null;
  if (destination.organizationScoped && (!organizationId || item.organization_id !== organizationId)) return null;
  return { view: destination.view, path: destination.path };
}
