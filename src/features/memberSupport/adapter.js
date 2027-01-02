import { SHELL_LOAD_DEADLINE_MS, withLoadDeadline } from "../../lib/loadDeadline.js";
import { createOperationKeys, operationIntent } from "../../lib/operationKey.js";
import { expectedTries, isUnknownCall, refusalAsStop } from "../../lib/expectedSave.js";
import { sensitiveContentRpc } from "../../lib/sensitiveContentApi.js";
import {
  EMPTY_MEMBER_SUPPORT_WORKSPACE,
  MEMBER_ACCOMMODATION_HISTORY_REASONS_RPC,
  MEMBER_ACCOMMODATION_HISTORY_RPC,
  MEMBER_SUPPORT_RPCS,
  MEMBER_SUPPORT_STAFF_HATS,
} from "./contract.js";
import {
  alertUuid,
  canConfigureMemberSupport,
  canManageMemberSupport,
  canReadMemberSupport,
  normalizeMemberHandoffs,
  normalizeMemberSupportActor,
  normalizeMemberSupportWorkspace,
} from "./authorization.js";
import { settleStewardAccess, stewardAlertAccess } from "./stewardAlertAccess.js";
import {
  MEMBER_ONBOARDING_OVERSIGHT_RPCS,
  ONBOARDING_OVERSIGHT_ACTIONS,
  normalizeOnboardingOversight,
} from "./onboardingOversight.js";

function unavailable(error) {
  const code = String(error?.code || error?.status || "");
  const message = String(error?.message || error || "");
  if (code === "PGRST202" || code === "42883" || /does not exist|could not find the function/i.test(message)) return "unavailable";
  if (code === "42501" && /mfa required/i.test(message)) return "mfa_required";
  if (code === "42501") return "unauthorized";
  // alert_member_emergency_steward refuses a sixth first alert in a
  // rolling hour with this fixed sentence; the page names the limit, not "check
  // the form" (standards W2).
  if (code === "22023" && /emergency steward alert rate limited/i.test(message)) return "rate_limited";
  if (code === "22023") return "invalid_input";
  return "error";
}

const ACCOMMODATION_HISTORY_STATUSES = new Set(["submitted", "under_review", "approved", "denied", "withdrawn"]);
const ACCOMMODATION_HISTORY_ROLES = new Set(["member", "steward", "coordinator", "advisor", "admin", "vp"]);

// Each change of an accommodation request's status, oldest
// first: the status before and after, the role of the person who made it, when,
// and whether a reason was given. The read never carries a reason's words.
// Each change carries its id, which its reason in words is opened by;
// a database without the reveal yet names none.
export function normalizeAccommodationHistory(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((row) => row && ACCOMMODATION_HISTORY_STATUSES.has(row.fromStatus)
      && ACCOMMODATION_HISTORY_STATUSES.has(row.toStatus)
      && ACCOMMODATION_HISTORY_ROLES.has(row.role)
      && typeof row.changedAt === "string" && !Number.isNaN(Date.parse(row.changedAt)))
    .map((row) => ({
      ...(typeof row.id === "string" && row.id ? { id: row.id } : {}),
      fromStatus: row.fromStatus,
      toStatus: row.toStatus,
      role: row.role,
      changedAt: row.changedAt,
      hasReason: row.hasReason === true,
    }));
}

// Each earlier reason the protected reveal path opened, by change id;
// one it could not open is marked unavailable, never shown as blank.
export function normalizeAccommodationHistoryReasons(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry) => typeof entry?.id === "string" && entry.id)
    .map((entry) => (typeof entry.reason === "string" && entry.reason.trim()
      ? { id: entry.id, reason: entry.reason }
      : { id: entry.id, unavailable: true }));
}

export function classifyMemberSupportError(error) {
  return unavailable(error);
}

const RESOLVES_ALERT = new Set([MEMBER_SUPPORT_RPCS.resolveEmergencyChecklist, MEMBER_SUPPORT_RPCS.resolveUnnamedEmergencyChecklist]);

