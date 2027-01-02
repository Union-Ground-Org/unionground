// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UG-AUDIT-WEB-PAGE-HEADER-STACK-20261207 (#12857), area 7, Member
// tools. Measured in the preview at 1440 wide (Member hat, Fern):
// - U08-117, U08-R2-41: while My numbers waits on the quarterly survey, its
//   title sat 28px right of its rule with its descenders on the line; it now
//   starts on the rule's edge (x 338, the banner's) with 15px above the rule.
// - U09-1: Pay's tabs sat at x 338 inside a 322 edge (About card, hero,
//   calculator); all four now start at 322.
// - U08-100, U08-1: the Civic hero sat at x 308 while other Fern pages use
//   322; the host now takes the shell inset (hero, notes and cards at 322),
//   and the U.S.-only coverage line is a 20px note, not a 68px card.
// jsdom has no layout, so the causes are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("page header stack: Member tools", () => {
  it("starts the gated page's title on its rule's edge with a gap above the rule (U08-117, U08-R2-41)", () => {
    expect(read("../src/features/engagement/quarterlyGate.css")).toContain(".phead.qsg-page-header { padding: 0 0 14px; }");
    expect(read("../src/features/engagement/QuarterlySurveyGate.jsx")).toContain('<PageHeader title={pageTitle} className="qsg-page-header" />');
  });

  it("puts Pay's tabs on the page's one edge (U09-1)", () => {
    expect(read("../src/views/fern-member-economics.css")).toContain('.sg-app[data-fern-layout] .mi1-pay-screen > .mwl-tabs { margin-inline: 0; }');
  });

});
