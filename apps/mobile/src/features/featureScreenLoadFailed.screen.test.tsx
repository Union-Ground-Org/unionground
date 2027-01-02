// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal } from '../testing/keyboardRevealStandIn';
import { nativeUiText } from '../lib/nativeUiCopy';
import palette from '../theme/palette.json';
import { liveBallotSearchRowsFrom, liveSearchRowsFrom, type LiveSearchIndex } from '../services/memberSearch';

// BUG-UG-LOADING-NEVER-ENDS-AND-NO-RETRY-20261122 (#9459, M1-19):
// every screen opened through /feature/<key> used to say "<Title> is loading"
// for as long as it stayed open when the member workspace failed to load,
// although AppProvider had recorded the failure. The real FeatureScreen runs
// on the shared stand-in (its unrelated features are replaced, as in
// caseRowOpens.screen.test.tsx) and the recovery controls are driven.
const port = vi.hoisted(() => ({
  push: vi.fn(), chapterCases: vi.fn(), activeCases: vi.fn(), deadlines: vi.fn(), caseload: vi.fn(), context: vi.fn(),
  app: {} as Record<string, unknown>,
  searchIndex: vi.fn<() => Promise<LiveSearchIndex>>(),
  clock: vi.fn<() => Promise<{ data: unknown; error: null }>>(),
  buttons: new Map<string, { onPress: () => void; disabled?: boolean; busy?: boolean; variant?: string }>(),
  focused: true,
  headings: new Map<string, number | undefined>(),
  screens: [] as { onRefresh?: () => void; refreshing?: boolean }[],
}));
// LiveLivedInScreens' task cards open the shared BottomSheet (#13178), whose
// safe-area and gesture imports need the native runtime; it is proven in
// bottomSheet.screen.test.tsx.
vi.mock('../components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('react-native', async () => {
  const native = (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks;
  return { ...native, Keyboard: { ...native.Keyboard, dismiss: () => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  } } };
});
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
// The form signature pad (#8699) on the live Forms screen draws with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Polyline: () => null }));
// Screen and Button record their recovery props so the test can drive them.
vi.mock('../components/ui', async () => {
  const ui = (await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen;
  return {
    ...ui,
    Screen: ({ children, onRefresh, refreshing }: { children?: ReactNode; onRefresh?: () => void; refreshing?: boolean }) => {
      port.screens.push({ onRefresh, refreshing });
      return h(ui.Screen, null, children);
    },
    Heading: (props: Parameters<typeof ui.Heading>[0]) => { port.headings.set(String(props.children), props.level); return h(ui.Heading, props); },
    Button: ({ label, onPress, disabled, busy, variant }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean; variant?: string }) => {
      port.buttons.set(label, { onPress, disabled, busy, variant });
      return h('button', { disabled: disabled || busy, onClick: onPress }, label);
    },
    StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, h('h2', null, title), h('p', null, body), action),
  };
});
vi.mock('expo-router', () => ({ useIsFocused: () => port.focused, useNavigation: () => ({}), useRouter: () => ({ push: port.push, dismissTo: vi.fn() }), useLocalSearchParams: () => ({}), Redirect: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-id' }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/supabase', () => ({
  createCapturedSessionRpcClient: () => ({ rpc: port.clock }),
  loadMobileRegionalCoverage: () => Promise.resolve({ regions: ['Fictional North'], inside: [], chapters: [], more: 0, covers: true }),
  captureSessionWriter: () => stubSessionWriter(() => null), getSupabaseClient: () => ({}), loadMobileConnectionReadiness: async () => [],
}));
vi.mock('../services/memberSearch', async (original) => ({
  ...(await original() as typeof import('../services/memberSearch')),
  loadLiveSearchIndex: port.searchIndex,
}));
vi.mock('../services/chapterCaseQueue', () => ({ CHAPTER_CASE_LIMIT: 100, loadChapterCases: port.chapterCases, loadChapterActiveCases: port.activeCases, loadDeadlineEscalations: async () => new Map(), loadChapterCaseDeadlines: port.deadlines }));
vi.mock('../services/governance', async (original) => ({ ...(await original() as typeof import('../services/governance')), loadMobileOfficerRemovalDetails: async () => new Map() }));
vi.mock('../services/nativeCalendarExport', () => ({ isCalendarExportAvailable: () => false }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
vi.mock('../services/analyticsPreference', () => ({ gatePageViewRecorder: (fn: unknown) => fn, useProductAnalyticsEnabled: () => false }));
vi.mock('../services/observability', () => ({ captureNativeScreen: vi.fn() }));
vi.mock('../services/ssoRelease', () => ({ useSsoReleased: () => false }));
vi.mock('../lib/announce', async (original) => ({ ...(await original() as typeof import('../lib/announce')), queueAccessibilityAnnouncement: vi.fn(), useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../lib/screenBack', async (original) => ({ ...(await original() as typeof import('../lib/screenBack')), useScreenBackInterceptor: () => {} }));
vi.mock('../lib/useFeaturePageView', async (original) => ({ ...(await original() as typeof import('../lib/useFeaturePageView')), useFeaturePageView: () => {} }));
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: () => null }));
vi.mock('../lib/connectedWorkflows', async (original) => ({ ...(await original() as typeof import('../lib/connectedWorkflows')), connectedWorkflowApi: () => null }));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h('div', null, children), useScreenNameAlreadySpoken: () => ({ hiddenProps: {} }) }));
vi.mock('../components/SupportLink', () => ({ SupportLink: () => null }));
vi.mock('../data/useChannels', () => ({ useChannelStore: () => ({ subscribe: () => () => {}, getVersion: () => 0, channels: () => [] }) }));
vi.mock('../components/AskCompassButton', () => ({}));
vi.mock('../components/TransactionalAction', () => ({ useTransactionalAction: () => ({ done: false }) }));
// The steward desk's section rows press through PressableScale; its animation
// props have no stand-in meaning (the stand-in reads only the props it
// knows), so it renders as the stand-in Pressable.
vi.mock('../components/PressableScale', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return { PressableScale: (props: Record<string, unknown>) => h(native.Pressable as never, props) };
});
vi.mock('../components/ChapterVerificationControls', () => ({}));
vi.mock('../components/NumberFlow', () => ({}));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: () => null }));
vi.mock('../components/AttachmentPanel', () => ({}));
vi.mock('../components/QuarterlySurveyGate', () => ({}));
vi.mock('./LiveAppointmentsFeature', () => ({}));
vi.mock('./MemberSupportScreen', () => ({}));
vi.mock('./ChapterMembershipsScreen', () => ({}));
vi.mock('./ChapterInvitationsScreen', () => ({}));
vi.mock('./OrgStructureScreen', () => ({}));
vi.mock('./mi1/PayToolsScreen', () => ({}));
vi.mock('./mi1/Mi1FeatureScreen', () => ({}));
vi.mock('./mi1/Mi1AnalyticsScreen', () => ({}));
vi.mock('./mi1/ConnectionSuggestionsPanel', () => ({}));
vi.mock('./mi1/OrganizationIntelligenceScreens', () => ({}));
vi.mock('./mi1/Mi1QaFeatureScreen', () => ({}));
vi.mock('./learning/LearningContentManager', () => ({}));
vi.mock('./learning/LearningLibrarySection', () => ({}));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null, NativeOrgStartGuide: () => null }));
// The Work tab's own parts and the Steward desk's reads.
vi.mock('./guideLayers/StaffGuides', () => ({ NativeStaffGuides: () => null }));
vi.mock('../components/StaffQuickCapture', () => ({ StaffQuickCapture: () => null }));
vi.mock('../services/memberSwitches', () => ({ useMemberSwitchRead: () => null, useMemberOrganizationSwitchRead: () => false, useMemberNavigationLabels: () => ({}) }));
vi.mock('../lib/chrome', () => ({ screenBottomInset: () => 0, useNativeTabContentInset: () => 0 }));
vi.mock('../services/stewardDeskSections', () => ({ loadStewardCaseload: port.caseload, loadStewardBroadcasts: vi.fn(), loadStewardFormsForReview: vi.fn(), loadStewardRequests: vi.fn(), reviewStewardForm: vi.fn(), sendChapterBroadcast: vi.fn(), triageStewardRequest: vi.fn() }));
vi.mock('../services/stewardFormReview', () => ({ formatFormSubmittedAt: () => '', loadStewardFormReviewDetail: vi.fn(), stewardFormApprovalBlock: () => null }));
vi.mock('./ContextualPulseCard', () => ({}));
vi.mock('./RightsResumeReading', () => ({}));
vi.mock('./TaskDocumentHandoffProvider', () => ({}));
vi.mock('./WorkFilterPresetsCard', () => ({}));
vi.mock('./CaseRowTopicCards', () => ({}));


