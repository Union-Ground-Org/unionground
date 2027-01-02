import { describe, expect, it, vi } from 'vitest';
import { stubSessionWriter } from '../testing/stubSessionWriter';
vi.mock('./supabase', () => ({ getSupabaseClient: () => null }));
import {
  createFollowUpReminder, loadIdentityVisibility, setCaseIdentityPrivate,
  setFollowUpReminderStatus, setStageChecklistItem, staffCaseFailure,
} from './staffCaseTools';
import {
  changeStaffCaseStatus, grantStaffCaseAccess, recordFormalCaseOutcome, restrictionContent, revokeStaffCaseAccess, setStaffCaseRestriction,
} from './coordinatorCaseWrites';

// The service's contract is the shipped RPC payload and the returned receipt,
// including the distinction between a database refusal and a lost reply.
function backend() {
  const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data?: unknown; error?: unknown; status: number }>>();
  // The case as it is read right before a save of the restriction (#16618).
  const row = { id: 'case-a', is_restricted: false, restriction_reason: null as string | null, restricted_at: null as string | null };
  const query = { select: () => query, eq: () => query, single: async () => ({ data: { ...row }, error: null }) };
  return { rpc, row, writer: stubSessionWriter(() => ({ rpc, from: () => query }), 'actor') };
}

