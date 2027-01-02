import { describe, expect, it } from "vitest";
import { chartSuggestion, recentChange } from "../src/features/pulse/pulseInsights.js";
import { boardLink } from "../src/features/pulse/pulseBoard.js";

function months(values) {
  return values.map((value, index) => ({ label: index < 4 ? "2025-" + String(9 + index).padStart(2, "0")
    : "2026-" + String(index - 3).padStart(2, "0"), value }));
}

describe("Pulse changes in closed months", () => {
  it("uses the six prior months across a year boundary, skipping the newest bucket", () => {
    const change = recentChange(months([58, 64, 61, 63, 60, 62, 96, 9000]));
    expect(change).toMatchObject({ current: { label: "2026-03", value: 96 }, median: 61.5, percent: 56, unusual: true, delta: 34 });
  });
  it("requires at least 25 percent but strictly more than three median deviations", () => {
    const normal = [100, 100, 100, 100, 100, 100];
    for (const [count, unusual] of [[124, false], [125, true], [75, true], [0, true]]) {
      expect(recentChange(months([...normal, count, 9999])).unusual).toBe(unusual);
    }
    expect(recentChange(months([90, 90, 90, 110, 110, 110, 130, 0])).unusual).toBe(false);
  });
  it("does not manufacture evidence from gaps, hidden inputs, short windows or zero baselines", () => {
    const input = months([80, 80, 80, 80, 80, 80, 120, 0]);
    expect(recentChange(input.slice(1)).unusual).toBeUndefined();
    expect(recentChange(months([0, 0, 0, 0, 0, 0, 120, 0])).median).toBeUndefined();
    for (const change of [{ hidden: true }, { value: null }, { label: "2026-13" }, { label: "2025-10" }]) {
      expect(recentChange(input.map((row, i) => i === 3 ? { ...row, ...change } : row))).toBeNull();
    }
  });
});

describe("Pulse linked card eligibility", () => {
  const spec = { measure: "meeting_turnout", period: "3m", breakdown: "unit" };
  const rows = [{ label: "First", value: 0 }, { label: "Second", value: 55 }];
  const figures = { rows, floor: 25, person: false };
  const card = { spec, figures, scope: "chapter", id: "sample" };
  it("matches the actual unit by name, never by position or another card's count", () => {
    const board = { setFilter(value) { board.filter = value; } };
    boardLink(board, card).select("Second");
    expect(boardLink(board, { ...card, figures: { ...figures, rows: [...rows].reverse() } }).index).toBe(0);
    for (const change of [{ level: "local" }, { unitID: "other" }, { period: "6m" }, { caseType: "Pay" }]) {
      expect(boardLink(board, { ...card, spec: { ...spec, ...change } }).index).toBeNull();
    }
    expect(boardLink(board, { ...card, figures: { ...figures, rows: [rows[1], rows[1]] } })).toBeNull();
    expect(boardLink(board, { ...card, scope: "personal" })).toBeNull();
  });
  it("never suggests a chart or links a blocked read", () => {
    for (const reason of ["locked", "unavailable", "withheld"]) {
      const blocked = { ...figures, [reason]: true };
      expect(chartSuggestion(spec, blocked)).toBeNull();
      expect(boardLink({}, { ...card, figures: blocked })).toBeNull();
    }
    expect(chartSuggestion(spec, figures)).toBe("bars");
    expect(boardLink({}, { ...card, figures: { ...figures, rows: [{ ...rows[0], hidden: true }, rows[1]] } })).toBeNull();
  });
});