import { FeatureScreen } from './FeatureScreen';
import { LiveSearchScreen } from './LiveFeatureScreens';

const LOAD_ERROR = 'Your worker workspace could not be loaded securely. Check your connection and try again.';
const refresh = vi.fn(async (_reason?: string) => undefined);
const base = {
  mode: 'authenticated', session: { user: { id: 'member-a' } }, memberLanguage: 'en', organizationID: 'org-a',
  authorizedRoles: ['member'], chapterRoles: ['member'], organizationRoles: [], staffRoleChoices: [],
  chapterMemberships: [{ chapterID: 'chapter-a', selected: true }],
  captureAuthenticatedSessionGuard: () => () => true,
  dashboard: null, error: null as string | null, refreshing: false, refresh,
};

let screen: Rendered | null = null;
const text = () => screen?.container.textContent ?? '';
beforeEach(() => {
  vi.clearAllMocks();
  port.buttons.clear();
  port.screens.length = 0;
  port.app = { ...base };
  port.focused = true;
});
afterEach(async () => { await screen?.unmount(); screen = null; });

// Member features named in the record; each passes the dashboard gate.
describe.each([['cases', 'My issues'], ['voting', 'Voting'], ['appointments', 'One-on-ones']] as const)('the %s feature without a workspace', (featureKey, title) => {
  it('stays on the loading copy with pull-to-refresh and no Try again while the workspace is still loading', async () => {
    screen = await render(h(FeatureScreen, { featureKey }));
    expect(text()).toContain(`${title} is loading`);
    expect(text()).toContain('Getting your latest information.');
    expect(text()).not.toContain('could not load');
    expect(port.buttons.has('Try again')).toBe(false);
    expect(port.screens.at(-1)?.onRefresh).toBeTypeOf('function');
  });

  it('says the workspace did not load and retries from Try again and from pull-to-refresh', async () => {
    port.app = { ...base, error: LOAD_ERROR };
    screen = await render(h(FeatureScreen, { featureKey }));
    expect(text()).toContain(`${title} could not load`);
    expect(text()).toContain(LOAD_ERROR);
    expect(text()).not.toContain('is loading');
    const retry = port.buttons.get('Try again');
    expect(retry).toMatchObject({ variant: 'secondary', disabled: false, busy: false });
    retry?.onPress();
    expect(refresh).toHaveBeenCalledWith('user-refresh');
    port.screens.at(-1)?.onRefresh?.();
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});

describe('the failed state of a feature screen', () => {
  it.each<['en' | 'es', string | undefined, string]>([
    ['en', 'Local branches', 'Local branches'],
    ['en', undefined, 'Campaigns'],
    ['es', 'Local branches', 'Campañas'],
  ])('uses the same Campaigns title while loading and retrying in %s (%s)', async (language, chaptersLabel, title) => {
    const t = nativeUiText(language);
    const feature = h(FeatureScreen, { featureKey: 'chapters', chaptersLabel });
    port.app = { ...base, memberLanguage: language };
    screen = await render(feature);
    expect(text()).toContain(t('{title} is loading', { title }));

    port.app = { ...base, memberLanguage: language, error: LOAD_ERROR };
    await screen.rerender(h(FeatureScreen, { featureKey: 'chapters', chaptersLabel }));
    expect(text()).toContain(t('{title} could not load', { title }));
    expect(text()).toContain(t(LOAD_ERROR));
    port.buttons.get(t('Try again'))?.onPress();
    expect(refresh).toHaveBeenCalledWith('user-refresh');
  });

  it('keeps Try again on screen but inert while a retry is in flight', async () => {
    port.app = { ...base, error: LOAD_ERROR, refreshing: true };
    screen = await render(h(FeatureScreen, { featureKey: 'cases' }));
    expect(text()).toContain('My issues could not load');
    expect(port.buttons.get('Try again')).toMatchObject({ disabled: true, busy: true });
    expect(port.screens.at(-1)?.refreshing).toBe(true);
  });

  it('speaks Spanish when the worker reads the app in Spanish', async () => {
    const t = nativeUiText('es');
    port.app = { ...base, memberLanguage: 'es', error: LOAD_ERROR };
    screen = await render(h(FeatureScreen, { featureKey: 'cases' }));
    expect(text()).toContain(t('{title} could not load', { title: t('My issues') }));
    expect(text()).toContain(t(LOAD_ERROR as never));
    expect(text()).not.toContain(LOAD_ERROR);
    expect(port.buttons.has(t('Try again'))).toBe(true);
  });

  it('shows the screen, not the loading or failed state, once the workspace has loaded', async () => {
    port.app = { ...base, error: null, dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [] } };
    screen = await render(h(FeatureScreen, { featureKey: 'cases' }));
    expect(text()).not.toContain('is loading');
    expect(text()).not.toContain('could not load');
    expect(port.buttons.has('Try again')).toBe(false);
  });
});

// Found with TalkBack, December 24, 2026: each return to the app read out that
// My cases was not open to the member, while the session was being checked.
it('refuses nobody while the session is being checked, and still refuses once it is known', async () => {
  port.app = { ...base, mode: 'booting' };
  screen = await render(h(FeatureScreen, { featureKey: 'cases' }));
  expect(text()).toBe('');
  port.app = { ...base };
  await screen.rerender(h(FeatureScreen, { featureKey: 'steward' }));
  expect(text()).toContain('Committee desk is not open to your role');
});

it('translates authorization refusals in Spanish', async () => {
  const t = nativeUiText('es');
  port.app = { ...base, memberLanguage: 'es' };
  screen = await render(h(FeatureScreen, { featureKey: 'steward' }));
  expect(text()).toContain(t('{title} is not open to your role', { title: t('Committee desk') }));
  expect(text()).toContain(t('Your current campaign role does not grant this destination. Ask a campaign Admin if your assignment changed.'));
  expect(text()).not.toContain('is not open to your role');
  expect(text()).not.toContain('Your current campaign role does not grant this destination.');

  port.app = { ...base, memberLanguage: 'es', staffRoleChoices: ['steward', 'coordinator'], chosenStaffRole: 'steward' };
  await screen.rerender(h(FeatureScreen, { featureKey: 'steward' }));
  expect(text()).toContain(t('Working as {role} does not open this destination. Choose another role to continue.', { role: t('Committee') }));

  port.app = { ...base, memberLanguage: 'es', staffRoleChoices: ['steward', 'coordinator'], chosenStaffRole: null };
  await screen.rerender(h(FeatureScreen, { featureKey: 'steward' }));
  expect(text()).toContain(t('This account holds more than one staff role. Choose which one to work as to open staff work.'));
});

// #15873: Integrations refuses without asking for a role, so the picker below
// has to ask. Every other refusal asks in its own words, and only once.
it.each<'en' | 'es'>(['en', 'es'])('asks for a role once above the role buttons of a refused page in %s', async (language) => {
  const t = nativeUiText(language);
  const picker = t('You hold more than one staff role. Choose which one to work as:');
  const page = t('This account holds more than one staff role. Choose which one to work as to open staff work.');
  port.app = { ...base, memberLanguage: language, staffRoleChoices: ['steward', 'coordinator'], chosenStaffRole: null };
  screen = await render(h(FeatureScreen, { featureKey: 'integrations' }));
  expect(port.buttons.has(t('Committee'))).toBe(true);
  expect(text()).toContain(picker);
  expect(text()).not.toContain(page);

  await screen.rerender(h(FeatureScreen, { featureKey: 'steward' }));
  expect(port.buttons.has(t('Committee'))).toBe(true);
  expect(text()).toContain(page);
  expect(text()).not.toContain(picker);
});

it.each([true, false])('shows the Campaigns membership state in Spanish (has memberships: %s)', async (hasMemberships) => {
  const member = { id: 'member-a', chapterID: 'chapter-a', language: 'es' };
  port.app = {
    ...base, memberLanguage: 'es', dashboard: { member, cases: [] },
    chapterMemberships: hasMemberships ? [
      { chapterID: 'chapter-a', name: 'Tamarack Transit', region: 'Western District', selected: true, roles: ['steward', 'vp'], chapterRoles: ['vp'], organizationRoles: ['vp'] },
      { chapterID: 'chapter-b', name: 'Cedar Works', selected: false, roles: [] },
    ] : [],
  };
  screen = await render(h(FeatureScreen, { featureKey: 'chapters' }));
  expect(text()).toContain('Campañas vinculadas a tu membresía.');
  if (hasMemberships) {
    for (const label of ['Tamarack Transit', 'Western District', 'Comité · Presidencia de campaña', 'Trabajador']) {
      expect(text()).toContain(label);
    }
    // The current chapter is a check in the arrow column that
    // a screen reader names, not a word pill.
    expect(text()).not.toContain('Campaña seleccionada actualmente');
    expect(screen.container.querySelectorAll('[aria-label="Campaña actual"]')).toHaveLength(1);
  } else {
    expect(text()).toContain('Aún no perteneces a una campaña');
    expect(text()).toContain('Quien sea Administrador/a de la campaña puede añadirte como trabajador.');
  }
});

it.each([true, false])('uses distinct English terms in Campaigns guidance (has memberships: %s)', async (hasMemberships) => {
  port.app = {
    ...base,
    dashboard: { member: { id: 'member-a', chapterID: hasMemberships ? 'chapter-a' : null, language: 'en' }, cases: [] },
    chapterMemberships: hasMemberships ? [{
      chapterID: 'chapter-a', name: 'Tamarack Campaign', region: 'Western Campaign District', selected: true,
      roles: ['vp'], chapterRoles: ['vp'], organizationRoles: [],
    }] : [],
  };
  screen = await render(h(FeatureScreen, { featureKey: 'chapters', chapterLabel: 'Branch', chaptersLabel: 'Local branches' }));
  expect(text()).toContain('Local branches connected to your membership.');
  if (hasMemberships) {
    // Standards 2.3 (#14646 area 4): a vp grant reads President, its one name.
    for (const label of ['Tamarack Campaign', 'Western Campaign District', 'Campaign chair']) expect(text()).toContain(label);
    expect(text()).not.toContain('Branch lead');
    expect(text()).not.toContain('Current');
    expect(screen.container.querySelectorAll('[aria-label="Current branch"]')).toHaveLength(1);
  } else {
    expect(text()).toContain('No branch memberships yet');
    expect(text()).toContain('A branch Admin can add your first branch membership.');
  }
});

it('releases the Search field when leaving the route', async () => {
  port.searchIndex.mockResolvedValueOnce({ rows: [], unavailable: [] });
  screen = await render(h(LiveSearchScreen));
  const field = screen.container.querySelector<HTMLInputElement>('input[aria-label="Search"]')!;
  await act(async () => { field.focus(); });
  expect(document.activeElement).toBe(field);

  port.focused = false;
  await screen.rerender(h(LiveSearchScreen));

  expect(document.activeElement).not.toBe(field);
});

// #12837 (android-member-315, android-steward-371): with nothing typed, Search
// said "Showing 3 of 25" and offered no way to see the other 22.
it.each<'en' | 'es'>(['en', 'es'])('opens the rest of the searchable items a page at a time in %s', async (language) => {
  port.app = { ...base, memberLanguage: language };
  const rows = Array.from({ length: 25 }, (_, index): { id: string; scope: 'events'; title: string; body: string } => ({ id: `event-${index}`, scope: 'events', title: `Quillmere meeting ${index + 1}`, body: '' }));
  port.searchIndex.mockResolvedValueOnce({ rows, unavailable: [] });
  const t = nativeUiText(language);
  screen = await render(h(LiveSearchScreen));
  expect(text()).toContain(t('Showing {shown} of {total}', { shown: 3, total: 25 }));
  await press(getExposed(screen.container, t('Show {count} more', { count: 20 })));
  expect(text()).toContain(t('Showing {shown} of {total}', { shown: 23, total: 25 }));
  expect(text()).toContain('Quillmere meeting 23');
  await press(getExposed(screen.container, t('Show {count} more', { count: 2 })));
  expect(text()).toContain('Quillmere meeting 25');
  expect(text()).toContain(t('Items you can search'));
  expect(text()).not.toContain(t('Show {count} more', { count: 2 }));
  // Typing searches every item, with no Show more under the results.
  await type(screen.container.querySelector('input')!, 'meeting 2');
  expect(text()).toContain(t('{count} results', { count: 7 }));
  expect(text()).not.toMatch(language === 'es' ? /Mostrar \d+ más/ : /Show \d+ more/);
});

const searchPlatforms: ('ios' | 'android')[] = ['ios', 'android'];
describe.each(searchPlatforms)('search actions above the %s keyboard', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('keeps retry and scope reachable in %s', async (language) => {
    setPlatform(platform);
    resetKeyboardReveal();
    try {
      port.app = { ...base, memberLanguage: language };
      port.searchIndex.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ rows: [], unavailable: [] });
      const t = nativeUiText(language);
      screen = await render(h(LiveSearchScreen));
      const container = screen.container;
      const field = container.querySelector('input')!;
      expect(field.getAttribute('aria-label')).toBe(t('Search'));
      await type(field, 'meeting');
      await focusField(field);
      const lifted = lastRevealedBlock();
      expect(lifted.contains(field)).toBe(true);
      expect(lifted.contains(getExposed(container, t('Try again')))).toBe(true);
      await liftLeavesCovered();
      const dock = keyboardActionDock(container)!;
      expect(dock.querySelector('[data-testid="keyboard-action-dock-notice"]')?.textContent).toBe(t('Search didn’t load. Your issues are still searchable.'));
      await press(getExposed(dock, t('Try again')));
      expect(port.searchIndex).toHaveBeenCalledTimes(2);
      expect(getExposed(dock, t('Forms'))).toBeTruthy();
      expect(document.activeElement).toBe(field);
    } finally { port.searchIndex.mockReset(); setPlatform('ios'); }
  });

  it.each<['en' | 'es', string]>([
    ['en', 'These didn’t load, so they are not searched: meetings.'],
    ['es', 'Estas fuentes no se cargaron y no se incluyen en la búsqueda: reuniones.'],
  ])('shows the partial search failure only in the current scope in %s', async (language, message) => {
    setPlatform(platform);
    resetKeyboardReveal();
    try {
      port.app = { ...base, memberLanguage: language };
      port.searchIndex.mockResolvedValueOnce({ rows: [], unavailable: ['events'] });
      const t = nativeUiText(language);
      screen = await render(h(LiveSearchScreen));
      const container = screen.container;
      await focusField(container.querySelector('input')!);
      await liftLeavesCovered();
      const dock = keyboardActionDock(container)!;
      expect(dock.querySelector('[data-testid="keyboard-action-dock-notice"]')?.textContent).toBe(message);
      expect(container.textContent?.split(message)).toHaveLength(2);
      await press(getExposed(dock, t('Forms')));
      expect(dock.querySelector('[data-testid="keyboard-action-dock-notice"]')).toBeNull();
      expect(container.textContent).not.toContain(message);
    } finally { setPlatform('ios'); }
  });
});

