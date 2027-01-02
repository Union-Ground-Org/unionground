import { callPeerMessageRpc } from "../features/messaging/peerMessageRpc.js";
import { MemberApiError } from "./memberApi.js";
import { provesRefusal } from "./memberApiError.js";
import { accessScope } from "./chapterAccessScope.js";
import { sendExpecting, seenIn } from "./expectedSave.js";
import { organizationExportFile } from "./organizationExportFile.js";
export { organizationExportTable, serializeOrganizationExport } from "./organizationExportFile.js";

function unwrap(result, operation) {
  if (result?.error) {
    const failure = new MemberApiError(operation, { ...result.error, message: result.error.message || "request failed" });
    // A gateway's 502 or 504 says nothing about the write (outbox.js reads it).
    if (result.status >= 500 && !provesRefusal(failure.code)) Object.assign(failure, { status: result.status });
    throw failure;
  }
  return result?.data;
}

export async function loadInstitutionalRecordsWorkspace(client) {
  return unwrap(await client.rpc("get_institutional_records_workspace"), "Load institutional records");
}

const RECORD_ARCHIVE_PAGE_SIZE = 25;

export async function loadInstitutionalArchive(client, chapterId, page, section, organizationId = null) {
  const start = page * RECORD_ARCHIVE_PAGE_SIZE;
  // Archived minutes are listed by the server under the same authority that
  // archives and restores them, so everyone who can archive them finds them.
  if (section === "minutes") {
    if (!chapterId || !organizationId) throw new Error("Minutes are missing their archive context");
    const rows = unwrap(await client.rpc("list_archived_chapter_minutes", {
      p_expected_chapter: chapterId,
      p_expected_organization: organizationId,
      p_offset: start,
      p_limit: RECORD_ARCHIVE_PAGE_SIZE + 1,
    }), "Load record archive");
    if (!Array.isArray(rows)) throw new Error("Record archive did not return a list");
    return { records: rows.slice(0, RECORD_ARCHIVE_PAGE_SIZE), hasNext: rows.length > RECORD_ARCHIVE_PAGE_SIZE };
  }
  // Archived Contact Log entries and legacy contact records, listed by
  // the server under the authority of the writes that restore them.
  if (section === "contacts") {
    if (!chapterId || !organizationId) throw new Error("Contacts are missing their archive context");
    const rows = unwrap(await client.rpc("list_archived_chapter_contacts", {
      p_expected_chapter: chapterId,
      p_expected_organization: organizationId,
      p_offset: start,
      p_limit: RECORD_ARCHIVE_PAGE_SIZE + 1,
    }), "Load record archive");
    if (!Array.isArray(rows)) throw new Error("Record archive did not return a list");
    return { records: rows.slice(0, RECORD_ARCHIVE_PAGE_SIZE), hasNext: rows.length > RECORD_ARCHIVE_PAGE_SIZE };
  }
  const recordTypes = ["decision", "milestone"];
  // The existing chapter_records SELECT policy checks the tenant, session
  // and each record's scope. These filters only select the archive surface.
  const rows = unwrap(await client.from("chapter_records")
    .select("id,record_type,title,body,occurred_at,visibility,pinned_at,gap_note,version,access_unit_id,access_committee_id")
    .eq("chapter_id", chapterId)
    .in("record_type", recordTypes)
    .not("archived_at", "is", null)
    .order("archived_at", { ascending: false })
    .order("id", { ascending: false })
    .range(start, start + RECORD_ARCHIVE_PAGE_SIZE), "Load record archive");
  if (!Array.isArray(rows)) throw new Error("Record archive did not return a list");
  return { records: rows.slice(0, RECORD_ARCHIVE_PAGE_SIZE), hasNext: rows.length > RECORD_ARCHIVE_PAGE_SIZE };
}

// The chapter's meetings a minutes record can be attached to, read from the
// events desk RPC (staff of the chapter only). Anything but a list is treated
// as unreadable, so the panel offers no meeting control rather than crashing.
export async function loadMeetingsForMinutes(client) {
  const meetings = unwrap(await client.rpc("get_admin_events"), "Load meetings");
  return Array.isArray(meetings) ? meetings : null;
}

