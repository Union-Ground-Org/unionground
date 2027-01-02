import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import * as React from 'react';
import { AccessibilityInfo, Alert } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { nativeUiText } from '../lib/nativeUiCopy';
import { dayCheckWords } from '../../../../src/lib/i18n/caseDayCheck.js';
import { BUSINESS_SAVED_STALE } from '../lib/businessWriteContinuation';
import { HEALTH_DRIVER_FIELDS } from '../lib/chapterHealth';
import type { OrganizationRegionalFormats } from '../lib/organizationRegionalFormats';
import { nativeCatalogLabel } from '../lib/nativeUiCopy';
import { attachBusinessRpcProvenance } from '../services/businessWriters';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';
import type { MobileHealthChapter } from '../services/supabase';
import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';
import palette from '../theme/palette.json';

// Import the real component normally; native hosts and unrelated feature
// modules are ports. No runtime compilation or dynamic code execution.
const port = vi.hoisted(() => ({
  chapters: [] as MobileHealthChapter[], person: 'member-a', homeChapter: 'chapter-a',
  role: 'admin' as 'admin' | 'advisor' | 'vp' | 'regional_rep', language: 'en' as 'en' | 'es',
  push: vi.fn<(href: string) => void>(),
  focus: vi.fn(), reviewRpc: vi.fn<(name: string) => Promise<{ data: unknown; error: { code: string } | null }>>(),
  appStateListeners: new Set<(state: string) => void>(),
  // The provider's privacy cover, as AppProvider raises it on 'inactive' and
  // 'background' and lowers it after the session check on return.
  covered: false,
  regionalFormats: null as OrganizationRegionalFormats | null,
  proof: 'current' as 'current' | 'unavailable',
}));
// #14696: the decision guide parts open the shared sheet; this screen's guide cases live in their own tests.
vi.mock('../components/DecisionGuideView', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideViewStandIn);
vi.mock('./DecisionGuideEditor', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideEditorStandIn);
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return {
    ...native, AccessibilityInfo: { ...native.AccessibilityInfo, sendAccessibilityEvent: port.focus },
    // A driveable AppState: tests can bring the app back to the foreground.
    AppState: { currentState: 'active', addEventListener: (_type: string, listener: (state: string) => void) => {
      port.appStateListeners.add(listener);
      return { remove: () => { port.appStateListeners.delete(listener); } };
    } },
  };
});
// The form signature pad (#8699) on the live Forms screen draws with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Polyline: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-id' }));
vi.mock('expo-router', () => ({ useFocusEffect: () => undefined, useIsFocused: () => true, useNavigation: () => ({}), useRouter: () => ({ push: port.push }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
// The provider syncs the draft holder on every render; the coaching and
// measurement editors hold their typed work there (#9240 pull request C).
vi.mock('../state/AppProvider', async () => {
  const { syncResumeDraftContext } = await import('../lib/resumeDraftHolder');
  // One session object per person, as the provider holds it: a read keyed on
  // the session (useStaffDeskTrends) runs again only when it changes.
  const sessions = new Map<string, { user: { id: string }; access_token: string }>();
  const sessionOf = (id: string) => sessions.get(id) ?? sessions.set(id, { user: { id }, access_token: 'test-session' }).get(id)!;
  return { useApp: () => {
    const app = { mode: 'authenticated', memberLanguage: port.language, session: sessionOf(port.person), organizationID: 'org-a',
      dashboard: { member: { chapterID: port.homeChapter } }, chapterMemberships: [{ chapterID: port.homeChapter, organizationID: 'org-a', selected: true }],
      privacyCovered: port.covered, regionalFormats: port.regionalFormats,
      authorizedRoles: [port.role], chapterRoles: [port.role], organizationRoles: [], chosenStaffRole: port.role, staffRoleChoices: [port.role],
      resumeDraftReads: { dashboard: true, memberships: true, staff: true } };
    syncResumeDraftContext(app);
    return app;
  } };
});
vi.mock('../services/supabase', () => ({
  // #14659: the Regional desk names the regions it covers.
  loadMobileRegionalCoverage: () => Promise.resolve({ regions: ['Fictional North'], inside: [], chapters: [], more: 0, covers: true }),
  captureSessionWriter: (session: { user?: { id?: string } } | null) => ({ ...stubSessionWriter(
  () => ({ rpc: (name: string) => ({ abortSignal: () => port.reviewRpc(name) }) }), session?.user?.id ?? 'member-a'), check: async () => port.proof }),
  // The shared viewer clock (useSessionViewerTimeZone) reads group zones here.
  createCapturedSessionRpcClient: () => ({ rpc: (name: string) => port.reviewRpc(name) }),
  recordMobileFeaturePageView: vi.fn(),
  loadMobileBallots: vi.fn(async () => []),
  loadMobileHealthPortfolio: vi.fn(async () => port.chapters.map((entry) => ({ ...entry }))),
  addMobileHealthCoaching: vi.fn(async () => undefined),
  recordMobileHealthSnapshot: vi.fn(async () => undefined),
}));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn() } }));
vi.mock('../services/analyticsPreference', () => ({ gatePageViewRecorder: (fn: unknown) => fn, useProductAnalyticsEnabled: () => false }));
vi.mock('../services/observability', () => ({ captureNativeScreen: vi.fn() }));
vi.mock('../services/ssoRelease', () => ({ useSsoReleased: () => false }));
vi.mock('../services/governance', () => ({ loadMobileOfficerRemovalDetails: async () => new Map() }));
vi.mock('../data/useChannels', () => ({}));
vi.mock('../components/ui', async () => {
  const standIn = await import('../testing/uiStandIn');
  type ButtonProps = React.ComponentProps<typeof standIn.Button> & {
    selected?: boolean;
    focusRef?: React.Ref<HTMLButtonElement>;
  };
  return {
    ...standIn,
    Card: ({ children }: React.PropsWithChildren) => <standIn.Card testID="health-card">{children}</standIn.Card>,
    Button: (props: ButtonProps) => {
      const { label, onPress, disabled, selected, focusRef } = props;
      return selected === undefined && !focusRef
        ? <standIn.Button {...props} />
        : React.createElement('button', {
          type: 'button', role: selected === undefined ? 'button' : 'radio', 'aria-label': label,
          'aria-selected': selected, onClick: onPress, disabled, ref: focusRef,
        }, label);
    },
  };
});
vi.mock('../components/AskCompassButton', () => ({}));
vi.mock('../components/TransactionalAction', () => ({}));
vi.mock('../components/CaseRowPressable', () => ({}));
vi.mock('../components/PressableScale', () => ({}));
vi.mock('../components/ChapterVerificationControls', () => ({}));
vi.mock('../components/NumberFlow', () => ({}));
vi.mock('./LiveAppointmentsFeature', () => ({}));
vi.mock('./LiveLivedInScreens', () => ({ LiveSurveyHistory: () => null }));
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
vi.mock('../components/StaffRolePicker', () => ({}));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('./StewardDeskSectionsScreen', () => ({}));

import { FeatureScreen, LiveHealthFeature } from './FeatureScreen';
import { addMobileHealthCoaching, loadMobileHealthPortfolio, recordMobileHealthSnapshot } from '../services/supabase';
import { haptics } from '../services/haptics';
function component(chapter: MobileHealthChapter) {
  port.chapters.splice(0, port.chapters.length, chapter);
  return LiveHealthFeature;
}
const chapter = (fields: Partial<MobileHealthChapter> = {}): MobileHealthChapter => ({
  chapterId: 'chapter-a', chapterName: 'Quillmere campaign', databaseDate: '2026-11-11',
  measuredOn: null, cohortProtected: true, memberCount: null, score: null,
  drivers: null, trend: [], coaching: [], ...fields,
});
let screen: Rendered | null = null;
// Held editor work lives in the module-level draft holder: no test inherits another's.
afterEach(async () => {
  await screen?.unmount(); screen = null;
  port.person = 'member-a'; port.homeChapter = 'chapter-a'; port.role = 'admin'; port.language = 'en';
  port.reviewRpc.mockReset();
  port.appStateListeners.clear();
  port.covered = false; port.proof = 'current'; port.regionalFormats = null;
  setPlatform('ios'); syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
});

// Record 15653 (#15640): the card wrote "Aug 3, 2026" beside
// "3 Aug 2026, 12:31 EDT" for an organization that saved day first.
it.each<['en' | 'es', boolean, string, string, string]>([
  ['en', true, '3 Aug 2026', '1 Jul 2026', '3 Aug 2026, 12:31 EDT'],
  ['es', true, '3 ago 2026', '1 jul 2026', '3 ago 2026, 12:31 EDT'],
  ['en', false, 'Aug 3, 2026', 'Jul 1, 2026', 'Aug 3, 2026, 12:31 PM EDT'],
  ['es', false, '3 ago 2026', '1 jul 2026', '3 ago 2026, 12:31 p. m. EDT'],
])('writes its measurement dates as its recorded time in %s (saved day first: %s)', async (language, dayFirst, measured, earlier, recorded) => {
  port.language = language;
  port.regionalFormats = dayFirst ? { country: 'US', dateOrder: 'DMY', clock: 'h23', weekStart: 1, weekendDays: [6, 7] } : null;
  vi.stubEnv('TZ', 'America/New_York');
  try {
    const Health = component(chapter({
      measuredOn: '2026-08-03', cohortProtected: false, memberCount: 40, score: 70, recordedBy: 'Sam', recordedAt: '2026-08-03T16:31:00Z',
      trend: [{ measuredOn: '2026-07-01', score: 60 }, { measuredOn: '2026-08-03', score: 70 }],
    }));
    screen = await render(<Health title="Campaign health" />);
    const t = nativeUiText(language);
    expect(screen.container.textContent).toContain(`${t('SUMMARY')} · ${measured}`);
    expect(screen.container.textContent).toContain(t('Recorded by {name} · {time}', { name: 'Sam', time: recorded }));
    getExposed(screen.container, t('{date}, score {score}', { date: earlier, score: 60 }));
  } finally {
    port.chapters.length = 0;
    vi.unstubAllEnvs();
  }
});

