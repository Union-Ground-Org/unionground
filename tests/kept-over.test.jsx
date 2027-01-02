// Words kept over a menu press come back over what is saved by then
// (src/lib/keptOver.js, useKeptEdit): a colleague's newer value stays in a
// field nobody touched here, and one both changed is named before the save.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KeptClashes } from "../src/components/KeptClashes.jsx";
import { KeptDraftsProvider, useKeeper, useKeptEdit } from "../src/lib/keptDrafts.jsx";
import { clashesOf, layOver } from "../src/lib/keptOver.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { CampaignsView } from "../src/views/CampaignsView.jsx";

const later = () => { let done, fail; const promise = new Promise((resolve, reject) => { done = resolve; fail = reject; }); return { promise, done, fail }; };
function App({ lang = "en", children }) {
  const keeper = useKeeper("one");
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
}
const page = node => <App>{node}</App>;
const away = () => <App><p>Messages</p></App>;
const type = (node, value) => fireEvent.change(node, { target: { value } });
const leaveAndReturn = (rerender, node) => { rerender(away()); rerender(page(node)); };
const clashes = () => screen.queryAllByText(/^Someone else changed “.* Your version is still here/).map(line => line.textContent);
const taken = () => screen.queryAllByText(/^Someone else changed .* (That change was|Those changes were) kept\.$/).map(line => line.textContent);
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("words laid over what is saved now", () => {
  const lay = (typed, before, now) => { const over = layOver(typed, before, now); return [over.form, over.newer]; };
  it("keep a changed field and take the saved value of every other one", () => {
    expect(lay({ a: "mine", b: "old" }, { a: "old", b: "old" }, { a: "old", b: "new" })).toEqual([{ a: "mine", b: "new" }, {}]);
  });
  it("name a field both changed, unless both changed it to the same", () => {
    expect(lay({ a: "mine", b: "x" }, { a: "old", b: "old" }, { a: "theirs", b: "x" })).toEqual([{ a: "mine", b: "x" }, { a: "theirs" }]);
  });
  it("look inside a field that holds fields, and take a list whole", () => {
    expect(lay({ s: { one: "mine", two: "old" }, list: ["a", "b"] }, { s: { one: "old", two: "old" }, list: ["a"] }, { s: { one: "theirs", two: "new" }, list: ["a", "c"] }))
      .toEqual([{ s: { one: "mine", two: "new" }, list: ["a", "b"] }, { "s.one": "theirs", list: ["a", "c"] }]);
  });
  it("read a number as the text in its field", () => {
    expect(lay({ points: "5", cap: "" }, { points: "5", cap: null }, { points: 5, cap: 7 })).toEqual([{ points: 5, cap: 7 }, {}]);
    expect(lay({ points: "6" }, { points: 5 }, { points: 6 })).toEqual([{ points: 6 }, {}]);
  });
  it("keep a value typed back after a save from here whose answer was lost", () => {
    const old = { name: "Old", shown: true }, sent = { name: "Wrong", shown: false };
    // Both saves of the wrong values landed; the person had set them back.
    expect(layOver(old, old, sent, [sent])).toEqual({ form: old, newer: {}, kept: [] });
    // Somebody else's value is still taken over and named.
    expect(layOver(old, old, { ...sent, name: "Theirs" }, [sent])).toEqual({ form: { name: "Theirs", shown: true }, newer: {}, kept: ["name"] });
  });

  it("take a colleague's new spelling of a field that a refused save only carried along", () => {
    const old = { name: "anna smith", note: "" }, sent = { ...old, note: "Mine" };
    expect(layOver({ ...old, note: "Mine, longer" }, old, { ...old, name: "Anna Smith" }, [sent])).toEqual({ form: { name: "Anna Smith", note: "Mine, longer" }, newer: {}, kept: ["name"] });
  });

  it("call no value this person sent from here somebody else's", () => {
    const over = sent => layOver({ name: "Two", cities: "a, b" }, { name: "Old", cities: "" }, { name: "One", cities: "a,B" }, sent).newer;
    expect(over([])).toEqual({ name: "One", cities: "a,B" });
    expect(over([{ name: "One ", cities: "A, b" }])).toEqual({});
  });
  it("have no clash left in a field set to the saved value", () => {
    const newer = { a: "theirs", "s.one": "x" };
    expect(clashesOf({ a: "mine", s: { one: "x" } }, newer).clashes).toEqual(["a"]);
  });
});

