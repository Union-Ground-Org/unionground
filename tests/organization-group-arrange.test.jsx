// #9491: an organization Admin adds regions above
// chapters, moves a chapter after reading what the move changes, and assigns a
// Coordinator or President inside the region.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GroupManagementCard } from "../src/features/orgSetup/GroupManagementCard.jsx";
import { createOrganizationGroupApi } from "../src/features/orgSetup/groupsApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const top = { id: "top", name: "Example union", kind: "union", level: "top", chapterId: null };
const north = { id: "north", name: "North region", kind: "Region", level: "above", chapterId: null };
const south = { id: "south", name: "South region", kind: "Region", level: "above", chapterId: null };
const lake = { id: "g-lake", name: "Lakeview", kind: "chapter", level: "chapter", chapterId: "lake" };
const mill = { id: "g-mill", name: "Millbrook", kind: "chapter", level: "chapter", chapterId: "mill" };
const sam = { userId: "sam", name: "Sam Osei", role: "coordinator", chapters: ["Millbrook"], groups: ["north"] };
const mei = { userId: "mei", name: "Mei Tran", role: "vp", chapters: ["Lakeview"], groups: [] };

function check(over = {}) {
  return { chapterId: "lake", from: "top", to: "north", moves: true, seen: "seen-1", gains: [{ userId: "ana", name: "Ana Ruiz", role: "steward" }, { userId: "sam", name: "Sam Osei", role: "coordinator" }],
    gainsCount: 2, loses: [], losesCount: 0, settings: ["forms", "templates"], settingsReleased: true, timeZone: "America/New_York", timeZoneAfter: "America/Chicago", noticesGained: 1, noticesLost: 0, ...over };
}
function fakeApi({ officers = [sam, mei], selfId = "me", places = [north, south] } = {}) {
  const tree = { [top.id]: [lake, mill, south, north], [north.id]: [], [south.id]: [], [lake.id]: [] };
  const people = officers.map(person => ({ ...person, groups: [...person.groups] }));
  return {
    tree, people, selfId,
    read: vi.fn(async parent => ({ items: parent ? [...tree[parent]] : [top], hasMore: false, canAdd: parent === lake.id, canArrange: [top.id, north.id, south.id].includes(parent) })),
    create: vi.fn(async draft => { tree[draft.parentId].push({ id: draft.id, name: draft.name, kind: draft.kind, level: "above", chapterId: null }); return draft; }),
    arrangement: vi.fn(async () => ({ groups: places.map(({ id, name, kind, path = name }) => ({ id, name, kind, path })), officers: people.map(person => ({ ...person, groups: [...person.groups] })) })),
    previewMove: vi.fn(async () => check()),
    moveChapter: vi.fn(async () => ({ chapterId: "lake", changed: true })),
    setOfficer: vi.fn(async ({ userId, groupId, enabled }) => {
      const person = people.find(row => row.userId === userId);
      person.groups = enabled ? [...person.groups, groupId] : person.groups.filter(id => id !== groupId);
      return { changed: true };
    }),
  };
}
const mount = (api, lang = "en") => render(<LanguageProvider lang={lang}><GroupManagementCard api={api} /></LanguageProvider>);
async function openMove(target = "north") {
  fireEvent.click(await screen.findByRole("button", { name: "Move Lakeview" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(await within(dialog).findByLabelText("Move to"), { target: { value: target } });
  return dialog;
}
const confirmMove = dialog => within(dialog).getByRole("button", { name: "Move campaign" });

describe("regions above chapters", () => {
  it("opens on what is inside the organization, with regions first and Move only on chapters", async () => {
    mount(fakeApi());
    await screen.findByRole("button", { name: "North region" });
    expect(screen.queryByRole("button", { name: top.name })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Group path" })).toBeNull();
    const names = [...document.querySelectorAll(".xus-rowmain button")].map(node => node.textContent);
    expect(names).toEqual(["North region", "South region", "Lakeview", "Millbrook"]);
    expect(screen.getAllByRole("button", { name: /^Move / }).map(node => node.getAttribute("aria-label"))).toEqual(["Move Lakeview", "Move Millbrook"]);
  });
  it("adds a region under the organization's top group, and a district inside a region", async () => {
    const api = fakeApi(); mount(api);
    const form = await screen.findByRole("form", { name: "Add a group above campaigns" });
    fireEvent.change(within(form).getByLabelText("Group name"), { target: { value: "Coast district" } });
    fireEvent.change(within(form).getByLabelText("Group kind"), { target: { value: "District" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add group" }));
    await screen.findByText("Group added: Coast district.");
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ parentId: "top", name: "Coast district", kind: "District" }));
    fireEvent.click(await screen.findByRole("button", { name: "North region" }));
    await screen.findByRole("heading", { name: "Campaign leads and campaign chairs" });
    const nested = await screen.findByRole("form", { name: "Add a group above campaigns" });
    fireEvent.change(within(nested).getByLabelText("Group name"), { target: { value: "Harbor district" } });
    fireEvent.change(within(nested).getByLabelText("Group kind"), { target: { value: "District" } });
    fireEvent.click(within(nested).getByRole("button", { name: "Add group" }));
    await screen.findByText("Group added: Harbor district.");
    expect(api.create).toHaveBeenLastCalledWith(expect.objectContaining({ parentId: "north", name: "Harbor district" }));
  });
  it("leaves the form out and says why when the organization has no chapter yet", async () => {
    const api = fakeApi(); api.read.mockResolvedValue({ items: [], hasMore: false, canAdd: false, canArrange: false });
    mount(api);
    await screen.findByText("A group can be added once the organization has a campaign.");
    expect(screen.queryByRole("form")).toBeNull();
  });
  it("names the whole path of a district, in the list, the check and the receipt", async () => {
    const harbor = { id: "n-harbor", name: "Harbor district", kind: "District", path: "North region / Harbor district" }, other = { ...harbor, id: "s-harbor", path: "South region / Harbor district" };
    const api = fakeApi({ places: [other, south, harbor, north] });
    api.previewMove.mockResolvedValue(check({ to: "s-harbor" }));
    mount(api);
    const dialog = await openMove("s-harbor");
    await within(dialog).findByText("2 settings will follow South region / Harbor district");
    expect(within(dialog).getAllByRole("option").slice(1).map(row => row.textContent)).toEqual(["North region", "North region / Harbor district", "South region", "South region / Harbor district"]);
    expect(within(dialog).getByRole("heading", { name: "Move Lakeview to South region / Harbor district?" })).toBeVisible();
    fireEvent.click(confirmMove(dialog));
    await screen.findByText("Lakeview is now in South region / Harbor district.");
  });
  it("still adds a group inside a chapter", async () => {
    mount(fakeApi());
    fireEvent.click(await screen.findByRole("button", { name: "Lakeview" }));
    await screen.findByRole("form", { name: "Add group" });
    expect(screen.queryByRole("heading", { name: "Campaign leads and campaign chairs" })).toBeNull();
  });
});

describe("the check before a chapter moves", () => {
  it("holds the move until a place is chosen and its effects are read", async () => {
    const api = fakeApi(); mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "Move Lakeview" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Choose where the campaign goes.");
    expect(within(dialog).queryByRole("option", { name: "Not in a group" })).toBeNull();
    fireEvent.click(confirmMove(dialog));
    expect(api.previewMove).not.toHaveBeenCalled();
    expect(api.moveChapter).not.toHaveBeenCalled();
  });
  it("names who gains it and what follows the region, then moves with what was read", async () => {
    const api = fakeApi(); mount(api);
    const dialog = await openMove();
    await within(dialog).findByText("2 people will reach Lakeview");
    for (const line of ["Ana Ruiz, Committee member · Sam Osei, Campaign lead", "No one loses it", "2 settings will follow North region", "Forms · Task templates",
      "Time zone: New York — Eastern Time to Chicago — Central Time", "Dates already on issues and deadlines stay", "1 group notice will show in Lakeview", "From: not in a group"]) {
      expect(within(dialog).getByText(line)).toBeVisible();
    }
    expect(within(dialog).getByRole("heading", { name: "Move Lakeview to North region?" })).toBeVisible();
    fireEvent.click(confirmMove(dialog));
    await screen.findByText("Lakeview is now in North region.");
    expect(api.previewMove).toHaveBeenCalledWith({ chapterId: "lake", groupId: "north" });
    expect(api.moveChapter).toHaveBeenCalledWith({ chapterId: "lake", groupId: "north", seen: "seen-1" });
  });
  it("takes a chapter out of its region and says so when nothing else changes", async () => {
    const api = fakeApi(); api.tree.north = [lake]; api.tree.top = [mill, south, north];
    api.previewMove.mockResolvedValue(check({ from: "north", to: "top", gains: [], gainsCount: 0, loses: [{ userId: "sam", name: "Sam Osei", role: "coordinator" }], losesCount: 1, settings: [], timeZoneAfter: "America/New_York", noticesGained: 0, noticesLost: 1 }));
    mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "North region" }));
    const dialog = await openMove("out");
    await within(dialog).findByText("1 person loses Lakeview");
    expect(within(dialog).queryByRole("option", { name: /North region/ })).toBeNull();
    for (const line of ["From: North region", "No one new reaches it", "Settings stay the same", "Time zone stays New York — Eastern Time", "1 group notice will stop showing in Lakeview"]) expect(within(dialog).getByText(line)).toBeVisible();
    fireEvent.click(confirmMove(dialog));
    await screen.findByText("Lakeview is no longer in a group.");
    expect(api.moveChapter).toHaveBeenCalledWith({ chapterId: "lake", groupId: null, seen: "seen-1" });
  });
  it("leaves out settings and clocks while they are held, and counts the people it does not name", async () => {
    const api = fakeApi();
    api.previewMove.mockResolvedValue(check({ gainsCount: 120, settingsReleased: false, timeZone: null, timeZoneAfter: null }));
    mount(api);
    const dialog = await openMove();
    await within(dialog).findByText("120 people will reach Lakeview");
    expect(within(dialog).getByText(/and 118 more$/)).toBeVisible();
    expect(within(dialog).queryByText(/setting|time zone/i)).toBeNull();
  });
  it("stops a move whose check went stale and reads the check again", async () => {
    const api = fakeApi(); api.moveChapter.mockRejectedValueOnce({ code: "PT409" });
    api.previewMove.mockResolvedValueOnce(check()).mockResolvedValue(check({ gainsCount: 1, gains: [{ userId: "ana", name: "Ana Ruiz", role: "steward" }], seen: "seen-2" }));
    mount(api);
    const dialog = await openMove();
    await within(dialog).findByText("2 people will reach Lakeview");
    fireEvent.click(confirmMove(dialog));
    await within(dialog).findByText("1 person will reach Lakeview");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Nothing moved. Read it again");
    fireEvent.click(confirmMove(dialog));
    await screen.findByText("Lakeview is now in North region.");
    expect(api.moveChapter).toHaveBeenLastCalledWith({ chapterId: "lake", groupId: "north", seen: "seen-2" });
  });
  it("finds out whether a move whose answer was lost went through", async () => {
    const api = fakeApi(); api.moveChapter.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    api.previewMove.mockResolvedValueOnce(check()).mockResolvedValue(check({ moves: false }));
    mount(api);
    const dialog = await openMove();
    await within(dialog).findByText("2 people will reach Lakeview");
    fireEvent.click(confirmMove(dialog));
    await screen.findByText("Lakeview is now in North region.");
    expect(api.moveChapter).toHaveBeenCalledTimes(1);
  });
  it("offers another read when the check fails, and hides the tree when access ended", async () => {
    const api = fakeApi(); api.previewMove.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce({ code: "42501" });
    mount(api);
    const dialog = await openMove();
    await within(dialog).findByText(/could not be read/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    await screen.findByText(/An organization Admin with two-step/);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("button", { name: "North region" })).toBeNull();
  });
  it("ignores the check of a place chosen before", async () => {
    let answer; const api = fakeApi();
    api.previewMove.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; })).mockResolvedValue(check({ to: "south", gains: [], gainsCount: 0 }));
    mount(api);
    const dialog = await openMove();
    fireEvent.change(within(dialog).getByLabelText("Move to"), { target: { value: "south" } });
    await within(dialog).findByText("No one new reaches it");
    await act(async () => answer(check()));
    expect(within(dialog).queryByText("2 people will reach Lakeview")).toBeNull();
  });
});

