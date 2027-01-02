// #13173: the website Vitals hero on member Home. The points balance ringed by
// this quarter's meetings, votes and surveys, words beside each ring, 0 of 0
// when empty, a failed ring says so, English and Spanish, and the quarter
// reads it makes (ballots and the #13406 survey participation read).
import { readFileSync } from "node:fs";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import FernHome from "../src/features/memberHome/FernHome.jsx";
import { MemberVitalsHero } from "../src/features/memberHome/MemberVitalsHero.jsx";
import { createMemberVitalsApi, readVitalsBallots, readVitalsSurveys } from "../src/features/memberHome/memberVitalsReads.js";

const NOW = new Date("2026-12-10T16:00:00Z");
const QUARTER_START = "2026-10-01T04:00:00.000Z"; // midnight Eastern, October 1

const meeting = (id, startsAt, extra = {}) => ({ id, eventKind: "meeting", chapterId: "north", startsAt, cancelledAt: null, checkInOffered: true, checkedIn: false, ...extra });
const snapshot = {
  member: { id: "member-1", chapterId: "north", notificationCount: 0 },
  metrics: { openCases: 0 },
  planItems: [],
  events: [
    meeting("m1", "2026-10-08T23:00:00Z", { checkedIn: true }),
    meeting("m2", "2026-11-12T23:00:00Z", { checkedIn: true }),
    meeting("m3", "2026-12-03T23:00:00Z"),
    meeting("last-quarter", "2026-09-20T23:00:00Z", { checkedIn: true }),
    meeting("cancelled", "2026-11-01T23:00:00Z", { cancelledAt: "2026-10-30T12:00:00Z" }),
    meeting("upcoming", "2026-12-20T23:00:00Z"),
    meeting("other-chapter", "2026-11-05T23:00:00Z", { chapterId: "south", checkedIn: true }),
    { ...meeting("social", "2026-11-07T23:00:00Z", { checkedIn: true }), eventKind: "social" },
  ],
  rewards: { totalPoints: 1240, tierNumber: 2, tierName: "Delegate", nextTierName: "Advisor", pointsToGo: 70, weekStreak: 0 },
  rewardsCatalog: { tiers: [{ tier: 2, minPoints: 100, name: "Delegate" }, { tier: 3, minPoints: 2000, name: "Advisor" }] },
};

const ballots = [
  { id: "b1", closesAt: "2026-10-20T00:00:00Z", closed: true, participated: true },
  { id: "b2", closesAt: "2026-11-20T00:00:00Z", closed: true, participated: false },
  { id: "b3", closesAt: "2027-01-05T00:00:00Z", closed: false, participated: false },
];

function api({ ballotsReply = ballots, surveysReply = { done: 3, total: 5 } } = {}) {
  return {
    readBallots: vi.fn(() => (ballotsReply instanceof Error ? Promise.reject(ballotsReply) : Promise.resolve(ballotsReply))),
    readSurveys: vi.fn(() => (surveysReply instanceof Error ? Promise.reject(surveysReply) : Promise.resolve(surveysReply))),
  };
}

async function hero(props = {}, lang = "en") {
  const result = render(<LanguageProvider lang={lang}>
    <MemberVitalsHero data={snapshot} points={1240} onRewards={vi.fn()} onOpenEvents={vi.fn()} onOpenVoting={vi.fn()} {...props} />
  </LanguageProvider>);
  await act(async () => {});
  return result;
}

