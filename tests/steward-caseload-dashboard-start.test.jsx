import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

const charts = vi.hoisted(() => {
  let refuse;
  const pending = new Promise((_, reject) => { refuse = reject; });
  pending.catch(() => {});
  return { pending, refuse, start: vi.fn() };
});

vi.mock("../src/components/CaseDashboards.jsx", async (importOriginal) => {
  charts.start();
  await charts.pending;
  return importOriginal();
});

afterEach(() => window.history.replaceState({}, "", "/"));

it("starts the read and import on caseload entry and keeps the list usable when the import fails", async () => {
  let finishDesk;
  const pendingDesk = new Promise((resolve) => { finishDesk = resolve; });
  const api = {
    loadDesk: vi.fn(() => pendingDesk),
    loadCaseDashboards: vi.fn().mockResolvedValue({
      byStep: [{ step: "Step 2", caseCount: 12 }],
      dueSoon: [], overdue: [], byAssignee: [], medianDays: [],
    }),
  };
  const data = { member: { id: "steward-1", organizationId: "org-1", chapterId: "chapter-1" } };
  const desk = {
    kpis: {},
    caseload: [{ id: "case-1", reference: "GR-1", title: "Shift reassignment", status: "active", step: "Intake", updates: [] }],
    queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [],
  };
  const open = (section) => {
    const path = `/m/steward/${section}`;
    window.history.replaceState({}, "", path);
    return <WorkspacePages view="steward" location={path} navigate={vi.fn()} hat="steward">
      <StewardView data={data} api={api} />
    </WorkspacePages>;
  };

  const view = render(open("workload"));
  const chunkError = new Error("Failed to fetch dynamically imported module: CaseDashboards");
  try {
    expect(charts.start).not.toHaveBeenCalled();
    expect(api.loadCaseDashboards).not.toHaveBeenCalled();
    view.rerender(open("caseload"));
    await waitFor(() => expect(charts.start).toHaveBeenCalledTimes(1));
    expect(api.loadCaseDashboards).toHaveBeenCalledTimes(1);
    expect(api.loadDesk).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Loading the issue dashboards…")).toBeVisible();
    expect(screen.getByText("Loading Your issues…")).toBeVisible();
    await act(async () => { finishDesk(desk); });
    const row = await screen.findByRole("button", { name: /GR-1.*Shift reassignment/ });
    expect(row).toBeVisible();
    await act(async () => { charts.refuse(chunkError); });
    expect(await screen.findByText("The issue dashboards are unavailable.")).toHaveAttribute("role", "alert");
    // The case list comes before the charts.
    expect(row.compareDocumentPosition(screen.getByText("The issue dashboards are unavailable.")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row).toBeVisible();
    expect(api.loadDesk).toHaveBeenCalledTimes(1);
    expect(api.loadCaseDashboards).toHaveBeenCalledTimes(1);

    const originalLocation = window.location;
    const reload = vi.fn();
    Object.defineProperty(window, "location", { configurable: true, value: { ...originalLocation, reload } });
    try {
      screen.getByRole("button", { name: "Try again" }).click();
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    }
  } finally {
    await act(async () => { charts.refuse(chunkError); finishDesk(desk); });
  }
});