const selectedMembership = { selected: true, chapterId: 'chapter-a', organizationId: 'org-a', lastSelectedAt: '2025-11-20T15:00:00.000Z' };
const otherMembership = { selected: false, chapterId: 'chapter-b', organizationId: 'org-a', lastSelectedAt: '2025-11-19T15:00:00.000Z' };
const presidentScope = { staffAuthorized: true, organizationId: 'org-a', roles: ['vp'], chapterRoles: [] };
// #14656: a review row names the case by its reference and
// step only; list_vp_case_reviews sends no title, topic or case type.
const reviewRows = (count: number) => Array.from({ length: count }, (_, index) => ({
  caseId: `case-${index}`, caseReference: `CASE-${index}`, caseStep: '',
  reviewedAt: '2025-12-01T02:30:00Z', reviewerName: 'Avery Rivera',
}));
// get_vp_overview's overdue rows: the reference, step and deadline only.
const overdueRows = (count: number) => Array.from({ length: count }, (_, index) => ({
  id: `late-${index}`, reference: `LATE-${index}`, step: 'Step 2', deadline: '2025-11-1' + index,
}));
const emptyOverview = { attention: [], attentionTotal: 0 };

// A name-keyed backend. Each scope read may answer differently before and
// after the review read; `scopes` and `memberships` are consumed in order and
// the last answer repeats.
const releasedZones = { released: true, organization: { timeZone: 'America/Chicago' }, chapters: [{ chapterId: 'chapter-a', timeZone: 'America/Los_Angeles' }] };
function presidentBackend({ reviews = reviewRows(7), scopes = [presidentScope], memberships = [[selectedMembership, otherMembership]], zones = releasedZones as unknown, overview = emptyOverview as unknown }: {
  reviews?: unknown; scopes?: unknown[]; memberships?: unknown[]; zones?: unknown; overview?: unknown;
} = {}) {
  const next = <T,>(list: T[], counter: { n: number }) => list[Math.min(counter.n++, list.length - 1)];
  const scopeReads = { n: 0 }, membershipReads = { n: 0 };
  // The period read (#14680 part b) reaches the apps before its migration; presidentTrends.screen.test.tsx covers it.
  port.reviewRpc.mockImplementation(async (name: string) => name === 'get_vp_desk_trends' ? { data: null, error: { code: 'PGRST202' } } : ({ error: null, data: name === 'get_my_mobile_staff_scope' ? next(scopes, scopeReads)
    : name === 'get_my_chapter_memberships' ? next(memberships, membershipReads)
      : name === 'list_vp_case_reviews' ? reviews
        : name === 'get_vp_overview' ? overview
          : name === 'get_group_time_zones' ? zones
            : null }));
}
const reviewReads = () => port.reviewRpc.mock.calls.filter(([name]) => name === 'list_vp_case_reviews').length;

it.each<['en' | 'es', string, string, string, string, string, string]>([
  ['en', 'Campaign chair reviews', 'Issue reviewed by Avery Rivera', 'Nov 30, 2025', 'Older reviews', 'Newer reviews', 'Page 2 of 2'],
  ['es', 'Revisiones de la Presidencia', 'Asunto revisado por Avery Rivera', '30 nov 2025', 'Revisiones anteriores', 'Revisiones más recientes', 'Página 2 de 2'],
])('shows campaign chair reviews six to a page on Android in %s', async (language, title, attribution, day, older, newer, pageTwo) => {
  setPlatform('android');
  port.role = 'vp';
  port.language = language;
  presidentBackend();

  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  getExposed(screen.container, title);
  const text = () => screen!.container.textContent ?? '';
  expect(text()).toContain(attribution);
  // 02:30 UTC on Dec 1 is the evening of Nov 30 on the chapter's Pacific clock.
  expect(text()).toContain(day);
  expect(text()).toContain('PST');
  expect(text()).toContain('CASE-5');
  expect(text()).not.toContain('CASE-6');
  await press(getExposed(screen.container, older));
  // The page is replaced, as on the website: the newest six are gone.
  expect(text()).toContain('CASE-6');
  expect(text()).not.toContain('CASE-0');
  expect(text()).toContain(pageTwo);
  await press(getExposed(screen.container, newer));
  expect(text()).toContain('CASE-0');
  expect(text()).not.toContain('CASE-6');
  expect(port.reviewRpc.mock.calls.map(([name]) => name).filter((name) => name !== 'get_group_time_zones' && name !== 'get_vp_desk_trends')).toEqual([
    'get_my_mobile_staff_scope', 'get_my_chapter_memberships', 'list_vp_case_reviews', 'get_vp_overview', 'get_my_mobile_staff_scope', 'get_my_chapter_memberships',
  ]);
});

it.each<['en' | 'es', string, string, string, string, string]>([
  ['en', 'Needs exec attention', 'Issues past deadline: 8', 'Issue reference LATE-0', 'Only the issues with the earliest deadlines are listed here.', 'For the issue’s details, ask its campaign lead or the committee member assigned to it.'],
  ['es', 'Requiere atención ejecutiva', 'Asuntos con el plazo vencido: 8', 'Referencia del asunto LATE-0', 'Aquí solo se muestran los asuntos con el plazo más antiguo.', 'Para conocer los detalles del asunto, pregunta a quien sea líder de campaña o miembro del comité de ese asunto.'],
])('shows the overdue count and issue references with who to ask, never a name or title, in %s', async (language, card, count, reference, earliest, ask) => {
  port.role = 'vp';
  port.language = language;
  // An older server's extra keys are ignored.
  const rows = overdueRows(6).map((row) => ({ ...row, title: 'Private issue topic', memberName: 'Private worker Name' }));
  presidentBackend({ overview: { attention: rows, attentionTotal: 8 }, reviews: reviewRows(1) });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  getExposed(screen.container, card);
  const text = screen.container.textContent ?? '';
  expect(text).toContain(count);
  expect(text).toContain(reference);
  expect(text).toContain('LATE-5');
  expect(text).toContain(earliest);
  expect(text).toContain(ask);
  expect(text).toContain(nativeUiText(language)('Deadlines of single steps are not counted here yet.'));
  expect(text).not.toContain('Private issue topic');
  expect(text).not.toContain('Private worker Name');
});

// Record 15823: the list stopped at the six earliest deadlines, reviewed or
// not, so the seventh case could not be reached.
it.each<['en' | 'es', string, string, string, string, string]>([
  ['en', 'Not reviewed yet: 2. They are listed first.', 'More overdue issues', 'Previous overdue issues', 'Page 2 of 2', 'Reviewed'],
  ['es', 'Sin revisar: 2. Aparecen primero.', 'Más asuntos vencidos', 'Asuntos vencidos anteriores', 'Página 2 de 2', 'Revisado'],
])('reaches every overdue issue, the ones not reviewed yet first, in %s', async (language, toReview, more, previous, pageTwo, reviewed) => {
  port.role = 'vp';
  port.language = language;
  const rows = overdueRows(8);
  const queue = [...rows.slice(6).map((row) => ({ ...row, reviewed: false })), ...rows.slice(0, 6).map((row) => ({ ...row, reviewed: true }))];
  presidentBackend({ overview: { attention: rows.slice(0, 6), attentionQueue: queue, attentionTotal: 8 }, reviews: [] });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  const text = () => screen!.container.textContent ?? '';
  expect(text()).toContain(toReview);
  expect(text()).not.toContain(nativeUiText(language)('Deadlines of single steps are not counted here yet.'));
  expect(text()).toContain('LATE-6');
  expect(text()).toContain('LATE-7');
  expect(text()).not.toContain('LATE-4');
  expect(text()).toContain(reviewed);
  await press(getExposed(screen.container, more));
  expect(text()).toContain('LATE-4');
  expect(text()).toContain('LATE-5');
  expect(text()).not.toContain('LATE-6');
  expect(text()).toContain(pageTwo);
  await press(getExposed(screen.container, previous));
  expect(text()).toContain('LATE-6');
});

// #16894: the answer that names the date also says whether to check it. Two
// cases can be due the same day: only the marked one gets the note, and an
// answer without the mark leaves the date as it stands.
it.each<['en' | 'es', 'attentionQueue' | 'attention']>([['en', 'attentionQueue'], ['en', 'attention'], ['es', 'attentionQueue'], ['es', 'attention']])(
  'says which overdue date to check, beside that issue only (%s, %s)', async (language, list) => {
    port.role = 'vp';
    port.language = language;
    const marks: { checkDeadline?: boolean | null }[] = [{ checkDeadline: false }, { checkDeadline: true }, {}, { checkDeadline: null }];
    const rows = overdueRows(4).map((row, index) => ({ ...row, deadline: '2026-08-03', ...marks[index] }));
    presidentBackend({ overview: { attention: [], [list]: rows, attentionTotal: 4 }, reviews: [] });
    screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
    const due = nativeUiText(language)('Was due {date}', { date: language === 'es' ? '3 ago 2026' : 'Aug 3, 2026' });
    const cases = (screen.container.textContent ?? '').split('LATE-').slice(1);
    expect(cases.map((row) => row.includes(due))).toEqual([true, true, true, true]);
    expect(cases.map((row) => row.includes(dayCheckWords(language).check))).toEqual([false, true, false, false]);
  });

