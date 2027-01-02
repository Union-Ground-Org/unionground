// @vitest-environment jsdom
import { act, createElement as h, type ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, type Rendered } from '../testing/reactNativeStandIn';

// #9446: every message row holds its own closed reminder sheet. A closed sheet
// reads no group clock: a conversation of 200 rows would send hundreds of reads.
const port = vi.hoisted(() => ({
  rpc: vi.fn<(name: string) => Promise<{ data: unknown; error: unknown }>>(),
  token: 'first',
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', sessionRestricted: false, organizationID: 'org-a', chapterMemberships: [], dashboard: { member: { chapterID: 'chapter-a' } },
  session: { access_token: port.token, user: { id: 'member-a' } },
}) }));
vi.mock('../services/supabase', async () => {
  const { stubSessionWriter } = await import('../testing/stubSessionWriter');
  return { captureSessionWriter: () => stubSessionWriter(() => ({ rpc: port.rpc })), createCapturedSessionRpcClient: () => ({ rpc: port.rpc }), getSupabaseClient: () => null };
});
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => true, useScreenReaderKnownOff: () => false }));
vi.mock('./MessageHoldMenu', () => ({ MessageHoldMenu: () => null }));

import { NativeMessageActions } from './NativeMessageActions';
import { ReminderPicker } from './ReminderPicker';

let screen: Rendered | null = null;
beforeEach(() => { port.token = 'first'; port.rpc.mockReset().mockResolvedValue({ data: { released: false }, error: null }); });
afterEach(async () => { await screen?.unmount(); screen = null; });
const settle = () => act(async () => { await vi.dynamicImportSettled(); });
const reads = () => port.rpc.mock.calls.filter(([name]) => name === 'get_group_time_zones').length;

type RowProps = ComponentProps<typeof NativeMessageActions>;
const rows = (count: number) => h('div', null, ...Array.from({ length: count }, (_row, index) => {
  const props: RowProps = { sourceKind: 'private', messageID: `message-${index}`, onCompose: () => undefined, accessibilityLabel: `Row ${index}`,
    quiet: true, onConnectedActions: () => undefined, children: () => h('span', null, 'Message') };
  return h(NativeMessageActions, { ...props, key: index });
}));

it('reads no clock for message rows whose reminder sheets are closed, also after a token refresh', async () => {
  // One row at a time: Vitest answers simultaneous imports of a stand-in with the real module.
  screen = await render(rows(1)); await settle();
  for (const count of [2, 3]) { await screen.rerender(rows(count)); await settle(); }
  expect(reads()).toBe(0);
  port.token = 'refreshed';
  await screen.rerender(rows(3)); await settle();
  expect(reads()).toBe(0);
});

it('reads the clock once when a reminder sheet opens', async () => {
  const sheet = (visible: boolean) => h(ReminderPicker, { visible, onClose: vi.fn(), onConfirm: vi.fn() });
  screen = await render(sheet(false)); await settle();
  expect(reads()).toBe(0);
  await screen.rerender(sheet(true)); await settle();
  expect(reads()).toBe(1);
});
