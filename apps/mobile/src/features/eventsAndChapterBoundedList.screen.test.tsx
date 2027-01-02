// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, type as typeInto, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { WindowMetrics } from '../lib/readingRegions';
import type * as LivedInService from '../services/livedIn';

// BUG-UNIONGROUND-PHONE-EVENTS-AND-CHAPTER-LISTS-EXCEED-ACCESSIBILITY-TREE-20261214 (#14400):
// Demo Events (324 events) and Admin My chapter (434 cards) exceeded iOS's 5,000-node
// accessibility tree cap when every item rendered at once. Each section now renders a
// bounded initial page behind a clear English/Spanish "Show earlier" / "Show more" control
// while keeping headings, total counts, reading order, focus order and labels unchanged.

const backend = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  roles: ['steward'] as string[],
  chapterID: 'chapter-a' as string | null,
  events: [] as LivedInService.LivedInEvent[],
  chapter: { documents: [], records: [], broadcasts: [] } as LivedInService.LivedInChapter,
  documentBodies: new Map<string, LivedInService.LivedInChapterDocument>(),
}));

vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('expo-router', () => ({
  useIsFocused: () => true,
  useNavigation: () => ({ setOptions: vi.fn() }),
  useRouter: () => ({ canGoBack: () => true, back: vi.fn(), replace: vi.fn() }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../components/TopChrome', () => ({
  FrostedCapsule: ({ children }: { children?: ReactNode }) => h('div', null, children),
  withAlpha: (hex: string) => hex,
}));
vi.mock('../lib/screenBack', () => ({ useScreenBackInterceptor: () => undefined }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York' }) }));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    session: null,
    mode: 'authenticated',
    organizationID: 'org-fixture',
    chapterMemberships: [],
    sessionRestricted: false,
    confirmedMembershipScope: [{ organizationID: 'org-fixture', chapterID: backend.chapterID }],
    captureAuthenticatedSessionGuard: () => () => true,
    authorizedRoles: backend.roles,
    chapterRoles: backend.roles,
    organizationRoles: [],
    dashboard: { member: { id: 'member-a', chapterID: backend.chapterID, language: backend.language } },
    memberLanguage: backend.language,
    sampleHat: null,
    liveSampleBackend: false,
    sharedDemoVisit: null,
  }),
}));
vi.mock('../theme/ThemeProvider', () => ({
  useTheme: () => new Proxy({}, { get: () => '#123456' }),
}));
vi.mock('./NativeUnitSettings', () => ({ NativeUnitSettingsEditor: () => null, NativeUnitWorkloadEntry: () => null }));
vi.mock('./CaseRowTopicCards', () => ({ ChapterCaseRowTopicCard: () => null }));
vi.mock('./ScheduleMeetingCard', () => ({ ScheduleMeetingCard: () => null }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null, NativeCoachMark: () => null, NativeOrgStartGuide: () => null }));
vi.mock('./RightsResumeReading', () => ({ ContinueReadingCard: () => null, RightsReadingSections: () => null, rightsBookmarks: {}, useRightsBookmark: () => null, useRightsReadingScope: () => null }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: () => null }));
vi.mock('../components/AskCompassButton', () => ({ AskCompassButton: () => null }));
vi.mock('../components/AttachmentPanel', () => ({ AttachmentPanel: () => null }));
vi.mock('../components/QuarterlySurveyGate', () => ({ QuarterlySurveyGate: () => null }));
vi.mock('./ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => null }));
vi.mock('./learning/LearningContentManager', () => ({ LearningContentManager: () => null }));
vi.mock('./learning/LearningLibrarySection', () => ({ LearningLibrarySection: () => null }));
vi.mock('./TaskDocumentHandoffProvider', () => ({ useTaskDocumentHandoff: () => ({ active: false, pending: null }) }));
vi.mock('./AppointmentHoursCard', () => ({ AppointmentHoursCard: () => null }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => null }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn() } }));
vi.mock('../services/memberSurveys', () => ({ loadMobileMemberSurveys: vi.fn(), saveMobileSurveySession: vi.fn(), submitMobileSurveySession: vi.fn() }));
vi.mock('../services/chapterSurveys', () => ({ CHAPTER_SURVEY_QUESTION: 'q', loadMobileChapterSurveys: vi.fn(), submitMobileChapterSurvey: vi.fn() }));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(async () => 'saved'), isCalendarExportAvailable: () => false }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => null, session?.user?.id ?? 'member-a'),
  loadMobileMemberReportCard: vi.fn(),
}));
vi.mock('../services/livedIn', async (importOriginal) => {
  const real: typeof LivedInService = await importOriginal();
  return {
    ...real,
    loadMobileEventsHistory: async () => backend.events,
    loadMobileChapterHistory: async () => backend.chapter,
    loadMobileChapterDocument: async (id: string) => {
      const found = backend.documentBodies.get(id);
      if (!found) throw new Error('missing');
      return found;
    },
    markMobileBroadcastRead: vi.fn(async () => undefined),
    setMobileEventRsvp: vi.fn(async () => undefined),
  };
});

