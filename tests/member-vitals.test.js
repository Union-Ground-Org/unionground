// #13173: the Vitals hero counts, shared by the website and the phone apps.
import { describe, expect, it } from "vitest";
import { meetingsVitals, surveysVitals, vitalsPercent, vitalsQuarter, vitalsQuarterStart, votesVitals } from "../src/lib/memberVitals.js";

const now = Date.parse("2026-12-09T15:00:00Z");

describe("the Vitals period", () => {
  it("is the Eastern calendar quarter", () => {
    expect(vitalsQuarter(now)).toBe("2026-Q4");
    // 11:30 PM ET on September 30 is still the third quarter in Eastern time.
    expect(vitalsQuarter("2026-10-01T03:30:00Z")).toBe("2026-Q3");
    expect(vitalsQuarter("2027-01-01T05:00:00Z")).toBe("2027-Q1");
    expect(vitalsQuarter(null)).toBeNull();
    expect(vitalsQuarter("not a date")).toBeNull();
    // The fourth quarter began at midnight Eastern on October 1.
    expect(vitalsQuarterStart(now)).toBe("2026-10-01T04:00:00.000Z");
  });
});

describe("the three counts", () => {
  it("counts past meetings this quarter that offered check-in, and the ones attended", () => {
    const meeting = { eventKind: "meeting", checkInOffered: true, cancelledAt: null };
    const events = [
      { ...meeting, id: "m1", startsAt: "2026-11-05T23:00:00Z", checkedIn: true },
      { ...meeting, id: "m2", startsAt: "2026-12-03T23:00:00Z", checkedIn: false },
      { ...meeting, id: "later", startsAt: "2026-12-20T23:00:00Z" },
      { ...meeting, id: "last-quarter", startsAt: "2026-09-10T23:00:00Z", checkedIn: true },
      { ...meeting, id: "cancelled", startsAt: "2026-11-12T23:00:00Z", cancelledAt: "2026-11-11T12:00:00Z" },
      { ...meeting, id: "no-check-in", startsAt: "2026-11-19T23:00:00Z", checkInOffered: false },
      { id: "rally", eventKind: "action", checkInOffered: true, startsAt: "2026-11-21T23:00:00Z", checkedIn: true },
    ];
    expect(meetingsVitals(events, now)).toEqual({ done: 1, total: 2 });
  });

  it("counts ballots closing this quarter or still open, and the ones cast", () => {
    const ballots = [
      { id: "b1", closesAt: "2026-11-01T12:00:00Z", closed: true, participated: true },
      { id: "b2", closesAt: "2026-12-15T12:00:00Z", closed: false, participated: false },
      { id: "b3", closesAt: "2027-01-10T12:00:00Z", closed: false, participated: true },
      { id: "old", closesAt: "2026-09-01T12:00:00Z", closed: true, participated: true },
    ];
    expect(votesVitals(ballots, now)).toEqual({ done: 2, total: 3 });
  });

  it("counts the surveys open now, and the ones answered", () => {
    const surveys = [
      { id: "s1", closesAt: "2026-12-31T12:00:00Z", answered: true },
      { id: "s2", closesAt: null, answered: false },
      { id: "closed-early", closesAt: "2026-12-31T12:00:00Z", closed: true, answered: true },
      { id: "closed-this-quarter", closesAt: "2026-11-01T12:00:00Z", answered: true },
    ];
    expect(surveysVitals(surveys, now)).toEqual({ done: 1, total: 2 });
  });

  it("says unread (null) when a source could not be read, and 0 of 0 for an empty period", () => {
    expect(meetingsVitals(null, now)).toBeNull();
    expect(votesVitals(null, now)).toBeNull();
    expect(surveysVitals(null, now)).toBeNull();
    expect(meetingsVitals([], now)).toEqual({ done: 0, total: 0 });
    expect(vitalsPercent({ done: 0, total: 0 })).toBe(0);
    expect(vitalsPercent({ done: 1, total: 3 })).toBe(33);
    expect(vitalsPercent(null)).toBe(0);
  });
});
