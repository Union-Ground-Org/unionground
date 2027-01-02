import { isConflictRefusalCode } from "./memberApiError.js";
import { isSignInRefusal, sharedDemoPracticeRefusalKey } from "./rpcErrorText.js";

// Classify the draft RPC's reply for the intake editor. Only catalogue keys
// leave this boundary. The absence of a usable reply can conceal a saved row.
export function intakeDraftFailure(error) {
  if (isConflictRefusalCode(error?.code)) return "draftConflict";
  switch (error?.code) {
    // This RPC runs as a single statement. These database replies confirm that
    // it aborted, so retrying even a draft without an ID cannot duplicate it.
    case "57014":
    case "55P03": return "draftBusy";
    case "P0002": return "draftUnavailable";
    case "22023": return "draftInvalid";
    // PostgREST rejected the session before the draft function ran.
    case "PGRST301":
    case "PGRST302":
    case "PGRST303": return "draftSignIn";
    case "42501":
      if (sharedDemoPracticeRefusalKey(error)) return "draftPractice";
      if (isSignInRefusal(error)) return "draftSignIn";
      if (/^(?:[^:\r\n]+: )?mfa required$/.test(error.message ?? "")) return "draftTwoStep";
      return "draftForbidden";
    default: return "draftUnconfirmed";
  }
}