const EMERGENCY_RESOLVE_DETAILS = {
  emergency_alert_changed: "changed",
  emergency_alert_attempt_required: "update_required",
  emergency_alert_operation_conflict: "unconfirmed",
  emergency_alert_resolution_paused: "unavailable",
  emergency_alert_already_resolved: "already_resolved",
  emergency_alert_mfa_required: "mfa_required",
  emergency_alert_steward_required: "steward_required",
  emergency_alert_not_in_coverage: "not_in_coverage",
  emergency_alert_not_open: "not_open",
};

// Resolve stamps a stable DETAIL token when
// a Steward or member cannot resolve an alert, so web and native explain why
// instead of saying only that it was not found.
/** @param {unknown} error @param {{ resolveAction?: boolean }} [options] @returns {string | null} */
export function classifyEmergencyResolveError(error, { resolveAction = false } = {}) {
  const detail = String(error?.details ?? error?.detail ?? "").trim();
  if (detail && Object.hasOwn(EMERGENCY_RESOLVE_DETAILS, detail)) return EMERGENCY_RESOLVE_DETAILS[detail];
  const code = String(error?.code || "");
  const message = String(error?.message || "");
  if (resolveAction && (unavailable(error) === "unavailable" || error?.status === 404)) return "unavailable";
  if (resolveAction && error?.name === "TimeoutError") return "unconfirmed";
  if (resolveAction && code === "42501" && message === "mfa required") return "mfa_required";
  if (code === "22023" && /emergency alert.*already resolved/i.test(message)) return "already_resolved";
  if ((code === "22023" || code === "42501") && /covering steward.*emergency alert/i.test(message)) return "steward_required";
  if (code === "22023" && /not in your steward coverage|open emergency alert not found/i.test(message)) return "not_in_coverage";
  if (code === "22023" && /emergency alert.*not open/i.test(message)) return "not_open";
  return null;
}

export function needsAlertReview(error) {
  return error?.details === "emergency_alert_retry_unconfirmed";
}

function alertError(details) {
  return Object.assign(new Error("Emergency alert needs review"), { details });
}

function checkAlertReceipt(result, args) {
  const resolving = "p_expected_attempt_id" in args;
  // A database that names no attempts yet answers a send without the field.
  if (!resolving && result?.id && !("attemptId" in result)) return;
  const time = resolving ? result?.resolvedAt : result?.alertedAt;
  const valid = alertUuid(result?.id) && alertUuid(result?.attemptId)
    && typeof result.replayed === "boolean" && typeof time === "string"
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(time) && Number.isFinite(Date.parse(time));
  if (resolving) {
    if (!valid || result.status !== "resolved" || result.id !== args.p_checklist_id
      || result.attemptId !== args.p_expected_attempt_id) throw alertError("emergency_alert_operation_conflict");
  } else if (!valid || result.status !== "alerted" || result.replayed
    || ("newerKept" in result && typeof result.newerKept !== "boolean")
    || !Number.isSafeInteger(result.stewardsNotified) || result.stewardsNotified < 0) {
    // A replay only confirms an earlier send. Never clear edits or announce
    // recipients on the strength of that receipt.
    throw alertError("emergency_alert_retry_unconfirmed");
  }
}

function requireClient(client) {
  if (!client?.rpc) throw Object.assign(new Error("member support unavailable"), { code: "PGRST202" });
  return client;
}

