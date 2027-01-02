// An organization's units and the details of its local on the keeper of typed text
// (src/lib/keptDrafts.jsx). The save of the details replaces the whole record.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminView } from "../src/views/AdminView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { ChapterUnitsCard, LocalProfileCard } from "../src/features/orgSetup/ChapterUnitsCard.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";

const en = (key, values) => t("en", key, values);
const later = () => { let done, fail; const promise = new Promise((resolve, reject) => { done = resolve; fail = reject; }); return { promise, done, fail }; };
function App({ scope = "one", lang = "en", onNotice, children }) {
  const keeper = useKeeper(scope);
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper} onNotice={onNotice}>{children}</KeptDraftsProvider></LanguageProvider>;
}
const page = (node, scope) => <App scope={scope}><div key={scope}>{node}</div></App>;
const away = scope => <App scope={scope}><p>Messages</p></App>;
const question = () => screen.queryByRole("dialog", { name: /^Discard unsaved changes to / });
const ask = () => { act(() => { allowWorkspaceNavigation("/m/x", { scopeChange: true, retry: () => {} }); }); return question(); };
const answer = name => fireEvent.click(within(question()).getByRole("button", { name }));
const type = (node, value) => fireEvent.change(node, { target: { value } });
const submit = async node => { const form = node.closest("form"); await act(async () => { fireEvent.submit(form); }); };
const leaveAndReturn = (rerender, node, named, again = node) => {
  rerender(away());
  expect(ask()).toHaveAccessibleName(`Discard unsaved changes to ${named}?`);
  answer("Cancel");
  rerender(page(again));
};
const nothingLeft = rerender => { rerender(away()); expect(ask()).toBeNull(); };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("the organization's own page", () => {
  it("keeps a unit, and Edit on another one asks first", async () => {
    const unit = { id: "u1", chapterId: "c", chapterName: "Fleet", name: "Garage 4", kind: "worksite", headcount: 38 };
    const api = { listChapterUnits: async () => [unit], saveChapterUnit: vi.fn(async () => [unit]), deleteChapterUnit: vi.fn() };
    const node = <ChapterUnitsCard api={api} chapters={[{ id: "c", name: "Fleet" }]} />;
    const name = () => screen.findByLabelText(en("units.name"));
    const { rerender } = render(page(node));
    type(await name(), "Night crew");
    leaveAndReturn(rerender, node, "“Night crew”");
    fireEvent.click(await screen.findByRole("button", { name: en("units.edit", { name: "Garage 4" }) }));
    expect(await name()).toHaveValue("Night crew");
    answer("Cancel");
    await submit(await name());
    expect(api.saveChapterUnit).toHaveBeenCalledWith(expect.objectContaining({ name: "Night crew" }));
    nothingLeft(rerender);
  });
  it("reads the details of the local again when a refused chapter switch emptied the forms", async () => {
    const stored = { officeAddress: "1 Main St", phone: "", officeHours: "9 to 5", employer: "Harbor Transit", canEdit: true, units: [] };
    const api = { loadLocalProfile: async () => stored, saveLocalProfile: vi.fn(async sent => ({ ...stored, ...sent })) };
    const staying = scope => <App scope={scope}><LocalProfileCard api={api} /></App>;
    const { rerender } = render(staying("one"));
    const hours = () => screen.findByLabelText(en("localProfile.officeHours"));
    expect(await hours()).toHaveValue("9 to 5");
    rerender(staying("two"));
    await waitFor(async () => expect(await hours()).toHaveValue("9 to 5"));
    expect(screen.queryByText(/Someone else changed/)).toBeNull();
    await submit(await hours());
    expect(api.saveLocalProfile.mock.calls[0][0]).toMatchObject({ officeAddress: "1 Main St", officeHours: "9 to 5", employer: "Harbor Transit" });
  });
  it("opens the details of the local without a word about somebody else", async () => {
    const stored = { officeAddress: "1 Main St", phone: "555 0100", officeHours: "9 to 5", employer: "Harbor Transit", canEdit: true, units: [] };
    render(page(<LocalProfileCard api={{ loadLocalProfile: async () => stored, saveLocalProfile: vi.fn() }} />));
    expect(await screen.findByLabelText(en("localProfile.officeHours"))).toHaveValue("9 to 5");
    await act(async () => {});
    expect(screen.queryByText(/Someone else changed/)).toBeNull();
  });
  it("puts what was typed over the newest details, not over all of them", async () => {
    const profile = employer => ({ officeAddress: "", phone: "", officeHours: "", employer, contractStartsOn: null, contractEndsOn: null, canEdit: true, units: [] });
    const node = employer => <LocalProfileCard api={{ loadLocalProfile: async () => profile(employer), saveLocalProfile: async () => profile(employer) }} />;
    const hours = () => screen.findByLabelText(en("localProfile.officeHours"));
    const { rerender } = render(page(node("Port Transit")));
    type(await hours(), "9 to 5");
    leaveAndReturn(rerender, null, "the details of your campaign", node("Harbor Transit"));
    expect(await hours()).toHaveValue("9 to 5");
    await waitFor(() => expect(screen.getByLabelText(en("localProfile.employer"))).toHaveValue("Harbor Transit"));
  });
});

