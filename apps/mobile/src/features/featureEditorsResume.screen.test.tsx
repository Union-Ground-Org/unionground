// @vitest-environment jsdom
import { act, createElement as h, type ReactElement, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { usePreventRemove } from 'expo-router/react-navigation';
import { stubPlainRequire } from '../testing/plainRequire';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { Alert, exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import {
  boot, harnessApp, leaveChapter, leaveOrganization, mfa, otherAccount, refuseRead, restore, signIn, signOut, unconfirmReads, type StaffKind,
} from '../testing/retainedDraftHarness';
import { HEALTH_DRIVER_FIELDS } from '../lib/chapterHealth';
import { noteResumeDraftReadFailure } from '../lib/resumeDraftHolder';
import { chapterLifecycleCopy } from '../lib/chapterLifecycleCopy';
import { attachBusinessRpcProvenance } from '../services/businessWriters';
import { BE_HEARD_READERS, BE_HEARD_RETENTION, BE_HEARD_URGENT_ROUTE } from '../lib/sensitiveInputDisclosure';
import { nativeUiText } from '../lib/nativeUiCopy';
import { blurField, focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal } from '../testing/keyboardRevealStandIn';

//  pull request C (design R-9240D, row C): the campaign draft, Be heard,
// the partnership request and its organization search, and the chapter health
// coaching and measurement editors keep unsent work through a foreground
// session check on the shared draft hook (src/lib/retainedDraft.ts), as the
// learning editor  and the unit editors  do. The host unmounts
// each screen through the check, as FeatureScreen's dashboard gate does, so
// every return is a remount with fresh reads. Each case runs on iPhone and
// Android; the campaign draft and chapter health also run for a chapterless
// (organization) officer. The existing screen suites mock useApp without the
// draft holder, so the harness lives in this suite.

// A report's key is made with a plain require of expo-crypto (#16468).
afterAll(stubPlainRequire({ 'expo-crypto': { randomUUID: () => globalThis.crypto.randomUUID() } }));

type Platform = 'ios' | 'android';
type Raw = Record<string, unknown>;
// A named move of the session check: the case label and the harness transition.
type Move = [string, () => void];
type Gate = { promise: Promise<void>; open: () => void };
type BeHeardModule = typeof import('../services/beHeard');
type CampaignRegistryModule = typeof import('../services/campaignRegistry');
type ReadDeadlineModule = typeof import('../lib/readDeadline');
const gates: Gate[] = [];
const gate = (): Gate => {
  let open!: () => void;
  const promise = new Promise<void>((done) => { open = done; });
  const made: Gate = { promise, open };
  gates.push(made);
  return made;
};

const server = vi.hoisted(() => ({
  readGate: null as Promise<void> | null,
  writeGate: null as Promise<void> | null,
  // The next read of the named kind is refused with 42501.
  refuse: null as null | 'campaigns' | 'reports' | 'partners' | 'health',
  failNext: null as unknown,
  writes: [] as { kind: string; args: Raw }[],
  attempts: 0,
  report: null as import('../services/beHeard').BeHeardReport | null,
  sampleReport: false,
  // #16114: the look for a report whose answer was lost.
  findCoaching: vi.fn<(userID: string | null, sent: Raw) => Promise<{ createdAt: string } | null>>(),
  coaching: [] as Raw[],
  findReport: vi.fn<(userID: string, draft: Raw) => Promise<import('../services/beHeard').BeHeardReport | null>>(),
  measuredOn: null as string | null,
  revisedAt: null as string | null,
  // A shorter write deadline for the timeout rows only.
  deadlineMs: null as number | null,
  // The writer refuses the next snapshot save before anything is sent, as
  // writer.client() does when the session changed: no network write is made.
  presend: null as unknown,
  // The portfolio also holds a second chapter, whose openers stay on screen
  // while the first chapter's form is open.
  secondChapter: false,
  healthReadError: null as Error | null,
  handshakes: [] as import('../services/supabase').MobileHandshake[],
  handshakeDocuments: [] as import('../services/supabase').MobileHandshakeDocument[],
  // #9983: the next union organization search fails, and waits for searchHold.
  searchFail: false,
  searchHold: null as Promise<void> | null,
}));
const refreshWorkspace = vi.hoisted(() => vi.fn<() => Promise<void>>());
const feedback = vi.hoisted(() => vi.fn(async () => ({ released: false })));
const destination = vi.hoisted(() => vi.fn(async () => 'chapter'));
vi.mock('../services/appFeedback', () => ({ readAppFeedbackContext: feedback, feedbackDestination: destination }));
const refusal = () => Object.assign(new Error('permission denied'), { code: '42501' });
async function read(kind: NonNullable<typeof server.refuse>): Promise<void> {
  if (server.readGate) await server.readGate;
  if (server.refuse === kind) { server.refuse = null; throw refusal(); }
}
async function write(kind: string, args: Raw): Promise<void> {
  server.writes.push({ kind, args });
  if (server.writeGate) await server.writeGate;
  if (server.failNext) { const error = server.failNext; server.failNext = null; throw error; }
}
const writesOf = (kind: string) => server.writes.filter((entry) => entry.kind === kind);

type RemoveCallback = Parameters<typeof usePreventRemove>[1];
const connectionsNav = vi.hoisted(() => ({
  back: vi.fn(),
  dispatch: vi.fn(),
  hardware: null as (() => boolean) | null,
  beforeRemove: null as RemoveCallback | null,
}));
vi.mock('react-native', async () => ({
  ...(await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks,
  BackHandler: { addEventListener: (_event: string, callback: () => boolean) => {
    connectionsNav.hardware = callback;
    return { remove: () => { if (connectionsNav.hardware === callback) connectionsNav.hardware = null; } };
  } },
}));
vi.mock('../lib/readDeadline', async (original) => {
  const actual = await original<ReadDeadlineModule>();
  return { ...actual, withReadDeadline: <T,>(request: Promise<T>, ms?: number) => actual.withReadDeadline(request, server.deadlineMs ?? ms) };
});
vi.mock('react-native-svg', () => ({ default: () => null, Polyline: () => null }));
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/ui', async () => (await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen);
vi.mock('../state/AppProvider', async () => {
  const { appProviderStandIn } = await import('../testing/retainedDraftHarness');
  return { useApp: () => ({ ...appProviderStandIn.useApp(), sampleHat: server.sampleReport ? 'member' : null, refresh: refreshWorkspace }) };
});
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {}, dispatch: connectionsNav.dispatch }), useRouter: () => ({ push: vi.fn(), dismissTo: vi.fn(), canGoBack: () => true, back: connectionsNav.back }), useLocalSearchParams: () => ({}), Redirect: () => null }));
// Attempt keys only need to differ from each other.
vi.mock('expo-crypto', () => ({ randomUUID: () => { server.attempts += 1; return `attempt-${server.attempts}`; } }));
vi.mock('expo-secure-store', () => ({ getItemAsync: vi.fn(async () => null), setItemAsync: vi.fn(async () => undefined), deleteItemAsync: vi.fn(async () => undefined) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn(), warning: vi.fn() } }));
vi.mock('../services/analyticsPreference', () => ({ gatePageViewRecorder: (fn: unknown) => fn, useProductAnalyticsEnabled: () => false }));
vi.mock('../services/observability', () => ({ captureNativeScreen: vi.fn() }));
vi.mock('../services/ssoRelease', () => ({ useSsoReleased: () => false }));
vi.mock('../services/scimRelease', () => ({ useScimReleased: () => false }));
vi.mock('../services/governance', () => ({ loadMobileOfficerRemovalDetails: async () => new Map() }));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(), isCalendarExportAvailable: () => false }));
//: the owner hook's queue, shared so a case can count what it announced.
const announced = vi.hoisted(() => vi.fn((_message: string) => () => undefined));
vi.mock('../lib/announce', () => ({ queueAccessibilityAnnouncement: vi.fn(), useAccessibilityAnnouncementQueue: () => announced }));
vi.mock('expo-router/react-navigation', async () => {
  const { useEffect } = await import('react');
  return { usePreventRemove: (active: boolean, callback: RemoveCallback) => {
    useEffect(() => {
      connectionsNav.beforeRemove = active ? callback : null;
      return () => { if (connectionsNav.beforeRemove === callback) connectionsNav.beforeRemove = null; };
    }, [active, callback]);
  } };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../components/TopChrome', () => ({
  FrostedCapsule: ({ children }: { children?: ReactNode }) => h('div', null, children),
  withAlpha: (hex: string) => hex,
}));
vi.mock('../lib/useFeaturePageView', () => ({ useFeaturePageView: () => {} }));
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: () => null }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => null }));
vi.mock('../components/SupportLink', () => ({ SupportLink: () => null }));
vi.mock('../data/useChannels', () => ({ useChannelStore: () => ({ subscribe: () => () => {}, getVersion: () => 0, channels: () => [] }) }));
vi.mock('../components/AskCompassButton', () => ({ AskCompassButton: () => null }));
vi.mock('../components/ChapterVerificationControls', () => ({ ChapterConnectionVerification: () => null }));
vi.mock('../components/StaffRolePicker', () => ({ StaffRolePicker: () => null }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: () => null }));
vi.mock('../components/AttachmentPanel', () => ({ AttachmentPanel: () => null }));
vi.mock('../components/QuarterlySurveyGate', () => ({ QuarterlySurveyGate: () => null }));
vi.mock('./LiveAppointmentsFeature', () => ({ LiveAppointmentsFeature: () => null }));
vi.mock('./MemberSupportScreen', () => ({ MemberSupportScreen: () => null }));
vi.mock('./ChapterMembershipsScreen', () => ({ ChapterMembershipsScreen: () => null }));
vi.mock('./ChapterInvitationsScreen', () => ({ ChapterInvitationsScreen: () => null }));
vi.mock('./OrgStructureScreen', () => ({ OrgStructureScreen: () => null }));
vi.mock('./mi1/PayToolsScreen', () => ({ PayToolsRoute: () => null }));
vi.mock('./mi1/Mi1FeatureScreen', () => ({ Mi1FeatureScreen: () => null }));
vi.mock('./mi1/Mi1AnalyticsScreen', () => ({ Mi1AnalyticsScreen: () => null }));
type ConnectionsModule = typeof import('./mi1/ConnectionSuggestionsPanel');
vi.mock('./mi1/ConnectionSuggestionsPanel', async (original) => {
  const { ChapterConnectionsBack } = await original<ConnectionsModule>();
  return { ChapterConnectionsBack, ConnectionSuggestionsPanel: () => null };
});
vi.mock('./mi1/OrganizationIntelligenceScreens', () => ({ CollectiveActionsScreen: () => null, OrganizationIntelligenceScreen: () => null }));
vi.mock('./mi1/Mi1QaFeatureScreen', () => ({ Mi1QaFeatureScreen: () => null }));
vi.mock('./learning/LearningContentManager', () => ({ LearningContentManager: () => null }));
vi.mock('./learning/LearningLibrarySection', () => ({ LearningLibrarySection: () => null }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null, NativeCoachMark: () => null, NativeOrgStartGuide: () => null }));
vi.mock('./guideLayers/StaffGuides', () => ({ NativeStaffGuides: () => null }));
vi.mock('./StewardDeskSectionsScreen', () => ({ StewardDeskSectionsScreen: () => null }));
vi.mock('./ChapterNoticesScreen', () => ({ ChapterNoticesScreen: () => null }));
vi.mock('./LiveLivedInScreens', () => ({ LiveLivedInScreen: () => null, LiveSurveyHistory: () => null }));
vi.mock('./TaskDocumentHandoffProvider', () => ({ useTaskDocumentHandoff: () => ({ active: false, pending: null }) }));
vi.mock('./WorkFilterPresetsCard', () => ({ WorkFilterButton: () => null, WorkFilterPresetsCard: () => null }));
vi.mock('./ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => null }));
vi.mock('./RightsResumeReading', () => ({ ContinueReadingCard: () => null, RightsReadingSections: () => null, rightsBookmarks: {}, useRightsBookmark: () => null, useRightsReadingScope: () => null }));
vi.mock('./CaseRowTopicCards', () => ({ ChapterCaseRowTopicCard: () => null }));

// The screens' reads and writes, answered as the server answers them: a
// campaign draft, a Be heard report and a coaching entry insert a new row with
// no key; a partnership request deduplicates by its idempotency key; a health
// snapshot replaces the chapter's snapshot for that date.
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => ({}), session?.user?.id ?? 'nobody'),
  getSupabaseClient: () => null,
  recordMobileFeaturePageView: vi.fn(async () => undefined),
  CHAPTER_BOUND_EVIDENCE_KEYS: new Set<string>(),
  loadMobileHandshakes: async () => { await read('partners'); return server.handshakes; },
  loadMobileHandshakeTargets: async () => { await read('partners'); return [{ id: 'org-b', name: 'Pine Ridge Local', location: null }]; },
  loadMobileChapterBinding: async () => { await read('partners'); return null; },
  loadMobileHandshakeDocuments: async () => { await read('partners'); return server.handshakeDocuments; },
  requestMobileHandshake: async (_writer: unknown, fields: Raw) => { await write('handshake', fields); },
  searchMobileUnionOrganizations: async () => {
    if (server.searchHold) await server.searchHold;
    if (server.searchFail) { server.searchFail = false; throw new Error('fixture search offline'); }
    return [];
  },
  requestMobileChapterBinding: async () => undefined,
  respondMobileHandshake: async () => { await write('respond', {}); },
  countersignMobileHandshake: async () => undefined,
  closeMobileHandshake: async () => undefined,
  shareMobileHandshakeDocument: async () => undefined,
  loadMobileHealthPortfolio: async () => {
    await read('health');
    if (server.healthReadError) {
      const error = server.healthReadError;
      server.healthReadError = null;
      throw error;
    }
    const first = { chapterId: 'chapter-a', chapterName: 'Quillmere campaign', databaseDate: '2026-11-11', measuredOn: server.measuredOn, revisedAt: server.revisedAt,
      cohortProtected: false, memberCount: 40, score: null, drivers: server.measuredOn ? { participation: 50, caseTimeliness: 50, stewardCapacity: 50, trainingCoverage: 50, communicationReach: 50, governanceReadiness: 50 } : null,
      trend: [], coaching: server.coaching };
    return server.secondChapter ? [first, { ...first, chapterId: 'chapter-b', chapterName: 'Larchmont campaign', measuredOn: null, revisedAt: null, drivers: null }] : [first];
  },
  addMobileHealthCoaching: async (_writer: unknown, chapterID: string, summary: string, nextAction: string, attentionLevel: string) => {
    await write('coaching', { chapterID, summary, nextAction, attentionLevel });
  },
  recordMobileHealthSnapshot: async (_writer: unknown, chapterID: string, measuredOn: string, drivers: Raw) => {
    if (server.presend) { const refused = server.presend; server.presend = null; throw refused; }
    await write('snapshot', { chapterID, measuredOn, drivers });
  },
}));
vi.mock('../services/ownCoachingEntry', () => ({ findOwnCoachingEntry: (userID: string | null, sent: Raw) => server.findCoaching(userID, sent) }));
vi.mock('../services/beHeard', async (original) => ({
  ...await original<BeHeardModule>(),
  loadMyBeHeardReports: async () => { await read('reports'); return server.report ? [server.report] : []; },
  findMySentReport: (userID: string, draft: Raw) => server.findReport(userID, draft),
  sendBeHeardReport: async (_writer: unknown, draft: Raw) => { await write('report', draft); },
}));
vi.mock('../services/campaignRegistry', async (original) => {
  const harness = await import('../testing/retainedDraftHarness');
  return {
    ...await original<CampaignRegistryModule>(),
    loadCampaignRegistryPage: async () => {
      await read('campaigns');
      const chapter = harness.harnessApp().dashboard?.member.chapterID != null;
      return { campaigns: [], counts: { all: 0, draft: 0, open: 0, closed: 0 }, nextCursor: null, canManageChapter: chapter, canManageUnion: !chapter };
    },
    findOwnCampaignDraft: async () => null,
    saveMobileCampaignDraft: async (_writer: unknown, args: Raw) => { await write('campaign', args); },
  };
});