async function rpc(client, name, args, origin = "", expected = null, tries = expectedTries(args, expected)) {
  const sensitive = ["create_member_accommodation_request", "transition_member_accommodation_request", "get_member_support_workspace", MEMBER_ACCOMMODATION_HISTORY_REASONS_RPC].includes(name);
  let result;
  for (const fields of tries) {
    result = sensitive
      ? await sensitiveContentRpc(requireClient(client), name, fields, origin, null, name === MEMBER_SUPPORT_RPCS.snapshot)
      : await requireClient(client).rpc(name, fields);
    if (!isUnknownCall(result)) break;
  }
  refusalAsStop(result);
  if (RESOLVES_ALERT.has(name) && isUnknownCall(result)) {
    throw alertError("emergency_alert_resolution_paused");
  }
  // A gateway error cannot confirm whether the alert reached the database.
  // Its own code can look like a five-character database refusal.
  if (name === MEMBER_SUPPORT_RPCS.alertEmergencySteward && [502, 503, 504].includes(result?.status)) {
    throw Object.assign(new Error("Alert not confirmed"), { status: result.status });
  }
  if (result?.error) throw result.error;
  return result?.data ?? null;
}

// What a full read that did not succeed says. The transport names a
// definite sign-in, permission, two-step or password challenge; everything
// else stays a read that failed.
function unreadWorkspace(error) {
  if (error?.code === "mfa-required") return { ...EMPTY_MEMBER_SUPPORT_WORKSPACE, state: "mfa_required" };
  if (["access", "sign-in", "step-up-required"].includes(error?.code)) return { ...EMPTY_MEMBER_SUPPORT_WORKSPACE, state: "unauthorized", refusal: error.code };
  return { ...EMPTY_MEMBER_SUPPORT_WORKSPACE, state: unavailable(error) };
}

// The read knows Member and the five member-support staff hats; any other worn
// hat (a chapter office) reads as Member, which is what the page shows it.
function snapshotHat(actor) {
  return MEMBER_SUPPORT_STAFF_HATS.includes(actor.selectedHat) ? actor.selectedHat : "member";
}

function browserRandomUUID() {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  throw Object.assign(new Error("secure id generator unavailable"), { code: "UUID_UNAVAILABLE" });
}

function ensureReadable(actor) {
  if (!canReadMemberSupport(actor)) throw Object.assign(new Error("active organization membership required"), { code: "42501" });
}

function ensureStaff(actor) {
  if (!canManageMemberSupport(actor)) throw Object.assign(new Error("staff role and MFA required"), { code: "42501" });
}

/**
 * @param {unknown} client
 * @param {{ randomUUID?: () => string, apiOrigin?: string, loadDeadlineMs?: number }} [options]
 */
