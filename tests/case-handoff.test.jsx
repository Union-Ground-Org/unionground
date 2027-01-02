import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CaseHandoff } from "../src/features/caseHandoff/CaseHandoff.jsx";
import { CaseHandoffOffers, StewardOwnLoad } from "../src/features/caseHandoff/CaseHandoffOffers.jsx";
import { CASE_HANDOFF_WORDS, fillHandoffWords as fill, handoffProblem } from "../src/lib/caseHandoffWords.js";
import { handoffRefusal } from "../src/features/caseHandoff/useCaseHandoff.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { NotificationOpenContext } from "../src/lib/notificationOpenContext.js";
import { notificationDestination } from "../src/lib/notificationDestinations.js";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { notificationRefreshResources } from "../src/lib/memberSessionLoader.js";
import { StewardView } from "../src/views/StewardView.jsx";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// #14158 (AS3): one Steward hands a case to another, on the website.
afterEach(cleanup);
const LANGS = ["en", "es"];
const desk = { mine: true, blocked: null, pending: null, notes: [], reminders: 0, candidates: [{ id: "ben", name: "Ben Osei", open: 1 }, { id: "cy", name: "Cy Lam", open: 4 }] };
const offered = { id: "h1", from: "Ana Ruiz", caseType: "discipline", step: "Step 2", dueOn: "2030-01-09", sentAt: "2029-12-24T15:00:00Z" };
const ok = (data) => ({ data, error: null });
const refused = (details, extra = {}) => ({ data: null, error: { code: "42501", details, message: "x", ...extra } });
const show = async (element, lang = "en") => {
  let view;
  await act(async () => { view = render(<LanguageProvider lang={lang}>{element}</LanguageProvider>); });
  return view.container;
};
const press = (name) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

describe("the words", () => {
  it("has the same lines and the same blanks in both languages", () => {
    const { en, es } = CASE_HANDOFF_WORDS;
    const flat = (words) => Object.entries({ ...words, ...words.errors }).filter(([, value]) => typeof value === "string");
    expect(flat(es).map(([key]) => key).sort()).toEqual(flat(en).map(([key]) => key).sort());
    const blanks = (text) => [...text.matchAll(/\{\w+\}/g)].map(String).sort();
    for (const [key, value] of flat(en)) expect(blanks({ ...es, ...es.errors }[key]), key).toEqual(blanks(value));
  });

  it("names each refusal, and never says that nothing was saved when it cannot know", () => {
    expect(handoffRefusal({ details: "case_handoff_receiver" })).toBe("case_handoff_receiver");
    expect(handoffRefusal({ code: "42501", hint: "shared-demo-practice-only" })).toBe("practice");
    for (const unknown of [null, new Error("offline"), { details: "toString" }, { details: 7 }]) expect(handoffRefusal(unknown)).toBe("save");
    expect(handoffProblem(CASE_HANDOFF_WORDS.en, "anything")).toBe(CASE_HANDOFF_WORDS.en.errors.save);
  });
});

