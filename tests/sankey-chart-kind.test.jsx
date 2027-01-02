import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import SankeyChart from "../src/components/charts/SankeyChart.jsx";
import { SankeyCard } from "../src/components/charts/SankeyCard.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SANKEY_FLOOR, SANKEY_MEMBER_FLOOR, buildSankey, layoutSankey, sankeyFits, sankeyFloor, sankeyRibbon } from "../src/features/charts/sankey.js";
import { caseStatusWord, sankeyCopy, sankeySummary } from "../src/features/charts/sankeyCopy.js";
import { buildOrganizationStatsSuite } from "../src/features/analytics/stats.js";

// REQ-UG-SANKEY-CHART-KIND-20261208 (#13244): the Sankey chart as a
// chart type people can pick to view their stats (standards list 2.11).

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");

const FLOWS = [
  { from: "Discipline", to: "Active", value: 60 },
  { from: "Discipline", to: "Resolved", value: 40 },
  { from: "Pay", to: "Resolved", value: 30 },
  { from: "Pay", to: "Active", value: 5 },
  { from: "Safety", to: "Active", value: null },
  { from: "Other", to: "Active", value: 0 },
];

describe("Sankey figures", () => {
  it("keeps the flows at or over the floor, with group totals of shown flows only", () => {
    const model = buildSankey(FLOWS, { floor: 25 });
    expect(model.links.map((link) => [link.from, link.to, link.value])).toEqual([
      ["Discipline", "Resolved", 40], ["Discipline", "Active", 60], ["Pay", "Resolved", 30],
    ]);
    expect(model.sources).toEqual([{ label: "Discipline", value: 100 }, { label: "Pay", value: 30 }]);
    expect(model.targets).toEqual([{ label: "Resolved", value: 70 }, { label: "Active", value: 60 }]);
    expect(model.total).toBe(130);
  });

  it("lists a flow under the floor, or withheld by the server, as Hidden and never as zero", () => {
    const model = buildSankey(FLOWS, { floor: 25 });
    expect(model.hidden).toEqual([{ from: "Pay", to: "Active" }, { from: "Safety", to: "Active" }]);
    expect(model.links.some((link) => link.value === 0 || link.from === "Other")).toBe(false);
  });

  it("offers the Sankey only for figures that run from one group to another", () => {
    expect(sankeyFits(FLOWS)).toBe(true);
    expect(sankeyFits([{ from: "Pay", to: "Pay", value: 40 }])).toBe(false);
    expect(sankeyFits([{ label: "Pay", value: 40 }])).toBe(false);
    expect(sankeyFits(null)).toBe(false);
  });

  it("applies ten for what members see and 25 for everyone else, or the organization's higher limit", () => {
    expect(sankeyFloor({ audience: "member" })).toBe(SANKEY_MEMBER_FLOOR);
    expect(sankeyFloor()).toBe(SANKEY_FLOOR);
    expect(sankeyFloor({ floor: 40 })).toBe(40);
  });

  it("lays each flow out as wide as its count on both sides, inside the drawing", () => {
    const model = buildSankey(FLOWS, { floor: 25 });
    const layout = layoutSankey(model, { height: 200, gap: 16 });
    const scale = (200 - 16) / 130;
    for (const link of layout.links) {
      expect(link.sy1 - link.sy0).toBeCloseTo(link.value * scale);
      expect(link.ty1 - link.ty0).toBeCloseTo(link.value * scale);
    }
    for (const node of [...layout.sources, ...layout.targets]) {
      expect(node.y0).toBeGreaterThanOrEqual(0);
      expect(node.y1).toBeLessThanOrEqual(200.0001);
    }
    // Flows leave a group one under another and fill it exactly.
    const discipline = layout.links.filter((link) => link.from === "Discipline");
    expect(discipline[0].sy1).toBeCloseTo(discipline[1].sy0);
    expect(discipline[1].sy1).toBeCloseTo(layout.sources[0].y1);
    expect(sankeyRibbon(layout.links[0], 8, 312)).toMatch(/^M8,[\d.]+C160,/);
  });

  it("speaks a summary and names case statuses in English and Spanish", () => {
    const model = buildSankey(FLOWS, { floor: 25 });
    expect(sankeySummary(model, { lang: "en" })).toBe("3 flows from 2 groups to 2 groups. Largest: Discipline to Active, 60.");
    expect(sankeySummary(model, { lang: "es" })).toBe("3 flujos de 2 grupos a 2 grupos. El mayor: de Discipline a Active, 60.");
    expect(caseStatusWord("resolved", "es")).toBe("Resuelto");
    expect(caseStatusWord("pending", "en")).toBe("pending");
    expect(Object.keys(sankeyCopy("es")).sort()).toEqual(Object.keys(sankeyCopy("en")).sort());
  });
});

