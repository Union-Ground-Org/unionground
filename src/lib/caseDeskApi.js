// The alternate shell's case desk reads.
// Two bounded reads the desk's views need beside the steward and coordinator
// desk loaders, each under the server's own authorization:
// loadDeskCaseDetails casework_desk_case_details: opened and closing dates,
// the outcome where the caller already reads it, open
// contract clocks with their step rule, hearings and
// the settle/reopen history. It writes no access
// record, so the desk can draw every case before one
// is opened.
// loadStewardCaseloadPage the steward window past the desk's 200 active and
// 50 closed cases, on the same assignee predicate.

import { withLoadDeadline } from "./loadDeadline.js";

export const DESK_DETAILS_BATCH = 100;
// Well below the ten seconds a desk has for its whole read (SHELL_LOAD_DEADLINE_MS).
export const CASE_NAMES_DEADLINE_MS = 2_500;
export const STEWARD_CASE_PAGE = 100;
const LATEST_UPDATES_BATCH = 40;
const LATEST_UPDATES_PER_CASE = 20;
const STEWARD_CASE_SELECT = "id,user_id,chapter_id,reference,title,deadline,case_type,articles,step,status,updated_at,assigned_at,coordinator_name,created_at";

export class CaseDeskReadError extends Error {
  // `status` is the read's HTTP status: a gateway can refuse without a code.
  constructor(label, cause, status = null) {
    super(`${label} failed`);
    this.name = "CaseDeskReadError";
    this.code = cause?.code ?? null;
    this.status = status ?? null;
    this.cause = cause;
  }
}

const rows = (result, label) => {
  if (result?.error) throw new CaseDeskReadError(label, result.error, result.status);
  return Array.isArray(result?.data) ? result.data : [];
};
const list = (value) => (Array.isArray(value) ? value : []);
const RULE_KINDS = ["business_days", "calendar_days"];
const RULE_FROM = ["step_entry", "filing", "incident"];

// A configured step's deadline rule, or null when the clock was not set by
// one (a hand-entered deadline) or the rule is "no deadline".
function shapeRule(rule) {
  if (!rule || !RULE_KINDS.includes(rule.kind) || !RULE_FROM.includes(rule.from)) return null;
  const count = Number(rule.count);
  return Number.isSafeInteger(count) && count >= 0 ? { kind: rule.kind, count, from: rule.from } : null;
}

export function shapeDeskCaseDetails(row) {
  const outcome = row?.outcome && typeof row.outcome === "object" ? row.outcome : null;
  return {
    openedAt: row?.openedAt ?? null,
    closedAt: row?.closedAt ?? null,
    outcome: outcome ? { outcome: outcome.outcome ?? "", summary: outcome.summary ?? "", recordedAt: outcome.recordedAt ?? null } : null,
    clocks: list(row?.clocks).filter((clock) => clock?.id && clock.dueAt).map((clock) => ({
      id: clock.id,
      kind: clock.kind ?? "",
      label: clock.label ?? "",
      dueAt: clock.dueAt,
      status: clock.status ?? "active",
      stepLabel: clock.stepLabel ?? "",
      rule: shapeRule(clock.rule),
    })),
    hearings: list(row?.hearings).filter((hearing) => hearing?.id && hearing.dueAt).map((hearing) => ({
      id: hearing.id, label: hearing.label ?? "", dueAt: hearing.dueAt, status: hearing.status ?? "active",
    })),
    statusEvents: list(row?.statusEvents).filter((event) => event?.at).map((event) => ({
      at: event.at,
      from: event.from ?? null,
      to: event.to ?? null,
      actorRole: event.actorRole ?? null,
      actorName: event.actorName ?? "",
      byYou: event.byYou === true,
    })),
  };
}

