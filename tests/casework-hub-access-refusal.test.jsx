import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { KeptRegion } from "../src/components/keptForms.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberApiError } from "../src/lib/memberApiError.js";

// #16624: a refused read closes the Casework hub, and what was typed in it is
// gone, also for the same person who tries again. The real keeper of unsaved
// words is mounted here: without it a closed hub forgets them anyway.
afterEach(() => { cleanup(); vi.useRealTimers(); });

const WORDS = "Words only this person typed";
const hub = (title = "Contract 2027") => ({
  workspaces: [{ id: "w1", title, status: "live", starts_at: null, events: [], proposals: [] }],
  drafts: [{ id: "d1", revision: 2, case_id: null, payload: { title: "Overtime at night", notes: "First visit" }, updated_at: "2026-12-20T15:00:00Z" }],
  patterns: [{ id: "pt1", subject_label: "Supervisor X", report_count: 3, status: "flagged", disposition: "", reviewed_at: null, reviewed_by: null, casework_retaliation_pattern_notes: [] }],
  templates: [],
});
const refusal = () => new MemberApiError("Load bargaining workspaces", { code: "42501", message: "permission denied" });
const offline = () => new TypeError("Failed to fetch");
const later = () => { let done, fail; const promise = new Promise((resolve, reject) => { done = resolve; fail = reject; }); return { promise, done, fail }; };
const hubApi = () => ({
  loadCaseworkHub: vi.fn(async () => hub()), createChecklistTemplate: vi.fn(async () => ({})), scanRetaliationPatterns: vi.fn(async () => ({})),
  reviewRetaliationPattern: vi.fn(async () => ({})), setBargainingStatus: vi.fn(async () => ({})),
  saveIntakeDraft: vi.fn(async () => ({ id: "d1", revision: 3, updated_at: "2026-12-20T15:05:00Z" })),
});

// Every hub form whose words wait over a menu press.
const HUB_FIELDS = [
  "#casework-hub-bargaining textarea[data-bargaining=proposal]",
  "#casework-hub-bargaining textarea[data-bargaining=update]",
  "#casework-hub-bargaining form:has([name=startsAt]) [name=title]",
  "#casework-hub-patterns textarea[name=note]",
  "#casework-hub-patterns [name=disposition]",
];
const field = (selector) => document.querySelector(selector);
const type = (selector, value = WORDS) => fireEvent.change(field(selector), { target: { value } });
const typed = () => HUB_FIELDS.map((selector) => field(selector).value);
const all = (value) => HUB_FIELDS.map(() => value);

