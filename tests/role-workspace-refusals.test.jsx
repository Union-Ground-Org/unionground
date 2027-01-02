import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, preloadSignedInShell } from "../src/App.jsx";

// #13140: the desktop rail is a signed-in shell part loaded on its own.
await preloadSignedInShell();
import { OrganizationRoleRefusal } from "../src/components/OrganizationRoleRefusal.jsx";
import { primeDemoData } from "../src/data/demoData.js";
import { KnowledgeWorkspacePanel } from "../src/features/knowledge/KnowledgeWorkspacePanel.jsx";
import { readActingHat, writeActingHat } from "../src/lib/actingHat.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CHAPTER_ONLY_ADMIN_ACCESS, ORGANIZATION_WORKSPACE_VIEWS, organizationWorkspaceAccess } from "../src/lib/organizationWorkspaceAccess.js";
import { staffNavGroups } from "../src/alt/nav.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// REQ-UG-ROLE-WORKSPACE-REFUSALS-20261030 (finding 34): a President
// and Coordinators wore their role and then met "Only an organization
// administrator or president … can manage integrations" with a "Try again"
// that never worked, "Select an authorized staff role to open this workspace"
// with no role to pick, "Analytics isn't open to this role.", and a library
// "not authorized" box after a save that worked. Invitations give chapter
// roles; these surfaces open only with an organization-wide grant.

const OWN_ID = fallbackData.member.id;

describe("which organization-wide role opens each surface", () => {
  it("opens integrations for an Admin or President hat with either grant", () => {
    expect(organizationWorkspaceAccess("integrations", { hat: "vp", roles: ["vp"], organizationRoles: ["vp"] }).status).toBe("open");
    expect(organizationWorkspaceAccess("integrations", { hat: "vp", roles: ["vp", "admin"], organizationRoles: ["admin"] }).status).toBe("open");
    expect(organizationWorkspaceAccess("integrations", { hat: "vp", roles: ["vp"], organizationRoles: [] }))
      .toEqual({ status: "chapterOnly", allowed: ["admin", "vp"], chapterOnly: ["vp"] });
    expect(organizationWorkspaceAccess("integrations", { hat: "coordinator", roles: ["coordinator"], organizationRoles: ["coordinator"] }))
      .toEqual({ status: "missing", allowed: ["admin", "vp"] });
  });

  it("opens the organization map only under a hat that is itself granted, and offers a held one", () => {
    expect(organizationWorkspaceAccess("organizationMap", { hat: "coordinator", roles: ["coordinator"], organizationRoles: ["coordinator"] }).status).toBe("open");
    expect(organizationWorkspaceAccess("organizationMap", { hat: "coordinator", roles: ["coordinator", "admin"], organizationRoles: ["admin"] }))
      .toMatchObject({ status: "switch", hats: ["admin"] });
    expect(organizationWorkspaceAccess("organizationMap", { hat: "coordinator", roles: ["coordinator"], organizationRoles: [] }))
      .toMatchObject({ status: "chapterOnly", chapterOnly: ["coordinator"] });
    // A grant the account cannot wear is never offered.
    expect(organizationWorkspaceAccess("organizationMap", { hat: "coordinator", roles: ["coordinator"], organizationRoles: ["admin"] }))
      .toMatchObject({ status: "chapterOnly" });
  });

  it("opens analytics under any staff hat once any staff role is granted organization-wide", () => {
    expect(organizationWorkspaceAccess("analytics", { hat: "steward", roles: ["steward", "admin"], organizationRoles: ["admin"] }).status).toBe("open");
    expect(organizationWorkspaceAccess("analytics", { hat: "coordinator", roles: ["coordinator"], organizationRoles: [] }).status).toBe("chapterOnly");
    expect(organizationWorkspaceAccess("analytics", { hat: "member", roles: [], organizationRoles: [] }).status).toBe("missing");
  });

  it("applies the two grant rules to both alternate rail groups", () => {
    const keys = (hat, organizationRoles) => staffNavGroups((key) => key, hat, {
      workspaceScope: { hat, roles: ["steward", "admin"], organizationRoles },
    }).flatMap((group) => group.items.map((item) => item.key));
    expect(keys("steward", [])).not.toContain("analytics");
    expect(keys("steward", [])).not.toContain("organization-map");
    expect(keys("steward", ["admin"])).toContain("analytics");
    expect(keys("steward", ["admin"])).not.toContain("organization-map");
    expect(keys("admin", ["admin"])).toEqual(expect.arrayContaining(["analytics", "organization-map"]));
  });

  // #15805: the refusal leaves the Steward out, because nobody can be given that
  // role organization-wide. A page that listed only the Steward would then name
  // no role at all.
  it("always has a role to name besides the Steward", () => {
    const refused = ORGANIZATION_WORKSPACE_VIEWS.map((view) => [view, organizationWorkspaceAccess(view, { hat: "member" })]);
    expect(refused.length).toBeGreaterThan(0);
    for (const [view, access] of [...refused, ["chapter-only Admin pages", CHAPTER_ONLY_ADMIN_ACCESS]]) {
      expect(access.allowed.filter((role) => role !== "steward"), view).not.toEqual([]);
    }
  });

  it("leaves every other page alone", () => {
    expect(organizationWorkspaceAccess("tasks", { hat: "member" })).toEqual({ status: "open" });
    expect(organizationWorkspaceAccess("organizationMap").status).toBe("missing");
  });
});