describe.each(LANGS)("the case window (%s)", (lang) => {
  const words = CASE_HANDOFF_WORDS[lang];

  it("offers the case to the chosen Steward with a note and the reminders, and says it is not theirs yet", async () => {
    const pending = { id: "h1", to: "Cy Lam", sentAt: "2029-12-24T15:00:00Z" };
    const rpc = vi.fn().mockResolvedValueOnce(ok({ ...desk, reminders: 2 })).mockResolvedValueOnce(ok({ id: "h1", status: "pending" }))
      .mockResolvedValueOnce(ok({ ...desk, pending, candidates: [] })).mockResolvedValueOnce(ok({ id: "h1", status: "cancelled" })).mockResolvedValue(ok(desk));
    await show(<CaseHandoff client={{ rpc }} caseId="case-1" />, lang);
    expect(screen.getByText(words.stays)).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
    await press(words.open);
    const send = screen.getByRole("button", { name: words.offer });
    expect(send).toHaveAccessibleDescription(words.pickFirst);
    expect(screen.getByRole("option", { name: fill(words.loadOne, { name: "Ben Osei" }) })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "cy" } });
    fireEvent.change(screen.getByLabelText(words.note), { target: { value: "Call the witness." } });
    fireEvent.click(screen.getByRole("checkbox", { name: fill(words.reminders, { count: 2 }) }));
    // Leaving the window asks first while something is typed (useCaseDialogCloseGuard).
    expect(screen.getByLabelText(words.note)).toHaveAttribute("data-unsaved", "true");
    await press(words.offer);
    expect(rpc).toHaveBeenNthCalledWith(1, "get_case_handoff", { p_case_id: "case-1" });
    expect(rpc).toHaveBeenNthCalledWith(2, "save_case_handoff", { p_action: "offer", p_case_id: "case-1", p_to: "cy", p_note: "Call the witness.", p_share_reminders: true });
    expect(screen.getByRole("status")).toHaveTextContent(fill(words.offered, { name: "Cy Lam" }));
    expect(screen.getByRole("status")).toHaveFocus();
    expect(screen.getByText((text) => text.includes("Cy Lam") && text.includes("2029"))).toBeVisible();
    await press(words.takeBack);
    expect(rpc).toHaveBeenCalledWith("save_case_handoff", { p_action: "cancel", p_handoff_id: "h1" });
    expect(screen.getByRole("status")).toHaveTextContent(words.takenBack);
    expect(screen.getByRole("button", { name: words.open })).toBeVisible();
  });

  it("keeps what was typed and says why when the server refuses or does not answer", async () => {
    const rpc = vi.fn().mockResolvedValueOnce(ok(desk)).mockResolvedValueOnce(refused("case_handoff_receiver", { code: "22023" })).mockRejectedValueOnce(new Error("offline"));
    await show(<CaseHandoff client={{ rpc }} caseId="case-1" />, lang);
    await press(words.open);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "cy" } });
    fireEvent.change(screen.getByLabelText(words.note), { target: { value: "Call the witness." } });
    await press(words.offer);
    expect(screen.getByRole("alert")).toHaveTextContent(words.errors.case_handoff_receiver);
    await press(words.offer);
    expect(screen.getByRole("alert")).toHaveTextContent(words.errors.save);
    expect(screen.getByLabelText(words.note)).toHaveValue("Call the witness.");
    expect(screen.getByRole("combobox")).toHaveValue("cy");
  });

  it("shows the notes of earlier Stewards, one without a name included", async () => {
    const notes = [{ id: "n1", from: "Ana Ruiz", to: "Cy Lam", note: "First line\nSecond line", at: "2029-12-20T15:00:00Z" }, { id: "n2", from: null, to: "Ana Ruiz", note: "Older", at: "2029-11-20T15:00:00Z" }];
    const container = await show(<CaseHandoff client={{ rpc: async () => ok({ ...desk, mine: false, candidates: [], notes }) }} caseId="case-1" />, lang);
    expect(screen.getByRole("heading", { name: words.notes })).toBeVisible();
    expect(container).toHaveTextContent("First line Second line");
    expect(container).not.toHaveTextContent(/null|undefined|\{/);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks for a Steward again when the chosen one can no longer take the case", async () => {
    const rpc = vi.fn().mockResolvedValueOnce(ok(desk)).mockResolvedValueOnce(refused("case_handoff_receiver", { code: "22023" })).mockResolvedValue(ok({ ...desk, candidates: [desk.candidates[0]] }));
    await show(<CaseHandoff client={{ rpc }} caseId="case-1" />, lang);
    await press(words.open);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "cy" } });
    const send = () => screen.getByRole("button", { name: words.offer });
    expect(send()).not.toHaveAttribute("aria-disabled");
    await press(words.offer);
    expect(screen.getByRole("alert")).toHaveTextContent(words.errors.case_handoff_receiver);
    await press(words.refresh);
    expect(screen.getByRole("combobox")).toHaveValue("");
    expect(send()).toHaveAttribute("aria-disabled", "true");
    expect(send()).toHaveAccessibleDescription(words.pickFirst);
  });

  it("says who can move a restricted case, and where to go when nobody else covers the member", async () => {
    await show(<CaseHandoff client={{ rpc: async () => ok({ ...desk, blocked: "restricted", candidates: [] }) }} caseId="case-1" />, lang);
    expect(screen.getByText(words.restricted)).toBeVisible();
    cleanup();
    await show(<CaseHandoff client={{ rpc: async () => ok({ ...desk, candidates: [] }) }} caseId="case-1" />, lang);
    expect(screen.getByText(words.nobody)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("another Steward on the case", () => {
  it("ends the offer shown to the Grievance coordinator", async () => {
    const pending = { id: "h1", to: "Cy Lam", sentAt: "2029-12-24T15:00:00Z" };
    const note = { id: "n1", from: "Ana Ruiz", to: "Ben Osei", note: "Older note", at: "2029-11-20T15:00:00Z" };
    const rpc = vi.fn().mockResolvedValueOnce(ok({ ...desk, mine: false, candidates: [], notes: [note], pending })).mockResolvedValue(ok({ ...desk, mine: false, candidates: [], notes: [note] }));
    const client = { rpc };
    const panel = (stewardUserId) => <LanguageProvider lang="en"><CaseHandoff client={client} caseId="case-1" refreshKey={stewardUserId} /></LanguageProvider>;
    let view;
    await act(async () => { view = render(panel("ana")); });
    expect(view.container).toHaveTextContent("Cy Lam");
    await act(async () => { view.rerender(panel("ben")); });
    expect(view.container).not.toHaveTextContent("Cy Lam");
    expect(view.container).toHaveTextContent("Older note");
  });
});

describe.each(LANGS)("the caseload (%s)", (lang) => {
  const words = CASE_HANDOFF_WORDS[lang];

  it("asks before the case opens, and opens it once it is accepted", async () => {
    const rpc = vi.fn().mockResolvedValueOnce(ok([offered])).mockResolvedValueOnce(ok({ id: "h1", status: "accepted", caseId: "case-1" })).mockResolvedValue(ok([]));
    const onAccepted = vi.fn();
    const onOpenCase = vi.fn();
    await show(<CaseHandoffOffers client={{ rpc }} onAccepted={onAccepted} onOpenCase={onOpenCase} />, lang);
    const region = within(screen.getByRole("region", { name: words.offersTitle }));
    expect(region.getByText(words.offersHelp)).toBeVisible();
    expect(region.getByText(fill(words.offerFrom, { name: "Ana Ruiz" }))).toBeVisible();
    expect(region.getByText(words.due).nextElementSibling).toHaveTextContent("2030");
    await press(words.accept);
    expect(rpc).toHaveBeenNthCalledWith(1, "list_case_handoff_offers");
    expect(rpc).toHaveBeenNthCalledWith(2, "save_case_handoff", { p_action: "accept", p_handoff_id: "h1" });
    expect(onAccepted).toHaveBeenCalledOnce();
    expect(screen.getByRole("status")).toHaveTextContent(fill(words.accepted, { name: "Ana Ruiz" }));
    await press(words.openCase);
    expect(onOpenCase).toHaveBeenCalledWith("case-1");
  });

  it("reads the offers again when a notice opens the page that is already shown", async () => {
    const rpc = vi.fn().mockResolvedValueOnce(ok([])).mockResolvedValue(ok([offered]));
    const client = { rpc };
    const panel = (refreshKey) => <LanguageProvider lang={lang}><CaseHandoffOffers client={client} refreshKey={refreshKey} /></LanguageProvider>;
    let view;
    await act(async () => { view = render(panel(0)); });
    expect(view.container).toBeEmptyDOMElement();
    await act(async () => { view.rerender(panel(1)); });
    expect(screen.getByText(fill(words.offerFrom, { name: "Ana Ruiz" }))).toBeVisible();
  });

  it("reads the caseload again when an acceptance could not be confirmed", async () => {
    const rpc = vi.fn().mockResolvedValueOnce(ok([offered])).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(ok([]));
    const onAccepted = vi.fn();
    const container = await show(<CaseHandoffOffers client={{ rpc }} onAccepted={onAccepted} />, lang);
    await press(words.accept);
    expect(screen.getByRole("alert")).toHaveTextContent(words.errors.save);
    expect(onAccepted).not.toHaveBeenCalled();
    await press(words.refresh);
    expect(onAccepted).toHaveBeenCalledOnce();
    expect(container).toBeEmptyDOMElement();
  });

  it("declines without touching the caseload, and says when an offer has ended", async () => {
    const rpc = vi.fn().mockResolvedValueOnce(ok([{ ...offered, dueOn: null }])).mockResolvedValueOnce(refused("case_handoff_changed")).mockResolvedValueOnce(ok({ id: "h1", status: "declined", caseId: null })).mockResolvedValue(ok([]));
    const onAccepted = vi.fn();
    await show(<CaseHandoffOffers client={{ rpc }} onAccepted={onAccepted} />, lang);
    expect(screen.getByText(words.noDue)).toBeVisible();
    await press(words.accept);
    expect(screen.getByRole("alert")).toHaveTextContent(words.errors.case_handoff_changed);
    await press(words.decline);
    expect(screen.getByRole("status")).toHaveTextContent(fill(words.declined, { name: "Ana Ruiz" }));
    expect(onAccepted).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: words.openCase })).toBeNull();
  });
});

