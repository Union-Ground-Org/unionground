import { accessDoubted } from '../lib/accessDoubt';
import { needsStepUp } from '../lib/sessionRestriction';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { sensitiveContentRpc } from '../../../../src/lib/sensitiveContentApi.js';
import { READ_DEADLINE_MS, ReadDeadlineError, withReadDeadline } from '../lib/readDeadline';
import { resumeDraftChapterSwitch } from '../lib/resumeDraftHolder';
import { sessionIDFromAccessToken } from '../lib/sessionLineage';
import { privateFileApiOrigin } from './privateFileAccess';
import { REST_REQUEST_BOUND_MS } from './authFetch';
import { exactSessionIdentity } from './sessionResume';
import type { MemberCaseUpdate } from '../models/member';
import type { MobileSessionWriter } from './supabase';

export const CASE_NOTE_MAX = 4000;
// public.member_case_updates.member_case_updates_occurred_on_range
export const CASE_NOTE_DATE_RANGE = { min: '2000-01-01', max: '2100-12-31' } as const;
export const RETALIATION_LIMITS = {
  managementPerson: { min: 2, max: 200 },
  protectedActivity: { min: 8, max: 4000 },
  adverseAction: { min: 8, max: 4000 },
  requestedSupport: { min: 0, max: 2000 },
  reason: { min: 3, max: 1000 },
} satisfies Record<RetaliationField | 'reason', { min: number; max: number }>;

export type CaseNoteDraft = { body: string; occurredOn: string };
export type RetaliationDraft = {
  incidentAt: string;
  incidentZone?: string;
  managementPerson: string;
  protectedActivity: string;
  adverseAction: string;
  requestedSupport: string;
};
type RetaliationField = Exclude<keyof RetaliationDraft, 'incidentAt' | 'incidentZone'>;
export const RETALIATION_FIELDS: readonly RetaliationField[] = ['managementPerson', 'protectedActivity', 'adverseAction', 'requestedSupport'];
export type WithdrawalDraft = { reportID: string; reason: string };
type ReportStatus = 'submitted' | 'in_review' | 'withdrawn' | 'closed';
export type RetaliationReport = {
  id: string;
  status: ReportStatus | 'unknown';
  createdAt: string;
  incidentAt: string;
  managementPerson: string;
  adverseAction: string;
  contentUnavailable: boolean;
};

export type MemberCaseScope = {
  actorID: string;
  sessionID: string | null;
  organizationID: string | null;
  chapterID: string | null;
  caseID: string;
  practice: boolean;
};
export type CaseActionPort = {
  scope: MemberCaseScope;
  // Includes the mounted request ticket, account guard and selected org/chapter.
  current: () => boolean;
  canDispatch: () => boolean;
  writer: Pick<MobileSessionWriter, 'session' | 'check'>;
  clientForSession: (session: Session) => SupabaseClient;
};
type Refusal = 'verify' | 'sign-in' | 'access' | 'invalid';
type WriteReply =
  | { kind: 'confirmed'; verified: boolean }
  | { kind: 'refused'; reason: Refusal }
  | { kind: 'uncertain' | 'practice' }
  | { kind: 'stale'; dispatched: boolean; replaced?: true };

export type CaseActionRead<T> =
  | { kind: 'read'; value: T }
  | { kind: 'failed'; reason: Refusal | 'unavailable' }
  | { kind: 'stale' };

export function isCivilDate(value: string): boolean {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (!parts) return false;
  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && day > 0 && day <= (days[month - 1] ?? 0);
}

export function noteProblem(draft: CaseNoteDraft): 'body' | 'date' | null {
  const size = Array.from(draft.body.trim()).length;
  if (size < 1 || size > CASE_NOTE_MAX) return 'body';
  const day = draft.occurredOn;
  return day && (!isCivilDate(day) || day < CASE_NOTE_DATE_RANGE.min || day > CASE_NOTE_DATE_RANGE.max) ? 'date' : null;
}
function validSealedText(value: string, min: number, max: number) {
  const length = value.trim().length; // protectArguments counts UTF-16 code units.
  return length >= min && length <= max
    && !Array.from(value).some(char => (char.charCodeAt(0) < 32 && !'\n\r\t'.includes(char)) || char.charCodeAt(0) === 127);
}

