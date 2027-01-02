import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { AdminView } from "../src/views/AdminView.jsx";
import { DeskPageLink, DirectoryCard, filterDirectoryRows, saveDirectoryCsv } from "../src/components/AdminCommandCenter.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { MemberApiError } from "../src/lib/memberApiError.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { OrganizationWorkspaceScopeContext } from "../src/lib/OrganizationWorkspaceScopeContext.js";
import { useCompassOperator } from "../src/lib/useCompassOperator.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

function commandDesk(overrides = {}) {
  return {
    ...JSON.parse(JSON.stringify(fallbackData.adminDesk)),
    memberDirectory: {
      items: [
        { userId: "00000000-0000-0000-0000-000000000001", fullName: "Ana Rivera", initials: "AR", memberSince: 2021, chapterId: "wor", chapterName: "Harborview Care United", roles: ["admin"] },
        { userId: "00000000-0000-0000-0000-000000000002", fullName: "Darnell Brooks", initials: "DB", memberSince: 2019, chapterId: "wor", chapterName: "Harborview Care United", roles: [] },
      ],
      nextCursor: { name: "Darnell Brooks", id: "00000000-0000-0000-0000-000000000002" },
    },
    organization: {
      scope: "organization", chapterId: null, canCreateChapter: true,
      chapters: [
        { id: "wor", name: "Harborview Care United", region: "Central", isDefault: true, orderIndex: 1, memberCount: 812, staffCount: 6, roleCounts: { steward: 3, coordinator: 1, advisor: 1, admin: 1, vp: 0 } },
        { id: "bos", name: "Eastgate Dispatch", region: "Metro", isDefault: false, orderIndex: 2, memberCount: 420, staffCount: 4, roleCounts: { steward: 2, coordinator: 1, advisor: 0, admin: 1, vp: 0 } },
      ],
    },
    ...overrides,
  };
}

function makeApi(desk = commandDesk(), overrides = {}) {
  return {
    loadDesk: vi.fn().mockResolvedValue(desk),
    loadMemberDirectory: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    createChapter: vi.fn().mockResolvedValue({ created: true }),
    updateChapter: vi.fn().mockResolvedValue({ updated: true }),
    grantRole: vi.fn().mockResolvedValue({ granted: true }),
    revokeRole: vi.fn().mockResolvedValue({ revoked: true }),
    searchMembers: vi.fn().mockResolvedValue([]),
    searchRecoveryMembers: vi.fn().mockResolvedValue([]),
    createEvent: vi.fn().mockResolvedValue({ created: true }),
    updateEvent: vi.fn().mockResolvedValue({ updated: true }),
    closeGovernance: vi.fn().mockResolvedValue({ updated: true }),
    loadFormTemplates: vi.fn().mockResolvedValue([]),
    upsertFormTemplate: vi.fn().mockResolvedValue({}),
    deactivateFormTemplate: vi.fn().mockResolvedValue({}),
    reactivateFormTemplate: vi.fn().mockResolvedValue({}),
    updateOrganizationSetting: vi.fn().mockResolvedValue({ updated: true }),
    updateOrganizationLabel: vi.fn().mockResolvedValue({ updated: true }),
    loadFailedLoginInbox: vi.fn().mockResolvedValue({ items: [], openLast24Hours: 0, attentionThreshold: 5 }),
    dispositionFailedLoginAttempt: vi.fn().mockResolvedValue({ updated: true }),
    ...overrides,
  };
}

function mount(lang = "en", desk = commandDesk(), overrides = {}) {
  const api = makeApi(desk, overrides.api);
  const onNotice = overrides.onNotice || vi.fn();
  render(<LanguageProvider lang={lang}>
    <AdminView data={{ member: { initials: "AR", chapterName: "Harborview Care United" }, rewardItems: [] }} api={api} onNotice={onNotice} demo={overrides.demo} />
  </LanguageProvider>);
  return { api, onNotice };
}

