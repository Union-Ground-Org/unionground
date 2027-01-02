/**
 * #14837: public.send_steward_reply refuses a conversation the steward may no
 * longer read (steward reading is assigned-only unless the chapter's Admin
 * opens it, #14648) with the answer an unknown conversation gets. The phone
 * says so, names who can open reading, and keeps the reply in the composer,
 * as the website's steward thread does.
 */
export const STEWARD_REPLY_NOT_AVAILABLE = 'Not sent: this conversation is not available to you as a committee member, and your reply is kept here. The campaign’s Admin can open committee member reading under Issue visibility in Roles, units and committees on the website.';

/**
 * #14920: true only when the server names the steward-reading rule in the
 * refusal's detail; lost coverage gives the same answer without it.
 */
export function stewardReplyReadingRefused(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, message, details } = error as { code?: unknown; message?: unknown; details?: unknown };
  return String(code ?? '') === '22023' && typeof message === 'string' && message.trim().toLowerCase() === 'conversation not found'
    && details === 'steward_reading_closed';
}

/**
 * #16003: a conversation a Steward opened from a member's request takes no
 * further message once that request is closed or handed on. It stays readable,
 * and a word from the member opens it again.
 */
export const STEWARD_REQUEST_ENDED = 'This request is closed, so this conversation takes no further message.';

export function stewardRequestEnded(error: unknown): boolean {
  return Boolean(error) && typeof error === 'object' && (error as { details?: unknown }).details === 'steward_request_ended';
}
