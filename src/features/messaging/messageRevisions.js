// The earlier versions of an edited staff message (kept,
// migration 20261206104000). public.list_member_message_revisions is the only
// read path. It refuses a caller who cannot read the message (22023 "message
// unavailable"), a PIN-restricted session (42501 "step-up required") and a
// session without MFA (42501 "authentication required"). Shared by the web
// inbox, the steward desk and the phone app, like actions.js.

// Earlier versions are kept only for a message written as staff and only once
// it is edited. A member's own message keeps no history (the member may remove
// it outright), and a removed message has lost its versions with its body.
export function offersEarlierVersions(message) {
  if (!message || message.practice || message.pending) return false;
  const senderKind = message.sender_kind ?? message.senderKind;
  const editedAt = message.edited_at ?? message.editedAt;
  const redactedAt = message.redacted_at ?? message.redactedAt;
  return Boolean(editedAt) && !redactedAt && Boolean(senderKind) && senderKind !== "member";
}

export async function listMessageRevisions(client, messageId) {
  if (!client || !messageId) throw Object.assign(new Error("message unavailable"), { code: "22023" });
  const { data, error } = await client.rpc("list_member_message_revisions", { p_message_id: messageId });
  if (error) throw error;
  if (!data || !Array.isArray(data.revisions)) throw new Error("Earlier versions were not confirmed.");
  // The function orders by revision, oldest first, so the newest is last.
  return data.revisions
    .filter((row) => row && typeof row.body === "string")
    .map((row) => ({ revision: Number(row.revision), body: row.body, replacedAt: row.replacedAt ?? null }));
}

// Why a read failed, as one of four causes the panel says in place. Only an
// exact refusal this code understands names a cause; anything else is a
// failed load with a retry.
export function messageRevisionsFailure(error) {
  const code = String(error?.code ?? "");
  const message = typeof error?.message === "string" ? error.message : "";
  if (code === "42501" && message === "step-up required") return "stepUp";
  if (code === "42501" && message === "authentication required") return "signIn";
  if (message === "message unavailable") return "unavailable";
  return "failed";
}