describe("who covers a region", () => {
  it("lists them inside the region, adds one by name and removes one", async () => {
    const api = fakeApi(); mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "North region" }));
    await screen.findByText("Campaign lead of Millbrook");
    fireEvent.change(screen.getByLabelText("Add someone"), { target: { value: "méi" } });
    fireEvent.click(await screen.findByRole("button", { name: "Assign Mei Tran to North region" }));
    await screen.findByText("Mei Tran now covers North region.");
    expect(api.setOfficer).toHaveBeenCalledWith({ userId: "mei", role: "vp", groupId: "north", enabled: true });
    await screen.findByRole("button", { name: "Remove Mei Tran from North region" });
    fireEvent.click(screen.getByRole("button", { name: "Remove Sam Osei from North region" }));
    await screen.findByText("Sam Osei no longer covers North region.");
    await waitFor(() => expect(screen.queryByText("Campaign lead of Millbrook")).toBeNull());
  });
  it("says someone already covers it when the answer to their assignment was lost", async () => {
    const api = fakeApi(), land = api.setOfficer.getMockImplementation();
    api.setOfficer.mockImplementationOnce(async change => { await land(change); throw new TypeError("Failed to fetch"); });
    mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "North region" }));
    fireEvent.change(await screen.findByLabelText("Add someone"), { target: { value: "mei" } });
    fireEvent.click(await screen.findByRole("button", { name: "Assign Mei Tran to North region" }));
    await screen.findByText(/could not be confirmed/);
    await screen.findByText("Mei Tran already covers North region.");
    expect(screen.queryByText(/matches that name/)).toBeNull();
    expect(screen.getByRole("button", { name: "Remove Mei Tran from North region" })).toBeVisible();
    fireEvent.change(screen.getByLabelText("Add someone"), { target: { value: "zed" } });
    await screen.findByText("No campaign lead or campaign chair of a campaign matches that name.");
    expect(screen.queryByText(/already covers/)).toBeNull();
  });
  it("offers no change to the Admin's own assignment or to two people who read the same", async () => {
    const twin = { ...mei, userId: "mei-2" };
    mount(fakeApi({ officers: [{ ...sam, userId: "me" }, mei, twin] }));
    fireEvent.click(await screen.findByRole("button", { name: "North region" }));
    await screen.findByText("Another Admin must change your own assignment.");
    fireEvent.change(screen.getByLabelText("Add someone"), { target: { value: "mei" } });
    expect(await screen.findAllByText(/Someone else has the same name/)).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /^(Assign|Remove) / })).toBeNull();
  });
  it("shows someone who covers it through the group above, without a button here", async () => {
    const api = fakeApi(), district = { ...south, id: "district", name: "Harbor district" };
    api.tree.north = [district]; api.tree.district = [];
    api.read.mockImplementation(async parent => ({ items: parent ? api.tree[parent] : [top], hasMore: false, canAdd: false, canArrange: Boolean(parent) }));
    mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "North region" }));
    fireEvent.click(await screen.findByRole("button", { name: "Harbor district" }));
    await screen.findByText("Covers it through North region");
    fireEvent.change(screen.getByLabelText("Add someone"), { target: { value: "mei" } });
    await screen.findByRole("button", { name: "Assign Mei Tran to North region / Harbor district" });
    expect(screen.queryByRole("button", { name: /^Remove / })).toBeNull();
  });
  it("says a refused or unconfirmed change plainly and reads the list again", async () => {
    const api = fakeApi(); api.setOfficer.mockRejectedValueOnce({ code: "42501" }).mockRejectedValueOnce(new Error("offline"));
    mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "North region" }));
    const remove = await screen.findByRole("button", { name: "Remove Sam Osei from North region" });
    fireEvent.click(remove);
    await screen.findByText(/^Nothing changed\./);
    await waitFor(() => expect(api.arrangement).toHaveBeenCalledTimes(2));
    fireEvent.click(remove);
    await screen.findByText(/could not be confirmed/);
  });
  it("offers another read when the list fails", async () => {
    const api = fakeApi(); api.arrangement.mockRejectedValueOnce(new Error("offline"));
    mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "North region" }));
    await screen.findByText("Who covers this group could not be read. Try again.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Campaign lead of Millbrook");
  });
  it("reads in Spanish", async () => {
    mount(fakeApi(), "es");
    fireEvent.click(await screen.findByRole("button", { name: "North region" }));
    await screen.findByText("Líder de campaña de Millbrook");
    expect(screen.getByRole("heading", { name: "Líderes de campaña y presidencias de campaña" })).toBeVisible();
  });
});

