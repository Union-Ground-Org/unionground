// #16347: due-this-week pages must work on both sides of the database rollout.
import { describe, expect, it, vi } from "vitest";
import { filterCoordinatorFocus, loadCoordinatorCases } from "../src/lib/memberApi.js";

function fakeClient(caseRows, stepDeadlines, applied = () => true) {
  const from = vi.fn((table) => {
    const chain = {
      select: vi.fn(() => chain),
      in: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      order: vi.fn(() => chain),
      range: vi.fn(async () => ({
        data: table === "casework_deadlines" ? stepDeadlines : [],
        error: null,
      })),
      then: (resolve, reject) => Promise.resolve({
        data: table === "casework_deadlines" ? stepDeadlines : [],
        error: null,
      }).then(resolve, reject),
    };
    return chain;
  });
  const rpc = vi.fn(async (name, args) => {
    if (name === "list_coordinator_due_cases") return { data: null, error: { code: "PGRST202" } };
    if (name === "list_my_coordinator_chapters") return applied()
      ? { data: [{ id: "chapter" }], error: null }
      : { data: null, error: { code: "PGRST202" } };
    if (name === "list_coordinator_cases") return { data: typeof caseRows === "function" ? caseRows(args) : caseRows, error: null };
    return { data: [], error: null };
  });
  return { from, rpc };
}

