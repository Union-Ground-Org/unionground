// @vitest-environment jsdom
import { act, createContext, createElement, useContext, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Alert } from 'react-native';
import { chartFigures, NEW_CHART, savedChart, type ChartFigures, type SavedChart } from '../lib/savedPulseCharts';
import { leadershipPulse } from '../lib/leadershipPulse';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';
import type { classifyQuarterlyGate } from '../lib/memberSurveysShared';
import type * as PulseLayoutService from '../services/pulseLayout';
import type * as MemberSwitches from '../services/memberSwitches';
import type * as SavedPulseChartService from '../services/savedPulseCharts';
import { resolveTheme } from '../theme/tokens';
import { setPlatform } from '../testing/reactNativeStandIn';
import { focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal, RevealPage } from '../testing/keyboardRevealStandIn';
const runtime = vi.hoisted(() => ({ app: { mode: 'authenticated', session: { access_token: 'test', user: { id: 'user-a' } }, organizationID: 'org-a', dashboard: { member: { chapterID: 'chapter-a' as string | null } }, authorizedRoles: [] as string[], sessionRestricted: false },
  pictureSize: vi.fn<(size: unknown) => void>(), list: vi.fn(), options: vi.fn(), preview: vi.fn(), save: vi.fn<typeof SavedPulseChartService.saveChart>(), archive: vi.fn<typeof SavedPulseChartService.archiveChart>(), listArchived: vi.fn<typeof SavedPulseChartService.listArchivedCharts>(), restore: vi.fn<typeof SavedPulseChartService.restoreChart>(), load: vi.fn(), share: vi.fn(), destinations: vi.fn(), picture: vi.fn(), pdf: vi.fn(),
  rpc: vi.fn<SavedPulseChartService.ChartRpc['rpc']>(),
  listeners: new Set<(state: string) => void>(), appearance: 'union-ground', queueAnnouncement: vi.fn(), screenReaderFocus: vi.fn<(node: HTMLElement, kind: string) => void>(),
  enqueueAnnouncement: vi.fn<(message: string, onDispatch?: () => void) => () => void>(),
  memberLanguage: 'en',
  gate: vi.fn<() => Promise<ReturnType<typeof classifyQuarterlyGate>>>(),
  push: vi.fn<(route: string) => void>(),
  leadership: vi.fn(),
  layout: vi.fn<PulseLayoutService.LayoutRpc['rpc']>(),
  restartAlert: vi.fn<typeof Alert.alert>(),
  login: 0,
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
const VisitContext = createContext<ReturnType<typeof useSharedDemoVisit>>(null);
function appFacts() {
  const { mode, session, organizationID, dashboard, ...rest } = runtime.app;
  const confirmed = mode === 'authenticated';
  return { ...rest, mode, session: mode === 'signedOut' ? null : session,
    organizationID: confirmed ? organizationID : null, dashboard: confirmed ? dashboard : null,
    resumeDraftReads: { dashboard: confirmed, memberships: confirmed, staff: confirmed },
    chapterMemberships: confirmed && dashboard.member.chapterID
      ? [{ chapterID: dashboard.member.chapterID, organizationID, selected: true }] : [],
  };
}
function captureAccountSessionGuard(userID: string | null) {
    const login = runtime.login;
    return () => login === runtime.login && userID === appFacts().session?.user.id;
}
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ ...appFacts(), memberLanguage: runtime.memberLanguage, sharedDemoVisit: useContext(VisitContext),
  captureAccountSessionGuard,
}) }));
vi.mock('../services/leadershipPulse', () => ({ loadLeadershipPulse: runtime.leadership }));
vi.mock('../services/stewardPulse', () => ({
  loadStewardPulse: async () => ({ cards: [], cases: [], deadlines: [], deadlinesAvailable: true, casesTruncated: false, updatedAt: new Date() }),
  loadPulsePeople: async () => ({ level: 'steward', floor: 25, members: [], groups: [] }),
}));
vi.mock('../services/memberPulse', () => ({
  loadMemberPulse: async () => ({ cards: [], updatedAt: new Date(), next: null, nextAvailable: true, statisticsLocked: false, surveys: [], notice: null }),
}));
vi.mock('../services/memberSwitches', async (original) => ({
  ...await original<typeof MemberSwitches>(), useMemberChapterLabel: () => undefined,
}));
vi.mock('../data/useChannels', () => ({ useChannelStore: () => ({
  subscribe: () => () => {}, getVersion: () => 0, poll: () => null, status: () => 'ready', channels: () => [],
}) }));
vi.mock('../components/PressableScale', () => {
  return { PressableScale: ({ children, accessibilityLabel, accessibilityState, onPress }: { children: ReactNode; accessibilityLabel: string; accessibilityState?: { selected?: boolean }; onPress: () => void }) =>
    createElement('button', { 'aria-pressed': accessibilityState?.selected, 'aria-label': accessibilityLabel, onClick: onPress }, children) };
});
vi.mock('../lib/config', () => ({ mobileConfig: {} }));
const stamp = vi.hoisted(() => ({ unavailable: false }));
type RegionalFormatsModule = typeof import('../lib/organizationRegionalFormats');
vi.mock('../lib/organizationRegionalFormats', async (original) => {
  const real = await original<RegionalFormatsModule>();
  return { ...real, mobileRegionalDeadline: (...args: Parameters<RegionalFormatsModule['mobileRegionalDeadline']>) =>
    stamp.unavailable ? null : real.mobileRegionalDeadline(...args) };
});
vi.mock('../lib/storeDemo', () => ({ offersStoreDemo: () => true }));
vi.mock('./guideLayers/GuideLayers', async () => {
  return { NativeFeatureGuide: () => null };
});
vi.mock('../lib/chrome', () => ({ useNativeTabContentInset: () => 0 }));
vi.mock('./PulseOpeningPreference', () => ({ usePulseOpening: () => ({ value: { opening: 'week' }, failed: false }) }));
vi.mock('./usePulseHistory', () => ({ usePulseHistory: () => ({ cards: [], failed: false }) }));
vi.mock('../components/PulseCatalog', () => ({ PulseCatalogCard: () => null, PulseExpandSheet: () => null }));
vi.mock('../services/pulseLayout', async (importOriginal) => ({
  ...await importOriginal<typeof PulseLayoutService>(),
  pulseLayoutClient: () => ({ rpc: runtime.layout }),
}));
vi.mock('../lib/announce', async (importOriginal) => ({
  ...await importOriginal<object>(),
  useAccessibilityAnnouncementQueue: () => runtime.enqueueAnnouncement,
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', runtime.appearance === 'union-ground-dark') }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: ({ children }: { children?: unknown }) => children, useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('expo-crypto', async () => ({ randomUUID: (await import('node:crypto')).randomUUID }));
vi.mock('../services/supabase', () => ({}));
vi.mock('../services/savedPulseCharts', async (importOriginal) => {
  const actual = await importOriginal<typeof SavedPulseChartService>();
  return { ...actual, pulseChartClient: () => ({ rpc: runtime.rpc }), listCharts: runtime.list, chartOptions: runtime.options, previewChart: runtime.preview, saveChart: runtime.save, archiveChart: runtime.archive, listArchivedCharts: runtime.listArchived, restoreChart: runtime.restore, loadChart: runtime.load, shareChart: runtime.share, chartDestinations: runtime.destinations, exportChartPNG: runtime.picture, exportChartPDF: runtime.pdf };
});
vi.mock('expo-router', async () => { const react = await import('react'); return { useFocusEffect: (callback: () => (() => void) | void) => react.useEffect(callback, [callback]), useIsFocused: () => true, useRouter: () => ({ push: runtime.push }), usePathname: () => '/pulse' }; });
vi.mock('../services/memberSurveys', () => ({ loadMobileQuarterlySurveyGateStatus: runtime.gate }));
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('react-native', async () => {
  const { createElement: h } = await import('react');
  const standIn: typeof import('../testing/keyboardRevealStandIn') = await import('../testing/keyboardRevealStandIn');
  const native = standIn.reactNativeWithRevealBlocks;
  const text = ({ children }: { children?: ReactNode }) => h('div', null, children);
  return {
    Alert: { alert: runtime.restartAlert },
    AccessibilityInfo: { sendAccessibilityEvent: runtime.screenReaderFocus },
    useWindowDimensions: native.useWindowDimensions,
    View: ({ ref, children, accessibilityLabel, accessibilityLiveRegion, accessibilityElementsHidden,
      accessibilityValue, onAccessibilityAction, style }: Omit<Parameters<typeof native.View>[0], 'children' | 'style'> & {
      children?: ReactNode;
      style?: { transform?: unknown };
      accessibilityLiveRegion?: 'polite';
      accessibilityValue?: { text: string };
      onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
    }) => accessibilityValue ? h('div', {
      role: 'slider', 'aria-label': accessibilityLabel, 'aria-valuetext': accessibilityValue.text,
      onKeyDown: (event) => onAccessibilityAction?.({ nativeEvent: { actionName: event.key === 'ArrowUp' ? 'increment' : 'decrement' } }),
    }, children) : ref ? h(native.View, { ref, accessibilityLabel, accessibilityElementsHidden }, children) : h('div', {
      'aria-label': accessibilityLabel, 'aria-live': accessibilityLiveRegion, 'aria-hidden': accessibilityElementsHidden,
      // Marks the iOS export frame's scaled layer (ChartExportFrame) so tests can tell what it shrinks.
      'data-export-scaled': style?.transform ? '' : undefined,
    }, children),
    Text: text, ScrollView: text, Platform: native.Platform, PixelRatio: native.PixelRatio, StyleSheet: { create: <T,>(styles: T) => styles, flatten: (style: unknown): object => Object.assign({}, ...([style].flat(Infinity) as object[]).filter(Boolean)) as object },
    Modal: ({ children, onRequestClose }: { children?: ReactNode; onRequestClose: () => void }) =>
      h('div', { role: 'dialog' }, children, h('button', { onClick: onRequestClose }, 'Native modal dismiss')),
    TextInput: ({ value, onChangeText, accessibilityLabel, editable, onFocus, onBlur }: {
      value: string; onChangeText: (value: string) => void; accessibilityLabel: string; editable?: boolean; onFocus?: () => void; onBlur?: () => void;
    }) => h('input', { value, readOnly: editable === false, onChange: (e) => onChangeText(e.currentTarget.value), 'aria-label': accessibilityLabel, onFocus, onBlur }),
    Pressable: ({ children, onPress, onLayout, accessibilityLabel, disabled, focusable }: {
      children?: ReactNode; accessibilityLabel?: string; disabled?: boolean; focusable?: boolean;
      onLayout?: (event: { nativeEvent: { layout: { width: number } } }) => void;
      onPress: (event: { nativeEvent: { locationX: number; locationY: number } }) => void;
    }) => h('button', { disabled, 'aria-label': accessibilityLabel, tabIndex: focusable === false ? -1 : undefined, onClick: (event) => {
      onLayout?.({ nativeEvent: { layout: { width: 240 } } });
      onPress({ nativeEvent: { locationX: event.clientX, locationY: event.clientY } });
    } }, children),
    AppState: { addEventListener: (_: string, fn: (state: string) => void) => { runtime.listeners.add(fn); return { remove: () => runtime.listeners.delete(fn) }; } },
  };
});
vi.mock('react-native-svg', async () => {
  const { createElement: h, forwardRef, useImperativeHandle } = await import('react');
  const text = ({ children, y }: { children?: ReactNode; y?: number }) => h('g', { 'data-y': y }, children);
  return { default: forwardRef(function Svg({ children, viewBox }: { children?: ReactNode; viewBox?: string }, ref) { useImperativeHandle(ref, () => ({ toDataURL: (callback: (value: string) => void, size?: unknown) => { runtime.pictureSize(size); callback('YWJj'); } })); return h('svg', { 'data-viewbox': viewBox }, children); }), Text: text, Line: text, Rect: text, Circle: text, Polyline: text };
});
vi.mock('../components/ui', async () => {
  const { createElement: h } = await import('react');
  const text = ({ children }: { children?: ReactNode }) => h('div', null, children);
  const body = ({ children, accessibilityRole }: { children?: ReactNode; accessibilityRole?: string }) => h('div', { role: accessibilityRole }, children);
  return { Body: body, Heading: text, Card: text, ButtonRow: text, Screen: ({ children, onRefresh }: { children?: ReactNode; onRefresh?: () => void }) =>
      h(RevealPage, null, onRefresh ? h('button', { onClick: onRefresh }, 'Pull to refresh') : null, children), Button: ({ label, onPress, disabled, busy, disabledReason, disabledReasonInline = true, focusRef }: { focusRef?: (node: unknown) => void; label: string; onPress: () => void; disabled?: boolean; busy?: boolean; disabledReason?: string; disabledReasonInline?: boolean }) => h('button', { ref: focusRef, onClick: onPress, disabled: disabled || busy, ...(disabled && !busy && disabledReason ? { 'data-disabled-reason': disabledReason, 'data-reason-inline': String(disabledReasonInline) } : {}) }, label), StateMessage: ({ title, body, action }: { title: string; body: string; action?: ReactNode }) => h('div', { 'aria-live': 'polite' }, title, body, action) };
});
import { SavedChartRecovery } from './SavedChartRecovery';
import LeadershipPulseScreen from './LeadershipPulseScreen';
import MemberPulseScreen from './MemberPulseScreen';
import StewardPulseScreen from './StewardPulseScreen';
import { LiveChartMessage, SavedChartSlot, SavedPulseProvider, Sheet, useSavedPulseChartCount, useSavedPulseCharts, useSavedPulseChartsStatus, useSavedPulseChartWritePending } from './SavedPulseCharts';
import { useSharedDemoVisit } from '../state/useSharedDemoVisit';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import { TextScaleContext } from '../lib/textScale';
import { SAVED_CHART_CAPTION_LINE, SAVED_CHART_CAPTION_MAX_LINES, SavedChartGraphic, savedChartCaption, drawnName, drawnWidth, savedChartTitleLines, savedChartCaptionLines, savedChartHeight, savedChartSourceText } from '../components/SavedChartGraphic';
import { chartMonths } from '../lib/chartMonths';
import { chartReport } from '../components/PulseChartReport';
import { QuarterlySurveyGate } from '../components/QuarterlySurveyGate';
import { ChartSaveError } from '../services/savedPulseCharts';
const ID = '11111111-1111-4111-8111-111111111111';
const figures = { rows: [{ label: '2026-11', value: 27 }], countedFrom: 'Recorded sign-ups.', floor: 25, person: false, withheld: false, locked: false, unavailable: false };
const chart: SavedChart = { id: ID, title: 'Recorded action sign-ups', spec: { ...NEW_CHART, measure: 'published_actions' }, scope: 'chapter', pinned: false, home: false, owned: true, figures: { ...figures, monthly: true } };
const archivedChart = { id: ID, title: chart.title, archivedAt: '2026-12-03T20:15:00Z' };
// #15725: a server that counts a meeting after its week says so, and may hide
// the chart for a difference between two counts. Older servers keep our old words.
it.each<'en' | 'es'>(['en', 'es'])('says what a meeting chart counts and why it is withheld, in %s', async (language) => {
  runtime.memberLanguage = language;
  const sentence = 'Recorded check-ins at non-cancelled campaign meetings that have started. RSVPs and unrecorded attendance are excluded.';
  const read = (extra: object) => chartFigures({ rows: [], privacyFloor: 25, withheld: true, countedFrom: sentence, ...extra }, { ...NEW_CHART, measure: 'meeting_turnout' });
  const show = (value: ReturnType<typeof read>) => render(createElement(SavedChartGraphic, { title: 'Turnout', form: 'bars', figures: value }));
  const now = read({ finishedWeeks: true }), before = read({});
  expect(before.countedFrom).toBe(sentence);
  expect(savedChartSourceText(now.countedFrom, language)).toContain(language === 'es' ? 'de semanas que ya terminaron' : 'in weeks that have ended');
  await show(now);
  expect(host.textContent).toContain(language === 'es' ? 'un grupo, o la diferencia con otro conteo, tiene menos de 25 personas' : 'a group, or the difference from another count, is under 25 people');
  await show(before);
  expect(host.textContent).toContain(language === 'es' ? 'al menos un grupo tiene menos de 25 personas' : 'at least one group has fewer than 25 people');
});
// #15725, second part: the same for sign-ups to a chapter's actions, by month.
it.each<'en' | 'es'>(['en', 'es'])('says what a chart of action sign-ups counts and why it is withheld, in %s', async (language) => {
  runtime.memberLanguage = language;
  const sentence = 'Recorded sign-ups to published collective actions for this campaign. Private drafts, cancelled actions and product analytics are excluded.';
  const read = (extra: object) => chartFigures({ rows: [], privacyFloor: 25, withheld: true, countedFrom: sentence, ...extra }, { ...NEW_CHART, measure: 'published_actions' });
  const show = (value: ReturnType<typeof read>) => render(createElement(SavedChartGraphic, { title: 'Sign-ups', form: 'bars', figures: value }));
  const now = read({ finishedMonths: true }), before = read({});
  expect(before.countedFrom).toBe(sentence);
  expect(savedChartSourceText(now.countedFrom, language)).toContain(language === 'es' ? 'de meses que ya terminaron' : 'in months that have ended');
  await show(now);
  expect(host.textContent).toContain(language === 'es' ? 'un grupo, o la diferencia con otro conteo, tiene menos de 25 personas' : 'a group, or the difference from another count, is under 25 people');
  await show(before);
  expect(host.textContent).toContain(language === 'es' ? 'al menos un grupo tiene menos de 25 personas' : 'at least one group has fewer than 25 people');
});
it('uses only earlier complete months for the inspected point and leaves named groups and pictures alone', async () => {
  const rows = [58, 64, 61, 63, 60, 62, 96, 400, 900].map((value, i) => ({ label: '2026-0' + (i + 1), value }));
  const show = (breakdown: 'month' | 'meeting', picture = false) => render(createElement(SavedChartGraphic, {
    title: 'Turnout', form: 'line', picture, figures: chartFigures({ rows, privacyFloor: 25, withheld: false, countedFrom: 'Recorded sign-ups.' },
      { ...NEW_CHART, measure: 'meeting_turnout', breakdown }),
  }));
  await show('month');
  // #14480 item 5: month buckets are shown and spoken as months, as on the website.
  expect(host.textContent).not.toMatch(/2026-0\d/);
  expect(host.textContent).toContain('Jul 2026');
  expect(host.textContent).toContain('Sep 2026 so far: 900');
  expect(host.textContent).toContain('Unusual change in Aug 2026: 400');
  await click('7 of 9 · Jul 2026: 96');
  expect(host.textContent).toContain('7 of 9 · Jul 2026: 96');
  expect(host.textContent).toContain('Unusual change: +56% vs. the prior six-month median of 61.5.');
  expect(runtime.queueAnnouncement).toHaveBeenLastCalledWith(expect.stringContaining('median of 61.5'));
  await click('Previous value in Turnout');
  expect(host.textContent).toContain('+2 vs. May 2026: 60.');
  // Once in the readout and once in the value list; the summary does not repeat it.
  expect(host.textContent?.match(/Jun 2026/g)).toHaveLength(2);
  expect(host.textContent).not.toContain('Unusual change');
  await show('meeting');
  expect(host.textContent).not.toMatch(/so far|Unusual change|vs\./);
  await show('month', true);
  expect(host.textContent).not.toMatch(/so far|Unusual change|vs\./);
  const spoken = host.querySelector('[aria-label^="Turnout."]')?.getAttribute('aria-label');
  expect(spoken).toContain('Jul 2026: 96. Aug 2026: 400');
  expect(spoken).not.toMatch(/2026-0\d/);
});
it('shows Spanish months on a by-month chart and leaves a unit named like a month as sent', async () => {
  runtime.memberLanguage = 'es';
  const rows = [{ label: '2026-06', value: 58 }, { label: '2026-07', value: 64 }];
  const show = (monthly: boolean) => render(createElement(SavedChartGraphic, { title: 'Turnout', form: 'bars', figures: { ...figures, monthly, rows } }));
  await show(true);
  expect(host.textContent).toContain('jul 2026');
  expect(host.textContent).not.toContain('2026-07');
  expect(host.querySelector('[role="slider"]')?.getAttribute('aria-valuetext')).toContain('jul 2026');
  await show(false);
  expect(host.textContent).toContain('2026-07');
  expect(host.textContent).not.toMatch(/jul 2026/i);
});
it('keeps the touch layer out of Tab order while Previous, Next and the value rows stay keyboard stops', async () => {
  const rows = ['2026-01', '2026-02', '2026-03'].map((label, i) => ({ label, value: 40 + i }));
  await render(createElement(SavedChartGraphic, { title: 'Turnout', form: 'bars', figures: { ...figures, monthly: true, rows } }));
  const layer = host.querySelector('svg')!.nextElementSibling as HTMLButtonElement;
  expect(layer.getAttribute('aria-label')).toBeNull();
  expect(layer.tabIndex).toBe(-1);
  for (const name of ['Previous value in Turnout', 'Next value in Turnout', '3 of 3 · Mar 2026: 42']) {
    expect(host.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)?.tabIndex).toBe(0);
  }
});
it('selects the tapped row of a scaled embedded table using its actual rendered position', async () => {
  const rows = ['Spring', 'Summer', 'Fall', 'Winter'].map((label, i) => ({ label, value: 40 + i }));
  await render(createElement(SavedChartGraphic, { embedded: true, title: 'Turnout', form: 'table', figures: { ...figures, rows } }));
  const svg = host.querySelector('svg')!;
  const [, top, width] = svg.getAttribute('data-viewbox')!.split(' ').map(Number);
  const target = [...svg.querySelectorAll('g')].find((node) => node.textContent === 'Fall: 42')!;
  const clientY = (Number(target.getAttribute('data-y')) - top!) * 240 / width!;
  await act(async () => { svg.nextElementSibling!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 28, clientY })); });
  expect(host.textContent).toContain('3 of 4 · Fall: 42');
  expect(runtime.queueAnnouncement).toHaveBeenLastCalledWith('3 of 4 · Fall: 42');
});
it('inspects zeroes, follows a selection past the table preview, and resets on a new read', async () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ label: 'Group ' + i, value: i === 1 ? 0 : i + 30 }));
  const show = (input: ChartFigures, picture = false) => render(createElement(SavedChartGraphic, { title: 'Activity', form: 'table', figures: input, picture }));
  await show({ ...figures, rows });
  await click('Next value in Activity');
  expect(runtime.queueAnnouncement).toHaveBeenLastCalledWith('2 of 12 · Group 1: 0');
  await click('12 of 12 · Group 11: 41');
  expect(host.textContent).toContain('Chart shows 10–12 of 12 categories.');
  await click('Next value in Activity');
  expect(runtime.queueAnnouncement).toHaveBeenLastCalledWith('1 of 12 · Group 0: 30');
  await click('Previous value in Activity');
  expect(runtime.queueAnnouncement).toHaveBeenLastCalledWith('12 of 12 · Group 11: 41');
  await show({ ...figures, rows: rows.slice(0, 2) });
  expect(host.textContent).toContain('1 of 2 · Group 0: 30');
  for (const change of [{ locked: true }, { withheld: true }, { unavailable: true }]) {
    await show({ ...figures, rows, ...change });
    expect(host.querySelector('button')).toBeNull();
    expect(host.textContent).not.toContain('Group 0');
  }
  await show({ ...figures, rows }, true);
  expect(host.querySelector('button')).toBeNull();
  expect(host.textContent).not.toContain('12 of 12');
});
let host: HTMLDivElement, root: Root;
function content() { return createElement(SavedPulseProvider, null, createElement(SavedChartRecovery), createElement(SavedChartSlot, { position: 'pinned' }), createElement(SavedChartSlot, { position: 'catalogue' })); }
function leadershipContent() { return createElement(SavedPulseProvider, null, createElement(LeadershipPulseScreen, { hat: 'advisor' })); }
async function render(node: ReactNode = content()) { await act(async () => { syncResumeDraftContext(appFacts()); root.render(node); }); }
async function click(label: string) { const node = Array.from(host.querySelectorAll('button')).find((item) => item.textContent === label || item.getAttribute('aria-label') === label); expect(node, label).toBeTruthy(); await act(async () => { node!.click(); }); }
async function confirmArchive(label?: string) {
  if (label) await click(label);
  const action = runtime.restartAlert.mock.lastCall?.[2]?.find(({ text }) => text === (runtime.memberLanguage === 'es' ? 'Archivar' : 'Archive'));
  expect(action?.onPress).toBeTypeOf('function');
  await act(async () => { action?.onPress?.(); });
}
async function writeTitle(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  vi.resetAllMocks(); runtime.listeners.clear(); runtime.appearance = 'union-ground';
  runtime.enqueueAnnouncement.mockImplementation((message, onDispatch) => {
    runtime.queueAnnouncement(message);
    onDispatch?.();
    return () => {};
  });
  runtime.memberLanguage = 'en';
  runtime.login++;
  runtime.app.session = { access_token: 'test', user: { id: 'user-a' } };
  runtime.app.organizationID = 'org-a'; runtime.app.authorizedRoles = []; runtime.app.mode = 'authenticated'; runtime.app.sessionRestricted = false;
  runtime.app.dashboard.member.chapterID = 'chapter-a';
  runtime.leadership.mockResolvedValue(leadershipPulse('advisor', {}));
  runtime.layout.mockResolvedValue({ data: null, error: null });
  runtime.listArchived.mockResolvedValue({ rows: [], next: null });
  runtime.list.mockResolvedValue([chart]); runtime.options.mockResolvedValue({ measures: ['my_actions', 'published_actions', 'meeting_turnout', 'visible_cases'], levels: ['chapter', 'local'], units: [{ id: ID, name: 'North', current: true }] }); runtime.preview.mockResolvedValue(figures); runtime.load.mockResolvedValue(chart); runtime.destinations.mockResolvedValue([{ id: ID, title: 'General', kind: 'chapter' }, { id: 'dm', title: 'Conversation', kind: 'message' }]);
});
afterEach(async () => { await act(async () => root.unmount()); syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null }); host.remove(); resetKeyboardReveal(); setPlatform('ios'); });

