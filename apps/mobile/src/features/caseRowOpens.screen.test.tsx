import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h, Profiler, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedElements, exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { caseRowAccessibilityLabel } from '../lib/caseRowLine';
import { nativeUiText } from '../lib/nativeUiCopy';
import { OPEN_CASE_LINK } from '../lib/memberCaseFilingAccess';
import type { MemberCase } from '../models/member';
import palette from '../theme/palette.json';

// TEST-UG-PHONE-CASE-ROWS-OPEN-EXECUTED-ON-THE-STAND-IN-20261113 (audit
// G205, the unmet half of): a case row opens its case when pressed, in
// the staff case lists (Casework, Case queue, the steward desk caseload and
// the Work tab) and in the member's My cases,
// on iOS and on Android. The screens run on the shared stand-in; the case
// rows are the real CaseRowPressable and the press reaches the real handler.
// Since  Casework and the Case queue are live screens of their own that
// read the chapter's cases through chapterCaseQueue, and the steward desk's
// own "Your cases" rows (DeskFeature) are pressed too.
const port = vi.hoisted(() => ({
  push: vi.fn(), announce: vi.fn(), chapterCases: vi.fn(), moreCases: false, earlierCases: vi.fn(), dueRequests: vi.fn(), unassigned: vi.fn(), activeCases: vi.fn(), deadlines: vi.fn(), caseload: vi.fn(), context: vi.fn(),
  comeBack: () => {},
  app: {} as Record<string, unknown>,
  params: {} as Record<string, string | undefined>,
  setParams: vi.fn<(next: Record<string, string | undefined>) => void>(),
  caseTypes: null as null | { key: string; labelEn: string; labelEs: string; active: boolean }[],
  refreshedCaseProjections: vi.fn<(userID: string, ids: readonly string[]) => Promise<MemberCase[]>>(),
  olderCases: vi.fn<(userID: string, cursor: Pick<MemberCase, 'id' | 'updatedAt'>) => Promise<{ cases: MemberCase[]; earlierCursor: Pick<MemberCase, 'id' | 'updatedAt'> | null }>>(),
}));
const quickAdd = vi.hoisted(() => ({ created: null as null | ((result: object) => void) }));
vi.mock('../components/TaskQuickAddSheet', () => ({ TaskQuickAdd: ({ onCreated }: { onCreated: (result: object) => void }) => { quickAdd.created = onCreated; return null; } }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
// The form signature pad  on the live Forms screen draws with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Polyline: () => null }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, body, action),
    Notice: ({ children }: { children: string }) => h('div', { 'aria-live': 'polite' }, children),
    // #9463: pull to refresh as a plain button, so a test can drive it.
    Screen: ({ children, onRefresh }: { children?: ReactNode; onRefresh?: () => void }) => h('div', null, onRefresh ? h('button', { 'data-pull-refresh': true, onClick: onRefresh }) : null, children) };
});
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({}), useRouter: () => ({ push: port.push, dismissTo: vi.fn(), setParams: port.setParams }), useLocalSearchParams: () => port.params, Redirect: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ testID }: { testID?: string }) => (testID ? h('span', { 'data-testid': testID }) : null) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-id' }));
// #13570: My work keeps its Display choice per person on the phone.
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => undefined }));
// #13570: the board opens from the Display sheet. The shared sheet's own
// motion and gestures have their screen test (bottomSheet.screen.test.tsx);
// here it is a plain dialog around the real Display choices.
vi.mock('../components/BottomSheet', () => ({ BottomSheet: ({ open, children }: { open: boolean; children?: ReactNode }) => (open ? h('div', { role: 'dialog' }, children) : null) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => stubSessionWriter(() => null), getSupabaseClient: () => ({}), loadMobileConnectionReadiness: async () => [], loadEarlierMemberCases: port.olderCases, refreshMemberCaseProjections: port.refreshedCaseProjections }));
// The Casework desk reads one row ahead (#12335); here every list fits one page.
vi.mock('../services/chapterCaseQueue', () => ({ CHAPTER_CASE_LIMIT: 100, loadChapterCases: port.chapterCases, loadChapterCasesWithMore: async (chapterID: string | null) => ({ rows: await port.chapterCases(chapterID), more: port.moreCases }), loadEarlierChapterCases: port.earlierCases, loadChapterActiveCases: port.activeCases, loadDeadlineEscalations: async () => new Map(), loadChapterCaseDeadlines: port.deadlines, loadCoordinatorCaseArticles: async () => [], loadCoordinatorArticleNames: async () => new Map() }));
vi.mock('../services/staffCaseIntake', async (original) => ({ ...(await original() as typeof import('../services/staffCaseIntake')), listUnassignedCases: () => port.unassigned() as Promise<unknown> }));
vi.mock('../services/governance', async (original) => ({ ...(await original() as typeof import('../services/governance')), loadMobileOfficerRemovalDetails: async () => new Map() }));
vi.mock('../services/nativeCalendarExport', () => ({ isCalendarExportAvailable: () => false }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
vi.mock('../services/analyticsPreference', () => ({ gatePageViewRecorder: (fn: unknown) => fn, useProductAnalyticsEnabled: () => false }));
vi.mock('../services/observability', () => ({ captureNativeScreen: vi.fn() }));
vi.mock('../services/ssoRelease', () => ({ useSsoReleased: () => false }));
vi.mock('../lib/announce', async (original) => ({ ...(await original() as typeof import('../lib/announce')), queueAccessibilityAnnouncement: vi.fn(), useAccessibilityAnnouncementQueue: () => port.announce }));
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
vi.mock('../components/StaffRolePicker', () => ({ StaffRolePicker: () => null }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: () => null }));
vi.mock('../components/AttachmentPanel', () => ({}));
vi.mock('../components/QuarterlySurveyGate', () => ({}));
vi.mock('./LiveAppointmentsFeature', () => ({}));
// #14158: handed-over cases have their own test (CaseHandoffCard.test.tsx).
vi.mock('./CaseHandoffCard', () => ({ CaseHandoffOffersCard: ({ onReturn }: { onReturn?: () => void }) => { port.comeBack = onReturn ?? (() => {}); return null; }, StewardOwnLoad: () => null }));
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
vi.mock('../services/memberSwitches', () => ({
  useMemberSwitchRead: () => null,
  useMemberOrganizationSwitchRead: () => false,
  useMemberNavigationLabels: () => ({}),
  useMemberChapterLabel: (active: boolean) => active ? port.app.chapterTerm : undefined,
}));
vi.mock('../lib/chrome', () => ({ screenBottomInset: () => 0, useNativeTabContentInset: () => 0 }));
vi.mock('../services/stewardDeskSections', () => ({ loadStewardCaseload: port.caseload, loadStewardBroadcasts: vi.fn(), loadStewardFormsForReview: vi.fn(), loadStewardRequests: vi.fn(), reviewStewardForm: vi.fn(), sendChapterBroadcast: vi.fn(), triageStewardRequest: vi.fn() }));
vi.mock('../services/organizationCaseTypes', () => ({
  useOrganizationCaseTypes: () => port.caseTypes,
  useOrganizationCaseTypeRead: () => ({ status: 'ready', catalog: port.caseTypes, retry: () => {} }),
}));
vi.mock('../services/stewardFormReview', () => ({ formatFormSubmittedAt: () => '', loadStewardFormReviewDetail: vi.fn(), stewardFormApprovalBlock: () => null }));
vi.mock('./ContextualPulseCard', () => ({}));
vi.mock('./RightsResumeReading', () => ({}));
vi.mock('./TaskDocumentHandoffProvider', () => ({}));
vi.mock('./WorkFilterPresetsCard', () => ({}));
vi.mock('./CaseRowTopicCards', () => ({}));
vi.mock('./ChapterNoticesScreen', async () => {
  const { nativeCatalogLabel } = await import('../lib/nativeUiCopy');
  return {
    ChapterNoticesScreen: ({ title }: { title: string }) => h('h1', null,
      nativeCatalogLabel(port.app.memberLanguage === 'es' ? 'es' : 'en', title)),
  };
});


import FeatureRoute from '../../app/feature/[key]';
import { FeatureScreen } from './FeatureScreen';
import WorkScreen from './WorkScreen';

const live = {
  mode: 'authenticated', session: { access_token: ['jwt', 'e30', 'none'].join('.'), user: { id: 'member-a' } }, memberLanguage: 'en', organizationID: 'org-a',
  authorizedRoles: ['member'], chapterRoles: ['member'], organizationRoles: [], staffRoleChoices: [],
  chapterMemberships: [{ chapterID: 'chapter-a', selected: true }],
  captureAuthenticatedSessionGuard: () => () => true,
  captureAccountSessionGuard: () => () => true,
};
const memberCase = {
  id: 'case-member-1', reference: 'GR-2026-41960', title: 'Overtime assignment out of order', deadline: null,
  caseType: 'Pay', step: 'Step 1', status: 'Active', updatedAt: '2026-11-10T14:00:00Z',
};
const chapterCase = { id: 'case-staff-1', reference: 'GR-2026-81524', title: 'Discipline · Arbitration', status: 'active', updatedAt: '2026-11-10T14:00:00Z' };

// #12813: Work shows six desks at first; "All desks" opens the rest.
async function openAllDesks(): Promise<void> {
  const all = exposedElements(screen!.container).find((element) => /^(All desks|Todas las áreas) \(\d+\)$/.test(element.getAttribute('aria-label') ?? element.textContent ?? ''));
  if (all) await press(all);
}

let screen: Rendered | null = null;
beforeEach(() => {
  vi.clearAllMocks();
  port.caseTypes = null;
  port.params = {};
  port.chapterCases.mockResolvedValue([chapterCase]);
  port.moreCases = false;
  port.earlierCases.mockReset();
  port.dueRequests.mockReset().mockResolvedValue({ rows: [], truncated: false });
  port.unassigned.mockReset().mockResolvedValue({ rows: [], capped: false });
  port.activeCases.mockResolvedValue({ rows: [chapterCase], capped: false });
  port.deadlines.mockResolvedValue([]);
  port.caseload.mockResolvedValue({ rows: [{ id: 'case-desk-1', reference: 'GR-2026-55210', title: 'Shift swap refused', status: 'active' }], total: 1, nextCursor: null });
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

// #15869: + and My work open a case through this link.
it('opens My issues with the form open from its link, and spends the link', async () => {
  const here = { chapterID: 'chapter-a', organizationID: 'org-a', selected: true };
  port.app = { ...live, confirmedMembershipScope: [here], sessionRestrictionPending: false,
    dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [memberCase] } };
  port.params = OPEN_CASE_LINK.params;
  screen = await render(h(FeatureRoute));
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(port.setParams.mock.calls).toEqual([[{ add: undefined }]]);
  expect(screen.container.querySelector('[role="dialog"]')).not.toBeNull();
  await screen.unmount();
  // The page by itself keeps the form shut.
  port.setParams.mockClear();
  port.params = { key: 'cases' };
  screen = await render(h(FeatureRoute));
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(exposedNames(screen.container)).toContain('Open an issue');
  expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  expect(port.setParams).not.toHaveBeenCalled();
});

it.each([
  { platform: 'ios', language: 'en', olderLabel: 'Load older issues', error: 'Older issues could not be loaded.' },
  { platform: 'android', language: 'es', olderLabel: 'Cargar asuntos anteriores', error: 'No se pudieron cargar los asuntos anteriores.' },
])('loads the worker’s older issues on $platform in $language', async ({ platform, language, olderLabel, error }) => {
  setPlatform(platform === 'ios' ? 'ios' : 'android');
  const recent = Array.from({ length: 200 }, (_, index) => ({
    ...memberCase, id: `case-${index}`, reference: `GR-2026-${index}`,
  }));
  const older = { ...memberCase, id: 'older-own-case', reference: 'GR-2025-001', title: 'Unpaid travel time', updatedAt: '2025-12-09T17:00:00Z' };
  const dashboard = { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: recent };
  port.app = { ...live, memberLanguage: language, dashboard };
  port.olderCases.mockReset().mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ cases: [older], earlierCursor: null });

  screen = await render(h(FeatureScreen, { featureKey: 'cases' }));
  await press(getExposed(screen.container, olderLabel));
  expect(screen.container.textContent).toContain(error);
  expect(screen.container.textContent).toContain('GR-2026-199');
  await press(getExposed(screen.container, olderLabel));
  expect(port.olderCases).toHaveBeenNthCalledWith(2, 'member-a', { id: 'case-199', updatedAt: memberCase.updatedAt });

  await press(getExposed(screen.container, /^.*GR-2025-001.*$/));
  expect(port.push).toHaveBeenCalledWith('/issue/older-own-case');
  expect(exposedNames(screen.container)).not.toContain(olderLabel);
  port.app = { ...port.app, dashboard: { ...dashboard, cases: recent.map(item => ({ ...item })) } };
  await screen.rerender(h(FeatureScreen, { featureKey: 'cases' }));
  expect(screen.container.textContent).toContain('Unpaid travel time');
  expect(exposedNames(screen.container)).not.toContain(olderLabel);
  const newlyUpdated = { ...recent[0]!, id: 'new-case', updatedAt: '2026-12-01T12:00:00Z' };
  port.app = { ...port.app, dashboard: { ...dashboard, cases: [newlyUpdated, ...recent.slice(0, -1)] } };
  await screen.rerender(h(FeatureScreen, { featureKey: 'cases' }));
  expect(screen.container.textContent).not.toContain('Unpaid travel time');
  expect(exposedNames(screen.container)).toContain(olderLabel);
});

