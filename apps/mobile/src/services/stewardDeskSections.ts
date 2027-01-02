import { DEFAULT_LANGUAGE, isShippedLanguage } from '../../../../src/lib/languages.js';
import { withReadDeadline } from '../lib/readDeadline';
import { isReadRefusal } from '../lib/readRefusal';
import { attachBusinessRpcProvenance } from './businessWriters';
import { registryTemplateScope } from '../lib/formTemplateScope';
import type { MobileSessionWriter } from './supabase';
import { projectStewardFormRow, registryTemplateName, type RegistryTemplateName, type StewardFormApprovalExpectation } from './stewardFormReview';
import { getSupabaseClient } from './supabase';
import { loadNoticeAudiences, publishNoticeAudience, sameAudienceChoice, NOTICE_AUDIENCE_UNAVAILABLE, type NoticeAudience } from '../../../../src/lib/noticeAudience.js';
import { noticeNameReadings } from '../../../../src/features/notices/noticeNameReadings.js';
import type { DecisionGuide } from '../../../../src/lib/decisionGuide.js';
import { GUIDE_SEND_INVALID, GUIDE_SEND_NOT_ATTACHED, GUIDE_SEND_UNAVAILABLE } from '../lib/decisionGuideChecks';
export type { NoticeAudience } from '../../../../src/lib/noticeAudience.js';

// The four Steward Work rows that used to open the shared Casework list.
// Each call is the same RPC or assignee read the website desk already uses.

export type StewardCaseloadCase = {
  id: string;
  reference: string;
  // The case's own title when it has one; otherwise the neutral line with the
  // stored type key, marked neutralTitle so a screen can name the type the
  // organization's way (neutralCaseLine, #9496).
  title: string;
  neutralTitle?: boolean;
  caseType?: string;
  step?: string;
  status: string;
};

export type StewardRequestRow = {
  id: string;
  /** Who asked; ties the request to an open Steward alert (#15838). */
  userId?: string | null;
  memberName: string;
  topic: string;
  status: string;
  createdAt: string | null;
  /** Omitted on older servers; null means the server named no visible alert. */
  alertId?: string | null;
  alertOpen?: boolean;
  /** #16003: this Steward holds the request open and may write from it. */
  heldByMe?: boolean;
  /** The member's existing conversation with this Steward for this request, or null when none exists yet. Never set by matching the member. */
  conversationId?: string | null;
};

export type StewardFormReviewRow = {
  id: string;
  memberName: string;
  userID: string;
  templateKey: string;
  templateLabel: string;
  /** The registry's own Spanish name for this template version, when it has one. */
  templateLabelEs?: string;
  /**
   * Ledger 1034: what the registry said about this version. true: a platform
   * built-in; false: an organization's own template; absent or null: unknown,
   * because the queue's registry read failed.
   */
  templateBuiltIn?: boolean | null;
  templateVersion: number | null;
  // The template's scope (#9300), once the server sends it with the form.
  templateScope?: string;
  submittedAt: string | null;
  status: string;
  answers: Record<string, unknown>;
  protectedAnswers: boolean;
  // Plaintext left on a sealed template is dropped and never opened.
  answersHidden: boolean;
  unitName?: string | null;
  group?: { chapterId: string; unitId: string | null };
};

export type StewardBroadcastRow = {
  id: string;
  title: string;
  // When it went out (#9609): what tells two notices with one title apart.
  publishedAt: string | null;
  retracted: boolean;
};

// Same caps the screen already used. Paging walks them; it does not raise them.
const CASELOAD_PAGE = 100;
const REQUEST_PAGE = 50;
const FORM_PAGE = 50;
const BROADCAST_PAGE = 20;

export type StewardCaseloadCursor = { updatedAt: string; id: string };
export type StewardRequestCursor = { createdAt: string; id: string };
export type StewardFormCursor = { submittedAt: string; id: string };
export type StewardBroadcastCursor = { publishedAt: string; id: string };

export type StewardListPage<T, C> = {
  rows: T[];
  total: number | null;
  nextCursor: C | null;
};

function finiteCount(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  return Number.isFinite(number) ? number : null;
}

// total_count rides the raw page. An empty later page keeps the caller's total.
function listedTotal(rows: Record<string, unknown>[], cursor: unknown): number | null {
  if (rows.length === 0) return cursor ? null : 0;
  return finiteCount(rows[0]?.total_count);
}

