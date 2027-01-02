import { isOfflineError } from "../../lib/outbox.js";
import { rpcRefusalKey, sharedDemoPracticeRefusalKey } from "../../lib/rpcErrorText.js";

export function messageActionFailureKey(error, fallbackKey) {
  const prefix = error.label ? `${error.label}: ` : "";
  const rawMessage = typeof error.message === "string" ? error.message : "";
  const message = prefix && rawMessage.startsWith(prefix) ? rawMessage.slice(prefix.length) : rawMessage;

  // The message-action RPC uses this same refusal for a missing, revoked or
  // otherwise unreadable source. It is a known cause, so tell the member that
  // the message is unavailable instead of sending them back through the
  // generic action-failed line.
  if (message === "message unavailable") return "inbox.sourceUnavailable";

  if (String(error?.code) !== "42501") {
    return rpcRefusalKey(error, isOfflineError(error, null) ? "offline.unconfirmed" : fallbackKey);
  }

  const practiceKey = sharedDemoPracticeRefusalKey(error);
  if (practiceKey) return practiceKey;

  // The SQLSTATE also covers session, preservation and other refusals.
  // Name a cause only for an exact message this UI understands.
  switch (message) {
    case "authentication required": return "rpcError.authenticationRequired";
    case "step-up required": return "stepUp.notice";
    case "not permitted": return "rpcError.notPermitted";
    default: return fallbackKey;
  }
}
