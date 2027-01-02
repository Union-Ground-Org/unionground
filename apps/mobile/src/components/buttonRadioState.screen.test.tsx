// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// A11Y-UNIONGROUND-NATIVE-SCREEN-READER-MISSES-OUTCOMES-AND-CONTROLS-20261129
// (#10918): the shared Button exposed a radio's choice only as `selected`.
// TalkBack reads a radio's choice from `checked`, so a chosen option was read
// as not checked. VoiceOver reads the selected trait and also appends checked
// to the value, so iOS keeps `selected` alone (pull request 11105).
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));

import { getExposed, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { Button } from './ui';

let view: Rendered | null = null;
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); });

const choices = (labels: readonly [string, string]) => h('div', null,
  h(Button, { label: labels[0], selected: true, onPress: () => undefined }),
  h(Button, { label: labels[1], selected: false, onPress: () => undefined }));

describe.each<{ os: 'ios' | 'android'; state: string; other: string }>([
  { os: 'android', state: 'aria-checked', other: 'aria-selected' },
  { os: 'ios', state: 'aria-selected', other: 'aria-checked' },
])('a shared Button radio on $os', ({ os, state, other }) => {
  it.each<{ language: string; labels: readonly [string, string] }>([
    { language: 'en', labels: ['Going', "Can't go"] },
    { language: 'es', labels: ['Asistiré', 'No puedo asistir'] },
  ])('exposes the chosen option through $language labels once', async ({ labels }) => {
    setPlatform(os);
    view = await render(choices(labels));
    const [chosen, open] = labels.map((label) => getExposed(view!.container, label));
    expect(chosen!.getAttribute('role')).toBe('radio');
    expect(chosen!.getAttribute(state)).toBe('true');
    expect(open!.getAttribute(state)).toBe('false');
    // One state per platform, so the choice is not spoken twice.
    expect(chosen!.hasAttribute(other)).toBe(false);
  });

  it('keeps selected on a button that is not a radio', async () => {
    setPlatform(os);
    view = await render(h(Button, { label: 'Mine', accessibilityRole: 'button', selected: true, onPress: () => undefined }));
    const mine = getExposed(view.container, 'Mine');
    expect(mine.getAttribute('role')).toBe('button');
    expect(mine.getAttribute('aria-selected')).toBe('true');
    expect(mine.hasAttribute('aria-checked')).toBe(false);
  });
});
