import { describe, expect, it, vi } from "vitest";
import {
  createCoordinatorPeopleApi,
  createOrganizerPeopleSetupApi,
} from "../src/features/organizerPeople/api.js";

function mockClient(impl) {
  return { rpc: vi.fn(impl) };
}

describe("Coordinator People live G8 RPC adapters (#13238)", () => {
  it("returns null when no Supabase RPC client is supplied", () => {
    expect(createCoordinatorPeopleApi(null)).toBeNull();
    expect(createCoordinatorPeopleApi({})).toBeNull();
    expect(createOrganizerPeopleSetupApi(null)).toBeNull();
    expect(createOrganizerPeopleSetupApi({})).toBeNull();
  });

  it("maps all coordinator read/write/history/add RPCs and normalizes filterCounts without inventing counts", async () => {
    const client = mockClient(async (fn) => {
      if (fn === "list_coordinator_people_lists") {
        return { data: [{ id: "list-1", name: "Welcome", chapterId: "ch-1", revision: 1, timeZone: "America/Chicago", chapters: [{ value: "ch-1", label: "North" }], stages: [{ id: "st-1", en: "Contacted", es: "Contactado" }] }], error: null };
      }
      if (fn === "get_coordinator_people_page") {
        return {
          data: {
            people: [{ id: "m-1", name: "Amina Reed", role: "Member", chapterId: "ch-1", chapter: "North", stageId: "st-1", lastContactAt: "2026-12-08T18:00:00Z", nextStep: "Call back", needsFollowUp: true, revision: 2, timeZone: "America/Chicago" }],
            nextCursor: "m-1",
            filterCounts: { total: 60, chapters: { "ch-1": 60 }, stages: { "st-1": 30, unassigned: 30 }, followUp: null },
            goal: { completed: 30, target: 50 },
            privacyReason: null,
          },
          error: null,
        };
      }
      if (fn === "get_coordinator_people_person") {
        return { data: { id: "m-1", stageId: "st-1", lastContactAt: null, nextStep: "Fresh", needsFollowUp: false, revision: 3 }, error: null };
      }
      if (fn === "update_coordinator_people_current") {
        return { data: { id: "m-1", stageId: "st-1", lastContactAt: "2026-12-10T18:00:00Z", nextStep: "Fresh", needsFollowUp: true, revision: 4 }, error: null };
      }
      if (fn === "get_coordinator_people_history") {
        return {
          data: {
            entries: [{ id: "h-1", kind: "contact", recordedAt: "2026-12-10T18:00:00Z", nextStep: null }],
            nextCursor: { before: "2026-12-10T18:00:00Z", id: "h-1" },
          },
          error: null,
        };
      }
      if (fn === "search_coordinator_people_candidates") {
        return { data: [{ userId: "m-2", fullName: "Luis Chen", chapterName: "North" }], error: null };
      }
      if (fn === "add_coordinator_people_member") {
        return { data: { id: "m-2", stageId: null, lastContactAt: null, nextStep: "", needsFollowUp: false, revision: 1 }, error: null };
      }
      throw new Error(`unexpected rpc ${fn}`);
    });

    const api = createCoordinatorPeopleApi(client);
    await expect(api.searchCandidates({ listId: "list-1", query: "Lu" })).resolves.toEqual([{ userId: "m-2", fullName: "Luis Chen", chapterName: "North" }]);
    expect(client.rpc).toHaveBeenCalledWith("search_coordinator_people_candidates", { p_list: "list-1", p_query: "Lu" });
    const lists = await api.loadLists();
    expect(lists).toHaveLength(1);
    expect(client.rpc).toHaveBeenCalledWith("list_coordinator_people_lists");

    const page = await api.loadPage({ listId: "list-1", chapter: "ch-1", stage: "st-1", followUp: true, cursor: "m-0" });
    expect(client.rpc).toHaveBeenCalledWith("get_coordinator_people_page", {
      p_list: "list-1",
      p_filters: { chapter: "ch-1", stage: "st-1", followUp: true, cursor: "m-0" },
    });
    expect(page.filterCounts).toEqual({
      total: 60,
      chapter: { "ch-1": 60 },
      stage: { "st-1": 30, unassigned: 30 },
      needsFollowUp: null,
    });
    expect(page.goal).toEqual({ completed: 30, target: 50 });
    expect(page.nextCursor).toBe("m-1");

    const person = await api.loadPerson({ listId: "list-1", memberId: "m-1" });
    expect(client.rpc).toHaveBeenCalledWith("get_coordinator_people_person", { p_list: "list-1", p_member: "m-1" });
    expect(person.revision).toBe(3);

    await api.saveCurrent({
      listId: "list-1",
      memberId: "m-1",
      expectedRevision: 3,
      requestId: "req-1",
      changes: { stageId: "st-1", nextStep: "Fresh", needsFollowUp: true },
      recordContact: true,
    });
    expect(client.rpc).toHaveBeenCalledWith("update_coordinator_people_current", {
      p_update: {
        listId: "list-1",
        memberId: "m-1",
        expectedRevision: 3,
        requestId: "req-1",
        changes: { stageId: "st-1", nextStep: "Fresh", needsFollowUp: true },
        recordContact: true,
      },
    });

    const history = await api.loadHistory({ listId: "list-1", memberId: "m-1", before: "2026-12-11T00:00:00Z", beforeId: "h-2" });
    expect(client.rpc).toHaveBeenCalledWith("get_coordinator_people_history", {
      p_list: "list-1",
      p_member: "m-1",
      p_before: "2026-12-11T00:00:00Z",
      p_before_id: "h-2",
    });
    expect(history.entries).toHaveLength(1);
    expect(history.nextCursor).toEqual({ before: "2026-12-10T18:00:00Z", id: "h-1" });

    const added = await api.addMember({ listId: "list-1", memberId: "m-2" });
    expect(client.rpc).toHaveBeenCalledWith("add_coordinator_people_member", { p_list: "list-1", p_member: "m-2" });
    expect(added.id).toBe("m-2");
    expect(client.rpc).not.toHaveBeenCalledWith("list_case_member_candidates", expect.anything());
  });

  it("handles empty/null payloads and propagates error metadata across coordinator RPCs", async () => {
    const emptyClient = mockClient(async () => ({ data: null, error: null }));
    const emptyApi = createCoordinatorPeopleApi(emptyClient);
    expect(await emptyApi.loadLists()).toEqual([]);
    expect(await emptyApi.loadPage({ listId: "list-1" })).toEqual({
      people: [],
      nextCursor: null,
      filterCounts: null,
      goal: null,
      privacyReason: null,
    });
    expect(await emptyApi.loadHistory({ listId: "list-1", memberId: "m-1" })).toEqual({ entries: [], nextCursor: null });

    const failClient = mockClient(async (fn) => {
      if (fn === "update_coordinator_people_current") {
        return { data: null, error: { code: "PT409", status: 409, details: "people_changed", hint: "reload" } };
      }
      return { data: null, error: { code: "42501", message: "people access refused" } };
    });
    const failApi = createCoordinatorPeopleApi(failClient);
    await expect(failApi.loadLists()).rejects.toMatchObject({ code: "42501" });
    await expect(failApi.loadPage({ listId: "list-1" })).rejects.toMatchObject({ code: "42501" });
    await expect(failApi.loadPerson({ listId: "list-1", memberId: "m-1" })).rejects.toMatchObject({ code: "42501" });
    await expect(failApi.saveCurrent({ listId: "list-1", memberId: "m-1", expectedRevision: 1, requestId: "r", changes: {}, recordContact: false }))
      .rejects.toMatchObject({ code: "PT409", status: 409, details: "people_changed", hint: "reload" });
    await expect(failApi.loadHistory({ listId: "list-1", memberId: "m-1" })).rejects.toMatchObject({ code: "42501" });
    await expect(failApi.addMember({ listId: "list-1", memberId: "m-1" })).rejects.toMatchObject({ code: "42501" });
  });

  it("maps all admin setup, archive list, archive policy and archive hold RPCs without exposing content readers", async () => {
    const setupData = {
      chapters: [{ id: "ch-1", name: "North", timeZone: "America/Chicago" }],
      lists: [{ id: "list-1", name: "Welcome", chapterId: "ch-1", revision: 2, timeZone: "America/Chicago", chapters: [{ value: "ch-1", label: "North" }], stages: [{ id: "st-1", en: "Contacted", es: "Contactado" }], goal: null }],
    };
    const client = mockClient(async (fn) => {
      if (fn === "get_coordinator_people_setup") return { data: setupData, error: null };
      if (fn === "save_coordinator_people_setup") return { data: setupData.lists[0], error: null };
      if (fn === "archive_coordinator_people_list") return { data: null, error: null };
      if (fn === "get_coordinator_people_archive_policy") return { data: { years: 3, confirmed: false, confirmedAt: null }, error: null };
      if (fn === "save_coordinator_people_archive_policy") return { data: { years: 5, confirmed: true, confirmedAt: "2026-12-14T12:00:00Z" }, error: null };
      if (fn === "get_coordinator_people_archive_hold") return { data: { listId: "list-1", memberId: "m-1", held: false, placedAt: null, releasedAt: null }, error: null };
      if (fn === "set_coordinator_people_archive_hold") return { data: { listId: "list-1", memberId: "m-1", held: true, placedAt: "2026-12-14T12:00:00Z", releasedAt: null }, error: null };
      if (fn === "admin_search_members") return { data: [{ userId: "m-1", fullName: "Amina Reed", chapterName: "North" }], error: null };
      throw new Error(`unexpected rpc ${fn}`);
    });

    const api = createOrganizerPeopleSetupApi(client);
    expect(api).not.toHaveProperty("loadLists");
    expect(api).not.toHaveProperty("loadPage");
    expect(api).not.toHaveProperty("loadPerson");
    expect(api).not.toHaveProperty("loadHistory");
    expect(api).not.toHaveProperty("saveCurrent");
    expect(api).not.toHaveProperty("addMember");

    const loaded = await api.loadSetup();
    expect(loaded).toEqual(setupData);

    const saved = await api.saveSetup({
      id: "list-1",
      expectedRevision: 1,
      requestId: "req-setup",
      name: "Welcome",
      chapterId: "ch-1",
      stages: [{ id: "st-1", en: "Contacted", es: "Contactado" }, { id: null, en: "Invited", es: "Invitado" }],
      goal: { target: 50, startOn: "2026-12-01", endOn: "2026-12-31", timeZone: "America/Chicago" },
    });
    expect(client.rpc).toHaveBeenCalledWith("save_coordinator_people_setup", {
      p_setup: {
        id: "list-1",
        expectedRevision: 1,
        requestId: "req-setup",
        name: "Welcome",
        chapterId: "ch-1",
        stages: [{ id: "st-1", en: "Contacted", es: "Contactado" }, { en: "Invited", es: "Invitado" }],
        goal: { target: 50, startOn: "2026-12-01", endOn: "2026-12-31" },
      },
    });
    expect(saved).toEqual({ ...setupData, savedListId: "list-1" });

    const created = await api.saveSetup({
      requestId: "req-new",
      name: "Brand new",
      chapterId: "ch-1",
      stages: [],
      goal: null,
    });
    expect(created.savedListId).toBe("list-1");

    const archived = await api.archiveList({ listId: "list-1" });
    expect(client.rpc).toHaveBeenCalledWith("archive_coordinator_people_list", { p_list: "list-1" });
    expect(archived).toEqual({ ...setupData, savedListId: "" });

    const policy = await api.loadArchivePolicy();
    expect(policy).toEqual({ years: 3, confirmed: false, confirmedAt: null });

    const savedPolicy = await api.saveArchivePolicy({ years: 5, confirm: true });
    expect(client.rpc).toHaveBeenCalledWith("save_coordinator_people_archive_policy", { p_years: 5, p_confirm: true });
    expect(savedPolicy.confirmed).toBe(true);

    const members = await api.searchMembers("Amina");
    expect(client.rpc).toHaveBeenCalledWith("admin_search_members", { p_query: "Amina" });
    expect(members).toEqual([{ userId: "m-1", fullName: "Amina Reed", chapterName: "North" }]);

    const hold = await api.loadArchiveHold({ listId: "list-1", memberId: "m-1" });
    expect(client.rpc).toHaveBeenCalledWith("get_coordinator_people_archive_hold", { p_list: "list-1", p_member: "m-1" });
    expect(hold.held).toBe(false);

    const placed = await api.setArchiveHold({ listId: "list-1", memberId: "m-1", held: true });
    expect(client.rpc).toHaveBeenCalledWith("set_coordinator_people_archive_hold", { p_list: "list-1", p_member: "m-1", p_held: true });
    expect(placed.held).toBe(true);
  });

  it("handles empty admin payloads and error propagation on all setup RPCs", async () => {
    const emptyClient = mockClient(async (fn) => {
      if (fn === "admin_search_members") return { data: "not-an-array", error: null };
      return { data: null, error: null };
    });
    const emptyApi = createOrganizerPeopleSetupApi(emptyClient);
    expect(await emptyApi.loadSetup()).toEqual({ chapters: [], lists: [] });
    expect(await emptyApi.loadArchivePolicy()).toEqual({ years: 3, confirmed: false, confirmedAt: null });
    expect(await emptyApi.saveArchivePolicy({ years: 2, confirm: false })).toEqual({ years: 2, confirmed: false, confirmedAt: null });
    expect(await emptyApi.saveSetup({ requestId: "r", name: "N", chapterId: "c" })).toEqual({ chapters: [], lists: [], savedListId: "" });
    expect(await emptyApi.searchMembers("ab")).toEqual([]);

    const failClient = mockClient(async () => ({ data: null, error: { code: "42501", message: "people setup refused" } }));
    const failApi = createOrganizerPeopleSetupApi(failClient);
    await expect(failApi.loadSetup()).rejects.toMatchObject({ code: "42501" });
    await expect(failApi.saveSetup({ requestId: "r", name: "N", chapterId: "c" })).rejects.toMatchObject({ code: "42501" });
    await expect(failApi.archiveList({ listId: "l" })).rejects.toMatchObject({ code: "42501" });
    await expect(failApi.loadArchivePolicy()).rejects.toMatchObject({ code: "42501" });
    await expect(failApi.saveArchivePolicy({ years: 3, confirm: true })).rejects.toMatchObject({ code: "42501" });
    await expect(failApi.loadArchiveHold({ listId: "l", memberId: "m" })).rejects.toMatchObject({ code: "42501" });
    await expect(failApi.setArchiveHold({ listId: "l", memberId: "m", held: true })).rejects.toMatchObject({ code: "42501" });
  });
});
