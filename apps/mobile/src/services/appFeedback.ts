import { withReadDeadline } from '../lib/readDeadline';
import { bundledLegalReleaseFiles } from '../../../../src/lib/legalReleaseBundle.js';
import { appFeedbackPublished } from '../../../../src/features/appFeedback/appFeedbackPublication.js';
import { attachBusinessRpcProvenance, businessRpc, businessRpcProvenance } from './businessWriters';
import { destinationFromAnswer, destinationFromError } from '../../../../src/features/appFeedback/feedbackDestination.js';
import { postFeedback } from '../../../../src/features/appFeedback/feedbackTransport.js';
import type { MobileSessionWriter, MobileStaffRole } from './supabase';

// #13905 area 2: the phone's side of feedback to Union Ground's developers.
// The server (migrations 20261211093000, 20261214121500, 20261218221000)
// decides everything: whether app feedback is released, which role and union
// the person may send under, and the name and email that go only with reply
// consent. While its release switch is off it answers `released: false`, and
// the phone shows nothing.

export type AppFeedbackRole = 'member' | MobileStaffRole;

export async function feedbackDestination(writer: MobileSessionWriter) {
  let answer: unknown;
  try {
    answer = await withReadDeadline(businessRpc(writer, 'get_app_feedback_destination'));
  } catch (error) {
    return destinationFromError(error);
  }
  return destinationFromAnswer(answer);
}

// Started with this module but never allowed to fail it: every tab layout
// imports this file, and a host without native constants (a screen test)
// simply has no portal, so publication is unverified and nothing is sent.
const portal: Promise<string | null> = import('../lib/config').then(
  (config) => config.mobileConfig.portalBaseUrl,
  () => null, // swallow-ok: no configuration means no publication proof and no dispatch.
);
async function portalOrigin(): Promise<string> {
  const origin = await portal;
  if (origin === null) throw new Error('App feedback has no portal configuration');
  return origin;
}

async function feedbackRpc(writer: MobileSessionWriter, action: string, args: Record<string, unknown>,
  isCurrent = () => true, onDispatch = () => {}) {
  let pending = true;
  try {
    const result = await withReadDeadline(postFeedback(writer, action, args, bundledLegalReleaseFiles(),
      await portalOrigin(), () => pending && isCurrent(), onDispatch));
    if (result.error) throw attachBusinessRpcProvenance(result.error, result.status);
    return result.data;
  } finally {
    pending = false;
  }
}

async function published(): Promise<boolean> {
  try {
    return await withReadDeadline(appFeedbackPublished(bundledLegalReleaseFiles(), await portalOrigin()));
  } catch { // swallow-ok: unverified publication hides the route and refuses the send before dispatch.
    return false;
  }
}

/** The organization, chapter and role the feedback is sent under. */
export type AppFeedbackScope = { key: string; login: string; organizationID: string; chapterID: string | null; role: AppFeedbackRole };

/** What the server says goes with the words, read before sending. */
export type AppFeedbackContext = { role: string; union: string; replyName: string | null; replyEmail: string | null;
  /** From the demo (area 5): never a name or an email, whatever the switch says. */
  demo: boolean;
  /** The demo's limits as the server states them, shown before sending; null outside the demo. */
  limit: AppFeedbackDemoLimit | null };

/** Per demo session and across the demo, in a rolling window. `retryAt` is when a slot frees, null while a send is allowed. */
export type AppFeedbackDemoLimit = { perSession: number; allSessions: number; hours: number; retryAt: string | null };

// A full timestamp with its zone, as the server writes one; a bare date is not a moment.
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/u;
const instantText = (value: unknown): string | null => typeof value === 'string' && STAMP.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
const count = (value: unknown): number | null => Number.isInteger(value) && (value as number) > 0 ? value as number : null;

function demoLimit(value: unknown): AppFeedbackDemoLimit | null {
  const raw = value as Record<string, unknown> | null;
  const perSession = count(raw?.perSession);
  const allSessions = count(raw?.allSessions);
  const hours = count(raw?.hours);
  const retryAt = raw?.retryAt === null ? null : instantText(raw?.retryAt);
  if (!raw || !perSession || !allSessions || !hours || (raw.retryAt !== null && !retryAt)) return null;
  return { perSession, allSessions, hours, retryAt };
}

export type AppFeedbackContextRead = { released: false } | { released: true; context: AppFeedbackContext };

/** The number of characters as the server counts them (code points, not UTF-16 units; #14957). */
export function characterCount(value: string): number {
  return Array.from(value).length;
}

function text(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim() !== '' && characterCount(value) <= max ? value : null;
}

