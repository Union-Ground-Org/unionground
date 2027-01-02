// #12704: between 481 and 767 wide the phone page column stays 480px and flush
// left ("flush left, never centered"). The
// bottom tabs must sit in that same column with their 8px insets, not
// span the window or centre themselves over the empty band beside the page.
// The geometry is computed from the shipped CSS at each width.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(join(process.cwd(), path), "utf8").replace(/\r\n/g, "\n");
const fern = read("src/fern-theme.css");
const styles = read("src/styles.css");

// The body of the @media (max-width: 767px) block that holds the phone tabs' inset.
function phoneBlock() {
  const start = fern.search(/@media \(max-width: 767px\) \{\s*\.sg-app\[data-fern-layout\]:not\(\.ugalt\) \.sg-shell-body/);
  expect(start).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = fern.indexOf("{", start); i < fern.length; i += 1) {
    if (fern[i] === "{") depth += 1;
    if (fern[i] === "}" && --depth === 0) return fern.slice(start, i + 1);
  }
  throw new Error("unterminated phone media block");
}

function declarations(css, selectorPattern) {
  const found = {};
  for (const [, body] of css.matchAll(new RegExp(`${selectorPattern}\\s*\\{([^}]*)\\}`, "g"))) {
    for (const [, prop, value] of body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) found[prop] = value.trim();
  }
  return found;
}

// Evaluate a CSS length expression (px, %, calc, max, min) at a viewport width.
function px(expr, width) {
  const js = expr
    .replace(/(\d+(?:\.\d+)?)%/g, (_m, n) => String((Number(n) / 100) * width))
    .replace(/(\d+(?:\.\d+)?)px/g, "$1")
    .replace(/\bcalc\(/g, "(")
    .replace(/\bmax\(/g, "Math.max(")
    .replace(/\bmin\(/g, "Math.min(");
  expect(js).toMatch(/^[\d\s.+\-*/(),Mathmaxin]+$/);
  // eslint-disable-next-line no-new-func -- the test runs the real handler cut from the source
  return Function(`return (${js});`)();
}

function splitInline(value) {
  const parts = [];
  let depth = 0, current = "";
  for (const ch of value) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === " " && depth === 0) { if (current) parts.push(current); current = ""; } else current += ch;
  }
  if (current) parts.push(current);
  return parts.length === 1 ? [parts[0], parts[0]] : parts;
}

const column = (width) => Math.min(width, 480);

describe("phone shell: the tabs share the flush-left page column (#12704)", () => {
  const block = phoneBlock();
  // Rules for a page in the 480px column: the shell body holds the bar, the
  // tabs and a main that is neither a wide staff plane nor Tasks.
  const narrow = String.raw`\.sg-app\[data-fern-layout\]:not\(\.ugalt\) \.sg-shell-body:has\(> main\.app-column:not\(\.app-column--plane, \.app-column--coordination\)\) > `;
  const tabsInBlock = declarations(block, `${narrow}\\.fern-phone-tabs`);
  const tabsBase = declarations(fern, String.raw`\.fern-phone-tabs,\s*\.sg-app\.ugalt\.ug-has-tabbar\[data-fern-layout\] \.ug-tabbar`);
  const tabsInset = tabsInBlock["inset-inline"] ?? tabsBase["inset-inline"];

  it("keeps the page column at 480px and flush left, and the wide columns wide", () => {
    expect(styles).toMatch(/\.app-column \{ width: min\(100%, 480px\);[^}]*margin-inline: 0;/);
    // Staff planes and Tasks fill the window below 768, so their bar and tabs
    // keep the full-width frame; the cap above must not reach them.
    expect(styles).toMatch(/\.app-column--plane \{ width: min\(100%, 1440px\);/);
    expect(styles).toMatch(/\.app-column--coordination \{ width: min\(100%, 1180px\); \}/);
  });

  for (const width of [390, 600, 720, 767]) {
    it(`lines the bottom tabs up with the page column at ${width} wide`, () => {
      expect(tabsInset).toBeTruthy();
      const [start, end] = splitInline(tabsInset);
      const left = px(start, width);
      const right = width - px(end, width);
      expect({ left, right }).toEqual({ left: 8, right: column(width) - 8 });
    });
  }
});