// Details for every case id given, keyed by case id. Ids the caller cannot
// work are simply absent from the result.
export async function loadDeskCaseDetails(client, caseIds) {
  const ids = [...new Set(list(caseIds).filter(Boolean))];
  const batches = Array.from({ length: Math.ceil(ids.length / DESK_DETAILS_BATCH) }, (_, index) => ids.slice(index * DESK_DETAILS_BATCH, (index + 1) * DESK_DETAILS_BATCH));
  const results = await Promise.all(batches.map((batch) => client.rpc("casework_desk_case_details", { p_case_ids: batch })));
  const details = new Map();
  for (const result of results) {
    for (const row of rows(result, "Case desk details")) if (row?.caseId) details.set(row.caseId, shapeDeskCaseDetails(row));
  }
  return details;
}

// A case stays with its own chapter's coordinator when the member moves
// to another chapter, and the member's profile is then closed to them. The
// server still gives the name on the case, to that coordinator only. Keyed by
// case id; a case without an answer is absent. No page fails for a name, and
// none waits longer than `waitMs` for one, or asks when no time is left. `unread`
// holds the cases whose read failed or came too late, so "not given" is never said
// for them, and one lost batch takes no name from another.
export async function loadCaseMemberNames(client, caseIds, waitMs = CASE_NAMES_DEADLINE_MS) {
  const ids = [...new Set(list(caseIds).filter(Boolean))];
  const names = Object.assign(new Map(), { unread: new Set() });
  const batches = Array.from({ length: Math.ceil(ids.length / DESK_DETAILS_BATCH) }, (_, index) => ids.slice(index * DESK_DETAILS_BATCH, (index + 1) * DESK_DETAILS_BATCH));
  await Promise.all(batches.map(async (batch) => {
    const lost = () => { for (const id of batch) names.unread.add(id); };
    if (waitMs <= 0) { lost(); return; }
    try {
      const result = await withLoadDeadline(client.rpc("casework_desk_case_details", { p_case_ids: batch }), waitMs);
      // A database without this reader gives no name; every other failure is one.
      if (result?.error && !["PGRST202", "42883"].includes(result.error.code)) { lost(); return; }
      for (const row of list(result?.data)) {
        const name = typeof row?.memberName === "string" ? row.memberName.trim() : "";
        if (row?.caseId && name) names.set(row.caseId, name);
      }
    } catch { lost(); } // swallow-ok: lost or too late; `unread` tells the page, and the cases themselves have loaded.
  }));
  return names;
}

