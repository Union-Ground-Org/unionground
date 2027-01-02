// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UG-AUDIT-SIGNEDOUT-HEADING-AND-TEXT-SCALE-20261207 (#12801):
// the signed-out pages share one type ladder from the existing scale tokens,
// their Archivo 800 headings keep normal tracking, and Home's own sheet loads
// with Home instead of in the stylesheet every page fetches first.

const strip = (path) => readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = strip("src/sg-tokens.css");
const styles = strip("src/styles.css");
const px = (name) => {
  const value = tokens.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim();
  const alias = value?.match(/^var\((--[\w-]+)\)$/);
  return alias ? px(alias[1]) : Number.parseFloat(value);
};
const rule = (sheet, selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return sheet.match(new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
};

describe("the signed-out type ladder", () => {
  it("names title, section, entry and lead sizes from the existing scale, falling strictly", () => {
    expect(tokens).toContain("--sg-public-type-title: clamp(var(--sg-type-size-title), 3.2vw, var(--sg-type-size-hero));");
    const section = px("--sg-public-type-section");
    const entry = px("--sg-public-type-entry");
    expect([px("--sg-type-size-title"), section, entry]).toEqual([28, 21, 17]);
    expect(px("--sg-type-size-title")).toBeGreaterThan(section);
    expect(section).toBeGreaterThan(entry);
    expect(px("--sg-public-type-lead")).toBe(17);
    expect(tokens).toMatch(/--sg-public-measure:\s*34em;/);
  });

  it("applies the ladder to every public document page", () => {
    expect(rule(styles, ".legal-page h1")).toContain("font-size: var(--sg-public-type-title)");
    expect(rule(styles, ".legal-page h1")).toContain("line-height: var(--sg-type-line-title)");
    expect(rule(styles, ".legal-page section h2")).toContain("font-size: var(--sg-public-type-section)");
    expect(rule(styles, ".legal-page section h2")).toContain("line-height: var(--sg-type-line-heading)");
    expect(rule(styles, ":where(.legal-page) h3")).toContain("font-size: var(--sg-public-type-entry)");
    expect(rule(styles, ".legal-page__intro")).toContain("line-height: var(--sg-type-line-body)");
    expect(rule(styles, ".legal-page :is(h1, h2, h3)")).toContain("letter-spacing: normal");
    // Paragraphs in one section are spaced apart, and a paragraph straight
    // under the card reads as body text.
    expect(rule(styles, ".legal-page section :is(p, div:where([data-spoken])) + :is(p, div:where([data-spoken]))")).toContain("margin-top: .75em");
    expect(rule(styles, ".legal-page > :is(p, div:where([data-spoken])):not([class])")).toContain("line-height: var(--sg-public-line-body)");
    expect(styles).toMatch(/\.legal-page section > :is\(p, div:where\(\[data-spoken\]\), ul:not\(\[class\]\), ol:not\(\[class\]\)\),\s*\.legal-page > :is\(p, div:where\(\[data-spoken\]\)\) \{ max-inline-size: var\(--sg-public-measure\); \}/);
  });

});