describe.each([
  ["en", { refresh: "Refresh", retry: "Try again", closed: "The issue work hub is unavailable.", stale: "The issue work hub could not be read again. What you see here may be out of date." }],
  ["es", { refresh: "Actualizar", retry: "Intentar de nuevo", closed: "El centro de seguimiento de asuntos no está disponible.", stale: "No se pudo volver a cargar el centro de asuntos. Lo que ves aquí puede no estar al día." }],
])("a refused read of the casework hub (%s)", (lang, words) => {
  let keeper;
  function App({ scope = "one", children }) {
    keeper = useKeeper(scope);
    return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>
      {/* Forms that are not the Casework hub's, one of them of the Product Hub. */}
      <KeptRegion name="hub:thread:new" label="your new thread"><form><input name="thread" /></form></KeptRegion>
      <KeptRegion name="case:c1:note" label="your note"><form><input name="caseNote" /></form></KeptRegion>
      {children}
    </KeptDraftsProvider></LanguageProvider>;
  }
  const page = (api, scope) => <App scope={scope}><CaseworkHubPanel chapterId="ch" viewerId="s1" api={api} /></App>;
  const away = <App><p>Messages</p></App>;
  const shown = () => waitFor(() => expect(field("#casework-center")).not.toBeNull());
  const closed = () => screen.findByText(words.closed);
  const press = (name) => fireEvent.click(screen.getAllByRole("button", { name })[0]);
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

  async function openAndType(api) {
    const view = render(page(api));
    await shown();
    type("[name=thread]", "Unrelated thread");
    type("[name=caseNote]", "Unrelated note");
    HUB_FIELDS.forEach((selector) => type(selector));
    return view;
  }
  function unrelatedStay() {
    expect(field("[name=thread]")).toHaveValue("Unrelated thread");
    expect(field("[name=caseNote]")).toHaveValue("Unrelated note");
    expect(keeper.labels()).toEqual(["your new thread", "your note"]);
  }

  it("leaves nothing typed for the same person who tries again, and leaves other forms alone", async () => {
    const api = hubApi();
    await openAndType(api);
    api.loadCaseworkHub.mockRejectedValueOnce(refusal());
    press(words.refresh);
    await closed();
    unrelatedStay();
    press(words.retry);
    await shown();
    expect(typed()).toEqual(all(""));
    unrelatedStay();
  });

  it("keeps the hub and every word after a read that only failed, with a retry notice", async () => {
    const api = hubApi();
    const view = await openAndType(api);
    api.loadCaseworkHub.mockRejectedValueOnce(offline());
    press(words.refresh);
    expect(await screen.findByText(words.stale)).toBeVisible();
    expect(typed()).toEqual(all(WORDS));
    press(words.retry);
    await waitFor(() => expect(screen.queryByText(words.stale)).toBeNull());
    await shown();
    expect(typed()).toEqual(all(WORDS));
    // Also when the read that fails is the first one of a new visit.
    view.rerender(away);
    api.loadCaseworkHub.mockRejectedValueOnce(offline());
    view.rerender(page(api));
    await closed();
    press(words.retry);
    await shown();
    expect(typed()).toEqual(all(WORDS));
  });

  it("clears words that waited over a menu press when the next visit is refused", async () => {
    const api = hubApi();
    const view = await openAndType(api);
    view.rerender(away);
    api.loadCaseworkHub.mockRejectedValueOnce(refusal());
    view.rerender(page(api));
    await closed();
    press(words.retry);
    await shown();
    expect(typed()).toEqual(all(""));
  });

  it("clears them when the refusal comes after the page was left", async () => {
    const api = hubApi();
    const view = await openAndType(api);
    const read = later();
    api.loadCaseworkHub.mockReturnValueOnce(read.promise);
    press(words.refresh);
    view.rerender(away);
    await act(async () => { read.fail(refusal()); });
    view.rerender(page(api));
    await shown();
    expect(typed()).toEqual(all(""));
  });

  it("opens nothing from a success that was on its way when the refusal came", async () => {
    const api = hubApi();
    await openAndType(api);
    const [refused, allowed] = [later(), later()];
    api.loadCaseworkHub.mockReturnValueOnce(refused.promise).mockReturnValueOnce(allowed.promise);
    press(words.refresh);
    press(words.refresh);
    await act(async () => { refused.fail(refusal()); });
    await closed();
    await act(async () => { allowed.done(hub("Allowed before the refusal")); });
    await settle();
    expect(screen.getByText(words.closed)).toBeVisible();
    expect(screen.queryByText("Allowed before the refusal")).toBeNull();
    expect(api.loadCaseworkHub).toHaveBeenCalledTimes(3);
    press(words.retry);
    await shown();
    expect(api.loadCaseworkHub).toHaveBeenCalledTimes(4);
    expect(typed()).toEqual(all(""));
  });

  it("opens nothing from it in a new visit either", async () => {
    const api = hubApi();
    const view = await openAndType(api);
    const [refused, allowed] = [later(), later()];
    api.loadCaseworkHub.mockReturnValueOnce(refused.promise).mockReturnValueOnce(allowed.promise);
    press(words.refresh);
    view.rerender(away);
    view.rerender(page(api));
    await waitFor(() => expect(api.loadCaseworkHub).toHaveBeenCalledTimes(3));
    await act(async () => { refused.fail(refusal()); });
    await closed();
    await act(async () => { allowed.done(hub("Allowed before the refusal")); });
    await settle();
    expect(screen.getByText(words.closed)).toBeVisible();
    press(words.retry);
    await shown();
    expect(typed()).toEqual(all(""));
  });

  // The refusal of a slow read is old news once a read that started after it was
  // allowed: the words typed since then are this person's to keep.
  it("leaves words alone that were typed after a later read was allowed, in a new visit", async () => {
    const api = hubApi();
    const slow = later();
    api.loadCaseworkHub.mockReturnValueOnce(slow.promise);
    const view = render(page(api));
    view.rerender(away);
    view.rerender(page(api));
    await shown();
    HUB_FIELDS.forEach((selector) => type(selector));
    await act(async () => { slow.fail(refusal()); });
    await settle();
    expect(screen.queryByText(words.closed)).toBeNull();
    expect(typed()).toEqual(all(WORDS));
    view.rerender(away);
    view.rerender(page(api));
    await shown();
    expect(typed()).toEqual(all(WORDS));
  });

  it("does so on the same page, and when the later read answered after its page was left", async () => {
    const api = hubApi();
    const view = await openAndType(api);
    const [first, second] = [later(), later()];
    api.loadCaseworkHub.mockReturnValueOnce(first.promise);
    press(words.refresh);
    press(words.refresh);
    await settle();
    await act(async () => { first.fail(refusal()); });
    expect(typed()).toEqual(all(WORDS));
    const slow = later();
    api.loadCaseworkHub.mockReturnValueOnce(slow.promise).mockReturnValueOnce(second.promise);
    press(words.refresh);
    press(words.refresh);
    view.rerender(away);
    await act(async () => { second.done(hub()); });
    await act(async () => { slow.fail(refusal()); });
    view.rerender(page(api));
    await shown();
    expect(typed()).toEqual(all(WORDS));
  });

  // The read that started first is not always the one the server decided first.
  it.each([["access really ended", true], ["access is still there", false]])("reads once more after an ignored refusal and lets that answer decide: %s", async (_what, ended) => {
    const api = hubApi();
    await openAndType(api);
    const slow = later();
    api.loadCaseworkHub.mockReturnValueOnce(slow.promise);
    press(words.refresh);
    press(words.refresh);
    await settle();
    if (ended) api.loadCaseworkHub.mockRejectedValueOnce(refusal());
    await act(async () => { slow.fail(refusal()); });
    await settle();
    expect(api.loadCaseworkHub).toHaveBeenCalledTimes(4);
    if (!ended) { expect(typed()).toEqual(all(WORDS)); return; }
    await closed();
    press(words.retry);
    await shown();
    expect(typed()).toEqual(all(""));
  });

  it("still counts a refusal of the newest read, whatever was allowed before it", async () => {
    const api = hubApi();
    await openAndType(api);
    const [slow, last] = [later(), later()];
    api.loadCaseworkHub.mockReturnValueOnce(slow.promise);
    press(words.refresh);
    press(words.refresh);
    await settle();
    api.loadCaseworkHub.mockReturnValueOnce(last.promise);
    press(words.refresh);
    await act(async () => { last.fail(refusal()); });
    await closed();
    // An older refusal after that is old news too: it does not stop Try again.
    const again = later();
    api.loadCaseworkHub.mockReturnValueOnce(again.promise);
    press(words.retry);
    await act(async () => { slow.fail(refusal()); });
    await act(async () => { again.done(hub()); });
    await shown();
    expect(typed()).toEqual(all(""));
  });

  it("does nothing to the next person when the refusal was for the last one", async () => {
    const api = hubApi();
    const view = await openAndType(api);
    const read = later();
    api.loadCaseworkHub.mockReturnValueOnce(read.promise);
    press(words.refresh);
    view.rerender(<App scope="two"><p>Messages</p></App>);
    view.rerender(page(api, "two"));
    await shown();
    HUB_FIELDS.forEach((selector) => type(selector));
    await act(async () => { read.fail(refusal()); });
    expect(screen.queryByText(words.closed)).toBeNull();
    expect(typed()).toEqual(all(WORDS));
    expect(keeper.labels().length).toBeGreaterThan(0);
  });

  it("sends no intake words that had not been sent when the refusal came", async () => {
    const api = hubApi();
    await openAndType(api);
    type("#casework-hub-intake textarea", "Second visit");
    api.loadCaseworkHub.mockRejectedValueOnce(refusal());
    press(words.refresh);
    await closed();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 750)); });
    expect(api.saveIntakeDraft).not.toHaveBeenCalled();
    press(words.retry);
    await shown();
    expect(field("#casework-hub-intake textarea")).toHaveValue("First visit");
  });

  // Words typed while an autosave was out are sent once it ends, also after the
  // page was left. A refusal meanwhile, from this visit or the next, stops them.
  it.each([["the visit that was left", false], ["the next visit", true]])("sends no intake words left waiting for an autosave once a read of %s was refused", async (_whose, next) => {
    const api = hubApi();
    const view = await openAndType(api);
    const [autosave, read] = [later(), later()];
    api.saveIntakeDraft.mockReturnValueOnce(autosave.promise);
    type("#casework-hub-intake textarea", "Second visit");
    await waitFor(() => expect(api.saveIntakeDraft).toHaveBeenCalledTimes(1), { timeout: 2000 });
    type("#casework-hub-intake textarea", "Second visit, and more");
    api.loadCaseworkHub.mockReturnValueOnce(read.promise);
    if (!next) press(words.refresh);
    view.rerender(away);
    if (next) view.rerender(page(api));
    await act(async () => { read.fail(refusal()); });
    await act(async () => { autosave.done({ id: "d1", revision: 3, updated_at: "2026-12-20T15:05:00Z" }); });
    await settle();
    expect(api.saveIntakeDraft).toHaveBeenCalledTimes(1);
  });
});
