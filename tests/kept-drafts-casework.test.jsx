// Part 4 of #15831, casework: every form below passes the same table. A menu
// press keeps its words and brings them back without a question; a change of
// hat, chapter or person asks once, by name; the next person finds it empty;
// nothing reaches storage or the address; a save, or typing the words back
// out, leaves nothing to ask about.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdministrativeEvidencePanel } from "../src/components/AdministrativeEvidencePanel.jsx";
import { CaseBulkActions, CaseSelectBox } from "../src/components/CaseBulkActions.jsx";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { CaseworkOperationsPanel } from "../src/components/CaseworkOperationsPanel.jsx";
import { StewardAppointmentsPanel } from "../src/components/StewardAppointmentsPanel.jsx";
import { CaseHandoff } from "../src/features/caseHandoff/CaseHandoff.jsx";
import { StewardAway } from "../src/features/caseNotes/StewardAway.jsx";
import { StewardCaseNoteForm } from "../src/features/caseNotes/StewardCaseNotes.jsx";
import { PeopleWaitingPage } from "../src/features/intakeQueue/PeopleWaitingPage.jsx";
import { TopicUpdatePanel } from "../src/features/intakeQueue/TopicUpdatePanel.jsx";
import { MemberContactLog } from "../src/features/memberContacts/MemberContactLog.jsx";
import { easternDay } from "../src/lib/easternTime.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { StewardCaseDialog, StewardView } from "../src/views/StewardView.jsx";

afterEach(() => { cleanup(); told.mockClear(); vi.restoreAllMocks(); localStorage.clear(); sessionStorage.clear(); window.history.replaceState({}, "", "/"); });
const later = () => { let done, fail; const promise = new Promise((resolve, reject) => { done = resolve; fail = reject; }); return { promise, done, fail }; };
const question = () => screen.queryByRole("dialog", { name: /^(Discard unsaved changes to|¿Descartar)/ });
const answer = (name) => fireEvent.click(within(question()).getByRole("button", { name }));
const told = vi.fn();
function App({ scope = "one", lang = "en", onKeeper, children }) {
  const keeper = useKeeper(scope);
  onKeeper?.(keeper);
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper} onNotice={told}>{children}</KeptDraftsProvider></LanguageProvider>;
}
const scopeChange = () => { let allowed; act(() => { allowed = allowWorkspaceNavigation("/m/x", { scopeChange: true, retry: () => {} }); }); return allowed; };
const type = (field, value) => fireEvent.change(field, { target: { value } });
const find = (selector) => waitFor(() => { const node = document.querySelector(selector); if (!node) throw new Error(`no ${selector}`); return node; });
const press = (name) => fireEvent.click(screen.getByRole("button", { name }));
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const WORDS = "Words only this person typed";

const item = { id: "c1", reference: "GR-1", title: "Overtime", memberName: "Lena Ortiz", subjectUserId: "m1", step: "Step 1", caseType: "Pay", updates: [], updatesTotal: 0 };
const flag = { id: "f1", caseId: "c1", source: "member_report", incidentOn: easternDay(), ulpDeadline: null, windowDays: 180, status: "open", note: null };
const ulp = (more = {}) => ({ listCaseRetaliationFlags: vi.fn(async () => ({ enabled: true, windowDays: 180, warningDays: 30, criticalDays: 7, flags: [flag] })),
  flagRetaliationIncident: vi.fn(async () => ({})), reviewRetaliationFlag: vi.fn(async () => ({})), ...more });
const requests = (more = {}) => ({ listInformationRequests: vi.fn(async () => ({ state: "ready", rows: [{ id: "r1", asked: "The overtime list", sentOn: "2026-12-01", dueOn: "2026-12-10", status: "open", files: [] }] })),
  logInformationRequest: vi.fn(async () => ({})), answerInformationRequest: vi.fn(async () => ({})), ...more });
const appointment = { id: "a1", memberName: "Jordan Mills", type: "office_hours", durationMinutes: 30, startsAt: "2036-08-06T13:30:00Z", endsAt: "2036-08-06T14:00:00Z", status: "confirmed", reasonCategory: "discipline", routedVia: "steward" };
const appointments = (more = {}) => ({
  loadAppointments: vi.fn(async () => ({ schedule: { timezone: "America/New_York", minNoticeMinutes: 240, bufferBeforeMinutes: 10, bufferAfterMinutes: 10, maxPerDay: 6, accepting: true },
    windows: [{ id: "w1", weekday: 2, startMinute: 540, endMinute: 720 }], blackouts: [], connections: [], upcoming: [appointment], recent: [], stats: {} })),
  loadNotes: vi.fn(async () => new Map([["a1", "Stored note"]])), setNote: vi.fn(async () => ({})), setSchedule: vi.fn(async () => ({})), setWindows: vi.fn(async () => ({})),
  loadScheduleDetails: vi.fn(async () => ({ title: "Office hours" })), setScheduleDetails: vi.fn(async () => ({})), ...more });
const waitingRow = { id: "1a7a0000-0000-4000-8000-000000000001", kind: "updates", email: "alex@example.org", name: "Alex Fixtureperson", topic: null, locale: "en", organizationName: null, role: null, state: null, phone: null,
  note: null, status: "new", operatorNote: "", statusChangedAt: null, lastSubmittedAt: "2026-11-18T15:00:00Z", createdAt: "2026-11-17T23:30:00Z" };
const intake = (note = vi.fn()) => vi.fn(async (action, payload) => {
  if (action === "list") return { requests: [waitingRow], hasMore: false };
  if (action === "note") { await note(payload); return { updated: true, request: { ...waitingRow, operatorNote: payload.note } }; }
  return { today: "2026-11-18", counts: [], topics: [], updatePeople: 0, daily: [] };
});
const evidence = (more = {}) => ({ loadAdministrativeEvidence: vi.fn(async () => ({
  fieldNoteBlocks: [{ id: "b1", issueKey: "safety", sourceTitle: "Log", sourceType: "document", provenance: "Record", annotation: "", packetState: "included", body: "Text" }],
  packets: [], actions: [{ targetKind: "field_note_block", actionKey: "exclude", label: "Exclude" }], actionTargets: [], history: [], hasNext: {} })),
addFieldNoteEvidence: vi.fn(async () => ({})), draftFieldNotePacket: vi.fn(async () => ({})), executeAdministrativeObjectAction: vi.fn(async () => ({})), ...more });
const procedures = (more = {}) => ({ listProcedures: vi.fn(async () => ({ procedures: [], holidays: [{ holiday_date: "2026-12-25", label: "Saved holiday" }] })),
  saveProcedure: vi.fn(async () => null), setHolidays: vi.fn(async () => ({})), ...more });
const reviewDesk = { kpis: {}, queue: [], caseload: [], threads: [], broadcasts: [], formsInbox: [{ id: "form-1", templateKey: "grievance", memberName: "Jordan Mills", userId: "m2", status: "submitted", submittedAt: "2026-08-12T12:00:00Z", answers: {}, cosigners: [] }] };

// The case tools of one case: each write form opens from its button on a tab.
const toolsData = (more = {}) => ({ scope: { id: "c1", organization_id: "o", chapter_id: "ch", title: "Overtime", step: "Step 2", status: "active", is_restricted: false, time_zone: "America/New_York" },
  strength: [], deadlines: [{ id: "d1", label: "Answer", kind: "response", due_at: "2030-01-01T12:00:00Z", status: "active", extensions: [] }], checklists: [], transitions: [], alerts: [],
  management: [{ id: "g1", category: "other", occurred_at: "2026-12-01T12:00:00Z", summary: "Example", casework_management_people: { display_name: "Pat Example" }, casework_management_addenda: [] }],
  retaliation: [], links: [], reminders: [], accessGrants: [], ...more });