// Record 15653: on an iPhone the Spanish line read "ago 3, 2026".
it.each<['en' | 'es', string]>([['en', 'Aug 3, 2026'], ['es', '3 ago 2026']])('dates an overdue issue as the issue screens do on an iPhone in %s', async (language, day) => {
  port.role = 'vp';
  port.language = language;
  presidentBackend({ overview: { attention: [{ ...overdueRows(1)[0], deadline: '2026-08-03' }], attentionTotal: 1 }, reviews: reviewRows(1) });
  writeSpanishDatesAsAnIphone();
  try {
    screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
    expect(screen.container.textContent).toContain(nativeUiText(language)('Was due {date}', { date: day }));
  } finally {
    vi.mocked(Intl.DateTimeFormat).mockRestore();
    vi.mocked(Date.prototype.toLocaleDateString).mockRestore();
  }
});

it('says when the overdue list failed to load and reads it again on Try again', async () => {
  port.role = 'vp';
  presidentBackend({ overview: null, reviews: reviewRows(1) });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(screen.container.textContent).toContain('Overdue issues could not be loaded.');
  // The reviews that did load stay on screen.
  expect(screen.container.textContent).toContain('CASE-0');
  presidentBackend({ overview: { attention: overdueRows(1), attentionTotal: 1 }, reviews: reviewRows(1) });
  await press(getExposed(screen.container, 'Try again'));
  expect(screen.container.textContent).not.toContain('Overdue issues could not be loaded.');
  expect(screen.container.textContent).toContain('Issue reference LATE-0');
  expect(screen.container.textContent).toContain('Issues past deadline: 1');
  expect(screen.container.textContent).not.toContain('Only the issues with the earliest deadlines are listed here.');
});

// #15888: a database without the whole list does not count an overdue step, so
// there "No overdue cases" would claim more than was read.
it.each<['en' | 'es', string, string, string]>([
  ['en', 'No issue is past its own date.', 'Deadlines of single steps are not counted here yet.', 'No overdue issues to show.'],
  ['es', 'Ningún asunto ha pasado su propia fecha.', 'Aquí aún no se cuentan los plazos de cada paso.', 'No hay asuntos vencidos para mostrar.'],
])('says no more than the database counted when nothing is overdue, in %s', async (language, ownDate, steps, none) => {
  port.role = 'vp';
  port.language = language;
  presidentBackend({ reviews: reviewRows(1) });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(screen.container.textContent).toContain(ownDate);
  expect(screen.container.textContent).toContain(steps);
  expect(screen.container.textContent).not.toContain(none);
  await screen.unmount();
  presidentBackend({ overview: { attention: [], attentionQueue: [], attentionTotal: 0 }, reviews: reviewRows(1) });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(screen.container.textContent).toContain(none);
  expect(screen.container.textContent).not.toContain(steps);
});

it.each<'en' | 'es'>(['en', 'es'])('opens a separate campaign history with bounded pages, terms and retry in %s', async language => {
  setPlatform(language === 'es' ? 'android' : 'ios');
  port.role = 'vp';
  port.language = language;
  const t = nativeUiText(language);
  const rows = Array.from({ length: 7 }, (_, index) => ({
    id: String(index), title: 'Entry-' + index, effective_on: '2020-02-01',
  }));
  port.reviewRpc.mockResolvedValueOnce({ data: rows, error: null })
    .mockResolvedValueOnce({ data: rows.slice(6), error: null })
    .mockResolvedValueOnce({ data: [{ ...rows[0], ended_on: '2023-03-01', detail: 'Term', source_label: 'Minutes' }], error: null })
    .mockResolvedValueOnce({ data: [], error: null })
    .mockRejectedValueOnce({ code: '42501' })
    .mockResolvedValueOnce({ data: [{ ...rows[0], title: 'Agreement' }], error: null });
  const route = React.createElement(FeatureScreen, { featureKey: 'vp', sourceID: 'chapter-history' });
  screen = await render(route);
  const text = () => screen!.container.textContent ?? '';
  // One radio group, so the shared grid keeps "Contracts" whole beside three others.
  expect(screen.container.querySelectorAll('[role="radiogroup"] [role="radio"]')).toHaveLength(4);
  expect(text()).toContain('Entry-5');
  expect(text()).not.toContain('Entry-6');
  await press(getExposed(screen.container, t('Older entries')));
  expect(text()).toContain('Entry-6');
  expect(text()).not.toContain('Entry-5');
  await press(getExposed(screen.container, t('Officers over time')));
  expect(text()).toContain('2023');
  expect(text()).toContain('Minutes');
  await press(getExposed(screen.container, t('Contracts')));
  expect(text()).toContain(t('No published entries are visible in this category for the selected campaign.'));
  await press(getExposed(screen.container, t('Try again')));
  expect(text()).toContain(t('We could not confirm your campaign chair access to this campaign. Check your role and campaign, then try again.'));
  await press(getExposed(screen.container, t('Try again')));
  expect(text()).toContain('Agreement');
  port.covered = true;
  await screen.rerender(React.cloneElement(route));
  expect(text()).not.toContain('Agreement');
});

it.each<'en' | 'es'>(['en', 'es'])('opens campaign tools but not local figures for a campaign Advisor in %s', async language => {
  port.role = 'advisor';
  port.language = language;
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'advisor' }));
  await press(getExposed(screen.container, language === 'es' ? 'Roles en la organización' : 'Roles in the organization'));
  expect(port.push).toHaveBeenCalledWith('/feature/advisor?source=roles');
  await press(getExposed(screen.container, language === 'es' ? 'Invitar personas' : 'Invite people'));
  expect(port.push).toHaveBeenCalledWith('/feature/advisor?source=invite');
  expect(screen.container.textContent).not.toContain(language === 'es' ? 'Mostrar cifras' : 'Show figures');
});

it('keeps the resources card off the Advisor desk', async () => {
  port.role = 'advisor';
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'advisor' }));
  expect(screen.container.textContent).not.toContain('Union Ground resources');
  expect(screen.container.textContent).not.toContain('Campaign history');
});

it('discards the reviews when the campaign chair is reassigned to Advisor during the read', async () => {
  port.role = 'vp';
  presidentBackend({ scopes: [presidentScope, { ...presidentScope, roles: ['advisor'] }] });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(reviewReads()).toBe(1);
  expect(screen.container.textContent).not.toContain('CASE-0');
  expect(screen.container.textContent).toContain('Your campaign chair role could not be confirmed.');
});

it('does not read reviews for a person who is no longer a campaign chair', async () => {
  port.role = 'vp';
  presidentBackend({ scopes: [{ ...presidentScope, roles: ['advisor'] }] });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(reviewReads()).toBe(0);
  expect(screen.container.textContent).toContain('Your campaign chair role could not be confirmed.');
});

it('discards the reviews when the campaign is switched away and back during the read, and allows retry', async () => {
  port.role = 'vp';
  // Chapter A is selected before and after, but switch_my_chapter stamped it
  // again in between (A to B to A), so the read may hold chapter B's rows.
  const reselected = { ...selectedMembership, lastSelectedAt: '2025-11-20T15:00:05.000Z' };
  presidentBackend({ memberships: [[selectedMembership], [reselected], [reselected]], reviews: reviewRows(1) });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(screen.container.textContent).not.toContain('CASE-0');
  expect(screen.container.textContent).toContain('Your selected campaign could not be confirmed.');
  await press(getExposed(screen.container, 'Try again'));
  expect(screen.container.textContent).toContain('CASE-0');
});

it('keeps the reviews of a selected campaign that was granted and never switched to', async () => {
  port.role = 'vp';
  presidentBackend({ memberships: [[{ ...selectedMembership, lastSelectedAt: null }]], reviews: reviewRows(1) });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(screen.container.textContent).toContain('CASE-0');
});

it('discards the reviews when a never-switched campaign is switched away and back during the read', async () => {
  port.role = 'vp';
  presidentBackend({ memberships: [[{ ...selectedMembership, lastSelectedAt: null }], [selectedMembership]], reviews: reviewRows(1) });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(screen.container.textContent).not.toContain('CASE-0');
  expect(screen.container.textContent).toContain('Your selected campaign could not be confirmed.');
});

it('shows review times on the viewer\'s own unit clock', async () => {
  port.role = 'vp';
  presidentBackend({ zones: { ...releasedZones, memberClock: { chapterId: 'chapter-a', timeZone: 'America/Denver' } }, reviews: reviewRows(1) });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  // 02:30 UTC on Dec 1 is 7:30 PM on Nov 30 in Denver.
  expect(screen.container.textContent).toContain('Nov 30, 2025');
  expect(screen.container.textContent).toContain('MST');
});

