// BUG-UG-NATIVE-OFFICERS-CANNOT-INVITE-SCHEDULE-OR-DRAFT-ON-THE-PHONE-20261118
// (#9099, part 4 of 4): a chapter administrator or president invites a member
// and follows pending invitations on the phone, through the website's own
// invitation desk calls (src/lib/adminInvitationApi.js and memberApi.js
// loadMemberInvitations): get_member_invitations for the list, and
// /api/admin-invitations (create, resend, revoke) for changes. The server
// checks the role, the chapter, the limits and the address again.
//
// The request carries the member's access token, so it goes only to the
// portal of the backend that issued it (privateFileApiOrigin: SAMPLE to
// the demo portal, Union Ground to its own), never to an address the
// public app manifest could change.
//
// A change belongs to the account that started it (the website's client takes
// the session the same way, src/lib/adminInvitationApi.js). Each writer takes
// the session the screen held when the officer pressed the button and sends
// only that session's token. Before the request leaves, the app's current
// session must still be that account; if another account signed in while the
// request waited, nothing is sent.
import type { SupabaseClient } from '@supabase/supabase-js';
import { withReadDeadline } from '../lib/readDeadline';
import { isReadRefusal } from '../lib/readRefusal';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { DEFAULT_LANGUAGE, isShippedLanguage } from '../../../../src/lib/languages.js';
import { attachBusinessRpcProvenance } from './businessWriters';
import { privateFileApiOrigin } from './privateFileAccess';
import { getSupabaseClient, type MobileSessionWriter } from './supabase';
import type { StatusTone } from '../theme/statusRamp';

// The statuses get_member_invitations returns, kept as the server sends them.
// 'unknown' is a status this app does not know: shown without a label or actions.
export type InvitationStatus = 'pending' | 'accepting' | 'accepted' | 'revoked' | 'delivery_failed' | 'expired' | 'superseded' | 'unknown';

const STATUSES: ReadonlySet<string> = new Set(['pending', 'accepting', 'accepted', 'revoked', 'delivery_failed', 'expired', 'superseded']);

// The rows the website offers Resend and Revoke on (PresidentInvitations.jsx ACTIONABLE).
const ACTIONABLE: ReadonlySet<InvitationStatus> = new Set<InvitationStatus>(['pending', 'delivery_failed', 'expired']);

/** The session that started a change: its account and its access token. */
export type InvitationSession = { access_token: string; user: { id: string } };

export type ChapterInvitation = {
  id: string;
  replacesId: string | null;
  createdAt: string | null;
  email: string;
  fullName: string;
  chapterId: string;
  chapterName: string;
  status: InvitationStatus;
  expiresAt: string | null;
  acceptedAt: string | null;
  revokedAt: string | null;
  // #15250: what kind of invitation it is ('provision', 'reactivation') and
  // the starting role it carries, as the read sends them; null when absent.
  kind: string | null;
  initialRole: string | null;
};

// grantsAccess: the caller administers the chapter. presides: the caller
// presides over it (20261220216000). Both are null when the read omits them.
export type InvitationChapter = { id: string; name: string; grantsAccess: boolean | null; presides: boolean | null; grantableRoles?: string[] };
export type InvitationRole = 'steward' | 'coordinator' | 'advisor';

export type InvitationDesk = {
  chapter: { id: string; name: string } | null;
  chapters: InvitationChapter[];
  items: ChapterInvitation[];
};

// BUG-UNIONGROUND-PRESIDENT-INVITATIONS-LIST-ADVISED-CHAPTERS-20261221 (#15250):
// since 20261218279000 the read also lists what the caller reaches as an
// Advisor, including Steward, Grievance coordinator and Advisor invitations in
// a chapter they preside over without administering it. This screen is the
// Admin's and the President's: an administered chapter keeps every row; any
// other chapter keeps only plain-member provision invitations, and, when the
// read says so, only a chapter the caller presides over. A read without the
// flags (older servers, which list no Advisor rows) is shown as before.
export function leadershipInvitationScope(desk: InvitationDesk): InvitationDesk {
  const flagged = desk.chapters.some((chapter) => typeof chapter.presides === 'boolean');
  const chapters = desk.chapters.filter((chapter) => chapter.grantsAccess === true || !flagged || chapter.presides === true);
  // Only what this scope drops is removed here; a row for a chapter the read
  // does not list is left to the leadership check, as before.
  const listed = new Map(desk.chapters.map((chapter) => [chapter.id, chapter]));
  const dropped = new Set(desk.chapters.filter((chapter) => !chapters.includes(chapter)).map((chapter) => chapter.id));
  const items = desk.items.filter((item) => {
    if (dropped.has(item.chapterId)) return false;
    if (listed.get(item.chapterId)?.grantsAccess !== false) return true;
    return item.kind === 'provision' && !item.initialRole;
  });
  const chapter = desk.chapter && !dropped.has(desk.chapter.id) ? desk.chapter : null;
  return { chapter, chapters, items };
}

