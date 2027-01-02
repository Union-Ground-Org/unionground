import { currencyRpcArgs } from "./money.js";
import { joinChapterTopic } from "./chapterTopic.js";
import { requiresRosterPreview } from "./rosterRoleRemoval.js";
import { ballotMaxSelections } from "./campaignOptions.js";
import { eventModelFields, eventModelLabels, eventIsPast, eventOnGroupClock, eventTimingStatus, sortEventsBySchedule } from "./eventModel.js";
import { LEGACY_EVENT_COLUMNS, readEventSchema, retryAfterProbe } from "./eventSchemaCompatibility.js";
import { INTAKE_REPORT_COLUMNS, readIntakeReports } from "./intakeReports.js";
import { formTemplateScopeField, missingTemplateScopeColumn, rememberTemplateScopeAbsent, templateScopeKnownAbsent } from "./formTemplateScope.js";
import { belongsToReader } from "./belongsToReader.js";
import { recordMemberFileOpening } from "./memberFileOpening.js";
import { uploadSensitiveCaseFile, downloadSensitiveCaseFile, deleteArchivedSensitiveFormFile, downloadSensitiveFormFile, removeSensitiveFormFile, sensitiveContentRpc, uploadSensitiveFormFile } from "./sensitiveContentApi.js";
import { rightsFallback } from "./rightsFallback.js";
import { isStepUpRequired } from "./sessionRestriction.js";
import { POSTGREST_MAX_ROWS, boundedRows, cappedLimit } from "./boundedPage.js";
import { SHELL_LOAD_DEADLINE_MS, createLoadTimeoutError, withLoadDeadline } from "./loadDeadline.js";
import { MEMBER_ANNOUNCEMENT_LIMIT } from "./memberHomeBootstrap.js";
import { COMPASS_HISTORY_LIMITS } from "../features/compass/historyLimits.js";
import { LEGAL_HOLD_REASONS, channelUnreadCount, isRedactedMessage, projectMessagePreview } from "../features/messaging/index.js";
import { noticeSenderParts } from "../features/messaging/systemLabels.js";
import { directUnreadCount } from "../features/messaging/unread.js";
import { messageActionRequest } from "../features/messaging/actions.js";
import { normalizeChannelReminders } from "../features/messaging/remindHere.js";
import { callPeerMessageRpc } from "../features/messaging/peerMessageRpc.js";
import { sendWithVersion } from "./versionedRpc.js";
import { CASE_NAMES_DEADLINE_MS, loadCaseMemberNames } from "./caseDeskApi.js";
import { channelWindow, channelWindowRead } from "../features/messaging/channelHistory.js";
import { loadChannelUnreadOutsideWindow } from "../features/messaging/channelUnread.js";
import { memberChannelBlocks, withholdChannelPosts } from "../features/messaging/blockedChannelPosts.js";
import { PRIVATE_MESSAGE_WINDOW, conversationsWithOlderMessages, privateMessageWindow } from "../features/messaging/privateHistory.js";
import { loadChapterStandingWithRetry, readSoftRpcWithRetry } from "./chapterStandingRead.js";
import { loadChapterLifecycleAdmin } from "./chapterLifecycleApi.js";
import { currentFormTemplateRows, resolveFormTemplates, templateFromDbRow } from "./formTemplates.js";
import { normalizeUploadFile } from "./heicNormalization.js";
import { validatePrivateUploadFile } from "./privateUploadValidation.js";
import { t as translate, localeFor } from "./i18n.js";
import { formatCalendarDay, formatGroupMoment } from "./i18n/zonedDates.js";
import { zoneForGroup } from "./groupTimeZoneModel.js";
import {
  PrivateFileError,
  downloadPrivateFileBlob,
  requestPrivateFileInspection,
} from "./privateFileAccess.js";

// A PostgREST or RPC failure arrives as { message, code, details, hint }. Only
// `message` used to survive the throw, so `grep "error.code" src/` returned
// nothing repo-wide and no caller could tell a raised CHECK constraint from a
// dropped connection — every failure was one opaque string. The message is
// still built exactly as before, because tests/member-api.test.js:543 asserts
// the `label: message` shape across four call sites and a toast reads it; the
// machine-readable fields ride alongside it instead of replacing it.
export { MemberApiError } from "./memberApiError.js";
import { MemberApiError, MessageWriteRefusal, provesRefusal, withSoftRpcDeadline } from "./memberApiError.js";
import { askedAgain, readAccessEnded, readAtOnceSignedIn, reloadAccessEnded } from "./reloadAccess.js";
import { isActiveCase } from "./caseBoard.js";
import { mergeCaseUlpSummary } from "./ulpDeadline.js";
import { caseNextDeadline, deadlineDayText, OPEN_STEP_DEADLINE_STATUSES, withNextDeadlines } from "./caseNextDeadline.js";
import { missingTimeZoneColumn, withoutTimeZoneColumn } from "./timeZoneColumn.js";
import { loadOfficerRemovalDetails } from "./governanceApi.js";
import { openMemberCase, scopedIntakeInstalled } from "../features/caseIntake/api.js";
import { carriesSpanishEdit, inReaderLanguage, spanishValue } from "./bilingualContent.js";
import { DEFAULT_LANGUAGE, SHIPPED_LANGUAGES, isShippedLanguage } from "./languages.js";

import { UNKNOWN_TIME_ZONE, UNSET_GROUP_TIME_ZONE, addDays, formatZoneInstant, groupTimeZone, isTimeZone, zoneDay } from "./zoneTime.js";
import { meetingRepeatRpcArgs } from "./meetingRepeat.js";
import { insertOnce } from "./keyedInsert.js";
import { organizationSurveysFromSnapshot } from "./voiceAvailability.js";
import { withoutRowsBesideHeldSwitches } from "./heldSettingCompanions.js";
import { signatureRpcArgs } from "./typedSignature.js";
import { CASE_TYPE_CATALOG_COLUMNS, normalizeCaseTypeCatalog } from "./caseTypes.js";
import { publishNoticeOnce } from "./noticePublishKey.js";
import { isUnknownCall, sendExpecting, seenIn } from "./expectedSave.js";
import { withoutItsKey } from "./keyedInsert.js";
import { offeredChapterOfficeRoles } from "./chapterOfficeRoles.js";

// The points economy is retired: its tables do not exist in this edition. Its
// old places in the boot list answer empty, so every later place keeps its number.
const RETIRED_READ = Object.freeze({ data: [], error: null });

// The language a member-data builder works in: the reader's when it ships,
// otherwise the default (the shared list).
const languageOrDefault = (lang) => (isShippedLanguage(lang) ? lang : DEFAULT_LANGUAGE);
// One value per shipped language, in the list's order.
const perLanguage = (build) => Object.fromEntries(SHIPPED_LANGUAGES.map((code) => [code, build(code)]));
const hasText = (value) => typeof value === "string" && value.trim() !== "";
// A lesson column in the reader's language, else the fallback when it is
// missing, blank or only spaces; steps need at least one step with text.
const lessonColumn = (value, fallback) => (hasText(value) ? value : value == null || typeof value === "string" ? fallback : value);
const lessonSteps = (steps, fallback) => (Array.isArray(steps) ? (steps.some(hasText) ? steps : fallback) : steps ?? fallback);

function requireData(result, label) {
  if (result.error) throw Object.assign(new MemberApiError(label, result.error), { status: result.status ?? null });
  return result.data ?? [];
}

// Additive reads degrade to a safe default instead of blanking the surface, but
// "degraded silently" is how a broken policy or a missing RPC survives a whole
// release. Log the discarded error in dev only — a member's console must stay
// clean, and this is exactly the kind of noise that trains people to ignore it.
function softFailed(result, label) {
  if (!result.error) return false;
  if (import.meta.env.DEV) console.warn(`[memberApi] ${label} degraded:`, result.error.message);
  return true;
}

// The member's own referral code and recruited count, or null when the server
// gave neither (not a member, or an older deployment).
export function normalizeReferralSummary(value) {
  if (!value || typeof value !== "object") return null;
  const code = typeof value.code === "string" && /^[0-9A-F]{12}$/.test(value.code) ? value.code : null;
  const recruitedYtd = Number.isSafeInteger(value.recruitedYtd) && value.recruitedYtd >= 0 ? value.recruitedYtd : null;
  return code || recruitedYtd != null ? { code, recruitedYtd } : null;
}

function softData(result, label, fallback) {
  return softFailed(result, label) ? fallback : result.data ?? fallback;
}

export function mergeSelectedMembershipRoles(legacyRoles = [], memberships = []) {
  const rows = Array.isArray(memberships) ? memberships : [];
  const selected = rows.find((row) => row?.selected) ?? rows[0] ?? null;
  const selectedRoles = Array.isArray(selected?.roles) ? selected.roles : [];
  // Once a membership belongs to a tenant, its projected roles are the
  // authority. Legacy member_roles remain only for ownerless compatibility;
  // unioning them into a tenant-owned row would resurrect a revoked staff hat.
  const compatibleLegacyRoles = selected?.organizationId == null ? legacyRoles : [];
  return [...new Set([...compatibleLegacyRoles, ...selectedRoles]
    .filter((role) => typeof role === "string" && role.length > 0))];
}

// Stable catalog keys are part of the reward and fulfillment contract, but a
// retired product name must not leak back into the UI while the corresponding
// server-owned row is awaiting a separately authorized data migration. Keep
// this display-only alias narrow: writes and grants continue to use sg-hoodie.
const REWARD_DISPLAY_LABELS = Object.freeze({
  "sg-hoodie": Object.freeze({
    labelEn: "Hoodie",
    labelEs: "Sudadera",
  }),
});



// The alias stands in only for a retired product name, or for a
// row that carries no name at all. An organization that renames its own item,
// and a grant that kept the name its item had when it was granted, show that
// name; a blank Spanish name stays blank, so Rewards borrows or falls back as
// it does for every other item.
const RETIRED_PRODUCT_NAME = /\b(?:union base|solid ground)\b/iu;

function approvedRewardLabel(key, field, label) {
  const approved = REWARD_DISPLAY_LABELS[key]?.[field];
  if (!approved) return label;
  return typeof label !== "string" || RETIRED_PRODUCT_NAME.test(label) ? approved : label;
}

function rewardDisplayLabels(row) {
  return {
    labelEn: approvedRewardLabel(row.key, "labelEn", row.labelEn ?? row.label_en),
    labelEs: approvedRewardLabel(row.key, "labelEs", row.labelEs ?? row.label_es),
  };
}

// The template registry is read WHOLE, in deterministic (sort, key, version)
// order, by walking 500-row pages until a short one — a registry past 500
// versions used to truncate silently, and without an order-by the dropped
// rows were whichever 500 the planner felt like (sol PR #734 F8). Any page
// failing surfaces the error with no rows, so the callers' additive contract
// falls back to the static FORM_TEMPLATES array instead of rendering a
// partial registry that could miss a draft's pinned version.
const TEMPLATE_PAGE = 500;
async function fetchAllFormTemplates(client, columns, startableOnly = false) {
  const rows = [];
  for (let from = 0; ; from += TEMPLATE_PAGE) {
    let query = client.from("form_template_registry").select(`${columns},available_to_start`)
      .order("sort").order("key").order("version");
    if (startableOnly) query = query.eq("available_to_start", true);
    const { data, error } = await query.range(from, from + TEMPLATE_PAGE - 1);
    if (error) return { data: null, error };
    rows.push(...(data || []));
    if (!data || data.length < TEMPLATE_PAGE) return { data: rows, error: null };
  }
}

// These body-bearing rows sit on the critical member bootstrap path. Keep that
// path to one bounded request; the staff-only review picker loads the complete
// lifecycle collection through list_knowledge_review_articles_snapshot instead.
const MEMBER_KNOWLEDGE_LIMIT = 100;
const MEMBER_CHAPTER_DOCUMENT_LIMIT = 200;
const MEMBER_CHAPTER_THREAD_LIMIT = 200;
const MEMBER_KNOWLEDGE_COLUMNS = "id,slug,chapter_id,kind,title,article_ref,body,keywords,order_index,status,is_sample,version,created_by,updated_by,verified_by,verified_at,created_at,updated_at";
// RLS intentionally exposes both the caller's own submissions and accepted
// alliance grievances they co-signed. Walk the deterministic result — newest
// updated_at first — but SOL-20260813-06: loadMemberApp awaits this during
// boot and FormsView renders the whole list with no pagination of its own, so
// an unbounded walk was not "more data available", it was a boot that never
// finished for a member with a real archive. MEMBER_FORM_MAX_PAGES bounds the
// walk to the member's most recently touched forms (order is already newest
// first, so capping the walk IS capping to recency) and mirrors the order of
// magnitude of the steward caseload window (200 active + 50 resolved) scaled
// up because this walk also covers every co-signed alliance grievance, not
// one desk's live queue.
export const MEMBER_FORM_PAGE = 200;
export const MEMBER_FORM_MAX_PAGES = 10;
// Every open step deadline on the given cases, in due order. PostgREST caps one
// response (supabase/config.toml max_rows), so the read pages until a short
// page; any failed page fails the whole read, and the caller then keeps each
// case on its own deadline rather than choosing from a partial set.
export const STEP_DEADLINE_PAGE = 1000;
const STEP_DEADLINE_MAX_PAGES = 20;
// Each step deadline's zone rides along; before its migration
// applies the read runs once without it (src/lib/timeZoneColumn.js).
const STEP_DEADLINE_COLUMNS = "case_id,id,label,due_at,status,time_zone";
export async function readOpenStepDeadlines(client, caseIds, { includeKind = false, requireComplete = false } = {}) {
  if (!caseIds.length) return { data: [], error: null };
  const rows = [];
  let columns = includeKind ? `${STEP_DEADLINE_COLUMNS},kind` : STEP_DEADLINE_COLUMNS;
  for (let page = 0; page < STEP_DEADLINE_MAX_PAGES; page++) {
    const from = page * STEP_DEADLINE_PAGE;
    const read = () => client.from("casework_deadlines").select(columns)
      .in("case_id", caseIds).in("status", [...OPEN_STEP_DEADLINE_STATUSES])
      .order("due_at", { ascending: true }).order("id", { ascending: true })
      .range(from, from + STEP_DEADLINE_PAGE - 1);
    let result = await read();
    // A failed first read comes back as error; a failed refresh that kept earlier rows, as refreshFailure.
    if (missingTimeZoneColumn(result.error ?? result.refreshFailure) && columns !== withoutTimeZoneColumn(columns)) {
      columns = withoutTimeZoneColumn(columns);
      // The failed probe is withdrawn from the session loader first, so a recovered read is not a reload failure.
      result = await retryAfterProbe(result, read);
    }
    const { data, error } = result;
    if (error) return { data: null, error };
    if (requireComplete && (result.refreshFailure || !Array.isArray(data))) {
      return { data: null, error: result.refreshFailure || { message: "Incomplete step deadlines" } };
    }
    const pageRows = Array.isArray(data) ? data : [];
    rows.push(...pageRows);
    if (pageRows.length < STEP_DEADLINE_PAGE) return { data: rows, error: null };
  }
  return { data: null, error: { message: "Too many open step deadlines to read" } };
}

// The session loader keeps its user object across projections,
// while creating a new scoped client (and auth facade) each time. Remember
// the column capability for that identity alongside the per-client memory,
// never member rows or browser storage.
const withoutMemberFormTemplateScope = new WeakSet();
async function fetchAllAccessibleMemberForms(client, user) {
  const rows = [];
  for (let page = 0; page < MEMBER_FORM_MAX_PAGES; page++) {
    const from = page * MEMBER_FORM_PAGE;
    // The final bounded request carries one sentinel row. That distinguishes
    // exactly 2,000 rows from 2,001+ without an eleventh round trip; only the
    // first 200 rows from this page enter the member-visible archive.
    const pageLimit = page === MEMBER_FORM_MAX_PAGES - 1
      ? MEMBER_FORM_PAGE + 1
      : MEMBER_FORM_PAGE;
    const columns = "id,user_id,template_key,template_version,status,answers,revision,step,review_note,submitted_at,updated_at,filer_signed_at,filer_signature_digest,content_digest,artifact_digest,artifact_approved_at,artifact_approved_by";
    const read = (fields) => client.from("member_forms")
      .select(fields)
      .order("updated_at", { ascending: false }).order("id", { ascending: false })
      .range(from, from + pageLimit - 1);
    // Each form's template scope, once the server sends it; before
    // that migration the read runs once without it.
    const skipTemplateScope = templateScopeKnownAbsent(client) || withoutMemberFormTemplateScope.has(user);
    let result = await read(skipTemplateScope ? `${columns},settings_scope` : `${columns},settings_scope,template_scope`);
    if (missingTemplateScopeColumn(result.error)) {
      rememberTemplateScopeAbsent(client);
      withoutMemberFormTemplateScope.add(user);
      result = await retryAfterProbe(result, () => read(`${columns},settings_scope`));
    }
    if (["42703", "PGRST204"].includes(result.error?.code) && /\bsettings_scope\b/.test([result.error.message, result.error.details].join(" "))) {
      result = await retryAfterProbe(result, () => read(columns));
    }
    const { data, error } = result;
    if (error) {
      // Page zero failing has zero confirmed rows — that is a real read
      // error, and it still surfaces as one so the additive contract falls
      // back to [] instead of rendering an empty forms list that looks
      // identical to "this member has filed nothing" (softData/softFailed
      // below). A LATER page failing already has confirmed rows behind it;
      // discarding them to report the same error would turn one flaky page
      // into "you lost every filed and co-signed form", which is worse for
      // the member than an honest partial list. Logged in DEV only, same as
      // every other additive degrade in this file — a member's console must
      // stay clean.
      if (rows.length === 0) return { data: null, error, truncated: false };
      if (import.meta.env.DEV) console.warn("[memberApi] Forms degraded mid-walk:", error.message);
      return { data: rows, error: null, truncated: true };
    }
    // A draft its author archived is not one of their forms; it is
    // listed apart (listArchivedFormDrafts) and restored from there. Paging
    // and the sentinel row count every row read, archived ones included.
    const pageRows = data || [];
    const shown = (list) => list.filter((row) => row?.status !== "archived");
    if (page === MEMBER_FORM_MAX_PAGES - 1) {
      rows.push(...shown(pageRows.slice(0, MEMBER_FORM_PAGE)));
      return { data: rows, error: null, truncated: pageRows.length > MEMBER_FORM_PAGE };
    }
    rows.push(...shown(pageRows));
    if (pageRows.length < MEMBER_FORM_PAGE) return { data: rows, error: null, truncated: false };
  }
  return { data: rows, error: null, truncated: false };
}

// A member's own chapter history and explicitly organization-wide events are
// archives, not upcoming-only windows. Walk deterministic pages so old
// attendance and Home activity cannot silently disappear at PostgREST's row
// cap. Other region-visible chapters are discovery only: downloading their
// complete history makes member boot time grow with the region and floods Home
// with activity that is not the member's chapter context.
const EVENT_PAGE = 500;
export const MEMBER_EVENT_DISCOVERY_LIMIT = 200;
// cancelled_at/cancelled_reason are selected so the web projection can mark
// cancelled events: without them a cancelled event renders as upcoming and the
// member only finds out when RSVP/check-in refuse server-side. The grant is
// authenticated-only (20260821015000_mobile_event_cancellation_visibility).
export const MEMBER_EVENT_COLUMNS = "id,title,starts_at,ends_at,event_kind,event_date,series_id,sort_at,check_in_offered,rsvp_open,location,summary,order_index,chapter_id,is_public,is_public_across_agencies,cancelled_at,cancelled_reason";

const LEGACY_MEMBER_EVENT_COLUMNS = MEMBER_EVENT_COLUMNS.split(",")
  .filter((column) => column !== "check_in_offered" && column !== "rsvp_open").join(",");
const PRE_RSVP_SWITCH_MEMBER_EVENT_COLUMNS = MEMBER_EVENT_COLUMNS.split(",")
  .filter((column) => column !== "rsvp_open").join(",");

// Code deploys before hosted migrations. Rebuild the same scoped read once
// without the newer column; legacy rows map to checkInOffered=false, and a row
// read before the RSVP switch exists maps to rsvpOpen=true (every event
// collected RSVPs before it).
async function readMemberEvents(query) {
  return readEventSchema(async (legacy) => {
    if (legacy) return query(LEGACY_EVENT_COLUMNS, true);
    const result = await query(MEMBER_EVENT_COLUMNS, false);
    const error = result.error;
    const missing = ["42703", "PGRST204"].includes(error?.code) ? [error.message, error.details, error.hint].join(" ") : "";
    if (/\bcheck_in_offered\b/.test(missing)) {
      return retryAfterProbe(result, () => query(LEGACY_MEMBER_EVENT_COLUMNS, false));
    }
    if (/\brsvp_open\b/.test(missing)) {
      return retryAfterProbe(result, () => query(PRE_RSVP_SWITCH_MEMBER_EVENT_COLUMNS, false));
    }
    return result;
  });
}

const LEGACY_WORKLOAD_COLUMNS = "id,priority,pending,unread_docs,todos,referrals,ce_activities,assistance_requests,aged_cases,weekly_assigned,employment,pt_hours,on_plan,ot_worked,ot_hours,leave_type,leave_timing,half_day,no_intake,note,sub_details,receipt_code,created_at";
const MEMBER_WORKLOAD_HISTORY_PAGE = 100;
async function readMemberWorkload(client, userId, before = null) {
  const query = (columns) => {
    let read = client.from("member_workload_logs").select(columns).eq("user_id", userId)
      .order("created_at", { ascending: false }).order("id", { ascending: false })
      .limit(MEMBER_WORKLOAD_HISTORY_PAGE + 1);
    if (before) {
      const at = JSON.stringify(before.createdAt);
      const id = JSON.stringify(before.id);
      read = read.or(`created_at.lt.${at},and(created_at.eq.${at},id.lt.${id})`);
    }
    return read;
  };
  let result = await query(`${LEGACY_WORKLOAD_COLUMNS},workload_configuration,workload_values,workload_status,settings_scope`);
  const missingColumn = () => ["42703", "PGRST204"].includes(result.error?.code) ? [result.error.message, result.error.details, result.error.hint].join(" ") : "";
  if (/\bsettings_scope\b/.test(missingColumn())) result = await retryAfterProbe(result, () => query(`${LEGACY_WORKLOAD_COLUMNS},workload_configuration,workload_values,workload_status`));
  const missing = missingColumn();
  if (!/\b(?:workload_configuration|workload_values|workload_status)\b/.test(missing)) return result;
  const legacy = await retryAfterProbe(result, () => query(LEGACY_WORKLOAD_COLUMNS));
  return { ...legacy, data: legacy.data?.map(row => ({ ...row, workload_configuration: null, workload_values: null, workload_status: null })) ?? null };
}

function withLanguageFields(build, lang, sources) {
  const languageFields = { ...perLanguage(build), ...sources };
  return { ...languageFields[languageOrDefault(lang)], languageFields };
}

function memberWorkloadEntry(item, lang) {
  const parts = workloadSummaryParts(item);
  return {
    id: item.id,
    createdAt: item.created_at,
    configurationSnapshot: item.workload_configuration,
    unitId: item.settings_scope?.unitId ?? null,
    unitName: item.settings_scope?.unitName ?? null,
    // The row's own unit binding, stamped on its first unit-aware save
    // even when its older snapshot carries no unit.
    unitPinned: Boolean(item.settings_scope?.chapterId),
    values: item.workload_values,
    status: item.workload_status,
    receipt: item.receipt_code,
    counts: {
      priority: item.priority, pending: item.pending, unread_docs: item.unread_docs,
      todos: item.todos, referrals: item.referrals, ce_activities: item.ce_activities,
      assistance_requests: item.assistance_requests, aged_cases: item.aged_cases,
    },
    note: item.note || "",
    ...withLanguageFields((language) => ({
      meta: localizedLabelParts(parts, language),
      dateLabel: eventDateLabel(item.created_at, language),
    }), lang, { parts: { meta: parts } }),
    // The day the work was done and its hours, when the member gave them.
    workedOn: typeof item.sub_details?.workedOn === "string" ? item.sub_details.workedOn : null,
    hoursWorked: Number.isFinite(Number(item.sub_details?.hoursWorked)) && item.sub_details?.hoursWorked != null ? Number(item.sub_details.hoursWorked) : null,
  };
}

function memberWorkloadPage(rows, lang = "en") {
  const first = rows.slice(0, MEMBER_WORKLOAD_HISTORY_PAGE);
  const last = first.at(-1);
  return {
    entries: first.map((row) => memberWorkloadEntry(row, lang)),
    historyCursor: rows.length > MEMBER_WORKLOAD_HISTORY_PAGE
      ? { createdAt: last.created_at, id: last.id }
      : null,
  };
}

export async function loadMemberWorkloadPage(client, userId, before) {
  if (!userId) throw new Error("The workload history account is unavailable.");
  const { data, error } = await readMemberWorkload(client, userId, before);
  if (error) throw error;
  const { entries, historyCursor } = memberWorkloadPage(data ?? []);
  return { entries, nextCursor: historyCursor };
}

// Exact source navigation must not depend on the bounded discovery window.
// All three reads retain their ordinary RLS and the attendance reads are scoped
// to the signed-in member; an RSVP is never interpreted as contact permission.
// One Compass exchange
// saves the question and its answer in a single insert, so both rows carry
// the same created_at and the newest-first read leaves their order to the
// database. Oldest first, and within one moment the question before the answer.
const GUIDE_ROLE_ORDER = { user: 0, assistant: 1 };
export function orderGuideMessages(rows) {
  return [...(rows ?? [])]
    .map((message, index) => ({ message, index, at: Date.parse(message?.created_at ?? "") || 0 }))
    .sort((a, b) => a.at - b.at
      || (GUIDE_ROLE_ORDER[a.message?.role] ?? 2) - (GUIDE_ROLE_ORDER[b.message?.role] ?? 2)
      || b.index - a.index)
    .map(({ message }) => message);
}

export async function loadAuthorizedCalendarEvent(client, eventId, userId, lang = "en") {
  const { data: row, error } = await readMemberEvents((columns) => client.from("member_events").select(columns).eq("id", eventId).maybeSingle());
  if (error) throw error;
  if (!row || !userId) throw Object.assign(new Error("Event unavailable"), { code: "source_unavailable" });
  const [rsvp, checkin] = await Promise.all([
    client.from("member_event_rsvps").select("status").eq("event_id", eventId).eq("user_id", userId).maybeSingle(),
    client.from("member_event_checkins").select("event_id").eq("event_id", eventId).eq("user_id", userId).maybeSingle(),
  ]);
  if (rsvp.error || checkin.error) throw rsvp.error || checkin.error;
  const schedule = { startsAt: row.starts_at, ...eventModelFields(row) };
  const nowMs = Date.now();
  return {
    id: row.id, title: row.title, ...schedule, ...eventModelLabels(schedule, lang),
    location: row.location, summary: row.summary, chapterId: row.chapter_id, chapterName: row.chapter_id,
    checkInOffered: row.check_in_offered === true,
    rsvpOpen: row.rsvp_open !== false,
    cancelledAt: row.cancelled_at ?? null, cancelledReason: row.cancelled_reason ?? null,
    isPublic: Boolean(row.is_public), isPublicAcrossAgencies: Boolean(row.is_public_across_agencies),
    rsvpStatus: rsvp.data?.status || null, checkedIn: Boolean(checkin.data),
    isPast: eventIsPast(schedule, nowMs),
    timingStatus: eventTimingStatus(schedule, nowMs),
  };
}

async function fetchChapterEventArchive(client, chapterId) {
  const rows = [];
  let refreshFailure;
  for (let from = 0; ; from += EVENT_PAGE) {
    const { data, error, refreshFailure: pageFailure } = await readMemberEvents((columns, legacy) => client.from("member_events").select(columns)
      .eq("chapter_id", chapterId)
      .order(legacy ? "starts_at" : "sort_at").order("id")
      .range(from, from + EVENT_PAGE - 1));
    if (error) return { data: null, error };
    refreshFailure ??= pageFailure;
    rows.push(...(data || []));
    if (!data || data.length < EVENT_PAGE) return { data: rows, error: null, ...(refreshFailure && { refreshFailure }) };
  }
}

async function fetchOrganizationWideEventArchive(client, chapterId) {
  const rows = [];
  let refreshFailure;
  for (let from = 0; ; from += EVENT_PAGE) {
    const { data, error, refreshFailure: pageFailure } = await readMemberEvents((columns, legacy) => client.from("member_events").select(columns)
      .eq("is_public_across_agencies", true)
      .neq("chapter_id", chapterId)
      .order(legacy ? "starts_at" : "sort_at").order("id")
      .range(from, from + EVENT_PAGE - 1));
    if (error) return { data: null, error };
    refreshFailure ??= pageFailure;
    rows.push(...(data || []));
    if (!data || data.length < EVENT_PAGE) return { data: rows, error: null, ...(refreshFailure && { refreshFailure }) };
  }
}

export async function fetchMemberEventsForChapter(client, chapterId, activeFloor = Date.now() - 6 * 3600000) {
  const scope = String(chapterId || "").trim();
  if (!scope) return { data: [], error: null };

  // A date-only item remains current for its whole local calendar date, even
  // after its midnight sort key has crossed the timed meeting window.
  const floor = new Date(activeFloor);
  const dateFloor = `${floor.getFullYear()}-${String(floor.getMonth() + 1).padStart(2, "0")}-${String(floor.getDate()).padStart(2, "0")}`;
  const archiveRequest = fetchChapterEventArchive(client, scope);
  const organizationWideRequest = fetchOrganizationWideEventArchive(client, scope);
  const discoveryRequest = readMemberEvents((columns, legacy) => {
    let query = client.from("member_events").select(columns)
    .neq("chapter_id", scope)
    // Organization-wide history has its own complete, paged read above. Keep
    // this cap exclusively for upcoming region-public discovery.
    .eq("is_public_across_agencies", false)
    ;
    query = legacy ? query.gte("starts_at", floor.toISOString())
      : query.or(`and(event_kind.eq.meeting,sort_at.gte.${floor.toISOString()}),and(event_kind.neq.meeting,event_date.gte.${dateFloor})`);
    return query.order(legacy ? "starts_at" : "sort_at").order("id")
      .limit(MEMBER_EVENT_DISCOVERY_LIMIT);
  });
  const [archive, organizationWide, discovery] = await Promise.all([
    archiveRequest,
    organizationWideRequest,
    discoveryRequest,
  ]);
  if (archive.error) return archive;

  // Cross-chapter reads are additive. A transient failure must not erase
  // confirmed attendance history from the member's own chapter.
  if (organizationWide.error && import.meta.env.DEV) {
    console.warn("[memberApi] Organization-wide event history degraded:", organizationWide.error.message);
  }
  if (discovery.error && import.meta.env.DEV) {
    console.warn("[memberApi] Event discovery degraded:", discovery.error.message);
  }
  const byId = new Map();
  for (const row of [
    ...(archive.data || []),
    ...(organizationWide.error ? [] : organizationWide.data || []),
    ...(discovery.error ? [] : discovery.data || []),
  ]) {
    if (row?.id != null) byId.set(row.id, row);
  }
  const refreshFailure = archive.refreshFailure ?? organizationWide.error ?? organizationWide.refreshFailure ?? discovery.error ?? discovery.refreshFailure;
  return { data: sortEventsBySchedule([...byId.values()]), error: null, ...(refreshFailure && { refreshFailure }) };
}

// The pinned option sets. Constructing an Intl.DateTimeFormat is the expensive
// part (formatting through an existing one is cheap), and a coordinator load
// runs these helpers once per row — ~1000 constructions. Each option object is
// a module-scope singleton so formatterFor() can cache on its identity, giving
// at most (option sets x languages) formatters for the process.
//
// Locale and options are pinned deliberately: this app fixes en-US rather than
// following the host locale (an SSR passkey mismatch came from an unpinned
// one). Do not change a locale, timezone, or option here — the rendered labels
// are asserted byte-for-byte.
const DAY_OPTIONS = { month: "short", day: "numeric" };
const WEEKDAY_OPTIONS = { weekday: "short", month: "short", day: "numeric" };

const formatterCache = new Map();

function formatterFor(options, lang) {
  let byLocale = formatterCache.get(options);
  if (!byLocale) {
    byLocale = new Map();
    formatterCache.set(options, byLocale);
  }
  const locale = localeFor(lang);
  let formatter = byLocale.get(locale);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    byLocale.set(locale, formatter);
  }
  return formatter;
}

// Exported as the conversation-row label so App's demo/optimistic message
// appends produce the SAME string this loader produces — a second unpinned
// Intl formatter is exactly what the comment above forbids.
export function conversationDateLabel(value, lang = "en") {
  return formatterFor(DAY_OPTIONS, lang).format(new Date(value));
}

// Relative counterpart to conversationDateLabel; keep the shared locale policy.
export function relativeDateLabel(value, lang = "en", now = Date.now()) {
  const seconds = (new Date(value).getTime() - Number(now)) / 1000;
  if (!Number.isFinite(seconds)) return "";
  const [unit, divisor] = Math.abs(seconds) < 60 ? ["second", 1]
    : Math.abs(seconds) < 3600 ? ["minute", 60]
      : Math.abs(seconds) < 86400 ? ["hour", 3600] : ["day", 86400];
  return new Intl.RelativeTimeFormat(localeFor(lang), { numeric: "auto" }).format(Math.round(seconds / divisor), unit);
}

function dateLabel(value, lang = "en") {
  return conversationDateLabel(value, lang);
}

function closesLabel(value, lang, timeZone, regionalFormats) {
  if (!value) return translate(lang, "date.open");
  const when = formatGroupMoment(value, lang, timeZone, regionalFormats);
  return when ? translate(lang, "date.closes", { date: when }) : translate(lang, "date.closeTimeUnavailable");
}

// A ballot or pulse row carries both languages (title/title_es, body/body_es,
// option label/label_es). loadMemberApp picks one with the saved profile
// language; the screens pick again with the language the reader is viewing,
// which on the demo is the visitor's own choice, not the shared person's saved
// one (seed walk 28: Spanish chrome over English questions). An empty Spanish
// field falls back to English. Items without `languageSource` pass unchanged.
const SPANISH_OPTION_LABEL = (option) => option.labelEs ?? option.label_es;
function optionInLanguage(option, lang) {
  return { ...option, label: inReaderLanguage(lang, option.labelEn ?? option.label, SPANISH_OPTION_LABEL(option)) };
}
export function planItemInLanguage(item, lang, zones, regionalFormats) {
  const source = item?.languageSource;
  if (!source) return item;
  if (item.kind === "lesson") {
    return {
      ...item,
      title: translate(lang, "data.knowYourRights", { lesson: source.label }),
      meta: inReaderLanguage(lang, source.description, source.descriptionEs),
      action: translate(lang, item.started ? "data.continue" : "data.start"),
    };
  }
  if (item.kind !== "ballot" && item.kind !== "pulse") return item;
  const closedWord = translate(lang, "data.closed");
  const timeZone = item.timeZone || zoneForGroup(zones, { chapterId: item.chapterId });
  const closing = closesLabel(source.closesAt, lang, timeZone, regionalFormats);
  const localized = {
    ...item,
    title: inReaderLanguage(lang, source.title, source.titleEs),
    body: inReaderLanguage(lang, source.body || "", source.bodyEs),
    options: (item.options ?? []).map((option) => optionInLanguage(option, lang)),
  };
  if (item.kind === "ballot") {
    localized.meta = item.closed ? `${closing} · ${closedWord}` : closing;
    localized.action = item.participated ? translate(lang, "data.voted") : item.closed ? closedWord : translate(lang, "data.vote");
    localized.results = Array.isArray(item.results) ? item.results.map((option) => optionInLanguage(option, lang)) : item.results;
  } else {
    localized.meta = `${translate(lang, "data.pulseMeta")} · ${closing}${item.closed ? ` · ${closedWord}` : ""}`;
    localized.action = item.participated ? translate(lang, "data.answered") : item.closed ? closedWord : translate(lang, "data.answer");
  }
  return localized;
}

export function planItemsInLanguage(data, lang, zones, regionalFormats) {
  if (!Array.isArray(data?.planItems) || !data.planItems.some((item) => item?.languageSource)) return data;
  return { ...data, planItems: data.planItems.map((item) => planItemInLanguage(item, lang, zones, regionalFormats)) };
}

// The rights lessons in the language on screen. loadMemberApp builds them in
// the saved profile language, which a demo visitor who picks Español never
// changes; each record and the Weingarten summary carry both languages.
export function rightsInLanguage(rights, lang) {
  const source = rights?.languageSource;
  if (!source) return rights;
  const language = languageOrDefault(lang);
  return {
    ...rights,
    ...source[language],
    eyebrow: translate(language, "data.rightsEyebrow", { lesson: source.label }),
    lessonRecords: (rights.lessonRecords || []).map((record) => (record.languageSource ? { ...record, ...record.languageSource[language] } : record)),
  };
}

// The member data a view reads, in the language on screen.
// Lists whose items carry languageFields (labels, dates, deadlines built for
// both languages by loadMemberApp).
const LANGUAGE_FIELD_LISTS = ["conversations", "broadcasts", "cases", "events"];

// Each list memberDataInLanguage rebuilds, mapped to the loaded list it came
// from. A language switch or an unrelated update makes a new list from the
// same loaded one, so a view that treats a new loaded list as a refresh (the
// Messages announcement history) reads languageListSource instead of the
// list's own identity.
const languageListSources = new WeakMap();

export function languageListSource(list) {
  return (list && typeof list === "object" && languageListSources.get(list)) || list;
}

function localizedLabelParts(parts, language) {
  return parts.map(({ key, vars, text }) => key ? translate(language, key, vars) : text).filter(Boolean).join(" · ");
}

function languageFieldText(fields, key, language) {
  const parts = fields.parts?.[key];
  if (parts) return localizedLabelParts(parts, language);
  const textKey = fields.keys?.[key];
  return textKey ? translate(language, textKey) : fields[language]?.[key];
}

export function memberDataInLanguage(data, lang, zones, regionalFormats) {
  const withPlans = planItemsInLanguage(data, lang, zones, regionalFormats);
  if (!withPlans || typeof withPlans !== "object") return withPlans;
  const language = languageOrDefault(lang);
  // A form template's whole text is in languageSource. Anything that updates
  // a template in place must update its languageSource too, or this puts the
  // loaded copy back.
  const bilingual = (list) => Array.isArray(list) && list.some((item) => item?.languageSource);
  const inLanguage = (list) => list.map((item) => (item?.languageSource ? { ...item.languageSource[language], languageSource: item.languageSource } : item));
  const hasFields = (list) => Array.isArray(list) && list.some((item) => item?.languageFields);
  // A field still holding one of the two loaded wordings switches to the one
  // on screen; a field the app has since updated in place (a sent message's
  // preview, a refreshed date) keeps its newer value.
  const withFields = (list) => {
    const rebuilt = list.map((item) => {
      const fields = item?.languageFields;
      if (!fields) return item;
      const next = { ...item };
      for (const key of Object.keys(fields[language] || {})) {
        // A notice preview switches only while it still stands for the same
        // latest message it was loaded for (previewLanguageAnchor).
        if (key === "preview" && "previewLanguageAnchor" in item
          && (item.messages?.at(-1)?.id ?? null) !== item.previewLanguageAnchor) continue;
        // The Spanish bundle may not have loaded when the snapshot was built.
        // Resolve catalog copy now and recognize it when switching back.
        if (SHIPPED_LANGUAGES.some((code) => item[key] === fields[code]?.[key]
          || (code !== language && item[key] === languageFieldText(fields, key, code)))) {
          next[key] = languageFieldText(fields, key, language);
        }
      }
      return next;
    });
    languageListSources.set(rebuilt, languageListSource(list));
    return rebuilt;
  };
  const changes = {};
  if (withPlans.rights?.languageSource) changes.rights = rightsInLanguage(withPlans.rights, lang);
  if (bilingual(withPlans.formTemplates)) changes.formTemplates = inLanguage(withPlans.formTemplates);
  if (bilingual(withPlans.formTemplateVersions)) changes.formTemplateVersions = inLanguage(withPlans.formTemplateVersions);
  for (const key of LANGUAGE_FIELD_LISTS) {
    if (hasFields(withPlans[key])) changes[key] = withFields(withPlans[key]);
  }
  if (zones?.released && withPlans.events?.length) {
    const nowMs = Date.now();
    const events = changes.events ?? withPlans.events;
    changes.events = sortEventsBySchedule(events.map((row) => eventOnGroupClock(row, zones, nowMs)));
    languageListSources.set(changes.events, languageListSource(events));
  }
  if (hasFields(withPlans.workload?.entries)) changes.workload = { ...withPlans.workload, entries: withFields(withPlans.workload.entries) };
  return Object.keys(changes).length ? { ...withPlans, ...changes } : withPlans;
}

const WORKLOAD_LEAVE_LABEL_KEYS = new Map([
  ["sick_leave", "workload.leaveSick"], ["annual_leave", "workload.leaveAnnual"],
  ["lwop", "workload.leaveLwop"], ["fmla", "workload.leaveFmla"],
  ["admin_leave", "workload.leaveAdmin"], ["comp_time", "workload.leaveComp"],
  ["planned", "workload.planned"], ["unplanned", "workload.unplanned"],
]);

function workloadSummaryParts(item) {
  const leave = (value) => {
    const key = WORKLOAD_LEAVE_LABEL_KEYS.get(value);
    return key ? { key } : { text: value };
  };
  return [
    item.weekly_assigned != null && { key: "workload.metaNewThisWeek", vars: { count: item.weekly_assigned } },
    item.employment === "full_time" && { key: "workload.metaFullTime" },
    item.employment === "part_time" && (item.pt_hours == null
      ? { key: "workload.partTime" } : { key: "workload.metaPartTime", vars: { hours: item.pt_hours } }),
    item.ot_worked && item.ot_hours != null && { key: "workload.metaOt", vars: { hours: item.ot_hours } },
    item.on_plan && { key: "workload.metaOnPlan" },
    item.half_day && { key: "workload.metaHalfDay" },
    item.no_intake && { key: "workload.metaNoIntake" },
    item.leave_type && leave(item.leave_type),
    item.leave_type && item.leave_timing && leave(item.leave_timing),
  ].filter(Boolean);
}

// A list built in both languages, in `lang`, each item keeping both
// (languageSource) when the two lists line up item for item by key.
function withBothLanguages(build, lang) {
  const builds = SHIPPED_LANGUAGES.map((code) => build(code));
  const [first] = builds;
  // The static templates are keyed copy that t() translates at render; the
  // same list (or item) in every language needs no second copy.
  if (builds.every((built) => built === first)) return first;
  const chosen = builds[SHIPPED_LANGUAGES.indexOf(languageOrDefault(lang))];
  const aligned = builds.every((built) => Array.isArray(built) && built.length === first.length
    && first.every((item, index) => item?.key === built[index]?.key && item?.version === built[index]?.version));
  if (!aligned) return chosen;
  return chosen.map((item, index) => (builds.every((built) => built[index] === first[index])
    ? item
    : { ...item, languageSource: Object.fromEntries(SHIPPED_LANGUAGES.map((code, n) => [code, builds[n][index]])) }));
}

const unavailableBundledRights = () => ({ bundledLessonsUnavailable: true, lessons: [], lessonRecords: [] });

export function memberDataWithSavedRegionalFormats(data, organizationId, regionalFormats) {
  if (!organizationId || data?.organizationConfiguration?.organizationId !== organizationId) return data;
  return {
    ...data,
    organizationConfiguration: { ...data.organizationConfiguration, regionalFormats },
    ...(regionalFormats?.country === "US" ? {} : {
      rights: unavailableBundledRights(),
      planItems: data.planItems.filter((item) => item.kind !== "lesson"),
    }),
  };
}

export function deriveWeekDays(actions, now = new Date(), timeZone) {
  const labels = ["M", "T", "W", "T", "F", "S", "S"];
  const zone = groupTimeZone(timeZone);
  const today = zoneDay(now, zone);
  const monday = addDays(today, -((new Date(today).getUTCDay() + 6) % 7));
  const counts = new Map();
  for (const action of actions) {
    if (action.action_kind === "seed") continue;
    const day = zoneDay(action.occurred_at, zone);
    if (day) counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  return labels.map((label, index) => {
    const day = addDays(monday, index);
    const count = counts.get(day) ?? 0;
    return { label, dayNumber: Number(day?.slice(-2)), active: count > 0, count, today: day === today };
  });
}

export function deadlineLabel(value, lang = "en") {
  if (!value) return translate(lang, "date.notSet");
  return formatterFor(DAY_OPTIONS, lang).format(new Date(`${value}T12:00:00`));
}

// A case is overdue once its deadline DAY has fully passed — the deadline is a
// date-only column, so it expires at the end of that day, not at
// midnight-start. The day is the one in the zone the deadline was set in
// (member_cases.time_zone), as Home and the database readers count it,
// and New York's for a row without one; never the browser's. Both loaders call
// this so the two planes can never disagree about the same case; the result
// is always a boolean, because the field is snapshotted offline and indexed
// for search, where a null and a false would count differently.
function isOverdue(item, now = new Date()) {
  const deadline = item.nextDeadline?.dueOn ?? item.deadline;
  if (!isActiveCase(item) || !deadline) return false;
  const storedZone = item.nextDeadline?.timeZone ?? item.time_zone;
  const zone = isTimeZone(storedZone) ? storedZone : UNSET_GROUP_TIME_ZONE;
  return String(deadline).slice(0, 10) < zoneDay(now, zone);
}

const MEMBER_CASE_COLUMNS = [
  "id", "user_id", "reference", "title", "deadline", "case_type", "articles", "step", "status",
  "created_at", "updated_at", "steward_name", "coordinator_name", "time_zone",
].join(",");

// occurred_on: the date a note is about, carried into the case packet.
const MEMBER_CASE_UPDATE_COLUMNS = ["id", "case_id", "user_id", "body", "occurred_on", "created_at"].join(",");

const CHAPTER_TASK_COLUMNS = [
  "id", "chapter_id", "task_number", "title", "description", "status", "priority",
  "task_type", "workstream", "assignee_id", "assignee_name", "start_date", "due_date", "progress",
  "blocked", "milestone", "order_index", "created_by", "updated_by", "done_at", "created_at", "updated_at",
].join(",");

// Keep the existing authorization, ordering and window during schema rollout.
async function readTaskSettings(query) {
  let result = await query(`${CHAPTER_TASK_COLUMNS},settings_scope`);
  if (["42703", "PGRST204"].includes(result.error?.code) && /\bsettings_scope\b/.test([result.error.message, result.error.details].join(" "))) {
    result = await retryAfterProbe(result, () => query(CHAPTER_TASK_COLUMNS));
  }
  return result;
}

const CHAPTER_TASK_TEMPLATE_DETAIL_COLUMNS = [
  "task_id", "chapter_id", "template_key", "flow_step", "scheduled_on", "starts_at", "ends_at", "venue_mode",
  "review_kind", "reviewer_id", "contact_method", "follow_up_on", "record_category", "record_source",
  "occurred_on", "incident_severity", "created_by", "updated_by", "created_at", "updated_at",
].join(",");

export const CHAPTER_TASK_DEPENDENCY_LIMIT = 4000;

// Itemized points ledger page size (UB-RWD-03). Every read fetches one row
// past the page so "more exists" is proven by an overflow row, never inferred
// from an exactly-full page.
export const POINTS_LEDGER_PAGE = 30;

function pointsLedgerEntry(row) {
  return {
    id: row.id,
    actionKind: row.action_kind,
    actionKey: row.action_key,
    points: row.points,
    occurredAt: row.occurred_at,
  };
}

// Older ledger pages, keyset-paged on (occurred_at desc, id desc) — the shape
// member_point_events_user_occurred_idx serves. RLS scopes rows to the caller;
// the cursor is the last rendered entry.
export async function loadPointsLedgerPage(client, cursor) {
  let query = client.from("member_point_events").select("id,action_kind,action_key,points,occurred_at");
  if (cursor?.occurredAt && cursor?.id) {
    query = query.or(`occurred_at.lt.${cursor.occurredAt},and(occurred_at.eq.${cursor.occurredAt},id.lt.${cursor.id})`);
  }
  const result = await query
    .order("occurred_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(POINTS_LEDGER_PAGE + 1);
  const rows = requireData(result, "Points ledger");
  return {
    entries: rows.slice(0, POINTS_LEDGER_PAGE).map(pointsLedgerEntry),
    hasMore: rows.length > POINTS_LEDGER_PAGE,
  };
}
// The chapter each of the member's broadcasts and own cases names, for the
// alternate shell's All updates chapter filter. The cold-Home reads
// stay as get_member_home_bootstrap serves them; this pair runs only when the
// page opens, under the same RLS and bounds as those reads (the newest 50
// unretracted broadcasts, the member's own cases). A broadcast's chapter is
// where a chapter-audience broadcast went; an organization-audience one also
// stores its publisher's chapter, so the page places it by its audience.
export async function loadRecordChapters(client, userId) {
  const [broadcasts, cases] = await Promise.all([
    client.from("member_broadcasts").select("id,chapter_id").is("retracted_at", null).order("published_at", { ascending: false }).limit(MEMBER_ANNOUNCEMENT_LIMIT),
    userId
      ? client.from("member_cases").select("id,chapter_id").eq("user_id", userId).order("updated_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
  ]);
  const byId = (rows) => Object.fromEntries(rows.map((row) => [row.id, row.chapter_id ?? null]));
  return { broadcasts: byId(requireData(broadcasts, "Broadcast chapters")), cases: byId(requireData(cases, "Case chapters")) };
}

// The start of the current year in Eastern time, the boundary
// get_member_rewards_summary counts actionsYtd from. January 1 is always
// standard time in New York, so the offset is fixed.
export function easternYearStart(now = new Date()) {
  const year = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric" }).format(now);
  return `${year}-01-01T00:00:00-05:00`;
}

// The member's point-earning actions this year, counted the way the rewards
// summary counts actionsYtd (member_point_events since the Eastern year
// start; RLS returns only the caller's rows). The alternate shell's Account
// figures read it when the summary carries no count.
export async function countMemberActionsThisYear(client, now = new Date()) {
  const result = await client.from("member_point_events")
    .select("id", { count: "exact", head: true })
    .gte("occurred_at", easternYearStart(now));
  if (result.error) throw new MemberApiError("Actions this year", result.error);
  return Number.isInteger(result.count) ? result.count : 0;
}

const CHAPTER_TASK_SUBTASK_COLUMNS = [
  "id", "chapter_id", "parent_task_id", "subtask_id", "created_at",
].join(",");
// The chapter-wide assignment read's row bound.
const CHAPTER_TASK_ASSIGNMENT_LIMIT = 6000;
// #9125: the server returns at most POSTGREST_MAX_ROWS rows whatever the
// limit asks for, so the chapter-wide read is cut short once it returns that
// many (or the limit, if lower). Only then does Home read the member's own
// assignments as well.
const CHAPTER_TASK_ASSIGNMENT_CUT = Math.min(CHAPTER_TASK_ASSIGNMENT_LIMIT, POSTGREST_MAX_ROWS);

const CHAPTER_TASK_ASSIGNMENT_COLUMNS = [
  "id", "task_id", "chapter_id", "assignee_id", "position", "assigned_at",
].join(",");


const CHAPTER_TASK_MESSAGE_COLUMNS = [
  "id", "task_id", "chapter_id", "sender_id", "recipient_id", "body", "created_at",
].join(",");
const CHAPTER_TASK_COMMENT_COLUMNS = [
  "id", "task_id", "chapter_id", "author_id", "body", "mentioned_user_ids", "created_at",
].join(",");

export const TASK_COMMENT_LIMIT = 2000;
export const TASK_COMMENT_PAGE = 1000;

// Field notes are durable task history, not part of the board's 60-day Done
// window. Walk the chapter index newest-first with a two-column keyset and one
// sentinel row so a full 2,000-row result never masquerades as complete.
export async function loadRecentTaskComments(client, chapterId) {
  const scope = String(chapterId || "").trim();
  if (!scope) {
    return { data: [], error: new Error("chapter id unavailable"), truncated: false };
  }
  const rows = [];
  let cursor = null;
  for (let request = 0; request < 3; request += 1) {
    const requestLimit = Math.min(TASK_COMMENT_PAGE, TASK_COMMENT_LIMIT + 1 - rows.length);
    let query = client.from("chapter_task_comments")
      .select(CHAPTER_TASK_COMMENT_COLUMNS)
      .eq("chapter_id", scope)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });
    if (cursor) {
      query = query.or(
        `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
      );
    }
    const result = await query.limit(requestLimit);
    if (result.error) {
      return { data: rows.slice(0, TASK_COMMENT_LIMIT), error: result.error, truncated: false };
    }
    const page = result.data ?? [];
    rows.push(...page);
    if (rows.length > TASK_COMMENT_LIMIT) {
      return { data: rows.slice(0, TASK_COMMENT_LIMIT), error: null, truncated: true };
    }
    if (page.length < requestLimit) {
      return { data: rows, error: null, truncated: false };
    }
    const last = page.at(-1);
    cursor = { createdAt: last.created_at, id: last.id };
  }
  throw new Error("task comment keyset walk ended without completeness or sentinel");
}
const CHAPTER_TASK_ATTACHMENT_COLUMNS = [
  "id", "task_id", "chapter_id", "label", "record_url", "created_by", "source_kind", "source_id", "created_at", "updated_at",
].join(",");
const CHAPTER_TASK_FILE_COLUMNS = [
  "id", "task_id", "chapter_id", "bucket_id", "object_name", "filename", "mime_type", "size_bytes", "uploaded_by", "created_at",
].join(",");
const MEMBER_CASE_FILE_COLUMNS = [
  "id", "case_id", "user_id", "bucket_id", "object_name", "filename", "mime_type", "size_bytes", "uploaded_by", "created_at",
].join(",");
const CASE_FILE_PAGE = 500;

async function fetchAllCaseFiles(queryPage) {
  const rows = [];
  for (let from = 0; ; from += CASE_FILE_PAGE) {
    const result = await queryPage(from, from + CASE_FILE_PAGE - 1);
    if (result.error) return { data: null, error: result.error };
    rows.push(...(result.data || []));
    if (!result.data || result.data.length < CASE_FILE_PAGE) return { data: rows, error: null };
  }
}
const MEMBER_FORM_FILE_COLUMNS = "id,form_id,bucket_id,object_name,filename,mime_type,size_bytes,confirmed_at,created_at";
const FORM_FILE_FORMS_PER_QUERY = 100;

// Chunks of form ids read at once (tooling ledger 217 (3)): an account with
// many forms waits for a few round trips, not one per hundred forms in turn.
const FORM_FILE_PARALLEL_CHUNKS = 4;

// One chunk's attachment rows, paged to the end by (created_at, id): each page
// starts after the last row of the one before (tooling ledger 217 (2)), so a
// row deleted between two pages cannot shift a later row past the cut the way
// an offset page did.
async function fetchFormFileChunk(client, formIds) {
  const rows = [];
  const seen = new Set();
  let after = null;
  for (;;) {
    let query = client.from("member_form_files").select(MEMBER_FORM_FILE_COLUMNS).in("form_id", formIds);
    if (after) query = query.or(`created_at.gt."${after.created_at}",and(created_at.eq."${after.created_at}",id.gt.${after.id})`);
    const result = await query.order("created_at", { ascending: true }).order("id", { ascending: true }).limit(CASE_FILE_PAGE);
    if (result.error) return { data: null, error: result.error };
    const page = result.data || [];
    // Tooling ledger 282 (1): each page must start past the last one's cursor.
    // A page that repeats a row already read (an answer that ignored the
    // keyset filter) would otherwise repeat forever, so the read fails
    // instead. Checked by id, never by comparing timestamp text.
    if (page.some((row) => seen.has(row.id))) return { data: null, error: { message: "Form attachment pages did not advance" } };
    for (const row of page) seen.add(row.id);
    rows.push(...page);
    if (page.length < CASE_FILE_PAGE) return { data: rows, error: null };
    after = page[page.length - 1];
  }
}

// The attachment rows of the given forms, all of them: 100 form ids per query,
// each paged to the end, a few chunks at a time. A failed page fails the read
// (it is soft at the call site, which then marks every form filesUnavailable),
// so a partial list never stands in for the whole. Rows come back in chunk
// order, each chunk by (created_at, id), as when the chunks were read in turn.
export async function fetchFormFilesFor(client, forms) {
  const ids = [...new Set((Array.isArray(forms) ? forms : []).map((form) => form?.id).filter(Boolean))];
  const chunks = [];
  for (let start = 0; start < ids.length; start += FORM_FILE_FORMS_PER_QUERY) chunks.push(ids.slice(start, start + FORM_FILE_FORMS_PER_QUERY));
  const results = new Array(chunks.length);
  let next = 0;
  let failure = null;
  const worker = async () => {
    while (!failure && next < chunks.length) {
      const index = next++;
      try {
        results[index] = await fetchFormFileChunk(client, chunks[index]);
      } catch (error) {
        // Tooling ledger 282 (2): a chunk that throws stops the other workers
        // taking new chunks, as a returned error does; the read still rejects.
        failure = { data: null, error };
        throw error;
      }
      if (results[index].error) failure = results[index];
    }
  };
  await Promise.all(Array.from({ length: Math.min(FORM_FILE_PARALLEL_CHUNKS, chunks.length) }, worker));
  if (failure) return { data: null, error: failure.error };
  return { data: results.flatMap((result) => result.data), error: null };
}
const CHAPTER_TASK_ACTIVITY_COLUMNS = [
  "id", "task_id", "chapter_id", "actor_id", "action", "from_value", "to_value", "created_at",
].join(",");

// Exported for the realtime board reducer in App.jsx: a broadcast payload
// carries the raw row, and mapping it here is what keeps a card that arrived
// over the socket identical in shape to one that arrived over the boot read.
export function chapterTaskFromRow(row) {
  return {
    id: row.id,
    chapterId: row.chapter_id,
    unitId: row.settings_scope?.unitId ?? null,
    unitName: row.settings_scope?.unitName ?? null,
    // Server-assigned per-chapter number behind the card key (WOR-42). Null
    // only for a chapter the 20260801170000 backfill has not reached, and the
    // key helpers render nothing rather than "WOR-null" in that window.
    taskNumber: row.task_number ?? null,
    title: row.title,
    description: row.description || "",
    status: row.status,
    priority: row.priority,
    taskType: row.task_type || "general",
    workstream: row.workstream,
    assigneeId: row.assignee_id || null,
    assigneeName: row.assignee_name || "",
    startDate: row.start_date,
    dueDate: row.due_date,
    progress: row.progress,
    blocked: row.blocked,
    milestone: row.milestone,
    orderIndex: row.order_index,
    createdBy: row.created_by,
    // Server-stamped by prepare_chapter_task on every write; the modal's
    // history popover renders it next to created_by/created_at.
    updatedBy: row.updated_by || null,
    doneAt: row.done_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function taskTemplateDetailsFromRow(row) {
  return {
    taskId: row.task_id,
    chapterId: row.chapter_id,
    templateKey: row.template_key,
    flowStep: row.flow_step,
    scheduledOn: row.scheduled_on ?? null,
    startsAt: row.starts_at ?? null,
    endsAt: row.ends_at ?? null,
    venueMode: row.venue_mode ?? null,
    reviewKind: row.review_kind ?? null,
    reviewerId: row.reviewer_id ?? null,
    contactMethod: row.contact_method ?? null,
    followUpOn: row.follow_up_on ?? null,
    recordCategory: row.record_category ?? null,
    recordSource: row.record_source ?? null,
    occurredOn: row.occurred_on ?? null,
    incidentSeverity: row.incident_severity ?? null,
    createdBy: row.created_by ?? null,
    updatedBy: row.updated_by ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

// Exported for the same reason as chapterTaskFromRow: dependency edges arrive
// over the board broadcast as raw rows, and one mapper keeps a socket edge
// identical in shape to a boot edge.
export function chapterTaskDependencyFromRow(row) {
  return {
    id: row.id,
    chapterId: row.chapter_id,
    taskId: row.task_id,
    dependsOnId: row.depends_on_id,
    createdAt: row.created_at,
  };
}
export function chapterTaskSubtaskFromRow(row) {
  return {
    id: row.id,
    chapterId: row.chapter_id,
    parentTaskId: row.parent_task_id,
    subtaskId: row.subtask_id,
    createdAt: row.created_at,
  };
}

// Tooling ledger 248: the chapter-wide assignment rows plus the member's own
// open ones that the chapter-wide bound left out, for tasks on this board.
function withOwnTaskAssignments(chapterRows, ownRows, taskRows) {
  const rows = Array.isArray(chapterRows) ? chapterRows : [];
  if (!Array.isArray(ownRows) || !ownRows.length) return rows;
  const seen = new Set(rows.map((row) => row.id));
  const boardTasks = new Set((Array.isArray(taskRows) ? taskRows : []).map((row) => row.id));
  const missing = ownRows
    .filter((row) => !seen.has(row.id) && boardTasks.has(row.task_id))
    .map(({ chapter_tasks: _task, ...row }) => row);
  return missing.length ? [...rows, ...missing] : rows;
}

export function chapterTaskAssignmentFromRow(row) {
  return {
    id: row.id,
    taskId: row.task_id,
    chapterId: row.chapter_id,
    assigneeId: row.assignee_id,
    position: row.position,
    assignedAt: row.assigned_at,
  };
}

export function withTaskAssignees(task, assignments = [], roster = []) {
  const rosterById = new Map(roster.map((person) => [person.id, person]));
  const ordered = assignments
    .filter((assignment) => assignment.taskId === task.id)
    .sort((a, b) => a.position - b.position);
  const assigneeIds = ordered.length
    ? ordered.map((assignment) => assignment.assigneeId)
    : task.assigneeId ? [task.assigneeId] : [];
  const assigneeNames = assigneeIds
    .map((id) => rosterById.get(id)?.fullName || (id === task.assigneeId ? task.assigneeName : ""))
    .filter(Boolean);
  return {
    ...task,
    assigneeIds,
    assigneeNames,
    assigneeId: assigneeIds[0] || null,
    assigneeName: assigneeNames[0] || "",
  };
}

function chapterTaskWatchFromRow(row) {
  return { taskId: row.task_id };
}


function chapterTaskMessageFromRow(row) {
  return {
    id: row.id,
    taskId: row.task_id ?? row.taskId,
    chapterId: row.chapter_id ?? row.chapterId,
    senderId: row.sender_id ?? row.senderId,
    recipientId: row.recipient_id ?? row.recipientId,
    body: row.body,
    createdAt: row.created_at ?? row.createdAt,
  };
}

export function chapterTaskCommentFromRow(row) {
  return {
    id: row.id,
    taskId: row.task_id ?? row.taskId,
    chapterId: row.chapter_id ?? row.chapterId,
    authorId: row.author_id ?? row.authorId,
    body: row.body,
    mentionedUserIds: row.mentioned_user_ids ?? row.mentionedUserIds ?? [],
    createdAt: row.created_at ?? row.createdAt,
  };
}

export function chapterTaskAttachmentFromRow(row) {
  return {
    id: row.id,
    taskId: row.task_id ?? row.taskId,
    chapterId: row.chapter_id ?? row.chapterId,
    label: row.label,
    recordUrl: row.record_url ?? row.recordUrl,
    createdBy: row.created_by ?? row.createdBy,
    sourceKind: row.source_kind ?? row.sourceKind ?? null,
    sourceId: row.source_id ?? row.sourceId ?? null,
    createdAt: row.created_at ?? row.createdAt,
    updatedAt: row.updated_at ?? row.updatedAt ?? row.created_at ?? row.createdAt,
  };
}

export function chapterTaskFileFromRow(row) {
  return {
    id: row.id,
    taskId: row.task_id ?? row.taskId,
    chapterId: row.chapter_id ?? row.chapterId,
    bucketId: row.bucket_id ?? row.bucketId,
    objectName: row.object_name ?? row.objectName,
    filename: row.filename,
    mimeType: row.mime_type ?? row.mimeType,
    sizeBytes: row.size_bytes ?? row.sizeBytes,
    uploadedBy: row.uploaded_by ?? row.uploadedBy,
    createdAt: row.created_at ?? row.createdAt,
  };
}

export function memberCaseFileFromRow(row) {
  return {
    id: row.id,
    caseId: row.case_id ?? row.caseId,
    userId: row.user_id ?? row.userId,
    bucketId: row.bucket_id ?? row.bucketId,
    objectName: row.object_name ?? row.objectName,
    filename: row.filename,
    mimeType: row.mime_type ?? row.mimeType,
    sizeBytes: row.size_bytes ?? row.sizeBytes,
    uploadedBy: row.uploaded_by ?? row.uploadedBy,
    createdAt: row.created_at ?? row.createdAt,
  };
}

export async function loadCaseFiles(client, caseId) {
  const result = await fetchAllCaseFiles((from, to) => client.from("member_case_files")
    .select(MEMBER_CASE_FILE_COLUMNS).eq("case_id", caseId)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to));
  return requireData(result, "Case documents").map(memberCaseFileFromRow);
}

export async function canWriteAssignedStewardCaseFiles(client, caseId) {
  const { data, error } = await client.rpc("can_write_assigned_steward_case_files", { p_case_id: caseId });
  // The website may reach a hosted database before the D1 migration does.
  if (error?.code === "PGRST202") return false;
  if (error) throw new MemberApiError("Case document permissions", error);
  return data === true;
}

export function memberFormFileFromRow(row) {
  return {
    id: row.id,
    formId: row.form_id ?? row.formId,
    bucketId: row.bucket_id ?? row.bucketId,
    objectName: row.object_name ?? row.objectName,
    filename: row.filename,
    mimeType: row.mime_type ?? row.mimeType,
    sizeBytes: row.size_bytes ?? row.sizeBytes,
    confirmedAt: row.confirmed_at ?? row.confirmedAt ?? null,
    createdAt: row.created_at ?? row.createdAt,
  };
}

export function chapterTaskActivityFromRow(row) {
  return {
    id: row.id,
    taskId: row.task_id,
    chapterId: row.chapter_id,
    actorId: row.actor_id,
    action: row.action,
    fromValue: row.from_value,
    toValue: row.to_value,
    createdAt: row.created_at,
  };
}

export function chapterKnowledgeFromRow(row) {
  return {
    id: row.id,
    slug: row.slug,
    chapterId: row.chapter_id ?? row.chapterId ?? null,
    kind: row.kind,
    title: row.title,
    ref: row.article_ref ?? row.ref,
    body: row.body,
    keywords: row.keywords || [],
    orderIndex: row.order_index ?? row.orderIndex ?? 0,
    status: row.status,
    isSample: Boolean(row.is_sample ?? row.isSample),
    version: row.version ?? 1,
    createdBy: row.created_by ?? row.createdBy ?? null,
    updatedBy: row.updated_by ?? row.updatedBy ?? null,
    verifiedBy: row.verified_by ?? row.verifiedBy ?? null,
    verifiedAt: row.verified_at ?? row.verifiedAt ?? null,
    createdAt: row.created_at ?? row.createdAt ?? null,
    updatedAt: row.updated_at ?? row.updatedAt ?? null,
  };
}

function eventDateLabel(value, lang = "en") {
  return formatterFor(WEEKDAY_OPTIONS, lang).format(new Date(value));
}

// The board read is a WINDOW, not an archive: computed per CALL (never at
// module scope, where a long-lived tab would freeze it) and labelled in the UI
// as tasks.window60. Anything older is a reporting question answered by the
// chapter_task_report RPC, never by a bigger select. A function rather than two
// hand-copied expressions, because loadChapterTaskBoard's realtime refetch has
// to see exactly the window the boot load saw — a board that gained rows on
// reconnect that a refresh then dropped is worse than no refetch at all.
function taskWindowFloor(nowMs = Date.now()) {
  return new Date(nowMs - 60 * 86400000).toISOString();
}

export async function loadSampleChapterCatalog(client) {
  const result = await client.rpc("get_sample_chapter_catalog");
  const catalog = softData(result, "SAMPLE chapter catalog", []);
  return Array.isArray(catalog) ? catalog : [];
}

const MEMBER_CONVERSATION_PAGE = 500;
const MEMBER_CONVERSATION_MAX_PAGES = 20;
const MEMBER_CONVERSATION_SUMMARY_BATCH = 100;

// Discover every own conversation before publishing a complete unread count.
// Immutable IDs keep replies from moving rows across the acquisition cursor;
// presentation order is applied only after the bounded walk completes.
async function readMemberConversations(client, userId, required, timeoutMs, countConfirmed, discoveryRequired) {
  let active = true;
  // True once a read got no usable answer, unless that answer ended the
  // person's access. An answer that came but does not add up stays false: it
  // can mean a conversation was withdrawn while the walk ran.
  let unanswered = false;
  const deadline = Date.now() + timeoutMs;
  const current = () => { if (!active || Date.now() >= deadline) throw createLoadTimeoutError(); };
  const checked = (result, confirmed = false) => {
    current();
    const failure = result?.error || (required && !confirmed && result?.refreshFailure);
    if (failure) {
      unanswered = !readAccessEnded(failure, result.status);
      throw failure;
    }
    if (!Array.isArray(result?.data)) throw new Error("Conversation read returned no rows");
    return result.data;
  };
  try {
    current();
    return await withLoadDeadline((async () => {
      const conversations = [];
      const seen = new Set();
      let after = null;
      let complete = false;
      for (let index = 0; index < MEMBER_CONVERSATION_MAX_PAGES; index += 1) {
        current();
        let query = client.from("member_conversations").select("*").eq("user_id", userId);
        if (after) query = query.gt("id", after);
        const result = await query.order("id", { ascending: true }).limit(cappedLimit(MEMBER_CONVERSATION_PAGE));
        const page = boundedRows(checked(result), MEMBER_CONVERSATION_PAGE);
        for (const row of page.rows) {
          if (!row.id || row.user_id !== userId || !Number.isFinite(Date.parse(row.updated_at)) || seen.has(row.id)) {
            throw new Error("Conversation paging returned an invalid or repeated row");
          }
          seen.add(row.id);
          conversations.push(row);
        }
        if (!page.more) { complete = true; break; }
        after = page.rows.at(-1).id;
      }
      if (!complete && (required || discoveryRequired)) throw new Error("Conversation read did not complete within its page limit");
      const summaries = [];
      for (let index = 0; index < conversations.length; index += MEMBER_CONVERSATION_SUMMARY_BATCH) {
        current();
        const ids = conversations.slice(index, index + MEMBER_CONVERSATION_SUMMARY_BATCH).map((row) => row.id);
        const result = await client.from("member_conversation_summaries")
          .select("conversation_id,latest_message,unread_count").in("conversation_id", ids).limit(ids.length);
        // A landed read/unread owns its count until a good read supersedes
        // it. Only a batch fully covered by those session confirmations may
        // use retained rows; an unknown unconfirmed count still fails closed.
        current();
        const rows = required ? checked(result, ids.every(countConfirmed))
          : (Array.isArray(result?.data) ? result.data : []).filter((row) => row?.conversation_id
            && Number.isSafeInteger(row.unread_count) && row.unread_count >= 0);
        const covered = new Set(rows.map((row) => row.conversation_id));
        if (required && (rows.length !== ids.length || covered.size !== ids.length || ids.some((id) => !covered.has(id))
          || rows.some((row) => !Number.isSafeInteger(row.unread_count) || row.unread_count < 0))) {
          throw new Error("Conversation summaries returned an incomplete count");
        }
        summaries.push(...rows);
      }
      current();
      conversations.sort((left, right) => Date.parse(right.updated_at) - Date.parse(left.updated_at)
        || (left.id < right.id ? 1 : left.id > right.id ? -1 : 0));
      return { conversations: { data: conversations, error: null }, summaries: { data: summaries, error: null } };
    })(), timeoutMs);
  } catch (error) {
    if (error?.name === "TimeoutError") throw error;
    return { conversations: { data: null, error }, summaries: { data: null, error }, unanswered };
  } finally { active = false; }
}

export async function loadMemberApp(client, user, {
  nowMs = Date.now(), queryNowMs = nowMs, channelReadBudget = () => 2000,
  ownConversationsRequired = true, conversationDiscoveryRequired = true,
  conversationReadBudget = () => SHELL_LOAD_DEADLINE_MS,
  conversationCountConfirmed = () => false,
} = {}) {
  // Query windows belong to the session cache, while labels and closed/past
  // state belong to the instant this projection is rendered. Keeping those
  // clocks separate lets a warm route reuse the same transport keys without
  // freezing time-sensitive UI state.
  const TASK_DONE_FLOOR = taskWindowFloor(queryNowMs);
  const EVENT_QUERY_ACTIVE_FLOOR = queryNowMs - 6 * 3600000;
  const profileRequest = Promise.resolve(
    client.from("member_profiles").select("*").eq("id", user.id).single(),
  );
  // Start the additive self-only report-card RPC beside the large boot batch
  // without changing its stable numeric request indexes. A failed read stays
  // distinct from a successful answer with no score, including network errors.
  const reportCardRequest = Promise.resolve(client.rpc("get_my_analytics_report_card"))
    .catch((error) => ({ data: null, error }));
  // The member's own case ULP
  // summary rides beside the batch like the report card, so the numeric
  // request indexes stay fixed. A failed read is distinct from no flags.
  const caseUlpRequest = Promise.resolve(client.rpc("get_my_case_ulp_summary"));
  // Union Ground's recognition is a summary, the voluntary capacity-building
  // rules and the worker's own verified events, never points. The reads ride
  // beside the batch, and a failed one shows none.
  const recognitionRequest = Promise.all([
    client.rpc("get_member_recognition_summary"),
    client.from("member_recognition_rules").select("recognition_kind,label_en,label_es,description_en,description_es,weekly_cap").eq("active", true).order("recognition_kind"),
    client.from("member_recognition_events").select("id,recognition_kind,source_label,occurred_at,verified_at").eq("user_id", user.id).order("occurred_at", { ascending: false }).limit(100),
  ]).catch((error) => [{ data: null, error }, { data: null, error }, { data: null, error }]);
  const taskCommentsRequest = profileRequest.then((result) => {
    if (result.error || !result.data?.chapter_id) {
      return {
        data: [],
        error: result.error || new Error("chapter id unavailable"),
        truncated: false,
      };
    }
    return loadRecentTaskComments(client, result.data.chapter_id);
  });
  const chapterScopedRequest = (request) => profileRequest.then((result) => {
    // A newly provisioned SaaS account deliberately has no tenant yet. These
    // two definer RPCs reject a missing chapter with 42501, which turns an
    // honest empty state into repeated browser-console 403s. Wait for the
    // already in-flight self profile and do not issue chapter-only requests
    // until onboarding has assigned one.
    if (result.error || !result.data?.chapter_id) return { data: [], error: result.error || null };
    return request();
  });
  const memberEventsRequest = profileRequest.then((result) => {
    if (result.error || !result.data?.chapter_id) {
      return { data: [], error: result.error || null };
    }
    return fetchMemberEventsForChapter(client, result.data.chapter_id, EVENT_QUERY_ACTIVE_FLOOR);
  });
  const chapterStandingRequest = profileRequest.then((result) => {
    // This additive aggregate was the one upstream 500 in the exact-SHA
    // multi-viewport SAMPLE audit. Do not add it to the initial anonymous
    // fanout before the already-running self-profile read confirms a chapter;
    // one bounded transient retry lives in the narrow read helper.
    if (result.error || !result.data?.chapter_id) {
      return { data: null, error: result.error || null };
    }
    return loadChapterStandingWithRetry(client);
  });
  // Self-scoped like the reads below (see the note there). The member's
  // newest 1,000 messages, shown oldest first; ascending with the API's
  // 1,000-row cap kept the oldest and dropped the newest. A full
  // answer asks separately whether older ones exist (privateHistory.js).
  const memberMessagesRequest = Promise.resolve(
    client.from("member_messages").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PRIVATE_MESSAGE_WINDOW),
  ).then(privateMessageWindow);
  // The unread aggregate needs only the caller's conversation IDs. Start it
  // as soon as those rows arrive, alongside the rest of the route's reads.
  const memberConversationsRequest = readMemberConversations(client, user.id, ownConversationsRequired,
    conversationReadBudget(), conversationCountConfirmed, conversationDiscoveryRequired);
  const taskMessagesRequest = Promise.resolve(
    client.from("chapter_task_messages").select(CHAPTER_TASK_MESSAGE_COLUMNS).gte("created_at", TASK_DONE_FLOOR).order("created_at").limit(1000),
  );
  // Keep the newest 999 replies globally, then restore chronological order
  // per thread below. Ascending + limit silently kept the oldest. The read
  // asks for one more (the API's 1,000-row answer), so a full window says
  // where each thread's earlier posts start (channelHistory.js).
  const threadPostsRequest = Promise.resolve(channelWindowRead(client)).then(channelWindow);
  // Only the reactions on the messages, posts and task messages this load
  // shows. Reading every reaction the caller could see took 5-6 s at 1,000
  // accounts, and PostgREST's 1,000-row cap cut it at an arbitrary row.
  const messageReactionsRequest = Promise.all([memberMessagesRequest, threadPostsRequest, taskMessagesRequest])
    .then(([privateResult, channelResult, taskResult]) => {
      const ids = (result) => (Array.isArray(result?.data) ? result.data.map((row) => row.id) : []);
      const args = {
        p_private_message_ids: ids(privateResult),
        p_channel_post_ids: ids(channelResult),
        p_task_message_ids: ids(taskResult),
      };
      if (!Object.values(args).some((list) => list.length)) return { data: [], error: null };
      return client.rpc("list_member_message_reactions", args);
    });
  // Every self-scoped read filters explicitly by the signed-in user even
  // though RLS also scopes it: steward-role accounts have permissive read
  // policies on profiles/conversations/messages/steward requests, and the
  // member surface must never widen with them.
  const memberCasesRequest = Promise.resolve(client.from("member_cases").select(MEMBER_CASE_COLUMNS).eq("user_id", user.id).order("updated_at", { ascending: false }).limit(200))
    // Before the time_zone migration applies, the same self-scoped read without the column.
    // The failed probe is withdrawn from the session loader first, so a recovered read is not a reload failure.
    // The loader hands back a failed first read as error, and a failed refresh that kept earlier rows
    // (a bootstrap snapshot, say) as refreshFailure beside those rows: both are the same missing column.
    .then((result) => (missingTimeZoneColumn(result?.error ?? result?.refreshFailure)
      ? retryAfterProbe(result, () => client.from("member_cases").select(withoutTimeZoneColumn(MEMBER_CASE_COLUMNS)).eq("user_id", user.id).order("updated_at", { ascending: false }).limit(200))
      : result));
  // The open step deadlines on the member's own active cases, so My cases and
  // Home show the date staff What to do next ranks on. Scoped by the member's
  // own case ids: a staff-role account's casework read reaches other cases.
  // Soft: a failed read leaves each case on its own deadline.
  const stepDeadlinesRequest = memberCasesRequest.then((result) => readOpenStepDeadlines(client,
    (Array.isArray(result?.data) ? result.data : []).filter((row) => row?.status === "active").map((row) => row.id)))
    .catch((error) => ({ data: null, error }));
  // The
  // organization surveys (Engagement studio) open to this viewer. They live in
  // get_member_engagement_snapshot, not member_surveys, so Home's count and its
  // survey card never saw them while Voice listed them. A failure does not
  // block the shell, but Home needs to distinguish it from no surveys.
  const organizationSurveysRequest = Promise.resolve()
    .then(() => client.rpc("get_member_engagement_snapshot"))
    .catch((error) => ({ data: null, error }));
  const accessibleFormsRequest = fetchAllAccessibleMemberForms(client, user);
  const requests = await Promise.all([
    profileRequest,
    client.from("member_notifications").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).limit(200),
    memberConversationsRequest,
    memberMessagesRequest,
    // audience_scope rides along so the member surface can say which boundary
    // a broadcast was published against. RLS already decides whether the row
    // is visible at all; this is the row explaining itself, not a filter.
    client.from("member_broadcasts").select("id,sender,title,body,published_at,locale,audience_scope").is("retracted_at", null).order("published_at", { ascending: false }).limit(MEMBER_ANNOUNCEMENT_LIMIT),
    client.from("member_broadcast_receipts").select("broadcast_id,read_at").eq("user_id", user.id),
    // Explicit self-scope is load-bearing here, not belt-and-braces: the PR4a
    // coordinator policies make these two tables cross-member readable for
    // coordinator-role accounts, and a coordinator's OWN member Cases view
    // must never show other members' cases.
    // Explicit column lists, not `*`: 20260917102000 adds a stored generated
    // tsvector to both tables, and a boot snapshot has no use for a search
    // document it cannot query — `*` would ship one per case and per note.
    memberCasesRequest,
    client.from("member_case_updates").select(MEMBER_CASE_UPDATE_COLUMNS).eq("user_id", user.id)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(POSTGREST_MAX_ROWS),
    // Deliberately NOT filtered on closes_at: votability and visibility are
    // different things. The 20260725000000 RPCs refuse a closed ballot/pulse
    // server-side, and planItems marks closed rows so the UI disables the
    // action — but the row itself must keep rendering, because a member's
    // SG- receipt code and the quorum readout live nowhere else in the app,
    // and they matter MOST right after close.
    // Also not filtered on active since 20260809010000: a flag-closed ballot
    // is exactly the one whose published results must render (UB-VOTE-02) —
    // the old .eq("active", true) filter made results unreachable for every
    // explicitly-deactivated ballot (sol review of #728). The
    // retention filter below still bounds what actually renders; RLS bounds
    // rows to the member's chapter + union-wide (UB-VOTE-03).
    // No per-ballot choice read here: since 20260808230000 choices live in
    // member_ballot_choices with no voter column, so there is no row a client
    // could self-read — the member's receipt (below) IS the voted state.
    client.from("member_ballots").select("id,title,title_es,body,body_es,closes_at,active,order_index,quorum_target,max_selections,chapter_id,campaign_state,published_at,closed_at,member_ballot_options(id,ballot_id,label,label_es,order_index)").order("order_index"),
    client.from("member_surveys").select("id,title,title_es,body,body_es,closes_at,active,order_index,chapter_id,campaign_state,published_at,closed_at,member_survey_options(id,survey_id,label,label_es,order_index)").order("order_index"),
    client.from("member_survey_responses").select("survey_id,option_id").eq("user_id", user.id),
    client.from("member_rights_lessons").select("*").order("order_index"),
    client.from("member_rights_progress").select("lesson_id,completed_steps").eq("user_id", user.id),
    readStewardRequests(client, user.id),
    client.from("member_guide_threads").select("id,title,created_at,updated_at").eq("user_id", user.id).order("updated_at", { ascending: false }).limit(COMPASS_HISTORY_LIMITS.conversations),
    client.from("member_guide_messages").select("id,thread_id,role,body,sources,created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(COMPASS_HISTORY_LIMITS.messages),
    client.from("member_participation_events").select("activity_kind,rung,source_kind,source_id,occurred_at").eq("user_id", user.id).gte("occurred_at", new Date(queryNowMs - 7 * 86400000).toISOString()).order("occurred_at"),
    client.from("member_ballot_receipts").select("ballot_id,receipt_code,issued_at").eq("user_id", user.id),
    client.rpc("get_member_rewards_summary"),
    client.from("member_roles").select("role").eq("user_id", user.id),
    // Keep complete OWN-chapter and organization-wide histories for attendance
    // and Home, plus a bounded window of upcoming region-public discovery.
    // The requests wait for the already in-flight profile so none walks the
    // complete visible regional archive.
    memberEventsRequest,
    client.from("member_event_rsvps").select("event_id,status").eq("user_id", user.id),
    client.from("member_event_checkins").select("event_id").eq("user_id", user.id),
    readMemberWorkload(client, user.id),
    client.rpc("get_workload_stats"),
    // RLS returns the caller's forms plus the narrow cross-member read already
    // granted to an accepted alliance-grievance co-signer. Keep user_id only
    // long enough to partition editable owner rows from read-only co-sign rows.
    accessibleFormsRequest,
    // Alliance co-signers (P4b). RLS returns rows on the caller's own forms
    // (filer status list) and rows where the caller is the invitee; both are
    // partitioned client-side. Additive — degrades to [] on error.
    client.from("member_form_cosigners").select("id,form_id,invited_email,cosigner_user_id,status,invited_at,responded_at,signed_at,signature_digest").order("invited_at", { ascending: false }).limit(200),
    // Chapter reference rows resolve the profile's chapter slug to a display
    // name. Additive — degrades to [] so the profile falls back to the slug.
    client.from("chapters").select("id,name").order("order_index"),
    // ALL form template versions from the registry (DB is authoritative; the
    // static FORM_TEMPLATES array is the fallback when this degrades to []).
    // Active rows feed the start tiles; the full version set lets in-flight
    // drafts render under their PINNED version — submit_form validates against
    // the pinned required keys, so rendering the current version instead could
    // ask for a different field set than the server will enforce.
    fetchAllFormTemplates(client, "key,version,label_en,label_es,blurb_en,blurb_es,icon,points,active,sort,field_schema,organization_id,is_platform_seed"),
    // Rewards catalog (point rules + tier ladder) for the Rewards screen —
    // both tables are select-all to authenticated. Additive: degrades to []
    // so the screen renders its empty states instead of blanking the app.
    RETIRED_READ,
    RETIRED_READ,
    // Compass knowledge rows are chapter-scoped by RLS. This critical boot
    // corpus is bounded for every hat; complete staff review is independently
    // keyset-paged by the Knowledge workspace. Only verified published rows
    // are admitted to the member Search/answer corpus below.
    client.from("member_kb_articles").select(MEMBER_KNOWLEDGE_COLUMNS)
      .order("order_index").order("id").limit(MEMBER_KNOWLEDGE_LIMIT),
    // Native coordination tasks. Chapter RLS supplies the scope; this remains
    // additive so a frontend/migration rollout cannot blank the member shell.
    // BOUNDED (60 days / 500 rows): open work always loads; done work only
    // while its done_at is inside the window. A chapter a year in would
    // otherwise ship its entire Done column on every boot. Realtime is
    // unaffected — it carries INSERTs, which are always inside the window.
    // status DESCENDING so truncation at the cap eats the least time-critical
    // column first: needs_review, in_progress, done (already windowed), then
    // backlog. Ascending loaded every backlog card before the active columns.
    readTaskSettings((columns) => client.from("chapter_tasks").select(columns).or(`status.neq.done,done_at.gte.${TASK_DONE_FLOOR}`).order("status", { ascending: false }).order("order_index").order("created_at").limit(500)),
    // The roster is an identity-safe RPC, not a profile-table read. Task
    // messages are participant-only under RLS. Both are rollout-safe additions.
    chapterScopedRequest(() => client.rpc("list_chapter_task_assignees")),
    taskMessagesRequest,
    // Full product completion surfaces. Each is additive so the existing
    // member shell remains usable while the migration rolls out.
    // Organize pages these four at a time, and many spaces can
    // share one updated_at (a seed fill stamps them together). Name, then id,
    // settle the order so a reload between pages cannot repeat or skip one.
    client.from("chapter_spaces").select("*").is("archived_at", null).order("updated_at", { ascending: false })
      .order("name", { ascending: true }).order("id", { ascending: true }),
    // One row past the window says whether older threads exist; the page
    // still shows the newest MEMBER_CHAPTER_THREAD_LIMIT.
    client.from("chapter_threads").select("*").order("updated_at", { ascending: false })
      .order("id", { ascending: false }).limit(MEMBER_CHAPTER_THREAD_LIMIT + 1),
    threadPostsRequest,
    readIntakeReports(client),
    client.from("chapter_documents").select("*,chapters!chapter_documents_chapter_id_fkey(name)").order("updated_at", { ascending: false })
      .order("id", { ascending: false }).limit(MEMBER_CHAPTER_DOCUMENT_LIMIT),
    // An organization-wide staff hat may read every chapter's
    // copy of the same minutes (the seed posts one per chapter, as a secretary
    // does), so the record list asks only for the selected chapter's rows, as
    // the institutional record reader does.
    profileRequest.then((result) => {
      if (result.error || !result.data?.chapter_id) return { data: [], error: result.error || null };
      return client.from("chapter_records").select("*").eq("chapter_id", result.data.chapter_id).is("archived_at", null)
        .order("occurred_at", { ascending: false }).limit(300);
    }),
    client.from("chapter_handshakes").select("*,union_orgs(name,city,state,affiliation),requesting_chapter:chapters!chapter_handshakes_chapter_id_fkey(name)").order("updated_at", { ascending: false }).limit(100),
    client.from("chapter_governance_requests").select("*").order("created_at", { ascending: false }).limit(100),
    // A public registry entry is not a receiving tenant. Only operator-
    // verified chapter bindings can appear as two-sided handshake targets.
    client.rpc("list_verified_partner_chapters").then((result) => (
      result?.error && ["PGRST202", "42883"].includes(result.error.code)
        ? retryAfterProbe(result, () => client.from("chapter_union_org_bindings")
          .select("chapter_id,union_orgs(id,name,city,state,affiliation)").eq("status", "verified").limit(250)
          .then((table) => (table.error ? table : {
            data: (Array.isArray(table.data) ? table.data : []).flatMap((row) => (
              row?.union_orgs?.id ? [{ chapter_id: row.chapter_id, ...row.union_orgs }] : []
            )),
            error: null,
          })))
        : result
    )),
    // Chapter standing for the desktop dashboard tile. The server ships a
    // K-floored BAND over a frozen quarter — the design's ordinal rank is
    // deliberately refused as a comparison oracle (20260728171500). Additive:
    // degrades to null and the tile row falls back to points/tier.
    // APPEND ONLY: this array is destructured below by hand-written indices.
    chapterStandingRequest,
    // The chapter's own workstream vocabulary (per-chapter entity, staff
    // insertable). The Tasks editor and filter read this list so a chapter's
    // vocabulary is one thing in two places instead of whatever strings happen
    // to exist on cards. Additive: degrades to [] pre-migration, where the
    // view falls back to the strings on the loaded cards.
    client.from("chapter_workstreams").select("id,name").order("name"),
    // Reward catalog + the caller's own grants (grant/claim/revoke
    // machinery). Both additive: degrade to [] so a pre-migration deploy
    // still renders the existing rewards view.
    RETIRED_READ,
    RETIRED_READ,
    // Steward appointments. An RPC,
    // not a table read: the definer resolves steward display names without
    // widening member_profiles RLS. Additive — degrades to [] so a
    // pre-migration deploy still renders the member shell.
    client.rpc("get_my_appointments"),
    // The server spends this explicit ceiling only on edges whose endpoints
    // are both in the same 500-card task window, newest first when it binds.
    // Additive — degrades to [] so a pre-migration deploy still renders.
    client.rpc("list_chapter_task_dependencies", { p_limit: CHAPTER_TASK_DEPENDENCY_LIMIT }),
    // Full-task parent/child links and the signed-in member's private watch
    // preferences. The watcher SELECT privilege exposes task_id only, and RLS
    // narrows rows to auth.uid(); no watcher identity enters client state.
    client.from("chapter_task_subtasks").select(CHAPTER_TASK_SUBTASK_COLUMNS).order("created_at").limit(4000),
    client.from("chapter_task_watchers").select("task_id").limit(500),
    // Board-inherited task updates, authorized-record links, and immutable
    // activity. These stay separate from participant-only member Messages.
    taskCommentsRequest,
    client.from("chapter_task_attachments").select(CHAPTER_TASK_ATTACHMENT_COLUMNS).order("created_at").limit(2000),
    client.from("chapter_task_activity").select(CHAPTER_TASK_ACTIVITY_COLUMNS).order("created_at", { ascending: false }).limit(4000),
    // Ordered full assignee sets. The legacy assignee_id remains the primary
    // fallback while this additive table rolls out.
    // The exact count comes back in the same response (Content-Range),
    // so Home can tell a cut-short read from a whole one whatever row cap the
    // server applies.
    client.from("chapter_task_assignments").select(CHAPTER_TASK_ASSIGNMENT_COLUMNS, { count: "exact" }).order("position").limit(CHAPTER_TASK_ASSIGNMENT_LIMIT),
    // Device-file attachments (additive — degrades to [] pre-migration).
    client.from("chapter_task_files").select(CHAPTER_TASK_FILE_COLUMNS).order("created_at", { ascending: false }).limit(2000),
    // First page of the itemized points ledger (UB-RWD-03): the events behind
    // the lifetime total the hero prints. Own-rows RLS scopes it; the explicit
    // .eq keeps the (user_id, occurred_at desc) index openable at its leading
    // column (same planner note as the action-log read above). One row past
    // the page proves a next page exists. Additive — degrades to unavailable.
    RETIRED_READ,
    // Staff two-step standing (UB-IDN-03 / UB-DESK-04). Self-scoped and
    // role-free by design: when the org policy is on and this member never
    // enrolled, member_has_role refuses them everywhere, so no staff surface
    // can explain the loss — this is the one call that still answers.
    // Additive: degrades to null pre-migration and the hats behave as before.
    client.rpc("get_staff_mfa_standing"),
    // Cross-device My Reports order/visibility/custom definitions. Additive:
    // pre-migration boots use the existing local defaults.
    client.rpc("get_my_report_preferences"),
    // Case attachments stay explicitly self-scoped because coordinator RLS
    // may expose chapter cases while this member surface must remain private.
    fetchAllCaseFiles((from, to) => client.from("member_case_files").select(MEMBER_CASE_FILE_COLUMNS).eq("user_id", user.id)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to)),
    // Reward effects are never inferred from client-visible grant rows. The
    // definer joins the caller's live, non-revoked grant to an active catalog
    // row and returns only bounded effect metadata. Additive during rollout.
    RETIRED_READ,
    // Both reward-backed surfaces are server projections. Empty means either
    // no live entitlement/content or a pre-migration deploy; the client never
    // infers access from the visible catalog or grant ledger.
    RETIRED_READ,
    chapterScopedRequest(() => client.rpc("list_weekly_questions")),
    // Official-form attachment metadata. Owner RLS includes every state;
    // signature strokes live in private and never join this browser load.
    // Every attachment of every form this load shows, read completely: the
    // signature names the confirmed attachments on screen, so a missing row
    // would refuse every signature on that form.
    accessibleFormsRequest.then((forms) => fetchFormFilesFor(client, forms?.data)),
    // RPC-only self preference. Additive during rollout, but a failed read is
    // carried as unavailable so the fourth tab never presents defaults as a
    // successfully loaded schedule.
    client.rpc("get_workload_reminder_preferences"),
    // Unified messaging metadata is reference-only. These additive reads may
    // roll out before their migration; source RLS rechecks the underlying
    // private/channel/task row on every read.
    messageReactionsRequest,
    client.from("member_saved_messages").select("id,source_kind,private_message_id,channel_post_id,task_message_id,saved_at").eq("owner_id", user.id),
    client.from("member_scheduled_messages").select("id,conversation_id,sender_kind,body,scheduled_for,status,failure_reason,created_at").eq("actor_id", user.id).order("scheduled_for"),
    client.from("member_message_reminders").select("id,source_kind,private_message_id,channel_post_id,task_message_id,note,remind_at,status").eq("owner_id", user.id).order("remind_at"),
    client.from("member_message_resources").select("id,message_id,document_id,created_at"),
    client.rpc("list_member_message_activity"),
    // Specialized templates are server-authored and staff/MFA-gated. Preserve
    // these two slots for the hand-written indices below, but defer the RPCs
    // until this boot has resolved the caller's usable roles. Calling them for
    // every ordinary member creates guaranteed 42501 responses and leaks a
    // noisy authorization failure into an otherwise healthy member session.
    Promise.resolve({ data: [], error: null }),
    Promise.resolve({ data: [], error: null }),
    client.from("chapter_task_template_details").select(CHAPTER_TASK_TEMPLATE_DETAIL_COLUMNS),
    // `im-anyone` is a code-based, consent-first member contact workflow. One
    // server projection supplies only the caller's code, their request edges,
    // and accepted conversations; no member directory enters client state.
    client.rpc("list_reward_peer_contact"),
    RETIRED_READ,
    // Authoritative organization-wide and chapter-scoped hats for the
    // selected membership. Keep this append-only because request indices
    // above are a hand-maintained compatibility contract.
    client.rpc("get_my_chapter_memberships"),
    // Member-safe organization controls: passkey enrollment and allowlisted
    // navigation labels only. No admin setting registry enters member state.
    client.rpc("get_member_organization_configuration"),
    client.from("chapter_space_reads").select("space_id,last_read_at").eq("user_id", user.id),
    // Find my steward: the caller's own chapter stewards with the contact
    // affordances each steward opted into. Soft — a chapter with no steward,
    // or a deployment before the roster RPC exists, renders the empty state
    // rather than failing the whole boot. A passing failure (a busy pool, a
    // statement timeout) is retried once, as chapter standing is.
    readSoftRpcWithRetry(() => client.rpc("get_member_chapter_stewards")),
    // /remind here reminders that reached the
    // caller as channel staff. Soft: Messages shows none if it fails.
    client.rpc("list_channel_here_reminders", { p_limit: 50 }),
    // Which workload categories the organization shows, in its order. Soft:
    // the Workload log shows all eight in the default order if it fails.
    client.rpc("get_organization_workload_categories"),
    client.rpc("get_organization_workload_configuration"),
    // The caller's
    // own referral code and count of members recruited this year. Soft: no code
    // and no recruited tile if it fails.
    RETIRED_READ,
    // The organization's own case types. Soft: the starter six are offered
    // and every type shows as stored if it fails.
    client.from("organization_case_types").select(CASE_TYPE_CATALOG_COLUMNS),
    // The people the caller blocked, whose channel posts become one
    // quiet line. The session loader asks with a short limit of its own.
    client.rpc("get_my_channel_blocks"),
  ]);
  const [recognitionResult, recognitionRulesResult, recognitionEventsResult] = await recognitionRequest;
  const recognition = softData(recognitionResult, "Recognition summary", {}) ?? {};
  const recognitionRuleRows = softData(recognitionRulesResult, "Recognition rules", []);
  const recognitionEventRows = softData(recognitionEventsResult, "Recognition events", []);
  const reportCardResult = await reportCardRequest;
  const reportCardUnavailable = softFailed(reportCardResult, "Member analytics report card") || Boolean(reportCardResult.refreshFailure);
  const reportCard = reportCardUnavailable ? null : reportCardResult.data ?? null;
  const caseUlpResult = await caseUlpRequest;
  const caseUlpUnavailable = softFailed(caseUlpResult, "Case ULP deadlines");
  const caseUlpSummary = caseUlpUnavailable ? [] : caseUlpResult.data;
  // Home's next-deadline card says when step deadlines could not load,
  // rather than counting down to a case's older fallback date as if current.
  const stepDeadlinesResult = await stepDeadlinesRequest;
  const stepDeadlinesUnavailable = softFailed(stepDeadlinesResult, "Case step deadlines");
  const stepDeadlineRows = stepDeadlinesUnavailable ? [] : stepDeadlinesResult.data ?? [];

  const profile = requireData(requests[0], "Profile");
  const lang = languageOrDefault(profile.language);
  const notifications = requireData(requests[1], "Notifications");
  if (requests[2].conversations.error) {
    // The session loader keeps a page it already drew through a read that got
    // no answer, and closes it on every other failure.
    throw Object.assign(new MemberApiError("Conversations", requests[2].conversations.error), { unanswered: requests[2].unanswered === true });
  }
  const conversations = requests[2].conversations.data;
  const messages = requireData(requests[3], "Messages");
  const broadcasts = requireData(requests[4], "Broadcasts");
  const receipts = requireData(requests[5], "Broadcast receipts");
  const cases = requireData(requests[6], "Cases");
  // Keep case cards and fallback timelines chronological after selecting the newest window.
  const caseUpdates = requireData(requests[7], "Case updates").slice().reverse();
  const ballots = requireData(requests[8], "Ballots");
  const surveys = requireData(requests[9], "Surveys");
  const responses = requireData(requests[10], "Survey responses");
  const bundledLessons = requireData(requests[11], "Rights lessons");
  const progress = requireData(requests[12], "Rights progress");
  const stewardRequests = requireData(requests[13], "Steward requests");
  const guideThreads = requireData(requests[14], "Guide threads");
  const guideMessages = orderGuideMessages(requireData(requests[15], "Guide messages"));
  const actions = softData(requests[16], "Participation events", []);
  // Keep the rest of the app usable without assuming a vote or points balance.
  const ballotReceiptsUnavailable = softFailed(requests[17], "Ballot receipts") || Boolean(requests[17].refreshFailure);
  const ballotReceipts = ballotReceiptsUnavailable ? [] : (requests[17].data ?? []);
  const rewardsUnavailable = softFailed(requests[18], "Rewards");
  const rewards = rewardsUnavailable ? {} : (requests[18].data ?? {});
  // A roles read that FAILED is not a member with no roles. The degraded []
  // keeps every role-gated surface conservatively closed, but the staff
  // route gate must know the difference: bouncing a steward off their desk
  // over a transient read error is a redirect, not a safety.
  const legacyRolesUnknown = softFailed(requests[19], "Roles");
  const membershipRolesUnknown = softFailed(requests[77], "Organization roles");
  const rolesUnknown = legacyRolesUnknown || membershipRolesUnknown;
  const legacyRoles = legacyRolesUnknown ? [] : (requests[19].data ?? []).map((item) => item.role);
  const membershipRows = membershipRolesUnknown ? [] : requests[77].data ?? [];
  const organizationConfiguration = softData(requests[78], "Organization configuration", null);
  const selectedOrganizationMembership = Array.isArray(membershipRows)
    ? membershipRows.find((item) => item?.selected) ?? null
    : null;
  // Use the current organization's country before showing bundled US law
  // in either Home's plan or the rights/search projection.
  const bundledRightsAvailable = organizationConfiguration?.regionalFormats?.country === "US"
    && (!selectedOrganizationMembership?.organizationId
      || selectedOrganizationMembership.organizationId === organizationConfiguration.organizationId);
  const lessons = bundledRightsAvailable ? bundledLessons : [];
  const grantedRoles = rolesUnknown ? [] : mergeSelectedMembershipRoles(legacyRoles, membershipRows);
  // UB-IDN-03 / UB-DESK-04. member_roles still holds the grant — the org policy
  // suspends what it BUYS, it does not revoke it — but with the policy on and no
  // enrolled factor the server refuses every staff RPC. Rendering the hats
  // anyway would offer a switch that leads only to "admin role required", so the
  // client mirrors the server: no usable role until the factor exists. The
  // explanation lives in Settings, where the fix also lives.
  const staffMfaStanding = softData(requests[58], "Staff two-step standing", null);
  const staffMfaBlocked = Boolean(staffMfaStanding?.blocked);
  // A roster officer role left after the organization
  // turned its switch off (or while it is held) is no office: it names no
  // office on Home or the top bar and authorizes no worn hat.
  const roles = staffMfaBlocked ? [] : offeredChapterOfficeRoles(grantedRoles, organizationConfiguration);
  const eventRows = softData(requests[20], "Events", []);
  const eventsUnavailable = Boolean(requests[20].error || requests[20].refreshFailure);
  const eventRsvps = softData(requests[21], "Event RSVPs", []);
  const eventCheckins = softData(requests[22], "Event check-ins", []);
  const workloadRows = softData(requests[23], "Workload logs", []);
  const workloadStats = softData(requests[24], "Workload stats", {});
  const formRows = softData(requests[25], "Forms", []);
  // Disclosure for the bounded walk above (SOL-20260813-06): true when the
  // member's own + co-signed forms did not all fit in MEMBER_FORM_MAX_PAGES
  // pages OR a page failed after some were already confirmed. A read that
  // failed on page zero carries no rows and no truncation claim — softData
  // already degraded it to [] above, and "truncated" would falsely promise
  // more exists behind a read that produced nothing.
  const formsTruncated = Boolean(requests[25].truncated);
  const cosignerRows = softData(requests[26], "Form co-signers", []);
  const chapterRows = softData(requests[27], "Chapters", []);
  const chapterNameById = new Map(chapterRows.map((item) => [item.id, item.name]));
  const templateRows = softData(requests[28], "Form template registry", []);
  // A failed rules read must not read as "referral points are off",
  // so the failure is carried beside the (then empty) rule list.
  // A failed read and an empty table both give no rows; Home must tell them
  // apart (an empty ladder is not a catalog that could not load).
  const kbArticleRows = softData(requests[31], "KB articles", []);
  // A compromised/over-broad read must not revive the quarantined prototype
  // corpus client-side. Live management rows need a real chapter and may never
  // be samples; the member/search corpus is the verified published subset.
  const chapterKnowledge = kbArticleRows
    .map(chapterKnowledgeFromRow)
    .filter((article) => article.chapterId && !article.isSample);
  const publishedKnowledge = chapterKnowledge.filter((article) =>
    article.status === "published" && article.verifiedBy && article.verifiedAt);
  const chapterTaskRows = softData(requests[32], "Chapter tasks", []);
  const taskAssigneeRows = softData(requests[33], "Task assignees", []);
  const taskMessageRows = softData(requests[34], "Task messages", []);
  const spaceReads = requireData(requests[79], "Chapter read cursors");
  // Find my steward roster. Soft by construction: an empty array is a real
  // answer (a chapter with no steward) and renders the card's empty state.
  const chapterStewards = normalizeChapterStewards(softData(requests[80], "Chapter stewards", []));
  const spaceReadCursor = (id) => spaceReads.find((row) => row.space_id === id)?.last_read_at;
  const spaceRows = softData(requests[35], "Chapter spaces", []);
  const threadWindowRows = softData(requests[36], "Chapter threads", []);
  const threadRows = threadWindowRows.slice(0, MEMBER_CHAPTER_THREAD_LIMIT);
  const { blocks: channelBlocks, unknown: channelBlocksUnknown } = await memberChannelBlocks(requests[86], profile.chapter_id,
    requests[75].data?.conversations?.filter?.((chat) => chat?.state === "blocked_by_viewer").map((chat) => chat.id));
  const threadPostRows = withholdChannelPosts(softData(requests[37], "Chapter thread posts", []), channelBlocks);
  // A failed channel read gives the same empty
  // list as "no channels", so say it degraded; Catch up then shows a dash,
  // not a count it could not read, and drops no channel card.
  // A failed first read comes back as error; a failed refresh that kept earlier
  // rows, as refreshFailure (memberSessionLoader). Either way the channels shown
  // are not this read's, so the count is a dash.
  // The read cursors (requests[79]) count too: every unread count is worked
  // out from them, so a cursor refresh that failed over kept rows leaves the
  // counts as old as those rows.
  const readFailed = (result) => Boolean(result?.error || result?.refreshFailure);
  // So does a failed read of the reader's blocks: whose posts count is unknown.
  let channelsDegraded = channelBlocksUnknown || [requests[35], requests[36], requests[37], requests[79]].some(readFailed);
  // The spaces read itself came back good: a space it no longer lists is gone,
  // even while the threads or posts read is degraded.
  const channelSpacesRead = !readFailed(requests[35]);
  const postsByThreadId = new Map();
  for (const post of threadPostRows) {
    const threadId = post.thread_id;
    const posts = postsByThreadId.get(threadId);
    if (posts) posts.push(post);
    else postsByThreadId.set(threadId, [post]);
  }
  const threadPostsEarlierBefore = requests[37]?.earlierBefore ?? null;
  const messagesEarlierBefore = requests[3]?.earlierBefore ?? null;
  // A full window asks each conversation whether it lost older rows,
  // so only those say so (and page back from the window's oldest message).
  const olderConversations = messagesEarlierBefore
    ? await conversationsWithOlderMessages(client, user.id, conversations.map((row) => row.id), messagesEarlierBefore)
    : new Set();
  const intakeRows = softData(requests[38], "Member intake", []);
  const documentRows = softData(requests[39], "Chapter documents", []);
  const recordRows = softData(requests[40], "Chapter record", []);
  const handshakeRows = softData(requests[41], "Chapter handshakes", []);
  const governanceRows = softData(requests[42], "Governance requests", []);
  const partnerOrgRows = softData(requests[43], "Partner organizations", [])
    .flatMap((row) => row?.id ? [{ id: row.id, name: row.name, city: row.city, state: row.state, affiliation: row.affiliation }] : []);
  const chapterStanding = softData(requests[44], "Chapter standing", null);
  const workstreamRows = softData(requests[45], "Chapter workstreams", []);
  const appointmentRows = softData(requests[48], "Appointments", []);
  const taskDependencyRows = softData(requests[49], "Task dependencies", []);
  const taskSubtaskRows = softData(requests[50], "Task subtasks", []);
  const taskWatchRows = softData(requests[51], "Task watches", []);
  const taskCommentsUnavailable = softFailed(requests[52], "Task comments");
  const taskCommentRows = requests[52].data ?? [];
  const taskCommentsTruncated = !taskCommentsUnavailable && requests[52].truncated === true;
  const taskAttachmentRows = softData(requests[53], "Task authorized records", []);
  const taskActivityRows = softData(requests[54], "Task activity", []);
  const taskFileRows = softData(requests[56], "Task files", []);
  // Tooling ledger 248, the web twin: the
  // chapter-wide assignment read stops at CHAPTER_TASK_ASSIGNMENT_CUT rows (the
  // server's max_rows), so in a chapter that large it may leave out the
  // member's own assignment and drop the task from Home's "Assigned to you"
  // and the member from the task's assignees. Only then, read the
  // member's own assignments on tasks still open, bounded by the member. An
  // ordinary boot stays within its request budget. Soft: the chapter-wide rows
  // still apply if this read fails.
  const chapterAssignmentRows = softData(requests[55], "Task assignments", []);
  // Cut short when the server counted more rows than it returned. With
  // no count (an older server or a retained snapshot), fall back to the row cap.
  const chapterAssignmentTotal = Number.isInteger(requests[55]?.count) ? requests[55].count : null;
  const chapterAssignmentsCut = chapterAssignmentTotal === null
    ? chapterAssignmentRows.length >= CHAPTER_TASK_ASSIGNMENT_CUT
    : chapterAssignmentTotal > chapterAssignmentRows.length;
  const ownAssignmentRead = chapterAssignmentsCut
    ? await client.from("chapter_task_assignments")
      .select(`${CHAPTER_TASK_ASSIGNMENT_COLUMNS},chapter_tasks!inner(status)`)
      .eq("assignee_id", user.id).neq("chapter_tasks.status", "done")
      // Ledger 258, as on the phone: past 500 open
      // assignments the oldest assigned, the likeliest to be overdue, stay in.
      .order("assigned_at", { ascending: true }).order("id").limit(500)
    : null;
  // Ledger 258: the chapter-wide rows still apply, so a failed
  // own read is withdrawn from the session registry and raises no "reload
  // failed" alert on Home or the board.
  // Also a failed refresh after an earlier own read succeeded,
  // which keeps those rows and carries refreshFailure instead of an error.
  if (ownAssignmentRead?.error || ownAssignmentRead?.refreshFailure) ownAssignmentRead.withdraw?.();
  const ownAssignmentRows = ownAssignmentRead ? softData(ownAssignmentRead, "Own task assignments", []) : [];
  const taskAssignmentRows = withOwnTaskAssignments(chapterAssignmentRows, ownAssignmentRows, chapterTaskRows);
  // A failed ledger read renders an explicit unavailable notice — an empty
  // itemized list under a non-zero lifetime total would read as data loss.
  const reportPreferencesUnavailable = softFailed(requests[59], "Report preferences");
  const reportPreferences = reportPreferencesUnavailable ? null : requests[59].data ?? null;
  const caseFileRows = softData(requests[60], "Case files", []).map(memberCaseFileFromRow);
  const weeklyQuestionPayload = softData(requests[63], "Weekly questions", []);
  const weeklyQuestions = Array.isArray(weeklyQuestionPayload) ? weeklyQuestionPayload : [];
  // Tooling ledger 217 (1): a failed attachments read is not "no attachments".
  // Each form carries filesUnavailable, so signing and submitting are held
  // (the reviewed attachment list would be empty and refused as changed).
  const formFilesUnavailable = softFailed(requests[64], "Form files");
  const formFileRows = formFilesUnavailable ? [] : requests[64].data ?? [];
  const workloadRemindersUnavailable = softFailed(requests[65], "Workload reminders");
  const workloadReminders = workloadRemindersUnavailable
    ? { available: false, reason: "read_error" }
    : { available: true, ...(requests[65].data ?? {}) };
  const workloadCategories = softData(requests[82], "Workload categories", null);
  const messageReactionRows = softData(requests[66], "Message reactions", []);
  const savedMessageRows = softData(requests[67], "Saved messages", []);
  const scheduledMessageRows = softData(requests[68], "Scheduled messages", []);
  const messageReminderRows = softData(requests[69], "Message reminders", []);
  const messageResourceRows = softData(requests[70], "Message resources", []);
  const messageActivity = softData(requests[71], "Message activity", null);
  const channelReminders = normalizeChannelReminders(softData(requests[81], "Channel reminders", []));
  const taskTemplateDetailRows = softData(requests[74], "Task template details", []);
  const peerContactUnavailable = softFailed(requests[75], "Reward peer contact");
  const peerContactPayload = peerContactUnavailable ? null : requests[75].data;
  const utilityIdField = (sourceKind) => sourceKind === "private" ? "private_message_id" : sourceKind === "channel" ? "channel_post_id" : "task_message_id";
  const utilitiesFor = (sourceKind, messageId) => ({
    reactions: messageReactionRows.filter((reaction) => reaction.source_kind === sourceKind && reaction[utilityIdField(sourceKind)] === messageId),
    saved: savedMessageRows.some((saved) => saved.source_kind === sourceKind && saved[utilityIdField(sourceKind)] === messageId),
    reminder: messageReminderRows.find((reminder) => reminder.source_kind === sourceKind && reminder.status === "pending" && reminder[utilityIdField(sourceKind)] === messageId) || null,
  });
  const mappedTaskMessages = taskMessageRows.map((row) => ({ ...chapterTaskMessageFromRow(row), ...utilitiesFor("task", row.id) }));
  // A saved message or reminder must never
  // become the last place a removed body survives. The projection returns an
  // empty preview plus a translation key for a redacted source.
  const activitySource = (sourceKind, messageId) => {
    if (sourceKind === "private") {
      const row = messages.find((item) => item.id === messageId);
      if (!row) return null;
      const projected = projectMessagePreview(row);
      return { preview: projected.preview, redacted: projected.redacted, noticeKey: projected.noticeKey, targetId: row.conversation_id };
    }
    if (sourceKind === "channel") {
      const row = threadPostRows.find((item) => item.id === messageId);
      // As in the activity read: a saved channel post or a reminder opens its
      // thread and never repeats the words, whose author may be blocked by now.
      return row ? { preview: "", redacted: false, noticeKey: null, targetId: row.thread_id } : null;
    }
    const row = taskMessageRows.find((item) => item.id === messageId);
    return row ? { preview: row.body, redacted: false, noticeKey: null, targetId: row.task_id } : null;
  };
  const sourceMessageId = (row) => row.private_message_id || row.channel_post_id || row.task_message_id;
  const savedActivityRows = messageActivity?.saved || savedMessageRows.map((row) => ({ id: row.id, sourceKind: row.source_kind, messageId: sourceMessageId(row), available: true, savedAt: row.saved_at }));
  const reminderActivityRows = messageActivity?.reminders || messageReminderRows.filter((row) => row.status === "pending").map((row) => ({ id: row.id, sourceKind: row.source_kind, messageId: sourceMessageId(row), available: true, remindAt: row.remind_at }));
  const savedMessages = savedActivityRows.map((row) => {
    const fallbackSource = !messageActivity && row.available ? activitySource(row.sourceKind, row.messageId) : null;
    const targetId = messageActivity ? row.targetId : fallbackSource?.targetId;
    return { id: row.id, messageId: row.messageId, sourceKind: row.sourceKind, available: Boolean(row.available && targetId), preview: fallbackSource?.preview || "", redacted: Boolean(fallbackSource?.redacted), noticeKey: fallbackSource?.noticeKey || null, targetId: targetId || null, savedAt: row.savedAt };
  });
  const messagingReminders = reminderActivityRows.map((row) => {
    const fallbackSource = !messageActivity && row.available ? activitySource(row.sourceKind, row.messageId) : null;
    const targetId = messageActivity ? row.targetId : fallbackSource?.targetId;
    return { id: row.id, messageId: row.messageId, sourceKind: row.sourceKind, available: Boolean(row.available && targetId), preview: fallbackSource?.preview || "", redacted: Boolean(fallbackSource?.redacted), noticeKey: fallbackSource?.noticeKey || null, targetId: targetId || null, remindAt: row.remindAt };
  });
  const mappedTaskAssignees = taskAssigneeRows.map((row) => ({
    id: row.user_id,
    fullName: row.full_name,
    initials: row.initials || "",
  }));
  const mappedTaskAssignments = taskAssignmentRows.map(chapterTaskAssignmentFromRow);
  // Intake owners are not the full task-assignee roster: report details are
  // staff-scoped, so exposing every chapter member as an owner would create an
  // assignment the assignee cannot read. Resolve only authorized intake staff
  // after the caller's own roles are known, and do not fire a guaranteed 42501
  // for ordinary members.
  const intakeOwnerRows = roles.some((role) => ["steward", "coordinator"].includes(role))
    ? softData(await client.rpc("list_intake_triage_owners"), "Intake owners", [])
    : [];
  const intakeOwners = intakeOwnerRows.map((row) => ({
    id: row.user_id,
    fullName: row.full_name,
    initials: row.initials || "",
  }));
  // Steward rail badge counts: fetched AFTER the fan-out and only for steward
  // role holders — the RPC is role-gated server-side, so firing it for every
  // member boot would buy nothing but a guaranteed 42501 per session.
  const stewardBadgeResult = roles.includes("steward") ? await client.rpc("get_steward_badge_counts") : null;
  const stewardBadgesUnavailable = Boolean(stewardBadgeResult
    && (softFailed(stewardBadgeResult, "Steward badges") || stewardBadgeResult.refreshFailure));
  const stewardBadges = stewardBadgesUnavailable ? null : (stewardBadgeResult?.data ?? null);
  // The catalog functions intentionally reject ordinary members, staff whose
  // current session is not MFA-assured, and callers whose standing could not
  // be resolved. Fetch only after both role and assured-standing reads
  // succeeded so member boot never speculatively trips those boundaries.
  const canReadTaskTemplates = Boolean(staffMfaStanding?.assured)
    && roles.some((role) => ["steward", "coordinator", "advisor", "admin", "vp"].includes(role));
  const [taskTemplateResult, taskTemplateReviewerResult] = canReadTaskTemplates
    ? await Promise.all([
        client.rpc("list_chapter_task_templates"),
        client.rpc("list_chapter_task_template_reviewers"),
      ])
    : [{ data: [], error: null }, { data: [], error: null }];
  const taskTemplates = softData(taskTemplateResult, "Task templates", []);
  const taskTemplateReviewerPayload = softData(taskTemplateReviewerResult, "Task template reviewers", []);
  const taskTemplatesUnavailable = Boolean(taskTemplateResult.error || taskTemplateResult.refreshFailure);
  const taskTemplateReviewersUnavailable = Boolean(taskTemplateReviewerResult.error || taskTemplateReviewerResult.refreshFailure);
  const taskTemplateReviewers = (Array.isArray(taskTemplateReviewerPayload) ? taskTemplateReviewerPayload : [])
    .map((reviewer) => ({ id: reviewer?.id, fullName: reviewer?.fullName || reviewer?.full_name || "" }))
    .filter((reviewer) => reviewer.id && reviewer.fullName);
  const rsvpByEvent = new Map(eventRsvps.map((item) => [item.event_id, item.status]));
  const checkedInEvents = new Set(eventCheckins.map((item) => item.event_id));
  const receiptByBallot = new Map(ballotReceipts.map((item) => [item.ballot_id, item.receipt_code]));
  // Closed-item retention: a closed ballot/pulse
  // stays in the plan read-only when the member participated — their receipt
  // or answer is the artifact that must survive close — or while the close is
  // recent enough that the outcome is still news. An old closed item nobody
  // acted on would just accumulate forever (nothing flips active=false at
  // close), so it drops out. Filtering HERE, before the tally fan-out, also
  // bounds get_ballot_tally to rows that will actually render instead of
  // every historically-closed ballot.
  const isClosed = (closesAt) => Boolean(closesAt) && new Date(closesAt).getTime() <= nowMs;
  const CLOSE_GRACE_MS = 14 * 86400000;
  const closedRecently = (closesAt) => isClosed(closesAt) && nowMs - new Date(closesAt).getTime() <= CLOSE_GRACE_MS;
  const answeredSurveys = new Set(responses.map((item) => item.survey_id));
  // Ballot retention unified for both close paths (20260809010000): keep a
  // ballot while its scheduled close is open or within the 14-day grace, and
  // keep a participant's ballot forever (their receipt lives nowhere else).
  // A flag-closed ballot whose closes_at is still in the future stays in the
  // window too — it was closed early and its results are the news.
  // Without the receipts we cannot say which ballots were voted on, or
  // distinguish old ballots we should retain from ones outside the window.
  const keptBallots = ballotReceiptsUnavailable ? [] : ballots.filter((item) => receiptByBallot.has(item.id) || nowMs - new Date(item.closed_at || item.closes_at).getTime() <= CLOSE_GRACE_MS);
  const keptSurveys = surveys.filter((item) => {
    const closed = item.active === false || item.campaign_state === "closed" || isClosed(item.closes_at);
    return !closed || answeredSurveys.has(item.id) || closedRecently(item.closed_at || item.closes_at);
  });
  const tallyByBallot = new Map();
  const tallies = await Promise.all(keptBallots.map((item) => client.rpc("get_ballot_tally", { p_ballot_id: item.id })));
  tallies.forEach((tallyResult) => {
    if (!tallyResult.error && tallyResult.data?.ballotId) tallyByBallot.set(tallyResult.data.ballotId, tallyResult.data);
  });
  // The officer, reason and
  // recorded result of a published removal ballot. Soft and additive: no
  // details means the ballot renders as before.
  const removalByBallot = keptBallots.length > 0
    ? (await loadOfficerRemovalDetails(client, keptBallots.map((item) => item.id))).byId
    : new Map();

  // Alliance co-signers: split the RLS-returned rows into the filer's own
  // status lists (keyed by form id) and the caller's incoming invitations. The
  // invitee can never read the grievance pre-accept, so the one-line summary +
  // filer name come from the security-definer preview RPC, one bounded call per
  // invite (co-signer counts are tiny — capped at 10 per form).
  // Rows from older test/offline fixtures omit user_id and are necessarily the
  // caller's own. Real PostgREST rows always carry it from the select above.
  const ownedFormRows = formRows.filter((row) => row.user_id == null || row.user_id === user.id);
  const ownedFormAnswers = await hydrateSealedFormAnswers(client, ownedFormRows);
  const readableCosignedForms = new Map(
    formRows.filter((row) => row.user_id != null && row.user_id !== user.id).map((row) => [row.id, row]),
  );
  const myFormIds = new Set(ownedFormRows.map((row) => row.id));
  const myEmail = (user.email || "").toLowerCase();
  const cosignersByForm = new Map();
  for (const row of cosignerRows) {
    if (!myFormIds.has(row.form_id)) continue;
    if (!cosignersByForm.has(row.form_id)) cosignersByForm.set(row.form_id, []);
    cosignersByForm.get(row.form_id).push({
      id: row.id,
      email: row.invited_email,
      status: row.status,
      invitedAt: row.invited_at,
      respondedAt: row.responded_at,
      signedAt: row.signed_at,
      signatureDigest: row.signature_digest,
    });
  }
  const myInviteRows = cosignerRows.filter((row) =>
    !myFormIds.has(row.form_id)
    && (row.cosigner_user_id === user.id || (row.invited_email || "").toLowerCase() === myEmail)
    && ["invited", "reaffirm_needed", "accepted"].includes(row.status));
  const invitePreviews = await Promise.all(
    myInviteRows.map((row) => client.rpc("cosign_invite_preview", { p_form_id: row.form_id })),
  );
  const cosignRequests = myInviteRows.map((row, index) => {
    const preview = softData(invitePreviews[index], "Co-sign invite preview", null) || {};
    const readableGrievance = row.status === "accepted" ? readableCosignedForms.get(row.form_id) : null;
    return {
      formId: row.form_id,
      status: row.status,
      summary: preview.summary || "",
      filerName: preview.filerName || "",
      // The version this preview was taken from; the accept sends it
      // back so a co-signature covers only what was shown. Null before the
      // migration, when the accept goes without it as before.
      reviewDigest: typeof preview.reviewDigest === "string" ? preview.reviewDigest : null,
      invitedAt: row.invited_at,
      grievance: readableGrievance ? {
        id: readableGrievance.id,
        templateKey: readableGrievance.template_key,
        templateVersion: readableGrievance.template_version ?? 1,
        ...formTemplateScopeField(readableGrievance),
        status: readableGrievance.status,
        answers: readableGrievance.answers || {},
        reviewNote: readableGrievance.review_note || "",
        submittedAt: readableGrievance.submitted_at,
      } : null,
      signedAt: row.signed_at,
      signatureDigest: row.signature_digest,
    };
  });
  // Both platforms consume the server aggregate; the body response is capped.
  const summaries = new Map(requireData(requests[2].summaries, "Conversation summaries")
    .map((row) => [row.conversation_id, row]));
  const readBroadcasts = new Set(receipts.map((item) => item.broadcast_id));
  const surveyResponses = new Map(responses.map((item) => [item.survey_id, item.option_id]));
  const progressByLesson = new Map(progress.map((item) => [item.lesson_id, item.completed_steps || []]));
  // The member's lesson copy in the member's language (UB-RGT-04). Spanish
  // lives in sibling columns on the same row since 20260812120000, so it no
  // longer arrives only when the row is MISSING — which is what the
  // rightsLessonFallback path below is, and why a Spanish reader used to get
  // English lesson bodies whenever the seeded rows were present, i.e. always.
  //
  // `??` per field, not `?? item` wholesale: during a rollout where the client
  // is ahead of the database the es columns are absent, and English copy the
  // member can at least act on beats a blank walkthrough. `label` is the
  // client-side join key and stays English by design — see the migration.
  //
  // The text is built for both languages and kept on the record
  // (languageSource), so the page follows the language on screen, not only the
  // saved profile language this loader reads (memberDataInLanguage).
  // A lesson keeps each language's text in columns named for it (title_es).
  // A blank or spaces-only column, or steps with no text, reads the fallback.
  const lessonTextIn = (item, language, fallback = item) => (language !== DEFAULT_LANGUAGE && isShippedLanguage(language)
    ? {
        title: lessonColumn(item[`title_${language}`], fallback.title),
        description: lessonColumn(item[`description_${language}`], fallback.description),
        steps: lessonSteps(item[`steps_${language}`], fallback.steps),
        script: lessonColumn(item[`script_${language}`], fallback.script),
      }
    : { title: item.title, description: item.description, steps: item.steps, script: item.script });
  const localizedLesson = (item) => lessonTextIn(item, lang);
  const activeCases = cases.filter((item) => item.status === "active");
  const resolvedCases = cases.filter((item) => item.status === "resolved");
  const actionDone = new Set(actions.map((item) => item.source_id).filter(Boolean));
  const organizationSurveyRead = await organizationSurveysRequest;
  const organizationSurveysUnavailable = Boolean(organizationSurveyRead?.error || organizationSurveyRead?.refreshFailure);
  const organizationSurveys = organizationSurveysUnavailable ? [] : organizationSurveysFromSnapshot(organizationSurveyRead?.data);
  const planItems = [];
  // `closed` is derived at build time with the same boundary the server guard
  // uses (closes_at <= now refuses). A kept closed row renders read-only: the
  // receipt code and quorum line must survive close — that is the whole point
  // of the receipt submit_ballot_vote issues. No selectedOption on ballots:
  // choices are stored unlinkably (20260808230000), so the receipt is the
  // only voted state a ballot item can carry, and the UI must never claim to
  // know WHICH option was picked. The meta keeps the closing moment and appends
  // the state; members search by date and the search index reads this string.
  for (const ballot of keptBallots) {
    const tally = tallyByBallot.get(ballot.id) || null;
    // Closure truth prefers the server: an explicit active=false flag or a
    // tally that shipped the per-option array (the server emits it only for
    // closed ballots, on database time) closes the item even when this
    // device's clock lags; the local closes_at check covers the tally-error
    // path. A fast local clock can still mark the item closed early — the
    // server refuses the vote either way — but it cannot conjure results the
    // server has not published (sol review of #728, finding 4).
    // Both languages stay on the item (labelEn beside label_es / labelEs);
    // planItemInLanguage picks the label, title, body, meta and action.
    const results = Array.isArray(tally?.options) ? tally.options.map((option) => ({
      ...option,
      labelEn: option.label,
    })) : null;
    const closed = ballot.active === false || Boolean(results) || isClosed(ballot.closes_at);
    // A vote staff closed early ended then, not on the date it was planned for.
    const endedAt = !closed ? null
      : ballot.closed_at && Date.parse(ballot.closed_at) < Date.parse(ballot.closes_at) ? ballot.closed_at : ballot.closes_at;
    // A voted-then-closed ballot keeps saying "Voted" — the member's own
    // state outranks the ballot's; "Closed" is for the row they never acted on.
    planItems.push(planItemInLanguage({
      id: ballot.id,
      kind: "ballot",
      languageSource: { title: ballot.title, titleEs: ballot.title_es, body: ballot.body, bodyEs: ballot.body_es, closesAt: endedAt ?? ballot.closes_at },
      closed,
      endedAt,
      closesAt: ballot.closes_at,
      chapterId: ballot.chapter_id ?? null,
      // How many options this voter may choose (1 unless an election lets them pick several).
      maxSelections: ballotMaxSelections(ballot),
      options: [...ballot.member_ballot_options].sort((a, b) => a.order_index - b.order_index).map((option) => ({
        ...option,
        labelEn: option.label,
      })),
      // Participation itself, not the truth of the stored code, decides "Voted".
      participated: receiptByBallot.has(ballot.id),
      receiptCode: receiptByBallot.get(ballot.id) || "",
      officerRemoval: removalByBallot.get(ballot.id) ?? null,
      quorum: tally
        ? { totalVotes: tally.totalVotes, quorumTarget: tally.quorumTarget }
        : null,
      // Per-option results exist only after close: get_ballot_tally emits the
      // options array the moment a vote can no longer be cast (inactive or
      // closes_at passed; 20260925030300) and never while voting is open, so
      // the server's emission IS the publication decision — no client clock
      // in the way.
      results,
    }, lang));
  }
  for (const survey of keptSurveys) {
    const closed = survey.active === false || survey.campaign_state === "closed" || isClosed(survey.closes_at);
    planItems.push(planItemInLanguage({
      id: survey.id,
      kind: "pulse",
      languageSource: { title: survey.title, titleEs: survey.title_es, body: survey.body, bodyEs: survey.body_es, closesAt: survey.closes_at },
      chapterId: survey.chapter_id ?? null,
      closed,
      // Home's next-deadline card counts down to a survey's close too.
      closesAt: survey.closes_at,
      options: [...survey.member_survey_options].sort((a, b) => a.order_index - b.order_index).map((option) => ({
        ...option,
        labelEn: option.label,
      })),
      participated: surveyResponses.has(survey.id),
      selectedOption: surveyResponses.get(survey.id) || "",
    }, lang));
  }
  // Open items stay on top; closed read-only rows sink below them. Stable
  // sort, so relative order within each group is preserved.
  planItems.sort((a, b) => Number(Boolean(a.closed)) - Number(Boolean(b.closed)));
  const featuredLesson = lessons.find((item) => item.id === "section-7" || item.id === "weingarten") || lessons[0];
  // Keep the bilingual fallback through the client-ahead-of-DB
  // rollout window too. Other legacy lesson cards can safely show their
  // English rows, but this is the script a member reads aloud to management.
  // The built-in text belongs to one lesson: another lesson's row falls back
  // to its own words, never to that lesson's script.
  const builtInLesson = featuredLesson?.id === rightsFallback(DEFAULT_LANGUAGE).id;
  const featuredTextIn = (language) => {
    if (!featuredLesson) return rightsFallback(language);
    const fallback = builtInLesson ? rightsFallback(language) : featuredLesson;
    return language !== DEFAULT_LANGUAGE && isShippedLanguage(language)
      ? lessonTextIn(featuredLesson, language, fallback)
      : lessonTextIn(featuredLesson, DEFAULT_LANGUAGE);
  };
  const featuredText = featuredTextIn(lang);
  // Fields whose wording depends on the language (labels, dates,
  // deadlines), built for both; memberDataInLanguage picks the one on screen,
  // so a demo visitor in Spanish does not read the persona's English.
  const inBothLanguages = (build, sources) => withLanguageFields(build, lang, sources);
  if (featuredLesson) {
    planItems.push(planItemInLanguage({
      id: featuredLesson.id,
      kind: "lesson",
      // The visitor's display language can differ from the saved profile.
      languageSource: {
        label: featuredLesson.label,
        description: featuredLesson.description,
        descriptionEs: featuredLesson.description_es ?? (builtInLesson ? rightsFallback("es") : featuredLesson).description,
      },
      started: Boolean(progressByLesson.get(featuredLesson.id)?.length),
    }, lang));
  }

  // This optional recount runs last, inside what remains of the route's
  // original deadline. Leave time to publish its existing degraded fallback.
  const olderChannelUnread = await loadChannelUnreadOutsideWindow(client, threadRows,
    spaceRows, spaceReadCursor, user.id, threadPostsEarlierBefore, {
      hasOlderThreads: threadWindowRows.length > MEMBER_CHAPTER_THREAD_LIMIT,
      countsAvailable: !channelsDegraded,
      blocks: channelBlocks,
      deadlineMs: channelReadBudget(),
    });
  channelsDegraded ||= olderChannelUnread.degraded;
  // Unread posts older than the loaded ones, without their words.
  const olderFacts = (threadId, posts) => {
    const loaded = new Set(posts.map((post) => post.id));
    return (olderChannelUnread.byThread.get(threadId)?.facts ?? []).filter((fact) => !loaded.has(fact.id));
  };
  const projectChannelThread = thread => {
    const posts = postsByThreadId.get(thread.id) ?? [];
    return {
      ...thread,
      unreadCount: olderChannelUnread.byThread.get(thread.id)?.count ?? channelUnreadCount(posts, spaceReadCursor(thread.space_id), user.id, { includeReplies: false }),
      latestUnreadPost: olderChannelUnread.byThread.get(thread.id)?.post ?? null,
      olderUnread: olderFacts(thread.id, posts),
      posts: [...posts].reverse().map((post) => ({ ...post, ...utilitiesFor("channel", post.id) })),
      earlierCursor: threadPostsEarlierBefore,
    };
  };
  const seededThreadIds = new Set(threadRows.map(thread => thread.id));
  return {
    recognition: {
      totalVerified: recognition.totalVerified ?? 0,
      recentVerified: recognition.recentVerified ?? 0,
      currentRung: recognition.currentRung ?? "learn",
      retiredPointsHidden: recognition.retiredPointsHidden ?? true,
    },
    recognitionCatalog: {
      rules: recognitionRuleRows.map((row) => ({
        recognitionKind: row.recognition_kind,
        label: row[`label_${lang}`] ?? row.label_en,
        description: row[`description_${lang}`] ?? row.description_en,
        weeklyCap: row.weekly_cap ?? null,
      })),
      events: recognitionEventRows.map((row) => ({
        id: row.id,
        recognitionKind: row.recognition_kind,
        sourceLabel: row.source_label,
        occurredAt: row.occurred_at,
        verifiedAt: row.verified_at,
      })),
    },
    organizationConfiguration,
    organizationCaseTypes: normalizeCaseTypeCatalog(softData(requests[85], "Organization case types", null)),
    // A failed catalog read is told apart from an organization
    // with no catalog, so intake can say its list did not load.
    organizationCaseTypesUnavailable: Boolean(requests[85]?.error),
    member: {
      id: user.id,
      email: user.email,
      firstName: profile.first_name,
      fullName: profile.full_name,
      initials: profile.initials,
      roleLine: profile.role_line,
      sinceYear: profile.member_since,
      chapterId: profile.chapter_id || "",
      organizationId: selectedOrganizationMembership?.organizationId || null,
      organizationRoles: Array.isArray(selectedOrganizationMembership?.organizationRoles)
        ? selectedOrganizationMembership.organizationRoles
        : [],
      // The same roster office filter as `roles`.
      chapterRoles: Array.isArray(selectedOrganizationMembership?.chapterRoles)
        ? offeredChapterOfficeRoles(selectedOrganizationMembership.chapterRoles, organizationConfiguration)
        : [],
      membershipStatus: selectedOrganizationMembership ? "active" : null,
      chapterName: chapterNameById.get(profile.chapter_id) || profile.chapter_id || "", chapterMemberships: memberChapterMemberships(membershipRows),
      language: lang,
      notificationPrefs: profile.notification_prefs ?? DEFAULT_NOTIFICATION_PREFS,
      shortcutKeys: Array.isArray(profile.shortcut_keys) ? profile.shortcut_keys : [],
      workWidgetOrder: Array.isArray(profile.work_widget_order) ? profile.work_widget_order : [],
      dndEnabled: profile.dnd_enabled ?? false,
      quietHoursStart: profile.quiet_hours_start || "",
      quietHoursEnd: profile.quiet_hours_end || "",
      // Empty means the person's group's zone, never New York in its place.
      quietHoursTimezone: profile.quiet_hours_timezone || null,
      urgentNotificationsEnabled: profile.urgent_notifications_enabled ?? true,
      notificationCount: notifications.filter((item) => !item.read_at).length,
    },
    notifications,
    weekly: { done: actions.length, goal: null, streakDays: 0 },
    weekDays: deriveWeekDays(actions, new Date(queryNowMs)),
    ballotReceiptsUnavailable,
    stepDeadlinesUnavailable,
    // There is no points economy. get_member_rewards_summary is still the one
    // source of the "actions this year" count My Reports and the Work numbers
    // widget show, so only that count crosses into the snapshot. Null (not 0)
    // when the server does not supply it, so no screen claims "0 actions".
    rewardsUnavailable,
    rewards: {
      actionsYtd: rewards.actionsYtd ?? null,
    },
    chapterStanding,
    stewardBadges,
    stewardBadgesUnavailable,
    reportPreferences,
    reportPreferencesUnavailable,
    reportCard,
    reportCardUnavailable,
    weeklyQuestions: weeklyQuestions.map((question) => ({
      id: question.id,
      body: question.body,
      options: Array.isArray(question.options) ? question.options : [],
      editorialState: question.editorialState || "submitted",
      submittedByMe: Boolean(question.submittedByMe),
      boostedByMe: Boolean(question.boostedByMe),
      promotedByMe: Boolean(question.promotedByMe),
      promotionAvailable: Boolean(question.promotionAvailable),
      priority: Boolean(question.priority),
      score: Number(question.score) || 0,
      createdAt: question.createdAt,
    })),
    peerContact: peerContactPayload && typeof peerContactPayload === "object"
      ? peerContactPayload
      : { available: false, unavailable: peerContactUnavailable, canRequest: false, code: "", incoming: [], outgoing: [], conversations: [] },
    planItems,
    organizationSurveys,
    organizationSurveysUnavailable,
    chapterStewards,
    // A failed roster read is not "no steward" (stewardPresence), and
    // neither is a route-first load that did not plan the roster read: the
    // session loader answers that with { data: null, error: null }, while the
    // RPC itself always returns an array.
    chapterStewardsLoaded: !requests[80]?.error && Array.isArray(requests[80]?.data),
    // Only the read's own error. A read the route did not plan is
    // not loaded either, but nothing failed, so Home keeps its usual line.
    chapterStewardsFailed: Boolean(requests[80]?.error),
    // The organization's chapters as RLS lets this member read them
    // (chapters_select_all: every chapter of their own organization). The
    // alternate shell's chapter directory and All updates chapter filter
    // read it; null when the read failed, so neither claims "no chapters".
    chapterDirectory: requests[27].error ? null : chapterRows.map((item) => ({ id: item.id, name: item.name })),
    conversations: conversations.map((item) => {
      const threadMessages = messages.filter((message) => message.conversation_id === item.id);
      const latest = threadMessages.at(-1);
      const latestPreview = projectMessagePreview(latest);
      const summary = summaries.get(item.id);
      const unread = summary?.unread_count ?? 0;
      const hasOlderMessages = olderConversations.has(item.id);
      // The old view counts removed incoming rows. Correct a complete local
      // thread without discarding the server count for a truncated history.
      const hasRemovedMessages = threadMessages.some(isRedactedMessage);
      const authoredPreview = summary?.latest_message || latestPreview.preview;
      const senderKey = item.title === "Chapter steward" ? "inbox.chapterSteward" : null;
      const previewKey = authoredPreview ? null : latestPreview.noticeKey || "data.startConversation";
      const dateKey = latest || (hasOlderMessages && item.updated_at) ? null : "data.now";
      return {
        id: item.id,
        // member_conversations is the steward-only member boundary. Keep its
        // role provenance separate from the mutable/localized display title.
        counterpartRole: "steward",
        updatedAt: item.updated_at,
        // Null for every thread opened outside a steward card, including every
        // row minted before the column existed. selectStewardConversation reads
        // it so a per-steward Contact control cannot land in another steward's
        // thread; null keeps the canonical-thread rule for the unscoped case.
        stewardUserId: item.steward_user_id ?? null,
        // The union it was opened in (null on older rows) and when,
        // which say whose Stewards read it (memberUnions.js).
        organizationId: item.organization_id ?? null,
        createdAt: item.created_at ?? null,
        initials: item.initials,
        ...inBothLanguages((language) => ({
          sender: senderKey ? translate(language, senderKey) : item.title,
          // Only the system notice is copy in two
          // languages. Authored message text is never kept in languageFields,
          // so a confirmed removal's tombstone cannot leave it behind there.
          ...(previewKey ? { preview: translate(language, previewKey) } : {}),
          // A thread the window left with none of its rows dates from its own row.
          dateLabel: dateKey ? translate(language, dateKey) : dateLabel(latest ? latest.created_at : item.updated_at, language),
        }), { keys: { sender: senderKey, ...(previewKey ? { preview: previewKey } : {}), dateLabel: dateKey } }),
        ...(authoredPreview ? { preview: authoredPreview } : {}),
        // The notice stands for this latest message (null: none). Once the
        // thread has another latest message (an optimistic reply, even one
        // whose text matches the notice), memberDataInLanguage leaves the
        // preview alone.
        previewLanguageAnchor: latest?.id ?? null,
        unread: !hasOlderMessages && hasRemovedMessages ? Math.min(unread, directUnreadCount(threadMessages)) : unread,
        messages: threadMessages.map((message) => ({
          ...message,
          reactions: messageReactionRows.filter((reaction) => reaction.private_message_id === message.id),
          saved: savedMessageRows.some((saved) => saved.private_message_id === message.id),
          reminder: messageReminderRows.find((reminder) => reminder.private_message_id === message.id && reminder.status === "pending") || null,
          resource: (() => {
            const link = messageResourceRows.find((resource) => resource.message_id === message.id);
            if (!link) return null;
            const document = documentRows.find((entry) => entry.id === link.document_id);
            return document ? { id: link.id, documentId: link.document_id, title: document.title, documentType: document.document_type } : null;
          })(),
        })),
        scheduled: scheduledMessageRows.filter((scheduled) => scheduled.conversation_id === item.id && scheduled.status === "pending"),
        // Set only on a conversation that may have lost older rows.
        earlierCursor: hasOlderMessages ? messagesEarlierBefore : null,
      };
    }),
    broadcasts: broadcasts.map((item) => {
      const senderKey = item.sender === "Union officers" ? "inbox.unionOfficers" : null;
      const parts = noticeSenderParts(item.sender);
      return {
        id: item.id,
        ...inBothLanguages((language) => ({ sender: parts ? localizedLabelParts(parts, language) : senderKey ? translate(language, senderKey) : item.sender }),
          parts ? { parts: { sender: parts } } : { keys: { sender: senderKey } }),
        title: item.title,
        body: item.body,
        publishedAt: item.published_at,
        // Rows minted before the locale column (and the demo fixtures) are
        // English content, so "en" is the honest default, not a guess.
        locale: item.locale || "en",
        // Quarantined pre-MI1 rows carry no audience. They are not readable
        // through RLS either, so null here means "unknown", never "everyone".
        audience: item.audience_scope || null,
        unread: !readBroadcasts.has(item.id),
      };
    }),
    metrics: {
      casesHandled: cases.length,
      tasksDone: actions.length,
      openCases: activeCases.length,
      resolvedCases: resolvedCases.length,
      caseTypes: [...new Set(cases.map((item) => item.case_type))].map((label) => ({ label, value: cases.filter((item) => item.case_type === label).length })),
      weeks: [0, 0, 0, 0, Math.min(cases.length, 1), 0, 0, 0, 0, 0, 0, 0],
    },
    // ulpDeadline (ISO date or null) and retaliationFlagged (boolean) are the
    // pinned case-summary fields lane L4 ranks on.
    cases: withNextDeadlines(mergeCaseUlpSummary(cases, caseUlpSummary), stepDeadlineRows).map((item) => ({
      id: item.id,
      ...(caseUlpUnavailable || item.ulpUnavailable ? { ulpUnavailable: true } : {}),
      ulpSourceUnavailable: item.ulpSourceUnavailable,
      ulpDeadline: item.ulpDeadline,
      retaliationFlagged: item.retaliationFlagged,
      stewardNotified: item.stewardNotified,
      ulpWarningDays: item.ulpWarningDays,
      ulpCriticalDays: item.ulpCriticalDays,
      ulpSource: item.ulpSource,
      safetyFiling: item.safetyFiling,
      ...(item.safetyReferralNeeded === true ? { safetyReferralNeeded: true } : {}),
      ...(item.ulpTimeZone ? { ulpTimeZone: item.ulpTimeZone } : {}),
      ...(item.safetyTimeZone ? { safetyTimeZone: item.safetyTimeZone } : {}),
      reference: item.reference,
      title: item.title,
      ...inBothLanguages((language) => ({ deadline: deadlineLabel(item.deadline, language) }),
        item.deadline ? undefined : { keys: { deadline: "date.notSet" } }),
      deadlineValue: item.deadline || "",
      nextDeadline: item.nextDeadline,
      nextDeadlineCandidates: item.nextDeadlineCandidates,
      ...(stepDeadlinesUnavailable && item.status === "active" ? { stepDeadlinesUnread: true } : {}),
      timeZone: item.time_zone ?? null,
      type: item.case_type,
      articles: item.articles,
      step: item.step,
      status: item.status,
      updatedAt: item.updated_at ?? null,
      overdue: isOverdue(item),
      // Server-stamped display names (assign_member_case): a member cannot
      // read other profiles, so the names ride on the row or nowhere.
      stewardName: item.steward_name || "",
      coordinatorName: item.coordinator_name || "",
      // Same assignee pair the coordinator loader ships (no ids are readable
      // from this shape), so the demo hat's queue facet keys the same way.
      assigneeName: item.steward_name || item.coordinator_name || "",
      updates: caseUpdates.filter((update) => update.case_id === item.id),
      files: caseFileRows.filter((file) => file.caseId === item.id),
    })),
    rights: bundledRightsAvailable ? {
      selected: featuredLesson?.label || rightsFallback(lang).label,
      lessons: lessons.map((item) => item.label),
      lessonRecords: lessons.map((item) => ({
        id: item.id,
        label: item.label,
        ...localizedLesson(item),
        languageSource: perLanguage((code) => lessonTextIn(item, code)),
        completedSteps: progressByLesson.get(item.id) || [],
      })),
      eyebrow: translate(lang, "data.rightsEyebrow", { lesson: featuredLesson?.label || rightsFallback(lang).label }),
      // In the member's language, not in English. This is the sentence they
      // say out loud to a manager; a missing table row must not change which
      // language the product speaks at that moment. Since UB-RGT-04 the
      // PRESENT row speaks it too — this stayed the last-resort branch.
      title: featuredText.title,
      description: featuredText.description,
      steps: featuredText.steps,
      script: featuredText.script,
      languageSource: { label: featuredLesson?.label || rightsFallback(lang).label, ...perLanguage(featuredTextIn) },
    } : unavailableBundledRights(),
    guideThreads: guideThreads.map((thread) => ({
      ...thread,
      messages: guideMessages.filter((message) => message.thread_id === thread.id),
    })),
    stewardRequests,
    actionKeys: [...actionDone],
    roles,
    // "Could not read who this member is" is a different fact from "this
    // member holds no roles" — the staff route gate branches on it.
    rolesUnknown,
    // The same for the organization: a null organizationId after this read
    // failed does not say that the person belongs to none.
    membershipUnknown: membershipRolesUnknown,
    // Null pre-migration. `blocked` is the only field the shell acts on; the
    // rest let Settings say WHICH of the three conditions is unmet instead of
    // "something about two-step sign-in".
    staffMfa: staffMfaStanding === null ? null : {
      required: Boolean(staffMfaStanding.requireStaffMfa),
      holdsStaffRole: Boolean(staffMfaStanding.holdsStaffRole),
      enrolled: Boolean(staffMfaStanding.enrolled),
      blocked: staffMfaBlocked,
      // The roles the policy is currently withholding. Named so Settings can
      // say what will come back, and so nothing downstream has to reconstruct
      // it from a `roles` array this loader has already emptied.
      suspendedRoles: staffMfaBlocked ? grantedRoles : [],
    },
    eventsUnavailable,
    events: eventRows.map((item) => ({
      id: item.id,
      title: item.title,
      startsAt: item.starts_at,
      ...eventModelFields(item),
      ...inBothLanguages((language) => eventModelLabels({ ...eventModelFields(item), startsAt: item.starts_at }, language)),
      location: item.location,
      summary: item.summary,
      checkInOffered: item.check_in_offered === true,
      rsvpOpen: item.rsvp_open !== false,
      cancelledAt: item.cancelled_at ?? null,
      cancelledReason: item.cancelled_reason ?? null,
      chapterId: item.chapter_id,
      chapterName: chapterNameById.get(item.chapter_id) || item.chapter_id || "",
      isPublic: Boolean(item.is_public),
      isPublicAcrossAgencies: Boolean(item.is_public_across_agencies),
      rsvpStatus: rsvpByEvent.get(item.id) || null,
      checkedIn: checkedInEvents.has(item.id),
      isPast: eventIsPast({ ...eventModelFields(item), startsAt: item.starts_at }, nowMs),
      timingStatus: eventTimingStatus({ ...eventModelFields(item), startsAt: item.starts_at }, nowMs),
    })),
    workload: {
      ...memberWorkloadPage(workloadRows, lang),
      stats: workloadStats,
      reminders: workloadReminders,
      categories: workloadCategories,
      configuration: softData(requests[83], "Workload configuration", null),
    },
    // Each template carries both languages (languageSource), so the
    // Forms page follows the language on screen (memberDataInLanguage), not
    // only the saved profile language.
    formTemplates: withBothLanguages((language) => resolveFormTemplates(currentFormTemplateRows(templateRows).filter((row) => row.active), language, { loaded: !requests[28].error }), lang),
    // Every version (resolved to the member's language) for pinned-version
    // rendering; [] means "fall back to the static template by key".
    formTemplateVersions: withBothLanguages((language) => templateRows.map((row) => templateFromDbRow(row, language)), lang),
    kbArticles: publishedKnowledge,
    tasks: chapterTaskRows
      .map(chapterTaskFromRow)
      .map((task) => withTaskAssignees(task, mappedTaskAssignments, mappedTaskAssignees)),
    taskTemplates: Array.isArray(taskTemplates) ? taskTemplates : [],
    taskTemplatesUnavailable,
    taskTemplateReviewers,
    taskTemplateReviewersUnavailable,
    taskTemplateDetails: taskTemplateDetailRows.map(taskTemplateDetailsFromRow),
    taskAssignees: mappedTaskAssignees,
    intakeOwners,
    taskAssignments: mappedTaskAssignments,
    taskMessages: mappedTaskMessages,
    savedMessages,
    messageReminders: messagingReminders,
    channelReminders,
    taskDependencies: taskDependencyRows.map(chapterTaskDependencyFromRow),
    workstreams: workstreamRows.map((row) => ({ id: row.id, name: row.name })),
    taskSubtasks: taskSubtaskRows.map(chapterTaskSubtaskFromRow),
    taskWatches: taskWatchRows.map(chapterTaskWatchFromRow),
    taskComments: taskCommentRows.map(chapterTaskCommentFromRow),
    taskCommentsUnavailable,
    taskCommentsTruncated,
    taskAttachments: taskAttachmentRows.map(chapterTaskAttachmentFromRow),
    taskActivity: taskActivityRows.map(chapterTaskActivityFromRow),
    taskFiles: taskFileRows.map(chapterTaskFileFromRow),
    product: {
      channelsDegraded,
      channelSpacesRead,
      // The people the reader blocked; null while none is known.
      channelBlocks,
      // Their list was asked for, could not be read, and the whole of it is not known from before.
      channelBlocksUnknown,
      spaces: spaceRows.map((space) => ({
        ...space,
        readAt: spaceReadCursor(space.id) ?? null,
        threads: threadRows
          .filter((thread) => thread.space_id === space.id)
          .map(projectChannelThread),
      })),
      // Messages' unread source is independent of Organize's newest-200 list.
      channelUnreadThreads: olderChannelUnread.threadsRead ? olderChannelUnread.threads : null,
      unreadThreads: olderChannelUnread.threads.filter(thread => !seededThreadIds.has(thread.id)
        && olderChannelUnread.byThread.get(thread.id)?.count > 0).map(projectChannelThread),
      chapterThreadLimit: MEMBER_CHAPTER_THREAD_LIMIT,
      // The threads this visit's window shows, when older ones exist,
      // so Organize can page the rest as the phone reads them. null while
      // every thread fits.
      chapterThreadWindow: threadWindowRows.length > MEMBER_CHAPTER_THREAD_LIMIT
        ? threadRows.map(({ id, created_at: createdAt }) => ({ id, created_at: createdAt }))
        : null,
      intake: intakeRows,
      intakeUnavailable: Boolean(requests[38].error),
      intakePending: Boolean(requests[38].pending),
      documents: documentRows,
      chapterDocumentLimit: MEMBER_CHAPTER_DOCUMENT_LIMIT,
      records: recordRows,
      handshakes: handshakeRows,
      governance: governanceRows,
      governanceUnavailable: Boolean(requests[42].error || requests[42].refreshFailure),
      partnerOrgs: partnerOrgRows,
      compassKnowledge: chapterKnowledge,
    },
    forms: ownedFormRows.map((r) => ({
      id: r.id,
      unitId: r.settings_scope?.unitId ?? null,
      unitName: r.settings_scope?.unitName ?? null,
      unitPinned: Boolean(r.settings_scope?.chapterId),
      templateKey: r.template_key,
      templateVersion: r.template_version ?? 1,
      ...formTemplateScopeField(r),
      status: r.status,
      ...ownedFormAnswers(r),
      // The write an ordinary form's answers were read at: the
      // revision its next save names. Sealed forms are ordered by dataVersion.
      ...(!SEALED_FORM_TEMPLATE_KEYS.has(r.template_key) && Number.isSafeInteger(r.revision) ? { revision: r.revision } : {}),
      step: r.step,
      reviewNote: r.review_note || "",
      submittedAt: r.submitted_at,
      filerSignedAt: r.filer_signed_at,
      filerSignatureDigest: r.filer_signature_digest,
      contentDigest: r.content_digest,
      artifactDigest: r.artifact_digest,
      artifactApprovedAt: r.artifact_approved_at,
      artifactApprovedBy: r.artifact_approved_by,
      cosigners: cosignersByForm.get(r.id) || [],
      files: formFileRows.filter((file) => file.form_id === r.id).map((file) => ({
        ...memberFormFileFromRow(file), ...(SEALED_FORM_TEMPLATE_KEYS.has(r.template_key) ? { sealed: true } : {}),
      })),
      ...(formFilesUnavailable ? { filesUnavailable: true } : {}),
    })),
    formsTruncated,
    cosignRequests,
    // Retain the owning clock supplied by the saved-appointment reader.
    appointments: appointmentRows,
  };
}

// Unwrap a required PostgREST/RPC result: the label prefixes the thrown message
// so a toast says which call failed. Every non-degrading call goes through this
// — hand-rolled `if (result.error) throw` blocks drift (wrong label, a `return`
// that forgets `.data`) and hide which sites are deliberately fail-soft.
//
// That drift was not hypothetical: two push-subscription calls below had already
// hand-rolled their own throw, so a fix applied only to this helper and
// requireData would have left them discarding the code with every helper test
// green. tests/member-api-errors.test.js now reads src/ and fails on any throw
// that interpolates an error message without going through MemberApiError.
// Tooling ledger 386: an RPC answered with a bare HTTP 404 and no PostgREST
// code is a function this deployment does not have yet, the same answer as
// PGRST202, so it carries that code and reads as the service-busy sentence
// rather than the driver's text.
function errorWithMissingFunctionCode(result) {
  const error = result.error;
  return result.status === 404 && (error.code == null || error.code === "") ? { ...error, code: "PGRST202" } : error;
}

async function expectWrite(result, label) {
  if (result.error) {
    const failure = new MemberApiError(label, errorWithMissingFunctionCode(result));
    // A gateway's 502 or 504 says nothing about the write; outbox.js reads it.
    // With a code that proves a refusal the server itself answered, and it stands.
    if (result.status >= 500 && !provesRefusal(failure.code)) failure.status = result.status;
    throw failure;
  }
  return result.data;
}

// These RPCs send or schedule one message in one transaction. Only the
// database's own 500 response proves that transaction was rolled back.
// A gateway timeout or a soft deadline can leave the send running.
async function expectMessageWrite(result, label) {
  const { error, status } = result;
  if (status === 500 && error && result.data == null) {
    if (["54000", "55000", "55006", "55P03"].includes(error.code)
      || (error.code === "57014" && error.message === "canceling statement due to statement timeout")) {
      throw new MessageWriteRefusal(label, error);
    }
  }
  return expectWrite(result, label);
}

function chapterTaskWriteFields(fields) {
  const keyMap = {
    title: "title",
    description: "description",
    status: "status",
    priority: "priority",
    taskType: "task_type",
    workstream: "workstream",
    assigneeId: "assignee_id",
    startDate: "start_date",
    dueDate: "due_date",
    progress: "progress",
    blocked: "blocked",
    milestone: "milestone",
    orderIndex: "order_index",
  };
  const row = {};
  for (const [clientKey, dbKey] of Object.entries(keyMap)) {
    if (Object.hasOwn(fields, clientKey)) {
      row[dbKey] = clientKey === "assigneeId" ? (fields[clientKey] || null) : fields[clientKey];
    }
  }
  return row;
}

// Task rows are written only
// through journalled RPCs, so a practice action can always be undone.
export async function createChapterTask(client, fields) {
  const rows = await expectWrite(
    await client.rpc("create_chapter_task", { p_fields: chapterTaskWriteFields(fields) }),
    "Create task",
  );
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row) throw new Error("Create task: no row returned");
  return chapterTaskFromRow(row);
}

// An
// existing General task becomes a specialized type, with that template's
// fields, in one server-checked write.
export async function convertChapterTaskToTemplate(client, conversion) {
  const data = await expectWrite(
    await client.rpc("convert_chapter_task_to_template", {
      p_task_id: conversion.taskId,
      p_template_key: conversion.templateKey,
      p_fields: conversion.fields || {},
    }),
    "Change task type",
  );
  return {
    task: chapterTaskFromRow(data.task),
    details: taskTemplateDetailsFromRow(data.details),
  };
}

export async function createChapterTaskFromTemplate(client, fields) {
  const args = {
    p_template_key: fields.templateKey,
    p_title: fields.title.trim(),
    p_workstream: fields.workstream,
    p_fields: fields.fields || {},
  };
  const data = await expectWrite(
    Object.hasOwn(fields, "unitId")
      ? await client.rpc("create_unit_task_from_template", { ...args, p_unit: fields.unitId, p_actor: fields.actorId, p_chapter: fields.chapterId, p_organization: fields.organizationId })
      : await client.rpc("create_chapter_task_from_template", args),
    "Create task from template",
  );
  return {
    task: chapterTaskFromRow(data.task),
    details: taskTemplateDetailsFromRow(data.details),
  };
}

export async function updateChapterTaskTemplateDetails(client, fields) {
  const data = await expectWrite(
    await client.rpc("update_chapter_task_template_details", {
      p_task_id: fields.taskId,
      p_fields: fields.fields || {},
      p_next_flow_step: fields.nextFlowStep || null,
      p_apply_recommended_status: Boolean(fields.applyRecommendedStatus),
    }),
    "Update task template",
  );
  return {
    task: chapterTaskFromRow(data.task),
    details: taskTemplateDetailsFromRow(data.details),
  };
}

export const CHAPTER_TASK_SOURCE_KINDS = Object.freeze([
  "message", "broadcast", "notification", "survey", "case",
]);

export async function createChapterTaskFromSource(client, sourceKind, sourceId) {
  const kind = String(sourceKind ?? "").trim().toLowerCase();
  const id = String(sourceId ?? "").trim();
  if (!CHAPTER_TASK_SOURCE_KINDS.includes(kind)) throw new Error("Unsupported task source");
  if (!id) throw new Error("Task source is required");
  const data = await expectWrite(
    await client.rpc("create_chapter_task_from_source", {
      p_source_kind: kind,
      p_source_id: id,
    }),
    "Create task from source",
  );
  return {
    task: chapterTaskFromRow(data.task),
    attachment: data.attachment ? chapterTaskAttachmentFromRow(data.attachment) : null,
    created: Boolean(data.created),
  };
}

// Source shortcuts can name tasks outside the board's first page or Done
// window. Resolve that exact row through the ordinary RLS boundary before
// opening it; cached attachment metadata is not permission to read a task.
// A missing or deleted row carries code task_unavailable, so every
// opener tells the person the task is gone instead of "try again".
const taskUnavailable = () => Object.assign(new Error('Task unavailable'), { code: 'task_unavailable' });
export async function loadAuthorizedChapterTask(client, taskId) {
  if (!taskId) throw taskUnavailable();
  const { data, error } = await readTaskSettings((columns) => client.from('chapter_tasks').select(columns)
    .eq('id', taskId).is('deleted_at', null).maybeSingle());
  if (error) throw error;
  if (!data) throw taskUnavailable();
  return chapterTaskFromRow(data);
}

export async function updateChapterTask(client, taskId, fields, expectedUpdatedAt = null) {
  const contentWrite = Object.hasOwn(fields, "title") || Object.hasOwn(fields, "description");
  if (contentWrite) {
    const unsupported = Object.keys(fields).filter((key) => !["title", "description"].includes(key));
    if (unsupported.length) throw new Error("Content updates must be committed separately");
    const rows = await expectWrite(
      await client.rpc("update_chapter_task_content", {
        p_task_id: taskId,
        p_expected_updated_at: expectedUpdatedAt,
        p_title: Object.hasOwn(fields, "title") ? fields.title : null,
        p_description: Object.hasOwn(fields, "description") ? fields.description : null,
      }),
      "Update task content",
    );
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row) throw new Error("Update task content: no row returned");
    return chapterTaskFromRow(row);
  }
  const rows = await expectWrite(
    await client.rpc("update_chapter_task_fields", {
      p_task_id: taskId,
      p_fields: chapterTaskWriteFields(fields),
      p_expected_updated_at: expectedUpdatedAt,
    }),
    "Update task",
  );
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row) throw new Error("Update task: no row returned");
  return chapterTaskFromRow(row);
}

export async function moveChapterTask(client, taskId, target, expectedUpdatedAt = null) {
  const rows = await expectWrite(
    await client.rpc("move_chapter_task", {
      p_task_id: taskId,
      p_workstream: target.workstream,
      p_status: target.status,
      p_before_id: target.beforeId || null,
      p_expected_updated_at: expectedUpdatedAt,
    }),
    "Move task",
  );
  return (Array.isArray(rows) ? rows : [rows]).filter(Boolean).map(chapterTaskFromRow);
}

// Delete is SOFT and definer-owned (20260727050000 series): the client's
// DELETE grant on chapter_tasks is revoked, the RPC stamps deleted_at/by and
// notifies the other participant, and the 90-day purge is the only cascade.
// restore_chapter_task is the Undo the soft delete exists to make possible.
export async function softDeleteChapterTask(client, taskId) {
  return expectWrite(await client.rpc("soft_delete_chapter_task", { p_task_id: taskId }), "Delete task");
}

export async function restoreChapterTask(client, taskId) {
  return expectWrite(await client.rpc("restore_chapter_task", { p_task_id: taskId }), "Restore task");
}

export async function archiveChapterTask(client, taskId) {
  return expectWrite(await client.rpc("soft_delete_chapter_task", { p_task_id: taskId }), "Archive task");
}

export async function listArchivedChapterTasks(client, cursor) {
  const { data, error } = await client.rpc("list_archived_chapter_tasks", {
    p_before: cursor?.archived_at ?? null,
    p_before_id: cursor?.id ?? null,
  });
  if (error) throw error;
  const tasks = (data ?? []).slice(0, 50);
  return { tasks, nextCursor: data?.length > 50 ? tasks.at(-1) : null };
}

export async function listArchivedChapterTaskParts(client, taskId, cursor) {
  const { data, error } = await client.rpc("list_archived_chapter_task_parts", {
    p_task_id: taskId,
    p_before: cursor?.archived_at ?? null,
    p_before_id: cursor?.id ?? null,
  });
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("Missing archived task items");
  const tasks = data.slice(0, 50).map((part) => ({ ...part, title: part.label }));
  return { tasks, nextCursor: data.length > 50 ? tasks.at(-1) : null };
}

export async function restoreChapterTaskPart(client, taskId, kind, partId) {
  const row = await expectWrite(await client.rpc("restore_chapter_task_part", {
    p_task_id: taskId,
    p_kind: kind,
    p_part_id: partId,
  }), "Restore task item");
  if (row?.id !== partId) throw new Error("Task item restoration was not confirmed");
  switch (kind) {
    case "link": return chapterTaskAttachmentFromRow(row);
    case "dependency": return chapterTaskDependencyFromRow(row);
    case "subtask": return chapterTaskSubtaskFromRow(row);
    case "file": return chapterTaskFileFromRow(row);
    default: throw new Error("Unknown task item type");
  }
}

export async function addChapterTaskComment(client, taskId, body, mentionIds = []) {
  const data = await expectWrite(
    await client.rpc("add_chapter_task_comment", {
      p_task_id: taskId,
      p_body: body.trim(),
      p_mention_ids: mentionIds,
    }),
    "Add task comment",
  );
  return chapterTaskCommentFromRow(data);
}

export async function addChapterTaskAttachment(client, taskId, label, recordUrl) {
  const data = await expectWrite(
    await client.rpc("add_chapter_task_attachment", {
      p_task_id: taskId,
      p_label: label.trim(),
      p_record_url: recordUrl.trim(),
    }),
    "Add authorized record",
  );
  return chapterTaskAttachmentFromRow(data);
}

export async function removeChapterTaskAttachment(client, attachmentId) {
  return expectWrite(
    await client.rpc("remove_chapter_task_attachment", { p_attachment_id: attachmentId }),
    "Remove authorized record",
  );
}

// ---------------------------------------------------------------------------
// Private file uploads: begin → upload → inspect → confirm.
//
// `register_*` set `confirmed_at = now()` at registration, so a web upload
// became visible the instant the row existed — before anything had looked at
// the bytes. The two-phase RPCs mint the row invisible (`confirmed_at` null)
// and only `confirm_*` reveals it, which is where the inspection verdict has
// to sit. The ordering below is the whole point of this module:
//
//   nothing is ever confirmed except on an explicit `clean` verdict.
//
// A refusal aborts the pending row so the service reconciler removes the
// bytes; anything ambiguous — a scanner outage, a quota refusal, a lost
// response — leaves the row unconfirmed and invisible rather than guessing.
// The client never deletes bytes itself and never sends a path, a digest or a
// verdict: it sends `{kind, fileId}` and reads what the server decides.

// Stable refusal tokens select a message in the member's language.
const PRIVATE_FILE_DETAIL = Object.freeze({
  rejected: "private_file_rejected",
  "pending-check": "private_file_pending_check",
  "rate-limited": "private_file_rate_limited",
  stale: "private_file_stale",
  unavailable: "private_file_unavailable",
  "opening-refused": "private_file_opening_refused",
  "opening-unionless": "private_file_opening_unionless",
  "opening-unrecorded": "private_file_opening_unrecorded",
});

// A quota refusal is a decision about this actor, not about these bytes: it is
// worth its own sentence so the member reads the real ceiling instead of
// "try again", which they already did.
function ambiguousCode(error) {
  return error instanceof PrivateFileError && error.code === "rate-limited"
    ? "rate-limited"
    : "pending-check";
}

function privateFileFailure(label, code, cause) {
  const error = new MemberApiError(label, {
    message: cause?.message || "The file check could not be completed.",
    code: cause?.code ?? null,
    details: PRIVATE_FILE_DETAIL[code] ?? PRIVATE_FILE_DETAIL.unavailable,
  });
  // The machine-readable half the views branch on: `rejected` is permanent and
  // offers no retry, `stale` offers a re-check, everything else is a plain
  // failure the member may retry by repeating the action.
  error.privateFileCode = code;
  return error;
}

function notifyPhase(onPhase, phase) {
  // A view's state update must never be able to fail an upload that already
  // put bytes in Storage.
  try { onPhase?.(phase); } catch { /* the caller's UI, not our transaction */ }
}

async function abortPendingUpload(client, rpc, fileId) {
  // PostgREST builders are PromiseLike, not Promises — .catch does not exist
  // on them; only await converts. The abort's own failure is swallowed because
  // the surfaced failure must stay the reason the upload was refused, and the
  // pending row stays cleanup-eligible either way.
  try {
    const result = await client.rpc(rpc, { p_file_id: fileId });
    return !result?.error && result?.data?.id === fileId
      && (result.data.deleted === true || result.data.absent === true);
  } catch { return false; }
}

// A LOST CONFIRMATION IS NOT A FAILED ONE.
//
// `confirm_*_file_upload` sets `confirmed_at = coalesce(confirmed_at, now())`
// and returns the row, so calling it twice for the same file id is the same
// attachment, never a second one. That matters because the transaction can
// commit and its HTTP response still be lost: reporting "nothing was attached"
// then leaves a live, visible row behind and invites the member to upload a
// duplicate. The native path already reconciles this way
// (reconcileAuthorizedAttachmentUpload in apps/mobile/src/services/
// attachments.ts); web now does too, by re-asking for the EXACT file id.
//
// The re-ask is bounded to one, and only for an ambiguous outcome. A refusal
// the server actually decided — the row is gone, or the bytes were never
// found — is final and is surfaced as it stands. Nothing here relaxes the
// contract: the row is confirmed only because the server said so and named
// this file id.
function confirmationIsDecided(error) {
  const code = String(error?.code ?? "");
  const message = String(error?.message ?? "").toLowerCase();
  if (code === "42501") return true;
  return code === "22023"
    && (message.includes("uploaded file was not found")
      || message.includes("file unavailable")
      || message.includes("file inspection required"));
}

function bindUploadSignal(request, scope) {
  // The session-bound client may still be resolving auth when the scope is
  // retired. Carry the signal through to the actual Supabase request.
  return scope?.signal && typeof request.abortSignal === "function" ? request.abortSignal(scope.signal) : request;
}

async function confirmUploadedFile(client, spec, fileId, scope) {
  let failure = null;
  let failureIsDecided = false;
  // THE DECIDED ANSWER IS THE ONE THE MEMBER READS.
  //
  // An ambiguous first attempt — a dropped response, a statement timeout —
  // says nothing about why the upload did not attach. If the retry then comes
  // back with a refusal the server actually decided ("uploaded file was not
  // found", 42501 "file inspection required"), keeping the earlier transport
  // error would show a generic failure in place of the real reason. So the
  // first failure is held only as the fallback and a decided one replaces it;
  // a second ambiguous failure changes nothing.
  function record(error, decided) {
    if (failure && !(decided && !failureIsDecided)) return;
    failure = new MemberApiError(spec.label, error ?? {});
    failureIsDecided = decided;
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (scope?.assertUploadScopeCurrent) await scope.assertUploadScopeCurrent({ afterUpload: true });
    scope?.assertScopeCurrent();
    let result;
    try {
      result = await bindUploadSignal(client.rpc(spec.confirmRpc, { p_file_id: fileId, ...spec.confirmScope }), scope);
    } catch (transportError) {
      scope?.assertScopeCurrent();
      // The response never arrived; the statement may well have committed.
      record(transportError, false);
      continue;
    }
    scope?.assertScopeCurrent();
    if (!result?.error) {
      const row = result.data;
      const id = row?.id ?? row?.fileId;
      // A 2xx that does not name this file is not this confirmation.
      if (id === fileId) return row;
      record({ message: "confirmation did not name this file" }, false);
      continue;
    }
    const decided = confirmationIsDecided(result.error);
    record(result.error, decided);
    if (decided) break;
  }
  throw failure;
}

// Retry capabilities are bound to the exact client and record. After the
// bytes arrive they only inspect/confirm; an unacknowledged form registration
// can recover its original upload target with the same operation key.
const privateUploadRetries = new WeakMap();

function retryRegisteredUpload(retry, client, kind, recordId, onPhase, scope) {
  const bound = privateUploadRetries.get(retry);
  if (!bound || bound.client !== client || bound.kind !== kind || bound.recordId !== recordId) {
    throw new MemberApiError("Attach file", { message: "Upload retry does not belong to this record." });
  }
  return retry(onPhase, scope);
}

async function uploadInspectConfirm(client, spec, file, onPhase, scope) {
  // Local validation runs AFTER any HEIC conversion and BEFORE the begin RPC:
  // a format or size refusal here has touched no network, minted no row, and
  // spent none of the caller's hourly inspection quota. The content
  // inspection below stays authoritative over the bytes themselves.
  const prepared = validatePrivateUploadFile(await normalizeUploadFile(file, { onPhase }));
  const fileId = mintClientUuid(spec.label, "upload");
  if (scope?.assertUploadScopeCurrent) await scope.assertUploadScopeCurrent();
  scope?.assertScopeCurrent();
  let beginResult;
  try {
    beginResult = await bindUploadSignal(client.rpc(spec.beginRpc, spec.beginArgs(fileId, prepared)), scope);
  } finally {
    scope?.assertScopeCurrent();
  }
  const begun = await expectWrite(beginResult, spec.label).catch((error) => {
    throw Object.assign(error, { status: beginResult?.status });
  });
  scope?.assertScopeCurrent();
  const row = spec.fromRow(begun);

  const inspectAndConfirm = async (onPhase, currentScope) => {
    notifyPhase(onPhase, "checking");
    currentScope?.assertScopeCurrent();
    try {
      await requestPrivateFileInspection(client, spec.kind, fileId, { signal: currentScope?.signal });
    } catch (error) {
      currentScope?.assertScopeCurrent();
      if (error instanceof PrivateFileError && error.code === "rejected") {
        // A decision about these bytes. Abort while the row is still pending —
        // after confirmation the only lawful route is the removal tombstone.
        await abortPendingUpload(client, spec.abortRpc, fileId);
        currentScope?.assertScopeCurrent();
        notifyPhase(onPhase, "rejected");
        throw privateFileFailure(spec.label, "rejected", error);
      }
      // Ambiguous. The bytes may well be fine, so they are not destroyed; the
      // row simply stays invisible until an inspection says otherwise.
      const code = ambiguousCode(error);
      notifyPhase(onPhase, code);
      throw privateFileFailure(spec.label, code, error);
    }

    notifyPhase(onPhase, "confirming");
    const confirmed = await confirmUploadedFile(client, spec, fileId, currentScope);
    notifyPhase(onPhase, "done");
    // `confirmedAt` rides alongside the shared row shape rather than inside it:
    // the list mappers are used by reads that predate two-phase upload, and a
    // surface that shows "pending" needs the timestamp only on this path.
    return {
      ...spec.fromRow(confirmed),
      confirmedAt: confirmed?.confirmedAt ?? confirmed?.confirmed_at ?? null,
    };
  };
  const reconcile = async (onPhase, currentScope) => {
    try {
      return await inspectAndConfirm(onPhase, currentScope);
    } catch (error) {
      // A failed live lookup can interrupt confirmation even after it commits.
      // Keep this file id for the first and later retries while the scope holds.
      currentScope?.assertScopeCurrent();
      if (error?.privateFileCode !== "rejected") error.retryUpload = reconcile;
      throw error;
    }
  };
  privateUploadRetries.set(reconcile, { client, kind: spec.kind, recordId: spec.recordId });
  notifyPhase(onPhase, "uploading");
  // contentType is the server's declared MIME, never the browser's guess: the
  // inspector compares the stored object's metadata against the row the RPC
  // minted, and a guess that disagrees is a self-inflicted refusal.
  let upload;
  try {
    upload = spec.kind === "case"
      ? await uploadSensitiveCaseFile(client, fileId, prepared, "", scope).catch((cause) => ({
        error: isStepUpRequired(cause) ? cause : { message: "Encrypted upload unavailable. Try again." },
      }))
      : await client.storage.from(row.bucketId).upload(row.objectName, prepared, {
        contentType: row.mimeType,
        upsert: false,
      });
  } catch (cause) {
    scope?.assertScopeCurrent();
    const error = new MemberApiError(spec.label, cause);
    error.retryUpload = reconcile;
    throw error;
  }
  scope?.assertScopeCurrent();
  if (upload.error) {
    const absent = await abortPendingUpload(client, spec.abortRpc, fileId);
    scope?.assertScopeCurrent();
    const error = spec.kind === "case" && isStepUpRequired(upload.error) ? upload.error : new MemberApiError(spec.label, upload.error);
    if (!absent) error.retryUpload = reconcile;
    throw error;
  }

  return reconcile(onPhase, scope);
}

async function privateFileBlob(client, fileRow, label) {
  try {
    return await downloadPrivateFileBlob(client, {
      bucketId: fileRow?.bucketId,
      objectName: fileRow?.objectName,
    });
  } catch (error) {
    // Storage answering 4xx for a caller who is otherwise authorized is the
    // quarantine policy saying the clean verdict aged out or was superseded.
    // That is recoverable by one re-inspection, and saying so is the whole
    // difference between "re-check this file" and an unexplained failure.
    const stale = error instanceof PrivateFileError && error.staleVerdict;
    throw privateFileFailure(label, stale ? "stale" : "unavailable", error);
  }
}

/**
 * Ask for a fresh inspection of a file whose verdict expired.
 *
 * Takes a feature row id and a kind — never a bucket, an object name or a
 * digest. An already-current verdict short-circuits server-side without
 * spending the caller's hourly quota.
 */
export async function recheckPrivateFile(client, kind, fileId) {
  try {
    await requestPrivateFileInspection(client, kind, fileId, { retryUnavailable: false });
    return { fileId, status: "clean" };
  } catch (error) {
    const rejected = error instanceof PrivateFileError && error.code === "rejected";
    throw privateFileFailure("Check file", rejected ? "rejected" : ambiguousCode(error), error);
  }
}

export async function addChapterTaskFile(client, taskId, file, { onPhase, retryUpload } = {}) {
  if (typeof retryUpload === "function") return retryRegisteredUpload(retryUpload, client, "task", taskId, onPhase);
  return uploadInspectConfirm(client, {
    kind: "task",
    recordId: taskId,
    label: "Attach file",
    beginRpc: "begin_chapter_task_file_upload",
    beginArgs: (fileId, prepared) => ({
      p_file_id: fileId,
      p_task_id: taskId,
      p_filename: prepared.name,
      p_mime_type: prepared.type,
      p_size_bytes: prepared.size,
    }),
    confirmRpc: "confirm_chapter_task_file_upload",
    abortRpc: "abort_chapter_task_file_upload",
    fromRow: chapterTaskFileFromRow,
  }, file, onPhase);
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// One minting rule for both client-minted ids: the removal tombstone's replay
// key and the upload's file id. Both must be a real random UUID — a fallback
// counter would make a removal replay ambiguous and let two uploads collide on
// one storage path.
function mintClientUuid(label, purpose) {
  const id = globalThis.crypto?.randomUUID?.();
  if (!UUID_PATTERN.test(id || "")) {
    throw new MemberApiError(label, { message: `secure ${purpose} id unavailable` });
  }
  return id;
}

function mintFileRemovalId(label) {
  return mintClientUuid(label, "removal");
}

function exactFileRemovalReceipt(value, fileRow, removalId) {
  return value && typeof value === "object" && !Array.isArray(value)
    && value.id === fileRow.id
    && (value.removalId ?? value.removal_id) === removalId
    && (value.deleted === true || value.absent === true);
}

function exactFileRemovalRequest(value, fileRow, removalId) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const requestedAt = value.removalRequestedAt ?? value.removal_requested_at;
  return value.id === fileRow.id
    && (value.bucketId ?? value.bucket_id) === fileRow.bucketId
    && (value.objectName ?? value.object_name) === fileRow.objectName
    && (value.removalId ?? value.removal_id) === removalId
    && typeof requestedAt === "string"
    && Number.isFinite(Date.parse(requestedAt));
}

async function replayFileRemovalRpc(client, rpc, args, label, validate) {
  let lastError = { message: "server did not confirm the exact removal checkpoint" };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await client.rpc(rpc, args);
      if (result.error) {
        lastError = result.error;
        continue;
      }
      if (validate(result.data)) return result.data;
      lastError = { message: "server did not confirm the exact removal checkpoint" };
    } catch (error) {
      lastError = error instanceof Error ? { message: error.message } : { message: "removal response unavailable" };
    }
  }
  throw new MemberApiError(label, lastError);
}

async function removeFileWithTombstone(client, fileRow, kind) {
  const isCase = kind === "case";
  const label = isCase ? "Remove case file" : "Remove file";
  const requestRpc = isCase ? "request_member_case_file_removal" : "request_chapter_task_file_removal";
  const removalId = mintFileRemovalId(label);
  const args = { p_file_id: fileRow.id, p_removal_id: removalId };

  // The exact request is the durable completion point for the authenticated
  // client: it immediately hides the row and byte. The service-role
  // reconciler alone performs physical Storage deletion and row retirement.
  return replayFileRemovalRpc(client, requestRpc, args, label, (value) => (
    exactFileRemovalReceipt(value, fileRow, removalId)
    || exactFileRemovalRequest(value, fileRow, removalId)
  ));
}

export async function removeChapterTaskFile(client, fileRow) {
  return removeFileWithTombstone(client, fileRow, "task");
}

// Bytes come back through the caller's own JWT, so Storage re-evaluates the
// restrictive quarantine policy on every single read. A signed URL cannot do
// that: it is one decision honoured for its whole lifetime, which is exactly
// what a later quarantine has to be able to revoke.
export async function chapterTaskFileBlob(client, fileRow) {
  return privateFileBlob(client, fileRow, "Open file");
}

export async function addMemberCaseFile(client, caseId, file, { onPhase, retryUpload, isScopeCurrent, signal, assertUploadScopeCurrent, expectedChapterId } = {}) {
  const scope = (isScopeCurrent || signal || assertUploadScopeCurrent) ? { signal, assertUploadScopeCurrent, assertScopeCurrent() {
    signal?.throwIfAborted();
    if (isScopeCurrent && !isScopeCurrent()) throw new DOMException("Case upload scope changed", "AbortError");
  } } : undefined;
  scope?.assertScopeCurrent();
  if (typeof retryUpload === "function") return retryRegisteredUpload(retryUpload, client, "case", caseId, onPhase, scope);
  // The retry closure retains the reservation's expectation, even if the
  // caller's chapter changes before inspection completes.
  // Asked before the reservation, so begin and confirm are each sent once.
  const confirmScope = expectedChapterId === undefined || await scopedIntakeInstalled(client) === false
    ? {} : { p_expected_chapter_id: expectedChapterId };
  scope?.assertScopeCurrent();
  return uploadInspectConfirm(client, {
    kind: "case",
    confirmScope,
    recordId: caseId,
    label: "Attach case file",
    beginRpc: "begin_member_case_file_upload",
    beginArgs: (fileId, prepared) => ({
      ...confirmScope,
      p_file_id: fileId,
      p_case_id: caseId,
      p_filename: prepared.name,
      p_mime_type: prepared.type,
      p_size_bytes: prepared.size,
    }),
    confirmRpc: "confirm_member_case_file_upload",
    abortRpc: "abort_member_case_file_upload",
    fromRow: memberCaseFileFromRow,
  }, file, onPhase, scope);
}

export async function removeMemberCaseFile(client, fileRow) {
  return removeFileWithTombstone(client, fileRow, "case");
}

// A removed case or form file is archived, not deleted (a database
// without the archive still deletes it; its reply carries no archived flag).
export function fileRemovalArchived(receipt) {
  return receipt?.archived === true;
}

// One page of a case's or form's archived files: names and sizes only. A
// reply of any other shape is an unavailable list, never an empty one.
function archivedFilePage(data, label) {
  if (!data || typeof data !== "object" || !Array.isArray(data.files)) {
    throw new MemberApiError(label, { message: "archived files unavailable" });
  }
  const files = data.files.map((row) => ({
    id: row.id,
    caseId: row.caseId ?? null,
    formId: row.formId ?? null,
    filename: row.filename,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    archivedAt: row.archivedAt,
    deletionRequestedAt: row.deletionRequestedAt ?? null,
  }));
  const cursor = data.nextCursor;
  return { files, nextCursor: cursor?.before && cursor?.id ? { before: cursor.before, id: cursor.id } : null };
}

export async function listArchivedMemberCaseFiles(client, caseId, cursor = null) {
  return archivedFilePage(await expectWrite(await client.rpc("list_archived_member_case_files", {
    p_case_id: caseId, p_before: cursor?.before ?? null, p_before_id: cursor?.id ?? null,
  }), "Archived case files"), "Archived case files");
}

export async function restoreMemberCaseFile(client, file) {
  const row = await expectWrite(await client.rpc("restore_member_case_file", { p_file_id: file.id }), "Restore case file");
  if (row?.restored !== true || row.id !== file.id) {
    throw new MemberApiError("Restore case file", { message: "restore was not confirmed" });
  }
  return memberCaseFileFromRow(row);
}

export async function listArchivedMemberFormFiles(client, formId, cursor = null) {
  return archivedFilePage(await expectWrite(await client.rpc("list_archived_member_form_files", {
    p_form_id: formId, p_before: cursor?.before ?? null, p_before_id: cursor?.id ?? null,
  }), "Archived form files"), "Archived form files");
}

export async function restoreMemberFormFile(client, file) {
  const row = await expectWrite(await client.rpc("restore_member_form_file", { p_file_id: file.id }), "Restore form file");
  if (row?.restored !== true || row.id !== file.id) {
    throw new MemberApiError("Restore form file", { message: "restore was not confirmed" });
  }
  return memberFormFileFromRow(row);
}

// Delete for good, through the files route (request, delete the
// bytes, finalize). Only a confirmed receipt counts; a failure keeps the file
// archived on the server's side and can be tried again.
export async function deleteArchivedMemberFormFile(client, file) {
  let receipt;
  try {
    receipt = await deleteArchivedSensitiveFormFile(client, file.id);
  } catch (cause) {
    if (isStepUpRequired(cause)) throw cause;
    const message = cause?.message || "form-file-deletion-unavailable";
    // A recorded but unfinished deletion carries its own code.
    throw new MemberApiError("Delete archived form file", { message, code: message === "form-file-deletion-pending" ? "deletion-pending" : undefined });
  }
  if (receipt?.id !== file.id || receipt?.deleted !== true) {
    throw new MemberApiError("Delete archived form file", { message: "deletion was not confirmed" });
  }
  return receipt;
}

export async function memberCaseFileBlob(client, fileRow) {
  try { return await downloadSensitiveCaseFile(client, fileRow.id); }
  catch (error) {
    if (isStepUpRequired(error)) throw error;
    throw privateFileFailure("Open case file", error?.staleVerdict ? "stale" : "unavailable", error);
  }
}

// The same file for a staff desk: the member's access history gets its entry
// first, and without it the file is not fetched. A case of the
// reader's own (`ownerId`) needs none.
export async function staffCaseFileBlob(client, fileRow, ownerId = null) {
  if (await belongsToReader(client, ownerId)) return memberCaseFileBlob(client, fileRow);
  try { await recordMemberFileOpening(client, "case_file", fileRow.id); }
  catch (error) {
    if (isStepUpRequired(error)) throw error;
    throw privateFileFailure("Open case file", `opening-${error.reason}`, error);
  }
  return memberCaseFileBlob(client, fileRow);
}

// All-time numbers without an all-time read: one staff-only RPC returning one
// JSON row of aggregates. Called by the Report view on demand — NEVER from
// loadMemberApp; the whole point is that reporting never joins the boot path.
export async function loadChapterTaskReport(client, from = null, to = null) {
  return expectWrite(await client.rpc("chapter_task_report", { p_from: from, p_to: to }), "Load report");
}

export async function saveMyReportPreferences(client, config) {
  return expectWrite(await client.rpc("save_my_report_preferences", { p_config: config }), "Report preferences");
}

// Case-list views are private presentation preferences. The RPCs derive both
// the user and active organization from the authenticated session; callers
// never send an identity or tenancy field that could be confused with access.
export async function listMemberSavedViews(client, plane) {
  return expectWrite(await client.rpc("list_member_saved_views", { p_plane: plane }), "Saved views");
}

export async function saveMemberSavedView(client, { id = null, plane, name, definition, isDefault = false }) {
  return expectWrite(await client.rpc("save_member_saved_view", {
    p_id: id, p_plane: plane, p_name: name, p_definition: definition, p_is_default: isDefault,
  }), "Save view");
}

export async function deleteMemberSavedView(client, id) {
  return expectWrite(await client.rpc("delete_member_saved_view", { p_id: id }), "Archive saved view");
}

export async function listArchivedMemberSavedViews(client, plane) {
  return expectWrite(await client.rpc("list_archived_member_saved_views", { p_plane: plane }), "Archived views");
}

export async function restoreMemberSavedView(client, id) {
  return expectWrite(await client.rpc("restore_member_saved_view", { p_id: id }), "Restore saved view");
}

// The board's own two reads, in the SAME shape the boot path uses — the
// windowed chapter_tasks select and the chapter's workstream vocabulary.
// Called when the realtime channel reaches SUBSCRIBED: rows changed between
// the boot snapshot and that moment are in neither source, and re-running the
// whole loadMemberApp for two tables would be disproportionate.
//
// Soft-degrading like every additive read above, but per PART and to null
// rather than []: an empty array here reads as "this chapter has no tasks" and
// would blank a board that is merely offline for one request. null means "keep
// what you have", and the caller merges only the parts that arrived.
export async function loadChapterTaskBoard(client) {
  const floor = taskWindowFloor();
  const [taskResult, workstreamResult, dependencyResult, subtaskResult, watchResult, assignmentResult] = await Promise.all([
    readTaskSettings((columns) => client.from("chapter_tasks").select(columns).or(`status.neq.done,done_at.gte.${floor}`).order("status", { ascending: false }).order("order_index").order("created_at").limit(500)),
    client.from("chapter_workstreams").select("id,name").order("name"),
    client.rpc("list_chapter_task_dependencies", { p_limit: CHAPTER_TASK_DEPENDENCY_LIMIT }),
    client.from("chapter_task_subtasks").select(CHAPTER_TASK_SUBTASK_COLUMNS).order("created_at").limit(4000),
    client.from("chapter_task_watchers").select("task_id").limit(500),
    client.from("chapter_task_assignments").select(CHAPTER_TASK_ASSIGNMENT_COLUMNS).order("position").limit(6000),
  ]);
  const taskRows = softData(taskResult, "Chapter task board", null);
  const workstreamRows = softData(workstreamResult, "Chapter workstreams", null);
  const subtaskRows = softData(subtaskResult, "Task subtasks", null);
  const watchRows = softData(watchResult, "Task watches", null);
  const dependencyRows = softData(dependencyResult, "Task dependencies", null);
  const assignmentRows = softData(assignmentResult, "Task assignments", null);
  const assignments = assignmentRows ? assignmentRows.map(chapterTaskAssignmentFromRow) : null;
  return {
    tasks: taskRows ? taskRows.map(chapterTaskFromRow).map((task) => withTaskAssignees(task, assignments || [])) : null,
    workstreams: workstreamRows ? workstreamRows.map((row) => ({ id: row.id, name: row.name })) : null,
    taskDependencies: dependencyRows ? dependencyRows.map(chapterTaskDependencyFromRow) : null,
    taskSubtasks: subtaskRows ? subtaskRows.map(chapterTaskSubtaskFromRow) : null,
    taskWatches: watchRows ? watchRows.map(chapterTaskWatchFromRow) : null,
    taskAssignments: assignments,
  };
}

// Close only the two gaps owned by the member notification channel. The
// channel subscribes before the initial snapshot necessarily settles, so rows
// committed between that snapshot and SUBSCRIBED need one reconciliation.
// Re-running the complete member projection here doubles authenticated boot
// traffic and can erase unrelated route/overlay state.
export async function loadMemberRealtimeGap(client, userId, { queryNowMs = Date.now() } = {}) {
  const floor = taskWindowFloor(queryNowMs);
  const [notificationResult, taskMessageResult] = await Promise.all([
    client.from("member_notifications").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(200),
    client.from("chapter_task_messages").select(CHAPTER_TASK_MESSAGE_COLUMNS).gte("created_at", floor).order("created_at").limit(1000),
  ]);
  const notificationRows = softData(notificationResult, "Notification reconciliation", null);
  const taskMessageRows = softData(taskMessageResult, "Task-message reconciliation", null);
  return {
    notifications: notificationRows,
    taskMessages: taskMessageRows?.map(chapterTaskMessageFromRow) ?? null,
  };
}

export async function setChapterTaskAssignees(client, taskId, assigneeIds) {
  return expectWrite(
    await client.rpc("set_chapter_task_assignees", {
      p_task_id: taskId,
      p_assignee_ids: [...new Set((assigneeIds || []).filter(Boolean))],
    }),
    "Set task assignees",
  );
}

// A chapter created after the July 28 seed has no workstream, and every task
// must name one.
// The server adds "General" only when the caller's chapter has none, and
// answers with the chapter's list either way.
export async function ensureChapterDefaultWorkstream(client) {
  const rows = await expectWrite(await client.rpc("ensure_chapter_default_workstream"), "Prepare workstreams");
  return (Array.isArray(rows) ? rows : []).map((row) => ({ id: row.id, name: row.name }));
}

export async function insertChapterWorkstream(client, chapterId, name) {
  // chapter_id is in the insert column grant and NOT stamped server-side for
  // this table, so the caller supplies their own chapter explicitly.
  return expectWrite(
    await client.from("chapter_workstreams").insert({ chapter_id: chapterId, name: name.trim() }).select("id,name").single(),
    "Add workstream",
  );
}

export async function renameChapterWorkstream(client, workstreamId, name) {
  // 23505 here is NOT an error to surface: the panel turns it into the merge
  // offer, which is the one moment someone has proven they want the merge.
  return expectWrite(
    await client.rpc("rename_chapter_workstream", { p_workstream_id: workstreamId, p_name: name.trim() }),
    "Rename workstream",
  );
}

export async function previewChapterWorkstreamMerge(client, sourceId, targetId) {
  return expectWrite(
    await client.rpc("preview_chapter_workstream_merge", { p_source_id: sourceId, p_target_id: targetId }),
    "Preview merge",
  );
}

export async function mergeChapterWorkstreams(client, sourceId, targetId, expectedMoving = null) {
  // expectedMoving is the preview's movingTasks, passed back as optimistic
  // concurrency: the server raises 40001 if the chapter changed under the
  // dialog, and the dialog re-reads rather than silently widening the merge.
  return expectWrite(
    await client.rpc("merge_chapter_workstreams", { p_source_id: sourceId, p_target_id: targetId, p_expected_moving: expectedMoving }),
    "Merge workstreams",
  );
}

export async function archiveEmptyChapterWorkstream(client, workstreamId) {
  return expectWrite(await client.rpc("archive_empty_chapter_workstream", { p_id: workstreamId }), "Archive workstream");
}

export async function listArchivedChapterWorkstreams(client, after = null) {
  return expectWrite(await client.rpc("list_archived_chapter_workstreams", {
    p_after_name: after?.name ?? null,
    p_after_id: after?.id ?? null,
  }), "Load archived workstreams");
}

export async function restoreChapterWorkstream(client, workstreamId) {
  return expectWrite(await client.rpc("restore_chapter_workstream", { p_id: workstreamId }), "Restore workstream");
}

// Edges retain their endpoints and identity through archive and restore. The
// trigger owns chapter scope, endpoint liveness and the cycle check; the
// client sends only the edge itself. 22023 comes back for a cycle-closing or
// cross-chapter edge, 23505 for a duplicate — the modal maps both to copy.
// edges, subtask links and
// watches are written through journalled RPCs, so a practice change can be
// undone. A scoped archive answers { id }, including a replay.
const firstRow = (rows) => (Array.isArray(rows) ? rows[0] : rows);

export async function createChapterTaskDependency(client, taskId, dependsOnId) {
  const data = await expectWrite(
    await client.rpc("add_chapter_task_dependency", { p_task_id: taskId, p_depends_on_id: dependsOnId }),
    "Add dependency",
  );
  return chapterTaskDependencyFromRow(firstRow(data));
}

export async function deleteChapterTaskDependency(client, dependencyId) {
  return expectWrite(
    await client.rpc("remove_chapter_task_dependency", { p_dependency_id: dependencyId }),
    "Remove dependency",
  );
}

// With the composer's operation key the send reaches the keyed
// send_chapter_task_message (20261203123439), which returns the first message
// when a retry after a lost answer carries the same key.
export async function sendChapterTaskMessage(client, taskId, body, operationKey = null) {
  return expectWrite(
    await client.rpc("send_chapter_task_message", operationKey
      ? { p_task_id: taskId, p_body: body, p_operation_id: operationKey }
      : { p_task_id: taskId, p_body: body }),
    "Send task message",
  );
}
export async function createChapterTaskSubtask(client, parentTaskId, subtaskId) {
  const data = await expectWrite(
    await client.rpc("add_chapter_task_subtask", { p_parent_task_id: parentTaskId, p_subtask_id: subtaskId }),
    "Add subtask",
  );
  return chapterTaskSubtaskFromRow(firstRow(data));
}

export async function deleteChapterTaskSubtask(client, subtaskLinkId) {
  return expectWrite(
    await client.rpc("remove_chapter_task_subtask", { p_subtask_link_id: subtaskLinkId }),
    "Remove subtask",
  );
}

export async function watchChapterTask(client, taskId) {
  const data = await expectWrite(
    await client.rpc("watch_chapter_task", { p_task_id: taskId }),
    "Watch task",
  );
  return chapterTaskWatchFromRow(data);
}

export async function unwatchChapterTask(client, taskId) {
  return expectWrite(
    await client.rpc("unwatch_chapter_task", { p_task_id: taskId }),
    "Unwatch task",
  );
}


// `sent` names what a stored row must hold to be this send. The people mentioned
// are left out: the database keeps only those who may read the channel.
function insertRowOnce(client, table, row, rowId, sent) {
  return insertOnce(rowId,
    (id) => client.from(table).insert(id ? { id, ...row } : row).select("*").single(),
    (id) => client.from(table).select("*").eq("id", id).maybeSingle(),
    sent);
}

// A Spanish name or description is sent only when one was typed, so the
// insert keeps its earlier shape otherwise (bilingualContent.js).
// A channel's name is taken once in its chapter, so one sent again after a lost
// answer is refused for its own name. againBy is the person sending it again:
// their channel with exactly these fields is then the first one.
export async function createChapterSpace(client, fields, againBy = null) {
  const row = {
    name: fields.name.trim(),
    description: fields.description.trim(),
    visibility: fields.visibility,
  };
  const nameEs = spanishValue(fields.nameEs);
  const descriptionEs = spanishValue(fields.descriptionEs);
  if (nameEs) row.name_es = nameEs;
  if (descriptionEs) row.description_es = descriptionEs;
  const result = await client.from("chapter_spaces").insert(row).select("*").single();
  if (againBy && result.error?.code === "23505") {
    const first = await client.from("chapter_spaces").select("*")
      .eq("name", row.name).eq("description", row.description).eq("visibility", row.visibility).eq("created_by", againBy)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    // Other Spanish words make it another channel: an older one of the same name.
    const same = first.data && spanishValue(first.data.name_es) === nameEs && spanishValue(first.data.description_es) === descriptionEs;
    if (same || first.error) return expectWrite(first, "Create space");
  }
  return expectWrite(result, "Create space");
}

// A Spanish edit (bilingualContent.js spanishSpaceEdit) rides in the same
// call, so the space and its Spanish version save together or not at all;
// an empty string clears it. Without one the call keeps its earlier shape
// and the server keeps the Spanish version as it is.
// The stored row, read just before an edit is saved. Null when it is no
// longer there for this person, a space made private to others included.
export async function readChapterSpace(client, id) {
  const { data, error } = await client.from("chapter_spaces")
    .select("name,description,name_es,description_es,visibility,archived_at,updated_at").eq("id", id).maybeSingle();
  if (error) throw new MemberApiError("Read space", error);
  return data ?? null;
}

export async function readChapterDocument(client, id) {
  const { data, error } = await client.from("chapter_documents")
    .select("title,document_type,summary,body,visibility,status,updated_at").eq("id", id).maybeSingle();
  if (error) throw new MemberApiError("Read document", error);
  return data ?? null;
}

export async function updateChapterSpaceContent(client, id, fields, archive = false) {
  const args = { p_id: id, p_name: fields.name.trim(), p_description: fields.description.trim(), p_visibility: fields.visibility, p_archive: archive };
  if (!archive && carriesSpanishEdit(fields)) {
    args.p_name_es = spanishValue(fields.nameEs) ?? "";
    args.p_description_es = spanishValue(fields.descriptionEs) ?? "";
  }
  return expectWrite(await sendExpecting((sent) => client.rpc("update_chapter_space_content", sent), args, seenIn(fields.seen, ["name", "description", "name_es", "description_es", "visibility", "archived_at"])), "Update space");
}

export async function listChapterSpaceMembers(client, spaceId) {
  return expectWrite(await client.rpc("list_chapter_space_members", { p_space_id: spaceId }), "Space members");
}

export async function searchChapterSpaceMembers(client, spaceId, query) {
  return expectWrite(await client.rpc("search_chapter_space_members", { p_space_id: spaceId, p_query: query.trim(), p_limit: 20 }), "Search space members");
}

export async function setChapterSpaceMember(client, spaceId, userId, add) {
  return expectWrite(await client.rpc("set_chapter_space_member", { p_space_id: spaceId, p_user_id: userId, p_add: add }), "Update space member");
}

// rowId names the new topic, and the new post below, so sending again after a
// lost answer finds the first one (keyedInsert.js), which is authorId's own.
export async function createChapterThread(client, fields, rowId = null, authorId = null) {
  return expectWrite(await insertRowOnce(client, "chapter_threads", {
    space_id: fields.spaceId,
    title: fields.title.trim(),
    kind: fields.kind,
  }, rowId, { space_id: fields.spaceId, title: fields.title.trim(), created_by: authorId }), "Create thread");
}

// mentionIds: people picked in the composer. The database keeps only those who
// can read the channel (and none while the organization's mentions switch is
// off), so the list is a request, not an authority. An empty list is omitted
// so the insert stays the same shape as before mentions existed.
// bodyEs: the post's optional Spanish version, sent only when one was typed;
// like the body it can never change afterwards.
export async function sendChapterThreadPost(client, threadId, body, mentionIds = [], bodyEs = null, rowId = null, authorId = null) {
  const row = { thread_id: threadId, body: body.trim() };
  if (Array.isArray(mentionIds) && mentionIds.length > 0) row.mentioned_user_ids = mentionIds;
  const spanish = spanishValue(bodyEs);
  if (spanish) row.body_es = spanish;
  return expectWrite(await insertRowOnce(client, "chapter_thread_posts", row, rowId, { thread_id: threadId, body: row.body, author_id: authorId }), "Send thread reply");
}

// A new row saved through its function, which answers the same save
// under the same key with the first row. Until the database knows the function,
// and without a key, it is the plain insert.
// `send` makes the call, so its name stands where the RPC drift guard reads it.
async function saveNewUnderKey(client, send, table, row, args, operationKey, columns = "*") {
  if (operationKey) {
    const result = await send({ ...args, p_operation_id: operationKey });
    if (!isUnknownCall(result)) return result;
    return withoutItsKey(await client.from(table).insert(row).select(columns).single());
  }
  return client.from(table).insert(row).select(columns).single();
}
const asArgs = (row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [`p_${name}`, value]));

export async function createMemberIntake(client, fields, operationKey = null) {
  const row = { category: fields.category, title: fields.title.trim(), details: fields.details.trim() };
  return expectWrite(await saveNewUnderKey(client, (args) => client.rpc("send_member_intake_report", args), "member_intake_reports", row, asArgs(row), operationKey, INTAKE_REPORT_COLUMNS), "Create intake");
}

export async function triageMemberIntake(client, reportId, fields) {
  return expectWrite(await client.rpc("triage_member_intake_report", {
    p_report_id: reportId,
    p_status: fields.status,
    p_assigned_to: fields.assignedTo || null,
  }), "Triage intake");
}

export async function convertMemberIntake(client, reportId, target, spaceId = null) {
  return expectWrite(await client.rpc("convert_member_intake_report", {
    p_report_id: reportId,
    p_target: target,
    p_space_id: spaceId || null,
  }), "Convert intake");
}

export async function createChapterDocument(client, fields, operationKey = null) {
  const row = {
    title: fields.title.trim(),
    document_type: fields.documentType,
    summary: fields.summary.trim(),
    body: fields.body.trim(),
    visibility: fields.visibility,
    // The form names no status. Left out, the function would count as unknown.
    status: fields.status ?? "draft",
  };
  return expectWrite(await saveNewUnderKey(client, (args) => client.rpc("add_chapter_document", args), "chapter_documents",
    { ...row, published_at: fields.status === "published" ? new Date().toISOString() : null }, asArgs(row), operationKey), "Save document");
}

export async function updateChapterDocumentContent(client, id, fields, action = "save") {
  const { seen } = fields;
  if (fields.repeated) return expectWrite(await client.from("chapter_documents").select("*").eq("id", id).maybeSingle(), "Update document");
  return expectWrite(await sendExpecting((sent) => client.rpc("update_chapter_document_content", sent), {
    p_id: id,
    p_title: fields.title.trim(),
    p_document_type: fields.documentType,
    p_summary: fields.summary.trim(),
    p_body: fields.body.trim(),
    p_visibility: fields.visibility,
    p_action: action,
  }, seen && { title: seen.title, document_type: seen.documentType, summary: seen.summary, body: seen.body, visibility: seen.visibility, status: seen.status }), "Update document");
}

// An archived document returns as a draft at the version the staff
// member saw; the server publishes nothing and adds no version.
export async function restoreChapterDocument(client, id, expectedVersion) {
  return expectWrite(await client.rpc("restore_chapter_document", {
    p_id: id,
    p_expected_version: expectedVersion,
  }), "Restore document");
}

export async function saveChapterKnowledgeArticle(client, fields) {
  const data = await expectWrite(await sendExpecting((sent) => client.rpc("save_chapter_kb_article", sent), {
    p_article_id: fields.articleId || null,
    p_kind: fields.kind,
    p_title: fields.title.trim(),
    p_article_ref: fields.articleRef.trim(),
    p_body: fields.body.trim(),
    p_keywords: (fields.keywords || []).map((keyword) => keyword.trim()).filter(Boolean),
    p_status: fields.status,
    p_confirm_verified: Boolean(fields.confirmVerified),
    p_chapter_id: fields.chapterId || null,
  }, fields.seenVersion ? { version: fields.seenVersion } : null), "Save Guide source");
  return chapterKnowledgeFromRow(data);
}

export async function retireChapterKnowledgeArticle(client, articleId, chapterId = null) {
  const data = await expectWrite(
    await client.rpc("retire_chapter_kb_article", {
      p_article_id: articleId,
      p_chapter_id: chapterId || null,
    }),
    "Retire Guide source",
  );
  return chapterKnowledgeFromRow(data);
}

export async function createChapterRecord(client, fields) {
  return expectWrite(await client.from("chapter_records").insert({
    record_type: fields.recordType,
    title: fields.title.trim(),
    body: fields.body.trim(),
    occurred_at: fields.occurredAt,
  }).select("*").single(), "Save record");
}

export async function readChapterRecord(client, id) {
  const { data, error } = await client.from("chapter_records")
    .select("record_type,title,body,occurred_at,archived_at").eq("id", id).maybeSingle();
  if (error) throw new MemberApiError("Read record", error);
  return data ?? null;
}

export async function updateChapterRecordContent(client, id, fields, archive = false) {
  return expectWrite(await client.rpc("update_chapter_record_content", { p_id: id, p_record_type: fields.recordType, p_title: fields.title.trim(), p_body: fields.body.trim(), p_occurred_at: fields.occurredAt, p_archive: archive }), "Update record");
}

export async function createChapterHandshake(client, fields) {
  return expectWrite(await client.rpc("request_chapter_handshake", {
    p_partner_org_id: fields.partnerOrgId,
    p_title: fields.title.trim(),
    p_purpose: fields.purpose.trim(),
    p_data_scope: fields.dataScope,
    p_idempotency_key: crypto.randomUUID(),
  }), "Request handshake");
}

export async function updateChapterHandshakeStatus(client, id, status, extras = {}) {
  const next = String(status || "").trim();
  if (next === "requested") {
    throw new Error("Draft handshake requests must use createChapterHandshake");
  }
  const idempotencyKey = extras.idempotencyKey || crypto.randomUUID();
  if (next === "accepted" || next === "declined") {
    return expectWrite(await client.rpc("respond_chapter_handshake", {
      p_handshake_id: id,
      p_decision: next === "accepted" ? "accept" : "decline",
      p_idempotency_key: idempotencyKey,
    }), "Update handshake");
  }
  if (next === "active") {
    return expectWrite(await client.rpc("countersign_chapter_handshake", {
      p_handshake_id: id,
      p_idempotency_key: idempotencyKey,
    }), "Update handshake");
  }
  if (next === "closed") {
    return expectWrite(await client.rpc("close_chapter_handshake", {
      p_handshake_id: id,
      p_idempotency_key: idempotencyKey,
    }), "Update handshake");
  }
  throw new Error("Unknown handshake status");
}

export async function createGovernanceRequest(client, fields, operationKey = null) {
  const row = { request_type: fields.requestType, details: fields.details.trim() };
  return expectWrite(await saveNewUnderKey(client, (args) => client.rpc("submit_chapter_governance_request", args), "chapter_governance_requests", row, asArgs(row), operationKey), "Submit data request");
}

export async function generateMemberDataExport(client) {
  return openSealedExportForms(client, await expectWrite(await client.rpc("get_member_data_export"), "Data export"));
}

// The SQL
// export keeps only a sealed FMLA form's marker. The member's own answers are
// opened by /api/sensitive-content (caller JWT, own forms, current
// organization) and placed in the download, never stored. A form the API
// could not open, or one saved again after the SQL snapshot (its envelope's
// dataVersion differs from the marker's), is marked unavailable, never empty.
export async function openSealedExportForms(client, exported) {
  const forms = Array.isArray(exported?.forms) ? exported.forms : [];
  const isSealed = (form) => form?.answers?.sealed === true && SEALED_FORM_TEMPLATE_KEYS.has(form?.templateKey);
  if (!forms.some(isSealed)) return exported;
  const result = await sensitiveContentRpc(client, "get_my_sealed_form_answers");
  const opened = new Map((result.error ? [] : result.data || [])
    .filter((item) => !item?.contentError && typeof item?.id === "string").map((item) => [item.id, item]));
  return {
    ...exported,
    forms: forms.map((form) => {
      if (!isSealed(form)) return form;
      const item = opened.get(form.id);
      return item && item.dataVersion === form.answers.dataVersion
        ? { ...form, answers: item.answers || {}, sealed: true }
        : { ...form, answers: {}, sealed: true, answersUnavailable: true };
    }),
  };
}

export async function markNotificationsRead(client, userId, { asUser = null, notificationId = null } = {}) {
  const pinned = asUser ? await pinnedSaveSession(client, asUser) : null;
  const query = client.from("member_notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("read_at", null);
  return expectWrite(await pinnedMemberRequest(notificationId === null ? query : query.eq("id", notificationId), pinned), "Mark notifications read");
}

// Profile and settings saves go through update_my_member_profile, which writes
// only the caller's own row and journals the change during a learning period
// so it can be undone.
// userId is the account the form was opened for; the server refuses the save
// if the session now belongs to someone else, as the old .eq("id") did.
export async function updateMemberProfile(client, userId, fields, { asUser = null } = {}) {
  const pinned = asUser ? await pinnedSaveSession(client, asUser) : null;
  return expectWrite(await pinnedMemberRequest(client.rpc("update_my_member_profile", { p_expected_user_id: userId, p_fields: {
    full_name: fields.fullName.trim(),
    first_name: fields.firstName.trim(),
    initials: fields.initials.trim().slice(0, 3).toUpperCase(),
    role_line: fields.roleLine.trim(),
    member_since: fields.sinceYear == null || fields.sinceYear === "" ? null : Number(fields.sinceYear),
  } }), pinned), "Update profile");
}

// Member settings: language and in-app notification preferences. Only the
// known preference keys are written so the jsonb stays a bounded object that
// satisfies the column shape/size CHECK.
//
// This is the ONE canonical topic list. It must stay in lockstep with the
// `kind` CHECK on member_notifications and with the rows SettingsView renders:
// a key present in the UI but missing here is silently dropped on write, and
// because the enqueue trigger reads an absent key as "enabled", the member's
// switch springs back to on while the mail keeps sending. SettingsView imports
// this list rather than restating it, and a test pins the two together.
// 'tasks' is the sixth topic (20260727 series): assigned / un-assigned /
// message / deleted / restored notices become email and push while outbound
// is enabled. The BOARD is staff-only but the notices are not: the assignee
// roster has no role filter, so any chapter member can be handed a task and
// notified — which is why the Settings row renders for everyone.
export const NOTIFICATION_TOPIC_KEYS = ["deadlines", "cases", "forms", "votes", "events", "tasks", "appointments", "workload", "messages"];

// Engagement email choices.
// They live in the same notification_prefs map but are not notification kinds:
// "announcements" governs broadcast email, "surveys" survey invitations and reminders,
// "welcome" welcome-sequence and first-sign-in email (unset follows announcements),
// and a one-click unsubscribe link turns one of them off. Unlike a topic, a key the caller did not send is
// NOT written: the database keeps the stored choice, so a write that predates
// these keys (or a topic toggle) can never silently re-subscribe a member who
// unsubscribed from an email.
export const ENGAGEMENT_EMAIL_PREFERENCE_KEYS = ["announcements", "surveys", "welcome"];

// "onboarding" lets a
// member turn off the reminder onboarding staff can send them (at most one a
// day). It is not a notification kind either: like the email choices it is
// written only when the member flips it, and the database keeps a stored
// choice that a write omits.
export const REMINDER_PREFERENCE_KEYS = ["onboarding"];

// The shape a member row would carry if notification_prefs were ever absent.
// Derived, never restated: the standalone literal that used to sit at the
// loadMemberApp call site had already drifted off this list (it predated
// 'forms'), which is precisely the silent-drop the comment above warns about.
// The column is `not null default …`, so this is belt-and-braces today.
const DEFAULT_NOTIFICATION_PREFS = Object.fromEntries(NOTIFICATION_TOPIC_KEYS.map((key) => [key, true]));

export async function updateMemberSettings(client, userId, fields, { asUser = null } = {}) {
  const pinned = asUser ? await pinnedSaveSession(client, asUser) : null;
  const patch = {};
  if (isShippedLanguage(fields.language)) patch.language = fields.language;
  if (Array.isArray(fields.shortcutKeys)) patch.shortcut_keys = [...fields.shortcutKeys];
  if (Array.isArray(fields.workWidgetOrder)) patch.work_widget_order = [...fields.workWidgetOrder];
  if (fields.notificationPrefs) {
    patch.notification_prefs = NOTIFICATION_TOPIC_KEYS.reduce((acc, key) => {
      // A key the caller did not send writes TRUE, because absent-means-enabled
      // is the trigger's rule too. Coercing absent to false silently turned a
      // topic OFF for a member who never touched its switch — exactly what a
      // partial caller would have done to 'tasks' the day it was added.
      acc[key] = Object.hasOwn(fields.notificationPrefs, key) ? Boolean(fields.notificationPrefs[key]) : true;
      return acc;
    }, {});
    for (const key of [...ENGAGEMENT_EMAIL_PREFERENCE_KEYS, ...REMINDER_PREFERENCE_KEYS]) {
      if (Object.hasOwn(fields.notificationPrefs, key)) patch.notification_prefs[key] = Boolean(fields.notificationPrefs[key]);
    }
  }
  if (typeof fields.dndEnabled === "boolean") patch.dnd_enabled = fields.dndEnabled;
  if (Object.hasOwn(fields, "quietHoursStart")) patch.quiet_hours_start = fields.quietHoursStart || null;
  if (Object.hasOwn(fields, "quietHoursEnd")) patch.quiet_hours_end = fields.quietHoursEnd || null;
  // An empty zone writes null: quiet hours follow the person's group's zone.
  if (Object.hasOwn(fields, "quietHoursTimezone")) patch.quiet_hours_timezone = fields.quietHoursTimezone || null;
  if (typeof fields.urgentNotificationsEnabled === "boolean") {
    patch.urgent_notifications_enabled = fields.urgentNotificationsEnabled;
  }
  if (!Object.keys(patch).length) return null;
  return expectWrite(await pinnedMemberRequest(client.rpc("update_my_member_profile", { p_expected_user_id: userId, p_fields: patch }), pinned), "Update settings");
}

// Web-push subscription registry (PR5). An endpoint identifies a browser, not
// a person, so it is globally unique and enabling push REASSIGNS it to the
// caller — otherwise two members sharing a device would both hold a row and
// only the first would ever receive anything. Reassignment touches a row the
// caller does not own, which RLS forbids, so the write goes through a definer
// RPC rather than a direct upsert. No user agent is sent: nothing reads it,
// and it is device-fingerprinting material sitting next to a member id.
// No userId parameter: the RPC derives the owner from auth.uid() server-side.
// Accepting one here would imply the caller can choose whose row this becomes.
export async function subscribeToPush(client, subscription) {
  const keys = subscription?.keys || {};
  const { error } = await client.rpc("upsert_push_subscription", {
    p_endpoint: subscription.endpoint,
    p_p256dh: keys.p256dh,
    p_auth: keys.auth,
  });
  if (error) throw new MemberApiError("Save push subscription failed", error);
  return true;
}

export async function unsubscribeFromPush(client, userId, endpoint) {
  return expectWrite(await client.from("member_push_subscriptions").delete().eq("user_id", userId).eq("endpoint", endpoint), "Remove push subscription");
}

// "Is this browser's endpoint registered to THIS member?" RLS scopes the read
// to the caller's own rows, so a row belonging to a previous member of a
// shared device correctly reads as absent.
export async function hasPushSubscription(client, userId, endpoint) {
  const { data, error } = await client
    .from("member_push_subscriptions")
    .select("id")
    .eq("user_id", userId)
    .eq("endpoint", endpoint)
    .maybeSingle();
  if (error) throw new MemberApiError("Read push subscription failed", error);
  return Boolean(data);
}

export async function listMemberSessions(client) {
  return requireData(await client.rpc("list_my_sessions"), "Sessions");
}

// Session controls are opaque-handle-only. The server derives both the member
// and current Auth session from the JWT; the browser never chooses a raw
// vendor session id or another account's scope.
export async function revokeMemberSession(client, sessionHandle) {
  return requireData(await client.rpc("revoke_my_session", {
    p_session_handle: sessionHandle,
  }), "Sign out device");
}

export async function prepareMemberSignOut(client, scope, expectedUserID) {
  return requireData(await client.rpc("prepare_my_signout", {
    p_scope: scope,
    p_expected_user_id: expectedUserID,
  }), "Prepare sign-out");
}

// Realtime in-app feed (PR5): INSERTs on the member's own notifications and
// participant-only task messages. RLS scopes both streams server-side
// (Realtime checks the select policy per subscriber); the notification filter
// further narrows that table to the current member.
// onSubscribed fires when the channel is actually live — rows inserted between
// the initial query and that moment belong to neither source, so the caller
// uses it to close the gap with a single refetch.
// Returns an unsubscribe function for effect cleanup.
// The fifth argument is either the task-message handler or, for callers that
// only need the notification stream, the access token. A token (fifth or sixth
// argument) is handed to Realtime BEFORE the channel joins: after an MFA
// assurance change the socket must not subscribe with the stale aal1 token,
// and a failed setAuth never subscribes at all — the next auth event retries
// with its own token-bound effect.
export function subscribeToNotificationInserts(client, userId, onInsert, onSubscribed, onTaskMessageInsertOrToken, accessToken = "") {
  const onTaskMessageInsert = typeof onTaskMessageInsertOrToken === "function" ? onTaskMessageInsertOrToken : null;
  const token = typeof onTaskMessageInsertOrToken === "string" ? onTaskMessageInsertOrToken : accessToken;
  let active = true;
  let channel = null;

  function subscribe() {
    if (!active) return;
    let next = client
      .channel(`member-notifications-${userId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "member_notifications", filter: `user_id=eq.${userId}` },
        (payload) => onInsert(payload.new),
      );
    if (onTaskMessageInsert) {
      next = next.on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "chapter_task_messages" },
        (payload) => onTaskMessageInsert(chapterTaskMessageFromRow(payload.new)),
      );
    }
    channel = next.subscribe((status) => {
      if (status === "SUBSCRIBED" && typeof onSubscribed === "function") onSubscribed();
    });
  }

  if (token && client.realtime?.setAuth) {
    Promise.resolve(client.realtime.setAuth(token)).then(subscribe).catch(() => {});
  } else {
    subscribe();
  }

  return () => {
    active = false;
    if (channel) client.removeChannel(channel);
  };
}

// Live board sync. NOT postgres_changes:
// remote moves and reorders are UPDATEs, and the supabase_realtime publication
// is deliberately INSERT-only (20260728221416 pins that contract, because an
// UPDATE row broadcasts against RLS evaluated at insert time). The board rides
// a private per-chapter BROADCAST topic instead, fed by the AFTER triggers in
// 20260801170000, so the publication's shape is untouched.
//
// The payload realtime.broadcast_changes sends is
// {operation, table, schema, record, old_record}; it is normalised to camel
// case here so the App-side reducer never reads two spellings of one field.
// Table rows stay snake_case — chapterTaskFromRow is their mapper.
//
// onSubscribed marks the moment the channel is live, which is when the caller
// closes the query-to-subscription gap with loadChapterTaskBoard.
// Returns an unsubscribe function for effect cleanup.
export function subscribeToChapterTaskBoard(client, chapterId, onEvent, onSubscribed) {
  const emit = (payload) => {
    if (typeof onEvent !== "function") return;
    const body = payload || {};
    onEvent({
      operation: String(body.operation || "").toUpperCase(),
      table: body.table || "",
      record: body.record || null,
      oldRecord: body.old_record || null,
    });
  };
  return joinChapterTopic(client, chapterId, { INSERT: emit, UPDATE: emit, DELETE: emit }, () => {
    if (typeof onSubscribed === "function") onSubscribed();
  });
}

// PushManager.subscribe needs the VAPID public key as a Uint8Array; the env
// var carries it base64url-encoded.
export function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

// The four member writes below each run as ONE security-definer transaction.
// What they replaced was two or three independent PostgREST calls, and every
// gap between them was a place a dropped connection left the write half-done —
// a message whose conversation was never touched (invisible to the steward
// desk, which orders by updated_at), a case that committed but whose retry
// minted a second reference, a vote counted behind a failure toast.
//
// No userId/user parameter on any of them: the RPC derives the owner from
// auth.uid server-side. Accepting one here would imply the caller gets to
// choose whose message, case, or vote this becomes — and a definer function
// carries no RLS to catch that.
//
// No senderName either. sender_name used to be client-supplied and is rendered
// raw in the steward desk, so a member could sign a message 'Chapter steward';
// the server now derives it from the profile.
//
// Each function also re-states the MFA assurance check, because SECURITY
// DEFINER bypasses the restrictive mfa_assurance policy that guards every
// table. Deliberately NOT queued in the offline outbox: replaying
// create_member_case would mint duplicate cases, which is the exact defect the
// server-generated reference exists to prevent.
// With the key its page made for the message, a send repeated after a
// lost answer gets the first message back instead of storing a second one.
const withMessageKey = (args, operationKey) => operationKey ? { ...args, p_operation_id: operationKey } : args;

export async function sendMemberMessage(client, conversationId, body, operationKey = null) {
  // The RPC returns {messageId, awardedPoints}; the caller uses messageId to
  // reconcile its optimistic bubble even when the follow-up reload fails.
  return expectMessageWrite(await client.rpc("send_member_message", withMessageKey({ p_conversation_id: conversationId, p_body: body }, operationKey)), "Send message");
}

export async function startMemberConversation(client, body, operationKey = null) {
  return expectMessageWrite(await client.rpc("start_member_conversation", withMessageKey({ p_body: body }, operationKey)), "Start conversation");
}

// Reward-backed peer contact is deliberately separate from the steward DM
// tables. The browser can submit only an opaque share code or an already-
// authorized request/conversation id; it never supplies a target identity,
// chapter, display name, email address, or entitlement flag.
export async function listRewardPeerContact(client) {
  return expectWrite(await client.rpc("list_reward_peer_contact"), "Member contact");
}

export async function requestRewardPeerContact(client, contactCode) {
  return expectWrite(await client.rpc("request_reward_peer_contact", {
    p_contact_code: String(contactCode || "").trim().toUpperCase(),
  }), "Member contact");
}

export async function respondRewardPeerContact(client, requestId, accept) {
  return expectWrite(await client.rpc("respond_reward_peer_contact", {
    p_request_id: requestId,
    p_accept: Boolean(accept),
  }), "Member contact");
}

export async function sendRewardPeerMessage(client, conversationId, body, operationId) {
  return expectWrite(await callPeerMessageRpc((args) => client.rpc("send_reward_peer_message", args), "send_reward_peer_message", {
    p_conversation_id: conversationId,
    p_body: String(body || "").trim(),
  }, operationId), "Member contact message");
}

// Block or unblock the other person of one of the caller's own
// conversations; the server answers with the caller's state.
export async function setPeerConversationBlock(client, conversationId, blocked) {
  return expectWrite(await client.rpc("set_peer_conversation_block", {
    p_conversation_id: conversationId,
    p_blocked: Boolean(blocked),
  }), "Member contact block");
}

// Opening a private two-person chat marks it read for the caller only;
// the server answers the caller's unread count afterwards.
export async function markPeerConversationRead(client, conversationId) {
  return expectWrite(await client.rpc("mark_peer_conversation_read", {
    p_conversation_id: conversationId,
  }), "Member contact read");
}

export async function markPeerConversationUnread(client, conversationId) {
  return expectWrite(await client.rpc("mark_peer_conversation_unread", {
    p_conversation_id: conversationId,
  }), "Member contact unread");
}

export async function toggleMemberMessageReaction(client, sourceKind, messageId, reaction) {
  if (sourceKind === "private" || sourceKind === "channel") return (await messageActionRequest(client, sourceKind, messageId, "react", reaction)).result;
  return expectWrite(await client.rpc("toggle_member_message_reaction", {
    p_source_kind: sourceKind,
    p_message_id: messageId,
    p_reaction: reaction,
  }), "React to message");
}

export async function toggleMemberSavedMessage(client, sourceKind, messageId) {
  if (sourceKind === "private" || sourceKind === "channel") return (await messageActionRequest(client, sourceKind, messageId, "save")).result;
  return expectWrite(await client.rpc("toggle_member_saved_message", {
    p_source_kind: sourceKind,
    p_message_id: messageId,
  }), "Save message");
}

export async function scheduleMemberMessage(client, conversationId, body, scheduledFor, operationKey = null) {
  return expectMessageWrite(await client.rpc("schedule_member_message", withMessageKey({
    p_conversation_id: conversationId,
    p_body: body.trim(),
    p_scheduled_for: scheduledFor,
  }, operationKey)), "Schedule message");
}

export async function cancelScheduledMemberMessage(client, scheduledMessageId) {
  return expectWrite(await client.rpc("cancel_scheduled_member_message", {
    p_scheduled_message_id: scheduledMessageId,
  }), "Cancel scheduled message");
}

export async function createMemberMessageReminder(client, sourceKind, messageId, remindAt, note = "") {
  if ((sourceKind === "private" || sourceKind === "channel") && !note.trim()) return (await messageActionRequest(client, sourceKind, messageId, "remind", remindAt)).result;
  return expectWrite(await client.rpc("create_member_message_reminder", {
    p_source_kind: sourceKind,
    p_message_id: messageId,
    p_remind_at: remindAt,
    p_note: note.trim(),
  }), "Create message reminder");
}

export async function cancelMemberMessageReminder(client, reminderId) {
  return expectWrite(await client.rpc("cancel_member_message_reminder", {
    p_reminder_id: reminderId,
  }), "Cancel message reminder");
}

// Later, the saved-message list in three parts (In progress, Archived,
// Completed). One page of a part, newest saved first, with the counts.
export async function listMemberLater(client, status, before = null, limit = 50) {
  return expectWrite(await client.rpc("list_member_later", {
    p_status: status,
    p_before_saved_at: before?.savedAt ?? null,
    p_before_id: before?.id ?? null,
    p_limit: limit,
  }), "Load Later");
}

export async function setMemberLaterStatus(client, savedId, status) {
  return expectWrite(await client.rpc("set_member_later_status", { p_id: savedId, p_status: status }), "Move in Later");
}

export async function removeMemberLaterItem(client, savedId) {
  return expectWrite(await client.rpc("remove_member_later_item", { p_id: savedId }), "Remove from Later");
}

export async function sendMemberResource(client, conversationId, documentId, body = "", operationKey = null) {
  return expectMessageWrite(await client.rpc("send_member_resource", withMessageKey({
    p_conversation_id: conversationId,
    p_document_id: documentId,
    p_body: body.trim() || null,
  }, operationKey)), "Share resource");
}

// The RPC decides authority server-side: only a member removes a message, and only one they wrote as a
// member in their own conversation; staff remove nothing, and a conversation
// under a preservation order refuses removal. The client sends nothing but the
// message id.
export async function redactMemberMessage(client, messageId) {
  return expectWrite(await client.rpc("redact_member_message", { p_message_id: messageId }), "Remove message");
}

export async function markConversationRead(client, userId, conversationId, { asUser = null } = {}) {
  const pinned = asUser ? await pinnedSaveSession(client, asUser) : null;
  return expectWrite(await pinnedMemberRequest(client.from("member_messages").update({ read_at: new Date().toISOString() }).eq("user_id", userId).eq("conversation_id", conversationId).eq("sender_kind", "steward").is("read_at", null), pinned), "Mark conversation read");
}

// Mark as unread on a steward conversation (the owner's look B
// on the website): the newest unredacted message from the steward loses its
// read time, so the shared rule (src/features/messaging/unread.js) counts it
// unread again on every device. The member's own column grant and row policy
// (member_messages_update_own) allow it. Returns false when the conversation
// holds no message from the steward, so there is nothing to mark.
export async function markConversationUnread(client, userId, conversationId, { asUser = null } = {}) {
  const pinned = asUser ? await pinnedSaveSession(client, asUser) : null;
  const newest = await expectWrite(await pinnedMemberRequest(client.from("member_messages").select("id")
    .eq("user_id", userId).eq("conversation_id", conversationId).eq("sender_kind", "steward").is("redacted_at", null)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1), pinned), "Mark conversation unread");
  const message = (newest || [])[0];
  if (!message) return false;
  const marked = await expectWrite(await pinnedMemberRequest(client.from("member_messages").update({ read_at: null })
    .eq("user_id", userId).eq("id", message.id).select("id"), pinned), "Mark conversation unread");
  // A row the policy refused comes back empty, not as an error: that is a failure too.
  if (!(marked || []).length) throw new MemberApiError("Mark conversation unread", { message: "The conversation was not marked unread." });
  return true;
}

export async function markBroadcastRead(client, userId, broadcastId, { asUser = null } = {}) {
  const pinned = asUser ? await pinnedSaveSession(client, asUser) : null;
  return expectWrite(await pinnedMemberRequest(client.from("member_broadcast_receipts").upsert(
    { user_id: userId, broadcast_id: broadcastId },
    { onConflict: "broadcast_id,user_id", ignoreDuplicates: true },
  ), pinned), "Mark broadcast read");
}

// No reference is sent: the server allocates it from a CSPRNG suffix inside the
// insert's retry loop. The old client-side `GR-<year>-<last 5 of Date.now>`
// regenerated a DIFFERENT value on retry, which is how one incident became two
// grievances. Returns { caseId, reference, awardedPoints }.
// The member's own intake, now with its case details: open_member_case, which
// falls back to create_member_case while the migration is not yet applied.
export async function createMemberCase(client, fields) {
  return openMemberCase(client, { ...fields, memberId: null });
}

// The member's own case
// edit and note go through journalled RPCs; the server derives the owner, so
// userId is no longer sent.
export async function updateMemberCase(client, userId, caseId, fields) {
  // A case under an organization procedure carries no member step edit: the
  // step is a configured key advanced through casework_advance_step.
  const args = { p_case_id: caseId, p_status: fields.status, p_deadline: fields.deadline || null };
  if (fields.step !== undefined) args.p_step = fields.step;
  return expectWrite(await client.rpc("update_my_member_case", args), "Update case");
}

// occurredOn: the date the note is about.
export async function addCaseUpdate(client, userId, caseId, body, occurredOn = null) {
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(String(occurredOn ?? "")) ? occurredOn : null;
  return expectWrite(await client.rpc("add_my_case_update", {
    p_case_id: caseId, p_body: body.trim(), p_occurred_on: dated,
  }), "Add case update");
}

// The receipt now comes back from inside the transaction that counted the vote,
// so a network failure can no longer show a failure toast over a recorded
// ballot. Always a string — "" and never null/undefined, because App.jsx gates
// the receipt toast on truthiness. Votes are FINAL (20260808230000): a second
// submission is refused server-side with 'your vote is already recorded',
// which App.jsx translates the same way it translates the closed refusal.
//
// A ballot that lets each voter choose several options arrives as a
// list and takes all of them in one final vote (submit_ballot_choices, at most
// the ballot's max_selections), even when the voter chose only one; a
// one-choice ballot sends its one option id through the single-choice call.
export async function submitBallot(client, ballotId, optionIds) {
  const result = Array.isArray(optionIds)
    ? await expectWrite(await client.rpc("submit_ballot_choices", { p_ballot_id: ballotId, p_option_ids: optionIds.filter(Boolean) }), "Submit ballot")
    : await expectWrite(await client.rpc("submit_ballot_vote", { p_ballot_id: ballotId, p_option_id: optionIds }), "Submit ballot");
  return result?.receiptCode || "";
}

export async function verifyBallotReceipt(client, code) {
  return expectWrite(await client.rpc("verify_ballot_receipt", { p_code: code }), "Verify receipt");
}

export async function submitSurvey(client, surveyId, optionId) {
  return expectWrite(await client.rpc("submit_survey_response", { p_survey_id: surveyId, p_option_id: optionId }), "Submit survey");
}

export async function saveRightsProgress(client, userId, lessonId, completedSteps, { asUser = null } = {}) {
  const pinned = asUser ? await pinnedSaveSession(client, asUser) : null;
  await expectWrite(await pinnedMemberRequest(client.from("member_rights_progress").upsert({ lesson_id: lessonId, user_id: userId, completed_steps: completedSteps, updated_at: new Date().toISOString() }), pinned), "Save rights progress");
}

// The member's own steward requests with how many people each one's
// notice reached (stewards_notified, 20261211231500). A database before that
// migration has no such column; the read then keeps the older columns, and
// every request reads as reached.
export async function readStewardRequests(client, userId) {
  const query = (columns) => client.from("member_steward_requests").select(columns).eq("user_id", userId).order("created_at", { ascending: false });
  const result = await query("id,lesson_id,status,created_at,stewards_notified");
  if (["42703", "PGRST204"].includes(result.error?.code) && /\bstewards_notified\b/.test([result.error.message, result.error.details].join(" "))) {
    return query("id,lesson_id,status,created_at");
  }
  return result;
}

// A database without public.request_member_steward answers a missing function.
function missingStewardRequestFunction(result) {
  return Boolean(result?.error) && (["PGRST202", "42883"].includes(result.error.code) || result.status === 404);
}

// { id, stewardsNotified }. stewardsNotified is how many people the
// request's notice reached (0 = nobody could be notified), or null when the
// database made no count (before 20261211231500, which this falls back to).
// No action-log or point write rides along here: members may not write the
// action log, and asking for help never becomes a score.
export async function requestSteward(client, userId, lessonId) {
  const reply = await client.rpc("request_member_steward", { p_lesson_id: lessonId });
  const row = missingStewardRequestFunction(reply)
    ? await expectWrite(
      await client.from("member_steward_requests").insert({ user_id: userId, lesson_id: lessonId }).select("id").single(),
      "Request steward",
    )
    : await expectWrite(reply, "Request steward");
  const notified = row?.stewards_notified;
  return { id: row?.id ?? null, stewardsNotified: Number.isInteger(notified) && notified >= 0 ? notified : null };
}

export async function saveGuideExchange(client, userId, threadId, question, answer, sources = null) {
  if (!userId) throw new Error("Save guide exchange: member session required");
  return expectWrite(await client.rpc("save_member_guide_exchange", {
    p_thread_id: threadId,
    p_question: question,
    p_answer: answer,
    p_sources: Array.isArray(sources) && sources.length ? sources : null,
  }), "Save guide exchange");
}

// One authenticated, rate-limited page view per
// workspace page change. The RPC derives the organization from the session
// (an explicit different organization is refused), records the hat only when
// the caller holds it, and answers recorded=false for a repeat inside the
// minute or for the per-minute bound instead of raising.
export async function recordWorkspacePageView(client, page, hat = "member", organizationId = null) {
  return expectWrite(await client.rpc("record_workspace_page_view", {
    p_page: page,
    p_hat: hat || "member",
    p_organization_id: organizationId || null,
  }), "Record page view");
}

// RSVP and check-in write only through security-definer RPCs: the RSVP RPC
// upserts the row and logs the point-eligible action atomically; the check-in
// RPC validates the per-event code (never exposed to the client) inside the
// event window before recording attendance.
export async function submitEventRsvp(client, eventId, status, { asUser = null } = {}) {
  const pinned = asUser ? await pinnedSaveSession(client, asUser) : null;
  return expectWrite(await pinnedMemberRequest(client.rpc("rsvp_to_event", { p_event_id: eventId, p_status: status }), pinned), "RSVP");
}

export async function checkInToEvent(client, eventId, code) {
  const result = await expectWrite(await client.rpc("check_in_to_event", { p_event_id: eventId, p_code: code.trim() }), "Check in");
  // A refused code
  // (wrong, or the caller is locked out, which must not be told apart)
  // comes back as a payload so the attempt count survives the refusal. Surface
  // it exactly as the raised refusal was surfaced: a thrown failure, never a
  // successful check-in, and never retried here.
  if (result && typeof result === "object" && result.checkedIn === false) {
    // The payload's token is the translatable reason. There is one refusal
    // literal, so a payload from before the token existed means the same thing.
    throw new MemberApiError("Check in", { code: result.code ?? "22023", message: result.message ?? "invalid check-in code", details: result.token ?? "checkin_code_invalid" });
  }
  return result;
}

// Signed check-in: the member mints their own short-lived single-use code
// (plaintext returned once, only its hash is stored) and a steward redeems it.
// The token is not part of loadMemberApp's shape, so neither call refreshes
// the member data snapshot.
export async function requestEventCheckinToken(client, eventId) {
  // { token, expiresAt, ttlSeconds }
  return expectWrite(await client.rpc("request_event_checkin_token", { p_event_id: eventId }), "Check-in code");
}

export async function scanEventCheckin(client, eventId, token) {
  // { memberUserId, memberName, checkedIn, alreadyCheckedIn, checkedInAt,
  // timeZone, timeZoneLabel, memberAwardedPoints, scannerAwardedPoints }
  // checkedInAt is the stored attendance instant, so a repeat returns the
  // original time; timeZone and its label are the event chapter's.
  return expectWrite(await client.rpc("scan_event_checkin", { p_event_id: eventId, p_token: (token || "").trim() }), "Scan");
}

// The check-in view's expected list. Stewards, advisors and admins of
// the event's chapter, during its check-in window, read the going RSVPs as
// { memberName, rsvpStatus, checkedInAt } and nothing else.
export async function loadEventCheckinExpected(client, eventId) {
  const rows = requireData(await client.rpc("get_event_checkin_expected", { p_event_id: eventId }), "Check-in list");
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    memberName: typeof row?.memberName === "string" ? row.memberName : "",
    checkedInAt: typeof row?.checkedInAt === "string" ? row.checkedInAt : null,
  }));
}

// Calendar subscribe feed: the RPC returns the plaintext link token exactly
// once; afterwards only rotate (new link) or revoke (no link) are possible.
export async function getCalendarFeedStatus(client) {
  return expectWrite(await client.rpc("get_calendar_feed_status"), "Calendar link status");
}

export async function rotateCalendarFeedToken(client) {
  // { token }
  return expectWrite(await client.rpc("rotate_calendar_feed_token"), "Calendar link");
}

export async function revokeCalendarFeedToken(client) {
  // { revoked }
  return expectWrite(await client.rpc("revoke_calendar_feed_token"), "Calendar link");
}

export async function submitWorkloadLog(client, f) {
  if (f.configurationVersion !== undefined) {
    const args = {
      p_entry_id: f.entryId || null, p_version: f.configurationVersion, p_values: f.values, p_status: f.status,
      p_organization_id: f.organizationId,
    };
    return expectWrite(Object.hasOwn(f, "unitId")
      ? await client.rpc("save_unit_workload_log", { ...args, p_unit: f.unitId, p_settings_revision: f.settingsRevision ?? null, p_actor: f.actorId, p_chapter: f.chapterId })
      : await client.rpc("save_configured_workload_log", args), "Workload");
  }
  return expectWrite(await client.rpc("submit_workload_log", {
    p_priority: f.priority, p_pending: f.pending, p_unread_docs: f.unread_docs, p_todos: f.todos,
    p_referrals: f.referrals, p_ce_activities: f.ce_activities,
    p_assistance_requests: f.assistance_requests, p_aged_cases: f.aged_cases,
    p_weekly_assigned: f.weeklyAssigned, p_employment: f.employment, p_pt_hours: f.ptHours ?? null,
    p_on_plan: f.onPlan, p_ot_worked: f.otWorked, p_ot_hours: f.otHours,
    p_leave_type: f.leaveType || null, p_leave_timing: f.leaveTiming || null,
    p_no_intake: f.noIntake, p_half_day: f.halfDay,
    p_note: f.note || null, p_sub_details: f.subDetails || {},
  }), "Workload");
}

export async function getWorkloadReminderPreferences(client) {
  return expectWrite(await client.rpc("get_workload_reminder_preferences"), "Workload reminders");
}

export async function setWorkloadReminderPreferences(client, fields) {
  return expectWrite(await client.rpc("set_workload_reminder_preferences", {
    p_enabled: Boolean(fields.enabled),
    p_cadence: fields.cadence,
    p_weekday: Number(fields.weekday),
    p_local_hour: Number(fields.localHour),
    p_timezone: fields.timezone,
  }), "Workload reminders");
}

// FMLA
// answers are sealed by /api/sensitive-content; the list
// must match SEALED_FORM_TEMPLATES in api/_lib/sensitiveContent.js. Their rows
// carry only a marker, and these helpers open them through the API, 100 ids
// per call. A form whose answers cannot be opened is marked unavailable, never
// shown as empty, so no editor can autosave over it.
export const SEALED_FORM_TEMPLATE_KEYS = new Set(["fmla_self", "fmla_family"]);
const SEALED_SAVE_SESSION_CHANGED = { code: "SESSION_CHANGED", message: "You were signed out or switched accounts, so this form was not saved." };

async function sealedSaveSession(client) {
  const session = (await client.auth.getSession()).data?.session;
  return session?.access_token && session.user?.id ? { token: session.access_token, userId: session.user.id } : null;
}

// A write the caller pinned to the member it was started for (`asUser`: that
// member's id and access token, taken at the actor check). Reading the session
// waits on the cross-tab auth lock, and the shared client would send as
// whoever that read returns; so the write stops, sending nothing, unless the
// signed-in member is still the pinned one, and its requests carry that
// member's token from this check rather than the client's later read. The token is the one just read, not the pinned copy: a
// refresh while the write waited (an offline replay) leaves the pinned copy
// expired, and a write sent with it would be refused.
async function pinnedSaveSession(client, asUser) {
  if (!asUser?.userId || !asUser.accessToken) throw new MemberApiError("Form", SEALED_SAVE_SESSION_CHANGED);
  const current = await sealedSaveSession(client);
  if (current?.userId !== asUser.userId) throw new MemberApiError("Form", SEALED_SAVE_SESSION_CHANGED);
  return current;
}

function pinnedMemberRequest(request, pinned) {
  return pinned ? request.setHeader("Authorization", `Bearer ${pinned.token}`) : request;
}

// answers.sealed is encryption metadata only on a sealed template; an ordinary
// template may have a plain field named "sealed".
const isSealedRow = (row) => row?.answers?.sealed === true && SEALED_FORM_TEMPLATE_KEYS.has(row?.template_key);

export async function hydrateSealedFormAnswers(client, rows) {
  const sealed = rows.filter(isSealedRow);
  const opened = new Map();
  for (let offset = 0; offset < sealed.length; offset += 100) {
    const result = await sensitiveContentRpc(client, "get_sealed_forms", { formIds: sealed.slice(offset, offset + 100).map((row) => row.id) });
    for (const item of result.error ? [] : result.data || []) {
      if (!item.contentError) opened.set(item.id, { answers: item.answers || {}, dataVersion: typeof item.dataVersion === "string" ? item.dataVersion : null });
    }
  }
  return (row) => {
    // An FMLA row that still holds plaintext before the maintenance backfill is
    // shown as unavailable, never rendered or edited.
    if (row?.answers?.sealed !== true && SEALED_FORM_TEMPLATE_KEYS.has(row?.template_key)
      && Object.keys(row?.answers || {}).some((key) => key !== "seedSequence")) {
      return { answers: {}, sealed: true, answersUnavailable: true };
    }
    if (!isSealedRow(row)) return { answers: row?.answers || {} };
    // dataVersion is the stored envelope's version, the baseline a save of
    // these answers must name. It comes from the same read as the
    // answers, never from the earlier list query's marker, which another
    // device's save may have moved past in between.
    return opened.has(row.id) ? { ...opened.get(row.id), sealed: true } : { answers: {}, sealed: true, answersUnavailable: true };
  };
}

// The Steward's inbox lists other people's forms, so it opens no
// encrypted one: a list is not a look at every form in it. The form somebody
// opens is read then, by openListedFormAnswers, after the entry in its member's
// access history. `answersVersion` tells an open window that the answers changed.
function listedFormAnswers(row) {
  return isSealedRow(row) ? { answers: {}, sealed: true, answersUnread: true, answersVersion: row.answers.dataVersion ?? null } : null;
}

export async function openListedFormAnswers(client, { id, templateKey }) {
  const row = { id, template_key: templateKey, answers: { sealed: true } };
  return (await hydrateSealedFormAnswers(client, [row]))(row);
}

// Forms (P4b) write only through security-definer RPCs — the member_forms table
// grants SELECT only. save_form_draft upserts the caller's in-progress
// (draft|returned) row for a template and returns its id; submit_form flips the
// caller's own row to 'submitted' and logs the prefix-anchored +15 point action.
// A sealed save names the data version its answers were built from and
// resolves to { formId, dataVersion }, the version it stored. A caller
// that does not yet know its draft's id passes onFormId: the draft is prepared
// first and its id reported before any answers are sent.
// Both sealed requests bear the session the save started under, and the
// answers are dropped if the signed-in member changes across either await, so
// an account switch mid-save can never send one member's medical answers into
// another member's draft. A prepared save names its form, and
// the API refuses it if the draft it would write is a different one.
// The member's ordinary draft as it is stored now, with the revision of that
// write: the form a replayed save names, or else the member's newest open
// form of the template. A replayed save refused as saved elsewhere reads it to
// recognise its own lost reply. Null when there is none. Bound like a
// save (`asUser`): it reads nothing unless the pinned member is still signed
// in, and goes out with their token. It also reads the draft's unit (its
// settings scope) and organization, so the replay confirms a write only from
// the draft its entry was for.
export async function readStoredFormDraft(client, { userId, templateKey, formId = null }, { asUser = null } = {}) {
  if (!userId || !templateKey) return null;
  const pinned = asUser ? await pinnedSaveSession(client, asUser) : null;
  let query = client.from("member_forms").select("id,answers,revision,step,settings_scope,organization_id").eq("user_id", userId).eq("template_key", templateKey);
  query = formId ? query.eq("id", formId) : query.in("status", ["draft", "returned"]).order("updated_at", { ascending: false });
  const { data, error } = await pinnedMemberRequest(query.limit(1), pinned);
  if (error) throw new MemberApiError("Form", error);
  const [row] = Array.isArray(data) ? data : [];
  return row ? { id: row.id, answers: row.answers ?? {}, revision: Number.isSafeInteger(row.revision) ? row.revision : null,
    step: Number.isSafeInteger(row.step) ? row.step : null,
    settingsScope: row.settings_scope && typeof row.settings_scope === "object" ? row.settings_scope : {}, organizationId: row.organization_id ?? null } : null;
}

// The form editor's read of its own form as stored: the
// lane reads it to recognise its own queued save behind a refusal. Bound like
// the outbox replay's read (asUser). A sealed form has no such read.
export function readStoredFormDraftForEditor(client, { templateKey, formId = null, memberId }, { asUser = null } = {}) {
  if (!templateKey || SEALED_FORM_TEMPLATE_KEYS.has(templateKey)) return Promise.resolve(null);
  return readStoredFormDraft(client, { userId: memberId, templateKey, formId }, { asUser });
}

export async function saveFormDraft(client, { templateKey, answers, step, expectedDataVersion = null, formId: laneFormId = null, onFormId = null, baseAnswers = null, baseRevision = undefined, unitId = undefined, actorId, chapterId, organizationId }, { asUser = null } = {}) {
  const pinned = asUser ? await pinnedSaveSession(client, asUser) : null;
  if (SEALED_FORM_TEMPLATE_KEYS.has(templateKey)) {
    const initiating = pinned || await sealedSaveSession(client);
    if (!initiating) throw new MemberApiError("Form", SEALED_SAVE_SESSION_CHANGED);
    const fence = async () => {
      if ((await sealedSaveSession(client))?.userId !== initiating.userId) throw new MemberApiError("Form", SEALED_SAVE_SESSION_CHANGED);
    };
    // The lane's known form rides on every save and retry, so the server
    // refuses one whose form was submitted meanwhile instead of writing into
    // a fresh draft; preparation runs only while the lane has none.
    let formId = typeof laneFormId === "string" && laneFormId ? laneFormId : undefined;
    if (!formId && typeof onFormId === "function") {
      const prepared = await expectWrite(await sensitiveContentRpc(client, "prepare_sealed_form", { templateKey, ...(unitId !== undefined ? { unitId, actorId, chapterId, organizationId } : {}) }, "", initiating.token), "Form");
      await fence();
      formId = prepared.formId;
      onFormId(formId);
    }
    const saved = await expectWrite(await sensitiveContentRpc(client, "save_sealed_form_draft",
      { templateKey, answers: answers || {}, step: step ?? 0, expectedDataVersion, ...(formId ? { formId } : {}), ...(unitId !== undefined ? { unitId, actorId, chapterId, organizationId } : {}) }, "", initiating.token), "Form");
    await fence();
    return saved;
  }
  // An ordinary save names the lane's form too: the server writes only
  // that form while it is still open, and refuses (PT409 form_not_editable)
  // rather than creating a second draft once it was submitted elsewhere.
  // It also names the answers it was based on, the ones last known to be
  // stored: a draft another session saved since refuses (PT409
  // form_saved_elsewhere) instead of being overwritten.
  const common = { p_template_key: templateKey, p_answers: answers || {}, p_step: step ?? 0 };
  // A save that names the revision it was based on goes through
  // save_member_form_draft: the server refuses it (PT409 form_saved_elsewhere)
  // unless that revision is still the stored one, and answers with the
  // revision it wrote, {formId, revision}. A revision is a number for one
  // form only, so a base above 0 always names its form. Outbox entries queued
  // before revisions existed name none and are sent as they were queued,
  // checked against their base answers. This needs 20261120222533 on the
  // database first.
  if (Number.isSafeInteger(baseRevision)) {
    const revised = { ...common, p_expected_form_id: typeof laneFormId === "string" && laneFormId ? laneFormId : null, p_base_revision: baseRevision };
    if (unitId !== undefined) {
      const unit = { p_unit: unitId, p_actor: actorId, p_chapter: chapterId, p_organization: organizationId };
      return expectWrite(await pinnedMemberRequest(client.rpc("save_unit_member_form_draft", { ...revised, ...unit }), pinned), "Form");
    }
    return expectWrite(await pinnedMemberRequest(client.rpc("save_member_form_draft", revised), pinned), "Form");
  }
  const bound = typeof laneFormId === "string" && laneFormId ? { ...common, p_expected_form_id: laneFormId } : common;
  const based = baseAnswers && typeof baseAnswers === "object" && !Array.isArray(baseAnswers) ? { ...bound, p_base_answers: baseAnswers } : bound;
  // A save is sent once, with every argument it was built with, and is never
  // resent with fewer. A resend runs through the shared client as
  // whichever account is signed in by then, and one without the form id is an
  // unbound save that can create or overwrite that account's draft with these
  // answers. A missing function (PGRST202, 42883, 404) therefore reaches the
  // caller as a failed save with its code kept: the member reads the plain
  // "service busy" sentence and the editor keeps every answer.
  // This needs 20261113134400 (and 20261113114500) on the database first.
  if (unitId !== undefined) {
    const unit = { p_unit: unitId, p_actor: actorId, p_chapter: chapterId, p_organization: organizationId };
    return expectWrite(await pinnedMemberRequest(client.rpc("save_unit_form_draft", { ...based, ...unit }), pinned), "Form");
  }
  return expectWrite(await pinnedMemberRequest(client.rpc("save_form_draft", based), pinned), "Form");
}

// `review` names what the submitter reviewed, built like a signature's
// (formSignatureExpectation below). submit_form compares it under the form
// lock and refuses with PT409 form_changed_since_review, filing nothing, when
// another session changed or re-signed the form in between.
export async function submitForm(client, formId, review = null) {
  const common = { p_form_id: formId };
  const expected = formSignatureExpectation(review);
  const versioned = expected ? { ...common, p_expected: expected } : common;
  // Tooling ledger 648: both databases take the expectation (20261113115500),
  // so a missing function is a failed submission, never resent without it.
  return expectWrite(await client.rpc("submit_form", versioned), "Form");
}

// Whether the member still has the form a retained save lane names,
// read now and directly (never through the session loader, so no cached or
// retained list can answer). True: the row exists. False: a successful read
// found no row of theirs with that id (discarded elsewhere). Throws on a
// failed read or when the signed-in member is not `memberId`, before or after
// the read; the caller then changes nothing.
export async function memberFormStillExists(client, formId, memberId) {
  const signedIn = async () => (await client.auth.getSession()).data?.session?.user?.id ?? null;
  const changed = { code: "SESSION_CHANGED", message: "You were signed out or switched accounts." };
  if (!memberId || (await signedIn()) !== memberId) throw new MemberApiError("Form", changed);
  const result = await client.from("member_forms").select("id,status").eq("id", formId).eq("user_id", memberId).limit(1);
  if (result.error) throw new MemberApiError("Form", result.error);
  if ((await signedIn()) !== memberId) throw new MemberApiError("Form", changed);
  // An archived draft is discarded for the editor; it comes back only
  // through a restore.
  return Array.isArray(result.data) && result.data.some((row) => row?.id === formId && row?.status !== "archived");
}

// Deletes
// the caller's own unsubmitted draft; anything else is refused as not found.
// Bound like a save (`asUser`): it sends nothing unless the pinned member is
// still signed in, and goes out with their token.
export async function discardFormDraft(client, formId, { asUser = null } = {}) {
  const pinned = asUser ? await pinnedSaveSession(client, asUser) : null;
  const request = client.rpc("discard_form_draft", { p_form_id: formId });
  return expectWrite(await pinnedMemberRequest(request, pinned), "Form");
}

// The author's archived drafts, 50 a page, newest first. A page that
// does not have the expected shape is refused rather than shown as empty.
export async function listArchivedFormDrafts(client, cursor = null) {
  const data = await expectWrite(await client.rpc("list_my_archived_member_forms", {
    p_before: cursor?.before ?? null,
    p_before_id: cursor?.id ?? null,
  }), "Archived drafts");
  const forms = data?.forms;
  const next = data?.nextCursor ?? null;
  if (!Array.isArray(forms) || forms.some((row) => typeof row?.id !== "string" || typeof row?.templateKey !== "string")
    || (next !== null && (typeof next?.before !== "string" || typeof next?.id !== "string"))) {
    throw new MemberApiError("Archived drafts", { message: "The archived drafts could not be read." });
  }
  return { forms, nextCursor: next };
}

// Brings one archived draft back as a draft. The server checks the
// author's access again and refuses while another draft of the form is open.
export async function restoreFormDraft(client, formId) {
  const data = await expectWrite(await client.rpc("restore_member_form_draft", { p_form_id: formId }), "Restore draft");
  if (data?.formId !== formId || data?.restored !== true) {
    throw new MemberApiError("Restore draft", { message: "The draft could not be restored." });
  }
  return data;
}

// What the signer reviewed, as sign_member_form compares it under the form
// lock: a sealed form by the dataVersion its last checked save returned
// (its answers never travel in plaintext), an ordinary one by the answers that
// save sent, and either by the attachment ids on screen.
export function formSignatureExpectation(review) {
  if (!review || typeof review !== "object") return null;
  const attachments = Array.isArray(review.attachmentIds) ? { attachmentIds: review.attachmentIds } : {};
  return SEALED_FORM_TEMPLATE_KEYS.has(review.templateKey)
    ? { dataVersion: review.dataVersion ?? null, ...attachments }
    : { answers: review.answers ?? {}, ...attachments };
}

// A refusal (PT409 form_changed_since_review) means another session saved
// after review; nothing was signed. `signature` is a strokes array (drawn) or
// { kind: "typed", name }.
export async function signMemberForm(client, formId, signature, consent, review = null) {
  const common = { p_form_id: formId, ...signatureRpcArgs(signature), p_consent: consent === true };
  const expected = formSignatureExpectation(review);
  const versioned = expected ? { ...common, p_expected: expected } : common;
  // Tooling ledger 648: both databases take the expectation (20261113114500),
  // so a missing function is a failed signature, never resent without it.
  return expectWrite(await client.rpc("sign_member_form", versioned), "Form signature");
}

// The refusal sign_member_form gives when the stored form moved after review.
export function isFormChangedSinceReview(error) {
  return typeof error?.details === "string" && error.details.trim() === "form_changed_since_review";
}

// The refusal save_form_draft gives when another session saved the draft after
// the answers this save was based on: nothing was written.
export function isFormSavedElsewhere(error) {
  return typeof error?.details === "string" && error.details.trim() === "form_saved_elsewhere";
}

// The final refusal save_form_draft gives when the form it names was submitted
// or closed elsewhere: nothing was written, and a retry is refused the same way.
export function isFormNotEditable(error) {
  return typeof error?.details === "string" && error.details.trim() === "form_not_editable";
}

export async function getFormFilingStatus(client, formId) {
  return expectWrite(await client.rpc("get_form_filing_status", { p_form_id: formId }), "Filing status");
}

export async function addMemberFormFile(client, formId, file, { onPhase, retryUpload } = {}) {
  if (typeof retryUpload === "function") return retryRegisteredUpload(retryUpload, client, "form", formId, onPhase);
  // Same contract as the case/task paths: convert, then refuse locally what
  // the server can never accept, before `register_member_form_file` runs.
  const prepared = validatePrivateUploadFile(await normalizeUploadFile(file, { onPhase }));
  const sealed = await formIsSealed(client, formId);
  const operationId = mintClientUuid("Attach form file", "registration");
  // The staged file retains this exact capability if the registration reply
  // is lost. A resend asks for the original row before uploading any bytes.
  const register = async (nextPhase) => {
    const unconfirmed = () => Object.assign(new MemberApiError("Attach form file", {
      message: "File registration could not be confirmed.",
      details: "form_file_registration_unconfirmed",
    }), { retryUpload: register });
    let registered;
    try {
      registered = await expectWrite(
        await client.rpc("register_member_form_file", {
          p_form_id: formId,
          p_filename: prepared.name,
          p_mime_type: prepared.type,
          p_size_bytes: prepared.size,
          p_operation_id: operationId,
        }),
        "Attach form file",
      );
    } catch (error) {
      const codedRefusal = error instanceof MemberApiError && typeof error.code === "string" && error.code.trim();
      if (codedRefusal || error?.details === "writer_session_changed" || isStepUpRequired(error)) throw error;
      throw unconfirmed();
    }
    if (!registered?.id || (registered.formId ?? registered.form_id) !== formId) throw unconfirmed();
    return uploadRegisteredMemberFormFile(client, formId, prepared, sealed, memberFormFileFromRow(registered), nextPhase);
  };
  privateUploadRetries.set(register, { client, kind: "form", recordId: formId });
  return register(onPhase);
}

async function uploadRegisteredMemberFormFile(client, formId, prepared, sealed, row, onPhase) {
  const reconcile = async (onPhase) => {
    notifyPhase(onPhase, "checking");
    try {
      await requestPrivateFileInspection(client, "form", row.id);
    } catch (error) {
      if (error instanceof PrivateFileError && error.code === "rejected") {
        // A refusal is final: remove the bytes through the existing tombstone
        // path rather than leaving a permanently unusable pending row.
        try { await removeMemberFormFile(client, row); } catch { /* tombstone remains retryable */ }
        notifyPhase(onPhase, "rejected");
        throw privateFileFailure("Attach form file", "rejected", error);
      }
      // Ambiguous: keep the bytes and the pending row, confirm nothing.
      const code = ambiguousCode(error);
      notifyPhase(onPhase, code);
      throw privateFileFailure("Attach form file", code, error);
    }

    // CONFIRMATION IS THE POINT OF NO RETURN FOR THESE BYTES.
    //
    // This path used to remove the row and the object whenever the confirmation
    // threw — including on an ambiguous failure (a dropped response, a statement
    // timeout) where the confirmation may well have COMMITTED. That destroys an
    // attachment the server had already accepted, and it is a decision taken on
    // no evidence. The case and task paths never do it: once confirmation has
    // begun they reconcile instead, retrying once and letting a decided refusal
    // replace an earlier transport error, and the row stays visible as "Upload
    // pending" until the member either retries or removes it deliberately
    // through the tombstone path. The form path now does exactly the same.
    notifyPhase(onPhase, "confirming");
    const confirmed = await confirmUploadedFile(
      client, { label: "Attach form file", confirmRpc: "confirm_member_form_file" }, row.id,
    );
    notifyPhase(onPhase, "done");
    return { ...row, confirmedAt: confirmed?.confirmedAt ?? confirmed?.confirmed_at ?? row.confirmedAt };
  };
  privateUploadRetries.set(reconcile, { client, kind: "form", recordId: formId });
  notifyPhase(onPhase, "uploading");
  let upload;
  try {
    // A sealed FMLA form's attachment is encrypted by the server; the
    // browser never writes its bytes to Storage. A failed send is handled like
    // a refused Storage upload.
    upload = sealed
      ? await uploadSensitiveFormFile(client, row.id, prepared).catch((cause) => ({ error: cause }))
      : await client.storage.from(row.bucketId).upload(row.objectName, prepared, {
        contentType: row.mimeType,
        upsert: false,
      });
  } catch (cause) {
    const error = new MemberApiError("Attach form file", cause);
    error.retryUpload = reconcile;
    throw error;
  }
  if (upload.error) {
    let removed = false;
    try {
      const receipt = await removeMemberFormFile(client, row);
      removed = receipt?.id === row.id && receipt?.deleted === true;
    } catch { /* tombstone remains retryable */ }
    const error = sealed && isStepUpRequired(upload.error) ? upload.error : new MemberApiError("Attach form file", upload.error);
    if (!removed) error.retryUpload = reconcile;
    throw error;
  }

  // `register_member_form_file` leaves the row unconfirmed, and the filing
  // surface already renders that as "Upload pending". Inspection therefore
  // sits between the bytes landing and the confirmation that makes the file
  // count towards a submission.

  try {
    return await reconcile(onPhase);
  } catch (error) {
    if (error?.privateFileCode !== "rejected") error.retryUpload = reconcile;
    throw error;
  }
}

// The server marks, deletes and finalizes (api/sensitive-form-files.js),
// because row security hides an unconfirmed object from the member's own
// Storage delete. A failure leaves the removal mark, so trying again finishes it.
export async function removeMemberFormFile(client, fileRow) {
  try {
    return await removeSensitiveFormFile(client, fileRow.id);
  } catch (cause) {
    // A step-up refusal stays recognizable, so the app offers the step-up.
    if (isStepUpRequired(cause)) throw cause;
    throw new MemberApiError("Remove form file", { message: cause?.message || "form-file-removal-unavailable" });
  }
}

export async function memberFormFileBlob(client, fileRow) {
  const sealed = fileRow?.sealed ?? await formIsSealed(client, fileRow?.formId);
  if (!sealed) return privateFileBlob(client, fileRow, "Open form file");
  try { return await downloadSensitiveFormFile(client, fileRow.id); }
  catch (error) {
    if (isStepUpRequired(error)) throw error;
    throw privateFileFailure("Open form file", error?.staleVerdict ? "stale" : "unavailable", error);
  }
}

// The form's template decides whether its attachments are sealed.
async function formIsSealed(client, formId) {
  const result = await client.from("member_forms").select("template_key").eq("id", formId).maybeSingle();
  if (result.error || !result.data) throw new MemberApiError("Form", result.error || { message: "form unavailable" });
  return SEALED_FORM_TEMPLATE_KEYS.has(result.data.template_key);
}

// Alliance co-signers (P4b) — every write goes through a security-definer RPC;
// member_form_cosigners grants SELECT only. invite_cosigner returns a uniform
// {status:'invited'} whether or not the email maps to a member (no membership
// oracle); respond_to_cosign accepts/declines; withdraw_cosign revokes an
// accepted co-signature. cosign_invite_preview is the pre-accept, summary-only
// read for an invitee (never the narrative/affected/remedy PII).
export async function inviteCosigner(client, formId, email) {
  return expectWrite(await client.rpc("invite_cosigner", { p_form_id: formId, p_email: (email || "").trim() }), "Co-signer");
}

// An accept names the preview it was shown (reviewDigest); a refusal
// (PT409 cosign_changed_since_preview) means the filer changed the grievance
// after that preview and nothing was co-signed. A digest exists only when the
// server's own preview issued one, so the server has the migration that
// compares it: an issued digest is always sent and never dropped on a retry
// (a PGRST202 then means a stale schema cache, not a missing function). With no digest (a server before 20261113122700)
// the accept goes as before.
export async function respondToCosign(client, formId, accept, signature = null, consent = false, reviewDigest = null) {
  return expectWrite(await client.rpc("respond_to_cosign", {
    p_form_id: formId,
    p_accept: accept,
    ...(accept ? signatureRpcArgs(signature) : { p_strokes: null }),
    p_consent: accept ? consent === true : false,
    ...(accept && typeof reviewDigest === "string" && reviewDigest ? { p_expected_digest: reviewDigest } : {}),
  }), "Co-signer");
}

// The refusal respond_to_cosign gives when the grievance changed after the
// co-signer's preview.
export function isCosignChangedSincePreview(error) {
  return typeof error?.details === "string" && error.details.trim() === "cosign_changed_since_preview";
}

export async function withdrawCosign(client, formId) {
  return expectWrite(await client.rpc("withdraw_cosign", { p_form_id: formId }), "Co-signer");
}

export async function cosignInvitePreview(client, formId) {
  return expectWrite(await client.rpc("cosign_invite_preview", { p_form_id: formId }), "Co-signer");
}

// Steward desk reads run only for steward-role accounts, from the steward
// view itself — a failure here renders an inline error card and never blanks
// the member app. Queries never select read_at (no presence tracking) or
// handled_by/created_by identities.
//
// UB-DESK-01: every desk list is a server-side keyset page from the steward
// list_* RPCs — the coordinator plane's list_coordinator_cases treatment —
// with search/filter/sort evaluated in SQL so a match can never hide past a
// client cap, and the TRUE filtered total riding each page so the view says
// "showing N of M" instead of presenting a slice as the chapter. The old
// flat fetches capped at 200 requests / 100 conversations / 600 messages /
// 20 broadcasts / 100 forms are gone, and the KPI tiles now come from
// get_steward_desk_kpis over the same RLS the pages read through — they were
// previously counted off the capped slices themselves.
const STEWARD_REQUEST_PAGE = 100;
const STEWARD_THREAD_PAGE = 50;
const STEWARD_FORM_PAGE = 50;
const STEWARD_BROADCAST_PAGE = 20;
const STEWARD_MESSAGE_PAGE = 50;
const STEWARD_MESSAGE_CAP = 200;
// Appointments panel pages (sol PR #734 F9): the desk blob carries page one
// of each list plus the TRUE windowed total; list_steward_appointments walks
// the rest. Both clamps mirror the SQL caps.
const STEWARD_APPT_UPCOMING_PAGE = 50;
const STEWARD_APPT_RECENT_PAGE = 20;

// A short page ends the walk; a full page's cursor is the keyset position of
// its last RAW rpc row (same contract as coordinatorCursor below).
function stewardPageCursor(rows, pageSize, pick) {
  if (rows.length < pageSize) return null;
  return pick(rows[rows.length - 1]);
}

// total_count rides every row of a page. An empty FIRST page is honestly a
// zero-match total; an empty later page keeps the caller's running total
// (that only happens when the previous page ended exactly on the boundary).
function stewardPageTotal(rows, cursor = null) {
  if (rows.length) return Number(rows[0].total_count) || 0;
  return cursor ? null : 0;
}

function shapeStewardRequestRows(rows, lessonById) {
  return rows.map((item) => ({
    id: item.id,
    memberName: item.member_name || "Member",
    memberInitials: item.member_initials || "M",
    lessonLabel: item.lesson_id ? lessonById.get(item.lesson_id) || item.lesson_id : "",
    // The lesson id lets the desk name a known topic in the language on screen; the stored label stays English, as a join key.
    lessonId: item.lesson_id ?? null,
    // The requesting member, so the detail can offer that member's open case.
    userId: item.user_id ?? null,
    status: item.status,
    createdAt: item.created_at,
    // Only older servers omit the field. Null means no visible link.
    ...(Object.hasOwn(item, "emergency_checklist_id")
      ? { alertId: item.emergency_checklist_id || null, alertOpen: item.alert_open === true }
      : {}),
  }));
}

// Which of these requests this Steward holds open, and the conversation
// each one already has. The table does not say who holds a request (handled_by
// is not readable); this call names the caller's own and nobody else's, and it
// names a conversation only for the request it belongs to, never by member or
// name. Until the migration is applied the call is missing (PGRST202, 42883),
// and after a failed or late read nothing is known: both leave the message box
// away rather than offer a send the server would refuse. `read` bounds the
// wait: the rows are never held back for this answer.
async function readHeldRequests(client, rows, read) {
  const held = new Map();
  const ids = (rows ?? []).filter((row) => row.status === "acknowledged" && typeof row.id === "string" && row.id.trim()).map((row) => row.id);
  if (!ids.length) return held;
  try {
    const result = await read(client.rpc("list_steward_requests_i_hold", { p_request_ids: ids }));
    if (result?.error || !Array.isArray(result?.data)) return held;
    for (const entry of result.data) {
      const id = entry?.request_id;
      const chat = entry?.conversation_id;
      if (!ids.includes(id) || held.has(id) || (chat !== null && (typeof chat !== "string" || !/^[a-zA-Z0-9-]+$/u.test(chat)))) return new Map();
      held.set(id, chat);
    }
  } catch {
    return new Map();
  }
  return held;
}

const markHeldRequests = (rows, held) => rows.map((row) => (row.status === "acknowledged" && held.has(row.id)
  ? { ...row, heldByMe: true, conversationId: held.get(row.id) } : row));

function shapeStewardThreadRows(rows) {
  return rows.map((item) => ({
    id: item.id,
    memberName: item.member_name || "Member",
    memberInitials: item.member_initials || "M",
    // The RPC returns null for no row and an empty body for a tombstone.
    preview: item.last_body ?? null,
    updatedAt: item.updated_at,
    awaitingReply: item.last_sender_kind === "member",
    messageCount: Number(item.message_count) || 0,
  }));
}

function shapeStewardBroadcastRows(rows, readCountById) {
  return rows.map((item) => ({
    id: item.id,
    sender: item.sender,
    title: item.title,
    body: item.body,
    publishedAt: item.published_at,
    locale: item.locale || "en",
    // list_steward_broadcasts returns the audience the row was published
    // against so the desk shows the boundary rather than assuming one.
    audience: item.audience_scope || null,
    chapterId: item.chapter_id || null,
    retracted: Boolean(item.retracted_at),
    readCount: readCountById.get(item.id) ?? null,
  }));
}

// Read counts for exactly the broadcasts on this page: the original
// get_broadcast_read_counts() is pinned to the newest 20 rows, so a paged or
// searched broadcast beyond that silently lost its count. Additive — a failed
// read renders "not counted" (null), never zero.
async function stewardBroadcastReadCounts(client, rows) {
  if (!rows.length) return new Map();
  const result = await client.rpc("get_broadcast_read_counts_for", { p_broadcast_ids: rows.map((item) => item.id) });
  const counts = softData(result, "Broadcast read counts", []);
  return new Map(counts.map((item) => [item.broadcastId, item.readCount]));
}

export async function getBroadcastReadCounts(client) {
  const rows = requireData(await client.rpc("get_broadcast_read_counts"), "Broadcast read counts");
  return Array.isArray(rows) ? rows : [];
}

// Accepted co-signers and their display names, scoped to exactly the forms on
// this page — the old desk fetched a global 200-cap co-signer list that could
// starve a form deep in a busy chapter. Both lookups stay additive ([] on
// error) like the co-signer read always was.
async function shapeStewardFormRows(client, rows, read = (request) => request) {
  const plainAnswers = await hydrateSealedFormAnswers(client, []);
  const formIds = rows.map((item) => item.id);
  // Hydrate only IDs the existing RLS-backed, paged inbox already admitted.
  // This does not filter or replace that inbox when unit metadata is offline.
  const [scopes, cosignerResult] = formIds.length
    ? await Promise.all([
      read(client.from("member_forms").select("id,settings_scope").in("id", formIds)),
      read(client.from("member_form_cosigners").select("id,form_id,cosigner_user_id,status").eq("status", "accepted").in("form_id", formIds)),
    ])
    : [null, { data: [], error: null }];
  const scopeById = new Map((scopes?.data || []).map((row) => [row.id, row.settings_scope]));
  const cosignerRows = softData(cosignerResult, "Form co-signers", []);
  const cosignerIds = [...new Set(cosignerRows.map((row) => row.cosigner_user_id).filter(Boolean))];
  const profilesResult = cosignerIds.length
    ? await read(client.from("member_profiles").select("id,full_name").in("id", cosignerIds))
    : { data: [], error: null };
  const profiles = softData(profilesResult, "Co-signer names", []);
  const nameById = new Map(profiles.map((item) => [item.id, item.full_name]));
  const cosignersByForm = new Map();
  for (const row of cosignerRows) {
    if (!cosignersByForm.has(row.form_id)) cosignersByForm.set(row.form_id, []);
    cosignersByForm.get(row.form_id).push({ id: row.id, name: nameById.get(row.cosigner_user_id) || "A member" });
  }
  return rows.map((item) => ({
    id: item.id,
    userId: item.user_id,
    memberName: item.member_name || "Member",
    memberInitials: item.member_initials || "M",
    templateKey: item.template_key,
    templateVersion: item.template_version ?? 1,
    ...formTemplateScopeField(item),
    unitName: scopeById.get(item.id)?.unitName ?? null,
    status: item.status,
    ...(listedFormAnswers(item) ?? plainAnswers(item)),
    submittedAt: item.submitted_at,
    cosigners: cosignersByForm.get(item.id) || [],
  }));
}

// Shared President-review index for every staff casework surface (SOL-
// 20260813-07). Attribution is a name AND a date: a row missing either is
// dropped rather than rendered as "Reviewed by President · ", because half a
// sentence on a casework surface is worse than no line at all. A failed read
// yields an empty index, so the detail omits the line instead of claiming the
// case was never reviewed. The rows come newest first and a case can have
// several; the line names the newest, and if the newest reviewer is
// no longer named, we omit the line rather than showing an older one.
function vpReviewsByCase(result, label) {
  const rows = softFailed(result, label) || !Array.isArray(result?.data) ? [] : result.data;
  const byCase = new Map();
  for (const row of rows) {
    if (!row?.caseId || !row.reviewedAt || byCase.has(row.caseId)) continue;
    byCase.set(row.caseId, row.reviewerName ? { reviewerName: row.reviewerName, reviewedAt: row.reviewedAt } : null);
  }
  return byCase;
}

// The desk returns bigint counts (also serialized as digits). An absent
// field is not a measured zero or evidence of a privacy hold.
function stewardDeskCount(value) {
  const count = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

function stewardDeskKpis(result, scopedMembers, estimated) {
  const exact = typeof scopedMembers === "number";
  const membersCovered = exact ? scopedMembers
    : softFailed(estimated, "Member head count") ? null : estimated.count ?? null;
  const coverage = {
    membersCovered,
    ...(!exact && membersCovered !== null ? { membersCoveredIsEstimate: true } : {}),
  };
  const row = softFailed(result, "Desk KPIs") ? null : result.data?.[0];
  if (!row) return { openRequests: null, ...coverage, awaitingReply: null, broadcasts30d: null, unavailable: true };
  const openRequests = stewardDeskCount(row.open_requests);
  const awaitingReply = stewardDeskCount(row.awaiting_reply);
  const broadcasts30d = stewardDeskCount(row.broadcasts_30d);
  return {
    openRequests,
    ...coverage,
    awaitingReply,
    broadcasts30d,
    ...([openRequests, awaitingReply, broadcasts30d].includes(null) ? { unavailable: true } : {}),
  };
}

export async function loadStewardDesk(client, { overviewOnly = false, requestsOnly = false, caseloadOnly = false } = {}) {
  // One budget for all read waves: a slow optional section must not exhaust
  // the shell's 10s deadline or turn the other queues into an empty desk.
  const deadline = Date.now() + 6_000;
  const read = (request) => withSoftRpcDeadline(
    Promise.resolve(request).catch((error) => ({ data: null, error })),
    Math.max(0, deadline - Date.now()),
  );
  const readValue = async (request, fallback) => softData(await read(
    Promise.resolve(request).then((data) => ({ data, error: null })),
  ), "Desk details", fallback);
  // Caseload scope (UB-CASE-05) needs the caller's uid before the fan-out.
  // getSession reads the local session — no extra round-trip. Optional-chained
  // so auth-less stub clients degrade to an empty caseload instead of throwing.
  const session = await read(client.auth?.getSession?.());
  if (session?.error) throw new MemberApiError("Steward session", session.error);
  const uid = session?.data?.session?.user?.id ?? null;
  // The overview shows summary tiles and links, not the queues behind those
  // links. Keep their fan-out off its critical path. Opening a desk page
  // performs the complete load below, including all queue enrichments.
  if (overviewOnly) {
    const [kpis, scoped] = await Promise.all([
      read(withSoftRpcDeadline(client.rpc("get_steward_desk_kpis"), 4_000)),
      read(client.rpc("get_steward_chapter_member_count")),
    ]);
    const scopedMembers = softFailed(scoped, "Chapter member count") ? null : scoped.data;
    const estimated = typeof scopedMembers === "number" ? null
      : await read(client.from("member_profiles").select("id", { count: "estimated", head: true }));
    return { queue: [], threads: [], broadcasts: [], formsInbox: [], caseload: [],
      kpis: stewardDeskKpis(kpis, scopedMembers, estimated) };
  }
  // Member requests still needs the caseload for its linked-case action.
  // Your caseload needs only its cases and case details. Neither focused
  // page needs to wait for forms, conversations, broadcasts or workload.
  const skipQueue = { data: [], error: null };
  const otherQueue = (request) => requestsOnly || caseloadOnly ? skipQueue : request();
  const requestQueue = (request) => caseloadOnly ? skipQueue : request();
  const formsRequest = read(otherQueue(() => client.rpc("list_steward_forms", { p_status: "all", p_search: null, p_sort: "oldest", p_limit: STEWARD_FORM_PAGE })));
  // Start dependent reads as soon as the form page arrives, independently
  // of workload/KPI/case reads. The same deadline bounds each additive lookup:
  // missing co-signers or names must never discard an authorized form page.
  const formsInboxRequest = formsRequest.then((result) =>
    shapeStewardFormRows(client, result.error ? [] : result.data ?? [], read));
  // The same rule for every enrichment: each starts when its own source read
  // settles, so a slow optional read (workload intelligence) can never spend
  // the shared budget the caseload names and timelines, broadcast read counts
  // or legal holds still need.
  const threadsRequest = read(otherQueue(() => client.rpc("list_steward_conversations", { p_filter: "all", p_search: null, p_limit: STEWARD_THREAD_PAGE })));
  const broadcastsRequest = read(otherQueue(() => client.rpc("list_steward_broadcasts", { p_filter: "all", p_search: null, p_limit: STEWARD_BROADCAST_PAGE })));
  const caseSelect = "id,user_id,chapter_id,reference,title,deadline,case_type,articles,step,status,updated_at,assigned_at,coordinator_name,time_zone,organization_id";
  // Assignee-scoped caseload (UB-CASE-05): RLS widens steward reads to
  // exactly steward_user_id = auth.uid(); the .eq is the client half of the
  // same predicate, and .neq(user_id) keeps a self-assigned steward's OWN
  // member case out of the desk — it stays a member-surface case. Two
  // windows so each cap's server order matches the queue's display order
  // (sol round 2): active cases by soonest dated deadline then recency,
  // resolved cases by recency alone — a cap can only ever shed the least
  // urgent active tail or the oldest resolved tail.
  // The id is each window's final tiebreak, the order the alternate case
  // desk's later pages (src/lib/caseDeskApi.js) continue on.
  // Each window fetches ONE row past its cap: an overflow row PROVES
  // truncation (sol round 3 — hitting the cap exactly must not claim more
  // cases exist), and the extra row is sliced off before rendering.
  const readCaseWindow = (scope) => {
    if (!uid) return Promise.resolve({ data: [], error: null });
    const query = (columns) => scope(client.from("member_cases").select(columns).eq("steward_user_id", uid).neq("user_id", uid));
    return read(Promise.resolve(query(caseSelect)).then((result) =>
      missingTimeZoneColumn(result.error ?? result.refreshFailure)
        ? retryAfterProbe(result, () => query(withoutTimeZoneColumn(caseSelect)))
        : result));
  };
  const activeCasesRequest = readCaseWindow((query) => query.eq("status", "active").order("deadline", { ascending: true, nullsFirst: false }).order("updated_at", { ascending: false }).order("id", { ascending: true }).limit(201));
  const resolvedCasesRequest = readCaseWindow((query) => query.eq("status", "resolved").order("updated_at", { ascending: false }).order("id", { ascending: true }).limit(51));
  const caseWindowsRequest = Promise.all([activeCasesRequest, resolvedCasesRequest]).then(async ([active, resolved]) => {
    const unavailable = !uid
      || softFailed(active, "Steward caseload (active)")
      || softFailed(resolved, "Steward caseload (resolved)");
    // Without a sign-in, or refused: nothing read before may stay on the desk.
    const refused = !uid || [active, resolved].some((result) => result.error && readAccessEnded(result.error, result.status));
    // Narrower, for the words typed in those cases: only a refusal of
    // this person, not one of a sign-in that is missing, unrenewed or not full.
    const refusal = [active, resolved].find((result) => reloadAccessEnded(result.error))?.error;
    const ended = Boolean(refusal) && reloadAccessEnded(await askedAgain(client, refusal, reloadAccessEnded, Math.max(1, deadline - Date.now())));
    const activeAll = unavailable ? [] : active.data ?? [];
    const resolvedAll = unavailable ? [] : resolved.data ?? [];
    return { unavailable, refused, ended, activeAll, resolvedAll, rows: [...activeAll.slice(0, 200), ...resolvedAll.slice(0, 50)] };
  });
  const caseClocksRequest = caseWindowsRequest.then(({ rows }) => {
    // The Member requests page reads no step deadlines: its rows say so (stepDeadlinesUnread).
    if (requestsOnly) return [];
    // Keep each query's case-id filter bounded and reuse the paged clock read
    // from My cases. The existing deadline RLS applies to every batch.
    const batchSize = 100;
    const caseIds = rows.filter((item) => item.status === "active").map((item) => item.id);
    return Promise.all(Array.from({ length: Math.ceil(caseIds.length / batchSize) }, (_, i) =>
      read(readOpenStepDeadlines(client, caseIds.slice(i * batchSize, (i + 1) * batchSize), { requireComplete: true }))
        .then((result) => ({ ...result, caseIds: caseIds.slice(i * batchSize, (i + 1) * batchSize) }))));
  });
  // Resolve names only for the members the caseload references — a bounded
  // primary-key lookup. The four paged queues carry member_name/initials in
  // their own rows now (the RPC join runs under the same profile RLS), so the
  // desk no longer fans out a second lookup for them.
  const caseProfilesRequest = caseWindowsRequest.then(({ rows }) => {
    const referencedIds = [...new Set(rows.map((item) => item.user_id))];
    return referencedIds.length
      ? read(client.from("member_profiles").select("id,full_name,initials,member_since").in("id", referencedIds))
      : { data: [], error: null };
  });
  const caseChaptersRequest = caseWindowsRequest.then(({ rows }) => {
    const chapterIds = [...new Set(rows.map((item) => item.chapter_id).filter(Boolean))];
    return chapterIds.length
      ? read(client.from("chapters").select("id,name").in("id", chapterIds))
      : { data: [], error: null };
  });
  // Case timelines for the detail view through the same invoker RPC the
  // coordinator desk uses (sol round 2): per-case newest-kept windows plus
  // the TRUE per-case total, so one busy case can never starve another's
  // history and an empty array genuinely means "never updated". RLS (the
  // new assignee policies) still decides row visibility. Batched at 40 ids
  // (40 × 20 = 800 rows) because PostgREST's max_rows = 1000 would silently
  // drop later cases' rows AND totals from one oversized call (sol round 3).
  const caseUpdatesRequest = caseWindowsRequest.then(({ rows }) => {
    const caseIds = rows.map((item) => item.id);
    return Promise.all(
      Array.from({ length: Math.ceil(caseIds.length / 40) }, (_, i) =>
        read(client.rpc("list_case_latest_updates", { p_case_ids: caseIds.slice(i * 40, i * 40 + 40), p_per_case: 20 }))),
    );
  });
  // Read counts for exactly the loaded broadcast page.
  const readCountRequest = broadcastsRequest.then((result) =>
    readValue(stewardBroadcastReadCounts(client, softData(result, "Broadcasts", [])), new Map()));
  const legalHoldsRequest = threadsRequest.then((result) =>
    readValue(loadConversationLegalHolds(client, softData(result, "Member conversations", []).map((row) => row.id)), null));
  const requestRowsRequest = read(requestQueue(() => client.rpc("list_steward_requests", { p_status: "all", p_search: null, p_sort: "newest", p_limit: STEWARD_REQUEST_PAGE })));
  const heldRequest = requestRowsRequest.then((result) => readHeldRequests(client, result?.error ? [] : result?.data, (request) => read(withSoftRpcDeadline(request, 5_000))));
  const requests = await Promise.all([
    requestRowsRequest,
    threadsRequest,
    broadcastsRequest,
    requestQueue(() => withSoftRpcDeadline(client.rpc("get_steward_desk_kpis"), 4_000)),
    requestQueue(() => client.from("member_rights_lessons").select("id,label")),
    // A separate visible-profile estimate in case the Steward scope read fails.
    requestQueue(() => client.from("member_profiles").select("id", { count: "estimated", head: true })),
    formsRequest,
    // Exact count across this caller’s Steward-visible scope.
    requestQueue(() => client.rpc("get_steward_chapter_member_count")),
    // All template versions, so the review dialog renders each form under the
    // EXACT schema version it was filed with. Both names, so the Forms review
    // names each form in the language on screen. Additive — [] on error.
    otherQueue(() => fetchAllFormTemplates(client, "key,version,label_en,label_es,field_schema,organization_id")),
    // Additive aggregate plane: a rollout/read error degrades this panel only,
    // never the load-bearing request, conversation, form, or case queues.
    otherQueue(() => client.rpc("get_steward_workload_intelligence", { p_weeks: 12 })),
    // President review attribution for the caseload dialog (SOL-20260813-07).
    // The RPC has always authorized stewards; only the President's own plane
    // read it. Additive — an error leaves every case's `review` null and the
    // dialog omits the line.
    client.rpc("list_vp_case_reviews"),
  ].map(read));
  // Refused authorization remains fatal. Transient per-queue errors are
  // explicit unavailable states, never fabricated empty lists or counts.
  for (const result of [requests[0], requests[1], requests[2], requests[6]]) {
    if (["42501", "28000", "28P01", "PGRST301", "PGRST302", "PGRST303"].includes(result.error?.code)) {
      throw await askedAgain(client, new MemberApiError("Steward desk", result.error), reloadAccessEnded, Math.max(1, deadline - Date.now()));
    }
  }
  const requestsUnavailable = softFailed(requests[0], "Steward requests");
  const threadsUnavailable = softFailed(requests[1], "Member conversations");
  const broadcastsUnavailable = softFailed(requests[2], "Broadcasts");
  const formsUnavailable = softFailed(requests[6], "Forms inbox");
  const requestRowsRaw = requestsUnavailable ? [] : requests[0].data ?? [];
  const threadRowsRaw = threadsUnavailable ? [] : requests[1].data ?? [];
  const broadcastRowsRaw = broadcastsUnavailable ? [] : requests[2].data ?? [];
  // Tiles never count off the first page (UB-DESK-01), but a failed KPI read, or
  // one slower than 4 s, no longer holds or fails the queues: the tiles read "—".
  const lessons = softData(requests[4], "Rights lessons", []);
  const formRowsRaw = formsUnavailable ? [] : requests[6].data ?? [];
  const scopedMembers = softFailed(requests[7], "Chapter member count") ? null : requests[7].data;
  const formTemplateVersions = softData(requests[8], "Form template registry", []);
  // Unavailable is rendered as an explicit notice, never as an empty caseload
  // — "no cases assigned" must not be the face of a failed read, and a
  // missing session (uid null: the scope predicate cannot even be stated) is
  // unavailable too, not a claim of zero assignments.
  const { unavailable: caseloadUnavailable, refused: caseloadRefused, ended: caseloadEnded, activeAll, resolvedAll } = await caseWindowsRequest;
  // The 201st/51st row proves overflow; it never renders. The disclosure
  // carries the REAL loaded counts, so "exactly 200 active" without overflow
  // stays an honest full list, not a false truncation claim.
  const activeCaseRows = activeAll.slice(0, 200);
  const resolvedCaseRows = resolvedAll.slice(0, 50);
  const caseRows = [...activeCaseRows, ...resolvedCaseRows];
  const activeCaseloadTruncated = activeAll.length > 200;
  const caseloadTruncated = activeCaseloadTruncated || resolvedAll.length > 50;
  const caseloadWindow = { active: activeCaseRows.length, resolved: resolvedCaseRows.length };
  const intelligenceResult = requests[9];
  const workloadIntelligence = softFailed(intelligenceResult, "Workload intelligence")
    || !intelligenceResult.data || Array.isArray(intelligenceResult.data)
    ? { available: false, reason: "read_error" }
    : intelligenceResult.data;
  const reviewByCase = vpReviewsByCase(requests[10], "President case reviews");

  const [profilesResult, chapterNamesResult, caseUpdatesResult, readCountById, caseClocksResult] = await Promise.all([
    caseProfilesRequest, caseChaptersRequest, caseUpdatesRequest, readCountRequest, caseClocksRequest,
  ]);
  // A failed step-deadline batch is said (caseClocksUnavailable),
  // not hidden. Every batch that was read keeps its deadlines, as before; only
  // the cases of a failed batch fall back to their own deadline. The desk says
  // some step deadlines could not load, and the steward's Home countdown says
  // it could not load.
  const failedClockBatches = caseClocksResult.map((batch) => softFailed(batch, "Caseload step deadlines"));
  const caseClocksUnavailable = failedClockBatches.some(Boolean);
  // The cases whose step deadlines were read, with or without a result: for any
  // other open case, "none recorded" is not known.
  const casesWithClocks = new Set(caseClocksResult.flatMap((batch, index) => (failedClockBatches[index] ? [] : batch.caseIds)));
  const caseClocks = caseClocksResult.flatMap((batch, index) => (failedClockBatches[index] ? [] : batch.data ?? []));
  // A failed name lookup is its own state, never the generic "Member" a
  // profile without a name gets.
  const caseNamesUnavailable = softFailed(profilesResult, "Member roster");
  const profiles = caseNamesUnavailable ? [] : profilesResult.data ?? [];
  const chapterNameById = new Map((softData(chapterNamesResult, "Caseload chapters", []) || []).map((item) => [item.id, item.name]));
  // A failed timeline read must not masquerade as "no updates yet" — it
  // surfaces to the dialog as its own honest copy.
  const caseUpdatesUnavailable = caseUpdatesResult.some((batch) => softFailed(batch, "Caseload updates"));
  const caseUpdates = caseUpdatesUnavailable ? [] : caseUpdatesResult.flatMap((batch) => batch.data ?? []);

  const profileById = new Map(profiles.map((item) => [item.id, item]));
  const lessonById = new Map(lessons.map((item) => [item.id, item.label]));
  // The RPC returns each case's kept window chronologically plus its true
  // total; only the case owner can author updates, so attribution is the
  // member's, not the caller's.
  const updatesByCase = new Map();
  const updateTotalsByCase = new Map();
  for (const row of caseUpdates) {
    if (!updatesByCase.has(row.case_id)) updatesByCase.set(row.case_id, []);
    updatesByCase.get(row.case_id).push({ id: row.id, body: row.body, createdAt: row.created_at, mentions: row.mentions || [] });
    updateTotalsByCase.set(row.case_id, Number(row.total_count) || 0);
  }
  // Queue order: active before resolved; active by soonest deadline with
  // undated cases after dated ones; ties and resolved cases by recency.
  const caseloadRows = withNextDeadlines(caseRows, caseClocks).sort((a, b) => {
    if (a.status !== b.status) return a.status === "active" ? -1 : 1;
    const aDue = a.nextDeadline?.dueOn ?? a.deadline;
    const bDue = b.nextDeadline?.dueOn ?? b.deadline;
    if (a.status === "active" && aDue !== bDue) {
      if (!aDue) return 1;
      if (!bDue) return -1;
      return aDue < bDue ? -1 : 1;
    }
    return new Date(b.updated_at) - new Date(a.updated_at);
  });
  // Each page's forms resolve their co-signers in the shared shaping helper,
  // scoped to exactly the page's form ids.
  const [formsInbox, legalHolds] = await Promise.all([
    formsInboxRequest,
    legalHoldsRequest,
  ]);

  return {
    caseload: caseloadRows.map((item) => ({
      id: item.id,
      subjectUserId: item.user_id,
      memberName: caseNamesUnavailable ? "Name unavailable" : profileById.get(item.user_id)?.full_name || "Member",
      memberInitials: caseNamesUnavailable ? "?" : profileById.get(item.user_id)?.initials || "M",
      memberNameUnavailable: caseNamesUnavailable,
      memberNameMissing: !caseNamesUnavailable && !profileById.get(item.user_id)?.full_name,
      reference: item.reference,
      title: item.title,
      caseType: item.case_type,
      articles: item.articles,
      step: item.step,
      status: item.status,
      deadline: item.deadline,
      nextDeadline: item.nextDeadline,
      ...(item.status === "active" && !casesWithClocks.has(item.id) ? { stepDeadlinesUnread: true } : {}),
      nextDeadlineCandidates: item.nextDeadlineCandidates,
      timeZone: item.time_zone ?? null,
      updatedAt: item.updated_at,
      assignedAt: item.assigned_at,
      coordinatorName: item.coordinator_name,
      // No assigneeId/assigneeName on purpose: this window is exactly
      // steward_user_id = auth.uid(), so every row has the same assignee (the
      // reader) and coordinator_name is the case's COORDINATOR, not its
      // assignee. The shared case list hides its assignee facet rather than
      // offer a filter that would name the wrong person.
      chapterId: item.chapter_id || "",
      organizationId: item.organization_id ?? null,
      chapterName: chapterNameById.get(item.chapter_id) || "",
      updates: updatesByCase.get(item.id) || [],
      updatesTotal: updateTotalsByCase.get(item.id) ?? 0,
      // Raw timestamp: the steward dialog formats its own dates (shortDate),
      // unlike the coordinator loader which ships labels.
      review: reviewByCase.get(item.id) || null,
    })),
    caseloadUnavailable,
    ...(caseloadRefused ? { caseloadRefused: true } : {}),
    ...(caseloadEnded ? { caseloadEnded: true } : {}),
    caseClocksUnavailable,
    caseloadTruncated,
    activeCaseloadTruncated,
    caseloadWindow,
    caseUpdatesUnavailable,
    workloadIntelligence,
    requestsUnavailable,
    threadsUnavailable,
    broadcastsUnavailable,
    formsUnavailable,
    queue: markHeldRequests(shapeStewardRequestRows(requestRowsRaw, lessonById), await heldRequest),
    queueCursor: stewardPageCursor(requestRowsRaw, STEWARD_REQUEST_PAGE, (last) => ({ createdAt: last.created_at, id: last.id })),
    queueTotal: requestsUnavailable ? null : stewardPageTotal(requestRowsRaw),
    threads: shapeStewardThreadRows(threadRowsRaw).map((row) => ({ ...row, legalHold: legalHolds?.get(row.id)?.held ?? null })),
    threadsCursor: stewardPageCursor(threadRowsRaw, STEWARD_THREAD_PAGE, (last) => ({ updatedAt: last.updated_at, id: last.id })),
    threadsTotal: threadsUnavailable ? null : stewardPageTotal(threadRowsRaw),
    broadcasts: shapeStewardBroadcastRows(broadcastRowsRaw, readCountById),
    broadcastsCursor: stewardPageCursor(broadcastRowsRaw, STEWARD_BROADCAST_PAGE, (last) => ({ publishedAt: last.published_at, id: last.id })),
    broadcastsTotal: broadcastsUnavailable ? null : stewardPageTotal(broadcastRowsRaw),
    formsInbox,
    formsCursor: stewardPageCursor(formRowsRaw, STEWARD_FORM_PAGE, (last) => ({ submittedAt: last.submitted_at, id: last.id })),
    formsTotal: formsUnavailable ? null : stewardPageTotal(formRowsRaw),
    formTemplateVersions,
    kpis: stewardDeskKpis(requests[3], scopedMembers, requests[5]),
  };
}

// Server-filtered pages for the desk's four queues — the keyset walk plus the
// search/filter/sort UB-DESK-01 requires, every clamp mirroring its SQL cap
// so a full page can never look short and strand the rest of the chapter
// behind an unreachable boundary (the list_coordinator_cases lesson). Each
// pager returns { rows, nextCursor, total }: total is the TRUE filtered count
// (null only on an empty later page, where the caller already knows it).
export async function loadStewardRequests(client, { status = "all", search = "", sort = "newest", cursor = null, limit = STEWARD_REQUEST_PAGE } = {}) {
  const pageSize = Math.min(Math.max(Number(limit) || STEWARD_REQUEST_PAGE, 1), STEWARD_REQUEST_PAGE);
  const pageRequest = Promise.resolve(
    client.rpc("list_steward_requests", {
      p_status: status,
      p_search: search.trim() || null,
      p_sort: sort,
      p_after_created: cursor?.createdAt ?? null,
      p_after_id: cursor?.id ?? null,
      p_limit: pageSize,
    }),
  );
  const [pageResult, lessonsResult, held] = await Promise.all([
    pageRequest,
    // Lesson labels resolve per page — the lessons table is a tiny bounded
    // catalogue, and a standalone pager must not depend on desk state.
    client.from("member_rights_lessons").select("id,label"),
    // A failed page says so itself, below.
    pageRequest.then((result) => readHeldRequests(client, result?.error ? [] : result?.data, (request) => withSoftRpcDeadline(request, 5_000)), () => new Map()),
  ]);
  const rows = requireData(pageResult, "Steward requests");
  const lessons = softData(lessonsResult, "Rights lessons", []);
  const lessonById = new Map(lessons.map((item) => [item.id, item.label]));
  return {
    rows: markHeldRequests(shapeStewardRequestRows(rows, lessonById), held),
    nextCursor: stewardPageCursor(rows, pageSize, (last) => ({ createdAt: last.created_at, id: last.id })),
    total: stewardPageTotal(rows, cursor),
  };
}

export async function loadStewardThreads(client, { filter = "all", search = "", cursor = null, limit = STEWARD_THREAD_PAGE } = {}) {
  const pageSize = Math.min(Math.max(Number(limit) || STEWARD_THREAD_PAGE, 1), STEWARD_THREAD_PAGE);
  const result = await client.rpc("list_steward_conversations", {
    p_filter: filter,
    p_search: search.trim() || null,
    p_after_updated: cursor?.updatedAt ?? null,
    p_after_id: cursor?.id ?? null,
    p_limit: pageSize,
  });
  const rows = requireData(result, "Member conversations");
  // Preservation-order marker for exactly this page's rows. Additive: a
  // failed or missing status read leaves the flag null ("unknown"), which the
  // desk renders as no chip rather than as "not held".
  const holds = await loadConversationLegalHolds(client, rows.map((item) => item.id));
  return {
    rows: shapeStewardThreadRows(rows).map((row) => ({ ...row, legalHold: holds ? holds.get(row.id)?.held === true : null })),
    nextCursor: stewardPageCursor(rows, pageSize, (last) => ({ updatedAt: last.updated_at, id: last.id })),
    total: stewardPageTotal(rows, cursor),
  };
}

// ---------------------------------------------------------------------------
// Conversation legal holds (preservation orders).
// ---------------------------------------------------------------------------
// The database has enforced holds since
// an unreleased public.member_message_legal_holds row refuses every redaction
// path, including retention. These are the first client callers. Authorization
// stays server-side: the status RPC discloses only what the caller may see
// (held yes/no for staff who can see the conversation; reason and date for an
// organization admin) and the two writers re-check the admin grant, the MFA
// assurance boundary and the tenant scope themselves.

function shapeLegalHoldRow(row) {
  return {
    conversationId: row.conversation_id,
    held: row.held === true,
    reasonCode: row.reason_code || null,
    placedAt: row.placed_at || null,
    canManage: row.can_manage === true,
  };
}

// Map of conversationId -> status for up to 100 ids, or null when the read
// failed (so a caller can tell "unknown" from "not held"). An empty id list
// makes no request.
export async function loadConversationLegalHolds(client, conversationIds) {
  const ids = [...new Set((conversationIds || []).filter(Boolean))].slice(0, 100);
  if (ids.length === 0) return new Map();
  let result;
  try {
    result = await client.rpc("get_member_conversation_legal_holds", { p_conversation_ids: ids });
  } catch (error) {
    result = { error };
  }
  if (!result || softFailed(result, "Legal hold status")) return null;
  return new Map((result.data || []).map((row) => [row.conversation_id, shapeLegalHoldRow(row)]));
}

// One conversation's status. Throws on a failed read (the dialog shows an
// explicit "could not load" line rather than a silent absence of the marker)
// and resolves null when the conversation is not visible to the caller.
export async function loadConversationLegalHold(client, conversationId) {
  const result = await client.rpc("get_member_conversation_legal_holds", { p_conversation_ids: [conversationId] });
  const rows = requireData(result, "Legal hold status");
  const row = rows.find((item) => item.conversation_id === conversationId);
  return row ? shapeLegalHoldRow(row) : null;
}

export async function placeConversationLegalHold(client, conversationId, reasonCode) {
  if (!LEGAL_HOLD_REASONS.includes(reasonCode)) throw new Error("invalid-legal-hold-reason");
  const data = await expectWrite(
    await client.rpc("place_member_message_legal_hold", { p_conversation_id: conversationId, p_reason_code: reasonCode }),
    "Place legal hold",
  );
  return { held: data?.held === true, reasonCode: data?.reasonCode || reasonCode };
}

export async function releaseConversationLegalHold(client, conversationId) {
  const data = await expectWrite(
    await client.rpc("release_member_message_legal_hold", { p_conversation_id: conversationId }),
    "Release legal hold",
  );
  // released:false is the RPC's honest "there was nothing to release" — an
  // already-released hold, or one in another tenant — not a failure.
  return { released: data?.released === true };
}

// The organization admin's list of active preservation orders.
export async function listLegalHoldConversations(client, { search = "", cursor = 0 } = {}) {
  const offset = Number(cursor) || 0;
  const rows = requireData(await client.rpc("list_legal_hold_conversations", { p_search: search, p_offset: offset }), "Legal hold conversations");
  return {
    rows: rows.slice(0, 25).map((row) => ({ id: row.conversation_id, title: row.conversation_title, memberName: row.member_name })),
    nextCursor: rows.length > 25 ? offset + 25 : null,
  };
}

export async function listOrganizationLegalHolds(client) {
  const rows = requireData(await client.rpc("list_member_message_legal_holds"), "Preservation orders");
  return rows.map((row) => ({
    conversationId: row.conversation_id,
    conversationTitle: row.conversation_title || "",
    memberName: row.member_name || "",
    memberInitials: row.member_initials || "—",
    reasonCode: row.reason_code,
    placedAt: row.placed_at,
  }));
}

export async function loadStewardForms(client, { status = "all", search = "", sort = "oldest", cursor = null, limit = STEWARD_FORM_PAGE } = {}) {
  const pageSize = Math.min(Math.max(Number(limit) || STEWARD_FORM_PAGE, 1), STEWARD_FORM_PAGE);
  const result = await client.rpc("list_steward_forms", {
    p_status: status,
    p_search: search.trim() || null,
    p_sort: sort,
    p_after_submitted: cursor?.submittedAt ?? null,
    p_after_id: cursor?.id ?? null,
    p_limit: pageSize,
  });
  const rows = requireData(result, "Forms inbox");
  return {
    rows: await shapeStewardFormRows(client, rows),
    nextCursor: stewardPageCursor(rows, pageSize, (last) => ({ submittedAt: last.submitted_at, id: last.id })),
    total: stewardPageTotal(rows, cursor),
  };
}

// The approved forms whose official copy this Steward can open, newest approval first, 50 a page. The server
// asks about a bounded number of forms at a time, so a page can be short or empty and still have a next one: an empty
// one is walked past here, a few at most, and the reader then decides whether to go on. There is no total, because the
// server does not count what it has not looked at. Null means that this server has no such list yet, which is kept for
// the life of the client so that the question is not asked on every visit.
const clientsWithoutApprovedForms = new WeakSet();
const APPROVED_FORM_EMPTY_PAGES = 5;

export async function loadStewardApprovedForms(client, { search = "", cursor = null, limit = STEWARD_FORM_PAGE } = {}) {
  if (clientsWithoutApprovedForms.has(client)) return null;
  let at = cursor;
  for (let asked = 1; ; asked += 1) {
    const result = await client.rpc("list_approved_member_forms", {
      p_search: search.trim() || null,
      p_before_approved: at?.approvedAt ?? null,
      p_before_id: at?.id ?? null,
      p_limit: Math.min(Math.max(Number(limit) || STEWARD_FORM_PAGE, 1), STEWARD_FORM_PAGE),
    });
    if (["PGRST202", "42883"].includes(result?.error?.code)) {
      clientsWithoutApprovedForms.add(client);
      return null;
    }
    const page = requireData(result, "Approved forms");
    at = page?.next ?? null;
    const items = page?.items ?? [];
    if (items.length || !at || asked === APPROVED_FORM_EMPTY_PAGES) {
      return {
        rows: items.map((item) => ({
          id: item.id,
          userId: item.userId,
          memberName: item.memberName || "Member",
          memberInitials: item.memberInitials || "M",
          templateKey: item.templateKey,
          templateVersion: item.templateVersion ?? 1,
          ...formTemplateScopeField({ template_scope: item.templateScope }),
          status: "approved",
          approvedAt: item.approvedAt,
          approvedByName: item.approvedByName || null,
          signedAt: item.signedAt || null,
        })),
        nextCursor: at,
        total: null,
      };
    }
  }
}

export async function loadStewardBroadcasts(client, { filter = "all", search = "", cursor = null, limit = STEWARD_BROADCAST_PAGE } = {}) {
  const pageSize = Math.min(Math.max(Number(limit) || STEWARD_BROADCAST_PAGE, 1), STEWARD_BROADCAST_PAGE);
  const pageResult = await client.rpc("list_steward_broadcasts", {
    p_filter: filter,
    p_search: search.trim() || null,
    p_after_published: cursor?.publishedAt ?? null,
    p_after_id: cursor?.id ?? null,
    p_limit: pageSize,
  });
  const rows = requireData(pageResult, "Broadcasts");
  // Counts follow the page's own ids — the newest-20 aggregate RPC
  // silently dropped counts for anything paged or searched past it.
  const readCountById = filter === "retracted" ? new Map() : await stewardBroadcastReadCounts(client, rows);
  return {
    rows: shapeStewardBroadcastRows(rows, readCountById),
    nextCursor: stewardPageCursor(rows, pageSize, (last) => ({ publishedAt: last.published_at, id: last.id })),
    total: stewardPageTotal(rows, cursor),
  };
}

// One thread's messages: the newest window first, then "load earlier" walks
// backward. Rows arrive newest-first from the RPC; the dialog renders
// chronologically, so a reversed copy goes out. total is the thread's true
// size so a window is always disclosed as one.
// list_steward_thread_messages does not return edited_at, and the desk
// shows the Edited marker and a staff message's earlier versions from it. The
// steward already reads these rows (member_messages_select), so one bounded
// read of the page's ids supplies it. It is best effort: a failed read leaves
// the page as it was, without markers, and never fails the page.
async function stewardThreadEditTimes(client, rows) {
  const ids = rows.filter((row) => row?.id && row.body !== "").map((row) => row.id);
  if (!ids.length) return new Map();
  try {
    const { data, error } = await client.from("member_messages").select("id, edited_at").in("id", ids).not("edited_at", "is", null).limit(ids.length);
    if (error || !Array.isArray(data)) return new Map();
    return new Map(data.filter((row) => row?.id && row.edited_at).map((row) => [row.id, row.edited_at]));
  } catch {
    return new Map();
  }
}

export async function loadStewardThreadMessages(client, conversationId, { cursor = null, limit = STEWARD_MESSAGE_PAGE } = {}) {
  const pageSize = Math.min(Math.max(Number(limit) || STEWARD_MESSAGE_PAGE, 1), STEWARD_MESSAGE_CAP);
  const result = await client.rpc("list_steward_thread_messages", {
    p_conversation_id: conversationId,
    p_before_created: cursor?.createdAt ?? null,
    p_before_id: cursor?.id ?? null,
    p_limit: pageSize,
  });
  const rows = requireData(result, "Thread messages");
  const total = rows.length ? Number(rows[0].total_count) || 0 : (cursor ? null : 0);
  // A first window that already covers the thread's true size never
  // advertises an earlier page (the exact-boundary phantom); the
  // dialog applies the same trim while accumulating windows.
  const covered = !cursor && total != null && rows.length >= total;
  const editedAt = await stewardThreadEditTimes(client, rows);
  return {
    // The dialog reuses the member-side bubble renderer, which reads the
    // wire's snake_case fields — keep them.
    messages: [...rows].reverse().map((item) => ({
      id: item.id,
      sender_kind: item.sender_kind,
      edited_at: editedAt.get(item.id) ?? null,
      sender_name: item.sender_name,
      body: item.body,
      created_at: item.created_at,
      reactions: item.reactions || [],
      saved: Boolean(item.saved),
      reminder: item.reminder || null,
      resource: item.resource || null,
    })),
    earlierCursor: covered ? null : stewardPageCursor(rows, pageSize, (last) => ({ createdAt: last.created_at, id: last.id })),
    total,
  };
}

// Coordinator plane (PR4a, completeness pass REQ-UNION-BASE-COORDINATOR-DATA-
// COMPLETENESS-20260804): case pages and per-case histories come from the two
// invoker RPCs so the server's focus predicates and per-case update totals are
// the single definition — the flat capped fetches (and their truncation
// disclosures) are gone. Read-only; names resolve through the same bounded
// primary-key lookup the steward desk uses.
export const COORDINATOR_CASE_PAGE = 200;
const COORDINATOR_UPDATES_PER_CASE = 20;
const COORDINATOR_RECORD_PAGE = 500;

async function fetchAllCoordinatorRecords(client, table, columns, caseIds, orderColumn, tieColumn = "id") {
  const rows = [];
  for (let from = 0; ; from += COORDINATOR_RECORD_PAGE) {
    const { data, error } = await client.from(table).select(columns).in("case_id", caseIds)
      .order(orderColumn, { ascending: false }).order(tieColumn, { ascending: false })
      .range(from, from + COORDINATOR_RECORD_PAGE - 1);
    if (error) return { data: null, error };
    rows.push(...(data || []));
    if (!data || data.length < COORDINATOR_RECORD_PAGE) return { data: rows, error: null };
  }
}

// A full page implies more may exist; a short page ends the walk.
function coordinatorCursor(rows, pageSize) {
  if (rows.length < pageSize) return null;
  const last = rows[rows.length - 1];
  return { deadline: last.deadline || null, id: last.id };
}

function coordinatorRecordsByCase(rows, caseIdFor) {
  const byCase = new Map();
  for (const row of rows) {
    const caseId = caseIdFor(row);
    const records = byCase.get(caseId);
    if (records) records.push(row);
    else byCase.set(caseId, [row]);
  }
  return byCase;
}

// Shared shaping for every coordinator case page: per-case recent histories
// with true totals via list_case_latest_updates, member names via the bounded
// primary-key profile lookup.
// A name never costs the page: the names get their own short wait, and on a slow
// desk only what is left of its ten seconds, counted from `startedAt`.
async function shapeCoordinatorCases(client, caseRows, lang, deferDetails = false, startedAt = Date.now()) {
  const nameWait = (since = startedAt) => Math.min(CASE_NAMES_DEADLINE_MS, since + SHELL_LOAD_DEADLINE_MS - 500 - Date.now());
  const caseIds = caseRows.map((item) => item.id);
  const referencedIds = [...new Set(caseRows.map((item) => item.user_id))];
  const chapterIds = [...new Set(caseRows.map((item) => item.chapter_id).filter(Boolean))];
  const readReviews = () => client.rpc("list_vp_case_reviews");
  // The key a contact was sent under. A database without 20261221067259 refuses
  // the column by its code (42703) and is asked again without it.
  const readContacts = async (ids) => {
    const columns = "id,case_id,contact_type,direction,summary,contacted_at,created_at";
    const read = (/** @type {string} */ wanted) => fetchAllCoordinatorRecords(client, "member_case_contacts", wanted, ids, "contacted_at");
    const result = await read(`${columns},log_operation_id`);
    return result.error?.code === "42703" ? read(columns) : result;
  };
  const readOutcomes = (ids) => fetchAllCoordinatorRecords(client, "member_case_outcomes",
    "case_id,outcome,summary,recorded_by,recorded_at,updated_at", ids, "updated_at", "case_id");
  // Who recorded an outcome, where the reader may see that name. Without it the page names the role.
  const readAuthors = async (rows, waitMs) => {
    const ids = [...new Set(rows.map((row) => row.recorded_by).filter(Boolean))];
    if (!ids.length || waitMs <= 0) return new Map();
    try {
      const { data } = await withLoadDeadline(client.from("member_profiles").select("id,full_name").in("id", ids), waitMs);
      return new Map((data ?? []).map((row) => [row.id, row.full_name]));
    } catch { // swallow-ok: a name that did not arrive never holds back the outcome or the page.
      return new Map();
    }
  };
  const readFiles = (ids) => fetchAllCaseFiles((from, to) => client.from("member_case_files").select(MEMBER_CASE_FILE_COLUMNS)
    .in("case_id", ids).order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to));
  const formatContact = (row) => ({
    id: row.id,
    // null: stored without one. Undefined: this database keeps no keys.
    requestKey: row.log_operation_id,
    type: row.contact_type,
    direction: row.direction,
    summary: row.summary,
    contactedAt: dateLabel(row.contacted_at, lang),
    contactedAtValue: row.contacted_at,
  });
  const formatOutcome = (row, authors) => row ? {
    kind: row.outcome,
    summary: row.summary,
    recordedBy: row.recorded_by ?? null,
    recordedByName: authors.get(row.recorded_by) || "",
    // The last recording: a replaced outcome keeps the time of the first one in recorded_at.
    recordedAt: dateLabel(row.updated_at || row.recorded_at, lang),
    recordedAtValue: row.recorded_at,
    updatedAtValue: row.updated_at,
  } : null;
  const [updatesResult, profilesResult, contactsResult, outcomesResult, filesResult, reviewsResult, chaptersResult, deadlineRowsResult] = await Promise.all([
    caseIds.length
      ? client.rpc("list_case_latest_updates", { p_case_ids: caseIds, p_per_case: COORDINATOR_UPDATES_PER_CASE })
      : Promise.resolve({ data: [], error: null }),
    referencedIds.length
      ? client.from("member_profiles").select("id,full_name,initials").in("id", referencedIds)
      : Promise.resolve({ data: [], error: null }),
    caseIds.length && !deferDetails
      ? readContacts(caseIds)
      : Promise.resolve({ data: [], error: null }),
    caseIds.length && !deferDetails
      ? readOutcomes(caseIds)
      : Promise.resolve({ data: [], error: null }),
    caseIds.length && !deferDetails
      ? readFiles(caseIds)
      : Promise.resolve({ data: [], error: null }),
    caseIds.length && !deferDetails ? readReviews() : Promise.resolve({ data: [], error: null }),
    // Chapter display names resolve the chapter facet to something a member
    // can read; ids are the fallback. Additive — degrades to [].
    chapterIds.length
      ? client.from("chapters").select("id,name").in("id", chapterIds)
      : Promise.resolve({ data: [], error: null }),
    readOpenStepDeadlines(client, caseIds, { includeKind: true, requireComplete: true }),
  ]);
  const updateRows = requireData(updatesResult, "Case updates");
  const profiles = requireData(profilesResult, "Member roster");
  const contacts = requireData(contactsResult, "Case contacts");
  const outcomes = requireData(outcomesResult, "Case outcomes");
  const caseFiles = requireData(filesResult, "Case files").map(memberCaseFileFromRow);
  const contactsByCase = coordinatorRecordsByCase(contacts, (row) => row.case_id);
  const outcomesByCase = coordinatorRecordsByCase(outcomes, (row) => row.case_id);
  const filesByCase = coordinatorRecordsByCase(caseFiles, (row) => row.caseId);
  const profileById = new Map(profiles.map((item) => [item.id, item]));
  const [outcomeAuthors, nameByCase] = await Promise.all([
    readAuthors(outcomes, nameWait()),
    loadCaseMemberNames(client, caseRows.filter((item) => !profileById.get(item.user_id)?.full_name).map((item) => item.id), nameWait()),
  ]);
  const nameOf = (item) => profileById.get(item.user_id)?.full_name || nameByCase.get(item.id) || "";
  const reviewByCase = vpReviewsByCase(reviewsResult, "President case reviews");
  // The split desk has no need for chapter-wide President attribution until
  // somebody opens a case. Keep one read per case page even when a case is
  // closed and reopened. A new desk page (including after a refresh) reads fresh.
  let pendingReviews;
  const loadReview = async (caseId) => {
    pendingReviews ??= Promise.resolve().then(readReviews).then(
      (result) => vpReviewsByCase(result, "President case reviews"),
      (error) => vpReviewsByCase({ error }, "President case reviews"),
    );
    return (await pendingReviews).get(caseId) ?? null;
  };
  const chapterNameById = new Map((chaptersResult.data || []).map((item) => [item.id, item.name]));

  // Rows arrive chronological per case; total_count is the case's real history
  // size, so updates.length < totalUpdates means "recent slice", not "all".
  const updatesByCase = new Map();
  for (const update of updateRows) {
    if (!updatesByCase.has(update.case_id)) updatesByCase.set(update.case_id, { rows: [], total: 0 });
    const bucket = updatesByCase.get(update.case_id);
    bucket.total = Number(update.total_count) || bucket.rows.length + 1;
    bucket.rows.push({
      id: update.id,
      body: update.body,
      createdAt: dateLabel(update.created_at, lang),
      createdAtValue: update.created_at,
      mentions: update.mentions || [],
    });
  }

  const deadlineRows = softData(deadlineRowsResult, "Case queue step deadlines", null);
  const clocksByCase = Array.isArray(deadlineRows) ? coordinatorRecordsByCase(deadlineRows, (row) => row.case_id) : null;
  return withNextDeadlines(caseRows, deadlineRows).map((item) => ({
    id: item.id,
    subjectUserId: item.user_id,
    reference: item.reference,
    title: item.title,
    caseType: item.case_type,
    articles: item.articles,
    step: item.step,
    status: item.status,
    deadline: item.deadline || "",
    deadlineTimeZone: item.time_zone ?? null,
    deadlineLabel: item.nextDeadline?.kind === "step" ? deadlineDayText(item.nextDeadline.dueOn, lang, { year: true }) : item.deadline ? formatCalendarDay(item.deadline, lang) || deadlineLabel(item.deadline, lang) : "",
    nextDeadline: item.nextDeadline,
    openStepDeadlines: clocksByCase && item.deadline !== undefined ? clocksByCase.get(item.id) ?? [] : null,
    overdue: isOverdue(item),
    createdAt: item.created_at,
    updatedAt: item.updated_at,
    stewardUserId: item.steward_user_id || "",
    stewardName: item.steward_name || "",
    coordinatorUserId: item.coordinator_user_id || "",
    coordinatorName: item.coordinator_name || "",
    // Who is handling the case, as one identity pair: the shared case list's
    // ?assignee= facet keys on the id (two people can share a display name)
    // and shows the server-stamped name. Steward first, the case's
    // coordinator only when no steward is assigned.
    assigneeId: item.steward_user_id || item.coordinator_user_id || "",
    assigneeName: item.steward_name || item.coordinator_name || "",
    chapterId: item.chapter_id || "",
    organizationId: item.organization_id ?? null,
    chapterName: chapterNameById.get(item.chapter_id) || "",
    assignedAt: item.assigned_at || "",
    memberName: nameOf(item) || translate(lang, nameByCase.unread.has(item.id) ? "caseList.memberNameUnavailable" : "caseList.member"),
    memberNameUnavailable: !nameOf(item) && nameByCase.unread.has(item.id),
    memberNameMissing: !nameOf(item) && !nameByCase.unread.has(item.id),
    memberInitials: profileById.get(item.user_id)?.initials || nameOf(item).split(/\s+/u).filter(Boolean).slice(0, 2).map((part) => [...part][0].toLocaleUpperCase()).join("") || (nameByCase.unread.has(item.id) ? "?" : "M"),
    updates: updatesByCase.get(item.id)?.rows || [],
    totalUpdates: updatesByCase.get(item.id)?.total || 0,
    contacts: (contactsByCase.get(item.id) ?? []).map(formatContact),
    outcome: formatOutcome(outcomesByCase.get(item.id)?.[0], outcomeAuthors),
    files: filesByCase.get(item.id) ?? [],
    // Localized here like every other coordinator label; null means "no
    // attribution to show", never "not reviewed".
    review: reviewByCase.get(item.id) ?? null,
    ...(deferDetails ? {
      loadReview: () => loadReview(item.id),
      // The contact log is only visible after a case opens. Read the selected
      // case under the same row policies instead of loading every case's log.
      loadContacts: async () => requireData(await readContacts([item.id]), "Case contacts").map(formatContact),
      loadOutcome: async () => {
        const openedAt = Date.now();
        const rows = requireData(await readOutcomes([item.id]), "Case outcomes");
        return formatOutcome(rows[0], await readAuthors(rows, nameWait(openedAt)));
      },
      loadFiles: async () => requireData(await readFiles([item.id]), "Case files").map(memberCaseFileFromRow),
    } : {}),
  }));
}

// `expectedUpdatedAt` is the version of the case the page showed. A newer
// one is refused under the case lock (PT409 "case changed") and nothing is written.
// That form has no defaults: what the page leaves out is named as unchanged.
const shownVersion = (fields, unchanged = {}) => (fields.expectedUpdatedAt ? { ...unchanged, p_expected_updated_at: fields.expectedUpdatedAt } : null);

export async function coordinatorUpdateCase(client, caseId, fields) {
  const args = {
    p_case_id: caseId, p_step: null, p_reason: fields.reason,
  };
  if (fields.status !== undefined) args.p_status = fields.status;
  if (fields.deadline !== undefined) args.p_deadline = fields.deadline || null;
  if (fields.articles !== undefined) args.p_articles = fields.articles;
  // An earlier deadline, confirmed from the date the person saw, goes
  // through its own function; coordinator_update_case refuses it.
  if (fields.deadlineFrom) {
    const { p_step: _step, ...rest } = args;
    return expectWrite(await sendWithVersion((sent) => client.rpc("coordinator_move_case_deadline_earlier", sent),
      { ...rest, p_expected_deadline: fields.deadlineFrom }, shownVersion(fields, { p_status: args.p_status ?? null, p_articles: args.p_articles ?? null })), "Move coordinator case deadline");
  }
  const unchanged = { p_status: args.p_status ?? null, p_articles: args.p_articles ?? null };
  const send = (sent) => client.rpc("coordinator_update_case", sent);
  const versioned = (sent) => sendWithVersion(send, sent, shownVersion(fields, { ...unchanged, ...("p_deadline" in args ? {} : { p_deadline: "-infinity" }) }));
  // A later deadline goes with the day the page showed (`deadlineSeen`, "" for
  // none). Another day on the case by now is refused (PT409 "case deadline changed").
  const seen = fields.deadline && fields.deadlineSeen !== undefined
    ? { ...unchanged, p_expected_updated_at: fields.expectedUpdatedAt ?? null, p_expected_deadline: fields.deadlineSeen || null } : null;
  return expectWrite(await sendWithVersion((sent) => ("p_expected_deadline" in sent ? send(sent) : versioned(sent)), args, seen), "Update coordinator case");
}

// `requestKey` names this one note: sent again under it after a lost
// answer, it is stored once. An error of a call that went out without the key,
// to a database that does not know it yet, carries `keyless`.
export async function coordinatorAddCaseNote(client, caseId, body, requestKey) {
  let keyless = !requestKey;
  try {
    return await expectWrite(await callPeerMessageRpc((args) => {
      keyless = !args.p_operation_id;
      return client.rpc("coordinator_add_case_note", args);
    }, "coordinator_add_case_note", { p_case_id: caseId, p_body: body }, requestKey), "Add coordinator case note");
  } catch (error) { throw Object.assign(error, { keyless }); }
}

// `with` says with whom the contact was, and `requestKey` names this one
// contact: sent again under it after a lost answer, it is stored once. Only a database
// that does not know that call (before 20261221067259) gets the first one, which
// stores neither.
export async function coordinatorLogCaseContact(client, caseId, fields) {
  return expectWrite(await sendWithVersion((sent) => ("p_contact_with" in sent
    ? client.rpc("coordinator_log_case_contact_with", sent) : client.rpc("coordinator_log_case_contact", sent)), {
    p_case_id: caseId, p_contact_type: fields.type, p_direction: fields.direction,
    p_summary: fields.summary, p_contacted_at: fields.contactedAt,
  }, fields.with ? { p_contact_with: fields.with, p_operation_id: fields.requestKey } : null), "Log coordinator case contact");
}

export async function coordinatorRecordCaseOutcome(client, caseId, fields) {
  return expectWrite(await sendWithVersion((sent) => client.rpc("coordinator_record_case_outcome", sent), {
    p_case_id: caseId, p_outcome: fields.outcome, p_summary: fields.summary,
  }, shownVersion(fields)), "Record coordinator case outcome");
}

export function loadCoordinatorDesk(client, lang = "en", options = {}) {
  const startedAt = Date.now();
  return readAtOnceSignedIn(client, () => readCoordinatorDesk(client, lang, options, startedAt));
}

async function readCoordinatorDesk(client, lang, { kpisOnly = false, casesOnly = false } = {}, startedAt = Date.now()) {
  const loadKpis = () => client.rpc("get_coordinator_kpis");
  if (kpisOnly) {
    return { kpis: requireData(await loadKpis(), "Coordinator KPIs"), cases: [], nextCursor: null };
  }
  // The case list can start its enrichment as soon as its own rows land.
  // The independent aggregate may still be running.
  const casePage = Promise.resolve(client.rpc("list_coordinator_cases", { p_focus: "all", p_limit: COORDINATOR_CASE_PAGE }))
    .then(async (result) => {
      const rows = requireData(result, "Case queue");
      const cases = await shapeCoordinatorCases(client, rows, lang, casesOnly, startedAt);
      return { cases, nextCursor: coordinatorCursor(rows, COORDINATOR_CASE_PAGE) };
    });
  if (casesOnly) return casePage;
  const [page, kpisResult] = await Promise.all([casePage, loadKpis()]);
  const kpis = softData(kpisResult, "Coordinator KPIs", {});
  return { kpis, ...page };
}

// One page of the cases due this week, each row with the day the
// database sorted it by, read in the same statement. The next page starts after that
// day and id, so a step moved or a case closed between two pages skips no case. null:
// this database does not have the reader yet, and says so before it reads.
async function readDuePage(client, cursor, pageSize) {
  const result = await client.rpc("list_coordinator_due_cases", {
    p_after_due: cursor?.deadline ?? null,
    p_after_id: cursor?.id ?? null,
    p_limit: pageSize,
  });
  if (result?.error?.code === "PGRST202") return null;
  return requireData(result, "Case queue");
}

// Server-filtered pages for KPI drilldowns and the queue's keyset walk. The
// focus predicates live in list_coordinator_cases beside the KPI aggregate,
// so a tile's count and its drilldown page can no longer drift apart.
export async function loadCoordinatorCases(client, { focus = "all", cursor = null, limit = COORDINATOR_CASE_PAGE } = {}, lang = "en") {
  // Mirror the SQL clamp: asking for more than the server will serve would
  // make a full page look short, drop the cursor, and strand the rest of the
  // chapter behind an unreachable boundary.
  const pageSize = Math.min(Math.max(Number(limit) || COORDINATOR_CASE_PAGE, 1), COORDINATOR_CASE_PAGE);
  const startedAt = Date.now();
  if (focus === "due") {
    // A cursor another reader made names another date: start again, once.
    const own = cursor?.dueOrder === "sorted";
    const page = await readDuePage(client, own ? cursor : null, pageSize);
    if (page) {
      const last = page.length < pageSize ? null : page.at(-1);
      return {
        cases: await shapeCoordinatorCases(client, page.map((row) => row.case_row), lang, false, startedAt),
        nextCursor: last ? { deadline: last.due_on, id: last.case_row.id, dueOrder: "sorted" } : null,
        restart: Boolean(cursor) && !own,
      };
    }
  }
  // The website deploys before the database. The chapter reader and
  // next-deadline order install together. Until confirmed, send the case date
  // (even null), which both pagers accept. Never append across an order change.
  const readDueOrder = async () => {
    const chapters = await client.rpc("list_my_coordinator_chapters");
    return !chapters.error && Array.isArray(chapters.data) ? "next" : "case";
  };
  const readPage = async after => requireData(await client.rpc("list_coordinator_cases", {
    p_focus: focus,
    p_after_deadline: after?.deadline ?? null,
    p_after_id: after?.id ?? null,
    p_limit: pageSize,
  }), "Case queue");
  let dueOrder = focus === "due" ? await readDueOrder() : undefined;
  let restart = Boolean(cursor?.dueOrder && cursor.dueOrder !== dueOrder);
  let caseRows = await readPage(restart ? null : cursor);
  if (dueOrder) {
    // Apply or undo can land between the two RPCs. Even an empty page may
    // mean the missing cases moved ahead of the cursor. Restart at most once.
    const after = await readDueOrder();
    if (after !== dueOrder) {
      restart = true;
      dueOrder = after;
      caseRows = await readPage(null);
      if (await readDueOrder() !== dueOrder) throw new Error("Case queue order changed during retry");
    }
  }
  const cases = await shapeCoordinatorCases(client, caseRows, lang, false, startedAt);
  const nextCursor = coordinatorCursor(caseRows, pageSize);
  if (nextCursor && dueOrder) {
    nextCursor.dueOrder = dueOrder;
    if (dueOrder === "next") nextCursor.deadline = cases.at(-1).nextDeadline?.dueOn || nextCursor.deadline;
  }
  return { cases, nextCursor, restart };
}

// One case by its id, closed or not, in the shape the desk opens. The
// queue lists active cases only, so this is how a closed one is opened again.
// null: no such case, or the reader may not open it. The row policies decide,
// whichever chapter is open.
export async function loadCoordinatorCase(client, caseId, lang = "en") {
  if (!caseId) return null;
  const row = requireData(await client.from("member_cases").select("*").eq("id", caseId).maybeSingle(), "Case");
  return row?.id ? (await shapeCoordinatorCases(client, [row], lang, true))[0] : null;
}

// Every active case of the coordinator's queue, for the
// caseload panel's per-steward counts. It walks the queue's own read
// (list_coordinator_cases, so a case the coordinator cannot see is never
// counted) without the queue's per-case enrichment, and reads the open step
// deadlines so "overdue" means what it means on the queue (isOverdue on the
// deadline the case runs to first). `capped` says the walk stopped with more
// cases on the server; `overdueUnavailable` says the step deadlines did not
// load, so overdue figures are not shown rather than shown low.
export const COORDINATOR_CASELOAD_MAX_PAGES = 10;
export async function loadCoordinatorCaseload(client, { maxPages = COORDINATOR_CASELOAD_MAX_PAGES, now = new Date() } = {}) {
  const rows = [];
  const listed = new Set();
  let cursor = null;
  let capped = false;
  for (let page = 0; page < maxPages; page += 1) {
    const pageRows = requireData(await client.rpc("list_coordinator_cases", {
      p_focus: "all",
      p_after_deadline: cursor?.deadline ?? null,
      p_after_id: cursor?.id ?? null,
      p_limit: COORDINATOR_CASE_PAGE,
    }), "Case queue");
    for (const row of pageRows) {
      if (!row?.id || listed.has(row.id)) continue;
      listed.add(row.id);
      rows.push(row);
    }
    cursor = coordinatorCursor(pageRows, COORDINATOR_CASE_PAGE);
    if (!cursor) break;
    if (page === maxPages - 1) capped = true;
  }
  const deadlineRows = softData(await readOpenStepDeadlines(client, rows.map((row) => row.id), { includeKind: true }), "Case queue step deadlines", null);
  const overdueUnavailable = !Array.isArray(deadlineRows);
  const cases = withNextDeadlines(rows, overdueUnavailable ? [] : deadlineRows).map((item) => ({
    id: item.id,
    subjectUserId: item.user_id,
    organizationId: item.organization_id ?? null,
    chapterId: item.chapter_id || "",
    reference: item.reference || "",
    title: item.title || "",
    step: item.step,
    stewardUserId: item.steward_user_id || "",
    stewardName: item.steward_name || "",
    coordinatorUserId: item.coordinator_user_id || "",
    overdue: !overdueUnavailable && isOverdue(item, now),
  }));
  return { cases, capped, overdueUnavailable };
}

export async function loadCaseAssignmentCandidates(client, caseId) {
  return requireData(
    await client.rpc("list_member_case_assignment_candidates", { p_case_id: caseId }),
    "Case assignment candidates",
  );
}

// The organization-scoped sibling of the read above. A case macro is
// organization property and has no case id to scope a candidate read with, so
// its assignee pickers read the organization's own staff list — the same
// read the leadership and advisor planes already use, gated on the same staff
// roles. The server still decides at apply time whether the chosen person is
// in the case's scope (assign_member_case raises 23514 if not); this read only
// makes the choice a choice.
// chapterOnly narrows the roster to the selected chapter even for a caller
// with an organization-wide role (get_staff_roster's p_chapter_only), so a
// chapter's people are not crowded out by the organization list's 200-row cap.
export async function loadStaffCandidates(client, { chapterOnly = false } = {}) {
  return requireData(await (chapterOnly
    ? client.rpc("get_staff_roster", { p_chapter_only: true })
    : client.rpc("get_staff_roster")), "Staff roster");
}

// The chapters whose cases the Grievance coordinator covers, and the
// Stewards of one of them, for the caseload by Steward of another chapter than
// the open one. A case of a chapter not named here is shared with them singly.
export async function loadCoordinatorChapters(client) {
  return requireData(await client.rpc("list_my_coordinator_chapters"), "Coordinator chapters");
}
export async function loadCoordinatorChapterStewards(client, chapterId) {
  return requireData(await client.rpc("list_coordinator_chapter_stewards", { p_chapter_id: chapterId }), "Chapter Stewards");
}

// The nil uuid is assign_member_case's explicit "leave this role unchanged"
// intent: the
// bulk Assign panel passes it for every role the coordinator did not name,
// so an untouched role is carried over instead of cleared. null still means
// "clear" — the single-case editor's blank option is a deliberate choice.
export const ASSIGN_LEAVE_UNCHANGED = "00000000-0000-0000-0000-000000000000";

// `expectedStewardId` is the Steward the person saw ("" or null for
// none). The database refuses (PT409 case_steward_changed), writing nothing,
// when another Steward is stored. It is not sent when the Steward is left as
// it is, so a change of Coordinator keeps a colleague's newer Steward.
// Nothing guards the Coordinator the same way yet.
// Answers who was told (read by assignmentNoticeText.js), or null from
// a database that does not tell anybody yet.
export async function assignMemberCase(client, caseId, { stewardId = null, coordinatorId = null, expectedStewardId, expectedCoordinatorId } = {}) {
  // A user id writes the role, null clears it, ASSIGN_LEAVE_UNCHANGED leaves
  // the current holder in place. The sentinel is a uuid string, so the
  // `|| null` coercion leaves it untouched.
  const result = await sendWithVersion((sent) => client.rpc("assign_member_case", sent), {
    p_case_id: caseId,
    p_steward: stewardId || null,
    p_coordinator: coordinatorId || null,
    ...(expectedStewardId !== undefined && stewardId !== ASSIGN_LEAVE_UNCHANGED ? { p_expected_steward_id: expectedStewardId || null } : {}),
    // And the Grievance coordinator, when that is the choice (case_coordinator_changed).
  }, expectedStewardId !== undefined && expectedCoordinatorId !== undefined && coordinatorId !== ASSIGN_LEAVE_UNCHANGED
    ? { p_expected_steward_id: expectedStewardId || null, p_expected_coordinator_id: expectedCoordinatorId || null } : null);
  requireData(result, "Case assignment");
  return result.data ?? null;
}

// Read right before a coordinator's change of the case is saved, so
// it never replaces a value nobody has seen.
export async function readCaseChange(client, caseId) {
  const { data, error } = await client.from("member_cases").select("status,deadline,articles,updated_at").eq("id", caseId).maybeSingle();
  if (error) throw new MemberApiError("Case read", error);
  return data ? {
    status: data.status, deadline: data.deadline || "", articles: data.articles || "",
    ...(data.updated_at ? { updatedAt: data.updated_at } : {}),
  } : null;
}

// Only existence is reported, so one open step is enough. Embed it in the
// case read: a row hidden by RLS must not look like an empty list of dates,
// and reassignment cannot fall between two snapshots. Never read the filing
// answers, the deadline label or the rest of the caseload for this receipt.
export async function readOpenedFormCase(client, caseId, actorId) {
  if (!actorId || !UUID_PATTERN.test(caseId)) return null;
  const { data: row, error, refreshFailure } = await client.from("member_cases")
    .select("id,user_id,steward_user_id,status,deadline,time_zone,casework_deadlines(status,due_at,time_zone)")
    .eq("id", caseId).neq("user_id", actorId)
    .in("casework_deadlines.status", [...OPEN_STEP_DEADLINE_STATUSES])
    .limit(1, { referencedTable: "casework_deadlines" }).maybeSingle();
  if (error || refreshFailure) throw new MemberApiError("Opened case read", error || refreshFailure);
  if (!row || row.id !== caseId || !row.user_id || row.user_id === actorId
    || !(row.steward_user_id === null || row.steward_user_id)) return null;

  const steps = row.casework_deadlines;
  const complete = row.status === "active" && isTimeZone(row.time_zone)
    && (row.deadline === null || (typeof row.deadline === "string" && addDays(row.deadline, 0) === row.deadline))
    && Array.isArray(steps) && steps.every((step) => OPEN_STEP_DEADLINE_STATUSES.includes(step?.status)
      && isTimeZone(step.time_zone) && typeof step.due_at === "string" && Number.isFinite(Date.parse(step.due_at)));
  const dated = complete && caseNextDeadline(row.deadline, steps, { caseTimeZone: row.time_zone });
  return {
    id: caseId, subjectUserId: row.user_id, stewardUserId: row.steward_user_id, status: row.status,
    deadlineState: !complete ? "unchecked" : dated ? "recorded" : "missing",
  };
}

// Who a case is assigned to now, read under the same rule as the coordinator's
// queue; null when the case can no longer be read.
export async function readCaseAssignment(client, caseId) {
  const { data, error } = await client.from("member_cases")
    .select("steward_user_id,steward_name,coordinator_user_id,coordinator_name,updated_at").eq("id", caseId).maybeSingle();
  if (error) throw new MemberApiError("Case assignment read", error);
  return data ? {
    stewardUserId: data.steward_user_id || "", stewardName: data.steward_name || "",
    coordinatorUserId: data.coordinator_user_id || "", coordinatorName: data.coordinator_name || "",
    ...(data.updated_at ? { updatedAt: data.updated_at } : {}),
  } : null;
}

// Demo-hat mirror of the list_coordinator_cases focus predicates: due is seven
// days inclusive of today (0..6) by the deadline the case runs to next, an open
// step's or its own; arbitration matches ~* 'arb' or the literal 'Step 4'. Deadlines parse at local noon like the view's deadlineValue so the
// date-only column never shifts a day across timezones.
export function filterCoordinatorFocus(cases, focus = "all") {
  const active = (cases || []).filter((item) => item.status === "active");
  if (focus === "due") {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dueKey = (item) => item.nextDeadline?.dueOn ?? item.deadline ?? "";
    return active.filter((item) => {
      const due = item.nextDeadline?.dueOn ?? item.deadline;
      if (!due) return false;
      const parsed = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(due) ? `${due}T12:00:00` : due);
      if (!Number.isFinite(parsed)) return false;
      const day = new Date(parsed);
      day.setHours(0, 0, 0, 0);
      const days = Math.round((day.getTime() - today.getTime()) / 86400000);
      return days >= 0 && days <= 6;
    }).sort((a, b) => dueKey(a).localeCompare(dueKey(b)) || String(a.id ?? "").localeCompare(String(b.id ?? "")));
  }
  if (focus === "arbitration") return active.filter((item) => /arb/i.test(item.step || "") || item.step === "Step 4");
  return active;
}

// The President's and the Advisor's Leadership team is the open chapter's,
// like the overview beside it: p_chapter_only narrows the roster an
// organization-wide grant would otherwise answer for the whole organization
// (finding B-55; for the Advisor). The website deploys
// before the migration that adds the argument reaches the database, so a
// database without it answers PGRST202 (no function with that argument) and
// the desk asks once more without it. That older read answers the whole
// organization only for an organization-level grant and the grant's chapters
// otherwise, so its answer is marked chapterFallback and the desk describes it
// in words true for either scope, never as this chapter's alone (tooling
// ledger 916). Any other answer is handled as before.
async function loadChapterRoster(client) {
  const result = await client.rpc("get_staff_roster", { p_chapter_only: true });
  if (result?.error?.code !== "PGRST202") return result;
  const organization = await client.rpc("get_staff_roster");
  return organization && !organization.error ? { ...organization, chapterFallback: true } : organization;
}

// Tooling ledger 1621: the Admin desk's launch checklist asks whether the
// organization has written any onboarding steps. Since ledger 1584 a direct
// read of organization_onboarding_steps gives a chapter-scoped admin only the
// switched-on steps, so the count comes from get_admin_onboarding_step_count,
// which answers an organization or chapter admin with a number and no step
// text. The website deploys before that migration reaches the database: a
// database without it (PGRST202, 42883 or a bare 404) gets the direct count,
// as before. Any other answer, a refusal included, is handled as before:
// unknown, never "none".
async function loadAdminOnboardingStepCount(client) {
  const result = await client.rpc("get_admin_onboarding_step_count");
  const error = result?.error ? errorWithMissingFunctionCode(result) : null;
  if (!error) return { data: result?.data ?? null, error: null, status: result?.status };
  if (error.code !== "PGRST202" && error.code !== "42883") return { data: null, error, status: result?.status };
  const { count, error: tableError } = await client.from("organization_onboarding_steps").select("id", { count: "exact", head: true });
  return { data: tableError ? null : count, error: tableError ?? null };
}

// VP / president plane (PR4a): chapter-level aggregates plus the staff
// roster. The overview is required; the roster and the review history can
// fail independently and must not look empty when they do. The Admin desk and the case macro editor keep the
// organization's full roster.
export async function loadVpOverview(client) {
  const requests = await Promise.all([
    client.rpc("get_vp_overview"),
    loadChapterRoster(client).catch((error) => ({ data: null, error })),
    client.rpc("list_vp_case_reviews"),
  ]);
  const overview = requireData(requests[0], "Leadership overview");
  if (typeof overview !== "object" || Array.isArray(overview)) throw new Error("Leadership overview: invalid response");
  const rosterUnavailable = softFailed(requests[1], "Staff roster");
  const roster = rosterUnavailable ? [] : requests[1].data ?? [];
  const rosterFallback = !rosterUnavailable && requests[1].chapterFallback === true;
  const reviewsUnavailable = softFailed(requests[2], "Leadership reviews") || !Array.isArray(requests[2].data);
  const reviews = reviewsUnavailable ? [] : requests[2].data;
  return { overview, roster, rosterUnavailable, rosterFallback, reviews, reviewsUnavailable };
}

export async function markVpCaseReviewed(client, caseId) {
  return expectWrite(await client.rpc("mark_vp_case_reviewed", { p_case_id: caseId }), "Leadership review");
}

// Advisor plane (PR4b): chapter-level analytics only — no advisor write
// surface is designed. The overview is the plane (required); the collective
// workload stats and staff roster degrade independently. The roster is the
// open chapter's, the chapter Chapter health counts.
// A staff desk's period read, by unit (week, month or year). Every value is floored on the server; the
// desk draws it with DeskTrendsFigures. Literal reads so each name is checked
// against the database contract. The President's read deploys before
// its migration is everywhere, so a missing function keeps its code.
export async function loadDeskTrends(client, desk, unit = "month") {
  const args = { p_unit: unit };
  const result = desk === "coordinator" ? await client.rpc("get_coordinator_desk_trends", args)
    : desk === "advisor" ? await client.rpc("get_advisor_desk_trends", args)
      : desk === "admin" ? await client.rpc("get_admin_desk_trends", args)
        : desk === "vp" ? await client.rpc("get_vp_desk_trends", args)
          : null;
  if (!result) throw new Error(`Unknown desk: ${desk}`);
  if (result.error) throw new MemberApiError("Desk figures", errorWithMissingFunctionCode(result));
  return requireData(result, "Desk figures");
}

export async function loadAdvisorDesk(client, { overviewOnly = false } = {}) {
  const overviewRequest = client.rpc("get_advisor_overview");
  if (overviewOnly) return { overview: requireData(await overviewRequest, "Advisor overview") };
  const [overviewResult, workloadResult, rosterResult] = await Promise.all([
    overviewRequest,
    client.rpc("get_workload_stats"),
    loadChapterRoster(client),
  ]);
  const overview = requireData(overviewResult, "Advisor overview");
  const workload = softData(workloadResult, "Collective workload stats", null);
  const roster = softData(rosterResult, "Staff roster", []);
  const rosterFallback = rosterResult?.chapterFallback === true;
  return { overview, workload, roster, rosterFallback };
}

// Admin plane (PR4b): role management + event management + audit. Roster and
// events are the plane (required); the audit card and the MFA status card
// each degrade to a null sentinel so the view can say "unavailable" instead
// of falsely claiming the compliance trail is empty or that nobody has MFA on.
const COMPASS_GOVERNANCE_ROLES = ["member", "steward", "coordinator", "regional_rep", "advisor", "admin", "vp"];
// The Regional rep row arrives with its
// migration, which may be applied before or after this website deploys, so a
// governance answer without it is still whole; every other role is required.
const COMPASS_GOVERNANCE_OPTIONAL_ROLES = new Set(["regional_rep"]);

function compassGovernanceFromRow(value) {
  if (!value
      || typeof value.enabled !== "boolean"
      || value.gateway !== "union-ground-mesh"
      || !/^union-ground\/compass-mesh:v[0-9]+$/.test(String(value.model))
      || value.requiredZeroDataRetention !== true
      || value.requiredDisallowPromptTraining !== true
      || typeof value.attestationReady !== "boolean"
      || !Array.isArray(value.roleLimits)
      || !Array.isArray(value.attestations)) return null;

  const limits = new Map();
  for (const row of value.roleLimits) {
    const limit = Number(row?.hourlyLimit);
    if (!COMPASS_GOVERNANCE_ROLES.includes(row?.role)
        || limits.has(row.role)
        || !Number.isSafeInteger(limit)
        || limit < 0
        || limit > 200) return null;
    limits.set(row.role, limit);
  }
  if (COMPASS_GOVERNANCE_ROLES.some((role) => !limits.has(role) && !COMPASS_GOVERNANCE_OPTIONAL_ROLES.has(role))) return null;

  const shapeAttestation = (row) => {
    if (!row || typeof row.id !== "string" || !["verified", "revoked"].includes(row.status)) return null;
    return {
      id: row.id,
      status: row.status,
      gateway: row.gateway || value.gateway,
      model: row.model || value.model,
      evidenceRef: String(row.evidenceRef || "").slice(0, 500),
      expiresAt: row.expiresAt || null,
      attestedBy: row.attestedBy || null,
      actorName: row.actorName || "",
      createdAt: row.createdAt || null,
    };
  };
  const attestations = value.attestations.map(shapeAttestation);
  if (attestations.some((row) => row === null)) return null;
  const latestAttestation = value.latestAttestation === null ? null : shapeAttestation(value.latestAttestation);
  if (value.latestAttestation !== null && latestAttestation === null) return null;
  if (value.attestationReady && latestAttestation?.status !== "verified") return null;

  return {
    enabled: value.enabled,
    gateway: value.gateway,
    model: value.model,
    requiredZeroDataRetention: true,
    requiredDisallowPromptTraining: true,
    attestationReady: value.attestationReady,
    latestAttestation,
    roleLimits: COMPASS_GOVERNANCE_ROLES.filter((role) => limits.has(role)).map((role) => ({ role, hourlyLimit: limits.get(role) })),
    attestations,
  };
}

// Exactly the classes private.retention_data_class_config declares. The server
// added the last three in 20261003050000 and this list was not widened with
// them, so get_organization_retention_engine answered ten policies to a client
// that rejected any payload without exactly these seven — every admin past
// that migration, SAMPLE and Production included, got a null engine and the
// panel's unknown-state notice.
// tests/mi1-retention-engine-client.test.js derives the expected set from the
// migration text, so the next added class fails that test instead of blanking
// the card.
const RETENTION_DATA_CLASSES = new Set([
  "organization_page_views",
  "organization_engagement_events",
  "integration_job_history",
  "public_event_rsvps",
  "deleted_chapter_tasks",
  "member_message_bodies",
  "casework_record_versions",
  "member_notifications",
  "ai_assistant_conversations",
  "ai_usage_counters",
]);

function retentionEngineFromRow(value) {
  if (!value || typeof value.organizationId !== "string"
      || typeof value.schedulerConfigured !== "boolean"
      || !Array.isArray(value.policies)
      || !Array.isArray(value.runs)) return null;

  const policies = value.policies.map((row) => {
    const retentionDays = Number(row?.retentionDays);
    const minimumDays = Number(row?.minimumDays);
    const maximumDays = Number(row?.maximumDays);
    const defaultDays = Number(row?.defaultDays);
    if (!RETENTION_DATA_CLASSES.has(row?.dataClass)
        || !Number.isSafeInteger(retentionDays)
        || !Number.isSafeInteger(minimumDays)
        || !Number.isSafeInteger(maximumDays)
        || !Number.isSafeInteger(defaultDays)
        || retentionDays < minimumDays
        || retentionDays > maximumDays
        || defaultDays < minimumDays
        || defaultDays > maximumDays
        || typeof row.executionEnabled !== "boolean"
        || typeof row.configured !== "boolean") return null;
    return {
      dataClass: row.dataClass,
      retentionDays,
      minimumDays,
      maximumDays,
      defaultDays,
      executionEnabled: row.executionEnabled,
      configured: row.configured,
      updatedAt: row.updatedAt || null,
    };
  });
  if (policies.length !== RETENTION_DATA_CLASSES.size
      || policies.some((row) => row === null)
      || new Set(policies.map((row) => row.dataClass)).size !== RETENTION_DATA_CLASSES.size) return null;

  const runs = value.runs.map((row) => {
    const retentionDays = Number(row?.retentionDays);
    const eligibleCount = Number(row?.eligibleCount);
    const deletedCount = Number(row?.deletedCount);
    const remainingCount = Number(row?.remainingCount);
    if (typeof row?.id !== "string"
        || !RETENTION_DATA_CLASSES.has(row.dataClass)
        || !["dry_run", "manual", "scheduled"].includes(row.mode)
        || !["previewed", "authorized", "running", "completed", "failed", "expired"].includes(row.status)
        || ![retentionDays, eligibleCount, deletedCount, remainingCount]
          .every((count) => Number.isSafeInteger(count) && count >= 0)) return null;
    return {
      id: row.id,
      dataClass: row.dataClass,
      retentionDays,
      mode: row.mode,
      status: row.status,
      eligibleCount,
      deletedCount,
      remainingCount,
      authorizationExpiresAt: row.authorizationExpiresAt || null,
      createdAt: row.createdAt || null,
      completedAt: row.completedAt || null,
      failureCode: row.failureCode || null,
      confirmationPhrase: row.confirmationPhrase || null,
    };
  });
  if (runs.some((row) => row === null)) return null;
  return {
    organizationId: value.organizationId,
    schedulerConfigured: value.schedulerConfigured,
    policies,
    runs,
  };
}

// Why retentionEngineFromRow produced nothing, from the read that fed it. The
// card withholds every deletion control for all four, which is the correct
// fail-closed behavior; the difference is what the admin should do next, and
// "unknown" told them nothing. PostgREST answers an absent function with
// PGRST202 (the migration is not applied on this stack) and the retention
// RPC's own guard raises 42501 for a caller who is not an MFA-verified
// organization admin: neither is a failed read. A payload that arrived and was
// rejected is a client/database version gap, which is the case the October 8
// bot swarm actually hit.
function retentionEngineUnavailableReason(result) {
  if (result.error) {
    const code = String(result.error.code ?? "");
    if (code === "PGRST202") return "missingConfiguration";
    if (code === "42501") return "notPermitted";
    return "readFailed";
  }
  if (result.data === null || result.data === undefined) return "missingConfiguration";
  return "unrecognizedPayload";
}

// One admin desk read, settled. A rejected promise (a dropped connection, a
// thrown fetch) becomes the same { data: null, error } envelope a refused RPC
// resolves with, so one panel's failure cannot reject every other panel.
function settledDeskRead(request) {
  return Promise.resolve(request).then(
    (result) => result ?? { data: null, error: { message: "empty response" } },
    (error) => ({ data: null, error: error && typeof error === "object" ? error : { message: "request failed" } }),
  );
}

// PostgREST answers a missing, expired or invalid JWT with these codes (HTTP
// 401). That is a lost session, not one unavailable panel.
const ADMIN_DESK_SESSION_ERROR_CODES = new Set(["PGRST301", "PGRST302", "PGRST303"]);

// Pending member requests for the admin attention panel. A refusal (42501:
// no second factor, or nothing this caller may decide) means there is nothing
// for this person to decide here; any other failure, or a malformed page, is
// unreadable (null), never "nothing waiting".
function adminDeskMemberRequests(result) {
  if (String(result?.error?.code ?? "") === "42501") return { items: [], hasMore: false };
  if (softFailed(result, "Member requests")) return null;
  const items = result.data?.items;
  if (!Array.isArray(items) || !items.every((item) => item && typeof item === "object")) return null;
  return { items, hasMore: result.data.hasMore === true };
}

function adminDeskSessionFailure(error) {
  return Boolean(error) && (ADMIN_DESK_SESSION_ERROR_CODES.has(String(error.code ?? "")) || error.status === 401);
}

// Roster and events used to go through requireData, so either failure threw
// and took every unrelated panel down with it. They now degrade per panel like
// the rest, but to null (never []) when unread or malformed: a lost read must
// not render as zero staff or no events. One malformed row makes the whole
// list unavailable; dropping it would understate counts or turn an unreadable
// list into a valid empty one.
function adminDeskRows(result, label) {
  if (softFailed(result, label)) return null;
  const rows = result.data;
  if (!Array.isArray(rows) || !rows.every((row) => row && typeof row === "object" && !Array.isArray(row))) return null;
  return rows;
}

// get_compass_ai_governance refuses (403) anyone who is not an MFA-verified
// Compass platform operator, which is every organization admin. Ask the
// member-callable get_compass_platform_ai first: its canManage is the same
// private.compass_platform_operator predicate, so non-operators never send
// the refused read and get the card's operator-required note.
// The server guard is unchanged; a failed probe passes its error through so a
// lost session still fails the desk.
async function loadCompassGovernanceForOperator(client, observe) {
  // Observe each RPC in its first settlement reaction, before the surrounding
  // async helper adds promise jobs that can trail the last sibling read.
  const read = async (invoke) => {
    try {
      const result = await invoke();
      observe(result);
      return result;
    } catch (error) {
      observe({ data: null, error });
      throw error;
    }
  };
  const platform = await read(() => client.rpc("get_compass_platform_ai"));
  if (platform?.error || platform?.status === 401) return platform;
  if (platform?.data?.canManage !== true) return { data: null, error: null };
  return read(() => client.rpc("get_compass_ai_governance"));
}

function adminEventRows(rows, lang) {
  return rows.map((item) => ({
    ...item,
    ...eventModelLabels(item, lang),
  }));
}

// The admin event list on its own, re-read after an event write so the saved
// event shows without waiting for every other admin panel. Same RPC
// and row checks as the desk read; anything unreadable throws.
export async function loadAdminEvents(client, lang = "en") {
  const rows = adminDeskRows(await settledDeskRead(client.rpc("get_admin_events")), "Event manager");
  if (rows === null) throw new MemberApiError("Event manager", { message: "events unavailable" });
  return adminEventRows(rows, lang);
}

export async function loadAdminDesk(client, lang = "en") {
  // Read events before the wide desk burst. On SAMPLE this read takes about
  // 100 ms alone but seconds alongside the roster, directory and policy reads.
  // Reuse its settled result below: the desk keeps the same data and failures.
  const eventsRead = await settledDeskRead(client.rpc("get_admin_events"));
  let readsPending = true;
  let compassSessionFailure = null;
  // The optional deadline bounds the wait, not the original request. Keep
  // observing session refusals until the sibling desk reads have settled.
  const observeCompass = (result) => {
    if (readsPending && (result?.status === 401 || adminDeskSessionFailure(result?.error))) {
      compassSessionFailure = result;
    }
  };
  const reads = await Promise.all([
    client.rpc("get_staff_roster"),
    eventsRead,
    client.rpc("get_admin_audit"),
    client.rpc("get_admin_mfa_status"),
    // Additive (UB-IDN-03): degrades to null so a pre-migration deploy renders
    // the existing MFA card without the policy control, rather than failing the
    // whole admin plane on a function that does not exist yet.
    client.rpc("get_staff_mfa_policy"),
    client.rpc("get_admin_governance_requests"),
    client.rpc("list_vp_case_reviews"),
    // Security control, so an additive failure is an explicit null rather
    // than an enabled-looking default or a reason to take down unrelated
    // admin work. One four-second budget covers both the operator probe and
    // governance read, leaving room inside the shell's ten-second deadline.
    withSoftRpcDeadline(loadCompassGovernanceForOperator(client, observeCompass), 4_000),
    // The listing's own ceiling; roster imports leave more live invitations.
    readInvitationZones(client, client.rpc("get_member_invitations", { p_limit: 100 })),
    client.rpc("get_admin_member_directory", {
      p_query: "", p_after_name: null, p_after_id: null, p_limit: 25,
    }),
    client.rpc("get_admin_org_structure"),
    client.rpc("get_admin_organization_configuration"),
    client.rpc("list_failed_login_operations_inbox", { p_status: null, p_limit: 50 }),
    client.rpc("get_organization_retention_engine"),
    loadChapterLifecycleAdmin(client).then((data) => ({ data, error: null })).catch((error) => ({ data: null, error })),
    // The launch checklist's welcome-checklist step: whether the organization
    // has written any onboarding steps. A failed read is unknown, never "none".
    loadAdminOnboardingStepCount(client),
    // The pending requests this admin may decide, for Needs your attention.
    // The server returns only requests the caller may decide.
    client.rpc("list_member_requests", { p_status: "pending", p_limit: 50 }),
    // The launch checklist's own two-step state. get_staff_mfa_policy refuses
    // an admin without an organization-wide grant, so a chapter-scoped admin
    // reads their own enrolment from this self-scoped, role-free call instead.
    client.rpc("get_staff_mfa_standing"),
  ].map(settledDeskRead)).finally(() => { readsPending = false; });
  const [
    rosterResult,
    eventsResult,
    auditResult,
    mfaResult,
    mfaPolicyResult,
    governanceResult,
    leadershipReviewsResult,
    compassGovernanceResult,
    invitationsResult,
    memberDirectoryResult,
    organizationResult,
    configurationResult,
    failedLoginResult,
    retentionResult,
    chapterLifecycleResult,
    onboardingStepsResult,
    memberRequestsResult,
    mfaStandingResult,
  ] = reads;
  // Per-panel degradation is only for a caller the server still treats as a
  // signed-in admin. A rejected session, both admin-gated reads refused
  // (42501: the admin role is gone), or nothing readable at all keeps the
  // whole-desk failure and its Try again, rather than a desk of empty panels.
  const sessionFailure = reads.find((result) => result.status === 401 || adminDeskSessionFailure(result.error)) ?? compassSessionFailure;
  if (sessionFailure) throw Object.assign(new MemberApiError("Admin desk", sessionFailure.error ?? { message: "Session unavailable" }), { status: 401 });
  // An organization Admin whose profile names no chapter (a founder, or
  // an Admin of an organization with no chapter yet) is refused the roster and
  // the event list, which need a selected chapter, while get_admin_org_structure
  // answers for the whole organization. That answer proves the admin role is
  // still held, so the desk opens and Organization & chapters can add a chapter.
  const organizationAdminConfirmed = !organizationResult.error
    && organizationResult.data?.scope === "organization"
    && Array.isArray(organizationResult.data?.chapters);
  if (([rosterResult, eventsResult].every((result) => String(result.error?.code ?? "") === "42501") && !organizationAdminConfirmed)
      || reads.every((result) => result.error)) {
    throw new MemberApiError("Staff roster", rosterResult.error ?? eventsResult.error);
  }
  const roster = adminDeskRows(rosterResult, "Staff roster");
  const events = adminDeskRows(eventsResult, "Event manager");
  // null (not []) on failure: an empty trail and an unreadable trail are
  // different facts on a compliance surface, so the fallback differs from the
  // empty-success value on purpose.
  const audit = softFailed(auditResult, "Admin audit") ? null : auditResult.data ?? [];
  const mfa = softData(mfaResult, "Admin MFA status", null);
  // The same null-vs-value distinction: "we could not read the policy" must
  // not render as a toggle sitting confidently in the Off position, which is an
  // invitation to press it and an assertion the client cannot make.
  const mfaPolicy = softData(mfaPolicyResult, "Staff MFA policy", null);
  const governanceData = softFailed(governanceResult, "Governance requests") ? null : governanceResult.data ?? [];
  const governance = governanceData === null ? null : Array.isArray(governanceData) ? governanceData : [];
  const leadershipReviews = softFailed(leadershipReviewsResult, "Leadership reviews") || !Array.isArray(leadershipReviewsResult.data)
    ? null
    : leadershipReviewsResult.data;
  const compassGovernanceRaw = softData(compassGovernanceResult, "Guide AI governance", null);
  const compassAiGovernance = compassGovernanceFromRow(compassGovernanceRaw);
  // Invitation email is operator-visible PII. A failed reader must never
  // collapse to an empty list and tell the admin there is nothing pending.
  const invitationsData = softFailed(invitationsResult, "Member invitations")
    ? null : invitationsResult.data ?? { chapter: null, items: [] };
  // These two readers are additive during DB-first rollout. Explicit nulls
  // tell AdminView "unavailable"; [] would falsely assert that a chapter has
  // no members or that the organization has no chapters.
  const directoryData = softData(memberDirectoryResult, "Member directory", null);
  const organizationData = softData(organizationResult, "Organization structure", null);
  const configurationData = softData(configurationResult, "Organization configuration", null);
  const failedLoginData = softData(failedLoginResult, "Failed sign-in inbox", null);
  const retentionData = softData(retentionResult, "Retention engine", null);
  const retentionEngine = retentionEngineFromRow(retentionData);
  const chapterLifecycleData = softData(chapterLifecycleResult, "Chapter lifecycle", null);
  const onboardingStepCount = onboardingStepsResult.error || !Number.isInteger(onboardingStepsResult.data) ? null : onboardingStepsResult.data;
  const mfaStanding = softData(mfaStandingResult, "Staff two-step standing", null);
  return {
    onboardingStepCount,
    // null when the standing read failed: the checklist then falls back to the
    // policy read and shows "Could not check" only when both failed.
    callerTwoStepEnrolled: typeof mfaStanding?.enrolled === "boolean" ? mfaStanding.enrolled : null,
    memberRequests: adminDeskMemberRequests(memberRequestsResult),
    roster,
    events: events === null ? null : adminEventRows(events, lang),
    audit,
    mfa: mfa === null ? null : {
      enrolledMembers: Number(mfa.enrolledMembers) || 0,
      staff: mfa.staff ?? [],
    },
    mfaPolicy: mfaPolicy === null ? null : {
      requireStaffMfa: Boolean(mfaPolicy.requireStaffMfa),
      requireMemberMfa: Boolean(mfaPolicy.requireMemberMfa),
      staffTotal: Number(mfaPolicy.staffTotal) || 0,
      staffEnrolled: Number(mfaPolicy.staffEnrolled) || 0,
      callerEnrolled: Boolean(mfaPolicy.callerEnrolled),
    },
    governance,
    leadershipReviews,
    compassAiGovernance,
    invitations: invitationsData === null ? null : {
      chapter: invitationsData.chapter ?? null,
      // The chapters this admin may invite into. null (not []) before the
      // database returns the list: the desk then keeps the locked chapter.
      chapters: Array.isArray(invitationsData.chapters)
        ? invitationsData.chapters.filter((chapter) => chapter?.id && chapter?.name)
        : null,
      items: (invitationsData.items ?? []).map((item) => invitationWithLabels(item, lang)),
    },
    memberDirectory: directoryData && Array.isArray(directoryData.items)
      ? { items: directoryData.items, nextCursor: directoryData.nextCursor ?? null, context: directoryContext(directoryData.context) }
      : null,
    organization: organizationData && Array.isArray(organizationData.chapters)
      ? {
          scope: organizationData.scope === "organization" ? "organization" : "chapter",
          chapterId: organizationData.chapterId ?? null,
          canCreateChapter: organizationData.canCreateChapter === true,
          chapters: organizationData.chapters,
        }
      : null,
    chapterLifecycle: chapterLifecycleData,
    // A limit that acts only beside a held switch leaves the list with it.
    configuration: configurationData && Array.isArray(configurationData.settings)
      ? { ...configurationData, settings: withoutRowsBesideHeldSwitches(configurationData.settings) }
      : null,
    failedLoginInbox: failedLoginData && Array.isArray(failedLoginData.items)
      ? failedLoginData
      : null,
    retentionEngine,
    // One null engine, four different facts. Without this the card could only
    // say the state was unknown, so an admin could not tell a stack that never
    // got the CR-104 migration from a read that failed, and the October 8 bot
    // run could not say which it had hit.
    retentionEngineUnavailable: retentionEngine === null
      ? retentionEngineUnavailableReason(retentionResult)
      : null,
  };
}

export async function updateOrganizationSetting(client, key, value) {
  return expectWrite(await client.rpc("update_organization_setting", {
    p_key: key,
    p_value: value,
  }), "Update organization setting");
}

export async function updateOrganizationLabel(client, key, value) {
  return expectWrite(await client.rpc("update_organization_label", {
    p_key: key,
    p_value: value,
  }), "Update organization label");
}

// All
// eight categories in the new order, each shown or hidden.
export async function loadOrganizationWorkloadCategories(client) {
  return expectWrite(await client.rpc("get_organization_workload_categories"), "Load workload categories");
}

export async function loadOrganizationWorkloadConfiguration(client) {
  return expectWrite(await client.rpc("get_organization_workload_configuration"), "Load workload configuration");
}

export async function saveOrganizationWorkloadConfiguration(client, definition, version, organizationId) {
  return expectWrite(await client.rpc("save_organization_workload_configuration", {
    p_definition: definition, p_expected_version: version,
    p_expected_organization_id: organizationId,
  }), "Save workload configuration");
}

export async function saveOrganizationWorkloadCategories(client, categories) {
  return expectWrite(await client.rpc("save_organization_workload_categories", {
    p_categories: categories.map((item) => ({ key: item.key, visible: item.visible === true })),
  }), "Save workload categories");
}

export async function loadFailedLoginInbox(client, status = null) {
  return expectWrite(await client.rpc("list_failed_login_operations_inbox", {
    p_status: status,
    p_limit: 50,
  }), "Load failed sign-in inbox");
}

export async function dispositionFailedLoginAttempt(client, attemptId, status, note) {
  return expectWrite(await client.rpc("disposition_failed_login_attempt", {
    p_attempt_id: attemptId,
    p_status: status,
    p_note: note,
  }), "Review failed sign-in attempt");
}

export async function loadAdministrativeEvidence(client, page = 0) {
  return requireData(await client.rpc("get_administrative_evidence_desk", { p_page: page }), "Administrative evidence");
}

export async function addFieldNoteEvidence(client, fields) {
  return expectWrite(await client.rpc("add_field_note_evidence", {
    p_source_title: fields.sourceTitle.trim(),
    p_source_type: fields.sourceType,
    p_provenance: fields.provenance.trim(),
    p_issue_key: fields.issueKey.trim(),
    p_body: fields.body.trim(),
    p_annotation: fields.annotation?.trim() || "",
  }), "Add Field Notes evidence");
}

export async function draftFieldNotePacket(client, issueKey, title) {
  return expectWrite(await client.rpc("draft_field_note_packet", {
    p_issue_key: issueKey.trim(),
    p_title: title.trim(),
  }), "Draft evidence packet");
}

export async function executeAdministrativeObjectAction(client, fields) {
  return expectWrite(await client.rpc("execute_administrative_object_action", {
    p_target_kind: fields.targetKind,
    p_target_id: fields.targetId,
    p_action_key: fields.actionKey,
    p_note: fields.note?.trim() || "",
  }), "Execute object action");
}

export async function saveOrganizationRetentionPolicy(client, fields) {
  return expectWrite(await client.rpc("upsert_organization_retention_policy", {
    p_data_class: fields.dataClass,
    p_retention_days: fields.retentionDays,
    p_execution_enabled: fields.executionEnabled === true,
    p_confirmation: fields.confirmation || null,
  }), "Save retention policy");
}

export async function previewOrganizationRetentionRun(client, dataClass) {
  return expectWrite(await client.rpc("preview_organization_retention_run", {
    p_data_class: dataClass,
  }), "Preview retention run");
}

export async function authorizeOrganizationRetentionRun(client, runId, confirmation) {
  return expectWrite(await client.rpc("authorize_organization_retention_run", {
    p_run_id: runId,
    p_confirmation: confirmation,
  }), "Authorize retention run");
}

export async function executeOrganizationRetentionRun(client, runId) {
  return expectWrite(await client.rpc("execute_organization_retention_run", {
    p_run_id: runId,
  }), "Execute retention run");
}

export async function submitWeeklyQuestion(client, body, options) {
  return expectWrite(await client.rpc("submit_weekly_poll_question", {
    p_body: body,
    p_options: options,
  }), "Submit weekly question");
}

export async function boostWeeklyQuestion(client, questionId) {
  return expectWrite(await client.rpc("boost_weekly_question", { p_question_id: questionId }), "Boost weekly question");
}

export async function promoteWeeklyQuestion(client, questionId) {
  return expectWrite(await client.rpc("promote_weekly_question", { p_question_id: questionId }), "Promote weekly question");
}

export async function closeAdminGovernanceRequest(client, requestId, status, response) {
  return expectWrite(await client.rpc("close_admin_governance_request", {
    p_request_id: requestId,
    p_status: status,
    p_response: response,
  }), "Close governance request");
}

// Admin template registry. Reads use the same whole-registry pager as the
// member surfaces, but expose only the column-scoped authenticated grant —
// never updated_by. Every mutation goes through the role-gated definer RPCs;
// there is intentionally no direct client DML path for form_templates.
export async function loadAdminFormTemplates(client) {
  return expectWrite(
    await fetchAllFormTemplates(
      client,
      "key,version,label_en,label_es,blurb_en,blurb_es,icon,points,active,sort,field_schema,created_at,updated_at,organization_id,is_platform_seed",
      true,
    ),
    "Form templates",
  );
}

export async function upsertFormTemplate(client, fields) {
  return expectWrite(await client.rpc("upsert_form_template", {
    p_key: fields.key.trim(),
    p_label_en: fields.labelEn.trim(),
    p_label_es: fields.labelEs.trim(),
    p_blurb_en: fields.blurbEn.trim(),
    p_blurb_es: fields.blurbEs.trim(),
    p_icon: fields.icon.trim(),
    // The function still takes a points argument, but templates always store
    // zero: filing a form never earns.
    p_points: 0,
    p_sort: fields.sort,
    p_active: fields.active,
    p_field_schema: fields.fieldSchema,
  }), "Save form template");
}

export async function deactivateFormTemplate(client, key) {
  return expectWrite(
    await client.rpc("deactivate_form_template", { p_key: key.trim() }),
    "Deactivate form template",
  );
}

export async function reactivateFormTemplate(client, key) {
  return expectWrite(
    await client.rpc("reactivate_form_template", { p_key: key.trim() }),
    "Reactivate form template",
  );
}

// --- Steward appointments ---
// Every write is a definer RPC; the client never computes availability, only
// renders the UTC instants the server returns.

export const CHAPTER_APPOINTMENT_PAGE = 50;

function chapterAppointmentRow(item) {
  return {
    id: item.id,
    memberName: item.member_name ?? item.memberName ?? "Member",
    appointmentType: item.appointment_type ?? item.appointmentType,
    durationMinutes: item.duration_minutes ?? item.durationMinutes,
    startsAt: item.starts_at ?? item.startsAt,
    endsAt: item.ends_at ?? item.endsAt,
    status: item.status,
    stewardId: item.steward_id ?? item.stewardId,
    stewardName: item.steward_name ?? item.stewardName ?? "Chapter steward",
  };
}

export async function loadChapterAppointments(
  client,
  { cursor = null, limit = CHAPTER_APPOINTMENT_PAGE } = {},
) {
  const pageSize = Math.min(
    Math.max(Number(limit) || CHAPTER_APPOINTMENT_PAGE, 1),
    CHAPTER_APPOINTMENT_PAGE,
  );
  const result = await client.rpc("list_chapter_appointments", {
    p_after_starts: cursor?.startsAt ?? null,
    p_after_id: cursor?.id ?? null,
    p_limit: pageSize,
  });
  const rows = requireData(result, "Chapter appointments");
  const last = rows.at(-1);
  return {
    rows: rows.map(chapterAppointmentRow),
    nextCursor: rows.length === pageSize
      ? { startsAt: last.starts_at, id: last.id }
      : null,
    total: rows.length ? Number(rows[0].total_count) || 0 : (cursor ? null : 0),
  };
}

export async function loadChapterAppointmentCandidates(client, appointmentId) {
  const rows = requireData(
    await client.rpc("list_chapter_appointment_reassignment_candidates", {
      p_appointment_id: appointmentId,
    }),
    "Appointment candidates",
  );
  return rows.map((item) => ({ id: item.steward_id, name: item.steward_name }));
}

export async function reassignChapterAppointment(client, appointmentId, stewardId) {
  const row = await expectWrite(
    await client.rpc("reassign_chapter_appointment", {
      p_appointment_id: appointmentId,
      p_steward_id: stewardId,
    }),
    "Reassign appointment",
  );
  return chapterAppointmentRow(row);
}

export async function getBookableStewards(client) {
  return expectWrite(await client.rpc("get_bookable_stewards"), "Stewards");
}

// public.get_member_chapter_stewards() — the Find-my-steward roster. It is a
// sibling projection over the SAME private chapter-scoping helper the
// appointment roster uses, widened past the appointment-accepting subset so a
// member can still find a steward who takes no appointments (see
// MEMBER-API-CONTRACT.md §1). Contact affordances are opt-in: the RPC returns
// null for every channel a steward has not published, and the in-app
// conversation is the only channel that is always offered.
export async function getMemberChapterStewards(client) {
  return normalizeChapterStewards(await expectWrite(await client.rpc("get_member_chapter_stewards"), "Chapter stewards"));
}

// public.get_member_steward_message_available: whether anyone could
// read the caller's Chapter steward message, the send path's own rule. A
// steward whose role is paused does not count. null when unknown (a failed
// call, or a deployment before the RPC), which leaves the app as it was.
export async function getMemberStewardMessageAvailable(client) {
  try {
    const { data, error } = await client.rpc("get_member_steward_message_available");
    return !error && typeof data === "boolean" ? data : null;
  } catch {
    return null;
  }
}

// One shape for the live RPC, the demo fixture and the boot snapshot, so the
// card never has to ask which one it is rendering. An unknown channel value is
// dropped rather than rendered: a half-written preference must not become a
// contact affordance.
export function normalizeChapterStewards(rows) {
  const list = Array.isArray(rows) ? rows : [];
  return list
    .filter((row) => row && typeof row === "object" && row.id)
    .map((row) => ({
      id: row.id,
      name: typeof row.name === "string" && row.name.trim() ? row.name : null,
      roleLabel: typeof row.roleLabel === "string" ? row.roleLabel : "steward",
      chapterId: row.chapterId ?? null,
      chapterLabel: typeof row.chapterLabel === "string" && row.chapterLabel.trim() ? row.chapterLabel : null,
      acceptsAppointments: row.acceptsAppointments === true,
      contact: {
        conversation: row.contact?.conversation !== false,
        email: typeof row.contact?.email === "string" && row.contact.email.trim() ? row.contact.email.trim() : null,
        phone: typeof row.contact?.phone === "string" && row.contact.phone.trim() ? row.contact.phone.trim() : null,
      },
    }));
}

// A steward reads and writes their OWN contact visibility. The RPC never takes
// a steward id, so no caller can publish another steward's channels.
export async function getMyStewardContactVisibility(client) {
  const row = await expectWrite(await client.rpc("get_my_steward_contact_visibility"), "Contact visibility");
  return {
    shareEmail: row?.shareEmail === true,
    sharePhone: row?.sharePhone === true,
    contactEmail: row?.contactEmail ?? null,
    contactPhone: row?.contactPhone ?? null,
  };
}

export async function setMyStewardContactVisibility(client, { shareEmail, sharePhone, contactEmail, contactPhone }) {
  const row = await expectWrite(await client.rpc("set_my_steward_contact_visibility", {
    p_share_email: Boolean(shareEmail),
    p_share_phone: Boolean(sharePhone),
    p_contact_email: contactEmail ?? null,
    p_contact_phone: contactPhone ?? null,
  }), "Contact visibility");
  return {
    shareEmail: row?.shareEmail === true,
    sharePhone: row?.sharePhone === true,
    contactEmail: row?.contactEmail ?? null,
    contactPhone: row?.contactPhone ?? null,
  };
}

// Opening contact from a steward card. Conversation and first message are one
// transaction — the same no-empty-shell rule start_member_conversation keeps —
// and the new thread carries steward_user_id, which is what makes a second
// steward's Contact control reach a second thread.
export async function startMemberStewardConversation(client, stewardUserId, body, operationKey = null) {
  return expectMessageWrite(await client.rpc("start_member_steward_conversation", withMessageKey({
    p_steward_user_id: stewardUserId,
    p_body: body,
  }, operationKey)), "Start steward conversation");
}

// public.get_member_organization_structure() — the member-safe, read-only
// projection of the agency and union charts. Scoped to the caller's own
// organization AND chapter, reports_to edges only, participants already
// resolved to node ids server-side. The staff snapshot RPC is untouched.
export async function getMemberOrganizationStructure(client) {
  return normalizeOrganizationStructure(
    await expectWrite(await client.rpc("get_member_organization_structure"), "Organization structure"),
  );
}

function text(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function normalizeOrganizationStructure(payload) {
  const charts = Array.isArray(payload?.charts) ? payload.charts : [];
  return {
    organizationId: payload?.organizationId ?? null,
    chapterId: payload?.chapterId ?? null,
    generatedAt: payload?.generatedAt ?? null,
    charts: charts
      .filter((chart) => chart && (chart.chartKind === "agency" || chart.chartKind === "union"))
      .map((chart) => ({
        chartKind: chart.chartKind,
        nodes: (Array.isArray(chart.nodes) ? chart.nodes : []).filter((node) => node?.id).map((node) => ({
          id: node.id,
          parentId: node.parentId ?? null,
          chapterId: node.chapterId ?? null,
          nodeKind: node.nodeKind ?? "role",
          label: typeof node.label === "string" ? node.label : "",
          subtitle: typeof node.subtitle === "string" && node.subtitle.trim() ? node.subtitle : null,
          positionX: Number.isFinite(node.positionX) ? node.positionX : 0,
          positionY: Number.isFinite(node.positionY) ? node.positionY : 0,
          sortOrder: Number.isFinite(node.sortOrder) ? node.sortOrder : 0,
          // Descriptive columns the import lane adds (API-CONTRACT.md 1.1).
          // Optional on purpose: this client runs against a database that may
          // not carry them yet, and a missing label is rendered as absent
          // rather than as an empty chip.
          badge: text(node.badge),
          roleClass: text(node.roleClass),
          vacant: node.vacant === true,
          reportsToLabel: text(node.reportsToLabel),
          chipLabel: text(node.chipLabel),
          sourceLabel: text(node.sourceLabel),
          sourceAsOf: text(node.sourceAsOf),
          // The server's
          // effective seat state. A database without the column sends none,
          // and an absent state reads unconfirmed, never confirmed.
          seatStatus: ["confirmed", "unconfirmed", "unknown", "stale"].includes(node.seatStatus) ? node.seatStatus : "unconfirmed",
          seatStatusReviewedOn: text(node.seatStatusReviewedOn),
          collapsedByDefault: node.collapsedByDefault === true,
        })),
        // The RPC already refuses every kind but reports_to and every edge
        // whose participants did not resolve to nodes of this chart. The
        // client repeats the node check only so a stale payload cannot draw a
        // line to a node it is not rendering.
        edges: (() => {
          const ids = new Set((Array.isArray(chart.nodes) ? chart.nodes : []).map((node) => node?.id).filter(Boolean));
          return (Array.isArray(chart.edges) ? chart.edges : [])
            .filter((edge) => edge?.id && edge.kind === "reports_to" && ids.has(edge.sourceId) && ids.has(edge.targetId))
            .map((edge) => ({ id: edge.id, sourceId: edge.sourceId, targetId: edge.targetId, kind: "reports_to" }));
        })(),
      })),
  };
}

export async function getAppointmentSlots(client, { type, duration, from, to, stewardId = null }) {
  return expectWrite(await client.rpc("get_appointment_slots", {
    p_type: type,
    p_duration: duration,
    p_from: from,
    p_to: to,
    p_steward: stewardId,
  }), "Open times");
}

export async function bookAppointment(client, { type, duration, startsAt, place, stewardId = null, reason = "general" }) {
  return expectWrite(await client.rpc("book_appointment", {
    p_type: type,
    p_duration: duration,
    p_starts_at: startsAt,
    p_place: place,
    p_steward: stewardId,
    p_reason: reason,
  }), "Book appointment");
}

export async function cancelAppointment(client, appointmentId) {
  return expectWrite(await client.rpc("cancel_appointment", { p_id: appointmentId }), "Cancel appointment");
}

export async function rescheduleAppointment(client, appointmentId, startsAt) {
  return expectWrite(await client.rpc("reschedule_appointment", { p_id: appointmentId, p_starts_at: startsAt }), "Reschedule");
}

// Steward-side slot lookup must pin p_steward to the authenticated caller.
// Passing null would aggregate every chapter steward and offer times the
// same-steward reschedule RPC must reject.
export async function getStewardRescheduleSlots(client, { type, duration, from, to }) {
  const authResult = await client.auth.getUser();
  if (authResult.error || !authResult.data?.user?.id) {
    throw new MemberApiError("Open times", authResult.error || { message: "authentication required" });
  }
  return getAppointmentSlots(client, {
    type, duration, from, to, stewardId: authResult.data.user.id,
  });
}

export async function markAppointmentOutcome(client, appointmentId, outcome) {
  return expectWrite(await client.rpc("mark_appointment_outcome", { p_id: appointmentId, p_outcome: outcome }), "Appointment outcome");
}

export async function loadStewardAppointments(client) {
  const desk = await expectWrite(await client.rpc("get_steward_appointments"), "Appointments desk");
  // Page-one cursors for the panel's two paged lists (sol PR #734 F9). The
  // blob's rows are camelCase jsonb — unlike the desk pagers above, the picks
  // read startsAt, not starts_at. Totals arrive from the RPC; the coalesce
  // keeps an older payload shape honest (rows.length, never more).
  const upcoming = desk?.upcoming || [];
  const recent = desk?.recent || [];
  return {
    ...desk,
    upcomingCursor: stewardPageCursor(upcoming, STEWARD_APPT_UPCOMING_PAGE, (last) => ({ startsAt: last.startsAt, id: last.id })),
    upcomingTotal: desk?.upcomingTotal ?? upcoming.length,
    recentCursor: stewardPageCursor(recent, STEWARD_APPT_RECENT_PAGE, (last) => ({ startsAt: last.startsAt, id: last.id })),
    recentTotal: desk?.recentTotal ?? recent.length,
  };
}

// Keyset pages for the appointments panel's two lists (sol PR #734 F9): no
// search or filter — p_scope picks the list and the walk direction (upcoming
// ascends so ended-but-unmarked rows surface first; recent descends).
export async function loadStewardAppointmentsPage(client, { scope = "upcoming", cursor = null, limit } = {}) {
  const cap = scope === "recent" ? STEWARD_APPT_RECENT_PAGE : STEWARD_APPT_UPCOMING_PAGE;
  const pageSize = Math.min(Math.max(Number(limit) || cap, 1), cap);
  const result = await client.rpc("list_steward_appointments", {
    p_scope: scope,
    p_after_starts: cursor?.startsAt ?? null,
    p_after_id: cursor?.id ?? null,
    p_limit: pageSize,
  });
  const rows = requireData(result, "Appointments desk");
  return {
    rows: rows.map((item) => ({
      id: item.id,
      memberName: item.member_name || "Member",
      type: item.appointment_type,
      durationMinutes: item.duration_minutes,
      startsAt: item.starts_at,
      endsAt: item.ends_at,
      place: item.place,
      status: item.status,
      reasonCategory: item.reason_category,
      routedVia: item.routed_via,
    })),
    nextCursor: stewardPageCursor(rows, pageSize, (last) => ({ startsAt: last.starts_at, id: last.id })),
    total: stewardPageTotal(rows, cursor),
  };
}

export async function setAppointmentSchedule(client, fields) {
  return expectWrite(await client.rpc("set_appointment_schedule", {
    p_timezone: fields.timezone ?? null,
    p_min_notice_minutes: fields.minNoticeMinutes ?? null,
    p_buffer_before_minutes: fields.bufferBeforeMinutes ?? null,
    p_buffer_after_minutes: fields.bufferAfterMinutes ?? null,
    p_max_per_day: fields.maxPerDay ?? null,
    p_accepting: fields.accepting ?? null,
  }), "Availability");
}

export async function setAppointmentWindows(client, windows) {
  return expectWrite(await client.rpc("set_appointment_windows", { p_windows: windows }), "Availability");
}

export async function addAppointmentBlackout(client, startDate, endDate) {
  return expectWrite(await client.rpc("add_appointment_blackout", { p_start_date: startDate, p_end_date: endDate }), "Blackout");
}

export async function archiveAppointmentBlackout(client, blackoutId) {
  return expectWrite(await client.rpc("archive_appointment_blackout", { p_id: blackoutId }), "Blackout archive");
}

export async function loadArchivedAppointmentBlackouts(client, cursor = null) {
  const result = await expectWrite(await client.rpc("list_archived_appointment_blackouts", {
    p_before: cursor?.archivedAt ?? null,
    p_before_id: cursor?.id ?? null,
  }), "Archived blackouts");
  if (!Array.isArray(result?.items)) throw new Error("Invalid archived blackout page");
  return { items: result.items, next: result.next ?? null };
}

export async function restoreAppointmentBlackout(client, blackoutId) {
  return expectWrite(await client.rpc("restore_appointment_blackout", { p_id: blackoutId }), "Blackout restore");
}

export async function requestCalendarConnection(client, provider) {
  return expectWrite(await client.rpc("request_calendar_connection", { p_provider: provider }), "Calendar connection");
}

export async function removeCalendarConnection(client, provider) {
  return expectWrite(await client.rpc("remove_calendar_connection", { p_provider: provider }), "Calendar connection");
}

export async function loadCalendarImportStatus(client) {
  const rows = await expectWrite(
    await client.rpc("get_my_calendar_import_status"),
    "Calendar import status",
  );
  return Array.isArray(rows) ? rows : [];
}

// UB-RWD-04: one MFA/admin server boundary owns every economy write. The
// editor receives inactive items too (catalog CRUD uses retirement, never a
// destructive delete that would orphan grants) and immutable form-template
// point versions as a read-only cross-reference.
export async function loadAdminRewardEconomy(client) {
  const data = await expectWrite(await client.rpc("get_admin_reward_economy"), "Reward economy");
  return {
    rules: (data.rules || []).map((row) => ({
      actionKind: row.action_kind,
      label: row.label,
      points: row.points,
      weeklyCap: row.weekly_cap ?? null,
    })),
    tiers: (data.tiers || []).map((row) => ({
      tier: row.tier,
      name: row.name,
      minPoints: row.min_points,
    })),
    items: (data.items || []).map((row) => ({
      key: row.key,
      ...rewardDisplayLabels(row),
      icon: row.icon,
      bucket: row.bucket,
      minTier: row.min_tier,
      fulfillment: row.fulfillment,
      sort: row.sort,
      active: Boolean(row.active),
      effectKind: row.effect_kind,
      effectConfig: row.effect_config || {},
    })),
    formTemplatePoints: data.formTemplatePoints || [],
    revisions: data.revisions || [],
    // The rules, tiers and items are shared by every organization, so
    // only the platform operator may change them.
    sharedEditable: data.sharedEditable !== false,
  };
}

export async function saveRewardPointRule(client, fields) {
  return expectWrite(await client.rpc("save_reward_point_rule", {
    p_action_kind: fields.actionKind,
    p_points: fields.points,
    p_weekly_cap: fields.weeklyCap ?? null,
  }), "Save point rule");
}

export async function saveRewardTier(client, fields) {
  return expectWrite(await client.rpc("save_reward_tier", {
    p_tier: fields.tier,
    p_name: fields.name.trim(),
    p_min_points: fields.minPoints,
  }), "Save reward tier");
}

export async function saveRewardItem(client, fields) {
  return expectWrite(await client.rpc("save_reward_item", {
    p_key: fields.key.trim(),
    p_label_en: fields.labelEn.trim(),
    p_label_es: fields.labelEs.trim(),
    p_icon: fields.icon.trim(),
    p_bucket: fields.bucket,
    p_min_tier: fields.minTier,
    p_fulfillment: fields.fulfillment,
    p_sort: fields.sort,
    p_active: Boolean(fields.active),
    p_effect_kind: fields.effectKind,
    p_effect_config: fields.effectConfig || {},
  }), "Save reward item");
}

export async function loadAdminMemberDirectory(client, options = {}) {
  const after = options.after ?? null;
  const limit = Number.isSafeInteger(options.limit) ? Math.max(1, Math.min(options.limit, 50)) : 25;
  const data = requireData(await client.rpc("get_admin_member_directory", {
    p_query: String(options.query ?? "").trim(),
    p_after_name: after?.name ?? null,
    p_after_id: after?.id ?? null,
    p_limit: limit,
  }), "Member directory");
  if (!data || !Array.isArray(data.items)) throw new Error("Member directory: invalid response");
  return { items: data.items, nextCursor: data.nextCursor ?? null, context: directoryContext(data.context) };
}

// The organization and chapter a directory page was read under. The export
// binds to it, so a chapter switched in another tab cannot swap the file.
function directoryContext(value) {
  return typeof value?.organizationId === "string" && typeof value?.chapterId === "string"
    ? { organizationId: value.organizationId, chapterId: value.chapterId }
    : null;
}

// The server builds
// the CSV from the same scope and fields as the directory and logs the export;
// the browser only saves the file it is given. `context` is the displayed
// directory's own context; without it there is nothing to bind to.
export async function exportMemberDirectoryCsv(client, context, locale = "en") {
  const bound = directoryContext(context);
  if (!bound) throw new Error("Export member directory: no directory context");
  const data = requireData(await client.rpc("export_member_directory_csv", {
    p_expected_org: bound.organizationId,
    p_expected_chapter: bound.chapterId,
    p_locale: languageOrDefault(locale),
  }), "Export member directory");
  if (!data || typeof data.csv !== "string" || !Number.isSafeInteger(data.rowCount)) {
    throw new Error("Export member directory: invalid response");
  }
  return { csv: data.csv, rowCount: data.rowCount, scope: data.scope === "organization" ? "organization" : "chapter" };
}

// Whether the caller's administrator role or office reads the directory. An
// ordinary member gets { canRead: false } and no member data. canExport is
// false for the Secretary-Treasurer budget office, which reads but no longer
// exports; a server without the field keeps offering the export.
export async function loadMemberDirectoryAccess(client) {
  const data = requireData(await client.rpc("get_member_directory_access"), "Member directory access");
  return {
    canRead: data?.canRead === true,
    canExport: data?.canRead === true && data?.canExport !== false,
    scope: data?.scope === "organization" ? "organization" : data?.scope === "chapter" ? "chapter" : null,
  };
}

// The caller's own recovery-code standing, for the admin's own row on the
// two-step status page:
// no admin can reset their own second factor, so their codes are the way back.
export async function loadMfaRecoveryCodeStatus(client) {
  const data = requireData(await client.rpc("get_mfa_recovery_code_status"), "Recovery code status");
  if (!data || !Number.isInteger(data.unusedCount)) throw new Error("Recovery code status: invalid response");
  return { generation: Number(data.generation) || 0, unusedCount: data.unusedCount };
}

export async function loadAdminOrgStructure(client) {
  const data = requireData(await client.rpc("get_admin_org_structure"), "Organization structure");
  if (!data || !Array.isArray(data.chapters)) throw new Error("Organization structure: invalid response");
  return data;
}

export async function createAdminChapter(client, fields) {
  return expectWrite(await client.rpc("create_admin_chapter", {
    p_id: fields.id.trim().toLowerCase(),
    p_name: fields.name.trim(),
    p_region: fields.region.trim() || null,
    ...(fields.orderIndex == null ? {} : { p_order_index: Number(fields.orderIndex) }),
  }), "Create chapter");
}

export async function updateAdminChapter(client, chapterId, fields) {
  return expectWrite(await client.rpc("update_admin_chapter", {
    p_chapter_id: chapterId,
    p_name: fields.name.trim(),
    p_region: fields.region.trim() || null,
    p_order_index: Number(fields.orderIndex),
  }), "Update chapter");
}

export async function grantMemberRole(client, userId, role, chapterId = null) {
  if (role === "steward") {
    const scope = chapterId && typeof chapterId === "object" ? chapterId : null;
    if (!scope?.chapterId || !scope?.unitId) throw new MemberApiError("Grant steward", { message: "Choose a chapter and unit", code: "22023" });
    const result = await expectWrite(await client.rpc("set_member_access_role", {
      p_user: userId, p_chapter: scope.chapterId, p_role: "steward", p_enabled: true,
      p_unit: scope.unitId, p_committee: null,
    }), "Grant steward");
    return { ...result, granted: result.updated === true };
  }
  // MI1 staff desks authorize against organization_role_grants. The admin
  // plane therefore uses the selected-organization role command instead of
  // the legacy chapter-role RPC. Keep the ignored argument for API
  // compatibility with older callers while they migrate.
  void chapterId;
  const result = await expectWrite(await client.rpc("set_member_organization_role", {
    p_user_id: userId,
    p_role: role,
    p_enabled: true,
  }), "Grant role");
  return { ...result, granted: result.changed };
}

export async function revokeMemberRole(client, userId, role) {
  if (requiresRosterPreview(role)) {
    throw new MemberApiError("Revoke role", { message: "Assignment preview required." });
  }
  const result = await expectWrite(await client.rpc("set_member_organization_role", {
    p_user_id: userId,
    p_role: role,
    p_enabled: false,
  }), "Revoke role");
  return { ...result, revoked: result.changed };
}

export async function adminSearchMembers(client, query) {
  return requireData(await client.rpc("admin_search_members", { p_query: query.trim() }), "Member search");
}

export async function adminSearchRecoveryMembers(client, query) {
  return requireData(await client.rpc("admin_search_recovery_members", { p_query: query.trim() }), "Recovery member search");
}

// Org staff-MFA policy (UB-IDN-03). expectWrite, not softData: an admin toggling
// a security control must never be told it worked when it did not, and the
// server refuses the enable outright when the calling admin has not enrolled —
// that refusal is the message the admin needs to read, verbatim.
export async function setStaffMfaPolicy(client, required) {
  return expectWrite(await client.rpc("set_staff_mfa_policy", { p_required: Boolean(required) }), "Staff two-step policy");
}

export async function setMemberMfaPolicy(client, required) {
  return requireData(await client.rpc("set_member_mfa_policy", {
    p_required: Boolean(required),
  }), "Member two-step policy");
}

export async function setCompassAiEnabled(client, enabled) {
  return expectWrite(await client.rpc("set_compass_ai_enabled", { p_enabled: Boolean(enabled) }), "Guide availability");
}

export async function setCompassAiRoleLimit(client, role, hourlyLimit) {
  return expectWrite(await client.rpc("set_compass_ai_role_limit", {
    p_role: role,
    p_hourly_limit: Number(hourlyLimit),
  }), "Guide role limit");
}

export async function attestCompassAiProvider(client, fields) {
  return expectWrite(await client.rpc("attest_compass_ai_provider", {
    p_evidence_ref: fields.evidenceRef.trim(),
    p_expires_at: fields.expiresAt || null,
    p_confirm_zero_data_retention: fields.confirmZeroDataRetention === true,
    p_confirm_disallow_prompt_training: fields.confirmDisallowPromptTraining === true,
    p_status: fields.status,
  }), "Guide provider attestation");
}

// The check-in code is optional: a deadline or reminder has none, and the
// database refuses every check-in for an event without one. On update, an
// omitted code (null) keeps the current one and removeCheckInCode sends the
// empty string, which removes it.
function expectEventWrite(result, useModel, label) {
  if (useModel && result.error && (result.status === 404 || ['PGRST202', '42883'].includes(result.error.code))) {
    throw new MemberApiError(label, { ...errorWithMissingFunctionCode(result), message: 'This feature needs the database update. Please try again after the update is complete.' });
  }
  return expectWrite(result, label);
}

export async function createAdminEvent(client, fields) {
  const repeat = meetingRepeatRpcArgs(fields);
  const useModel = (fields.eventKind ?? 'meeting') !== 'meeting' || Boolean(fields.endsAt) || Boolean(fields.eventDate)
    || repeat.p_occurrences !== 1 || Boolean(repeat.p_repeat_frequency);
  const common = {
    p_id: fields.id.trim(),
    p_title: fields.title.trim(),
    p_starts_at: fields.startsAt,
    p_location: fields.location.trim(),
    p_summary: fields.summary.trim(),
    p_check_in_code: fields.checkInCode?.trim().toUpperCase() || null,
    p_is_public: fields.isPublic === true,
    p_is_public_across_agencies: fields.isPublicAcrossAgencies === true,
  };
  const model = {
    p_kind: fields.eventKind ?? 'meeting',
    p_event_date: fields.eventDate || null,
    p_ends_at: fields.endsAt || null,
    ...repeat,
    p_timezone: fields.timezone || 'America/New_York',
  };
  // RSVP collection off is set in the create's own transaction, so the event
  // is never visible open for RSVPs.
  if (fields.rsvpOpen === false) {
    return expectEventWrite(await client.rpc("create_member_event_with_rsvp", { ...common, ...model, p_rsvp_open: false }), true, 'Create event');
  }
  const result = useModel
    ? await client.rpc("create_member_event_model", { ...common, ...model })
    : await client.rpc("create_member_event", common);
  return expectEventWrite(result, useModel, 'Create event');
}

export async function updateAdminEvent(client, eventId, fields) {
  const schedule = fields.schedule;
  const useModel = fields.eventModelRequired === true || (schedule != null
    && (schedule.kind !== 'meeting' || Boolean(schedule.endsAt) || Boolean(schedule.eventDate)));
  const common = {
    p_id: eventId,
    p_title: fields.title?.trim() || null,
    p_starts_at: useModel ? fields.startsAt || null : schedule ? schedule.startsAt : fields.startsAt || null,
    p_location: fields.location?.trim() || null,
    p_summary: fields.summary?.trim() || null,
    p_check_in_code: fields.removeCheckInCode === true ? '' : fields.checkInCode?.trim().toUpperCase() || null,
    p_is_public: typeof fields.isPublic === 'boolean' ? fields.isPublic : null,
    p_is_public_across_agencies: typeof fields.isPublicAcrossAgencies === 'boolean' ? fields.isPublicAcrossAgencies : null,
  };
  // The version the editor opened:
  // the database refuses the save if the event changed since, an undo
  // included, rather than putting back a value the undo took away.
  const versioned = Number.isInteger(fields.expectedVersion) ? { ...common, p_expected_version: fields.expectedVersion } : common;
  const send = (args) => (useModel
    ? client.rpc("update_member_event_model", { ...args, p_schedule: schedule ?? null })
    : client.rpc("update_member_event", args));
  // Sent once, with the version: a resend without it ran as whoever
  // was signed in by then and lost the stale-edit and undo protection. Both
  // updates take a version since 20261104110000.
  return expectEventWrite(await send(versioned), useModel, 'Update event');
}

// RSVP collection per event,
// on its own RPC like the agenda so the create and update signatures stay.
export async function setAdminEventRsvpOpen(client, eventId, open, expectedVersion) {
  const common = { p_id: eventId, p_open: open === true };
  // Refused if the event changed since the update before it, an undo included.
  const versioned = Number.isInteger(expectedVersion) ? { ...common, p_expected_version: expectedVersion } : common;
  // Sent once, with the version; it takes one since 20261106120000.
  return expectWrite(await client.rpc("set_member_event_rsvp_open", versioned), "Set event RSVP collection");
}

// Staff-only event drafts live apart from member_events, so no member read can
// see one. Publishing is an ordinary createAdminEvent, then archival.
export async function listAdminEventDrafts(client) {
  return requireData(await client.rpc("list_member_event_drafts"), "Event drafts");
}

export async function listArchivedAdminEventDrafts(client, cursor) {
  return requireData(await client.rpc("list_archived_member_event_drafts", {
    p_before: cursor?.archivedAt ?? null,
    p_before_id: cursor?.id ?? null,
  }), "Archived event drafts");
}

export async function saveAdminEventDraft(client, draftId, fields) {
  return expectWrite(await client.rpc("save_member_event_draft", {
    p_draft_id: draftId || null,
    p_fields: fields,
  }), "Save event draft");
}

export async function archiveAdminEventDraft(client, draftId) {
  return expectWrite(await client.rpc("archive_member_event_draft", { p_draft_id: draftId }), "Archive event draft");
}

export async function restoreAdminEventDraft(client, draftId) {
  return expectWrite(await client.rpc("restore_member_event_draft", { p_draft_id: draftId }), "Restore event draft");
}

// The meeting agenda: set or cleared on its
// own RPC so the eight-argument update_member_event signature is unchanged.
export async function setAdminEventAgenda(client, eventId, agenda, expectedVersion) {
  const common = { p_id: eventId, p_agenda: agenda?.trim() || null };
  // Refused if the event changed since the editor opened, an undo included.
  const versioned = Number.isInteger(expectedVersion) ? { ...common, p_expected_version: expectedVersion } : common;
  // Sent once, with the version; it takes one since 20261104110000.
  return expectWrite(await client.rpc("set_member_event_agenda", versioned), "Set event agenda");
}

// A meeting's optional quorum
// (staff, own chapter) and, for the meetings a caller can see, the checked-in
// count toward it. Only the two numbers ever come back.
export async function setMemberEventQuorum(client, eventId, quorum) {
  return expectWrite(await client.rpc("set_member_event_quorum", {
    p_id: eventId,
    p_quorum: Number.isInteger(quorum) ? quorum : null,
  }), "Set meeting quorum");
}

// The read takes at most 200 ids, so a longer list goes in batches of 200.
const MEMBER_EVENT_QUORUM_BATCH = 200;

export async function loadMemberEventQuorum(client, eventIds) {
  const ids = [...new Set((eventIds || []).filter((id) => typeof id === "string" && id))];
  const batches = [];
  for (let start = 0; start < ids.length; start += MEMBER_EVENT_QUORUM_BATCH) {
    batches.push(ids.slice(start, start + MEMBER_EVENT_QUORUM_BATCH));
  }
  const results = await Promise.all(batches.map(async (batch) =>
    requireData(await client.rpc("get_member_event_quorum", { p_event_ids: batch }), "Meeting quorum") ?? []));
  return new Map(results.flatMap((rows) => (Array.isArray(rows) ? rows : []))
    .filter((row) => typeof row?.eventId === "string" && Number.isInteger(row.quorum) && Number.isInteger(row.checkedIn))
    .map((row) => [row.eventId, { quorum: row.quorum, checkedIn: row.checkedIn }]));
}

export async function cancelAdminEvent(client, eventId, reason) {
  return expectWrite(await client.rpc("cancel_member_event", {
    p_id: eventId,
    p_reason: reason?.trim() || null,
  }), "Cancel event");
}

export async function restoreAdminEvent(client, eventId) {
  return expectWrite(await client.rpc("restore_member_event", { p_id: eventId }), "Restore event");
}

export async function deleteAdminEvent(client, eventId) {
  return expectWrite(await client.rpc("delete_member_event", { p_id: eventId }), "Delete event");
}

// A deleted event is kept for its chapter's event staff. One page is
// asked for one row past its size, so the list knows whether more follow.
// A page starts after the last row shown (its archive time and
// id), so a delete or restore by someone else neither repeats nor skips a row.
export const ARCHIVED_EVENT_PAGE_SIZE = 50;

export async function listArchivedAdminEvents(client, after = null) {
  const rows = requireData(await client.rpc("list_archived_member_events", {
    p_before_archived_at: after?.archivedAt ?? null,
    p_before_id: after?.archiveId ?? null,
    p_limit: ARCHIVED_EVENT_PAGE_SIZE + 1,
  }), "Archived events");
  if (!Array.isArray(rows)) throw new Error("Archived events: invalid response");
  return {
    rows: rows.slice(0, ARCHIVED_EVENT_PAGE_SIZE).map((row) => ({
      archiveId: row.archive_id,
      eventId: row.event_id,
      title: row.title ?? "",
      startsAt: row.starts_at ?? null,
      endsAt: row.ends_at ?? null,
      eventKind: row.event_kind ?? "meeting",
      eventDate: row.event_date ?? null,
      location: row.location ?? "",
      wasPublic: row.was_public === true,
      wasCancelled: row.was_cancelled === true,
      goingCount: Number.isInteger(row.rsvp_count) ? row.rsvp_count : 0,
      idTaken: row.id_taken === true,
      idHeld: row.id_held === true,
      archivedAt: row.archived_at ?? null,
      archivedByName: row.archived_by_name ?? null,
    })),
    hasMore: rows.length > ARCHIVED_EVENT_PAGE_SIZE,
  };
}

// Puts one deleted event back, unshared, telling nobody (not the cancellation
// restore above, which tells the people going).
export async function restoreArchivedAdminEvent(client, archiveId) {
  return expectWrite(await client.rpc("restore_archived_member_event", { p_archive_id: archiveId }), "Restore deleted event");
}

// UB-EVT-06: the events desk is a staff TOOL, so it must load for the four
// hats that cannot call the admin plane's roster/audit/MFA RPCs. This reads
// the one RPC they are now allowed — deliberately not loadAdminDesk, whose
// other four calls would 42501 for a steward and blank the whole desk.
export async function loadEventsDesk(client, lang = "en") {
  const events = requireData(await client.rpc("get_admin_events"), "Event manager");
  return {
    events: events.map((item) => ({
      ...item,
      ...eventModelLabels(item, lang),
    })),
  };
}

export async function triageStewardRequest(client, requestId, action) {
  return expectWrite(await client.rpc("triage_steward_request", { p_request_id: requestId, p_action: action }), "Triage request");
}

// The first message to the member of an
// open request the caller holds. The same operation id stores one message.
export async function sendStewardRequestMessage(client, requestId, body, operationId) {
  const label = "Send steward request message";
  const result = await client.rpc("send_steward_request_message", {
    p_request_id: requestId, p_body: body.trim(), p_operation_id: operationId,
  });
  // PostgREST can report a decoding error even on a successful HTTP
  // response. Neither that nor a missing response proves a refusal.
  if (result?.error && ((result.status != null && (!Number.isInteger(result.status) || result.status < 400))
    || result.data != null || result.status > 500 || (result.status === 500 && (result.data !== null || !["54000", "55000", "55006", "55P03", "57014"].includes(result.error.code))))) {
    const failure = new MemberApiError(label, { message: "Unconfirmed message response", details: "steward_request_message_unconfirmed" });
    failure.status = result.status;
    throw failure;
  }
  const receipt = await expectMessageWrite(result ?? {}, label);
  // A replay can confirm the stored message after its conversation is gone.
  // Then the link is explicitly null, never missing.
  const hasId = (id) => typeof id === "string" && UUID_PATTERN.test(id);
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt) || receipt.practice
    || !hasId(receipt.messageId)
    || (receipt.conversationId !== null && !hasId(receipt.conversationId))
    // An answer that names another request or key belongs to another send.
    || (receipt.requestId ?? requestId) !== requestId || (receipt.operationId ?? operationId) !== operationId
    // A database call that ran answers 200. "Accepted" and "no content" say nothing about the message.
    || (result.status != null && result.status !== 200)) {
    throw new MemberApiError(label, { message: "Missing message receipt", details: "steward_request_message_unconfirmed" });
  }
  return receipt;
}

export async function sendStewardReply(client, conversationId, body, operationKey = null) {
  return expectMessageWrite(await client.rpc("send_steward_reply", withMessageKey({ p_conversation_id: conversationId, p_body: body.trim() }, operationKey)), "Send steward reply");
}

export async function sendStewardResource(client, conversationId, documentId, body = "", operationKey = null) {
  return expectMessageWrite(await client.rpc("send_steward_resource", withMessageKey({
    p_conversation_id: conversationId,
    p_document_id: documentId,
    p_body: body.trim() || null,
  }, operationKey)), "Send steward resource");
}

export async function listScheduledMemberMessages(client, conversationId) {
  const result = await client.from("member_scheduled_messages")
    .select("id,conversation_id,sender_kind,body,scheduled_for,status,failure_reason,created_at")
    .eq("conversation_id", conversationId)
    .eq("status", "pending")
    .order("scheduled_for");
  return requireData(result, "Scheduled messages");
}

// A cancelled send keeps its
// row. The author's newest cancelled sends in one conversation that still have
// text (redaction and retention clear it) can go back into the message box.
// Filtered to the conversation and ordered newest first before the limit.
export const CANCELLED_SCHEDULED_SHOWN = 10;

// senderKind narrows the read to sends made under one hat (the steward desk
// asks for its own steward replies only, never the same person's member sends).
export async function listCancelledScheduledMemberMessages(client, conversationId, { senderKind = null } = {}) {
  let query = client.from("member_scheduled_messages")
    .select("id,conversation_id,sender_kind,body,scheduled_for,status,created_at")
    .eq("conversation_id", conversationId)
    .eq("status", "cancelled")
    .not("body", "is", null)
    .is("redacted_at", null);
  if (senderKind) query = query.eq("sender_kind", senderKind);
  const result = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(CANCELLED_SCHEDULED_SHOWN);
  return requireData(result, "Cancelled scheduled messages");
}

export async function listMemberContactNotes(client, conversationId) {
  return requireData(await client.rpc("list_member_contact_notes", {
    p_conversation_id: conversationId,
  }), "Contact notes");
}

export async function createMemberContactNote(client, conversationId, note, sourceMessageId = null) {
  return expectWrite(await client.rpc("create_member_contact_note", {
    p_conversation_id: conversationId,
    p_note: note.trim(),
    p_source_message_id: sourceMessageId,
  }), "Create contact note");
}

export async function listStewardEmailIntakes(client, status = "pending", limit = 50) {
  return requireData(await client.rpc("list_steward_email_intakes", {
    p_status: status,
    p_limit: limit,
  }), "Email intake");
}

export async function reviewStewardEmailIntake(client, intakeId, action) {
  return expectWrite(await client.rpc("review_steward_email_intake", {
    p_intake_id: intakeId,
    p_action: action,
  }), "Review email intake");
}

export async function createEventFromMemberMessage(client, messageId, fields) {
  return expectWrite(await client.rpc("create_event_from_member_message", {
    p_message_id: messageId,
    p_event_id: fields.id.trim(),
    p_title: fields.title.trim(),
    p_starts_at: fields.startsAt,
    p_location: fields.location.trim(),
    p_summary: fields.summary.trim(),
    p_check_in_code: fields.checkInCode.trim().toUpperCase(),
  }), "Create event from message");
}

// The audience a broadcast is
// published against is part of who is allowed to read it, so it travels
// explicitly instead of riding the RPC's default. "organization" means the
// publisher's own organization and never every tenant; the database refuses it
// outright unless the caller holds an organization-wide steward hat. An
// unrecognised value is rejected here rather than sent, because a typo that
// reached the RPC would surface as a generic 22023 with no audience in it.
export const BROADCAST_AUDIENCES = ["chapter", "organization"];

export async function publishMemberBroadcast(client, title, body, locale = "en", audienceScope = "chapter", operationKey) {
  const audience = typeof audienceScope === "string" ? audienceScope.trim().toLowerCase() : "";
  if (!BROADCAST_AUDIENCES.includes(audience)) {
    // MemberApiError, not a bare Error: every other failure this module raises
    // carries the same label/code shape, and a refusal the client made itself
    // should not be the one exception a caller has to special-case. `code`
    // stays null because no server rejected this — the call never left.
    throw new MemberApiError("Publish broadcast", {
      message: `audience must be ${BROADCAST_AUDIENCES.join(" or ")}`,
    });
  }
  // operationKey is the composer's draft key: every attempt of the draft
  // carries it, so a retry after a lost reply gets the published notice back
  // instead of a second one.
  const result = await publishNoticeOnce({
    p_title: title.trim(),
    p_body: body.trim(),
    p_locale: locale,
    p_audience_scope: audience,
  }, (sent) => client.rpc("publish_member_broadcast", sent), operationKey);
  return expectWrite(result, "Publish broadcast");
}

export async function retractMemberBroadcast(client, broadcastId) {
  return expectWrite(await client.rpc("retract_member_broadcast", { p_broadcast_id: broadcastId }), "Archive broadcast");
}

export async function restoreMemberBroadcast(client, broadcastId) {
  return expectWrite(await client.rpc("restore_member_broadcast", { p_broadcast_id: broadcastId }), "Restore broadcast");
}

export async function stewardStartFormReview(client, formId) {
  return expectWrite(await client.rpc("steward_start_review", { p_form_id: formId }), "Start review");
}

// What a steward's review showed: the signature's fields (a sealed
// form by its stored version, never its answers; an ordinary one by its
// answers; the confirmed attachment ids) plus the accepted co-signers shown.
export function formApprovalExpectation(review) {
  const expected = formSignatureExpectation(review);
  return expected ? { ...expected, cosignerIds: Array.isArray(review.cosignerIds) ? review.cosignerIds : [] } : null;
}

// approve_form and approve_and_open_case compare `review` under the form lock
// and refuse with PT409 form_changed_since_review, approving nothing, when the
// filing changed after the steward's read. Sent once, with the expectation: a resend without it ran as whoever was signed in by then and
// approved content nobody reviewed. Both take it since 20261113123000.
async function approvalRpc(send, formId, note, review) {
  const common = { p_form_id: formId, p_note: note && note.trim() ? note.trim() : null };
  const expected = formApprovalExpectation(review);
  // The website never approves without naming what the steward saw: with nothing to compare the server would approve
  // whatever is stored.
  if (!expected) throw new Error("approval-review-required");
  return send({ ...common, p_expected: expected });
}

export async function approveForm(client, formId, note, review = null) {
  return expectWrite(await approvalRpc((args) => client.rpc("approve_form", args), formId, note, review), "Approve form");
}

export async function returnForm(client, formId, note) {
  return expectWrite(await client.rpc("return_form", { p_form_id: formId, p_note: note.trim() }), "Return form");
}

export async function openFormAsCase(client, formId) {
  return expectWrite(await client.rpc("open_form_as_case", { p_form_id: formId }), "Open form as case");
}

// One transaction server-side: a case-open failure rolls the approval back,
// so a grievance can never end up approved-but-caseless from this path.
export async function approveAndOpenFormCase(client, formId, note, review = null) {
  return expectWrite(await approvalRpc((args) => client.rpc("approve_and_open_case", args), formId, note, review), "Approve and open case");
}

export async function markChapterSpaceRead(client, spaceId) {
  return expectWrite(await client.rpc("mark_chapter_space_read", { p_space_id: spaceId }), "Mark channel read");
}

// Kept at the end of the
// module so line-pinned callers above do not move. expectedUpdatedAt is the
// setting's updatedAt from the admin read (null when it showed the default);
// a newer change by another admin is refused with 40001.
export async function setOrganizationSetting(client, key, value, expectedUpdatedAt = null) {
  return expectWrite(await client.rpc("set_organization_setting", {
    p_key: key,
    p_value: value,
    p_expected_updated_at: expectedUpdatedAt,
  }), "Save organization setting");
}

export async function resetOrganizationSetting(client, key, expectedUpdatedAt = null) {
  return expectWrite(await client.rpc("reset_organization_setting", {
    p_key: key,
    p_expected_updated_at: expectedUpdatedAt,
  }), "Reset organization setting");
}

export async function loadOrganizationConfigurationAudit(client, key = null, limit = 50) {
  const data = await expectWrite(await client.rpc("list_organization_configuration_audit", {
    p_setting_key: key,
    p_limit: limit,
  }), "Load configuration history");
  return Array.isArray(data?.items) ? data.items : [];
}

// Draft announcements a new
// event prepares for its chapter's stewards. Appended at the end of the module
// so the pinned call-site lines above do not move.
// Drafts are chapter-wide announcements, and a
// steward limited to a unit may not send chapter-wide notices, so the server
// refuses them the drafts read. With chapterNotices, ask the chapter office
// read first, as the chapter office panel does, and skip the call (no drafts)
// only when that read answers that the caller may not send to the whole
// chapter; when it fails or says nothing, the drafts read goes ahead and the
// server decides, as the panel's `unscopedNotices !== false` does.
export async function listAnnouncementDrafts(client, { chapterNotices = false } = {}) {
  if (chapterNotices) {
    const office = await client.rpc("get_chapter_office_access");
    if (!office?.error && office?.data?.unscopedNotices === false) return [];
  }
  const data = await expectWrite(await client.rpc("list_announcement_drafts"), "Load announcement drafts");
  return Array.isArray(data?.drafts) ? data.drafts.filter((draft) => draft && typeof draft.id === "string"
    && typeof draft.title === "string" && typeof draft.body === "string") : [];
}

export async function resolveAnnouncementDraft(client, draftId, state) {
  if (!["published", "dismissed"].includes(state)) throw new MemberApiError("Resolve announcement draft", { message: "invalid draft state" });
  return expectWrite(await client.rpc("resolve_announcement_draft", { p_draft_id: draftId, p_state: state }), "Resolve announcement draft");
}

// The invitation desk read shared by admins and chapter Presidents, for planes that
// do not load the admin desk. Same RPC and mapping as loadAdminDesk's
// invitations; a refusal throws so the caller can hide the card.
// The admin desk passes its own listing ceiling (100) so a refresh after a send
// shows the same rows the desk read does.
export async function loadMemberInvitations(client, lang = "en", { limit = 50 } = {}) {
  const read = await readInvitationZones(client, client.rpc("get_member_invitations", { p_limit: limit }));
  const data = requireData(read, "Member invitations") ?? {};
  return {
    chapter: data.chapter ?? null,
    chapters: Array.isArray(data.chapters) ? data.chapters.filter((chapter) => chapter?.id && chapter?.name) : null,
    items: (data.items ?? []).map((item) => invitationWithLabels(item, lang)),
  };
}

// Officer display title for a chapter membership. Display
// only: access is still granted through roles. A blank title clears it.
export async function setMemberChapterDisplayTitle(client, userId, chapterId, title) {
  return expectWrite(await client.rpc("set_member_chapter_display_title", {
    p_user_id: userId, p_chapter_id: chapterId, p_title: String(title ?? ""),
  }), "Set display title");
}

// The
// member's own chapter memberships (get_my_chapter_memberships), for the
// chapter rail and My chapter's switch. Defined at the end of the file so the
// line-pinned RPC call sites above (pr1815 read-rpc drift guard) do not move.
function memberChapterMemberships(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => typeof row?.chapterId === "string" && row.chapterId)
    .map((row) => ({ chapterId: row.chapterId, name: row.name || row.chapterId, selected: row.selected === true }));
}

// The
// member's own pronouns, job, worksite and phone, and who may see them
// ("only_me" or "admins"). Both RPCs are self-scoped: neither takes a user id.
export const PROFILE_DETAIL_VISIBILITIES = ["only_me", "admins"];

function profileDetails(row) {
  const text = (value) => (typeof value === "string" && value.trim() ? value.trim() : null);
  const visibility = (value) => (PROFILE_DETAIL_VISIBILITIES.includes(value) ? value : "only_me");
  return {
    pronouns: text(row?.pronouns),
    jobTitle: text(row?.jobTitle),
    worksite: text(row?.worksite),
    ...(Object.hasOwn(row ?? {}, "shift") || Object.hasOwn(row ?? {}, "classification") ? { shift: text(row.shift), classification: text(row.classification), workplaceOptions: row.workplaceOptions ?? {} } : {}),
    phone: text(row?.phone),
    detailsVisibility: visibility(row?.detailsVisibility),
    phoneVisibility: visibility(row?.phoneVisibility),
  };
}

export async function getMyProfileDetails(client) {
  return profileDetails(await expectWrite(await client.rpc("get_my_profile_details"), "Profile details"));
}

export async function setMyProfileDetails(client, fields, original) {
  const next = profileDetails(fields);
  const saved = profileDetails(original);
  const expected = {};
  const changes = {};
  const workFields = ["pronouns", "jobTitle", "worksite", "shift", "classification"];
  for (const key of [...workFields, "phone", "detailsVisibility", "phoneVisibility"]) {
    if (!Object.hasOwn(fields, key) || (next[key] ?? null) === (saved[key] ?? null)) continue;
    changes[key] = next[key];
    expected[key] = saved[key] ?? null;
  }
  // A sharing decision applies only to the number the member saw, and a
  // replacement must not inherit a sharing choice changed in another session.
  if ("phone" in changes || "phoneVisibility" in changes) {
    expected.phone = saved.phone;
    expected.phoneVisibility = saved.phoneVisibility;
  }
  // Work details share one audience. Never publish unseen values or apply
  // an edit under a different audience. Making them private can stand alone.
  if (workFields.some((key) => Object.hasOwn(changes, key))) {
    expected.detailsVisibility = saved.detailsVisibility;
  }
  if (changes.detailsVisibility === "admins") {
    for (const key of workFields) expected[key] = saved[key] ?? null;
  }
  return profileDetails(await expectWrite(await client.rpc("set_my_profile_details_v2", {
    p_details: { ...changes, expected },
  }), "Profile details"));
}

// The
// member's own chapter's officers (display titles), President and
// administrators, plus the organization's administrators. Name, title and
// those roles only; the RPC takes no chapter id.
export async function getChapterLeadership(client) {
  return chapterOfficers(await expectWrite(await client.rpc("get_chapter_leadership"), "Chapter leadership"));
}

// The Regional rep's list. Without a chapter it names the chapters of the
// region; with one, that chapter's officers as its members see them, without any
// contact detail. The server asks for the coverage again when a message is sent.
export async function getRegionChapterOfficers(client, chapterId = null) {
  const data = await expectWrite(await client.rpc("get_region_chapter_officers", { p_chapter: chapterId }), "Region officers");
  const chapters = (Array.isArray(data?.chapters) ? data.chapters : [])
    .filter((row) => typeof row?.id === "string" && typeof row?.name === "string" && row.name.trim())
    .map((row) => ({ id: row.id, name: row.name.trim() }));
  return { ...chapterOfficers(data), chapters };
}

function chapterOfficers(data) {
  const people = (Array.isArray(data?.people) ? data.people : [])
    .filter((row) => typeof row?.id === "string" && typeof row?.name === "string" && row.name.trim())
    .map((row) => ({
      id: row.id,
      name: row.name.trim(),
      title: typeof row.title === "string" && row.title.trim() ? row.title.trim() : null,
      president: row.president === true,
      treasurer: row.treasurer === true,
      administrator: row.administrator === true,
      organizationAdministrator: row.organizationAdministrator === true,
      ...(row.regionalRep === true ? { regionalRep: true } : {}),
      // The
      // server decides who the caller may write to (the same set
      // start_officer_conversation accepts) and which channel an officer
      // shared with the members of their chapter.
      canMessage: row.canMessage === true,
      contact: {
        email: typeof row.contact?.email === "string" && row.contact.email.trim() ? row.contact.email.trim() : null,
        phone: typeof row.contact?.phone === "string" && row.contact.phone.trim() ? row.contact.phone.trim() : null,
      },
    }));
  // The Regional reps whose region covers the chapter, by name only.
  // They are no officers of the chapter, so they stay apart from `people`.
  const regionalReps = (Array.isArray(data?.regionalReps) ? data.regionalReps : [])
    .filter((row) => typeof row?.id === "string" && typeof row?.name === "string" && row.name.trim())
    .map((row) => ({ id: row.id, name: row.name.trim(), regionalRep: true, canMessage: row.canMessage === true }));
  return { chapterId: data?.chapterId ?? null, chapterName: data?.chapterName ?? null, people, ...(regionalReps.length ? { regionalReps } : {}) };
}

// A private
// two-person conversation with a listed officer or administrator of the
// caller's own chapter, opened (or reused) with its first message in one
// transaction. No contact code or reward; the server refuses anyone else
// (detail officer_unavailable). Returns { created, message, conversation } in
// the member-contact projection's shapes.
export async function startOfficerConversation(client, officerUserId, body, operationId) {
  return expectWrite(await callPeerMessageRpc((args) => client.rpc("start_officer_conversation", args), "start_officer_conversation", {
    p_officer_user_id: officerUserId,
    p_body: body,
  }, operationId), "Start officer conversation");
}

// One page
// of the holders of the caller's enabled access level on the organization's
// other chapters (name, display title and chapter only), the caller's own mute
// and the next page's offset (null on the last page). The server decides who
// is listed; nothing here widens it.
export function normalizeCrossChapterPeers(data) {
  const strings = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim()) : []);
  return {
    available: data?.available === true,
    levels: strings(data?.levels),
    muted: data?.muted === true,
    peers: (Array.isArray(data?.peers) ? data.peers : [])
      .filter((peer) => typeof peer?.id === "string" && typeof peer.name === "string")
      .map((peer) => ({
        id: peer.id,
        name: peer.name,
        title: typeof peer.title === "string" && peer.title.trim() ? peer.title.trim() : null,
        chapters: strings(peer.chapters),
        levels: strings(peer.levels),
      })),
    nextOffset: Number.isInteger(data?.nextOffset) && data.nextOffset > 0 ? data.nextOffset : null,
  };
}

export const CROSS_CHAPTER_PAGE = 50;

export async function listCrossChapterPeers(client, { query = "", offset = 0, limit = CROSS_CHAPTER_PAGE } = {}) {
  return normalizeCrossChapterPeers(await expectWrite(await client.rpc("list_cross_chapter_peers", {
    p_query: typeof query === "string" && query.trim() ? query.trim() : null,
    p_offset: offset,
    p_limit: limit,
  }), "Read leads in other chapters"));
}

// One message to 1-20 listed peers, each in its own two-person conversation
// (reused or opened). Any recipient the caller may not reach refuses the whole
// send (detail cross_chapter_peer_unavailable). Returns { created,
// conversations: [{ id, peerName, peerInitials, updatedAt, message }] }.
export async function sendCrossChapterPeerMessage(client, recipientIds, body, operationId) {
  if (!operationId) throw new TypeError("Cross-chapter send requires an operation key");
  return expectWrite(await client.rpc("send_cross_chapter_peer_message", {
    p_recipient_ids: recipientIds,
    p_body: body,
    p_operation_id: operationId,
  }), "Send to leads in other chapters");
}

export async function setCrossChapterPeerMute(client, muted) {
  return expectWrite(await client.rpc("set_my_cross_chapter_peer_mute", { p_muted: muted === true }), "Mute contact from other chapters");
}

// Explicit scope protects in-flight budget requests during chapter switches.
function budgetScope(scope) {
  return { p_expected_org: scope.organizationId, p_expected_chapter: scope.chapterId };
}
export async function loadChapterBudgetAccess(client, scope, page = 0) {
  return expectWrite(await client.rpc("get_chapter_budget_access", { ...budgetScope(scope), p_page: page }), "Read budget access");
}
export async function loadChapterBudgets(client, scope, page = 0) {
  return expectWrite(await client.rpc("list_chapter_budgets", { ...budgetScope(scope), p_page: page }), "Read chapter budgets");
}
export async function setChapterBudgetOffice(client, scope, userId, office) {
  return expectWrite(await client.rpc("set_chapter_budget_office", { ...budgetScope(scope), p_user_id: userId, p_office: office || null }), "Set budget office");
}
export async function saveChapterBudget(client, scope, budget) {
  return expectWrite(await client.rpc("save_chapter_budget", {
    ...budgetScope(scope), p_id: budget.id || null, p_revision: budget.revision ?? 0,
    p_title: budget.title.trim(), p_period_start: budget.period_start, p_period_end: budget.period_end,
    p_notes: budget.notes || "", p_items: budget.items, ...currencyRpcArgs(budget.currency),
  }), "Save chapter budget");
}

// A
// member's invitation suggestion or staff-role request, and the deciders' list
// with Approve and Decline. The server decides who may submit, see and decide.
export const MEMBER_REQUEST_ROLES = Object.freeze(["steward", "coordinator", "advisor"]);

function memberRequestRow(row) {
  if (!row || typeof row.id !== "string" || !["invitation_suggestion", "access_request"].includes(row.kind)) return null;
  return {
    id: row.id,
    kind: row.kind,
    chapterId: typeof row.chapterId === "string" ? row.chapterId : "",
    chapterName: typeof row.chapterName === "string" ? row.chapterName : "",
    requesterName: typeof row.requesterName === "string" ? row.requesterName : "",
    inviteeName: typeof row.inviteeName === "string" ? row.inviteeName : "",
    inviteeEmail: typeof row.inviteeEmail === "string" ? row.inviteeEmail : "",
    requestedRole: MEMBER_REQUEST_ROLES.includes(row.requestedRole) ? row.requestedRole : null,
    note: typeof row.note === "string" ? row.note : "",
    status: ["pending", "approved", "declined"].includes(row.status) ? row.status : "pending",
    createdAt: row.createdAt ?? null,
    // Passed
    // on by Union Ground from a person's invite request, not from a member.
    fromIntake: row.fromIntake === true,
  };
}

function memberRequestPage(data) {
  return {
    items: (Array.isArray(data?.items) ? data.items : []).map(memberRequestRow).filter(Boolean),
    hasMore: data?.hasMore === true,
  };
}

const requestCursor = (before) => (before && typeof before.createdAt === "string" && typeof before.id === "string" ? before : null);

export async function submitMemberRequest(client, { kind, inviteeName = null, inviteeEmail = null, requestedRole = null, note = null }) {
  return expectWrite(await client.rpc("submit_member_request", {
    p_kind: kind,
    p_invitee_name: inviteeName,
    p_invitee_email: inviteeEmail,
    p_requested_role: requestedRole,
    p_note: note,
  }), "Send request");
}

export async function listMyMemberRequests(client, before = null) {
  const cursor = requestCursor(before);
  return memberRequestPage(await expectWrite(await client.rpc("list_my_member_requests", {
    p_limit: 20, p_before_created: cursor ? cursor.createdAt : null, p_before_id: cursor ? cursor.id : null,
  }), "Load my requests"));
}

export async function listMemberRequests(client, status = "pending", before = null) {
  const cursor = requestCursor(before);
  return memberRequestPage(await expectWrite(await client.rpc("list_member_requests", {
    p_status: status === "decided" ? "decided" : "pending",
    p_limit: 20, p_before_created: cursor ? cursor.createdAt : null, p_before_id: cursor ? cursor.id : null,
  }), "Load requests"));
}

// Approving a suggestion goes through the invitation route instead (the
// server refuses it here), so its invitation is created with the approval.
export async function decideMemberRequest(client, requestId, decision, unitId = null) {
  if (!["approved", "declined"].includes(decision)) throw new MemberApiError("Decide request", { message: "invalid decision" });
  // Approving a Steward request carries the unit the decider chose.
  const args = { p_request_id: requestId, p_decision: decision };
  if (unitId) args.p_unit_id = unitId;
  return expectWrite(await client.rpc("decide_member_request", args), "Decide request");
}

// The notices the
// signed-in officer can manage. Receipt access remains with the notice's
// author while they still have permission for its audience.
function noticeCount(value) {
  if (value == null) return null;
  const count = Number(value);
  return Number.isFinite(count) && count >= 0 ? count : null;
}

// `before` is the last notice of the previous page ({ publishedAt, id }).
export async function listMyMemberNotices(client, before = null, archived = false) {
  const cursor = before && typeof before.publishedAt === "string" && typeof before.id === "string" ? before : null;
  const data = await expectWrite(await client.rpc("list_manageable_member_broadcasts", {
    p_archived: archived,
    p_limit: 20,
    p_before_published: cursor ? cursor.publishedAt : null,
    p_before_id: cursor ? cursor.id : null,
  }), "Load my notices");
  const notices = (Array.isArray(data?.notices) ? data.notices : [])
    .filter((notice) => notice && typeof notice.id === "string" && typeof notice.title === "string")
    .map((notice) => ({
      id: notice.id,
      title: notice.title,
      body: typeof notice.body === "string" ? notice.body : "",
      locale: languageOrDefault(notice.locale),
      audience: notice.audience === "organization" ? "organization" : "chapter",
      // The group it went to; absent before the database sends it.
      audienceName: typeof notice.audienceName === "string" ? notice.audienceName.trim() || null : null,
      publishedAt: notice.publishedAt ?? null,
      retracted: Boolean(notice.retractedAt),
      readCount: noticeCount(notice.readCount),
      audienceCount: noticeCount(notice.audienceCount),
      // Absent before the database has them, which reads as before.
      countsFailed: notice.countsFailed === true,
      readersAvailable: notice.readersAvailable !== false,
    }));
  return { notices, hasMore: data?.hasMore === true };
}

export async function getMemberNoticeReceipts(client, broadcastId) {
  const data = await expectWrite(await client.rpc("get_member_notice_receipts", { p_broadcast_id: broadcastId }), "Load notice receipts");
  return {
    readCount: noticeCount(data?.readCount),
    audienceCount: noticeCount(data?.audienceCount),
    readers: (Array.isArray(data?.readers) ? data.readers : [])
      .filter((reader) => reader && typeof reader.readAt === "string")
      .map((reader) => ({ name: typeof reader.name === "string" && reader.name.trim() ? reader.name.trim() : null, readAt: reader.readAt })),
  };
}

// The invitation read still decides which rows the caller can see. The zone
// read adds display metadata only for those rows. Its chapter zones already
// include organization inheritance; never borrow a zone from another chapter.
async function readInvitationZones(client, request) {
  const result = await request;
  const items = result?.data?.items;
  if (result?.error || !Array.isArray(items) || !items.some((item) => item?.chapterId && !item.timeZone)) return result;
  const zoneRead = await withSoftRpcDeadline(settledDeskRead(
    Promise.resolve().then(() => client.rpc("get_group_time_zones")),
  ), 1_500);
  const zones = zoneRead.error ? null : zoneRead.data;
  const byChapter = new Map();
  if (zones?.released === true && Array.isArray(zones.chapters)) {
    for (const chapter of zones.chapters) {
      if (chapter?.chapterId && typeof chapter.timeZone === "string" && chapter.timeZone) {
        byChapter.set(chapter.chapterId, groupTimeZone(chapter.timeZone));
      }
    }
  }
  // The server explicitly holds all groups on the starting clock while the
  // switch is off. If the read fails or the chapter is absent, show labelled UTC.
  const fallback = zones?.released === false ? UNSET_GROUP_TIME_ZONE : UNKNOWN_TIME_ZONE;
  return { ...result, data: { ...result.data, items: items.map((item) => ({
    ...item, timeZone: item.timeZone || byChapter.get(item.chapterId) || fallback,
  })) } };
}

function invitationWithLabels(item, lang) {
  const zone = groupTimeZone(item.timeZone || UNKNOWN_TIME_ZONE);
  const label = (value) => formatZoneInstant(value, lang, zone) ?? "";
  return {
    ...item,
    timeZone: zone,
    createdLabel: label(item.createdAt),
    expiresLabel: label(item.expiresAt),
    acceptedLabel: label(item.acceptedAt),
    revokedLabel: label(item.revokedAt),
  };
}

// An organization
// administrator adds ("add"), relabels ("relabel"), retires ("retire") or
// restores ("restore") one of the organization's case types. The server keeps
// the key, checks the role and MFA, and audits each change; it answers with
// the saved type and the organization's whole list. Appended at the end of the
// module so the pinned call-site lines above do not move.
export async function saveOrganizationCaseType(client, action, key, labelEn = null, labelEs = null) {
  return expectWrite(await client.rpc("save_organization_case_type", {
    p_action: action,
    p_type_key: key,
    p_label_en: labelEn,
    p_label_es: labelEs,
  }), "Save case type");
}