// `stored` is the record; the form opens with it, or has it picked from the
// page's list, which is read after the form is drawn.
describe.each([["opened with its record", false], ["whose record is in a list read later", true]])("a form %s", (_name, late) => {
  const labels = { title: "Title", note: "Note", open: "Open" };
  function Form({ record, save }) {
    const [form, setForm] = useState(late ? { id: null, title: "", note: "", open: false } : record);
    const [list, setList] = useState(null);
    const listed = form.id ? list?.find(row => row.id === form.id) ?? null : null;
    const kept = useKeptEdit("x:1", form, setForm, () => "x", late ? { saved: listed } : {});
    return <form onSubmit={async (event) => { event.preventDefault(); try { await kept.save(() => save(form)); } catch { return; } kept.forget(); }}>
      {late && <button type="button" onClick={() => setList([record])}>Read</button>}
      {late && list && <button type="button" onClick={() => kept.start(list[0])}>Edit</button>}
      <input aria-label="Title" value={form.title} onChange={event => setForm(was => ({ ...was, title: event.target.value }))} />
      <input aria-label="Note" value={form.note} onChange={event => setForm(was => ({ ...was, note: event.target.value }))} />
      <input type="checkbox" aria-label="Open" checked={form.open} onChange={event => setForm(was => ({ ...was, open: event.target.checked }))} />
      <KeptClashes kept={kept} label={name => labels[name]} />
      <button type="submit">Save</button>
    </form>;
  }
  const stored = { id: "1", title: "Old", note: "", open: true };
  const press = name => fireEvent.click(screen.getByRole("button", { name }));
  const start = (save = async () => {}) => {
    const view = render(page(<Form record={stored} save={save} />));
    if (late) { press("Read"); press("Edit"); }
    return { ...view, back: (record, saving = save) => { view.rerender(away()); view.rerender(page(<Form record={record} save={saving} />)); if (late) press("Read"); } };
  };
  it("puts no older value back", async () => {
    const save = vi.fn(async () => {});
    const { back } = start(save);
    type(screen.getByLabelText("Title"), "Mine");
    back({ ...stored, open: false, note: "theirs" });
    expect(screen.getByLabelText("Title")).toHaveValue("Mine");
    expect(clashes()).toEqual([]);
    await act(async () => { press("Save"); });
    expect(save).toHaveBeenCalledWith({ id: "1", title: "Mine", note: "theirs", open: false });
  });
  it("says so for a field both changed, also after another visit, until it holds the saved value", () => {
    const { back } = start();
    type(screen.getByLabelText("Title"), "Mine");
    const newer = { ...stored, title: "Theirs" };
    back(newer);
    const line = ["Someone else changed “Title” while you had this open. It is now “Theirs”. Your version is still here and is not saved. If you save it, it replaces theirs."];
    expect(clashes()).toEqual(line);
    back(newer);
    expect(screen.getByLabelText("Title")).toHaveValue("Mine");
    expect(clashes()).toEqual(line);
    type(screen.getByLabelText("Title"), "Theirs");
    expect(clashes()).toEqual([]);
  });
  it("shows the newest saved value in its line", () => {
    const { back } = start();
    type(screen.getByLabelText("Title"), "Mine");
    back({ ...stored, title: "Theirs" });
    back({ ...stored, title: "Theirs again" });
    expect(clashes()).toEqual([expect.stringContaining("It is now “Theirs again”")]);
  });
  it("calls its own save nobody else's change when the answer was lost", async () => {
    const { back } = start(async () => { throw new Error("gateway"); });
    type(screen.getByLabelText("Title"), "Mine");
    await act(async () => { press("Save"); });
    type(screen.getByLabelText("Title"), "Mine, longer");
    back({ ...stored, title: "Mine" });
    back({ ...stored, title: "Mine" });
    expect(screen.getByLabelText("Title")).toHaveValue("Mine, longer");
    expect(clashes()).toEqual([]);
  });
  it("ends a line it has shown once its own save over it is stored, also when that answer was lost", async () => {
    const { back } = start(async () => { throw new Error("gateway"); });
    type(screen.getByLabelText("Title"), "Mine");
    back({ ...stored, title: "Theirs" });
    expect(clashes()).toEqual([expect.stringContaining("It is now “Theirs”")]);
    await act(async () => { press("Save"); });
    type(screen.getByLabelText("Title"), "Mine 2");
    back({ ...stored, title: "Mine" });
    expect(screen.getByLabelText("Title")).toHaveValue("Mine 2");
    expect(clashes()).toEqual([]);
  });
  it("keeps the words typed while an earlier visit's save ran", async () => {
    const sent = later();
    const { back } = start(() => sent.promise);
    type(screen.getByLabelText("Title"), "Mine");
    press("Save");
    back(stored, () => sent.promise);
    type(screen.getByLabelText("Title"), "Mine, longer");
    await act(async () => { sent.done(); });
    expect(screen.getByLabelText("Title")).toHaveValue("Mine, longer");
    back({ ...stored, title: "Mine" });
    expect(screen.getByLabelText("Title")).toHaveValue("Mine, longer");
  });
  it("counts its own save as nobody else's change", async () => {
    const sent = later();
    const { back } = start(() => sent.promise);
    type(screen.getByLabelText("Title"), "Mine");
    press("Save");
    await act(async () => { sent.done(); });
    type(screen.getByLabelText("Note"), "more");
    back({ ...stored, title: "Mine" });
    expect(screen.getByLabelText("Note")).toHaveValue("more");
    expect(clashes()).toEqual([]);
  });
});