function button(label: string) {
  return [...host.querySelectorAll('button')].find((item) => item.textContent === label);
}
function announced(line: string) {
  return [...host.querySelectorAll('[aria-live="polite"]')].some((node) => node.textContent?.includes(line));
}

it('keeps a refused draft, reviews only saved text, then withdraws and removes it', async () => {
  const month = '2026-11';
  const text = 'Vote night';
  const record = { ...chart, notes: [], figures: { ...chart.figures, privacyFloor: 25 } };
  runtime.list.mockResolvedValue([savedChart(record)]);
  const read = (revision: number, shared = false) => runtime.rpc.mockResolvedValueOnce({
    data: { ...record, notes: revision ? [{ month, text, shared, revision }] : [] }, error: null,
  });
  const open = () => click('Notes and goal · Nov 2026');
  await render();
  await open();
  await click('Add note');
  const input = host.querySelector('input')!;
  await writeTitle(input, 'Bad < text');
  await click('Save privately');
  expect(host.textContent).toContain('up to 100 characters');
  expect(runtime.rpc).not.toHaveBeenCalled();
  await writeTitle(input, text);
  read(0).mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'note limit reached' } });
  await click('Save privately');
  expect(input.value).toBe(text);
  expect(host.textContent).toContain('120 months');
  read(0).mockResolvedValueOnce({ data: { month, text, shared: false, revision: 1 }, error: null });
  await click('Save privately');
  expect(host.textContent).toContain('Private note');
  await open();
  await click('Review and share');
  expect(host.textContent).toContain('Share this exact note for Nov 2026 with My campaign?');
  expect(host.textContent).toContain(text);
  read(1).mockResolvedValueOnce({ data: { month, text, shared: true, revision: 2 }, error: null });
  await click('Share note');
  expect(runtime.rpc).toHaveBeenLastCalledWith('save_pulse_chart_note', {
    p_id: ID, p_month: month, p_text: text, p_hat: 'member', p_action: 'publish', p_revision: 1,
  });
  expect(host.textContent).toContain('Shared note');
  await open();
  await click('Make private');
  read(2, true).mockResolvedValueOnce({ data: { month, text, shared: false, revision: 3 }, error: null });
  await click('Make private');
  await open();
  await click('Remove note');
  read(3).mockResolvedValueOnce({ data: { month, text: '', shared: false, revision: 4 }, error: null });
  await click('Remove note');
  expect(host.textContent).not.toContain(text);
});

