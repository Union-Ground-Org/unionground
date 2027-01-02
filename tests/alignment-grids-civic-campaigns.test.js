// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-ALIGNMENT-GRIDS-20261207 (#12848), area 7: civic
// action, campaigns, actions and events. Measured in the preview at 1440 wide
// (Fern unless named; civic pages with their real markup and stylesheets,
// since the local fixture has no civic data):
// - Actions (U10-182, U10-192): titles of every length, and still each
//   card's meter starts at 189 and its buttons at 281 (Union green 131 / 220);
//   the cards share subgrid rows. U10-R2-29: the breakdown summary keeps its
//   chevron beside a wrapped label.
// - Campaigns (U06-57, U06-59): three cards of different content end their
//   actions at one height (303); "Manage nominations" now comes before them.
// - Take action (U08-11, U08-12, U08-13, U08-16): open campaigns are cards
//   of one height with the action at 217; closed ones are a one-column list
//   (no orphan); badges start at x 24 on every card; the privacy promise is
//   a lock note above the campaigns.
// - Officer campaigns (U08-36, U08-45): Level, Congress number and Bill number
//   controls start at one y (204); the bill hint has its own row.
// - Officials (U08-2): "Write to them" keeps the right edge with or without a
//   grade. Officer ratings (U08-46): Grade/Edit keeps its column without a
//   chip. Officer local (U08-R2-15): the empty line is centred on the panel.
// - Weekly engagement (U06-75): the pool switch is one bar with its sentence.
// - Events (U08-R2-18): the month leads the bar; previous, next and Today
//   sit together at its end.
// jsdom has no layout, so the causes are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("alignment: civic action, campaigns, actions and events", () => {
  it("gives the action cards of one row shared subgrid rows (U10-182, U10-192)", () => {
    const css = read("../src/features/organizationIntelligence/organization-intelligence.css");
    expect(css).toContain(".oi-action-grid > .oi-action-card { grid-row: span 8; grid-template-rows: subgrid;");
    for (const [part, row] of [[".oi-action-card__top", 1], ["h2", 2], [".oi-meter", 4], [".oi-joined", 5], [".oi-actions", 6], [".oi-breakdown", 7]]) {
      expect(css).toContain(`.oi-action-grid > .oi-action-card > ${part} { grid-row: ${row};`);
    }
    expect(read("../src/views/fern-campaign-workspaces.css")).toContain('.sg-app[data-fern-layout] [data-fern-campaign-workspace] .oi-action-grid { row-gap: 0; }');
  });

  it("keeps the breakdown chevron beside its label (U10-R2-29)", () => {
    expect(read("../src/features/organizationIntelligence/organization-intelligence.css")).toContain(".oi-breakdown > summary { display: flex; align-items: flex-start; justify-content: space-between;");
  });

  it("ends every campaign card with its actions (U06-57, U06-59)", () => {
    const view = read("../src/views/CampaignsView.jsx");
    const card = view.slice(view.indexOf('<article className="cam-card"'), view.indexOf("</article>)}</div>"));
    expect(card.indexOf("<NominationsManager")).toBeGreaterThan(0);
    expect(card.indexOf('<div className="cam-actions cam-actions--feedback">')).toBeGreaterThan(card.indexOf("<NominationsManager"));
    const css = read("../src/views/fern-campaign-workspaces.css");
    expect(css).toContain(".cam-list > .cam-card { display: flex; flex-direction: column; }");
    expect(css).toContain(".cam-list > .cam-card > .cam-actions { margin-top: auto; padding-top: 12px; }");
  });

  it("makes the weekly pool switch a bar and leads the calendar bar with its month (U06-75, U08-R2-18)", () => {
    expect(read("../src/features/engagement/StaffEngagement.jsx")).toContain('<div className="eng-toolbar eng-toolbar--pool">');
    expect(read("../src/features/engagement/engagement.css")).toContain(".eng-toolbar.eng-toolbar--pool { align-items: center;");
    expect(read("../src/alt/fern-calendar.css")).toMatch(/\.fern-calendar__month-title \{\s*flex: 1 0 100px;\s*order: -1;\s*text-align: start;/u);
  });
});