import { LiveLivedInScreen } from './LiveLivedInScreens';

const HOUR = 60 * 60 * 1_000;
const DAY = 24 * HOUR;
const SECTION_CAP = 10;

let view: Rendered | null = null;

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

async function open(featureKey: 'events' | 'events-desk' | 'chapter'): Promise<Rendered> {
  view = await render(h(LiveLivedInScreen, { featureKey }));
  await settle();
  return view;
}

function headingsOf(screen: Rendered): string[] {
  return [...screen.container.querySelectorAll('[role="heading"]')].map((node) => node.textContent ?? '');
}

function makeEvent(id: string, title: string, offsetMs: number, overrides: Partial<LivedInService.LivedInEvent> = {}): LivedInService.LivedInEvent {
  const start = Date.now() + offsetMs;
  return {
    id,
    chapterID: 'chapter-a',
    title,
    summary: '',
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(start + HOUR).toISOString(),
    location: 'County Hall',
    cancelled: false,
    cancellationReason: null,
    rsvp: null,
    checkedInAt: null,
    checkInOffered: false,
    rsvpOpen: true,
    eventKind: 'meeting',
    ...overrides,
  };
}

function seedDemoScaleEvents() {
  const upcomingChapter = Array.from({ length: 12 }, (_, index) =>
    makeEvent(`uc-${index + 1}`, `Campaign upcoming ${index + 1}`, (index + 1) * DAY, { chapterID: 'chapter-a' }),
  );
  const upcomingOther = Array.from({ length: 13 }, (_, index) =>
    makeEvent(`uo-${index + 1}`, `Other upcoming ${index + 1}`, (index + 1) * DAY + HOUR, { chapterID: 'chapter-b' }),
  );
  const recentlyEnded = Array.from({ length: 12 }, (_, index) =>
    makeEvent(`re-${index + 1}`, `Recently ended meeting ${index + 1}`, -(index + 2) * (20 * 60 * 1_000), {
      endsAt: new Date(Date.now() - (index + 1) * (10 * 60 * 1_000)).toISOString(),
    }),
  );
  const cancelledUpcoming = Array.from({ length: 12 }, (_, index) =>
    makeEvent(`cx-${index + 1}`, `Cancelled meeting ${index + 1}`, (index + 2) * DAY, { cancelled: true }),
  );
  const past = Array.from({ length: 45 }, (_, index) =>
    makeEvent(`p-${index + 1}`, `Past meeting ${index + 1}`, -(index + 2) * DAY),
  );
  backend.events = [...upcomingChapter, ...upcomingOther, ...recentlyEnded, ...cancelledUpcoming, ...past];
}

