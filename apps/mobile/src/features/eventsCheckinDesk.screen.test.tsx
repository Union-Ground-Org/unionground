// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCameraStandIn } from '../testing/expoCameraStandIn';
import { liveRegionOf } from '../testing/liveRegion';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { WindowMetrics } from '../lib/readingRegions';
import { spacing } from '../theme/tokens';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import type * as LivedInService from '../services/livedIn';

// UX-UNIONGROUND-PHONE-CHECKIN-STATION-GATE-FOLLOWUPS-20261220 (#15017): the
// events desk rendered for each role the server admits to check people in
// (private.event_checkin_staff: Steward, Advisor, Admin of the event's
// chapter) shows Check in, Scan and Start station, and a station
// left on past the check-in window stays covering the desk, says check-in
// has closed and still asks before leaving.

const backend = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  scale: 1,
  roles: ['steward'] as string[],
  events: [] as LivedInService.LivedInEvent[],
  scan: null as null | ((eventID: string, token: string) => Promise<unknown>),
}));
const session = vi.hoisted(() => ({ user: { id: 'member-a', last_sign_in_at: '2026-12-20T09:00:00Z' } }));

vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  const { useLayoutEffect } = await import('react');
  const { useWindowMetrics } = await import('../lib/readingRegions');
  return {
    ...native,
    useWindowDimensions: () => ({ ...native.Dimensions.get(), fontScale: backend.scale }),
    View(props: Parameters<typeof native.View>[0]) {
      const { width } = useWindowMetrics();
      const style = native.StyleSheet.flatten(props.style) as { flexWrap?: string; width?: number | string };
      const row = style.flexWrap === 'wrap' && typeof props.onLayout === 'function';
      useLayoutEffect(() => {
        if (row && typeof props.onLayout === 'function') {
          props.onLayout({ nativeEvent: { layout: { width: width - 2 * spacing.lg } } });
        }
      }, [row, width, props.onLayout]);
      return h(native.View, { ...props, testID: props.onLayout && style.width ? 'cell-' + style.width : props.testID });
    },
  };
});
// The real Screen mounts its content again when the text size changes
// (FontScaleRelayout), so the stand-in page does too.
vi.mock('../components/ui', async () => {
  const { FontScaleRelayout } = await import('../components/FontScaleRelayout');
  return {
    ...await import('../testing/uiStandIn'),
    Screen: ({ children }: { children?: ReactNode }) => h('div', null, h(FontScaleRelayout, null, children)),
  };
});
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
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
    session,
    mode: 'authenticated',
    organizationID: 'org-fixture',
    chapterMemberships: [],
    sessionRestricted: false,
    confirmedMembershipScope: [{ organizationID: 'org-fixture', chapterID: 'chapter-a' }],
    captureAuthenticatedSessionGuard: () => () => true,
    authorizedRoles: backend.roles,
    chapterRoles: backend.roles,
    organizationRoles: [],
    dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: backend.language } },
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
const spoken = vi.hoisted(() => vi.fn<(words: string) => void>());
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => spoken }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), warning: vi.fn(async () => undefined), select: vi.fn() } }));
vi.mock('../services/memberSurveys', () => ({ loadMobileMemberSurveys: vi.fn(), saveMobileSurveySession: vi.fn(), submitMobileSurveySession: vi.fn() }));
vi.mock('../services/chapterSurveys', () => ({ CHAPTER_SURVEY_QUESTION: 'q', loadMobileChapterSurveys: vi.fn(), submitMobileChapterSurvey: vi.fn() }));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(async () => 'saved'), isCalendarExportAvailable: () => false }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (current: { user?: { id?: string } } | null) => stubSessionWriter(() => null, current?.user?.id ?? 'member-a'),
  loadMobileMemberReportCard: vi.fn(),
}));
vi.mock('../services/livedIn', async (importOriginal) => {
  const real: typeof LivedInService = await importOriginal();
  return {
    ...real,
    loadMobileEventsHistory: async () => backend.events,
    loadMobileChapterHistory: async () => ({ documents: [], records: [], broadcasts: [] }),
    scanMobileEventCheckin: (_writer: unknown, eventID: string, token: string) => backend.scan?.(eventID, token),
    setMobileEventRsvp: vi.fn(async () => undefined),
  };
});