it('retries the missing deadlines on an open older page and keeps its continuation', async () => {
  const recent = Array.from({ length: 200 }, (_, index) => ({
    ...memberCase, id: `case-${index}`, reference: `GR-2026-${index}`,
  }));
  const older = { ...memberCase, id: 'older-active', reference: 'GR-2025-001', title: 'Unpaid travel time',
    updatedAt: '2025-12-09T17:00:00Z', stepNameUnavailable: true };
  const healthy = { ...older, id: 'older-closed', reference: 'GR-2025-002', title: 'Resolved travel claim',
    status: 'resolved', stepNameUnavailable: false };
  const earlierCursor = { id: healthy.id, updatedAt: healthy.updatedAt };
  const dashboard = { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: recent };
  const refresh = vi.fn(async () => {
    port.app.dashboard = { ...dashboard, cases: recent.map(item => ({ ...item })) };
    await screen?.rerender(h(FeatureScreen, { featureKey: 'cases' }));
  });
  port.app = { ...live, dashboard, refresh };
  port.olderCases.mockReset()
    .mockResolvedValueOnce({ cases: [older, healthy], earlierCursor })
    .mockResolvedValueOnce({ cases: [], earlierCursor: null });
  port.refreshedCaseProjections.mockReset().mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([{ ...older, deadline: '2026-12-22', stepNameUnavailable: false }]);

  screen = await render(h(FeatureScreen, { featureKey: 'cases' }));
  await press(getExposed(screen.container, 'Load older issues'));
  expect(screen.container.textContent).toContain('Issue step names could not be loaded.');
  await press(getExposed(screen.container, 'Try again'));
  expect(screen.container.textContent).toContain('Issue step names could not be loaded.');
  expect(port.refreshedCaseProjections).toHaveBeenCalledExactlyOnceWith('member-a', [older.id]);
  await press(getExposed(screen.container, 'Try again'));
  expect(screen.container.textContent).not.toContain('Issue step names could not be loaded.');
  expect(port.refreshedCaseProjections).toHaveBeenNthCalledWith(2, 'member-a', [older.id]);
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalledWith('user-refresh');
  expect(getExposed(screen.container, /GR-2025-001/).textContent).toContain('Dec 22, 2026');
  expect(screen.container.textContent).toContain(healthy.title);
  await press(getExposed(screen.container, 'Load older issues'));
  expect(port.olderCases).toHaveBeenNthCalledWith(2, 'member-a', earlierCursor);
});