it('keeps review times on the held clock, never UTC, when the zone read fails', async () => {
  port.role = 'vp';
  presidentBackend({ zones: undefined, reviews: reviewRows(1) });
  port.reviewRpc.mockImplementation(async (name: string) => {
    if (name === 'get_group_time_zones') throw new Error('zones unavailable');
    return { error: null, data: name === 'get_my_mobile_staff_scope' ? presidentScope
      : name === 'get_my_chapter_memberships' ? [selectedMembership] : name === 'list_vp_case_reviews' ? reviewRows(1) : null };
  });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(screen.container.textContent).toContain('CASE-0');
  expect(screen.container.textContent).toContain('Nov 30, 2025');
  expect(screen.container.textContent).toContain('EST');
  expect(screen.container.textContent).not.toContain('UTC');
});

it('keeps the review read in flight when the app reports active again without leaving', async () => {
  port.role = 'vp';
  presidentBackend({ reviews: reviewRows(1) });
  const answer = port.reviewRpc.getMockImplementation()!;
  let finishFirst = () => {};
  let reviewCalls = 0;
  port.reviewRpc.mockImplementation((name: string) => name === 'list_vp_case_reviews' && ++reviewCalls === 1
    ? new Promise((resolve) => { finishFirst = () => { void answer(name).then(resolve); }; })
    : answer(name));
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(screen.container.textContent).toContain('Loading issue reviews…');
  // iOS can report 'active' more than once while the app stays in front.
  await React.act(async () => { port.appStateListeners.forEach((listener) => listener('active')); });
  await React.act(async () => { port.appStateListeners.forEach((listener) => listener('active')); });
  await React.act(async () => { finishFirst(); for (let hop = 0; hop < 20; hop += 1) await Promise.resolve(); });
  expect(screen.container.textContent).toContain('CASE-0');
  expect(reviewCalls).toBe(1);
});

it('reads the reviews again after a return from the background, ignoring the earlier read', async () => {
  port.role = 'vp';
  presidentBackend({ reviews: reviewRows(1) });
  const answer = port.reviewRpc.getMockImplementation()!;
  let failFirst = () => {};
  let reviewCalls = 0;
  port.reviewRpc.mockImplementation((name: string) => name === 'list_vp_case_reviews' && ++reviewCalls === 1
    ? new Promise((_resolve, reject) => { failFirst = () => reject(new Error('lost answer')); })
    : answer(name));
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  await React.act(async () => { port.appStateListeners.forEach((listener) => listener('background')); });
  // Back in front: a new read starts, and the first read's late failure is ignored.
  await React.act(async () => {
    port.appStateListeners.forEach((listener) => listener('active'));
    failFirst();
    for (let hop = 0; hop < 20; hop += 1) await Promise.resolve();
  });
  await React.act(async () => {});
  expect(reviewCalls).toBe(2);
  expect(screen.container.textContent).toContain('CASE-0');
  expect(screen.container.textContent).not.toContain('Campaign chair reviews could not be loaded.');
});

it('reads a Postgres review time with microseconds and a bare offset', async () => {
  port.role = 'vp';
  const [row] = reviewRows(1);
  presidentBackend({ reviews: [{ ...row, reviewedAt: '2025-12-01T02:30:00.123456+00' }] });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(screen.container.textContent).toContain('Nov 30, 2025');
  expect(screen.container.textContent).not.toContain('Time unavailable');
});

it('keeps the reviews on screen while iOS is only inactive (Notification Center)', async () => {
  port.role = 'vp';
  presidentBackend({ reviews: reviewRows(1) });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(screen.container.textContent).toContain('CASE-0');
  await React.act(async () => { port.appStateListeners.forEach((listener) => listener('inactive')); });
  expect(screen.container.textContent).toContain('CASE-0');
  expect(screen.container.textContent).not.toContain('Loading issue reviews…');
  await React.act(async () => { port.appStateListeners.forEach((listener) => listener('active')); });
  expect(port.reviewRpc.mock.calls.filter(([name]) => name === 'list_vp_case_reviews')).toHaveLength(1);
});

// The provider's cover sequence: AppState 'inactive' raises privacyCovered
// (the list below the card unmounts), and the return lowers it after the
// session check. A 'background' raises it the same way.
async function coverFor(screenNow: Rendered, steps: string[]) {
  for (const state of steps) {
    await React.act(async () => {
      port.appStateListeners.forEach((listener) => listener(state));
      port.covered = state !== 'active';
    });
    // A new element, so the screen reads the provider's state again.
    await screenNow.rerender(React.createElement(FeatureScreen, { featureKey: 'vp' }));
    await React.act(async () => { for (let hop = 0; hop < 20; hop += 1) await Promise.resolve(); });
  }
}

it('reads the reviews again after the privacy cover of an inactive-only interruption and reopens the same page', async () => {
  port.role = 'vp';
  presidentBackend({ reviews: reviewRows(7) });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  await press(getExposed(screen.container, 'Older reviews'));
  expect(screen.container.textContent).toContain('CASE-6');
  await coverFor(screen, ['inactive']);
  expect(screen.container.textContent).not.toContain('CASE-6');
  await coverFor(screen, ['active']);
  // A fresh authorized read, then the page the person was reading.
  expect(reviewReads()).toBe(2);
  expect(screen.container.textContent).toContain('CASE-6');
  expect(screen.container.textContent).not.toContain('CASE-0');
});

it('keeps the reading page through two quick interruptions when the first return\'s read does not finish', async () => {
  port.role = 'vp';
  presidentBackend({ reviews: reviewRows(7) });
  const answer = port.reviewRpc.getMockImplementation()!;
  let reviewCalls = 0;
  // The read started by the first return never finishes; the next one does.
  port.reviewRpc.mockImplementation((name: string) => name === 'list_vp_case_reviews' && ++reviewCalls === 2
    ? new Promise(() => {})
    : answer(name));
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  await press(getExposed(screen.container, 'Older reviews'));
  await coverFor(screen, ['inactive', 'active', 'inactive', 'active']);
  expect(reviewCalls).toBe(3);
  expect(screen.container.textContent).toContain('CASE-6');
  expect(screen.container.textContent).not.toContain('CASE-0');
});

it('remembers the page actually shown when the list got shorter, not the earlier index', async () => {
  port.role = 'vp';
  presidentBackend({ reviews: reviewRows(7) });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  await press(getExposed(screen.container, 'Older reviews'));
  // Covered once: the list shrank to one page, so the first page is shown.
  presidentBackend({ reviews: reviewRows(3) });
  await coverFor(screen, ['inactive', 'active']);
  expect(screen.container.textContent).toContain('CASE-0');
  // Covered again: the list grew back; the reader stays on the page they saw.
  presidentBackend({ reviews: reviewRows(13) });
  await coverFor(screen, ['inactive', 'active']);
  expect(screen.container.textContent).toContain('CASE-0');
  expect(screen.container.textContent).not.toContain('CASE-6');
});

it('never shows an issue title or topic a review row still carries, before or after the privacy cover', async () => {
  port.role = 'vp';
  // #14656: an older server may still send a shown topic; the phone names the case by reference only.
  presidentBackend({ reviews: reviewRows(2).map((row) => ({ ...row, caseTitle: 'Allowed topic', topicShown: true, caseType: 'Harassment' })) });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(screen.container.textContent).toContain('Issue reference CASE-1');
  expect(screen.container.textContent).not.toContain('Allowed topic');
  expect(screen.container.textContent).not.toContain('Harassment');
  await coverFor(screen, ['inactive', 'active']);
  expect(screen.container.textContent).toContain('Issue reference CASE-1');
  expect(screen.container.textContent).not.toContain('Allowed topic');
});

it('opens the first page again when the covered app went to the background', async () => {
  port.role = 'vp';
  presidentBackend({ reviews: reviewRows(7) });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  await press(getExposed(screen.container, 'Older reviews'));
  await coverFor(screen, ['inactive', 'background', 'active']);
  expect(screen.container.textContent).toContain('CASE-0');
  expect(screen.container.textContent).not.toContain('CASE-6');
  expect(reviewReads()).toBe(2);
});

it('opens the first page again when the selection changed during the interruption', async () => {
  port.role = 'vp';
  const reselected = { ...selectedMembership, lastSelectedAt: '2025-11-20T15:00:05.000Z' };
  presidentBackend({ reviews: reviewRows(7), memberships: [[selectedMembership], [selectedMembership], [reselected]] });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  await press(getExposed(screen.container, 'Older reviews'));
  await coverFor(screen, ['inactive', 'active']);
  expect(screen.container.textContent).toContain('CASE-0');
  expect(screen.container.textContent).not.toContain('CASE-6');
  expect(reviewReads()).toBe(2);
});

it('drops the kept reviews when the campaign chair check fails on return', async () => {
  port.role = 'vp';
  presidentBackend({ reviews: reviewRows(1), scopes: [presidentScope, presidentScope, { ...presidentScope, roles: ['advisor'] }] });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  await coverFor(screen, ['inactive', 'active']);
  expect(screen.container.textContent).not.toContain('CASE-0');
  expect(screen.container.textContent).toContain('Your campaign chair role could not be confirmed.');
});

it('keeps an organization\'s own issue step as written in a Spanish review line', async () => {
  port.role = 'vp';
  port.language = 'es';
  const [row] = reviewRows(1);
  presidentBackend({ reviews: [{ ...row, caseType: 'Discipline', caseStep: 'Open' }] });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(screen.container.textContent).toContain('Open');
  expect(screen.container.textContent).not.toContain('Abrir');
});