function seedDemoScaleChapter() {
  const documents = Array.from({ length: 15 }, (_, index) => ({
    id: `doc-${index + 1}`,
    kind: 'contract',
    title: `Contract document ${index + 1}`,
    summary: `Summary ${index + 1}`,
    version: 1,
    updatedAt: '2026-11-01T14:00:00Z',
  }));
  backend.documentBodies = new Map(documents.map((doc) => [doc.id, { ...doc, body: `Full body of ${doc.title}` }]));
  const records = Array.from({ length: 35 }, (_, index) => ({
    id: `rec-${index + 1}`,
    kind: 'minutes',
    title: `Campaign record ${index + 1}`,
    body: `Record body ${index + 1}`,
    occurredAt: '2026-10-01T14:00:00Z',
  }));
  const broadcasts = Array.from({ length: 40 }, (_, index) => ({
    id: `br-${index + 1}`,
    sender: 'Campaign chair',
    title: `Worker briefing ${index + 1}`,
    body: `Briefing body ${index + 1}`,
    publishedAt: '2026-11-15T14:00:00Z',
    readAt: null,
  }));
  backend.chapter = { documents, records, broadcasts };
}

beforeEach(() => {
  backend.language = 'en';
  backend.roles = ['steward'];
  backend.chapterID = 'chapter-a';
  backend.events = [];
  backend.chapter = { documents: [], records: [], broadcasts: [] };
  backend.documentBodies.clear();
});

afterEach(async () => {
  await view?.unmount();
  view = null;
});

it('changes document in place on Duo and keeps the reader open after folding', async () => {
  backend.roles = ['admin'];
  seedDemoScaleChapter();
  const page = (width: number) => h(WindowMetrics.Provider, { value: { width, height: 669, fontScale: 1 } },
    h(LiveLivedInScreen, { featureKey: 'chapter' }));
  view = await render(page(951));
  await settle();
  await press(getExposed(view.container, 'Read Contract document 1'));
  await settle();
  await press(getExposed(view.container, 'Contract document 2'));
  await settle();
  expect(view.container.textContent).toContain('Full body of Contract document 2');
  expect(view.container.textContent).not.toContain('Full body of Contract document 1');
  await view.rerender(page(466));
  expect(view.container.textContent).toContain('Full body of Contract document 2');
  expect(view.container.querySelector('[role="tablist"]')).toBeNull();
});

