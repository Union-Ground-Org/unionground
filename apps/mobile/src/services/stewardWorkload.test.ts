import { beforeEach, describe, expect, it, vi } from 'vitest';

// Record #14665, area 1: the phone makes the website's two reads, and only the
// workload form read may fail quietly.
const backend = vi.hoisted(() => ({ rpc: vi.fn(), form: vi.fn() }));
vi.mock('./supabase', () => ({ getSupabaseClient: () => ({ rpc: backend.rpc }) }));
vi.mock('./unitSettings', () => ({ loadNativeOrganizationWorkload: backend.form }));

import { loadStewardWorkload } from './stewardWorkload';

const reply = (value: { data: unknown; error: unknown }) => {
  const request = Promise.resolve(value) as Promise<typeof value> & { abortSignal: (signal: AbortSignal) => Promise<typeof value> };
  request.abortSignal = () => request;
  return request;
};

beforeEach(() => { backend.rpc.mockReset(); backend.form.mockReset(); });

describe('loadStewardWorkload', () => {
  it('reads twelve weeks and names categories by the applied form', async () => {
    backend.rpc.mockReturnValue(reply({ data: { available: true, eligibleWeeks: 4, categories: [{ key: 'pending', latest: 1, forecast4Weeks: 2, slope: 1 }], rebalancing: {} }, error: null }));
    backend.form.mockResolvedValue({ organizationId: 'org-a', version: 2, definition: { fields: [{ key: 'pending', label: 'Waiting', kind: 'category', visible: true, retired: false }] } });
    const workload = await loadStewardWorkload('en');
    expect(backend.rpc).toHaveBeenCalledWith('get_steward_workload_intelligence', { p_weeks: 12 });
    expect(workload.trends).toEqual([{ key: 'pending', name: 'Waiting', latest: 1, forecast: 2, slope: 1 }]);
  });

  it('keeps the standard names when the form read fails', async () => {
    backend.rpc.mockReturnValue(reply({ data: { available: true, eligibleWeeks: 4, categories: [{ key: 'pending', latest: 1, forecast4Weeks: 2, slope: 1 }], rebalancing: {} }, error: null }));
    backend.form.mockRejectedValue(new Error('denied'));
    expect((await loadStewardWorkload('en')).trends[0]?.name).toBe('Pending');
  });

  it('fails the load on a refused or unreadable intelligence read', async () => {
    backend.form.mockResolvedValue(null);
    backend.rpc.mockReturnValueOnce(reply({ data: null, error: { code: '42501', message: 'staff role required' } }));
    await expect(loadStewardWorkload('en')).rejects.toMatchObject({ code: '42501' });
    backend.rpc.mockReturnValueOnce(reply({ data: [], error: null }));
    await expect(loadStewardWorkload('en')).rejects.toThrow('could not be loaded');
  });
});
