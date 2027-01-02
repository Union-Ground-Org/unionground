import { compareEventSchedule, eventDisplayDate, eventHasEnded, eventIsPast as sharedEventIsPast, eventModelLabels, eventOnGroupClock, eventTimingStatus } from '../../../../src/lib/eventModel.js';
export { nextMeetingEnd } from '../../../../src/lib/eventModel.js';
import type { LivedInEvent } from '../services/livedIn';
import { nativeUiSpanish, type NativeLanguage } from './nativeUiCopy';
import { mobileScreenFormatter } from './organizationRegionalFormats';
import type { StatusTone } from '../theme/statusRamp';

import { groupTimeZone } from '../../../../src/lib/zoneTime.js';
import type { GroupTimeZones } from '../services/groupTimeZones';

// The date and both ends of the range use the same clock. Preserve the
// native calendar wording and never attach a clock to a civil day.
function eventWhenIn(event: LivedInEvent, lang: NativeLanguage, zone: string): string {
  const date = eventDisplayDate(event) as Date;
  const locale = lang === 'es' ? 'es-US' : 'en-US';
  const timeZone = event.eventDate ? undefined : zone;
  const dateLabel = Number.isNaN(date.getTime())
    ? ''
    : mobileScreenFormatter(locale, { timeZone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(date);
  const { timeLabel } = eventModelLabels(event, lang, true, zone) as { timeLabel: string };
  return [dateLabel, timeLabel].filter(Boolean).join(' · ').replace(/[\u202f\u00a0]/g, ' ');
}

export function eventWhenLabel(event: LivedInEvent, lang: NativeLanguage = 'en', viewerZone: string = groupTimeZone(null), zones?: GroupTimeZones): string {
  const local = eventWhenIn(event, lang, viewerZone);
  if (event.eventDate || !zones?.released) return local;
  const chapter = zones.chapters.find((row) => row.chapterId === event.chapterID);
  if (!chapter?.timeZone || chapter.timeZone === viewerZone) return local;
  const host = eventWhenIn(event, lang, groupTimeZone(chapter));
  return host === local ? local : `${local} · ${host}`;
}

export function eventIsPast(event: LivedInEvent, nowMs = Date.now()): boolean {
  return Boolean(sharedEventIsPast(event, nowMs));
}

const EVENT_TIMING_LABELS = {
  underWay: { en: 'Under way', es: nativeUiSpanish['Meeting under way'] },
  ended: { en: 'Ended', es: nativeUiSpanish['Meeting ended'] },
  started: { en: 'Started', es: nativeUiSpanish['Meeting started'] },
};

export function eventTimingLabel(event: LivedInEvent, nowMs: number, language: NativeLanguage): string | null {
  const status = eventTimingStatus(event, nowMs);
  return status ? EVENT_TIMING_LABELS[status][language] : null;
}

// Upcoming events first in schedule order, then past events newest first, so a
// list never puts last month's meeting between two meetings still to come. The
// split sorts for itself rather than trusting the loader's order (#6996).
export function splitEventsByTime(events: readonly LivedInEvent[], nowMs = Date.now(), zones?: GroupTimeZones) {
  const upcoming: LivedInEvent[] = [];
  const recentlyEnded: LivedInEvent[] = [];
  const cancelledUpcoming: LivedInEvent[] = [];
  const past: LivedInEvent[] = [];
  const rows = events.map((event): LivedInEvent => eventOnGroupClock(event, zones, nowMs));
  for (const event of rows.sort(compareEventSchedule)) {
    if (eventIsPast(event, nowMs)) past.push(event);
    else if (event.cancelled) cancelledUpcoming.push(event);
    else if (eventHasEnded(event, nowMs)) recentlyEnded.push(event);
    else upcoming.push(event);
  }
  // Reversing also reverses ties, moving deadlines ahead of that day's meetings.
  if (zones?.released) past.sort((a, b) => compareEventSchedule(a, b, -1));
  else past.reverse();
  return { upcoming, recentlyEnded, cancelledUpcoming, past };
}

// Check-in runs from two hours before a meeting starts until four hours after
// (the window LiveEventsScreen has always used). After the window the row says
// so instead of dropping the control without a word.
export function eventCheckInClosed(event: LivedInEvent, nowMs = Date.now()): boolean {
  if (!event.checkInOffered || (event.eventKind ?? 'meeting') !== 'meeting' || event.checkedInAt) return false;
  const start = Date.parse(event.startsAt);
  return Number.isFinite(start) && nowMs > start + 4 * 60 * 60 * 1_000;
}

/**
 * #12808 (ios-advisor-430, ios-member-309; #13549): the event
 * card's pill tone. Cancelled and not going are neutral; checked in or going
 * ok. An unanswered meeting is due only where its RSVP buttons show (still
 * ahead, RSVPs open, not the staff Events desk); otherwise nothing is owed and
 * it is neutral. Deadlines and date-only entries keep the plain pill.
 */
export function eventStatusTone(event: Pick<LivedInEvent, 'cancelled' | 'eventKind' | 'checkedInAt' | 'rsvp' | 'rsvpOpen' | 'startsAt'>, nowMs: number, staffDesk: boolean): StatusTone | undefined {
  if (event.cancelled) return 'neutral';
  if (event.eventKind && event.eventKind !== 'meeting') return undefined;
  if (event.checkedInAt || event.rsvp === 'going') return 'ok';
  if (event.rsvp === 'not_going') return 'neutral';
  const rsvpButtonsShow = !staffDesk && event.rsvpOpen !== false && Date.parse(event.startsAt) > nowMs;
  return rsvpButtonsShow ? 'due' : 'neutral';
}
