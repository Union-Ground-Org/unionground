import { withReadDeadline } from '../lib/readDeadline';
import { needsStepUp } from '../lib/sessionRestriction';
import type { StewardFormReviewRow } from './stewardDeskSections';
import type { StewardFormApprovalExpectation } from './stewardFormReview';
import { announceWorkplaceIssueSaved } from '../lib/workplaceIssueSaved';

export const MEMBER_SEARCH_LIMIT = 20;
export const MEMBER_SEARCH_MAX = 100;
export const UNASSIGNED_CASE_LIMIT = 50; // limit in list_unassigned_chapter_cases
export const CASE_TEXT_LIMIT = Object.freeze({ title: 200, description: 10000, remedy: 2000 });

export type StaffCaseRole = 'steward' | 'coordinator';
export type StaffCaseScope = {
  actor: string;
  organization: string;
  chapter: string;
  role: StaffCaseRole;
  practice: boolean;
  current(): boolean;
  verifySession(): Promise<void>;
  connect(): Promise<StaffCaseClient>;
};

type Row = Record<string, unknown>;
type ReadResult = { data: unknown; error: unknown; status?: number };
type StaffCaseQuery = PromiseLike<ReadResult> & {
  eq(column: string, value: string | boolean): StaffCaseQuery;
  neq(column: string, value: string): StaffCaseQuery;
  is(column: string, value: null): StaffCaseQuery;
  in(column: string, values: readonly string[]): StaffCaseQuery;
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): StaffCaseQuery;
  limit(count: number): StaffCaseQuery;
  maybeSingle(): PromiseLike<ReadResult>;
};
export type StaffCaseClient = {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<ReadResult>;
  from(table: string): { select(columns: string): StaffCaseQuery };
};

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const optional = (value: string) => text(value) || null;
const row = (value: unknown): Row => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const uuid = /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/iu;
const invisible = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Variation_Selector}]/gu;
export const normalizeMemberLabel = (value: string) =>
  value.replace(invisible, '').normalize('NFKC').replace(invisible, '').replace(/\s+/gu, ' ').trim().toLowerCase();

export function publicCaseNumber(value: unknown, caseID?: string): string | null {
  const reference = text(value);
  return reference && reference !== caseID && !uuid.test(reference) ? reference : null;
}

export type CaseCandidate = { id: string; label: string; ambiguous: boolean };
export function caseCandidateResults(data: unknown, hasMore = false, allowedIDs?: ReadonlySet<string>) {
  const source = rows(data);
  const candidates = source.flatMap((entry) => {
    const id = text(entry.userId);
    const name = text(entry.fullName);
    const chapter = text(entry.chapterName);
    const unit = text(entry.unitName);
    const label = [name, chapter, unit].filter(Boolean).join(' · ');
    const key = normalizeMemberLabel(label);
    return id && (!allowedIDs || allowedIDs.has(id)) && normalizeMemberLabel(name) && !uuid.test(key)
      ? [{ id, label, key, blocked: entry.is_ambiguous === true }] : [];
  });
  return {
    capped: hasMore,
    rows: candidates.map(({ id, label, key, blocked }): CaseCandidate => ({
      id, label, ambiguous: blocked || candidates.some((peer) => peer.id !== id && peer.key === key),
    })),
  };
}

type ReadCause = 'scope' | 'unavailable' | 'permission' | 'connection' | 'timeout';
type RefusalCause = ReadCause | 'invalid' | 'case-type' | 'incident-date' | 'deadline' | 'assigned' | 'linked' | 'removed' | 'closed' | 'conflict' | 'changed' | 'ambiguous' | 'form-changed';
export class StaffCaseReadError extends Error {
  // missing: this database does not have the function the read asked for. It
  // decides whether a case is filed without its chapter (#8960), so a refusal
  // is never counted in. absent: also a person who was told they have no such list.
  constructor(readonly cause: ReadCause, readonly missing = false, readonly absent = missing) { super(cause); }
}

function rows(data: unknown): Row[] {
  if (!Array.isArray(data)) throw new StaffCaseReadError('unavailable');
  return data.map(row);
}

function readCause(error: unknown, status?: number): ReadCause {
  const failure = row(error);
  if (status === 401 || status === 403 || failure.code === '42501') return 'permission';
  if (failure.name === 'TimeoutError') return 'timeout';
  if (status === 0 || error instanceof TypeError) return 'connection';
  return 'unavailable';
}

