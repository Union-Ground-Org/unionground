import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GroupManagementCard } from "../src/features/orgSetup/GroupManagementCard.jsx";
import { createOrganizationGroupApi } from "../src/features/orgSetup/groupsApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const root = { id: "root", name: "Example organization", kind: "union" };
const chapter = { id: "chapter", name: "Transportation", kind: "chapter" };
const unit = { id: "unit", name: "Garage", kind: "worksite" };
const leaf = { id: "leaf", name: "Night crew", kind: "shift" };
const page = (items, canAdd = false, hasMore = false) => ({ items, canAdd, hasMore });
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
function apiForTree() {
  return { read: vi.fn(async parent => parent === root.id ? page([chapter]) : parent === chapter.id ? page([unit], true) : parent === unit.id ? page([leaf], true) : page([root])), create: vi.fn(async value => ({ id: value.id, name: value.name, kind: value.kind })) };
}
function mount(api, lang = "en") { return render(<LanguageProvider lang={lang}><GroupManagementCard api={api} /></LanguageProvider>); }
async function openChapter() {
  fireEvent.click(await screen.findByRole("button", { name: root.name }));
  fireEvent.click(await screen.findByRole("button", { name: chapter.name }));
  await screen.findByLabelText("Group name");
}
function fill(name = "  Night operations  ", kind = "  Shift team  ") {
  fireEvent.change(screen.getByLabelText("Group name"), { target: { value: name } });
  fireEvent.change(screen.getByLabelText("Group kind"), { target: { value: kind } });
}