// The cursor is the last raw row, including one the client then drops, so the
// next page is not hidden behind a filtered draft.
function rawCursor(rows: Record<string, unknown>[], pageSize: number, stampKey: string): { stamp: string; id: string } | null {
  if (rows.length < pageSize) return null;
  const last = rows[rows.length - 1];
  const id = typeof last?.id === 'string' ? last.id : '';
  const stamp = typeof last?.[stampKey] === 'string' ? last[stampKey] : '';
  if (!id || !stamp) return null;
  return { stamp, id };
}

function caseloadStamp(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value)) return value;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? value : new Date(parsed).toISOString();
}

function client() {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('The secure mobile backend is not configured.');
  return supabase;
}

function rowsOf(data: unknown): Record<string, unknown>[] {
  const items: readonly unknown[] = Array.isArray(data) ? data : [];
  const rows: Record<string, unknown>[] = [];
  for (const item of items) if (item && typeof item === 'object') rows.push(item as Record<string, unknown>);
  return rows;
}

function stewardReadError(message: string, result: { error: unknown; status?: unknown }): Error {
  const error = new Error(message, { cause: result.error });
  return typeof result.status === 'number' ? Object.assign(error, { status: result.status }) : error;
}

export async function loadStewardCaseload(
  userID: string,
  cursor: StewardCaseloadCursor | null = null,
): Promise<StewardListPage<StewardCaseloadCase, StewardCaseloadCursor>> {
  if (!userID) return { rows: [], total: 0, nextCursor: null };
  const supabase = client();
  let query = supabase
    .from('member_cases')
    .select('id,reference,title,case_type,step,status,updated_at', cursor ? undefined : { count: 'exact' })
    .eq('steward_user_id', userID)
    .neq('user_id', userID);
  if (cursor) {
    const stamp = caseloadStamp(cursor.updatedAt);
    query = query.or(`updated_at.lt.${stamp},and(updated_at.eq.${stamp},id.lt.${cursor.id})`);
  }
  const result = await query
    .order('updated_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(CASELOAD_PAGE);
  if (result.error) throw stewardReadError('Your caseload did not load. Try again.', result);
  const raw = rowsOf(result.data);
  const position = rawCursor(raw, CASELOAD_PAGE, 'updated_at');
  return {
    rows: raw.map((row) => {
      const title = String(row.title ?? '').trim();
      const caseType = String(row.case_type ?? '').trim();
      const step = String(row.step ?? '').trim();
      const fallback = [caseType, step].filter(Boolean).join(' · ');
      return {
        id: String(row.id),
        reference: String(row.reference ?? ''),
        title: title || fallback || 'Issue',
        ...(title ? {} : { neutralTitle: true, caseType, step }),
        status: String(row.status ?? ''),
      };
    }),
    total: cursor ? null : finiteCount(result.count) ?? (raw.length === 0 ? 0 : null),
    nextCursor: position ? { updatedAt: position.stamp, id: position.id } : null,
  };
}

export async function loadStewardRequests(
  cursor: StewardRequestCursor | null = null,
): Promise<StewardListPage<StewardRequestRow, StewardRequestCursor>> {
  const supabase = client();
  const result = await supabase.rpc('list_steward_requests', {
    p_status: 'all',
    p_search: null,
    p_sort: 'newest',
    p_after_created: cursor?.createdAt ?? null,
    p_after_id: cursor?.id ?? null,
    p_limit: REQUEST_PAGE,
  });
  if (result.error) throw stewardReadError('Worker requests did not load. Try again.', result);
  const rows = rowsOf(result.data);
  const lessonIDs = [...new Set(rows.map((row) => String(row.lesson_id ?? '')).filter(Boolean))];
  const labels = new Map<string, string>();
  if (lessonIDs.length > 0) {
    const lessons = await supabase.from('member_rights_lessons').select('id,label').in('id', lessonIDs);
    if (!lessons.error) {
      for (const lesson of rowsOf(lessons.data)) labels.set(String(lesson.id), String(lesson.label ?? ''));
    }
  }
  const position = rawCursor(rows, REQUEST_PAGE, 'created_at');
  // #16003: the table does not say who holds a request; this call names the
  // caller's own, with the conversation each request already has. Until the
  // migration is applied it is missing (PGRST202, 42883), and after a failed
  // read nothing is known: both leave the message box away.
  const acknowledged = rows.flatMap((row) => row.status === 'acknowledged' && typeof row.id === 'string' && row.id.trim() ? [row.id] : []);
  const held = new Map<string, string | null>();
  if (acknowledged.length) {
    try {
      // Bounded: the list is never held back for this answer.
      const result: { data: unknown; error: unknown } = await withReadDeadline(Promise.resolve(supabase.rpc('list_steward_requests_i_hold', { p_request_ids: acknowledged })), 5_000);
      const answered: unknown = result.error ? null : result.data;
      if (Array.isArray(answered)) {
        for (const entry of answered as unknown[]) {
          const row = entry as { request_id?: unknown; conversation_id?: unknown } | null;
          const id = row?.request_id;
          const chat = row?.conversation_id;
          if (typeof id !== 'string' || !acknowledged.includes(id) || held.has(id)
            || (chat !== null && (typeof chat !== 'string' || !/^[a-zA-Z0-9-]+$/u.test(chat)))) {
            held.clear();
            break;
          }
          held.set(id, chat);
        }
      }
    } catch {
      // Keep the primary page, never a partial or stale capability.
      held.clear();
    }
  }
  return {
    rows: rows.map((row) => {
      const lessonID = String(row.lesson_id ?? '');
      const id = String(row.id);
      return {
        id,
        userId: typeof row.user_id === 'string' ? row.user_id : null,
        memberName: String(row.member_name || 'Worker'),
        topic: labels.get(lessonID) || '',
        status: String(row.status ?? ''),
        createdAt: typeof row.created_at === 'string' ? row.created_at : null,
        ...(Object.hasOwn(row, 'emergency_checklist_id') ? {
          alertId: typeof row.emergency_checklist_id === 'string' && row.emergency_checklist_id ? row.emergency_checklist_id : null,
          alertOpen: row.alert_open === true,
        } : {}),
        ...(row.status === 'acknowledged' && typeof row.id === 'string' && held.has(id) ? { heldByMe: true, conversationId: held.get(id) ?? null } : {}),
      };
    }),
    total: listedTotal(rows, cursor),
    nextCursor: position ? { createdAt: position.stamp, id: position.id } : null,
  };
}

const requestReceiptID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The conversation in the server's proof that this very message is stored, or null without that proof. */
function requestMessageReceipt(data: unknown, requestID: string, operationID: string): { conversationId: string | null } | null {
  if (!data || typeof data !== 'object' || Array.isArray(data) || ('practice' in data && Boolean(data.practice)) || !('messageId' in data) || !('conversationId' in data)) return null;
  // An answer that names another request or key belongs to another send.
  if (('requestId' in data && data.requestId !== requestID) || ('operationId' in data && data.operationId !== operationID)) return null;
  // A repeat can confirm the original message from the ledger after deletion.
  // Only then is the conversation explicitly null, never missing.
  if (typeof data.messageId !== 'string' || !requestReceiptID.test(data.messageId)) return null;
  if (data.conversationId === null) return { conversationId: null };
  return typeof data.conversationId === 'string' && requestReceiptID.test(data.conversationId) ? { conversationId: data.conversationId } : null;
}

class RequestMessageTimeout extends Error {}
class RequestMessageNotStarted extends Error {}

/** #16003: the first message to the member of an open request the caller holds. The same operation id stores one message. Answers with its conversation, or null when that is gone. */
export async function sendStewardRequestMessage(writer: MobileSessionWriter, requestID: string, body: string, operationID: string): Promise<string | null> {
  // A sign-in that changed stops the send here, before anything left the phone.
  const client = await writer.client().catch(() => { throw new RequestMessageNotStarted(); });
  const { data, error, status }: { data: unknown; error: { code?: string; message?: string } | null; status?: number } = await client.rpc('send_steward_request_message', { p_request_id: requestID, p_body: body.trim(), p_operation_id: operationID });
  // Only this database answer proves the transaction timed out and rolled back.
  // A gateway can return the same code after a successful write.
  if (status === 500 && data === null && error?.code === '57014' && error.message === 'canceling statement due to statement timeout') {
    throw new RequestMessageTimeout();
  }
  if (status != null && (!Number.isInteger(status) || status < 200 || status >= 500)) {
    throw new Error('steward-request-message-unconfirmed');
  }
  if (error) {
    if (data != null || (status != null && status < 400)) throw new Error('steward-request-message-unconfirmed');
    throw error;
  }
  // A database call that ran answers 200. "Accepted" and "no content" say nothing about the message.
  const receipt = status == null || status === 200 ? requestMessageReceipt(data, requestID, operationID) : null;
  if (!receipt) throw new Error('steward-request-message-unconfirmed');
  return receipt.conversationId;
}

/** Why it did not go out. Only an answer from the server proves that nothing was
 * stored; a gateway's 5xx can come back after the message landed. */
export function stewardRequestMessageOutcome(error: unknown): 'refused' | 'failed' | 'unconfirmed' | 'timeout' {
  if (error instanceof RequestMessageTimeout) return 'timeout';
  if (error instanceof RequestMessageNotStarted) return 'failed';
  const code = errorField(error, 'code');
  if (code === '42501' && errorField(error, 'details') === 'steward_request_message_unavailable') return 'refused';
  return typeof code === 'string' && /^(?:2[23][\dA-Z]{3}|42501|42883|P000[1-4]|PT4\d{2}|PGRST(?:20[2-4]|30[0-3]))$/.test(code) ? 'failed' : 'unconfirmed';
}

export async function triageStewardRequest(writer: MobileSessionWriter, requestID: string, action: 'acknowledge' | 'close'): Promise<void> {
  const supabase = (await writer.client());
  const result = await supabase.rpc('triage_steward_request', { p_request_id: requestID, p_action: action });
  if (result.error) throw new Error(action === 'acknowledge' ? 'That request was not acknowledged. Try again.' : 'That request was not closed. Try again.');
}

/** Where one request stands now, read by itself so its place in the paged list does not matter; null when it is not this Steward's to see. */
export async function loadStewardRequestStatus(requestID: string): Promise<string | null> {
  const result = await client().from('member_steward_requests').select('status').eq('id', requestID).maybeSingle();
  if (result.error) throw stewardReadError('Worker requests did not load. Try again.', result);
  const row: Record<string, unknown> | null = result.data;
  const status = row?.['status'];
  return typeof status === 'string' ? status : null;
}

// A scoped key (#9300) names one registry row exactly; the unscoped key is the
// name a form from a server without template scopes finds.
function templateVersionKey(key: string, version: number | null, scope: string | null = null): string {
  return JSON.stringify(scope === null ? [key, version] : [key, version, scope]);
}

// A quoted PostgREST filter value, so a key can hold any character.
function postgrestValue(value: string): string {
  return `"${value.replace(/[\\"]/g, '\\$&')}"`;
}

// #11607: the list names each form by its template version's own registry
// labels (label_en, label_es), as the member's Forms screen does, instead of a
// name derived from the key. One read per page, for exactly the key and
// version pairs on it, so a key with many retained versions cannot push a
// filed version past the API's row limit. Names only: a failed read keeps the
// derived name and never hides a filing.
async function registryTemplateNames(
  supabase: ReturnType<typeof client>,
  rows: Record<string, unknown>[],
): Promise<Map<string, RegistryTemplateName>> {
  const names = new Map<string, RegistryTemplateName>();
  const pairs = new Map<string, [string, number]>();
  for (const row of rows) {
    const key = String(row.template_key ?? '');
    const raw = row.template_version;
    const version = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (key && Number.isInteger(version)) pairs.set(templateVersionKey(key, version), [key, version]);
  }
  if (pairs.size === 0) return names;
  try {
    const filter = [...pairs.values()].map(([key, version]) => `and(key.eq.${postgrestValue(key)},version.eq.${version})`).join(',');
    const result = await supabase.from('form_template_registry').select('key,version,label_en,label_es,is_platform_seed,organization_id').or(filter);
    if (result.error) return names;
    for (const row of rowsOf(result.data)) {
      const key = String(row.key ?? '');
      const version = typeof row.version === 'number' ? row.version : null;
      const english = typeof row.label_en === 'string' ? row.label_en.trim() : '';
      if (!english || !pairs.has(templateVersionKey(key, version))) continue;
      const spanish = typeof row.label_es === 'string' ? row.label_es.trim() : '';
      const name = registryTemplateName(english, spanish, key, row.is_platform_seed === true);
      const scope = registryTemplateScope(row);
      if (scope) names.set(templateVersionKey(key, version, scope), name);
      if (!names.has(templateVersionKey(key, version))) names.set(templateVersionKey(key, version), name);
    }
  } catch {
    return names;
  }
  return names;
}

export async function loadStewardFormsForReview(
  cursor: StewardFormCursor | null = null,
): Promise<StewardListPage<StewardFormReviewRow, StewardFormCursor>> {
  const supabase = client();
  const result = await supabase.rpc('list_steward_forms', {
    p_status: 'all',
    p_search: null,
    p_sort: 'oldest',
    p_after_submitted: cursor?.submittedAt ?? null,
    p_after_id: cursor?.id ?? null,
    p_limit: FORM_PAGE,
  });
  if (result.error) throw stewardReadError('Forms waiting for review did not load. Try again.', result);
  const rows = rowsOf(result.data);
  // Scope metadata follows only the IDs admitted by the existing paged inbox.
  // Its failure cannot hide an already-visible filing.
  const scopeResult = rows.length ? await supabase.from('member_forms').select('id,settings_scope').in('id', rows.map((row) => String(row.id))) : null;
  const scopes = new Map(rowsOf(scopeResult?.data).map((row) => [String(row.id), row.settings_scope]));
  const names = await registryTemplateNames(supabase, rows);
  const position = rawCursor(rows, FORM_PAGE, 'submitted_at');
  return {
    rows: rows.flatMap((row) => {
      const projected = projectStewardFormRow(row);
      if (!projected) return [];
      const scope = scopes.get(projected.id);
      const unitName = scope && typeof scope === 'object' && 'unitName' in scope && typeof scope.unitName === 'string' ? scope.unitName : null;
      const chapterId = scope && typeof scope === 'object' && 'chapterId' in scope && typeof scope.chapterId === 'string' ? scope.chapterId : null;
      const unitId = scope && typeof scope === 'object' && 'unitId' in scope && typeof scope.unitId === 'string' ? scope.unitId : null;
      const review: StewardFormReviewRow = {
        id: projected.id,
        memberName: projected.memberName,
        userID: projected.userID,
        templateKey: projected.templateKey,
        ...(names.get(templateVersionKey(projected.templateKey, projected.templateVersion, projected.templateScope ?? null)) ?? { templateLabel: projected.templateLabel }),
        templateVersion: projected.templateVersion,
        ...(projected.templateScope ? { templateScope: projected.templateScope } : {}),
        submittedAt: projected.submittedAt,
        status: projected.status,
        answers: projected.answers,
        protectedAnswers: projected.protectedAnswers,
        answersHidden: projected.answersHidden,
        ...(scopes.has(projected.id) ? { unitName } : {}),
        ...(chapterId ? { group: { chapterId, unitId } } : {}),
      };
      return [review];
    }),
    total: listedTotal(rows, cursor),
    nextCursor: position ? { submittedAt: position.stamp, id: position.id } : null,
  };
}

// approve_form refused because the filing changed after the steward's read
// (PT409 form_changed_since_review): a return and resubmission, or a co-signer
// joining or withdrawing. Nothing was approved.
export class StewardFormChangedError extends Error {
  constructor() {
    super('form-changed-since-review');
    this.name = 'StewardFormChangedError';
  }
}

// return_form refused because the member already has a draft or a returned
// copy of this form open (23505; the one-active-form-per-template rule).
// Nothing was returned. The website names this refusal; the phone must too
// (#9158: on both phones the return failed with a generic message).
export class StewardFormReturnBlockedError extends Error {
  constructor() {
    super('form-return-blocked-by-open-draft');
    this.name = 'StewardFormReturnBlockedError';
  }
}

function stewardFormRefusal(error: { message?: string } | null | undefined): string {
  if (error?.message === 'form does not have a current filer signature') {
    return 'The worker signature is missing, so this form cannot be approved.';
  }
  return 'That form was not updated. Try again.';
}

// An approval names what the steward was shown (#8728, as the website does
// since #8707); approve_form compares it under the form lock. The phone never
// approves without it: with nothing to compare the server approves whatever is
// stored.
export async function reviewStewardForm(
  writer: MobileSessionWriter, formID: string,
  action: 'start' | 'approve' | 'return',
  note: string,
  shown: StewardFormApprovalExpectation | null = null,
): Promise<void> {
  const trimmed = note.trim();
  if (action === 'return' && !trimmed) throw new Error('A return needs a note.');
  if (action === 'approve' && !shown) throw new Error('That form was not updated. Try again.');
  const supabase = (await writer.client());
  let result: { error: { code: string; details: string; message?: string } | null; status: number };
  if (action === 'start') result = await supabase.rpc('steward_start_review', { p_form_id: formID });
  else if (action === 'return') {
    result = await supabase.rpc('return_form', { p_form_id: formID, p_note: trimmed });
    if (result.error?.code === '23505') throw new StewardFormReturnBlockedError();
  } else {
    const common = { p_form_id: formID, p_note: trimmed || null };
    // Sent once, with what the steward was shown (#8960): a resend without it
    // approved content nobody reviewed. approve_form takes it since 20261113123000.
    result = await supabase.rpc('approve_form', { ...common, p_expected: shown });
    if (result.error?.code === 'PT409' && result.error.details === 'form_changed_since_review') throw new StewardFormChangedError();
  }
  if (result.error) throw new Error(stewardFormRefusal(result.error));
}

export async function loadStewardBroadcasts(
  cursor: StewardBroadcastCursor | null = null,
): Promise<StewardListPage<StewardBroadcastRow, StewardBroadcastCursor>> {
  const supabase = client();
  const result = await supabase.rpc('list_steward_broadcasts', {
    p_filter: 'all',
    p_search: null,
    p_after_published: cursor?.publishedAt ?? null,
    p_after_id: cursor?.id ?? null,
    p_limit: BROADCAST_PAGE,
  });
  if (result.error) throw stewardReadError('Broadcasts did not load. Try again.', result);
  const rows = rowsOf(result.data);
  const position = rawCursor(rows, BROADCAST_PAGE, 'published_at');
  return {
    rows: rows.map((row) => ({
      id: String(row.id),
      title: String(row.title ?? ''),
      publishedAt: typeof row.published_at === 'string' ? row.published_at : null,
      retracted: Boolean(row.retracted_at),
    })),
    total: listedTotal(rows, cursor),
    nextCursor: position ? { publishedAt: position.stamp, id: position.id } : null,
  };
}

type NoticeAccess = { chapterId: string; role: string | null; canPostOrganization: boolean };
export type NoticeChoices = Awaited<ReturnType<typeof loadNoticeAudiences>>;

function noticeContext(access: NoticeAccess, includeGroups: boolean) {
  return { ...access, includeGroups, nameReadings: noticeNameReadings };
}

export async function loadStewardNoticeAudiences(chapterId: string, role: string | null, canPostOrganization = false): Promise<NoticeChoices> {
  return withReadDeadline(loadNoticeAudiences(client(), noticeContext({ chapterId, role, canPostOrganization }, true)));
}

// The notice's own language, stored as the broadcast's locale: readers see the
// In English label from it, as with the website's notice desk (#9117).
export type NoticeLocale = 'en' | 'es';

// A key for one notice draft (#9220): the composer starts it on the draft's
// first try and every later attempt, a locked "Send again" after an uncertain
// failure included, carries it however long the person waits, so the server
// answers a repeat with the notice the lost try published. A send with no key
// gets one of its own for that call.
export async function newNoticeOperationKey(): Promise<string> {
  return (await import('expo-crypto')).randomUUID();
}

// #14696: why a notice sent with a decision guide was refused (the lines
// live in lib/decisionGuideChecks.ts with the guide's other checks).
function errorField(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || !(key in value)) return null;
  const fields: Record<string, unknown> = { ...value };
  return fields[key];
}

