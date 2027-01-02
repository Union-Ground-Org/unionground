// @vitest-environment jsdom
// iPhone 16e, January 1, 2027: after Reply on a shared chart a channel stayed
// where it was. Its reply strip and its field end the page, about 3,400 points
// below the screen at the largest text in Spanish and about 820 at the usual
// size in English, and no keyboard opened. Both chat pages are drawn here, with the page's real reveal (ScreenKeyboardReveal)
// over a scroll area that measures as that phone did.
import { act, createElement as h, useImperativeHandle, useMemo, useRef, type ReactNode, type Ref } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';
import type { MemberConversationThread } from '../models/member';

type KeyboardFrame = { endCoordinates: { screenY: number; height: number } };
const SIZES = {
  largest: { strip: { top: 4226, height: 133 }, field: { top: 4363, height: 90 } },
  usual: { strip: { top: 1649, height: 48 }, field: { top: 1710, height: 48 } },
};
type Place = { top: number; height: number };
type Page = 'channel' | 'conversation';
type Os = 'ios' | 'android';
const phone = vi.hoisted(() => ({
  size: 'largest' as 'largest' | 'usual', offset: 0, scrolls: 0, toEnd: 0, keyboardUp: false, labels: [] as Array<{ numberOfLines?: number; children?: unknown }>,
  heard: new Map<string, Set<(event: unknown) => void>>(),
  app: {} as Record<string, unknown>, params: {} as Record<string, string>, client: null as unknown,
  replies: new Map<string, (kind: 'reply' | 'edit') => void>(), chosen: new Map<string, () => void>(), rule: null as null | string,
  thread: null as unknown, taskRead: null as Promise<void> | null, noSession: false, openThread: null as null | (() => void), laidOut: null as null | ((width: number, height: number) => void), toMessage: 0, layouts: new Set<(event: unknown) => void>(), backToTop: () => undefined as void,
}));

vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return {
    ...native,
    Keyboard: {
      addListener: (name: string, hear: (event: unknown) => void) => {
        const all = phone.heard.get(name) ?? new Set();
        phone.heard.set(name, all.add(hear));
        return { remove: () => { all.delete(hear); } };
      },
      isVisible: () => phone.keyboardUp,
      metrics: () => (phone.keyboardUp ? { screenX: 0, screenY: 508, width: 390, height: 336 } : undefined),
      dismiss: () => undefined,
    },
    View: (props: Parameters<typeof native.View>[0]) => { if (props.onLayout) phone.layouts.add(props.onLayout as never); return native.View(props); },
    ScrollView: ({ ref, ...props }: Parameters<typeof native.ScrollView>[0] & { ref?: Ref<unknown> }) => {
      phone.laidOut = (props as { onContentSizeChange?: (width: number, height: number) => void }).onContentSizeChange ?? null;
      useImperativeHandle(ref, () => ({ scrollTo: () => { phone.toMessage += 1; }, scrollToEnd: () => { phone.toEnd += 1; }, getNativeScrollRef: () => null }));
      return native.ScrollView(props);
    },
    Text: (props: Parameters<typeof native.Text>[0]) => { phone.labels.push(props as never); return native.Text(props); },
    TextInput: ({ ref, ...props }: Parameters<typeof native.TextInput>[0] & { ref?: Ref<unknown> }) => {
      const given = useRef(ref);
      given.current = ref;
      const fieldRef = useMemo(() => (node: HTMLElement | null) => {
        const field = node && Object.assign(node, {
          isFocused: () => document.activeElement === node,
          measureInWindow: (tell: (...frame: number[]) => void) => { const frame = node.getBoundingClientRect(); tell(frame.x, frame.y, frame.width, frame.height); },
        });
        if (typeof given.current === 'function') given.current(field);
        else if (given.current) given.current.current = field;
      }, []);
      return native.TextInput({ ...props, fieldRef });
    },
  };
});
vi.mock('react-native-svg', () => { const Shape = () => null; return { default: Shape, Circle: Shape, Line: Shape, Path: Shape, Polygon: Shape, Rect: Shape }; });
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useLocalSearchParams: () => phone.params, Redirect: () => null, useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  const { ScreenKeyboardReveal } = await import('../components/ScreenKeyboardReveal');
  // The page as Screen builds it: its own scroll area, and the reveal inside it.
  const Screen = ({ children, scrollRef }: { children?: ReactNode; scrollRef?: { current: unknown } }) => {
    const offset = useRef(0);
    phone.backToTop = () => { offset.current = 0; phone.offset = 0; };
    const scroll = useRef({
      scrollTo: ({ y }: { y: number }) => { phone.offset = y; offset.current = y; phone.scrolls += 1; },
      scrollToEnd: () => undefined,
      getNativeScrollRef: () => ({ measureInWindow: (tell: (...frame: number[]) => void) => tell(0, 0, 390, 844) }),
    });
    if (scrollRef) scrollRef.current = scroll.current;
    return h(ScreenKeyboardReveal, { page: true, scrollRef: scroll as never, scrollOffsetRef: offset, minTop: 111, animated: true, bottomReserve: 50, children });
  };
  return { ...ui, Avatar: () => null, Screen };
});
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h('div', null, children), usePinnedHeaderChrome: () => null, useScreenNameAlreadySpoken: () => ({ duplicate: false, hiddenProps: {} }) }));
vi.mock('../components/TopChrome', () => ({ TopRamp: () => null }));
vi.mock('../components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('../components/WorkflowActions', () => ({
  WorkflowActions: () => null,
  WorkflowMessageActions: ({ children, messageID, onCompose, onReplyChosen, footer, extraActions }: { footer?: ReactNode; extraActions?: readonly { label: string; run: () => void }[]; onReplyChosen?: () => void; children?: ReactNode | ((state: null, controls: { openMenu: () => void }) => ReactNode); messageID: string; onCompose: (kind: 'reply' | 'edit') => void }) => {
    phone.replies.set(messageID, onCompose);
    phone.chosen.set(messageID, () => onReplyChosen?.());
    phone.openThread = extraActions?.find((action) => /replies|respuesta/i.test(action.label))?.run ?? null;
    return h('div', null, typeof children === 'function' ? children(null, { openMenu: () => undefined }) : children, footer);
  },
}));
vi.mock('../components/MessageReactions', () => ({ AddReactionChip: () => null, MessageReactionButton: () => null, MessageReactionPicker: () => null, ReactionCornerMark: () => null, reactionMarkLabel: () => '' }));
// A thread opened from its message: each of its rows offers the same Reply.
vi.mock('../components/MessageReplies', () => ({
  MessageReplies: ({ onCompose, onReplyChosen }: { onReplyChosen?: () => void; onCompose: (kind: 'reply' | 'edit', row: { id: string; author_name: string }) => void }) => {
    phone.chosen.set('in-thread', () => onReplyChosen?.());
    phone.replies.set('in-thread', (kind) => onCompose(kind, { id: 'reply-7', author_name: 'Dana Ortiz' }));
    return h('p', null, 'The open thread');
  },
  ParentMessageControl: () => null, parentMessageLabel: () => 'View parent message', replyCountLabel: (count: number) => `${count} replies`,
  ReplyCountControl: ({ onPress }: { onPress: () => void }) => h('button', { onClick: onPress }, 'Open the thread'),
  useMessageReplyCounts: () => ({ 'post-chart': 1, 'message-1': 1 }),
}));
vi.mock('../features/SavedPulseCharts', () => ({ LiveChartMessage: () => h('p', null, 'A live chart') }));
vi.mock('../data/channelControls', async () => {
  const shared = await import('../lib/channelControlsShared');
  return { useChannelControls: () => ({ controls: shared.UNAVAILABLE_CHANNEL_CONTROLS, status: 'ready', live: true, applySetting: vi.fn() }), channelControlsApi: {} };
});
vi.mock('../components/ChannelControls', () => ({ CHANNEL_BODY_LINE_HEIGHT: 22, channelHasAnyControl: () => false, ChannelSettingsPanel: () => null, ChannelHighlightedBody: ({ body }: { body: string }) => h('p', null, body), MentionPickerPanel: () => null }));
vi.mock('../lib/messageMarks', () => ({ useMessageMarks: () => ({ saved: new Set(), reminded: new Set() }) }));
vi.mock('./guideLayers/staffGuidesData', () => ({ finishStaffGuide: vi.fn(), liveStaffGuideHat: () => null }));
type ConversationHistory = typeof import('./useConversationHistory');
vi.mock('./useConversationHistory', async (original) => {
  const real: ConversationHistory = await original();
  return { ...real, useConversationHistory: ({ thread }: { thread: MemberConversationThread | null }) => ({ messages: thread?.messages ?? [], status: 'idle', hasEarlier: false, started: false }) };
});
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user: { id: string } } | null) => (phone.noSession ? { client: async () => { throw new Error('The session changed'); } } : stubSessionWriter(() => phone.client, session?.user.id ?? 'signed-out')),
  createCapturedSessionRpcClient: () => phone.client,
  getSupabaseClient: () => phone.client,
  loadConversationThread: async () => phone.thread,
  loadEarlierConversationMessages: vi.fn(), markConversationRead: async () => undefined, sendMemberMessage: vi.fn(), sendStewardReply: vi.fn(),
}));
type TaskLoad = typeof import('../lib/taskConversationLoad');
vi.mock('../lib/taskConversationLoad', async (original) => {
  const real: TaskLoad = await original();
  return { ...real, loadTaskConversation: async () => {
  await phone.taskRead;
  return { messages: [{ id: 'task-message-1', sender_id: 'sam', body: 'Hello', created_at: '2026-11-14T15:00:00Z' }], more: false, canReply: true, taskNumber: null };
} };
});
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), impact: vi.fn(), light: vi.fn(), selection: vi.fn(), warning: vi.fn() } }));
vi.mock('../services/stewardDirectInbox', () => ({ nativeDirectAudience: () => 'member' }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedStaffAccess: () => false, connectedWorkflowApi: () => ({ context: async () => ({ available: true }) }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => { syncResumeDraftContext(phone.app as Parameters<typeof syncResumeDraftContext>[0]); return phone.app; } }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));

import { createChannelBackend } from '../testing/channelBackendStandIn';
import { stubPlainRequire } from '../testing/plainRequire';
import { liveChannelStore } from '../data/liveChannels';
import { sendMemberMessage } from '../services/supabase';
import { BRING_INTO_VIEW_SETTLE_MS } from '../components/ScreenKeyboardReveal';
import ChannelScreen from '../../app/channel/[id]';
import ConversationScreen from '../../app/conversation/[id]';
import TaskConversationRoute from '../../app/task-conversation/[id]';