it.each([
  ['en', 'Issue step names could not be loaded.', 'Try again', 'Nov 18, 2026'],
  ['es', 'No se pudieron cargar los nombres de los pasos de tus asuntos.', 'Intentar de nuevo', '18 nov 2026'],
])('announces missing step deadlines without hiding My issues in %s', async (language, message, retry, caseDate) => {
  const item = { ...memberCase, deadline: '2026-11-18', stepNameUnavailable: true };
  const member = { id: 'member-a', chapterID: 'chapter-a', language };
  const refresh = vi.fn(async () => {
    port.app.dashboard = { member, cases: [{ ...item, stepNameUnavailable: false }] };
    await screen?.rerender(h(FeatureScreen, { featureKey: 'cases' }));
  });
  port.app = { ...live, memberLanguage: language, dashboard: { member, cases: [item] }, refresh };
  screen = await render(h(FeatureScreen, { featureKey: 'cases' }));
  expect(screen.container.querySelector('[aria-live="polite"]')?.textContent).toBe(message);
  expect(screen.container.textContent).toContain(caseDate);
  await press(getExposed(screen.container, retry));
  expect(refresh).toHaveBeenCalledExactlyOnceWith('user-refresh');
  expect(screen.container.querySelector('[aria-live="polite"]')).toBeNull();
  expect(screen.container.textContent).toContain(caseDate);
});

// #16739: the row falls back to "Step name unavailable"; the page says why and asks again.
it.each([
  ['en', 'Issue step names could not be loaded.', 'Try again', 'Step name unavailable'],
  ['es', 'No se pudieron cargar los nombres de los pasos de tus asuntos.', 'Intentar de nuevo', 'Nombre del paso no disponible'],
])('says on My issues that step names were not read, on the first and on an older page, in %s', async (language, message, retry, unnamed) => {
  const recent = Array.from({ length: 200 }, (_, index) => ({ ...memberCase, id: `case-${index}`, reference: `GR-2026-${index}` }));
  const older = { ...memberCase, id: 'older', reference: 'GR-2025-001', step: 'step_1', status: 'resolved', updatedAt: '2025-12-09T17:00:00Z', stepNameUnavailable: true };
  const dashboard = { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: [{ ...recent[0]!, step: 'step_1', stepNameUnavailable: true }, ...recent.slice(1)] };
  const refresh = vi.fn(async () => {
    port.app.dashboard = { ...dashboard, cases: [{ ...recent[0]!, step: 'step_1', stepLabel: 'Meet the director' }, ...recent.slice(1)] };
    await screen?.rerender(h(FeatureScreen, { featureKey: 'cases' }));
  });
  port.app = { ...live, memberLanguage: language, dashboard, refresh };
  port.olderCases.mockReset().mockResolvedValueOnce({ cases: [older], earlierCursor: null });
  port.refreshedCaseProjections.mockReset().mockResolvedValueOnce([{ ...older, stepNameUnavailable: undefined, stepLabel: 'Meet the board' }]);
  const told = () => screen!.container.querySelector('[aria-live="polite"]')?.textContent;

  screen = await render(h(FeatureScreen, { featureKey: 'cases' }));
  expect(told()).toBe(message);
  expect(getExposed(screen.container, /GR-2026-0\b/).textContent).toContain(unnamed);
  await press(getExposed(screen.container, retry));
  expect(told()).toBeUndefined();
  expect(getExposed(screen.container, /GR-2026-0\b/).textContent).toContain('Meet the director');
  await press(getExposed(screen.container, language === 'es' ? /asuntos anteriores/i : 'Load older issues'));
  expect(told()).toBe(message);
  await press(getExposed(screen.container, retry));
  expect(port.refreshedCaseProjections).toHaveBeenCalledExactlyOnceWith('member-a', [older.id]);
  expect(told()).toBeUndefined();
  expect(getExposed(screen.container, /GR-2025-001/).textContent).toContain('Meet the board');
});

