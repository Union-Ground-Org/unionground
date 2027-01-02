import { stubSessionWriter } from '../apps/mobile/src/testing/stubSessionWriter';
vi.mock('expo-router/build/react-navigation/core/NavigationContext', async () => ({ NavigationContext: (await import('react')).createContext(null) }));
vi.mock('react', async () => await import('react'));
import { chromium } from '@playwright/test';
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

// iPhone 16e, January 1, 2027, largest text, Spanish: in the chat between a
// member and a Steward the warning about a message without an answer (729 points
// high) filled the screen. Retry (740), Discard (847), the field (950) and Send
// (1158) stood below its 844 points, outside the part that scrolls. In a channel
// the warning stood between the field and Retry. jsdom has no layout, so each
// real page is drawn here with its own styles and measured in Chromium, whose
// flexbox lays a column out as React Native does.
// Every phone is measured with its keyboard away and open. `top` and `bottom`: its
// safe areas; a page's content starts 64 points under the first.
const PHONES = {
  'iPhone 16e': { width: 390, height: 844, top: 47, bottom: 34, keyboard: 336 },
  'iPhone 13 mini': { width: 375, height: 812, top: 50, bottom: 34, keyboard: 336 },
  'Pixel 10a': { width: 412, height: 923, top: 52, bottom: 24, keyboard: 340 },
  'iPhone SE': { width: 375, height: 667, top: 20, bottom: 0, keyboard: 260 },
};
const mock = vi.hoisted(() => ({ language: 'es', scale: 1, phone: { width: 390, height: 844, top: 47, bottom: 34, keyboard: 336 }, params: {}, client: null, thread: null, task: null, peer: null }));

