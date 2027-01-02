import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { TasksView } from "../src/views/TasksView.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { TrackerRow } from "../src/components/TrackerRow.jsx";
import { inlineEditableFields, UNDO_MS } from "../src/components/TaskInlineEdit.jsx";
import { labelInNameMismatches } from "./helpers/labelInName.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

// REQ-UG-TASKS-AND-WORK-LISTS-EDIT-IN-PLACE-20261208 (#13178): status,
// priority, assignee and due date change from a Work list row, with Saving,
// Saved and Undo; a refusal puts the old value back and says why in the row.

const TITLE = "Prepare August campaign meeting"; // task-demo-1: backlog, high, Darnell Foster, due 2026-08-31
const realMatchMedia = window.matchMedia;
let phone = false;

beforeEach(() => {
  phone = false;
  window.sessionStorage.clear();
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query.includes("max-width: 719px") ? phone : !query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
  window.history.replaceState({}, "", "/m/tasks");
});
afterEach(() => {
  vi.useRealTimers();
  window.matchMedia = realMatchMedia;
});

function renderList(overrides = {}, lang = "en") {
  const props = {
    data: structuredClone(fallbackData),
    staffAccess: true,
    onProfile: vi.fn(),
    onAssistant: vi.fn(),
    onUpdateTask: vi.fn(async (_id, fields) => fields),
    onSetTaskAssignees: vi.fn(async (taskId, assigneeIds) => ({ taskId, assigneeIds })),
    ...overrides,
  };
  render(<LanguageProvider lang={lang}><WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}><TasksView {...props} /></WorkspaceThemeContext.Provider></LanguageProvider>);
  fireEvent.click(screen.getByRole("button", { name: lang === "es" ? "Lista" : "List" }));
  return props;
}

const cell = (field, title = TITLE) => screen.getByRole("button", { name: new RegExp(`^${field}: .* \\(change for ${title}\\)$`, "u") });
const row = (title = TITLE) => cell("Status", title).closest("li");

