import { isUnknownCall } from "./expectedSave.js";
import { t } from "./i18n.js";
import { retryAfterProbe } from "./eventSchemaCompatibility.js";
import { sensitiveContentRpc } from "./sensitiveContentApi.js";
import { caseworkHubAccessEnded } from "./caseworkHubAccess.js";
import { readSignedIn } from "./reloadAccess.js";
import { callPeerMessageRpc } from "../features/messaging/peerMessageRpc.js";
import { changedSave, nothingSent, sendWithVersion } from "./versionedRpc.js";
import { waivedByUnionGround } from "./wageClaimDeadlines.js";
import { MemberApiError, STEP_DEADLINE_PAGE, readOpenStepDeadlines } from "./memberApi.js";
import { withSoftRpcDeadline } from "./memberApiError.js";
import { missingTimeZoneColumn, withoutTimeZoneColumn } from "./timeZoneColumn.js";
import { OPEN_STEP_DEADLINE_STATUSES } from "./caseNextDeadline.js";
import { flagSafetyFiling, safetyRoute } from "./ulpDeadline.js";
import { takenBackReason } from "./caseSystemOutcome.js";
import { nameSearchPattern } from "./nameSearchPattern.js";
import { addDays, groupTimeZone } from "./zoneTime.js";
import { createOperationKeys, operationIntent } from "./operationKey.js";
import { formDraftSessionGeneration } from "./formDraftSessions.js";
import { isConfirmedRefusal } from "./outbox.js";
import { isServiceBusyError } from "./rpcErrorText.js";

// Stable outcome vocabulary stored on public.casework_step_transitions.outcome
// for case-board moves. Rows written before this key hold a translated
// sentence ("Moved on the case board." / "Movido en el tablero de casos.")
// and are left as-is: the column is free text by contract, and readers pass
// unknown values through verbatim. A backfill is not proposed because a
// migration during the in-flight B1 merge chain would collide with its
// ordering, and the historical sentences remain readable as prose.
export const CASEWORK_BOARD_MOVE_OUTCOME = "board_move";

const CASEWORK_OUTCOME_I18N_KEYS = Object.freeze({
  [CASEWORK_BOARD_MOVE_OUTCOME]: "caseworkOutcome.board_move",
  procedure_migration: "caseworkOutcome.procedure_migration",
});

export function formatCaseworkOutcome(outcome, t) {
  if (outcome == null) return "";
  const stored = String(outcome);
  const reason = takenBackReason(stored);
  if (reason !== null) return t("caseworkOutcome.taken_back", { reason });
  // Own-property lookup only. A plain object inherits Object.prototype, so a
  // user-typed outcome of "__proto__", "constructor" or "toString" would
  // otherwise resolve to an inherited member, reach t() as a non-string and
  // make React refuse to render the step-transition row. Unknown values —
  // user-typed prose and rows written before the key vocabulary — must come
  // back verbatim, and a translation that is not a string is not usable copy.
  if (!Object.hasOwn(CASEWORK_OUTCOME_I18N_KEYS, stored)) return stored;
  const translated = t(CASEWORK_OUTCOME_I18N_KEYS[stored]);
  return typeof translated === "string" ? translated : stored;
}

function unwrap(result, label) {
  if (result?.error) throw new MemberApiError(label, {
    ...result.error,
    message: result.error.message || "request failed",
  });
  return result?.data ?? null;
}

// A casework entry goes out under one key until it is saved, so the same
// entry sent again after a lost answer is stored once. The key belongs to the
// entry's own words and to the sign-in: other words, or the same words after they
// were saved, are a new entry. A refused try stored nothing itself, but an earlier
// one may have, so it does not end the key. `keyArgument` is the name the routine
// gives its key. The six routines that got a form with p_operation_id later are
// asked without it by a database that does not know it yet (it says so before it
// writes). Such a try may be stored without its key, so until the entry is saved
// every later error of it carries `keyless` as well: a further save can store it
// twice (the rule of src/features/messaging/draftSends.js).
const caseworkKeys = createOperationKeys(undefined, { maxAgeMs: Infinity });
const wentWithoutKey = new Set();
// Entries of which only the newest counts, by what they are about: the last one sent
// (`intent`) and the one `before` it. Once another one may be stored, the one before
// is over: entering it again means it as the newest. Another one that was refused
// stored nothing, so the one before is the newest still and keeps its key. Until the
// answer comes nobody knows, and entering the one before then is a new entry too.
const newestCounts = new Map();
function entryIsOver(intent) {
  caseworkKeys.settle(intent);
  wentWithoutKey.delete(intent);
}
async function saveCaseworkOnce(send, name, args, label, keyArgument = "p_operation_id", newestOf = null) {
  const session = formDraftSessionGeneration();
  const intent = operationIntent(name, { args, session });
  const about = newestOf && operationIntent(name, { newestOf, session });
  let mine = about ? newestCounts.get(about) : null;
  if (about && mine?.intent !== intent) {
    if (mine?.before) entryIsOver(mine.before);
    mine = { intent, before: mine?.intent ?? null, out: 0 };
    newestCounts.set(about, mine);
  }
  if (mine) mine.out += 1;
  const answered = (refused) => {
    if (!mine) return;
    mine.out -= 1;
    if (!mine.before || newestCounts.get(about) !== mine) return;
    // Another try of the same entry is still out and may be stored: its answer decides.
    if (refused && mine.out) return;
    if (!refused) entryIsOver(mine.before);
    else mine.intent = mine.before;
    mine.before = null;
  };
  const key = caseworkKeys.keyFor(intent);
  const mayBeStored = wentWithoutKey.has(intent);
  try {
    const saved = unwrap(keyArgument === "p_operation_id"
      ? await callPeerMessageRpc((sent) => {
        if (!sent.p_operation_id) wentWithoutKey.add(intent);
        return send(sent);
      }, name, args, key)
      : await send({ ...args, [keyArgument]: key }), label);
    entryIsOver(intent);
    answered(false);
    return saved;
  } catch (error) {
    answered(isConfirmedRefusal(error));
    // Refused, or met by a busy database, at the first try without its key: nothing is stored.
    if (!mayBeStored && (isConfirmedRefusal(error) || isServiceBusyError(error))) wentWithoutKey.delete(intent);
    throw Object.assign(error, { keyless: wentWithoutKey.has(intent) });
  }
}

// The key of an entry whose answer was lost brings that entry back, also when it
// was finished since. Entering it again then means a new one: nothing else runs any
// more. Its key ended with the answer, so the second call has a key of its own.
// Never under another sign-in than the one that pressed.
async function saveUnlessFinished(save, finished) {
  const session = formDraftSessionGeneration();
  const row = await save();
  return finished.includes(row?.status) && session === formDraftSessionGeneration() ? save() : row;
}

async function actorId(client) {
  const auth = unwrap(await client.auth.getUser(), "Load actor");
  if (!auth?.user?.id) throw new Error("Authenticated actor required");
  return auth.user.id;
}

async function list(query, label) {
  const rows = unwrap(await query, label);
  return Array.isArray(rows) ? rows : [];
}

// A read that names a time_zone column runs once without it on a database
// whose zone migration has not applied yet (as the clocks below do), so the
// zone stays a display aid and never stops the read.
async function readWithZoneFallback(query, columns) {
  const result = await query(columns);
  return missingTimeZoneColumn(result?.error ?? result?.refreshFailure)
    ? retryAfterProbe(result, () => query(withoutTimeZoneColumn(columns)))
    : result;
}

export async function loadCaseworkCase(client, caseId) {
  if (!caseId) throw new Error("Case id required");
  return readSignedIn(client, () => readCaseworkCase(client, caseId));
}

