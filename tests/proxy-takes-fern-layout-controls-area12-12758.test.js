import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Record 12758 (REQ-UG-PROXY-TAKES-FERN-LAYOUTS-THEN-SIGNED-IN-DEFAULT-20261207),
// area 12: when Proxy takes Fern's organization, product hub and Updates
// layouts, its buttons and tabs keep the 10px control corner and the pill
// stays Fern's own shape (standards 2.17: pills only for chips and tags).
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
const LAYOUT = ".sg-app[data-fern-layout] ";

describe("area 12: organization, product hub and Updates keep Proxy's controls", () => {
  const cases = [
    ["src/views/fern-organization.css", ['.oi-shell[data-mi1-surface="organization-intelligence"] .oi-tabs > :is(button, a)']],
    ["src/views/fern-product-hub.css", [".hub2-ph .hub2-ph__assist,", ".fern-alt-chapter .ug-rec-hero .ug-btn"]],
    ["src/alt/fern-activity.css", [".ug-updates-filters .ug-seg button"]],
  ];

  it("gives these buttons and tabs the control corner", () => {
    for (const [path, parts] of cases) {
      const source = css(path);
      const selector = (prefix) => parts.map((part) => prefix + part).join(" ");
      expect(blocks(source, selector(LAYOUT))).toMatch(CONTROL);
      expect(blocks(source, selector(LAYOUT))).not.toMatch(PILL);
    }
  });

  it("makes the Search page's browse-kind chips 48px tall (standards 2.4, tooling ledger 1510)", () => {
    expect(blocks(css("src/views/fern-search.css"), ".search-browse__kind")).toMatch(/min-height:\s*48px/);
  });

  it("keeps the Updates filter chips as pills in both looks", () => {
    const source = css("src/alt/fern-activity.css");
    expect(blocks(source, LAYOUT + ".ug-updates-filters :is(.ug-seg button, .ug-chip)")).toMatch(PILL);
  });
});
