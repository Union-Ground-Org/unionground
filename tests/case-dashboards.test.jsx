// REQ-UG-CASEWORK-CONSOLE-54-CASE-DASHBOARDS-20260917.
//
// The numbers come from the server (the component never re-derives a count).
// Tiles with deep links pass the exact query names the filtered case list reads.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CaseDashboards } from "../src/components/CaseDashboards.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { loadCaseDashboardCase, loadCaseDashboardDeadlineCases, loadCaseDashboards } from "../src/lib/caseworkApi.js";
import { labelInNameMismatches } from "./helpers/labelInName.js";

// One fixture, deliberately not round: the ninth-day deadline proves the
// window, the two overdue kinds prove the per-kind bars, and the unassigned row
// proves the explicit remainder rather than a silent gap.
const AGGREGATES = {
  dueSoon: [
    { daysOut: 0, deadlineCount: 2, caseCount: 2 },
    { daysOut: 3, deadlineCount: 1, caseCount: 1 },
    { daysOut: 6, deadlineCount: 4, caseCount: 3 },
  ],
  overdue: [
    { kind: "response", deadlineCount: 5, caseCount: 4, oldestDueAt: "2026-08-02T12:00:00Z" },
    { kind: "follow_up", deadlineCount: 1, caseCount: 1, oldestDueAt: "2026-09-01T12:00:00Z" },
  ],
  byAssignee: [
    { role: "steward", userId: "user-steward-1", name: "Priya Chandran", caseCount: 6 },
    { role: "coordinator", userId: "user-coord-1", name: "Jordan Patel", caseCount: 4 },
    { role: "unassigned", userId: null, name: "", caseCount: 2 },
  ],
};

// Union Ground issues have no grievance procedure,
// so the by-step and median-days-per-step tiles are gone. A
// payload that still carries those rows (an older loader, a cached response)
// must not bring them back.
const WITH_LEGACY_STEP_ROWS = {
  ...AGGREGATES,
  byStep: [
    { step: "Step 2", caseCount: 7 },
    { step: "Step 1", caseCount: 3 },
  ],
  medianDays: [{ step: "Step 1", medianDays: 4.5, transitionCount: 12 }],
};

const TILE_TITLES = ["Deadlines due in the next 7 days", "Overdue deadlines", "Open issues per assignee"];

const EMPTY = { dueSoon: [], overdue: [], byAssignee: [] };

function renderDashboards({
  data = AGGREGATES,
  lang = "en",
  caseListPath = "/m/coordinator/cases/queue",
  onNotice,
  loader,
  lookaheadDays,
  loadDeadlineCases,
  caseApi,
  accessActor = { id: "coordinator" },
} = {}) {
  const api = { loadCaseDashboards: loader || vi.fn().mockResolvedValue(data), loadCaseDashboardDeadlineCases: loadDeadlineCases, ...caseApi };
  const view = render(
    <LanguageProvider lang={lang}>
      <CaseDashboards api={api} accessActor={accessActor} caseListPath={caseListPath} dashboardPath="/m/coordinator/cases/dashboards" onNotice={onNotice} lookaheadDays={lookaheadDays} />
    </LanguageProvider>,
  );
  return { ...view, api };
}

// Every tile only exists after the aggregate read resolves, so the helper
// waits rather than letting each test remember to.
function tile(name) {
  return screen.findByRole("figure", { name });
}

beforeEach(() => {
  window.history.replaceState({}, "", "/m/coordinator/cases/dashboards");
});

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
});

