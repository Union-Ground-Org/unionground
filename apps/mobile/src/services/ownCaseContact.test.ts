import { describe, expect, it } from 'vitest';
import { stubSessionWriter, tableStandIn } from '../testing/stubSessionWriter';
import { coordinatorWriteFailure, findOwnCaseContact } from './coordinatorCaseWrites';

// #15869: a contact is found by the key it was sent under. After a phone lock the
// details are entered again, so the one that is found can be another than these.
const at = '2026-12-14T15:00:00.000Z';
const stored: Record<string, unknown> = { case_id: 'case-1', coordinator_id: 'me', log_operation_id: 'key-1', contact_with: 'member', contact_type: 'phone', direction: 'outbound', summary: 'Called about step 1.', contacted_at: at };
type Contact = Parameters<typeof findOwnCaseContact>[1];
const entered: Contact = { caseID: 'case-1', key: 'key-1', with: 'member', type: 'phone', direction: 'outbound', summary: ' Called about step 1. ', contactedAt: new Date('2026-12-14T15:09:00Z') };
const look = (input: Contact, row = stored, keyless = false) => findOwnCaseContact(
  stubSessionWriter(() => ({ from: tableStandIn((_table, columns) => ({ rows: [row], error: keyless && columns.includes('log_operation_id') ? { code: '42703' } : null })) }), 'me') as never,
  input,
);

describe('the contact a lost answer left open', () => {
  it('is found by its key although the time was entered again', async () => {
    expect(await look(entered)).toEqual({ type: 'phone', contactedAt: at });
  });

  it.each<[string, Partial<Contact>]>([
    ['with whom it was', { with: 'management' }], ['kind', { type: 'email' }],
    ['direction', { direction: 'inbound' }], ['summary', { summary: 'Called about step 2.' }],
  ])('is found, and said to differ, when another %s is entered', async (_what, change) => {
    expect(await look({ ...entered, ...change })).toEqual({ type: 'phone', contactedAt: at, differs: true });
  });

  it.each<[string, Record<string, unknown>]>([['another key', { log_operation_id: 'key-2' }], ['a colleague', { coordinator_id: 'them' }], ['another issue', { case_id: 'case-2' }]])('is not taken from %s', async (_who, other) => {
    expect(await look(entered, { ...stored, ...other })).toBeNull();
  });

  it('is found by its details and time in a database that keeps no key', async () => {
    expect(await look(entered, stored, true)).toBeNull();
    expect(await look({ ...entered, contactedAt: new Date(at) }, stored, true)).toEqual({ type: 'phone', contactedAt: at });
  });

  it('is looked for when its key is refused for other details', () => {
    expect(coordinatorWriteFailure({ code: '22023', message: 'contact retry does not match the original contact' })).toBe('failed');
  });
});
