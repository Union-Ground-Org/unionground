import { createSessionBoundWriter } from '../../../../src/lib/sessionBoundWriter.js';
// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetPasswordSignIn, passwordSignIn } from '../testing/passwordSignIn';
import { aloud } from '../testing/uiStandIn';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';

// BUG-UG-NATIVE-NO-TWO-PERSON-OFFICER-CONVERSATIONS-20261118 (#9162):
// a member wrote privately to an officer on the website, and the officer on the
// phone never saw it. This opens the real phone conversation screen as each
// side, on both phones, against a fake Supabase client whose
// list_reward_peer_contact and send_reward_peer_message apply the server's
// rules (only the two participants read or write; the text is trimmed and
// limited to 4,000 characters), and checks the rows written and the messages
// shown.
type Row = Record<string, unknown>;
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  params: {} as Record<string, string>,
  client: null as unknown,
  // Who the shared client is signed in as now, and whose session each write
  // was sent with (#9203).
  signedIn: '',
  finishClosing: null as (() => void) | null,
  focused: true,
  capturedFor: [] as string[],
  // #9530: the reader's delivered group clock; the hook's own read is tested in its suite.
  zone: 'America/Los_Angeles',
  reveal: vi.fn(),
  release: vi.fn(),
  announceAndroid: vi.fn(),
  announceIos: vi.fn(),
  // Every title the pinned header was rendered with, in order, so a test can
  // see a commit that an effect corrects afterwards.
  titles: [] as Array<string | undefined>,
  // #13576: the header's More circle and the menu it opened.
  more: null as null | { reading?: true; choices: () => readonly { label: string; destructive?: boolean; run: () => void }[] },
  mores: [] as unknown[],
  menu: [] as { label: string; destructive?: boolean; run: () => void }[],
  // Ledger 1834: screen layout & scroll hooks for peer open-position tests.
  viewportHeight: 718.2,
  bottomInset: 24,
  scrollToEnd: vi.fn(),
  bringIntoView: vi.fn<(target: { atEnd?: () => boolean } | null) => void>(),
  onContentHeight: null as null | ((height: number) => void),
  onMessagesLayout: null as null | ((event: { nativeEvent: { layout: { y: number; height: number } } }) => void),
}));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  const View = (props: Record<string, unknown>) => {
    if (typeof props.onLayout === 'function') {
      port.onMessagesLayout = props.onLayout as typeof port.onMessagesLayout;
    }
    return h(native.View, props as never);
  };
  return {
    ...native,
    View,
    useWindowDimensions: () => ({ ...native.Dimensions.get(), height: port.viewportHeight }),
    AccessibilityInfo: {
      ...native.AccessibilityInfo,
      announceForAccessibility: port.announceAndroid,
      announceForAccessibilityWithOptions: port.announceIos,
    },
  };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: port.bottomInset, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', async () => ({ randomUUID: (await import('node:crypto')).randomUUID }));
vi.mock('expo-router', () => ({ useIsFocused: () => port.focused, useLocalSearchParams: () => port.params, useRouter: () => ({ push: vi.fn() }), Redirect: () => null }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  const { RevealContext } = await import('../components/keyboardRevealContext');
  const Screen = ({ scrollRef, onContentHeight, children }: {
    scrollRef?: { current: unknown };
    onContentHeight?: (height: number) => void;
    children?: ReactNode;
  }) => {
    if (scrollRef) scrollRef.current = { scrollToEnd: port.scrollToEnd };
    port.onContentHeight = onContentHeight ?? null;
    return h(ui.Screen, null, h(RevealContext.Provider, { value: { reveal: port.reveal, release: port.release, bringIntoView: port.bringIntoView } }, children));
  };
  return { ...ui, Screen, Avatar: () => null, StateMessage: ({ title, body }: { title: string; body?: string }) => h('section', null, title, ' ', body) };
});
vi.mock('../services/memberForms', () => ({ loadSharedFormForReading: async () => { throw new Error('form unavailable'); } }));
// #14123: the + picker's sheet, drawn in place (no gestures in a test).
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ open, title, children, footer, onClose, onClosed }: {
    open: boolean; title: string; children?: ReactNode; footer?: ReactNode; onClose: () => void; onClosed?: () => void;
  }) => {
    const dismiss = () => { port.finishClosing = onClosed ?? null; onClose(); };
    return open ? h('div', { role: 'dialog', 'aria-label': title }, children, footer,
      h('button', { onClick: dismiss }, port.app.memberLanguage === 'es' ? 'Cerrar' : 'Close')) : null;
  },
}));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ title, more, children }: { title?: string; more?: typeof port.more; children?: ReactNode }) => { port.titles.push(title); port.more = more ?? null; port.mores.push(port.more); return h('div', null, h('h1', null, title), children); } }));
vi.mock('../components/ScreenKeyboardReveal', () => ({ useRevealAboveKeyboard: () => ({ reveal: port.reveal, release: port.release }) }));
vi.mock('../services/haptics', () => ({ haptics: { success: async () => undefined, warning: async () => undefined } }));
// #9203: writers read the shared client's current session and send through a
// client fixed to the screen's session; the stand-in records whose it was.
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: unknown) => createSessionBoundWriter({ session, sharedClient: port.client, createSessionClient: (current: { user: { id: string } }) => { port.capturedFor.push(current.user.id); return port.client; } }),
  getSupabaseClient: () => port.client,
  createCapturedSessionRpcClient: (session: { user: { id: string } }) => { port.capturedFor.push(session.user.id); return port.client; },
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ ...port.app, captureAccountSessionGuard: () => () => true }) }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: port.zone }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));

import { useSharedDemoVisit } from '../state/useSharedDemoVisit';
import PeerConversationRoute from '../../app/peer-conversation/[id]';
import { unconfirmedMessagesWait, unsentWordsWait } from '../lib/leftWords';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';
import { notificationDestination } from '../lib/notificationKinds';
import type { Session } from '@supabase/supabase-js';
import { loadMyPeerConversations, markMyPeerConversationRead } from '../services/peerConversations';
import { peerConversationsFrom, type PeerConversation } from '../lib/peerConversations';
import { buildMessageInbox, countMessageFilters, filterMessageInbox, nativeInboxUnreadItemCount, settleInboxUnreadBadge } from '../lib/messageInbox';
import { buildMessageSections } from '../lib/messageWorkflow';
import { messageInboxCopy } from '../lib/messageInboxCopy';
import { catchUpQueue } from '../lib/catchUp';
import { PeerInbox } from './PeerInbox';
import { useCatchUpTile } from './useCatchUpTile';

vi.mock('../data/useChannels', () => ({ useChannelStore: () => ({
  subscribe: () => () => {}, getVersion: () => 0, channels: () => [], status: () => 'ready',
}) }));

const member = '1c4e7a90-3b2d-4f6e-8a1c-5d9b0e7f2a36';
const officer = '7f3a1b2c-9d8e-4c5f-a6b7-0e1d2c3b4a59';
const bystander = '2d5f8b1e-6c3a-4e9d-b7f0-1a4c8e2d6b93';
const conversationID = '5b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10';
const chapter = 'tamarack-county';
const names: Record<string, { name: string; initials: string }> = {
  [member]: { name: 'Rosa Delgado', initials: 'RD' },
  [officer]: { name: 'Marcus Webb', initials: 'MW' },
};

type Db = {
  member_peer_conversations: Row[];
  member_peer_messages: Row[];
  // #9189 (PR #9201): private.member_peer_blocks and the people who left.
  blocks: Array<{ blocker: string; blocked: string }>;
  left: string[];
};
// loseAnswers: the server saves that many sends and their answers are lost on
// the way back (#12224).
type ServerOptions = {
  // That many sends never reach the server (#17151).
  dropSends?: number;
  failSend?: boolean; failBlock?: boolean; loseBlock?: 'stored' | 'not stored' | 'unreadable'; server?: 'today' | '9189'; loseAnswers?: number;
  readState?: boolean; failRead?: boolean; closedReason?: string;
  // #14123 (ledger 1712 (e)): the named-item functions, answered by the test.
  namedItems?: (name: string, args: Record<string, unknown>) => { data: unknown; error: unknown } | null;
};

// The server's functions, as public.list_reward_peer_contact,
// public.send_reward_peer_message and (#9189, PR #9201)
// public.set_peer_conversation_block define them, for one signed-in caller.
// 'today' is Main's server: no state, no block function.
function fakeClient(db: Db, caller: string, options: ServerOptions = {}) {
  const mine = (row: Row) => row.user_low === caller || row.user_high === caller;
  const peerOf = (row: Row) => (row.user_low === caller ? String(row.user_high) : String(row.user_low));
  // private.member_peer_conversation_state: the blocked person sees closed,
  // the same as when the other person left.
  const stateOf = (row: Row) => {
    const peer = peerOf(row);
    if (db.blocks.some((block) => block.blocker === caller && block.blocked === peer)) return 'blocked_by_viewer';
    if (db.blocks.some((block) => block.blocker === peer && block.blocked === caller) || db.left.includes(peer) || db.left.includes(caller)) return 'closed';
    return 'open';
  };
  const v9189 = options.server === '9189';
  let lost = options.loseAnswers ?? 0;
  let dropped = options.dropSends ?? 0;
  return {
    calls: [] as Array<{ name: string; args?: unknown }>,
    hold: null as null | { release: () => void },
    holdNextList: false,
    // A send in flight: the server answers it when released, by its rules
    // at that moment.
    holdNextSend: false,
    async rpc(name: string, args?: { p_conversation_id?: string; p_body?: string; p_blocked?: boolean; p_operation_id?: string }): Promise<{ data: unknown; error: unknown }> {
      if (name === 'send_reward_peer_message' && this.holdNextSend) {
        this.holdNextSend = false;
        return new Promise((resolve) => { this.hold = { release: () => { void this.rpcNow(name, args).then(resolve); } }; });
      }
      return this.rpcNow(name, args);
    },
    unreadable: false,
    async rpcNow(name: string, args?: { p_conversation_id?: string; p_body?: string; p_blocked?: boolean; p_operation_id?: string }): Promise<{ data: unknown; error: unknown }> {
      this.calls.push({ name, args });
      const named = options.namedItems?.(name, (args ?? {}) as Record<string, unknown>);
      if (named) return named;
      if (name === 'list_reward_peer_contact') {
        if (this.unreadable) return { data: null, error: { message: 'TypeError: Network request failed', code: '' } };
        const answer = this.listAnswer();
        if (!this.holdNextList) return answer;
        this.holdNextList = false;
        // A read in flight: its answer is computed now and delivered later.
        return new Promise<typeof answer>((resolve) => { this.hold = { release: () => resolve(answer) }; });
      }
      if (name === 'mark_peer_conversation_read' || name === 'mark_peer_conversation_unread') {
        if (!options.readState) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
        const conversation = db.member_peer_conversations.find((row) => row.id === args?.p_conversation_id && mine(row));
        if (!conversation || options.failRead) return { data: null, error: { code: '22023', message: 'message unavailable' } };
        const incoming = db.member_peer_messages.filter((row) => row.conversation_id === conversation.id && row.sender_id !== caller);
        if (name === 'mark_peer_conversation_unread') {
          const newest = incoming.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
          if (newest) newest.read_at = null;
          return { data: { unreadCount: incoming.filter((row) => !row.read_at).length }, error: null };
        }
        for (const message of incoming) message.read_at ??= '2026-11-18T23:20:00.000Z';
        return { data: { unreadCount: 0 }, error: null };
      }
      if (name === 'set_peer_conversation_block') {
        if (!v9189) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
        const conversation = db.member_peer_conversations.find((row) => row.id === args?.p_conversation_id && mine(row));
        if (!conversation || options.failBlock) return { data: null, error: { code: '22023', message: 'message unavailable', details: 'peer_conversation_unavailable' } };
        const peer = peerOf(conversation);
        // The answer never arrives, whether or not the write landed; auth-js and
        // postgrest-js report a dropped connection as an error without a code.
        const lostAnswer = { data: null, error: { message: 'TypeError: Network request failed', code: '' } };
        if (options.loseBlock === 'unreadable') this.unreadable = true;
        if (options.loseBlock && options.loseBlock !== 'stored') return lostAnswer;
        db.blocks = db.blocks.filter((block) => !(block.blocker === caller && block.blocked === peer));
        if (args?.p_blocked === true) db.blocks.push({ blocker: caller, blocked: peer });
        if (options.loseBlock) return lostAnswer;
        return { data: { id: conversation.id, state: stateOf(conversation) }, error: null };
      }
      if (name === 'send_reward_peer_message' && dropped > 0) { dropped -= 1; return { data: null, error: { code: '', message: 'TypeError: Network request failed' } }; }
      if (name !== 'send_reward_peer_message' || options.failSend) return { data: null, error: { code: '57014', message: 'canceling statement' } };
      const conversation = db.member_peer_conversations.find((row) => row.id === args?.p_conversation_id && mine(row));
      const body = String(args?.p_body ?? '').trim();
      if (!conversation || body.length < 1 || body.length > 4000) return { data: null, error: { code: '22023', message: 'message unavailable' } };
      if (v9189 && stateOf(conversation) !== 'open') return { data: null, error: { code: '22023', message: 'message unavailable', details: 'peer_conversation_closed' } };
      // #9772: a send whose operation id this sender already used in this
      // conversation returns the first message and saves nothing new.
      const replayed = args?.p_operation_id
        ? db.member_peer_messages.find((row) => row.conversation_id === conversation.id && row.sender_id === caller && row.send_operation_id === args.p_operation_id)
        : undefined;
      const saved = replayed ?? { id: `saved-${db.member_peer_messages.length + 1}`, conversation_id: conversation.id, sender_id: caller, body, created_at: '2026-11-18T23:10:00.000Z', send_operation_id: args?.p_operation_id ?? null };
      if (!replayed) {
        db.member_peer_messages.push(saved);
        conversation.updated_at = saved.created_at;
      }
      if (lost > 0) { lost -= 1; return { data: null, error: { code: '', message: 'Lost reply' } }; }
      return { data: { message: { id: saved.id, sentByMe: true, body: saved.body, createdAt: saved.created_at } }, error: null };
    },
    listAnswer() {
        const conversations = db.member_peer_conversations.filter(mine)
          .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
          .map((row) => {
            const peer = row.user_low === caller ? String(row.user_high) : String(row.user_low);
            return {
              id: row.id,
              peerName: names[peer]?.name,
              peerInitials: names[peer]?.initials,
              updatedAt: row.updated_at,
              // #9201: the viewer's state, as the server computes it ('9189'
              // computes it from blocks and leavers; a row may also carry it).
              ...(v9189 ? { state: stateOf(row) } : row.state ? { state: row.state } : {}),
              // #15899: the end of a region's coverage, when it explains the closed state.
              ...(options.closedReason ? { closedReason: options.closedReason } : {}),
              ...(options.readState ? { unreadCount: db.member_peer_messages.filter((message) => message.conversation_id === row.id && message.sender_id !== caller && !message.read_at).length } : {}),
              messages: db.member_peer_messages.filter((message) => message.conversation_id === row.id)
                .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
                .slice(-100)
                .map((message) => ({ id: message.id, sentByMe: message.sender_id === caller, body: message.body, createdAt: message.created_at,
                  ...(options.readState ? { unread: message.sender_id !== caller && !message.read_at } : {}) })),
            };
          });
        return { data: { available: true, canRequest: false, code: 'AB12CD34', incoming: [], outgoing: [], conversations }, error: null as unknown };
    },
  };
}

