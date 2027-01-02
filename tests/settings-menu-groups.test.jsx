import { readFileSync } from "node:fs";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WorkspaceOverview, WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { choosePage, pageMenuPaths, pageMenuTrigger } from "./helpers/workspacePageMenu.js";

describe("Settings menu groups", () => {
  it.each(["en", "es"])("groups every existing destination in the menu and directory (%s)", (lang) => {
    window.history.replaceState({}, "", "/m/settings");
    const navigate = vi.fn();
    render(<LanguageProvider lang={lang}><WorkspacePages view="settings" location="/m/settings" navigate={navigate}>
      <WorkspaceOverview />
    </WorkspacePages></LanguageProvider>);
    const menu = document.querySelector(".workspace-page-menu__trigger");
    const panel = document.getElementById(menu.getAttribute("aria-controls"));
    const groups = within(panel).getAllByRole("group", { hidden: true });
    expect(groups).toHaveLength(4);
    expect(groups.map((group) => [...group.querySelectorAll("a")].map((link) => link.getAttribute("href")))).toEqual([
      ["profile", "security", "sessions", "privacy", "requests"], ["notifications", "messages"],
      ["language", "appearance", "shortcuts"], ["calendar"],
    ].map((group) => group.map((key) => `/m/settings/${key}`)));
    for (const group of groups) expect(document.getElementById(group.getAttribute("aria-labelledby")).textContent).not.toContain("settings.");
    for (const detail of document.querySelectorAll("details")) detail.open = true;
    expect(document.querySelectorAll(".workspace-directory a")).toHaveLength(11);
    choosePage(menu, "/m/settings/sessions");
    expect(navigate).toHaveBeenCalledWith("settings", "/m/settings/sessions", null, { replace: false });
  });

  // #6634: where the Requests panel is not drawn (fixture demo, SAMPLE, a
  // restricted session) the page is not offered.
  it("drops Requests from the menu and directory when its panel is not drawn", () => {
    render(<LanguageProvider lang="en"><WorkspacePages view="settings" location="/m/settings" navigate={vi.fn()} hiddenPageKeys={["settings-requests"]}>
      <WorkspaceOverview />
    </WorkspacePages></LanguageProvider>);
    const options = pageMenuPaths(pageMenuTrigger());
    expect(options).not.toContain("/m/settings/requests");
    expect(options).toContain("/m/settings/privacy");
    expect([...document.querySelectorAll(".workspace-directory a")].map((link) => link.getAttribute("href"))).not.toContain("/m/settings/requests");
  });

  // #12804 (U08-73, U08-76, U08-79, U08-80): the shared SAMPLE persona account
  // draws no security or sessions card, so those pages were empty. They are
  // not offered there, and their address falls back to the Settings overview.
  it("drops Security and Signed-in devices where their cards are not drawn, and sends their address to the overview", () => {
    window.history.replaceState({}, "", "/m/settings/security");
    const navigate = vi.fn();
    render(<LanguageProvider lang="en"><WorkspacePages view="settings" location="/m/settings/security" navigate={navigate} hiddenPageKeys={["settings-security", "settings-sessions"]}>
      <WorkspaceOverview />
    </WorkspacePages></LanguageProvider>);
    expect(navigate).toHaveBeenCalledWith("settings", "/m/settings", null, { replace: true });
    const options = pageMenuPaths(pageMenuTrigger());
    expect(options).not.toContain("/m/settings/security");
    expect(options).not.toContain("/m/settings/sessions");
    expect(options).toContain("/m/settings/profile");
    window.history.replaceState({}, "", "/m/settings");
  });

  it("hides Security for the fixture demo and the shared SAMPLE persona, and Signed-in devices for the persona only", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    expect(app).toContain("...(fixtureDemo || sharedPersonaSession ? SETTINGS_SECURITY_HIDDEN : []),");
    expect(app).toContain("...(sharedPersonaSession && !fixtureDemo ? SETTINGS_SESSIONS_HIDDEN : []),");
    // The cards' own conditions, which the two lines above mirror.
    expect(app).toContain("authClient={fixtureDemo ? null : sessionAccountClient}");
    expect(app).toContain("onLoadSessions={fixtureDemo || sharedPersonaSession ? null : loadSessions}");
    const settings = readFileSync("src/views/SettingsView.jsx", "utf8");
    expect(settings).toContain("const securityCard = authClient && !sharedAccount ? (");
    expect(settings).toContain("const sessionsCard = onLoadSessions || sessionDemo ? (");
  });
});
