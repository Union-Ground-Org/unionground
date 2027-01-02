import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchCoordinatorCases } from "../src/features/cases/coordinatorCaseSearch.js";
import { COORDINATOR_CASE_PAGE } from "../src/lib/memberApi.js";
import { t as translate } from "../src/lib/i18n.js";

const row = (id, user, reference) => ({ id, user_id: user, reference, title: "Private topic", case_type: "Discipline", step: "Step 1", status: "active" });
const ROWS = [row("case-1", "m1", "GR-2026-24291"), row("case-2", "m2", "GR-2026-37208"), row("case-3", "m1", "GR-2026-50001")];
const PEOPLE = [{ id: "m1", full_name: "Denise Wright" }, { id: "m2", full_name: "José Medeiros" }];
const t = (key, vars) => translate("en", key, vars);

function clientFor({ rows = ROWS, error = null } = {}) {
  const asked = [];
  return {
    asked,
    rpc: vi.fn(async () => (error ? { data: null, error } : { data: rows, error: null })),
    from: vi.fn((table) => ({ select: (columns) => ({ in: async (column, ids) => { asked.push([table, columns, column, ids]); return { data: PEOPLE, error: null }; } }) })),
  };
}
let scope = 0;
const options = () => ({ scopeKey: `scope-${scope}`, t });

beforeEach(() => { scope += 1; vi.useFakeTimers(); });
afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); });