// One more page of the steward's own caseload: the same assignee-scoped
// predicate and order as the steward desk's windows (UB-CASE-05), with the id
// as the final tiebreak so pages never overlap. `offset` is how many rows of
// this status the desk already holds; one extra row proves another page.
export async function loadStewardCaseloadPage(client, { status = "active", offset = 0, limit = STEWARD_CASE_PAGE } = {}) {
  const session = await client.auth?.getSession?.();
  // Offline says nothing about the sign-in; any other answer ended it.
  if (session?.error) throw new CaseDeskReadError("Steward session", session.error, session.error.name === "AuthRetryableFetchError" ? null : 401);
  const uid = session?.data?.session?.user?.id ?? null;
  if (!uid) throw new CaseDeskReadError("Steward session", null, 401);
  const size = Math.min(Math.max(Number(limit) || STEWARD_CASE_PAGE, 1), STEWARD_CASE_PAGE);
  const from = Math.max(Number(offset) || 0, 0);
  let query = client.from("member_cases").select(STEWARD_CASE_SELECT)
    .eq("steward_user_id", uid).neq("user_id", uid).eq("status", status === "resolved" ? "resolved" : "active");
  query = status === "resolved"
    ? query.order("updated_at", { ascending: false })
    : query.order("deadline", { ascending: true, nullsFirst: false }).order("updated_at", { ascending: false });
  const page = rows(await query.order("id", { ascending: true }).range(from, from + size), "Steward caseload page");
  const shown = page.slice(0, size);
  const memberIds = [...new Set(shown.map((item) => item.user_id).filter(Boolean))];
  const caseIds = shown.map((item) => item.id);
  const [profilesResult, updateResults] = await Promise.all([
    memberIds.length ? client.from("member_profiles").select("id,full_name,initials").in("id", memberIds) : { data: [], error: null },
    Promise.all(Array.from({ length: Math.ceil(caseIds.length / LATEST_UPDATES_BATCH) }, (_, index) =>
      client.rpc("list_case_latest_updates", { p_case_ids: caseIds.slice(index * LATEST_UPDATES_BATCH, (index + 1) * LATEST_UPDATES_BATCH), p_per_case: LATEST_UPDATES_PER_CASE }))),
  ]);
  const namesUnavailable = Boolean(profilesResult.error);
  const profileById = new Map(list(profilesResult.data).map((row) => [row.id, row]));
  const updatesUnavailable = updateResults.some((result) => result.error);
  const updatesByCase = new Map();
  const totals = new Map();
  if (!updatesUnavailable) {
    for (const row of updateResults.flatMap((result) => list(result.data))) {
      if (!updatesByCase.has(row.case_id)) updatesByCase.set(row.case_id, []);
      updatesByCase.get(row.case_id).push({ id: row.id, body: row.body, createdAt: row.created_at, mentions: row.mentions || [] });
      totals.set(row.case_id, Number(row.total_count) || 0);
    }
  }
  return {
    cases: shown.map((item) => ({
      id: item.id,
      subjectUserId: item.user_id,
      memberName: namesUnavailable ? "Name unavailable" : profileById.get(item.user_id)?.full_name || "Member",
      memberInitials: namesUnavailable ? "?" : profileById.get(item.user_id)?.initials || "M",
      memberNameUnavailable: namesUnavailable,
      memberNameMissing: !namesUnavailable && !profileById.get(item.user_id)?.full_name,
      reference: item.reference,
      title: item.title,
      caseType: item.case_type,
      articles: item.articles,
      step: item.step,
      status: item.status,
      deadline: item.deadline,
      // This page reads no step deadlines: the case window says so.
      stepDeadlinesUnread: true,
      updatedAt: item.updated_at,
      assignedAt: item.assigned_at,
      createdAt: item.created_at,
      coordinatorName: item.coordinator_name,
      chapterId: item.chapter_id || "",
      updates: updatesByCase.get(item.id) || [],
      updatesTotal: totals.get(item.id) ?? 0,
      updatesUnavailable,
      review: null,
    })),
    hasMore: page.length > size,
    updatesUnavailable,
  };
}

export function createCaseDeskApi(client) {
  return {
    loadDetails: (caseIds) => loadDeskCaseDetails(client, caseIds),
    loadCaseloadPage: (options) => loadStewardCaseloadPage(client, options),
  };
}

// What a shared demo persona's case workspace may call on the Case Board: the
// reads below. Every other routine is a write, and answers as the server
// answers a shared demo write it refuses (42501 with this hint), so each form
// shows "Practice only" where it shows any refused save and nothing is sent.
// A routine not named here is refused too: a new write is closed by default.
const PRACTICE_READS = new Set([
  // Who a Steward may write to about a case, never the message itself.
  "listStewardMessageRecipients",
  "loadSettlement", "loadSettlementSummary", "loadSettlementEligibility", "loadCaseFiles",
  "loadDesk", "loadCases", "loadKpis", "getCaseProcedure", "getLastCaseMove", "listProcedures", "loadCaseDetails", "loadCaseworkCase",
  "loadCaseHistory", "loadCaseStewardEmails", "loadManagementWindow", "loadAccessCandidates", "loadAssignmentCandidates",
  "loadMentionCandidates", "listCaseRetaliationFlags", "loadCaseFilingWindows", "loadFilingWindowsForKind",
  "loadIdentityVisibility", "loadCaseRowTopic", "listArchivedCaseFiles", "openCaseFile", "listUlpDeadlines",
  "listOpenCaseDeadlines", "loadPendingExtensions", "listInformationRequests", "listDueInformationRequests",
  // Save changes on a case reads what is stored right before it saves.
  "readCaseChange",
  // casework_suggest_case_strength is a STABLE function: it computes the
  // suggested inputs and stores nothing. Recording a score stays a write.
  "suggestCaseStrength",
  // The member contact log on a case is a read; the
  // alternate shell's case desk must load it for a shared demo visitor too.
  "loadMemberContacts",
  // The member's open workplace issues offered to link a contact to.
  "loadMemberWorkplaceIssues",
]);

