import { describe, expect, it } from "vitest";
import { numberFormat, regionalDatePattern, regionalDateTimeFormat } from "../src/lib/regionalFormats.js";
import { calendarMonthGrid, calendarWeekGrid } from "../src/lib/taskSchedule.js";

const settings = { country: "GB", dateOrder: "DMY", clock: "h23", weekStart: 7, weekendDays: [5, 6] };
const moment = new Date("2026-11-22T17:05:00Z");
const options = { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" };

describe("organization regional formats", () => {
  it("preserves US formats and takes the clock and date order from the active organization", () => {
    expect(regionalDateTimeFormat("en", options).format(moment)).toBe("11/22/2026, 5:05 PM");
    expect(regionalDateTimeFormat("en", options, settings).format(moment)).toBe("22/11/2026, 17:05");
  });

  it("formats an explicitly selected date order and uses the territory for numbers", () => {
    expect(regionalDateTimeFormat("en", options, { ...settings, country: "US" }).format(moment)).toBe("22/11/2026, 17:05");
    expect(regionalDateTimeFormat("en", options, { ...settings, dateOrder: "YMD" }).format(moment)).toBe("2026-11-22, 17:05");
    expect(numberFormat("en", { ...settings, country: "IN" }).format(1234567)).toBe("12,34,567");
    expect(numberFormat("en").format(1234567)).toBe("1,234,567");
    expect(["MDY", "DMY", "YMD", undefined].map(regionalDatePattern))
      .toEqual(["MM/DD/YYYY", "DD/MM/YYYY", "YYYY-MM-DD", "MM/DD/YYYY"]);
  });

  it("uses a configured Sunday-first week for both calendar scales", () => {
    expect(calendarWeekGrid("2026-11-22", settings.weekStart % 7)[0]).toBe("2026-11-22");
    expect(calendarMonthGrid("2026-11-22", settings.weekStart % 7)[0]).toBe("2026-11-01");
  });
});
