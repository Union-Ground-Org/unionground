// @vitest-environment jsdom
import { act, createElement as h, type ComponentProps, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { ReadingFrame } from '../lib/readingRegions';
import { canOpenFeature } from '../lib/featureCatalog';
import type { LiveStaffRole } from '../lib/hatFunctions';
import palette from '../theme/palette.json';

const port = vi.hoisted(() => ({
  push: vi.fn(), announce: vi.fn(), fontScale: 1, session: { user: { id: 'fixture-member' } },
  language: 'es' as 'en' | 'es', chapterRoles: [] as LiveStaffRole[], organizationRoles: [] as LiveStaffRole[], showAll: false,
  windowWidth: 390,
  rowLayout: null as null | ((event: { nativeEvent: { layout: { width: number; height: number; x: number; y: number } } }) => void),
}));
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  return {
    ...rn,
    AccessibilityInfo: { ...rn.AccessibilityInfo, announceForAccessibility: port.announce },
    useWindowDimensions: () => ({ ...rn.Dimensions.get(), width: port.windowWidth, fontScale: port.fontScale }),
    // The stand-in never lays out: a test delivers the Most used row's width.
    View: (props: Parameters<typeof rn.View>[0]) => {
      if (props.testID === 'most-used-row') port.rowLayout = props.onLayout as typeof port.rowLayout;
      return h(rn.View, props);
    },
    Pressable: (props: ComponentProps<typeof rn.Pressable>) => {
      const style: unknown = typeof props.style === 'function' ? props.style({ pressed: false }) : props.style;
      const { flex, flexBasis, width } = rn.StyleSheet.flatten(style) as { flex?: number; flexBasis?: string; width?: string };
      return h('div', { 'data-flex': flex, 'data-flex-basis': flexBasis, 'data-width': width }, h(rn.Pressable, props));
    },
  };
});
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children?: ReactNode }) => h('div', null, children),
}));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: ({ children }: { children?: ReactNode }) => h('div', null, children) }));
vi.mock('expo-router', () => ({
  useRouter: () => ({ back: vi.fn(), push: port.push, replace: vi.fn(), canGoBack: () => false }),
  useIsFocused: () => true,
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: ({ children }: { children?: ReactNode }) => h('div', null, children), withAlpha: (hex: string) => hex }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', memberLanguage: port.language, session: port.session,
  authorizedRoles: [...port.chapterRoles, ...port.organizationRoles],
  chapterRoles: port.chapterRoles, organizationRoles: port.organizationRoles,
  dashboard: { member: { language: 'en' } },
}) }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({
  rpc: async () => ({ data: { switches: { 'features.guidance_onboarding.feature_guides': true } }, error: null }),
}) }));
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => undefined }));
vi.mock('../services/nativeFeatureFlag', () => ({}));
vi.mock('../services/memberSwitches', () => ({}));
vi.mock('../services/navUsageStore', () => ({}));
vi.mock('./ChapterLeadershipCard', () => ({ ChapterLeadershipCard: () => null }));
vi.mock('./MemberInvitationCard', () => ({ MemberInvitationCard: () => null }));
vi.mock('./FunctionDeck', () => ({ functionIcons: {} }));
vi.mock('../features/UnionCatalogScreen', () => ({ useUnionCatalogCopy: () => ({ title: 'Directorio', disclaimer: 'Datos públicos', go: 'Ver directorio' }) }));
vi.mock('../features/onboardingGuide/useOnboardingGuide', async () => {
  const { normalizeOnboardingGuide } = await import('../lib/onboardingGuide');
  return { useOnboardingGuide: () => ({
    guide: normalizeOnboardingGuide({
      state: 'ready', applies: true, showHud: true, enrolled: true, stage: 'welcome',
      progressiveDisclosureActive: true, spotlight: 'member-support', badge: 'new_member',
      totalSteps: 4, completedSteps: 2, nextStep: { id: 'fixture-step', title: 'Meet the library team' },
    }),
    loadFailed: false, showAll: port.showAll, setShowAll: vi.fn(),
  }) };
});

import { NativeFeatureGuide } from '../features/guideLayers/GuideLayers';
import { MostUsedRow } from '../features/home/NavUsage';
import UnionScreen from '../../app/(tabs)/campaign';

let view: Rendered | null = null;
afterEach(async () => {
  await view?.unmount();
  view = null;
  port.fontScale = 1;
  port.language = 'es';
  port.chapterRoles = [];
  port.organizationRoles = [];
  port.showAll = false;
  port.windowWidth = 390;
  port.rowLayout = null;
  setPlatform('ios');
  vi.clearAllMocks();
});

it('renders and announces the optional Account guide in the Spanish profile language', async () => {
  view = await render(h(NativeFeatureGuide, { feature: 'settings' }));
  expect(view.container.textContent).toContain('Guía opcional');
  expect(view.container.textContent).toContain('Elige cómo te contacta Union Ground.');
  expect(view.container.textContent).not.toMatch(/Optional guide|Choose how Union Ground reaches you|Your sign-in is yours alone/);
  expect(getExposed(view.container, 'Entendido')).toBeTruthy();
  expect(port.announce).toHaveBeenCalledWith('Guía para Ajustes.');
});

