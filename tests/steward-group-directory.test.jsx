import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { PlaneGroupDirectory } from "../src/features/chapterAccess/StewardGroupDirectory.jsx";
import { StewardSharedAccessPanel } from "../src/features/chapterAccess/StewardSharedAccessPanel.jsx";
import { createChapterAccessApi } from "../src/lib/chapterAccessApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const rpcName = "list_nested_organization_group_children";
const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const group = (n, parent, name, kind) => ({ id: id(n), parentId: parent === null ? null : id(parent), name, kind });
const root = group(1, null, "North Local", "Local");
const branch = group(2, 1, "Education agencies", "Agency group");
const department = group(3, 2, "School transport", "Department");
const nextBranch = group(25, 1, "Other assigned agency", "Agency group");
const page = (items, hasMore = false) => ({ data: { items, hasMore }, error: null });
const click = (name) => fireEvent.click(screen.getByRole("button", { name }));

function mount(load, { path = "/m/steward", lang = "en", scope = "steward-a" } = {}) {
  window.history.replaceState(null, "", path);
  const rpc = vi.fn(async (name, args) => name === rpcName ? load(args) : { data: [], error: null });
  const api = createChapterAccessApi({ rpc });
  const tree = (key) => <LanguageProvider lang={lang}>
    <WorkspacePages view="steward" hat="steward" location={path} navigate={vi.fn()} menu={false} explainer={false}>
      <StewardSharedAccessPanel key={key} api={api} />
    </WorkspacePages>
  </LanguageProvider>;
  const view = render(tree(scope));
  return { rpc, changeScope: (key) => view.rerender(tree(key)) };
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("Steward overview group directory", () => {
  // #12804 (U10-1): folded, the section was "Your groups" over nothing. One
  // line says what it holds until it is opened.
  it.each([
    ["en", "Browse groups", "The groups you are assigned to, such as campaigns, units and worksites, and the groups inside them."],
    ["es", null, "Los grupos a los que estás asignado, como campañas, unidades y centros de trabajo, y los grupos que contienen."],
  ])("says what the folded list holds (%s)", async (lang, openLabel, hint) => {
    mount(() => page([root]), { lang });
    expect(screen.getByText(hint)).toBeInTheDocument();
    if (!openLabel) return;
    await act(async () => { click(openLabel); });
    expect(screen.queryByText(hint)).toBeNull();
  });

  it("starts at the assigned group and browses bounded pages and child groups", async () => {
    const first = [branch, ...Array.from({ length: 19 }, (_, index) => group(index + 4, 1, `Agency ${index + 1}`, "Agency group"))];
    const { rpc } = mount(({ p_parent_id, p_after_id }) => {
      if (p_parent_id === null) return page([root]);
      if (p_parent_id === root.id) return p_after_id ? page([nextBranch]) : page(first, true);
      if (p_parent_id === branch.id) return page([department]);
      return page([]);
    });
    expect(rpc.mock.calls.some(([name]) => name === rpcName)).toBe(false);
    click("Browse groups");
    fireEvent.click(await screen.findByRole("button", { name: "North Local" }));
    const directory = screen.getByRole("region", { name: "Your groups" });
    expect(await within(directory).findByRole("button", { name: "Education agencies" })).toBeInTheDocument();
    expect(within(within(directory).getAllByRole("list").at(-1)).getAllByRole("listitem")).toHaveLength(20);
    click("Next");
    expect(await within(directory).findByRole("button", { name: "Other assigned agency" })).toBeInTheDocument();
    expect(within(directory).queryByRole("button", { name: "Education agencies" })).toBeNull();
    expect(rpc).toHaveBeenLastCalledWith(rpcName, { p_parent_id: root.id, p_after_id: first.at(-1).id, p_limit: 20 });
    click("Previous");
    fireEvent.click(await within(directory).findByRole("button", { name: "Education agencies" }));
    fireEvent.click(await within(directory).findByRole("button", { name: "School transport" }));
    expect(await within(directory).findByText("No groups to show here.")).toBeInTheDocument();
    fireEvent.click(within(directory).getByRole("button", { name: branch.name }));
    expect(await within(directory).findByRole("button", { name: "School transport" })).toBeInTheDocument();
  });

  it("shows the assigned path in Spanish and jumps back to an ancestor's previous page", async () => {
    const leaf = group(50, 3, "Fleet team", "Team");
    const first = Array.from({ length: 20 }, (_, index) => group(index + 4, 1, `Agency ${index + 1}`, "Agency group"));
    const { rpc } = mount(({ p_parent_id, p_after_id }) => {
      if (p_parent_id === null) return page([root]);
      if (p_parent_id === root.id) return p_after_id ? page([nextBranch]) : page(first, true);
      if (p_parent_id === nextBranch.id) return page([{ ...department, parentId: nextBranch.id }]);
      if (p_parent_id === department.id) return page([leaf]);
      return page([]);
    }, { lang: "es" });

    click("Explorar grupos");
    fireEvent.click(await screen.findByRole("button", { name: root.name }));
    await screen.findByRole("button", { name: "Agency 1" });
    click("Siguiente");
    for (const group of [nextBranch, department, leaf]) {
      fireEvent.click(await screen.findByRole("button", { name: group.name }));
    }

    const path = screen.getByRole("navigation", { name: "Ruta de grupos" });
    expect(within(path).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Grupos asignados", root.name, nextBranch.name, department.name,
    ]);
    expect(within(path).getByText(leaf.name)).toHaveAttribute("aria-current", "location");
    fireEvent.click(within(path).getByRole("button", { name: root.name }));

    expect(await screen.findByRole("button", { name: nextBranch.name })).toBeInTheDocument();
    expect(rpc).toHaveBeenLastCalledWith(rpcName, { p_parent_id: root.id, p_after_id: first.at(-1).id, p_limit: 20 });
    expect(within(path).queryByText(leaf.name)).toBeNull();
    fireEvent.click(within(path).getByRole("button", { name: "Grupos asignados" }));
    expect(await screen.findByRole("button", { name: root.name })).toBeInTheDocument();
    expect(path).not.toBeInTheDocument();
  });

  it("reports a refused read separately from an empty assignment and retries in Spanish", async () => {
    const load = vi.fn().mockResolvedValueOnce({ status: 403, error: { code: "42501", message: "verified organization session required" } }).mockResolvedValue(page([]));
    mount(load, { lang: "es" });
    click("Explorar grupos");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/permiso/i);
    expect(alert).not.toHaveTextContent("verified organization session required");
    expect(screen.queryByText("Todavía no tienes grupos asignados.")).toBeNull();
    click("Intentar de nuevo");
    expect(await screen.findByText("Todavía no tienes grupos asignados.")).toBeInTheDocument();
  });

  it("drops a pending group's response when the selected scope changes", async () => {
    let finish;
    const load = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValue(page([]));
    const view = mount(load);
    click("Browse groups");
    expect(await screen.findByText("Loading groups…")).toBeInTheDocument();
    view.changeScope("steward-b");
    click("Browse groups");
    await act(async () => finish(page([root])));
    expect(await screen.findByText("You have no assigned groups yet.")).toBeInTheDocument();
    expect(screen.queryByText(root.name)).toBeNull();
  });

  it("treats a mismatched parent page as a load failure and shows none of its rows", async () => {
    mount(({ p_parent_id }) => p_parent_id ? page([department]) : page([root]));
    click("Browse groups");
    fireEvent.click(await screen.findByRole("button", { name: "North Local" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Groups could not be loaded.");
    expect(screen.queryByText(department.name)).toBeNull();
    expect(screen.queryByText("No groups to show here.")).toBeNull();
  });

  it("does not open the directory outside the Steward overview", () => {
    const load = vi.fn();
    mount(load, { path: "/m/steward/appointments" });
    expect(screen.queryByRole("button", { name: "Browse groups" })).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  // #12436: each group names its stored kind as a word in the reader's
  // language, never the raw lowercase value or both sides of a stored pair.
  it.each([
    // Tooling ledger 1080: "Maintenance / Operations" is one name, shown whole;
    // "Crew / Turno" splits because its Spanish side is a known kind word.
    ["en", "Browse groups", ["Department", "Chapter", "Rail yard", "Maintenance / Operations", "Crew"], ["department", "Chapter / Capítulo", "Turno"]],
    ["es", "Explorar grupos", ["Departamento", "Capítulo", "Rail yard", "Maintenance / Operations", "Turno"], ["department", "Chapter / Capítulo", "Crew"]],
  ])("shows each group kind in the reader's language (%s)", async (lang, open, shown, hidden) => {
    mount(() => page([
      group(70, null, "Garage", "department"),
      group(71, null, "North", "Chapter / Capítulo"),
      group(72, null, "Yard", "Rail yard"),
      group(73, null, "Plant", "Maintenance / Operations"),
      group(74, null, "Night", "Crew / Turno"),
    ]), { lang });
    click(open);
    await screen.findByRole("button", { name: "Garage" });
    const items = screen.getAllByRole("listitem").map((item) => item.textContent);
    for (const text of shown) expect(items.some((item) => item.endsWith(text))).toBe(true);
    for (const text of hidden) expect(items.some((item) => item.includes(text))).toBe(false);
  });
});

describe("Officer overview group directory", () => {
  function mountPlane(view, load, { path = `/m/${view}`, lang = "en", fixtureDemo, member } = {}) {
    window.history.replaceState(null, "", path);
    const rpc = vi.fn(async (name, args) => name === rpcName ? load(args) : { data: [], error: null });
    const api = createChapterAccessApi({ rpc });
    const tree = (who) => <LanguageProvider lang={lang}>
      <WorkspacePages view={view} hat={view} location={path} navigate={vi.fn()} menu={false} explainer={false}>
        <PlaneGroupDirectory api={api} fixtureDemo={fixtureDemo} member={who} />
      </WorkspacePages>
    </LanguageProvider>;
    const view_ = render(tree(member));
    rpc.changeMember = (who) => view_.rerender(tree(who));
    return rpc;
  }

  it.each(["coordinator", "advisor", "vp"])("lets a %s browse below every assigned group", async (view) => {
    const rpc = mountPlane(view, ({ p_parent_id }) => {
      if (p_parent_id === null) return page([root, nextBranch].map(row => ({ ...row, parentId: null })));
      if (p_parent_id === nextBranch.id) return page([group(26, 25, "Records office", "Department")]);
      return page([]);
    });
    click("Browse groups");
    const directory = screen.getByRole("region", { name: "Your groups" });
    expect(await within(directory).findByRole("button", { name: "North Local" })).toBeInTheDocument();
    fireEvent.click(within(directory).getByRole("button", { name: "Other assigned agency" }));
    expect(await within(directory).findByRole("button", { name: "Records office" })).toBeInTheDocument();
    expect(rpc).toHaveBeenLastCalledWith(rpcName, { p_parent_id: nextBranch.id, p_after_id: null, p_limit: 20 });
    click("Assigned groups");
    expect(await within(directory).findByRole("button", { name: "North Local" })).toBeInTheDocument();
  });

  it("drops an earlier organization's list when the officer's organization changes", async () => {
    const before = { id: "officer-a", organizationId: "org-a", chapterId: "chapter-a" };
    const rpc = mountPlane("coordinator", () => page([{ ...root, parentId: null }]), { member: before });
    click("Browse groups");
    expect(await screen.findByRole("button", { name: "North Local" })).toBeInTheDocument();
    rpc.changeMember({ ...before, organizationId: "org-b", chapterId: "chapter-b" });
    expect(screen.queryByRole("button", { name: "North Local" })).toBeNull();
    expect(screen.getByRole("button", { name: "Browse groups" })).toHaveAttribute("aria-expanded", "false");
  });

  it("speaks Spanish on an officer overview", async () => {
    mountPlane("coordinator", () => page([]), { lang: "es" });
    fireEvent.click(screen.getByRole("button", { name: "Explorar grupos" }));
    expect(await screen.findByText("Todavía no tienes grupos asignados.")).toBeInTheDocument();
  });

  it("stays off the admin plane, the fixture demo, a session with no API and officer pages other than the overview", () => {
    const load = vi.fn();
    mountPlane("admin", load);
    expect(screen.queryByRole("button", { name: "Browse groups" })).toBeNull();
    cleanup();
    render(<LanguageProvider lang="en"><WorkspacePages view="vp" hat="vp" location="/m/vp" navigate={vi.fn()} menu={false} explainer={false}>
      <PlaneGroupDirectory api={null} />
    </WorkspacePages></LanguageProvider>);
    expect(screen.queryByRole("button", { name: "Browse groups" })).toBeNull();
    cleanup();
    mountPlane("vp", load, { fixtureDemo: true });
    expect(screen.queryByRole("button", { name: "Browse groups" })).toBeNull();
    cleanup();
    mountPlane("coordinator", load, { path: "/m/coordinator/cases" });
    expect(screen.queryByRole("button", { name: "Browse groups" })).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });
});
