import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert, AppState, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import { liveRegionOf } from '../testing/liveRegion';
import type { MemberConversationThread, MemberMessage } from '../models/member';

// REQ-UNIONGROUND-MESSAGES-ARCHIVE-RECENT-AND-MEMBER-ONLY-DELETE-20261206
// (#12620): phone parity for the per-person direct message archive window
// (10 for members, 25 for staff roles), Archived disclosure at the top with
// Bring back, member-only Archive beside Remove in the hold menu, member-only
// Remove with confirmation, steward unanswered-message rule,
// failure fallback with Try again (ledger 1634), shared demo isolation, and
// cross-account/session boundary safety.

const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  params: {} as Record<string, string>,
  loadThread: vi.fn(),
  rpc: vi.fn(),
  isCurrent: true,
  useRealMarks: false,
  supabaseClient: null as unknown,
  marks: { saved: new Set<string>(), reminded: new Set<string>(), ready: true, failed: false, savedOk: true, remindedOk: true, savedOrder: 0, remindedOrder: 0, retry: vi.fn() },
  holdMenus: [] as Array<{ id: string; label: string; destructive?: boolean; onPress: () => void }[]>,
  lastOnReact: null as ((kind: string) => void) | null,
  longPressHandlers: new Map<string, () => void>(),
  alertCalls: [] as Array<{ title: string; message?: string; buttons?: Array<{ text?: string; style?: string; onPress?: () => void }> }>,
  announcements: [] as string[],
  appStateListeners: new Set<(state: string) => void>(),
}));

vi.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
vi.mock('react-native', async () => {
  const actual = await import('../testing/reactNativeStandIn');
  return {
    ...actual,
    Pressable: (props: Parameters<typeof actual.Pressable>[0]) => {
      if (props.accessibilityLabel && props.onLongPress) {
        port.longPressHandlers.set(props.accessibilityLabel, props.onLongPress);
      }
      return actual.Pressable(props);
    },
    Alert: {
      alert: (title: string, message?: string, buttons?: Array<{ text?: string; style?: string; onPress?: () => void }>) => {
        port.alertCalls.push({ title, message, buttons });
      },
    },
    AccessibilityInfo: {
      ...actual.AccessibilityInfo,
      announceForAccessibility: (message: string) => {
        port.announcements.push(message);
      },
      // The shared queue speaks queued on iPhone (src/lib/announce.ts).
      announceForAccessibilityWithOptions: (message: string) => {
        port.announcements.push(message);
      },
    },
    AppState: {
      currentState: 'active',
      addEventListener: (_event: string, listener: (state: string) => void) => {
        port.appStateListeners.add(listener);
        return { remove: () => { port.appStateListeners.delete(listener); } };
      },
    },
  };
});
vi.mock('react-native-svg', () => { const Shape = () => null; return { default: Shape, Circle: Shape, Line: Shape, Path: Shape, Polygon: Shape, Rect: Shape }; });
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useLocalSearchParams: () => port.params, useRouter: () => ({ push: vi.fn() }), Redirect: () => null }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, Avatar: () => null, StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, ' ', body, action) };
});
vi.mock('../components/PinnedHeader', () => ({
  PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h('div', null, children),
  usePinnedHeaderChrome: () => null,
  useScreenNameAlreadySpoken: () => ({ duplicate: false, hiddenProps: {} }),
}));
vi.mock('../components/TopChrome', () => ({ TopRamp: () => null }));
vi.mock('../components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('../components/MessageHoldMenu', () => ({
  MessageHoldMenu: ({ anchor, items, onReact, onDismissed }: { anchor: unknown; items: Array<{ id: string; label: string; destructive?: boolean; onPress: () => void }>; onReact?: (kind: string) => void; onDismissed?: () => void }) => {
    if (!anchor) {
      if (onDismissed) queueMicrotask(onDismissed);
      return null;
    }
    port.holdMenus.push(items);
    port.lastOnReact = onReact ?? null;
    return h('div', { role: 'menu', 'aria-label': 'Hold menu' },
      items.map((item) => h('button', { key: item.id, 'data-destructive': item.destructive ? 'true' : undefined, 'aria-label': item.label, onClick: item.onPress }, item.label)),
    );
  },
}));
vi.mock('../components/WorkflowActions', async () => {
  const { NativeMessageActions } = await import('../components/NativeMessageActions');
  return {
    WorkflowActions: () => null,
    WorkflowMessageActions: (props: Parameters<typeof NativeMessageActions>[0] & { onSheetClose?: () => void }) => {
      const { onSheetClose: _unused, ...rest } = props;
      return h(NativeMessageActions, rest);
    },
  };
});
vi.mock('../components/MessageReactions', () => ({ ReactionCornerMark: () => null, reactionMarkLabel: () => '' }));
vi.mock('../components/MessageReplies', () => ({
  MessageReplies: () => null,
  parentMessageLabel: () => 'View parent message',
  replyCountLabel: (count: number) => `${count} replies`,
  useMessageReplyCounts: () => ({}),
}));
vi.mock('./SavedPulseCharts', () => ({ LiveChartMessage: () => null }));
type MessageMarksModule = typeof import('../lib/messageMarks');
vi.mock('../lib/messageMarks', async (original) => {
  const actual = await original<MessageMarksModule>();
  return {
    ...actual,
    useMessageMarks: (userId: string | undefined, scopeKey: string, ids: readonly string[], enabled: boolean) => {
      const real = actual.useMessageMarks(userId, scopeKey, ids, enabled && port.useRealMarks);
      return port.useRealMarks ? real : port.marks;
    },
  };
});
vi.mock('./guideLayers/staffGuidesData', () => ({ finishStaffGuide: vi.fn(), liveStaffGuideHat: () => null }));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => false, useScreenReaderKnownOff: () => true }));
type ConversationHistoryModule = typeof import('./useConversationHistory');
vi.mock('./useConversationHistory', async (original) => ({
  ...await original<ConversationHistoryModule>(),
  useConversationHistory: ({ thread }: { thread: MemberConversationThread | null }) => ({
    messages: thread?.messages ?? [], status: 'idle', hasEarlier: false, started: false, lastLoaded: 0, loadEarlier: vi.fn(),
  }),
}));
vi.mock('./prependAnchor', () => ({ usePrependAnchor: () => ({ laidOut: () => 'unchanged', scrolled: () => undefined }) }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user: { id: string } } | null) => ({
    ...stubSessionWriter(() => ({ rpc: port.rpc }), session?.user.id ?? 'signed-out'),
    isCurrent: async () => port.isCurrent,
    check: async () => (port.isCurrent ? 'current' : 'changed'),
  }),
  createCapturedSessionRpcClient: () => ({ rpc: vi.fn(async () => ({ data: null, error: null })) }),
  getSupabaseClient: () => port.supabaseClient,
  loadConversationThread: port.loadThread,
  loadEarlierConversationMessages: vi.fn(),
  markConversationRead: vi.fn(async () => undefined),
  sendMemberMessage: vi.fn(),
  sendStewardReply: vi.fn(),
}));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), light: vi.fn(), selection: vi.fn(), warning: vi.fn() } }));
vi.mock('../services/stewardDirectInbox', () => ({ nativeDirectAudience: () => (port.app.stewardAudience ? 'steward' : 'member') }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedStaffAccess: () => false, connectedWorkflowApi: () => null }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));

