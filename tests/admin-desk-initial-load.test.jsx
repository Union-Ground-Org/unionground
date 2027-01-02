import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadAdminDesk } from "../src/lib/memberApi.js";
import { AdminView } from "../src/views/AdminView.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });

describe("Admin initial read batches", () => {
  it.each([false, true])("settles events before starting the desk fan-out, without repeating it (failed=%s)", async (failed) => {
    let finishEvents;
    const events = new Promise((resolve) => { finishEvents = resolve; });
    const rpc = vi.fn((name) => {
      if (name === "get_admin_events") return events;
      if (name === "get_staff_roster") return Promise.resolve({ data: [{ id: "staff-a", roles: ["admin"] }], error: null });
      return Promise.resolve({ data: null, error: null });
    });
    const loading = loadAdminDesk({ rpc });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["get_admin_events"]);
    finishEvents(failed ? { data: null, error: { code: "57014" } } : { data: [{ id: "event-a", title: "Chapter meeting" }], error: null });
    const desk = await loading;
    expect(desk.roster).toEqual([{ id: "staff-a", roles: ["admin"] }]);
    if (failed) expect(desk.events).toBeNull();
    else expect(desk.events).toMatchObject([{ id: "event-a", title: "Chapter meeting" }]);
    const calls = rpc.mock.calls.map(([name]) => name);
    expect(calls).toContain("get_admin_audit");
    expect(new Set(calls).size).toBe(calls.length);
  });


  it("leaves organization reads dormant on overview, then reads units once on each page that needs them", async () => {
    const desk = structuredClone(fallbackData.adminDesk);
    const unit = { id: "unit-a", chapterId: "chapter-a", chapterName: "Tamarack", name: "Day crew", kind: "unit", headcount: 5 };
    desk.organization = { chapters: [{ id: "chapter-a", name: "Tamarack" }] };
    desk.invitations = { chapter: { id: "chapter-a", name: "Tamarack" }, chapters: [{ id: "chapter-a", name: "Tamarack", grantsAccess: true }], items: [] };
    const api = {
      loadDesk: vi.fn().mockResolvedValue(desk),
      listChapterUnits: vi.fn().mockResolvedValueOnce([unit]).mockResolvedValue([{ ...unit, name: "Evening crew" }]),
      saveChapterUnit: vi.fn(), deleteChapterUnit: vi.fn(),
      loadLocalProfile: vi.fn().mockResolvedValue({ canEdit: false, units: [unit] }),
    };
    const tree = (path) => {
      window.history.replaceState({}, "", path);
      return <LanguageProvider lang="en"><WorkspacePages view="admin" hat="admin" location={window.location.href} navigate={vi.fn()}>
        <AdminView data={{ member: { initials: "TA", chapterId: "chapter-a" } }} api={api} onNotice={vi.fn()} />
      </WorkspacePages></LanguageProvider>;
    };
    const view = render(tree("/m/admin"));
    await screen.findByRole("heading", { name: "Needs your attention" });
    expect(api.listChapterUnits).not.toHaveBeenCalled();
    expect(api.loadLocalProfile).not.toHaveBeenCalled();
    view.rerender(tree("/m/admin/organization"));
    // The unit shows in the Units card and in the Local profile's headcount
    // table (#12771, #12923); wait for both, so neither copy races the other.
    await waitFor(() => expect(screen.getAllByText("Day crew")).toHaveLength(2));
    expect(api.listChapterUnits).toHaveBeenCalledTimes(1);
    expect(api.loadLocalProfile).toHaveBeenCalledTimes(1);
    view.rerender(tree("/m/admin/invitations"));
    await waitFor(() => expect(api.listChapterUnits).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("option", { name: "Evening crew · Unit" })).toBeInTheDocument();
    expect(api.loadLocalProfile).toHaveBeenCalledTimes(1);
    expect(api.loadDesk).toHaveBeenCalledTimes(1);
  });
});
