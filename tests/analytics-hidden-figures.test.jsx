// BUG-UNIONGROUND-ANALYTICS-SHOWS-HIDDEN-FIGURES-AS-ZERO-20261224: the server
// leaves small case groups out of the snapshot. A figure that never arrived is
// Hidden, on the page and in the file, and is never counted as a zero.
import { readFileSync } from "node:fs";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { buildAnalyticsExport, composeAnalyticsCore, createPreviewAnalyticsSnapshot, createPreviewAnalyticsViewer } from "../src/features/analytics/index.js";
import { EXPORT_NOTES } from "../src/features/analytics/export.js";
import { AnalyticsCoreDesk, downloadAnalyticsExport } from "../src/features/analytics/ui/AnalyticsCoreDesk.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { showAnalyticsView } from "./helpers/analyticsView.js";

const ORG = "org-hidden";
const HATS = ["admin", "vp", "advisor", "coordinator"];
const viewer = (hat = "admin") => createPreviewAnalyticsViewer({ organizationId: ORG, selectedHat: hat, roles: [hat] });
const group = (chapterId, status, count, workplaceKey = "discipline") => ({ chapterId, status, step: 0, workplaceKey, count });
const series = (chapterId, openCases) => ({ chapterId, openCases, openCasesSuppressed: openCases === null, attendanceRate: null, engagementMean: null, usageViews: null });

// The shape get_organization_analytics_snapshot returns.
function hosted({ cases = [], open = {}, ...rest } = {}) {
  const chapters = ["alder", "brook", "cedar"].map((id) => ({
    id, label: id, memberCount: 100, memberCountSuppressed: false, stewardCount: 10, stewardCountSuppressed: false,
  }));
  return {
    organizationId: ORG, privacyThreshold: 25, generatedAt: "2026-12-24T08:00:00.000Z", chapters, cases,
    series: chapters.map(({ id }) => series(id, open[id] ?? null)),
    usageViews: [], heatmapPoints: [], engagementCounts: [], attendanceEvents: [], ...rest,
  };
}

const compose = (snapshot, hat) => composeAnalyticsCore({ snapshot, viewer: viewer(hat) });
const rowsOf = (rows) => rows.map((row) => [row.id, row.openCases]);
function desk(snapshot, lang = "en", hat = "admin") {
  return render(<LanguageProvider lang={lang}><AnalyticsCoreDesk model={compose(snapshot, hat)} viewer={viewer(hat)} /></LanguageProvider>);
}
function csv(snapshot, options) {
  const result = buildAnalyticsExport(compose(snapshot), viewer(), options);
  return { ...result.payload, lines: result.payload.body.trim().split("\n") };
}

