// #9491: people in a department or another group below a unit or a chapter, on
// the website: in an Admin's Organization groups and in an officer's Your groups.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { PlaneGroupDirectory } from "../src/features/chapterAccess/StewardGroupDirectory.jsx";
import { GroupManagementCard } from "../src/features/orgSetup/GroupManagementCard.jsx";
import { GroupPeople } from "../src/features/orgSetup/GroupPeople.jsx";
import { createGroupPlacementApi } from "../src/lib/groupPlacementsApi.js";
import { createOrganizationGroupApi } from "../src/features/orgSetup/groupsApi.js";
import { createChapterAccessApi } from "../src/lib/chapterAccessApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const fleet = { id: "fleet", name: "Fleet" };
const WORDS = {
  en: { title: "People in this group", add: "Add someone", none: "No one is in this group yet.", refused: /^Nothing changed\./, unconfirmed: /^The change could not be confirmed\./ },
  es: { title: "Personas en este grupo", add: "Añadir a alguien", none: "Todavía no hay nadie en este grupo.", refused: /^No cambió nada\./, unconfirmed: /^No se pudo confirmar el cambio\./ },
};
// A small server: who is in Fleet, and everybody in the unit above it.
function server({ here = ["ana"], unit = ["ana", "ben", "cleo"], within: place = { name: "Depot", unit: true }, also = {} } = {}) {
  const names = { ana: "Ana Ruiz", ben: "Ben Ortiz", cleo: "Cleo Park", ana2: "Ana Ruiz" };
  const state = { here: [...here] };
  const person = userId => ({ userId, name: names[userId] ?? "", here: state.here.includes(userId), sameName: false, also: also[userId] ?? [] });
  return {
    state,
    read: vi.fn(async (groupId, { find = null, offset = 0 } = {}) => {
      const listed = (find ? unit.filter(id => (names[id] ?? "").toLowerCase().includes(find.toLowerCase())) : state.here);
      return { people: listed.slice(offset, offset + 25).map(person), total: listed.length, hasMore: listed.length > offset + 25, within: place, moveTo: [{ id: "night", path: "Fleet / Night crew" }, { id: "shop", path: "Workshop" }] };
    }),
    set: vi.fn(async ({ userId, from, to }) => { state.here = to === "fleet" ? [...state.here, userId] : state.here.filter(id => id !== userId || from !== "fleet"); return { userId, changed: true }; }),
  };
}
const mount = (api, lang = "en") => render(<LanguageProvider lang={lang}><GroupPeople api={api} group={fleet} /></LanguageProvider>);
const search = async (text, lang = "en") => { fireEvent.change(await screen.findByLabelText(WORDS[lang].add), { target: { value: text } }); };
const failure = code => Object.assign(new Error("refused"), { code });

afterEach(cleanup);

