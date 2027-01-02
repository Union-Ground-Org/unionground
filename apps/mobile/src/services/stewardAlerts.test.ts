import { beforeEach, describe, expect, it, vi } from 'vitest';

const port = vi.hoisted(() => ({ config: {} as Record<string, unknown>, read: vi.fn() }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-id' }));
vi.mock('../lib/config', () => ({ mobileConfig: port.config }));
vi.mock('./supabase', () => ({ getSupabaseClient: () => null }));
vi.mock('../../../../src/features/memberSupport/openStewardAlerts.js', () => ({ readOpenStewardAlerts: port.read }));

import { loadStewardAlerts } from './stewardAlerts';

describe('the open alerts without a server (#15838)', () => {
  beforeEach(() => { delete port.config.storeDemo; });

  it('says that the alerts could not be loaded anywhere else', async () => {
    expect(await loadStewardAlerts({})).toEqual({ status: 'failed', alerts: [] });
  });
});
