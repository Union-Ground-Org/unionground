import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseList, caseListSearch, readCaseListUrl } from "../src/components/CaseList.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { expectPendingFocus } from "./helpers/busyWriteFocus.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const rows = [
  { id: "case-a", memberName: "Ada Stone", memberInitials: "AS", reference: "C-10", title: "Leave denial", caseType: "Grievance", step: "Step 2", status: "active", deadline: "2026-09-18", deadlineLabel: "Sep 18", stewardName: "Sam Okafor", chapterId: "chapter-a" },
  { id: "case-b", memberName: "Bea Wood", memberInitials: "BW", reference: "C-11", title: "Pay issue", caseType: "Contract", step: "Step 1", status: "resolved", deadline: "", deadlineLabel: "", coordinatorName: "Jordan Park", chapterId: "chapter-b" },
];

function renderList(props = {}, lang = "en") {
  return render(<LanguageProvider lang={lang}><CaseList plane="coordinator" rows={rows} onOpenCase={vi.fn()} {...props} /></LanguageProvider>);
}

afterEach(() => window.history.replaceState({}, "", "/m/coordinator"));

// Found on the walk of the grievance journeys, December 24, 2026: saving a step
// moved the case in the queue, and the open case was rebuilt on its first tab
// without what was typed in it.
it("keeps the open case and what is typed in it when a refresh moves its row", () => {
  const props = { expandedCaseId: "case-a", onOpenCase: vi.fn(), renderDetail: (item) => <textarea aria-label={`Note on ${item.reference}`} /> };
  const list = (next) => <LanguageProvider lang="en"><CaseList plane="coordinator" rows={next} {...props} /></LanguageProvider>;
  const view = render(list(rows));
  const note = screen.getByLabelText("Note on C-10");
  fireEvent.change(note, { target: { value: "Employer met us" } });
  view.rerender(list([{ ...rows[0], id: "case-c", reference: "C-12", deadline: "2026-01-02" }, rows[1], { ...rows[0], step: "Step 3" }]));
  const names = screen.getAllByRole("button", { name: /C-1[012]/ }).map((button) => button.textContent.match(/C-1\d/)[0]);
  expect(names).toEqual(["C-12", "C-10", "C-11"]);
  expect(screen.getByLabelText("Note on C-10")).toBe(note);
  expect(note).toHaveValue("Employer met us");
});

describe("case-list URL state", () => {
  it("drops malformed view definitions while preserving unrelated route parameters", () => {
    expect(caseListSearch(null, "?demo=1")).toBe("demo=1");
    const search = caseListSearch({ filters: [], sorting: [{ id: "unknown" }] }, "?case=case-a&status=active");
    expect(new URLSearchParams(search).get("case")).toBe("case-a");
    expect(readCaseListUrl(`?${search}`).filters.status).toBe("");
    expect(readCaseListUrl("?deadline=invalid&caseSort=unknown:desc").sorting).toEqual([{ id: "deadline", desc: false }]);
  });

  it("round-trips facet filters, sorting, and a deep-linkable saved view", () => {
    const state = {
      filters: { caseType: "Grievance", assignee: "", deadline: "7d", status: "active", chapter: "chapter-a" },
      sorting: [{ id: "member", desc: true }], viewId: "view-1",
    };
    const search = caseListSearch(state);
    expect(readCaseListUrl(`?${search}`)).toEqual(state);
  });

  it("lands a dashboards-lane deep link written with the flat facet names", () => {
    // Lane 5.4 links straight to ?caseType=, ?deadline=overdue|7d, and ?assignee=;
    // the list must read those names as-is and paint only the matching rows,
    // while an unrelated ?case= deep link survives the facet write-back.
    window.history.replaceState({}, "", "/m/coordinator?case=case-a&step=Step%202&caseType=Grievance&deadline=overdue&assignee=Sam%20Okafor");
    const rendered = renderList({ rows: [{ ...rows[0], deadline: "2000-01-01" }, rows[1]] });
    // No step filter here: a link that still names a step does not filter by it.
    expect(screen.queryByLabelText("Step")).toBeNull();
    expect(screen.getByLabelText("Issue type")).toHaveValue("Grievance");
    expect(screen.getByLabelText("Deadline window")).toHaveValue("overdue");
    expect(screen.getByLabelText("Assignee")).toHaveValue("Sam Okafor");
    expect(screen.getByRole("button", { name: /Ada Stone/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Bea Wood/ })).toBeNull();
    // Clearing the facets rewrites the URL without dropping the unrelated
    // ?case= parameter, and the hidden row comes back.
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    const params = new URLSearchParams(window.location.search);
    expect(params.get("caseType")).toBeNull();
    expect(params.get("deadline")).toBeNull();
    expect(params.get("assignee")).toBeNull();
    expect(params.get("case")).toBe("case-a");
    expect(screen.getByRole("button", { name: /Bea Wood/ })).toBeInTheDocument();
    expect(readCaseListUrl("?deadline=7days").filters.deadline).toBe("7d");
    rendered.unmount();
  });

  it("writes filter and column-sort changes into the current URL", async () => {
    renderList();
    fireEvent.change(screen.getByLabelText("Issue type"), { target: { value: "Grievance" } });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("caseType")).toBe("Grievance"));
    fireEvent.click(screen.getByRole("button", { name: /Worker/ }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("caseSort")).toBe("member:asc"));
  });
});