afterAll(stubPlainRequire({ 'expo-crypto': { randomUUID: () => globalThis.crypto.randomUUID() } }));

let screen: Rendered | null = null;
const text = () => screen!.container.textContent ?? '';
const field = () => screen!.container.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea')!;
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const until = (check: () => void) => vi.waitFor(async () => { await wait(0); check(); }, { interval: 1, timeout: 3000 });
const choose = async (message: string, kind: 'reply' | 'edit' = 'reply') => { await act(async () => { phone.replies.get(message)!(kind); }); };
const shown = (place: Place) => ({ top: place.top - phone.offset, bottom: place.top + place.height - phone.offset });
async function keyboardOpens() {
  phone.keyboardUp = true;
  const frame: KeyboardFrame = { endCoordinates: { screenY: 508, height: 336 } };
  await act(async () => { for (const hear of phone.heard.get('keyboardDidShow') ?? []) hear(frame); });
  await wait(0);
}

async function openThread(page: Page) {
  if (page === 'conversation') { await act(async () => { phone.openThread!(); }); return; }
  await press([...screen!.container.querySelectorAll('button')].find((button) => button.textContent === 'Open the thread')!);
}

const WORDS = {
  en: { strip: 'Replying to Sam Whitfield', thread: 'Replying to Dana Ortiz', cancel: 'Cancel reply', readOnly: 'This channel is read only. Nobody can post in it now.' },
  es: { strip: 'Respondiendo a Sam Whitfield', thread: 'Respondiendo a Dana Ortiz', cancel: 'Cancelar respuesta', readOnly: 'Este canal es de solo lectura. Ahora nadie puede publicar en él.' },
} as const;
const CHART = '[pulse-chart:5c1b7a52-0d4e-4f0e-9a52-1f3e8d7c6b10]';
const cases: Array<['ios' | 'android', 'en' | 'es']> = [['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']];

beforeEach(() => {
  syncResumeDraftContext({ mode: 'anonymous', session: null, organizationID: null });
  Object.assign(phone, { size: 'largest', offset: 0, scrolls: 0, keyboardUp: false, rule: null });
  phone.labels.length = 0; phone.heard.clear(); phone.replies.clear(); phone.chosen.clear(); phone.layouts.clear();
  // The strip and the field where the phone had them; everything else is at the top.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function frame(this: HTMLElement) {
    const typed = this.matches('input, textarea') || this.querySelector('input, textarea') !== null;
    const { strip, field: box } = SIZES[phone.size];
    const place = typed ? box : this.querySelector('[aria-label="Cancel reply"], [aria-label="Cancelar respuesta"]') ? strip : { top: 0, height: 0 };
    return { x: 16, y: place.top - phone.offset, width: 358, height: place.height } as DOMRect;
  });
  const backend = createChannelBackend({
    chapter_spaces: [{ id: 'space-a', chapter_id: 'chapter-a', name: 'Coat drive', description: '', visibility: 'chapter', archived_at: null }],
    chapter_threads: [{ id: 'thread-a', space_id: 'space-a', title: 'Coat drive', status: 'open' }],
    chapter_thread_posts: ['post-long', 'post-chart'].map((id, index) => ({ id, thread_id: 'thread-a', author_id: 'sam', body: index ? CHART : 'A long message. '.repeat(200), author_name: 'Sam Whitfield', author_initials: 'SW', created_at: `2026-11-19T12:0${index}:00Z` })),
  });
  phone.client = { ...backend.client, rpc: async (name: string, ...args: unknown[]) => {
    if (name === 'get_chapter_space_posting_rules') return { data: { 'space-a': { mode: phone.rule ? 'read_only' : 'members', refusal: phone.rule, maySet: false } }, error: null };
    return backend.client.rpc(name, ...args);
  } };
  phone.thread = {
    conversation: { id: 'conversation-1', title: 'Sam Whitfield', initials: 'SW', createdAt: '2026-11-01T15:00:00Z', updatedAt: '2026-11-14T15:00:00Z', unreadCount: 0, latestMessage: 'Hello' },
    readerIsStaff: false,
    messages: [{ id: 'message-1', conversationID: 'conversation-1', senderKind: 'steward', senderName: 'Sam Whitfield', body: 'Hello', createdAt: '2026-11-14T15:00:00Z', readAt: null, parentMessageID: null }],
  } satisfies MemberConversationThread;
  liveChannelStore.resetForSession();
});
afterEach(async () => { await screen?.unmount(); screen = null; liveChannelStore.resetForSession(); vi.restoreAllMocks(); setPlatform('ios'); });

async function open(page: Page, os: 'ios' | 'android', language: 'en' | 'es', on: Record<string, string> = {}) {
  setPlatform(os);
  phone.params = { id: page === 'channel' ? 'thread-a' : 'conversation-1', ...on };
  phone.app = { mode: 'authenticated', session: { user: { id: 'ben' } }, organizationID: 'org-a', authorizedRoles: [], memberLanguage: language,
    dashboard: { member: { id: 'ben', chapterID: 'chapter-a', language } } };
  screen = await render(h(page === 'channel' ? ChannelScreen : ConversationScreen));
  await until(() => { expect(phone.replies.size).toBeGreaterThan(0); if (!phone.rule) expect(field()).toBeTruthy(); });
  phone.scrolls = 0;
}

