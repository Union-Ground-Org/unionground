// UX-UG-AUDIT-WEB-STATUSES-LOOK-ALIKE-20261207 (#12826): task list
// rows are not tinted by status (U07-144), and an overdue deadline row has
// one red mark, its Overdue word, not a red date as well (U05-66, U05-70).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(path, "utf8");

describe("task status rows", () => {
  it("gives list rows no per-status tint: no status class, and no rule left for one", () => {
    const row = read("src/components/TrackerRow.jsx");
    expect(row).toContain('<article className="kan-listrow sg-tracker-row" data-status={task.status}>');
    expect(row).not.toMatch(/kan-listrow--\$\{/u);
    expect(read("src/styles.css")).not.toMatch(/\.kan-listrow--(?:backlog|to_do|in_progress|needs_review|done)\b/u);
  });

  it("paints only an overdue row's Overdue word red", () => {
    expect(read("src/styles.css")).not.toContain('.tasks-work-row[data-urgency="overdue"] > time');
    expect(read("src/styles.css")).toContain('.tasks-work-row[data-urgency="overdue"] .tasks-work-row__urgency {');
    expect(read("src/views/TaskDeadlinesView.jsx")).toContain('import "./taskDeadlines.css";');
  });
});