describe("editing a Work list row in place (#13178)", () => {
  it("changes the status from the row: Saving, then Saved with Undo, and Undo writes the old value back", async () => {
    const props = renderList();
    const status = cell("Status");
    expect(status).toHaveAttribute("aria-expanded", "false");
    expect(status.getAttribute("aria-label")).toBe(`Status: Backlog (change for ${TITLE})`);
    fireEvent.click(status);
    const menu = screen.getByRole("dialog", { name: `Change Status for ${TITLE}` });
    expect(within(menu).getByRole("button", { name: "Backlog" })).toHaveAttribute("aria-pressed", "true");
    expect(document.activeElement).toBe(within(menu).getByRole("button", { name: "Backlog" }));
    fireEvent.click(within(menu).getByRole("button", { name: "In progress" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(cell("Status"));
    await waitFor(() => expect(props.onUpdateTask).toHaveBeenCalledWith("task-demo-1", { status: "in_progress" }));
    await waitFor(() => expect(within(row()).getByText(SPOKEN).textContent).toBe("Saved. Status is now In progress."));
    expect(cell("Status").getAttribute("aria-label")).toBe(`Status: In progress (change for ${TITLE})`);
    fireEvent.click(within(row()).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(props.onUpdateTask).toHaveBeenLastCalledWith("task-demo-1", { status: "backlog" }));
    await waitFor(() => expect(within(row()).getByText(SPOKEN).textContent).toBe("Undone. Status is back to Backlog."));
    expect(within(row()).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("says Saving while the write is in flight", async () => {
    let release;
    renderList({ onUpdateTask: vi.fn((_id, fields) => new Promise((resolve) => { release = () => resolve(fields); })) });
    fireEvent.click(cell("Status"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "To do" }));
    expect(within(row()).getByText(SPOKEN).textContent).toBe("Saving…");
    await waitFor(() => expect(release).toBeTypeOf("function"));
    await act(async () => { release(); });
    await waitFor(() => expect(within(row()).getByText(SPOKEN).textContent).toBe("Saved. Status is now To do."));
  });

  it("puts the old value back and says why in the row when the change is refused", async () => {
    const refused = Object.assign(new Error("not permitted"), { code: "42501" });
    renderList({ onUpdateTask: vi.fn(async () => { throw refused; }) });
    fireEvent.click(cell("Priority"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Low" }));
    const alert = await within(row()).findByRole("alert");
    expect(alert.textContent).toMatch(/^Not saved\. Priority is back to High\. /u);
    expect(cell("Priority").getAttribute("aria-label")).toBe(`Priority: High (change for ${TITLE})`);
    // The row says it once; the page-level error stays quiet.
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("closes the menu with Escape and returns focus to the field", () => {
    renderList();
    const due = cell("Due date");
    due.focus();
    fireEvent.click(due);
    expect(screen.getByRole("dialog", { name: `Change Due date for ${TITLE}` })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(cell("Due date"));
  });

  it("moves focus into the menu only once the menu is in its place", () => {
    // Safari ignores focus on something hidden, so the keyboard stayed outside.
    renderList();
    const shown = [];
    const focus = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function () {
      const menu = this.closest(".task-inline-menu");
      if (menu) shown.push(menu.style.visibility !== "hidden");
    });
    try {
      fireEvent.click(cell("Status"));
      expect(shown).toEqual([true]);
    } finally { focus.mockRestore(); }
  });

  it("saves and clears a due date", async () => {
    const props = renderList();
    fireEvent.click(cell("Due date"));
    const menu = screen.getByRole("dialog");
    fireEvent.change(within(menu).getByLabelText("Due date"), { target: { value: "2026-09-04" } });
    fireEvent.click(within(menu).getByRole("button", { name: "Save date" }));
    await waitFor(() => expect(props.onUpdateTask).toHaveBeenCalledWith("task-demo-1", { dueDate: "2026-09-04" }));
    await waitFor(() => expect(within(row()).getByText(SPOKEN).textContent).toBe("Saved. Due date is now Sep 4, 2026."));
    fireEvent.click(cell("Due date"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Clear due date" }));
    await waitFor(() => expect(props.onUpdateTask).toHaveBeenLastCalledWith("task-demo-1", { dueDate: null }));
  });

  it("assigns one person through the task's own assignee write", async () => {
    const props = renderList();
    fireEvent.click(cell("Assignee"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Maria Santos" }));
    expect(props.onSetTaskAssignees).toHaveBeenCalledWith("task-demo-1", ["22222222-2222-4222-8222-222222222222"]);
    await waitFor(() => expect(within(row()).getByText(SPOKEN).textContent).toBe("Saved. Assignee is now Maria Santos."));
  });

  it("opens the same choices in a sheet from the bottom at phone width", async () => {
    phone = true;
    const props = renderList();
    fireEvent.click(cell("Status"));
    const sheet = screen.getByRole("dialog", { name: "Status" });
    expect(sheet).toHaveAttribute("aria-modal", "true");
    fireEvent.click(within(sheet).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(props.onUpdateTask).toHaveBeenCalledWith("task-demo-1", { status: "done" }));
  });

  it("keeps the row as plain text for someone without a staff hat", () => {
    renderList({ staffAccess: false });
    expect(screen.queryByRole("button", { name: /\(change for /u })).toBeNull();
  });

  it("speaks Spanish on a Spanish screen", () => {
    renderList({}, "es");
    expect(screen.getByRole("button", { name: new RegExp(`^Estado: .* \\(cambiar en ${TITLE}\\)$`, "u") })).toBeInTheDocument();
  });

  // Ledger 1740 (#6734 class): the assignee field showed its avatar initials as
  // text inside the button, so its visible words ("DF Darnell Foster") were not
  // in its name and Axe failed Label in Name. The initials are drawn
  // (data-glyph), like every other avatar; the person's name stays the text.
  it.each(["en", "es"])("names every %s editable field with the words it shows (WCAG 2.5.3)", (lang) => {
    renderList({}, lang);
    const fields = document.querySelectorAll(".task-inline-cell");
    expect(fields.length).toBeGreaterThan(0);
    expect(labelInNameMismatches(fields)).toEqual([]);
    const assignee = screen.getByRole("button", { name: lang === "es" ? `Persona asignada: Darnell Foster (cambiar en ${TITLE})` : `Assignee: Darnell Foster (change for ${TITLE})` });
    const avatar = assignee.querySelector(".kan-av");
    expect(avatar).toHaveAttribute("data-glyph", "DF");
    expect(avatar).toHaveAttribute("aria-hidden", "true");
    expect(avatar.textContent).toBe("");
    expect(assignee.textContent).toBe("Darnell Foster");
  });

  // Outside the Fern layout (no workspace theme, as in the proxy layout tests)
  // the row keeps its plain priority text; the assignee field is the same.
  it.each(["en", "es"])("keeps the %s plain-layout row's assignee words in its name", (lang) => {
    function PlainRow() {
      const { t } = useLang();
      const inlineEdit = { editableFields: () => new Set(["assignee"]), describe: (_field, value) => (value ? "Maria Santos" : t("tasks.unassigned")), people: [{ id: "p1", fullName: "Maria Santos" }], onChange: vi.fn(), report: null, onUndo: vi.fn() };
      return <ul><TrackerRow task={{ id: "t1", title: TITLE, status: "to_do", priority: "high", assigneeId: "p1", assigneeName: "Maria Santos" }} chapterId="c1" t={t} lang={lang} urgency="undated" onOpenTask={vi.fn()} onCycleStatus={vi.fn()} inlineEdit={inlineEdit} /></ul>;
    }
    const { container } = render(<LanguageProvider lang={lang}><WorkspaceThemeContext.Provider value={null}><PlainRow /></WorkspaceThemeContext.Provider></LanguageProvider>);
    const priority = container.querySelector(".kan-pri");
    expect(priority).not.toHaveAttribute("role");
    expect(priority.querySelector(".visually-hidden").textContent).toBe(lang === "es" ? "Alta" : "High");
    expect(priority.querySelector("[data-fern-priority]")).toBeNull();
    const assignee = container.querySelector(".kan-listrow__assignee .task-inline-cell");
    expect(labelInNameMismatches([assignee])).toEqual([]);
    expect(assignee.querySelector(".kan-av")).toHaveAttribute("data-glyph", "MS");
    expect(assignee.textContent).toBe("Maria Santos");
  });

  it("lets Undo lapse after a few seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    renderList();
    fireEvent.click(cell("Status"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "To do" }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(within(row()).getByRole("button", { name: "Undo" })).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(UNDO_MS + 10); });
    expect(within(row()).queryByRole("button", { name: "Undo" })).toBeNull();
  });
});

describe("which fields a row offers (W13)", () => {
  it("offers the four fields to staff and keeps a several-person assignee as text", () => {
    expect([...inlineEditableFields({ id: "a", assigneeId: "p1" }, { canEdit: true, canAssign: true })]).toEqual(["status", "priority", "due", "assignee"]);
    expect(inlineEditableFields({ id: "a", assigneeIds: ["p1", "p2"] }, { canEdit: true, canAssign: true }).has("assignee")).toBe(false);
    expect(inlineEditableFields({ id: "a" }, { canEdit: false }).size).toBe(0);
    expect(inlineEditableFields({ id: "a", pending: true }, { canEdit: true }).size).toBe(0);
  });
});
