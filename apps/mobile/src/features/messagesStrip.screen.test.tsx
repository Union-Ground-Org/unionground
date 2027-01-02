// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DemoChannel } from '../data/demoChannels';
import type { TaskDiscussion } from '../lib/taskDiscussions';
import { messageInboxCopy } from '../lib/messageInboxCopy';
import { messagesHomeCopy } from '../lib/messageWorkflow';
import { nativeUiText } from '../lib/nativeUiCopy';
import { InboxOrigins, type OriginMap } from '../lib/inboxOrigin';
import type { AppMode } from '../state/AppProvider';
import '../testing/gestureHandlerStandIn';
import { exposedNames, getExposed, Platform, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  channels: [] as DemoChannel[],
  channelStatus: 'ready' as 'loading' | 'ready' | 'error',
  readRefused: false,
  loadFault: null as 'request' | 'transport' | 'authentication' | 'schema' | 'unknown' | null,
  peers: [] as unknown[],
  peerStatus: 'ready' as 'loading' | 'ready' | 'error',
  tasks: [] as TaskDiscussion[],
  layout: 'sections' as string,
  mentionSearch: true,
  searchMentions: vi.fn<(query: string) => Promise<{ threadId: string; createdAt: string }[]>>(),
  show: undefined as string | undefined,
  compose: undefined as string | undefined,
  stackRoutes: [] as { name: string }[],
  direct: [] as unknown[],
  focused: true,
  plus: true,
  pressables: [] as Record<string, unknown>[],
  savedLayout: vi.fn<(next: string) => Promise<void>>(),
  push: vi.fn<(href: unknown) => void>(),
  start: vi.fn<() => Promise<string>>(),
  client: null as unknown,
  setParams: vi.fn<(params: { show?: string }) => void>(),
}));

const routerStandIn = vi.hoisted(() => ({
  canGoBack: () => false,
  push: (href: unknown) => port.push(href),
  replace: vi.fn(),
  setParams: (params: { show?: string; compose?: string }) => {
    port.setParams(params);
    if ('show' in params) port.show = params.show;
    if ('compose' in params) port.compose = params.compose;
  },
  back: vi.fn(),
}));

vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-blur', () => ({ BlurView: () => null }));
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  const Pressable = (props: Record<string, unknown>) => {
    port.pressables.push(props);
    return h(rn.Pressable, props as never);
  };
  return { ...rn, Pressable };
});
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
  initialWindowMetrics: { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, bottom: 34, left: 0, right: 0 } },
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({
  useNavigation: () => ({
    setParams: routerStandIn.setParams,
    getParent: () => ({
      getState: () => ({ index: port.stackRoutes.length - 1, routes: port.stackRoutes }),
      goBack: vi.fn(),
    }),
  }),
  useIsFocused: () => port.focused,
  useRouter: () => routerStandIn,
  useLocalSearchParams: () => ({ show: port.show, compose: port.compose }),
  Redirect: () => null,
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
type NamedItemsModule = typeof import('../lib/conversationNamedItems');
vi.mock('../lib/conversationNamedItems', async (original) => ({
  ...await original<NamedItemsModule>(),
  newOperationID: () => globalThis.crypto.randomUUID(),
}));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => false, useScreenReaderKnownOff: () => true }));
type ChromeModule = typeof import('../lib/chrome');
vi.mock('../lib/chrome', async (original) => ({
  ...await original<ChromeModule>(),
  useNativeTabContentInset: () => 84,
}));
vi.mock('../features/guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('../features/useResultCountAnnouncement', () => ({ useResultCountAnnouncement: () => 'off' }));
vi.mock('../features/useTaskDiscussions', () => ({ useTaskDiscussions: () => ({ items: port.tasks, pending: false, failed: false }) }));
vi.mock('../features/useMessagesHomeTiles', () => ({ useMessagesHomeTiles: () => [] }));
vi.mock('../features/PeerInbox', () => ({ usePeerInbox: () => ({ reload: vi.fn(), items: port.peers, pending: port.peerStatus === 'loading', failed: port.peerStatus === 'error' }) }));
type StewardDirectPagesModule = typeof import('../features/useStewardDirectPages');
vi.mock('../features/useStewardDirectPages', async (original) => ({
  ...await original<StewardDirectPagesModule>(),
  stewardDirectStaleAfterMs: () => 60000,
  useStewardDirectPages: () => ({ conversations: port.direct, status: 'ready', searching: false, hasMore: false, ended: true, loadMore: vi.fn(), loadOlder: vi.fn(), olderHasMore: false, olderStatus: 'ready' }),
}));
vi.mock('../components/RowHighlight', () => ({
  HighlightList: ({ children }: { children: ReactNode }) => children,
  HighlightRow: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../components/SupportLink', () => ({ SupportLink: () => null }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return {
    ...ui,
    Screen: ({ bottomInset, children }: { bottomInset: number; children: ReactNode }) =>
      h('div', { 'data-inset': bottomInset }, children),
    Avatar: () => null,
    StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, body, action),
  };
});
vi.mock('../features/NativePlatformAnnouncements', () => ({ NativeAnnouncementToggle: () => null }));
vi.mock('../services/peerConversations', () => ({ markMyPeerConversationRead: vi.fn() }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => ({ isCurrent: async () => true, check: async () => 'current' }),
  loadMemberDirectPage: vi.fn(),
  markConversationRead: vi.fn(),
  markConversationUnread: vi.fn(),
  startMemberConversation: port.start,
  getSupabaseClient: () => port.client,
}));
vi.mock('../services/haptics', () => ({ haptics: { select: () => Promise.resolve(), success: () => Promise.resolve(), warning: () => Promise.resolve() } }));
vi.mock('../services/messageWorkflowPreference', () => ({
  latestMessageLayoutRequest: () => 1,
  readMessageLayoutPreference: async () => port.layout,
  saveMessageLayoutPreference: (next: string) => port.savedLayout(next),
}));
vi.mock('../data/useChannels', () => ({
  useChannelStore: () => ({
    subscribe: () => () => undefined,
    getVersion: () => 0,
    channels: () => port.channels,
    status: () => port.channelStatus,
    readRefused: () => port.readRefused,
    loadFault: () => port.loadFault,
    refresh: () => Promise.resolve(),
    markRead: () => Promise.resolve(true),
    markUnread: () => Promise.resolve(true),
    markUnreadTargets: () => new Set<string>(),
  }),
}));
vi.mock('../data/channelControls', () => ({
  channelControlsApi: {
    searchMentions: (query: string) => port.searchMentions(query),
  },
  useChannelControls: () => ({
    controls: {
      available: true,
      switches: { channelPinning: false, mentionSearch: port.mentionSearch, hereMentions: false, notificationLevels: false, channelMute: false, keywordAlerts: false },
    },
  }),
}));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York' }) }));

const MessagesScreen = (await import('../../app/messages')).default;
const { usePublishPlusTabs } = await import('../lib/tabBarAction');

function baseApp(language: 'en' | 'es' = 'en') {
  return {
    mode: 'authenticated' as AppMode,
    session: { user: { id: 'member-1' } },
    dashboard: {
      member: { id: 'member-1', firstName: 'Avery', fullName: 'Avery Diaz', initials: 'AD', roleLine: 'Worker', memberSince: 2024, chapterID: 'ch-1', language },
      notifications: [],
      cases: [],
      conversations: port.direct,
    },
    memberLanguage: language,
    authorizedRoles: [] as string[],
    organizationRoles: [] as string[],
    chapterRoles: [] as string[],
    error: null,
    refreshing: false,
    refresh: vi.fn(() => Promise.resolve()),
    sessionRestricted: false,
    sessionRestrictionPending: false,
    locked: false,
    assuranceUnavailable: false,
    privacyCovered: false,
    sampleHat: null,
    sharedDemoVisit: null,
    chosenStaffRole: null,
    organizationID: 'org-1',
    confirmedMembershipScope: 'chapter',
    conversationPollIntervalMs: 30000,
    conversationPollConnected: true,
    notificationHistoryScope: 'org-1:ch-1',
    captureAccountSessionGuard: () => ({ isCurrent: () => Promise.resolve(true) }),
    chapterMemberships: [{ organizationID: 'org-1', chapterID: 'ch-1', selected: true, chapterName: 'Campaign 1' }],
  };
}

