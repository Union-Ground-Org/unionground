import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, Children, createElement as h, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetPasswordSignIn, passwordSignIn } from '../testing/passwordSignIn';
import { AccessibilityInfo, Alert, exposedElements, getExposed, press, render, setPlatform, StyleSheet, type, type Rendered } from '../testing/reactNativeStandIn';
import type { MemberConversationThread } from '../models/member';
import { nativeUiText, type NativeUiKey } from '../lib/nativeUiCopy';

// BUG-UG-NATIVE-CONVERSATION-REFRESH-FAILURE-HIDES-LOADED-MESSAGES-20261115 (#8769):
// both native conversation screens refresh every 30 seconds. One failed or
// timed-out background refresh used to replace a loaded conversation with the
// unavailable state. Now it keeps the loaded messages with a not-updated
// notice, a later success clears the notice, a refusal still clears the
// conversation, and only a failed first load shows the unavailable state.
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  hasEarlier: false,
  params: {} as Record<string, string>,
  loadThread: vi.fn(),
  loadTask: vi.fn(),
  sendThread: vi.fn(),
  sendSteward: vi.fn(),
  redact: vi.fn(),
  menu: {} as Record<string, Array<{ id: string; run: () => void }>>,
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<unknown>>(),
  client: null as unknown,
  clock: vi.fn<() => Promise<{ data: unknown; error: unknown }>>(),
  compose: null as null | ((kind: 'reply' | 'edit') => void),
  // #13576: reply counts, the message's action
  // state, and the named screen-reader actions each message offered.
  replyCounts: {} as Record<string, number>,
  actionState: null as null | { canEdit: boolean; saved: boolean; reminders: { id: string }[]; reactions: string[] },
  extras: {} as Record<string, Array<{ name: string; label: string; run: () => void }>>,
  // Saved and reminder as read with the thread, and what each row was told.
  marks: { saved: new Set<string>(), reminded: new Set<string>() },
  separate: {} as Record<string, boolean | undefined>,
  known: {} as Record<string, { saved: boolean; reminder: boolean } | undefined>,
  // The person the header floats at the top (tooling ledger 1444).
  person: null as null | { name: string; role?: string | null; initials: string },
  captureViews: false,
  views: [] as Array<{ style?: unknown; children?: unknown }>,
}));
vi.mock('../lib/messageMarks', () => ({ useMessageMarks: () => port.marks }));
vi.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
type NamedItemsModule = typeof import('../lib/conversationNamedItems');
vi.mock('../lib/conversationNamedItems', async (original) => ({
  ...await original<NamedItemsModule>(),
  newOperationID: () => globalThis.crypto.randomUUID(),
}));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return {
    ...native,
    View: (props: Parameters<typeof native.View>[0]) => {
      if (port.captureViews) port.views.push(props);
      return native.View(props);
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
  PinnedHeaderScreen: ({ children, title, screenName, person }: { children?: ReactNode; title?: string; screenName?: string; person?: { name: string; role?: string | null; initials: string } | null }) => { port.person = person ?? null; return h('div', null, h('header', null, title ?? screenName), children); },
  usePinnedHeaderChrome: () => null,
  useScreenNameAlreadySpoken: () => ({ duplicate: false, hiddenProps: {} }),
}));
vi.mock('../components/TopChrome', () => ({ TopRamp: () => null }));
// #14123: the + picker's sheet, drawn in place (no gestures in a test).
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ open, title, children, footer }: { open: boolean; title: string; children?: ReactNode; footer?: ReactNode }) => (open ? h('div', { role: 'dialog', 'aria-label': title }, children, footer) : null),
}));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: () => null, WorkflowMessageActions: ({ children, onCompose, accessibilityLabel, messageID, extraActions, menuActions, knownMarks, separateName }: { separateName?: boolean; menuActions?: Array<{ id: string; run: () => void }>; children?: ReactNode | ((state: typeof port.actionState, controls: { openMenu: () => void }) => ReactNode); onCompose?: (kind: 'reply' | 'edit') => void; accessibilityLabel?: string; messageID: string; extraActions?: Array<{ name: string; label: string; run: () => void }>; knownMarks?: { saved: boolean; reminder: boolean } }) => { port.compose = onCompose ?? null; port.extras[messageID] = extraActions ?? []; port.menu[messageID] = menuActions ?? []; port.known[messageID] = knownMarks; port.separate[messageID] = separateName; return h('div', { 'aria-label': accessibilityLabel }, typeof children === 'function' ? children(port.actionState, { openMenu: () => undefined }) : children); } }));
vi.mock('../components/MessageReactions', () => ({ ReactionCornerMark: () => null, reactionMarkLabel: () => '' }));
vi.mock('../components/NativeMessageActions', () => ({ NativeMessageActions: ({ children }: { children?: ReactNode }) => h('div', null, children) }));
vi.mock('../components/MessageReplies', () => ({
  MessageReplies: ({ parentID }: { parentID: string }) => h('section', null, `Replies to ${parentID}`),
  parentMessageLabel: (author?: string | null) => (author ? `Replying to ${author}` : 'View parent message'),
  replyCountLabel: (count: number) => (count === 1 ? '1 reply' : `${count} replies`),
  useMessageReplyCounts: () => port.replyCounts,
}));
vi.mock('./SavedPulseCharts', () => ({ LiveChartMessage: () => null }));
vi.mock('./guideLayers/staffGuidesData', () => ({ finishStaffGuide: vi.fn(), liveStaffGuideHat: () => null }));
type ConversationHistoryModule = typeof import('./useConversationHistory');
vi.mock('./useConversationHistory', async (original) => ({
  ...await original<ConversationHistoryModule>(),
  useConversationHistory: ({ thread }: { thread: MemberConversationThread | null }) => ({ messages: thread?.messages ?? [], status: 'idle', hasEarlier: port.hasEarlier, started: false }),
}));
vi.mock('./prependAnchor', () => ({ usePrependAnchor: () => ({ laidOut: () => 'unchanged', scrolled: () => undefined }) }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user: { id: string } } | null) => stubSessionWriter(() => ({ rpc: port.rpc }), session?.user.id ?? 'signed-out'),
  createCapturedSessionRpcClient: () => ({ rpc: port.clock }),
  getSupabaseClient: () => port.client,
  loadConversationThread: port.loadThread,
  loadEarlierConversationMessages: vi.fn(),
  markConversationRead: vi.fn(async () => undefined),
  reactToConversationMessage: vi.fn(),
  sendMemberMessage: port.sendThread,
  sendStewardReply: port.sendSteward,
}));
type ArchiveModule = typeof import('./useNativeMessageArchive');
vi.mock('./useNativeMessageArchive', async (original) => ({ ...await original<ArchiveModule>(), redactMemberMessage: port.redact }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), light: vi.fn(), selection: vi.fn(), warning: vi.fn() } }));
vi.mock('../services/stewardDirectInbox', () => ({ nativeDirectAudience: () => port.app.practiceStaff ? 'steward' : 'member' }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedStaffAccess: () => false, connectedWorkflowApi: () => null }));
type TaskLoad = typeof import('../lib/taskConversationLoad');
vi.mock('../lib/taskConversationLoad', async (original) => ({ ...await original<TaskLoad>(), loadTaskConversation: port.loadTask }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));

import { ReadDeadlineError } from '../lib/readDeadline';
import { TaskConversationRefused, type TaskConversationSource } from '../lib/taskConversationLoad';
import { useSharedDemoVisit } from '../state/useSharedDemoVisit';
import ConversationScreen from '../../app/conversation/[id]';
import { unconfirmedMessagesWait } from '../lib/leftWords';
import { retireRefusedResumeDraftScope, syncResumeDraftContext } from '../lib/resumeDraftHolder';
import TaskConversationRoute from '../../app/task-conversation/[id]';

const member = '1c4e7a90-3b2d-4f6e-8a1c-5d9b0e7f2a36';
const privateField = () => screen!.container.querySelector<HTMLTextAreaElement>('textarea[placeholder="Conversation reply"]')!;
const notUpdated = 'Not updated. Showing the messages that loaded earlier; this tries again shortly.';

function thread(body: string): MemberConversationThread {
  return {
    conversation: { id: 'conversation-1', title: 'Tamarack committee member desk', initials: 'TS', createdAt: '2026-11-01T15:00:00Z', updatedAt: '2026-11-14T15:00:00Z', unreadCount: 0, latestMessage: body },
    readerIsStaff: false,
    messages: [{ id: 'message-1', conversationID: 'conversation-1', senderKind: 'steward', senderName: 'Tamarack committee member', body, createdAt: '2026-11-14T15:00:00Z', readAt: null, parentMessageID: null }],
  };
}
const taskMessages = (body: string) => ({ messages: [{ id: 'task-message-1', body, created_at: '2026-11-14T15:00:00Z', sender_id: 'coordinator', recipient_id: member }], more: false });

let screen: Rendered | null = null;
// As a person reads it, without the unseen character that holds a role name together.
const text = () => (screen!.container.textContent ?? '').replaceAll('\u2060', '');
// Run the screen's next 30-second refresh and let its read settle. Only the
// interval timers are fake, so promises and the stand-in's own work run as usual.
async function tick() { await act(async () => { vi.advanceTimersByTime(30000); }); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  port.hasEarlier = false;
  port.app = { mode: 'authenticated', session: { user: { id: member } }, sessionRestricted: false, authorizedRoles: [], organizationRoles: [], chapterRoles: [], organizationID: 'org-tamarack', memberLanguage: 'en', refresh: vi.fn(), dashboard: { member: { id: member, chapterID: 'chapter-a', language: 'en' } } };
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); vi.useRealTimers(); port.loadThread.mockReset(); port.loadTask.mockReset(); port.sendThread.mockReset(); port.sendSteward.mockReset(); port.redact.mockReset(); port.menu = {}; port.rpc.mockReset(); port.compose = null; port.replyCounts = {}; port.actionState = null; port.extras = {}; port.marks = { saved: new Set(), reminded: new Set() }; port.known = {}; port.person = null; port.captureViews = false; port.views.length = 0; });