describe("case dashboards", () => {
  it.each([
    ["en", "Deadlines due in the next 7 days", "1 deadline"],
    ["en", "Overdue deadlines", "1 deadline"],
    ["es", "Plazos que vencen en los próximos 7 días", "1 plazo"],
    ["es", "Plazos vencidos", "1 plazo"],
  ])("uses singular wording for the %s total on %s", async (lang, title, total) => {
    renderDashboards({
      lang,
      caseListPath: "/m/steward/caseload",
      data: { ...EMPTY, dueSoon: [AGGREGATES.dueSoon[1]], overdue: [AGGREGATES.overdue[1]] },
    });
    expect(within(await tile(title)).getByText(total, { exact: true })).toBeVisible();
  });

  it.each([
    ["en", 1, "Priya Chandran: 1 open issue", "No assignee: 1 open issue"],
    ["es", 1, "Priya Chandran: 1 asunto abierto", "Sin persona asignada: 1 asunto abierto"],
    ["en", 2, "Priya Chandran: 2 open issues", "No assignee: 2 open issues"],
    ["es", 2, "Priya Chandran: 2 asuntos abiertos", "Sin persona asignada: 2 asuntos abiertos"],
  ])("names dashboard links for %s and a count of %i", async (lang, caseCount, byAssignee, unassigned) => {
    const path = "/m/coordinator/cases/queue";
    renderDashboards({
      lang,
      caseListPath: path,
      data: {
        ...EMPTY,
        byAssignee: [
          { ...AGGREGATES.byAssignee[0], caseCount },
          { ...AGGREGATES.byAssignee[2], caseCount },
        ],
      },
    });

    expect(await screen.findByRole("link", { name: byAssignee })).toHaveAttribute("href", `${path}?assignee=user-steward-1&role=steward`);
    expect(screen.getByRole("link", { name: unassigned })).toHaveAttribute("href", `${path}?assignee=none&role=unassigned`);
  });

  it("draws three tiles from the server aggregates and reads them exactly once", async () => {
    const { api } = renderDashboards();
    expect(await screen.findByRole("heading", { name: "Issue dashboards" })).toBeInTheDocument();
    for (const title of TILE_TITLES) expect(await tile(title)).toBeInTheDocument();
    expect(screen.getAllByRole("figure")).toHaveLength(3);
    expect(api.loadCaseDashboards).toHaveBeenCalledTimes(1);
  });

  it("draws no by-step or median-per-step tile, even from a payload that still carries those rows", async () => {
    const { container } = renderDashboards({ data: WITH_LEGACY_STEP_ROWS });
    for (const title of TILE_TITLES) expect(await tile(title)).toBeInTheDocument();
    expect(screen.getAllByRole("figure")).toHaveLength(3);
    expect(screen.queryByRole("figure", { name: "Open issues by step" })).toBeNull();
    expect(screen.queryByRole("figure", { name: "Median days per step" })).toBeNull();
    expect(screen.queryByText(/Step [12]/)).toBeNull();
    expect([...container.querySelectorAll("a")].filter((link) => /[?&]step=/.test(link.getAttribute("href")))).toEqual([]);
  });

  it("totals from the returned rows rather than from a loaded page of issues", async () => {
    renderDashboards();
    // 2 + 1 + 4, the sum of the rows the server sent, not the length of a list.
    expect(await within(await tile("Deadlines due in the next 7 days")).findByText("7 deadlines")).toBeInTheDocument();
    expect(within(await tile("Overdue deadlines")).getByText("6 deadlines")).toBeInTheDocument();
  });

  it("deep-links each tile into the filtered case list with the agreed query names", async () => {
    renderDashboards();
    expect(within(await tile("Deadlines due in the next 7 days")).getByRole("link"))
      .toHaveAttribute("href", "/m/coordinator/cases/queue?deadline=7d");

    const overdue = within(await tile("Overdue deadlines")).getAllByRole("link");
    expect(overdue[0]).toHaveAttribute("href", "/m/coordinator/cases/queue?deadline=overdue&kind=response");
    expect(overdue[1]).toHaveAttribute("href", "/m/coordinator/cases/queue?deadline=overdue&kind=follow_up");

    const assignees = within(await tile("Open issues per assignee")).getAllByRole("link");
    expect(assignees[0]).toHaveAttribute("href", "/m/coordinator/cases/queue?assignee=user-steward-1&role=steward");
    expect(assignees[0]).toHaveAccessibleName("Priya Chandran: 6 open issues");
    // The unassigned remainder is a filter of its own, never an empty assignee.
    expect(assignees[2]).toHaveAttribute("href", "/m/coordinator/cases/queue?assignee=none&role=unassigned");
    expect(assignees[2]).toHaveAccessibleName("No assignee: 2 open issues");
  });

  it("aims the same tiles at the caller's own list, so the steward plane is not the coordinator queue", async () => {
    renderDashboards({ caseListPath: "/m/steward/caseload" });
    expect(within(await tile("Deadlines due in the next 7 days")).getByRole("link")).toHaveAttribute("href", "/m/steward/caseload?deadline=7d");
    const assignees = within(await tile("Open issues per assignee")).getAllByRole("link");
    expect(assignees[0]).toHaveAttribute("href", "/m/steward/caseload?assignee=user-steward-1&role=steward");
  });

  it("carries the demo context through a deep link instead of dropping the caller out of SAMPLE", async () => {
    window.history.replaceState({}, "", "/m/coordinator/cases/dashboards?demo=1");
    renderDashboards();
    const assignees = within(await tile("Open issues per assignee")).getAllByRole("link");
    expect(assignees[0]).toHaveAttribute("href", "/m/coordinator/cases/queue?assignee=user-steward-1&role=steward&demo=1");
  });

  it("keeps every chart's data table in the accessibility tree before the toggle is pressed", async () => {
    const { container } = renderDashboards();
    await screen.findByRole("heading", { name: "Open issues per assignee" });
    const assigneeTile = await tile("Open issues per assignee");
    const table = within(assigneeTile).getByRole("table");
    // Visually hidden, not display:none — a table that only exists after a
    // click is a table a screen reader cannot find.
    expect(table.closest(".cdash-chart__data")).toHaveClass("visually-hidden");
    expect(within(table).getByRole("rowheader", { name: "Priya Chandran" })).toBeInTheDocument();
    expect(within(table).getByText("6")).toBeInTheDocument();
    expect(table).toHaveAccessibleName("Data table: Open issues per assignee");
    expect(container.querySelectorAll(".cdash-chart__data table")).toHaveLength(3);
    // The overdue aggregate's oldest missed due date is only readable here.
    const overdueTable = within(await tile("Overdue deadlines")).getByRole("table");
    expect(within(overdueTable).getByRole("columnheader", { name: "Oldest due" })).toBeInTheDocument();
    const responseRow = within(overdueTable).getByRole("rowheader", { name: "Response" }).closest("tr");
    expect(within(responseRow).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["5", "4", "Aug 2, 2026"]);
  });

  it("un-hides the data table on screen when the toggle is pressed, and re-hides it", async () => {
    renderDashboards();
    const assigneeTile = await tile("Open issues per assignee");
    const toggle = await within(assigneeTile).findByRole("button", { name: "Show the data table" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(within(assigneeTile).getByRole("button", { name: "Hide the data table" })).toHaveAttribute("aria-expanded", "true");
    expect(within(assigneeTile).getByRole("table").closest(".cdash-chart__data")).not.toHaveClass("visually-hidden");
    fireEvent.click(within(assigneeTile).getByRole("button", { name: "Hide the data table" }));
    expect(within(assigneeTile).getByRole("table").closest(".cdash-chart__data")).toHaveClass("visually-hidden");
  });

  // REQ-UG-CONFIGURABLE-THRESHOLDS-20261001: the window is the
  // organization's deadline lookahead, which the due-soon RPC also reads.
  it("draws the organization's configured lookahead and links the matching list window", async () => {
    const { container } = renderDashboards({ lookaheadDays: 14 });
    await screen.findByRole("heading", { name: "Deadlines due in the next 14 days" });
    expect(container.querySelectorAll(".cdash-columns__slot")).toHaveLength(14);
    expect(within(await tile("Deadlines due in the next 14 days")).getByRole("link"))
      .toHaveAttribute("href", expect.stringContaining("deadline=30d"));
  });

  it("falls back to the seven-day window for an out-of-range lookahead", async () => {
    const { container } = renderDashboards({ lookaheadDays: 400 });
    await screen.findByRole("heading", { name: "Deadlines due in the next 7 days" });
    expect(container.querySelectorAll(".cdash-columns__slot")).toHaveLength(7);
  });

  // #15752: the drawn numbers ran into their days ("2Today") and repeated the
  // table of the same tile, which every reader of the page has.
  it.each([["en", 7], ["es", 7], ["en", 14]])("leaves the drawn columns to the eye: the link and the table carry the figures (%s, %i days)", async (lang, days) => {
    const far = { daysOut: 9, deadlineCount: 5, caseCount: 4 };
    const data = days > 7 ? { ...AGGREGATES, dueSoon: [...AGGREGATES.dueSoon, far] } : AGGREGATES;
    const { container } = renderDashboards({ lang, data, lookaheadDays: days });
    await waitFor(() => expect(container.querySelectorAll(".cdash-columns__slot")).toHaveLength(days));
    const plot = container.querySelector(".cdash-columns");
    expect(plot).toHaveAttribute("aria-hidden", "true");
    expect(plot.querySelectorAll("a, button, [tabindex]")).toHaveLength(0);
    const card = plot.closest(".cdash-chart");
    expect(within(card).getByRole("link").textContent.trim()).not.toBe("");
    // Day by day, the row of the table says what the drawing says; a quiet day says zero.
    const rows = within(within(card).getByRole("table")).getAllByRole("row").slice(1);
    const slots = [...plot.querySelectorAll(".cdash-columns__slot")];
    expect(rows).toHaveLength(days);
    slots.forEach((slot, day) => {
      const drawn = slot.querySelector(".cdash-columns__value").textContent;
      expect(within(rows[day]).getByRole("rowheader")).toHaveTextContent(slot.querySelector(".cdash-columns__label").textContent);
      expect(within(rows[day]).getAllByRole("cell")[0].textContent).toBe(drawn || "0");
      expect(drawn).toBe(String(data.dueSoon.find((row) => row.daysOut === day)?.deadlineCount || ""));
    });
  });

  it("draws all seven days of the window, including the days with no deadline", async () => {
    const { container } = renderDashboards();
    await screen.findByRole("heading", { name: "Deadlines due in the next 7 days" });
    expect(container.querySelectorAll(".cdash-columns__slot")).toHaveLength(7);
    // A quiet day is drawn as a quiet day; omitting it would make two very
    // different weeks look identical.
    expect(container.querySelectorAll('.cdash-columns__bar[data-empty="true"]')).toHaveLength(4);
    const rows = within(await tile("Deadlines due in the next 7 days")).getAllByRole("row");
    expect(rows).toHaveLength(8);
    expect(within(rows[1]).getByRole("rowheader")).toHaveTextContent("Today");
    expect(within(rows[2]).getByRole("rowheader")).toHaveTextContent("Tomorrow");
  });

  it("opens a tile inside the workspace on a plain click and leaves a modified click to the browser", async () => {
    const navigate = vi.fn();
    const api = { loadCaseDashboards: vi.fn().mockResolvedValue(AGGREGATES) };
    render(
      <LanguageProvider lang="en">
        <WorkspacePages view="coordinator" location="/m/coordinator/cases/dashboards" navigate={navigate} hat="coordinator">
          <CaseDashboards api={api} caseListPath="/m/coordinator/cases/queue" />
        </WorkspacePages>
      </LanguageProvider>,
    );
    const assignees = within(await tile("Open issues per assignee")).getAllByRole("link");
    // The workspace router's own delegated handler claims hash links only, so
    // without this the tile would reload the whole application.
    fireEvent.click(assignees[0]);
    expect(navigate).toHaveBeenCalledWith("coordinator", "/m/coordinator/cases/queue?assignee=user-steward-1&role=steward", null, { replace: false });

    navigate.mockClear();
    fireEvent.click(assignees[1], { metaKey: true });
    expect(navigate).not.toHaveBeenCalled();

    const deadlines = within(await tile("Deadlines due in the next 7 days")).getByRole("link");
    fireEvent.click(deadlines, { button: 1 });
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(deadlines);
    expect(navigate).toHaveBeenCalledWith("coordinator", "/m/coordinator/cases/queue?deadline=7d", null, { replace: false });
  });

  it("states a refusal and offers a retry when the aggregate read fails", async () => {
    const onNotice = vi.fn();
    const loader = vi.fn()
      .mockRejectedValueOnce(new Error("permission denied"))
      .mockResolvedValueOnce(AGGREGATES);
    renderDashboards({ loader, onNotice });
    expect(await screen.findByRole("alert")).toHaveTextContent("The issue dashboards are unavailable.");
    // No zeros: a failed read must not be drawn as an empty chapter.
    expect(screen.queryByRole("figure")).toBeNull();
    expect(onNotice).toHaveBeenCalledWith("The issue dashboards are unavailable.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Open issues per assignee" })).toBeInTheDocument();
  });

  it("says a window is empty rather than drawing an empty chart", async () => {
    const { container } = renderDashboards({ data: EMPTY });
    await screen.findByRole("heading", { name: "Issue dashboards" });
    // Two of the three say so in words. The third is the seven-day window,
    // which is a window whether or not anything falls in it: a quiet week is
    // seven empty columns, and saying "nothing to chart" would hide that the
    // week was actually looked at.
    expect(container.querySelectorAll(".cdash-chart__empty")).toHaveLength(2);
    expect(within(await tile("Overdue deadlines")).getByText("Nothing to chart in this window yet.")).toBeInTheDocument();
    expect(within(await tile("Open issues per assignee")).getByText("Nothing to chart in this window yet.")).toBeInTheDocument();
    expect(container.querySelectorAll('.cdash-columns__bar[data-empty="true"]')).toHaveLength(7);
    // Nothing to tabulate means no table and no toggle, not an empty grid.
    expect(screen.queryAllByRole("table")).toHaveLength(1);
    expect(screen.queryAllByRole("button", { name: "Show the data table" })).toHaveLength(1);
  });

  it("retries a failed deadline page and keeps its paging and back links inside the workspace", async () => {
    const path = "/m/coordinator/cases/dashboards";
    const location = `${path}?caseDeadline=due`;
    const navigate = vi.fn();
    window.history.replaceState({}, "", location);
    const api = {
      loadCaseDashboards: vi.fn().mockResolvedValue(AGGREGATES),
      listUlpDeadlines: vi.fn().mockResolvedValue([]),
      loadCaseDashboardDeadlineCases: vi.fn()
        .mockRejectedValueOnce(new Error("read failed"))
        .mockResolvedValueOnce({ rows: [{ case_id: "case-1", reference: "GR-RETRY", deadline_kind: "case", due_on: "2026-11-28" }], nextCursor: "case-1" }),
    };
    render(<LanguageProvider lang="en">
      <WorkspacePages view="coordinator" location={location} navigate={navigate} hat="coordinator" menu={false}>
        <CaseDashboards api={api} caseListPath="/m/coordinator/cases/queue" dashboardPath={path} />
      </WorkspacePages>
    </LanguageProvider>);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load matching issues.");
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText("GR-RETRY · Issue date · Nov 28, 2026")).toBeVisible();
    expect(api.loadCaseDashboardDeadlineCases).toHaveBeenCalledTimes(2);
    expect(api.listUlpDeadlines).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("link", { name: "Next" }));
    expect(navigate).toHaveBeenLastCalledWith("coordinator", `${path}?caseDeadline=due&after=case-1`, null, { replace: false });
    fireEvent.click(screen.getByRole("link", { name: "Back to issue dashboards" }));
    expect(navigate).toHaveBeenLastCalledWith("coordinator", path, null, { replace: false });
  });

  it("leaves the legacy dashboard usable before the list RPC is installed", async () => {
    window.history.replaceState({}, "", "/m/coordinator/cases/dashboards?caseDeadline=due");
    const rpc = vi.fn().mockResolvedValue({ error: { code: "PGRST202" } });
    const loadDeadlineCases = (filter) => loadCaseDashboardDeadlineCases({ rpc }, filter);
    renderDashboards({ loadDeadlineCases });
    expect(within(await tile("Deadlines due in the next 7 days")).getByRole("link"))
      .toHaveAttribute("href", "/m/coordinator/cases/queue?deadline=7d");
    expect(screen.queryByRole("heading", { name: "Issues with matching deadlines" })).not.toBeInTheDocument();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("opens a listed case only after its exact access-history write succeeds", async () => {
    window.history.replaceState({}, "", "/m/coordinator/cases/dashboards?caseDeadline=overdue&kind=procedure");
    const caseApi = {
      loadCaseDashboardCase: vi.fn().mockResolvedValue({ id: "case-52", user_id: "case-member", reference: "GR-52", title: "Overtime review", step: "Step 2" }),
      recordAccess: vi.fn().mockRejectedValueOnce(new Error("Audit request failed")).mockResolvedValueOnce({ ok: true }),
      loadCaseDetails: vi.fn().mockResolvedValue({ description: "The authorized case notes." }),
    };
    const { api, rerender } = renderDashboards({ caseApi, loadDeadlineCases: vi.fn().mockResolvedValue({
      rows: [{ case_id: "case-52", reference: "GR-52", deadline_kind: "procedure", due_on: "2026-11-26" }], nextCursor: null,
    }) });
    expect(await screen.findByText(/Procedure · Nov 26, 2026/)).toBeVisible();
    const opener = screen.getByRole("button", { name: "GR-52" });
    fireEvent.click(opener);
    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toBeVisible();
    expect(caseApi.loadCaseDetails).not.toHaveBeenCalled();
    expect(screen.queryByText(/Overtime review/)).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("The authorized case notes.")).toBeVisible();
    expect(caseApi.loadCaseDashboardCase).toHaveBeenLastCalledWith("case-52");
    expect(caseApi.recordAccess).toHaveBeenLastCalledWith({ id: "coordinator" }, {
      subjectUserId: "case-member", action: "viewed_case", entityType: "case", entityId: "case-52",
    });
    rerender(<LanguageProvider lang="es">
      <CaseDashboards api={api} accessActor={{ id: "coordinator" }} caseListPath="/m/coordinator/cases/queue" />
    </LanguageProvider>);
    expect(screen.getByText("The authorized case notes.")).toBeVisible();
    expect(caseApi.recordAccess).toHaveBeenCalledTimes(2);
    expect(caseApi.loadCaseDashboardCase).toHaveBeenCalledTimes(2);
    api.loadCaseDashboardDeadlineCases.mockResolvedValue({ rows: [], nextCursor: null });
    rerender(<LanguageProvider lang="es">
      <CaseDashboards api={api} accessActor={{ id: "different-coordinator" }} caseListPath="/m/coordinator/cases/queue" />
    </LanguageProvider>);
    expect(screen.queryByText("GR-52")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    ["the row is no longer readable", (load) => load.mockResolvedValueOnce(null)],
    ["the case read fails", (load) => load.mockRejectedValueOnce(new Error("Issue request failed"))],
  ])("keeps the case closed when %s and lets the actor retry", async (_reason, firstRead) => {
    window.history.replaceState({}, "", "/m/coordinator/cases/dashboards?caseDeadline=due");
    const item = { id: "case-52", user_id: "coordinator-user", reference: "GR-52", title: "Overtime review", step: "Step 2" };
    const caseApi = {
      loadCaseDashboardCase: firstRead(vi.fn()).mockResolvedValueOnce(item),
      recordAccess: vi.fn(),
      loadCaseDetails: vi.fn().mockResolvedValue({ description: "The case notes." }),
      loadCaseHistory: vi.fn().mockResolvedValue({ rows: [], nextBefore: null }),
    };
    renderDashboards({ accessActor: { id: "coordinator", userId: "coordinator-user" }, caseApi, loadDeadlineCases: vi.fn().mockResolvedValue({
      rows: [{ case_id: item.id, reference: item.reference, deadline_kind: "procedure", due_on: "2026-11-28" }], nextCursor: null,
    }) });
    const opener = await screen.findByRole("button", { name: item.reference });
    fireEvent.click(opener);
    const dialog = within(screen.getByRole("dialog"));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Issue details could not be loaded.");
    expect(caseApi.loadCaseDetails).not.toHaveBeenCalled();
    expect(caseApi.loadCaseHistory).not.toHaveBeenCalled();
    expect(caseApi.recordAccess).not.toHaveBeenCalled();

    fireEvent.click(dialog.getByRole("button", { name: "Try again" }));
    expect(await dialog.findByRole("heading", { name: "GR-52 — Overtime review" })).toBeVisible();
    expect(await dialog.findByText("The case notes.")).toBeVisible();
    expect(await dialog.findByText("No history yet.")).toBeVisible();
    expect(caseApi.loadCaseDashboardCase.mock.calls).toEqual([[item.id], [item.id]]);
    expect(caseApi.recordAccess).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(opener).toBeVisible();
  });

  it("refuses to load a listed case when the caller identity is unavailable", async () => {
    window.history.replaceState({}, "", "/m/coordinator/cases/dashboards?caseDeadline=due");
    const caseApi = { loadCaseDashboardCase: vi.fn(), recordAccess: vi.fn() };
    renderDashboards({ accessActor: null, caseApi, loadDeadlineCases: vi.fn().mockResolvedValue({
      rows: [{ case_id: "case-52", reference: "GR-52", deadline_kind: "case", due_on: "2026-11-28" }], nextCursor: null,
    }) });
    fireEvent.click(await screen.findByRole("button", { name: "GR-52" }));
    expect(await within(screen.getByRole("dialog")).findByRole("alert"))
      .toHaveTextContent("This record cannot open because its access could not be logged.");
    expect(caseApi.loadCaseDashboardCase).not.toHaveBeenCalled();
    expect(caseApi.recordAccess).not.toHaveBeenCalled();
  });

  it.each([
    ["legacy instant", { oldest_due_at: "2026-11-20T12:00:00Z" }, "Nov 21, 2026"],
    ["explicit civil date", { oldest_due_at: "2026-11-20T12:00:00Z", oldest_due_on: "2026-11-20" }, "Nov 20, 2026"],
  ])("shows the oldest overdue day for the %s RPC response in Auckland", async (_shape, dateFields, expected) => {
    const RealDateTimeFormat = Intl.DateTimeFormat;
    function AucklandDefault(locales, options = {}) {
      return new RealDateTimeFormat(locales, { timeZone: "Pacific/Auckland", ...options });
    }
    AucklandDefault.prototype = RealDateTimeFormat.prototype;
    AucklandDefault.supportedLocalesOf = RealDateTimeFormat.supportedLocalesOf;
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(AucklandDefault);
    // Both response shapes use the exact same timestamp, so the client cannot
    // infer a calendar date from noon UTC. Drive the real RPC mapper and UI.
    const rpc = vi.fn(async (name) => ({
      data: name === "casework_dashboard_overdue_deadlines"
        ? [{ kind: "response", deadline_count: "1", case_count: "1", ...dateFields }] : [],
      error: null,
    }));
    renderDashboards({ loader: () => loadCaseDashboards({ rpc }) });
    const row = within(within(await tile("Overdue deadlines")).getByRole("table")).getByRole("rowheader", { name: "Response" }).closest("tr");
    expect(within(row).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["1", "1", expected]);
  });

  it("names the case kind and the counting rule in Spanish too (#10235)", async () => {
    const data = { ...AGGREGATES, overdue: [{ kind: "case", deadlineCount: 1, caseCount: 1, oldestDueAt: "2026-11-20T12:00:00Z" }] };
    renderDashboards({ data, lang: "es" });
    const overdueTile = await screen.findByRole("figure", { name: "Plazos vencidos" });
    expect(within(overdueTile).getByText(/Asuntos activos cuyo próximo plazo ya venció, agrupados por tipo de plazo\./)).toBeInTheDocument();
    expect(within(within(overdueTile).getByRole("table")).getByRole("rowheader", { name: "Fecha del asunto" })).toBeInTheDocument();
  });

  it("renders the whole section in Spanish, values and chrome alike", async () => {
    renderDashboards({ lang: "es" });
    expect(await screen.findByRole("heading", { name: "Paneles de asuntos" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Priya Chandran: 6 asuntos abiertos" })).toBeInTheDocument();
    expect(screen.getByRole("figure", { name: "Plazos vencidos" })).toBeInTheDocument();
  });

  it.each(["en", "es"])("keeps every dashboard link and button matching its visible label in %s (WCAG 2.5.3)", async (lang) => {
    const data = { ...AGGREGATES, byAssignee: AGGREGATES.byAssignee.map((row) => ({ ...row, caseCount: row.caseCount * 200 })) };
    const { container } = renderDashboards({ lang, data, caseListPath: "/m/steward/caseload" });
    await screen.findByRole("heading", { name: lang === "es" ? "Paneles de asuntos" : "Issue dashboards" });
    const controls = container.querySelectorAll("a, button");
    expect(controls.length).toBeGreaterThanOrEqual(10);
    expect(labelInNameMismatches(controls)).toEqual([]);
  });

  it("keeps the loaded tiles and states staleness once in place when a refresh fails", async () => {
    const onNotice = vi.fn();
    const loader = vi.fn()
      .mockResolvedValueOnce(AGGREGATES)
      .mockRejectedValueOnce(new Error("network blip"))
      .mockResolvedValueOnce(AGGREGATES);
    renderDashboards({ loader, onNotice });
    const assigneeTile = await tile("Open issues per assignee");
    const links = within(assigneeTile).getAllByRole("link").length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh dashboards" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The dashboards could not be refreshed. These figures are from the last successful read.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByText("The issue dashboards are unavailable.")).toBeNull();
    expect(onNotice).not.toHaveBeenCalled();
    expect(within(screen.getByRole("figure", { name: "Open issues per assignee" })).getAllByRole("link")).toHaveLength(links);
    expect(screen.getAllByRole("figure")).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: "Refresh dashboards" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(loader).toHaveBeenCalledTimes(3);
    expect(screen.getAllByRole("figure")).toHaveLength(3);
  });

  it("re-reads on demand without leaving the tiles blank in between", async () => {
    const loader = vi.fn().mockResolvedValue(AGGREGATES);
    renderDashboards({ loader });
    await screen.findByRole("heading", { name: "Open issues per assignee" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh dashboards" }));
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("heading", { name: "Open issues per assignee" })).toBeInTheDocument();
  });
});

it("pages deadline drill-downs from the last shown row and distinguishes an unapplied RPC", async () => {
  const rpc = vi.fn()
    .mockResolvedValueOnce({ data: Array.from({ length: 51 }, (_, n) => ({ case_id: String(n) })), error: null })
    .mockResolvedValueOnce({ error: { code: "PGRST202" } })
    .mockResolvedValueOnce({ data: [], error: null });
  const page = await loadCaseDashboardDeadlineCases({ rpc }, { bucket: "overdue", kind: "hearing", after: "prior" });
  expect(rpc).toHaveBeenCalledWith("casework_dashboard_deadline_cases", { p_bucket: "overdue", p_kind: "hearing", p_after: "prior" });
  expect(page).toMatchObject({ nextCursor: "49" });
  expect(page.rows).toHaveLength(50);
  expect(await loadCaseDashboardDeadlineCases({ rpc }, { bucket: "due" })).toMatchObject({ unavailable: true });
  expect(await loadCaseDashboardDeadlineCases({ rpc }, { bucket: "due", after: "last" })).toEqual({ rows: [], nextCursor: null });
});

describe("loadCaseDashboards", () => {
  function rpcClient(responses) {
    return { rpc: vi.fn(async (name) => responses[name]) };
  }

  const ROWS = {
    casework_dashboard_deadlines_due_soon: { data: [{ days_out: 0, deadline_count: "2", case_count: "2" }], error: null },
    casework_dashboard_overdue_deadlines: { data: [{ kind: "response", deadline_count: "5", case_count: "4", oldest_due_at: "2026-08-02T12:00:00Z" }], error: null },
    casework_dashboard_open_cases_by_assignee: { data: [{ assignee_role: "unassigned", assignee_user_id: null, assignee_name: null, case_count: "2" }], error: null },
  };

  // The by-step and median-days-per-step aggregates still exist in the inert
  // schema; the client answers them too, so a call would be visible.
  const WITH_STEP_RPCS = {
    ...ROWS,
    casework_dashboard_open_cases_by_step: { data: [{ step: "Step 2", case_count: "7" }], error: null },
    casework_dashboard_median_days_per_step: { data: [{ step: "Step 1", median_days: "4.50", transition_count: "12" }], error: null },
  };

  const OVERDUE = "casework_dashboard_overdue_deadlines";
  const CIVIL_OVERDUE = ROWS[OVERDUE].data.map((row) => ({ ...row, oldest_due_on: "2026-08-02" }));

  it("asks for the dashboard aggregates only, passing no scope of its own", async () => {
    const client = rpcClient(WITH_STEP_RPCS);
    await loadCaseDashboards(client);
    const names = client.rpc.mock.calls.map(([name]) => name);
    expect(names).toEqual(expect.arrayContaining(Object.keys(ROWS)));
    for (const name of names) expect(name).toMatch(/^casework_dashboard_/);
    // Every call is argument-free: the scope is the caller's, decided in the
    // database, never a chapter id the browser could substitute.
    for (const call of client.rpc.mock.calls) expect(call).toHaveLength(1);
  });

  it("raises the refusal instead of returning a partially drawn dashboard", async () => {
    const denied = { ...ROWS, [OVERDUE]: { data: null, error: { code: "42501", message: "chapter staff role required" } } };
    await expect(loadCaseDashboards(rpcClient(denied))).rejects.toMatchObject({ code: "42501" });
  });

  it("turns PostgREST's numeric strings into numbers so a chart never scales by text", async () => {
    const result = await loadCaseDashboards(rpcClient({ ...ROWS, [OVERDUE]: { data: CIVIL_OVERDUE } }));
    expect(result.dueSoon).toEqual([{ daysOut: 0, deadlineCount: 2, caseCount: 2 }]);
    expect(result.overdue).toEqual([{ kind: "response", deadlineCount: 5, caseCount: 4, oldestDueAt: "2026-08-02T12:00:00Z", oldestDueOn: "2026-08-02" }]);
    expect(result.byAssignee).toEqual([{ role: "unassigned", userId: null, name: "", caseCount: 2 }]);
  });

  it.each([[[], null], [ROWS[OVERDUE].data, false], [CIVIL_OVERDUE, true]])(
    "preserves deadline drill-down capability from the overdue response shape", async (data, expected) => {
      const result = await loadCaseDashboards(rpcClient({ ...ROWS, [OVERDUE]: { data } }));
      expect(result.deadlineDrilldownAvailable).toBe(expected);
    },
  );

const DUE = "casework_dashboard_deadlines_due_soon";
const callOrder = ["casework_dashboard_deadlines_due_soon", OVERDUE, "casework_dashboard_open_cases_by_assignee"].map((name) => [name]);
  it("starts all three established reads without waiting for a combined read or any response", async () => {
    let finishDue;
    const due = new Promise((resolve) => { finishDue = resolve; });
    const client = rpcClient({ ...ROWS, [DUE]: due });
    const load = loadCaseDashboards(client);
    const startedWhileDuePending = [...client.rpc.mock.calls];
    finishDue(ROWS[DUE]);
    await load;
    expect(startedWhileDuePending).toEqual(callOrder);
  });

  it.each(["42501", "42883", "PGRST002"])("surfaces %s without retrying or publishing partial open tiles", async (code) => {
    const client = rpcClient({ ...ROWS, [OVERDUE]: { error: { code, message: "Dashboard read refused" } } });
    const onOpenReady = vi.fn();
    await expect(loadCaseDashboards(client, { onOpenReady })).rejects.toMatchObject({ code });
    expect(onOpenReady).not.toHaveBeenCalled();
    expect(client.rpc.mock.calls).toEqual(callOrder);
  });
});

it("looks up a single case through the signed-in client's table policy", async () => {
  const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
  const eq = vi.fn().mockReturnValue({ maybeSingle });
  const select = vi.fn().mockReturnValue({ eq });
  const from = vi.fn().mockReturnValue({ select });
  expect(await loadCaseDashboardCase({ from }, "case-52")).toBeNull();
  expect(from).toHaveBeenCalledWith("member_cases");
  expect(eq).toHaveBeenCalledWith("id", "case-52");
});
