// Record #13252 (REQ-UG-STAFF-DESK-FIGURES-TRENDS-TABLE-20261208):
// the staff desks' period reads turned into figures, the Week / Month / Year
// switch that asks for another period, floored values
// (2B) and periods the records cannot prove (4A), and the demo's answer.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { staffDeskT } from "../src/lib/i18n/staffDeskFigures.js";
import { DeskTrendsFigures } from "../src/components/staffDesk/DeskTrendsFigures.jsx";
import { figuresFromDeskTrends, periodName, resolutionPeriod, zoneName } from "../src/components/staffDesk/deskTrends.js";
import { demoDeskTrends, demoPeriods } from "../src/components/staffDesk/demoDeskTrends.js";

const payload = (overrides = {}) => ({
  unit: "month", timeZone: "America/Chicago", floor: 30,
  periods: [{ start: "2026-10-01", end: "2026-10-31" }, { start: "2026-11-01", end: "2026-11-30" }, { start: "2026-12-01", end: "2026-12-10" }],
  figures: {
    openCases: { unit: "count", goodWhen: "down", history: [40, 42, 46], reasons: [null, null, null] },
    stewardCount: { unit: "count", goodWhen: "up", history: [null, null, 31], reasons: ["history_unavailable", "small_group", null] },
    resolutionRate: { unit: "percent", goodWhen: "up", history: [50, 48, null], reasons: [null, null, "small_group"] },
  },
  ...overrides,
});
const labels = { openCases: "Open cases", stewardCount: "Stewards", resolutionRate: "Resolution rate" };
const wrap = (node, lang = "en") => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);
afterEach(cleanup);

