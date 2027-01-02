// BUG-UNIONGROUND-COORDINATOR-DESK-HEADER-SHOWS-COUNTS-UNDER-THE-FLOOR-20261210
// (#13913): public.get_coordinator_kpis releases a count only at or above the
// organization's small-group floor, which is never under 25. Scope proofs that
// count a handful of fictional cases read a twin instead: the live definition,
// byte for byte, with the floor set to zero, installed in the proof's own
// rolled-back transaction. Each proof that reads the twin also checks that the
// live read is exactly the twin's answer floored (floorKpis), so the case scope
// and the floor are both still proven. tests/coordinator-kpis-floor-db.test.js
// proves the floor itself.
//
// An earlier access fix
// (#13932): the live read also hands each released count's case ids to the
// partition-D guard (private.pulse_release_safe), which refuses a group under
// the floor on its own. The twin calls a stand-in that always releases, so it
// still counts every case; tests/coordinator-kpis-change-guard-db.test.js
// proves the guard. A live read taken once per partition and week releases
// what the floor releases, so floorKpis still describes it.
import { latestFnBody } from "./migration.js";

export const UNFLOORED_KPIS = "pg_temp.unfloored_coordinator_kpis";
const FLOOR_LINE = "floor_size := private.organization_limit(private.current_member_organization(), 'limits.analytics.anonymity_floor');";
const GUARD_CALL = "private.pulse_release_safe(";
const TWIN_GUARD = "pg_temp.unfloored_coordinator_kpis_release";

export function unflooredKpisDefinition() {
  const body = latestFnBody("public.get_coordinator_kpis");
  if (!body.includes(FLOOR_LINE) || !body.includes("public.get_coordinator_kpis()")) {
    throw new Error("get_coordinator_kpis no longer sets its floor in one line; update the unfloored twin");
  }
  return body.replace("public.get_coordinator_kpis()", `${UNFLOORED_KPIS}()`).replace(FLOOR_LINE, "floor_size := 0;")
    .replaceAll(GUARD_CALL, `${TWIN_GUARD}(`);
}

// Installs the twin (and its always-releasing guard stand-in) as the database
// owner; call while no role is set.
export async function installUnflooredKpis(client) {
  await client.query(`create or replace function ${TWIN_GUARD}(p_org uuid, p_groups jsonb, p_scope text)
    returns boolean language sql as 'select true'`);
  return client.query(unflooredKpisDefinition());
}

// The live payload the twin's answer becomes under a floor.
export function floorKpis(payload, floor = 25) {
  if (!payload) return payload;
  const shown = (value) => (value < floor ? null : value);
  const rateShown = payload.openCases >= floor && payload.resolved >= floor;
  return {
    ...payload,
    openCases: shown(payload.openCases),
    dueThisWeek: shown(payload.dueThisWeek),
    inArbitration: shown(payload.inArbitration),
    resolved: shown(payload.resolved),
    resolutionRate: rateShown ? payload.resolutionRate : null,
    floor,
  };
}
