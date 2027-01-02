import { sharedDemoPracticeRefusalKey } from "./rpcErrorText.js";

// Which sentence a refused restore of an
// archived form draft gets. The server checks the author's access again.
export function restoreFailureKey(error) {
  if (error?.details === "form_draft_open" || error?.message === "Restore draft: another draft of this form is open") return "mforms.restoreDraftOpen";
  const practice = sharedDemoPracticeRefusalKey(error);
  if (practice) return practice;
  // Any access refusal: the organization or chapter the draft was started in
  // (or, once per-unit settings are released, its unit) is no longer the
  // member's, and the server does not say which.
  if (error?.code === "42501") return "mforms.restoreDraftForbidden";
  return "mforms.restoreDraftFailed";
}
