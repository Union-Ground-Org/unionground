// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-ALIGNMENT-GRIDS-20261207 (#12848), Steward desk and
// appointments. Measured in the preview at 1440 wide (Steward hat):
// - U03-4: the summary tile with no caption set its number at y 532 against
//   513 for the others; all four now start at y 507.
// - U03-5 (Fern), U03-13 (Proxy), U03-R2-1: next-action titles started at x
//   441 / 427 / 446 after Critical / High / Medium (415 / 399 / 418 in Proxy)
//   with the badge 23-25px below the title's line; every title now starts on
//   one edge (446, 418) with the badge on its first line. The Coordinator
//   desk mounts the same next-actions panel (U10-5, U10-17, U10-R2-3: titles
//   at 460 after CRITICAL and 435 after HIGH, the badge centred on the card).
// - U03-29 (Fern), U03-34 (Proxy): "Recent" sat at x 337 / 309, on the card's
//   border, in plain 13px text; it now sits on the head's edge (357 / 329) in
//   the head's weight.
// jsdom has no layout, so the causes are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("alignment: Steward desk and appointments", () => {
  it("starts each summary value under its label, so the numbers share one line (U03-4)", () => {
    const css = read("../src/views/fern-steward-desk.css");
    const rule = css.match(/^\.fern-desk-summary__tile \{([^}]*)\}/mu);
    expect(rule, "the summary tile rule").not.toBeNull();
    expect(rule[1]).toContain("justify-content: flex-start;");
    expect(rule[1]).not.toContain("space-between");
  });

  it("sizes the next-action columns once for the whole list (U03-5, U03-13, U03-R2-1, U10-5, U10-17, U10-R2-3)", () => {
    const css = read("../src/features/caseSignals/caseSignals.css");
    expect(css).toContain(".cs-list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 8px; }");
    expect(css).toMatch(/^\.cs-item \{ grid-column: 1 \/ -1; display: grid; grid-template-columns: subgrid;/mu);
    expect(css).toMatch(/\.cs-severity, \.cs-badge \{\s*justify-self: start; align-self: start;/u);
    // Narrow screens keep one column for the list and its rows.
    const narrow = css.slice(css.indexOf("@media (max-width: 520px) {"));
    expect(narrow).toMatch(/^@media \(max-width: 520px\) \{\n {2}\.cs-panel \{[^}]*\}\n {2}\.cs-list \{ grid-template-columns: minmax\(0, 1fr\); \}\n {2}\.cs-item \{ grid-template-columns: 1fr; \}/u);
    // The Coordinator desk draws the same panel.
    expect(read("../src/views/CoordinatorView.jsx")).toContain('import { NextActionsPanel } from "../features/caseSignals/CaseSignals.jsx";');
    // The list's rows are its direct children.
    expect(read("../src/features/caseSignals/CaseSignals.jsx")).toMatch(/<ol className="cs-list"[^>]*>\s*\{group === "here" && leadItems\}\s*\{list\.slice\([\s\S]*?<li key=\{item\.id\} className="cs-item"/u);
  });

  it("sets the appointments' Recent label on the head's edge in the head's weight (U03-29, U03-34)", () => {
    // In the panel's own stylesheet: the full sheet stays as it is.
    const css = read("../src/components/StewardAppointmentsPanel.css");
    expect(css).toContain(".cwk-panel > .mappt-recent-head { padding: 0 20px; color: var(--ink); font-weight: 700; }");
    expect(css).toContain("@media (max-width: 900px) { .cwk-panel > .mappt-recent-head { padding-inline: 16px; } }");
    expect(read("../src/components/StewardAppointmentsPanel.jsx")).toContain('import "./StewardAppointmentsPanel.css";');
    expect(read("../src/styles.css")).not.toContain(".cwk-panel > .mappt-recent-head");
  });
});