describe("a desk's period read as figures", () => {
  it("keeps the desk's order and labels, the last two values as current and previous, and each reason", () => {
    const shaped = figuresFromDeskTrends(payload(), labels, "en");
    expect(shaped.unit).toBe("month");
    expect(shaped.floor).toBe(30);
    expect(shaped.figures.map((figure) => figure.key)).toEqual(["openCases", "stewardCount", "resolutionRate"]);
    expect(shaped.figures[0]).toMatchObject({ label: "Open cases", value: 46, previous: 42, goodWhen: "down", unit: "count" });
    expect(shaped.figures[0].history.map((point) => point.label)).toEqual(["Oct", "Nov", "Dec"]);
    expect(shaped.figures[1]).toMatchObject({ value: 31, previous: null, previousReason: "small_group" });
    expect(shaped.figures[1].history[0]).toEqual({ label: "Oct", value: null, reason: "history_unavailable" });
    expect(shaped.figures[2]).toMatchObject({ value: null, reason: "small_group", unit: "percent" });
  });

  it("carries the Advisor read's restricted count only when it is a whole number (#14655)", () => {
    expect(figuresFromDeskTrends(payload({ restrictedOpen: 2 }), labels, "en").restrictedOpen).toBe(2);
    expect(figuresFromDeskTrends(payload({ restrictedOpen: 0 }), labels, "en").restrictedOpen).toBe(0);
    for (const value of [undefined, null, -1, 1.5, "2"]) {
      expect(figuresFromDeskTrends(payload({ restrictedOpen: value }), labels, "en").restrictedOpen, String(value)).toBeNull();
    }
  });

  it("says under the tiles how many counted cases are restricted, and nothing when none are (#14655)", async () => {
    const note = (count) => `${count} restricted, counted only`;
    wrap(<DeskTrendsFigures name="advisor-desk" labels={labels} loadTrends={async () => payload({ restrictedOpen: 3 })} restrictedNote={note} />);
    expect(await screen.findByText("3 restricted, counted only")).toBeTruthy();
    cleanup();
    wrap(<DeskTrendsFigures name="advisor-desk" labels={labels} loadTrends={async () => payload({ restrictedOpen: 0 })} restrictedNote={note} />);
    await screen.findAllByText("Open cases");
    await waitFor(() => expect(document.querySelector("[data-desk-restricted-count]")).toBeNull());
    expect(screen.queryByText(/restricted, counted only/)).toBeNull();
  });

  // #15991: a Grievance coordinator can open the cases behind a hidden figure.
  it.each(["en", "es"])("names the rule while a current figure is held back, and only then (%s)", async (lang) => {
    const rule = t(lang, "coordinator.hiddenRule");
    const desk = (figures) => wrap(<DeskTrendsFigures name="coordinator-desk" labels={labels} loadTrends={async () => payload(figures && { figures })} hiddenRule={rule} />, lang);
    desk();
    expect(await screen.findByText(rule)).toBeVisible();
    expect(rule).not.toMatch(/\d/u);
    cleanup();
    const { openCases, stewardCount } = payload().figures;
    desk({ openCases, stewardCount });
    await screen.findAllByText("46");
    expect(screen.queryByText(rule)).toBeNull();
    cleanup();
    desk({ openCases: { ...openCases, history: [40, 42, null], reasons: [null, null, "history_unavailable"] } });
    await screen.findAllByText(staffDeskT(lang, "deskFigures.unavailableReason"));
    expect(screen.queryByText(rule)).toBeNull();
  });

  it("leaves out a figure the read did not send, and treats a null with no known reason as hidden", () => {
    const shaped = figuresFromDeskTrends(payload({ figures: { openCases: { history: [1, null, 3], reasons: [] } } }), labels, "en");
    expect(shaped.figures).toHaveLength(1);
    expect(shaped.figures[0].history[1].reason).toBe("small_group");
    expect(shaped.figures[0].goodWhen).toBeUndefined();
  });

  it("carries the counted chapter, keeps a legacy answer, and rejects a chapter id without a chapter name (#16328)", () => {
    expect(figuresFromDeskTrends(payload({ chapterId: "ch-1", chapterName: "Alder", hasOtherChapters: false }), labels, "en"))
      .toMatchObject({ chapterId: "ch-1", chapterName: "Alder", hasOtherChapters: false });
    expect(figuresFromDeskTrends(payload(), labels, "en")).toMatchObject({ chapterId: null, chapterName: null, hasOtherChapters: null });
    expect(figuresFromDeskTrends(payload({ chapterId: "ch-1", chapterName: "" }), labels, "en")).toBeNull();
    expect(figuresFromDeskTrends(payload({ chapterId: "ch-1" }), labels, "en")).toBeNull();
  });

  it.each([
    ["no periods", { periods: null }],
    ["an unknown unit", { unit: "quarter" }],
    ["an unreadable period start", { periods: [{ start: "soon" }, { start: "2026-11-01" }, { start: "2026-12-01" }] }],
    ["a history of the wrong length", { figures: { openCases: { history: [1], reasons: [] } } }],
    ["no figures", { figures: null }],
  ])("answers null for a malformed read (%s), so the desk says it cannot load", (_name, overrides) => {
    expect(figuresFromDeskTrends(payload(overrides), labels, "en")).toBeNull();
  });

  it("falls back to the floor of 25 when the read names none", () => {
    expect(figuresFromDeskTrends(payload({ floor: null }), labels, "en").floor).toBe(25);
  });

  it.each([
    ["week", "en", "Dec 7"], ["week", "es", "7 dic"], ["month", "en", "Dec"], ["month", "es", "dic"], ["year", "en", "2026"],
  ])("names a %s period from its first day in %s", (unit, lang, expected) => {
    expect(periodName("2026-12-07", unit, lang)).toBe(expected);
  });

  it("names the zone by its short English name, and nothing for an unknown zone", () => {
    expect(zoneName("America/Chicago", new Date("2026-12-10T12:00:00Z"))).toBe("CST");
    expect(zoneName("Not/AZone")).toBeNull();
    expect(zoneName(null)).toBeNull();
    expect(periodName("not a day", "month", "en")).toBe("");
  });
});