async function read(request: PromiseLike<ReadResult>): Promise<unknown> {
  try {
    const { data, error, status } = await withReadDeadline(Promise.resolve(request));
    if (error) {
      const failure = row(error);
      const missing = ['PGRST202', '42883'].includes(text(failure.code));
      throw new StaffCaseReadError(readCause(error, status), missing, missing || (failure.code === '42501' && failure.message === 'intake unavailable'));
    }
    return data;
  } catch (error) {
    throw error instanceof StaffCaseReadError ? error : new StaffCaseReadError(readCause(error));
  }
}

function requireCurrent(scope: StaffCaseScope) {
  if (!scope.current() || !text(scope.actor) || !text(scope.organization) || !text(scope.chapter)) throw new StaffCaseReadError('scope');
}

async function verifyMembership(client: StaffCaseClient, scope: StaffCaseScope) {
  requireCurrent(scope);
  // This RPC only returns the JWT actor's memberships. connect() obtains a
  // client pinned to the checked login; do not use a shared moving auth token.
  const selected = rows(await read(client.rpc('get_my_chapter_memberships'))).filter((entry) => entry.selected === true);
  const membership = selected[0];
  if (selected.length !== 1 || membership?.chapterId !== scope.chapter || membership.organizationId !== scope.organization
    || !Array.isArray(membership.roles) || !membership.roles.includes(scope.role)) throw new StaffCaseReadError('scope');
  requireCurrent(scope);
}

async function checkedClient(scope: StaffCaseScope) {
  requireCurrent(scope);
  const client = await withReadDeadline(scope.connect());
  await verifyMembership(client, scope);
  return client;
}

async function chapterProfiles(client: StaffCaseClient, scope: StaffCaseScope, ids: string[]) {
  if (!ids.length) return [];
  // Read IDs already admitted by the candidate or forms inbox RPC.
  return rows(await read(client.from('member_profiles').select('id,full_name').eq('chapter_id', scope.chapter).in('id', ids)));
}

// true: this database has the chapter-scoped intake calls of 20261221016000.
// false: it answered that it does not, so a case is filed as it was before.
// null: it gave no answer. The question changes nothing and asks about no case.
// A write asks it first, so it is sent once with the arguments that database
// takes, never again with fewer (#8960).
async function scopedIntakeInstalled(client: StaffCaseClient): Promise<boolean | null> {
  try {
    await read(client.rpc('casework_list_escalation_flags', { p_case_ids: [] }));
    return true;
  } catch (error) {
    return error instanceof StaffCaseReadError && error.missing ? false : null;
  }
}

export async function searchCaseMemberCandidates(scope: StaffCaseScope, query: string) {
  const needle = query.trim();
  if (needle.length < 2 || needle.length > MEMBER_SEARCH_MAX) throw new StaffCaseReadError('unavailable');
  const client = await checkedClient(scope);
  let result: Row;
  try {
    result = row(await read(client.rpc('list_case_member_candidates', {
      p_query: needle, p_acting_role: scope.role, p_expected_chapter_id: scope.chapter,
    })));
  } catch (error) {
    if (!(error instanceof StaffCaseReadError && error.missing)) throw error;
    // This database has not had 20261221016000 yet: today's search, which
    // looks across every chapter this person may file in, narrowed to this one.
    const found = rows(await read(client.rpc('list_case_member_candidates', { p_query: needle })));
    const profiles = await chapterProfiles(client, scope, found.map((entry) => text(entry.userId)).filter(Boolean));
    await verifyMembership(client, scope);
    return caseCandidateResults(found, found.length >= MEMBER_SEARCH_LIMIT, new Set(profiles.map((profile) => text(profile.id))));
  }
  const matches = rows(result.candidates);
  if (typeof result.has_more !== 'boolean' || matches.length > MEMBER_SEARCH_LIMIT
    || matches.some((entry) => typeof entry.is_ambiguous !== 'boolean')) throw new StaffCaseReadError('unavailable');
  await verifyMembership(client, scope);
  return caseCandidateResults(matches, result.has_more);
}

export type StaffCaseFields = {
  memberId: string; title: string; description: string; incidentDate: string;
  caseType: string; filingStatus: '' | 'informal' | 'filed'; deadline: string; remedy: string;
};
// `lost` (#16739): this person may no longer reach the record the case was begun
// from, or it is gone. Only a read of that record knows. Never for a PIN sign-in.
export type StaffCaseWrite =
  | { kind: 'confirmed'; id: string; number: string | null; assigned: boolean }
  | { kind: 'refused'; cause: RefusalCause; lost?: true }
  | { kind: 'unconfirmed' | 'stale' | 'practice' };