describe.each(['ios', 'android'] as const)('a pressed issue row opens its issue on %s', (os) => {
  it.each([['Issue work', 'steward', 'steward'], ['Issue queue', 'coordinator', 'coordinator']] as const)('in the staff %s list', async (_list, featureKey, role) => {
    setPlatform(os);
    port.app = { ...live, authorizedRoles: [role], chapterRoles: [role],
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [] } };
    screen = await render(h(FeatureScreen, { featureKey }));
    // The Case queue reads its active cases once the chapter's list is in.
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(port.chapterCases).toHaveBeenCalledWith('chapter-a');
    // Record 12812 (ios-steward-048): the stored status 'active' is read by its label.
    await press(getExposed(screen.container, caseRowAccessibilityLabel(chapterCase.reference, ['Active', chapterCase.title, 'Updated Nov 10, 2026 · 9:00 AM ET'])));
    expect(port.push).toHaveBeenCalledTimes(1);
    expect(port.push).toHaveBeenCalledWith('/issue/case-staff-1');
  });

  it('uses Spanish for the visible and spoken issue update time', async () => {
    setPlatform(os);
    port.app = { ...live, authorizedRoles: ['steward'], chapterRoles: ['steward'], memberLanguage: 'es',
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'es' }, cases: [] } };
    screen = await render(h(FeatureScreen, { featureKey: 'steward' }));
    const prefix = 'Actualizado: 10 nov 2026';
    expect(screen.container.textContent).toContain(prefix);
    expect(exposedNames(screen.container).some((name) => name.includes(prefix))).toBe(true);
  });

  it('localizes Campaign lead issue cards and keeps an authorized topic as written', async () => {
    setPlatform(os);
    port.app = { ...live, memberLanguage: 'es', authorizedRoles: ['coordinator'], chapterRoles: ['coordinator'],
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'es' }, cases: [] } };
    const neutral = { ...chapterCase, title: null, caseType: 'Scheduling', step: 'Intake' };
    const withTopic = { ...chapterCase, id: 'case-topic', reference: 'GR-2', title: 'Safety', caseType: 'Scheduling', step: 'Intake' };
    port.activeCases.mockResolvedValue({ rows: [neutral, withTopic], capped: false });
    screen = await render(h(FeatureScreen, { featureKey: 'coordinator' }));
    const names = exposedNames(screen.container);
    const localized = names.find((name) => name.startsWith(`${neutral.reference},`));
    expect(localized).toContain('Activo, Horarios · Recepción, Actualizado:');
    expect(names.find((name) => name.startsWith(`${withTopic.reference},`))).toContain('Activo, Safety, Actualizado:');
    const card = getExposed(screen.container, localized ?? '');
    expect(card.textContent).toContain('Horarios · Recepción');
    await press(card);
    expect(port.push).toHaveBeenCalledExactlyOnceWith('/issue/case-staff-1');
  });

  // #11607 (#12233): a steward can type a rights category's words
  // as a free-text case step. The rights labels are translated only through
  // their own keys, so a Spanish queue row keeps the entered step as typed.
  it('keeps a typed issue step that matches a rights category as written on a Spanish queue row', async () => {
    setPlatform(os);
    port.app = { ...live, memberLanguage: 'es', authorizedRoles: ['coordinator'], chapterRoles: ['coordinator'],
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'es' }, cases: [] } };
    const harassment = { ...chapterCase, title: null, caseType: 'Scheduling', step: 'Harassment' };
    const pip = { ...chapterCase, id: 'case-pip', reference: 'GR-3', title: null, caseType: 'Scheduling', step: 'PIP / Accuracy Notice' };
    port.activeCases.mockResolvedValue({ rows: [harassment, pip], capped: false });
    screen = await render(h(FeatureScreen, { featureKey: 'coordinator' }));
    const names = exposedNames(screen.container);
    expect(names.find((name) => name.startsWith(`${harassment.reference},`))).toContain('Activo, Horarios · Harassment, Actualizado:');
    expect(names.find((name) => name.startsWith(`${pip.reference},`))).toContain('Activo, Horarios · PIP / Accuracy Notice, Actualizado:');
    expect(screen.container.textContent).toContain('Horarios · Harassment');
    expect(screen.container.textContent).not.toContain('Acoso');
    expect(screen.container.textContent).not.toContain('Aviso de exactitud');
  });

  // Ledger 1021 and #12233: a typed step that equals an app
  // label ("Safety") or a rights key stays as entered; an app-known stage is
  // still named in Spanish.
  it('keeps any typed issue step outside the app stages as written on a Spanish queue row', async () => {
    setPlatform(os);
    port.app = { ...live, memberLanguage: 'es', authorizedRoles: ['coordinator'], chapterRoles: ['coordinator'],
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'es' }, cases: [] } };
    const safety = { ...chapterCase, title: null, caseType: 'Scheduling', step: 'Safety' };
    const key = { ...chapterCase, id: 'case-key', reference: 'GR-4', title: null, caseType: 'Scheduling', step: 'rights.category.harassment' };
    const stage = { ...chapterCase, id: 'case-stage', reference: 'GR-5', title: null, caseType: 'Scheduling', step: 'Arbitration' };
    port.activeCases.mockResolvedValue({ rows: [safety, key, stage], capped: false });
    screen = await render(h(FeatureScreen, { featureKey: 'coordinator' }));
    const names = exposedNames(screen.container);
    expect(names.find((name) => name.startsWith(`${safety.reference},`))).toContain('Activo, Horarios · Safety, Actualizado:');
    expect(names.find((name) => name.startsWith(`${key.reference},`))).toContain('Activo, Horarios · rights.category.harassment, Actualizado:');
    expect(names.find((name) => name.startsWith(`${stage.reference},`))).toContain('Activo, Horarios · Arbitraje, Actualizado:');
    expect(screen.container.textContent).not.toContain('Seguridad');
    expect(screen.container.textContent).not.toContain('Acoso');
  });

  it('in the committee desk caseload', async () => {
    setPlatform(os);
    port.app = { ...live, authorizedRoles: ['steward'], chapterRoles: ['steward'], chosenStaffRole: 'steward',
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [] } };
    screen = await render(h(FeatureScreen, { featureKey: 'steward-caseload' }));
    await act(async () => { await Promise.resolve(); });
    expect(port.caseload).toHaveBeenCalledWith('member-a', null);
    // #12816 (ios-admin-231, android-advisor-254): the card ends in a chevron.
    expect(screen.container.querySelectorAll('[data-testid="case-row-chevron"]').length).toBeGreaterThan(0);
    await press(getExposed(screen.container, caseRowAccessibilityLabel('GR-2026-55210', ['Shift swap refused', 'Active'])));
    expect(port.push).toHaveBeenCalledTimes(1);
    expect(port.push).toHaveBeenCalledWith('/issue/case-desk-1');
  });

  // #14158: a case handed over while its own screen was open is gone on coming back.
  it('reads the committee member caseload again on coming back, with the rows in place until then', async () => {
    setPlatform(os);
    port.app = { ...live, authorizedRoles: ['steward'], chapterRoles: ['steward'], chosenStaffRole: 'steward',
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [] } };
    const row = (id: string, reference: string) => ({ id, reference, title: 'Shift swap refused', status: 'active' });
    port.caseload.mockResolvedValue({ rows: [row('case-1', 'GR-2026-1'), row('case-2', 'GR-2026-2')], total: 2, nextCursor: null });
    screen = await render(h(FeatureScreen, { featureKey: 'steward-caseload' }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.container.textContent).toContain('GR-2026-1');
    let answer = (_page: unknown) => {};
    port.caseload.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const reads = port.caseload.mock.calls.length;
    await act(async () => { port.comeBack(); });
    expect(port.caseload.mock.calls.length).toBe(reads + 1);
    expect(screen.container.textContent).toContain('GR-2026-1');
    await act(async () => { answer({ rows: [row('case-2', 'GR-2026-2')], total: 1, nextCursor: null }); });
    expect(screen.container.textContent).not.toContain('GR-2026-1');
    expect(screen.container.textContent).toContain('GR-2026-2');
  });

  it('says that the caseload could not be read again, also when it was empty before', async () => {
    setPlatform(os);
    port.app = { ...live, authorizedRoles: ['steward'], chapterRoles: ['steward'], chosenStaffRole: 'steward',
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [] } };
    port.caseload.mockResolvedValue({ rows: [], total: 0, nextCursor: null });
    screen = await render(h(FeatureScreen, { featureKey: 'steward-caseload' }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.container.textContent).toContain('No issues assigned');
    port.caseload.mockRejectedValue(new Error('offline'));
    await act(async () => { port.comeBack(); });
    expect(screen.container.textContent).not.toContain('No issues assigned');
    // Coming back once more: loading, not the empty line, until that read answers.
    let fail = (_reason: unknown) => {};
    port.caseload.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    await act(async () => { port.comeBack(); });
    expect(screen.container.textContent).toContain('Loading your caseload');
    expect(screen.container.textContent).not.toContain('No issues assigned');
    await act(async () => { fail(new Error('offline')); });
    expect(screen.container.textContent).not.toContain('No issues assigned');
    port.caseload.mockResolvedValue({ rows: [{ id: 'case-3', reference: 'GR-2026-3', title: 'Shift swap refused', status: 'active' }], total: 1, nextCursor: null });
    await press(getExposed(screen.container, 'Try again'));
    expect(screen.container.textContent).toContain('GR-2026-3');
  });

  it('speaks an unknown issue status in Spanish in the committee member caseload', async () => {
    setPlatform(os);
    port.app = { ...live, memberLanguage: 'es', authorizedRoles: ['steward'], chapterRoles: ['steward'],
      chosenStaffRole: 'steward', dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'es' }, cases: [] } };
    port.caseload.mockResolvedValue({ rows: [{ id: 'case-desk-1', reference: 'GR-2026-55210',
      title: 'Shift swap refused', status: 'awaiting_member' }], total: 1, nextCursor: null });
    screen = await render(h(FeatureScreen, { featureKey: 'steward-caseload' }));
    expect(screen.container.textContent).toContain('Estado desconocido');
    expect(screen.container.textContent).not.toContain('awaiting_member');
  });

  // #9496: an untitled case names its type the organization's way.
  it.each([
    { language: 'en', line: 'Performance evaluation · Intake' },
    // Ledger 1176: the app-known stage reads in Spanish too.
    { language: 'es', line: 'Evaluación · Recepción' },
  ])('names an untitled issue by the organization type in the committee member caseload ($language)', async ({ language, line }) => {
    setPlatform(os);
    port.app = { ...live, memberLanguage: language, authorizedRoles: ['steward'], chapterRoles: ['steward'], chosenStaffRole: 'steward',
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: [] } };
    port.caseTypes = [{ key: 'Evaluation', labelEn: 'Performance evaluation', labelEs: 'Evaluación', active: true }];
    port.caseload.mockResolvedValue({ rows: [{ id: 'case-desk-2', reference: 'GR-2026-55211', title: 'Evaluation · Intake',
      neutralTitle: true, caseType: 'Evaluation', step: 'Intake', status: 'active' }], total: 1, nextCursor: null });
    screen = await render(h(FeatureScreen, { featureKey: 'steward-caseload' }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.container.textContent).toContain(line);
  });

  it('in the Work tab issue list', async () => {
    setPlatform(os);
    port.app = { ...live, authorizedRoles: ['steward'], chapterRoles: ['steward'], refreshing: false, refresh: vi.fn(),
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [memberCase] } };
    screen = await render(h(WorkScreen));
    // #13579 area 1: the case is a quiet row in My work's one list; it opens
    // the case, and speaks its reference though the row does not show it.
    await press(getExposed(screen.container, `Issue ${memberCase.reference}, ${memberCase.title}, Step 1`));
    expect(port.push).toHaveBeenCalledTimes(1);
    expect(port.push).toHaveBeenCalledWith('/issue/case-member-1');
  });

  it.each<['en' | 'es', string | undefined, string, string]>([
    ['en', undefined, 'Campaign hub', 'Open Campaign hub'],
    ['es', undefined, 'Centro de la campaña', 'Abrir Centro de la campaña'],
  ])('uses the campaign screen name in Work (%s, term %s)', async (language, chapterTerm, title, action) => {
    setPlatform(os);
    port.app = { ...live, memberLanguage: language, chapterTerm, authorizedRoles: ['steward'], chapterRoles: ['steward'],
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: [] } };
    screen = await render(h(WorkScreen));
    await openAllDesks();
    const shortcut = getExposed(screen.container, action);
    expect(shortcut.textContent).toContain(title);
    await press(shortcut);
    expect(port.push).toHaveBeenCalledExactlyOnceWith('/feature/chapter');
  });

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Shop notices', 'Open Shop notices', 'Write and send a notice to your shop. Unread notices can appear on Home.'],
    ['es', 'Avisos de la campaña', 'Abrir Avisos de la campaña', 'Escribe y envía un aviso a tu campaña. Los avisos sin leer pueden aparecer en Inicio.'],
  ])('uses the same notices name in Work and at its destination (%s)', async (language, title, action, description) => {
    setPlatform(os);
    port.app = { ...live, memberLanguage: language, chapterTerm: 'Shop', authorizedRoles: ['admin'], chapterRoles: ['admin'],
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: [] } };
    screen = await render(h(WorkScreen));
    const shortcut = getExposed(screen.container, action);
    expect(shortcut.textContent).toContain(description);
    await press(shortcut);
    expect(port.push).toHaveBeenCalledExactlyOnceWith('/feature/chapter-notices');
    await screen.rerender(h(FeatureScreen, { featureKey: 'chapter-notices', chapterLabel: language === 'en' ? 'Shop' : undefined }));
    expect(screen.container.querySelector('h1')?.textContent).toBe(title);
  });

  it.each<['en' | 'es', [string, string, string][]]>([
    ['en', [
      ['Open Operations health', '/feature/operations', 'Review recent organization activity and see when scheduled tasks last ran.'],
      ['Open Connected services', '/feature/integrations', 'Optional connections stay unset until your organization sets them up.'],
      ['Open Organization analytics', '/feature/analytics', 'Organization-safe totals. Empty until a snapshot exists.'],
      ['Open Campaign agreements', '/feature/partners', 'Two-sided requests between campaigns, signatures, bounded sharing, and closure.'],
      ['Open Health portfolio', '/feature/chapter-health', 'Privacy-safe drivers, dated trends, and coaching follow-up.'],
    ]],
    ['es', [
      ['Abrir Estado operativo', '/feature/operations', 'Revisa la actividad reciente de la organización y consulta cuándo se ejecutaron por última vez las tareas programadas.'],
      ['Abrir Servicios conectados', '/feature/integrations', 'Las conexiones opcionales quedan sin configurar hasta que tu organización las configure.'],
      ['Abrir Analítica de la organización', '/feature/analytics', 'Totales seguros para la organización. Vacío hasta que exista una instantánea.'],
      ['Abrir Acuerdos entre campañas', '/feature/partners', 'Solicitudes entre dos campañas, firmas, intercambio limitado y cierre.'],
      ['Abrir Panorama de salud', '/feature/chapter-health', 'Factores que protegen la privacidad, tendencias con fecha y seguimiento de orientación.'],
    ]],
  ])('describes staff tools in plain language on Work in %s', async (language, cards) => {
    setPlatform(os);
    port.app = { ...live, memberLanguage: language, authorizedRoles: ['admin'], chapterRoles: ['admin'], organizationRoles: ['admin'],
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: [] } };
    screen = await render(h(WorkScreen));
    await openAllDesks();

    for (const [action, destination, description] of cards) {
      const shortcut = getExposed(screen.container, action);
      expect.soft(shortcut.textContent).toContain(description);
      await press(shortcut);
      expect(port.push).toHaveBeenLastCalledWith(destination);
    }
  });

  // #14909: the case tools sit under their own Cases heading, placed first;
  // People keeps the member desks.
  it.each<['en' | 'es', string[], string[], string[]]>([
    ['en', ['Issues', 'People'], ['Active issues', 'Follow-up dates', 'Issue progress'], ['Worker questions']],
    ['es', ['Asuntos', 'Personas'], ['Asuntos activos', 'Fechas de seguimiento', 'Avance de los asuntos'], ['Preguntas de los trabajadores']],
  ])('puts the issue tools first under Issues on Work (%s)', async (language, headings, caseDesks, peopleDesks) => {
    setPlatform(os);
    port.app = { ...live, memberLanguage: language, authorizedRoles: ['coordinator'], chapterRoles: ['coordinator'],
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: [] } };
    screen = await render(h(WorkScreen));
    // The coordinator's own desk and four case tools leave the People desk among the first six.
    expect(getExposed(screen.container, language === 'en' ? 'Open People' : 'Abrir Personas')).toBeTruthy();
    await openAllDesks();
    const deskHeadings = [...screen.container.querySelectorAll('[role="heading"]')].filter((heading) => ['Issues', 'Asuntos', 'People', 'Personas', 'Communication', 'Comunicación', 'Organization', 'Organización'].includes(heading.textContent ?? ''));
    expect(deskHeadings.map((heading) => heading.textContent).slice(0, 2)).toEqual(headings);
    const [cases, people] = deskHeadings.map((heading) => heading.parentElement?.textContent ?? '');
    for (const desk of caseDesks) {
      expect(cases).toContain(desk);
      expect(people).not.toContain(desk);
    }
    for (const desk of peopleDesks) {
      expect(people).toContain(desk);
      expect(cases).not.toContain(desk);
    }
    // Only the eight case desks are Cases; the casework hub stays under Organization.
    expect(cases).not.toContain(language === 'en' ? 'Issue work hub' : 'Centro de asuntos');
  });

  // Each desk under its own name.
  type DeskHat = 'advisor' | 'vp';
  const deskHats: readonly DeskHat[] = ['advisor', 'vp'];
  const deskActions: Record<'en' | 'es', Record<DeskHat, string>> = {
    en: { advisor: 'Open Campaign health', vp: 'Open Campaign overview' },
    es: { advisor: 'Abrir Salud de la campaña', vp: 'Abrir Resumen de liderazgo' },
  };
  it.each<['en' | 'es']>([['en'], ['es']])('describes the Advisor and campaign chair desk shortcuts in %s', async (language) => {
    setPlatform(os);
    for (const hat of deskHats) {
      const action = deskActions[language][hat];
      port.app = { ...live, memberLanguage: language, authorizedRoles: [hat], chapterRoles: [hat],
        dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: [] } };
      if (screen) await screen.rerender(h(WorkScreen));
      else screen = await render(h(WorkScreen));
      const shortcut = getExposed(screen.container, action);
      const { nativeCatalogLabel } = await import('../lib/nativeUiCopy');
      const { STAFF_HAT_FUNCTIONS } = await import('../lib/hatFunctions');
      expect.soft(shortcut.textContent).toContain(nativeCatalogLabel(language, STAFF_HAT_FUNCTIONS[hat].find((item) => item.key === hat)?.blurb ?? ''));
      await press(shortcut);
      expect(port.push).toHaveBeenLastCalledWith(`/feature/${hat}`);
    }
  });

  it.each<['en' | 'es', string, string]>([
    ['en', 'Resolved', 'Status unavailable'],
    ['es', 'Resuelto', 'Estado no disponible'],
  ])('uses readable labels for stored Work statuses (%s)', async (language, resolvedLabel, unavailableLabel) => {
    setPlatform(os);
    const resolved = { ...memberCase, status: 'resolved' };
    const unfamiliar = { ...memberCase, id: 'case-member-2', reference: 'GR-2026-41961', title: 'Shift change', status: 'future_status' };
    port.app = { ...live, memberLanguage: language,
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: [resolved, unfamiliar] } };
    screen = await render(h(WorkScreen));

    // #13579 area 1: a case that is not active sits under Done, folded at
    // first. A resolved case needs no status word; one the app does not know
    // says so instead of passing as resolved.
    const done = language === 'es' ? 'Listo' : 'Done';
    await press(getExposed(screen.container, `${done}, 2`));
    expect.soft(screen.container.textContent).toContain(unavailableLabel);
    expect.soft(screen.container.textContent).not.toMatch(/future[_ ]status/iu);
    const kind = language === 'es' ? 'Asunto' : 'Issue';
    // #12808: a closed case names its type, not the step it has left.
    const type = language === 'es' ? 'Pago' : 'Pay';
    expect(getExposed(screen.container, `${kind} ${resolved.reference}, ${resolved.title}, ${type}, ${done}`)).toBeTruthy();
    expect(resolvedLabel).toBeTruthy();
    await press(getExposed(screen.container, `${kind} ${unfamiliar.reference}, ${unfamiliar.title}, ${type}, ${unavailableLabel}, ${done}`));
    expect(port.push).toHaveBeenCalledExactlyOnceWith('/issue/case-member-2');
  });

  it('localizes the visible and spoken Work row around the original issue title', async () => {
    setPlatform(os);
    const item = { ...memberCase, status: 'active', caseType: 'Scheduling', step: 'Intake', stepLabel: 'Intake and investigation' };
    port.app = { ...live, memberLanguage: 'es', refreshing: false, refresh: vi.fn(),
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'es' }, cases: [item] } };
    screen = await render(h(WorkScreen));

    // #13579 area 1: the grey line names the kind and the step.
    expect.soft(screen.container.textContent).toContain('Asunto · Recepción e investigación');
    expect(getExposed(screen.container, `Asunto ${item.reference}, ${item.title}, Recepción e investigación`)).toBeTruthy();
    // #13570: the board is chosen in the Display sheet.
    await press(getExposed(screen.container, 'Visualización'));
    await press(getExposed(screen.container, 'Tablero'));
    expect(screen.container.textContent).toContain('Recepción e investigación');
  });

  // #13660: the board shows tasks and cases by stage, one column at a time.
  it('starts the worker Work board at the first stage with an issue', async () => {
    setPlatform(os);
    const intake = { ...memberCase, step: 'Intake' };
    const resolved = { ...memberCase, id: 'case-member-2', reference: 'GR-2026-41961', title: 'Shift change', step: 'Closed', status: 'Resolved' };
    port.app = { ...live, dashboard: { member: { id: 'member-a', language: 'en' }, cases: [intake, resolved] } };
    screen = await render(h(WorkScreen));
    await press(getExposed(screen.container, 'Display'));
    await press(getExposed(screen.container, 'Board'));

    expect(getExposed(screen.container, 'In progress, 1').getAttribute('aria-selected')).toBe('true');
    expect(getExposed(screen.container, 'Done, 1')).toBeTruthy();
    expect(screen.container.querySelector('[data-testid="my-work-column-in_progress"]')?.textContent).toContain(intake.title);
    expect(screen.container.textContent).not.toContain('Shift change');
    expect(screen.container.textContent).not.toContain('Your desks');
    expect(port.caseload).not.toHaveBeenCalled();
    // A member's case card opens the case and offers no move.
    expect(exposedNames(screen.container).some((name) => name.startsWith('Move '))).toBe(false);
    await press(getExposed(screen.container, `Issue ${intake.reference}, ${intake.title}, Intake`));
    expect(port.push).toHaveBeenCalledExactlyOnceWith('/issue/case-member-1');
  });

  it('shows a worker’s reviewed issue in Spanish without naming a staff queue', async () => {
    setPlatform(os);
    const item = { ...memberCase, step: 'step_2', stepLabel: 'Management review' };
    port.app = { ...live, memberLanguage: 'es', dashboard: { member: { id: 'member-a', language: 'es' }, cases: [item] } };
    screen = await render(h(WorkScreen));
    await press(getExposed(screen.container, 'Visualización'));
    await press(getExposed(screen.container, 'Tablero'));

    // A case at a review step sits in Review.
    expect(getExposed(screen.container, 'Revisar, 1').getAttribute('aria-selected')).toBe('true');
    expect(screen.container.querySelector('[data-testid="my-work-column-needs_review"]')?.textContent).toContain(item.title);
    expect(screen.container.textContent).not.toContain('Revisión del comité');
  });

  // #14530: Active cases, Upcoming deadlines, Escalation funnel and By article
  // cited each open their own focused screen, so each is listed once beside
  // the Case queue instead of being hidden as a second name for it.
  it.each<['en' | 'es', string, string[]]>([
    ['en', 'Open Issue queue', ['Open Active issues', 'Open Follow-up dates', 'Open Issue progress']],
    ['es', 'Abrir Cola de asuntos', ['Abrir Asuntos activos', 'Abrir Fechas de seguimiento', 'Abrir Avance de los asuntos']],
  ])('opens the Campaign lead queue under one name in %s', async (language, queue, focused) => {
    setPlatform(os);
    port.app = {
      ...live, memberLanguage: language, authorizedRoles: ['coordinator'], chapterRoles: ['coordinator'],
      refreshing: false, refresh: vi.fn(),
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: [] },
    };
    screen = await render(h(WorkScreen));
    const names = exposedNames(screen.container);
    expect(names.filter((name) => name === queue)).toHaveLength(1);
    for (const name of focused) expect(names.filter((exposed) => exposed === name), name).toHaveLength(1);
    await press(getExposed(screen.container, queue));
    expect(port.push).toHaveBeenCalledExactlyOnceWith('/feature/coordinator');
  });

  it('says a task was created without its title or its list', async () => {
    setPlatform(os);
    port.app = { ...live, refreshing: false, refresh: vi.fn(async () => undefined), error: null, dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [memberCase] } };
    screen = await render(h(WorkScreen));
    await vi.waitFor(() => expect(quickAdd.created).not.toBeNull());
    port.announce.mockClear();
    await act(async () => { quickAdd.created!({ task: { id: 'task-9' }, assigneeId: null, place: 'Organizing', created: true, foundTitle: 'Call Dana' }); });
    expect(screen.container.textContent).toContain('Your task was created in Organizing: Call Dana.');
    expect(port.announce.mock.calls.map((call: unknown[]) => call[0])).toEqual(['Task created.']);
    // #17249: a newer draft that stays is said too, or its Create would sound done.
    port.announce.mockClear();
    await act(async () => { quickAdd.created!({ task: { id: 'task-9' }, assigneeId: null, place: 'Organizing', created: true, foundTitle: 'Call Dana', draftKept: true }); });
    expect(screen.container.textContent).toContain('Your task was created in Organizing: Call Dana. What you typed since then is still in New task.');
    expect(port.announce.mock.calls.map((call: unknown[]) => call[0])).toEqual(['Task created. What you typed since then is still in New task.']);
  });

  // #9463 (M3-5): a failed pull to refresh on the Work tab said nothing while
  // the old list stayed. It now says the list may be out of date, read out
  // through the announcement queue; another failure keeps its own words.
  it('says the Work tab list may be out of date after a pull to refresh fails', async () => {
    setPlatform(os);
    const line = 'Some workspace records may be out of date. Refresh to recheck them.';
    const dashboard = { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [memberCase] };
    const refresh = vi.fn(async () => { port.app = { ...port.app, error: 'Your worker workspace could not be loaded securely. Check your connection and try again.' }; });
    port.app = { ...live, refreshing: false, refresh, error: null, dashboard };
    screen = await render(h(WorkScreen));
    expect(screen.container.textContent).not.toContain(line);
    await act(async () => { (screen!.container.querySelector('[data-pull-refresh]') as HTMLElement).click(); });
    expect(refresh).toHaveBeenCalledTimes(1);
    await screen.rerender(h(WorkScreen));
    expect(screen.container.textContent).toContain(line);
    expect(port.announce).toHaveBeenCalledWith(line);
    port.app = { ...port.app, error: 'The demo is unavailable. Try again.' };
    await screen.rerender(h(WorkScreen));
    expect(screen.container.textContent).toContain('The demo is unavailable. Try again.');
    expect(screen.container.textContent).not.toContain(line);
    port.app = { ...port.app, error: null };
    await screen.rerender(h(WorkScreen));
    expect(screen.container.textContent).not.toContain('The demo is unavailable');
  });

  // The Work tab shows any other failure through
  // the catalogue, and AppProvider's demo sentence had no Spanish entry, so a
  // Spanish reader saw it in English.
  it('says the demo failure in Spanish on the Work tab for a Spanish reader', async () => {
    setPlatform(os);
    const dashboard = { member: { id: 'member-a', chapterID: 'chapter-a', language: 'es' }, cases: [memberCase] };
    port.app = { ...live, memberLanguage: 'es', refreshing: false, refresh: vi.fn(), error: 'The demo is unavailable. Try again.', dashboard };
    screen = await render(h(WorkScreen));
    const spanish = 'La demostración no está disponible. Vuelve a intentarlo.';
    expect(screen.container.textContent).toContain(spanish);
    expect(screen.container.textContent).not.toContain('The demo is unavailable');
    expect(port.announce).toHaveBeenCalledWith(spanish);
  });

  // Tooling ledger 747 (a): AppProvider's session and share-cleanup sentences
  // reach the Work tab through the same catalogue and had no Spanish entry.
  it.each([
    ['Union Ground could not isolate a staged share before changing accounts. Keep protected data locked and try again.',
      'Union Ground no pudo apartar un archivo compartido pendiente antes de cambiar de cuenta. Mantén bloqueados los datos protegidos y vuelve a intentarlo.'],
    ['Union Ground could not isolate a staged share before changing accounts. Sign out, then share it again.',
      'Union Ground no pudo apartar un archivo compartido pendiente antes de cambiar de cuenta. Cierra sesión y vuelve a compartirlo.'],
    ['Union Ground could not confirm your session security. Try again or sign out.',
      'Union Ground no pudo confirmar la seguridad de tu sesión. Vuelve a intentarlo o cierra sesión.'],
    ['Union Ground could not restore your secure session. Sign in again.',
      'Union Ground no pudo restaurar tu sesión segura. Vuelve a iniciar sesión.'],
    ['Union Ground signed out, but local share cleanup is still pending. Keep the app open to retry.',
      'Union Ground cerró la sesión, pero todavía falta borrar los archivos compartidos guardados en este teléfono. Mantén la aplicación abierta para volver a intentarlo.'],
    ['Union Ground signed out, but local attachment cleanup is still pending. Keep the app open to retry.',
      'Union Ground cerró la sesión, pero todavía falta borrar los archivos adjuntos guardados en este teléfono. Mantén la aplicación abierta para volver a intentarlo.'],
  ])('says the session sentence %s in Spanish on the Work tab', async (english, spanish) => {
    setPlatform(os);
    const dashboard = { member: { id: 'member-a', chapterID: 'chapter-a', language: 'es' }, cases: [memberCase] };
    port.app = { ...live, memberLanguage: 'es', refreshing: false, refresh: vi.fn(), error: english, dashboard };
    screen = await render(h(WorkScreen));
    expect(screen.container.textContent).toContain(spanish);
    expect(screen.container.textContent).not.toContain(english);
    expect(port.announce).toHaveBeenCalledWith(spanish);
  });

  it('shows and speaks the Spanish issue type, procedure step and due date in My issues', async () => {
    setPlatform(os);
    const localizedCase = { ...memberCase, title: 'Safety', step: 'step_1', stepLabel: 'Step 1', deadline: '2026-11-18' };
    const customCase = { ...memberCase, id: 'case-member-2', reference: 'GR-2026-41961',
      title: 'Float pool review', caseType: 'General', step: 'open_review', stepLabel: 'Open' };
    port.app = { ...live, memberLanguage: 'es',
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'es' }, cases: [localizedCase, customCase] } };
    screen = await render(h(FeatureScreen, { featureKey: 'cases' }));
    expect(screen.container.textContent).toContain('Los asuntos y sus archivos que puedes abrir.');
    const names = exposedNames(screen.container);
    const translatedName = names.find((name) => name.startsWith(`${localizedCase.reference},`));
    expect(translatedName).toContain('Vencido, Safety, Pago · Paso 1');
    expect(translatedName).toContain('18 nov 2026');
    const card = getExposed(screen.container, translatedName ?? '');
    expect(card.textContent).toContain('Pago · Paso 1');
    expect(card.textContent).not.toContain('Pay · Step 1');
    const customName = caseRowAccessibilityLabel(customCase.reference, ['Activo', customCase.title, 'General · Open']);
    expect(names).toContain(customName);
    expect(getExposed(screen.container, customName).textContent).toContain('General · Open');
    await press(card);
    expect(port.push).toHaveBeenCalledExactlyOnceWith('/issue/case-member-1');
  });

  it('in the worker My issues list', async () => {
    setPlatform(os);
    port.app = { ...live, dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [memberCase] } };
    screen = await render(h(FeatureScreen, { featureKey: 'cases', casesLabel: 'My issues' }));
    expect(getExposed(screen.container, 'My issues')).toBeTruthy();
    await press(getExposed(screen.container, caseRowAccessibilityLabel(memberCase.reference, ['Active', memberCase.title, 'Pay · Step 1'])));
    expect(port.push).toHaveBeenCalledTimes(1);
    expect(port.push).toHaveBeenCalledWith('/issue/case-member-1');
  });


  it('in the committee member desk\'s own "Your issues" list', async () => {
    setPlatform(os);
    port.app = { ...live, mode: 'preview', previewHat: 'steward', previewDesk: null, authorizedRoles: ['steward'], chapterRoles: ['steward'],
      dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [memberCase], conversations: [] } };
    screen = await render(h(FeatureScreen, { featureKey: 'steward' }));
    await press(getExposed(screen.container, caseRowAccessibilityLabel(memberCase.reference, [memberCase.title, 'Pay · Step 1'])));
    expect(port.push).toHaveBeenCalledTimes(1);
    expect(port.push).toHaveBeenCalledWith('/issue/case-member-1');
  });
});