it('shows every review when one issue was reviewed more than once', async () => {
  port.role = 'vp';
  const [first] = reviewRows(1);
  presidentBackend({ reviews: [{ ...first, reviewerName: 'Avery Rivera' }, { ...first, reviewedAt: '2025-10-01T16:00:00Z', reviewerName: 'Jordan Lee' }] });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(screen.container.textContent).toContain('Issue reviewed by Avery Rivera');
  expect(screen.container.textContent).toContain('Issue reviewed by Jordan Lee');
  expect(screen.container.textContent?.match(/CASE-0/g)).toHaveLength(2);
});

it('discards a campaign chair history read after a server-side workspace change and allows retry', async () => {
  port.role = 'vp';
  presidentBackend({ memberships: [[selectedMembership], [{ ...selectedMembership, organizationId: 'other-org' }], [selectedMembership]], reviews: [] });
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'vp' }));
  expect(screen.container.textContent).toContain('Your selected campaign could not be confirmed.');
  await press(getExposed(screen.container, 'Try again'));
  expect(screen.container.textContent).toContain('No issues have been reviewed yet.');
});

it.each<['advisor' | 'vp', string, string[]]>([
  ['advisor', 'chapter-a', ['Service Coordination', 'Transportation & Facilities', 'Alder Falls Residential']],
  ['vp', 'chapter-b', ['Alder Falls Residential', 'Transportation & Facilities', 'Service Coordination']],
  ['advisor', 'unavailable', ['Transportation & Facilities', 'Service Coordination', 'Alder Falls Residential']],
])('orders the authorized %s portfolio for home campaign %s', async (role, home, expected) => {
  port.role = role;
  port.homeChapter = home;
  port.chapters = [
    chapter({ chapterId: 'transport', chapterName: 'Transportation & Facilities' }),
    chapter({ chapterId: 'chapter-a', chapterName: 'Service Coordination' }),
    chapter({ chapterId: 'chapter-b', chapterName: 'Alder Falls Residential' }),
  ];
  screen = await render(React.createElement(FeatureScreen, { featureKey: role }));
  const names = Array.from(screen.container.querySelectorAll('[role="heading"]'), (heading) => heading.textContent);
  expect(names.filter((name) => port.chapters.some((item) => item.chapterName === name))).toEqual(expected);
});

it.each<['en' | 'es', string, string, string[]]>([
  ['en', 'Campaigns', 'Choose a campaign to see its health summary.', ['Concerning', 'Healthy', 'Hidden for a small group', 'No measurement recorded']],
  ['es', 'Campañas', 'Selecciona una campaña para ver su resumen de salud.', ['Preocupante', 'Saludable', 'Reservado por el tamaño del grupo', 'No se registró ninguna medición']],
])('opens only the campaign selected in the Advisor portfolio in %s', async (language, heading, prompt, bands) => {
  port.role = 'advisor';
  port.language = language;
  port.chapters = [
    chapter({ chapterId: 'transport', chapterName: 'Transportation & Facilities', score: 42, measuredOn: '2026-11-10', cohortProtected: false }),
    chapter({ chapterId: 'chapter-a', chapterName: 'Service Coordination', score: 70, measuredOn: '2026-11-10', cohortProtected: false }),
    chapter({ chapterId: 'chapter-b', chapterName: 'Alder Falls Residential', measuredOn: '2026-11-10' }),
    chapter({ chapterId: 'chapter-c', chapterName: 'Eastgate Campus' }),
  ];

  screen = await render(React.createElement(FeatureScreen, { featureKey: 'chapter-health' }));
  const headings = () => Array.from(screen!.container.querySelectorAll('[role="heading"]'), (node) => node.textContent);
  expect(headings().slice(1)).toEqual([heading]);
  expect(screen.container.textContent).toContain(prompt);
  const overview = getExposed(screen.container, heading).parentElement?.textContent ?? '';
  // Each chapter is a row with its score and band at the right.
  for (const [index, row] of port.chapters.entries()) {
    expect(overview).toContain(`${row.chapterName}${index < 2 ? row.score : ''}${bands[index]}`);
  }
  const own = getExposed(screen.container, `Service Coordination, 70, ${bands[1]}`);
  const other = getExposed(screen.container, `Transportation & Facilities, 42, ${bands[0]}`);
  expect(own.getAttribute('role')).toBe('radio');
  expect(own.getAttribute('aria-selected')).toBe('false');
  await press(own);
  expect(own.getAttribute('aria-selected')).toBe('true');
  expect(headings()).toContain('Service Coordination');
  expect(headings()).not.toContain('Transportation & Facilities');
  getExposed(screen.container, language === 'es' ? 'Puntuación general: 70 de 100' : 'Overall score 70 out of 100');
  await press(other);
  expect(other.getAttribute('aria-selected')).toBe('true');
  expect(own.getAttribute('aria-selected')).toBe('false');
  expect(headings()).not.toContain('Service Coordination');
  getExposed(screen.container, language === 'es' ? 'Puntuación general: 42 de 100' : 'Overall score 42 out of 100');
  await press(getExposed(screen.container, `Alder Falls Residential, ${bands[2]}`));
  expect(getExposed(screen.container, 'Alder Falls Residential').parentElement?.parentElement?.textContent).toContain(bands[2]);
  await press(getExposed(screen.container, `Eastgate Campus, ${bands[3]}`));
  const noMeasurement = getExposed(screen.container, 'Eastgate Campus').parentElement?.parentElement?.textContent;
  expect(noMeasurement).toContain(bands[3]);
  if (language === 'es') expect(noMeasurement).not.toContain('No measurement recorded');
  getExposed(screen.container, language === 'es' ? 'Añadir nota de orientación' : 'Add coaching entry');
});

describe.each<'en' | 'es'>(['en', 'es'])('Advisor Campaign health refresh in %s', (language: 'en' | 'es') => {
  const copy = {
    en: {
      connection: 'The connection was lost while refreshing campaign health. Try again.',
      signIn: 'Sign in again to refresh campaign health.',
      stepUp: 'Sign in with your password to refresh campaign health.',
      access: 'The service refused access to campaign health.',
      rateLimit: 'Too many campaign health requests. Wait a moment and try again.',
      service: 'The service couldn’t refresh campaign health. Try again in a moment.',
      dates: 'Campaign health dates could not be verified.',
      retry: 'Try again', chapters: 'Campaigns',
    },
    es: {
      connection: 'Se perdió la conexión al actualizar la salud de la campaña. Vuelve a intentarlo.',
      signIn: 'Vuelve a iniciar sesión para actualizar la salud de la campaña.',
      stepUp: 'Inicia sesión con tu contraseña para actualizar la salud de la campaña.',
      access: 'El servicio denegó el acceso a la salud de la campaña.',
      rateLimit: 'Hay demasiadas solicitudes para consultar la salud de la campaña. Espera un momento y vuelve a intentarlo.',
      service: 'El servicio no pudo actualizar la salud de la campaña. Vuelve a intentarlo en un momento.',
      dates: 'No se pudieron verificar las fechas de la salud de la campaña.',
      retry: 'Reintentar', chapters: 'Campañas',
    },
  }[language];

  it.each<[string, unknown, keyof typeof copy]>([
    ['no reply', attachBusinessRpcProvenance({ code: '', message: 'Network request failed' }, 0), 'connection'],
    ['a thrown fetch failure', new TypeError('Failed to fetch'), 'connection'],
    ['a wrapped native fetch failure', new Error('TypeError: Network request failed'), 'connection'],
    ['a rate limit', attachBusinessRpcProvenance({ code: '', message: 'Too many requests' }, 429), 'rateLimit'],
    ['a server fault carrying stale refusal text', attachBusinessRpcProvenance({ code: '42501', message: 'step-up required' }, 503), 'service'],
    ['a gateway sign-in refusal', attachBusinessRpcProvenance({ message: 'Unauthorized' }, 401), 'signIn'],
    ['a PIN step-up refusal', attachBusinessRpcProvenance({ code: '42501', message: 'step-up required', details: null, hint: null }, 403), 'stepUp'],
    ['a gateway access refusal with unverified step-up text', attachBusinessRpcProvenance({ code: '42501', message: 'step-up required' }, 403), 'access'],
    ['another permission refusal', attachBusinessRpcProvenance({ code: '42501', message: 'permission denied' }, 403), 'access'],
    ['unverified portfolio dates', new Error('Campaign health dates could not be verified.'), 'dates'],
  ])('explains and announces %s and lets the Advisor retry', async (_scenario, error, kind) => {
    setPlatform(language === 'es' ? 'ios' : 'android');
    port.role = 'advisor';
    port.language = language;
    port.chapters = [chapter()];
    vi.mocked(loadMobileHealthPortfolio).mockRejectedValueOnce(error);
    const spoken = vi.spyOn(AccessibilityInfo, language === 'es' ? 'announceForAccessibilityWithOptions' : 'announceForAccessibility');

    try {
      screen = await render(React.createElement(FeatureScreen, { featureKey: 'chapter-health' }));
      expect(screen.container.querySelector('[role="alert"]')?.textContent).toContain(copy[kind]);
      await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      if (language === 'es') expect(spoken).toHaveBeenCalledWith(copy[kind], { queue: true });
      else expect(spoken).toHaveBeenCalledWith(copy[kind]);
      await press(getExposed(screen.container, copy.retry));
      expect(screen.container.textContent).not.toContain(copy[kind]);
      getExposed(screen.container, copy.chapters);
    } finally {
      spoken.mockRestore();
    }
  });

  it.each([false, true])('describes the last confirmed portfolio only when it has campaigns (has campaigns=%s)', async (hasChapters) => {
    setPlatform(language === 'es' ? 'ios' : 'android');
    port.role = 'advisor';
    port.language = language;
    port.chapters = hasChapters ? [chapter()] : [];
    const route = React.createElement(FeatureScreen, { featureKey: 'chapter-health' });
    const spoken = vi.spyOn(AccessibilityInfo, language === 'es' ? 'announceForAccessibilityWithOptions' : 'announceForAccessibility');

    try {
      screen = await render(route);
      getExposed(screen.container, hasChapters ? copy.chapters
        : language === 'es' ? 'No hay datos de salud de la campaña' : 'No campaign health to show');
      const originalPerson = port.person;
      port.person = 'other-advisor';
      await screen.rerender(React.cloneElement(route));
      port.person = originalPerson;
      vi.mocked(loadMobileHealthPortfolio).mockRejectedValueOnce(attachBusinessRpcProvenance({ message: 'Service unavailable' }, 503));
      await screen.rerender(React.cloneElement(route));

      const retainedLabel = language === 'es'
        ? 'Se muestra el último panorama de salud confirmado.'
        : 'Showing the last confirmed portfolio.';
      const message = hasChapters ? `${copy.service} ${retainedLabel}` : copy.service;
      expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(message);
      await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      if (language === 'es') expect(spoken).toHaveBeenCalledWith(message, { queue: true });
      else expect(spoken).toHaveBeenCalledWith(message);
    } finally {
      spoken.mockRestore();
    }
  });
});