describe.each(["en", "es"])("a pending existing unit save (%s)", lang => {
  const chapters = [{ id: "ch-a", name: "Alder" }, { id: "ch-b", name: "Birch" }];
  const name = () => screen.getByLabelText(t(lang, "units.name"));
  const original = { id: "u1", chapterId: "ch-a", name: "Original", kind: "worksite", headcount: 38 };
  const unsaved = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

  async function start(storedName = "Garage") {
    const reply = later();
    const onNotice = vi.fn();
    let row = { ...original, name: storedName };
    const save = vi.fn(async sent => { row = sent; return [row]; }).mockImplementationOnce(() => reply.promise);
    const list = vi.fn(async () => [row]);
    const api = { listChapterUnits: list, saveChapterUnit: save, deleteChapterUnit: vi.fn() };
    const card = <App lang={lang}><ChapterUnitsCard api={api} chapters={chapters} onNotice={onNotice} /></App>;
    const { rerender } = render(card);
    const leave = () => rerender(<App lang={lang}><p>Messages</p></App>);
    const open = () => act(async () => { rerender(card); });
    const back = async () => { leave(); await open(); };
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "units.edit", { name: row.name }) }));
    type(name(), "Original");
    await submit(name());
    const finish = () => act(async () => { row = original; reply.done([row]); });
    return { finish, leave, open, back, list, save, onNotice, refuse: reply.fail };
  }

  it.each(["early", "stale"])("keeps the retyped name despite the %s list response", async order => {
    const { back, list, finish, save } = await start("Later");
    type(name(), "Later");
    const firstRead = later(), reload = later();
    list.mockReturnValueOnce(firstRead.promise).mockReturnValueOnce(reload.promise);
    await back();
    if (order === "early") await act(async () => { firstRead.done([original]); });
    expect(name()).toHaveValue("Later");
    await finish();
    expect(name()).toHaveValue("Later");
    expect(unsaved()).toBe(true);
    await act(async () => { reload.done([original]); });
    if (order === "stale") await act(async () => { firstRead.done([{ ...original, name: "Later" }]); });
    expect(screen.getByRole("button", { name: t(lang, "units.edit", { name: "Original" }) })).toBeVisible();
    expect(unsaved()).toBe(true);
    await back();
    expect(name()).toHaveValue("Later");
    expect(save.mock.calls).toEqual([[original]]);
    await submit(name());
    expect(save.mock.calls).toEqual([[original], [{ ...original, name: "Later" }]]);
    expect(unsaved()).toBe(false);
  });

  it.each(["before", "after"])("keeps the retyped old name when returning %s success", async timing => {
    const { leave, open, finish, save } = await start("Later");
    type(name(), "Later");
    leave();
    if (timing === "before") await open();
    await finish();
    if (timing === "after") await open();
    expect(save.mock.calls).toEqual([[original]]);
    expect(name()).toHaveValue("Later");
    expect(unsaved()).toBe(true);
    await submit(name());
    expect(save.mock.calls).toEqual([[original], [{ ...original, name: "Later" }]]);
    expect(name()).toHaveValue("");
    expect(unsaved()).toBe(false);
  });

  it("keeps the old name and a new chapter across two visits during one save", async () => {
    const { back, leave, open, finish, save } = await start("Later");
    type(name(), "Later");
    await back();
    type(screen.getByLabelText(t(lang, "units.chapter")), "ch-b");
    leave();
    await finish();
    await open();
    expect(name()).toHaveValue("Later");
    await submit(name());
    expect(save.mock.calls).toEqual([[original], [{ ...original, name: "Later", chapterId: "ch-b" }]]);
  });

  it.each(["before", "after"])("treats the old name as saved when back %s a refusal", async timing => {
    const { leave, open, refuse, save } = await start("Later");
    type(name(), "Later");
    leave();
    if (timing === "before") await open();
    await act(async () => { refuse({ code: "23505" }); });
    expect(unsaved()).toBe(false);
    if (timing === "after") await open();
    expect(save.mock.calls).toEqual([[original]]);
    leave();
    await open();
    expect(name()).toHaveValue("");
  });

  it("keeps later edits unsaved on the same unit until the next save", async () => {
    const { finish, back, save, onNotice } = await start();
    type(name(), "Later");
    await finish();
    expect(save.mock.calls).toEqual([[original]]);
    expect(name()).toHaveValue("Later");
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(lang === "en"
      ? "Saved “Original” in Alder. Your later changes are still unsaved."
      : "Se guardó «Original» en Alder. Tus cambios posteriores siguen sin guardarse.");
    await back();
    expect(name()).toHaveValue("Later");
    expect(name().closest("form")).toHaveAccessibleName(t(lang, "units.editTitle"));
    await submit(name());
    expect(save.mock.calls).toEqual([[original], [{ ...original, name: "Later" }]]);
    expect(name()).toHaveValue("");
    await back();
    expect(name()).toHaveValue("");
  });

  it("keeps later edits on the same unit after a refusal", async () => {
    const { refuse, back, save, onNotice } = await start();
    type(name(), "Later");
    await act(async () => { refuse({ code: "23505" }); });
    expect(screen.getByRole("alert")).toHaveTextContent(t(lang, "units.duplicate"));
    expect(onNotice).not.toHaveBeenCalled();
    expect(name()).toHaveValue("Later");
    await back();
    expect(name()).toHaveValue("Later");
    await submit(name());
    expect(save.mock.calls).toEqual([[original], [{ ...original, name: "Later" }]]);
  });
});