import { useSharedDemoVisit } from '../state/useSharedDemoVisit';
import ConversationScreen from '../../app/conversation/[id]';

const memberID = '1c4e7a90-3b2d-4f6e-8a1c-5d9b0e7f2a36';
const stewardID = '2d5f8b01-4c3e-4a7f-9b2d-6e0c1f8a3b47';
const msgID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (n: number) => new Date(Date.UTC(2026, 11, 1, 10, n)).toISOString();

function makeMessage(n: number, extra: Partial<MemberMessage> = {}): MemberMessage {
  const padded = String(n).padStart(2, '0');
  return {
    id: msgID(n),
    conversationID: 'conv-1',
    senderKind: 'member',
    senderName: 'Marcus Greene',
    body: `Message #${padded}`,
    readAt: at(n),
    createdAt: at(n),
    reactions: [],
    ...extra,
  };
}

function makeThread(messages: MemberMessage[], readerIsStaff = false): MemberConversationThread {
  return {
    conversation: {
      id: 'conv-1',
      ownerUserId: memberID,
      title: 'Campaign committee',
      initials: 'CS',
      createdAt: at(1),
      updatedAt: at(messages.length || 1),
      unreadCount: 0,
      latestMessage: messages.at(-1)?.body ?? null,
    },
    readerIsStaff,
    messages,
  };
}

let screen: Rendered | null = null;
const text = () => screen!.container.textContent ?? '';

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }
}

// How many times a screen reader was told these words (alone or in a batch).
function spokenCount(words: string): number {
  return port.announcements.filter((said) => said.includes(words)).length;
}

// The one element showing exactly these words.
function lineWith(words: string): Element {
  const line = [...screen!.container.querySelectorAll('*')].find((el) => el.children.length === 0 && el.textContent === words);
  expect(line, words).toBeTruthy();
  return line!;
}

async function openHoldMenuOn(bodySnippet: string) {
  const match = [...port.longPressHandlers.entries()].find(([label]) => label.includes(bodySnippet));
  expect(match, `onLongPress handler containing "${bodySnippet}"`).toBeTruthy();
  await act(async () => { match![1](); });
  await flush();
}

beforeEach(() => {
  port.params = { id: 'conv-1' };
  port.isCurrent = true;
  port.useRealMarks = false;
  port.supabaseClient = null;
  port.marks = { saved: new Set(), reminded: new Set(), ready: true, failed: false, savedOk: true, remindedOk: true, savedOrder: 0, remindedOrder: 0, retry: vi.fn() };
  port.holdMenus = [];
  port.lastOnReact = null;
  port.longPressHandlers.clear();
  port.alertCalls = [];
  port.announcements = [];
  port.appStateListeners.clear();
  port.app = {
    mode: 'authenticated',
    session: { user: { id: memberID } },
    sessionRestricted: false,
    authorizedRoles: [],
    organizationRoles: [],
    chapterRoles: [],
    organizationID: 'org-tamarack',
    memberLanguage: 'en',
    refresh: vi.fn(),
    dashboard: { member: { id: memberID, chapterID: 'chapter-a', language: 'en' } },
  };
  port.rpc.mockReset();
  port.loadThread.mockReset();
  // Default RPC mock: archive states + message action state + empty named items.
  port.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === 'get_member_message_archive_states') {
      return { data: { windowSize: 10, canArchive: true, states: [] }, error: null };
    }
    if (name === 'set_member_message_archived') {
      return { data: { messageId: args.p_message_id, state: args.p_archived ? 'archived' : 'restored' }, error: null };
    }
    if (name === 'get_member_message_actions') {
      return { data: { canEdit: true, saved: false, reminders: [], reactions: [] }, error: null };
    }
    if (name === 'redact_member_message') {
      return {
        data: {
          redacted: true,
          reasonCode: 'sender_removed',
          message: { id: args.p_message_id, body: '', redacted_at: '2026-12-16T23:30:00Z', redaction_reason: 'sender_removed' },
        },
        error: null,
      };
    }
    if (name === 'read_conversation_named_items') {
      return { data: { cards: [], nextCursor: null }, error: null };
    }
    return { data: null, error: null };
  });
});

afterEach(async () => {
  await screen?.unmount();
  screen = null;
  setPlatform('ios');
  void Alert;
  void AppState;
});

