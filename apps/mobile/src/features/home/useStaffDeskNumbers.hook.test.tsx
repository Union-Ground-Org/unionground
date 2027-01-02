// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { LiveStaffRole } from '../../lib/hatFunctions';

const port = vi.hoisted(() => ({ app: { session: { user: { id: 'staff-1' } }, refreshing: false }, rpc: vi.fn() }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../../services/supabase', () => ({ createCapturedSessionRpcClient: () => ({ rpc: port.rpc }) }));

const { useStaffDeskNumbers } = await import('./useStaffDeskNumbers');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let shown: ReturnType<typeof useStaffDeskNumbers>;
function Desk({ role }: { role: LiveStaffRole | null }) {
  shown = useStaffDeskNumbers(role);
  return null;
}
const render = (role: LiveStaffRole | null) => act(async () => { root.render(createElement(Desk, { role })); });

beforeEach(() => { root = createRoot(document.createElement('div')); port.rpc.mockReset().mockResolvedValue({ data: [{ open_requests: 2, awaiting_reply: 1 }], error: null }); });
afterEach(() => act(() => { root.unmount(); }));

it('reads the figures of a desk that has them', async () => {
  await render('steward');
  expect(port.rpc).toHaveBeenCalledExactlyOnceWith('get_steward_desk_kpis');
  expect(shown).toMatchObject({ status: 'ready', numbers: [{ value: 2 }, { value: 1 }] });
});

it('asks for nothing and reports no failure without a role', async () => {
  await render(null);
  expect(port.rpc).not.toHaveBeenCalled();
  expect(shown).toBeNull();
});