describe("the people form", () => {
  it("lists who is in the group with their other groups, and adds somebody from the unit by name", async () => {
    const api = server({ also: { ana: ["Night crew", "Volunteers"] } });
    mount(api);
    const section = await screen.findByRole("region", { name: "People in this group" });
    expect(await within(section).findByText("Ana Ruiz")).toBeVisible();
    expect(within(section).getByText("Also in Night crew and Volunteers")).toBeVisible();
    expect(within(section).getByText("You can add people who are in Depot. They get this group's notices. Who can see their issues does not change.")).toBeVisible();
    await search("a");
    const found = await screen.findByRole("group", { name: "People you can add" });
    expect(await within(found).findByText("Already in this group")).toBeVisible();
    await search("ben");
    fireEvent.click(await screen.findByRole("button", { name: "Add Ben Ortiz to Fleet" }));
    expect(await screen.findByText("Ben Ortiz is now in Fleet.")).toHaveAttribute("aria-live", "polite");
    expect(api.set).toHaveBeenCalledExactlyOnceWith({ userId: "ben", to: "fleet" });
    await waitFor(() => expect(within(section).getByRole("button", { name: "Take Ben Ortiz out of Fleet" })).toBeVisible());
    expect(screen.getByLabelText("Add someone")).toHaveValue("");
  });

  it("asks the server once after typing stops, and ignores an answer to an older search", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const api = server(); mount(api);
      await screen.findByText("Ana Ruiz");
      const answers = {};
      const usual = api.read.getMockImplementation();
      api.read.mockImplementation((id, options = {}) => options.find ? new Promise(resolve => { answers[options.find] = async () => resolve(await usual(id, options)); }) : usual(id, options));
      for (const text of ["b", "be", "ben"]) { await search(text); await act(() => vi.advanceTimersByTimeAsync(100)); }
      await act(() => vi.advanceTimersByTimeAsync(400));
      expect(Object.keys(answers)).toEqual(["ben"]);
      await search("cleo");
      await act(() => vi.advanceTimersByTimeAsync(400));
      await act(async () => { await answers.cleo(); });
      await act(async () => { await answers.ben(); });
      expect(screen.getByRole("button", { name: "Add Cleo Park to Fleet" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Add Ben Ortiz to Fleet" })).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("moves somebody to a group that is chosen first, and takes somebody out", async () => {
    const api = server({ here: ["ana", "ben"] }); mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "Move Ana Ruiz" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "Move" });
    expect(within(dialog).getByText("Choose where they go.")).toBeVisible();
    fireEvent.click(confirm);
    expect(api.set).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Move to"), { target: { value: "night" } });
    fireEvent.click(confirm);
    expect(await screen.findByText("Ana Ruiz is now in Fleet / Night crew.")).toBeVisible();
    expect(api.set).toHaveBeenLastCalledWith({ userId: "ana", from: "fleet", to: "night" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Take Ben Ortiz out of Fleet" }));
    expect(await screen.findByText("Ben Ortiz is no longer in Fleet.")).toBeVisible();
    expect(api.set).toHaveBeenLastCalledWith({ userId: "ben", from: "fleet" });
    expect(await screen.findByText("No one is in this group yet.")).toBeVisible();
  });

  it.each(["en", "es"])("says what a refusal and a lost answer mean, and reads the list again (%s)", async lang => {
    const api = server({ here: [] }); mount(api, lang);
    expect(await screen.findByText(WORDS[lang].none)).toBeVisible();
    for (const [error, words] of [[failure("PT409"), "refused"], [failure("22023"), "refused"], [new Error("lost"), "unconfirmed"]]) {
      const reads = api.read.mock.calls.length;
      api.set.mockRejectedValueOnce(error);
      await search("ben", lang);
      fireEvent.click(await screen.findByRole("button", { name: lang === "en" ? "Add Ben Ortiz to Fleet" : "Añadir a Ben Ortiz a Fleet" }));
      expect((await screen.findAllByRole("alert")).at(-1)).toHaveTextContent(WORDS[lang][words]);
      await waitFor(() => expect(api.read.mock.calls.length).toBeGreaterThan(reads));
      fireEvent.change(screen.getByLabelText(WORDS[lang].add), { target: { value: "" } });
    }
  });

  it("sends a press once while the first is on its way", async () => {
    const api = server({ here: [] }); let answer;
    api.set.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
    mount(api); await search("ben");
    const add = await screen.findByRole("button", { name: "Add Ben Ortiz to Fleet" });
    fireEvent.click(add); fireEvent.click(add); fireEvent.keyDown(add, { key: "Enter" });
    expect(api.set).toHaveBeenCalledTimes(1);
    expect(add).toHaveAttribute("aria-busy", "true");
    await act(async () => answer({ userId: "ben", changed: true }));
  });

  it("shows nothing to somebody who may not place people, on an older server, or in a campaign or unit", async () => {
    for (const read of [vi.fn().mockRejectedValue(failure("42501")), vi.fn().mockRejectedValue(failure("PGRST202")), vi.fn().mockRejectedValue(failure("42883")), vi.fn().mockResolvedValue(null)]) {
      const { container, unmount } = mount({ read });
      await waitFor(() => expect(container).toBeEmptyDOMElement());
      unmount();
    }
    // The reach went away between the reading and the press: the press still gets its answer.
    const api = server({ here: ["ana"] }); mount(api);
    const takeOut = await screen.findByRole("button", { name: "Take Ana Ruiz out of Fleet" });
    api.set.mockRejectedValue(failure("42501")); api.read.mockRejectedValue(failure("42501"));
    fireEvent.click(takeOut);
    expect(await screen.findByRole("alert")).toHaveTextContent(/^Nothing changed\./);
    await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
  });

  it("offers another try when the list or the search cannot be read", async () => {
    const api = server(); api.read.mockRejectedValueOnce(new Error("down"));
    mount(api);
    expect(await screen.findByRole("alert")).toHaveTextContent("The people in this group could not be read. Try again.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Ana Ruiz");
    api.read.mockRejectedValueOnce(new Error("down"));
    await search("ben");
    expect(await screen.findByRole("alert")).toHaveTextContent("The search did not finish.");
    await search("nobody");
    expect(await screen.findByText("No one in Depot matches that name. A campaign chair or Admin of the campaign adds people to Depot in “Roles, units and committees”.")).toBeVisible();
  });

  it("pages a long list, and steps back when the last page empties", async () => {
    const here = Array.from({ length: 26 }, (_, index) => `p${index}`);
    const api = server({ here }); mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    await screen.findByText("Page 2");
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Take Name not available out of Fleet" })).toHaveLength(1));
    api.state.here = here.slice(0, 25);
    fireEvent.click(screen.getByRole("button", { name: "Take Name not available out of Fleet" }));
    await waitFor(() => expect(screen.queryByText("Page 2")).toBeNull());
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Take Name not available out of Fleet" })).toHaveLength(25));
  });
});

describe("where the form opens", () => {
  const people = (over = {}) => ({ groupId: "fleet", places: true, total: 0, hasMore: false, within: { name: "Depot", kind: "unit" }, moveTo: [], people: [], ...over });
  it("in Admin, inside a department and not in a unit or a campaign", async () => {
    const tree = { null: [{ id: "top", name: "Union", kind: "union", level: "top", chapterId: null }], top: [{ id: "north", name: "North", kind: "chapter", level: "chapter", chapterId: "n" }],
      north: [{ id: "depot", name: "Depot", kind: "unit", level: "unit", chapterId: null }], depot: [{ id: "fleet", name: "Fleet", kind: "department", level: "inside", chapterId: null }], fleet: [] };
    const rpc = vi.fn(async (name, args) => {
      if (name === "list_admin_organization_group_children") return { data: { items: tree[args.p_parent_id], hasMore: false, canAdd: ["north", "depot", "fleet"].includes(args.p_parent_id), canArrange: args.p_parent_id === "top" }, error: null };
      return { data: people(), error: null };
    });
    render(<LanguageProvider lang="en"><GroupManagementCard api={createOrganizationGroupApi({ rpc }, "org", "me")} /></LanguageProvider>);
    for (const name of ["North", "Depot", "Fleet"]) {
      expect(screen.queryByRole("region", { name: "People in this group" })).toBeNull();
      fireEvent.click(await screen.findByRole("button", { name }));
    }
    expect(await screen.findByText("No one is in this group yet.")).toBeVisible();
    expect(rpc).toHaveBeenCalledWith("get_group_placements", { p_selected_hat: "admin", p_expected_organization_id: "org", p_group_id: "fleet", p_find: null, p_offset: 0, p_limit: 25 });
  });

  it.each([["coordinator", true], ["vp", true], ["steward", false], ["advisor", false]])("in %s's groups: %s", async (hat, offered) => {
    const items = { null: [{ id: "fleet", parentId: null, name: "Fleet", kind: "department" }], fleet: [] };
    const rpc = vi.fn(async (name, args) => ({ data: name === "get_group_placements" ? people() : { items: items[args.p_parent_id], hasMore: false }, error: null }));
    window.history.replaceState(null, "", `/m/${hat}`);
    render(<LanguageProvider lang="en"><WorkspacePages view={hat} hat={hat} location={`/m/${hat}`} navigate={vi.fn()} menu={false} explainer={false}>
      <PlaneGroupDirectory api={createChapterAccessApi({ rpc })} member={{ id: "me", organizationId: "org", chapterId: "n" }} />
    </WorkspacePages></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Browse groups" }));
    fireEvent.click(await screen.findByRole("button", { name: "Fleet" }));
    await screen.findByText("No groups to show here.");
    if (offered) {
      expect(await screen.findByRole("region", { name: "People in this group" })).toBeVisible();
      expect(rpc).toHaveBeenCalledWith("get_group_placements", expect.objectContaining({ p_selected_hat: hat, p_expected_organization_id: "org", p_group_id: "fleet" }));
    } else expect(rpc.mock.calls.some(([name]) => name === "get_group_placements")).toBe(false);
    window.history.replaceState(null, "", "/");
  });
});

describe("the people receipts", () => {
  const good = { groupId: "g", places: true, total: 1, hasMore: false, within: { name: "Depot", kind: "unit" }, moveTo: [{ id: "n", path: "Night" }], people: [{ userId: "a", name: null, here: true, sameName: true, also: ["Shop", null] }] };
  it("reads a good answer and refuses a broken one", async () => {
    const call = vi.fn(async () => ({ data: good, error: null }));
    const answers = data => call.mockResolvedValueOnce({ data, error: null });
    const api = createGroupPlacementApi({ rpc: call }, "org", "vp");
    expect(await api.read("g", { find: "a", offset: 25 })).toEqual({ people: [{ userId: "a", name: "", here: true, sameName: true, also: ["Shop"] }], total: 1, hasMore: false, within: { name: "Depot", unit: true }, moveTo: [{ id: "n", path: "Night" }] });
    expect(call).toHaveBeenCalledWith("get_group_placements", { p_selected_hat: "vp", p_expected_organization_id: "org", p_group_id: "g", p_find: "a", p_offset: 25, p_limit: 25 });
    answers({ groupId: "g", places: false });
    expect(await api.read("g")).toBeNull();
    for (const broken of [null, { ...good, groupId: "other" }, { ...good, places: "yes" }, { ...good, people: null }, { ...good, total: -1 }, { ...good, within: null }, { ...good, people: [{ userId: "a" }] }, { ...good, moveTo: [{ id: "n" }] }]) {
      answers(broken);
      await expect(api.read("g")).rejects.toThrow("Invalid group people receipt");
    }
    answers({ userId: "a", changed: false });
    expect(await api.set({ userId: "a", from: "g", to: "n" })).toEqual({ userId: "a", changed: false });
    expect(call).toHaveBeenLastCalledWith("set_group_placement", { p_selected_hat: "vp", p_expected_organization_id: "org", p_user_id: "a", p_from_group_id: "g", p_to_group_id: "n" });
    answers({ userId: "b", changed: true });
    await expect(api.set({ userId: "a", to: "n" })).rejects.toThrow("Invalid group placement receipt");
    call.mockResolvedValueOnce({ data: null, error: { code: "PT409", message: "moved" }, status: 409 });
    await expect(api.set({ userId: "a", to: "n" })).rejects.toMatchObject({ code: "PT409", status: 409 });
    for (const [client, org, hat] of [[null, "org", "vp"], [{ rpc: call }, null, "vp"], [{ rpc: call }, "org", "steward"], [{ rpc: call }, "org", null]]) expect(createGroupPlacementApi(client, org, hat)).toBeNull();
  });
});