// The conversation the member opened on the website with
// start_officer_conversation: the pair's row and the member's first message.
function database(): Db {
  return {
    member_peer_conversations: [{ id: conversationID, chapter_id: chapter, user_low: member, user_high: officer, updated_at: '2026-11-17T21:00:00.000Z' }],
    member_peer_messages: [
      { id: 'member-1', conversation_id: conversationID, sender_id: member, body: 'Can you help me file an issue about the new shift schedule?', created_at: '2026-11-17T21:00:00.000Z' },
    ],
    blocks: [],
    left: [],
  };
}

let screen: Rendered | null = null;
// As a person reads it, without the unseen character that holds a role name together.
const text = () => (screen!.container.textContent ?? '').replaceAll('\u2060', '');
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
// The task picker and the form reader load with React.lazy, so they arrive
// after a dynamic import that can take longer than any fixed number of ticks
// under load. Wait on the clock (Date is never faked here) instead.
async function settleUntil(done: () => boolean, ms = 5_000) {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) await settle();
}
// What the screen reader was asked to say on each platform, in order.
const spokenOn = (os: 'ios' | 'android'): string[] => (os === 'ios' ? port.announceIos : port.announceAndroid).mock.calls.map((call) => String((call as unknown[])[0]));
let client: ReturnType<typeof fakeClient> | null = null;
// Block and Unblock live in the header's More circle (#13576).
function moreOffers(label: string): boolean {
  if (!port.more || port.more.reading) return false;
  port.menu = [...port.more.choices()];
  return port.menu.some((choice) => choice.label === label);
}

async function fromMore(label: string): Promise<void> {
  if (!moreOffers(label)) throw new Error(`More does not offer ${label}; it offers ${JSON.stringify(port.menu.map((choice) => choice.label))}`);
  await act(async () => { port.menu.find((choice) => choice.label === label)?.run(); });
}

async function open(caller: string, db: Db, options?: ServerOptions & { language?: 'en' | 'es'; restricted?: boolean; practice?: boolean }) {
  port.more = null; port.menu = []; port.mores = [];
  const language = options?.language ?? 'en';
  client = fakeClient(db, caller, options);
  port.signedIn = caller;
  port.capturedFor = [];
  port.client = Object.assign(client, { auth: { getSession: async () => ({ data: { session: { user: { id: port.signedIn }, access_token: `token-${port.signedIn}` } } }) } });
  port.app = { mode: 'authenticated', session: { user: { id: caller }, access_token: `token-${caller}` }, sessionRestricted: options?.restricted === true, organizationID: 'org-tamarack', memberLanguage: language, conversationPollConnected: true, dashboard: { member: { id: caller, chapterID: chapter, language } } };
  function PracticeScreen() {
    port.app.sharedDemoVisit = useSharedDemoVisit('authenticated', caller, 'member');
    return h(PeerConversationRoute);
  }
  screen = await render(h(options?.practice ? PracticeScreen : PeerConversationRoute));
  await settle();
}

beforeEach(() => { aloud.length = 0; port.params = { id: conversationID }; port.announceIos.mockClear(); port.announceAndroid.mockClear(); });
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); port.reveal.mockReset(); port.release.mockReset(); });

describe.each<'ios' | 'android'>(['ios', 'android'])('a private two-person conversation on %s', (os) => {
  beforeEach(() => { setPlatform(os); });

  // Sent, or why not, is spoken on both platforms (#10918): VoiceOver
  // queued, TalkBack's plain announcement, once per send.
  function expectSendFeedback(message: string, times = 1) {
    expect(text()).toContain(message);
    expect(spokenOn(os)).toHaveLength(times);
    expect(spokenOn(os).at(-1)).toBe(message);
    if (os === 'ios') expect(port.announceIos).toHaveBeenLastCalledWith(message, { queue: true });
    expect(os === 'ios' ? port.announceAndroid : port.announceIos).not.toHaveBeenCalled();
  }

  it('shows the officer the worker\'s message, saves the officer\'s answer for the worker, and shows it to the worker', async () => {
    const db = database();
    await open(officer, db);
    expect(screen!.container.querySelector('h1')?.textContent).toBe('Rosa Delgado');
    expect(text()).not.toContain('Only you and Rosa Delgado can read it');
    expect(text()).toContain('Can you help me file an issue about the new shift schedule?');
    expect(text()).toContain('A conversation with one officer or worker: only you and Rosa Delgado can read it. Committee members, other officers and your employer cannot.');
    // #13576: Send appears only once there is text.
    expect(() => getExposed(screen!.container, 'Send message')).toThrow();
    await type(getExposed(screen!.container, 'Write to Rosa Delgado'), '  Yes. Bring the schedule notice to Thursday\'s meeting.  ');
    await press(getExposed(screen!.container, 'Send message'));
    await settle();
    expect(db.member_peer_messages).toHaveLength(2);
    expect(db.member_peer_messages[1]).toMatchObject({ conversation_id: conversationID, sender_id: officer, body: 'Yes. Bring the schedule notice to Thursday\'s meeting.' });
    expect(db.member_peer_conversations[0]!.updated_at).toBe('2026-11-18T23:10:00.000Z');
    expectSendFeedback('Message sent.');
    expect((getExposed(screen!.container, 'Write to Rosa Delgado') as HTMLTextAreaElement).value).toBe('');
    // Oldest first, the answer last, each labelled with who wrote it.
    const bubbles = [...screen!.container.querySelectorAll('[aria-label*=": "]')].map((node) => node.getAttribute('aria-label') ?? '');
    expect(bubbles).toHaveLength(2);
    expect(bubbles[0]).toMatch(/^Rosa Delgado, .*: Can you help me file an issue/);
    expect(bubbles[1]).toMatch(/^You, .*: Yes\. Bring the schedule notice/);

    await screen!.unmount(); screen = null;
    await open(member, db);
    expect(screen!.container.querySelector('h1')?.textContent).toBe('Marcus Webb');
    expect(text()).toContain('only you and Marcus Webb can read it');
    const memberBubbles = [...screen!.container.querySelectorAll('[aria-label*=": "]')].map((node) => node.getAttribute('aria-label') ?? '');
    expect(memberBubbles[0]).toMatch(/^You, .*: Can you help me file an issue/);
    expect(memberBubbles[1]).toMatch(/^Marcus Webb, .*: Yes\. Bring the schedule notice/);
  });

  it('lifts the field and its Send button above the keyboard while the field has focus', async () => {
    await open(officer, database());
    const field = getExposed(screen!.container, 'Write to Rosa Delgado');
    await act(async () => { field.focus(); });
    expect(port.reveal).toHaveBeenCalledTimes(1);
    await act(async () => { field.blur(); });
    expect(port.release).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft and says so when the message is not sent, and writes nothing', async () => {
    const db = database();
    await open(officer, db, { failSend: true });
    await type(getExposed(screen!.container, 'Write to Rosa Delgado'), 'Yes, I can help.');
    await press(getExposed(screen!.container, 'Send message'));
    await settle();
    expect(db.member_peer_messages).toHaveLength(1);
    const feedback = 'That message could not be sent. Your draft is still here.';
    expectSendFeedback(feedback);
    expect((getExposed(screen!.container, 'Write to Rosa Delgado') as HTMLTextAreaElement).value).toBe('Yes, I can help.');
    // #13576: a message that did not go offers Retry, which sends it again.
    await press(getExposed(screen!.container, 'Retry'));
    await settle();
    expectSendFeedback(feedback, 2);
    expect(db.member_peer_messages).toHaveLength(1);
  });

  it('keeps the private draft and retries with its original operation ID', async () => {
    await open(officer, database());
    const field = getExposed(screen!.container, 'Write to Rosa Delgado') as HTMLTextAreaElement;
    await type(field, 'Yes, I can help.');
    const rpc = vi.spyOn(client!, 'rpc').mockResolvedValueOnce({ data: null, error: { code: '', message: 'Lost reply' } });
    await press(getExposed(screen!.container, 'Send message'));
    await settle();
    expectSendFeedback('We could not confirm that your message was sent. Check the conversation before sending again.');
    expect(field.value).toBe('Yes, I can help.');
    // #13576: Retry after a lost answer reuses the same operation key.
    await press(getExposed(screen!.container, 'Retry'));
    await settle();
    const sends = rpc.mock.calls.filter(([name]) => name === 'send_reward_peer_message');
    expect(sends[0]?.[1]).toMatchObject({ p_operation_id: expect.any(String) });
    expect(sends[1]).toEqual(sends[0]);
    expect(field.value).toBe('');
  });

  // #12224: editing the text and changing it back after a lost answer must
  // still send that text's first key, so the server returns the first message.
  const sentKeys = () => client!.calls.filter((call) => call.name === 'send_reward_peer_message').map((call) => (call.args as { p_operation_id?: string }).p_operation_id);
  const sendNow = async () => { await press(getExposed(screen!.container, 'Send message')); await settle(); };

  it('sends one message when a lost answer\'s text is edited, changed back and sent again', async () => {
    const db = database();
    await open(officer, db, { loseAnswers: 1 });
    const field = getExposed(screen!.container, 'Write to Rosa Delgado') as HTMLTextAreaElement;
    const draft = 'Yes, I can help on Thursday.';
    await type(field, draft);
    await sendNow();
    expect(text()).toContain('We could not confirm that your message was sent.');
    expect(field.value).toBe(draft);
    await type(field, 'Yes, I can help on Friday.');
    await type(field, draft);
    await sendNow();
    const keys = sentKeys();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toEqual(expect.any(String));
    expect(keys[1]).toBe(keys[0]);
    expect(db.member_peer_messages.filter((row) => row.body === draft)).toHaveLength(1);
    expect(text()).toContain('Message sent.');
    expect(field.value).toBe('');
  });

  it('keeps a lost answer\'s key while another text is sent and confirmed, and gives a changed text its own key', async () => {
    const db = database();
    await open(officer, db, { loseAnswers: 1 });
    const field = getExposed(screen!.container, 'Write to Rosa Delgado') as HTMLTextAreaElement;
    const draft = 'Yes, I can help on Thursday.';
    await type(field, draft);
    await sendNow();
    await type(field, 'A different note.');
    await sendNow();
    expect(field.value).toBe('');
    await type(field, draft);
    await sendNow();
    const keys = sentKeys();
    expect(keys).toHaveLength(3);
    expect(keys[1]).not.toBe(keys[0]);
    expect(keys[2]).toBe(keys[0]);
    expect(db.member_peer_messages.filter((row) => row.body === draft)).toHaveLength(1);
    expect(db.member_peer_messages.filter((row) => row.body === 'A different note.')).toHaveLength(1);
  });

  it('keeps a lost answer\'s key when part of the text is deleted and typed back', async () => {
    const db = database();
    await open(officer, db, { loseAnswers: 1 });
    const field = getExposed(screen!.container, 'Write to Rosa Delgado') as HTMLTextAreaElement;
    const draft = 'Yes, I can help on Thursday.';
    await type(field, draft);
    await sendNow();
    await type(field, 'Yes');
    await type(field, draft);
    await sendNow();
    const keys = sentKeys();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(db.member_peer_messages.filter((row) => row.body === draft)).toHaveLength(1);
  });

  // #12236: emptying the field discards the draft,
  // so the same words written again are a new message with a new key.
  it.each(['', '   '])('treats a lost answer\'s draft emptied to %j as discarded, so the same words written again get a new key', async (emptied) => {
    const db = database();
    await open(officer, db, { loseAnswers: 1 });
    const field = getExposed(screen!.container, 'Write to Rosa Delgado') as HTMLTextAreaElement;
    const draft = 'Yes, I can help on Thursday.';
    await type(field, draft);
    await sendNow();
    await type(field, emptied);
    await type(field, draft);
    await sendNow();
    const keys = sentKeys();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toEqual(expect.any(String));
    expect(keys[1]).not.toBe(keys[0]);
    expect(db.member_peer_messages.filter((row) => row.body === draft)).toHaveLength(2);
    expect(text()).toContain('Message sent.');
  });

  it('gives a deliberate second message with the same text, after a confirmed one, a new key', async () => {
    const db = database();
    await open(officer, db);
    const field = getExposed(screen!.container, 'Write to Rosa Delgado') as HTMLTextAreaElement;
    await type(field, 'Thank you.');
    await sendNow();
    await type(field, 'Thank you.');
    await sendNow();
    const keys = sentKeys();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
    expect(db.member_peer_messages.filter((row) => row.body === 'Thank you.')).toHaveLength(2);
  });

  it('shows someone outside the pair nothing of it and offers no field', async () => {
    await open(bystander, database());
    expect(text()).toContain('Conversation unavailable');
    expect(text()).not.toContain('file an issue');
    expect(() => getExposed(screen!.container, 'Send message')).toThrow();
  });

  it('says who can read it in Spanish for a Spanish worker', async () => {
    const db = database();
    await open(member, db, { language: 'es' });
    expect(text()).not.toContain('Solo la pueden leer tú y Marcus Webb');
    expect(text()).toContain('Una conversación con un cargo o un trabajador: solo la pueden leer tú y Marcus Webb. Ni miembros del comité, ni otros cargos, ni tu empleador pueden.');
    await type(getExposed(screen!.container, 'Escribir a Marcus Webb'), 'Gracias.');
    await press(getExposed(screen!.container, 'Enviar mensaje'));
    await settle();
    expect(db.member_peer_messages[1]).toMatchObject({ sender_id: member, body: 'Gracias.' });
    expectSendFeedback('Mensaje enviado.');
    expect(text()).not.toMatch(/Only you and|Message sent\./);
  });

  // #9530: a message's time is on the reader's group clock with its zone, never the phone's.
  it.each<['en' | 'es', string, string]>([
    ['en', 'America/Los_Angeles', 'Rosa Delgado · Nov 17, 2026, 1:00 PM PST'],
    ['es', 'America/Los_Angeles', 'Rosa Delgado · 17 nov 2026, 1:00 p. m. PST'],
    ['en', 'America/Chicago', 'Rosa Delgado · Nov 17, 2026, 3:00 PM CST'],
  ])('shows message times in %s on the %s group clock', async (language, zone, line) => {
    port.zone = zone;
    try {
      await open(officer, database(), { language });
      // #13576: the time shows once above the group; the spoken name keeps who.
      expect(text()).toContain(line.split(' · ')[1]);
      expect(text()).not.toContain(line);
      const bubble = screen!.container.querySelector('[aria-label*=": "]')?.getAttribute('aria-label') ?? '';
      expect(bubble).toContain(line.replace(' · ', ', '));
    } finally { port.zone = 'America/Los_Angeles'; }
  });
});

