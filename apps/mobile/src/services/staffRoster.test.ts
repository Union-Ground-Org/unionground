import { describe, expect, it, vi } from 'vitest';

// #14783: the caseload's roster is the selected
// chapter's (p_chapter_only), never the organization list capped at 200.
const rpc = vi.hoisted(() => vi.fn());
vi.mock('./supabase', () => ({ getSupabaseClient: () => ({ rpc }) }));

import { loadStaffRoster } from './staffRoster';

describe('loadStaffRoster', () => {
  it('reads the selected campaign only and keeps names, campaigns and roles', async () => {
    rpc.mockResolvedValueOnce({ data: [
      { userId: 's1', fullName: 'Ana committee member', chapterId: 'wor', roles: ['steward', 7] },
      { userId: '', fullName: 'No id' },
      { userId: 's2', fullName: '  ', chapterId: null, roles: null },
    ], error: null });
    expect(await loadStaffRoster()).toEqual([
      { userId: 's1', fullName: 'Ana committee member', chapterId: 'wor', roles: ['steward'] },
      { userId: 's2', fullName: null, chapterId: null, roles: [] },
    ]);
    expect(rpc).toHaveBeenCalledWith('get_staff_roster', { p_chapter_only: true });
  });

  it('fails on a refusal or a reply that is not a list', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
    await expect(loadStaffRoster()).rejects.toMatchObject({ code: '42501' });
    rpc.mockResolvedValueOnce({ data: {}, error: null });
    await expect(loadStaffRoster()).rejects.toThrow('The staff list could not be confirmed.');
  });
});