function refusal(access, lang = "en", onWear = vi.fn()) {
  render(<LanguageProvider lang={lang}><OrganizationRoleRefusal pageKey="nav.organizationMap" access={access} onWear={onWear} /></LanguageProvider>);
  return onWear;
}

describe("the refusal", () => {
  it("names the organization-wide role, the chapter-only one held, and where it is granted, with no Try again", () => {
    refusal({ status: "chapterOnly", allowed: ["admin", "vp"], chapterOnly: ["vp"] });
    expect(screen.getByRole("heading", { name: "Organization map needs an organization-wide role" })).toBeVisible();
    expect(screen.getByText("Organization map opens with an organization-wide Admin or Campaign chair role. Your Campaign chair role covers your campaign only. An organization Admin can make it organization-wide in the Admin desk under Organization roles & access.")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });


  it("offers only the held roles that open the page, and wears the chosen one", () => {
    const onWear = refusal({ status: "switch", allowed: ["steward", "coordinator", "advisor", "admin", "vp"], hats: ["admin"] });
    expect(screen.getByText("Organization map opens with your organization-wide Admin role.")).toBeVisible();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Act as Admin here" }));
    expect(onWear).toHaveBeenCalledWith("admin");
  });

  // The organization map allows every staff desk role. #15805: the
  // Steward is left out, because nobody can be given that role
  // organization-wide any more.
  it.each([
    ["en", "organization-wide Campaign lead, Advisor, Admin, or Campaign chair role"],
    ["es", "rol de Líder de campaña, Asesor/a, Administrador/a o Presidencia de campaña de toda la organización"],
  ])("names every role an Admin can give when the map is refused (%s)", (lang, list) => {
    const access = organizationWorkspaceAccess("organizationMap", { hat: "member", roles: [], organizationRoles: [] });
    refusal(access, lang);
    expect(screen.getByText((text) => text.includes(list))).toBeVisible();
  });

  // #15805: "An organization Admin can make it organization-wide" was false for
  // a Steward: the server refuses that grant to everyone.
  it.each([
    ["en", "Organization map opens with an organization-wide Campaign lead, Advisor, Admin, or Campaign chair role, which an organization Admin can give. Your committee member role covers your campaign only and can't be made organization-wide."],
    ["es", "Mapa organizacional se abre con un rol de Líder de campaña, Asesor/a, Administrador/a o Presidencia de campaña de toda la organización, que puede otorgar cualquier Administrador/a de la organización. Tu rol de miembro del comité solo cubre tu campaña y no se puede extender a toda la organización."],
  ])("never tells a chapter Steward that an Admin can make the role organization-wide (%s)", (lang, sentence) => {
    refusal(organizationWorkspaceAccess("organizationMap", { hat: "steward", roles: ["steward"], organizationRoles: [] }), lang);
    expect(screen.getByText(sentence)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers a Steward who is also a chapter coordinator only the role an Admin can extend", () => {
    refusal(organizationWorkspaceAccess("organizationMap", { hat: "steward", roles: ["steward", "coordinator"], organizationRoles: [] }));
    expect(screen.getByText(/Your Campaign lead role covers your campaign only\. An organization Admin can make it organization-wide/u)).toBeVisible();
  });

  it("names the roles that open it to someone holding none, in Spanish too", () => {
    refusal({ status: "missing", allowed: ["admin", "vp"] }, "es");
    expect(screen.getByRole("heading", { name: "Mapa organizacional necesita un rol de toda la organización" })).toBeVisible();
    expect(screen.getByText(/^Mapa organizacional se abre con un rol de Administrador\/a o .+ de toda la organización\. Cualquier Administrador\/a/u)).toBeVisible();
  });
});

describe("the live pages", () => {
  beforeEach(() => {
    window.scrollTo = vi.fn();
    global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
  });
  afterEach(() => {
    primeDemoData(fallbackData);
    vi.unstubAllGlobals();
  });

  function open(path, { roles, organizationRoles, hat }) {
    primeDemoData({ ...fallbackData, roles, member: { ...fallbackData.member, organizationRoles } });
    writeActingHat(OWN_ID, hat);
    window.history.replaceState({}, "", path);
    render(<App />);
  }

  it("tells a chapter President what opens organization analytics instead of loading a refusal", async () => {
    open("/m/analytics", { roles: ["vp"], organizationRoles: [], hat: "vp" });
    expect(await screen.findByText(/^Organization analytics opens with an organization-wide .+ role\. Your Campaign chair role covers your campaign only\./u)).toBeVisible();
    expect(window.location.pathname).toBe("/m/analytics");
    expect(screen.queryByText("Analytics isn't open to this role.")).toBeNull();
  });

  it("keeps direct refusal guidance but does not advertise organization tools to a chapter-only steward", async () => {
    vi.stubGlobal("matchMedia", (query) => ({
      matches: query.includes("min-width: 1024px"), media: query, addEventListener() {}, removeEventListener() {},
    }));
    open("/m/analytics", { roles: ["steward"], organizationRoles: [], hat: "steward" });
    expect(await screen.findByRole("heading", { name: "Organization analytics needs an organization-wide role" })).toBeVisible();
    expect(screen.getByText(/Your committee member role covers your campaign only and can't be made organization-wide\.$/u)).toBeVisible();
    expect(screen.queryByText(/can make it organization-wide/u)).toBeNull();
    expect(document.querySelector("nav a[href='/m/analytics']")).toBeNull();
    expect(document.querySelector("nav a[href='/m/organization-map']")).toBeNull();
    expect(document.querySelector("nav a[href='/m/tasks']")).toBeInTheDocument();
  });

  it("tells a chapter President what opens integrations, with nothing to retry", async () => {
    open("/m/integrations", { roles: ["vp"], organizationRoles: [], hat: "vp" });
    expect(await screen.findByText(/^Connected services opens with an organization-wide Admin or Campaign chair role\./u)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("offers the organization-wide Admin role on the organization map and keeps the page when worn", async () => {
    open("/m/organization-map", { roles: ["coordinator", "admin"], organizationRoles: ["admin"], hat: "coordinator" });
    fireEvent.click(await screen.findByRole("button", { name: "Act as Admin here" }));
    await waitFor(() => expect(document.querySelector("[data-organization-role-refusal]")).toBeNull());
    expect(window.location.pathname).toBe("/m/organization-map");
    expect(readActingHat()).toEqual({ userId: OWN_ID, hat: "admin" });
  });

  it("loads the surface without a refusal when the worn role is granted organization-wide", async () => {
    open("/m/organization-map", { roles: ["coordinator"], organizationRoles: ["coordinator"], hat: "coordinator" });
    await waitFor(() => expect(readActingHat()).toEqual({ userId: OWN_ID, hat: "coordinator" }));
    expect(document.querySelector("[data-organization-role-refusal]")).toBeNull();
    expect(window.location.pathname).toBe("/m/organization-map");
  });
});

describe("the library", () => {
  it("says a refused staff read is a role question, with nothing to retry", async () => {
    const client = { rpc: vi.fn(async () => ({ data: null, error: { message: "not authorized", code: "42501" } })) };
    render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel client={client} organizationId="org-1" canStaff canAdmin={false} collectionChapterId="harbor" /></LanguageProvider>);
    expect(await screen.findByText("Your current role can read the library but cannot manage it. Your saved changes are kept.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps an ordinary failure retryable", async () => {
    const client = { rpc: vi.fn(async () => ({ data: null, error: { message: "network down" } })) };
    render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel client={client} organizationId="org-1" canStaff={false} canAdmin={false} /></LanguageProvider>);
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("uses the library's staff reads only under an organization-wide grant", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    expect(app).toContain("const knowledgeStaffAccess = selectedStaffHatAuthorized && (demo || organizationRolesHeld.includes(selectedStaffHat));");
    expect(app).toContain("knowledgeStaffAccess={knowledgeStaffAccess}");
    const hub = readFileSync("src/views/ProductHubView.jsx", "utf8");
    expect(hub).toContain("const knowledgeStaff = knowledgeStaffAccess ?? canStaff;");
    expect(hub).toContain("canStaff={knowledgeStaff}");
  });
});
