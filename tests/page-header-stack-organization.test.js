// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UG-AUDIT-WEB-PAGE-HEADER-STACK-20261207 (#12857), area 6,
// Organization map and Organize. Measured in the preview at 1440 wide (Fern):
// - U07-106: the hero carried the per-tab figures, so the tab strip sat at
//   y 583, 583 and 492 by tab; the figures now open the tab's content and
//   the strip stays at one y (477) with the hero at 158px on every tab.
// - U07-118, U06-24: the "Union network" row was underlined body links with
//   a thicker underline for the current page, and a member on Partners saw
//   no current page at all; it is now one segmented control with a filled
//   selected segment, and the hub page the member is on is in the row.
// - U07-119, U06-44: "Find chapters facing similar challenges" was 36px under
//   a 44px page title; it is now at the section scale (28px).
// - U06-7: the record panel's "Institutional record" eyebrow repeated the
//   hub's "The record" tab; the panel opens with its section heading.
// jsdom has no layout, so the causes are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("page header stack: Organization map and Organize", () => {
  it("keeps the Organization map hero one height by opening each tab with its figures (U07-106)", () => {
    const view = read("../src/views/OrganizationIntelligenceView.jsx");
    const hero = view.match(/<header className="oi-hero fern-org-hero">([\s\S]*?)<\/header>/u);
    expect(hero, "the hero").not.toBeNull();
    expect(hero[1]).not.toContain("FernOrganizationFigures");
    expect(view).toMatch(/className="oi-tabs"[\s\S]*?<\/div>\n[\s\S]*?\{fern && \(tab !== "timeline" \|\| currency\) && \(\n\s*<FernOrganizationFigures name="fern-org-map"/u);
    expect(read("../src/views/fern-organization.css")).toContain('.sg-app[data-fern-layout] .oi-shell[data-mi1-surface="organization-intelligence"] > .fern-org-figures { margin: 0 0 16px; }');
  });

  it("sets the connections heading at the section scale (U07-119, U06-44)", () => {
    expect(read("../src/features/connectionSuggestions/connections.css")).toContain(".cs-heading h2 { margin: 0; color: var(--sg-color-forest); font-size: var(--sg-type-size-title); line-height: 1.15; }");
  });

});