describe.each<{
  language: 'en' | 'es';
  upcomingHeading: string;
  chapterGroup: string;
  otherGroup: string;
  endedHeading: string;
  cancelledHeading: string;
  pastHeading: string;
  moreUpcoming: string;
  moreEnded: string;
  moreCancelled: string;
  earlierPast: string;
}>([
  {
    language: 'en',
    upcomingHeading: 'Upcoming · 25',
    chapterGroup: 'Meetings in this campaign',
    otherGroup: 'Other meetings',
    endedHeading: 'Recently ended meetings · 12',
    cancelledHeading: 'Cancelled upcoming meetings · 12',
    pastHeading: 'Past · 45',
    moreUpcoming: 'Show more upcoming meetings',
    moreEnded: 'Show more recently ended meetings',
    moreCancelled: 'Show more cancelled meetings',
    earlierPast: 'Show earlier meetings',
  },
  {
    language: 'es',
    upcomingHeading: 'Próximas reuniones · 25',
    chapterGroup: 'Reuniones de esta campaña',
    otherGroup: 'Otras reuniones',
    endedHeading: 'Reuniones recién terminadas · 12',
    cancelledHeading: 'Próximas reuniones canceladas · 12',
    pastHeading: 'Reuniones pasadas · 45',
    moreUpcoming: 'Mostrar más reuniones próximas',
    moreEnded: 'Mostrar más reuniones recién terminadas',
    moreCancelled: 'Mostrar más reuniones canceladas',
    earlierPast: 'Mostrar reuniones anteriores',
  },
])('bounded Meetings list in $language (#14400)', ({
  language, upcomingHeading, chapterGroup, otherGroup, endedHeading, cancelledHeading, pastHeading,
  moreUpcoming, moreEnded, moreCancelled, earlierPast,
}) => {
  it.each(['events', 'events-desk'] as const)('bounds initial rendered items on %s and reveals more on request', async (featureKey) => {
    backend.language = language;
    seedDemoScaleEvents();
    const screen = await open(featureKey);

    const initialHeadings = headingsOf(screen);
    const renderedUpcoming = initialHeadings.filter((title) => title.startsWith('Campaign upcoming ') || title.startsWith('Other upcoming '));
    const renderedEnded = initialHeadings.filter((title) => title.startsWith('Recently ended meeting '));
    const renderedCancelled = initialHeadings.filter((title) => title.startsWith('Cancelled meeting '));
    const renderedPast = initialHeadings.filter((title) => title.startsWith('Past meeting '));

    expect(renderedUpcoming).toHaveLength(SECTION_CAP);
    expect(renderedEnded).toHaveLength(SECTION_CAP);
    expect(renderedCancelled).toHaveLength(SECTION_CAP);
    expect(renderedPast).toHaveLength(SECTION_CAP);

    // Headings keep full totals, reading order, and omit an empty "Other events" subheading until revealed.
    expect(initialHeadings).toContain(upcomingHeading);
    expect(initialHeadings).toContain(chapterGroup);
    expect(initialHeadings).not.toContain(otherGroup);
    expect(initialHeadings).toContain(endedHeading);
    expect(initialHeadings).toContain(cancelledHeading);
    expect(initialHeadings).toContain(pastHeading);
    expect(initialHeadings.indexOf(upcomingHeading)).toBeLessThan(initialHeadings.indexOf(endedHeading));
    expect(initialHeadings.indexOf(endedHeading)).toBeLessThan(initialHeadings.indexOf(cancelledHeading));
    expect(initialHeadings.indexOf(cancelledHeading)).toBeLessThan(initialHeadings.indexOf(pastHeading));

    // Past events remain newest first (Past meeting 1..10).
    expect(renderedPast[0]).toBe('Past meeting 1');
    expect(renderedPast[9]).toBe('Past meeting 10');

    // Asking for more upcoming events reveals the remaining chapter events and then Other events under its heading.
    await press(getExposed(screen.container, moreUpcoming));
    const afterMoreUpcoming = headingsOf(screen);
    expect(afterMoreUpcoming.filter((title) => title.startsWith('Campaign upcoming ') || title.startsWith('Other upcoming '))).toHaveLength(20);
    expect(afterMoreUpcoming).toContain(otherGroup);
    expect(afterMoreUpcoming.indexOf(chapterGroup)).toBeLessThan(afterMoreUpcoming.indexOf('Campaign upcoming 12'));
    expect(afterMoreUpcoming.indexOf('Campaign upcoming 12')).toBeLessThan(afterMoreUpcoming.indexOf(otherGroup));
    expect(afterMoreUpcoming.indexOf(otherGroup)).toBeLessThan(afterMoreUpcoming.indexOf('Other upcoming 1'));

    // Asking for more recently ended events shows the remaining 2 and removes the control.
    await press(getExposed(screen.container, moreEnded));
    expect(headingsOf(screen).filter((title) => title.startsWith('Recently ended meeting '))).toHaveLength(12);
    expect(() => getExposed(screen.container, moreEnded)).toThrow();

    // Asking for more cancelled events shows the remaining 2 and removes the control.
    await press(getExposed(screen.container, moreCancelled));
    expect(headingsOf(screen).filter((title) => title.startsWith('Cancelled meeting '))).toHaveLength(12);
    expect(() => getExposed(screen.container, moreCancelled)).toThrow();

    // Asking for earlier past events reveals the next page in order.
    await press(getExposed(screen.container, earlierPast));
    const afterEarlierPast = headingsOf(screen).filter((title) => title.startsWith('Past meeting '));
    expect(afterEarlierPast).toHaveLength(20);
    expect(afterEarlierPast[10]).toBe('Past meeting 11');
    expect(afterEarlierPast[19]).toBe('Past meeting 20');
  });
});