function refusal(error: unknown, status?: number): RefusalCause | null {
  // A timeout/gateway/transport failure cannot prove that the RPC rolled back.
  if (status === 0 || (status !== undefined && status >= 500)) return null;
  const { code, message, details } = row(error);
  if (typeof code !== 'string' || !/^(?:2[23][\dA-Z]{3}|42501|42883|P000[1-4]|PT4\d{2}|PGRST(?:20[2-4]|30[0-3]))$/u.test(code)) return null;
  const reason = text(message);
  if (code === 'PT409' && details === 'case_chapter_changed') return 'scope';
  if (code === 'PT409' && details === 'case_member_ambiguous') return 'ambiguous';
  if (code === 'PT409' && details === 'form_changed_since_review') return 'form-changed';
  if (/already has a steward/u.test(reason)) return 'assigned';
  if (/already has a case|already converted|already became a grievance/u.test(reason)) return 'linked';
  // #15117: a retry after the grievance it made was deleted.
  if (/made from this issue was deleted/u.test(reason)) return 'removed';
  if (/only an active case|closed intake reports|closed workplace issues/u.test(reason)) return 'closed';
  if (/member outside the chapter|^intake report unavailable$/u.test(reason)) return 'changed';
  if (/invalid case type/u.test(reason)) return 'case-type';
  if (/incident date/u.test(reason)) return 'incident-date';
  if (/deadline/u.test(reason)) return 'deadline';
  if (code === '42501' || status === 401 || status === 403) return 'permission';
  if (code === '42883' || code.startsWith('PGRST20')) return 'unavailable';
  return code === '23505' ? 'conflict' : 'invalid';
}

type Receipt = { id: string; number: string | null; assigned: boolean };
function receipt(idValue: unknown, number: unknown, assigned = false): Receipt | null {
  const id = text(idValue);
  return id ? { id, number: publicCaseNumber(number, id), assigned } : null;
}

async function write(
  scope: StaffCaseScope,
  name: string,
  request: Record<string, unknown> | ((client: StaffCaseClient) => Promise<Record<string, unknown>>),
  checkTarget: (client: StaffCaseClient) => Promise<boolean>,
  parse: (data: unknown) => Receipt | null,
  fromRecord = false,
): Promise<StaffCaseWrite> {
  const refused = (cause: RefusalCause, error: unknown): StaffCaseWrite => ({
    kind: 'refused', cause,
    ...(fromRecord && (cause === 'scope' || row(error).code === 'P0002' || (cause === 'permission' && !needsStepUp(error))) ? { lost: true } : {}),
  });
  if (!scope.current()) return { kind: 'stale' };
  if (scope.practice) return { kind: 'practice' };
  let client: StaffCaseClient;
  let args: Record<string, unknown>;
  try {
    client = await checkedClient(scope);
    args = typeof request === 'function' ? await request(client) : request;
    const permitted = await checkTarget(client);
    await verifyMembership(client, scope);
    if (!permitted) return { kind: 'refused', cause: 'changed' };
    await withReadDeadline(scope.verifySession());
  } catch (error) {
    if (!scope.current()) return { kind: 'stale' };
    return refused(error instanceof StaffCaseReadError ? error.cause : readCause(error), error);
  }

  // No await between this last local guard and starting the RPC.
  if (!scope.current()) return { kind: 'stale' };
  try {
    // Record 15068: the write waits for its answer with no read deadline, as on
    // the website: a timer that does not stop the request reported a slow case
    // as unconfirmed while it still landed, and opening it again made a second case.
    const { data, error, status } = await client.rpc(name, args);
    if (!scope.current()) return { kind: 'stale' };
    try {
      await withReadDeadline(scope.verifySession());
    } catch {
      // The write may have landed. Do not apply a receipt for another login.
      return { kind: 'stale' };
    }
    if (!scope.current()) return { kind: 'stale' };
    if (error || status === 0 || (status !== undefined && status >= 400)) {
      const cause = refusal(error, status);
      return cause ? refused(cause, error) : { kind: 'unconfirmed' };
    }
    const confirmed = parse(data);
    return confirmed ? { kind: 'confirmed', ...confirmed } : { kind: 'unconfirmed' };
  } catch {
    return { kind: scope.current() ? 'unconfirmed' : 'stale' };
  }
}

