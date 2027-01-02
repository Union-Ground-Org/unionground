import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

const load = vi.hoisted(() => vi.fn(async () => {
  throw new TypeError("Failed to fetch dynamically imported module: WorkplaceIssuesPage");
}));
vi.mock("../src/features/workplaceIssues/WorkplaceIssuesPage.jsx", load);

it("keeps a failed tracker download local and reloads only on Try again", async () => {
  const originalLocation = window.location;
  const reload = vi.fn();
  const path = "/m/steward/workplace-issues?issue=i1";
  window.history.replaceState({}, "", path);
  Object.defineProperty(window, "location", { configurable: true, value: { ...originalLocation, reload } });
  try {
    const api = { loadDesk: async () => ({
      kpis: {}, caseload: [], queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [],
    }) };
    const data = { member: { id: "steward-1", organizationId: "org-1", chapterId: "chapter-1" } };
    const open = (tracker) => (
      <WorkspacePages view="steward" location={path} navigate={vi.fn()} hat="steward">
        <StewardView data={data} api={api} workplaceIssues={{ api: tracker }} />
      </WorkspacePages>
    );
    const view = render(open(null));
    expect(await screen.findByText(/tracker is not turned on/)).toHaveAttribute("role", "status");
    expect(load).not.toHaveBeenCalled();
    view.rerender(open({ list: vi.fn() }));
    expect(await screen.findByText("This page didn't load", {}, { timeout: 3000 })).toHaveAttribute("role", "alert");
    expect(load).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    screen.getByRole("button", { name: "Try again" }).click();
    expect(reload).toHaveBeenCalledTimes(1);
  } finally {
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    window.history.replaceState({}, "", "/");
  }
});
