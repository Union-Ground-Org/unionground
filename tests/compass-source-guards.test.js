// @vitest-environment node
//
// What Compass may read and pass on: figures only above the small-group
// limit, a case only as closed words and days, sources only of the reader's
// own union, and public documents only from the approved list. Each case
// plants the value that must not get through beside one that may.
import { describe, expect, it, vi } from "vitest";
import { buildCaseFacts } from "../api/_lib/compassCaseHelp.js";
import { compassContextMatches, compassGroundingSources, compassJurisdictionSources, compassScopeNotices, readCompassContext, validRetrievalRow } from "../api/_lib/compassContext.js";
import { buildStaffDataFacts, count, measure } from "../api/_lib/compassStaffData.js";

const NAME = "Ana Fictional"; // stands for anything a person typed
const ORG = "c0000000-0000-4000-8000-000000000001";
const OTHER = "c0000000-0000-4000-8000-000000000002";

describe("staff figures for Compass", () => {
  const facts = (topic, data) => buildStaffDataFacts({ topics: [topic], data: { [topic]: data } });
  const figures = (topic, data) => facts(topic, data).figures[topic];

  it("are plain numbers in their range", () => {
    expect([0, 7, "12", 10_000_000].map(count)).toEqual([0, 7, 12, 10_000_000]);
    for (const bad of [-1, 1.5, "1.5", "x1", "1x", "", " 1", "1234567890", 10_000_001, null, undefined, true, [], NAME]) expect(count(bad), String(bad)).toBeNull();
    expect([0, 1.26, "2.55", "3"].map((value) => measure(value))).toEqual([0, 1.3, 2.6, 3]);
    for (const bad of [-1, "-1", 1_000_001, NaN, Infinity, "x1", "1x", "1.", "1.1234567", null, [], NAME]) expect(measure(bad), String(bad)).toBeNull();
    expect([measure(100, 100), measure(101, 100)]).toEqual([100, null]);
  });

  it("are refused as a whole in another shape, and a topic that was not read stays unread", () => {
    for (const bad of [null, {}, { topics: ["caseload"] }, { topics: ["caseload"], data: [] }, { topics: ["caseload"], data: NAME }, { topics: [], data: {} }, { topics: ["people"], data: { people: {} } }, { topics: "caseload", data: {} }]) expect(() => buildStaffDataFacts(bad)).toThrow("staff-data-context-invalid");
    for (const topic of ["caseload", "outcomes", "membership", "health", "bargaining"]) {
      for (const data of [undefined, null, [], NAME, { unavailable: true, privacyThreshold: 25, openCases: 3 }]) expect(facts(topic, data)).toMatchObject({ available: false, figures: { [topic]: { unavailable: true } } });
    }
  });

  describe("about people", () => {
    const chapter = (more = {}) => ({ id: "one", label: NAME, memberCount: 25, stewardCount: 30, ...more });
    const read = (more = {}) => figures("membership", { privacyThreshold: 25, chapters: [chapter()], usageWindows: { dau: 25, wau: 60, mau: 90, suppressed: {} }, ...more });

    it("show a campaign by number, and only counts of 25 people or more", () => {
      expect(read()).toEqual({ cohortFloor: 25, chapters: [{ chapter: "Campaign 1", members: 25, stewards: 30 }], activePeople: { lastDay: 25, last7Days: 60, last30Days: 90 } });
      expect(read({ chapters: [chapter({ memberCount: 24, stewardCount: 1 })], usageWindows: { dau: 24, wau: 0, mau: 3 } })).toMatchObject({ chapters: [{ members: null, stewards: null }], activePeople: { lastDay: null, last7Days: null, last30Days: null } });
      expect(JSON.stringify(facts("membership", { privacyThreshold: 25, chapters: [chapter()] }).figures)).not.toContain(NAME);
    });

    it("hold back what the server marked, whatever number came with it", () => {
      expect(read({ chapters: [chapter({ memberCountSuppressed: true, stewardCountSuppressed: true })], usageWindows: { dau: 80, wau: 81, mau: 82, suppressed: { dau: true, wau: true, mau: true } } }))
        .toMatchObject({ chapters: [{ members: null, stewards: null }], activePeople: { lastDay: null, last7Days: null, last30Days: null } });
      expect(read({ chapters: [chapter({ id: null }), chapter({ id: 7 }), null, NAME], usageWindows: null })).toMatchObject({ chapters: [], activePeople: null });
      expect(read({ chapters: Array.from({ length: 201 }, (_, n) => chapter({ id: `c${n}` })) }).chapters).toHaveLength(200);
    });

    it("are not read from a snapshot made with another limit", () => {
      for (const privacyThreshold of [10, 24, 26, undefined, null]) expect(read({ privacyThreshold })).toEqual({ unavailable: true });
    });

    it("show chapter health only for a campaign of 25 or more", () => {
      const health = (row, more = {}) => figures("health", { privacyThreshold: 25, chapters: [{ chapterId: "one", label: NAME, memberCount: 25, score: 61.25, drivers: { participation: 50, note: NAME, caseTimeliness: 101 }, trend: [{ measuredOn: "2026-12-01", score: 60 }, { measuredOn: `2026-12-01 ${NAME}`, score: 60 }, { measuredOn: "2026-12-02", score: 101 }], ...row }], ...more });
      expect(health().chapterHealthScores).toEqual([{ chapter: "Campaign 1", score: 61.3, drivers: { participation: 50 }, trend: [{ measuredOn: "2026-12-01", score: 60 }] }]);
      for (const row of [{ memberCount: 24 }, { memberCount: null }, { score: null }, { score: 101 }, { score: NAME }]) expect(health(row).chapterHealthScores).toEqual([]);
      expect(health({ trend: Array.from({ length: 14 }, (_, n) => ({ measuredOn: `2026-12-${10 + n}`, score: n })) }).chapterHealthScores[0].trend.map(({ score }) => score)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    });

    it("show a campaign's activity only from a trusted snapshot and above the limit", () => {
      const series = [{ chapterId: "one", attendanceRate: 40, engagementMean: 3.21, usageViews: 24 }, { chapterId: "two", usageViews: 25 }, { chapterId: "three", usageViews: 3 }, { usageViews: 90 }];
      const engagementCounts = [{ chapterId: "one", eventType: "poll_vote", count: 25 }, { chapterId: "one", eventType: "poll_vote", count: 24 }, { chapterId: "one", eventType: NAME, count: 90 }, { chapterId: null, eventType: "poll_vote", count: 90 }];
      const read2 = (privacyThreshold) => figures("health", { privacyThreshold, series, engagementCounts });
      expect(read2(25)).toMatchObject({
        chapterActivity: [{ chapter: "Campaign 1", attendanceRatePercent: 40, engagementMean: 3.2, activePeople30Days: null }, { chapter: "Campaign 2", attendanceRatePercent: null, engagementMean: null, activePeople30Days: 25 }],
        peopleByActivity180Days: [{ chapter: "Campaign 1", activity: "poll_vote", people: 25 }],
      });
      expect(read2(10)).toMatchObject({ chapterActivity: [], peopleByActivity180Days: [] });
    });
  });

  describe("about how cases ended", () => {
    const all = { upheld: 50, settled: 25, denied: 25, withdrawn: 50, other: 50 };
    it("show shares only when no single result is held back", () => {
      expect(figures("outcomes", { byOutcome: all })).toMatchObject({ recordedOutcomes: all, recordedOutcomeFloor: 25, recordedOutcomeTotal: 200, upheldPercentOfRecordedOutcomes: 25, upheldOrSettledPercentOfRecordedOutcomes: 37.5 });
      for (const denied of [24, 0, null, undefined, NAME]) {
        expect(figures("outcomes", { byOutcome: { ...all, denied } })).toMatchObject({ recordedOutcomes: { ...all, denied: null }, recordedOutcomeTotal: null, upheldPercentOfRecordedOutcomes: null, upheldOrSettledPercentOfRecordedOutcomes: null });
      }
    });

    it("follow a union's own higher limit, never a lower one", () => {
      expect(figures("outcomes", { floor: 50, byOutcome: all })).toMatchObject({ recordedOutcomeFloor: 50, recordedOutcomes: { ...all, settled: null, denied: null }, recordedOutcomeTotal: null });
      for (const floor of [5, 25, 30.5, "50", null]) expect(figures("outcomes", { floor, byOutcome: { ...all, denied: 24 } })).toMatchObject({ recordedOutcomeFloor: 25, recordedOutcomes: { denied: null } });
    });
  });

  it("about work use only known words", () => {
    expect(figures("caseload", {
      openByStep: [{ step: "Step 1", cases: 3 }, { step: `Met ${NAME}`, cases: 1 }, { step: "Step 2", cases: NAME }],
      overdue: [{ kind: "response", deadlines: 2, cases: 1, oldestDaysOverdue: 4 }, { kind: NAME, deadlines: 2, cases: 1, oldestDaysOverdue: 4 }],
      dueSoon: [{ daysOut: 3, deadlines: 1, cases: 1 }, { daysOut: 3, deadlines: 1 }], medianDaysPerStep: [{ step: "Step 1", medianDays: 2.04, transitions: 9 }],
    })).toEqual({ overdueDeadlines: [{ kind: "response", deadlines: 2, cases: 1, oldestDaysOverdue: 4 }], deadlinesDueSoon: [{ daysOut: 3, deadlines: 1, cases: 1 }] });
    expect(figures("bargaining", { workspacesByStatus: { live: 2, [NAME]: 5, paused: NAME }, proposalsBySideAndStatus: [{ side: "union", status: "draft", proposals: 3 }, { side: NAME, status: "draft", proposals: 3 }, { side: "union", status: NAME, proposals: 3 }], responsesDueWithin7Days: 1, responsesOverdue: NAME }))
      .toEqual({ tablesByStatus: { live: 2 }, proposals: [{ side: "union", status: "draft", proposals: 3 }], responsesDueWithin7Days: 1, responsesOverdue: null });
  });
});

describe("a case for Compass", () => {
  const data = (more = {}) => ({ status: "active", step: "Step 1", openedDaysAgo: 3, lastChangeDaysAgo: 1, caseDeadlineInDays: -2, ...more });
  const closed = { status: "active", openedDaysAgo: 3, lastChangeDaysAgo: 1, caseDeadlineInDays: -2, deadlines: [], timeline: [] };

  it("is told in closed words and days", () => {
    const row = { kind: "response", status: "active", dueInDays: 4 };
    const event = { type: "case_note", daysAgo: 0 };
    expect(buildCaseFacts({ data: data({ member: NAME, title: NAME, notes: [NAME], deadlines: [{ ...row, note: NAME }, { ...row, kind: NAME }, { ...row, status: NAME }, { ...row, dueInDays: NAME }, { ...row, kind: "filing" }, null], timeline: [{ ...event, body: NAME }, { ...event, type: NAME }, { ...event, daysAgo: -1 }, NAME] }) })).toEqual({ ...closed, deadlines: [row], timeline: [event] });
    expect(buildCaseFacts({ data: data({ step: `Met ${NAME}`, openedDaysAgo: -1, lastChangeDaysAgo: 1.5, caseDeadlineInDays: 36_501, deadlines: NAME, timeline: { ...event } }) })).toEqual({ ...closed, openedDaysAgo: null, lastChangeDaysAgo: null, caseDeadlineInDays: null });
  });

  it("brings its title and notes only when the union allowed it", () => {
    const words = { title: "How do I file a grievance?", notes: ["What can we ask for in a first contract?", NAME, "How do I file a grievance?", "What can we ask for in a first contract?"] };
    for (const includesNarrative of [undefined, false, "true", 1]) expect(buildCaseFacts({ includesNarrative, data: data(words) })).toEqual(closed);
    expect(buildCaseFacts({ includesNarrative: true, data: data(words) })).toEqual({ ...closed, title: words.title, recentNotes: [words.notes[0], words.notes[2]] });
    expect(buildCaseFacts({ includesNarrative: true, data: data({ notes: NAME }) })).toEqual(closed);
  });

  it("is refused without a known status", () => {
    for (const bad of [null, {}, { data: null }, { data: [] }, { data: { status: NAME } }, { data: {} }]) expect(() => buildCaseFacts(bad)).toThrow("case-context-invalid");
  });
});

describe("the sources Compass reads as the worker", () => {
  const read = async (envelope, kind = "hybrid") => {
    const fetched = vi.fn(async () => new Response(JSON.stringify(envelope), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetched);
    try { return await readCompassContext("https://db.example", "key", "token", kind, {}); } finally { vi.unstubAllGlobals(); }
  };
  const article = (more = {}) => ({ source_id: "kb:1", organization_id: ORG, scope_level: "chapter", ...more });
  const scope = (more = {}) => ({ version: "compass-scope-v1", organization_id: ORG, local_fallback: false, matching_organization_ids: [], ...more });
  const envelope = (more = {}) => ({ organization_id: ORG, data: [article()], scope: scope(), ...more });
  const refused = async (value, kind) => expect(read(value, kind), JSON.stringify(value)).rejects.toThrow("context scope unavailable");

  it("belong to the worker's own union", async () => {
    for (const good of [envelope(), envelope({ data: [], scope: scope({ matching_organization_ids: [OTHER] }) }), envelope({ data: [article({ scope_level: "local" }), { source_id: "rights:1" }], scope: scope({ local_fallback: true }) }), { organization_id: null, data: [] }, { organization_id: ORG, data: [{ source_id: "kb:1" }] }]) await expect(read(good)).resolves.toEqual(good);
    for (const bad of [null, { organization_id: ORG }, { data: [] }, envelope({ organization_id: "x" }), { organization_id: `${ORG}x`, data: [] }, { organization_id: `x${ORG}`, data: [] }]) await refused(bad);
    for (const source of [article({ organization_id: OTHER }), article({ organization_id: null }), article({ organization_id: undefined }), article({ scope_level: "region" }), article({ scope_level: undefined }), { source_id: "rights:1", organization_id: OTHER }]) {
      for (const kind of ["hybrid", "lexical"]) await refused(envelope({ data: [article(), source] }), kind);
    }
    await refused({ organization_id: ORG, data: [article(), article({ organization_id: OTHER })] });
    await refused(envelope({ data: { ...article() } }));
  });

  it("come with a scope that agrees with itself", async () => {
    for (const wrong of [{ version: "v2" }, { organization_id: OTHER }, { local_fallback: "no" }, { local_fallback: true }, { matching_organization_ids: null }, { matching_organization_ids: [ORG] }, { matching_organization_ids: [OTHER, OTHER] }, { matching_organization_ids: ["x"] }, { matching_organization_ids: [7] }, { matching_organization_ids: Array.from({ length: 11 }, (_, n) => OTHER.slice(0, -2) + (10 + n)) }]) await refused(envelope({ scope: scope(wrong) }));
    for (const bad of [null, [], "text"]) await refused(envelope({ scope: bad }));
    await refused(envelope({ data: [article({ scope_level: "local" })] }));
    await refused(envelope({ data: [], scope: scope({ local_fallback: true }) }));
    await expect(read(envelope({ data: { any: "facts" } }), "portal")).resolves.toBeTruthy();
  });

  it("say when they are not the union's own", () => {
    expect(compassScopeNotices(envelope())).toEqual([]);
    expect(compassScopeNotices({})).toEqual([]);
    expect(compassScopeNotices(envelope({ scope: scope({ local_fallback: true, matching_organization_ids: [OTHER] }) }))).toEqual(["local_fallback", "other_organization"]);
  });

  it("go out only under the union the sending was allowed for", () => {
    expect([compassContextMatches({ organization_id: ORG }, { organization_id: ORG }), compassContextMatches({ organization_id: null }, { organization_id: null })]).toEqual([true, true]);
    for (const [a, b] of [[{ organization_id: ORG }, { organization_id: OTHER }], [{ organization_id: ORG }, {}], [{}, {}], [null, { organization_id: ORG }], [{ organization_id: ORG }, null]]) expect(compassContextMatches(a, b)).toBe(false);
  });

  it("hold United States lessons only for a union in the United States", async () => {
    const sources = [{ source_id: "rights:1" }, { source_id: "kb:1" }];
    const ask = async (country, organization = ORG, list = sources, reads = null) => {
      const fetched = vi.fn(async () => (country === "down" ? new Response("no", { status: 500 }) : Response.json({ country })));
      vi.stubGlobal("fetch", fetched);
      try { return [(await compassJurisdictionSources("https://db.example", "key", "token", organization, list, reads)).map(({ source_id }) => source_id), fetched.mock.calls.length]; } finally { vi.unstubAllGlobals(); }
    };
    expect(await ask("US")).toEqual([["rights:1", "kb:1"], 1]);
    for (const country of ["CA", null, "down"]) expect((await ask(country))[0]).toEqual(["kb:1"]);
    expect(await ask("US", null)).toEqual([["kb:1"], 0]);
    expect(await ask("CA", ORG, [sources[1]])).toEqual([["kb:1"], 0]);
    const reads = new Map();
    await ask("US", ORG, sources, reads);
    expect(await ask("CA", ORG, sources, reads)).toEqual([["rights:1", "kb:1"], 0]);
  });

  it("are complete rows and never an issue", async () => {
    const row = { source_id: "kb:1", kind: "article", title: "Overtime", ref: "Article 5", snippet: "Overtime is paid." };
    expect(validRetrievalRow(row)).toBe(true);
    for (const bad of [null, [row], NAME, ...Object.keys(row).flatMap((name) => [{ ...row, [name]: undefined }, { ...row, [name]: " " }, { ...row, [name]: 7 }])]) expect(Boolean(validRetrievalRow(bad))).toBe(false);
    const ground = async (rows) => (await compassGroundingSources("u", "k", "t", { organization_id: ORG, data: rows })).map(({ source_id }) => source_id);
    expect(await ground([row, { ...row, kind: "case" }, { ...row, source_id: "case:1" }, ...["title", "ref", "snippet"].map((name) => ({ ...row, source_id: `kb:no-${name}`, [name]: " " }))])).toEqual(["kb:1"]);
    expect(await ground(Array.from({ length: 8 }, (_, n) => ({ ...row, source_id: `kb:${n}` })))).toHaveLength(6);
  });
});