function guideSendFailure(error: unknown): string | null {
  const code = errorField(error, 'code');
  const message = errorField(errorField(error, 'cause'), 'message');
  // 22023 is also the writer's audience refusal; only its guide refusal is named here.
  if (code === 'decision_guide_invalid' || (code === '22023' && typeof message === 'string' && message.includes('decision guide'))) return GUIDE_SEND_INVALID;
  if (code === '55000') return GUIDE_SEND_NOT_ATTACHED;
  if (code === 'PGRST202' || code === '42883' || errorField(error, 'status') === 404) return GUIDE_SEND_UNAVAILABLE;
  return null;
}

export async function sendChapterBroadcast(writer: MobileSessionWriter, title: string, body: string, audience: NoticeAudience | undefined, locale: NoticeLocale, operationKey?: string,
  access?: NoticeAccess & { isCurrent: () => boolean },
  decisionGuide: DecisionGuide | null = null,
): Promise<'already-posted' | void> {
  const trimmedTitle = title.trim();
  const trimmedBody = body.trim();
  if (!trimmedTitle || !trimmedBody) throw new Error('A broadcast needs a title and a message.');
  const supabase = (await writer.client());
  try {
    // The phone has no globalThis.crypto, so a send without a draft gets its key here.
    const key = operationKey ?? await newNoticeOperationKey();
    // Ledger 619: React Native's fetch has no timeout on Android, so a publish
    // that never answers would keep the composer busy until the app restarts.
    // At the shared deadline it fails with no server answer, like a lost
    // reply: the composer holds the notice unconfirmed and Send again carries
    // the same key, so a publish that did land is not posted twice.
    const language = isShippedLanguage(locale) ? locale : DEFAULT_LANGUAGE;
    // A lookup timeout is known not to have sent anything. Keep it separate
    // from the publish deadline: a late read can never start a write.
    let target = audience;
    if (access) {
      if (!audience || !access.isCurrent()) throw Object.assign(new Error('Missing audience'), { code: NOTICE_AUDIENCE_UNAVAILABLE });
      let choices: NoticeChoices;
      try {
        choices = await withReadDeadline(loadNoticeAudiences(supabase, noticeContext(access, audience.kind === 'group')));
      } catch (cause) {
        throw Object.assign(new Error('Audience lookup failed'), {
          code: NOTICE_AUDIENCE_UNAVAILABLE, lookupFailed: true, accessMissing: errorField(cause, 'accessMissing') === true, cause,
        });
      }
      target = choices.find(choice => sameAudienceChoice(choice, audience));
      if (!target || !access.isCurrent()) {
        throw Object.assign(new Error('Audience changed'), { code: NOTICE_AUDIENCE_UNAVAILABLE, accessMissing: choices.postingAccess === false });
      }
    } else if (audience?.kind === 'group' || audience?.kind === 'organization') {
      throw Object.assign(new Error('Missing posting role'), { code: NOTICE_AUDIENCE_UNAVAILABLE });
    }
    await withReadDeadline(publishNoticeAudience(supabase, trimmedTitle, trimmedBody, language, target, key, decisionGuide));
  } catch (error) {
    if (typeof error === 'object' && error !== null && Reflect.get(error, 'keyReused') === true) return 'already-posted';
    if (error instanceof Error && 'code' in error && error.code === NOTICE_AUDIENCE_UNAVAILABLE) {
      throw Object.assign(new Error('Your notice audience is unavailable. Reload audiences before sending.'), { code: NOTICE_AUDIENCE_UNAVAILABLE,
        lookupFailed: errorField(error, 'lookupFailed') === true, accessMissing: errorField(error, 'accessMissing') === true, cause: error });
    }
    // A code means the server answered and refused; with none, the notice may
    // have been published before the answer was lost (#9099 part 2).
    const code: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : null;
    const status: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'status') : null;
    // withoutKey: the database had no keyed publisher yet, so this try went
    // without the operation key and a retry of it is not deduplicated (#9220).
    const withoutKey = typeof error === 'object' && error !== null && Reflect.get(error, 'withoutKey') === true;
    // A guide refusal is an answer from the server (or from the shared check
    // before any send), so the draft and guide stay and nothing was posted.
    const guideFailure = decisionGuide ? guideSendFailure(error) : null;
    if (guideFailure) throw Object.assign(new Error(guideFailure), { serverAnswered: true, withoutKey, cause: error });
    throw Object.assign(new Error('The broadcast was not sent. Try again.'), {
      serverAnswered: (typeof code === 'string' && code !== '') || (typeof status === 'number' && status >= 400 && status < 500),
      withoutKey, cause: error,
    });
  }
}

