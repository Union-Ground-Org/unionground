// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, Pressable, render, setPlatform, Text, View, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// #14614: with VoiceOver a chart somebody shared was one button named by its
// code, "Emeka Nwosu: [pulse-chart:…]". Its months, figures and buttons were
// inside that button, so nobody using a screen reader could reach them.
const port = vi.hoisted(() => ({ rpc: vi.fn(), actions: null as ((event: { nativeEvent: { actionName: string } }) => void) | null, tap: null as (() => void) | null }));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  const Spy = (props: Parameters<typeof native.View>[0] & { onAccessibilityAction?: typeof port.actions; onAccessibilityTap?: () => void }) => {
    if (props.onAccessibilityAction) port.actions = props.onAccessibilityAction;
    if (props.onAccessibilityTap) port.tap = props.onAccessibilityTap;
    return native.View(props);
  };
  return { ...native, View: Spy };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ session: { user: { id: 'member-1' } } }) }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => ({ rpc: port.rpc }), 'member-1'),
  getSupabaseClient: () => null,
}));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => true, useScreenReaderKnownOff: () => false }));
vi.mock('./MessageHoldMenu', () => ({ MessageHoldMenu: () => null }));
vi.mock('./ReminderPicker', () => ({ ReminderPicker: () => null }));

import { NativeMessageActions } from './NativeMessageActions';

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; port.rpc.mockReset(); port.actions = null; port.tap = null; setPlatform('ios'); });

const refresh = vi.fn();
const message = (separateName: boolean, onCompose = vi.fn()) => h(NativeMessageActions, {
  sourceKind: 'channel', messageID: 'm1', accessibilityLabel: 'Emeka Nwosu: Shared chart', separateName, onCompose,
  children: h(View, null,
    h(Text, null, 'Campaign action sign-ups'),
    h(View, { accessible: true, accessibilityLabel: 'Apr 2026: 62' }),
    h(Pressable, { accessibilityLabel: 'Refresh live chart', onPress: refresh })),
});

describe.each(['ios', 'android'] as const)('a shared chart in a message on %s', (platform) => {
  it('lets a screen reader reach its months and its buttons beside the message’s own name and actions', async () => {
    setPlatform(platform);
    const onCompose = vi.fn();
    screen = await render(message(true, onCompose));
    expect(exposedNames(screen.container)).toEqual(expect.arrayContaining(['Emeka Nwosu: Shared chart', 'Apr 2026: 62', 'Refresh live chart']));
    await press(getExposed(screen.container, 'Refresh live chart'));
    expect(refresh).toHaveBeenCalledTimes(1);
    refresh.mockClear();
    // The name keeps every message action.
    const name = getExposed(screen.container, 'Emeka Nwosu: Shared chart');
    expect(name.getAttribute('role')).toBe('button');
    expect(JSON.parse(name.dataset.accessibilityActions!).map((action: { name: string }) => action.name)).toEqual(expect.arrayContaining(['activate', 'reply', 'react']));
    await act(async () => { port.actions!({ nativeEvent: { actionName: 'reply' } }); await Promise.resolve(); });
    expect(onCompose).toHaveBeenCalledWith('reply');
    // A double tap with VoiceOver opens the actions, not the chart in front of the name.
    await act(async () => { port.tap!(); await Promise.resolve(); });
    expect(port.rpc).toHaveBeenCalledWith('get_member_message_actions', { p_source_kind: 'channel', p_message_id: 'm1' });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('keeps an ordinary message one element', async () => {
    setPlatform(platform);
    screen = await render(message(false));
    expect(exposedNames(screen.container)).toEqual(['Emeka Nwosu: Shared chart']);
  });
});