describe('native staff issue RPCs', () => {
  it('calls a demo visitor\'s refused save practice, and any other refusal of access what it is (#16388)', async () => {
    const { rpc, writer } = backend();
    const refused = { code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' };
    rpc.mockResolvedValueOnce({ status: 403, error: refused }).mockResolvedValueOnce({ status: 403, error: { ...refused, hint: null } });
    await expect(setStageChecklistItem(writer, 'item-a', true)).rejects.toMatchObject({ reason: 'practice' });
    await expect(setStageChecklistItem(writer, 'item-a', true)).rejects.toMatchObject({ reason: 'forbidden' });
  });

  it('writes only the requested fields and confirms worker publication before recording the formal outcome', async () => {
    const { rpc, writer } = backend();
    await expect(recordFormalCaseOutcome(writer, 'case-a', 'settled', 'Staff reached an agreement.', false, null)).rejects.toMatchObject({ reason: 'invalid' });
    expect(rpc).not.toHaveBeenCalled();
    // #16618: the answer says who was told; without it nobody is said to have been.
    const told = [{ caseId: 'case-a', change: 'resolved', member: 'told', steward: 'not_told' }];
    rpc.mockResolvedValueOnce({ status: 200, data: { caseId: 'case-a', told } }).mockResolvedValue({ status: 200, data: { id: 'case-a' } });
    expect(await recordFormalCaseOutcome(writer, 'case-a', 'settled', ' Staff reached an agreement. ', true, null)).toEqual(told);
    expect(await changeStaffCaseStatus(writer, 'case-a', 'active', 'Reopen on new evidence', null)).toBeNull();
    expect(rpc.mock.calls).toEqual([
      ['coordinator_record_case_outcome', { p_case_id: 'case-a', p_outcome: 'settled', p_summary: 'Staff reached an agreement.' }],
      ['coordinator_update_case', { p_case_id: 'case-a', p_status: 'active', p_reason: 'Reopen on new evidence' }],
    ]);
  });

  it('keeps self-lockout refusal distinct from an uncertain grant, and revokes only a selected grant', async () => {
    const { rpc, row, writer } = backend();
    rpc.mockResolvedValueOnce({ status: 400, error: { code: '22023', details: 'casework_restriction_self_lockout' } });
    rpc.mockResolvedValueOnce({ status: 200, data: { id: 'case-a' } });
    rpc.mockResolvedValueOnce({ status: 502, error: { code: '42501' } });
    rpc.mockResolvedValueOnce({ status: 200, data: { case_id: 'case-a', grantee_user_id: 'other' } });
    rpc.mockResolvedValueOnce({ status: 200, data: { id: 'grant-a' } });
    await expect(setStaffCaseRestriction(writer, 'case-a', true, 'Limited access needed', 'none')).rejects.toMatchObject({ reason: 'lockout' });
    Object.assign(row, { is_restricted: true, restriction_reason: 'Limited access needed', restricted_at: '2026-12-24T15:01:00.123456+00:00' });
    await setStaffCaseRestriction(writer, 'case-a', false, '', restrictionContent(true, 'Limited access needed'));
    await expect(grantStaffCaseAccess(writer, 'case-a', 'other', 'Campaign lead covering the issue')).rejects.toMatchObject({ reason: 'unconfirmed' });
    await grantStaffCaseAccess(writer, 'case-a', 'other', 'Campaign lead covering the issue');
    await expect(revokeStaffCaseAccess(writer, { id: 'grant-mine', grantee_user_id: 'actor' })).rejects.toMatchObject({ reason: 'lockout' });
    await revokeStaffCaseAccess(writer, { id: 'grant-a', grantee_user_id: 'other' });
    expect(rpc.mock.calls).toEqual([
      ['casework_set_restriction', { p_case_id: 'case-a', p_restricted: true, p_reason: 'Limited access needed', p_expected_restricted_at: null }],
      ['casework_set_restriction', { p_case_id: 'case-a', p_restricted: false, p_reason: '', p_expected_restricted_at: '2026-12-24T15:01:00.123456+00:00' }],
      ['casework_grant_access', { p_case_id: 'case-a', p_grantee_user_id: 'other', p_reason: 'Campaign lead covering the issue' }],
      ['casework_grant_access', { p_case_id: 'case-a', p_grantee_user_id: 'other', p_reason: 'Campaign lead covering the issue' }],
      ['casework_revoke_access', { p_grant_id: 'grant-a' }],
    ]);
    rpc.mockResolvedValue({ status: 200, data: null });
    await expect(changeStaffCaseStatus(writer, 'case-a', 'resolved', 'Final action', null)).rejects.toMatchObject({ reason: 'unconfirmed' });
  });

  it('fails identity visibility closed for unauthorized users and treats a bad read as unavailable', async () => {
    const { rpc, writer } = backend();
    rpc.mockResolvedValueOnce({ status: 403, error: { code: '42501' } });
    rpc.mockResolvedValueOnce({ status: 200, data: { private: true, canChange: false } });
    rpc.mockResolvedValueOnce({ status: 200, data: { private: true, canChange: null } });
    rpc.mockResolvedValueOnce({ status: 200, data: { private: true, canChange: 'yes' } });
    rpc.mockResolvedValueOnce({ status: 502, error: { code: 'gateway' } });
    rpc.mockResolvedValueOnce({ status: 200, data: { private: false, canChange: true } });
    rpc.mockResolvedValueOnce({ status: 200, data: { updated: true } });
    expect(await loadIdentityVisibility(writer, 'case-a')).toBeNull();
    expect(await loadIdentityVisibility(writer, 'case-a')).toEqual({ private: false, canChange: false });
    expect(await loadIdentityVisibility(writer, 'case-a')).toEqual({ private: false, canChange: false });
    await expect(loadIdentityVisibility(writer, 'case-a')).rejects.toMatchObject({ reason: 'unavailable' });
    await expect(loadIdentityVisibility(writer, 'case-a')).rejects.toMatchObject({ reason: 'unavailable' });
    expect(await loadIdentityVisibility(writer, 'case-a')).toEqual({ private: false, canChange: true });
    await setCaseIdentityPrivate(writer, 'case-a', true);
    expect(rpc).toHaveBeenNthCalledWith(1, 'get_grievance_identity_visibility', { p_case: 'case-a' });
    expect(rpc).toHaveBeenLastCalledWith('set_grievance_identity_private', { p_case: 'case-a', p_private: true });
  });

  it('toggles checklist items and writes the reminder at the chosen instant', async () => {
    const { rpc, writer } = backend();
    rpc.mockResolvedValueOnce({ status: 200, data: { id: 'item-a' } }).mockResolvedValueOnce({ status: 200, data: { id: 'item-a' } });
    rpc.mockResolvedValueOnce({ status: 200, data: { case_id: 'case-a' } });
    rpc.mockResolvedValue({ status: 200, data: { id: 'reminder-a' } });
    const chosen = new Date(Date.now() + 3600_000);
    await setStageChecklistItem(writer, 'item-a', true);
    await setStageChecklistItem(writer, 'item-a', false);
    await createFollowUpReminder(writer, 'case-a', 'Check in', chosen);
    await setFollowUpReminderStatus(writer, 'reminder-a', 'completed');
    await setFollowUpReminderStatus(writer, 'reminder-a', 'dismissed');
    expect(rpc.mock.calls).toEqual([
      ['casework_set_checklist_item', { p_item_id: 'item-a', p_completed: true }],
      ['casework_set_checklist_item', { p_item_id: 'item-a', p_completed: false }],
      ['create_my_case_reminder', { p_case_id: 'case-a', p_title: 'Check in', p_remind_at: chosen.toISOString(), p_recurrence: 'none' }],
      ['casework_set_reminder_status', { p_reminder_id: 'reminder-a', p_action: 'completed', p_remind_at: null }],
      ['casework_set_reminder_status', { p_reminder_id: 'reminder-a', p_action: 'dismissed', p_remind_at: null }],
    ]);
    rpc.mockRejectedValueOnce(new Error('connection cut'));
    await expect(setStageChecklistItem(writer, 'item-a', true).catch(staffCaseFailure)).resolves.toBe('unconfirmed');
  });
});