it('shows search filters and distinguishes a pending Spanish search from an empty one', async () => {
  port.app = { ...base, memberLanguage: 'es' };
  let finish!: (index: LiveSearchIndex) => void;
  port.searchIndex.mockReturnValueOnce(new Promise<LiveSearchIndex>((resolve) => { finish = resolve; }));
  screen = await render(h(LiveSearchScreen));
  expect(text()).toContain('Cargando la búsqueda');
  expect(text()).toContain('Todavía no hay asuntos que coincidan.');
  expect(text()).not.toContain('No hay resultados que puedas abrir');
  expect(screen.container.querySelector('input')?.getAttribute('placeholder')).toBe('Horas extra o un n.º de asunto');

  await act(async () => finish({ rows: [], unavailable: ['events', 'rights'] }));

  expect(screen.container.querySelector('[role="radiogroup"][aria-label="Buscar en"]')).toBeTruthy();
  expect(text()).toContain('Estas fuentes no se cargaron y no se incluyen en la búsqueda: reuniones, artículos sobre derechos.');
  expect(text()).not.toContain('No hay resultados que puedas abrir');
  await press(getExposed(screen.container, 'Formularios'));
  expect(text()).toContain('No hay resultados que puedas abrir');
  expect(text()).not.toContain('Estas fuentes no se cargaron');
  expect(port.searchIndex).toHaveBeenCalledTimes(1);

  await press(getExposed(screen.container, 'Todo'));
  port.searchIndex.mockResolvedValueOnce({ rows: [], unavailable: [] });
  await press(getExposed(screen.container, 'Reintentar'));
  expect(text()).not.toContain('Estas fuentes no se cargaron');
  expect(text()).toContain('No hay resultados que puedas abrir');
  expect(port.searchIndex).toHaveBeenCalledTimes(2);
});