describe("case-list rendering", () => {
  it.each([
    ["en", false, "1 issue shown"],
    ["es", false, "1 asunto mostrado"],
    ["en", true, "1 issue shown from the loaded window"],
    ["es", true, "1 asunto mostrado de la ventana cargada"],
  ])("uses singular wording for a one-case Steward filter (%s, windowed=%s)", (lang, countsWindowed, label) => {
    window.history.replaceState({}, "", "/m/steward/caseload?deadline=7d");
    const dueSoon = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    renderList({ plane: "steward", rows: [{ ...rows[0], deadline: dueSoon }, rows[1]], countsWindowed }, lang);
    expect(screen.getByText(SPOKEN)).toHaveTextContent(label);
    expect(screen.getByRole("button", { name: /Ada Stone/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Bea Wood/ })).not.toBeInTheDocument();
  });

  it.each([
    ["en", "Shown because you opened it. It’s outside your filters."],
    ["es", "Se muestra porque lo abriste. No coincide con tus filtros."],
  ])("explains an opened case outside the filters in %s", (lang, notice) => {
    window.history.replaceState({}, "", "/m/coordinator?status=active");
    const list = (expandedCaseId) => (
      <LanguageProvider lang={lang}>
        <CaseList plane="coordinator" rows={rows} expandedCaseId={expandedCaseId} onOpenCase={vi.fn()} />
      </LanguageProvider>
    );
    const { container, rerender } = render(list(null));
    expect(screen.queryByRole("button", { name: /Bea Wood/ })).toBeNull();

    rerender(list("case-b"));
    const opened = screen.getByRole("button", { name: /Bea Wood/ }).closest("tr");
    const matching = screen.getByRole("button", { name: /Ada Stone/ }).closest("tr");
    expect(within(opened).getByText(notice)).toBeVisible();
    expect(within(matching).queryByText(notice)).toBeNull();
    expect(screen.getByRole("option", { name: "active (1)" }).selected).toBe(true);
    expect(screen.getByText(t(lang, "caseList.results", { count: 2 }))).toBeVisible();
    const announcements = () => [...container.querySelectorAll('[aria-live="polite"]')].filter((region) => region.textContent.includes(notice));
    expect(announcements()).toHaveLength(1);
    const [announcement] = announcements();
    expect(announcement).toHaveTextContent(`C-11. ${notice}`);
    expect(announcement).toHaveAttribute("aria-atomic", "true");
    // #17086: with the count, so that neither takes the other's place.
    expect(announcement).toHaveTextContent(t(lang, "caseList.results", { count: 2 }));
    rerender(list("case-b"));
    expect(announcements()).toEqual([announcement]);

    rerender(list("case-a"));
    expect(screen.queryByText(notice)).toBeNull();
    expect(announcements()).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Bea Wood/ })).toBeNull();
  });

  it.each(["en", "es"])("localizes canonical steward labels in %s without changing filter values", (lang) => {
    const types = ["Discipline", "Scheduling", "Telework", "Safety", "Pay", "Other", "Tamarack custom"];
    const labels = lang === "es" ? ["Disciplina", "Horarios", "Teletrabajo", "Seguridad", "Salario", "Otro", "Tamarack custom"] : types;
    const translate = (key, vars) => t(lang, key, vars);
    const { container } = render(<LanguageProvider lang={lang}><CaseList plane="steward" rows={types.map((caseType, i) => ({ ...rows[0], id: String(i), caseType }))} onOpenCase={vi.fn()} /></LanguageProvider>);
    labels.forEach((label, i) => {
      expect(container.querySelector(`option[value="${types[i]}"]`)).toHaveTextContent(`${label} (1)`);
      expect(screen.getByText(label, { selector: "small" })).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(translate("caseList.filterCaseType")), { target: { value: "Scheduling" } });
    expect(new URLSearchParams(location.search).get("caseType")).toBe("Scheduling");
    expect(screen.getByText(labels[1], { selector: "small" })).toBeInTheDocument();
  });
  it.each(["default", "empty", "error"])("exposes the saved-view %s outcome only after the deferred read settles", async (outcome) => {
    let resolve, reject;
    const pending = new Promise((yes, no) => { resolve = yes; reject = no; });
    const api = { listSavedViews: vi.fn(() => pending), saveSavedView: vi.fn(), deleteSavedView: vi.fn() };
    const rendered = renderList({ savedViewsApi: api });
    const views = rendered.container.querySelector('.case-list__views');
    expect(views).toHaveAttribute('data-load-state', 'loading');
    expect(views).not.toHaveAttribute('aria-busy');
    if (outcome === 'error') reject(new Error('read failed'));
    else resolve(outcome === 'empty' ? [] : [{ id: 'default', name: 'Active', isDefault: true, definition: { filters: { ...readCaseListUrl('').filters, status: 'active' }, sorting: [] } }]);
    await waitFor(() => expect(views).toHaveAttribute('data-load-state', outcome === 'error' ? 'error' : 'ready'));
    expect(views).not.toHaveAttribute('aria-busy');
    if (outcome === 'default') {
      expect(screen.getByLabelText('Saved views')).toHaveValue('default');
      expect(screen.queryByRole('button', { name: /Bea Wood/ })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
      expect(screen.getByLabelText('Saved views')).toHaveValue('');
      expect(screen.getByRole('button', { name: /Bea Wood/ })).toBeInTheDocument();
    }
    rendered.unmount();
  });

  it.each(["coordinator", "steward"])("renders a keyboard-operable %s case list", (plane) => {
    const onOpenCase = vi.fn();
    render(<LanguageProvider lang="es"><CaseList plane={plane} rows={rows} onOpenCase={onOpenCase} /></LanguageProvider>);
    const first = screen.getByRole("button", { name: /Ada Stone/ });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    const second = screen.getByRole("button", { name: /Bea Wood/ });
    expect(second).toHaveFocus();
    // Enter/Space activation is native button behavior once focus lands; the
    // list itself owns the arrow/Home/End roving above.
    fireEvent.click(second);
    expect(onOpenCase).toHaveBeenCalledWith(rows[1], false);
  });

  it("applies the definition of a view deep-linked by id", async () => {
    const api = {
      listSavedViews: vi.fn().mockResolvedValue([{ id: "view-9", name: "Open only", isDefault: false, definition: { filters: { ...readCaseListUrl("").filters, status: "active" }, sorting: [{ id: "member", desc: false }] } }]),
      saveSavedView: vi.fn(), deleteSavedView: vi.fn(),
    };
    window.history.replaceState({}, "", "/m/coordinator?caseView=view-9");
    renderList({ savedViewsApi: api });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("status")).toBe("active"));
    expect(screen.queryByRole("button", { name: /Bea Wood/ })).toBeNull();
    window.history.replaceState({}, "", "/m/coordinator");
  });

  it("loads and applies a saved view through the private API adapter", async () => {
    const api = {
      listSavedViews: vi.fn().mockResolvedValue([{ id: "view-1", name: "Urgent", isDefault: false, definition: { filters: { ...readCaseListUrl("").filters, status: "active" }, sorting: [{ id: "member", desc: false }] } }]),
      saveSavedView: vi.fn(), deleteSavedView: vi.fn(),
    };
    renderList({ savedViewsApi: api });
    const select = await screen.findByRole("combobox", { name: "Saved views" });
    fireEvent.change(select, { target: { value: "view-1" } });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("caseView")).toBe("view-1"));
    expect(screen.queryByRole("button", { name: /Bea Wood/ })).toBeNull();
  });
});