export async function attachMinutesToMeeting(client, recordId, eventId) {
  return unwrap(await client.rpc("attach_minutes_to_meeting", {
    p_record_id: recordId,
    p_event_id: eventId || null,
  }), "Attach minutes to meeting");
}

// REQ-UG-ELECTIONS-MINUTES-NOMINATIONS-FORMS-20261030: a minutes
// record's approval of the version the approver was shown. Its location is
// saved with the record itself (saveInstitutionalRecord below).

export async function setChapterMinutesApproval(client, recordId, expectedVersion, approved) {
  return unwrap(await client.rpc("set_chapter_minutes_approval", {
    p_record_id: recordId,
    p_expected_version: expectedVersion,
    p_approved: Boolean(approved),
  }), "Save minutes approval");
}

export async function setChapterMinutesArchived(client, record, { chapterId, organizationId }, archive) {
  if (!chapterId || !organizationId || !record.id || record.record_type !== "minutes"
    || !Number.isInteger(record.version) || record.version < 1) {
    throw new Error("Minutes are missing their archive context");
  }
  const result = unwrap(await client.rpc("set_chapter_minutes_archived", {
    p_record_id: record.id,
    p_expected_version: record.version,
    p_archive: archive,
    p_expected_chapter: chapterId,
    p_expected_organization: organizationId,
  }), archive ? "Archive minutes" : "Restore minutes");
  if (result?.id !== record.id || result.version !== record.version + 1
    || result.lifecycle_status !== (archive ? "archived" : "draft")
    || (archive ? !result.archived_at : result.archived_at !== null)) {
    throw new Error("Minutes archive change was not confirmed");
  }
  return result;
}

// The chapter members checked in to the meeting a minutes record is attached to.
export async function loadMinutesMeetingCheckins(client, recordId) {
  const result = unwrap(await client.rpc("get_minutes_meeting_checkins", { p_record_id: recordId }), "Load meeting check-ins");
  return Array.isArray(result?.checkedIn) ? result.checkedIn : [];
}

function recordArgs(fields) {
  return {
    p_record_id: fields.recordId || null,
    p_title: fields.title.trim(),
    p_body: fields.body.trim(),
    p_occurred_at: fields.occurredAt,
    p_visibility: fields.visibility || "chapter",
    p_action: fields.action || "save",
    p_pinned: Boolean(fields.pinned),
    p_gap_note: fields.gapNote?.trim() || null,
    p_expected_version: fields.expectedVersion || null,
    p_attendance: fields.attendance || [],
  };
}

// operationKey: a new record's key. The same record saved again under it
// after a lost answer is the first one, and nobody is told twice.
export async function saveInstitutionalRecord(client, fields, operationKey = undefined) {
  const scoped = Object.hasOwn(fields, "accessScope") || Boolean(fields.expectedChapter) || Boolean(operationKey);
  const scope = accessScope(fields.accessScope);
  const payload = {
    ...recordArgs(fields),
    p_record_type: fields.recordType,
    ...(scoped ? { p_access_unit_id: scope.unitId || null, p_access_committee_id: scope.committeeId || null,
      p_expected_chapter: fields.expectedChapter || null, p_expected_organization: fields.expectedOrganization || null } : {}),
  };
  return unwrap(await (scoped
    ? callPeerMessageRpc((args) => client.rpc("save_scoped_institutional_record", args), "save_scoped_institutional_record", payload, operationKey)
    : client.rpc("save_institutional_record", payload)), "Save institutional record");
}

export function restoreTimelineRecord(client, record, { chapterId, organizationId }) {
  if (!chapterId || !organizationId || !record.id || !Number.isInteger(record.version) || record.version < 1
    || (record.access_unit_id && record.access_committee_id)) {
    throw new Error("Timeline record is missing its restore context");
  }
  return saveInstitutionalRecord(client, {
    recordId: record.id,
    recordType: record.record_type,
    title: record.title,
    body: record.body,
    occurredAt: record.occurred_at,
    visibility: record.visibility,
    pinned: Boolean(record.pinned_at),
    gapNote: record.gap_note,
    expectedVersion: record.version,
    accessScope: record.access_unit_id ? `unit:${record.access_unit_id}`
      : record.access_committee_id ? `committee:${record.access_committee_id}` : "",
    expectedChapter: chapterId,
    expectedOrganization: organizationId,
    action: "save",
  });
}

