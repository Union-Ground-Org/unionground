// #12945 (U05-90, U05-R2-29..31): every icon-only pill in the Tasks pages
// names itself as a tooltip as well as to screen readers.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Tasks icon-only pills", () => {
  it("carry a title equal to their accessible name", () => {
    let count = 0;
    for (const file of ["src/views/TasksView.jsx", "src/views/KanbanCalendar.jsx"]) {
      const text = readFileSync(`${process.cwd()}/${file}`, "utf8");
      for (const match of text.matchAll(/<button\b[^>]*className="kan-pill kan-pill--icon"[^>]*>/gs)) {
        count += 1;
        const label = /aria-label=\{([^}]+\}?)\}/s.exec(match[0])?.[1];
        expect(label, file).toBeTruthy();
        expect(match[0], file).toContain(`title={${label}}`);
      }
    }
    expect(count).toBe(6);
  });
});