it.each<['en' | 'es', string, string]>([
  ['en', '0 results', 'Loading search'],
  ['es', '0 resultados', 'Cargando la búsqueda'],
])('withholds the search total until the requested sources load in %s', async (language, zero, loading) => {
  port.app = { ...base, memberLanguage: language };
  let finish!: (index: LiveSearchIndex) => void;
  port.searchIndex.mockReturnValueOnce(new Promise<LiveSearchIndex>((resolve) => { finish = resolve; }));
  screen = await render(h(LiveSearchScreen));
  const field = screen.container.querySelector('input')!;
  await type(field, 'quillmere');
  expect(text()).toContain(loading);
  expect(text()).not.toContain(zero);
  await act(async () => finish({ rows: [], unavailable: [] }));
  expect(text()).toContain(zero);
  expect(text()).not.toContain(loading);
});

it.each<['en' | 'es', string, string, string]>([
  ['en', 'Search', 'Showing 3 of 4', '1 result'],
  ['es', 'Buscar', 'Mostrando 3 de 4', '1 resultado'],
])('keeps the result count and authored text in Search with language %s', async (language, input, recent, match) => {
  port.app = { ...base, memberLanguage: language };
  const rows: LiveSearchIndex['rows'] = [
    { id: 'forms:a', scope: 'forms', title: 'Fictional survey', body: 'Original description' },
    { id: 'forms:b', scope: 'forms', title: 'Travel expense', body: '' },
    { id: 'forms:c', scope: 'forms', title: 'Mileage reimbursement', body: '' },
    { id: 'forms:d', scope: 'forms', title: 'Leave request', body: '' },
  ];
  port.searchIndex.mockResolvedValueOnce({ rows, unavailable: [] });
  screen = await render(h(LiveSearchScreen));
  expect(text()).toContain(recent);
  const query = screen.container.querySelector(`input[aria-label="${input}"]`);
  expect(query).toBeTruthy();
  await type(query!, 'Fictional');
  expect(text()).toContain(match);
  expect(text()).toContain('Fictional survey');
  expect(text()).toContain('Original description');
  expect(text()).not.toContain('Travel expense');
});