// The error codes the route names (src/lib/adminInvitationApi.js KNOWN_ERRORS).
// 'unconfirmed' is the phone's own: the request left, but no answer arrived,
// or the server could not confirm the email went out.
export type InvitationErrorCode =
  | 'invalid-request' | 'not-configured' | 'not-permitted' | 'request-unavailable' | 'service-unavailable'
  | 'delivery-unavailable' | 'rate-limited' | 'email-domain-blocked' | 'session-expired' | 'unconfirmed';

const KNOWN: ReadonlySet<string> = new Set([
  'invalid-request', 'not-configured', 'not-permitted', 'request-unavailable', 'service-unavailable',
  'delivery-unavailable', 'rate-limited', 'email-domain-blocked',
]);

export class ChapterInvitationError extends Error {
  constructor(readonly code: InvitationErrorCode) {
    super(code);
    this.name = 'ChapterInvitationError';
  }
}

function requireClient(): SupabaseClient {
  const client = getSupabaseClient();
  if (!client) throw new ChapterInvitationError('not-configured');
  return client;
}

function text(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  return typeof value === 'string' ? value : null;
}

function records(value: unknown): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  if (!Array.isArray(value)) return rows;
  const list: readonly unknown[] = value;
  for (const item of list) if (item && typeof item === 'object') rows.push(item as Record<string, unknown>);
  return rows;
}

function status(value: string | null): InvitationStatus {
  return value !== null && STATUSES.has(value) ? value as InvitationStatus : 'unknown';
}

export const INVITATION_HISTORY_FIRST = 50;
export const INVITATION_HISTORY_MAX = 100;

