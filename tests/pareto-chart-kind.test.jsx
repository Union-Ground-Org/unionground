import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ParetoChart from "../src/components/charts/ParetoChart.jsx";
import { ParetoCard } from "../src/components/charts/ParetoCard.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { PARETO_FLOOR, PARETO_MEMBER_FLOOR, buildPareto, paretoFloor, paretoHeights, paretoRowsFromItems } from "../src/features/charts/pareto.js";
import { paretoCopy, paretoSentence } from "../src/features/charts/chartCopy.js";
import { buildOrganizationStatsSuite } from "../src/features/analytics/stats.js";
import { INTAKE_CATEGORIES, loadIntakeCountsByType } from "../src/features/charts/intakeByType.js";
import { IntakeByTypeCard } from "../src/components/charts/IntakeByTypeCard.jsx";

// REQ-UG-PARETO-CHART-KIND-GRIEVANCES-INTAKE-SURVEY-REASONS-20261208
// (#13175): the owner's Pareto chart (standards list 2.11).

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");

const ROWS = [
  { key: "Pay", label: "Pay", value: 30 },
  { key: "Discipline", label: "Discipline", value: 120 },
  { key: "Safety", label: "Safety", value: 8 },
  { key: "Scheduling", label: "Scheduling", value: 50 },
  { key: "Telework", label: "Telework", value: null },
  { key: "Other", label: "Other", value: 0 },
];

describe("Pareto figures", () => {
  it("sorts largest first and carries each bar's share and running share of the shown total", () => {
    const pareto = buildPareto(ROWS, { floor: 25 });
    expect(pareto.bars.map((row) => row.label)).toEqual(["Discipline", "Scheduling", "Pay"]);
    expect(pareto.total).toBe(200);
    expect(pareto.bars.map((row) => row.share)).toEqual([60, 25, 15]);
    expect(pareto.bars.map((row) => row.cumulative)).toEqual([60, 85, 100]);
  });

  it("lists a category under the floor, or withheld by the server, as Hidden and never as zero or a bar", () => {
    const pareto = buildPareto(ROWS, { floor: 25 });
    expect(pareto.hidden.map((row) => row.label)).toEqual(["Safety", "Telework"]);
    expect(pareto.bars.some((row) => row.label === "Safety" || row.label === "Telework")).toBe(false);
    // A zero is no category at all.
    expect([...pareto.bars, ...pareto.hidden].some((row) => row.label === "Other")).toBe(false);
    // A hidden count never reaches the total the shares are taken from.
    expect(pareto.total).toBe(30 + 120 + 50);
  });

  it("names the leading categories up to 80% of the total", () => {
    expect(buildPareto(ROWS, { floor: 25 }).leaders).toEqual({ count: 2, share: 85, labels: ["Discipline", "Scheduling"] });
    expect(buildPareto([{ label: "Pay", value: 40 }], { floor: 25 }).leaders).toEqual({ count: 1, share: 100, labels: ["Pay"] });
    expect(buildPareto([], { floor: 25 }).leaders).toBeNull();
  });

  it("applies ten for what members see and 25 for everyone else, or the organization's higher limit", () => {
    expect(paretoFloor({ audience: "member" })).toBe(PARETO_MEMBER_FLOOR);
    expect(paretoFloor()).toBe(PARETO_FLOOR);
    expect(paretoFloor({ floor: 12 })).toBe(25);
    expect(paretoFloor({ floor: 40 })).toBe(40);
  });

  it("merges a repeated key, and a merged withheld value stays withheld", () => {
    const pareto = buildPareto([
      { key: "a", label: "A", value: 20 }, { key: "a", label: "A", value: 20 },
      { key: "b", label: "B", value: 30 }, { key: "b", label: "B", value: null },
    ], { floor: 25 });
    expect(pareto.bars).toEqual([{ key: "a", label: "A", value: 40, share: 100, cumulative: 100 }]);
    expect(pareto.hidden).toEqual([{ key: "b", label: "B" }]);
  });

  it("counts items by category for a desk that holds the rows", () => {
    const items = [{ category: "safety" }, { category: "safety" }, { category: "question" }, { category: "" }, {}];
    expect(paretoRowsFromItems(items, (item) => item.category, (key) => key.toUpperCase()))
      .toEqual([{ key: "safety", label: "SAFETY", value: 2 }, { key: "question", label: "QUESTION", value: 1 }]);
  });
});

