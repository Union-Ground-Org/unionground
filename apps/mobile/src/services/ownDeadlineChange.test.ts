import { expect, it, vi } from 'vitest';
import { stubSessionWriter, tableStandIn } from '../testing/stubSessionWriter';
vi.mock('./supabase', () => ({ getSupabaseClient: () => null }));
import { findOwnDeadlineChange } from './coordinatorCaseWrites';

// #16114: the change log keeps a change that was put back since.
const change = { case_id: 'case-1', actor_id: 'me', action: 'case_updated', after_value: { deadline: '2027-01-15' }, reason: 'Employer asked for more time' };
const look = (deadline: string | null, currentDeadline = '2026-12-30') => findOwnDeadlineChange(
  stubSessionWriter(() => ({ from: tableStandIn((table) => ({ rows: table === 'member_cases' ? [{ id: 'case-1', deadline }] : [change] })) }), 'me') as never,
  { caseID: 'case-1', currentDeadline, deadline: new Date(2027, 0, 15), reason: 'Employer asked for more time' });
it('finds the change while the issue still has that day or a later one', async () => {
  expect(await look('2027-01-15')).toEqual({ day: '2027-01-15' });
  expect(await look('2027-02-01')).toEqual({ day: '2027-01-15' });
});
it('does not take an earlier change that was put back since for the new one', async () => {
  expect(await look('2026-12-30')).toBeNull();
  expect(await look(null)).toBeNull();
});
it('finds a change to an earlier day while the issue has that day or an earlier one, not once it was put back (#15840)', async () => {
  expect(await look('2027-01-15', '2027-10-05')).toEqual({ day: '2027-01-15' });
  expect(await look('2027-01-10', '2027-10-05')).toEqual({ day: '2027-01-15' });
  expect(await look('2027-10-05', '2027-10-05')).toBeNull();
});