const { BE_HEARD_SEND_REFUSED, beHeardSendFailureText } = await import('../services/beHeard');
const { LiveCampaignsScreen, LiveBeHeardScreen } = await import('./LiveFeatureScreens');
const { LivePartnersFeature, LiveHealthFeature } = await import('./FeatureScreen');
const { useApp } = await import('../state/AppProvider');
const { PinnedHeaderScreen } = await import('../components/PinnedHeader');

type Editor = 'campaign' | 'report' | 'partnership' | 'search' | 'coaching' | 'snapshot';
const SCREENS: Record<Editor, () => ReactElement> = {
  campaign: () => h(LiveCampaignsScreen),
  report: () => h(LiveBeHeardScreen),
  partnership: () => h(LivePartnersFeature),
  search: () => h(LivePartnersFeature),
  coaching: () => h(LiveHealthFeature, { title: 'Campaign health' }),
  snapshot: () => h(LiveHealthFeature, { title: 'Campaign health' }),
};
// The host shows the screen only while signed in with a dashboard, as
// FeatureScreen's dashboard gate does.
function Host({ editor }: { editor: Editor }) {
  const { mode, dashboard } = useApp();
  return mode === 'authenticated' && dashboard ? SCREENS[editor]() : null;
}

let screen: Rendered | null = null;
let editor: Editor = 'campaign';
const flush = async () => { await act(async () => { for (let turn = 0; turn < 12; turn += 1) await Promise.resolve(); }); };
async function open(next: Editor, withHeader = false): Promise<Rendered> {
  editor = next;
  const content = h(Host, { editor });
  screen = await render(withHeader ? h(PinnedHeaderScreen, { language: 'en', screenName: 'Campaign handshakes' }, content) : content);
  await flush();
  return screen;
}
async function rerender(): Promise<void> { await screen!.rerender(h(Host, { editor })); await flush(); }
const text = () => screen!.container.textContent ?? '';
const shows = (name: string) => exposedNames(screen!.container).includes(name);
const field = (label: string) => getExposed(screen!.container, label) as HTMLInputElement;
const tap = async (label: string) => { await press(getExposed(screen!.container, label)); await flush(); };
// Typed work is in input values, not in the page text: blank means the field
// is gone (the editor closed) or empty.
const blank = (spec: Spec) => !shows(spec.field) || field(spec.field).value === '';
// The session check: the host unmounts the screen, then the reads come back.
async function leave(): Promise<void> { boot(); await rerender(); }
async function resume(): Promise<void> { await leave(); restore(); await rerender(); }

// What each editor's typed work is, how it is typed, read back and sent.
type Spec = {
  label: string;
  // The field read back after the check, and the value typed into it.
  field: string;
  typed: string;
  fill: () => Promise<void>;
  // Opens the editor again on a remount when it has to be opened.
  reopen?: () => Promise<void>;
  send?: string;
  kind?: string;
  // A thrown error the screen cannot tell from a lost answer.
  lost?: () => unknown;
  // A refusal the server gave: nothing was saved.
  definite?: () => unknown;
  definiteCopy?: string;
  uncertainCopy?: string;
  again?: string;
  discard?: string;
  refuse: NonNullable<typeof server.refuse>;
  retry: string;
  // The composer waits for the screen's own read. Be heard's composer needs
  // no read of its own (a failed history read never hid it on Main), so only
  // the provider's reads conceal it.
  ownRead: boolean;
};
const CAMPAIGN_UNCERTAIN = 'We could not confirm this draft was saved.';
const REPORT_UNCERTAIN = 'We could not confirm your report was sent.';
const PARTNERSHIP_UNCERTAIN = 'We could not confirm this request was sent. Sending it again will not make a second request.';
const COACHING_UNCERTAIN = 'We could not confirm this coaching entry was saved.';
const SNAPSHOT_STALE = 'The measurement changed while you were away. Your scores are still here. Cancel to start from the latest measurement.';
const SNAPSHOT_UNCERTAIN = 'We could not confirm these scores were saved. Check the campaign’s latest measurement first. Saving again replaces the scores for that date.';
const SNAPSHOT_FAILED = 'The measurement was not saved. Your sign-in changed before it was sent.';
// The writer refused before sending: the one failure that proves nothing was
// saved. Only the WriterSessionChanged object the writer itself throws counts.
const { WriterSessionChanged } = await import('../../../../src/lib/sessionBoundWriter.js');
const writerRefusal = () => new WriterSessionChanged();
// Ledger 714: an error that only copies the writer's marker (a server or
// gateway body can carry any details) proves nothing about the write.
const copiedMarker = () => Object.assign(new Error('The account changed before this was sent.'), { details: 'writer_session_changed' });
const RETRY_REFUSED = 'Save again was refused before it was sent. The first save is still unconfirmed, so the scores stay locked.';
async function fillDrivers(): Promise<void> {
  for (const driver of HEALTH_DRIVER_FIELDS) await type(field(`${driver.label}, 0 to 100`), '60');
}
const SPECS: Record<Editor, Spec> = {
  campaign: {
    label: 'campaign draft', field: 'Title in English', typed: 'Spring contract vote',
    fill: async () => {
      await tap('Write a draft');
      await type(field('Title in English'), 'Spring contract vote');
      await type(field('Required quorum'), '25');
      await type(field('Choice 1'), 'Yes');
      await type(field('Choice 2'), 'No');
    },
    send: 'Save draft', kind: 'campaign',
    lost: () => new TypeError('Network request failed'),
    definite: () => Object.assign(new Error('not allowed'), { code: '42501' }),
    definiteCopy: 'This account cannot write a campaign for that audience.',
    uncertainCopy: CAMPAIGN_UNCERTAIN, again: 'Save again', discard: 'Cancel',
    refuse: 'campaigns', retry: 'Try again', ownRead: true,
  },
  report: {
    label: 'Be heard report', field: 'Title', typed: 'Broken heater in bay 3',
    fill: async () => {
      await tap('Safety');
      await type(field('Title'), 'Broken heater in bay 3');
      await type(field('Your message'), 'The heater in bay 3 has been out since Monday.');
    },
    send: 'Send to the campaign', kind: 'report',
    lost: () => new Error('Your report was not sent. Check your connection and try again.'),
    definite: () => new Error('Union Ground did not accept your report, so it was not sent. Try again later, or tell a committee member in person.'),
    definiteCopy: 'Union Ground did not accept your report, so it was not sent. Try again later, or tell a committee member in person.',
    uncertainCopy: REPORT_UNCERTAIN, again: 'Send again', discard: 'Discard this report',
    refuse: 'reports', retry: 'Try again', ownRead: false,
  },
  partnership: {
    label: 'partnership request', field: 'Agreement request title', typed: 'Shared issue files',
    fill: async () => {
      await tap('Start agreement request');
      await type(field('Agreement request title'), 'Shared issue files');
      await type(field('Agreement request purpose'), 'Coordinate the joint filing.');
    },
    send: 'Send two-sided request', kind: 'handshake',
    lost: () => new Error('The sister campaign is no longer verified or the request was not confirmed. Refresh and try again.'),
    uncertainCopy: PARTNERSHIP_UNCERTAIN, again: 'Send again', discard: 'Discard this request',
    refuse: 'partners', retry: 'Refresh', ownRead: true,
  },
  search: {
    label: 'partner organization search', field: 'Find the real union organization', typed: 'Pine Ridge',
    fill: async () => { await type(field('Find the real union organization'), 'Pine Ridge'); },
    refuse: 'partners', retry: 'Refresh', ownRead: true,
  },
  coaching: {
    label: 'coaching entry', field: 'Coaching summary', typed: 'Weekly committee member check-in held',
    fill: async () => {
      await tap('Add coaching entry');
      await type(field('Coaching summary'), 'Weekly committee member check-in held');
    },
    send: 'Save coaching entry', kind: 'coaching',
    lost: () => new Error('The coaching note was not confirmed. Refresh your authorization and try again.'),
    uncertainCopy: COACHING_UNCERTAIN, again: 'Save again', discard: 'Cancel',
    refuse: 'health', retry: 'Try again', ownRead: true,
  },
  snapshot: {
    // Measured on the database date, so no replace prompt opens.
    label: 'health measurement', field: 'Participation, 0 to 100', typed: '61',
    fill: async () => {
      await tap('Record measurement');
      await fillDrivers();
      await type(field('Participation, 0 to 100'), '61');
    },
    send: 'Save measurement', kind: 'snapshot',
    // #9439: a server error the service cannot tell from a lost answer
    // locks the measures; only the writer's refusal returns them editable.
    lost: () => new Error('The health snapshot was not confirmed. Check the date, measures, and your leadership access.'),
    definite: writerRefusal, definiteCopy: SNAPSHOT_FAILED,
    uncertainCopy: SNAPSHOT_UNCERTAIN, again: 'Save again', discard: 'Discard',
    refuse: 'health', retry: 'Try again', ownRead: true,
  },
};
const EDITORS = Object.keys(SPECS) as Editor[];
const WRITERS = EDITORS.filter((name) => SPECS[name].send !== undefined);
const LOST = EDITORS.filter((name) => SPECS[name].lost !== undefined);
const DEFINITE = EDITORS.filter((name) => SPECS[name].definite !== undefined);

