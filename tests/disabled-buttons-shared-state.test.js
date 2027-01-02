// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-DISABLED-BUTTONS-20261207 (#12834): a button
// blocked with a reason (BusyButton's data-blocked-reason) was its page's
// action colour at 55% opacity, white on pale green under 3:1, on Voice,
// Organize library ("Load history"), Coordination and more. In the signed-in
// app it now takes the one disabled state of button.css. jsdom has no
// cascade, so the rule and its scope are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const busy = read("../src/components/busyControls.css");
const RULE = ":where(.sg-app:not(.sg-app--public)) button:where([data-busy-control]:not(.sg-button))[data-blocked-reason] { opacity: 1; border-color: var(--sg-light-line); background: var(--muted); color: var(--sg-light-placeholder); }";

describe("disabled buttons: the signed-in app's one blocked state", () => {
  it("draws a reason-blocked button as the quiet fill button.css uses, at full opacity", () => {
    expect(busy).toContain(RULE);
    expect(read("../src/components/button.css")).toMatch(/\.sg-button:disabled,\.sg-button\[aria-disabled="true"\]\{background:var\(--muted\);/u);
  });

  it("keeps the public site's dimmed blocked buttons and the shared Button's own state", () => {
    // The scope is signed-in only, and the shared Button keeps its own rule.
    expect(RULE).toContain(":where(.sg-app:not(.sg-app--public))");
    expect(RULE).toContain(":not(.sg-button)");
    expect(busy).toContain(":where(button[data-busy-control][data-blocked-reason]:not(.sg-button)) { opacity: .55; cursor: not-allowed; }");
  });

  it("outranks a page's single-class colour but not a page's own blocked-state rule", () => {
    // (0,1,1): one attribute and the element. A page colour such as
    // .coord-button or .hub2-btn--primary is (0,1,0); a page that styles its
    // own blocked state, such as .free-cosmetics button:is(:disabled,
    // [data-blocked-reason]) at (0,2,1), still wins.
    const selector = RULE.slice(0, RULE.indexOf(" {"));
    const counted = selector.replace(/:where\((?:[^()]|\([^()]*\))*\)/gu, "");
    expect(counted).toBe(" button[data-blocked-reason]");
    expect(read("../src/components/freeCosmetics.css")).toContain(".free-cosmetics button:is(:disabled, [data-blocked-reason]) {");
  });
});
