// @vitest-environment jsdom
// #16739: a visitor of the shared demo who saves something on a case reads "Practice only",
// whichever save it is. A save that first asks what is stored needs that read let through
// (src/lib/caseDeskApi.js), or the page says that it could not check and to try again, which
// never helps there. Nothing is sent in any case.
import { readFileSync } from "node:fs";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseBulkActions } from "../src/components/CaseBulkActions.jsx";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { CaseworkOperationsPanel } from "../src/components/CaseworkOperationsPanel.jsx";
import { StewardCaseNoteForm } from "../src/features/caseNotes/StewardCaseNotes.jsx";
import { DESK_PRACTICE_READS, caseDeskPracticeApi, caseDeskPracticeWrites } from "../src/lib/caseDeskApi.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { t as words } from "../src/lib/i18n.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CoordinatorCaseDialog, CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { caseListOpenerName } from "./helpers/case-list-opener.js";
import { openCaseToolsTab } from "./helpers/caseToolsTabs.js";

afterEach(() => { cleanup(); clearDeviceParityState(); window.history.replaceState({}, "", "/"); });
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 40)); });
const seed = fallbackData.coordinatorDesk, first = seed.cases[0], at = "2026-12-28T12:00:00+00:00";
const WRITES = ["updateCase", "addCaseNote", "addCaseNoteWithMentions", "logCaseContact", "recordCaseOutcome", "assignCase", "bulkUpdateCases", "applyMacro", "setDeadlineStatus", "setCaseRestriction", "saveSettlement"];
const writes = () => Object.fromEntries(WRITES.map((name) => [name, vi.fn(async () => ({}))]));
const nothingSent = (live) => { for (const name of WRITES) expect(live[name], name).not.toHaveBeenCalled(); };
const PEOPLE = [{ userId: "s2", fullName: "Sam Ortiz", roles: ["steward"] }, { userId: "k2", fullName: "Kim Park", roles: ["coordinator"] }];

const item = () => ({ ...first, subjectUserId: "member-ana", status: "active", deadline: "2027-02-01", articles: "Art. 2", updatedAt: at, contacts: [], stewardUserId: "", coordinatorUserId: "",
  loadContacts: async () => [], loadOutcome: async () => null });
const stored = { status: "active", deadline: "2027-02-01", articles: "Art. 2", updatedAt: at };
const liveDesk = (mentions) => { const live = {
  ...writes(), recordAccess: vi.fn(async () => ({ ok: true })),
  loadDesk: vi.fn(async () => ({ ...JSON.parse(JSON.stringify(seed)), cases: [item()] })), loadCoordinatorCase: vi.fn(async () => item()),
  readCaseChange: vi.fn(async () => stored), readCaseAssignment: vi.fn(async () => ({ stewardId: "", coordinatorId: "", stewardName: "", coordinatorName: "" })),
  loadAssignmentCandidates: vi.fn(async () => PEOPLE), loadMentionCandidates: vi.fn(async () => [{ userId: "u1", fullName: "Ana Ruiz" }]),
}; if (!mentions) { delete live.addCaseNoteWithMentions; live.addCaseNoteWithMentions = undefined; } return live; };
const form = (kind) => document.querySelector(`form[data-kept$=":coordinator${kind}"]`);

const SURFACES = {
  "the coordinator's desk": async (live, lang) => {
    window.history.replaceState({}, "", "/m/coordinator/cases");
    const api = caseDeskPracticeWrites(live), actor = { userId: "c", selectedOrganizationId: "o", roles: ["coordinator"], membershipStatus: "active" };
    function Page() { const keeper = useKeeper("c:o:ch:coordinator"); return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper} onNotice={() => {}}>
      <CoordinatorView data={{ member: { id: "c", initials: "JP", chapterId: "ch", organizationId: "o" } }} api={api} accessActor={actor} onNotice={() => {}} /></KeptDraftsProvider></LanguageProvider>; }
    render(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(item()) }));
  },
  "the Case Board's case window": async (live, lang) => {
    const api = caseDeskPracticeApi(live), shown = item();
    function Page() { const keeper = useKeeper("c:o:ch:board"); return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper} onNotice={() => {}}>
      <CoordinatorCaseDialog chapterId="ch" readerId="c" item={shown} cases={[shown]} onClose={() => {}} api={api} loadCandidates={api.loadAssignmentCandidates} onNotice={() => {}} /></KeptDraftsProvider></LanguageProvider>; }
    render(<Page />);
  },
};
const CHANGES = [ ["a later deadline", { deadline: "2027-03-01" }], ["an earlier deadline", { deadline: "2027-01-15" }], ["the status", { status: "resolved" }]];
const enter = (target, values) => { for (const [name, value] of Object.entries(values)) fireEvent.change(name ? target.elements[name] : target.querySelector("textarea"), { target: { value } }); };
const send = async (target) => {
  const box = target.querySelector("input[type=checkbox]");
  if (box && !box.checked) fireEvent.click(box);
  await act(async () => { fireEvent.submit(target); });
  await settle();
};
const alerts = (target) => [...target.querySelectorAll("[role=alert]")].map((node) => node.textContent);

