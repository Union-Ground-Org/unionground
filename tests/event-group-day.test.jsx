import { act, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { eventEndedSince, eventHasPassed, eventIsPast, sortEventsBySchedule } from "../src/lib/eventModel.js";
import { memberDataInLanguage } from "../src/lib/memberApi.js";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { EventsView } from "../src/views/EventsView.jsx";
import { EventAuthoringCard } from "../src/components/EventAuthoringCard.jsx";
import { splitEventsByTime } from "../apps/mobile/src/lib/eventWhen.ts";

const zones = normalizeGroupTimeZones({
  released: true, organization: { timeZone: "Europe/Berlin" },
  chapters: [
    { chapterId: "west", timeZone: "America/Los_Angeles" },
    { chapterId: "east", timeZone: "Asia/Tokyo" },
  ],
  memberClock: { chapterId: "west", timeZone: "Asia/Kathmandu" },
});
const deadline = { id: "due", title: "Sunday deadline", chapterId: "west", eventKind: "deadline", eventDate: "2026-03-08" };
const meeting = { id: "late", title: "Late meeting", chapterId: "west", eventKind: "meeting", startsAt: "2026-03-09T06:45:00Z" };
const before = Date.parse("2026-03-09T06:30:00Z");
const ids = (rows) => rows.map((row) => row.id);
const phone = ({ chapterId, ...event }) => ({ ...event, chapterID: chapterId });

afterEach(() => vi.useRealTimers());

it.each([
  ["America/Los_Angeles", "2026-03-08", "2026-03-09T07:00:00Z"],
  ["America/Los_Angeles", "2026-11-01", "2026-11-02T08:00:00Z"],
  ["Asia/Tokyo", "2026-03-09", "2026-03-09T15:00:00Z"],
])("changes archive, recent history and reminder eligibility together in %s on %s", (timeZone, eventDate, end) => {
  const event = { ...deadline, eventDate, timeZone };
  const midnight = Date.parse(end);
  expect(eventIsPast(event, midnight - 1)).toBe(false);
  expect(eventHasPassed(event, midnight - 1)).toBe(false);
  expect(eventEndedSince(event, midnight - 1)).toBe(true);
  expect(eventIsPast(event, midnight)).toBe(true);
  expect(eventHasPassed(event, midnight)).toBe(true);
  expect(eventEndedSince(event, midnight)).toBe(false);
});

it("orders a raw meeting before its own day's deadline in both directions", () => {
  const day = { id: "due", event_date: deadline.eventDate };
  const timed = { id: "late", starts_at: meeting.startsAt, time_zone: "America/Los_Angeles" };
  const next = { id: "next", event_date: "2026-03-09" };
  expect(ids(sortEventsBySchedule([next, day, timed]))).toEqual(["late", "due", "next"]);
  expect(ids(sortEventsBySchedule([day, timed, next], -1))).toEqual(["next", "late", "due"]);
});

it("replaces the web snapshot's Eastern grouping and order when the host clocks arrive", () => {
  vi.useFakeTimers({ now: before });
  const data = { events: [{ ...deadline, isPast: true }, meeting] };
  expect(memberDataInLanguage(data, "en", { released: false }).events).toBe(data.events);
  const { events } = memberDataInLanguage(data, "es", zones);
  expect(ids(events)).toEqual(["late", "due"]);
  expect(events[1].isPast).toBe(false);
  expect(data.events[0].isPast).toBe(true);
});

it.each(["en", "es"])("moves an open web list at Los Angeles midnight, not the viewer's (%s)", (lang) => {
  vi.useFakeTimers({ now: before });
  const data = { member: { chapterId: "west" }, events: [{ ...deadline, isPast: true }, meeting] };
  const page = render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ zones, ready: true }}>
    <EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} />
  </GroupTimeZonesProvider></LanguageProvider>);
  expect(page.container.querySelector(".mevents-history")).toBeNull();
  expect(page.container).toHaveTextContent(deadline.title);
  act(() => vi.advanceTimersByTime(30 * 60_000));
  expect(page.container.querySelector(".mevents-history")).toHaveTextContent(deadline.title);
});

it("keeps a staff deadline out of Past until the desk chapter's day ends", () => {
  vi.useFakeTimers({ now: before });
  const page = render(<LanguageProvider lang="en"><GroupTimeZonesProvider value={{ zones, ready: true }}>
    <EventAuthoringCard events={[{ ...deadline, chapterId: undefined }]} chapterId="west" api={{}} onNotice={vi.fn()} reload={vi.fn()} />
  </GroupTimeZonesProvider></LanguageProvider>);
  expect(page.container).toHaveTextContent(deadline.title);
  expect(page.queryByRole("button", { name: "Hide past meetings" })).toBeNull();
  act(() => vi.advanceTimersByTime(30 * 60_000));
  expect(page.getByRole("button", { name: "Hide past meetings" })).toBeVisible();
});

it("splits the phone list by each chapter and keeps the old split while held", () => {
  const rows = [phone(deadline), phone(meeting), phone({ ...deadline, chapterId: "east", id: "tokyo" })];
  expect(ids(splitEventsByTime(rows, before, { released: false }).past)).toEqual(["tokyo", "due"]);
  const split = splitEventsByTime(rows, before, zones);
  expect(ids(split.upcoming)).toEqual(["late", "due"]);
  expect(ids(split.past)).toEqual(["tokyo"]);
  expect(eventHasPassed(split.upcoming[1], before)).toBe(false);
  expect(ids(splitEventsByTime(rows, Date.parse("2026-03-09T07:00:00Z"), zones).past)).toEqual(["due", "tokyo"]);
  const history = splitEventsByTime(rows, Date.parse("2026-03-10T07:00:00Z"), zones);
  expect(ids(history.past)).toEqual(["late", "due", "tokyo"]);
});

it("does not lend the reader's or organization's clock to a campaign outside the zone list", () => {
  const outside = phone({ ...deadline, chapterId: "outside" });
  const stillSunday = Date.parse("2026-03-09T02:00:00Z");
  expect(splitEventsByTime([outside], stillSunday, zones).upcoming).toEqual([outside]);
});
