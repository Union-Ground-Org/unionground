import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Ledger 1537 (standards 2.8, line 646: every text and background pair passes
// 4.5 to 1, with no exemption for decorative marks). The middle-dot separators
// on the alternate shell's member Home (AltNowPage.jsx, the plan and event
// rows) sat at 2.32 to 1 in --ug-faint, which sg-tokens.css keeps for marks,
// never text. They take --ug-muted, the grey of the words they sit between.
const design = readFileSync("src/alt/styles/design.css", "utf8");
const page = readFileSync("src/alt/AltNowPage.jsx", "utf8");

function token(name) {
  const value = new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "iu").exec(design)?.[1];
  if (!value) throw new Error(`--${name} not found in design.css`);
  return value;
}
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("the alternate shell's member Home dot separators", () => {
  it("draw in the muted text grey, as the words beside them do", () => {
    expect(design).toContain(".ug-ev-kind .ug-dotsep{color:var(--ug-muted);font-weight:400}");
    expect(design).toMatch(/\.ug-ev-kind \.ug-confirmed\{[^}]*color:var\(--ug-muted\)/u);
    // Both separators on the page are this element.
    expect(page.match(/className="ug-dotsep">·</gu)).toHaveLength(2);
  });

  it.each([["the panel", "ug-panel"], ["white", "ug-paper"]])("pass 4.5 to 1 on %s", (_name, background) => {
    expect(contrast(token("ug-muted"), token(background))).toBeGreaterThanOrEqual(4.5);
  });

  it("no longer use the faint grey for any text in the alternate shell", () => {
    for (const rule of design.match(/[^{}]+\{[^}]*\}/gu) ?? []) {
      if (/(?:^|;|\{)color:var\(--ug-faint\)/u.test(rule)) throw new Error(`faint text: ${rule.trim()}`);
    }
    // It was 2.32 to 1 on the panel, the measured failure.
    expect(contrast(token("ug-faint"), token("ug-panel"))).toBeLessThan(4.5);
  });
});