import { resetCheckinSurface } from './events/checkinSurface';
import { STATION_CLOSED, STATION_PROMPT } from './events/CheckinStation';
import { LiveLivedInScreen } from './LiveLivedInScreens';

const HOUR = 60 * 60 * 1_000;
const TITLE = 'Winter committee member training';

let view: Rendered | null = null;

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

async function openDesk(): Promise<HTMLElement> {
  view = await render(h(LiveLivedInScreen, { featureKey: 'events-desk' }));
  await settle();
  return view.container as HTMLElement;
}

// A chapter meeting that started an hour ago: inside the check-in window,
// which closes four hours after the start.
function meeting(overrides: Partial<LivedInService.LivedInEvent> = {}): LivedInService.LivedInEvent {
  const start = Date.now() - HOUR;
  return {
    id: 'event-1',
    chapterID: 'chapter-a',
    title: TITLE,
    summary: '',
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(start + 2 * HOUR).toISOString(),
    location: 'County Hall',
    cancelled: false,
    cancellationReason: null,
    rsvp: null,
    checkedInAt: null,
    checkInOffered: true,
    rsvpOpen: true,
    eventKind: 'meeting',
    ...overrides,
  };
}

beforeEach(() => {
  backend.language = 'en';
  backend.scale = 1;
  backend.roles = ['steward'];
  backend.events = [meeting()];
  backend.scan = null;
  resetCameraStandIn();
  resetCheckinSurface();
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  vi.useRealTimers();
});

it.each<'en' | 'es'>(['en', 'es'])('keeps the staff check-in field and draft when a Duo folds or text grows (%s)', async (language) => {
  backend.language = language;
  backend.events = [meeting(), meeting({ id: 'second', title: 'Campaign meeting' })];
  const desk = (width: number) => h(WindowMetrics.Provider, { value: { width, height: 800, fontScale: backend.scale } },
    h(LiveLivedInScreen, { featureKey: 'events-desk' }));
  view = await render(desk(951));
  await settle();
  const cells = (width: string | number) => view!.container.querySelectorAll(`[data-testid="cell-${width}"]`);
  expect(cells(Math.floor((951 - 3 * spacing.lg) / 2))).toHaveLength(2);
  expect(cells('100%')).toHaveLength(1); // Upcoming spans both columns.
  const label = (language === 'es' ? 'Código de asistencia del trabajador para ' : 'Worker check-in code for ') + TITLE;
  const field = getExposed(view.container, label) as HTMLInputElement;
  await act(async () => field.focus());
  await type(field, 'ABC123');
  // A fold changes only the width: the same field, still focused.
  await view.rerender(desk(390));
  expect(cells('100%')).toHaveLength(3);
  expect(getExposed(view.container, label)).toBe(field);
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('ABC123');
  // A new text size mounts the page again: a new field with the same draft,
  // stacked although the pane is wide.
  backend.scale = 1.6;
  await view.rerender(desk(951));
  expect(cells('100%')).toHaveLength(3);
  const remounted = getExposed(view.container, label) as HTMLInputElement;
  expect(remounted).not.toBe(field);
  expect(remounted.value).toBe('ABC123');
});

