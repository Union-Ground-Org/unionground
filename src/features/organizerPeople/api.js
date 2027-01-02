// Live website RPC adapters for Coordinator People against the G8
// migrations (20261211151500_coordinator_people_lifecycle.sql and
// 20261211153000_coordinator_people_timeline.sql).
//
// Authority split:
// - createCoordinatorPeopleApi: Coordinator content reads/writes/history only.
// - createOrganizerPeopleSetupApi: Organization-admin configuration, archive
// window policy and metadata-only archive holds; never exposes any content
// reader.

import { adminSearchMembers } from "../../lib/memberApi.js";

function rpcError(error, fallback) {
  const err = new Error(error?.message || fallback);
  if (error?.code !== undefined) err.code = error.code;
  if (error?.status !== undefined) err.status = error.status;
  if (error?.details !== undefined) err.details = error.details;
  if (error?.hint !== undefined) err.hint = error.hint;
  return err;
}

function normalizeFilterCounts(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    total: raw.total ?? null,
    chapter: raw.chapters && typeof raw.chapters === "object" ? raw.chapters : null,
    stage: raw.stages && typeof raw.stages === "object" ? raw.stages : null,
    needsFollowUp: raw.followUp ?? null,
  };
}

// What search_coordinator_people_candidates answers at most.
export const PEOPLE_SEARCH_LIMIT = 20;

export function createCoordinatorPeopleApi(client) {
  if (!client || typeof client.rpc !== "function") return null;
  return {
    async loadLists() {
      const { data, error } = await client.rpc("list_coordinator_people_lists");
      if (error) throw rpcError(error, "Load people lists");
      return Array.isArray(data) ? data : [];
    },
    async loadPage({ listId, chapter = null, stage = null, followUp = false, cursor = null }) {
      const filters = {};
      if (chapter) filters.chapter = chapter;
      if (stage) filters.stage = stage;
      if (followUp) filters.followUp = true;
      if (cursor) filters.cursor = cursor;
      const { data, error } = await client.rpc("get_coordinator_people_page", {
        p_list: listId,
        p_filters: filters,
      });
      if (error) throw rpcError(error, "Load people page");
      return {
        people: Array.isArray(data?.people) ? data.people : [],
        nextCursor: data?.nextCursor ?? null,
        filterCounts: normalizeFilterCounts(data?.filterCounts),
        goal: data?.goal ?? null,
        privacyReason: data?.privacyReason ?? null,
      };
    },
    async loadPerson({ listId, memberId }) {
      const { data, error } = await client.rpc("get_coordinator_people_person", {
        p_list: listId,
        p_member: memberId,
      });
      if (error) throw rpcError(error, "Load person record");
      return data;
    },
    async saveCurrent({ listId, memberId, expectedRevision, requestId, changes, recordContact }) {
      const p_update = {
        listId,
        memberId,
        expectedRevision,
        requestId,
        changes: {
          stageId: changes?.stageId ?? null,
          nextStep: String(changes?.nextStep ?? ""),
          needsFollowUp: Boolean(changes?.needsFollowUp),
        },
        recordContact: Boolean(recordContact),
      };
      const { data, error } = await client.rpc("update_coordinator_people_current", { p_update });
      if (error) throw rpcError(error, "Update person record");
      return data;
    },
    async loadHistory({ listId, memberId, before = null, beforeId = null }) {
      const { data, error } = await client.rpc("get_coordinator_people_history", {
        p_list: listId,
        p_member: memberId,
        p_before: before ?? null,
        p_before_id: beforeId ?? null,
      });
      if (error) throw rpcError(error, "Load contact timeline");
      return {
        entries: Array.isArray(data?.entries) ? data.entries : [],
        nextCursor: data?.nextCursor ?? null,
      };
    },
    async addMember({ listId, memberId }) {
      const { data, error } = await client.rpc("add_coordinator_people_member", {
        p_list: listId,
        p_member: memberId,
      });
      if (error) throw rpcError(error, "Add member to list");
      return data;
    },
    // The members of the list's chapter whose name holds the query, by name,
    // at most PEOPLE_SEARCH_LIMIT. The database answers whoever may open the
    // list; never fall back to case-intake search, which has a wider reach.
    async searchCandidates({ listId, query }) {
      const { data, error } = await client.rpc("search_coordinator_people_candidates", { p_list: listId, p_query: query });
      if (error) throw rpcError(error, "Search members for the list");
      if (!Array.isArray(data)) throw new Error("Member search answered nothing readable");
      return data;
    },
  };
}

export function createOrganizerPeopleSetupApi(client) {
  if (!client || typeof client.rpc !== "function") return null;
  async function loadSetup() {
    const { data, error } = await client.rpc("get_coordinator_people_setup");
    if (error) throw rpcError(error, "Load list setup");
    return {
      chapters: Array.isArray(data?.chapters) ? data.chapters : [],
      lists: Array.isArray(data?.lists) ? data.lists : [],
    };
  }
  return {
    loadSetup,
    async saveSetup({ id = null, expectedRevision = null, requestId, name, chapterId, stages = [], goal = null }) {
      const p_setup = {
        ...(id ? { id, expectedRevision } : {}),
        requestId,
        name,
        chapterId,
        stages: stages.map((stage) => ({
          ...(stage.id ? { id: stage.id } : {}),
          en: stage.en,
          es: stage.es,
        })),
        goal: goal ? { target: goal.target, startOn: goal.startOn, endOn: goal.endOn } : null,
      };
      const { data: saved, error } = await client.rpc("save_coordinator_people_setup", { p_setup });
      if (error) throw rpcError(error, "Save list setup");
      const refreshed = await loadSetup();
      return { ...refreshed, savedListId: saved?.id ?? id ?? "" };
    },
    async archiveList({ listId }) {
      const { error } = await client.rpc("archive_coordinator_people_list", { p_list: listId });
      if (error) throw rpcError(error, "Archive list");
      const refreshed = await loadSetup();
      return { ...refreshed, savedListId: "" };
    },
    async loadArchivePolicy() {
      const { data, error } = await client.rpc("get_coordinator_people_archive_policy");
      if (error) throw rpcError(error, "Load archive window");
      return {
        years: data?.years ?? 3,
        confirmed: Boolean(data?.confirmed),
        confirmedAt: data?.confirmedAt ?? null,
      };
    },
    async saveArchivePolicy({ years, confirm }) {
      const { data, error } = await client.rpc("save_coordinator_people_archive_policy", {
        p_years: years,
        p_confirm: Boolean(confirm),
      });
      if (error) throw rpcError(error, "Save archive window");
      return {
        years: data?.years ?? years,
        confirmed: Boolean(data?.confirmed),
        confirmedAt: data?.confirmedAt ?? null,
      };
    },
    async searchMembers(query) {
      const rows = await adminSearchMembers(client, query);
      return Array.isArray(rows) ? rows : [];
    },
    async loadArchiveHold({ listId, memberId }) {
      const { data, error } = await client.rpc("get_coordinator_people_archive_hold", {
        p_list: listId,
        p_member: memberId,
      });
      if (error) throw rpcError(error, "Load archive hold");
      return data;
    },
    async setArchiveHold({ listId, memberId, held }) {
      const { data, error } = await client.rpc("set_coordinator_people_archive_hold", {
        p_list: listId,
        p_member: memberId,
        p_held: Boolean(held),
      });
      if (error) throw rpcError(error, "Set archive hold");
      return data;
    },
  };
}