export function openStaffCase(scope: StaffCaseScope, fields: StaffCaseFields): Promise<StaffCaseWrite> {
  let chapterChecked = true;
  return write(scope, 'open_member_case', async (client) => {
    chapterChecked = await scopedIntakeInstalled(client) !== false;
    return {
      ...(chapterChecked ? { p_acting_role: scope.role, p_expected_chapter_id: scope.chapter } : {}),
      p_member_id: fields.memberId, p_title: text(fields.title), p_case_type: fields.caseType,
      p_articles: '', p_deadline: optional(fields.deadline), p_description: optional(fields.description),
      p_incident_date: optional(fields.incidentDate), p_remedy_sought: optional(fields.remedy),
      p_filing_status: fields.filingStatus || null, p_assign_self: scope.role === 'steward',
    };
  }, async (client) => Boolean(text(fields.memberId) && fields.memberId !== scope.actor
    && (await chapterProfiles(client, scope, [fields.memberId])).some((profile) => profile.id === fields.memberId)), (data) => {
    const result = row(data);
    // The earlier call names no chapter in its answer.
    if (chapterChecked && result.chapterId !== scope.chapter) return null;
    return receipt(result.caseId ?? result.case_id, result.case_number ?? result.reference, result.assigned === true);
  });
}

// #14666 S3: a grievance opened from a workplace issue, through
// convert_chapter_workplace_issue_to_case (open_member_case's own checks, the
// link and the move to In progress in one transaction). The key makes a retry
// answer the same grievance. A reader who cannot open the new grievance gets
// no id back; the receipt then says it was opened without a link to it.
export async function openStaffCaseFromIssue(scope: StaffCaseScope, issueId: string, fields: StaffCaseFields, key: string): Promise<StaffCaseWrite> {
  const outcome = await convertIssue(scope, issueId, fields, key);
  // Also when the page went meanwhile (stale) or no answer came: it may have landed.
  if (outcome.kind !== 'refused') announceWorkplaceIssueSaved();
  return outcome;
}

function convertIssue(scope: StaffCaseScope, issueId: string, fields: StaffCaseFields, key: string): Promise<StaffCaseWrite> {
  return write(scope, 'convert_chapter_workplace_issue_to_case', {
    p_issue_id: issueId, p_member_id: fields.memberId, p_idempotency_key: key,
    p_case: {
      title: text(fields.title), caseType: fields.caseType, deadline: optional(fields.deadline),
      description: optional(fields.description), incidentDate: optional(fields.incidentDate), remedySought: optional(fields.remedy),
      filingStatus: fields.filingStatus || null, assignSelf: scope.role === 'steward',
    },
  }, async (client) => Boolean(text(issueId) && text(fields.memberId) && fields.memberId !== scope.actor
    && (await chapterProfiles(client, scope, [fields.memberId])).some((profile) => profile.id === fields.memberId)), (data) => {
    const result = row(data);
    if (result.caseLinked !== true) return null;
    return receipt(result.caseId, result.caseReference, true) ?? { id: '', number: null, assigned: true };
  }, true);
}

export type UnassignedCase = { id: string; number: string | null; title: string; caseType: string; step: string; deadline: string };

function scopedUnassigned(client: StaffCaseClient, scope: StaffCaseScope) {
  return client.from('member_cases').select('id')
    .eq('organization_id', scope.organization).eq('chapter_id', scope.chapter)
    .eq('status', 'active').is('steward_user_id', null).eq('is_restricted', false).neq('user_id', scope.actor);
}
export async function listUnassignedCases(scope: StaffCaseScope) {
  if (scope.role !== 'steward') throw new StaffCaseReadError('permission');
  const client = await checkedClient(scope);
  const results = rows(await read(client.rpc('list_unassigned_chapter_cases')));
  // The RPC has a cap and some grants allow cases in other chapters. Only
  // publish rows also confirmed by the RLS read for this exact chapter.
  const ids = results.slice(0, UNASSIGNED_CASE_LIMIT).map((entry) => text(entry.id)).filter(Boolean);
  const chapterRows = ids.length ? rows(await read(scopedUnassigned(client, scope).in('id', ids))) : [];
  const inChapter = new Set(chapterRows.map((entry) => entry.id));
  await verifyMembership(client, scope);
  return {
    capped: results.length >= UNASSIGNED_CASE_LIMIT,
    rows: results.flatMap((entry): UnassignedCase[] => {
      const id = text(entry.id);
      return id && inChapter.has(id) ? [{
        id, number: publicCaseNumber(entry.reference, id),
        title: entry.topicShown === true ? text(entry.title) : '',
        caseType: text(entry.caseType), step: text(entry.step), deadline: text(entry.deadline),
      }] : [];
    }),
  };
}

