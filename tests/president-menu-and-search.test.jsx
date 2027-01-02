// UX-UG-PRESIDENT-MENU-ROWS-SEARCH-WORDS-AND-OTHER-CHAPTERS-20261224:
// notices, officer roles and the chapter budget had no row in the President's
// menu, search answered "No results" for them, and contact with other chapters
// was spread over five pages with no way from one to the others.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, preloadSignedInShell } from "../src/App.jsx";
import { railIconName } from "../src/components/RailIcons.jsx";
import { keepKeyboardShortcutsOn } from "./helpers/keyboardShortcuts.js";
import "../src/components/ChapterBudgetPanel.jsx";
import { unionNetworkCopy } from "../src/features/unionCatalog/unionNetworkCopy.js";
import { ChapterAccessPanel } from "../src/features/chapterAccess/ChapterAccessPanel.jsx";
import { ChapterBudgetPanel } from "../src/components/ChapterBudgetPanel.jsx";
import { PresidentOtherChapters } from "../src/components/PresidentOtherChapters.jsx";
import { RecordPartFocus } from "../src/components/RecordPartFocus.jsx";
import { primeDemoData } from "../src/data/demoData.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { commandMatches } from "../src/lib/commandPalette.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { visibleOrganizationWorkspaceLinks } from "../src/lib/organizationWorkspaceAccess.js";
import { staffRailGroups, staffTabPagesFor, STAFF_ROLE_NAVIGATION, STAFF_SEARCH_PAGES } from "../src/lib/staffNavigation.js";
import { isCurrentRailRow } from "../src/lib/workspacePages.js";

keepKeyboardShortcutsOn();
await preloadSignedInShell();

const scope = { hat: "vp", organizationRoles: ["vp"], roles: ["vp"] };
const rows = visibleOrganizationWorkspaceLinks(STAFF_ROLE_NAVIGATION.vp, scope, "vp");
const commands = [...rows, ...staffTabPagesFor(rows), ...STAFF_SEARCH_PAGES.vp];

afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });

describe("the President's menu", () => {
  it("keeps its four groups and adds the rows inside them", () => {
    const groups = Object.fromEntries(staffRailGroups("vp", rows).map((group) => [group.key, group.items.map((item) => item.key)]));
    expect(Object.keys(groups).slice(0, 4)).toEqual(["overview", "people", "chapter-life", "run-chapter"]);
    expect(groups.people).toContain("record-roles");
    expect(groups["run-chapter"]).toEqual(expect.arrayContaining(["chapter-notices", "record-budget", "vp-other-chapters", "vp-handshake-documents"]));
    expect(rows.find((item) => item.key === "record-budget").path).toBe("/m/organize/record?part=budget");
    expect(rows.find((item) => item.key === "record-roles").path).toBe("/m/organize/record?part=roles");
  });

  it("offers the notices row to a President and never the new rows to another desk", () => {
    expect(rows.some((item) => item.key === "chapter-notices")).toBe(true);
    for (const hat of ["steward", "coordinator", "advisor", "admin"]) {
      const other = visibleOrganizationWorkspaceLinks(STAFF_ROLE_NAVIGATION[hat], { ...scope, hat }, hat).map((item) => item.key);
      for (const key of ["record-roles", "record-budget", "vp-other-chapters", "chapter-notices"]) expect(other, hat).not.toContain(key);
    }
  });

  it("draws a different icon on every row, the notices row included", () => {
    const icons = commands.map((item) => railIconName(item.iconKey ?? item.key));
    expect(icons).not.toContain(null);
    expect(new Set(icons).size).toBe(icons.length);
  });

  it("marks no part of The record as a second current page", () => {
    for (const key of ["record-roles", "record-budget"]) {
      expect(isCurrentRailRow(rows.find((item) => item.key === key), "hub", "", "/m/organize/record")).toBe(false);
    }
  });
});

describe("the President's search words", () => {
  it.each([
    ["budget", "record-budget"], ["presupuesto", "record-budget"],
    ["committee", "record-roles"], ["comite", "record-roles"], ["roles", "record-roles"],
    ["secretary", "record-roles"], ["secretaria", "record-roles"],
    ["minutes", "vp-search-record"], ["actas", "vp-search-record"],
    ["notice", "chapter-notices"], ["aviso", "chapter-notices"],
    ["library", "vp-search-library"], ["biblioteca", "vp-search-library"],
    ["pulse", "vp-search-pulse"], ["pulso", "vp-search-pulse"],
  ])("finds %s", (query, key) => {
    const found = commands.filter((item) => commandMatches({ label: t("en", item.labelKey), keywords: item.keywords }, query)).map((item) => item.key);
    expect(found).toContain(key);
  });

  it("names every new entry in both languages", () => {
    for (const item of commands) for (const lang of ["en", "es"]) expect(t(lang, item.labelKey), `${lang} ${item.key}`).not.toBe(item.labelKey);
  });
});