// #16739: a Steward may read only the cases they hold, a Grievance coordinator every case of the chapter.
// Whoever holds both reads the Casework desk by both, also while they look through the Steward role alone.
describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('the Committee desk after the campaign lead role ended (%s, %s)', (platform, language) => {
  const mine = { ...chapterCase, id: 'mine', reference: 'GR-2026-00001', title: 'Shift swap refused' };
  const theirs = { ...chapterCase, id: 'theirs', reference: 'GR-2026-00002', title: 'Overtime of Hoa Dinh' };
  const older = { ...chapterCase, id: 'older', reference: 'GR-2025-00003', title: 'Warning of Ana Ruiz' };
  const request = { id: 'request-1', caseId: 'theirs', reference: 'GR-2026-00002', caseType: 'Pay', step: 'Step 1', title: null, topicShown: false, asked: 'The time cards of Hoa Dinh', dueOn: '2026-12-30', overdue: true };
  const closed = ['GR-2026-00002', 'GR-2025-00003', 'Hoa Dinh', 'Ana Ruiz'];
  const failed = language === 'es' ? 'No se cargaron los asuntos de la campaña. Inténtalo de nuevo.' : 'The campaign’s issues didn’t load. Try again.';
  const again = nativeUiText(language)('Try again');
  const loadOlder = language === 'es' ? 'Cargar asuntos anteriores' : 'Load older issues';
  const reads = { dashboard: true, memberships: true, staff: true };
  const app = (held: string[], more: Record<string, unknown> = {}) => ({
    ...live, memberLanguage: language, authorizedRoles: ['steward'], chapterRoles: ['steward'], staffRoleChoices: held.length > 1 ? held : [], chosenStaffRole: held.length > 1 ? 'steward' : null,
    confirmedMembershipScope: [{ chapterID: 'chapter-a', organizationID: 'org-a' }], resumeDraftReads: reads,
    dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: [] }, ...more,
  });
  const both = ['coordinator', 'steward'];
  const page = () => screen!.container.textContent ?? '';
  // Every commit as a person could read it.
  const commits: string[] = [];
  const desk = () => h(Profiler, { id: 'desk', onRender: () => { if (screen) commits.push(page()); } }, h(FeatureScreen, { featureKey: 'steward' }));
  const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  const redraw = async (next: Record<string, unknown>) => { port.app = next; commits.length = 0; await screen!.rerender(desk()); await settle(); };
  const never = () => { for (const words of closed) { expect(page()).not.toContain(words); for (const commit of commits) expect(commit).not.toContain(words); } };
  const open = async () => {
    setPlatform(platform);
    port.moreCases = true;
    port.chapterCases.mockResolvedValue([mine, theirs]);
    port.earlierCases.mockResolvedValue({ rows: [older], next: null });
    port.dueRequests.mockResolvedValue({ rows: [request], truncated: false });
    port.app = app(both);
    screen = await render(desk());
    await settle();
    await press(getExposed(screen.container, loadOlder));
    await settle();
    for (const words of [...closed, mine.reference]) expect(page()).toContain(words);
    port.moreCases = false;
  };

  it('takes the rows away in the same drawing while the new reading is slow, then shows what the committee member may read', async () => {
    await open();
    let answer!: (rows: object[]) => void;
    port.chapterCases.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    port.dueRequests.mockReturnValue(new Promise(() => undefined));
    await redraw(app(['steward']));
    never();
    await act(async () => { answer([mine]); });
    await settle();
    never();
    expect(page()).toContain(mine.reference);
  });

  it('keeps them away when the new reading fails, and Try again reads', async () => {
    await open();
    port.chapterCases.mockRejectedValue(new TypeError('Network request failed'));
    port.dueRequests.mockRejectedValue(new TypeError('Network request failed'));
    await redraw(app(['steward']));
    never();
    expect(page()).toContain(failed);
    port.chapterCases.mockResolvedValue([mine]);
    await press(exposedElements(screen!.container).filter((element) => (element.getAttribute('aria-label') ?? element.textContent) === again).at(-1)!);
    await settle();
    never();
    expect(page()).toContain(mine.reference);
  });

  it('is not filled again by readings that were sent under both roles and answer late', async () => {
    setPlatform(platform);
    const late: ((value: unknown) => void)[] = [];
    const slow = () => new Promise((resolve) => { late.push(resolve); });
    port.chapterCases.mockReturnValueOnce(slow()).mockResolvedValue([mine]);
    port.dueRequests.mockReturnValueOnce(slow()).mockResolvedValue({ rows: [], truncated: false });
    port.app = app(both);
    screen = await render(desk());
    await redraw(app(['steward']));
    await act(async () => { late[0]!([mine, theirs]); late[1]!({ rows: [request], truncated: false }); });
    await settle();
    never();
    expect(page()).toContain(mine.reference);
  });

  // A case nobody holds yet is open to the coordinator, and to a Steward only where the chapter opened case reading to Stewards.
  const signedIn = () => ({
    session: { access_token: ['jwt', btoa(JSON.stringify({ session_id: '02345678-1234-4234-8234-123456789abc' })), 'x'].join('.'), user: { id: 'member-a' } },
    chapterMemberships: [{ chapterID: 'chapter-a', organizationID: 'org-a', selected: true }],
  });
  const waits = { id: 'waits', number: 'GR-2026-00077', title: 'Locker search of Hoa Dinh', caseType: 'Pay', step: 'Step 1', deadline: '2026-12-30' };
  const unassignedGone = () => { for (const words of [waits.number, waits.title]) { expect(page()).not.toContain(words); for (const commit of commits) expect(commit).not.toContain(words); } };
  const openUnassigned = async () => {
    setPlatform(platform);
    port.unassigned.mockResolvedValue({ rows: [waits], capped: false });
    port.app = app(both, signedIn());
    screen = await render(desk());
    await settle();
    for (const words of [waits.number, waits.title]) expect(page()).toContain(words);
    port.unassigned.mockClear();
  };

  it('takes the unassigned issues away in the same drawing, also while the new reading is slow and after it failed', async () => {
    await openUnassigned();
    let lose!: (error: unknown) => void;
    port.unassigned.mockReturnValue(new Promise((_, reject) => { lose = reject; }));
    await redraw(app(['steward'], signedIn()));
    unassignedGone();
    expect(port.unassigned).toHaveBeenCalledTimes(1);
    await act(async () => { lose(new TypeError('Network request failed')); });
    await settle();
    unassignedGone();
  });

  it('shows the unassigned issues a committee member may still read', async () => {
    await openUnassigned();
    await redraw(app(['steward'], signedIn()));
    expect(port.unassigned).toHaveBeenCalledTimes(1);
    expect(page()).toContain(waits.number);
  });

  it('keeps the unassigned issues, and does not read them again, while both roles are held', async () => {
    await openUnassigned();
    await redraw(app(both, { ...signedIn(), dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: [memberCase] } }));
    expect(port.unassigned).not.toHaveBeenCalled();
    expect(page()).toContain(waits.number);
  });

  it('keeps the rows, and reads nothing, while both roles are held: a failed role check, or a refresh', async () => {
    await open();
    port.chapterCases.mockClear();
    port.dueRequests.mockClear();
    await redraw(app(both, { resumeDraftReads: { ...reads, staff: false }, staffRoleChoices: [], chosenStaffRole: null }));
    await redraw(app(both, { dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language }, cases: [memberCase] } }));
    for (const words of [...closed, mine.reference]) expect(page()).toContain(words);
    expect(port.chapterCases).not.toHaveBeenCalled();
    expect(port.dueRequests).not.toHaveBeenCalled();
  });
});