async function readCaseworkCase(client, caseId) {
  const scopeReply = await readWithZoneFallback((columns) => client
    .from("member_cases")
    .select(columns)
    .eq("id", caseId)
    .single(), "id,organization_id,chapter_id,title,is_restricted,restriction_reason,restricted_at,restricted_by,step,status,case_type,time_zone,updated_at,deadline,steward_user_id");
  // No row: the case is gone, or its row rules hide it now. That ends this person's
  // access (reloadAccess.js), as the save's own refusal does; it is no failed read.
  if (scopeReply?.error?.code === "PGRST116") throw new MemberApiError("Load casework scope", { code: "P0002", message: "case not found" });
  const scope = unwrap(scopeReply, "Load casework scope");

  const [strength, deadlineReply, checklists, transitions, alerts, management, retaliation, links, reminders, accessGrants] = await Promise.all([
    list(client.from("casework_strength_analyses").select("id,score,band,inputs,recommendations,analyzed_by,created_at").eq("case_id", caseId).order("created_at", { ascending: false }).limit(25), "Load strength history"),
    readWithZoneFallback((columns) => client.from("casework_deadlines").select(columns).eq("case_id", caseId).order("due_at"), "id,kind,label,due_at,time_zone,status,reminder_at,reminder_sent_at,reminder_disposition,created_by,created_at,updated_at"),
    list(client.from("casework_checklists").select("id,step,title,completed_at,created_at,casework_checklist_items(id,label,position,required,completed_at,completed_by)").eq("case_id", caseId).order("created_at"), "Load checklists"),
    list(client.from("casework_step_transitions").select("id,from_step,to_step,outcome,transitioned_by,created_at").eq("case_id", caseId).order("created_at"), "Load transitions"),
    list(client.from("casework_alerts").select("id,kind,severity,message,status,escalation_due_at,escalated_at,resolved_at,created_at,casework_alert_acknowledgements(id,acknowledged_by,note,created_at)").eq("case_id", caseId).order("created_at", { ascending: false }), "Load alerts"),
    list(client.from("casework_management_entries").select("id,occurred_at,category,summary,created_at,casework_management_people(id,display_name,title,workplace),casework_management_addenda(id,body,created_by,created_at)").eq("case_id", caseId).order("occurred_at", { ascending: false }), "Load management behavior"),
    loadMemberRetaliationReports(client, caseId),
    list(client.from("casework_entity_links").select("id,target_kind,target_id,target_case_id,relationship,note,created_at").eq("source_case_id", caseId).order("created_at"), "Load case links"),
    list(client.from("casework_reminders").select("id,title,remind_at,recurrence,status,last_fired_at,completed_at,created_at,updated_at").eq("case_id", caseId).order("remind_at"), "Load reminders"),
    list(client.from("casework_access_grants").select("id,grantee_user_id,granted_by,granted_at,revoked_at,revoked_by").eq("case_id", caseId).order("granted_at", { ascending: false }), "Load restricted-case grants"),
  ]);

  // Most tools can still use a partial list. The receipt needs proof that
  // there is no deadline, which neither stale data nor a capped page gives.
  const rows = unwrap(deadlineReply, "Load deadlines");
  const deadlines = Array.isArray(rows) ? rows : [];
  const deadlineReadIncomplete = scopeReply?.refreshFailure || deadlineReply?.refreshFailure
    || !Array.isArray(rows) || deadlines.length >= STEP_DEADLINE_PAGE;
  const deadlineIds = deadlines.map((row) => row.id);
  const extensions = deadlineIds.length
    ? await list(client.from("casework_deadline_extensions").select("id,deadline_id,previous_due_at,requested_due_at,reason,status,decided_by,decided_at,decision_note,created_at").in("deadline_id", deadlineIds).order("created_at"), "Load deadline extensions")
    : [];
  const extensionsByDeadline = Object.groupBy
    ? Object.groupBy(extensions, (row) => row.deadline_id)
    : extensions.reduce((groups, row) => ({ ...groups, [row.deadline_id]: [...(groups[row.deadline_id] || []), row] }), {});

  // Coordinator badges. Only case
  // staff may read them; anyone else (or an older database) shows none.
  const escalation = await loadCaseworkEscalationFlags(client, caseId);
  const flagsByDeadline = new Map((escalation?.flags || []).map((flag) => [flag.deadlineId, flag]));

  return {
    scope,
    ...(deadlineReadIncomplete ? { deadlineReadIncomplete: true } : {}),
    strength,
    deadlines: deadlines.map((row) => ({
      ...row,
      extensions: extensionsByDeadline[row.id] || [],
      escalation: flagsByDeadline.has(row.id) ? { reason: flagsByDeadline.get(row.id).reason, dueHours: escalation.dueHours } : null,
    })),
    checklists: checklists.map((row) => ({
      ...row,
      items: [...(row.casework_checklist_items || [])].sort((a, b) => a.position - b.position),
    })),
    transitions,
    alerts,
    management,
    retaliation,
    links,
    reminders,
    accessGrants,
  };
}

export async function loadCaseworkEscalationFlags(client, caseId) {
  try {
    const { data, error } = await client.rpc("casework_get_escalation_flags", { p_case_id: caseId });
    if (error || !data || data.caseId !== caseId || data.enabled !== true || !Array.isArray(data.flags)
      || !Number.isSafeInteger(data.dueHours)) return null;
    return {
      dueHours: data.dueHours,
      flags: data.flags.filter((flag) => flag && typeof flag.deadlineId === "string" && ["overdue", "critical_deadline"].includes(flag.reason)),
    };
  } catch {
    return null;
  }
}

// Another session can add a clock after the desk snapshot. Read current clock
// membership before looking for requests; an exact count detects a truncated
// membership batch, including a response capped below our requested limit.
export async function loadPendingCaseExtensions(client, cases) {
  const unavailable = () => new Error("Pending deadline extensions unavailable");
  const caseIds = [...new Set(cases.map((item) => item.id))];
  const caseByDeadline = new Map();
  for (let start = 0; start < caseIds.length; start += CLOCK_CASE_BATCH) {
    const batch = caseIds.slice(start, start + CLOCK_CASE_BATCH);
    const result = await client.from("casework_deadlines")
      .select("id,case_id", { count: "exact" })
      .in("case_id", batch)
      .in("status", OPEN_CLOCK_STATUSES)
      .limit(STEP_DEADLINE_PAGE);
    const rows = unwrap(result, "Refresh open case deadlines");
    if (result?.refreshFailure || !Array.isArray(rows) || result.count !== rows.length) throw unavailable();
    const expectedCases = new Set(batch);
    for (const row of rows) {
      if (!expectedCases.has(row?.case_id) || typeof row.id !== "string" || !row.id
        || caseByDeadline.has(row.id)) throw unavailable();
      caseByDeadline.set(row.id, row.case_id);
    }
  }
  const ids = [...caseByDeadline.keys()];
  const pendingCases = new Set();
  if (!ids.length) {
    // No parent clock can prove RLS is open after a successful empty read.
    const standing = unwrap(await client.rpc("get_staff_mfa_standing"), "Check staff verification");
    if (standing?.assured !== true || standing.blocked !== false) throw unavailable();
  }
  for (let start = 0; start < ids.length; start += CLOCK_CASE_BATCH) {
    const batch = ids.slice(start, start + CLOCK_CASE_BATCH);
    // Keep the parents in the response so a scope or MFA change cannot
    // turn a partial batch into a false zero.
    const result = await client.from("casework_deadlines")
      .select("id,case_id,casework_deadline_extensions(id)")
      .in("id", batch)
      .eq("casework_deadline_extensions.status", "requested")
      .limit(1, { referencedTable: "casework_deadline_extensions" });
    const rows = unwrap(result, "Load pending deadline extensions");
    const expected = new Set(batch);
    if (result?.refreshFailure || !Array.isArray(rows) || rows.length !== expected.size) throw unavailable();
    for (const row of rows) {
      if (!expected.delete(row?.id) || caseByDeadline.get(row.id) !== row.case_id
        || !Array.isArray(row.casework_deadline_extensions)) throw unavailable();
      if (row.casework_deadline_extensions.length) pendingCases.add(row.case_id);
    }
  }
  // An empty clock read cannot distinguish a case with no clocks from a
  // case removed by RLS (for example, after a coordinator's grant is revoked).
  for (let start = 0; start < caseIds.length; start += CLOCK_CASE_BATCH) {
    const batch = caseIds.slice(start, start + CLOCK_CASE_BATCH);
    const result = await client.from("member_cases")
      .select("id").in("id", batch).eq("status", "active").limit(batch.length);
    const rows = unwrap(result, "Recheck visible cases");
    const expected = new Set(batch);
    if (result?.refreshFailure || !Array.isArray(rows) || rows.length !== expected.size
      || rows.some((row) => !expected.delete(row?.id))) throw unavailable();
  }
  return pendingCases;
}

export async function scoreCaseworkCase(client, caseId, inputs) {
  return saveCaseworkOnce((sent) => client.rpc("casework_score_case", sent), "casework_score_case", {
    p_case_id: caseId,
    p_inputs: inputs,
  }, "Score case", "p_idempotency_key", caseId);
}

// A save from an older page replaced what a colleague had set since, and could
// lift a restriction that was new. What is stored is read again right before the save and
// compared with what the page showed; the version of that read then goes along, so the
// database refuses what comes in between. A case or deadline this person may no longer
// open is refused as the save itself refuses it, whatever changed. A read without an
// answer stops the save too: nothing was sent, so it is no save that may have landed.
async function readBeforeSave(client, table, columns, id, missing) {
  let row;
  try { row = unwrap(await client.from(table).select(columns).eq("id", id).maybeSingle(), "Read before saving"); }
  catch (error) { throw nothingSent(error); }
  if (!row) throw nothingSent(new MemberApiError("Read before saving", { code: "P0002", message: missing }));
  return row;
}

/** `shown`: the case as the page showed it (`is_restricted`, `restriction_reason`). */
export async function setCaseworkRestriction(client, caseId, restricted, reason = "", shown = null) {
  const wanted = Boolean(restricted);
  let seen = null;
  if (shown) {
    const now = await readBeforeSave(client, "member_cases", "id,is_restricted,restriction_reason,restricted_at", caseId, "case not found");
    // Already as asked: this person's earlier save, or a colleague's with the same words.
    if (now.is_restricted === wanted && (!wanted || now.restriction_reason === reason.trim())) return now;
    if (now.is_restricted !== Boolean(shown.is_restricted) || (now.restriction_reason ?? null) !== (shown.restriction_reason ?? null)) {
      throw changedSave("case_restriction_changed");
    }
    seen = { p_expected_restricted_at: now.restricted_at ?? null };
  }
  return unwrap(await sendWithVersion((sent) => client.rpc("casework_set_restriction", sent), {
    p_case_id: caseId,
    p_restricted: wanted,
    p_reason: reason,
  }, seen), "Set case restriction");
}

export async function grantCaseworkAccess(client, caseId, granteeUserId, reason = "") {
  return unwrap(await client.rpc("casework_grant_access", {
    p_case_id: caseId,
    p_grantee_user_id: granteeUserId,
    p_reason: reason,
  }), "Grant case access");
}

export async function revokeCaseworkAccess(client, grantId) {
  return unwrap(await client.rpc("casework_revoke_access", { p_grant_id: grantId }), "Revoke case access");
}

