// @vitest-environment jsdom
import { act, createContext, createElement as h, forwardRef, useContext, useImperativeHandle, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelMessage, DemoChannel } from '../data/demoChannels';
import type { HatKey } from '../lib/hatFunctions';
import type { TaskDiscussion } from '../lib/taskDiscussions';
import type { AppMode } from '../state/AppProvider';
import { useSharedDemoVisit } from '../state/useSharedDemoVisit';
import { exposedNames, getExposed, press, render, setPlatform, StyleSheet, type, type Rendered } from '../testing/reactNativeStandIn';
import { gestureOf, panEvent } from '../testing/gestureHandlerStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import palette from '../theme/palette.json';

// The real Messages screen, mounted in the stand-in. The first-visit organize
// sheet this file was written for (#9608) is retired with the three workflows
// (REQ-UNIONGROUND-MESSAGES-HOME-SECTIONS-WITH-NEWEST-FIRST-SWITCH-20261209,
// #13571): Messages opens in Sections, and Newest first is chosen in the
// shared Display sheet, opened from the Display button beside the title
// (REQ-UNIONGROUND-MESSAGES-LAYOUT-IN-DISPLAY-SHEET-20261209, #13639).
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  // Ledger 1183/1186: the props each Text and Body received, and the system
  // text size the screen reads, so the header's word fit can be measured.
  texts: [] as Record<string, unknown>[],
  bodies: [] as Record<string, unknown>[],
  fontScale: 1,
  channels: [] as DemoChannel[],
  channelStatus: 'ready' as 'loading' | 'ready' | 'error',
  peers: [] as unknown[],
  markPeer: vi.fn(),
  peerStatus: 'ready' as 'loading' | 'ready' | 'error',
  tasks: [] as TaskDiscussion[],
  saved: [] as string[],
  tasksFailed: false,
  layout: 'sections' as string,
  layoutRequests: 0,
  saveFails: false,
  mentionSearch: false,
  searchMentions: vi.fn<(query: string) => Promise<{ threadId: string; createdAt?: string }[]>>(),
  show: undefined as string | undefined,
  stackRoutes: [] as { name: string; params?: { id: string } }[],
  stackBack: vi.fn<() => void>(),
  tabBack: vi.fn<() => void>(),
  startDefault: vi.fn(),
  startSelected: vi.fn(),
  loadRoster: vi.fn<() => Promise<unknown>>(),
  roster: [] as { id: string; name: string }[],
  insetsBottom: 34,
  // false: the startup snapshot is missing (null), as before native layout.
  startupMetrics: true,
  tabInset: 120,
  clock: vi.fn<() => Promise<{ data: unknown; error: unknown }>>(),
  direct: [] as unknown[],
  // Record #13572: each Pressable's props, so a test can hold a row or use its
  // named action, and the two read writes.
  pressables: [] as Record<string, unknown>[],
  markRead: vi.fn<(writer: unknown, userID: string, conversationID: string) => Promise<void>>(),
  markUnread: vi.fn<(writer: unknown, userID: string, conversationID: string) => Promise<boolean>>(),
  // The channel store's two read writes (#13728 repair).
  channelMarkRead: vi.fn<(id: string, options?: { explicit?: boolean }) => Promise<boolean>>(),
  channelMarkUnread: vi.fn<(id: string) => Promise<boolean>>(),
  // The store's own Mark as unread targets (ledger 1687); null draws them from the held posts.
  unreadTargets: null as ReadonlySet<string> | null,
}));
const VisitContext = createContext<ReturnType<typeof useSharedDemoVisit>>(null);
type NamedItemsModule = typeof import('../lib/conversationNamedItems');
vi.mock('../lib/conversationNamedItems', async (original) => ({
  ...await original<NamedItemsModule>(),
  newOperationID: () => globalThis.crypto.randomUUID(),
}));
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  // The shared stand-in drops styles and marks no scroll view: record both.
  const View = forwardRef<{ measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void }, { style?: unknown }>(
    function MeasuredView(props, ref) {
      useImperativeHandle(ref, () => ({ measureInWindow: (cb) => cb(326, 700, 48, 48) }), []);
      return h('div', { 'data-style': JSON.stringify(rn.StyleSheet.flatten(props.style) ?? {}) }, h(rn.View, props as never));
    },
  );
  const ScrollView = (props: object) => h('div', { 'data-scroll': 'true' }, h(rn.ScrollView, props as never));
  const Text = (props: Record<string, unknown>) => { port.texts.push(props); return h(rn.Text, props as never); };
  const useWindowDimensions = () => ({ width: 390, height: 844, scale: 3, fontScale: port.fontScale });
  const Pressable = (props: Record<string, unknown>) => { port.pressables.push(props); return h(rn.Pressable, props as never); };
  return { ...rn, View, ScrollView, Text, Pressable, useWindowDimensions, Animated: { ...rn.Animated, View, ScrollView } };
});
vi.mock('react-native-safe-area-context', () => ({
  // A tab scene's hook over-reports the bottom by the tab bar: the sheets must not use it.
  useSafeAreaInsets: () => ({ top: 47, bottom: port.insetsBottom + 49, left: 0, right: 0 }),
  // The window's own insets, which the sheets pad.
  get initialWindowMetrics() { return port.startupMetrics ? { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, bottom: port.insetsBottom, left: 0, right: 0 } } : null; },
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../../modules/plus-menu/src/PlusMenuButton', () => ({ PlusMenuButton: null }));
vi.mock('expo-router', () => ({
  useNavigation: () => ({
    setParams: vi.fn(),
    getParent: () => ({
      getState: () => ({ index: port.stackRoutes.length - 1, routes: port.stackRoutes }),
      goBack: port.stackBack,
    }),
  }),
  useIsFocused: () => true,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), setParams: vi.fn(), back: port.tabBack }),
  useLocalSearchParams: () => ({ show: port.show }),
  Redirect: () => null,
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ ...port.app, sharedDemoVisit: useContext(VisitContext) }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => false, useScreenReaderKnownOff: () => true }));
type ChromeModule = typeof import('../lib/chrome');
vi.mock('../lib/chrome', async (original) => ({ ...await original<ChromeModule>(), useNativeTabContentInset: () => port.tabInset }));
// Public Messages is a pushed screen inside the pinned header, whose frosted
// chrome loads a native module; these cases render only the inbox body.
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children: unknown }) => children }));
vi.mock('../features/guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('../features/useResultCountAnnouncement', () => ({ useResultCountAnnouncement: () => 'off' }));
vi.mock('../features/useTaskDiscussions', () => ({ useTaskDiscussions: () => ({ items: port.tasks, failed: port.tasksFailed }) }));
vi.mock('../services/peerConversations', () => ({ markMyPeerConversationRead: port.markPeer }));
vi.mock('../features/PeerInbox', () => ({ usePeerInbox: () => ({ reload: vi.fn(), items: port.peers, pending: port.peerStatus === 'loading', failed: port.peerStatus === 'error' }) }));
type StewardDirectPagesModule = typeof import('../features/useStewardDirectPages');
vi.mock('../features/useStewardDirectPages', async (original) => ({
  ...await original<StewardDirectPagesModule>(),
  stewardDirectStaleAfterMs: () => 60000,
  useStewardDirectPages: () => ({ conversations: port.direct, status: 'ready', notice: null }),
}));
vi.mock('../components/RowHighlight', () => ({
  HighlightList: ({ children }: { children: ReactNode }) => children,
  HighlightRow: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../components/SupportLink', () => ({ SupportLink: () => null }));
vi.mock('../data/useChannels', async () => {
  const { channelUnreadTargets } = await import('../lib/conversationReadToggle');
  const store = {
    channels: () => port.channels, status: () => port.channelStatus, loadFault: () => null, subscribe: () => () => undefined, getVersion: () => 0,
    markRead: port.channelMarkRead, markUnread: port.channelMarkUnread,
    markUnreadTargets: () => port.unreadTargets ?? channelUnreadTargets(port.channels),
  };
  return { useChannelStore: () => store };
});
vi.mock('../data/channelControls', () => ({
  useChannelControls: () => ({ controls: { switches: { channelPinning: false, mentionSearch: port.mentionSearch } } }),
  channelControlsApi: { searchMentions: port.searchMentions },
}));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), warning: vi.fn(), select: vi.fn() } }));
vi.mock('../services/messageWorkflowPreference', () => ({
  latestMessageLayoutRequest: () => port.layoutRequests,
  readMessageLayoutPreference: async () => port.layout,
  saveMessageLayoutPreference: (value: string) => {
    port.layoutRequests += 1;
    if (port.saveFails) return Promise.reject(new Error('keystore refused'));
    port.saved.push(value);
    return Promise.resolve(value);
  },
  subscribeMessageLayoutPreference: () => () => undefined,
}));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return {
    ...ui, Avatar: () => null,
    Body: (props: Record<string, unknown>) => { port.bodies.push(props); return h(ui.Body, props as never); },
    StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, body, action),
  };
});
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => ({ rpc: async () => ({ data: { inProgress: 0 } }) })), createCapturedSessionRpcClient: () => ({ rpc: port.clock }), startMemberConversation: port.startDefault, getSupabaseClient: () => ({}),
  loadMobileMemberChapterStewards: port.loadRoster, loadMobileMemberOrganizationStructure: vi.fn(),
  startMobileMemberStewardConversation: port.startSelected,
  markConversationRead: port.markRead, markConversationUnread: port.markUnread,
}));