export function retaliationProblem(draft: RetaliationDraft): RetaliationField | 'incidentAt' | null {
  for (const key of RETALIATION_FIELDS) {
    const { min, max } = RETALIATION_LIMITS[key];
    if (!validSealedText(draft[key], min, max)) return key;
  }
  if (!draft.incidentAt || !Number.isFinite(Date.parse(draft.incidentAt))) return 'incidentAt';
  return null;
}

export function withdrawalProblem(draft: WithdrawalDraft): boolean {
  return !draft.reportID || !validSealedText(draft.reason, RETALIATION_LIMITS.reason.min, RETALIATION_LIMITS.reason.max);
}

type Proof = { kind: 'current'; session: Session } | { kind: 'changed' | 'retired' | 'unavailable' };
async function prove(port: CaseActionPort): Promise<Proof> {
  if (!port.current()) return { kind: 'retired' };
  const { actorID, sessionID, organizationID, chapterID } = port.scope;
  if (!sessionID || !organizationID || !chapterID) return { kind: 'unavailable' };
  try {
    const session = await withReadDeadline(port.writer.session());
    if (!port.current()) return { kind: 'retired' };
    if (session.user.id !== actorID) return { kind: 'changed' };
    const actual = sessionIDFromAccessToken(exactSessionIdentity(session).accessToken);
    if (!actual) return { kind: 'unavailable' };
    return actual === sessionID ? { kind: 'current', session } : { kind: 'changed' };
  } catch (error) {
    if (!port.current()) return { kind: 'retired' };
    if (error instanceof ReadDeadlineError) return { kind: 'unavailable' };
    // session() fails closed for both an unavailable read and a replacement.
    // A second answer may confirm a replacement, but may not authorize a send.
    const check = await withReadDeadline(port.writer.check()).catch(() => 'unavailable');
    return { kind: !port.current() ? 'retired' : check === 'changed' ? 'changed' : 'unavailable' };
  }
}

type Row = Record<string, unknown>;
type CaseRpcReply = { data: unknown; error: unknown; status: number };
function record(value: unknown): Row | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : null;
}

// The route can show an owned case from a previous chapter. Verify the
// selected chapter and organization on the exact case before supplying it to
// a write that only takes a case ID, or listing sealed content for it.
async function authorizeCase(port: CaseActionPort, session: Session): Promise<{ client: SupabaseClient } | { reason: Refusal }> {
  const { caseID, actorID, organizationID, chapterID } = port.scope;
  try {
    const client = port.clientForSession(session);
    const query = client.from('member_cases').select('id')
      .eq('id', caseID).eq('user_id', actorID).eq('organization_id', organizationID).eq('chapter_id', chapterID).maybeSingle();
    const result = await withReadDeadline(Promise.resolve(query));
    if (result.error) return { reason: rpcRefusal(result.error, result.status) ?? 'verify' };
    if (result.data === null) return { reason: 'access' };
    return record(result.data)?.id === caseID ? { client } : { reason: 'verify' };
  } catch { return { reason: 'verify' }; }
}

async function selectedMembership(port: CaseActionPort, client: SupabaseClient): Promise<Refusal | null> {
  try {
    const result: CaseRpcReply = await withReadDeadline(Promise.resolve(client.rpc('get_my_chapter_memberships')));
    if (result.error) return rpcRefusal(result.error, result.status) ?? 'verify';
    if (!Array.isArray(result.data)) return 'verify';
    const rows: unknown[] = result.data;
    const memberships = rows.map(record);
    if (memberships.some(row => !row || typeof row.selected !== 'boolean')) return 'verify';
    const selected = memberships.filter(row => row?.selected === true);
    if (selected.some(row => typeof row?.chapterId !== 'string' || typeof row.organizationId !== 'string')) return 'verify';
    return selected.length === 1 && selected[0]?.chapterId === port.scope.chapterID
      && selected[0].organizationId === port.scope.organizationID ? null : 'access';
  } catch { return 'verify'; }
}

