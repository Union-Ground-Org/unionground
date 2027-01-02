// UX-UNIONGROUND-AUDIT-WEB-STATUSES-LOOK-ALIKE-20261207 (record 12826,
// U08-R2-17): on the Fern events calendar a day already gone is dimmed, so it
// no longer looks like a day still ahead. The rule lives in the calendar's
// own lazy sheet, and the selected day keeps its own look (its rule follows).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Fern calendar past days", () => {
  it("dims a past day's tile and number in fern-calendar.css, ahead of the selected-day rule", () => {
    const sheet = readFileSync("src/alt/fern-calendar.css", "utf8");
    const past = sheet.indexOf(".fern-calendar .ug-cal-day.ug-past {");
    expect(past).toBeGreaterThan(-1);
    expect(sheet.slice(past, sheet.indexOf("}", past))).toMatch(/background: var\(--sg-light-card\);/u);
    expect(sheet).toMatch(/\.fern-calendar \.ug-past \.fern-calendar__number \{\s*color: var\(--sg-light-ink-2\);/u);
    expect(sheet.indexOf('.fern-calendar .ug-cal-day[aria-pressed="true"] {')).toBeGreaterThan(past);
    expect(readFileSync("src/alt/AltCalendar.jsx", "utf8")).toContain('time < today ? "ug-past" : ""');
  });
});