const { default: MessagesScreen } = await import('../../app/messages');
const { PlusChooser } = await import('../components/PlusChooser');
const { usePlusChooser } = await import('./usePlusChooser');
const { plusChoiceHandler } = await import('../lib/plusChooser');
const { StewardFinderSheet } = await import('./StewardFinderSheet');
const { publishWindowBottomInset, resetWindowBottomInsetForTests } = await import('../lib/windowInsets');

const session = { user: { id: 'member-a', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-11-19T12:00:00Z' }, access_token: 'synthetic', refresh_token: 'synthetic', expires_in: 3600, token_type: 'bearer' };

function MessagesPage() {
  const signedIn = port.app.session as typeof session | null;
  const visit = useSharedDemoVisit(port.app.mode as AppMode, signedIn?.user.id, port.app.sampleHat as HatKey | null);
  return <VisitContext.Provider value={visit}><MessagesScreen /></VisitContext.Provider>;
}
function MessagesWithPlus() {
  const plus = usePlusChooser('messages');
  return <><MessagesPage />{plus.choices.length > 0 ? <PlusChooser inPage choices={plus.choices} onChoose={plus.choose} /> : null}</>;
}
let screen: Rendered | null = null;
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const styleOf = (element: Element | null | undefined) => JSON.parse(element?.closest('[data-style]')?.getAttribute('data-style') ?? '{}') as Record<string, unknown>;

beforeEach(() => {
  port.texts = [];
  port.bodies = [];
  port.pressables = [];
  port.peers = [];
  port.markPeer.mockReset().mockResolvedValue(0);
  port.markRead.mockReset().mockResolvedValue(undefined);
  port.markUnread.mockReset().mockResolvedValue(true);
  port.channelMarkRead.mockReset().mockResolvedValue(true);
  port.channelMarkUnread.mockReset().mockResolvedValue(true);
  port.unreadTargets = null;
  port.fontScale = 1;
  port.saved = [];
  port.tasksFailed = false;
  port.layout = 'sections';
  port.layoutRequests = 0;
  port.saveFails = false;
  port.mentionSearch = false;
  port.searchMentions.mockReset().mockResolvedValue([]);
  port.direct = [];
  port.channels = [];
  port.channelStatus = 'ready';
  port.peerStatus = 'ready';
  port.tasks = [];
  port.show = undefined;
  port.stackRoutes = [{ name: '(tabs)' }];
  port.stackBack.mockReset().mockImplementation(() => { port.stackRoutes.pop(); });
  port.tabBack.mockReset();
  port.roster = [];
  port.loadRoster.mockReset().mockImplementation(async () => port.roster);
  port.startDefault.mockReset().mockResolvedValue('thread-new');
  port.startSelected.mockReset().mockResolvedValue({ conversationId: 'thread-selected', stewardUserId: 'dylan' });
  port.insetsBottom = 34;
  port.startupMetrics = true;
  resetWindowBottomInsetForTests();
  port.app = { mode: 'authenticated', session, sampleHat: null, liveSampleBackend: false, organizationID: 'org-a', authorizedRoles: [], organizationRoles: [], chapterRoles: [],
    dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, conversations: [] }, refresh: vi.fn(), refreshing: false };
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

// #9530: an inbox row's date is the day on the reader's delivered group clock,
// in the app language, with the year when it is not this year: 05:30 UTC on
// Jan 1, 2026 is still Dec 31, 2025 on a Los Angeles clock.
it.each<['en' | 'es', string]>([['en', 'Dec 31, 2025'], ['es', '31 dic 2025']])('dates inbox rows on the group clock in %s', async (language, date) => {
  port.clock.mockReset().mockResolvedValue({ error: null, data: { released: true,
    organization: { timeZone: 'America/New_York' }, chapters: [{ chapterId: 'chapter-a', timeZone: 'America/Chicago' }],
    memberClock: { chapterId: 'chapter-a', timeZone: 'America/Los_Angeles' },
  } });
  port.app.chapterMemberships = [{ chapterID: 'chapter-a', selected: true }];
  (port.app.dashboard as { member: { language: string } }).member.language = language;
  port.direct = [{ id: 'conversation-1', title: 'Tamarack committee desk', initials: 'TS', createdAt: '2025-12-01T15:00:00Z', updatedAt: '2026-01-01T05:30:00Z', unreadCount: 0, latestMessage: 'New year shift swap' }];
  screen = await render(<MessagesPage />);
  await act(async () => { await vi.dynamicImportSettled(); });
  await settle();
  expect(port.clock).toHaveBeenCalled();
  expect.soft(screen.container.textContent).toContain('New year shift swap');
  expect.soft(screen.container.textContent).toContain(date);
  expect.soft(screen.container.textContent).not.toContain(language === 'es' ? '1 ene' : 'Jan 1');
});

it.each<['en' | 'es', string, string, string]>([
  ['en', '0 results', 'Loading your campaign channels…', 'Messages could not load'],
  ['es', '0 resultados', 'Comprobando tu acceso a los canales de la campaña…', 'No se pudieron cargar los mensajes'],
])('does not count an unread Messages source as empty in %s', async (language, zero, pending, failed) => {
  (port.app.dashboard as { member: { language: string } }).member.language = language;
  port.channelStatus = 'loading';
  screen = await render(<MessagesPage />);
  expect(screen.container.textContent).toContain(pending);
  expect(screen.container.textContent).not.toContain(zero);
  port.channelStatus = 'error';
  await screen.rerender(<MessagesPage />);
  expect(screen.container.textContent).toContain(failed);
  expect(screen.container.textContent).not.toContain(zero);
  port.channelStatus = 'ready';
  await screen.rerender(<MessagesPage />);
  expect(screen.container.textContent).toContain(zero);
});

// Opens Messages with the layout the person stored; the filter chips belong to Newest first.
async function openInbox(language: 'en' | 'es' = 'en', layout: 'sections' | 'newest' = 'newest') {
  (port.app.dashboard as { member: { language: string } }).member.language = language;
  port.layout = layout;
  screen = await render(<MessagesPage />);
  await settle();
  expect(screen.container.querySelector('[role="dialog"] [aria-modal="true"]'), 'Messages asks nothing on arrival').toBeNull();
  return screen.container;
}

it.each<['en' | 'es', string, string]>([
  ['en', 'Unread', '1 result'],
  ['es', 'No leídos', '1 resultado'],
])('keeps known rows but withholds an incomplete Unread total in %s', async (language, unread, total) => {
  port.channels = [{ id: 'chapter-news', name: 'Campaign news', topic: 'Campaign posts', messages: [], unread: 1 }];
  port.peerStatus = 'loading';
  await openInbox(language);
  await press(getExposed(screen!.container, unread));
  expect(screen!.container.textContent).toContain('Campaign news');
  expect(screen!.container.textContent).not.toContain(total);
  port.peerStatus = 'error';
  await screen!.rerender(<MessagesPage />);
  expect(screen!.container.textContent).not.toContain(total);
  expect(screen!.container.textContent).toContain('Campaign news');
  port.peerStatus = 'ready';
  await screen!.rerender(<MessagesPage />);
  expect(screen!.container.textContent).toContain(total);
});

it('shows inbox conversations before task discussions and lets workers filter to tasks', async () => {
  port.channels = [{ id: 'chapter-news', name: 'Campaign news', topic: 'Campaign posts', messages: [], unread: 0 }];
  port.tasks = [{ taskID: 'task-1', title: 'December campaign meeting', latestAt: '2026-11-22T18:39:00Z', latestPreview: 'Bring the shift log',
    latestFromYou: false, chapterID: 'chapter-a', taskNumber: 1, reference: 'CHAPTER-A-1' }];
  port.app.chapterMemberships = [{ chapterID: 'chapter-a', name: 'Transportation & Facilities' }];
  const container = await openInbox();
  const chips = container.querySelector('[role="tablist"]')!;
  expect(getExposed(chips, 'All').textContent).toBe('All2');
  expect(getExposed(chips, 'Tasks').textContent).toBe('Tasks1');
  const title = 'December campaign meeting, Transportation & Facilities. Bring the shift log';
  expect(getExposed(container, title).textContent).toBe('December campaign meetingTransportation & FacilitiesBring the shift log');
  expect(container.textContent!.indexOf('2 results')).toBeLessThan(container.textContent!.indexOf('Task discussions'));
  await press(getExposed(container, 'Tasks'));
  expect(container.textContent).toContain('1 result');
  expect(container.textContent).not.toContain('Campaign posts');
  expect(getExposed(container, title)).toBeTruthy();
});

it.each<['en' | 'es', string, string]>([
  ['en', 'Tasks', 'No task discussions yet'],
  ['es', 'Tareas', 'Todavía no hay conversaciones de tareas'],
])('describes the empty Tasks filter in %s', async (language, filter, title) => {
  const container = await openInbox(language);
  await press(getExposed(container, filter));
  expect(container.textContent).toContain(title);
});

it.each<['en' | 'es', string, string]>([
  ['en', 'Unread', 'Unread counts include private chats, committee conversations and campaign threads.'],
  ['es', 'No leídos', 'El recuento de no leídos incluye chats privados, conversaciones con el comité e hilos de la campaña.'],
])('explains which threads count as unread on phone (%s)', async (language, filter, scope) => {
  await openInbox(language);
  expect(screen!.container.textContent).not.toContain(scope);
  await press(getExposed(screen!.container, filter));
  expect(screen!.container.textContent).toContain(scope);
});

it.each<['en' | 'es', 'sections' | 'newest', string]>([
  ['en', 'sections', 'At least 500 unread messages'],
  ['es', 'newest', 'Al menos 500 mensajes no leídos'],
])('presents capped channel unread counts as a lower bound (%s, %s)', async (language, layout, lowerBound) => {
  port.channels = [{ id: 'channel-1', name: 'Updates', topic: 'Campaign posts', messages: [], unread: 500, unreadCapped: true }];
  await openInbox(language, layout);
  expect(screen!.container.textContent).toContain('500+');
  expect(exposedNames(screen!.container).some((label) => label.includes(lowerBound))).toBe(true);
});

describe('Messages opened from an issue (#10313)', () => {
  beforeEach(() => {
    port.app.sampleHat = 'coordinator';
    port.app.liveSampleBackend = true;
  });

  it.each<['en' | 'es', string]>([['en', 'Back to issue'], ['es', 'Volver al asunto']])('returns to the same issue with a visible, named control (%s)', async (language, backLabel) => {
    (port.app.dashboard as { member: { language: string } }).member.language = language;
    const caseRoute = { name: 'issue/[id]', params: { id: 'case-1' } };
    port.stackRoutes = [{ name: '(tabs)' }, { name: 'feature/[key]' }, caseRoute, { name: '(tabs)' }];
    port.show = 'case';
    screen = await render(<MessagesPage />);
    const back = getExposed(screen.container, backLabel);
    expect(back.textContent).toBe(backLabel);
    expect(back.getAttribute('role')).toBe('button');
    await press(back);
    expect(port.stackBack).toHaveBeenCalledOnce();
    expect(port.stackRoutes.at(-1)).toBe(caseRoute);
    expect(port.tabBack).not.toHaveBeenCalled();
  });

  it('keeps the ordinary Messages tab free of a return control', async () => {
    port.stackRoutes = [{ name: 'issue/[id]' }, { name: '(tabs)' }];
    screen = await render(<MessagesPage />);
    expect(exposedNames(screen.container)).not.toContain('Back to issue');
  });

  it.each([undefined, 'feature/[key]'])('ignores an issue marker with no issue behind Messages (%s)', async (previousRoute) => {
    port.show = 'case';
    if (previousRoute) port.stackRoutes.unshift({ name: previousRoute });
    screen = await render(<MessagesPage />);
    expect(exposedNames(screen.container)).not.toContain('Back to issue');
  });
});

describe('first messages from the mounted inbox and committee member finder', () => {
  describe.each<'ios' | 'android'>(['ios', 'android'])('the opening practice notice on %s', (platform) => {
    it.each<['en' | 'es', string]>([
      ['en', 'Demo practice: direct messages you write stay in this visit. They are not sent or saved.'],
      ['es', 'Práctica de demostración: los mensajes directos que escribas se quedan en esta visita. No se envían ni se guardan.'],
    ])('appears for each demo hat before any input and is absent for live accounts (%s)', async (language, boundary) => {
      setPlatform(platform);
      (port.app.dashboard as { member: { language: string } }).member.language = language;
      const hats: HatKey[] = ['member', 'steward', 'coordinator', 'advisor', 'admin', 'vp'];
      for (const hat of hats) {
        port.app.sampleHat = hat;
        port.app.liveSampleBackend = true;
        port.app.authorizedRoles = [hat];
        screen = await render(<MessagesPage />);
        expect(screen.container.textContent, hat).toContain(boundary);
        await screen.unmount();
        screen = null;
      }
      port.app.sampleHat = null;
      port.app.liveSampleBackend = false;
      screen = await render(<MessagesPage />);
      expect(screen.container.textContent).not.toContain(boundary);
      expect(port.startDefault).not.toHaveBeenCalled();
      expect(port.startSelected).not.toHaveBeenCalled();
    });
  });

  it.each<['en' | 'es', boolean, string, string, string, string, string]>([
    ['en', true, 'Start a committee conversation', 'Add', 'Message', 'Message to the committee member', 'Start conversation'],
    ['es', true, 'Iniciar una conversación con el comité', 'Agregar', 'Mensaje', 'Mensaje para el miembro del comité', 'Iniciar conversación'],
    ['en', false, 'Start a committee conversation', 'Add', 'Message', 'Message to the committee member', 'Start conversation'],
  ])('routes an inbox first message (%s, practice %s)', async (language, practice, open, addLabel, messageLabel, field, send) => {
    if (practice) {
      port.app.sampleHat = 'member';
      port.app.liveSampleBackend = true;
      (port.app.dashboard as { member: { language: string } }).member.language = language;
      screen = await render(<MessagesWithPlus />);
    } else {
      port.layout = 'sections';
      (port.app.dashboard as { member: { language: string } }).member.language = language;
      port.app.memberLanguage = language;
      screen = await render(<MessagesWithPlus />);
    }
    await settle();
    await press(getExposed(screen!.container, open));
    await settle();
    const body = 'Let’s talk about the campaign schedule.';
    await type(getExposed(screen!.container, field), body);
    await press(getExposed(screen!.container, send));
    await settle();
    if (practice) {
      expect(port.startDefault).not.toHaveBeenCalled();
      expect(screen!.container.textContent).toContain(body);
      expect(screen!.container.textContent).toContain(language === 'es'
        ? 'Solo práctica: se mantiene en esta visita de demostración y no se guardó nada.'
        : 'Practice only: kept for this demo visit, and nothing was saved.');
    } else {
      expect(port.startDefault).toHaveBeenCalledExactlyOnceWith(expect.any(Object), body, expect.any(String));
    }
  });

  // #15782: the first try was saved and its answer lost; the same words sent
  // again open the conversation it started. A refusal says what it said before.
  it.each<['en' | 'es', string, string, string, string, string]>([
    ['en', 'Start a committee conversation', 'Message to the committee member', 'Start conversation',
      'We couldn’t confirm whether your message was sent. Your draft is still here. You can send it again. If it already arrived, it is not sent twice.',
      'Your conversation could not be started securely.'],
    ['es', 'Iniciar una conversación con el comité', 'Mensaje para el miembro del comité', 'Iniciar conversación',
      'No pudimos confirmar si se envió tu mensaje. Tu borrador sigue aquí. Puedes enviarlo de nuevo. Si ya llegó, no se envía dos veces.',
      'No se pudo iniciar la conversación de forma segura.'],
  ])('starts one conversation when a first message is sent again after a lost answer (%s)', async (language, open, field, send, unconfirmed, notStarted) => {
    port.layout = 'sections';
    (port.app.dashboard as { member: { language: string } }).member.language = language;
    port.app.memberLanguage = language;
    const stored = new Map<string, string>();
    port.startDefault.mockRejectedValueOnce(Object.assign(new Error('refused'), { code: '22023' }));
    port.startDefault.mockImplementation(async (_writer: unknown, words: string, key: string) => {
      const first = !stored.size;
      if (!stored.has(key)) stored.set(key, words);
      if (first) throw new TypeError('Network request failed');
      return 'thread-new';
    });
    screen = await render(<MessagesWithPlus />);
    await settle();
    await press(getExposed(screen!.container, open));
    await settle();
    await type(getExposed(screen!.container, field), 'Can we talk?');
    await press(getExposed(screen!.container, send)); await settle();
    expect(screen!.container.textContent).toContain(notStarted);
    await press(getExposed(screen!.container, send)); await settle();
    expect(screen!.container.textContent).toContain(unconfirmed);
    // Other words are another message, so the promise ends with the first edit.
    await type(getExposed(screen!.container, field), 'Can we talk today?');
    expect(screen!.container.textContent).not.toContain(unconfirmed);
    await type(getExposed(screen!.container, field), 'Can we talk?');
    await press(getExposed(screen!.container, send)); await settle();
    expect(port.startDefault).toHaveBeenCalledTimes(3);
    expect([...stored.values()]).toEqual(['Can we talk?']);
    expect(exposedNames(screen!.container)).not.toContain(field);
  });

  // #13762 and #13600: where the bar carries + (Android here), the
  // header button goes, and + then Message opens the composer and asks for
  // it again every time, so a scrolled inbox still reaches it.
  it("opens the composer from +'s Message choice every time", async () => {
    setPlatform('android');
    await openInbox('en');
    const message = plusChoiceHandler('message');
    expect(message).toBeTruthy();
    await act(async () => { message!(); });
    await settle();
    expect(getExposed(screen!.container, 'Message to the committee member')).toBeTruthy();
    await act(async () => { plusChoiceHandler('message')!(); });
    await settle();
    expect(exposedNames(screen!.container).filter((name) => name === 'Message to the committee member')).toHaveLength(1);
  });

  it.each<[boolean, 'en' | 'es']>([[true, 'en'], [false, 'en'], [true, 'es']])(
    'routes the first message to the selected committee member (practice %s, %s)', async (practice, language) => {
    port.app.memberLanguage = language;
    port.roster = [{ id: 'dylan', name: 'Dylan Foster' }];
    function StewardFinderPage() {
      const visit = useSharedDemoVisit('authenticated', session.user.id, practice ? 'member' : null);
      return <VisitContext.Provider value={visit}><StewardFinderSheet open onClose={() => undefined} /></VisitContext.Provider>;
    }
    screen = await render(<StewardFinderPage />);
    await settle();
    await press(getExposed(screen.container, language === 'es' ? 'Contactar a Dylan Foster' : 'Contact Dylan Foster'));
    const body = 'Can we talk later this week?';
    const field = getExposed(screen.container, language === 'es' ? 'Primer mensaje a Dylan Foster' : 'First message to Dylan Foster');
    expect(field.getAttribute('placeholder')).toBe(language === 'es' ? 'Escribir a Dylan Foster' : 'Write to Dylan Foster');
    expect(getExposed(screen.container, language === 'es' ? 'Cancelar' : 'Cancel')).toBeTruthy();
    await type(field, body);
    await press(getExposed(screen.container, language === 'es' ? 'Enviar' : 'Send'));
    await settle();
    if (practice) {
      expect(port.startSelected).not.toHaveBeenCalled();
      expect(screen.container.textContent).toContain(body);
      expect(screen.container.textContent).toContain(language === 'es'
        ? 'Solo práctica: se mantiene en esta visita de demostración y no se guardó nada.'
        : 'Practice only: kept for this demo visit, and nothing was saved.');
    } else {
      expect(port.startSelected).toHaveBeenCalledExactlyOnceWith(expect.any(Object), 'dylan', body, expect.any(String));
    }
  });
});

describe('the committee member finder sheet', () => {
  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Committee · Your campaign', 'Role unavailable · North Yard', 'Contact Alex Rivera'],
    ['es', 'Comité · Tu campaña', 'Rol no disponible · North Yard', 'Contactar a Alex Rivera'],
  ])('labels familiar and unfamiliar committee roles in %s', async (language, known, unavailable, contact) => {
    port.app.memberLanguage = language;
    port.loadRoster.mockResolvedValueOnce([
      { id: 'dylan', name: 'Dylan Foster', roleLabel: 'steward' },
      { id: 'alex', name: 'Alex Rivera', roleLabel: 'future_scope_role', chapterLabel: 'North Yard' },
    ]);
    screen = await render(h(StewardFinderSheet, { open: true, onClose: vi.fn() }));
    await settle();
    expect.soft(screen.container.textContent).toContain(known);
    expect.soft(screen.container.textContent).toContain(unavailable);
    expect.soft(screen.container.textContent).not.toContain('future_scope_role');
    expect(getExposed(screen.container, contact)).toBeTruthy();
  });

  it('shows the committee member roster loading and retry states in Spanish', async () => {
    port.app.memberLanguage = 'es';
    const internalError = 'Internal provider error loading the committee member roster.';
    let fail: () => void = () => { throw new Error('The roster has not started loading'); };
    port.loadRoster.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      fail = () => reject(new Error(internalError));
    })).mockResolvedValueOnce([
      { id: 'dylan', name: 'Dylan Foster', acceptsAppointments: true, contact: { email: 'dylan@example.test' } },
      { id: 'alex', name: 'Alex Rivera', chapterLabel: 'North Yard' },
    ]);

    screen = await render(h(StewardFinderSheet, { open: true, onClose: vi.fn() }));
    expect.soft(screen.container.textContent).toContain('Buscar a mi miembro del comité');
    expect.soft(screen.container.textContent).toContain('Cargando la lista de miembros del comité');
    expect.soft(screen.container.textContent).toContain('Buscando al comité.');

    await act(async () => { fail(); });
    expect.soft(screen.container.textContent).toContain('No se pudo cargar la lista de miembros del comité');
    expect.soft(screen.container.textContent).toContain('Revisa tu conexión y vuelve a intentarlo.');
    expect.soft(screen.container.textContent).not.toContain(internalError);
    await press(getExposed(screen.container, 'Reintentar'));

    expect(screen.container.textContent).toContain('Comité · Tu campaña');
    expect(screen.container.textContent).toContain('Acepta reuniones individuales');
    expect(screen.container.textContent).toContain('Correo electrónico: dylan@example.test');
    expect(screen.container.textContent).toContain('North Yard');
    expect(screen.container.textContent).not.toContain('Teléfono:');
    expect(getExposed(screen.container, 'Contactar a Alex Rivera')).toBeTruthy();
  });

  it.each([
    ['en', 'Contact Dylan Foster', 'First message to Dylan Foster', 'Send',
      'We couldn’t confirm whether your message was sent. Your draft is still here. You can send it again. If it already arrived, it is not sent twice.'],
    ['es', 'Contactar a Dylan Foster', 'Primer mensaje a Dylan Foster', 'Enviar',
      'No pudimos confirmar si se envió tu mensaje. Tu borrador sigue aquí. Puedes enviarlo de nuevo. Si ya llegó, no se envía dos veces.'],
  ])('keeps the first message draft and explains an unconfirmed send in %s', async (language, contact, label, send, recovery) => {
    port.app.memberLanguage = language;
    port.roster = [{ id: 'dylan', name: 'Dylan Foster' }];
    const internalError = 'Internal provider error after starting the message.';
    port.startSelected.mockRejectedValueOnce(new Error(internalError));
    screen = await render(h(StewardFinderSheet, { open: true, onClose: vi.fn() }));
    await settle();
    await press(getExposed(screen.container, contact));
    const input = getExposed(screen.container, label) as HTMLTextAreaElement;
    await type(input, 'Can we talk?');
    await press(getExposed(screen.container, send));

    expect(getExposed(screen.container, recovery).getAttribute('role')).toBe('alert');
    expect(screen.container.textContent).not.toContain(internalError);
    expect(input.value).toBe('Can we talk?');
    expect(port.startSelected).toHaveBeenCalledTimes(1);
    // #15782: the same words go again under the same key; other words take a new one.
    port.startSelected.mockRejectedValue(new Error(internalError));
    await press(getExposed(screen.container, send));
    await type(input, 'Can we talk today?');
    await press(getExposed(screen.container, send));
    const keys = port.startSelected.mock.calls.map((call: unknown[]) => call[3]);
    expect(keys).toEqual([expect.any(String), keys[0], expect.any(String)]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it.each<['en' | 'es', string, string, string, string, string]>([
    ['en', 'Contact Dylan Foster', 'First message to Dylan Foster', 'Up to 4000 characters. Pasted text beyond the limit is cut.',
      '3200 of 4000 characters', 'Limit reached: 4000 characters.'],
    ['es', 'Contactar a Dylan Foster', 'Primer mensaje a Dylan Foster', 'Hasta 4000 caracteres. Si pegas más, se recorta lo que sobra.',
      '3200 de 4000 caracteres', 'Llegó al límite de 4000 caracteres.'],
  ])('explains the first message limit before typing in %s', async (language, contact, label, hint, near, full) => {
    port.app.memberLanguage = language;
    port.roster = [{ id: 'dylan', name: 'Dylan Foster' }];
    screen = await render(h(StewardFinderSheet, { open: true, onClose: vi.fn() }));
    await settle();
    await press(getExposed(screen.container, contact));
    const input = getExposed(screen.container, label);
    expect(input.getAttribute('aria-description')).toBe(hint);
    expect(screen.container.textContent).toContain(hint);
    expect(input.getAttribute('maxlength')).toBe('4000');
    expect(screen.container.textContent).not.toContain(near);
    await type(input, 'a'.repeat(3200));
    expect(screen.container.textContent).toContain(near);
    await type(input, 'a'.repeat(4000));
    expect(getExposed(screen.container, full).getAttribute('role')).toBe('alert');
    expect(port.startSelected).not.toHaveBeenCalled();
  });

  it('pads the committee member finder from the live window inset too, with the startup snapshot missing', async () => {
    port.startupMetrics = false;
    screen = await render(h(StewardFinderSheet, { open: true, onClose: vi.fn() }));
    await settle();
    const frame = () => [...screen!.container.querySelectorAll('[data-style]')].find((node) => styleOf(node).maxHeight === '80%');
    expect(styleOf(frame())).toMatchObject({ paddingBottom: 16 });
    await act(async () => { publishWindowBottomInset(48); });
    expect(styleOf(frame())).toMatchObject({ paddingBottom: 64 });
  });

  it.each([[34, 50], [0, 16]])('pads the committee member finder, built the same way, for a %spt home indicator only (%spt)', async (inset, padding) => {
    port.insetsBottom = inset;
    screen = await render(h(StewardFinderSheet, { open: true, onClose: vi.fn() }));
    await settle();
    // The window's inset plus a 16pt gap, never the tab scene's inset.
    const frame = [...screen.container.querySelectorAll('[data-style]')].find((node) => styleOf(node).maxHeight === '80%');
    expect(styleOf(frame)).toMatchObject({ paddingBottom: padding });
    // The title takes the room left beside the close control, so at the
    // largest text size it wraps instead of pushing the control off the sheet.
    const close = screen.container.querySelector('[aria-label="Close Find the committee"]:not([data-testid])');
    const title = [...screen.container.querySelectorAll('[data-style]')].find((node) => node.textContent === 'Find the committee' && styleOf(node).flex === 1);
    expect(close).not.toBeNull();
    expect(title, 'the title wrapper shrinks beside the close control').toBeDefined();
  });
});

// Ledger 1183 and 1186: at the largest accessibility text the subtitle beside
// the compose button split "conversations" inside the word. The word fit draws
// it at a size where its longest word fits the line it was laid out in. The
// stand-in lays nothing out, so the test hands the subtitle a measured line
// and checks the size it is drawn at; without the fit the system size would
// carry "conversations" past the line and the width check fails.
describe('the Messages header at the largest text size (ledger 1183)', () => {
  const AX5 = 3.12;
  const LINE = 279; // the narrowest subtitle line: an iPhone SE beside the compose button
  const GLYPH_EM = 0.65; // the word fit's body-face glyph width (src/lib/wordFit.ts)
  const subtitleProps = (subtitle: string) => port.texts.filter((props) => props.children === subtitle).at(-1);
  const drawnSize = (props: Record<string, unknown> | undefined, fontScale: number) => {
    const size = Number((StyleSheet.flatten(props?.style as never) as { fontSize?: number } | undefined)?.fontSize);
    return props?.allowFontScaling === false ? size : size * fontScale;
  };
  const longest = (text: string) => Math.max(...text.split(/\s+/).map((word) => [...word].length));

  it.each<['en' | 'es', string]>([
    ['en', 'Private conversations and campaign channels'],
    ['es', 'Conversaciones privadas y canales de la campaña'],
  ])('draws the subtitle at a size where its longest word fits the line (%s)', async (language, subtitle) => {
    (port.app.dashboard as { member: { language: string } }).member.language = language;
    port.fontScale = AX5;
    screen = await render(<MessagesPage />);
    const first = subtitleProps(subtitle);
    expect(first).toBeDefined();
    await act(async () => { (first!.onLayout as (event: object) => void)({ nativeEvent: { layout: { width: LINE } } }); });
    const fitted = subtitleProps(subtitle);
    const size = drawnSize(fitted, AX5);
    expect(size).toBeLessThan(14 * AX5);
    expect(longest(subtitle) * size * GLYPH_EM).toBeLessThanOrEqual(LINE + 0.5);
  });

  // Ledger 1461 (d): at the accessibility sizes the Display button wraps
  // under the title and subtitle, as on My work, instead of shrinking the
  // title beside it; at the default size the header stays one row.
  it.each<[number, boolean]>([[AX5, true], [1.5, true], [1.35, false], [1, false]])('wraps the header buttons under the title at text scale %s: %s', async (fontScale, wraps) => {
    port.fontScale = fontScale;
    screen = await render(<MessagesPage />);
    const row = screen.container.querySelector('[data-testid="messages-header-row"]');
    expect(row).not.toBeNull();
    expect(styleOf(row).flexWrap === 'wrap').toBe(wraps);
    const title = port.texts.filter((props) => props.accessibilityRole === 'header' && props.children === 'Messages').at(-1);
    expect(title).toBeDefined();
    expect(exposedNames(screen.container)).toContain('Display');
  });

  it('returns both mounted headings to their share beside Display and the result count (#15752)', async () => {
    const container = await openInbox('en', 'sections');
    const heading = (label: string) => [...container.querySelectorAll('[role="heading"]')].find(node => node.textContent === label);
    const titles = ['Messages', 'Inbox'];
    const original = titles.map(heading);
    for (const scale of [AX5, 1, 1.5]) {
      port.fontScale = scale;
      await screen!.rerender(<MessagesPage />);
      const wraps = scale >= 1.5;
      expect(styleOf(container.querySelector('[data-testid="messages-header-row"]')).flexWrap === 'wrap').toBe(wraps);
      titles.forEach((label, index) => {
        const title = heading(label);
        expect(title).toBe(original[index]);
        const cell = styleOf(title);
        expect(cell).toMatchObject({ flexGrow: 1, width: wraps ? '100%' : '0%' });
        expect(cell.flex ?? 0).toBe(0);
        expect(cell.flexBasis ?? 'auto').toBe('auto');
      });
      expect(exposedNames(container)).toContain('Display');
    }
  });

  it('leaves the subtitle at the system size when its words already fit', async () => {
    port.fontScale = 1;
    screen = await render(<MessagesPage />);
    const first = subtitleProps('Private conversations and campaign channels');
    await act(async () => { (first!.onLayout as (event: object) => void)({ nativeEvent: { layout: { width: LINE } } }); });
    const props = subtitleProps('Private conversations and campaign channels');
    expect(props?.allowFontScaling).not.toBe(false);
    expect(drawnSize(props, 1)).toBe(14);
  });

  it.each<['en' | 'es', string]>([
    ['en', 'Demo practice: direct messages you write stay in this visit. They are not sent or saved.'],
    ['es', 'Práctica de demostración: los mensajes directos que escribas se quedan en esta visita. No se envían ni se guardan.'],
  ])('fits the demo practice note under it to its longest word (%s)', async (language, note) => {
    (port.app.dashboard as { member: { language: string } }).member.language = language;
    port.app.sampleHat = 'member';
    port.app.liveSampleBackend = true;
    port.app.authorizedRoles = ['member'];
    screen = await render(<MessagesPage />);
    const body = port.bodies.filter((props) => props.children === note).at(-1);
    expect(body).toBeDefined();
    expect(body!.fitWords).toBe(true);
  });
});

// REQ-UNIONGROUND-MESSAGES-HOME-SECTIONS-WITH-NEWEST-FIRST-SWITCH-20261209 (#13571).
it.each<['en' | 'es', 'sections' | 'newest', string]>([
  ['en', 'sections', 'Later'], ['en', 'newest', 'Later'],
  ['es', 'sections', 'Para después'], ['es', 'newest', 'Para después'],
])('offers Later under search in %s / %s, including a real zero', async (language, layout, label) => {
  port.app.confirmedMembershipScope = [{ chapterID: 'chapter-a', organizationID: 'org-a' }];
  const container = await openInbox(language, layout);
  expect(container.querySelector('[data-testid="messages-tile-later"]')?.textContent).toBe('0' + label);
});

describe('Messages home in sections', () => {
  const section = (key: string) => screen!.container.querySelector(`[data-testid="messages-section-${key}"]`);
  const displaySheet = () => screen!.container.querySelector('[data-testid="messages-display-sheet"]');
  // #13639: the layout is chosen only in the Display sheet.
  async function chooseLayout(container: HTMLElement, display: string, layout: string) {
    await press(getExposed(container, display));
    expect(displaySheet(), 'the Display sheet opens').not.toBeNull();
    await press(getExposed(displaySheet()!, layout));
    await settle();
  }
  // The layout the sheet shows as chosen, read by opening it.
  async function shownLayout(container: HTMLElement, display: string, layouts: readonly string[]) {
    await press(getExposed(container, display));
    return layouts.filter((name) => getExposed(displaySheet()!, name).getAttribute('aria-selected') === 'true');
  }

  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Unread, 1', 'Channels, 1', 'Direct messages, 0', 'The committee, Write your first message to the committee'],
    ['es', 'Sin leer, 1', 'Canales, 1', 'Mensajes directos, 0', 'El comité, Escribe tu primer mensaje al comité'],
  ])('opens in sections with counts, hides an empty section and offers the first committee member message (%s)', async (language, unread, channels, direct, start) => {
    port.channels = [
      { id: 'chapter-news', name: 'Campaign news', topic: 'Campaign posts', messages: [], unread: 2 },
      { id: 'shift-swaps', name: 'Shift swaps', topic: 'Trades', messages: [], unread: 0 },
    ];
    const container = await openInbox(language, 'sections');
    expect(getExposed(container, unread)).toBeTruthy();
    expect(getExposed(container, channels)).toBeTruthy();
    // No steward conversation yet: Direct messages holds only the start row.
    expect(getExposed(container, direct)).toBeTruthy();
    expect(getExposed(container, start)).toBeTruthy();
    expect(section('mentions'), 'mention search is off and nothing is mentioned').toBeNull();
    // Each conversation is in one section only.
    expect(section('unread')!.textContent).toContain('Campaign news');
    expect(section('channels')!.textContent).toContain('Shift swaps');
    expect(section('channels')!.textContent).not.toContain('Campaign news');
    // The filter chips belong to Newest first.
    expect(container.querySelector('[role="tablist"]')).toBeNull();
  });

  it('folds and opens a section from its header', async () => {
    port.channels = [{ id: 'shift-swaps', name: 'Shift swaps', topic: 'Trades', messages: [], unread: 0 }];
    const container = await openInbox('en', 'sections');
    const header = getExposed(container, 'Channels, 1');
    expect(header.getAttribute('aria-expanded')).toBe('true');
    await press(header);
    expect(section('channels')!.textContent).not.toContain('Shift swaps');
    await press(getExposed(container, 'Channels, 1'));
    expect(section('channels')!.textContent).toContain('Shift swaps');
  });

  it('puts a mentioned channel under Mentions with a link to all mentions, and says so when mentions fail', async () => {
    port.mentionSearch = true;
    port.channels = [{ id: 'chapter-news', name: 'Campaign news', topic: 'Campaign posts', messages: [], unread: 1 }];
    port.searchMentions.mockResolvedValue([{ threadId: 'chapter-news', createdAt: '2026-12-09T20:00:00Z' }]);
    const container = await openInbox('en', 'sections');
    expect(port.searchMentions).toHaveBeenCalledWith('');
    expect(section('mentions')!.textContent).toContain('Campaign news');
    expect(section('mentions')!.textContent).toContain('All your mentions');
    expect(section('unread')).toBeNull();
    // #13639: read since that mention, the channel's newer unread post
    // does not mention the person, so it sits under Unread, not Mentions.
    await screen!.unmount();
    port.channels = [{ id: 'chapter-news', name: 'Campaign news', topic: 'Campaign posts', messages: [], unread: 1, lastReadAt: '2026-12-09T21:00:00Z' }];
    await openInbox('en', 'sections');
    expect(section('mentions')).toBeNull();
    expect(section('unread')!.textContent).toContain('Campaign news');
    await screen!.unmount();
    port.searchMentions.mockRejectedValue(new Error('mention search refused'));
    const failed = await openInbox('en', 'sections');
    expect(section('mentions')!.textContent).toContain('Your mentions could not load.');
    expect(getExposed(failed, 'Retry')).toBeTruthy();
    expect(container).toBeTruthy();
  });

  it.each<['en' | 'es', string, string]>([
    ['en', 'Channels could not load.', 'Retry'],
    ['es', 'No se pudieron cargar los canales.', 'Reintentar'],
  ])('never shows a failed load as an empty section (%s)', async (language, failure, retry) => {
    port.channelStatus = 'error';
    const container = await openInbox(language, 'sections');
    expect(section('channels')!.textContent).toContain(failure);
    expect(exposedNames(container)).toContain(retry);
  });

  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Display', 'Sections', 'Newest first', 'This phone could not save that choice, so the list is back as it was. Try again.'],
    ['es', 'Visualización', 'Secciones', 'Lo más reciente primero', 'Este teléfono no pudo guardar esa elección, así que la lista volvió a como estaba. Inténtalo de nuevo.'],
  ])('switches to Newest first in the Display sheet, and goes back and says why when the phone cannot save it (%s)', async (language, display, sections, newest, failed) => {
    port.channels = [{ id: 'chapter-news', name: 'Campaign news', topic: 'Campaign posts', messages: [], unread: 0 }];
    let container = await openInbox(language, 'sections');
    // No layout switch on the working page itself (standards 3.5).
    expect(exposedNames(container)).not.toContain(newest);
    expect(displaySheet()).toBeNull();
    await chooseLayout(container, display, newest);
    expect(port.saved).toEqual(['newest']);
    expect(container.querySelector('[data-testid="messages-section-channels"]')).toBeNull();
    expect(getExposed(displaySheet()!, newest).getAttribute('aria-selected')).toBe('true');
    expect(getExposed(displaySheet()!, sections).getAttribute('aria-selected')).toBe('false');

    await screen!.unmount();
    port.saved = [];
    port.saveFails = true;
    container = await openInbox(language, 'sections');
    await chooseLayout(container, display, newest);
    expect(port.saved).toEqual([]);
    expect(displaySheet()!.querySelector('[role="alert"]')?.textContent).toBe(failed);
    expect(getExposed(displaySheet()!, sections).getAttribute('aria-selected')).toBe('true');
    expect(section('channels')).not.toBeNull();
  });

  it('lands a task alert on the Tasks list in Newest first without changing the kept layout', async () => {
    port.tasks = [{ taskID: 'task-1', title: 'December campaign meeting', latestAt: '2026-11-22T18:39:00Z', latestPreview: 'Bring the shift log',
      latestFromYou: false, chapterID: 'chapter-a', taskNumber: 1, reference: 'CHAPTER-A-1' }];
    port.channels = [{ id: 'shift-swaps', name: 'Shift swaps', topic: 'Trades', messages: [], unread: 0 }];
    port.show = 'tasks';
    const container = await openInbox('en', 'sections');
    expect(getExposed(container, 'Tasks').getAttribute('aria-selected')).toBe('true');
    expect(section('channels')).toBeNull();
    // Ledger 1461 (b): the sheet shows the layout the person keeps, not the
    // landing's Newest first, so choosing Newest first there keeps it.
    expect(await shownLayout(container, 'Display', ['Sections', 'Newest first'])).toEqual(['Sections']);
    expect(port.saved).toEqual([]);
    await press(getExposed(displaySheet()!, 'Newest first'));
    await settle();
    expect(port.saved).toEqual(['newest']);
    expect(getExposed(displaySheet()!, 'Newest first').getAttribute('aria-selected')).toBe('true');
    expect(section('channels')).toBeNull();
  });

  // #13604: the save counter lasts for the app process,
  // so a later Messages mount must still apply the stored layout.
  it('applies the stored layout on a later mount after a save earlier in the app process', async () => {
    port.layoutRequests = 3;
    const container = await openInbox('en', 'newest');
    expect(await shownLayout(container, 'Display', ['Sections', 'Newest first'])).toEqual(['Newest first']);
    expect(section('channels')).toBeNull();
  });

  // #13604: Sections counts what it shows, never the
  // hidden chip filter left behind in Newest first.
  it('counts every section in Sections, not the chip filter Newest first left behind', async () => {
    port.channels = [
      { id: 'chapter-news', name: 'Campaign news', topic: 'Campaign posts', messages: [], unread: 1 },
      { id: 'shift-swaps', name: 'Shift swaps', topic: 'Trades', messages: [], unread: 0 },
    ];
    const container = await openInbox('en', 'newest');
    await press(getExposed(container, 'Unread'));
    expect(container.textContent).toContain('1 result');
    await chooseLayout(container, 'Display', 'Sections');
    expect(section('channels')).not.toBeNull();
    expect(container.textContent).toContain('2 results');
  });

  it.each<['en' | 'es', string, string]>([
    ['en', 'Messages could not load', 'Try again'],
    ['es', 'No se pudieron cargar los mensajes', 'Inténtalo de nuevo'],
  ])('offers Try again in Sections when the Inbox line says Messages could not load (%s)', async (language, failed, retry) => {
    port.channels = [{ id: 'shift-swaps', name: 'Shift swaps', topic: 'Trades', messages: [], unread: 0 }];
    port.tasksFailed = true;
    const container = await openInbox(language, 'sections');
    expect(container.textContent).toContain(failed);
    expect(exposedNames(container)).toContain(retry);
    // The sections still show what did load; nothing is shown as empty.
    expect(section('channels')).not.toBeNull();
  });

  it('keeps Write to an officer, Reminders and task discussions in Sections (W12)', async () => {
    port.tasks = [{ taskID: 'task-1', title: 'December campaign meeting', latestAt: '2026-11-22T18:39:00Z', latestPreview: 'Bring the shift log',
      latestFromYou: false, chapterID: 'chapter-a', taskNumber: 1, reference: 'CHAPTER-A-1' }];
    port.app.chapterMemberships = [{ chapterID: 'chapter-a', name: 'Transportation & Facilities' }];
    const container = await openInbox('en', 'sections');
    const names = exposedNames(container);
    expect(names).toContain('Write to an officer');
    expect(names).toContain('Reminders');
    expect(container.textContent).toContain('Task discussions');
    expect(names.some((name) => name.startsWith('December campaign meeting'))).toBe(true);
  });
});

