// @vitest-environment jsdom
// Record #13874, ledger 1775: in the channel settings panel a disabled
// Remove keyword button writes its reason (button system B, area 12) under
// Remove, never as a third item in the keyword's row beside the keyword and
// the action. Read from the rendered tree: the row holds the keyword and one
// column, and that column holds Remove and then its reason.
import { act, cloneElement, createElement as h, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import palette from '../theme/palette.json';

type Surface = { style: Record<string, unknown>; onPress?: () => void; disabled?: boolean; hint?: string; state?: { disabled?: boolean; busy?: boolean } };
const pressed = vi.hoisted(() => ({ surfaces: new Map<string, Surface>() }));
const port = vi.hoisted(() => ({ rpc: vi.fn(), client: vi.fn(), save: vi.fn<(...args: unknown[]) => Promise<unknown>>(), saved: vi.fn() }));

// The stand-in View, with the layout it was given written on its element.
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return {
    ...native,
    View: (props: { style?: unknown; children?: ReactNode }) => {
      const flat = native.StyleSheet.flatten(props.style) as Record<string, unknown>;
      return cloneElement(native.View(props as never) as ReactElement, {
        'data-direction': String(flat.flexDirection ?? 'column'),
        'data-shrink': flat.flexShrink === undefined ? undefined : String(flat.flexShrink),
        'data-align': flat.alignItems === undefined ? undefined : String(flat.alignItems),
      } as never);
    },
  };
});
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
  PressableScale: ({ style, accessibilityLabel, accessibilityHint, accessibilityState, onPress, disabled, children }: {
    style?: unknown; accessibilityLabel?: string; accessibilityHint?: string; accessibilityState?: Surface['state']; onPress?: () => void; disabled?: boolean; children?: ReactNode;
  }) => {
    const flat = Object.assign({}, ...([style].flat(Infinity) as Record<string, unknown>[]).filter(Boolean));
    pressed.surfaces.set(String(accessibilityLabel), { style: flat, onPress, disabled, hint: accessibilityHint, state: accessibilityState });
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

const { render } = await import('../testing/reactNativeStandIn');
const { SystemBButtons } = await import('../theme/buttonSystem');
const { minimumTouchTarget } = await import('../theme/tokens');
const { nativeUiText } = await import('../lib/nativeUiCopy');
const { UNAVAILABLE_CHANNEL_CONTROLS } = await import('../lib/channelControlsShared');
const { ChannelSettingsPanel } = await import('./ChannelControls');

const KEYWORD = 'Union Ground';
const controls = { ...UNAVAILABLE_CHANNEL_CONTROLS, available: true, organizationId: 'org-a', keywordLimit: 40, keywordCount: 1,
  spaces: { 'space-a': { spaceId: 'space-a', level: 'mentions', keywords: [KEYWORD], muted: false, mutedUntil: null, muteActive: false } },
  switches: { ...UNAVAILABLE_CHANNEL_CONTROLS.switches, keywordAlerts: true, channelMute: true, notificationLevels: true } } as never;
const saved = { spaceId: 'space-a', level: 'all', keywords: [KEYWORD], muted: false, mutedUntil: null, muteActive: false };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; }

let unmount: (() => Promise<void>) | null = null;
beforeEach(() => {
  vi.clearAllMocks(); pressed.surfaces.clear();
  port.client.mockResolvedValue({ rpc: port.rpc });
  port.rpc.mockImplementation(async (...args: unknown[]) => ({ data: await port.save(...args), error: null, status: 200 }));
});
afterEach(async () => { await unmount?.(); unmount = null; app.memberLanguage = 'en'; });

async function drawBusy(language: 'en' | 'es', systemB: boolean) {
  app.memberLanguage = language;
  const t = nativeUiText(language);
  const pending = deferred<unknown>();
  port.save.mockReturnValueOnce(pending.promise);
  const panel = h(ChannelSettingsPanel, { spaceID: 'space-a', controls, onSaved: port.saved });
  const view = await render(h(SystemBButtons, { enabled: systemB }, panel));
  unmount = () => view.unmount();
  // A level change is the write in flight that holds Remove disabled.
  await act(async () => { pressed.surfaces.get(t('Every post'))!.onPress?.(); });
  const remove = t('Remove keyword {keyword}', { keyword: KEYWORD });
  const reason = t('Wait for the current action to finish.');
  const keyword = [...view.container.querySelectorAll('span')].find((node) => node.textContent === KEYWORD)!;
  return { container: view.container, pending, remove, reason, row: keyword.parentElement!, keyword };
}

function expectReasonUnderRemove(row: Element, keyword: Element, remove: string, reason: string) {
  const button = row.querySelector(`[aria-label="${remove}"]`)!;
  const reasonNode = [...row.querySelectorAll('span')].find((node) => node.textContent === reason)!;
  expect(row.getAttribute('data-direction')).toBe('row');
  // The row holds two items: the keyword and the action column. Before the
  // fix it held three, the reason beside Remove.
  expect([...row.children]).toHaveLength(2);
  expect(row.children[0]).toBe(keyword);
  const action = row.children[1]!;
  expect(reasonNode.parentElement).toBe(action);
  expect(button.parentElement).toBe(action);
  expect(action.getAttribute('data-direction')).toBe('column');
  // The column may narrow so a long reason wraps instead of running off.
  expect(action.getAttribute('data-shrink')).toBe('1');
  // Remove first, then its reason: under it.
  expect([...action.children].indexOf(button)).toBeLessThan([...action.children].indexOf(reasonNode));
  // Said once in the row.
  expect(row.textContent!.split(reason)).toHaveLength(2);
}

describe.each<'en' | 'es'>(['en', 'es'])('a disabled Remove keyword in %s', (language) => {
  it('writes its reason under Remove in the System B area, keeping its name, hint, target and inert press', async () => {
    const { pending, remove, reason, row, keyword } = await drawBusy(language, true);
    const surface = pressed.surfaces.get(remove)!;
    expect(surface.state).toMatchObject({ disabled: true, busy: false });
    expect(surface.hint).toBe(reason);
    expect(surface.style.minHeight).toBeGreaterThanOrEqual(minimumTouchTarget);
    expectReasonUnderRemove(row, keyword, remove, reason);
    // A press explains and never writes: still one save (the level change), still one reason.
    await act(async () => { surface.onPress?.(); surface.onPress?.(); });
    expect(port.save).toHaveBeenCalledTimes(1);
    expectReasonUnderRemove(row, keyword, remove, reason);
    // The write lands: Remove is live again, its reason gone, the row still two items.
    await act(async () => { pending.resolve(saved); await new Promise((done) => { setTimeout(done, 0); }); });
    const live = pressed.surfaces.get(remove)!;
    expect(live.state).toMatchObject({ disabled: false });
    expect(row.textContent).not.toContain(reason);
    expect([...row.children]).toHaveLength(2);
    port.save.mockResolvedValueOnce({ ...saved, keywords: [] });
    await act(async () => { live.onPress?.(); });
    expect(port.save).toHaveBeenCalledTimes(2);
  });

  it('writes the pressed reason under Remove outside the System B areas too', async () => {
    const { remove, reason, row, keyword } = await drawBusy(language, false);
    expect(row.textContent).not.toContain(reason);
    await act(async () => { pressed.surfaces.get(remove)!.onPress?.(); });
    expect(port.save).toHaveBeenCalledTimes(1);
    expectReasonUnderRemove(row, keyword, remove, reason);
  });
});
