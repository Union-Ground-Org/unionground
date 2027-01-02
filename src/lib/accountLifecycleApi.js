import { ACCOUNT_DELETION_CLIENT_TIMEOUT_MS } from "./accountLifecycleBudget.js";

export { ACCOUNT_DELETION_CLIENT_TIMEOUT_MS } from "./accountLifecycleBudget.js";

export function downloadMemberDataExport(exported, environment = {}) {
  const activeDocument = environment.document || document;
  const activeUrl = environment.URL || URL;
  const now = environment.now || new Date();
  const blob = new Blob([JSON.stringify(exported, null, 2)], { type: "application/json" });
  const objectUrl = activeUrl.createObjectURL(blob);
  const anchor = activeDocument.createElement("a");
  anchor.href = objectUrl;
  anchor.download = `union-base-data-${now.toISOString().slice(0, 10)}.json`;
  anchor.click();
  activeUrl.revokeObjectURL(objectUrl);
  return { downloaded: true };
}

function indeterminateDeletionError() {
  return Object.assign(new Error("account-delete-indeterminate"), {
    code: "account-delete-indeterminate",
    indeterminate: true,
    verifyAction: "sign-in",
  });
}

function definitiveDeletionError(code) {
  return Object.assign(new Error(code), { code });
}

// The route's own refusals (api/account-lifecycle.js), each given before the
// irreversible step or after Auth refused it. Nothing else proves that an
// account still exists. Its "unauthenticated" is left out on purpose: a person
// whose account is gone gets it on a second try with a password. Without one
// the answer is "not-permitted", whose sentence does not say that the account stays.
const DEFINITIVE_ACCOUNT_DELETION_ERRORS = new Set([
  "untrusted-origin",
  "method-not-allowed",
  "not-configured",
  "invalid-confirmation",
  "not-permitted",
  "account-lifecycle-unavailable",
  "deletion-in-progress",
  "account-delete-failed",
  "reauth-failed",
  "try-later",
  "step-up-required",
]);

// This device held no session, so no request went out.
const SESSION_MISSING = "session-missing";

/** Whether a failed deletion certainly deleted nothing: the server refused it, or nothing was sent.
 * @param {string} code */
export const accountDeletionWasRefused = (code) => code === SESSION_MISSING || DEFINITIVE_ACCOUNT_DELETION_ERRORS.has(code);

// `password` is the re-entry a member with no second factor gives in the
// deletion dialog; it is sent once, to this route only, and never stored.
export async function requestAccountDeletion(session, confirmation, fetchImpl = fetch, endpoint = "/api/account-lifecycle", { password = "" } = {}) {
  // Hermes versions without AbortSignal.timeout still get the same bounded
  // request. Keep the timer alive through JSON consumption, then release it.
  const controller = typeof AbortSignal.timeout === "function" ? null : new AbortController();
  const timer = controller ? setTimeout(() => controller.abort(), ACCOUNT_DELETION_CLIENT_TIMEOUT_MS) : null;
  const signal = controller?.signal || AbortSignal.timeout(ACCOUNT_DELETION_CLIENT_TIMEOUT_MS);
  try {
    return await performAccountDeletion(session, confirmation, password, fetchImpl, endpoint, signal);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function performAccountDeletion(session, confirmation, password, fetchImpl, endpoint, signal) {
  const accessToken = session?.access_token;
  if (!accessToken) throw definitiveDeletionError(SESSION_MISSING);
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      // The screen that sends this has just told the person that their Stewards
      // and their chapter's leaders may be told. An app from before
      // that sentence sends nothing here, and then nobody is told.
      body: JSON.stringify({ confirmation, ...(password ? { password } : {}), leadersNoticeShown: true }),
      credentials: "omit",
      redirect: "error",
      signal,
    });
  } catch {
    // The request has gone out, so the server may have crossed the irreversible
    // Auth deletion boundary whatever this error is called: a browser throws a
    // TypeError, the phones' fetch (Expo's) a plain Error. Never convert that
    // uncertainty into a definitive "not deleted" message or encourage a blind
    // retry.
    throw indeterminateDeletionError();
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    // A successful deletion can be followed by a truncated or non-JSON proxy
    // response. With no readable server contract, a retry is unsafe.
    throw indeterminateDeletionError();
  }
  // Only the explicit server contract can confirm a deletion, and only the
  // route's own refusal can deny one: a 2xx without it, a gateway's answer and
  // a code this client does not know all leave the outcome open.
  if (response.ok && payload?.deleted === true) return payload;
  const errorCode = typeof payload?.error === "string" ? payload.error : "";
  if (!response.ok && response.status !== 504 && DEFINITIVE_ACCOUNT_DELETION_ERRORS.has(errorCode)) {
    throw definitiveDeletionError(errorCode);
  }
  throw indeterminateDeletionError();
}