export function guardChapterSwitch(port: CaseActionPort): CaseActionPort {
  const { actorID, sessionID } = port.scope;
  const snapshot = () => resumeDraftChapterSwitch(actorID, sessionID);
  const { revision, pending } = snapshot();
  const switchCurrent = () => {
    const next = snapshot();
    return !pending && !next.pending && next.revision === revision;
  };
  return {
    ...port, current: () => switchCurrent() && port.current(),
    canDispatch: () => switchCurrent() && port.canDispatch(),
  };
}

export async function verifyMemberCaseAccess(initialPort: CaseActionPort): Promise<boolean> {
  const port = guardChapterSwitch(initialPort);
  if (!port.canDispatch()) return false;
  if (port.scope.practice) return true;
  const proof = await prove(port);
  if (proof.kind !== 'current' || !port.canDispatch()) return false;
  const authorization = await authorizeCase(port, proof.session);
  return !('reason' in authorization) && port.canDispatch()
    && (await selectedMembership(port, authorization.client)) === null && port.canDispatch();
}

// Export needs to distinguish a confirmed departure from a query that
// couldn't verify access. Both scope reads use the same checked login, and
// selected membership is the last server read before dispatch or sharing.
export async function proveMemberCaseExportScope(port: CaseActionPort): Promise<Proof> {
  if (!port.canDispatch()) return { kind: 'retired' };
  const proof = await prove(port);
  if (proof.kind !== 'current') return proof;
  const authorization = await authorizeCase(port, proof.session);
  if (!port.canDispatch()) return { kind: 'retired' };
  if ('reason' in authorization) return { kind: authorization.reason === 'access' ? 'changed' : 'unavailable' };
  const membership = await selectedMembership(port, authorization.client);
  if (!port.canDispatch()) return { kind: 'retired' };
  if (membership) return { kind: membership === 'access' ? 'changed' : 'unavailable' };
  return proof;
}

type WriteAnswer = { kind: 'accepted' } | { kind: 'uncertain' } | { kind: 'refused'; reason: Refusal };
async function write(initialPort: CaseActionPort, send: (session: Session, client: SupabaseClient) => Promise<WriteAnswer>): Promise<WriteReply> {
  const port = guardChapterSwitch(initialPort);
  if (!port.current()) return { kind: 'stale', dispatched: false };
  if (!port.canDispatch()) return { kind: 'refused', reason: 'verify' };
  if (port.scope.practice) return { kind: 'practice' };
  const proof = await prove(port);
  if (proof.kind === 'changed') return { kind: 'stale', dispatched: false, replaced: true };
  if (!port.current() || proof.kind === 'retired') return { kind: 'stale', dispatched: false };
  if (proof.kind !== 'current' || !port.canDispatch()) return { kind: 'refused', reason: 'verify' };
  const authorization = await authorizeCase(port, proof.session);
  if (!port.current()) return { kind: 'stale', dispatched: false };
  if ('reason' in authorization) return { kind: 'refused', reason: authorization.reason };
  if (!port.canDispatch()) return { kind: 'refused', reason: 'verify' };
  // Ownership of the old case can survive a server-side chapter switch. Even
  // after a hold expires, verify the live chapter on the pinned login last.
  const membershipRefusal = await selectedMembership(port, authorization.client);
  if (!port.current()) return { kind: 'stale', dispatched: false };
  if (!port.canDispatch() || membershipRefusal) return { kind: 'refused', reason: membershipRefusal ?? 'verify' };
  // The authorization calls may outlive the token they used. Recheck the
  // active login and build the write from that checked token with no further
  // await before dispatch.
  const dispatch = await prove(port);
  if (dispatch.kind === 'changed') return { kind: 'stale', dispatched: false, replaced: true };
  if (!port.current() || dispatch.kind === 'retired') return { kind: 'stale', dispatched: false };
  if (dispatch.kind !== 'current' || !port.canDispatch()
    || (dispatch.session.expires_at !== undefined && !(dispatch.session.expires_at * 1000 > Date.now()))) {
    return { kind: 'refused', reason: 'verify' };
  }
  let client: SupabaseClient;
  try { client = port.clientForSession(dispatch.session); }
  catch { return { kind: 'refused', reason: 'verify' }; }
  let answer: WriteAnswer;
  // Record 15068: the write waits for its answer with no read deadline, as on
  // the website: a timer that does not stop the request reported a slow case
  // update as uncertain while it still landed, and sending again added it twice.
  try { answer = await send(dispatch.session, client); }
  catch { answer = { kind: 'uncertain' }; }
  const completion = await prove(port);
  if (completion.kind === 'changed') return { kind: 'stale', dispatched: true, replaced: true };
  if (answer.kind === 'accepted') return { kind: 'confirmed', verified: completion.kind === 'current' && port.canDispatch() };
  if (!port.current() || completion.kind === 'retired') return { kind: 'stale', dispatched: true };
  return answer;
}

