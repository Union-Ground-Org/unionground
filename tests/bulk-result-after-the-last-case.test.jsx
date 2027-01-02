// @vitest-environment jsdom
// #16124: what became of an action on several cases (saved, refused, no answer) stays
// on the page when the reading after it, or a search, leaves no case in the list.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

const member = { id: "staff", initials: "TS", chapterId: "a", organizationId: "org" };
const row = (n) => ({
  id: `case-${n}`, reference: `GR-${n}`, subjectUserId: `person-${n}`, memberName: `Worker ${n}`,
  title: "Weekend staffing", step: "Step 1", status: "active", updates: [],
});
const desk = (...rows) => ({
  cases: rows, caseload: rows, queue: [], threads: [], broadcasts: [], formsInbox: [],
  formTemplateVersions: [], kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 0, broadcasts30d: 0 },
});
const MACRO = { id: "macro-1", name: "Check in", active: true, actions: [{ kind: "add_note", body: "Called." }] };

describe.each(["en", "es"])("a bulk result in %s", (lang) => {
  const say = (key, values) => t(lang, key, values);
  const box = (n) => screen.getByLabelText(say("caseBulk.selectCase", { reference: `GR-${n}` }));
  const click = (name) => fireEvent.click(screen.getByRole("button", { name }));
  const search = (value) => fireEvent.change(screen.getByLabelText(say("coordinator.searchLabel")), { target: { value } });
  const bar = () => document.querySelector(".case-bulk");
  const result = () => bar()?.querySelector(".case-bulk__results")?.textContent ?? "";

  async function open(View, api, more = {}) {
    const page = (props) => <LanguageProvider lang={lang}><View data={{ member }} {...more} api={api} {...props} /></LanguageProvider>;
    const view = render(page());
    await screen.findByLabelText(say("caseBulk.selectCase", { reference: "GR-1" }));
    await screen.findByRole("button", { name: say("caseBulk.exportVisible", { count: 2 }) });
    return { show: (props) => act(async () => view.rerender(page(props))) };
  }
  // GR-1 gets the note, GR-2 gives no answer.
  async function writeNotes(api) {
    fireEvent.click(box(1));
    fireEvent.click(box(2));
    click(say("caseBulk.addNote"));
    fireEvent.change(document.querySelector('.case-bulk textarea[name="note"]'), { target: { value: "Meeting on Friday." } });
    await act(async () => { fireEvent.submit(document.querySelector(".case-bulk__form")); });
    await waitFor(() => expect(api.addCaseNote).toHaveBeenCalledTimes(2));
  }
  const noteApi = (...after) => {
    const loadDesk = vi.fn(async () => desk(...after));
    loadDesk.mockResolvedValueOnce(desk(row(1), row(2)));
    return { loadDesk, bulkUpdateCases: vi.fn(), addCaseNote: vi.fn(async (id) => { if (id === "case-2") throw new TypeError("Failed to fetch"); }) };
  };

  it.each([["Coordinator", CoordinatorView, "coordinator.empty"], ["Steward", StewardView, "steward.caseloadEmpty"]])(
    "stays when the reading after it finds no case (%s)", async (_role, View, empty) => {
      const api = noteApi();
      await open(View, api);
      await writeNotes(api);
      expect(await screen.findByText(say(empty))).toBeVisible();
      expect(result()).toMatch(/GR-2 — ./);
      expect(result()).not.toContain("GR-1");
      // Nothing is left to choose or to send.
      expect(bar().querySelector(".case-bulk__all input")).toBeDisabled();
      expect(screen.queryByRole("button", { name: say("caseBulk.addNote") })).toBeNull();
      expect(document.querySelector(".case-list")).toBeNull();
    });

  it("stays when only the case without an answer has left the queue, and ends with the next choice", async () => {
    const api = noteApi(row(1), row(3));
    await open(CoordinatorView, api);
    await writeNotes(api);
    await screen.findByText(/^(?:Member|Worker) 3$/);
    expect(result()).toMatch(/GR-2 — ./);
    fireEvent.click(box(3));
    expect(result()).toBe("");
  });

  it("stays through a search without a hit and after it", async () => {
    const api = noteApi(row(1), row(2));
    await open(CoordinatorView, api);
    await writeNotes(api);
    expect(result()).toMatch(/GR-2 — ./);
    search("nobody of that name");
    expect(screen.getByText(say("coordinator.emptyFiltered"))).toBeVisible();
    expect(result()).toMatch(/GR-2 — ./);
    search("");
    expect(box(2)).not.toBeChecked();
    expect(result()).toMatch(/GR-2 — ./);
  });

  it("says that the last case was closed", async () => {
    const loadDesk = vi.fn(async () => desk({ ...row(1), status: "resolved" }, { ...row(2), status: "resolved" }));
    loadDesk.mockResolvedValueOnce(desk(row(1), row(2)));
    const api = { loadDesk, bulkUpdateCases: vi.fn(async () => 2) };
    await open(CoordinatorView, api);
    fireEvent.click(box(1));
    fireEvent.click(box(2));
    click(say("caseBulk.setStatus"));
    await act(async () => click(say("caseBulk.applyToCount", { count: 2 })));
    expect(await screen.findByText(say("coordinator.empty"))).toBeVisible();
    expect(result()).toContain(say("caseBulk.resultSummary", { done: 2, total: 2 }));
  });

  it.each(["before", "after"])("keeps the warning of a status change without an answer through a search that starts %s it", async (when) => {
    const write = Promise.withResolvers();
    const api = { loadDesk: vi.fn(async () => desk(row(1), row(2))), bulkUpdateCases: vi.fn(() => write.promise) };
    await open(CoordinatorView, api);
    fireEvent.click(box(1));
    click(say("caseBulk.setStatus"));
    click(say("caseBulk.applyToCount", { count: 1 }));
    if (when === "before") search("nobody of that name");
    await act(async () => write.reject(new TypeError("Failed to fetch")));
    if (when === "after") search("nobody of that name");
    expect(bar().querySelector('[role="alert"]')).toHaveTextContent(/./);
    search("");
    expect(bar().querySelector('[role="alert"]')).toHaveTextContent(/./);
    fireEvent.click(box(2));
    expect(bar().querySelector('[role="alert"]')).toBeNull();
  });

  it("repeats a macro without an answer under the same key after a search without a hit", async () => {
    const applyMacro = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    const api = { loadDesk: vi.fn(async () => desk(row(1), row(2))), bulkUpdateCases: vi.fn(), listMacros: vi.fn(async () => [MACRO]), applyMacro };
    await open(CoordinatorView, api);
    const run = async () => {
      fireEvent.click(box(1));
      if (!screen.queryByRole("button", { name: MACRO.name })) await act(async () => click("Macros"));
      await act(async () => click(MACRO.name));
    };
    await run();
    await waitFor(() => expect(applyMacro).toHaveBeenCalledTimes(1));
    search("nobody of that name");
    search("");
    await run();
    await waitFor(() => expect(applyMacro).toHaveBeenCalledTimes(2));
    expect(applyMacro.mock.calls[1][2]).toBe(applyMacro.mock.calls[0][2]);
  });

  // An action on GR-1 is still on its way while the person ticks GR-2.
  const actions = {
    note: { api: "addCaseNote", open: "caseBulk.addNote", fill: (form) => fireEvent.change(form.querySelector('[name="note"]'), { target: { value: "Meeting on Friday." } }) },
    assignment: { api: "assignCase", open: "caseBulk.assign", fill: (form) => {
      fireEvent.change(form.querySelector('[name="steward"]'), { target: { value: "__clear__" } });
      fireEvent.click(form.querySelector('[type="checkbox"]'));
    } },
    step: { api: "advanceCaseStep", open: "caseBulk.advanceStep", fill: (form) => fireEvent.change(form.querySelector('[name="outcome"]'), { target: { value: "No agreement." } }) },
  };

  it("takes a macro's words away with the next tick, names its cases when its answer is lost later, and keeps its key", async () => {
    const lost = Promise.withResolvers();
    const applyMacro = vi.fn(async (macroId, ids) => ({ macroId, caseCount: ids.length, actionsApplied: ids.length, actionsSkipped: 0 }));
    const api = { loadDesk: vi.fn(async () => desk(row(1), row(2))), bulkUpdateCases: vi.fn(), listMacros: vi.fn(async () => [MACRO]), applyMacro };
    await open(CoordinatorView, api);
    const run = async () => {
      if (!screen.queryByRole("button", { name: MACRO.name })) await act(async () => click("Macros"));
      await act(async () => click(MACRO.name));
    };
    const applied = () => bar().querySelector(".case-bulk__exported")?.textContent ?? "";
    const warning = () => bar().querySelector('[role="alert"]')?.textContent ?? "";
    fireEvent.click(box(1));
    await run();
    await waitFor(() => expect(applied()).toContain(MACRO.name));
    fireEvent.click(box(2));
    expect(applied()).toBe("");
    // The answer is lost while GR-2 is chosen: said at once, gone with the next tick.
    applyMacro.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await run();
    await waitFor(() => expect(warning()).not.toBe(""));
    fireEvent.click(box(1));
    expect(warning()).toBe("");
    // Lost once more, this time after GR-1 was chosen instead.
    fireEvent.click(box(1));
    applyMacro.mockImplementationOnce(() => lost.promise);
    await run();
    fireEvent.click(box(2));
    fireEvent.click(box(1));
    await act(async () => lost.reject(new TypeError("Failed to fetch")));
    await waitFor(() => expect(result()).toMatch(/GR-2 — ./));
    expect(warning()).toBe("");
    expect(box(1)).toBeChecked();
    expect(applyMacro.mock.calls[2][2]).toBe(applyMacro.mock.calls[1][2]);
    expect(applyMacro.mock.calls[1][2]).not.toBe(applyMacro.mock.calls[0][2]);
  });

  it.each([["Coordinator", CoordinatorView], ["Steward", StewardView]].flatMap(([role, View]) => [
    [role, "another person", View, { id: "staff-2" }], [role, "another campaign", View, { chapterId: "b" }],
  ]))("is never shown to the next one: %s, %s", async (_role, _who, View, other) => {
    const api = noteApi();
    const page = await open(View, api);
    await writeNotes(api);
    await waitFor(() => expect(result()).toMatch(/GR-2 — ./));
    await page.show({ data: { member: { ...member, ...other } } });
    expect(document.body.textContent).not.toContain("GR-2");
    await page.show({ data: { member } });
    expect(document.body.textContent).not.toContain("GR-2");
  });
});
