import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import AltUpdatesPage, { UPDATES_PAGE, filterUpdates } from "../src/alt/AltUpdatesPage.jsx";
import { memberPageTitle } from "../src/alt/nav.js";
import { altShellCatalogue } from "../src/lib/i18n/altShell.js";
import { appViewForPath } from "../src/lib/appRoutes.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { t } from "../src/lib/i18n.js";
import { primeDemoHat } from "./helpers/demoHat.js";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";

// REQ-UG-ALT-PORT-MEMBER-PAGES-20261030: the prototype's All updates
// page (pages/updates.js) on the member's own record.

const NOW = new Date("2026-10-30T16:00:00Z");
const ago = (days) => new Date(NOW.getTime() - days * 86_400_000);
const record = (type, id, days, extra = {}) => ({ type, id, title: `${type} ${id}`, sub: `${type} sub`, at: ago(days), source: {}, ...extra });

const realMatchMedia = window.matchMedia;
beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.scrollTo = vi.fn();
  global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
  window.matchMedia = vi.fn((query) => ({ matches: !query.includes("prefers-color-scheme: dark") && !query.includes("reduced-motion"), media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }));
});
afterEach(() => {
  cleanup();
  window.matchMedia = realMatchMedia;
  window.localStorage.clear();
  window.history.replaceState({}, "", "/");
});

describe("filterUpdates", () => {
  const items = [
    record("update", "a", 2, { source: { body: "Overtime rules changed" } }),
    record("event", "b", -5, { source: { summary: "Hall B" } }),
    record("vote", "c", 60, { source: { action: "Ratify the contract" } }),
    record("case", "d", 200, { sub: "Step 1 meeting held", source: { reference: "GR-7" } }),
  ];
  it("keeps the range back from today with no upper bound, as the prototype does", () => {
    expect(filterUpdates(items, { range: "30" }, NOW).map((item) => item.id)).toEqual(["a", "b"]);
    expect(filterUpdates(items, { range: "90" }, NOW).map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(filterUpdates(items, { range: "all" }, NOW)).toHaveLength(4);
    expect(filterUpdates(items, {}, NOW)).toHaveLength(3);
  });
  it("narrows by type and by every search word across title, who and body", () => {
    expect(filterUpdates(items, { range: "all", type: "vote" }, NOW).map((item) => item.id)).toEqual(["c"]);
    expect(filterUpdates(items, { range: "all", q: "overtime RULES" }, NOW).map((item) => item.id)).toEqual(["a"]);
    expect(filterUpdates(items, { range: "all", q: "hall" }, NOW).map((item) => item.id)).toEqual(["b"]);
    expect(filterUpdates(items, { range: "all", q: "ratify" }, NOW).map((item) => item.id)).toEqual(["c"]);
    expect(filterUpdates(items, { range: "all", q: "gr-7 step" }, NOW).map((item) => item.id)).toEqual(["d"]);
    expect(filterUpdates(items, { range: "all", q: "overtime hall" }, NOW)).toEqual([]);
  });
});

describe("AltUpdatesPage", () => {
  it("searches, says when nothing matches and pages the grid with Show more", () => {
    const items = Array.from({ length: UPDATES_PAGE + 3 }, (_, index) => record("update", `u${index}`, index % 20));
    render(<LanguageProvider lang="es"><AltUpdatesPage items={items} now={NOW} /></LanguageProvider>);
    expect(screen.getByRole("heading", { level: 1 })).toHaveAccessibleName("Todas las novedades");
    expect(screen.getByText("Ahora")).toBeInTheDocument();
    expect(document.querySelectorAll(".ug-alt-updates .ug-ev")).toHaveLength(UPDATES_PAGE);
    fireEvent.click(screen.getByRole("button", { name: "Mostrar más" }));
    expect(document.querySelectorAll(".ug-alt-updates .ug-ev")).toHaveLength(UPDATES_PAGE + 3);
    expect(screen.queryByRole("button", { name: "Mostrar más" })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar novedades" }), { target: { value: "nothing like this" } });
    expect(screen.getByText(altShellCatalogue.es["altShell.updatesNone"])).toBeInTheDocument();
    expect(document.querySelector(".ug-alt-updates-count")).toHaveTextContent("");
  });
  it("renders with no records and no handlers", () => {
    render(<LanguageProvider lang="en"><AltUpdatesPage /></LanguageProvider>);
    expect(screen.getByText(altShellCatalogue.en["altShell.updatesNone"])).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "12 months" }));
    expect(screen.getByRole("button", { name: "12 months" })).toHaveAttribute("aria-pressed", "true");
  });
  it("carries every string in English and Spanish", () => {
    const keys = Object.keys(altShellCatalogue.en).filter((key) => key.startsWith("altShell.updates") || key === "altShell.pageLede_updates" || key === "altShell.showMore");
    expect(keys.length).toBeGreaterThan(15);
    for (const key of keys) expect(altShellCatalogue.es[key], key).toBeTruthy();
  });

  it("draws the prototype's hero, counted type chips and cards that open the record", () => {
    const onOpenItem = vi.fn();
    const onOpenHome = vi.fn();
    const items = [record("update", "a", 1, { source: { body: "Body text" } }), record("event", "b", -3), record("vote", "c", 10), record("issue", "d", 400)];
    render(<LanguageProvider lang="en"><AltUpdatesPage items={items} onOpenItem={onOpenItem} onOpenHome={onOpenHome} now={NOW} /></LanguageProvider>);
    expect(screen.getByRole("heading", { level: 1 })).toHaveAccessibleName("All updates");
    fireEvent.click(screen.getByRole("link", { name: "Now" }));
    expect(onOpenHome).toHaveBeenCalled();
    const chips = within(screen.getByRole("group", { name: altShellCatalogue.en["altShell.updatesType"] }));
    expect(chips.getByRole("button", { name: /^All/ })).toHaveTextContent("3");
    expect(chips.getByRole("button", { name: /^Issue notes/ })).toHaveTextContent("0");
    expect(screen.getByText("Showing 3 of 3")).toBeInTheDocument();
    // Newest first; the coming event says when it starts.
    const cards = document.querySelectorAll(".ug-alt-updates .ug-ev");
    expect([...cards].map((card) => card.querySelector("h3").textContent)).toEqual(["event b", "update a", "vote c"]);
    expect(cards[0]).toHaveTextContent(altShellCatalogue.en["altShell.updatesWhen_eventNext"]);
    expect(cards[1]).toHaveTextContent("Body text");
    fireEvent.click(cards[1]);
    expect(onOpenItem).toHaveBeenCalledWith(items[0]);
    fireEvent.click(chips.getByRole("button", { name: /^Votes/ }));
    expect(chips.getByRole("button", { name: /^Votes/ })).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelectorAll(".ug-alt-updates .ug-ev")).toHaveLength(1);
    fireEvent.click(chips.getByRole("button", { name: /^All/ }));
    expect(document.querySelectorAll(".ug-alt-updates .ug-ev")).toHaveLength(3);
    fireEvent.click(within(screen.getByRole("group", { name: "Time range" })).getByRole("button", { name: "All" }));
    expect(document.querySelectorAll(".ug-alt-updates .ug-ev")).toHaveLength(4);
    expect(document.querySelector(".ug-alt-updates")).toHaveTextContent("issue sub");
  });
});