function rpcRefusal(error: unknown, status: number): Refusal | null {
  const code = record(error)?.code;
  // Only a known server refusal proves the transaction never wrote. Transport
  // errors, proxies and incomplete responses must never make Submit retryable.
  if (status === 401 && (code === '42501' || code === 'PGRST301' || code === 'PGRST303')) return 'sign-in';
  if (status === 403 && code === '42501' && needsStepUp(error)) return 'sign-in';
  if ((status === 403 && code === '42501') || (status === 400 && code === 'P0002')) return 'access';
  return status === 400 && (code === '22023' || code === '22007' || code === '22008' || code === '23514' || code === 'P0001') ? 'invalid' : null;
}

export async function addMemberCaseUpdate(port: CaseActionPort, draft: CaseNoteDraft): Promise<WriteReply> {
  if (noteProblem(draft)) return { kind: 'refused', reason: 'invalid' };
  return write(port, async (_session, client) => {
    const reply: CaseRpcReply = await client.rpc('add_my_case_update', {
      p_case_id: port.scope.caseID, p_body: draft.body.trim(), p_occurred_on: draft.occurredOn || null,
    });
    const receipt = record(reply.data);
    if (!reply.error && typeof receipt?.id === 'string' && receipt.id && receipt.caseId === port.scope.caseID) return { kind: 'accepted' };
    const reason = rpcRefusal(reply.error, reply.status);
    return reason ? { kind: 'refused', reason } : { kind: 'uncertain' };
  });
}

type RetaliationOperation = 'list_retaliation' | 'casework_submit_retaliation_report' | 'casework_withdraw_retaliation_report';
// Record 15140: the sealed endpoint has its own fetch, outside the session
// fetch's database bound (#15124). A retaliation report or withdrawal that has
// not answered after the same bound ends as no answer (the endpoint's own
// "unavailable" reply, which write() reads as uncertain), so the report is kept
// with Send again and Discard instead of Sending until the app restarts. Race as
// well as abort: the native transport may ignore its signal.
const SENSITIVE_NO_ANSWER = { data: null, error: { code: 'SENSITIVE_DATA_UNAVAILABLE', message: 'Sensitive content is unavailable. Contact an Admin.' } };
function sensitive(session: Session, origin: string, operation: RetaliationOperation, args: object): Promise<{ data: unknown; error: unknown }> {
  // Record 15156: the token is read first, so a throw there starts no timer.
  const accessToken = exactSessionIdentity(session).accessToken;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<{ data: unknown; error: unknown }>((resolve) => {
    timer = setTimeout(() => { resolve(SENSITIVE_NO_ANSWER); controller.abort(); }, REST_REQUEST_BOUND_MS);
  });
  const request = sensitiveContentRpc(null, operation, args, origin, accessToken, true, { signal: controller.signal });
  return Promise.race([request, bound]).then((reply) => {
    // This endpoint is not behind the client that notices refusals by itself.
    if (reply.error && record(reply.error)?.code !== SENSITIVE_NO_ANSWER.error.code) accessDoubted();
    return reply;
  }).finally(() => clearTimeout(timer));
}
function portalRefusal(error: unknown): Refusal | null {
  const code = record(error)?.code;
  return code === 'sign-in' || code === 'access' || code === 'invalid' ? code : null;
}
function ownReport(row: Row | null, scope: MemberCaseScope) {
  return row && row.case_id === scope.caseID && row.reporter_user_id === scope.actorID
    && row.organization_id === scope.organizationID && row.chapter_id === scope.chapterID;
}
function safeReportText(text: unknown) {
  // UI can show what the member wrote, but never exposes record IDs.
  return typeof text === 'string' ? text.replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/giu, '…') : '';
}
function reportFrom(row: Row): RetaliationReport | null {
  if (typeof row.id !== 'string' || !row.id || typeof row.incident_at !== 'string') return null;
  const status = row.status === 'submitted' || row.status === 'in_review' || row.status === 'withdrawn' || row.status === 'closed' ? row.status : 'unknown';
  const contentUnavailable = Boolean(row.contentError);
  return {
    id: row.id, status, incidentAt: row.incident_at, contentUnavailable,
    createdAt: typeof row.created_at === 'string' ? row.created_at : '',
    managementPerson: contentUnavailable ? '' : safeReportText(row.management_person),
    adverseAction: contentUnavailable ? '' : safeReportText(row.adverse_action),
  };
}
type Cursor = { createdAt: string; id: string };

