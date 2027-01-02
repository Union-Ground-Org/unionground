import { act, fireEvent, waitFor, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChunkBoundary, ChunkReady } from "../src/components/ChunkBoundary.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { claimChunkReload } from "../src/lib/lazyView.js";
import { STEWARD_MEETING_GUIDE } from "../src/lib/stewardMeetingGuide.js";
import { StewardCaseDialog, StewardView } from "../src/views/StewardView.jsx";

const requests = vi.hoisted(() => Promise.withResolvers());
vi.mock("../src/components/CaseworkOperationsPanel.jsx", () => requests.promise);
const reports = vi.hoisted(() => Promise.withResolvers());
vi.mock("../src/features/caseIntake/StewardOpenReports.jsx", () => reports.promise);
vi.mock("../src/components/StewardCaseFiles.jsx", () => {
  throw new TypeError("Failed to fetch dynamically imported module: StewardCaseFiles");
});

const item = {
  id: "case-a", subjectUserId: "member-a", reference: "GR-A", title: "Overtime",
  memberName: "Lena Ortiz", status: "active", step: "Intake", updates: [],
};
const actor = { id: "steward-a" };

beforeEach(() => {
  // React reports the intentionally rejected imports to the console too.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  window.history.replaceState({}, "", "/");
  window.sessionStorage.removeItem("ug.chunkReload");
  vi.restoreAllMocks();
});

it.each(["reports", "operations"])("keeps the linked case, draft and single access event if %s fail after ready", async (part) => {
  const path = "/m/steward/caseload?case=case-a";
  window.history.replaceState({}, "", path);
  expect(claimChunkReload({ storage: window.sessionStorage, location: window.location })).toBe(true);
  const reload = vi.fn();
  const recordAccess = vi.fn().mockResolvedValue({ ok: true });
  const api = {
    recordAccess, addStewardCaseNote: vi.fn(),
    ...(part === "reports" ? {
      listOpenReports: vi.fn(), convertReport: vi.fn(), caseIntakeScope: { chapterId: "west" },
    } : { loadCaseworkCase: vi.fn() }),
    loadDesk: async () => ({ kpis: {}, caseload: [item], queue: [], threads: [], broadcasts: [], formsInbox: [] }),
    listCaseDeadlines: async () => ({ state: "ready", rows: [] }),
  };
  render(
    <ChunkBoundary fallback={() => <p>Route failed</p>} canReload={async () => true} reload={reload}>
      <WorkspacePages view="steward" hat="steward" location={path} navigate={vi.fn()}>
        <StewardView data={{ member: actor, events: [] }} accessActor={actor} api={api} onNotice={vi.fn()} />
      </WorkspacePages>
      <ChunkReady />
    </ChunkBoundary>,
  );
  const dialog = await screen.findByRole("dialog", { name: "GR-A — Overtime" });
  const note = within(dialog).getByRole("textbox", { name: "Note" });
  fireEvent.change(note, { target: { value: "Check the Saturday shift" } });
  const list = await screen.findByLabelText(/GR-A.*Overtime/, { selector: "button" });
  expect(JSON.parse(window.sessionStorage.getItem("ug.chunkReload")).claims).toEqual([]);
  const failed = part === "reports" ? reports : requests;
  const step = part === "operations" && within(dialog).getByRole("button", { name: "Show everything" });
  if (step) fireEvent.click(step);
  await act(async () => { failed.reject(new TypeError("Failed to fetch dynamically imported module: " + part)); });
  await waitFor(() => {
    if (screen.queryByText("Route failed")) return;
    if (step) expect(within(dialog).getByText(/Part of the app didn't load/)).toBeVisible();
    expect(screen.getAllByText(/Part of the app didn't load/)).toHaveLength(1);
  }, { timeout: 4000 });
  expect(reload).not.toHaveBeenCalled();
  for (const alert of screen.getAllByText(/Part of the app didn't load/)) expect(alert).toHaveAttribute("role", "alert");
  if (step) expect(api.loadCaseworkCase).not.toHaveBeenCalled();
  expect(list).toBeInTheDocument();
  expect(screen.getByText("No open deadlines on your issues.")).toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "GR-A — Overtime" })).toBe(dialog);
  expect(note).toHaveValue("Check the Saturday shift");
  expect(note).toBeInTheDocument();
  expect(recordAccess).toHaveBeenCalledExactlyOnceWith(actor, {
    subjectUserId: item.subjectUserId, action: "viewed_case", entityType: "case", entityId: item.id,
  });
});

it("marks documents unread in the meeting guide if the files panel cannot download", async () => {
  const api = { loadCaseFiles: vi.fn() };
  render(<StewardCaseDialog item={item} actorId={actor.id} api={api} onClose={vi.fn()} />);
  const words = STEWARD_MEETING_GUIDE.en;
  const guide = within(screen.getByRole("region", { name: words.title }));
  expect(guide.getByText(words.documentsLoading)).toBeVisible();
  expect(await screen.findByText(/Part of the app didn't load/, {}, { timeout: 3000 })).toHaveAttribute("role", "alert");
  expect(guide.getByText(words.documentsUnread)).toBeVisible();
  expect(guide.queryByText(words.documentsLoading)).toBeNull();
  expect(guide.queryByText(words.documentsNone)).toBeNull();
  expect(api.loadCaseFiles).not.toHaveBeenCalled();
});
