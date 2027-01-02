// The Advisor's grade of December 24, 2026 (faults 4, 7, 12, 13 and 14): Region
// delegation and Roles in the local use the fields, rows and buttons of Invite
// people, the page says which role holders it shows, focus is never lost, no
// card name is a raw key, and two sentences say what really happens.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AdvisorLocalCard } from "../src/features/advisorLocal/AdvisorLocal.jsx";
import { ChapterAccessPanel } from "../src/features/chapterAccess/ChapterAccessPanel.jsx";
import { t as translate } from "../src/lib/i18n.js";
import "../src/lib/i18n/allLanguages.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

vi.mock("../src/lib/chapterAccessApi.js", async (original) => ({ ...(await original()), createChapterAccessApi: (client) => client?.access || null }));
vi.mock("../src/lib/unitSettings.js", async (original) => ({ ...(await original()), createUnitSettingsApi: () => null }));
const wrap = (node, lang = "en") => <LanguageProvider lang={lang}>{node}</LanguageProvider>;
const workspace = (more = {}) => ({
  policy: {}, committees: [], roles: [], settings: [], units: [{ id: "u", name: "Garage", members: [] }],
  members: [{ id: "s", name: "Fictional Sam" }, { id: "a", name: "Fictional Ana" }, { id: "p", name: "Fictional Pat" }],
  grants: [{ userId: "s", role: "steward", unitId: "u", scopeName: "Garage" }, { userId: "a", role: "coordinator" }, { userId: "p", role: "vp" }],
  grantableRoles: ["advisor", "coordinator", "steward"], hasMoreMembers: true, hasMoreUnits: false, hasMoreCommittees: false, ...more,
});
const roles = (load, props = { mode: "advisor", selfId: "me" }) => render(wrap(<ChapterAccessPanel client={{ access: { load } }} chapterId="ch" {...props} />));

// A control of these pages is one of the shared kinds, never the browser's own.
function expectSharedControls(root) {
  for (const field of root.querySelectorAll("input, select")) expect(field, field.outerHTML).toHaveClass("xus-input");
  for (const button of root.querySelectorAll("button")) expect(button.className, button.outerHTML).toMatch(/\b(?:xus-btn|sg-button)\b/);
}

describe("the Advisor's pages in the common look", () => {
  it("draws Roles in the organization with shared fields, rows and buttons, holders by role", async () => {
    const { container } = roles(vi.fn(async () => workspace()));
    expect(await screen.findByRole("heading", { name: "Role holders on this page" })).toBeVisible();
    expect(screen.getByText("This shows roles only for the workers on this page. To see others, find a worker or open the next page.")).toBeVisible();
    expectSharedControls(container);
    expect([...container.querySelectorAll(".advisor-roles__rows > li .xus-meta")].map((row) => row.textContent).slice(0, 3))
      .toEqual(["Campaign chair · Whole campaign", "Campaign lead · Whole campaign", "Committee member · Unit: Garage"]);
  });

  it("says that nobody on this page holds a role instead of showing nothing", async () => {
    roles(vi.fn(async () => workspace({ grants: [] })));
    expect(await screen.findByText("No worker on this page holds a role. To see others, find a worker or open the next page.")).toBeVisible();
  });

  it("lists every role holder of the chapter once the database sends them, each once, and lets one off this page be removed", async () => {
    const holders = { count: 3, rows: [{ userId: "z", name: "Fictional Zed", role: "coordinator" }, { userId: "a", name: "Fictional Ana", role: "coordinator" }, { userId: "s", name: "Fictional Sam", role: "steward", unitId: "u", scopeName: "Garage" }] };
    const { container } = roles(vi.fn(async () => workspace({ holders, grants: [{ userId: "a", role: "coordinator" }] })));
    expect(await screen.findByRole("heading", { name: "Role holders in this campaign" })).toBeVisible();
    expect(screen.getByText("Everybody who holds a role in this campaign.")).toBeVisible();
    expect([...container.querySelectorAll(".advisor-roles__rows")][0].querySelectorAll(".xus-name")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: /Remove.*Fictional Zed/ }));
    expect(await screen.findByRole("dialog", { name: /Fictional Zed/ })).toBeVisible();
  });

  it.each([
    ["the first of many, and one found by the search", { count: 900, rows: [{ userId: "z", name: "Fictional Zed", role: "steward" }] }, "This shows 1 of 900. To see somebody else, find the worker above.", /Fictional Ana/],
    ["nobody", { count: 0, rows: [] }, "Nobody holds a role in this campaign yet.", null],
  ])("says when the chapter's list is %s", async (_case, holders, words, found) => {
    const { container } = roles(vi.fn(async () => workspace({ holders, grants: found ? [{ userId: "a", role: "coordinator" }] : [] })));
    expect(await screen.findByText(words)).toBeVisible();
    if (found) expect(container.querySelector(".advisor-roles__rows").textContent).toMatch(found);
  });

  it("leaves the same panel in the Organize hub with the hub's own look", async () => {
    const { container } = roles(vi.fn(async () => workspace()), {});
    await screen.findByRole("button", { name: "Give access" });
    expect(container.querySelector(".chapter-access")).not.toBeNull();
    expect(container.querySelector(".xus-input, .xus-btn, .xus-row")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Role holders on this page" })).toBeNull();
  });
});