describe.each<'ios' | 'android'>(['ios', 'android'])('delayed timeline saves on %s', os => {
  const record = { ...chart, notes: [], figures: { ...chart.figures, privacyFloor: 25 } };
  function Tracker() {
    const pending = useSavedPulseChartWritePending();
    return createElement('output', null, String(pending()));
  }
  const tracked = () => host.querySelector('output')?.textContent;
  const show = () => render(createElement(SavedPulseProvider, null, createElement(Tracker),
    createElement(SavedChartSlot, { position: 'catalogue' })));
  beforeEach(() => {
    setPlatform(os);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    runtime.list.mockResolvedValue([savedChart(record)]);
  });
  afterEach(() => { vi.useRealTimers(); });

  async function start(goal: boolean) {
    const es = runtime.memberLanguage === 'es';
    const submit = goal ? (es ? 'Guardar meta' : 'Save goal') : (es ? 'Guardar en privado' : 'Save privately');
    await show();
    await click(es ? 'Notas y meta · nov 2026' : 'Notes and goal · Nov 2026');
    await click(goal ? (es ? 'Fijar meta mensual' : 'Set monthly goal') : (es ? 'Añadir nota' : 'Add note'));
    const input = host.querySelector('input')!;
    await writeTitle(input, goal ? '25' : 'Reunión');
    type Reply = Awaited<ReturnType<typeof runtime.rpc>>;
    let reply!: (value: Reply) => void;
    runtime.rpc.mockResolvedValueOnce({ data: record, error: null })
      .mockReturnValueOnce(new Promise<Reply>(resolve => { reply = resolve; }));
    await click(submit);
    expect(runtime.rpc.mock.lastCall?.[0]).toBe(goal ? 'set_pulse_chart_goal_checked' : 'save_pulse_chart_note');
    expect(tracked()).toBe('true');
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1); });
    expect(tracked()).toBe('true');
    expect(input.readOnly).toBe(true);
    expect(input.value).toBe(goal ? '25' : 'Reunión');
    expect(button(submit)?.disabled).toBe(true);
    await click(submit);
    expect(runtime.rpc).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(es ? 'Esperando confirmación' : 'Waiting for confirmation');
    return { submit, input, finish: (value: Reply) => act(async () => reply(value)) };
  }

  it.each(['en', 'es'])('applies a late goal receipt without a second save or refresh (%s)', async language => {
    runtime.memberLanguage = language;
    const { finish } = await start(true);
    await finish({ data: { goal: 25 }, error: null });
    expect(tracked()).toBe('false');
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.textContent).toContain(language === 'es' ? 'Meta mensual: 25' : 'Monthly goal: 25');
    expect(runtime.list).toHaveBeenCalledOnce();
  });

  it('keeps a note when a demo visitor\'s save was practice (#16388)', async () => {
    const { finish, input } = await start(false);
    await finish({ data: null, error: { code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' } });
    expect(input.readOnly).toBe(false);
    expect(input.value).toBe('Reunión');
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it.each(['en', 'es'])('keeps a note and permits retry only after a late failure (%s)', async language => {
    runtime.memberLanguage = language;
    const { finish, input, submit } = await start(false);
    await finish({ data: null, error: { code: 'unknown' } });
    expect(tracked()).toBe('false');
    expect(host.textContent).toContain(language === 'es' ? 'Inténtalo de nuevo' : 'Try again');
    expect(input.readOnly).toBe(false);
    expect(input.value).toBe('Reunión');
    expect(button(submit)?.disabled).toBe(false);
    runtime.rpc.mockResolvedValueOnce({ data: record, error: null })
      .mockResolvedValueOnce({ data: { month: '2026-11', text: 'Reunión', shared: false, revision: 1 }, error: null });
    await click(submit);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.textContent).toContain('Reunión');
  });

  it.each(['refresh', 'login'])('ignores an old receipt after a newer confirmed goal on %s', async boundary => {
    const { finish } = await start(true);
    await click('Native modal dismiss');
    expect(tracked()).toBe('true');
    expect(button('Notes and goal · Nov 2026')?.disabled).toBe(true);
    runtime.list.mockResolvedValue([savedChart({ ...record, goal: 40 })]);
    if (boundary === 'refresh') await click('Refresh saved charts');
    else {
      runtime.login++;
      runtime.app.session.access_token = 'new-login';
      await show();
      expect(tracked()).toBe('false');
    }
    expect(host.textContent).toContain('Monthly goal: 40');
    await finish({ data: { goal: 25 }, error: null });
    expect(host.textContent).toContain('Monthly goal: 40');
    expect(host.textContent).not.toContain('Monthly goal saved.');
    expect(tracked()).toBe('false');
  });
});

it('checks and clears a goal and compares only the selected count', async () => {
  const record = { ...chart, notes: [], figures: { ...chart.figures, privacyFloor: 25,
    rows: [{ label: '2026-10', value: 0 }, ...figures.rows] } };
  runtime.list.mockResolvedValue([savedChart(record)]);
  await render();
  await click('Notes and goal · Nov 2026');
  await click('Set monthly goal');
  await writeTitle(host.querySelector('input')!, '1000');
  await click('Save goal');
  expect(runtime.rpc).not.toHaveBeenCalled();
  await writeTitle(host.querySelector('input')!, '25');
  runtime.rpc.mockResolvedValueOnce({ data: record, error: null }).mockResolvedValueOnce({ data: { goal: 25 }, error: null });
  await click('Save goal');
  expect(host.textContent).toContain('2 above goal');
  await click('Previous value in ' + chart.title);
  expect(host.textContent).toContain('25 below goal');
  await click('Notes and goal · Oct 2026');
  await click('Edit monthly goal');
  await writeTitle(host.querySelector('input')!, '');
  runtime.rpc.mockResolvedValueOnce({ data: { ...record, goal: 25 }, error: null }).mockResolvedValueOnce({ data: { goal: null }, error: null });
  await click('Save goal');
  expect(runtime.rpc).toHaveBeenLastCalledWith('set_pulse_chart_goal_checked', {
    p_id: ID, p_hat: 'member', p_goal: null, p_expected_goal: 25, p_expected_scope: 'chapter', p_expected_spec: record.spec,
  });
  expect(host.textContent).not.toContain('below goal');
});

it('keeps the owner’s private text out of live messages and offers no edits there', async () => {
  runtime.memberLanguage = 'es';
  const note = { month: '2026-11', text: 'Reunión', revision: 2, shared: false };
  runtime.load.mockResolvedValueOnce({ ...chart, goal: 27, notes: [note] })
    .mockResolvedValueOnce({ ...chart, owned: false, notes: [{ ...note, shared: true }] });
  await render(createElement(LiveChartMessage, { body: `[pulse-chart:${ID}]` }));
  expect(host.textContent).toContain('Meta alcanzada');
  expect(host.textContent).not.toContain(note.text);
  runtime.memberLanguage = 'en';
  await render(createElement(LiveChartMessage, { body: `[pulse-chart:${ID}]` }));
  await click('Refresh live chart');
  expect(host.textContent).toContain(note.text);
  expect(host.textContent).not.toContain('Notes and goal');
});

it.each([{ series: 4 }, { comparison: { period: 'previous' } }])('protects newer settings from edit, pin and Home writes: %j', async (extra) => {
  runtime.list.mockResolvedValue([savedChart({
    ...chart, spec: { ...chart.spec, ...extra }, pinned: true,
    figures: { ...figures, privacyFloor: 25 },
  })]);
  await render();
  expect(host.textContent).toContain('newer settings');
  expect(button('Edit ' + chart.title)).toBeUndefined();
  expect(button('Unpin ' + chart.title)).toBeUndefined();
  expect(button('Also show ' + chart.title + ' on Home')).toBeUndefined();
  expect(button('Archive ' + chart.title)).toBeTruthy();
});

const units = [{ label: 'North', value: 37 }, { label: 'South', value: 51 }];
const workplaces: SavedChart = { ...chart, pinned: true, home: true, spec: { ...chart.spec, breakdown: 'unit' }, figures: { ...figures, rows: units } };
const other: SavedChart = {
  ...workplaces, id: 'second', title: 'Check-ins', pinned: false, home: false, spec: { ...workplaces.spec, measure: 'meeting_turnout' },
  figures: { ...figures, rows: [{ label: 'South', value: 95 }, { label: 'North', value: 0 }] },
};
it('links pinned and unpinned workplaces by label, preserves local counts and clears in one tap', async () => {
  runtime.list.mockResolvedValue([workplaces, other]);
  await render();
  await click('1 of 2 · North: 37');
  expect(host.textContent).toContain('Matching charts: North');
  expect(host.textContent).toContain('2 of 2 · North: 0');
  await click('Next value in Check-ins');
  expect(host.textContent).toContain('2 of 2 · South: 51');
  expect(host.textContent).toContain('1 of 2 · South: 95');
  await click('Clear filter');
  expect(runtime.queueAnnouncement).toHaveBeenLastCalledWith('Chart filter cleared.');
  expect(host.textContent).not.toContain('Matching charts:');
  expect(host.textContent).toContain('1 of 2 · North: 37');
  expect(runtime.list).toHaveBeenCalledTimes(1);
  expect(runtime.save).not.toHaveBeenCalled();
});

it('announces partial matches for taps and adjustments, and lets an unmatched card take over', async () => {
  const onlyHere = { label: 'East', value: 73 };
  runtime.list.mockResolvedValue([{ ...workplaces, figures: { ...figures, rows: [...units, onlyHere] } }, other]);
  await render(); await click('3 of 3 · East: 73');
  expect(runtime.queueAnnouncement).toHaveBeenLastCalledWith('3 of 3 · East: 73. No other visible chart matches this selection.');
  expect(host.textContent).toContain('Not filtered');
  expect(host.textContent).toContain('Selected: East');
  expect(host.textContent).not.toContain('Matching charts: East');
  const sliders = host.querySelectorAll('[role=slider]');
  expect(sliders[1]?.getAttribute('aria-valuetext')).toBe('1 of 2 · South: 95');
  const adjust = async (i: number, key: string) => {
    await act(async () => { sliders[i]!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
  };
  await adjust(0, 'ArrowDown');
  expect(sliders[0]?.getAttribute('aria-valuetext')).toBe('2 of 3 · South: 51. Selection linked to other charts.');
  await adjust(0, 'ArrowUp');
  expect(sliders[0]?.getAttribute('aria-valuetext')).toContain('No other visible chart matches');
  await click('Next value in Check-ins');
  expect(sliders[0]?.getAttribute('aria-valuetext')).toBe('1 of 3 · North: 37. Selection linked to other charts.');
  expect(host.textContent).not.toContain('Not filtered');
});

it('stops linking when search or category hides the partner and does not revive a stale filter', async () => {
  runtime.list.mockResolvedValue([workplaces, other]);
  const show = (query = '', catalogueShown = true) => render(createElement(SavedPulseProvider, null,
    createElement(SavedChartSlot, { position: 'pinned', query, catalogueShown }),
    catalogueShown ? createElement(SavedChartSlot, { position: 'catalogue', query }) : null));
  await show(); await click('2 of 2 · South: 51');
  await show(workplaces.title);
  expect(button('Clear filter')).toBeUndefined();
  expect(host.textContent).not.toContain('filter matching charts');
  await click('1 of 2 · North: 37');
  expect(runtime.queueAnnouncement).toHaveBeenLastCalledWith('1 of 2 · North: 37');
  await show();
  expect(host.textContent).not.toContain('Matching charts:');
  await show('', false);
  expect(host.textContent).not.toContain('filter matching charts');
});

it('matches months across different periods and clears after a fresh list read', async () => {
  const months = ['2026-10', '2026-11', '2026-12'].map((label, i) => ({ label, value: 40 + i }));
  runtime.list.mockResolvedValue([
    { ...chart, figures: { ...figures, monthly: true, rows: months } },
    { ...chart, id: 'longer', spec: { ...chart.spec, period: '6m' }, figures: { ...figures, monthly: true,
      rows: [{ label: '2026-09', value: 61 }, ...months.map((row) => ({ ...row, value: row.value + 10 }))] } },
  ]);
  await render(); await click('2 of 3 · Nov 2026: 41');
  expect(host.textContent).toContain('Matching charts: Nov 2026');
  expect(host.textContent).toContain('3 of 4 · Nov 2026: 51');
  await click('Refresh saved charts');
  expect(host.textContent).not.toContain('Matching charts:');
  expect(host.textContent).toContain('4 of 4 · Dec 2026 so far: 52');
});

it('keeps private, unmatched, ambiguous and blocked groups independent and resets on campaign change', async () => {
  runtime.list.mockResolvedValue([workplaces, other,
    { ...other, id: 'personal', scope: 'personal' },
    { ...other, id: 'other-scope', spec: { ...other.spec, level: 'local' } },
    { ...other, id: 'ambiguous', figures: { ...figures, rows: [units[0], units[0]] } },
    { ...other, id: 'blocked', figures: { ...other.figures, withheld: true } },
  ]);
  await render(); await click('1 of 2 · North: 37');
  expect(host.textContent?.match(/Not filtered/g)).toHaveLength(4);
  expect(host.textContent?.match(/2 of 2 · North: 0/g)).toHaveLength(1);
  runtime.app.dashboard.member.chapterID = 'chapter-b';
  await render();
  expect(button('Clear filter')).toBeUndefined();
  expect(host.textContent).not.toContain('2 of 2 · North: 0');
});

it('does not offer a filter for disjoint workplace lists or a private match', async () => {
  runtime.list.mockResolvedValue([workplaces, { ...other, scope: 'personal' },
    { ...other, id: 'third', figures: { ...figures, rows: [{ label: 'East', value: 80 }, { label: 'West', value: 75 }] } }]);
  await render(); await click('2 of 2 · South: 51');
  expect(host.textContent).not.toContain('filter matching charts');
  expect(button('Clear filter')).toBeUndefined();
  expect(host.textContent).toContain('2 of 2 · South: 51');
});

it('keeps inspection on Home independent of board filtering', async () => {
  runtime.list.mockResolvedValue([workplaces, { ...other, pinned: true, home: true }]);
  await render(createElement(SavedPulseProvider, null, createElement(SavedChartSlot, { position: 'home' })));
  await click('1 of 2 · North: 37');
  expect(button('Clear filter')).toBeUndefined();
  expect(host.textContent).toContain('1 of 2 · South: 95');
});

it('checks the latest settings before resuming an open edit', async () => {
  await render(); await click('Edit ' + chart.title);
  expect(button('Save chart')).toBeTruthy();
  await act(async () => { for (const listener of [...runtime.listeners]) listener('background'); });
  runtime.list.mockResolvedValue([{ ...chart, readOnlySpec: true }]);
  await act(async () => { for (const listener of [...runtime.listeners]) listener('active'); });
  expect(host.querySelector('[role=dialog]')?.textContent).toContain('newer settings');
  expect(button('Save chart')).toBeUndefined();
  await click('Close');
  expect(runtime.save).not.toHaveBeenCalled();
});

it('suggests a line across a year boundary, previews it only on request and respects a later manual choice', async () => {
  runtime.preview.mockResolvedValue({ ...figures, rows: [{ label: '2026-12', value: 0 }, { label: '2027-01', value: 35 }] });
  await render(); await click('Add a chart');
  expect(host.textContent).toContain('month to month');
  expect(runtime.preview).toHaveBeenCalledTimes(1);
  expect(runtime.preview).toHaveBeenLastCalledWith(expect.anything(), 'member', NEW_CHART);
  await click('Use line chart');
  expect(runtime.queueAnnouncement).toHaveBeenLastCalledWith('Line chart selected for this draft.');
  expect(runtime.preview).toHaveBeenLastCalledWith(expect.anything(), 'member', { ...NEW_CHART, form: 'line' });
  expect(button('Use line chart')).toBeUndefined();
  expect(runtime.save).not.toHaveBeenCalled();
  await click('Chart form: table'); await click('Save chart');
  expect(runtime.save).toHaveBeenCalledWith(expect.anything(), 'member', expect.objectContaining({ spec: { ...NEW_CHART, form: 'table' } }));
});

it('suggests bars for named meetings in Spanish and keeps the selected breakdown', async () => {
  runtime.memberLanguage = 'es';
  runtime.preview.mockResolvedValue({ ...figures, rows: [{ label: 'Norte', value: 38 }, { label: 'Sur', value: 51 }] });
  await render(); await click('Añadir un gráfico');
  await click('Medida: Registros de asistencia a reuniones'); await click('Forma del gráfico: Línea');
  await click('Quién puede abrirlo: para la campaña');
  expect(button('Usar barras')).toBeUndefined();
  await click('Desglose: Reunión');
  expect(host.textContent).toContain('comparar grupos');
  await click('Usar barras');
  expect(runtime.queueAnnouncement).toHaveBeenLastCalledWith('Se seleccionaron barras para este borrador.');
  expect(runtime.preview).toHaveBeenLastCalledWith(expect.anything(), 'member', expect.objectContaining({
    measure: 'meeting_turnout', breakdown: 'meeting', form: 'bars',
  }));
  expect(runtime.save).not.toHaveBeenCalled();
});

it('withdraws the previous suggestion during a read and after a gap or a withheld result', async () => {
  const rows = [{ label: '2026-11', value: 34 }, { label: '2026-12', value: 31 }];
  runtime.preview.mockResolvedValueOnce({ ...figures, rows });
  await render(); await click('Add a chart');
  expect(button('Use line chart')).toBeTruthy();
  let release!: (value: ChartFigures) => void;
  runtime.preview.mockReturnValueOnce(new Promise<ChartFigures>((resolve) => { release = resolve; }));
  await click('Period: 6 months');
  expect(button('Use line chart')).toBeUndefined();
  await act(async () => release({ ...figures, rows: [{ label: '2026-10', value: 29 }, rows[1]!] }));
  expect(button('Use line chart')).toBeUndefined();
  runtime.preview.mockResolvedValueOnce({ ...figures, rows, withheld: true });
  await click('Period: 3 months');
  expect(button('Use line chart')).toBeUndefined();
});

it.each(['member', 'steward', 'advisor', 'home'])('keeps one saved-chart retry in the %s page and clears it after recovery', async (page) => {
  runtime.app.authorizedRoles = page === 'advisor' || page === 'steward' ? [page] : [];
  runtime.list.mockRejectedValueOnce(new Error());
  const screen = page === 'home' ? createElement(SavedChartSlot, { position: 'home' })
    : page === 'steward' ? createElement(StewardPulseScreen)
    : page === 'advisor' ? createElement(LeadershipPulseScreen, { hat: 'advisor' }) : createElement(MemberPulseScreen);
  await render(createElement(SavedPulseProvider, null, screen));
  expect(host.textContent?.match(/Retry saved charts/g)).toHaveLength(1);
  if (page !== 'home') {
    const refresh = button('Pull to refresh')!;
    expect(refresh.compareDocumentPosition(button('Retry saved charts')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  await click('Retry saved charts');
  expect(runtime.list).toHaveBeenCalledTimes(2);
  expect(button('Retry saved charts')).toBeUndefined();
});
const addChartLabel = (language: string) => language === 'es' ? 'Añadir un gráfico' : 'Add a chart';

describe.each<'ios' | 'android'>(['ios', 'android'])('chart save on %s', (os) => {
  it.each<'en' | 'es'>(['en', 'es'])('keeps Save chart above the title keyboard in %s', async (language) => {
    setPlatform(os);
    runtime.memberLanguage = language;
    const save = language === 'es' ? 'Guardar gráfico' : 'Save chart';
    await render();
    await click(addChartLabel(language));
    const title = host.querySelector<HTMLInputElement>('[role="dialog"] input');
    expect(title).not.toBeNull();
    await focusField(title!);
    expect(lastRevealedBlock().contains(button(save) ?? null)).toBe(true);
    await liftLeavesCovered();
    const dock = keyboardActionDock(host);
    expect(dock).not.toBeNull();
    expect(dock?.textContent).toContain(save);
    expect(runtime.save).not.toHaveBeenCalled();
  });
});

it('shows the chart catalogue actions and opens the editor in the saved Spanish', async () => {
  runtime.memberLanguage = 'es';
  await render();
  const add = button('Añadir un gráfico');
  const refresh = button('Actualizar gráficos guardados');
  expect(refresh).toBeTruthy();
  // #12851: Add a chart leads, then the two list actions share one equal-width row.
  expect(add?.previousElementSibling?.textContent).toBe('Tus gráficos');
  expect(add?.nextElementSibling).toBe(refresh?.parentElement);
  expect(refresh?.parentElement?.nextElementSibling?.textContent).toContain(chart.title);
  expect(host.textContent).not.toContain('★1');
  await click('Añadir un gráfico');
  const dialog = host.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain('Añadir un gráfico');
  expect(dialog?.textContent).toContain('Elige una medida registrada. La vista previa y la fuente de los datos se actualizan antes de guardar.');
  expect(dialog?.textContent).not.toContain('Choose a recorded measure.');
});

it.each([
  {
    language: 'en', add: 'Add a chart', measure: 'Measure', save: 'Save chart',
    labels: ['Your action sign-ups', 'Campaign action sign-ups', 'Meeting check-ins', 'Issues your role may read'],
  },
  {
    language: 'es', add: 'Añadir un gráfico', measure: 'Medida', save: 'Guardar gráfico',
    labels: ['Tus inscripciones a acciones', 'Inscripciones a acciones de la campaña', 'Registros de asistencia a reuniones', 'Asuntos que tu rol puede consultar'],
  },
])('uses the session language for measure choices and title suggestions ($language)', async ({ language, add, measure, save, labels }) => {
  runtime.memberLanguage = language;
  await render();
  await click(add);
  const title = host.querySelector('[role="dialog"] input');
  expect(title).toBeInstanceOf(HTMLInputElement);
  if (!(title instanceof HTMLInputElement)) throw new Error('Chart title field missing');
  expect(title.value).toBe(labels[0]);

  for (const label of labels) {
    await click(`${measure}: ${label}`);
    expect(title.value).toBe(label);
  }

  await writeTitle(title, 'Member-entered title');
  await click(save);
  expect(runtime.save).toHaveBeenCalledWith(expect.anything(), 'member', expect.objectContaining({ title: 'Member-entered title' }));
});

it('shows Spanish editor labels and privacy copy', async () => {
  runtime.memberLanguage = 'es';
  runtime.app.authorizedRoles = ['admin'];
  await render();
  await click('Añadir un gráfico');
  await click('Medida: Inscripciones a acciones de la campaña');
  expect(host.textContent).toContain('Medida');
  expect(host.textContent).toContain('Población');
  expect(host.textContent).toContain('Desglose');
  expect(host.textContent).toContain('Campaña');
  expect(host.textContent).toContain('Sindicato local');
  expect(host.textContent).toContain('Mes');
  expect(host.textContent).toContain('Unidad');
  expect(host.textContent).toContain('Todas las unidades');
  expect(host.textContent).toContain('Período');
  expect(host.textContent).toContain('3 meses');
  expect(host.textContent).toContain('6 meses');
  expect(host.textContent).toContain('12 meses');
  expect(host.textContent).toContain('Forma del gráfico');
  expect(host.textContent).toContain('Barras');
  expect(host.textContent).toContain('Línea');
  expect(host.textContent).toContain('Apilado');
  expect(host.textContent).toContain('Medidor');
  expect(host.textContent).toContain('Tabla');
  expect(host.textContent).toContain('Quién puede abrirlo');
  expect(host.textContent).toContain('Fuente: Inscripciones registradas.');
  expect(host.textContent).toContain('Cada cifra mostrada abarca al menos 25 personas distintas.');
  await click('Medida: Registros de asistencia a reuniones');
  expect(host.textContent).toContain('Reunión');
  await click('Medida: Asuntos que tu rol puede consultar');
  for (const label of ['Disciplina', 'Horarios', 'Teletrabajo', 'Seguridad', 'Pago', 'Otro']) expect(host.textContent).toContain(label);
  expect(host.textContent).not.toContain('Who may open it');
});

it.each<['en' | 'es', string, string, string]>([
  ['en', 'Chart choices could not load', 'Retry chart choices', 'Save chart'],
  ['es', 'No se pudieron cargar las opciones del gráfico', 'Reintentar las opciones del gráfico', 'Guardar gráfico'],
])('retries the editor choices after a failed read without losing the title in %s', async (language, error, retry, save) => {
  runtime.memberLanguage = language;
  await render();
  runtime.options.mockRejectedValueOnce(new Error('network error'));
  await click(addChartLabel(language));
  const input = host.querySelector('input')!;
  await writeTitle(input, 'Keep my draft');
  expect(announced(error)).toBe(true);
  expect(button(save)?.disabled).toBe(true);
  const previews = runtime.preview.mock.calls.length;
  await click(retry);
  expect(runtime.options).toHaveBeenCalledTimes(3);
  expect(runtime.preview).toHaveBeenCalledTimes(previews);
  expect(announced(error)).toBe(false);
  expect(input.value).toBe('Keep my draft');
  expect(button(save)?.disabled).toBe(false);
});

it('keeps a chart\'s title and the editor when a demo visitor\'s save was practice (#16388)', async () => {
  await render();
  await click(addChartLabel('en'));
  await writeTitle(host.querySelector('input')!, 'Keep my draft');
  runtime.save.mockRejectedValueOnce({ code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' });
  await click('Save chart');
  expect(host.querySelector('input')!.value).toBe('Keep my draft');
  expect(host.textContent).toContain('Practice only. The demo did not keep this.');
  expect(button('Save chart')?.disabled).toBe(false);
});

it('ends a hung chart choices read and can retry it', async () => {
  await render();
  runtime.options.mockReturnValueOnce(new Promise<never>(() => {}));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await click('Add a chart');
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
    expect(announced('Chart choices could not load')).toBe(true);
    await click('Retry chart choices');
    expect(button('Save chart')?.disabled).toBe(false);
  } finally { vi.useRealTimers(); }
});

it.each<['en' | 'es', string, string, string]>([
  ['en', 'Chart preview could not load', 'Retry chart preview', 'Save chart'],
  ['es', 'No se pudo cargar la vista previa del gráfico', 'Reintentar la vista previa del gráfico', 'Guardar gráfico'],
])('ends a hung chart preview and retries only the figures in %s', async (language, error, retry, save) => {
  runtime.memberLanguage = language;
  await render();
  runtime.preview.mockReturnValueOnce(new Promise<never>(() => {}));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await click(addChartLabel(language));
    const choices = runtime.options.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
    expect(announced(error)).toBe(true);
    expect(button(save)?.disabled).toBe(true);
    await click(retry);
    expect(runtime.options).toHaveBeenCalledTimes(choices);
    expect(announced(error)).toBe(false);
    expect(button(save)?.disabled).toBe(false);
  } finally { vi.useRealTimers(); }
});

// #12681: with a save answer on screen, blanking the title queues
// no title announcement and does not cancel and re-queue the answer.
it('announces only the save answer while the title is blanked and retyped', async () => {
  runtime.save.mockRejectedValueOnce(new TypeError('Network request failed'));
  await render();
  await click('Add a chart');
  const dialog = host.querySelector('[role="dialog"]')!;
  const input = dialog.querySelector('input')!;
  await writeTitle(input, 'Draft chart');
  await click('Save chart');
  const answer = 'The connection dropped, so we couldn’t confirm that your chart was saved. Check your saved charts before trying again.';
  expect(host.textContent).toContain(answer);
  expect(runtime.queueAnnouncement).toHaveBeenCalledExactlyOnceWith(answer);
  await writeTitle(input, '');
  await writeTitle(input, 'Draft chart again');
  expect(runtime.queueAnnouncement).toHaveBeenCalledExactlyOnceWith(answer);
});

// Ledger 841: a Save chart blocked by the choices or the preview says which
// read to wait for or retry; the shared Button shows and announces it when
// pressed (its own tests cover that).
it.each<['en' | 'es', 'options' | 'preview', 'pending' | 'failed', string]>([
  ['en', 'options', 'pending', 'Wait for the chart choices to load.'],
  ['en', 'options', 'failed', 'Retry the chart choices before saving.'],
  ['en', 'preview', 'pending', 'Wait for the chart preview to load.'],
  ['en', 'preview', 'failed', 'Retry the chart preview before saving.'],
  ['es', 'options', 'failed', 'Reintenta las opciones del gráfico antes de guardar.'],
  ['es', 'preview', 'pending', 'Espera a que cargue la vista previa del gráfico.'],
])('explains a Save chart blocked in %s by the %s read (%s)', async (language, read, state, reason) => {
  runtime.memberLanguage = language;
  await render();
  const mock = read === 'options' ? runtime.options : runtime.preview;
  if (state === 'pending') mock.mockReturnValueOnce(new Promise<never>(() => {}));
  else mock.mockRejectedValueOnce(new Error('network error'));
  await click(addChartLabel(language));
  const save = language === 'es' ? 'Guardar gráfico' : 'Save chart';
  expect(button(save)?.disabled).toBe(true);
  expect(button(save)?.getAttribute('data-disabled-reason')).toBe(reason);
  expect(button(save)?.getAttribute('data-reason-inline')).toBe('true');
  expect(runtime.save).not.toHaveBeenCalled();
});

it('offers a preview retry when the response does not contain usable figures', async () => {
  await render();
  runtime.preview.mockResolvedValueOnce({ ...figures, unavailable: true });
  await click('Add a chart');
  expect(button('Save chart')?.disabled).toBe(true);
  await click('Retry chart preview');
  expect(button('Save chart')?.disabled).toBe(false);
});

it.each<['en' | 'es', string, string]>([
  ['en', 'Sharing options could not load', 'Retry sharing options'],
  ['es', 'No se pudieron cargar las opciones para compartir', 'Reintentar las opciones para compartir'],
])('ends a hung share read and restores actions without closing the sheet in %s', async (language, error, retry) => {
  runtime.memberLanguage = language;
  const exportLabel = language === 'es' ? 'Exportar imagen' : 'Export picture';
  const sendLabel = language === 'es' ? 'Enviar al espacio de la campaña: General' : 'Send to campaign space: General';
  await render();
  runtime.destinations.mockReturnValueOnce(new Promise<never>(() => {}));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await click(language === 'es' ? 'Compartir Recorded action sign-ups' : 'Share Recorded action sign-ups');
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
    expect(announced(error)).toBe(true);
    expect(button(exportLabel)).toBeUndefined();
    expect(button(sendLabel)).toBeUndefined();
    await click(retry);
    expect(runtime.load).toHaveBeenCalledTimes(2);
    expect(runtime.destinations).toHaveBeenCalledTimes(2);
    expect(button(exportLabel)).toBeDefined();
    expect(button(sendLabel)).toBeDefined();
  } finally { vi.useRealTimers(); }
});

it('renders the quarterly survey check, lock and retry states in Spanish', async () => {
  runtime.memberLanguage = 'es';
  let finishCheck!: (answer: ReturnType<typeof classifyQuarterlyGate>) => void;
  runtime.gate.mockReturnValueOnce(new Promise((resolve) => { finishCheck = resolve; }));
  await render(createElement(QuarterlySurveyGate, null, 'Contenido de estadísticas'));
  expect(host.textContent).toContain('Comprobando la encuesta de este trimestre…');
  expect(host.textContent).not.toContain('Contenido de estadísticas');
  await act(async () => { finishCheck({ status: 'error', gate: null }); });
  expect(host.textContent).toContain('No se pudo comprobar la encuesta de este trimestre');
  runtime.gate.mockResolvedValueOnce({ status: 'locked', gate: { periodKey: '2026-Q4', surveyId: 'survey-a', required: true, completed: false, unlocked: false } });
  await click('Reintentar');
  expect(host.textContent).toContain('Desbloquea tus estadísticas y gráficos del T4 de 2026');
  expect(host.textContent).not.toContain('Contenido de estadísticas');
  await click('Responder la encuesta');
  expect(runtime.push).toHaveBeenCalledWith('/feature/voting');
});

it.each<[Partial<ChartFigures>, string]>([
  [{ locked: true }, 'Responde la encuesta trimestral para ver estos datos.'],
  [{ withheld: true }, 'Datos reservados: al menos un grupo tiene menos de 25 personas.'],
  [{ unavailable: true }, 'No se pudieron cargar los datos. Actualiza para volver a intentarlo.'],
  [{ rows: [] }, 'No hay datos registrados en este período.'],
])('renders the saved chart state %o in Spanish', async (change, message) => {
  runtime.memberLanguage = 'es';
  await render(createElement(SavedChartGraphic, { title: 'Mi gráfico', form: 'line', figures: { ...figures, ...change } }));
  expect(host.textContent).toContain(message);
  expect(host.textContent).not.toMatch(/No recorded figures|Complete the quarterly survey|Withheld:|Figures didn’t load/);
  if (change.rows) expect(host.querySelector('[aria-label^="Mi gráfico. Sin datos registrados."]')).not.toBeNull();
});

describe('native saved chart controls', () => {
  it('uses Spanish for the saved-chart retry and shared Pulse sheet close actions', async () => {
    runtime.memberLanguage = 'es';
    runtime.list.mockRejectedValueOnce(new Error('fixture offline'));
    await render();
    expect(host.textContent).toContain('No se pudieron cargar los gráficos guardados');
    await click('Volver a cargar gráficos guardados');
    expect(runtime.list).toHaveBeenCalledTimes(2);

    const close = vi.fn();
    await render(createElement(Sheet, { title: 'Personaliza tu Pulso', onClose: close }));
    await click('Cerrar');
    expect(close).toHaveBeenCalledOnce();
  });
  it('uses Spanish for saved chart headings and placement controls', async () => {
    runtime.memberLanguage = 'es';
    await render();
    expect(host.textContent).toContain('Tus gráficos');
    runtime.list.mockResolvedValue([{ ...chart, pinned: true }]);
    await click('Fijar Recorded action sign-ups');
    expect(runtime.save).toHaveBeenLastCalledWith(expect.anything(), 'member', expect.objectContaining({ id: ID, pinned: true, home: false }));
    expect(host.textContent).toContain('Gráficos fijados');
    runtime.list.mockResolvedValue([{ ...chart, pinned: true, home: true }]);
    await click('Mostrar también Recorded action sign-ups en Inicio');
    expect(runtime.save).toHaveBeenLastCalledWith(expect.anything(), 'member', expect.objectContaining({ id: ID, home: true }));
    await render(createElement(SavedPulseProvider, null, createElement(SavedChartSlot, { position: 'home' })));
    expect(host.textContent).toContain('Tus gráficos fijados');
    expect(host.textContent).toContain('Recorded action sign-ups');
    await render();
    runtime.list.mockResolvedValue([{ ...chart, pinned: true }]);
    await click('Quitar Recorded action sign-ups de Inicio');
    expect(runtime.save).toHaveBeenLastCalledWith(expect.anything(), 'member', expect.objectContaining({ id: ID, home: false }));
    await click('Desfijar Recorded action sign-ups');
    expect(runtime.save).toHaveBeenLastCalledWith(expect.anything(), 'member', expect.objectContaining({ id: ID, pinned: false, home: false }));
  });

  it('uses the saved language for saved chart details and its Edit action', async () => {
    runtime.memberLanguage = 'es';
    await render();
    expect(host.textContent).toContain('12 meses · por mes · Campaña · para la campaña');
    expect(host.textContent).toContain('Fuente: Inscripciones registradas.');
    expect(host.textContent).not.toContain('Counted from Recorded sign-ups.');
    expect(host.textContent).toContain('Cada persona ve los datos según su propio acceso. No se muestran grupos de menos de 25 personas.');
    await click('Editar Recorded action sign-ups');
    expect(host.querySelector('[role=dialog]')).not.toBeNull();
  });

  it('keeps supplied source wording and explains why a personal chart cannot be shared', async () => {
    runtime.memberLanguage = 'es';
    const source = 'Counts from the North team.';
    runtime.list.mockResolvedValue([{ ...chart, scope: 'personal', spec: NEW_CHART, figures: { ...figures, person: true, countedFrom: source } }]);
    await render();
    expect(host.textContent).toContain('12 meses · por mes · Tus cifras · personal');
    expect(host.textContent).toContain(`Fuente: ${source}`);
    expect(host.textContent).not.toContain(`Counted from ${source}`);
    expect(host.textContent).toContain('Cifras personales. No se pueden compartir.');
    expect(host.textContent).not.toContain('Compartir Recorded action sign-ups');
  });

  it('localizes the chart source caption in Spanish and preserves supplied source wording', async () => {
    runtime.memberLanguage = 'es';
    await render(createElement(SavedChartGraphic, { title: 'Inscripciones', form: 'line', figures }));
    expect(host.textContent).toContain('Fuente: Inscripciones registradas.');
    expect(host.textContent).not.toContain('Recorded sign-ups.');

    const writtenSource = 'Counts from the North team.';
    await render(createElement(SavedChartGraphic, { title: 'Inscripciones', form: 'line', figures: { ...figures, countedFrom: writtenSource } }));
    expect(host.textContent).toContain(`Fuente: ${writtenSource}`);
  });
  it.each([
    {
      measure: 'personal sign-ups',
      person: true,
      countedFrom: 'Your recorded collective-action sign-ups, grouped by Eastern calendar month. Other people and product analytics are excluded.',
    },
    {
      measure: 'published campaign sign-ups',
      countedFrom: 'Recorded sign-ups to published collective actions for this campaign. Private drafts, cancelled actions and product analytics are excluded.',
    },
    {
      measure: 'published local sign-ups',
      countedFrom: 'Recorded sign-ups to published collective actions for your organization. Private drafts, cancelled actions and product analytics are excluded.',
    },
    {
      measure: 'campaign meetings',
      countedFrom: 'Recorded check-ins at non-cancelled campaign meetings that have started. RSVPs and unrecorded attendance are excluded.',
    },
    {
      measure: 'local meetings',
      countedFrom: 'Recorded check-ins at non-cancelled authorized meetings in your organization that have started. RSVPs and unrecorded attendance are excluded.',
    },
  ])('renders the full Spanish source caption for $measure', async ({ countedFrom, person = false }) => {
    runtime.memberLanguage = 'es';
    await render(createElement(SavedChartGraphic, { title: 'Inscripciones', form: 'line', figures: { ...figures, person, countedFrom } }));
    const text = [...host.querySelectorAll('svg > g')].map((line) => line.textContent ?? '');
    const sourceStart = text.findIndex((line) => line.startsWith('Fuente: '));
    expect(sourceStart).toBeGreaterThanOrEqual(0);
    expect(text.slice(sourceStart).join(' ')).toBe(`Fuente: ${savedChartSourceText(countedFrom, 'es')}`);
  });
  const unitSignUps = 'Recorded sign-ups to published collective actions for this campaign. Private drafts, cancelled actions and product analytics are excluded.';
  const serverUnitNote = 'Units use current workplace details shared with administrators; private or unmatched details remain unassigned.';
  const unitName = 'Office 42 shared with administrators · Campaign 07';
  it.each([
    serverUnitNote,
    'Units use current workplace details shared with Admins; private or unmatched details remain unassigned.',
  ])('translates only the known unit source ending in "%s"', (note) => {
    const source = `Unit: ${unitName}. ${unitSignUps} ${note}`;
    const spanish = 'Inscripciones registradas en acciones colectivas publicadas de la campaña. Sin borradores privados, acciones canceladas ni estadísticas de la app. Las unidades se basan en los datos actuales del lugar de trabajo compartidos con quienes son Administradores/as. Los datos privados o sin coincidencia quedan sin asignar.';
    expect(savedChartSourceText(source, 'en')).toBe(source);
    expect(savedChartSourceText(source, 'es')).toBe(`Unidad: ${unitName}. ${spanish}`);
    expect(savedChartSourceText(`${unitSignUps} ${note}`, 'es')).toBe(spanish);
  });
  it.each([
    `Counts supplied by Office 42. ${serverUnitNote}`,
    `${unitSignUps} ${serverUnitNote} Updated by Office 42.`,
  ])('keeps unknown unit source wording intact: %s', (source) => {
    expect(savedChartSourceText(source, 'en')).toBe(source);
    expect(savedChartSourceText(source, 'es')).toBe(source);
  });
  // Ledger 827: every recorded source sentence, with a case type, a unit and the
  // unit note, is drawn whole in English and Spanish, no line past 40
  // characters, and the picture grows to hold it.
  const sources = [
    `Unit: ${unitName}. ${unitSignUps} ${serverUnitNote}`,
    'Recorded sign-ups.',
    'Your recorded collective-action sign-ups, grouped by Eastern calendar month. Other people and product analytics are excluded.',
    'Recorded sign-ups to published collective actions for this campaign. Private drafts, cancelled actions and product analytics are excluded.',
    'Recorded sign-ups to published collective actions for your organization. Private drafts, cancelled actions and product analytics are excluded.',
    'Recorded sign-ups to published collective actions for this campaign in months that have ended. Private drafts, cancelled actions and product analytics are excluded.',
    'Recorded sign-ups to published collective actions for your organization in months that have ended. Private drafts, cancelled actions and product analytics are excluded.',
    'Recorded check-ins at non-cancelled campaign meetings that have started. RSVPs and unrecorded attendance are excluded.',
    'Recorded check-ins at non-cancelled authorized meetings in your organization that have started. RSVPs and unrecorded attendance are excluded.',
    'Recorded check-ins at non-cancelled campaign meetings in weeks that have ended. RSVPs and unrecorded attendance are excluded.',
    'Recorded check-ins at non-cancelled authorized meetings in your organization in weeks that have ended. RSVPs and unrecorded attendance are excluded.',
    'Recorded issues in this campaign that your current staff role may read. Restricted or hidden issues outside that scope are excluded. Counts describe filings, not outcomes.',
    'Issue type: Discipline. Unit: North garage. Recorded issues in your organization that your current staff role may read. Restricted or hidden issues outside that scope are excluded. Counts describe filings, not outcomes. Units use current workplace details shared with Admins; private or unmatched details remain unassigned.',
  ];
  const languages: ('en' | 'es')[] = ['en', 'es'];
  const captionCases: ['en' | 'es', string][] = sources.flatMap((source) => languages.map((language): ['en' | 'es', string] => [language, source]));
  it.each(captionCases)(
    'draws the whole %s caption for "%s"', async (language, countedFrom) => {
      runtime.memberLanguage = language;
      await render(createElement(SavedChartGraphic, { title: 'Issues', form: 'bars', figures: { ...figures, countedFrom } }));
      const lines = savedChartCaption(countedFrom, language);
      const prefix = language === 'en' ? 'Counted from: ' : 'Fuente: ';
      expect(lines.join(' ')).toBe(`${prefix}${savedChartSourceText(countedFrom, language)}`);
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(SAVED_CHART_CAPTION_LINE);
      const drawn = [...host.querySelectorAll('svg > g')].map((line) => line.textContent ?? '');
      const start = drawn.findIndex((line) => line.startsWith(prefix));
      expect(drawn.slice(start, start + lines.length)).toEqual(lines);
      expect(host.querySelector('svg')?.getAttribute('data-viewbox')).toBe(`0 0 320 ${savedChartHeight(lines.length)}`);
    },
  );
  it('ends an unusually long supplied caption at 20 lines with an ellipsis', () => {
    const lines = savedChartCaption(`Unit: ${'Very long unit name '.repeat(60)}. Recorded sign-ups.`, 'en');
    expect(lines).toHaveLength(SAVED_CHART_CAPTION_MAX_LINES);
    expect(lines.at(-1)!.endsWith('…')).toBe(true);
    expect(lines.at(-1)!.length).toBeLessThanOrEqual(SAVED_CHART_CAPTION_LINE);
    expect(savedChartHeight(lines.length)).toBe(784);
  });
  it('keeps the short-caption picture at its former size and grows only for longer captions', () => {
    expect(savedChartHeight(1)).toBe(480);
    expect(savedChartHeight(4)).toBe(480);
    expect(savedChartHeight(12)).toBe(624);
    expect(savedChartCaptionLines('a '.repeat(3) + 'x'.repeat(95), 40)).toEqual(['a a a', 'x'.repeat(40), 'x'.repeat(40), 'x'.repeat(15)]);
  });
  it.each<[string, string | null]>([
    ['union-ground', 'chapter-a'], ['union-ground', null],
    ['union-ground-dark', 'chapter-a'], ['union-ground-dark', null],
  ])('keeps an empty platform-admin list honest in %s with campaign %s', async (appearance, chapterID) => {
    runtime.appearance = appearance;
    runtime.app.organizationID = 'platform-org'; runtime.app.authorizedRoles = ['admin'];
    runtime.app.dashboard.member.chapterID = chapterID;
    runtime.list.mockResolvedValue([]);
    runtime.options.mockRejectedValue(new Error('chart unavailable'));
    runtime.preview.mockRejectedValue(new Error('chart unavailable'));
    await render();
    expect(host.textContent).not.toContain('Saved charts could not load');
    expect(host.textContent).not.toContain('Add a chart');
    expect(host.querySelector('[role=dialog]')).toBeNull();
    expect(runtime.options).toHaveBeenCalledWith(expect.anything(), 'admin');
    await click('Refresh saved charts');
    expect(runtime.list).toHaveBeenCalledTimes(2);
    expect(host.textContent).not.toContain('Add a chart');
    expect(runtime.preview).not.toHaveBeenCalled(); expect(runtime.save).not.toHaveBeenCalled();
  });
  it('lets a verified union worker build and save from an empty list', async () => {
    runtime.list.mockResolvedValue([]);
    await render(); await click('Add a chart'); await click('Save chart');
    expect(runtime.save).toHaveBeenCalledWith(expect.anything(), 'member', expect.objectContaining({ spec: NEW_CHART }));
    expect(host.querySelector('[role=dialog]')).toBeNull();
  });

  it.each([
    ['en', 'Add a chart', 'Customize your Pulse', 'Build your own', 'Save chart'],
    ['es', 'Añadir un gráfico', 'Personaliza tu Pulso', 'Crea tu propio gráfico', 'Guardar gráfico'],
  ])('offers the existing builder from the Pulse customization sheet in %s', async (language, add, customize, build, save) => {
    runtime.app.authorizedRoles = ['advisor'];
    runtime.memberLanguage = language;
    runtime.layout.mockResolvedValue({ data: { customized: false, entries: [], options: [] }, error: null });
    let finishList!: () => void;
    runtime.list.mockResolvedValueOnce([chart]).mockImplementationOnce(() => new Promise<SavedChart[]>((resolve) => {
      finishList = () => resolve([chart]);
    }));
    await render(leadershipContent());
    await click(add);
    const sheet = host.querySelector('[role=dialog]');
    expect(sheet?.textContent).toContain(customize);
    await click(build);
    expect(host.querySelectorAll('[role=dialog]')).toHaveLength(1);
    expect(host.querySelector('[role=dialog]')).toBe(sheet);
    expect(sheet?.querySelector('input')).toBeTruthy();
    await click(save);
    expect(runtime.save).toHaveBeenCalledWith(expect.anything(), 'advisor', expect.objectContaining({ spec: NEW_CHART }));
    expect(host.querySelector('[role=dialog]')).toBe(sheet);
    await act(async () => { finishList(); });
    expect(host.querySelector('[role=dialog]')).toBe(sheet);
    expect(sheet?.textContent).toContain(customize);
  });

  it('still opens ready-made choices without offering a refused builder', async () => {
    runtime.app.authorizedRoles = ['advisor'];
    runtime.layout.mockResolvedValue({ data: { customized: false, entries: [], options: [] }, error: null });
    runtime.options.mockRejectedValue(new Error('chart unavailable'));
    await render(leadershipContent());
    await click('Add a chart');
    expect(host.querySelector('[role=dialog]')?.textContent).toContain('Customize your Pulse');
    expect(host.querySelector('[role=dialog]')?.textContent).not.toContain('Build your own');
    expect(runtime.preview).not.toHaveBeenCalled();
  });

  it('keeps the verified builder available when the saved Pulse layout refresh fails', async () => {
    runtime.app.authorizedRoles = ['advisor'];
    runtime.layout.mockResolvedValue({ data: { customized: false, entries: [], options: [] }, error: null });
    await render(leadershipContent());
    expect(button('Customize your Pulse')).toBeTruthy();

    const reads = runtime.layout.mock.calls.length;
    runtime.layout.mockRejectedValue(new Error('layout refresh unavailable'));
    await click('Refresh saved charts');
    expect(runtime.layout.mock.calls.length).toBeGreaterThan(reads);
    await click('Customize your Pulse');

    const sheet = host.querySelector('[role="dialog"]');
    expect(sheet?.textContent).toContain('Retry your Pulse layout');
    expect(sheet?.textContent).not.toContain('On your Pulse');
    await click('Build your own');
    expect(sheet?.querySelector('input')).toBeTruthy();
    expect(runtime.layout.mock.calls.every(([name]) => name === 'get_pulse_layout')).toBe(true);
  });

  it('reuses a UUIDv7 after a lost create reply and uses a new key for a deliberate second draft', async () => {
    const { saveChart } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
    runtime.save.mockImplementation(saveChart);
    const saved = new Map<unknown, SavedChart>();
    runtime.list.mockImplementation(async () => [...saved.values()]);
    runtime.rpc.mockImplementation(async (_name, args) => {
      const prior = saved.get(args.p_create_key);
      if (prior) return { data: prior.id, error: null };
      const id = 'chart-' + (saved.size + 1);
      // Unkeyed creates always insert; the server dedupes only keyed creates.
      saved.set(args.p_create_key ?? id, { ...chart, id, title: String(args.p_title) });
      if (saved.size === 1) return { data: null, error: { message: 'Network request failed' }, status: 0 };
      return { data: id, error: null };
    });

    await render();
    await click('Add a chart');
    await writeTitle(host.querySelector('input')!, 'My retryable chart');
    await click('Save chart');
    const first = runtime.rpc.mock.calls[0]?.[1];
    expect(first?.p_create_key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(parseInt(String(first?.p_create_key).slice(0, 13).replace('-', ''), 16)).toBeGreaterThan(Date.now() - 60_000);
    expect(saved.size).toBe(1);
    await act(async () => { for (const listener of [...runtime.listeners]) listener('background'); });
    await act(async () => { for (const listener of [...runtime.listeners]) listener('active'); });
    expect(host.querySelector('input')?.value).toBe('My retryable chart');

    await click('Save chart');
    expect(runtime.rpc).toHaveBeenNthCalledWith(2, 'save_pulse_chart', first);
    expect(saved.size).toBe(1);
    expect(host.querySelector('[role=dialog]')).toBeNull();
    await click('Add a chart');
    await writeTitle(host.querySelector('input')!, 'My retryable chart');
    await click('Save chart');
    const next = runtime.rpc.mock.calls[2]?.[1]?.p_create_key;
    expect(typeof next).toBe('string');
    expect(next).not.toBe(first?.p_create_key);
    expect(saved.size).toBe(2);
  });

  it('allows a corrected draft after a definite first save rejection', async () => {
    const { saveChart } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
    runtime.save.mockImplementation(saveChart);
    runtime.rpc.mockResolvedValueOnce({ data: null, error: {
      code: '23514', message: 'check constraint "pulse_saved_charts_title_check"',
    }, status: 400 }).mockResolvedValueOnce({ data: ID, error: null });
    await render();
    await click('Add a chart');
    await writeTitle(host.querySelector('input')!, 'Invalid < title');
    await click('Save chart');
    expect(host.querySelector('[role=dialog]')).not.toBeNull();
    await writeTitle(host.querySelector('input')!, 'Corrected title');
    await click('Save chart');
    expect(runtime.rpc.mock.calls[1]?.[1]).toMatchObject({ p_title: 'Corrected title', p_create_key: expect.any(String) });
    expect(runtime.rpc.mock.calls[1]?.[1].p_create_key).not.toBe(runtime.rpc.mock.calls[0]?.[1].p_create_key);
    expect(host.querySelector('[role=dialog]')).toBeNull();
  });

  it('keeps the draft editable when the first create is refused as unavailable', async () => {
    const { saveChart } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
    runtime.save.mockImplementation(saveChart);
    runtime.rpc.mockResolvedValueOnce({ data: null, error: {
      code: '42501', message: 'chart unavailable',
    }, status: 403 }).mockResolvedValueOnce({ data: ID, error: null });

    await render();
    await click('Add a chart');
    await writeTitle(host.querySelector('input')!, 'My unfinished chart');
    await click('Save chart');

    const dialog = host.querySelector('[role="dialog"]')!;
    const input = dialog.querySelector('input')!;
    expect(dialog.querySelector('[aria-live="polite"]')?.textContent).toBe('This chart is no longer available in your current workspace.');
    expect(input.value).toBe('My unfinished chart');
    expect(input.readOnly).toBe(false);
    expect([...dialog.querySelectorAll('button')].find((button) => button.textContent === 'Save chart')?.disabled).toBe(false);

    await writeTitle(input, 'My revised chart');
    await click('Save chart');
    expect(runtime.rpc.mock.calls[1]?.[1]).toMatchObject({ p_title: 'My revised chart', p_create_key: expect.any(String) });
    expect(runtime.rpc.mock.calls[1]?.[1].p_create_key).not.toBe(runtime.rpc.mock.calls[0]?.[1].p_create_key);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it.each(['Pulse reload', 'foreground session revalidation'])('replays the same create after %s remounts the real leadership catalogue', async (boundary) => {
    const { saveChart } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
    runtime.save.mockImplementation(saveChart);
    runtime.app.authorizedRoles = ['advisor'];
    const saved = new Map<unknown, SavedChart>();
    runtime.list.mockImplementation(async () => [...saved.values()]);
    runtime.rpc.mockImplementation(async (_name, args) => {
      if (saved.has(args.p_create_key)) return { data: ID, error: null };
      saved.set(args.p_create_key, { ...chart, title: String(args.p_title) });
      return { data: null, error: { message: 'Network request failed' }, status: 0 };
    });
    await render(leadershipContent());
    await click('Add a chart');
    await writeTitle(host.querySelector('input')!, 'Chart after a lost reply');
    await click('Save chart');
    const first = runtime.rpc.mock.calls[0]?.[1];
    expect(saved.size).toBe(1);
    if (boundary === 'foreground session revalidation') {
      await act(async () => { for (const listener of [...runtime.listeners]) listener('background'); });
      runtime.app.mode = 'booting';
      await render(leadershipContent());
      expect(host.querySelector('input')).toBeNull();
      runtime.app.mode = 'authenticated';
      runtime.app.session = { ...runtime.app.session, access_token: 'rotated' };
      await render(leadershipContent());
    } else {
      await act(async () => { for (const listener of [...runtime.listeners]) listener('background'); });
      expect(host.querySelector('input')).toBeNull();
      await act(async () => { for (const listener of [...runtime.listeners]) listener('active'); });
      await click('Pull to refresh');
    }
    expect(host.querySelector('input')?.value).toBe('Chart after a lost reply');
    await click('Save chart');
    expect(runtime.rpc).toHaveBeenNthCalledWith(2, 'save_pulse_chart', first);
    expect(saved.size).toBe(1);
    expect(host.querySelector('[role=dialog]')).toBeNull();
  });

  it('keeps the pending create through Close and native dismiss; closing an unconfirmed save offers Resume', async () => {
    const { saveChart } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
    runtime.save.mockImplementation(saveChart);
    let finish: (value: Awaited<ReturnType<SavedPulseChartService.ChartRpc['rpc']>>) => void = () => {};
    runtime.rpc.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    await render();
    await click('Add a chart');
    await click('Save chart');
    expect([...host.querySelectorAll('button')].find((button) => button.textContent === 'Close')?.disabled).toBe(true);
    expect(host.querySelector('input')?.readOnly).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Chart form: table"]')?.disabled).toBe(true);
    await click('Close');
    expect(host.querySelector('[role=dialog]')).not.toBeNull();
    await click('Native modal dismiss');
    expect(host.querySelector('[role=dialog]')).not.toBeNull();
    await act(async () => finish({ data: null, error: { message: 'Failed to fetch' }, status: 0 }));
    await click('Close');
    expect(host.querySelector('[role=dialog]')).toBeNull();
    expect(host.textContent).not.toContain('Add a chart');
    await click('Resume chart save');
    runtime.rpc.mockResolvedValueOnce({ data: ID, error: null });
    await click('Save chart');
    expect(runtime.rpc.mock.calls[1]?.[1]).toEqual(runtime.rpc.mock.calls[0]?.[1]);
  });

  it('retires a refused replay after a lost reply and chart archive so a new chart can be added', async () => {
    const { saveChart, archiveChart } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
    runtime.save.mockImplementation(saveChart);
    runtime.archive.mockImplementation(archiveChart);
    const saved = new Map<unknown, { row: SavedChart; archived: boolean }>();
    const refusal = { data: null, error: { code: '42501', message: 'chart unavailable' }, status: 403 };
    runtime.list.mockImplementation(async () => [...saved.values()].filter((item) => !item.archived).map((item) => item.row));
    runtime.rpc.mockImplementation(async (name, args) => {
      if (name === 'archive_pulse_chart') {
        const item = [...saved.values()].find(({ row }) => row.id === args.p_id);
        if (!item) return refusal;
        item.archived = true;
        return { data: null, error: null };
      }
      const prior = saved.get(args.p_create_key);
      if (prior) return prior.archived ? refusal : { data: prior.row.id, error: null };
      const row = { ...chart, id: `saved-${saved.size + 1}`, title: String(args.p_title) };
      saved.set(args.p_create_key, { row, archived: false });
      return saved.size === 1
        ? { data: null, error: { message: 'Network request failed' }, status: 0 }
        : { data: row.id, error: null };
    });

    await render();
    await click('Add a chart');
    await writeTitle(host.querySelector('input')!, 'First chart');
    await click('Save chart');
    const first = runtime.rpc.mock.calls[0]?.[1];
    await click('Close');
    await click('Refresh saved charts');
    expect(host.textContent).toContain('First chart');
    await confirmArchive('Archive First chart');
    expect(host.textContent).not.toContain('First chart');
    await click('Resume chart save');
    await click('Save chart');
    expect(runtime.rpc).toHaveBeenNthCalledWith(3, 'save_pulse_chart', first);
    const dialog = host.querySelector('[role="dialog"]')!;
    const notice = dialog.querySelector('[aria-live="polite"]')?.textContent;
    const retryDisabled = [...dialog.querySelectorAll('button')].find((button) => button.textContent === 'Save chart')?.disabled;
    expect(dialog.querySelector('input')?.readOnly).toBe(true);
    let finishList: (rows: SavedChart[]) => void = () => {};
    runtime.list.mockReturnValueOnce(new Promise<SavedChart[]>((resolve) => { finishList = resolve; }));
    const reads = runtime.list.mock.calls.length;
    await click('Close');
    expect(host.textContent).not.toContain('Resume chart save');
    expect(host.textContent).not.toContain('Add a chart');
    expect(runtime.list).toHaveBeenCalledTimes(reads + 1);
    expect(notice).toContain('This save can no longer be retried.');
    expect(retryDisabled).toBe(true);
    await act(async () => finishList([]));
    await click('Add a chart');
    await writeTitle(host.querySelector('input')!, 'New chart');
    await click('Save chart');
    expect(runtime.rpc.mock.calls[3]?.[1].p_create_key).not.toBe(first?.p_create_key);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.textContent).toContain('New chart');
    expect(host.textContent).not.toContain('First chart');
    expect([...saved.values()].filter((item) => !item.archived)).toHaveLength(1);
  });

  it('refreshes the catalogue when the old create acknowledges after foreground revalidation', async () => {
    let finish: (id: string) => void = () => {};
    runtime.app.authorizedRoles = ['advisor'];
    runtime.list.mockResolvedValue([]);
    runtime.save.mockReturnValueOnce(new Promise<string>((resolve) => { finish = resolve; }));
    await render(leadershipContent());
    await click('Add a chart');
    await click('Save chart');
    runtime.app.mode = 'booting';
    await render(leadershipContent());
    runtime.app.mode = 'authenticated';
    runtime.app.session = { ...runtime.app.session, access_token: 'rotated' };
    await render(leadershipContent());
    expect(host.textContent).toContain('Saving chart…');
    expect(host.textContent).not.toContain('Recorded action sign-ups');
    runtime.list.mockResolvedValue([chart]);
    await act(async () => finish(ID));
    expect(host.querySelector('[role=dialog]')).toBeNull();
    expect(host.textContent).toContain('Recorded action sign-ups');
    expect(runtime.save).toHaveBeenCalledTimes(1);
  });

  it.each(['confirmed sign-out', 'account switch', 'replacement login without a signed-out render'])('does not carry a pending save or its late reply across %s', async (boundary) => {
    let finish: (id: string) => void = () => {};
    runtime.save.mockReturnValueOnce(new Promise<string>((resolve) => { finish = resolve; }));
    await render();
    await click('Add a chart');
    await writeTitle(host.querySelector('input')!, 'Previous login chart');
    await click('Save chart');
    runtime.login++;
    if (boundary === 'confirmed sign-out') {
      runtime.app.mode = 'signedOut';
      await render();
      expect(host.querySelector('[role=dialog]')).toBeNull();
    }
    runtime.app.mode = 'authenticated';
    runtime.app.session = { access_token: 'new login', user: { id: boundary === 'account switch' ? 'user-b' : 'user-a' } };
    await render();
    expect(host.querySelector('[role=dialog]')).toBeNull();
    expect(host.textContent).not.toContain('Previous login chart');
    await click('Add a chart');
    await writeTitle(host.querySelector('input')!, 'New login chart');
    const reads = runtime.list.mock.calls.length;
    await act(async () => finish(ID));
    expect(runtime.list).toHaveBeenCalledTimes(reads);
    expect(host.querySelector('input')?.value).toBe('New login chart');
    await click('Save chart');
    expect(runtime.save.mock.calls[1]?.[2]?.createKey).not.toBe(runtime.save.mock.calls[0]?.[2]?.createKey);
  });

  it('retires the old retry on an organization switch within the same login', async () => {
    const { saveChart } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
    runtime.save.mockImplementation(saveChart);
    runtime.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Network request failed' }, status: 0 });
    await render();
    await click('Add a chart');
    await writeTitle(host.querySelector('input')!, 'Old organization chart');
    await click('Save chart');
    await click('Close');
    expect(host.textContent).toContain('Resume chart save');
    const original = runtime.rpc.mock.calls[0]?.[1].p_create_key;
    runtime.app.organizationID = 'org-b';
    await render();
    expect(host.textContent).not.toContain('Resume chart save');
    runtime.rpc.mockResolvedValueOnce({ data: ID, error: null });
    await click('Add a chart');
    await writeTitle(host.querySelector('input')!, 'New organization chart');
    await click('Save chart');
    expect(runtime.rpc.mock.calls[1]?.[1]).toMatchObject({ p_title: 'New organization chart' });
    expect(runtime.rpc.mock.calls[1]?.[1].p_create_key).not.toBe(original);
    runtime.app.organizationID = 'org-a';
    await render();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.textContent).not.toContain('Resume chart save');
  });

  it('retries a timed-out create with its original key even after a refusal of the retry', async () => {
    const { saveChart } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
    runtime.save.mockImplementation(saveChart);
    runtime.rpc.mockReturnValueOnce(new Promise(() => {}));
    vi.useFakeTimers();
    try {
      await render();
      await click('Add a chart');
      await click('Save chart');
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
      expect(host.textContent).toContain('We couldn’t confirm that your chart was saved.');
      runtime.rpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'chart create retry limit reached' }, status: 400 });
      await click('Save chart');
      expect(host.textContent).toContain('You reached the temporary limit for saving charts.');
      runtime.rpc.mockResolvedValueOnce({ data: ID, error: null });
      await click('Save chart');
      const original = runtime.rpc.mock.calls[0]?.[1];
      expect(runtime.rpc.mock.calls.map((call) => call[1])).toEqual([original, original, original]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each<[string, string, string]>([
    ['invalid chart create key time', 'en', 'Check the date and time on your phone, then try saving again.'],
    ['chart create retry limit reached', 'es', 'Alcanzaste el límite temporal de guardados. Espera un rato y vuelve a intentarlo.'],
  ])('explains the definite refusal %s and starts the next attempt with a fresh key', async (message, language, copy) => {
    const { saveChart } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
    runtime.save.mockImplementation(saveChart);
    runtime.memberLanguage = language;
    const saveLabel = language === 'es' ? 'Guardar gráfico' : 'Save chart';
    runtime.rpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message }, status: 400 });
    await render();
    await click(addChartLabel(language));
    await click(saveLabel);
    expect(host.textContent).toContain(copy);
    runtime.rpc.mockResolvedValueOnce({ data: ID, error: null });
    await click(saveLabel);
    expect(runtime.rpc.mock.calls[1]?.[1].p_create_key).not.toBe(runtime.rpc.mock.calls[0]?.[1].p_create_key);
  });

  it.each([
    ['en', 'Chart title (required, up to 100 characters)', 'Save chart', 'Give your chart a title.'],
    ['es', 'Título del gráfico (obligatorio, hasta 100 caracteres)', 'Guardar gráfico', 'Dale un título a tu gráfico.'],
  ])('names the chart title requirement when Save chart is blocked in %s', async (language, label, saveLabel, reason) => {
    runtime.memberLanguage = language;
    await render();
    await click(addChartLabel(language));
    const dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain(label);
    const input = dialog.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    const status = dialog.querySelector('[aria-live="polite"]')!;
    expect(status.textContent).toBe('');
    await writeTitle(input, '   ');
    expect(status.textContent).toBe(reason);
    // Ledger 841: typing queues nothing; the blocked Save chart carries the
    // reason (announced when pressed by the shared Button), without a second
    // line under it, since the same sentence already stands beside it.
    expect(runtime.queueAnnouncement).not.toHaveBeenCalled();
    const saveButton = [...dialog.querySelectorAll('button')].find((button) => button.textContent === saveLabel)!;
    expect(saveButton.disabled).toBe(true);
    expect(saveButton.getAttribute('data-disabled-reason')).toBe(reason);
    expect(saveButton.getAttribute('data-reason-inline')).toBe('false');
    await click(saveLabel);
    expect(runtime.save).not.toHaveBeenCalled();

    await writeTitle(input, 'My chart');
    expect(status.textContent).toBe('');
    expect(saveButton.disabled).toBe(false);
    await click(saveLabel);
    expect(runtime.save).toHaveBeenCalledWith(expect.anything(), 'member', expect.objectContaining({ title: 'My chart' }));
  });
  describe.each<['en' | 'es', string, string, string]>([
    ['en', 'Save chart', 'You can save up to 30 charts per campaign.', 'Chart titles can’t contain <, > or control characters.'],
    ['es', 'Guardar gráfico', 'Puedes guardar hasta 30 gráficos por campaña.', 'Los títulos de gráficos no pueden contener <, > ni caracteres de control.'],
  ])('chart save feedback in %s', (language, saveLabel, limitHint, titleHint) => {
    it.each([
      { case: 'campaign cap', status: 400, code: '22023', message: 'chart limit reached', en: 'You have 30 saved charts in this campaign. Archive one before adding another.', es: 'Ya tienes 30 gráficos guardados en esta campaña. Archiva uno antes de agregar otro.' },
      { case: 'title constraint', status: 400, code: '23514', message: 'new row for relation "pulse_saved_charts" violates check constraint "pulse_saved_charts_title_check"', title: 'Pay < 20', en: 'Use a title of 1 to 100 characters without <, > or control characters.', es: 'Usa un título de 1 a 100 caracteres sin <, > ni caracteres de control.' },
      { case: 'authentication required', status: 403, code: '42501', message: 'authentication required', en: 'Sign in again, with two-step verification if your account uses it, before saving this chart.', es: 'Vuelve a iniciar sesión, con la verificación en dos pasos si tu cuenta la usa, antes de guardar este gráfico.' },
      { case: 'sharing scope', status: 403, code: '42501', message: 'chart cannot be shared in that scope', en: 'You can’t share this chart with that audience. Choose a different audience.', es: 'No puedes compartir este gráfico con ese público. Elige otro público.' },
      { case: 'first create unavailable', status: 403, code: '42501', message: 'chart unavailable', en: 'This chart is no longer available in your current workspace.', es: 'Este gráfico ya no está disponible en tu espacio de trabajo actual.' },
      { case: 'expired session', status: 401, code: 'PGRST303', message: 'JWT expired', en: 'Sign in again before saving this chart.', es: 'Vuelve a iniciar sesión antes de guardar este gráfico.' },
      { case: 'previous settings already saved', status: 400, code: '22023', message: 'chart create key already used for another draft', en: 'This chart was already saved with its original settings. Close this editor and open the chart from your saved charts to make changes.', es: 'El gráfico ya se guardó con la configuración original. Cierra este editor y abre el gráfico desde tus gráficos guardados para hacer cambios.' },
      { case: 'retry expired', status: 400, code: '22023', message: 'chart create key expired', en: 'This save can no longer be retried. Close the editor and check your saved charts before starting again.', es: 'Ya no puedes reintentar este guardado. Cierra el editor y revisa tus gráficos guardados antes de volver a empezar.' },
      { case: 'no reply', status: 0, code: '', message: 'Network request failed', en: 'The connection dropped, so we couldn’t confirm that your chart was saved. Check your saved charts before trying again.', es: 'Se cortó la conexión y no pudimos confirmar que se guardó el gráfico. Revisa tus gráficos guardados antes de volver a intentarlo.' },
      { case: 'unrecognized server text', status: 400, code: '23514', message: 'check constraint "pulse_saved_charts_spec_check"', en: 'We couldn’t confirm that your chart was saved. Check your saved charts before trying again.', es: 'No pudimos confirmar que se guardó el gráfico. Revisa tus gráficos guardados antes de volver a intentarlo.' },
    ])('announces the $issue beside Save and keeps the draft', async ({ status, code, message, title = 'Draft chart', ...copy }) => {
      const transport = vi.fn(async () => {
        if (status === 0) throw new TypeError(message);
        return new Response(JSON.stringify({ code, message, details: 'internal detail', hint: null }), { status });
      });
      const client = createClient('https://chart-test.invalid', 'sb_publishable_test', {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: transport },
      });
      runtime.rpc.mockImplementation((name, args) => client.rpc(name, args));
      const { saveChart } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
      runtime.save.mockImplementation(saveChart);
      runtime.memberLanguage = language;
      await render();
      await click(addChartLabel(language));
      const dialog = host.querySelector('[role="dialog"]')!;
      const input = dialog.querySelector('input')!;
      await writeTitle(input, title);
      await click(saveLabel);
      const save = [...dialog.querySelectorAll('button')].find((button) => button.textContent === saveLabel)!;
      expect(runtime.rpc).toHaveBeenCalledExactlyOnceWith('save_pulse_chart', expect.objectContaining({ p_title: title, p_hat: 'member' }));
      expect(transport).toHaveBeenCalledTimes(1);
      const notice = save.parentElement?.previousElementSibling;
      expect(notice?.getAttribute('aria-live')).toBe('polite');
      expect(notice?.textContent).toBe(copy[language]);
      expect(runtime.queueAnnouncement).toHaveBeenCalledWith(copy[language]);
      expect(input.value).toBe(title);
      const terminal = copy.case === 'previous settings already saved' || copy.case === 'retry expired';
      expect(save.disabled).toBe(terminal);
      expect(dialog.textContent).not.toContain('Retry chart preview');
      expect(dialog.textContent).not.toContain('internal detail');
      expect(dialog.textContent).toContain(limitHint);
      expect(dialog.textContent).toContain(titleHint);
    });

    it('clears a title refusal when selecting a measure replaces the title', async () => {
      runtime.memberLanguage = language;
      runtime.save.mockRejectedValueOnce(new ChartSaveError({
        code: '23514',
        message: 'check constraint "pulse_saved_charts_title_check"',
      }));
      await render();
      await click(addChartLabel(language));
      const dialog = host.querySelector('[role="dialog"]')!;
      const input = dialog.querySelector('input')!;
      const notice = dialog.querySelector('[aria-live="polite"]')!;
      await writeTitle(input, 'Pay < 20');
      await click(saveLabel);
      const refusal = language === 'es'
        ? 'Usa un título de 1 a 100 caracteres sin <, > ni caracteres de control.'
        : 'Use a title of 1 to 100 characters without <, > or control characters.';
      expect(notice.textContent).toBe(refusal);

      const suggestedTitle = language === 'es' ? 'Inscripciones a acciones de la campaña' : 'Campaign action sign-ups';
      await click(`${language === 'es' ? 'Medida' : 'Measure'}: ${suggestedTitle}`);
      expect(input.value).toBe(suggestedTitle);
      expect(notice.textContent).toBe('');
      await click(saveLabel);
      expect(runtime.save).toHaveBeenLastCalledWith(expect.anything(), 'member', expect.objectContaining({
        title: suggestedTitle,
        spec: expect.objectContaining({ measure: 'published_actions' }),
      }));
    });
  });
  it('waits for chart capability and rejects a late capability result from another workspace', async () => {
    let resolve!: () => void;
    runtime.options.mockReturnValueOnce(new Promise<void>((done) => { resolve = done; }));
    await render();
    expect(host.textContent).toContain('Recorded action sign-ups');
    expect(host.textContent).not.toContain('Add a chart');
    expect(host.textContent).not.toContain('Edit Recorded action sign-ups');
    runtime.app.organizationID = 'platform-org'; runtime.app.authorizedRoles = ['admin'];
    runtime.list.mockResolvedValue([]); runtime.options.mockRejectedValue(new Error('chart unavailable'));
    await render(); await act(async () => { resolve(); });
    expect(host.textContent).not.toContain('Add a chart');
    expect(host.querySelector('[role=dialog]')).toBeNull();
    expect(runtime.preview).not.toHaveBeenCalled();
  });
  it('withdraws an open builder when the refreshed workspace cannot build charts', async () => {
    await render(); await click('Add a chart');
    expect(host.querySelector('[role=dialog]')).not.toBeNull();
    runtime.list.mockResolvedValue([]); runtime.options.mockRejectedValue(new Error('chart unavailable'));
    await act(async () => { for (const listener of runtime.listeners) listener('background'); });
    await act(async () => { for (const listener of [...runtime.listeners]) listener('active'); });
    expect(host.querySelector('[role=dialog]')).toBeNull();
    expect(host.textContent).not.toContain('Add a chart');
    expect(host.textContent).not.toContain('Saved charts could not load');
    expect(runtime.preview).toHaveBeenCalledTimes(1);
  });
  it('connects the worker catalogue filter to the verified saved-chart read', async () => {
    function Counter() { return createElement('span', null, useSavedPulseChartCount()); }
    await render(createElement(SavedPulseProvider, null, createElement(Counter)));
    expect(host.textContent).toBe('1');
  });
  it('builds from role choices, previews each change, and saves only the checked spec', async () => {
    await render(); await click('Add a chart');
    expect(host.textContent).toContain('Live preview'); expect(host.textContent).toContain('Counted from Recorded sign-ups.');
    await click('Measure: Campaign action sign-ups'); await click('Chart form: line'); await click('Period: 3 months'); await click('Who may open it: campaign'); await click('Save chart');
    expect(runtime.save).toHaveBeenCalledWith(expect.anything(), 'member', expect.objectContaining({ spec: { ...NEW_CHART, measure: 'published_actions', form: 'line', period: '3m' }, scope: 'chapter' }));
    expect(host.querySelector('[role=dialog]')).toBeNull();
  });
  it.each([
    ['en', 'Archive', 'Archived charts', 'Restore', 'Chart archived.', 'Chart restored.'],
    ['es', 'Archivar', 'Gráficos archivados', 'Restaurar', 'Gráfico archivado.', 'Gráfico restaurado.'],
  ])('archives and restores a saved chart in %s without a time limit', async (language, archive, list, restore, archived, restored) => {
    runtime.memberLanguage = language;
    const active = (present: boolean) => runtime.list.mockResolvedValue(present ? [chart] : []);
    runtime.archive.mockImplementation(async () => {
      active(false);
      runtime.listArchived.mockResolvedValue({ rows: [archivedChart], next: null });
    });
    runtime.restore.mockImplementation(async () => {
      active(true);
      runtime.listArchived.mockResolvedValue({ rows: [], next: null });
    });
    await render();
    expect(runtime.listArchived).not.toHaveBeenCalled();
    const archiveLabel = `${archive} ${chart.title}`;
    await click(archiveLabel);
    expect(runtime.archive).not.toHaveBeenCalled();
    expect(runtime.restartAlert.mock.lastCall?.[0]).toBe(`${language === 'es' ? '¿' : ''}${archiveLabel}?`);
    await confirmArchive();
    expect(runtime.archive).toHaveBeenCalledWith(expect.anything(), ID);
    expect(host.textContent).toContain(archived);
    expect(host.textContent).not.toContain(chart.title);
    await click(list);
    expect(host.querySelector('svg')).toBeNull();
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 86_400_000);
    try { await click(`${restore} ${chart.title}`); } finally { later.mockRestore(); }
    expect(runtime.restore).toHaveBeenCalledWith(expect.anything(), 'member', ID);
    expect(host.textContent).toContain(restored);
    expect(button(`${restore} ${chart.title}`)).toBeUndefined();
    expect(host.querySelector('svg')).not.toBeNull();
  });

  it('keeps the previous page when an archive page fails and retries with the same cursor', async () => {
    const older = { ...archivedChart, id: 'older', title: 'An older chart' };
    runtime.list.mockResolvedValue([]);
    runtime.listArchived.mockResolvedValueOnce({ rows: [archivedChart], next: archivedChart })
      .mockRejectedValueOnce(new Error('Network request failed')).mockResolvedValueOnce({ rows: [older], next: null });
    await render();
    await click('Archived charts');
    await click('Load more archived charts');
    expect(host.textContent).toContain('Archived charts didn’t load. Try again.');
    expect(button(`Restore ${chart.title}`)).toBeDefined();
    await click('Retry archived charts');
    expect(runtime.listArchived.mock.calls.slice(1)).toEqual([
      [expect.anything(), 'member', archivedChart], [expect.anything(), 'member', archivedChart],
    ]);
    expect(button('Restore An older chart')).toBeDefined();
    expect(button('Load more archived charts')).toBeUndefined();
  });

  it('withdraws archive titles on a workspace change and ignores the previous read', async () => {
    let finish!: (page: Awaited<ReturnType<typeof SavedPulseChartService.listArchivedCharts>>) => void;
    runtime.list.mockResolvedValue([]);
    runtime.listArchived.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    await render();
    await click('Archived charts');
    expect(host.textContent).toContain('Loading archived charts…');
    runtime.app.dashboard.member.chapterID = 'chapter-b';
    await render();
    await click('Archived charts');
    expect(host.textContent).toContain('No archived charts.');
    await act(async () => finish({ rows: [archivedChart], next: null }));
    expect(host.textContent).not.toContain(chart.title);
    expect(button(`Restore ${chart.title}`)).toBeUndefined();
  });

  it('blocks repeat restore presses even if the archive is closed and reopened', async () => {
    let finish!: () => void;
    runtime.list.mockResolvedValue([]);
    runtime.listArchived.mockResolvedValue({ rows: [archivedChart], next: null });
    runtime.restore.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    await render();
    await click('Archived charts');
    await click(`Restore ${chart.title}`);
    await click('Hide archived charts');
    await click('Archived charts');
    expect(button(`Restore ${chart.title}`)?.disabled).toBe(true);
    await click(`Restore ${chart.title}`);
    expect(runtime.restore).toHaveBeenCalledOnce();
    runtime.listArchived.mockResolvedValue({ rows: [], next: null });
    await act(async () => finish());
    expect(button(`Restore ${chart.title}`)).toBeUndefined();
    expect(host.textContent).toContain('Chart restored.');
  });

  it('keeps the edit locked after unconfirmed pin feedback until the prior full-chart write settles', async () => {
    let finish!: (data: unknown) => void;
    runtime.save.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    vi.useFakeTimers();
    try {
      await render();
      await click(`Pin ${chart.title}`);
      const reads = runtime.list.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
      expect(host.textContent).toContain('We couldn’t confirm the chart change.');
      expect(button(`Edit ${chart.title}`)?.disabled).toBe(true);
      await click(`Edit ${chart.title}`);
      expect(host.querySelector('[role="dialog"]')).toBeNull();
      expect(runtime.save).toHaveBeenCalledOnce();
      await act(async () => finish(ID));
      expect(runtime.list).toHaveBeenCalledTimes(reads + 1);
      expect(host.textContent).not.toContain('We couldn’t confirm the chart change.');
      await click(`Edit ${chart.title}`);
      expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('announces a refused restore after the archive is hidden and retains it when reopened', async () => {
    let refuse!: (error: Error) => void;
    runtime.listArchived.mockResolvedValue({ rows: [archivedChart], next: null });
    runtime.restore.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    await render();
    await click('Archived charts');
    await click(`Restore ${chart.title}`);
    await click('Hide archived charts');
    const failure = 'You have 30 saved charts in this campaign. Archive one before restoring this chart.';
    const { ChartRestoreError } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
    await act(async () => refuse(new ChartRestoreError({ code: '22023', message: 'chart limit reached' }, 400)));
    expect(host.textContent).toContain(failure);
    await click('Archived charts');
    expect(host.textContent).toContain(failure);
    expect(runtime.queueAnnouncement).toHaveBeenCalledExactlyOnceWith(failure);
  });

  describe.each([
    {
      language: 'en',
      pin: 'Pin Recorded action sign-ups',
      home: 'Also show Recorded action sign-ups on Home',
      archive: 'Archive Recorded action sign-ups',
      notice: 'We couldn’t confirm the chart change. In Your charts, choose Refresh saved charts to check.',
    },
    {
      language: 'es',
      pin: 'Fijar Recorded action sign-ups',
      home: 'Mostrar también Recorded action sign-ups en Inicio',
      archive: 'Archivar Recorded action sign-ups',
      notice: 'No pudimos confirmar el cambio en el gráfico. En Tus gráficos, elige Actualizar gráficos guardados para comprobarlo.',
    },
  ])('unconfirmed chart changes on Android in $language', ({ language, notice, ...labels }) => {
    it.each<'pin' | 'home' | 'archive'>(['pin', 'home', 'archive'])('explains %s failures beside the chart', async (action) => {
      setPlatform('android');
      runtime.memberLanguage = language;
      runtime.list.mockResolvedValue([{ ...chart, pinned: action === 'home' }]);
      const detail = `${action === 'archive' ? 'archive' : 'save'}_pulse_chart: PGRST202`;
      const operation = action === 'archive' ? runtime.archive : runtime.save;
      operation.mockRejectedValueOnce(new Error(detail));

      await render();
      if (action === 'archive') await confirmArchive(labels.archive);
      else await click(labels[action]);

      expect(operation).toHaveBeenCalledOnce();
      expect(runtime.queueAnnouncement).toHaveBeenCalledExactlyOnceWith(notice);
      expect(host.textContent).not.toContain(detail);
      expect(button(labels[action])?.disabled).toBe(false);
    });
  });

  it.each([
    { label: 'campaign limit', status: 400, code: '22023', message: 'chart limit reached', en: 'You have 30 saved charts in this campaign. Archive one before restoring this chart.', es: 'Ya tienes 30 gráficos guardados en esta campaña. Archiva uno antes de restaurar este gráfico.' },
    { label: 'unavailable workspace', status: 403, code: '42501', message: 'chart unavailable', en: 'This chart is no longer available in your current workspace.', es: 'Este gráfico ya no está disponible en tu espacio de trabajo actual.' },
    { label: 'required verification', status: 403, code: '42501', message: 'authentication required', en: 'Sign in again, with two-step verification if your account uses it, before restoring this chart.', es: 'Antes de restaurar este gráfico, vuelve a iniciar sesión y completa la verificación en dos pasos si tu cuenta la usa.' },
    { label: 'required full sign-in', status: 403, code: '42501', message: 'step-up required', en: 'Sign in with your password before restoring this chart.', es: 'Inicia sesión con tu contraseña antes de restaurar esta gráfica.' },
    { label: 'expired sign-in', status: 401, code: 'PGRST301', message: 'JWT expired', en: 'Sign in again before restoring this chart.', es: 'Vuelve a iniciar sesión antes de restaurar este gráfico.' },
    { label: 'lost reply', status: 0, code: '', message: 'TypeError: Network request failed', en: 'We couldn’t confirm that your chart was restored. Refresh your saved charts to check.', es: 'No pudimos confirmar que se restauró el gráfico. Actualiza tus gráficos guardados para comprobarlo.' },
  ])('explains a saved-chart restore with $label in both languages', async ({ status, code, message, en, es }) => {
    const { restoreChart } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
    runtime.restore.mockImplementation(restoreChart);
    runtime.listArchived.mockResolvedValue({ rows: [archivedChart], next: null });
    const languages: ('en' | 'es')[] = ['en', 'es'];
    for (const lang of languages) {
      runtime.memberLanguage = lang;
      runtime.rpc.mockResolvedValueOnce({ data: null, error: { code, message }, status });
      await render();
      await click(lang === 'en' ? 'Archived charts' : 'Gráficos archivados');
      const announcements = runtime.queueAnnouncement.mock.calls.length;
      await click(lang === 'en' ? `Restore ${chart.title}` : `Restaurar ${chart.title}`);
      const expected = lang === 'en' ? en : es;
      expect(host.textContent).toContain(expected);
      expect(runtime.queueAnnouncement.mock.calls.slice(announcements)).toEqual([[expected]]);
      expect(runtime.rpc).toHaveBeenLastCalledWith('restore_pulse_chart', { p_id: ID, p_hat: 'member' });
      await click(lang === 'en' ? 'Hide archived charts' : 'Ocultar los gráficos archivados');
    }
    expect(runtime.rpc).toHaveBeenCalledTimes(2);
  });

  it('edits and unpins both chart destinations', async () => {
    await render(); await click('Edit Recorded action sign-ups'); await click('Save chart');
    expect(runtime.save).toHaveBeenCalledWith(expect.anything(), 'member', expect.objectContaining({ id: ID }));
    await click('Pin Recorded action sign-ups'); expect(runtime.save).toHaveBeenLastCalledWith(expect.anything(), 'member', expect.objectContaining({ pinned: true, home: false }));
    runtime.list.mockResolvedValue([{ ...chart, pinned: true, home: true }]); await click('Refresh saved charts');
    await click('Remove Recorded action sign-ups from Home'); expect(runtime.save).toHaveBeenLastCalledWith(expect.anything(), 'member', expect.objectContaining({ home: false }));
    await click('Unpin Recorded action sign-ups'); expect(runtime.save).toHaveBeenLastCalledWith(expect.anything(), 'member', expect.objectContaining({ pinned: false, home: false }));
  });
  it.each<['en' | 'es', 'chapter' | 'direct', string, string]>([
    ['en', 'chapter', 'Send to campaign space: General', 'Practice only. The demo did not send your chart.'],
    ['es', 'chapter', 'Enviar al espacio de la campaña: General', 'Solo para practicar. La demostración no envió tu gráfico.'],
    ['en', 'direct', 'Send to direct message: Conversation', 'Practice only. The demo did not send your chart.'],
    ['es', 'direct', 'Enviar por mensaje directo: Conversation', 'Solo para practicar. La demostración no envió tu gráfico.'],
  ])('rehearses chart sharing in the demo (%s, %s)', async (language, _kind, send, notice) => {
    runtime.memberLanguage = language;
    function SharedDemoCharts() {
      const visit = useSharedDemoVisit('authenticated', runtime.app.session.user.id, 'member');
      return createElement(VisitContext.Provider, { value: visit }, content());
    }
    await render(createElement(SharedDemoCharts));
    const share = language === 'es' ? 'Compartir Recorded action sign-ups' : 'Share Recorded action sign-ups';
    await click(share);
    await click(send);
    expect(runtime.share).not.toHaveBeenCalled();
    expect(host.querySelector('[aria-live="polite"]')?.textContent).toBe(notice);
    expect(runtime.queueAnnouncement).toHaveBeenCalledWith(notice);
    expect(host.textContent).not.toContain(language === 'es' ? 'Gráfico enviado.' : 'Chart sent.');
    await click(language === 'es' ? 'Cerrar' : 'Close');
    await click(share);
    expect(host.textContent).not.toContain(notice);
  });
  const chartSendReplies = [
    {
      status: 0, error: { message: 'TypeError: Failed to fetch' },
      en: 'The connection dropped, so we couldn’t confirm the chart was sent. Check Messages before trying again.',
      es: 'Se perdió la conexión y no pudimos confirmar el envío del gráfico. Revisa Mensajes antes de intentarlo de nuevo.',
    },
    {
      status: 503, error: { code: '42501', message: 'chart destination unavailable' },
      en: 'The service couldn’t confirm the chart was sent. Check Messages before trying again.',
      es: 'El servicio no pudo confirmar el envío del gráfico. Revisa Mensajes antes de intentarlo de nuevo.',
    },
    {
      status: 403, error: { code: '42501', message: 'chart destination unavailable' },
      en: 'That destination is no longer available for this chart. Choose another destination.',
      es: 'Ese destino ya no está disponible para este gráfico. Elige otro destino.',
    },
    {
      status: 400, error: { code: '22023', message: 'conversation not found' },
      en: 'That destination is no longer available for this chart. Choose another destination.',
      es: 'Ese destino ya no está disponible para este gráfico. Elige otro destino.',
    },
    {
      status: 400, error: { code: '22023', message: 'no steward assigned', details: 'no_steward_assigned' },
      en: 'No committee member is available for this conversation. Choose another destination.',
      es: 'No hay ningún miembro del comité disponible para esta conversación. Elige otro destino.',
    },
    {
      status: 403, error: { code: '42501', message: 'chart cannot be shared' },
      en: 'This chart is no longer available to share. Reopen it from your saved charts.',
      es: 'Este gráfico ya no está disponible para compartir. Vuelve a abrirlo desde tus gráficos guardados.',
    },
    {
      status: 403, error: { code: '42501', message: 'authentication required' },
      en: 'Sign in again, with two-step verification if your account uses it, before sending this chart.',
      es: 'Vuelve a iniciar sesión, con verificación en dos pasos si tu cuenta la usa, antes de enviar este gráfico.',
    },
    {
      status: 401, error: { code: 'PGRST301' },
      en: 'Your sign-in couldn’t be verified. Sign in again before sending this chart.',
      es: 'No pudimos verificar tu sesión. Vuelve a iniciar sesión antes de enviar este gráfico.',
    },
    {
      status: 403, error: { code: '42501', message: 'step-up required' },
      en: 'Sign in with your password before sending this chart.',
      es: 'Inicia sesión con tu contraseña antes de enviar esta gráfica.',
    },
    {
      status: 403, error: { code: '42501', message: 'permission denied' },
      en: 'The service refused to send this chart with your current access.',
      es: 'El servicio rechazó el envío del gráfico con tus permisos actuales.',
    },
    {
      status: 500, error: { code: '54000', message: 'message action limit reached: 150 per 5 minutes' },
      en: 'You’ve reached the temporary message limit. Wait a few minutes before sending this chart.',
      es: 'Alcanzaste el límite temporal de mensajes. Espera unos minutos antes de enviar este gráfico.',
    },
    {
      status: 500, error: { code: '54000', message: 'another program limit reached' },
      en: 'The service couldn’t confirm the chart was sent. Check Messages before trying again.',
      es: 'El servicio no pudo confirmar el envío del gráfico. Revisa Mensajes antes de intentarlo de nuevo.',
    },
    {
      status: 401, error: { code: 'gateway-refusal' },
      en: 'We couldn’t confirm the chart was sent. Check Messages before trying again.',
      es: 'No pudimos confirmar el envío del gráfico. Revisa Mensajes antes de intentarlo de nuevo.',
    },
  ];
  describe.each<'en' | 'es'>(['en', 'es'])('chart send feedback in %s', (language) => {
    it.each(chartSendReplies)('speaks the send outcome for $status $error.message', async ({ status, error, ...copy }) => {
      runtime.memberLanguage = language;
      const { shareChart } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
      await render();
      await click(language === 'en' ? 'Share Recorded action sign-ups' : 'Compartir Recorded action sign-ups');
      const send = language === 'en' ? 'Send to direct message: Conversation' : 'Enviar por mensaje directo: Conversation';
      await click(send);
      runtime.share.mockImplementationOnce(shareChart);
      runtime.rpc.mockResolvedValueOnce({ data: null, error, status });
      await click(send);

      expect(host.querySelector('[role="dialog"]')?.textContent).toContain(copy[language]);
      expect(host.querySelector('[role="dialog"]')?.textContent).not.toContain(language === 'en' ? 'Chart sent.' : 'Gráfico enviado.');
      expect(runtime.queueAnnouncement).toHaveBeenCalledWith(copy[language]);
    });
  });

  // #12690: a long caption makes a taller exported picture.
  it('exports a chart with a long source caption at the taller size it draws', async () => {
    setPlatform('android');
    const countedFrom = 'Issue type: Discipline. Unit: North garage. Recorded issues in your organization that your current staff role may read. Restricted or hidden issues outside that scope are excluded. Counts describe filings, not outcomes. Units use current workplace details shared with Admins; private or unmatched details remain unassigned.';
    const longChart = { ...chart, figures: { ...figures, countedFrom } };
    runtime.list.mockResolvedValue([longChart]);
    runtime.load.mockResolvedValue(longChart);
    await render(); await click('Share Recorded action sign-ups');
    await click('Export picture');
    const height = 4 * savedChartHeight(savedChartCaption(countedFrom, 'en').length);
    expect(height).toBeGreaterThan(1920);
    expect(runtime.pictureSize).toHaveBeenLastCalledWith({ width: 1280, height });
    expect(runtime.picture).toHaveBeenCalledWith('YWJj', expect.any(Function), 'Share chart picture');
  });
  // #14614: a long title was cut in the picture ("Asistencia a reuniones ext"), and a long name ran off its edge.
  it('names a chart in full in its picture, taller by the added lines, and ends a long name in an ellipsis', async () => {
    setPlatform('android');
    const title = 'Asistencia a reuniones extraordinarias de la campaña';
    const rows = [{ label: 'Contract ratification information session · 2026-09-08', value: 31 }, { label: 'Committee council · 2026-12-01', value: 27 }];
    const spec: SavedChart['spec'] = { ...chart.spec, measure: 'meeting_turnout', breakdown: 'meeting' };
    const longChart = { ...chart, title, spec, figures: { ...figures, monthly: false, rows } };
    runtime.list.mockResolvedValue([longChart]);
    runtime.load.mockResolvedValue(longChart);
    await render(); await click(`Share ${title}`);
    const drawn = [...host.querySelectorAll('[role=dialog] g')].map((node) => node.textContent);
    for (const line of ['Asistencia a reuniones', 'extraordinarias de la', 'campaña', 'Committee council · 2026-12-01']) expect(drawn).toContain(line);
    expect(drawn.filter((line) => /^Contract ratification .*…$/.test(line ?? ''))).toHaveLength(1);
    await click('Export picture');
    const height = 4 * (savedChartHeight(savedChartCaption(longChart.figures.countedFrom, 'en').length) + 2 * 24);
    expect(runtime.pictureSize).toHaveBeenLastCalledWith({ width: 1280, height });
  });
  // #15680: a count of characters let capitals run past the edge.
  it('counts capitals for the room they take, in a title and in a name', () => {
    expect(savedChartTitleLines('MEMBERSHIP MEETING TURNOUT')).toEqual(['MEMBERSHIP MEETING', 'TURNOUT']);
    expect(savedChartTitleLines('Attendance 2026')).toEqual(['Attendance 2026']);
    for (const line of savedChartTitleLines(`${'W'.repeat(60)} meeting`)) expect(drawnWidth(line, 20)).toBeLessThanOrEqual(296);
    const name = drawnName('WESTHAVEN COMMUNITY HOUSING NORTH', 14, ': 1043');
    expect(name).toMatch(/^WESTHAVEN COMMUNITY .*…$/);
    expect(drawnWidth(`${name}: 1043`, 14)).toBeLessThanOrEqual(296);
    expect(drawnName('Alder Falls Residential', 14, ': 131')).toBe('Alder Falls Residential');
  });
  it('sends live references to existing campaign/DM destinations and exports the revalidated SVG', async () => {
    await render(); await click('Share Recorded action sign-ups'); await click('Send to campaign space: General'); expect(runtime.share).toHaveBeenCalledWith(expect.anything(), 'member', ID, 'chapter', ID);
    await click('Send to direct message: Conversation'); expect(runtime.share).toHaveBeenLastCalledWith(expect.anything(), 'member', ID, 'message', 'dm');
    expect(host.textContent).toContain('Chart sent.');
    expect(host.textContent).not.toContain('Practice only.');
    await click('Export picture'); expect(runtime.picture).toHaveBeenCalledWith('YWJj', expect.any(Function), 'Share chart picture');
    // Ledger 827: the picture keeps the drawing's proportions, caption included.
    expect(runtime.pictureSize).toHaveBeenLastCalledWith({ width: 640, height: 960 });
    runtime.load.mockResolvedValue({ ...chart, figures: { ...figures, rows: [{ label: '2026-11', value: 30 }] } });
    await click('Export picture'); expect(host.textContent).toContain('Figures changed'); expect(runtime.picture).toHaveBeenCalledTimes(1);
    runtime.share.mockRejectedValue(new Error()); await click('Send to direct message: Conversation'); expect(host.textContent).toContain('We couldn’t confirm the chart was sent.');
  });
  it.each([
    ['en', 'Share', 'The list shows up to 30 recent destinations of each kind.'],
    ['es', 'Compartir', 'La lista muestra hasta 30 destinos recientes de cada tipo.'],
  ])('explains the share destination limit in %s', async (language, share, expected) => {
    runtime.memberLanguage = language;
    await render();
    await click(`${share} Recorded action sign-ups`);
    const dialog = host.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain(expected);
  });
  it('omits the share destination limit when the list is empty', async () => {
    runtime.destinations.mockResolvedValueOnce([]);
    await render();
    await click('Share Recorded action sign-ups');
    const dialog = host.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('No existing share destination');
    expect(dialog?.textContent).not.toContain('The list shows up to 30 recent destinations of each kind.');
  });
  it.each([
    ['en', 'Share', 'Close', 'No existing share destination is available. Open a direct conversation in Messages first.', 'Send to direct message: Conversation'],
    ['es', 'Compartir', 'Cerrar', 'No hay ningún destino disponible para compartir. Abre primero una conversación directa en Mensajes.', 'Enviar por mensaje directo: Conversation'],
  ])('explains when an organization chart has no eligible destinations in %s', async (language, share, close, emptyCopy, directLabel) => {
    runtime.memberLanguage = language;
    runtime.load.mockResolvedValue({ ...chart, scope: 'organization' } satisfies SavedChart);
    runtime.destinations.mockResolvedValueOnce([{ id: ID, title: 'General', kind: 'chapter' }]);

    await render();
    await click(`${share} Recorded action sign-ups`);
    const dialog = () => host.querySelector('[role="dialog"]');
    expect(dialog()?.textContent).toContain(emptyCopy);
    expect(dialog()?.textContent).not.toContain('General');

    await click(close);
    await click(`${share} Recorded action sign-ups`);
    expect(button(directLabel)).toBeDefined();
    expect(dialog()?.textContent).not.toContain(emptyCopy);
    expect(dialog()?.textContent).not.toContain('General');
  });
  it('omits the share destination limit when the refreshed chart is no longer shareable', async () => {
    runtime.load.mockResolvedValueOnce({ ...chart, scope: 'personal' } satisfies SavedChart);
    await render();
    await click('Share Recorded action sign-ups');
    const dialog = host.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Share Recorded action sign-ups');
    expect(dialog?.textContent).not.toContain('Send to direct message: Conversation');
    expect(dialog?.textContent).not.toContain('The list shows up to 30 recent destinations of each kind.');
  });
  it.each([
    ['en', 'Share', 'Export picture', 'This chart can’t be exported because its figures are hidden for privacy.'],
    ['es', 'Compartir', 'Exportar imagen', 'No puedes exportar este gráfico porque sus datos están ocultos por privacidad.'],
  ])('explains why a chart with withheld figures cannot be exported in %s', async (language, share, exportLabel, explanation) => {
    runtime.memberLanguage = language;
    runtime.load.mockResolvedValue({ ...chart, figures: { ...figures, rows: [], withheld: true } });
    await render();
    await click(`${share} Recorded action sign-ups`);
    const dialog = host.querySelector('[role="dialog"]');
    const notices = Array.from(dialog?.querySelectorAll('[aria-live="polite"]') ?? []).filter((node) => node.textContent === explanation);
    expect(notices.length).toBeGreaterThan(0);
    // iOS: withheld figures skip the scaled export frame, so no notice in the sheet is drawn shrunken.
    expect(dialog?.querySelector('[data-export-scaled]')).toBeNull();
    await click(exportLabel);
    expect(runtime.picture).not.toHaveBeenCalled();
  });
  it('draws a released chart picture inside the scaled iOS export frame', async () => {
    await render();
    await click('Share Recorded action sign-ups');
    const scaled = host.querySelector('[role="dialog"] [data-export-scaled]');
    expect(scaled).not.toBeNull();
    expect(scaled?.textContent).toContain('Nov 2026');
    expect(scaled?.textContent).not.toContain('2026-11');
  });
  it('renders the share sheet warnings and action results in Spanish', async () => {
    runtime.memberLanguage = 'es';
    await render();
    await click('Compartir Recorded action sign-ups');
    const dialog = host.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Compartir Recorded action sign-ups');
    expect(dialog?.textContent).toContain('El gráfico en vivo enlaza a tus datos en lugar de copiarlos.');
    expect(dialog?.textContent).toContain('Esa copia no se puede actualizar ni retirar.');
    await click('Enviar al espacio de la campaña: General');
    expect(runtime.share).toHaveBeenCalledWith(expect.anything(), 'member', ID, 'chapter', ID);
    expect(dialog?.textContent).toContain('Gráfico enviado.');
    runtime.share.mockRejectedValueOnce(new Error('Transport failure'));
    await click('Enviar por mensaje directo: Conversation');
    expect(dialog?.textContent).toContain('No pudimos confirmar el envío del gráfico.');
    runtime.load.mockResolvedValue({ ...chart, figures: { ...figures, rows: [{ label: '2026-11', value: 30 }] } });
    await click('Exportar imagen');
    expect(dialog?.textContent).toContain('Los datos cambiaron. Revisa el gráfico actualizado y vuelve a exportarlo.');
    expect(runtime.picture).not.toHaveBeenCalled();
    const { loadChart } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
    runtime.load.mockImplementationOnce(loadChart);
    runtime.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'read_pulse_chart failed' } });
    await click('Exportar imagen');
    expect(dialog?.textContent).toContain('No se pudo verificar el gráfico. Actualiza y vuelve a intentarlo.');
    expect(runtime.picture).not.toHaveBeenCalled();
    runtime.picture.mockRejectedValueOnce(new Error('Picture sharing is unavailable on this device.'));
    await click('Exportar imagen');
    expect(dialog?.textContent).toContain('Este dispositivo no permite compartir imágenes.');
    expect(runtime.picture).toHaveBeenCalledWith('YWJj', expect.any(Function), 'Compartir imagen del gráfico');
    await click('Cerrar');
    runtime.destinations.mockResolvedValue([]);
    await click('Compartir Recorded action sign-ups');
    expect(host.textContent).toContain('No hay ningún destino disponible para compartir.');
  });
  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Share', 'Export picture',
      'The picture export could not be confirmed. If you chose an app, check it before trying again.'],
    ['es', 'Compartir', 'Exportar imagen',
      'No se pudo confirmar la exportación de la imagen. Si elegiste una aplicación, revísala antes de volver a intentarlo.'],
  ])('explains an unexpected picture export error in %s', async (language, share, exportLabel, recovery) => {
    setPlatform('android');
    runtime.memberLanguage = language;
    const nativeMessage = 'Native share failed while removing the temporary picture.';
    runtime.picture.mockRejectedValueOnce(new Error(nativeMessage));
    await render();
    await click(`${share} Recorded action sign-ups`);
    await click(exportLabel);

    const dialog = host.querySelector('[role="dialog"]');
    expect(runtime.picture).toHaveBeenCalledTimes(1);
    expect.soft(dialog?.textContent).toContain(recovery);
    expect(dialog?.textContent).not.toContain(nativeMessage);
  });
  it('releases the chart buttons when a change settles while Pulse is in the background', async () => {
    let settle!: () => void;
    runtime.archive.mockImplementation(() => new Promise<void>((resolve) => { settle = resolve; }));
    await render(); await confirmArchive('Archive Recorded action sign-ups');
    const remove = () => Array.from(host.querySelectorAll('button')).find((item) => item.textContent === 'Archive Recorded action sign-ups');
    expect(remove()?.disabled).toBe(true);
    await act(async () => { for (const listener of runtime.listeners) listener('background'); });
    await act(async () => { settle(); });
    await act(async () => { for (const listener of [...runtime.listeners]) listener('active'); });
    expect(remove()?.disabled).toBe(false);
    expect(host.textContent).not.toContain('Chart archived.');
  });
  it('withdraws figures and sheets on background, rejects an old account result, and retries failures', async () => {
    await render(); await click('Share Recorded action sign-ups');
    await act(async () => { for (const listener of runtime.listeners) listener('background'); }); expect(host.textContent).not.toContain('Recorded action sign-ups'); expect(host.querySelector('[role=dialog]')).toBeNull();
    await act(async () => { for (const listener of [...runtime.listeners]) listener('active'); }); expect(host.textContent).toContain('Recorded action sign-ups');
    let resolve!: (value: SavedChart[]) => void; runtime.list.mockReturnValueOnce(new Promise<SavedChart[]>((done) => { resolve = done; }));
    await click('Close'); await click('Refresh saved charts'); runtime.app.organizationID = 'org-b'; runtime.list.mockResolvedValue([]); await render();
    await act(async () => { resolve([{ ...chart, title: 'Old account figures' }]); }); expect(host.textContent).not.toContain('Old account figures');
    runtime.list.mockRejectedValueOnce(new Error()); await click('Refresh saved charts'); expect(host.textContent).toContain('Saved charts could not load'); await click('Retry saved charts'); expect(host.textContent).toContain('Add a chart');
  });
  it('never offers Share for a person chart, handles unavailable/locked previews and server write failures', async () => {
    runtime.list.mockResolvedValue([{ ...chart, spec: NEW_CHART, figures: { ...figures, person: true } }]); await render();
    expect(host.textContent).not.toContain('Share Recorded action sign-ups'); await click('Add a chart');
    runtime.preview.mockRejectedValueOnce(new Error()); await click('Chart form: table'); expect(host.textContent).toContain('The preview didn’t load'); await click('Retry chart preview');
    runtime.save.mockRejectedValueOnce(new Error('Save refused')); await click('Save chart');
    expect(host.textContent).toContain('We couldn’t confirm that your chart was saved. Check your saved charts before trying again.');
    expect(host.textContent).not.toContain('Save refused');
    runtime.preview.mockResolvedValue({ ...figures, locked: true, rows: [] }); await click('Period: 6 months'); expect(host.textContent).toContain('Complete the quarterly survey'); await click('Close');
    runtime.list.mockResolvedValue([{ ...chart, figures: { ...figures, unavailable: true } }]); await click('Refresh saved charts'); expect(host.textContent).toContain('Figures didn’t load');
  });
  it('opens a shared marker only under the viewer scope and refreshes it after a failed read', async () => {
    await render(createElement(LiveChartMessage, { body: `[pulse-chart:${ID}]` })); expect(runtime.load).toHaveBeenCalledWith(expect.anything(), 'member', ID); expect(host.textContent).toContain('Counted from Recorded sign-ups.');
    runtime.load.mockRejectedValueOnce(new Error()); await click('Refresh live chart'); expect(host.textContent).toContain('The live chart didn’t load. Try again.');
    await click('Refresh live chart'); expect(host.textContent).toContain('Recorded action sign-ups');
    await render(createElement(LiveChartMessage, { body: 'ordinary message' })); expect(host.textContent).toBe('');
  });
  it('shows the chart source and authorization states of a live reference in Spanish', async () => {
    runtime.memberLanguage = 'es';
    let accept!: (value: SavedChart) => void;
    runtime.load.mockReturnValueOnce(new Promise<SavedChart>((resolve) => { accept = resolve; }));
    await render(createElement(LiveChartMessage, { body: `[pulse-chart:${ID}]` }));
    expect(host.textContent).toContain('Gráfico en vivo');
    expect(host.textContent).toContain('Verificando tu acceso actual…');
    await act(async () => accept(chart));
    expect(host.textContent).toContain('Recorded action sign-ups');
    expect(host.textContent).toContain('Fuente: Inscripciones registradas.');
    expect(host.textContent).not.toContain('Counted from');
    runtime.load.mockRejectedValueOnce(new Error());
    await click('Actualizar gráfico en vivo');
    expect(host.textContent).toContain('No se pudo cargar el gráfico en vivo. Inténtalo de nuevo.');
  });
  it.each<[string, number, string, string, string, string]>([
    ['connection loss', 0, '', 'TypeError: Network request failed',
      'The live chart didn’t load because the connection was interrupted. Check your connection and try again.',
      'El gráfico en vivo no se cargó porque se interrumpió la conexión. Revisa tu conexión e inténtalo de nuevo.'],
    ['an expired sign-in', 401, 'PGRST301', 'JWT expired',
      'Sign in again to open the live chart.',
      'Vuelve a iniciar sesión para abrir el gráfico en vivo.'],
    ['a verification refusal', 403, '42501', 'authentication required',
      'Verify your sign-in to open the live chart, using two-step verification if needed.',
      'Verifica tu inicio de sesión para abrir el gráfico en vivo. Usa la verificación en dos pasos si es necesario.'],
    ['a full sign-in requirement', 403, '42501', 'step-up required',
      'Sign in with your password to open the live chart.',
      'Inicia sesión con tu contraseña para abrir la gráfica en vivo.'],
    ['a chart that is unavailable or refused', 403, '42501', 'chart unavailable',
      'This live chart isn’t available.',
      'Este gráfico en vivo no está disponible.'],
    ['a gateway failure', 503, '42501', 'chart unavailable',
      'The chart service couldn’t answer. Try again.',
      'El servicio de gráficos no pudo responder. Inténtalo de nuevo.'],
  ])('explains %s in a shared chart and announces it in both languages', async (_reason, status, code, message, english, spanish) => {
    const { loadChart } = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
    runtime.load.mockImplementationOnce(loadChart);
    runtime.rpc.mockResolvedValueOnce({ data: null, error: { code, message }, status });
    const live = () => createElement(LiveChartMessage, { body: `[pulse-chart:${ID}]` });
    await render(live());
    expect(host.textContent).toContain(english);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(english);
    expect(runtime.queueAnnouncement).toHaveBeenCalledWith(english);
    expect(host.textContent).not.toContain('Recorded action sign-ups');
    runtime.memberLanguage = 'es';
    await render(live());
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(spanish);
    expect(runtime.queueAnnouncement).toHaveBeenCalledWith(spanish);
    await click('Actualizar gráfico en vivo');
    expect(host.textContent).toContain('Recorded action sign-ups');
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
  it('announces a timed-out chart read on Android and ignores the late reply', async () => {
    setPlatform('android');
    vi.useFakeTimers();
    try {
      let resolveRead!: (value: SavedChart) => void;
      runtime.load.mockReturnValueOnce(new Promise<SavedChart>((resolve) => { resolveRead = resolve; }));
      const live = () => createElement(LiveChartMessage, { body: `[pulse-chart:${ID}]` });
      await render(live());
      expect(host.textContent).toContain('Checking your current access…');
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
      expect(announced('The live chart took too long to load. Try again.')).toBe(true);
      runtime.memberLanguage = 'es';
      await render(live());
      expect(announced('El gráfico en vivo tardó demasiado en cargarse. Inténtalo de nuevo.')).toBe(true);
      await act(async () => { resolveRead({ ...chart, title: 'Late result' }); });
      expect(host.textContent).not.toContain('Late result');
      await click('Actualizar gráfico en vivo');
      expect(host.textContent).toContain('Recorded action sign-ups');
    } finally {
      vi.useRealTimers();
    }
  });
  it('renders every form, whole-breakdown suppression and personal copy in both themes', async () => {
    for (const theme of ['union-ground', 'union-ground-dark']) { runtime.appearance = theme;
      for (const form of ['bars', 'line', 'stack', 'meter', 'table'] as const) { await render(createElement(SavedChartGraphic, { title: 'Chart', form, figures })); expect(host.textContent).toContain('27'); }
      for (const change of [{ withheld: true }, { locked: true }, { unavailable: true }, { person: true }]) { await render(createElement(SavedChartGraphic, { title: 'Chart', form: 'bars', figures: { ...figures, ...change } })); expect(host.textContent).toBeTruthy(); }
    }
    runtime.list.mockResolvedValue([{ ...chart, pinned: true, home: true }]); await render(createElement(SavedPulseProvider, null, createElement(SavedChartSlot, { position: 'home' }))); expect(host.textContent).toContain('Your pinned charts'); expect(host.textContent).not.toContain('Edit Recorded');
  });
  it('narrows authorized admin issues by unit/type and resets identity-sensitive choices when measures change', async () => {
    runtime.app.authorizedRoles = ['admin']; await render(); await click('Add a chart');
    await click('Measure: Issues your role may read'); await click('Population: organization'); await click('Breakdown: unit'); await click('Unit: North'); await click('Issue type: Safety'); await click('Who may open it: organization');
    await click('Save chart'); expect(runtime.save).toHaveBeenLastCalledWith(expect.anything(), 'admin', expect.objectContaining({ scope: 'organization', spec: expect.objectContaining({ unitID: ID, caseType: 'Safety', breakdown: 'unit', level: 'local' }) }));
    await click('Add a chart'); await click('Measure: Issues your role may read'); await click('Unit: North'); await click('Unit: All units'); await click('Issue type: Safety'); await click('Issue type: all');
    await click('Measure: Meeting check-ins'); await click('Breakdown: meeting'); await click('Measure: Your action sign-ups'); await click('Save chart');
    expect(runtime.save).toHaveBeenLastCalledWith(expect.anything(), 'admin', expect.objectContaining({ scope: 'personal', spec: NEW_CHART }));
  });
  it('reports write/options/destination/export failures without success claims', async () => {
    await render();
    runtime.archive.mockRejectedValueOnce(new Error('Archive refused'));
    await confirmArchive('Archive Recorded action sign-ups');
    expect(host.textContent).not.toContain('Archive refused');
    runtime.options.mockRejectedValueOnce(new Error()); await click('Add a chart'); expect(host.textContent).toContain('choices could not load'); await click('Close');
    runtime.destinations.mockRejectedValueOnce(new Error()); await click('Share Recorded action sign-ups'); expect(host.textContent).toContain('Sharing options could not load'); await click('Close');
    runtime.destinations.mockResolvedValue([]); await click('Share Recorded action sign-ups'); expect(host.textContent).toContain('No existing share destination');
    runtime.picture.mockRejectedValueOnce(new Error('OS refused'));
    await click('Export picture');
    expect(host.textContent).toContain('The picture export could not be confirmed.');
    expect(host.textContent).not.toContain('OS refused');
  });
  it('renders empty and truncated charts without inventing values, and clears live messages in the background', async () => {
    await render(createElement(SavedChartGraphic, { title: 'Empty', form: 'line', figures: { ...figures, rows: [] } })); expect(host.textContent).toContain('No recorded figures');
    await render(createElement(SavedChartGraphic, { title: 'Long', form: 'bars', figures: { ...figures, rows: Array.from({ length: 30 }, (_, index) => ({ label: `Month ${index}`, value: 27 })) } })); expect(host.textContent).toContain('Chart shows the first 24');
    await render(createElement(LiveChartMessage, { body: `[pulse-chart:${ID}]` }));
    await act(async () => { for (const listener of runtime.listeners) listener('background'); }); expect(host.textContent).not.toContain('Recorded action sign-ups');
    await act(async () => { for (const listener of [...runtime.listeners]) listener('active'); }); expect(host.textContent).toContain('Recorded action sign-ups');
    runtime.app.mode = 'preview'; await render(); expect(host.textContent).toBe('');
    runtime.app.mode = 'authenticated'; runtime.app.sessionRestricted = true; await render(); expect(host.textContent).toBe('');
  });
  it('places built charts in the saved Pulse layout order, hides those it leaves out, and leaves Home alone (#8927)', async () => {
    const second = { ...chart, id: '22222222-2222-4222-8222-222222222222', title: 'Second chart' }, third = { ...chart, id: '33333333-3333-4333-8333-333333333333', title: 'Third chart', pinned: true, home: true };
    runtime.list.mockResolvedValue([chart, second, third]);
    let seen: SavedChart[] | null = null;
    function Probe() { seen = useSavedPulseCharts(); return null; }
    const slots = (order: string[] | null) => createElement(SavedPulseProvider, null, createElement(Probe), createElement(SavedChartSlot, { position: 'pinned', order }), createElement(SavedChartSlot, { position: 'catalogue', order }), createElement(SavedChartSlot, { position: 'home' }));
    await render(slots([second.id, third.id]));
    expect(seen!.map((item: SavedChart) => item.id)).toEqual([ID, second.id, third.id]);
    expect(host.textContent).not.toContain('Recorded action sign-ups');
    expect(host.textContent!.indexOf('Third chart')).toBeLessThan(host.textContent!.indexOf('Second chart'));
    // Home is not part of the Pulse layout: its pinned chart still shows there.
    expect(host.textContent).toContain('Your pinned charts');
    await render(slots(null));
    expect(host.textContent!.indexOf('Recorded action sign-ups')).toBeLessThan(host.textContent!.indexOf('Second chart'));
    await render(slots([second.id, ID]));
    expect(host.textContent!.indexOf('Second chart')).toBeLessThan(host.textContent!.indexOf('Recorded action sign-ups'));
    // The builder and refresh controls stay, whatever the layout holds.
    await render(slots([])); expect(host.textContent).not.toContain('Second chart'); expect(host.textContent).toContain('Add a chart'); expect(host.textContent).toContain('Refresh saved charts');
  });
  it('a chart-list read that never answers reaches the failure state and its Retry at the read deadline, then recovers (#9394)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const states: string[] = [];
      function Probe() { states.push(useSavedPulseChartsStatus()); return null; }
      await render(createElement(SavedPulseProvider, null, createElement(Probe), createElement(SavedChartRecovery), createElement(SavedChartSlot, { position: 'pinned' }), createElement(SavedChartSlot, { position: 'catalogue' })));
      expect(host.textContent).toContain('Recorded action sign-ups'); expect(states.at(-1)).toBe('known');
      runtime.list.mockReturnValueOnce(new Promise(() => {}));
      await click('Refresh saved charts'); expect(states.at(-1)).toBe('pending'); expect(host.textContent).not.toContain('Retry saved charts');
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
      expect(host.textContent).toContain('Saved charts could not load'); expect(states.at(-1)).toBe('failed');
      await click('Retry saved charts');
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(host.textContent).toContain('Recorded action sign-ups'); expect(states.at(-1)).toBe('known');
    } finally { vi.useRealTimers(); }
  });
});

