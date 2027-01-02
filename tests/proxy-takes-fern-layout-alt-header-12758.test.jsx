import { readFileSync } from "node:fs";
import { cleanup, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AltShell from "../src/alt/AltShell.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// Record 12758 (REQ-UG-PROXY-TAKES-FERN-LAYOUTS-THEN-SIGNED-IN-DEFAULT-20261207),
// area 1b: the alternate shell's wide header is Fern's top bar in Fern and in
// Proxy: the top bar carries Search,
// the bell and the account, and the side panel carries no bell or profile.
const source = (path) => readFileSync(`${process.cwd()}/${path}`, "utf8");
const realMatchMedia = window.matchMedia;

function wideScreen(matches) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }));
}

function shell(fern) {
  return render(<LanguageProvider lang="en">
    <AltShell fern={fern} active="today" onNavigate={vi.fn()} onSearch={vi.fn()} onNotifications={vi.fn()}
      user={{ initials: "DS", name: "Dana", onProfile: vi.fn() }}>
      <p>page</p>
    </AltShell>
  </LanguageProvider>);
}

afterEach(() => {
  cleanup();
  window.matchMedia = realMatchMedia;
});

describe("the alternate shell's header takes Fern's top bar in both looks", () => {
  it("hands the alternate shell the layout flag, not the Fern theme name", () => {
    expect(source("src/App.jsx")).toMatch(/<AltShell\s+fern=\{fernLayout\}/);
  });

  it("draws the top bar at desktop width and leaves the bell and profile off the side panel", () => {
    wideScreen(true);
    shell(true);
    const header = document.getElementById("ug-hdr");
    expect(header.querySelector(".fern-topbar")).not.toBeNull();
    const side = within(document.getElementById("ug-side"));
    expect(side.queryByText("Dana")).toBeNull();
    expect(document.querySelector("#ug-side .ug-side-bell")).toBeNull();
  });

  it("keeps the alternate shell's own header and side panel bell without the layout", () => {
    wideScreen(true);
    shell(false);
    expect(document.querySelector("#ug-hdr .fern-topbar")).toBeNull();
    expect(document.querySelector("#ug-side .ug-side-bell")).not.toBeNull();
  });

  it("shows the header on the layout flag at desktop width, and places Proxy's top bar level with its side panel", () => {
    const css = source("src/fern-theme.css");
    expect(css).toMatch(/\.sg-app\.ugalt\[data-fern-layout\] \.ug-hdr \{\s*display: block;\s*position: relative;\s*padding: 0;\s*pointer-events: auto;/);
    expect(css).not.toContain('.sg-app.ugalt[data-workspace-theme="fern"] .ug-hdr {');
    expect(css).toMatch(/\.sg-app\.ugalt\[data-workspace-theme="union-ground"\] \.fern-topbar \{\s*margin: 14px 14px var\(--fern-shell-gap\) 0;/);
  });
});
