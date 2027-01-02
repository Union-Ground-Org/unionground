// #13579 area 2: forms to finish, reminders, open votes and appointments join
// My work's one list. Each
// comes from the read its own screen already makes, under the same row-level
// security, so access does not change (W13). This file picks which of those
// records need the person and turns them into rows; the screen supplies the
// words. Each row opens its kind's own screen, which has no link to one item.
import type { FormTemplate, MemberForm } from '../services/memberForms';
import type { MobileAppointment, MobileBallot } from '../services/supabase';
import { zoneDay } from '../../../../src/lib/zoneTime.js';
import type { ConnectedReminder } from './connectedWorkflows';
import { savedFormName } from './formTemplateScope';
import type { MyWorkOtherKind, MyWorkRow } from './myWorkList';
import type { NativeUiKey } from './nativeUiCopy';

export const MY_WORK_KIND_HREFS = {
  form: '/feature/forms',
  reminder: '/reminders',
  vote: '/feature/voting',
  appointment: '/feature/appointments',
} satisfies Record<MyWorkOtherKind, string>;

// A form the person can still change is one to finish (memberForms
// formIsEditable): a draft, or one returned to them. Its row says which, in
// the Forms screen's words (memberForms formStatusLabel).
export const FORM_TO_FINISH_WORDS = { draft: 'Draft', returned: 'Returned to you' } satisfies Record<'draft' | 'returned', NativeUiKey>;
const FORM_STATUSES_TO_FINISH: ReadonlySet<string> = new Set(Object.keys(FORM_TO_FINISH_WORDS));

export function formToFinishWord(status: string): NativeUiKey {
  return status === 'returned' ? FORM_TO_FINISH_WORDS.returned : FORM_TO_FINISH_WORDS.draft;
}
// A reminder that is done with leaves the list; one that is waiting, has gone
// off or failed to deliver still needs the person.
const REMINDER_STATUSES_DONE_WITH: ReadonlySet<string> = new Set(['completed', 'cancelled']);

export function formsToFinish(forms: readonly MemberForm[]): MemberForm[] {
  return forms.filter((form) => FORM_STATUSES_TO_FINISH.has(form.status));
}

/** Ballots still open that the person has not voted in. */
export function openVotes(ballots: readonly MobileBallot[], nowMs: number): MobileBallot[] {
  return ballots.filter((ballot) => !ballot.closed && ballot.receiptCode === null && !(Date.parse(ballot.closesAt) <= nowMs));
}

/** Confirmed appointments that have not ended. */
export function upcomingAppointments(appointments: readonly MobileAppointment[], nowMs: number): MobileAppointment[] {
  return appointments.filter((item) => item.status === 'confirmed' && !(Date.parse(item.endsAt) <= nowMs));
}

export function openReminders(reminders: readonly ConnectedReminder[]): ConnectedReminder[] {
  return reminders.filter((item) => !REMINDER_STATUSES_DONE_WITH.has(item.status));
}

/** A form's title: its template's label in the person's language when the catalogue has it. */
export function formTitle(form: Pick<MemberForm, 'templateKey' | 'templateVersion' | 'templateScope'>, templates: readonly FormTemplate[], fallback: string): string {
  return savedFormName(form, templates) ?? fallback;
}

function otherRow(kind: MyWorkOtherKind, id: string, title: string, place: string, due: string | null): MyWorkRow {
  return { kind, key: `${kind}:${id}`, title, place, due, priority: null, status: 'open', done: false, href: MY_WORK_KIND_HREFS[kind] };
}

// A form has no due day; it sits under No date until it is sent.
export function formRow(form: Pick<MemberForm, 'id'>, title: string, place: string): MyWorkRow {
  return otherRow('form', form.id, title, place, null);
}

// The day each instant falls on in the person's own zone (2.5).
export function voteRow(ballot: Pick<MobileBallot, 'id' | 'closesAt'>, title: string, place: string, zone: string): MyWorkRow {
  return otherRow('vote', ballot.id, title, place, zoneDay(ballot.closesAt, zone));
}

export function appointmentRow(item: Pick<MobileAppointment, 'id' | 'startsAt'>, title: string, place: string, zone: string): MyWorkRow {
  return otherRow('appointment', item.id, title, place, zoneDay(item.startsAt, zone));
}

export function reminderRow(item: Pick<ConnectedReminder, 'id' | 'remindAt'>, title: string, place: string, zone: string): MyWorkRow {
  return otherRow('reminder', item.id, title, place, zoneDay(item.remindAt, zone));
}
