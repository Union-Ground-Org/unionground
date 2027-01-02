import { isStepUpRequired } from "./sessionRestriction.js";

// A casework hub read answered this way ends this person's access to the hub:
// refused, two-step verification, sign-in or no longer available. Any other
// failure (offline, a timeout, an outage) says nothing about access. The phone
// apps draw the same line (hubAccessEnded, apps/mobile/src/services/caseworkHub.ts).
// "access" and "sign-in" are the sensitive-content endpoint's own refusal words.
// "Step-up required" only asks a PIN sign-in for the full one and ends nothing.
const ACCESS_ENDED_CODES = new Set(["42501", "P0002", "PGRST301", "PGRST302", "PGRST303", "access", "sign-in"]);

export function caseworkHubAccessEnded(error) {
  return ACCESS_ENDED_CODES.has(error?.code) && !isStepUpRequired(error);
}
