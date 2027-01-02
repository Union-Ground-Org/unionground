// @vitest-environment jsdom
// UX-UNIONGROUND-AUDIT-APPS-BOX-INSIDE-BOX-20261207 (#12884): the App theme card
// on Account shows Union green as a plain row (swatch, name, check), not as an
// outlined card inside the card (ios-steward-234, ios-coordinator-220,
// ios-admin-166). Read from what the section actually renders. #12755: once a
// person holds a reward theme, the rows become a choice, Union green always
// among them.
import { createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';

const drawn = vi.hoisted(() => ({ styles: new Map<string, Record<string, unknown>>(), icons: [] as string[] }));
const state = vi.hoisted(() => ({ items: [] as { key: string; kind: string; earned: boolean; labelEn: string; labelEs: string; selected: boolean | null }[] | null,
  effective: 'union-ground', selected: 'union-ground', choose: async (_key: string) => undefined as void }));
// Named first: the pinned Semgrep parser refuses an inline `typeof import()` generic.
type StandInModule = typeof import('../testing/reactNativeStandIn');
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ mode: 'authenticated' }) }));
vi.mock('react-native', async () => {
  const standIn = await vi.importActual<StandInModule>('../testing/reactNativeStandIn');
  const record = (props: { style?: unknown; testID?: string }) => {
    if (props.testID) drawn.styles.set(props.testID, Object.assign({}, ...([props.style].flat(Infinity) as Record<string, unknown>[]).filter(Boolean)));
  };
  return {
    ...standIn,
    // Records the flattened style of each View and Pressable that carries a test id.
    View: (props: { style?: unknown; testID?: string; children?: ReactNode }) => {
      record(props);
      return standIn.View(props as Parameters<typeof standIn.View>[0]);
    },
    Pressable: (props: { style?: unknown; testID?: string; children?: ReactNode }) => {
      record(props);
      return standIn.Pressable(props as Parameters<typeof standIn.Pressable>[0]);
    },
  };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name }: { name: string }) => { drawn.icons.push(name); return null; } }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({
  useTheme: () => palette['union-ground'],
  useNativeFreeCosmetics: () => ({ workspace: state.items ? { items: state.items } : null }),
  useThemePreference: () => ({ effectiveTheme: state.effective, selectedTheme: state.selected, chooseTheme: (key: string) => state.choose(key) }),
}));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ t: (text: string) => text, catalogLabel: (text: string) => text }) }));
const { getExposed, press, render } = await import('../testing/reactNativeStandIn');
const { ThemeSection } = await import('./ThemeSection');

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => {
  await unmount?.(); unmount = null; drawn.styles.clear(); drawn.icons = [];
  state.items = []; state.effective = 'union-ground'; state.selected = 'union-ground'; state.choose = async () => undefined;
});
const aubergine = { key: 'aubergine-gold', kind: 'theme', labelEn: 'Aubergine and gold', labelEs: 'Berenjena y oro', earned: true, selected: null };

describe('the App theme card', () => {

  it('stays a plain row, with no choice, until a reward theme is earned', async () => {
    state.items = [{ ...aubergine, earned: false }, { key: 'golden-hour', kind: 'theme', labelEn: 'Golden Hour', labelEs: 'Hora dorada', earned: true, selected: true }];
    const view = await render(h(ThemeSection));
    unmount = () => view.unmount();
    expect(view.container.querySelector('[role="radiogroup"]')).toBeNull();
    expect(drawn.styles.has('theme-option-aubergine-gold')).toBe(false);
    expect(view.container.textContent).not.toContain('Golden Hour');
  });
});
