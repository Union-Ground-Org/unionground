import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseDashboards } from "../src/components/CaseDashboards.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// UX-UG-AUDIT-WEB-PAGE-HEADER-STACK-20261207 (#12857), area 8,
// Coordinator pages. Measured in the preview at 1440 wide (Fern, Coordinator):
// - U07-8, U07-22: the Settings and Macros heroes carried the case filter,
//   which narrows cases neither page lists, and stacked the Work button under
//   it; the hero is now 129px (175px with the filter) with Work alone at its
//   edge, level with the title block.
// - U07-R2-12: the Dashboards tab opens with the numbered "Grievance coordination"
//   section header the Queue, Board, Timeline and Outreach tabs use ("05"),
//   with Refresh dashboards in its action slot.
// - U10-25: on Deadlines, "Upcoming" / "Overdue deadlines" is the group's
//   heading (15px, 800, ink) and "Procedural clocks" / "Case dates" the
//   smaller label of a group inside it (12px).
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const DATA = { byStep: [{ step: "Step 1", caseCount: 2 }], dueSoon: [], overdue: [], byAssignee: [], medianDays: [] };

function renderDashboards(props = {}) {
  const api = { loadCaseDashboards: vi.fn().mockResolvedValue(DATA) };
  return render(
    <LanguageProvider lang="en">
      <CaseDashboards api={api} accessActor={{ id: "coordinator" }} caseListPath="/m/coordinator/cases/queue" dashboardPath="/m/coordinator/cases/dashboards" {...props} />
    </LanguageProvider>,
  );
}

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

describe("page header stack: Coordinator pages", () => {
  it("opens the coordinator's Dashboards tab with the numbered casework section header (U07-R2-12)", async () => {
    window.history.replaceState({}, "", "/m/coordinator/cases/dashboards");
    const { container } = renderDashboards({ sectionIndex: "05" });
    const heading = await screen.findByRole("heading", { level: 2, name: "Issue dashboards" });
    const head = heading.closest(".casework-section-head");
    expect(head).not.toBeNull();
    expect(head.querySelector(".casework-section-head__key")).toHaveTextContent("05");
    expect(head.querySelector(".casework-section-head__eyebrow")).toHaveTextContent("Issue coordination");
    expect(head.querySelector(".casework-section-head__meta")).toContainElement(screen.getByRole("button", { name: "Refresh dashboards" }));
    expect(container.querySelector(".cdash__head")).toBeNull();
    expect(read("../src/views/CoordinatorView.jsx")).toContain('lookaheadDays={lookaheadDays} sectionIndex="05" />');
  });

  it("keeps the steward caseload's own dashboards header", async () => {
    window.history.replaceState({}, "", "/m/steward/caseload");
    const { container } = renderDashboards({ caseListPath: "/m/steward/caseload", dashboardPath: "/m/steward/caseload" });
    await screen.findByRole("heading", { level: 2, name: "Issue dashboards" });
    expect(container.querySelector(".cdash__head .cdash__eyebrow")).toHaveTextContent("Issue work at a glance");
    expect(container.querySelector(".casework-section-head")).toBeNull();
  });

  it("leaves the case filter off the People, Settings and Macros heroes (U07-8, U07-22)", () => {
    const view = read("../src/views/CoordinatorView.jsx");
    expect(view).toContain('const CASELESS_SECTIONS = new Set(["coordinator-people", "coordinator-settings", "coordinator-macros"]);');
    expect(view).toContain('{!CASELESS_SECTIONS.has(section) && <span className="gq-search">');
  });

  it("heads each deadline group and labels the groups inside it (U10-25)", () => {
    const view = read("../src/views/CoordinatorView.jsx");
    expect(view).toContain('<p id={groupId} className="gq-duegroup__title gq-duegroup__title--bucket">');
    expect(view).toContain('<p id={labelId} className="gq-duegroup__title gq-duegroup__title--kind">{label}</p>');
    expect(read("../src/views/fern-coordinator-tools.css")).toMatch(/\.gq-screen \.gq-duelist \.gq-duegroup__title--bucket \{\s*color: var\(--ink\);\s*font-size: 15px;\s*font-weight: 800;/u);
  });
});
