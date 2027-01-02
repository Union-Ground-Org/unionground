import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UG-AUDIT-WEB-CONTENT-CUT-OFF-MORE-PAGES-20261208 (#13072, area
// "tasks board", findings U07-129 and U07-139): the Tasks board hides its
// scrollbar, so its last lane was cut at the right edge ("Call this month's
// new hires b") with nothing saying more lanes follow. The board marks
// data-more-end while it can scroll further right, and that edge fades, as
// the Home chip row and the inbox quick filters already do. Measured in a browser
// (steward, /m/tasks, 1280 px): 1,708 px of lanes in a 930 px
// board start marked and faded; scrolled to the end, the mark and the fade go;
// scrolled back, they return.
describe("the Tasks board's right edge", () => {
  const board = readFileSync("src/views/KanbanBoard.jsx", "utf8");
  const sheet = readFileSync("src/styles.css", "utf8");

  it("is marked while more lanes lie to the right, from the board's own scroll geometry", () => {
    expect(board).toContain('data-more-end={moreEnd || undefined}');
    expect(board.match(/setMoreEnd\(board\.scrollLeft \+ board\.clientWidth < board\.scrollWidth - 2\)/gu)).toHaveLength(2);
    expect(board).toContain('board.addEventListener("scroll", measure, { passive: true });');
    expect(board).toContain("new ResizeObserver(measure)");
  });

  it("fades while marked, and the scrollbar stays hidden", () => {
    expect(sheet).toContain(".kan-board[data-more-end] { -webkit-mask-image: linear-gradient(90deg, #000 calc(100% - 30px), transparent); mask-image: linear-gradient(90deg, #000 calc(100% - 30px), transparent); }");
    expect(sheet).toMatch(/\.kan-board \{[^}]*scrollbar-width: none;/u);
  });
});