const OTHER_CASE = { id: "c2", chapterId: "ch", reference: "GR-2", title: "Lockers" };
const toolForm = (form, asks, spanish, { tab, open, field, method, dates = [], data = {}, more = {} }) => {
  const day = (value) => { for (const name of dates) type(document.querySelector(`.cwk-panel [name=${name}]`), value); };
  return { form: `${form} in the case tools`, asks, spanish, field,
    page: ({ save, api }) => <CaseworkOperationsPanel caseId="c1" caseOptions={[OTHER_CASE]} api={api({ loadCaseworkCase: vi.fn(async () => toolsData(data)), ...more, [method]: save })} />,
    start: async () => {
      fireEvent.click(await screen.findByRole("tab", { name: tab }));
      const button = await screen.findByRole("button", { name: open });
      if (button.getAttribute("aria-expanded") === "false") fireEvent.click(button);
      day("2030-02-01T12:00");
    },
    clear: () => day(""), save: () => fireEvent.submit(document.querySelector(field).form) };
};
const TOOL_FORMS = [
  toolForm("a new title", "the new title of an issue", "el nuevo título de un asunto", { tab: "Overview", open: "Change the title", field: "[name=title]", method: "renameCase" }),
  toolForm("a deadline", "your new deadline", "tu nuevo plazo", { tab: "Steps", open: "New deadline", field: "[name=label]", method: "createCaseDeadline", dates: ["dueAt"] }),
  toolForm("an extension request", "your extension request", "tu solicitud de prórroga", { tab: "Steps", open: /^Extension request/, field: "[name=extensionReason]", method: "requestDeadlineExtension", dates: ["extensionDate"] }),
  toolForm("a reminder", "your new reminder", "tu nuevo recordatorio", { tab: "Steps", open: "New reminder", field: "[name=title]", method: "createCaseReminder", dates: ["remindAt"] }),
  toolForm("an alert", "your new alert", "tu nueva alerta", { tab: "Signals", open: "New alert", field: "[name=message]", method: "createCaseAlert" }),
  toolForm("an observation", "your new observation", "tu nueva observación", { tab: "Signals", open: "New observation", field: "[name=summary]", method: "logManagementBehavior", dates: ["occurredAt"] }),
  toolForm("a correction to an observation", "your correction or context", "tu corrección o contexto", { tab: "Signals", open: /^Correction or context/, field: "[name=addendum]", method: "addManagementAddendum" }),
  toolForm("a reason for restricting access", "your reason for restricting access", "tu motivo para restringir el acceso", { tab: "Access", open: "Restrict access to this issue", field: "[name=reason]", method: "setCaseRestriction" }),
  toolForm("a reason for giving access", "your reason for giving access", "tu motivo para dar acceso", { tab: "Access", open: "Give someone access", field: "[name=grantReason]", method: "grantCaseAccess", data: { scope: { ...toolsData().scope, is_restricted: true } } }),
];

// The casework hub, with one bargaining table and one report pattern.
const hubData = (pattern = {}) => ({ drafts: [], templates: [], workspaces: [{ id: "w1", title: "Contract talks", status: "planning", proposals: [], events: [] }],
  patterns: [{ id: "p1", subject_label: "Pat Example", report_count: 3, status: "open", disposition: null, reviewed_at: null, reviewed_by: null, casework_retaliation_pattern_notes: [], ...pattern }] });
const hubForm = (form, asks, spanish, { field, method, others = [] }) => {
  const box = () => document.querySelector(field);
  const fill = (word) => { for (const [name, value] of others) type(box().form.querySelector(`[name=${name}]`), word && value); };
  return { form: `${form} in the casework hub`, asks, spanish, field,
    page: ({ save, api }) => <CaseworkHubPanel chapterId="ch" viewerId="s1" api={api({ loadCaseworkHub: vi.fn(async () => hubData()), createChecklistTemplate: vi.fn(), scanRetaliationPatterns: vi.fn(), [method]: save })} />,
    start: async () => { await find(field); fill(true); }, clear: () => fill(""), save: () => fireEvent.submit(box().form) };
};
const HUB_FORMS = [
  hubForm("a bargaining proposal", "your bargaining proposal", "tu propuesta de negociación", { field: "#casework-hub-bargaining textarea[data-bargaining=proposal]", method: "addBargainingProposal", others: [["title", "Night shift pay"]] }),
  hubForm("a live update", "your live update", "tu actualización en vivo", { field: "#casework-hub-bargaining textarea[data-bargaining=update]", method: "addBargainingEvent" }),
  hubForm("a bargaining workspace", "your new bargaining workspace", "tu nuevo espacio de negociación", { field: "#casework-hub-bargaining form:has([name=startsAt]) [name=title]", method: "createBargainingWorkspace" }),
  hubForm("the review of a report pattern", "your review of Pat Example", "tu revisión de Pat Example", { field: "#casework-hub-patterns textarea[name=note]", method: "reviewRetaliationPattern" }),
];

// One note or outcome for several cases, above a list that keeps the ticks.
const bulkRows = (count) => Array.from({ length: count }, (_, index) => ({ id: `b${index + 1}`, reference: `GR-${index + 1}`, title: `Issue ${index + 1}`, step: "Step 1", status: "active" }));
function BulkDesk({ api, rows }) {
  const { t } = useLang();
  const [selection, setSelection] = useState([]);
  return <><CaseBulkActions rows={rows} visibleIds={rows.map((row) => row.id)} selection={selection} onSelectionChange={setSelection} api={api} t={t} />
    {rows.map((row) => <CaseSelectBox key={row.id} id={row.id} selection={selection} onSelectionChange={setSelection} label={`Select ${row.reference}`} />)}</>;
}
const ONE_CASE = bulkRows(1);
const bulkForm = (form, asks, spanish, { open, field, method }) => ({ form, asks, spanish, field,
  page: ({ save, api }) => <BulkDesk rows={ONE_CASE} api={api({ advanceCaseStep: vi.fn(async () => ({})), addCaseNote: vi.fn(), getCaseProcedure: vi.fn(async () => ({ steps: [{ key: "step_1", label: "Step 1" }, { key: "step_2", label: "Step 2" }], current: "step_1", allowedNext: [{ key: "step_2", label: "Step 2" }] })), [method]: save })} />,
  start: async () => {
    const box = await screen.findByRole("checkbox", { name: "Select GR-1" });
    if (!box.checked) fireEvent.click(box);
    const button = screen.getByRole("button", { name: open });
    if (button.getAttribute("aria-pressed") === "false") await act(async () => { fireEvent.click(button); });
  },
  save: async () => { await settle(); fireEvent.submit(document.querySelector(field).form); } });
const BULK_FORMS = [
  bulkForm("a note for several issues", "your note for several issues", "tu nota para varios asuntos", { open: "Add note", field: ".case-bulk [name=note]", method: "addCaseNote" }),
];