describe.each(cases)('Reply on %s in %s', (os, language) => {
  const words = WORDS[language];

  it.each<[string, 'largest' | 'usual']>([['post-chart', 'largest'], ['post-long', 'largest'], ['post-chart', 'usual'], ['post-long', 'usual']])('brings the strip and the field of a channel above the keyboard, with the cursor in the field (%s, %s text)', async (message, size) => {
    phone.size = size;
    const { strip, field: box } = SIZES[size];
    await open('channel', os, language);
    await choose(message);
    await wait(BRING_INTO_VIEW_SETTLE_MS + 50);
    expect(text()).toContain(words.strip);
    // In view at once, also where a keyboard is connected and none opens on the glass.
    expect(shown(strip).top).toBeGreaterThanOrEqual(111);
    expect(shown(box).bottom).toBeLessThanOrEqual(844 - 50);
    expect(document.activeElement).toBe(field());
    await keyboardOpens();
    expect(shown(strip).top).toBeGreaterThanOrEqual(111);
    expect(shown(box).bottom).toBeLessThanOrEqual(508);
  });

  it('does the same for a reply inside an open thread of a channel', async () => {
    await open('channel', os, language);
    await openThread('channel');
    await choose('in-thread');
    await wait(BRING_INTO_VIEW_SETTLE_MS + 50);
    expect(text()).toContain(words.thread);
    expect(document.activeElement).toBe(field());
    expect(shown(SIZES.largest.field).bottom).toBeLessThanOrEqual(844 - 50);
  });

  it('puts the cursor in the field of a private conversation, which stands under its messages', async () => {
    await open('conversation', os, language);
    await choose('message-1');
    expect(text()).toContain(words.strip);
    expect(document.activeElement).toBe(field());
  });

  it('reads whom the reply answers with the field, and no longer once it is cancelled', async () => {
    for (const [page, message] of [['channel', 'post-chart'], ['conversation', 'message-1']] as const) {
      await open(page, os, language);
      expect(field().getAttribute('aria-description')).toBeNull();
      await choose(message);
      expect(field().getAttribute('aria-description')).toBe(words.strip);
      await press(getExposed(screen!.container, words.cancel));
      expect(field().getAttribute('aria-description')).toBeNull();
      await screen!.unmount();
    }
  });
});

it.each<Os>(['ios', 'android'])('opens no keyboard for a reply cancelled while the page still moves (%s)', async (os) => {
  await open('channel', os, 'en');
  await choose('post-chart');
  expect(phone.scrolls).toBe(1);
  await press(getExposed(screen!.container, WORDS.en.cancel));
  await wait(BRING_INTO_VIEW_SETTLE_MS + 100);
  expect(document.activeElement).not.toBe(field());
});

it('opens the keyboard again when it was put away and the field kept the cursor', async () => {
  await open('conversation', 'android', 'en');
  field().focus();
  const focused = vi.spyOn(HTMLTextAreaElement.prototype, 'focus');
  const blurred = vi.spyOn(HTMLTextAreaElement.prototype, 'blur');
  await choose('message-1');
  expect(blurred).toHaveBeenCalledTimes(1);
  expect(focused).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(field());
});

it.each<'en' | 'es'>(['en', 'es'])('moves nothing and opens no keyboard in a channel that takes no reply (%s)', async (language) => {
  phone.rule = 'channel-read-only';
  await open('channel', 'ios', language);
  await until(() => expect(text()).toContain(WORDS[language].readOnly));
  await choose('post-chart');
  await wait(BRING_INTO_VIEW_SETTLE_MS + 50);
  expect(phone.scrolls).toBe(0);
  expect(screen!.container.contains(document.activeElement)).toBe(false);
});

it.each<[Page, string]>([['channel', 'post-chart'], ['conversation', 'message-1']])('takes no cursor for a reply that came back with the page (%s)', async (page, message) => {
  await open(page, 'ios', 'en');
  await choose(message);
  await wait(BRING_INTO_VIEW_SETTLE_MS + 50);
  await type(field(), 'I can bring ten coats');
  await screen!.unmount();
  phone.replies.clear();
  await open(page, 'ios', 'en');
  await until(() => expect(text()).toContain(WORDS.en.strip));
  await wait(BRING_INTO_VIEW_SETTLE_MS + 50);
  expect(field().value).toBe('I can bring ten coats');
  expect(document.activeElement).not.toBe(field());
  expect(phone.scrolls).toBe(0);
});

// Measured with the real layout at the largest text in Spanish: the words come back
// into the field, the bar grows from 205 to 274 points, and the warning begins at 683,
// behind it. Retry then stood at 1261 of 844 points for somebody who had stayed.
it.each<['ios' | 'android', 'en' | 'es', number, number]>([
  ['ios', 'en', 683, 1], ['ios', 'es', 683, 1], ['android', 'en', 683, 1], ['android', 'es', 683, 1],
  // Somebody who scrolled up to older messages is left there.
  ['ios', 'es', 1200, 0], ['android', 'en', 1200, 0],
])('goes to the end for a person who stayed in a private conversation until the answer ran out, and for nobody further up (%s, %s, %s)', async (os, language, top, times) => {
  const say = language === 'es' ? { send: 'Enviar mensaje', retry: 'Reintentar', going: 'todavía se está enviando' } : { send: 'Send message', retry: 'Retry', going: 'is still being sent' };
  let runOut: (error: Error) => void = () => undefined;
  vi.mocked(sendMemberMessage).mockImplementationOnce(() => new Promise((_resolve, reject) => { runOut = reject; }));
  await open('conversation', os, language);
  await type(field(), 'I can be there at six');
  await press(getExposed(screen!.container, say.send));
  await screen!.unmount();
  phone.replies.clear();
  await open('conversation', os, language);
  await until(() => expect(text()).toContain(say.going));
  await wait(100);
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function frame(this: HTMLElement) {
    const place = this.querySelector('textarea') ? { top: 570, height: 274 } : this.textContent?.includes(say.retry) ? { top, height: 760 } : { top: 0, height: 0 };
    return { x: 0, y: place.top, width: 390, height: place.height } as DOMRect;
  });
  phone.toEnd = 0;
  await act(async () => { runOut(new TypeError('Network request failed')); });
  await until(() => getExposed(screen!.container, say.retry));
  expect(field().value).toBe('I can be there at six');
  await wait(100);
  expect(phone.toEnd).toBe(times);
});

