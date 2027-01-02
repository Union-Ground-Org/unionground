import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

const CASELOAD = "/m/steward/caseload";
const actor = { id: "steward-1" };
const data = { member: { id: actor.id, organizationId: "org-1", chapterId: "chapter-1" } };

function MountedDesk({ api, initialPath = CASELOAD }) {
  const [location, setLocation] = useState(initialPath);
  return <LanguageProvider lang="en">
    <WorkspacePages view="steward" hat="steward" location={location} navigate={(_view, path) => {
      window.history.pushState({}, "", path);
      setLocation(path);
    }}>
      <StewardView data={data} api={api} accessActor={actor} overviewOnly={location.split("?")[0] === "/m/steward"} />
    </WorkspacePages>
  </LanguageProvider>;
}

afterEach(() => window.history.replaceState({}, "", "/"));

it.each([
  ["due", null, "Deadlines due in the next 7 days"],
  ["overdue", "procedure", "Overdue deadlines"],
])("follows the Steward %s mark through paging, opening a case, and Back", async (bucket, kind, title) => {
  window.history.replaceState({}, "", CASELOAD);
  const selected = { case_id: "case-52", reference: "GR-52", deadline_kind: kind || "case", due_on: "2026-11-27" };
  const api = {
    loadDesk: vi.fn().mockResolvedValue({ kpis: {}, caseload: [], queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [] }),
    loadCaseDashboards: vi.fn().mockResolvedValue({
      byStep: [], dueSoon: [{ daysOut: 1, deadlineCount: 1, caseCount: 1 }], byAssignee: [], medianDays: [],
      overdue: [{ kind: "procedure", deadlineCount: 1, caseCount: 1, oldestDueOn: "2026-11-26" }],
      deadlineDrilldownAvailable: true,
    }),
    loadCaseDashboardDeadlineCases: vi.fn()
      .mockResolvedValueOnce({ rows: [{ ...selected, case_id: "case-51", reference: "GR-51" }], nextCursor: "case-51" })
      .mockResolvedValueOnce({ rows: [selected], nextCursor: null }),
    loadCaseDashboardCase: vi.fn().mockResolvedValue({ id: "case-52", user_id: "member-52", reference: "GR-52", title: "Shift reassignment", step: "Step 1" }),
    recordAccess: vi.fn().mockResolvedValue({ ok: true }),
    loadCaseDetails: vi.fn().mockResolvedValue({ description: "The case facts outside the loaded desk window." }),
  };
  render(<MountedDesk api={api} />);
  const mark = within(await screen.findByRole("figure", { name: title })).getByRole("link");
  expect(mark).toHaveAttribute("href", `${CASELOAD}?caseDeadline=${bucket}${kind ? `&kind=${kind}` : ""}`);
  fireEvent.click(mark);
  expect(await screen.findByRole("button", { name: "GR-51" })).toBeVisible();
  expect(api.loadCaseDashboardDeadlineCases).toHaveBeenLastCalledWith({ bucket, kind, after: null });
  fireEvent.click(screen.getByRole("link", { name: "Next" }));
  fireEvent.click(await screen.findByRole("button", { name: "GR-52" }));
  expect(api.loadCaseDashboardDeadlineCases).toHaveBeenLastCalledWith({ bucket, kind, after: "case-51" });
  expect(await screen.findByText("The case facts outside the loaded desk window.")).toBeVisible();
  expect(api.recordAccess).toHaveBeenCalledWith(actor, { subjectUserId: "member-52", action: "viewed_case", entityType: "case", entityId: "case-52" });
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
  fireEvent.click(await screen.findByRole("link", { name: "Back to issue dashboards" }));
  expect(await screen.findByRole("figure", { name: title })).toBeVisible();
  expect(window.location.pathname + window.location.search).toBe(CASELOAD);
  expect(api.loadCaseDashboards).toHaveBeenCalledTimes(1);
});

it("opens a saved Steward deadline list without waiting for the dashboard counts", async () => {
  const initialPath = `${CASELOAD}?caseDeadline=due&after=case-50`;
  window.history.replaceState({}, "", initialPath);
  const tiles = Promise.withResolvers();
  const api = {
    loadDesk: vi.fn().mockResolvedValue({ kpis: {}, caseload: [], queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [] }),
    loadCaseDashboards: vi.fn().mockReturnValue(tiles.promise),
    loadCaseDashboardDeadlineCases: vi.fn().mockResolvedValue({
      rows: [{ case_id: "case-51", reference: "GR-51", deadline_kind: "case", due_on: "2026-11-27" }],
      nextCursor: null,
    }),
  };

  render(<MountedDesk api={api} initialPath={initialPath} />);
  const list = await screen.findByRole("region", { name: "Issues with matching deadlines" });
  expect(await within(list).findByText(/GR-51/)).toBeVisible();
  expect(api.loadCaseDashboardDeadlineCases).toHaveBeenCalledWith({ bucket: "due", kind: null, after: "case-50" });
  expect(api.loadCaseDashboards).not.toHaveBeenCalled();

  fireEvent.click(within(list).getByRole("link", { name: "Back to issue dashboards" }));
  tiles.resolve({ byStep: [], dueSoon: [], overdue: [], byAssignee: [], medianDays: [] });
  await waitFor(() => expect(api.loadCaseDashboards).toHaveBeenCalledTimes(1));
  expect(await screen.findByRole("figure", { name: "Overdue deadlines" })).toBeVisible();
  expect(api.loadCaseDashboards).toHaveBeenCalledTimes(1);
});