// #15989: a member of two unions, in the conversation of the one that is not
// open. The server refuses a message no Steward of that union could read.
type StubQuery = { select: () => StubQuery; eq: () => StubQuery; limit: () => Promise<{ data: unknown; error: null }>; maybeSingle: () => Promise<{ data: unknown; error: null }> };
describe.each<'en' | 'es'>(['en', 'es'])('a conversation of another union in %s', (language) => {
  const t = nativeUiText(language);
  beforeEach(() => {
    port.params = { id: 'conversation-1' };
    port.app = { ...port.app, memberLanguage: language };
    const answer = Promise.resolve({ data: [
      { organization_id: 'org-harbor', created_at: '2026-01-01T00:00:00Z', revoked_at: '2026-11-10T00:00:00Z' },
      { organization_id: 'org-tamarack', created_at: '2026-11-11T00:00:00Z', revoked_at: null },
    ], error: null });
    const named = Promise.resolve({ data: { name: 'Tamarack' }, error: null });
    const query: StubQuery = { select: () => query, eq: () => query, limit: () => answer, maybeSingle: () => named };
    port.client = { from: () => query, rpc: () => Promise.resolve({ data: true, error: null }) };
    const loaded = thread('Harbor words');
    loaded.conversation = { ...loaded.conversation, counterpartRole: 'steward', stewardUserId: null, organizationId: null };
    port.loadThread.mockResolvedValue(loaded);
  });
  afterEach(() => { port.client = null; });

  it('says so before anything is sent, and says a refusal was not sent with the text kept', async () => {
    port.sendThread.mockRejectedValueOnce(Object.assign(new Error('no committee member assigned'), { code: '22023', details: 'no_steward_assigned' }));
    screen = await render(h(ConversationScreen));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(text()).toContain(t('With the committee members of a union you left'));
    expect(text()).toContain(t('You left this union, so its committee members may not be able to read a new message here.'));
    const field = screen.container.querySelector('textarea')!;
    await type(field, 'Still here');
    await press(getExposed(screen.container, t('Send message')));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(text()).toContain(t('None of the committee members of the union this conversation belongs to can read it right now, so your message was not sent. Your text is kept.'));
    expect(screen.container.querySelector('textarea')!.value).toBe('Still here');
    expect(port.sendThread).toHaveBeenCalledTimes(1);
  });

  it('takes the warning of the open union away with the next refresh when a committee member is back, and keeps what was typed', async () => {
    const base = port.client as { from: () => StubQuery };
    const answers = [false, true];
    port.client = { from: base.from, rpc: (name: string) => Promise.resolve(name === 'get_member_steward_message_available'
      ? { data: answers.length > 1 ? answers.shift() : answers[0], error: null } : { data: null, error: { code: 'PGRST202' } }) };
    port.loadThread.mockImplementation(async () => {
      const loaded = thread('Tamarack words');
      return { ...loaded, conversation: { ...loaded.conversation, counterpartRole: 'steward', stewardUserId: null, organizationId: 'org-tamarack' } };
    });
    const warning = t('None of the committee members of {union} can receive messages right now, so a message here would not be sent.', { union: 'Tamarack' });
    screen = await render(h(ConversationScreen));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await type(screen.container.querySelector('textarea')!, 'Still here');
    expect(text()).toContain(warning);
    await tick();
    expect(text()).not.toContain(warning);
    expect(screen.container.querySelector('textarea')!.value).toBe('Still here');
    expect(getExposed(screen.container, t('Send message')).getAttribute('aria-disabled')).toBeNull();
  });

  it('names the union and warns before the send once the server says so, and keeps what was typed', async () => {
    const told = Promise.withResolvers<{ data: unknown; error: null }>();
    const base = port.client as { from: () => StubQuery };
    port.client = { from: base.from, rpc: (name: string) => (name === 'get_my_steward_conversation_unions' ? told.promise : Promise.resolve({ data: true, error: null })) };
    screen = await render(h(ConversationScreen));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await type(screen.container.querySelector('textarea')!, 'Still here');
    expect(text()).toContain(t('With the committee members of a union you left'));
    await act(async () => { told.resolve({ data: [{ conversationId: 'conversation-1', union: 'Harbor Local 12', stewardCanRead: false }], error: null }); });
    expect(text()).toContain(t('With the committee members of {union}, a union you left', { union: 'Harbor Local 12' }));
    expect(text()).toContain(t('None of the committee members of {union} can receive messages right now, so a message here would not be sent.', { union: 'Harbor Local 12' }));
    expect(screen.container.querySelector('textarea')!.value).toBe('Still here');
    expect(port.sendThread).not.toHaveBeenCalled();
  });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('worker conversation refresh on %s', (os) => {
  beforeEach(() => { setPlatform(os); port.params = { id: 'conversation-1' }; });

  // #13576: nothing sits under a bubble. A reply
  // quotes what it answers inside its bubble, and the corner carries marks
  // for its replies, saved and a reminder; the message's spoken name says
  // them and the screen reader's named actions open the quote and replies.
  it('names a shared chart in words, in its row and in a quote, and keeps it out of the row’s one element (#14614)', async () => {
    const fixture = thread('[pulse-chart:123e4567-e89b-42d3-a456-426614174000]');
    fixture.messages.push({ id: 'message-2', conversationID: 'conversation-1', senderKind: 'member', senderName: 'Darnell', body: 'Thank you', createdAt: '2026-11-14T15:05:00Z', readAt: null, parentMessageID: 'message-1' });
    port.loadThread.mockResolvedValue(fixture);
    screen = await render(h(ConversationScreen));
    expect(screen.container.querySelector('[data-testid="bubble-quote"]')?.textContent).toBe('Replying to Tamarack committee memberShared chart');
    const labels = [...screen.container.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label') ?? '');
    expect(labels.some((label) => label.endsWith(': Shared chart'))).toBe(true);
    expect(screen.container.innerHTML).not.toContain('pulse-chart:');
    expect(port.separate).toMatchObject({ 'message-1': true, 'message-2': false });
  });
  it('quotes what a reply answers inside its bubble and marks replies, saved and a reminder on the corner', async () => {
    const fixture = thread('Who has the swap list?');
    fixture.messages.push({ id: 'message-2', conversationID: 'conversation-1', senderKind: 'member', senderName: 'Darnell', body: 'I do, posting it now', createdAt: '2026-11-14T15:05:00Z', readAt: null, parentMessageID: 'message-1' });
    port.replyCounts = { 'message-1': 2 };
    port.actionState = { canEdit: false, saved: true, reminders: [{ id: 'reminder-1' }], reactions: [] };
    port.loadThread.mockResolvedValue(fixture);
    screen = await render(h(ConversationScreen));
    const quote = screen.container.querySelector('[data-testid="bubble-quote"]');
    expect(quote?.textContent).toBe('Replying to Tamarack committee memberWho has the swap list?');
    expect(screen.container.querySelectorAll('[data-testid="bubble-replies-mark"]')).toHaveLength(1);
    expect(screen.container.querySelectorAll('[data-testid="bubble-saved-mark"]')).toHaveLength(2);
    expect(screen.container.querySelectorAll('[data-testid="bubble-reminder-mark"]')).toHaveLength(2);
    expect(text()).not.toContain('View replies');
    const labels = [...screen.container.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label') ?? '');
    expect(labels.some((label) => label.endsWith(': Who has the swap list? 2 replies'))).toBe(true);
    expect(labels.some((label) => label.endsWith(': I do, posting it now. Replying to Tamarack committee member'))).toBe(true);
    expect(port.extras['message-1']?.map((action) => action.name)).toEqual(['openReplies']);
    expect(port.extras['message-2']?.map((action) => action.name)).toEqual(['openQuote']);
    // A tap on the replies mark opens them; a tap on the quote opens what it answers.
    await press(screen.container.querySelector('[data-testid="bubble-replies-mark"]')!);
    expect(text()).toContain('Replies to message-1');
  });

  // A message saved, or with a reminder set, in an earlier
  // visit is marked as the conversation opens, before its menu is read; once
  // read, the message's own state wins.
  it('marks saved and reminder messages as the conversation opens, and the message\'s own state wins once read', async () => {
    const fixture = thread('Who has the swap list?');
    fixture.messages.push({ id: 'message-2', conversationID: 'conversation-1', senderKind: 'member', senderName: 'Marcus', body: 'I do', createdAt: '2026-11-14T15:05:00Z', readAt: null, parentMessageID: null });
    port.marks = { saved: new Set(['message-1']), reminded: new Set(['message-2']) };
    port.loadThread.mockResolvedValue(fixture);
    screen = await render(h(ConversationScreen));
    expect(screen.container.querySelectorAll('[data-testid="bubble-saved-mark"]')).toHaveLength(1);
    expect(screen.container.querySelectorAll('[data-testid="bubble-reminder-mark"]')).toHaveLength(1);
    expect(port.known['message-1']).toEqual({ saved: true, reminder: false });
    expect(port.known['message-2']).toEqual({ saved: false, reminder: true });
    await screen.unmount();
    port.actionState = { canEdit: false, saved: false, reminders: [], reactions: [] };
    screen = await render(h(ConversationScreen));
    expect(screen.container.querySelectorAll('[data-testid="bubble-saved-mark"]')).toHaveLength(0);
    expect(screen.container.querySelectorAll('[data-testid="bubble-reminder-mark"]')).toHaveLength(0);
  });

  // Tooling ledger 1444: the person at the top is the other side of the
  // thread, named from their own newest message, for either reader; before
  // they have written, the thread's stored title and initials stay.
  it.each<{ reader: 'member' | 'steward'; name: string; role: string; initials: string }>([
    { reader: 'member', name: 'Dylan Kowalski', role: 'Committee', initials: 'DK' },
    { reader: 'steward', name: 'Marcus Greene', role: 'Worker', initials: 'MG' },
  ])('floats the other side at the top for a $reader reader', async ({ reader, name, role, initials }) => {
    const fixture = thread('Can you list the new issues?');
    fixture.conversation = { ...fixture.conversation, title: 'Training access · Marcus', initials: 'DK' };
    fixture.readerIsStaff = reader === 'steward';
    fixture.messages = [
      { id: 'message-1', conversationID: 'conversation-1', senderKind: 'steward', senderName: 'Dylan Kowalski', body: 'Can you list the new issues?', createdAt: '2026-11-14T15:00:00Z', readAt: null, parentMessageID: null },
      { id: 'message-2', conversationID: 'conversation-1', senderKind: 'member', senderName: 'Marcus Greene', body: 'Nine this month.', createdAt: '2026-11-14T15:05:00Z', readAt: null, parentMessageID: null },
    ];
    port.app.practiceStaff = reader === 'steward';
    port.loadThread.mockResolvedValue(fixture);
    screen = await render(h(ConversationScreen));
    expect(port.person).toEqual({ name, role, initials });
    expect(screen.container.querySelector('header')?.textContent).toBe(name);
  });

  it('keeps the stored title and initials until the other side has written', async () => {
    const fixture = thread('Hello');
    fixture.conversation = { ...fixture.conversation, title: 'Training access · Marcus', initials: 'DK' };
    fixture.messages = [{ id: 'message-1', conversationID: 'conversation-1', senderKind: 'member', senderName: 'Marcus Greene', body: 'Hello', createdAt: '2026-11-14T15:00:00Z', readAt: null, parentMessageID: null }];
    port.loadThread.mockResolvedValue(fixture);
    screen = await render(h(ConversationScreen));
    expect(port.person).toEqual({ name: 'Training access · Marcus', role: 'Committee', initials: 'DK' });
  });

  it('offers earlier messages in the session language', async () => {
    port.app.memberLanguage = 'es';
    port.hasEarlier = true;
    port.loadThread.mockResolvedValue(thread('Mensaje original'));
    screen = await render(h(ConversationScreen));
    expect(text()).toContain('Mensaje original');
    expect(text()).toContain('Mostrar mensajes anteriores');
  });

  // #16409: seen on iPhone at largest text in Spanish when a second Steward
  // answered — the name and DELEGADO/A shared one non-wrapping row and the
  // role label clipped off the right edge.
  it.each<['en' | 'es', string]>([['en', 'COMMITTEE'], ['es', 'COMITÉ']])(
    'wraps a second committee member sender name and role label instead of clipping (%s)',
    async (language, roleWord) => {
      port.app = { ...port.app, memberLanguage: language, dashboard: { member: { id: member, chapterID: 'chapter-a', language } } };
      const fixture = thread('Payroll confirmed the error.');
      fixture.conversation = { ...fixture.conversation, title: 'Martín Silva', initials: 'MS', counterpartRole: 'steward' };
      fixture.messages = [
        { id: 'message-1', conversationID: 'conversation-1', senderKind: 'steward', senderName: 'Madison Donahue', body: 'Payroll confirmed the error.', createdAt: '2026-11-14T15:00:00Z', readAt: null, parentMessageID: null },
        { id: 'message-2', conversationID: 'conversation-1', senderKind: 'steward', senderName: 'Martín Silva', body: 'Following up today.', createdAt: '2026-11-14T15:05:00Z', readAt: null, parentMessageID: null },
      ];
      port.loadThread.mockResolvedValue(fixture);
      port.captureViews = true;
      port.views.length = 0;
      screen = await render(h(ConversationScreen));
      const parts = (children: ReactNode) => Children.toArray(children).filter((child) => isValidElement<{ style?: unknown; children?: ReactNode }>(child));
      const line = port.views.map((view) => ({ style: StyleSheet.flatten(view.style) as Record<string, unknown>, parts: parts(view.children as ReactNode) }))
        .find((view) => view.parts.some((part) => part.props.children === 'Madison Donahue'));
      expect(line).toBeDefined();
      expect(line!.parts).toHaveLength(2);
      expect(line!.style).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', maxWidth: '100%' });
      expect(String(line!.parts[1]!.props.children).replaceAll('\u2060', '')).toBe(roleWord);
      for (const part of line!.parts) expect(StyleSheet.flatten(part.props.style)).toMatchObject({ flexShrink: 1 });
    },
  );

  // #11607: a steward reply from the steward desk is stamped with the fixed
  // name "Chapter steward", and the general steward thread carries it as its
  // title; a Spanish reader saw both in English. A member who signs a message
  // that way keeps the name as written, as on the website.
  it.each<{ language: 'en' | 'es'; kind: 'steward' | 'member'; shown: string; hidden: string | null }>([
    { language: 'es', kind: 'steward', shown: 'Comité de la campaña', hidden: 'Campaign committee' },
    { language: 'en', kind: 'steward', shown: 'Campaign committee', hidden: null },
    { language: 'es', kind: 'member', shown: 'Campaign committee', hidden: 'Comité de la campaña' },
  ])('names a $kind sender called Campaign committee in $language', async ({ language, kind, shown, hidden }) => {
    port.app.memberLanguage = language;
    const fixture = thread('Hola');
    fixture.messages[0] = { ...fixture.messages[0]!, senderKind: kind, senderName: 'Campaign committee' };
    fixture.readerIsStaff = kind === 'member';
    // The general steward thread a member starts carries the same fixed title
    // (#12263); a steward reading a member's thread sees it as written.
    fixture.conversation = { ...fixture.conversation, title: 'Campaign committee', initials: 'CS' };
    port.loadThread.mockResolvedValue(fixture);
    screen = await render(h(ConversationScreen));
    expect(text()).toContain(shown);
    if (hidden) expect(text()).not.toContain(hidden);
    const rows = [...screen.container.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label') ?? '');
    // #13576: sender, then time, then text.
    expect(rows.some((label) => label.startsWith(`${shown}, `) && label.endsWith(': Hola'))).toBe(true);
  });

  // #9530: the day divider, each message's time and the active time read on
  // the reader's delivered group clock with the zone named, in the app language.
  it.each<{ language: 'en' | 'es'; day: string; time: string; active: string }>([
    { language: 'en', day: 'Mon, Nov 23, 2026', time: '9:15 PM PST', active: 'Private conversation · active Nov 23, 2026, 9:15 PM PST' },
    { language: 'es', day: 'lun, 23 nov 2026', time: '9:15 p. m. PST', active: 'Conversación privada · activa 23 nov 2026, 9:15 p. m. PST' },
  ])('shows message times on the group clock in $language', async ({ language, day, time, active }) => {
    port.app.memberLanguage = language;
    port.app.session = { user: { id: member }, access_token: 'fixture-token' };
    port.app.chapterMemberships = [{ chapterID: 'chapter-a', selected: true }];
    port.clock.mockResolvedValue({ error: null, data: { released: true,
      organization: { timeZone: 'America/New_York' }, chapters: [{ chapterId: 'chapter-a', timeZone: 'America/Chicago' }],
      memberClock: { chapterId: 'chapter-a', timeZone: 'America/Los_Angeles' },
    } });
    const late = thread('Late reply');
    late.conversation.updatedAt = '2026-11-24T05:15:00Z';
    late.messages[0]!.createdAt = '2026-11-24T05:15:00Z';
    port.loadThread.mockResolvedValue(late);
    screen = await render(h(ConversationScreen));
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(port.clock).toHaveBeenCalled();
    expect.soft(text()).toContain(day);
    expect.soft(text()).toContain(time);
    expect.soft(text()).toContain(active);
    expect.soft(text()).not.toContain('Nov 24');
  });

  it.each<['en' | 'es', boolean, 'plain' | 'steward' | 'reply' | 'edit', string]>([
    ['en', true, 'plain', 'Send message'],
    ['es', true, 'plain', 'Enviar mensaje'],
    ['en', false, 'plain', 'Send message'],
    ['en', true, 'steward', 'Send message'],
    ['en', false, 'steward', 'Send message'],
    ['en', true, 'reply', 'Send message'],
    ['en', false, 'reply', 'Send message'],
    ['en', true, 'edit', 'Send message'],
    ['en', false, 'edit', 'Send message'],
  ])('routes %s private messaging (practice %s, %s)', async (language, practice, kind, sendLabel) => {
    const message = 'Please check the rehearsal schedule.';
    const original = thread('A seeded message');
    if (kind === 'steward') { original.readerIsStaff = true; port.app.practiceStaff = true; }
    if (kind === 'edit') original.messages[0]!.senderKind = 'member';
    port.app.memberLanguage = language;
    port.loadThread.mockResolvedValue(original);
    port.rpc.mockResolvedValue({ error: null, data: { id: 'written-1', conversation_id: 'conversation-1', body: message, sender_kind: 'member', sender_name: 'Worker', created_at: '2026-11-14T15:00:00Z', read_at: null, parent_message_id: 'message-1' } });
    function PracticeConversation() {
      port.app.sharedDemoVisit = useSharedDemoVisit('authenticated', member, kind === 'steward' ? 'steward' : 'member');
      return h(ConversationScreen);
    }
    screen = await render(h(practice ? PracticeConversation : ConversationScreen));
    if (kind === 'reply' || kind === 'edit') await act(async () => { port.compose!(kind); });
    await type(screen.container.querySelector('textarea')!, message);
    await press(getExposed(screen.container, sendLabel));
    const rpc = kind === 'reply' ? 'reply_to_member_message' : 'edit_member_message';
    if (practice) {
      expect(port.sendThread).not.toHaveBeenCalled();
      expect(port.sendSteward).not.toHaveBeenCalled();
      expect(port.rpc).not.toHaveBeenCalled();
      expect(text()).toContain('A seeded message');
      expect(text()).toContain(message);
      expect(text()).toContain(language === 'es'
        ? 'Solo práctica: se mantiene en esta visita de demostración y no se guardó nada.'
        : 'Practice only: kept for this demo visit, and nothing was saved.');
    } else if (kind === 'plain' || kind === 'steward') {
      const send = kind === 'steward' ? port.sendSteward : port.sendThread;
      expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ userId: member }), 'conversation-1', message, expect.any(String));
    } else {
      expect(port.rpc).toHaveBeenCalledExactlyOnceWith(rpc, expect.objectContaining({ p_message_id: 'message-1', p_body: message }));
    }
  });

  // #16468: a reply sent again after a lost answer, or after a gateway's, is the same reply.
  it.each([
    [0, { code: '', message: 'TypeError: Network request failed' }], [502, { message: '<html>Bad gateway</html>' }], [504, { message: '<html>Gateway time-out</html>' }],
  ])('sends a reply again under its first key after status %i, and the same words later under a new one', async (status, error) => {
    port.loadThread.mockResolvedValue(thread('A seeded message'));
    const lost = { data: null, error, status };
    port.rpc.mockResolvedValueOnce(lost).mockResolvedValueOnce({ error: null, data: { id: 'written-1', conversation_id: 'conversation-1', body: 'Yes', sender_kind: 'member',
      sender_name: 'Worker', created_at: '2026-11-14T15:00:00Z', read_at: null, parent_message_id: 'message-1' } }).mockResolvedValueOnce(lost);
    screen = await render(h(ConversationScreen));
    const reply = async () => {
      await act(async () => { port.compose!('reply'); });
      await type(screen!.container.querySelector('textarea')!, 'Yes');
    };
    const send = async () => { await press(getExposed(screen!.container, 'Send message')); };
    await reply();
    await send();
    expect(text()).toContain('Your message was not confirmed.');
    await send();
    await reply();
    await send();
    const keys = port.rpc.mock.calls.map(([, args]) => args?.p_operation_id);
    expect(keys).toHaveLength(3);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('keeps the loaded messages through a failed refresh and a timed-out one, and a later success clears the notice', async () => {
    port.loadThread.mockResolvedValueOnce(thread('Your meeting is Tuesday.'));
    screen = await render(h(ConversationScreen));
    expect(text()).toContain('Your meeting is Tuesday.');
    port.loadThread.mockRejectedValueOnce(new Error('offline'));
    await tick();
    expect(text()).toContain('Your meeting is Tuesday.');
    expect(text()).toContain(notUpdated);
    expect(text()).not.toContain('Conversation not available');
    port.loadThread.mockRejectedValueOnce(new ReadDeadlineError());
    await tick();
    expect(text()).toContain('Your meeting is Tuesday.');
    expect(text()).toContain(notUpdated);
    port.loadThread.mockResolvedValueOnce(thread('Your meeting moved to Wednesday.'));
    await tick();
    expect(text()).toContain('Your meeting moved to Wednesday.');
    expect(text()).not.toContain(notUpdated);
  });

  // #8798: a server refusal (a permission error, or a session
  // the server no longer accepts) clears the thread like a removal does.
  it.each([{ code: '42501', message: 'permission denied' }, { code: 'PGRST301', message: 'JWT expired' }])('clears the conversation when a refresh is refused with $code', async (refusal) => {
    port.loadThread.mockResolvedValueOnce(thread('Your meeting is Tuesday.'));
    screen = await render(h(ConversationScreen));
    port.loadThread.mockRejectedValueOnce(refusal);
    await tick();
    expect(text()).not.toContain('Your meeting is Tuesday.');
    expect(text()).not.toContain(notUpdated);
    expect(text()).toContain('Conversation not available');
  });

  it('still clears the conversation when a refresh says it was removed or access changed', async () => {
    port.loadThread.mockResolvedValueOnce(thread('Your meeting is Tuesday.'));
    screen = await render(h(ConversationScreen));
    port.loadThread.mockResolvedValueOnce(null);
    await tick();
    expect(text()).not.toContain('Your meeting is Tuesday.');
    expect(text()).toContain('Conversation not available');
  });

  // #15650: a saved message opened from Later that was removed or is no longer
  // the reader's names the message, not the conversation around it. Try again
  // appears only for a read that failed.
  it.each([
    { language: 'en', gone: 'Selected message unavailable', why: 'The message may have been removed, or you may not have access to it.', conversation: 'Conversation not available', again: 'Try again' },
    { language: 'es', gone: 'Mensaje seleccionado no disponible', why: 'Puede que el mensaje se haya eliminado o que no tengas acceso a él.', conversation: 'Conversación no disponible', again: 'Reintentar' },
  ])('names the selected message when it can no longer be shown ($language)', async ({ language, gone, why, conversation, again }) => {
    port.app.memberLanguage = language;
    port.params = { id: 'conversation-1', message: 'message-1' };
    port.loadThread.mockResolvedValueOnce(null);
    screen = await render(h(ConversationScreen));
    expect(text()).toContain(gone);
    expect(text()).toContain(why);
    expect(text()).not.toContain(conversation);
    expect(text()).not.toContain(again);
    await screen.unmount();
    port.loadThread.mockRejectedValueOnce(new ReadDeadlineError());
    screen = await render(h(ConversationScreen));
    expect(text()).toContain(conversation);
    expect(text()).toContain(again);
    expect(text()).not.toContain(gone);
  });

  it('shows the unavailable state only for a failed first load, and a later successful refresh clears it without Try again', async () => {
    port.loadThread.mockRejectedValueOnce(new ReadDeadlineError());
    screen = await render(h(ConversationScreen));
    expect(text()).toContain('Conversation not available');
    expect(text()).toContain('could not be loaded securely');
    port.loadThread.mockResolvedValueOnce(thread('Your meeting is Tuesday.'));
    await tick();
    expect(text()).toContain('Your meeting is Tuesday.');
    expect(text()).not.toContain('Conversation not available');
    expect(text()).not.toContain(notUpdated);
  });

  async function boot() {
    const actor = port.app;
    port.app = { ...actor, mode: 'booting', dashboard: null, organizationID: null, authorizedRoles: [] };
    await screen!.rerender(h(ConversationScreen));
    expect(text()).not.toContain('Your meeting is Tuesday.');
    expect(screen!.container.querySelector('textarea')).toBeNull();
    expect(screen!.container.querySelector('header')!.textContent).toBe('Messages');
    return actor;
  }

  it.each<'plain' | 'reply' | 'edit'>(['plain', 'reply', 'edit'])('holds the %s draft and its choice through resume, hidden until a fresh read succeeds', async (choice) => {
    port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.'));
    screen = await render(h(ConversationScreen));
    if (choice !== 'plain') await act(async () => { port.compose!(choice); });
    await type(privateField(), 'Unfinished private reply');
    const actor = await boot();
    let finish!: (value: MemberConversationThread) => void;
    port.loadThread.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    port.app = actor;
    await screen.rerender(h(ConversationScreen));
    expect(screen.container.querySelector('textarea')).toBeNull();
    expect(screen.container.querySelector('header')!.textContent).toBe('Messages');
    expect(text()).not.toContain('Your meeting is Tuesday.');
    await act(async () => { finish(thread('Your meeting is Tuesday.')); });
    expect((privateField() as HTMLTextAreaElement).value).toBe('Unfinished private reply');
    if (choice !== 'plain') getExposed(screen.container, choice === 'edit' ? 'Cancel editing' : 'Cancel reply');
    if (choice !== 'plain') expect(port.loadThread).toHaveBeenCalledWith(member, 'conversation-1', { messageID: 'message-1', staff: false });
    expect(port.sendThread).not.toHaveBeenCalled();
  });

  it.each<'reply' | 'edit'>(['reply', 'edit'])('retires a held %s when its message is removed but the conversation remains readable', async (choice) => {
    port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.'));
    screen = await render(h(ConversationScreen));
    await act(async () => { port.compose!(choice); });
    await type(privateField(), 'Draft for a removed message');
    const actor = await boot();
    port.loadThread.mockImplementation((_user: string, _id: string, options: { messageID?: string }) => Promise.resolve(options.messageID ? null : thread('Fresh permitted conversation')));
    port.app = actor;
    await screen.rerender(h(ConversationScreen));
    expect(text()).toContain('Fresh permitted conversation');
    expect(privateField().value).toBe('');
    expect(text()).not.toContain(choice === 'edit' ? 'Cancel editing' : 'Cancel reply');
    expect(port.sendThread).not.toHaveBeenCalled();
  });

  // A11Y-UNIONGROUND-NATIVE-SCREEN-READER-MISSES-OUTCOMES-AND-CONTROLS-20261129
  // (#10918): the reason a message did not go was spoken on iOS only; its
  // line's live region was mounted with its words, which Android drops.
  // Tooling ledger 1445: a send that was saved but whose refresh failed says
  // so, and offers no Retry (a retry would send the message twice).
  describe.each(['en', 'es'])('private send completion in %s', (language) => {
    beforeEach(() => { port.app.memberLanguage = language; });
    const field = () => screen!.container.querySelector('textarea')!;
    const send = () => press(getExposed(screen!.container, language === 'es' ? 'Enviar mensaje' : 'Send message'));

    it.each(['member', 'steward'])('preserves edits made before %s delivery even if the words match', async (role) => {
      const staff = role === 'steward';
      port.app.practiceStaff = staff;
      const writer = staff ? port.sendSteward : port.sendThread;
      let finish!: () => void;
      writer.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
      const message = 'Agenda';
      port.loadThread.mockResolvedValueOnce({ ...thread('Earlier'), readerIsStaff: staff })
        .mockResolvedValue({ ...thread(message), readerIsStaff: staff });
      screen = await render(h(ConversationScreen));
      await type(field(), message);
      await send();
      await type(field(), 'Next');
      if (staff) await type(field(), message);
      await act(async () => { finish(); });
      expect(field().value === (staff ? message : 'Next')).toBe(true);
      expect(writer).toHaveBeenCalledTimes(1);
      const label = language === 'es' ? 'Mensajes de la conversación' : 'Conversation messages';
      const history = screen.container.querySelector(`[aria-label="${label}"]`);
      expect(history?.textContent?.split(message).length).toBe(2);
    });

    it.each(['success', 'failure'])('clears once at delivery, never on refresh %s', async (outcome) => {
      let finish!: () => void;
      port.loadThread.mockResolvedValueOnce(thread('Earlier')).mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => { finish = resolve; });
        if (outcome === 'failure') throw new Error('offline');
        return thread('Delivered');
      });
      screen = await render(h(ConversationScreen));
      await type(field(), 'Delivered');
      await send();
      expect(field().value.length).toBe(0);
      await type(field(), 'Next');
      await act(async () => { finish(); });
      expect(field().value === 'Next').toBe(true);
      expect(port.sendThread).toHaveBeenCalledTimes(1);
      if (outcome === 'failure') {
        expect(text().includes(language === 'es' ? 'Mensaje guardado. No se puede actualizar ahora.' : 'Message saved. Refresh is unavailable.')).toBe(true);
        expect(() => getExposed(screen!.container, language === 'es' ? 'Reintentar' : 'Retry')).toThrow();
      }
    });

    it.each<'reply' | 'edit'>(['reply', 'edit'])('keeps the newer choice during %s confirmation', async (kind) => {
      const source = thread('Earlier');
      source.messages[0]!.senderKind = 'member';
      port.loadThread.mockResolvedValue(source);
      let finish!: () => void;
      port.rpc.mockImplementation(async () => {
        await new Promise<void>((resolve) => { finish = resolve; });
        return { error: null, data: { id: kind === 'edit' ? 'message-1' : 'written-1', conversation_id: 'conversation-1',
          body: 'Submitted', sender_kind: 'member', sender_name: 'Worker', created_at: '2026-11-14T15:02:00Z', read_at: null, parent_message_id: null } };
      });
      screen = await render(h(ConversationScreen));
      await act(async () => { port.compose!(kind); });
      await type(field(), 'Submitted');
      await send();
      await act(async () => { port.compose!(kind === 'reply' ? 'edit' : 'reply'); });
      // Opening an edit loads the source without a text change event.
      if (kind === 'edit') await type(field(), 'Next');
      await act(async () => { finish(); });
      expect(field().value === (kind === 'reply' ? 'Earlier' : 'Next')).toBe(true);
      const cancelEdit = language === 'es' ? 'Cancelar edición' : 'Cancel editing';
      const cancelReply = language === 'es' ? 'Cancelar respuesta' : 'Cancel reply';
      getExposed(screen.container, kind === 'reply' ? cancelEdit : cancelReply);
      expect(port.rpc).toHaveBeenCalledTimes(1);
    });

    it('leaves a reopened conversation alone when the old send completes', async () => {
      let finish!: () => void;
      port.sendThread.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
      port.loadThread.mockResolvedValue(thread('Earlier'));
      screen = await render(h(ConversationScreen));
      await type(field(), 'Submitted');
      await send();
      await screen.unmount();
      screen = await render(h(ConversationScreen));
      await type(field(), 'Next');
      await act(async () => { finish(); });
      expect(field().value === 'Next').toBe(true);
      expect(port.sendThread).toHaveBeenCalledTimes(1);
      expect(port.loadThread).toHaveBeenCalledTimes(2);
    });

    it('keeps the input and retry on refusal', async () => {
      port.loadThread.mockResolvedValue(thread('Earlier'));
      port.sendThread.mockRejectedValue(new Error('offline'));
      screen = await render(h(ConversationScreen));
      await type(field(), 'Unconfirmed');
      await send();
      expect(field().value === 'Unconfirmed').toBe(true);
      expect(text().includes(language === 'es' ? 'Tu mensaje no se confirmó.' : 'Your message was not confirmed.')).toBe(true);
      getExposed(screen.container, language === 'es' ? 'Reintentar' : 'Retry');
      expect(port.sendThread).toHaveBeenCalledTimes(1);
    });

    // #14837: a steward who can no longer read the conversation keeps the reply
    // and is told who can open steward reading; it is not a retryable failure.
    const addressedTo = (stewardUserId: string | null) => {
      const base = thread('Overtime note from the worker');
      return { ...base, readerIsStaff: true, conversation: { ...base.conversation, stewardUserId } };
    };

    it('keeps a refused reply on a thread addressed to another committee member and names who can open committee member reading', async () => {
      port.app.practiceStaff = true;
      try {
        port.loadThread.mockResolvedValue(addressedTo('steward-elsewhere'));
        port.sendSteward.mockRejectedValueOnce({ code: '22023', message: 'conversation not found', details: 'steward_reading_closed' });
        screen = await render(h(ConversationScreen));
        expect(text()).toContain('Overtime note from the worker');
        await type(field(), 'Checking in on the overtime');
        await send();
        expect(field().value).toBe('Checking in on the overtime');
        expect(text()).toContain(language === 'es' ? 'esta conversación no está disponible para ti como miembro del comité' : 'this conversation is not available to you as a committee member');
        expect(text()).toContain(language === 'es' ? 'Administrador/a de tu campaña' : 'campaign’s Admin');
        expect(exposedElements(screen.container).map((node) => node.getAttribute('aria-label'))).not.toContain(language === 'es' ? 'Reintentar' : 'Retry');
        expect(port.sendSteward).toHaveBeenCalledTimes(1);
        expect(text()).not.toContain('Overtime note from the worker');
      } finally {
        port.app.practiceStaff = false;
      }
    });

    // #16003: writing ended with the request; the conversation stays readable.
    it('keeps the conversation and the reply when the request it rested on has ended, and offers no Retry', async () => {
      port.app.practiceStaff = true;
      try {
        port.loadThread.mockResolvedValue(addressedTo(null));
        port.sendSteward.mockRejectedValueOnce({ code: '22023', message: 'conversation unavailable', details: 'steward_request_ended' });
        screen = await render(h(ConversationScreen));
        await type(field(), 'One more thing');
        await send();
        expect(field().value).toBe('One more thing');
        expect(text()).toContain(language === 'es' ? 'Esta solicitud está cerrada, así que esta conversación no admite otro mensaje.' : 'This request is closed, so this conversation takes no further message.');
        expect(text()).toContain('Overtime note from the worker');
        expect(exposedElements(screen.container).map((node) => node.getAttribute('aria-label'))).not.toContain(language === 'es' ? 'Reintentar' : 'Retry');
      } finally {
        port.app.practiceStaff = false;
      }
    });

    // #15027: the background refresh that then finds the conversation hidden
    // used to clear the kept reply; the screen now says it is unavailable and
    // keeps the text readable and selectable until the person leaves.
    it('keeps a refused reply through a refresh that finds the conversation hidden', async () => {
      port.app.practiceStaff = true;
      try {
        port.loadThread.mockResolvedValueOnce(addressedTo('steward-elsewhere'));
        port.sendSteward.mockRejectedValueOnce({ code: '22023', message: 'conversation not found', details: 'steward_reading_closed' });
        screen = await render(h(ConversationScreen));
        await type(field(), 'Checking in on the overtime');
        await send();
        port.loadThread.mockResolvedValueOnce(null);
        await tick();
        expect(text()).toContain(language === 'es' ? 'Conversación no disponible' : 'Conversation not available');
        expect(text()).toContain(language === 'es' ? 'Ya no puedes escribir en esta conversación. Se conserva tu texto.' : 'You can no longer write in this conversation. Your text is kept.');
        expect(text()).toContain('Checking in on the overtime');
        expect(port.sendSteward).toHaveBeenCalledTimes(1);
      } finally {
        port.app.practiceStaff = false;
      }
    });

    it('keeps a typed reply when a refresh finds the conversation hidden before it is sent', async () => {
      port.loadThread.mockResolvedValueOnce(thread('Earlier'));
      screen = await render(h(ConversationScreen));
      await type(field(), 'A reply not sent yet');
      port.loadThread.mockResolvedValueOnce(null);
      await tick();
      expect(text()).toContain(language === 'es' ? 'Ya no puedes escribir en esta conversación. Se conserva tu texto.' : 'You can no longer write in this conversation. Your text is kept.');
      expect(text()).toContain('A reply not sent yet');
    });

    // #15027: the refresh's refusal branch keeps the text too.
    it('keeps a typed reply when a refresh is refused', async () => {
      port.loadThread.mockResolvedValueOnce(thread('Earlier'));
      screen = await render(h(ConversationScreen));
      await type(field(), 'A reply before the refusal');
      port.loadThread.mockRejectedValueOnce({ code: '42501', message: 'permission denied' });
      await tick();
      expect(text()).toContain(language === 'es' ? 'Ya no puedes escribir en esta conversación. Se conserva tu texto.' : 'You can no longer write in this conversation. Your text is kept.');
      expect(text()).toContain('A reply before the refusal');
    });

    // #15027: when the thread comes back, the kept text is
    // back in the composer and no longer shown as kept.
    it('puts a kept reply back in the composer when a later refresh returns the conversation', async () => {
      port.loadThread.mockResolvedValueOnce(thread('Earlier'));
      screen = await render(h(ConversationScreen));
      await type(field(), 'A reply to bring back');
      port.loadThread.mockResolvedValueOnce(null);
      await tick();
      expect(text()).toContain('A reply to bring back');
      port.loadThread.mockResolvedValueOnce(thread('Earlier'));
      await tick();
      expect(field().value).toBe('A reply to bring back');
      expect(text()).not.toContain(language === 'es' ? 'Se conserva tu texto.' : 'Your text is kept.');
    });

    // #15782: a refusal in passing puts the words aside; brought back, they are
    // still the message whose answer was lost.
    it('sends words a refused refresh brought back under the key of the send whose answer was lost', async () => {
      port.loadThread.mockResolvedValue(thread('Earlier'));
      port.sendThread.mockRejectedValue(new TypeError('Network request failed'));
      screen = await render(h(ConversationScreen));
      const send = async () => { await press(getExposed(screen!.container, language === 'es' ? 'Enviar mensaje' : 'Send message')); await act(async () => { await vi.advanceTimersByTimeAsync(0); }); };
      await type(field(), 'Please call me.');
      await send();
      port.loadThread.mockRejectedValueOnce({ code: '42501', message: 'permission denied' });
      await tick();
      await tick();
      expect(field().value).toBe('Please call me.');
      await send();
      expect(port.sendThread).toHaveBeenCalledTimes(2);
      expect(port.sendThread.mock.calls[1]![3]).toBe(port.sendThread.mock.calls[0]![3]);
    });

    // #15043: the kept text can be selected and copied, and Try again after a
    // refused refresh puts it back in the composer.
    it('keeps a refused refresh\'s text selectable, and Try again puts it back in the composer', async () => {
      port.loadThread.mockResolvedValueOnce(thread('Earlier'));
      screen = await render(h(ConversationScreen));
      await type(field(), 'A reply to copy');
      port.loadThread.mockRejectedValueOnce({ code: '42501', message: 'permission denied' });
      await tick();
      const kept = screen.container.querySelector('[data-testid="conversation-kept-draft"] [data-selectable="true"]');
      expect(kept?.textContent).toBe('A reply to copy');
      port.loadThread.mockResolvedValue(thread('Earlier'));
      await press(getExposed(screen.container, language === 'es' ? 'Reintentar' : 'Try again'));
      await tick();
      expect(field().value).toBe('A reply to copy');
      expect(text()).not.toContain(language === 'es' ? 'Ya no puedes escribir en esta conversación. Se conserva tu texto.' : 'You can no longer write in this conversation. Your text is kept.');
    });

    // #15043: a kept edit or reply returns with its target, never
    // as a new message.
    it.each<'reply' | 'edit'>(['reply', 'edit'])('brings a kept %s back with its target when the conversation returns', async (kind) => {
      const source = thread('Earlier');
      source.messages[0]!.senderKind = 'member';
      port.loadThread.mockResolvedValue(source);
      screen = await render(h(ConversationScreen));
      await act(async () => { port.compose!(kind); });
      await type(field(), 'Kept with its target');
      port.loadThread.mockResolvedValueOnce(null);
      await tick();
      expect(text()).toContain('Kept with its target');
      await tick();
      expect(field().value).toBe('Kept with its target');
      getExposed(screen.container, kind === 'edit' ? (language === 'es' ? 'Cancelar edición' : 'Cancel editing') : (language === 'es' ? 'Cancelar respuesta' : 'Cancel reply'));
      expect(port.sendThread).not.toHaveBeenCalled();
      expect(port.rpc).not.toHaveBeenCalled();
    });

    it.each<'reply' | 'edit'>(['reply', 'edit'])('keeps the text to copy when the %s target is gone, never as a new message', async (kind) => {
      const source = thread('Earlier');
      source.messages[0]!.senderKind = 'member';
      port.loadThread.mockResolvedValueOnce(source);
      screen = await render(h(ConversationScreen));
      await act(async () => { port.compose!(kind); });
      await type(field(), 'Text for a removed message');
      port.loadThread.mockResolvedValueOnce(null);
      await tick();
      const without = thread('Something else');
      without.messages[0]!.id = 'message-2';
      port.loadThread.mockResolvedValue(without);
      await tick();
      expect(field().value).toBe('');
      const kept = screen.container.querySelector('[data-testid="conversation-kept-draft"] [data-selectable="true"]');
      expect(kept?.textContent).toBe('Text for a removed message');
      expect(text()).toContain(kind === 'edit'
        ? (language === 'es' ? 'El mensaje que editabas ya no está' : 'The message you were editing is no longer here')
        : (language === 'es' ? 'El mensaje que respondías ya no está' : 'The message you were answering is no longer here'));
      await press(getExposed(screen.container, language === 'es' ? 'Descartar' : 'Dismiss'));
      expect(screen.container.querySelector('[data-testid="conversation-kept-draft"]')).toBeNull();
      expect(port.sendThread).not.toHaveBeenCalled();
      expect(port.rpc).not.toHaveBeenCalled();
    });

    // #15043: a send in flight when the refresh hides the
    // conversation is not kept, so it is never offered to send again.
    it('does not keep a reply whose send is in flight when a refresh hides the conversation', async () => {
      port.sendThread.mockReturnValueOnce(new Promise<void>(() => undefined));
      port.loadThread.mockResolvedValueOnce(thread('Earlier'));
      screen = await render(h(ConversationScreen));
      await type(field(), 'Sending now');
      await send();
      port.loadThread.mockResolvedValueOnce(null);
      await tick();
      expect(text()).not.toContain('Sending now');
      expect(screen.container.querySelector('[data-testid="conversation-kept-draft"]')).toBeNull();
      port.loadThread.mockResolvedValueOnce(thread('Earlier'));
      await tick();
      expect(field().value).toBe('');
      expect(port.sendThread).toHaveBeenCalledTimes(1);
    });

    // #15043 follow-up (#15070): a send in flight when a
    // refresh hides the conversation keeps its text only if it is refused
    // outright; newer text typed meanwhile is kept; a redacted target is gone.
    it.each<'refused' | 'unconfirmed'>(['refused', 'unconfirmed'])('keeps an in-flight reply hidden by a refresh only when its send is %s outright', async (outcome) => {
      let fail!: (reason: unknown) => void;
      port.sendThread.mockReturnValueOnce(new Promise<void>((_resolve, reject) => { fail = reject; }));
      port.loadThread.mockResolvedValueOnce(thread('Earlier'));
      screen = await render(h(ConversationScreen));
      await type(field(), 'Sent as access ended');
      await send();
      port.loadThread.mockResolvedValueOnce(null);
      await tick();
      expect(text()).not.toContain('Sent as access ended');
      await act(async () => { fail(outcome === 'refused' ? { code: '42501', message: 'permission denied' } : new Error('network down')); });
      const kept = screen.container.querySelector('[data-testid="conversation-kept-draft"] [data-selectable="true"]');
      if (outcome === 'refused') expect(kept?.textContent).toBe('Sent as access ended');
      else expect(kept).toBeNull();
      expect(port.sendThread).toHaveBeenCalledTimes(1);
    });

    it('keeps text typed after a send started when a refresh hides the conversation', async () => {
      port.sendThread.mockReturnValueOnce(new Promise<void>(() => undefined));
      port.loadThread.mockResolvedValueOnce(thread('Earlier'));
      screen = await render(h(ConversationScreen));
      await type(field(), 'First reply');
      await send();
      await type(field(), 'A second thought');
      port.loadThread.mockResolvedValueOnce(null);
      await tick();
      expect(screen.container.querySelector('[data-testid="conversation-kept-draft"] [data-selectable="true"]')?.textContent).toBe('A second thought');
    });

    it('treats a redacted target as gone, keeping the edit to copy', async () => {
      const source = thread('Earlier');
      source.messages[0]!.senderKind = 'member';
      port.loadThread.mockResolvedValueOnce(source);
      screen = await render(h(ConversationScreen));
      await act(async () => { port.compose!('edit'); });
      await type(field(), 'Edit of a message later removed');
      port.loadThread.mockResolvedValueOnce(null);
      await tick();
      const redacted = thread('');
      redacted.messages[0] = { ...redacted.messages[0]!, senderKind: 'member', body: '', redactedAt: '2026-12-20T15:00:00Z' } as typeof redacted.messages[0];
      port.loadThread.mockResolvedValue(redacted);
      await tick();
      expect(field().value).toBe('');
      expect(screen.container.querySelector('[data-testid="conversation-kept-draft"] [data-selectable="true"]')?.textContent).toBe('Edit of a message later removed');
      expect(port.rpc).not.toHaveBeenCalled();
    });

    it.each<'reply' | 'edit'>(['reply', 'edit'])('sends a restored %s through its own call, not as a new message', async (kind) => {
      const source = thread('Earlier');
      source.messages[0]!.senderKind = 'member';
      port.loadThread.mockResolvedValue(source);
      port.rpc.mockResolvedValue({ error: null, data: { id: kind === 'edit' ? 'message-1' : 'written-1', conversation_id: 'conversation-1',
        body: 'Back with its target', sender_kind: 'member', sender_name: 'Worker', created_at: '2026-11-14T15:02:00Z', read_at: null, parent_message_id: null } });
      screen = await render(h(ConversationScreen));
      await act(async () => { port.compose!(kind); });
      await type(field(), 'Back with its target');
      port.loadThread.mockResolvedValueOnce(null);
      await tick();
      await tick();
      expect(field().value).toBe('Back with its target');
      await send();
      expect(port.rpc).toHaveBeenCalledTimes(1);
      expect(port.sendThread).not.toHaveBeenCalled();
    });

    it('keeps the unconfirmed message and Retry for the same answer without the steward-reading detail', async () => {
      port.app.practiceStaff = true;
      try {
        port.loadThread.mockResolvedValue(addressedTo(null));
        port.sendSteward.mockRejectedValueOnce({ code: '22023', message: 'conversation not found' });
        screen = await render(h(ConversationScreen));
        await type(field(), 'Checking in');
        await send();
        expect(field().value).toBe('Checking in');
        expect(text()).not.toMatch(/Grievance visibility|Visibilidad de los asuntos/);
        expect(text().includes(language === 'es' ? 'Tu mensaje no se confirmó.' : 'Your message was not confirmed.')).toBe(true);
        getExposed(screen.container, language === 'es' ? 'Reintentar' : 'Retry');
      } finally {
        port.app.practiceStaff = false;
      }
    });
  });

  it('offers no Retry after a send that was saved and only its refresh failed', async () => {
    const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    port.loadThread.mockResolvedValueOnce(thread('Your meeting is Tuesday.')).mockRejectedValue(new Error('offline'));
    port.sendThread.mockResolvedValue(undefined);
    screen = await render(h(ConversationScreen));
    await type(privateField(), 'Saved but not refreshed');
    await press(getExposed(screen.container, 'Send message')); await flush();
    expect(port.sendThread).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Message saved. Refresh is unavailable.');
    await type(privateField(), 'A new draft');
    expect(() => getExposed(screen!.container, 'Retry')).toThrow();
  });

  // A send whose answer was lost: the message may be there, and a second send would double it.
  describe('a private send whose answer never came', () => {
    const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    type Row = MemberConversationThread['messages'][number];
    const mine = (id: string, body: string, parentMessageID: string | null = null): Row => ({ id, conversationID: 'conversation-1', senderKind: 'member', senderName: 'Marcus', body, createdAt: '2026-11-14T16:00:00Z', readAt: null, parentMessageID });
    const withMine = (...rows: Row[]) => { const next = thread('Your meeting is Tuesday.'); next.messages.push(...rows); return next; };
    const send = async (words: string) => { await type(privateField(), words); await press(getExposed(screen!.container, 'Send message')); await flush(); };
    const notConfirmed = 'Your message was not confirmed.';

    it.each(['delivered', 'discarded'])('retires a reply key after the reply is %s, not after an empty read', async (outcome) => {
      port.loadThread.mockResolvedValue(withMine());
      port.rpc.mockResolvedValue({ data: null, error: { message: 'TypeError: Network request failed' }, status: 0 });
      screen = await render(h(ConversationScreen));
      // The mock's last rendered bubble becomes the delivered reply on refresh.
      const original = port.compose!;
      const reply = async () => {
        await act(async () => { original('reply'); });
        await send('Yes');
      };
      await reply();
      await press(getExposed(screen.container, 'Retry')); await flush();
      expect(privateField().value).toBe('Yes');
      if (outcome === 'delivered') port.loadThread.mockResolvedValue(withMine(mine('saved', 'Yes', 'message-1')));
      else await press(getExposed(screen.container, 'Cancel reply'));
      await tick(); await tick(); await tick();
      expect(privateField().value).toBe('');
      await reply();
      for (const call of port.rpc.mock.calls) expect(call[1]).toMatchObject({ p_message_id: 'message-1', p_body: 'Yes' });
      const keys = port.rpc.mock.calls.map(([, args]) => args?.p_operation_id);
      expect(keys).toHaveLength(3);
      expect(keys[1]).toBe(keys[0]);
      expect(keys[2]).toMatch(/^[0-9a-f-]{36}$/);
      expect(keys[2]).not.toBe(keys[0]);
    });

    it('is settled at once when the conversation already holds it', async () => {
      port.loadThread.mockResolvedValueOnce(thread('Your meeting is Tuesday.')).mockResolvedValue(withMine(mine('saved', 'I will bring the check.')));
      port.sendThread.mockRejectedValue(new TypeError('Network request failed'));
      screen = await render(h(ConversationScreen));
      await send('I will bring the check.');
      expect(port.sendThread).toHaveBeenCalledTimes(1);
      expect(privateField().value).toBe('');
      expect(text()).toContain('I will bring the check.');
      expect(text()).not.toContain(notConfirmed);
    });

    it('is not mistaken for an older message with the same words, and Retry looks before it sends', async () => {
      const before = withMine(mine('older', 'Thank you.'));
      port.loadThread.mockResolvedValue(before);
      port.sendThread.mockRejectedValue(new TypeError('Network request failed'));
      screen = await render(h(ConversationScreen));
      await send('Thank you.');
      expect(text()).toContain(notConfirmed);
      expect(privateField().value).toBe('Thank you.');
      // The connection is back and the first send had been saved: Retry finds it and sends nothing.
      port.loadThread.mockResolvedValue(withMine(mine('older', 'Thank you.'), mine('saved', 'Thank you.')));
      await press(getExposed(screen.container, 'Retry')); await flush();
      expect(port.sendThread).toHaveBeenCalledTimes(1);
      expect(privateField().value).toBe('');
      expect(text()).not.toContain(notConfirmed);
    });

    it('is not sent again while the conversation cannot be read, and is once it is seen to be missing', async () => {
      port.loadThread.mockResolvedValueOnce(thread('Your meeting is Tuesday.')).mockRejectedValue(new TypeError('Network request failed'));
      port.sendThread.mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValue(undefined);
      screen = await render(h(ConversationScreen));
      await send('Please call me.');
      await press(getExposed(screen.container, 'Retry')); await flush();
      expect(port.sendThread).toHaveBeenCalledTimes(1);
      expect(text()).toContain(notConfirmed);
      port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.'));
      await press(getExposed(screen.container, 'Retry')); await flush();
      expect(port.sendThread).toHaveBeenCalledTimes(2);
      expect(privateField().value).toBe('');
    });

    // #15782: the server keeps the key each message was sent with, and answers a
    // second send under the same key with the first message.
    it.each<['en' | 'es', boolean]>([['en', false], ['es', false], ['en', true], ['es', true]])(
      'is stored and shown once when the look misses it and it is sent again (%s, committee member: %s)', async (language, staff) => {
      port.app.memberLanguage = language;
      port.app.practiceStaff = staff;
      const stored = new Map<string, Row>();
      const shown = () => { const next = withMine(...stored.values()); return staff ? { ...next, readerIsStaff: true } : next; };
      const writer = staff ? port.sendSteward : port.sendThread;
      writer.mockImplementation(async (_writer: unknown, _id: string, body: string, key: string) => {
        const first = !stored.size;
        if (!stored.has(key)) stored.set(key, { ...mine(`saved-${stored.size + 1}`, body), senderKind: staff ? 'steward' : 'member' });
        if (first) throw new TypeError('Network request failed');
      });
      // The read after the lost answer, and Retry's own look, are behind the write.
      const behind = staff ? { ...withMine(), readerIsStaff: true } : withMine();
      port.loadThread.mockResolvedValueOnce(behind).mockResolvedValueOnce(behind).mockResolvedValueOnce(behind).mockImplementation(async () => shown());
      try {
        screen = await render(h(ConversationScreen));
        const field = () => screen!.container.querySelector<HTMLTextAreaElement>(`textarea[placeholder="${language === 'es' ? 'Respuesta en la conversación' : 'Conversation reply'}"]`)!;
        await type(field(), 'Please call me.');
        await press(getExposed(screen.container, language === 'es' ? 'Enviar mensaje' : 'Send message')); await flush();
        expect(text()).toContain(language === 'es' ? 'Tu mensaje no se confirmó.' : notConfirmed);
        await press(getExposed(screen.container, language === 'es' ? 'Reintentar' : 'Retry')); await flush();
        expect(writer).toHaveBeenCalledTimes(2);
        expect(writer.mock.calls[1]![3]).toBe(writer.mock.calls[0]![3]);
        expect(stored.size).toBe(1);
        expect(field().value).toBe('');
        expect(text().split('Please call me.')).toHaveLength(2);
        // Confirmed: the same words are a new message now.
        await type(field(), 'Please call me.');
        await press(getExposed(screen.container, language === 'es' ? 'Enviar mensaje' : 'Send message')); await flush();
        expect(stored.size).toBe(2);
      } finally { port.app.practiceStaff = false; port.app.memberLanguage = 'en'; writer.mockReset(); }
    });

    it('ends with the look that finds it: the same words written again are a new message', async () => {
      port.loadThread.mockResolvedValueOnce(thread('Your meeting is Tuesday.')).mockResolvedValue(withMine(mine('saved', 'Yes')));
      port.sendThread.mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValue(undefined);
      screen = await render(h(ConversationScreen));
      await send('Yes');
      expect(privateField().value).toBe('');
      await send('Yes');
      expect(port.sendThread).toHaveBeenCalledTimes(2);
      expect(port.sendThread.mock.calls[1]![3]).not.toBe(port.sendThread.mock.calls[0]![3]);
    });

    it('takes a new key for changed words, the old one when they are changed back, and a new one after the field was emptied', async () => {
      port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.'));
      port.sendThread.mockRejectedValue(new TypeError('Network request failed'));
      screen = await render(h(ConversationScreen));
      await send('Please call me.');
      await send('Please call me today.');
      await send('Please call me.');
      await type(privateField(), '');
      await send('Please call me.');
      const keys = port.sendThread.mock.calls.map((call: unknown[]) => call[3]);
      expect(keys).toEqual([keys[0], keys[1], keys[0], keys[3]]);
      expect(new Set(keys).size).toBe(3);
    });

    it('never answers for the same words written after another message was sent', async () => {
      port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.'));
      port.sendThread.mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValue(undefined);
      screen = await render(h(ConversationScreen));
      await send('Yes');
      await send('Yes, Tuesday.');
      await send('Yes');
      const keys = port.sendThread.mock.calls.map((call: unknown[]) => call[3]);
      expect(new Set(keys).size).toBe(3);
    });

    it('is settled by the next refresh, and keeps other words typed meanwhile', async () => {
      port.loadThread.mockResolvedValueOnce(thread('Your meeting is Tuesday.')).mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValue(withMine(mine('saved', 'Please call me.')));
      port.sendThread.mockRejectedValue(new TypeError('Network request failed'));
      screen = await render(h(ConversationScreen));
      await send('Please call me.');
      await type(privateField(), 'Please call me. After five is best.');
      await tick();
      expect(text()).not.toContain(notConfirmed);
      expect(privateField().value).toBe('Please call me. After five is best.');
    });

    // The gate on #15962: three ways the look could still go wrong.
    it('empties the field when only spaces were added before Retry found the message', async () => {
      port.loadThread.mockResolvedValueOnce(thread('Your meeting is Tuesday.')).mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValue(withMine(mine('saved', 'Please call me.')));
      port.sendThread.mockRejectedValue(new TypeError('Network request failed'));
      screen = await render(h(ConversationScreen));
      await send('Please call me.');
      await type(privateField(), 'Please call me. ');
      await press(getExposed(screen.container, 'Retry')); await flush();
      expect(port.sendThread).toHaveBeenCalledTimes(1);
      expect(privateField().value).toBe('');
    });

    it('agrees with a refresh that showed the message while Retry was still looking', async () => {
      port.loadThread.mockResolvedValueOnce(thread('Your meeting is Tuesday.')).mockRejectedValueOnce(new TypeError('Network request failed'));
      port.sendThread.mockRejectedValue(new TypeError('Network request failed'));
      screen = await render(h(ConversationScreen));
      await send('Please call me.');
      let slow!: (value: MemberConversationThread) => void;
      port.loadThread.mockImplementationOnce(() => new Promise<MemberConversationThread>((resolve) => { slow = resolve; })).mockResolvedValue(withMine(mine('saved', 'Please call me.')));
      await press(getExposed(screen.container, 'Retry'));
      await tick();
      expect(privateField().value).toBe('');
      await act(async () => { slow(withMine(mine('saved', 'Please call me.'))); }); await flush();
      expect(text()).not.toContain(notConfirmed);
      expect(port.sendThread).toHaveBeenCalledTimes(1);
    });

    it('does not take an earlier saved message that never showed for the new one with the same words', async () => {
      port.loadThread.mockResolvedValueOnce(thread('Your meeting is Tuesday.')).mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValue(withMine(mine('first', 'Yes')));
      port.sendThread.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValue(undefined);
      screen = await render(h(ConversationScreen));
      await send('Yes');
      expect(text()).toContain('Message saved. Refresh is unavailable.');
      await send('Yes');
      expect(text()).toContain(notConfirmed);
      expect(privateField().value).toBe('Yes');
    });

    // Every Steward's message carries the name 'Chapter steward'; only the account tells two Stewards apart.
    it('does not take another committee member\'s same words for the reader\'s own reply', async () => {
      const reply = (id: string, senderID?: string): Row => ({ ...mine(id, 'I will call you today.'), senderKind: 'steward', senderName: 'Campaign committee', senderID });
      const staff = (...rows: Row[]) => ({ ...withMine(...rows), readerIsStaff: true });
      port.app.practiceStaff = true;
      try {
        port.loadThread.mockResolvedValueOnce(staff()).mockResolvedValue(staff(reply('theirs', 'another-steward'), reply('unnamed')));
        port.sendSteward.mockRejectedValue(new TypeError('Network request failed'));
        screen = await render(h(ConversationScreen));
        const field = () => screen!.container.querySelector('textarea')!;
        await type(field(), 'I will call you today.');
        await press(getExposed(screen.container, 'Send message')); await flush();
        expect(text()).toContain(notConfirmed);
        expect(field().value).toBe('I will call you today.');
        // The reader's own reply is there now: Retry finds it and sends nothing.
        port.loadThread.mockResolvedValue(staff(reply('theirs', 'another-steward'), reply('saved', member)));
        await press(getExposed(screen.container, 'Retry')); await flush();
        expect(port.sendSteward).toHaveBeenCalledTimes(1);
        expect(field().value).toBe('');
        expect(text()).not.toContain(notConfirmed);
      } finally {
        port.app.practiceStaff = false;
      }
    });
  });

  it('speaks an unconfirmed send once, and again for a second failed send', async () => {
    const plain = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const queued = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    const spoken = () => (os === 'ios' ? queued : plain).mock.calls.map((call) => String((call as unknown[])[0]));
    const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    const unconfirmed = 'Your message was not confirmed. It remains in the composer so you can try again.';
    port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.'));
    port.sendThread.mockRejectedValue(new Error('offline'));
    screen = await render(h(ConversationScreen));
    await type(privateField(), 'Send once');
    await press(getExposed(screen.container, 'Send message')); await flush();
    expect(text()).toContain(unconfirmed);
    expect(spoken()).toEqual([unconfirmed]);
    // #13576: the text stays in the field and Retry sends it again.
    expect((privateField() as HTMLTextAreaElement).value).toBe('Send once');
    await press(getExposed(screen.container, 'Retry')); await flush();
    expect(port.sendThread).toHaveBeenCalledTimes(2);
    expect(spoken()).toEqual([unconfirmed, unconfirmed]);
    expect(os === 'ios' ? plain : queued).not.toHaveBeenCalled();
    plain.mockRestore(); queued.mockRestore();
  });

  it('keeps the private send busy through resume and settles it once', async () => {
    port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.'));
    let finish!: () => void;
    port.sendThread.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    screen = await render(h(ConversationScreen));
    await type(privateField(), 'Send once');
    await press(getExposed(screen.container, 'Send message'));
    port.app = await boot();
    await screen.rerender(h(ConversationScreen));
    expect(getExposed(screen.container, 'Sending message').getAttribute('aria-disabled')).toBe('true');
    expect((privateField() as HTMLTextAreaElement).value).toBe('Send once');
    await act(async () => { finish(); });
    expect((privateField() as HTMLTextAreaElement).value).toBe('');
    expect(port.sendThread).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ userId: member }), 'conversation-1', 'Send once', expect.any(String));
  });

  it.each([false, true])('ignores a retired private send after authoritative removal and restored access (failed=%s)', async (failed) => {
    port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.'));
    let finish!: () => void;
    port.sendThread.mockImplementationOnce(() => new Promise<void>((resolve, reject) => { finish = () => failed ? reject(new Error('Unconfirmed old send')) : resolve(); }));
    screen = await render(h(ConversationScreen));
    await type(privateField(), 'Old pending private reply');
    await press(getExposed(screen.container, 'Send message'));
    const actor = await boot();
    port.loadThread.mockResolvedValue(null);
    port.app = actor;
    await screen.rerender(h(ConversationScreen));
    expect(text()).toContain('Conversation not available');
    port.loadThread.mockResolvedValue(thread('Access restored'));
    await tick();
    expect(privateField().value).toBe('');
    await type(privateField(), 'New private draft after access returns');
    const reads = port.loadThread.mock.calls.length;
    await act(async () => { finish(); });
    expect(privateField().value).toBe('New private draft after access returns');
    expect(port.loadThread).toHaveBeenCalledTimes(reads);
    expect(text()).not.toContain('Your message was not confirmed');
  });

  it('drops the private draft and ignores its pending completion after another account signs in', async () => {
    port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.'));
    let finish!: () => void;
    port.sendThread.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    screen = await render(h(ConversationScreen));
    await type(privateField(), 'First account only');
    await press(getExposed(screen.container, 'Send message'));
    port.app = { ...port.app, mode: 'signedOut', session: null, dashboard: null };
    await screen.rerender(h(ConversationScreen));
    port.app = { ...port.app, mode: 'authenticated', session: { user: { id: 'another-member' } }, dashboard: { member: { chapterID: 'chapter-b' } } };
    port.loadThread.mockResolvedValue(thread('New account conversation'));
    await screen.rerender(h(ConversationScreen));
    const reads = port.loadThread.mock.calls.length;
    await act(async () => { finish(); });
    expect(port.loadThread).toHaveBeenCalledTimes(reads);
    expect(text()).toContain('New account conversation');
    expect(text()).not.toContain('Your meeting is Tuesday.');
    expect((privateField() as HTMLTextAreaElement).value).toBe('');
  });

  it.each<'removed' | 'refused' | 'role changed' | 'campaign changed' | 'organization changed'>(['removed', 'refused', 'role changed', 'campaign changed', 'organization changed'])('does not restore the private draft when %s', async (change) => {
    port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.'));
    screen = await render(h(ConversationScreen));
    await act(async () => { port.compose!('reply'); });
    await type(privateField(), 'No stale choice');
    const actor = await boot();
    if (change === 'removed') port.loadThread.mockResolvedValue(null);
    if (change === 'refused') port.loadThread.mockRejectedValue({ code: '42501' });
    port.app = { ...actor,
      ...(change === 'role changed' ? { authorizedRoles: ['steward'] } : {}),
      ...(change === 'campaign changed' ? { dashboard: { member: { chapterID: 'chapter-b' } } } : {}),
      ...(change === 'organization changed' ? { organizationID: 'org-b' } : {}),
    };
    await screen.rerender(h(ConversationScreen));
    expect(screen.container.querySelector('textarea')?.value ?? '').toBe('');
    expect(text()).not.toContain('Cancel reply');
    expect(port.sendThread).not.toHaveBeenCalled();
  });

  it('drops the private draft and edit choice if the route changes during booting', async () => {
    port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.'));
    screen = await render(h(ConversationScreen));
    await act(async () => { port.compose!('edit'); });
    await type(privateField(), 'Old conversation only');
    const actor = await boot();
    port.params = { id: 'conversation-2' };
    await screen.rerender(h(ConversationScreen));
    port.app = actor;
    port.loadThread.mockResolvedValue(thread('Different conversation'));
    await screen.rerender(h(ConversationScreen));
    expect(privateField().value).toBe('');
    expect(text()).not.toContain('Cancel editing');
    expect(text()).not.toContain('Your meeting is Tuesday.');
  });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('task conversation refresh on %s', (os) => {
  beforeEach(() => { setPlatform(os); port.params = { id: 'task-1' }; });

  it('keeps the loaded messages through a failed refresh and a timed-out one, and a later success clears the notice', async () => {
    port.loadTask.mockResolvedValueOnce(taskMessages('Bring the sign-up sheet.'));
    screen = await render(h(TaskConversationRoute));
    expect(text()).toContain('Bring the sign-up sheet.');
    port.loadTask.mockRejectedValueOnce(new Error('Unavailable'));
    await tick();
    expect(text()).toContain('Bring the sign-up sheet.');
    expect(text()).toContain(notUpdated);
    expect(text()).not.toContain('Conversation unavailable');
    port.loadTask.mockRejectedValueOnce(new ReadDeadlineError());
    await tick();
    expect(text()).toContain('Bring the sign-up sheet.');
    port.loadTask.mockResolvedValueOnce(taskMessages('The sign-up sheet is on the table.'));
    await tick();
    expect(text()).toContain('The sign-up sheet is on the table.');
    expect(text()).not.toContain(notUpdated);
  });

  // #8798: the real loader turns a refused context check or a
  // refused message read into a refusal, and the screen clears.
  it.each([
    ['context', { code: 'not_authorized', sqlState: '42501' }],
    ['messages', { code: '42501', message: 'permission denied for table chapter_task_messages' }],
  ] as [string, object][])('clears the conversation when the %s read is refused', async (read, refusal) => {
    const actual = await vi.importActual<TaskLoad>('../lib/taskConversationLoad');
    const realLoad = actual.loadTaskConversation;
    let refuse = false;
    const source: TaskConversationSource = {
      context: async () => { if (refuse && read === 'context') throw refusal; return { available: true }; },
      messages: async () => (refuse && read === 'messages' ? { data: null, error: refusal } : { data: taskMessages('Bring the sign-up sheet.').messages, error: null }),
      message: async () => ({ data: null, error: null }),
      task: async () => ({ data: null, error: null }),
    };
    port.loadTask.mockImplementation((_source: unknown, input: Parameters<TaskLoad['loadTaskConversation']>[1]) => realLoad(source, input));
    screen = await render(h(TaskConversationRoute));
    expect(text()).toContain('Bring the sign-up sheet.');
    refuse = true;
    await tick();
    expect(text()).not.toContain('Bring the sign-up sheet.');
    expect(text()).toContain('Conversation unavailable');
  });

  it('still clears the conversation on a refusal', async () => {
    port.loadTask.mockResolvedValueOnce(taskMessages('Bring the sign-up sheet.'));
    screen = await render(h(TaskConversationRoute));
    port.loadTask.mockRejectedValueOnce(new TaskConversationRefused());
    await tick();
    expect(text()).not.toContain('Bring the sign-up sheet.');
    expect(text()).toContain('Conversation unavailable');
  });

  it('shows the unavailable state for a failed first load, and a later successful refresh clears it without Try again', async () => {
    port.loadTask.mockRejectedValueOnce(new Error('Unavailable'));
    screen = await render(h(TaskConversationRoute));
    expect(text()).toContain('Conversation unavailable');
    port.loadTask.mockResolvedValueOnce(taskMessages('Bring the sign-up sheet.'));
    await tick();
    expect(text()).toContain('Bring the sign-up sheet.');
    expect(text()).not.toContain('Conversation unavailable');
  });
});