describe("case-list saved view actions", () => {
  const refused = Object.assign(new Error("refused"), { code: "42501" });
  it("keeps row identity through saving and archiving a private filtered view", async () => {
    const saved = { id: "mine", name: "My active issues", isDefault: true, definition: { filters: { status: "active" }, sorting: [] } };
    const api = { listSavedViews: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([saved]).mockResolvedValueOnce([]), saveSavedView: vi.fn().mockResolvedValue(saved), deleteSavedView: vi.fn().mockResolvedValue(null) };
    renderList({ savedViewsApi: api });
    await waitFor(() => expect(document.querySelector(".case-list__views")).toHaveAttribute("data-load-state", "ready"));
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "active" } });
    fireEvent.change(screen.getByLabelText("New view name"), { target: { value: "  My active issues  " } });
    fireEvent.click(screen.getByLabelText("Use as default"));
    fireEvent.click(screen.getByRole("button", { name: "Save view" }));
    await waitFor(() => expect(screen.getByLabelText("Saved views")).toHaveValue("mine"));
    expect(api.saveSavedView).toHaveBeenCalledWith(expect.objectContaining({ name: "My active issues", isDefault: true, definition: expect.objectContaining({ filters: expect.objectContaining({ status: "active" }) }) }));
    expect(screen.getByLabelText("New view name")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Ada Stone C-10 — Leave denial" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Archive view" }));
    expect(api.deleteSavedView).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm archive" }));
    await waitFor(() => expect(screen.getByLabelText("Saved views")).toHaveValue(""));
    expect(api.deleteSavedView).toHaveBeenCalledWith("mine");
    expect(screen.getByLabelText("Status")).toHaveValue("active");
    expect(screen.queryByRole("button", { name: /Bea Wood/ })).toBeNull();
  });

  it.each([["en", "coordinator"], ["es", "steward"]])("restores archived views without applying them in %s", async (lang, plane) => {
    const view = { id: "mine", name: "My issues", definition: { filters: {}, sorting: [] } };
    const api = {
      listSavedViews: vi.fn().mockResolvedValueOnce([view]).mockResolvedValueOnce([]).mockResolvedValueOnce([view]),
      saveSavedView: vi.fn(), deleteSavedView: vi.fn().mockResolvedValue(null),
      listArchivedSavedViews: vi.fn().mockResolvedValue([{ id: view.id, name: view.name }]),
      restoreSavedView: vi.fn().mockResolvedValue(null),
    };
    render(<LanguageProvider lang={lang}><CaseList plane={plane} rows={rows} onOpenCase={vi.fn()} savedViewsApi={api} /></LanguageProvider>);
    await screen.findByRole("option", { name: view.name });
    const select = screen.getByLabelText(t(lang, "caseList.savedViews"));
    fireEvent.change(select, { target: { value: view.id } });
    const press = (key) => fireEvent.click(screen.getByRole("button", { name: t(lang, key) }));
    press("caseList.archiveView");
    press("caseList.cancelViewArchive");
    expect(api.deleteSavedView).not.toHaveBeenCalled();
    press("caseList.archiveView");
    press("caseList.confirmArchiveView");
    await screen.findByText(t(lang, "caseList.viewArchived"));
    expect(screen.queryByRole("option", { name: view.name })).toBeNull();
    const status = screen.getByLabelText(t(lang, "caseList.status"));
    fireEvent.change(status, { target: { value: "active" } });
    expect(api.listArchivedSavedViews).not.toHaveBeenCalled();
    press("caseList.archivedViews");
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "caseList.restoreView", { name: view.name }) }));
    await screen.findByText(t(lang, "caseList.viewRestored"));
    expect(api.listArchivedSavedViews).toHaveBeenCalledWith(plane);
    expect(api.restoreSavedView).toHaveBeenCalledWith(view.id);
    expect(screen.getByRole("option", { name: view.name })).toBeInTheDocument();
    expect(select).toHaveValue("");
    expect(status).toHaveValue("active");
  });

  it("offers a retry for a failed archive read without showing a false empty list", async () => {
    const api = {
      listSavedViews: vi.fn().mockResolvedValue([]), saveSavedView: vi.fn(), deleteSavedView: vi.fn(),
      listArchivedSavedViews: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([]),
      restoreSavedView: vi.fn(),
    };
    const { container } = renderList({ savedViewsApi: api });
    await waitFor(() => expect(container.querySelector(".case-list__views")).toHaveAttribute("data-load-state", "ready"));
    fireEvent.click(screen.getByRole("button", { name: "Archived views" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Archived views couldn’t be loaded.");
    expect(screen.queryByText("No archived views.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No archived views.")).toBeInTheDocument();
    expect(api.restoreSavedView).not.toHaveBeenCalled();
  });

// Record 8435: "Use as default" was natively disabled
  // while the view saved, so a keyboard user on it lost focus to the page.
  it.each(["en", "es"])("keeps focus on Use as default while the view saves in %s", async (lang) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const saved = { id: "mine", name: "My issues", isDefault: false, definition: { filters: {}, sorting: [] } };
    const api = { listSavedViews: vi.fn().mockResolvedValue([]), saveSavedView: vi.fn(async () => { await held; return saved; }), deleteSavedView: vi.fn() };
    renderList({ savedViewsApi: api }, lang);
    await waitFor(() => expect(document.querySelector(".case-list__views")).toHaveAttribute("data-load-state", "ready"));
    fireEvent.change(screen.getByLabelText(t(lang, "caseList.viewName")), { target: { value: "My issues" } });
    const save = screen.getByRole("button", { name: t(lang, "caseList.saveView") });
    fireEvent.click(save);
    await waitFor(() => expect(api.saveSavedView).toHaveBeenCalledTimes(1));
    const makeDefault = screen.getByLabelText(t(lang, "caseList.makeDefault"));
    expect(makeDefault).toHaveAttribute("aria-busy", "true");
    await expectPendingFocus(makeDefault);
    await act(async () => { fireEvent.click(makeDefault); });
    expect(makeDefault).not.toBeChecked();
    fireEvent.click(save);
    expect(api.saveSavedView).toHaveBeenCalledTimes(1);
    await act(async () => { release(); });
  });

  it("retains a named view draft when saving fails so it can be retried", async () => {
    const api = { listSavedViews: vi.fn().mockResolvedValue([]), saveSavedView: vi.fn().mockRejectedValue(refused), deleteSavedView: vi.fn() };
    renderList({ savedViewsApi: api });
    await waitFor(() => expect(document.querySelector(".case-list__views")).toHaveAttribute("data-load-state", "ready"));
    fireEvent.change(screen.getByLabelText("New view name"), { target: { value: "My issues" } });
    fireEvent.click(screen.getByRole("button", { name: "Save view" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That view couldn’t be saved.");
    expect(screen.getByLabelText("New view name")).toHaveValue("My issues");
    expect(screen.getByRole("button", { name: "Save view" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Ada Stone C-10 — Leave denial" })).toBeInTheDocument();
  });

  it("announces an inline save failure without a Steward page notice", async () => {
    const api = { listSavedViews: vi.fn().mockResolvedValue([]), saveSavedView: vi.fn().mockRejectedValue(refused), deleteSavedView: vi.fn() };
    const { container } = renderList({ plane: "steward", savedViewsApi: api });
    const controls = within(container.querySelector(".case-list__views"));
    await waitFor(() => expect(container.querySelector(".case-list__views")).toHaveAttribute("data-load-state", "ready"));
    fireEvent.change(controls.getByLabelText("New view name"), { target: { value: "My issues" } });
    fireEvent.click(controls.getByLabelText("Use as default"));
    fireEvent.click(controls.getByRole("button", { name: "Save view" }));
    expect(await controls.findByRole("alert")).toHaveTextContent("That view couldn’t be saved.");
    expect(controls.getByLabelText("New view name")).toHaveValue("My issues");
    expect(controls.getByLabelText("Use as default")).toBeChecked();
    expect(controls.getByRole("button", { name: "Save view" })).toBeEnabled();
  });

  it("announces a refused archive and keeps the selected saved view in Spanish", async () => {
    const saved = { id: "mine", name: "Vista de prueba", definition: { filters: {}, sorting: [] } };
    const api = { listSavedViews: vi.fn().mockResolvedValue([saved]), saveSavedView: vi.fn(), deleteSavedView: vi.fn().mockRejectedValue(refused) };
    render(<LanguageProvider lang="es"><CaseList plane="steward" rows={rows} onOpenCase={vi.fn()} savedViewsApi={api} /></LanguageProvider>);
    await screen.findByRole("option", { name: saved.name });
    const select = screen.getByLabelText(t("es", "caseList.savedViews"));
    fireEvent.change(select, { target: { value: "mine" } });
    fireEvent.click(screen.getByRole("button", { name: t("es", "caseList.archiveView") }));
    fireEvent.click(screen.getByRole("button", { name: t("es", "caseList.confirmArchiveView") }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo archivar esa vista.");
    expect(select).toHaveValue("mine");
  });

  it.each(["save", "archive"])("offers a read-only refresh after an unconfirmed %s", async (action) => {
    const deleting = action === "archive";
    const saved = { id: "mine", name: "My issues", definition: { filters: {}, sorting: [] } };
    const api = {
      listSavedViews: vi.fn().mockResolvedValueOnce(deleting ? [saved] : []).mockResolvedValueOnce(deleting ? [] : [saved]),
      saveSavedView: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
      deleteSavedView: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    };
    const { container } = renderList({ plane: "steward", savedViewsApi: api });
    const select = screen.getByLabelText("Saved views");
    const name = screen.getByLabelText("New view name");
    await waitFor(() => expect(container.querySelector(".case-list__views")).toHaveAttribute("data-load-state", "ready"));
    if (deleting) fireEvent.change(select, { target: { value: "mine" } });
    fireEvent.change(name, { target: { value: "My issues" } });
    const button = screen.getByRole("button", { name: deleting ? "Archive view" : "Save view" });
    fireEvent.click(button);
    if (deleting) fireEvent.click(screen.getByRole("button", { name: "Confirm archive" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      `We couldn't confirm whether the view was ${deleting ? "archived" : "saved"}. Refresh saved views before trying again.`,
    );
    expect(name).toHaveValue("My issues");
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Refresh saved views" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(deleting ? api.deleteSavedView : api.saveSavedView).toHaveBeenCalledOnce();
    expect(api.listSavedViews).toHaveBeenCalledTimes(2);
    if (deleting) expect(screen.queryByRole("option", { name: "My issues" })).toBeNull();
    else expect(screen.getByRole("option", { name: "My issues" })).toBeInTheDocument();
  });

  it("offers a retry when the saved views fail to load", async () => {
    const saved = { id: "mine", name: "Recovered view", definition: { filters: {}, sorting: [] } };
    const api = { listSavedViews: vi.fn().mockRejectedValueOnce(new Error("unavailable")).mockResolvedValueOnce([saved]), saveSavedView: vi.fn(), deleteSavedView: vi.fn() };
    renderList({ plane: "steward", savedViewsApi: api });
    expect(await screen.findByRole("alert")).toHaveTextContent("Saved views couldn’t be loaded.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("option", { name: saved.name })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["en", "Saved views couldn’t be loaded."],
    ["es", "No se pudieron cargar las vistas guardadas."],
  ])("puts the Coordinator's failed saved-view read beside the controls (%s)", async (lang, message) => {
    const onNotice = vi.fn();
    const api = { listSavedViews: vi.fn().mockRejectedValue(new Error("offline")), saveSavedView: vi.fn(), deleteSavedView: vi.fn() };
    const { container } = renderList({ savedViewsApi: api, onNotice }, lang);
    const controls = within(container.querySelector(".case-list__views"));
    expect(await controls.findByRole("alert")).toHaveTextContent(message);
    expect(controls.getByRole("button", { name: t(lang, "app.tryAgain") })).toBeEnabled();
    expect(onNotice).not.toHaveBeenCalled();
  });

  it.each(["save", "archive"])("retries only the read when a confirmed %s is followed by a read failure", async (action) => {
    const saved = { id: "mine", name: "My issues", definition: { filters: {}, sorting: [] } };
    const deleting = action === "archive";
    const api = {
      listSavedViews: vi.fn().mockResolvedValueOnce(deleting ? [saved] : [])
        .mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(deleting ? [] : [saved]),
      saveSavedView: vi.fn().mockResolvedValue(saved),
      deleteSavedView: vi.fn().mockResolvedValue(null),
    };
    const { container } = renderList({ plane: "steward", savedViewsApi: api });
    await waitFor(() => expect(container.querySelector(".case-list__views")).toHaveAttribute("data-load-state", "ready"));
    const select = screen.getByLabelText("Saved views");
    const name = screen.getByLabelText("New view name");
    if (deleting) fireEvent.change(select, { target: { value: "mine" } });
    else fireEvent.change(name, { target: { value: "My issues" } });
    fireEvent.click(screen.getByRole("button", { name: deleting ? "Archive view" : "Save view" }));
    if (deleting) fireEvent.click(screen.getByRole("button", { name: "Confirm archive" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Saved views couldn’t be loaded.");
    expect(name).toHaveValue("");
    expect(select).toHaveValue(deleting ? "" : "mine");
    if (deleting) expect(screen.queryByRole("option", { name: "My issues" })).toBeNull();
    else expect(screen.getByRole("option", { name: "My issues" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(deleting ? api.deleteSavedView : api.saveSavedView).toHaveBeenCalledOnce();
    expect(select).toHaveValue(deleting ? "" : "mine");
  });

  it("resets the saved-view scope on a plane change with the same adapter", async () => {
    let finishOldWrite, finishNewRead;
    const oldView = { id: "old", name: "Steward view", definition: { filters: {}, sorting: [] } };
    const api = {
      listSavedViews: vi.fn((plane) => plane === "steward"
        ? Promise.resolve([oldView]) : new Promise((resolve) => { finishNewRead = resolve; })),
      saveSavedView: vi.fn(() => new Promise((resolve) => { finishOldWrite = resolve; })),
      deleteSavedView: vi.fn(),
    };
    const view = (plane) => <LanguageProvider lang="en"><CaseList plane={plane} rows={rows} onOpenCase={vi.fn()} savedViewsApi={api} /></LanguageProvider>;
    const { rerender } = render(view("steward"));
    await screen.findByRole("option", { name: oldView.name });
    fireEvent.change(screen.getByLabelText("New view name"), { target: { value: "Old draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Save view" }));
    rerender(view("coordinator"));
    expect(screen.queryByRole("option", { name: oldView.name })).toBeNull();
    expect(screen.getByLabelText("New view name")).toHaveValue("");
    await act(async () => finishOldWrite(oldView));
    expect(api.listSavedViews.mock.calls).toEqual([["steward"], ["coordinator"]]);
    await act(async () => finishNewRead([]));
    expect(screen.getByLabelText("Saved views")).toHaveValue("");
  });

  it("clears a failed read when the saved-views adapter changes", async () => {
    const oldApi = { listSavedViews: vi.fn().mockRejectedValue(new Error("offline")), saveSavedView: vi.fn(), deleteSavedView: vi.fn() };
    let finish;
    const newApi = { ...oldApi, listSavedViews: vi.fn(() => new Promise((resolve) => { finish = resolve; })) };
    const view = (api) => <LanguageProvider lang="en"><CaseList plane="steward" rows={rows} onOpenCase={vi.fn()} savedViewsApi={api} /></LanguageProvider>;
    const { rerender } = render(view(oldApi));
    await screen.findByRole("alert");
    rerender(view(newApi));
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => finish([]));
  });

  it("does not refresh or apply a saved view after its desk has unmounted", async () => {
    let finish;
    const api = { listSavedViews: vi.fn().mockResolvedValue([]), saveSavedView: vi.fn(() => new Promise((resolve) => { finish = resolve; })), deleteSavedView: vi.fn() };
    const { container, unmount } = renderList({ plane: "steward", savedViewsApi: api });
    await waitFor(() => expect(container.querySelector(".case-list__views")).toHaveAttribute("data-load-state", "ready"));
    fireEvent.change(screen.getByLabelText("New view name"), { target: { value: "Old desk" } });
    fireEvent.click(screen.getByRole("button", { name: "Save view" }));
    unmount();
    await act(async () => { finish({ id: "old", name: "Old desk" }); });
    expect(api.listSavedViews).toHaveBeenCalledOnce();
  });
});

describe("case-list row identity", () => {
  it.each(["en", "es"])("keeps the visible member and reference together in the %s opener name", (lang) => {
    const item = { ...rows[0], memberName: "María O’Neill-Santos", memberInitials: "MO", title: "Leave denial" };
    const onOpenCase = vi.fn();
    const rendered = render(<LanguageProvider lang={lang}><CaseList plane="steward" rows={[item]} onOpenCase={onOpenCase} /></LanguageProvider>);
    const opener = screen.getByRole("button", { name: /^María O’Neill-Santos C-10/ });
    expect(opener).toHaveAccessibleName("María O’Neill-Santos C-10 — Leave denial");
    expect(opener).toHaveTextContent("María O’Neill-Santos");
    expect(opener).toHaveTextContent("María O’Neill-Santos C-10");
    expect(opener.querySelector(".case-list__av")).toHaveAttribute("aria-hidden", "true");
    expect(opener.querySelector(".case-list__av")).toHaveAttribute("data-initials", "MO");
    fireEvent.click(opener);
    expect(onOpenCase).toHaveBeenCalledWith(item, false);
    rendered.unmount();
  });

  it("paints the initials avatar and the urgency reason the plane computes", () => {
    const rendered = renderList({ urgencyOf: (row) => (row.id === "case-a" ? { tone: "danger", label: "Overdue" } : null) });
    expect(rendered.container.querySelector(".case-list__av")).toHaveAttribute("data-initials", "AS");
    expect(rendered.container.querySelectorAll(".case-list__av")).toHaveLength(2);
    const chips = rendered.container.querySelectorAll(".gq-reason");
    expect(chips).toHaveLength(1);
    expect(chips[0].className).toContain("gq-reason--danger");
    expect(chips[0].textContent).toBe("Overdue");
    rendered.unmount();
  });
});

describe("case-list assignee facet", () => {
  // Lane 5.4 deep-links ?assignee=<id>. Keying on the display name collapses
  // two people who share one, so the facet keys on the id the loader exposes
  // and shows the name.
  it("keys the facet on the assignee user id and labels the option with the name", () => {
    const shared = [
      { ...rows[0], id: "case-c", memberName: "Cy Reed", assigneeId: "user-1", assigneeName: "J. Rivera" },
      { ...rows[1], id: "case-d", memberName: "Dee Lang", status: "active", assigneeId: "user-2", assigneeName: "J. Rivera" },
    ].map(({ stewardName: _unsaid, ...row }) => row);
    window.history.replaceState({}, "", "/m/coordinator?assignee=user-1");
    const rendered = renderList({ rows: shared });
    const facet = screen.getByLabelText("Assignee");
    expect(facet).toHaveValue("user-1");
    expect([...facet.options].map((option) => `${option.value}=${option.textContent}`)).toEqual([
      "=All", "user-1=J. Rivera (1)", "user-2=J. Rivera (1)",
    ]);
    expect(screen.getByRole("button", { name: /Cy Reed/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Dee Lang/ })).toBeNull();
    fireEvent.change(facet, { target: { value: "user-2" } });
    expect(new URLSearchParams(window.location.search).get("assignee")).toBe("user-2");
    rendered.unmount();
  });

  // The case dashboards count a case once for its Steward and once for its
  // Grievance coordinator, and link here with the role beside the id.
  describe("for a desk that says who the committee member and the coordinator are", () => {
    const uuid = (digit) => `0000000${digit}-0000-4000-8000-000000000000`;
    const person = (id, name) => ({ id, name });
    const held = (id, memberName, steward, coordinator) => ({
      ...rows[0], id, memberName, reference: `C-${id}`,
      stewardUserId: steward?.id ?? "", stewardName: steward?.name ?? "",
      coordinatorUserId: coordinator?.id ?? "", coordinatorName: coordinator?.name ?? "",
      assigneeId: steward?.id || coordinator?.id || "", assigneeName: steward?.name || coordinator?.name || "",
    });
    const patrick = person(uuid(1), "Patrick Scanlon");
    const rosa = person(uuid(2), "Rosa Quintero");
    const desk = [
      held("1", "Ana Bell", rosa, patrick),
      held("2", "Ben Cole", patrick, rosa),
      held("3", "Cam Diaz", null, patrick),
      held("4", "Dee Ellis", null, null),
    ];
    const open = (query, props = {}, lang = "en") => {
      window.history.replaceState({}, "", `/m/coordinator/cases/queue?${query}`);
      return renderList({ rows: desk, ...props }, lang);
    };
    const members = () => [...document.querySelectorAll(".gq-name")].map((node) => node.textContent).sort();

    it.each([
      ["a coordinator's issues", `assignee=${uuid(1)}&role=coordinator`, ["Ana Bell", "Cam Diaz"], "Patrick Scanlon (2)"],
      ["a Steward's issues", `assignee=${uuid(1)}&role=steward`, ["Ben Cole"], "Patrick Scanlon (1)"],
      ["the cases nobody holds", "assignee=none&role=unassigned", ["Dee Ellis"], "No committee member or campaign lead (1)"],
      ["a saved view that names a person without a role", `assignee=${uuid(1)}`, ["Ben Cole", "Cam Diaz"], "Patrick Scanlon (2)"],
    ])("opens %s from their link, named and counted", (_name, query, expected, label) => {
      open(query);
      expect(members()).toEqual(expected);
      expect(screen.getByLabelText("Assignee").selectedOptions[0]).toHaveTextContent(label);
      expect(screen.getByText(`${expected.length} ${expected.length === 1 ? "issue" : "issues"} shown`)).toBeVisible();
    });

    it("offers the cases without a Steward and lists people under their role", () => {
      open("");
      const facet = screen.getByLabelText("Assignee");
      expect([...facet.querySelectorAll("optgroup")].map((group) => [group.label, ...[...group.children].map((option) => option.textContent)])).toEqual([
        ["Committee", "Patrick Scanlon (1)", "Rosa Quintero (1)"],
        ["Campaign lead", "Patrick Scanlon (2)", "Rosa Quintero (1)"],
      ]);
      fireEvent.change(facet, { target: { value: within(facet).getByRole("option", { name: "No committee member (2)" }).value } });
      expect(members()).toEqual(["Cam Diaz", "Dee Ellis"]);
    });

    it("writes one address for the choice and drops the link's role", () => {
      open(`assignee=${uuid(1)}&role=coordinator&case=case-9`);
      fireEvent.change(screen.getByLabelText("Issue type"), { target: { value: "Grievance" } });
      const params = new URLSearchParams(window.location.search);
      expect(params.get("assignee")).toBe(`coordinator:${uuid(1)}`);
      expect(params.get("role")).toBeNull();
      expect(params.get("case")).toBe("case-9");
      expect(members()).toEqual(["Ana Bell", "Cam Diaz"]);
    });

    it.each([["en", "Someone with no issue in this list (0)"], ["es", "Alguien sin asuntos en esta lista (0)"]])("never shows an id for a person with no case here in %s", (lang, label) => {
      open(`assignee=${uuid(9)}&role=steward`, {}, lang);
      const facet = document.querySelector("#case-list-facet-assignee");
      expect(facet.selectedOptions[0]).toHaveTextContent(label);
      expect(facet).not.toHaveTextContent(uuid(9));
    });

    it.each([["en", "Assignee name unavailable (1)"], ["es", "Nombre de la persona asignada no disponible (1)"]])("says that a holder's name is missing, not that they have no case, in %s", (lang, label) => {
      open(`assignee=${uuid(3)}&role=steward`, { rows: [held("5", "Eve Ford", person(uuid(3), ""), rosa)] }, lang);
      expect(document.querySelector("#case-list-facet-assignee").selectedOptions[0]).toHaveTextContent(label);
      expect(members()).toEqual(["Eve Ford"]);
    });

    it.each([["en", "Committee member", "No committee member"], ["es", "Miembro del comité", "Sin miembro del comité"]])("shows each case's Steward in a column of its own in %s", (lang, heading, nobody) => {
      open("caseSort=member:asc", {}, lang);
      const column = screen.getByRole("columnheader", { name: heading });
      // A saved view cannot name this sort, so the heading offers none.
      expect(within(column).queryByRole("button")).toBeNull();
      expect(column).not.toHaveAttribute("aria-sort");
      expect([...document.querySelectorAll('td[data-column="steward"]')].map((cell) => [cell.dataset.label, cell.textContent])).toEqual([
        [heading, "Rosa Quintero"], [heading, "Patrick Scanlon"], [heading, nobody], [heading, nobody],
      ]);
    });
  });

  it("falls back to the display name when the loader exposes no id", () => {
    window.history.replaceState({}, "", "/m/coordinator?assignee=Sam%20Okafor");
    const rendered = renderList();
    expect(screen.getByLabelText("Assignee")).toHaveValue("Sam Okafor");
    rendered.unmount();
  });

  // The steward desk's window is exactly the reader's own cases and the only
  // name on the row is the case's COORDINATOR. The facet hides rather than
  // offer a filter named after the wrong person.
  it("hides the facet on a plane whose rows carry no assignee", () => {
    const deskRows = [{ id: "case-s", memberName: "Ada Stone", memberInitials: "AS", reference: "C-20", title: "Leave denial", caseType: "Grievance", step: "Step 1", status: "active", deadline: "", coordinatorName: "Jordan Park", chapterId: "chapter-a" }];
    const rendered = render(<LanguageProvider lang="en"><CaseList plane="steward" rows={deskRows} onOpenCase={vi.fn()} /></LanguageProvider>);
    expect(screen.queryByLabelText("Assignee")).toBeNull();
    expect(screen.queryByText(/Jordan Park/)).toBeNull();
    expect(screen.getByLabelText("Issue type")).toBeInTheDocument();
    rendered.unmount();
  });
});

describe("case-list count honesty", () => {
  // Facets and counts run over the rows the plane has loaded. Lane 5.4 links
  // dashboards straight at these filters, so a windowed count says so.
  it("labels the counts as a loaded window when the plane has not loaded everything", () => {
    const rendered = renderList({ countsWindowed: true });
    expect(screen.getByText(SPOKEN)).toHaveTextContent("2 issues shown from the loaded window");
    const note = screen.getByText(/Filter counts describe the 2 issues loaded here/);
    expect(screen.getByRole("group", { name: "Issue list filters" })).toHaveAttribute("aria-describedby", note.id);
    rendered.unmount();
  });

  it("keeps the plain count when the loaded rows are the whole set", () => {
    const rendered = renderList();
    expect(screen.getByText(SPOKEN)).toHaveTextContent("2 issues shown");
    expect(screen.queryByText(/Filter counts describe/)).toBeNull();
    rendered.unmount();
  });
});

describe("case-list loaded-window facet count labels", () => {
  const stewardRows = [
    { id: "case-a", memberName: "Ada Stone", memberInitials: "AS", reference: "C-10", title: "Leave denial", caseType: "Grievance", step: "Step 2", status: "active", deadline: "2026-09-18", deadlineLabel: "Sep 18", chapterId: "chapter-a", chapterName: "Harbor campaign" },
    { id: "case-b", memberName: "Bea Wood", memberInitials: "BW", reference: "C-11", title: "Pay issue", caseType: "Contract", step: "Step 1", status: "resolved", deadline: "", deadlineLabel: "", chapterId: "chapter-b", chapterName: "Dock campaign" },
  ];

  function optionLabels(name) {
    return [...screen.getByLabelText(name).options].map((option) => option.textContent);
  }

  function renderPlane(plane, props = {}) {
    const planeRows = plane === "steward" ? stewardRows : rows;
    return render(<LanguageProvider lang="en"><CaseList plane={plane} rows={planeRows} onOpenCase={vi.fn()} {...props} /></LanguageProvider>);
  }

  it.each(["coordinator", "steward"])("qualifies every counted %s facet option and the results line while the plane is windowed", (plane) => {
    const rendered = renderPlane(plane, { countsWindowed: true });
    expect(screen.getByText(SPOKEN)).toHaveTextContent("2 issues shown from the loaded window");
    expect(optionLabels("Issue type")).toEqual(["All", "Contract (1 in the loaded window)", "Issue (1 in the loaded window)"]);
    expect(optionLabels("Status")).toEqual(["All", "active (1 in the loaded window)", "resolved (1 in the loaded window)"]);
    // The qualifier is the option's ACCESSIBLE NAME, not a visual marker: an
    // option inside a native select carries no tooltip and no description, so
    // whatever a screen reader announces is the label itself.
    expect(within(screen.getByLabelText("Issue type")).getByRole("option", { name: "Issue (1 in the loaded window)" })).toBeInTheDocument();
    expect(screen.getByText(/Filter counts describe the 2 issues loaded here/)).toHaveTextContent(/issue dashboards/);
    // On the gap-2 tree the case dashboards (5.4, #2109) ARE registered: the
    // coordinator's routed tab exists, so its list links there; the steward
    // tiles mount inside this same caseload page and the steward keeps the
    // pending copy until its own binding lands (recorded on the record).
    if (plane === "coordinator") {
      expect(screen.getByRole("link", { name: "Open the issue dashboards" })).toHaveAttribute("href", expect.stringContaining("/m/coordinator/cases/dashboards"));
      expect(screen.queryByText(/not on this build yet/)).toBeNull();
    } else {
      expect(screen.queryByRole("link", { name: "Open the issue dashboards" })).toBeNull();
      expect(screen.getByText(/not on this build yet/)).toBeInTheDocument();
    }
    rendered.unmount();
  });

  it.each(["coordinator", "steward"])("keeps %s facet option labels clean when every row is loaded", (plane) => {
    const rendered = renderPlane(plane);
    expect(screen.getByText(SPOKEN)).toHaveTextContent("2 issues shown");
    expect(optionLabels("Issue type")).toEqual(["All", "Contract (1)", "Issue (1)"]);
    expect(screen.queryByText(/loaded window/)).toBeNull();
    expect(screen.queryByText(/issue dashboards/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Open the issue dashboards" })).toBeNull();
    rendered.unmount();
  });

  it("keeps the window qualifier on the first paint of a facet deep link", () => {
    window.history.replaceState({}, "", "/m/coordinator?caseType=Grievance");
    const rendered = renderList({ countsWindowed: true });
    expect(screen.getByLabelText("Issue type")).toHaveValue("Grievance");
    expect(optionLabels("Issue type")).toEqual(["All", "Contract (1 in the loaded window)", "Issue (1 in the loaded window)"]);
    expect(screen.getByText(SPOKEN)).toHaveTextContent("1 issue shown from the loaded window");
    rendered.unmount();
  });

  it("keeps the window qualifier after a saved view reproduces the filters", async () => {
    const api = {
      listSavedViews: vi.fn().mockResolvedValue([{
        id: "view-window",
        name: "Open only",
        isDefault: false,
        definition: { filters: { ...readCaseListUrl("").filters, status: "active" }, sorting: [{ id: "member", desc: false }] },
      }]),
      saveSavedView: vi.fn(),
      deleteSavedView: vi.fn(),
    };
    window.history.replaceState({}, "", "/m/coordinator?caseView=view-window");
    const rendered = renderList({ countsWindowed: true, savedViewsApi: api });
    expect(optionLabels("Issue type")).toEqual(["All", "Contract (1 in the loaded window)", "Issue (1 in the loaded window)"]);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("status")).toBe("active"));
    expect(screen.getByRole("combobox", { name: "Saved views" })).toHaveAttribute("aria-describedby", "case-list-counts-coordinator");
    expect(optionLabels("Status")).toEqual(["All", "active (1 in the loaded window)", "resolved (1 in the loaded window)"]);
    expect(optionLabels("Issue type")).toEqual(["All", "Issue (1 in the loaded window)"]);
    expect(screen.getByText(SPOKEN)).toHaveTextContent("1 issue shown from the loaded window");
    // The caveat and the coordinator's link both name the dashboards.
    expect(screen.getAllByText(/issue dashboards/).length).toBeGreaterThan(0);
    rendered.unmount();
  });

  it("qualifies windowed option labels in Spanish", () => {
    const rendered = render(<LanguageProvider lang="es"><CaseList plane="coordinator" rows={rows} onOpenCase={vi.fn()} countsWindowed /></LanguageProvider>);
    expect(screen.getByText(SPOKEN)).toHaveTextContent("2 asuntos mostrados de la ventana cargada");
    expect(optionLabels("Tipo de asunto")).toEqual(["Todos", "Contract (1 en la ventana cargada)", "Asunto (1 en la ventana cargada)"]);
    expect(screen.getAllByText(/paneles de asuntos/).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Abrir los paneles de asuntos" })).toBeInTheDocument();
    rendered.unmount();
  });
});