/** The app in the background and back: the session check takes the page away for a moment. */
async function away(Chat: typeof ConversationScreen | typeof ChannelScreen, meanwhile?: () => void) {
  const app = phone.app;
  phone.app = { ...app, mode: 'booting' };
  await screen!.rerender(h(Chat));
  expect(screen!.container.querySelector('input, textarea')).toBeNull();
  meanwhile?.();
  phone.app = app;
  await screen!.rerender(h(Chat));
}

// Send stands under the messages, and its warning at their end: 1,200 points down is
// out of sight for somebody who reads further up (#17415).
const warningAt = (top: number, retry: string) => vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function frame(this: HTMLElement) {
  const place = this.querySelector('textarea') ? { top: 570, height: 274 } : this.textContent?.includes(retry) ? { top, height: 760 } : { top: 0, height: 0 };
  return { x: 0, y: place.top, width: 390, height: place.height } as DOMRect;
});

describe.each<[Os, 'en' | 'es']>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('a message that did not go from a private conversation (%s, %s)', (os, language) => {
  const say = language === 'es' ? { send: 'Enviar mensaje', retry: 'Reintentar' } : { send: 'Send message', retry: 'Retry' };
  const fails = () => vi.mocked(sendMemberMessage).mockImplementationOnce(async () => { throw new TypeError('Network request failed'); });
  async function sendFromFurtherUp(on?: Record<string, string>) {
    fails();
    await open('conversation', os, language, on);
    await type(field(), 'I can be there at six');
    warningAt(1200, say.retry);
    phone.toEnd = 0;
    await press(getExposed(screen!.container, say.send));
    await until(() => getExposed(screen!.container, say.retry));
    await wait(100);
  }

  it('shows its warning to the person who pressed Send further up, every time', async () => {
    await sendFromFurtherUp();
    expect(phone.toEnd).toBe(1);
    fails();
    await press(getExposed(screen!.container, say.retry));
    await until(() => getExposed(screen!.container, say.retry));
    await wait(100);
    expect(phone.toEnd).toBe(2);
  });

  it('shows its warning again when the app comes back from the background', async () => {
    await sendFromFurtherUp();
    phone.toEnd = 0;
    await away(ConversationScreen);
    await until(() => getExposed(screen!.container, say.retry));
    await wait(100);
    expect(phone.toEnd).toBe(1);
  });

  it('keeps its warning on the screen in a chat that was opened on one message', async () => {
    await sendFromFurtherUp({ message: 'message-1' });
    expect(phone.toEnd).toBe(1);
    phone.toMessage = 0;
    // The archive answers late, and the rows above the message change.
    await act(async () => { for (const hear of phone.layouts) hear({ nativeEvent: { layout: { x: 0, y: 300, width: 390, height: 60 } } }); });
    // "Not updated" above the messages changes the height, not the warning.
    await act(async () => { phone.laidOut!(390, 2000); });
    expect(phone.toMessage).toBe(0);
    await away(ConversationScreen);
    await until(() => getExposed(screen!.container, say.retry));
    await wait(100);
    expect(phone.toEnd).toBe(2);
  });

  it.each([1200, 300])('leaves a person on the message they opened the chat on, also after the app was away (warning at %s)', async (top) => {
    await sendFromFurtherUp();
    await screen!.unmount();
    phone.replies.clear();
    await open('conversation', os, language, { message: 'message-1' });
    await until(() => getExposed(screen!.container, say.retry));
    warningAt(top, say.retry);
    await wait(100);
    phone.toEnd = 0;
    await away(ConversationScreen);
    await until(() => getExposed(screen!.container, say.retry));
    await wait(100);
    expect(phone.toEnd).toBe(0);
  });

  it('leaves the page where it is while the person changes the words', async () => {
    await sendFromFurtherUp();
    phone.toEnd = 0;
    warningAt(300, say.retry);
    await type(field(), 'I can be there at six!');
    await wait(100);
    expect(text()).toContain(language === 'es' ? '«I can be there at six»' : '“I can be there at six”');
    expect(phone.toEnd).toBe(0);
  });

  it('leaves the page where it is while the person empties the field and writes on', async () => {
    await sendFromFurtherUp();
    phone.toEnd = 0;
    warningAt(300, say.retry);
    await type(field(), '');
    await wait(100);
    await type(field(), 'I can be there at seven');
    await wait(100);
    expect(phone.toEnd).toBe(0);
  });
});