// #9189 (PR #9201, not on Main yet): the server says whether this person may
// still write. Built against that contract; Main's server sends no state, which
// means open, and has no block function, so no Block control is offered.
describe.each<'ios' | 'android'>(['ios', 'android'])('a two-person conversation that can close, on %s', (os) => {
  beforeEach(() => { setPlatform(os); });
  const hasField = () => { try { getExposed(screen!.container, 'Write to Rosa Delgado'); return true; } catch { return false; } };
  const hasControl = (label: string) => { try { getExposed(screen!.container, label); return true; } catch { return false; } };

  // #17129: a More opened before the conversation was read lacked Block.
  it('says that it is still being read until it is, and has nothing of its own when it could not be', async () => {
    await open(officer, database(), { server: '9189' });
    const handed = port.mores.filter((more, index) => more !== port.mores[index - 1]);
    expect(handed).toEqual([null, { reading: true }, { choices: expect.any(Function) }]);
    await screen!.unmount();
    await open(bystander, database(), { server: '9189' });
    expect(text()).toContain('Conversation unavailable');
    expect(port.mores).toContainEqual({ reading: true });
    expect(port.more).toBeNull();
  });

  it('stops being busy when the read never ends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await open(officer, database(), { server: '9189', namedItems: (name) => (name === 'list_reward_peer_contact' ? new Promise(() => undefined) as never : null) });
      expect(port.more).toEqual({ reading: true });
      await act(async () => { await vi.advanceTimersByTimeAsync(20_001); });
      expect(text()).toContain('Conversation unavailable');
      expect(port.more).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('offers no Block control against today\'s server, which sends no state', async () => {
    await open(officer, database(), { server: 'today' });
    expect(hasField()).toBe(true);
    expect(moreOffers('Block Rosa Delgado')).toBe(false);
    expect(port.more).toBeNull();
    expect(client!.calls.some((call) => call.name === 'set_peer_conversation_block')).toBe(false);
  });

  it('shows a closed conversation readable, with no field, when the other person has left', async () => {
    const db = database();
    db.left.push(member);
    await open(officer, db, { server: '9189' });
    expect(text()).toContain('Can you help me file an issue about the new shift schedule?');
    expect(text()).toContain('This conversation is closed. You can still read it.');
    expect(hasField()).toBe(false);
    expect(hasControl('Send message')).toBe(false);
    // The reason is never shown.
    expect(text()).not.toMatch(/left|blocked/i);
    expect(moreOffers('Block Rosa Delgado')).toBe(true);
    // Block moved from the foot of the page into More.
    expect(hasControl('Block Rosa Delgado')).toBe(false);
  });

  it('blocks after a confirm step, then shows the block to the blocker and a plain closed conversation to the other person', async () => {
    const db = database();
    await open(officer, db, { server: '9189' });
    await fromMore('Block Rosa Delgado');
    expect(text()).toContain('Block Rosa Delgado? Neither of you will be able to send messages here, and they will see the conversation as closed.');
    await press(getExposed(screen!.container, 'Cancel'));
    expect(db.blocks).toEqual([]);
    expect(text()).not.toContain('Block Rosa Delgado?');
    await fromMore('Block Rosa Delgado');
    await press(getExposed(screen!.container, 'Block'));
    await settle();
    expect(client!.calls.filter((call) => call.name === 'set_peer_conversation_block')).toEqual([{ name: 'set_peer_conversation_block', args: { p_conversation_id: conversationID, p_blocked: true } }]);
    expect(db.blocks).toEqual([{ blocker: officer, blocked: member }]);
    expect(text()).toContain('You blocked Rosa Delgado. Neither of you can send messages here.');
    expect(aloud).toContain('You blocked this person. Neither of you can send messages here.');
    expect(aloud.filter((words) => words.includes('Rosa'))).toEqual([]);
    expect(hasField()).toBe(false);
    expect(moreOffers('Unblock')).toBe(true);

    await screen!.unmount(); screen = null;
    await open(member, db, { server: '9189' });
    expect(text()).toContain('This conversation is closed. You can still read it.');
    expect(text()).not.toMatch(/blocked/i);
    expect(hasControl('Send message')).toBe(false);
  });

  // #15989: the server that has the channel part says so; the others promise nothing more.
  it.each<[string, { data: unknown; error: unknown }, boolean]>([
    ['the function', { data: { people: [], official: [] }, error: null }, true],
    ['no function yet', { data: null, error: { code: 'PGRST202' } }, false],
    ['a failed read', { data: null, error: { code: '57014' } }, false],
  ])('says in the confirm step what happens in campaign channels only on a server with %s', async (_server, answer, says) => {
    const db = database();
    await open(officer, db, { server: '9189', namedItems: (name) => (name === 'get_my_channel_blocks' ? answer : null) });
    await fromMore('Block Rosa Delgado');
    await settle();
    expect(text()).toContain('Block Rosa Delgado? Neither of you');
    expect(text().includes('what they write as a committee member, officer or Admin still shows')).toBe(says);
    await press(getExposed(screen!.container, 'Block'));
    await settle();
    expect(db.blocks).toEqual([{ blocker: officer, blocked: member }]);
  });

  it('unblocks, and the field comes back', async () => {
    const db = database();
    db.blocks.push({ blocker: officer, blocked: member });
    await open(officer, db, { server: '9189' });
    expect(text()).toContain('You blocked Rosa Delgado. Neither of you can send messages here.');
    await fromMore('Unblock');
    await settle();
    expect(db.blocks).toEqual([]);
    expect(hasField()).toBe(true);
    expect(text()).not.toContain('You blocked');
  });

  it('keeps the confirm step and says so when the block does not go through', async () => {
    const db = database();
    await open(officer, db, { server: '9189', failBlock: true });
    await fromMore('Block Rosa Delgado');
    await press(getExposed(screen!.container, 'Block'));
    await settle();
    expect(db.blocks).toEqual([]);
    expect(text()).toContain('That did not go through. Try again.');
    expect(text()).toContain('Block Rosa Delgado? Neither of you');
    expect(hasField()).toBe(true);
    // Spoken on both platforms, and again for a second failed attempt (#10918).
    expect(spokenOn(os)).toEqual(['That did not go through. Try again.']);
    await press(getExposed(screen!.container, 'Block'));
    await settle();
    expect(spokenOn(os)).toEqual(['That did not go through. Try again.', 'That did not go through. Try again.']);
  });

  // The write may be stored although its answer never came: the chat is read again.
  it.each<['Block' | 'Unblock', 'stored' | 'not stored' | 'unreadable']>([['Block', 'stored'], ['Unblock', 'stored'], ['Block', 'not stored'], ['Unblock', 'unreadable']])(
    'reads the chat again when the answer to %s is lost (%s)', async (press_, loseBlock) => {
      const db = database();
      if (press_ === 'Unblock') db.blocks.push({ blocker: officer, blocked: member });
      await open(officer, db, { server: '9189', loseBlock });
      if (press_ === 'Block') {
        await fromMore('Block Rosa Delgado');
        await press(getExposed(screen!.container, 'Block'));
      } else await fromMore('Unblock');
      await settle();
      const blockedNow = (press_ === 'Block') === (loseBlock === 'stored');
      expect(text().includes('You blocked Rosa Delgado.')).toBe(blockedNow);
      expect(text()).not.toContain('That did not go through.');
      const unsure = 'The answer did not arrive, so we could not confirm this. If the chat does not look right, try again.';
      expect(text().includes(unsure)).toBe(loseBlock !== 'stored');
      expect(spokenOn(os)).toEqual(loseBlock === 'stored' ? [] : [unsure]);
    });

  it('switches to closed, with no failed-send line, when a send is refused because the conversation closed', async () => {
    const db = database();
    await open(officer, db, { server: '9189' });
    db.left.push(member);
    await type(getExposed(screen!.container, 'Write to Rosa Delgado'), 'Are you still there?');
    await press(getExposed(screen!.container, 'Send message'));
    await settle();
    expect(db.member_peer_messages).toHaveLength(1);
    expect(text()).toContain('This conversation is closed. You can still read it.');
    expect(text()).not.toContain('That message could not be sent');
    expect(hasField()).toBe(false);
  });

  it('never lets a read that started before a block put the old state back', async () => {
    const ticks: Array<() => void> = [];
    const realSetInterval = globalThis.setInterval;
    const spy = vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === 30000) ticks.push(fn);
      return realSetInterval(fn, ms);
    }) as typeof setInterval);
    try {
      const db = database();
      await open(officer, db, { server: '9189' });
      // A poll read starts while the conversation is still open...
      client!.holdNextList = true;
      await act(async () => { ticks.at(-1)!(); });
      expect(client!.hold).not.toBeNull();
      // ...the officer blocks before it answers...
      await fromMore('Block Rosa Delgado');
      await press(getExposed(screen!.container, 'Block'));
      await settle();
      expect(text()).toContain('You blocked Rosa Delgado.');
      // ...and its open answer arrives late: the block stays.
      await act(async () => { client!.hold!.release(); });
      await settle();
      expect(text()).toContain('You blocked Rosa Delgado.');
      expect(hasField()).toBe(false);
      // The next read follows the server again.
      await act(async () => { ticks.at(-1)!(); });
      await settle();
      expect(text()).toContain('You blocked Rosa Delgado.');
    } finally {
      spy.mockRestore();
    }
  });

  it('words the closed and blocked lines and the confirm step in Spanish', async () => {
    const db = database();
    db.left.push(officer);
    await open(member, db, { server: '9189', language: 'es' });
    expect(text()).toContain('Esta conversación está cerrada. Todavía puedes leerla.');
    db.left = [];
    db.blocks.push({ blocker: member, blocked: officer });
    await screen!.unmount(); screen = null;
    await open(member, db, { server: '9189', language: 'es' });
    expect(text()).toContain('Bloqueaste a Marcus Webb. Ninguno de los dos puede enviar mensajes aquí.');
    await fromMore('Desbloquear');
    await settle();
    await fromMore('Bloquear a Marcus Webb');
    expect(text()).toContain('¿Bloquear a Marcus Webb? Ninguno de los dos podrá enviar mensajes aquí, y verá la conversación como cerrada.');
    expect(text()).not.toMatch(/You blocked|This conversation is closed/);
  });
});

