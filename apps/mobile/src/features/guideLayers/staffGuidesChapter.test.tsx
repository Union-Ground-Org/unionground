// @vitest-environment jsdom
// a review note and 353 (after #8760, REQ-UG-MULTI-UNIT-SETUP-GUIDE-20261109):
// the native staff guide's units facts belong to the selected chapter. A
// chapter switch drops the cached answer and reads again, an answer for the
// previous chapter that lands late is ignored, and an undo of a role, scope or
// membership change reads the guide again, as on the web.
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  app: { session: { access_token: 'token' } as unknown, dashboard: { member: { chapterID: 'chapter-a' } } as unknown } as Record<string, unknown>,
  load: vi.fn(),
}));

vi.mock('../../lib/useBusinessWriter', () => ({ useBusinessWriter: () => ({ userId: 'member-a' }) }));
type HostProps = { children?: ReactNode | ((state: { pressed: boolean }) => ReactNode); testID?: string; accessibilityState?: { expanded?: boolean }; onPress?: () => void };
vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: vi.fn() },
  // #12816: the finished-guides toggle is drawn as a button carrying its
  // expanded state; text and views render their children.
  Pressable: ({ children, testID, accessibilityState, onPress }: HostProps) => createElement('button', {
    'data-testid': testID, 'aria-expanded': accessibilityState?.expanded, onClick: onPress,
  }, typeof children === 'function' ? children({ pressed: false }) : children),
  Text: ({ children }: HostProps) => createElement('span', null, children as ReactNode),
  View: ({ children }: HostProps) => createElement('div', null, children as ReactNode),
  StyleSheet: { create: <T,>(value: T) => value, hairlineWidth: 1 },
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../components/ui', () => ({ Body: () => null, Button: () => null, Card: () => null, Heading: () => null }));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => mocks.app }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('./guideLayersData', () => ({ guideText: () => '', guideTextFor: () => () => '' }));
vi.mock('./staffGuidesData', () => ({
  NATIVE_STAFF_FEATURE_NAMES: {}, completeStaffOnboardingStep: vi.fn(), markStaffOnboardingStep: vi.fn(),
  liveStaffGuideHat: () => 'admin', loadStaffOnboardingGuide: mocks.load,
}));

import { announceLearningUndone } from '../../../../../src/features/learningPeriod/undoneSignal.js';
import { FinishedGuidesToggle, useStaffGuidePayload } from './StaffGuides';

type Latest = { payload: unknown };
let root: Root;
let container: HTMLDivElement;
const latest: Latest = { payload: undefined };
function Probe() {
  latest.payload = useStaffGuidePayload(true).payload;
  return null;
}
const answer = (chapterId: string) => ({ state: 'shown', chapterUnits: { chapterId, units: 0, stewards: 1, stewardsWithoutUnit: 1 } });
async function mount() { await act(async () => { root.render(createElement(Probe)); }); }

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks.app = { session: { access_token: 'token' }, dashboard: { member: { chapterID: 'chapter-a' } } };
  mocks.load.mockReset();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('native staff guide follows the selected campaign', () => {
  it('drops the answer on a campaign switch, ignores a late answer for the previous campaign, and reads again', async () => {
    let landA: (value: unknown) => void = () => {};
    mocks.load.mockImplementationOnce(() => new Promise((resolve) => { landA = resolve; }));
    mocks.load.mockImplementationOnce(async () => answer('chapter-b'));
    await mount();
    expect(mocks.load).toHaveBeenCalledTimes(1);
    mocks.app = { session: mocks.app.session, dashboard: { member: { chapterID: 'chapter-b' } } };
    await mount();
    expect(mocks.load).toHaveBeenCalledTimes(2);
    expect(latest.payload).toEqual(answer('chapter-b'));
    await act(async () => { landA(answer('chapter-a')); });
    expect(latest.payload).toEqual(answer('chapter-b'));
  });

  it('reads again after an undo of a role, scope or membership change, and not after other undos', async () => {
    mocks.load.mockResolvedValue(answer('chapter-a'));
    await mount();
    expect(mocks.load).toHaveBeenCalledTimes(1);
    await act(async () => { announceLearningUndone(['unit_settings']); });
    expect(mocks.load).toHaveBeenCalledTimes(1);
    await act(async () => { announceLearningUndone(['chapter_role_scope']); });
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });

  it('names the selected campaign to the shared guide engine', () => {
    const source = readFileSync(fileURLToPath(new NodeURL('./StaffGuides.tsx', import.meta.url)), 'utf8');
    expect(source).toContain('staffFeatureGuides({ payload, hat, chapterId })');
  });
});

// #12816 (ios-coordinator-216): "Done (N)" showed and hid the finished guides
// but its words never changed, nothing turned, and a screen reader heard
// nothing about it being open.
describe('the finished guides toggle', () => {
  it.each<['en' | 'es', string, string]>([
    ['en', 'Show finished (3)', 'Hide finished (3)'],
    ['es', 'Mostrar terminadas (3)', 'Ocultar terminadas (3)'],
  ])('says show or hide, turns its chevron and announces its state (%s)', async (language, shown, hidden) => {
    mocks.app = { ...mocks.app, memberLanguage: language };
    const onToggle = vi.fn();
    const draw = async (open: boolean) => { await act(async () => { root.render(createElement(FinishedGuidesToggle, { count: 3, open, onToggle })); }); };
    await draw(false);
    const toggle = () => container.querySelector('[data-testid="staff-guides-done-toggle"]');
    expect(toggle()?.textContent).toBe(shown);
    expect(toggle()?.getAttribute('aria-expanded')).toBe('false');
    expect(toggle()?.querySelector('i')?.getAttribute('data-icon')).toBe('chevron-down');
    await act(async () => { (toggle() as HTMLButtonElement).click(); });
    expect(onToggle).toHaveBeenCalledTimes(1);
    await draw(true);
    expect(toggle()?.textContent).toBe(hidden);
    expect(toggle()?.getAttribute('aria-expanded')).toBe('true');
    expect(toggle()?.querySelector('i')?.getAttribute('data-icon')).toBe('chevron-up');
  });
});
