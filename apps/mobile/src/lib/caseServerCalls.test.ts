import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// Access to an open case can end while somebody reads it. The client that is
// bound to a person's sign-in notices a refused save (lib/accessDoubt.ts), so the
// case page asks whether the case is still theirs. That holds for a save only if
// it is sent that way. This walks everything the case page is made of and names
// each call to the server. A name that is not here fails: say what it is. A save
// must be sent by the bound client, `await writer.client()`, never the shared one.
const mobile = fileURLToPath(new URL('../../', import.meta.url));
const repository = resolve(mobile, '../..');
// Not the page's own: the app around it, and the client itself.
const AROUND = [/state\/AppProvider\./u, /services\/(supabase|observability|notifications|nativeAuth|sampleSession|troubleshootingCapture|authFetch|backendReachability|sessionSignOut|homeWidgets|pinSignIn|passwordSignIn)\.ts$/u];

function found(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(from), specifier);
  return [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.jsx`, `${base}.native.ts`, `${base}.native.tsx`, `${base}/index.ts`]
    .find((path) => existsSync(path) && statSync(path).isFile()) ?? null;
}
/** Without comments, and without imports that are types only. */
const code = (path: string) => readFileSync(path, 'utf8').replace(/^\s*\/\/.*$/gmu, '').replace(/import type[^;]*;/gu, '');
function pageFiles(): string[] {
  const seen = new Set<string>();
  const waiting = [resolve(mobile, 'app/issue/[id].tsx')];
  for (let path = waiting.pop(); path !== undefined; path = waiting.pop()) {
    const here = path;
    if (seen.has(here) || here.endsWith('.json') || AROUND.some((outside) => outside.test(here))) continue;
    seen.add(here);
    for (const [, specifier] of code(here).matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/gu)) {
      const next = found(here, specifier!);
      if (next && !seen.has(next)) waiting.push(next);
    }
  }
  return [...seen];
}

const CALL = /(?:\.rpc|businessRpc|writeStaffCase|answeredStaffCase|(?<![.\w])call)(?:<[^()]*>)?\(\s*(?:writer,\s*)?(['"])([a-z][a-z0-9_]+)\1/gu;
// The newer form of a save, which goes first (coordinatorCaseWrites.ts, `call`).
const NEWER_FORM = /\bname:\s*(['"])([a-z][a-z0-9_]+)\1,\s*adds:/gu;
const TABLE_WRITE = /\.from\((['"])([a-z_]+)\1\)\s*\.(?:insert|update|upsert|delete)\(/gu;

// Every save the page or one of its cards can send.
const SAVES = [
  'add_my_case_update', 'assign_member_case', 'casework_grant_access',
  'casework_revoke_access', 'casework_set_checklist_item',
  'casework_set_reminder_status', 'casework_set_restriction', 'casework_sync_case_filing_deadlines',
  'coordinator_add_case_note', 'coordinator_log_case_contact', 'coordinator_log_case_contact_with', 'coordinator_move_case_deadline_earlier', 'coordinator_record_case_outcome',
  'coordinator_update_case', 'create_my_case_reminder', 'record_member_access_event', 'restore_member_case_file', 'save_case_handoff', 'save_chapter_contact_log',
  'send_steward_message', 'set_case_row_topic', 'set_grievance_identity_private', 'steward_add_case_note',
];
const READS = [
  'can_write_assigned_steward_case_files', 'casework_list_escalation_flags',
  'get_case_filing_windows', 'get_compass_nudges', 'get_case_handoff', 'get_case_row_topic', 'get_grievance_identity_visibility', 'get_member_organization_configuration', 'get_my_case_reader_status',
  'get_my_chapter_memberships', 'get_my_session_restriction', 'list_archived_member_case_files', 'list_case_attached_evidence_log_entries', 'list_member_case_assignment_candidates', 'list_member_contact_log',
  'list_steward_message_recipients',
];

// In files the page shares with other screens; the case page sends none of these.
const OF_OTHER_SCREENS = [
  'archive_member_evidence_log_entry', 'attach_member_evidence_log_to_case', 'begin_member_evidence_log_file_upload', 'cast_channel_poll_vote', 'chapter_thread_posts', 'chapter_threads',
  'confirm_member_evidence_log_file_upload', 'create_member_evidence_log_entry', 'detach_member_evidence_log_from_case', 'evidence_log_filing_windows',
  'get_channel_poll_tally', 'get_chapter_case_row_topic', 'get_connected_workflow_context',
  'get_group_time_zones', 'get_member_message_archive_states', 'get_my_caseload_balance', 'get_my_channel_blocks',
  'list_archived_chapter_task_parts', 'list_archived_chapter_tasks', 'list_case_handoff_offers', 'list_chapter_task_assignees', 'list_chapters_without_case_reader',
  'list_my_evidence_log_entries', 'list_shared_evidence_log_entries_for_steward', 'mark_chapter_space_read', 'mark_chapter_space_unread_top_level', 'member_pay_offer_ranges',
  'record_member_file_opening', 'request_member_evidence_log_file_removal', 'restore_chapter_task', 'restore_chapter_task_part', 'set_chapter_case_row_topic', 'set_chapter_task_assignees',
  'set_group_time_zone', 'set_member_evidence_log_share', 'set_member_message_archived', 'soft_delete_chapter_task',
  'toggle_member_message_reaction', 'update_chapter_task_fields',
];
// Files that send a call whose name is a variable: the case documents (always the
// bound client, attachmentWriteClient), and helpers that are handed a client.
const NAMED_BY_VARIABLE = [
  'apps/mobile/src/services/attachments.ts', 'apps/mobile/src/services/businessWriters.ts', 'apps/mobile/src/services/caseReaders.ts',
  'apps/mobile/src/services/coordinatorCaseWrites.ts', 'apps/mobile/src/services/peerConversations.ts', 'apps/mobile/src/services/staffCaseTools.ts', 'src/features/unionCatalog/catalogSearch.js',
];
// Requests that go round the clients. Each that can be refused for a case raises
// the doubt itself: the sealed report (services/memberCaseActions.ts), a file's
// safety check (services/privateFileAccess.ts), its bytes and its opening
// (services/attachments.ts). The start of the store demo is about no case.
const OWN_REQUESTS = [
  'apps/mobile/src/features/staffCaseRequests.ts', 'apps/mobile/src/lib/storeDemoDevice.ts', 'apps/mobile/src/services/casePacket.ts', 'apps/mobile/src/services/payProofLog.ts', 'apps/mobile/src/services/privateFileAccess.ts',
  'apps/mobile/src/services/profilePhoto.ts', 'src/lib/sensitiveContentApi.js',
];

const files = pageFiles().map((path) => ({ name: relative(repository, path), text: code(path) }));

it('knows every call to the server that the issue page is made of', () => {
  const calls = new Map<string, Set<string>>();
  for (const entry of files) {
    const file = entry.name; const text = entry.text;
    for (const pattern of [CALL, NEWER_FORM, TABLE_WRITE]) for (const [, , name] of text.matchAll(pattern)) calls.set(name!, (calls.get(name!) ?? new Set()).add(file));
  }
  const known = [...SAVES, ...READS, ...OF_OTHER_SCREENS];
  expect(Object.fromEntries([...calls].filter(([name]) => !known.includes(name)).map(([name, where]) => [name, [...where].join(', ')]))).toEqual({});
  // And none of the names above is a leftover.
  expect(known.filter((name) => !calls.has(name))).toEqual([]);
});

it('knows every place that names a call by a variable or sends a request of its own', () => {
  // Not called `using`: the security scan reads that as the keyword, and then counts as failed.
  const filesWith = (pattern: RegExp) => files.filter(({ text }) => pattern.test(text)).map(({ name }) => name).sort();
  expect(filesWith(/\.rpc(?:<[^()]*>)?\(\s*[A-Za-z_]/u)).toEqual([...NAMED_BY_VARIABLE].sort());
  expect(filesWith(/(?<![.\w])fetch\(/u)).toEqual([...OWN_REQUESTS].sort());
});

/** The function a call stands in, up to the call. */
function before(text: string, at: number): string {
  const starts = [...text.slice(0, at).matchAll(/^(?:export )?(?:default )?(?:async )?function |^ {2}(?:async )?function |^ {2}const \w+ = (?:useCallback\()?async /gmu)];
  return text.slice(starts.at(-1)?.index ?? 0, at);
}

it('sends no save of the issue page with the client that is shared', () => {
  const shared: string[] = [];
  let seen = 0;
  for (const entry of files) for (const pattern of [CALL, NEWER_FORM, TABLE_WRITE]) for (const match of entry.text.matchAll(pattern)) {
    const file = entry.name;
    if (!SAVES.includes(match[2]!)) continue;
    seen += 1;
    if (/\b(?:getSupabaseClient|requireClient)\(/u.test(before(entry.text, match.index))) shared.push(`${match[2]}: ${file}`);
  }
  expect(shared).toEqual([]);
  expect(seen).toBeGreaterThanOrEqual(SAVES.length);
});
