import { withLoadDeadline } from "../../lib/loadDeadline.js";

// A case can appear under both hats and in several chapters. Keep only the
// in-flight IDs here. Notices and Undo belong to the visit that sent them.
// Finishing invalidates even a read the shell started before the desk mounted.
const listeners = new Set();
let snapshot = { pending: new Map(), revision: 0 };

export function subscribeDecisions(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function deadlineDecisions() {
  return snapshot;
}

function publish(pending, revision) {
  snapshot = { pending, revision };
  for (const listener of listeners) listener();
}

async function checkDecision(client, item, none) {
  // The list is ranked and capped. Absence does not tell us the case's
  // current step or whether there is still a decision to undo.
  const decision = await client.rpc("casework_get_no_deadline", { p_case_id: item.caseId });
  if (decision.error || decision.data?.caseId !== item.caseId || typeof decision.data.noneApplies !== "boolean") return "unread";
  if (decision.data.noneApplies === none) return "review";
  // Check the step last: it can change while the decision read is outstanding.
  const row = await client.from("member_cases").select("id,step,status").eq("id", item.caseId).single();
  if (row.error || row.data?.id !== item.caseId || !row.data.step?.trim()) return "unread";
  return row.data.status === "active" && row.data.step === item.step ? "current" : "review";
}

// Claim synchronously, before the first await. An old button cannot act on
// the next revision, even before React has painted its loading state.
export async function decideDeadline({ client, item, none, revision, scope, visiting, report }) {
  const { caseId } = item;
  if (!visiting() || snapshot.revision !== revision || snapshot.pending.has(caseId)) return;
  publish(new Map(snapshot.pending).set(caseId, scope), revision);
  let state = "unread";
  try {
    report("checking");
    const check = await withLoadDeadline(checkDecision(client, item, none));
    if (!visiting()) return;
    if (check !== "current") {
      state = check;
      return;
    }
    report("saving");
    state = "failed";
    const { data, error } = await client.rpc("casework_set_no_deadline", { p_case_id: caseId, p_none_applies: none });
    if (!error && data?.caseId === caseId && data.noneApplies === none) state = none ? "saved" : "undone";
    else if (error?.code === "PT409" || error?.code === "P0002") state = "changed";
  } catch {
    // Before send, the check failed. After send, the outcome is unknown.
  } finally {
    const pending = new Map(snapshot.pending);
    pending.delete(caseId);
    publish(pending, snapshot.revision + 1);
    if (visiting()) report(state);
  }
}
