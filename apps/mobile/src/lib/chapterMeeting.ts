// BUG-UG-NATIVE-OFFICERS-CANNOT-INVITE-SCHEDULE-OR-DRAFT-ON-THE-PHONE-20261118
// (#9099, part 1 of 4): a chapter officer schedules a chapter meeting from the
// phone's Events desk through the RPC the website's event form calls
// (src/lib/memberApi.js createAdminEvent -> create_member_event_model). The
// limits below are that RPC's own; the server checks them again with the role.
import { oneParagraph } from '../../../../src/lib/eventSummary.js';
import { EVENT_FORM_LIMITS } from '../../../../src/lib/eventFormLimits.js';
import { meetingRepeatDates, meetingRepeatProblem, meetingRepeatRpcArgs, type MeetingRepeatProblem } from '../../../../src/lib/meetingRepeat.js';
import { groupTimeZone, wallClockMillis, zoneDay, zoneWallClockInstant } from '../../../../src/lib/zoneTime.js';

export type MeetingDraft = {
  title: string;
  startsAt: Date;
  lengthMinutes: number;
  location: string;
  summary: string;
  checkIn: boolean;
  occurrences?: string;
  repeatFrequency?: 'monthly' | 'weekly' | 'monthly_nth_weekday';
  repeatInterval?: string;
  repeatThrough?: string | null;
};

export type MeetingProblem = 'title' | 'location' | 'summary' | 'past' | MeetingRepeatProblem | null;

export const MEETING_STEP_MINUTES = 15;
export const MEETING_MIN_LENGTH = 15;
export const MEETING_MAX_LENGTH = 12 * 60;
export const MEETING_OCCURRENCES = EVENT_FORM_LIMITS.occurrences;
export const MEETING_TIME_ZONE: string = groupTimeZone(null);
const CONTROL = /[\u0000-\u001f\u007f]/;
// The website's check-in code alphabet (src/components/EventAuthoringCard.jsx).
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Tomorrow at 6:00 PM on the chapter clock. */
export function defaultMeetingStart(now: Date, zone = MEETING_TIME_ZONE): Date {
  const start = new Date(wallClockMillis(now.getTime(), zone));
  start.setUTCDate(start.getUTCDate() + 1);
  start.setUTCHours(18, 0, 0, 0);
  return zoneWallClockInstant(start.getTime(), zone);
}

export function emptyMeetingDraft(now: Date, zone = MEETING_TIME_ZONE): MeetingDraft {
  return { title: '', startsAt: defaultMeetingStart(now, zone), lengthMinutes: 60, location: '', summary: '', checkIn: true };
}

/** Moves the day and keeps the wall-clock time, across a daylight-saving change too. */
export function stepMeetingDay(start: Date, days: number, zone = MEETING_TIME_ZONE): Date {
  const next = new Date(wallClockMillis(start.getTime(), zone));
  next.setUTCDate(next.getUTCDate() + days);
  return zoneWallClockInstant(next.getTime(), zone);
}

export function stepMeetingTime(start: Date, steps: number, zone = MEETING_TIME_ZONE): Date {
  const delta = steps * MEETING_STEP_MINUTES * 60_000;
  const next = zoneWallClockInstant(wallClockMillis(start.getTime(), zone) + delta, zone);
  // A skipped wall time resolves forward. Skip the gap in the other
  // direction when the "Start earlier" control steps back across it.
  return delta < 0 && next >= start ? new Date(start.getTime() + delta) : next;
}

export function stepMeetingLength(minutes: number, steps: number): number {
  return Math.min(MEETING_MAX_LENGTH, Math.max(MEETING_MIN_LENGTH, minutes + steps * MEETING_STEP_MINUTES));
}

function textFits(value: string, min: number, max: number): boolean {
  const text = value.trim();
  return text.length >= min && text.length <= max && !CONTROL.test(text);
}

export function previewMeetingDates(draft: MeetingDraft, language: 'en' | 'es', zone = MEETING_TIME_ZONE): string | null {
  return meetingRepeatDates(draft.startsAt, draft, zone, language, draft.repeatFrequency !== 'monthly' && draft.repeatFrequency !== undefined);
}

/** The first field the server would refuse, so the phone names it before sending. */
export function meetingDraftProblem(draft: MeetingDraft, now: Date, zone = MEETING_TIME_ZONE): MeetingProblem {
  if (!textFits(draft.title, 3, 120)) return 'title';
  if (!(draft.startsAt.getTime() > now.getTime())) return 'past';
  const repeatProblem = meetingRepeatProblem(draft, draft.startsAt, zone);
  if (repeatProblem) return repeatProblem;
  if (!textFits(draft.location, 1, 120)) return 'location';
  // A summary is one paragraph, as on the website (src/lib/eventSummary.js):
  // line breaks and pasted control characters become one space.
  if (!textFits(oneParagraph(draft.summary), 1, 500)) return 'summary';
  return null;
}

/** `SG-` and six characters, as the website generates (the RPC takes SG-[0-9A-Z]{3,12}). */
export function meetingCheckInCode(bytes: Uint8Array): string {
  return `SG-${Array.from(bytes.slice(0, 6), (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('')}`;
}

/** An event id the RPC accepts (^[a-z0-9][a-z0-9-]{2,63}$): the meeting's day plus random letters. */
export function meetingEventId(start: Date, bytes: Uint8Array, zone = MEETING_TIME_ZONE): string {
  const day = zoneDay(start, zone)?.replaceAll('-', '');
  const suffix = Array.from(bytes.slice(0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `meeting-${day}-${suffix}`;
}

export type CreateMeetingArgs = {
  p_id: string;
  p_title: string;
  p_starts_at: string;
  p_location: string;
  p_summary: string;
  p_check_in_code: string | null;
  p_is_public: false;
  p_is_public_across_agencies: false;
  p_kind: 'meeting';
  p_event_date: null;
  p_ends_at: string;
  p_occurrences: number | null;
  p_timezone: string;
  p_repeat_frequency?: 'weekly' | 'monthly_nth_weekday';
  p_repeat_interval?: number;
  p_repeat_through?: string;
};

/** A meeting or series visible to the chapter only. */
export function createMeetingArgs(draft: MeetingDraft, id: string, checkInCode: string | null, timezone: string): CreateMeetingArgs {
  return {
    p_id: id,
    p_title: draft.title.trim(),
    p_starts_at: draft.startsAt.toISOString(),
    p_location: draft.location.trim(),
    p_summary: oneParagraph(draft.summary).trim(),
    p_check_in_code: draft.checkIn ? checkInCode : null,
    p_is_public: false,
    p_is_public_across_agencies: false,
    p_kind: 'meeting',
    p_event_date: null,
    p_ends_at: new Date(draft.startsAt.getTime() + draft.lengthMinutes * 60_000).toISOString(),
    ...meetingRepeatRpcArgs(draft),
    p_timezone: timezone || MEETING_TIME_ZONE,
  };
}
