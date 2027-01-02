import { attemptIn, expectedTries, isUnknownCall, refusalAsStop } from "../../lib/expectedSave.js";
import { MEMBER_OPERATIONS_RPCS } from "./contract.js";
import {
  canManageMemberOperations,
  normalizeMemberOperationsWorkspace,
} from "./authorization.js";

function requireAdmin(actor) {
  if (!canManageMemberOperations(actor)) {
    throw Object.assign(new Error("admin role and MFA required"), { code: "42501" });
  }
}

function requireClient(client) {
  if (!client?.rpc) throw Object.assign(new Error("member operations unavailable"), { code: "PGRST202" });
  return client;
}

async function rpc(client, name, args, expected = null) {
  let result;
  for (const fields of expectedTries(args, expected)) {
    result = await requireClient(client).rpc(name, fields);
    if (!isUnknownCall(result)) break;
  }
  refusalAsStop(result);
  if (result?.error) throw result.error;
  return result?.data ?? null;
}

function randomUUID() {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  throw Object.assign(new Error("secure id generator unavailable"), { code: "UUID_UNAVAILABLE" });
}

function unavailable(error) {
  const code = String(error?.code || error?.status || "");
  const message = String(error?.message || error || "");
  if (code === "PGRST202" || code === "42883" || /does not exist|could not find the function/i.test(message)) return "unavailable";
  if (code === "42501" && /mfa required/i.test(message)) return "mfa_required";
  if (code === "42501") return "unauthorized";
  return "error";
}

