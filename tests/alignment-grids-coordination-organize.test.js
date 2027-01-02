// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-ALIGNMENT-GRIDS-20261207 (#12848), area 6:
// Coordination, organization map and Organize. Measured in the preview at 1440
// wide with the real markup and stylesheets (the local fixture has no
// coordination records or library files):
// - Coordination cards (missions U01-143, network U05-4/U05-13, coalitions
//   U05-24/U05-30, mobilize U05-46/U05-52/U05-50): every card of a row is now
//   the row's height, and its kind pill, title, description and actions start
//   at the same y as its neighbours' (title 97, actions 225 in both cards of a
//   row whose heads wrap), because the cards share subgrid rows. A long
//   description shows three lines and "Show more".
// - Organization map and member org structure (U07-88, U07-97, U06-116,
//   U06-121): chart card content starts at the top (names at y 23 in every card
//   of a row) and "Reports to" closes each card at its foot.
// - Timeline form (U07-114, U07-115): Detail takes its own row; both dates
//   share the next one at 48px, tops level.
// - Organize connections (U06-42): the dials fold under "Advanced tuning".
// - Organize library (U09-R2-52, U09-R2-59, U09-R2-66): each file row's
//   actions are one 263px column in one order, Download and Reject in the first
//   cell and Approve and Quarantine in the second on every row.
// jsdom has no layout, so the causes are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("alignment: coordination, organization map and Organize", () => {
  it("gives the cards of one coordination row shared subgrid rows (U01-143, U05-4, U05-13, U05-46, U05-50, U05-52)", () => {
    const css = read("../src/features/coordination/ui/organizationCoordination.css");
    expect(css).toContain(".coord-grid { row-gap: 0; }");
    expect(css).toMatch(/\.coord-grid > \.coord-card \{\s*display: grid;\s*grid-row: span 9;\s*grid-template-rows: subgrid;/u);
    for (const [part, row] of [["coord-card__head", 1], ["coord-card__window", 3], ["coord-card__summary", 4], ["coord-card__more", 5], ["coord-card__note", 6], ["coord-card__actions", 7], ["coord-card__outcome", 8], ["coord-card__failure", 9]]) {
      expect(css).toMatch(new RegExp(`\\.coord-grid > \\.coord-card > \\.${part} \\{ grid-row: ${row};`, "u"));
    }
    const fern = read("../src/features/coordination/ui/fern-organization-coordination.css");
    const fernGrid = fern.slice(fern.indexOf('[data-fern-coordination] .coord-grid {'));
    expect(fernGrid.slice(0, fernGrid.indexOf("}"))).not.toMatch(/align-items: start|(?<!column-)gap:/u);
    const desk = read("../src/features/coordination/ui/OrganizationCoordinationDesk.jsx");
    expect(desk).toContain('className="coord-muted coord-card__note"');
    expect(desk).toContain("coord-card__outcome");
    expect(desk).toContain('className="coord-form-feedback__error coord-card__failure"');
  });

  it("clamps a long card description to three lines behind Show more (U05-24, U05-30)", () => {
    const css = read("../src/features/coordination/ui/organizationCoordination.css");
    expect(css).toMatch(/\.coord-card__summary:not\(\[data-open\]\) \{[^}]*-webkit-line-clamp: 3;[^}]*line-clamp: 3;/u);
    const desk = read("../src/features/coordination/ui/OrganizationCoordinationDesk.jsx");
    expect(desk).toContain("{record.summary && <CardSummary text={record.summary} />}");
    expect(desk).toContain('aria-expanded={open} aria-controls={id}');
    for (const locale of ["en", "es"]) {
      const strings = read(`../src/lib/i18n/locales/${locale}/coordination.js`);
      expect(strings).toMatch(/"coordination\.summaryMore": "[^"]+"/u);
      expect(strings).toMatch(/"coordination\.summaryLess": "[^"]+"/u);
    }
  });

  it("starts org chart card content at the top and ends each card with its manager (U06-116, U06-121, U07-88, U07-97)", () => {
    const css = read("../src/features/organizationIntelligence/organization-intelligence.css");
    expect(css).toContain(".oi-chart-fit :is(.oi-chart-fit__root, .oi-chart-fit__cards) > .oi-map__node { display: flex; flex-direction: column; justify-content: flex-start; }");
    expect(css).toContain(".oi-chart-fit :is(.oi-chart-fit__root, .oi-chart-fit__cards) > .oi-map__node > .oi-chart-fit__reporting { margin-top: auto; padding-top: 4px; }");
  });

  it("keeps timeline fields at their own height and pairs the dates (U07-114, U07-115)", () => {
    const css = read("../src/features/organizationIntelligence/organization-intelligence.css");
    expect(css).toMatch(/\.oi-field \{ display: grid; align-content: start;/u);
    const view = read("../src/views/OrganizationIntelligenceView.jsx");
    expect(view).toContain('<Field label={tr("detail")} wide><textarea');
  });

  it("folds the connection dials under Advanced tuning (U06-42)", () => {
    const view = read("../src/features/connectionSuggestions/ConnectionSuggestions.jsx");
    const advanced = view.indexOf('<details className="cs-advanced"><summary>{tr("advancedTuning")}</summary>');
    expect(advanced).toBeGreaterThan(view.indexOf('<div className="cs-presets">'));
    expect(view.indexOf('<label className="cs-dial" key={key}>')).toBeGreaterThan(advanced);
    expect(view.indexOf('aria-label={tr("variety")}')).toBeGreaterThan(advanced);
    expect(read("../src/lib/i18n/connectionSuggestions.js")).toContain('"connectionSuggestions.advancedTuning": "Advanced tuning"');
    expect(read("../src/lib/i18n/locales/es/namespaces/connectionSuggestions.js")).toContain('"connectionSuggestions.advancedTuning": ');
  });

  it("gives library file actions one column and fixed cells (U09-R2-52, U09-R2-59, U09-R2-66)", () => {
    const panel = read("../src/features/knowledge/KnowledgeWorkspacePanel.jsx");
    expect(panel).toContain('import "./knowledgeLibraryRows.css";');
    const row = panel.slice(panel.indexOf('<div className="knowledge-workspace__actions knowledge-workspace__actions--file">'));
    const order = ["knowledge.publish", "knowledge.download", "knowledge.approve", "knowledge.reject", "knowledge.quarantine"].map((key) => row.indexOf(`{t("${key}")}</BusyButton>`));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const css = read("../src/features/knowledge/knowledgeLibraryRows.css");
    expect(css).toContain("grid-template-columns: repeat(2, minmax(0, 1fr));");
    expect(css).toContain(".knowledge-workspace__actions--file > .knowledge-file-action--first { grid-column: 1; }");
    expect(css).toContain(".knowledge-workspace__actions--file > .knowledge-file-action--second { grid-column: 2; }");
    expect(read("../src/styles.css")).not.toContain("knowledge-workspace__actions--file");
  });
});
