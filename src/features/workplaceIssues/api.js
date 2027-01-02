// A chapter's
// workplace issues, logged and followed by its Stewards and the staff who
// cover the chapter. Members never read one. The server
// decides every rule: who reads and writes (private.workplace_issue_reader),
// the held switch features.steward.workplace_issues, two-step verification and
// a full (not PIN-only) session. These are plain client.rpc calls, as in
// src/features/memberContacts/api.js.
import { isConfirmedIntakeRefusal } from "../caseIntake/api.js";
import { sharedDemoPracticeRefusalKey } from "../../lib/rpcErrorText.js";
import "../../lib/i18n/features/workplaceIssueRefusalsStrings.js";

export const WORKPLACE_ISSUE_STATUSES = Object.freeze(["open", "in_progress", "closed"]);
// The limits the database checks (supabase/migrations/20261218273000_steward_workplace_issue_tracker.sql).
export const WORKPLACE_ISSUE_TITLE_MAX = 160;
export const WORKPLACE_ISSUE_DESCRIPTION_MAX = 10000;
export const WORKPLACE_ISSUE_WORKSITE_OTHER_MAX = 120;
export const WORKPLACE_ISSUE_NOTE_MAX = 2000;
export const WORKPLACE_ISSUE_MEMBERS_MAX = 20;
export const WORKPLACE_ISSUE_PAGE = 25;
// The oldest raised date the tracker takes, as the report tracking keeps it (ten years).
export const WORKPLACE_ISSUE_OLDEST_DAYS = 3650;
// Only these member reports can be tracked as an issue.
export const TRACKABLE_INTAKE_CATEGORIES = Object.freeze(["workplace_issue", "safety"]);

function failure(error, label) {
  return Object.assign(new Error(`${label}: ${error?.message || "failed"}`), {
    code: error?.code ?? null, hint: error?.hint ?? null, details: error?.details ?? null, status: error?.status,
  });
}

function answer({ data, error }, label) {
  if (error) throw failure(error, label);
  return data;
}

export function newRequestKey() {
  return globalThis.crypto.randomUUID();
}
// The request for these words: the one they were sent with before, or a new
// one. The server answers a used key with what it stored first, so changed
// words under an old key would look saved and be lost.
/** @param {{key:string,words:string}|null|undefined} last @param {unknown} sent */
export function requestFor(last, sent) {
  const words = JSON.stringify(sent);
  return last?.words === words ? last : { key: newRequestKey(), words };
}

// One page of the chapter's issues: { canWrite, counts, worksites, issues, nextBefore }.
export async function listWorkplaceIssues(client, { chapterId, statuses = null, worksiteUnitId = null, worksiteOther = false, worksiteNone = false, before = null, limit = WORKPLACE_ISSUE_PAGE }) {
  const data = answer(await client.rpc("list_chapter_workplace_issues", {
    p_chapter_id: chapterId, p_status: statuses && statuses.length ? statuses : null,
    p_worksite_unit_id: worksiteUnitId || null, p_worksite_other: Boolean(worksiteOther),
    p_before: before, p_limit: limit,
    // Sent only when asked, so every other list goes on without it (20261221067249).
    ...(worksiteNone ? { p_worksite_none: true } : {}),
  }), "Workplace issues");
  return {
    canWrite: data?.canWrite === true,
    counts: { open: Number(data?.counts?.open ?? 0), in_progress: Number(data?.counts?.in_progress ?? 0), closed: Number(data?.counts?.closed ?? 0) },
    worksites: Array.isArray(data?.worksites) ? data.worksites : [],
    issues: Array.isArray(data?.issues) ? data.issues : [],
    nextBefore: data?.nextBefore ?? null,
  };
}

export async function getWorkplaceIssue(client, issueId) {
  return answer(await client.rpc("get_chapter_workplace_issue", { p_issue_id: issueId }), "Workplace issue");
}

// fields: { chapterId?, title, description, worksiteUnitId | worksiteOther, raisedOn }.
export async function saveWorkplaceIssue(client, { issueId = null, fields, members = null, expectedRevision = null, requestKey = null }) {
  return answer(await client.rpc("save_chapter_workplace_issue", {
    p_issue_id: issueId, p_fields: fields, p_members: members, p_expected_revision: expectedRevision,
    p_idempotency_key: requestKey,
  }), "Save workplace issue");
}

export async function setWorkplaceIssueStatus(client, { issueId, status, note = null, expectedRevision }) {
  return answer(await client.rpc("set_chapter_workplace_issue_status", {
    p_issue_id: issueId, p_status: status, p_note: note, p_expected_revision: expectedRevision,
  }), "Workplace issue status");
}

export async function addWorkplaceIssueUpdate(client, { issueId, note, requestKey }) {
  return answer(await client.rpc("add_chapter_workplace_issue_update", { p_issue_id: issueId, p_note: note, p_idempotency_key: requestKey }), "Workplace issue update");
}

// caseFields: title, caseType, articles, deadline, description, incidentDate,
// remedySought, filingStatus, assignSelf (open_member_case's own fields).
export async function convertWorkplaceIssueToCase(client, { issueId, memberId, caseFields, requestKey }) {
  return answer(await client.rpc("convert_chapter_workplace_issue_to_case", {
    p_issue_id: issueId, p_member_id: memberId, p_case: caseFields, p_idempotency_key: requestKey,
  }), "Turn workplace issue into a grievance");
}