const monthlyChart: SavedChart = {
  ...chart, spec: { ...chart.spec, period: '6m' },
  figures: { ...figures, monthly: true, rows: [26, 30, 0, 41, 65, 99].map((value, i) => ({
    label: ['2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03'][i]!, value,
  })) },
};

it('compares completed equal periods across New Year, keeps zeroes and never saves the chosen range', async () => {
  runtime.list.mockResolvedValue([monthlyChart]);
  await render(); await click('Compare months');
  expect(host.querySelector('[aria-label="Jan 2026: 41 (+11 vs. Nov 2025: 30)"]')).toBeTruthy();
  expect(host.querySelector('[aria-label="Feb 2026: 65 (+65 vs. Dec 2025: 0)"]')).toBeTruthy();
  await click('From month: Jan 2026');
  expect(button('Mar 2026')).toBeUndefined();
  await click('Dec 2025');
  expect(host.textContent).toContain('There aren’t enough earlier months');
  await click('Through month: Feb 2026'); await click('Dec 2025');
  expect(host.querySelector('[aria-label="Dec 2025: 0 (-30 vs. Nov 2025: 30)"]')).toBeTruthy();
  await click('From month: Dec 2025'); await click('Feb 2026');
  expect(button('Through month: Feb 2026')).toBeTruthy();
  await click('Hide comparison');
  expect(runtime.preview).not.toHaveBeenCalled();
  expect(runtime.save).not.toHaveBeenCalled();
});

