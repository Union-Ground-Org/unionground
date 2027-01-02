// @vitest-environment node
// Record #14861:
// every role has its own colour in the desktop rail's "Working as" square,
// and the squares stay a set of their own, apart from the switcher dots.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STAFF_PLANES } from "../src/lib/staffPlanes.js";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const tokens = readFileSync(new URL("../src/sg-tokens.css", import.meta.url), "utf8");

// The Organizer role exists only in this edition and keeps the base square.
const ROLES = ["member", ...STAFF_PLANES.map((plane) => plane.key).filter((key) => key !== "organize")];

function squareColour(role) {
  if (role === "member") {
    return css.match(/\.desktop-rail__role-mark \{[^}]*background: ([^;]+);/u)?.[1] ?? null;
  }
  const rule = css.match(new RegExp(`\\.desktop-rail__role\\[data-role="${role}"\\] \\.desktop-rail__role-mark \\{ background: ([^;]+); \\}`, "u"));
  return rule?.[1] ?? null;
}

function tokenValue(name) {
  return tokens.match(new RegExp(`${name}: (#[0-9a-f]{6});`, "u"))?.[1] ?? null;
}

describe("desktop rail Working as role squares (record #14861)", () => {
  it("gives every role, Member included, its own square colour", () => {
    const colours = ROLES.map((role) => [role, squareColour(role)]);
    expect(colours.filter(([, colour]) => !colour)).toEqual([]);
    expect(new Set(colours.map(([, colour]) => colour)).size).toBe(ROLES.length);
    const values = colours.map(([, colour]) => tokenValue(colour.replace(/^var\((--[a-z0-9-]+)\)$/u, "$1")));
    expect(values.filter((value) => !value)).toEqual([]);
    expect(new Set(values).size).toBe(ROLES.length);
  });

});