export async function listMemberRetaliationReports(initialPort: CaseActionPort): Promise<CaseActionRead<RetaliationReport[]>> {
  const port = guardChapterSwitch(initialPort);
  if (!port.current()) return { kind: 'stale' };
  if (!port.canDispatch() || port.scope.practice) return { kind: 'failed', reason: 'verify' };
  const seen = new Set<string>();
  const reports = new Map<string, RetaliationReport>();
  let cursor: Cursor | null = null;
  const endsAt = Date.now() + READ_DEADLINE_MS;
  const remaining = () => {
    const ms = endsAt - Date.now();
    if (ms <= 0) throw new ReadDeadlineError();
    return ms;
  };
  try {
    const origin = privateFileApiOrigin();
    do {
      const proofBudget = remaining();
      const proof = await withReadDeadline(prove(port), proofBudget);
      if (!port.current() || proof.kind === 'changed') return { kind: 'stale' };
      if (proof.kind !== 'current' || !port.canDispatch()) return { kind: 'failed', reason: 'verify' };
      if (cursor === null) {
        const accessBudget = remaining();
        const authorization = await withReadDeadline(authorizeCase(port, proof.session), accessBudget);
        if (!port.current()) return { kind: 'stale' };
        if ('reason' in authorization) return { kind: 'failed', reason: authorization.reason };
        const refusal = await withReadDeadline(selectedMembership(port, authorization.client), remaining());
        if (!port.current()) return { kind: 'stale' };
        if (refusal) return { kind: 'failed', reason: refusal };
        if (!port.canDispatch()) return { kind: 'failed', reason: 'verify' };
      }
      const requestBudget = remaining();
      const reply = await withReadDeadline(sensitive(proof.session, origin, 'list_retaliation', { caseId: port.scope.caseID, cursor }), requestBudget);
      if (!port.current()) return { kind: 'stale' };
      if (reply.error) return { kind: 'failed', reason: portalRefusal(reply.error) ?? 'unavailable' };
      const page = record(reply.data);
      if (!page || !Array.isArray(page.reports)) return { kind: 'failed', reason: 'unavailable' };
      for (const value of page.reports as unknown[]) {
        const row = record(value);
        if (!row || row.case_id !== port.scope.caseID) return { kind: 'failed', reason: 'unavailable' };
        if (!ownReport(row, port.scope)) continue;
        const report = reportFrom(row);
        if (!report) return { kind: 'failed', reason: 'unavailable' };
        reports.set(report.id, report);
      }
      if (page.nextCursor === null) break;
      const next = record(page.nextCursor);
      if (typeof next?.id !== 'string' || typeof next.createdAt !== 'string') return { kind: 'failed', reason: 'unavailable' };
      cursor = { id: next.id, createdAt: next.createdAt };
      const key = JSON.stringify(cursor);
      if (seen.has(key) || seen.size >= 25) return { kind: 'failed', reason: 'unavailable' };
      seen.add(key);
    } while (cursor);
    const completionBudget = remaining();
    const completion = await withReadDeadline(prove(port), completionBudget);
    if (!port.current() || completion.kind === 'changed') return { kind: 'stale' };
    return completion.kind === 'current' && port.canDispatch()
      ? { kind: 'read', value: [...reports.values()] } : { kind: 'failed', reason: 'verify' };
  } catch {
    return port.current() ? { kind: 'failed', reason: 'unavailable' } : { kind: 'stale' };
  }
}