export async function createCaseworkDeadline(client, scope, fields) {
  // The definer routine is the only creation route, so the deadline and its
  // deadline_created audit row are written in one transaction.
  return saveUnlessFinished(() => saveCaseworkOnce((sent) => client.rpc("casework_create_deadline", sent), "casework_create_deadline", {
    p_case_id: scope.id,
    p_kind: fields.kind,
    p_label: fields.label.trim(),
    p_due_at: fields.dueAt,
    p_reminder_at: fields.reminderAt || null,
  }, "Create deadline"), ["met", "waived"]);
}

// The
// title and the case_renamed audit row are written in one transaction. The
// reason is a closed code (clearer_title, member_request, correct_error, other).
export async function renameCaseworkCase(client, caseId, title, reason) {
  return unwrap(await client.rpc("casework_rename_case", {
    p_case_id: caseId,
    p_title: title.trim(),
    p_reason: reason,
  }), "Rename case");
}

// The steward's own private reminders. Every routine returns
// the caller's full list in the selected organization and nobody else's.
export async function listStewardPrivateReminders(client) {
  return unwrap(await client.rpc("steward_list_private_reminders"), "Load private reminders");
}

export async function saveStewardPrivateReminder(client, { title, remindOn, caseId = null }) {
  return unwrap(await client.rpc("steward_save_private_reminder", {
    p_title: title.trim(),
    p_remind_on: remindOn,
    p_case_id: caseId,
  }), "Save private reminder");
}

export async function attachStewardPrivateReminder(client, reminderId, caseId) {
  return unwrap(await client.rpc("steward_attach_private_reminder", {
    p_reminder_id: reminderId,
    p_case_id: caseId,
  }), "Attach private reminder");
}

// Removing a reminder archives it. Archive and restore answer the
// active list and the archive's first page, { reminders, archived }; the
// archive pages 50 at a time, { items, more }, after the last reminder shown.
export async function setStewardPrivateReminderArchived(client, reminderId, archived) {
  return unwrap(await client.rpc("steward_set_private_reminder_archived", {
    p_reminder_id: reminderId,
    p_archived: archived === true,
  }), archived === true ? "Archive private reminder" : "Restore private reminder");
}

export async function listArchivedStewardPrivateReminders(client, beforeReminderId = null) {
  return unwrap(await client.rpc("steward_list_archived_private_reminders", { p_before_reminder_id: beforeReminderId }), "List archived private reminders");
}

export async function requestCaseworkDeadlineExtension(client, deadlineId, requestedDueAt, reason) {
  // A denied request is asked again. An approved one already gave what is asked for,
  // so it is the answer, and the page says so.
  return saveUnlessFinished(() => saveCaseworkOnce((sent) => client.rpc("casework_request_deadline_extension", sent), "casework_request_deadline_extension", {
    p_deadline_id: deadlineId,
    p_requested_due_at: requestedDueAt,
    p_reason: reason,
  }, "Request deadline extension", "p_idempotency_key"), ["denied"]);
}

export async function decideCaseworkDeadlineExtension(client, extensionId, decision, note = "") {
  return unwrap(await client.rpc("casework_decide_deadline_extension", {
    p_extension_id: extensionId,
    p_decision: decision,
    p_note: note || null,
  }), "Decide deadline extension");
}

// `requestKey` names this one move: sent again under it after a lost
// answer, the database returns the transition it already stored. A caller with
// no key of its own gets one for this call, which deduplicates nothing.
export async function advanceCaseworkStep(client, caseId, expectedStep, nextStep, outcome, requestKey) {
  return unwrap(await client.rpc("casework_advance_step", {
    p_case_id: caseId,
    p_expected_step: expectedStep,
    p_next_step: nextStep,
    p_outcome: outcome,
    p_idempotency_key: requestKey || crypto.randomUUID(),
  }), "Advance case step");
}

export async function createCaseworkAlert(client, scope, fields) {
  // Same audited creation route as createCaseworkDeadline; the alert and its
  // alert_created audit row are written together.
  return saveUnlessFinished(() => saveCaseworkOnce((sent) => client.rpc("casework_create_alert", sent), "casework_create_alert", {
    p_case_id: scope.id,
    p_kind: fields.kind,
    p_severity: fields.severity,
    p_message: fields.message.trim(),
    p_escalation_due_at: fields.escalationDueAt || null,
  }, "Create case alert"), ["acknowledged", "resolved"]);
}

export async function acknowledgeCaseworkAlert(client, alertId, note = "") {
  return unwrap(await client.rpc("casework_acknowledge_alert", {
    p_alert_id: alertId,
    p_note: note || null,
  }), "Acknowledge case alert");
}

// Creation is the
// journalled RPC, so a practice reminder can be undone; the owner is the caller.
export async function createCaseworkReminder(client, scope, fields) {
  return saveUnlessFinished(() => saveCaseworkOnce((sent) => client.rpc("create_my_case_reminder", sent), "create_my_case_reminder", {
    p_case_id: scope.id,
    p_title: fields.title.trim(),
    p_remind_at: fields.remindAt,
    p_recurrence: fields.recurrence || "none",
  }, "Create case reminder"), ["completed", "dismissed"]);
}

export async function setCaseworkChecklistItem(client, itemId, completed) {
  return unwrap(await client.rpc("casework_set_checklist_item", {
    p_item_id: itemId,
    p_completed: Boolean(completed),
  }), "Update checklist item");
}

export async function logCaseworkManagementBehavior(client, caseId, fields) {
  return saveCaseworkOnce((sent) => client.rpc("casework_log_management_behavior", sent), "casework_log_management_behavior", {
    p_case_id: caseId,
    p_display_name: fields.displayName,
    p_title: fields.title || null,
    p_workplace: fields.workplace || null,
    p_occurred_at: fields.occurredAt,
    p_category: fields.category,
    p_summary: fields.summary,
  }, "Log management behavior");
}

// Entries about each named
// manager inside the organization's management behavior window (old default 90
// days), across every case the caller's casework RLS already lets them read.
const MANAGEMENT_WINDOW_PAGE_SIZE = 1000;
const MANAGEMENT_WINDOW_ROW_LIMIT = 5000;
export async function loadCaseworkManagementWindow(client, personIds, windowDays) {
  const ids = [...new Set((personIds || []).filter((value) => typeof value === "string" && value))].slice(0, 50);
  const days = Number.isInteger(windowDays) && windowDays > 0 ? windowDays : 90;
  if (ids.length === 0) return {};
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const counts = Object.fromEntries(ids.map((personId) => [personId, 0]));
  let after = null;
  let scanned = 0;
  for (;;) {
    let query = client.from("casework_management_entries")
      .select("id,management_person_id")
      .in("management_person_id", ids)
      .gte("occurred_at", since)
      .order("id", { ascending: true })
      .limit(Math.min(MANAGEMENT_WINDOW_PAGE_SIZE, MANAGEMENT_WINDOW_ROW_LIMIT + 1 - scanned));
    if (after !== null) query = query.gt("id", after);
    const rows = await list(query, "Load management behavior window");
    // A short page can be the API's own lower row cap. Only an empty page
    // proves completion; the extra row at the bound detects truncation.
    if (!rows.length) return counts;
    scanned += rows.length;
    if (scanned > MANAGEMENT_WINDOW_ROW_LIMIT) throw new Error("Management behavior window exceeds its row limit");
    const next = rows.at(-1)?.id;
    if (typeof next !== "string" || (after !== null && next <= after)) {
      throw new Error("Management behavior window could not be read completely");
    }
    for (const row of rows) if (Object.hasOwn(counts, row.management_person_id)) counts[row.management_person_id] += 1;
    after = next;
  }
}

export async function addCaseworkManagementAddendum(client, entryId, body) {
  return saveCaseworkOnce((sent) => client.rpc("casework_add_management_addendum", sent), "casework_add_management_addendum", {
    p_entry_id: entryId,
    p_body: body,
  }, "Add management addendum");
}

export async function linkCaseworkCases(client, sourceCaseId, targetCaseId, relationship, note = "") {
  return saveCaseworkOnce((sent) => client.rpc("casework_link_cases", sent), "casework_link_cases", {
    p_source_case_id: sourceCaseId,
    p_target_case_id: targetCaseId,
    p_relationship: relationship,
    p_note: note || null,
  }, "Link cases");
}

export async function setCaseworkReminderStatus(client, reminderId, action, remindAt = null) {
  return unwrap(await client.rpc("casework_set_reminder_status", {
    p_reminder_id: reminderId,
    p_action: action,
    p_remind_at: remindAt,
  }), "Update reminder");
}

const CASEWORK_HUB_BARGAINING_WORKSPACE_LIMIT = 50;
const CASEWORK_HUB_BARGAINING_EVENT_LIMIT = 300;
const CASEWORK_HUB_CHECKLIST_TEMPLATE_LIMIT = 100;

// The hub keeps typed text through a read that only failed, so a read
// that was refused has to say so. A 401 or 403 is a refusal even when its body
// carries no database code.
async function hubList(query, label) {
  const result = await query;
  const refusal = result?.error && !caseworkHubAccessEnded(result.error) && { 401: "sign-in", 403: "access" }[result.status];
  return list(refusal ? { ...result, error: { ...result.error, code: refusal } } : result, label);
}

export async function loadCaseworkHub(client, chapterId) {
  if (!chapterId) throw new Error("Chapter id required");
  return readSignedIn(client, () => readCaseworkHub(client, chapterId), caseworkHubAccessEnded);
}