describe.each(["en", "es"])("a pending new unit save (%s)", lang => {
  const chapters = [{ id: "ch-a", name: "Alder" }, { id: "ch-b", name: "Birch" }];
  const name = () => screen.getByLabelText(t(lang, "units.name"));
  const chapter = () => screen.getByLabelText(t(lang, "units.chapter"));
  const original = { id: null, name: "Original", chapterId: "ch-a", kind: "unit", headcount: null };

  async function start() {
    const reply = later();
    const onNotice = vi.fn();
    const api = { listChapterUnits: async () => [], saveChapterUnit: vi.fn(() => reply.promise), deleteChapterUnit: vi.fn() };
    const card = <App lang={lang}><ChapterUnitsCard api={api} chapters={chapters} onNotice={onNotice} /></App>;
    const { rerender } = render(card);
    const back = async () => {
      rerender(<App lang={lang}><p>Messages</p></App>);
      await act(async () => { rerender(card); });
    };
    await screen.findByLabelText(t(lang, "units.name"));
    type(name(), original.name);
    await submit(name());
    return { reply, onNotice, back, save: api.saveChapterUnit };
  }

  it.each([
    ["both edits", "Later draft", "ch-b", false],
    ["the new name", "Later draft", "ch-a", false],
    ["the new campaign", "Original", "ch-b", false],
    ["both edits on a return before the reply", "Later draft", "ch-b", true],
  ])("keeps %s when the original saves, including on the next visit", async (_, nextName, nextChapter, returnFirst) => {
    const { reply, onNotice, back, save } = await start();
    if (returnFirst) await back();
    if (nextName !== original.name) type(name(), nextName);
    if (nextChapter !== original.chapterId) type(chapter(), nextChapter);
    await act(async () => { reply.done([{ ...original, id: "saved", chapterName: "Alder" }]); });
    expect(name()).toHaveValue(nextName);
    expect(chapter()).toHaveValue(nextChapter);
    await back();
    expect(name()).toHaveValue(nextName);
    expect(chapter()).toHaveValue(nextChapter);
    expect(save.mock.calls).toEqual([[original]]);
    expect(onNotice).toHaveBeenCalledWith(lang === "en" ? "Saved “Original” in Alder." : "Se guardó «Original» en Alder.");
  });

  // The old Admin desk stops publishing notices on unmount. Only the keeper
  // can show the result then, and only within the original signed-in scope.
  async function startDesk() {
    const reply = later();
    const notice = vi.fn();
    const desk = { ...fallbackData.adminDesk, organization: { ...fallbackData.adminDesk.organization, scope: "organization", chapters } };
    const member = { id: "person", initials: "AR", organizationId: "org", chapterId: "ch-a", organizationRoles: ["admin"] };
    const api = { loadDesk: async () => desk, listChapterUnits: async () => [], deleteChapterUnit: vi.fn(), saveChapterUnit: vi.fn(() => reply.promise) };
    const admin = <App lang={lang} onNotice={notice}><AdminView data={{ member }} api={api} onNotice={notice} /></App>;
    const { rerender } = render(admin);
    const field = () => screen.findByLabelText(t(lang, "units.name"));
    type(await field(), "Original");
    await submit(name());
    const leave = (scope = "one") => rerender(<App lang={lang} scope={scope} onNotice={notice}><p>Messages</p></App>);
    const back = async () => { leave(); rerender(admin); await field(); };
    const finish = async () => {
      await act(async () => { reply.done([{ ...original, id: "saved", chapterName: "Alder" }]); });
      expect(api.saveChapterUnit.mock.calls).toEqual([[original]]);
    };
    return { notice, leave, back, finish };
  }

  it.each([false, true])("confirms the submitted chapter after a campaign-only edit (Admin remount: %s)", async remount => {
    const { notice, back, finish } = await startDesk();
    if (remount) await back();
    const selected = () => within(name().closest("form")).getByLabelText(t(lang, "units.chapter"));
    type(selected(), "ch-b");
    await finish();
    expect(name()).toHaveValue("Original");
    expect(selected()).toHaveValue("ch-b");
    await back();
    expect(name()).toHaveValue("Original");
    expect(selected()).toHaveValue("ch-b");
    const receipt = lang === "en" ? "Saved “Original” in Alder." : "Se guardó «Original» en Alder.";
    expect(notice.mock.calls).toEqual([remount ? [receipt, { failure: false }] : [receipt]]);
  });

  it("does not announce an earlier Admin save in another scope", async () => {
    const { notice, leave, finish } = await startDesk();
    leave("another-member-or-hat");
    await finish();
    expect(notice).not.toHaveBeenCalled();
  });

  it("clears the unchanged submission and does not restore it on return", async () => {
    const { reply, back, save } = await start();
    await act(async () => { reply.done([]); });
    expect(name()).toHaveValue("");
    await back();
    expect(name()).toHaveValue("");
    expect(save.mock.calls).toEqual([[original]]);
  });

  it("explains a refused save and keeps the newer edits", async () => {
    const { reply, back, save, onNotice } = await start();
    type(name(), "Later draft");
    type(chapter(), "ch-b");
    await act(async () => { reply.fail({ code: "23505" }); });
    expect(screen.getByRole("alert")).toHaveTextContent(t(lang, "units.duplicate"));
    expect(onNotice).not.toHaveBeenCalled();
    expect(name()).toHaveValue("Later draft");
    expect(chapter()).toHaveValue("ch-b");
    await back();
    expect(name()).toHaveValue("Later draft");
    expect(chapter()).toHaveValue("ch-b");
    expect(save.mock.calls).toEqual([[original]]);
  });
});