it.each<[Os, 'en' | 'es']>([['ios', 'es'], ['android', 'en']])('moves a private conversation once for a message that was saved and could not be read again (%s, %s)', async (os, language) => {
  const say = language === 'es' ? { send: 'Enviar mensaje', saved: 'Mensaje guardado.' } : { send: 'Send message', saved: 'Message saved.' };
  vi.mocked(sendMemberMessage).mockImplementationOnce(async () => undefined);
  await open('conversation', os, language);
  let homeRead: () => void = () => undefined;
  phone.app = { ...phone.app, refresh: () => new Promise<void>((resolve) => { homeRead = resolve; }) };
  await screen!.rerender(h(ConversationScreen));
  await type(field(), 'I can be there at six');
  warningAt(300, say.saved);
  phone.thread = null; phone.toEnd = 0;
  await press(getExposed(screen!.container, say.send));
  await until(() => expect(text()).toContain(say.saved));
  await wait(100);
  expect(phone.toEnd).toBe(1);
  // The person scrolls a little; then Home has been read and the send is over.
  await act(async () => { homeRead(); });
  await wait(100);
  expect(text()).toContain(say.saved);
  expect(phone.toEnd).toBe(1);
});

it('opens a private conversation without messages at its end, as before', async () => {
  phone.thread = { ...phone.thread as MemberConversationThread, messages: [] };
  phone.params = { id: 'conversation-1' };
  phone.app = { mode: 'authenticated', session: { user: { id: 'ben' } }, organizationID: 'org-a', authorizedRoles: [], memberLanguage: 'en',
    dashboard: { member: { id: 'ben', chapterID: 'chapter-a', language: 'en' } } };
  screen = await render(h(ConversationScreen));
  await until(() => expect(field()).toBeTruthy());
  phone.toEnd = 0;
  await act(async () => { phone.laidOut!(390, 1500); });
  expect(phone.toEnd).toBe(1);
});

// The menu's Reply begins once its window has gone, at the latest after 0.6
// seconds. A person can tap the field and type before that (#17306).
describe.each<Os>(['ios', 'android'])('words typed between the press on Reply and its beginning, on %s', (os) => {
  const places: Array<[Page, string]> = [['channel', 'post-chart'], ['channel', 'in-thread'], ['conversation', 'message-1'], ['conversation', 'in-thread']];
  async function pressed(page: Page, message: string, before = '') {
    await open(page, os, 'en');
    if (message === 'in-thread') await openThread(page);
    if (before) await type(field(), before);
    await act(async () => { phone.chosen.get(message)!(); });
  }

  it.each(places)('stay, as the reply, with the cursor where it is (%s, %s)', async (page, message) => {
    await pressed(page, message);
    await act(async () => { field().focus(); });
    await type(field(), 'I can bring ten coats');
    const blurred = vi.spyOn(HTMLElement.prototype, 'blur');
    await choose(message);
    await wait(BRING_INTO_VIEW_SETTLE_MS + 50);
    expect(text()).toContain(message === 'in-thread' ? WORDS.en.thread : WORDS.en.strip);
    expect(field().value).toBe('I can bring ten coats');
    expect(document.activeElement).toBe(field());
    expect(blurred).not.toHaveBeenCalled();
  });

  it.each(places)('are not mixed up with a draft from before the press, which a reply clears as ever (%s, %s)', async (page, message) => {
    await pressed(page, message, 'Another message');
    await choose(message);
    expect(field().value).toBe('');
    // Typing counts only between a press and its reply.
    await type(field(), 'First answer');
    await act(async () => { phone.chosen.get(message)!(); });
    await choose(message);
    expect(field().value).toBe('');
  });

  it.each(places)('leave the draft from before the press behind when they were written on behind it (%s, %s)', async (page, message) => {
    await pressed(page, message, 'Another message');
    await type(field(), 'Another message I can bring ten coats');
    await choose(message);
    expect(field().value).toBe('I can bring ten coats');
  });

  it.each(places)('stay whole when they changed the draft from before the press (%s, %s)', async (page, message) => {
    await pressed(page, message, 'Another message');
    await type(field(), 'One more message');
    await choose(message);
    expect(field().value).toBe('One more message');
  });
});

it('shows the words of an edit after a Reply that never began', async () => {
  await open('conversation', 'ios', 'en');
  await act(async () => { phone.chosen.get('message-1')!(); });
  await type(field(), 'Half an answer');
  await choose('message-1', 'edit');
  expect(field().value).not.toBe('');
  expect(field().value).not.toContain('Half an answer');
});