describe("a case figure the server held back", () => {
  it.each(HATS.flatMap((hat) => [["en", hat], ["es", hat]]))("reads Hidden with its reason for every chapter, never 0 (%s, %s)", (lang, hat) => {
    desk(hosted(), lang, hat);
    for (const view of lang === "en" ? ["Campaigns", "Comparison"] : ["Campañas", "Comparación"]) {
      showAnalyticsView(view);
      const table = screen.getByRole("table");
      expect(within(table).getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[1].textContent))
        .toEqual(Array(3).fill(lang === "en" ? "Hidden" : "Oculto"));
      expect(table).toHaveAccessibleDescription(lang === "en"
        ? /^Hidden does not mean zero\. To protect small groups, .*at least 25 people\. .*six full months/
        : /^Oculto no significa cero\. Para proteger a los grupos pequeños, .*al menos 25 personas\. .*seis meses completos/);
    }
  });

  it("is left out of totals, averages and rates, and sorts after every shown figure by name", () => {
    const { stats } = compose(hosted({
      cases: [group("brook", "active", 30), group("cedar", "active", 50), group("cedar", "resolved", 25)],
      open: { brook: 30, cedar: 50 },
    }));
    expect(rowsOf(stats.chapters.rows)).toEqual([["cedar", 50], ["brook", 30], ["alder", null]]);
    expect(rowsOf(stats.comparison.rows)).toEqual([["cedar", 50], ["brook", 30], ["alder", null]]);
    expect(stats.chapters.rows.map((row) => row.averageOpenPerSteward)).toEqual([5, 3, null]);
    expect(stats.overview).toMatchObject({ openCases: null, resolvedCases: null, resolutionRate: null, averageOpenPerSteward: null, stewardCount: 30 });
    expect(stats.stewards).toMatchObject({ openCases: null, averageOpenPerSteward: null });
  });

  it("orders hidden chapters by name, so their order does not tell their size", () => {
    const { stats } = compose(hosted({ cases: [group("cedar", "resolved", 200), group("brook", "resolved", 40)] }));
    expect(rowsOf(stats.chapters.rows)).toEqual([["alder", null], ["brook", null], ["cedar", null]]);
  });

  it("publishes no total over some chapters when one of their figures is missing", () => {
    const snapshot = hosted({ caseGroupsComplete: true, cases: [group("alder", "active", 30), group("brook", "active", null)], series: [] });
    snapshot.chapters[2] = { ...snapshot.chapters[2], memberCount: null };
    expect(compose(snapshot).stats.overview).toMatchObject({ openCases: null, publishedChapterTotals: null, publishedChapterTotalsIncomplete: true });
  });

  it("follows the server's own flag: groups that arrived never pass for a total it held back", () => {
    // cedar has 50 people in one group and a second group too small to send.
    const { stats } = compose(hosted({
      cases: ["alder", "brook", "cedar"].map((id) => group(id, "active", 50)),
      open: { alder: 50, brook: 50, cedar: null },
    }));
    expect(rowsOf(stats.chapters.rows)).toEqual([["alder", 50], ["brook", 50], ["cedar", null]]);
    // 150 leaves cedar's small group out, so it is not the organization's total.
    expect(stats.overview.openCases).toBeNull();
    expect(stats.stewards.openCases).toBeNull();
  });

  it("does not turn a row with a withheld count into a case or a zero", () => {
    const { stats } = compose(hosted({
      caseGroupsComplete: true,
      cases: [group("alder", "active", null), { ...group("brook", "active", 40), suppressed: true }, group("cedar", "active", "?")],
      series: [],
    }));
    expect(rowsOf(stats.chapters.rows)).toEqual([["alder", null], ["brook", null], ["cedar", null]]);
  });

  it("shows totals once every chapter's figure arrived, and says small groups are left out", () => {
    desk(hosted({
      cases: ["alder", "brook", "cedar"].flatMap((id) => [group(id, "active", 30), group(id, "resolved", 30)]),
      open: { alder: 30, brook: 30, cedar: 30 },
    }));
    const tiles = () => [...document.querySelectorAll(".mi1-ana-tile__value")].map((node) => node.textContent);
    const leftOut = "Groups of fewer than 25 people are left out of these figures, so the real number can be higher.";
    expect(tiles()).toEqual(["90", "90", "50%", "30", "3", "3"]);
    for (const view of ["Overview", "Issue categories", "Issues"]) {
      showAnalyticsView(view);
      expect(screen.getByText(leftOut)).toBeInTheDocument();
    }
    // The server sends a chapter's open total only with every group in it, so
    // nothing is left out where only open cases show.
    for (const view of ["Campaigns", "Comparison", "Committee"]) {
      showAnalyticsView(view);
      expect(screen.queryByText(/left out|Hidden/)).toBeNull();
    }
    showAnalyticsView("Campaigns");
    expect(screen.getByRole("table")).not.toHaveAccessibleDescription();
  });

  it("says a campaign's figure may leave small groups out when nothing vouches for it", () => {
    desk(hosted({ cases: ["alder", "brook", "cedar"].map((id) => group(id, "active", 30)), series: [] }));
    for (const view of ["Overview", "Committee"]) {
      showAnalyticsView(view);
      expect(screen.getByText(/^Groups of fewer than 25 people are left out/)).toBeInTheDocument();
    }
    showAnalyticsView("Campaigns");
    expect(screen.getByRole("table")).toHaveAccessibleDescription("Groups of fewer than 25 people are left out of these figures, so the real number can be higher.");
  });

  it("explains hidden totals on Overview and Stewards while other chapters show theirs", () => {
    desk(hosted({ cases: [group("brook", "active", 30)], open: { brook: 30 } }));
    const why = "Issue totals are hidden because some groups may be withheld to protect small groups.";
    expect(screen.getAllByText(why)).toHaveLength(4);
    showAnalyticsView("Committee");
    expect(screen.getAllByText(why)).toHaveLength(2);
  });

  it("does not call a snapshot without case groups an organization without issues", () => {
    desk(hosted());
    showAnalyticsView("Issues");
    expect(screen.queryByText("No rows yet.")).toBeNull();
    expect(screen.getByText(/^No issue figures to show yet\./)).toBeInTheDocument();
  });

  it("keeps a zero the read vouches for", () => {
    const snapshot = hosted({ caseGroupsComplete: true, cases: [group("cedar", "active", 30)], series: [] });
    const { stats } = compose(snapshot);
    expect(rowsOf(stats.chapters.rows)).toEqual([["cedar", 30], ["alder", 0], ["brook", 0]]);
    expect(stats.overview).toMatchObject({ openCases: 30, resolvedCases: 0, resolutionRate: 0, averageOpenPerSteward: 1 });
    desk(snapshot);
    showAnalyticsView("Campaigns");
    expect(screen.getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["cedar", "30", "alder", "0", "brook", "0"]);
    expect(screen.queryByText(/left out|Hidden/)).toBeNull();
  });
});

