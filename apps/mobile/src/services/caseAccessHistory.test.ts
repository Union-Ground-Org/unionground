import { stubSessionWriter } from '../testing/stubSessionWriter';
import { getSupabaseClient as protocolTestClient } from './supabase';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
const testWriter = stubSessionWriter(protocolTestClient, 'steward-a');
import { beforeEach, describe, expect, it, vi } from 'vitest';

// #9120: the phone's staff case access-history write is the website's
// record_member_access_event call, and it reports whether the entry is in place.
const backend = vi.hoisted(() => ({
  configured: true,
  rpc: vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message?: string } | null; status?: number }>>(),
}));
vi.mock('./supabase', () => ({ getSupabaseClient: () => (backend.configured ? { rpc: backend.rpc } : null) }));

import { recordCaseAccess } from './caseAccessHistory';

const target = { caseID: 'case-1', subjectUserID: 'member-b', actorUserID: 'steward-a', organizationID: 'org-tamarack' };

beforeEach(() => {
  backend.configured = true;
  backend.rpc.mockReset().mockResolvedValue({ data: 'event-1', error: null });
});

describe('recordCaseAccess', () => {
  it.each<'viewed_case' | 'updated_case'>(['viewed_case', 'updated_case'])('writes %s for another worker\'s issue in the session organization', async (action) => {
    expect(await recordCaseAccess(testWriter, action, target)).toBe('recorded');
    expect(backend.rpc.mock.calls).toEqual([['record_member_access_event', {
      p_expected_organization_id: 'org-tamarack', p_subject_user_id: 'member-b', p_action: action, p_entity_type: 'case', p_entity_id: 'case-1',
    }]]);
  });

  it('writes nothing for the staff member\'s own issue and counts it as in place', async () => {
    expect(await recordCaseAccess(testWriter, 'viewed_case', { ...target, subjectUserID: 'steward-a' })).toBe('recorded');
    expect(backend.rpc).not.toHaveBeenCalled();
  });

  it.each<[number, string, string, string]>([
    [401, 'PGRST301', 'JWT expired', 'sign-in'],
    [403, '42501', 'mfa required', 'mfa'],
    [403, '42501', 'not authorized', 'refused'],
    [400, '22023', 'invalid entity', 'failed'],
    [500, '40P01', 'deadlock detected', 'failed'],
    [0, 'EPIPE', 'connection closed', 'unconfirmed'],
    [502, 'UPSTR', 'gateway unavailable', 'unconfirmed'],
  ])('reports %s %s %s as %s', async (status, code, message, expected) => {
    backend.rpc.mockResolvedValueOnce({ data: null, error: { code, message }, status });
    expect(await recordCaseAccess(testWriter, 'updated_case', target)).toBe(expected);
  });

  it('keeps a thrown call unconfirmed and reports missing inputs or backend as not sent', async () => {
    backend.rpc.mockRejectedValueOnce(new Error('offline'));
    expect(await recordCaseAccess(testWriter, 'updated_case', target)).toBe('unconfirmed');
    expect(await recordCaseAccess(testWriter, 'viewed_case', { ...target, organizationID: null })).toBe('failed');
    expect(await recordCaseAccess(testWriter, 'viewed_case', { ...target, subjectUserID: undefined })).toBe('failed');
    backend.configured = false;
    expect(await recordCaseAccess(testWriter, 'viewed_case', target)).toBe('failed');
    expect(backend.rpc).toHaveBeenCalledTimes(1);
  });

  it('reports unavailable local session proof as an unsent receipt, not as a rejected sign-in', async () => {
    const writer = stubSessionWriter(() => { throw new WriterSessionChanged(); }, 'steward-a');
    expect(await recordCaseAccess(writer, 'updated_case', target)).toBe('session-unverified');
    expect(backend.rpc).not.toHaveBeenCalled();
  });
});