// The warning about an unanswered post is named anew once Reply clears the field. It
// then asked for the page too, and the cursor that Reply had promised never came.
it.each<[Os, 'en' | 'es']>([['ios', 'en'], ['android', 'es']])('gives the field of a channel the cursor after Reply, also beside a warning about an unanswered post (%s, %s)', async (os, language) => {
  const say = language === 'es' ? { send: 'Enviar mensaje', retry: 'Reintentar', named: 'No pudimos confirmar que se envió tu mensaje «' } : { send: 'Send message', retry: 'Retry', named: 'We couldn’t confirm that your message “' };
  const backend = phone.client as { from: (table: string) => object };
  phone.client = { ...backend, from: (table: string) => (table === 'chapter_thread_posts'
    ? Object.assign(backend.from(table), { insert: () => ({ select: () => ({ single: async () => { throw new TypeError('Network request failed'); } }) }) }) : backend.from(table)) };
  phone.size = 'usual';
  await open('channel', os, language);
  await type(field(), 'I can bring ten coats');
  await press(getExposed(screen!.container, say.send));
  await until(() => getExposed(screen!.container, say.retry));
  await wait(BRING_INTO_VIEW_SETTLE_MS + 50);
  // The warning begins on the screen; its end, the strip and the field are below it.
  const real = vi.mocked(HTMLElement.prototype.getBoundingClientRect).getMockImplementation()!;
  const warned = phone.offset + 500;
  phone.size = 'largest';
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function frame(this: HTMLElement) {
    if (this.querySelector('input, textarea') || !this.textContent?.includes(say.named)) return real.call(this);
    return { x: 16, y: warned - phone.offset, width: 358, height: SIZES.largest.strip.top - warned } as DOMRect;
  });
  expect(shown(SIZES.largest.strip).top).toBeGreaterThan(844);
  await choose('post-chart');
  await wait(BRING_INTO_VIEW_SETTLE_MS + 100);
  expect(text()).toContain(WORDS[language].strip);
  expect(text()).toContain(say.named);
  expect(shown(SIZES.largest.field).bottom).toBeLessThanOrEqual(844 - 50);
  expect(document.activeElement).toBe(field());
});

it.each<[Os, 'en' | 'es']>([['ios', 'en'], ['android', 'es']])('brings a channel back to the warning about its post after the app was away (%s, %s)', async (os, language) => {
  await channelAfterAway(os, language, false);
});
it.each<[Os, 'en' | 'es']>([['ios', 'es'], ['android', 'en']])('shows that a post did not go when its answer runs out only after the app came back (%s, %s)', async (os, language) => {
  await channelAfterAway(os, language, true);
});
async function channelAfterAway(os: Os, language: 'en' | 'es', late: boolean) {
  const say = language === 'es' ? { send: 'Enviar mensaje', retry: 'Reintentar' } : { send: 'Send message', retry: 'Retry' };
  let runOut: (error: Error) => void = () => undefined;
  const answer = late ? new Promise<never>((_resolve, reject) => { runOut = reject; }) : null;
  const backend = phone.client as { from: (table: string) => object };
  phone.client = { ...backend, from: (table: string) => (table === 'chapter_thread_posts'
    ? Object.assign(backend.from(table), { insert: () => ({ select: () => ({ single: async () => { if (answer) await answer; throw new TypeError('Network request failed'); } }) }) }) : backend.from(table)) };
  await open('channel', os, language);
  await type(field(), 'I can bring ten coats');
  await press(getExposed(screen!.container, say.send));
  if (!late) await until(() => getExposed(screen!.container, say.retry));
  await wait(BRING_INTO_VIEW_SETTLE_MS + 50);
  const real = vi.mocked(HTMLElement.prototype.getBoundingClientRect).getMockImplementation()!;
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function frame(this: HTMLElement) {
    if (this.querySelector('input, textarea') || !this.textContent?.includes(say.retry)) return real.call(this);
    return { x: 16, y: 3500 - phone.offset, width: 358, height: SIZES.largest.field.top - 3500 } as DOMRect;
  });
  // The page begins at its top again: nothing but "Channel is loading" stood on it.
  await away(ChannelScreen, () => phone.backToTop());
  if (late) {
    await until(() => expect(field()).toBeTruthy());
    await wait(100);
    expect(phone.offset).toBe(0);
    await act(async () => { runOut(new TypeError('Network request failed')); });
  }
  await until(() => getExposed(screen!.container, say.retry));
  await wait(BRING_INTO_VIEW_SETTLE_MS + 100);
  expect(shown(SIZES.largest.field).bottom).toBeLessThanOrEqual(844 - 50);
  expect(shown(SIZES.largest.field).top).toBeGreaterThan(111);
}

async function openTask(os: Os, language: 'en' | 'es') {
  phone.taskRead = null; phone.noSession = false;
  setPlatform(os);
  phone.params = { id: '5b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10' };
  phone.app = { mode: 'authenticated', session: { user: { id: 'ben' } }, organizationID: 'org-a', authorizedRoles: [], memberLanguage: language,
    dashboard: { member: { id: 'ben', chapterID: 'chapter-a', language } } };
  screen = await render(h(TaskConversationRoute));
  await until(() => expect(field()).toBeTruthy());
}

it.each<[Os, 'en' | 'es']>([['ios', 'es'], ['android', 'en']])('shows that a reply in a task chat did not go when it ends at the session check (%s, %s)', async (os, language) => {
  await openTask(os, language);
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function frame(this: HTMLElement) {
    const place = this.querySelector('input, textarea') ? { top: 2600, height: 120 } : this.querySelector('[role="alert"]') ? { top: 2000, height: 580 } : { top: 0, height: 0 };
    return { x: 16, y: place.top - phone.offset, width: 358, height: place.height } as DOMRect;
  });
  await type(field(), 'I can bring ten coats');
  phone.offset = 0; phone.noSession = true;
  await press(getExposed(screen!.container, language === 'es' ? 'Enviar mensaje' : 'Send message'));
  await until(() => expect(screen!.container.querySelector('[role="alert"]')).toBeTruthy());
  await wait(BRING_INTO_VIEW_SETTLE_MS + 100);
  phone.noSession = false;
  expect(2600 + 120 - phone.offset).toBe(844 - 50);
});

