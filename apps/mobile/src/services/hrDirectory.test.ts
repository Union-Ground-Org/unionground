import { beforeEach, expect, it, vi } from 'vitest';
import type { HrDirectoryValues } from '../../../../src/features/memberSupport/hrDirectory.js';

const server = vi.hoisted(() => ({ client: null as object | null }));
vi.mock('./supabase', () => ({ getSupabaseClient: () => server.client }));
import { loadHrDirectory } from './hrDirectory';

const shown: HrDirectoryValues = { name: 'Shown', title: '', department: '', email: '', phone: '', hours: '', notes: '', enabled: true };
const asked: string[][] = [];
const answers = (answer: object) => {
  const query = { select: () => query, eq: (...filter: string[]) => { asked.push(filter); return query; }, maybeSingle: async () => answer };
  server.client = { from: (table: string) => { asked.push([table]); return query; } };
};
beforeEach(() => { asked.length = 0; server.client = null; });

it('reads the stored directory of the organization, hidden or not (#15526)', async () => {
  answers({ data: { name: 'Pat HR', phone: '555-0199', notes: null, enabled: false, updated_at: '2026-12-30T05:00:00.123456+00:00' }, error: null });
  expect(await loadHrDirectory('org-1', shown)).toEqual({ name: 'Pat HR', title: '', department: '', email: '', phone: '555-0199', hours: '', notes: '', enabled: false });
  expect(asked).toEqual([['organization_hr_directory'], ['organization_id', 'org-1']]);
});

it('tells no directory yet from one it could not read', async () => {
  answers({ data: null, error: null });
  expect(await loadHrDirectory('org-1', shown)).toBeNull();
  answers({ data: null, error: { code: '42501', message: 'denied' } });
  await expect(loadHrDirectory('org-1', shown)).rejects.toMatchObject({ code: '42501' });
});

it('takes what the page shows in guide practice, which has no server', async () => {
  expect(await loadHrDirectory('org-1', shown)).toBe(shown);
});
