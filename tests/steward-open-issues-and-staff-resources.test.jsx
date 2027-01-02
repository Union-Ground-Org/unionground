// W2B (steward coherence and President resources): the Steward desk overview
// names the four pages that hold a steward's open work, and the President desk
// lists Union Ground resources. Both only link to pages that already exist and
// print only counts the desk already read.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { StewardOpenIssues } from "../src/components/StewardOpenIssues.jsx";
import { StaffResourcesPanel, STAFF_RESOURCE_KEYS } from "../src/components/StaffResourcesPanel.jsx";
import { StewardView } from "../src/views/StewardView.jsx";
import { VpView } from "../src/views/VpView.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

const inLang = (lang, node) => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);
const linkRows = (name) => within(screen.getByRole("region", { name })).getAllByRole("link");

describe("StewardOpenIssues", () => {
  it("links the four pages that hold open work and counts only the open requests it was given", () => {
    const onOpenPage = vi.fn();
    const onOpenTasks = vi.fn();
    inLang("en", <StewardOpenIssues openRequests={3} onOpenPage={onOpenPage} qaAvailable onOpenTasks={onOpenTasks} />);
    const links = linkRows("Open issues at a glance");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/m/steward/caseload", "/m/steward/requests", "/m/qa-queue", "/m/tasks"]);
    expect(links[1]).toHaveTextContent("Worker requests3 open");
    // No figure the overview did not read: the caseload, Q&A and Tasks rows carry none.
    for (const index of [0, 2, 3]) expect(links[index].querySelector(".staff-links__count")).toBeNull();
    fireEvent.click(links[0]);
    expect(onOpenPage).toHaveBeenCalledWith("/m/steward/caseload", "steward");
    fireEvent.click(links[2]);
    expect(onOpenPage).toHaveBeenLastCalledWith("/m/qa-queue", "qaQueue");
    fireEvent.click(links[3]);
    expect(onOpenTasks).toHaveBeenCalledTimes(1);
    expect(onOpenPage).toHaveBeenCalledTimes(2);
  });

  it("prints no request count while the figure is unknown and leaves out pages the desk does not offer", () => {
    inLang("en", <StewardOpenIssues openRequests={null} onOpenPage={vi.fn()} />);
    const links = linkRows("Open issues at a glance");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/m/steward/caseload", "/m/steward/requests"]);
    expect(screen.queryByText(/open$/)).toBeNull();
  });

  it("keeps a modified click for the browser", () => {
    const onOpenPage = vi.fn();
    inLang("en", <StewardOpenIssues openRequests={1} onOpenPage={onOpenPage} />);
    fireEvent.click(linkRows("Open issues at a glance")[0], { ctrlKey: true });
    expect(onOpenPage).not.toHaveBeenCalled();
  });

  it("reads in Spanish", () => {
    inLang("es", <StewardOpenIssues openRequests={1} onOpenPage={vi.fn()} qaAvailable onOpenTasks={vi.fn()} />);
    const links = linkRows("Asuntos abiertos de un vistazo");
    expect(links.map((link) => link.querySelector(".staff-links__label").textContent)).toEqual(["Tus asuntos", "Solicitudes de trabajadores", "Cola de preguntas", "Trabajo de la campaña"]);
    expect(links[1]).toHaveTextContent("1 abierta");
  });
});

