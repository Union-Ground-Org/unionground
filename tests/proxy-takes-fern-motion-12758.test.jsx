import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FernHeadingText } from "../src/components/FernChrome.jsx";
import { IdentityThemeScope } from "../src/components/IdentityThemeScope.jsx";
import { motionSetShown } from "../src/lib/routeVisit.js";
import { FernLayoutContext, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";

// Record 12758 (REQ-UG-PROXY-TAKES-FERN-LAYOUTS-THEN-SIGNED-IN-DEFAULT-20261207),
// area 14: Proxy takes Fern's motion with its layouts. The motion set keys on the layout flag, not Fern's name; no timing
// or motion is added, and Reduce Motion still stops it.
const source = (path) => readFileSync(`${process.cwd()}/${path}`, "utf8");

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("Proxy takes Fern's motion with its layouts", () => {
  it("keys every motion set selector on the layout flag in the classic shell", () => {
    const sheet = source("src/lib/viewMotion.css");
    expect(sheet).not.toContain('[data-workspace-theme="fern"]');
    expect(sheet).toContain(".sg-app[data-fern-layout]:not(.ugalt) :is(#main-content, [data-sg-motion-scope]) [data-sg-card]");
    expect(source("src/lib/useViewMotion.js")).toContain('.sg-app[data-fern-layout]:not(.ugalt)');
  });

  it("shows the motion set wherever the classic shell draws the layout, in either look", () => {
    for (const theme of ["union-ground"]) {
      document.body.innerHTML = `<div class="sg-app" data-workspace-theme="${theme}" data-fern-layout><main id="main-content"></main></div>`;
      expect(motionSetShown(), theme).toBe(true);
    }
    document.body.innerHTML = '<div class="sg-app" data-workspace-theme="union-ground"><main id="main-content"></main></div>';
    expect(motionSetShown()).toBe(false);
    document.body.innerHTML = '<div class="sg-app ugalt" data-workspace-theme="union-ground" data-fern-layout><main id="main-content"></main></div>';
    expect(motionSetShown()).toBe(false);
  });

  it("gives Proxy's signed-in headings the entrance and leaves signed-out headings plain", () => {
    render(<WorkspaceThemeContext.Provider value="union-ground"><FernLayoutContext.Provider value>
      <h1 aria-label="Voting"><FernHeadingText>Voting</FernHeadingText></h1>
    </FernLayoutContext.Provider></WorkspaceThemeContext.Provider>);
    expect(screen.getByRole("heading", { name: "Voting" }).querySelector(".fern-heading-text")).not.toBeNull();
    cleanup();
    render(<IdentityThemeScope><h1><FernHeadingText>Privacy</FernHeadingText></h1></IdentityThemeScope>);
    expect(screen.getByRole("heading", { name: "Privacy" }).querySelector(".fern-heading-text")).toBeNull();
  });

  it("turns the view entrance on, and counts the alternate shell's page figures in, on the layout flag", () => {
    const app = source("src/App.jsx");
    expect(app).toContain('<AltPageKpis fern={fernLayout} view="events"');
    expect(app).not.toContain("<AltPageKpis fern={fern} ");
    expect(app).toContain("<ViewMotion enabled={fernLayout && !altShell}");
  });
});
