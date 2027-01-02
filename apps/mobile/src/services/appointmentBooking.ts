import type { MobileSessionWriter } from './supabase';
// BUG-UG-NATIVE-IOS-APPOINTMENTS-NO-HOURS-OR-BOOKING-20261117 (#9082):
// the phone writes booking hours and books time through the same RPCs the
// website calls (src/lib/memberApi.js setAppointmentWindows,
// setAppointmentSchedule, getBookableStewards, getAppointmentSlots and
// bookAppointment). Role, chapter, MFA and slot rules stay in those RPCs.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AppointmentDuration, AppointmentSlot, AppointmentType, AppointmentWindow } from '../lib/appointmentBooking';
import { announceWorkChanged } from '../lib/workChanged';
import { getSupabaseClient } from './supabase';

function requireClient(): SupabaseClient {
  const client = getSupabaseClient();
  if (!client) throw new Error('The secure mobile backend is not configured.');
  return client;
}

type RpcFailure = { code?: string; message?: string } | null;

/** Only the weekday and the two minutes go to the server, as the website sends them. */
export async function saveMobileAppointmentWindows(writer: MobileSessionWriter, windows: readonly AppointmentWindow[]): Promise<void> {
  const { error } = await (await writer.client()).rpc('set_appointment_windows', {
    p_windows: windows.map(({ weekday, startMinute, endMinute }) => ({ weekday, startMinute, endMinute })),
  });
  if (error) throw error;
}

/** Changes only whether members can book; every other schedule field is sent as null, which the RPC keeps. */
export async function saveMobileAppointmentAccepting(writer: MobileSessionWriter, accepting: boolean): Promise<void> {
  const { error } = await (await writer.client()).rpc('set_appointment_schedule', {
    p_timezone: null,
    p_min_notice_minutes: null,
    p_buffer_before_minutes: null,
    p_buffer_after_minutes: null,
    p_max_per_day: null,
    p_accepting: accepting,
  });
  if (error) throw error;
}

export type MobileBookableSteward = { id: string; name: string };

export async function loadMobileBookableStewards(): Promise<MobileBookableSteward[]> {
  const { data, error } = await requireClient().rpc('get_bookable_stewards');
  if (error) throw error;
  return (Array.isArray(data) ? data as Record<string, unknown>[] : [])
    .filter((row) => typeof row.id === 'string' && row.id)
    .map((row) => ({ id: String(row.id), name: typeof row.name === 'string' && row.name.trim() ? row.name : 'Campaign committee member' }));
}

export async function loadMobileAppointmentSlots(input: {
  type: AppointmentType;
  duration: AppointmentDuration;
  from: string;
  to: string;
  stewardId: string | null;
}): Promise<AppointmentSlot[]> {
  const { data, error } = await requireClient().rpc('get_appointment_slots', {
    p_type: input.type,
    p_duration: input.duration,
    p_from: input.from,
    p_to: input.to,
    p_steward: input.stewardId,
  });
  if (error) throw error;
  const slots = (data as { slots?: unknown } | null)?.slots;
  return (Array.isArray(slots) ? slots as Record<string, unknown>[] : [])
    .filter((slot) => typeof slot.startsAt === 'string')
    .map((slot) => ({ startsAt: String(slot.startsAt), stewardCount: Number(slot.stewardCount ?? 1) }));
}

export async function bookMobileAppointment(writer: MobileSessionWriter, input: {
  type: AppointmentType;
  duration: AppointmentDuration;
  startsAt: string;
  place: string;
  stewardId: string | null;
}): Promise<void> {
  const { error } = await (await writer.client()).rpc('book_appointment', {
    p_type: input.type,
    p_duration: input.duration,
    p_starts_at: input.startsAt,
    p_place: input.place.trim(),
    p_steward: input.stewardId,
    p_reason: 'general',
  });
  if (error) throw error;
  announceWorkChanged();
}

// Record 14771: the person cancels their own appointment through the same
// RPC the website calls (src/lib/memberApi.js cancelAppointment). The server
// keeps every rule: only a confirmed appointment of the caller (or of their
// steward) that has not ended, and it records who cancelled it.
export async function cancelMobileAppointment(writer: MobileSessionWriter, appointmentId: string): Promise<void> {
  const { error } = await (await writer.client()).rpc('cancel_appointment', { p_id: appointmentId });
  if (error) throw error;
  announceWorkChanged();
}

/**
 * The ids of the person's own appointments that can still be cancelled
 * (confirmed, not yet started), so the phone offers Cancel only on those; the
 * list read also returns appointments the person attends as the steward.
 */
export async function loadMobileOwnAppointmentIDs(userId: string | null, now = Date.now()): Promise<Set<string>> {
  if (!userId) return new Set();
  const { data, error } = await requireClient().from('member_appointments')
    .select('id')
    .eq('user_id', userId)
    .eq('status', 'confirmed')
    .gt('starts_at', new Date(now).toISOString())
    .limit(100);
  if (error) throw error;
  return new Set((Array.isArray(data) ? data as Record<string, unknown>[] : [])
    .map((row) => row.id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0));
}

/** The person's own booking, as the phone names it after an answer was lost. */
export type OwnBooking = { stewardId: string; type: string; startsAt: string; endsAt: string };

/**
 * Record 16114: after a booking's answer was lost, whether it was made. Nobody
 * holds two confirmed appointments at one time (member_appointments_member_no_overlap),
 * and only a time the person was free is offered, so their own appointment at
 * the time they chose is the one they just booked. Null: there is none.
 */
export async function findMobileOwnBooking(userId: string | null, startsAt: string): Promise<OwnBooking | null> {
  if (!userId) throw new Error('No signed-in person to read one-on-ones for.');
  const { data, error } = await requireClient().from('member_appointments')
    .select('steward_id,appointment_type,starts_at,ends_at')
    .eq('user_id', userId)
    .eq('status', 'confirmed')
    .eq('starts_at', new Date(startsAt).toISOString())
    .limit(1);
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error('The one-on-ones could not be read.');
  const row = data[0] as Record<string, unknown> | undefined;
  return row ? { stewardId: String(row.steward_id ?? ''), type: String(row.appointment_type ?? ''), startsAt: String(row.starts_at), endsAt: String(row.ends_at) } : null;
}

export type AppointmentCancelRefusal = 'signin' | 'ended' | 'unavailable' | 'unconfirmed';

/** A definite server refusal changed nothing; any other failure may have landed without a reply. */
export function appointmentCancelRefusal(error: unknown): AppointmentCancelRefusal {
  const reply = error as RpcFailure;
  if (reply?.code === '42501') return 'signin';
  if (reply?.code === '22023') return /already ended/i.test(reply.message ?? '') ? 'ended' : 'unavailable';
  return 'unconfirmed';
}

/** 42501 is the RPCs' "not allowed for this account" refusal. */
export function isPermissionRefusal(error: unknown): boolean {
  return (error as RpcFailure)?.code === '42501';
}