const row = (name) => screen.getByRole("button", { name: new RegExp(`^${name}`) });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("member Home Vitals hero on the website (#13173)", () => {
  it("draws each ring in its series colour, as much as was done, and nothing for an empty quarter", async () => {
    const { container } = await hero({ api: api({ surveysReply: { done: 0, total: 0 } }) });
    const arcs = [...container.querySelectorAll(".member-vitals__arc")];
    expect(arcs.map((arc) => arc.closest("g").getAttribute("class"))).toEqual([
      "member-vitals__ring member-vitals__ring--meetings",
      "member-vitals__ring member-vitals__ring--votes",
    ]);
    expect(arcs.map((arc) => arc.getAttribute("stroke-dasharray"))).toEqual(["67 100", "33 100"]);
    expect(container.querySelectorAll(".member-vitals__track")).toHaveLength(3);
    expect(row("Surveys answered")).toHaveTextContent("0 of 0");
    const css = readFileSync("src/features/memberHome/memberVitalsHero.css", "utf8");
    expect(css).toContain(".member-vitals__ring--meetings .member-vitals__arc,\n.member-vitals__row--meetings .member-vitals__swatch { stroke: var(--chart-series-1);");
    expect(css).toContain("stroke: var(--chart-series-2)");
    expect(css).toContain("stroke: var(--chart-series-3)");
  });

  it("says 0 of 0 for a quarter with nothing in it", async () => {
    await hero({ api: api({ ballotsReply: [], surveysReply: { done: 0, total: 0 } }), data: { ...snapshot, events: [] } });
    for (const name of ["Meetings attended", "Votes cast", "Surveys answered"]) expect(row(name)).toHaveTextContent(`${name} 0 of 0`);
  });

  it("says which ring could not load and still shows the rest", async () => {
    await hero({ api: api({ surveysReply: new Error("offline") }) });
    expect(row("Surveys answered")).toHaveTextContent("Could not load");
    expect(row("Surveys answered")).toHaveAttribute("data-state", "failed");
    expect(row("Votes cast")).toHaveTextContent("1 of 3");
    expect(row("Meetings attended")).toHaveTextContent("2 of 3");
  });

  it("says Loading while the quarter is read, never a zero", async () => {
    const pending = { readBallots: vi.fn(() => new Promise(() => {})), readSurveys: vi.fn(() => new Promise(() => {})) };
    await hero({ api: pending });
    expect(row("Votes cast")).toHaveTextContent("Loading…");
    expect(row("Surveys answered")).toHaveTextContent("Loading…");
    expect(row("Meetings attended")).toHaveTextContent("2 of 3");
  });

  it("speaks Spanish", async () => {
    await hero({ api: api(), onRewards: vi.fn() }, "es");
    expect(screen.getByRole("heading", { name: "Tu trimestre" })).toBeInTheDocument();
    expect(row("Reuniones a las que asististe")).toHaveTextContent("2 de 3");
    expect(row("Votos emitidos")).toHaveTextContent("1 de 3");
    expect(row("Encuestas respondidas")).toHaveTextContent("3 de 5");
  });

  it("counts from Home's snapshot in the fixture previews, which have no reads", async () => {
    const data = { ...snapshot, planItems: [
      { id: "v1", kind: "ballot", closesAt: "2026-12-30T00:00:00Z", closed: false, receiptCode: "SG-1" },
      { id: "v2", kind: "ballot", closesAt: "2026-12-30T00:00:00Z", closed: false },
      { id: "p1", kind: "pulse", closesAt: "2026-12-30T00:00:00Z", closed: false, participated: true },
    ], organizationSurveys: [{ id: "o1", closesAt: null, answered: false }] };
    await hero({ api: null, data });
    expect(row("Votes cast")).toHaveTextContent("1 of 2");
    expect(row("Surveys answered")).toHaveTextContent("1 of 2");
  });

  it("is member Home's hero: the first card of the overview, before at most three stat cards", async () => {
    render(<LanguageProvider lang="en"><FernHome data={{ ...snapshot, planItems: [{ id: "b", kind: "ballot", title: "Open", closesAt: "2026-12-30T00:00:00Z" }], metrics: { openCases: 2 }, member: { ...snapshot.member, notificationCount: 4 } }}
      showRewards vitalsApi={api()} onRewards={vi.fn()} onOpenVoting={vi.fn()} onOpenCase={vi.fn()} onOpenNotices={vi.fn()} /></LanguageProvider>);
    await act(async () => {});
    const overview = screen.getByRole("region", { name: "At a glance" });
    const cards = [...overview.children];
    expect(cards[0]).toHaveClass("fern-home-card", "member-vitals");
    expect(cards.slice(1).map((card) => card.className)).toEqual(["fern-home-card fern-home-stat", "fern-home-card fern-home-stat", "fern-home-card fern-home-stat"]);
    expect(overview.querySelector(".fern-home-stat--hero")).toBeNull();
  });

  it("draws once as it arrives, again on a switch back to Home, and holds still under Reduce Motion", () => {
    const source = readFileSync("src/features/memberHome/MemberVitalsHero.jsx", "utf8");
    // ChartArrival keys an arrival to the route visit, so a tab switch replays it.
    expect(source).toContain('<ChartArrival name="fern-home:vitals"');
    const css = readFileSync("src/features/memberHome/memberVitalsHero.css", "utf8");
    const motion = css.slice(css.indexOf("@media screen and (prefers-reduced-motion: no-preference)"));
    expect(motion).toContain('[data-arrival="playing"] .member-vitals__arc');
    expect(motion).toContain("var(--sg-motion-duration-arrive-meter)");
    expect(css.slice(0, css.indexOf("@media screen and (prefers-reduced-motion"))).not.toMatch(/animation|transition/);
  });
});

