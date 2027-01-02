import { withLoadDeadline } from "./loadDeadline.js";
import { isStepUpRequired, sessionMayBeRestricted } from "./sessionRestriction.js";

// A read answered this way ends this person's access to what was on the page:
// refused, two-step verification, sign-in or no longer available. Any other
// failure (offline, a timeout, an outage) says nothing about access, so the
// page keeps what it last showed. The casework hub draws the same line
// (caseworkHubAccessEnded, src/lib/caseworkHubAccess.js, added).
// "Step-up required" has the code of a refusal, but only asks a PIN sign-in for
// the full one: what the person may read has not changed.
const ACCESS_ENDED_CODES = new Set(["42501", "P0002", "PGRST301", "PGRST302", "PGRST303"]);

export function reloadAccessEnded(error) {
  return ACCESS_ENDED_CODES.has(error?.code) && !isStepUpRequired(error);
}

// Two sign-ins are refused although this person's access is the same,
// so such a read only failed.
// - The renewal found no network: the session is still stored, but the client
// sends requests unsigned until it may renew again. Asked before the read, and
// again before a refusal is believed: the renewal can fail between the two.
// - A PIN sign-in that needs the full one. Most functions say "step-up required";
// others say what they say to a stranger, so the database is asked. No answer
// to that is no proof of a refusal either.
const unanswered = (signIn) => signIn?.error?.name === "AuthRetryableFetchError";
async function needsFullSignIn(client, session, waitMs) {
  if (!sessionMayBeRestricted(session)) return false;
  try {
    const { data, error } = await withLoadDeadline(client.rpc("get_my_session_restriction"), waitMs);
    return error ? !error.code : data?.restricted === true;
  } catch { return true; } // swallow-ok: without an answer the read counts as failed, and its panel says so
}
const NOT_RENEWED = "The sign-in could not be renewed";
/** `error` itself, or what it really was when only the sign-in was refused.
 * Without an answer within `waitMs` the read counts as failed. */
export async function askedAgain(client, error, ended = reloadAccessEnded, waitMs = undefined) {
  if (!ended(error)) return error;
  const signIn = await client.auth?.getSession?.();
  if (unanswered(signIn)) return new Error(NOT_RENEWED, { cause: error });
  return await needsFullSignIn(client, signIn?.data?.session, waitMs) ? new Error("step-up required", { cause: error }) : error;
}
export async function readSignedIn(client, read, ended = reloadAccessEnded) {
  if (unanswered(await client.auth?.getSession?.())) throw new Error(NOT_RENEWED);
  try { return await read(); } catch (error) { throw await askedAgain(client, error, ended); }
}
/** The same for a page whose first request may not wait: the sign-in is asked
 * about beside the read, and again once it was refused. */
export async function readAtOnceSignedIn(client, read) {
  const before = Promise.resolve(client.auth?.getSession?.()).catch(() => null); // swallow-ok: asked again below, before a refusal counts
  try { return await read(); } catch (error) {
    if (reloadAccessEnded(error) && unanswered(await before)) throw new Error(NOT_RENEWED, { cause: error });
    throw await askedAgain(client, error);
  }
}

// The same question for a read whose HTTP status is known: a gateway can
// refuse a sign-in with 401 or 403 and no database code.
export function readAccessEnded(error, status) {
  return reloadAccessEnded(error) || status === 401 || status === 403;
}
