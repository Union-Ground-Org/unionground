import { beforeEach, expect, it, vi } from 'vitest';

const backend = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => backend, processLock: vi.fn() }));
vi.mock('../lib/config', () => ({ mobileConfig: {
  backendConfigured: true, supabaseUrl: 'https://example.supabase.co', supabasePublishableKey: 'publishable-test-key',
} }));
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));

import { loadMobileCollectiveActionGoalBreakdown } from './supabase';

beforeEach(() => backend.rpc.mockReset());

it('reads the named action through the scoped RPC without passing a client-chosen organization or hat', async () => {
  const payload = { actionId: 'action-1', participantCount: 0, targetCount: 50, byShift: [], byClassification: [] };
  backend.rpc.mockResolvedValue({ data: payload, error: null });
  expect(await loadMobileCollectiveActionGoalBreakdown('action-1')).toBe(payload);
  expect(backend.rpc).toHaveBeenCalledExactlyOnceWith('get_digital_action_goal_breakdown', { p_action_id: 'action-1' });
});

it('preserves an authorization error rather than returning an empty result', async () => {
  const refusal = { code: '42501', message: 'not authorized' };
  backend.rpc.mockResolvedValue({ data: null, error: refusal });
  await expect(loadMobileCollectiveActionGoalBreakdown('action-1')).rejects.toBe(refusal);
});

it.each([null, [], 'unavailable'])('refuses a malformed successful payload: %j', async (data) => {
  backend.rpc.mockResolvedValue({ data, error: null });
  await expect(loadMobileCollectiveActionGoalBreakdown('action-1')).rejects.toThrow(/could not be verified/);
});
