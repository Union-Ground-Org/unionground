import { formatGroupMoment } from "./i18n/zonedDates.js";
import { saveMayHaveLanded } from "./lostReply.js";

const ENDPOINT = "/api/admin-invitations";
const KNOWN_ERRORS = new Set([
  "admin-approval-required",
  "invalid-request", "not-configured", "not-permitted", "request-unavailable",
  "service-unavailable", "delivery-unavailable", "delivery-status-unavailable", "rate-limited",
  "email-domain-blocked",
]);

export class AdminInvitationError extends Error {
  constructor(code, status = 0, { limit = null, retryAt = null } = {}) {
    super(code);
    this.name = "AdminInvitationError";
    this.code = code;
    this.status = status;
    // A roster-import refusal names the server limit reached and when it opens again.
    this.limit = limit;
    this.retryAt = retryAt;
  }
}

// A busy service or a
// failed send is worth one more press, and the server
// keeps that press safe: a create for an address that already has a pending
// invitation answers accepted and sends nothing. delivery-status-unavailable
// is different: the email may already be out and a resend would replace its
// link, so it says the send could not be confirmed instead. A dropped
// connection says the same, because the invitation may have gone out before
// the reply was lost. Everything else keeps the generic sentence.
const RETRYABLE_ERRORS = new Set(["service-unavailable", "delivery-unavailable"]);

export function invitationErrorKey(error) {
  if (error instanceof AdminInvitationError && error.code === "rate-limited") return "admin.invitationLimit";
  if (error instanceof AdminInvitationError && error.code === "delivery-status-unavailable") return "admin.invitationUnconfirmed";
  // A government or employer address can never be an account address.
  if (error instanceof AdminInvitationError && error.code === "email-domain-blocked") return "admin.emailDomainBlocked";
  if (!(error instanceof AdminInvitationError) && saveMayHaveLanded(error)) return "admin.invitationUnconfirmed";
  const retryable = error instanceof AdminInvitationError && RETRYABLE_ERRORS.has(error.code);
  return retryable ? "admin.invitationRetry" : "admin.invitationError";
}

export function invitationRevokeErrorKey(error) {
  if (error?.status === 429) return "admin.invitationRevokeLimited";
  if (error?.status === 401) return "admin.invitationRevokeSignIn";
  if (error?.code === "not-permitted") return "admin.invitationRevokeNotPermitted";
  if (error?.code === "not-configured") return "admin.invitationRevokeUnavailable";
  if (error?.status === 400) return "admin.invitationRevokeRefused";
  return "admin.invitationRevokeUnconfirmed";
}

// The status an
// invitation row shows: a pending link whose expiry has passed since the list
// was read is expired, never pending.
export function invitationDisplayStatus(invitation, nowMs = Date.now()) {
  const expiresMs = Date.parse(invitation?.expiresAt ?? "");
  return invitation?.status === "pending" && Number.isFinite(expiresMs) && expiresMs <= nowMs ? "expired" : invitation?.status;
}

// Use only the timestamp for the displayed status. Render the original
// timestamp in the invited chapter's zone; older snapshots may only have a label.
// With `chip: true` the row shows
// the status as a chip, so the line gives only the dates (a pending row's
// expiry, an accepted or revoked row's time) and is empty when there is none.
export function invitationStatusLine(invitation, t, { lang, chapter, chapters, chip = false }) {
  const status = invitationDisplayStatus(invitation);
  const target = chapters?.find((item) => item.id === invitation.chapterId)
    ?? (chapter?.id === invitation.chapterId ? chapter : null);
  const timeZone = invitation.timeZone ?? target?.timeZone;
  const label = (value, fallback) => formatGroupMoment(value, lang, timeZone) || fallback;
  if (status === "pending") {
    const date = label(invitation.expiresAt, invitation.expiresLabel);
    if (date) return chip ? t("admin.invitationExpires", { date }) : `${t("admin.invitationStatus.pending")} · ${t("admin.invitationExpires", { date })}`;
  }
  if (status === "accepted") {
    const date = label(invitation.acceptedAt, invitation.acceptedLabel);
    if (date) return chip ? date : t("admin.invitationAcceptedOn", { date });
  }
  if (status === "revoked") {
    const date = label(invitation.revokedAt, invitation.revokedLabel);
    if (date) return chip ? date : t("admin.invitationRevokedOn", { date });
  }
  // An expired row says since when the link stopped working.
  if (status === "expired") {
    const date = label(invitation.expiresAt, invitation.expiresLabel);
    if (date) return chip ? t("admin.invitationExpiredOn", { date }) : `${t("admin.invitationStatus.expired")} · ${t("admin.invitationExpiredOn", { date })}`;
  }
  return chip ? "" : t(`admin.invitationStatus.${status}`);
}

