import { DIRECTORY_PAGE_LIMIT, normalizeDirectoryCursor, normalizeDirectoryMembers, type MobileDirectoryCursor } from '../lib/chapterAdministration';
import type { Change, Decision, ExitPreview, Outcome, Plan } from '../lib/directoryRoles';
import { withReadDeadline } from '../lib/readDeadline';
import type { MobileSessionWriter } from './supabase';

type Payload = Record<string, unknown>;
function requireResponse(ok: unknown): asserts ok {
  if (!ok) throw new Error('Missing or inconsistent directory response');
}

async function rpc(writer: MobileSessionWriter, name: string, params: Payload): Promise<Payload> {
  const client = await writer.client();
  const { data, error, status }: { data: unknown; error: { code?: string } | null; status: number } = await client.rpc(name, params);
  if (error) throw status === 404 && !error.code ? { code: 'PGRST202' } : error;
  requireResponse(data && typeof data === 'object' && !Array.isArray(data));
  return data as Payload;
}

export async function findPeople(writer: MobileSessionWriter, organizationId: string, query: string, after: MobileDirectoryCursor | null) {
  const page = await withReadDeadline(rpc(writer, 'get_admin_member_directory', {
    p_query: query.trim(), p_after_name: after?.name ?? null, p_after_id: after?.id ?? null, p_limit: DIRECTORY_PAGE_LIMIT,
  }));
  requireResponse((page.context as Payload | undefined)?.organizationId === organizationId && Array.isArray(page.items));
  return { members: normalizeDirectoryMembers(page), cursor: normalizeDirectoryCursor(page) };
}

// The chapters a person belongs to, as the website's membership card reads them.
// A directory row names only their home chapter. A chapter Admin is told of
// their own chapter alone.
export async function memberChapters(writer: MobileSessionWriter, userId: string): Promise<string[]> {
  const data = await withReadDeadline(rpc(writer, 'get_member_chapter_memberships_for_admin', { p_user_id: userId }));
  requireResponse(data.userId === userId && Array.isArray(data.chapters));
  return (data.chapters as unknown[]).flatMap((row) => {
    const id = row && typeof row === 'object' ? (row as Payload).chapterId : null;
    return typeof id === 'string' && id ? [id] : [];
  });
}

export async function previewExit(writer: MobileSessionWriter, organizationId: string, userId: string) {
  const data = await withReadDeadline(rpc(writer, 'preview_member_offboarding', { p_user_id: userId }));
  requireResponse(data.organizationId === organizationId && data.userId === userId && userId !== writer.userId
    && typeof data.fingerprint === 'string' && data.fingerprint && Number.isInteger(data.sessions));
  for (const key of ['chapterRoles', 'stewardUnits', 'regions', 'budgetOffices', 'caseAccess', 'leadershipClaims',
    'handoffs', 'staleCases', 'staleCoverage', 'invitations', 'cases', 'tasks', 'coverage', 'blocked']) {
    const rows = data[key];
    requireResponse(Array.isArray(rows) && rows.every((r: unknown) => r && typeof r === 'object'));
  }
  requireResponse(Array.isArray(data.organizationRoles) && data.organizationRoles.every((r: unknown) => typeof r === 'string'));
  const preview = data as ExitPreview;
  requireResponse(preview.cases.every(r => r.chapterId && r.caseId && (r.steward || r.coordinator))
    && preview.tasks.every(r => r.chapterId && r.taskId)
    && [...preview.coverage, ...preview.staleCoverage, ...preview.handoffs].every(r => r.chapterId && r.memberUserId));
  return preview;
}

export async function offboard(writer: MobileSessionWriter, organizationId: string, preview: ExitPreview, plan: Plan) {
  const result = await rpc(writer, 'offboard_member', {
    p_user_id: preview.userId, p_plan: plan, p_expected: preview.fingerprint,
  });
  requireResponse(result.organizationId === organizationId && result.userId === preview.userId && result.offboarded === true);
  // #16112: open cases nobody holds now. The server counts them all and names
  // only the ones this Admin can open; one from before that answers neither.
  const cases: ExitPreview['cases'] = Array.isArray(result.casesWithoutAnyone) ? result.casesWithoutAnyone : [];
  const count = (result.counts as { casesWithoutAnyone?: number } | null | undefined)?.casesWithoutAnyone ?? 0;
  return { count, cases };
}

// The server orders decisions by user ID, independently of selection order.
// Reject incomplete, duplicate or substituted rows before offering a confirm.
function matchRows<T extends { userId: string }>(changes: Change[], rows: T[]) {
  requireResponse(Array.isArray(rows) && rows.length === changes.length);
  const byId = new Map(rows.map(row => [row.userId, row]));
  return changes.map(change => {
    const row = byId.get(change.userId);
    requireResponse(row);
    return row;
  });
}

export async function previewRoles(writer: MobileSessionWriter, organizationId: string, changes: Change[]) {
  const data = await withReadDeadline(rpc(writer, 'preview_bulk_role_changes', { p_changes: changes }));
  requireResponse(data.organizationId === organizationId && data.actorId === writer.userId
    && typeof data.fingerprint === 'string' && data.fingerprint);
  const rows = matchRows(changes, data.rows as Decision[]);
  requireResponse(rows.every((row, i) => {
    const expected = changes[i];
    return expected && row.role === expected.role && row.action === expected.action && row.chapterId === expected.chapterId
      && row.scope === expected.scope && ['change', 'unchanged', 'refused'].includes(row.status);
  }));
  return { fingerprint: data.fingerprint, rows };
}

export async function applyRoles(writer: MobileSessionWriter, organizationId: string, changes: Change[], fingerprint: string) {
  const data = await rpc(writer, 'apply_bulk_role_changes', { p_changes: changes, p_expected: fingerprint });
  requireResponse(data.organizationId === organizationId);
  const results = matchRows(changes, data.results as Outcome[]);
  requireResponse(results.every(row => typeof row.changed === 'boolean' && typeof row.retry === 'boolean'));
  return results;
}