// Record #13572: a member's steward
// conversation is marked unread or read by press and hold, by a swipe to the
// right, or by the row's named action; a swipe is never the only way. Channels
// wait for their server change, and a failure leaves the row and says why.
describe('Mark as unread and Mark as read on a committee conversation', () => {
  const steward = (unreadCount: number) => ({ id: 'conversation-1', title: 'Tamarack committee desk', initials: 'TS', createdAt: '2026-12-01T15:00:00Z', updatedAt: '2026-12-09T15:00:00Z', unreadCount, latestMessage: 'Your issue is filed' });
  const rowProps = (title: string) => {
    const found = [...port.pressables].reverse().find((props) => typeof props.accessibilityLabel === 'string' && props.accessibilityLabel.startsWith(`${title},`));
    if (!found) throw new Error(`No row named ${title}`);
    return found as { onLongPress?: () => void; onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void; accessibilityActions?: { name: string; label?: string }[] };
  };

  it.each<['en' | 'es', string, string]>([
    ['en', 'Mark as unread', 'Mark as read'], ['es', 'Marcar como no leída', 'Marcar como leída'],
  ])('marks a closed private chat for its participant, apart from committee member rows (%s)', async (language, unread, read) => {
    const peer = { id: 'p', peerName: 'Rosa', peerInitials: 'R', state: 'closed', unreadCount: 0, messages: [] };
    port.peers = [peer];
    const container = await openInbox(language, 'sections');
    await act(async () => { rowProps('Rosa').onLongPress?.(); });
    await press(getExposed(container, unread));
    expect(port.markPeer).toHaveBeenCalledWith(port.app.session, 'p', 'unread');
    port.peers = [{ ...peer, unreadCount: 3 }];
    await screen!.rerender(<MessagesPage />);
    expect(rowProps('Rosa').accessibilityActions).toContainEqual({ name: 'toggleRead', label: read });
    await act(async () => { rowProps('Rosa').onAccessibilityAction?.({ nativeEvent: { actionName: 'toggleRead' } }); });
    expect(port.markPeer).toHaveBeenCalledWith(port.app.session, 'p', 'read');
    expect(port.markRead).not.toHaveBeenCalled();
  });

  it.each<['en' | 'es', string]>([['en', 'Mark as unread'], ['es', 'Marcar como no leída']])('holds a read row for its menu and marks it unread (%s)', async (language, label) => {
    port.direct = [steward(0)];
    const container = await openInbox(language);
    const row = rowProps('Tamarack committee desk');
    expect(row.accessibilityActions).toEqual([{ name: 'activate' }, { name: 'toggleRead', label }]);
    await act(async () => { row.onLongPress?.(); });
    await press(getExposed(container, label));
    await settle();
    expect(port.markUnread).toHaveBeenCalledWith(expect.anything(), 'member-a', 'conversation-1');
    expect(port.markRead).not.toHaveBeenCalled();
    expect(port.app.refresh).toHaveBeenCalled();
  });

  it('marks an unread row read with a swipe to the right, and not with a short one', async () => {
    port.direct = [steward(2)];
    await openInbox('en');
    const swipe = gestureOf('messages-row-swipe-direct-conversation-1');
    await act(async () => { swipe.handlers.onEnd?.(panEvent({ translationX: 40 })); });
    expect(port.markRead).not.toHaveBeenCalled();
    await act(async () => { swipe.handlers.onEnd?.(panEvent({ translationX: 90 })); });
    await settle();
    expect(port.markRead).toHaveBeenCalledWith(expect.anything(), 'member-a', 'conversation-1');
  });

  it('uses the named action the same way as the menu', async () => {
    port.direct = [steward(1)];
    await openInbox('en');
    const row = rowProps('Tamarack committee desk');
    expect(row.accessibilityActions?.[1]).toEqual({ name: 'toggleRead', label: 'Mark as read' });
    await act(async () => { row.onAccessibilityAction?.({ nativeEvent: { actionName: 'toggleRead' } }); });
    await settle();
    expect(port.markRead).toHaveBeenCalledTimes(1);
  });

  it.each<['en' | 'es', string]>([
    ['en', 'This conversation could not be marked as unread, so it is still read. Check your connection and try again.'],
    ['es', 'No se pudo marcar esta conversación como no leída, así que sigue leída. Revisa tu conexión e inténtalo de nuevo.'],
  ])('says why in words when marking fails, and leaves the row (%s)', async (language, words) => {
    port.direct = [steward(0)];
    port.markUnread.mockRejectedValue(new Error('offline'));
    const container = await openInbox(language);
    await act(async () => { rowProps('Tamarack committee desk').onAccessibilityAction?.({ nativeEvent: { actionName: 'toggleRead' } }); });
    await settle();
    expect(container.textContent).toContain(words);
    expect(port.app.refresh).not.toHaveBeenCalled();
  });

  it('says there is nothing to mark when the committee member has not written yet', async () => {
    port.direct = [steward(0)];
    port.markUnread.mockResolvedValue(false);
    const container = await openInbox('en');
    await act(async () => { rowProps('Tamarack committee desk').onAccessibilityAction?.({ nativeEvent: { actionName: 'toggleRead' } }); });
    await settle();
    expect(container.textContent).toContain('This conversation has no message from the committee yet, so there is nothing to mark as unread.');
  });

  // #13728: the menu draws its row from the inbox as it is now, and closes when the row is gone.
  it('closes the hold menu when its row leaves the inbox', async () => {
    port.direct = [steward(0)];
    const container = await openInbox('en');
    await act(async () => { rowProps('Tamarack committee desk').onLongPress?.(); });
    expect(exposedNames(container)).toContain('Mark as unread');
    port.direct = [];
    await screen!.rerender(<MessagesPage />);
    await settle();
    expect(exposedNames(container)).not.toContain('Mark as unread');
  });

});

