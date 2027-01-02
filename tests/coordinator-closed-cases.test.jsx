import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { DESK_PRACTICE_READS } from "../src/lib/caseDeskApi.js";
import { loadCaseworkHistory, loadChapterCaseHistory } from "../src/lib/caseworkApi.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { t as text } from "../src/lib/i18n.js";
import { loadCoordinatorCase } from "../src/lib/memberApi.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { caseListOpenerName } from "./helpers/case-list-opener.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { closingNoticeText } from "../src/lib/closingNoticeText.js";

// A closed case leaves the Grievance coordinator's queue. It is found, opened
// and reopened again from the Casework hub, a link and the closing notice.
beforeEach(() => window.history.replaceState({}, "", "/m/coordinator/cases"));
afterEach(() => { cleanup(); vi.restoreAllMocks(); clearDeviceParityState(); window.history.replaceState({}, "", "/"); });

const actor = { userId: "coordinator-jordan", selectedOrganizationId: "org-a", roles: ["coordinator"], membershipStatus: "active" };
const member = { id: "coordinator-jordan", initials: "JP", chapterId: "ch-1", organizationId: "org-a" };
const copy = (value) => JSON.parse(JSON.stringify(value));
const seed = copy(fallbackData.coordinatorDesk);
for (const item of seed.cases) item.subjectUserId = `member-${item.id}`;
const [active] = seed.cases;
const closed = { ...copy(active), id: "closed-1", reference: "G-1900", title: "Overtime not paid", memberName: "Ana Ruiz", subjectUserId: "member-ana", status: "resolved" };
const row = { id: closed.id, user_id: "member-ana", reference: closed.reference, title: closed.title, case_type: "Pay", step: "Step 2", status: "resolved", is_restricted: false, member: { full_name: "Ana Ruiz" } };

function renderDesk({ path = "/m/coordinator/cases", lang = "en", api: extra = {}, data = { member } } = {}) {
  window.history.replaceState({}, "", path);
  const api = {
    loadDesk: vi.fn(async () => copy(seed)), recordAccess: vi.fn(async () => ({ ok: true })),
    loadCoordinatorCase: vi.fn(async (id) => (id === closed.id ? copy(closed) : null)), updateCase: vi.fn(async () => ({ status: "active" })),
    addCaseNote: vi.fn(), logCaseContact: vi.fn(), recordCaseOutcome: vi.fn(async (caseId, fields) => ({ caseId, ...fields })), ...extra,
  };
  const onNotice = vi.fn();
  const view = <CoordinatorView data={data} api={api} accessActor={actor} onNotice={onNotice} />;
  render(<LanguageProvider lang={lang}>{path.startsWith("/m/coordinator/casework")
    ? <WorkspacePages view="coordinator" hat="coordinator" location={path} navigate={vi.fn()}>{view}</WorkspacePages> : view}</LanguageProvider>);
  return { api, onNotice };
}
const caseWindow = () => screen.findByRole("dialog", { name: /G-1900 — Overtime not paid/ });