export async function readAppFeedbackContext(writer: MobileSessionWriter, scope: AppFeedbackScope): Promise<AppFeedbackContextRead> {
  if (!await published()) return { released: false };
  const data = await feedbackRpc(writer, 'get_my_app_feedback_context', {
    p_organization_id: scope.organizationID, p_chapter_id: scope.chapterID, p_role: scope.role,
  }) as { released?: unknown; context?: Record<string, unknown> } | null;
  if (data?.released === false) return { released: false };
  const context = data?.released === true ? data.context : null;
  const role = text(context?.role, 40);
  const union = text(context?.union, 200);
  if (!context || role !== scope.role || !union) throw new Error('Invalid app feedback context');
  const demo = context.demo === true;
  // The demo states its limits before sending; without them the form is not offered.
  const limit = demo ? demoLimit(context.limit) : null;
  if (demo && !limit) throw new Error('Invalid app feedback demo limits');
  return { released: true, context: { role, union, demo, limit,
    replyName: demo ? null : text(context.replyName, 200), replyEmail: demo ? null : text(context.replyEmail, 320) } };
}

/** The words go with these, as the form shows them before sending. */
export type AppFeedbackDetails = { screen: string; platform: 'ios' | 'android'; appVersion: string; device: string; system: string; language: 'en' | 'es' };

export const APP_FEEDBACK_MAX_LENGTH = 4000;
/** A phone has no browser; the field says what sent it. */
export const APP_FEEDBACK_PHONE_BROWSER = 'Union Ground app';

export type AppFeedbackSendOutcome =
  | { kind: 'sent' }
  /** The server refused it and nothing was kept: not released, or the session no longer qualifies. */
  | { kind: 'refused' }
  /** The account has no name or email to reply to. */
  | { kind: 'noContact' }
  /** The server refused the words or details as sent. */
  | { kind: 'invalid' }
  /** The key already holds feedback with other details: a send with this key was kept before. */
  | { kind: 'keyTaken' }
  /** The demo's sending limit (SQLSTATE 54000, area 5); nothing was kept. `retryAt` is when a slot frees. */
  | { kind: 'limited'; retryAt: string | null }
  /** No answer came back: it may have been kept. Sending again with the same key cannot keep it twice. */
  | { kind: 'unconfirmed' };

export async function sendAppFeedback(writer: MobileSessionWriter, input: {
  body: string; details: AppFeedbackDetails; scope: AppFeedbackScope; replyAllowed: boolean; clientKey: string;
}, isCurrent: () => boolean, onDispatch: () => void = () => {}): Promise<AppFeedbackSendOutcome> {
  if (!await published() || !isCurrent()) return { kind: 'refused' };
  try {
    const data = await feedbackRpc(writer, 'send_app_feedback', {
      p_body: input.body, p_screen: input.details.screen, p_platform: input.details.platform,
      p_app_version: input.details.appVersion, p_device: input.details.device, p_system: input.details.system,
      p_browser: APP_FEEDBACK_PHONE_BROWSER, p_language: input.details.language,
      p_organization_id: input.scope.organizationID, p_chapter_id: input.scope.chapterID, p_role: input.scope.role,
      p_reply_allowed: input.replyAllowed, p_client_key: input.clientKey,
    }, isCurrent, onDispatch) as { id?: unknown } | null;
    return typeof data?.id === 'string' && data.id ? { kind: 'sent' } : { kind: 'unconfirmed' };
  } catch (error) {
    // Only PostgREST's own refusal means the call rolled back; anything else
    // (no answer, a gateway's page) may follow a kept row.
    if (!businessRpcProvenance(error)?.postgrestShape) return { kind: 'unconfirmed' };
    const { code, message } = error as { code: string; message: string };
    if (code === '42501') return { kind: 'refused' };
    if (code === '22023' && message === 'account reply contact is unavailable') return { kind: 'noContact' };
    if (code === '22023' && message === 'feedback key belongs to a different request') return { kind: 'keyTaken' };
    if (code === '22023') return { kind: 'invalid' };
    if (code === '54000') return { kind: 'limited', retryAt: instantText((error as { details?: unknown }).details) };
    return { kind: 'unconfirmed' };
  }
}

export type MyAppFeedback = { id: string; body: string; read: boolean };
export type MyAppFeedbackRead = { released: false } | { released: true; rows: MyAppFeedback[]; hasOlder: boolean };

/** The person's own feedback, newest first (at most 50), and whether each was read. */
export async function readMyAppFeedback(writer: MobileSessionWriter): Promise<MyAppFeedbackRead> {
  if (!await published()) return { released: false };
  const data = await feedbackRpc(writer, 'get_my_app_feedback', {
    p_before_created_at: null, p_before_id: null, p_client_key: null,
  }) as { released?: unknown; rows?: unknown; hasOlder?: unknown } | null;
  if (data?.released === false) return { released: false };
  if (data?.released !== true || !Array.isArray(data.rows) || data.rows.length > 50 || typeof data.hasOlder !== 'boolean') {
    throw new Error('Invalid app feedback list');
  }
  const rows = data.rows.map((raw: unknown): MyAppFeedback => {
    const row = raw as { id?: unknown; body?: unknown; readAt?: unknown } | null;
    const id = text(row?.id, 64);
    const body = text(row?.body, APP_FEEDBACK_MAX_LENGTH);
    if (!id || !body || (row?.readAt !== null && typeof row?.readAt !== 'string')) throw new Error('Invalid app feedback row');
    return { id, body, read: typeof row.readAt === 'string' };
  });
  return { released: true, rows, hasOlder: data.hasOlder };
}
