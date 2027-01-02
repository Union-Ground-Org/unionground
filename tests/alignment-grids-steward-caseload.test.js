// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-ALIGNMENT-GRIDS-20261207 (#12848), Steward
// caseload and Casework hub, the record's three serious findings. Measured in
// the preview at 1440 wide with each panel's real markup:
// - U03-40 (Fern) and U03-50 (Proxy): "Cases waiting for a steward" rows and
//   "Take this case" started at x 337, on the card's border, the button on its
//   own line; now the text starts on the head's edge (357 in Fern, 329 in
//   Proxy) and the button sits on the same line at the right.
// - U03-R2-14: the private reminders form, the same; U03-53: the List / Board
//   toggle sat at 309 in a 308 card, now on the head's edge; U03-63, U03-67:
//   the email intake status tabs (Pending first) sat at 337 (Fern) and 309
//   (Proxy), now at 357 and 329, the head's edge.
// - U04-52: the hub's panels ended at x 1225 in a card that runs to 1369, the
//   message card's 86% limit; now they fill the column.
// jsdom has no layout, so the causes are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("alignment: Steward caseload and Casework hub", () => {
  const styles = read("../src/styles.css");

  it("gives a panel's record lists, forms and action rows the head's inset (U03-40, U03-50, U03-R2-14, U03-53, U03-63, U03-67)", () => {
    expect(styles).toMatch(/^\.cwk-panel__head \{ padding: 16px 20px;/mu);
    expect(styles).toContain(".cwk-panel > :is(.detail-record__list, .stack-form) { padding: 16px 20px; }");
    expect(styles).toContain(".cwk-panel > .cwk-actions { padding-inline: 20px; }");
    // Under 900px the head and rows take 14px 16px; so do these.
    expect(styles).toMatch(/^ {2}\.cwk-panel__head \{ padding: 14px 16px; \}\n(?: {2}[^\n]*\n)*? {2}\.cwk-panel > :is\(\.detail-record__list, \.stack-form\) \{ padding: 14px 16px; \}\n {2}\.cwk-panel > \.cwk-actions \{ padding-inline: 16px; \}/mu);
  });

  it("keeps a row's action on its text line, at the right", () => {
    expect(styles).toContain(".cwk-panel > .detail-record__list > li:has(> .cwk-btn) { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; }");
    // The email intake status tabs are such an action row in their panel.
    expect(read("../src/views/StewardView.jsx")).toMatch(/<p className="cwk-panel__note">\{t\("steward\.emailIntakeSub"\)\}<\/p>\s*<\/div>\s*<div className="cwk-actions" role="group"/u);
    // The rows that carry these lists are direct children of their panels.
    expect(read("../src/features/caseIntake/StewardCaseIntake.jsx")).toMatch(/<section className="cwk-panel"[^>]*>[\s\S]*?<\/div>\s*\{waiting\.state === "loading"[\s\S]*?<ul className="detail-record__list">/u);
  });

  it("lets the Casework hub's panels fill their column (U04-52)", () => {
    expect(styles).toMatch(/^\.thread-message \{ max-width: 86%;/mu);
    expect(read("../src/components/caseworkHubPanel.css")).toContain(".cwk-hub .cwk-col > .thread-message { max-width: none; }");
    expect(read("../src/components/CaseworkHubPanel.jsx")).toContain('<section className="cwk-panel cwk-hub sg-controls role-section-target" id="casework-center"');
  });
});