it('keeps portfolio triage order on the Campaign health destination', async () => {
  port.role = 'advisor';
  port.chapters = [
    chapter({ chapterId: 'transport', chapterName: 'Transportation & Facilities' }),
    chapter({ chapterId: 'chapter-a', chapterName: 'Service Coordination' }),
  ];
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'chapter-health' }));
  const names = Array.from(screen.container.querySelectorAll('[role="radio"]'), (row) => row.getAttribute('aria-label'));
  expect(names).toEqual([
    'Transportation & Facilities, No measurement recorded', 'Service Coordination, No measurement recorded',
  ]);
});

it('puts the lowest score first on the Health portfolio, with unscored campaigns after them (item 3 A)', async () => {
  port.role = 'advisor';
  port.chapters = [
    chapter({ chapterId: 'transport', chapterName: 'Transportation & Facilities', score: 86, measuredOn: '2026-11-10', cohortProtected: false }),
    chapter({ chapterId: 'chapter-b', chapterName: 'Alder Falls Residential' }),
    chapter({ chapterId: 'chapter-a', chapterName: 'Service Coordination', score: 38, measuredOn: '2026-11-10', cohortProtected: false }),
  ];
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'chapter-health' }));
  const names = Array.from(screen.container.querySelectorAll('[role="radio"]'), (row) => row.getAttribute('aria-label'));
  expect(names).toEqual(['Service Coordination, 38, Concerning', 'Transportation & Facilities, 86, Excellent', 'Alder Falls Residential, No measurement recorded']);
});

it.each([
  ['Add coaching entry', 'Coaching summary', 'Review training coverage'],
  ['Record measurement', 'Measured date, year month day', '2026-11-10'],
])('keeps the open %s draft visible in its campaign after choosing another campaign', async (open, field, value) => {
  port.role = 'advisor';
  port.chapters = [
    chapter({ chapterId: 'transport', chapterName: 'Transportation & Facilities' }),
    chapter({ chapterId: 'chapter-a', chapterName: 'Service Coordination' }),
  ];
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'chapter-health' }));
  await press(getExposed(screen.container, 'Service Coordination, No measurement recorded'));
  await press(getExposed(screen.container, open));
  await type(getExposed(screen.container, field), value);

  const other = getExposed(screen.container, 'Transportation & Facilities, No measurement recorded');
  await press(other);
  expect(other.getAttribute('aria-selected')).toBe('true');
  getExposed(screen.container, 'Transportation & Facilities');
  const owner = getExposed(screen.container, 'Service Coordination').closest('[data-testid="health-card"]');
  const editor = getExposed(screen.container, field) as HTMLInputElement;
  expect(owner?.contains(editor)).toBe(true);
  expect(editor.value).toBe(value);
});

it.each([
  ['Add coaching entry', 'Cancel'],
  ['Add coaching entry', 'Save coaching entry'],
  ['Record measurement', 'Cancel'],
  ['Record measurement', 'Save measurement'],
])('keeps the restored %s campaign selected and returns focus after %s', async (open, action) => {
  port.role = 'advisor';
  port.chapters = [
    chapter({ chapterId: 'transport', chapterName: 'Transportation & Facilities' }),
    chapter({ chapterId: 'chapter-a', chapterName: 'Service Coordination' }),
  ];
  const portfolio = React.createElement(FeatureScreen, { featureKey: 'chapter-health' });
  const choice = 'Service Coordination, No measurement recorded';
  screen = await render(portfolio);
  await press(getExposed(screen.container, choice));
  await press(getExposed(screen.container, open));
  const snapshot = open === 'Record measurement';
  const field = snapshot ? 'Participation, 0 to 100' : 'Coaching summary';
  const value = snapshot ? '70' : 'Review training coverage';
  if (snapshot) {
    for (const driver of screen.container.querySelectorAll('input[aria-label$=", 0 to 100"]')) await type(driver, value);
  } else {
    await type(getExposed(screen.container, field), value);
  }
  await screen.unmount();
  screen = await render(portfolio);
  expect(getExposed(screen.container, choice).getAttribute('aria-selected')).toBe('true');
  expect((getExposed(screen.container, field) as HTMLInputElement).value).toBe(value);

  port.focus.mockClear();
  await press(getExposed(screen.container, action));
  expect(getExposed(screen.container, choice).getAttribute('aria-selected')).toBe('true');
  expect(screen.container.querySelector(`[aria-label="${field}"]`)).toBeNull();
  const opener = getExposed(screen.container, 'Add coaching entry');
  expect(opener.getAttribute('role')).toBe('button');
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  expect(port.focus).toHaveBeenLastCalledWith(opener, 'focus');
});

// #16138: a half-written coaching entry stays open beside a measurement.
it('does not take the focus to a coaching entry that was already open when a measurement opens or closes', async () => {
  port.role = 'advisor';
  port.chapters = [chapter({ chapterId: 'chapter-a', chapterName: 'Service Coordination' })];
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'chapter-health' }));
  await press(getExposed(screen.container, 'Service Coordination, No measurement recorded'));
  await press(getExposed(screen.container, 'Add coaching entry'));
  const summary = getExposed(screen.container, 'Coaching summary');
  await type(summary, 'Review training coverage');
  port.focus.mockClear();
  await press(getExposed(screen.container, 'Record measurement'));
  // The measurement's own Cancel comes first; the coaching entry has one too.
  await press(getExposed(screen.container, 'Cancel'));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  expect(port.focus).not.toHaveBeenCalledWith(summary, 'focus');
  expect((getExposed(screen.container, 'Coaching summary') as HTMLInputElement).value).toBe('Review training coverage');
});

it.each(['Cancel', 'Save measurement'])('stays with the campaign just measured after %s, while a coaching entry waits in another', async (action) => {
  port.role = 'advisor';
  port.chapters = [
    chapter({ chapterId: 'transport', chapterName: 'Transportation & Facilities' }),
    chapter({ chapterId: 'chapter-a', chapterName: 'Service Coordination' }),
  ];
  const coached = 'Transportation & Facilities, No measurement recorded';
  const measured = 'Service Coordination, No measurement recorded';
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'chapter-health' }));
  await press(getExposed(screen.container, coached));
  await press(getExposed(screen.container, 'Add coaching entry'));
  await type(getExposed(screen.container, 'Coaching summary'), 'Review training coverage');
  await press(getExposed(screen.container, measured));
  // The card with the coaching entry stays on the page, above the measured one.
  const last = (name: string) => [...screen!.container.querySelectorAll(`[aria-label="${name}"]`)].at(-1)!;
  await press(last('Record measurement'));
  for (const driver of screen.container.querySelectorAll('input[aria-label$=", 0 to 100"]')) await type(driver, '70');
  await press(last(action));
  expect(getExposed(screen.container, measured).getAttribute('aria-selected')).toBe('true');
  expect(screen.container.querySelector('[aria-label="Participation, 0 to 100"]')).toBeNull();
  await press(getExposed(screen.container, coached));
  expect((getExposed(screen.container, 'Coaching summary') as HTMLInputElement).value).toBe('Review training coverage');
});

