// PERF-UNIONGROUND-STAFF-DESK-READS-AGAIN-ON-A-MOVE-TO-OR-FROM-A-NARROW-PAGE-20261125 (#10029).
// CPU profiles of the demo role switch (Nov 25, 2026, S7b) put most of its
// 1.8 to 2.7 s main-thread block in building a new Intl.DateTimeFormat for
// every event: dateTimeFormatCore and easternDay per label, and easternDay
// inside the event sort's comparator. Formatting through an existing formatter
// is cheap; constructing one is not. Shaping and sorting N events must build a
// bounded number of formatters, not a number that grows with N.
import { afterEach, describe, expect, it, vi } from "vitest";
import { dateTimeFormatCore } from "../src/lib/i18n/format.js";

const N = 300;
// Two hours apart from Nov 2, 2026: every event falls inside one month.
const START = Date.UTC(2026, 10, 2, 13, 0);
function meetingRows(count = N) {
  return Array.from({ length: count }, (_, index) => {
    const starts = new Date(START + ((index * 7919) % count) * 2 * 3600000);
    return {
      id: `event-${String(index).padStart(4, "0")}`, chapter_id: "chapter-1", title: `Meeting ${index}`,
      event_kind: "meeting", starts_at: starts.toISOString(), ends_at: new Date(starts.getTime() + 5400000).toISOString(),
      sort_at: starts.toISOString(),
    };
  });
}

// Each case imports the modules fresh, so no formatter kept by an earlier case
// is counted as free.
async function freshModules() {
  vi.resetModules();
  const eventModel = await import("../src/lib/eventModel.js");
  const memberApi = await import("../src/lib/memberApi.js");
  return { ...eventModel, fetchMemberEventsForChapter: memberApi.fetchMemberEventsForChapter };
}

function countConstructions() {
  const Native = Intl.DateTimeFormat;
  return vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (...args) { return new Native(...args); });
}

afterEach(() => { vi.restoreAllMocks(); });

describe("event shaping and sorting build a bounded number of date formatters", () => {
  it("shapes N timed meetings in both languages with a fixed number of formatters", async () => {
    const { eventIsPast, eventModelFields, eventModelLabels } = await freshModules();
    const rows = meetingRows();
    const spy = countConstructions();
    for (const lang of ["en", "es"]) {
      for (const row of rows) {
        const fields = { ...eventModelFields(row), startsAt: row.starts_at };
        eventModelLabels(fields, lang);
        eventIsPast(fields, START);
      }
    }
    // On Main each meeting built about eight formatters across the two languages (4,826 here).
    expect(spy.mock.calls.length).toBeLessThanOrEqual(12);
  });

  it("sorts N member events with a fixed number of formatters, not one per comparison", async () => {
    const { fetchMemberEventsForChapter } = await freshModules();
    const rows = meetingRows();
    const answer = { data: rows, error: null };
    const query = new Proxy(function q() {}, { get(_target, key) {
      if (key === "then") return (resolve, reject) => Promise.resolve(answer).then(resolve, reject);
      return () => query;
    } });
    const client = { from: () => query };
    const spy = countConstructions();
    const { data, error } = await fetchMemberEventsForChapter(client, "chapter-1", START - 365 * 86400000);
    expect(error).toBeNull();
    expect(data).toHaveLength(N);
    // On Main the comparator built two formatters per comparison (thousands here).
    expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
    // Still in schedule order.
    const starts = data.map((row) => Date.parse(row.starts_at));
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });
});

describe("the kept formatters and the keyed sort answer exactly as before", () => {
  const at = "2026-11-12T18:30:00Z";
  const event = { eventKind: "meeting", startsAt: at, endsAt: "2026-11-12T20:00:00Z", eventDate: null };

  it("keys the clock on the language's resolved locale: ['es'] reads as English, as dateTimeFormatCore reads it", async () => {
    const { eventModelLabels } = await freshModules();
    const clock = { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" };
    eventModelLabels(event, "es");
    expect(eventModelLabels(event, ["es"]).timeLabel.startsWith(dateTimeFormatCore(["es"], clock).format(new Date(at)))).toBe(true);
    expect(eventModelLabels(event, "es").timeLabel.startsWith(dateTimeFormatCore("es", clock).format(new Date(at)))).toBe(true);
  });

  it("keeps no formatter for a zone that is not a plain name: two zone objects keep their own zones", async () => {
    const { eventTimeZoneLabel } = await freshModules();
    const zone = (name) => ({ toString: () => name });
    expect(eventTimeZoneLabel(at, "en", zone("America/Chicago"))).toBe(eventTimeZoneLabel(at, "en", "America/Chicago"));
    expect(eventTimeZoneLabel(at, "en", zone("America/Denver"))).toBe(eventTimeZoneLabel(at, "en", "America/Denver"));
  });

  it("answers 0 for an unordered first event before reading the second, as before", async () => {
    const { compareEventSchedule } = await freshModules();
    expect(compareEventSchedule({ id: "no-start", startsAt: "not a date" }, null)).toBe(0);
  });

  it("sorts a list with a missing event or an empty slot the plain way, as before", async () => {
    const { compareEventSchedule, sortEventsBySchedule } = await freshModules();
    const [first, second] = meetingRows(2).map((row) => ({ ...row, startsAt: row.starts_at }));
    const withMissing = [second, undefined, first];
    expect(sortEventsBySchedule(withMissing)).toEqual([...withMissing].sort(compareEventSchedule));
    const withHole = [second, , first]; // eslint-disable-line no-sparse-arrays
    expect(sortEventsBySchedule(withHole)).toEqual([...withHole].sort(compareEventSchedule));
    expect(sortEventsBySchedule([second, first])).toEqual([second, first].sort(compareEventSchedule));
  });
});