it.each<['en' | 'es', string, string, string, string]>([
  ['en', 'Search in', 'Items you can search', '2 results', 'Tool, Forms'],
  ['es', 'Buscar en', 'Elementos que puedes buscar', '2 resultados', 'Herramienta, Formularios'],
])('names the Search choices and initial list plainly in %s', async (language, group, initialHeading, resultCount, formsTool) => {
  port.app = { ...base, memberLanguage: language };
  port.searchIndex.mockResolvedValueOnce({
    rows: [{ id: 'forms:leave', scope: 'forms', title: 'Leave request', body: '' }],
    unavailable: [],
  });
  screen = await render(h(LiveSearchScreen));
  expect.soft(screen.container.querySelector(`[role="radiogroup"][aria-label="${group}"]`)).toBeTruthy();
  expect.soft(text()).toContain(initialHeading);
  expect(text()).toContain('Leave request');

  await type(screen.container.querySelector('input')!, 'Leave');
  // Plain search words (#16176) match the Forms tool on "Leave" beside the leave request form.
  expect(text()).toContain(resultCount);
  expect(getExposed(screen.container, formsTool)).toBeTruthy();
  expect(text()).toContain('Leave request');
  expect(text()).not.toContain(initialHeading);
});

it('relabels issue search results in place and matches both the displayed and stored terms', async () => {
  const dashboard = {
    member: { language: 'en' },
    cases: [
      { id: 'meeting', reference: 'GR-101', title: 'Tamarack shift review', caseType: 'Discipline', step: 'Step 2' },
      { id: 'schedule', reference: 'GR-102', title: 'Tamarack schedule review', caseType: 'Work hours', step: 'review', stepLabel: 'Open' },
    ],
  };
  port.app = { ...base, dashboard };
  port.searchIndex.mockResolvedValue({ rows: [], unavailable: [] });
  screen = await render(h(LiveSearchScreen));
  // Record 12808 (ios-vp-339): the type stays grey text and the stage is its status pill.
  expect(text()).toContain('DisciplineStep 2');

  port.app = { ...base, dashboard, memberLanguage: 'es' };
  await screen.rerender(h(LiveSearchScreen));
  expect(text()).toContain('DisciplinaPaso 2');
  expect(text()).not.toContain('Discipline');
  expect(text()).toContain('Work hoursOpen');
  expect(port.searchIndex).toHaveBeenCalledTimes(1);

  const input = screen.container.querySelector('input')!;
  for (const query of ['Paso 2', 'Discipline · Step 2']) {
    await type(input, query);
    expect(text()).toContain('Tamarack shift review');
    expect(text()).not.toContain('Tamarack schedule review');
  }
  await press(getExposed(screen.container, /^Asunto GR-101, Tamarack shift review,/));
  expect(port.push).toHaveBeenCalledWith('/issue/meeting');
});

it('finds an issue in Search by the last three digits of its issue number (#16425)', async () => {
  port.app = {
    ...base,
    dashboard: {
      member: { language: 'en' },
      cases: [
        { id: 'c-872', reference: 'GR-2026-45872', title: 'Overtime review', caseType: 'Issue', step: 'Step 1' },
        { id: 'c-900', reference: 'GR-2026-45900', title: 'Schedule review', caseType: 'Issue', step: 'Step 1' },
      ],
    },
  };
  port.searchIndex.mockResolvedValue({ rows: [], unavailable: [] });
  screen = await render(h(LiveSearchScreen));
  await type(screen.container.querySelector('input')!, '872');
  expect(text()).toContain('Overtime review');
  expect(text()).not.toContain('Schedule review');
});