describe("the Steward's desk", () => {
  const taken = { id: "case-9", reference: "GR-2029-9", title: "Overtime out of order", memberName: "Lena Ortiz", status: "active", step: "Step 1", caseType: "Pay", updates: [], updatesTotal: 0 };
  const desk = (caseload) => ({ caseload, queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [], kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 0, broadcasts30d: 0 } });
  const words = CASE_HANDOFF_WORDS.en;

  it("shows a new offer and the current caseload when its notice is opened there, and opens the case each time", async () => {
    let offers = [];
    let caseload = [];
    const client = { rpc: vi.fn(async (name) => {
      if (name === "list_case_handoff_offers") return ok(offers);
      if (name === "save_case_handoff") { offers = []; caseload = [taken]; return ok({ id: "h1", status: "accepted", caseId: taken.id }); }
      return refused("", { code: "PGRST202" });
    }) };
    const api = { loadDesk: vi.fn(async () => desk(caseload)) };
    const view = (id) => <LanguageProvider lang="en"><NotificationOpenContext.Provider value={id ? { id, path: "/m/steward/caseload" } : null}><StewardView data={{ member: { id: "s", initials: "SO" } }} api={api} payProofClient={client} onNotice={() => {}} /></NotificationOpenContext.Provider></LanguageProvider>;
    let shown;
    await act(async () => { shown = render(view(0)); });
    expect(screen.queryByText(words.offersTitle)).toBeNull();
    const reads = api.loadDesk.mock.calls.length;
    offers = [offered];
    await act(async () => { shown.rerender(view(1)); });
    expect(await screen.findByRole("button", { name: words.accept })).toBeVisible();
    expect(api.loadDesk.mock.calls.length).toBe(reads + 1);
    await press(words.accept);
    for (let time = 0; time < 2; time += 1) {
      await press(words.openCase);
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getAllByText(/GR-2029-9/)[0]).toBeVisible();
      await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Close" })); });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
  });
});