describe("a desk drawing its period read", () => {
  it("loads the month first, asks again for the week chosen, and names it in each change line", async () => {
    const loadTrends = vi.fn(async (unit) => ({ ...payload(), unit }));
    wrap(<DeskTrendsFigures loadTrends={loadTrends} labels={labels} scope="Cases you can see in this chapter." />);
    expect(await screen.findByText("Up 4 since last month")).toBeInTheDocument();
    expect(loadTrends).toHaveBeenLastCalledWith("month");
    expect(screen.getByText("Cases you can see in this chapter.")).toBeInTheDocument();
    expect(screen.getByText("Times in CST")).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("group", { name: "Show by" })).getByRole("button", { name: "Week" }));
    expect(await screen.findByText("Up 4 since last week")).toBeInTheDocument();
    expect(loadTrends).toHaveBeenLastCalledWith("week");
    expect(within(screen.getByRole("article", { name: "Stewards" })).getByText("The earlier period is hidden, so there is no change to show")).toBeInTheDocument();
  });

  it("says each figure could not load and offers Try again when the read fails or is malformed, never 0", async () => {
    const loadTrends = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ unit: "month" }).mockResolvedValue(payload());
    wrap(<DeskTrendsFigures loadTrends={loadTrends} labels={labels} />, "es");
    await waitFor(() => expect(screen.getAllByText("No se pudo cargar esta cifra.")).toHaveLength(3));
    expect(screen.getByRole("region", { name: "Cifras del escritorio" })).not.toHaveTextContent(/\b0\b/);
    fireEvent.click(screen.getAllByRole("button", { name: "Reintentar" })[0]);
    await waitFor(() => expect(screen.getAllByText("No se pudo cargar esta cifra.")).toHaveLength(3));
    expect(loadTrends).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getAllByRole("button", { name: "Reintentar" })[0]);
    expect(await screen.findByText("Sube 4 desde el mes pasado")).toBeInTheDocument();
  });

  it("drops an earlier unit's late answer", async () => {
    let answerMonth;
    const loadTrends = vi.fn((unit) => (unit === "month" ? new Promise((resolve) => { answerMonth = resolve; }) : Promise.resolve({ ...payload(), unit })));
    wrap(<DeskTrendsFigures loadTrends={loadTrends} labels={labels} />);
    await waitFor(() => expect(loadTrends).toHaveBeenCalledWith("month"));
    // The switch is there while the first period loads.
    expect(screen.getByRole("group", { name: "Show by" })).toBeVisible();
    fireEvent.click(within(screen.getByRole("group", { name: "Show by" })).getByRole("button", { name: "Year" }));
    expect(await screen.findByText("Up 4 since last year")).toBeInTheDocument();
    await act(async () => { answerMonth({ ...payload(), unit: "month" }); });
    expect(screen.queryByText("Up 4 since last month")).toBeNull();
  });

  it("lets a desk make a figure open its breakdown, expanded while it is open", async () => {
    const onSelect = vi.fn();
    wrap(<DeskTrendsFigures loadTrends={async () => payload()} labels={labels}
      select={(key) => (key === "openCases" ? { onSelect, active: true, controls: "breakdown" } : {})} />);
    const tile = await screen.findByRole("button", { name: /^Open cases/ });
    expect(tile).toHaveAttribute("aria-expanded", "true");
    expect(tile).toHaveAttribute("aria-controls", "breakdown");
    fireEvent.click(tile);
    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.getByRole("article", { name: "Stewards" })).toBeInTheDocument();
  });
});

