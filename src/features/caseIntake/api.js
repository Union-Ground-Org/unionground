// Case intake and case details (REQ-UG-STEWARD-CASEWORK-GAPS-20261030).
//
// public.open_member_case files a member's own case with its details, or a
// case a steward, coordinator or admin opens for a member in their scope (a
// steward opener becomes the case steward). claim_member_case lets a steward
// take an unassigned case; list_unassigned_chapter_cases lists those.
//
// The chapter-scoped calls came with 20261221016000. A database that does not
// have them yet works as it did before: a read answers with the earlier read,
// and a write asks scopedIntakeInstalled first, so it is sent once with the
// arguments that database takes. No write is ever sent again with fewer
// arguments, after a refusal or a missing function alike.

import { isCaseMemberSearchCapped } from "../../lib/caseMemberLabel.js";
import { isUnconfirmedWrite } from "../../lib/outbox.js";
import { MemberApiError } from "../../lib/memberApiError.js";
import { isStepUpRequired } from "../../lib/sessionRestriction.js";

const MISSING_ROUTINE = new Set(["PGRST202", "42883"]);
const MISSING_COLUMN = new Set(["42703", "PGRST204"]);

export function routineMissing(error) {
  return MISSING_ROUTINE.has(error?.code);
}

// true: this database has the chapter-scoped intake calls. false: it answered
// that it does not. null: it gave no answer. The question changes nothing and
// asks about no case. A yes is kept for the client's lifetime.
const scopedIntakeClients = new WeakSet();
export async function scopedIntakeInstalled(client) {
  if (scopedIntakeClients.has(client)) return true;
  const { error } = await client.rpc("casework_list_escalation_flags", { p_case_ids: [] });
  if (routineMissing(error)) return false;
  if (error) return null;
  scopedIntakeClients.add(client);
  return true;
}

function text(value) {
  const trimmed = String(value ?? "").trim();
  return trimmed ? trimmed : null;
}

function date(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? "")) ? String(value) : null;
}

export function caseIntakeArguments(fields = {}) {
  return {
    ...(fields.expectedChapterId !== undefined ? {
      p_expected_chapter_id: fields.expectedChapterId,
      p_acting_role: fields.actingRole,
    } : {}),
    p_member_id: fields.memberId || null,
    p_title: String(fields.title ?? "").trim(),
    p_case_type: fields.caseType,
    p_articles: String(fields.articles ?? "").trim(),
    p_deadline: date(fields.deadline),
    p_description: text(fields.description),
    p_incident_date: date(fields.incidentDate),
    p_remedy_sought: text(fields.remedySought),
    p_filing_status: ["informal", "filed"].includes(fields.filingStatus) ? fields.filingStatus : null,
    p_assign_self: fields.assignSelf !== false,
  };
}

// The member's own cases, newest first, with the words a filing is matched on. A second "Open again anyway" reads this and opens the case the
// first press already filed instead of filing another.
const FILED_CASE_COLUMNS = "id,user_id,reference,title,description,case_type,incident_date,remedy_sought,filing_status,articles,deadline,status,created_at";
export async function listMyFiledCases(client, memberId, chapterId, openedAt) {
  if (!memberId) throw new Error("Missing case member");
  let query = client.from("member_cases").select(FILED_CASE_COLUMNS).eq("user_id", memberId);
  if (chapterId) query = query.eq("chapter_id", chapterId);
  const since = new Date(Date.parse(openedAt) - FILED_CASE_SKEW_MS).toISOString();
  const { data, error } = await query.gte("created_at", since).order("created_at", { ascending: false }).limit(50);
  if (error) throw new MemberApiError("My cases", error);
  if (!Array.isArray(data)) throw new Error("Missing case list");
  return data;
}

// A few minutes of room each way, for a clock that is a little off.
const FILED_CASE_SKEW_MS = 5 * 60 * 1000;