describe("coordinator due-this-week cursor and demo ordering (#16347)", () => {
  it("builds nextCursor from nextDeadline.dueOn for due focus (not the case's own later/null deadline)", async () => {
    const row = {
      id: "00000000-0000-4000-8000-000000000001",
      user_id: "00000000-0000-4000-8000-000000000099",
      chapter_id: "ch-1",
      organization_id: "org-1",
      reference: "GR-2026-1001",
      title: "Step due tomorrow",
      case_type: "Discipline",
      articles: "Art. 1",
      step: "Step 1",
      status: "active",
      deadline: "2027-03-15",
      time_zone: "America/New_York",
      created_at: "2026-12-01T12:00:00Z",
      updated_at: "2026-12-01T12:00:00Z",
    };
    const step = {
      id: "st-1",
      case_id: row.id,
      label: "Step 1 response",
      due_at: "2026-12-26T17:00:00Z",
      status: "active",
      time_zone: "America/New_York",
      kind: "response",
    };
    const client = fakeClient([row], [step]);
    const page = await loadCoordinatorCases(client, { focus: "due", limit: 1 }, "en");
    expect(page.nextCursor).toEqual({ deadline: "2026-12-26", id: row.id, dueOrder: "next" });

    // 'all' focus keeps the case's own deadline cursor.
    const allPage = await loadCoordinatorCases(client, { focus: "all", limit: 1 }, "en");
    expect(allPage.nextCursor).toEqual({ deadline: "2027-03-15", id: row.id });
  });

  it("reaches the 31st step-only case before apply and restarts on apply and undo", async () => {
    const rows = Array.from({ length: 31 }, (_, index) => ({
      id: String(index + 1).padStart(2, "0"), reference: String(index), user_id: "member",
      status: "active", deadline: null, time_zone: "America/New_York",
    }));
    const steps = rows.map(row => ({
      id: "step-" + row.id, case_id: row.id, due_at: "2026-12-26T17:00:00Z", status: "active",
      time_zone: "America/New_York", kind: "response",
    }));
    let applied = false;
    const client = fakeClient(({ p_after_id, p_after_deadline, p_limit }) => {
      // On Main all null dates follow any non-null cursor. After apply
      // these steps share one sort date and the id breaks the tie.
      const start = !p_after_id || (!applied && p_after_deadline) ? 0 : Number(p_after_id);
      return rows.slice(start, start + p_limit);
    }, steps, () => applied);
    const read = cursor => loadCoordinatorCases(client, { focus: "due", limit: 30, cursor });
    const old = await read(null);
    expect(old.nextCursor).toEqual({ deadline: null, id: "30", dueOrder: "case" });
    expect((await read(old.nextCursor)).cases.map(c => c.id)).toEqual(["31"]);
    applied = true;
    const current = await read(old.nextCursor);
    expect(current.restart).toBe(true);
    expect(current.cases[0].id).toBe("01");
    expect(current.nextCursor.deadline).toBe("2026-12-26");
    expect((await read(current.nextCursor)).cases.map(c => c.id)).toEqual(["31"]);
    applied = false;
    const restored = await read(current.nextCursor);
    expect(restored.restart).toBe(true);
    expect(restored.nextCursor).toEqual(old.nextCursor);
  });

  it("restarts when apply moves case 31 to the front during an empty continuation", async () => {
    const tomorrow = Array.from({ length: 30 }, (_, i) => ({
      id: String(i + 1), user_id: "member", status: "active", deadline: "2026-12-27", time_zone: "America/New_York",
    }));
    const today = { ...tomorrow[0], id: "31", deadline: null };
    const steps = [{ id: "step", case_id: today.id, due_at: "2026-12-26T17:00:00Z", status: "active", time_zone: today.time_zone }];
    let applied = false;
    const list = vi.fn(({ p_after_id, p_limit }) => {
      if (p_after_id) applied = true;
      const ordered = applied ? [today, ...tomorrow] : [...tomorrow, today];
      const start = ordered.findIndex(row => row.id === p_after_id) + 1;
      return ordered.slice(start, start + p_limit);
    });
    const client = fakeClient(list, steps, () => applied);
    const read = cursor => loadCoordinatorCases(client, { focus: "due", limit: 30, cursor });
    const first = await read(null);
    expect(first.nextCursor.id).toBe("30");
    const refreshed = await read(first.nextCursor);
    expect(refreshed.restart).toBe(true);
    expect(refreshed.cases[0].id).toBe("31");
    const last = await read(refreshed.nextCursor);
    expect(last.cases.map(row => row.id)).toEqual(["30"]);
    expect(last.nextCursor).toBeNull();
  });

  it("stops after one restart if the order changes again and lets the caller retry", async () => {
    let applied = false;
    const list = vi.fn(() => { applied = !applied; return []; });
    const client = fakeClient(list, [], () => applied);
    await expect(loadCoordinatorCases(client, { focus: "due", cursor: { id: "30", dueOrder: "case" } }))
      .rejects.toThrow(/order changed/i);
    expect(list).toHaveBeenCalledTimes(2);
  });

  describe("with the reader that names the day it sorted by (C1, C2)", () => {
    const days = { 1: "2026-12-26", 2: "2026-12-26", 3: "2026-12-27", 4: "2026-12-28", 5: "2026-12-29" };
    // As the database pages: strictly after the day and the id it is given.
    const paged = (state) => {
      const client = fakeClient([], []);
      const rest = client.rpc.getMockImplementation();
      client.rpc.mockImplementation(async (name, args) => {
        if (name !== "list_coordinator_due_cases") return rest(name, args);
        const rows = Object.entries(state).map(([id, due_on]) => ({ due_on, case_row: { id, user_id: "member", status: "active", deadline: "2027-03-15", time_zone: "America/New_York" } }))
          .sort((a, b) => a.due_on.localeCompare(b.due_on) || a.case_row.id.localeCompare(b.case_row.id))
          .filter((row) => !args.p_after_id || row.due_on > args.p_after_due || (row.due_on === args.p_after_due && row.case_row.id > args.p_after_id));
        return { data: rows.slice(0, args.p_limit), error: null };
      });
      return client;
    };
    const read = (client, cursor) => loadCoordinatorCases(client, { focus: "due", limit: 2, cursor });

    it("sends back the day the last row was sorted by, and asks no other reader", async () => {
      const client = paged({ ...days });
      const first = await read(client, null);
      expect(first).toMatchObject({ restart: false, nextCursor: { deadline: "2026-12-26", id: "2", dueOrder: "sorted" } });
      expect(first.cases.map((item) => item.id)).toEqual(["1", "2"]);
      const second = await read(client, first.nextCursor);
      expect(second.cases.map((item) => item.id)).toEqual(["3", "4"]);
      expect((await read(client, second.nextCursor))).toMatchObject({ nextCursor: null, restart: false });
      const names = client.rpc.mock.calls.map(([name]) => name);
      expect(names).not.toContain("list_coordinator_cases");
      expect(names).not.toContain("list_my_coordinator_chapters");
    });

    it.each([
      ["moved to a later day", (state) => { state[2] = "2026-12-30"; }, ["3", "4"]],
      ["closed", (state) => { delete state[2]; }, ["3", "4"]],
    ])("loses no case when the last one was %s before Load more", async (_what, alter, expected) => {
      const state = { ...days };
      const client = paged(state);
      const first = await read(client, null);
      alter(state);
      expect((await read(client, first.nextCursor)).cases.map((item) => item.id)).toEqual(expected);
    });

    it("starts again once when the cursor came from the other reader, in both directions", async () => {
      const client = paged({ ...days });
      const switched = await read(client, { deadline: "2027-03-15", id: "9", dueOrder: "case" });
      expect(switched).toMatchObject({ restart: true, nextCursor: { dueOrder: "sorted" } });
      expect(switched.cases.map((item) => item.id)).toEqual(["1", "2"]);
      const older = fakeClient([{ id: "1", user_id: "member", status: "active", deadline: "2026-12-26", time_zone: "America/New_York" }], [], () => false);
      expect((await read(older, switched.nextCursor)).restart).toBe(true);
    });

    it("says that the queue could not be read for any other refusal", async () => {
      const client = paged({ ...days });
      client.rpc.mockImplementation(async () => ({ data: null, error: { code: "42501", message: "coordinator role required" } }));
      await expect(read(client, null)).rejects.toMatchObject({ code: "42501" });
      expect(client.rpc).toHaveBeenCalledTimes(1);
    });
  });

  it("orders demo/SAMPLE due-this-week cases nearest-first by nextDeadline.dueOn then id", () => {
    const addDays = (days) => {
      const d = new Date();
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() + days);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };
    const day1 = addDays(1);
    const day3 = addDays(3);
    const day5 = addDays(5);
    const far = addDays(30);
    const cases = [
      { id: "c-day5", status: "active", deadline: day5, nextDeadline: { dueOn: day5, kind: "case" } },
      { id: "c-day3-b", status: "active", deadline: day3, nextDeadline: { dueOn: day3, kind: "case" } },
      { id: "c-day1-null-own", status: "active", deadline: "", nextDeadline: { dueOn: day1, kind: "step" } },
      { id: "c-day3-a", status: "active", deadline: far, nextDeadline: { dueOn: day3, kind: "step" } },
      { id: "c-far", status: "active", deadline: far, nextDeadline: { dueOn: far, kind: "case" } },
    ];
    expect(filterCoordinatorFocus(cases, "due").map((c) => c.id)).toEqual([
      "c-day1-null-own",
      "c-day3-a",
      "c-day3-b",
      "c-day5",
    ]);
  });
});