describe("a Steward's own load", () => {
  const line = async (data, lang = "en") => (await show(<StewardOwnLoad client={{ rpc: async () => ok(data) }} />, lang)).textContent;

  it.each([
    ["en", "You hold 9 open issues in this campaign. 2 overdue. Committee members here hold 4 on average.", "You can hand off an issue"],
    ["es", "Tienes 9 asuntos abiertos en esta campaña. Con plazo vencido: 2. Aquí el promedio por miembro del comité es 4.", "Puedes traspasar un asunto"],
  ])("says it beside the average, and where to get help when it is well above (%s)", async (lang, figures, help) => {
    const text = await line({ open: 9, overdue: 2, average: 4 }, lang);
    expect(text).toContain(figures);
    expect(text).toContain(help);
  });

  it("names one case as one, compares only where there is an average, and gives no advice for an ordinary load", async () => {
    expect(await line({ open: 1, overdue: 0, average: 1.25 })).toBe("You hold 1 open issue in this campaign. Committee members here hold 1.3 on average.");
    cleanup();
    expect(await line({ open: 12, overdue: 0, average: null })).toBe("You hold 12 open issues in this campaign.");
  });

  it("reads again with the desk, and says nothing when the counts cannot be read", async () => {
    const rpc = vi.fn().mockResolvedValueOnce(ok({ open: 2, overdue: 0, average: null })).mockResolvedValueOnce(ok({ open: 3, overdue: 0, average: null })).mockRejectedValue(new Error("offline"));
    const client = { rpc };
    const view = render(<StewardOwnLoad client={client} refreshKey={1} />);
    await act(async () => {});
    expect(view.container).toHaveTextContent("You hold 2 open issues");
    await act(async () => { view.rerender(<StewardOwnLoad client={client} refreshKey={2} />); });
    expect(view.container).toHaveTextContent("You hold 3 open issues");
    await act(async () => { view.rerender(<StewardOwnLoad client={client} refreshKey={3} />); });
    expect(view.container).toBeEmptyDOMElement();
    cleanup();
    for (const unreadable of [null, {}, { open: "9", overdue: 0, average: null }]) {
      expect(await show(<StewardOwnLoad client={{ rpc: async () => ok(unreadable) }} />)).toBeEmptyDOMElement();
    }
  });
});

