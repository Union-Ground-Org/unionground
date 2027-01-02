import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Button system B on the signed-out website (record #13528, standards-index.md
// 2.17): the leftovers of #13638, tooling ledger 1453.
const read = (path) => readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

describe("button system B leftovers on the signed-out website", () => {
  const styles = read("src/styles.css");

  it("gives a disabled public secondary no hover fill", () => {
    expect(styles).toContain('.sg-app--public .dialog-secondary:not(:disabled, [aria-disabled="true"]):hover {');
    expect(styles).not.toMatch(/\.sg-app--public \.dialog-secondary:hover/);
  });

  it("keeps the white edge on the sign-in story's motion control in the Pine look, hover included", () => {
    const orbit = read("src/components/signInOrbit.css");
    expect(orbit).toContain(':root[data-site-look="pine"] .sg-app--public > .sgauth-shell .sgauth-orbit__motion { border-color: var(--sg-button-on-dark-edge); }');
    expect(orbit).not.toMatch(/:not\(:hover\) \{[^}]*border-color/);
  });
});
