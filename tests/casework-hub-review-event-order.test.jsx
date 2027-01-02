import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { MemberApiError } from "../src/lib/memberApiError.js";

// #16739: a pattern review is saved while the hub is read, the person leaves or
// types on, and the answer gets lost. Nothing typed is lost, and a colleague's
// newer review is never replaced before the person has seen it.

afterEach(cleanup);

const T2 = "2026-12-31T20:00:00.123456+00:00";
const hub = (fields = {}) => ({ workspaces: [], drafts: [], templates: [], patterns: [{
  id: "pt1", subject_label: "Supervisor X", report_count: 3, status: "flagged", disposition: "", reviewed_at: null, reviewed_by: null, casework_retaliation_pattern_notes: [], ...fields,
}] });
const own = () => hub({ status: "dismissed", disposition: "Posted before", reviewed_at: T2, reviewed_by: "me", casework_retaliation_pattern_notes: [{ id: "n1", body: "Ask for it" }] });
const theirs = () => hub({ status: "substantiated", disposition: "Three of three", reviewed_at: T2, reviewed_by: "colleague" });
const dropped = () => new MemberApiError("Issue work", { code: "", message: "TypeError: Failed to fetch" });
const later = () => { let done, fail; const promise = new Promise((resolve, reject) => { done = resolve; fail = reject; }); return { promise, done, fail }; };
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

function App({ lang, children }) {
  const keeper = useKeeper("one");
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
}

const languages = [
  ["en", { refresh: "Refresh", scan: "Scan reports", workspace: "Workspace title", already: "Your review was already saved.", notRead: "Somebody changed this first. Read the hub again before you save.", theirs: "The version saved now. Saving yours replaces it.",
    changed: "Somebody changed this first. The hub was read again; check it and try again. Your text is still here." }],
  ["es", { refresh: "Actualizar", scan: "Analizar informes", workspace: "Nombre del espacio", already: "Tu revisión ya estaba guardada.", notRead: "Alguien lo cambió antes. Vuelve a cargar el centro de asuntos antes de guardar.", theirs: "La versión guardada ahora. Si guardas la tuya, la reemplaza.",
    changed: "Alguien lo cambió antes. Se volvió a cargar el centro de asuntos; revísalo e inténtalo de nuevo. Tu texto sigue aquí." }],
];

