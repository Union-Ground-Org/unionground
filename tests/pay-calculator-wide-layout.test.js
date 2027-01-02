import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// BUG-UG-PAY-CALCULATOR-EMPTY-RIGHT-THIRD-WHEN-WIDE-20261207 (#12914):
// on a wide page (or with the rail folded) the Pay calculator's card was left
// a third to a half empty beside its compact form. In Fern the result and hint
// were meant to sit beside the form from a 41rem container, but that rule was
// out-ranked by the one-column rule; elsewhere the card did not follow the
// form's compact width. jsdom has no layout, so the rules are read directly.
const fern = readFileSync("src/views/fern-member-economics.css", "utf8");
const styles = readFileSync("src/styles.css", "utf8");
const SCOPE = '.sg-app[data-fern-layout] :is([data-mi1-surface="pay-tools"], .ug-pay-body) .mi1-pay__calculation';

describe("the Pay calculator on a wide page", () => {
  it("Fern sets the result beside the form, scoped like the one-column rule it overrides", () => {
    expect(fern).toContain(`${SCOPE} {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr);`);
    const wide = fern.match(/@container \(min-width: 41rem\) \{\s*([^{]+)\{\s*grid-template-columns: minmax\(0, 3fr\) minmax\(0, 2fr\);/u);
    expect(wide).not.toBeNull();
    // The wide rule carries the same scope plus a :has(), so it wins.
    expect(wide[1].trim()).toBe(`${SCOPE}:has(> :not(form))`);
  });

  it("outside Fern the card is sized to its compact form", () => {
    expect(styles).toMatch(/\.mi1-pay__calculator \{ max-inline-size: 48rem; \}/u);
    expect(styles).toMatch(/\.sg-app:not\(\[data-fern-layout\]\) \.mi1-pay__calculation \{ max-inline-size: 50rem; \}/u);
  });
});