export const OPEN_REPORT_LIMIT = 50; // limit in list_steward_open_intake_reports
const OPEN_REPORT_STATUSES = new Set(['new', 'triaged', 'in_progress']);
export type StewardReport = { id: string; title: string; category: string; status: string; createdAt: string };
// The open reports of the members this Steward covers in the selected chapter,
// newest first (#15639). The server decides which ones.
export async function listStewardReports(scope: StaffCaseScope): Promise<{ capped: boolean; rows: StewardReport[] }> {
  if (scope.role !== 'steward' || scope.practice) throw new StaffCaseReadError('permission', false, true);
  const client = await checkedClient(scope);
  const page = row(await read(client.rpc('list_steward_open_intake_reports', {
    p_expected_chapter_id: scope.chapter, p_limit: OPEN_REPORT_LIMIT,
  })));
  const reports = rows(page.reports).map((entry) => ({
    id: text(entry.id), title: text(entry.title), category: text(entry.category), status: text(entry.status), createdAt: text(entry.createdAt),
  }));
  if (typeof page.has_more !== 'boolean' || reports.length > OPEN_REPORT_LIMIT
    || reports.some((report) => !report.id || !OPEN_REPORT_STATUSES.has(report.status))) throw new StaffCaseReadError('unavailable');
  await verifyMembership(client, scope);
  return { capped: page.has_more, rows: reports };
}

// The server locks the report, checks the Steward's coverage again and answers
// a repeated request with the case it already opened. The open list is not read
// first: it would refuse a safe retry of a conversion that landed.
export function convertStewardReport(scope: StaffCaseScope, id: string): Promise<StaffCaseWrite> {
  if (scope.role !== 'steward' || !text(id)) return Promise.resolve({ kind: 'refused', cause: 'permission' });
  return write(scope, 'convert_steward_intake_report', {
    p_report_id: id, p_target: 'case', p_expected_chapter_id: scope.chapter,
  }, () => Promise.resolve(true), (data) => {
    const result = row(data);
    return result.target === 'case' ? receipt(result.targetId, null) : null;
  });
}

export function claimCase(scope: StaffCaseScope, id: string): Promise<StaffCaseWrite> {
  return write(scope, 'claim_member_case', { p_case_id: id }, async (client) =>
    scope.role === 'steward' && Boolean(text(id) && row(await read(scopedUnassigned(client, scope).eq('id', id).maybeSingle())).id === id),
  (data) => {
    const result = row(data);
    return (result.caseId ?? result.case_id) === id && result.assigned === true
      ? receipt(id, result.case_number ?? result.reference, true) : null;
  });
}

type CaseForm = Pick<StewardFormReviewRow, 'id' | 'userID' | 'templateKey' | 'status' | 'group'>;
export function isReviewableCaseForm(form: CaseForm) {
  return (form.status === 'submitted' || form.status === 'in_review')
    && (form.templateKey === 'grievance' || form.templateKey === 'alliance_grievance');
}

export function approveAndOpenStaffForm(
  scope: StaffCaseScope, form: CaseForm, note: string, shown: StewardFormApprovalExpectation | null,
): Promise<StaffCaseWrite> {
  if (!scope.current()) return Promise.resolve({ kind: 'stale' });
  if (!shown || !text(form.id) || !text(form.userID) || form.userID === scope.actor
    || scope.role !== 'steward' || !isReviewableCaseForm(form) || (form.group && form.group.chapterId !== scope.chapter)) {
    return Promise.resolve({ kind: 'refused', cause: 'changed' });
  }
  // Like web, send the reviewed content and let SQL approve and open in one
  // transaction. Ordinary forms leave the steward's read policy on approval.
  return write(scope, 'approve_and_open_case', { p_form_id: form.id, p_note: optional(note), p_expected: shown },
    async (client) => (await chapterProfiles(client, scope, [form.userID])).some((profile) => profile.id === form.userID),
    (data) => receipt(data, null));
}

// A check started after an uncertain open can show recent cases for the
// selected member, but an empty list is never proof that the write failed.
export async function checkRecentStaffCases(scope: StaffCaseScope, memberID: string) {
  const client = await checkedClient(scope);
  const recent = rows(await read(client.from('member_cases').select('id,reference,created_at')
    .eq('organization_id', scope.organization).eq('chapter_id', scope.chapter).eq('user_id', memberID)
    .order('created_at', { ascending: false }).order('id').limit(5)));
  await verifyMembership(client, scope);
  return recent.flatMap((item) => {
    const id = text(item.id);
    return id ? [{ id, number: publicCaseNumber(item.reference, id), createdAt: text(item.created_at) }] : [];
  });
}

export async function loadStewardSignals(scope: StaffCaseScope): Promise<unknown> {
  if (scope.role !== 'steward') throw new StaffCaseReadError('permission');
  const client = await checkedClient(scope);
  const payload = await read(client.rpc('get_issue_intelligence_signals', { p_selected_hat: 'steward' }));
  await verifyMembership(client, scope);
  return payload;
}
