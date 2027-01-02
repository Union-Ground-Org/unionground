// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { act, createElement as h, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import type { PeerConversation } from '../lib/peerConversations';
import { peerInboxForVisit } from '../lib/peerConversations';
import { peerConversationScope } from '../lib/peerConversationScope';
import { taskDiscussionScope } from '../lib/taskDiscussions';
import { PeerInbox, usePeerInbox } from './PeerInbox';
import { usePeerConversations } from './usePeerConversations';
import { useCatchUpTile } from './useCatchUpTile';
import { useApp } from '../state/AppProvider';
import { CATCH_UP_COPY } from '../lib/catchUp';
import { resetSettledBadgeForTests } from '../lib/tabBadgeSettled';
import palette from '../theme/palette.json';

type Membership = { chapterID: string | null; organizationID: string | null };
type Facts = {
  mode: string; session: { user: { id: string } } | null;
  dashboard: { member: { id: string; chapterID: string | null | undefined; language: string }; conversations: [] } | null;
  organizationID: string | null; confirmedMembershipScope: Membership[] | null;
  sessionRestricted: boolean; memberLanguage: 'en' | 'es';
};
const port = vi.hoisted(() => ({
  app: {} as Facts,
  load: vi.fn<() => Promise<PeerConversation[]>>(),
  notices: [] as { load: () => void; remove: ReturnType<typeof vi.fn> }[],
  changes: new Set<() => void>(),
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', async () => ({
  SafeAreaInsetsContext: (await import('react')).createContext(null),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }), initialWindowMetrics: null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({
  useRouter: () => ({ canGoBack: () => true, back: vi.fn(), replace: vi.fn(), push: vi.fn(), navigate: vi.fn(), setParams: vi.fn() }),
  useNavigation: () => ({
    setParams: vi.fn(),
    getState: () => ({ routes: [{ key: 'tabs', name: '(tabs)' }] }),
    getParent: () => ({ getState: () => ({ index: 0, routes: [{ name: '(tabs)' }] }) }),
  }),
  useRoute: () => ({ key: 'tabs' }),
  useLocalSearchParams: () => ({}), usePathname: () => '/messages', useIsFocused: () => true, Redirect: () => null,
}));
vi.mock('expo-notifications', () => ({ addNotificationReceivedListener: () => ({ remove: vi.fn() }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  ...port.app, authorizedRoles: [], organizationRoles: [], chapterRoles: [], chapterMemberships: [],
  sharedDemoVisit: null, sampleHat: null, refresh: vi.fn(), refreshing: false,
  conversationPollIntervalMs: 30_000, conversationPollConnected: true,
  captureAccountSessionGuard: () => () => true,
}) }));
vi.mock('../services/peerConversations', () => ({
  loadMyPeerConversations: port.load, markMyPeerConversationRead: vi.fn(),
  subscribePeerConversations: (callback: () => void) => { port.changes.add(callback); return () => { port.changes.delete(callback); }; },
}));
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => null, captureSessionWriter: () => ({}),
  watchMemberNotificationInserts: (_user: string, load: () => void) => {
    const notice = { load, remove: vi.fn() }; port.notices.push(notice);
    return { ...notice, setActive: vi.fn(), isCurrent: () => true };
  },
  markConversationRead: vi.fn(), markConversationUnread: vi.fn(),
  loadMobileMemberChapterStewards: async () => [],
}));
vi.mock('../data/useChannels', () => ({ useChannelStore: () => ({
  channels: () => [], status: () => 'ready', unreadHydration: () => 'complete', readRefused: () => false,
  subscribe: () => () => {}, getVersion: () => 0, loadFault: () => null,
}) }));
vi.mock('../data/channelControls', () => ({ useChannelControls: () => ({ controls: { switches: {} } }), channelControlsApi: {} }));
vi.mock('./useTaskDiscussions', () => ({ useTaskDiscussions: () => ({ items: [], failed: false }) }));
type StewardPagesModule = typeof import('./useStewardDirectPages');
vi.mock('./useStewardDirectPages', async original => ({ ...await original<StewardPagesModule>(),
  stewardDirectStaleAfterMs: () => 60000,
  useStewardDirectPages: () => ({ conversations: [], status: 'ready', notice: null }),
}));
vi.mock('./useMessagesHomeTiles', () => ({ useMessagesHomeTiles: () => [] }));
vi.mock('./useResultCountAnnouncement', () => ({ useResultCountAnnouncement: () => 'off' }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('../components/SupportLink', () => ({ SupportLink: () => null }));
vi.mock('../components/RowHighlight', () => ({ HighlightList: ({ children }: { children: ReactNode }) => children, HighlightRow: ({ children }: { children: ReactNode }) => children }));
vi.mock('../components/ui', async () => ({ ...await import('../testing/uiStandIn'),
  StateMessage: ({ title, body }: { title: string; body?: string }) => h('section', null, title, ' ', body), Avatar: () => null,
}));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h('div', null, children) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock('../services/messageWorkflowPreference', () => ({
  latestMessageLayoutRequest: () => 0, readMessageLayoutPreference: async () => 'sections', subscribeMessageLayoutPreference: () => () => {},
}));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'UTC' }) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => false, useScreenReaderKnownOff: () => true }));
type ChromeModule = typeof import('../lib/chrome');
type TabScrollModule = typeof import('../lib/tabRootScroll');
type TabActionModule = typeof import('../lib/tabBarAction');
vi.mock('../lib/chrome', async original => ({ ...await original<ChromeModule>(), useNativeTabContentInset: () => 120, useDockSuppressed: () => false, useHomeAwayFromTop: () => false }));
vi.mock('../lib/tabRootScroll', async original => ({ ...await original<TabScrollModule>(), useTabRootFolded: () => false, useTabRootPillCondensed: () => false }));
vi.mock('../lib/tabBarAction', async original => ({ ...await original<TabActionModule>(), barCarriesPageAction: () => false, useWorkStrip: () => null, useTabStrip: () => null }));
vi.mock('../components/PlusChooser', () => ({ PlusChooser: () => null }));
vi.mock('./usePlusChooser', () => ({ usePlusChooser: () => ({ choices: [], choose: () => undefined }) }));
vi.mock('expo-router/unstable-native-tabs', () => {
  type Props = { children?: ReactNode; hidden?: boolean; accessibilityLabel?: string };
  const visible = ({ children, hidden }: Props) => hidden ? null : h('span', null, children);
  const trigger = ({ children, accessibilityLabel }: Props) => h('button', { 'aria-label': accessibilityLabel }, children);
  return { NativeTabs: Object.assign(visible, { Trigger: Object.assign(trigger, { Icon: () => null, Label: visible, Badge: visible }) }) };
});

