// #13579 area 2: the reads behind My work's forms, reminders, votes and
// appointments. Each is the read its own screen makes (Forms, Reminders,
// Voting, Appointments), under the same row-level security, so a person sees
// only what they can open there today (W13). The reads settle on their own: one
// that fails is reported as failed (null), never as an empty kind.
import { connectedWorkflowApi, type ConnectedReminder } from '../lib/connectedWorkflows';
import { withReadDeadline } from '../lib/readDeadline';
import { loadFormTemplates, loadMyForms, type FormTemplate, type MemberForm } from './memberForms';
import { listPersonalReminders, type PersonalReminder } from './personalReminders';
import type { MobileSessionWriter } from './supabase';
import { loadMobileAppointments, loadMobileBallots, type MobileAppointment, type MobileBallot } from './supabase';

// Open reminders, soonest first, as far as the Reminders screen's first pages.
const REMINDER_LIMIT = 100;

export type MyWorkKindsRead = {
  forms: MemberForm[] | null;
  // Labels only; a failed catalogue read (null) falls back to the word "Form".
  templates: FormTemplate[] | null;
  reminders: ConnectedReminder[] | null;
  personalReminders: PersonalReminder[] | null;
  ballots: MobileBallot[] | null;
  appointments: MobileAppointment[] | null;
};

function settledValue<T>(result: PromiseSettledResult<T>): T | null {
  return result.status === 'fulfilled' ? result.value : null;
}

// Starts a read inside a promise, so one that throws before it returns its
// promise settles as failed with the rest instead of escaping. Every read is
// named inside its thunk: naming one at the call site would let a throw there
// leave the reads already started with no one waiting on them.
async function read<T>(start: () => Promise<T>): Promise<T> {
  return withReadDeadline(start());
}

async function readReminders(): Promise<ConnectedReminder[]> {
  const api = connectedWorkflowApi();
  if (!api) throw new Error('The secure mobile backend is not configured.');
  const page = await api.listReminders(null, { status: 'open', limit: REMINDER_LIMIT });
  return page.items;
}

export async function loadMyWorkKinds(userID: string, language: string, writer: MobileSessionWriter | null): Promise<MyWorkKindsRead> {
  const [forms, templates, reminders, personalReminders, ballots, appointments] = await Promise.allSettled([
    read(() => loadMyForms(userID)).then((page) => page.forms),
    read(() => loadFormTemplates(language)),
    read(() => readReminders()),
    writer ? read(async () => {
      if (writer.userId !== userID) throw new Error('The account changed.');
      return listPersonalReminders(writer);
    }) : [],
    read(() => loadMobileBallots()),
    read(() => loadMobileAppointments()),
  ]);
  return {
    forms: settledValue(forms),
    templates: settledValue(templates),
    reminders: settledValue(reminders),
    personalReminders: settledValue(personalReminders),
    ballots: settledValue(ballots),
    appointments: settledValue(appointments),
  };
}