// Minutes and
// their location in one version-checked transaction, so a refused save
// (a newer version, a validation failure) writes no location either.
export async function saveChapterMinutes(client, fields, operationKey = undefined) {
  return unwrap(await callPeerMessageRpc((args) => client.rpc("save_chapter_minutes", args), "save_chapter_minutes", {
    ...recordArgs(fields),
    p_location: String(fields.location ?? "").trim() || null,
  }, operationKey), "Save minutes");
}

// REQ-UG-MINUTES-PRE-EVENT-DISPATCH-20261001: the chapter's pre-meeting
// minutes notices, its upcoming meetings and the organization switch.
export async function loadMinutesPreEventNotices(client) {
  return unwrap(await client.rpc("get_minutes_pre_event_notices"), "Load pre-meeting notices");
}

// `seen`: the notice as it was read just before the save, or null when there was none.
export async function saveMinutesPreEventNotice(client, fields) {
  const hours = fields.hoursBefore === "" || fields.hoursBefore == null ? null : Number(fields.hoursBefore);
  if (hours !== null && (!Number.isInteger(hours) || hours < 1 || hours > 336)) {
    throw new Error("Pre-meeting notice must be between 1 and 336 hours before the meeting");
  }
  return unwrap(await sendExpecting((sent) => client.rpc("save_minutes_pre_event_notice", sent), {
    p_record_id: fields.recordId,
    p_event_id: fields.eventId,
    p_audience: fields.audience,
    p_hours_before: Number.isInteger(hours) ? hours : null,
  }, fields.seen === undefined ? null : {
    event_id: fields.seen?.eventId ?? null, audience: fields.seen?.audience ?? null, hours_before: fields.seen?.hoursBefore ?? null, status: fields.seen?.status ?? null,
  }), "Save pre-meeting notice");
}

export async function clearMinutesPreEventNotice(client, recordId) {
  return unwrap(await client.rpc("clear_minutes_pre_event_notice", { p_record_id: recordId }), "Remove pre-meeting notice");
}

const CONTACT_COLUMNS = ["subject_user_id", "contact_kind", "channel", "purpose", "summary", "outcome", "occurred_at", "follow_up_at", "case_id", "task_id", "archived_at"];

export async function saveChapterContactLog(client, fields) {
  return unwrap(await sendExpecting((sent) => client.rpc("save_chapter_contact_log", sent), {
    p_contact_id: fields.contactId || null,
    p_contact_kind: fields.contactKind,
    p_channel: fields.channel,
    p_purpose: fields.purpose.trim(),
    p_summary: fields.summary.trim(),
    p_outcome: fields.outcome?.trim() || null,
    p_occurred_at: fields.occurredAt,
    p_follow_up_at: fields.followUpAt || null,
    p_subject_user_id: fields.subjectUserId || null,
    p_case_id: fields.caseId || null,
    p_task_id: fields.taskId || null,
    p_archive: Boolean(fields.archive),
  }, seenIn(fields.seen, CONTACT_COLUMNS)), "Save contact log");
}

// Restore one archived Contact Log entry unchanged. The server
// rechecks the caller's access to the entry and clears only its archive mark.
export async function restoreChapterContactLog(client, contact, { chapterId, organizationId }) {
  if (!chapterId || !organizationId || !contact?.id) throw new Error("Contact is missing its restore context");
  return unwrap(await client.rpc("restore_chapter_contact_log", {
    p_contact_id: contact.id,
    p_expected_chapter: chapterId,
    p_expected_organization: organizationId,
  }), "Restore contact log");
}

export async function requestOrganizationExport(client, fields) {
  return unwrap(await client.rpc("request_filtered_organization_export", {
    p_domains: fields.domains,
    p_format: fields.format,
    p_from: fields.from || null,
    p_to: fields.to || null,
  }), "Build organization export");
}

export function downloadOrganizationExport(result, options) {
  const { body, type, extension } = organizationExportFile(result, options);
  const url = URL.createObjectURL(new Blob([body], { type: extension === "csv" ? "text/csv;charset=utf-8" : type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `union-ground-export-${result.receiptId}.${extension}`;
  anchor.click();
  URL.revokeObjectURL(url);
}