async function mutate(session, body) {
  if (!session?.access_token) throw new AdminInvitationError("session-expired", 401);
  const response = await fetch(ENDPOINT, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    // A gateway's reply is not ours: the invitation may have gone out.
    const code = KNOWN_ERRORS.has(payload?.error) ? payload.error
      : typeof payload?.error !== "string" && [502, 504].includes(response.status) ? "delivery-status-unavailable" : "service-unavailable";
    const limited = code === "rate-limited" && typeof payload?.limit === "string"
      && Number.isFinite(Date.parse(payload?.retryAt ?? ""))
      ? { limit: payload.limit, retryAt: payload.retryAt } : {};
    throw new AdminInvitationError(code, response.status, limited);
  }
  return { accepted: payload?.accepted === true };
}

export function inviteMember(session, fields) {
  // #8171: a member invites someone into their own home chapter. The server
  // picks the chapter and grants no starting access, so neither is sent.
  if (fields?.memberSent === true) {
    return mutate(session, {
      action: "member-send",
      email: String(fields?.email || ""),
      fullName: String(fields?.fullName || ""),
      locale: fields?.locale === "es" ? "es" : "en",
    });
  }
  return mutate(session, {
    action: "create",
    email: String(fields?.email || ""),
    fullName: String(fields?.fullName || ""),
    chapterId: String(fields?.chapterId || ""),
    initialRole: fields?.formerMember === true ? null : (fields?.initialRole || null),
    locale: fields?.locale === "es" ? "es" : "en",
    // Ordinary invitations keep the exact body the server always accepted;
    // the flag travels only when the desk asked for a former member.
    ...(fields?.formerMember === true ? { formerMember: true } : {}),
    // CSV roster rows use the roster-import limits and 7-day links.
    ...(fields?.source === "roster" && fields?.formerMember !== true ? { source: "roster" } : {}),
    // A roster officer's row; the server sends it for the officer it verifies.
    ...(fields?.source === "roster" && fields?.office === true && fields?.formerMember !== true ? { office: true } : {}),
    // A member's suggestion being approved: the server approves it and
    // creates the invitation together (#6634).
    ...(typeof fields?.requestId === "string" && fields.requestId ? { requestId: fields.requestId } : {}),
    // REQ-UG-CHAPTER-UNITS-WORKSITES-AND-LOCAL-PROFILE-20261030: a
    // unit of the chosen chapter, only on an ordinary invitation.
    ...(fields?.unitId && fields?.formerMember !== true && fields?.source !== "roster" ? { unitId: String(fields.unitId) } : {}),
  });
}

// REQ-UG-MEMBER-SENT-INVITATIONS-20261111 (#8171): whether this
// member's organization lets members send invitations themselves.
export const MEMBER_INVITATIONS_SWITCH = "features.member_invitations.enabled";
export function memberSentInvitationsEnabled(data) {
  return data?.organizationConfiguration?.switches?.[MEMBER_INVITATIONS_SWITCH] === true;
}

export function resendMemberInvitation(session, invitationId) {
  return mutate(session, { action: "resend", invitationId: String(invitationId || "") });
}

export function revokeMemberInvitation(session, invitationId) {
  return mutate(session, { action: "revoke", invitationId: String(invitationId || "") });
}