describe("a ?case= link to a case that is not in the queue", () => {
  it("opens the closed case once, after the worker's access entry", async () => {
    const { api } = renderDesk({ path: `/m/coordinator/cases?case=${closed.id}` });
    const dialog = await caseWindow();
    expect(within(dialog).getByText("Issue facts")).toBeInTheDocument();
    expect(within(dialog).getAllByText("Resolved").length).toBeGreaterThan(0);
    expect(api.loadCoordinatorCase).toHaveBeenCalledExactlyOnceWith(closed.id);
    expect(api.recordAccess).toHaveBeenCalledExactlyOnceWith(actor, { subjectUserId: "member-ana", action: "viewed_case", entityType: "case", entityId: closed.id });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.loadCoordinatorCase).toHaveBeenCalledTimes(1);
  });

  // #16739: some of a case is worded when it is read, so this window is read
  // again in the new language; the desk's own read leaves it out.
  describe("when the language changes", () => {
    const NOTE = "Call Ana on Monday.";
    const other = { en: "es", es: "en" };
    // The words of each read say in which language it was asked for.
    function deskIn(lang, read) {
      window.history.replaceState({}, "", `/m/coordinator/cases?case=${closed.id}`);
      const now = { lang };
      const api = { loadDesk: vi.fn(async () => copy(seed)), recordAccess: vi.fn(async () => ({ ok: true })), updateCase: vi.fn(), addCaseNote: vi.fn(),
        loadCoordinatorCase: vi.fn(read ?? (async () => ({ ...copy(closed), title: `Read in ${now.lang}` }))) };
      const ui = (next) => <LanguageProvider lang={next}><CoordinatorView data={{ member }} api={api} accessActor={actor} onNotice={vi.fn()} /></LanguageProvider>;
      const { rerender } = render(ui(lang));
      return { api, change: (next) => { now.lang = next; rerender(ui(next)); } };
    }
    const windowRead = (lang) => screen.findByRole("dialog", { name: new RegExp(`G-1900 — Read in ${lang}`) });

    it.each(["en", "es"])("reads the open window again and keeps what is typed (from %s)", async (lang) => {
      const { api, change } = deskIn(lang);
      const note = within(await windowRead(lang)).getByLabelText(text(lang, "caseNotes.staffNoteLabel"));
      fireEvent.change(note, { target: { value: NOTE } });
      change(other[lang]);
      const dialog = await windowRead(other[lang]);
      expect(within(dialog).getByLabelText(text(other[lang], "caseNotes.staffNoteLabel"))).toBe(note);
      expect(note).toHaveValue(NOTE);
      expect(api.loadCoordinatorCase).toHaveBeenCalledTimes(2);
      expect(api.recordAccess).toHaveBeenCalledTimes(1);
    });

    it("keeps the window and the words when that read fails, without asking over and over, and offers to read it again", async () => {
      const retained = { ...copy(closed), memberNameUnavailable: true, memberName: text("en", "caseList.memberNameUnavailable") };
      const { api, change } = deskIn("en", vi.fn().mockResolvedValueOnce(retained).mockRejectedValueOnce(new Error("offline"))
        .mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ ...copy(closed), title: "Read in es" }));
      const note = within(await caseWindow()).getByLabelText("Issue note");
      fireEvent.change(note, { target: { value: NOTE } });
      change("es");
      await waitFor(() => expect(api.loadCoordinatorCase).toHaveBeenCalledTimes(2));
      await act(async () => {});
      expect(await caseWindow()).toContainElement(note);
      expect(note).toHaveValue(NOTE);
      expect(api.loadCoordinatorCase).toHaveBeenCalledTimes(2);
      const said = () => screen.queryByText("No se pudo volver a cargar el asunto. Lo que ves aquí puede no estar al día.");
      expect(within(await caseWindow()).getByRole("alert")).toBe(said());
      expect(await caseWindow()).toHaveTextContent(text("es", "caseList.memberNameUnavailable"));
      expect(await caseWindow()).not.toHaveTextContent(retained.memberName);
      const again = () => screen.getByRole("button", { name: "Reintentar" });
      again().focus();
      await act(async () => { fireEvent.click(again()); });
      expect(said()).toBeInTheDocument();
      expect(again()).toHaveFocus();
      await act(async () => { fireEvent.click(again()); });
      const dialog = await windowRead("es");
      expect(said()).not.toBeInTheDocument();
      expect(note).toHaveValue(NOTE);
      expect(dialog).toContainElement(document.activeElement);
    });

    it("keeps the latest answer when an earlier read of the window answers after it", async () => {
      const answers = [];
      const { change } = deskIn("en", vi.fn(() => new Promise((resolve) => { answers.push((title) => act(async () => { resolve({ ...copy(closed), title }); })); })));
      await waitFor(() => expect(answers).toHaveLength(1));
      await answers[0]("Read in en");
      await windowRead("en");
      change("es");
      await waitFor(() => expect(answers).toHaveLength(2));
      change("en");
      change("es");
      await waitFor(() => expect(answers).toHaveLength(3));
      await answers[2]("Read in es, newer");
      await answers[1]("Read in es, older");
      expect(await screen.findByRole("dialog", { name: /Read in es, newer/ })).toBeVisible();
      expect(answers).toHaveLength(3);
    });

    it("reads a case again that was on its way when the language changed", async () => {
      let answer;
      const read = vi.fn().mockReturnValueOnce(new Promise((resolve) => { answer = resolve; })).mockResolvedValue({ ...copy(closed), title: "Read in es" });
      const { api, change } = deskIn("en", read);
      await waitFor(() => expect(api.loadCoordinatorCase).toHaveBeenCalledTimes(1));
      change("es");
      await act(async () => { answer({ ...copy(closed), title: "Read in en" }); });
      expect(await windowRead("es")).toBeVisible();
    });
  });

  it("still opens a case of the queue in the queue", async () => {
    const { api } = renderDesk({ path: `/m/coordinator/cases?case=${active.id}` });
    await waitFor(() => expect(screen.getByRole("button", { name: caseListOpenerName(active) })).toHaveAttribute("aria-expanded", "true"));
    expect(api.loadCoordinatorCase).not.toHaveBeenCalled();
  });

  it("says why it opens nothing: not this person's to open, no access entry, or a failed read with another try", async () => {
    const unknown = renderDesk({ path: "/m/coordinator/cases?case=other-unit" });
    await waitFor(() => expect(unknown.onNotice).toHaveBeenCalledWith("This issue does not exist, or you may not open it."));
    expect(unknown.api.recordAccess).not.toHaveBeenCalled();
    cleanup();
    const unrecorded = renderDesk({ path: `/m/coordinator/cases?case=${closed.id}`, api: { recordAccess: vi.fn(async () => ({ ok: false })) } });
    await waitFor(() => expect(unrecorded.onNotice).toHaveBeenCalledWith(expect.stringMatching(/access could not be logged/i)));
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();
    const read = vi.fn(async () => copy(closed)).mockRejectedValueOnce(new Error("offline"));
    const failed = renderDesk({ path: `/m/coordinator/cases?case=${closed.id}`, api: { loadCoordinatorCase: read } });
    await waitFor(() => expect(failed.onNotice).toHaveBeenCalledWith("The issue could not be opened.", expect.objectContaining({ label: "Try again" })));
    await act(async () => { await failed.onNotice.mock.calls.at(-1)[1].run(); });
    expect(await caseWindow()).toBeInTheDocument();
  });

  it("opens nothing for a campaign the person has since left", async () => {
    let answer;
    const api = { loadDesk: vi.fn(async () => copy(seed)), recordAccess: vi.fn(async () => ({ ok: true })), loadCoordinatorCase: vi.fn(() => new Promise((resolve) => { answer = resolve; })) };
    window.history.replaceState({}, "", `/m/coordinator/cases?case=${closed.id}`);
    const desk = (chapterId) => <LanguageProvider lang="en"><CoordinatorView data={{ member: { ...member, chapterId } }} api={api} accessActor={actor} onNotice={vi.fn()} /></LanguageProvider>;
    const view = render(desk("ch-1"));
    await waitFor(() => expect(answer).toBeTypeOf("function"));
    view.rerender(desk("ch-2"));
    await act(async () => { answer(copy(closed)); });
    expect(api.recordAccess).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the way back after closing an issue", () => {
  it("offers to open it, and reopening shows it active in the same window", async () => {
    const reads = [copy(closed), { ...copy(closed), status: "active" }];
    const { api, onNotice } = renderDesk({ api: { loadCoordinatorCase: vi.fn(async () => reads.length > 1 ? reads.shift() : reads[0]) } });
    fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(active) }));
    const outcome = await waitFor(() => {
      const form = document.querySelector(".gq-write__form--outcome");
      expect(form).not.toBeNull();
      return form;
    });
    fireEvent.change(outcome.querySelector("[name=summary]"), { target: { value: "Settled at step 2" } });
    await act(async () => { fireEvent.submit(outcome); });
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(`${active.reference} is saved and closed. It is no longer in Active issues. ${closingNoticeText("en", null)}`, expect.objectContaining({ label: `Open ${active.reference}` }), { ofRole: true }));
    await act(async () => { await onNotice.mock.calls.at(-1)[1].run(); });
    const dialog = await caseWindow();
    expect(api.loadCoordinatorCase).toHaveBeenLastCalledWith(active.id);
    const edit = within(dialog).getByRole("heading", { name: "Update issue" }).closest("form");
    fireEvent.change(edit.elements.status, { target: { value: "active" } });
    fireEvent.change(edit.elements.reason, { target: { value: "Closed by mistake" } });
    const deskReads = api.loadDesk.mock.calls.length;
    await act(async () => { fireEvent.submit(edit); });
    expect(api.updateCase).toHaveBeenCalledWith(closed.id, { status: "active", reason: "Closed by mistake" });
    await waitFor(() => expect(within(dialog).queryByText("Resolved", { selector: ".gq-fact strong" })).toBeNull());
    expect(within(dialog).getByText("Active", { selector: ".gq-fact strong" })).toBeInTheDocument();
    expect(api.loadDesk.mock.calls.length).toBeGreaterThan(deskReads);
  });
});

