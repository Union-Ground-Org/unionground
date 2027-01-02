import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Record 12758 (REQ-UG-PROXY-TAKES-FERN-LAYOUTS-THEN-SIGNED-IN-DEFAULT-20261207),
// area 13: when Proxy takes Fern's officer, operations and task layouts, its
// controls still meet the standards list: 48px targets (2.4) and the 10px
// control corner for buttons, fields and tabs, pills only for chips and tags
// (2.17). Pill buttons and tabs stay Fern's own shape, keyed on its name.
const css = (path) => readFileSync(`${process.cwd()}/${path}`, "utf8");

function rules(source) {
  const out = [];
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(text))) out.push([match[1].trim().replace(/\s+/g, " "), match[2]]);
  return out;
}

const SHEETS = [
  "src/views/fern-advisor-tools.css",
  "src/views/fern-vp-tools.css",
  "src/views/fern-admin-tools.css",
  "src/views/adminRows.css",
  "src/views/fern-operations-tools.css",
];
const PILL = /border-radius:\s*(var\(--sg-radius-pill\)|999px)/;
const SHAPES_THAT_MAY_BE_PILLS = /chip|badge|track|count|avatar/;

describe("area 13: officer, operations and task tools keep Proxy's controls", () => {
  it("sizes no control under 48px in the layout both looks share", () => {
    for (const path of SHEETS) {
      for (const [selector, body] of rules(css(path))) {
        if (!selector.includes("[data-fern-layout]")) continue;
        expect(body, `${path}: ${selector}`).not.toMatch(/(min-height|min-block-size):\s*(3\d|4[0-7])px/);
      }
    }
  });

  it("leaves pill corners on the shared layout only for chips, badges, counts and tracks", () => {
    for (const path of SHEETS) {
      for (const [selector, body] of rules(css(path))) {
        if (!selector.includes("[data-fern-layout]") || !PILL.test(body)) continue;
        expect(selector, `${path}: ${selector}`).toMatch(SHAPES_THAT_MAY_BE_PILLS);
      }
    }
  });

  it("keeps the Tasks page's switcher, search, top-bar buttons and actions off the pill shape", () => {
    const tasks = rules(css("src/views/fernTaskWorkspace.css"));
    const shared = tasks.filter(([selector]) => selector.startsWith(".tasks-screen[data-fern-work]")
      && /kan-views, \.kan-search|fern-work-actions \.connected-actions__trigger/.test(selector));
    expect(shared.length).toBeGreaterThan(0);
    for (const [, body] of shared) expect(body).not.toMatch(PILL);
  });
});
