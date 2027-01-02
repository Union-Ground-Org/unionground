// BUG-UG-SPANISH-DEMO-SHOWS-ENGLISH-LOADED-CONTENT-20261202 (#11607):
// a steward reading in Spanish saw each member request's rights topic as the
// stored English lesson label ("Harassment", "Safety"), though the member's
// own Know your rights page names the same topics in Spanish. The desk keeps
// the lesson id beside the label and names a known topic in the language on
// screen; Weingarten and Loudermill, and any label the app does not know, stay
// as written.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadStewardDesk } from "../src/lib/memberApi.js";
import { StewardView } from "../src/views/StewardView.jsx";

const queue = [
  { id: "req-1", userId: "m-1", memberName: "Renata Cole", memberInitials: "RC", lessonId: "harassment", lessonLabel: "Harassment", status: "requested", createdAt: "2026-07-20T14:00:00Z" },
  { id: "req-2", userId: "m-2", memberName: "Devon Pratt", memberInitials: "DP", lessonId: "weingarten", lessonLabel: "Weingarten", status: "acknowledged", createdAt: "2026-07-18T14:00:00Z" },
  { id: "req-3", userId: "m-3", memberName: "Ava Ramos", memberInitials: "AR", lessonId: "chapter-own", lessonLabel: "Night shift rules", status: "requested", createdAt: "2026-07-17T14:00:00Z" },
];

function api(items = queue) {
  return {
    loadDesk: vi.fn().mockResolvedValue({ queue: items, threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [], kpis: {} }),
    triage: vi.fn().mockResolvedValue({}),
  };
}

async function requests() {
  return within(await waitFor(() => {
    const section = document.getElementById("steward-requests");
    if (!section) throw new Error("requests panel not mounted yet");
    return section;
  }));
}

function recordingChain(result) {
  const proxy = new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === "then") return (...args) => Promise.resolve(result).then(...args);
      return () => proxy;
    },
  });
  return proxy;
}

describe("steward request topics in the language on screen (#11607)", () => {
  it("keeps the lesson id on each loaded request", async () => {
    const client = {
      auth: { getSession: async () => ({ data: { session: { user: { id: "steward-1" } } } }) },
      from: (table) => recordingChain(table === "member_rights_lessons"
        ? { data: [{ id: "harassment", label: "Harassment" }], error: null }
        : { data: [], error: null }),
      rpc: (name) => Promise.resolve(name === "list_steward_requests"
        ? { data: [{ id: "req-1", member_name: "Renata Cole", member_initials: "RC", lesson_id: "harassment", user_id: "m-1", status: "requested", created_at: "2026-07-20T14:00:00Z", total_count: 1 }], error: null }
        : { data: [], error: null }),
    };
    const desk = await loadStewardDesk(client);
    expect(desk.queue[0]).toMatchObject({ lessonId: "harassment", lessonLabel: "Harassment" });
  });

  it.each([
    ["es", "Acoso", "Harassment"],
    ["en", "Harassment", "Acoso"],
  ])("names a known topic in the list and the detail (%s)", async (lang, shown, hidden) => {
    render(<LanguageProvider lang={lang}><StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api()} onNotice={() => {}} /></LanguageProvider>);
    const panel = await requests();
    expect(panel.getByText(shown)).toBeVisible();
    expect(panel.queryByText(hidden)).toBeNull();
    // Terms of art and labels the app does not know stay as written.
    expect(panel.getByText("Weingarten")).toBeVisible();
    expect(panel.getByText("Night shift rules")).toBeVisible();
    fireEvent.click(panel.getByRole("button", { name: "Renata Cole" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(shown)).toBeVisible();
    expect(within(dialog).queryByText(hidden)).toBeNull();
  });

  it.each([
    ["en", "pip", "PIP / Accuracy Notice"],
    ["es", "pip", "PIP / Aviso de exactitud"],
    ["en", "Performance plan", "Performance plan"],
  ])("shows the right topic in the list and detail (%s, stored label %s)", async (lang, lessonLabel, shown) => {
    const request = { ...queue[0], lessonId: "pip", lessonLabel };
    render(<LanguageProvider lang={lang}><StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api([request])} onNotice={() => {}} /></LanguageProvider>);
    const panel = await requests();
    expect(panel.getByText(shown, { exact: true })).toBeVisible();
    fireEvent.click(panel.getByRole("button", { name: "Renata Cole" }));
    expect(within(await screen.findByRole("dialog")).getByText(shown, { exact: true })).toBeVisible();
  });
});
