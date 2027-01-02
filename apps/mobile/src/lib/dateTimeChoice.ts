import { zonedDateTimeInputToIso, zonedDateTimeInputValue } from '../../../../src/lib/localDateTime.js';
import { formatZoneInstant, UNKNOWN_TIME_ZONE } from '../../../../src/lib/zoneTime.js';

/**
 * The iPhone's picker holds a day and a clock as two buttons, each with its own
 * popover, and reports every turn of a wheel. Whether a popover that has just
 * closed ends the choice: yes when nothing was chosen, and yes once the clock
 * was set. After a day alone the clock is still to come, so the picker stays.
 * The clock is the one the field shows: two zones change their clocks on
 * different days, so a day alone can move the phone's own hour.
 */
export function dateTimeChoiceEnds(openedAt: Date, chosen: Date | null, timeZone?: string): boolean {
  if (!chosen) return true;
  const clock = (at: Date) => (timeZone
    ? /\d{1,2}:\d{2}\s?[AP]M/u.exec(formatZoneInstant(at, 'en', timeZone) ?? '')?.[0]
    : `${at.getHours()}:${at.getMinutes()}`);
  return clock(openedAt) !== clock(chosen);
}

// Read the wall minute shown by the native picker. In a repeated hour both
// platforms must show and submit the later occurrence (time-zones-per-group).
export function pickedInstant(picked: Date, zone: string): Date | null {
  const iso = zonedDateTimeInputToIso(zonedDateTimeInputValue(picked, zone), zone);
  return iso ? new Date(iso) : null;
}

/**
 * The clock a time may be typed on. A group zone this phone does not know reads
 * as UTC on a screen; nobody types a time on that, so there is no clock.
 */
export function typingClock(zone: unknown): string | null {
  return typeof zone === 'string' && zone && zone !== UNKNOWN_TIME_ZONE ? zone : null;
}