// REQ-UNIONGROUND-NATIVE-CONVERSATION-NAMED-ITEM-SHARING-20261211 (#14123),
// tooling ledger 1712 (e) and (f): + in a private conversation's field
// attaches a task or form; an item attached before Reply or Edit stays and
// says plainly that it goes with the next new message; a shared demo visit
// writes nothing, so it offers no +.
describe('+ in a private conversation', () => {
  const form = { kind: 'form', id: '00000000-0000-4000-8000-000000000042', title: 'Issue statement', status: 'submitted', dueOn: null, closedAt: null };
  beforeEach(() => {
    port.params = { id: 'conversation-1' };
    port.rpc.mockImplementation(async (name: string) => (name === 'list_conversation_named_items'
      ? { data: { items: [form], nextCursor: null }, error: null }
      : { data: { cards: [], nextCursor: null }, error: null }));
  });

  async function attachForm() {
    port.loadThread.mockResolvedValue(thread('Can you send me the statement?'));
    screen = await render(h(ConversationScreen));
    await pickForm();
  }

  async function pickForm(kind: 'Form' | 'Task' = 'Form') {
    await press(getExposed(screen!.container, 'Attach a task or form'));
    const picker = () => screen!.container.querySelector('[role="dialog"][aria-label="Choose a task or form"]');
    // The picker is loaded on first use, which takes as long as the machine does.
    const deadline = Date.now() + 4_000;
    while (!picker()?.textContent?.includes('Issue statement') && Date.now() < deadline) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    }
    await press(getExposed(picker() as HTMLElement, `${kind}, Issue statement`));
  }

  it.each<'ios' | 'android'>(['ios', 'android'])('consumes a sent form once but keeps later typing on %s', async (platform) => {
    setPlatform(platform);
    await attachForm();
    let finish!: () => void;
    port.rpc.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return { data: { message: { id: 'saved' } }, error: null };
    });
    await type(privateField(), 'Submitted');
    await press(getExposed(screen!.container, 'Send message'));
    await type(privateField(), 'Next');
    await act(async () => { finish(); });
    expect(privateField().value === 'Next').toBe(true);
    expect(text().includes(form.title)).toBe(false);
    expect(port.rpc.mock.calls.filter(([name]: unknown[]) => name === 'send_conversation_named_item').length).toBe(1);
    expect(port.sendThread).not.toHaveBeenCalled();
  });

  it('attaches a form, and keeps it through a Reply with a plain line', async () => {
    await attachForm();
    expect(text()).toContain('Sharing this item grants no access.');
    expect(text()).not.toContain('The attached item goes with your next new message');
    await act(async () => { port.compose!('reply'); });
    expect(text()).toContain('Issue statement');
    expect(text()).toContain('The attached item goes with your next new message, not with this reply or edit.');
    expect(() => getExposed(screen!.container, 'Attach a task or form')).toThrow();
  });

  // #16797: the same words went plain and with a form, and neither was answered.
  describe.each<'ios' | 'android'>(['ios', 'android'])('the same words lost plain and with a form on %s', (platform) => {
    const words = 'Here it is again';
    const id = '00000000-0000-4000-8000-0000000000b1';
    const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    const tap = async (label: string) => { await press(getExposed(screen!.container, label)); await settle(); };
    const notConfirmed = 'Your message was not confirmed.';
    let stored: 'plain' | 'form' | 'task' | null;
    let cardsFail: boolean;
    let formKeys: unknown[];
    const again = async () => { await screen!.unmount(); screen = await render(h(ConversationScreen)); await settle(); };
    // `task`: a plain message that somebody made a task from.
    const madeTask = { ...form, kind: 'task', id: '00000000-0000-4000-8000-000000000043', title: 'Call the worker', status: 'to_do' };
    const arrives = (kind: 'plain' | 'form' | 'task') => {
      stored = kind;
      const now = thread('Can you send me the statement?');
      now.messages.push({ id, conversationID: 'conversation-1', senderKind: 'member', senderName: 'Marcus', body: words, createdAt: '2026-11-14T15:05:00Z', readAt: null, parentMessageID: null });
      port.loadThread.mockResolvedValue(now);
    };
    beforeEach(() => {
      setPlatform(platform); stored = null; cardsFail = false; formKeys = [];
      syncResumeDraftContext(port.app as Parameters<typeof syncResumeDraftContext>[0]);
      port.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
        if (name === 'list_conversation_named_items') return { data: { items: [form], nextCursor: null }, error: null };
        if (name === 'read_conversation_named_items' && !cardsFail) return { data: { cards: (stored === 'form' || stored === 'task') && (args?.p_message_ids as string[]).includes(id) ? [{ messageId: id, item: stored === 'form' ? form : madeTask }] : [], nextCursor: null }, error: null };
        if (name === 'send_conversation_named_item') formKeys.push(args?.p_operation_id);
        return { data: null, error: { message: 'TypeError: Network request failed' }, status: 0 };
      });
      port.sendThread.mockImplementation(async () => { throw new TypeError('Network request failed'); });
    });
    afterEach(() => { syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null }); });

    it.each([false, true])('keeps the form, not confirmed, when only the plain one is stored (left meanwhile %s)', async (left) => {
      await attachForm();
      await tap('Remove attached item: Issue statement');
      await type(privateField(), words);
      await tap('Send message');
      await pickForm();
      await tap('Retry');
      expect(formKeys).toHaveLength(1);
      arrives('plain');
      if (left) await again(); else { await tick(); await tick(); }
      expect(privateField().value).toBe(words);
      expect(text()).toContain(notConfirmed);
      expect(text()).toContain(form.title);
      await tap('Retry');
      expect(formKeys).toHaveLength(2);
      expect(formKeys[1]).toBe(formKeys[0]);
    });

    it('stays not confirmed when its form is no longer theirs to see, and Retry is refused', async () => {
      await attachForm();
      await type(privateField(), words);
      await tap('Send message');
      arrives('plain');
      await tick(); await tick();
      const usual = port.rpc.getMockImplementation()!;
      port.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => (name === 'send_conversation_named_item'
        ? { data: null, error: { code: '42501', message: 'item unavailable' }, status: 403 } : usual(name, args)));
      await tap('Retry');
      expect(text()).toContain(notConfirmed);
      expect(text()).not.toContain('no longer available');
    });

    // #17280: what was sent after a refused account reading is out of sight, and still counts.
    it('stays not confirmed after a refused account reading too, and a campaign switch asks about it', async () => {
      await attachForm();
      retireRefusedResumeDraftScope(member, { code: '42501', message: 'refused', status: 403 });
      await type(privateField(), words);
      await tap('Send message');
      expect(unconfirmedMessagesWait()).toBe(true);
      const usual = port.rpc.getMockImplementation()!;
      port.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => (name === 'send_conversation_named_item'
        ? { data: null, error: { code: '42501', message: 'item unavailable' }, status: 403 } : usual(name, args)));
      await tap('Retry');
      expect(text()).toContain(notConfirmed);
      expect(text()).not.toContain('no longer available');
      expect(unconfirmedMessagesWait()).toBe(true);
    });

    it('never takes the stored form for the plain one after a refused account reading either', async () => {
      await attachForm();
      retireRefusedResumeDraftScope(member, { code: '42501', message: 'refused', status: 403 });
      await type(privateField(), words);
      await tap('Send message');
      // Discard ends the changed words and takes the form off. What was sent before is still not confirmed.
      await type(privateField(), `${words}!`);
      await tap('Discard');
      expect(privateField().value).toBe('');
      expect(text()).not.toContain(form.title);
      await type(privateField(), words);
      arrives('form');
      await tap('Send message');
      expect(port.sendThread).toHaveBeenCalledTimes(1);
      expect(privateField().value).toBe(words);
      expect(text()).toContain(notConfirmed);
    });

    const sendPlain = async () => { await type(privateField(), words); await tap('Send message'); };
    const start = async () => { port.loadThread.mockResolvedValue(thread('Can you send me the statement?')); screen = await render(h(ConversationScreen)); await settle(); };

    it('ends a plain message that is stored although its cards cannot be read, when the words went only once', async () => {
      await start();
      cardsFail = true;
      arrives('plain');
      await sendPlain();
      await tick(); await tick();
      expect(privateField().value).toBe('');
      expect(text()).not.toMatch(/not confirmed|couldn’t confirm/);
      expect(unconfirmedMessagesWait()).toBe(false);
    });

    it('ends a stored plain message that somebody made a task from', async () => {
      await start();
      await sendPlain();
      expect(text()).toContain(notConfirmed);
      arrives('task');
      await again();
      expect(privateField().value).toBe('');
      expect(text()).not.toMatch(/not confirmed|couldn’t confirm/);
    });

    it('never takes a stored form for the plain one that was sent after Discard', async () => {
      await attachForm();
      await sendPlain();
      await tap('Discard');
      arrives('form');
      await sendPlain();
      await tick(); await tick();
      expect(port.sendThread).toHaveBeenCalledTimes(1);
      expect(privateField().value).toBe(words);
      expect(text()).toContain(notConfirmed);
    });

    it.each(['saved', 'discarded'])('keeps the plain one not confirmed after the chat was left, when the same words with a task are stored (%s)', async (way) => {
      await start();
      const usual = port.rpc.getMockImplementation()!;
      port.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
        if (name === 'list_conversation_named_items') return { data: { items: [{ ...madeTask, title: form.title }], nextCursor: null }, error: null };
        if (name !== 'send_conversation_named_item' || way === 'discarded') return usual(name, args);
        arrives('task');
        return { data: { message: { id } }, error: null };
      });
      if (way === 'saved') { await sendPlain(); await pickForm('Task'); await tap('Retry'); } else {
        await pickForm('Task'); await sendPlain(); await tap('Discard'); await sendPlain(); arrives('task');
      }
      expect(port.sendThread).toHaveBeenCalledTimes(1);
      await tick();
      expect(unconfirmedMessagesWait()).toBe(true);
      await again(); await tick();
      expect(privateField().value).toBe(words);
      expect(text()).toContain(notConfirmed);
      expect(unconfirmedMessagesWait()).toBe(true);
    });

    it('never takes a plain message that was saved and not shown for the next one with the same words', async () => {
      await attachForm();
      await sendPlain();
      await type(privateField(), `${words}!`);
      await again();
      await tap('Remove attached item: Issue statement');
      // Saved, and the reading after it fails.
      port.sendThread.mockImplementationOnce(async () => undefined);
      port.loadThread.mockRejectedValueOnce(new TypeError('Network request failed'));
      await sendPlain();
      expect(text()).toContain('Message saved.');
      await sendPlain();
      arrives('plain');
      await tick(); await tick();
      expect(port.sendThread).toHaveBeenCalledTimes(2);
      expect(privateField().value).toBe(words);
      expect(text()).toContain(notConfirmed);
    });

    it('never takes the stored form for the plain one', async () => {
      await attachForm();
      await type(privateField(), words);
      await tap('Send message');
      // Other words with the form wait as unsent; then the form is taken off and the same words go plain.
      await type(privateField(), `${words}!`);
      await again();
      await tap('Remove attached item: Issue statement');
      await type(privateField(), words);
      await tap('Send message');
      expect(port.sendThread).toHaveBeenCalledTimes(1);
      arrives('form');
      await tick(); await tick();
      expect(privateField().value).toBe(words);
      expect(text()).toContain(notConfirmed);
      arrives('plain');
      await tick(); await tick();
      expect(privateField().value).toBe('');
      expect(text()).not.toContain(notConfirmed);
    });
  });

  it('offers no + in a shared demo visit', async () => {
    port.loadThread.mockResolvedValue(thread('A seeded message'));
    function PracticeConversation() {
      port.app.sharedDemoVisit = useSharedDemoVisit('authenticated', member, 'member');
      return h(ConversationScreen);
    }
    screen = await render(h(PracticeConversation));
    expect(text()).toContain('A seeded message');
    expect(() => getExposed(screen!.container, 'Attach a task or form')).toThrow();
  });
});

