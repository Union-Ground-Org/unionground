// @vitest-environment jsdom
// Record #13874, ledger 1775: while the keyboard is up, the channel settings
// panel docks Add keyword into the keyboard dock's row
// (KeyboardActionDock). Its button system B reason (area 12) sits under
// Add keyword there too, never as a second item in that row beside it.
// The real KeyboardDockHost draws the dock, inside SystemBButtons as
// app/channel/[id].tsx nests the Screen that holds it.
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import palette from '../theme/palette.json';

type Surface = { style: Record<string, unknown>; onPress?: () => void; hint?: string; state?: { disabled?: boolean; busy?: boolean } };
const pressed = vi.hoisted(() => ({ surfaces: new Map<string, Surface>() }));
const keyboard = vi.hoisted(() => ({ listeners: [] as { event: string; handler: (event: unknown) => void }[] }));
const port = vi.hoisted(() => ({ rpc: vi.fn(), client: vi.fn(), save: vi.fn<(...args: unknown[]) => Promise<unknown>>(), saved: vi.fn() }));

vi.mock('react-native', async () => {
  const reveal = (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks;
  return {
    ...reveal,
    // The dock's action row, with its content's direction.
    ScrollView: ({ contentContainerStyle, testID, children }: { contentContainerStyle?: unknown; testID?: string; children?: ReactNode }) => {
      const flat = reveal.StyleSheet.flatten(contentContainerStyle) as Record<string, unknown> | undefined;
      return h('div', { 'data-testid': testID, 'data-direction': String(flat?.flexDirection ?? 'column') }, children);
    },
    Keyboard: {
      addListener: (event: string, handler: (event: unknown) => void) => {
        const entry = { event, handler };
        keyboard.listeners.push(entry);
        return { remove: () => { keyboard.listeners.splice(keyboard.listeners.indexOf(entry), 1); } };
      },
      dismiss: () => undefined,
    },
  };
});
type ScreenKeyboardRevealModule = typeof import('./ScreenKeyboardReveal');
vi.mock('./ScreenKeyboardReveal', async (original) => ({
  ...(await original<ScreenKeyboardRevealModule>()),
  ...(await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn,
}));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
type PressableScaleModule = typeof import('./PressableScale');
vi.mock('./PressableScale', async (original) => ({
  ...(await original<PressableScaleModule>()),
  // Records what each Button hands its pressable surface (as buttonSystemBAreas does).
  PressableScale: ({ style, accessibilityLabel, accessibilityHint, accessibilityState, onPress, children }: {
    style?: unknown; accessibilityLabel?: string; accessibilityHint?: string; accessibilityState?: Surface['state']; onPress?: () => void; children?: ReactNode;
  }) => {
    const flat: Record<string, unknown> = Object.assign({}, ...([style].flat(Infinity) as Record<string, unknown>[]).filter(Boolean));
    pressed.surfaces.set(String(accessibilityLabel), { style: flat, onPress, hint: accessibilityHint, state: accessibilityState });
    return h('div', { role: 'button', 'aria-label': accessibilityLabel }, children);
  },
}));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({
  client: port.client, isCurrent: async () => true, check: async () => 'current',
}) }));
const session = { access_token: 'test-session-a', user: { id: 'member-a' } } as Session;
const app = { mode: 'authenticated', session, organizationID: 'org-a', memberLanguage: 'en',
  dashboard: { member: { chapterID: 'chapter-a' } }, chapterMemberships: [{ chapterID: 'chapter-a', selected: true }], authorizedRoles: [] as string[],
  resumeDraftReads: { dashboard: true, memberships: true, staff: true } };
vi.mock('../state/AppProvider', () => ({ useApp: () => app }));

const { render, getExposed, type: typeText } = await import('../testing/reactNativeStandIn');
const { RevealPage, focusField, liftLeavesCovered, resetKeyboardReveal, keyboardActionDock } = await import('../testing/keyboardRevealStandIn');
const { KeyboardDockHost } = await import('./KeyboardActionDock');
const { SystemBButtons } = await import('../theme/buttonSystem');
const { minimumTouchTarget } = await import('../theme/tokens');
const { nativeUiText } = await import('../lib/nativeUiCopy');
const { UNAVAILABLE_CHANNEL_CONTROLS } = await import('../lib/channelControlsShared');
const { ChannelSettingsPanel } = await import('./ChannelControls');

