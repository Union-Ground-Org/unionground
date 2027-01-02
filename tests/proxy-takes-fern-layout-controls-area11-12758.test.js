import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Record 12758 (REQ-UG-PROXY-TAKES-FERN-LAYOUTS-THEN-SIGNED-IN-DEFAULT-20261207),
// area 11: when Proxy takes Fern's help, rights and search layouts, its
// controls still meet the standards list: 48px targets (2.4) and 10px corners
// for buttons and tabs, pills only for chips and tags (2.17). Pill buttons and
// tabs stay Fern's own shape, keyed on the Fern theme name.
const css = (path) => readFileSync(`${process.cwd()}/${path}`, "utf8");

function blocks(source, selector) {
  const out = [];
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(text))) {
    if (match[1].trim().replace(/\s+/g, " ") === selector) out.push(match[2]);
  }
  return out.join("\n");
}

const PILL = /border-radius:\s*var\(--sg-radius-pill\)/;
const CONTROL = /border-radius:\s*var\(--sg-corner-control\)/;

describe("area 11: help, rights and search keep Proxy's controls", () => {
  const help = css("src/views/fern-help-workspaces.css");
  const search = css("src/views/fern-search.css");
  const rights = css("src/views/fern-rights.css");

  const cases = [
    [help, '[data-mi1-surface="member-support"] .member-support-tabs > :is(button, a)', ".sg-app[data-fern-layout] "],
    [search, ".fern-search .search-ask", ".sg-app[data-fern-layout] "],
  ];

  it("gives the Member support tabs and Search's Ask button the control corner", () => {
    for (const [source, selector, layout] of cases) {
      const shared = blocks(source, layout + selector);
      expect(shared).toMatch(CONTROL);
      expect(shared).not.toMatch(PILL);
    }
  });

  it("gives the Rights buttons the control corner", () => {
    const buttons = ".fern-rights .fern-rights__action, .fern-rights__hero :is(.learn-say__copy, .learn-request-btn, .ug-btn)";
    expect(blocks(rights, buttons)).toMatch(CONTROL);
    expect(blocks(rights, buttons)).not.toMatch(PILL);
  });

  it("makes the Rights guide search 48px tall", () => {
    expect(blocks(rights, ".fern-rights__guides .learn-search input")).toMatch(/min-height:\s*48px/);
  });
});