describe("UB-DESK-03 command center UI", () => {
  it.each([
    ["en", "Campaign", "Campaign name unavailable"],
    ["es", "Campaña", "Nombre de la campaña no disponible"],
  ])("keeps chapter IDs out of directory filter labels (%s)", (lang, filterLabel, unavailable) => {
    const unknownId = "38555969-a6a1-46be-a18f-2f99c53ebc3c";
    const initial = { items: [
      { userId: "u1", fullName: "Ada Stone", chapterId: "north", chapterName: "North", roles: [] },
      { userId: "u2", fullName: "Bo Reyes", chapterId: "north", chapterName: null, roles: [] },
      { userId: "u3", fullName: "Cy Lund", chapterId: unknownId, chapterName: null, roles: [] },
    ], nextCursor: null };
    render(<LanguageProvider lang={lang}><DirectoryCard initial={initial} api={{}} /></LanguageProvider>);
    const filter = screen.getByRole("combobox", { name: filterLabel, exact: true });
    expect(within(filter).getByRole("option", { name: "North" })).toHaveValue("north");
    expect(within(filter).getByRole("option", { name: unavailable })).toHaveValue(unknownId);
    expect(filter).not.toHaveTextContent(unknownId);
    fireEvent.change(filter, { target: { value: unknownId } });
    expect(screen.getByText("Cy Lund")).toBeVisible();
    expect(screen.queryByText("Ada Stone")).not.toBeInTheDocument();
  });

  it.each([
    ["en", "Organization & campaigns", "Add campaign", "In Organization & campaigns, add one campaign at a time. In Set up your organization, build or import a structure and review it before creating campaigns."],
    ["es", "Organización y campañas", "Añadir campaña", "En Organización y campañas, añade una campaña a la vez. En Configura tu organización, prepara o importa una estructura y revísala antes de crear las campañas."],
  ])("explains the direct chapter creation path beside the first chapter action (%s)", async (lang, title, add, guidance) => {
    mount(lang, commandDesk({ organization: { scope: "organization", canCreateChapter: true, chapters: [] } }));
    const card = (await screen.findByRole("heading", { name: title })).closest("article");
    expect(within(card).getByRole("button", { name: add })).toBeEnabled();
    expect(within(card).getByText(guidance)).toBeVisible();
  });

  it("keeps the labelled directory search compact inside its flex row", () => {
    const styles = readFileSync("src/styles.css", "utf8");
    expect(styles).toMatch(/\.xus-command-search \.xus-search\s*\{[^}]*flex:\s*0 0 auto/);
  });

  it("composes backed admin surfaces from a keyboard-reachable command index", async () => {
    mount();
    expect(await screen.findByRole("heading", { name: "Admin command center" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Command center index" });
    expect(within(nav).getByRole("link", { name: "Worker directory" })).toHaveAttribute("href", "#admin-member-directory");
    expect(within(nav).getByRole("link", { name: "Organization & campaigns" })).toHaveAttribute("href", "#admin-organization");
    expect(within(nav).getByRole("link", { name: "Account and data" })).toHaveAttribute("href", "#admin-lifecycle");
    expect(within(nav).getByRole("link", { name: "Invite & onboarding" })).toHaveAttribute("href", "#admin-invitations");
    expect(within(nav).getByRole("link", { name: "Data-rights queue" })).toHaveAttribute("href", "#admin-governance");
  });

  it("browses a privacy-minimal directory and appends the next keyset page", async () => {
    const next = { userId: "00000000-0000-0000-0000-000000000003", fullName: "Jordan Bell", initials: "JB", memberSince: 2023, chapterId: "wor", chapterName: "Harborview Care United", roles: [] };
    const { api } = mount("en", commandDesk(), {
      api: { loadMemberDirectory: vi.fn().mockResolvedValue({ items: [next], nextCursor: null }) },
    });
    const directoryHeading = await screen.findByRole("heading", { name: "Worker directory" });
    const directory = within(directoryHeading.closest("article"));
    expect(directory.getByText("Darnell Brooks")).toBeInTheDocument();
    expect(directory.getByText("With the campaign since 2019 · Harborview Care United")).toBeInTheDocument();
    expect(directory.queryByText(/#0002/)).toBeNull();
    fireEvent.click(directory.getByRole("button", { name: "Load more workers" }));
    expect(await directory.findByText("Jordan Bell")).toBeInTheDocument();
    expect(api.loadMemberDirectory).toHaveBeenCalledWith("", { name: "Darnell Brooks", id: "00000000-0000-0000-0000-000000000002" });
    expect(directory.queryByText(/@/)).toBeNull();
  });

  it("BUG-UG-ADMIN-DIRECTORY-LOAD-MORE-CURSOR-QUERY-20260907 binds a whitespace-normalized search to its cursor", async () => {
    const first = { userId: "00000000-0000-0000-0000-000000000010", fullName: "Zeta Adams", initials: "ZA", memberSince: 2022, chapterId: "wor", chapterName: "Harborview Care United", roles: [] };
    const second = { userId: "00000000-0000-0000-0000-000000000011", fullName: "Zeta Brown", initials: "ZB", memberSince: 2023, chapterId: "wor", chapterName: "Harborview Care United", roles: [] };
    const cursor = { name: first.fullName, id: first.userId };
    const { api } = mount("en", commandDesk(), {
      api: { loadMemberDirectory: vi.fn().mockResolvedValueOnce({ items: [first], nextCursor: cursor }).mockResolvedValueOnce({ items: [second], nextCursor: null }) },
    });
    const directory = within((await screen.findByRole("heading", { name: "Worker directory" })).closest("article"));
    const filter = directory.getByRole("searchbox", { name: "Filter worker directory by name (optional)" });
    fireEvent.change(filter, { target: { value: "Zeta" } });
    fireEvent.submit(filter.closest("form"));
    expect(await directory.findByText("Zeta Adams")).toBeInTheDocument();

    fireEvent.change(filter, { target: { value: " Zeta " } });
    fireEvent.click(directory.getByRole("button", { name: "Load more workers" }));
    expect(await directory.findByText("Zeta Brown")).toBeInTheDocument();
    expect(api.loadMemberDirectory).toHaveBeenLastCalledWith("Zeta", cursor);
    expect(directory.queryByText("Ana Rivera")).toBeNull();
  });

  it("does not expose a stale keyset cursor after the search text changes", async () => {
    mount();
    const directoryHeading = await screen.findByRole("heading", { name: "Worker directory" });
    const directory = within(directoryHeading.closest("article"));
    fireEvent.change(directory.getByRole("searchbox", { name: "Filter worker directory by name (optional)" }), {
      target: { value: "Zeta" },
    });

    expect(directory.queryByRole("button", { name: "Load more workers" })).toBeNull();
  });

  it("does not page a prior cursor after the submitted search fails or changes", async () => {
    const cursor = { name: "Darnell Brooks", id: "00000000-0000-0000-0000-000000000002" };
    const { api } = mount("en", commandDesk(), {
      api: { loadMemberDirectory: vi.fn().mockRejectedValue(new Error("reader unavailable")) },
    });
    const directoryHeading = await screen.findByRole("heading", { name: "Worker directory" });
    const directory = within(directoryHeading.closest("article"));
    const filter = directory.getByRole("searchbox", { name: "Filter worker directory by name (optional)" });
    fireEvent.change(filter, { target: { value: "Zeta" } });
    fireEvent.submit(filter.closest("form"));
    expect(await directory.findByRole("alert")).toBeInTheDocument();
    expect(directory.queryByRole("button", { name: "Load more workers" })).toBeNull();

    fireEvent.change(filter, { target: { value: "Omega" } });
    fireEvent.submit(filter.closest("form"));
    await waitFor(() => expect(api.loadMemberDirectory).toHaveBeenLastCalledWith("Omega", null));
    expect(directory.queryByRole("button", { name: "Load more workers" })).toBeNull();
    expect(api.loadMemberDirectory).toHaveBeenCalledWith("Zeta", null);
    expect(api.loadMemberDirectory).not.toHaveBeenCalledWith("Omega", cursor);
  });

  it("releases an unfiltered directory request superseded by a desk reload", async () => {
    const initialDesk = commandDesk();
    const reloadedDesk = commandDesk();
    let resolvePage;
    const loadMemberDirectory = vi.fn().mockImplementation(() => new Promise((resolve) => { resolvePage = resolve; }));
    const { api } = mount("en", initialDesk, {
      api: {
        loadDesk: vi.fn().mockResolvedValueOnce(initialDesk).mockResolvedValueOnce(reloadedDesk),
        loadMemberDirectory,
      },
    });
    const directoryHeading = await screen.findByRole("heading", { name: "Worker directory" });
    const directory = within(directoryHeading.closest("article"));
    fireEvent.click(directory.getByRole("button", { name: "Load more workers" }));
    expect(directory.getByRole("button", { name: "Loading…" })).toHaveAttribute("aria-disabled", "true");

    const passkeyRow = screen.getByText("Recovery code enrollment").closest(".xus-config-row");
    fireEvent.click(within(passkeyRow).getByRole("switch"));
    fireEvent.click(within(passkeyRow).getByRole("button", { name: /^Save Recovery code enrollment/ }));
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    resolvePage({ items: [], nextCursor: null });

    expect(await directory.findByRole("button", { name: "Refresh directory" })).toBeEnabled();
    expect(directory.getByRole("button", { name: "Load more workers" })).toBeEnabled();
  });

  it("keeps an applied directory search after a sibling save reloads the desk", async () => {
    const filtered = { userId: "00000000-0000-0000-0000-000000000009", fullName: "Zeta Jones", initials: "ZJ", memberSince: 2024, chapterId: "wor", chapterName: "Harborview Care United", roles: [] };
    const initialDesk = commandDesk();
    const reloadedDesk = commandDesk();
    const { api } = mount("en", initialDesk, {
      api: {
        loadDesk: vi.fn().mockResolvedValueOnce(initialDesk).mockResolvedValueOnce(reloadedDesk),
        loadMemberDirectory: vi.fn().mockResolvedValue({ items: [filtered], nextCursor: null }),
      },
    });
    const directoryHeading = await screen.findByRole("heading", { name: "Worker directory" });
    const directory = within(directoryHeading.closest("article"));
    const filter = directory.getByRole("searchbox", { name: "Filter worker directory by name (optional)" });
    fireEvent.change(filter, { target: { value: "Zeta" } });
    fireEvent.submit(filter.closest("form"));
    expect(await directory.findByText("Zeta Jones")).toBeInTheDocument();

    const passkeyRow = screen.getByText("Recovery code enrollment").closest(".xus-config-row");
    fireEvent.click(within(passkeyRow).getByRole("switch"));
    fireEvent.click(within(passkeyRow).getByRole("button", { name: /^Save Recovery code enrollment/ }));
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));

    expect(await directory.findByText("Zeta Jones")).toBeInTheDocument();
    expect(directory.queryByText("Ana Rivera")).toBeNull();
    expect(api.loadMemberDirectory).toHaveBeenLastCalledWith("Zeta", null);
  });

  it("accepts an empty directory search and distinguishes an unavailable reader", async () => {
    const { api } = mount();
    const directoryHeading = await screen.findByRole("heading", { name: "Worker directory" });
    const directory = within(directoryHeading.closest("article"));
    expect(directory.getByText("Darnell Brooks")).toBeInTheDocument();
    const filter = directory.getByRole("searchbox", { name: "Filter worker directory by name (optional)" });
    fireEvent.change(filter, { target: { value: "" } });
    fireEvent.submit(filter.closest("form"));
    await waitFor(() => expect(api.loadMemberDirectory).toHaveBeenCalledWith("", null));

    cleanup();
    mount("en", commandDesk({ memberDirectory: null }));
    expect(await screen.findByText("The worker directory could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByText("No workers match this directory view.")).toBeNull();
  });

  // UX-UNIONGROUND-DEVELOPER-AND-MACHINE-TEXT-SHOWN-TO-PEOPLE-20261122 (#9529, unit 3): a chapter
  // shows its name and region, never its machine id under the name; the id
  // stays reachable behind Technical details for CSV imports; one member reads
  // "1 active member".
  it("keeps each chapter's id behind Technical details and counts one member as one", async () => {
    const desk = commandDesk();
    desk.organization.chapters = [
      { id: "larkspur-main-depot", name: "Larkspur Main Depot", region: "North", isDefault: true, orderIndex: 1, memberCount: 1, staffCount: 1, roleCounts: { steward: 1 } },
    ];
    mount("en", desk);
    expect(await screen.findByText("1 active worker · 1 staff")).toBeInTheDocument();
    const row = screen.getAllByText("Larkspur Main Depot").map((node) => node.closest(".xus-erow")).find(Boolean);
    expect(within(row).getByText("North").textContent).toBe("North");
    const details = within(row).getByText("Campaign id: larkspur-main-depot").closest("details");
    expect(details).not.toHaveAttribute("open");
    expect(within(row).getByLabelText("Technical details for Larkspur Main Depot").tagName).toBe("SUMMARY");
    cleanup();
    mount("es", desk);
    expect(await screen.findByText("1 trabajador activo · 1 persona del personal")).toBeInTheDocument();
    expect(screen.getByText("Id. de la campaña: larkspur-main-depot")).toBeInTheDocument();
  });

  // A new chapter's name comes first and its web name follows the name until
  // the person touches the web name field. Fictional chapters only.
  it.each([
    ["en", { add: "Add campaign", name: "Campaign name", web: "Web name", order: "List position (optional)", save: "Create campaign",
      fromName: "Filled in from the campaign name, and part of the campaign's web address. You can change it before you save; after that it stays." }],
    ["es", { add: "Añadir campaña", name: "Nombre de la campaña", web: "Nombre web", order: "Posición en la lista (opcional)", save: "Crear campaña",
      fromName: "Se completa con el nombre de la campaña y forma parte de su dirección web. Puedes cambiarlo antes de guardar; después queda fijo." }],
  ])("asks for the chapter name first and fills the web name from it (%s)", async (lang, labels) => {
    const { api } = mount(lang, commandDesk(), { api: { createChapter: vi.fn().mockResolvedValue({ created: true }) } });
    fireEvent.click(await screen.findByRole("button", { name: labels.add }));
    const name = screen.getByLabelText(labels.name);
    const web = screen.getByLabelText(labels.web);
    expect(name.compareDocumentPosition(web) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(web).toHaveAccessibleDescription(expect.stringContaining(labels.fromName));
    fireEvent.change(name, { target: { value: "Tamarack Peña Depot" } });
    expect(web).toHaveValue("tamarack-pena-depot");
    fireEvent.change(web, { target: { value: "" } });
    fireEvent.change(name, { target: { value: "Tamarack Peña Depot North" } });
    expect(web).toHaveValue("");
    fireEvent.change(web, { target: { value: "tamarack-north" } });
    fireEvent.change(name, { target: { value: "Tamarack North Depot" } });
    expect(web).toHaveValue("tamarack-north");
    fireEvent.change(screen.getByLabelText(labels.order), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: labels.save }));
    await waitFor(() => expect(api.createChapter).toHaveBeenCalledWith({ id: "tamarack-north", name: "Tamarack North Depot", region: "", orderIndex: 4 }));
  });

  it.each([
    ["en", "Add campaign", "Campaign name", "List position (optional)", "Create campaign"],
    ["es", "Añadir campaña", "Nombre de la campaña", "Posición en la lista (opcional)", "Crear campaña"],
  ])("can add a campaign without choosing a list position (%s)", async (lang, add, name, order, save) => {
    const { api } = mount(lang, commandDesk());
    fireEvent.click(await screen.findByRole("button", { name: add }));
    fireEvent.change(screen.getByLabelText(name), { target: { value: "Tamarack West Depot" } });
    const position = screen.getByLabelText(order);
    expect(position).toHaveValue(null);
    expect(position).not.toBeRequired();
    fireEvent.click(screen.getByRole("button", { name: save }));
    await waitFor(() => expect(api.createChapter).toHaveBeenCalledExactlyOnceWith({
      id: "tamarack-west-depot", name: "Tamarack West Depot", region: "",
    }));
  });

  it("announces the web name limit when the name fills it past the cap and back", async () => {
    mount("en", commandDesk());
    fireEvent.click(await screen.findByRole("button", { name: "Add campaign" }));
    const name = screen.getByLabelText("Campaign name");
    const status = () => screen.getByLabelText("Web name").closest("label").querySelector('[aria-live="polite"]');
    fireEvent.change(name, { target: { value: "Tamarack Valley Human Services North" } });
    expect(screen.getByLabelText("Web name")).toHaveValue("tamarack-valley-human-services-n");
    expect(status()).toHaveTextContent("Web name limit reached.");
    fireEvent.change(name, { target: { value: "Tamarack Valley" } });
    expect(screen.getByLabelText("Web name")).toHaveValue("tamarack-valley");
    expect(status()).toHaveTextContent("Web name is below the limit.");
  });

  it.each([
    ["en", "Add campaign", "Web name", "Campaign name", "List position (optional)", "Create campaign",
      "Use up to 32 lowercase letters (a–z), digits (0–9), or hyphens.",
      "32 of 32 characters", "A campaign already uses this web name or name. Choose a different one."],
    ["es", "Añadir campaña", "Nombre web", "Nombre de la campaña", "Posición en la lista (opcional)", "Crear campaña",
      "Usa hasta 32 letras minúsculas (a–z), dígitos (0–9) o guiones.",
      "32 de 32 caracteres", "Ya hay una campaña con este nombre web o este nombre. Elige otro."],
  ])("explains chapter ID limits and conflicts in %s",
    async (lang, add, idLabel, nameLabel, orderLabel, save, rule, count, conflict) => {
      const refusal = { code: "23505", message: "chapter already exists" };
      const { api } = mount(lang, commandDesk(), {
        api: { createChapter: vi.fn().mockRejectedValue(lang === "en" ? refusal : new MemberApiError("Create chapter", refusal)) },
      });
      fireEvent.click(await screen.findByRole("button", { name: add }));
      const id = screen.getByLabelText(idLabel);
      const form = within(id.form);
      expect(id).toHaveAccessibleDescription(expect.stringContaining(rule));
      fireEvent.change(form.getByLabelText(nameLabel), { target: { value: "Tamarack Orchard" } });
      fireEvent.change(form.getByLabelText(orderLabel), { target: { value: "3" } });
      fireEvent.change(id, { target: { value: "Norte-1" } });
      fireEvent.click(form.getByRole("button", { name: save }));
      expect(form.getByRole("alert")).toHaveTextContent(rule);
      expect(api.createChapter).not.toHaveBeenCalled();
      expect(id).toHaveValue("Norte-1");

      const validId = "tamarack-".padEnd(32, "a");
      fireEvent.change(id, { target: { value: validId } });
      expect(form.queryByRole("alert")).toBeNull();
      expect(form.getByText(count)).toBeVisible();
      fireEvent.click(form.getByRole("button", { name: save }));
      expect(await form.findByRole("alert")).toHaveTextContent(conflict);
      expect(id).toHaveValue(validId);
      expect(api.createChapter).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: validId, name: "Tamarack Orchard", orderIndex: 3 }),
      );
    },
  );

  it("uses the generic chapter error for an unrelated uniqueness refusal", async () => {
    const error = new MemberApiError("Create chapter", {
      code: "23505",
      message: 'duplicate key value violates unique constraint "audit_receipt_key"',
    });
    const { api } = mount("en", commandDesk(), { api: { createChapter: vi.fn().mockRejectedValue(error) } });
    fireEvent.click(await screen.findByRole("button", { name: "Add campaign" }));
    const id = screen.getByLabelText("Web name");
    const form = within(id.form);
    fireEvent.change(id, { target: { value: "tamarack" } });
    fireEvent.change(form.getByLabelText("Campaign name"), { target: { value: "Tamarack Orchard" } });
    fireEvent.change(form.getByLabelText("List position (optional)"), { target: { value: "3" } });
    fireEvent.click(form.getByRole("button", { name: "Create campaign" }));
    expect(await form.findByRole("alert")).toHaveTextContent("The campaign change could not be saved.");
    expect(form.queryByText(/already uses this web name or name|audit_receipt_key/)).toBeNull();
    expect(id).toHaveValue("tamarack");
    expect(api.createChapter).toHaveBeenCalledOnce();
  });

  // #14279 (ledger 1758): the server refuses a new or changed chapter name with
  // no letter or number, or with hidden or text-direction characters. Each form
  // says why in the reader's language and keeps what was typed.
  it.each([
    ["en", { add: "Add campaign", name: "Campaign name", web: "Web name", save: "Create campaign", edit: "Edit Harborview Care United", saveEdit: "Save campaign",
      refused: "Use at least one letter or number in the campaign name. Hidden characters and text-direction marks are not allowed.",
      generic: "The campaign change could not be saved." }],
    ["es", { add: "Añadir campaña", name: "Nombre de la campaña", web: "Nombre web", save: "Crear campaña", edit: "Editar Harborview Care United", saveEdit: "Guardar campaña",
      refused: "Usa al menos una letra o un número en el nombre de la campaña. No se permiten caracteres ocultos ni marcas de dirección del texto.",
      generic: "No se pudo guardar el cambio de la campaña." }],
  ])("explains a refused chapter name on create and on edit, keeping it typed (%s)", async (lang, labels) => {
    const refusal = { code: "22023", message: "invalid chapter name", hint: "name-characters" };
    const blank = "\u2800\u3164";
    const reversed = "\u202Eetsaw\u202C";
    const { api } = mount(lang, commandDesk(), {
      api: {
        createChapter: vi.fn().mockRejectedValue(new MemberApiError("Create chapter", refusal)),
        updateChapter: vi.fn()
          .mockRejectedValueOnce(new MemberApiError("Update chapter", refusal))
          .mockRejectedValueOnce(new MemberApiError("Update chapter", { code: "22023", message: "invalid chapter" })),
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: labels.add }));
    const web = screen.getByLabelText(labels.web);
    const create = within(web.form);
    fireEvent.change(create.getByLabelText(labels.name), { target: { value: blank } });
    fireEvent.change(web, { target: { value: "tamarack-blank" } });
    fireEvent.click(create.getByRole("button", { name: labels.save }));
    expect(await create.findByRole("alert")).toHaveTextContent(labels.refused);
    expect(create.getByLabelText(labels.name)).toHaveValue(blank);
    expect(api.createChapter).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "tamarack-blank", name: blank }));

    const editHarborview = screen.getByRole("button", { name: labels.edit });
    await waitFor(() => { expect(editHarborview).toBeEnabled(); expect(editHarborview).not.toHaveAttribute("aria-disabled"); });
    fireEvent.click(editHarborview);
    const form = await screen.findByRole("group", { name: labels.edit });
    fireEvent.change(within(form).getByLabelText(labels.name), { target: { value: reversed } });
    fireEvent.click(within(form).getByRole("button", { name: labels.saveEdit }));
    await waitFor(() => expect(screen.getAllByRole("alert").map((node) => node.textContent)).toContain(labels.refused));
    expect(within(form).getByLabelText(labels.name)).toHaveValue(reversed);
    // Any other refusal keeps the existing generic message.
    fireEvent.click(within(form).getByRole("button", { name: labels.saveEdit }));
    await waitFor(() => expect(screen.getAllByRole("alert").map((node) => node.textContent)).toContain(labels.generic));
    expect(api.updateChapter).toHaveBeenCalledTimes(2);
    expect(api.updateChapter).toHaveBeenLastCalledWith("wor", expect.objectContaining({ name: reversed }));
  });

  it.each([
    ["en", "Add campaign", "Web name", "of 32 characters", "Web name limit reached.", "Web name is below the limit."],
    ["es", "Añadir campaña", "Nombre web", "de 32 caracteres", "Se alcanzó el límite del nombre web.", "El nombre web está por debajo del límite."],
  ])("announces only crossings of the chapter ID cap in %s",
    async (lang, add, idLabel, counter, reached, below) => {
      mount(lang);
      fireEvent.click(await screen.findByRole("button", { name: add }));
      const id = screen.getByLabelText(idLabel);
      const form = within(id.form);
      const status = id.form.querySelector('[aria-live="polite"][aria-atomic="true"]');
      expect(status).toBeEmptyDOMElement();

      for (const length of [26, 31]) {
        fireEvent.change(id, { target: { value: "a".repeat(length) } });
        expect(form.getByText(`${length} ${counter}`)).toBeVisible();
        expect(status).toBeEmptyDOMElement();
      }
      fireEvent.change(id, { target: { value: "a".repeat(32) } });
      expect(form.getByText(`32 ${counter}`)).toBeVisible();
      expect(id).not.toHaveAccessibleDescription(expect.stringContaining(`32 ${counter}`));
      expect(status).toHaveTextContent(reached);
      fireEvent.change(id, { target: { value: "b".repeat(32) } });
      expect(status).toHaveTextContent(reached);
      for (const length of [31, 30]) {
        fireEvent.change(id, { target: { value: "a".repeat(length) } });
        expect(form.getByText(`${length} ${counter}`)).toBeVisible();
        expect(status).toHaveTextContent(below);
      }
    },
  );

  it("keeps the failed edit visible when the Add campaign form opens", async () => {
    mount("en", commandDesk(), { api: { updateChapter: vi.fn().mockRejectedValue(new Error("write refused")) } });
    fireEvent.click(await screen.findByRole("button", { name: "Edit Harborview Care United" }));
    const edit = within(screen.getByRole("group", { name: "Edit Harborview Care United" }));
    fireEvent.change(edit.getByLabelText("Campaign name"), { target: { value: "Tamarack Orchard" } });
    fireEvent.click(edit.getByRole("button", { name: "Save campaign" }));
    const error = await screen.findByText("The campaign change could not be saved.");
    fireEvent.click(screen.getByRole("button", { name: "Add campaign" }));
    expect(screen.getByRole("button", { name: "Create campaign" })).toBeInTheDocument();
    expect(error).toBeInTheDocument();
    expect(edit.getByLabelText("Campaign name")).toHaveValue("Tamarack Orchard");
  });

  it.each([
    ["en", "Organization & campaigns", "Staff are included in the worker counts. The same person can appear in more than one campaign’s counts.", "812 active workers · 6 staff", "420 active workers · 4 staff"],
    ["es", "Organización y campañas", "El personal está incluido en las cifras de trabajadores. Una misma persona puede aparecer en las cifras de más de una campaña.", "812 trabajadores activos · 6 personas del personal", "420 trabajadores activos · 4 personas del personal"],
  ])("explains why adding chapter rows may count a person twice (%s)", async (lang, title, note, first, second) => {
    mount(lang);
    const card = within((await screen.findByRole("heading", { name: title })).closest("article"));
    expect(card.getByText(first)).toBeVisible();
    expect(card.getByText(second)).toBeVisible();
    expect(card.getByText(note)).toBeVisible();
  });

  it("shows current organization counts and routes create/update through audited APIs", async () => {
    const { api, onNotice } = mount();
    expect(await screen.findByText("812 active workers · 6 staff")).toBeInTheDocument();
    expect(screen.getByText("Committee 3")).toBeInTheDocument();
    expect(screen.getAllByText("Campaign chair 0")).toHaveLength(2);
    const roleCounts = screen.getAllByRole("list", { name: "Staff role counts" });
    expect(roleCounts).toHaveLength(2);
    expect(within(roleCounts[0]).getAllByRole("listitem")).toHaveLength(6);
    expect(within(roleCounts[0]).queryByText(/Regional rep/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add campaign" }));
    fireEvent.change(screen.getByLabelText("Web name"), { target: { value: "north" } });
    fireEvent.change(screen.getByLabelText("Campaign name"), { target: { value: "North Shore Dispatch" } });
    fireEvent.change(screen.getByLabelText("Region (optional)"), { target: { value: "Northeast" } });
    fireEvent.change(screen.getByLabelText("List position (optional)"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Create campaign" }));
    await waitFor(() => expect(api.createChapter).toHaveBeenCalledWith({ id: "north", name: "North Shore Dispatch", region: "Northeast", orderIndex: 3 }));
    expect(onNotice).toHaveBeenCalledWith("Campaign created");

    // The create leaves the card busy, and every chapter's Edit button is
    // disabled while it is. Waiting only for createChapter to have been called
    // says nothing about that flag being cleared on screen, so clicking Edit
    // here can land on a still-disabled button and silently do nothing.
    const editHarborview = await screen.findByRole("button", { name: "Edit Harborview Care United" });
    // A pending control stays enabled (record 8435): wait for its busy state to clear.
    await waitFor(() => { const control = editHarborview; expect(control).toBeEnabled(); expect(control).not.toHaveAttribute("aria-disabled"); });
    fireEvent.click(editHarborview);
    const form = await screen.findByRole("group", { name: "Edit Harborview Care United" });
    fireEvent.change(within(form).getByLabelText("Region (optional)"), { target: { value: "Central Massachusetts" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save campaign" }));
    await waitFor(() => expect(api.updateChapter).toHaveBeenCalledWith("wor", { name: "Harborview Care United", region: "Central Massachusetts", orderIndex: 1 }));
  });

  it("keeps scoped admins in their current chapter and omits destructive/fake controls", async () => {
    const scoped = commandDesk({
      organization: {
        scope: "chapter", chapterId: "wor", canCreateChapter: false,
        chapters: [{ id: "wor", name: "Harborview Care United", region: "Central", isDefault: true, orderIndex: 1, memberCount: 812, staffCount: 6, roleCounts: { steward: 3, coordinator: 1, advisor: 1, admin: 1, vp: 0 } }],
      },
    });
    mount("en", scoped);
    await screen.findByText("812 active workers · 6 staff");
    expect(screen.getByText("Admin access for Harborview Care United only")).toBeInTheDocument();
    expect(screen.queryByText(/The same person can appear in more than one campaign/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add campaign" })).toBeNull();
    expect(screen.queryByRole("button", { name: /delete campaign/i })).toBeNull();
    expect(screen.queryByText(/bulk import|dues|retention timer|api key|webhook|sso/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit Harborview Care United" }));
    const form = screen.getByRole("group", { name: "Edit Harborview Care United" });
    expect(within(form).getByLabelText("Campaign name")).toBeInTheDocument();
    expect(within(form).queryByLabelText("Region (optional)")).toBeNull();
    expect(within(form).queryByLabelText("List position")).toBeNull();
  });

  it.each([
    ["en", "Account and data", "Guide data settings", "Worker downloads and account deletion", "Data retention schedule", /Workers can download their own data or request deletion of their own account in Data rights\./],
    ["es", "Cuentas y datos", "Configuración de datos de la Guía", "Descargas de datos y eliminación de cuentas", "Calendario de retención de datos", /Cada trabajador puede descargar sus propios datos o solicitar la eliminación de su propia cuenta en Derechos sobre los datos\./],
  ])("uses plain names and explains which actions belong to members (%s)", async (lang, title, compass, accounts, retention, ownership) => {
    mount(lang);
    const card = within((await screen.findByRole("heading", { name: title })).closest("article"));
    for (const label of [compass, accounts, retention]) expect(card.getByText(label)).toBeVisible();
    expect(card.getByText(ownership)).toBeVisible();
  });

  it("maps real lifecycle controls without duplicating member-owned destruction", async () => {
    mount();
    await screen.findByRole("heading", { name: "Account and data" });
    const lifecycle = document.getElementById("admin-lifecycle");
    expect(within(lifecycle).getByRole("link", { name: "Review invitations" })).toHaveAttribute("href", "#admin-invitations");
    expect(within(lifecycle).getByRole("link", { name: "Review data-rights requests" })).toHaveAttribute("href", "#admin-governance");
    expect(within(lifecycle).getByRole("link", { name: "Open retention schedule" })).toHaveAttribute("href", "/retention");
    // #8218: it opened Organize and the person still had to choose Data rights.
    expect(within(lifecycle).getByRole("link", { name: "Open worker data rights" })).toHaveAttribute("href", "/m/organize/governance");
    expect(within(lifecycle).queryByRole("button", { name: /delete.*account/i })).toBeNull();
  });

  it("names the command index apart from the command region and gates each card once", async () => {
    mount();
    await screen.findByRole("heading", { name: "Admin command center" });
    // The region and its index are two landmarks; a screen-reader landmark list
    // has to tell them apart, so they cannot share one accessible name.
    expect(screen.getByRole("region", { name: "Admin command center" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Admin command center" })).toBeNull();
    expect(screen.getByRole("navigation", { name: "Command center index" })).toBeInTheDocument();
    // WorkspaceSection is a pure mount gate. A card wrapped in a second gate of
    // the same name can only ever repeat the test its own body already runs.
    const source = readFileSync("src/components/AdminCommandCenter.jsx", "utf8");
    const gates = [...source.matchAll(/<WorkspaceSection name="([^"]+)"/g)].map(([, name]) => name);
    expect(gates).toHaveLength(new Set(gates).size);
  });

  it("A11Y-UG-ADMIN-FIELDS-HIDE-TWO-CHARACTER-MINIMUM-20260920 describes the directory filter's blank-or-two-character rule in both languages", async () => {
    const { api } = mount();
    const directory = within((await screen.findByRole("heading", { name: "Worker directory" })).closest("article"));
    const filter = directory.getByRole("searchbox", { name: "Filter worker directory by name (optional)" });
    const help = directory.getByText("Leave this blank to list every worker, or enter at least 2 characters to filter. One character is not enough.");
    expect(help.id).toBeTruthy();
    expect(filter).toHaveAttribute("aria-describedby", help.id);

    // The help text is only honest if the guard matches it: one character is
    // refused, blank submits, and two characters filter.
    fireEvent.change(filter, { target: { value: "Z" } });
    expect(directory.getByRole("button", { name: "Refresh directory" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.submit(filter.closest("form"));
    expect(api.loadMemberDirectory).not.toHaveBeenCalled();

    fireEvent.change(filter, { target: { value: "" } });
    fireEvent.submit(filter.closest("form"));
    await waitFor(() => expect(api.loadMemberDirectory).toHaveBeenCalledWith("", null));
    fireEvent.change(filter, { target: { value: "Ze" } });
    expect(directory.getByRole("button", { name: "Refresh directory" })).toBeEnabled();
    fireEvent.submit(filter.closest("form"));
    await waitFor(() => expect(api.loadMemberDirectory).toHaveBeenLastCalledWith("Ze", null));

    cleanup();
    mount("es");
    const spanish = within((await screen.findByRole("heading", { name: "Directorio de trabajadores" })).closest("article"));
    const spanishFilter = spanish.getByRole("searchbox", { name: "Filtrar el directorio por nombre (opcional)" });
    const spanishHelp = spanish.getByText("Déjalo en blanco para ver a todos los trabajadores o escribe al menos 2 caracteres para filtrar. Un solo carácter no basta.");
    expect(spanishFilter).toHaveAttribute("aria-describedby", spanishHelp.id);
  });

  it("renders the restored command center in Spanish", async () => {
    mount("es");
    expect(await screen.findByRole("heading", { name: "Centro de mando administrativo" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Directorio de trabajadores" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Organización y campañas" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Cuentas y datos" })).toBeInTheDocument();
    expect(screen.getByText("812 trabajadores activos · 6 personas del personal")).toBeInTheDocument();
    expect(screen.getByText("Comité 3")).toBeInTheDocument();
  });
});

// Edges of the command center that the flows above do not reach: modified
// clicks on desk links, a title saved from the directory row, cancelled chapter
// forms, a failed chapter save and sparse chapter rows.
describe("command center edges", () => {
  it("opens a desk link in the workspace on a plain click and leaves modified clicks to the browser", () => {
    const navigate = vi.fn();
    render(<LanguageProvider lang="en">
      <WorkspacePages view="admin" location="/m/admin" navigate={navigate} hat="admin" menu={false}>
        <DeskPageLink path="/m/admin/roster-import">Import</DeskPageLink>
      </WorkspacePages>
    </LanguageProvider>);
    const link = screen.getByRole("link", { name: "Import" });
    for (const modifier of ["metaKey", "ctrlKey", "shiftKey", "altKey"]) {
      expect(fireEvent.click(link, { [modifier]: true })).toBe(true);
    }
    expect(navigate).not.toHaveBeenCalled();
    expect(fireEvent.click(link)).toBe(false);
    expect(navigate).toHaveBeenCalledWith("admin", "/m/admin/roster-import", null, { replace: false });
    cleanup();
    render(<DeskPageLink path="/m/admin/invitations">Invitations</DeskPageLink>);
    expect(fireEvent.click(screen.getByRole("link", { name: "Invitations" }))).toBe(true);
  });

  it("filters rows that carry no role list and saves nothing without a document", () => {
    expect(filterDirectoryRows([{ userId: "a" }, null, { userId: "b", roles: ["vp"] }], { role: "member" }).map((row) => row?.userId ?? null))
      .toEqual(["a", null]);
    expect(saveDirectoryCsv("a,b", { doc: null, now: new Date("2026-11-01T12:00:00Z") })).toMatchObject({ downloaded: false });
  });

  // #11746: Member means no staff role, so a chapter officer was left out of
  // Member and had no choice of their own.
  it("filters the directory by each chapter office", () => {
    const initial = {
      items: [
        { userId: "u1", fullName: "Ada Stone", initials: "AS", chapterId: "north", chapterName: "North", roles: ["secretary"] },
        { userId: "u2", fullName: "Bo Reyes", initials: "BR", chapterId: "north", chapterName: "North", roles: ["records"] },
        { userId: "u3", fullName: "Cy Lund", initials: "CL", chapterId: "north", chapterName: "North", roles: [] },
        { userId: "u4", fullName: "Dee Park", initials: "DP", chapterId: "north", chapterName: "North", roles: ["treasurer"] },
      ],
      nextCursor: null,
    };
    render(<LanguageProvider lang="en"><DirectoryCard initial={initial} api={{ loadMemberDirectory: vi.fn() }} reload={vi.fn()} /></LanguageProvider>);
    const role = screen.getByRole("combobox", { name: "Role" });
    expect([...role.options].map((option) => option.text)).toEqual(expect.arrayContaining(["Secretary", "Records only", "Treasurer"]));
    const names = () => initial.items.map(({ fullName }) => fullName).filter((name) => screen.queryByText(name));
    fireEvent.change(role, { target: { value: "secretary" } });
    expect(names()).toEqual(["Ada Stone"]);
    fireEvent.change(role, { target: { value: "records" } });
    expect(names()).toEqual(["Bo Reyes"]);
    fireEvent.change(role, { target: { value: "treasurer" } });
    expect(names()).toEqual(["Dee Park"]);
  });

  it.each([
    ["en", "Role", "Load more workers",
      "Showing 1 of the 2 workers listed. Load more workers to filter the next names too.",
      "Showing 2 of the 3 workers listed."],
    ["es", "Rol", "Cargar más trabajadores",
      "Se muestran 1 de los 2 trabajadores en la lista. Carga más trabajadores para filtrar también los siguientes nombres.",
      "Se muestran 2 de los 3 trabajadores en la lista."],
  ])("stops suggesting another directory page when the final page loads (%s)", async (lang, roleLabel, moreLabel, pendingCopy, finalCopy) => {
    const initial = commandDesk().memberDirectory;
    const finalMember = { userId: "u3", fullName: "Elena Soto", initials: "ES", roles: [] };
    const api = { loadMemberDirectory: vi.fn().mockResolvedValue({ items: [finalMember], nextCursor: null }) };
    render(<LanguageProvider lang={lang}><DirectoryCard initial={initial} api={api} /></LanguageProvider>);

    fireEvent.change(screen.getByRole("combobox", { name: roleLabel }), { target: { value: "member" } });
    expect(screen.getByText(SPOKEN).textContent).toBe(pendingCopy);

    fireEvent.click(screen.getByRole("button", { name: moreLabel }));
    expect(await screen.findByText(finalMember.fullName)).toBeVisible();
    expect(api.loadMemberDirectory).toHaveBeenCalledWith("", initial.nextCursor);
    expect(screen.queryByRole("button", { name: moreLabel })).not.toBeInTheDocument();
    expect(screen.getByText(SPOKEN).textContent).toBe(finalCopy);
  });

  it("shows a title saved from its row on that row only and cancels an open title editor", async () => {
    const reload = vi.fn();
    const api = {
      loadMemberDirectory: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      setMemberDisplayTitle: vi.fn(async (_user, _chapter, title) => ({ updated: true, displayTitle: title })),
    };
    const initial = {
      items: [
        { userId: "u1", fullName: "Ada Stone", initials: "AS", chapterId: "north", chapterName: "North", roles: ["archivist"], displayTitleEditable: true },
        { userId: "u2", fullName: "Bo Reyes", initials: "BR", chapterId: "north", chapterName: "North", displayTitleEditable: true },
      ],
      nextCursor: null,
    };
    render(<LanguageProvider lang="en"><DirectoryCard initial={initial} api={api} reload={reload} /></LanguageProvider>);
    // A role without a label is shown as its stored name.
    expect(screen.getByText("archivist")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Set a title for Ada Stone" }));
    fireEvent.change(document.querySelector('input[list="officer-titles-u1"]'), { target: { value: "Recording Secretary" } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    expect(await screen.findByText("Title: Recording Secretary")).toBeInTheDocument();
    expect(api.setMemberDisplayTitle).toHaveBeenCalledWith("u1", "north", "Recording Secretary");
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText(/^Title: /)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Set a title for Bo Reyes" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Save title" })).toBeNull();
    expect(screen.getByRole("button", { name: "Set a title for Bo Reyes" })).toBeInTheDocument();
  });

  it("says when the organization structure could not be loaded", async () => {
    mount("en", commandDesk({ organization: null }));
    expect(await screen.findByText("The organization structure could not be loaded.")).toBeInTheDocument();
  });

  it("cancels chapter forms, reports a failed create and reads sparse chapter rows", async () => {
    const sparse = commandDesk({
      organization: {
        scope: "organization", chapterId: null, canCreateChapter: true,
        chapters: [{ id: "lyn", name: "Lakeside Dispatch", isDefault: false, orderIndex: 4, memberCount: 12, staffCount: 0 }],
      },
    });
    mount("en", sparse, { api: { createChapter: vi.fn().mockRejectedValue(new Error("duplicate campaign")) } });
    expect(await screen.findByText("12 active workers · 0 staff")).toBeInTheDocument();
    expect(screen.getByText("Campaign id: lyn")).toBeInTheDocument();
    expect(screen.getAllByText("Committee 0")).toHaveLength(1);
    const organization = within(document.getElementById("admin-organization"));
    fireEvent.click(organization.getByRole("button", { name: "Add campaign" }));
    fireEvent.click(organization.getByRole("button", { name: "Cancel" }));
    expect(organization.queryByRole("button", { name: "Create campaign" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add campaign" }));
    fireEvent.change(screen.getByLabelText("Web name"), { target: { value: "lyn" } });
    fireEvent.change(screen.getByLabelText("Campaign name"), { target: { value: "Lakeside Dispatch" } });
    fireEvent.change(screen.getByLabelText("List position (optional)"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Create campaign" }));
    expect(await screen.findByText("The campaign change could not be saved.")).toBeInTheDocument();
    const edit = screen.getByRole("button", { name: "Edit Lakeside Dispatch" });
    // A pending control stays enabled (record 8435): wait for its busy state to clear.
    await waitFor(() => { const control = edit; expect(control).toBeEnabled(); expect(control).not.toHaveAttribute("aria-disabled"); });
    fireEvent.click(edit);
    const form = screen.getByRole("group", { name: "Edit Lakeside Dispatch" });
    expect(within(form).getByLabelText("Region (optional)")).toHaveValue("");
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "Edit Lakeside Dispatch" })).toBeNull();
  });
});

describe("command center writes keep focus while they run (#8435)", () => {
  it("keeps Save title focused while the title is saved, and saves it once", async () => {
    const api = {
      loadMemberDirectory: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      setMemberDisplayTitle: vi.fn(async (_user, _chapter, title) => ({ updated: true, displayTitle: title })),
    };
    const initial = { items: [{ userId: "u1", fullName: "Ada Stone", initials: "AS", chapterId: "north", chapterName: "North", roles: [], displayTitleEditable: true }], nextCursor: null };
    render(<LanguageProvider lang="en"><DirectoryCard initial={initial} api={api} reload={vi.fn()} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Set a title for Ada Stone" }));
    fireEvent.change(document.querySelector('input[list="officer-titles-u1"]'), { target: { value: "Recording Secretary" } });
    await expectHeldWriteFocus(api.setMemberDisplayTitle, screen.getByRole("button", { name: "Save title" }));
    expect(api.setMemberDisplayTitle).toHaveBeenCalledTimes(1);
  });
});

// Tooling ledger 1578 (b): the "Account and data" card offers Compass
// governance only to a confirmed Compass platform operator, as the Admin rail
// does since #13804; the server refuses anyone else.
describe("the Guide governance link on Account and data", () => {
  const ADMIN = { member: { initials: "AR", chapterName: "Harborview Care United" }, rewardItems: [] };
  const lifecycle = async () => {
    await screen.findByRole("heading", { name: "Account and data" });
    return within(document.getElementById("admin-lifecycle"));
  };
  function OperatorScope({ client, children }) {
    // As App fills the scope: one operator read per admin session.
    const compassOperator = useCompassOperator(client, true, "user-1:org-1");
    return <OrganizationWorkspaceScopeContext.Provider value={{ hat: "admin", compassOperator }}>{children}</OrganizationWorkspaceScopeContext.Provider>;
  }
  const view = (scopeWrap) => render(<LanguageProvider lang="en">{scopeWrap(<AdminView data={ADMIN} api={makeApi(commandDesk())} onNotice={vi.fn()} />)}</LanguageProvider>);

  it("shows the link to a confirmed operator", async () => {
    view((node) => <OrganizationWorkspaceScopeContext.Provider value={{ hat: "admin", compassOperator: true }}>{node}</OrganizationWorkspaceScopeContext.Provider>);
    expect((await lifecycle()).getByRole("link", { name: "Review Guide controls" })).toHaveAttribute("href", "#admin-compass-governance");
  });

  it("hides the link from an admin the server says is not an operator", async () => {
    const client = { rpc: vi.fn(async () => ({ data: { canManage: false }, error: null })) };
    view((node) => <OperatorScope client={client}>{node}</OperatorScope>);
    const card = await lifecycle();
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("get_compass_platform_ai"));
    expect(card.queryByRole("link", { name: "Review Guide controls" })).toBeNull();
    expect(card.queryByText("Guide data settings")).toBeNull();
    expect(card.getByRole("link", { name: "Review invitations" })).toBeInTheDocument();
  });

  it("hides the link when the operator read fails", async () => {
    const client = { rpc: vi.fn(async () => ({ data: null, error: { code: "57014", message: "timeout" } })) };
    view((node) => <OperatorScope client={client}>{node}</OperatorScope>);
    const card = await lifecycle();
    await waitFor(() => expect(client.rpc).toHaveBeenCalledOnce());
    expect(card.queryByRole("link", { name: "Review Guide controls" })).toBeNull();
  });

  it("keeps the link where there is no live scope (standalone or the fixture demo)", async () => {
    view((node) => node);
    expect((await lifecycle()).getByRole("link", { name: "Review Guide controls" })).toBeInTheDocument();
  });
});