// #14614: checked with TalkBack itself on an emulator (Wed Dec 23, 2026).
const spokenAt = () => runtime.screenReaderFocus.mock.calls.at(-1)?.[0].textContent;
it('takes a screen reader to the current choice when a list opens and back to its button when one is picked', async () => {
  // A frame an earlier test asked for may still be out.
  await act(async () => { await new Promise((done) => { requestAnimationFrame(done); }); });
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => { run(); return 0; });
  runtime.list.mockResolvedValue([monthlyChart]);
  await render(); await click('Compare months');
  runtime.screenReaderFocus.mockClear();
  await click('From month: Jan 2026');
  expect(spokenAt()).toBe('Jan 2026');
  await click('Dec 2025');
  expect(spokenAt()).toBe('From month: Dec 2025');
  await click('Through month: Feb 2026');
  expect(spokenAt()).toBe('Feb 2026');
  await click('Dec 2025');
  expect(spokenAt()).toBe('Through month: Dec 2025');
  await click('Compare with: Previous period');
  expect(spokenAt()).toBe('Previous period');
  const moves = runtime.screenReaderFocus.mock.calls.length;
  await click('Compare with: Previous period');
  expect(runtime.screenReaderFocus).toHaveBeenCalledTimes(moves);
  expect(runtime.screenReaderFocus.mock.calls.every(([, kind]) => kind === 'focus')).toBe(true);
  vi.unstubAllGlobals();
});
it.each<'ios' | 'android'>(['ios', 'android'])('says the chart in words and a chosen row once on %s', async (os) => {
  setPlatform(os);
  const rows = ['2026-01', '2026-02', '2026-03'].map((label, i) => ({ label, value: 40 + i }));
  await render(createElement(SavedChartGraphic, { title: 'Turnout', form: 'bars', figures: { ...figures, monthly: true, rows } }));
  const words = host.querySelector('[role="slider"]')?.getAttribute('aria-valuetext');
  expect(words).toBe('3 of 3 · Mar 2026 so far: 42. Feb 2026: 41 (+1 vs. Jan 2026: 40).');
  const chosen = os === 'android' ? 'Selected: 3 of 3 · Mar 2026: 42' : '3 of 3 · Mar 2026: 42';
  expect(host.querySelector(`[aria-label="${chosen}"]`)).toBeTruthy();
  expect(host.querySelectorAll('[aria-label^="Selected: "]')).toHaveLength(os === 'android' ? 1 : 0);
  // Android reads every text of a row that becomes selected, so it gets no such state.
  expect(host.querySelectorAll('[aria-pressed="true"]')).toHaveLength(os === 'android' ? 0 : 1);
  // A swipe on the chart: VoiceOver reads the new value itself, TalkBack has to be told.
  runtime.queueAnnouncement.mockClear();
  await act(async () => { host.querySelector('[role="slider"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
  expect(host.querySelector('[role="slider"]')?.getAttribute('aria-valuetext')).toContain('2 of 3 · Feb 2026: 41');
  if (os === 'android') expect(runtime.queueAnnouncement).toHaveBeenLastCalledWith(expect.stringContaining('2 of 3 · Feb 2026: 41'));
  else expect(runtime.queueAnnouncement).not.toHaveBeenCalled();
  await render(createElement(SavedChartGraphic, { title: 'Turnout', form: 'bars', figures: { ...figures, monthly: true, rows: rows.slice(0, 1) } }));
  expect(host.querySelector('[aria-label="Jan 2026: 40"]')).toBeTruthy();
});
it('repeats the total under the drawing at large text only, and always says it', async () => {
  const rows = ['2026-01', '2026-02', '2026-03'].map((label, i) => ({ label, value: 40 + i }));
  const total = '123 recorded entries · 3 categories';
  const show = (scale: number) => render(createElement(TextScaleContext.Provider, { value: scale },
    createElement(SavedChartGraphic, { title: 'Turnout', form: 'bars', embedded: true, figures: { ...figures, monthly: true, rows } })));
  const drawnTimes = () => host.textContent!.split(total).length - 1;
  await show(1); expect(drawnTimes()).toBe(1);
  expect(host.querySelector('[role="slider"]')?.getAttribute('aria-label')).toContain(`Turnout. ${total}. Each count covers`);
  await show(2); expect(drawnTimes()).toBe(2);
});
it('names a chart card in words: how it is broken down, for whom, and who may open it', async () => {
  runtime.list.mockResolvedValue([monthlyChart]);
  await render();
  expect(host.textContent).toMatch(/\d+ months · by month · (Campaign|Local) · for the campaign/);
});

it('fetches another permitted measure only on request and keeps the population, unit and aligned months', async () => {
  const spec = { ...monthlyChart.spec, level: 'local' as const, unitID: ID };
  runtime.list.mockResolvedValue([{ ...monthlyChart, spec }]);
  runtime.preview.mockResolvedValue({ ...monthlyChart.figures,
    rows: monthlyChart.figures.rows.map(row => ({ ...row, value: 123 })) });
  await render(); await click('Compare months'); await click('Compare with: Previous period');
  expect(button('Your action sign-ups')).toBeUndefined();
  expect(runtime.preview).not.toHaveBeenCalled();
  await click('Meeting check-ins');
  expect(runtime.preview).toHaveBeenCalledWith(expect.anything(), 'member', { ...spec, measure: 'meeting_turnout', form: 'bars' });
  expect(host.querySelector('[aria-label="Jan 2026 · Local action sign-ups: 41 · Meeting check-ins: 123"]')).toBeTruthy();
  expect(host.textContent).toContain('Each measure has its own scale');
  await click('Through month: Feb 2026'); await click('Jan 2026');
  expect(host.textContent).toContain('123');
  expect(runtime.preview).toHaveBeenCalledTimes(1);
  await click('Refresh saved charts');
  expect(host.textContent).not.toContain('123');
  expect(button('Hide comparison')).toBeUndefined();
});

it('refuses incomplete, hidden and shifted secondary data even outside the selected range', async () => {
  const series = monthlyChart.figures.rows.map(row => ({ ...row, value: 987 }));
  runtime.list.mockResolvedValue([monthlyChart]);
  await render(); await click('Compare months');
  for (const result of [{ withheld: true }, { locked: true }, { person: true },
    { rows: series.slice(1) }, { rows: [{ ...series[0], hidden: true }, ...series.slice(1)] },
    { rows: [...series.slice(0, -1), { label: '2026-04', value: 987 }] }]) {
    runtime.preview.mockResolvedValue({ ...monthlyChart.figures, rows: series, ...result });
    await click('Compare with: Previous period'); await click('Meeting check-ins');
    expect(host.textContent).not.toContain('987');
    expect(host.textContent).toMatch(/months don’t line up|privacy limits/);
    await click('Compare with: Meeting check-ins'); await click('Previous period');
  }
});

it('retries a failed measure and ignores a response after switching back', async () => {
  let finish!: () => void;
  runtime.list.mockResolvedValue([monthlyChart]);
  runtime.preview.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ ...monthlyChart.figures, rows: monthlyChart.figures.rows.map(row => ({ ...row, value: 987 })) });
  }));
  await render(); await click('Compare months'); await click('Compare with: Previous period');
  await click('Meeting check-ins'); await click('Retry comparison');
  await click('Compare with: Meeting check-ins'); await click('Previous period');
  await act(async () => finish());
  expect(host.textContent).toContain('Both periods use the same scale.');
  expect(host.textContent).not.toContain('987');
});

