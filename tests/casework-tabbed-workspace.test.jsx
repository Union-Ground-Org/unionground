import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseworkOperationsPanel } from "../src/components/CaseworkOperationsPanel.jsx";
import { unsavedFields } from "../src/components/CaseworkWriteDisclosure.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { endFormDraftSession } from "../src/lib/formDraftSessions.js";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { catalogue } from "../src/lib/i18n.js";
import { caseworkStrings as english } from "../src/lib/i18n/locales/en/casework.js";
import { caseworkStrings as spanish } from "../src/lib/i18n/locales/es/casework.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

// Phase 2.1 of the grievance upgrade:
// the staff case tools are five tabs with only the selected one
// mounted, write forms open from their own button, and unsaved input is never
// dropped without the person saying so.

const scope = { id: "case-1", organization_id: "org-1", chapter_id: "ch-1", title: "Schedule change without notice", step: "Intake", status: "active", is_restricted: false };

const caseData = {
  scope,
  strength: [],
  deadlines: [
    { id: "later", label: "Step 2 response", due_at: "2026-10-20T16:00:00Z", status: "active", extensions: [] },
    { id: "met", label: "Intake review", due_at: "2026-09-01T16:00:00Z", status: "met", extensions: [] },
    { id: "next", label: "Arbitration filing", due_at: "2026-09-10T16:00:00Z", status: "extended", extensions: [] },
  ],
  checklists: [{ id: "list", title: "Intake checklist", step: "Intake", items: [{ id: "item", label: "Confirm intake", required: true, completed_at: null }] }],
  transitions: [],
  alerts: [],
  management: [{ id: "entry", occurred_at: "2026-08-28T12:00:00Z", category: "scheduling", summary: "Changed the assignment", casework_management_people: { id: "person", display_name: "Manager Two" }, casework_management_addenda: [] }],
  retaliation: [],
  links: [],
  reminders: [],
  accessGrants: [],
};

function operationApi(overrides = {}) {
  return {
    loadCaseworkCase: vi.fn().mockResolvedValue(caseData),
    renameCase: vi.fn().mockResolvedValue({}),
    scoreCase: vi.fn().mockResolvedValue({}),
    setCaseRestriction: vi.fn().mockResolvedValue({}),
    createCaseDeadline: vi.fn().mockResolvedValue({}),
    requestDeadlineExtension: vi.fn().mockResolvedValue({}),
    advanceCaseStep: vi.fn().mockResolvedValue({}),
    createCaseAlert: vi.fn().mockResolvedValue({}),
    createCaseReminder: vi.fn().mockResolvedValue({}),
    setChecklistItem: vi.fn().mockResolvedValue({}),
    logManagementBehavior: vi.fn().mockResolvedValue({}),
    addManagementAddendum: vi.fn().mockResolvedValue({}),
    linkCases: vi.fn().mockResolvedValue({}),
    ...overrides,
  };
}

function panel(api, props = {}, lang = "en") {
  return <LanguageProvider lang={lang}><CaseworkOperationsPanel caseId="case-1" api={api} {...props} /></LanguageProvider>;
}

async function ready(lang = "en") {
  return screen.findByRole("tablist", { name: lang === "en" ? "Issue tools sections" : "Secciones de las herramientas del asunto" });
}

const tab = (name) => screen.getByRole("tab", { name });
const selectedTab = () => screen.getAllByRole("tab").find((item) => item.getAttribute("aria-selected") === "true");
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
// Only the clock a hold could run on is faked, so the waits below still poll.
const fakeHoldClock = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
const pass = (ms) => act(async () => vi.advanceTimersByTimeAsync(ms));

afterEach(() => { vi.useRealTimers(); });