// `start` opens the form, `field` is the box, `again` opens it after a return
// when the page does not (a form in a window opens with its window).
const FORMS = [
  { form: "the committee member's case note", asks: "your note on issue GR-1", spanish: "tu nota del asunto GR-1",
    page: ({ save }) => <StewardCaseNoteForm caseId="c1" caseReference="GR-1" onAdd={save} />, field: "textarea[name=note]", save: () => press("Save note") },
  { form: "a contact with a member", asks: "your contact with a worker", spanish: "tu contacto con un trabajador",
    page: ({ save, api }) => <MemberContactLog api={api({ loadMemberContacts: vi.fn(async () => ({ canLog: true, contacts: [] })), logMemberContact: save })} memberId="m1" caseId="c1" />,
    start: async () => { await find(".member-contact-log__form textarea"); type(document.querySelector(".member-contact-log__form input:not([type])"), "Schedule"); },
    clear: () => type(document.querySelector(".member-contact-log__form input:not([type])"), ""), field: ".member-contact-log__form textarea", save: () => press("Log contact") },
  { form: "the handoff while away", asks: "your away coverage", spanish: "tu cobertura por ausencia",
    page: ({ save, api }) => <StewardAway client={api({ rpc: vi.fn(async (name, args) => (name === "save_steward_away" ? { data: await save(args) ?? true } : { data: { periods: [], candidates: [{ id: "b", name: "Jordan" }], dates: [] } })) })} chapter="a" zone="America/New_York" staff />,
    start: async () => { type(await find("select[name=cover]"), "b"); type(document.querySelector("[name=start]"), "2030-03-09T12:00"); type(document.querySelector("[name=end]"), "2030-03-11T12:00"); },
    clear: () => { type(document.querySelector("select[name=cover]"), ""); type(document.querySelector("[name=start]"), ""); type(document.querySelector("[name=end]"), ""); },
    field: "textarea[name=note]", save: () => fireEvent.submit(document.querySelector("textarea[name=note]").form) },
  { form: "the offer to hand off an issue", asks: "your offer to hand off an issue", spanish: "tu oferta de traspasar un asunto",
    page: ({ save, api }) => <CaseHandoff caseId="c1" client={api({ rpc: vi.fn(async (name, args) => (name === "save_case_handoff" ? { data: { status: "pending", ...await save(args) } }
      : { data: { mine: true, blocked: null, pending: null, notes: [], candidates: [{ id: "b", name: "Jordan", open: 2 }], reminders: 0 } })) })} />,
    start: async () => { const button = await screen.findByRole("button", { name: "Choose another committee member" }); fireEvent.click(button); type(document.querySelector("[name=handoff-to]"), "b"); },
    clear: () => type(document.querySelector("[name=handoff-to]"), ""), field: "textarea[name=handoff-note]", save: () => press("Offer the issue") },
  { form: "the private note on a booking", asks: "your private note on the one-on-one with Jordan Mills", spanish: "tu nota privada sobre la reunión individual con Jordan Mills", untyped: "Stored note",
    page: ({ save, api }) => <StewardAppointmentsPanel api={api(appointments({ setNote: save }))} onNotice={vi.fn()} />,
    start: async () => { fireEvent.click(await screen.findByRole("button", { name: /private note.*booking with Jordan Mills/i })); await waitFor(() => expect(document.querySelector(".cwk-booking-note textarea")).toHaveValue("Stored note")); },
    ready: () => waitFor(() => expect(document.querySelector(".cwk-booking-note textarea")).toBeEnabled()), field: ".cwk-booking-note textarea", save: () => press("Save note") },
  { form: "the committee member's availability", asks: "your availability", spanish: "tu disponibilidad", untyped: "Office hours",
    page: ({ save, api }) => <StewardAppointmentsPanel api={api(appointments({ setScheduleDetails: save }))} onNotice={vi.fn()} />, window: "Availability",
    start: async () => fireEvent.click(await screen.findByRole("button", { name: "Availability" })), field: "[name=bookingTitle]", save: () => press("Save availability") },
  { form: "the operator's note on a person waiting", asks: "your note on Alex Fixtureperson", spanish: "tu nota sobre Alex Fixtureperson",
    page: ({ save, api }) => <PeopleWaitingPage requestReview={api(intake(save))} />, field: ".xus-verifier-items textarea", save: () => press("Save note") },
  { form: "an email update", asks: "“Meeting on Monday”", spanish: "«Meeting on Monday»",
    page: ({ save, api }) => <TopicUpdatePanel requestSend={api(vi.fn(async (action, payload) => {
      if (action === "overview") return { topics: [{ topic: "chapter_updates", recipients: 2, sentToday: false }], mail: { ready: true, missing: [] }, sends: [] };
      if (action === "test") return { delivered: true, send: { id: "t1" } };
      return save(payload);
    }))} />,
    start: async () => { await screen.findByRole("option", { name: /2/ }); type(await find("input[type=text]"), "Meeting on Monday"); }, clear: () => type(document.querySelector("input[type=text]"), ""), field: "textarea",
    save: async () => {
      await screen.findByRole("option", { name: /2/ });
      press("Send a test to me");
      fireEvent.click(await waitFor(() => { const send = screen.getByRole("button", { name: /^Send to 2/ }); if (send.getAttribute("aria-disabled")) throw new Error("not yet"); return send; }));
      press("Yes, send it");
    } },
  { form: "a field note in Evidence", asks: "your field note", spanish: "tu nota de campo",
    page: ({ save, api }) => <AdministrativeEvidencePanel api={api(evidence({ addFieldNoteEvidence: save }))} />, field: ".xus-admin-evidence__workspace form textarea",
    save: () => fireEvent.submit(document.querySelector(".xus-admin-evidence__workspace form")) },
  { form: "the note on a form under review", asks: "your note on the form from Jordan Mills", spanish: "tu nota sobre el formulario de Jordan Mills",
    page: ({ save, api }) => <StewardView data={{ member: { id: "s1" } }} api={api({ loadDesk: vi.fn(async () => reviewDesk), returnForm: (id, note) => save(id, note) })} onNotice={vi.fn()} />, window: "form",
    start: async () => fireEvent.click(await screen.findByRole("button", { name: /Jordan Mills/ })), field: ".app-dialog textarea", save: () => press("Return with note") },
];

describe.each([...FORMS, ...TOOL_FORMS, ...HUB_FORMS, ...BULK_FORMS])("$form", ({ asks, spanish, page, start = async () => {}, ready = async () => {}, clear = () => {}, field, save, untyped = "", window: inWindow }) => {
  // One API for all visits, as in the app: a page that comes back reads again.
  const setup = (work = vi.fn(async () => ({}))) => {
    let made;
    const api = (value) => (made ??= value);
    return { work, shown: (scope, lang) => <App scope={scope} lang={lang}>{page({ save: work, api })}</App>, away: (scope, lang) => <App scope={scope} lang={lang}><p>Messages</p></App> };
  };
  const box = async () => { const node = await find(field); await ready(); return document.querySelector(field) ?? node; };
  const write = async (words = WORDS) => { await start(); type(await box(), words); };
  const back = async () => { if (inWindow) await start(); return box(); };

  it("comes back after a menu press, asks by name before a change of scope, and is empty for the next person", async () => {
    const { shown, away } = setup();
    const { rerender } = render(shown());
    await write();
    rerender(away());
    expect(question()).toBeNull();
    rerender(shown());
    expect(await back()).toHaveValue(WORDS);
    rerender(away());
    expect(scopeChange()).toBe(false);
    expect(question()).toHaveAccessibleName(`Discard unsaved changes to ${asks}?`);
    answer("Cancel");
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.location.href, window.history.state])).not.toContain(WORDS);
    rerender(shown("two"));
    await settle();
    expect(document.body.innerHTML).not.toContain(WORDS);
    expect([...document.querySelectorAll("input, textarea")].map((node) => node.value)).not.toContain(WORDS);
    await start();
    expect(await box()).toHaveValue(untyped);
    clear();
    rerender(away("two"));
    expect(scopeChange()).toBe(true);
    // The first person's words are gone for good, also on a way back.
    rerender(shown("one"));
    await settle();
    expect([...document.querySelectorAll("input, textarea")].map((node) => node.value)).not.toContain(WORDS);
  });

  it("is emptied while it stays on screen for another person, chapter or hat", async () => {
    const { shown } = setup();
    const { rerender } = render(shown());
    await write();
    rerender(shown("two"));
    await settle();
    expect([...document.querySelectorAll("input, textarea")].map((node) => node.value)).not.toContain(WORDS);
  });

  it("asks in Spanish", async () => {
    const { shown, away } = setup();
    const { rerender } = render(shown());
    await write();
    rerender(shown("one", "es"));
    rerender(away("one", "es"));
    expect(scopeChange()).toBe(false);
    expect(question()).toHaveAccessibleName(expect.stringContaining(spanish));
  });

  it("asks nothing once the words are typed back out", async () => {
    const { shown, away } = setup();
    const { rerender } = render(shown());
    await write();
    type(await box(), untyped);
    clear();
    expect(scopeChange()).toBe(true);
    rerender(away());
    expect(scopeChange()).toBe(true);
  });

  it("asks nothing after a save, and keeps the words of a save that failed", async () => {
    const work = vi.fn().mockRejectedValueOnce(Object.assign(new Error("Failed to fetch"), { code: "" })).mockResolvedValue({});
    const { shown, away } = setup(work);
    const { rerender } = render(shown());
    await write();
    await save(); await settle();
    await waitFor(() => expect(work).toHaveBeenCalledTimes(1));
    await settle();
    rerender(away());
    rerender(shown());
    expect(await back()).toHaveValue(WORDS);
    const again = screen.queryByRole("button", { name: "Check again" });
    if (again) { await act(async () => { fireEvent.click(again); }); await screen.findByRole("button", { name: "Try again" }); }
    await save(); await settle();
    await waitFor(() => expect(work).toHaveBeenCalledTimes(2));
    await settle();
    rerender(away());
    expect(scopeChange()).toBe(true);
  });

  it("says so and is empty when the save it left behind ends well", async () => {
    const answerOf = later();
    const { work, shown, away } = setup(vi.fn(() => answerOf.promise));
    const { rerender } = render(shown());
    await write();
    await save(); await settle();
    await waitFor(() => expect(work).toHaveBeenCalledTimes(1));
    rerender(away());
    expect(told).not.toHaveBeenCalled();
    await act(async () => { answerOf.done({}); });
    await settle();
    expect(told.mock.calls).toEqual([[`Saved: ${asks}.`, { failure: false }]]);
    expect(scopeChange()).toBe(true);
  });
});