describe.each(languages)("a pattern review and the order of events, in %s", (lang, words) => {
  const part = () => document.querySelector("#casework-hub-patterns");
  const field = (name) => part().querySelector(`[name=${name}]`);
  const fill = (name, value) => fireEvent.change(field(name), { target: { value } });
  const submit = async () => { await act(async () => { fireEvent.submit(field("note").form); }); await settle(); };
  const expectFields = (status, disposition, note) => expect([field("status").value, field("disposition").value, field("note").value]).toEqual([status, disposition, note]);
  const expectTheirsShown = () => {
    expect(part().querySelector("[role=alert]")).toHaveTextContent(words.changed);
    expect(screen.getByText(words.theirs, { exact: false })).toHaveTextContent("Three of three");
    expect(screen.queryByText(words.already)).toBeNull();
  };
  const expectOwnSaved = () => {
    expect(screen.getByText(words.already)).toBeVisible();
    expect(part().querySelector("[role=alert]")).toBeNull();
  };

  async function start() {
    const write = later();
    const onNotice = vi.fn();
    const api = { loadCaseworkHub: vi.fn().mockResolvedValue(hub()), scanRetaliationPatterns: vi.fn(), scanRetaliationTiming: vi.fn(), createBargainingWorkspace: vi.fn(), reviewRetaliationPattern: vi.fn().mockReturnValueOnce(write.promise).mockResolvedValue({}) };
    const page = <App lang={lang}><CaseworkHubPanel chapterId="ch" viewerId="me" api={api} onNotice={onNotice} /></App>;
    const view = render(page);
    await settle();
    fill("status", "dismissed"); fill("disposition", "Posted before"); fill("note", "Ask for it");
    return {
      api, onNotice,
      async refreshWith(data) {
        const read = later();
        api.loadCaseworkHub.mockReturnValueOnce(read.promise);
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: words.refresh })); });
        return async () => { await act(async () => { read.done(data); }); await settle(); };
      },
      async leaveAndReturn() { view.rerender(<App lang={lang}><p>Messages</p></App>); await settle(); view.rerender(page); await settle(); },
      async loseAnswer(readAgain) {
        if (readAgain) api.loadCaseworkHub.mockImplementation(async () => readAgain()); else api.loadCaseworkHub.mockRejectedValue(dropped());
        await act(async () => { write.fail(dropped()); });
        await settle();
      },
    };
  }

  it("shows a colleague's review that a read brought during the save, also when the hub cannot be read again", async () => {
    const { api, refreshWith, loseAnswer } = await start();
    const arrive = await refreshWith(theirs());
    await submit();
    await arrive();
    await loseAnswer(null);
    expectTheirsShown();
    expectFields("dismissed", "Posted before", "Ask for it");
    await submit();
    expect(api.reviewRetaliationPattern.mock.calls.map((call) => call[4])).toEqual([null, T2]);
  });

  it("recognises the own review that a read brought during the save, also when the hub cannot be read again", async () => {
    const { refreshWith, loseAnswer } = await start();
    const arrive = await refreshWith(own());
    await submit();
    await arrive();
    await loseAnswer(null);
    expectOwnSaved();
    expectFields("dismissed", "Posted before", "");
  });

  it("keeps what was typed, and shows a colleague's review, for somebody who left and came back", async () => {
    const { leaveAndReturn, loseAnswer } = await start();
    await submit();
    await leaveAndReturn();
    await loseAnswer(theirs);
    expectTheirsShown();
    expectFields("dismissed", "Posted before", "Ask for it");
  });

  it("recognises the own review for somebody who left and came back, and does not keep its note", async () => {
    const { leaveAndReturn, loseAnswer } = await start();
    await submit();
    await leaveAndReturn();
    await loseAnswer(own);
    expectOwnSaved();
    expectFields("dismissed", "Posted before", "");
  });

  it.each([["staying on the page", false], ["after leaving and coming back", true]])("blames nobody when the person typed on, %s, and keeps the newer words", async (_where, left) => {
    const { leaveAndReturn, loseAnswer } = await start();
    await submit();
    if (left) await leaveAndReturn();
    fill("note", "Ask for it, and for the overtime list");
    fill("disposition", "Posted a week before");
    await loseAnswer(own);
    expectOwnSaved();
    expectFields("dismissed", "Posted a week before", "Ask for it, and for the overtime list");
  });

  it("keeps what was typed when a Refresh brings a colleague's review", async () => {
    const { refreshWith } = await start();
    await (await refreshWith(theirs()))();
    expectTheirsShown();
    expectFields("dismissed", "Posted before", "Ask for it");
  });

  it("forgets a save that was answered: a later review is shown without a warning", async () => {
    const { api, refreshWith } = await start();
    api.reviewRetaliationPattern.mockReset().mockResolvedValue({ status: "dismissed", reviewed_at: T2 });
    api.loadCaseworkHub.mockImplementation(async () => own());
    await submit();
    expectFields("dismissed", "Posted before", "");
    expect(screen.queryByText(words.already)).toBeNull();
    // Nothing is typed: their review is shown, and nobody is warned.
    await (await refreshWith(hub({ status: "substantiated", disposition: "Three of three", reviewed_at: "2026-12-31T21:00:00+00:00", reviewed_by: "colleague" })))();
    expectFields("substantiated", "Three of three", "");
    expect(part().querySelector("[role=alert]")).toBeNull();
  });

  it("announces a second newer review again, and a Refresh that brings nothing new does not", async () => {
    const { refreshWith } = await start();
    const alert = () => part().querySelector("[role=alert]");
    await (await refreshWith(theirs()))();
    const first = alert();
    await (await refreshWith(theirs()))();
    expect(alert()).toBe(first);
    await (await refreshWith(hub({ status: "reviewed", disposition: "Four of four", reviewed_at: "2026-12-31T21:00:00+00:00", reviewed_by: "colleague" })))();
    // A screen reader speaks an alert that is new on the page, not one whose words stay the same.
    expect(alert()).not.toBe(first);
    expect(alert()).toHaveTextContent(words.changed);
    expect(screen.getByText(words.theirs, { exact: false })).toHaveTextContent("Four of four");
    expectFields("dismissed", "Posted before", "Ask for it");
  });

  // The form of the review sent nothing here: another save of the hub lost its answer, and the hub is read again.
  it.each([
    ["the report scan", "scanRetaliationPatterns", () => fireEvent.click(screen.getByRole("button", { name: words.scan }))],
    ["a new workspace", "createBargainingWorkspace", () => {
      const title = screen.getByLabelText(words.workspace);
      fireEvent.change(title, { target: { value: "Contract 2028" } });
      fireEvent.submit(title.closest("form"));
    }],
  ])("keeps a typed review, and shows a colleague's, when the answer to %s gets lost", async (_name, call, go) => {
    const { api, onNotice } = await start();
    api[call].mockRejectedValue(dropped());
    api.loadCaseworkHub.mockImplementation(async () => theirs());
    await act(async () => { go(); });
    await settle();
    expect(api[call]).toHaveBeenCalledOnce();
    expect(api.loadCaseworkHub).toHaveBeenCalledTimes(2);
    expect(api.reviewRetaliationPattern).not.toHaveBeenCalled();
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(t(lang, "offline.unconfirmed"));
    expectTheirsShown();
    expectFields("dismissed", "Posted before", "Ask for it");
  });

  it("says so when the next save is refused after the form said already saved", async () => {
    const { api, loseAnswer } = await start();
    await submit();
    await loseAnswer(own);
    expectOwnSaved();
    api.reviewRetaliationPattern.mockReset().mockRejectedValue(new MemberApiError("Issue work", { code: "PT409", message: "changed" }));
    api.loadCaseworkHub.mockRejectedValue(dropped());
    await submit();
    expect(part().querySelector("[role=alert]")).toHaveTextContent(words.notRead);
    expect(screen.queryByText(words.already)).toBeNull();
  });

  it("says a lost answer and a failed read in one notice", async () => {
    const { onNotice, loseAnswer } = await start();
    await submit();
    await loseAnswer(null);
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(`${t(lang, "offline.unconfirmed")} ${t(lang, "casework.hubNotReadAgain")}`);
  });
});
