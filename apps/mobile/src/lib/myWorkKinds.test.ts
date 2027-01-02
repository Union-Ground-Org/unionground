// #13579 area 2: which forms, reminders, votes and appointments need the
// person, and the rows they make in My work's one list.
import { describe, expect, it } from 'vitest';
import type { FormTemplate, MemberForm } from '../services/memberForms';
import type { MobileAppointment, MobileBallot } from '../services/supabase';
import type { ConnectedReminder } from './connectedWorkflows';
import {
  appointmentRow, formRow, formTitle, formToFinishWord, formsToFinish, openReminders, openVotes, reminderRow, upcomingAppointments, voteRow,
} from './myWorkKinds';
import { myWorkGroup, myWorkSections } from './myWorkList';

const NOW = Date.parse('2026-12-09T15:00:00Z'); // 10 AM Wednesday in New York
const ZONE = 'America/New_York';

const form = (id: string, status: string, templateKey = 'grievance'): MemberForm => ({
  id, templateKey, templateVersion: 1, status, answers: {}, step: 0, reviewNote: '', updatedAt: '2026-12-01T14:00:00Z',
  signed: false, signatureCurrent: false, sealedMarker: false, sealedPlaintext: false, storedAnswers: {},
});
const template = (key: string, label: string): FormTemplate => ({
  key, version: 1, label, blurb: '', steps: [], active: true, startable: true, ownedByOrganization: false,
});
const ballot = (id: string, closesAt: string, extra: Partial<MobileBallot> = {}): MobileBallot => ({
  id, title: `Vote ${id}`, closesAt, closed: false, receiptCode: null, options: [], ...extra,
});
const appointment = (id: string, startsAt: string, endsAt: string, status: MobileAppointment['status'] = 'confirmed'): MobileAppointment => ({
  id, startsAt, endsAt, status, appointmentType: 'office_hours',
});
const reminder = (id: string, remindAt: string, status: ConnectedReminder['status']): ConnectedReminder => ({
  id, kind: 'private_message', sourceId: null, remindAt, note: '', status, snoozeCount: 0, completedAt: null,
  createdAt: '2026-12-01T14:00:00Z', updatedAt: '2026-12-01T14:00:00Z', available: true, sourceState: 'available', href: null, title: 'Reply to Ana',
});

describe('which records need the person', () => {
  it('keeps drafts and returned forms, not sent or approved ones', () => {
    const forms = [form('a', 'draft'), form('b', 'returned'), form('c', 'submitted'), form('d', 'in_review'), form('e', 'approved')];
    expect(formsToFinish(forms).map((item) => item.id)).toEqual(['a', 'b']);
    expect(formToFinishWord('draft')).toBe('Draft');
    expect(formToFinishWord('returned')).toBe('Returned to you');
  });

  it('keeps open votes the person has not voted in', () => {
    const ballots = [
      ballot('open', '2026-12-11T22:00:00Z'),
      ballot('voted', '2026-12-11T22:00:00Z', { receiptCode: 'R-1' }),
      ballot('closed', '2026-12-11T22:00:00Z', { closed: true }),
      ballot('past', '2026-12-09T14:00:00Z'),
    ];
    expect(openVotes(ballots, NOW).map((item) => item.id)).toEqual(['open']);
  });

  it('keeps confirmed one-on-ones that have not ended', () => {
    const appointments = [
      appointment('next', '2026-12-10T19:30:00Z', '2026-12-10T20:00:00Z'),
      appointment('now', '2026-12-09T14:45:00Z', '2026-12-09T15:15:00Z'),
      appointment('over', '2026-12-08T19:30:00Z', '2026-12-08T20:00:00Z'),
      appointment('cancelled', '2026-12-10T19:30:00Z', '2026-12-10T20:00:00Z', 'cancelled'),
    ];
    expect(upcomingAppointments(appointments, NOW).map((item) => item.id)).toEqual(['next', 'now']);
  });

  it('keeps reminders still waiting, gone off or failed, not finished or deleted ones', () => {
    const statuses: ConnectedReminder['status'][] = ['scheduled', 'delivered', 'failed', 'pending', 'completed', 'cancelled'];
    const reminders = statuses.map((status) => reminder(status, '2026-12-09T20:00:00Z', status));
    expect(openReminders(reminders).map((item) => item.id)).toEqual(['scheduled', 'delivered', 'failed', 'pending']);
  });
});

describe('the rows they make', () => {
  it('names a form by its template in the catalogue, else by the fallback word', () => {
    expect(formTitle(form('a', 'draft'), [template('grievance', 'Workplace issue report')], 'Form')).toBe('Workplace issue report');
    expect(formTitle(form('a', 'draft', 'gone'), [template('grievance', 'Workplace issue report')], 'Form')).toBe('Form');
    // #9300: a form that names its template scope never takes another template's name.
    expect(formTitle({ ...form('a', 'draft'), templateScope: 'org-b' }, [{ ...template('grievance', 'Workplace issue report'), scope: 'org-a' }], 'Form')).toBe('Form');
  });

  it('dates each row by the person\'s own day and opens its kind\'s screen', () => {
    const today = '2026-12-09';
    const weekEnd = '2026-12-13';
    // 1 AM UTC on the 10th is still the 9th in New York.
    const rows = [
      formRow(form('f', 'draft'), 'Workplace issue report', 'Draft'),
      reminderRow(reminder('r', '2026-12-10T01:00:00Z', 'scheduled'), 'Reply to Ana', '', ZONE),
      voteRow(ballot('v', '2026-12-11T22:00:00Z'), 'Contract survey', 'Closes 5:00 PM', ZONE),
      appointmentRow(appointment('a', '2026-12-08T19:30:00Z', '2026-12-08T20:00:00Z'), 'Office hours', '2:30 PM', ZONE),
    ];
    expect(rows.map((row) => [row.key, row.due, myWorkGroup(row, today, weekEnd)])).toEqual([
      ['form:f', null, 'none'],
      ['reminder:r', '2026-12-09', 'today'],
      ['vote:v', '2026-12-11', 'week'],
      ['appointment:a', '2026-12-08', 'overdue'],
    ]);
    expect(rows.map((row) => (row.kind === 'task' || row.kind === 'case' ? null : row.href))).toEqual([
      '/feature/forms', '/reminders', '/feature/voting', '/feature/appointments',
    ]);
    // None of them reaches Done (10c: Done holds settled cases and finished tasks).
    expect(myWorkSections(rows, today, weekEnd).find((section) => section.key === 'done')?.rows).toEqual([]);
  });
});
