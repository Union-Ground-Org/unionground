import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '../testing/reactNativeStandIn';
import { firstChapterSetupCopy } from '../lib/chapterAdministrationCopy';
import { noChapterYetCopy } from '../lib/noChapterYetCopy';
import type * as LivedInService from '../services/livedIn';

// BUG-UNIONGROUND-PHONE-NO-CHAPTER-SCREENS-BLAME-THE-ROLE-OR-NAME-A-CHAPTER-20261202
// (#11708, background #9594): the event read lists only the reader's chapter's
// events, so a person in no chapter always read "No events" and "Published
// chapter events will appear here." with nothing about why. The mocks follow
// calendarExportFailure.screen.test.tsx.

const backend = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  eventFixtures: vi.fn<() => LivedInService.LivedInEvent[] | undefined>(),
  chapterless: false,
  scopeConfirmed: true,
  organizationRoles: [] as string[],
  adminScope: null as unknown,
  chapterTerm: undefined as string | undefined,
  chaptersTerm: undefined as string | undefined,
  eventFailure: null as unknown,
  appointmentFailure: null as unknown,
  // When set, the real event read runs against this row.
  eventRow: null as Record<string, unknown> | null,
  historyFailure: null as unknown,
  cancelled: [] as string[],
  secondAppointment: false,
  announced: [] as string[],
}));

vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
const nav = vi.hoisted(() => ({
  back: vi.fn(),
  replace: vi.fn(),
  setOptions: vi.fn(),
  hardwareBack: null as null | (() => boolean),
}));
// #13175: the staff survey results reached through LiveLivedInScreens draw a Pareto chart with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
// #12808 (#13549): a view drawn on a status pill surface says
// which one, so the event pill's tone can be read from the rendered screen.
const PILL_SURFACES: ReadonlySet<string> = new Set(['statusOkSoft', 'statusDueSoft', 'statusDangerSoft', 'statusInfoSoft', 'background']);
vi.mock('react-native', async () => {
  const stand = await import('../testing/reactNativeStandIn');
  const View = (props: Parameters<typeof stand.View>[0]) => {
    const background: unknown = (stand.StyleSheet.flatten(props.style) as { backgroundColor?: unknown }).backgroundColor;
    return typeof background === 'string' && PILL_SURFACES.has(background) ? h('div', { 'data-surface': background }, h(stand.View, props)) : h(stand.View, props);
  };
  return { ...stand, View,
  BackHandler: { addEventListener: (_event: string, callback: () => boolean) => {
    nav.hardwareBack = callback;
    return { remove: () => { if (nav.hardwareBack === callback) nav.hardwareBack = null; } };
  } },
  };
});
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({
  useIsFocused: () => true,
  useNavigation: () => nav,
  useRouter: () => ({ canGoBack: () => true, back: nav.back, replace: nav.replace }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../components/TopChrome', () => ({
  FrostedCapsule: ({ children }: { children?: ReactNode }) => h('div', null, children),
  withAlpha: (hex: string) => hex,
}));
const NO_CHAPTER_READ = [{ organizationID: 'org-fixture', chapterID: null }];
const IN_CHAPTER_READ = [{ organizationID: 'org-fixture', chapterID: 'chapter-fixture' }];
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    session: null, mode: 'authenticated', organizationID: 'org-fixture', chapterMemberships: [], sessionRestricted: false,
    // The provider keeps one array per membership read; a new array is a new read.
    confirmedMembershipScope: backend.chapterless ? NO_CHAPTER_READ : backend.scopeConfirmed ? IN_CHAPTER_READ : null,
    captureAuthenticatedSessionGuard: () => () => true, authorizedRoles: ['member'], chapterRoles: [], organizationRoles: backend.organizationRoles,
    dashboard: { member: { chapterID: backend.chapterless ? null : 'chapter-fixture', language: backend.language } }, memberLanguage: backend.language,
    sampleHat: null, liveSampleBackend: false,
  }),
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: (_tokens, key) => typeof key === 'string' && PILL_SURFACES.has(key) ? key : '#123456' }) }));
vi.mock('./TaskDocumentHandoffProvider', () => ({ useTaskDocumentHandoff: () => ({ active: false, pending: null }) }));
vi.mock('./WorkFilterPresetsCard', () => ({ WorkFilterButton: () => null, WorkFilterPresetsCard: () => null }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null, NativeCoachMark: () => null, NativeOrgStartGuide: () => null }));
vi.mock('./RightsResumeReading', () => ({ ContinueReadingCard: () => null, RightsReadingSections: () => null, rightsBookmarks: {}, useRightsBookmark: () => null, useRightsReadingScope: () => null }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: () => null }));
vi.mock('../components/AskCompassButton', () => ({ AskCompassButton: () => null }));
vi.mock('../components/AttachmentPanel', () => ({ AttachmentPanel: () => null }));
vi.mock('../components/QuarterlySurveyGate', () => ({ QuarterlySurveyGate: () => null }));
vi.mock('./ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => null }));
vi.mock('./learning/LearningContentManager', () => ({ LearningContentManager: () => null }));
vi.mock('./learning/LearningLibrarySection', () => ({ LearningLibrarySection: () => null }));
vi.mock('./CaseRowTopicCards', () => ({ ChapterCaseRowTopicCard: () => null }));
vi.mock('./AppointmentBookingCard', () => ({ AppointmentBookingCard: () => null }));
vi.mock('./AppointmentHoursCard', () => ({ AppointmentHoursCard: () => null }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => null }));
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: () => null }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => (message: string) => { backend.announced.push(message); return () => { backend.cancelled.push(message); }; } }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn() } }));
vi.mock('../services/memberSurveys', () => ({ loadMobileMemberSurveys: vi.fn(), saveMobileSurveySession: vi.fn(), submitMobileSurveySession: vi.fn() }));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(async () => 'saved'), isCalendarExportAvailable: () => true }));
const future = () => new Date(Date.now() + 3 * 24 * 60 * 60 * 1_000).toISOString();
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string } } | null) => ({ ...stubSessionWriter(() => null, session?.user?.id ?? 'member-a'), check: async () => 'current' }),
  getSupabaseClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: backend.eventRow, error: null }) }) }) }) }),
  assertFreshMobileCalendarSession: async () => 'member-a',
  loadMobileAdminChapterScope: async () => backend.adminScope,
  loadMobileMemberReportCard: vi.fn(),
  loadMobileAppointments: async () => [
    { id: 'appointment-1', startsAt: future(), endsAt: future(), status: 'confirmed', appointmentType: 'office_hours' },
    ...backend.secondAppointment ? [{ id: 'appointment-2', startsAt: future(), endsAt: future(), status: 'confirmed', appointmentType: 'grievance_followup' }] : [],
  ],
  loadMobileSupervisedAppointments: async () => [],
  // A pending promise holds the read open (ledger 807 overlap); anything else is the failure.
  loadMobileAppointmentHistory: async () => { if (backend.historyFailure instanceof Promise) return backend.historyFailure; throw backend.historyFailure; },
  prepareAuthorizedAppointmentCalendarExport: async () => { throw backend.appointmentFailure; },
}));
vi.mock('../services/livedIn', async (importOriginal) => {
  const real: typeof LivedInService = await importOriginal();
  return {
    loadMobileEventsHistory: async () => backend.eventFixtures() ?? [{
      id: 'event-1', chapterID: 'chapter-fixture', title: 'Campaign meeting', summary: '', startsAt: future(), endsAt: null, location: 'Hall',
      eventKind: 'meeting', eventDate: null, cancelled: false, cancellationReason: null, rsvp: null, checkedInAt: null, checkInOffered: false, rsvpOpen: true,
    }],
    prepareAuthorizedEventCalendarExport: async (id: string, now: number) => {
      if (backend.eventRow) return real.prepareAuthorizedEventCalendarExport(id, now);
      throw backend.eventFailure;
    },
  };
});

// #11718 follow-up: the organization's chapter term, as #11702 mocks it.
vi.mock('../services/memberSwitches', async (original) => ({
  ...(await original() as typeof import('../services/memberSwitches')),
  useMemberChapterLabel: (active: boolean) => active ? backend.chapterTerm : undefined,
  useMemberNavigationLabels: (options: { chapter?: boolean }) => options.chapter ? { chapterTerm: backend.chapterTerm, chaptersTerm: backend.chaptersTerm } : {},
}));

import { LiveLivedInScreen } from './LiveLivedInScreens';

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
let view: Rendered | null = null;
async function openEvents(featureKey: 'events' | 'events-desk' = 'events'): Promise<string> {
  view = await render(h(LiveLivedInScreen, { featureKey }));
  await settle();
  return view.container.textContent ?? '';
}
const EMPTY_BODY = { en: 'Published campaign meetings will appear here.', es: 'Aquí aparecerán las reuniones publicadas de la campaña.' };

beforeEach(() => {
  backend.language = 'en'; backend.eventFixtures.mockReset(); backend.eventFixtures.mockReturnValue([]);
  backend.chapterless = false; backend.scopeConfirmed = true; backend.organizationRoles = []; backend.adminScope = null; backend.chapterTerm = undefined; backend.chaptersTerm = undefined;
});
afterEach(async () => { await view?.unmount(); view = null; });