// #15526: a PIN session is asked for the password; the page is drawn again.
describe('a reply to a committee member, through the password sign-in', () => {
  beforeEach(() => { port.params = { id: 'conversation-1' }; port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.')); });
  afterEach(forgetPasswordSignIn);
  const words = 'I will bring the schedule.';
  const again = async () => { await passwordSignIn(() => screen!.unmount()); screen = await render(h(ConversationScreen)); };
  const send = async () => { await press(getExposed(screen!.container, 'Send message')); };

  it('is back in its own conversation, once', async () => {
    screen = await render(h(ConversationScreen));
    await type(privateField(), words);
    await again();
    expect(privateField().value).toBe(words);
    await screen.unmount();
    screen = await render(h(ConversationScreen));
    expect(privateField().value).toBe('');
  });
  it('is not given to another conversation', async () => {
    screen = await render(h(ConversationScreen));
    await type(privateField(), words);
    port.params = { id: 'conversation-2' };
    await again();
    expect(privateField().value).toBe('');
  });
  it('is back after the refusal that asked for the password', async () => {
    port.sendThread.mockRejectedValueOnce({ code: '42501', message: 'step-up required' });
    screen = await render(h(ConversationScreen));
    await type(privateField(), words);
    await send();
    await again();
    expect(privateField().value).toBe(words);
  });
  it.each<[string, () => Promise<void>]>([
    ['no answer', async () => { throw new TypeError('Network request failed'); }],
    ['no answer yet', () => new Promise<void>(() => {})],
  ])('is not back as unsent when its send had %s', async (_name, answer) => {
    port.sendThread.mockImplementationOnce(answer);
    screen = await render(h(ConversationScreen));
    await type(privateField(), words);
    await send();
    await again();
    expect(privateField().value).toBe('');
  });
});

// Back closes the screen: half-written words wait for the person's return
// (src/lib/leftWords.ts has the rules every conversation shares).
describe.each<'ios' | 'android'>(['ios', 'android'])('a half-written private reply after Back on %s', (os) => {
  type HolderApp = Parameters<typeof syncResumeDraftContext>[0];
  const signedOut = { mode: 'signedOut', session: null, organizationID: null };
  const words = 'I can come on Thursday aft';
  const field = () => screen!.container.querySelector('textarea');
  const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  const enter = async (id = 'conversation-1') => {
    port.params = { id };
    syncResumeDraftContext(port.app as HolderApp);
    screen = await render(h(ConversationScreen)); await flush();
  };
  const back = async () => { await screen!.unmount(); screen = null; };
  const own = (body = 'I will be late') => {
    const next = thread('Your meeting is Tuesday.');
    next.messages.push({ id: 'mine', conversationID: 'conversation-1', senderKind: 'member', senderName: 'Marcus', body, createdAt: '2026-11-14T15:05:00Z', readAt: null, parentMessageID: null });
    return next;
  };
  beforeEach(() => { setPlatform(os); port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.')); });
  afterEach(() => { syncResumeDraftContext(signedOut); });

  it('is in the field again in its own conversation, and gone after a sign-out', async () => {
    await enter();
    await type(field()!, words);
    await back();
    await enter('conversation-2');
    expect(field()?.value).toBe('');
    await back();
    await enter();
    expect(field()?.value).toBe(words);
    await back();
    syncResumeDraftContext(signedOut);
    await enter();
    expect(field()?.value).toBe('');
  });

  it('still answers its message, also when that message is on an earlier page', async () => {
    await enter();
    await act(async () => { port.compose!('reply'); });
    await type(field()!, words);
    await back();
    const newest = own(); newest.messages = newest.messages.slice(1); newest.earlierCursor = 'before-mine' as never;
    port.loadThread.mockImplementation(async (_user: string, _id: string, options: { messageID?: string }) => (options.messageID === 'message-1' ? own() : newest));
    await enter();
    expect(field()?.value).toBe(words);
    port.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'no' } });
    await press(getExposed(screen!.container, 'Send message')); await flush();
    expect(port.rpc.mock.calls[0]![1]).toMatchObject({ p_message_id: 'message-1' });
    expect(port.sendThread).not.toHaveBeenCalled();
  });

  it.each<[string, () => MemberConversationThread | null]>([
    ['is no longer there', () => null],
    ['was removed', () => { const next = own(); next.messages[1]!.redactedAt = '2026-11-14T16:00:00Z'; return next; }],
  ])('is shown to copy, never as a new message, when the message being edited %s', async (_state, source) => {
    port.loadThread.mockResolvedValue(own());
    await enter();
    await act(async () => { port.compose!('edit'); });
    expect(field()?.value).toBe('I will be late');
    await type(field()!, 'I will be late, sorry');
    await back();
    port.loadThread.mockImplementation(async (_user: string, _id: string, options: { messageID?: string }) => (options.messageID === 'mine' ? source() : thread('Your meeting is Tuesday.')));
    await enter();
    expect(field()?.value).toBe('');
    expect(text()).toContain('The message you were editing is no longer here, so your text was not restored to the message box. It is kept here to copy.');
    expect(text()).toContain('I will be late, sorry');
    // It stays to copy until the person lets it go.
    await back(); await enter();
    expect(text()).toContain('I will be late, sorry');
    await press(getExposed(screen!.container, 'Dismiss'));
    await back(); await enter();
    expect(text()).not.toContain('I will be late, sorry');
  });

  it('comes back with its message when only the check of that message got no answer', async () => {
    await enter();
    await act(async () => { port.compose!('reply'); });
    await type(field()!, words);
    await back();
    port.loadThread.mockImplementation(async (_user: string, _id: string, options: { messageID?: string }) => {
      if (options.messageID) throw new TypeError('Network request failed');
      return thread('Your meeting is Tuesday.');
    });
    await enter();
    expect(text()).toContain('Your meeting is Tuesday.');
    expect(field()?.value).toBe(words);
    expect(getExposed(screen!.container, 'Cancel reply')).toBeTruthy();
  });

  it('is kept beside older words that are only there to copy', async () => {
    port.loadThread.mockResolvedValue(own());
    await enter();
    await act(async () => { port.compose!('edit'); });
    await type(field()!, 'I will be late, sorry');
    await back();
    port.loadThread.mockImplementation(async (_user: string, _id: string, options: { messageID?: string }) => (options.messageID === 'mine' ? null : thread('Your meeting is Tuesday.')));
    await enter();
    await type(field()!, words);
    await back(); await enter();
    expect(field()?.value).toBe(words);
    expect(text()).toContain('I will be late, sorry');
  });

  it('does not come back to an edit in which nothing was changed', async () => {
    port.loadThread.mockResolvedValue(own());
    await enter();
    await act(async () => { port.compose!('edit'); });
    await back(); await enter();
    expect(field()?.value).toBe('');
  });

  it('is shown to copy when the conversation is no longer open to the person, and waits through a read that failed', async () => {
    await enter();
    await type(field()!, words);
    await back();
    port.loadThread.mockRejectedValueOnce(new TypeError('Network request failed'));
    await enter();
    expect(text()).not.toContain('You can no longer write in this conversation');
    await back();
    port.loadThread.mockResolvedValueOnce(null);
    await enter();
    expect(text()).toContain('You can no longer write in this conversation. Your text is kept.');
    expect(text()).toContain(words);
    await press(getExposed(screen!.container, 'Dismiss'));
    await back(); await enter();
    expect(field()?.value).toBe('');
  });

  it.each<[string, () => Promise<void>, string]>([
    ['sent', async () => undefined, ''],
    // Record 17151: until then these words were gone without a warning.
    ['sent without an answer', async () => { throw new TypeError('Network request failed'); }, words],
    ['refused', async () => { throw Object.assign(new Error('refused'), { code: '42501' }); }, words],
  ])('after it was %s', async (_state, answer, left) => {
    port.sendThread.mockImplementation(answer);
    await enter();
    await type(field()!, words);
    await press(getExposed(screen!.container, 'Send message')); await flush();
    expect(port.sendThread).toHaveBeenCalledTimes(1);
    await back(); await enter();
    expect(field()?.value).toBe(left);
  });

  it('is not there again when Back came while it was on its way', async () => {
    let finish!: () => void;
    port.sendThread.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    await enter();
    await type(field()!, words);
    await press(getExposed(screen!.container, 'Send message'));
    await back(); await enter();
    expect(field()?.value).toBe('');
    await act(async () => { finish(); });
    expect(field()?.value).toBe('');
  });

  // #16277: when a copied orphaned draft is sent without an answer and a later
  // read confirms it on the server, confirmArrived releases the kept copy too.
  it('clears kept copy words when a later read confirms the unconfirmed send arrived', async () => {
    const copied = 'I will be late, sorry';
    port.loadThread.mockResolvedValue(own());
    await enter();
    await act(async () => { port.compose!('edit'); });
    await type(field()!, copied);
    await back();
    port.loadThread.mockImplementation(async (_user: string, _id: string, options: { messageID?: string }) => (options.messageID === 'mine' ? null : thread('Your meeting is Tuesday.')));
    await enter();
    expect(screen!.container.querySelector('[data-testid="conversation-kept-draft"]')?.textContent).toContain(copied);
    // Copy into field and send, losing the answer.
    port.sendThread.mockRejectedValueOnce(new TypeError('Network request failed'));
    port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.'));
    await type(field()!, copied);
    await press(getExposed(screen!.container, 'Send message')); await flush();
    expect(text()).toContain('Your message was not confirmed. It remains in the composer so you can try again.');
    // A later read brings the arrived message from the server.
    const arrived: MemberConversationThread = {
      ...thread('Your meeting is Tuesday.'),
      messages: [
        ...thread('Your meeting is Tuesday.').messages,
        { id: 'arrived-1', conversationID: 'conv-1', senderKind: 'member', senderName: 'Worker', body: copied, createdAt: '2026-11-14T16:10:00Z', readAt: null },
      ],
    };
    port.loadThread.mockResolvedValue(arrived);
    await press(getExposed(screen!.container, 'Retry')); await flush();
    expect(field()?.value).toBe('');
    expect(screen!.container.querySelector('[data-testid="conversation-kept-draft"]')).toBeNull();
    // Stays cleared after Back and reopen without needing Dismiss.
    await back(); await enter();
    expect(screen!.container.querySelector('[data-testid="conversation-kept-draft"]')).toBeNull();
  });

  // #16345: capture draftRef.current before setKeptDraft so retireAuthoring's
  // setDraft('') cannot replace newly typed words with '' inside a deferred updater.
  it('keeps both orphaned copy A and newly typed B when a refresh returns null after a failed refresh', async () => {
    const textA = 'Original edited message A';
    const textB = 'New unsent reply B';
    port.loadThread.mockResolvedValue(own());
    await enter();
    await act(async () => { port.compose!('edit'); });
    await type(field()!, textA);
    await back();
    port.loadThread.mockImplementation(async (_user: string, _id: string, options: { messageID?: string }) => (options.messageID === 'mine' ? null : thread('Your meeting is Tuesday.')));
    await enter();
    expect(screen!.container.querySelector('[data-testid="conversation-kept-draft"]')?.textContent).toContain(textA);
    await type(field()!, textB);
    // A 30-second refresh fails offline so refreshStale becomes true.
    port.loadThread.mockRejectedValueOnce(new TypeError('Network request failed'));
    await tick();
    expect(text()).toContain(notUpdated);
    // Next 30-second refresh returns null: setRefreshStale(false) + keepDraft() + retireAuthoring().
    port.loadThread.mockResolvedValueOnce(null);
    await tick();
    expect(text()).toContain('You can no longer write in this conversation. Your text is kept.');
    expect(text()).toContain(textA);
    expect(text()).toContain(textB);
  });

  // #16345: confirmArrived retires any other unconfirmed copied text from
  // keptDraft when sentWords.forget() drops its unanswered mark.
  it('also retires earlier unanswered kept copies when a later copied send arrives', async () => {
    const x1 = 'First orphaned copy X1';
    const x2 = 'Second orphaned copy X2';
    port.loadThread.mockResolvedValue(own());
    await enter();
    await act(async () => { port.compose!('edit'); });
    await type(field()!, x1);
    await back();
    port.loadThread.mockImplementation(async (_user: string, _id: string, options: { messageID?: string }) => (options.messageID === 'mine' ? null : thread('Your meeting is Tuesday.')));
    await enter();
    await type(field()!, x2);
    // Add X2 to the orphaned copy box by retiring via null refresh after failed refresh, then reopening.
    port.loadThread.mockRejectedValueOnce(new TypeError('Network request failed'));
    await tick();
    port.loadThread.mockResolvedValueOnce(null);
    await tick();
    expect(text()).toContain(x1);
    expect(text()).toContain(x2);
    await back();
    port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.'));
    await enter();
    expect(screen!.container.querySelector('[data-testid="conversation-kept-draft"]')?.textContent).toContain(x1);
    expect(screen!.container.querySelector('[data-testid="conversation-kept-draft"]')?.textContent).toContain(x2);
    // Send X1 with lost answer, replace composer with X2 without emptying, and send X2 with lost answer.
    port.sendThread.mockRejectedValueOnce(new TypeError('Network request failed'));
    await type(field()!, x1);
    await press(getExposed(screen!.container, 'Send message')); await flush();
    port.sendThread.mockRejectedValueOnce(new TypeError('Network request failed'));
    await type(field()!, x2);
    await press(getExposed(screen!.container, 'Send message')); await flush();
    // A later read confirms X2 arrived; X1 must not return to the copy box as unsent.
    const arrived: MemberConversationThread = {
      ...thread('Your meeting is Tuesday.'),
      messages: [
        ...thread('Your meeting is Tuesday.').messages,
        { id: 'arrived-x2', conversationID: 'conv-1', senderKind: 'member', senderName: 'Worker', body: x2, createdAt: '2026-11-14T16:10:00Z', readAt: null },
      ],
    };
    port.loadThread.mockResolvedValue(arrived);
    await press(getExposed(screen!.container, 'Retry')); await flush();
    expect(screen!.container.querySelector('[data-testid="conversation-kept-draft"]')).toBeNull();
    await back(); await enter();
    expect(screen!.container.querySelector('[data-testid="conversation-kept-draft"]')).toBeNull();
  });

  // Record 17151: a message whose answer never came is not gone with the conversation.
  const tap = async (label: string) => { await press(getExposed(screen!.container, label)); await flush(); };
  const lostAnswer = async () => { throw new TypeError('Network request failed'); };
  const keys = () => port.sendThread.mock.calls.map((call) => (call as unknown[])[3]);
  const sendAndLeave = async (language: 'en' | 'es' = 'en') => {
    port.app.memberLanguage = language;
    port.sendThread.mockImplementationOnce(lostAnswer);
    await enter();
    await type(field()!, words);
    await tap(language === 'es' ? 'Enviar mensaje' : 'Send message');
    await back();
  };

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Your message was not confirmed.', 'Retry', 'Discard'], ['es', 'Tu mensaje no se confirmó.', 'Reintentar', 'Descartar'],
  ])('is there again, not confirmed, when it was never answered, and Retry sends it under its key (%s)', async (language, line, retry, discard) => {
    await sendAndLeave(language);
    await enter();
    expect(field()?.value).toBe(words);
    expect(text()).toContain(nativeUiText(language)('Your message was not confirmed. It remains in the composer so you can try again.'));
    expect(text()).toContain(line);
    getExposed(screen!.container, discard);
    await tap(retry);
    expect(port.sendThread).toHaveBeenCalledTimes(2);
    expect(keys()[1]).toBe(keys()[0]);
    expect(field()?.value).toBe('');
    await back(); await enter();
    expect(field()?.value).toBe('');
    expect(text()).not.toContain(line);
  });

  it('ends without a word when the conversation already holds it, and when a later read brings it', async () => {
    await sendAndLeave();
    port.loadThread.mockResolvedValue(own(words));
    await enter();
    expect(field()?.value).toBe('');
    expect(text()).not.toContain('not confirmed');
    await back();
    port.loadThread.mockResolvedValue(thread('Your meeting is Tuesday.'));
    await sendAndLeave();
    await enter();
    expect(field()?.value).toBe(words);
    port.loadThread.mockResolvedValue(own(words));
    await tick(); await tick();
    expect(field()?.value).toBe('');
    expect(text()).not.toContain('not confirmed');
  });

  it('comes back as the reply it was', async () => {
    port.rpc.mockResolvedValue({ data: null, error: { message: 'TypeError: Network request failed' }, status: 0 });
    await enter();
    await act(async () => { port.compose!('reply'); });
    await type(field()!, words);
    await tap('Send message');
    await back(); await enter();
    expect(field()?.value).toBe(words);
    await tap('Retry');
    const calls = port.rpc.mock.calls.filter(([name]) => name === 'reply_to_member_message').map(([, args]) => args);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(calls[0]);
    expect(calls[1]).toMatchObject({ p_message_id: 'message-1', p_body: words });
  });

  it('ends with Discard, and is never in another conversation or there after a sign-out', async () => {
    await sendAndLeave();
    await enter('conversation-2');
    expect(field()?.value).toBe(''); expect(text()).not.toContain(words);
    await back(); await enter();
    await tap('Discard');
    await back(); await enter();
    expect(field()?.value).toBe(''); expect(text()).not.toContain(words);
    await back();
    await sendAndLeave();
    syncResumeDraftContext(signedOut);
    await enter();
    expect(field()?.value).toBe(''); expect(text()).not.toContain(words);
  });

  it.each<[string, () => void]>([
    ['is no longer open to the person', () => { port.loadThread.mockResolvedValue(null); }],
    ['cannot be read', () => { port.loadThread.mockRejectedValue(new TypeError('Network request failed')); }],
  ])('is kept to copy when the conversation %s', async (_state, change) => {
    await sendAndLeave();
    change();
    await enter();
    expect(field()).toBeNull();
    expect(text()).toContain('We couldn’t confirm that this message was sent. You can copy it from here:');
    expect(text()).toContain(words);
    await tap('Discard');
    expect(text()).not.toContain(words);
  });

  it('was refused after the conversation was left: the words come back and say so', async () => {
    let refuse!: () => void;
    port.sendThread.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = () => { reject(Object.assign(new Error('refused'), { code: '42501' })); }; }));
    await enter();
    await type(field()!, words);
    await tap('Send message');
    await back();
    await act(async () => { refuse(); }); await flush();
    await enter();
    expect(field()?.value).toBe(words);
    expect(text()).toContain('That message could not be sent. Your draft is still here.');
  });

  // #17153: nothing left the phone, so the words are unsent ones.
  it('is there again when the look at the session failed before it was sent', async () => {
    const { WriterSessionChanged } = await import('../../../../src/lib/sessionBoundWriter.js');
    port.sendThread.mockRejectedValueOnce(new WriterSessionChanged(false));
    await enter();
    await type(field()!, words);
    await tap('Send message');
    await back(); await enter();
    expect(field()?.value).toBe(words);
  });

  // #17153: another lost message must not stand in the way.
  it.each(['other words', 'the same words as a reply'])('stores a message that was put back once, also after another one was lost (%s)', async (second) => {
    let loseFirst!: () => void;
    port.sendThread.mockImplementationOnce(() => new Promise((_resolve, reject) => { loseFirst = () => { reject(new TypeError('Network request failed')); }; }));
    port.rpc.mockResolvedValue({ data: null, error: { message: 'TypeError: Network request failed' }, status: 0 });
    await enter();
    await type(field()!, words);
    await tap('Send message');
    await back(); await enter();
    port.sendThread.mockImplementation(lostAnswer);
    if (second !== 'other words') await act(async () => { port.compose!('reply'); });
    await type(field()!, second === 'other words' ? 'And please bring the forms.' : words);
    await tap('Send message');
    await act(async () => { loseFirst(); }); await flush();
    await type(field()!, '');
    await tap('Put it back');
    expect(field()?.value).toBe(words);
    port.loadThread.mockResolvedValue(own(words));
    await tick(); await tick();
    expect(field()?.value).toBe('');
    expect(text()).not.toContain('not confirmed');
    const mine = port.sendThread.mock.calls.filter((call) => (call as unknown[])[2] === words);
    expect(mine).toHaveLength(1);
  });

  // Gate final of #17153.
  it('can be put back after its words were changed and the field was cleared', async () => {
    await sendAndLeave();
    await enter();
    await type(field()!, `${words}ernoon`);
    await type(field()!, '');
    await tap('Put it back');
    expect(field()?.value).toBe(words);
    await tap('Retry');
    expect(keys()).toHaveLength(2);
    expect(keys()[1]).toBe(keys()[0]);
  });

  // #16797: the server refused the account reading while the conversation stayed open.
  it.each(['the same person', 'after a sign-out', 'after another campaign was opened'])('sent after a refused account reading waits for the next good one (%s)', async (reader) => {
    await enter();
    retireRefusedResumeDraftScope(member, { code: '42501', message: 'refused', status: 403 });
    port.sendThread.mockImplementationOnce(lostAnswer);
    await type(field()!, words);
    await tap('Send message');
    await back();
    const confirmed = port.app;
    port.app = { ...confirmed, resumeDraftReads: { dashboard: true, memberships: false, staff: true } };
    await enter();
    expect(field()?.value).toBe(''); expect(text()).not.toContain(words);
    await back();
    if (reader === 'after a sign-out') syncResumeDraftContext(signedOut);
    // Out of sight or not: a chapter that opened since ends it, and it is not back with the first one.
    if (reader === 'after another campaign was opened') syncResumeDraftContext({ ...(confirmed as HolderApp), dashboard: { member: { id: member, chapterID: 'chapter-b', language: 'en' } } } as HolderApp);
    port.app = confirmed;
    await enter();
    expect(field()?.value).toBe(reader === 'the same person' ? words : '');
    expect(text().includes('Your message was not confirmed.')).toBe(reader === 'the same person');
  });

  // #16797: what a lost reply answered, or a lost edit changed, was removed meanwhile.
  const gone: Record<'reply' | 'edit', NativeUiKey> = { reply: 'We couldn’t confirm that your reply was sent, and the message you were answering is no longer here. You can copy it from here:',
    edit: 'We couldn’t confirm that your change was saved, and the message you were editing is no longer here. You can copy it from here:' };
  const without = (how: string) => {
    const left = thread('Your meeting is Tuesday.');
    const first = left.messages[0]!;
    left.messages = [...(how === 'redacted' ? [{ ...first, body: '', redactedAt: '2026-11-14T16:00:00Z' }] : []), { ...first, id: 'message-2', createdAt: '2026-11-14T15:30:00Z' }];
    return left;
  };
  const loseCompose = async (kind: 'reply' | 'edit', language: 'en' | 'es' = 'en') => {
    port.app.memberLanguage = language;
    port.rpc.mockResolvedValue({ data: null, error: { message: 'TypeError: Network request failed' }, status: 0 });
    await enter();
    await act(async () => { port.compose!(kind); });
    await type(field()!, words);
    await tap(language === 'es' ? 'Enviar mensaje' : 'Send message');
  };
  const onlyToCopy = (kind: 'reply' | 'edit', language: 'en' | 'es' = 'en') => {
    const t = nativeUiText(language);
    expect(field()?.value).toBe('');
    expect(text()).toContain(t(gone[kind]));
    expect(text()).toContain(words);
    const offers: NativeUiKey[] = ['Retry', 'Put it back', 'Cancel reply', 'Cancel editing'];
    for (const label of offers) expect(text()).not.toContain(t(label));
  };

  it.each<['reply' | 'edit', string, 'en' | 'es']>([
    ['reply', 'redacted', 'en'], ['reply', 'redacted', 'es'], ['reply', 'not listed', 'en'], ['edit', 'redacted', 'en'], ['edit', 'redacted', 'es'],
  ])('as a %s whose message is %s on the return is only there to copy, until Discard (%s)', async (kind, how, language) => {
    await loseCompose(kind, language);
    await back();
    port.loadThread.mockResolvedValue(without(how));
    await enter();
    onlyToCopy(kind, language);
    await tap(nativeUiText(language)('Discard'));
    await back(); await enter();
    expect(text()).not.toContain(words);
  });

  it('as a reply leaves the field when a later read shows that its message was removed', async () => {
    await loseCompose('reply');
    expect(field()?.value).toBe(words);
    port.loadThread.mockResolvedValue(without('redacted'));
    await tick();
    onlyToCopy('reply');
    expect(text()).not.toContain('It remains in the composer');
  });

  it('as a reply to a message older than what was read comes back with Retry', async () => {
    await loseCompose('reply');
    await back();
    port.hasEarlier = true;
    port.loadThread.mockResolvedValue(without('not listed'));
    await enter();
    expect(field()?.value).toBe(words);
    getExposed(screen!.container, 'Retry');
  });

  it.each<[string, { createdAt: string; id: string } | null, boolean]>([
    ['was written after the earliest message of the newest page', { createdAt: '2026-11-14T14:00:00Z', id: 'message-0' }, true],
    ['was written before it', { createdAt: '2026-11-14T15:10:00Z', id: 'message-1b' }, false],
  ])('as a reply, in a conversation with earlier pages, is only there to copy when its unlisted message %s', async (_when, earlierCursor, gone) => {
    await loseCompose('reply');
    await back();
    port.hasEarlier = true;
    port.loadThread.mockResolvedValue({ ...without('not listed'), earlierCursor });
    await enter();
    if (gone) { onlyToCopy('reply'); return; }
    expect(field()?.value).toBe(words);
    getExposed(screen!.container, 'Retry');
  });

  it('as a reply keeps Retry when a linked older message stands before others that were not read', async () => {
    await loseCompose('reply');
    await back();
    port.hasEarlier = true;
    const linked = without('not listed');
    linked.messages.unshift({ ...linked.messages[0]!, id: 'linked', createdAt: '2026-01-01T10:00:00Z' });
    port.loadThread.mockResolvedValue({ ...linked, earlierCursor: { createdAt: '2026-11-14T15:30:00Z', id: 'message-2' } });
    await enter();
    expect(text()).not.toContain('is no longer here');
    expect(field()?.value).toBe(words);
    getExposed(screen!.container, 'Retry');
  });

  it('as a reply that was copied and discarded waits as a new message when it is pasted and not sent', async () => {
    await loseCompose('reply');
    port.loadThread.mockResolvedValue(without('redacted'));
    await tick();
    onlyToCopy('reply');
    await tap('Discard');
    await type(field()!, words);
    await back(); await enter();
    expect(field()?.value).toBe(words);
    expect(text()).not.toContain('not confirmed');
  });

  it.each(['stays', 'comes back after the conversation was left'])('copied after the person removed the message it changed, and pasted as a new one, %s', async (then) => {
    port.loadThread.mockResolvedValue(own());
    await loseCompose('edit');
    port.redact.mockResolvedValue({ held: false, message: { redactedAt: '2026-11-14T16:00:00Z', redactionReason: null }, reasonCode: null });
    const removed = own();
    Object.assign(removed.messages.find((row) => row.id === 'mine')!, { body: '', redactedAt: '2026-11-14T16:00:00Z' });
    port.loadThread.mockResolvedValue(removed);
    const ask = vi.spyOn(Alert, 'alert').mockImplementation(((...asked: unknown[]) => { (asked[2] as Array<{ onPress?: () => void }>)[1]!.onPress!(); }) as never);
    await act(async () => { port.menu.mine!.find((choice) => choice.id === 'remove')!.run(); }); await flush();
    ask.mockRestore();
    expect(port.redact).toHaveBeenCalledTimes(1);
    onlyToCopy('edit');
    await type(field()!, words); await flush();
    expect(field()?.value).toBe(words);
    if (then === 'stays') return;
    await tap('Discard');
    await back(); await enter();
    expect(field()?.value).toBe(words);
  });

  it.each(['sent', 'refused', 'lost again'])('sent after a refused account reading and then %s with Retry leaves no second row', async (then) => {
    await enter();
    retireRefusedResumeDraftScope(member, { code: '42501', message: 'refused', status: 403 });
    port.sendThread.mockImplementationOnce(lostAnswer);
    await type(field()!, words);
    await tap('Send message');
    if (then !== 'sent') port.sendThread.mockImplementationOnce(then === 'refused' ? async () => { throw Object.assign(new Error('refused'), { code: '42501' }); } : lostAnswer);
    await tap('Retry');
    expect(keys()[1]).toBe(keys()[0]);
    await back(); await enter();
    expect(field()?.value).toBe(then === 'sent' ? '' : words);
    // Once, in the field itself; a second row would name it above the field.
    expect(text().split(words).length - 1).toBe(then === 'sent' ? 0 : 1);
    expect(text().includes('not confirmed')).toBe(then !== 'sent');
  });

  // #17280: emptying the field ends the page's keys, and the first try may be stored.
  it('sent after a refused account reading, changed, emptied and typed again goes under its first key', async () => {
    await enter();
    retireRefusedResumeDraftScope(member, { code: '42501', message: 'refused', status: 403 });
    port.sendThread.mockImplementation(lostAnswer);
    await type(field()!, words);
    await tap('Send message');
    await type(field()!, `${words}!`);
    await type(field()!, '');
    await type(field()!, words);
    await tap('Send message');
    expect(keys()).toHaveLength(2);
    expect(keys()[1]).toBe(keys()[0]);
    await back(); await enter();
    expect(field()?.value).toBe(words);
    expect(text()).toContain('not confirmed');
  });

  it('refused twice after a refused account reading is not called unconfirmed', async () => {
    await enter();
    retireRefusedResumeDraftScope(member, { code: '42501', message: 'refused', status: 403 });
    port.sendThread.mockImplementation(async () => { throw Object.assign(new Error('refused'), { code: '42501' }); });
    await type(field()!, words);
    await tap('Send message');
    await tap('Retry');
    await back(); await enter();
    expect(text()).not.toContain('We couldn’t confirm');
    expect(text()).not.toContain('not confirmed');
  });
});