describe("the ballot editor", () => {
  const ballot = { id: "d1", kind: "ballot", scope: "chapter", chapterId: "a", titleEn: "Contract vote", titleEs: "", bodyEn: "", bodyEs: "", closesAt: "2099-12-30T17:00:00Z", quorumTarget: 10, state: "draft", active: false,
    options: [{ id: "y", labelEn: "Yes", labelEs: "", orderIndex: 1 }, { id: "n", labelEn: "No", labelEs: "", orderIndex: 2 }] };
  const title = () => document.querySelector(".cam-editor input[minlength]");
  it("keeps the colleague's newer options and quorum, and names the title both changed", async () => {
    let row = ballot;
    const saveDraft = vi.fn(async () => ({}));
    const node = <CampaignsView api={{ load: async () => ({ campaigns: [row], canManageUnion: true }), saveDraft }} />;
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: /^Edit.*Contract vote/ }));
    type(title(), "Contract vote 2027");
    row = { ...ballot, titleEn: "Contract vote, second", quorumTarget: 25, options: [...ballot.options, { id: "a", labelEn: "Abstain", labelEs: "", orderIndex: 3 }] };
    leaveAndReturn(rerender, node);
    expect(title()).toHaveValue("Contract vote 2027");
    await waitFor(() => expect(clashes()).toEqual([expect.stringMatching(/^Someone else changed “English title” .* It is now “Contract vote, second”\./)]));
    fireEvent.submit(document.querySelector(".cam-editor"));
    await waitFor(() => expect(saveDraft).toHaveBeenCalledTimes(1));
    expect(saveDraft.mock.calls[0][0]).toMatchObject({ id: "d1", titleEn: "Contract vote 2027", quorumTarget: 25, options: [{ labelEn: "Yes" }, { labelEn: "No" }, { labelEn: "Abstain" }] });
  });
  it("stops a save when the title both changed moved while it stayed open, and saves the next press", async () => {
    let row = ballot;
    const saveDraft = vi.fn(async () => ({}));
    render(page(<CampaignsView api={{ load: async () => ({ campaigns: [row], canManageUnion: true }), saveDraft }} />));
    fireEvent.click(await screen.findByRole("button", { name: /^Edit.*Contract vote/ }));
    type(title(), "Contract vote 2027");
    row = { ...ballot, titleEn: "Contract vote, second", quorumTarget: 25 };
    fireEvent.submit(document.querySelector(".cam-editor"));
    expect(await screen.findByText("Nothing was saved, because someone else changed this first. Check it and save again.")).toHaveAttribute("role", "alert");
    expect(clashes()).toEqual([expect.stringContaining("It is now “Contract vote, second”")]);
    expect(saveDraft).not.toHaveBeenCalled();
    fireEvent.submit(document.querySelector(".cam-editor"));
    await waitFor(() => expect(saveDraft).toHaveBeenCalledTimes(1));
    expect(saveDraft.mock.calls[0][0]).toMatchObject({ titleEn: "Contract vote 2027", quorumTarget: 25 });
  });
  it("tells after the save which newer setting it left in place", async () => {
    let row = ballot;
    const saveDraft = vi.fn(async () => ({}));
    render(page(<CampaignsView api={{ load: async () => ({ campaigns: [row], canManageUnion: true }), saveDraft }} />));
    fireEvent.click(await screen.findByRole("button", { name: /^Edit.*Contract vote/ }));
    type(title(), "Contract vote 2027");
    row = { ...ballot, quorumTarget: 25 };
    fireEvent.submit(document.querySelector(".cam-editor"));
    expect(await screen.findByText("Someone else changed “Required quorum” while you had this open. That change was kept.")).toBeVisible();
    // One line says that it was saved and what was left: of two at once Orca may say one (#17086).
    const spoken = [...document.querySelectorAll('[aria-live="polite"][aria-atomic="true"], [role="status"]')].map((line) => line.textContent).filter(Boolean);
    expect(spoken).toEqual(["Draft saved. Someone else changed “Required quorum” while you had this open. That change was kept."]);
    expect(saveDraft.mock.calls[0][0]).toMatchObject({ quorumTarget: 25 });
  });
  it("saves nothing when what is stored cannot be read", async () => {
    let works = true;
    const saveDraft = vi.fn(async () => ({}));
    render(page(<CampaignsView api={{ load: async () => { if (!works) throw new TypeError("Failed to fetch"); return { campaigns: [ballot], canManageUnion: true }; }, saveDraft }} />));
    fireEvent.click(await screen.findByRole("button", { name: /^Edit.*Contract vote/ }));
    type(title(), "Contract vote 2027");
    works = false;
    fireEvent.submit(document.querySelector(".cam-editor"));
    expect(await screen.findByText(/^We couldn't check what is saved now, so nothing was saved/)).toHaveAttribute("role", "alert");
    expect(saveDraft).not.toHaveBeenCalled();
    expect(title()).toHaveValue("Contract vote 2027");
  });
  it("publishes no draft that somebody else changed unseen", async () => {
    let row = ballot;
    const publish = vi.fn(async () => ({}));
    render(page(<CampaignsView api={{ load: async () => ({ campaigns: [row], canManageUnion: true }), saveDraft: vi.fn(), publish }} />));
    const press = async () => {
      fireEvent.click(await screen.findByRole("button", { name: /^Publish.*Contract vote/ }));
      await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: t("en", "campaigns.confirm.publish.button") }).at(-1)); });
    };
    await screen.findByRole("button", { name: /^Publish.*Contract vote/ });
    row = { ...ballot, options: [...ballot.options, { id: "a", labelEn: "Abstain", labelEs: "", orderIndex: 3 }] };
    await press();
    expect(publish).not.toHaveBeenCalled();
    expect(await screen.findByText(t("en", "campaigns.publishChanged"))).toBeVisible();
    await waitFor(() => expect(document.querySelector(".cam-dialog")).toBeNull());
    await press();
    expect(publish).toHaveBeenCalledWith("ballot", "d1");
  });
  it("is not asked about once it closed because its draft was published", async () => {
    const publish = vi.fn(async () => ({}));
    const node = <CampaignsView api={{ load: async () => ({ campaigns: [ballot], canManageUnion: true }), saveDraft: vi.fn(), publish }} />;
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: /^Edit.*Contract vote/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Publish.*Contract vote/ }));
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: t("en", "campaigns.confirm.publish.button") }).at(-1)); });
    expect(title()).toBeNull();
    rerender(away());
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  });
});

