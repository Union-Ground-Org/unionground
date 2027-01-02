// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-ALIGNMENT-GRIDS-20261207 (#12848), area 5: Advisor
// and President pages. Measured in the preview at 1440 wide (Fern):
// - U04-188, U04-191: VP priority titles started at x 431 after "Vote" and
//   434 after "Pulse" (518 after "Organization survey" in the audit); every
//   title now starts at 536, after a fixed kind column.
// - U07-R2-34: on Advisor appointments, Details sat 110px further left on
//   rows that offer Reassign; it is now the group's last button, at x 1255
//   on every row with or without Reassign.
// (U07-177 and U04-R2-23, the leadership rosters, and U04-171, the VP member
// directory, are closed with area 4's roster and directory rules.)
// jsdom has no layout, so the causes are pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("alignment: Advisor and President pages", () => {
  it("gives the VP priority rows a fixed kind column, so titles share one edge (U04-188, U04-191)", () => {
    const css = read("../src/views/vpPriorities.css");
    expect(css).toContain(".vp-priority-row { display: grid; grid-template-columns: 10rem minmax(0, 1fr) auto; align-items: center;");
    const view = read("../src/views/VpView.jsx");
    expect(view).toContain('import "./vpPriorities.css";');
    expect(view).toContain('<div key={item.id} className="vp-priority-row">');
    expect(view).not.toMatch(/className="vp-priority-row" style=/u);
    expect(read("../src/styles.css")).not.toContain(".vp-priority-row {");
  });

  it("keeps Details on the right edge of every appointment row (U07-R2-34)", () => {
    const panel = read("../src/components/ChapterAppointmentsPanel.jsx");
    const actions = panel.slice(panel.indexOf('<div className="chapter-appts__row-actions">'));
    expect(actions.indexOf('className="chapter-appts__reassign"')).toBeGreaterThan(0);
    expect(actions.indexOf('className="chapter-appts__details"')).toBeGreaterThan(actions.indexOf('className="chapter-appts__reassign"'));
  });
});