it.each<['en' | 'es', string, string, string, string, string, boolean]>([
  ['en', 'Correct latest measurement', 'Save correction', 'Replace this measurement?', 'This replaces the Nov 10, 2026 measurement for this campaign.', 'Keep editing', false],
  ['es', 'Corregir la última medición', 'Guardar corrección', '¿Reemplazar esta medición?', 'Esto reemplaza la medición del 10 nov 2026 para esta campaña.', 'Seguir editando', false],
  ['en', 'Record measurement', 'Save measurement', 'Save a measurement for an earlier date?', 'If this campaign already has a measurement for Oct 15, 2026, saving replaces it.', 'Keep editing', true],
  ['es', 'Registrar medición', 'Guardar medición', '¿Guardar una medición de una fecha anterior?', 'Si esta campaña ya tiene una medición del 15 oct 2026, se reemplazará.', 'Seguir editando', true],
])('explains the health confirmation in %s at “%s”', async (language, open, save, title, consequence, cancel, earlierDate) => {
  port.language = language;
  port.role = 'advisor';
  const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
  const write = vi.mocked(recordMobileHealthSnapshot);
  write.mockClear();
  try {
    screen = await render(React.createElement(component(chapter({
      measuredOn: '2026-11-10', cohortProtected: false, memberCount: 50, score: 72,
      drivers: { participation: 90, caseTimeliness: 80, stewardCapacity: 70, trainingCoverage: 60, communicationReach: 50, governanceReadiness: 40 },
    })), { title: 'Campaign health' }));
    await press(getExposed(screen.container, open));
    if (earlierDate) {
      await type(getExposed(screen.container, nativeCatalogLabel(language, 'Measured date, year month day')), '2026-10-15');
      for (const { label } of HEALTH_DRIVER_FIELDS) {
        const measure = nativeCatalogLabel(language, label);
        await type(getExposed(screen.container, language === 'es' ? `${measure}, de 0 a 100` : `${measure}, 0 to 100`), '70');
      }
    }
    await press(getExposed(screen.container, save));
    expect(alert).toHaveBeenCalledWith(title, expect.stringContaining(consequence), [
      expect.objectContaining({ text: cancel, style: 'cancel' }),
      expect.objectContaining({ text: save, onPress: expect.any(Function) }),
    ]);
    expect(write).not.toHaveBeenCalled();
  } finally {
    alert.mockRestore();
  }
});

describe.each(['ios', 'android'] satisfies Array<'ios' | 'android'>)('chapter-health save rules on %s', (os) => {
  it.each<['en' | 'es', string, string]>([
    ['en', 'Enter a real date (YYYY-MM-DD) on or before Nov 11, 2026.', 'Enter a whole number from 0 to 100 for this measure: Committee support.'],
    ['es', 'Escribe una fecha válida (AAAA-MM-DD) que no sea posterior al 11 nov 2026.', 'Escribe un número entero de 0 a 100 para esta medida: Apoyo para miembros del comité.'],
  ])('explains invalid snapshot inputs in %s without saving', async (language, dateReason, measureReason) => {
    setPlatform(os);
    port.role = 'advisor';
    port.language = language;
    const save = vi.mocked(recordMobileHealthSnapshot);
    save.mockClear();
    screen = await render(React.createElement(component(chapter()), { title: 'Campaign health' }));
    const { container } = screen;
    await press(getExposed(container, nativeCatalogLabel(language, 'Record measurement')));
    const date = getExposed(container, nativeCatalogLabel(language, 'Measured date, year month day'));
    const button = () => getExposed(container, nativeCatalogLabel(language, 'Save measurement'));
    for (const invalidDate of ['2026-02-30', '2026-11-12']) {
      await type(date, invalidDate);
      expect(button().getAttribute('aria-description')).toBe(dateReason);
      await press(button());
      expect(button().nextElementSibling?.textContent).toBe(dateReason);
    }
    for (const { label } of HEALTH_DRIVER_FIELDS) {
      const name = language === 'es' ? `${nativeCatalogLabel('es', label)}, de 0 a 100` : `${label}, 0 to 100`;
      await type(getExposed(container, name), '0');
    }
    const measure = getExposed(container, language === 'es' ? 'Apoyo para miembros del comité, de 0 a 100' : 'Committee support, 0 to 100');
    await type(measure, '101');
    await type(date, '2026-11-11');
    expect(button().getAttribute('aria-description')).toBe(measureReason);
    expect(button().nextElementSibling?.textContent).toBe(measureReason);
    expect(save).not.toHaveBeenCalled();
    await type(measure, '100');
    expect(button().getAttribute('aria-description')).toBeNull();
    expect(container.textContent).not.toContain(measureReason);
    await press(button());
    expect(save).toHaveBeenCalledOnce();
  });

  it.each<['en' | 'es', string, string]>([
    ['en', 'Coaching summary', 'Use at least 8 characters for the summary.'],
    ['es', 'Resumen de orientación', 'Usa al menos 8 caracteres en el resumen.'],
  ])('explains a short coaching summary in %s without saving', async (language, summaryLabel, reason) => {
    setPlatform(os);
    port.role = 'advisor';
    port.language = language;
    const save = vi.mocked(addMobileHealthCoaching);
    save.mockClear();
    screen = await render(React.createElement(component(chapter()), { title: 'Campaign health' }));
    const { container } = screen;
    await press(getExposed(container, nativeCatalogLabel(language, 'Add coaching entry')));
    const summary = getExposed(container, summaryLabel);
    const button = () => getExposed(container, nativeCatalogLabel(language, 'Save coaching entry'));
    await type(summary, ' 1234567 ');
    expect(button().getAttribute('aria-description')).toBe(reason);
    await press(button());
    expect(button().nextElementSibling?.textContent).toBe(reason);
    expect(save).not.toHaveBeenCalled();
    await type(summary, '12345678');
    expect(button().getAttribute('aria-description')).toBeNull();
    expect(container.textContent).not.toContain(reason);
    await press(button());
    expect(save).toHaveBeenCalledOnce();
  });
});