async function readCaseworkHub(client, chapterId) {
  const workspaces = await hubList(client.from("casework_bargaining_workspaces")
    .select("id,organization_id,chapter_id,title,status,starts_at,created_at,updated_at")
    .eq("chapter_id", chapterId).order("updated_at", { ascending: false }).limit(CASEWORK_HUB_BARGAINING_WORKSPACE_LIMIT), "Load bargaining workspaces");
  const workspaceIds = workspaces.map((row) => row.id);
  const reads = [
    workspaceIds.length ? hubList(client.from("casework_bargaining_proposals").select("id,workspace_id,side,title,body,status,response_due_at,position,created_at,updated_at").in("workspace_id", workspaceIds).order("position").order("updated_at", { ascending: false }), "Load bargaining proposals") : [],
    workspaceIds.length ? hubList(client.from("casework_bargaining_events").select("id,workspace_id,proposal_id,event_type,body,pulse,created_at").in("workspace_id", workspaceIds).order("created_at", { ascending: false }).limit(CASEWORK_HUB_BARGAINING_EVENT_LIMIT), "Load bargaining timeline") : [],
    hubList(client.from("casework_intake_drafts").select("id,chapter_id,member_user_id,case_id,payload,revision,created_at,updated_at").eq("chapter_id", chapterId).order("updated_at", { ascending: false }).limit(50), "Load intake drafts"),
    // The pattern read has no time limit of its own, and the hub waits for
    // every read before it reports one. Twenty seconds is the bound the phone
    // hub already uses; past it the read counts as one that failed.
    withSoftRpcDeadline(sensitiveContentRpc(client, "list_patterns", { chapterId }, "", null, true), 20_000).then((result) => unwrap(result, "Load retaliation patterns")),
    hubList(client.from("casework_checklist_templates").select("id,case_type,step,title,items,active,created_at,updated_at").eq("chapter_id", chapterId).eq("active", true).order("updated_at", { ascending: false }).limit(CASEWORK_HUB_CHECKLIST_TEMPLATE_LIMIT), "Load checklist templates"),
  ];
  // A refusal wins over a read that only failed, whichever answers first.
  const refused = (await Promise.allSettled(reads)).find((answer) => answer.status === "rejected" && caseworkHubAccessEnded(answer.reason));
  if (refused) throw refused.reason;
  const [proposals, events, drafts, patterns, templates] = await Promise.all(reads);
  return {
    bargainingWorkspaceLimit: CASEWORK_HUB_BARGAINING_WORKSPACE_LIMIT,
    bargainingEventLimit: CASEWORK_HUB_BARGAINING_EVENT_LIMIT,
    bargainingEventsAtLimit: events.length >= CASEWORK_HUB_BARGAINING_EVENT_LIMIT,
    checklistTemplateLimit: CASEWORK_HUB_CHECKLIST_TEMPLATE_LIMIT,
    workspaces: workspaces.map((workspace) => ({
      ...workspace,
      proposals: proposals.filter((row) => row.workspace_id === workspace.id),
      events: events.filter((row) => row.workspace_id === workspace.id),
    })),
    drafts,
    patterns,
    templates,
  };
}

// The bargaining table alone (sessions and their proposals), for
// the alternate shell's Bargaining page. RLS opens these
// tables to the chapter's stewards, coordinators, advisors, admins and VPs
// only, so any other reader gets no sessions, never an error.
export const BARGAINING_WORKSPACE_HISTORY_LIMIT = 50;
const BARGAINING_WORKSPACE_COLUMNS = "id,organization_id,chapter_id,title,status,starts_at,created_at,updated_at";
const BARGAINING_PROPOSAL_PAGE_SIZE = 1000;
const BARGAINING_PROPOSAL_ROW_LIMIT = 5000;

function byProposalPosition(a, b) {
  return (a.position ?? 0) - (b.position ?? 0)
    || (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0)
    || String(a.id).localeCompare(String(b.id));
}

// The page shows proposals.length as an exact count, so the read pages by id
// past the API's row cap rather than trusting one unpaged response.
async function loadBargainingProposals(client, workspaceIds) {
  const rows = [];
  let after = null;
  for (;;) {
    let query = client.from("casework_bargaining_proposals")
      .select("id,workspace_id,side,title,status,response_due_at,position,created_at,updated_at")
      .in("workspace_id", workspaceIds)
      .order("id", { ascending: true })
      .limit(Math.min(BARGAINING_PROPOSAL_PAGE_SIZE, BARGAINING_PROPOSAL_ROW_LIMIT + 1 - rows.length));
    if (after !== null) query = query.gt("id", after);
    const page = await list(query, "Load bargaining proposals");
    // A short page can be the API's own lower row cap. Only an empty page
    // proves completion; the extra row at the bound detects truncation.
    if (!page.length) return rows.sort(byProposalPosition);
    rows.push(...page);
    if (rows.length > BARGAINING_PROPOSAL_ROW_LIMIT) throw new Error("Bargaining proposals exceed their row limit");
    const next = page.at(-1)?.id;
    if (typeof next !== "string" || (after !== null && next <= after)) {
      throw new Error("Bargaining proposals could not be read completely");
    }
    after = next;
  }
}

export async function loadCaseworkBargainingTable(client, chapterId) {
  if (!chapterId) throw new Error("Chapter id required");
  const history = await list(client.from("casework_bargaining_workspaces")
    .select(BARGAINING_WORKSPACE_COLUMNS)
    .eq("chapter_id", chapterId).order("updated_at", { ascending: false }).limit(BARGAINING_WORKSPACE_HISTORY_LIMIT), "Load bargaining workspaces");
  // A full history window of newer closed sessions can hide an older open
  // one, which the page must still lead with. It sorts after the window.
  const open = history.length >= BARGAINING_WORKSPACE_HISTORY_LIMIT && history.every((row) => row.status === "closed")
    ? await list(client.from("casework_bargaining_workspaces")
      .select(BARGAINING_WORKSPACE_COLUMNS)
      .eq("chapter_id", chapterId).neq("status", "closed").order("updated_at", { ascending: false }).limit(1), "Load open bargaining workspace")
    : [];
  const workspaces = [...history, ...open.filter((row) => !history.some((seen) => seen.id === row.id))];
  const workspaceIds = workspaces.map((row) => row.id);
  const proposals = workspaceIds.length ? await loadBargainingProposals(client, workspaceIds) : [];
  return workspaces.map((workspace) => ({
    ...workspace,
    proposals: proposals.filter((row) => row.workspace_id === workspace.id),
  }));
}

export async function createCaseworkChecklistTemplate(client, chapterId, fields) {
  return unwrap(await client.rpc("casework_create_checklist_template", {
    p_chapter_id: chapterId,
    p_case_type: fields.caseType,
    p_step: fields.step,
    p_title: fields.title,
    p_items: fields.items,
  }), "Create checklist template");
}

export async function createCaseworkBargainingWorkspace(client, chapterId, title, startsAt = null) {
  return unwrap(await client.rpc("casework_create_bargaining_workspace", {
    p_chapter_id: chapterId,
    p_title: title,
    p_starts_at: startsAt,
  }), "Create bargaining workspace");
}

export async function addCaseworkBargainingProposal(client, workspaceId, fields) {
  return unwrap(await client.rpc("casework_add_bargaining_proposal", {
    p_workspace_id: workspaceId,
    p_side: fields.side,
    p_title: fields.title,
    p_body: fields.body,
    p_response_due_at: fields.responseDueAt || null,
  }), "Add bargaining proposal");
}

export async function transitionCaseworkBargainingProposal(client, proposalId, expectedStatus, nextStatus, responseDueAt = null) {
  return unwrap(await client.rpc("casework_transition_bargaining_proposal", {
    p_proposal_id: proposalId,
    p_expected_status: expectedStatus,
    p_next_status: nextStatus,
    p_response_due_at: responseDueAt,
  }), "Transition bargaining proposal");
}

export async function addCaseworkBargainingEvent(client, workspaceId, eventType, body, pulse = null) {
  return unwrap(await client.rpc("casework_add_bargaining_event", {
    p_workspace_id: workspaceId,
    p_event_type: eventType,
    p_body: body,
    p_pulse: pulse,
  }), "Add bargaining timeline event");
}

export async function setCaseworkBargainingStatus(client, workspaceId, expectedStatus, nextStatus) {
  return unwrap(await client.rpc("casework_set_bargaining_status", {
    p_workspace_id: workspaceId,
    p_expected_status: expectedStatus,
    p_next_status: nextStatus,
  }), "Update bargaining session");
}

export async function saveCaseworkIntakeDraft(client, fields) {
  return unwrap(await client.rpc("casework_save_intake_draft", {
    p_draft_id: fields.id || null,
    p_chapter_id: fields.chapterId,
    p_member_user_id: fields.memberUserId || null,
    p_case_id: fields.caseId || null,
    p_payload: fields.payload,
    p_expected_revision: fields.revision || 0,
  }), "Save intake draft");
}

export async function scanCaseworkRetaliationPatterns(client, chapterId) {
  return unwrap(await sensitiveContentRpc(client, "casework_scan_retaliation_patterns", { p_chapter_id: chapterId }), "Scan retaliation patterns");
}

// expectedReviewedAt is the review the person last saw (null for none),
// as the exact text that was read. A Date would drop the microseconds and the
// database would refuse every save.
export async function reviewCaseworkRetaliationPattern(client, patternId, status, disposition, note = "", expectedReviewedAt = null) {
  return unwrap(await client.rpc("casework_review_retaliation_pattern", {
    p_pattern_id: patternId,
    p_status: status,
    p_disposition: disposition || null,
    p_note: note || null,
    p_expected_reviewed_at: expectedReviewedAt,
  }), "Review retaliation pattern");
}

export async function loadMemberRetaliationReports(client, caseId) {
  const reports = [];
  let cursor = null;
  const seen = new Set();
  do {
    const page = unwrap(await sensitiveContentRpc(client, "list_retaliation", { caseId, cursor }), "Load retaliation reports");
    reports.push(...page.reports);
    cursor = page.nextCursor;
    if (cursor) {
      const key = JSON.stringify(cursor);
      if (seen.has(key)) throw new Error("Retaliation pagination did not advance");
      seen.add(key);
    }
  } while (cursor);
  return reports;
}

