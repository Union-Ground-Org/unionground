// @vitest-environment jsdom
// #13641: Operations on the phones carries the hours log only for the platform
// operator. The screen's own operator read decides whether the panel mounts;
// nobody else's phone reads the admin organization's hours.
import { createElement as h } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, type Rendered } from '../../testing/reactNativeStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';
import { buildNativeActor } from '../../lib/mi1Shared';

const organizationId = '10000000-0000-4000-8000-000000000001';
const port = vi.hoisted(() => ({
  operator: false,
  app: {} as Record<string, unknown>,
  calls: [] as string[],
}));
const app = {
  memberLanguage: 'en', mode: 'authenticated', session: { user: { id: 'admin-fixture' }, access_token: 'fixture' }, organizationID: organizationId,
  sampleHat: null, storeDemo: false, liveSampleBackend: false, sessionRestricted: false, locked: false, privacyCovered: false, assuranceUnavailable: false,
};

vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../components/Text', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => ({
    rpc: async (name: string) => {
      port.calls.push(name);
      return name === 'get_operator_platform_work_hours'
        ? { data: { organization: true, now: '2026-12-10T15:00:00.000Z', timeZone: 'America/New_York', today: '2026-12-10', weekStart: '2026-12-07',
          people: [{ userId: 'person-a', name: 'Avery Fictional', member: true, minutes: 75, entries: [], changes: [] }] }, error: null }
        : { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
    },
  }), 'admin-fixture'),
  acknowledgeMobileOperationsJob: async () => undefined,
  requestMobileOperationsJobRetry: async () => undefined,
  isMfaRequiredRpcError: () => false,
  loadMobileOperationsAudit: async () => ({ events: [], nextCursor: null }),
  loadMobileOperationsJobHealth: async () => [],
}));
vi.mock('../../services/heldJobScope', () => ({
  loadMobileAdminListedSettingKeys: async () => [],
  loadMobileCompassPlatformOperator: async () => port.operator,
}));

const { OperationsHealthScreen } = await import('./OperationsHealthScreen');
const actor = buildNativeActor({ userId: 'admin-fixture', organizationId, organizationRoles: ['admin'], authenticated: true, mfaSatisfied: true });

let screen: Rendered | null = null;
beforeEach(() => { port.calls = []; port.app = { ...app }; });
afterEach(async () => { await screen?.unmount(); screen = null; });
async function settle() { await act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); }); }

it('reads no hours for an administrator who is not the platform operator', async () => {
  port.operator = false;
  screen = await render(h(OperationsHealthScreen, { actor, live: true }));
  await settle();
  expect(port.calls).toEqual([]);
  expect(screen.container.textContent).not.toContain('Hours log');
});

it('reads no hours on a demo, even for the operator', async () => {
  port.operator = true;
  port.app = { ...app, sampleHat: 'admin' };
  screen = await render(h(OperationsHealthScreen, { actor, live: true }));
  await settle();
  expect(port.calls).toEqual([]);
  expect(screen.container.textContent).not.toContain('Hours log');
});
