import { requestPrivateFileInspection, PrivateFileError } from "../../lib/privateFileAccess.js";
import { downloadSensitiveEvidenceLogFile, uploadSensitiveEvidenceLogFile } from "../../lib/sensitiveContentApi.js";
import { belongsToReader } from "../../lib/belongsToReader.js";
import { recordMemberFileOpening } from "../../lib/memberFileOpening.js";
import { sendEntryOnce } from "./payProofLog.js";
import { STEP_UP_ERROR, isStepUpRequired } from "../../lib/sessionRestriction.js";

function raiseRpcError(error, fallback) {
  if (isStepUpRequired(error)) throw new Error(STEP_UP_ERROR);
  const err = new Error(error?.message || fallback);
  err.code = error?.code;
  err.hint = error?.hint;
  throw err;
}

export async function listMyEvidenceLogEntries(client, { kind = null, limit = 50, before = null, beforeId = null } = {}) {
  const { data, error } = await client.rpc("list_my_evidence_log_entries", {
    p_kind: kind,
    p_limit: limit,
    p_before: before,
    p_before_id: beforeId,
  });
  if (error) raiseRpcError(error, "Could not load your pay and proof log.");
  return data;
}

export async function listSharedEvidenceLogEntriesForSteward(client, { memberId = null, limit = 50, before = null, beforeId = null } = {}) {
  const { data, error } = await client.rpc("list_shared_evidence_log_entries_for_steward", {
    p_member_id: memberId,
    p_limit: limit,
    p_before: before,
    p_before_id: beforeId,
  });
  if (error) raiseRpcError(error, "Could not load shared pay and proof entries.");
  return data;
}

export async function listCaseAttachedEvidenceLogEntries(client, caseId) {
  const { data, error } = await client.rpc("list_case_attached_evidence_log_entries", {
    p_case_id: caseId,
  });
  if (error) raiseRpcError(error, "Could not load attached pay and proof entries.");
  return data;
}

export async function createEvidenceLogEntry(client, payload, requestKey = null) {
  const { data, error, withoutKey } = await sendEntryOnce((sent) => client.rpc("create_member_evidence_log_entry", sent), payload, requestKey);
  if (error) {
    try { raiseRpcError(error, "Could not save this entry."); } catch (failure) { throw Object.assign(failure, { withoutKey }); }
  }
  return data;
}

export async function setEvidenceLogShare(client, entryId, shared) {
  const { data, error } = await client.rpc("set_member_evidence_log_share", {
    p_entry_id: entryId,
    p_shared: Boolean(shared),
  });
  if (error) raiseRpcError(error, "Could not update sharing for this entry.");
  return data;
}

export async function attachEvidenceLogToCase(client, { entryId, caseId = null, newCaseTitle = null, newCaseType = "Pay", includeNotes = false }) {
  const { data, error } = await client.rpc("attach_member_evidence_log_to_case", {
    p_entry_id: entryId,
    p_case_id: caseId,
    p_new_case_title: newCaseTitle,
    p_new_case_type: newCaseType,
    p_include_notes: Boolean(includeNotes),
  });
  if (error) raiseRpcError(error, "Could not attach this entry to the case.");
  return data;
}

export async function detachEvidenceLogFromCase(client, entryId) {
  const { data, error } = await client.rpc("detach_member_evidence_log_from_case", {
    p_entry_id: entryId,
  });
  if (error) raiseRpcError(error, "Could not detach this entry from the case.");
  return data;
}

export async function archiveEvidenceLogEntry(client, entryId) {
  const { data, error } = await client.rpc("archive_member_evidence_log_entry", {
    p_entry_id: entryId,
  });
  if (error) raiseRpcError(error, "Could not remove this entry.");
  return data;
}

export async function uploadEvidenceLogFile(client, entryId, file, { onPhase } = {}) {
  const notify = (phase) => {
    try { onPhase?.(phase); } catch { /* swallow-ok: host UI callback must not break upload */ }
  };
  notify("uploading");
  const begin = await client.rpc("begin_member_evidence_log_file_upload", {
    p_entry_id: entryId,
    p_filename: file.name,
    p_mime_type: file.type,
    p_size_bytes: file.size,
  });
  if (begin.error || !begin.data?.id) {
    raiseRpcError(begin.error, "Could not register this file.");
  }
  const fileId = begin.data.id;
  try {
    await uploadSensitiveEvidenceLogFile(client, fileId, file);
    notify("checking");
    await requestPrivateFileInspection(client, "evidence_log", fileId);
    notify("confirming");
    const confirmed = await client.rpc("confirm_member_evidence_log_file_upload", { p_file_id: fileId });
    if (confirmed.error || !confirmed.data) {
      raiseRpcError(confirmed.error, "Could not confirm this file.");
    }
    notify("done");
    return confirmed.data;
  } catch (error) {
    // Best-effort cleanup of an unconfirmed registration on permanent rejection.
    if (error instanceof PrivateFileError && error.code === "rejected") {
      await client.rpc("request_member_evidence_log_file_removal", { p_file_id: fileId }).catch(() => {}); // swallow-ok: reconciler cleans up unconfirmed rows
    }
    throw error;
  }
}

export async function downloadEvidenceLogFile(client, fileId) {
  try {
    return await downloadSensitiveEvidenceLogFile(client, fileId);
  } catch (error) {
    if (error?.staleVerdict) {
      await requestPrivateFileInspection(client, "evidence_log", fileId);
      return await downloadSensitiveEvidenceLogFile(client, fileId);
    }
    throw error;
  }
}

// A file the member shared, opened by staff: its entry in the member's access
// history comes first. The owner's own file (`ownerId`) needs none.
export async function downloadSharedEvidenceLogFile(client, fileId, ownerId = null) {
  if (!await belongsToReader(client, ownerId)) await recordMemberFileOpening(client, "pay_proof_file", fileId);
  return downloadEvidenceLogFile(client, fileId);
}

export async function removeEvidenceLogFile(client, fileId) {
  const { data, error } = await client.rpc("request_member_evidence_log_file_removal", {
    p_file_id: fileId,
  });
  if (error) raiseRpcError(error, "Could not remove this file.");
  return data;
}
