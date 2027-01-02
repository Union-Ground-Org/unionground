import { localeFor, dateTimeFormatCore } from './i18n/format.js';
import { eventTypeText } from './i18n/eventTypes.js';
import { groupTimeZone, zoneDay, zoneLabel } from './zoneTime.js';

export function eventModelFields(row) {
  return {
    eventKind: row.event_kind ?? row.eventKind ?? 'meeting',
    eventDate: row.event_date ?? row.eventDate ?? null,
    endsAt: row.ends_at ?? row.endsAt ?? null,
    seriesId: row.series_id ?? row.seriesId ?? null,
    checkInOffered: (row.check_in_offered ?? row.checkInOffered) === true,
  };
}

// zoneDay caches its formatter per zone, including inside the comparator.
function eventDay(event, value) {
  return zoneDay(value, groupTimeZone(event.timeZone ?? event.time_zone)) ?? '';
}

// The list can load before the clocks. Rebuild from the original row, never
// from the viewer's clock: a public event can belong to another organization.
/**
 * @template {MemberEventWindow & {chapterId?: string|null, chapterID?: string|null}} T
 * @param {T} event
 * @param {{released: boolean, chapters?: {chapterId: string, timeZone?: string|null}[], organization?: {timeZone: string}} | undefined} zones
 * @param {number} nowMs
 */
export function eventOnGroupClock(event, zones, nowMs) {
  if (!zones?.released) return event;
  const chapterId = event.chapterId ?? event.chapterID;
  const chapter = zones.chapters?.find((row) => row.chapterId === chapterId);
  const clock = event.timeZone || (chapter && (chapter.timeZone ?? zones.organization?.timeZone));
  if (!clock) return event;
  const row = { ...event, timeZone: groupTimeZone(clock) };
  if (row.eventDate) row.isPast = eventIsPast(row, nowMs);
  return row;
}

export function eventDisplayDate(event) {
  return event.eventDate ? new Date(`${event.eventDate}T12:00:00`) : new Date(event.startsAt);
}
// The clock formatters here name their zone too, so each is kept per language
// and options. It sits here, not in i18n/format.js: that file counts toward the
// phone's shared-string byte budget, which has no room for it.
const zonedClockFormatters = new Map();
function zonedClock(lang, options) {
  // Only a plain zone name is kept; anything else is built as before.
  if (typeof options?.timeZone !== 'string') return dateTimeFormatCore(lang, options);
  const key = `${localeFor(lang)}|${JSON.stringify(options)}`;
  let formatter = zonedClockFormatters.get(key);
  if (!formatter) {
    if (zonedClockFormatters.size >= 64) zonedClockFormatters.clear();
    formatter = dateTimeFormatCore(lang, options);
    zonedClockFormatters.set(key, formatter);
  }
  return formatter;
}
// Keep timed date formatters per locale, zone and year option. A calendar
// date keeps its original calendar day.
const zonedDateLabelFormatters = new Map();
function dateLabelFormatter(lang, timeZone, includeYear) {
  const locale = localeFor(lang);
  const key = `${locale}|${timeZone}|${includeYear}`;
  const kept = timeZone && zonedDateLabelFormatters.get(key);
  if (kept) return kept;
  const formatter = new Intl.DateTimeFormat(locale, { timeZone, weekday: 'short', month: 'short', day: 'numeric', year: includeYear ? 'numeric' : undefined });
  if (timeZone) zonedDateLabelFormatters.set(key, formatter);
  return formatter;
}
/** @param {string | null} [displayTimeZone] */
export function eventModelLabels(event, lang = 'en', includeYear = false, displayTimeZone = null) {
  const timeZone = groupTimeZone(displayTimeZone);
  const date = eventDisplayDate(event);
  const dateLabel = Number.isNaN(date.getTime()) ? '' : dateLabelFormatter(lang, event.eventDate ? undefined : timeZone, includeYear).format(date);
  const kind = event.eventKind ?? 'meeting';
  const time = (value) => `${zonedClock(lang, { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(value))} ${zoneLabel(value, timeZone)}`; // zone-labelled
  const end = event.endsAt ? new Date(event.endsAt) : null;
  const sameDay = end && zoneDay(event.startsAt, timeZone) === zoneDay(event.endsAt, timeZone);
  const timeLabel = kind !== 'meeting' ? eventTypeText(lang, kind)
    : !event.startsAt || event.eventDate ? '' : `${time(event.startsAt)}${end ? ` – ${sameDay ? time(event.endsAt) : `${zonedClock(lang, { timeZone, month: 'short', day: 'numeric' }).format(end)}, ${time(event.endsAt)}`}` : ''}`;
  return { dateLabel, timeLabel, startsLabel: [dateLabel, timeLabel].filter(Boolean).join(' · ') };
}
// Authors can pass their explicitly named input zone; its wall-time
// conversion is independent of card presentation.
export function eventTimeZoneLabel(value, lang = 'en', timeZone = 'America/New_York') {
  const date = new Date(value ?? Date.now());
  if (Number.isNaN(date.getTime())) return '';
  return zonedClock(timeZone === 'America/New_York' ? 'en' : lang, { hour: 'numeric', timeZoneName: 'short', timeZone })
    .formatToParts(date).find((part) => part.type === 'timeZoneName')?.value ?? '';
}
// A draft schedule that is already behind the clock: a timed start before now,
// or a calendar date before today. Saving stays possible (a meeting can be
// recorded after the fact); the form warns first.
export function eventScheduleInPast({ eventKind = 'meeting', startsAt, eventDate }, nowMs = Date.now(), timeZone = groupTimeZone()) {
  if ((eventKind ?? 'meeting') === 'meeting') {
    const start = Date.parse(startsAt);
    return Number.isFinite(start) && start < nowMs;
  }
  if (!eventDate) return false;
  const today = zoneDay(nowMs, timeZone);
  return eventDate < today;
}
export function eventIsPast(event, nowMs = Date.now()) {
  if (event.eventDate) return event.eventDate < eventDay(event, nowMs);
  return new Date(event.endsAt ?? event.startsAt).getTime() < nowMs - 6 * 3600000;
}