function writeRetaliation(port: CaseActionPort, operation: Exclude<RetaliationOperation, 'list_retaliation'>, id: string, args: object, status?: ReportStatus) {
  return write(port, async (session) => {
    let origin: string;
    try { origin = privateFileApiOrigin(); }
    catch { return { kind: 'refused', reason: 'verify' }; }
    const reply = await sensitive(session, origin, operation, args);
    const row = record(reply.data);
    if (!reply.error && row?.id === id && ownReport(row, port.scope) && (!status || row.status === status)) return { kind: 'accepted' };
    const reason = portalRefusal(reply.error);
    return reason ? { kind: 'refused', reason } : { kind: 'uncertain' };
  });
}

export async function submitMemberRetaliationReport(port: CaseActionPort, draft: RetaliationDraft, attempt: string): Promise<WriteReply> {
  if (retaliationProblem(draft) || !attempt) return { kind: 'refused', reason: 'invalid' };
  return writeRetaliation(port, 'casework_submit_retaliation_report', attempt, {
    p_case_id: port.scope.caseID, p_incident_at: draft.incidentAt,
    p_management_person: draft.managementPerson.trim(), p_protected_activity: draft.protectedActivity.trim(),
    p_adverse_action: draft.adverseAction.trim(), p_requested_support: draft.requestedSupport.trim() || null,
    p_idempotency_key: attempt,
  });
}

export async function withdrawMemberRetaliationReport(port: CaseActionPort, draft: WithdrawalDraft): Promise<WriteReply> {
  if (withdrawalProblem(draft)) return { kind: 'refused', reason: 'invalid' };
  return writeRetaliation(port, 'casework_withdraw_retaliation_report', draft.reportID, {
    p_report_id: draft.reportID, p_reason: draft.reason.trim(),
  }, 'withdrawn');
}

// Recovery publishes the member's own notes only after a scoped read and
// fresh session proof. The route separately decides whether a newer read has
// already superseded this one.
export async function memberCaseRefresh(initialPort: CaseActionPort, publish: (updates: MemberCaseUpdate[]) => boolean): Promise<boolean> {
  const port = guardChapterSwitch(initialPort);
  if (port.scope.practice || !port.canDispatch()) return false;
  const proof = await prove(port);
  if (!port.current() || !port.canDispatch() || proof.kind !== 'current') return false;
  const { actorID, organizationID, chapterID, caseID } = port.scope;
  try {
    const client = port.clientForSession(proof.session);
    const query = client.from('member_cases')
      .select('id,member_case_updates(id,body,created_at,occurred_on)')
      .eq('id', caseID).eq('user_id', actorID).eq('organization_id', organizationID).eq('chapter_id', chapterID)
      .eq('member_case_updates.user_id', actorID)
      .order('created_at', { referencedTable: 'member_case_updates' })
      .maybeSingle();
    const result = await withReadDeadline(Promise.resolve(query));
    const ownCase = record(result.data);
    if (result.error || ownCase?.id !== caseID || !Array.isArray(ownCase.member_case_updates)) return false;
    const updates: MemberCaseUpdate[] = [];
    for (const value of ownCase.member_case_updates as unknown[]) {
      const row = record(value);
      if (typeof row?.id !== 'string' || typeof row.body !== 'string' || typeof row.created_at !== 'string') return false;
      updates.push({
        id: row.id, caseID, body: row.body, createdAt: row.created_at,
        occurredOn: typeof row.occurred_on === 'string' && isCivilDate(row.occurred_on) ? row.occurred_on : null,
      });
    }
    return port.canDispatch() && !await selectedMembership(port, client)
      && (await prove(port)).kind === 'current' && port.current() && port.canDispatch() && publish(updates);
  } catch { return false; } // swallow-ok: a failed refresh returns false and cannot unlock a retry.
}

export function reconcileMemberCaseUpdates(existing: MemberCaseUpdate[], owned: MemberCaseUpdate[]): MemberCaseUpdate[] {
  // This read cannot replace the route's wider authorized timeline. Merge
  // confirmed note IDs into it, leaving staff entries in place.
  const byID = new Map(existing.map(update => [update.id, update]));
  for (const update of owned) byID.set(update.id, update);
  return [...byID.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}