function fakeClient(tables, rpc = {}) {
  const calls = [];
  const builder = (table) => {
    const chain = { table, filters: [] };
    const proxy = new Proxy(chain, {
      get(target, prop) {
        if (prop === "then") {
          const reply = tables[table](target.filters);
          return (resolve, reject) => Promise.resolve(reply).then(resolve, reject);
        }
        return (...args) => { target.filters.push([prop, ...args]); return proxy; };
      },
    });
    calls.push(chain);
    return proxy;
  };
  return {
    calls,
    from: builder,
    rpc: vi.fn((name, args) => Promise.resolve(rpc[name](args))),
  };
}

describe("the Vitals hero's quarter reads", () => {
  it("reads ballots from the quarter's start, counts an early close by when it closed, and only the person's receipts", async () => {
    const client = fakeClient({
      member_ballots: () => ({ data: [
        { id: "a", closes_at: "2026-12-30T00:00:00Z", closed_at: "2026-11-02T00:00:00Z", active: false },
        { id: "b", closes_at: "2026-10-15T00:00:00Z", closed_at: null, active: true },
        { id: "c", closes_at: "2027-01-10T00:00:00Z", closed_at: null, active: true },
      ], error: null }),
      member_ballot_receipts: () => ({ data: [{ ballot_id: "b" }], error: null }),
    });
    const rows = await readVitalsBallots(client, "member-1", NOW.getTime());
    expect(rows).toEqual([
      { id: "a", closesAt: "2026-11-02T00:00:00Z", closed: true, participated: false },
      { id: "b", closesAt: "2026-10-15T00:00:00Z", closed: true, participated: true },
      { id: "c", closesAt: "2027-01-10T00:00:00Z", closed: false, participated: false },
    ]);
    expect(client.calls[0].filters).toContainEqual(["gte", "closes_at", QUARTER_START]);
    expect(client.calls[1].filters).toContainEqual(["eq", "user_id", "member-1"]);
    expect(client.calls[1].filters).toContainEqual(["in", "ballot_id", ["a", "b", "c"]]);
  });

  // Tooling ledger 1553: a chapter with more than 200 ballots this quarter is
  // read a page at a time and counted whole.
  // A member_ballots read the way PostgREST answers it here: ordered by close
  // then id, starting after the cursor in the "or" filter, "limit" rows.
  const ballotServer = (rows) => (filters) => {
    const cursor = filters.find(([name]) => name === "or")?.[1]?.match(/id\.gt\."([^"]+)"/)?.[1];
    const limit = filters.find(([name]) => name === "limit")[1];
    const sorted = [...rows()].sort((a, b) => a.closes_at.localeCompare(b.closes_at) || a.id.localeCompare(b.id));
    const at = cursor ? sorted.findIndex((row) => row.id > cursor) : 0;
    return { data: at < 0 ? [] : sorted.slice(at, at + limit), error: null };
  };
  const ballotsOf = (count, prefix = "b") => Array.from({ length: count }, (_, i) => ({ id: `${prefix}${String(i).padStart(4, "0")}`, closes_at: "2026-12-30T00:00:00Z", closed_at: null, active: true }));

  // Tooling ledger 1553: a chapter with more than 200 ballots this quarter is
  // read a page at a time and counted whole.
  it("reads every page of the quarter's ballots and asks for receipts in pages too", async () => {
    const all = ballotsOf(250);
    const client = fakeClient({
      member_ballots: ballotServer(() => all),
      member_ballot_receipts: (filters) => {
        const ids = filters.find(([name]) => name === "in")[2];
        return { data: ids.filter((id) => id === "b0005" || id === "b0240").map((ballot_id) => ({ ballot_id })), error: null };
      },
    });
    const rows = await readVitalsBallots(client, "member-1", NOW.getTime());
    expect(rows).toHaveLength(250);
    expect(rows.filter((row) => row.participated).map((row) => row.id)).toEqual(["b0005", "b0240"]);
    const ballotReads = client.calls.filter((call) => call.table === "member_ballots");
    expect(ballotReads).toHaveLength(2);
    expect(ballotReads[0].filters).toContainEqual(["order", "id"]);
    expect(ballotReads[0].filters).toContainEqual(["limit", 201]);
    // Ledger 1566: the second page starts after the last ballot read, by key.
    expect(ballotReads[1].filters).toContainEqual(["or", 'closes_at.gt."2026-12-30T00:00:00Z",and(closes_at.eq."2026-12-30T00:00:00Z",id.gt."b0199")']);
    const receiptReads = client.calls.filter((call) => call.table === "member_ballot_receipts");
    expect(receiptReads.map((call) => call.filters.find(([name]) => name === "in")[2].length)).toEqual([200, 50]);
  });

  // Ledger 1566: a ballot removed or added before the cursor between two reads
  // neither drops one from the next page nor repeats one.
  it("neither skips nor repeats a ballot when ballots change between two page reads", async () => {
    let all = ballotsOf(250);
    let reads = 0;
    const server = ballotServer(() => all);
    const client = fakeClient({
      member_ballots: (filters) => {
        const answer = server(filters);
        reads += 1;
        if (reads === 1) all = [...all.filter((row) => row.id !== "b0010"), { ...all[0], id: "a0000" }];
        return answer;
      },
      member_ballot_receipts: () => ({ data: [], error: null }),
    });
    const rows = await readVitalsBallots(client, "member-1", NOW.getTime());
    const ids = rows.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("b0200");
    expect(ids).toContain("b0249");
    expect(ids).toHaveLength(250);
  });

  it("counts a ballot re-dated between two page reads once", async () => {
    const first = ballotsOf(201);
    const client = fakeClient({
      member_ballots: (filters) => filters.some(([name]) => name === "or")
        ? { data: [{ ...first[3], closes_at: "2026-12-31T00:00:00Z" }, first[200]], error: null }
        : { data: first, error: null },
      member_ballot_receipts: () => ({ data: [], error: null }),
    });
    const rows = await readVitalsBallots(client, "member-1", NOW.getTime());
    expect(rows.filter((row) => row.id === "b0003")).toHaveLength(1);
    expect(rows).toHaveLength(201);
  });

  // Ledger 1566: exactly 5,000 counts; only more than that says it could not.
  it("counts a quarter of exactly 5,000 ballots, and says it could not count past that", async () => {
    const exact = fakeClient({ member_ballots: ballotServer(() => ballotsOf(5000)), member_ballot_receipts: () => ({ data: [], error: null }) });
    await expect(readVitalsBallots(exact, "member-1", NOW.getTime())).resolves.toHaveLength(5000);
    expect(exact.calls.filter((call) => call.table === "member_ballots")).toHaveLength(25);
    const over = fakeClient({ member_ballots: ballotServer(() => ballotsOf(5001)), member_ballot_receipts: () => ({ data: [], error: null }) });
    await expect(readVitalsBallots(over, "member-1", NOW.getTime())).rejects.toThrow("Too many ballots");
  });

  it("refuses a failed ballot read rather than counting none", async () => {
    const client = fakeClient({ member_ballots: () => ({ data: null, error: { message: "denied" } }) });
    await expect(readVitalsBallots(client, "member-1", NOW.getTime())).rejects.toEqual({ message: "denied" });
  });

  it("asks the survey participation read for this quarter up to now", async () => {
    const client = fakeClient({}, { get_member_survey_participation: () => ({ data: { from: QUARTER_START, to: NOW.toISOString(), offered: 4, answered: 1 }, error: null }) });
    await expect(readVitalsSurveys(client, NOW.getTime())).resolves.toEqual({ done: 1, total: 4 });
    expect(client.rpc).toHaveBeenCalledWith("get_member_survey_participation", { p_from: QUARTER_START, p_to: NOW.toISOString() });
  });

  it("refuses a survey reply that is an error or carries no counts", async () => {
    const failed = fakeClient({}, { get_member_survey_participation: () => ({ data: null, error: { message: "mfa required" } }) });
    await expect(readVitalsSurveys(failed, NOW.getTime())).rejects.toEqual({ message: "mfa required" });
    const empty = fakeClient({}, { get_member_survey_participation: () => ({ data: { offered: 1, answered: 2 }, error: null }) });
    await expect(readVitalsSurveys(empty, NOW.getTime())).rejects.toThrow("no counts");
  });

  it("has no reads without a client", () => {
    expect(createMemberVitalsApi(null)).toBeNull();
    expect(createMemberVitalsApi({ rpc() {}, from() {} })).toEqual({ readBallots: expect.any(Function), readSurveys: expect.any(Function) });
  });
});
