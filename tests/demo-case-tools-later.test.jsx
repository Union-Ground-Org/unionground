import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { caseDeskPracticeApi, caseDeskPracticeWrites } from "../src/lib/caseDeskApi.js";
import * as real from "../src/lib/demoCaseworkApi.js";
import { createDemoCaseworkApi } from "../src/lib/demoCaseworkLater.js";
import { t as translate } from "../src/lib/i18n.js";
import { saveMayHaveLanded } from "../src/lib/lostReply.js";

// #16894: the demo's case tools were in the file every page starts with. They load with the first
// question somebody asks them now, and every one of them can be asked before that.
const row = (more = {}) => ({ id: "case-1", chapterId: "ch-1", caseType: "Discipline", step: "file", status: "active", deadline: "2030-09-18", ...more });
const desk = () => ({ cases: [row()] });
const failure = () => new TypeError("Failed to fetch dynamically imported module: https://example.invalid/assets/demoCaseworkApi.js");
// A load that fails until `works` is set, as a dropped connection does.
function connection({ works = false } = {}) {
  const state = { works };
  state.load = vi.fn(async () => { if (!state.works) throw failure(); return real; });
  return state;
}
afterEach(() => { vi.useRealTimers(); });

describe("the demo's case tools, loaded with the first question", () => {

  it("hands each question, with all it says, to the tool of the same name", async () => {
    const names = Object.keys(real.createDemoCaseworkApi(async () => desk()));
    const said = Object.fromEntries(names.map((name) => [name, async (...given) => [name, ...given]]));
    const api = createDemoCaseworkApi(async () => desk(), {}, async () => ({ createDemoCaseworkApi: () => said }));
    // No tool is offered that the demo does not have.
    expect(Object.keys(api).sort()).toEqual([...names].sort());
    for (const name of names) expect(await api[name]("one", { two: 2 }, "three")).toEqual([name, "one", { two: 2 }, "three"]);
  });

  it("loads nothing until a tool is used, and then once for all of them", async () => {
    const line = connection({ works: true });
    const loadDesk = vi.fn(async () => desk());
    const api = createDemoCaseworkApi(loadDesk, {}, line.load);
    expect(line.load).not.toHaveBeenCalled();
    const [first, second] = await Promise.all([api.loadCaseworkCase("case-1"), api.scoreCase("case-1", { evidence: 5 })]);
    expect(first.scope.status).toBe("active");
    expect(second.score).toBe(20);
    await api.setCaseRestriction("case-1", true, "Privacy");
    expect(line.load).toHaveBeenCalledTimes(1);
  });

  it("keeps what was entered: every tool works on the same demo", async () => {
    const api = createDemoCaseworkApi((() => { const one = desk(); return async () => one; })());
    await api.createCaseDeadline({ id: "case-1" }, { kind: "response", label: "Answer due", dueAt: "2030-10-01" });
    expect((await api.loadCaseworkCase("case-1")).deadlines.map(({ label }) => label)).toContain("Answer due");
  });

  it("says that nothing was sent when they do not load, and loads them again at the next press", async () => {
    const line = connection();
    const one = desk();
    const api = createDemoCaseworkApi(async () => one, {}, line.load);
    const refused = await api.bulkUpdateCases(["case-1"], "active", { status: "resolved" }).catch((error) => error);
    expect(refused).toMatchObject({ nothingSent: true, cause: { name: "TypeError" } });
    // Not "it may have been saved": no page asks somebody to check first.
    expect(saveMayHaveLanded(refused)).toBe(false);
    expect(one.cases[0].status).toBe("active");
    await expect(api.bulkUpdateCases(["case-1"], "active", { status: "resolved" })).rejects.toMatchObject({ nothingSent: true });
    expect(line.load).toHaveBeenCalledTimes(2);
    line.works = true;
    await api.bulkUpdateCases(["case-1"], "active", { status: "resolved" });
    expect(one.cases[0].status).toBe("resolved");
    expect(line.load).toHaveBeenCalledTimes(3);
  });

  it("gives up on a load that hangs, and does not mix a late answer into the next one", async () => {
    vi.useFakeTimers();
    let late;
    const load = vi.fn(async () => real).mockImplementationOnce(() => new Promise((done) => { late = done; }));
    const one = desk();
    const api = createDemoCaseworkApi(async () => one, {}, load);
    const hung = api.linkCases("case-1", "case-1", "related", "Lost link").catch((error) => error);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await hung).toMatchObject({ nothingSent: true, cause: { name: "TimeoutError" } });
    await api.linkCases("case-1", "case-1", "related", "Next link");
    late(real);
    await vi.advanceTimersByTimeAsync(1);
    expect((await api.loadCaseworkCase("case-1")).links.map(({ note }) => note)).toEqual(["Next link"]);
  });

  it.each(["en", "es"])("refuses the same with the same words while they load as after it (%s)", async (lang) => {
    const line = connection({ works: true });
    const words = async (api) => Promise.all([
      api.bulkUpdateCases(["case-1"], "active", { status: "resolved" }).then(() => "changed"),
      // From a page that shows a status the issue does not have.
      api.bulkUpdateCases(["case-1"], "pending", { status: "active" }).catch((error) => error.message),
      api.loadCaseworkCase("no such issue").catch((error) => error.message),
      api.setReminderStatus("no such reminder", "completed").catch((error) => error.message),
    ]);
    const one = desk();
    const other = desk();
    const later = await words(createDemoCaseworkApi(async () => one, { lang: () => lang }, line.load));
    expect(later).toEqual(await words(real.createDemoCaseworkApi(async () => other, { lang: () => lang })));
    const conflict = translate(lang, "casework.demoConflict");
    expect(later).toEqual(["changed", conflict, conflict, conflict]);
    expect(one).toEqual(other);
  });

  it("offers exactly the tools there are, by the same names", async () => {
    const there = real.createDemoCaseworkApi(async () => desk());
    const offered = createDemoCaseworkApi(async () => desk());
    expect(Object.keys(offered).sort()).toEqual(Object.keys(there).sort());
    for (const [name, tool] of Object.entries(there)) expect([name, typeof offered[name], tool.constructor.name]).toEqual([name, "function", "AsyncFunction"]);
  });
});