it.each([['stays at the warning about the person\'s own post', false], ['goes back to that post when the channel\'s rule refused the person\'s own', true]])('a channel that was opened on one post %s', async (_name, refused) => {
  const backend = phone.client as { from: (table: string) => object };
  phone.client = { ...backend, from: (table: string) => (table === 'chapter_thread_posts'
    ? Object.assign(backend.from(table), { insert: () => ({ select: () => ({ single: async () => {
      if (refused) return { data: null, error: { code: '42501', hint: 'channel-read-only', message: 'refused' } };
      throw new TypeError('Network request failed');
    } }) }) }) : backend.from(table)) };
  vi.spyOn(liveChannelStore, 'hydrateSource').mockResolvedValue(true);
  await open('channel', 'ios', 'en', { post: 'post-long' });
  const rowsMove = () => act(async () => { for (const hear of phone.layouts) hear({ nativeEvent: { layout: { x: 0, y: 300, width: 390, height: 60 } } }); });
  await rowsMove();
  expect(phone.scrolls).toBeGreaterThan(0);
  await type(field(), 'I can bring ten coats');
  await press(getExposed(screen!.container, 'Send message'));
  if (refused) await until(() => expect(text()).toContain(WORDS.en.readOnly)); else await until(() => getExposed(screen!.container, 'Retry'));
  await wait(BRING_INTO_VIEW_SETTLE_MS + 50);
  phone.layouts.clear();
  await screen!.rerender(h(ChannelScreen));
  phone.scrolls = 0;
  // The reply counts answer late, and the post the page was opened on gets taller.
  await rowsMove();
  if (refused) expect(phone.scrolls).toBeGreaterThan(0); else expect(phone.scrolls).toBe(0);
});

it('goes back to the message a private conversation was opened on once its own message was put back', async () => {
  vi.mocked(sendMemberMessage).mockImplementationOnce(async () => { throw new TypeError('Network request failed'); });
  await open('conversation', 'ios', 'en', { message: 'message-1' });
  await type(field(), 'I can be there at six');
  await press(getExposed(screen!.container, 'Send message'));
  await until(() => getExposed(screen!.container, 'Retry'));
  await wait(100);
  await type(field(), 'Something else');
  await type(field(), '');
  await press(getExposed(screen!.container, 'Put it back'));
  await wait(100);
  await away(ConversationScreen);
  await until(() => expect(field()).toBeTruthy());
  phone.toMessage = 0;
  await act(async () => { for (const hear of phone.layouts) hear({ nativeEvent: { layout: { x: 0, y: 300, width: 390, height: 60 } } }); });
  expect(phone.toMessage).toBeGreaterThan(0);
});

// iPhone SE, January 1, 2027: Retry and Discard come only when the chat has read its
// messages again. The page had moved before, and the field ended below the screen.
it.each<[Os, 'en' | 'es']>([['ios', 'es'], ['android', 'en']])('keeps the field of a task chat on the screen when Retry comes later than the warning (%s, %s)', async (os, language) => {
  const say = language === 'es' ? { send: 'Enviar mensaje', retry: 'Reintentar' } : { send: 'Send message', retry: 'Retry' };
  phone.client = { rpc: async () => { throw new TypeError('Network request failed'); } };
  await openTask(os, language);
  // The warning, 210 points more with its buttons, and the field with Send under it.
  const warned = () => screen!.container.querySelector('[role="alert"]') !== null;
  const buttons = () => screen!.container.textContent!.includes(say.retry);
  const top = 700, end = () => top + 360 + (buttons() ? 210 : 0);
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function frame(this: HTMLElement) {
    const place = this.querySelector('input, textarea') ? { top: end() + 19, height: 120 } : warned() && this.querySelector('[role="alert"]') ? { top, height: end() - top } : { top: 0, height: 0 };
    return { x: 16, y: place.top - phone.offset, width: 358, height: place.height } as DOMRect;
  });
  await type(field(), 'I can bring ten coats');
  let read: () => void = () => undefined;
  phone.taskRead = new Promise((resolve) => { read = resolve; });
  phone.offset = 0;
  await press(getExposed(screen!.container, say.send));
  await until(() => expect(warned()).toBe(true));
  await wait(BRING_INTO_VIEW_SETTLE_MS + 50);
  expect(buttons()).toBe(false);
  expect(end() + 19 + 120 - phone.offset).toBe(844 - 50);
  await act(async () => { read(); });
  await until(() => expect(buttons()).toBe(true));
  await wait(BRING_INTO_VIEW_SETTLE_MS + 50);
  expect(end() + 19 + 120 - phone.offset).toBe(844 - 50);
});

it('takes no cursor for an edit, which shows its words in the field', async () => {
  await open('conversation', 'ios', 'en');
  await choose('message-1', 'edit');
  expect(field().value).toBe('Hello');
  expect(document.activeElement).not.toBe(field());
});

// "Respondien / do a Sam…": two lines at most cut the surname, and the limit
// also kept the shared Text from fitting a long word to its line.
it('sets no line limit on the strip, so the whole name shows', async () => {
  await open('channel', 'ios', 'es');
  await choose('post-chart');
  const strip = phone.labels.filter((label) => label.children === WORDS.es.strip);
  expect(strip.length).toBeGreaterThan(0);
  for (const label of strip) expect(label.numberOfLines).toBeUndefined();
});