// The cases assigned to the signed-in steward, closed ones included.
export async function loadCaseworkHistory(client, options = {}) {
  const userId = await actorId(client);
  return readCaseHistoryPage(client, options, (query) => query.eq("steward_user_id", userId));
}

// Every case of one chapter the signed-in coordinator may open, closed
// ones included. The row rule decides which (a coordinator of one unit reads
// that unit's only); the chapter keeps an organization-wide coordinator on the
// chapter they selected, as the desk's queue does.
export async function loadChapterCaseHistory(client, chapterId, options = {}) {
  if (!chapterId) throw new Error("Chapter required");
  const text = options.search?.trim() || null;
  const people = text ? await peopleNamedLike(client, text) : null;
  return await findChapterCases(client, chapterId, options, text, people)
    ?? readCaseHistoryPage(client, options, (query) => query.eq("chapter_id", chapterId), people);
}

// The table read asks the row rule about every case of the chapter, one
// at a time and once more for the exact count: over 8 seconds in a chapter of
// 5,000 cases. The database finds the ids and the count in one go; the rows on
// screen are read from the table as before, under every row rule. The text goes
// out as it was typed: the database makes no pattern of it. Null while the
// database does not know the function: the table read then does all of it.
async function findChapterCases(client, chapterId, options, text, people) {
  const pageSize = CASE_HISTORY_PAGE;
  const find = (page) => client.rpc("find_chapter_cases", {
    p_chapter: chapterId,
    p_text: text,
    p_people: people?.ids.length ? people.ids : null,
    p_status: options.status && options.status !== "all" ? options.status : null,
    p_case_type: options.caseType || null,
    p_step: options.step?.trim() || null,
    p_restricted: options.restricted === "restricted" ? true : options.restricted === "standard" ? false : null,
    p_page: page,
  });
  const answerOf = (found) => {
    const { ids, total } = unwrap(found, "Find chapter cases") || {};
    if (!Array.isArray(ids) || !Number.isInteger(total)) throw new Error("Find chapter cases: unreadable answer");
    return { ids, total };
  };
  let page = Math.max(0, Number(options.page) || 0);
  const found = await find(page);
  if (isUnknownCall(found)) return null;
  let { ids, total } = answerOf(found);
  // The list became shorter than the page someone stands on: its last page now, never "no cases".
  if (!ids.length && total > 0 && page > 0) {
    page = Math.ceil(total / pageSize) - 1;
    ({ ids, total } = answerOf(await find(page)));
  }
  const read = ids.length ? unwrap(await client.from("member_cases").select(CASE_HISTORY_COLUMNS).in("id", ids), "Load case history") || [] : [];
  const byId = new Map(read.map((row) => [row.id, row]));
  return { ...await withCaseMembers(client, ids.map((id) => byId.get(id)).filter(Boolean)), total, page, pageSize, moreNames: people?.more ?? false };
}

// The people a case search looks up by name. Their ids travel in the address of
// the case read, which holds about this many.
export const CASE_SEARCH_PEOPLE = 100;

// The people whose name holds the typed text, read under the same row
// rule as the names on the list. So a name the list may not show finds nothing,
// and which cases come back is still decided by the case read alone.
async function peopleNamedLike(client, typed) {
  const rows = await list(client.from("member_profiles").select("id")
    .filter("full_name", "imatch", nameSearchPattern(typed)).order("id").limit(CASE_SEARCH_PEOPLE + 1), "Search case members");
  return { ids: rows.slice(0, CASE_SEARCH_PEOPLE).map((row) => row.id), more: rows.length > CASE_SEARCH_PEOPLE };
}

const CASE_HISTORY_PAGE = 50;
const CASE_HISTORY_COLUMNS = "id,user_id,reference,title,case_type,step,status,deadline,is_restricted,updated_at";

// `known`: the people a chapter's search has already looked up for the same text.
async function readCaseHistoryPage(client, options, inScope, known = null) {
  let moreNames = false;
  const page = Math.max(0, Number(options.page) || 0);
  const pageSize = CASE_HISTORY_PAGE;
  let query = inScope(client.from("member_cases")
    .select(CASE_HISTORY_COLUMNS, { count: "exact" }))
    .order("updated_at", { ascending: false });
  if (options.status && options.status !== "all") query = query.eq("status", options.status);
  if (options.caseType) query = query.eq("case_type", options.caseType);
  if (options.step) query = query.ilike("step", `%${options.step.replaceAll("%", "").replaceAll(",", "")}%`);
  if (options.restricted === "restricted") query = query.eq("is_restricted", true);
  if (options.restricted === "standard") query = query.eq("is_restricted", false);
  if (options.search) {
    const term = options.search.replaceAll("%", "").replaceAll(",", "").trim();
    if (term) {
      const people = known ?? await peopleNamedLike(client, options.search);
      moreNames = people.more;
      const named = people.ids.length ? `,user_id.in.(${people.ids.join(",")})` : "";
      // Escape literal backslashes for ILIKE before quoting the pattern for PostgREST or().
      const likeTerm = term.replaceAll("\\", "\\\\");
      const pattern = `"%${likeTerm.replace(/["\\]/g, "\\$&")}%"`;
      query = query.or(`reference.ilike.${pattern},title.ilike.${pattern}${named}`);
    }
  }
  const result = await query.range(page * pageSize, ((page + 1) * pageSize) - 1);
  const rows = unwrap(result, "Load case history") || [];
  return { ...await withCaseMembers(client, rows), total: Number(result.count) || rows.length, page, pageSize, moreNames };
}

async function withCaseMembers(client, rows) {
  const userIds = [...new Set(rows.map((row) => row.user_id).filter(Boolean))];
  const profiles = userIds.length
    ? await list(client.from("member_profiles").select("id,full_name,initials").in("id", userIds), "Load case-history members")
    : [];
  const byId = new Map(profiles.map((row) => [row.id, row]));
  return { rows: rows.map((row) => ({ ...row, member: byId.get(row.user_id) || null })) };
}

export async function submitCaseworkRetaliationReport(client, fields) {
  return unwrap(await sensitiveContentRpc(client, "casework_submit_retaliation_report", {
    p_case_id: fields.caseId,
    p_incident_at: fields.incidentAt,
    p_management_person: fields.managementPerson,
    p_protected_activity: fields.protectedActivity,
    p_adverse_action: fields.adverseAction,
    p_requested_support: fields.requestedSupport || null,
    p_idempotency_key: fields.idempotencyKey || crypto.randomUUID(),
  }), "Submit retaliation report");
}

export async function withdrawCaseworkRetaliationReport(client, reportId, reason) {
  return unwrap(await sensitiveContentRpc(client, "casework_withdraw_retaliation_report", {
    p_report_id: reportId,
    p_reason: reason,
  }), "Withdraw retaliation report");
}

export async function bulkUpdateCaseworkCases(client, caseIds, expectedStatus, fields) {
  // The form that takes the versions of the cases also answers who was told.
  // The earlier form answers a number: `told` is null then, and no page may say
  // that anybody was told.
  const answer = unwrap(await sendWithVersion((sent) => client.rpc("casework_bulk_update_cases", sent), {
    p_case_ids: caseIds,
    p_expected_status: expectedStatus,
    p_next_status: fields.status || null,
    // Step changes always go through casework_advance_step one case at a time.
    // Keep the legacy parameter null even if a caller accidentally supplies a
    // step field, so the generic batch RPC cannot bypass transition evidence.
    p_next_step: null,
    p_idempotency_key: crypto.randomUUID(),
  }, { p_expected_versions: fields.versions ?? {} }), "Bulk update cases");
  return typeof answer === "object" && answer !== null ? { count: answer.count, told: answer.told ?? null } : { count: answer, told: null };
}

// Whether somebody said that no deadline applies to this case; null from a
// database that cannot say it yet.
export async function getCaseNoDeadline(client, caseId) {
  const { data, error } = await client.rpc("casework_get_no_deadline", { p_case_id: caseId });
  if (error?.code === "PGRST202") return null;
  return unwrap({ data, error }, "Read whether a deadline applies")?.noneApplies === true;
}

export async function setCaseNoDeadline(client, caseId, none) {
  return unwrap(await client.rpc("casework_set_no_deadline", { p_case_id: caseId, p_none_applies: none }), "Save whether a deadline applies");
}

// Procedure tenancy is derived by the RPC from the authenticated actor.
export async function saveProcedure(client, fields) {
  return unwrap(await client.rpc("casework_save_procedure", {
    p_procedure_id: fields.procedureId ?? fields.id ?? null,
    p_chapter_id: fields.chapterId || null,
    p_case_type: fields.caseType || null,
    p_name: fields.name,
    p_steps: fields.steps,
    p_expected_version: fields.expectedVersion ?? fields.version ?? null,
  }), t("en", "casework.saveProcedure"));
}

export async function listProcedures(client) {
  return readSignedIn(client, async () => unwrap(await client.rpc("casework_list_procedures"), t("en", "casework.loadProcedures")));
}

export async function getCaseProcedure(client, caseId) {
  return unwrap(await client.rpc("casework_get_case_procedure", { p_case_id: caseId }), t("en", "casework.loadProcedure"));
}

// Whether a Steward's account is on the member's own case now. The name on the
// case row is history: it stays when the account is deleted.
export async function getMyCaseHasSteward(client, caseId) {
  const row = unwrap(await client.from("member_cases").select("steward_user_id").eq("id", caseId).maybeSingle(), "Case Steward");
  return Boolean(row?.steward_user_id);
}

