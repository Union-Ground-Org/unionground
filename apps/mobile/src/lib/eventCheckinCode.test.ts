import { describe, expect, it } from 'vitest';
import { CHECKIN_TOKEN_ALPHABET as WEBSITE_ALPHABET } from '../../../../src/lib/checkinQr.js';
import {
  CHECKIN_TOKEN_ALPHABET, CHECKIN_TOKEN_LENGTH, checkinCodeComplete, checkinEarlierTime, checkinFirstName, scannedCheckinToken, typedCheckinCode,
} from './eventCheckinCode';

// REQ-UNIONGROUND-PHONE-EVENT-CHECK-IN-STATION-20261218 (#14589): the phone
// reads the same seven-character code the website draws and reads.
describe('meeting check-in code', () => {
  it('uses the website alphabet and length', () => {
    expect(CHECKIN_TOKEN_LENGTH).toBe(7);
    expect(CHECKIN_TOKEN_ALPHABET).toBe(WEBSITE_ALPHABET);
    expect(CHECKIN_TOKEN_ALPHABET).toHaveLength(32);
  });

  it('accepts a camera read only as one whole token', () => {
    expect(scannedCheckinToken('AB12CDE')).toBe('AB12CDE');
    expect(scannedCheckinToken('  ab12cde\n')).toBe('AB12CDE');
    for (const other of ['https://app.unionground.example/e/AB12CDE', 'AB12CD', 'AB12CDEF', 'AB12CDI', 'AB12CDO', 'AB12CDU', '', null, 7, { data: 'AB12CDE' }]) {
      expect(scannedCheckinToken(other)).toBeNull();
    }
  });

  it('cleans a typed code as the website field does', () => {
    expect(typedCheckinCode('ab-12 cde')).toBe('AB12CDE');
    expect(typedCheckinCode('ab12cdefgh')).toBe('AB12CDE');
    expect(typedCheckinCode('ñ!')).toBe('');
    expect(checkinCodeComplete('AB12CDE')).toBe(true);
    expect(checkinCodeComplete('AB12CD')).toBe(false);
    // Letters the alphabet leaves out never complete a code.
    expect(checkinCodeComplete('AB12CDO')).toBe(false);
  });

  it('shows the first name only', () => {
    expect(checkinFirstName('  Rosa María Delgado ')).toBe('Rosa');
    expect(checkinFirstName('')).toBe('');
  });

  it('names an earlier check-in in the event zone with its label', () => {
    expect(checkinEarlierTime('2026-12-19T05:15:00Z', 'America/Los_Angeles', 'en')).toMatch(/^9:15\sPM PST$/u);
    expect(checkinEarlierTime('2026-12-19T05:15:00Z', 'America/New_York', 'en')).toMatch(/^12:15\sAM EST$/u);
    expect(checkinEarlierTime('2026-12-19T05:15:00Z', 'America/Los_Angeles', 'es')).toMatch(/9:15/u);
  });

  it('gives no time when the server sent no usable time or zone', () => {
    expect(checkinEarlierTime(null, 'America/Los_Angeles', 'en')).toBeNull();
    expect(checkinEarlierTime('2026-12-19T05:15:00Z', null, 'en')).toBeNull();
    expect(checkinEarlierTime('not a time', 'America/Los_Angeles', 'en')).toBeNull();
    expect(checkinEarlierTime('2026-12-19T05:15:00Z', 'Not/AZone', 'en')).toBeNull();
  });
});
