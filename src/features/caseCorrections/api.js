import { MemberApiError, isConflictRefusalCode } from "../../lib/memberApiError.js";
import { isConfirmedRefusal } from "../../lib/outbox.js";

// Two mistakes on a case that can be corrected. The database decides
// who may and when (casework_get_last_move and casework_take_back_step share
// one rule); nothing here repeats it.

function unwrap(result, label) {
  if (result?.error) throw new MemberApiError(label, { ...result.error, message: result.error.message || "request failed" });
  return result?.data ?? null;
}

// The last move of a case when this person may take it back, else null. While
// the website is ahead of the database there is nothing to offer yet.
export async function getLastCaseMove(client, caseId) {
  const result = await client.rpc("casework_get_last_move", { p_case_id: caseId });
  if (result?.error?.code === "PGRST202") return null;
  return unwrap(result, "Load last case move");
}

export async function takeBackCaseMove(client, caseId, transitionId, reason) {
  return unwrap(await client.rpc("casework_take_back_step", {
    p_case_id: caseId, p_transition_id: transitionId, p_reason: reason,
  }), "Take back case move");
}

const serverReply = (error) => String(error?.message ?? "").replace(/^[^:\r\n]+: /, "").trim();

const TAKE_BACK_REFUSALS = new Map([
  ["work has been done on this step", "caseCorrection.refusedWorked"],
  ["case is closed", "caseCorrection.refusedClosed"],
  ["earlier step is no longer in the procedure", "caseCorrection.refusedStepGone"],
  ["only a coordinator or the steward who made the move can take it back", "caseCorrection.refusedRole"],
  ["case not found", "caseStep.refusedNotFound"],
]);

// A catalogue key for what the server answered, never its sentence. Without a
// clear answer the move may have been taken back: pressing again is safe, since
// the database answers a repeated request with the first one's result.
export function takeBackRefusalKey(error) {
  if (isConflictRefusalCode(error?.code)) return "caseCorrection.refusedChanged";
  return TAKE_BACK_REFUSALS.get(serverReply(error)) ?? (isConfirmedRefusal(error) ? "caseCorrection.refusedOther" : "caseCorrection.unconfirmed");
}

// What the case form says when the deadline itself was refused; null leaves
// the form's own fallback. The sentence names nobody: after a lost answer the
// newer date can be this person's own save.
export function deadlineRefusalKey(error) {
  return isConflictRefusalCode(error?.code) && serverReply(error) === "case deadline changed" ? "caseCorrection.deadlineChanged" : null;
}