describe("the All updates address", () => {
  it("is a member route and a member page title under the alternate shell", () => {
    expect(appViewForPath("/m/updates")).toBe("updates");
    expect(memberPageTitle((key, vars) => t("en", key, vars), "updates")).toBe("All updates");
  });
  it.each([
    ["en", "All updates"],
    ["es", "Todas las novedades"],
  ])("uses the same name in the rail, heading and browser tab in %s", async (lang, name) => {
    primeDemoHat("member");
    window.localStorage.setItem("sg-lang", lang);
    window.history.replaceState({}, "", "/m/updates?demo=1&shell=alt");
    render(<App />);
    const heading = await waitFor(() => {
      const pageHeading = document.querySelector(".ug-alt-updates-hero h1");
      expect(pageHeading).not.toBeNull();
      return pageHeading;
    }, { timeout: runnerTimeout(20_000) });
    expect(heading.closest(".ug-alt-page")).not.toBeNull();
    expect(document.querySelectorAll("h1")).toHaveLength(1);
    const railLink = screen.getAllByRole("link", { name }).find((link) => link.pathname === "/m/updates" && link.getAttribute("aria-current") === "page");
    expect(railLink).toBeDefined();
    expect(heading).toHaveAccessibleName(name);
    await waitFor(() => expect(document.title.startsWith(`${name} · `)).toBe(true));
  }, 30_000);
});