const KEYWORD = 'Union Ground';
const controls = { ...UNAVAILABLE_CHANNEL_CONTROLS, available: true, organizationId: 'org-a', keywordLimit: 40, keywordCount: 1,
  spaces: { 'space-a': { spaceId: 'space-a', level: 'mentions', keywords: [KEYWORD], muted: false, mutedUntil: null, muteActive: false } },
  switches: { ...UNAVAILABLE_CHANNEL_CONTROLS.switches, keywordAlerts: true } } as never;

let unmount: (() => Promise<void>) | null = null;
beforeEach(() => {
  vi.clearAllMocks(); pressed.surfaces.clear(); resetKeyboardReveal(); keyboard.listeners.length = 0;
  port.client.mockResolvedValue({ rpc: port.rpc });
  port.rpc.mockImplementation(async (...args: unknown[]) => ({ data: await port.save(...args), error: null, status: 200 }));
});
afterEach(async () => { await unmount?.(); unmount = null; app.memberLanguage = 'en'; });

describe.each<'en' | 'es'>(['en', 'es'])('a docked Add keyword in %s', (language) => {
  it('writes its reason under Add keyword in the keyboard dock, keeping its name, hint, target and inert press', async () => {
    app.memberLanguage = language;
    const t = nativeUiText(language);
    const add = t('Add keyword');
    const reason = t('Type a keyword to add it.');
    const view = await render(h(SystemBButtons, { enabled: true }, h(RevealPage, null,
      h(KeyboardDockHost, null, h(ChannelSettingsPanel, { spaceID: 'space-a', controls, onSaved: port.saved })))));
    unmount = () => view.unmount();
    await act(async () => {
      for (const entry of [...keyboard.listeners]) if (entry.event === 'keyboardDidShow') entry.handler({ endCoordinates: { screenY: 400, height: 267 } });
    });
    const field = getExposed(view.container, t('New keyword'));
    await focusField(field);
    await liftLeavesCovered();
    const dock = keyboardActionDock(view.container)!;
    expect(dock).not.toBeNull();
    const button = dock.querySelector(`[aria-label="${add}"]`)!;
    const reasonNode = [...dock.querySelectorAll('span')].find((node) => node.textContent === reason)!;
    expect(button).not.toBeNull();
    expect(reasonNode).toBeTruthy();
    // The row holds one item: a column with Add keyword and then
    // its reason. Before the fix the row held both, side by side.
    const row = dock.querySelector('[data-testid="keyboard-action-dock-actions"]')!;
    expect(row.getAttribute('data-direction')).toBe('row');
    expect([...row.children]).toHaveLength(1);
    const column = row.children[0]!;
    expect(button.parentElement).toBe(column);
    expect(reasonNode.parentElement).toBe(column);
    expect([...column.children].indexOf(button)).toBeLessThan([...column.children].indexOf(reasonNode));
    // Said once in the dock.
    expect(dock.textContent!.split(reason)).toHaveLength(2);
    const surface = pressed.surfaces.get(add)!;
    expect(surface.state).toMatchObject({ disabled: true });
    expect(surface.hint).toBe(reason);
    expect(surface.style.minHeight).toBeGreaterThanOrEqual(minimumTouchTarget);
    // A press explains and never writes.
    await act(async () => { surface.onPress?.(); surface.onPress?.(); });
    expect(port.save).not.toHaveBeenCalled();
    // A keyword typed: Add keyword is live, its reason gone, the row one item, one press writes once.
    await typeText(field, 'Committee members');
    expect(keyboardActionDock(view.container)!.textContent).not.toContain(reason);
    expect([...row.children]).toHaveLength(1);
    const live = pressed.surfaces.get(add)!;
    expect(live.state).toMatchObject({ disabled: false });
    port.save.mockResolvedValueOnce({ spaceId: 'space-a', level: 'mentions', keywords: [KEYWORD, 'Committee members'], muted: false, mutedUntil: null, muteActive: false });
    await act(async () => { live.onPress?.(); await new Promise((done) => { setTimeout(done, 0); }); });
    expect(port.save).toHaveBeenCalledTimes(1);
  });
});