// Whether the member's own case is moved by its representative (#7980): the
// same predicate update_my_member_case refuses on, so the case window shows
// read-only status and deadline for an assignment it cannot see by name.
export async function getMyCaseManaged(client, caseId) {
  return unwrap(await client.rpc("get_my_member_case_managed", { p_case_id: caseId }), "Case edit access") === true;
}

// Whether anybody holds the member's own case yet. get_my_member_case_managed
// is also true for a case that only a procedure governs, so it cannot tell a
// new case nobody has taken from an assignee whose name is missing. null: the
// case could not be read. No account id leaves this function.
export async function getMyCaseAssigned(client, caseId) {
  const row = unwrap(await client.from("member_cases").select("steward_user_id,coordinator_user_id").eq("id", caseId).maybeSingle(), "Case assignment");
  return row ? Boolean(row.steward_user_id || row.coordinator_user_id) : null;
}

export async function setHolidays(client, holidays) {
  return unwrap(await client.rpc("casework_set_holidays", { p_holidays: holidays }), t("en", "casework.saveHolidays"));
}

const starterLocale = (locale) => (locale === "es" ? "es" : "en");

// The server owns the
// starter steps, whether the organization switch offers them, and whether the
// caller may load them; the client only previews and asks.
export async function getStarterProcedure(client, locale = "en") {
  return unwrap(await client.rpc("get_casework_starter_procedure", { p_locale: starterLocale(locale) }), t("en", "casework.previewStarterProcedure"));
}

export async function loadStarterProcedure(client, fields = {}) {
  return unwrap(await client.rpc("load_casework_starter_procedure", {
    p_case_type: typeof fields.caseType === "string" && fields.caseType.trim() ? fields.caseType.trim() : null,
    p_locale: starterLocale(fields.locale),
  }), t("en", "casework.loadStarterProcedure"));
}

// Members read only their own procedural progress under table RLS. Do not
// reuse the staff workspace loader: it includes sensitive management records.
export async function loadMemberCasework(client, caseId) {
  if (!caseId) throw new Error("Case id required");
  const [deadlines, transitions, checklists] = await Promise.all([
    list(client.from("casework_deadlines").select("id,kind,label,due_at,time_zone,status").eq("case_id", caseId).order("due_at"), "Load deadlines"),
    list(client.from("casework_step_transitions").select("id,from_step,to_step,outcome,created_at").eq("case_id", caseId).order("created_at"), "Load transitions"),
    list(client.from("casework_checklists").select("id,step,title,completed_at,casework_checklist_items(id,label,position,required,completed_at)").eq("case_id", caseId).order("created_at"), "Load checklists"),
  ]);
  return { deadlines, transitions, checklists: checklists.map((row) => ({ ...row, items: [...(row.casework_checklist_items || [])].sort((a, b) => a.position - b.position) })) };
}

// The outcome a coordinator recorded on the member's own case (#7195), under
// the owner's select policy on member_case_outcomes; null until one exists.
export async function loadMyCaseOutcome(client, caseId) {
  if (!caseId) throw new Error("Case id required");
  const [row] = await list(client.from("member_case_outcomes").select("outcome,summary,recorded_at,updated_at").eq("case_id", caseId).limit(1), "Load outcome");
  return row ? { outcome: row.outcome, summary: row.summary, recordedAt: row.recorded_at, updatedAt: row.updated_at } : null;
}

// Cursor is the last shown id, not the extra row proving another page.
export async function loadCaseDashboardDeadlineCases(client, { bucket, kind = null, after = null }) {
  const result = await client.rpc("casework_dashboard_deadline_cases", {
    p_bucket: bucket, p_kind: kind, p_after: after,
  });
  // While the web deploy is ahead of the migration the old tiles still work.
  if (result.error?.code === "PGRST202") return { unavailable: true, rows: [], nextCursor: null };
  const rows = unwrap(result, "Case dashboard deadlines");
  return {
    rows: rows.slice(0, 50),
    nextCursor: rows.length > 50 ? rows[49].case_id : null,
  };
}

// An exact case read through the same RLS as the rest of the case record.
// The dashboard records access before displaying this result.
export async function loadCaseDashboardCase(client, caseId) {
  return unwrap(await client.from("member_cases").select("id,user_id,reference,title,step")
    .eq("id", caseId).maybeSingle(), "Case dashboard case");
}

// Case dashboards.
//
async function loadOpenCaseDashboardRows(client) {
  const [dueSoon, overdue, assignees] = await Promise.all([
    client.rpc("casework_dashboard_deadlines_due_soon"),
    client.rpc("casework_dashboard_overdue_deadlines"),
    client.rpc("casework_dashboard_open_cases_by_assignee"),
  ]);
  return {
    due_soon: unwrap(dueSoon, "Deadlines due soon"),
    overdue: unwrap(overdue, "Overdue deadlines"),
    by_assignee: unwrap(assignees, "Open cases by assignee"),
  };
}

async function loadCombinedCaseDashboardRows(client) {
  const result = await client.rpc("casework_dashboard_open_case_tiles");
  // Older databases may lack this RPC. A timeout or authorization error is
  // the original error, not a reason to send three more requests.
  if (result?.error?.code === "PGRST202") return loadOpenCaseDashboardRows(client);
  return unwrap(result, "Open case dashboards");
}

export function loadCaseDashboards(client, options) {
  return readCaseDashboards(client, options, loadOpenCaseDashboardRows);
}

export function loadOptimizedCaseDashboards(client, options) {
  return readCaseDashboards(client, options, loadCombinedCaseDashboardRows);
}

// Both transports use the same tile shapes.
async function readCaseDashboards(client, { onOpenReady } = {}, readOpenRows) {
  const open = await readOpenRows(client);
  const rows = (data) => Array.isArray(data) ? data : [];
  const overdueRows = rows(open?.overdue);
  const openTiles = {
    // Empty rows cannot distinguish the legacy and civil-date response shapes.
    deadlineDrilldownAvailable: overdueRows.length ? Object.hasOwn(overdueRows[0], "oldest_due_on") : null,
    dueSoon: rows(open?.due_soon)
      .map((row) => ({
        daysOut: Number(row.days_out),
        deadlineCount: Number(row.deadline_count),
        caseCount: Number(row.case_count),
      })),
    overdue: overdueRows
      .map((row) => ({
        kind: row.kind,
        deadlineCount: Number(row.deadline_count),
        caseCount: Number(row.case_count),
        oldestDueAt: row.oldest_due_at || null,
        oldestDueOn: row.oldest_due_on ?? null,
      })),
    byAssignee: rows(open?.by_assignee)
      .map((row) => ({
        role: row.assignee_role,
        userId: row.assignee_user_id || null,
        name: row.assignee_name || "",
        caseCount: Number(row.case_count),
      })),
  };
  onOpenReady?.(openTiles);
  return openTiles;
}

// Preserve the server timestamp verbatim: converting it through Date would lose
// PostgreSQL microseconds and can skip events at a page boundary.
export async function loadCaseHistory(client, caseId, { limit = 50, before = null } = {}) {
  if (!caseId) throw new Error("Case id required");
  const pageSize = Math.max(1, Math.min(100, Math.trunc(Number(limit)) || 50));
  const result = await client.rpc("casework_case_history", {
    p_case_id: caseId, p_limit: pageSize, p_before: before,
  });
  // The timeline clears authorized rows on an HTTP refusal (401/403/404) even
  // when the gateway sent no PostgREST code, so keep the response status.
  if (result?.error) {
    const error = new MemberApiError("Load case timeline", { ...result.error, message: result.error.message || "request failed" });
    error.status = result.status ?? null;
    throw error;
  }
  const rows = Array.isArray(result?.data) ? result.data : [];
  return { rows, nextBefore: rows.length >= pageSize ? rows.at(-1).at : null };
}

// Steward email that
// automatic routing attached to this case. Staff-only; the RPC re-checks that
// the caller can open the case and refuses everyone else.
export async function loadCaseStewardEmails(client, caseId) {
  if (!caseId) throw new Error("Case id required");
  return list(client.rpc("list_case_steward_emails", { p_case_id: caseId }), "Load case steward email");
}

// Lane 5.6. Macros are organization property, so the list read is an RPC
// rather than a table select: the routine resolves the caller's organization
// itself instead of trusting a client-supplied id.
export async function listCaseworkMacros(client) {
  const rows = unwrap(await client.rpc("casework_list_macros", {}), "List case macros");
  return Array.isArray(rows) ? rows : [];
}

// 20260918201000 narrowed macro authorship to the macro's own read audience,
// so public.casework_save_macro can now refuse a save that used to be accepted:
// a coordinator whose hat comes from public.member_role_chapters alone, with no
// public.organization_role_grants row, used to author a macro they could never
// list. That refusal carries this HINT, which is the only thing distinguishing
// it from the other 42501 the routine raises ("macro scope cannot change"). The
// hint is a stable server token, never displayed; the editor maps it to
// translated copy.
export const CASEWORK_MACRO_AUDIENCE_HINT = "casework_macro_audience";

export function isCaseworkMacroAudienceRefusal(error) {
  return error?.code === "42501" && error?.hint === CASEWORK_MACRO_AUDIENCE_HINT;
}

export async function saveCaseworkMacro(client, macro) {
  return unwrap(await client.rpc("casework_save_macro", {
    p_macro_id: macro.id || null,
    p_chapter_id: macro.chapterId || null,
    p_name: macro.name,
    p_actions: macro.actions,
    p_active: macro.active !== false,
  }), "Save case macro");
}

