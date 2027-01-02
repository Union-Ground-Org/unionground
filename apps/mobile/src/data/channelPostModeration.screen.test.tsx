// @vitest-environment jsdom
// REQ-UNIONGROUND-PHONES-REMOVE-AND-REPORT-A-CHANNEL-POST-20261225 (#16430):
// End-to-end native screen proof on iPhone and Android, in English and Spanish,
// at normal and largest text, covering:
// - Report on any readable channel post (3 categories, optional note, audience
//   statement, staffReads true/false, already reported, refusal & retry)
// - Author taking back a post written as a member (asks once, optional topic title)
// - Author holding a post written in a staff role (menu explains why it stays)
// - Staff removing a post or topic title with written reason (or case choices)
// - Removed post keeping its place with sentence + date (+ reason for author/staff)
// - Live/realtime removal dropping words from an open channel & inbox preview
// - Channel posting rules (Staff only, Read only, archived) shown before typing
//   and preserving typed words on a refused post
// - Staff reported posts screen (/reported-posts) with Keep & Remove and no reporter

import { act, createElement as h, Fragment, Profiler, useEffect, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { AccessibilityInfo, Dimensions, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

const backend = vi.hoisted(() => ({
  client: null as unknown,
  rights: {} as Record<string, Record<string, unknown>>,
  rules: {} as Record<string, Record<string, unknown>>,
  reports: [] as Record<string, unknown>[],
  reportResponse: { reported: true, already: false, staffReads: true } as Record<string, unknown>,
  reportError: null as unknown,
  removeError: null as unknown,
  keepError: null as unknown,
  sendError: null as unknown,
  reminderError: null as unknown,
  readRules: null as null | (() => Promise<Record<string, Record<string, unknown>>>),
  rpcCalls: [] as { name: string; args: Record<string, unknown> }[],
  broadcastListeners: new Map<string, Set<(msg: { payload?: Record<string, unknown> }) => void>>(),
}));

type Replies = import('../components/MessageReplies').ChannelRepliesModeration;
const replies = vi.hoisted(() => ({ last: null as Replies | null, close: null as (() => void) | null, counts: {} as Record<string, number> }));
const spoken = vi.hoisted(() => [] as string[]);
const blockedPeople: string[] = [];
const appState = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  userId: 'member-a',
  roles: ['member'] as string[],
}));

vi.mock('react-native', async () => {
  const { reactNativeWithRevealBlocks, TextInputWithFieldRef } = await import('../testing/keyboardRevealStandIn');
  return { ...reactNativeWithRevealBlocks, TextInput: TextInputWithFieldRef };
});
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/ui', async () => ({
  ...(await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen,
  Avatar: ({ initials }: { initials: string }) => h('i', null, initials),
  // Whether a line stands in the box of a failure is what #16126 is about.
  Notice: ({ children, tone = 'bad', announce = true }: { children?: ReactNode; tone?: string; announce?: boolean }) => {
    useEffect(() => { if (announce) spoken.push(String(children)); }, [children, announce]);
    return h('p', { 'data-notice': tone }, children);
  },
  useOutcomeAnnouncement: (message: string | null) => { useEffect(() => { if (message) spoken.push(message); }, [message]); },
}));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ open, title, footer, children, testID, onClose }: { open: boolean; title: string; footer?: ReactNode; children?: ReactNode; testID?: string; onClose: () => void }) => (
    open ? h('section', { 'data-testid': testID, role: 'dialog', 'aria-label': title },
      h('h2', null, title),
      h('button', { type: 'button', 'aria-label': 'Close', onClick: onClose }, 'Close'),
      children,
      footer,
    ) : null
  ),
}));
vi.mock('../components/WorkflowActions', () => ({
  WorkflowMessageActions: ({
    messageID,
    children,
    accessibilityLabel,
    menuActions = [],
    menuNote = null,
    footer,
  }: {
    messageID: string;
    children?: ReactNode;
    accessibilityLabel?: string;
    menuActions?: readonly { id: string; label: string; destructive?: boolean; run: () => void }[];
    menuNote?: string | null;
    footer?: ReactNode;
  }) => h(
    'article',
    { 'data-post-id': messageID, 'aria-label': accessibilityLabel },
    children,
    h('div', { 'data-testid': `menu-${messageID}`, role: 'menu', 'aria-label': 'Message actions' },
      menuActions.map((action) => h('button', { key: action.id, type: 'button', role: 'menuitem', 'aria-label': action.label, onClick: action.run }, action.label)),
      menuNote ? h('p', { 'data-testid': `menu-note-${messageID}` }, menuNote) : null,
    ),
    footer,
  ),
}));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'thread-1' }),
  Redirect: () => null,
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => backend.client),
  getSupabaseClient: () => backend.client,
}));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    mode: 'authenticated',
    session: { user: { id: appState.userId } },
    organizationID: 'org-1',
    previewHat: null,
    authorizedRoles: appState.roles,
    chapterRoles: appState.roles,
    organizationRoles: [],
    sampleHat: null,
    chosenStaffRole: null,
    sharedDemoVisit: null,
    sessionRestricted: false,
    sessionRestrictionPending: false,
    memberLanguage: appState.language,
    dashboard: {
      member: {
        id: appState.userId,
        chapterID: 'chapter-1',
        firstName: 'Jordan',
        name: 'Jordan Rivera',
        initials: 'JR',
        language: appState.language,
      },
    },
    chapterMemberships: [{ chapterID: 'chapter-1', organizationID: 'org-1', selected: true }],
  }),
}));
vi.mock('./channelControls', async () => {
  const actual = (await vi.importActual('./channelControls')) as typeof import('./channelControls');
  const shared = (await vi.importActual('../lib/channelControlsShared')) as typeof import('../lib/channelControlsShared');
  return {
    ...actual,
    useChannelControls: () => ({
      controls: shared.UNAVAILABLE_CHANNEL_CONTROLS,
      live: true,
      status: 'ready',
      applySetting: () => undefined,
      reload: async () => undefined,
    }),
  };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), error: vi.fn(), impact: vi.fn(), warning: vi.fn() } }));