describe("Sankey chart on the website", () => {
  const draw = (props, lang = "en") => render(<LanguageProvider lang={lang}><SankeyChart name={null} {...props} /></LanguageProvider>);

  // Tooling ledger 1559: the table scrolls sideways on a narrow screen, so its
  // wrap is a named region the keyboard can reach (axe scrollable-region-focusable).
  it("lets the keyboard reach and scroll the table when it is wider than the screen", () => {
    draw({ model: buildSankey(FLOWS, { floor: 25 }), title: "Case flows" });
    const region = screen.getByRole("region", { name: "Case flows: Table" });
    expect(region).toHaveClass("ug-sankey__table-wrap");
    expect(region.tabIndex).toBe(0);
    expect(region.querySelector("table")).not.toBeNull();
    expect(read("src/components/charts/sankeyChart.css")).toContain(".ug-sankey__table-wrap:focus-visible { outline: 3px solid var(--ring);");
  });

  it("is picked as a chart type beside the table, with flows in the series colours and ink labels", () => {
    const { container } = draw({ model: buildSankey(FLOWS, { floor: 25 }) });
    expect(screen.getByRole("table").textContent).toContain("Discipline");
    fireEvent.click(screen.getByRole("button", { name: "Sankey" }));
    expect(screen.getByRole("button", { name: "Sankey" }).getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelectorAll(".ug-sankey__flow")).toHaveLength(3);
    expect([...container.querySelectorAll(".ug-sankey__flow")].map((path) => path.getAttribute("class").match(/ug-sankey__s\d/)[0]))
      .toEqual(["ug-sankey__s0", "ug-sankey__s0", "ug-sankey__s1"]);
    expect(container.querySelector(".ug-sankey__label").textContent).toBe("Discipline 100");
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("3 flows from 2 groups to 2 groups.");
    expect(screen.getByText("Pay to Active: Hidden: this flow has fewer than 25, to protect a small group.")).toBeTruthy();
    const css = read("src/components/charts/sankeyChart.css");
    expect(css).toContain(".ug-sankey__s0 { fill: var(--chart-series-1); }");
    expect(css).toContain(".ug-sankey__s5 { fill: var(--sg-theme-chart-6); }");
    expect(css).toMatch(/\.ug-sankey__label \{\s*fill: var\(--card-foreground\)/);
  });

  it("keeps a hidden flow in the table with its reason, in Spanish too", () => {
    draw({ model: buildSankey(FLOWS, { floor: 25 }) }, "es");
    const table = screen.getByRole("table");
    expect(table.textContent).toContain("Oculto: este flujo tiene menos de 25");
    expect(screen.getByRole("group", { name: "Tipo de gráfico" })).toBeTruthy();
  });

  it("says the figures could not load and offers Try again", () => {
    let retried = 0;
    render(<LanguageProvider lang="en"><SankeyCard status="error" onRetry={() => { retried += 1; }} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retried).toBe(1);
  });

  it("loads the chart in its own chunk, so nothing joins the first download", () => {
    expect(read("src/components/charts/SankeyCard.jsx")).toMatch(/lazyView\(\(\) => import\("\.\/SankeyChart\.jsx"\)\)/);
    expect(read("src/features/analytics/ui/AnalyticsCoreDesk.jsx")).not.toMatch(/charts\/SankeyChart\.jsx/);
  });
});

describe("Sankey in the organization statistics", () => {
  it("publishes each case type's flows to where its cases stand, and none for a small chapter", () => {
    const snapshot = (memberCount) => ({
      chapters: [{ id: "c1", organizationId: "o1", memberCount, stewardCount: 4, label: "North" }],
      cases: [
        { organizationId: "o1", chapterId: "c1", status: "active", step: 1, workplaceKey: "Discipline", count: 60 },
        { organizationId: "o1", chapterId: "c1", status: "resolved", step: 2, workplaceKey: "Discipline", count: 30 },
      ],
      membership: { organizationId: "o1", active: memberCount },
    });
    const stats = buildOrganizationStatsSuite(snapshot(400), { organizationId: "o1" });
    expect(stats.grievanceFlows).toEqual([
      { from: "Discipline", to: "active", value: 60 },
      { from: "Discipline", to: "resolved", value: 30 },
    ]);
    expect(buildOrganizationStatsSuite(snapshot(12), { organizationId: "o1" }).grievanceFlows).toBeNull();
  });
});

// Tooling ledger 1573 (as #13710 for the issue chart): beside the totals its flows add up to, a Sankey that hid
// one flow and drew the rest would let that flow be worked out by
// subtraction, so such a chart is withheld whole, with one line saying why.
describe("a Sankey withheld whole beside its totals", () => {
  it("holds back every flow and name when any flow would be hidden, and draws as before when none is", () => {
    expect(buildSankey(FLOWS, { floor: 25, withholdSmallFlows: true }))
      .toEqual({ floor: 25, withheld: true, total: 0, sources: [], targets: [], links: [], hidden: [] });
    const shown = buildSankey(FLOWS.filter((flow) => flow.value === 0 || flow.value >= 25), { floor: 25, withholdSmallFlows: true });
    expect(shown.withheld).toBe(false);
    expect(shown.total).toBe(130);
    expect(shown.links).toHaveLength(3);
    // Without the option a hidden flow is still listed, as on other screens.
    expect(buildSankey(FLOWS, { floor: 25 }).withheld).toBe(false);
  });

  it.each([
    ["en", "This chart is hidden: a group has fewer than 25, and showing the others would let its number be worked out from the totals."],
    ["es", "Este gráfico está oculto: un grupo tiene menos de 25, y mostrar los demás permitiría calcular su número a partir de los totales."],
  ])("says why in one line and draws no table, figure or name (%s)", (lang, line) => {
    render(<LanguageProvider lang={lang}><SankeyChart name="withheld" model={buildSankey(FLOWS, { floor: 25, withholdSmallFlows: true })} initialKind="sankey" /></LanguageProvider>);
    expect(screen.getByRole("status")).toHaveTextContent(line);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByText(/Discipline|Pay|Safety/)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