// BUG-UNIONGROUND-NATIVE-OFFICERS-CANNOT-INVITE-SCHEDULE-OR-DRAFT-ON-THE-PHONE-20261118
// (#9099, part 2 of 4): the Chapter notices screen shares the web desk's
// management list and receipt permissions.
export type SentNotice = {
  id: string;
  title: string;
  body: string;
  locale: 'en' | 'es';
  chapterId: string | null;
  publishedAt: string | null;
  retracted: boolean;
  readCount: number | null;
  audienceCount: number | null;
  // #15717: the notice is listed although its counts could not be read.
  countsFailed?: boolean;
  // #15889: the group the notice went to, once the database sends it.
  audienceName?: string;
  authoredByCaller?: boolean | null;
};

const SENT_NOTICE_PAGE = 20;

function noticeCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

type RpcResult = { data: unknown; error: unknown; status?: number };

function noticeRows(data: unknown): Record<string, unknown>[] {
  if (typeof data !== 'object' || data === null) return [];
  const notices: unknown = Reflect.get(data, 'notices');
  if (!Array.isArray(notices)) return [];
  const list: readonly unknown[] = notices;
  const rows: Record<string, unknown>[] = [];
  for (const item of list) if (typeof item === 'object' && item !== null) rows.push(item as Record<string, unknown>);
  return rows;
}

