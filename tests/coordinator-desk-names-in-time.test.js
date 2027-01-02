// #16739: a name never costs the coordinator the desk or a recorded outcome. Its read has
// a short wait of its own, on a slow desk only what is left of the ten seconds, and a name
// that was not read is not told as one that is not given.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t as text } from "../src/lib/i18n.js";
import { loadCaseMemberNames } from "../src/lib/caseDeskApi.js";
import { loadCoordinatorCase, loadCoordinatorDesk } from "../src/lib/memberApi.js";

const NEVER = new Promise(() => {});
const caseRow = { id: "c1", user_id: "m1", chapter_id: null, reference: "GR-1", title: "Shift change", case_type: "Grievance", articles: "", step: "Step 1", status: "active", deadline: null, updated_at: "2026-12-01T12:00:00Z" };
const outcome = { case_id: "c1", outcome: "settled", summary: "Paid in full", recorded_by: "r1", recorded_at: "2026-12-02T12:00:00Z", updated_at: "2026-12-02T12:00:00Z" };

// Every table answers; the profile reads answer by who is asked for.
function clientWith({ details, author = () => NEVER, listAfter = 0, outcomeAfter = 0 }) {
  const table = (name) => {
    let ids = [];
    const chain = new Proxy({}, { get: (_target, key) => {
      if (key === "then") {
        const answer = name === "member_profiles" && ids.includes("r1") ? author() : { data: name === "member_case_outcomes" ? [outcome] : [], error: null };
        if (name === "member_case_outcomes" && outcomeAfter) return (resolve) => setTimeout(() => resolve(answer), outcomeAfter);
        return (resolve, reject) => Promise.resolve(answer).then(resolve, reject);
      }
      if (key === "in") return (_column, values) => { ids = values; return chain; };
      if (key === "maybeSingle") return async () => ({ data: caseRow, error: null });
      return () => chain;
    } });
    return chain;
  };
  return {
    from: table,
    rpc: vi.fn((name) => {
      if (name === "casework_desk_case_details") return details();
      const answer = { data: name === "list_coordinator_cases" ? [caseRow] : name === "get_coordinator_kpis" ? {} : [], error: null };
      return new Promise((resolve) => { setTimeout(() => resolve(answer), name === "list_coordinator_cases" ? listAfter : 0); });
    }),
  };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

async function settledBy(promise, ms) {
  let result;
  promise.then((value) => { result = value; }, (error) => { result = error; });
  await vi.advanceTimersByTimeAsync(ms);
  return result;
}

describe.each(["en", "es"])("the coordinator's desk and names that do not arrive (%s)", (lang) => {
  it("opens after 2.5 seconds, and says that the name is unavailable", async () => {
    const desk = await settledBy(loadCoordinatorDesk(clientWith({ details: () => NEVER }), lang), 2_600);
    expect(desk.cases[0]).toMatchObject({ memberName: text(lang, "caseList.memberNameUnavailable"), memberNameUnavailable: true, memberNameMissing: false });
    expect(desk.cases[0].outcome).toMatchObject({ summary: "Paid in full", recordedByName: "" });
  });

  it.each([8_000, 9_800])("opens within its ten seconds when the cases themselves took %i ms", async (listAfter) => {
    const desk = await settledBy(loadCoordinatorDesk(clientWith({ details: () => NEVER, listAfter }), lang), 9_990);
    expect(desk?.cases?.[0]).toMatchObject({ reference: "GR-1", memberNameUnavailable: true });
  });

  it("still says Member when the server gives no name", async () => {
    const desk = await settledBy(loadCoordinatorDesk(clientWith({ details: async () => ({ data: [{ caseId: "c1", memberName: null }], error: null }), author: () => ({ data: [], error: null }) }), lang), 100);
    expect(desk.cases[0]).toMatchObject({ memberName: text(lang, "caseList.member"), memberNameUnavailable: false, memberNameMissing: true });
  });

  it("keeps a slow outcome inside the panel deadline even when its author never answers", async () => {
    const client = clientWith({ details: async () => ({ data: [], error: null }), outcomeAfter: 8_000 });
    const item = await settledBy(loadCoordinatorCase(client, "c1", lang), 100);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await settledBy(item.loadOutcome(), 9_990)).toMatchObject({ summary: "Paid in full", recordedByName: "" });
  });

  it("shows the outcome of an opened case without the name of who recorded it", async () => {
    const item = await settledBy(loadCoordinatorCase(clientWith({ details: async () => ({ data: [{ caseId: "c1", memberName: "Ana Ruiz" }], error: null }) }), "c1", lang), 100);
    expect(item.memberName).toBe("Ana Ruiz");
    expect(await settledBy(item.loadOutcome(), 2_600)).toMatchObject({ summary: "Paid in full", recordedByName: "" });
  });
});

it.each([
  ["is refused", async () => ({ data: null, error: { code: "57014", message: "timeout" } })],
  ["drops", async () => { throw new TypeError("Failed to fetch"); }],
  ["never answers", () => NEVER],
])("keeps the names of the batches that arrived when another one %s", async (_name, broken) => {
  const ids = Array.from({ length: 450 }, (_, index) => `case-${index}`);
  let first;
  const rpc = vi.fn((_name2, { p_case_ids: batch }) => {
    first ??= batch;
    return batch === first ? Promise.resolve({ data: batch.map((caseId) => ({ caseId, memberName: caseId === "case-0" ? null : `Name ${caseId}` })), error: null }) : broken();
  });
  const names = await settledBy(loadCaseMemberNames({ rpc }, ids), 2_600);
  expect(rpc.mock.calls.length).toBeGreaterThan(1);
  expect(names.get("case-1")).toBe("Name case-1");
  expect(names.unread.has("case-0")).toBe(false);
  expect([...names.unread]).toEqual(ids.slice(first.length));
});