describe("case tools tabs", () => {
  it.each([
    ["en", ["Overview", "Steps", "Evidence", "Signals", "Access"]],
    ["es", ["Resumen", "Pasos", "Evidencia", "Señales", "Acceso"]],
  ])("offers the five tabs in %s, wired to the one view they control", async (lang, names) => {
    render(panel(operationApi(), {}, lang));
    const strip = await ready(lang);
    const tabs = within(strip).getAllByRole("tab");
    expect(tabs.map((item) => item.textContent)).toEqual(names);
    expect(tabs.map((item) => item.getAttribute("aria-selected"))).toEqual(["true", "false", "false", "false", "false"]);
    expect(tabs.map((item) => item.tabIndex)).toEqual([0, -1, -1, -1, -1]);
    const view = screen.getByRole("tabpanel", { name: names[0] });
    for (const item of tabs) expect(item).toHaveAttribute("aria-controls", view.id);
    expect(view).toHaveAttribute("aria-labelledby", tabs[0].id);

    fireEvent.click(tabs[3]);
    expect(tabs[3]).toHaveAttribute("aria-selected", "true");
    expect(tabs[0]).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tabpanel", { name: names[3] })).toHaveAttribute("aria-labelledby", tabs[3].id);
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  });

  it("mounts only the selected tab and reads a tab's own data only while it shows", async () => {
    const api = operationApi({
      loadCaseHistory: vi.fn().mockResolvedValue({ rows: [], nextCursor: null }),
      loadCaseStewardEmails: vi.fn().mockResolvedValue([]),
      loadManagementWindow: vi.fn().mockResolvedValue({ person: 2 }),
      loadAccessCandidates: vi.fn().mockResolvedValue([]),
      grantCaseAccess: vi.fn(),
    });
    render(panel(api));
    await ready();
    const headings = () => screen.queryAllByRole("heading", { level: 3 }).map((item) => item.textContent);
    expect(headings()).toContain("Issue title");
    for (const elsewhere of ["Step progression", "Deadline center", "Strength check", "Management behavior log", "Restricted access"]) expect(headings()).not.toContain(elsewhere);
    expect(api.loadCaseStewardEmails).not.toHaveBeenCalled();
    expect(api.loadManagementWindow).not.toHaveBeenCalled();
    expect(api.loadAccessCandidates).not.toHaveBeenCalled();

    fireEvent.click(tab("Steps"));
    expect(headings()).toEqual(expect.arrayContaining(["Deadline center", "Follow-up reminders"]));
    expect(headings()).not.toContain("Issue title");
    expect(headings()).not.toContain("Strength check");

    fireEvent.click(tab("Evidence"));
    expect(headings()).toEqual([]);
    expect(await screen.findByText("No committee member email is attached to this issue.")).toBeInTheDocument();
    expect(api.loadCaseStewardEmails).toHaveBeenCalledExactlyOnceWith("case-1");

    fireEvent.click(tab("Signals"));
    expect(headings()).toEqual(expect.arrayContaining(["Strength check", "Alerts", "Management behavior log", "Retaliation reports", "Issue graph"]));
    expect(headings()).not.toContain("Deadline center");
    await waitFor(() => expect(api.loadManagementWindow).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Manager Two: 2 entries in the last 90 days across issues you can see")).toBeInTheDocument();

    fireEvent.click(tab("Access"));
    expect(headings()).toEqual(["Restricted access"]);
    await waitFor(() => expect(api.loadAccessCandidates).toHaveBeenCalledTimes(1));
  });

  it("moves focus with the arrow keys, Home and End without changing the tab, and selects on a press", async () => {
    render(panel(operationApi()));
    const strip = await ready();
    const tabs = within(strip).getAllByRole("tab");
    tabs[0].focus();
    const press = (key) => fireEvent.keyDown(document.activeElement, { key });
    press("ArrowRight");
    expect(tabs[1]).toHaveFocus();
    press("ArrowLeft");
    press("ArrowLeft");
    expect(tabs[4]).toHaveFocus();
    press("ArrowRight");
    expect(tabs[0]).toHaveFocus();
    press("End");
    expect(tabs[4]).toHaveFocus();
    press("Home");
    expect(tabs[0]).toHaveFocus();
    press("ArrowRight");
    press("ArrowRight");
    expect(selectedTab()).toBe(tabs[0]);
    // Enter and Space reach a button as a click.
    fireEvent.click(document.activeElement);
    expect(selectedTab()).toBe(tabs[2]);
    expect(tabs[2]).toHaveAttribute("tabindex", "0");
  });

  it("names every tab and guard string in English and Spanish", () => {
    const keys = Object.keys(english).filter((key) => key.startsWith("casework.workspace."));
    expect(keys.length).toBeGreaterThan(25);
    expect(Object.keys(spanish).filter((key) => key.startsWith("casework.workspace."))).toEqual(keys);
    for (const key of keys) {
      expect(spanish[key], key).toBeTruthy();
      // Placeholders survive translation.
      expect((spanish[key].match(/\{\w+\}/g) || []).sort(), key).toEqual((english[key].match(/\{\w+\}/g) || []).sort());
    }
    expect(keys.filter((key) => english[key] === spanish[key])).toEqual(["casework.workspace.formFor"]);
  });
});

describe("case tools summary and what stays on screen", () => {

  // The desk's list, the case facts and this summary read one rule: the
  // earlier of an open step deadline and the case's own date.
  it.each([
    ["en", "2026-09-09", "Issue deadline · Sep 9, 2026"],
    ["es", "2026-09-09", "Plazo del asunto · 9 sept 2026"],
    ["en", "2026-10-05", "Arbitration filing · Sep 10, 2026"],
  ])("names the earlier of a step deadline and the case's own date in %s (%s)", async (lang, caseDeadline, expected) => {
    render(panel(operationApi(), { caseDeadline }, lang));
    await ready(lang);
    const term = screen.getByText(lang === "en" ? "Next deadline" : "Próximo plazo", { selector: "dt" });
    expect(term.nextElementSibling).toHaveTextContent(expected);
  });

  it.each([["en", "Next deadline", "Issue deadline"], ["es", "Próximo plazo", "Plazo del asunto"]])("names no next deadline on a resolved case, from its own date or a missed step, in %s", async (lang, term, own) => {
    const missed = { id: "missed", label: "Step 1 response", due_at: "2026-09-02T16:00:00Z", status: "missed", extensions: [] };
    const resolved = { ...caseData, deadlines: [caseData.deadlines[1], missed], scope: { ...scope, status: "resolved" } };
    render(panel(operationApi({ loadCaseworkCase: vi.fn().mockResolvedValue(resolved) }), { caseDeadline: "2026-10-05" }, lang));
    await ready(lang);
    const value = screen.getByText(term, { selector: "dt" }).nextElementSibling;
    expect(value).not.toHaveTextContent(own);
    expect(value).not.toHaveTextContent("2026");
  });

  it("keeps a missed deadline as the next one, said to be missed, until staff record what became of it", async () => {
    const missed = { id: "missed", label: "Step 1 response", due_at: "2026-09-02T16:00:00Z", status: "missed", extensions: [] };
    render(panel(operationApi({ loadCaseworkCase: vi.fn().mockResolvedValue({ ...caseData, deadlines: [...caseData.deadlines, missed] }) }), { caseDeadline: "2026-10-05" }));
    await ready();
    const value = screen.getByText("Next deadline", { selector: "dt" }).nextElementSibling;
    expect(value).toHaveTextContent("Step 1 response · Sep 2, 2026");
    expect(value).toHaveTextContent("Missed");
  });

  it("reopens a settled deadline from its own button on Steps", async () => {
    const api = operationApi({ setDeadlineStatus: vi.fn().mockResolvedValue({}) });
    render(panel(api));
    await ready();
    fireEvent.click(tab("Steps"));
    // Intake review is the one deadline already met.
    fireEvent.click(screen.getByRole("button", { name: catalogue.en["caseworkDeadlines.reopen"] }));
    await waitFor(() => expect(api.setDeadlineStatus).toHaveBeenCalledExactlyOnceWith("met", "active", expect.objectContaining({ id: "met" })));
  });

  it("keeps the restriction state, its reason and each Revoke on screen", async () => {
    const api = operationApi({
      loadCaseworkCase: vi.fn().mockResolvedValue({ ...caseData, scope: { ...scope, is_restricted: true, restriction_reason: "Sensitive witness information" }, accessGrants: [{ id: "grant", grantee_user_id: "staff-2" }] }),
      loadAccessCandidates: vi.fn().mockResolvedValue([{ userId: "staff-2", fullName: "Staff Two", roles: ["steward"] }]),
      grantCaseAccess: vi.fn().mockResolvedValue({}),
      revokeCaseAccess: vi.fn().mockResolvedValue({}),
    });
    render(panel(api));
    await ready();
    expect(screen.getByRole("group", { name: "Issue summary" })).toHaveTextContent("Restricted");
    fireEvent.click(tab("Access"));
    const article = screen.getByRole("heading", { name: "Restricted access" }).closest("article");
    expect(article).toHaveTextContent("Sensitive witness information");
    expect(await within(article).findByText("Staff Two")).toBeInTheDocument();
    expect(within(article).getByRole("button", { name: "Revoke" })).toBeVisible();
    expect(within(article).getByRole("button", { name: "Remove restriction" })).toBeVisible();
    // Only the form that takes typed input opens from a button.
    expect(within(article).queryByLabelText("Reason for access")).toBeNull();
    fireEvent.click(within(article).getByRole("button", { name: "Give someone access" }));
    expect(within(article).getByLabelText("Reason for access")).toBeRequired();
    fireEvent.click(within(article).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(api.revokeCaseAccess).toHaveBeenCalledExactlyOnceWith("grant"));
  });
});

describe("case tools write forms open from their own button", () => {
  it.each([
    ["Overview", "Change the title", "New title"],
    ["Steps", "New deadline", "Deadline label"],
    ["Steps", "Extension request: Step 2 response", "Extension reason"],
    ["Steps", "New reminder", "Reminder"],
    ["Signals", "Score this issue", "Clear facts"],
    ["Signals", "New alert", "Alert message"],
    ["Signals", "Correction or context: Manager Two", "Add correction or context"],
    ["Signals", "New observation", "Observation"],
    ["Signals", "Link another issue", "Relationship"],
    ["Access", "Restrict access to this issue", "Reason"],
  ])("%s: %s is closed until pressed and closes again when empty", async (tabName, opener, field) => {
    render(panel(operationApi()));
    await ready();
    fireEvent.click(tab(tabName));
    const trigger = screen.getByRole("button", { name: opener });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).not.toHaveAttribute("aria-controls");
    expect(screen.queryByLabelText(field)).toBeNull();

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const body = document.getElementById(trigger.getAttribute("aria-controls"));
    expect(body).toHaveAttribute("role", "group");
    expect(within(body).getByLabelText(field)).toBeInTheDocument();

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText(field)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sends an opened form as before and leaves it open and empty for the next entry", async () => {
    const api = operationApi();
    const onChanged = vi.fn().mockResolvedValue(undefined);
    render(panel(api, { onChanged }));
    await ready();
    fireEvent.click(tab("Steps"));
    fireEvent.click(screen.getByRole("button", { name: "New reminder" }));
    type("Reminder", "Call the worker");
    type("Remind me", "2026-09-12T09:00");
    fireEvent.click(screen.getByRole("button", { name: "Add reminder" }));
    await waitFor(() => expect(api.createCaseReminder).toHaveBeenCalledExactlyOnceWith(scope, { title: "Call the worker", remindAt: "2026-09-12T13:00:00.000Z", recurrence: "none" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByLabelText("Reminder")).toHaveValue(""));
    expect(screen.getByRole("button", { name: "New reminder" })).toHaveAttribute("aria-expanded", "true");
  });

  it.each([
    ["en", "New deadline", "Deadline label", "This form has unsaved input. Closing it discards what you entered.", "Keep editing", "Discard and close"],
    ["es", "Nuevo plazo", "Nombre del plazo", "Este formulario tiene cambios sin guardar. Si lo cierras, se descarta lo que escribiste.", "Seguir editando", "Descartar y cerrar"],
  ])("asks before closing a form that holds unsaved input in %s", async (lang, opener, field, question, keep, discard) => {
    render(panel(operationApi(), {}, lang));
    await ready(lang);
    fireEvent.click(tab(lang === "en" ? "Steps" : "Pasos"));
    const trigger = screen.getByRole("button", { name: opener });
    fireEvent.click(trigger);
    type(field, "Arbitration filing");

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("alert")).toHaveTextContent(question);
    expect(screen.getByRole("button", { name: keep })).toHaveFocus();
    expect(screen.getByLabelText(field)).toHaveValue("Arbitration filing");

    fireEvent.click(screen.getByRole("button", { name: keep }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText(field)).toHaveValue("Arbitration filing");
    expect(screen.getByLabelText(field)).toHaveFocus();

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: discard }));
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
    expect(screen.queryByLabelText(field)).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByLabelText(field)).toHaveValue("");
  });
});