function StripHost() {
  usePublishPlusTabs(port.plus ? ['messages'] : []);
  return h('div', { id: 'host' }, h(MessagesScreen));
}
// Messages is a screen of its own in this edition, so its filters are in the page.
const stripOf = (container: Element) => container.querySelector('[data-testid="messages-strip"]') ?? document.createElement('div');

describe('#13762 Area 2 — Messages strip', () => {
  let screen: Rendered | undefined;

  beforeEach(() => {
    setPlatform('android');
    Platform.Version = 36;
    port.focused = true;
    port.plus = true;
    port.layout = 'sections';
    port.mentionSearch = true;
    port.channelStatus = 'ready';
    port.readRefused = false;
    port.loadFault = null;
    port.peerStatus = 'ready';
    port.show = undefined;
    port.stackRoutes = [];
    port.tasks = [];
    port.pressables = [];
    port.savedLayout.mockReset().mockResolvedValue(undefined);
    port.push.mockReset();
    port.direct = [{
      id: 'conv-1',
      counterpartRole: 'steward',
      stewardUserId: null,
      title: 'Campaign committee',
      initials: 'CS',
      createdAt: '2026-12-14T10:00:00Z',
      updatedAt: '2026-12-14T10:00:00Z',
      unreadCount: 0,
      latestMessage: 'Direct reply from committee member',
    }];
    port.peers = [];
    port.channels = [
      {
        id: 'chan-1',
        name: 'General',
        topic: 'Campaign updates',
        locked: false,
        unread: 1,
        lastReadAt: '2026-12-14T10:30:00Z',
        messages: [{ id: 'm1', author: 'Sam', initials: 'SM', body: 'Hello @Avery in general', createdAt: '2026-12-14T11:00:00Z', time: '11:00 AM' }],
      },
      {
        id: 'chan-2',
        name: 'Meetings',
        topic: 'Meetings',
        locked: false,
        unread: 0,
        messages: [{ id: 'm2', author: 'Pat', initials: 'PT', body: 'Monthly meeting', createdAt: '2026-12-14T09:00:00Z', time: '9:00 AM' }],
      },
    ];
    port.searchMentions.mockReset().mockResolvedValue([{ threadId: 'chan-1', createdAt: '2026-12-14T11:00:00Z' }]);
    port.app = baseApp('en');
  });

  afterEach(async () => {
    await screen?.unmount();
    screen = undefined;
  });

  it('publishes All, DMs and Mentions when mention search is on, leaves Alerts off, and filters in Newest first while keeping the saved layout', async () => {
    screen = await render(h(StripHost));
    const slot = () => stripOf(screen!.container);
    expect(exposedNames(slot())).toEqual(['All', 'DMs', 'Mentions']);
    expect(exposedNames(slot())).not.toContain('Alerts');

    // Starts in Sections on All
    expect(screen.container.querySelector('[data-testid="messages-section-direct"]')).not.toBeNull();
    expect(screen.container.querySelector('[data-testid="messages-section-channels"]')).not.toBeNull();

    // Tap DMs -> Newest first filtered to direct messages; saved layout untouched
    await press(getExposed(slot(), 'DMs'));
    expect(screen.container.textContent).toContain('Newest activity first');
    expect(screen.container.textContent).toContain('Campaign committee');
    expect(screen.container.textContent).not.toContain('# General');
    expect(port.savedLayout).not.toHaveBeenCalled();

    // Tap Mentions -> Newest first filtered to mentioned channels
    await press(getExposed(slot(), 'Mentions'));
    expect(screen.container.textContent).toContain('Newest activity first');
    expect(screen.container.textContent).toContain('# General');
    expect(screen.container.textContent).not.toContain('# Meetings');
    expect(screen.container.textContent).not.toContain('Campaign committee');

    // Tap All -> returns to person's own Sections layout
    await press(getExposed(slot(), 'All'));
    expect(screen.container.querySelector('[data-testid="messages-section-direct"]')).not.toBeNull();
    expect(screen.container.querySelector('[data-testid="messages-section-channels"]')).not.toBeNull();
  });

  // #15899: the Regional rep's list of the region opens from here, so their hat keeps the way to it.
  const hats: { os: 'ios' | 'android'; role: string | null; offered: boolean }[] = [];
  for (const role of [null, 'regional_rep', 'steward', 'coordinator', 'advisor', 'admin', 'vp']) {
    for (const os of ['ios', 'android'] satisfies ('ios' | 'android')[]) hats.push({ os, role, offered: role === null || role === 'regional_rep' });
  }
  it.each(hats)('offers Write to an officer on $os to a person working as $role: $offered', async ({ os, role, offered }) => {
    setPlatform(os);
    port.app = { ...baseApp('en'), authorizedRoles: role ? [role] : [] };
    screen = await render(h(StripHost));
    const button = () => getExposed(screen!.container, 'Write to an officer');
    if (!offered) { expect(button).toThrow(); return; }
    await press(button());
    expect(port.push).toHaveBeenCalledWith('/officer-contact');
  });

  it.each([18, 26, 36])('reserves the row exactly once with and without +, even as a conversation covers it (OS %i)', async (version) => {
    setPlatform(version === 36 ? 'android' : 'ios');
    Platform.Version = version;
    screen = await render(h(StripHost));
    const inset = () => screen!.container.querySelector('[data-inset]')?.getAttribute('data-inset');
    const reserved = inset();
    expect(reserved).toBeTruthy();
    port.plus = false;
    await screen.rerender(h(StripHost));
    expect(inset()).toBe(reserved);
    expect(exposedNames(stripOf(screen.container))).toContain('DMs');
    port.focused = false;
    await screen.rerender(h(StripHost));
    expect(inset()).toBe(reserved);
    expect(exposedNames(stripOf(screen.container))).toEqual([]);
  });

  it.each(['sessionRestricted', 'locked', 'privacyCovered'])('withdraws the strip when %s becomes true', async (key) => {
    screen = await render(h(StripHost));
    expect(screen.container.querySelector('[data-testid="messages-strip-dms"]')).not.toBeNull();
    port.app[key] = true;
    await screen.rerender(h(StripHost));
    expect(exposedNames(stripOf(screen.container))).toEqual([]);
  });

  it('keeps the DM results across iPhone detail navigation and releases them on Back', async () => {
    setPlatform('ios');
    const origins: OriginMap = new Map();
    const host = () => h(InboxOrigins.Provider, { value: origins }, h(StripHost));
    screen = await render(host());
    await press(getExposed(stripOf(screen.container), 'DMs'));
    await press(screen.container.querySelector('[aria-label*="Direct reply from committee member"]')!);
    port.focused = false;
    await screen.rerender(host());
    const href = String(port.push.mock.lastCall?.[0]);
    expect(href).toMatch(/^\/conversation\/conv-1\?inboxOrigin=/);
    const id = decodeURIComponent(href.split('=')[1]!);
    expect(origins.get(id)?.keys).toEqual(new Set(['direct-conv-1']));
    port.focused = true;
    await screen.rerender(host());
    expect(origins.size).toBe(0);
  });

  it.each(['member', 'steward'])('opens the selected conversation and mentioned channel as %s', async (hat) => {
    port.app.sampleHat = hat;
    if (hat === 'steward') {
      port.app.authorizedRoles = ['steward'];
      port.show = 'steward';
    }
    screen = await render(h(StripHost));
    const slot = stripOf(screen.container);
    await press(getExposed(slot, 'DMs'));
    await press(screen.container.querySelector('[aria-label*="Direct reply from committee member"]')!);
    expect(port.push).toHaveBeenLastCalledWith('/conversation/conv-1');
    await press(getExposed(slot, 'Mentions'));
    await press(screen.container.querySelector('[aria-label*="Hello @Avery in general"]')!);
    expect(port.push).toHaveBeenLastCalledWith('/channel/chan-1');
    port.mentionSearch = false;
    await screen.rerender(h(StripHost));
    expect(exposedNames(slot)).toEqual(['All', 'DMs']);
    expect(getExposed(slot, 'All').getAttribute('aria-selected')).toBe('true');
    expect(port.savedLayout).not.toHaveBeenCalled();
  });

  it('leaves Mentions off the strip when mention search is off', async () => {
    port.mentionSearch = false;
    screen = await render(h(StripHost));
    const slot = stripOf(screen.container);
    expect(exposedNames(slot)).toEqual(['All', 'DMs']);
  });

  it('shows Spanish labels for the Messages strip', async () => {
    port.app = baseApp('es');
    screen = await render(h(StripHost));
    const slot = stripOf(screen.container);
    expect(exposedNames(slot)).toEqual(['Todos', 'Directos', 'Menciones']);
  });

  it('keeps Mentions honest when mentions fail to load instead of showing an empty list', async () => {
    port.searchMentions.mockRejectedValueOnce(new Error('offline'));
    screen = await render(h(StripHost));
    const slot = stripOf(screen.container);
    await press(getExposed(slot, 'Mentions'));
    expect(screen.container.textContent).toContain('Messages could not load');
    expect(screen.container.textContent).not.toContain('No mentions yet');
  });

  it('omits the strip when Messages is opened from an issue', async () => {
    port.show = 'case';
    port.stackRoutes = [{ name: 'issue/[id]' }, { name: '(tabs)' }];
    screen = await render(h(StripHost));
    const slot = stripOf(screen.container);
    expect(exposedNames(slot)).toEqual([]);
  });

  it('gives every strip control a 48pt target and reports its selected state', async () => {
    screen = await render(h(StripHost));
    const slot = stripOf(screen.container);
    const stripButtons = port.pressables.filter((props) => typeof props.testID === 'string' && props.testID.startsWith('messages-strip-'));
    expect(stripButtons).toHaveLength(3);
    for (const button of stripButtons) {
      expect(button.accessibilityRole).toBe('button');
      const styleFn = button.style as (state: { pressed: boolean }) => unknown;
      const styles = Array.isArray(styleFn({ pressed: false })) ? styleFn({ pressed: false }) as Record<string, unknown>[] : [];
      const merged = Object.assign({}, ...styles);
      expect(merged.minHeight).toBeGreaterThanOrEqual(48);
      expect(merged.minWidth).toBeGreaterThanOrEqual(48);
    }
    expect(getExposed(slot, 'All').getAttribute('aria-selected')).toBe('true');
    expect(getExposed(slot, 'DMs').getAttribute('aria-selected')).toBe('false');
    await press(getExposed(slot, 'DMs'));
    expect(getExposed(slot, 'All').getAttribute('aria-selected')).toBe('false');
    expect(getExposed(slot, 'DMs').getAttribute('aria-selected')).toBe('true');
  });

  it('suppresses cached channel rows, counts, labels and taps after a refused channel refresh until revalidated', async () => {
    screen = await render(h(StripHost));
    const slot = () => stripOf(screen!.container);
    await press(getExposed(slot(), 'Mentions'));
    expect(screen.container.textContent).toContain('# General');
    expect(screen.container.textContent).toContain('Hello @Avery in general');

    // Background refresh returns a codeless 403: liveChannels keeps cached rows as status='ready' with readRefused=true and loadFault='request'.
    port.readRefused = true;
    port.loadFault = 'request';
    await screen.rerender(h(StripHost));

    // Mentions suppresses cached preview, spoken label, count and tap.
    expect(screen.container.textContent).not.toContain('# General');
    expect(screen.container.textContent).not.toContain('Hello @Avery in general');
    expect(exposedNames(screen.container).join(' | ')).not.toContain('Hello @Avery in general');
    expect(screen.container.textContent).toContain('Messages could not load');
    expect(screen.container.textContent).not.toContain('1 conversation');

    // All (Sections) also suppresses the refused cached channel rows and marks channel counts failed.
    await press(getExposed(slot(), 'All'));
    expect(screen.container.textContent).not.toContain('# General');
    expect(screen.container.textContent).not.toContain('Hello @Avery in general');
    expect(exposedNames(screen.container).join(' | ')).not.toContain('Hello @Avery in general');
    expect(screen.container.textContent).toContain('Messages could not load');
    expect(port.push).not.toHaveBeenCalled();

    // Once a subsequent refresh succeeds, rows return.
    port.readRefused = false;
    port.loadFault = null;
    await screen.rerender(h(StripHost));
    await press(getExposed(slot(), 'Mentions'));
    expect(screen.container.textContent).toContain('# General');
  });

  it('shares the unread and readCursor mention rule with Sections so read or older mentions never appear in Mentions', async () => {
    // 1. Read channel with an older mention: Sections puts it in Channels, Mentions strip must show 0.
    port.channels = [
      {
        id: 'chan-1',
        name: 'General',
        topic: 'Campaign updates',
        locked: false,
        unread: 0,
        lastReadAt: '2026-12-14T11:05:00Z',
        messages: [{ id: 'm1', author: 'Sam', initials: 'SM', body: 'Hello @Avery in general', createdAt: '2026-12-14T11:00:00Z', time: '11:00 AM' }],
      },
    ];
    port.searchMentions.mockResolvedValue([{ threadId: 'chan-1', createdAt: '2026-12-14T11:00:00Z' }]);
    screen = await render(h(StripHost));
    const slot = () => stripOf(screen!.container);
    expect(screen.container.querySelector('[data-testid="messages-section-mentions"]')).toBeNull();
    expect(screen.container.querySelector('[data-testid="messages-section-channels"]')).not.toBeNull();
    await press(getExposed(slot(), 'Mentions'));
    expect(screen.container.textContent).not.toContain('# General');

    // 2. A later unrelated unread post must not revive an already-read mention.
    port.channels = [
      {
        id: 'chan-1',
        name: 'General',
        topic: 'Campaign updates',
        locked: false,
        unread: 1,
        lastReadAt: '2026-12-14T11:05:00Z',
        messages: [{ id: 'm2', author: 'Pat', initials: 'PT', body: 'Unrelated later post', createdAt: '2026-12-14T12:00:00Z', time: '12:00 PM' }],
      },
    ];
    await screen.rerender(h(StripHost));
    expect(screen.container.textContent).not.toContain('# General');
  });

  it('derives strip selection from the actual list for task alerts and upper filters, and lets All clear both', async () => {
    // 1. Open a task alert with Sections saved: shows Tasks in Newest first; All is NOT selected and tapping All restores Sections.
    port.show = 'tasks';
    port.tasks = [{
      taskID: 'task-1',
      title: 'Follow up on safety checklist',
      chapterID: 'ch-1',
      taskNumber: 1,
      reference: 'CH-1-1',
      latestAt: '2026-12-14T11:30:00Z',
      latestPreview: 'Checked floor 2',
      latestFromYou: false,
    }];
    screen = await render(h(StripHost));
    const slot = () => stripOf(screen!.container);
    expect(screen.container.textContent).toContain('Newest activity first');
    expect(getExposed(slot(), 'All').getAttribute('aria-selected')).toBe('false');
    expect(getExposed(slot(), 'DMs').getAttribute('aria-selected')).toBe('false');
    expect(getExposed(slot(), 'Mentions').getAttribute('aria-selected')).toBe('false');
    await press(getExposed(slot(), 'All'));
    expect(screen.container.querySelector('[data-testid="messages-section-direct"]')).not.toBeNull();
    expect(getExposed(slot(), 'All').getAttribute('aria-selected')).toBe('true');

    // 2. From DMs, tap Channels in the upper row: stays in Newest first showing Channels, clears strip selection, and All restores Sections.
    port.show = undefined;
    await press(getExposed(slot(), 'DMs'));
    expect(getExposed(slot(), 'DMs').getAttribute('aria-selected')).toBe('true');
    await press(getExposed(screen.container, 'Channels'));
    expect(screen.container.textContent).toContain('Newest activity first');
    expect(screen.container.textContent).toContain('# General');
    expect(screen.container.textContent).not.toContain('Campaign committee');
    expect(getExposed(slot(), 'All').getAttribute('aria-selected')).toBe('false');
    expect(getExposed(slot(), 'DMs').getAttribute('aria-selected')).toBe('false');
    await press(getExposed(slot(), 'All'));
    expect(screen.container.querySelector('[data-testid="messages-section-direct"]')).not.toBeNull();
    expect(getExposed(slot(), 'All').getAttribute('aria-selected')).toBe('true');
  });
});