describe.each(['ios', 'android'] as const)('chapter-health wording on %s', (os) => {
  it('loads the new person’s bucket when the retained screen stays in the same campaign', async () => {
    setPlatform(os); vi.mocked(loadMobileHealthPortfolio).mockClear();
    screen = await render(React.createElement(component(chapter({ chapterName: 'First portfolio' })), { title: 'Campaign health' }));
    expect(vi.mocked(loadMobileHealthPortfolio)).toHaveBeenCalledTimes(1);
    port.person = 'member-b'; port.chapters.splice(0, port.chapters.length, chapter({ chapterName: 'Second portfolio' }));
    await screen.rerender(React.createElement(LiveHealthFeature, { title: 'Campaign health' }));
    expect(vi.mocked(loadMobileHealthPortfolio)).toHaveBeenCalledTimes(2);
    expect(screen.container.textContent).toContain('Second portfolio');
    expect(screen.container.textContent).not.toContain('First portfolio');
  });

  it('distinguishes no recorded measurement from privacy protection and offers the existing next action', async () => {
    setPlatform(os); screen = await render(React.createElement(component(chapter()), { title: 'Campaign health' }));
    expect(screen.container.textContent).not.toMatch(/six-driver|cohort/i);
    expect(screen.container.textContent).toContain("Scores and comparisons stay hidden when a group does not meet the organization's privacy minimum.");
    expect(screen.container.textContent).toContain('No measurement recorded');
    expect(screen.container.textContent).not.toContain('Hidden for a small group');
    expect(screen.container.textContent).not.toContain('out of 100');
    await press(getExposed(screen.container, 'Record measurement'));
    getExposed(screen.container, 'Measured date, year month day');
  });
  it('explains a withheld measured score without inventing a number or removing coaching', async () => {
    setPlatform(os); screen = await render(React.createElement(component(chapter({ measuredOn: '2026-11-10' })), { title: 'Campaign health' }));
    expect(screen.container.textContent).toContain('Nov 10, 2026');
    expect(screen.container.textContent).toContain('Hidden for a small group');
    expect(screen.container.textContent).toContain("Scores are hidden because this group does not meet the organization's privacy minimum.");
    expect(screen.container.textContent).not.toContain('fewer than ten');
    expect(screen.container.textContent).not.toContain('No measurement recorded');
    expect(screen.container.textContent).not.toContain('out of 100');
    await press(getExposed(screen.container, 'Add coaching entry'));
    getExposed(screen.container, 'Coaching summary');
  });

  it('distinguishes an unreadable measurement day from an absent measurement', async () => {
    setPlatform(os);
    screen = await render(React.createElement(component(chapter({ measuredOn: '2026-02-30' })), { title: 'Campaign health' }));
    expect(screen.container.textContent).toContain('Date unavailable');
    expect(screen.container.textContent).not.toContain('No measurement recorded');
  });
  // Ledger 690 and 691 (stage 511 on #9429): the reread after a saved entry
  // reports whether it loaded, and only a loaded reread confirms the save with
  // the success haptic; a failed one says the change was saved but not shown.
  async function saveCoachingEntry() {
    await press(getExposed(screen!.container, 'Add coaching entry'));
    await type(getExposed(screen!.container, 'Coaching summary'), 'Weekly committee member check-in held');
    await press(getExposed(screen!.container, 'Save coaching entry'));
    await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }
  it('confirms a saved coaching entry with the success haptic once the reread loads', async () => {
    setPlatform(os); screen = await render(React.createElement(component(chapter()), { title: 'Campaign health' }));
    vi.mocked(haptics.success).mockClear(); vi.mocked(addMobileHealthCoaching).mockClear();
    await saveCoachingEntry();
    expect(vi.mocked(addMobileHealthCoaching)).toHaveBeenCalledOnce();
    expect(screen.container.textContent).toContain('The change was saved.');
    expect(screen.container.textContent).not.toContain(BUSINESS_SAVED_STALE);
    expect(vi.mocked(haptics.success)).toHaveBeenCalledOnce();
  });
  it('says a saved coaching entry is not shown yet, with no success haptic, when the reread fails', async () => {
    setPlatform(os); screen = await render(React.createElement(component(chapter()), { title: 'Campaign health' }));
    vi.mocked(haptics.success).mockClear();
    vi.mocked(loadMobileHealthPortfolio).mockRejectedValueOnce(new Error('offline'));
    await saveCoachingEntry();
    expect(screen.container.textContent).toContain(BUSINESS_SAVED_STALE);
    expect(screen.container.textContent).toContain('Campaign health could not be refreshed. Showing the last confirmed portfolio.');
    expect(vi.mocked(haptics.success)).not.toHaveBeenCalled();
    getExposed(screen.container, 'Refresh');
  });
  async function saveMeasurement() {
    await press(getExposed(screen!.container, 'Record measurement'));
    for (const { label } of HEALTH_DRIVER_FIELDS) await type(getExposed(screen!.container, `${label}, 0 to 100`), '50');
    await press(getExposed(screen!.container, 'Save measurement'));
  }
  // #15575: the save ended while another chapter showed, or just after the return.
  const saves: [string, (answer: Promise<void>) => void, () => Promise<void>][] = [
    ['coaching entry', (answer) => { vi.mocked(addMobileHealthCoaching).mockReturnValueOnce(answer); }, saveCoachingEntry],
    ['measurement', (answer) => { vi.mocked(recordMobileHealthSnapshot).mockReturnValueOnce(answer); }, saveMeasurement],
  ];
  async function saveThenShow(hold: (answer: Promise<void>) => void, save: () => Promise<void>, next: () => void) {
    const Health = component(chapter());
    const show = (change: () => void) => { change(); return screen!.rerender(React.createElement(Health, { title: 'Campaign health' })); };
    screen = await render(React.createElement(Health, { title: 'Campaign health' }));
    let land = () => {};
    hold(new Promise((resolve) => { land = resolve; }));
    await save();
    await show(next);
    return { show, land: () => React.act(async () => { land(); await new Promise((resolve) => setTimeout(resolve, 0)); }), text: () => screen!.container.textContent };
  }
  it.each(saves)('says a %s was saved when it lands after the return, and offers a refresh of the older rows', async (_kind, hold, save) => {
    setPlatform(os);
    const { show, land, text } = await saveThenShow(hold, save, () => { port.homeChapter = 'chapter-b'; });
    await show(() => { port.homeChapter = 'chapter-a'; });
    expect(text()).not.toContain('The change was saved.');
    await land();
    expect(text()).toContain(BUSINESS_SAVED_STALE);
    await press(getExposed(screen!.container, 'Refresh'));
    expect(text()).toContain('The change was saved.');
    expect(text()).not.toContain(BUSINESS_SAVED_STALE);
  });
  it.each(saves)('says a %s was saved on the return when it landed while another chapter showed', async (_kind, hold, save) => {
    setPlatform(os);
    const { show, land, text } = await saveThenShow(hold, save, () => { port.homeChapter = 'chapter-b'; });
    await land();
    expect(text()).not.toContain('The change was saved.');
    await show(() => { port.homeChapter = 'chapter-a'; });
    expect(text()).toContain('The change was saved.');
    expect(text()).not.toContain(BUSINESS_SAVED_STALE);
  });
  it.each(saves)('says nothing about a saved %s to another account', async (_kind, hold, save) => {
    setPlatform(os);
    const { land, text } = await saveThenShow(hold, save, () => { port.person = 'member-b'; });
    await land();
    expect(text()).toContain('Quillmere campaign');
    expect(text()).not.toContain('The change was saved.');
  });
  // #15544: back on this chapter, the read still out began before the save, so
  // its rows cannot show it. With no session check there is no newer read.
  it.each(['coaching entry', 'measurement'])('keeps the saved notice for a %s when a read that began before it lands', async (kind) => {
    setPlatform(os);
    const load = vi.mocked(loadMobileHealthPortfolio);
    const Health = component(chapter());
    const rerender = () => screen!.rerender(React.createElement(Health, { title: 'Campaign health' }));
    screen = await render(React.createElement(Health, { title: 'Campaign health' }));
    let land = (_rows: MobileHealthChapter[]) => {};
    load.mockReturnValueOnce(new Promise(() => {}))
      .mockReturnValueOnce(new Promise((resolve) => { land = resolve; }));
    port.homeChapter = 'chapter-b'; await rerender();
    port.homeChapter = 'chapter-a'; await rerender();
    port.proof = 'unavailable';
    if (kind === 'coaching entry') await saveCoachingEntry();
    else await saveMeasurement();
    expect(screen.container.textContent).toContain(BUSINESS_SAVED_STALE);
    await React.act(async () => { land([chapter()]); await Promise.resolve(); });
    expect(screen.container.textContent).toContain(BUSINESS_SAVED_STALE);

    port.proof = 'current';
    await press(getExposed(screen.container, 'Refresh'));
    expect(screen.container.textContent).not.toContain(BUSINESS_SAVED_STALE);
  });
  it('preserves measured score scales, dates and the six observed measures', async () => {
    setPlatform(os); screen = await render(React.createElement(component(chapter({ measuredOn: '2026-11-10', cohortProtected: false, memberCount: 50, score: 72,
      drivers: { participation: 90, caseTimeliness: 80, stewardCapacity: 70, trainingCoverage: 60, communicationReach: 50, governanceReadiness: 40 },
    })), { title: 'Campaign health' }));
    getExposed(screen.container, 'Overall score 72 out of 100');
    expect(screen.container.textContent).toContain('Issue response times');
    expect(screen.container.textContent).toContain('Campaign planning');
    expect(screen.container.textContent).toContain('Nov 10, 2026');
    getExposed(screen.container, 'Correct latest measurement');
    expect(screen.container.textContent).not.toContain('Hidden for a small group');
  });

  // #12780 (ios-advisor-001, ios-vp-005, android-advisor-309): the score
  // history fits the card with the newest month at its right edge, instead of
  // a sideways scroll that started at the oldest month and ran off the card.
  it('fits the latest twelve measurements in the card, newest last, with the years in one range line', async () => {
    const trend = Array.from({ length: 14 }, (_, index) => {
      const month = new Date(Date.UTC(2025, 10 + index, 1));
      return { measuredOn: month.toISOString().slice(0, 10), score: 60 + index };
    });
    setPlatform(os); screen = await render(React.createElement(component(chapter({ measuredOn: '2026-12-01', cohortProtected: false, memberCount: 50, score: 73, trend })), { title: 'Campaign health' }));
    const points = exposedNames(screen.container).filter((name) => /, score \d+$/.test(name));
    expect(points).toHaveLength(12);
    expect(points[0]).toBe('Jan 1, 2026, score 62');
    expect(points[11]).toBe('Dec 1, 2026, score 73');
    expect(points.some((name) => name.includes('2025'))).toBe(false);
    expect(screen.container.textContent).toContain('Measurements from Jan 2026 to Dec 2026');
    // Month names alone under the bars: "Jan 26" read as a day.
    expect(screen.container.textContent).not.toMatch(/\b(Jan|Dec) 26\b/);
  });
});

it.each<['en' | 'es', string, string, string, string]>([
  ['en', 'Health portfolio', 'Local branches', 'Choose a branch to see its health summary.', 'Branch planning'],
  ['es', 'Panorama de salud', 'Campañas', 'Selecciona una campaña para ver su resumen de salud.', 'Planificación de la campaña'],
])('uses the portfolio vocabulary in %s without changing saved campaign names', async (language, title, plural, guidance, measure) => {
  port.language = language;
  port.chapters = [chapter({
    measuredOn: '2026-11-10', cohortProtected: false, memberCount: 50, score: 72,
    drivers: { participation: 90, caseTimeliness: 80, stewardCapacity: 70, trainingCoverage: 60, communicationReach: 50, governanceReadiness: 40 },
  }), chapter({ chapterId: 'chapter-b', chapterName: 'Larchmont campaign' })];
  screen = await render(React.createElement(FeatureScreen, {
    featureKey: 'chapter-health', chapterLabel: 'Branch', chaptersLabel: 'Local branches',
  }));
  const text = screen.container.textContent;
  expect(text).toContain(title);
  expect(text).toContain(plural);
  expect(text).toContain(guidance);
  expect(text).toContain('Quillmere campaign');
  const name = language === 'es' ? 'Quillmere campaign, 72, Saludable' : 'Quillmere campaign, 72, Healthy';
  await press(getExposed(screen.container, name));
  expect(screen.container.textContent).toContain(measure);
});

it('shows the Votes receipt checker guidance in Spanish', async () => {
  port.language = 'es';
  screen = await render(React.createElement(FeatureScreen, { featureKey: 'voting' }));
  expect(screen.container.textContent).toContain('Verificar un recibo');
  expect(screen.container.textContent).toContain('La verificación nunca muestra cómo se emitió el voto.');
  expect(screen.container.textContent).not.toContain('Use the public receipt checker');
});

// #12334: the snapshot form's hint names the latest allowed day as a calendar
// date in the reader's language, not the stored 2026-11-11.
describe('chapter-health snapshot hint', () => {
  it.each<['en' | 'es', string]>([
    ['en', 'Use a real date no later than Nov 11, 2026 and whole-number measures.'],
    ['es', 'Usa una fecha válida que no sea posterior al 11 nov 2026 y escribe las medidas como números enteros.'],
  ])('names the latest allowed day as a date in %s', async (language, hint) => {
    port.role = 'advisor';
    port.language = language;
    screen = await render(React.createElement(component(chapter()), { title: 'Campaign health' }));
    await press(getExposed(screen.container, nativeCatalogLabel(language, 'Record measurement')));
    expect(screen.container.textContent).toContain(hint);
    expect(screen.container.textContent).not.toContain('2026-11-11 and');
  });
});
