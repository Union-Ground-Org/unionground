import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DesktopRail } from "../src/components/DesktopRail.jsx";
import { useFernStaffHome } from "../src/components/PlaneHeader.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { IDENTITY_WORKSPACE_THEME, usesFernLayout, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";

// #12758 (REQ-UG-PROXY-TAKES-FERN-LAYOUTS-THEN-SIGNED-IN-DEFAULT-20261207),
// area 1: Proxy takes Fern's shell (top bar, phone tabs) and each role's Home
// layout, and keeps its own green rail; Fern's palette stays keyed on its name.
const source = (path) => readFileSync(`${process.cwd()}/${path}`, "utf8");

afterEach(cleanup);

describe("Proxy takes Fern's shell and Home layouts", () => {
  it("gives the one theme of this edition the workspace layout, and nothing else", () => {
    expect(usesFernLayout(IDENTITY_WORKSPACE_THEME)).toBe(true);
    for (const theme of ["fern", null, undefined]) expect(usesFernLayout(theme)).toBe(false);
  });

  it("opens the staff overview Home in the theme", () => {
    function Probe() { return <output>{useFernStaffHome() ? "fern-home" : "plain"}</output>; }
    for (const [theme, expected] of [[IDENTITY_WORKSPACE_THEME, "fern-home"], [null, "plain"]]) {
      const view = render(<WorkspaceThemeContext.Provider value={theme}><Probe /></WorkspaceThemeContext.Provider>);
      expect(screen.getByRole("status")).toHaveTextContent(expected);
      view.unmount();
    }
  });

  it("leaves Search to the top bar on Proxy's rail and keeps Proxy's own mark", () => {
    const { container } = render(<LanguageProvider lang="en">
      <DesktopRail active="home" activeHat="member" demo={false} memberId="member-a" onAsk={() => {}} onNavigate={() => {}} renderMode="desktop" workspaceTheme={IDENTITY_WORKSPACE_THEME} />
    </LanguageProvider>);
    const rail = container.querySelector(".desktop-rail");
    expect(rail).toHaveAttribute("data-workspace-theme", IDENTITY_WORKSPACE_THEME);
    expect(container.querySelector(".desktop-rail__palette")).toBeNull();
    expect(container.querySelector(".desktop-rail__items--foot")).toBeNull();
  });

  it("switches the shell, phone tabs and each Home on the layout, and the top bar opens the notices", () => {
    const app = source("src/App.jsx");
    expect(app).toContain("const fernLayout = usesFernLayout(renderedWorkspaceTheme);");
    expect(app).toContain('data-fern-layout={fernLayout ? "" : undefined}');
    expect(app).toContain("const fernPhoneTabs = fernLayout && !altShell");
    expect(app).toContain("{fernLayout && railShell && <FernTopBar");
    expect(app).toContain('<TodayView {...shared} campaign={workerCampaign} onOpenCampaign={() => navigate("organize", demo ? "/m/organize?demo=1" : "/m/organize")} fern={fernLayout && activeHat === "member"}');
    expect(app).toContain('<AltNowPage {...shared} fern={fernLayout && activeHat === "member"}');
    expect(app).toMatch(/<FernTopBar [^\n]*user=\{fernChromeUser\}[^\n]*\n\s*onNotifications=\{\(\) => setNotificationsOpen\(true\)\}/);
  });

  it("keys the staff Home sheet on the layout and gives Proxy the theme's card corner", () => {
    const staffHome = source("src/components/fernStaffHome.css");
    expect(staffHome).not.toContain('data-workspace-theme="fern"');
    expect(staffHome).toContain(".sg-app[data-fern-layout] .pkpi.pkpi--fern-home");
    const shell = source("src/fern-theme.css");
    expect(shell).toMatch(/\.sg-app\[data-workspace-theme="union-ground"\] \{\s*--fern-shell-gap: 14px;\s*--fern-panel-corner: var\(--sg-radius-card\);\s*--fern-primary: var\(--sg-light-brand\);\s*--fern-primary-hover: var\(--sg-light-brand-deep\);/);
    expect(shell).toContain(".sg-app[data-fern-layout] :is(.fern-topbar, .fern-phone-tabs) :focus-visible");
    // This edition has one theme, with its own rail: no rule is kept for another theme's name.
    expect(shell).not.toContain('data-workspace-theme="fern"');
    expect(shell).not.toContain(".desktop-rail[data-fern-layout]");
  });

  // In Proxy cards take the
  // light card line and controls keep the strong line.
  it("maps the Home cards to the light line and the card buttons to the strong line in Proxy", () => {
    const memberHome = source("src/features/memberHome/fernHome.css");
    // Kept as two selectors: an :is() holding the team-card branch would outweigh
    // the button rule below and paint the card buttons with the light line.
    expect(memberHome).toMatch(/\.sg-app\[data-workspace-theme="union-ground"\] \.fern-home-card,\n[^{]*\{\s*border: 1px solid var\(--sg-light-line\);/);
    expect(memberHome).toMatch(/\.sg-app\[data-workspace-theme="union-ground"\] button\.fern-home-stat \{\s*border-color: var\(--sg-light-line-strong\);/);
    const staffHome = source("src/components/fernStaffHome.css");
    expect(staffHome).toMatch(/\.pkpi\.pkpi--fern-home,[^{]*\{[^}]*border: 1px solid var\(--sg-light-line\);/);
    expect(staffHome).toMatch(/\.pkpi--fern-home\.pkpi--interactive,[^{]*\{\s*border-color: var\(--sg-light-line-strong\);/);
  });
});