async function refusePracticeWrite() {
  throw Object.assign(new Error("Practice only"), { code: "42501", hint: "shared-demo-practice-only" });
}

// One wrapper per API object, so a workspace that reads again when its API
// changes does not read again on every render of the app.
const practiceApis = new WeakMap();

export function caseDeskPracticeApi(api) {
  if (!api) return api;
  if (!practiceApis.has(api)) {
    practiceApis.set(api, Object.fromEntries(Object.entries(api)
      .map(([name, value]) => [name, typeof value !== "function" || PRACTICE_READS.has(name) ? value : refusePracticeWrite])));
  }
  return practiceApis.get(api);
}

// The steward desk, the grievance coordinator desk and the Case Board
// carry a whole desk API (cases, inbox, forms, appointments, procedures and the
// casework hub). For a shared demo persona each is closed by default, as
// caseDeskPracticeApi is: only the reads named here (and the workspace reads
// above) are sent. Every other routine, including one added later, is refused
// the way caseDeskPracticeApi refuses a write, so the form shows "Practice
// only" and nothing reaches the shared demo cases; the next visitor still finds
// them as seeded. Writes were found that an earlier
// named list of writes had missed (two switches, case files, procedures, the hub).
export const DESK_PRACTICE_READS = Object.freeze(new Set([
  ...PRACTICE_READS,
  // Cases, case tools and the casework hub.
  "loadTrends", "searchCaseMembers", "listUnassignedCases", "readCaseAssignment", "readOpenedFormCase", "readIntakeCase", "loadStaffCandidates",
  "listSavedViews", "listArchivedSavedViews", "previewStarterProcedure", "listPrivateReminders",
  "listArchivedPrivateReminders", "loadCaseworkHub", "loadCaseDashboards", "loadCaseDashboardDeadlineCases",
  "loadCaseDashboardCase", "loadCoordinatorCase", "loadCoordinatorChapters", "loadChapterStewards", "loadCaseworkHistory", "listMacros", "loadCaseClosingFacts", "listCaseDeadlines", "loadCaseFiles",
  "canWriteCaseFiles", "findIntakeChapter", "searchClauses", "getIntakeDeadlineConfig", "listIntakeStewards",
  "listOpenReports", "listEscalationFlags", "scopedIntakeInstalled",
  // Inbox, forms and notices.
  "loadRequests", "loadThreads", "loadForms", "loadApprovedForms", "openFormAnswers", "loadBroadcasts", "getBroadcastReadCounts", "loadThreadMessages",
  "loadSourceLanding", "listMessageRevisions", "archiveStates", "listScheduled", "listCancelledScheduled",
  "listContactNotes", "loadLegalHold", "listEmailIntakes", "listDrafts", "loadDraft", "formFilingStatus",
  // Appointments and the steward's schedule.
  "loadAppointments", "loadAppointmentsPage", "slots", "loadScheduleDetails", "loadNotes", "loadArchivedBlackouts",
  "loadOAuthStatus", "loadImportStatus", "loadChapterAppointments", "loadChapterAppointmentCandidates",
  // An export receipt, not a change to the case: kept so a visitor can still export.
  "recordCaseExport",
]));

// Opening a case records a viewed_case access event, and a desk keeps a case
// closed until that record lands. A shared persona's record stays on this
// page: it answers as recorded and sends nothing, so the seeded cases still
// open and read while the shared account's access history gains nothing.
async function practiseAccessRecord() {
  return { ok: true, practice: true };
}

const practiceDeskApis = new WeakMap();

export function caseDeskPracticeWrites(api) {
  if (!api) return api;
  if (!practiceDeskApis.has(api)) {
    practiceDeskApis.set(api, Object.fromEntries(Object.entries(api).map(([name, value]) => {
      if (typeof value !== "function" || DESK_PRACTICE_READS.has(name)) return [name, value];
      return [name, ["recordAccess", "recordFormOpening"].includes(name) ? practiseAccessRecord : refusePracticeWrite];
    })));
  }
  return practiceDeskApis.get(api);
}
