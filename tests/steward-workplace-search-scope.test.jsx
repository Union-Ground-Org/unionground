// PERF-UG-CASE-MEMBER-SEARCH-TIMES-OUT-IN-LARGE-CHAPTERS-20261223:
// the workplace issue screen searches members through the chapter-bound search,
// as the steward of the chapter on screen.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

vi.mock("../src/features/workplaceIssues/WorkplaceIssuesPage.jsx", () => ({
  WorkplaceIssuesPage: ({ searchMembers }) => (
    <button type="button" onClick={() => void searchMembers("Rae")}>Search from the issue</button>
  ),
}));

afterEach(() => window.history.replaceState({}, "", "/"));

it("sends the steward role and the chapter on screen with an issue's member search", async () => {
  const path = "/m/steward/workplace-issues";
  window.history.replaceState({}, "", path);
  const searchCaseMembers = vi.fn(async () => ({ candidates: [], has_more: false }));
  const api = { searchCaseMembers, loadDesk: async () => ({
    kpis: {}, caseload: [], queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [],
  }) };
  render(
    <WorkspacePages view="steward" location={path} navigate={vi.fn()} hat="steward">
      <StewardView data={{ member: { id: "steward-1", organizationId: "org-1", chapterId: "chapter-1" } }} api={api} workplaceIssues={{ api: { list: vi.fn() } }} />
    </WorkspacePages>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Search from the issue" }));
  await waitFor(() => expect(searchCaseMembers).toHaveBeenCalledExactlyOnceWith("Rae", { role: "steward", chapterId: "chapter-1" }));
});