export function createMemberSupportAdapter(client, { randomUUID = browserRandomUUID, apiOrigin = "", loadDeadlineMs = SHELL_LOAD_DEADLINE_MS } = {}) {
  // A retry of the same write by the same person in the same organization
  // keeps the key of its first try until the server answers (or for ten
  // minutes), so a lost response cannot become a second request or contact
  // (the functions deduplicate by key). keep: false mints a key per call for a
  // write the server already merges, the emergency steward alert, where a kept
  // key could turn a later real alert into a no-op (review of #8648). The rpc
  // call stays directly inside mutate for the read-RPC drift guard.
  const operationKeys = createOperationKeys(randomUUID);
  // keep: "lasting": a new accommodation request and an HR contact note wait on the
  // page, with this adapter, until they are sent. Sent again an hour
  // after a lost answer they are still the same request, so their key does not
  // age; the answer settles it, and changed words get a key of their own.
  const lastingKeys = createOperationKeys(randomUUID, { maxAgeMs: Infinity });
  const keysFor = (keep) => (keep === "lasting" ? lastingKeys : operationKeys);
  // Tooling ledger 168: the kept intents still waiting for an answer,
  // with their RPC and arguments, so a reversal that succeeds can retire the
  // one write it reversed (complete, reset, complete; initiate, cancel,
  // initiate) and nothing else. A write unrelated to the reversal keeps its key.
  const pending = new Map();
  const retirePending = (match) => {
    for (const [intent, write] of pending) {
      if (!match(write)) continue;
      operationKeys.settle(intent);
      pending.delete(intent);
    }
  };
  // The member and receiving steward of each handoff this adapter has read,
  // so a cancel or decline by id can name the initiate it reverses.
  const handoffParties = new Map();
  /**
   * @template T
   * @param {T} page
   * @returns {T}
   */
  const rememberHandoffs = (page) => {
    for (const item of page?.items ?? []) handoffParties.set(item.id, { memberId: item.memberId, toStewardId: item.toStewardId });
    return page;
  };
  const retireInitiateFor = (handoffId) => {
    const parties = handoffParties.get(handoffId);
    if (!parties) return;
    retirePending(({ name, args }) => name === MEMBER_SUPPORT_RPCS.initiateHandoff
      && args.p_member_user_id === parties.memberId && args.p_to_steward_id === parties.toStewardId);
  };
  const mutate = async (actor, name, args = {}, { keep = true, expected = null, shown = null } = {}) => {
    const { userId, selectedOrganizationId } = normalizeMemberSupportActor(actor);
    const intent = keep ? operationIntent(name, { args, userId, selectedOrganizationId }) : null;
    const key = intent ? keysFor(keep).keyFor(intent) : operationKeys.mint();
    const resolving = RESOLVES_ALERT.has(name);
    const emergency = resolving || name === MEMBER_SUPPORT_RPCS.alertEmergencySteward;
    if (emergency && !alertUuid(key)) {
      if (intent) keysFor(keep).settle(intent);
      throw Object.assign(new Error("secure id generator unavailable"), { code: "UUID_UNAVAILABLE" });
    }
    if (intent) pending.set(intent, { name, args });
    const sent = { ...args, p_idempotency_key: key };
    // `shown`: what the page showed, for a function with a second form that compares
    // it. A database without that form does not know the call and gets the first one.
    const send = rpc(client, name, sent, apiOrigin, expected, shown ? [{ ...sent, ...shown }, sent] : undefined);
    let result;
    try {
      // A Resolve that names only the checklist closes whatever is open when it
      // arrives. No second one may start while it is still on its way, so the
      // page waits for its answer.
      result = emergency && name !== MEMBER_SUPPORT_RPCS.resolveUnnamedEmergencyChecklist ? await withLoadDeadline(send, 30_000) : await send;
      if (emergency && name !== MEMBER_SUPPORT_RPCS.resolveUnnamedEmergencyChecklist) checkAlertReceipt(result, args);
    } catch (error) {
      // Only an unanswered operation keeps its key. A definite server
      // refusal ends that intent, even if the same pair is pressed again.
      if (resolving && error?.code && /^(22023|42501|PGRST30[1-3])$/.test(error.code)
        && lastingKeys.pending(intent) === key) {
        lastingKeys.settle(intent);
        pending.delete(intent);
      }
      throw error;
    }
    if (intent && (!resolving || keysFor(keep).pending(intent) === key)) {
      keysFor(keep).settle(intent);
      pending.delete(intent);
    }
    return result;
  };
  return {
    requestedRpcs: MEMBER_SUPPORT_RPCS,
    async load(actor) {
      const current = normalizeMemberSupportActor(actor);
      if (!canReadMemberSupport(current)) return { ...EMPTY_MEMBER_SUPPORT_WORKSPACE };
      // The answer is written down here, once, for every screen of this
      // reader. The deadline below ends the wait for content, not the duty to
      // honour a refusal that comes later or to a request a newer one replaced.
      const access = stewardAlertAccess(client, current), read = access.begin();
      const request = rpc(client, MEMBER_SUPPORT_RPCS.snapshot, { p_selected_hat: snapshotHat(current) }, apiOrigin)
        .then((snapshot) => normalizeMemberSupportWorkspace(snapshot, current)).catch(unreadWorkspace)
        .then((workspace) => settleStewardAccess(read, access, current, workspace, (reason) => ({ ...EMPTY_MEMBER_SUPPORT_WORKSPACE, ...reason })));
      try {
        // The snapshot travels through /api/sensitive-content, a plain fetch
        // with no transport bound, so a stalled call kept "Loading member
        // support…" up with no Try again. It is a read: past the shell
        // deadline it is abandoned as an error the page can retry. The worn hat goes
        // with it, so the server returns staff rows only to a worn staff hat; the view's own filter in normalizeMemberSupportWorkspace stays.
        const workspace = await withLoadDeadline(request, loadDeadlineMs);
        rememberHandoffs(workspace.handoffs);
        return workspace;
      } catch (error) {
        return unreadWorkspace(error);
      }
    },
    async saveEmergencyChecklist(actor, input) {
      ensureReadable(actor);
      return mutate(actor, MEMBER_SUPPORT_RPCS.saveEmergencyChecklist, {
        p_scenario: input.scenario,
        p_completed_steps: input.completedSteps || [],
        p_notes: input.notes || "",
      });
    },
    // `input.over` is the saved text these notes and steps were written over,
    // and `input.sent` what this person sent from the form without an answer.
    // The alert always goes out; when something else is stored by now, that
    // stays and the answer carries newerKept. A database that does not
    // know this yet stores what the alert carries. A caller that read no saved
    // notes names none.
    async alertEmergencySteward(actor, input) {
      ensureReadable(actor);
      const stored = (work) => ({ notes: work.notes || "", completed_steps: work.completedSteps || [] });
      return mutate(actor, MEMBER_SUPPORT_RPCS.alertEmergencySteward, {
        p_scenario: input.scenario,
        p_completed_steps: input.completedSteps || [],
        p_notes: input.notes || "",
      }, { keep: false, expected: input.over ? { ...stored(input.over), sent: (input.sent || []).map(stored) } : null });
    },
    async resolveEmergencyChecklist(actor, checklistId, attemptId) {
      ensureReadable(actor);
      if (checklistId && !attemptId) return mutate(actor, MEMBER_SUPPORT_RPCS.resolveUnnamedEmergencyChecklist, { p_checklist_id: checklistId });
      if (!alertUuid(checklistId) || !alertUuid(attemptId)) throw alertError("emergency_alert_attempt_required");
      return mutate(actor, MEMBER_SUPPORT_RPCS.resolveEmergencyChecklist, {
        p_checklist_id: checklistId,
        p_expected_attempt_id: attemptId,
      }, { keep: "lasting" });
    },
    async createAccommodation(actor, input) {
      ensureReadable(actor);
      const send = () => mutate(actor, MEMBER_SUPPORT_RPCS.createAccommodation, {
        p_request_type: input.requestType,
        p_description: input.description,
      }, { keep: "lasting" });
      const request = await send();
      // The first try had arrived although its answer was lost, and that request
      // was withdrawn or denied since: this one is new, so it goes under a key of
      // its own. One still open or approved is the answer (the page says which).
      return ["withdrawn", "denied"].includes(request?.status) ? send() : request;
    },
    async transitionAccommodation(actor, input) {
      ensureReadable(actor);
      if (input.status !== "withdrawn") ensureStaff(actor);
      return mutate(actor, MEMBER_SUPPORT_RPCS.transitionAccommodation, {
        p_request_id: input.requestId,
        p_status: input.status,
        p_staff_note: input.staffNote || "",
      });
    },
    async listAccommodationHistory(actor, requestId) {
      ensureReadable(actor);
      return normalizeAccommodationHistory(await rpc(client, MEMBER_ACCOMMODATION_HISTORY_RPC, { p_request_id: requestId }));
    },
    async listAccommodationHistoryReasons(actor, requestId) {
      ensureReadable(actor);
      return normalizeAccommodationHistoryReasons(await rpc(client, MEMBER_ACCOMMODATION_HISTORY_REASONS_RPC, { p_request_id: requestId }, apiOrigin));
    },
    async recordHrContact(actor, input) {
      ensureReadable(actor);
      return mutate(actor, MEMBER_SUPPORT_RPCS.recordHrContact, {
        p_member_user_id: input.memberUserId || null,
        p_channel: input.channel,
        p_purpose: input.purpose,
        p_disposition: input.disposition,
        p_note: input.note || "",
        p_occurred_at: input.occurredAt || new Date().toISOString(),
        p_follow_up_on: input.followUpOn || null,
      }, { keep: "lasting" });
    },
    // `seen`: the stored directory read just before this save, null when there is
    // none. The database refuses the save (PT409) when a newer one is stored, or
    // when another organization is selected by now.
    async saveHrDirectory(actor, input, seen) {
      ensureStaff(actor);
      return mutate(actor, MEMBER_SUPPORT_RPCS.saveHrDirectory, {
        p_name: input.name || "",
        p_title: input.title || "",
        p_department: input.department || "",
        p_email: input.email || "",
        p_phone: input.phone || "",
        p_hours: input.hours || "",
        p_notes: input.notes || "",
        p_enabled: input.enabled !== false,
      }, { shown: seen === undefined ? null : {
        p_expected_organization_id: normalizeMemberSupportActor(actor).selectedOrganizationId,
        p_expected_updated_at: seen?.stamp ?? null,
      } });
    },
    async saveOnboardingStep(actor, input) {
      ensureStaff(actor);
      return mutate(actor, MEMBER_SUPPORT_RPCS.saveOnboardingStep, {
        p_step_id: input.stepId || null,
        p_title: input.title,
        p_description: input.description || "",
        p_position: Number(input.position || 0),
        p_active: input.active !== false,
      }, { expected: input.seen });
    },
    /**
     * @param {unknown} actor
     * @param {string | null} [memberUserId]
     */
    async startOnboarding(actor, memberUserId = null) {
      ensureReadable(actor);
      if (memberUserId && memberUserId !== normalizeMemberSupportActor(actor).userId) ensureStaff(actor);
      return mutate(actor, MEMBER_SUPPORT_RPCS.startOnboarding, { p_member_user_id: memberUserId });
    },
    async completeOnboardingStep(actor, stepId) {
      ensureReadable(actor);
      return mutate(actor, MEMBER_SUPPORT_RPCS.completeOnboardingStep, { p_step_id: stepId });
    },
    // REQ-UG-ONBOARDING-AUTO-ASSIGN-AND-STEWARD-OVERSIGHT-20261001: staff
    // roster with the stalled flag, and audited complete / skip / reset.
    async loadOnboardingOversight(actor) {
      ensureStaff(actor);
      return normalizeOnboardingOversight(await rpc(client, MEMBER_ONBOARDING_OVERSIGHT_RPCS.load, undefined, apiOrigin));
    },
    /**
     * @param {unknown} actor
     * @param {{ planId: string, action: "complete" | "skip" | "reset", stepId?: string | null, reason?: string | null }} input
     */
    async updateMemberOnboarding(actor, input) {
      ensureStaff(actor);
      if (!ONBOARDING_OVERSIGHT_ACTIONS.includes(input?.action) || typeof input?.planId !== "string") {
        throw Object.assign(new Error("invalid onboarding change"), { code: "22023" });
      }
      // REQ-UG-ONBOARDING-ADMIN-SERVER-GAPS-20261104: a skip carries
      // its reason; the server refuses one without.
      const result = await mutate(actor, MEMBER_ONBOARDING_OVERSIGHT_RPCS.update, {
        p_plan_id: input.planId,
        p_action: input.action,
        p_step_id: input.action === "reset" ? null : input.stepId ?? null,
        p_reason: input.action === "skip" ? String(input.reason ?? "").trim() || null : null,
      });
      // A reset the server applied reverses this plan's earlier complete and
      // skip writes, so a redo of one is a new write.
      if (input.action === "reset") {
        retirePending(({ name, args }) => name === MEMBER_ONBOARDING_OVERSIGHT_RPCS.update && args.p_plan_id === input.planId);
      }
      return result;
    },
    /** One reminder to a stalled member; the server enforces once a day and the member's opt-out. */
    async sendOnboardingReminder(actor, planId) {
      ensureStaff(actor);
      if (typeof planId !== "string") throw Object.assign(new Error("invalid onboarding reminder"), { code: "22023" });
      return mutate(actor, MEMBER_ONBOARDING_OVERSIGHT_RPCS.remind, { p_plan_id: planId });
    },
    async createMentorshipPair(actor, input) {
      ensureStaff(actor);
      return mutate(actor, MEMBER_SUPPORT_RPCS.createMentorshipPair, {
        p_mentor_user_id: input.mentorUserId,
        p_mentee_user_id: input.menteeUserId,
        p_started_on: input.startedOn || null,
      });
    },
    async transitionMentorshipPair(actor, input) {
      ensureStaff(actor);
      return mutate(actor, MEMBER_SUPPORT_RPCS.transitionMentorshipPair, {
        p_pair_id: input.pairId,
        p_status: input.status,
        p_outcome: input.outcome || "",
      });
    },
    async addMentorshipNote(actor, input) {
      ensureReadable(actor);
      return mutate(actor, MEMBER_SUPPORT_RPCS.addMentorshipNote, {
        p_pair_id: input.pairId,
        p_body: input.body,
      });
    },
    async saveMentorshipGoal(actor, input) {
      ensureReadable(actor);
      return mutate(actor, MEMBER_SUPPORT_RPCS.saveMentorshipGoal, {
        p_pair_id: input.pairId,
        p_goal_id: input.goalId || null,
        p_title: input.title,
        p_completed: Boolean(input.completed),
      });
    },
    async listHandoffs(actor, input = {}) {
      ensureStaff(actor);
      // The server answers by every role a person holds, not by the
      // worn one. For the chapter Steward's hat an organization role's answer,
      // with other people's handoffs in it, is no answer: the person finds
      // their own, and those, under that other role. Their roles decide it; the
      // rows only catch a role this session does not know of yet.
      const organizationHat = canConfigureMemberSupport(actor);
      const underAnotherRole = () => Object.assign(new Error("handoffs of another role"), { code: "42501" });
      if (!organizationHat && normalizeMemberSupportActor(actor).organizationRoles.length > 0) throw underAnotherRole();
      const page = normalizeMemberHandoffs(await rpc(client, MEMBER_SUPPORT_RPCS.listHandoffs, {
        p_query: input.query || null,
        p_status: input.status || null,
        p_before_created_at: input.beforeCreatedAt || null,
        p_before_id: input.beforeId || null,
        p_limit: input.limit || 20,
      }));
      if (!organizationHat && page.items.some((item) => item.direction === "overseen")) throw underAnotherRole();
      return rememberHandoffs(page);
    },
    async searchHandoffMembers(actor, query) {
      ensureStaff(actor);
      return rpc(client, MEMBER_SUPPORT_RPCS.searchHandoffMembers, { p_query: query });
    },
    async searchHandoffStewards(actor, query) {
      ensureStaff(actor);
      return rpc(client, MEMBER_SUPPORT_RPCS.searchHandoffStewards, { p_query: query });
    },
    async initiateHandoff(actor, input) {
      ensureStaff(actor);
      return mutate(actor, MEMBER_SUPPORT_RPCS.initiateHandoff, {
        p_member_user_id: input.memberUserId,
        p_to_steward_id: input.toStewardId,
        p_note: input.note || "",
      });
    },
    async acknowledgeHandoff(actor, handoffId) {
      ensureStaff(actor);
      return rpc(client, MEMBER_SUPPORT_RPCS.acknowledgeHandoff, { p_handoff_id: handoffId });
    },
    async declineHandoff(actor, handoffId) {
      ensureStaff(actor);
      const result = await rpc(client, MEMBER_SUPPORT_RPCS.declineHandoff, { p_handoff_id: handoffId });
      retireInitiateFor(handoffId);
      return result;
    },
    async cancelHandoff(actor, handoffId) {
      ensureStaff(actor);
      const result = await rpc(client, MEMBER_SUPPORT_RPCS.cancelHandoff, { p_handoff_id: handoffId });
      retireInitiateFor(handoffId);
      return result;
    },
  };
}
