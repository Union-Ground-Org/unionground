import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { loadOptimizedCaseDashboards } from "../src/lib/caseworkApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

const COMBINED = "casework_dashboard_open_case_tiles";
const MEDIAN = "casework_dashboard_median_days_per_step";
const legacy = {
  casework_dashboard_open_cases_by_step: "by_step",
  casework_dashboard_deadlines_due_soon: "due_soon",
  casework_dashboard_overdue_deadlines: "overdue",
  casework_dashboard_open_cases_by_assignee: "by_assignee",
};
const openRows = {
  by_step: [{ step: "Step 2", case_count: 4 }],
  due_soon: [{ days_out: 3, deadline_count: 1, case_count: 1 }],
  overdue: [{ kind: "case", deadline_count: 1, case_count: 1, oldest_due_on: "2026-11-26", oldest_due_at: "2026-11-26T12:00:00Z" }],
  by_assignee: [{ assignee_role: "steward", assignee_user_id: "steward-1", assignee_name: "A steward", case_count: 4 }],
};
const history = [{ step: "Step 2", median_days: 5, transition_count: 4 }];
const ok = (data) => ({ data, error: null });

function transport(combined, median = ok(history)) {
  return vi.fn(async (name) => {
    if (name === COMBINED) return combined;
    if (name === MEDIAN) return typeof median === "function" ? median() : median;
    if (Object.hasOwn(legacy, name)) return ok(openRows[legacy[name]]);
    throw new Error(`Unexpected RPC ${name}`);
  });
}

const data = { member: { id: "staff-1", organizationId: "org-1", chapterId: "chapter-1" } };
const desk = { kpis: {}, cases: [], caseload: [], queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [] };
const initialReads = [COMBINED];
const requestNames = (rpc) => rpc.mock.calls.map(([name]) => name).sort();

function mountDesk(role, { combined, median }) {
  const rpc = transport(combined, median);
  const api = {
    loadDesk: vi.fn().mockResolvedValue(desk),
    loadCaseDashboards: (options) => loadOptimizedCaseDashboards({ rpc }, options),
  };
  const path = role === "steward" ? "/m/steward/caseload" : "/m/coordinator/cases/dashboards";
  const Desk = role === "steward" ? StewardView : CoordinatorView;
  window.history.replaceState({}, "", path);
  render(<LanguageProvider lang="en">
    <WorkspacePages view={role} hat={role} location={path} navigate={vi.fn()} menu={false}>
      <Desk data={data} api={api} />
    </WorkspacePages>
  </LanguageProvider>);
  return rpc;
}

async function expectOpenTiles() {
  const step = await screen.findByRole("figure", { name: "Open issues by step" });
  expect(within(step).getByText("4 open issues")).toBeVisible();
  const due = screen.getByRole("figure", { name: "Deadlines due in the next 7 days" });
  expect(within(due).getByText("1 deadline")).toBeVisible();
  const overdue = screen.getByRole("figure", { name: "Overdue deadlines" });
  expect(within(overdue).getByText("1 deadline")).toBeVisible();
  expect(within(overdue).getAllByText("Issue date").length).toBeGreaterThan(0);
  const assignees = screen.getByRole("figure", { name: "Open issues per assignee" });
  expect(within(assignees).getByText("A steward", { selector: ".cdash-bars__name" })).toBeVisible();
}

afterEach(() => window.history.replaceState({}, "", "/"));

describe("optimized case dashboards transport", () => {

  it.each(["42501", "57014"])("shows the dashboard failure without fanning out after %s", async (code) => {
    const rpc = mountDesk("steward", { combined: { data: null, error: { code, message: "Request failed" } } });
    expect(await screen.findByRole("alert")).toHaveTextContent("The issue dashboards are unavailable.");
    expect(screen.queryByRole("figure", { name: "Open issues by step" })).not.toBeInTheDocument();
    expect(requestNames(rpc)).toEqual(initialReads);
  });
});