describe("focus", () => {
  it("goes to the list's heading after a search and after another page", async () => {
    const load = vi.fn(async () => workspace());
    roles(load);
    const search = await screen.findByRole("button", { name: "Find a worker" });
    search.focus();
    fireEvent.change(screen.getByLabelText("Find a worker", { selector: "input" }), { target: { value: "Ana" } });
    fireEvent.submit(search.closest("form"));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Workers" })).toHaveFocus());
    const next = within(screen.getByRole("navigation", { name: "Workers" })).getByRole("button", { name: "Next" });
    next.focus();
    fireEvent.click(next);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Workers" })).toHaveFocus());
    expect(within(screen.getByRole("navigation", { name: "Workers" })).getByText("Page 2")).toBeVisible();
  });

  it("stays on the Your organization card after Try again", async () => {
    render(wrap(<AdvisorLocalCard client={{ rpc: async () => ({ data: null, error: { code: "42501" } }) }} />));
    const again = await screen.findByRole("button", { name: "Try again" });
    again.focus();
    fireEvent.click(again);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Your organization" })).toHaveFocus());
  });
});

describe("words", () => {
  it("names every card of the staff Homes in English and Spanish", () => {
    const files = (dir) => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? files(path) : /\.jsx$/.test(name) ? [path] : []; });
    const cards = new Set(files("src/views").flatMap((file) => [...readFileSync(file, "utf8").matchAll(/key: "((?:advisor|vp|admin|coordinator|steward)-home-[a-z-]+)"/g)].map((match) => match[1])));
    expect(cards.size).toBeGreaterThan(20);
    for (const card of cards) for (const lang of ["en", "es"]) {
      const key = `homeBoard.card.${card.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())}`;
      expect(translate(lang, key), `${lang} ${card}`).not.toBe(key);
    }
    expect([translate("en", "homeBoard.card.advisorHomeLocal"), translate("es", "homeBoard.card.advisorHomeLocal")]).toEqual(["Your organization", "Tu organización"]);
  });

  it("says what an Advisor does and what an invitation really sends", () => {
    expect(translate("en", "guideEngine.fg.advisor.canGrants")).toMatch(/^Give and remove committee member, campaign lead and Advisor in the campaigns you manage\./);
    expect(translate("es", "guideEngine.fg.advisor.canGrants")).not.toMatch(/subvencion/i);
    expect(translate("en", "admin.inviteSafety")).toMatch(/link that works once, for 15 minutes.*temporary password by email after they accept/);
    expect(translate("es", "admin.inviteSafety")).toMatch(/enlace.*15 minutos.*contraseña temporal por correo después de aceptar/);
    expect(readFileSync("api/_lib/memberInvitations.js", "utf8")).toContain("This private link expires in 15 minutes and works once.");
  });
});
