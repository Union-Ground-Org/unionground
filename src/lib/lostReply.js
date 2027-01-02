// (listed on record)
// A save can reach the server while its reply is lost: a dropped connection, a
// request that ran out of time, a gateway that answered instead of the
// database. Such a save is never called "not saved". It is read again where
// the page can, and otherwise the person is asked to check first.
import { withLoadDeadline } from "./loadDeadline.js";
import { MemberApiError, databaseWentAway, isConflictRefusalCode } from "./memberApiError.js";
import { isConfirmedRefusal, isOfflineError, isUnconfirmedWrite } from "./outbox.js";
import { isServiceBusyError } from "./rpcErrorText.js";

// A page or sentence from a gateway in front of the database.
const GATEWAY_RE = /bad gateway|gateway time-?out|service unavailable|upstream (?:server|connect|request)|error code: 5\d\d|<html/i;
// The server behind a 502 has answered or died; behind a 504 it may still work.
const ANSWERED_BADLY_RE = /bad gateway|invalid response|error code: 502/i;

/** True unless the failure is an answer that says nothing was saved. The
 * database's answers carry a code: an error without one came from something in
 * between. The one test for every Admin save, roles included.
 * @param {any} error */
export function saveMayHaveLanded(error) {
  if (error?.nothingSent) return false; // The read before the save failed (versionedRpc.js).
  if (isConfirmedRefusal(error) || isServiceBusyError(error) || isConflictRefusalCode(error?.code)) return false;
  if (isOfflineError(error, null) || error?.name === "AbortError" || error instanceof TypeError) return true;
  if (error?.status === 0 || error?.status >= 500) return true;
  if (error?.code) return databaseWentAway(error.code);
  return error instanceof MemberApiError || !(error instanceof Error) || GATEWAY_RE.test(error.message);
}

// Only where the server has very probably finished does the page say what a
// read that does not show the save found. After a dropped connection the save
// may, rarely, still be waiting; a second press meets it safely.
const hasFinished = (/** @type {any} */ error) => isUnconfirmedWrite(error) || error?.status === 502
  || ANSWERED_BADLY_RE.test(String(error?.message ?? ""));

/** Runs a save. When its reply is lost, `check` reads again and answers the
 * save's own result when it landed, false when it did not, or null when the
 * read cannot tell. Only a landed save resolves.
 * @template T
 * @param {() => Promise<T>} save
 * @param {() => Promise<T | false | null>} check */
export async function settleLostSave(save, check) {
  try {
    return await save();
  } catch (error) {
    if (!saveMayHaveLanded(error)) throw error;
    const found = await withLoadDeadline(async () => check()).catch(() => null); // swallow-ok: still unknown; the save's own error is thrown below
    if (found) return found;
    // A request that ran out of time, in the browser or at a gateway, may still
    // be working on the server: a read that does not show it yet proves nothing.
    if (found === false && hasFinished(error)) {
      throw Object.assign(new Error("save checked and not found", { cause: error }), { checkedNotSaved: true });
    }
    throw error;
  }
}

/** The sentence for a failed save: `refused` only when the server answered.
 * @param {any} error
 * @param {string} refused */
export function failedSaveKey(error, refused) {
  if (error?.checkedNotSaved) return "offline.checkedNotSaved";
  return saveMayHaveLanded(error) ? "offline.unconfirmed" : refused;
}
