// @vitest-environment jsdom
// UX-UNIONGROUND-AUDIT-APPS-BOX-INSIDE-BOX-20261207 (#12884), area 2: the
// feature guides card lists its guides as plain rows with a line between them
// (standards 2.12), not as bordered cards inside the card (ios-coordinator-057,
// android-vp-118 and four more). Read from what the card actually renders.
import { act, createElement as h, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import palette from '../../theme/palette.json';

const drawn = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));
const guide = (stepId: string, done = false) => ({
  stepId, feature: stepId, nativeHref: null, title: { key: stepId }, about: [], parts: null, roleChip: null, countsForAll: false,
  lines: [], askWho: { key: 'who' }, firstLabel: { key: 'first' }, doneOnPrimary: false, done, doneBeforeOpened: false,
});
const view = vi.hoisted(() => ({ value: null as unknown }));
// Stable stand-ins: a new object on every render would restart effects that list them.
const stable = vi.hoisted(() => ({
  writer: { userId: 'staff-a' },
  requests: { capture: () => ({ isCurrent: () => true }) },
  operation: [async () => undefined] as const,
  app: { session: { access_token: 'token' }, dashboard: { member: { chapterID: 'chapter-a' } }, liveSampleBackend: false },
  ui: { language: 'en', catalogLabel: (text: string) => text, t: (text: string) => text },
  router: { push: () => undefined },
}));

// The staff guides' finished toggle (#12816) draws a chevron; the icon set does not load under Node.
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: vi.fn() },
  StyleSheet: { create: <T,>(value: T) => value, hairlineWidth: 0.5 },
  Pressable: ({ children, accessibilityLabel }: { children?: ReactNode; accessibilityLabel?: string }) => h('button', { 'aria-label': accessibilityLabel }, children),
  // Records the flattened style of every guide row.
  View: ({ children, style, testID }: { children?: ReactNode; style?: unknown; testID?: string }) => {
    if (testID === 'staff-guide-row') drawn.rows.push(Object.assign({}, ...([style].flat(Infinity) as Record<string, unknown>[]).filter(Boolean)));
    return h('div', { 'data-testid': testID }, children);
  },
}));
vi.mock('../../components/Text', () => ({ Text: ({ children }: { children?: ReactNode }) => h('span', null, children) }));
vi.mock('../../components/ui', () => ({
  Body: ({ children }: { children?: ReactNode }) => h('span', null, children),
  Button: ({ label }: { label: string }) => h('button', null, label),
  Card: ({ children }: { children?: ReactNode }) => h('section', null, children),
  Heading: ({ children }: { children?: ReactNode }) => h('h2', null, children),
  Notice: ({ children }: { children?: ReactNode }) => h('p', null, children),
}));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => stable.router }));
vi.mock('../../lib/useBusinessWriter', () => ({
  useBusinessWriter: () => stable.writer,
  useBusinessRequests: () => stable.requests,
  useBusinessState: <T,>(initial: T) => useState(initial),
  useBusinessOperation: () => stable.operation,
}));
vi.mock('../../lib/useBusinessDraftState', () => ({ useBusinessDraftState: <T,>(initial: T) => useState(initial) }));
vi.mock('../../lib/useNativeUi', () => ({ useNativeUi: () => stable.ui }));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => stable.app }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./guideLayersData', () => ({ guideText: (copy: { key: string }) => copy.key, guideTextFor: () => (copy: { key: string }) => copy.key }));
vi.mock('./NativeGuidePractice', () => ({ NativeGuidePractice: () => null }));
vi.mock('./staffGuidesData', () => ({
  NATIVE_STAFF_FEATURE_NAMES: {}, completeStaffOnboardingStep: vi.fn(), markStaffOnboardingStep: vi.fn(),
  liveStaffGuideHat: () => 'admin', loadStaffOnboardingGuide: vi.fn(async () => ({ state: 'shown' })),
}));
vi.mock('../../../../../src/features/onboardingGuideEngine/staffGuides.js', () => ({
  roleSwitchStepId: (role: string) => `switch-${role}`,
  staffFeatureGuides: () => ({ view: view.value }),
}));

const { NativeStaffGuides } = await import('./StaffGuides');
const theme = palette['union-ground'];
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  drawn.rows = [];
  view.value = { role: 'admin', items: [guide('cases'), guide('events'), guide('forms')], done: [], ring: { key: 'ring' }, doneCount: 0, total: 3, note: null, firstSwitch: false };
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('feature guide rows', () => {
  it('are plain rows with a hairline above each, never a bordered box inside the card', async () => {
    await act(async () => { root.render(h(NativeStaffGuides)); });
    const rows = drawn.rows.slice(-3);
    expect(rows).toHaveLength(3);
    for (const style of rows) {
      expect(style.borderWidth ?? 0).toBe(0);
      expect(style.borderRadius ?? 0).toBe(0);
      expect(style.borderTopWidth).toBe(0.5);
      expect(style.borderTopColor).toBe(theme.border);
      expect(style.backgroundColor).toBeUndefined();
    }
    expect(container.querySelectorAll('[data-testid="staff-guide-row"]')).toHaveLength(3);
  });
});
