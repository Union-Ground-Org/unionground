// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-ALIGNMENT-GRIDS-20261207 (#12848), area 10, the
// last: Member pages. Measured in the preview at 1440 wide (Fern, Member,
// unless named; card, cases, pay tables, access history and Be heard's limit
// caption with their real markup and stylesheets where the fixture had no data):
// - Home (U09-115): the four stat numbers at 1006-1056 (Points was 47px
//   higher). U09-124 ("This week's actions" in view beside the long right
//   column) went with that column: since #13394 Home is one ordered list of
//   cards, so the card scrolls with the page (ledger 1530).
// - Card (U09-146): card and scan panel 395-828. Cases (U01-194): every open
//   case keeps its Latest slot ("No updates yet."). Pay tables (U09-14): money
//   right-aligned in Fern, Grade and Step 48/39px wide.
// - Pulse (U02-222): pinned cards' charts at 99 and actions at 200 in both.
// - Be heard (U05-180, U05-188): the limit caption at the head's inset (339).
// - Access history (U07-185): dots on each card title's line (583/582).
// - Clauses (U02-R2-69, U02-R2-72): the disclaimer is a tinted footer note.
// - Forms (U01-R2-26, Union green): tile titles at 61 on every tile.
// - Messages (U09-131): list and reading pane both 451-1011.
// - Search (U10-R2-33): groups side by side 536-1088 both.
// - Pay calculator (U09-5) is already fixed on Main by 7f372e68.
// jsdom has no layout, so the causes are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("alignment: Worker pages", () => {
  it("puts the home stat numbers on one line, and keeps no pin rule for the retired two-column Home (U09-115; ledger 1530)", () => {
    const css = read("../src/features/memberHome/fernHome.css");
    expect(css).toContain(".fern-home-stats > .fern-home-stat { grid-row: span 3; grid-template-rows: subgrid;");
    // .home-grid left with #13394, so a rule on it can never match.
    expect(css).not.toContain(".home-grid");
  });

  it("gives pulse cards shared rows (U02-222)", () => {
    const css = read("../src/features/pulse/pulse.css");
    expect(css).toContain(".pulse-grid > .pulse-card { grid-row: span 4; grid-template-rows: subgrid;");
    expect(css).toContain(".pulse-grid > .pulse-card > :is(.pulse-button, .pulse-actions) { grid-row: 4; align-self: end; }");
  });

  it("top-aligns form tiles and matches the inbox panes and search groups (U01-R2-26, U09-131, U10-R2-33)", () => {
    expect(read("../src/views/fern-forms.css")).toContain(".mforms-grid > .mforms-tile { display: grid; align-content: start; }");
    expect(read("../src/views/fern-inbox.css")).toMatch(/\.fern-inbox\.inbox-screen--split \{[^}]*align-items: stretch;/u);
    expect(read("../src/views/fern-search.css")).toMatch(/\.fern-search__groups \{[^}]*align-items: stretch;/u);
  });
});
