import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

// UB-UG-STAFF-DESK-STAT-CARDS-THREE-TREATMENTS-20261108: Steward and
// Advisor drew sentence-case tiles with a left edge, Coordinator's theme
// restyled the same tile as monospace caps with a top edge, and President
// used the member StatCard with letterspaced caps and no edge. Every staff
// desk now draws its headline numbers with PlaneKpi, and no stylesheet
// restyles that tile under a desk's own screen class.
const root = join(import.meta.dirname, "..");
const STAFF_DESKS = ["StewardView", "VpView"];
// Record #13252: the Coordinator, Advisor and Admin desks draw their headline numbers with
// the staff desk figures part from their period reads.
const FIGURE_DESKS = ["CoordinatorView", "AdvisorView", "AdminView"];

function cssFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(path);
    return entry.name.endsWith(".css") ? [path] : [];
  });
}

// These shared roots apply to every desk. Strip only an exact leading root;
// a desk selector after the root is still part of the scope being checked.
// #12758: the Fern layout root is [data-fern-layout] (Fern and Proxy alike).
const SHARED_ROOT = /^(?:\.sg-app(?:\[data-workspace-theme="fern"\]|\[data-fern-layout\])|\.ugalt(?:\.sg-app(?:\[data-workspace-theme="fern"\]|\[data-fern-layout\])?)?\s+\.ug-legacy)\s+/u;
const TILE_CLASS = /\.pkpi(?![-\w])|\.pkpi(__|--)/u;

function hasDeskScopedTile(selector) {
  const local = selector.trim().replace(SHARED_ROOT, "");
  const compounds = postcss.list.split(local, [" ", "\n", "\t", "\r", ">", "+", "~"]).filter(Boolean);
  const tile = compounds.at(-1) ?? "";
  // A tile's own tone scoping its parts is part of the shared treatment.
  return TILE_CLASS.test(tile) && compounds.slice(0, -1).some((part) => !part.startsWith(".pkpi"));
}

describe("staff desk stat tiles", () => {
  it.each(STAFF_DESKS)("%s draws its headline numbers with the shared PlaneKpi tile", (view) => {
    const source = readFileSync(join(root, "src/views", `${view}.jsx`), "utf8");
    expect(source).toMatch(/<PlaneKpi\b/);
    expect(source).not.toMatch(/<StatCard\b/);
  });

  it.each(FIGURE_DESKS)("%s draws its headline numbers with the staff desk figures part", (view) => {
    const source = readFileSync(join(root, "src/views", `${view}.jsx`), "utf8");
    expect(source).toMatch(/<DeskTrendsFigures\b/);
    expect(source).not.toMatch(/<PlaneKpi\b|<StatCard\b/);
  });

  it.each([
    ['.sg-app[data-workspace-theme="fern"] .pkpi--fern-home', false],
    ['.sg-app[data-workspace-theme="fern"] .pkpi--fern-home :is(.pkpi__label, .pkpi__suffix)', false],
    ['.ugalt.sg-app[data-workspace-theme="fern"] .ug-legacy .pkpi--fern-home', false],
    ['.sg-app[data-fern-layout] .pkpi.pkpi--fern-home', false],
    ['.ugalt.sg-app[data-fern-layout] .ug-legacy .pkpi--fern-home', false],
    ['.sg-app[data-fern-layout] .gq-screen .pkpi', true],
    [".gq-screen>.pkpi--interactive", true],
    ['.sg-app[data-workspace-theme="fern"] .gq-screen .pkpi', true],
    ['.ugalt.sg-app[data-workspace-theme="fern"] .ug-legacy .gq-screen .pkpi__label', true],
  ])("checks the remaining desk scope of %s", (selector, blocked) => {
    expect(hasDeskScopedTile(selector)).toBe(blocked);
  });

  it("no desk screen restyles the shared tile", () => {
    const scoped = [];
    for (const file of cssFiles(join(root, "src"))) {
      const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const match of css.matchAll(/([^{}]+)\{/g)) {
        for (const selector of postcss.list.comma(match[1])) {
          if (hasDeskScopedTile(selector)) scoped.push(`${relative(root, file)}: ${selector}`);
        }
      }
    }
    expect(scoped).toEqual([]);
  });
});