describe("before the database has the functions, and for somebody else", () => {
  it.each([["PGRST202"], ["42883"], ["42501"]])("shows nothing on %s", async (code) => {
    const rpc = async () => ({ data: null, error: { code } });
    expect(await show(<><CaseHandoff client={{ rpc }} caseId="case-1" /><CaseHandoffOffers client={{ rpc }} /><StewardOwnLoad client={{ rpc }} /></>)).toBeEmptyDOMElement();
  });

  it("shows nothing for a closed case without notes, for a coordinator without an offer, and for no offers", async () => {
    for (const data of [{ ...desk, blocked: "closed", candidates: [] }, { ...desk, mine: false, candidates: [] }]) {
      expect(await show(<CaseHandoff client={{ rpc: async () => ok(data) }} caseId="case-1" />)).toBeEmptyDOMElement();
    }
    expect(await show(<CaseHandoffOffers client={{ rpc: async () => ok([]) }} />)).toBeEmptyDOMElement();
  });

  it("says so when a read fails, and reads again", async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: null, error: { code: "57014" } }).mockResolvedValue(ok(desk));
    await show(<CaseHandoff client={{ rpc }} caseId="case-1" />);
    expect(screen.getByRole("alert")).toHaveTextContent(CASE_HANDOFF_WORDS.en.errors.load);
    await press(CASE_HANDOFF_WORDS.en.retry);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: CASE_HANDOFF_WORDS.en.open })).toBeVisible();
  });
});