// #13728 repair: channels, through the live mark_chapter_space_unread. The
// cursor is the space's, so Mark as unread shows only on the thread holding
// the space's newest post by someone else.
describe('Mark as unread and Mark as read on a channel', () => {
  const post = (id: string, createdAt: string, mine = false): ChannelMessage => ({ id, author: mine ? 'Me' : 'Dana', initials: 'DC', body: `Post ${id}`, time: '', createdAt, mine: mine || undefined });
  const thread = (id: string, unread: number, messages: ChannelMessage[]) => ({ id, name: `Thread ${id}`, topic: 'Posts', unread, messages, spaceID: 'space-1' });
  const channelRow = (name: string) => [...port.pressables].reverse().find((props) => typeof props.accessibilityLabel === 'string' && props.accessibilityLabel.startsWith(`${name},`)) as
    { onLongPress?: () => void; onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void; accessibilityActions?: { name: string; label?: string }[] } | undefined;

  it.each<['en' | 'es', string]>([['en', 'Mark as unread'], ['es', 'Marcar como no leído']])('marks a read channel unread on the thread with the newest post by someone else (%s)', async (language, label) => {
    port.channels = [
      thread('newest', 0, [post('n1', '2026-12-09T15:00:00Z'), post('n2', '2026-12-09T16:00:00Z', true)]),
      thread('older', 0, [post('o1', '2026-12-09T14:00:00Z')]),
    ];
    const container = await openInbox(language);
    expect(channelRow('Thread newest')?.accessibilityActions).toEqual([{ name: 'activate' }, { name: 'toggleRead', label }]);
    // The other thread of the space would not turn unread, so it offers nothing.
    expect(channelRow('Thread older')?.accessibilityActions).toBeUndefined();
    expect(channelRow('Thread older')?.onLongPress).toBeUndefined();
    expect(() => gestureOf('messages-row-swipe-channel-older')).toThrow();
    await act(async () => { channelRow('Thread newest')?.onLongPress?.(); });
    await press(getExposed(container, label));
    await settle();
    expect(port.channelMarkUnread).toHaveBeenCalledWith('newest');
    expect(port.markUnread).not.toHaveBeenCalled();
  });

  // #13574: replies are read in Threads, so a newer reply by someone else never moves
  // Mark as unread off the thread holding the space's newest top-level post.
  it('keeps Mark as unread on the newest top-level post when a newer reply sits in another thread', async () => {
    port.channels = [
      thread('newest', 0, [post('n1', '2026-12-09T15:00:00Z')]),
      thread('older', 0, [post('o1', '2026-12-09T14:00:00Z'), { ...post('o2', '2026-12-09T17:00:00Z'), parentMessageID: 'o1' }]),
    ];
    const container = await openInbox('en');
    expect(channelRow('Thread newest')?.accessibilityActions).toEqual([{ name: 'activate' }, { name: 'toggleRead', label: 'Mark as unread' }]);
    expect(channelRow('Thread older')?.accessibilityActions).toBeUndefined();
    expect(channelRow('Thread older')?.onLongPress).toBeUndefined();
    await act(async () => { channelRow('Thread newest')?.onLongPress?.(); });
    await press(getExposed(container, 'Mark as unread'));
    await settle();
    expect(port.channelMarkUnread).toHaveBeenCalledWith('newest');
    expect(port.channelMarkUnread).not.toHaveBeenCalledWith('older');
  });

  it('offers nothing on a channel whose posts are all the person\'s own', async () => {
    port.channels = [thread('mine', 0, [post('m1', '2026-12-09T15:00:00Z', true)])];
    await openInbox('en');
    expect(channelRow('Thread mine')?.accessibilityActions).toBeUndefined();
    expect(channelRow('Thread mine')?.onLongPress).toBeUndefined();
  });

  // Ledger 1687 (b): a quiet channel holds no post in the newest 1,000, and the store names it from its own read.
  it('offers Mark as unread on a quiet channel the store names, with no post held', async () => {
    port.channels = [thread('quiet', 0, [])];
    port.unreadTargets = new Set(['quiet']);
    await openInbox('en');
    expect(channelRow('Thread quiet')?.accessibilityActions).toEqual([{ name: 'activate' }, { name: 'toggleRead', label: 'Mark as unread' }]);
    await act(async () => { channelRow('Thread quiet')?.onAccessibilityAction?.({ nativeEvent: { actionName: 'toggleRead' } }); });
    await settle();
    expect(port.channelMarkUnread).toHaveBeenCalledWith('quiet');
  });

  it('marks an unread channel read with a swipe, writing the cursor', async () => {
    port.channels = [thread('news', 2, [post('p1', '2026-12-09T15:00:00Z')])];
    await openInbox('en');
    const swipe = gestureOf('messages-row-swipe-channel-news');
    await act(async () => { swipe.handlers.onEnd?.(panEvent({ translationX: 90 })); });
    await settle();
    expect(port.channelMarkRead).toHaveBeenCalledWith('news', { explicit: true });
    expect(port.markRead).not.toHaveBeenCalled();
  });

  it.each<['en' | 'es', string]>([
    ['en', 'This channel could not be marked as unread, so it is still read. Check your connection and try again.'],
    ['es', 'No se pudo marcar este canal como no leído, así que sigue leído. Revisa tu conexión e inténtalo de nuevo.'],
  ])('says why in words when the channel write is not done (%s)', async (language, words) => {
    port.channels = [thread('news', 0, [post('p1', '2026-12-09T15:00:00Z')])];
    port.channelMarkUnread.mockResolvedValue(false);
    const container = await openInbox(language);
    await act(async () => { channelRow('Thread news')?.onAccessibilityAction?.({ nativeEvent: { actionName: 'toggleRead' } }); });
    await settle();
    expect(container.textContent).toContain(words);
  });
});

  it('opens the inbox on a shared demo account without saving an onboarding choice', async () => {
    port.app.sampleHat = 'member';
    port.app.liveSampleBackend = true;
    screen = await render(<MessagesPage />);
    await settle();

    expect(screen.container.textContent).toContain('Messages');
    expect(screen.container.querySelector('[role="dialog"] [aria-modal="true"]')).toBeNull();
    expect(port.saved).toEqual([]);
  });


  it('keeps the chooser closed when the demo dashboard returns before authentication', async () => {
    port.app.sampleHat = 'member';
    port.app.liveSampleBackend = true;
    screen = await render(<MessagesPage />);
    await settle();
    expect(screen.container.querySelector('[role="dialog"] [aria-modal="true"]')).toBeNull();

    const dashboard = port.app.dashboard;
    port.app = { ...port.app, mode: 'booting', sampleHat: null, dashboard: null };
    await screen.rerender(<MessagesPage />);
    port.app = { ...port.app, dashboard };
    await screen.rerender(<MessagesPage />);

    expect(screen.container.textContent).toContain('Messages');
    expect(screen.container.querySelector('[role="dialog"] [aria-modal="true"]')).toBeNull();
    expect(port.saved).toEqual([]);
  });