vi.mock('react-native', async () => {
  const { forwardRef, useImperativeHandle } = await import('react');
  const flat = (style) => (Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean).map(flat)) : style ?? {});
  const px = (value) => (typeof value === 'number' ? `${value}px` : value);
  const sides = (style, name) => {
    const all = style[name]; const x = style[`${name}Horizontal`] ?? all; const y = style[`${name}Vertical`] ?? all;
    return Object.fromEntries([['Top', y], ['Bottom', y], ['Left', x], ['Right', x]].flatMap(([side, value]) => {
      const own = style[`${name}${side}`] ?? value;
      return own === undefined ? [] : [[`${name}${side}`, px(own)]];
    }));
  };
  const COPIED = ['width', 'height', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight', 'gap', 'rowGap', 'columnGap', 'top', 'bottom', 'left', 'right'];
  const PLAIN = ['flexDirection', 'flexWrap', 'alignItems', 'alignSelf', 'justifyContent', 'flexGrow', 'flexShrink', 'position', 'display', 'overflow'];
  // React Native's defaults, then the page's own style.
  const box = (given) => {
    const style = flat(given);
    const css = { boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'stretch', flexShrink: 0, minWidth: 0, minHeight: 0, position: 'relative', ...sides(style, 'padding'), ...sides(style, 'margin') };
    for (const name of COPIED) if (style[name] !== undefined) css[name] = px(style[name]);
    for (const name of PLAIN) if (style[name] !== undefined) css[name] = style[name];
    if (style.flex) Object.assign(css, { flexGrow: style.flex, flexShrink: 1, flexBasis: '0%' });
    if (style.borderWidth) css.border = `${style.borderWidth}px solid`;
    return css;
  };
  const words = (given) => {
    const style = flat(given); const size = style.fontSize ?? 14;
    return { ...box(style), display: 'block', fontFamily: 'sans-serif', fontSize: `${size * mock.scale}px`, lineHeight: `${(style.lineHeight ?? size * 1.2) * mock.scale}px`, textAlign: style.textAlign, whiteSpace: 'pre-wrap', overflowWrap: 'break-word' };
  };
  const named = (props) => ({ 'aria-label': props.accessibilityLabel, 'data-testid': props.testID });
  const shown = (children, state) => (typeof children === 'function' ? children(state) : children);
  const View = forwardRef(function View({ children, style, ...props }, ref) {
    useImperativeHandle(ref, () => ({ measureInWindow: (tell) => tell(0, 0, 0, 0) }));
    return <div {...named(props)} style={box(style)}>{children}</div>;
  });
  const ScrollView = forwardRef(function ScrollView({ children, style, contentContainerStyle }, ref) {
    useImperativeHandle(ref, () => ({ scrollTo() {}, scrollToEnd() {}, getNativeScrollRef: () => null }));
    return <div data-scroll="" style={{ ...box([{ flexGrow: 1, flexShrink: 1 }, style]), overflow: 'auto' }}><div style={box(contentContainerStyle)}>{children}</div></div>;
  });
  return {
    Platform: { OS: 'ios', select: (all) => all.ios ?? all.default }, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
    Alert: { alert() {} }, Keyboard: { addListener: () => ({ remove() {} }), isVisible: () => false, metrics: () => undefined, dismiss() {} },
    Dimensions: { get: () => ({ width: mock.phone.width, height: mock.phone.height, scale: 3, fontScale: mock.scale }), addEventListener: () => ({ remove() {} }) }, PixelRatio: { getFontScale: () => mock.scale, get: () => 3, roundToNearestPixel: (n) => n },
    AccessibilityInfo: { announceForAccessibility() {}, announceForAccessibilityWithOptions() {}, sendAccessibilityEvent() {}, addEventListener: () => ({ remove() {} }), isScreenReaderEnabled: async () => false, isReduceMotionEnabled: async () => false },
    StyleSheet: { create: (styles) => styles, flatten: flat, hairlineWidth: 1, absoluteFill: {}, absoluteFillObject: {} },
    Animated: { Value: class {}, View }, findNodeHandle: () => null,
    useWindowDimensions: () => ({ width: mock.phone.width, height: mock.phone.height, scale: 3, fontScale: mock.scale }),
    View, ScrollView, KeyboardAvoidingView: View, Modal: () => null,
    Text: ({ children, style, ...props }) => <div {...named(props)} role={props.accessibilityRole === 'alert' ? 'alert' : undefined} style={words(style)}>{children}</div>,
    TextInput: ({ value, onChangeText, style, editable, ...props }) => <textarea {...named(props)} data-field="" disabled={editable === false} value={value} style={words([{ minHeight: 20 }, style])} onChange={(event) => onChangeText(event.target.value)} />,
    Pressable: ({ children, style, onPress, disabled, ...props }) => <div role="button" {...named(props)} aria-disabled={disabled ? 'true' : undefined} style={box(typeof style === 'function' ? style({ pressed: false }) : style)} onClick={() => { if (!disabled) onPress?.({ nativeEvent: {} }); }}>{shown(children, { pressed: false })}</div>,
  };
});
vi.mock('../apps/mobile/src/components/Text', async () => { const { Text, TextInput } = await import('react-native'); return { Text, TextInput }; });
// The shared controls with the sizes of ui.tsx; the page around them is the real one.
vi.mock('../apps/mobile/src/components/ui', async () => {
  const { Pressable, ScrollView, Text, View } = await import('react-native');
  const Body = ({ children, style }) => <Text style={[{ fontSize: 16, lineHeight: 23 }, style]}>{children}</Text>;
  return {
    useOutcomeAnnouncement: () => undefined, Avatar: () => null, Body, Heading: () => null, Card: ({ children }) => <View style={{ padding: 16, gap: 8 }}>{children}</View>,
    StateMessage: ({ title }) => <Body>{title}</Body>,
    Notice: ({ children }) => <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderWidth: 1, padding: 12 }}><View style={{ width: 18, height: 18 }} /><Body style={{ flex: 1 }}>{children}</Body></View>,
    Button: ({ label, onPress }) => <Pressable accessibilityLabel={label} onPress={onPress} style={{ minHeight: 48, alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: 24, paddingVertical: 12, justifyContent: 'center' }}><Text style={{ fontSize: 16, lineHeight: 20 }}>{label}</Text></Pressable>,
    Screen: ({ children }) => <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: mock.phone.top + 64, paddingBottom: mock.phone.bottom + 16, gap: 16 }}>{children}</ScrollView>,
  };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, Redirect: () => null, useLocalSearchParams: () => mock.params, useRouter: () => ({ push() {}, replace() {}, canGoBack: () => true }) }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: mock.phone.top, bottom: mock.phone.bottom, left: 0, right: 0 }) }));
