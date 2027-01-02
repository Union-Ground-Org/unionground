// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

type StandInModule = typeof import('../testing/reactNativeStandIn');
type StyleValue = Record<string, unknown>;

const state = vi.hoisted(() => ({
  language: 'en' as NativeLanguage,
  stored: 'off' as string | null,
}));

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => state.stored),
  setItemAsync: vi.fn(async (_key: string, value: string) => { state.stored = value; }),
}));

vi.mock('../state/AppProvider', () => ({ useApp: () => ({ mode: 'authenticated' }) }));
vi.mock('react-native', async () => {
  const rn: StandInModule = await import('../testing/reactNativeStandIn');
  const flatten = (style: unknown): StyleValue => {
    const resolved = typeof style === 'function'
      ? (style as (input: { pressed: boolean }) => unknown)({ pressed: false })
      : style;
    return (rn.StyleSheet.flatten(resolved) ?? {}) as StyleValue;
  };
  const Pressable = (props: Parameters<typeof rn.Pressable>[0]) => (
    h('div', { 'data-style': JSON.stringify(flatten(props.style)) }, h(rn.Pressable, props))
  );
  return { ...rn, Pressable };
});

vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(async () => undefined), success: vi.fn(async () => undefined) } }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeCatalogLabel, nativeUiText: textFor } = await import('../lib/nativeUiCopy');
  return {
    useNativeUi: () => ({
      language: state.language,
      t: textFor(state.language),
      catalogLabel: (label: string) => nativeCatalogLabel(state.language, label),
    }),
  };
});

import { saveHapticPreference } from '../services/hapticPreference';
import { HapticPreferencesCard } from './HapticPreferencesCard';

function styleOf(button: Element): StyleValue {
  const raw = button.closest('[data-style]')?.getAttribute('data-style');
  return raw ? JSON.parse(raw) as StyleValue : {};
}

let view: Rendered | null = null;

beforeEach(async () => {
  state.language = 'en';
  state.stored = 'off';
  setPlatform('android');
  await saveHapticPreference('off');
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  setPlatform('ios');
});

// Ledger 1833 (#14346 follow-up): on Android React Native, borderStyle is
// sticky across renders — omitting borderStyle on the enabled branch leaves the
// disabled dashed border stuck on Test haptic feedback when the user switches
// from Off to System / default or Subtle.
describe.each<'android' | 'ios'>(['android', 'ios'])('HapticPreferencesCard test button border transition on %s (ledger 1833)', (os) => {
  it.each<NativeLanguage>(['en', 'es'])('resets borderStyle explicitly to solid when moving from Off to System in %s', async (language) => {
    setPlatform(os);
    state.language = language;
    const t = nativeUiText(language);

    view = await render(h(HapticPreferencesCard));
    await act(async () => { await Promise.resolve(); });

    const testButton = () => getExposed(view!.container, t('Test haptic feedback'));
    expect(testButton().getAttribute('aria-disabled')).toBe('true');
    expect(styleOf(testButton()).borderStyle).toBe('dashed');

    await press(getExposed(view.container, t('System / default')));
    await act(async () => { await Promise.resolve(); });

    expect(testButton().getAttribute('aria-disabled')).toBeNull();
    expect(styleOf(testButton()).borderStyle).toBe('solid');
  });
});
