// ledger 1300: on the staff homes, the Events
// desk, the steward desk and member cases, the first figure tile is filled dark and the audit read it as
// "selected". It stays the hero figure, and its number is now the largest in its row (--sg-type-size-hero).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("the hero figure has the largest number in its row", () => {
  it("uses the hero type token, which is larger than the rows' other numbers", () => {
    const tokens = read("src/sg-tokens.css");
    expect(tokens).toMatch(/--sg-type-size-hero: 44px;/u);
    expect(tokens).toMatch(/--sg-type-size-title: 28px;/u);
    expect(read("src/views/fern-case-cards.css")).toMatch(/\.fern-cases__stat dd \{[^}]*font-size: clamp\(24px, 4vw, 34px\)/u);
    expect(read("src/components/fernStaffHome.css")).toMatch(/\.pkpi--fern-home \.pkpi__value \{[^}]*font: 800 clamp\(27px, 3vw, 36px\)/u);
  });

  it.each([
    ["src/components/fernStaffHome.css", ".sg-app[data-fern-layout] .pkpi--fern-home[data-fern-stat-hero] .pkpi__value { font-size: clamp(var(--sg-type-size-title), 5vw, var(--sg-type-size-hero)); }"],
    ["src/views/fern-events-desk.css", ".sg-app[data-fern-layout] [data-fern-events-desk] .fern-events-desk__stat:first-child dd { font-size: clamp(var(--sg-type-size-title), 5vw, var(--sg-type-size-hero)); }"],
    ["src/views/fern-steward-desk.css", ".fern-desk-summary__tile:first-child strong { font-size: clamp(var(--sg-type-size-title), 5vw, var(--sg-type-size-hero)); }"],
    ["src/views/fern-case-cards.css", ".fern-cases__stat--hero dd { font-size: clamp(var(--sg-type-size-title), 5vw, var(--sg-type-size-hero)); }"],
  ])("sets the hero number in %s", (file, rule) => {
    expect(read(file)).toContain(rule);
  });

  it("puts the cases rule after the shared number rule of equal weight, so it wins", () => {
    const css = read("src/views/fern-case-cards.css");
    expect(css.indexOf(".fern-cases__stat--hero dd {")).toBeGreaterThan(css.indexOf(".fern-cases__stat dd {"));
  });
});