export async function convertWorkplaceIssueToTask(client, { issueId, title = null, requestKey }) {
  return answer(await client.rpc("convert_chapter_workplace_issue_to_task", { p_issue_id: issueId, p_title: title, p_idempotency_key: requestKey }), "Turn workplace issue into a task");
}

export async function trackIntakeReportAsWorkplaceIssue(client, { reportId, requestKey }) {
  return answer(await client.rpc("track_member_intake_report_as_workplace_issue", { p_report_id: reportId, p_idempotency_key: requestKey }), "Track as a workplace issue");
}

// The API object the screens take; every routine is bound to one client.
export function workplaceIssuesApi(client) {
  if (!client?.rpc) return null;
  return {
    list: (options) => listWorkplaceIssues(client, options),
    get: (issueId) => getWorkplaceIssue(client, issueId),
    save: (input) => saveWorkplaceIssue(client, input),
    setStatus: (input) => setWorkplaceIssueStatus(client, input),
    addUpdate: (input) => addWorkplaceIssueUpdate(client, input),
    convertToCase: (input) => convertWorkplaceIssueToCase(client, input),
    convertToTask: (input) => convertWorkplaceIssueToTask(client, input),
    trackIntakeReport: (input) => trackIntakeReportAsWorkplaceIssue(client, input),
  };
}

// Why a read or open was refused, in the reader's words (visible-control
// honesty (c)); null when the answer was lost rather than refused.
const OPEN_REFUSALS = new Map([
  ["switch_off", "workplaceIssues.refused.switchOff"],
  ["other_chapter", "workplaceIssues.refused.otherChapter"],
  ["not_found", "workplaceIssues.refused.notFound"],
  ["mfa", "workplaceIssues.refused.mfa"],
  ["auth", "workplaceIssues.refused.signIn"],
]);

export function workplaceIssueOpenRefusalKey(error) {
  if (!error) return null;
  const practice = sharedDemoPracticeRefusalKey(error);
  if (practice) return practice;
  if (OPEN_REFUSALS.has(error.hint)) return OPEN_REFUSALS.get(error.hint);
  const message = String(error.message ?? "").replace(/^[^:]+: /u, "");
  if (message === "step-up required") return "workplaceIssues.refused.fullSession";
  if (message === "mfa required" || message === "authentication required") return "workplaceIssues.refused.mfa";
  if (error.code === "P0002") return "workplaceIssues.refused.notFound";
  if (error.code === "42501") return "workplaceIssues.refused.scope";
  return null;
}

// The refusals of a write: a field the reader can fix, a rule, or a refused open.
const WRITE_REFUSALS = new Map([
  ["title", "workplaceIssues.form.titleInvalid"],
  ["description", "workplaceIssues.form.descriptionInvalid"],
  ["worksite", "workplaceIssues.form.worksiteInvalid"],
  ["raised_on", "workplaceIssues.form.raisedOnInvalid"],
  ["members_limit", "workplaceIssues.form.membersLimit"],
  ["member_outside_chapter", "workplaceIssues.form.memberOutsideChapter"],
  ["closing_note", "workplaceIssues.detail.closingNoteRequired"],
  ["note", "workplaceIssues.detail.updateInvalid"],
  ["already_converted", "workplaceIssues.detail.alreadyConverted"],
  ["converted_case_removed", "workplaceIssues.detail.convertedCaseRemoved"],
  ["converted_task_removed", "workplaceIssues.detail.convertedTaskRemoved"],
  ["converted_task_archived", "workplaceIssues.detail.convertedTaskArchived"],
  ["description_with_report", "workplaceIssues.form.descriptionWithReport"],
  ["closed", "workplaceIssues.detail.closedNoConvert"],
  ["category", "workplaceIssues.track.wrongCategory"],
]);

export function workplaceIssueWriteRefusalKey(error) {
  if (!error) return null;
  if (error.code === "PT409") return "workplaceIssues.changed";
  const message = String(error.message ?? "").replace(/^[^:]+: /u, "");
  // Tasks are made in the chapter the reader is working in.
  if (message === "switch to the issue's chapter first") return "workplaceIssues.detail.switchChapter";
  if (message === "intake report unavailable") return "workplaceIssues.track.unavailable";
  if (WRITE_REFUSALS.has(error.hint)) return WRITE_REFUSALS.get(error.hint);
  const open = workplaceIssueOpenRefusalKey(error);
  if (open) return open;
  if (isConfirmedIntakeRefusal(error)) return "workplaceIssues.refused.fields";
  return null;
}

// A shared demo persona reads the tracker but never writes it: each write
// answers as the server answers a shared demo write it refuses, so the form
// says "Practice only" and nothing is sent (caseDeskPracticeApi's rule).
const PRACTICE_READS = new Set(["list", "get"]);
const practiceApis = new WeakMap();
async function refusePracticeWrite() {
  throw Object.assign(new Error("Practice only"), { code: "42501", hint: "shared-demo-practice-only" });
}
export function workplaceIssuesPracticeApi(api) {
  if (!api) return api;
  if (!practiceApis.has(api)) {
    practiceApis.set(api, Object.fromEntries(Object.entries(api).map(([name, value]) => [name, PRACTICE_READS.has(name) ? value : refusePracticeWrite])));
  }
  return practiceApis.get(api);
}
