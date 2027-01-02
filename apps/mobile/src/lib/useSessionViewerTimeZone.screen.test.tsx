// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, Text, type Rendered } from '../testing/reactNativeStandIn';

type Answer = { data: unknown; error: unknown };
const port = vi.hoisted(() => ({ rpc: vi.fn<() => Promise<Answer>>(), token: 'first', person: 'member-a', organization: 'org-a' }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', sessionRestricted: false, organizationID: port.organization, chapterMemberships: [], dashboard: null,
  session: { access_token: port.token, user: { id: port.person } },
}) }));
vi.mock('../services/supabase', () => ({ createCapturedSessionRpcClient: () => ({ rpc: port.rpc }) }));
import { useSessionViewerTimeZone } from './useSessionViewerTimeZone';

const tokyo: Answer = { data: { released: true, personTimeZone: 'Asia/Tokyo', organization: { timeZone: 'Asia/Tokyo', confirmed: true }, chapters: [], units: [] }, error: null };
function Clock() {
  const { resolvedViewerZone, clockReading } = useSessionViewerTimeZone();
  return h(Text, null, `${resolvedViewerZone ?? 'none'} ${clockReading ? 'reading' : 'answered'}`);
}
let screen: Rendered | null = null;
const shown = () => screen!.container.textContent;
const settle = () => act(async () => { await vi.dynamicImportSettled(); });
const again = async () => { await screen!.rerender(h(Clock)); await settle(); };
beforeEach(async () => {
  Object.assign(port, { token: 'first', person: 'member-a', organization: 'org-a' });
  port.rpc.mockReset().mockResolvedValue(tokyo);
  screen = await render(h(Clock)); await settle();
  expect(shown()).toBe('Asia/Tokyo answered');
});
afterEach(async () => { await screen?.unmount(); screen = null; });

// #9446: the field and the open picker of a form stand on this clock. They must
// not go away each time the sign-in is renewed in the background.
it('keeps the clock that was read while a renewed sign-in reads it again, also when that read fails', async () => {
  let answer!: (value: Answer) => void;
  port.rpc.mockReturnValue(new Promise((done) => { answer = done; }));
  port.token = 'renewed'; await again();
  expect(port.rpc).toHaveBeenCalledTimes(2);
  expect(shown()).toBe('Asia/Tokyo answered');
  await act(async () => { answer({ data: null, error: { message: 'offline' } }); });
  expect(shown()).toBe('Asia/Tokyo answered');
});

it.each([['person', 'member-b'], ['organization', 'org-b']] as [string, string][])('never carries the clock to another %s', async (key, value) => {
  port.rpc.mockReturnValue(new Promise(() => {}));
  Object.assign(port, { [key]: value }); await again();
  expect(shown()).toBe('none reading');
});