const { default: MessagesScreen } = await import('../../app/messages');
const { default: CatchUpRoute } = await import('../../app/catch-up');
const { default: TabLayout } = await import('../../app/(tabs)/_layout');

// Mount the root's actual peer-provider statements, without mounting native
// navigation/launch modules. useApp supplies synthetic, already-confirmed facts;
// the hook, scope, shared context and consuming screens execute unchanged.
const rootSource = readFileSync(resolve('app/_layout.tsx'), 'utf8');
const block = rootSource.slice(rootSource.indexOf('  const [peerReload,'), rootSource.indexOf("  // The store build's demo can always be left"));
const RootPeerProvider = runInNewContext(ts.transpile(`(function RootPeerProvider({ children }) {
  const { mode, session, sessionRestricted, dashboard, organizationID, confirmedMembershipScope, sharedDemoVisit, conversationPollIntervalMs, conversationPollConnected } = useApp();
  ${block}
  return React.createElement(PeerInbox.Provider, { value: peerInbox }, children);
})`, { target: ts.ScriptTarget.ES2022 }), {
  React: { createElement: h }, useState, useMemo, useApp, peerConversationScope, taskDiscussionScope,
  usePeerConversations, peerInboxForVisit, PeerInbox,
}) as ComponentType<{ children: ReactNode }>;