// Review of #9202 (R-9202, F1 to F3): the other person's name follows the
// conversation it was read for, both routes hide the native header, and a
// message with no time is still shown.
describe.each<'ios' | 'android'>(['ios', 'android'])('the conversation screen shell on %s', (os) => {
  beforeEach(() => { setPlatform(os); });
  const heading = () => screen!.container.querySelector('h1')?.textContent;

  it('never shows the previous person\'s name above the next conversation when the route is reused', async () => {
    const db = database();
    const other = '6e2c9a4b-8d1f-4b7e-a3c5-2f9d0b8e1a64';
    names[bystander] = { name: 'Lena Ortiz', initials: 'LO' };
    db.member_peer_conversations.push({ id: other, chapter_id: chapter, user_low: officer, user_high: bystander, updated_at: '2026-11-16T10:00:00.000Z' });
    try {
      await open(officer, db);
      expect(heading()).toBe('Rosa Delgado');
      // The same route instance gets the next conversation's id; its first
      // read has not answered yet.
      client!.holdNextList = true;
      port.params = { id: other };
      port.titles.length = 0;
      await screen!.rerender(h(PeerConversationRoute));
      // Not even the first render for the new id carries the old name.
      expect(port.titles.length).toBeGreaterThan(0);
      expect(port.titles).not.toContain('Rosa Delgado');
      expect(heading()).toBe('Private conversation');
      await act(async () => { client!.hold!.release(); });
      await settle();
      expect(heading()).toBe('Lena Ortiz');
      expect(text()).not.toContain('Rosa Delgado');
    } finally {
      delete names[bystander];
    }
  });

  it('shows a message with no time, with the time-unavailable line, instead of dropping it', async () => {
    const db = database();
    db.member_peer_messages[0]!.created_at = null;
    await open(officer, db);
    expect(text()).toContain('Can you help me file an issue about the new shift schedule?');
    expect(text()).not.toContain('No messages yet');
    const bubble = screen!.container.querySelector('[aria-label*=": "]')?.getAttribute('aria-label') ?? '';
    expect(bubble).toBe('Rosa Delgado, time unavailable: Can you help me file an issue about the new shift schedule?');
  });
});

describe('the pushed conversation routes', () => {
  it('hide the native header, since each draws its own pinned header', async () => {
    const { readFileSync } = await import('node:fs');
    const { dirname, resolve } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const layout = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../app/_layout.tsx'), 'utf8');
    for (const name of ['peer-conversation/[id]', 'officer-contact']) {
      const entry = layout.split('\n').find((line) => line.includes(`<Stack.Screen name="${name}"`)) ?? '';
      expect(entry, name).toContain('headerShown: false');
    }
  });
});

// #9203: a write carries the session of the screen that started it, and is
// refused when the account signed in is no longer that person's.
describe.each<'ios' | 'android'>(['ios', 'android'])('whose session a write carries, on %s', (os) => {
  beforeEach(() => { setPlatform(os); });

  it('sends the reply with the screen\'s own session', async () => {
    const db = database();
    await open(officer, db);
    await type(getExposed(screen!.container, 'Write to Rosa Delgado'), 'Yes, I can help.');
    await press(getExposed(screen!.container, 'Send message'));
    await settle();
    expect(port.capturedFor).toEqual([officer]);
    expect(db.member_peer_messages.at(-1)).toMatchObject({ sender_id: officer, body: 'Yes, I can help.' });
  });

  it('rehearses a peer reply without calling the live writer', async () => {
    const db = database();
    await open(officer, db, { practice: true });
    await type(getExposed(screen!.container, 'Write to Rosa Delgado'), 'Yes, I can help in this practice visit.');
    await press(getExposed(screen!.container, 'Send message'));
    await settle();
    expect(client!.calls.some(({ name }) => name === 'send_reward_peer_message')).toBe(false);
    expect(db).toEqual(database());
    expect(text()).toContain('Yes, I can help in this practice visit.');
    expect(text()).toContain('Practice only: kept for this demo visit, and nothing was saved.');
  });

  it('refuses the reply, keeps the draft and writes nothing when another account is now signed in', async () => {
    const db = database();
    await open(officer, db);
    port.signedIn = member;
    await type(getExposed(screen!.container, 'Write to Rosa Delgado'), 'Yes, I can help.');
    await press(getExposed(screen!.container, 'Send message'));
    await settle();
    expect(db.member_peer_messages).toHaveLength(1);
    expect(port.capturedFor).toEqual([]);
    expect(text()).toContain('That message could not be sent. Your draft is still here.');
    expect((getExposed(screen!.container, 'Write to Rosa Delgado') as HTMLTextAreaElement).value).toBe('Yes, I can help.');
  });

  it('refuses a block when another account is now signed in', async () => {
    const db = database();
    await open(officer, db, { server: '9189' });
    port.signedIn = member;
    await fromMore('Block Rosa Delgado');
    await press(getExposed(screen!.container, 'Block'));
    await settle();
    expect(db.blocks).toEqual([]);
    expect(text()).toContain('That did not go through. Try again.');
  });
});

// #9201 round 1 (the website's keepOwnBlock): a slow send that comes back
// refused as closed after this person blocked never replaces their own block.
describe.each<'ios' | 'android'>(['ios', 'android'])('a slow send and a block, on %s', (os) => {
  beforeEach(() => { setPlatform(os); });

  it('keeps "You blocked" and Unblock when the send started before the block comes back refused', async () => {
    const db = database();
    await open(officer, db, { server: '9189' });
    client!.holdNextSend = true;
    await type(getExposed(screen!.container, 'Write to Rosa Delgado'), 'One more thing.');
    await press(getExposed(screen!.container, 'Send message'));
    await fromMore('Block Rosa Delgado');
    await press(getExposed(screen!.container, 'Block'));
    await settle();
    expect(text()).toContain('You blocked Rosa Delgado. Neither of you can send messages here.');
    await act(async () => { client!.hold!.release(); });
    await settle();
    expect(db.member_peer_messages).toHaveLength(1);
    expect(text()).toContain('You blocked Rosa Delgado. Neither of you can send messages here.');
    expect(text()).not.toContain('This conversation is closed.');
    expect(text()).not.toContain('That message could not be sent');
    expect(moreOffers('Unblock')).toBe(true);
  });
});

// #9227: what the person wrote is never lost to the screen. A
// conversation that closes keeps the unsent text, shown for copying, and puts
// it back in the field if it reopens. Leaving the app and coming back
// (AppProvider's resume clears the dashboard and organization while it
// re-checks the session) keeps the draft.
describe.each<'ios' | 'android'>(['ios', 'android'])('the draft survives on %s', (os) => {
  beforeEach(() => { setPlatform(os); });
  const field = () => getExposed(screen!.container, 'Write to Rosa Delgado') as HTMLTextAreaElement;
  const fieldShown = () => { try { field(); return true; } catch { return false; } };
  const unsent = (body: string) => [...screen!.container.querySelectorAll('[aria-label]')].find((node) => node.getAttribute('aria-label') === `Your unsent message: ${body}`)?.textContent ?? null;

  it('shows the unsent text for copying when a send is refused because the conversation closed', async () => {
    const db = database();
    await open(officer, db, { server: '9189' });
    db.left.push(member);
    await type(field(), 'Are you still there?');
    await press(getExposed(screen!.container, 'Send message'));
    await settle();
    expect(db.member_peer_messages).toHaveLength(1);
    expect(text()).toContain('This conversation is closed. You can still read it.');
    expect(fieldShown()).toBe(false);
    expect(text()).toContain('Your message was not sent. You can copy it from here:');
    expect(unsent('Are you still there?')).toBe('Are you still there?');
  });

  it('keeps the text through the person\'s own block and puts it back in the field when they unblock', async () => {
    const db = database();
    await open(officer, db, { server: '9189' });
    await type(field(), 'Before I go: the notice is attached.');
    await fromMore('Block Rosa Delgado');
    await press(getExposed(screen!.container, 'Block'));
    await settle();
    expect(fieldShown()).toBe(false);
    expect(unsent('Before I go: the notice is attached.')).toBe('Before I go: the notice is attached.');
    await fromMore('Unblock');
    await settle();
    expect(field().value).toBe('Before I go: the notice is attached.');
    expect(unsent('Before I go: the notice is attached.')).toBeNull();
    expect(db.member_peer_messages).toHaveLength(1);
  });

  it('shows nothing to copy once the text is sent, and nothing when the field was empty', async () => {
    const db = database();
    await open(officer, db, { server: '9189' });
    await type(field(), 'Sent before the block.');
    await press(getExposed(screen!.container, 'Send message'));
    await settle();
    await fromMore('Block Rosa Delgado');
    await press(getExposed(screen!.container, 'Block'));
    await settle();
    expect(text()).not.toContain('Your message was not sent');
  });

  it('keeps the draft when the person leaves the app and comes back', async () => {
    const db = database();
    await open(officer, db, { server: '9189' });
    await type(field(), 'Half a thought');
    const signedIn = port.app;
    // The resume: booting, with the dashboard and organization cleared.
    port.app = { ...signedIn, mode: 'booting', organizationID: null, dashboard: null };
    await screen!.rerender(h(PeerConversationRoute));
    await settle();
    expect(text()).toContain('Loading conversation');
    expect(text()).not.toContain('Half a thought');
    port.app = signedIn;
    await screen!.rerender(h(PeerConversationRoute));
    await settle();
    expect(field().value).toBe('Half a thought');
  });

  it('lands a send that was in flight while the app came back, and clears the draft', async () => {
    const db = database();
    await open(officer, db, { server: '9189' });
    client!.holdNextSend = true;
    await type(field(), 'Sent across a resume.');
    await press(getExposed(screen!.container, 'Send message'));
    const signedIn = port.app;
    port.app = { ...signedIn, mode: 'booting', organizationID: null, dashboard: null };
    await screen!.rerender(h(PeerConversationRoute));
    await act(async () => { client!.hold!.release(); });
    await settle();
    port.app = signedIn;
    await screen!.rerender(h(PeerConversationRoute));
    await settle();
    expect(db.member_peer_messages).toHaveLength(2);
    expect(field().value).toBe('');
    expect(text()).toContain('Sent across a resume.');
  });

  it('never carries the draft to another person who signs in on the same screen', async () => {
    const db = database();
    await open(officer, db, { server: '9189' });
    await type(field(), 'For Rosa only');
    port.app = { ...port.app, mode: 'booting', organizationID: null, dashboard: null };
    await screen!.rerender(h(PeerConversationRoute));
    port.client = fakeClient(db, member, { server: '9189' });
    port.app = { mode: 'authenticated', session: { user: { id: member } }, sessionRestricted: false, organizationID: 'org-tamarack', memberLanguage: 'en', conversationPollConnected: true, dashboard: { member: { id: member, chapterID: chapter, language: 'en' } } };
    await screen!.rerender(h(PeerConversationRoute));
    await settle();
    expect((getExposed(screen!.container, 'Write to Marcus Webb') as HTMLTextAreaElement).value).toBe('');
    expect(text()).not.toContain('For Rosa only');
  });
});

// #9227 delta read F2 (its probe): after a return to the app the kept
// conversation, its title and the reply field wait for the fresh list read; a
// conversation that read no longer lists stays hidden. The draft is kept.
describe.each<'ios' | 'android'>(['ios', 'android'])('the conversation after a return to the app on %s', (os) => {
  beforeEach(() => { setPlatform(os); });
  const field = () => getExposed(screen!.container, 'Write to Rosa Delgado') as HTMLTextAreaElement;
  const heading = () => screen!.container.querySelector('h1')?.textContent;

  it('waits for the fresh read before showing the kept conversation, and keeps it hidden when it is gone', async () => {
    const db = database();
    await open(officer, db, { server: '9189' });
    await type(field(), 'Private draft');
    const signedIn = port.app;
    port.app = { ...signedIn, mode: 'booting', organizationID: null, dashboard: null };
    await screen!.rerender(h(PeerConversationRoute));
    db.member_peer_conversations = [];
    client!.holdNextList = true;
    port.app = signedIn;
    await screen!.rerender(h(PeerConversationRoute));
    await settle();
    const beforeRead = text();
    expect(heading()).toBe('Private conversation');
    await act(async () => { client!.hold!.release(); });
    await settle();
    expect(text()).toContain('Conversation unavailable');
    expect(text()).not.toContain('file an issue');
    expect(beforeRead).not.toContain('grievance');
    expect(beforeRead).not.toContain('Rosa Delgado');
  });

  it('shows the kept conversation, title and draft again once the fresh read lists it', async () => {
    const db = database();
    await open(officer, db, { server: '9189' });
    await type(field(), 'Private draft');
    const signedIn = port.app;
    port.app = { ...signedIn, mode: 'booting', organizationID: null, dashboard: null };
    await screen!.rerender(h(PeerConversationRoute));
    expect(heading()).toBe('Private conversation');
    client!.holdNextList = true;
    port.app = signedIn;
    await screen!.rerender(h(PeerConversationRoute));
    await settle();
    expect(text()).not.toContain('file an issue');
    await act(async () => { client!.hold!.release(); });
    await settle();
    expect(heading()).toBe('Rosa Delgado');
    expect(text()).toContain('file an issue');
    expect(field().value).toBe('Private draft');
  });
});