export function createMemberOperationsAdapter(client, { randomUUID: uuid = randomUUID } = {}) {
  // A save of an item that is already there is named by its key (`seen.save`), so
  // the server finds its receipt when the answer was lost.
  const mutate = (name, args = {}, idempotencyKey = uuid(), expected = null) => rpc(client, name, { ...args, p_idempotency_key: idempotencyKey }, expected);
  return {
    requestedRpcs: MEMBER_OPERATIONS_RPCS,
    newImportKey: uuid,
    async load(actor) {
      if (!canManageMemberOperations(actor)) {
        // An otherwise authorized Admin awaiting MFA already wears the right
        // hat. Explain the missing check without relaxing it or issuing a read.
        return { state: canManageMemberOperations({ ...actor, mfaSatisfied: true }) ? "mfa_required" : "unauthorized" };
      }
      try {
        return normalizeMemberOperationsWorkspace(await rpc(client, MEMBER_OPERATIONS_RPCS.workspace), actor);
      } catch (error) {
        return { state: unavailable(error) };
      }
    },
    // The stored welcome campaigns, for the check just before a change.
    // A read that fails throws, so the change is never made on an older copy.
    async readWelcomeCampaigns(actor) {
      requireAdmin(actor);
      const workspace = normalizeMemberOperationsWorkspace(await rpc(client, MEMBER_OPERATIONS_RPCS.workspace), actor);
      if (workspace.state !== "ready") throw new Error("member operations unavailable");
      return workspace.campaigns;
    },
    async listDirectory(actor, input = {}) {
      requireAdmin(actor);
      return rpc(client, MEMBER_OPERATIONS_RPCS.directory, {
        p_query: input.query || null,
        p_after_name: input.afterName || null,
        p_after_id: input.afterId || null,
        p_limit: input.limit || 25,
      });
    },
    async loadProfile(actor, memberUserId) {
      requireAdmin(actor);
      return rpc(client, MEMBER_OPERATIONS_RPCS.profile, { p_member_user_id: memberUserId });
    },
    async saveProfile(actor, input) {
      requireAdmin(actor);
      return mutate(MEMBER_OPERATIONS_RPCS.saveProfile, {
        p_member_user_id: input.memberUserId,
        p_expected_version: Number(input.expectedVersion || 0),
        p_fields: input.fields || {},
      });
    },
    async bulkUpdateProfiles(actor, input) {
      requireAdmin(actor);
      return mutate(MEMBER_OPERATIONS_RPCS.bulkUpdateProfiles, {
        p_member_user_ids: input.memberUserIds || [], p_field: input.field, p_value: input.value ?? null,
      });
    },
    async saveWelcomeCampaign(actor, input) {
      requireAdmin(actor);
      return mutate(MEMBER_OPERATIONS_RPCS.saveWelcomeCampaign, {
        p_campaign_id: input.campaignId || null, p_name: input.name, p_state: input.state || "draft",
      }, input.seen?.save, input.seen && { name: input.seen.name, state: input.seen.state, ...attemptIn(input.seen) });
    },
    async listWelcomeEnrollments(actor, input) {
      requireAdmin(actor);
      return rpc(client, MEMBER_OPERATIONS_RPCS.welcomeEnrollments, {
        p_campaign_id: input.campaignId,
        p_before_enrolled_at: input.beforeEnrolledAt || null,
        p_before_id: input.beforeId || null,
        p_limit: input.limit || 10,
      });
    },
    async saveWelcomeStep(actor, input) {
      requireAdmin(actor);
      return mutate(MEMBER_OPERATIONS_RPCS.saveWelcomeStep, {
        p_campaign_id: input.campaignId, p_step_id: input.stepId || null, p_position: Number(input.position || 0),
        p_delay_days: Number(input.delayDays || 0), p_locale: input.locale || "en", p_subject: input.subject,
        p_body: input.body, p_active: input.active !== false,
      }, input.seen?.save, input.seen && {
        position: Number(input.seen.position), delay_days: Number(input.seen.delayDays), locale: input.seen.locale,
        subject: input.seen.subject, body: input.seen.body, active: input.seen.active, ...attemptIn(input.seen),
      });
    },
    async enrollWelcome(actor, input) {
      requireAdmin(actor);
      return mutate(MEMBER_OPERATIONS_RPCS.enrollWelcome, { p_campaign_id: input.campaignId, p_member_user_id: input.memberUserId });
    },
    async transitionWelcome(actor, input) {
      requireAdmin(actor);
      return mutate(MEMBER_OPERATIONS_RPCS.transitionWelcome, { p_enrollment_id: input.enrollmentId, p_state: input.state }, input.seen?.save, input.seen && { state: input.seen.state, ...attemptIn(input.seen) });
    },
    async queueWelcome(actor) {
      requireAdmin(actor);
      return mutate(MEMBER_OPERATIONS_RPCS.queueWelcome);
    },
    async stageImport(actor, input) {
      requireAdmin(actor);
      return mutate(MEMBER_OPERATIONS_RPCS.stageImport, {
        p_kind: input.kind, p_filename: input.filename, p_mapping: input.mapping || {}, p_rows: input.rows || [],
      }, input.idempotencyKey || undefined);
    },
    // Which batch, if any, the server kept for one stage key: an id
    // with its state ('missing' when that batch no longer exists), or null.
    async findImportBatch(actor, idempotencyKey) {
      requireAdmin(actor);
      return rpc(client, MEMBER_OPERATIONS_RPCS.findImportBatch, { p_idempotency_key: idempotencyKey });
    },
    async listImports(actor, input = {}) {
      requireAdmin(actor);
      return rpc(client, MEMBER_OPERATIONS_RPCS.importBatches, {
        p_before_created_at: input.beforeCreatedAt || null,
        p_before_id: input.beforeId || null,
        p_limit: input.limit || 10,
      });
    },
    async validateImport(actor, batchId) {
      requireAdmin(actor);
      return mutate(MEMBER_OPERATIONS_RPCS.validateImport, { p_batch_id: batchId });
    },
    async commitImport(actor, batchId) {
      requireAdmin(actor);
      return mutate(MEMBER_OPERATIONS_RPCS.commitImport, { p_batch_id: batchId });
    },
    async archiveImport(actor, batchId) {
      requireAdmin(actor);
      return mutate(MEMBER_OPERATIONS_RPCS.archiveImport, { p_batch_id: batchId });
    },
    async listArchivedImports(actor, cursor) {
      requireAdmin(actor);
      return rpc(client, MEMBER_OPERATIONS_RPCS.archivedImports, {
        p_before_archived_at: cursor?.archivedAt ?? null,
        p_before_id: cursor?.id ?? null,
      });
    },
    async restoreImport(actor, batch) {
      requireAdmin(actor);
      return mutate(MEMBER_OPERATIONS_RPCS.restoreImport, {
        p_batch_id: batch.id, p_expected_archived_at: batch.archivedAt,
      });
    },
  };
}
