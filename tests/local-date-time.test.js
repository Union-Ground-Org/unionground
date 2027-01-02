import { describe, expect, it } from "vitest";
import { zonedDateTimeInputToIso, zonedDateTimeInputValue } from "../src/lib/localDateTime.js";

const EASTERN = "America/New_York";

describe("zonedDateTimeInputToIso", () => {
  it("returns null for empty or unparseable input and unknown zones", () => {
    expect(zonedDateTimeInputToIso("", EASTERN)).toBeNull();
    expect(zonedDateTimeInputToIso(null, EASTERN)).toBeNull();
    expect(zonedDateTimeInputToIso("2026-08-29 09:00", EASTERN)).toBeNull();
    expect(zonedDateTimeInputToIso("2026-08-29T09:00", "")).toBeNull();
    expect(zonedDateTimeInputToIso("2026-08-29T09:00", "Not/A_Zone")).toBeNull();
  });

  it("reads Eastern daylight and standard wall time", () => {
    expect(zonedDateTimeInputToIso("2026-08-29T09:00", EASTERN)).toBe("2026-08-29T13:00:00.000Z");
    expect(zonedDateTimeInputToIso("2026-01-15T09:00", EASTERN)).toBe("2026-01-15T14:00:00.000Z");
    expect(zonedDateTimeInputToIso("2026-08-29T09:00:30", EASTERN)).toBe("2026-08-29T13:00:30.000Z");
  });

  it("reads other named zones, including a half-hour offset", () => {
    expect(zonedDateTimeInputToIso("2026-08-29T09:00", "America/Chicago")).toBe("2026-08-29T14:00:00.000Z");
    expect(zonedDateTimeInputToIso("2026-08-29T09:00", "Asia/Kolkata")).toBe("2026-08-29T03:30:00.000Z");
  });

  it.each(["02:00", "02:30", "02:59:59"])("refuses nonexistent Eastern spring-forward time %s", (time) => {
    expect(zonedDateTimeInputToIso(`2026-03-08T${time}`, EASTERN)).toBeNull();
  });

  it.each([
    "2026-02-29T09:00", "2026-02-30T09:00", "2026-04-31T09:00",
    "2026-00-15T09:00", "2026-13-15T09:00", "2026-01-00T09:00", "2026-01-32T09:00",
    "2026-01-15T24:00", "2026-01-15T25:00", "2026-01-15T09:60", "2026-01-15T09:00:60",
    "0000-01-15T09:00",
  ])("refuses impossible civil components in %s", (input) => {
    expect(zonedDateTimeInputToIso(input, EASTERN)).toBeNull();
  });

  it("preserves valid wall times immediately before and after the Eastern gap", () => {
    expect(zonedDateTimeInputToIso("2026-03-08T01:59:59", EASTERN)).toBe("2026-03-08T06:59:59.000Z");
    expect(zonedDateTimeInputToIso("2026-03-08T03:00", EASTERN)).toBe("2026-03-08T07:00:00.000Z");
  });

  // #9446 part 5: a wall time that comes twice is the later instant (standard
  // time), as Postgres reads it; both answers were checked on a database:
  // '2026-11-01 01:30' at America/New_York is 06:30Z and '2026-04-05 02:30' at
  // Australia/Sydney is 2026-04-04 16:30Z.
  it("reads a repeated fall-back time as the later instant, as Postgres does", () => {
    expect(zonedDateTimeInputToIso("2026-11-01T01:30", EASTERN)).toBe("2026-11-01T06:30:00.000Z");
    expect(zonedDateTimeInputToIso("2026-04-05T02:30", "Australia/Sydney")).toBe("2026-04-04T16:30:00.000Z");
    expect(zonedDateTimeInputToIso("2026-10-25T02:30", "Europe/Berlin")).toBe("2026-10-25T01:30:00.000Z");
    expect(zonedDateTimeInputToIso("2026-04-05T01:45", "Australia/Lord_Howe")).toBe("2026-04-04T15:15:00.000Z");
  });

  it("keeps the times either side of a repeated hour on their one instant", () => {
    expect(zonedDateTimeInputToIso("2026-11-01T00:59", EASTERN)).toBe("2026-11-01T04:59:00.000Z");
    expect(zonedDateTimeInputToIso("2026-11-01T02:00", EASTERN)).toBe("2026-11-01T07:00:00.000Z");
    expect(zonedDateTimeInputToIso("2026-04-05T01:59", "Australia/Sydney")).toBe("2026-04-04T14:59:00.000Z");
    expect(zonedDateTimeInputToIso("2026-04-05T03:00", "Australia/Sydney")).toBe("2026-04-04T17:00:00.000Z");
  });

  it.each([
    ["2026-03-08T02:30", EASTERN],
    ["2026-10-04T02:30", "Australia/Sydney"],
  ])("still refuses the skipped spring-forward time %s in %s", (input, zone) => {
    expect(zonedDateTimeInputToIso(input, zone)).toBeNull();
  });

  it("handles leap days, midnight, seconds and years below 100 without normalization", () => {
    expect(zonedDateTimeInputToIso("2028-02-29T00:00:30", "Asia/Kolkata")).toBe("2028-02-28T18:30:30.000Z");
    expect(zonedDateTimeInputToIso("0099-02-28T00:00", "UTC")).toBe("0099-02-28T00:00:00.000Z");
  });

  it("refuses a half-hour DST gap and a skipped calendar day", () => {
    expect(zonedDateTimeInputToIso("2026-10-04T02:15", "Australia/Lord_Howe")).toBeNull();
    expect(zonedDateTimeInputToIso("2011-12-30T12:00", "Pacific/Apia")).toBeNull();
    expect(zonedDateTimeInputToIso("2026-10-04T02:30", "Australia/Lord_Howe")).toBe("2026-10-03T15:30:00.000Z");
  });

  it("ignores the process zone", () => {
    const prior = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
    try {
      expect(zonedDateTimeInputToIso("2026-08-29T09:00", EASTERN)).toBe("2026-08-29T13:00:00.000Z");
      expect(zonedDateTimeInputToIso("2026-01-15T09:00", EASTERN)).toBe("2026-01-15T14:00:00.000Z");
    } finally {
      if (prior === undefined) delete process.env.TZ;
      else process.env.TZ = prior;
    }
  });
});

// Ledger 1482: the schedule field's minimum is written in the zone the list
// shows, and reading it back gives the same instant.
describe("zonedDateTimeInputValue", () => {
  it("writes an instant as the named zone's wall clock, the inverse of zonedDateTimeInputToIso", () => {
    expect(zonedDateTimeInputValue("2099-08-12T16:30:00.000Z", EASTERN)).toBe("2099-08-12T12:30");
    expect(zonedDateTimeInputValue(new Date("2099-01-12T16:30:00.000Z"), EASTERN)).toBe("2099-01-12T11:30");
    expect(zonedDateTimeInputValue("2099-08-12T16:30:00.000Z", "America/Los_Angeles")).toBe("2099-08-12T09:30");
    expect(zonedDateTimeInputToIso(zonedDateTimeInputValue("2099-08-12T16:30:00.000Z", EASTERN), EASTERN)).toBe("2099-08-12T16:30:00.000Z");
  });

  it("is empty for an unreadable instant, a missing zone or an unknown zone", () => {
    expect(zonedDateTimeInputValue("not a date", EASTERN)).toBe("");
    expect(zonedDateTimeInputValue("2099-08-12T16:30:00.000Z", "")).toBe("");
    expect(zonedDateTimeInputValue("2099-08-12T16:30:00.000Z", "Not/A_Zone")).toBe("");
  });
});