describe("case tools hold a tab switch that would drop unsaved input", () => {
  it.each([
    ["en", "Steps", "Signals", "New deadline", "Deadline label", "You have unsaved input on Steps. Save it first, or discard it to open Signals.", "Keep editing", "Discard and open Signals"],
    ["es", "Pasos", "Señales", "Nuevo plazo", "Nombre del plazo", "Tienes cambios sin guardar en Pasos. Guárdalos primero o descártalos para abrir Señales.", "Seguir editando", "Descartar y abrir Señales"],
  ])("stays on the tab, keeps the text and switches only on Discard in %s", async (lang, from, to, opener, field, question, keep, discard) => {
    render(panel(operationApi(), {}, lang));
    await ready(lang);
    fireEvent.click(tab(from));
    fireEvent.click(screen.getByRole("button", { name: opener }));
    type(field, "Arbitration filing");

    fireEvent.click(tab(to));
    expect(selectedTab()).toBe(tab(from));
    expect(screen.getByRole("alert")).toHaveTextContent(question);
    expect(screen.getByRole("button", { name: keep })).toHaveFocus();
    expect(screen.getByLabelText(field)).toHaveValue("Arbitration filing");

    fireEvent.click(screen.getByRole("button", { name: keep }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(selectedTab()).toBe(tab(from));
    expect(screen.getByLabelText(field)).toHaveValue("Arbitration filing");
    expect(screen.getByLabelText(field)).toHaveFocus();

    fireEvent.click(tab(to));
    fireEvent.click(screen.getByRole("button", { name: discard }));
    expect(selectedTab()).toBe(tab(to));
    expect(tab(to)).toHaveFocus();
    expect(screen.queryByRole("alert")).toBeNull();
    // Coming back, the form is closed and empty.
    fireEvent.click(tab(from));
    expect(selectedTab()).toBe(tab(from));
    expect(screen.getByRole("button", { name: opener })).toHaveAttribute("aria-expanded", "false");
  });

  it("also holds for a changed choice and a chosen date", async () => {
    render(panel(operationApi()));
    await ready();
    fireEvent.click(tab("Signals"));
    fireEvent.click(screen.getByRole("button", { name: "Score this issue" }));
    fireEvent.click(tab("Access"));
    expect(selectedTab()).toBe(tab("Access"));
    fireEvent.click(tab("Signals"));
    fireEvent.click(screen.getByRole("button", { name: "Score this issue" }));
    fireEvent.change(screen.getByLabelText("Witnesses"), { target: { value: "5" } });
    fireEvent.click(tab("Access"));
    expect(selectedTab()).toBe(tab("Signals"));
    fireEvent.click(screen.getByRole("button", { name: "Discard and open Access" }));

    fireEvent.click(tab("Steps"));
    fireEvent.click(screen.getByRole("button", { name: "New reminder" }));
    type("Remind me", "2026-09-12T09:00");
    fireEvent.click(tab("Evidence"));
    expect(selectedTab()).toBe(tab("Steps"));
    // Pressing the tab already open answers the question by staying.
    fireEvent.click(tab("Steps"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Remind me")).toHaveValue("2026-09-12T09:00");
  });

  it("does not hold a switch for a saved form or for switches that save on change", async () => {
    const api = operationApi({
      loadIdentityVisibility: vi.fn().mockResolvedValue({ canChange: true, private: false }),
      setIdentityPrivate: vi.fn().mockResolvedValue({}),
    });
    render(panel(api));
    await ready();
    fireEvent.click(tab("Access"));
    const identity = await screen.findByRole("checkbox");
    fireEvent.click(identity);
    await waitFor(() => expect(api.setIdentityPrivate).toHaveBeenCalledExactlyOnceWith("case-1", true));
    fireEvent.click(tab("Steps"));
    expect(selectedTab()).toBe(tab("Steps"));
    fireEvent.click(tab("Overview"));
    expect(selectedTab()).toBe(tab("Overview"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("counts only input that no save has taken", () => {
    const { container } = render(<div>
      <form>
        <input name="text" defaultValue="saved" />
        <textarea name="note" />
        <select name="plain"><option value="a">A</option><option value="b">B</option></select>
        <select name="chosen" defaultValue="b"><option value="a">A</option><option value="b">B</option></select>
        <input type="checkbox" name="switch" />
        <input type="hidden" name="token" defaultValue="t" />
      </form>
      <select name="picker" value="b" onChange={() => {}}><option value="a">A</option><option value="b">B</option></select>
    </div>);
    const field = (name) => container.querySelector(`[name="${name}"]`);
    expect(unsavedFields(container)).toEqual([]);
    expect(unsavedFields(null)).toEqual([]);
    fireEvent.click(field("switch"));
    fireEvent.change(field("picker"), { target: { value: "a" } });
    expect(unsavedFields(container)).toEqual([]);
    fireEvent.change(field("note"), { target: { value: "typed" } });
    fireEvent.change(field("plain"), { target: { value: "b" } });
    fireEvent.change(field("chosen"), { target: { value: "a" } });
    fireEvent.change(field("text"), { target: { value: "changed" } });
    expect(unsavedFields(container).map((item) => item.name)).toEqual(["text", "note", "plain", "chosen"]);
    container.querySelector("form").reset();
    expect(unsavedFields(container)).toEqual([]);
  });
});

describe("case tools start fresh for another case or sign-in", () => {
  it("returns to Overview with every form closed and no held switch when the case changes", async () => {
    const api = operationApi();
    const view = render(panel(api));
    await ready();
    fireEvent.click(tab("Steps"));
    fireEvent.click(screen.getByRole("button", { name: "New deadline" }));
    type("Deadline label", "Arbitration filing");
    fireEvent.click(tab("Signals"));
    expect(screen.getByRole("alert")).toBeInTheDocument();

    // Not keyed by case, as the Grievance coordinator's case detail mounts it.
    view.rerender(<LanguageProvider lang="en"><CaseworkOperationsPanel caseId="case-2" api={api} /></LanguageProvider>);
    await waitFor(() => expect(api.loadCaseworkCase).toHaveBeenLastCalledWith("case-2"));
    await ready();
    expect(selectedTab()).toBe(tab("Overview"));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(tab("Steps"));
    expect(selectedTab()).toBe(tab("Steps"));
    expect(screen.getByRole("button", { name: "New deadline" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Deadline label")).toBeNull();
  });

  it("starts fresh when the same case is opened under another session's reader", async () => {
    const view = render(panel(operationApi()));
    await ready();
    fireEvent.click(tab("Signals"));
    fireEvent.click(screen.getByRole("button", { name: "New alert" }));
    type("Alert message", "Check the filing date");
    fireEvent.click(tab("Access"));
    expect(screen.getByRole("alert")).toBeInTheDocument();

    const other = operationApi();
    view.rerender(panel(other));
    await waitFor(() => expect(other.loadCaseworkCase).toHaveBeenCalledWith("case-1"));
    await ready();
    expect(selectedTab()).toBe(tab("Overview"));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(tab("Signals"));
    expect(screen.queryByLabelText("Alert message")).toBeNull();
  });
});

// Round 1 review of the tabs: only the selected tab is mounted, so a control
// can be left and reopened while its own write is still on the wire. The
// write and its refusal belong to the case, not to the tab that was open.
describe("a switch on Access left while its save is still running", () => {
  const SWITCHES = [
    ["identity", "Hide the worker’s identity from other committee members", "loadIdentityVisibility", "setIdentityPrivate", (on) => ({ canChange: true, private: on }), "The setting that hides the worker’s identity from other committee members could not be loaded."],
    ["list topic", "Show this issue’s topic in my own issue lists", "loadCaseRowTopic", "setCaseRowTopic", (on) => ({ canChange: true, shown: on, chapterShown: false }), "The setting that shows this issue’s topic in your own issue lists could not be loaded."],
  ];
  const SAVE_REFUSED = "Changes could not be saved. Try again.";
  const UNCONFIRMED = english["casework.workspace.settingUnconfirmed"];
  const AFTER_FAILED_SAVE = english["casework.workspace.settingAfterFailedSave"];
  const offline = () => Object.assign(new Error("offline"), { status: 503 });

  // The server's value changes only when the save lands, so a read made
  // before then answers the value from before the save.
  function switchApi(load, save, value, saving) {
    const server = { on: true };
    return operationApi({
      [load]: vi.fn(async () => value(server.on)),
      [save]: vi.fn((_caseId, on) => saving.promise.then(() => { server.on = on; })),
    });
  }

  async function turnOffAndLeave(api, label, save) {
    fireEvent.click(tab("Access"));
    const box = await screen.findByRole("checkbox", { name: label });
    expect(box).toBeChecked();
    fireEvent.click(box);
    await waitFor(() => expect(api[save]).toHaveBeenCalledExactlyOnceWith("case-1", false));
    fireEvent.click(tab("Steps"));
    expect(screen.queryByRole("checkbox", { name: label })).toBeNull();
    return box;
  }

  it.each(SWITCHES)("%s: Access reopened before the save lands is pending, then shows what the save left", async (_name, label, load, save, value) => {
    const saving = deferred();
    const api = switchApi(load, save, value, saving);
    render(panel(api));
    await ready();
    const left = await turnOffAndLeave(api, label, save);
    const reads = api[load].mock.calls.length;

    fireEvent.click(tab("Access"));
    const reopened = await screen.findByRole("checkbox", { name: label });
    expect(reopened).not.toBe(left);
    expect(reopened).toHaveAttribute("aria-busy", "true");
    // No read from before the save is shown as the setting, and no second save starts.
    expect(api[load]).toHaveBeenCalledTimes(reads);
    fireEvent.click(reopened);
    expect(api[save]).toHaveBeenCalledTimes(1);

    await act(async () => saving.resolve());
    await waitFor(() => expect(reopened).not.toBeChecked());
    expect(reopened).not.toHaveAttribute("aria-busy");
    expect(screen.queryByRole("alert")).toBeNull();
    // The switch works again, from the saved value.
    fireEvent.click(reopened);
    await waitFor(() => expect(api[save]).toHaveBeenLastCalledWith("case-1", true));
  });

  it.each(SWITCHES)("%s: a save refused after Access is reopened says so and keeps the value", async (_name, label, load, save, value) => {
    const saving = deferred();
    const api = switchApi(load, save, value, saving);
    render(panel(api));
    await ready();
    await turnOffAndLeave(api, label, save);
    fireEvent.click(tab("Access"));
    const reopened = await screen.findByRole("checkbox", { name: label });
    await act(async () => saving.reject(new Error("refused")));
    expect(await screen.findByRole("alert")).toHaveTextContent("Changes could not be saved. Try again.");
    expect(reopened).toBeChecked();
    expect(reopened).not.toHaveAttribute("aria-busy");

    // Round 5 review: a refusal is kept until it has been shown. This one was
    // shown as it answered, so the next opening has nothing left to say.
    fireEvent.click(tab("Steps"));
    fireEvent.click(tab("Access"));
    expect(await screen.findByRole("checkbox", { name: label })).toBeChecked();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each(SWITCHES)("%s: a save refused while Access is closed is said once when Access reopens", async (_name, label, load, save, value) => {
    const saving = deferred();
    const api = switchApi(load, save, value, saving);
    render(panel(api));
    await ready();
    await turnOffAndLeave(api, label, save);
    await act(async () => saving.reject(new Error("refused")));
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(tab("Access"));
    const reopened = await screen.findByRole("checkbox", { name: label });
    expect(screen.getByRole("alert")).toHaveTextContent("Changes could not be saved. Try again.");
    expect(reopened).toBeChecked();
    expect(reopened).not.toHaveAttribute("aria-busy");

    fireEvent.click(tab("Steps"));
    fireEvent.click(tab("Access"));
    expect(await screen.findByRole("checkbox", { name: label })).toBeChecked();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // Round 2 review: the hold used to end after 30 seconds with the save still
  // unanswered, so a second save could start beside it and either answer
  // could be the one the switch showed.
  it.each(SWITCHES)("%s: a save unanswered past 30 seconds is still the only one when Access reopens", async (_name, label, load, save, value) => {
    fakeHoldClock();
    const saving = deferred();
    const api = switchApi(load, save, value, saving);
    render(panel(api));
    await ready();
    await turnOffAndLeave(api, label, save);
    const reads = api[load].mock.calls.length;
    await pass(31_000);

    fireEvent.click(tab("Access"));
    const reopened = await screen.findByRole("checkbox", { name: label });
    expect(reopened).toHaveAttribute("aria-busy", "true");
    await pass(600_000);
    expect(reopened).toHaveAttribute("aria-busy", "true");
    fireEvent.click(reopened);
    expect(api[save]).toHaveBeenCalledTimes(1);
    // The switch never fell back to a read from before the save.
    expect(api[load]).toHaveBeenCalledTimes(reads);

    await act(async () => saving.resolve());
    await waitFor(() => expect(reopened).not.toBeChecked());
    expect(reopened).not.toHaveAttribute("aria-busy");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api[save]).toHaveBeenCalledTimes(1);
  });

  // The server saved, and the answer was lost on the way back.
  function lostAnswerApi(load, save, value, saving) {
    const server = { on: true };
    return operationApi({
      [load]: vi.fn(async () => value(server.on)),
      [save]: vi.fn((_caseId, on) => saving.promise.then(() => { server.on = on; throw new Error("connection lost"); })),
    });
  }

  it.each(SWITCHES)("%s: a save that fails is said beside the setting as it reads after the failure", async (_name, label, load, save, value) => {
    const saving = deferred();
    const api = lostAnswerApi(load, save, value, saving);
    render(panel(api));
    await ready();
    await turnOffAndLeave(api, label, save);
    fireEvent.click(tab("Access"));
    const reopened = await screen.findByRole("checkbox", { name: label });
    const reads = api[load].mock.calls.length;

    await act(async () => saving.resolve());
    expect(await screen.findByRole("alert")).toHaveTextContent("Changes could not be saved. Try again.");
    expect(api[load]).toHaveBeenCalledTimes(reads + 1);
    // The switch is still there, and shows what the server holds.
    expect(screen.getByRole("checkbox", { name: label })).toBe(reopened);
    expect(reopened).not.toBeChecked();
    expect(reopened).not.toHaveAttribute("aria-busy");
  });

  it.each(SWITCHES)("%s: a failure that answered while Access was closed stays through the read that reopening makes", async (_name, label, load, save, value) => {
    const saving = deferred();
    const api = lostAnswerApi(load, save, value, saving);
    render(panel(api));
    await ready();
    await turnOffAndLeave(api, label, save);
    await act(async () => saving.resolve());
    expect(screen.queryByRole("alert")).toBeNull();

    const reading = deferred();
    api[load].mockImplementationOnce(() => reading.promise);
    fireEvent.click(tab("Access"));
    await act(async () => reading.resolve(value(false)));
    const reopened = await screen.findByRole("checkbox", { name: label });
    expect(reopened).not.toBeChecked();
    expect(reopened).not.toHaveAttribute("aria-busy");
    expect(screen.getByRole("alert")).toHaveTextContent("Changes could not be saved. Try again.");
  });

  // Round 3 review: the save was committed, its answer was lost, and no read
  // after it succeeded. The switch went back to the value from before the
  // save, took changes again and said "Changes could not be saved."
  it.each(SWITCHES)("%s: a failed save that no read followed leaves the switch unknown and held until a read succeeds", async (_name, label, load, save, value) => {
    const saving = deferred();
    const api = lostAnswerApi(load, save, value, saving);
    render(panel(api));
    await ready();
    fireEvent.click(tab("Access"));
    const box = await screen.findByRole("checkbox", { name: label });
    fireEvent.click(box);
    await waitFor(() => expect(api[save]).toHaveBeenCalledExactlyOnceWith("case-1", false));
    const reads = api[load].mock.calls.length;
    // The save's own read, then the one more by the switch on screen.
    api[load].mockRejectedValueOnce(offline()).mockRejectedValueOnce(offline());

    await act(async () => saving.resolve());
    expect(await screen.findByRole("alert")).toHaveTextContent(UNCONFIRMED);
    await waitFor(() => expect(api[load]).toHaveBeenCalledTimes(reads + 2));
    expect(screen.getByRole("checkbox", { name: label })).toBe(box);
    // Neither value is claimed, and the switch takes no change.
    expect(box).toBePartiallyChecked();
    expect(box).not.toBeChecked();
    expect(box).toHaveAttribute("aria-disabled", "true");
    expect(box).not.toHaveAttribute("aria-busy");
    expect(box).toHaveAccessibleDescription(UNCONFIRMED);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByText(SAVE_REFUSED)).toBeNull();
    expect(screen.getByRole("button", { name: "Check again" })).not.toHaveAttribute("aria-busy");
    fireEvent.click(box);
    expect(api[save]).toHaveBeenCalledTimes(1);
    expect(box).toBePartiallyChecked();

    // Leaving Access and reopening it does not forget: the reopening read
    // fails too, and the switch is still unknown, not a load error.
    api[load].mockRejectedValueOnce(offline());
    fireEvent.click(tab("Steps"));
    fireEvent.click(tab("Access"));
    const reopened = await screen.findByRole("checkbox", { name: label });
    expect(reopened).not.toBe(box);
    await waitFor(() => expect(api[load]).toHaveBeenCalledTimes(reads + 3));
    expect(reopened).toBePartiallyChecked();
    expect(reopened).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("alert")).toHaveTextContent(UNCONFIRMED);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByText(SAVE_REFUSED)).toBeNull();
    fireEvent.click(reopened);
    expect(api[save]).toHaveBeenCalledTimes(1);

    // Check again that fails changes nothing.
    api[load].mockRejectedValueOnce(offline());
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(api[load]).toHaveBeenCalledTimes(reads + 4));
    await waitFor(() => expect(screen.getByRole("button", { name: "Check again" })).not.toHaveAttribute("aria-busy"));
    expect(reopened).toBePartiallyChecked();
    expect(screen.getByRole("alert")).toHaveTextContent(UNCONFIRMED);

    // Check again that reads the setting shows what the server holds (the
    // save had landed), frees the switch and hands it the focus.
    const again = screen.getByRole("button", { name: "Check again" });
    again.focus();
    fireEvent.click(again);
    await waitFor(() => expect(reopened).not.toBePartiallyChecked());
    expect(reopened).not.toBeChecked();
    expect(reopened).not.toHaveAttribute("aria-disabled");
    expect(reopened).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
    // Round 5 review: the first switch was left while all it could say was
    // that the outcome was unknown. The failed request itself is said here,
    // beside what is saved, as it is on a switch that stayed on screen.
    expect(screen.getByRole("alert")).toHaveTextContent(AFTER_FAILED_SAVE);
    fireEvent.click(reopened);
    await waitFor(() => expect(api[save]).toHaveBeenLastCalledWith("case-1", true));
  });

  it.each(SWITCHES)("%s: an unknown outcome that answered while Access was closed is said when Access reopens", async (_name, label, load, save, value) => {
    const saving = deferred();
    const api = lostAnswerApi(load, save, value, saving);
    render(panel(api));
    await ready();
    await turnOffAndLeave(api, label, save);
    const reads = api[load].mock.calls.length;
    api[load].mockRejectedValueOnce(offline());
    await act(async () => saving.resolve());
    await waitFor(() => expect(api[load]).toHaveBeenCalledTimes(reads + 1));
    expect(screen.queryByRole("alert")).toBeNull();

    api[load].mockRejectedValueOnce(offline());
    fireEvent.click(tab("Access"));
    const reopened = await screen.findByRole("checkbox", { name: label });
    await waitFor(() => expect(api[load]).toHaveBeenCalledTimes(reads + 2));
    expect(reopened).toBePartiallyChecked();
    expect(reopened).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("alert")).toHaveTextContent(UNCONFIRMED);
    expect(screen.queryByText(SAVE_REFUSED)).toBeNull();

    // Once read, the switch shows what is saved, and the failed request is
    // still said, without claiming which way it went.
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(reopened).not.toBePartiallyChecked());
    expect(reopened).not.toBeChecked();
    expect(reopened).not.toHaveAttribute("aria-disabled");
    expect(screen.getByRole("alert")).toHaveTextContent(AFTER_FAILED_SAVE);
    expect(screen.queryByText(SAVE_REFUSED)).toBeNull();
  });

  it("says the unknown outcome and Check again in Spanish", async () => {
    const [, , load, save, value] = SWITCHES[0];
    const saving = deferred();
    const api = lostAnswerApi(load, save, value, saving);
    render(panel(api, {}, "es"));
    await ready("es");
    fireEvent.click(tab("Acceso"));
    const box = await screen.findByRole("checkbox", { name: "Ocultar la identidad del trabajador al resto de miembros del comité" });
    fireEvent.click(box);
    await waitFor(() => expect(api[save]).toHaveBeenCalledTimes(1));
    api[load].mockRejectedValueOnce(offline()).mockRejectedValueOnce(offline());
    await act(async () => saving.resolve());
    expect(await screen.findByRole("alert")).toHaveTextContent(spanish["casework.workspace.settingUnconfirmed"]);
    expect(box).toBePartiallyChecked();
    expect(screen.getByRole("button", { name: "Comprobar de nuevo" })).toBeInTheDocument();
  });

  it("reads once more when the save's own read of the setting failed, and then says the request failed beside what is saved", async () => {
    const [, label, load, save, value] = SWITCHES[0];
    const saving = deferred();
    const api = lostAnswerApi(load, save, value, saving);
    render(panel(api));
    await ready();
    await turnOffAndLeave(api, label, save);
    fireEvent.click(tab("Access"));
    const reopened = await screen.findByRole("checkbox", { name: label });
    api[load].mockRejectedValueOnce(offline());

    await act(async () => saving.resolve());
    await waitFor(() => expect(reopened).not.toBeChecked());
    await waitFor(() => expect(reopened).not.toBePartiallyChecked());
    expect(reopened).not.toHaveAttribute("aria-disabled");
    expect(screen.getByRole("alert")).toHaveTextContent(AFTER_FAILED_SAVE);
    expect(screen.queryByText(SAVE_REFUSED)).toBeNull();
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
  });

  // Round 3 review: the reopening read failed, only the load error showed,
  // and the kept refusal was gone by the next reopen without ever being said.
  it.each(SWITCHES)("%s: a refusal kept while Access was closed is said beside the load error when the reopening read fails", async (_name, label, load, save, value, loadError) => {
    const saving = deferred();
    const api = switchApi(load, save, value, saving);
    render(panel(api));
    await ready();
    await turnOffAndLeave(api, label, save);
    await act(async () => saving.reject(new Error("refused")));
    expect(screen.queryByRole("alert")).toBeNull();

    api[load].mockRejectedValueOnce(offline());
    fireEvent.click(tab("Access"));
    expect(await screen.findByText(loadError)).toBeVisible();
    expect(screen.getByText(SAVE_REFUSED)).toBeVisible();
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([loadError, SAVE_REFUSED]);
    expect(screen.queryByRole("checkbox", { name: label })).toBeNull();

    // Try again clears the load error only: the refusal stays beside the setting.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("checkbox", { name: label })).toBeChecked();
    expect(screen.queryByText(loadError)).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(SAVE_REFUSED);

    // It was shown, so the next reopening has nothing left to say.
    fireEvent.click(tab("Steps"));
    fireEvent.click(tab("Access"));
    expect(await screen.findByRole("checkbox", { name: label })).toBeChecked();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // The registry gives a kept refusal up at the first ask, and React runs a
  // new mount's effect twice in development: the reopened switch still says it.
  it("says a refusal kept while Access was closed under React's double effect run, once", async () => {
    const [, label, load, save, value] = SWITCHES[0];
    const saving = deferred();
    const api = switchApi(load, save, value, saving);
    render(<StrictMode>{panel(api)}</StrictMode>);
    await ready();
    await turnOffAndLeave(api, label, save);
    await act(async () => saving.reject(new Error("refused")));

    fireEvent.click(tab("Access"));
    expect(await screen.findByRole("checkbox", { name: label })).toBeChecked();
    expect(screen.getByRole("alert")).toHaveTextContent("Changes could not be saved. Try again.");
    fireEvent.click(tab("Steps"));
    fireEvent.click(tab("Access"));
    await screen.findByRole("checkbox", { name: label });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // Round 4 review: the reopened switch took the kept refusal as it mounted,
  // before the read that lets its notice render had answered. Leaving Access
  // again in that moment lost a refusal nobody had been shown.
  const keptPastAnEarlyLeave = (strict) => async (_name, label, load, save, value) => {
    const saving = deferred();
    const api = switchApi(load, save, value, saving);
    render(strict ? <StrictMode>{panel(api)}</StrictMode> : panel(api));
    await ready();
    await turnOffAndLeave(api, label, save);
    await act(async () => saving.reject(new Error("refused")));

    const answer = api[load].getMockImplementation();
    const slow = deferred();
    api[load].mockImplementation(() => slow.promise);
    const reads = api[load].mock.calls.length;
    fireEvent.click(tab("Access"));
    await waitFor(() => expect(api[load].mock.calls.length).toBeGreaterThan(reads));
    // Nothing of the switch is on screen yet, so nothing has been said.
    expect(screen.queryByRole("checkbox", { name: label })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(tab("Steps"));
    api[load].mockImplementation(answer);
    await act(async () => slow.resolve(value(true)));
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(tab("Access"));
    expect(await screen.findByRole("checkbox", { name: label })).toBeChecked();
    expect(screen.getByRole("alert")).toHaveTextContent(SAVE_REFUSED);
    // Said now, so the opening after this one has nothing left to say.
    fireEvent.click(tab("Steps"));
    fireEvent.click(tab("Access"));
    await screen.findByRole("checkbox", { name: label });
    expect(screen.queryByRole("alert")).toBeNull();
  };
  it.each(SWITCHES)("%s: a refusal kept while Access was closed waits for the next opening when Access is left before its read answers", keptPastAnEarlyLeave(false));
  it.each(SWITCHES)("%s: and under React's double effect run", keptPastAnEarlyLeave(true));

  // Round 4 review: two Access panels open on one case each read the setting,
  // and the answers come back in any order.
  describe.each(SWITCHES)("%s: with a second Access open on the same issue", (_name, label, load, save, value) => {
    const refused = (status) => Object.assign(new Error("refused"), { status });

    // The first panel's save fails with nothing read after it, so the setting
    // is unknown. The second panel opens Access then, and `second` is its read.
    async function unknownOnBoth(second) {
      const saving = deferred();
      const api = lostAnswerApi(load, save, value, saving);
      const one = within(render(panel(api)).container);
      const two = within(render(panel(api)).container);
      for (const view of [one, two]) await view.findByRole("tablist", { name: "Issue tools sections" });
      fireEvent.click(one.getByRole("tab", { name: "Access" }));
      const first = await one.findByRole("checkbox", { name: label });
      fireEvent.click(first);
      await waitFor(() => expect(api[save]).toHaveBeenCalledExactlyOnceWith("case-1", false));
      const reads = api[load].mock.calls.length;
      api[load].mockRejectedValueOnce(offline()).mockRejectedValueOnce(offline());
      await act(async () => saving.resolve());
      expect(await one.findByRole("alert")).toHaveTextContent(UNCONFIRMED);
      await waitFor(() => expect(api[load]).toHaveBeenCalledTimes(reads + 2));

      api[load].mockImplementationOnce(second);
      fireEvent.click(two.getByRole("tab", { name: "Access" }));
      await waitFor(() => expect(api[load]).toHaveBeenCalledTimes(reads + 3));
      return { api, one, two, first, reads: reads + 3 };
    }

    // The second panel's read was sent first and answers last. It used to
    // turn that panel's switch back on, or put a load error in its place.
    it.each([
      ["value", (older) => older.resolve(value(true))],
      ["failure", (older) => older.reject(offline())],
    ])("drops the second panel's older read when its %s comes back after the first panel's read was accepted", async (_kind, answer) => {
      const older = deferred();
      const { api, one, two, first } = await unknownOnBoth(() => older.promise);
      const second = two.getByRole("checkbox", { name: label });
      expect(second).toBePartiallyChecked();

      // The first panel reads the setting. The save had landed, so it is off,
      // and both panels show it.
      fireEvent.click(one.getByRole("button", { name: "Check again" }));
      await waitFor(() => expect(first).not.toBePartiallyChecked());
      await waitFor(() => expect(second).not.toBePartiallyChecked());
      for (const box of [first, second]) {
        expect(box).not.toBeChecked();
        expect(box).not.toHaveAttribute("aria-disabled");
      }
      expect(two.queryByRole("button", { name: "Check again" })).toBeNull();

      await act(async () => { answer(older); await older.promise.catch(() => {}); });
      expect(two.getByRole("checkbox", { name: label })).toBe(second);
      expect(one.getByRole("checkbox", { name: label })).toBe(first);
      for (const box of [first, second]) {
        expect(box).not.toBeChecked();
        expect(box).not.toBePartiallyChecked();
        expect(box).not.toHaveAttribute("aria-disabled");
      }
      // Both panels held the switch on the failed request, and each says it
      // beside the setting: no load error takes its place on the second.
      for (const view of [one, two]) expect(view.getByRole("alert")).toHaveTextContent(AFTER_FAILED_SAVE);
      expect(two.queryByRole("button", { name: "Try again" })).toBeNull();
      // The second panel's switch takes the next change from the confirmed value.
      fireEvent.click(second);
      await waitFor(() => expect(api[save]).toHaveBeenLastCalledWith("case-1", true));
    });

    // A refused read used to end the unknown outcome for every panel, though
    // it had read no setting.
    it.each([403, 404])("hides only the panel whose read was refused with %i, and leaves the setting unknown", async (status) => {
      const { api, one, two, first, reads } = await unknownOnBoth(() => Promise.reject(refused(status)));
      await waitFor(() => expect(two.queryByRole("checkbox", { name: label })).toBeNull());
      expect(two.queryByRole("alert")).toBeNull();
      expect(two.queryByRole("button", { name: "Check again" })).toBeNull();

      // The first panel learned nothing: still unknown, still held.
      expect(one.getByRole("checkbox", { name: label })).toBe(first);
      expect(first).toBePartiallyChecked();
      expect(first).toHaveAttribute("aria-disabled", "true");
      expect(one.getByRole("alert")).toHaveTextContent(UNCONFIRMED);
      fireEvent.click(first);
      expect(api[save]).toHaveBeenCalledTimes(1);

      // So is the second panel when it opens Access again and cannot read.
      api[load].mockRejectedValueOnce(offline());
      fireEvent.click(two.getByRole("tab", { name: "Steps" }));
      fireEvent.click(two.getByRole("tab", { name: "Access" }));
      const reopened = await two.findByRole("checkbox", { name: label });
      await waitFor(() => expect(api[load]).toHaveBeenCalledTimes(reads + 1));
      expect(reopened).toBePartiallyChecked();
      expect(reopened).toHaveAttribute("aria-disabled", "true");
      expect(two.getByRole("alert")).toHaveTextContent(UNCONFIRMED);
      expect(first).toBePartiallyChecked();

      // A read that succeeds ends it, for both.
      fireEvent.click(one.getByRole("button", { name: "Check again" }));
      await waitFor(() => expect(first).not.toBePartiallyChecked());
      await waitFor(() => expect(reopened).not.toBePartiallyChecked());
      for (const box of [first, reopened]) {
        expect(box).not.toBeChecked();
        expect(box).not.toHaveAttribute("aria-disabled");
      }
    });
  });

  it("keeps a running save and its refusal with their own case and sign-in", async () => {
    const [, label, load, save, value] = SWITCHES[0];
    const saving = deferred();
    const api = switchApi(load, save, value, saving);
    const view = render(panel(api));
    await ready();
    await turnOffAndLeave(api, label, save);

    view.rerender(<LanguageProvider lang="en"><CaseworkOperationsPanel caseId="case-2" api={api} /></LanguageProvider>);
    await waitFor(() => expect(api.loadCaseworkCase).toHaveBeenLastCalledWith("case-2"));
    await ready();
    fireEvent.click(tab("Access"));
    const other = await screen.findByRole("checkbox", { name: label });
    expect(other).not.toHaveAttribute("aria-busy");
    expect(api[load]).toHaveBeenLastCalledWith("case-2");

    // Another sign-in opens the first case while its save still runs: nothing is held.
    endFormDraftSession();
    view.rerender(panel(api));
    await waitFor(() => expect(api.loadCaseworkCase).toHaveBeenLastCalledWith("case-1"));
    await ready();
    fireEvent.click(tab("Access"));
    const later = await screen.findByRole("checkbox", { name: label });
    expect(later).not.toHaveAttribute("aria-busy");
    await act(async () => saving.reject(new Error("refused")));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(tab("Steps"));
    fireEvent.click(tab("Access"));
    await screen.findByRole("checkbox", { name: label });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the summary's next deadline keeps the zone it was set in", () => {
  // 10:30 PM on December 18 in Los Angeles.
  const filing = { id: "filing", label: "Agency filing", due_at: "2026-12-19T06:30:00Z", time_zone: "America/Los_Angeles", status: "active", extensions: [] };
  const zoned = (chapterZone, extra = {}) => ({ zones: { released: true, organization: { timeZone: "America/Denver" }, chapters: [{ chapterId: "ch-1", timeZone: chapterZone }], units: [], ...extra } });
  const summaryOf = async (deadline, zones = null, lang = "en") => {
    const api = operationApi({ loadCaseworkCase: vi.fn().mockResolvedValue({ ...caseData, deadlines: [deadline] }) });
    render(<GroupTimeZonesProvider value={zones}>{panel(api, {}, lang)}</GroupTimeZonesProvider>);
    await ready(lang);
    return screen.getByRole("group", { name: lang === "en" ? "Issue summary" : "Resumen del asunto" });
  };

  it.each([
    ["en", "Agency filing · Dec 18, 2026, 10:30 PM PST (Dec 19, 2026, 12:30 AM CST)"],
    ["es", "Agency filing · 18 dic 2026, 10:30 p. m. PST (19 dic 2026, 12:30 a. m. CST)"],
  ])("states it on the deadline's own clock, then on the reader's group clock, in %s", async (lang, text) => {
    expect(await summaryOf(filing, zoned("America/Chicago"), lang)).toHaveTextContent(text);
  });

  it("states it once when the reader's group is on the deadline's clock", async () => {
    const summary = await summaryOf(filing, zoned("America/Los_Angeles"));
    expect(summary).toHaveTextContent("Agency filing · Dec 18, 2026, 10:30 PM PST");
    expect(summary).not.toHaveTextContent("(");
    expect(summary).not.toHaveTextContent("EST");
  });

  it("reads the reader's own delivered clock in the case's chapter before the chapter's", async () => {
    const summary = await summaryOf(filing, zoned("America/Chicago", { memberClock: { chapterId: "ch-1", timeZone: "America/Phoenix" } }));
    expect(summary).toHaveTextContent("Dec 18, 2026, 10:30 PM PST (Dec 18, 2026, 11:30 PM MST)");
  });

  it("puts a deadline with no stored zone on the reader's group clock", async () => {
    const summary = await summaryOf({ ...filing, time_zone: null }, zoned("America/Chicago"));
    expect(summary).toHaveTextContent("Agency filing · Dec 19, 2026, 12:30 AM CST");
    expect(summary).not.toHaveTextContent("(");
  });

  // Round 2 review: with no group clock delivered, Eastern was printed beside
  // the deadline as though it were the reader's own clock.
  it.each([
    ["no group clock at all", null],
    ["a read that has not answered", { zones: { released: false }, ready: false, readFailed: false }],
    ["a read that failed", { zones: { released: false }, ready: true, readFailed: true }],
  ])("states the deadline's own clock alone with %s", async (_name, clock) => {
    const summary = await summaryOf(filing, clock);
    expect(summary).toHaveTextContent("Agency filing · Dec 18, 2026, 10:30 PM PST");
    expect(summary).not.toHaveTextContent("(");
    expect(summary).not.toHaveTextContent("EST");
  });

  it("states it alone in Spanish too until the reader's clock is known", async () => {
    const summary = await summaryOf(filing, null, "es");
    expect(summary).toHaveTextContent("Agency filing · 18 dic 2026, 10:30 p. m. PST");
    expect(summary).not.toHaveTextContent("(");
  });

  // While the group-zone switch is held the read answers { released: false }
  // and every group reads Eastern (docs/contracts/time-zones-per-group.md).
  it("keeps Eastern as the reader's clock while the group-zone switch is held", async () => {
    const summary = await summaryOf(filing, { zones: { released: false }, ready: true, readFailed: false });
    expect(summary).toHaveTextContent("Agency filing · Dec 18, 2026, 10:30 PM PST (Dec 19, 2026, 1:30 AM EST)");
  });

  it("uses delivered zones even while a later read of them is unanswered or failed", async () => {
    const summary = await summaryOf(filing, { ...zoned("America/Chicago"), ready: false, readFailed: true });
    expect(summary).toHaveTextContent("Dec 18, 2026, 10:30 PM PST (Dec 19, 2026, 12:30 AM CST)");
  });

  it.each([
    ["known", zoned("America/Chicago"), "Agency filing · Dec 19, 2026, 6:30 AM UTC (Dec 19, 2026, 12:30 AM CST)"],
    ["not known", null, "Agency filing · Dec 19, 2026, 6:30 AM UTC"],
  ])("labels a stored zone this device cannot read as UTC, the reader's clock %s", async (_name, clock, text) => {
    const summary = await summaryOf({ ...filing, time_zone: "Mars/Olympus_Mons" }, clock);
    expect(summary).toHaveTextContent(text);
    if (!clock) expect(summary).not.toHaveTextContent("(");
  });

  it("puts a deadline with no stored zone on the starting zone until the reader's clock is known", async () => {
    const summary = await summaryOf({ ...filing, time_zone: null });
    expect(summary).toHaveTextContent("Agency filing · Dec 19, 2026, 1:30 AM EST");
    expect(summary).not.toHaveTextContent("(");
  });
});

describe("Keep editing after the save already took the draft", () => {
  it("puts focus on the open tab, never on the page", async () => {
    const saving = deferred();
    const api = operationApi({ createCaseReminder: vi.fn(() => saving.promise) });
    render(panel(api));
    await ready();
    fireEvent.click(tab("Steps"));
    fireEvent.click(screen.getByRole("button", { name: "New reminder" }));
    type("Reminder", "Call the worker");
    type("Remind me", "2026-09-12T09:00");
    // Asked before the save: during one, the tabs hold without a question.
    fireEvent.click(tab("Signals"));
    const keep = screen.getByRole("button", { name: "Keep editing" });
    expect(keep).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Add reminder" }));
    await waitFor(() => expect(api.createCaseReminder).toHaveBeenCalledTimes(1));
    await act(async () => saving.resolve({}));
    await waitFor(() => expect(screen.getByLabelText("Reminder")).toHaveValue(""));
    expect(unsavedFields(screen.getByRole("tabpanel"))).toEqual([]);

    fireEvent.click(keep);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(selectedTab()).toBe(tab("Steps"));
    expect(tab("Steps")).toHaveFocus();
    expect(document.body).not.toHaveFocus();
  });
});