// Compare the draft, not just the title. If the read is incomplete or
// ambiguous, keep the draft unconfirmed instead of creating another case.
export function filedCaseMatch(rows, fields, openedAt) {
  const earliest = Date.parse(openedAt);
  if (!Number.isFinite(earliest) || !Array.isArray(rows)) throw new Error("Incomplete filing check");
  const created = Date.now();
  const same = (row) => row?.id && row.status === "active"
    && (!fields.memberId || row.user_id === fields.memberId)
    && Date.parse(row.created_at) >= earliest - FILED_CASE_SKEW_MS
    && Date.parse(row.created_at) <= created + FILED_CASE_SKEW_MS
    && String(row.title ?? "").trim() === String(fields.title ?? "").trim()
    && String(row.description ?? "").trim() === String(fields.description ?? "").trim()
    && String(row.remedy_sought ?? "").trim() === String(fields.remedySought ?? "").trim()
    && String(row.articles ?? "").trim() === String(fields.articles ?? "").trim()
    && String(row.filing_status ?? "") === String(fields.filingStatus ?? "")
    && String(row.case_type ?? "") === String(fields.caseType ?? "")
    && String(row.deadline ?? "") === String(fields.deadline ?? "")
    && String(row.incident_date ?? "") === String(fields.incidentDate ?? "");
  const found = rows.filter(same);
  if (found.length > 1 || rows.length >= 50) throw new Error("Ambiguous filing check");
  return found.length === 1 ? found[0] : null;
}

export async function openMemberCase(client, fields) {
  // Without an answer the case is filed with its chapter: the database checks
  // it, or refuses a call it does not know and nothing is filed.
  const earlier = fields?.expectedChapterId !== undefined && await scopedIntakeInstalled(client) === false;
  const args = caseIntakeArguments(earlier ? { ...fields, expectedChapterId: undefined } : fields);
  const { data, error, status } = await client.rpc("open_member_case", args);
  if (!error) return earlier ? { ...data, chapterUnchecked: true } : data;
  // Sent once: a refusal, a missing
  // function included, is the answer. The old fallback to create_member_case
  // ran through the shared client as whoever was signed in by then and filed
  // this intake as that member's case. open_member_case is on every database
  // since 20261030204500.
  // Keep the transport status: a gateway error is not a refusal even if its
  // body happens to contain an error code that looks like one.
  throw Object.assign(new MemberApiError(args.p_member_id ? "Open case" : "Create case", error), { status });
}

export async function claimMemberCase(client, caseId) {
  const { data, error } = await client.rpc("claim_member_case", { p_case_id: caseId });
  if (error) throw new MemberApiError("Take case", error);
  return data;
}

// { state: "ready", rows } | { state: "unavailable" } (routine not deployed).
export async function listUnassignedChapterCases(client) {
  const { data, error } = await client.rpc("list_unassigned_chapter_cases");
  if (error) {
    if (routineMissing(error)) return { state: "unavailable", rows: [] };
    throw new MemberApiError("Cases waiting for a steward", error);
  }
  return { state: "ready", rows: Array.isArray(data) ? data : [] };
}

export async function listIntakeStewards(client, caseId, offset) {
  const { data, error } = await client.rpc("list_case_steward_candidates", {
    p_case_id: caseId, p_offset: offset, p_limit: 20,
  });
  if (error) throw new MemberApiError("Case Stewards", error);
  if (typeof data?.has_more !== "boolean" || !Array.isArray(data.candidates)
    || data.candidates.length > 20 || (data.has_more && data.candidates.length !== 20)
    || data.candidates.some((row) => !row?.userId || typeof row.is_ambiguous !== "boolean")) {
    throw new Error("Invalid case Steward page");
  }
  return data;
}

export const OPEN_REPORTS_LIMIT = 50;
const OPEN_REPORT_STATUSES = new Set(["new", "triaged", "in_progress"]);

// The open reports of the members this Steward covers in the selected chapter,
// newest first: { state: "ready", rows, more }. A database without the list, or
// one that answers that this person may read no reports here, says
// { state: "unavailable" }, and the desk shows nothing about reports.
export async function listStewardOpenReports(client, chapterId) {
  const { data, error } = await client.rpc("list_steward_open_intake_reports", {
    p_expected_chapter_id: chapterId, p_limit: OPEN_REPORTS_LIMIT,
  });
  if (routineMissing(error) || (error?.code === "42501" && !isStepUpRequired(error))) {
    return { state: "unavailable", rows: [], more: false };
  }
  if (error) throw new MemberApiError("Open reports", error);
  if (typeof data?.has_more !== "boolean" || !Array.isArray(data.reports) || data.reports.length > OPEN_REPORTS_LIMIT
    || data.reports.some((row) => !row?.id || !row.title || !OPEN_REPORT_STATUSES.has(row.status))) {
    throw new Error("Invalid open report list");
  }
  return { state: "ready", rows: data.reports, more: data.has_more };
}

// Sent once. The database locks the report, checks the Steward's coverage
// again, and answers a repeated request with the case it already opened.
export async function convertStewardReport(client, { reportId, chapterId }) {
  const { data, error, status } = await client.rpc("convert_steward_intake_report", {
    p_report_id: reportId, p_target: "case", p_expected_chapter_id: chapterId,
  });
  if (error) throw Object.assign(new MemberApiError("Convert report", error), { status });
  if (data?.target !== "case" || !data.targetId) throw new Error("Invalid report conversion");
  return { caseId: data.targetId };
}