describe('meetings desk check-in controls (#15017)', () => {
  it.each<[string, string[]]>([
    ['an Advisor', ['advisor']],
    ['an Admin', ['admin']],
    ['a committee member', ['steward']],
  ])('shows Check in, Scan and Start station to %s of the meeting campaign', async (_who, roles) => {
    backend.roles = roles;
    const container = await openDesk();
    expect(getExposed(container, 'Check in')).toBeTruthy();
    expect(getExposed(container, `Scan a check-in code with the camera for ${TITLE}`)).toBeTruthy();
    expect(getExposed(container, `Start a check-in station for ${TITLE}`)).toBeTruthy();
  });

  it('shows none of them to a role the server does not admit, or for another campaign', async () => {
    backend.roles = ['coordinator'];
    let container = await openDesk();
    expect(container.textContent).toContain(TITLE);
    expect(exposedNames(container)).not.toContain(`Start a check-in station for ${TITLE}`);
    expect(exposedNames(container)).not.toContain(`Scan a check-in code with the camera for ${TITLE}`);
    await view?.unmount();
    backend.roles = ['admin'];
    backend.events = [meeting({ chapterID: 'chapter-b' })];
    container = await openDesk();
    expect(container.textContent).toContain(TITLE);
    expect(exposedNames(container)).not.toContain(`Start a check-in station for ${TITLE}`);
  });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('a worker checked in at the desk on %s', (os) => {
  it('is named on the page, and only that somebody was checked in is said', async () => {
    setPlatform(os);
    try {
      backend.roles = ['advisor'];
      backend.scan = async () => ({ memberUserId: 'member-2', memberName: 'Rosa Delgado', checkedIn: true, alreadyCheckedIn: false, checkedInAt: null, timeZone: null, memberAwardedPoints: 5, scannerAwardedPoints: 0 });
      const container = await openDesk();
      await type(getExposed(container, `Worker check-in code for ${TITLE}`), 'ABC123');
      spoken.mockClear();
      await press(getExposed(container, 'Check in'));
      await settle();
      const line = [...container.querySelectorAll('*')].filter((element) => element.textContent === 'Rosa Delgado is checked in, +5 points.').pop();
      expect(line).toBeTruthy();
      expect(liveRegionOf(line) ?? liveRegionOf(line?.parentElement)).toBeUndefined();
      expect(spoken.mock.calls).toEqual([['That worker is checked in, +5 points.']]);
    } finally { setPlatform('ios'); }
  });
});

describe('a station left on past the check-in window (#15017)', () => {
  it('stays on, says check-in has closed, reads no more codes and still asks before leaving', async () => {
    backend.roles = ['advisor'];
    const scan = vi.fn(async () => ({ memberUserId: 'member-2', memberName: 'Rosa', checkedIn: true, alreadyCheckedIn: false, checkedInAt: null, timeZone: null, memberAwardedPoints: 5, scannerAwardedPoints: 0 }));
    backend.scan = scan;
    const container = await openDesk();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await press(getExposed(container, `Start a check-in station for ${TITLE}`));
    expect(container.textContent).toContain(STATION_PROMPT);
    expect(container.querySelector('[data-testid="camera-view"]')).not.toBeNull();

    // Three hours on, the window closes (four hours after the start).
    await act(async () => { vi.advanceTimersByTime(3 * HOUR + 1_000); });
    expect(container.textContent).toContain(STATION_CLOSED);
    expect(container.textContent).not.toContain(STATION_PROMPT);
    expect(container.querySelector('[data-testid="camera-view"]')).toBeNull();
    expect(exposedNames(container)).not.toContain('Worker check-in code');
    // The desk stays covered: its own controls are not shown behind it.
    expect(exposedNames(container)).not.toContain(`Start a check-in station for ${TITLE}`);
    // Nothing on the closed station can send a code: no camera, field or Check in.
    expect(exposedNames(container)).not.toContain('Check in');

    await press(getExposed(container, 'Leave the station'));
    expect(container.textContent).toContain('Leave the station?');
    await press(getExposed(container, 'Stay at the station'));
    expect(container.textContent).toContain(STATION_CLOSED);
    await press(getExposed(container, 'Leave the station'));
    await press(getExposed(container, 'Leave the station'));
    expect(container.textContent).not.toContain(STATION_CLOSED);
    expect(container.textContent).not.toContain('Leave the station?');
  });
});
