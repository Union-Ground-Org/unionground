import { CHECKIN_TOKEN_ALPHABET } from '../../../../src/lib/checkinQr.js';
import { messageClock } from './messageTimes';
import type { NativeLanguage } from './nativeUiCopy';

// REQ-UNIONGROUND-PHONE-EVENT-CHECK-IN-STATION-20261218 (#14589): the member's
// event check-in QR holds the server's seven-character token and nothing else
// (the website draws it in src/lib/checkinQr.js from the same alphabet), so
// the phone camera and the typed field read the same code the website reads.
// The alphabet is the website's own constant, imported rather than repeated.
export { CHECKIN_TOKEN_ALPHABET };
export const CHECKIN_TOKEN_LENGTH = 7;
const TOKEN_PATTERN = new RegExp(`^[${CHECKIN_TOKEN_ALPHABET}]{${CHECKIN_TOKEN_LENGTH}}$`, 'u');

// A camera read is accepted only as a whole token; anything else (another
// app's QR, a URL, a partial read) is ignored without a request.
export function scannedCheckinToken(data: unknown): string | null {
  if (typeof data !== 'string') return null;
  const token = data.trim().toUpperCase();
  return TOKEN_PATTERN.test(token) ? token : null;
}

// What a person types: letters and digits only, upper case, at most seven,
// as the website's field cleans it.
export function typedCheckinCode(value: string): string {
  return value.replace(/[^A-Za-z0-9]/gu, '').toUpperCase().slice(0, CHECKIN_TOKEN_LENGTH);
}

export function checkinCodeComplete(value: string): boolean {
  return TOKEN_PATTERN.test(value);
}

// The station shows only the member's first name.
export function checkinFirstName(name: string): string {
  return name.trim().split(/\s+/u)[0] ?? '';
}

// "already checked in at 9:15 PM PST": the original check-in time in the
// event's own time zone with its label (standards 2.5), or
// null when the server sent no usable time or zone.
export function checkinEarlierTime(checkedInAt: string | null, timeZone: string | null, language: NativeLanguage): string | null {
  if (!checkedInAt || !timeZone) return null;
  try {
    return messageClock(checkedInAt, language, timeZone);
  } catch {
    // An unknown zone: the caller says "an earlier time" instead.
    return null;
  }
}