function Probe() {
  const peers = usePeerInbox();
  const tile = useCatchUpTile();
  return h('output', { 'data-peer-state': JSON.stringify({ pending: peers.pending, failed: peers.failed, ids: peers.items.map(row => row.id) }) }, String(tile?.count));
}
let screen: Rendered | null = null;
const row = (id = 'retained', unreadCount = 3): PeerConversation => ({ id, peerName: 'Fictional peer', peerInitials: 'FP',
  state: 'closed', blockable: true, updatedAt: '2026-12-01T12:00:00Z', unreadCount, messages: [] });
const state = () => JSON.parse(screen!.container.querySelector('output')!.getAttribute('data-peer-state')!) as { pending: boolean; failed: boolean; ids: string[] };
const tile = () => screen!.container.querySelector('output')!.textContent;
const settle = () => act(async () => { await Promise.resolve(); });
async function show(surface: 'messages' | 'catch-up' | 'badge' = 'messages') {
  const content = surface === 'messages' ? h(MessagesScreen) : surface === 'catch-up' ? h(CatchUpRoute) : h(TabLayout);
  const tree = h(RootPeerProvider, null, h(Probe), content);
  if (screen) await screen.rerender(tree); else screen = await render(tree);
  await settle();
}
function placement(chapterID: string | null | undefined, organizationID = 'org') {
  port.app.organizationID = organizationID;
  port.app.dashboard = { member: { id: port.app.session!.user.id, chapterID, language: port.app.memberLanguage }, conversations: [] };
  port.app.confirmedMembershipScope = chapterID === undefined ? null : [{ chapterID, organizationID }];
}
beforeEach(() => {
  port.app = { mode: 'authenticated', session: { user: { id: 'reader' } }, dashboard: null,
    organizationID: 'org', confirmedMembershipScope: null, sessionRestricted: false, memberLanguage: 'en' };
  placement(null);
  port.load.mockReset().mockResolvedValue([row()]); port.notices.length = 0; port.changes.clear();
});
afterEach(async () => { await screen?.unmount(); screen = null; resetSettledBadgeForTests(); setPlatform('ios'); });

describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['android', 'en'], ['ios', 'es'], ['android', 'es']])(
  'confirmed chapterless peer provider on %s (%s)', (os, language) => {
    beforeEach(() => { setPlatform(os); port.app.memberLanguage = language; placement(null); });

    it('feeds retained history into Messages, Catch up, its tile and the native badge, then accepts an authorized zero', async () => {
      await show();
      expect(port.load).toHaveBeenCalledTimes(1);
      expect(screen!.container.textContent).toContain('Fictional peer');
      expect(state()).toEqual({ pending: false, failed: false, ids: ['retained'] });
      expect(tile()).toBe('1');
      await show('catch-up');
      expect(screen!.container.textContent).toContain('Fictional peer');
      expect(screen!.container.textContent).not.toContain(CATCH_UP_COPY[language].doneTitle);
      await show('badge');
      const label = language === 'es' ? 'Inicio, 1 de 5' : 'Home, 1 of 5';
      expect(getExposed(screen!.container, label).textContent).toContain('1');
      port.load.mockResolvedValue([]);
      await act(async () => { port.notices.at(-1)!.load(); });
      expect(tile()).toBe('0');
      await show('catch-up');
      expect(screen!.container.textContent).toContain(CATCH_UP_COPY[language].doneTitle);
    });

    it('keeps a pending read unknown and preserves the whole-screen Retry decision on first and warm failure', async () => {
      let finish!: (rows: PeerConversation[]) => void;
      port.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
      await show('catch-up');
      expect(state().pending).toBe(true);
      expect(tile()).toBe('loading');
      expect(screen!.container.textContent).not.toContain(CATCH_UP_COPY[language].doneTitle);
      await act(async () => { finish([row()]); });
      port.load.mockRejectedValueOnce(new Error('synthetic read refusal'));
      await act(async () => { port.notices.at(-1)!.load(); });
      expect(state().failed).toBe(true);
      expect(tile()).toBe('failed');
      expect(screen!.container.textContent).toContain(CATCH_UP_COPY[language].peerFailure);
      expect(screen!.container.textContent).not.toContain('Fictional peer');
      await press(getExposed(screen!.container, CATCH_UP_COPY[language].retryPeers));
      await settle();
      expect(state().failed).toBe(false);
      expect(screen!.container.textContent).toContain('Fictional peer');
      await screen!.unmount(); screen = null;
      port.load.mockRejectedValueOnce(new Error('synthetic first refusal'));
      await show('catch-up');
      expect(state()).toEqual({ pending: false, failed: true, ids: [] });
      expect(screen!.container.textContent).toContain(CATCH_UP_COPY[language].peerFailure);
    });

    it('retires late answers and subscriptions across placement, organization, account and restriction changes', async () => {
      for (const change of [() => placement('chapter'), () => placement(null), () => placement(null, 'other'),
        () => { port.app.session = { user: { id: 'next' } }; placement(null); }, () => { port.app.sessionRestricted = true; }]) {
        let finish!: (rows: PeerConversation[]) => void;
        port.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        await show();
        const old = port.notices.at(-1)!;
        const before = port.load.mock.calls.length;
        change();
        await show();
        expect(old.remove).toHaveBeenCalledOnce();
        await act(async () => { finish([row('stale')]); old.load(); });
        expect(state().ids).not.toContain('stale');
        expect(port.load.mock.calls.length).toBe(before + (port.app.sessionRestricted ? 0 : 1));
        await screen!.unmount(); screen = null;
      }
    });

    it('never infers active membership or a same-user dashboard from null, mismatched or unresolved facts', async () => {
      for (const change of [() => { port.app.confirmedMembershipScope = null; }, () => { port.app.confirmedMembershipScope = []; },
        () => { port.app.confirmedMembershipScope = [{ chapterID: null, organizationID: 'other' }]; },
        () => { port.app.organizationID = null; }, () => { port.app.dashboard = null; },
        () => { port.app.dashboard!.member.id = 'previous'; }, () => { port.app.dashboard!.member.chapterID = undefined; },
        () => { port.app.mode = 'booting'; }, () => { port.app.session = null; }]) {
        port.app.session = { user: { id: 'reader' } }; port.app.mode = 'authenticated'; placement(null);
        change();
        await show();
        expect(state().ids).toEqual([]);
        expect(port.load).not.toHaveBeenCalled();
        expect(port.notices).toHaveLength(0);
        await screen!.unmount(); screen = null;
      }
    });

    it('conceals a settled list immediately when its membership or dashboard can no longer confirm the scope', async () => {
      for (const change of [() => { port.app.confirmedMembershipScope = []; },
        () => { port.app.confirmedMembershipScope = null; },
        () => { port.app.confirmedMembershipScope = [{ chapterID: null, organizationID: 'other' }]; },
        () => { port.app.dashboard = null; }]) {
        placement(null);
        await show();
        expect(state().ids).toEqual(['retained']);
        const old = port.notices.at(-1)!;
        const calls = port.load.mock.calls.length;
        change();
        await show();
        expect(state().ids).toEqual([]);
        expect(screen!.container.textContent).not.toContain('Fictional peer');
        expect(old.remove).toHaveBeenCalledOnce();
        await act(async () => { old.load(); });
        expect(port.load).toHaveBeenCalledTimes(calls);
        await screen!.unmount(); screen = null;
      }
    });
  },
);