describe("who never waits for them", () => {
  const app = readFileSync("src/App.jsx", "utf8");

  it("a real page: App.jsx hands the demo's desks out only in the demo", () => {
    const uses = app.split("\n").filter((line) => /\bdemo(?:Steward|Coordinator|MemberCasework)Api\b/.test(line) && !/const demo\w+Api = useMemo/.test(line));
    expect(uses.length).toBeGreaterThanOrEqual(5);
    for (const line of uses) {
      for (const [, before] of line.matchAll(/(.{0,40})\bdemo(?:Steward|Coordinator|MemberCasework)Api\b/g)) {
        // The two others put a practice request or form into the sample desk and touch no case tool.
        if (/demoStewardApi\.enqueue(?:Request|Form)\(/.test(line)) continue;
        expect(before, line.slice(0, 160)).toMatch(/(?:fixtureDemo|demoActive) \? $/);
      }
    }
    // The two desks are the only ones that build them.
    expect(app.match(/\bcreateDemoCaseworkApi\(/g)).toHaveLength(2);
  });

  it("the shared demo: its own refusals need nothing from this file", async () => {
    const graph = (entry, seen = new Set()) => {
      if (seen.has(entry)) return seen;
      seen.add(entry);
      for (const [, from] of readFileSync(entry, "utf8").matchAll(/^(?:import|export)[^;]*?from "(\.[^"]+)";/gm)) {
        const next = resolve(dirname(entry), from);
        if (/\.jsx?$/.test(next)) graph(next, seen);
      }
      return seen;
    };
    const files = [...graph(resolve("src/lib/caseDeskApi.js"))];
    expect(files.length).toBeGreaterThan(1);
    expect(files.filter((file) => /demoCasework/.test(file))).toEqual([]);
    // Refused in the same moment, with no load in between and without reaching the server.
    const server = { advanceCaseStep: vi.fn(), updateCase: vi.fn(), loadDesk: vi.fn(async () => desk()) };
    for (const practice of [caseDeskPracticeApi(server), caseDeskPracticeWrites(server)]) {
      await expect((async () => practice.advanceCaseStep("case-1", "file", "Next step", "Response recorded"))()).rejects.toBeInstanceOf(Error);
      await expect((async () => practice.updateCase("case-1", { reason: "Done" }))()).rejects.toBeInstanceOf(Error);
    }
    expect(server.advanceCaseStep).not.toHaveBeenCalled();
    expect(server.updateCase).not.toHaveBeenCalled();
  });
});
