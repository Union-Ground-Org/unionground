import {
  weeklyCheckInMissing, weeklyCheckInRead, WEEKLY_CHECK_IN_OFF, weeklySaveArguments, weeklySaveOutcome, weeklySaveRefused,
  type WeeklyChange, type WeeklyCheckInState, type WeeklyOutcome,
} from '../../../../src/features/pulse/weeklyCheckIn.js';
import { withReadDeadline } from '../lib/readDeadline';
import { businessRpc } from './businessWriters';
import type { MobileSessionWriter } from './supabase';

// #13762, area 7: the phone's reads and writes of the weekly check-in. The
// server decides whether it is released, which week is open for this person
// and what a chapter may see. A database that does not have it yet answers as
// one where it is off, so the phone shows what it showed before.
export async function readWeeklyCheckIn(writer: MobileSessionWriter, hat: string): Promise<WeeklyCheckInState> {
  try {
    return weeklyCheckInRead(await withReadDeadline(businessRpc(writer, 'get_weekly_checkin', { p_hat: hat })));
  } catch (error) {
    if (weeklyCheckInMissing(error)) return WEEKLY_CHECK_IN_OFF;
    throw error;
  }
}

// A refusal wrote nothing; every other failure leaves the outcome unknown and
// is thrown, so the sheet asks the server before anything is sent again.
export async function saveWeeklyCheckIn(writer: MobileSessionWriter, change: WeeklyChange): Promise<WeeklyOutcome> {
  let reply: unknown;
  try {
    reply = await businessRpc(writer, 'save_weekly_checkin', weeklySaveArguments(change));
  } catch (error) {
    if (weeklySaveRefused(error)) return 'unavailable';
    throw error;
  }
  return weeklySaveOutcome(reply, { scopeID: change.scopeID, periodID: change.periodID }, change.expected);
}
