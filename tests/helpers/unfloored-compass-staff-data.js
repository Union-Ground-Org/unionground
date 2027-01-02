// An earlier access fix
// (#13932): public.get_compass_staff_data_context withholds (null) a recorded
// outcome's tally under the organization's small-group floor, which is never
// under 25. Scope proofs that count a handful of fictional outcomes read a
// twin instead: the live definition, byte for byte, with that floor set to
// zero, installed in the proof's own rolled-back transaction. A proof that
// reads the twin also checks that the live read withholds every outcome, so
// the case scope and the floor are both still proven.
// tests/coordinator-kpis-change-guard-db.test.js proves the floor itself.
import { latestFnBody } from "./migration.js";

export const UNFLOORED_COMPASS = "pg_temp.unfloored_compass_staff_data_context";
const FLOOR_LINE = "floor_size := private.organization_limit(org, 'limits.analytics.anonymity_floor');";

// Every outcome of the closed vocabulary, none recorded (the twin's answer).
export const NO_OUTCOMES = Object.freeze({ upheld: 0, settled: 0, withdrawn: 0, denied: 0, other: 0 });
// Every outcome withheld under the floor (the live answer for a handful).
export const WITHHELD_OUTCOMES = Object.freeze({ upheld: null, settled: null, withdrawn: null, denied: null, other: null });

export function unflooredCompassDefinition() {
  const body = latestFnBody("public.get_compass_staff_data_context");
  if (!body.includes(FLOOR_LINE) || !body.includes("public.get_compass_staff_data_context(")) {
    throw new Error("get_compass_staff_data_context no longer sets its outcome floor in one line; update the unfloored twin");
  }
  return body.replace("public.get_compass_staff_data_context(", `${UNFLOORED_COMPASS}(`).replace(FLOOR_LINE, "floor_size := 0;");
}

// Installs the twin as the database owner; call while no role is set.
export function installUnflooredCompass(client) {
  return client.query(unflooredCompassDefinition());
}