// Some fields only mean something together, so a change
// here and one there to the same group is never mixed without a word.
describe("fields that belong together", () => {
  const ballot = { id: "d1", kind: "ballot", scope: "chapter", chapterId: "a", titleEn: "Remove officer", titleEs: "", bodyEn: "", bodyEs: "", closesAt: "2099-12-30T17:00:00Z", quorumTarget: 10, state: "draft", active: false,
    options: [{ id: "y", labelEn: "Yes", labelEs: "", orderIndex: 1 }, { id: "n", labelEn: "No", labelEs: "", orderIndex: 2 }] };
  const targets = [{ userId: "u-one", name: "Fictional One", role: "vp", scope: "chapter" }, { userId: "u-two", name: "Fictional Two", role: "vp", scope: "chapter" }];
  const STOP = "Nothing was saved, because someone else changed this first. Check it and save again.";
  const settle = async () => { await act(async () => {}); await act(async () => {}); };

  it("are kept or taken as one", () => {
    const over = (typed, now, groups) => { const { form, newer, kept } = layOver(typed, { bill: "1", position: "support", topic: "a" }, now, [], groups); return { form, newer, kept }; };
    const theirs = { bill: "2", position: "support", topic: "b" };
    const groups = [["bill", "position"]];
    expect(over({ bill: "1", position: "oppose", topic: "a" }, theirs, groups)).toEqual({ form: { bill: "1", position: "oppose", topic: "b" }, newer: { bill: "2" }, kept: ["topic"] });
    expect(over({ bill: "1", position: "support", topic: "mine" }, theirs, groups)).toEqual({ form: { ...theirs, topic: "mine" }, newer: { topic: "b" }, kept: ["bill"] });
  });

  const removal = (state) => ({ load: async () => ({ campaigns: [state.row], canManageUnion: true, canManageChapter: true }), saveDraft: vi.fn(), saveRemovalDraft: vi.fn(async () => ({})), publish: vi.fn(async () => ({})),
    removalTargets: async () => ({ items: targets }), removalDetails: async () => ({ enabled: true, byId: new Map([["d1", state.detail]]) }), recordRemovalOutcome: vi.fn() });
  it.each([["came back", true], ["stayed open", false]])("a reason keeps its officer in a removal ballot that %s", async (_name, left) => {
    const state = { row: ballot, detail: { targetUserId: "u-one", reason: "Reason written about officer One.", outcome: null } };
    const api = removal(state);
    const node = <CampaignsView api={api} />;
    const { rerender } = render(page(node));
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: /^Edit/ }));
    const editor = () => screen.getByTestId("officer-removal-editor");
    type(screen.getByDisplayValue("Reason written about officer One."), "My longer reason about officer One, with dates.");
    state.row = { ...ballot, titleEn: "Remove officer Two", quorumTarget: 30 };
    state.detail = { ...state.detail, targetUserId: "u-two" };
    if (left) { leaveAndReturn(rerender, node); await settle(); }
    else { fireEvent.submit(editor()); expect(await screen.findByText(STOP)).toBeVisible(); }
    await waitFor(() => { for (const value of ["Fictional Two", "Remove officer Two"]) expect(clashes().join()).toContain(`It is now “${value}”`); });
    expect(clashes()).toHaveLength(2);
    if (left) expect(taken()).toEqual(["Someone else changed “Required quorum” while you had this open. That change was kept."]);
    expect(api.saveRemovalDraft).not.toHaveBeenCalled();
    fireEvent.submit(editor());
    await waitFor(() => expect(api.saveRemovalDraft).toHaveBeenCalledTimes(1));
    expect(api.saveRemovalDraft.mock.calls[0][0]).toMatchObject({ targetUserId: "u-one", reason: "My longer reason about officer One, with dates.", titleEn: "Remove officer", quorumTarget: 30 });
    // Named after the save too.
    expect(await screen.findByText("Someone else changed “Required quorum” while you had this open. That change was kept.")).toBeVisible();
  });

  it("the number of choices stays with the options", async () => {
    let row = { ...ballot, maxSelections: 1, options: [...ballot.options, { id: "a", labelEn: "Third", labelEs: "", orderIndex: 3 }] };
    const saveDraft = vi.fn(async () => ({}));
    const node = <CampaignsView api={{ load: async () => ({ campaigns: [row], canManageUnion: true }), saveDraft }} />;
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: /^Edit/ }));
    fireEvent.click([...document.querySelectorAll(".cam-editor button")].filter(button => /remove/i.test(button.getAttribute("aria-label") || button.textContent)).at(-1));
    row = { ...row, maxSelections: 3 };
    leaveAndReturn(rerender, node);
    await waitFor(() => expect(clashes()).toEqual([expect.stringContaining("It is now “3”")]));
    fireEvent.submit(document.querySelector(".cam-editor"));
    await waitFor(() => expect(saveDraft).toHaveBeenCalledTimes(1));
    expect(saveDraft.mock.calls[0][0]).toMatchObject({ maxSelections: 1, options: [{ labelEn: "Yes" }, { labelEn: "No" }] });
  });

  it("a removal ballot whose officer changed unseen is not published", async () => {
    const state = { row: ballot, detail: { targetUserId: "u-one", reason: "Reason one, long enough.", outcome: null } };
    const api = removal(state);
    render(page(<CampaignsView api={api} />));
    await settle();
    const press = async () => {
      fireEvent.click(await screen.findByRole("button", { name: /^Publish/ }));
      await act(async () => { fireEvent.click([...document.querySelectorAll(".cam-dialog button")].at(-1)); });
      await settle();
    };
    await screen.findByRole("button", { name: /^Publish/ });
    state.detail = { ...state.detail, targetUserId: "u-two", reason: "Another reason about somebody else." };
    await press();
    expect(api.publish).not.toHaveBeenCalled();
    expect(await screen.findByText(t("en", "campaigns.publishChanged"))).toBeVisible();
    expect(await screen.findByText(/Another reason about somebody else/)).toBeVisible();
    await waitFor(() => expect(document.querySelector(".cam-dialog")).toBeNull());
    await press();
    expect(api.publish).toHaveBeenCalledTimes(1);
  });

  it("an officer who is no longer in the list is not called blank", async () => {
    const state = { row: ballot, detail: { targetUserId: "u-one", reason: "Reason written about officer One.", outcome: null } };
    const node = <CampaignsView api={{ ...removal(state), removalTargets: async () => ({ items: [targets[0]] }) }} />;
    const { rerender } = render(page(node));
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: /^Edit/ }));
    type(screen.getByDisplayValue("Reason written about officer One."), "My longer reason about officer One.");
    state.detail = { ...state.detail, targetUserId: "u-gone" };
    leaveAndReturn(rerender, node);
    await waitFor(() => expect(clashes()).toHaveLength(1));
    expect(clashes()[0]).not.toMatch(/blank|It is now/);
  });
});