describe("admin groups on the website", () => {
  it("browses arbitrary depth and keeps a route back to every parent", async () => {
    const api = apiForTree(); mount(api); await openChapter();
    fireEvent.click(screen.getByRole("button", { name: unit.name }));
    await screen.findByRole("button", { name: leaf.name });
    expect(api.read).toHaveBeenLastCalledWith("unit", null);
    fireEvent.click(screen.getByRole("button", { name: root.name }));
    await screen.findByRole("button", { name: chapter.name });
    expect(screen.queryByLabelText("Group name")).toBeNull();
  });
  it("adds the organization's own kind below the selected chapter and confirms it", async () => {
    const api = apiForTree(); mount(api); await openChapter(); fill();
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    await screen.findByText("Group added: Night operations.");
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ parentId: "chapter", name: "Night operations", kind: "Shift team", id: expect.any(String) }));
    expect(await screen.findByLabelText("Group name")).toHaveValue("");
    expect(screen.getByLabelText("Group kind")).toHaveValue("");
  });
  it("blocks empty names and kinds with the rule beside Add", async () => {
    const api = apiForTree(); mount(api); await openChapter();
    expect(screen.getByText("Enter a group name and kind before adding it.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    expect(api.create).not.toHaveBeenCalled();
    expect(screen.getByText("Name: up to 120 characters. Kind: up to 80 characters.")).toBeVisible();
  });
  it("keeps the write and navigation locked during one request", async () => {
    const api = apiForTree(), held = deferred(); api.create.mockReturnValue(held.promise);
    mount(api); await openChapter(); fill();
    const button = screen.getByRole("button", { name: "Add group" });
    fireEvent.click(button); fireEvent.click(button);
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText("Group name")).toHaveAttribute("readonly");
    fireEvent.click(screen.getByRole("button", { name: root.name }));
    expect(api.read).toHaveBeenLastCalledWith("chapter", null);
    await act(async () => held.resolve({ id: "created" }));
  });
  it("states excessive-length and control-character refusals without cutting the input", async () => {
    const api = apiForTree(); mount(api); await openChapter(); fill("x".repeat(121), "Shift");
    expect(screen.getByLabelText("Group name")).toHaveValue("x".repeat(121));
    expect(screen.getByText("Use the stated name and kind limits, without control characters.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    expect(api.create).not.toHaveBeenCalled();
  });
  it("ends a stalled read with a retryable failure", async () => {
    vi.useFakeTimers();
    try {
      const api = apiForTree(); api.read.mockReturnValue(new Promise(() => {})); mount(api);
      await act(async () => { await vi.advanceTimersByTimeAsync(10001); });
      expect(screen.getByText("The groups could not be read. Try again.")).toBeVisible();
      expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    } finally { vi.useRealTimers(); }
  });
  it("keeps an uncertain write's exact key and words for a safe retry", async () => {
    const api = apiForTree(); api.create.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    mount(api); await openChapter(); fill();
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    await screen.findByText(/The save could not be confirmed/);
    expect(screen.getByLabelText("Group name")).toHaveValue("  Night operations  ");
    expect(screen.getByLabelText("Group name")).toHaveAttribute("readonly");
    fireEvent.click(screen.getByRole("button", { name: unit.name }));
    expect(api.read).toHaveBeenLastCalledWith("chapter", null);
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    await screen.findByText("Group added: Night operations.");
    expect(api.create.mock.calls[1][0]).toEqual(api.create.mock.calls[0][0]);
  });
  it.each([
    ["22023", /Include a letter or number/],
    ["23505", /This group key already belongs/],
  ])("unlocks the retained words and navigation after a dispatched retry returns %s", async (code, message) => {
    const api = apiForTree();
    api.create.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce({ code });
    mount(api); await openChapter(); fill();
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry save" }));
    await screen.findByText(message);
    const original = api.create.mock.calls[0][0];
    expect(api.create.mock.calls[1][0]).toEqual(original);
    expect(screen.getByLabelText("Group name")).toHaveValue("  Night operations  ");
    expect(screen.getByLabelText("Group kind")).toHaveValue("  Shift team  ");
    for (const label of ["Group name", "Group kind"]) {
      expect(screen.getByLabelText(label)).not.toHaveAttribute("readonly");
    }
    fireEvent.click(screen.getByRole("button", { name: "All groups" }));
    await openChapter();
    if (code === "22023") fill("Night watch");
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    const name = code === "22023" ? "Night watch" : original.name;
    await screen.findByText(`Group added: ${name}.`);
    expect(api.create.mock.calls[2][0]).toEqual({ ...original, name, id: expect.any(String) });
    expect(api.create.mock.calls[2][0].id).not.toBe(original.id);
  });
  it("keeps the same operation when validation fails before dispatch or the writer is unavailable", async () => {
    const api = apiForTree();
    api.create.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce({ code: "PGRST202" });
    mount(api); await openChapter(); fill();
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    await screen.findByText(/The save could not be confirmed/);
    api.read.mockRejectedValueOnce({ code: "22023" });
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await openChapter();
    expect(api.create).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    await screen.findByText(/Group management is not available/);
    expect(screen.getByLabelText("Group name")).toHaveAttribute("readonly");
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    await screen.findByText("Group added: Night operations.");
    const original = api.create.mock.calls[0][0];
    expect(api.create.mock.calls).toEqual([[original], [original], [original]]);
  });
  it("conceals the tree and restores an editable denied draft only after fresh access", async () => {
    const api = apiForTree(); api.create.mockRejectedValueOnce({ code: "42501" });
    mount(api); await openChapter(); fill();
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    await screen.findByText(/An organization Admin with two-step/);
    expect(screen.queryByText(chapter.name)).toBeNull();
    expect(screen.queryByLabelText("Group name")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await openChapter();
    expect(screen.getByLabelText("Group name")).not.toHaveAttribute("readonly");
    expect(screen.getByLabelText("Group name")).toHaveValue("  Night operations  ");
  });
  it("keeps the original operation through an unknown result, remount and denied retry", async () => {
    const api = apiForTree();
    api.create.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce({ status: 403 });
    const view = mount(api); await openChapter(); fill();
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    await screen.findByText(/The save could not be confirmed/);
    view.unmount(); mount(api); await openChapter();
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    await screen.findByText(/An organization Admin with two-step/);
    expect(screen.queryByText(chapter.name)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await openChapter();
    expect(screen.getByLabelText("Group name")).toHaveAttribute("readonly");
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    await screen.findByText("Group added: Night operations.");
    expect(api.create.mock.calls.map(([draft]) => draft.id)).toEqual(Array(3).fill(api.create.mock.calls[0][0].id));
  });
  it("requires reopening a unit if it moved to a different chapter before retry", async () => {
    const api = apiForTree(); api.create.mockRejectedValueOnce(new Error("offline"));
    mount(api); await openChapter();
    fireEvent.click(screen.getByRole("button", { name: unit.name }));
    await screen.findByLabelText("Group name"); fill();
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    await screen.findByText(/The save could not be confirmed/);
    const south = { ...chapter, id: "south", name: "South" };
    api.read.mockImplementation(async parent => {
      if (parent === root.id) return page([chapter, south]);
      if (parent === chapter.id) return page([], true);
      if (parent === south.id) return page([unit], true);
      if (parent === unit.id) return page([], true);
      return page([root]);
    });
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    await screen.findByText(/group path changed/i);
    expect(api.create).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    for (const group of [root, south, unit]) fireEvent.click(await screen.findByRole("button", { name: group.name }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry save" }));
    await screen.findByText("Group added: Night operations.");
    expect(api.create.mock.calls[1][0]).toEqual(api.create.mock.calls[0][0]);
  });
  it("hides the previous path and receipt if the post-save refresh loses its session", async () => {
    const api = apiForTree();
    api.create.mockImplementationOnce(async draft => {
      api.read.mockRejectedValueOnce({ name: "WriterSessionChanged" });
      return draft;
    });
    mount(api); await openChapter(); fill();
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    await screen.findByText(/An organization Admin with two-step/);
    expect(screen.queryByText(/Night operations/)).toBeNull();
    expect(screen.queryByText(chapter.name)).toBeNull();
    expect(screen.queryByRole("button", { name: root.name })).toBeNull();
    expect(screen.queryByLabelText("Group name")).toBeNull();
  });
  it("does not start a write when the active organization changes during the path check", async () => {
    const old = apiForTree(), held = deferred();
    const view = mount(old); await openChapter(); fill();
    old.read.mockReturnValueOnce(held.promise);
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    view.rerender(<LanguageProvider lang="en"><GroupManagementCard api={apiForTree()} /></LanguageProvider>);
    await act(async () => held.resolve(page([root])));
    expect(old.create).not.toHaveBeenCalled();
    await openChapter();
    expect(screen.getByLabelText("Group name")).toHaveValue("");
  });
  it("shows unavailable and failed reads as failures and offers retry", async () => {
    const api = apiForTree(); api.read.mockRejectedValueOnce({ code: "PGRST202" });
    mount(api); await screen.findByText("Group management is not available on this site yet.");
    expect(screen.queryByText("There are no groups here yet.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: root.name });
  });
  it("does not display an earlier scope's late answer", async () => {
    const old = apiForTree(), held = deferred(); old.read.mockReturnValue(held.promise);
    const view = mount(old);
    const fresh = apiForTree(); fresh.read.mockResolvedValue(page([{ ...root, name: "New organization" }]));
    view.rerender(<LanguageProvider lang="en"><GroupManagementCard api={fresh} /></LanguageProvider>);
    await screen.findByRole("button", { name: "New organization" });
    await act(async () => held.resolve(page([root])));
    expect(screen.queryByRole("button", { name: root.name })).toBeNull();
  });
  it("pages siblings without treating a later page as the whole tree", async () => {
    const api = apiForTree(); api.read.mockImplementation(async (parent, after) => page(after ? [chapter] : [root], false, !after));
    mount(api); await screen.findByRole("button", { name: root.name });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("button", { name: chapter.name });
    expect(api.read).toHaveBeenLastCalledWith(null, root.id);
    fireEvent.click(screen.getByRole("button", { name: chapter.name }));
    await screen.findByRole("button", { name: root.name });
    fireEvent.click(screen.getByRole("button", { name: "All groups" }));
    await screen.findByRole("button", { name: chapter.name });
    expect(api.read).toHaveBeenLastCalledWith(null, root.id);
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    await screen.findByRole("button", { name: root.name });
  });
  it("has complete Spanish labels and messages", async () => {
    const api = apiForTree(); mount(api, "es");
    await screen.findByRole("heading", { name: "Grupos de la organización" });
    fireEvent.click(screen.getByRole("button", { name: root.name }));
    fireEvent.click(await screen.findByRole("button", { name: chapter.name }));
    fireEvent.change(await screen.findByLabelText("Nombre del grupo"), { target: { value: "Equipo nocturno" } });
    fireEvent.change(screen.getByLabelText("Tipo de grupo"), { target: { value: "Turno" } });
    fireEvent.click(screen.getByRole("button", { name: "Añadir grupo" }));
    await screen.findByText("Grupo añadido: Equipo nocturno.");
  });
});

describe("group management RPC boundary", () => {
  it("binds the admin hat and expected organization to every request", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: page([root]), error: null });
    const api = createOrganizationGroupApi({ rpc }, "org");
    await api.read("parent", "after");
    expect(rpc).toHaveBeenLastCalledWith("list_admin_organization_group_children", { p_selected_hat: "admin", p_expected_organization_id: "org", p_parent_id: "parent", p_after_id: "after", p_limit: 25 });
    rpc.mockResolvedValue({ data: { id: "new", parentId: "parent", name: "Nights", kind: "Shift" }, error: null });
    await api.create({ id: "new", parentId: "parent", name: "Nights", kind: "Shift" });
    expect(rpc).toHaveBeenLastCalledWith("create_organization_group", { p_selected_hat: "admin", p_expected_organization_id: "org", p_group_id: "new", p_parent_id: "parent", p_name: "Nights", p_kind: "Shift" });
  });
  it("refuses malformed read/write receipts and preserves error codes", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    const api = createOrganizationGroupApi({ rpc }, "org");
    await expect(api.read()).rejects.toThrow();
    await expect(api.create({})).rejects.toThrow();
    rpc.mockResolvedValue({ data: page([root], true) });
    await expect(api.read()).rejects.toThrow();
    rpc.mockResolvedValue({ data: { id: "new", parentId: "other", name: "Nights", kind: "Shift" } });
    await expect(api.create({ id: "new", parentId: "parent", name: "Nights", kind: "Shift" })).rejects.toThrow();
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "denied" } });
    await expect(api.read()).rejects.toMatchObject({ code: "42501" });
    expect(createOrganizationGroupApi(null, "org")).toBeNull();
    expect(createOrganizationGroupApi({ rpc }, null)).toBeNull();
  });
});
