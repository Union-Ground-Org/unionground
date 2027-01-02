// A steward's log
// of contacts with one member they represent. Entries live in the chapter
// Contact Log (public.chapter_contact_log, contact kind "member"), which keeps
// every version. The server decides who may log and read: staff with reach
// over the member, never the member (private.chapter_contact_entry_allowed).

import { readSignedIn } from "../../lib/reloadAccess.js";

export const CONTACT_CHANNELS = Object.freeze(["phone", "in_person", "meeting", "email", "message", "other"]);
export const CONTACT_PURPOSE_MAX = 160;
export const CONTACT_NOTE_MAX = 4000;

function failure(error, label) {
  return Object.assign(new Error(`${label}: ${error?.message || "failed"}`), {
    code: error?.code ?? null, hint: error?.hint ?? null, details: error?.details ?? null,
  });
}

// The member's history the caller may read, and whether the caller may log a
// new entry for them in the chapter they are working in.
export function loadMemberContacts(client, memberId) {
  return readSignedIn(client, () => readMemberContacts(client, memberId));
}

async function readMemberContacts(client, memberId) {
  const { data, error } = await client.rpc("list_member_contact_log", { p_member_id: memberId });
  if (error) throw failure(error, "Member contacts");
  return { canLog: data?.canLog === true, contacts: Array.isArray(data?.contacts) ? data.contacts : [] };
}

// The member's open workplace issues the caller may read
// (member_intake_reports_read), newest first, to link a contact to. The save
// checks the same rule again.
export const WORKPLACE_ISSUE_CHOICES = 50;
export async function loadMemberWorkplaceIssues(client, memberId) {
  const { data, error } = await client.from("member_intake_reports").select("id,title,created_at")
    .eq("reporter_id", memberId).eq("category", "workplace_issue").neq("status", "closed")
    .order("created_at", { ascending: false }).limit(WORKPLACE_ISSUE_CHOICES);
  if (error) throw failure(error, "Member workplace issues");
  return Array.isArray(data) ? data : [];
}

export async function logMemberContact(client, { memberId, occurredAt, channel, purpose, note, caseId = null, workplaceIssueId = null }) {
  const { data, error } = await client.rpc("save_chapter_contact_log", {
    p_contact_id: null, p_contact_kind: "member", p_channel: channel, p_purpose: purpose.trim(),
    p_summary: note.trim(), p_outcome: null, p_occurred_at: occurredAt, p_follow_up_at: null,
    p_subject_user_id: memberId, p_case_id: caseId, p_task_id: null, p_archive: false,
    // Named only when chosen, so a save still resolves to the older
    // signature on a database where 20261218234000 is not applied yet.
    ...(workplaceIssueId ? { p_workplace_issue_id: workplaceIssueId } : {}),
  });
  if (error) throw failure(error, "Log member contact");
  return data;
}
