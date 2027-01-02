// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { AccessibilityInfo } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DemoChannel } from '../data/demoChannels';
import { AppCoverContext } from '../lib/appCover';
import { NoticeAnnouncementsDeferred } from '../lib/hatSwitchCover';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

// Record #13572: the real Catch up screen, mounted in the stand-in. Its cards
// are the unread steward conversations and the unread channels, newest first.
// Keep unread writes nothing; Mark as read marks a steward conversation as its
// own screen does and a channel through the channel store, and only a write
// that succeeds moves on. A failure keeps the card and says why in words.
const port = vi.hoisted(() => ({
  focused: true,
  covered: false,
  locked: false,
  app: {} as Record<string, unknown>,
  peers: [] as unknown[],
  peerFailed: false,
  peerPending: false,
  reloadPeers: vi.fn(),
  markPeer: vi.fn(),
  channels: [] as DemoChannel[],
  channelStatus: 'ready' as 'idle' | 'loading' | 'ready' | 'error',
  hydration: 'complete' as 'pending' | 'complete' | 'failed',
  readRefused: false,
  channelMarkRead: vi.fn<(id: string) => Promise<boolean>>(),
  version: 0,
  listeners: new Set<() => void>(),
  markConversationRead: vi.fn<(writer: unknown, userID: string, conversationID: string) => Promise<void>>(),
  back: vi.fn(),
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ canGoBack: () => true, back: port.back, replace: vi.fn() }), useIsFocused: () => port.focused, Redirect: () => null }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../components/TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../components/ui', async (importOriginal) => {
  const ui = await import('../testing/uiStandIn');
  // Keep the real outcome queue so a second announcement is observable.
  const real: typeof import('../components/ui') = await importOriginal();
  const { StateMessage, Notice } = real;
  return { ...ui, StateMessage, Notice };
});
vi.mock('../components/PinnedHeader', () => ({ useScreenNameAlreadySpoken: () => ({ duplicate: false }), PinnedHeaderScreen: ({ screenName, children }: { screenName?: string; children?: ReactNode }) => h('div', null, h('h1', null, screenName), children) }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York' }) }));
vi.mock('../data/useChannels', () => {
  const store = {
    channels: () => port.channels, status: () => port.channelStatus, unreadHydration: () => port.hydration, readRefused: () => port.readRefused,
    subscribe: (listener: () => void) => { port.listeners.add(listener); return () => { port.listeners.delete(listener); }; },
    getVersion: () => port.version,
    markRead: port.channelMarkRead, markReadFault: () => null,
    channel: (id: string) => port.channels.find((entry) => entry.id === id) ?? null,
  };
  return { useChannelStore: () => store };
});
vi.mock('./PeerInbox', () => ({ usePeerInbox: () => ({ items: port.peers, failed: port.peerFailed, pending: port.peerPending, reload: port.reloadPeers }) }));
vi.mock('../services/peerConversations', () => ({ markMyPeerConversationRead: port.markPeer }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({}), markConversationRead: port.markConversationRead }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));

const { default: CatchUpRoute } = await import('../../app/catch-up');
const { CATCH_UP_COPY } = await import('../lib/catchUp');
const { shownDemoMember } = await import('../lib/demoPersonaLanguage');

const session = { user: { id: 'member-a' } };
const conversation = (id: string, updatedAt: string, unreadCount: number) => ({ id, title: `Committee ${id}`, initials: 'SR', createdAt: '2026-12-01T15:00:00Z', updatedAt, unreadCount, latestMessage: `Newest in ${id}` });
const channel = (id: string, at: string, unread: number, space?: string): DemoChannel => ({
  id, name: `Channel ${id}`, topic: 'Posts', unread, messages: [{ id: `${id}-1`, author: 'Dana', initials: 'DC', body: `Post in ${id}`, time: '', createdAt: at }],
  ...(space ? { spaceID: space, spaceName: `Space ${space}` } : {}),
} as DemoChannel);
// The live store changed its rows: tell the screen, as its subscription would.
const storeChanged = async () => { port.version += 1; await act(async () => { for (const listener of port.listeners) listener(); }); };

let screen: Rendered | null = null;
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const text = () => screen?.container.textContent ?? '';
const keepUnreadPress = () => press(getExposed(screen!.container, 'Keep unread'));
const frame = () => act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
const focus = vi.spyOn(AccessibilityInfo, 'sendAccessibilityEvent');
const directSpeech = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
const queuedSpeech = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
// iPhone queues its announcements; Android speaks them directly.
const spoken = () => [...directSpeech.mock.calls, ...queuedSpeech.mock.calls].map(([words]) => String(words));

beforeEach(() => {
  port.focused = true;
  port.covered = false;
  port.locked = false;
  focus.mockClear();
  directSpeech.mockClear();
  queuedSpeech.mockClear();
  port.peers = [];
  port.peerFailed = false;
  port.peerPending = false;
  port.reloadPeers.mockReset();
  port.markPeer.mockReset().mockResolvedValue(0);
  port.channels = [];
  port.channelStatus = 'ready';
  port.hydration = 'complete';
  port.readRefused = false;
  port.version = 0;
  port.listeners.clear();
  port.channelMarkRead.mockReset().mockResolvedValue(true);
  port.markConversationRead.mockReset().mockResolvedValue(undefined);
  port.back.mockReset();
  port.app = { mode: 'authenticated', session, organizationID: 'org-a', refresh: vi.fn(), sessionRestricted: false,
    refreshing: false, error: null, resumeDraftReads: { dashboard: true, memberships: true, staff: true },
    dashboard: { member: { id: 'member-a', language: 'en', chapterID: 'chapter-a' }, conversations: [] } };
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

async function open(conversations: unknown[], channels: DemoChannel[] = []) {
  (port.app.dashboard as { conversations: unknown[] }).conversations = conversations;
  port.channels = channels;
  screen = await render(h(CatchUpRoute));
  await settle();
}

describe('Catch up', () => {
  it.each<'en' | 'es'>(['en', 'es'])('moves screen reader focus once per decision in %s', async language => {
    setPlatform(language === 'en' ? 'ios' : 'android');
    port.app.memberLanguage = language;
    const copy = CATCH_UP_COPY[language];
    const rows = ['first', 'second', 'third'].map((id, index) => conversation(id, `2026-12-0${9 - index}T15:00:00Z`, 2));
    port.app.unreadDirect = { status: 'ready', rows, total: language === 'en' ? 3 : 1001, complete: language === 'en', confirmRead: vi.fn() };
    await open([]);
    await frame();
    expect(focus).not.toHaveBeenCalled();
    directSpeech.mockClear();
    queuedSpeech.mockClear();
    const steps: [string, string | RegExp][] = [
      [copy.keepUnread, /Newest in second/],
      [copy.markRead, /Newest in third/],
      [copy.keepUnread, `${language === 'en' ? copy.doneTitle : copy.moreTitle}. ${copy.doneBody(1, 2)}`],
    ];
    for (const [choice, target] of steps) {
      await press(getExposed(screen!.container, choice));
      await frame();
      const result = getExposed(screen!.container, target);
      expect(focus).toHaveBeenCalledExactlyOnceWith(result, 'focus');
      focus.mockClear();
      await screen!.rerender(h(CatchUpRoute));
      await frame();
      expect(focus).not.toHaveBeenCalled();
      expect(directSpeech).not.toHaveBeenCalled();
      expect(queuedSpeech).not.toHaveBeenCalled();
    }
  });

  it('does not transfer on a pending or refused mark or a refresh that removes the card', async () => {
    let finish!: (done: boolean) => void;
    port.channelMarkRead.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await open([], [channel('news', '2026-12-09T15:00:00Z', 2)]);
    await press(getExposed(screen!.container, 'Mark as read'));
    await frame();
    expect(focus).not.toHaveBeenCalled();
    await act(async () => finish(false));
    await frame();
    expect(text()).toContain(CATCH_UP_COPY.en.failed);
    expect(focus).not.toHaveBeenCalled();
    port.channels = [];
    await storeChanged();
    await frame();
    expect(focus).not.toHaveBeenCalled();
    expect(queuedSpeech).toHaveBeenCalledWith(expect.stringContaining('All caught up'), { queue: true });
  });

  it('targets only the concealed label while a channel is being rechecked', async () => {
    await open([conversation('first', '2026-12-09T15:00:00Z', 1)], [channel('news', '2026-12-08T15:00:00Z', 2)]);
    port.app.mode = 'booting';
    await screen!.rerender(h(CatchUpRoute));
    port.app.mode = 'authenticated';
    await screen!.rerender(h(CatchUpRoute));
    await keepUnreadPress();
    await frame();
    const { hiddenTitle, hiddenBody } = CATCH_UP_COPY.en;
    expect(focus).toHaveBeenCalledExactlyOnceWith(getExposed(screen!.container, `${hiddenTitle}. ${hiddenBody}`), 'focus');
    expect(text()).not.toContain('Post in news');
  });

  it('keeps the store demo conversation when its live reader is disabled', async () => {
    port.app.storeDemo = true;
    port.app.unreadDirect = { status: 'ready', rows: [], total: 0, complete: true };
    await open([conversation('demo', '2026-12-08T15:00:00Z', 1)]);
    expect(text()).toContain('Newest in demo');
    expect(text()).not.toContain('All caught up');
  });

  it('shows a failed direct read with Retry rather than All caught up', async () => {
    const retry = vi.fn();
    port.app.unreadDirect = { status: 'failed', rows: [], total: 0, complete: true, retry };
    await open([]);
    expect(text()).toContain('Unread conversations could not be loaded. Try again.');
    expect(text()).not.toContain('All caught up');
    await press(getExposed(screen!.container, 'Try again'));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('states that a bounded direct stack is incomplete', async () => {
    port.app.unreadDirect = { status: 'ready', rows: [], total: 1050, complete: false, retry: vi.fn(), confirmRead: vi.fn() };
    await open([conversation('only', '2026-12-08T15:00:00Z', 1)]);
    expect(text()).toContain('Some unread conversations are not shown here. Return to Messages to continue.');
  });

  it('keeps the dealt stack partial after a later complete recount finds an undealt card', async () => {
    port.app.unreadDirect = { status: 'ready', rows: [conversation('dealt', '2026-12-08T15:00:00Z', 1)], total: 1001, complete: false };
    await open([]);
    port.app.unreadDirect = { status: 'ready', rows: [conversation('dealt', '2026-12-08T15:00:00Z', 1), conversation('undealt', '2026-12-07T15:00:00Z', 1)], total: 2, complete: true };
    await screen!.rerender(h(CatchUpRoute)); await settle();
    await keepUnreadPress();
    expect(text()).toContain('Some unread conversations are not shown here. Return to Messages to continue.');
    expect(text()).not.toContain('All caught up');
  });

  it('waits for the channels before dealing the cards, then shows the newest first', async () => {
    port.channelStatus = 'loading';
    await open([conversation('older', '2026-12-08T15:00:00Z', 1)], [channel('news', '2026-12-09T15:00:00Z', 2)]);
    expect(text()).not.toContain('left');
    port.channelStatus = 'ready';
    await screen!.rerender(h(CatchUpRoute));
    await settle();
    expect(text()).toContain('2 left');
    expect(text()).toContain('Channel news');
  });

  it('marks a channel read through the channel store and moves on', async () => {
    await open([conversation('older', '2026-12-08T15:00:00Z', 1)], [channel('news', '2026-12-09T15:00:00Z', 2)]);
    await press(getExposed(screen!.container, 'Mark as read'));
    await settle();
    expect(port.channelMarkRead).toHaveBeenCalledWith('news', { explicit: true });
    expect(port.markConversationRead).not.toHaveBeenCalled();
    expect(text()).toContain('1 left');
    expect(text()).toContain('Committee older');
  });

  it.each<'ios' | 'android'>(['ios', 'android'])('reconciles revoked channels while direct loading or failure is unrelated (%s)', async platform => {
    setPlatform(platform);
    port.app.unreadDirect = { status: 'ready', rows: [conversation('only', '2026-12-08T15:00:00Z', 1)], total: 1, complete: true };
    await open([], [channel('news', '2026-12-09T15:00:00Z', 2, 'space-1'), channel('other', '2026-12-07T15:00:00Z', 1, 'space-2')]);
    expect(text()).toContain('Post in news');
    port.app.unreadDirect = { status: 'loading', rows: [], total: 0, complete: true };
    port.channels = [channel('other', '2026-12-07T15:00:00Z', 1, 'space-2')];
    await storeChanged(); await settle();
    expect(text()).not.toContain('Post in news');
    port.app.unreadDirect = { status: 'failed', rows: [], total: 0, complete: true, retry: vi.fn() };
    await screen!.rerender(h(CatchUpRoute)); await settle();
    port.channels = [];
    await storeChanged(); await settle();
    port.app.unreadDirect = { status: 'ready', rows: [conversation('only', '2026-12-08T15:00:00Z', 1)], total: 1, complete: true };
    await screen!.rerender(h(CatchUpRoute)); await settle();
    expect(text()).not.toContain('Post in news');
    expect(text()).not.toContain('Post in other');
    expect(text()).toContain('Newest in only');
  });

  it.each<'ios' | 'android'>(['ios', 'android'])('conceals a revoked channel during its pending write and a direct recount (%s)', async platform => {
    setPlatform(platform);
    let finish: (answer: boolean) => void = () => undefined;
    port.channelMarkRead.mockImplementation(() => new Promise<boolean>(resolve => { finish = resolve; }));
    port.app.unreadDirect = { status: 'ready', rows: [], total: 0, complete: true };
    await open([], [channel('news', '2026-12-09T15:00:00Z', 2, 'space-1')]);
    await press(getExposed(screen!.container, 'Mark as read'));
    port.app.unreadDirect = { status: 'loading', rows: [], total: 0, complete: true };
    port.channels = [];
    await storeChanged(); await settle();
    expect(text()).not.toContain('Post in news');
    expect(text()).toContain('Channel not shown');
    await act(async () => finish(false)); await settle();
    expect(text()).toContain('The last conversation could not be marked as read');
  });

  it('marks a committee member conversation read as its own screen does', async () => {
    await open([conversation('only', '2026-12-08T15:00:00Z', 3)]);
    await press(getExposed(screen!.container, 'Mark as read'));
    await settle();
    expect(port.markConversationRead).toHaveBeenCalledWith(expect.anything(), 'member-a', 'only');
    expect(text()).toContain('All caught up');
    expect(port.app.refresh).toHaveBeenCalled();
  });

  it('keeps the card and says why when a channel could not be marked read', async () => {
    port.channelMarkRead.mockResolvedValue(false);
    await open([], [channel('news', '2026-12-09T15:00:00Z', 2)]);
    await press(getExposed(screen!.container, 'Mark as read'));
    await settle();
    expect(text()).toContain('1 left');
    expect(text()).toContain('This conversation could not be marked as read, so it is still unread.');
  });

  it('moves on after Keep unread without writing anything', async () => {
    await open([conversation('only', '2026-12-08T15:00:00Z', 1)], [channel('news', '2026-12-09T15:00:00Z', 1)]);
    await press(getExposed(screen!.container, 'Keep unread'));
    expect(text()).toContain('1 left');
    expect(port.channelMarkRead).not.toHaveBeenCalled();
    expect(port.markConversationRead).not.toHaveBeenCalled();
  });

  it.each([
    ['fail', () => { port.channelStatus = 'error'; }],
    ['are refused', () => { port.readRefused = true; }],
  ] as [string, () => void][])('does not end on All caught up when the channels %s after the cards were dealt (3A)', async (_case, change) => {
    await open([conversation('only', '2026-12-08T15:00:00Z', 1)]);
    change();
    await storeChanged();
    await press(getExposed(screen!.container, 'Mark as read'));
    await settle();
    expect(text()).toContain('Some conversations couldn’t load');
    expect(text()).not.toContain('All caught up');
    expect(text()).not.toContain('Nothing unread is waiting.');
  });

  // #14232: a refused read drops the channel cards and a later
  // good load never deals them back, so the stack stays incomplete until a new
  // stack is dealt, even after the refusal clears.
  const twoCards = async () => {
    await open([conversation('only', '2026-12-08T15:00:00Z', 1)], [channel('news', '2026-12-09T15:00:00Z', 2, 'space-1')]);
    expect(text()).toContain('2 left');
  };
  const finishSteward = async () => {
    await press(getExposed(screen!.container, 'Mark as read'));
    await settle();
  };

  it('stays incomplete after a refused channel read clears again before the stack ends', async () => {
    await twoCards();
    port.readRefused = true;
    await storeChanged();
    await settle();
    // The refusal took the channel card out of the stack.
    expect(text()).toContain('1 left');
    expect(text()).not.toContain('Post in news');
    // A good load returns the still-unread channel, but the stack is not rebuilt.
    port.readRefused = false;
    await storeChanged();
    await settle();
    expect(text()).toContain('1 left');
    expect(text()).not.toContain('Space space-1');
    await finishSteward();
    expect(text()).toContain('Some conversations couldn’t load');
    expect(text()).toContain('Nothing else unread can be shown here right now.');
    expect(text()).not.toContain('All caught up');
    expect(text()).not.toContain('Nothing unread is waiting.');
  });

  it('stays incomplete after a channel load fails and then succeeds again before the stack ends', async () => {
    await twoCards();
    port.channelStatus = 'error';
    await storeChanged();
    await settle();
    port.channelStatus = 'ready';
    await storeChanged();
    await settle();
    await press(getExposed(screen!.container, 'Keep unread'));
    await finishSteward();
    expect(text()).toContain('Some conversations couldn’t load');
    expect(text()).not.toContain('All caught up');
  });

  it('ends on All caught up again once a new stack is dealt after the refusal (a real rebuild)', async () => {
    await twoCards();
    port.readRefused = true;
    await storeChanged();
    await settle();
    port.readRefused = false;
    await storeChanged();
    // A confirmed change of organization deals a new stack from what the person may read now.
    port.app = { ...port.app, organizationID: 'org-b' };
    await screen!.rerender(h(CatchUpRoute));
    await settle();
    expect(text()).toContain('2 left');
    expect(text()).toContain('Space space-1');
    await finishSteward();
    await finishSteward();
    expect(port.channelMarkRead).toHaveBeenCalled();
    expect(text()).toContain('All caught up');
    expect(text()).toContain('Nothing unread is waiting.');
    expect(text()).not.toContain('Some conversations couldn’t load');
  });

  it('ends on All caught up for an ordinary complete stack with a channel', async () => {
    await twoCards();
    await finishSteward();
    await finishSteward();
    expect(text()).toContain('All caught up');
    expect(text()).toContain('Nothing unread is waiting.');
    expect(text()).not.toContain('Some conversations couldn’t load');
  });

  it('says so when the channels could not load, and shows the committee member conversations', async () => {
    port.channelStatus = 'error';
    await open([conversation('only', '2026-12-08T15:00:00Z', 1)], [channel('news', '2026-12-09T15:00:00Z', 1)]);
    expect(text()).toContain('1 left');
    expect(text()).toContain('Channels could not be loaded, so Catch up shows your direct conversations only.');
  });

  // #13572 follow-up: an end screen whose notice says unread items may
  // remain never also says that nothing unread is waiting; a complete stack still does.
  const languages: ('en' | 'es')[] = ['en', 'es'];
  // The case, its setup, the title, the notice it shows (none on a complete stack) and the end line.
  type EndCase = [string, () => void, string, string | null, string];
  describe.each(languages)('the end screen in %s', (language) => {
    const copy = CATCH_UP_COPY[language];
    const partial = language === 'en' ? 'Nothing else unread can be shown here right now.' : 'No se puede mostrar nada más sin leer aquí por ahora.';
    const cases: EndCase[] = [
      ['complete', () => {}, copy.doneTitle, null, copy.doneBody(1, 0)],
      ['a bounded direct stack', () => {
        port.app.unreadDirect = { status: 'ready', rows: [conversation('only', '2026-12-08T15:00:00Z', 1)], total: 1050, complete: false, retry: vi.fn(), confirmRead: vi.fn() };
      }, copy.moreTitle, copy.directIncomplete, partial],
      // Only a complete read ends on All caught up.
      ['channels that could not load', () => { port.channelStatus = 'error'; }, copy.incompleteTitle, copy.channelsLeftOut, partial],
      ['older channel posts that could not be counted', () => { port.hydration = 'failed'; }, copy.incompleteTitle, copy.countIncomplete, partial],
      // The limit keeps its own title when channels also failed.
      ['a bounded direct stack whose channels also failed', () => {
        port.channelStatus = 'error';
        port.app.unreadDirect = { status: 'ready', rows: [conversation('only', '2026-12-08T15:00:00Z', 1)], total: 1050, complete: false, retry: vi.fn(), confirmRead: vi.fn() };
      }, copy.moreTitle, copy.directIncomplete, partial],
    ];
    it.each(cases)('%s', async (_case, arrange, title, notice, body) => {
      port.app.memberLanguage = language;
      arrange();
      await open([conversation('only', '2026-12-08T15:00:00Z', 1)]);
      await press(getExposed(screen!.container, copy.markRead));
      await settle();
      expect(port.markConversationRead).toHaveBeenCalledWith(expect.anything(), 'member-a', 'only');
      await frame();
      expect(focus).toHaveBeenCalledExactlyOnceWith(getExposed(screen!.container, `${title}. ${body}`), 'focus');
      expect(text()).toContain(title);
      expect(text()).toContain(body);
      if (title !== copy.doneTitle) expect(text()).not.toContain(copy.doneTitle);
      if (notice) {
        expect(text()).toContain(notice);
        expect(text()).not.toContain(copy.doneBody(1, 0));
      }
    });
  });

  // #13728: the read cursor is the space's, so a card stands for its whole space.
  it('deals one card per channel space, so marking it read cannot undo Keep unread on another', async () => {
    await open([], [channel('a', '2026-12-09T15:00:00Z', 2, 'space-1'), channel('b', '2026-12-09T16:00:00Z', 3, 'space-1'), channel('c', '2026-12-09T14:00:00Z', 1, 'space-2')]);
    expect(text()).toContain('2 left');
    expect(text()).toContain('Space space-1');
    expect(text()).toContain('5 unread messages');
    await press(getExposed(screen!.container, 'Mark as read'));
    await settle();
    // The newest thread writes for the space.
    expect(port.channelMarkRead).toHaveBeenCalledWith('b', { explicit: true });
    expect(text()).toContain('Space space-2');
  });

  // #13728: a refused space is evicted before any fault lookup; the write's own answer decides.
  it('counts a refused channel write as failed, and still says so once the store evicts the space', async () => {
    // As the real store does: the refusal evicts the space and emits a new version.
    port.channelMarkRead.mockImplementation(async () => { port.channels = []; port.version += 1; for (const listener of port.listeners) listener(); return false; });
    await open([], [channel('news', '2026-12-09T15:00:00Z', 2, 'space-1')]);
    await press(getExposed(screen!.container, 'Mark as read'));
    await settle();
    expect(text()).toContain('The last conversation could not be marked as read here. It has since left Catch up');
    expect(text()).not.toContain('Post in news');
  });

  // #13728: the space card keeps its place when its lead thread changes.
  it('keeps a space card through a newer post in another thread, and writes through the new lead', async () => {
    await open([], [channel('a', '2026-12-09T15:00:00Z', 1, 'space-1'), channel('b', '2026-12-09T14:00:00Z', 1, 'space-1')]);
    port.channels = [channel('a', '2026-12-09T15:00:00Z', 1, 'space-1'), channel('b', '2026-12-09T16:00:00Z', 2, 'space-1')];
    await storeChanged();
    await settle();
    expect(text()).toContain('1 left');
    expect(text()).toContain('Post in b');
    await press(getExposed(screen!.container, 'Mark as read'));
    await settle();
    expect(port.channelMarkRead).toHaveBeenCalledWith('b', { explicit: true });
  });

  it('brings committee member conversations up to date while the channels have failed', async () => {
    port.channelStatus = 'error';
    await open([conversation('one', '2026-12-09T15:00:00Z', 1)]);
    expect(text()).toContain('Newest in one');
    port.app = { ...port.app, dashboard: { ...(port.app.dashboard as object), conversations: [
      { ...conversation('one', '2026-12-09T15:00:00Z', 1), latestMessage: '', latestMessageRemoved: true },
    ] } };
    await screen!.rerender(h(CatchUpRoute));
    await settle();
    expect(text()).not.toContain('Newest in one');
  });

  // #13728 second reader: a failed recount reads older unread posts as none; the card stays and the screen says so.
  it('keeps a channel card when the older unread recount fails, and says the count is incomplete', async () => {
    await open([], [channel('quiet', '2026-12-09T15:00:00Z', 2, 'space-1')]);
    expect(text()).toContain('Space space-1');
    port.channels = [channel('quiet', '2026-12-09T15:00:00Z', 0, 'space-1')];
    port.hydration = 'failed';
    await storeChanged();
    await settle();
    expect(text()).toContain('Space space-1');
    expect(text()).not.toContain('All caught up');
    expect(text()).toContain('Older unread channel posts could not be counted');
  });

  // #13728 third final: a good reading of the channels decides which spaces
  // show, whatever the older unread recount does.
  it.each<'failed' | 'pending'>(['failed', 'pending'])('drops a channel card whose space a good reading no longer lists while the recount is %s', async (hydration) => {
    await open([], [channel('news', '2026-12-09T15:00:00Z', 2, 'space-1'), channel('other', '2026-12-09T14:00:00Z', 1, 'space-2')]);
    expect(text()).toContain('Space space-1');
    expect(text()).toContain('2 left');
    // Space 1 is withdrawn; the refresh that drops it recounts and fails (or is still counting).
    port.channels = [channel('other', '2026-12-09T16:00:00Z', 0, 'space-2')];
    port.hydration = hydration;
    await storeChanged();
    await settle();
    expect(text()).not.toContain('Space space-1');
    expect(text()).not.toContain('Post in news');
    expect(text()).toContain('Space space-2');
    expect(text()).toContain('1 left');
    // The kept card keeps its count, since the recount read it as none.
    expect(text()).toContain('1 unread');
  });

  it('marks a kept channel card read through an explicit write after a failed recount', async () => {
    await open([], [channel('quiet', '2026-12-09T15:00:00Z', 2, 'space-1')]);
    port.channels = [channel('quiet', '2026-12-09T15:00:00Z', 0, 'space-1')];
    port.hydration = 'failed';
    await storeChanged();
    await settle();
    expect(getExposed(screen!.container, 'Mark as read').getAttribute('aria-disabled')).not.toBe('true');
    await press(getExposed(screen!.container, 'Mark as read'));
    await settle();
    expect(port.channelMarkRead).toHaveBeenCalledWith('quiet', { explicit: true });
    // The recount failed, so the read was not complete.
    expect(text()).toContain('Some conversations couldn’t load');
    expect(text()).not.toContain('All caught up');
  });

  // #13728: a pending card's content is hidden too once the read is refused.
  it('hides a channel card whose Mark as read is still on its way once the read is refused', async () => {
    let answer: (value: boolean) => void = () => undefined;
    port.channelMarkRead.mockImplementation(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    await open([], [channel('news', '2026-12-09T15:00:00Z', 2, 'space-1')]);
    await press(getExposed(screen!.container, 'Mark as read'));
    port.readRefused = true;
    port.channels = [];
    await storeChanged();
    await settle();
    expect(text()).not.toContain('Space space-1');
    expect(text()).not.toContain('Post in news');
    expect(text()).toContain('Channel not shown');
    await act(async () => { answer(false); });
    await settle();
  });

  it('moves on only on the store\'s explicit done', async () => {
    // A store answer that is not an explicit done (the older store's undefined).
    const noAnswer: unknown = undefined;
    port.channelMarkRead.mockResolvedValue(noAnswer as boolean);
    await open([], [channel('news', '2026-12-09T15:00:00Z', 2, 'space-1')]);
    await press(getExposed(screen!.container, 'Mark as read'));
    await settle();
    expect(text()).toContain('This conversation could not be marked as read');
    expect(text()).toContain('1 left');
  });

  it('holds a channel card\'s Mark as read while the older unread posts are recounted', async () => {
    await open([], [channel('news', '2026-12-09T15:00:00Z', 2, 'space-1')]);
    port.hydration = 'pending';
    await storeChanged();
    await settle();
    expect(getExposed(screen!.container, 'Mark as read').getAttribute('aria-disabled')).toBe('true');
    await press(getExposed(screen!.container, 'Mark as read'));
    expect(port.channelMarkRead).not.toHaveBeenCalled();
  });

  it('shows kept channel cards without content after a session check until the channels load again', async () => {
    await open([], [channel('news', '2026-12-09T15:00:00Z', 2, 'space-1')]);
    port.app = { ...port.app, mode: 'booting' };
    await screen!.rerender(h(CatchUpRoute));
    port.app = { ...port.app, mode: 'authenticated' };
    await screen!.rerender(h(CatchUpRoute));
    await settle();
    expect(text()).toContain('Channel not shown');
    expect(text()).not.toContain('Post in news');
    await storeChanged();
    await settle();
    expect(text()).toContain('Post in news');
  });

  it('hides channel cards once the server refuses the channel read, as the channel screen does', async () => {
    await open([conversation('one', '2026-12-08T15:00:00Z', 1)], [channel('news', '2026-12-09T15:00:00Z', 2, 'space-1')]);
    expect(text()).toContain('Space space-1');
    port.readRefused = true;
    await storeChanged();
    await settle();
    expect(text()).not.toContain('Space space-1');
    expect(text()).not.toContain('Post in news');
    expect(text()).toContain('Committee one');
  });

  // #13728: order and decisions stay fixed; content and access do not.
  it('shows a card as its conversation is now, and drops one that is gone', async () => {
    await open([conversation('newer', '2026-12-09T15:00:00Z', 1), conversation('older', '2026-12-08T15:00:00Z', 1)]);
    expect(text()).toContain('Newest in newer');
    // A refresh publishes a new dashboard: the newest message was removed, the older conversation is gone.
    port.app = { ...port.app, dashboard: { ...(port.app.dashboard as object), conversations: [
      { ...conversation('newer', '2026-12-09T15:00:00Z', 1), latestMessage: '', latestMessageRemoved: true },
    ] } };
    await screen!.rerender(h(CatchUpRoute));
    await settle();
    expect(text()).not.toContain('Newest in newer');
    expect(text()).toContain('1 left');
    await keepUnreadPress();
    await settle();
    expect(text()).toContain('All caught up');
  });

  it('waits for the older unread posts before dealing the cards', async () => {
    port.hydration = 'pending';
    await open([], [channel('news', '2026-12-09T15:00:00Z', 1, 'space-1')]);
    expect(text()).not.toContain('left');
    port.hydration = 'complete';
    await storeChanged();
    await settle();
    expect(text()).toContain('1 left');
  });

  it('keeps its progress through a foreground check of the same session', async () => {
    await open([conversation('one', '2026-12-09T15:00:00Z', 1), conversation('two', '2026-12-08T15:00:00Z', 1)]);
    await keepUnreadPress();
    expect(text()).toContain('1 left');
    port.app = { ...port.app, mode: 'booting' };
    await screen!.rerender(h(CatchUpRoute));
    port.app = { ...port.app, mode: 'authenticated' };
    await screen!.rerender(h(CatchUpRoute));
    await settle();
    expect(text()).toContain('1 left');
  });
});

it('removes a read private chat while the committee member count is loading', async () => {
  const peer = { id: 'private', peerName: 'Rosa', peerInitials: 'R', unreadCount: 3, messages: [], updatedAt: '2026-12-10T15:00:00Z' };
  port.peers = [peer];
  port.app.unreadDirect = { status: 'ready', rows: [], total: 0, complete: true };
  await open([], [channel('available', '2026-12-07T15:00:00Z', 1)]);
  expect(text()).toContain('Rosa');
  port.app.unreadDirect = { status: 'loading', rows: [], total: 0, complete: true };
  port.peers = [{ ...peer, unreadCount: 0 }];
  await screen!.rerender(h(CatchUpRoute));
  await settle();
  expect(text()).not.toContain('Rosa');
  expect(text()).toContain('Post in available');
});

it('does not restore a revoked channel when the private list recovers', async () => {
  await open([], [channel('revoked', '2026-12-09T15:00:00Z', 1, 'withdrawn')]);
  expect(text()).toContain('Post in revoked');
  port.peerFailed = true;
  port.channels = [];
  await storeChanged();
  expect(text()).toContain('Private chats could not load');
  port.channelStatus = 'loading';
  port.peerFailed = false;
  await storeChanged();
  await settle();
  expect(text()).not.toContain('Post in revoked');
  expect(text()).toContain('All caught up');
});

it.each(['member', 'steward', 'coordinator', 'advisor', 'admin', 'vp'])('keeps private chats separate under the %s hat', async (role) => {
  port.app.chosenStaffRole = role === 'member' ? null : role;
  port.peers = [{ id: 'same', peerName: 'Rosa', peerInitials: 'R', updatedAt: '2026-12-10T16:00:00Z', unreadCount: 137, messages: [] }];
  await open([conversation('same', '2026-12-08T15:00:00Z', 3)]);
  expect(text()).toContain('137 unread messages');
  expect(text()).toContain('2 left');
  port.markPeer.mockRejectedValueOnce(new Error('refused'));
  await press(getExposed(screen!.container, 'Mark as read'));
  await settle();
  expect(text()).toContain('Rosa');
  expect(text()).toContain('could not be marked');
  await press(getExposed(screen!.container, 'Mark as read'));
  await settle();
  expect(port.markPeer).toHaveBeenCalledWith(session, 'same');
  expect(port.markConversationRead).not.toHaveBeenCalled();
  expect(text()).toContain('Committee same');
  expect(text()).toContain('1 left');
});

// #14294: exercise the real mounted route across provider publications. These
// are native stand-ins, not a mounted AppProvider, navigator or device proof.
describe.each<'ios' | 'android'>(['ios', 'android'])('confirmed Catch up placement on %s', (platform) => {
  describe.each<'en' | 'es'>(['en', 'es'])('in %s', (language) => {
    const copy = CATCH_UP_COPY[language];
    const row = () => conversation('same-id', '2026-12-10T15:00:00Z', 1);
    const confirmRead = vi.fn();
    const retryDirect = vi.fn<() => void>();
    const placement = (chapterID: string | null, organizationID: string | null = 'org-a', userID = 'member-a') => {
      Object.assign(port.app, { mode: 'authenticated', session: { user: { id: userID } }, organizationID,
        confirmedMembershipScope: [{ chapterID, organizationID }],
        dashboard: { member: { id: userID, chapterID, language }, conversations: [] } });
    };
    const direct = (status: 'loading' | 'ready', rows: unknown[] = []) => {
      port.app.unreadDirect = { status, rows, total: rows.length, complete: true, confirmRead, retry: retryDirect };
    };
    const repaint = async () => { await screen!.rerender(h(CatchUpRoute)); await settle(); };
    beforeEach(() => {
      setPlatform(platform); port.app.memberLanguage = language; placement('chapter-a'); confirmRead.mockReset(); retryDirect.mockReset();
    });

    const beginRefresh = () => Object.assign(port.app, { refreshing: true, error: null,
      resumeDraftReads: { dashboard: false, memberships: false, staff: false } });

    it('keeps the same card and focused action through ordinary and failed provider refreshes', async () => {
      direct('ready', [row()]); await open([]);
      // The native stand-in uses a div; opt it into DOM focus to check node
      // continuity only, not VoiceOver/TalkBack focus or spoken output.
      const action = getExposed(screen!.container, copy.keepUnread); action.tabIndex = -1; action.focus();
      expect(document.activeElement).toBe(action);
      beginRefresh(); await repaint();
      expect(text()).toContain('Newest in same-id'); expect(action.isConnected).toBe(true);
      expect(document.activeElement).toBe(action);
      Object.assign(port.app, { refreshing: false, error: 'workspace read failed' }); await repaint();
      expect(text()).toContain('Newest in same-id'); expect(document.activeElement).toBe(action);
      // Staff unavailable is also a completed refresh result, not a new role.
      port.app.error = null; port.app.resumeDraftReads = { dashboard: true, memberships: true, staff: false };
      await repaint(); expect(text()).toContain('Newest in same-id');
      await press(action); expect(text()).toContain(copy.doneTitle);
    });

    it('keeps the next card mounted when Mark as read starts the real provider refresh flags', async () => {
      port.app.refresh = vi.fn(async () => { beginRefresh(); });
      direct('ready', [row(), conversation('next', '2026-12-09T15:00:00Z', 1)]); await open([]);
      const action = getExposed(screen!.container, copy.markRead); action.tabIndex = -1; action.focus();
      expect(document.activeElement).toBe(action);
      await press(action); await repaint();
      expect(confirmRead).toHaveBeenCalledOnce(); expect(port.app.refresh).toHaveBeenCalledOnce();
      expect(text()).toContain('Newest in next'); expect(action.isConnected).toBe(true);
      expect(document.activeElement).toBe(action);
    });

    it.each<'peer' | 'direct'>(['peer', 'direct'])('keeps the %s Retry visible after provider refresh fails', async (reader) => {
      direct('ready', [row()]); await open([]); beginRefresh();
      Object.assign(port.app, { refreshing: false, error: 'workspace read failed' });
      if (reader === 'peer') port.peerFailed = true;
      else port.app.unreadDirect = { status: 'failed', rows: [], complete: true, total: 0, retry: retryDirect };
      await repaint(); expect(text()).toContain(reader === 'peer' ? copy.peerFailure : copy.loadFailed);
      expect(text()).not.toContain('Newest in same-id');
      await press(getExposed(screen!.container, reader === 'peer' ? copy.retryPeers : copy.retry));
      expect(reader === 'peer' ? port.reloadPeers : retryDirect).toHaveBeenCalledOnce();
    });

    it('keeps a held same-placement stack during slow and failed membership rereads', async () => {
      direct('ready', [row()]); await open([]);
      port.app.resumeDraftReads = { dashboard: true, memberships: false, staff: true };
      await repaint(); expect(text()).toContain('Newest in same-id');
      // The standalone rail failure leaves the same confirmed selection and flag.
      await repaint(); expect(text()).toContain('Newest in same-id');
      port.app.confirmedMembershipScope = []; await repaint();
      expect(text()).not.toContain('Newest in same-id'); expect(text()).not.toContain(copy.doneTitle);
    });

    it('shows failed-read Retry for an unknown null placement, without dealing or revealing content', async () => {
      placement(null); port.app.confirmedMembershipScope = null; beginRefresh(); await open([row()]);
      expect(text()).not.toContain(copy.doneTitle); expect(text()).not.toContain('Newest in same-id');
      expect(screen!.container.querySelector('[role="button"]')).toBeNull();
      Object.assign(port.app, { refreshing: false, error: 'membership read failed' }); await repaint();
      expect(text()).toContain(copy.loadFailed); expect(text()).not.toContain('Newest in same-id');
      await press(getExposed(screen!.container, copy.retry)); expect(port.app.refresh).toHaveBeenCalledOnce();
      // Independent failed reader states also stay actionable without a placement.
      port.peerFailed = true; await repaint(); expect(text()).toContain(copy.peerFailure);
      await press(getExposed(screen!.container, copy.retryPeers)); expect(port.reloadPeers).toHaveBeenCalledOnce();
      port.peerFailed = false; port.app.unreadDirect = { status: 'failed', rows: [], total: 0, complete: true, retry: retryDirect };
      await repaint(); await press(getExposed(screen!.container, copy.retry)); expect(retryDirect).toHaveBeenCalledOnce();
    });

    it('waits to adopt a changed role, while retaining decisions if the unresolved role returns', async () => {
      port.app.chosenStaffRole = 'steward'; direct('ready', [row()]); await open([]);
      await press(getExposed(screen!.container, copy.keepUnread)); const ending = text();
      beginRefresh(); port.app.chosenStaffRole = null; await repaint();
      expect(text()).not.toContain(copy.doneTitle); expect(text()).not.toContain('Newest in same-id');
      Object.assign(port.app, { refreshing: false, resumeDraftReads: { dashboard: true, memberships: true, staff: false } });
      await repaint(); expect(text()).toContain(copy.loadFailed);
      port.app.chosenStaffRole = 'steward'; port.app.resumeDraftReads = { dashboard: true, memberships: true, staff: true };
      await repaint(); expect(text()).toBe(ending);
      beginRefresh(); port.app.chosenStaffRole = 'admin'; await repaint();
      expect(text()).not.toContain('Newest in same-id');
      port.app.resumeDraftReads = { dashboard: true, memberships: true, staff: true };
      await repaint(); expect(text()).toContain('Newest in same-id'); expect(text()).not.toContain(copy.doneTitle);
    });

    it.each<'resolve' | 'reject'>(['resolve', 'reject'])('keeps an in-flight mark when same-placement refresh flags are false and it %ss', async (outcome) => {
      let resolve!: () => void; let reject!: (error: Error) => void;
      port.markConversationRead.mockImplementationOnce(() => new Promise<void>((done, fail) => { resolve = done; reject = fail; }));
      direct('ready', [row(), conversation('next', '2026-12-09T15:00:00Z', 1)]); await open([]);
      await press(getExposed(screen!.container, copy.markRead)); beginRefresh(); await repaint();
      expect(text()).toContain(copy.marking); expect(text()).toContain('Newest in same-id');
      await act(async () => { if (outcome === 'resolve') resolve(); else reject(new Error('mark failed')); });
      await repaint();
      if (outcome === 'resolve') { expect(confirmRead).toHaveBeenCalledOnce(); expect(text()).toContain('Newest in next'); }
      else { expect(confirmRead).not.toHaveBeenCalled(); expect(text()).toContain(copy.failed); expect(text()).toContain('Newest in same-id'); }
    });

    it.each<'shared' | 'store'>(['shared', 'store'])('preserves the %s demo worker identity and current card through refresh', async (kind) => {
      const member = shownDemoMember(true, { id: 'member-a', chapterID: 'chapter-a', language: language === 'en' ? 'es' : 'en' }, () => language);
      expect(member.id).toBe('member-a');
      port.app.dashboard = { member, conversations: [] };
      port.app.storeDemo = kind === 'store'; port.app.sharedDemoVisit = kind === 'shared' ? {} : null;
      await open([row()]); expect(text()).toContain('Newest in same-id');
      beginRefresh(); await repaint(); expect(text()).toContain('Newest in same-id');
      port.app.dashboard = { member: { ...member, id: 'different' }, conversations: [row()] };
      await repaint(); expect(text()).not.toContain('Newest in same-id');
    });

    it.each<string | null>([null, 'chapter-b'])('waits for role and current readers before first dealing placement %s', async (next) => {
      placement(next === null ? 'chapter-a' : null); await open([]);
      // The rail publishes confirmed placement before a matching dashboard;
      // null-to-B currently does not itself reload that dashboard (provider gap).
      port.app.confirmedMembershipScope = [{ chapterID: next, organizationID: 'org-a' }];
      port.app.resumeDraftReads = { dashboard: false, memberships: true, staff: false };
      await repaint(); expect(text()).not.toContain(copy.doneTitle); expect(text()).not.toContain('Newest in same-id');
      beginRefresh(); placement(next); direct('ready', [row()]); await repaint();
      expect(text()).not.toContain('Newest in same-id'); expect(text()).not.toContain(copy.doneTitle);
      Object.assign(port.app, { refreshing: false, resumeDraftReads: { dashboard: true, memberships: true, staff: false } });
      await repaint(); expect(text()).toContain(copy.loadFailed);
      port.app.resumeDraftReads = { dashboard: true, memberships: true, staff: true }; port.peerPending = true;
      await repaint(); expect(text()).not.toContain('Newest in same-id');
      port.peerPending = false; await repaint(); expect(text()).toContain('Newest in same-id');
    });

    it('retires completion both ways, including returning to the remembered campaign, after fresh reads', async () => {
      await open([]); expect(text()).toContain(copy.doneTitle);
      for (const chapter of [null, 'chapter-a', null, 'chapter-b']) {
        // A selected membership can publish before its matching dashboard.
        port.app.confirmedMembershipScope = [{ chapterID: chapter, organizationID: 'org-a' }];
        await repaint(); expect(text()).not.toContain(copy.doneTitle);
        port.app.dashboard = null; await repaint();
        placement(chapter); port.peerPending = true; direct('loading'); port.hydration = 'pending';
        await repaint(); expect(text()).not.toContain(copy.doneTitle);
        port.peerPending = false; await repaint(); expect(text()).not.toContain(copy.doneTitle);
        direct('ready', [row()]); await repaint(); expect(text()).not.toContain('Newest in same-id');
        port.hydration = 'complete'; await storeChanged(); await settle();
        expect(text()).toContain('Newest in same-id'); expect(text()).not.toContain(copy.doneTitle);
        await press(getExposed(screen!.container, copy.keepUnread)); expect(text()).toContain(copy.doneTitle);
      }
    });

    it('preserves Keep unread through an unresolved same-scope check and never appends on refresh', async () => {
      direct('ready', [row()]); await open([]);
      await press(getExposed(screen!.container, copy.keepUnread));
      const ending = text();
      Object.assign(port.app, { mode: 'booting', dashboard: null, organizationID: null, confirmedMembershipScope: null });
      await repaint(); expect(text()).not.toContain(copy.doneTitle);
      // Authentication returning alone is not a confirmed chapterless placement.
      port.app.mode = 'authenticated'; await repaint(); expect(text()).not.toContain(copy.doneTitle);
      placement('chapter-a'); direct('ready', [row(), conversation('arriving', '2026-12-11T15:00:00Z', 1)]);
      await repaint(); expect(text()).toBe(ending);
      expect(text()).not.toContain('Newest in arriving');
    });

    it('does not certify an unconfirmed or mismatched null placement', async () => {
      placement(null); port.app.confirmedMembershipScope = null; await open([]);
      expect(text()).not.toContain(copy.doneTitle);
      port.app.confirmedMembershipScope = [{ chapterID: null, organizationID: 'other' }];
      await repaint(); expect(text()).not.toContain(copy.doneTitle);
      port.app.confirmedMembershipScope = [{ chapterID: null, organizationID: 'org-a' }, { chapterID: 'other', organizationID: 'other' }];
      await repaint(); expect(text()).not.toContain(copy.doneTitle);
      placement(null); await repaint(); expect(text()).toContain(copy.doneTitle);
    });

    it.each<'user' | 'organization' | 'role'>(['user', 'organization', 'role'])('redeals after a confirmed %s replacement', async (change) => {
      await open([]); expect(text()).toContain(copy.doneTitle);
      placement('chapter-a', change === 'organization' ? 'org-b' : 'org-a', change === 'user' ? 'member-b' : 'member-a');
      if (change === 'role') port.app.chosenStaffRole = 'steward';
      direct('ready', [row()]); await repaint();
      expect(text()).toContain('Newest in same-id'); expect(text()).not.toContain(copy.doneTitle);
    });

    it.each<'resolve' | 'reject'>(['resolve', 'reject'])('ignores a retired mark that later %ss while a replacement mark is pending', async (outcome) => {
      let oldResolve!: () => void; let oldReject!: (error: Error) => void; let newResolve!: () => void;
      port.markConversationRead.mockImplementationOnce(() => new Promise<void>((resolve, reject) => { oldResolve = resolve; oldReject = reject; }))
        .mockImplementationOnce(() => new Promise<void>((resolve) => { newResolve = resolve; }));
      direct('ready', [row()]); await open([]);
      await press(getExposed(screen!.container, copy.markRead));
      placement(null); direct('ready', [row()]); await repaint();
      expect(text()).toContain('Newest in same-id');
      await press(getExposed(screen!.container, copy.markRead));
      await act(async () => { if (outcome === 'resolve') oldResolve(); else oldReject(new Error('old mark failed')); });
      expect(confirmRead).not.toHaveBeenCalled(); expect(port.app.refresh).not.toHaveBeenCalled();
      expect(text()).not.toContain(copy.doneTitle); expect(text()).not.toContain(copy.failed);
      await act(async () => { newResolve(); }); await settle();
      expect(confirmRead).toHaveBeenCalledOnce(); expect(text()).toContain(copy.doneTitle);
    });

    const recoveringRoute = () => h(AppCoverContext.Provider, { value: port.locked ? 'covered' : 'none' },
      h(NoticeAnnouncementsDeferred.Provider, { value: port.covered }, h(CatchUpRoute)));
    const recover = async () => { await screen!.rerender(recoveringRoute()); await frame(); };
    const finishWhileBooting = async (rows: unknown[]) => {
      let resolve!: () => void;
      port.markConversationRead.mockImplementationOnce(() => new Promise<void>((done) => { resolve = done; }));
      direct('ready', rows);
      screen = await render(recoveringRoute());
      await press(getExposed(screen!.container, copy.markRead));
      // The provider raises the privacy cover before it checks the sign-in again.
      port.locked = true;
      Object.assign(port.app, { mode: 'booting', dashboard: null, organizationID: null, confirmedMembershipScope: null });
      await recover();
      directSpeech.mockClear(); queuedSpeech.mockClear();
      await act(async () => { resolve(); }); await frame();
      expect(confirmRead).toHaveBeenCalledOnce();
      expect(focus).not.toHaveBeenCalled();
      expect(text()).not.toContain(copy.doneTitle);
      expect(text()).not.toContain('Newest in');
      expect(directSpeech).not.toHaveBeenCalled();
      expect(queuedSpeech).not.toHaveBeenCalled();
    };

    it.each(['ending', 'next card'])('hands off once to the %s after a mark succeeds during same-placement revalidation', async destination => {
      const rows = [row()];
      if (destination === 'next card') rows.push(conversation('next', '2026-12-09T15:00:00Z', 1));
      await finishWhileBooting(rows);
      placement('chapter-a'); direct('ready', rows); await recover();
      expect(focus).not.toHaveBeenCalled();
      port.locked = false; await recover();
      expect(text()).not.toContain('Newest in same-id');
      expect(directSpeech).not.toHaveBeenCalled();
      expect(queuedSpeech).not.toHaveBeenCalled();
      const target = destination === 'ending' ? `${copy.doneTitle}. ${copy.doneBody(1, 0)}` : /Newest in next/;
      expect(focus).toHaveBeenCalledExactlyOnceWith(getExposed(screen!.container, target), 'focus');
      port.app.mode = 'booting'; port.locked = true; await recover();
      placement('chapter-a'); port.locked = false; await recover();
      expect(focus).toHaveBeenCalledOnce();
    });

    // Without the focus the ending must speak for itself, once.
    it.each(['blur', 'role cover'])('announces the ending as usual when its handoff was given up on %s', async cause => {
      await finishWhileBooting([row()]);
      port.focused = cause !== 'blur';
      port.covered = cause === 'role cover';
      placement('chapter-a'); direct('ready', [row()]); await recover();
      port.focused = true; port.covered = false; port.locked = false; await recover();
      expect(focus).not.toHaveBeenCalled();
      const said = () => spoken().filter((words) => words.includes(copy.doneTitle));
      expect(said()).toHaveLength(1);
      await recover();
      expect(said()).toHaveLength(1);
    });

    it('announces an ending whose words change after the focus read it', async () => {
      port.markConversationRead.mockResolvedValue(undefined);
      direct('ready', [row()]);
      screen = await render(recoveringRoute());
      await press(getExposed(screen!.container, copy.markRead)); await settle(); await frame();
      expect(focus).toHaveBeenCalledExactlyOnceWith(getExposed(screen!.container, `${copy.doneTitle}. ${copy.doneBody(1, 0)}`), 'focus');
      directSpeech.mockClear(); queuedSpeech.mockClear();
      port.readRefused = true; await storeChanged(); await frame();
      expect(text()).toContain(copy.incompleteTitle);
      expect(spoken().filter((words) => words.includes(copy.incompleteTitle))).toHaveLength(1);
      expect(spoken().join(' ')).not.toContain(copy.doneTitle);
      expect(focus).toHaveBeenCalledOnce();
    });

    it.each(['blur', 'role cover', 'placement', 'card removal'])('discards an undelivered handoff on %s', async cause => {
      const rows = [row(), conversation('next', '2026-12-09T15:00:00Z', 1)];
      if (cause === 'card removal') rows.push(conversation('later', '2026-12-08T15:00:00Z', 1));
      await finishWhileBooting(rows);
      port.focused = cause !== 'blur';
      port.covered = cause === 'role cover';
      await recover();
      placement(cause === 'placement' ? 'chapter-b' : 'chapter-a');
      direct('ready', rows.slice(-1)); await recover();
      port.focused = true; port.covered = false; port.locked = false;
      await recover();
      expect(text()).toContain(cause === 'card removal' ? 'Newest in later' : 'Newest in next');
      expect(focus).not.toHaveBeenCalled();
      expect(directSpeech.mock.calls.flat().join(' ')).not.toContain('Newest in');
      expect(queuedSpeech.mock.calls.flat().join(' ')).not.toContain('Newest in');
    });

    it.each<'peer' | 'channel'>(['peer', 'channel'])('retires a pending %s mark as soon as a new placement is confirmed', async (kind) => {
      let finish!: () => void;
      if (kind === 'peer') {
        port.peers = [{ id: 'same-id', peerName: 'Peer card', unreadCount: 1, messages: [], updatedAt: '2026-12-10T15:00:00Z' }];
        port.markPeer.mockImplementationOnce(() => new Promise<number>((resolve) => { finish = () => resolve(1); }));
      } else {
        port.channelMarkRead.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finish = () => resolve(true); }));
      }
      await open([], kind === 'channel' ? [channel('same-id', '2026-12-10T15:00:00Z', 1)] : []);
      await press(getExposed(screen!.container, copy.markRead));
      // New membership, but the old dashboard is still present: never deal it.
      port.app.confirmedMembershipScope = [{ chapterID: null, organizationID: 'org-a' }];
      await repaint(); expect(text()).not.toContain(kind === 'peer' ? 'Peer card' : 'Post in same-id');
      await act(async () => { finish(); });
      expect(port.app.refresh).not.toHaveBeenCalled(); expect(text()).not.toContain(copy.doneTitle);
      placement(null); await repaint();
      expect(text()).toContain(kind === 'peer' ? 'Peer card' : 'Post in same-id');
      await press(getExposed(screen!.container, copy.keepUnread)); expect(text()).toContain(copy.doneTitle);
    });

    it('accepts the matching selected placement when the provider has several selected memberships', async () => {
      port.app.confirmedMembershipScope = [
        { chapterID: 'other', organizationID: 'other-org' }, { chapterID: 'chapter-a', organizationID: 'org-a' },
      ];
      await open([row()]); expect(text()).toContain('Newest in same-id');
    });

    it('deals a confirmed legacy campaign without an organization and preserves its same-scope decision', async () => {
      placement('legacy-a', null); direct('ready', [row()]); await open([]);
      expect(text()).toContain('Newest in same-id');
      await press(getExposed(screen!.container, copy.keepUnread)); expect(text()).toContain(copy.doneTitle);
      beginRefresh(); await repaint(); expect(text()).toContain(copy.doneTitle);
      port.app.resumeDraftReads = { dashboard: true, memberships: true, staff: true }; port.app.refreshing = false;
      direct('ready', [row(), conversation('arriving', '2026-12-11T15:00:00Z', 1)]); await repaint();
      expect(text()).toContain(copy.doneTitle); expect(text()).not.toContain('Newest in arriving');
    });

    it('does not first deal a legacy campaign from a partial membership answer', async () => {
      placement('legacy-a', null); port.app.resumeDraftReads = { dashboard: true, memberships: false, staff: true };
      direct('ready', [row()]); await open([]);
      expect(text()).not.toContain('Newest in same-id'); expect(text()).not.toContain(copy.doneTitle);
      expect(text()).toContain(copy.loadFailed);
      await press(getExposed(screen!.container, copy.retry)); expect(port.app.refresh).toHaveBeenCalledWith('user-refresh');
      expect(port.markConversationRead).not.toHaveBeenCalled(); expect(port.markPeer).not.toHaveBeenCalled();
      port.app.resumeDraftReads = { dashboard: true, memberships: true, staff: true }; await repaint();
      expect(text()).toContain('Newest in same-id');
    });

    it.each(['unknown', 'unreadable'])('offers only read-only Retry when unconfirmed legacy membership loses its %s selection', async (kind) => {
      placement('legacy-a', null); port.app.confirmedMembershipScope = kind === 'unknown' ? null : [];
      port.app.resumeDraftReads = { dashboard: true, memberships: false, staff: true };
      direct('ready', [row()]); await open([]);
      expect(text()).toContain(copy.loadFailed); expect(text()).not.toContain('Newest in same-id'); expect(text()).not.toContain(copy.doneTitle);
      await press(getExposed(screen!.container, copy.retry)); expect(port.app.refresh).toHaveBeenCalledWith('user-refresh');
      expect(port.markConversationRead).not.toHaveBeenCalled(); expect(port.markPeer).not.toHaveBeenCalled();
      await repaint(); expect(text()).not.toContain('Newest in same-id'); expect(text()).not.toContain(copy.doneTitle);
    });

    it.each(['active refresh', 'dashboard pending', 'staff pending', 'read facts unknown'])(
      'does not call an unconfirmed legacy first deal failed while %s', async (kind) => {
        placement('legacy-a', null); port.app.resumeDraftReads = { dashboard: true, memberships: false, staff: true };
        if (kind === 'active refresh') port.app.refreshing = true;
        if (kind === 'dashboard pending') port.app.resumeDraftReads = { dashboard: false, memberships: false, staff: true };
        if (kind === 'staff pending') port.app.resumeDraftReads = { dashboard: true, memberships: false, staff: false };
        if (kind === 'read facts unknown') port.app.resumeDraftReads = undefined;
        direct('ready', [row()]); await open([]);
        expect(text()).not.toContain(copy.loadFailed); expect(text()).not.toContain('Newest in same-id'); expect(text()).not.toContain(copy.doneTitle);
        expect(port.app.refresh).not.toHaveBeenCalled(); expect(port.markConversationRead).not.toHaveBeenCalled();
      },
    );

    it('keeps the held legacy decision through an unconfirmed read but conceals it if that selection is lost', async () => {
      placement('legacy-a', null); direct('ready', [row()]); await open([]);
      await press(getExposed(screen!.container, copy.keepUnread)); expect(text()).toContain(copy.doneTitle);
      port.app.resumeDraftReads = { dashboard: true, memberships: false, staff: true }; await repaint();
      expect(text()).toContain(copy.doneTitle); expect(text()).not.toContain(copy.loadFailed);
      port.app.confirmedMembershipScope = []; await repaint();
      expect(text()).toContain(copy.loadFailed); expect(text()).not.toContain(copy.doneTitle); expect(text()).not.toContain('Newest in same-id');
      expect(port.markConversationRead).not.toHaveBeenCalled();
    });

    it('resets between confirmed legacy chapters and on return without reusing a completed stack', async () => {
      placement('legacy-a', null); await open([]); expect(text()).toContain(copy.doneTitle);
      for (const chapter of ['legacy-b', 'legacy-a']) {
        placement(chapter, null); direct('loading'); await repaint(); expect(text()).not.toContain(copy.doneTitle);
        direct('ready', [row()]); await repaint(); expect(text()).toContain('Newest in same-id');
        await press(getExposed(screen!.container, copy.keepUnread)); expect(text()).toContain(copy.doneTitle);
      }
    });

    it.each(['unknown', 'no campaign', 'blank campaign', 'multiple', 'other organization', 'other campaign', 'other account'])(
      'does not authorize a null-organization legacy card with %s identity', async (kind) => {
        placement('legacy-a', null);
        if (kind === 'unknown') port.app.confirmedMembershipScope = null;
        if (kind === 'no campaign') placement(null, null);
        if (kind === 'blank campaign') placement('', null);
        if (kind === 'multiple') port.app.confirmedMembershipScope = [{ chapterID: 'legacy-a', organizationID: null }, { chapterID: 'foreign', organizationID: 'org-b' }];
        if (kind === 'other organization') port.app.organizationID = 'org-b';
        if (kind === 'other campaign') port.app.dashboard = { member: { id: 'member-a', chapterID: 'other', language }, conversations: [] };
        if (kind === 'other account') port.app.session = { user: { id: 'member-b' } };
        direct('ready', [row()]); await open([]);
        expect(text()).not.toContain('Newest in same-id'); expect(text()).not.toContain(copy.doneTitle);
        expect(port.markConversationRead).not.toHaveBeenCalled(); expect(port.markPeer).not.toHaveBeenCalled();
      },
    );

    it('offers only the existing Retry for a settled empty selection and waits while its dashboard is pending', async () => {
      direct('ready', [row()]); port.app.confirmedMembershipScope = [];
      port.app.resumeDraftReads = { dashboard: false, memberships: false, staff: true }; await open([]);
      expect(text()).not.toContain(copy.loadFailed); expect(text()).not.toContain(copy.doneTitle);
      expect(text()).not.toContain('Newest in same-id');
      port.app.resumeDraftReads = { dashboard: true, memberships: true, staff: true }; await repaint();
      expect(text()).toContain(copy.loadFailed); expect(text()).not.toContain('Newest in same-id');
      await press(getExposed(screen!.container, copy.retry)); expect(port.app.refresh).toHaveBeenCalledWith('user-refresh');
      expect(port.markConversationRead).not.toHaveBeenCalled(); expect(port.markPeer).not.toHaveBeenCalled();
    });

    it.each([false, true])('conceals the held card or completion on a settled empty selection (kept=%s)', async (kept) => {
      direct('ready', [row()]); await open([]);
      if (kept) await press(getExposed(screen!.container, copy.keepUnread));
      port.app.confirmedMembershipScope = []; await repaint();
      expect(text()).toContain(copy.loadFailed); expect(text()).not.toContain(copy.doneTitle); expect(text()).not.toContain('Newest in same-id');
      await press(getExposed(screen!.container, copy.retry)); expect(port.app.refresh).toHaveBeenCalledOnce();
    });

    it('keeps the standalone first-chapter provider mismatch concealed until a full matching read arrives', async () => {
      placement(null); await open([]); expect(text()).toContain(copy.doneTitle);
      port.app.confirmedMembershipScope = [{ chapterID: 'chapter-b', organizationID: 'org-a' }];
      port.app.resumeDraftReads = { dashboard: false, memberships: true, staff: false };
      direct('ready', [row()]); await repaint();
      expect(text()).not.toContain(copy.doneTitle); expect(text()).not.toContain('Newest in same-id');
      // Known limit: the route cannot supply the new
      // dashboard. #14311 must land first; no provider fix is included here.
      await repaint(); expect(text()).not.toContain('Newest in same-id');
      placement('chapter-b'); port.app.resumeDraftReads = { dashboard: true, memberships: true, staff: true }; await repaint();
      expect(text()).toContain('Newest in same-id'); expect(text()).not.toContain(copy.doneTitle);
    });

    it('pauses the replacement on a private read failure with Retry and deals only once after recovery', async () => {
      await open([]); placement(null); direct('ready', [row()]); port.peerFailed = true;
      await repaint(); expect(text()).toContain(copy.peerFailure); expect(text()).not.toContain(copy.doneTitle);
      await press(getExposed(screen!.container, copy.retryPeers)); expect(port.reloadPeers).toHaveBeenCalledOnce();
      port.peerFailed = false; await repaint(); expect(text()).toContain('Newest in same-id');
      await press(getExposed(screen!.container, copy.keepUnread));
      direct('ready', [row()]); await repaint(); expect(text()).toContain(copy.doneTitle);
    });
  });
});