// BUG-UG-PRIVATE-TWO-PERSON-MESSAGES-SEND-NO-NOTIFICATION-20261118
// (#9173): the notice for a private two-person message opens this screen for
// its own conversation, which reads the member's own list first.
describe('opened from a private message notice', () => {
  const fromNotice = (peerConversationID: string | null) => {
    const href = notificationDestination('messages', 'peer.message', peerConversationID);
    const match = /^\/peer-conversation\/([^/?#]+)$/.exec(href ?? '');
    return { href, id: match?.[1] ?? null };
  };

  it('opens the conversation the notice names, as the officer it was sent to', async () => {
    const { href, id } = fromNotice(conversationID);
    expect(href).toBe(`/peer-conversation/${conversationID}`);
    port.params = { id: id! };
    await open(officer, database());
    expect(screen!.container.querySelector('h1')?.textContent).toBe('Rosa Delgado');
    expect(text()).toContain('Can you help me file an issue about the new shift schedule?');
  });

  it('shows only the neutral unavailable state for a conversation the worker no longer has, and never says why', async () => {
    const { id } = fromNotice(conversationID);
    port.params = { id: id! };
    const db = database();
    db.member_peer_conversations = [];
    await open(officer, db);
    expect(text()).toContain('Conversation unavailable');
    expect(text()).not.toContain('file an issue');
    expect(text()).not.toMatch(/block|bloque/i);
    expect(() => getExposed(screen!.container, 'Send message')).toThrow();
  });

  // #9201 (leave and block): a block by the other person reaches the blocked
  // person as state 'closed', exactly as the other person leaving does. With
  // #9162's closed line (#9227), such a conversation opened from its notice
  // shows the same closed screen either way, and nothing names a block.
  it('shows a conversation the other person closed, by leaving or by a block, the same way, with no word of a block', async () => {
    const { id } = fromNotice(conversationID);
    port.params = { id: id! };
    const left = database();
    left.left.push(officer);
    await open(member, left, { server: '9189' });
    const leftText = text();
    await screen!.unmount(); screen = null;
    const blocked = database();
    blocked.blocks.push({ blocker: officer, blocked: member });
    await open(member, blocked, { server: '9189' });
    expect(text()).toBe(leftText);
    expect(text()).toContain('Can you help me file an issue about the new shift schedule?');
    expect(text()).toContain('This conversation is closed. You can still read it.');
    // The person's own Block control stays (either person may block); no line
    // says anyone was blocked.
    expect(text()).not.toMatch(/blocked/i);
    expect(() => getExposed(screen!.container, 'Send message')).toThrow();
  });

  it('opens Messages, not a conversation, for a notice without a well-formed id', () => {
    expect(fromNotice(null)).toEqual({ href: '/messages', id: null });
    expect(fromNotice('../../account')).toEqual({ href: '/messages', id: null });
  });
});

// #13576: one person's messages are grouped by the day on
// the reader's group clock, the same clock the time line above each group
// uses. Two messages on one UTC date but either side of midnight in the
// reader's zone (America/Los_Angeles here) are two groups, each with its time.
describe('peer conversation groups by the reader\'s day', () => {
  it('starts a new group, with its own time, at local midnight', async () => {
    const db = database();
    db.member_peer_messages = [
      { id: 'late', conversation_id: conversationID, sender_id: member, body: 'Late on the 19th', created_at: '2026-11-20T07:30:00.000Z' },
      { id: 'early', conversation_id: conversationID, sender_id: member, body: 'Early on the 20th', created_at: '2026-11-20T08:30:00.000Z' },
    ];
    await open(officer, db, { server: '9189' });
    expect(text()).toContain('Late on the 19th');
    expect(text()).toContain('Early on the 20th');
    expect(text()).toMatch(/Nov 19/);
    expect(text()).toMatch(/Nov 20/);
  });
});

// REQ-UNIONGROUND-NATIVE-CONVERSATION-NAMED-ITEM-SHARING-20261211 (#14123),
// tooling ledger 1712 (e): the peer screen's named items, end to end through
// the screen. A card after its message for a reader who may open the item; +
// in the field attaches a form; a confirmed send names it once under its
// operation key and tells Messages; an unconfirmed send keeps the item with no
// Remove and retries under the same key; a refused item says so and may be
// removed; a refused conversation shows it closed.
describe('naming a task or form in a peer conversation', () => {
  const form = { kind: 'form', id: '00000000-0000-4000-8000-000000000042', title: 'Issue statement', status: 'submitted', dueOn: null, closedAt: null };
  type SendOutcome = 'ok' | 'lost' | 'item' | 'conversation';
  function namedItems(db: Db, outcomes: SendOutcome[], cards: Record<string, unknown[]> = {}) {
    return (name: string, args: Record<string, unknown>) => {
      if (name === 'read_conversation_named_items') {
        const ids = (args.p_message_ids as string[]) ?? [];
        return { data: { cards: ids.flatMap((id) => (cards[id] ?? []).map((item) => ({ messageId: id, item }))), nextCursor: null }, error: null };
      }
      if (name === 'list_conversation_named_items') return { data: { items: [form], nextCursor: null }, error: null };
      if (name !== 'send_conversation_named_item') return null;
      if (!('p_selected_hat' in args)) return null;
      const outcome = outcomes.shift() ?? 'ok';
      if (outcome === 'item') return { data: null, error: { code: '42501', message: 'item unavailable' } };
      if (outcome === 'conversation') return { data: null, error: { code: '42501', message: 'conversation unavailable' } };
      const id = `00000000-0000-4000-8000-${String(db.member_peer_messages.length + 1).padStart(12, '0')}`;
      db.member_peer_messages.push({ id, conversation_id: conversationID, sender_id: officer, body: String(args.p_body), created_at: '2026-11-18T23:20:00.000Z', send_operation_id: String(args.p_operation_id) });
      cards[id] = [form];
      if (outcome === 'lost') return { data: null, error: { code: '', message: 'Lost reply' } };
      return { data: { message: { id, body: args.p_body, createdAt: '2026-11-18T23:20:00.000Z', sentByMe: true } }, error: null };
    };
  }
  const itemSends = () => client!.calls.filter((call) => call.name === 'send_conversation_named_item' && 'p_selected_hat' in (call.args as object));
  async function attachForm() {
    await press(getExposed(screen!.container, 'Attach a task or form'));
    // The picker loads on first use (React.lazy), then reads its page.
    const picker = () => screen!.container.querySelector('[role="dialog"][aria-label="Choose a task or form"]');
    await settleUntil(() => Boolean(picker()?.textContent?.includes('Issue statement')));
    await press(getExposed(picker() as HTMLElement, 'Form, Issue statement'));
    await settle();
  }

  describe.each<['form' | 'picker', Phone, 'en' | 'es']>([
    ['form', 'ios', 'en'], ['form', 'android', 'es'], ['picker', 'ios', 'es'], ['picker', 'android', 'en'],
  ])('covered by the %s on %s (%s)', (sheet, os, language) => {
    const marks = () => client!.calls.filter((call) => call.name === 'mark_peer_conversation_read');
    const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    afterEach(() => { vi.useRealTimers(); });

    async function enter() {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      setPlatform(os);
      const db = database();
      const named = '00000000-0000-4000-8000-0000000000a1';
      Object.assign(db.member_peer_messages[0]!, { id: named, read_at: '2026-11-17T21:01:00Z' });
      await open(officer, db, { language, readState: true, server: '9189', namedItems: namedItems(db, [], { [named]: [form] }) });
      return db;
    }

    async function cover() {
      const es = language === 'es';
      const label = sheet === 'picker'
        ? (es ? 'Adjuntar una tarea o formulario' : 'Attach a task or form')
        : (es ? 'Abrir formulario: Issue statement' : 'Open form: Issue statement');
      await press(getExposed(screen!.container, label));
      const dialog = () => screen!.container.querySelector('[role="dialog"]');
      const opened = es ? 'No se pudo abrir' : 'could not be opened';
      await settleUntil(() => Boolean(dialog()) && (sheet !== 'form' || Boolean(dialog()?.textContent?.includes(opened))));
      expect(dialog()?.getAttribute('aria-label')).toBe(sheet === 'picker'
        ? (es ? 'Elige una tarea o formulario' : 'Choose a task or form') : (es ? 'Formulario' : 'Form'));
      if (sheet === 'form') expect(dialog()?.textContent).toContain(opened);
      return getExposed(dialog()!, es ? 'Cerrar' : 'Close');
    }

    function arrive(db: Db) {
      db.member_peer_messages.push({ id: 'new', sender_id: member, conversation_id: conversationID, body: 'New reply', created_at: '2026-11-17T21:04:00Z' });
    }

    it('ignores a delayed answer under the sheet, then confirms a fresh read on return', async () => {
      const db = await enter();
      arrive(db);
      client!.holdNextList = true;
      await tick();
      const old = client!.hold!;
      const close = await cover();
      await act(async () => { old.release(); });
      expect(marks()).toHaveLength(0);
      client!.holdNextList = true;
      await press(close);
      if (sheet === 'picker') {
        expect(client!.hold).toBe(old);
        await act(async () => { port.finishClosing!(); });
      }
      expect(client!.hold).not.toBe(old);
      expect(marks()).toHaveLength(0);
      await act(async () => { client!.hold!.release(); });
      expect(text()).toContain('New reply');
      expect(marks()).toHaveLength(1);
    });

    it('revalidates after a focus change without marking behind the restored sheet', async () => {
      const db = await enter();
      await cover();
      arrive(db);
      try {
        port.focused = false;
        await screen!.rerender(h(PeerConversationRoute));
        expect(text()).not.toContain('New reply');
      } finally {
        port.focused = true;
      }
      await screen!.rerender(h(PeerConversationRoute));
      await settle();
      expect(marks()).toHaveLength(0);
      const dialog = screen!.container.querySelector('[role="dialog"]');
      expect(dialog).not.toBeNull();
      await press(getExposed(dialog!, language === 'es' ? 'Cerrar' : 'Close'));
      if (sheet === 'picker') await act(async () => { port.finishClosing!(); });
      await settle();
      expect(text()).toContain('New reply');
      expect(marks()).toHaveLength(1);
    });

    it('keeps a failed return unread until the mounted Retry succeeds', async () => {
      const db = await enter();
      const close = await cover();
      arrive(db);
      const rpc = client!.rpc.bind(client!);
      let refuse = true;
      client!.rpc = (name, args) => {
        if (name === 'list_reward_peer_contact' && refuse) {
          refuse = false;
          return Promise.resolve({ data: null, error: { code: '57014' } });
        }
        return rpc(name, args);
      };
      await press(close);
      if (sheet === 'picker') await act(async () => { port.finishClosing!(); });
      expect(text()).toContain(language === 'es' ? 'Conversación no disponible' : 'Conversation unavailable');
      expect(marks()).toHaveLength(0);
      await press(getExposed(screen!.container, language === 'es' ? 'Reintentar' : 'Try again'));
      await settle();
      expect(text()).toContain('New reply');
      expect(marks()).toHaveLength(1);
    });

    it('rechecks the cover after waiting for the writer session', async () => {
      const db = await enter();
      arrive(db);
      let release!: () => void;
      const barrier = new Promise<void>((resolve) => { release = resolve; });
      const session = async () => ({ data: { session: port.app.session } });
      const getSession = vi.fn(session).mockImplementationOnce(async () => { await barrier; return session(); });
      Object.assign(client!, { auth: { getSession } });
      try {
        await tick();
        expect(getSession).toHaveBeenCalled();
        await cover();
      } finally {
        await act(async () => { release(); });
      }
      expect(marks()).toHaveLength(0);
      expect(db.member_peer_messages.at(-1)?.read_at).toBeUndefined();
    });

    it('does not let a delayed return overwrite a newer confirmed unread mark', async () => {
      const db = await enter();
      const close = await cover();
      arrive(db);
      client!.holdNextList = true;
      await press(close);
      if (sheet === 'picker') await act(async () => { port.finishClosing!(); });
      expect(client!.hold).not.toBeNull();
      await act(async () => { await markMyPeerConversationRead(port.app.session as Session, conversationID, 'unread'); });
      await act(async () => { client!.hold!.release(); });
      expect(marks()).toHaveLength(0);
      expect(db.member_peer_messages.at(-1)?.read_at).toBeNull();
    });

    it('keeps arrivals unread behind the sheet and cancels a delayed return on account replacement', async () => {
      const db = await enter();
      const close = await cover();
      arrive(db);
      await tick();
      expect(marks()).toHaveLength(0);
      client!.holdNextList = true;
      await press(close);
      if (sheet === 'picker') await act(async () => { port.finishClosing!(); });
      expect(client!.hold).not.toBeNull();
      port.signedIn = bystander;
      port.app = { ...port.app, session: { user: { id: bystander } }, dashboard: { member: { id: bystander, chapterID: chapter, language } } };
      port.client = fakeClient(db, bystander, { readState: true });
      await screen!.rerender(h(PeerConversationRoute));
      await act(async () => { client!.hold!.release(); });
      expect(text()).not.toContain('New reply');
      expect(marks()).toHaveLength(0);
      expect(db.member_peer_messages.at(-1)?.read_at).toBeUndefined();
    });
  });

  it('shows the card after its message, and sends an attached form once, telling Messages', async () => {
    const db = database();
    const { subscribePeerConversations } = await import('../services/peerConversations');
    const told = vi.fn();
    const stop = subscribePeerConversations(told);
    // Card reads take message ids as the server issues them (uuids).
    const named = '00000000-0000-4000-8000-0000000000a1';
    db.member_peer_messages.push({ id: named, conversation_id: conversationID, sender_id: member, body: 'This is the form I filed.', created_at: '2026-11-17T21:05:00.000Z' });
    await open(officer, db, { server: '9189', namedItems: namedItems(db, ['ok'], { [named]: [form] }) });
    expect(screen!.container.querySelector('[data-testid="conversation-form-00000000-0000-4000-8000-000000000042"]')).not.toBeNull();
    expect(text()).not.toContain('Linked items could not be checked');
    await attachForm();
    expect(text()).toContain('Sharing this item grants no access.');
    await type(getExposed(screen!.container, 'Write to Rosa Delgado'), 'Here is the statement');
    await press(getExposed(screen!.container, 'Send message'));
    await settle();
    expect(itemSends()).toHaveLength(1);
    expect(itemSends()[0]?.args).toMatchObject({ p_source_kind: 'peer', p_conversation_id: conversationID, p_body: 'Here is the statement', p_item_kind: 'form', p_item_id: form.id, p_selected_hat: 'member' });
    expect(text()).toContain('Here is the statement');
    expect(text()).not.toContain('Sharing this item grants no access.');
    expect(told).toHaveBeenCalled();
    stop();
  });

  it('keeps the item with no Remove after an unconfirmed send, and retries under the same key', async () => {
    const db = database();
    await open(officer, db, { server: '9189', namedItems: namedItems(db, ['lost', 'ok']) });
    await attachForm();
    await type(getExposed(screen!.container, 'Write to Rosa Delgado'), 'Please check this');
    await press(getExposed(screen!.container, 'Send message'));
    await settle();
    expect(text()).toContain('We could not confirm that your message was sent.');
    expect(() => getExposed(screen!.container, 'Remove attached item: Issue statement')).toThrow();
    await press(getExposed(screen!.container, 'Retry'));
    await settle();
    const keys = itemSends().map((call) => (call.args as { p_operation_id?: string }).p_operation_id);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it('comes back with its item after the chat was left without an answer, and goes again under the same key (#17151)', async () => {
    const db = database();
    const person = { mode: 'authenticated', session: { user: { id: officer } }, organizationID: 'org-tamarack', dashboard: { member: { chapterID: chapter } } } as Parameters<typeof syncResumeDraftContext>[0];
    syncResumeDraftContext(person);
    const sends = namedItems(db, ['lost', 'ok']);
    const keys: unknown[] = [];
    const server = (name: string, args: Record<string, unknown>) => {
      if (name !== 'send_conversation_named_item' || !('p_selected_hat' in args)) return sends(name, args);
      keys.push(args.p_operation_id);
      if (keys.length === 1) return { data: null, error: { code: '', message: 'TypeError: Network request failed' } };
      return sends(name, args);
    };
    await open(officer, db, { server: '9189', namedItems: server });
    await attachForm();
    await type(getExposed(screen!.container, 'Write to Rosa Delgado'), 'Please check this');
    await press(getExposed(screen!.container, 'Send message')); await settle();
    await screen!.unmount();
    await open(officer, db, { server: '9189', namedItems: server });
    expect((getExposed(screen!.container, 'Write to Rosa Delgado') as HTMLTextAreaElement).value).toBe('Please check this');
    expect(text()).toContain('Issue statement');
    await press(getExposed(screen!.container, 'Retry')); await settle();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  });

  it('says a refused item and lets it be removed, and shows a refused conversation closed', async () => {
    const db = database();
    await open(officer, db, { server: '9189', namedItems: namedItems(db, ['item', 'conversation']) });
    await attachForm();
    await type(getExposed(screen!.container, 'Write to Rosa Delgado'), 'Look at this');
    await press(getExposed(screen!.container, 'Send message'));
    await settle();
    expect(text()).toContain('This item is no longer available to you. Remove it or retry after checking your access.');
    await press(getExposed(screen!.container, 'Remove attached item: Issue statement'));
    expect(text()).not.toContain('This item is no longer available to you.');
    await attachForm();
    await press(getExposed(screen!.container, 'Send message'));
    await settle();
    expect(text()).toContain('This conversation is closed. You can still read it.');
  });

  it('keeps a form that was attached after a plain lost message was put back, when the chat shows the plain one (#17151)', async () => {
    const person = { mode: 'authenticated', session: { user: { id: officer } }, organizationID: 'org-tamarack', dashboard: { member: { chapterID: chapter } } } as Parameters<typeof syncResumeDraftContext>[0];
    try {
      const db = database();
      syncResumeDraftContext(person);
      await open(officer, db, { server: '9189', namedItems: namedItems(db, []), dropSends: 1 });
      await type(getExposed(screen!.container, 'Write to Rosa Delgado'), 'Please check this');
      await press(getExposed(screen!.container, 'Send message')); await settle();
      await screen!.unmount();
      await open(officer, db, { server: '9189', namedItems: namedItems(db, []) });
      await attachForm();
      db.member_peer_messages.push({ id: 'late', conversation_id: conversationID, sender_id: officer, body: 'Please check this', created_at: '2026-11-18T23:40:00.000Z' });
      // Another page in front and back: the sheet is gone and the chat is read again.
      for (const focused of [false, true]) { port.focused = focused; await screen!.rerender(h(PeerConversationRoute)); await settle(); }
      expect((getExposed(screen!.container, 'Write to Rosa Delgado') as HTMLTextAreaElement).value).toBe('Please check this');
      getExposed(screen!.container, 'Remove attached item: Issue statement');
      expect(text()).not.toContain('could not confirm');
    } finally { port.focused = true; syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null }); }
  });

  // #16797: the same words went plain and with a form, and neither was answered.
  describe.each<['ios' | 'android', boolean]>([['ios', false], ['android', false], ['ios', true], ['android', true]])('the same words lost plain and with a form on %s (left meanwhile %s)', (os, left) => {
    const words = 'Please check this';
    const field = () => getExposed(screen!.container, 'Write to Rosa Delgado') as HTMLTextAreaElement;
    const tap = async (label: string) => { await press(getExposed(screen!.container, label)); await settle(); };
    const mine = (db: Db) => db.member_peer_messages.filter((row) => row.body === words);
    const plainID = '00000000-0000-4000-8000-0000000000b1';
    let cards: Record<string, unknown[]>;
    let cardsFail: boolean;
    let formKeys: unknown[];
    let store: (db: Db, kind: 'plain' | 'form') => void;
    const server = (db: Db) => {
      const answers = namedItems(db, [], cards);
      let first = true;
      return (name: string, args: Record<string, unknown>) => {
        if (name === 'read_conversation_named_items' && cardsFail) return { data: null, error: { code: '', message: 'TypeError: Network request failed' } };
        if (name !== 'send_conversation_named_item') return answers(name, args);
        formKeys.push(args.p_operation_id);
        if (first) { first = false; return { data: null, error: { code: '', message: 'TypeError: Network request failed' } }; }
        return answers(name, args);
      };
    };
    // Both are lost; then the chat is read again, with what reached the server by then.
    const loseBoth = async (stored: 'plain' | 'form' | null) => {
      cards = {}; cardsFail = false; formKeys = [];
      store = (db, kind) => {
        const id = kind === 'plain' ? plainID : '00000000-0000-4000-8000-0000000000b2';
        db.member_peer_messages.push({ id, conversation_id: conversationID, sender_id: officer, body: words, created_at: '2026-11-18T23:40:00.000Z' });
        if (kind === 'form') cards[id] = [form];
      };
      const db = database();
      syncResumeDraftContext({ mode: 'authenticated', session: { user: { id: officer } }, organizationID: 'org-tamarack', dashboard: { member: { chapterID: chapter } } } as Parameters<typeof syncResumeDraftContext>[0]);
      const answers = server(db);
      await open(officer, db, { server: '9189', namedItems: answers, dropSends: 1 });
      await type(field(), words);
      await tap('Send message');
      await attachForm();
      await tap('Retry');
      expect(formKeys).toHaveLength(1);
      expect(unconfirmedMessagesWait()).toBe(true);
      if (stored) store(db, stored);
      if (left) { await screen!.unmount(); await open(officer, db, { server: '9189', namedItems: answers }); } else await readAgain();
      return db;
    };
    it('says nothing of a stored message while the chat opens and its cards are still read', async () => {
      cards = {}; cardsFail = false; formKeys = [];
      const db = database();
      syncResumeDraftContext({ mode: 'authenticated', session: { user: { id: officer } }, organizationID: 'org-tamarack', dashboard: { member: { chapterID: chapter } } } as Parameters<typeof syncResumeDraftContext>[0]);
      const answers = server(db);
      let held: Promise<void> | null = null;
      const slow = (name: string, args: Record<string, unknown>) => (name === 'read_conversation_named_items' && held ? held.then(() => answers(name, args)) as never : answers(name, args));
      await open(officer, db, { server: '9189', namedItems: slow, dropSends: 1 });
      await type(field(), words);
      await tap('Send message');
      db.member_peer_messages.push({ id: plainID, conversation_id: conversationID, sender_id: officer, body: words, created_at: '2026-11-18T23:40:00.000Z' });
      await screen!.unmount();
      let release = () => {};
      held = new Promise((done) => { release = done; });
      await open(officer, db, { server: '9189', namedItems: slow });
      expect(text()).toContain(words);
      const quiet = () => { expect(text()).not.toMatch(/We couldn’t confirm|We could not confirm/); expect(field().value).toBe(''); };
      quiet();
      await act(async () => { release(); });
      await settle();
      quiet();
      expect(unconfirmedMessagesWait()).toBe(false);
    });
    it('ends a plain message that is stored although its cards cannot be read, when the words went only once', async () => {
      cards = {}; cardsFail = true; formKeys = [];
      const db = database();
      syncResumeDraftContext({ mode: 'authenticated', session: { user: { id: officer } }, organizationID: 'org-tamarack', dashboard: { member: { chapterID: chapter } } } as Parameters<typeof syncResumeDraftContext>[0]);
      const answers = server(db);
      await open(officer, db, { server: '9189', namedItems: answers, dropSends: 1 });
      await type(field(), words);
      await tap('Send message');
      db.member_peer_messages.push({ id: plainID, conversation_id: conversationID, sender_id: officer, body: words, created_at: '2026-11-18T23:40:00.000Z' });
      if (left) { await screen!.unmount(); await open(officer, db, { server: '9189', namedItems: answers }); } else await readAgain();
      expect(field().value).toBe('');
      expect(text()).not.toMatch(/We couldn’t confirm|We could not confirm/);
      expect(unconfirmedMessagesWait()).toBe(false);
    });
    const readAgain = async () => { for (const focused of [false, true]) { port.focused = focused; await screen!.rerender(h(PeerConversationRoute)); await settle(); } };
    beforeEach(() => { setPlatform(os); });
    afterEach(() => { port.focused = true; syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null }); });

    it('keeps the form, not confirmed, when only the plain one is stored, and Retry sends it once', async () => {
      const db = await loseBoth('plain');
      expect(field().value).toBe(words);
      expect(text()).toContain('We could not confirm that your message was sent.');
      expect(text()).toContain('Issue statement');
      expect(text()).not.toContain('Message sent.');
      await tap('Retry');
      expect(formKeys).toHaveLength(2);
      expect(formKeys[1]).toBe(formKeys[0]);
      expect(mine(db)).toHaveLength(2);
      expect(field().value).toBe('');
      expect(text()).not.toContain('confirm that your message');
      expect(unconfirmedMessagesWait()).toBe(false);
    });

    it('names the plain one when only the form is stored', async () => {
      await loseBoth('form');
      expect(unconfirmedMessagesWait()).toBe(true);
      // Left: nothing stood in the field, so the plain one is in it again. Else it is named above.
      if (left) expect(field().value).toBe(words); else { expect(field().value).toBe(''); await tap('Put it back'); }
      expect(field().value).toBe(words);
      expect(text()).toContain('We could not confirm that your message was sent.');
      expect(() => getExposed(screen!.container, 'Remove attached item: Issue statement')).toThrow();
    });

    it('stays not confirmed when its form is no longer theirs to see, and Retry is refused', async () => {
      const db = await loseBoth(null);
      store(db, 'plain');
      await readAgain();
      if (left) await tap('Put it back');
      const usual = client!.rpc;
      client!.rpc = (async (name: string, args: Record<string, unknown>) => (name === 'send_conversation_named_item'
        ? { data: null, error: { code: '42501', message: 'item unavailable' } } : usual(name, args))) as never;
      await tap('Retry');
      expect(text()).toContain('We could not confirm that your message was sent.');
      expect(text()).not.toContain('This item is no longer available to you.');
      expect(mine(db)).toHaveLength(1);
    });

    it('says sent of neither while it cannot be read which one is stored', async () => {
      const db = await loseBoth(null);
      cardsFail = true;
      store(db, 'plain');
      await readAgain();
      expect(text()).not.toContain('Message sent.');
      expect(unconfirmedMessagesWait()).toBe(true);
      expect(field().value).toBe(words);
      cardsFail = false;
      store(db, 'form');
      await readAgain();
      expect(field().value).toBe('');
      expect(unconfirmedMessagesWait()).toBe(false);
    });
  });
});

