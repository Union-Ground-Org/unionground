// @vitest-environment jsdom
// UX-UNIONGROUND-AUDIT-APPS-TYPE-SCALE-OFF-20261207 (#12859): one type ramp.
// A page title (22/28) outranks a section or card heading (19/25), which
// outranks a sub-heading (17/23), so a card never looks bigger than the page
// it is on; and every tab root's title is on the page-title scale (Messages'
// 34 pt title used to dwarf Pulse and Work).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, push: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));

const { uiStyles } = await import('./ui');

describe('the phone type ramp', () => {
  it('steps page title, section heading and sub-heading down in size', () => {
    expect(uiStyles.heading1).toMatchObject({ fontSize: 22, lineHeight: 28 });
    expect(uiStyles.heading2).toMatchObject({ fontSize: 19, lineHeight: 25 });
    expect(uiStyles.heading3).toMatchObject({ fontSize: 17, lineHeight: 23 });
    expect(uiStyles.heading1.fontSize).toBeGreaterThan(uiStyles.heading2.fontSize);
    expect(uiStyles.heading2.fontSize).toBeGreaterThan(uiStyles.heading3.fontSize);
  });

  it('draws the Messages tab title on the page-title scale', () => {
    const messages = readFileSync(join(__dirname, '../../app/messages.tsx'), 'utf8');
    const title = messages.split('\n').find((line) => line.trimStart().startsWith('title: {'));
    expect(title).toContain(`fontSize: ${uiStyles.heading1.fontSize}, lineHeight: ${uiStyles.heading1.lineHeight}`);
  });
});