describe("StaffResourcesPanel", () => {
  it("lists only pages that exist, and no longer the closed public union directory", () => {
    const onOpenPage = vi.fn();
    inLang("en", <StaffResourcesPanel onOpenPage={onOpenPage} />);
    const links = linkRows("Union Ground resources");
    expect(links.map((link) => [link.querySelector(".staff-links__label").textContent, link.getAttribute("href")])).toEqual([
      ["Campaign library", "/m/organize/library"],
      ["Site guide", "/m/guide"],
    ]);
    fireEvent.click(links[0]);
    expect(onOpenPage).toHaveBeenCalledWith("/m/organize/library", "hub");
  });

  it("drops the Site guide while the organization has switched it off, and takes a narrower list", () => {
    const off = { switches: { "features.guidance_onboarding.site_guide": false } };
    inLang("en", <StaffResourcesPanel configuration={off} />);
    expect(linkRows("Union Ground resources").map((link) => link.getAttribute("href"))).not.toContain("/m/guide");
    cleanup();
    inLang("en", <StaffResourcesPanel resources={["library"]} />);
    expect(linkRows("Union Ground resources")).toHaveLength(1);
    expect(STAFF_RESOURCE_KEYS).toEqual(["library", "guide"]);
  });

  it("reads in Spanish and never names another organization or the old product name", () => {
    inLang("es", <StaffResourcesPanel />);
    expect(screen.getByRole("heading", { name: "Recursos de Union Ground" })).toBeInTheDocument();
    for (const lang of ["en", "es"]) {
      const copy = Object.entries(catalogue[lang]).filter(([key]) => key.startsWith("staffResources.") || key.startsWith("steward.openIssues")).map(([, value]) => value);
      // #14666 adds the Workplace issues row's hint and open count; the Resources page's row is left out here.
      expect(copy).toHaveLength(12);
      for (const text of copy) expect(text).not.toMatch(/509|Union Base/);
    }
  });
});

describe("the desks that mount them", () => {
  it("leads the Steward overview's Desk pages card with the open issues and the desk's open-request figure", async () => {
    window.history.replaceState({}, "", "/m/steward");
    const kpis = { openRequests: 29, membersCovered: 680, awaitingReply: 8, broadcasts30d: 0 };
    const loadDesk = vi.fn().mockResolvedValue({ kpis, queue: [], caseload: [], threads: [], broadcasts: [], formsInbox: [] });
    const view = render(<WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}>
      <LanguageProvider lang="en">
        <WorkspacePages view="steward" hat="steward" location="/m/steward" navigate={vi.fn()} menu={false}>
          <StewardView data={{ member: { id: "fixture-steward" } }} api={{ loadDesk }} onNotice={vi.fn()} onOpenTasks={vi.fn()} />
        </WorkspacePages>
      </LanguageProvider>
    </WorkspaceThemeContext.Provider>);
    const card = await waitFor(() => {
      const node = view.container.querySelector('[data-home-card="steward-home-pages"]');
      expect(node).not.toBeNull();
      return node;
    });
    const region = await within(card).findByRole("region", { name: "Open issues at a glance" });
    expect(within(region).getByRole("link", { name: /Worker requests/ })).toHaveTextContent("29 open");
  });

  it("ends the President overview's Desk pages card with Union Ground resources", async () => {
    window.history.replaceState({}, "", "/m/vp");
    const api = { loadDesk: vi.fn().mockResolvedValue(structuredClone(fallbackData.advisorDesk)) };
    const view = render(<LanguageProvider lang="en">
      <WorkspacePages view="vp" hat="vp" location={window.location.href} navigate={vi.fn()}>
        <VpView data={{ member: { initials: "TM" }, roles: [] }} api={api} invitationApi={{ load: vi.fn(() => new Promise(() => {})), sendingUnavailable: true }} />
      </WorkspacePages>
    </LanguageProvider>);
    const card = await waitFor(() => {
      const node = view.container.querySelector('[data-home-card="vp-home-pages"]');
      expect(node).not.toBeNull();
      return node;
    });
    const region = await within(card).findByRole("region", { name: "Union Ground resources" });
    expect(within(region).getByRole("link", { name: /Campaign library/ })).toHaveAttribute("href", "/m/organize/library");
  });
});

describe("link card focus ring (record #14646, area 5)", () => {
  it("follows the active theme's ring colour, never a fixed green", () => {
    const css = readFileSync("src/components/staffLinkList.css", "utf8");
    const rule = css.match(/\.staff-links__link:focus-visible\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toMatch(/outline:\s*3px solid var\(--ring\)/);
    expect(css).not.toMatch(/outline:[^;]*--sg-color-green/);
  });
});