describe("the notices", () => {
  // In this edition's words (private.notification_copy takes them with its own migration).
  const stored = [
    ["case.steward_changed", "en", "There is a change of committee member on your issue", "Open Issues to see who it is now. Its steps, deadlines, notes and documents stay on the issue."],
    ["case.steward_changed", "es", "Hay un cambio de miembro del comité en tu asunto", "Abre Asuntos para ver quién lo lleva ahora. Sus pasos, plazos, notas y documentos se quedan en el asunto."],
    ["case.steward_first", "en", "Your issue has a committee member now", "Open Issues to see who it is."],
    ["case.steward_first", "es", "Tu asunto ya tiene un miembro del comité a cargo", "Abre Asuntos para ver quién lo lleva."],
    ["case.handoff.offered", "en", "A committee member asks you to take over an issue", "Open your issue list to accept or decline."],
    ["case.handoff.offered", "es", "Te piden que tomes un asunto", "Abre tu lista de asuntos para aceptar o rechazar."],
    ["case.handoff.accepted", "en", "Your issue handoff was accepted", "The other committee member has the issue now, with everything on it."],
    ["case.handoff.accepted", "es", "Se aceptó el traspaso de tu asunto", "La otra persona ya tiene el asunto, con todo lo que contiene."],
    ["case.handoff.declined", "en", "Your issue handoff was declined", "The issue is still yours. Choose another committee member, or ask the campaign lead."],
    ["case.handoff.declined", "es", "Se rechazó el traspaso de tu asunto", "El asunto sigue siendo tuyo. Elige a otra persona o consulta a tu líder de campaña."],
  ].map(([copy_key, lang, title, body]) => ({ copy_key, lang, title, body, kind: "cases" }));

  it("reads each stored notice in the reader's language, whichever it was written in", () => {
    for (const row of stored) {
      const twin = stored.find((other) => other.copy_key === row.copy_key && other.lang !== row.lang);
      for (const [lang, expected] of [[row.lang, row], [twin.lang, twin]]) {
        const shown = notificationPresentation(row, { lang });
        expect(shown.title).toBe(expected.title);
        // "Open Cases" takes the reader's own name for that page.
        expect(shown.body.split(" ").slice(-5)).toEqual(expected.body.split(" ").slice(-5));
      }
    }
  });

  const sql = (key) => ({ copy_key: key, kind: "cases" });
  it("opens the member's cases, and the Steward's caseload", () => {
    expect(notificationDestination(sql("case.steward_changed"), {})).toEqual({ view: "cases", path: "/m/cases" });
    for (const answer of ["offered", "accepted", "declined"]) expect(notificationDestination(sql(`case.handoff.${answer}`), {})).toEqual({ view: "steward", path: "/m/steward/caseload" });
    expect(notificationDestination(sql("case.steward_first"), {})).toEqual({ view: "cases", path: "/m/cases" });
    for (const key of ["case.steward_changed", "case.steward_first"]) expect(notificationRefreshResources(sql(key)).length).toBeGreaterThan(0);
  });
});

// jsdom reads no stylesheet: .stack-form is a grid, which beats a bare `hidden`.
describe("the form with the app's own styles", () => {
  let browser;
  beforeAll(async () => { browser = await chromium.launch(); }, BROWSER_HOOK_TIMEOUT);
  afterAll(async () => { await browser?.close(); });
  const css = ["src/sg-tokens.css", "src/styles.css", "src/features/caseHandoff/caseHandoff.css"].map((path) => readFileSync(path, "utf8")).join("\n");

  it("stays closed until the Steward opens it", async () => {
    const words = CASE_HANDOFF_WORDS.en;
    const container = await show(<CaseHandoff client={{ rpc: async () => ok(desk) }} caseId="case-1" />);
    const page = await browser.newPage();
    const drawn = async () => {
      await page.setContent(`<style>${css}</style><main class="sg-app">${container.innerHTML}</main>`);
      return page.locator("form").isVisible();
    };
    expect(await drawn()).toBe(false);
    await press(words.open);
    expect(await drawn()).toBe(true);
    await page.close();
  });
});