describe("Pareto sentence", () => {
  const pareto = buildPareto(ROWS, { floor: 25 });
  it("says, in English and Spanish, which few categories make up most of what is shown", () => {
    expect(paretoSentence(pareto, { lang: "en", use: "grievances" })).toBe("Discipline and Scheduling make up 85% of the issues shown.");
    expect(paretoSentence(pareto, { lang: "es", use: "grievances" })).toBe("Discipline y Scheduling representan el 85 % de los asuntos que se muestran.");
    const whole = buildPareto(ROWS.slice(0, 2), { floor: 25 });
    expect(paretoSentence(whole, { lang: "en", use: "intake" })).toBe("Discipline makes up 80% of reports.");
  });

  it("uses Spanish e before stressed Í and hí and y before hiato/hielo", () => {
    const indices = buildPareto([
      { key: "horario", label: "Horario", value: 50 },
      { key: "indices", label: "Índices", value: 40 },
      { key: "otros", label: "Otros", value: 10 },
    ], { floor: 10 });
    const higado = buildPareto([
      { key: "horario", label: "Horario", value: 50 },
      { key: "higado", label: "hígado", value: 40 },
      { key: "otros", label: "Otros", value: 10 },
    ], { floor: 10 });
    const hiato = buildPareto([
      { key: "horario", label: "Horario", value: 50 },
      { key: "hiato", label: "Hiato", value: 40 },
      { key: "otros", label: "Otros", value: 10 },
    ], { floor: 10 });
    const three = buildPareto([
      { key: "horario", label: "Horario", value: 35 },
      { key: "hiato", label: "Hiato", value: 30 },
      { key: "indices", label: "Índices", value: 25 },
      { key: "otros", label: "Otros", value: 10 },
    ], { floor: 10 });
    expect(paretoSentence(indices, { lang: "es", use: "grievances" })).toContain("Horario e Índices");
    expect(paretoSentence(higado, { lang: "es", use: "grievances" })).toContain("Horario e hígado");
    expect(paretoSentence(hiato, { lang: "es", use: "grievances" })).toContain("Horario y Hiato");
    expect(paretoSentence(three, { lang: "es", use: "grievances" })).toContain("Horario, Hiato e Índices");
  });

  it("has every word in both languages", () => {
    const en = paretoCopy("en", "survey");
    const es = paretoCopy("es", "survey");
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    for (const use of ["grievances", "intake", "survey"]) expect(paretoCopy("es", use).title).not.toBe(paretoCopy("en", use).title);
  });
});