it('localizes Home shortcuts, widening them at the largest text size and keeping their routes', async () => {
  const row = h(MostUsedRow, { weights: [{ key: 'messages', weight: 8 }, { key: 'compass', weight: 4 }] });
  view = await render(row);
  expect(view.container.textContent).toContain('Más usados');
  expect(view.container.textContent).not.toMatch(/Most used|Ask Compass|Messages/);
  // #15416: a percentage width, not a flexBasis, and no flex shorthand to zero it.
  const compass = getExposed(view.container, 'Preguntar a la Guía').parentElement?.dataset;
  expect([compass?.width, compass?.flexBasis, compass?.flex]).toEqual(['47%', undefined, undefined]);
  port.fontScale = 3.571;
  await view.rerender(h(MostUsedRow, row.props));
  expect(getExposed(view.container, 'Preguntar a la Guía').parentElement?.dataset.width).toBe('100%');
  const messages = getExposed(view.container, 'Mensajes');
  expect([messages.parentElement?.dataset.width, messages.parentElement?.dataset.flexBasis]).toEqual(['100%', undefined]);
  await press(messages);
  expect(port.push).toHaveBeenCalledWith('/messages');
  expect(getExposed(view.container, 'Preguntar a la Guía')).toBeTruthy();
});

// The pane decides the column count. The layout contract above checks
// which style property supplies the size, independently of that decision.
function shortcutSize(container: Rendered['container'], label: string) {
  const sizing = getExposed(container, label).parentElement?.dataset;
  return sizing?.width ?? sizing?.flexBasis;
}

// Standards 3.5 and 4.1: the iPhone Duo's cover pane leaves the row about
// 318pt, while the whole window can read 900pt. At 1.5x text "Preguntar" no
// longer fits half that row, so each shortcut takes the full line.
it.each<['en' | 'es', string]>([
  ['en', 'Ask the Guide'],
  ['es', 'Preguntar a la Guía'],
])('sizes the Most used shortcuts to the row they are in, not the whole window, in %s', async (language, compass) => {
  port.language = language;
  port.windowWidth = 900;
  port.fontScale = 1.5;
  const row = h(MostUsedRow, { weights: [{ key: 'messages', weight: 8 }, { key: 'compass', weight: 4 }] });
  view = await render(row);
  expect(shortcutSize(view.container, compass)).toBe('47%');
  await act(async () => { port.rowLayout!({ nativeEvent: { layout: { width: 318, height: 120, x: 0, y: 0 } } }); });
  expect(shortcutSize(view.container, compass)).toBe('100%');
  await act(async () => { port.rowLayout!({ nativeEvent: { layout: { width: 820, height: 60, x: 0, y: 0 } } }); });
  expect(shortcutSize(view.container, compass)).toBe('47%');
});

it('starts the Most used row from the pane the reading frame gives, before it is measured', async () => {
  port.windowWidth = 900;
  port.fontScale = 1.5;
  const row = h(MostUsedRow, { weights: [{ key: 'messages', weight: 8 }, { key: 'compass', weight: 4 }] });
  view = await render(h(ReadingFrame.Provider, { value: { width: 350, height: 800, contentWidth: 350 } }, row));
  expect(shortcutSize(view.container, 'Preguntar a la Guía')).toBe('100%');
});

it('keeps an ordinary phone on its Most used layout and measures an Android pane', async () => {
  port.fontScale = 1.2;
  const row = h(MostUsedRow, { weights: [{ key: 'messages', weight: 8 }, { key: 'compass', weight: 4 }] });
  view = await render(row);
  expect(shortcutSize(view.container, 'Preguntar a la Guía')).toBe('47%');
  await act(async () => { port.rowLayout!({ nativeEvent: { layout: { width: 390 - 32, height: 60, x: 0, y: 0 } } }); });
  expect(shortcutSize(view.container, 'Preguntar a la Guía')).toBe('47%');
  await view.unmount();
  setPlatform('android');
  port.windowWidth = 900;
  port.fontScale = 1.5;
  view = await render(row);
  await act(async () => { port.rowLayout!({ nativeEvent: { layout: { width: 318, height: 120, x: 0, y: 0 } } }); });
  expect(shortcutSize(view.container, 'Preguntar a la Guía')).toBe('100%');
});

it.each<['en' | 'es', string]>([
  ['en', 'Pulse'],
  ['es', 'Pulso'],
])('uses the Pulse page name for the most-used shortcut in %s', async (language, label) => {
  port.language = language;
  view = await render(h(MostUsedRow, { weights: [{ key: 'pulse', weight: 8 }] }));
  await press(getExposed(view.container, label));
  expect(port.push).toHaveBeenCalledExactlyOnceWith('/pulse');
});