describe("the campaign lead's case search", () => {
  it.each([
    ["24291", ["case-1"]],
    ["GR-2026-37208", ["case-2"]],
    ["wright", ["case-1", "case-3"]],
    ["jose  medeiros", ["case-2"]],
    ["denise 50001", ["case-3"]],
    ["nobody here", []],
    ["   ", []],
  ])("finds %j", async (query, ids) => {
    const { hits } = await searchCoordinatorCases(clientFor(), query, options());
    expect(hits.map((hit) => hit.id)).toEqual(ids);
  });

  it("reads the desk's own first page once for the typing of one search, and names no topic", async () => {
    const client = clientFor();
    const { hits } = await searchCoordinatorCases(client, "den", options());
    await searchCoordinatorCases(client, "denise", options());
    expect(client.rpc).toHaveBeenCalledExactlyOnceWith("list_coordinator_cases", { p_focus: "all", p_limit: COORDINATOR_CASE_PAGE });
    expect(client.asked).toEqual([["member_profiles", "id,full_name", "id", ["m1", "m2"]]]);
    expect(hits[0].label).toBe("Denise Wright · GR-2026-24291 · Discipline · Step 1");
    expect(JSON.stringify(hits)).not.toContain("Private topic");
  });

  it("finds a member who moved to another chapter by the name on the issue", async () => {
    const client = clientFor({ rows: [...ROWS, row("case-4", "m4", "GR-2026-60002")] });
    const listed = client.rpc.getMockImplementation();
    client.rpc.mockImplementation(async (name, args) => (name === "casework_desk_case_details" ? { data: [{ caseId: "case-4", memberName: "Moira Vance" }], error: null } : listed(name, args)));
    const { hits } = await searchCoordinatorCases(client, "vance", options());
    expect(hits.map((hit) => hit.label)).toEqual(["Moira Vance · GR-2026-60002 · Discipline · Step 1"]);
    expect(client.rpc).toHaveBeenLastCalledWith("casework_desk_case_details", { p_case_ids: ["case-4"] });
  });

  // #16739: "nobody by that name" and "that name could not be read" are two answers.
  describe.each(["en", "es"])("when a name on a case could not be read (%s)", (lang) => {
    const words = (key, vars) => translate(lang, key, vars);
    const find = (client, query) => searchCoordinatorCases(client, query, { ...options(), t: words });
    function moved(answer) {
      const client = clientFor({ rows: [...ROWS, row("case-4", "m4", "GR-2026-60002")] });
      const listed = client.rpc.getMockImplementation();
      client.rpc.mockImplementation((name, args) => (name === "casework_desk_case_details" ? answer() : listed(name, args)));
      return client;
    }
    const reads = (client) => client.rpc.mock.calls.filter(([name]) => name === "list_coordinator_cases").length;

    it.each([
      ["is refused", 0, async () => ({ data: null, error: { code: "57014", message: "timeout" } })],
      ["drops", 0, async () => { throw new TypeError("Failed to fetch"); }],
      ["never answers", 2_500, () => new Promise(() => {})],
    ])("says so when the read %s, and asks again after ten seconds", async (_name, settles, answer) => {
      const client = moved(answer);
      const search = find(client, "vance");
      await vi.advanceTimersByTimeAsync(settles);
      expect(await search).toEqual({ hits: [], note: words("command.casesNamesNotRead") });
      const byNumber = await find(client, "60002");
      expect(byNumber.hits[0].label).toMatch(new RegExp(`^${words("caseList.memberNameUnavailable")} · GR-2026-60002`));
      expect(reads(client)).toBe(1);
      await vi.advanceTimersByTimeAsync(9_999);
      await find(client, "vance");
      expect(reads(client)).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      const again = find(client, "vance");
      await vi.advanceTimersByTimeAsync(settles);
      await again;
      expect(reads(client)).toBe(2);
    });

    it.each([
      ["no name is given", async () => ({ data: [{ caseId: "case-4", memberName: null }], error: null })],
      ["the database has no such reader", async () => ({ data: null, error: { code: "PGRST202", message: "" } })],
    ])("says nothing of the kind when %s", async (_name, answer) => {
      const client = moved(answer);
      expect(await find(client, "vance")).toEqual({ hits: [], note: null });
      expect((await find(client, "60002")).hits[0].label).toMatch(new RegExp(`^${words("caseList.member")} · GR-2026-60002`));
    });
  });

  it("reads again for another chapter or person, and after a minute", async () => {
    const client = clientFor();
    await searchCoordinatorCases(client, "wright", options());
    await searchCoordinatorCases(client, "wright", { scopeKey: "another-chapter", t });
    expect(client.rpc).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(60_000);
    await searchCoordinatorCases(client, "wright", { scopeKey: "another-chapter", t });
    expect(client.rpc).toHaveBeenCalledTimes(3);
  });

  it("fails as a failure, keeps the refusal's code, and asks again on the next try", async () => {
    const client = clientFor({ error: { message: "refused", code: "42501" } });
    await expect(searchCoordinatorCases(client, "wright", options())).rejects.toMatchObject({ code: "42501" });
    client.rpc.mockResolvedValueOnce({ data: ROWS, error: null });
    await expect(searchCoordinatorCases(client, "wright", options())).resolves.toMatchObject({ note: null });
  });

  const cases = (count) => Array.from({ length: count }, (_, index) => row(`case-${index}`, "m1", `GR-2026-A${index}Z`));

  it.each([
    ["en", 7, "wright", 5, "7 active issues match; 5 are shown. Open Active issues"],
    ["es", 7, "wright", 5, "Coinciden 7 asuntos activos; se muestran 5. Abrir Asuntos activos"],
    ["en", 5, "wright", 5, null],
    ["en", COORDINATOR_CASE_PAGE, "nobody", 0, "Only the first 200 active issues were searched. Open Active issues"],
    ["en", COORDINATOR_CASE_PAGE, "a7z", 1, "1 of the first 200 active issues matches. Open Active issues"],
    ["en", COORDINATOR_CASE_PAGE, "wright", 5, "200 of the first 200 active issues match. Open Active issues"],
    ["es", COORDINATOR_CASE_PAGE, "a7z", 1, "Coincide 1 de los primeros 200 asuntos activos. Abrir Asuntos activos"],
  ])("says in %s, of %i cases and %j, what the list leaves out", async (lang, count, query, shown, note) => {
    const found = await searchCoordinatorCases(clientFor({ rows: cases(count) }), query, { ...options(), t: (key, vars) => translate(lang, key, vars) });
    expect(found.hits).toHaveLength(shown);
    expect(found.note).toBe(note);
  });
});