// Two clients share only server rows. The row counts messages, the other
// surfaces count conversations, and the sender never gets a read receipt.
async function expectPrivateCounts(peers: PeerConversation[], unread: number, language: 'en' | 'es') {
  const chats = unread ? 1 : 0;
  const rows = buildMessageInbox([], [], messageInboxCopy[language], language, false, peers);
  expect(rows).toMatchObject([{ id: conversationID, peer: true, unread }]);
  const sections = buildMessageSections(rows, { mentionedAt: null, stewardConversationID: null });
  expect(sections.find((section) => section.key === 'unread')?.items.length ?? 0).toBe(chats);
  expect(filterMessageInbox(rows, 'unread', '', language)).toHaveLength(chats);
  expect(countMessageFilters(rows).unread).toBe(chats);
  const computed = nativeInboxUnreadItemCount([], [], peers);
  expect(settleInboxUnreadBadge({ authenticated: true, status: 'ready', channelCount: 0, computed, lastSettled: null })).toBe(chats);
  expect(catchUpQueue(rows)).toHaveLength(chats);
  function Tile() {
    const tile = useCatchUpTile();
    return h('p', null, tile?.label, '|', tile?.count, '|', tile?.spokenCount);
  }
  const value = { items: peers, pending: false, failed: false, reload: vi.fn() };
  const tile = await render(h(PeerInbox.Provider, { value }, h(Tile)));
  try {
    const spoken = language === 'es'
      ? (chats ? 'Ponerse al día|1|1 conversación sin leer' : 'Ponerse al día|0|0 conversaciones sin leer')
      : (chats ? 'Catch up|1|1 unread conversation' : 'Catch up|0|0 unread conversations');
    expect(tile.container.textContent).toBe(spoken);
  } finally {
    await tile.unmount();
  }
}