describe.each(['en', 'es'] as const)('Meetings for a person in no campaign, in %s', (language) => {
  const copy = noChapterYetCopy[language];
  beforeEach(() => { backend.language = language; });

  it('says meetings belong to a campaign and who adds workers, instead of an unexplained empty list', async () => {
    backend.chapterless = true;
    const shown = await openEvents();
    expect(shown).toContain(copy.title);
    expect(shown).toContain(copy.place.events);
    expect(shown).toContain(copy.whoAdds);
    expect(shown).not.toContain(EMPTY_BODY[language]);
  });

  it('gives an administrator of an organization with no campaigns the first-chapter setup directions', async () => {
    backend.chapterless = true;
    backend.organizationRoles = ['admin'];
    backend.adminScope = { scope: 'organization', chapterID: null, chapters: [] };
    const shown = await openEvents();
    expect(shown).toContain(firstChapterSetupCopy[language].title);
    expect(shown).toContain(firstChapterSetupCopy[language].directions);
    expect(shown).not.toContain(copy.whoAdds);
  });

  it('keeps the plain empty list for a person in a campaign and while the membership read is unconfirmed', async () => {
    expect(await openEvents()).toContain(EMPTY_BODY[language]);
    await view?.unmount();
    backend.scopeConfirmed = false;
    const pending = await openEvents();
    expect(pending).toContain(EMPTY_BODY[language]);
    expect(pending).not.toContain(copy.title);
  });
});

describe('Meetings for a person in no campaign, with the organization campaign term', () => {
  it('uses the terms in its own sentences and in the website labels of the setup directions', async () => {
    backend.chapterless = true;
    backend.chapterTerm = 'Branch';
    const shown = await openEvents();
    expect(shown).toContain('You’re not in a branch yet');
    expect(shown).toContain('Meetings are published to the workers of a branch.');
    expect(shown).toContain('An organization Admin adds workers to a branch.');
    expect(shown).not.toContain(noChapterYetCopy.en.title);
    await view?.unmount();
    backend.organizationRoles = ['admin'];
    backend.adminScope = { scope: 'organization', chapterID: null, chapters: [] };
    const setup = await openEvents();
    expect(setup).toContain('Meetings are published to the workers of a branch.');
    // #11793: the website renames Add chapter with the singular term and the heading with the plural one.
    expect(setup).toContain('On the website, open Organization & campaigns under Admin and choose Add branch.');
    expect(setup).not.toContain(firstChapterSetupCopy.en.directions);
    await view?.unmount();
    backend.chaptersTerm = 'Branches';
    const plural = await openEvents();
    expect(plural).toContain('This organization has no branches yet');
    expect(plural).toContain('On the website, open Organization & branches under Admin and choose Add branch.');
  });
});

// #12808 (#13549): the event pill's tone, read from the
// rendered screen. An unanswered meeting is due only where its RSVP buttons
// show; with RSVPs closed nothing is owed, so it is neutral.
describe('meeting pill tones', () => {
  it('draws cancelled neutral, going ok, unanswered upcoming due and RSVP-closed neutral', async () => {
    const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1_000).toISOString();
    const meeting = (id: string, days: number, fields: Partial<LivedInService.LivedInEvent>): LivedInService.LivedInEvent => ({
      id, chapterID: 'chapter-fixture', title: `Meeting ${id}`, summary: '', startsAt: inDays(days), endsAt: null, location: 'Hall',
      eventKind: 'meeting', eventDate: null, cancelled: false, cancellationReason: null, rsvp: null, checkedInAt: null, checkInOffered: false, rsvpOpen: true, ...fields,
    });
    backend.eventFixtures.mockReturnValue([
      meeting('a', 1, { cancelled: true }),
      meeting('b', 2, { rsvp: 'going' }),
      meeting('c', 3, {}),
      meeting('d', 4, { rsvpOpen: false }),
    ]);
    await openEvents();
    const pills = [...view!.container.querySelectorAll('[data-surface]')]
      .map((element) => [element.textContent, element.getAttribute('data-surface')])
      .filter(([text]) => ['Cancelled', 'Going', 'No RSVP'].includes(text ?? ''));
    // The list may place a cancelled meeting apart; the pairs, not their order, are the claim.
    expect(pills.map((pair) => pair.join(' on ')).sort()).toEqual(['Cancelled on background', 'Going on statusOkSoft', 'No RSVP on background', 'No RSVP on statusDueSoft']);
  });
});