it('relabels known form statuses in Search and still finds the same filing by its original status', async () => {
  const rows = liveSearchRowsFrom('forms', [
    { id: 'review', template_key: 'overtime_holdover', template_version: 1, status: 'in_review' },
    { id: 'returned', template_key: 'safety_incident', template_version: 1, status: 'returned' },
    { id: 'future-status', template_key: 'information_request', template_version: 1, status: 'Open' },
  ], {
    en: [searchFormTemplate('Overtime holdover', 'overtime_holdover'), searchFormTemplate('Safety incident', 'safety_incident'), searchFormTemplate('Information request', 'information_request')],
    es: [searchFormTemplate('Horas extra obligatorias', 'overtime_holdover'), searchFormTemplate('Incidente de seguridad', 'safety_incident'), searchFormTemplate('Solicitud de información', 'information_request')],
  });
  port.searchIndex.mockResolvedValueOnce({ rows, unavailable: [] });
  screen = await render(h(LiveSearchScreen));
  expect(text()).toContain('In review');

  port.app = { ...base, memberLanguage: 'es' };
  await screen.rerender(h(LiveSearchScreen));
  expect(text()).toContain('En revisión');
  expect(text()).toContain('Devuelto a ti');
  expect(getExposed(screen.container, /^Formulario, Solicitud de información/).textContent).toContain('Estado no disponible');
  expect(text()).not.toContain('In review');
  expect(port.searchIndex).toHaveBeenCalledTimes(1);

  const input = screen.container.querySelector('input')!;
  for (const query of ['En revisión', 'In review']) {
    await type(input, query);
    expect(text()).toContain('Horas extra obligatorias');
    expect(text()).not.toContain('Incidente de seguridad');
  }
  await press(getExposed(screen.container, /^Formulario, Horas extra obligatorias/));
  expect(port.push).toHaveBeenCalledWith('/feature/forms');
});

it('updates timed Search dates at the open group’s midnight without refetching for the clock, language or query', async () => {
  const session = { ...base.session, access_token: 'fixture' };
  port.app = { ...base, session };
  const rows = liveSearchRowsFrom('events', [
    { id: 'before', title: 'Assembly', location: 'Park', starts_at: '2025-07-04T06:59:59Z' },
    { id: 'at', title: 'Assembly', location: 'Hall', starts_at: '2025-07-04T07:00:00Z' },
    { id: 'fixed', title: 'Assembly', location: 'Field', event_date: '2025-07-05', starts_at: '2025-07-04T07:00:00Z' },
  ]);
  port.searchIndex.mockResolvedValueOnce({ rows, unavailable: [] })
    .mockResolvedValueOnce({ rows, unavailable: [] }).mockResolvedValueOnce({ rows, unavailable: [] });
  const zones = {
    released: true, organization: { timeZone: 'Europe/Berlin' }, personTimeZone: 'Asia/Tokyo',
    chapters: [{ chapterId: 'chapter-a', timeZone: 'America/Denver' }, { chapterId: 'chapter-b', timeZone: 'Pacific/Honolulu' }],
    memberClock: { chapterId: 'chapter-a', timeZone: 'America/Los_Angeles' },
  };
  let answer!: (value: { data: unknown; error: null }) => void;
  const pending = new Promise<{ data: unknown; error: null }>(resolve => { answer = resolve; });
  port.clock.mockReturnValueOnce(pending)
    .mockResolvedValueOnce({ data: zones, error: null })
    .mockResolvedValueOnce({ data: { released: false }, error: null });
  screen = await render(h(LiveSearchScreen));
  expect(text()).toContain('Jul 4, 2025 · Park');
  await act(async () => answer({ data: zones, error: null }));
  expect(text()).toContain('Jul 3, 2025 · Park');
  expect(port.clock).toHaveBeenCalledWith('get_group_time_zones', {});
  expect(text()).toContain('Jul 4, 2025 · Hall');
  expect(text()).toContain('Jul 5, 2025 · Field');

  port.app = { ...port.app, memberLanguage: 'es' };
  await screen.rerender(h(LiveSearchScreen));
  await type(screen.container.querySelector('input')!, 'Assembly');
  expect(text()).toContain('3 jul 2025 · Park');
  expect(text()).toContain('4 jul 2025 · Hall');
  expect(port.searchIndex).toHaveBeenCalledTimes(1);
  expect(port.clock).toHaveBeenCalledTimes(1);

  port.app = { ...port.app, chapterMemberships: [{ chapterID: 'chapter-b', selected: true }] };
  await screen.rerender(h(LiveSearchScreen));
  expect(text()).toContain('3 jul 2025 · Hall');
  expect(text()).not.toContain('4 jul 2025 · Hall');
  expect(text()).toContain('5 jul 2025 · Field');
  port.app = { ...base, session };
  await screen.rerender(h(LiveSearchScreen));
  expect(text()).toContain('Jul 4, 2025 · Park');
  expect(port.searchIndex).toHaveBeenCalledTimes(3);
  expect(port.clock).toHaveBeenCalledTimes(3);
});

it('ignores a late Search clock after switching campaigns', async () => {
  port.app = { ...base, session: { ...base.session, access_token: 'fixture' } };
  const rows = liveSearchRowsFrom('events', [{ id: 'one', title: 'Assembly', starts_at: '2025-07-04T02:00:00Z' }]);
  port.searchIndex.mockResolvedValueOnce({ rows, unavailable: [] }).mockResolvedValueOnce({ rows, unavailable: [] });
  const clock = (chapterId: string, timeZone: string) => ({
    data: { released: true, organization: { timeZone: 'Europe/Berlin' }, chapters: [{ chapterId, timeZone }] }, error: null,
  });
  let finish!: () => void;
  port.clock.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve(clock('chapter-a', 'America/Los_Angeles'));
  })).mockResolvedValueOnce(clock('chapter-b', 'Asia/Kathmandu'));
  screen = await render(h(LiveSearchScreen));
  port.app = { ...port.app, chapterMemberships: [{ chapterID: 'chapter-b', selected: true }] };
  await screen.rerender(h(LiveSearchScreen));
  expect(text()).toContain('Jul 4, 2025');
  await act(async () => finish());
  expect(text()).toContain('Jul 4, 2025');
  expect(text()).not.toContain('Jul 3, 2025');
});