vi.mock('../components/PinnedHeader', () => ({
  PinnedHeaderScreen: ({ children, screenName, title }: { children?: ReactNode; screenName?: string; title?: string }) =>
    h(Fragment, null, title || screenName ? h('header', null, title ?? screenName) : null, children),
  useScreenNameAlreadySpoken: () => ({ duplicate: false }),
}));
vi.mock('../components/MessageReactions', () => ({ AddReactionChip: () => null, MessageReactionButton: () => null, MessageReactionPicker: () => null }));
vi.mock('../components/ChannelPollCard', () => ({ ChannelPollCard: () => null, ClosedChannelPoll: () => null }));
vi.mock('../components/MessageReplies', () => ({
  MessageReplies: ({ channelModeration, onClose }: { channelModeration?: Replies; onClose: () => void }) => {
    replies.last = channelModeration ?? null; replies.close = onClose;
    const seen = channelModeration?.onIdsLoaded;
    useEffect(() => { seen?.(['post-2', 'reply-1']); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return h('div', { 'data-testid': 'replies' }, channelModeration?.notice?.postId, channelModeration?.notice?.line);
  },
  ParentMessageControl: ({ author }: { author?: string }) => h('u', null, `Replying to ${author ?? ''}`),
  ReplyCountControl: ({ count, onPress }: { count: number; onPress?: () => void }) => h('button', { type: 'button', 'aria-label': `${count} replies`, onClick: onPress }),
  useMessageReplyCounts: () => replies.counts,
}));
vi.mock('../features/SavedPulseCharts', () => ({ LiveChartMessage: () => null }));
vi.mock('../../../../src/features/learningPeriod/undoneSignal.js', () => ({ announceLearningUndone: vi.fn(), useLearningUndone: () => undefined }));

import { createChannelBackend } from '../testing/channelBackendStandIn';
import { stubPlainRequire } from '../testing/plainRequire';
import { buildMessageInbox } from '../lib/messageInbox';
import { forgetBlockedPeople } from '../services/blockedPeopleStore';
import { liveChannelStore } from './liveChannels';
import ChannelScreen from '../../app/channel/[id]';
import ReportedPostsRoute from '../../app/reported-posts';

// A post's id is minted with a plain require of expo-crypto, which vi.mock does
// not reach.
afterAll(stubPlainRequire({ 'expo-crypto': { randomUUID: () => globalThis.crypto.randomUUID() } }));

const SENSITIVE = 'Jordan lives at 14 Elm Street';
const GONE_AT = '2026-12-25T15:00:00.000Z';
const NONE = { removeOwn: false, removeAsStaff: false, report: false, reportedByMe: false, caseThread: false, firstPost: false, removal: null };

let stand: ReturnType<typeof createChannelBackend>;
let screen: Rendered | null = null;

const until = (check: () => void) => vi.waitFor(async () => {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  check();
}, { timeout: 3000, interval: 1 });

const html = () => screen!.container.innerHTML;

async function typeInto(element: HTMLElement, value: string) {
  await act(async () => {
    const proto = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function setupBackend({
  posts,
  thread = {},
}: {
  posts: Record<string, unknown>[];
  thread?: Record<string, unknown>;
}) {
  stand = createChannelBackend({
    chapter_spaces: [{ id: 'space-1', chapter_id: 'chapter-1', name: 'General', name_es: 'General', description: 'Campaign channel', visibility: 'chapter', archived_at: null }],
    chapter_threads: [{
      id: 'thread-1',
      space_id: 'space-1',
      chapter_id: 'chapter-1',
      title: 'Shift safety',
      title_removed_at: null,
      status: 'open',
      kind: 'topic',
      case_id: null,
      created_by: 'member-a',
      created_at: '2026-12-25T11:00:00.000Z',
      pinned_at: null,
      ...thread,
    }],
    chapter_thread_posts: posts,
  }, appState.userId);

  type BroadcastChannel = {
    on: (type: string, filter: { event?: string }, cb: (msg: { payload?: Record<string, unknown> }) => void) => BroadcastChannel;
    subscribe: (cb?: (status: string) => void) => BroadcastChannel;
  };
  const channels = new Map<string, BroadcastChannel>();
  const makeChannel = (topic: string): BroadcastChannel => {
    const existing = channels.get(topic);
    if (existing) return existing;
    const ch: BroadcastChannel = {
      on: (type, filter, cb) => {
        if (type === 'broadcast' && filter?.event) {
          const key = `${topic}:${filter.event}`;
          let set = backend.broadcastListeners.get(key);
          if (!set) { set = new Set(); backend.broadcastListeners.set(key, set); }
          set.add(cb);
        }
        return ch;
      },
      subscribe: (cb) => { cb?.('SUBSCRIBED'); return ch; },
    };
    channels.set(topic, ch);
    return ch;
  };

  backend.client = {
    ...stand.client,
    from: (table: string) => {
      const query = stand.client.from(table);
      if (table === 'chapter_thread_posts' && backend.sendError) {
        const originalInsert = query.insert;
        return Object.assign(query, {
          insert: (...args: unknown[]) => {
            originalInsert(...(args as [Record<string, unknown>]));
            return {
              select: () => ({
                single: async () => ({ data: null, error: backend.sendError }),
              }),
            };
          },
        });
      }
      return query;
    },
    channel: (name: string) => makeChannel(name),
    removeChannel: async () => undefined,
    realtime: { setAuth: async () => undefined },
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      backend.rpcCalls.push({ name, args });
      if (name === 'get_my_channel_blocks') return { data: { ...(blockedPeople.length ? { chapterId: 'chapter-1' } : {}), people: blockedPeople, official: [] }, error: null };
      if (name === 'get_chapter_post_rights') {
        const ids = (args.p_post_ids as string[]) ?? [];
        return { data: Object.fromEntries(ids.filter((id) => backend.rights[id]).map((id) => [id, { ...NONE, ...backend.rights[id] }])), error: null };
      }
      if (name === 'get_chapter_space_posting_rules') {
        return { data: backend.readRules ? await backend.readRules() : backend.rules, error: null };
      }
      if (name === 'create_channel_here_reminder') {
        if (backend.reminderError) throw backend.reminderError;
        return { data: { id: 'reminder-1', remindAt: args.p_remind_at }, error: null };
      }
      if (name === 'report_chapter_post') {
        if (backend.reportError) {
          const err = backend.reportError;
          backend.reportError = null;
          if (err instanceof Error) throw err;
          return { data: null, error: err };
        }
        return { data: backend.reportResponse, error: null };
      }
      if (name === 'remove_chapter_post') {
        if (backend.removeError) {
          const err = backend.removeError;
          backend.removeError = null;
          if (err instanceof Error) throw err;
          return { data: null, error: err };
        }
        const postId = String(args.p_post_id);
        const withTitle = Boolean(args.p_with_title);
        const target = stand.rows.chapter_thread_posts?.find((row) => row.id === postId);
        if (target) {
          target.body = 'This post was removed.';
          target.body_es = 'Esta publicación fue eliminada.';
          target.removed_at = GONE_AT;
        }
        const threadRow = stand.rows.chapter_threads?.find((row) => row.id === 'thread-1');
        if (withTitle && threadRow) {
          threadRow.title = 'Topic removed / Tema eliminado';
          threadRow.title_removed_at = GONE_AT;
        }
        return {
          data: {
            removed: true,
            postId,
            threadId: 'thread-1',
            body: 'This post was removed.',
            bodyEs: 'Esta publicación fue eliminada.',
            removedAt: GONE_AT,
            title: withTitle ? 'Topic removed / Tema eliminado' : 'Shift safety',
            titleRemovedAt: withTitle ? GONE_AT : null,
          },
          error: null,
        };
      }
      if (name === 'remove_chapter_thread_title') {
        if (backend.removeError) {
          const err = backend.removeError;
          backend.removeError = null;
          if (err instanceof Error) throw err;
          return { data: null, error: err };
        }
        const threadRow = stand.rows.chapter_threads?.find((row) => row.id === 'thread-1');
        if (threadRow) {
          threadRow.title = 'Topic removed / Tema eliminado';
          threadRow.title_removed_at = GONE_AT;
        }
        return {
          data: { removed: true, threadId: 'thread-1', title: 'Topic removed / Tema eliminado', titleRemovedAt: GONE_AT },
          error: null,
        };
      }
      if (name === 'list_chapter_post_reports') {
        if (backend.keepError === 'load-fail') return { data: null, error: { code: '57014', message: 'timeout' } };
        return { data: backend.reports, error: null };
      }
      if (name === 'keep_reported_chapter_post') {
        if (backend.keepError) {
          const err = backend.keepError;
          backend.keepError = null;
          return { data: null, error: err };
        }
        return { data: { kept: true, postId: args.p_post_id, reports: 1 }, error: null };
      }
      return { data: null, error: null };
    },
  };
}

const BLOCKED = '00000000-0000-4000-8000-000000000001';
const postRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  thread_id: 'thread-1',
  author_id: 'member-b',
  author_name: 'Sam Patel',
  author_initials: 'SP',
  author_role: null,
  body: `${SENSITIVE} (${id})`,
  body_es: null,
  parent_post_id: null,
  deleted_at: null,
  removed_at: null,
  mentioned_user_ids: [],
  created_at: '2026-12-25T12:00:00.000Z',
  ...extra,
});

const defaultDimensions = Dimensions.get;
let activeFontScale = 1;
Dimensions.get = () => ({ ...defaultDimensions(), fontScale: activeFontScale });

beforeEach(() => {
  replies.last = null; replies.counts = {}; spoken.length = 0; blockedPeople.length = 0; forgetBlockedPeople('member-a');
  backend.rights = {};
  backend.rules = { 'space-1': { mode: 'members', refusal: null, maySet: false, removedTitles: {} } };
  backend.reports = [];
  backend.reportResponse = { reported: true, already: false, staffReads: true };
  backend.reportError = null;
  backend.removeError = null;
  backend.keepError = null;
  backend.sendError = null;
  backend.reminderError = null;
  backend.readRules = null;
  backend.rpcCalls.length = 0;
  backend.broadcastListeners.clear();
  appState.language = 'en';
  appState.userId = 'member-a';
  appState.roles = ['member'];
  activeFontScale = 1;
});

afterEach(async () => {
  await screen?.unmount();
  screen = null;
  liveChannelStore.release();
  setPlatform('ios');
  activeFontScale = 1;
});

describe.each<'ios' | 'android'>(['ios', 'android'])('channel post remove and report on %s (#16430)', (os) => {
  beforeEach(() => { setPlatform(os); });

  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Report', 'Private information', 'Send report', 'Report sent. Your campaign\'s staff will look at it, and you will be told.'],
    ['es', 'Denunciar', 'Información privada', 'Enviar denuncia', 'Denuncia enviada. El personal de tu campaña la revisará y te avisaremos.'],
  ])('lets any reader report a post with category + note, preserves note on lost connection, and offers Try again (%s)', async (lang, reportLabel, categoryLabel, sendLabel, sentNotice) => {
    appState.language = lang;
    backend.rights = { 'post-1': { report: true, caseThread: false } };
    setupBackend({ posts: [postRow('post-1')] });

    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.querySelector(`[aria-label="${reportLabel}"]`)).toBeTruthy());

    await press(getExposed(screen.container, reportLabel));
    expect(screen.container.querySelector('[data-testid="report-channel-post-sheet"]')).toBeTruthy();
    // Pre-trip character limit is visible before typing.
    expect(html()).toContain('1,000');

    await press(getExposed(screen.container, categoryLabel));
    const noteInput = screen.container.querySelector('[data-testid="channel-report-note-input"]') as HTMLElement;
    await typeInto(noteInput, 'Shared a home address');

    // First attempt loses connection: stays open, keeps note, offers Try again.
    backend.reportError = new TypeError('Network request failed');
    await press(getExposed(screen.container, sendLabel));
    await until(() => expect(html()).toContain(lang === 'es' ? 'Se perdió la conexión' : 'The connection dropped'));
    expect((screen.container.querySelector('[data-testid="channel-report-note-input"]') as HTMLInputElement).value).toBe('Shared a home address');

    // Retry succeeds and marks post reported.
    backend.rights = { 'post-1': { reportedByMe: true } };
    await press(getExposed(screen.container, lang === 'es' ? 'Reintentar' : 'Try again'));
    await until(() => expect(html()).toContain(sentNotice));
    expect(backend.rpcCalls.filter((call) => call.name === 'report_chapter_post').at(-1)?.args).toEqual({
      p_post_id: 'post-1',
      p_category: 'private_information',
      p_note: 'Shared a home address',
    });
    expect(html()).toContain(lang === 'es' ? 'Denunciaste esta publicación' : 'You reported this post');
  });

  // #16126: a channel opens at its newest post, so a line above all posts was never seen, and it stood in the box of a failure.
  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Report', 'Something else', 'Send report', 'Report sent.'],
    ['es', 'Denunciar', 'Otra cosa', 'Enviar denuncia', 'Denuncia enviada.'],
  ])('says beside the post, and as a success, that a report was sent (%s)', async (lang, report, category, send, sent) => {
    appState.language = lang;
    backend.rights = { 'post-1': {}, 'post-2': { report: true }, 'post-3': {} };
    setupBackend({ posts: [postRow('post-1'), postRow('post-2'), postRow('post-3')] });
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.querySelector(`[aria-label="${report}"]`)).toBeTruthy());
    await press(getExposed(screen.container, report));
    await press(getExposed(screen.container, category));
    await press(getExposed(screen.container, send));
    await until(() => expect(html()).toContain(sent));
    const lines = [...screen.container.querySelectorAll('[data-notice]')].filter((line) => line.textContent?.startsWith(sent));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.getAttribute('data-notice')).toBe('good');
    const at = (id: string) => screen!.container.querySelector(`[data-post-id="${id}"]`)!;
    expect(at('post-2').compareDocumentPosition(lines[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(at('post-3').compareDocumentPosition(lines[0]!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  // A blocked person's post is opened, reported and put away again: the receipt stays with its line.
  it('keeps the receipt in sight when the reported post of a blocked person is put away again', async () => {
    blockedPeople.push(BLOCKED);
    backend.rights = { 'post-1': {}, 'post-2': { report: true } };
    setupBackend({ posts: [postRow('post-1'), postRow('post-2', { author_id: BLOCKED })] });
    screen = await render(h(ChannelScreen));
    const line = (action: string) => `You blocked this person. ${action}`;
    await until(() => expect(screen!.container.querySelector(`[aria-label="${line('Show post')}"]`)).toBeTruthy());
    await press(getExposed(screen.container, line('Show post')));
    await press(getExposed(screen.container, 'Report'));
    await press(getExposed(screen.container, 'Something else'));
    await press(getExposed(screen.container, 'Send report'));
    const lines = () => [...screen!.container.querySelectorAll('[data-notice="good"]')].filter((node) => node.textContent?.startsWith('Report sent.'));
    await until(() => expect(lines()).toHaveLength(1));
    await press(getExposed(screen.container, line('Hide post')));
    expect(html()).not.toContain(`${SENSITIVE} (post-2)`);
    expect(lines()).toHaveLength(1);
    expect(spoken.filter((text) => text.startsWith('Report sent.'))).toHaveLength(1);
  });

  it('says it at the reply when a reply was reported', async () => {
    replies.counts = { 'post-2': 1 };
    backend.rights = { 'post-2': {}, 'reply-1': { report: true } };
    setupBackend({ posts: [postRow('post-1'), postRow('post-2')] });
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.querySelector('[aria-label="1 replies"]')).toBeTruthy());
    await press(getExposed(screen.container, '1 replies'));
    await until(() => expect(replies.last).not.toBeNull());
    await act(async () => { replies.last!.onAction({ kind: 'report', postId: 'reply-1', rights: { ...NONE, report: true } }); });
    await press(getExposed(screen.container, 'Something else'));
    await press(getExposed(screen.container, 'Send report'));
    await until(() => expect(screen!.container.querySelector('[data-testid="replies"]')?.textContent).toContain('reply-1Report sent.'));
    expect(screen.container.querySelectorAll('[data-notice="good"]')).toHaveLength(1);
  });

  // The replies can go (a refused read, a closed thread) before or after the answer to the report.
  it.each([
    ['after', 'refused'], ['before', 'refused'], ['after', 'closed'],
  ])('shows and speaks the receipt once when the replies go %s the answer (%s)', async (when, how) => {
    replies.counts = { 'post-2': 1 };
    backend.rights = { 'post-2': {}, 'reply-1': { report: true } };
    setupBackend({ posts: [postRow('post-1'), postRow('post-2')] });
    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.querySelector('[aria-label="1 replies"]')).toBeTruthy());
    await press(getExposed(screen.container, '1 replies'));
    await until(() => expect(replies.last).not.toBeNull());
    // What MessageReplies hands up when a read is refused, or "All messages".
    const go = () => act(async () => { if (how === 'closed') replies.close!(); else replies.last!.onIdsLoaded!([]); });
    await act(async () => { replies.last!.onAction({ kind: 'report', postId: 'reply-1', rights: { ...NONE, report: true } }); });
    await press(getExposed(screen.container, 'Something else'));
    if (when === 'before') await go();
    await press(getExposed(screen.container, 'Send report'));
    const lines = () => [...screen!.container.querySelectorAll('[data-notice]')].filter((line) => line.textContent?.startsWith('Report sent.'));
    await until(() => expect(lines()).toHaveLength(1));
    if (when === 'after') await go();
    expect(lines()).toHaveLength(1);
    expect(lines()[0]!.closest('[data-testid="replies"]')).toBeNull();
    expect(spoken.filter((line) => line.startsWith('Report sent.'))).toHaveLength(1);
  });

  it('tells the reporter when nobody on staff can read the report yet', async () => {
    backend.rights = { 'post-1': { report: true, caseThread: true } };
    backend.reportResponse = { reported: true, already: false, staffReads: false };
    setupBackend({ posts: [postRow('post-1')] });

    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.querySelector('[aria-label="Report"]')).toBeTruthy());
    await press(getExposed(screen.container, 'Report'));
    expect(html()).toContain('Only staff who are in this channel or may read the issue read this post.');
    await press(getExposed(screen.container, 'Something else'));
    await press(getExposed(screen.container, 'Send report'));
    await until(() => expect(html()).toContain('Nobody on the staff can read it yet.'));
  });

  it('asks once before an author takes back their own worker post, drops its words, and explains when a staff post stays', async () => {
    backend.rights = {
      'post-member': { removeOwn: true, firstPost: true },
      'post-staff': { removeOwn: false, caseThread: false },
    };
    setupBackend({
      posts: [
        postRow('post-member', { author_id: 'member-a', author_name: 'Jordan Rivera', body: 'My worker post words' }),
        postRow('post-staff', { author_id: 'member-a', author_name: 'Jordan Rivera', author_role: 'steward', body: 'My committee member record' }),
      ],
    });

    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.querySelector('[aria-label="Remove my post"]')).toBeTruthy());

    // Staff-written post has NO failing Remove my post choice; the hold menu explains why it stays.
    const staffMenu = screen.container.querySelector('[data-testid="menu-post-staff"]')!;
    expect(staffMenu.querySelector('[aria-label="Remove my post"]')).toBeNull();
    expect(staffMenu.textContent).toContain("You wrote this post in a staff role, so it stays as the union's record.");

    // Member-written post asks once and offers removing the topic title on firstPost + ownTitle.
    await press(getExposed(screen.container, 'Remove my post'));
    expect(html()).toContain('Remove your post? The words cannot be brought back.');
    expect(backend.rpcCalls.some((call) => call.name === 'remove_chapter_post')).toBe(false);

    await press(getExposed(screen.container, 'Also remove the title of this topic'));
    const ownDialog = screen.container.querySelector('[data-testid="remove-own-post-sheet"]') as HTMLElement;
    await press(getExposed(ownDialog, 'Remove my post'));
    await until(() => expect(html()).not.toContain('My worker post words'));
    expect(html()).toContain('This post was removed');
    expect(html()).toContain('Topic removed / Tema eliminado');
    expect(backend.rpcCalls.find((call) => call.name === 'remove_chapter_post')?.args).toEqual({
      p_post_id: 'post-member',
      p_reason_code: null,
      p_reason: null,
      p_with_title: true,
    });
  });

  it('lets campaign staff remove a post with a written reason, keeps the reason on refusal, and shows issue choices only in case conversations', async () => {
    appState.roles = ['steward'];
    backend.rights = {
      'post-normal': { removeAsStaff: true, caseThread: false, firstPost: false },
      'post-case': { removeAsStaff: true, caseThread: true, firstPost: false },
    };
    backend.rules = { 'space-1': { mode: 'members', refusal: null, maySet: true, removedTitles: {} } };
    setupBackend({
      thread: { created_by: 'member-b' },
      posts: [
        postRow('post-normal', { body: 'Normal channel words' }),
        postRow('post-case', { body: 'Issue channel private info' }),
      ],
    });

    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.querySelectorAll('[aria-label="Remove post"]').length).toBe(2));

    // 1. Regular channel removal: keeps written reason on 42501 refusal, then succeeds.
    await press(screen.container.querySelector('[data-testid="menu-post-normal"] [aria-label="Remove post"]') as HTMLElement);
    const staffDialog = screen.container.querySelector('[data-testid="remove-channel-post-sheet"]') as HTMLElement;
    const reasonInput = staffDialog.querySelector('[data-testid="channel-removal-reason-input"]') as HTMLElement;
    await typeInto(reasonInput, 'Gives away a private address');
    backend.removeError = { code: '42501', message: 'not permitted' };
    await press(getExposed(staffDialog, 'Remove post'));
    await until(() => expect(html()).toContain('You can no longer do this here.'));
    expect((staffDialog.querySelector('[data-testid="channel-removal-reason-input"]') as HTMLInputElement).value).toBe('Gives away a private address');

    backend.rights['post-normal'] = { removal: { as: 'staff', code: 'staff_removed', reason: 'Gives away a private address' } };
    await press(getExposed(staffDialog, 'Remove post'));
    await until(() => expect(html()).not.toContain('Normal channel words'));
    expect(html()).toContain('Reason: Gives away a private address');

    // 2. Case conversation: only the three private-information choices, no text box.
    await press(screen.container.querySelector('[data-testid="menu-post-case"] [aria-label="Remove post"]') as HTMLElement);
    const caseDialog = screen.container.querySelector('[data-testid="remove-channel-post-sheet"]') as HTMLElement;
    expect(caseDialog.querySelector('[data-testid="channel-removal-reason-input"]')).toBeNull();
    await press(getExposed(caseDialog, 'Health information'));
    await press(getExposed(caseDialog, 'Remove post'));
    await until(() => expect(html()).not.toContain('Issue channel private info'));
    expect(backend.rpcCalls.filter((call) => call.name === 'remove_chapter_post').at(-1)?.args).toEqual({
      p_post_id: 'post-case',
      p_reason_code: 'health_information',
      p_reason: null,
      p_with_title: false,
    });

    // 3. Staff can also remove the topic title from Channel actions.
    await press(getExposed(screen.container, 'Channel actions'));
    await press(getExposed(screen.container, 'Remove title'));
    const titleDialog = screen.container.querySelector('[data-testid="remove-channel-title-sheet"]') as HTMLElement;
    const titleReason = titleDialog.querySelector('[data-testid="channel-removal-reason-input"]') as HTMLElement;
    await typeInto(titleReason, 'Title had a private phone number');
    await press(getExposed(titleDialog, 'Remove title'));
    await until(() => expect(html()).toContain('The title was removed.'));
    expect(backend.rpcCalls.find((call) => call.name === 'remove_chapter_thread_title')?.args).toEqual({
      p_thread_id: 'thread-1',
      p_reason_code: 'staff_removed',
      p_reason: 'Title had a private phone number',
    });
  });

  it('keeps the written reason and the report note when the sheet is closed before it is sent', async () => {
    appState.roles = ['steward'];
    backend.rights = { 'post-normal': { removeAsStaff: true, report: true, caseThread: false, firstPost: false } };
    setupBackend({ thread: { created_by: 'member-b' }, posts: [postRow('post-normal', { body: 'Normal channel words' })] });

    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.querySelector('[aria-label="Remove post"]')).toBeTruthy());

    await press(screen.container.querySelector('[data-testid="menu-post-normal"] [aria-label="Remove post"]') as HTMLElement);
    const first = screen.container.querySelector('[data-testid="remove-channel-post-sheet"]') as HTMLElement;
    await typeInto(first.querySelector('[data-testid="channel-removal-reason-input"]') as HTMLElement, 'Gives away a private address');
    await press(getExposed(first, 'Close'));
    await until(() => expect(screen!.container.querySelector('[data-testid="remove-channel-post-sheet"]')).toBeNull());

    await press(screen.container.querySelector('[data-testid="menu-post-normal"] [aria-label="Remove post"]') as HTMLElement);
    const again = screen.container.querySelector('[data-testid="remove-channel-post-sheet"]') as HTMLElement;
    expect((again.querySelector('[data-testid="channel-removal-reason-input"]') as HTMLInputElement).value).toBe('Gives away a private address');
    await press(getExposed(again, 'Close'));

    await press(screen.container.querySelector('[data-testid="menu-post-normal"] [aria-label="Report"]') as HTMLElement);
    const report = screen.container.querySelector('[data-testid="report-channel-post-sheet"]') as HTMLElement;
    await press(getExposed(report, 'Insult or threat'));
    await typeInto(report.querySelector('[data-testid="channel-report-note-input"]') as HTMLElement, 'Named a coworker');
    await press(getExposed(report, 'Close'));
    await until(() => expect(screen!.container.querySelector('[data-testid="report-channel-post-sheet"]')).toBeNull());

    await press(screen.container.querySelector('[data-testid="menu-post-normal"] [aria-label="Report"]') as HTMLElement);
    const reportAgain = screen.container.querySelector('[data-testid="report-channel-post-sheet"]') as HTMLElement;
    expect((reportAgain.querySelector('[data-testid="channel-report-note-input"]') as HTMLInputElement).value).toBe('Named a coworker');
  });

  it('drops removed words live when channel_post_removed arrives on the campaign topic and updates inbox preview', async () => {
    backend.rights = { 'post-1': { report: true } };
    setupBackend({ posts: [postRow('post-1')] });

    screen = await render(h(ChannelScreen));
    await until(() => expect(html()).toContain(SENSITIVE));

    // Simulate another person removing the post on the server and broadcasting channel_post_removed.
    const row = stand.rows.chapter_thread_posts![0]!;
    row.body = 'This post was removed.';
    row.body_es = 'Esta publicación fue eliminada.';
    row.removed_at = GONE_AT;
    backend.rights = { 'post-1': { removal: { as: 'staff', code: 'staff_removed', reason: 'Private information' } } };

    await act(async () => {
      for (const listener of backend.broadcastListeners.get('chapter-tasks:chapter-1:channel_post_removed') ?? []) {
        listener({ payload: { threadId: 'thread-1' } });
      }
    });

    await until(() => expect(html()).not.toContain(SENSITIVE));
    expect(html()).toContain('This post was removed');
    expect(html()).toContain('Reason: Private information');
    expect(buildMessageInbox([], liveChannelStore.channels())[0]!.preview).toBe('This post was removed');
  });

  it('states the channel posting rule before typing and keeps typed words when a post is refused', async () => {
    // Part 1: Read only shown before typing, with no composer box.
    backend.rules = { 'space-1': { mode: 'read_only', refusal: 'channel-read-only', maySet: false } };
    setupBackend({ posts: [postRow('post-1')] });

    screen = await render(h(ChannelScreen));
    await until(() => expect(html()).toContain('This channel is read only. Nobody can post in it now.'));
    expect(screen.container.querySelector('input[aria-label^="Message"]')).toBeNull();
    await screen.unmount();
    screen = null;
    liveChannelStore.release();

    // Part 2: Rule flipped to Staff only while open -> refused send keeps typed words and names the rule.
    backend.rules = { 'space-1': { mode: 'members', refusal: null, maySet: false } };
    backend.sendError = { code: '42501', hint: 'channel-staff-only', message: 'this channel takes no post from you now' };
    setupBackend({ posts: [postRow('post-1')] });

    screen = await render(h(ChannelScreen));
    await until(() => expect(screen!.container.querySelector('input[aria-label="Message Shift safety"]')).toBeTruthy());
    const composer = screen.container.querySelector('input[aria-label="Message Shift safety"]') as HTMLInputElement;
    await typeInto(composer, 'Important shift update');
    await press(getExposed(screen.container, 'Send message'));
    await until(() => expect(html()).toContain("Only the campaign's staff can post in this channel."));
    expect((screen.container.querySelector('input[aria-label="Message Shift safety"]') as HTMLInputElement).value).toBe('Important shift update');
  });

  it.each(['Send', 'Return'])('requires fresh permission for /remind here via %s after a read-only post refusal', async (action) => {
    appState.roles = ['steward'];
    backend.sendError = { code: '42501', hint: 'channel-read-only', message: 'refused' };
    setupBackend({ posts: [postRow('post-1')] });
    screen = await render(h(ChannelScreen));
    const field = () => getExposed(screen!.container, 'Message Shift safety') as HTMLInputElement;
    const send = () => getExposed(screen!.container, 'Send message');
    const submit = async () => {
      if (action === 'Send') await press(send());
      else await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    };
    const reminders = () => backend.rpcCalls.filter(({ name }) => name === 'create_channel_here_reminder');
    const draft = '/remind here in 20m Review the agenda';
    await until(() => { field(); });
    await typeInto(field(), draft);
    await until(() => expect(send().getAttribute('aria-disabled')).toBeNull());

    // The server switched to read only. Hold the reread triggered by the rejected post.
    let finish!: (rules: typeof backend.rules) => void;
    const pending = new Promise<typeof backend.rules>((resolve) => { finish = resolve; });
    backend.readRules = vi.fn(async () => {
      const rules = await pending;
      if (action === 'Send') throw new Error('offline');
      return rules;
    });
    await typeInto(field(), 'Shift update');
    await press(send());
    await until(() => expect(html()).toContain('This channel is read only.'));
    expect(backend.readRules).toHaveBeenCalledOnce();
    expect(field().value).toBe('Shift update');
    await typeInto(field(), draft);
    expect.soft(send().getAttribute('aria-disabled')).toBe('true');
    await submit();
    expect.soft(reminders()).toHaveLength(0);
    expect.soft(field().value).toBe(draft);

    // A failed refresh or an omitted space (possible loss of access) must
    // not restore the old permission. Neither may a failed retry.
    await act(async () => { finish({}); });
    await submit();
    expect(reminders()).toHaveLength(0);
    expect(field().value).toBe(draft);
    backend.readRules = async () => { throw new Error('offline'); };
    await press(getExposed(screen.container, 'Try again'));
    await submit();
    expect(reminders()).toHaveLength(0);
    expect(field().value).toBe(draft);
    backend.readRules = null;
    backend.rules = { 'space-1': { mode: 'staff_only', refusal: null, maySet: true } };
    await press(getExposed(screen.container, 'Try again'));
    expect(send().getAttribute('aria-disabled')).toBeNull();
    expect(html()).not.toContain('Nobody can post in it now.');
    expect(reminders()).toHaveLength(0);
    await submit();
    expect(reminders()).toHaveLength(1);
    expect(field().value).toBe('');
  });

  const refreshRules = () => act(async () => {
    for (const listener of backend.broadcastListeners.get('chapter-tasks:chapter-1:channel_post_removed') ?? []) {
      listener({ payload: { threadId: 'thread-1' } });
    }
  });

  it('keeps the unconfirmed reminder warning and exact time through Return and permission retry', async () => {
    appState.roles = ['steward'];
    setupBackend({ posts: [postRow('post-1')] });
    screen = await render(h(ChannelScreen));
    const field = () => getExposed(screen!.container, 'Message Shift safety') as HTMLInputElement;
    await until(() => { field(); });
    const draft = '/remind here in 20m Review the agenda';
    const writes = () => backend.rpcCalls.filter(({ name }) => name === 'create_channel_here_reminder');
    const warning = 'Check Reminders before sending again.';
    backend.reminderError = new TypeError('response lost');
    await typeInto(field(), draft);
    await press(getExposed(screen.container, 'Send message'));
    expect(html()).toContain(warning);
    backend.readRules = async () => { throw new Error('offline'); };
    await refreshRules();
    await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect.soft(html()).toContain(warning);
    backend.readRules = null;
    backend.reminderError = null;
    await press(getExposed(screen.container, 'Try again'));
    expect(html()).toContain(warning);
    expect(field().value).toBe(draft);
    expect(writes()).toHaveLength(1);
    await press(getExposed(screen.container, 'Send message'));
    expect(writes()).toHaveLength(2);
    expect(writes()[1]!.args).toEqual(writes()[0]!.args);
  });

  it('keeps the warning about an unconfirmed reminder when permission is checked again during its retry', async () => {
    appState.roles = ['steward'];
    setupBackend({ posts: [postRow('post-1')] });
    screen = await render(h(ChannelScreen));
    const field = () => getExposed(screen!.container, 'Message Shift safety') as HTMLInputElement;
    await until(() => { field(); });
    const draft = '/remind here in 20m Review the agenda';
    const writes = () => backend.rpcCalls.filter(({ name }) => name === 'create_channel_here_reminder');
    const warning = 'Check Reminders before sending again.';
    backend.reminderError = new TypeError('response lost');
    await typeInto(field(), draft);
    await press(getExposed(screen.container, 'Send message'));
    expect(html()).toContain(warning);
    backend.reminderError = null;
    const gate = Promise.withResolvers<void>();
    const writer = stubSessionWriter(() => backend.client);
    const capture = vi.spyOn(await import('../services/supabase'), 'captureSessionWriter')
      .mockReturnValueOnce({ ...writer, client: async () => { await gate.promise; return writer.client(); } });
    try {
      await press(getExposed(screen.container, 'Send message'));
      backend.rules = structuredClone(backend.rules);
      await refreshRules();
      await act(async () => { gate.resolve(); });
      expect(html()).toContain(warning);
      expect(html()).not.toContain('No reminder was sent.');
      expect(field().value).toBe(draft);
      expect(writes()).toHaveLength(1);
      await press(getExposed(screen.container, 'Send message'));
      expect(writes()).toHaveLength(2);
      expect(writes()[1]!.args).toEqual(writes()[0]!.args);
    } finally {
      capture.mockRestore();
    }
  });

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'the session check fails', '', 'We could not confirm that the reminder was set. Check Reminders before sending again.'],
    ['es', 'the session check fails', '', 'No pudimos confirmar'],
    ['en', 'the channel refuses it', 'This channel is read only. Nobody can post in it now.', 'Check Reminders before sending again.'],
    ['en', 'the limit is reached', 'limit', 'Check Reminders before sending again.'],
  ])('keeps the warning about an unconfirmed reminder when its retry stops (%s): %s', async (lang, stop, reason, warning) => {
    appState.language = lang;
    appState.roles = ['steward'];
    setupBackend({ posts: [postRow('post-1')] });
    screen = await render(h(ChannelScreen));
    const field = () => getExposed(screen!.container, lang === 'en' ? 'Message Shift safety' : 'Mensaje para Shift safety') as HTMLInputElement;
    const send = () => getExposed(screen!.container, lang === 'en' ? 'Send message' : 'Enviar mensaje');
    const writes = () => backend.rpcCalls.filter(({ name }) => name === 'create_channel_here_reminder');
    await until(() => { field(); });
    const draft = '/remind here in 20m Review the agenda';
    backend.reminderError = new TypeError('response lost');
    await typeInto(field(), draft);
    await press(send());
    expect(screen.container.textContent).toContain(warning);
    backend.reminderError = stop === 'the channel refuses it' ? { code: '42501', hint: 'channel-read-only' } : stop === 'the limit is reached' ? { code: '54000' } : null;
    const writer = stubSessionWriter(() => backend.client);
    const capture = vi.spyOn(await import('../services/supabase'), 'captureSessionWriter');
    if (stop === 'the session check fails') capture.mockReturnValueOnce({ ...writer, client: async () => { throw new TypeError('Network request failed'); } });
    try {
      await press(send());
      const said = screen.container.textContent;
      expect(said).toContain(warning);
      expect(said).toContain(reason);
      expect(field().value).toBe(draft);
      expect(writes()).toHaveLength(reason ? 2 : 1);
    } finally {
      capture.mockRestore();
    }
  });

  it.each<['en' | 'es', string, string]>([
    ['en', 'first try', 'No reminder was sent.'], ['es', 'first try', 'No se envió el recordatorio.'],
    ['en', 'retry', 'Check Reminders before sending again.'], ['es', 'retry', 'No pudimos confirmar'],
  ])('says that a reminder was stopped also when its words were edited during the session check (%s, %s)', async (lang, attempt, said) => {
    appState.language = lang;
    appState.roles = ['steward'];
    setupBackend({ posts: [postRow('post-1')] });
    screen = await render(h(ChannelScreen));
    const field = () => getExposed(screen!.container, lang === 'en' ? 'Message Shift safety' : 'Mensaje para Shift safety') as HTMLInputElement;
    const send = () => getExposed(screen!.container, lang === 'en' ? 'Send message' : 'Enviar mensaje');
    const writes = () => backend.rpcCalls.filter(({ name }) => name === 'create_channel_here_reminder').length;
    await until(() => { field(); });
    await typeInto(field(), '/remind here in 20m Review the agenda');
    if (attempt === 'retry') {
      backend.reminderError = new TypeError('response lost');
      await press(send());
      backend.reminderError = null;
    }
    const before = writes();
    const gate = Promise.withResolvers<void>();
    const writer = stubSessionWriter(() => backend.client);
    const capture = vi.spyOn(await import('../services/supabase'), 'captureSessionWriter')
      .mockReturnValueOnce({ ...writer, client: async () => { await gate.promise; return writer.client(); } });
    try {
      await press(send());
      expect(html()).not.toContain(said);
      const edited = '/remind here in 20m Review the agenda today';
      await typeInto(field(), edited);
      backend.rules = structuredClone(backend.rules);
      await refreshRules();
      await act(async () => { gate.resolve(); });
      expect(html()).toContain(said);
      expect(field().value).toBe(edited);
      expect(writes()).toBe(before);
    } finally {
      capture.mockRestore();
    }
  });

  it('keeps the warning about an unconfirmed reminder when Try again takes a refusal away', async () => {
    appState.roles = ['steward'];
    setupBackend({ posts: [postRow('post-1')] });
    screen = await render(h(ChannelScreen));
    const field = () => getExposed(screen!.container, 'Message Shift safety') as HTMLInputElement;
    await until(() => { field(); });
    await typeInto(field(), '/remind here in 20m Review the agenda');
    backend.reminderError = new TypeError('response lost');
    await press(getExposed(screen.container, 'Send message'));
    backend.reminderError = { code: '42501', hint: 'channel-read-only' };
    backend.readRules = async () => { throw new Error('offline'); };
    await press(getExposed(screen.container, 'Send message'));
    expect(html()).toContain('Nobody can post in it now.');
    backend.readRules = null;
    await press(getExposed(screen.container, 'Try again'));
    expect(html()).not.toContain('Nobody can post in it now.');
    expect(html()).toContain('Check Reminders before sending again.');
  });

  it('explains a server reminder refusal and rechecks the rule in Spanish', async () => {
    appState.language = 'es';
    appState.roles = ['steward'];
    setupBackend({ posts: [postRow('post-1')] });
    screen = await render(h(ChannelScreen));
    const field = () => getExposed(screen!.container, 'Mensaje para Shift safety') as HTMLInputElement;
    await until(() => { field(); });
    const draft = '/remind here in 20m Revisar la agenda';
    await typeInto(field(), draft);
    backend.reminderError = { code: '42501', hint: 'channel-read-only' };
    backend.readRules = async () => { throw new Error('offline'); };
    await press(getExposed(screen.container, 'Enviar mensaje'));
    expect(html()).toContain('Este canal es de solo lectura.');
    expect(html()).toContain('No pudimos confirmar si puedes publicar');
    expect(getExposed(screen.container, 'Enviar mensaje').getAttribute('aria-disabled')).toBe('true');
    expect(field().value).toBe(draft);
  });

  it.each(['missing', 'renewed'])('rechecks permission after waiting for the session writer (%s)', async (answer) => {
    appState.roles = ['steward'];
    setupBackend({ posts: [postRow('post-1')] });
    screen = await render(h(ChannelScreen));
    const field = () => getExposed(screen!.container, 'Message Shift safety') as HTMLInputElement;
    await until(() => { field(); });
    const draft = '/remind here in 20m Review the agenda';
    await typeInto(field(), draft);
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const writer = stubSessionWriter(() => backend.client);
    const client = vi.fn(async () => { await waiting; return writer.client(); });
    const capture = vi.spyOn(await import('../services/supabase'), 'captureSessionWriter').mockReturnValueOnce({ ...writer, client });
    try {
      await press(getExposed(screen.container, 'Send message'));
      expect(client).toHaveBeenCalledOnce();
      backend.rules = answer === 'missing' ? {} : structuredClone(backend.rules);
      await refreshRules();
      expect(backend.rpcCalls.filter(({ name }) => name === 'get_chapter_space_posting_rules')).toHaveLength(2);
      await act(async () => { release(); });
      expect(backend.rpcCalls.some(({ name }) => name === 'create_channel_here_reminder')).toBe(false);
      expect(field().value).toBe(draft);
      if (answer === 'renewed') expect(html()).toContain('Your posting permission was checked again.');
    } finally {
      capture.mockRestore();
    }
  });

  // Channel lines left after #16532 and #15989 (December 30, 2026).
  const words = {
    en: { field: 'Message Shift safety', send: 'Send message', again: 'Try again', readOnly: 'This channel is read only. Nobody can post in it now.', unread: 'We could not confirm whether you can post in this channel. Try again.', checking: 'Checking whether you can post in this channel…', rechecked: 'Your posting permission was checked again.' },
    es: { field: 'Mensaje para Shift safety', send: 'Enviar mensaje', again: 'Reintentar', readOnly: 'Este canal es de solo lectura. Ahora nadie puede publicar en él.', unread: 'No pudimos confirmar si puedes publicar en este canal. Vuelve a intentarlo.', checking: 'Comprobando si puedes publicar en este canal…', rechecked: 'Se volvió a comprobar si puedes publicar.' },
  };
  const field = (lang: 'en' | 'es') => getExposed(screen!.container, words[lang].field) as HTMLInputElement;
  const times = (sentence: string) => screen!.container.textContent!.split(sentence).length - 1;
  const reminders = () => backend.rpcCalls.filter(({ name }) => name === 'create_channel_here_reminder').length;
  const pressReturn = (lang: 'en' | 'es') => act(async () => { field(lang).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  const readOnly = { 'space-1': { mode: 'read_only', refusal: 'channel-read-only', maySet: false } };
  // What stood on the screen after each commit, also one that the next replaces at once.
  let drawn: string[] = [];
  const page = () => h(Profiler, { id: 'channel', onRender: () => { if (screen) drawn.push(screen.container.textContent!); } }, h(ChannelScreen));
  async function openChannel(lang: 'en' | 'es') {
    appState.language = lang;
    appState.roles = ['steward'];
    setupBackend({ posts: [postRow('post-1')] });
    screen = await render(page());
    await until(() => { field(lang); });
  }

  // A Notice speaks when it is drawn anew; the spoken words themselves are
  // heard in channelNameAfterFirstPost.screen.test.tsx.
  it.each<'en' | 'es'>(['en', 'es'])('says once that a channel is read only, and draws it anew for a press (%s)', async (lang) => {
    await openChannel(lang);
    const sentence = () => Array.from(screen!.container.querySelectorAll('*')).filter((node) => node.children.length === 0 && node.textContent === words[lang].readOnly);
    const answer = Promise.withResolvers<typeof backend.rules>();
    backend.readRules = () => answer.promise;
    backend.sendError = { code: '42501', hint: 'channel-read-only', message: 'refused' };
    await typeInto(field(lang), 'Shift update');
    await press(getExposed(screen!.container, words[lang].send));
    await until(() => expect(sentence()).toHaveLength(1));
    const [refused] = sentence();
    await act(async () => { answer.resolve(readOnly); });
    expect(getExposed(screen!.container, words[lang].send).getAttribute('aria-disabled')).toBe('true');
    expect(sentence()).toEqual([refused]);
    await pressReturn(lang);
    expect(sentence()).toHaveLength(1);
    expect(sentence()[0]).not.toBe(refused);
    expect(field(lang).value).toBe('Shift update');
  });

  it.each<'en' | 'es'>(['en', 'es'])('offers Try again in a read only channel whose check failed, and keeps the reader\'s place (%s)', async (lang) => {
    const focused: unknown[] = [];
    const focus = vi.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(((node: unknown) => { focused.push(node); }) as never);
    const again = () => screen!.container.querySelector<HTMLElement>(`[aria-label="${words[lang].again}"]`);
    try {
      await openChannel(lang);
      await typeInto(field(lang), 'Shift update');
      backend.rules = readOnly;
      await refreshRules();
      expect(times(words[lang].readOnly)).toBe(1);
      expect(again()).toBeNull();
      backend.readRules = async () => { throw new Error('offline'); };
      await refreshRules();
      expect(times(words[lang].readOnly)).toBe(1);
      expect(times(words[lang].unread)).toBe(1);

      // The button that was pressed stays while its check runs, and after a failure.
      const failing = Promise.withResolvers<typeof backend.rules>();
      backend.readRules = () => failing.promise;
      const pressed = again()!;
      await press(pressed);
      expect(times(words[lang].checking)).toBe(1);
      expect(times(words[lang].readOnly)).toBe(1);
      expect(again()).toBe(pressed);
      await act(async () => { failing.reject(new Error('offline')); });
      expect(times(words[lang].unread)).toBe(1);
      expect(again()).toBe(pressed);
      expect(focused).toHaveLength(0);

      // Still read only: the reader goes to its sentence.
      backend.readRules = null;
      await press(again()!);
      await until(() => expect(focused).toHaveLength(1));
      expect((focused[0] as HTMLElement).textContent).toContain(words[lang].readOnly);
      expect(again()).toBeNull();

      // Open again: the reader goes to the message field, with the words kept,
      // and a check that succeeded is never drawn as one that failed.
      backend.readRules = async () => { throw new Error('offline'); };
      await refreshRules();
      backend.readRules = null;
      backend.rules = { 'space-1': { mode: 'members', refusal: null, maySet: false } };
      const held = Promise.withResolvers<typeof backend.rules>();
      backend.readRules = () => held.promise;
      await press(again()!);
      drawn = [];
      await act(async () => { held.resolve(backend.rules); });
      expect(drawn.length).toBeGreaterThan(0);
      expect(drawn.filter((text) => text.includes(words[lang].unread))).toEqual([]);
      await until(() => expect(focused).toHaveLength(2));
      expect(focused[1]).toBe(field(lang));
      expect(times(words[lang].readOnly)).toBe(0);
      expect(field(lang).value).toBe('Shift update');
      expect(stand.rows.chapter_thread_posts).toHaveLength(1);
    } finally {
      focus.mockRestore();
    }
  });

  async function heldCheck() {
    const gate = Promise.withResolvers<void>();
    const writer = stubSessionWriter(() => backend.client);
    const capture = vi.spyOn(await import('../services/supabase'), 'captureSessionWriter')
      .mockReturnValueOnce({ ...writer, client: async () => { await gate.promise; return writer.client(); } });
    return { gate, capture };
  }

  it('says that a reminder was stopped in the language in use now', async () => {
    await openChannel('en');
    await typeInto(field('en'), '/remind here in 20m Review the agenda');
    const { gate, capture } = await heldCheck();
    try {
      await press(getExposed(screen!.container, words.en.send));
      appState.language = 'es';
      await screen!.rerender(page());
      backend.rules = structuredClone(backend.rules);
      await refreshRules();
      await act(async () => { gate.resolve(); });
      expect(times(words.es.rechecked)).toBe(1);
      expect(times(words.en.rechecked)).toBe(0);
      expect(reminders()).toBe(0);
    } finally {
      capture.mockRestore();
    }
  });

  async function recoverReminder() {
    appState.roles = ['steward'];
    setupBackend({ posts: [postRow('post-1')] });
    screen = await render(h(ChannelScreen));
    const field = () => getExposed(screen!.container, 'Message Shift safety') as HTMLInputElement;
    const draft = '/remind here in 20m Check the rota';
    await until(() => { field(); });
    await typeInto(field(), draft);
    await until(() => expect(getExposed(screen!.container, 'Send message').getAttribute('aria-disabled')).toBeNull());

    const stale = Promise.withResolvers<typeof backend.rules>();
    const fresh = Promise.withResolvers<typeof backend.rules>();
    backend.readRules = vi.fn(() => fresh.promise).mockReturnValueOnce(stale.promise);
    await refreshRules();
    expect(backend.readRules).toHaveBeenCalledOnce();
    const refused = vi.spyOn(liveChannelStore, 'readRefused').mockReturnValue(true);
    try {
      await screen.rerender(h(ChannelScreen));
      expect(html()).toContain('Channel not available');
      expect(html()).not.toContain(draft);
    } finally {
      refused.mockRestore();
    }
    await screen.rerender(h(ChannelScreen));
    expect(backend.readRules).toHaveBeenCalledTimes(2);
    expect(screen.container.textContent).toContain(draft);
    await act(async () => { stale.resolve(backend.rules); });
    // The same reader can copy the hidden draft back after access returns.
    await typeInto(field(), draft);
    expect(getExposed(screen.container, 'Send message').getAttribute('aria-disabled')).toBe('true');
    await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await act(async () => { fresh.resolve(backend.rules); });
    expect(field().value).toBe(draft);
    expect(getExposed(screen.container, 'Send message').getAttribute('aria-disabled')).toBeNull();
    expect(backend.rpcCalls.some(({ name }) => name === 'create_channel_here_reminder')).toBe(false);
    const send = () => getExposed(screen!.container, 'Send message');
    const fire = (action: string) => {
      if (action === 'Send') send().click();
      else field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    };
    const writes = () => backend.rpcCalls.filter(({ name }) => name === 'create_channel_here_reminder');
    return { draft, field, send, fire, writes };
  }

  it('requires a new rule after losing and regaining channel access during a reminder check', async () => {
    await recoverReminder();
  });

  it.each(['Send', 'Return'])('recovered reminder: %s refusal keeps the draft until an explicit retry', async (first) => {
    const { draft, field, send, fire, writes } = await recoverReminder();
    backend.reminderError = { code: '42501', hint: 'channel-read-only' };
    backend.readRules = vi.fn(async () => { throw new Error('offline'); });
    await act(async () => { fire(first); });
    expect(writes()).toHaveLength(1);
    expect(writes()[0]!.args).toMatchObject({ p_space_id: 'space-1', p_note: 'Check the rota' });
    expect(html()).toContain('This channel is read only.');
    expect(backend.readRules).toHaveBeenCalledOnce();
    expect(field().value).toBe(draft);
    expect(send().getAttribute('aria-disabled')).toBe('true');
    backend.reminderError = null;
    backend.readRules = vi.fn(async () => structuredClone(backend.rules));
    await press(getExposed(screen!.container, 'Try again'));
    expect(backend.readRules).toHaveBeenCalledOnce();
    expect(writes()).toHaveLength(1);
    expect(field().value).toBe(draft);
    expect(send().getAttribute('aria-disabled')).toBeNull();
    await act(async () => { fire(first === 'Send' ? 'Return' : 'Send'); });
    expect(writes()).toHaveLength(2);
    expect(writes()[1]!.args).toMatchObject({ p_space_id: 'space-1', p_note: 'Check the rota' });
    expect(field().value).toBe('');
    expect(screen!.container.textContent).toContain("This channel's staff will be reminded");
    expect(html()).not.toContain('This channel is read only.');
  });

  it.each([
    ['Send', 'Return', 'before the busy state shows: the in-flight marker'],
    ['Return', 'Send', 'before the busy state shows: the in-flight marker'],
    ['Send', 'Return', 'once the busy state shows: the grey Send'],
    ['Return', 'Send', 'once the busy state shows: the grey Send'],
  ])('recovered reminder: %s then %s sets one reminder %s', async (first, second, timing) => {
    const { draft, field, send, fire, writes } = await recoverReminder();
    const gate = Promise.withResolvers<void>();
    const writer = stubSessionWriter(() => backend.client);
    const client = vi.fn(async () => { await gate.promise; return writer.client(); });
    const capture = vi.spyOn(await import('../services/supabase'), 'captureSessionWriter').mockReturnValue({ ...writer, client });
    // Marking the channel as read asks for a session check of its own, whenever the channel is read again.
    const read = vi.spyOn(liveChannelStore, 'markRead').mockResolvedValue(true);
    try {
      await act(async () => {
        fire(first);
        expect(client).toHaveBeenCalledOnce();
        if (timing.startsWith('before')) fire(second);
      });
      expect(send().getAttribute('aria-disabled')).toBe('true');
      if (timing.startsWith('once')) await act(async () => { fire(second); });
      expect(writes()).toHaveLength(0);
      expect(field().value).toBe(draft);
      await act(async () => { gate.resolve(); });
      const calls = writes();
      expect(calls.map(({ args }) => [args.p_space_id, args.p_note])).toEqual([['space-1', 'Check the rota']]);
      expect(client).toHaveBeenCalledOnce();
      expect(field().value).toBe('');
      expect(screen!.container.textContent).toContain("This channel's staff will be reminded");
    } finally {
      await act(async () => { gate.resolve(); });
      capture.mockRestore(); read.mockRestore();
    }
  });

  it('ignores a late allow after a newer read-only rule for the same space', async () => {
    let finish!: (rules: typeof backend.rules) => void;
    const first = new Promise<typeof backend.rules>((resolve) => { finish = resolve; });
    backend.readRules = vi.fn(() => first);
    setupBackend({ posts: [postRow('post-1')] });
    screen = await render(h(ChannelScreen));
    const field = () => getExposed(screen!.container, 'Message Shift safety') as HTMLInputElement;
    await until(() => { field(); });
    const draft = '/remind here in 20m Keep this draft';
    await typeInto(field(), draft);
    expect(backend.readRules).toHaveBeenCalledOnce();
    expect.soft(getExposed(screen.container, 'Send message').getAttribute('aria-disabled')).toBe('true');
    backend.readRules = async () => ({ 'space-1': { mode: 'read_only', refusal: 'channel-read-only', maySet: true } });
    await refreshRules();
    await until(() => expect(html()).toContain('This channel is read only.'));
    await act(async () => { finish(backend.rules); });
    expect(getExposed(screen.container, 'Send message').getAttribute('aria-disabled')).toBe('true');
    await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(backend.rpcCalls.some(({ name }) => name === 'create_channel_here_reminder')).toBe(false);
    expect(field().value).toBe(draft);
  });

  it('renders the staff Reported posts screen at largest text without naming any reporter and supports Keep and Remove', async () => {
    appState.roles = ['steward'];
    activeFontScale = 3.1;
    backend.reports = [
      {
        postId: 'post-r1',
        threadId: 'thread-1',
        chapterId: 'chapter-1',
        chapterName: 'Cedar Campaign',
        channelName: 'General',
        channelNameEs: 'General',
        threadTitle: 'Shift safety',
        caseThread: false,
        authorName: 'Sam Patel',
        body: 'Reported body one',
        bodyEs: null,
        postedAt: '2026-12-25T10:00:00.000Z',
        reports: [{ category: 'insult_or_threat', note: 'Name calling', day: '2026-12-25' }],
      },
      {
        postId: 'post-r2',
        threadId: 'thread-2',
        chapterId: 'chapter-1',
        chapterName: 'Cedar Campaign',
        channelName: 'Issue 42',
        channelNameEs: null,
        threadTitle: 'Issue notes',
        caseThread: true,
        authorName: 'Alex Kim',
        body: 'Reported body two',
        bodyEs: null,
        postedAt: '2026-12-25T10:30:00.000Z',
        reports: [{ category: 'private_information', note: null, day: '2026-12-25' }],
      },
    ];
    setupBackend({ posts: [postRow('post-r1')] });

    screen = await render(h(ReportedPostsRoute));
    await until(() => expect(html()).toContain('Reported posts (2)'));
    expect(html()).toContain('Nobody is shown who reported it.');
    expect(html()).toContain('Reported body one');
    expect(html()).toContain('Name calling');
    expect(html()).toContain('Belongs to an issue');

    // The line about a decided post stands where its card was, and is no failure.
    const order = () => [...screen!.container.querySelectorAll('[data-testid^="reported-post-post"], [data-notice]')].map((node) => node.getAttribute('data-testid') ?? node.getAttribute('data-notice'));
    expect(order()).toEqual(['reported-post-post-r1', 'reported-post-post-r2']);

    // Keep the first post.
    const firstCard = screen.container.querySelector('[data-testid="reported-post-post-r1"]') as HTMLElement;
    await press(getExposed(firstCard, 'Leave the post'));
    await until(() => expect(html()).toContain('The post stays. Whoever reported it is told.'));
    expect(screen.container.querySelector('[data-testid="reported-post-post-r1"]')).toBeNull();
    expect(order()).toEqual(['good', 'reported-post-post-r2']);
    expect(spoken.filter((line) => line === 'The post stays. Whoever reported it is told.')).toHaveLength(1);
    expect(backend.rpcCalls.find((call) => call.name === 'keep_reported_chapter_post')?.args).toEqual({ p_post_id: 'post-r1' });

    // Remove the second (case) post.
    const secondCard = screen.container.querySelector('[data-testid="reported-post-post-r2"]') as HTMLElement;
    await press(getExposed(secondCard, 'Remove post'));
    const removeDialog = screen.container.querySelector('[data-testid="remove-channel-post-sheet"]') as HTMLElement;
    await press(getExposed(removeDialog, 'Address or phone number'));
    await press(getExposed(removeDialog, 'Remove post'));
    await until(() => expect(html()).toContain('No reported posts.'));
    expect(order()).toEqual(['good']);
    expect(backend.rpcCalls.find((call) => call.name === 'remove_chapter_post')?.args).toEqual({
      p_post_id: 'post-r2',
      p_reason_code: 'address_or_phone',
      p_reason: null,
      p_with_title: false,
    });
  });
});
