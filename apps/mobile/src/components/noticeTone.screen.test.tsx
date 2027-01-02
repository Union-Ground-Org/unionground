// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Seen on a phone, Dec 24, 2026: "Contact logged." stood in the red box of a
// failure, with its exclamation mark. A Notice that says something went
// through draws a check and the page's quiet edge.
vi.mock('react-native', async () => await import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name, color }: { name: string; color: string }) => h('i', { 'data-icon': name, 'data-color': color }) }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ card: '#ffffff', border: '#cccccc', primary: '#005500', destructive: '#aa0000', foreground: '#111111' }) }));

import { render, type Rendered } from '../testing/reactNativeStandIn';
import { Notice } from './ui';

let view: Rendered | null = null;
afterEach(async () => { await view?.unmount(); view = null; });

describe('Notice', () => {
  it.each([
    ['good', 'checkmark-circle', '#005500'],
    ['bad', 'alert-circle', '#aa0000'],
    [undefined, 'alert-circle', '#aa0000'],
  ] as const)('with tone %s draws %s', async (tone, icon, color) => {
    view = await render(h(Notice, { ...(tone ? { tone } : {}), children: 'Contact logged.' }));
    const mark = view.container.querySelector('[data-icon]');
    expect(mark?.getAttribute('data-icon')).toBe(icon);
    expect(mark?.getAttribute('data-color')).toBe(color);
    expect(view.container.textContent).toContain('Contact logged.');
  });

  it.each([
    ['../components/ReportProblem.tsx', /<Notice tone="good"[^>]*>\{copy\.sent\(number\)\}/u],
    ['../features/TaskScreen.tsx', /checklistSaved \? <Notice tone=\{refreshFailed \? 'bad' : 'good'\}>/u],
  ])('%s shows what went through with the good tone', (file, shown) => {
    expect(readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')).toMatch(shown);
  });
});