/** @typedef {{eventDate?: string|null, eventKind?: string|null, startsAt?: string|null, endsAt?: string|null, timeZone?: string|null, timingStatus?: string|null, isPast?: boolean, cancelledAt?: string|null, cancelled?: boolean}} MemberEventWindow */

/** @param {MemberEventWindow} event */
function meetingEnd(event) {
  return !event.eventDate && (event.eventKind ?? 'meeting') === 'meeting' ? Date.parse(event.endsAt ?? '') : NaN;
}

// The archive's grace period keeps attendance available after the meeting.
// It doesn't make a meeting with a known end time an upcoming event.
/** @param {MemberEventWindow} event */
export function eventHasEnded(event, nowMs = Date.now()) {
  if (event.eventDate || (event.eventKind ?? 'meeting') !== 'meeting') return false;
  const end = meetingEnd(event);
  return Number.isFinite(end) ? end <= nowMs : event.timingStatus === 'ended';
}

// A known end wins over the start. Date-only events keep their existing
// calendar-day rule, and the attendance grace period does not extend reminders.
/** @param {MemberEventWindow|null|undefined} event */
export function eventHasPassed(event, nowMs = Date.now()) {
  if (!event) return false;
  if (event.eventDate) return (!event.timeZone && event.isPast === true) || eventIsPast(event, nowMs);
  if (event.isPast === true || eventHasEnded(event, nowMs)) return true;
  const end = Date.parse(event.endsAt ?? event.startsAt ?? '');
  return Number.isFinite(end) && end <= nowMs;
}

/** @param {MemberEventWindow|null|undefined} event */
export function isUpcomingMemberEvent(event, nowMs = Date.now()) {
  if (!event || event.cancelledAt != null || event.cancelled) return false;
  if (event.eventDate && event.timeZone) return !eventIsPast(event, nowMs);
  return event.isPast !== true && !eventHasEnded(event, nowMs);
}

/** @param {readonly MemberEventWindow[]} events @param {number} nowMs */
export function nextMeetingEnd(events, nowMs) {
  let next = Infinity;
  for (const event of events) {
    if (event.isPast === true || event.cancelledAt != null || event.cancelled) continue;
    const end = meetingEnd(event);
    if (end > nowMs && end < next) next = end;
  }
  return next;
}

/**
 * @param {{ startsAt?: string | null, endsAt?: string | null, eventDate?: string | null, eventKind?: string | null }} event
 * @param {number} nowMs
 * @returns {'underWay' | 'ended' | 'started' | null}
 */
export function eventTimingStatus(event, nowMs) {
  if (event.eventDate || (event.eventKind ?? 'meeting') !== 'meeting') return null;
  const startMs = Date.parse(event.startsAt ?? '');
  if (!Number.isFinite(nowMs) || !Number.isFinite(startMs) || nowMs <= startMs || eventIsPast(event, nowMs)) return null;
  if (event.endsAt == null) return 'started';
  const endMs = Date.parse(event.endsAt);
  if (!Number.isFinite(endMs)) return null;
  return nowMs < endMs ? 'underWay' : 'ended';
}

// #9560: whether an event ended at or after sinceMs. A date-only event ends with
// its calendar day, read the way eventIsPast reads it; a timed one at its end,
// or its start when it has none. Unlike eventIsPast it allows no six-hour
// grace, so callers ask it only about events eventIsPast already calls past.
export function eventEndedSince(event, sinceMs) {
  if (event.eventDate) return event.eventDate >= eventDay(event, sinceMs);
  return new Date(event.endsAt ?? event.startsAt).getTime() >= sinceMs;
}

// Calendar dates have no instant. Compare each host's calendar day first, then
// timed meetings within the day, with date-only items at the end of that day.
function scheduleKey(event) {
  const explicit = event.eventDate ?? event.event_date;
  const start = event.startsAt ?? event.starts_at;
  const startMs = Date.parse(start);
  return {
    unordered: !event.eventDate && !event.event_date && !Number.isFinite(startMs),
    day: explicit || eventDay(event, start),
    dated: Boolean(explicit),
    startMs,
    id: String(event.id),
  };
}
function compareScheduleKeys(a, b, direction) {
  if (a.unordered || b.unordered) return 0;
  return a.day.localeCompare(b.day) * direction || Number(a.dated) - Number(b.dated)
    || (a.dated ? 0 : (a.startMs - b.startMs) * direction)
    || a.id.localeCompare(b.id);
}
export function compareEventSchedule(a, b, direction = 1) {
  // An unordered first event answers 0 before the second is read, as before.
  const first = scheduleKey(a);
  if (first.unordered) return 0;
  return compareScheduleKeys(first, scheduleKey(b), direction);
}
// The same order as sort(compareEventSchedule), with each event's key read
// once before sorting rather than twice in every comparison. A list
// with an empty slot or a missing event takes the plain sort, as before.
export function sortEventsBySchedule(events, direction = 1) {
  for (let index = 0; index < events.length; index += 1) {
    if (!(index in events) || events[index] == null) return [...events].sort((a, b) => compareEventSchedule(a, b, direction));
  }
  const keys = new Map(events.map((event) => [event, scheduleKey(event)]));
  return [...events].sort((a, b) => compareScheduleKeys(keys.get(a), keys.get(b), direction));
}