describe("search in the app", () => {
  beforeEach(() => { window.scrollTo = vi.fn(); global.fetch = vi.fn().mockRejectedValue(new Error("offline test")); });
  afterEach(() => primeDemoData(fallbackData));
  it("leads a President from the word budget to the budget on The record", async () => {
    primeDemoData({ ...fallbackData, roles: ["vp"], member: { ...fallbackData.member, organizationId: "org-1", membershipStatus: "active", organizationRoles: ["vp"] } });
    window.history.replaceState({}, "", "/m/vp");
    render(<App />);
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.change(await screen.findByRole("combobox", { name: "Search commands" }), { target: { value: "budget" } });
    fireEvent.click(await screen.findByRole("option", { name: "Campaign budgets" }));
    await waitFor(() => expect(window.location.pathname + window.location.search).toContain("/m/organize/record?part=budget"));
  }, 60000);
});

describe("the Other chapters signpost", () => {
  it.each(["en", "es"])("leads to the five places and says what each is for (%s)", (lang) => {
    const open = vi.fn();
    render(<LanguageProvider lang={lang}><PresidentOtherChapters onOpenPage={open} /></LanguageProvider>);
    expect(screen.getByRole("heading", { name: t(lang, "staffnav.otherChapters") })).toBeVisible();
    const links = screen.getAllByRole("link");
    expect(links.map((link) => new URL(link.href).pathname)).toEqual(["/m/messages", "/m/vp/handshake-documents", "/m/organize/partners", "/m/organize/connections", "/m/coordination/network"]);
    // Each place carries the name its own page or tab carries.
    expect(links.map((link) => link.querySelector(".staff-links__label").textContent)).toEqual([t(lang, "nav.inbox"),
      t(lang, "admin.chapterLifecycle.documentsTitle"), t(lang, "hub.tab.partners"), t(lang, "vp.otherChapters.connectionsName"), t(lang, "nav.coordination")]);
    for (const key of ["messages", "documents", "partners", "connections", "network"]) {
      expect(t(lang, `vp.otherChapters.${key}`)).not.toBe(`vp.otherChapters.${key}`);
      expect(screen.getByText(t(lang, `vp.otherChapters.${key}`))).toBeVisible();
    }
    fireEvent.click(links[2]);
    expect(open).toHaveBeenCalledWith("/m/organize/partners", "hub");
  });
});

describe("The record opened at one part", () => {
  const Page = ({ part, ready, request }) => <LanguageProvider lang="en">
    <RecordPartFocus part={part} request={request} />
    <h2 tabIndex="-1">Minutes</h2>
    {ready && <section aria-label={t("en", "budget.title")}><h2>Campaign budgets</h2></section>}
  </LanguageProvider>;

  it("waits for the part to load, brings it into view and focuses its heading", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const view = render(<Page part="budget" ready={false} />);
    expect(scroll).not.toHaveBeenCalled();
    view.rerender(<Page part="budget" ready />);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Campaign budgets" })).toHaveFocus());
    expect(scroll).toHaveBeenCalled();
    // The reader's own movement ends it.
    fireEvent.wheel(window);
    scroll.mockClear();
    await act(async () => { document.body.append(document.createElement("i")); });
    expect(scroll).not.toHaveBeenCalled();
  });

  // The two real panels, each still loading: the menu row's part is found by
  // the name the panel gives itself, in the reader's language.
  it.each([["en", "roles", "access.title"], ["en", "budget", "budget.title"], ["es", "roles", "access.title"], ["es", "budget", "budget.title"]])(
    "finds the real panel (%s, %s)", async (lang, part, titleKey) => {
      Element.prototype.scrollIntoView = vi.fn();
      const client = { rpc: vi.fn(() => new Promise(() => {})), from: vi.fn() };
      render(<LanguageProvider lang={lang}>
        <RecordPartFocus part={part} />
        <ChapterAccessPanel client={client} chapterId="ch" />
        <ChapterBudgetPanel client={client} canAuthor scope={{ organizationId: "org", chapterId: "ch" }} />
      </LanguageProvider>);
      await waitFor(() => expect(document.activeElement).toHaveTextContent(t(lang, titleKey)));
      expect(document.activeElement.tagName).toMatch(/^H[23]$/);
    });

  it("comes back on a second press of the same row", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const view = render(<Page part="budget" ready request={1} />);
    const heading = screen.getByRole("heading", { name: "Campaign budgets" });
    await waitFor(() => expect(heading).toHaveFocus());
    act(() => screen.getByRole("heading", { name: "Minutes" }).focus());
    Element.prototype.scrollIntoView.mockClear();
    view.rerender(<Page part="budget" ready request={2} />);
    await waitFor(() => expect(heading).toHaveFocus());
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("lets a reader go whose focus leaves the heading without a key or a touch", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    render(<Page part="budget" ready />);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Campaign budgets" })).toHaveFocus());
    act(() => screen.getByRole("heading", { name: "Minutes" }).focus());
    Element.prototype.scrollIntoView.mockClear();
    await act(async () => { document.body.append(document.createElement("i")); });
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Minutes" })).toHaveFocus();
  });

  it("takes focus after the page has given it to its own title", async () => {
    // WorkspacePages focuses the page title in a parent effect, after this one.
    const Title = ({ children }) => { useEffect(() => { document.querySelector("h2").focus(); }, []); return children; };
    render(<Title><Page part="budget" ready /></Title>);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Campaign budgets" })).toHaveFocus());
  });

  it("does nothing without a part, and nothing for a part this reader is not shown", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    render(<><Page part={null} ready /><LanguageProvider lang="en"><RecordPartFocus part="roles" /></LanguageProvider></>);
    await act(async () => { document.body.append(document.createElement("i")); });
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect(document.body).toHaveFocus();
  });
});
