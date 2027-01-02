// @vitest-environment jsdom
// #13874 area 11: a System B button that turns disabled while it is on screen
// showed its enabled fill under the grey disabled label (Confirm sign out held
// by another account change: #5e6a64 on #0e4034, 2.07:1, on both phones).
// The press layer's animated style dropped its fill key when the button was
// disabled, and Reanimated keeps the last value it applied for a key the
// worklet stops returning. It came back on the case page's Save assignment (a
// Pixel emulator, Dec 24, 2026): an animated fill can also simply stay behind.
// So the press fill is a layer of its own, and this test keeps two rules: no
// animated style of the button sets a fill, and the layer is gone once blocked.
import { createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';
import { button } from '../theme/buttonSystem';

type PressHandlers = { onPressIn?: (event: object) => void; onPressOut?: (event: object) => void };
const seen = vi.hoisted(() => ({ surface: {} as Record<string, unknown>, kept: {} as Record<string, unknown>, applied: {} as Record<string, unknown>, layer: null as Record<string, unknown> | null, pressable: null as PressHandlers | null }));
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  return {
    ...standIn,
    Pressable: (props: Parameters<typeof standIn.Pressable>[0] & PressHandlers) => {
      seen.pressable = props;
      return standIn.Pressable(props);
    },
  };
});
vi.mock('react-native-reanimated', async () => {
  const standIn = await import('../testing/reanimatedStandIn');
  return {
    ...standIn,
    // PressableScale draws [surface, animated]: what the animated style sets
    // stays applied until it sets something else, as on the native view.
    default: { View: ({ style, children }: { style?: unknown[]; children?: ReactNode }) => {
      const parts = [style].flat(Infinity).filter(Boolean) as Record<string, unknown>[];
      // The pressed fill is the only childless view.
      if (children === undefined) { seen.layer = Object.assign({}, ...parts); return h('div', null); }
      seen.layer = null;
      const animated = parts.at(-1) ?? {};
      seen.surface = Object.assign({}, ...parts.slice(0, -1));
      // The Android view also keeps a style key the next render leaves out
      // (the dashed edge seen on the Pixel, below).
      Object.assign(seen.kept, seen.surface);
      Object.assign(seen.applied, animated);
      return h('div', null, children);
    } },
  };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => false }));

const { act } = await import('react');
const { getExposed, render } = await import('../testing/reactNativeStandIn');
const { HomeAccountButton } = await import('../features/HomeAccountButton');
const { Button } = await import('./ui');
const { SystemBButtons } = await import('../theme/buttonSystem');

const shownFill = () => (seen.applied.backgroundColor ?? (seen.layer?.opacity === 1 ? seen.layer.backgroundColor : seen.surface.backgroundColor)) as string;

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => { await unmount?.(); unmount = null; seen.surface = {}; seen.kept = {}; seen.applied = {}; seen.layer = null; seen.pressable = null; });

type State = { disabled?: boolean; busy?: boolean };
async function mountSequence(variant: 'primary' | 'quiet', label: string, reason: string, states: readonly State[]) {
  const element = (state: State) => h(HomeAccountButton, { label, variant, disabledReason: reason, onPress: () => undefined, ...state });
  const view = await render(element(states[0]!));
  unmount = () => view.unmount();
  const fills: string[] = [shownFill()];
  for (const state of states.slice(1)) {
    await view.rerender(element(state));
    fills.push(shownFill());
  }
  return { view, fills };
}

describe('a System B button that changes state while mounted', () => {
  it.each([
    ['Confirm sign out', 'Wait for the account change to finish.'],
    ['Confirmar cierre de sesión', 'Espera a que termine el cambio en tu cuenta.'],
  ])('shows the disabled fill for %s once held, and its own fill again when released', async (label, reason) => {
    const { view, fills } = await mountSequence('primary', label, reason, [{}, { disabled: true }, {}, { disabled: true }]);
    expect(fills).toEqual([button.primary.fill, button.disabled.fill, button.primary.fill, button.disabled.fill]);
    expect(seen.surface).toMatchObject({ borderStyle: 'dashed', borderColor: button.disabled.edge });
    expect(getExposed(view.container, label).getAttribute('aria-description')).toBe(reason);
  });

  it('keeps the live fill while busy and takes the disabled fill when the wait passes to another action', async () => {
    const { fills } = await mountSequence('primary', 'Confirm sign out', 'Signing out…', [
      {}, { busy: true }, { disabled: true }, { busy: true }, {},
    ]);
    expect(fills).toEqual([button.primary.fill, button.primary.fill, button.disabled.fill, button.primary.fill, button.primary.fill]);
  });

  it.each([['Cancel', 'Signing out…'], ['Cancelar', 'Cerrando sesión…']])('keeps a held quiet %s transparent', async (label, reason) => {
    const { fills } = await mountSequence('quiet', label, reason, [{}, { disabled: true }, {}]);
    expect(fills).toEqual([button.tertiary.fill, 'transparent', button.tertiary.fill]);
  });

  it('drops a press held when the button turns disabled, and shows no pressed fill once enabled again', async () => {
    const element = (state: State) => h(HomeAccountButton, { label: 'Confirm sign out', variant: 'primary', disabledReason: 'Wait for the account change to finish.', onPress: () => undefined, ...state });
    const view = await render(element({}));
    unmount = () => view.unmount();
    // The stand-in reads the animated style on each render, so a redraw shows the press.
    await act(async () => { seen.pressable?.onPressIn?.({}); });
    await view.rerender(element({}));
    expect(shownFill()).toBe(button.primary.fillPressed);
    await view.rerender(element({ disabled: true }));
    expect(shownFill()).toBe(button.disabled.fill);
    expect(seen.layer).toBeNull();
    expect(seen.applied).not.toHaveProperty('backgroundColor');
    await act(async () => { seen.pressable?.onPressOut?.({}); });
    await view.rerender(element({}));
    expect(shownFill()).toBe(button.primary.fill);
  });
});

