// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-ALIGNMENT-GRIDS-20261207 (#12848), area 9: Support,
// tasks and workload. Measured in the preview at 1440 wide (Fern; Support
// with its real markup and stylesheet, since the local fixture has no support
// programs):
// - HR contact (U10-110, U10-113): Note and Save span the form (325-1051), so
//   the two columns end together; U10-119: "Configure HR directory" now
//   closes the page after the contact history.
// - Onboarding (U10-123, U10-125): a step's first line is centred on its
//   marker (both at 191) instead of the marker floating between two lines.
// - Handoffs (U10-144, U10-148): the status filter heads the list, beside
//   "Handoff history" and its count.
// - Tasks board (U07-131): lanes end with their cards (399px instead of 584).
//   Report (U05-R2-36): the removed count sits with the window label.
//   Timeline (U07-R2-25): every weekday letter at one y (674), today included.
// - Workload stats (U10-170, U10-173): both panels 593-1050.
// jsdom has no layout, so the causes are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("alignment: support, tasks and workload", () => {
  it("spans the HR note and Save and closes the page with the directory settings (U10-110, U10-113, U10-119)", () => {
    const view = read("../src/views/MemberSupportView.jsx");
    expect(view).toContain('<Field label={copy.note} wide><textarea name="note" maxLength={4000} /></Field>');
    expect(view).toContain('<div className="member-support-form__actions">');
    const hr = view.slice(view.indexOf('<section className="member-support-panel" aria-labelledby="member-support-hr-title">'));
    expect(hr.indexOf("{copy.configureDirectory}")).toBeGreaterThan(hr.indexOf('<div className="member-support-list">{model.hrContacts.length === 0'));
    expect(read("../src/features/memberSupport/member-support.css")).toContain(".member-support-form--grid > :is(.member-support-field--wide, .member-support-form__actions) { grid-column: 1 / -1; }");
  });

  it("centres a step's first line on its marker and heads the handoff list with its filter (U10-123, U10-125, U10-144, U10-148)", () => {
    const css = read("../src/features/memberSupport/member-support.css");
    expect(css).toContain(".member-support-check__marker + span { padding-top: 8px; }");
    expect(css).toMatch(/\.member-support-handoff-filter \{\s*display: flex;\s*flex-wrap: wrap;\s*align-items: center;\s*justify-content: space-between;/u);
    const view = read("../src/views/MemberSupportView.jsx");
    expect(view).toContain('<p className="member-support-handoff-filter__title">{copy.historyTitle}');
    expect(view).toContain('historyTitle: "Handoff history"');
    expect(view).toContain('historyTitle: "Historial de traspasos"');
  });

  it("lets Fern board lanes end with their cards and keeps timeline weekday letters on one line (U07-131, U07-R2-25)", () => {
    const css = read("../src/views/fernTaskWorkspace.css");
    expect(css).toContain('.tasks-screen[data-fern-work] .kan-viewstage[data-view="board"] > .kan-board { align-items: flex-start; }');
    expect(css).toContain(".sg-app--desktop .tasks-screen--desktop-work .kan-timeline__days > .kan-timeline__day { align-content: start;");
  });

  it("puts the removed count with the report's window label (U05-R2-36)", () => {
    const report = read("../src/views/TasksReport.jsx");
    const windowAt = report.indexOf('<p className="tasks-report__window">{windowLabel}</p>');
    const removedAt = report.indexOf('{t("tasks.reportRemoved"');
    expect(removedAt).toBeGreaterThan(windowAt);
    expect(removedAt).toBeLessThan(report.indexOf('<div className="tasks-summary"'));
  });

  it("gives the workload stats panels one height (U10-170, U10-173)", () => {
    expect(read("../src/views/workload-tabs.css")).toContain(".mwl-body > .mwl-statsgrid { align-items: stretch; }");
  });
});
