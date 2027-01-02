// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-ALIGNMENT-GRIDS-20261207 (#12848), Coordinator
// pages. Measured in the preview at 1440 wide (Coordinator hat):
// - U10-45: the filters were six selects of six widths with Clear filters on
//   a line of its own; they are now one even grid (190px each in Fern) with
//   Clear filters as a text link at the end of the row.
// - U10-R2-13: the member cell's row trigger painted a lighter fill than the
//   row; it now takes the row's background (transparent, like the others).
// - U07-30: the select-all band and the case list were outlined boxes on top
//   of the Action queue card's border; they are now bands of the card, one
//   divider each, their content on the head's edge (x 357 in Fern, 332 in
//   Proxy, the same as the section key).
// - U07-49: a wrapped step name made its column header taller; all headers
//   now share one row height (57px with one wrapped name) and one baseline.
// - U07-R2-4: the drag handle fell into the empty status-chip column, 51px
//   in from the card's edge; it now sits on the edge, and the card has no
//   full-width rules between its parts.
// - U07-81: the "Show the data table" buttons sat at y 634, 524 and 506 in
//   one row of cards; they are now the cards' footers, all at y 634.
// - U07-4: "Remove holiday" was a 64px slab starting at the label line; it
//   is now a 44px icon button on the inputs' line (y 472, the inputs' top).
// jsdom has no layout, so the causes are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("alignment: Coordinator pages", () => {
  it("lays the case filters out as an even grid with Clear filters at the row end (U10-45)", () => {
    const css = read("../src/components/CaseList.css");
    expect(css).toContain(".case-list .case-list__facets { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 10rem), 1fr)); align-items: end; }");
    expect(css).toMatch(/\.case-list \.case-list__clear \{ grid-column: -2 \/ -1; justify-self: end; min-height: 44px;[^}]*text-decoration: underline;/u);
    const list = read("../src/components/CaseList.jsx");
    expect(list).toContain('import "./CaseList.css";');
    expect(list).toContain('<button type="button" className="case-list__clear" onClick={() => update((current) => ({ filters: EMPTY_FILTERS');
  });

  it("gives the member cell the row's background (U10-R2-13)", () => {
    expect(read("../src/components/CaseList.css")).toContain('.case-list .case-list__open.gq-row__btn:not(:hover, [aria-expanded="true"]) { background: transparent; }');
  });

  it("draws the queue's select-all band and case list as bands of the section card (U07-30)", () => {
    const css = read("../src/components/CaseList.css");
    expect(css).toContain(".gq-cases > .case-bulk { margin: 0; border-width: 1px 0 0; border-color: var(--divider); border-radius: 0; padding-inline: 20px; }");
    expect(css).toMatch(/^\.gq-cases > \.case-list \{ border-width: 1px 0 0;/mu);
    expect(css).toContain(".gq-cases > .case-list :is(.case-list__head, .case-list__facets) { padding-inline: 20px; }");
  });

  it("pins each chart card's data-table button to the card's bottom (U07-81)", () => {
    expect(read("../src/components/CaseDashboards.css")).toContain(".cdash-chart > .cdash-chart__toggle { margin-top: auto; }");
    expect(read("../src/components/CaseDashboards.jsx")).toContain('import "./CaseDashboards.css";');
  });

  it("adds none of it to the full stylesheet", () => {
    const styles = read("../src/styles.css");
    for (const selector of [".case-list__clear", ".procedure-holiday", ".gq-cases > .case-bulk", "grid-template-rows: subgrid"]) {
      expect(styles).not.toContain(selector);
    }
  });
});