type Phone = 'ios' | 'android';
it.each<[Phone, Phone, 'en' | 'es']>([['ios', 'android', 'en'], ['android', 'ios', 'es']])(
  'keeps a private chat in sync from %s to %s after opening, marking unread and reloading (%s)',
  async (first, second, language) => {
    const db = database();
    db.member_peer_messages.push(
      { ...db.member_peer_messages[0], id: 'member-2', created_at: '2026-11-17T21:01:00Z', body: 'Second question' },
      { ...db.member_peer_messages[0], id: 'officer-1', sender_id: officer, created_at: '2026-11-17T21:02:00Z', body: 'My reply' },
    );
    const other = fakeClient(db, officer, { readState: true });
    const reload = async (phone: typeof other) => peerConversationsFrom((await phone.rpc('list_reward_peer_contact')).data);
    port.app = { mode: 'authenticated', memberLanguage: language, dashboard: { conversations: [] } };
    setPlatform(second);
    await expectPrivateCounts(await reload(other), 2, language);
    setPlatform(first);
    await open(officer, db, { readState: true, language });
    await expectPrivateCounts(await loadMyPeerConversations(), 0, language);
    await screen!.unmount(); screen = null;

    setPlatform(second);
    await expectPrivateCounts(await reload(other), 0, language);
    const session = { user: { id: officer }, access_token: 'second-phone' } as Session;
    port.client = Object.assign(other, { auth: { getSession: async () => ({ data: { session } }) } });
    expect(await markMyPeerConversationRead(session, conversationID, 'unread')).toBe(1);
    expect(db.member_peer_messages.filter((row) => row.sender_id === member && !row.read_at).map((row) => row.id)).toEqual(['member-2']);
    await expectPrivateCounts(await loadMyPeerConversations(), 1, language);
    setPlatform(first);
    await expectPrivateCounts(await reload(client!), 1, language);
    await open(officer, db, { readState: true, language });
    await expectPrivateCounts(await reload(other), 0, language);

    const [sender] = await reload(fakeClient(db, member, { readState: true }));
    expect(sender?.unreadCount).toBe(1);
    for (const message of sender!.messages.filter((row) => row.sentByMe)) {
      expect(message).not.toHaveProperty('read_at');
      expect(message).not.toHaveProperty('readAt');
      expect(message).not.toHaveProperty('unread');
    }
  },
);

