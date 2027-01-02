import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Two custom properties that name each other have no value at all: the browser
// drops both, and everything painted with them falls back to the plain text
// color. That is how error text and the buttons that remove something lose
// their red without any stylesheet error. So every color the theme restates
// has to end in a written value.
const read = (path) => readFileSync(resolve(path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function declarations(css, selector) {
  const found = new Map();
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors.split(",").some((part) => part.trim() === selector)) continue;
    for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) found.set(name, value.trim());
  }
  return found;
}

const THEME = '.sg-app[data-workspace-theme="union-ground"]';
const sheets = ["src/sg-tokens.css", "src/styles.css", "src/fern-theme.css"].map(read);
const root = new Map(sheets.flatMap((css) => [...declarations(css, ":root")]));
const theme = new Map(sheets.flatMap((css) => [...declarations(css, THEME)]));

// A name restated in the theme is read there; any other keeps the value it
// already had on the root, whose own references never see the theme's.
function problem(name, scope, trail = []) {
  if (trail.includes(name)) return [...trail, name].join(" > ");
  const inTheme = scope === theme && theme.has(name);
  const value = inTheme ? theme.get(name) : root.get(name);
  if (value === undefined) return null;
  for (const [, next] of value.matchAll(/var\((--[\w-]+)/g)) {
    const found = problem(next, inTheme ? theme : root, inTheme || scope === root ? [...trail, name] : [name]);
    if (found) return found;
  }
  return null;
}

describe("the theme's colors", () => {
  it("never point at each other in a circle", () => {
    expect(theme.size).toBeGreaterThan(60);
    expect([...root.keys()].map((name) => problem(name, root)).filter(Boolean)).toEqual([]);
    expect([...theme.keys()].map((name) => problem(name, theme)).filter(Boolean)).toEqual([]);
  });

  it("keep the red of errors and of the buttons that remove something", () => {
    expect(root.get("--sg-color-danger")).toBe("#903d26");
    expect(theme.has("--sg-color-danger")).toBe(false);
    expect(theme.get("--sg-light-danger")).toBe("var(--sg-color-danger)");
    expect(theme.get("--destructive")).toBe("var(--sg-light-danger)");
  });
});