const ESCALATION_CASE_BATCH = 100;
const ESCALATION_REASONS = new Set(["overdue", "critical_deadline"]);

// The escalation flags of many cases in one read, keyed by the deadline each
// one marks: Map(deadlineId, { reason, dueHours }). A case this person may not
// work is left out by the database. The flags add to a list that is already on
// screen, so a missing function, a refusal or a failed read answers none.
export async function listEscalationFlags(client, caseIds) {
  const ids = [...new Set((caseIds ?? []).filter(Boolean))];
  const flags = new Map();
  for (let start = 0; start < ids.length; start += ESCALATION_CASE_BATCH) {
    let data;
    try {
      const result = await client.rpc("casework_list_escalation_flags", { p_case_ids: ids.slice(start, start + ESCALATION_CASE_BATCH) });
      if (result.error || !Array.isArray(result.data)) return new Map();
      data = result.data;
    } catch { return new Map(); } // swallow-ok: the deadlines stay as they are without their flags
    for (const row of data) {
      if (row?.enabled !== true || !Number.isSafeInteger(row.dueHours) || !Array.isArray(row.flags)) continue;
      for (const flag of row.flags) {
        if (flag?.deadlineId && ESCALATION_REASONS.has(flag.reason)) flags.set(flag.deadlineId, { reason: flag.reason, dueHours: row.dueHours });
      }
    }
  }
  return flags;
}

export async function getIntakeDeadlineConfig(client, { chapterId, memberId, caseType, role }) {
  const { data, error } = await client.rpc("casework_get_intake_deadline_config", {
    p_chapter_id: chapterId, p_member_id: memberId, p_case_type: caseType, p_acting_role: role,
  });
  if (error) throw new MemberApiError("Case procedure", error);
  return data;
}

export async function searchCaseMembers(client, query, scope) {
  if (scope) {
    const { data, error } = await client.rpc("list_case_member_candidates", {
      p_query: String(query ?? "").trim(), p_acting_role: scope.role, p_expected_chapter_id: scope.chapterId,
    });
    // A database that has not had 20261221016000 yet answers with today's
    // search. Its rows carry no is_ambiguous, so the labels compare names on
    // the page as they do today. A refusal is an answer and never comes here.
    if (routineMissing(error)) {
      const rows = await searchCaseMembers(client, query);
      return { has_more: isCaseMemberSearchCapped(rows), candidates: rows };
    }
    if (error) throw new MemberApiError("Member search", error);
    if (typeof data?.has_more !== "boolean" || !Array.isArray(data.candidates)
      || data.candidates.length > 20 || data.candidates.some((row) => typeof row?.is_ambiguous !== "boolean")) {
      throw new Error("Invalid scoped member search");
    }
    return {
      has_more: data.has_more,
      candidates: data.candidates.map(({ userId, fullName, chapterName, unitName, is_ambiguous }) => (
        { userId, fullName, chapterName, unitName, is_ambiguous }
      )),
    };
  }
  const { data, error } = await client.rpc("list_case_member_candidates", { p_query: String(query ?? "").trim() });
  if (error) throw new MemberApiError("Member search", error);
  return Array.isArray(data) ? data : [];
}

// The case details are a separate read so a database without the new columns
// cannot break the case list that already loads; null means "not available".
export async function loadMemberCaseDetails(client, caseId) {
  const { data, error } = await client.from("member_cases")
    .select("id,description,incident_date,remedy_sought,filing_status")
    .eq("id", caseId)
    .maybeSingle();
  if (error) {
    if (MISSING_COLUMN.has(error.code) || /column .* does not exist/i.test(error.message || "")) return null;
    throw new MemberApiError("Case details", error);
  }
  if (!data) return null;
  return {
    description: data.description ?? null,
    incidentDate: data.incident_date ?? null,
    remedySought: data.remedy_sought ?? null,
    filingStatus: data.filing_status ?? null,
  };
}

export function isConfirmedIntakeRefusal(error) {
  // A gateway or transport failure can happen after the insert committed.
  // Only use explicit database refusals or PostgREST request/auth refusals.
  return !isUnconfirmedWrite(error) && error?.status !== 0 && !(error?.status >= 500)
    && /^(?:2[23][\dA-Z]{3}|42501|42883|P000[1-4]|PT4\d{2}|PGRST(?:20[2-4]|30[0-3]))$/.test(error?.code);
}