// One key for the whole batch: the server derives a per-(case, action) key
// from it, so a retry after a dropped response replays nothing.
// `state` is what loadCaseworkMacroState answered before the question was read:
// when anything in it changed since, nothing runs.
export async function applyCaseworkMacro(client, macroId, caseIds, idempotencyKey = null, state = null) {
  return unwrap(await sendWithVersion((sent) => client.rpc("casework_apply_macro", sent), {
    p_macro_id: macroId,
    p_case_ids: caseIds,
    p_idempotency_key: idempotencyKey || crypto.randomUUID(),
  }, state ? { p_expected_state: state } : null), "Apply case macro");
}

// Null from a database that cannot say it yet.
export async function loadCaseworkMacroState(client, macroId, caseIds) {
  const { data, error } = await client.rpc("casework_get_macro_state", { p_macro_id: macroId, p_case_ids: caseIds });
  if (error?.code === "PGRST202") return null;
  return unwrap({ data, error }, "Read what a macro would change");
}

// What a person has to know before a macro closes these cases: each
// case's status and every deadline still running on it. That is the case's own
// date, its open step deadlines and the filing dates of its retaliation flags.
// The flags are read case by case because that routine refuses (P0002) a case
// the caller may not work. The table reads would only leave the case's
// deadlines out, and a list that is short must never pass for a complete one.
const CLOSING_FLAG_READS = 6;
const RUNNING_FLAGS = new Set(["open", "confirmed"]);
const filingDay = (value) => typeof value === "string" && addDays(value, 0) === value;

async function readRetaliationFlags(client, caseId) {
  if (!caseId) throw new Error("Case id required");
  return unwrap(await client.rpc("casework_list_case_retaliation_flags", { p_case_id: caseId }), "Load retaliation flags");
}

// The display reader supplies defaults. Before closing, distinguish a real
// disabled or empty response from an incomplete read, including each date.
async function runningFilingFlags(client, caseId) {
  const data = await readRetaliationFlags(client, caseId);
  const unreadable = () => new MemberApiError("Load running deadlines", { message: "unreadable deadline" });
  if (typeof data?.enabled !== "boolean" || !Array.isArray(data.flags)) throw unreadable();
  const running = [];
  for (const flag of data.flags) {
    if (flag?.status === "withdrawn" || flag?.status === "dismissed") continue;
    if (!RUNNING_FLAGS.has(flag?.status)) throw unreadable();
    if (!data.enabled) continue;
    if (!flag.id || !filingDay(flag.ulpDeadline) || (flag.safetyDeadline !== null && !filingDay(flag.safetyDeadline))) throw unreadable();
    running.push({ ...flag, safety: flagSafetyFiling(flag, data.safetyRoute) });
  }
  return running;
}

// PostgREST returns a timestamp with an offset. Check its written day before
// Date.parse can roll February 29 into March on a non-leap year.
const STEP_INSTANT = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/;

function readableClosingStep(step, selected) {
  return selected.has(step?.case_id) && typeof step.id === "string" && step.id.trim().length > 0
    && OPEN_STEP_DEADLINE_STATUSES.includes(step.status)
    && typeof step.due_at === "string" && STEP_INSTANT.test(step.due_at)
    && filingDay(step.due_at.slice(0, 10)) && Number.isFinite(Date.parse(step.due_at));
}

export async function loadCaseClosingFacts(client, caseIds) {
  const ids = [...new Set((caseIds || []).filter(Boolean))];
  const label = "Load running deadlines";
  if (!ids.length) return [];
  const flags = new Map();
  const readFlags = async () => {
    for (const queue = ids.filter((id) => !flags.has(id)); queue.length;) {
      await Promise.all(queue.splice(0, CLOSING_FLAG_READS).map(async (id) => { flags.set(id, await runningFilingFlags(client, id)); }));
    }
  };
  const [rows, steps] = await Promise.all([
    list(readWithZoneFallback((columns) => client.from("member_cases").select(columns).in("id", ids), "id,reference,status,deadline,time_zone"), label),
    readOpenStepDeadlines(client, ids, { includeKind: true, requireComplete: true }),
    readFlags(),
  ]);
  const stepRows = unwrap(steps, label);
  // Validate the entire read before grouping: a row without a selected case
  // would otherwise disappear and look like a case with no running deadline.
  const selected = new Set(ids);
  if (!stepRows.every((step) => readableClosingStep(step, selected))) {
    throw new MemberApiError(label, { message: "unreadable deadline" });
  }
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => {
    const row = byId.get(id);
    if (!row || !["active", "resolved"].includes(row.status)) throw new MemberApiError(label, { code: "P0002", message: "case not found" });
    const ownZone = groupTimeZone(row.time_zone);
    if (row.deadline !== null && !filingDay(row.deadline)) throw new MemberApiError(label, { message: "unreadable deadline" });
    const deadlines = [
      ...(row.deadline ? [{ id: `case:${id}`, source: "case", label: "", dueAt: row.deadline, timeZone: ownZone, missed: false }] : []),
      ...stepRows.filter((step) => step.case_id === id).map((step) => ({
        id: step.id, source: "step", kind: step.kind, label: step.label ?? "", dueAt: step.due_at, timeZone: groupTimeZone(step.time_zone), missed: step.status === "missed",
      })),
      ...flags.get(id).flatMap((flag) => {
        const timeZone = flag.timeZone ? groupTimeZone(flag.timeZone) : ownZone;
        return [
          { id: `filing:${flag.id}`, source: "filing", label: "", dueAt: flag.ulpDeadline, timeZone, missed: false },
          ...(flag.safety?.date ? [{ id: `safety:${flag.id}`, source: "safety", safety: flag.safety, label: "", dueAt: flag.safety.date, timeZone, missed: false }] : []),
        ];
      }),
    ];
    if (deadlines.some((deadline) => !Number.isFinite(Date.parse(deadline.dueAt)))) throw new MemberApiError(label, { message: "unreadable deadline" });
    deadlines.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt) || a.id.localeCompare(b.id));
    // An open safety complaint whose date cannot be shown is still a running one.
    const undated = flags.get(id).filter((flag) => flag.safety && !flag.safety.date);
    return {
      id, reference: row.reference ?? "", status: row.status, deadlines,
      ...(undated.length > 0 && {
        safetyUndated: true,
        safetyOfficeUnknown: undated.some((flag) => flag.safety.office === "unknown"),
        // Different complaints can require both checks on the same case.
        safetyCheckDay: undated.some((flag) => !flag.safety.toldOn || flag.safety.office !== "unknown"),
      }),
    };
  });
}

// The receipt for a
// desk CSV export, called before the browser writes the file. Only three things
// travel: the ids of the rows being exported, which scope they came from, and
// the NAMES of the facets that produced a visible-slice export. No facet value,
// no search text, no row content — the routine derives the count, the actor and
// the tenant itself, and refuses above its own caps and for any case the caller
// cannot read.
export async function recordCaseworkCaseExport(client, caseIds, scope, filterKeys = []) {
  return unwrap(await client.rpc("casework_record_case_export", {
    p_case_ids: caseIds,
    p_scope: scope,
    p_filter_keys: filterKeys,
  }), "Record case export");
}

export async function listCaseNoteMentionCandidates(client, caseId) {
  const rows = unwrap(await client.rpc("list_case_note_mention_candidates", { p_case_id: caseId }), "List mention candidates");
  return Array.isArray(rows) ? rows : [];
}

// `requestKey` as in coordinatorAddCaseNote (memberApi.js): the same note under
// the same key is stored once, and tells the people it names once.
export async function addCaseworkCaseNote(client, caseId, body, mentionIds = [], requestKey = undefined) {
  let keyless = !requestKey;
  try {
    return unwrap(await callPeerMessageRpc((args) => {
      keyless = !args.p_operation_id;
      return client.rpc("casework_add_case_note", args);
    }, "casework_add_case_note", {
      p_case_id: caseId,
      p_body: body,
      p_mention_ids: mentionIds,
    }, requestKey), "Add case note");
  } catch (error) { throw Object.assign(error, { keyless }); }
}

// Flags and their deadlines are read
// only through definer routines: the table has no client grant, the routines
// apply the casework access predicate and the organization's ULP switch.
export async function loadMemberCaseUlpSummary(client) {
  const rows = unwrap(await client.rpc("get_my_case_ulp_summary"), "Load case ULP deadlines");
  return Array.isArray(rows) ? rows : [];
}

// The organization's ULP
// jurisdiction, when it has a sourced period. Anything malformed reads as no
// jurisdiction, so the panel falls back to the day window it always showed.
function ulpJurisdiction(value) {
  if (!value || typeof value !== "object") return null;
  const { code, name, periodValue, periodUnit, pinpoint, provenance } = value;
  if (typeof code !== "string" || typeof name !== "string" || typeof pinpoint !== "string"
    || !Number.isInteger(periodValue) || !["day", "month"].includes(periodUnit)
    || !provenance || typeof provenance !== "object") return null;
  return {
    code, name, periodValue, periodUnit, pinpoint, provenance,
    periodText: typeof value.periodText === "string" ? value.periodText : "",
    trigger: typeof value.trigger === "string" ? value.trigger : "",
    extension: typeof value.extension === "string" ? value.extension : null,
  };
}

// The
// protected activity a flag records, and where a safety or health retaliation
// complaint is filed (osha_11c, ma_dls, or unknown = name both routes).
export const PROTECTED_ACTIVITY_CATEGORIES = ["safety_health", "other"];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function retaliationFlag(flag) {
  return {
    ...flag,
    windowBasis: typeof flag?.windowBasis === "string" ? flag.windowBasis : "organization_limit",
    windowSource: flag?.windowSource && typeof flag.windowSource === "object" ? flag.windowSource : null,
    protectedActivityCategory: PROTECTED_ACTIVITY_CATEGORIES.includes(flag?.protectedActivityCategory) ? flag.protectedActivityCategory : null,
    safetyDeadline: typeof flag?.safetyDeadline === "string" && ISO_DAY.test(flag.safetyDeadline) ? flag.safetyDeadline : null,
  };
}