/** The chapter's invitations, newest first, with the same limits as the web desk. */
export async function loadChapterInvitations(
  reader: Pick<MobileSessionWriter, 'client'>,
  limit: typeof INVITATION_HISTORY_FIRST | typeof INVITATION_HISTORY_MAX = INVITATION_HISTORY_FIRST,
  options?: { onRefusal?: (error: unknown) => void },
): Promise<InvitationDesk> {
  // Observe the underlying promise before the read deadline so a late
  // 401/403/42501 refusal still reaches the visit after a timeout.
  const raw = reader.client()
    .then((bound) => bound.rpc('get_member_invitations', { p_limit: limit }))
    .then((result: { data: unknown; error: unknown; status?: number }) => {
      // Preserve the original error fields used by the retained form's refusal check.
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
  const data: Record<string, unknown> = result.data && typeof result.data === 'object' ? result.data as Record<string, unknown> : {};
  const chapterRow = data.chapter && typeof data.chapter === 'object' ? data.chapter as Record<string, unknown> : null;
  const chapter = chapterRow && text(chapterRow, 'id') && text(chapterRow, 'name')
    ? { id: text(chapterRow, 'id') ?? '', name: text(chapterRow, 'name') ?? '' } : null;
  const flag = (row: Record<string, unknown>, key: string): boolean | null => (typeof row[key] === 'boolean' ? row[key] as boolean : null);
  const chapters = records(data.chapters).flatMap((row) => {
    const id = text(row, 'id');
    const name = text(row, 'name');
    const listed: unknown[] | undefined = Array.isArray(row.grantableRoles) ? row.grantableRoles : undefined;
    const grantableRoles = listed?.filter(value => typeof value === 'string');
    return id && name ? [{ id, name, grantsAccess: flag(row, 'grantsAccess'), presides: flag(row, 'presides'), grantableRoles }] : [];
  });
  const items: ChapterInvitation[] = [];
  for (const row of records(data.items)) {
    const id = text(row, 'id');
    if (!id) continue;
    items.push({
      id,
      replacesId: text(row, 'replacesId'),
      createdAt: text(row, 'createdAt'),
      email: text(row, 'normalizedEmail') ?? '',
      fullName: text(row, 'fullName') ?? '',
      chapterId: text(row, 'chapterId') ?? '',
      chapterName: text(row, 'chapterName') ?? '',
      status: status(text(row, 'status')),
      expiresAt: text(row, 'expiresAt'),
      acceptedAt: text(row, 'acceptedAt'),
      revokedAt: text(row, 'revokedAt'),
      kind: text(row, 'kind'),
      initialRole: text(row, 'initialRole'),
    });
  }
  return { chapter, chapters, items };
}

/** A pending link whose expiry has passed since the list was read is expired, never pending. */
export function invitationDisplayStatus(invitation: Pick<ChapterInvitation, 'status' | 'expiresAt'>, nowMs: number): InvitationStatus {
  const expires = Date.parse(invitation.expiresAt ?? '');
  return invitation.status === 'pending' && Number.isFinite(expires) && expires <= nowMs ? 'expired' : invitation.status;
}

// #12808 and standards 2.8: accepted ok, pending or being accepted info, an
// expired link due (it can be resent), a failed delivery danger, and a revoked
// or reissued one neutral, so a revoked invitation no longer looks accepted.
// Typed by status, so a new status fails typecheck until it has a tone.
const INVITATION_TONES: Readonly<Record<Exclude<InvitationStatus, 'unknown'>, StatusTone>> = {
  accepted: 'ok', pending: 'info', accepting: 'info', expired: 'due', delivery_failed: 'danger', revoked: 'neutral', superseded: 'neutral',
};

/** The pill tone for an invitation's shown status (`invitationDisplayStatus`). */
export function invitationTone(shown: InvitationStatus): StatusTone {
  return shown === 'unknown' ? 'neutral' : INVITATION_TONES[shown];
}

/** Whether the website offers Resend and Revoke on a row with this status. */
export function invitationIsActionable(shown: InvitationStatus): boolean {
  return ACTIONABLE.has(shown);
}

async function mutate(session: InvitationSession | null, body: Record<string, unknown>): Promise<void> {
  let origin: string;
  try {
    origin = privateFileApiOrigin();
  } catch {
    throw new ChapterInvitationError('not-configured');
  }
  // The token is fixed here, from the session that started the change, and is
  // never read again from the shared client.
  const token = session?.access_token;
  const userId = session?.user?.id;
  if (!token || !userId) throw new ChapterInvitationError('session-expired');
  const current = await requireClient().auth.getSession().catch(() => null); // swallow-ok: a session that cannot be read is not the starting account, so nothing is sent
  if (!current || current.error || current.data?.session?.user?.id !== userId) throw new ChapterInvitationError('session-expired');
  const controller = new AbortController();
  try {
    await withReadDeadline((async () => {
      let response: Response;
      try {
        response = await fetch(`${origin}/api/admin-invitations`, {
          method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch {
        // The request may have reached the server: the answer is unknown.
        throw new ChapterInvitationError('unconfirmed');
      }
      const payload: unknown = await response.json().catch(() => ({})); // swallow-ok: an unreadable body is no confirmation; it reads as unconfirmed or by its status below
      const reply: Record<string, unknown> = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
      if (!response.ok) {
        const code = typeof reply.error === 'string' ? reply.error : '';
        // The email may already be out; a resend would replace its link.
        if (code === 'delivery-status-unavailable') throw new ChapterInvitationError('unconfirmed');
        if (response.status === 401) throw new ChapterInvitationError('session-expired');
        throw new ChapterInvitationError(KNOWN.has(code) ? code as InvitationErrorCode : 'service-unavailable');
      }
      if (reply.accepted !== true) throw new ChapterInvitationError('unconfirmed');
    })());
  } catch (error) {
    throw error instanceof ChapterInvitationError ? error : new ChapterInvitationError('unconfirmed');
  } finally {
    controller.abort();
  }
}

/**
 * The default is a plain invitation with no starting access. The Advisor
 * desk may also specify a starting role. The route sends nothing when
 * the address already has a pending invitation, so sending the same
 * invitation again after an unconfirmed answer cannot send it twice.
 */
export function sendChapterInvitation(session: InvitationSession | null, fields: { fullName: string; email: string; chapterId: string; locale: NativeLanguage; initialRole?: InvitationRole; unitId?: string }): Promise<void> {
  return mutate(session, {
    action: 'create',
    email: fields.email.trim(),
    fullName: fields.fullName.trim(),
    chapterId: fields.chapterId,
    initialRole: fields.initialRole ?? null,
    ...(fields.initialRole === 'steward' ? { unitId: fields.unitId } : {}),
    locale: isShippedLanguage(fields.locale) ? fields.locale : DEFAULT_LANGUAGE,
  });
}

export function resendChapterInvitation(session: InvitationSession | null, invitationId: string): Promise<void> {
  return mutate(session, { action: 'resend', invitationId });
}

export function revokeChapterInvitation(session: InvitationSession | null, invitationId: string): Promise<void> {
  return mutate(session, { action: 'revoke', invitationId });
}