describe("the Issue work hub's search for the coordinator", () => {
  const hub = (extra = {}) => ({
    loadCaseworkHub: vi.fn(async () => ({ workspaces: [], drafts: [], patterns: [], templates: [] })),
    loadCaseworkHistory: vi.fn(async (options) => ({ rows: [row], total: 1, page: options.page || 0, pageSize: 50 })),
    bulkUpdateCases: vi.fn(async () => 1), ...extra,
  });
  it.each([["en", "Find an issue, closed or active", "Open issue G-1900"], ["es", "Buscar un asunto, cerrado o activo", "Abrir asunto G-1900"]])("lists the chapter's closed cases first and opens one (%s)", async (lang, title, open) => {
    const { api } = renderDesk({ path: "/m/coordinator/casework-hub", lang, api: hub() });
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    expect(api.loadCaseworkHistory).toHaveBeenCalledWith(expect.objectContaining({ chapterId: "ch-1", status: "resolved" }));
    fireEvent.click(await screen.findByRole("button", { name: open }));
    expect(await caseWindow()).toBeInTheDocument();
    expect(api.recordAccess).toHaveBeenCalledTimes(1);
  });
  // #15869: the list became shorter while the second page was open, so the answer is its last page.
  it("goes on from the page the list answered with, not from the one it asked for", async () => {
    let total = 160;
    const { api } = renderDesk({ path: "/m/coordinator/casework-hub", api: hub({
      loadCaseworkHistory: vi.fn(async ({ page = 0 }) => ({ rows: [row], total, page: Math.min(page, Math.ceil(total / 50) - 1), pageSize: 50 })),
    }) });
    const asked = () => api.loadCaseworkHistory.mock.calls.map(([options]) => options.page);
    const press = async (name) => { await act(async () => { fireEvent.click(await screen.findByRole("button", { name })); }); };
    await screen.findByText(/of 160/);
    await press("Next"); await press("Next");
    total = 99;
    await press("Next");
    expect(await screen.findByText(/51–51 of 99/)).toBeInTheDocument();
    await press("Previous");
    expect(asked()).toEqual([0, 1, 2, 3, 0]);
  });
  it("offers no way to reopen cases from the list, where no reason is asked", async () => {
    const { api } = renderDesk({ path: "/m/coordinator/casework-hub", api: hub() });
    await screen.findByRole("button", { name: "Open issue G-1900" });
    const list = document.getElementById("casework-hub-history");
    expect(list.querySelector("input[type=checkbox]")).toBeNull();
    expect(list.querySelector("[name=nextStatus]")).toBeNull();
    expect(within(list).queryByRole("button", { name: "Update selected" })).toBeNull();
    expect(api.bulkUpdateCases).not.toHaveBeenCalled();
  });
  it("keeps the committee member's list with its boxes and Update selected, without Open issue", async () => {
    render(<LanguageProvider lang="en"><CaseworkHubPanel chapterId="ch-1" api={hub()} onNotice={vi.fn()} /></LanguageProvider>);
    expect(await screen.findByRole("checkbox", { name: /G-1900/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update selected" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Open issue/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "Advanced issue operations" })).toBeInTheDocument();
  });
});

describe("the reads", () => {
  function client(result) {
    const calls = [];
    const query = new Proxy({}, { get: (_, key) => key === "then" ? (resolve) => Promise.resolve(result).then(resolve) : (...args) => { calls.push([key, ...args]); return query; } });
    return { calls, from: (table) => { calls.push(["from", table]); return query; }, rpc: async () => ({ data: [], error: null }), auth: { getUser: async () => ({ data: { user: { id: "me" } }, error: null }), getSession: async () => ({ data: { session: { user: { id: "me" } } }, error: null }) } };
  }
  it("bounds the coordinator's search to the chapter and the steward's to their own issues", async () => {
    const chapter = client({ data: [], error: null, count: 0 });
    chapter.rpc = async () => ({ data: null, error: { code: "PGRST202" } });
    await loadChapterCaseHistory(chapter, "ch-1", { status: "resolved", search: "G-19" });
    expect(chapter.calls).toContainEqual(["eq", "chapter_id", "ch-1"]);
    expect(chapter.calls).toContainEqual(["eq", "status", "resolved"]);
    expect(chapter.calls.some(([, column]) => column === "steward_user_id")).toBe(false);
    await expect(loadChapterCaseHistory(chapter, "", {})).rejects.toThrow("Chapter required");
    const own = client({ data: [], error: null, count: 0 });
    await loadCaseworkHistory(own, { chapterId: "ch-1" });
    expect(own.calls).toContainEqual(["eq", "steward_user_id", "me"]);
  });
  // #16459: the coordinator covers cases of chapters they cannot open, so the row
  // policies decide about the case and the open chapter does not.
  it("reads one case by its id whichever chapter it is in, or nothing", async () => {
    const none = client({ data: null, error: null });
    expect(await loadCoordinatorCase(none, "x")).toBeNull();
    expect(none.calls).toContainEqual(["eq", "id", "x"]);
    expect(none.calls.some(([, column]) => column === "chapter_id")).toBe(false);
    expect(await loadCoordinatorCase(none, null)).toBeNull();
  });
  it("lets a shared demo visitor open a closed case, as a read", () => {
    expect(DESK_PRACTICE_READS.has("loadCoordinatorCase")).toBe(true);
  });
});

// #15869: the list of active cases never said where a closed one is.
describe.each([["en", "Find an issue, closed or active"], ["es", "Buscar un asunto, cerrado o activo"]])("where a closed case is found (%s)", (lang, finder) => {
  const words = (key) => text(lang, key);

  it("says so in the list of active issues and leads to the hub", async () => {
    renderDesk({ lang, api: { loadCaseworkHub: vi.fn(async () => ({ workspaces: [], drafts: [], patterns: [], templates: [] })) } });
    const note = await screen.findByText(new RegExp(finder));
    expect(note).toHaveTextContent(words("coordinator.closedCasesNote"));
    expect(within(note).getByRole("link", { name: words("coordinator.closedCasesOpen") })).toHaveAttribute("href", expect.stringContaining("/m/coordinator/casework-hub"));
  });

  it("names no hub the desk does not have", async () => {
    renderDesk({ lang });
    await screen.findByRole("button", { name: caseListOpenerName(active, lang) });
    expect(screen.queryByText(new RegExp(finder))).toBeNull();
  });
});