export async function listCaseRetaliationFlags(client, caseId) {
  const data = await readSignedIn(client, () => readRetaliationFlags(client, caseId));
  return {
    enabled: data?.enabled === true,
    windowDays: Number.isInteger(data?.windowDays) ? data.windowDays : 180,
    jurisdiction: ulpJurisdiction(data?.jurisdiction),
    safetyRoute: safetyRoute(data?.safetyRoute),
    warningDays: Number.isInteger(data?.warningDays) ? data.warningDays : 30,
    criticalDays: Number.isInteger(data?.criticalDays) ? data.criticalDays : 7,
    flags: Array.isArray(data?.flags) ? data.flags.map(retaliationFlag) : [],
  };
}

// `details` is the note string, or { note, protectedActivityCategory } so the
// existing (caseId, incidentOn, note) wiring carries the category unchanged.
// A category outside the closed list is sent as is and refused by the server.
export async function flagCaseworkRetaliationIncident(client, caseId, incidentOn, details = "") {
  const fields = details && typeof details === "object" ? details : { note: details };
  return unwrap(await client.rpc("casework_flag_retaliation_incident", {
    p_case_id: caseId,
    p_incident_on: incidentOn,
    p_note: fields.note || null,
    // Sent only when chosen, so an uncategorized flag makes the same call as before.
    ...(fields.protectedActivityCategory ? { p_protected_activity_category: fields.protectedActivityCategory } : {}),
  }), "Flag retaliation incident");
}

export async function reviewCaseworkRetaliationFlag(client, flagId, status, note = "") {
  return unwrap(await client.rpc("casework_review_retaliation_flag", {
    p_flag_id: flagId,
    p_status: status,
    p_note: note || null,
  }), "Review retaliation flag");
}

// The coordinator deadlines card: open procedural clocks on the given cases.
// "missed" stays listed: the minute sweep marks a clock missed at its due time
// (grace 0 by default), and that is the most overdue work on the desk. Row
// access is the casework_deadlines read policy; naming the case ids keeps the
// list to the desk's own cases. Ids go in batches so every loaded case is asked
// about. Each batch reads clocks still ahead (due from now on), soonest first,
// separately from the most recent ones already past, so passed and missed
// clocks that pile up cannot push upcoming clocks out of the bounded read.
const CLOCK_CASE_BATCH = 100;
const CLOCK_AHEAD_LIMIT = 200;
const CLOCK_PAST_LIMIT = 20;
const CLOCK_COLUMNS = "id,case_id,kind,label,due_at,status,time_zone";

function clockFromRow(row) {
  return { id: row.id, caseId: row.case_id, kind: row.kind, label: row.label, dueAt: row.due_at, status: row.status, timeZone: row.time_zone ?? null };
}

const clockCutoffTied = (rows, limit) => rows.length > limit && rows[limit].time === rows[limit - 1].time;

// Reuse the complete rows the desk already read to choose each case's next
// deadline. Keep the card's existing per-batch windows. If a page failed, an
// older desk has no snapshot, or a time tie crosses a cutoff, keep the card's
// original reader (PostgREST decides the order of tied times at the cutoff).
export function coordinatorClocksFromCases(cases, now = Date.now()) {
  if (cases.some((item) => !Array.isArray(item.openStepDeadlines))) return null;
  const candidates = [];
  for (let start = 0; start < cases.length; start += CLOCK_CASE_BATCH) {
    const dated = cases.slice(start, start + CLOCK_CASE_BATCH).flatMap((item) => item.openStepDeadlines)
      .map((row) => ({ row, time: Date.parse(row.due_at) }));
    const ahead = dated.filter(({ time }) => time >= now).sort((a, b) => a.time - b.time);
    const past = dated.filter(({ time }) => time < now).sort((a, b) => b.time - a.time);
    if (clockCutoffTied(ahead, CLOCK_AHEAD_LIMIT) || clockCutoffTied(past, CLOCK_PAST_LIMIT)) return null;
    candidates.push(...ahead.slice(0, CLOCK_AHEAD_LIMIT), ...past.slice(0, CLOCK_PAST_LIMIT));
  }
  return candidates.sort((a, b) => a.time - b.time).map(({ row }) => clockFromRow(row));
}

// Open contract clocks: missed ones stay actionable overdue work.
const OPEN_CLOCK_STATUSES = Object.freeze(["active", "extended", "missed"]);
export async function listOpenCaseworkDeadlines(client, caseIds, { now = new Date() } = {}) {
  const ids = [...new Set((caseIds || []).filter(Boolean))];
  if (!ids.length) return [];
  const since = new Date(now).toISOString();
  const read = async (scope) => {
    const query = (columns) => scope(client.from("casework_deadlines").select(columns));
    const result = await query(CLOCK_COLUMNS);
    return list(missingTimeZoneColumn(result?.error ?? result?.refreshFailure)
      ? retryAfterProbe(result, () => query(withoutTimeZoneColumn(CLOCK_COLUMNS)))
      : result, "Load case deadlines");
  };
  const batches = [];
  for (let start = 0; start < ids.length; start += CLOCK_CASE_BATCH) batches.push(ids.slice(start, start + CLOCK_CASE_BATCH));
  const pages = await Promise.all(batches.flatMap((batch) => [
    read((query) => query.in("case_id", batch).in("status", OPEN_CLOCK_STATUSES).gte("due_at", since).order("due_at").limit(CLOCK_AHEAD_LIMIT)),
    read((query) => query.in("case_id", batch).in("status", OPEN_CLOCK_STATUSES).lt("due_at", since).order("due_at", { ascending: false }).limit(CLOCK_PAST_LIMIT)),
  ]));
  return pages.flat()
    .map(clockFromRow)
    .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
}

export async function listCaseworkUlpDeadlines(client, limit = 50) {
  const rows = unwrap(await client.rpc("casework_list_ulp_deadlines", { p_limit: limit }), "Load ULP deadlines");
  return Array.isArray(rows) ? rows : [];
}

// Coordinator on-demand timing
// scan for one chapter; returns the number of new flags.
export async function scanCaseworkRetaliationTiming(client, chapterId) {
  const count = unwrap(await client.rpc("casework_scan_retaliation_timing", { p_chapter_id: chapterId }), "Scan retaliation timing");
  return Number(count) || 0;
}

// Staff record a
// deadline met or waived, or reopen it (including one the sweep marked missed).
// deterministic, read-only
// suggestion; evidenceType null lets the server infer it from the case.
export async function suggestCaseworkStrength(client, caseId, evidenceType = null) {
  return unwrap(await client.rpc("casework_suggest_case_strength", {
    p_case_id: caseId,
    p_evidence_type: evidenceType || null,
  }), "Suggest case strength");
}

/** `shown`: the deadline as the page showed it (`status`, `due_at`). These two are
 * compared, here and by the database, not its `updated_at`: a running deadline the sweep
 * marked missed is nobody's change. A waiver of Union Ground's own is one, unless the page
 * showed it: saved over it would be a person's decision, and it no longer reopens by itself. */
export async function setCaseworkDeadlineStatus(client, deadlineId, status, shown = null) {
  let seen = null;
  if (shown) {
    const now = await readBeforeSave(client, "casework_deadlines", "id,kind,label,status,due_at,reminder_at,reminder_disposition", deadlineId, "deadline not found");
    const running = (row) => row.status === "active" || row.status === "extended";
    if (status === "active" && running(now)) return now; // Open again already.
    const same = Date.parse(now.due_at) === Date.parse(shown.due_at)
      && (now.status === shown.status || (now.status === "missed" && running(shown)));
    if (!same && (now.status !== status || waivedByUnionGround(now))) throw changedSave("case_deadline_changed");
    // Never undefined: a value left out calls the first form, which compares nothing.
    seen = { p_expected_status: shown.status ?? null, p_expected_due_at: shown.due_at ?? null };
  }
  return unwrap(await sendWithVersion((sent) => client.rpc("casework_set_deadline_status", sent), {
    p_deadline_id: deadlineId,
    p_status: status,
  }, seen), "Update deadline status");
}

// Sourced
// federal and state wage, retaliation, and fair-employment filing windows.
// Server reads honor the features.cases.wage_claim_deadlines release hold.
// state: null recalls the saved work state, "" is Use default (scheduling with
// it clears the saved state).
export async function loadCaseFilingWindows(client, caseId, state = null) {
  if (!caseId) throw new Error("Case id required");
  const data = unwrap(await client.rpc("get_case_filing_windows", {
    p_case_id: caseId,
    p_state: state ?? null,
  }), "Load filing windows");
  return data && typeof data === "object" ? data : { enabled: false, windows: [] };
}

export async function loadFilingWindowsForKind(client, kind, incidentOn = null, state = null) {
  const data = unwrap(await client.rpc("get_filing_windows_for_kind", {
    p_kind: kind || "",
    p_incident_on: incidentOn || null,
    p_state: state || null,
  }), "Load filing windows");
  return data && typeof data === "object" ? data : { enabled: false, windows: [] };
}

export async function syncCaseFilingDeadlines(client, caseId, state = null) {
  if (!caseId) throw new Error("Case id required");
  return unwrap(await client.rpc("casework_sync_case_filing_deadlines", {
    p_case_id: caseId,
    p_state: state ?? null,
  }), "Schedule filing deadline reminders");
}