describe("the arrangement requests", () => {
  const api = data => { const rpc = vi.fn(async () => ({ data, error: null })); return { rpc, api: createOrganizationGroupApi({ rpc }, "org", "me") }; };
  it("binds the organization and passes what was read", async () => {
    const preview = api(check());
    await preview.api.previewMove({ chapterId: "lake", groupId: "north" });
    expect(preview.rpc).toHaveBeenCalledWith("preview_chapter_group_move", { p_selected_hat: "admin", p_expected_organization_id: "org", p_chapter_id: "lake", p_group_id: "north" });
    const write = api({ chapterId: "lake", groupId: "north", changed: true });
    await write.api.moveChapter({ chapterId: "lake", groupId: "north", seen: "s" });
    expect(write.rpc).toHaveBeenCalledWith("move_chapter_to_group", { p_selected_hat: "admin", p_expected_organization_id: "org", p_chapter_id: "lake", p_group_id: "north", p_seen: "s" });
    const assign = api({ changed: true });
    await assign.api.setOfficer({ userId: "sam", role: "vp", groupId: "north", enabled: false });
    expect(assign.rpc).toHaveBeenCalledWith("set_organization_group_role_anchor", { p_organization_id: "org", p_user_id: "sam", p_role: "vp", p_group_id: "north", p_enabled: false });
  });
  it("offers only groups above chapters and refuses answers it cannot trust", async () => {
    const district = parentId => ({ id: `${parentId}-harbor`, name: "Harbor district", kind: "District", parentId, officers: true });
    const good = api({ groups: [{ ...north, parentId: "top", officers: true }, { ...south, parentId: "top", officers: true }, district("north"), district("south"), { id: "crew", name: "Crew", kind: "Team", parentId: "lake", officers: false }], officers: [sam] });
    expect((await good.api.arrangement()).groups.map(row => row.path)).toEqual(["North region", "South region", "North region / Harbor district", "South region / Harbor district"]);
    for (const bad of [null, { groups: [] }, { groups: [], officers: [{ userId: "x", role: "admin", chapters: [], groups: [] }] }]) await expect(api(bad).api.arrangement()).rejects.toThrow();
    for (const bad of [null, check({ to: "south" }), check({ chapterId: "mill" }), check({ seen: "" }), check({ settings: ["dues"] }), check({ gainsCount: -1 })]) {
      await expect(api(bad).api.previewMove({ chapterId: "lake", groupId: "north" })).rejects.toThrow();
    }
    await expect(api({ chapterId: "mill", changed: true }).api.moveChapter({ chapterId: "lake", groupId: null, seen: "s" })).rejects.toThrow();
    await expect(api({}).api.setOfficer({})).rejects.toThrow();
  });
  it("keeps where each row sits and drops anything it does not know", async () => {
    const { api: groups } = api({ items: [{ ...lake }, { id: "x", name: "X", kind: "Y", level: "odd", chapterId: "z" }], hasMore: false, canAdd: false, canArrange: true });
    expect(await groups.read("top")).toEqual({ items: [lake, { id: "x", name: "X", kind: "Y", level: null, chapterId: null }], hasMore: false, canAdd: false, canArrange: true });
  });
});
