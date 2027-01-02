// @vitest-environment node
// Record #14849:
// every role in the website's role switchers has
// its own colour dot.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STAFF_PLANES } from "../src/lib/staffPlanes.js";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

function dotColour(family, key) {
  const rule = css.match(new RegExp(`\\.${family}--${key} \\{ background: ([^;]+); \\}`, "u"));
  // Member may take the base dot's colour instead of a modifier of its own
  // (the check taken from #14857).
  const base = key === "member" ? css.match(new RegExp(`\\.${family} \\{[^}]*background: ([^;]+);`, "u")) : null;
  return rule?.[1] ?? base?.[1] ?? null;
}
// The Organizer role exists only in this edition and keeps the base dot.
const ROLES = ["member", ...STAFF_PLANES.map((plane) => plane.key).filter((key) => key !== "organize")];

describe("role switcher dots (record #14849)", () => {
  for (const family of ["desktop-rail__hat-dot", "demo-hat-selector__dot"]) {
    it(`gives every role, Member included, its own dot colour in ${family}`, () => {
      const colours = ROLES.map((role) => [role, dotColour(family, role)]);
      expect(colours.filter(([, colour]) => !colour)).toEqual([]);
      expect(new Set(colours.map(([, colour]) => colour)).size).toBe(ROLES.length);
    });
  }

  // #14935: the checks above read styles.css alone, so a dot colour set in
  // another style sheet would slip past them. No other sheet may style the dots.
  it("keeps every role switcher dot rule in styles.css", () => {
    const sheets = readdirSync(new URL("../src/", import.meta.url), { recursive: true })
      .filter((name) => String(name).endsWith(".css") && String(name) !== "styles.css");
    expect(sheets.length).toBeGreaterThan(0);
    const offenders = sheets.filter((name) => /\.(desktop-rail__hat-dot|demo-hat-selector__dot)\b/u
      .test(readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8")));
    expect(offenders).toEqual([]);
  });
});