it('relabels a Search meeting when the language changes without reading again', async () => {
  port.searchIndex.mockResolvedValueOnce({
    rows: [
      { id: 'events:meeting', scope: 'events', title: 'Fixture meeting', body: 'Hall', eventDay: '2025-07-03' },
      { id: 'events:holiday', scope: 'events', title: 'Fixture holiday', body: '', eventDay: '2025-07-05' },
    ],
    unavailable: [],
  }).mockRejectedValue(new Error('A second search read would fail'));
  screen = await render(h(LiveSearchScreen));
  expect(port.searchIndex).toHaveBeenCalledTimes(1);
  expect(port.searchIndex).toHaveBeenCalledWith();
  expect(text()).toContain('Jul 3, 2025 · Hall');
  expect(text()).toContain('Jul 5, 2025');

  port.app = { ...base, memberLanguage: 'es' };
  await screen.rerender(h(LiveSearchScreen));
  expect(port.searchIndex).toHaveBeenCalledTimes(1);
  expect(text()).toContain('3 jul 2025 · Hall');
  expect(text()).toContain('5 jul 2025');
  expect(text()).not.toContain('Jul 3, 2025');
  expect(text()).not.toContain('Search didn’t load');
});

function searchFormTemplate(label: string, key = 'overtime_claim') {
  return { key, version: 1, label, blurb: '', steps: [], active: true, startable: true, ownedByOrganization: false };
}

// #9529: Search names a saved form by its template in the reader's language,
// and never shows a stored key or an unfamiliar stored status.
it('names Search forms in the reader’s language and says when a name or status is unavailable', async () => {
  port.searchIndex.mockResolvedValueOnce({
    rows: liveSearchRowsFrom('forms', [
      { id: 'named', template_key: 'overtime_claim', template_version: 1, status: 'returned' },
      { id: 'unnamed', template_key: 'retired_internal_form', template_version: 1, status: 'escalated_to_hq' },
    ], { en: [searchFormTemplate('Overtime claim')], es: [searchFormTemplate('Reclamo de horas extra')] }),
    unavailable: [],
  }).mockRejectedValue(new Error('A second search read would fail'));
  screen = await render(h(LiveSearchScreen));
  expect(text()).toContain('Overtime claim');
  expect(text()).toContain('Returned to you');
  expect(text()).toContain('Form name unavailable');
  expect(text()).toContain('Status unavailable');
  expect(text()).not.toMatch(/retired|internal|escalated|_/i);

  port.app = { ...base, memberLanguage: 'es' };
  await screen.rerender(h(LiveSearchScreen));
  expect(port.searchIndex).toHaveBeenCalledTimes(1);
  expect(text()).toContain('Reclamo de horas extra');
  expect(text()).toContain('Devuelto a ti');
  expect(text()).toContain('Nombre del formulario no disponible');
  expect(text()).toContain('Estado no disponible');
  expect(text()).not.toContain('Overtime claim');
  expect(text()).not.toMatch(/retired|internal|escalated|_/i);
});

it('opens Forms, Meetings, and the linked rights article from live Search', async () => {
  const rows = [
    ...liveSearchRowsFrom('forms', [{ id: 'f1', template_key: 'overtime_claim', template_version: 1, status: 'in_review' }], { en: [searchFormTemplate('Overtime claim')], es: [] }),
    ...liveSearchRowsFrom('events', [{ id: 'event-1', title: 'Fixture meeting' }]),
    ...liveSearchRowsFrom('rights', [{ id: 'article-1', slug: 'leave-article', title: 'Leave rights' }]),
  ];
  port.searchIndex.mockResolvedValueOnce({ rows, unavailable: [] });
  screen = await render(h(LiveSearchScreen));

  for (const name of [/^Form, Overtime claim/, /^Meeting, Fixture meeting$/, /^Organizing rights, Leave rights$/]) {
    const result = getExposed(screen.container, name);
    expect(result.getAttribute('role')).toBe('button');
    await press(result);
  }
  expect(port.push.mock.calls).toEqual([
    ['/feature/forms'],
    ['/feature/events'],
    ['/feature/rights?source=kb%3Aleave-article'],
  ]);
});

it('shows the group closing clock for Search votes and relabels it without another read', async () => {
  vi.stubEnv('TZ', 'Asia/Tokyo');
  try {
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Asia/Tokyo');
    const rows = liveBallotSearchRowsFrom([
      { id: 'open', title: 'Fixture vote', closed: false, closesAt: '2025-07-04T02:15:00Z' },
      { id: 'closed', title: 'Closed fixture vote', closed: true, closesAt: '2025-07-04T02:15:00Z' },
      { id: 'missing', title: 'Fixture vote without a closing time', closed: false, closesAt: '' },
    ]);
    port.searchIndex.mockResolvedValueOnce({ rows, unavailable: [] })
      .mockRejectedValue(new Error('A second search read would fail'));

    screen = await render(h(LiveSearchScreen));
    expect(text()).toContain('Closes Jul 3, 2025, 10:15 PM EDT');
    expect(text()).toContain('Closed Jul 3, 2025, 10:15 PM EDT');
    expect(text()).toContain('Voting is open');

    port.app = { ...base, memberLanguage: 'es' };
    await screen.rerender(h(LiveSearchScreen));
    expect(text()).toContain('Cierra el 3 jul 2025, 10:15 p. m. EDT');
    expect(text()).toContain('Cerró el 3 jul 2025, 10:15 p. m. EDT');
    expect(text()).toContain('La votación está abierta');
    expect(text()).not.toContain('Search didn’t load');
    expect(port.searchIndex).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllEnvs();
  }
});

// #9446: the group clock can arrive after the results are on the screen.
it('moves Search closing times to the group clock when it arrives', async () => {
  const clock = await import('../lib/useSessionViewerTimeZone');
  type Clock = ReturnType<typeof clock.useSessionViewerTimeZone>;
  const read = vi.spyOn(clock, 'useSessionViewerTimeZone').mockReturnValue({ viewerZone: 'America/New_York' } as Clock);
  try {
    port.searchIndex.mockResolvedValueOnce({ rows: liveBallotSearchRowsFrom([{ id: 'open', title: 'Fixture vote', closed: false, closesAt: '2025-07-04T02:15:00Z' }]), unavailable: [] });
    screen = await render(h(LiveSearchScreen));
    expect(text()).toContain('Closes Jul 3, 2025, 10:15 PM EDT');
    read.mockReturnValue({ viewerZone: 'America/Los_Angeles' } as Clock);
    await screen.rerender(h(LiveSearchScreen));
    expect(text()).toContain('Closes Jul 3, 2025, 7:15 PM PDT');
    expect(text()).not.toContain('EDT');
  } finally { read.mockRestore(); }
});