vi.mock('react-native-svg', () => ({ default: () => null, Path: () => null, Circle: () => null, Rect: () => null, Line: () => null, Polygon: () => null }));
vi.mock('../apps/mobile/src/theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../apps/mobile/src/theme/buttonSystem', async (original) => ({ ...await original(), SystemBButtons: ({ children }) => children }));
vi.mock('../apps/mobile/src/components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }) => children, usePinnedHeaderChrome: () => null, useScreenNameAlreadySpoken: () => ({ duplicate: false, hiddenProps: {} }) }));
vi.mock('../apps/mobile/src/components/TopChrome', () => ({ TopRamp: () => null }));
vi.mock('../apps/mobile/src/components/WorkflowActions', () => ({ WorkflowActions: () => null, WorkflowMessageActions: ({ children }) => (typeof children === 'function' ? children(null, { openMenu() {} }) : children) }));
vi.mock('../apps/mobile/src/components/MessageReactions', () => ({ AddReactionChip: () => null, MessageReactionButton: () => null, MessageReactionPicker: () => null, ReactionCornerMark: () => null, reactionMarkLabel: () => '' }));
vi.mock('../apps/mobile/src/components/NativeMessageActions', () => ({ NativeMessageActions: ({ children }) => children }));
vi.mock('../apps/mobile/src/components/MessageReplies', () => ({ MessageReplies: () => null, ParentMessageControl: () => null, ReplyCountControl: () => null, parentMessageLabel: () => '', replyCountLabel: () => '', useMessageReplyCounts: () => ({}) }));
vi.mock('../apps/mobile/src/components/ChannelPollCard', () => ({ ChannelPollCard: () => null, ClosedChannelPoll: () => null }));
vi.mock('../apps/mobile/src/components/ChannelPostModerationSheet', () => ({ RemoveOwnPostSheet: () => null, RemoveChannelPostSheet: () => null, ReportChannelPostSheet: () => null, RemovedChannelPostView: () => null, RemovedTopicTitleNote: () => null }));
vi.mock('../apps/mobile/src/components/ChannelControls', () => ({ CHANNEL_BODY_LINE_HEIGHT: 22, ChannelHighlightedBody: ({ body }) => <p>{body}</p>, ChannelSettingsPanel: () => null, MentionPickerPanel: () => null, channelHasAnyControl: () => false }));
vi.mock('../apps/mobile/src/data/channelControls', async () => { const shared = await import('../apps/mobile/src/lib/channelControlsShared'); return { channelControlsApi: {}, useChannelControls: () => ({ controls: shared.UNAVAILABLE_CHANNEL_CONTROLS, status: 'ready', live: true, applySetting() {} }) }; });
vi.mock('../apps/mobile/src/features/SavedPulseCharts', () => ({ LiveChartMessage: () => null }));
vi.mock('../apps/mobile/src/features/NativeStepUpPrompt', () => ({ NativeStepUpPrompt: () => null }));
vi.mock('../apps/mobile/src/features/ProfilePhoto', () => ({ ProfilePhoto: () => null }));
vi.mock('../apps/mobile/src/features/conversationItems/LazyConversationItemSheets', () => ({ LazyConversationFormReader: () => null, LazyConversationItemPicker: () => null }));
vi.mock('../apps/mobile/src/features/guideLayers/staffGuidesData', () => ({ finishStaffGuide() {}, liveStaffGuideHat: () => null }));
vi.mock('../apps/mobile/src/lib/messageMarks', () => ({ useMessageMarks: () => ({ saved: new Set(), reminded: new Set() }) }));
vi.mock('../apps/mobile/src/lib/announce', () => ({ announceForAccessibility() {}, useAccessibilityAnnouncementQueue: () => () => undefined }));
vi.mock('../apps/mobile/src/lib/useAlertAnnouncement', () => ({ useAlertAnnouncement: () => undefined }));
vi.mock('../apps/mobile/src/lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../apps/mobile/src/lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York' }) }));
vi.mock('../apps/mobile/src/lib/connectedWorkflows', () => ({ connectedStaffAccess: () => false, connectedWorkflowApi: () => ({ context: async () => ({ available: true }) }) }));
vi.mock('../apps/mobile/src/lib/taskConversationLoad', async (original) => ({ ...await original(), loadTaskConversation: async () => mock.task }));
vi.mock('../apps/mobile/src/services/haptics', () => ({ haptics: { select() {}, success() {}, impact() {}, light() {}, selection() {}, warning() {} } }));
vi.mock('../apps/mobile/src/services/stewardDirectInbox', () => ({ nativeDirectAudience: () => 'member' }));
vi.mock('../apps/mobile/src/services/peerConversations', () => ({ loadMyPeerConversations: async () => [mock.peer], sendMyPeerMessage: async () => { throw new TypeError('Network request failed'); }, markMyPeerConversationRead: async () => undefined, peerConversationsChanged() {}, setMyPeerConversationBlock: async () => 'open', subscribePeerConversations: () => () => undefined }));
// The list a phone keeps needs its secure storage, which root CI does not install.
vi.mock('../apps/mobile/src/services/blockedPeopleStore', () => ({
  onBlockedPeopleUnion: () => () => undefined, readBlockedPeople: async () => null, keepBlockedPeople: async () => undefined, changeBlockedPerson: async () => undefined,
}));
vi.mock('../apps/mobile/src/services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => mock.client), createCapturedSessionRpcClient: () => mock.client, getSupabaseClient: () => mock.client,
  loadConversationThread: async () => mock.thread, loadEarlierConversationMessages: async () => ({ messages: [] }), markConversationRead: async () => undefined,
  sendMemberMessage: async () => { throw new TypeError('Network request failed'); }, sendStewardReply: async () => undefined,
}));
vi.mock('../apps/mobile/src/state/AppProvider', () => ({ useApp: () => mock.app }));