beforeEach(() => {
  resetKeyboardReveal();
  signIn('chapter');
  harnessApp().session!.access_token = `fixture.${btoa(JSON.stringify({ session_id: '10000000-0000-4000-8000-000000000001' }))}.fixture`;
  server.report = null;
  server.findReport.mockReset().mockResolvedValue(null);
  server.findCoaching.mockReset().mockResolvedValue(null);
  server.coaching = [];
  server.sampleReport = false;
  server.healthReadError = null;
  server.handshakes = [];
  server.handshakeDocuments = [];
  server.searchFail = false;
  server.searchHold = null;
  Object.assign(server, { readGate: null, writeGate: null, refuse: null, failNext: null, writes: [], attempts: 0, measuredOn: null, revisedAt: null, deadlineMs: null, presend: null, secondChapter: false });
  // A correction replaces the latest snapshot, so it asks first: confirm it the
  // way the person would (its last button).
  vi.spyOn(Alert, 'alert').mockImplementation((...args: unknown[]) => {
    const buttons: unknown = args[2];
    if (!Array.isArray(buttons)) return;
    const last: unknown = buttons[buttons.length - 1];
    const onPress: unknown = typeof last === 'object' && last !== null ? Reflect.get(last, 'onPress') : null;
    if (typeof onPress === 'function') onPress();
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const held of gates.splice(0)) held.open();
  await screen?.unmount(); screen = null;
  setPlatform('ios');
});

it.each<['en' | 'es', 'en' | 'es', string, string, string, string, string]>([
  ['en', 'es', 'Campaign agreements', 'Find sister campaigns', 'Back to campaign agreements',
    'Start agreement request', 'Agreement request title'],
  ['es', 'en', 'Acuerdos entre campañas', 'Buscar campañas hermanas', 'Volver a los acuerdos entre campañas',
    'Iniciar acuerdo', 'Título de la solicitud de acuerdo'],
])('uses the saved %s for campaign agreements when the profile says %s', async (
  saved, profile, heading, browse, back, start, title,
) => {
  harnessApp().memberLanguage = saved;
  harnessApp().dashboard!.member.language = profile;
  await open('partnership');
  expect(text()).toContain(heading);
  await tap(browse);
  await tap(back);
  await tap(start);
  await type(field(title), 'Fictional joint training');
  expect(field(title).value).toBe('Fictional joint training');
  expect(server.writes).toEqual([]);
});

describe.each<['en' | 'es', 'ios' | 'android', string, string]>([
  ['en', 'ios', 'This list shows the 100 most recently updated partnerships you can access.',
    "This list offers your campaign's 100 most recently updated published documents."],
  ['es', 'android', 'Esta lista muestra los 100 acuerdos accesibles actualizados más recientemente.',
    'Esta lista ofrece los 100 documentos publicados de tu campaña actualizados más recientemente.'],
])('campaign agreement and document limits in %s on %s', (language, platform, agreementNotice, documentNotice) => {
  it.each([[100, 99], [99, 100]])('explains the limits independently with %i agreements and %i documents', async (agreements, documents) => {
    setPlatform(platform);
    harnessApp().memberLanguage = language;
    const updatedAt = '2026-12-01T15:00:00Z';
    server.handshakes = Array.from({ length: agreements }, (_, index) => ({
      id: `agreement-${index}`, title: `Agreement ${index}`, purpose: 'Share training', dataScope: 'docs_only',
      status: 'active', direction: 'incoming', partnerName: 'Pine Ridge Local', updatedAt,
    }));
    server.handshakeDocuments = Array.from({ length: documents }, (_, index) => ({
      id: `document-${index}`, title: `Document ${index}`, documentType: 'guide', updatedAt,
    }));

    await open('partnership');

    expect(text()).toContain(`Agreement ${agreements - 1}`);
    expect(text()).toContain(`Document ${documents - 1}`);
    expect(text().includes(agreementNotice)).toBe(agreements === 100);
    expect(text().includes(documentNotice)).toBe(documents === 100);
  });
});

it.each<{
  language: 'en' | 'es'; platform: 'ios' | 'android'; hint: string; near: string; full: string;
}>([
  {
    language: 'en', platform: 'ios', hint: 'Up to 4000 characters. Pasted text beyond the limit is cut.',
    near: '3200 of 4000 characters', full: 'Limit reached: 4000 characters.',
  },
  {
    language: 'es', platform: 'android', hint: 'Hasta 4000 caracteres. Si pegas más, se recorta lo que sobra.',
    near: '3200 de 4000 caracteres', full: 'Llegó al límite de 4000 caracteres.',
  },
])('states the campaign agreement purpose limit before typing in $language', async ({ language, platform, hint, near, full }) => {
  setPlatform(platform);
  harnessApp().memberLanguage = language;
  harnessApp().dashboard!.member.language = language;
  const copy = chapterLifecycleCopy[language];
  const { container } = await open('partnership');
  await tap(copy.startRequest);
  const purpose = field(copy.purposeA11y);
  expect(purpose.getAttribute('aria-description')).toBe(hint);
  expect(text()).toContain(hint);
  expect(purpose.getAttribute('maxlength')).toBe('4000');
  await type(purpose, 'a'.repeat(3200));
  expect(text()).toContain(near);
  await type(purpose, 'a'.repeat(4000));
  expect(getExposed(container, full).getAttribute('role')).toBe('alert');
});

// #15575: the answer to an agreement failed while another chapter showed.
it.each<['en' | 'es', Platform]>([['en', 'ios'], ['es', 'android']])('says in %s on the return that a Partners change failed while another chapter showed', async (language, platform) => {
  setPlatform(platform);
  const inLanguage = () => { harnessApp().memberLanguage = language; harnessApp().dashboard!.member.language = language; };
  const copy = chapterLifecycleCopy[language];
  inLanguage();
  server.handshakes = [{ id: 'agreement-a', title: 'Joint training', purpose: 'Share training', dataScope: 'docs_only',
    status: 'requested', direction: 'incoming', partnerName: 'Pine Ridge Local', updatedAt: '2026-12-01T15:00:00Z' }];
  await open('partnership');
  const held = gate();
  server.writeGate = held.promise; server.failNext = new Error('offline');
  await tap(copy.accept);
  leaveChapter(); inLanguage(); await rerender();
  held.open(); await flush();
  expect(writesOf('respond')).toHaveLength(1);
  expect(text()).not.toContain(copy.transitionError);
  restore(); inLanguage(); await rerender();
  expect(text()).toContain(copy.transitionError);

  // Once read, it does not come back on a later visit.
  leaveChapter(); inLanguage(); await rerender();
  restore(); inLanguage(); await rerender();
  expect(text()).toContain('Joint training');
  expect(text()).not.toContain(copy.transitionError);
});

// #14816: the database sends a two-sided request for the chapter Admin only,
// so no other staff role is offered the form.
it.each([['steward'], ['vp'], ['coordinator', 'advisor']])('offers no agreement request to %s', async (...roles) => {
  harnessApp().authorizedRoles = roles;
  await open('partnership');
  expect(shows(chapterLifecycleCopy.en.startRequest)).toBe(false);
  expect(shows(chapterLifecycleCopy.en.send)).toBe(false);
});

it.each<['en' | 'es', string, string, string]>([
  ['en', '22023', 'partner is not onboarded for two-sided requests', 'The request was not sent. This partnership is unavailable for two-sided requests.'],
  ['es', '42501', 'staff role required', 'No se envió la solicitud. Para enviarla, necesitas un rol de personal en la campaña activa.'],
  ['en', '42501', 'admin role required', 'The request was not sent. Only the campaign Admin can send it; a campaign chair asks the Admin from the website.'],
  ['es', '42501', 'admin role required', 'No se envió la solicitud. Solo un/a Administrador/a de la campaña puede enviarla; la presidencia de campaña se la pide desde el sitio web.'],
  ['en', '22023', 'invalid request', 'The request was not sent. Check the title, purpose, and data-sharing choice.'],
  ['es', '22023', 'idempotency key already used', 'No se envió la solicitud porque entró en conflicto con una solicitud anterior. Actualiza la lista y revisa tus solicitudes.'],
])('explains a refused partnership request in %s and keeps the draft editable', async (language, code, message, expected) => {
  harnessApp().memberLanguage = language;
  harnessApp().dashboard!.member.language = language;
  const copy = chapterLifecycleCopy[language];
  announced.mockClear();
  await open('partnership');
  await tap(copy.startRequest);
  await type(field(copy.requestTitleA11y), 'Joint training');
  await type(field(copy.purposeA11y), 'Share our training plans.');
  server.failNext = attachBusinessRpcProvenance({ code, message, details: null, hint: null }, code === '42501' ? 403 : 400);
  await tap(copy.send);

  expect(text()).toContain(expected);
  expect(announced).toHaveBeenCalledWith(expected);
  expect(field(copy.requestTitleA11y).value).toBe('Joint training');
  expect(field(copy.requestTitleA11y).disabled).toBe(false);
  expect(shows(copy.send)).toBe(true);
  expect(writesOf('handshake')).toHaveLength(1);
});

it('keeps a demo visitor\'s partnership request editable and calls it no unconfirmed send when it was practice (#16388)', async () => {
  const copy = chapterLifecycleCopy.en;
  await open('partnership');
  await tap(copy.startRequest);
  await type(field(copy.requestTitleA11y), 'Joint training');
  await type(field(copy.purposeA11y), 'Share our training plans.');
  server.failNext = attachBusinessRpcProvenance({ code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' }, 403);
  await tap(copy.send);
  expect(field(copy.requestTitleA11y).value).toBe('Joint training');
  expect(field(copy.purposeA11y).value).toBe('Share our training plans.');
  expect(field(copy.requestTitleA11y).disabled).toBe(false);
  expect(text()).toContain(copy.requestError);
});

it('keeps the original partnership send unconfirmed when a retry is refused', async () => {
  const spec = SPECS.partnership;
  await open('partnership');
  await spec.fill!();
  const error = { code: '22023', message: 'partner is not onboarded for two-sided requests', details: null, hint: null };
  server.failNext = attachBusinessRpcProvenance({ ...error }, 502);
  await tap(chapterLifecycleCopy.en.send);
  expect(text()).toContain(PARTNERSHIP_UNCERTAIN);

  server.failNext = attachBusinessRpcProvenance({ ...error }, 400);
  await tap('Send again');
  expect(text()).toContain(PARTNERSHIP_UNCERTAIN);
  expect(text()).not.toContain('The request was not sent.');
  expect(writesOf('handshake').map(({ args }) => args.idempotencyKey)).toEqual(['attempt-1', 'attempt-1']);
});

it('keeps a demo visitor\'s coaching entry editable and calls it no unconfirmed save when it was practice (#16388)', async () => {
  await open('coaching');
  await SPECS.coaching.fill();
  // As services/supabase.ts hands it on: its own sentence, with the server's answer as the cause.
  server.failNext = new Error('The coaching note was not confirmed. Refresh your authorization and try again.', { cause: { code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' } });
  await tap('Save coaching entry');
  expect(text()).not.toContain(COACHING_UNCERTAIN);
  expect(text()).toContain('Practice only. The demo did not keep this.');
  expect(text()).not.toContain('Refresh your authorization');
  expect(field('Coaching summary').value).toBe(SPECS.coaching.typed);
  expect(field('Coaching summary').readOnly).toBe(false);
});

it('names the coaching fields in Spanish', async () => {
  harnessApp().memberLanguage = 'es';
  await open('coaching');
  await tap('Añadir nota de orientación');
  expect(shows('Resumen de orientación')).toBe(true);
  expect(shows('Próxima acción autorizada, opcional')).toBe(true);
});

it.each<{
  language: 'en' | 'es'; platform: 'ios' | 'android';
  label: string; hint: string; near: string; full: string;
}>([
  {
    language: 'en', platform: 'ios', label: 'Coaching summary',
    hint: 'Non-sensitive support context, at least 8 characters. Up to 1000 characters. Pasted text beyond the limit is cut.',
    near: '800 of 1000 characters', full: 'Limit reached: 1000 characters.',
  },
  {
    language: 'es', platform: 'android', label: 'Resumen de orientación',
    hint: 'Describe el apoyo sin incluir datos sensibles, con al menos 8 caracteres. Hasta 1000 caracteres. Si pegas más, se recorta lo que sobra.',
    near: '800 de 1000 caracteres', full: 'Llegó al límite de 1000 caracteres.',
  },
])('states the coaching summary limits before typing in $language', async ({ language, platform, label, hint, near, full }) => {
  setPlatform(platform);
  harnessApp().memberLanguage = language;
  const { container } = await open('coaching');
  await tap(language === 'es' ? 'Añadir nota de orientación' : 'Add coaching entry');
  const summary = field(label);
  expect(summary.getAttribute('aria-description')).toBe(hint);
  expect(text()).toContain(hint);
  expect(summary.getAttribute('maxlength')).toBe('1000');
  await type(summary, 'a'.repeat(800));
  expect(text()).toContain(near);
  await type(summary, 'a'.repeat(1000));
  expect(getExposed(container, full).getAttribute('role')).toBe('alert');
});

it('shows a sent report timestamp in Spanish', async () => {
  harnessApp().memberLanguage = 'es';
  server.report = { id: 'report-a', title: 'A sent report', category: 'idea', status: 'sent',
    createdAt: '2026-11-03T07:57:41Z' };
  await open('report');
  expect(text()).toContain('Enviado: 3 nov 2026');
});

it.each<{ language: 'en' | 'es'; heading: string; note: string }>([
  { language: 'en', heading: 'What you sent', note: 'This list shows up to 50 of your most recently sent reports.' },
  { language: 'es', heading: 'Lo que enviaste', note: 'Esta lista muestra hasta 50 de los informes más recientes que enviaste.' },
])('explains the sent report list limit before the first row in $language', async ({ language, heading, note }) => {
  harnessApp().memberLanguage = language;
  server.report = { id: 'report-a', title: 'A sent report', category: 'question', status: 'new',
    createdAt: '2026-11-03T07:57:41Z' };
  await open('report');
  const page = text();
  expect(page).toContain(heading);
  expect(page).toContain(note);
  expect(page.indexOf(note)).toBeGreaterThan(page.indexOf(heading));
  expect(page.indexOf('A sent report')).toBeGreaterThan(page.indexOf(note));
});

it.each<{ refuse: 'reports' | null; state: string }>([
  { refuse: null, state: 'Nothing sent yet' },
  { refuse: 'reports', state: 'Your sent reports didn’t load.' },
])('keeps the list note out of the $state state', async ({ refuse, state }) => {
  server.refuse = refuse;
  await open('report');
  expect(text()).toContain(state);
  expect(text()).not.toContain('This list shows up to 50');
});

// BUG-UNIONGROUND-NATIVE-BE-HEARD-DISCLOSURES-AND-MEMBER-SUPPORT-STATES-SPANISH-20261126
it.each<{ language: 'en' | 'es'; heading: string; disclosures: string[] }>([
  { language: 'en', heading: 'Be heard', disclosures: [BE_HEARD_READERS, BE_HEARD_RETENTION, BE_HEARD_URGENT_ROUTE] },
  {
    language: 'es',
    heading: 'Hazte oír',
    disclosures: [
      'Quién puede leer estos informes: tú y quienes son miembros del comité o líderes de tu campaña.',
      'Los informes que envías se conservan hasta que elimines tu cuenta, lo que también elimina esos informes.',
      'Este no es un servicio de emergencias. Si alguien está en peligro, llama al 911. Si hay un problema urgente en el trabajo, envía un mensaje al comité desde Mensajes.',
    ],
  },
])('shows the Be heard heading and disclosures above the message in $language', async ({ language, heading, disclosures }) => {
  harnessApp().memberLanguage = language;
  const { container } = await open('report');
  expect(getExposed(container, heading).getAttribute('role')).toBe('heading');
  expect(getExposed(container, language === 'es' ? 'Título' : 'Title')).toBeDefined();
  const message = getExposed(container, language === 'es' ? 'Tu mensaje' : 'Your message');
  const sentences = [...container.querySelectorAll('span')].filter((element) =>
    disclosures.some((sentence) => element.textContent === sentence));
  expect(sentences.map((element) => element.textContent)).toEqual(disclosures);
  for (const sentence of sentences) {
    expect(sentence.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
});

it('shows the whole Be heard composer in Spanish', async () => {
  harnessApp().memberLanguage = 'es';
  const { container } = await open('report');
  expect.soft(container.textContent).toContain('Informa de un problema en el trabajo, avisa de un riesgo de seguridad, haz una pregunta o envía comentarios sobre la aplicación a tu campaña.');
  expect.soft(container.textContent).toContain('Elige un tema');
  expect.soft(exposedNames(container)).toEqual(expect.arrayContaining([
    'Tema', 'Problema en el trabajo', 'Seguridad', 'Pregunta', 'Comentarios sobre la aplicación', 'Otro',
    'Enviar a la campaña', 'Lo que enviaste', 'Todavía no has enviado nada',
  ]));
  expect.soft(getExposed(container, 'Título').getAttribute('placeholder')).toBe('Descríbelo en pocas palabras');
  expect(getExposed(container, 'Tu mensaje').getAttribute('placeholder')).toBe('¿Qué debe saber tu campaña?');
});

it('keeps the old report label but requires a new topic for a retained draft after feedback cutover', async () => {
  await open('report');
  await SPECS.report.fill();
  await tap('App feedback');
  server.report = { id: 'prior', title: 'Earlier report', category: 'app_feedback', status: 'new', createdAt: '2026-12-10T18:00:00Z' };
  destination.mockResolvedValueOnce('developers');
  feedback.mockResolvedValueOnce({ released: true });
  await resume();
  expect(text()).toContain('tap + on any tab and choose App feedback');
  expect(text()).toContain('Earlier report');
  expect(text()).toContain('App feedbackSent');
  expect(shows('App feedback')).toBe(false);
  expect(field('Title').value).toBe(SPECS.report.typed);
  expect(text()).toContain('Choose a topic.');
  await tap('Send to the campaign');
  expect(writesOf('report')).toEqual([]);
  await tap('Question');
  await tap('Send to the campaign');
  expect(writesOf('report')[0]?.args.category).toBe('question');
});

const FIVE_TOPICS = ['Worksite issue', 'Safety', 'Question', 'App feedback', 'Other'];
it('says nothing about App feedback while the first read is on its way, and keeps the topic through a later one', async () => {
  feedback.mockClear();
  let answer!: (route: string) => void;
  destination.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
  await open('report');
  expect(text()).not.toContain('We could not verify App feedback');
  expect(shows('Try again')).toBe(false);
  await act(async () => { answer('chapter'); });
  await flush();
  expect(FIVE_TOPICS.filter(shows)).toEqual(FIVE_TOPICS);
  expect(text()).toContain('or send app feedback to your campaign');
  expect(feedback).not.toHaveBeenCalled();
});

it('offers the same five topics to someone wearing no single role, who has no feedback scope', async () => {
  harnessApp().authorizedRoles = ['steward', 'coordinator'];
  harnessApp().chosenStaffRole = null;
  await open('report');
  expect(FIVE_TOPICS.filter(shows)).toEqual(FIVE_TOPICS);
  expect(shows('Try again')).toBe(false);
  expect(text()).not.toContain('We could not verify App feedback');
});

it('retires the topic without an alert for someone wearing no single role once feedback goes to the developers', async () => {
  feedback.mockClear();
  destination.mockResolvedValueOnce('developers');
  harnessApp().authorizedRoles = ['steward', 'coordinator'];
  harnessApp().chosenStaffRole = null;
  await open('report');
  expect(FIVE_TOPICS.filter(shows)).toEqual(FIVE_TOPICS.filter((topic) => topic !== 'App feedback'));
  expect(text()).not.toContain('We could not verify App feedback');
  expect(text()).not.toContain('choose App feedback');
  expect(shows('Try again')).toBe(false);
  expect(feedback).not.toHaveBeenCalled();
});

it('leaves the topic out without an alert when the server names no destination for this session (#15572)', async () => {
  feedback.mockClear();
  destination.mockResolvedValueOnce('retired');
  await open('report');
  expect(FIVE_TOPICS.filter(shows)).toEqual(FIVE_TOPICS.filter((topic) => topic !== 'App feedback'));
  expect(text()).not.toContain('We could not verify App feedback');
  expect(text()).not.toContain('choose App feedback');
  expect(shows('Try again')).toBe(false);
  expect(feedback).not.toHaveBeenCalled();
});

it('never restores a campaign route after a proof failure, and keeps unrelated topics available', async () => {
  destination.mockResolvedValueOnce('developers').mockRejectedValueOnce(new Error('timeout'));
  feedback.mockResolvedValueOnce({ released: false });
  await open('report');
  expect(shows('App feedback')).toBe(false);
  expect(text()).toContain('update the app');
  await tap('Try again');
  expect(shows('App feedback')).toBe(false);
  expect(shows('Safety')).toBe(true);
  await tap('Try again');
  expect(shows('App feedback')).toBe(true);
  await tap('App feedback');
  expect(field('Title').value).toBe('');
  expect(field('Your message').value).toBe('');
  expect(writesOf('report')).toEqual([]);
});

it('keeps campaign report words and explains a cutover rejection without forwarding them', async () => {
  await open('report');
  await SPECS.report.fill();
  await tap('App feedback');
  destination.mockResolvedValueOnce('developers');
  feedback.mockResolvedValueOnce({ released: true });
  server.failNext = new Error((await import('../services/beHeard')).BE_HEARD_RETIRED);
  await tap('Send to the campaign');
  expect(text()).toContain('no longer takes app feedback');
  destination.mockResolvedValueOnce('developers');
  feedback.mockResolvedValueOnce({ released: true });
  await resume();
  expect(text()).toContain('no longer takes app feedback');
  expect(field('Title').value).toBe(SPECS.report.typed);
  expect(shows('App feedback')).toBe(false);
  expect(writesOf('report')).toHaveLength(1);
});

it('points a Spanish demo visitor to the + menu while campaign reporting stays practice', async () => {
  harnessApp().memberLanguage = 'es';
  server.sampleReport = true;
  destination.mockResolvedValueOnce('developers');
  feedback.mockResolvedValueOnce({ released: true });
  await open('report');
  expect(text()).toContain('toca + en cualquier pestaña y elige Comentarios sobre la aplicación');
  expect(shows('Comentarios sobre la aplicación')).toBe(false);
  expect(shows('Practicar el envío')).toBe(true);
});

const REPORT_COPY = {
  en: {
    boundary: 'Demo practice: your report is not sent or saved.',
    practice: 'Practice sending',
    blocked: 'Choose a topic.',
    done: 'Practice complete. Your report was not sent or saved.',
    send: 'Send to the campaign',
    sent: 'Sent to your campaign. A committee member or campaign lead reads it; a reply is not guaranteed.',
    empty: 'Nothing sent yet',
    topic: 'Safety',
    title: 'Title',
    details: 'Your message',
  },
  es: {
    boundary: 'Práctica de demostración: tu informe no se envía ni se guarda.',
    practice: 'Practicar el envío',
    blocked: 'Elige un tema.',
    done: 'Práctica completada. Tu informe no se envió ni se guardó.',
    send: 'Enviar a la campaña',
    sent: 'Enviamos tu informe a tu campaña.',
    empty: 'Todavía no has enviado nada',
    topic: 'Seguridad',
    title: 'Título',
    details: 'Tu mensaje',
  },
};

describe.each<[Platform, 'en' | 'es']>([
  ['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es'],
])('Be heard on %s in %s', (platform, language) => {
  const copy = REPORT_COPY[language];
  beforeEach(() => { setPlatform(platform); harnessApp().memberLanguage = language; });

  async function fillReport() {
    await tap(copy.topic);
    await type(field(copy.title), 'Heater');
    await type(field(copy.details), 'The heater has been out since Monday.');
  }

  it('keeps sending and its feedback reachable while editing the report', async () => {
    const { container } = await open('report');
    const dockFrom = async (label: string) => {
      const input = field(label);
      resetKeyboardReveal();
      await focusField(input);
      expect(lastRevealedBlock().contains(getExposed(container, copy.send))).toBe(true);
      await liftLeavesCovered();
      const dock = keyboardActionDock(container);
      expect(dock).not.toBeNull();
      expect(exposedNames(container).filter((name) => name === copy.send)).toEqual([copy.send]);
      return { input, dock: dock! };
    };

    const titleCase = await dockFrom(copy.title);
    const title = titleCase.input;
    const blockedDock = titleCase.dock;
    const blocked = getExposed(blockedDock, copy.send);
    expect(blocked.getAttribute('aria-description')).toBe(copy.blocked);
    expect(blockedDock.textContent).toContain(copy.blocked);
    await press(blocked);
    expect(writesOf('report')).toHaveLength(0);
    await blurField(title);
    expect(keyboardActionDock(container)).toBeNull();

    await fillReport();
    const { input, dock } = await dockFrom(copy.details);
    server.failNext = SPECS.report.definite!();
    await press(getExposed(dock, copy.send));
    await flush();
    const refusal = language === 'es'
      ? 'Union Ground no aceptó tu informe, así que no se envió. Inténtalo más tarde o habla en persona con el comité.'
      : SPECS.report.definiteCopy;
    expect(dock.textContent).toContain(refusal);
    expect(writesOf('report')).toHaveLength(1);
    expect(input.value).toBe('The heater has been out since Monday.');
    expect(title.value).toBe('Heater');
  });

  it('shows the practice point on open and clears a valid practice report without a write', async () => {
    server.sampleReport = true;
    await open('report');
    expect(text()).toContain(copy.boundary);
    expect(shows(copy.send)).toBe(false);
    const button = getExposed(screen!.container, copy.practice);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-description')).toBe(copy.blocked);
    expect(text()).toContain(copy.blocked);
    await tap(copy.practice);
    expect(text()).not.toContain(copy.done);
    await fillReport();
    await tap(copy.practice);
    expect(text()).toContain(copy.done);
    expect(text()).toContain(copy.empty);
    expect(field(copy.title).value).toBe('');
    expect(field(copy.details).value).toBe('');
    expect(writesOf('report')).toHaveLength(0);
  });

  it('uses the normal report writer for a live worker', async () => {
    await open('report');
    expect(text()).not.toContain(copy.boundary);
    expect(shows(copy.practice)).toBe(false);
    const button = getExposed(screen!.container, copy.send);
    expect(button.getAttribute('aria-description')).toBe(copy.blocked);
    await tap(copy.send);
    expect(writesOf('report')).toHaveLength(0);
    await fillReport();
    await tap(copy.send);
    expect(writesOf('report')).toEqual([{
      kind: 'report',
      // `after` stays on the phone (#16114): no report was on the list before.
      args: { category: 'safety', title: 'Heater', details: 'The heater has been out since Monday.', after: '', operationKey: expect.any(String) },
    }]);
    expect(text()).toContain(copy.sent);
    expect(text()).not.toContain(copy.done);
  });
});

describe('saved work checks in Partners and Campaign health', () => {
  const failureCopy = {
    en: 'Your saved work could not be checked. Check your connection and try again.',
    es: 'No se pudo comprobar tu trabajo guardado. Revisa tu conexión y vuelve a intentarlo.',
  };

  it.each<[Editor, keyof typeof failureCopy, string]>([
    ['partnership', 'en', 'Try again'],
    ['search', 'es', 'Reintentar'],
    ['report', 'en', 'Try again'],
    ['coaching', 'en', 'Try again'],
    ['snapshot', 'es', 'Reintentar'],
  ])('offers a workspace retry for %s in %s and restores the draft', async (name, language, retry) => {
    const spec = SPECS[name];
    await open(name);
    await spec.fill();
    unconfirmReads();
    harnessApp().memberLanguage = language;
    await rerender();
    expect(shows(spec.field)).toBe(false);
    expect(shows(retry)).toBe(false);

    await act(async () => { noteResumeDraftReadFailure({ status: 0 }); });
    expect(text()).toContain(failureCopy[language]);
    expect(exposedNames(screen!.container).filter((label) => label === retry)).toHaveLength(1);
    if (name === 'coaching' || name === 'snapshot') {
      expect(shows('Add coaching entry')).toBe(false);
      expect(shows('Record measurement')).toBe(false);
    }

    refreshWorkspace.mockReset().mockImplementation(async () => { restore(); });
    await tap(retry);
    expect(refreshWorkspace).toHaveBeenCalledExactlyOnceWith('user-refresh');
    await rerender();
    if (spec.reopen) await spec.reopen();
    expect(field(spec.field).value).toBe(spec.typed);
    expect(text()).not.toContain(failureCopy[language]);
    expect(shows(retry)).toBe(false);
  });

  it.each<[keyof typeof failureCopy, string, string, string]>([
    ['en', 'Check saved work again', 'Try again', 'Showing the last confirmed portfolio.'],
    ['es', 'Volver a revisar el trabajo guardado', 'Reintentar', 'Se muestra el último panorama de salud confirmado.'],
  ])('distinguishes the two Campaign health retries in %s', async (language, savedWorkRetry, portfolioRetry, portfolioStale) => {
    await open('coaching');
    await SPECS.coaching.fill();
    server.healthReadError = new Error('Portfolio read failed');
    await tap('Save coaching entry');
    expect(text()).toContain('Showing the last confirmed portfolio.');

    unconfirmReads();
    harnessApp().memberLanguage = language;
    await rerender();
    await act(async () => { noteResumeDraftReadFailure({ status: 0 }); });
    expect(text()).toContain(failureCopy[language]);
    expect(exposedNames(screen!.container).filter((label) => label === portfolioRetry)).toHaveLength(1);
    expect(shows(savedWorkRetry)).toBe(true);

    refreshWorkspace.mockReset().mockImplementation(async () => {
      restore();
      harnessApp().memberLanguage = language;
    });
    await tap(savedWorkRetry);
    expect(refreshWorkspace).toHaveBeenCalledExactlyOnceWith('user-refresh');
    await rerender();
    expect(text()).not.toContain(failureCopy[language]);
    expect(text()).toContain(portfolioStale);
    await tap(portfolioRetry);
    expect(text()).not.toContain(portfolioStale);
    expect(refreshWorkspace).toHaveBeenCalledTimes(1);
  });
});

describe.each<Platform>(['ios', 'android'])('staff form actions on %s', (os) => {
  it.each<'en' | 'es'>(['en', 'es'])('keeps agreement actions reachable in %s', async (language) => {
    setPlatform(os);
    harnessApp().memberLanguage = language;
    harnessApp().dashboard!.member.language = language;
    const copy = chapterLifecycleCopy[language];
    const page = await open('partnership');
    for (const [fields, action, openAction] of [
      [[copy.bindingSearchLabel], copy.bindingSearch, null],
      [[copy.requestTitleA11y, copy.purposeA11y], copy.send, copy.startRequest],
    ] satisfies [string[], string, string | null][]) {
      if (openAction) await tap(openAction);
      for (const label of fields) {
        await focusField(field(label));
        expect(lastRevealedBlock().contains(getExposed(page.container, action))).toBe(true);
        await liftLeavesCovered();
        expect(getExposed(keyboardActionDock(page.container)!, action)).toBeTruthy();
      }
    }
  });

  it.each<'en' | 'es'>(['en', 'es'])('keeps health editor actions reachable in %s', async (language) => {
    setPlatform(os);
    harnessApp().memberLanguage = language;
    const t = nativeUiText(language);
    const page = await open('snapshot');
    await tap(t('Record measurement'));
    await focusField(field(t('Measured date, year month day')));
    expect(lastRevealedBlock().contains(getExposed(page.container, t('Save measurement')))).toBe(true);
    await liftLeavesCovered();
    expect(getExposed(keyboardActionDock(page.container)!, t('Save measurement'))).toBeTruthy();
    await press(getExposed(keyboardActionDock(page.container)!, t('Cancel')));
    await tap(t('Add coaching entry'));
    for (const label of [t('Coaching summary'), t('Next authorized action, optional')]) {
      await focusField(field(label));
      expect(lastRevealedBlock().contains(getExposed(page.container, t('Save coaching entry')))).toBe(true);
      await liftLeavesCovered();
      expect(getExposed(keyboardActionDock(page.container)!, t('Save coaching entry'))).toBeTruthy();
    }
  });
});

describe.each<Platform>(['ios', 'android'])('pull request C editors through a session check on %s', (os) => {
  beforeEach(() => { setPlatform(os); });

  describe.each<Editor>(EDITORS)('%s', (name) => {
    const spec = SPECS[name];

    it('1. the same person returns to the exact typed work', async () => {
      await open(name); await spec.fill();
      await resume();
      expect(field(spec.field).value).toBe(spec.typed);
    });

    it('2. nothing held shows while the provider reads are pending', async () => {
      await open(name); await spec.fill();
      await leave();
      unconfirmReads(); await rerender();
      expect(blank(spec)).toBe(true);
      expect(shows(spec.field)).toBe(false);
      restore(); await rerender();
      expect(field(spec.field).value).toBe(spec.typed);
    });

    it.runIf(spec.ownRead)("2b. nothing held shows while the screen's own read is pending", async () => {
      await open(name); await spec.fill();
      await leave();
      const held = gate(); server.readGate = held.promise;
      restore(); await rerender();
      expect(blank(spec)).toBe(true);
      expect(shows(spec.field)).toBe(false);
      held.open(); server.readGate = null; await flush();
      expect(field(spec.field).value).toBe(spec.typed);
    });

    it('3. another account starts blank', async () => {
      await open(name); await spec.fill();
      await leave(); otherAccount(); await rerender();
      expect(blank(spec)).toBe(true);
    });

    it.each<Move>([['a left campaign', leaveChapter], ['a left organization', leaveOrganization]])('4. %s starts blank', async (_move, move) => {
      await open(name); await spec.fill();
      await leave(); move(); await rerender();
      restore(); await rerender();
      expect(blank(spec)).toBe(true);
    });

    it("5. an authoritative refusal of the screen's own read retires the work", async () => {
      await open(name); await spec.fill();
      server.refuse = spec.refuse;
      await resume();
      await tap(spec.retry);
      expect(blank(spec)).toBe(true);
    });

    it("5b. the provider's own refusal retires the work", async () => {
      await open(name); await spec.fill();
      await leave(); refuseRead(); restore(); await rerender();
      expect(blank(spec)).toBe(true);
    });

    it.each<Move>([['sign-out', signOut], ['an MFA challenge', mfa]])('6. %s retires the work', async (_move, move) => {
      await open(name); await spec.fill();
      await leave(); move(); await rerender();
      restore(); await rerender();
      expect(blank(spec)).toBe(true);
    });
  });

  describe.each<Editor>(WRITERS)('%s write', (name) => {
    const spec = SPECS[name];
    const send = spec.send!;
    const kind = spec.kind!;

    it('7. a write in flight at the check that lands leaves the returning editor blank, written once', async () => {
      await open(name); await spec.fill();
      const held = gate(); server.writeGate = held.promise;
      await tap(send);
      await leave();
      held.open(); await flush();
      restore(); await rerender();
      expect(writesOf(kind)).toHaveLength(1);
      expect(blank(spec)).toBe(true);
      if (spec.uncertainCopy) expect(text()).not.toContain(spec.uncertainCopy);
    });

    it('7b. a write in flight cannot be sent again from the returning editor', async () => {
      await open(name); await spec.fill();
      const held = gate(); server.writeGate = held.promise;
      await tap(send);
      await resume();
      if (shows(send)) await tap(send);
      expect(writesOf(kind)).toHaveLength(1);
      held.open(); await flush();
      expect(writesOf(kind)).toHaveLength(1);
    });
  });

  describe.each<Editor>(DEFINITE)('%s definite failure', (name) => {
    const spec = SPECS[name];

    it('8. a definite refusal of a write in flight returns the work editable', async () => {
      await open(name); await spec.fill();
      const held = gate(); server.writeGate = held.promise; server.failNext = spec.definite!();
      await tap(spec.send!);
      await leave();
      held.open(); await flush();
      restore(); await rerender();
      expect(field(spec.field).value).toBe(spec.typed);
      expect(field(spec.field).disabled).toBe(false);
      expect(text()).toContain(spec.definiteCopy!);
    });
  });

  describe.each<Editor>(LOST)('%s lost answer', (name) => {
    const spec = SPECS[name];

    it('9. a lost answer is locked, offers Discard, and is sent again only on a deliberate tap', async () => {
      await open(name); await spec.fill();
      const held = gate(); server.writeGate = held.promise; server.failNext = spec.lost!();
      await tap(spec.send!);
      await leave();
      held.open(); await flush();
      server.writeGate = null;
      restore(); await rerender();
      expect(text()).toContain(spec.uncertainCopy!);
      expect(field(spec.field).value).toBe(spec.typed);
      expect(field(spec.field).disabled).toBe(true);
      expect(writesOf(spec.kind!)).toHaveLength(1);
      await tap(spec.again!);
      expect(writesOf(spec.kind!)).toHaveLength(2);
      if (spec.kind === 'handshake') expect(writesOf('handshake')[1]!.args.idempotencyKey).toBe(writesOf('handshake')[0]!.args.idempotencyKey);
      expect(blank(spec)).toBe(true);
    });

    it('10. Discard clears unconfirmed work and sends nothing', async () => {
      await open(name); await spec.fill();
      server.failNext = spec.lost!();
      await tap(spec.send!);
      await resume();
      expect(text()).toContain(spec.uncertainCopy!);
      await tap(spec.discard!);
      expect(blank(spec)).toBe(true);
      expect(text()).not.toContain(spec.uncertainCopy!);
      expect(writesOf(spec.kind!)).toHaveLength(1);
    });

    it('10b. an error that only copies the writer marker stays locked as unconfirmed (ledger 714)', async () => {
      await open(name); await spec.fill();
      server.failNext = copiedMarker();
      await tap(spec.send!);
      expect(text()).toContain(spec.uncertainCopy!);
      expect(field(spec.field).value).toBe(spec.typed);
      expect(field(spec.field).disabled).toBe(true);
      expect(shows(spec.again!)).toBe(true);
      expect(writesOf(spec.kind!)).toHaveLength(1);
    });
  });

  it('11. a correction typed against a snapshot that changed meanwhile is kept, says so, and saves nothing over it', async () => {
    server.measuredOn = '2026-11-01'; server.revisedAt = '2026-11-02T12:00:00Z';
    await open('snapshot');
    await tap('Correct latest measurement');
    await type(field('Participation, 0 to 100'), '77');
    server.revisedAt = '2026-11-03T12:00:00Z';
    await resume();
    expect(field('Participation, 0 to 100').value).toBe('77');
    expect(text()).toContain(SNAPSHOT_STALE);
    await tap('Save correction');
    expect(writesOf('snapshot')).toHaveLength(0);
    await tap('Cancel');
    expect(shows('Participation, 0 to 100')).toBe(false);
    expect(text()).not.toContain(SNAPSHOT_STALE);
  });

  // #9439: a measurement or correction save whose answer was
  // lost may have saved (record 15068: a slow save no longer runs into a read
  // deadline; see 19 below). It stays locked with
  // Save again and Discard, through a session check too; no ordinary Save
  // unlocks it, and nothing is sent again without a deliberate tap.
  type Unknown = 'lost';
  type Measure = 'snapshot' | 'correction';
  const MEASURES: [Measure, Unknown][] = [['snapshot', 'lost'], ['correction', 'lost']];
  async function unknownMeasureSave(measure: Measure, unknown: Unknown): Promise<string> {
    if (measure === 'correction') { server.measuredOn = '2026-11-11'; server.revisedAt = '2026-11-02T12:00:00Z'; }
    await open('snapshot');
    if (measure === 'snapshot') { await tap('Record measurement'); await fillDrivers(); }
    else await tap('Correct latest measurement');
    await type(field('Participation, 0 to 100'), '61');
    if (unknown === 'lost') server.failNext = SPECS.snapshot.lost!();
    const save = measure === 'snapshot' ? 'Save measurement' : 'Save correction';
    await tap(save);
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    await flush();
    return save;
  }
  function expectLocked(save: string): void {
    expect(text()).toContain(SNAPSHOT_UNCERTAIN);
    expect(field('Participation, 0 to 100').value).toBe('61');
    expect(field('Participation, 0 to 100').disabled).toBe(true);
    expect(shows('Save again')).toBe(true);
    expect(shows('Discard')).toBe(true);
    expect(shows(save)).toBe(false);
    expect(writesOf('snapshot')).toHaveLength(1);
  }

  it.each<[Measure, Unknown]>(MEASURES)('13. a %s save with a %s answer stays locked, through a session check, until Discard; written once', async (measure, unknown) => {
    const save = await unknownMeasureSave(measure, unknown);
    expectLocked(save);
    await resume();
    expectLocked(save);
    await tap('Discard');
    expect(shows('Participation, 0 to 100')).toBe(false);
    expect(text()).not.toContain(SNAPSHOT_UNCERTAIN);
    expect(writesOf('snapshot')).toHaveLength(1);
  });

  it.each<[Measure, Unknown]>(MEASURES)('14. a %s save with a %s answer is sent again only on a deliberate Save again, with the same measures', async (measure, unknown) => {
    const save = await unknownMeasureSave(measure, unknown);
    expectLocked(save);
    await resume();
    expectLocked(save);
    await tap('Save again');
    const sent = writesOf('snapshot');
    expect(sent).toHaveLength(2);
    expect(sent[1]!.args).toEqual(sent[0]!.args);
    expect(shows('Participation, 0 to 100')).toBe(false);
    expect(writesOf('snapshot')).toHaveLength(2);
  });

  it('15. the writer refusing a correction before sending returns it editable', async () => {
    server.measuredOn = '2026-11-11'; server.revisedAt = '2026-11-02T12:00:00Z';
    await open('snapshot');
    await tap('Correct latest measurement');
    await type(field('Participation, 0 to 100'), '61');
    // Refused before sending: no network write is made.
    server.presend = writerRefusal();
    await tap('Save correction');
    expect(text()).not.toContain(SNAPSHOT_UNCERTAIN);
    expect(field('Participation, 0 to 100').disabled).toBe(false);
    expect(shows('Save correction')).toBe(true);
    expect(writesOf('snapshot')).toHaveLength(0);
  });

  // #9439: the first write's answer was lost and it may have committed. A Save
  // again that the writer refuses before sending proves nothing about it, so
  // the lock stays, with the refusal beside Save again and Discard, through a
  // session check too; only Discard (or a confirmed save) releases it. Opening the other
  //  health form never discards a
  // save that may have committed. The opener is refused while a form holds an
  // unconfirmed save, and the text and its lock stay, with one write.
  it('17. explains why other health entries are blocked during and after a save with no answer', async () => {
    server.secondChapter = true;
    await open('snapshot');
    await SPECS.snapshot.fill();
    const held = gate();
    server.writeGate = held.promise;
    server.failNext = SPECS.snapshot.lost!();
    await tap('Save measurement');
    const actions = ['Record measurement', 'Add coaching entry'];
    const reason = (action: string) => screen!.container.querySelector(`[role="button"][aria-label="${action}"]`)?.getAttribute('aria-description');
    for (const action of actions) {
      expect.soft(reason(action)).toBe('Wait for the current action to finish.');
    }

    held.open();
    await flush();
    for (const action of actions) {
      expect.soft(reason(action)).toBe('Finish or close the open health entry first.');
    }
    expectLocked('Save measurement');
    await tap('Add coaching entry');
    expectLocked('Save measurement');
    expect(shows('Coaching summary')).toBe(false);
    expect(server.writes).toHaveLength(1);
  });

  it('17b. an unconfirmed coaching save keeps its text and lock when the snapshot opener is tapped', async () => {
    await open('coaching'); await SPECS.coaching.fill();
    server.failNext = SPECS.coaching.lost!();
    await tap('Save coaching entry');
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    await flush();
    const expectCoachingLocked = () => {
      expect(text()).toContain(COACHING_UNCERTAIN);
      expect(field('Coaching summary').value).toBe('Weekly committee member check-in held');
      expect(field('Coaching summary').disabled).toBe(true);
      expect(shows('Save again')).toBe(true);
      expect(shows('Cancel')).toBe(true);
      expect(writesOf('coaching')).toHaveLength(1);
    };
    expectCoachingLocked();
    await tap('Record measurement');
    expectCoachingLocked();
    expect(shows('Participation, 0 to 100')).toBe(false);
    expect(server.writes).toHaveLength(1);
    await tap('Cancel');
    expect(shows('Coaching summary')).toBe(false);
    expect(server.writes).toHaveLength(1);
  });

  it.each<Measure>(['snapshot', 'correction'])('16. a refused Save again after an unconfirmed %s save keeps the lock until Discard; one network write', async (measure) => {
    const save = await unknownMeasureSave(measure, 'lost');
    expectLocked(save);
    server.presend = writerRefusal();
    await tap('Save again');
    expectLocked(save);
    expect(text()).toContain(RETRY_REFUSED);
    await resume();
    expectLocked(save);
    expect(writesOf('snapshot')).toHaveLength(1);
    await tap('Discard');
    expect(shows('Participation, 0 to 100')).toBe(false);
    expect(text()).not.toContain(SNAPSHOT_UNCERTAIN);
    expect(text()).not.toContain(RETRY_REFUSED);
    expect(writesOf('snapshot')).toHaveLength(1);
  });

  // Record 15068: a health save waits for its answer with no read deadline, as
  // on the website. One slower than the deadline is written once, says it was
  // saved, and is never locked as unconfirmed.
  const pastDeadline = async () => { await act(async () => { await new Promise((done) => setTimeout(done, 20)); }); await flush(); };
  it.each<Measure>(['snapshot', 'correction'])('19. a slow %s save is written once and never locked as unconfirmed', async (measure) => {
    if (measure === 'correction') { server.measuredOn = '2026-11-11'; server.revisedAt = '2026-11-02T12:00:00Z'; }
    await open('snapshot');
    if (measure === 'snapshot') { await tap('Record measurement'); await fillDrivers(); }
    else await tap('Correct latest measurement');
    await type(field('Participation, 0 to 100'), '61');
    const held = gate(); server.deadlineMs = 5; server.writeGate = held.promise;
    await tap(measure === 'snapshot' ? 'Save measurement' : 'Save correction');
    await pastDeadline();
    expect(text()).not.toContain(SNAPSHOT_UNCERTAIN);
    server.writeGate = null; held.open(); await flush();
    expect(text()).toContain('The change was saved.');
    expect(text()).not.toContain(SNAPSHOT_UNCERTAIN);
    expect(shows('Save again')).toBe(false);
    expect(writesOf('snapshot')).toHaveLength(1);
  });

  it('19b. a slow coaching save is written once and never locked as unconfirmed', async () => {
    await open('coaching'); await SPECS.coaching.fill();
    const held = gate(); server.deadlineMs = 5; server.writeGate = held.promise;
    await tap('Save coaching entry');
    await pastDeadline();
    expect(text()).not.toContain(COACHING_UNCERTAIN);
    server.writeGate = null; held.open(); await flush();
    expect(text()).toContain('The change was saved.');
    expect(text()).not.toContain(COACHING_UNCERTAIN);
    expect(shows('Save again')).toBe(false);
    expect(writesOf('coaching')).toHaveLength(1);
  });

  // Record 15068: a Be heard report waits for its answer with no read deadline,
  // as on the website. One slower than the deadline is sent once and says so.
  it('19c. a slow Be heard report is sent once and never locked as unconfirmed', async () => {
    await open('report'); await SPECS.report.fill();
    const held = gate(); server.deadlineMs = 5; server.writeGate = held.promise;
    await tap('Send to the campaign');
    await pastDeadline();
    expect(text()).not.toContain(REPORT_UNCERTAIN);
    server.writeGate = null; held.open(); await flush();
    expect(text()).toContain('Sent to your campaign.');
    expect(text()).not.toContain(REPORT_UNCERTAIN);
    expect(shows('Send again')).toBe(false);
    expect(writesOf('report')).toHaveLength(1);
  });

  // Record 16114: a report whose answer was lost is looked for among the
  // person's own, newer than the newest one on the page, before it is sent again.
  describe.each<'en' | 'es'>(['en', 'es'])('a Be heard report whose answer was lost (%s)', (language) => {
    const t = nativeUiText(language);
    const older = { id: 'older', category: 'safety', title: 'Broken heater in bay 3', status: 'new', createdAt: '2026-12-20T15:00:00+00:00' };
    const lose = async (failure = SPECS.report.lost!()) => {
      harnessApp().memberLanguage = language;
      server.report = older;
      await open('report');
      await tap(t('Safety')); await type(field(t('Title')), 'Broken heater in bay 3');
      await type(field(t('Your message')), 'The heater in bay 3 has been out since Monday.');
      server.failNext = failure;
      await tap(t('Send to the campaign'));
    };

    it('is found, named and never sent twice', async () => {
      server.findReport.mockResolvedValueOnce({ ...older, id: 'new', createdAt: '2026-12-24T15:00:00+00:00' });
      announced.mockClear();
      await lose();
      // The title the member typed is drawn, never said by itself, on either of the two ways this line is spoken.
      const spoken = announced.mock.calls.map(([message]) => message);
      expect(spoken.filter((message) => message === t('Your report was sent.')).length).toBeGreaterThan(0);
      expect(spoken.filter((message) => message.includes('Broken heater'))).toEqual([]);
      expect(server.findReport.mock.calls[0]![1]).toMatchObject({ title: 'Broken heater in bay 3', after: older.createdAt });
      expect(writesOf('report')).toHaveLength(1);
      expect(text()).toContain(language === 'es' ? 'Tu informe se envió: Broken heater in bay 3. Enviado: 24 dic 2026' : 'Your report was sent: Broken heater in bay 3. Sent Dec 24, 2026');
      expect(shows(t('Send again'))).toBe(false);
      expect(field(t('Title')).value).toBe('');
    });

    it('is not sent again while the reports cannot be read, and is found when it arrived late', async () => {
      server.findReport.mockRejectedValue(new Error('offline'));
      await lose();
      const unread = language === 'es' ? 'no se pudo leer Lo que enviaste.' : 'What you sent could not be read.';
      expect(text()).toContain(unread);
      await tap(t('Send again'));
      expect(writesOf('report')).toHaveLength(1);
      expect(text()).toContain(unread);
      expect(field(t('Title')).value).toBe('Broken heater in bay 3');
      server.findReport.mockReset().mockResolvedValue({ ...older, id: 'new', createdAt: '2026-12-24T15:00:00+00:00' });
      await tap(t('Send again'));
      expect(writesOf('report')).toHaveLength(1);
      expect(shows(t('Send again'))).toBe(false);
    });

    // #16468: the look finds nothing while the first send is still on its way;
    // the same key lets the database answer both with one report.
    it('is sent again under the key of the first send, and the next report has its own', async () => {
      await lose();
      await tap(t('Send again'));
      const [first, again] = writesOf('report').map((write) => write.args.operationKey);
      expect(first).toMatch(/^[0-9a-f-]{36}$/);
      expect(again).toBe(first);
      await tap(t('Safety')); await type(field(t('Title')), 'Broken heater in bay 3');
      await type(field(t('Your message')), 'The heater in bay 3 has been out since Monday.');
      await tap(t('Send to the campaign'));
      expect(writesOf('report')).toHaveLength(3);
      expect(writesOf('report')[2]!.args.operationKey).not.toBe(first);
    });

    // #16468: a gateway can answer after the report was stored. The phone does
    // not say "not sent", looks for the report and keeps its key.
    it.each([500, 502, 504])('is not called refused when a gateway answers %i, and goes again under its key', async (status) => {
      await lose(new Error(beHeardSendFailureText({}, status)));
      expect(server.findReport).toHaveBeenCalledTimes(1);
      expect(text()).toContain(t('We could not confirm your report was sent. We read What you sent again and it is not there. Send again looks once more before it sends.'));
      expect(text()).not.toContain(t(BE_HEARD_SEND_REFUSED));
      expect(field(t('Title')).value).toBe('Broken heater in bay 3');
      await tap(t('Send again'));
      const [first, again] = writesOf('report').map((write) => write.args.operationKey);
      expect(first).toMatch(/^[0-9a-f-]{36}$/);
      expect(again).toBe(first);
    });
  });

  // #16114: a coaching entry whose answer was lost is looked for among the
  // person's own notes of that chapter before it is sent again.
  describe.each<'en' | 'es'>(['en', 'es'])('a coaching entry whose answer was lost (%s)', (language) => {
    const t = nativeUiText(language);
    const words = 'Weekly committee member check-in held';
    const note = { id: 'older', summary: words, nextAction: '', attentionLevel: 'support', createdAt: '2026-12-20T15:00:00+00:00', authorName: 'Fictional Advisor' };
    const lose = async () => {
      harnessApp().memberLanguage = language;
      server.coaching = [note];
      await open('coaching');
      await tap(t('Add coaching entry')); await type(field(t('Coaching summary')), words);
      server.failNext = SPECS.coaching.lost!();
      await tap(t('Save coaching entry'));
    };
    const saved = language === 'es' ? 'Tu nota de orientación se guardó: 24 dic 2026' : 'Your coaching entry was saved: Dec 24, 2026';

    it('is found, named on its campaign and never sent twice', async () => {
      server.findCoaching.mockResolvedValueOnce({ createdAt: '2026-12-24T15:00:00+00:00' });
      await lose();
      expect(server.findCoaching.mock.calls[0]![1]).toMatchObject({ chapter: 'chapter-a', summary: words, attentionLevel: 'support', after: note.createdAt });
      expect(writesOf('coaching')).toHaveLength(1);
      expect(text()).toContain(saved);
      expect(shows(t('Coaching summary'))).toBe(false);
    });

    it('is not sent while the notes cannot be read, is found when it arrived late, and keeps what was newest before the first send', async () => {
      server.findCoaching.mockRejectedValue(new Error('offline'));
      await lose();
      const unread = t('We could not confirm this coaching entry was saved, and the campaign’s coaching notes could not be read. When you are connected, Save again looks there first, so it is not saved twice.');
      expect(text()).toContain(unread);
      await tap(t('Save again'));
      expect(writesOf('coaching')).toHaveLength(1);
      expect(text()).toContain(unread);
      expect(field(t('Coaching summary')).value).toBe(words);
      server.coaching = [{ ...note, id: 'new', createdAt: '2026-12-24T15:00:00+00:00' }, note];
      server.findCoaching.mockReset().mockResolvedValue({ createdAt: '2026-12-24T15:00:00+00:00' });
      await tap(t('Save again'));
      expect(server.findCoaching.mock.calls[0]![1]).toMatchObject({ after: note.createdAt });
      expect(writesOf('coaching')).toHaveLength(1);
      expect(text()).toContain(saved);
      expect(shows(t('Save again'))).toBe(false);
    });

    it('is sent once more only when the notes were read and it is not there', async () => {
      await lose();
      expect(text()).toContain(t('We could not confirm this coaching entry was saved. We read the campaign’s coaching notes again and it is not there. Save again looks once more before it saves.'));
      await tap(t('Save again'));
      expect(server.findCoaching).toHaveBeenCalledTimes(2);
      expect(writesOf('coaching')).toHaveLength(2);
      expect(shows(t('Coaching summary'))).toBe(false);
      expect(text()).not.toContain(saved);
    });
  });

  it('reads the newest report first when the list is not on the page, and sends nothing when that fails', async () => {
    server.refuse = 'reports';
    await open('report'); await SPECS.report.fill();
    server.refuse = 'reports';
    await tap('Send to the campaign');
    expect(writesOf('report')).toHaveLength(0);
    expect(text()).toContain('Your report was not sent. Check your connection and try again.');
    expect(field('Title').value).toBe(SPECS.report.typed);
    server.report = { id: 'older', category: 'safety', title: SPECS.report.typed, status: 'new', createdAt: '2026-12-20T15:00:00+00:00' };
    await tap('Send to the campaign');
    expect(writesOf('report')[0]!.args.after).toBe('2026-12-20T15:00:00+00:00');
  });

  it('12. a keyed partnership retry after a lost answer carries the same idempotency key', async () => {
    await open('partnership'); await SPECS.partnership.fill();
    server.failNext = SPECS.partnership.lost!();
    await tap('Send two-sided request');
    await tap('Send again');
    const sent = writesOf('handshake');
    expect(sent).toHaveLength(2);
    expect(sent[1]!.args.idempotencyKey).toBe(sent[0]!.args.idempotencyKey);
  });

  describe.each<Editor>(['campaign', 'coaching', 'snapshot'])('%s for a chapterless officer', (name) => {
    const spec = SPECS[name];
    beforeEach(() => { signIn('chapterless' satisfies StaffKind); });

    it('1. the same person returns to the exact typed work', async () => {
      await open(name); await spec.fill();
      await resume();
      expect(field(spec.field).value).toBe(spec.typed);
    });

    it('3. another account starts blank', async () => {
      await open(name); await spec.fill();
      await leave(); otherAccount(); await rerender();
      expect(blank(spec)).toBe(true);
    });
  });
});

// BUG-UG-PHONE-PARTNERS-UNION-SEARCH-EMPTY-AND-FAILED-LOOK-ALIKE-20261125
//: on Chapter agreements, an admin's union
// search that matched nothing showed nothing at all, and a failed search showed
// the binding request's error. Each now says what happened, beside the search.
const SEARCH_LANGUAGES: Array<'en' | 'es'> = ['en', 'es'];
describe.each(SEARCH_LANGUAGES)('the union organization search on Campaign agreements, in %s', (language) => {
  const copy = chapterLifecycleCopy[language];
  const search = async () => {
    harnessApp().dashboard!.member.language = language;
    await open('search');
    await type(field(copy.bindingSearchLabel), 'Fictional Ridge');
    await tap(copy.bindingSearch);
  };

  it('says no union organization matched a search with no results, announced once', async () => {
    setPlatform('ios');
    announced.mockClear();
    await search();
    expect(text()).toContain(copy.bindingSearchEmpty);
    expect(announced.mock.calls.filter(([message]) => message === copy.bindingSearchEmpty)).toHaveLength(1);
    expect(text()).not.toContain(copy.bindingRequestError);
    // Typing again clears the answer until the next search.
    await type(field(copy.bindingSearchLabel), 'Fictional Ridge Local');
    expect(text()).not.toContain(copy.bindingSearchEmpty);
  });

  it('says the search could not be completed, not the binding request error', async () => {
    server.searchFail = true;
    await search();
    expect(text()).toContain(copy.bindingSearchFailed);
    expect(text()).not.toContain(copy.bindingRequestError);
    expect(text()).not.toContain(copy.bindingSearchEmpty);
    await tap(copy.bindingSearch);
    expect(text()).not.toContain(copy.bindingSearchFailed);
    expect(text()).toContain(copy.bindingSearchEmpty);
  });

  it.each([['no match', false], ['a failure', true]] as Array<[string, boolean]>)(
    'says nothing when the query changes before the answer (%s) lands', async (_answer, fail) => {
      harnessApp().dashboard!.member.language = language;
      await open('search');
      await type(field(copy.bindingSearchLabel), 'Fictional Ridge');
      let release = () => {};
      server.searchHold = new Promise<void>((resolve) => { release = resolve; });
      server.searchFail = fail;
      await tap(copy.bindingSearch);
      await type(field(copy.bindingSearchLabel), 'Fictional Ridge Local');
      server.searchHold = null;
      await act(async () => { release(); });
      await flush();
      expect(text()).not.toContain(copy.bindingSearchEmpty);
      expect(text()).not.toContain(copy.bindingSearchFailed);
    });
});

describe('Back from Find sister campaigns', () => {
  beforeEach(async () => {
    connectionsNav.back.mockClear();
    connectionsNav.dispatch.mockClear();
    await open('partnership', true);
    await tap('Find sister campaigns');
    expect(shows('Back to campaign agreements')).toBe(true);
  });

  it('returns to campaign agreements before the header exits the feature', async () => {
    await tap('Back');
    expect(connectionsNav.back).not.toHaveBeenCalled();
    expect(shows('Back to campaign agreements')).toBe(false);
    expect(shows('Find sister campaigns')).toBe(true);
    await tap('Back');
    expect(connectionsNav.back).toHaveBeenCalledOnce();
  });

  it('closes connections from Android system Back', async () => {
    setPlatform('android');
    await act(async () => { expect(connectionsNav.hardware?.()).toBe(true); });
    expect(shows('Find sister campaigns')).toBe(true);
    expect(connectionsNav.hardware).toBeNull();
  });

  it('closes connections on a native pop and forwards unrelated navigation', async () => {
    const remove = connectionsNav.beforeRemove;
    if (!remove) throw new Error('The child view did not register a navigator callback');
    const reset = { type: 'RESET', payload: { index: 0, routes: [{ name: 'home' }] } };
    await act(async () => { remove({ data: { action: reset } }); });
    expect(connectionsNav.dispatch).toHaveBeenCalledExactlyOnceWith(reset);
    await act(async () => { remove({ data: { action: { type: 'POP' } } }); });
    expect(shows('Find sister campaigns')).toBe(true);
    expect(connectionsNav.dispatch).toHaveBeenCalledOnce();
    expect(connectionsNav.beforeRemove).toBeNull();
  });
});

// #14922: an organization-wide President opens Partners for the agreement
// requests the server admits them to. The direct two-sided request stays the
// Admin's alone (#14886), at organization scope too.
describe('Partners for a campaign chair who holds the role organization-wide', () => {
  it('does not offer the campaign chair the direct request, which is the Admin\'s', async () => {
    Object.assign(harnessApp(), { authorizedRoles: ['vp'], chapterRoles: [], organizationRoles: ['vp'] });
    await open('partnership');
    expect(shows('Start agreement request')).toBe(false);
  });

  it('still offers it to an organization-only Admin', async () => {
    Object.assign(harnessApp(), { authorizedRoles: ['admin'], chapterRoles: [], organizationRoles: ['admin'] });
    await open('partnership');
    expect(shows('Start agreement request')).toBe(true);
  });
});

// #16138: the entry is held and drawn again under the buttons after Back, but
// pressing Add coaching entry once more replaced it with an empty one.
describe('a half-written coaching entry', () => {
  const half = async () => { await open('coaching'); await SPECS.coaching.fill(); };

  it('is what Add coaching entry shows after Back', async () => {
    await half();
    await screen!.unmount();
    await open('coaching');
    await tap('Add coaching entry');
    expect(field('Coaching summary').value).toBe('Weekly committee member check-in held');
    await tap('Cancel');
    await tap('Add coaching entry');
    expect(field('Coaching summary').value).toBe('');
  });

  it('is still there when a measurement is opened', async () => {
    await half();
    await tap('Record measurement');
    expect(field('Coaching summary').value).toBe('Weekly committee member check-in held');
  });

  it('is not replaced from another campaign, and going back to it keeps a measurement typed there', async () => {
    server.secondChapter = true;
    await half();
    const buttons = (name: string) => [...screen!.container.querySelectorAll<HTMLElement>(`[aria-label="${name}"]`)];
    const other = buttons('Add coaching entry')[1]!;
    expect(other.getAttribute('aria-description')).toBe('Finish or close the open health entry first.');
    await press(other); await flush();
    expect(field('Coaching summary').value).toBe('Weekly committee member check-in held');
    await press(buttons('Record measurement')[1]!); await flush();
    await type(field('Participation, 0 to 100'), '70');
    await tap('Add coaching entry');
    expect(field('Participation, 0 to 100').value).toBe('70');
    expect(field('Coaching summary').value).toBe('Weekly committee member check-in held');
  });
});
