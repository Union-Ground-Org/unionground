import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { createMemberSupportAdapter } from "./adapter.js";
import { canManageMemberSupport, normalizeMemberSupportActor } from "./authorization.js";
import { EMERGENCY_SCENARIOS } from "./contract.js";

// The open Steward alerts Member support already shows this Steward,
// read for the Casework desk. Only who, which situation and when are kept: the
// member's own words stay in Member support.

const DIRECT_READ_MS = 5_000;
// The phones' engine does not read every time the database writes, so equal
// text counts as the same moment and text decides an order numbers cannot.
const byNewest = (a, b) => ((Date.parse(b.alertedAt) || 0) - (Date.parse(a.alertedAt) || 0))
  || (String(a.alertedAt) < String(b.alertedAt) ? 1 : -1);

/** @param {any} workspace a workspace the member-support adapter returned */
function workspaceAlerts(workspace) {
  return (workspace?.emergencyChecklists ?? [])
    .filter((row) => row.status === "alerted" && row.memberUserId && row.memberUserId !== workspace.viewerUserId)
    .map(({ id, memberUserId, memberLabel, scenario, alertedAt }) => ({ id, memberUserId, memberLabel, scenario, alertedAt }))
    .sort(byNewest);
}

function rows(result) {
  if (result?.error) throw result.error;
  if (!Array.isArray(result?.data)) throw new Error("steward alerts unavailable");
  return result.data;
}

// The Member support read checks its coverage of every member of the
// organization (6.5 seconds for 956 members), so the desk asks the alerts
// table itself, whose row rules apply the same coverage to the open alerts
// only (42 ms). Those rules answer a session they do not accept with no rows,
// not with a refusal, so two reads beside it prove the answer: the chapter
// shows only when the session's organization is this one, and the request list
// refuses anyone who may not act as a Steward here. Without that proof this
// returns null and the full read decides.
async function directAlerts(client, actor) {
  const [alerts, chapter, requests] = await Promise.all([
    client.from("member_emergency_checklists").select("id,member_user_id,scenario,alerted_at")
      .eq("organization_id", actor.selectedOrganizationId).eq("status", "alerted").neq("member_user_id", actor.userId),
    client.from("chapters").select("id").eq("id", actor.chapterId).eq("organization_id", actor.selectedOrganizationId),
    client.rpc("list_steward_requests", { p_status: "open", p_search: null, p_sort: "newest", p_after_created: null, p_after_id: null, p_limit: 1 }),
  ]);
  rows(requests);
  if (rows(chapter).length !== 1) return null;
  const open = rows(alerts).filter((row) => EMERGENCY_SCENARIOS.some((scenario) => scenario.id === row.scenario));
  if (!open.length) return [];
  const names = new Map(rows(await client.from("member_profiles").select("id,full_name")
    .in("id", [...new Set(open.map((row) => row.member_user_id))])).map((row) => [row.id, row.full_name]));
  return open.map((row) => ({
    id: row.id, memberUserId: row.member_user_id, memberLabel: names.get(row.member_user_id)?.trim() || "",
    scenario: row.scenario, alertedAt: row.alerted_at,
  })).sort(byNewest);
}

/**
 * `status` is ready, failed, or refused (this session may not read the
 * alerts). Only ready may be read as "no open alerts".
 * @param {any} client
 * @param {any} source the reader, as normalizeMemberSupportActor takes it
 * @param {{ apiOrigin?: string, randomUUID?: () => string, directReadMs?: number }} [options] what the phones' adapter needs,
 *   and how long to wait for an answer, both reads together, before saying there is none
 * @returns {Promise<{ status: string, alerts: Array<{ id: string, memberUserId: string, memberLabel: string, scenario: string, alertedAt: string | null }> }>}
 */
export async function readOpenStewardAlerts(client, source, options = {}) {
  const actor = normalizeMemberSupportActor(source);
  const { directReadMs, ...adapterOptions } = options;
  const until = directReadMs ? Date.now() + directReadMs : null;
  if (canManageMemberSupport(actor) && actor.chapterId) {
    try {
      const alerts = await withLoadDeadline(directAlerts(client, actor), directReadMs ?? DIRECT_READ_MS);
      if (alerts) return { status: "ready", alerts };
    } catch (error) {
      // swallow-ok: the full read below decides and reports its own failure.
      // It is always the heavier one, so a reader that would rather say "could
      // not be loaded" soon does not wait for it after a read without an answer.
      if (directReadMs && error?.name === "TimeoutError") return { status: "failed", alerts: [] };
    }
  }
  // That reader waits no longer in all: the full read gets the time that is left.
  const left = until === null ? null : until - Date.now();
  if (left !== null && left <= 0) return { status: "failed", alerts: [] };
  const workspace = await createMemberSupportAdapter(client, left === null ? adapterOptions : { ...adapterOptions, loadDeadlineMs: left }).load(actor);
  if (workspace.state === "ready" && workspace.staff) return { status: "ready", alerts: workspaceAlerts(workspace) };
  const refused = workspace.state === "ready" || workspace.state === "unauthorized" || workspace.state === "mfa_required";
  return { status: refused ? "refused" : "failed", alerts: [] };
}

// The request list names the alert behind a request and whether it is still
// open for that request; an earlier try of the same alert is named too, a
// request of an alert resolved before is not open. A database without that
// link, and an older request it could not link, leave the moment: an alert and
// its request are written in one transaction and carry the same time, which the
// same member's ordinary request never has.
/**
 * @template {{ id?: string, memberUserId: string, alertedAt: string | null }} T
 * @param {T[]} alerts
 * @param {{ userId?: string | null, createdAt?: string | null, alertId?: string | null, alertOpen?: boolean } | null | undefined} request
 * @returns {T | null}
 */
export function alertForRequest(alerts, request) {
  if (request?.alertId) return (request.alertOpen && alerts.find((alert) => alert.id === request.alertId)) || null;
  if (!request?.userId || !request.createdAt) return null;
  const created = Date.parse(request.createdAt);
  return alerts.find((alert) => alert.memberUserId === request.userId
    && (alert.alertedAt === request.createdAt || Date.parse(alert.alertedAt ?? "") === created)) ?? null;
}