describe("a form that stays open", () => {
  const landed = async (node, { ready = async () => {}, field, value, was, sent, reply }) => {
    const { rerender } = render(page(node));
    await ready();
    type(await field(), value);
    await submit(await field());
    rerender(away());
    rerender(page(node));
    await waitFor(async () => expect(await field()).toHaveValue(value));
    await act(async () => { sent.done(reply); });
    await waitFor(async () => expect(await field()).toHaveValue(was));
    nothingLeft(rerender);
  };
  it("is empty again for a new unit, over the list with it", async () => {
    const sent = later();
    const unit = name => ({ id: name, chapterId: "c", chapterName: "Fleet", name, kind: "worksite", headcount: 38 });
    let units = [unit("Garage 4")];
    const api = { listChapterUnits: async () => units, saveChapterUnit: () => { units = [unit("Garage 4"), unit("Night crew")]; return sent.promise; }, deleteChapterUnit: vi.fn() };
    await landed(<ChapterUnitsCard api={{ ...api, listChapterUnits: vi.fn(async () => units) }} chapters={[{ id: "c", name: "Fleet" }]} />, {
      field: () => screen.findByLabelText(en("units.name")), value: "Night crew", was: "", sent, reply: [] });
  });
});

describe("over a newer record", () => {
  const clashes = () => screen.queryAllByText(/^Someone else changed “.* Your version is still here/).map(line => line.textContent);
  const now = value => [expect.stringContaining(`It is now “${value}”`)];
  const back = (rerender, node) => { rerender(away()); rerender(page(node)); };

  it("a unit keeps its newer headcount, and names the name both changed", async () => {
    let unit = { id: "u1", chapterId: "c", chapterName: "Fleet", name: "Garage 4", kind: "worksite", headcount: 38 };
    const api = { listChapterUnits: async () => [unit], saveChapterUnit: vi.fn(async () => [unit]), deleteChapterUnit: vi.fn() };
    const node = <ChapterUnitsCard api={api} chapters={[{ id: "c", name: "Fleet" }]} />;
    const name = () => screen.findByLabelText(en("units.name"));
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: en("units.edit", { name: "Garage 4" }) }));
    type(await name(), "Garage 4 and yard");
    unit = { ...unit, name: "Garage Four", headcount: 41 };
    back(rerender, node);
    await waitFor(() => expect(clashes()).toEqual(now("Garage Four")));
    expect(await name()).toHaveValue("Garage 4 and yard");
    await submit(await name());
    expect(api.saveChapterUnit).toHaveBeenCalledWith(expect.objectContaining({ id: "u1", name: "Garage 4 and yard", headcount: 41 }));
    expect(await name()).toHaveValue("");
  });

  it("the details of a local name the hours both changed", async () => {
    const profile = hours => ({ officeAddress: "", phone: "", officeHours: hours, employer: "Port Transit", contractStartsOn: null, contractEndsOn: null, canEdit: true, units: [] });
    const node = hours => <LocalProfileCard api={{ loadLocalProfile: async () => profile(hours), saveLocalProfile: vi.fn() }} />;
    const hours = () => screen.findByLabelText(en("localProfile.officeHours"));
    const { rerender } = render(page(node("9 to 5")));
    expect(await hours()).toHaveValue("9 to 5");
    type(await hours(), "8 to 4");
    back(rerender, node("10 to 6"));
    await waitFor(() => expect(clashes()).toEqual(now("10 to 6")));
    expect(await hours()).toHaveValue("8 to 4");
  });

});