// BUG-UNIONGROUND-CHAPTER-STEWARD-THREAD-OF-THE-OPEN-UNION-20261224 (#15989):
// only a union's own Stewards read its general conversation, so the Steward
// action stays inside the union the member has open.
type StubQuery = { select: () => StubQuery; eq: () => StubQuery; limit: () => Promise<{ data: unknown; error: null }>; maybeSingle: () => Promise<{ data: unknown; error: null }> };
describe.each<{ os: 'ios' | 'android'; language: 'en' | 'es' }>([
  { os: 'ios', language: 'en' }, { os: 'android', language: 'es' },
])('a worker of two unions on $os in $language', ({ os, language }) => {
  let screen: Rendered | undefined;
  const t = nativeUiText(language);
  // As a person reads it, without the unseen character that holds a role name together.
  const text = () => (screen!.container.textContent ?? '').replaceAll('\u2060', '');
  const row = (id: string, organizationId: string | null, latestMessage: string) => ({
    id, counterpartRole: 'steward', stewardUserId: null, organizationId, title: 'Campaign committee', initials: 'CS',
    createdAt: '2026-03-01T10:00:00Z', updatedAt: '2026-12-14T10:00:00Z', unreadCount: 0, latestMessage,
  });
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  // org-0 since January, org-1 (the one that is open) since June.
  const answers: Record<string, unknown> = {
    organization_memberships: [
      { organization_id: 'org-0', created_at: '2026-01-01T00:00:00Z', revoked_at: null },
      { organization_id: 'org-1', created_at: '2026-06-01T00:00:00Z', revoked_at: null },
    ],
    organizations: { name: 'Valley Transit Local 7' },
  };
  beforeEach(() => {
    setPlatform(os);
    port.focused = true; port.layout = 'sections'; port.show = undefined; port.peers = []; port.channels = []; port.tasks = [];
    port.compose = undefined; Platform.Version = 36;
    port.push.mockReset(); port.start.mockReset();
    port.client = {
      from: (table: string) => {
        const answer = Promise.resolve({ data: answers[table], error: null });
        const query: StubQuery = { select: () => query, eq: () => query, limit: () => answer, maybeSingle: () => answer };
        return query;
      },
      rpc: () => Promise.resolve({ data: true, error: null }),
    };
  });
  afterEach(async () => { await screen?.unmount(); screen = undefined; port.client = null; });
  async function open(direct: unknown[]) {
    port.direct = direct;
    port.app = baseApp(language);
    screen = await render(h(StripHost));
    await settle();
  }

  // The + button's Message choice, as another tab links to it.
  async function message() {
    port.compose = 'steward';
    await screen!.rerender(h(StripHost));
    await settle();
  }

  // The link can land before the memberships are read: it waits for them
  // instead of opening the other union's conversation.
  it('waits for the memberships before a link opens a conversation', async () => {
    port.compose = 'steward';
    await open([row('old', null, 'Harbor words')]);
    expect(port.push).not.toHaveBeenCalled();
    expect(screen!.container.querySelector('textarea')).not.toBeNull();
  });

  it('says whose committee members each conversation is with and opens the open union\'s', async () => {
    await open([row('old', null, 'Harbor words'), row('valley', 'org-1', 'Valley words')]);
    expect(text()).toContain(t('With the committee members of another union of yours'));
    expect(text()).toContain(t('With the committee members of {union}', { union: 'Valley Transit Local 7' }));
    await message();
    expect(port.push).toHaveBeenLastCalledWith('/conversation/valley');
  });

  it('starts one there when the only conversation is another union\'s', async () => {
    port.start.mockResolvedValueOnce('valley');
    await open([row('old', null, 'Harbor words')]);
    expect(text()).toContain(messagesHomeCopy[language].stewardStartHint);
    await message();
    expect(port.push).not.toHaveBeenCalled();
    expect(text()).toContain(t('Your other conversation is with the committee members of another union. They cannot read what you write here.'));
    await type(screen!.container.querySelector('textarea')!, 'Hello');
    await press(getExposed(screen!.container, messageInboxCopy[language].composerSend));
    await settle();
    expect(port.start).toHaveBeenCalledTimes(1);
  });

  // The server says this union's conversation exists: one this list has not
  // read yet. No listed row is taken for it, recorded elsewhere or not recorded.
  it.each([null, 'org-0'])('takes no row (union %s) for the one the server means, reads the list again and keeps the words', async (organizationId) => {
    await open([row('old', organizationId, 'Harbor words')]);
    await message();
    port.start.mockRejectedValueOnce(Object.assign(new Error('a direct conversation already exists'), { code: '23505' }));
    const field = () => screen!.container.querySelector('textarea')!;
    await type(field(), 'Kept words');
    await press(getExposed(screen!.container, messageInboxCopy[language].composerSend));
    await settle();
    expect(text()).toContain(t('You already have a conversation with these committee members. Open it under Messages to write there. Your text is still here and has not been sent.'));
    expect(field().value).toBe('Kept words');
    expect(port.app.refresh).toHaveBeenCalledTimes(1);
    expect(text()).toContain(t('With the committee members of another union of yours'));
    await message();
    expect(port.push).not.toHaveBeenCalled();
    // The list read again holds it, and the same press opens it.
    port.direct = [row('old', organizationId, 'Harbor words'), row('valley', 'org-1', 'Valley words')];
    await message();
    expect(port.push).toHaveBeenLastCalledWith('/conversation/valley');
  });

  it('shows a worker of one union nothing new', async () => {
    const both = answers.organization_memberships;
    answers.organization_memberships = [{ organization_id: 'org-1', created_at: '2026-01-01T00:00:00Z', revoked_at: null }];
    try {
      await open([row('old', null, 'Harbor words')]);
      expect(text()).not.toContain('Valley Transit Local 7');
      await message();
      expect(port.push).toHaveBeenLastCalledWith('/conversation/old');
    } finally { answers.organization_memberships = both; }
  });
});