it('clears the worker’s active selection when Meetings hides the matching chart', async () => {
  runtime.list.mockResolvedValue([workplaces, other]);
  await render(createElement(SavedPulseProvider, null, createElement(MemberPulseScreen)));
  await click('2 of 2 · South: 51');
  expect(host.textContent).toContain('Matching charts: South');
  await click('Meetings');
  expect(button('Clear filter')).toBeUndefined();
  await click('All');
  expect(host.textContent).not.toContain('Matching charts: South');
});

it('compares a personal preview locally and never offers a second measure or sends a comparison to Save', async () => {
  runtime.preview.mockResolvedValue({ ...monthlyChart.figures, person: true });
  await render(); await click('Add a chart'); await click('Compare months');
  expect(host.textContent).toContain('Both periods use the same scale.');
  expect(host.textContent).not.toContain('Compare with:');
  await click('Save chart');
  expect(runtime.preview).toHaveBeenCalledTimes(1);
  expect(runtime.save).toHaveBeenCalledWith(expect.anything(), 'member', expect.objectContaining({ spec: NEW_CHART }));
});

it('withholds comparison controls on non-monthly, protected and discontinuous series', async () => {
  const { rows } = monthlyChart.figures;
  const blocked = [{ withheld: true }, { locked: true }, { unavailable: true },
    { rows: rows.slice(1, 3) }, { rows: [rows[0]!, ...rows.slice(2)] },
    { rows: [...rows.slice(0, -1), { ...rows.at(-1)!, value: 2 }] }];
  runtime.list.mockResolvedValue([...blocked.map((item, i) => ({
    ...monthlyChart, id: String(i), figures: { ...monthlyChart.figures, ...item },
  })), { ...monthlyChart, spec: { ...monthlyChart.spec, breakdown: 'unit' } }]);
  await render();
  expect(button('Compare months')).toBeUndefined();
});