it.each<['en' | 'es', string]>([
  ['en', 'Closed'],
  ['es', 'Cerrado'],
])('labels a vote closed ahead of schedule in Search in %s', async (language, label) => {
  port.app = { ...base, memberLanguage: language };
  const rows = liveBallotSearchRowsFrom([
    { id: 'early', title: 'Fixture vote', closed: true, closesAt: '2099-07-04T02:15:00Z' },
  ]);
  port.searchIndex.mockResolvedValueOnce({ rows, unavailable: [] });
  screen = await render(h(LiveSearchScreen));
  // #12812 (item 1 B): the ballot's state is its grey line and the end of its spoken name.
  const result = getExposed(screen.container, /^(Vote|Votación), Fixture vote, /);
  expect(result.getAttribute('aria-label')?.endsWith(`, ${label}`)).toBe(true);
  expect(result.textContent).toContain(label);
});

it('shows Search vote titles in the reader’s language and can find either title', async () => {
  const title = 'Ratify the 2025–2028 agreement with Tamarack County';
  const titleEs = 'Ratificar el acuerdo 2025–2028 con el Condado de Tamarack';
  const fallback = 'Choose a meeting time';
  const ballots = [
    { id: 'ratification', title, titleEs, closed: true, closesAt: '' },
    { id: 'meeting', title: fallback, titleEs: '  ', closed: false, closesAt: '' },
  ];
  port.searchIndex.mockResolvedValueOnce({ rows: liveBallotSearchRowsFrom(ballots), unavailable: [] });
  screen = await render(h(LiveSearchScreen));
  expect(text()).toContain(title);
  expect(text()).toContain(fallback);
  expect(text()).not.toContain(titleEs);

  const input = screen.container.querySelector('input')!;
  await type(input, 'Ratificar el acuerdo');
  expect(text()).toContain(title);

  port.app = { ...base, memberLanguage: 'es' };
  await screen.rerender(h(LiveSearchScreen));
  expect(text()).toContain(titleEs);
  expect(text()).not.toContain(title);
  await type(input, 'Ratify the 2025');
  expect(text()).toContain(titleEs);
  expect(text()).not.toContain(fallback);
  await press(getExposed(screen.container, new RegExp(`^Votación, ${titleEs}`)));
  expect(port.push).toHaveBeenCalledWith('/feature/voting');

  await type(input, '');
  expect(text()).toContain(fallback);
  expect(port.searchIndex).toHaveBeenCalledTimes(1);
});

// Record #14728: typed text also finds a tool the person can open, by the
// drawer's search words, listed first.
it('lists a tool the person can open first in Search, in English and Spanish', async () => {
  const ballot = 'Survey on the night shift';
  port.searchIndex.mockResolvedValueOnce({ rows: liveBallotSearchRowsFrom([{ id: 'night', title: ballot, titleEs: '', closed: false, closesAt: '' }]), unavailable: [] });
  screen = await render(h(LiveSearchScreen));
  const rows = () => Array.from(screen?.container.querySelectorAll('[role="button"]') ?? [])
    .map((node) => node.getAttribute('aria-label') ?? '')
    .filter((name) => /^(Tool|Herramienta|Vote|Votación), /.test(name));
  const input = screen.container.querySelector('input')!;
  expect(rows().some((name) => name.startsWith('Tool, '))).toBe(false);

  await type(input, 'survey');
  expect(rows()[0]).toBe('Tool, Voting');
  expect(rows()[1]).toMatch(new RegExp(`^Vote, ${ballot}, `));
  expect(text()).toContain('2 results');
  await press(getExposed(screen.container, /^Tool, Voting$/));
  expect(port.push).toHaveBeenCalledWith('/feature/voting');

  // A member has no steward desk; its search word finds nothing here.
  await type(input, 'casework');
  expect(rows()).toEqual([]);
  expect(text()).toContain('No matches you can open');

  port.app = { ...base, memberLanguage: 'es' };
  await screen.rerender(h(LiveSearchScreen));
  await type(input, 'encuesta');
  expect(rows()[0]).toMatch(/^Herramienta, /);
  expect(rows()).toHaveLength(1);
  expect(port.searchIndex).toHaveBeenCalledTimes(1);
});

it('shows Search vote statuses when the closing time or zone format is unavailable', async () => {
  const DateTimeFormat = Intl.DateTimeFormat;
  const formatter = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locale, options) {
    if (options?.timeZone === 'America/New_York') throw new RangeError('No group-zone data');
    return new DateTimeFormat(locale, options);
  });
  // #12812 (item 1 B): a ballot row is spoken "Ballot, title, state"; read the state from it.
  const status = (title: string) => Array.from(screen?.container.querySelectorAll('[role="button"]') ?? [])
    .map((node) => node.getAttribute('aria-label') ?? '')
    .find((name) => /^(Vote|Votación), /.test(name) && name.includes(`, ${title}, `))?.split(`, ${title}, `)[1];

  try {
    const rows = liveBallotSearchRowsFrom([
      { id: 'missing', title: 'Vote one', closed: true, closesAt: '' },
      { id: 'unsupported', title: 'Vote two', closed: false, closesAt: '2025-07-04T02:15:00Z' },
    ]);
    port.searchIndex.mockResolvedValueOnce({ rows, unavailable: [] });

    screen = await render(h(LiveSearchScreen));
    expect(formatter).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ timeZone: 'America/New_York' }));
    expect(status('Vote one')).toBe('Closed');
    expect(status('Vote two')).toBe('Voting is open');

    port.app = { ...base, memberLanguage: 'es' };
    await screen.rerender(h(LiveSearchScreen));
    expect(status('Vote one')).toBe('Cerrado');
    expect(status('Vote two')).toBe('La votación está abierta');
    expect(port.searchIndex).toHaveBeenCalledTimes(1);
  } finally {
    formatter.mockRestore();
  }
});