// Ledger 1845 (#14404): past the 10-card cut, an
// open check-in under "Other events" and the events a member said Going to keep
// their cards, in schedule order and bounded to one more page; a card the member
// answers stays put; the rest are counted in one line above "Show more".
function seedPinnedPastCut() {
  const ownChapter = Array.from({ length: 12 }, (_, index) =>
    makeEvent(`uc-${index + 1}`, `Campaign upcoming ${index + 1}`, (index + 1) * DAY, { chapterID: 'chapter-a' }),
  );
  const openCheckIn = makeEvent('other-now', 'Other meeting in progress', -30 * 60 * 1_000, { chapterID: 'chapter-b', checkInOffered: true });
  const going = Array.from({ length: 12 }, (_, index) =>
    makeEvent(`og-${index + 1}`, `Other going ${index + 1}`, (index + 1) * DAY + 2 * HOUR, { chapterID: 'chapter-b', rsvp: 'going' }),
  );
  backend.events = [...ownChapter, openCheckIn, ...going];
}

function cardTitles(screen: Rendered): string[] {
  return headingsOf(screen).filter((title) => /^(Campaign upcoming|Campaign opening|Going meeting|Other going|Other open|Other focused|Other meeting in progress)/.test(title));
}

describe.each<{
  language: 'en' | 'es';
  otherGroup: string;
  moreUpcoming: string;
  goingThree: string;
  goingFortyThree: string;
  waitingOne: string;
  waitingTwo: string;
  cantGoLabel: string;
  rsvpLabel: (title: string) => string;
  checkInLabel: (title: string) => string;
}>([
  {
    language: 'en',
    otherGroup: 'Other meetings',
    moreUpcoming: 'Show more upcoming meetings',
    goingThree: "You're going to 3 more meetings below.",
    goingFortyThree: "You're going to 43 more meetings below.",
    waitingOne: '1 more meeting below needs your RSVP or check-in.',
    waitingTwo: '2 more meetings below need your RSVP or check-in.',
    cantGoLabel: "Can't go",
    rsvpLabel: (title) => `RSVP for ${title}`,
    checkInLabel: (title) => `Check-in code for ${title}`,
  },
  {
    language: 'es',
    otherGroup: 'Otras reuniones',
    moreUpcoming: 'Mostrar más reuniones próximas',
    goingThree: 'Más abajo hay 3 reuniones más a las que asistirás.',
    goingFortyThree: 'Más abajo hay 43 reuniones más a las que asistirás.',
    waitingOne: 'Más abajo hay 1 reunión más en la que debes confirmar o registrar tu asistencia.',
    waitingTwo: 'Más abajo hay 2 reuniones más en las que debes confirmar o registrar tu asistencia.',
    cantGoLabel: 'No puedo asistir',
    rsvpLabel: (title) => `Confirmación de asistencia para ${title}`,
    checkInLabel: (title) => `Código de asistencia para ${title}`,
  },
])('meetings a worker must not lose past the cut in $language (ledger 1845 & 1849)', ({
  language, otherGroup, moreUpcoming, goingThree, goingFortyThree, waitingOne, waitingTwo, cantGoLabel, rsvpLabel, checkInLabel,
}) => {
  it('keeps an open check-in at position 13 and Going meetings shown, bounded and in order', async () => {
    backend.language = language;
    seedPinnedPastCut();
    const screen = await open('events');

    const titles = cardTitles(screen);
    // 10 cards of the page, the open check-in, then 9 Going events: one more page at most.
    expect(titles).toHaveLength(2 * SECTION_CAP);
    expect(titles.slice(0, SECTION_CAP)).toEqual(Array.from({ length: SECTION_CAP }, (_, index) => `Campaign upcoming ${index + 1}`));
    expect(titles.slice(SECTION_CAP)).toEqual(['Other meeting in progress', ...Array.from({ length: 9 }, (_, index) => `Other going ${index + 1}`)]);
    const headings = headingsOf(screen);
    expect(headings.indexOf('Campaign upcoming 10')).toBeLessThan(headings.indexOf(otherGroup));
    expect(headings.indexOf(otherGroup)).toBeLessThan(headings.indexOf('Other meeting in progress'));
    expect(getExposed(screen.container, checkInLabel('Other meeting in progress'))).toBeTruthy();

    // What stays behind the button is said once, above it.
    const text = screen.container.textContent ?? '';
    expect(text).toContain(goingThree);
    expect(text).toContain(waitingTwo);
    expect(text.indexOf(goingThree)).toBeLessThan(text.indexOf(moreUpcoming));
    expect(text.indexOf(waitingTwo)).toBeLessThan(text.indexOf(moreUpcoming));

    // A Going card past the cut that the member answers stays where it is
    // inside the 10-card allowance without pulling an extra card in.
    const rsvp = screen.container.querySelector(`[aria-label="${rsvpLabel('Other going 1')}"]`);
    const cantGo = rsvp?.querySelector(`[aria-label="${cantGoLabel}"]`);
    expect(cantGo).toBeTruthy();
    await press(cantGo!);
    await settle();
    expect(cardTitles(screen)).toHaveLength(2 * SECTION_CAP);
    expect(cardTitles(screen)).toContain('Other going 1');
    expect(cardTitles(screen)).not.toContain('Other going 10');
    expect(screen.container.textContent).toContain(goingThree);

    // Show more reveals the remaining hidden cards in one tap.
    await press(getExposed(screen.container, moreUpcoming));
    expect(cardTitles(screen)).toHaveLength(25);
    expect(screen.container.textContent).not.toContain(goingThree);
    expect(() => getExposed(screen.container, moreUpcoming)).toThrow();
  });

  it('reveals hidden meetings on one tap of Show more even when the next ten are all pinned', async () => {
    backend.language = language;
    backend.events = Array.from({ length: 21 }, (_, index) =>
      makeEvent(`uc-${index + 1}`, `Campaign upcoming ${index + 1}`, (index + 1) * DAY, {
        chapterID: 'chapter-a',
        rsvp: index >= SECTION_CAP && index < 2 * SECTION_CAP ? 'going' : null,
      }),
    );
    const screen = await open('events');

    expect(cardTitles(screen)).toHaveLength(2 * SECTION_CAP);
    expect(cardTitles(screen)).not.toContain('Campaign upcoming 21');
    expect(screen.container.textContent).toContain(waitingOne);

    // One tap skips the 10 already-pinned cards and reveals event 21 right away.
    await press(getExposed(screen.container, moreUpcoming));
    expect(cardTitles(screen)).toHaveLength(21);
    expect(cardTitles(screen)).toContain('Campaign upcoming 21');
    expect(screen.container.textContent).not.toContain(waitingOne);
    expect(() => getExposed(screen.container, moreUpcoming)).toThrow();
  });

  it('keeps repeated RSVP changes past the cut within the 10-card pin bound', async () => {
    backend.language = language;
    backend.events = Array.from({ length: 63 }, (_, index) =>
      makeEvent(`g-${index + 1}`, `Going meeting ${index + 1}`, (index + 1) * DAY, {
        chapterID: 'chapter-a',
        rsvp: 'going',
      }),
    );
    const screen = await open('events');

    expect(cardTitles(screen)).toHaveLength(2 * SECTION_CAP);
    expect(screen.container.textContent).toContain(goingFortyThree);

    // Changing every pinned Going card to Can't go never recruits extra cards past 20.
    for (let number = SECTION_CAP + 1; number <= 2 * SECTION_CAP; number += 1) {
      const title = `Going meeting ${number}`;
      const rsvp = screen.container.querySelector(`[aria-label="${rsvpLabel(title)}"]`);
      const cantGo = rsvp?.querySelector(`[aria-label="${cantGoLabel}"]`);
      expect(cantGo).toBeTruthy();
      await press(cantGo!);
      await settle();
      expect(cardTitles(screen)).toHaveLength(2 * SECTION_CAP);
      expect(cardTitles(screen)).toContain(title);
      expect(cardTitles(screen)).not.toContain('Going meeting 21');
    }
    expect(screen.container.textContent).toContain(goingFortyThree);

    // One Show more tap still advances past the 10 acted cards to reveal Going meeting 21..30.
    await press(getExposed(screen.container, moreUpcoming));
    expect(cardTitles(screen)).toContain('Going meeting 21');
    expect(cardTitles(screen)).toContain('Going meeting 30');
  });

  it('keeps an explicitly focused check-in input mounted under contention for the last pin', async () => {
    backend.language = language;
    const baseNow = Date.now();
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseNow);
    try {
      const firstPage = Array.from({ length: SECTION_CAP }, (_, index) =>
        makeEvent(`uc-${index + 1}`, `Campaign upcoming ${index + 1}`, (index + 1) * (10 * 60 * 1_000), { chapterID: 'chapter-a' }),
      );
      const openingSoon = makeEvent('uc-opening', 'Campaign opening check-in', 2 * HOUR + 2 * 60 * 1_000, {
        chapterID: 'chapter-a',
        checkInOffered: true,
      });
      const moreOwnChapter = Array.from({ length: 11 }, (_, index) =>
        makeEvent(`uc-later-${index + 1}`, `Campaign upcoming ${SECTION_CAP + index + 2}`, (index + 1) * DAY, { chapterID: 'chapter-a' }),
      );
      const otherOpen = Array.from({ length: SECTION_CAP - 1 }, (_, index) =>
        makeEvent(`oc-${index + 1}`, `Other open ${index + 1}`, -(30 - index) * 60 * 1_000, {
          chapterID: 'chapter-b',
          checkInOffered: true,
        }),
      );
      const focusedOther = makeEvent('oc-focus', 'Other focused check-in', -20 * 60 * 1_000, {
        chapterID: 'chapter-b',
        checkInOffered: true,
      });
      backend.events = [...firstPage, openingSoon, ...moreOwnChapter, ...otherOpen, focusedOther];

      const screen = await open('events');
      expect(cardTitles(screen)).toHaveLength(2 * SECTION_CAP);
      expect(cardTitles(screen)).not.toContain('Campaign opening check-in');
      expect(cardTitles(screen)).toContain('Other focused check-in');

      const field = getExposed(screen.container, checkInLabel('Other focused check-in')) as HTMLInputElement;
      await act(async () => { field.focus(); });
      expect(document.activeElement).toBe(field);

      // Advance the clock so Chapter opening check-in enters its 2-hour window:
      // now 11 open check-ins compete for 10 pin slots, with Other focused check-in last in order.
      nowSpy.mockReturnValue(baseNow + 5 * 60 * 1_000);
      await typeInto(field, 'ABC123');

      expect(cardTitles(screen)).toHaveLength(2 * SECTION_CAP);
      expect(cardTitles(screen)).toContain('Campaign opening check-in');
      expect(cardTitles(screen)).not.toContain('Other open 9');
      expect(cardTitles(screen)).toContain('Other focused check-in');
      const afterContention = getExposed(screen.container, checkInLabel('Other focused check-in')) as HTMLInputElement;
      expect(afterContention).toBe(field);
      expect(document.activeElement).toBe(field);
      expect(afterContention.value).toBe('ABC123');

      // Show more advances the own-chapter page while Other focused check-in stays past the cut,
      // keeping the same focused input intact.
      await press(getExposed(screen.container, moreUpcoming));
      const afterShowMore = getExposed(screen.container, checkInLabel('Other focused check-in')) as HTMLInputElement;
      expect(afterShowMore).toBe(field);
      expect(document.activeElement).toBe(field);
      expect(afterShowMore.value).toBe('ABC123');
    } finally {
      nowSpy.mockRestore();
    }
  });
});