import { createChannelBackend } from '../apps/mobile/src/testing/channelBackendStandIn';
import { stubPlainRequire } from '../apps/mobile/src/testing/plainRequire';
import { liveChannelStore } from '../apps/mobile/src/data/liveChannels';
import { syncResumeDraftContext } from '../apps/mobile/src/lib/resumeDraftHolder';
import ConversationScreen from '../apps/mobile/app/conversation/[id]';
import ChannelScreen from '../apps/mobile/app/channel/[id]';
import PeerConversationRoute from '../apps/mobile/app/peer-conversation/[id]';
import TaskConversationRoute from '../apps/mobile/app/task-conversation/[id]';

configure({ asyncUtilTimeout: 5000 });
// A post's id is minted with a plain require, which vi.mock does not reach.
afterAll(stubPlainRequire({ 'expo-crypto': { randomUUID: () => globalThis.crypto.randomUUID() } }));
// The job that runs the phone's website tests in a merge group installs no browser. There
// is nothing to measure without one; Main's whole suite and the build machine have it.
const browser = await chromium.launch().catch((error) => {
  if (!/Executable doesn't exist/.test(error.message)) throw error;
  return null;
});
afterAll(async () => { await browser?.close(); });
afterEach(() => { cleanup(); syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null }); liveChannelStore.resetForSession(); });

