import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoShiftDays, shiftDemoDates, shiftDemoDay } from "./fixtures/retired-pre-bot/src/data/demoDates.js";

const ANCHOR = "2026-08-24T12:00:00Z";
const moved = (value, days) => shiftDemoDates({ value }, days, ANCHOR).value;

describe("the demo's dates follow today", () => {
  beforeEach(() => { vi.useFakeTimers({ now: new Date("2027-01-02T18:00:00Z"), toFake: ["Date"] }); });
  afterEach(() => { vi.useRealTimers(); vi.resetModules(); });

  it("moves by whole days from the written day to today", () => {
    expect(demoShiftDays(ANCHOR, new Date(2026, 7, 24, 23, 59))).toBe(0);
    expect(demoShiftDays(ANCHOR, new Date(2026, 7, 25, 0, 1))).toBe(1);
    expect(demoShiftDays(ANCHOR, new Date(2027, 0, 2, 13))).toBe(131);
  });

  it.each([
    ["2026-08-12", "2026-12-21"],
    ["2026-07-21T10:00:00-04:00", "2026-11-29T10:00:00-04:00"],
    ["Thu, Jul 30", "Tue, Dec 8"],
    ["Closes Mon, Aug 31 · 7:59 PM", "Closes Sat, Jan 9 · 7:59 PM"],
    ["May 4, 2026", "Sep 12, 2026"],
    ["2026-Q2", "2026-Q4"],
    ["Prepare August campaign meeting", "Prepare January campaign meeting"],
    ["You may go in March", "You may go in March"],
    ["evt-2026-chapter-meeting", "evt-2026-chapter-meeting"],
  ])("moves %s to %s", (written, today) => {
    expect(moved(written, 131)).toBe(today);
    expect(moved(written, 0)).toBe(written);
  });

  it("leaves a date that already counts from today, and the words beside it", () => {
    const event = { startsAt: "2027-01-11T18:00:00.000Z", dateLabel: "Mon, Jan 11" };
    expect(shiftDemoDates({ event }, 131, ANCHOR, new Set([event.startsAt])).event).toEqual(event);
  });

  it("gives the lead's desk open issues that are not all overdue", async () => {
    vi.resetModules();
    const { fallbackData, relativeDemoDates } = await import("./fixtures/retired-pre-bot/src/data/fallback.js");
    const { DEMO_SEED_PROFILE, seedDemoData } = await import("./fixtures/retired-pre-bot/src/data/demoSeed.js");
    const days = demoShiftDays(DEMO_SEED_PROFILE.anchorDate);
    const seeded = seedDemoData(shiftDemoDates(fallbackData, days, ANCHOR, relativeDemoDates), { anchorDate: `${shiftDemoDay("2026-08-24", days)}T12:00:00Z` });
    const open = seeded.coordinatorDesk.cases.filter((item) => item.status === "active" && item.deadline);
    const overdue = open.filter((item) => item.deadline < "2027-01-02");
    expect(open.length).toBeGreaterThan(20);
    expect(overdue.length).toBeLessThan(open.length / 2);
    expect(seeded.coordinatorDesk.cases).toHaveLength(seedDemoData(fallbackData).coordinatorDesk.cases.length);
  });
});
