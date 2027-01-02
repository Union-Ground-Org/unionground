// "Upcoming, cancelled, rescheduled and reassigned states remain visually and
// semantically distinct without relying on color alone on the physical iPhone
// and Android proofs." The 2026-09-27 iPhone device window 9 found that the
// appointment cards' date, time and status pill were not exposed to
// accessibility on iOS at all: the card-wide history Pressable carried the
// label "Open <type> history", and a labelled button hides its children from
// the accessibility tree, so neither the XCUITest tree nor a VoiceOver walk
// carried any text for a card beyond its two buttons.
//
// The fix keeps one operable 48 pt+ button per card (the whole summary stays
// the touch target) and makes its accessible name carry everything the sighted
// reader sees: type, lifecycle status, the same formatted appointment range the
// heading paints, and the second line (worker with committee member for
// supervising staff, the reason category for a worker). The action itself moves to the
// hint, so a screen reader hears the facts first and the verb second.

import { APPOINTMENT_TYPE_LABELS, type AppointmentType } from './appointmentBooking';
import type { NativeUiKey, NativeUiText } from './nativeUiCopy';
import type { MobileAppointment } from '../services/supabase';
import type { StatusTone } from '../theme/statusRamp';

type AppointmentCardSummary = {
  appointmentType: string;
  status: string;
  memberName?: string;
  stewardName?: string;
  reasonCategory?: string | null;
};

export const APPOINTMENT_CARD_ACCESSIBILITY_HINT = 'Opens the one-on-one history';

const APPOINTMENT_STATUS_LABELS = {
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
  completed: 'Completed',
  no_show: 'No-show',
  unrecorded: 'Outcome not recorded',
} satisfies Record<AppointmentDisplayStatus, NativeUiKey>;

/**
 * Record #12808 (ios-member-122, android-member-130, android-coordinator-090):
 * a meeting whose time has passed still carried its stored "Confirmed" weeks
 * later. The stored status says nothing happened since booking, so a confirmed
 * appointment whose end (or, without one, its start) is in the past shows
 * "Outcome not recorded" until a steward records what happened.
 */
export type AppointmentDisplayStatus = MobileAppointment['status'] | 'unrecorded';

// Confirmed, Completed, Cancelled and No-show shared one khaki pill and
// differed only by a 10px dot. Each outcome now has its own soft tone
// (standards 2.8), and the word still carries the meaning.
export function appointmentStatusTone(status: string, canRecordOutcome: boolean): StatusTone {
  if (status === 'completed') return 'ok';
  if (status === 'no_show') return 'due';
  if (status === 'cancelled') return 'neutral';
  // A passed meeting with no outcome is the steward's to record, and only a
  // note of fact for the member.
  if (status === 'unrecorded') return canRecordOutcome ? 'due' : 'neutral';
  return 'info';
}

export function appointmentDisplayStatus(
  item: { status: string; startsAt: string; endsAt?: string | null },
  now: number,
): string {
  if (item.status !== 'confirmed') return item.status;
  const end = Date.parse(item.endsAt ?? '');
  const over = Number.isFinite(end) ? end : Date.parse(item.startsAt);
  return Number.isFinite(over) && over < now ? 'unrecorded' : 'confirmed';
}

const APPOINTMENT_EVENT_LABELS = {
  booked: 'Booked',
  rescheduled: 'Rescheduled',
  reassigned: 'Reassigned',
  cancelled: APPOINTMENT_STATUS_LABELS.cancelled,
  completed: APPOINTMENT_STATUS_LABELS.completed,
  no_show: APPOINTMENT_STATUS_LABELS.no_show,
  reminder_sent: 'Reminder sent',
} satisfies Record<string, NativeUiKey>;

const APPOINTMENT_ACTOR_LABELS = {
  member: 'Worker',
  steward: 'Committee',
  system: 'System',
  'chapter-staff': 'Campaign staff',
} satisfies Record<string, NativeUiKey>;

export function appointmentHistoryLabels(action: string, actorKind: string, t: NativeUiText) {
  const actionKey = Object.hasOwn(APPOINTMENT_EVENT_LABELS, action)
    ? APPOINTMENT_EVENT_LABELS[action as keyof typeof APPOINTMENT_EVENT_LABELS]
    : 'Unknown meeting';
  const actorKey = Object.hasOwn(APPOINTMENT_ACTOR_LABELS, actorKind)
    ? APPOINTMENT_ACTOR_LABELS[actorKind as keyof typeof APPOINTMENT_ACTOR_LABELS]
    : 'Unknown actor';
  return { eventLabel: t(actionKey), actorLabel: t(actorKey) };
}

// The reason choices in the member booking form on the website.
const APPOINTMENT_REASON_LABELS = {
  general: 'General',
  pay: 'Pay',
  benefits: 'Benefits',
  scheduling: 'Scheduling',
  safety: 'Safety',
  discipline: 'Discipline',
  other: 'Other',
} satisfies Record<string, NativeUiKey>;

export function appointmentSummaryLabels(
  item: Pick<AppointmentCardSummary, 'appointmentType' | 'status' | 'reasonCategory'>,
  t: NativeUiText,
) {
  const type = item.appointmentType;
  const typeKey = Object.hasOwn(APPOINTMENT_TYPE_LABELS, type)
    ? APPOINTMENT_TYPE_LABELS[type as AppointmentType]
    : 'One-on-one type unavailable';
  const reason = item.reasonCategory;
  const reasonKey = reason && Object.hasOwn(APPOINTMENT_REASON_LABELS, reason)
    ? APPOINTMENT_REASON_LABELS[reason as keyof typeof APPOINTMENT_REASON_LABELS]
    : 'One-on-one reason unavailable';
  const statusLabel = t(Object.hasOwn(APPOINTMENT_STATUS_LABELS, item.status)
    ? APPOINTMENT_STATUS_LABELS[item.status as AppointmentDisplayStatus]
    : 'Unknown status');
  return { typeLabel: t(typeKey), statusLabel, reasonLabel: t(reasonKey) };
}

/**
 * The card and its history button use the same type, status, detail and schedule
 * labels. Supervisors see names in place of the Member's reason.
 */
export function appointmentCardLabels(
  item: AppointmentCardSummary,
  canSupervise: boolean,
  scheduleLabel: string,
  t: NativeUiText,
) {
  const { typeLabel, statusLabel, reasonLabel } = appointmentSummaryLabels(item, t);
  const detailLine = canSupervise
    ? `${item.memberName ?? t('Worker')} · ${item.stewardName ?? t('Campaign committee')}`
    : reasonLabel;
  return {
    typeLabel,
    statusLabel,
    detailLine,
    accessibilityLabel: [typeLabel, statusLabel, scheduleLabel, detailLine].join(', '),
  };
}
