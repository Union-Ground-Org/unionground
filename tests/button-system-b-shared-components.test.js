// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Record #13528, area 3 (UX-UNIONGROUND-BUTTON-SYSTEM-B-ROLLOUT-20261209):
// the website's shared components take button system B (standards-index.md
// 2.17): a green primary, a white secondary with a 1.5px green edge, an
// underlined tertiary and a red-edged destructive, one 10px shape, no tinted
// rest fill; a disabled button has a dashed pale edge, a grey label and its
// reason written under it. Not in Fern, whose buttons are with the owner
// (tests/button-system-b-fern-held.test.js pins Fern as it is on Main).
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const button = read("src/components/button.css");
const styles = read("src/styles.css");

describe("button system B on the website's shared components", () => {
  it("draws the shared Button's four kinds from the role tokens in one 10px shape", () => {
    expect(button).toContain('.sg-button{border:var(--sg-button-edge) solid var(--sg-button-primary-fill);border-radius:var(--sg-corner-control);background:var(--sg-button-primary-fill);color:var(--sg-button-primary-label);');
    expect(button).toContain('.sg-button--secondary{background:var(--sg-button-secondary-fill);border-color:var(--sg-button-secondary-edge);color:var(--sg-button-secondary-label);box-shadow:none}');
    expect(button).toContain('.sg-button--text{padding-inline:8px;background:transparent;border-color:transparent;color:var(--sg-button-tertiary-label);text-decoration:underline;');
    expect(button).toContain('.sg-button--destructive{background:var(--sg-button-secondary-fill);border-color:var(--sg-button-destructive-edge);color:var(--sg-button-destructive-label);box-shadow:none}');
    // The gold accent kind is gone, and no kind rests on a tint.
    expect(button).not.toContain("sg-button--accent");
    expect(button).not.toMatch(/sg-button--(?:secondary|text|destructive):where\([^{]*\{[^}]*--secondary\)/u);
  });

  it("gives every held shared button the dashed disabled look, its reason in ink-2", () => {
    expect(button).toContain('.sg-button:is(:disabled,[aria-disabled="true"]){border-style:dashed;border-color:var(--sg-button-disabled-edge);');
    const busy = read("src/components/busyControls.css");
    expect(busy).toContain(':where(.sg-app.sg-app:not(.sg-app--public)) button:where([data-busy-control]:not(.sg-button))[data-blocked-reason] { border-radius: var(--sg-corner-control); border: var(--sg-button-edge) dashed var(--sg-button-disabled-edge);');
    expect(busy).toContain(':where(.sg-app.sg-app:not(.sg-app--public)) .busy-reason { color: var(--sg-button-reason); }');
    // The pager's own disabled Previous and Next no longer override it.
    expect(read("src/components/pager.css")).toContain(`.sg-pager .sg-button:disabled{border-style:dashed;`);
    expect(button).toContain(`.workspace-list-pager>.sg-button:disabled{border-style:dashed;`);
  });

  it("draws dialog buttons as System B, with a destructive kind and a dashed held state that a busy button does not take", () => {
    expect(styles).toContain(`.dialog-primary { min-height: 48px; border: var(--sg-button-edge) solid var(--sg-button-primary-fill); border-radius: var(--sg-corner-control);`);
    expect(styles).toContain(`.dialog-secondary { min-height: 48px; border: var(--sg-button-edge) solid var(--sg-button-secondary-edge); border-radius: var(--sg-corner-control);`);
    expect(styles).toContain(`.dialog-primary.dialog-primary--destructive { border-color: var(--sg-button-destructive-edge);`);
    expect(styles).toContain(':is(.dialog-primary, .dialog-secondary):is(:disabled, [aria-disabled="true"], [data-blocked-reason]):not([aria-busy="true"]) { opacity: 1; border-style: dashed;');
    // Member pages no longer turn their dialogs' buttons back into pills.
    expect(styles).not.toMatch(/\.(?:home|voting-screen|mcases|inbox-screen) \.dialog-(?:primary|secondary)[,\n]/u);
    expect(read("src/components/ConfirmActionDialog.jsx")).toContain('className={destructive ? "dialog-primary dialog-primary--destructive" : "dialog-primary"}');
  });

  it("takes the tint off the Tools toggle and the guides' actions", () => {
    const explainer = read("src/features/pageExplainers/pageExplainer.css");
    expect(explainer).toContain(`.page-explainer__toggle { border: var(--sg-button-edge) solid var(--sg-button-secondary-edge); border-radius: var(--sg-corner-control); background: var(--sg-button-secondary-fill); color: var(--sg-button-secondary-label); font-weight: 600; }`);
    expect(styles).toContain(`.guide-line button { min-height: 48px; border: var(--sg-button-edge) solid var(--sg-button-secondary-edge); border-radius: var(--sg-corner-control); background: var(--sg-button-secondary-fill);`);
    const guide = read("src/features/onboardingGuideEngine/MemberGuideLayers.css");
    expect(guide).toContain(`.member-guide-card__primary { background: var(--sg-button-primary-fill); color: var(--sg-button-primary-label); }`);
    expect(guide).toContain(`.member-guide-card__quiet { border-color: var(--sg-button-secondary-edge); background: var(--sg-button-secondary-fill); color: var(--sg-button-secondary-label); }`);
  });
});