function noticeText(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  return typeof value === 'string' ? value : null;
}

export async function loadMySentNotices(
  archived: boolean,
  before: SentNotice | null = null,
  options?: { onRefusal?: (error: unknown) => void },
): Promise<{ notices: SentNotice[]; hasMore: boolean }> {
  // Observe the underlying promise before the read deadline so a late
  // 401/403/42501 refusal still clears held notices after a timeout.
  const raw = Promise.resolve(client().rpc('list_manageable_member_broadcasts', {
    p_archived: archived,
    p_limit: SENT_NOTICE_PAGE,
    p_before_published: before?.publishedAt ?? null,
    p_before_id: before?.id ?? null,
  })).then((result: RpcResult) => {
    if (result.error) {
      const enriched = result.status === undefined ? result.error : attachBusinessRpcProvenance(result.error, result.status);
      if (isReadRefusal(enriched)) options?.onRefusal?.(enriched);
      throw enriched;
    }
    return result;
  }, (error: unknown) => {
    if (isReadRefusal(error)) options?.onRefusal?.(error);
    throw error;
  });
  const result = await withReadDeadline(raw);
  const notices: SentNotice[] = [];
  for (const row of noticeRows(result.data)) {
    const id = noticeText(row, 'id');
    const title = noticeText(row, 'title');
    if (id === null || title === null) continue;
    const audienceName = noticeText(row, 'audienceName')?.trim();
    const authoredByCaller = typeof row.authoredByCaller === 'boolean' ? row.authoredByCaller : null;
    notices.push({
      id,
      title,
      body: noticeText(row, 'body') ?? '',
      locale: noticeText(row, 'locale') === 'es' ? 'es' : 'en',
      chapterId: noticeText(row, 'chapterId'),
      publishedAt: noticeText(row, 'publishedAt'),
      retracted: Boolean(row.retractedAt),
      readCount: noticeCount(row.readCount),
      audienceCount: noticeCount(row.audienceCount),
      ...(row.countsFailed === true ? { countsFailed: true } : {}),
      ...(audienceName ? { audienceName } : {}),
      ...(authoredByCaller === null ? {} : { authoredByCaller }),
    });
  }
  const hasMore = typeof result.data === 'object' && result.data !== null && Reflect.get(result.data, 'hasMore') === true;
  return { notices, hasMore };
}

export async function changeSentNoticeArchive(
  writer: MobileSessionWriter,
  id: string,
  restore: boolean,
  options?: { onRefusal?: (error: unknown) => void },
): Promise<void> {
  // Observe the underlying promise before the read deadline so a late
  // 401/403/42501 refusal still clears held notices after a timeout (#14474).
  const raw = writer.client()
    .then((supabase) => supabase.rpc(restore ? 'restore_member_broadcast' : 'retract_member_broadcast', { p_broadcast_id: id }))
    .then((result: RpcResult) => {
      if (result.error) {
        const enriched = result.status === undefined ? result.error : attachBusinessRpcProvenance(result.error, result.status);
        if (isReadRefusal(enriched)) options?.onRefusal?.(enriched);
        throw enriched;
      }
      return result;
    }, (error: unknown) => {
      if (isReadRefusal(error)) options?.onRefusal?.(error);
      throw error;
    });
  await withReadDeadline(raw);
}