// #13874 areas 12 to 14 reach the shared Button through the route scope
// (SystemBButtons), not area 11's HomeAccountButton: the same fill rule holds.
describe('a Button under the areas 12 to 14 scope that changes state while mounted', () => {
  async function scopedSequence(variant: 'primary' | 'quiet', label: string, reason: string, states: readonly State[]) {
    const element = (state: State) => h(SystemBButtons, null, h(Button, { label, variant, disabledReason: reason, onPress: () => undefined, ...state }));
    const view = await render(element(states[0]!));
    unmount = () => view.unmount();
    const fills: string[] = [shownFill()];
    for (const state of states.slice(1)) {
      await view.rerender(element(state));
      fills.push(shownFill());
    }
    return { view, fills };
  }

  it.each([
    ['Add keyword', 'Wait for the current action to finish.'],
    ['Agregar palabra clave', 'Espera a que termine la acción en curso.'],
  ])('shows the disabled fill for %s once blocked, and its own fill again when released', async (label, reason) => {
    const { view, fills } = await scopedSequence('primary', label, reason, [{}, { disabled: true }, {}, { disabled: true }]);
    expect(fills).toEqual([button.primary.fill, button.disabled.fill, button.primary.fill, button.disabled.fill]);
    expect(seen.surface).toMatchObject({ borderStyle: 'dashed', borderColor: button.disabled.edge });
    expect(getExposed(view.container, label).getAttribute('aria-description')).toBe(reason);
  });

  it('keeps the live fill while its own write is busy, even when the screen also disables it', async () => {
    const { fills } = await scopedSequence('primary', 'Save hours', 'Wait for the current action to finish.', [
      {}, { busy: true, disabled: true }, { disabled: true }, {},
    ]);
    expect(fills).toEqual([button.primary.fill, button.primary.fill, button.disabled.fill, button.primary.fill]);
  });

  it.each([['Cancel', 'Wait for the current action to finish.'], ['Cancelar', 'Espera a que termine la acción en curso.']])('keeps a blocked quiet %s transparent', async (label, reason) => {
    const { fills } = await scopedSequence('quiet', label, reason, [{}, { disabled: true }, {}]);
    expect(fills).toEqual([button.tertiary.fill, 'transparent', button.tertiary.fill]);
  });
});

// #13874 areas 12 to 14 on Android (Pixel 10a, Dec 14, 2026): the case
// Attachments buttons start disabled while the list loads, then enable on
// screen. The enabled style left out borderStyle, the native view kept the
// disabled 'dashed', and Choose document, Scan document and Archived files
// drew a green dashed edge while live. Every enabled style names its edge.
describe('a Button enabled after it was mounted disabled', () => {
  const wait = 'Wait for the current action to finish.';
  type EdgeCase = [string, () => (state: State) => ReturnType<typeof h>, string | undefined];
  it.each<EdgeCase>([
    ['scoped secondary', () => (state: State) => h(SystemBButtons, null, h(Button, { label: 'Archived files', variant: 'secondary', disabledReason: wait, onPress: () => undefined, ...state })), button.secondary.edge],
    ['scoped destructive', () => (state: State) => h(SystemBButtons, null, h(Button, { label: 'Archivar', variant: 'destructive', disabledReason: 'Espera a que termine la acción en curso.', onPress: () => undefined, ...state })), button.destructive.edge],
    ['area 11 primary', () => (state: State) => h(HomeAccountButton, { label: 'Confirm sign out', variant: 'primary', disabledReason: wait, onPress: () => undefined, ...state }), undefined],
    ['unscoped secondary', () => (state: State) => h(Button, { label: 'Choose document', variant: 'secondary', onPress: () => undefined, ...state }), undefined],
  ])('draws a solid edge once a %s is enabled', async (_kind, make, edge) => {
    const element = make();
    const view = await render(element({ disabled: true }));
    unmount = () => view.unmount();
    expect(seen.kept.borderStyle).toBe('dashed');
    await view.rerender(element({}));
    expect(seen.kept.borderStyle).toBe('solid');
    if (edge) expect(seen.kept.borderColor).toBe(edge);
    await view.rerender(element({ disabled: true }));
    expect(seen.kept.borderStyle).toBe('dashed');
  });
});