describe.each(["en", "es"])("a save in the shared demo (%s)", (lang) => {
  const PRACTICE = words(lang, "rpcError.sharedDemoPracticeOnly");

  describe.each(Object.keys(SURFACES))("%s", (surface) => {
    const start = async (mentions = false) => {
      const live = liveDesk(mentions);
      await SURFACES[surface](live, lang);
      await waitFor(() => expect(form("Change")).not.toBeNull());
      await settle();
      return live;
    };

    it.each(CHANGES)("Save changes, %s", async (_what, values) => {
      const live = await start();
      enter(form("Change"), { ...values, reason: "Member update" });
      await send(form("Change"));
      // An earlier date is asked about first.
      if (values.deadline === "2027-01-15") {
        const question = screen.getByRole("dialog", { name: words(lang, "caseCorrection.earlierTitle") });
        await act(async () => { fireEvent.click(within(question).getAllByRole("button").find((node) => /^(Move it to|Moverlo al)/.test(node.textContent))); });
        await settle();
      }
      expect(alerts(form("Change"))).toEqual([PRACTICE]);
      expect(form("Change").elements.reason).toHaveValue("Member update");
      nothingSent({ ...live, addCaseNoteWithMentions: vi.fn() });
    });

    it.each([["a contact", "Contact", { with: "management", contactedAt: "2026-12-23T10:00", summary: "Met" }], ["an outcome", "Outcome", { outcome: "settled", summary: "Paid" }], ["a note", "Note", { "": "Asked for the roster" }]])("%s", async (_what, kind, values) => {
      const live = await start();
      enter(form(kind), values);
      await send(form(kind));
      expect(alerts(form(kind))).toEqual([PRACTICE]);
      nothingSent({ ...live, addCaseNoteWithMentions: vi.fn() });
    });

    it("a note with mentions", async () => {
      const live = await start(true);
      enter(form("Note"), { "": "Asked for the roster" });
      await send(form("Note"));
      expect(alerts(form("Note"))).toEqual([PRACTICE]);
      nothingSent(live);
    });

    it.each([["steward", "s2"], ["coordinator", "k2"]])("who handles the case, the %s", async (role, id) => {
      const live = await start();
      const target = document.querySelector("[name=steward]").form;
      await waitFor(() => expect(target.elements[role].querySelector(`option[value=${id}]`)).not.toBeNull());
      enter(target, { [role]: id });
      await send(target);
      expect(alerts(target)).toEqual([PRACTICE]);
      nothingSent({ ...live, addCaseNoteWithMentions: vi.fn() });
    });
  });

  const ROWS = ["c1", "c2"].map((id, index) => ({ id, reference: `GR-${index + 1}`, title: "Fictional matter", step: "Step 1", status: "active", updatedAt: at }));
  const NOTE = { id: "m1", name: "Add the standard note", active: true, actions: [{ kind: "add_note", body: "Received." }] };
  const CLOSE = { id: "m2", name: "Close as settled", active: true, actions: [{ kind: "set_status", status: "resolved" }] };
  async function bulk(panel) {
    const live = { ...writes(), listMacros: vi.fn(async () => [NOTE, CLOSE]), loadAssignmentCandidates: vi.fn(async () => PEOPLE),
      loadMacroState: vi.fn(async () => "state"), loadCaseHistory: vi.fn(async () => ({ rows: [{ kind: "note", details: { body: "Older" }, at }] })),
      loadCaseClosingFacts: vi.fn(async (ids) => ids.map((id) => ({ id, reference: id, status: "active", deadlines: [] }))) };
    const api = caseDeskPracticeWrites(live);
    function Desk() { const [selection, setSelection] = useState(["c1", "c2"]); return <LanguageProvider lang={lang}><CaseBulkActions rows={ROWS} visibleIds={["c1", "c2"]} selection={selection} onSelectionChange={setSelection} api={api} t={(key, vars) => words(lang, key, vars)} /></LanguageProvider>; }
    const { container } = render(<Desk />);
    fireEvent.click(screen.getByRole("button", { name: words(lang, panel) }));
    await settle();
    return { live, container, bar: () => container.querySelector("form.case-bulk__form") };
  }
  const said = (container) => container.textContent.split(PRACTICE).length - 1;

  it("the status of several issues", async () => {
    const { live, container, bar } = await bulk("caseBulk.setStatus");
    await send(bar());
    expect(said(container)).toBe(1);
    nothingSent(live);
  });

  it("who handles several issues", async () => {
    const { live, container, bar } = await bulk("caseBulk.assign");
    enter(bar(), { steward: "s2" });
    await send(bar());
    expect(said(container)).toBe(2);
    nothingSent(live);
  });

  it("a note on several issues", async () => {
    const { live, container, bar } = await bulk("caseBulk.addNote");
    enter(bar(), { note: "Asked for the roster" });
    await send(bar());
    expect(said(container)).toBe(2);
    nothingSent(live);
  });

  it.each([["that closes nothing", /Add the standard note/], ["that closes cases, after its question", /Close as settled/]])("a macro %s", async (_what, name) => {
    const { live } = await bulk("caseBulk.macros");
    fireEvent.click(await screen.findByRole("button", { name }));
    await settle();
    const question = screen.queryByRole("dialog");
    if (question) {
      const run = await waitFor(() => { const button = within(question).getAllByRole("button").find((node) => /2/.test(node.textContent)); expect(button).toBeEnabled(); return button; });
      await act(async () => { fireEvent.click(run); });
      await settle();
    }
    expect(document.body).toHaveTextContent(PRACTICE);
    nothingSent(live);
  });

  it("the status of cases in the Issue work hub's history", async () => {
    const live = { ...writes(), loadCaseworkHub: vi.fn(async () => ({ workspaces: [], drafts: [], patterns: [], templates: [] })),
      loadCaseworkHistory: vi.fn(async () => ({ rows: [{ id: "c1", reference: "GR-1", status: "active", updated_at: at, member: { full_name: "Lee North" } }], total: 1, page: 0, pageSize: 50 })) };
    const { container } = render(<LanguageProvider lang={lang}><CaseworkHubPanel chapterId="ch" viewerId="s" caseOptions={[]} api={caseDeskPracticeWrites(live)} onNotice={() => {}} /></LanguageProvider>);
    const target = await waitFor(() => { const found = container.querySelector("[name=nextStatus]")?.form; expect(found).toBeTruthy(); return found; });
    fireEvent.click(await screen.findByRole("checkbox", { name: /GR-1|Lee North/ }));
    enter(target, { nextStatus: "resolved" });
    await send(target);
    expect(alerts(target)).toEqual([PRACTICE]);
    nothingSent(live);
  });

  it("an intake draft in the Issue work hub, in its line and in the notice", async () => {
    const live = { ...writes(), saveIntakeDraft: vi.fn(), loadCaseworkHub: vi.fn(async () => ({ workspaces: [], drafts: [], patterns: [], templates: [] })), loadCaseworkHistory: vi.fn(async () => ({ rows: [], total: 0, page: 0, pageSize: 50 })) };
    const onNotice = vi.fn();
    const { container } = render(<LanguageProvider lang={lang}><CaseworkHubPanel chapterId="ch" viewerId="s" caseOptions={[]} api={caseDeskPracticeWrites(live)} onNotice={onNotice} /></LanguageProvider>);
    const title = await waitFor(() => { const found = container.querySelector("#casework-hub-intake input"); expect(found).not.toBeNull(); return found; });
    fireEvent.change(title, { target: { value: "Fictional intake" } });
    await waitFor(() => expect(onNotice).toHaveBeenCalled(), { timeout: 3000 });
    expect(onNotice.mock.calls).toEqual([[PRACTICE]]);
    expect(within(container.querySelector("#casework-hub-intake")).getByRole("status").textContent.startsWith(PRACTICE)).toBe(true);
    expect(live.saveIntakeDraft).not.toHaveBeenCalled();
  });

  it("an intake draft that is still on its way when the hub is left", async () => {
    const live = { ...writes(), saveIntakeDraft: vi.fn(), loadCaseworkHub: vi.fn(async () => ({ workspaces: [], drafts: [], patterns: [], templates: [] })), loadCaseworkHistory: vi.fn(async () => ({ rows: [], total: 0, page: 0, pageSize: 50 })) };
    const onNotice = vi.fn();
    const { container, unmount } = render(<LanguageProvider lang={lang}><CaseworkHubPanel chapterId="ch" viewerId="s" caseOptions={[]} api={caseDeskPracticeWrites(live)} onNotice={onNotice} /></LanguageProvider>);
    const title = await waitFor(() => { const found = container.querySelector("#casework-hub-intake input"); expect(found).not.toBeNull(); return found; });
    fireEvent.change(title, { target: { value: "Fictional intake" } });
    unmount();
    await settle();
    expect(onNotice.mock.calls).toEqual([[PRACTICE]]);
  });

  it("a Steward's own note, in the form and in the notice", async () => {
    const live = { addStewardCaseNote: vi.fn() }, onNotice = vi.fn();
    const { container } = render(<LanguageProvider lang={lang}><StewardCaseNoteForm caseId="c1" onAdd={caseDeskPracticeWrites(live).addStewardCaseNote} onNotice={onNotice} /></LanguageProvider>);
    enter(container.querySelector("form"), { note: "Asked for the roster" });
    await send(container.querySelector("form"));
    expect(alerts(container)).toEqual([PRACTICE]);
    expect(onNotice.mock.calls).toEqual([[PRACTICE]]);
    expect(container.querySelector("[name=note]")).toHaveValue("Asked for the roster");
    expect(live.addStewardCaseNote).not.toHaveBeenCalled();
  });

  // #16618: these saves read what is stored right before they are sent, inside themselves.
  // The demo refuses each as a whole, so nothing is read or sent for them.
  describe("in the case tools", () => {
    const DUE = { id: "d1", kind: "appeal", label: "Fictional appeal", status: "active", due_at: "2027-01-08T22:00:00+00:00", extensions: [] };
    async function tools(scope = {}) {
      const live = { ...writes(), loadSettlement: vi.fn(async () => null), loadSettlementEligibility: vi.fn(async () => true), loadCaseFiles: vi.fn(async () => []), loadCaseworkCase: vi.fn(async () => ({
        scope: { id: "c1", organization_id: "o", chapter_id: "ch", title: "Issue", step: "Step 1", status: "active", is_restricted: false, ...scope },
        strength: [], deadlines: [DUE], checklists: [], transitions: [], alerts: [], management: [], retaliation: [], links: [], reminders: [], accessGrants: [] })) };
      const onNotice = vi.fn();
      const { container } = render(<LanguageProvider lang={lang}><CaseworkOperationsPanel caseId="c1" caseOptions={[]} api={caseDeskPracticeApi(live)} onNotice={onNotice} onChanged={async () => {}} /></LanguageProvider>);
      await screen.findAllByRole("tab");
      return { live, onNotice, container };
    }

    it.each([["restricting an issue", false], ["lifting a restriction", true]])("%s", async (_what, restricted) => {
      const { live, onNotice } = await tools(restricted ? { is_restricted: true, restriction_reason: "Fictional reason", restricted_at: at } : {});
      await openCaseToolsTab("access");
      if (!restricted) {
        fireEvent.click(await screen.findByRole("button", { name: words(lang, "casework.workspace.open.restrict") }));
        enter(document.querySelector("[name=reason]").form, { reason: "Asked for privacy" });
        await send(document.querySelector("[name=reason]").form);
        expect(document.querySelector("[name=reason]")).toHaveValue("Asked for privacy");
      } else {
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: lang === "es" ? "Quitar restricción" : "Remove restriction" })); });
        await settle();
      }
      expect(onNotice.mock.calls).toEqual([[PRACTICE]]);
      nothingSent(live);
    });

    it.each(["markMet", "waive"])("a deadline: %s", async (action) => {
      const { live, onNotice } = await tools();
      await openCaseToolsTab("steps");
      await act(async () => { fireEvent.click(await screen.findByRole("button", { name: words(lang, `caseworkDeadlines.${action}`) })); });
      await settle();
      expect(onNotice.mock.calls).toEqual([[PRACTICE]]);
      nothingSent(live);
    });
  });
});

// A read that a save makes right before it is sent is named read... in the desks' APIs.
// One that is not let through turns "Practice only" into "could not check, try again".
it("lets every read that comes right before a save through, on the desks and in the case window", () => {
  const app = readFileSync("src/App.jsx", "utf8");
  const names = ["coordinatorApi", "stewardApi", "scopedStewardApi"].flatMap((api) => {
    const from = app.indexOf(`  const ${api} = `), body = app.slice(from, app.indexOf("\n  const ", from + 10));
    expect(from, api).toBeGreaterThan(0);
    return [...body.matchAll(/^\s{4}(?:async )?(read[A-Z]\w*)\b/gmu)].map(([, name]) => name);
  });
  expect(names).toContain("readCaseChange");
  expect([...new Set(names)].filter((name) => !DESK_PRACTICE_READS.has(name))).toEqual([]);
  const read = async () => "stored";
  expect(caseDeskPracticeApi({ readCaseChange: read }).readCaseChange).toBe(read);
});