describe("the committee member's case window", () => {
  const setup = () => {
    const api = { addStewardCaseNote: vi.fn(async () => ({})), loadMemberContacts: vi.fn(async () => ({ canLog: true, contacts: [] })), logMemberContact: vi.fn(async () => ({})) };
    const onClose = vi.fn();
    return { onClose, page: (scope) => <App scope={scope}><StewardCaseDialog item={item} actorId="s1" api={api} onNotice={vi.fn()} onClose={onClose} /></App>, away: <App><p>Messages</p></App> };
  };
  const note = () => document.querySelector("textarea[name=note]");
  const contact = () => find(".member-contact-log__form textarea");

  it("asks before it closes over a contact, which it used to drop, and drops both texts on a yes", async () => {
    const { page, away, onClose } = setup();
    const { rerender } = render(page());
    type(await contact(), WORDS);
    type(note(), WORDS);
    press("Close");
    await waitFor(() => expect(screen.getByRole("button", { name: "Discard and close" })).toBeVisible());
    expect(onClose).not.toHaveBeenCalled();
    press("Discard and close");
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(away);
    expect(scopeChange()).toBe(true);
    rerender(page());
    expect(await contact()).toHaveValue("");
    expect(note()).toHaveValue("");
  });

  it("asks as soon as it is open again with words from the last visit", async () => {
    const { page, away, onClose } = setup();
    const { rerender } = render(page());
    type(note(), WORDS);
    rerender(away);
    rerender(page());
    expect(note()).toHaveValue(WORDS);
    press("Close");
    await waitFor(() => expect(screen.getByRole("button", { name: "Keep editing" })).toHaveFocus());
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("the case tools", () => {
  const caseData = { scope: { id: "c1", organization_id: "o", chapter_id: "ch", title: "Overtime", step: "Step 2", status: "active", is_restricted: false, time_zone: "America/New_York" },
    strength: [], deadlines: [], checklists: [], transitions: [], alerts: [], management: [], retaliation: [], links: [], reminders: [], accessGrants: [] };
  const setup = () => {
    const api = { ...ulp(), createCaseAlert: vi.fn(async () => ({})), loadCaseworkCase: vi.fn(async () => caseData) };
    return { page: <App><CaseworkOperationsPanel caseId="c1" api={api} canManageAccess={false} /></App>, away: <App><p>Messages</p></App> };
  };
  const tab = (name) => screen.findByRole("tab", { name });
  const write = async () => {
    fireEvent.click(await tab("Signals"));
    fireEvent.click(await screen.findByRole("button", { name: /^New alert/ }));
    type(await find("textarea[name=message]"), WORDS);
  };

  it("open on the tab that holds the words of the last visit, with its form open", async () => {
    const { page, away } = setup();
    const { rerender } = render(page);
    await write();
    rerender(away);
    rerender(page);
    expect(await tab("Signals")).toHaveAttribute("aria-selected", "true");
    expect(await find("textarea[name=message]")).toHaveValue(WORDS);
  });

  it("drops words changed after a refused save on Discard and close", async () => {
    const api = { ...ulp({ createCaseAlert: vi.fn(async () => { throw Object.assign(new Error("refused"), { code: "22023" }); }) }), loadCaseworkCase: vi.fn(async () => caseData) };
    render(<App><CaseworkOperationsPanel caseId="c1" api={api} canManageAccess={false} /></App>);
    await write();
    fireEvent.submit(document.querySelector("textarea[name=message]").form);
    await waitFor(() => expect(api.createCaseAlert).toHaveBeenCalledTimes(1));
    await settle();
    type(document.querySelector("textarea[name=message]"), `${WORDS}, and more`);
    press(/^New alert/);
    press("Discard and close");
    expect(scopeChange()).toBe(true);
  });

  it.each(["Discard and open Steps", "Discard and close"])("drop the words for good on %s", async (discard) => {
    const { page, away } = setup();
    const { rerender } = render(page);
    await write();
    if (discard === "Discard and close") press(/^New alert/); else fireEvent.click(await tab("Steps"));
    press(discard);
    rerender(away);
    expect(scopeChange()).toBe(true);
    rerender(page);
    expect(await tab("Overview")).toHaveAttribute("aria-selected", "true");
    fireEvent.click(await tab("Signals"));
    fireEvent.click(await screen.findByRole("button", { name: /^New alert/ }));
    expect(await find("textarea[name=message]")).toHaveValue("");
  });
});

describe("the case tools, words that wait", () => {
  const panel = (api) => <App><CaseworkOperationsPanel caseId="c1" caseOptions={[OTHER_CASE]} api={api} /></App>;
  const away = <App><p>Messages</p></App>;
  const open = async (tab, name) => { fireEvent.click(await screen.findByRole("tab", { name: tab })); fireEvent.click(await screen.findByRole("button", { name })); };

  it("bring back a link with the case that was chosen for it", async () => {
    const linkCases = vi.fn(async () => ({}));
    const api = { loadCaseworkCase: vi.fn(async () => toolsData()), linkCases };
    const { rerender } = render(panel(api));
    await open("Signals", "Link another issue");
    type(document.querySelector("[name=targetCaseId]"), "c2");
    type(document.querySelector("[name=relationship]"), "Same supervisor");
    type(document.querySelector("[name=note]"), WORDS);
    rerender(away);
    rerender(panel(api));
    expect(await find("[name=relationship]")).toHaveValue("Same supervisor");
    expect(document.querySelector("[name=targetCaseId]")).toHaveValue("c2");
    fireEvent.submit(document.querySelector("[name=relationship]").form);
    await waitFor(() => expect(linkCases).toHaveBeenCalledWith("c1", "c2", "Same supervisor", WORDS));
    await settle();
    rerender(away);
    expect(scopeChange()).toBe(true);
  });

  it("keep two extension requests apart", async () => {
    const [first] = toolsData().deadlines;
    const api = { loadCaseworkCase: vi.fn(async () => toolsData({ deadlines: [first, { ...first, id: "d2", label: "Hearing" }] })), requestDeadlineExtension: vi.fn() };
    const { rerender } = render(panel(api));
    await open("Steps", /^Extension request.*Hearing/);
    type(document.querySelector("[name=extensionReason]"), WORDS);
    rerender(away);
    rerender(panel(api));
    expect(await find("[name=extensionReason]")).toHaveValue(WORDS);
    expect(document.querySelectorAll("[name=extensionReason]")).toHaveLength(1);
    expect(screen.getByRole("button", { name: /^Extension request.*Answer/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("still show an extension reason whose deadline somebody completed meanwhile", async () => {
    const [deadline] = toolsData().deadlines;
    let status = "active";
    const api = { loadCaseworkCase: vi.fn(async () => toolsData({ deadlines: [{ ...deadline, status }] })), requestDeadlineExtension: vi.fn() };
    const { rerender } = render(panel(api));
    await open("Steps", /^Extension request/);
    type(document.querySelector("[name=extensionReason]"), WORDS);
    rerender(away);
    status = "met";
    rerender(panel(api));
    expect(await find("[name=extensionReason]")).toHaveValue(WORDS);
  });

  it.each([
    ["restricting access", "Restrict access to this issue", "reason", false, "Access to this issue changed while you were writing, so this form is closed. What you wrote:"],
    ["giving access", "Give someone access", "grantReason", true, "Access to this issue changed while you were writing, so this form is closed. What you wrote:"],
  ])("show a reason for %s whose form somebody else closed, until it is discarded", async (_what, button, field, restricted, said) => {
    let now = restricted;
    const api = { loadCaseworkCase: vi.fn(async () => toolsData({ scope: { ...toolsData().scope, is_restricted: now } })), grantCaseAccess: vi.fn(), setCaseRestriction: vi.fn() };
    const { rerender } = render(panel(api));
    await open("Access", button);
    type(document.querySelector(`[name=${field}]`), WORDS);
    rerender(away);
    now = !restricted;
    rerender(panel(api));
    expect(await screen.findByText(said)).toBeVisible();
    expect(screen.getByText(WORDS)).toBeVisible();
    expect(document.querySelector(`[name=${field}]`)).toBeNull();
    expect(scopeChange()).toBe(false);
    answer("Cancel");
    press("Discard changes");
    expect(screen.queryByText(WORDS)).toBeNull();
    expect(scopeChange()).toBe(true);
  });
});

describe("the casework hub, words that wait", () => {
  const away = <App><p>Messages</p></App>;
  const hub = (api) => <App><CaseworkHubPanel chapterId="ch" viewerId="s1" api={api} /></App>;
  const note = () => find("#casework-hub-patterns textarea[name=note]");
  const disposition = () => document.querySelector("#casework-hub-patterns [name=disposition]");

  it("open the bargaining table they belong to and count again", async () => {
    const data = hubData();
    const tables = Array.from({ length: 12 }, (_, index) => ({ ...data.workspaces[0], id: `w${index + 1}`, title: `Table ${index + 1}` }));
    const api = { loadCaseworkHub: vi.fn(async () => ({ ...data, workspaces: tables })) };
    const { rerender } = render(hub(api));
    await screen.findByText("Table 1");
    press("Next");
    fireEvent.click(document.querySelector("[aria-describedby='casework-workspace-w12-title']"));
    type(await find("textarea[data-bargaining=update]"), WORDS);
    rerender(away);
    rerender(hub(api));
    const box = await find("textarea[data-bargaining=update]");
    expect(box).toHaveValue(WORDS);
    expect(box.closest("section")).toHaveTextContent("Table 12");
    await waitFor(() => expect(box).toHaveAccessibleDescription(expect.stringContaining(`${WORDS.length}/4000`)));
  });

  it.each([
    ["a bargaining proposal", "addBargainingProposal", "textarea[data-bargaining=proposal]", [["title", "Night shift pay"]]],
    ["a live update", "addBargainingEvent", "textarea[data-bargaining=update]", []],
    ["a new workspace", "createBargainingWorkspace", "form:has([name=startsAt]) [name=title]", []],
  ])("empty %s once it was saved, so a second press sends nothing, and keep what was typed meanwhile", async (_what, method, selector, others) => {
    const answers = [later(), later()];
    let calls = 0;
    const api = { loadCaseworkHub: vi.fn(async () => hubData()), createChecklistTemplate: vi.fn(), [method]: vi.fn(() => answers[calls++].promise) };
    render(hub(api));
    const box = await find(selector);
    const fill = (words) => { for (const [name, value] of others) fireEvent.input(box.form.querySelector(`[name=${name}]`), { target: { value } }); fireEvent.input(box, { target: { value: words } }); };
    fill(WORDS);
    await act(async () => { fireEvent.submit(box.form); });
    await act(async () => { answers[0].done({}); });
    await settle();
    expect(box).toBeInTheDocument();
    expect([...box.form.querySelectorAll("input, textarea")].map((node) => node.value).join("")).toBe("");
    expect(scopeChange()).toBe(true);
    fill(WORDS);
    await act(async () => { fireEvent.submit(box.form); });
    fireEvent.input(box, { target: { value: `${WORDS}, and more` } });
    await act(async () => { answers[1].done({}); });
    await settle();
    expect(box).toHaveValue(`${WORDS}, and more`);
    expect(scopeChange()).toBe(false);
    answer("Cancel");
  });

  it("never put an older review over one somebody else saved meanwhile without saying so", async () => {
    let stored = {};
    const api = { loadCaseworkHub: vi.fn(async () => hubData(stored)), scanRetaliationPatterns: vi.fn(), reviewRetaliationPattern: vi.fn(async () => ({})) };
    const { rerender } = render(hub(api));
    await note();
    type(disposition(), WORDS);
    rerender(away);
    stored = { status: "reviewed", disposition: "Theirs", reviewed_at: "2026-12-24T12:00:00Z", reviewed_by: "s2" };
    rerender(hub(api));
    await note();
    expect(disposition()).toHaveValue(WORDS);
    expect(document.querySelector("#casework-hub-patterns [role=alert]")).toHaveTextContent("Somebody changed this first");
    expect(document.querySelector("#casework-hub-patterns")).toHaveTextContent("Theirs");
  });

  it("say that a review was already saved when only its answer was lost", async () => {
    let stored = {};
    const answerOf = later();
    const api = { loadCaseworkHub: vi.fn(async () => hubData(stored)), scanRetaliationPatterns: vi.fn(), reviewRetaliationPattern: vi.fn(() => answerOf.promise) };
    const { rerender } = render(hub(api));
    type(await note(), WORDS);
    fireEvent.submit((await note()).form);
    await waitFor(() => expect(api.reviewRetaliationPattern).toHaveBeenCalledTimes(1));
    rerender(away);
    await act(async () => { answerOf.fail(new TypeError("Failed to fetch")); });
    await settle();
    stored = { reviewed_at: "2026-12-24T12:00:00Z", reviewed_by: "s1", casework_retaliation_pattern_notes: [{ id: "n1", body: WORDS }] };
    rerender(hub(api));
    expect(await screen.findByText("Your review was already saved.")).toBeVisible();
    expect(await note()).toHaveValue("");
    expect(scopeChange()).toBe(true);
  });
});

describe("words for several issues", () => {
  const rows = bulkRows(3);
  const away = <App><p>Messages</p></App>;
  const desk = (api, list = rows) => <App><BulkDesk rows={list} api={api} /></App>;
  const box = (name) => screen.getByRole("checkbox", { name: `Select ${name}` });
  const note = () => document.querySelector(".case-bulk [name=note]");
  const ticked = () => rows.map((row) => row.reference).filter((name) => screen.queryByRole("checkbox", { name: `Select ${name}` })?.checked);
  const write = (...names) => { for (const name of names) fireEvent.click(box(name)); press("Add note"); type(note(), WORDS); };
  const sent = (api) => api.addCaseNote.mock.calls.map(([id]) => id);

  it("stay while another case is ticked, and say where they are", () => {
    render(desk({ addCaseNote: vi.fn() }));
    write("GR-1");
    fireEvent.click(box("GR-2"));
    expect(note()).toBeNull();
    expect(screen.getByText(/What you wrote is still here\. Select the issues and press Add note to go on\./)).toBeVisible();
    press("Add note");
    expect(note()).toHaveValue(WORDS);
    expect(screen.queryByText(/still here/)).toBeNull();
    press("Add note");
    press("Discard changes");
    expect(screen.queryByText(/still here/)).toBeNull();
    expect(scopeChange()).toBe(true);
  });

  it("come back with their own cases ticked, also when the list is read later", async () => {
    const api = { addCaseNote: vi.fn(async () => ({})) };
    const { rerender } = render(desk(api));
    write("GR-1", "GR-3");
    rerender(away);
    rerender(desk(api, []));
    await settle();
    expect(note()).toBeNull();
    rerender(desk(api));
    await waitFor(() => expect(note()).toHaveValue(WORDS));
    expect(ticked()).toEqual(["GR-1", "GR-3"]);
    fireEvent.submit(note().form);
    await waitFor(() => expect(sent(api)).toEqual(["b1", "b3"]));
    await settle();
    rerender(away);
    expect(scopeChange()).toBe(true);
  });

  it("never go twice to a case that was saved after the person left", async () => {
    const second = later();
    const api = { addCaseNote: vi.fn((id) => (id === "b2" ? second.promise : Promise.resolve({}))) };
    const { rerender } = render(desk(api));
    write("GR-1", "GR-2", "GR-3");
    await act(async () => { fireEvent.submit(note().form); });
    await waitFor(() => expect(sent(api)).toEqual(["b1", "b2"]));
    rerender(away);
    rerender(desk(api));
    await settle();
    // Nothing is ticked while that run still goes on.
    expect(ticked()).toEqual([]);
    await act(async () => { second.fail(Object.assign(new Error("refused"), { code: "42501" })); });
    await waitFor(() => expect(sent(api)).toEqual(["b1", "b2", "b3"]));
    await waitFor(() => expect(note()).toHaveValue(WORDS));
    expect(ticked()).toEqual(["GR-2"]);
  });

  // The Steward's page keeps its ticks while the list gives way to the board.
  function KeepsTicks({ api, on }) {
    const { t } = useLang();
    const [selection, setSelection] = useState([]);
    return <>{on && <CaseBulkActions rows={rows} visibleIds={rows.map((row) => row.id)} selection={selection} onSelectionChange={setSelection} api={api} t={t} />}
      {rows.map((row) => <CaseSelectBox key={row.id} id={row.id} selection={selection} onSelectionChange={setSelection} label={`Select ${row.reference}`} />)}</>;
  }
  it.each([
    ["ends with a refusal", (last) => last.fail(Object.assign(new Error("refused"), { code: "42501" })), ["GR-2"]],
    ["saves them all", (last) => last.done({}), []],
  ])("wait for a run that still goes on behind the board, and it %s", async (_what, end, left) => {
    const second = later();
    const api = { addCaseNote: vi.fn((id) => (id === "b2" ? second.promise : Promise.resolve({}))) };
    const page = (on) => <App><KeepsTicks api={api} on={on} /></App>;
    const { rerender } = render(page(true));
    write("GR-1", "GR-2", "GR-3");
    await act(async () => { fireEvent.submit(note().form); });
    await waitFor(() => expect(sent(api)).toEqual(["b1", "b2"]));
    rerender(page(false));
    rerender(page(true));
    await settle();
    expect(screen.getByText("What you sent for several issues is still being saved. Wait until it is done before you send more.")).toBeVisible();
    expect(screen.queryByText(/still here/)).toBeNull();
    const open = screen.getByRole("button", { name: "Add note" });
    expect(open).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(open);
    expect(note()).toBeNull();
    await act(async () => { end(second); });
    await waitFor(() => expect(sent(api)).toEqual(["b1", "b2", "b3"]));
    await settle();
    expect(screen.queryByText(/still being saved/)).toBeNull();
    expect(ticked()).toEqual(left);
    if (left.length) { expect(note()).toHaveValue(WORDS); return; }
    expect(note()).toBeNull();
    expect(scopeChange()).toBe(true);
  });

  it("say where they are when none of their cases is in the list any more", async () => {
    const api = { addCaseNote: vi.fn() };
    const { rerender } = render(desk(api));
    write("GR-3");
    rerender(away);
    rerender(desk(api, rows.slice(0, 2)));
    await settle();
    expect(ticked()).toEqual([]);
    expect(screen.getByText(/What you wrote is still here/)).toBeVisible();
    press("Discard changes");
    expect(scopeChange()).toBe(true);
  });

  it("go to each case under its own key, the same one until that case has them", async () => {
    let answers = 0;
    const api = {
      addCaseNote: vi.fn(async (id) => { if (id === "b2" && (answers += 1) < 3) throw new TypeError("Failed to fetch"); return {}; }),
      loadCaseHistory: vi.fn(async () => ({ rows: [{ kind: "note", details: { body: "Something else" }, at: new Date().toISOString() }] })),
    };
    const { rerender } = render(desk(api));
    write("GR-1", "GR-2");
    const run = async () => { await act(async () => { fireEvent.submit(note().form); }); await settle(); };
    await run();
    await waitFor(() => expect(ticked()).toEqual(["GR-2"]));
    rerender(away);
    rerender(desk(api));
    await waitFor(() => expect(note()).toHaveValue(WORDS));
    await run();
    await run();
    await waitFor(() => expect(sent(api)).toEqual(["b1", "b2", "b2", "b2"]));
    const [first, second, third, fourth] = api.addCaseNote.mock.calls.map((args) => args[2]);
    expect(first).toMatch(/^[\da-f-]{36}$/);
    expect(second).not.toBe(first);
    expect([third, fourth]).toEqual([second, second]);
    // The same words once more, on purpose: a note of its own.
    await waitFor(() => expect(ticked()).toEqual([]));
    write("GR-2");
    await run();
    expect(api.addCaseNote.mock.calls[4][2]).not.toBe(second);
  });

  it("come back for the cases that were refused, not for those that were saved", async () => {
    const api = { addCaseNote: vi.fn(async (id) => { if (id === "b2") throw Object.assign(new Error("refused"), { code: "42501" }); return {}; }) };
    const { rerender } = render(desk(api));
    write("GR-1", "GR-2");
    await act(async () => { fireEvent.submit(note().form); });
    await waitFor(() => expect(sent(api)).toEqual(["b1", "b2"]));
    await settle();
    expect(note()).toHaveValue(WORDS);
    rerender(away);
    rerender(desk(api));
    await waitFor(() => expect(note()).toHaveValue(WORDS));
    expect(ticked()).toEqual(["GR-2"]);
  });

  it("do not untick what somebody chose before the list was complete", async () => {
    const api = { addCaseNote: vi.fn() };
    const { rerender } = render(desk(api));
    write("GR-3");
    rerender(away);
    rerender(desk(api, rows.slice(0, 2)));
    await settle();
    fireEvent.click(box("GR-1"));
    rerender(desk(api));
    await settle();
    expect(ticked()).toEqual(["GR-1"]);
    press("Add note");
    expect(note()).toHaveValue(WORDS);
  });
});

describe("a run over several cases that was saved for some of them only (#16240)", () => {
  const rows = bulkRows(3);
  const refused = () => Object.assign(new Error("refused"), { code: "42501" });
  const lost = () => new TypeError("Failed to fetch");
  const now = () => new Date().toISOString();
  const event = (more = {}) => ({ event_id: "x", kind: "coordinator", at: now(), details: {}, ...more });
  const noteEvent = (at = now()) => event({ kind: "note", at, details: { body: WORDS } });
  const box = (name) => screen.getByRole("checkbox", { name: `Select ${name}` });
  const ticked = () => rows.map((row) => row.reference).filter((name) => box(name).checked);
  const field = (name) => document.querySelector(`.case-bulk [name=${name}]`);
  const sent = (write) => write.mock.calls.map(([id]) => id);
  const again = () => act(async () => { fireEvent.submit(field("note").form); });
  const send = async (api, lang = "en") => {
    render(<App lang={lang}><BulkDesk rows={rows} api={api} /></App>);
    for (const row of rows) fireEvent.click(box(row.reference));
    fireEvent.click(document.querySelector(".case-bulk__actions button:last-of-type"));
    type(field("note"), WORDS);
    await again();
    await settle();
  };

  it("keeps only the refused case selected, names it, and never writes the note twice", async () => {
    let first = true;
    const addCaseNote = vi.fn(async (id) => { if (id === "b2" && first) { first = false; throw refused(); } return {}; });
    await send({ addCaseNote });
    expect(ticked()).toEqual(["GR-2"]);
    expect(field("note")).toHaveValue(WORDS);
    expect(document.querySelector(".case-bulk__failures")).toHaveTextContent(/GR-2/);
    expect(document.querySelectorAll(".case-bulk__failures li")).toHaveLength(1);
    await again();
    await settle();
    expect(sent(addCaseNote)).toEqual(["b1", "b2", "b3", "b2"]);
    expect(ticked()).toEqual([]);
    expect(scopeChange()).toBe(true);
  });

  it("counts a note whose answer was lost as saved once the case shows it", async () => {
    const addCaseNote = vi.fn(async (id) => { if (id === "b2") throw lost(); return {}; });
    const loadCaseHistory = vi.fn(async () => ({ rows: [noteEvent(), event()] }));
    await send({ addCaseNote, loadCaseHistory });
    expect(loadCaseHistory).toHaveBeenCalledExactlyOnceWith("b2");
    expect(ticked()).toEqual([]);
    expect(document.querySelector(".case-bulk__failures")).toBeNull();
    expect(scopeChange()).toBe(true);
  });

  it.each([["en", "This was not saved. You can try again."], ["es", "Esto no se guardó. Puedes volver a intentarlo."]])("says that it was not saved when the case does not show it (%s)", async (lang, said) => {
    const addCaseNote = vi.fn(async (id) => { if (id === "b2") throw lost(); return {}; });
    await send({ addCaseNote, loadCaseHistory: vi.fn(async () => ({ rows: [event()] })) }, lang);
    expect(ticked()).toEqual(["GR-2"]);
    expect(document.querySelector(".case-bulk__failures")).toHaveTextContent(`GR-2 — ${said}`);
  });

  it.each([
    ["the case cannot be read", async () => { throw lost(); }],
    ["the case shows nothing at all", async () => ({ rows: [] })],
    ["the same words are there from long ago", async () => ({ rows: [noteEvent("2026-01-01T00:00:00Z")] })],
  ])("reads the case again before the next try when %s", async (_what, unclear) => {
    const addCaseNote = vi.fn(async (id) => { if (id === "b2") throw lost(); return {}; });
    const loadCaseHistory = vi.fn(unclear);
    await send({ addCaseNote, loadCaseHistory });
    expect(ticked()).toEqual(["GR-2"]);
    expect(document.querySelector(".case-bulk__failures")).toHaveTextContent("We couldn't confirm this note was saved.");
    // Still unclear: nothing is sent.
    await again(); await settle();
    expect(sent(addCaseNote)).toEqual(["b1", "b2", "b3"]);
    expect(ticked()).toEqual(["GR-2"]);
    loadCaseHistory.mockImplementation(async () => ({ rows: [noteEvent()] }));
    await again(); await settle();
    expect(sent(addCaseNote)).toEqual(["b1", "b2", "b3"]);
    expect(ticked()).toEqual([]);
  });

  it("sends again once the case shows that the lost note is not there", async () => {
    let answers = false;
    const addCaseNote = vi.fn(async (id) => { if (id === "b2" && !answers) throw lost(); return {}; });
    const loadCaseHistory = vi.fn(async () => { throw lost(); });
    await send({ addCaseNote, loadCaseHistory });
    answers = true;
    loadCaseHistory.mockImplementation(async () => ({ rows: [event()] }));
    await again(); await settle();
    expect(sent(addCaseNote)).toEqual(["b1", "b2", "b3", "b2"]);
    expect(ticked()).toEqual([]);
  });

  it("looks once more before it sends again, for a note that arrives after the first look", async () => {
    const addCaseNote = vi.fn(async (id) => { if (id === "b2") throw lost(); return {}; });
    const loadCaseHistory = vi.fn(async () => ({ rows: [event()] }));
    await send({ addCaseNote, loadCaseHistory });
    expect(document.querySelector(".case-bulk__failures")).toHaveTextContent("This was not saved.");
    loadCaseHistory.mockImplementation(async () => ({ rows: [noteEvent(), event()] }));
    await again(); await settle();
    expect(sent(addCaseNote)).toEqual(["b1", "b2", "b3"]);
    expect(ticked()).toEqual([]);
  });

  it("still reads first after the person left and came back", async () => {
    const addCaseNote = vi.fn(async (id) => { if (id === "b2") throw lost(); return {}; });
    const loadCaseHistory = vi.fn(async () => { throw lost(); });
    const page = <App><BulkDesk rows={rows} api={{ addCaseNote, loadCaseHistory }} /></App>;
    const { rerender } = render(page);
    for (const row of rows) fireEvent.click(box(row.reference));
    press("Add note");
    type(field("note"), WORDS);
    await again(); await settle();
    rerender(<App><p>Messages</p></App>);
    rerender(page);
    await waitFor(() => expect(field("note")).toHaveValue(WORDS));
    expect(ticked()).toEqual(["GR-2"]);
    loadCaseHistory.mockImplementation(async () => ({ rows: [noteEvent()] }));
    await again(); await settle();
    expect(sent(addCaseNote)).toEqual(["b1", "b2", "b3"]);
    expect(scopeChange()).toBe(true);
  });
});

describe("windows and forms that close", () => {
  it("asks before the review of a form closes over its note, and keeps the note on a no", async () => {
    const api = { loadDesk: vi.fn(async () => reviewDesk), returnForm: vi.fn(async () => ({})) };
    render(<App><StewardView data={{ member: { id: "s1" } }} api={api} onNotice={vi.fn()} /></App>);
    fireEvent.click(await screen.findByRole("button", { name: /Jordan Mills/ }));
    const box = await find(".app-dialog textarea");
    type(box, WORDS);
    press("Close");
    await waitFor(() => expect(question()).toHaveAccessibleName("Discard unsaved changes to your note on the form from Jordan Mills?"));
    answer("Cancel");
    expect(box).toHaveValue(WORDS);
    press("Close");
    await waitFor(() => expect(question()).not.toBeNull());
    answer("Discard changes");
    await waitFor(() => expect(document.querySelector(".app-dialog textarea")).toBeNull());
    expect(scopeChange()).toBe(true);
  });

  it("closes the review of an untouched form without a question", async () => {
    render(<App><StewardView data={{ member: { id: "s1" } }} api={{ loadDesk: vi.fn(async () => reviewDesk) }} onNotice={vi.fn()} /></App>);
    fireEvent.click(await screen.findByRole("button", { name: /Jordan Mills/ }));
    await find(".app-dialog textarea");
    press("Close");
    await waitFor(() => expect(document.querySelector(".app-dialog textarea")).toBeNull());
    expect(question()).toBeNull();
  });

  it("asks before the availability window closes over changed hours", async () => {
    render(<App><StewardAppointmentsPanel api={appointments()} onNotice={vi.fn()} /></App>);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    type(await screen.findByLabelText("Start"), "10:00");
    press("Close");
    await waitFor(() => expect(question()).toHaveAccessibleName("Discard unsaved changes to your availability?"));
    answer("Cancel");
    expect(screen.getByLabelText("Start")).toHaveValue("10:00");
  });

  it("puts typed hours into the week saved by then, and names what a save would replace", async () => {
    const api = appointments();
    const page = <App><StewardAppointmentsPanel api={api} onNotice={vi.fn()} /></App>;
    const { rerender } = render(page);
    const starts = () => screen.getAllByLabelText("Start").map((field) => field.value);
    const open = async () => { fireEvent.click(await screen.findByRole("button", { name: "Availability" })); await screen.findAllByLabelText("Start"); await find("[name=bookingTitle]"); };
    const saved = await api.loadAppointments();
    const week = (windows) => api.loadAppointments.mockImplementation(async () => ({ ...saved, windows }));
    await open();
    type(screen.getByLabelText("Start"), "10:00");
    type(document.querySelector("[name=bookingTitle]"), "Typed title");
    rerender(<App><p>Messages</p></App>);
    // Another day was added elsewhere: both stand, and there is nothing to warn about.
    week([...saved.windows, { id: "w9", weekday: 4, startMinute: 600, endMinute: 660 }]);
    rerender(page);
    await open();
    expect(starts()).toEqual(["10:00", "10:00"]);
    expect(screen.queryByRole("alert")).toBeNull();
    rerender(<App><p>Messages</p></App>);
    // The same day and the title were changed elsewhere too.
    week([{ id: "w1", weekday: 2, startMinute: 480, endMinute: 720 }]);
    api.loadScheduleDetails.mockImplementation(async () => ({ title: "Phone title" }));
    rerender(page);
    await open();
    expect(starts()).toEqual(["10:00"]);
    expect(screen.getByText("Your weekly hours were changed after you typed these. If you save, you replace what is saved now (Tuesday 8:00 AM–12:00 PM).")).toBeVisible();
    expect(document.querySelector("[name=bookingTitle]")).toHaveValue("Typed title");
    expect(screen.getAllByRole("alert").some((line) => /Title.*Phone title/.test(line.textContent))).toBe(true);
    rerender(<App><p>Messages</p></App>);
    rerender(page);
    await open();
    expect(screen.getByText(/saved now \(Tuesday 8:00\sAM–12:00\sPM\)/)).toBeVisible();
  });

  it("says what a booking's saved note became while other words waited", async () => {
    const api = appointments();
    const page = <App><StewardAppointmentsPanel api={api} onNotice={vi.fn()} /></App>;
    const { rerender } = render(page);
    fireEvent.click(await screen.findByRole("button", { name: /private note.*booking with Jordan Mills/i }));
    await waitFor(() => expect(document.querySelector(".cwk-booking-note textarea")).toHaveValue("Stored note"));
    type(document.querySelector(".cwk-booking-note textarea"), WORDS);
    rerender(<App><p>Messages</p></App>);
    api.loadNotes.mockImplementation(async () => new Map([["a1", "Written on the phone"]]));
    rerender(page);
    expect(await screen.findByText("The saved note changed after you typed yours. It now says: Written on the phone")).toBeVisible();
    expect(document.querySelector(".cwk-booking-note textarea")).toHaveValue(WORDS);
  });

  it("holds Save of a contact whose first save is still on its way", async () => {
    const sent = later();
    const api = { loadMemberContacts: vi.fn(async () => ({ canLog: true, contacts: [] })), logMemberContact: vi.fn(() => sent.promise) };
    const page = <App><MemberContactLog api={api} memberId="m1" caseId="c1" /></App>;
    const { rerender } = render(page);
    type(await find(".member-contact-log__form textarea"), WORDS);
    type(document.querySelector(".member-contact-log__form input:not([type])"), "Schedule");
    await act(async () => { press("Log contact"); });
    rerender(<App><p>Messages</p></App>);
    rerender(page);
    fireEvent.submit(await find(".member-contact-log__form"));
    expect(api.logMemberContact).toHaveBeenCalledTimes(1);
    const reads = api.loadMemberContacts.mock.calls.length;
    await act(async () => { sent.done({ id: "k1" }); });
    await waitFor(() => expect(document.querySelector(".member-contact-log__form textarea")).toHaveValue(""));
    await waitFor(() => expect(api.loadMemberContacts.mock.calls.length).toBeGreaterThan(reads));
  });

  it("still holds Save of a contact after a lost answer, also for changed words, until Check again finds the first one", async () => {
    let contacts = [];
    let offline = false;
    const lost = Object.assign(new Error("Failed to fetch"), { code: "" });
    const api = { loadMemberContacts: vi.fn(async () => { if (offline) throw lost; return { canLog: true, contacts }; }),
      logMemberContact: vi.fn(async (entry) => {
        contacts = [{ id: "k1", occurredAt: entry.occurredAt, channel: entry.channel, purpose: entry.purpose, summary: entry.note, byYou: true, authorName: "Sam" }];
        offline = true;
        throw lost;
      }) };
    const page = <App><MemberContactLog api={api} memberId="m1" caseId="c1" /></App>;
    const { rerender } = render(page);
    const box = () => document.querySelector(".member-contact-log__form textarea");
    await find(".member-contact-log__form textarea");
    type(box(), "The first words");
    type(document.querySelector(".member-contact-log__form input:not([type])"), "Schedule");
    press("Log contact");
    await screen.findByRole("button", { name: "Check again" });
    rerender(<App><p>Messages</p></App>);
    offline = false;
    rerender(page);
    await find(".member-contact-log__form textarea");
    type(box(), WORDS);
    fireEvent.submit(document.querySelector(".member-contact-log__form"));
    await settle();
    expect(api.logMemberContact).toHaveBeenCalledTimes(1);
    press("Check again");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Check again" })).toBeNull());
    expect(box()).toHaveValue(WORDS);
    expect(api.logMemberContact).toHaveBeenCalledTimes(1);
  });

  it("looks for a contact whose answer was lost also after the page was left, before it sends it again", async () => {
    const contacts = [];
    const api = { loadMemberContacts: vi.fn(async () => ({ canLog: true, contacts: [...contacts] })), logMemberContact: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) };
    const page = <App><MemberContactLog api={api} memberId="m1" caseId="c1" /></App>;
    const { rerender } = render(page);
    type(await find(".member-contact-log__form textarea"), WORDS);
    type(document.querySelector(".member-contact-log__form input:not([type])"), "Schedule");
    press("Log contact");
    await screen.findByRole("button", { name: "Try again" });
    rerender(<App><p>Messages</p></App>);
    const [entry] = api.logMemberContact.mock.calls[0];
    contacts.push({ id: "k1", occurredAt: entry.occurredAt, channel: entry.channel, purpose: entry.purpose, summary: entry.note, byYou: true, authorName: "Sam" });
    rerender(page);
    expect(await find(".member-contact-log__form textarea")).toHaveValue(WORDS);
    press("Log contact");
    await waitFor(() => expect(document.querySelector(".member-contact-log__form textarea")).toHaveValue(""));
    expect(api.logMemberContact).toHaveBeenCalledTimes(1);
  });

  it("holds Save of a contact the person left while it was being sent, when its answer never came", async () => {
    const sent = later();
    const api = { loadMemberContacts: vi.fn(async () => ({ canLog: true, contacts: [] })), logMemberContact: vi.fn(() => sent.promise) };
    const page = <App><MemberContactLog api={api} memberId="m1" caseId="c1" /></App>;
    const { rerender } = render(page);
    type(await find(".member-contact-log__form textarea"), "The first words");
    type(document.querySelector(".member-contact-log__form input:not([type])"), "Schedule");
    press("Log contact");
    rerender(<App><p>Messages</p></App>);
    await act(async () => { sent.fail(Object.assign(new Error("Failed to fetch"), { code: "" })); });
    await settle();
    rerender(page);
    type(await find(".member-contact-log__form textarea"), WORDS);
    fireEvent.submit(document.querySelector(".member-contact-log__form"));
    await settle();
    expect(api.logMemberContact).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Check again" })).toBeVisible();
    expect(document.querySelector(".member-contact-log__form textarea")).toHaveValue(WORDS);
  });

  it("closes a form under review that was returned after its page was left, and a note sent by Start review stays unsent", async () => {
    const sent = later();
    const api = { loadDesk: vi.fn(async () => reviewDesk), returnForm: vi.fn(() => sent.promise), startFormReview: vi.fn(async () => ({})) };
    const page = <App><StewardView data={{ member: { id: "s1" } }} api={api} onNotice={vi.fn()} /></App>;
    const open = async () => { fireEvent.click(await screen.findByRole("button", { name: /Jordan Mills/ })); return find(".app-dialog textarea"); };
    const { rerender } = render(page);
    type(await open(), WORDS);
    press("Start review");
    await waitFor(() => expect(api.startFormReview).toHaveBeenCalledTimes(1));
    await settle();
    expect(scopeChange()).toBe(false);
    answer("Cancel");
    press("Return with note");
    await waitFor(() => expect(api.returnForm).toHaveBeenCalledTimes(1));
    rerender(<App><p>Messages</p></App>);
    rerender(page);
    await open();
    await act(async () => { sent.done({}); });
    await waitFor(() => expect(document.querySelector(".app-dialog textarea")).toBeNull());
    expect(told).toHaveBeenCalledWith("Saved: your note on the form from Jordan Mills.", { failure: false });
  });

  // Five points of this part.
  it("never calls a note saved that the server refused after its page was left", async () => {
    const sent = later();
    const api = { loadDesk: vi.fn(async () => reviewDesk), returnForm: vi.fn(() => sent.promise) };
    const { rerender } = render(<App><StewardView data={{ member: { id: "s1" } }} api={api} onNotice={vi.fn()} /></App>);
    fireEvent.click(await screen.findByRole("button", { name: /Jordan Mills/ }));
    type(await find(".app-dialog textarea"), WORDS);
    press("Return with note");
    await waitFor(() => expect(api.returnForm).toHaveBeenCalledTimes(1));
    rerender(<App><p>Messages</p></App>);
    await act(async () => { sent.fail(Object.assign(new Error("staff role required"), { code: "42501" })); });
    await settle();
    await settle();
    expect(told).not.toHaveBeenCalled();
    // This person can no longer review the form, so nothing of it stays.
    expect(scopeChange()).toBe(true);
  });

  it("keeps an operator's typed note when the row comes back with somebody else's, and names that one", async () => {
    const request = vi.fn(async (action, payload) => {
      if (action === "list") return { requests: [waitingRow], hasMore: false };
      if (action === "status") return { updated: true, request: { ...waitingRow, status: payload.status, operatorNote: "Somebody else's note" } };
      return { today: "2026-11-18", counts: [], topics: [], updatePeople: 0, daily: [] };
    });
    render(<App><PeopleWaitingPage requestReview={request} /></App>);
    type(await find(".xus-verifier-items textarea"), WORDS);
    const status = document.querySelector(".xus-verifier-items select");
    type(status, [...status.options].find((option) => option.value !== status.value).value);
    press("Save status");
    expect(await screen.findByText("The saved note changed after you typed yours. It now says: Somebody else's note")).toBeVisible();
    expect(document.querySelector(".xus-verifier-items textarea")).toHaveValue(WORDS);
  });

  it("keeps hours typed in a new visit while the last one's save still reads the desk again", async () => {
    const reread = later();
    const api = appointments();
    const desk = await api.loadAppointments();
    const page = <App><StewardAppointmentsPanel api={api} onNotice={vi.fn()} /></App>;
    const open = async () => { fireEvent.click(await screen.findByRole("button", { name: "Availability" })); return find("[name=bookingTitle]"); };
    const { rerender } = render(page);
    type(await open(), "Sent title");
    api.loadAppointments.mockImplementationOnce(() => reread.promise);
    press("Save availability");
    await waitFor(() => expect(api.setWindows).toHaveBeenCalledTimes(1));
    await settle();
    rerender(<App><p>Messages</p></App>);
    rerender(page);
    type(await open(), WORDS);
    await act(async () => { reread.done(desk); });
    await settle();
    expect(document.querySelector("[name=bookingTitle]")).toHaveValue(WORDS);
    expect(scopeChange()).toBe(false);
  });

  it("asks nothing about away coverage that Try again sent after its page was left", async () => {
    const again = later();
    const save = vi.fn().mockResolvedValueOnce({ error: { message: "Failed to fetch" } }).mockImplementationOnce(() => again.promise);
    const client = { rpc: vi.fn(async (name) => (name === "save_steward_away" ? save() : { data: { periods: [], candidates: [{ id: "b", name: "Jordan" }], dates: [] } })) };
    const { rerender } = render(<App><StewardAway client={client} chapter="a" zone="America/New_York" staff /></App>);
    type(await find("select[name=cover]"), "b");
    type(document.querySelector("[name=start]"), "2030-03-09T12:00");
    type(document.querySelector("[name=end]"), "2030-03-11T12:00");
    fireEvent.submit(document.querySelector("textarea[name=note]").form);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    rerender(<App><p>Messages</p></App>);
    await act(async () => { again.done({ data: true }); });
    await settle();
    expect(told).toHaveBeenCalledWith("Saved: your away coverage.", { failure: false });
    expect(scopeChange()).toBe(true);
  });
});