describe.each<[Phone, 'en' | 'es']>([['ios', 'en'], ['android', 'es']])('private read notices on %s (%s)', (os, language) => {
  const markNotice = language === 'es'
    ? 'No pudimos confirmar si el chat se marcó como leído. Lo comprobaremos cuando se actualice el chat.'
    : 'We could not confirm whether this chat was marked as read. We’ll check again when the chat updates.';
  const reloadNotice = language === 'es' ? 'Se muestran los mensajes que se cargaron antes' : 'Showing the messages that loaded earlier';
  const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  beforeEach(() => {
    setPlatform(os);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('distinguishes a refused mark from a failed refresh and clears after a confirmed retry', async () => {
    const db = database();
    let failList = false;
    const options = {
      language, readState: true, failRead: true,
      namedItems: (name: string) => name === 'list_reward_peer_contact' && failList ? { data: null, error: { code: '57014' } } : null,
    };
    await open(officer, db, options);
    expect(text()).toContain(markNotice);
    expect(text()).not.toContain(reloadNotice);
    expect(text()).toContain('file an issue');
    failList = true;
    await tick();
    expect(text()).toContain(reloadNotice);
    expect(text()).not.toContain(markNotice);
    failList = false;
    await tick();
    expect(text()).toContain(markNotice);
    expect(text()).not.toContain(reloadNotice);
    options.failRead = false;
    await tick();
    expect(db.member_peer_messages[0]?.read_at).toBeTruthy();
    expect(text()).not.toContain(markNotice);
    expect(text()).not.toContain(reloadNotice);
  });

  it('reports a lost acknowledgement without claiming the chat is unread, then trusts the next list', async () => {
    const db = database();
    await open(officer, db, { language, readState: true, namedItems: (name) => {
      if (name !== 'mark_peer_conversation_read') return null;
      db.member_peer_messages[0]!.read_at = '2026-11-18T23:20:00Z';
      return { data: null, error: { message: 'Lost reply' } };
    } });
    expect(text()).toContain(markNotice);
    expect(text()).not.toContain(reloadNotice);
    await tick();
    expect(text()).not.toContain(markNotice);
    expect(client!.calls.filter((call) => call.name === 'mark_peer_conversation_read')).toHaveLength(1);
  });

  it('keeps a recovered chat current when an older reload fails late', async () => {
    const db = database();
    await open(officer, db, { language, readState: true });
    const rpc = client!.rpc.bind(client!);
    let rejectList!: () => void;
    let hold = true;
    client!.rpc = (name, args) => {
      if (hold && name === 'list_reward_peer_contact') {
        hold = false;
        return new Promise((resolve) => { rejectList = () => resolve({ data: null, error: { code: '57014' } }); });
      }
      return rpc(name, args);
    };
    await tick();
    db.member_peer_messages.push({ ...db.member_peer_messages[0], id: 'new', body: 'New reply', read_at: null });
    await tick();
    await act(async () => { rejectList(); });
    expect(text()).toContain('New reply');
    expect(text()).not.toContain(markNotice);
    expect(text()).not.toContain(reloadNotice);
  });

  it('ignores a late mark refusal after a newer list confirms zero', async () => {
    const db = database();
    db.member_peer_messages[0]!.read_at = '2026-11-18T23:20:00Z';
    await open(officer, db, { language, readState: true });
    const rpc = client!.rpc.bind(client!);
    let refuse!: () => void;
    client!.rpc = (name, args) => name === 'mark_peer_conversation_read'
      ? new Promise((resolve) => { refuse = () => resolve({ data: null, error: { code: '57014' } }); })
      : rpc(name, args);
    db.member_peer_messages[0]!.read_at = null;
    await tick();
    db.member_peer_messages[0]!.read_at = '2026-11-18T23:21:00Z';
    await tick();
    await act(async () => { refuse(); });
    expect(text()).not.toContain(markNotice);
    expect(text()).not.toContain(reloadNotice);
  });
});

// #13650: opening a private chat marks it read for the person reading it, on
// every device, under the screen's own session; a chat with nothing unread
// writes nothing, and a failed mark leaves the chat readable.
describe.each<'ios' | 'android'>(['ios', 'android'])('a private chat\'s read state, on %s', (os) => {
  beforeEach(() => { setPlatform(os); });
  const marks = () => client!.calls.filter((call) => call.name === 'mark_peer_conversation_read');

  it('neither reveals nor marks a pending chat after the reader changes', async () => {
    const db = database();
    const original = fakeClient(db, officer, { readState: true });
    original.holdNextList = true;
    const signIn = (id: string, phone: typeof original) => {
      const session = { user: { id }, access_token: `token-${id}` };
      port.signedIn = id;
      port.app = { mode: 'authenticated', session, organizationID: 'org-tamarack', dashboard: { member: { id, chapterID: chapter, language: 'en' } } };
      port.client = Object.assign(phone, { auth: { getSession: async () => ({ data: { session } }) } });
    };
    signIn(officer, original);
    screen = await render(h(PeerConversationRoute));
    await settle();
    expect(original.hold).not.toBeNull();
    const next = fakeClient(db, bystander, { readState: true });
    signIn(bystander, next);
    await screen.rerender(h(PeerConversationRoute));
    await act(async () => { original.hold!.release(); });
    await settle();
    expect(text()).not.toContain('Rosa Delgado');
    expect(text()).not.toContain('file an issue');
    expect([...original.calls, ...next.calls].filter((call) => call.name.startsWith('mark_peer_'))).toEqual([]);
    expect(db.member_peer_messages[0]?.read_at).toBeUndefined();
  });

  it('marks the chat read when it opens, for the reader only', async () => {
    const db = database();
    await open(officer, db, { readState: true });
    await settle();
    expect(marks()).toEqual([{ name: 'mark_peer_conversation_read', args: { p_conversation_id: conversationID } }]);
    expect(port.capturedFor).toContain(officer);
    expect(db.member_peer_messages[0]).toMatchObject({ sender_id: member, read_at: '2026-11-18T23:20:00.000Z' });
    await screen!.unmount(); screen = null;
    await open(member, db, { readState: true });
    await settle();
    expect(marks()).toEqual([]);
  });

  it('keeps a shared demo read inside this visit', async () => {
    const db = database();
    await open(officer, db, { practice: true, readState: true });
    expect(marks()).toHaveLength(0);
    expect(db.member_peer_messages[0]!.read_at).toBeUndefined();
    const visit = port.app.sharedDemoVisit as NonNullable<ReturnType<typeof useSharedDemoVisit>>;
    expect(Object.values(visit.choices)).toContain('read');
  });

  it('does not mark an obscured chat read until it comes into view', async () => {
    port.focused = false;
    try {
      await open(officer, database(), { readState: true });
      expect(marks()).toHaveLength(0);
    } finally {
      port.focused = true;
    }
    await screen!.rerender(h(PeerConversationRoute));
    await settle();
    expect(marks()).toHaveLength(1);
  });

  it('writes nothing against a server that keeps no read state', async () => {
    await open(officer, database(), { server: 'today' });
    await settle();
    expect(marks()).toEqual([]);
  });

  it('keeps the chat readable when marking it fails', async () => {
    const db = database();
    await open(officer, db, { readState: true, failRead: true });
    await settle();
    expect(marks()).toHaveLength(1);
    expect(db.member_peer_messages[0]!.read_at).toBeUndefined();
    expect(text()).toContain('Can you help me file an issue about the new shift schedule?');
  });
});

// Ledger 1834: on a 320dp phone at font scale 2.0, unconditional scrollToEnd on
// a short 1-message Spanish peer conversation scrolled the screen down ~140dp
// so "Solo la pueden leer tú y Alex Ramirez" and the timestamp sat directly
// behind the floating PinnedHeader. A short thread whose newest message already
// fits on the first screen stays at the top; a longer thread still opens at its
// newest message, and sending a new message still scrolls to the end.
describe('peer conversation open position (ledger 1834)', () => {
  afterEach(() => {
    port.viewportHeight = 718.2;
    port.bottomInset = 24;
    port.scrollToEnd.mockReset();
    port.onContentHeight = null;
    port.onMessagesLayout = null;
  });

  const layouts: readonly ('content-first' | 'messages-first')[] = ['content-first', 'messages-first'];
  const languages: readonly ('en' | 'es')[] = ['en', 'es'];

  for (const language of languages) {
    for (const order of layouts) {
      it(`keeps a short thread at the top so the privacy notice stays below the floating header (${language}, ${order})`, async () => {
        port.scrollToEnd.mockReset();
        const db = database();
        await open(member, db, { language });
        // Pixel 10a 320dp @ fontScale 2.0 measurements: viewport 718.2dp,
        // bottomInset 24dp, messages y=247.7..478.8dp (< 694.2dp).
        await act(async () => {
          if (order === 'content-first') {
            port.onContentHeight?.(858);
            port.onMessagesLayout?.({ nativeEvent: { layout: { y: 247.7, height: 231.1 } } });
          } else {
            port.onMessagesLayout?.({ nativeEvent: { layout: { y: 247.7, height: 231.1 } } });
            port.onContentHeight?.(858);
          }
        });
        expect(port.scrollToEnd).not.toHaveBeenCalled();
        expect(text()).toContain(language === 'es' ? 'solo la pueden leer tú y Marcus Webb' : 'only you and Marcus Webb can read it');
      });
    }

    it(`opens a long thread at its newest message (${language})`, async () => {
      port.scrollToEnd.mockReset();
      const db = database();
      await open(member, db, { language });
      await act(async () => {
        port.onContentHeight?.(1800);
        port.onMessagesLayout?.({ nativeEvent: { layout: { y: 247.7, height: 1200 } } });
      });
      expect(port.scrollToEnd).toHaveBeenCalledWith({ animated: false });
    });

    it(`scrolls to the end when a new message is sent in an already-open short thread (${language})`, async () => {
      port.scrollToEnd.mockReset();
      const db = database();
      await open(member, db, { language });
      await act(async () => {
        port.onMessagesLayout?.({ nativeEvent: { layout: { y: 247.7, height: 231.1 } } });
        port.onContentHeight?.(858);
      });
      expect(port.scrollToEnd).not.toHaveBeenCalled();
      const field = getExposed(screen!.container, language === 'es' ? 'Escribir a Marcus Webb' : 'Write to Marcus Webb');
      await type(field, 'Following up now');
      await press(getExposed(screen!.container, language === 'es' ? 'Enviar mensaje' : 'Send message'));
      await settle();
      await act(async () => {
        port.onContentHeight?.(980);
      });
      expect(port.scrollToEnd).toHaveBeenCalledWith({ animated: false });
    });
  }

  it.each<'ios' | 'android'>(['ios', 'android'])('waits for fresh layout after a privacy cover on %s, even with the same newest message', async (os) => {
    setPlatform(os);
    port.scrollToEnd.mockReset();
    await open(member, database());
    const longThread = { nativeEvent: { layout: { y: 248, height: 1200 } } };
    port.onMessagesLayout?.(longThread);
    port.onContentHeight?.(1800);
    expect(port.scrollToEnd).toHaveBeenCalledTimes(1);

    port.app.privacyCovered = true;
    await screen!.rerender(h(PeerConversationRoute));
    expect(text()).not.toContain('Marcus Webb');
    client!.holdNextList = true;
    port.app.privacyCovered = false;
    await screen!.rerender(h(PeerConversationRoute));
    await settle();
    expect(port.onContentHeight).toBeNull();
    await act(async () => { client!.hold!.release(); });
    await settle();
    port.onContentHeight?.(1800);
    expect(port.scrollToEnd).toHaveBeenCalledTimes(1);
    port.onMessagesLayout?.(longThread);
    expect(port.scrollToEnd).toHaveBeenCalledTimes(2);
  });

  it('bounds the privacy notice row inside page gutters so the lock icon never spills off 320dp margins', async () => {
    const { readFileSync } = await import('node:fs');
    const { dirname, resolve } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const peerSource = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../app/peer-conversation/[id].tsx'), 'utf8');
    expect(peerSource).toContain("audience: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%' }");
    expect(peerSource).toContain("audienceText: { flexShrink: 1, fontSize: 12, lineHeight: 17, ...typeface.bodyMedium, textAlign: 'center' }");
  });
});

// #15526: a PIN session is asked for the password; the page is drawn again.
describe('a private reply, through the password sign-in', () => {
  afterEach(forgetPasswordSignIn);
  const words = 'I can come on Thursday after my shift.';
  const field = () => screen!.container.querySelector('textarea');
  const again = async () => { await passwordSignIn(() => screen!.unmount()); await open(member, database()); };
  const send = async () => { await press(getExposed(screen!.container, 'Send message')); await settle(); };

  it('is back in its own conversation, once', async () => {
    await open(member, database());
    await type(field()!, words);
    await again();
    expect(field()?.value).toBe(words);
    await screen!.unmount();
    await open(member, database());
    expect(field()?.value).toBe('');
  });
  it('is back after the refusal that asked for the password', async () => {
    await open(member, database());
    const rpc = client!.rpc.bind(client);
    client!.rpc = async (name, args) => (name === 'send_reward_peer_message' ? { data: null, error: { code: '42501', message: 'step-up required' } } : rpc(name, args));
    await type(field()!, words);
    await send();
    await again();
    expect(field()?.value).toBe(words);
  });
  it.each<ServerOptions>([{ loseAnswers: 1 }, {}])('is not back as unsent after a send that may be or is saved (%o)', async (options) => {
    const db = database();
    await open(member, db, options);
    await type(field()!, words);
    await send();
    expect(db.member_peer_messages).toHaveLength(2);
    await again();
    expect(field()?.value).toBe('');
  });
});

// Back closes the screen: half-written words wait for the person's return
// (src/lib/leftWords.ts has the rules every conversation shares).
describe.each<'ios' | 'android'>(['ios', 'android'])('a half-written private message after Back on %s', (os) => {
  type HolderApp = Parameters<typeof syncResumeDraftContext>[0];
  const signedOut = { mode: 'signedOut', session: null, organizationID: null };
  const words = 'I can come on Thursday aft';
  const field = () => screen!.container.querySelector('textarea');
  // The provider judges the person before any screen draws.
  const enter = async (caller: string, db: Db, options?: Parameters<typeof open>[2]) => {
    syncResumeDraftContext({ mode: 'authenticated', session: { user: { id: caller } }, organizationID: 'org-tamarack', dashboard: { member: { chapterID: chapter } } } as HolderApp);
    await open(caller, db, options);
  };
  const back = async () => { await screen!.unmount(); };
  beforeEach(() => { setPlatform(os); });
  afterEach(() => { syncResumeDraftContext(signedOut); });

  it('is in the field again, and never for the other person or after a sign-out', async () => {
    const db = database();
    await enter(member, db);
    await type(field()!, words);
    await back();
    await enter(member, db);
    expect(field()?.value).toBe(words);
    await back();
    await enter(officer, db);
    expect(field()?.value).toBe('');
    await back();
    await enter(member, db);
    expect(field()?.value).toBe('');
    await type(field()!, words);
    await back();
    syncResumeDraftContext(signedOut);
    await enter(member, db);
    expect(field()?.value).toBe('');
  });

  it('can be let go when the conversation was closed meanwhile', async () => {
    const db = database();
    await enter(member, db, { server: '9189' });
    await type(field()!, words);
    await back();
    db.blocks.push({ blocker: officer, blocked: member });
    await enter(member, db, { server: '9189' });
    expect(field()).toBeNull();
    expect(text()).toContain(words);
    await press(getExposed(screen!.container, 'Dismiss'));
    await back(); await enter(member, db, { server: '9189' });
    expect(text()).not.toContain(words);
  });

  it.each<[string, ServerOptions]>([['sent', {}], ['sent without an answer', { loseAnswers: 1 }]])('is not there again once it was %s', async (_state, options) => {
    const db = database();
    await enter(member, db, options);
    await type(field()!, words);
    await press(getExposed(screen!.container, 'Send message')); await settle();
    expect(db.member_peer_messages).toHaveLength(2);
    await back();
    await enter(member, db);
    expect(field()?.value).toBe('');
  });

  // Record 17151: a message whose answer never came is not gone with the chat.
  const sent = (db: Db) => db.member_peer_messages.filter((row) => row.body === words);
  const sendKeys = () => client!.calls.filter((call) => call.name === 'send_reward_peer_message').map((call) => (call.args as { p_operation_id?: string }).p_operation_id);
  const press17151 = async (label: string) => { await press(getExposed(screen!.container, label)); await settle(); };
  const sendAndLeave = async (db: Db, options: ServerOptions & { language?: 'en' | 'es' }) => {
    await enter(member, db, options);
    await type(field()!, words);
    await press17151(options.language === 'es' ? 'Enviar mensaje' : 'Send message');
    const key = sendKeys()[0];
    await back();
    return key;
  };

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'We could not confirm that your message was sent.', 'Retry', 'Discard'], ['es', 'No pudimos confirmar que', 'Reintentar', 'Descartar'],
  ])('is there again, not confirmed, when it was never answered, and Retry sends it once under its key (%s)', async (language, line, retry, discard) => {
    const db = database();
    const key = await sendAndLeave(db, { dropSends: 1, language });
    port.bringIntoView.mockClear();
    expect(sent(db)).toHaveLength(0);
    await enter(member, db, { language });
    expect(field()?.value).toBe(words);
    expect(text()).toContain(line);
    getExposed(screen!.container, discard);
    // The page brings its end onto the screen: the buttons and the field (SendWarning).
    await vi.waitFor(() => expect(port.bringIntoView).toHaveBeenCalled());
    expect(port.bringIntoView.mock.calls.at(-1)?.[0]?.atEnd?.()).toBe(true);
    await press17151(retry);
    expect(sendKeys()).toEqual([key]);
    expect(sent(db)).toHaveLength(1);
    expect(field()?.value).toBe('');
    await back(); await enter(member, db, { language });
    expect(field()?.value).toBe('');
    expect(text()).not.toContain(line);
  });

  it('is never stored twice when it lands between the return and Retry', async () => {
    const db = database();
    const key = await sendAndLeave(db, { dropSends: 1 });
    await enter(member, db);
    db.member_peer_messages.push({ id: 'late', conversation_id: conversationID, sender_id: member, body: words, created_at: '2026-11-18T23:30:00.000Z', send_operation_id: key });
    await press17151('Retry');
    expect(sent(db)).toHaveLength(1);
    expect(field()?.value).toBe('');
  });

  it('ends with Discard, and the same words are a new message then', async () => {
    const db = database();
    const key = await sendAndLeave(db, { dropSends: 1 });
    await enter(member, db);
    await press17151('Discard');
    expect(field()?.value).toBe('');
    await back(); await enter(member, db);
    expect(field()?.value).toBe('');
    expect(text()).not.toContain(words);
    await type(field()!, words);
    await press17151('Send message');
    expect(sendKeys()).not.toContain(key);
  });

  it('is never there for the other person, in another conversation or after a sign-out', async () => {
    const db = database();
    db.member_peer_conversations.push({ id: 'other-chat', chapter_id: chapter, user_low: member, user_high: bystander, updated_at: '2026-11-17T21:00:00.000Z' });
    await sendAndLeave(db, { dropSends: 1 });
    port.params = { id: 'other-chat' };
    await enter(member, db);
    expect(field()?.value).toBe(''); expect(text()).not.toContain(words);
    await back();
    port.params = { id: conversationID };
    await enter(officer, db);
    expect(field()?.value).toBe(''); expect(text()).not.toContain(words);
    await back(); await enter(member, db);
    expect(field()?.value).toBe('');
    await back();
    await sendAndLeave(db, { dropSends: 1 });
    syncResumeDraftContext(signedOut);
    await enter(member, db);
    expect(field()?.value).toBe(''); expect(text()).not.toContain(words);
  });

  it('stays hidden while the session is checked', async () => {
    const db = database();
    await sendAndLeave(db, { dropSends: 1 });
    port.app = { ...port.app, mode: 'booting' };
    syncResumeDraftContext({ mode: 'booting', session: { user: { id: member } }, organizationID: null } as HolderApp);
    screen = await render(h(PeerConversationRoute)); await settle();
    expect(screen!.container.innerHTML).not.toContain(words);
  });

  it.each<['en' | 'es', string, string]>([['en', 'We couldn’t confirm that this message was sent.', 'Discard'], ['es', 'No pudimos confirmar que se envió este mensaje.', 'Descartar']])('says that the conversation was closed meanwhile and keeps the words to copy (%s)', async (language, line, discard) => {
    const db = database();
    await sendAndLeave(db, { dropSends: 1, server: '9189', language });
    db.blocks.push({ blocker: officer, blocked: member });
    await enter(member, db, { server: '9189', language });
    expect(field()).toBeNull();
    expect(text()).toContain(line); expect(text()).toContain(words);
    expect(text()).toContain(language === 'es' ? 'Esta conversación está cerrada' : 'This conversation is closed');
    await press17151(discard);
    expect(text()).not.toContain(words);
  });

  it('is named while the conversation cannot be read', async () => {
    const db = database();
    await sendAndLeave(db, { dropSends: 1 });
    syncResumeDraftContext(port.app as HolderApp);
    client!.unreadable = true;
    screen = await render(h(PeerConversationRoute)); await settle();
    expect(text()).toContain('Conversation unavailable');
    expect(text()).toContain(words);
  });

  it('was refused after the chat was left: the words come back and say so', async () => {
    const db = database();
    await enter(member, db, { failSend: true });
    client!.holdNextSend = true;
    await type(field()!, words);
    await press17151('Send message');
    const held = client!.hold!;
    await back();
    // Before another chapter opens: on its way it is not confirmed yet, refused it is unsent words (#16797).
    expect([unsentWordsWait(), unconfirmedMessagesWait()]).toEqual([false, true]);
    await act(async () => { held.release(); }); await settle();
    expect([unsentWordsWait(), unconfirmedMessagesWait()]).toEqual([true, false]);
    await enter(member, db);
    expect(field()?.value).toBe(words);
    expect(text()).toContain('That message could not be sent. Your draft is still here.');
  });

  it('is on its way when the person is back, and is there once it was given up', async () => {
    const db = database();
    await enter(member, db, { dropSends: 1 });
    client!.holdNextSend = true;
    await type(field()!, words);
    await press17151('Send message');
    const held = client!.hold!;
    await back(); port.bringIntoView.mockClear(); await enter(member, db);
    expect(text()).toContain(`Your message “${words}” is still being sent.`);
    expect(field()?.value).toBe('');
    await vi.waitFor(() => expect(port.bringIntoView).toHaveBeenCalled());
    port.bringIntoView.mockClear();
    await act(async () => { held.release(); }); await settle();
    expect(text()).not.toContain('still being sent');
    expect(field()?.value).toBe(words);
    getExposed(screen!.container, 'Retry');
    // Somebody who stayed gets the buttons and the field on the screen too (seen on the Pixel).
    await vi.waitFor(() => expect(port.bringIntoView).toHaveBeenCalled());
    expect(port.bringIntoView.mock.calls.at(-1)?.[0]?.atEnd?.()).toBe(true);
  });

  it('is named beside other words, and can be put back once they are gone', async () => {
    const db = database();
    await enter(member, db, { dropSends: 1 });
    await type(field()!, words);
    await press17151('Send message');
    await type(field()!, 'Something else');
    await back(); await enter(member, db);
    expect(field()?.value).toBe('Something else');
    expect(text()).toContain(`We couldn’t confirm that your message “${words}” was sent.`);
    await press17151('Send message');
    await press17151('Put it back');
    expect(field()?.value).toBe(words);
    await press17151('Retry');
    expect(sent(db)).toHaveLength(1);
  });

  it('takes the same words as a new message once the chat showed the lost one', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const db = database();
      await enter(member, db, { loseAnswers: 1 });
      await type(field()!, words);
      await press17151('Send message');
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); }); await settle();
      expect(field()?.value).toBe('');
      expect(text()).toContain('Message sent.');
      await type(field()!, words);
      await press17151('Send message');
      expect(new Set(sendKeys()).size).toBe(2);
      expect(sent(db)).toHaveLength(2);
    } finally { vi.useRealTimers(); }
  });

  it('is kept when it was sent while the account was read again, also before that reading has ended', async () => {
    const db = database();
    const confirmed = { mode: 'authenticated', session: { user: { id: member } }, organizationID: 'org-tamarack', dashboard: { member: { chapterID: chapter } }, chapterMemberships: [{ chapterID: chapter, selected: true }] };
    const again = { ...confirmed, resumeDraftReads: { dashboard: false, memberships: false, staff: false } } as HolderApp;
    await enter(member, db, { dropSends: 1 });
    syncResumeDraftContext(again);
    await type(field()!, words);
    await press17151('Send message');
    await back();
    await open(member, db);
    expect(field()?.value).toBe(words);
    expect(text()).toContain('We could not confirm that your message was sent.');
    await back(); await enter(member, db);
    expect(field()?.value).toBe(words);
    await press17151('Discard');
    await back(); await enter(member, db);
    expect(field()?.value).toBe('');
  });

  // #17153: the page says to clear the field first, so that must not end the message.
  it.each([false, true])('can be put back after its words were changed and the field was cleared (left first %s)', async (leftFirst) => {
    const db = database();
    await enter(member, db, { dropSends: 1 });
    await type(field()!, words);
    await press17151('Send message');
    const key = sendKeys()[0];
    if (leftFirst) { await back(); await enter(member, db); expect(field()?.value).toBe(words); }
    await type(field()!, `${words}ernoon`);
    expect(text()).toContain('To put it back, first send or clear the words in the field.');
    await type(field()!, '');
    await press17151('Put it back');
    expect(field()?.value).toBe(words);
    await press17151('Retry');
    expect(sendKeys().at(-1)).toBe(key);
    expect(sent(db)).toHaveLength(1);
  });
});