const AT = '2026-11-14T15:00:00Z';
beforeEach(() => {
  const backend = createChannelBackend({
    chapter_spaces: [{ id: 'space-a', chapter_id: 'chapter-a', name: 'Abrigos', description: '', visibility: 'chapter', archived_at: null }],
    chapter_threads: [{ id: 'thread-a', space_id: 'space-a', title: 'Abrigos', status: 'open' }],
    chapter_thread_posts: [{ id: '9b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10', thread_id: 'thread-a', author_id: 'sam', body: 'La lista está sobre la mesa.', author_name: 'Sam Whitfield', author_initials: 'SW', created_at: AT }],
  }, 'ben');
  mock.client = { ...backend.client,
    from: (table) => { const query = backend.client.from(table); return table === 'chapter_thread_posts' ? Object.assign(query, { insert: () => ({ select: () => ({ single: async () => { throw new TypeError('Network request failed'); } }) }) }) : query; },
    rpc: async (name, ...args) => {
      if (name === 'send_chapter_task_message') throw new TypeError('Network request failed');
      if (name === 'get_chapter_space_posting_rules') return { data: { 'space-a': { mode: 'members', refusal: null, maySet: false } }, error: null };
      return backend.client.rpc(name, ...args);
    } };
  mock.thread = { conversation: { id: 'chat', title: 'Sam Whitfield', initials: 'SW', createdAt: AT, updatedAt: AT, unreadCount: 0, latestMessage: 'Hola' }, readerIsStaff: false,
    messages: [{ id: 'm1', conversationID: 'chat', senderKind: 'steward', senderName: 'Sam Whitfield', body: 'Hola, ¿cuándo puedes venir?', createdAt: AT, readAt: null, parentMessageID: null }] };
  mock.peer = { id: 'chat', peerName: 'Ben Okoro', peerInitials: 'BO', updatedAt: AT, state: 'open', blockable: false, unreadCount: 0, messages: [{ id: 'm1', body: 'Hola', createdAt: AT, sentByMe: false }] };
  mock.task = { messages: [{ id: 'm1', body: 'Hola', created_at: AT, sender_id: 'sam', recipient_id: 'ben' }], more: false, canReply: true, taskNumber: 7 };
  liveChannelStore.resetForSession();
});

const WORDS = { en: { text: 'I can be there at six', send: 'Send message', retry: 'Retry', discard: 'Discard' }, es: { text: 'Puedo estar a las seis', send: 'Enviar mensaje', retry: 'Reintentar', discard: 'Descartar' } };
const PAGES = { private: ConversationScreen, channel: ChannelScreen, 'two people': PeerConversationRoute, task: TaskConversationRoute };

/** The page as drawn after a send that got no answer. */
async function unanswered(chat, language, scale, phone, text = WORDS[language].text) {
  const words = { ...WORDS[language], text };
  Object.assign(mock, { language, scale, phone: PHONES[phone], params: { id: chat === 'channel' ? 'thread-a' : 'chat' },
    app: { mode: 'authenticated', session: { user: { id: 'ben' } }, organizationID: 'org-a', authorizedRoles: [], memberLanguage: language, refresh: async () => undefined, captureAccountSessionGuard: () => () => true, dashboard: { member: { id: 'ben', chapterID: 'chapter-a', language, firstName: 'Ben', initials: 'BO' } } } });
  syncResumeDraftContext(mock.app);
  const Page = PAGES[chat];
  const { container } = render(<Page />);
  await waitFor(() => expect(container.querySelector('[data-field]')).not.toBeNull());
  fireEvent.change(container.querySelector('[data-field]'), { target: { value: words.text } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: words.send })); });
  await waitFor(() => expect(screen.getByRole('button', { name: words.retry })).toBeTruthy());
  // A field grows with its text; a textarea does not.
  for (const field of container.querySelectorAll('[data-field]')) {
    const grown = document.createElement('div');
    grown.setAttribute('style', field.getAttribute('style')); grown.style.overflow = 'hidden'; grown.dataset.field = ''; grown.textContent = field.value;
    field.replaceWith(grown);
  }
  // jsdom writes the two least sizes as one property that Chromium does not know.
  return container.innerHTML.replace(/min-size: ([^ ;]+)(?: ([^;]+))?;/g, (_, width, least = width) => `min-width: ${width}; min-height: ${least};`);
}