it('can clear from a section with only unrelated charts and distinguishes a label without partners', async () => {
  const pinned = { ...workplaces, title: 'Attendance' };
  const neighbor = { ...other, title: 'Attendance by unit', pinned: true, figures: { ...figures,
    rows: [units[0], { label: 'East', value: 38 }] } };
  const unrelated = { ...monthlyChart, id: 'third' };
  runtime.list.mockResolvedValue([pinned, neighbor, unrelated]);
  await render(); await click('2 of 2 · South: 51');
  expect(host.textContent).toContain('Selected: South');
  const resets = [...host.querySelectorAll('button')].filter(node => node.textContent === 'Clear filter');
  expect(resets).toHaveLength(2);
  await act(async () => resets[1]!.click());
  expect(button('Clear filter')).toBeUndefined();
});

it.each([
  ['en', 'Share', 'Export picture', 'An export needs at least 25 people in each nonzero group.'],
  ['es', 'Compartir', 'Exportar imagen', 'Para exportar, cada grupo con datos distintos de cero debe tener al menos 25 personas.'],
])('explains the stricter export minimum for visible counts in %s', async (language, share, action, reason) => {
  runtime.memberLanguage = language;
  runtime.load.mockResolvedValue({ ...chart, figures: { ...figures, floor: 10, rows: [{ label: 'North', value: 24 }] } });
  await render(); await click(`${share} Recorded action sign-ups`);
  const dialog = host.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain('24');
  expect(dialog?.querySelector('[aria-live="polite"]')?.textContent).toContain(reason);
  expect(button(action)?.disabled).toBe(true);
});

it('keeps the reviewed snapshot time when a later export verifies unchanged counts', async () => {
  try {
    vi.setSystemTime(new Date('2026-11-08T12:00:00Z'));
    await render(); await click('Share Recorded action sign-ups');
    const reviewed = 'Snapshot: Nov 8, 2026, 7:00 AM EST';
    expect(host.querySelector('[data-viewbox="0 0 1920 1080"]')?.textContent).toContain(reviewed);
    vi.setSystemTime(new Date('2026-11-10T12:00:00Z'));
    await click('Export printable PDF');
    const file = new TextDecoder('latin1').decode(runtime.pdf.mock.calls[0]![0]);
    // This edition's longer workspace name wraps the line, so the page is read without its line ends.
    expect(file.replace(/\) Tj ET\nBT \S+ \d+ Tf \d+ \d+ Td \(/g, ' ')).toContain(reviewed);
    expect(file).not.toContain('Nov 10');
  } finally {
    vi.useRealTimers();
  }
});

it('labels the slide and PDF when the snapshot time cannot be formatted', async () => {
  try {
    stamp.unavailable = true;
    await render(); await click('Share Recorded action sign-ups');
    expect(host.querySelector('[data-viewbox="0 0 1920 1080"]')?.textContent).toContain('Snapshot time unavailable');
    await click('Export printable PDF');
    expect(new TextDecoder('latin1').decode(runtime.pdf.mock.calls[0]![0])).toContain('Snapshot time unavailable');
  } finally {
    stamp.unavailable = false;
  }
});

it('exports the full authorized table across pages and sends no truncated slide', async () => {
  const rows = Array.from({ length: 74 }, (_, i) => ({ label: 'Assembly ' + i, value: i === 0 ? 0 : 12000 + i }));
  const report = { ...chart, spec: { ...chart.spec, breakdown: 'meeting' }, figures: { ...figures, rows } };
  runtime.load.mockResolvedValue(report);
  await render(); await click('Share Recorded action sign-ups');
  expect(button('Export slide (PNG)')).toBeUndefined();
  expect(host.textContent).toContain('The full chart won’t fit');
  await click('Export printable PDF');
  expect(runtime.load).toHaveBeenLastCalledWith(expect.anything(), 'member', ID, true);
  expect(runtime.pdf).toHaveBeenCalledWith(expect.any(Uint8Array), expect.any(Function), 'Share printable chart');
  const bytes: Uint8Array = runtime.pdf.mock.calls[0]![0];
  const file = new TextDecoder('latin1').decode(bytes);
  expect(file).toMatch(/^%PDF-/);
  expect(file).toContain('Page 2/');
  expect(file).toContain('Assembly 73');
  expect(file).toContain('Counted from: Recorded sign-ups.');
  expect([...file.matchAll(/\((\d+)\) Tj/g)].map(match => Number(match[1]))).toEqual(rows.map(row => row.value));
  expect(runtime.picture).not.toHaveBeenCalled();
});