describe.each<'ios' | 'android'>(['ios', 'android'])('phone message archive parity on %s', (os) => {
  beforeEach(() => { setPlatform(os); });

  it('shows the newest 10 for a worker, lists older ones under Archived at top, and brings them back', async () => {
    const messages = Array.from({ length: 12 }, (_, i) => makeMessage(i + 1));
    port.loadThread.mockResolvedValue(makeThread(messages));
    screen = await render(h(ConversationScreen));
    await flush();

    // Newest 10 visible; messages 1 and 2 are archived behind a closed toggle.
    expect(text()).not.toContain('Message #01');
    expect(text()).not.toContain('Message #02');
    expect(text()).toContain('Message #03');
    expect(text()).toContain('Message #12');

    const toggle = getExposed(screen.container, 'Archived (2)');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await press(toggle);

    // Expanded: oldest first (Message #01 before Message #02).
    expect(text()).toContain('Only you see this list.');
    expect(text().indexOf('Message #01')).toBeGreaterThan(-1);
    expect(text().indexOf('Message #01')).toBeLessThan(text().indexOf('Message #02'));

    // Bring back Message 1.
    const bringBackButtons = [...screen.container.querySelectorAll('[role="button"]')].filter((el) => (el.getAttribute('aria-label') ?? '').startsWith('Bring back'));
    expect(bringBackButtons).toHaveLength(2);
    await press(bringBackButtons[0]!);
    await flush();

    expect(port.rpc).toHaveBeenCalledWith('set_member_message_archived', { p_message_id: msgID(1), p_archived: false });
    expect(getExposed(screen.container, 'Archived (1)')).toBeTruthy();

    // Bring back the last archived message (Message 2).
    const lastButton = [...screen.container.querySelectorAll('[role="button"]')].find((el) => (el.getAttribute('aria-label') ?? '').startsWith('Bring back'))!;
    await press(lastButton);
    await flush();

    expect(port.rpc).toHaveBeenCalledWith('set_member_message_archived', { p_message_id: msgID(2), p_archived: false });
    expect(text()).toContain('Every archived message is back in the conversation.');
    expect(text()).toContain('Message #01');
    expect(text()).toContain('Message #02');
    // #14562: spoken once on each phone, through the shared queue; the line
    // carries no live region, so TalkBack does not read it a second time.
    expect(spokenCount('Every archived message is back in the conversation.')).toBe(1);
    expect(liveRegionOf(lineWith('Every archived message is back in the conversation.'))).toBeUndefined();
  });

  // #14562: the panel owns its "all back" words. Leaving the conversation
  // after Bring back lands but before the words are spoken cancels them.
  it('drops the all-back announcement when the conversation closes before it is spoken', async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => makeMessage(i + 1));
    port.loadThread.mockResolvedValue(makeThread(eleven));
    let resolveRestore: ((value: { data: unknown; error: unknown }) => void) | null = null;
    port.rpc.mockImplementation((name: string, args: Record<string, unknown>) => {
      if (name === 'get_member_message_archive_states') {
        return Promise.resolve({ data: { windowSize: 10, canArchive: true, states: [] }, error: null });
      }
      if (name === 'set_member_message_archived' && args.p_message_id === msgID(1) && args.p_archived === false) {
        return new Promise((resolve) => { resolveRestore = resolve; });
      }
      if (name === 'read_conversation_named_items') {
        return Promise.resolve({ data: { cards: [], nextCursor: null }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    screen = await render(h(ConversationScreen));
    await flush();
    await press(getExposed(screen.container, 'Archived (1)'));
    const bringBack = [...screen.container.querySelectorAll('[role="button"]')].find((el) => (el.getAttribute('aria-label') ?? '').startsWith('Bring back'))!;
    await press(bringBack);
    expect(resolveRestore).toBeTruthy();

    // The shared queue speaks on the next timer turn; hold timers so the
    // reader can leave between Bring back landing and the words.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await act(async () => {
        resolveRestore!({ data: { messageId: msgID(1), state: 'restored' }, error: null });
      });
      // Bring back finished: the all-back line is on screen and its words
      // wait in the queue; the reader leaves before they are spoken.
      expect(text()).toContain('Every archived message is back in the conversation.');
      expect(port.announcements).toEqual([]);
      await screen.unmount();
      screen = null;
      vi.runOnlyPendingTimers();
    } finally {
      vi.useRealTimers();
    }
    await flush();

    expect(port.announcements).not.toContain('Every archived message is back in the conversation.');
  });

  it('offers Archive beside destructive Remove message on a worker’s own message, Archive only on a committee member reply, and confirms removal', async () => {
    const messages = [
      makeMessage(1, { senderKind: 'member', senderName: 'Marcus Greene', body: 'My own message' }),
      makeMessage(2, { senderKind: 'steward', senderName: 'Dylan committee member', body: 'Committee reply' }),
    ];
    port.loadThread.mockResolvedValue(makeThread(messages));
    screen = await render(h(ConversationScreen));
    await flush();

    // Member's own message: has both Archive and destructive Remove message.
    await openHoldMenuOn('My own message');
    const ownItems = port.holdMenus.at(-1)!;
    expect(ownItems.map((i) => i.label)).toEqual(['Reply', 'Remind me…', 'Edit message', 'Archive', 'Remove message']);
    expect(ownItems.find((i) => i.id === 'remove')?.destructive).toBe(true);
    expect(ownItems.find((i) => i.id === 'archive')?.destructive).toBeUndefined();

    // Archive it via the hold menu.
    await press(getExposed(screen.container, 'Archive'));
    await flush();
    expect(port.rpc).toHaveBeenCalledWith('set_member_message_archived', { p_message_id: msgID(1), p_archived: true });
    expect(text()).toContain('Message archived for you. Bring it back from Archived at the top of this conversation.');
    expect(getExposed(screen.container, 'Archived (1)')).toBeTruthy();
    // #14562: spoken once on each phone through the shared queue; the status
    // line carries no live region.
    expect(spokenCount('Message archived for you. Bring it back from Archived at the top of this conversation.')).toBe(1);
    expect(liveRegionOf(lineWith('Message archived for you. Bring it back from Archived at the top of this conversation.'))).toBeUndefined();

    // Steward's reply: Archive is offered, Remove message is NEVER offered.
    await openHoldMenuOn('Committee reply');
    const stewardItems = port.holdMenus.at(-1)!;
    expect(stewardItems.map((i) => i.label)).toContain('Archive');
    expect(stewardItems.map((i) => i.label)).not.toContain('Remove message');

    // Bring own message back and test Remove message with confirmation.
    await press(getExposed(screen.container, 'Archived (1)'));
    const bringBack = [...screen.container.querySelectorAll('[role="button"]')].find((el) => (el.getAttribute('aria-label') ?? '').startsWith('Bring back'))!;
    await press(bringBack);
    await flush();

    await openHoldMenuOn('My own message');
    await press(getExposed(screen.container, 'Remove message'));
    await flush();

    // Confirmation dialog asked first; RPC not called until confirmed.
    expect(port.alertCalls).toHaveLength(1);
    expect(port.alertCalls[0]!.title).toBe('Remove this message?');
    expect(port.rpc).not.toHaveBeenCalledWith('redact_member_message', expect.anything());

    const confirmBtn = port.alertCalls[0]!.buttons!.find((b) => b.style === 'destructive');
    expect(confirmBtn?.text).toBe('Remove message');
    port.loadThread.mockResolvedValue(makeThread([
      { ...messages[0]!, body: '', redactedAt: '2026-12-16T23:30:00Z', redactionReason: 'sender_removed' },
      messages[1]!,
    ]));
    await act(async () => { confirmBtn!.onPress?.(); });
    await flush();

    expect(port.rpc).toHaveBeenCalledWith('redact_member_message', { p_message_id: msgID(1) });
    expect(text()).toContain('The sender removed this message.');
    expect(text()).not.toContain('My own message');
    expect(spokenCount('Message removed. Other devices update when they reconnect.')).toBe(1);
    expect(liveRegionOf(lineWith('Message removed. Other devices update when they reconnect.'))).toBeUndefined();
  });

  it('gives committee members the 25-message window, protects unanswered worker messages, and hides both Archive and Remove', async () => {
    port.app = {
      ...port.app,
      session: { user: { id: stewardID } },
      authorizedRoles: ['steward'],
      stewardAudience: true,
    };
    port.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'get_member_message_archive_states') {
        return { data: { windowSize: 25, canArchive: false, states: [] }, error: null };
      }
      if (name === 'set_member_message_archived') {
        return { data: { messageId: args.p_message_id, state: 'restored' }, error: null };
      }
      if (name === 'get_member_message_actions') {
        return { data: { canEdit: true, saved: false, reminders: [], reactions: [] }, error: null };
      }
      if (name === 'read_conversation_named_items') {
        return { data: { cards: [], nextCursor: null }, error: null };
      }
      return { data: null, error: null };
    });

    // 1 old steward reply followed by 30 member messages keeps
    // all 30 unanswered member messages visible and archives the 1 old reply.
    const messages = [
      makeMessage(1, { senderKind: 'steward', senderName: 'Dylan committee member', body: 'Old committee member reply' }),
      ...Array.from({ length: 30 }, (_, i) => makeMessage(i + 2, { senderKind: 'member', senderName: 'Marcus Greene', body: `Worker note ${i + 2}` })),
    ];
    port.loadThread.mockResolvedValue(makeThread(messages, true));
    screen = await render(h(ConversationScreen));
    await flush();

    expect(getExposed(screen.container, 'Archived (1)')).toBeTruthy();
    expect(text()).not.toContain('Old committee member reply');
    expect(text()).toContain('Worker note 2');
    expect(text()).toContain('Worker note 31');

    // Steward hold menu on member message has neither Archive nor Remove message.
    await openHoldMenuOn('Worker note 31');
    const items = port.holdMenus.at(-1)!;
    expect(items.map((i) => i.label)).not.toContain('Archive');
    expect(items.map((i) => i.label)).not.toContain('Remove message');

    // Steward can still bring back the archived reply.
    await press(getExposed(screen.container, 'Archived (1)'));
    expect(text()).toContain('Old committee member reply');
    const bringBack = [...screen.container.querySelectorAll('[role="button"]')].find((el) => (el.getAttribute('aria-label') ?? '').startsWith('Bring back'))!;
    await press(bringBack);
    await flush();
    expect(port.rpc).toHaveBeenCalledWith('set_member_message_archived', { p_message_id: msgID(1), p_archived: false });
  });

  it('never auto-archives unread, saved, reminded, or deep-linked messages, and shows tombstones in Archived', async () => {
    port.params = { id: 'conv-1', message: msgID(4) };
    port.marks = { ...port.marks, saved: new Set([msgID(2)]), reminded: new Set([msgID(3)]) };
    const messages = [
      makeMessage(1, { senderKind: 'steward', senderName: 'Dylan committee member', readAt: null, body: 'Unread committee member note' }),
      makeMessage(2, { body: 'Saved note' }),
      makeMessage(3, { body: 'Reminded note' }),
      makeMessage(4, { body: 'Linked note' }),
      makeMessage(5, { body: '', redactedAt: '2026-12-02T10:00:00Z', redactionReason: 'sender_removed' }),
      ...Array.from({ length: 10 }, (_, i) => makeMessage(i + 6)),
    ];
    port.loadThread.mockResolvedValue(makeThread(messages));
    screen = await render(h(ConversationScreen));
    await flush();

    // Only message 5 (older redacted message) is auto-archived.
    expect(text()).toContain('Unread committee member note');
    expect(text()).toContain('Saved note');
    expect(text()).toContain('Reminded note');
    expect(text()).toContain('Linked note');
    await press(getExposed(screen.container, 'Archived (1)'));
    expect(text()).toContain('The sender removed this message.');
  });

  it('shows every message with Try again on a failed read (and after an earlier good read), and stays quiet on 42501', async () => {
    const messages = Array.from({ length: 12 }, (_, i) => makeMessage(i + 1));
    port.loadThread.mockResolvedValue(makeThread(messages));
    let call = 0;
    port.rpc.mockImplementation(async (name: string) => {
      if (name === 'get_member_message_archive_states') {
        call += 1;
        if (call === 1) return { data: null, error: new Error('network down') };
        if (call === 2) return { data: { windowSize: 10, canArchive: true, states: [] }, error: null };
        return { data: null, error: new Error('re-read failed') };
      }
      if (name === 'read_conversation_named_items') return { data: { cards: [], nextCursor: null }, error: null };
      return { data: null, error: null };
    });

    screen = await render(h(ConversationScreen));
    await flush();

    expect(text()).toContain('Archived messages could not be checked, so every message is shown.');
    expect(text()).toContain('Message #01');

    // Retry succeeds -> window applies.
    await press(getExposed(screen.container, 'Try again'));
    await flush();
    expect(getExposed(screen.container, 'Archived (2)')).toBeTruthy();
    expect(text()).not.toContain('Message #01');

    // Foreground re-read fails (ledger 1634(b)) -> clears window, shows all messages + Try again.
    await act(async () => { port.appStateListeners.forEach((fn) => fn('active')); });
    await flush();
    expect(text()).toContain('Archived messages could not be checked, so every message is shown.');
    expect(text()).toContain('Message #01');

    // 42501 refusal stays quiet and shows all messages without Try again.
    await screen.unmount();
    port.rpc.mockImplementation(async (name: string) => {
      if (name === 'get_member_message_archive_states') return { data: null, error: { code: '42501', message: 'step-up required' } };
      if (name === 'read_conversation_named_items') return { data: { cards: [], nextCursor: null }, error: null };
      return { data: null, error: null };
    });
    screen = await render(h(ConversationScreen));
    await flush();
    expect(text()).toContain('Message #01');
    expect(text()).not.toContain('Archived messages could not be checked');
  });

  it('keeps shared demo archive and removal choices in the visit without writing to the server', async () => {
    const messages = Array.from({ length: 12 }, (_, i) => makeMessage(i + 1));
    port.loadThread.mockResolvedValue(makeThread(messages));
    function PracticeScreen() {
      port.app.sharedDemoVisit = useSharedDemoVisit('authenticated', memberID, 'member');
      port.app.sampleHat = 'member';
      return h(ConversationScreen);
    }
    screen = await render(h(PracticeScreen));
    await flush();

    await press(getExposed(screen.container, 'Archived (2)'));
    const bringBack = [...screen.container.querySelectorAll('[role="button"]')].find((el) => (el.getAttribute('aria-label') ?? '').startsWith('Bring back'))!;
    await press(bringBack);
    await flush();

    // Visit state updated locally; server write RPC was NEVER called.
    expect(port.rpc).not.toHaveBeenCalledWith('set_member_message_archived', expect.anything());
    expect(getExposed(screen.container, 'Archived (1)')).toBeTruthy();

    // Removing in shared demo shows practice notice and never calls redact_member_message.
    await openHoldMenuOn('Message #12');
    await press(getExposed(screen.container, 'Remove message'));
    await flush();
    const confirmBtn = port.alertCalls.at(-1)!.buttons!.find((b) => b.style === 'destructive');
    await act(async () => { confirmBtn!.onPress?.(); });
    await flush();
    expect(port.rpc).not.toHaveBeenCalledWith('redact_member_message', expect.anything());
    expect(text()).toContain('Practice only. The message is still in this conversation.');
    expect(spokenCount('Practice only. The message is still in this conversation.')).toBe(1);
    expect(text()).toContain('Message #12');
  });

  it('discards an archive read that resolves after the session changes', async () => {
    let resolveArchive!: (value: { data: unknown; error: unknown }) => void;
    port.rpc.mockImplementation((name: string) => {
      if (name === 'get_member_message_archive_states') {
        return new Promise((resolve) => { resolveArchive = resolve; });
      }
      if (name === 'read_conversation_named_items') return Promise.resolve({ data: { cards: [], nextCursor: null }, error: null });
      return Promise.resolve({ data: null, error: null });
    });
    const messages = Array.from({ length: 12 }, (_, i) => makeMessage(i + 1));
    port.loadThread.mockResolvedValue(makeThread(messages));
    screen = await render(h(ConversationScreen));
    await flush();

    port.isCurrent = false;
    await act(async () => {
      resolveArchive({ data: { windowSize: 10, canArchive: true, states: [] }, error: null });
    });
    await flush();

    // Stale read from non-current session was ignored; nothing hidden.
    expect(text()).toContain('Message #01');
    expect(() => getExposed(screen!.container, 'Archived (2)')).toThrow();
  });

  it('keeps the message and names a preservation-order refusal, and ignores a stale confirmation alert after session change', async () => {
    const messages = [makeMessage(1, { senderKind: 'member', body: 'Protected record' })];
    port.loadThread.mockResolvedValue(makeThread(messages));
    port.rpc.mockImplementation(async (name: string) => {
      if (name === 'get_member_message_archive_states') return { data: { windowSize: 10, canArchive: true, states: [] }, error: null };
      if (name === 'get_member_message_actions') return { data: { canEdit: true, saved: false, reminders: [], reactions: [] }, error: null };
      if (name === 'redact_member_message') return { data: null, error: { code: '42501', message: 'conversation is under a preservation order' } };
      if (name === 'read_conversation_named_items') return { data: { cards: [], nextCursor: null }, error: null };
      return { data: null, error: null };
    });

    screen = await render(h(ConversationScreen));
    await flush();

    await openHoldMenuOn('Protected record');
    await press(getExposed(screen.container, 'Remove message'));
    await flush();
    const confirmBtn = port.alertCalls.at(-1)!.buttons!.find((b) => b.style === 'destructive');
    await act(async () => { confirmBtn!.onPress?.(); });
    await flush();

    expect(text()).toContain('This conversation is under a preservation order, so this message cannot be removed.');
    expect(text()).toContain('Protected record');

    // Open confirmation alert, then invalidate session before confirming: RPC must not run.
    port.rpc.mockClear();
    await openHoldMenuOn('Protected record');
    await press(getExposed(screen.container, 'Remove message'));
    await flush();
    port.isCurrent = false;
    const staleConfirm = port.alertCalls.at(-1)!.buttons!.find((b) => b.style === 'destructive');
    await act(async () => { staleConfirm!.onPress?.(); });
    await flush();
    expect(port.rpc).not.toHaveBeenCalledWith('redact_member_message', expect.anything());
  });

  it('renders Archived, Bring back, Archive, and Remove message in Spanish', async () => {
    port.app = { ...port.app, memberLanguage: 'es', dashboard: { member: { id: memberID, chapterID: 'chapter-a', language: 'es' } } };
    const messages = Array.from({ length: 12 }, (_, i) => makeMessage(i + 1));
    port.loadThread.mockResolvedValue(makeThread(messages));
    screen = await render(h(ConversationScreen));
    await flush();

    const toggle = getExposed(screen.container, 'Archivados (2)');
    await press(toggle);
    expect(text()).toContain('Solo tú ves esta lista.');
    expect(text()).toContain('Recuperar');

    await openHoldMenuOn('Message #12');
    const items = port.holdMenus.at(-1)!;
    expect(items.map((i) => i.label)).toContain('Archivar');
    expect(items.map((i) => i.label)).toContain('Eliminar mensaje');
  });

  function fakeMarksClient(answer: (table: string, ids: string[]) => Promise<{ data: Array<{ id: string; private_message_id: string }> | null; error: unknown }>) {
    return {
      from(table: string) {
        let ids: string[] = [];
        const query = {
          eq: () => query,
          in: (_column: string, values: string[]) => { ids = values; return query; },
          gt: () => query,
          order: () => query,
          limit: () => ({ returns: () => answer(table, ids) }),
        };
        return { select: () => query };
      },
    };
  }

  // Missing or delayed saved/reminder marks must suspend
  // automatic partitioning and never hide a protected message; a later failed
  // read must retain confirmed protections.
  it('suspends automatic archiving while saved/reminder marks are delayed or failed, and retains confirmed protections on later failure', async () => {
    port.useRealMarks = true;
    let releaseSaved: ((value: { data: Array<{ id: string; private_message_id: string }> | null; error: unknown }) => void) | null = null;
    let savedMode: 'defer' | 'fail' | 'ok' = 'defer';
    port.supabaseClient = fakeMarksClient(async (table) => {
      if (table === 'member_saved_messages') {
        if (savedMode === 'defer') {
          return new Promise((resolve) => { releaseSaved = resolve; });
        }
        if (savedMode === 'fail') return { data: null, error: { message: 'timeout' } };
        return { data: [{ id: 's1', private_message_id: msgID(1) }], error: null };
      }
      return { data: [], error: null };
    });

    const messages = [
      makeMessage(1, { body: 'Saved early note' }),
      ...Array.from({ length: 11 }, (_, i) => makeMessage(i + 2)),
    ];
    port.loadThread.mockResolvedValue(makeThread(messages));
    screen = await render(h(ConversationScreen));
    await flush();

    // Archive states loaded with windowSize 10 while saved marks are still in flight:
    // automatic archiving must stay suspended so Saved early note is never hidden.
    expect(text()).toContain('Saved early note');
    expect(() => getExposed(screen!.container, 'Archived (2)')).toThrow();
    expect(() => getExposed(screen!.container, 'Archived (1)')).toThrow();

    // Saved marks query fails: still must not hide Saved early note.
    await act(async () => { releaseSaved?.({ data: null, error: { message: 'timeout' } }); });
    await flush();
    expect(text()).toContain('Saved early note');
    expect(() => getExposed(screen!.container, 'Archived (2)')).toThrow();

    // Foreground refresh succeeds with msgID(1) saved: only msgID(2) auto-archives.
    savedMode = 'ok';
    await act(async () => { port.appStateListeners.forEach((fn) => fn('active')); });
    await flush();
    expect(text()).toContain('Saved early note');
    expect(getExposed(screen.container, 'Archived (1)')).toBeTruthy();

    // Later foreground refresh fails on saved marks: confirmed protection stays,
    // Saved early note stays visible and never moves into Archived.
    savedMode = 'fail';
    await act(async () => { port.appStateListeners.forEach((fn) => fn('active')); });
    await flush();
    expect(text()).toContain('Saved early note');
  });

  // Confirmed local false marks from a reaction must
  // retire once a newer server marks read started after the mutation lands.
  it('retires local confirmed false marks once a newer server marks read lands', async () => {
    port.useRealMarks = true;
    let savedOnServer: string[] = [];
    port.supabaseClient = fakeMarksClient(async (table) => {
      if (table === 'member_saved_messages') {
        return { data: savedOnServer.map((id, idx) => ({ id: `s-${idx}`, private_message_id: id })), error: null };
      }
      return { data: [], error: null };
    });

    const firstTen = [
      makeMessage(1, { body: 'Will be saved on web' }),
      ...Array.from({ length: 9 }, (_, i) => makeMessage(i + 2)),
    ];
    port.loadThread.mockResolvedValue(makeThread(firstTen));
    port.rpc.mockImplementation(async (name: string) => {
      if (name === 'get_member_message_archive_states') return { data: { windowSize: 10, canArchive: true, states: [] }, error: null };
      if (name === 'get_member_message_actions') return { data: { canEdit: true, saved: false, reminders: [], reactions: [] }, error: null };
      if (name === 'act_on_member_message') return { data: { state: { canEdit: true, saved: false, reminders: [], reactions: ['acknowledge'] } }, error: null };
      if (name === 'read_conversation_named_items') return { data: { cards: [], nextCursor: null }, error: null };
      return { data: null, error: null };
    });

    screen = await render(h(ConversationScreen));
    await flush();

    // React on unsaved message 1 so onConfirmed records saved=false, reminded=false.
    await openHoldMenuOn('Will be saved on web');
    expect(port.lastOnReact).toBeTruthy();
    await act(async () => { port.lastOnReact?.('acknowledge'); });
    await flush();
    expect(port.rpc).toHaveBeenCalledWith('act_on_member_message', expect.objectContaining({ p_message_id: msgID(1), p_action: 'react' }));

    // Now message 1 is saved on the website and message 11 arrives.
    savedOnServer = [msgID(1)];
    port.loadThread.mockResolvedValue(makeThread([...firstTen, makeMessage(11)]));
    await act(async () => { port.appStateListeners.forEach((fn) => fn('active')); });
    await flush();

    // Newer server marks read supersedes the old false override: message 1 stays visible!
    expect(text()).toContain('Will be saved on web');
    expect(() => getExposed(screen!.container, 'Archived (1)')).toThrow();
  });

  // Reversible learning-period holds must not become
  // permanent local tombstones; undoing on the website restores live text on
  // the next authoritative reconcile while real redactions remain tombstones.
  it('retires a reversible learning-period hold after website undo while keeping permanent tombstones', async () => {
    const heldMsg = makeMessage(1, { body: 'Restorable learning note' });
    const permMsg = makeMessage(2, { body: 'Permanent removal note' });
    port.loadThread.mockResolvedValueOnce(makeThread([heldMsg, permMsg]));
    port.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'get_member_message_archive_states') return { data: { windowSize: 10, canArchive: true, states: [] }, error: null };
      if (name === 'get_member_message_actions') return { data: { canEdit: true, saved: false, reminders: [], reactions: [] }, error: null };
      if (name === 'redact_member_message') {
        if (args.p_message_id === msgID(1)) {
          return {
            data: {
              redacted: false,
              alreadyRedacted: false,
              held: true,
              reasonCode: 'learning_period_hold',
              message: {
                id: msgID(1),
                body: '',
                redacted_at: null,
                redaction_reason: null,
                learning_removal_held_at: '2026-12-16T23:30:00Z',
              },
            },
            error: null,
          };
        }
        return {
          data: {
            redacted: true,
            alreadyRedacted: false,
            held: false,
            reasonCode: 'sender_removed',
            message: {
              id: msgID(2),
              body: '',
              redacted_at: '2026-12-16T23:31:00Z',
              redaction_reason: 'sender_removed',
              learning_removal_held_at: null,
            },
          },
          error: null,
        };
      }
      if (name === 'read_conversation_named_items') return { data: { cards: [], nextCursor: null }, error: null };
      return { data: null, error: null };
    });

    screen = await render(h(ConversationScreen));
    await flush();

    // Post-removal reload while hold is active: RLS omits heldMsg.
    port.loadThread.mockResolvedValueOnce(makeThread([permMsg]));
    await openHoldMenuOn('Restorable learning note');
    await press(getExposed(screen.container, 'Remove message'));
    await flush();
    const confirmHeld = port.alertCalls.at(-1)!.buttons!.find((b) => b.style === 'destructive');
    await act(async () => { confirmHeld!.onPress?.(); });
    await flush();

    expect(text()).not.toContain('Restorable learning note');
    expect(text()).not.toContain('The sender removed this message.');

    // Undo on website: next reconcile returns heldMsg live with redactedAt = null.
    port.loadThread.mockResolvedValueOnce(makeThread([heldMsg, permMsg]));
    await act(async () => { port.appStateListeners.forEach((fn) => fn('active')); });
    await flush();

    expect(text()).toContain('Restorable learning note');
    expect(text()).not.toContain('The sender removed this message.');

    // Failed post-hold reload still suppresses the held message until learning-period
    // expiry/finalization returns the server's real tombstone.
    port.loadThread.mockRejectedValueOnce(new Error('temporary offline'));
    await openHoldMenuOn('Restorable learning note');
    await press(getExposed(screen.container, 'Remove message'));
    await flush();
    const confirmHeldAgain = port.alertCalls.at(-1)!.buttons!.find((b) => b.style === 'destructive');
    await act(async () => { confirmHeldAgain!.onPress?.(); });
    await flush();
    expect(text()).not.toContain('Restorable learning note');
    expect(text()).not.toContain('The sender removed this message.');

    // Learning period ends and finalizes the hold into a real redaction.
    port.loadThread.mockResolvedValueOnce(makeThread([
      makeMessage(1, { body: '', redactedAt: '2026-12-16T23:35:00Z', redactionReason: 'sender_removed' }),
      permMsg,
    ]));
    await act(async () => { port.appStateListeners.forEach((fn) => fn('active')); });
    await flush();
    expect(text()).toContain('The sender removed this message.');

    // Genuine irreversible removal still stays a permanent tombstone.
    port.loadThread.mockResolvedValueOnce(makeThread([
      makeMessage(1, { body: '', redactedAt: '2026-12-16T23:35:00Z', redactionReason: 'sender_removed' }),
      makeMessage(2, { body: '', redactedAt: '2026-12-16T23:31:00Z', redactionReason: 'sender_removed' }),
    ]));
    await openHoldMenuOn('Permanent removal note');
    await press(getExposed(screen.container, 'Remove message'));
    await flush();
    const confirmPerm = port.alertCalls.at(-1)!.buttons!.find((b) => b.style === 'destructive');
    await act(async () => { confirmPerm!.onPress?.(); });
    await flush();

    expect(text()).not.toContain('Permanent removal note');
    expect(text()).toContain('The sender removed this message.');
  });

  // A delayed Archive acknowledgement arriving after a
  // newer Bring back succeeded must be discarded as superseded.
  it('ignores a delayed Archive response after a newer Bring back already restored the message', async () => {
    const messages = Array.from({ length: 12 }, (_, i) => makeMessage(i + 1));
    port.loadThread.mockResolvedValue(makeThread(messages));
    let serverArchived12 = false;
    let resolveDelayedArchive: ((value: { data: unknown; error: unknown }) => void) | null = null;
    port.rpc.mockImplementation((name: string, args: Record<string, unknown>) => {
      if (name === 'get_member_message_archive_states') {
        return Promise.resolve({
          data: {
            windowSize: 10,
            canArchive: true,
            states: serverArchived12 ? [{ messageId: msgID(12), state: 'archived' }] : [],
          },
          error: null,
        });
      }
      if (name === 'set_member_message_archived') {
        if (args.p_message_id === msgID(12) && args.p_archived === true) {
          serverArchived12 = true;
          return new Promise((resolve) => { resolveDelayedArchive = resolve; });
        }
        if (args.p_message_id === msgID(12) && args.p_archived === false) {
          serverArchived12 = false;
          return Promise.resolve({ data: { messageId: msgID(12), state: 'restored' }, error: null });
        }
      }
      if (name === 'get_member_message_actions') {
        return Promise.resolve({ data: { canEdit: true, saved: false, reminders: [], reactions: [] }, error: null });
      }
      if (name === 'read_conversation_named_items') {
        return Promise.resolve({ data: { cards: [], nextCursor: null }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    screen = await render(h(ConversationScreen));
    await flush();

    // Archive Message #12, delaying the HTTP response after the server commits.
    await openHoldMenuOn('Message #12');
    await press(getExposed(screen.container, 'Archive'));
    await flush();
    expect(resolveDelayedArchive).toBeTruthy();

    // Foreground read sees #12 archived on the server and exposes Bring back.
    await act(async () => { port.appStateListeners.forEach((fn) => fn('active')); });
    await flush();
    await press(getExposed(screen.container, 'Archived (3)'));
    const bringBackButtons = [...screen.container.querySelectorAll('[role="button"]')].filter((el) => (el.getAttribute('aria-label') ?? '').startsWith('Bring back'));
    // Oldest-first order: #01, #02, #12 -> #12 is the last Bring back button.
    await press(bringBackButtons.at(-1)!);
    await flush();
    expect(text()).toContain('Message #12');
    expect(getExposed(screen.container, 'Archived (2)')).toBeTruthy();

    // Now deliver the older delayed Archive acknowledgement.
    await act(async () => {
      resolveDelayedArchive!({ data: { messageId: msgID(12), state: 'archived' }, error: null });
    });
    await flush();

    // Message #12 must remain restored and visible, and archive success must NOT announce.
    expect(text()).toContain('Message #12');
    expect(getExposed(screen.container, 'Archived (2)')).toBeTruthy();
    expect(text()).not.toContain('Message archived for you.');
  });

  // A stalled post-removal loadConversationThread must
  // time out under withReadDeadline, mark the thread stale for retry, and
  // release messageActionBusy so Archive and Remove work again.
  it('releases Archive and Remove after the post-removal refresh hits the read deadline and marks the thread stale for retry', async () => {
    const m1 = makeMessage(1, { body: 'First removable note' });
    const m2 = makeMessage(2, { body: 'Second action note' });
    port.loadThread.mockResolvedValueOnce(makeThread([m1, m2]));

    screen = await render(h(ConversationScreen));
    await flush();

    // Post-removal refresh never settles until deadline cuts it off.
    port.loadThread.mockImplementationOnce(() => new Promise(() => {}));
    await openHoldMenuOn('First removable note');
    await press(getExposed(screen.container, 'Remove message'));
    await flush();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const confirmBtn = port.alertCalls.at(-1)!.buttons!.find((b) => b.style === 'destructive');
      await act(async () => { confirmBtn!.onPress?.(); });
      for (let i = 0; i < 4; i += 1) {
        await act(async () => { await Promise.resolve(); });
      }
      // Advance past READ_DEADLINE_MS so withReadDeadline rejects the stalled refresh.
      await act(async () => { vi.advanceTimersByTime(READ_DEADLINE_MS + 50); });
      for (let i = 0; i < 6; i += 1) {
        await act(async () => { await Promise.resolve(); });
      }
    } finally {
      vi.useRealTimers();
    }
    await flush();

    // Local tombstone stays, stale notice shows (retries on reconcile), and lock is released.
    expect(text()).toContain('The sender removed this message.');
    expect(text()).toContain('Not updated. Showing the messages that loaded earlier; this tries again shortly.');

    // Archive on m2 must work now that messageActionBusy has been released.
    await openHoldMenuOn('Second action note');
    await press(getExposed(screen.container, 'Archive'));
    await flush();
    expect(port.rpc).toHaveBeenCalledWith('set_member_message_archived', { p_message_id: msgID(2), p_archived: true });

    // Subsequent foreground reconcile clears the stale notice.
    port.loadThread.mockResolvedValueOnce(makeThread([
      makeMessage(1, { body: '', redactedAt: '2026-12-16T23:30:00Z', redactionReason: 'sender_removed' }),
      m2,
    ]));
    await act(async () => { port.appStateListeners.forEach((fn) => fn('active')); });
    await flush();
    expect(text()).not.toContain('Not updated. Showing the messages that loaded earlier; this tries again shortly.');
  });

  // Bring back must check remaining archived
  // messages after confirmation rather than the pre-request count, so a new
  // message entering Archived while Bring back is pending keeps the panel open
  // and does not falsely announce every message is back.
  it('does not close Archived or announce all messages back when another message enters Archived during Bring back', async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => makeMessage(i + 1));
    port.loadThread.mockResolvedValueOnce(makeThread(eleven));
    let resolveRestore: ((value: { data: unknown; error: unknown }) => void) | null = null;
    port.rpc.mockImplementation((name: string, args: Record<string, unknown>) => {
      if (name === 'get_member_message_archive_states') {
        return Promise.resolve({ data: { windowSize: 10, canArchive: true, states: [] }, error: null });
      }
      if (name === 'set_member_message_archived' && args.p_message_id === msgID(1) && args.p_archived === false) {
        return new Promise((resolve) => { resolveRestore = resolve; });
      }
      if (name === 'read_conversation_named_items') {
        return Promise.resolve({ data: { cards: [], nextCursor: null }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    screen = await render(h(ConversationScreen));
    await flush();

    // Open Archived (1) showing Message #01 and start Bring back (delayed).
    await press(getExposed(screen.container, 'Archived (1)'));
    const bringBack = [...screen.container.querySelectorAll('[role="button"]')].find((el) => (el.getAttribute('aria-label') ?? '').startsWith('Bring back'))!;
    await press(bringBack);
    await flush();
    expect(resolveRestore).toBeTruthy();

    // While Bring back is pending, Message #12 arrives and pushes Message #02 into Archived.
    port.loadThread.mockResolvedValueOnce(makeThread([...eleven, makeMessage(12)]));
    await act(async () => { port.appStateListeners.forEach((fn) => fn('active')); });
    await flush();
    expect(getExposed(screen.container, 'Archived (2)')).toBeTruthy();

    // Now complete Bring back for Message #01.
    await act(async () => {
      resolveRestore!({ data: { messageId: msgID(1), state: 'restored' }, error: null });
    });
    await flush();

    // Message #02 is still archived: panel must stay open and all-back must NOT announce.
    expect(port.announcements).not.toContain('Every archived message is back in the conversation.');
    expect(text()).not.toContain('Every archived message is back in the conversation.');
    expect(getExposed(screen.container, 'Archived (1)')).toBeTruthy();
    expect(text()).toContain('Message #02');
    expect(text()).toContain('Only you see this list.');
  });
});
