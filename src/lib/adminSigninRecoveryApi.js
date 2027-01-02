import { isOurCode } from "./adminMfaApi.js";

const SAFE_CODES = new Set([
  "invalid-request", "not-configured", "not-permitted", "recovery-incomplete",
  "recovery-unavailable", "reissue-incomplete", "reissue-unavailable", "service-unavailable",
  "session-expired", "email-domain-blocked", "practice-only",
]);

export class AdminSigninRecoveryError extends Error {
  /** @param {string|null} code @param {number} [status] */
  constructor(code, status) {
    super(code ?? "unreadable-reply");
    this.name = "AdminSigninRecoveryError";
    this.code = code;
    this.status = status;
  }
}

// Without one of our own codes the reply came from something in between, and the change
// may have gone through: no code, and the status it came with (0 for an "OK"
// that nobody can read).
function recoveryFailure(response, payload) {
  if (!isOurCode(payload?.error)) return new AdminSigninRecoveryError(null, response.ok ? 0 : response.status);
  return new AdminSigninRecoveryError(SAFE_CODES.has(payload.error) ? payload.error : "service-unavailable");
}

export async function recoverMemberSigninAddress(session, fields) {
  if (!session?.access_token) throw new AdminSigninRecoveryError("session-expired");
  const response = await fetch("/api/admin-signin-recovery", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    credentials: "same-origin",
    cache: "no-store",
    body: JSON.stringify({
      userId: fields.userId,
      newEmail: fields.newEmail,
      reason: fields.reason,
      identityVerified: fields.identityVerified === true,
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.completed !== true) {
    throw recoveryFailure(response, payload);
  }
  return { completed: true };
}

export async function reissueMemberPassword(session, fields) {
  if (!session?.access_token) throw new AdminSigninRecoveryError("session-expired");
  const response = await fetch("/api/admin-password-reissue", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    credentials: "same-origin",
    cache: "no-store",
    body: JSON.stringify({
      userId: fields.userId,
      identityVerified: fields.identityVerified === true,
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.completed !== true) {
    throw recoveryFailure(response, payload);
  }
  return { completed: true };
}