describe("the demo's period reads", () => {
  it("gives 12 periods ending today in the group's zone, weeks starting Monday", () => {
    const now = new Date("2026-12-10T15:00:00Z");
    const weeks = demoPeriods("week", now);
    expect(weeks).toHaveLength(12);
    expect(weeks.at(-1)).toEqual({ start: "2026-12-07", end: "2026-12-10" });
    expect(weeks.at(-2)).toEqual({ start: "2026-11-30", end: "2026-12-06" });
    expect(demoPeriods("month", now).at(0)).toEqual({ start: "2026-01-01", end: "2026-01-31" });
    expect(demoPeriods("year", now).slice(-2)).toEqual([{ start: "2025-01-01", end: "2025-12-31" }, { start: "2026-01-01", end: "2026-12-10" }]);
  });

  it.each(["coordinator", "advisor", "admin"])("answers the %s desk in the read's shape, under the floor as small_group, never 0", (desk) => {
    const read = demoDeskTrends(desk, "week", new Date("2026-12-10T15:00:00Z"));
    expect(read).toMatchObject({ unit: "week", timeZone: "America/New_York", floor: 25 });
    for (const figure of Object.values(read.figures)) {
      expect(figure.history).toHaveLength(12);
      figure.history.forEach((value, index) => {
        if (value === null) expect(["small_group", "history_unavailable"]).toContain(figure.reasons[index]);
        // The floor counts things; a rate is shown only when both its counts were.
        else if (figure.unit === "count") expect(value).toBeGreaterThanOrEqual(25);
      });
    }
    expect(figuresFromDeskTrends(read, Object.fromEntries(Object.keys(read.figures).map((key) => [key, key])), "en")).not.toBeNull();
  });

  it("refuses a desk it has no read for", () => {
    expect(() => demoDeskTrends("treasurer")).toThrow(/treasurer/);
  });
});

// #13918: the Resolution rate breakdown reads the tile's own period.
describe("resolutionPeriod", () => {
  it("gives the selected period's rate and the counts behind it", () => {
    expect(resolutionPeriod(demoDeskTrends("coordinator", "year"), "en")).toEqual({
      unit: "year", floor: 25,
      rate: { value: 25, reason: undefined }, resolved: { value: 28, reason: undefined }, open: { value: 85, reason: undefined },
    });
  });

  it("keeps a withheld value's reason", () => {
    const trends = demoDeskTrends("coordinator", "month");
    const count = trends.figures.resolved.history.length;
    const payload = { ...trends, figures: { ...trends.figures,
      resolved: { ...trends.figures.resolved, history: Array(count).fill(null), reasons: Array(count).fill("history_unavailable") } } };
    expect(resolutionPeriod(payload, "en").resolved).toEqual({ value: null, reason: "history_unavailable" });
  });

  it("is null for no read, a malformed read or a desk without the three figures", () => {
    expect(resolutionPeriod(null, "en")).toBeNull();
    expect(resolutionPeriod({ unit: "month" }, "en")).toBeNull();
    expect(resolutionPeriod(demoDeskTrends("advisor", "month"), "en")).toBeNull();
  });
});

// #13918: the Advisor read releases only today's members covered
// and steward count, and the demo answers the same way.
describe("the demo Advisor's coverage history", () => {
  it.each(["week", "month", "year"])("shows only today's members covered and stewards by %s", (unit) => {
    const { figures } = demoDeskTrends("advisor", unit);
    for (const key of ["membersCovered", "stewardCount"]) {
      expect(figures[key].history.slice(0, -1).every((value) => value === null), key).toBe(true);
      expect(figures[key].reasons.slice(0, -1).every((reason) => reason === "history_unavailable"), key).toBe(true);
      expect(typeof figures[key].history.at(-1), key).toBe("number");
    }
  });
});

// Ledger 1620: grants are counted from the day they began to record what they
// changed; the read and the demo answer History unavailable before that.
describe("the demo Admin's staff roles granted", () => {
  it.each(["week", "month", "year"])("reads History unavailable before recording began, by %s", (unit) => {
    const { roleGrants } = demoDeskTrends("admin", unit).figures;
    expect(roleGrants.reasons.slice(0, -1).every((reason) => reason === "history_unavailable")).toBe(true);
    expect(roleGrants.reasons.at(-1)).not.toBe("history_unavailable");
  });
});