describe.each<{
  language: 'en' | 'es';
  documentsHeading: string;
  recordsHeading: string;
  briefingsHeading: string;
  moreDocuments: string;
  earlierRecords: string;
  earlierBriefings: string;
  readDocument12: string;
  backToDocuments: string;
}>([
  {
    language: 'en',
    documentsHeading: 'Documents · 15',
    recordsHeading: 'Records · 35',
    briefingsHeading: 'Briefings · 40',
    moreDocuments: 'Show more documents',
    earlierRecords: 'Show earlier records',
    earlierBriefings: 'Show earlier briefings',
    readDocument12: 'Read Contract document 12',
    backToDocuments: 'All campaign documents',
  },
  {
    language: 'es',
    documentsHeading: 'Documentos · 15',
    recordsHeading: 'Registros · 35',
    briefingsHeading: 'Comunicados · 40',
    moreDocuments: 'Mostrar más documentos',
    earlierRecords: 'Mostrar registros anteriores',
    earlierBriefings: 'Mostrar comunicados anteriores',
    readDocument12: 'Leer «Contract document 12»',
    backToDocuments: 'Todos los documentos de la campaña',
  },
])('bounded My campaign archive in $language (#14400)', ({
  language, documentsHeading, recordsHeading, briefingsHeading,
  moreDocuments, earlierRecords, earlierBriefings, readDocument12, backToDocuments,
}) => {
  it('bounds initial documents, records and briefings and reveals more in order', async () => {
    backend.language = language;
    backend.roles = ['admin'];
    seedDemoScaleChapter();
    const screen = await open('chapter');

    const initialHeadings = headingsOf(screen);
    expect(initialHeadings.filter((title) => title.startsWith('Contract document '))).toHaveLength(SECTION_CAP);
    expect(initialHeadings.filter((title) => title.startsWith('Campaign record '))).toHaveLength(SECTION_CAP);
    expect(initialHeadings.filter((title) => title.startsWith('Worker briefing '))).toHaveLength(SECTION_CAP);

    expect(initialHeadings).toContain(documentsHeading);
    expect(initialHeadings).toContain(recordsHeading);
    expect(initialHeadings).toContain(briefingsHeading);
    expect(initialHeadings.indexOf(documentsHeading)).toBeLessThan(initialHeadings.indexOf(recordsHeading));
    expect(initialHeadings.indexOf(recordsHeading)).toBeLessThan(initialHeadings.indexOf(briefingsHeading));

    // Reveal the remaining 5 documents, open #12, and confirm returning keeps it revealed.
    await press(getExposed(screen.container, moreDocuments));
    expect(headingsOf(screen).filter((title) => title.startsWith('Contract document '))).toHaveLength(15);
    expect(() => getExposed(screen.container, moreDocuments)).toThrow();
    await press(getExposed(screen.container, readDocument12));
    await settle();
    expect(screen.container.textContent).toContain('Full body of Contract document 12');
    await press(getExposed(screen.container, backToDocuments));
    expect(headingsOf(screen).filter((title) => title.startsWith('Contract document '))).toHaveLength(15);

    // Reveal earlier records and briefings one page at a time.
    await press(getExposed(screen.container, earlierRecords));
    expect(headingsOf(screen).filter((title) => title.startsWith('Campaign record '))).toHaveLength(20);
    await press(getExposed(screen.container, earlierBriefings));
    expect(headingsOf(screen).filter((title) => title.startsWith('Worker briefing '))).toHaveLength(20);
  });
});