/** Where things stand on the phone: as drawn, and with the part that scrolls at its end. */
async function measured(html, language, { width }, height) {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  try {
    await page.setContent(`<body style="margin:0"><div style="display:flex;flex-direction:column;width:${width}px;height:${height}px">${html}</div></body>`);
    return await page.evaluate(({ retry, discard, send }) => {
      const find = { retry: document.querySelector(`[aria-label="${retry}"]`), discard: document.querySelector(`[aria-label="${discard}"]`), send: document.querySelector(`[aria-label="${send}"]`), field: document.querySelector('[data-field]') };
      const scroller = find.retry.closest('[data-scroll]');
      const fixed = scroller !== null && !scroller.contains(find.field);
      const places = () => Object.fromEntries(Object.entries(find).map(([name, node]) => { const { top, bottom } = node.getBoundingClientRect(); return [name, { top, bottom }]; }));
      const drawn = places();
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
      return { drawn, atEnd: places(), retryScrolls: scroller !== null, fixed, scrollerBottom: scroller?.getBoundingClientRect().bottom ?? null };
    }, WORDS[language]);
  } finally { await page.close(); }
}

const LARGEST = 3.12;
const cases = Object.keys(PHONES).flatMap((phone) => ['en', 'es'].flatMap((language) => [[phone, language, LARGEST], [phone, language, 1]]));

// The field of this chat stops growing at three lines, so a long message changes nothing.
const LONG = ' 0123456789'.repeat(20);
it.skipIf(!browser).each(cases.flatMap((given) => [[...given, 'away'], [...given, 'open'], [...given, 'open', LONG]]))(
  'private: the field and Send stay on the screen and Retry scrolls into it (%s, %s, text %s, keyboard %s)', async (name, language, scale, keyboard, more = '') => {
    const phone = PHONES[name];
    const height = phone.height - (keyboard === 'open' ? phone.keyboard : 0);
    const { drawn, atEnd, retryScrolls, fixed, scrollerBottom } = await measured(await unanswered('private', language, scale, name, `${WORDS[language].text}${more}`), language, phone, height);
    for (const place of [drawn.field, drawn.send]) { expect(place.top).toBeGreaterThanOrEqual(0); expect(place.bottom).toBeLessThanOrEqual(height); }
    expect(retryScrolls && fixed).toBe(true);
    // At the end of the messages both buttons stand right above the field.
    expect(atEnd.discard.bottom).toBeLessThanOrEqual(scrollerBottom);
    expect(scrollerBottom).toBeLessThanOrEqual(drawn.field.top);
    // Between the floating header and the field there is room for a whole button, but for an
    // iPhone SE at the largest text with its keyboard open and a field of three lines: 75 of 86.
    const room = scrollerBottom - phone.top - 64;
    const tight = name === 'iPhone SE' && scale === LARGEST && keyboard === 'open';
    for (const { top, bottom } of [drawn.retry, drawn.discard]) expect(room).toBeGreaterThanOrEqual(tight ? 70 : bottom - top);
  });

it.skipIf(!browser).each(['channel', 'two people', 'task'].flatMap((chat) => cases.map((given) => [chat, ...given])))(
  '%s: Retry, Discard, the field and Send fit on the screen together (%s, %s, text %s)', async (chat, name, language, scale) => {
    const phone = PHONES[name];
    const { drawn } = await measured(await unanswered(chat, language, scale, name), language, phone, phone.height);
    const room = phone.height - phone.top - 64 - phone.bottom - 16;
    for (const button of [drawn.retry, drawn.discard]) expect(button.bottom).toBeLessThanOrEqual(drawn.field.top);
    expect(Math.max(drawn.field.bottom, drawn.send.bottom) - Math.min(drawn.retry.top, drawn.discard.top)).toBeLessThanOrEqual(room);
    // With the keyboard open the field with Send still fits whole between the header and the keys.
    expect(Math.max(drawn.field.bottom, drawn.send.bottom) - drawn.field.top).toBeLessThanOrEqual(phone.height - phone.keyboard - phone.top - 64 - 12);
  });
