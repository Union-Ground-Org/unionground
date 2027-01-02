// #13579 area 2: My work's reads of forms, reminders, votes and appointments
// settle one by one. A read that fails comes back as failed (null), never as
// an empty kind, and never stops the others.
import { beforeEach, expect, it, vi } from 'vitest';

const port = vi.hoisted(() => ({
  personal: vi.fn(),
  forms: vi.fn(),
  templates: vi.fn(),
  reminders: vi.fn(),
  ballots: vi.fn(),
  appointments: vi.fn(),
  api: null as null | { listReminders: (...args: unknown[]) => Promise<unknown> },
}));
vi.mock('./personalReminders', () => ({ listPersonalReminders: port.personal }));
vi.mock('./memberForms', () => ({ loadMyForms: port.forms, loadFormTemplates: port.templates }));
vi.mock('./supabase', () => ({ loadMobileBallots: port.ballots, loadMobileAppointments: port.appointments }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => port.api }));

import { loadMyWorkKinds } from './myWorkKinds';
import { stubSessionWriter } from '../testing/stubSessionWriter';

const writer = stubSessionWriter(() => ({}));

beforeEach(() => {
  vi.clearAllMocks();
  port.personal.mockResolvedValue([{ id: 'mine' }]);
  port.forms.mockResolvedValue({ forms: [{ id: 'form-1' }], earlierCursor: null });
  port.templates.mockResolvedValue([{ key: 'grievance' }]);
  port.ballots.mockResolvedValue([{ id: 'ballot-1' }]);
  port.appointments.mockResolvedValue([{ id: 'appointment-1' }]);
  port.reminders.mockResolvedValue({ items: [{ id: 'reminder-1' }], nextCursor: null });
  port.api = { listReminders: port.reminders };
});

it('reads each kind as its own screen does, for the person and their language', async () => {
  const read = await loadMyWorkKinds('member-a', 'es', writer);
  expect(port.forms).toHaveBeenCalledWith('member-a');
  expect(port.templates).toHaveBeenCalledWith('es');
  expect(port.reminders).toHaveBeenCalledWith(null, { status: 'open', limit: 100 });
  expect(read).toEqual({
    forms: [{ id: 'form-1' }],
    templates: [{ key: 'grievance' }],
    personalReminders: [{ id: 'mine' }],
    reminders: [{ id: 'reminder-1' }],
    ballots: [{ id: 'ballot-1' }],
    appointments: [{ id: 'appointment-1' }],
  });
});

it('marks each failed read as failed and keeps the others, a read that throws at once included', async () => {
  port.forms.mockRejectedValue(new Error('offline'));
  port.ballots.mockImplementation(() => { throw new Error('not configured'); });
  port.templates.mockRejectedValue(new Error('offline'));
  port.api = null;
  const read = await loadMyWorkKinds('member-a', 'en', writer);
  expect(read).toEqual({
    forms: null,
    // A missing catalogue only costs the forms their names.
    templates: null,
    personalReminders: [{ id: 'mine' }],
    reminders: null,
    ballots: null,
    appointments: [{ id: 'appointment-1' }],
  });
});

it('keeps connected reminders on a failed personal read and retries as the same person', async () => {
  port.personal.mockRejectedValueOnce(new Error('offline'));
  const first = await loadMyWorkKinds('member-a', 'en', writer);
  expect(first.personalReminders).toBeNull();
  expect(first.reminders).toEqual([{ id: 'reminder-1' }]);
  expect((await loadMyWorkKinds('member-a', 'en', writer)).personalReminders).toEqual([{ id: 'mine' }]);
  expect(port.personal).toHaveBeenCalledWith(writer);
});
