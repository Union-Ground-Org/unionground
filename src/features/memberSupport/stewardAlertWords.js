import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { canManageMemberSupport, normalizeMemberSupportActor, normalizeMemberSupportWorkspace } from "./authorization.js";

// The open alerts of the members a Steward covers, with the member's
// own words, read on their own. The full Member support read checks coverage
// of every member of the union, takes longer the larger the union is, and in a
// large one gives no answer at all. The alerts table applies the same coverage
// to the open alerts only.

const WORDS_READ_MS = 8_000;
const NAMES_READ_MS = 2_000;
const ALERT_COLUMNS = "id,member_user_id,scenario,status,completed_steps,notes,alerted_at,stewards_notified,resolved_at,updated_at";

/**
 * Null means "not known": a failed read, or a hat that reads no alerts. No
 * rows is no proof either, because the table answers a session it does not
 * accept with no rows and not with a refusal. So a caller shows what is here
 * and leaves "No open alerts" to the full read.
 * @param {any} client
 * @param {any} source the reader, as normalizeMemberSupportActor takes it
 * @param {{ unnamed?: string }} [options] what stands for a name that could not be read
 */
export async function readStewardAlertWords(client, source, { unnamed = "Member" } = {}) {
  const actor = normalizeMemberSupportActor(source);
  if (typeof client?.from !== "function" || actor.selectedHat !== "steward" || !canManageMemberSupport(actor)) return null;
  try {
    return await withLoadDeadline(read(client, actor, unnamed), WORDS_READ_MS);
  } catch {
    return null; // swallow-ok: the full read beside this one reports its own failure
  }
}

async function read(client, actor, unnamed) {
  const open = (columns) => client.from("member_emergency_checklists")
    .select(columns)
    .eq("organization_id", actor.selectedOrganizationId).eq("status", "alerted").neq("member_user_id", actor.userId)
    // The order of the full read, so no card moves when that one lands.
    .order("updated_at", { ascending: false });
  let alerts = await open(`${ALERT_COLUMNS},alert_attempt_id`);
  // A database that names no attempts yet does not know the column.
  if (alerts?.error?.code === "42703") alerts = await open(ALERT_COLUMNS);
  if (alerts?.error || !Array.isArray(alerts?.data)) return null;
  if (!alerts.data.length) return [];
  // The words matter more than the name: they never wait long for it.
  let names = new Map();
  try {
    const people = await withLoadDeadline(client.from("member_profiles").select("id,full_name")
      .in("id", [...new Set(alerts.data.map((row) => row.member_user_id))]), NAMES_READ_MS);
    names = new Map((people?.data ?? []).map((row) => [row.id, row.full_name?.trim()]));
  } catch { /* swallow-ok: "Member" stands in for the name */ }
  // The page's own filter for the full read holds these rows too.
  const emergencyChecklists = alerts.data.map((row) => ({
    id: row.id, memberUserId: row.member_user_id, memberLabel: names.get(row.member_user_id),
    scenario: row.scenario, status: row.status, completedSteps: row.completed_steps, notes: row.notes,
    attemptId: row.alert_attempt_id, alertedAt: row.alerted_at, stewardsNotified: row.stewards_notified,
    resolvedAt: row.resolved_at, updatedAt: row.updated_at,
  }));
  return normalizeMemberSupportWorkspace({
    state: "ready", staff: true, organizationId: actor.selectedOrganizationId, emergencyChecklists,
  }, actor).emergencyChecklists.map((row) => ({ ...row, memberLabel: names.get(row.memberUserId) || unnamed }));
}