describe("the exported file", () => {
  it.each([
    ["en", "Hidden to protect small groups. This does not mean zero, but a zero is also hidden."],
    ["es", "Oculto para proteger a los grupos pequeños. No significa cero, pero un cero también se oculta."],
  ])("says suppressed and why, never 0 (%s)", async (lang, note) => {
    // The page hands the exporter the reader's own words.
    const onExport = vi.fn().mockResolvedValue({ ok: false });
    render(<LanguageProvider lang={lang}><AnalyticsCoreDesk model={compose(hosted())} viewer={viewer()} onExport={onExport} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "analytics.export") }));
    await waitFor(() => expect(onExport).toHaveBeenCalledTimes(1));
    const options = onExport.mock.calls[0][0];
    const { lines, suppressedCount } = csv(hosted(), options);
    expect(lines[0]).toBe("surface,section,label,value,note");
    const hidden = lines.slice(1);
    expect(hidden.map((line) => line.split(",").slice(0, 4).join(","))).toEqual([
      "stats,overview,open_cases,suppressed", "stats,overview,resolved_cases,suppressed", "stats,overview,average_open_per_steward,suppressed",
      "stats,comparison,alder,suppressed", "stats,comparison,brook,suppressed", "stats,comparison,cedar,suppressed",
    ]);
    for (const line of hidden) expect(line.endsWith(`,"${note}"`)).toBe(true);
    expect(suppressedCount).toBe(6);
    const json = JSON.parse(csv(hosted(), { ...options, format: "json" }).body);
    expect(json.rows[0]).toEqual({ surface: "stats", section: "overview", label: "open_cases", value: "suppressed", note });
  });

  it("keeps the default words the same as the page's, and the website's catalogue out of the phone apps", () => {
    expect(EXPORT_NOTES).toEqual({ hidden: t("en", "analytics.exportHiddenNote"), noStewards: t("en", "analytics.tileNoStewards") });
    expect(readFileSync("src/features/analytics/export.js", "utf8")).not.toMatch(/from ".*i18n/);
  });

  it("starts the downloaded CSV with a byte-order mark, so a spreadsheet reads its accents", async () => {
    const parts = [];
    vi.stubGlobal("Blob", class { constructor(content) { parts.push(content); } });
    vi.stubGlobal("URL", Object.assign(Object.create(URL), { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    downloadAnalyticsExport({ format: "csv", body: "a", filename: "a.csv" });
    downloadAnalyticsExport({ format: "json", body: "{}", filename: "a.json" });
    click.mockRestore();
    vi.unstubAllGlobals();
    expect(parts).toEqual([["\uFEFF", "a"], ["{}"]]);
  });

  it("says there are no Stewards when that is why an average is missing", () => {
    const snapshot = hosted({ caseGroupsComplete: true, cases: [group("cedar", "active", 30)], series: [] });
    snapshot.chapters = snapshot.chapters.map((chapter) => ({ ...chapter, stewardCount: 0 }));
    expect(csv(snapshot).lines).toContain(`stats,overview,average_open_per_steward,suppressed,"${EXPORT_NOTES.noStewards}"`);
  });

  it("keeps real figures and real zeros without a note", () => {
    const { lines } = csv(hosted({ caseGroupsComplete: true, cases: [group("cedar", "active", 30)], series: [] }));
    expect(lines).toContain("stats,overview,open_cases,30,");
    expect(lines).toContain("stats,overview,resolved_cases,0,");
    expect(lines).toContain("stats,comparison,alder,0,");
  });
});

describe("the same fault in the other Analytics views", () => {
  it("shows a small meeting's check-ins as Hidden with the reason, and a hidden roster as unknown", () => {
    const at = new Date(Date.now() - 86_400_000).toISOString();
    const snapshot = hosted({ sourceAvailability: { attendance: true }, attendanceEvents: [
      { id: "big", chapterId: "alder", startsAt: at, checkIns: 40, rsvpGoing: null },
      { id: "small", title: "small", chapterId: "brook", startsAt: at, checkIns: null, rsvpGoing: null },
      { id: "full", chapterId: "alder", startsAt: at, checkIns: 40, rsvpGoing: 80 },
    ] });
    const { attendance } = compose(snapshot);
    expect(attendance.recent.find((row) => row.id === "big")).toMatchObject({ checkIns: 40, expected: null, rate: null });
    // 80 check-ins over the one roster that arrived would read 100%.
    expect(attendance.chapters.find((row) => row.id === "alder")).toMatchObject({ checkIns: 80, expected: null, rate: null });
    desk(snapshot);
    showAnalyticsView("Attendance");
    const small = screen.getByRole("row", { name: /small/ });
    expect(within(small).getAllByRole("cell")[1]).toHaveTextContent(/^Hidden$/);
    expect(screen.getAllByText("Hidden to protect a small group.").some((node) => node.matches(".mi1-ana__note"))).toBe(true);
  });

  it("never says No rows yet for pages or grievance groups the server left out", () => {
    desk(hosted());
    for (const view of ["Usage", "Heatmaps"]) {
      showAnalyticsView(view);
      expect(screen.queryByText("No rows yet.")).toBeNull();
    }
    expect(screen.getByText(/^Issue concentrations: No issue figures to show yet\./)).toBeInTheDocument();
  });

  it("does not promise solidarity figures the server never sends", () => {
    const snapshot = hosted();
    snapshot.series[0].engagementMean = 40;
    desk(snapshot);
    showAnalyticsView("Heatmaps");
    expect(screen.getByText("Solidarity concentrations: This aggregate is not available from the current analytics snapshot.")).toBeInTheDocument();
  });

  it("draws no score bands of 0 chapters when no chapter's engagement arrived", () => {
    const { engagement } = compose(hosted({ membership: { organizationId: ORG, active: 300, newIn90: null } }));
    expect(engagement).toMatchObject({ enoughData: false, reason: "no_chapter_score", histogram: null, mean: null });
  });

  it("leaves a held-back value out of a chart instead of drawing 0", () => {
    const { workspace } = composeAnalyticsCore({
      snapshot: { ...createPreviewAnalyticsSnapshot(), organizationId: ORG }, viewer: viewer(),
      workspace: { organizationId: ORG, privacyThreshold: 25, members: [], chapterHealth: [], layouts: [], datasets: [
        { organizationId: ORG, id: "organization:chapter-health", label: "Campaign health", scope: "organization", rows: [{ label: "alder", value: null }, { label: "brook", value: 0 }] },
      ] },
    });
    expect(workspace.datasets[0].rows.map((row) => [row.label, row.value])).toEqual([["brook", 0]]);
  });
});
