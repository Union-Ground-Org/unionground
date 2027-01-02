// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UG-AUDIT-WEB-PAGE-HEADER-STACK-20261207 (#12857), area 1,
// Integrations (U09-94, U09-108). A .screen is at least the window's height
// (min-height: 100dvh). Fern lays the Integrations screen out as a grid with
// auto rows, and a grid shares spare height among its auto rows, so the page
// header grew as the tab beneath it got shorter: 130px on Connections, 250px on
// API keys, 366px of empty green over the one-line Send an SMS tab. jsdom has no
// layout, so the measured fix (130px on every tab at 1440 wide, 124px at 320,
// in the preview) is pinned here by its cause.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const styles = read("../src/styles.css");
const screenRule = () => {
  const match = styles.match(/^\.screen \{([^}]*)\}/m);
  expect(match, ".screen rule").not.toBeNull();
  return match[1];
};

describe("page header stack: Integrations", () => {
  it("lets screen rows take their content's height, so no header stretches into spare height", () => {
    const rule = screenRule();
    expect(rule).toContain("min-height: 100dvh");
    expect(rule).toContain("align-content: start");
  });

  it("keeps the screens that ask for another alignment saying so after the shared rule", () => {
    const screenAt = styles.search(/^\.screen \{/m);
    const loadingAt = styles.search(/^\.loading-screen \{[^}]*align-content: center/m);
    expect(loadingAt).toBeGreaterThan(screenAt);
  });

  it("draws the Integrations title through the one PageHeader pattern", () => {
    const view = read("../src/views/IntegrationsView.jsx");
    expect(view).toContain('import { PageHeader } from "../components/PageHeader.jsx";');
    expect(view).toMatch(/<PageHeader title=\{t\("integrations\.title"\)\} purpose=\{t\("integrations\.sub"\)\} \/>/u);
    expect(view).not.toContain('<header className="phead">');
  });
});