describe("Pareto chart on the website", () => {
  const renderChart = (props, lang = "en") => render(<LanguageProvider lang={lang}><ParetoChart name={null} use="grievances" {...props} /></LanguageProvider>);

  it("draws the bars in series 1, the running share in series 2, the Hidden slot and the sentence", () => {
    const { container } = renderChart({ pareto: buildPareto(ROWS, { floor: 25 }) });
    expect(container.querySelectorAll(".ug-pareto__bar")).toHaveLength(3);
    expect(container.querySelectorAll(".ug-pareto__hidden")).toHaveLength(2);
    expect(container.querySelector(".ug-pareto__line")).not.toBeNull();
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("Discipline and Scheduling make up 85%");
    expect(screen.getAllByText("Hidden: fewer than 25, to protect a small group.")).toHaveLength(2);
    expect(screen.getByText("Discipline and Scheduling make up 85% of the issues shown.")).toBeTruthy();
    const css = read("src/components/charts/paretoChart.css");
    expect(css).toMatch(/\.ug-pareto__bar \{ fill: var\(--chart-series-1\); \}/);
    expect(css).toMatch(/\.ug-pareto__line \{ stroke: var\(--chart-series-2\);/);
  });

  // #14614: the bars stood against the largest bar and the line against 100%, so a 30% bar looked like 76%.
  it("draws bars and line on the one percent scale the axis names", () => {
    const { container } = renderChart({ pareto: buildPareto([
      { label: "Pay", value: 30 }, { label: "Discipline", value: 25 }, { label: "Leave", value: 25 }, { label: "Safety", value: 20 },
    ], { floor: 10 }) });
    const at = (node, name) => Number(node.getAttribute(name));
    const [top, , bottom] = [...container.querySelectorAll(".ug-pareto__grid")].map((line) => at(line, "y1"));
    const percent = (y) => Math.round(((bottom - y) / (bottom - top)) * 100);
    const bars = [...container.querySelectorAll(".ug-pareto__bar")];
    expect(bars.map((bar) => percent(at(bar, "y")))).toEqual([30, 25, 25, 20]);
    for (const bar of bars) expect(at(bar, "y") + at(bar, "height")).toBeCloseTo(bottom);
    const line = container.querySelector(".ug-pareto__line").getAttribute("points").split(" ").map((point) => Number(point.split(",")[1]));
    expect(line.map(percent)).toEqual([30, 55, 80, 100]);
    expect(line[0]).toBeCloseTo(at(bars[0], "y"));
    expect([...container.querySelectorAll(".ug-pareto__label")].map((row) => row.textContent)).toEqual(["Pay30 · 30% · 30% so far", "Discipline25 · 25% · 55% so far", "Leave25 · 25% · 80% so far", "Safety20 · 20% · 100% so far"]);
    expect(screen.getByText("Bars show each category’s share. The line adds them up.")).toBeTruthy();
  });

  it("says that the percents are of the shown categories when some are hidden, and never 0% for a real count", () => {
    const pareto = buildPareto([{ label: "Pay", value: 9990 }, { label: "Leave", value: 25 }, { label: "Safety", value: 8 }], { floor: 25 });
    const { container, unmount } = renderChart({ pareto });
    expect([...container.querySelectorAll(".ug-pareto__label")][1].textContent).toBe("Leave25 · under 1% · 100% so far");
    expect(screen.getByText("Bars show each category’s share of the ones shown. The line adds them up.")).toBeTruthy();
    unmount();
    renderChart({ pareto }, "es");
    expect(screen.getByText(/menos del 1\s%/)).toBeTruthy();
    expect(screen.getByText("Las barras muestran el porcentaje de cada categoría entre las que se ven. La línea suma esos porcentajes.")).toBeTruthy();
  });

  it("keeps the heights exact where the shown percents are rounded", () => {
    const pareto = buildPareto([{ label: "A", value: 100 }, { label: "B", value: 50 }, { label: "C", value: 50 }, { label: "D", value: 25 }], { floor: 25 });
    const heights = paretoHeights(pareto);
    expect(heights.reduce((sum, { bar }) => sum + bar, 0)).toBeCloseTo(100);
    expect(heights.at(-1).line).toBe(100);
    expect(heights[0].line).toBe(heights[0].bar);
    expect(paretoHeights(buildPareto([], { floor: 25 }))).toEqual([]);
  });

  it("shows the same numbers as a table one tap away", () => {
    renderChart({ pareto: buildPareto(ROWS, { floor: 25 }) });
    fireEvent.click(screen.getByRole("button", { name: "Show as a table" }));
    const table = screen.getByRole("table");
    expect(table.textContent).toContain("Discipline");
    expect(table.textContent).toContain("120");
    expect(table.textContent).toContain("85%");
    expect(table.textContent).toContain("Hidden: fewer than 25");
    expect(screen.getByRole("button", { name: "Show as a chart" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("says so when every category is hidden, and when there is nothing to count", () => {
    renderChart({ pareto: buildPareto([{ label: "Pay", value: 3 }], { floor: 25 }) });
    expect(screen.getByText("Every category has fewer than 25, so each is hidden to protect a small group.")).toBeTruthy();
    renderChart({ pareto: buildPareto([], { floor: 25 }) }, "es");
    expect(screen.getByText("Todavía no hay nada que contar.")).toBeTruthy();
  });

  it("says the figures could not load and offers Try again", () => {
    let retried = 0;
    render(<LanguageProvider lang="en"><ParetoCard status="error" use="intake" onRetry={() => { retried += 1; }} /></LanguageProvider>);
    expect(screen.getByText("This chart could not be loaded.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retried).toBe(1);
  });

  it("loads the chart in its own chunk, so nothing joins the first download", () => {
    expect(read("src/components/charts/ParetoCard.jsx")).toMatch(/lazyView\(\(\) => import\("\.\/ParetoChart\.jsx"\)\)/);
    for (const user of ["src/features/analytics/ui/AnalyticsCoreDesk.jsx", "src/components/charts/IntakeByTypeCard.jsx", "src/features/engagement/StaffEngagement.jsx"]) {
      expect(read(user)).not.toMatch(/charts\/ParetoChart\.jsx/);
      expect(read(user)).toMatch(/(?:charts\/|\.\/)ParetoCard\.jsx/);
    }
    // #13433: the Voice panel's chart is the card that owns its count read.
    expect(read("src/views/ProductHubView.jsx")).not.toMatch(/charts\/ParetoChart\.jsx/);
    expect(read("src/views/ProductHubView.jsx")).toMatch(/charts\/IntakeByTypeCard\.jsx/);
  });
});

describe("grievances by issue in the organization statistics", () => {
  // #13710: Statistics also shows the Open and Resolved totals, so a chart or
  // table that hid one issue would let it be worked out by subtraction.
  const snapshot = (counts) => ({
    chapters: [{ id: "c1", organizationId: "o1", memberCount: 400, stewardCount: 4, label: "North" }],
    cases: counts.flatMap(([issue, active, resolved]) => [
      ...(active ? [{ organizationId: "o1", chapterId: "c1", status: "active", step: 1, workplaceKey: issue, count: active }] : []),
      ...(resolved ? [{ organizationId: "o1", chapterId: "c1", status: "resolved", step: 2, workplaceKey: issue, count: resolved }] : []),
    ]),
    membership: { organizationId: "o1", active: 400 },
  });
  const suite = (counts) => buildOrganizationStatsSuite(snapshot(counts), { organizationId: "o1" });

  /**
   * The small issues a reader can name and also count exactly from what
   * Statistics publishes: the Open and Resolved totals, the Pareto's bars and
   * hidden names, and the hotspots table's rows. Solved as linear algebra over
   * the issues whose counts are not shown (one equation: they add up to the
   * total less the shown ones), independent of how the suite decides.
   */
  function exposedSmallIssues(counts, stats, floor = 25) {
    const shown = new Map();
    const named = new Set();
    for (const bar of stats.grievancesByIssue?.bars ?? []) { shown.set(bar.label, bar.value); named.add(bar.label); }
    for (const row of stats.grievancesByIssue?.hidden ?? []) named.add(row.label);
    for (const row of stats.workplaces?.rows ?? []) { shown.set(row.name, row.grievances); named.add(row.name); }
    const total = (stats.overview.openCases ?? 0) + (stats.overview.resolvedCases ?? 0);
    const issues = counts.filter(([, a, r]) => a + r > 0).map(([issue]) => issue);
    const unknown = issues.filter((issue) => !shown.has(issue));
    // One equation over the unknown counts; a count follows exactly only when
    // it is the one unknown left, and only matters when the reader can name it.
    return counts.filter(([issue, a, r]) => a + r > 0 && a + r < floor)
      .map(([issue]) => issue)
      .filter((issue) => named.has(issue) && (shown.has(issue) || (unknown.length === 1 && unknown[0] === issue && Number.isFinite(total))));
  }

  it("withholds the whole chart and the hotspots table once any issue is under the floor", () => {
    const counts = [["Discipline", 60, 40], ["Pay", 35, 30], ["Safety", 4, 3]];
    const stats = suite(counts);
    expect(stats.overview.openCases + stats.overview.resolvedCases).toBe(172);
    // Today's rule left Safety's 7 to 172 less 100 and 65:
    expect(exposedSmallIssues(counts, { ...stats, grievancesByIssue: buildPareto([["Discipline", 100], ["Pay", 65], ["Safety", 7]].map(([label, value]) => ({ label, value })), { floor: 25 }), workplaces: { rows: [] } })).toEqual(["Safety"]);
    expect(stats.grievancesByIssue).toMatchObject({ withheld: true, bars: [], hidden: [], total: 0 });
    expect(stats.workplaces).toMatchObject({ enoughData: false, reason: "small_group_withheld" });
    expect(exposedSmallIssues(counts, stats)).toEqual([]);
  });

  it("still draws every issue when none is under the floor", () => {
    const stats = suite([["Discipline", 60, 40], ["Pay", 35, 30]]);
    expect(stats.grievancesByIssue.withheld).toBe(false);
    expect(stats.grievancesByIssue.bars.map((row) => [row.label, row.value])).toEqual([["Discipline", 100], ["Pay", 65]]);
    expect(stats.workplaces.rows.map((row) => row.name).sort()).toEqual(["Discipline", "Pay"]);
  });

  it("leaves no small issue named and countable in 400 seeded organizations", () => {
    let seed = 13710;
    const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let n = 0; n < 400; n += 1) {
      const issues = 1 + Math.floor(next() * 6);
      const counts = Array.from({ length: issues }, (_, i) => {
        const small = next() < 0.35;
        const part = () => (small ? Math.floor(next() * 13) : Math.floor(next() * 70));
        return [`Issue ${i}`, part(), part()];
      });
      const stats = suite(counts);
      const label = JSON.stringify(counts);
      expect(exposedSmallIssues(counts, stats), label).toEqual([]);
      if (stats.grievancesByIssue && !stats.grievancesByIssue.withheld) expect(stats.grievancesByIssue.hidden, label).toEqual([]);
    }
  });

  it("withholds the Cases status table whole when one status is under the floor, since Resolved counts resolved and closed", () => {
    const rows = (closed) => ({
      chapters: [{ id: "c1", organizationId: "o1", memberCount: 400, stewardCount: 4, label: "North" }],
      cases: [
        { organizationId: "o1", chapterId: "c1", status: "active", step: 1, workplaceKey: "Pay", count: 60 },
        { organizationId: "o1", chapterId: "c1", status: "resolved", step: 2, workplaceKey: "Pay", count: 50 },
        ...(closed ? [{ organizationId: "o1", chapterId: "c1", status: "closed", step: 2, workplaceKey: "Pay", count: closed }] : []),
      ],
      membership: { organizationId: "o1", active: 400 },
    });
    const small = buildOrganizationStatsSuite(rows(4), { organizationId: "o1" });
    // Resolved is 54; a table showing resolved 50 and leaving closed out would give closed away as 4.
    expect(small.overview.resolvedCases).toBe(54);
    expect(small.cases).toMatchObject({ statusWithheld: true, statusFloored: false, byStatus: [] });
    const large = buildOrganizationStatsSuite(rows(30), { organizationId: "o1" });
    expect(large.cases.statusWithheld).toBe(false);
    expect(large.cases.byStatus.map((row) => row.name).sort()).toEqual(["active", "closed", "resolved"]);
  });

  it("says why a withheld chart is not drawn, in English and Spanish", () => {
    const withheld = buildPareto([{ label: "Discipline", value: 100 }, { label: "Safety", value: 7 }], { floor: 25, withholdSmallGroups: true });
    const { unmount } = render(<LanguageProvider lang="en"><ParetoChart pareto={withheld} use="grievances" name={null} /></LanguageProvider>);
    expect(screen.getByText("This chart is hidden: a group has fewer than 25, and showing the others would let its number be worked out from the totals.")).toBeTruthy();
    expect(screen.queryByText("Safety")).toBeNull();
    unmount();
    render(<LanguageProvider lang="es"><ParetoChart pareto={withheld} use="grievances" name={null} /></LanguageProvider>);
    expect(screen.getByText("Este gráfico está oculto: un grupo tiene menos de 25, y mostrar los demás permitiría calcular su número a partir de los totales.")).toBeTruthy();
  });
});

// REQ-UG-PARETO-SURVEY-REASONS-AND-PHONE-INTAKE-20261209 (#13433): the
// chapter desk's reports by type, counted on the server for every report the
// desk can read, not only the newest 200 the Voice list loads.
function countClient(counts, { fail = null } = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      const call = { table };
      calls.push(call);
      return {
        select(columns, options) {
          Object.assign(call, { columns, options });
          return {
            eq(column, value) {
              Object.assign(call, { column, value });
              if (fail === value) return Promise.resolve({ count: null, error: new Error("permission denied") });
              return Promise.resolve({ count: counts[value] ?? 0, error: null });
            },
          };
        },
      };
    },
  };
}

describe("intake reports by type, counted on the server", () => {
  it("asks for one head-only exact count per type, so no rows travel and no list limit applies", async () => {
    const client = countClient({ workplace_issue: 240, safety: 7, question: 60, app_feedback: 0, other: 31 });
    const rows = await loadIntakeCountsByType(client, (key) => key.toUpperCase());
    expect(client.calls).toEqual(INTAKE_CATEGORIES.map((value) => ({ table: "member_intake_reports", columns: "id", options: { count: "exact", head: true }, column: "category", value })));
    expect(rows).toEqual([
      { key: "workplace_issue", label: "WORKPLACE_ISSUE", value: 240 },
      { key: "safety", label: "SAFETY", value: 7 },
      { key: "question", label: "QUESTION", value: 60 },
      { key: "app_feedback", label: "APP_FEEDBACK", value: 0 },
      { key: "other", label: "OTHER", value: 31 },
    ]);
  });

  it("fails whole when any count cannot be read, so the chart never shows a partial total", async () => {
    await expect(loadIntakeCountsByType(countClient({}, { fail: "safety" }))).rejects.toThrow("permission denied");
    const missing = { from: () => ({ select: () => ({ eq: async () => ({ count: null, error: null }) }) }) };
    await expect(loadIntakeCountsByType(missing)).rejects.toThrow("The report count could not be read.");
  });

  it("draws every counted report on the Voice panel, with a small type Hidden", async () => {
    const client = countClient({ workplace_issue: 240, safety: 7, question: 60, other: 31 });
    // The list holds only two rows; the chart counts all 338 reports.
    const intake = [{ id: "a", category: "safety" }, { id: "b", category: "safety" }];
    render(<LanguageProvider lang="en"><IntakeByTypeCard client={client} intake={intake} label={(key) => ({ workplace_issue: "Workplace issue", safety: "Safety", question: "Question", other: "Other" })[key] || key} /></LanguageProvider>);
    expect(await screen.findByText(/Workplace issue and Question make up 91% of the reports shown\./)).toBeTruthy();
    expect(screen.getByText(/Hidden: fewer than 25/)).toBeTruthy();
  });

  it("says when the counts could not load, and Try again reads them again", async () => {
    const client = countClient({ workplace_issue: 240, question: 60 }, { fail: "safety" });
    render(<LanguageProvider lang="en"><IntakeByTypeCard client={client} intake={[{ id: "a", category: "safety" }]} /></LanguageProvider>);
    expect(await screen.findByText("This chart could not be loaded.")).toBeTruthy();
    const before = client.calls.length;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    expect(client.calls.length).toBe(before + INTAKE_CATEGORIES.length);
  });

  it("keeps the chapter's historical App feedback series at the disclosure floor", async () => {
    const client = countClient({ app_feedback: 25 });
    render(<LanguageProvider lang="en"><IntakeByTypeCard client={client} intake={[{ id: "old", category: "app_feedback" }]}
      label={(key) => key === "app_feedback" ? "App feedback" : key} /></LanguageProvider>);
    expect(await screen.findByText(/App feedback makes up 100%/)).toBeTruthy();
  });

  it("counts the rows it holds when there is no data client (the fixture preview)", async () => {
    const intake = Array.from({ length: 30 }, (_, index) => ({ id: String(index), category: "question" }));
    render(<LanguageProvider lang="es"><IntakeByTypeCard intake={intake} label={(key) => (key === "question" ? "Pregunta" : key)} /></LanguageProvider>);
    expect(await screen.findByText(/Pregunta representa el 100/)).toBeTruthy();
  });
});
