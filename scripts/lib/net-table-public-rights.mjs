// What PUBLIC may hold on pg_net's two tables, by database version
// (SEC-UG-PG-NET-PUBLIC-WRITE-TRIGGER-ESCALATION-20261110, #8015).
//
// supabase_admin owns both tables and used to grant PUBLIC every right on
// them. From 17.12.0.009 on Supabase's database image brings a step that takes
// TRIGGER, REFERENCES and TRUNCATE away (supabase/postgres pull request 2628).
// The version does not prove that the step ran: under CLI 2.122.1, which puts an
// older function over the image's, a local 17.12 stack keeps the rights. So this
// says what a server must show, and the live rights decide. SAMPLE and
// Production change over at different times, so one fixed list would stop the
// nightly dump or turn the drift check red on one of them. The running
// server's own version chooses the list instead:
//
// - 17.12 or later: the three rights must be gone. One that stayed after the
//   upgrade, or that comes back, fails. The early 17.12.0 images without the
//   fix fail too, on purpose.
// - older: the recorded full set, or the same set without all three together,
//   in case Supabase repairs a running database before its upgrade. A table
//   that lost only some of the three fails.
//
// This lives in code, not only in scripts/db-contract.json, because the daily
// drift check reads the contract of an older reviewed commit (the one whose
// migrations Production has) but always runs the verifier of today's Main.
//
// Once SAMPLE, Production, CI and the local stacks run 17.12 or later: make the three rights'
// absence unconditional here and drop them from the contract's four net
// entries (the operator runbook).
export const NET_TABLES = Object.freeze(["net._http_response", "net.http_request_queue"]);
export const CLOSED_NET_RIGHTS = Object.freeze(["REFERENCES", "TRIGGER", "TRUNCATE"]);
export const NET_FIX_SERVER_VERSION_NUM = 170012;

// The net tables on which one of `roles` holds TRIGGER. `live` maps
// "table|role" to a row with its privileges.
export function openNetTriggers(live, roles) {
  return NET_TABLES.filter(table => roles.some(role => live.get(`${table}|${role}`)?.privileges.includes("TRIGGER")));
}

// `recorded` is the full set on record, `live` what the catalog shows. An
// unreadable version is held to the strict list.
export function expectedNetTableRights(recorded, live, serverVersionNum) {
  const older = Number.isSafeInteger(serverVersionNum) && serverVersionNum < NET_FIX_SERVER_VERSION_NUM;
  const stillOpen = CLOSED_NET_RIGHTS.some(right => live.includes(right));
  return older && stillOpen ? [...recorded] : recorded.filter(right => !CLOSED_NET_RIGHTS.includes(right));
}