it('keeps the Spanish slide and PDF aligned, including zeroes and the in-progress month', async () => {
  runtime.memberLanguage = 'es';
  runtime.load.mockResolvedValue(monthlyChart);
  await render(); await click('Compartir Recorded action sign-ups');
  const slide = host.querySelector('[data-viewbox="0 0 1920 1080"]');
  expect(slide?.textContent).toContain('mar 2026 hasta ahora');
  expect([...slide!.querySelectorAll('g')].map(node => node.textContent)).toContain('0');
  await click('Exportar diapositiva (PNG)');
  expect(runtime.pictureSize).toHaveBeenCalledWith({ width: 640, height: 360 });
  expect(runtime.picture).toHaveBeenCalledWith('YWJj', expect.any(Function), 'Compartir diapositiva del gráfico');
  await click('Exportar PDF para imprimir');
  expect(runtime.load).toHaveBeenCalledTimes(3);
  const bytes: Uint8Array = runtime.pdf.mock.calls[0]![0];
  const file = new TextDecoder('latin1').decode(bytes);
  expect(file).toContain('mar 2026 hasta ahora');
  expect(file).toContain('Periodo o grupo');
  expect(file).toContain('Datos del ');
  expect(file).toContain('Cantidad');
  expect(file).toContain('Fuente:');
  expect(file).not.toContain('undefined');
});

it.each(['Export printable PDF', 'Export slide (PNG)'])('cancels %s when closed during the fresh authorization check', async (label) => {
  await render(); await click('Share Recorded action sign-ups');
  let finish!: () => void;
  runtime.load.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(chart); }));
  await click(label); await click('Close');
  await act(async () => finish());
  expect(runtime.pdf).not.toHaveBeenCalled();
  expect(runtime.picture).not.toHaveBeenCalled();
});

it('requires review after a change and refuses a subsequent withdrawal, even for the reviewed version', async () => {
  await render(); await click('Share Recorded action sign-ups');
  const next = { ...chart, figures: { ...figures, rows: [{ label: '2026-11', value: 72 }] } };
  runtime.load.mockResolvedValueOnce(next);
  await click('Export printable PDF');
  expect(host.textContent).toContain('Figures changed');
  expect(runtime.pdf).not.toHaveBeenCalled();
  runtime.load.mockResolvedValueOnce({ ...next, owned: false });
  await click('Export printable PDF');
  expect(runtime.pdf).not.toHaveBeenCalled();
  expect(button('Retry sharing options')).toBeTruthy();
  expect(button('Export printable PDF')).toBeUndefined();
});

it.each([{ withheld: true }, { rows: [] }, { person: true },
  { floor: 10, rows: [{ label: '2026-11', value: 24 }] },
  { rows: [{ label: '2026-11', value: 0, hidden: true }] }])('excludes unreleased figures from files: %j', async (partial) => {
  runtime.load.mockResolvedValue({ ...chart, figures: { ...figures, ...partial } });
  await render(); await click('Share Recorded action sign-ups');
  expect(button('Export printable PDF')).toBeUndefined();
  expect(button('Export slide (PNG)')).toBeUndefined();
  expect(button('Export picture')?.disabled).toBe(true);
});

// #16622: list_pulse_charts catches a refused read and returns the owner's
// saved metadata. The list succeeds, even though options and layout omit it.
describe.each<'en' | 'es'>(['en', 'es'])('campaign VP saved chart refusal in %s', (language) => {
  const es = language === 'es';
  const edit = es ? 'Editar' : 'Edit';
  const archive = es ? 'Archivar' : 'Archive';
  const customize = es ? 'Personaliza tu Pulso' : 'Customize your Pulse';
  const cases = {
    id: '22222222-2222-4222-8222-222222222222', title: 'Issue filings', scope: 'chapter',
    spec: { ...NEW_CHART, measure: 'visible_cases', level: 'chapter' }, pinned: true, home: true, owned: true,
  };
  const released = { privacyFloor: 25, countedFrom: figures.countedFrom, withheld: false, rows: [{ label: '2026-11', value: 0 }] };
  const zero = { ...chart, pinned: true, home: true, figures: released };
  const withheld = { ...zero, id: '33333333-3333-4333-8333-333333333333', title: 'Small groups',
    figures: { ...released, withheld: true, rows: [] } };
  const eligible = { ...cases, figures: { ...released, countedFrom: 'Recorded issues.', rows: [{ label: '2026-11', value: 873 }] } };
  const refused = { ...cases, unavailable: true };
  const home = () => host.querySelector('[data-home]')!;
  const changeState = (state: string) => act(async () => { for (const listener of [...runtime.listeners]) listener(state); });

  async function foregroundRefusal() {
    runtime.app.authorizedRoles = ['vp'];
    runtime.memberLanguage = language;
    runtime.leadership.mockResolvedValue(leadershipPulse('vp', {}));
    const service = await vi.importActual<typeof SavedPulseChartService>('../services/savedPulseCharts');
    runtime.list.mockImplementation(service.listCharts);
    runtime.options.mockImplementation(service.chartOptions);
    runtime.archive.mockImplementation(service.archiveChart);
    runtime.preview.mockImplementation(service.previewChart);
    runtime.save.mockImplementation(service.saveChart);
    let allowed = true, archived = false;
    const others = [zero, withheld];
    const allowedList = [eligible, ...others];
    const ok = (data: unknown) => ({ data, error: null });
    runtime.layout.mockImplementation(async () => {
      const options = (allowed ? allowedList : others).map(row => `saved:${row.id}`);
      return ok({ customized: true, options, entries: options.map(key => ({ key, pinned: false })) });
    });
    runtime.rpc.mockImplementation(async (name, args) => {
      if (name === 'archive_pulse_chart' && args.p_id === cases.id) { archived = true; return ok(null); }
      if (args.p_hat !== 'vp') throw new Error('Expected VP');
      if (name === 'list_pulse_charts') return ok(allowed ? allowedList : archived ? others : [refused, ...others]);
      if (name === 'pulse_chart_options') return ok({ levels: ['chapter'], units: [],
        measures: ['my_actions', 'published_actions', 'meeting_turnout', ...(allowed ? ['visible_cases'] : [])] });
      if (name === 'preview_pulse_chart') return (args.p_spec as SavedChart['spec']).measure === 'published_actions'
        ? ok(released) : { data: null, error: { code: '42501', message: 'chart unavailable' }, status: 403 };
      if (name === 'save_pulse_chart') return ok(args.p_id);
      throw new Error(name);
    });
    await render(createElement(SavedPulseProvider, null,
      createElement(LeadershipPulseScreen, { hat: 'vp' }),
      createElement('div', { 'data-home': '' }, createElement(SavedChartSlot, { position: 'home' }))));
    expect(home().textContent).toContain(cases.title);
    expect(home().textContent).toContain('873');
    expect(button(`${edit} ${cases.title}`)?.disabled).toBe(false);
    await click(customize);
    expect(host.querySelector('[role=dialog]')?.textContent).toContain(cases.title);
    await click('Native modal dismiss');

    let finish!: () => void;
    runtime.rpc.mockImplementationOnce(name => new Promise<{ data: unknown; error: null }>(resolve => {
      expect(name).toBe('list_pulse_charts');
      finish = () => resolve(ok(allowedList));
    }));
    await click(es ? 'Actualizar gráficos guardados' : 'Refresh saved charts');
    expect(finish).toBeTypeOf('function');
    await changeState('background');
    expect(host.textContent).not.toContain('873');
    allowed = false;
    runtime.layout.mockClear();
    await changeState('active');
    expect(runtime.layout).toHaveBeenCalledWith('get_pulse_layout', { p_chapter_id: 'chapter-a', p_hat: 'vp' });
    expect(runtime.rpc).toHaveBeenLastCalledWith('pulse_chart_options', { p_hat: 'vp' });
    const beforeLate = controls();
    expect(button(`${edit} ${zero.title}`)?.disabled).toBe(false);
    expect(button(`${archive} ${cases.title}`)?.disabled).toBe(false);
    expect(host.textContent).not.toContain('873');
    const requests = runtime.rpc.mock.calls.length;
    await act(async () => finish());
    expect(runtime.rpc).toHaveBeenCalledTimes(requests);
    expect(host.textContent).not.toContain('873');
    expect(host.querySelector('[aria-label*="873"], [aria-valuetext*="873"]')).toBeNull();
    expect(controls()).toEqual(beforeLate);
  }

  function controls() {
    return {
      onHome: home().textContent?.includes(cases.title),
      changeHome: Boolean(button(es ? `Quitar ${cases.title} de Inicio` : `Remove ${cases.title} from Home`)),
      edit: Boolean(button(`${edit} ${cases.title}`)),
    };
  }

  it('keeps Archive, zero and withheld after the late list and drops the refused chart from Customize', async () => {
    await foregroundRefusal();
    expect(home().textContent).toContain(zero.title);
    expect(home().querySelector('[aria-label^="Recorded action sign-ups."]')?.getAttribute('aria-label')).toContain(': 0');
    expect(home().textContent).toContain(withheld.title);
    expect(home().textContent).toContain(es ? 'Datos reservados: al menos un grupo tiene menos de 25 personas.' : 'Withheld: at least one group has fewer than 25 people.');
    expect(button(`${edit} ${zero.title}`)?.disabled).toBe(false);
    await click(customize);
    const sheet = host.querySelector('[role=dialog]');
    expect(sheet?.textContent).toContain(zero.title);
    expect(sheet?.textContent).not.toContain(cases.title);
    await click('Native modal dismiss');
    await confirmArchive(`${archive} ${cases.title}`);
    expect(runtime.rpc).toHaveBeenCalledWith('archive_pulse_chart', { p_id: cases.id });
    expect(host.textContent).not.toContain(cases.title);
    expect(home().textContent).toContain(zero.title);
  });

  it('blocks an open edit when the original chart is refused on return', async () => {
    runtime.memberLanguage = language;
    runtime.list.mockResolvedValue([savedChart(eligible)]);
    await render();
    await click(`${edit} ${cases.title}`);
    await click(es ? 'Medida: Inscripciones a acciones de la campaña' : 'Measure: Campaign action sign-ups');
    const save = es ? 'Guardar gráfico' : 'Save chart';
    expect(button(save)?.disabled).toBe(false);
    await changeState('background');
    runtime.list.mockResolvedValue([savedChart(refused)]);
    await changeState('active');
    expect(button(save)).toBeUndefined();
    expect(host.querySelector('[role=dialog]')?.textContent).toContain(es
      ? 'Este gráfico ya no está disponible en tu espacio de trabajo actual.'
      : 'This chart is no longer available in your current workspace.');
    await click(es ? 'Cerrar' : 'Close');
    expect(runtime.save).not.toHaveBeenCalled();
  });

  it('withdraws the refused chart and its Home control while keeping the other chart on Home', async () => {
    await foregroundRefusal();
    expect(home().textContent).toContain(zero.title);
    expect(controls()).toMatchObject({ onHome: false, changeHome: false });
  });

  it('does not offer Edit or allow substituting another measure on the refused ID', async () => {
    await foregroundRefusal();
    const label = `${edit} ${cases.title}`;
    const offered = button(label);
    if (offered && !offered.disabled) {
      await click(label);
      await click(es ? 'Medida: Inscripciones a acciones de la campaña' : 'Measure: Campaign action sign-ups');
      await click(es ? 'Guardar gráfico' : 'Save chart');
    }
    const saves = runtime.rpc.mock.calls.filter(([name]) => name === 'save_pulse_chart');
    expect({ edit: Boolean(offered), saves }).toEqual({ edit: false, saves: [] });
  });
});

// #15725: a chart of meeting check-ins leaves a month out while one of its
// meetings waits for its week to be stored. The website reads the same rule.
describe('a chart that leaves out a month', () => {
  const MONTHS = ['2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01'];
  const answer = (left: string[], extra: object = { finishedWeeks: true }) => ({ privacyFloor: 25, withheld: false,
    countedFrom: 'Recorded check-ins at non-cancelled campaign meetings that have started. RSVPs and unrecorded attendance are excluded.',
    rows: MONTHS.map((label, i) => ({ label, value: label === '2027-01' ? 0 : 60 + i })).filter(({ label }) => !left.includes(label)), ...extra });
  const spec: SavedChart['spec'] = { ...NEW_CHART, measure: 'meeting_turnout', period: '12m' };
  const saved = (left: string[], extra?: object) => savedChart({ id: ID, title: 'Turnout', scope: 'chapter', owned: true, spec, goal: 65,
    notes: [{ month: '2026-11', text: 'Bargaining update', shared: true, revision: 2 }], figures: answer(left, extra) });
  const on = (iso: string) => vi.spyOn(Date, 'now').mockReturnValue(Date.parse(iso));
  const FRIDAY = '2027-01-01T15:00:00Z', LATER = '2027-01-13T15:00:00Z';
  afterEach(() => { vi.restoreAllMocks(); });

  it.each<'en' | 'es'>(['en', 'es'])('keeps the goal and notes and says December is left out for now, in %s', async (language) => {
    on(FRIDAY); runtime.memberLanguage = language;
    runtime.list.mockResolvedValue([saved(['2026-12'])]);
    await render();
    expect(host.textContent).toContain(language === 'es'
      ? 'dic 2026 no aparece por ahora porque su recuento semanal aún no ha terminado.'
      : 'Dec 2026 is left out for now because its weekly count is not done yet.');
    expect(host.textContent).toContain(language === 'es' ? 'ene 2027 hasta ahora: 0' : 'Jan 2027 so far: 0');
    expect(host.textContent).toContain(language === 'es' ? 'Meta mensual: 65' : 'Monthly goal: 65');
    await click(language === 'es' ? 'Valor anterior en Turnout' : 'Previous value in Turnout');
    expect(host.textContent).toContain('Bargaining update');
    expect(host.textContent).toContain(language === 'es' ? '10 de 11 · nov 2026: 69' : '10 of 11 · Nov 2026: 69');
  });

  it.each<['en' | 'es', string]>([['en', '2026-12'], ['es', '2026-12'], ['en', '2026-11']])('holds the measure for a note, in %s, when December is left out and the note is on %s', async (language, month) => {
    on(FRIDAY); runtime.memberLanguage = language;
    const es = language === 'es';
    runtime.list.mockResolvedValue([savedChart({ id: ID, title: 'Turnout', scope: 'chapter', owned: true, spec,
      notes: [{ month, text: 'Bargaining update', shared: true, revision: 2 }], figures: answer(['2026-12']) })]);
    await render();
    await click(es ? 'Editar Turnout' : 'Edit Turnout');
    await click(es ? 'Medida: Inscripciones a acciones de la campaña' : 'Measure: Campaign action sign-ups');
    await click(es ? 'Guardar gráfico' : 'Save chart');
    expect(runtime.save).not.toHaveBeenCalled();
    // The note itself shows only once its month is back.
    if (month === '2026-12') expect(host.textContent).not.toContain('Bargaining update');
    expect(button(es ? 'Guardar gráfico' : 'Save chart')?.getAttribute('data-disabled-reason')).toBe(es ? 'Conserva la misma medida, los filtros y el público para las notas y metas, o crea otro gráfico.' : 'Keep the same measure, filters and audience for notes and goals, or create a separate chart.');
  });

  it('does not call a finished last month “so far”, on the card, in a comparison or in a printed table', async () => {
    on(LATER);
    const later = saved(['2027-01']);
    runtime.list.mockResolvedValue([later]);
    await render();
    expect(host.textContent).toContain('11 of 11 · Dec 2026: 70');
    expect(host.textContent).not.toContain('so far');
    expect(host.textContent).toContain('Jan 2027 is left out for now because its weekly count is not done yet.');
    await click('Compare months');
    expect(button('Through month: Dec 2026')).toBeTruthy();
    expect(chartReport(later, 'en', 'Tamarack', 'Campaign', 'now')?.rows.at(-1)).toEqual({ label: 'Dec 2026', value: 70 });
    expect(chartReport(saved(['2026-12']), 'en', 'Tamarack', 'Campaign', 'now')?.rows.at(-1)).toEqual({ label: 'Jan 2027 so far', value: 0 });
  });

  it('compares the months both measures have and names the one still to come', async () => {
    on(FRIDAY);
    const actions: SavedChart['spec'] = { ...spec, measure: 'published_actions' };
    runtime.list.mockResolvedValue([savedChart({ id: ID, title: 'Actions', scope: 'chapter', owned: true, spec: actions, figures: answer([], {}) })]);
    runtime.preview.mockResolvedValue(chartFigures(answer(['2026-12']), spec));
    await render(); await click('Compare months'); await click('Compare with: Previous period'); await click('Meeting check-ins');
    expect(host.textContent).toContain('Meeting check-ins: Dec 2026 is left out for now because its weekly count is not done yet.');
    expect(host.querySelector('[aria-label="Nov 2026 · Campaign action sign-ups: 69 · Meeting check-ins: 69"]')).toBeTruthy();
    expect(host.textContent).not.toContain('don’t line up');
  });

  it('offers no comparison of a single finished month and keeps the goal', async () => {
    on(FRIDAY);
    const left = MONTHS.slice(0, 9).concat('2026-12');
    runtime.list.mockResolvedValue([savedChart({ id: ID, title: 'Turnout', scope: 'chapter', owned: true, spec: { ...spec, period: '3m' }, goal: 65, notes: [], figures: answer(left) })]);
    await render();
    expect(button('Compare months')).toBeUndefined();
    expect(host.textContent).toContain('Monthly goal: 65');
    expect(host.textContent).toContain('Dec 2026 is left out for now');
  });

  it('changes nothing with a server that leaves no month out', async () => {
    on(FRIDAY);
    const before = saved([], {});
    runtime.list.mockResolvedValue([before]);
    await render();
    expect(host.textContent).toContain('Jan 2027 so far: 0');
    expect(host.textContent).not.toContain('left out for now');
  });

  // The turn of the month in both directions, and the hours before the weekly count.
  it.each([
    ['2027-01-01T04:00:00Z', ['2027-01'], '11 of 11 · Dec 2026: 70', ['Jan 2027']],
    ['2027-01-04T08:00:00Z', ['2026-12', '2027-01'], '10 of 10 · Nov 2026: 69', ['Dec 2026', 'Jan 2027']],
    ['2031-05-01T15:00:00Z', ['2027-01'], '11 of 11 · Dec 2026: 70', ['Jan 2027']],
  ])('says the same at any hour and never names a day: %s', async (iso, left, text, names) => {
    on(iso);
    runtime.list.mockResolvedValue([saved(left)]);
    await render();
    expect(host.textContent).toContain(text);
    expect(host.textContent).not.toContain('so far');
    expect(host.textContent).toContain(names.map((month) => `${month} is left out for now because its weekly count is not done yet.`).join(' '));
    expect(host.textContent).not.toMatch(/Monday|Jan \d{1,2},/);
  });

  // 20261221067308: sign-ups to a chapter's actions count once their month has ended.
  // Every month such a chart shows is finished, and the running one is always left out.
  describe('of action sign-ups, which leaves out the running month', () => {
    const actions: SavedChart['spec'] = { ...spec, measure: 'published_actions' };
    const counted = { finishedMonths: true, countedFrom: 'Recorded sign-ups to published collective actions for this campaign. Private drafts, cancelled actions and product analytics are excluded.' };
    const signUps = (period: SavedChart['spec']['period'] = '12m', left = ['2027-01']) => savedChart({ id: ID, title: 'Actions', scope: 'chapter', owned: true, spec: { ...actions, period }, goal: 65,
      notes: [{ month: '2026-11', text: 'Bargaining update', shared: true, revision: 2 }], figures: answer(left, counted) });
    const OPEN = { en: 'Jan 2027 is left out for now because the month has not ended yet.', es: 'ene 2027 no aparece por ahora porque el mes aún no ha terminado.' };
    const WEEKS = { en: 'Dec 2026 is left out for now because its weekly count is not done yet.', es: 'dic 2026 no aparece por ahora porque su recuento semanal aún no ha terminado.' };

    it.each<'en' | 'es'>(['en', 'es'])('takes December for the newest finished month and says why January is left out, in %s', async (language) => {
      on(FRIDAY); runtime.memberLanguage = language;
      runtime.list.mockResolvedValue([signUps()]);
      await render();
      expect(host.textContent).toContain(language === 'es' ? '11 de 11 · dic 2026: 70' : '11 of 11 · Dec 2026: 70');
      expect(host.textContent).toContain(OPEN[language]);
      expect(host.textContent).not.toMatch(/so far|hasta ahora|weekly count|recuento semanal/);
      expect(host.textContent).toContain(language === 'es' ? 'Meta mensual: 65' : 'Monthly goal: 65');
      await click(language === 'es' ? 'Comparar meses' : 'Compare months');
      expect(button(language === 'es' ? 'Mes final: dic 2026' : 'Through month: Dec 2026')).toBeTruthy();
      expect(chartReport(signUps(), language, 'Tamarack', 'Campaign', 'now')?.rows.at(-1)).toEqual({ label: language === 'es' ? 'dic 2026' : 'Dec 2026', value: 70 });
    });

    it.each<['en' | 'es', 'first' | 'second']>([['en', 'first'], ['en', 'second'], ['es', 'first'], ['es', 'second']])('names both reasons when compared with meetings, in %s with the sign-ups %s', async (language, place) => {
      on(FRIDAY); runtime.memberLanguage = language;
      runtime.list.mockResolvedValue([place === 'first' ? signUps() : saved(['2026-12'])]);
      runtime.preview.mockResolvedValue(place === 'first' ? chartFigures(answer(['2026-12']), spec) : chartFigures(answer(['2027-01'], counted), actions));
      await render();
      const names = language === 'es' ? ['Inscripciones a acciones de la campaña', 'Registros de asistencia a reuniones'] : ['Campaign action sign-ups', 'Meeting check-ins'];
      const other = place === 'first' ? names[1]! : names[0]!;
      await click(language === 'es' ? 'Comparar meses' : 'Compare months');
      await click(language === 'es' ? 'Comparar con: Periodo anterior' : 'Compare with: Previous period'); await click(other);
      expect(host.textContent).toContain(`${other}: ${place === 'first' ? WEEKS[language] : OPEN[language]}`);
      expect(host.textContent).toContain(OPEN[language]); expect(host.textContent).toContain(WEEKS[language]);
      expect(host.textContent).not.toMatch(/don’t line up|no coinciden/);
    });

    it.each<['3m' | '6m']>([['3m'], ['6m']])('counts every month of a %s chart as finished', (period) => {
      const left = MONTHS.slice(0, period === '3m' ? 9 : 6).concat('2027-01');
      expect(chartMonths(signUps(period, left).figures)).toEqual({ certain: true, current: '2027-01', finished: period === '3m' ? 2 : 5, missing: [{ label: '2027-01', running: true }] });
    });
  });

  it('claims nothing about the last month when the rows do not fit their period', async () => {
    const odd = savedChart({ id: ID, title: 'Turnout', scope: 'chapter', owned: true, spec: { ...spec, period: '3m' }, notes: [], figures: answer([]) });
    runtime.list.mockResolvedValue([odd]);
    await render();
    expect(host.textContent).toContain('12 of 12 · Jan 2027: 0');
    expect(host.textContent).toContain('The newest month may still be missing because its weekly count is not done yet.');
    expect(host.textContent).not.toContain('so far');
    expect(button('Compare months')).toBeUndefined();
    expect(chartReport(odd, 'en', 'Tamarack', 'Campaign', 'now')?.rows.at(-1)).toEqual({ label: 'Jan 2027', value: 0 });
  });
});
