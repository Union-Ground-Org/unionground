// @vitest-environment jsdom
// Offline only: real tile row, request guards, screen and held G6 RPC adapter.
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState, exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';
import { useSharedDemoVisit } from '../state/useSharedDemoVisit';
import palette from '../theme/palette.json';
import { THREADS_COPY, threadLanding } from '../lib/nativeReplyThreads';
import { useReplyThreadLanding } from '../lib/useReplyThreadLanding';
import { isNativeChannelRootUnread } from '../lib/replyThreadUnread';
import { channelUnreadTargetPosts } from '../lib/conversationReadToggle';

const p = vi.hoisted(() => ({ person: 'person-a', org: 'org-a', chapter: 'chapter-a', role: 'steward', language: 'en' as 'en' | 'es',
  count: 2, calls: [] as Array<{ name: string; args: Record<string, unknown> }>, denied: false, failed: false, markFailed: false, demo: false, unavailableAfterMark: false,
  delayedClient: null as null | (() => Promise<void>), delayedRead: null as null | (() => Promise<void>),
  newestAt: '2026-12-12T12:00:00Z', visit: null as unknown, revoked: false, newestOffPage: false, focused: true, pending: false,
  server: null as null | ((name: string, args: Record<string, unknown>) => unknown),
  open: vi.fn(), push: vi.fn() }));
const root = (id: string, at: string) => ({ rootId: id, channelId: 'space-a', threadId: `thread-${id}`, channelName: 'Safety', channelNameEs: 'Seguridad',
  root: { id, body: `Root ${id}`, body_es: `Inicio ${id}`, author_name: 'Alex', created_at: '2026-12-01T12:00:00Z' },
  // A later reply is another post, with its own id.
  newestReply: { id: at === '2026-12-12T12:00:00Z' || at === '2026-12-11T12:00:00Z' ? `reply-${id}` : `reply-${id}-${at}`, body: 'Newest answer', body_es: 'Respuesta reciente', author_name: 'Dana', created_at: at },
  people: ['Alex', 'Dana'], replyCount: 3, unreadReplies: 2, lastActivityAt: at });
const newest = () => root('root-new', p.newestAt);
const older = () => root('root-old', '2026-12-11T12:00:00Z');
const client = { rpc: async (name: string, args: Record<string, unknown> = {}) => {
  p.calls.push({ name, args });
  if (p.delayedRead) await p.delayedRead();
  const served = p.server?.(name, args);
  if (served) return served;
  if (p.denied) return { data: null, error: { code: '42501' } };
  if (p.failed) return { data: null, error: { code: '503' } };
  // root-new's channel access ended: its page is refused and the list and count no longer hold it.
  if (p.revoked && name === 'get_my_reply_thread_page' && args.p_root_id === 'root-new') return { data: null, error: { code: '42501' } };
  if (name === 'count_my_unread_reply_threads') return { data: p.count, error: null };
  if (name === 'mark_reply_thread_read') {
    if (p.markFailed) return { data: null, error: { code: '503' } };
    p.count = 1; if (p.unavailableAfterMark) p.denied = true; return { data: null, error: null };
  }
  // Replies after a cursor: none once the cursor is the newest reply (the server's tuple order).
  if (name === 'get_my_reply_thread_page') return { data: { parent: newest().root, replies: args.p_after_id === newest().newestReply.id ? [] : [newest().newestReply], count: 3, hasMore: false }, error: null };
  // A list read from an instant (the demo reader's lookup, ledger 1782): every
  // thread whose newest reply is at or before it, as the server's keyset reads.
  if (args.p_after_id === 'ffffffff-ffff-ffff-ffff-ffffffffffff') {
    const items = [newest(), older()].filter((row) => !(p.revoked && row.rootId === 'root-new') && row.lastActivityAt <= String(args.p_after_at));
    return { data: { items, unreadCount: p.count, hasMore: false, nextCursor: null }, error: null };
  }
  if (p.revoked || p.newestOffPage) return { data: { items: [{ ...older(), unreadReplies: 1 }], unreadCount: p.count, hasMore: false, nextCursor: null }, error: null };
  return { data: { items: args.p_after_id ? [older()] : [newest()], unreadCount: p.count, hasMore: !args.p_after_id,
    nextCursor: args.p_after_id ? null : { rootId: newest().rootId, lastActivityAt: newest().lastActivityAt } }, error: null };
} };
const app = () => ({ mode: 'authenticated', session: { user: { id: p.person }, access_token: 'fixture' }, organizationID: p.org,
  dashboard: { member: { chapterID: p.chapter, language: p.language } }, chosenStaffRole: p.role, authorizedRoles: ['steward', 'advisor'], memberLanguage: p.language, sessionRestrictionPending: p.pending,
  sharedDemoVisit: p.demo ? p.visit : null });
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../state/AppProvider', () => ({ useApp: () => app() }));
// The screen's own refresh control, drawn as ScreenRefresh draws it when the
// Refresh button setting is on (ledger 1791 item 6 counts the Refresh buttons).
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, Screen: ({ children, onRefresh }: { children?: import('react').ReactNode; onRefresh?: () => void }) =>
    h('div', null, onRefresh ? h(ui.Button, { label: 'Refresh', onPress: onRefresh }) : null, children) };
});
// The message actions are not under test here; stand in for them as a plain wrapper.
vi.mock('../components/WorkflowActions', () => ({ WorkflowMessageActions: ({ children }: { children: import('react').ReactNode }) => h('div', null, children) }));
vi.mock('./SavedPulseCharts', () => ({ LiveChartMessage: () => null }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({ ...stubSessionWriter(() => client, p.person),
  client: async () => { if (p.delayedClient) await p.delayedClient(); return client; },
  check: async () => p.unavailableAfterMark && p.denied ? 'unavailable' : 'current' }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'Pacific/Honolulu' }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => {} } }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => () => {} }));
vi.mock('./useCatchUpTile', () => ({ useCatchUpTile: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: p.push }), useIsFocused: () => p.focused }));
import { ReplyThreadsScreen } from './ReplyThreadsScreen';
import { MessagesTileRow } from '../components/MessagesTileRow';
import { useMessagesHomeTiles } from './useMessagesHomeTiles';
import { MessageReplies } from '../components/MessageReplies';
import { useNativeReplyThreadReader } from '../lib/useNativeReplyThreadReader';

let screen: Rendered | null = null;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const exposed = (name: string) => getExposed(screen!.container, name);
const text = () => screen!.container.textContent ?? '';
async function open() { syncResumeDraftContext(app()); screen = await render(h(ReplyThreadsScreen, { onOpen: p.open })); await settle(); }
const Home = () => h(MessagesTileRow, { tiles: useMessagesHomeTiles() });
beforeEach(() => { p.newestAt = '2026-12-12T12:00:00Z'; p.visit = null; p.focused = true; p.pending = false; p.server = null; p.revoked = false; p.newestOffPage = false; p.person = 'person-a'; p.org = 'org-a'; p.chapter = 'chapter-a'; p.role = 'steward'; p.language = 'en'; p.count = 2;
  p.calls = []; p.denied = false; p.failed = false; p.markFailed = false; p.demo = false; p.unavailableAfterMark = false; p.delayedClient = null; p.delayedRead = null; p.open.mockReset(); p.push.mockReset(); });
afterEach(async () => { await screen?.unmount(); screen = null; syncResumeDraftContext({ mode: 'signed-out', session: null, organizationID: null }); });

it('reproduces the missing Threads tile on the real Messages home', async () => {
  syncResumeDraftContext(app()); screen = await render(h(Home)); await settle();
  expect(exposed('Threads, 2 threads with unread replies')).toBeTruthy();
});

describe.each<'ios' | 'android'>(['ios', 'android'])('Threads candidate on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('shows channel, people, root, newest reply and exact unread-thread count (%s)', async (language) => {
    setPlatform(platform); p.language = language; await open();
    expect(text()).toContain(language === 'es' ? 'Seguridad' : 'Safety');
    expect(text()).toContain('Alex, Dana'); expect(text()).toContain(language === 'es' ? 'Inicio root-new' : 'Root root-new');
    expect(text()).toContain(language === 'es' ? 'Respuesta reciente' : 'Newest answer');
    expect(text()).toContain(THREADS_COPY[language].count(2)); expect(text()).toContain('HST');
    expect(p.calls.find(c => c.name === 'list_my_reply_threads')?.args).toEqual({ p_after_at: null, p_after_id: null, p_limit: 20 });
  });
  it.each<'en' | 'es'>(['en', 'es'])('shows Deleted account where the author has deleted their account (%s, #15592)', async (language) => {
    setPlatform(platform); p.language = language;
    const gone = { ...newest(), people: ['Deleted account', 'Dana'], root: { ...newest().root, author_name: 'Deleted account' } };
    p.server = (name) => name === 'list_my_reply_threads' ? { data: { items: [gone], unreadCount: 2, hasMore: false, nextCursor: null }, error: null } : null;
    await open();
    const words = language === 'es' ? 'Cuenta eliminada' : 'Deleted account';
    expect(text()).toContain(`${words}, Dana`);
    expect(text()).toContain(`${words}: `);
    if (language === 'es') expect(text()).not.toContain('Deleted account');
  });
  it.each<'en' | 'es'>(['en', 'es'])('names nobody for a first post of a person the reader blocked (%s, #15989)', async (language) => {
    setPlatform(platform); p.language = language;
    const hidden = { ...newest(), people: ['Dana'], root: { ...newest().root, body: '', body_es: null, author_name: '', hidden: true } };
    p.server = (name) => name === 'list_my_reply_threads' ? { data: { items: [hidden], unreadCount: 1, hasMore: false, nextCursor: null }, error: null } : null;
    await open();
    const line = language === 'es' ? 'Bloqueaste a esta persona.' : 'You blocked this person.';
    expect(text()).toContain(`Dana${line}`);
    expect(text()).not.toContain(': ' + line);
    expect(exposed(`${THREADS_COPY[language].open}: ${line}`)).toBeTruthy();
  });
  it('shows a removed post that comes without a name as its sentence alone', async () => {
    setPlatform(platform);
    const row = newest();
    const gone = { ...row, root: { ...row.root, author_name: '', body: 'This post was removed.' }, newestReply: { ...row.newestReply, author_name: '', body: 'This post was removed.' } };
    p.server = (name) => name === 'list_my_reply_threads' ? { data: { items: [gone], unreadCount: 0, hasMore: false, nextCursor: null }, error: null } : null;
    await open();
    expect(text()).toContain('This post was removed.');
    expect(text()).not.toContain(': This post was removed.');
  });
  it.each<'en' | 'es'>(['en', 'es'])('keeps a nameless preview when every reply is hidden (%s)', async (language) => {
    setPlatform(platform); p.language = language;
    const row = newest();
    const hidden = { ...row, replyCount: 0, unreadReplies: 0, newestReply: { ...row.newestReply, hidden: true, author_name: '', body: '' } };
    p.server = (name) => name === 'list_my_reply_threads' ? { data: { items: [hidden], unreadCount: 0, hasMore: false, nextCursor: null }, error: null } : null;
    await open();
    expect(text()).toContain(language === 'es' ? 'Bloqueaste a esta persona.' : 'You blocked this person.');
  });
  it.each<'en' | 'es'>(['en', 'es'])('keeps a hidden reply as one line that opens it for this visit (%s, #15989)', async (language) => {
    setPlatform(platform); p.language = language;
    const shown = { id: 'reply-a', body: 'A fair point', author_name: 'Dana', created_at: '2026-12-12T12:00:00Z', parent_id: 'root-new' };
    const hidden = { id: 'reply-b', body: 'Hidden words', author_name: 'Alex Rivera', created_at: '2026-12-12T12:01:00Z', parent_id: 'root-new', hidden: true };
    screen = await render(h(MessageReplies, { sourceKind: 'channel', targetID: 'space-a', parentID: 'root-new', onClose: () => {}, onCompose: () => {},
      readPage: async () => ({ parent: { ...newest().root, parent_id: null }, replies: [shown, hidden], count: 1, hasMore: false }),
      // #16126: what became of its report stays in sight while the reply itself is put away.
      channelModeration: { postRights: {}, removedHere: {}, notice: { postId: 'reply-b', line: h('p', null, 'Report sent.') }, onAction: () => {} } }));
    await settle();
    expect(screen.container.innerHTML).not.toMatch(/Hidden words|Alex Rivera/);
    expect(text()).toContain('Report sent.');
    expect(text()).toContain('A fair point');
    const words = language === 'es' ? ['Bloqueaste a esta persona. Mostrar publicación', 'Bloqueaste a esta persona. Ocultar publicación'] : ['You blocked this person. Show post', 'You blocked this person. Hide post'];
    await press(exposed(words[0]!));
    expect(text()).toContain('Hidden words');
    await press(exposed(words[1]!));
    expect(screen.container.innerHTML).not.toMatch(/Hidden words|Alex Rivera/);
  });
  // #16126: the channel says at a reply what became of its report. Without the replies it must know.
  it('tells the channel that no reply is shown any more when a later read is refused', async () => {
    setPlatform(platform);
    const shown = { id: 'reply-a', body: 'A fair point', author_name: 'Dana', created_at: '2026-12-12T12:00:00Z', parent_id: 'root-new' };
    const answers = [async () => ({ parent: { ...newest().root, parent_id: null }, replies: [shown], count: 1, hasMore: false }), async () => { throw new TypeError('Network request failed'); }, async () => { throw Object.assign(new Error('refused'), { code: '42501' }); }];
    const ids: (readonly string[])[] = [];
    vi.useFakeTimers();
    try {
      const line = { postId: 'reply-a', line: h('p', null, 'Report sent.') };
      screen = await render(h(MessageReplies, { sourceKind: 'channel', targetID: 'space-a', parentID: 'root-new', onClose: () => {}, onCompose: () => {},
        readPage: () => answers.shift()!(), channelModeration: { postRights: {}, removedHere: {}, notice: line, onIdsLoaded: (next) => { ids.push(next); }, onAction: () => {} } }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(ids.at(-1)).toEqual(['root-new', 'reply-a']);
      expect(text()).toContain('Report sent.');
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      expect(ids.at(-1)).toEqual(['root-new', 'reply-a']);
      expect(text()).toContain('Report sent.');
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      expect(ids.at(-1)).toEqual([]);
      expect(text()).not.toContain('Report sent.');
    } finally { vi.useRealTimers(); }
  });
  it.each<'en' | 'es'>(['en', 'es'])('shows a reply someone else removed as removed, from its removed_at (%s)', async (language) => {
    setPlatform(platform); p.language = language;
    const gone = language === 'es' ? 'Esta publicación fue eliminada' : 'This post was removed';
    const removed = { id: 'reply-gone', body: 'A private address', author_name: 'Dana', created_at: '2026-12-12T12:02:00Z', parent_id: 'root-new', removed_at: '2026-12-24T16:05:00.000Z' };
    screen = await render(h(MessageReplies, { sourceKind: 'channel', targetID: 'space-a', parentID: 'root-new', onClose: () => {}, onCompose: () => {},
      readPage: async () => ({ parent: { ...newest().root, parent_id: null }, replies: [removed], count: 1, hasMore: false }) }));
    await settle();
    expect(text()).toContain(gone);
    expect(screen.container.innerHTML).not.toContain('A private address');
  });
  it.each<'en' | 'es'>(['en', 'es'])('marks only the displayed newest reply and refreshes the exact count (%s)', async (language) => {
    setPlatform(platform); p.language = language; await open();
    await press(exposed(`${THREADS_COPY[language].mark}: ${language === 'es' ? 'Inicio' : 'Root'} root-new`)); await settle();
    expect(p.calls.find(c => c.name === 'mark_reply_thread_read')?.args).toEqual({ p_root_id: 'root-new', p_read_through_at: '2026-12-12T12:00:00Z', p_read_through_id: 'reply-root-new' });
    expect(text()).toContain(THREADS_COPY[language].count(1));
  });
  it.each<'en' | 'es'>(['en', 'es'])('rechecks visibility before Reply and passes the exact root/ready intent (%s)', async (language) => {
    setPlatform(platform); p.language = language; await open();
    await press(exposed(`${THREADS_COPY[language].reply}: ${language === 'es' ? 'Inicio' : 'Root'} root-new`)); await settle();
    expect(p.calls.find(c => c.name === 'get_my_reply_thread_page')?.args).toMatchObject({ p_root_id: 'root-new', p_channel_id: 'space-a' });
    expect(p.open).toHaveBeenCalledWith(newest(), true);
    expect(threadLanding(newest(), true)).toEqual({ pathname: '/channel/[id]', params: { id: 'thread-root-new', post: 'root-new', thread: '1', reply: '1' } });
  });
});

it('retries the failed page, not the next cursor (ledger 1638)', async () => {
  await open(); await press(exposed('Older threads')); await settle();
  expect(text()).toContain('Root root-old');
  p.failed = true; await press(exposed('Refresh')); await settle();
  expect(text()).not.toContain('No reply threads yet.'); expect(text()).not.toContain('Root root-old');
  p.failed = false; await press(exposed('Try again')); await settle();
  expect(p.calls.filter(c => c.name === 'list_my_reply_threads').at(-1)?.args.p_after_id).toBe('root-new');
  expect(text()).toContain('Root root-old');
});
it('clears revoked rows and refuses a stale-card navigation', async () => {
  await open(); p.denied = true; await press(exposed('Reply: Root root-new')); await settle();
  expect(p.open).not.toHaveBeenCalled(); expect(text()).not.toContain('Root root-new'); expect(text()).toContain(THREADS_COPY.en.denied);
});
it('keeps the row and provides a useful retry when Mark as read fails', async () => {
  await open(); p.markFailed = true; await press(exposed('Mark as read: Root root-new')); await settle();
  expect(text()).toContain('Root root-new'); expect(text()).toContain(THREADS_COPY.en.markFailed); expect(text()).toContain(THREADS_COPY.en.count(2));
});
it.each<'person' | 'org' | 'chapter' | 'role'>(['person', 'org', 'chapter', 'role'])('does not dispatch after %s changes while the writer client is pending', async (field) => {
  await open(); let release: (() => void) | undefined;
  p.delayedClient = () => new Promise<void>(resolve => { release = resolve; });
  await press(exposed('Mark as read: Root root-new'));
  p[field] = `different-${field}`; syncResumeDraftContext(app());
  await screen!.rerender(h(ReplyThreadsScreen, { onOpen: p.open }));
  p.delayedClient = null; await act(async () => { release?.(); }); await settle();
  expect(p.calls.some(c => c.name === 'mark_reply_thread_read')).toBe(false);
});

it.each<'en' | 'es'>(['en', 'es'])('shows a real zero and a failure dash on the tile (%s)', async language => {
  p.language = language; p.count = 0; syncResumeDraftContext(app()); screen = await render(h(Home)); await settle();
  expect(text()).toContain('0'); expect(text()).toContain(THREADS_COPY[language].title);
  p.count = -1; p.role = 'advisor'; syncResumeDraftContext(app()); await screen!.rerender(h(Home)); await settle();
  expect(text()).toContain('–'); expect(text()).not.toContain('0');
});
it('does not retry a failed newest-page refresh using its next cursor', async () => {
  await open(); p.failed = true; await press(exposed('Refresh')); await settle();
  p.failed = false; await press(exposed('Try again')); await settle();
  expect(p.calls.filter(c => c.name === 'list_my_reply_threads').at(-1)?.args.p_after_id).toBeNull();
});

describe.each<'ios' | 'android'>(['ios', 'android'])('existing channel reply intent on %s', platform => {
  it.each<'en' | 'es'>(['en', 'es'])('waits for exact-source authorization and focuses Reply only once (%s)', async language => {
    setPlatform(platform); p.language = language;
    const open = vi.fn(), compose = vi.fn(), focus = vi.fn();
    function Landing({ ready, closed = false }: { ready: boolean; closed?: boolean }) {
      useReplyThreadLanding({ scope: 'actor:org:chapter:hat', root: 'root-new', reply: true, ready, closed, open, compose, focus });
      return h('div');
    }
    screen = await render(h(Landing, { ready: false }));
    expect(open).not.toHaveBeenCalled(); expect(focus).not.toHaveBeenCalled();
    await screen.rerender(h(Landing, { ready: true }));
    expect(open).toHaveBeenCalledWith('root-new'); expect(compose).toHaveBeenCalledWith('root-new'); expect(focus).toHaveBeenCalledOnce();
    await screen.rerender(h(Landing, { ready: true }));
    expect(compose).toHaveBeenCalledOnce(); expect(focus).toHaveBeenCalledOnce();
  });
  it('opens a closed thread without offering its reply field', async () => {
    setPlatform(platform); const open = vi.fn(), compose = vi.fn(), focus = vi.fn();
    function Landing() { useReplyThreadLanding({ scope: 's', root: 'root-new', reply: true, ready: true, closed: true, open, compose, focus }); return h('div'); }
    screen = await render(h(Landing)); expect(open).toHaveBeenCalledOnce(); expect(compose).not.toHaveBeenCalled(); expect(focus).not.toHaveBeenCalled();
  });
});

it('counts root posts once and chooses the same Catch up unread target as G6', () => {
  const at = '2026-12-12T12:00:00Z', after = '2026-12-12T13:00:00Z';
  expect(isNativeChannelRootUnread({ created_at: at }, null)).toBe(true);
  expect(isNativeChannelRootUnread({ created_at: after, parent_post_id: 'root-new' }, null)).toBe(false);
  expect(isNativeChannelRootUnread({ createdAt: after, parentMessageID: 'root-new' }, null)).toBe(false);
  expect(isNativeChannelRootUnread({ created_at: at, author_id: 'me' }, null, 'me')).toBe(false);
  expect(isNativeChannelRootUnread({ created_at: at }, at)).toBe(false);
  const target = channelUnreadTargetPosts([{ id: 'thread-a', name: 'Safety', topic: '', unread: 0, messages: [
    { id: 'r', author: 'Alex', initials: 'A', body: 'Root', time: '', createdAt: at },
    { id: 'reply', author: 'Dana', initials: 'D', body: 'Reply', time: '', createdAt: after, parentMessageID: 'r' },
  ] }]);
  expect(target.get('channel:thread-a')?.at).toBe(Date.parse(at));
});

it('keeps a confirmed Mark read receipt when subsequent session proof is unavailable', async () => {
  await open(); p.unavailableAfterMark = true;
  await press(exposed('Mark as read: Root root-new')); await settle();
  expect(text()).toContain(THREADS_COPY.en.markedRefresh); expect(text()).not.toContain(THREADS_COPY.en.markFailed);
  expect(p.calls.filter(c => c.name === 'mark_reply_thread_read')).toHaveLength(1);
  p.unavailableAfterMark = false; p.denied = false; await press(exposed('Try again')); await settle();
  expect(p.calls.filter(c => c.name === 'mark_reply_thread_read')).toHaveLength(1);
  expect(text()).toContain(THREADS_COPY.en.count(1));
});
// #13574 with the shared demo (standards 4.1: a shared demo persona's marks stay in
// that visit): Threads reads as it does live, and Mark as read is a visit-local
// practice mark through the real shared-demo visit, never mark_reply_thread_read.
function DemoVisit({ hat, view }: { hat: 'steward' | 'member'; view: () => ReturnType<typeof h> }) {
  p.visit = useSharedDemoVisit('authenticated', p.person, hat);
  return h(DemoView, { visit: p.visit, view });
}
function DemoView({ view }: { visit: unknown; view: () => ReturnType<typeof h> }) { return view(); }
const both = () => h('div', null, h(Home), h(ReplyThreadsScreen, { onOpen: p.open }));
async function openDemo(hat: 'steward' | 'member' = 'steward') {
  p.demo = true; syncResumeDraftContext(app());
  screen = await render(h(DemoVisit, { hat, view: both })); await settle(); await settle();
}
const tileSays = (language: 'en' | 'es', n: number) => exposed(`${THREADS_COPY[language].title}, ${THREADS_COPY[language].count(n)}`);
describe.each<'ios' | 'android'>(['ios', 'android'])('Threads in the shared demo on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('reads Threads, marks only in this visit, and keeps the tile and the list counts matched (%s)', async (language) => {
    setPlatform(platform); p.language = language; await openDemo();
    expect(tileSays(language, 2)).toBeTruthy();
    expect(text()).toContain(THREADS_COPY[language].count(2));
    await press(exposed(`${THREADS_COPY[language].mark}: ${language === 'es' ? 'Inicio' : 'Root'} root-new`)); await settle(); await settle();
    expect(p.calls.some(c => c.name === 'mark_reply_thread_read')).toBe(false);
    expect(text()).toContain(THREADS_COPY[language].count(1));
    expect(tileSays(language, 1)).toBeTruthy();
    expect(p.count).toBe(2);
  });
  it('lets a newer reply count again, as live', async () => {
    setPlatform(platform); await openDemo();
    await press(exposed(`${THREADS_COPY.en.mark}: Root root-new`)); await settle(); await settle();
    expect(tileSays('en', 1)).toBeTruthy();
    p.newestAt = '2026-12-12T13:00:00Z';
    await press(exposed(THREADS_COPY.en.refresh)); await settle(); await settle();
    expect(text()).toContain(THREADS_COPY.en.count(2));
  });
  // A mark must never lower the count for a thread the server
  // no longer lists, and a newer reply to a marked root counts again off the page.
  it('drops a mark whose thread access ended instead of lowering the count or failing', async () => {
    setPlatform(platform); await openDemo();
    await press(exposed(`${THREADS_COPY.en.mark}: Root root-new`)); await settle(); await settle();
    expect(tileSays('en', 1)).toBeTruthy();
    p.revoked = true; p.count = 1;
    await press(exposed(THREADS_COPY.en.refresh)); await settle(); await settle();
    expect(text()).toContain(THREADS_COPY.en.count(1));
    expect(text()).not.toContain(THREADS_COPY.en.failed);
    await screen!.rerender(h(DemoVisit, { hat: 'steward', view: both })); await settle(); await settle();
    expect(tileSays('en', 1)).toBeTruthy();
  });
  it('counts a newer reply to a marked root that is no longer on the shown page', async () => {
    setPlatform(platform); await openDemo();
    await press(exposed(`${THREADS_COPY.en.mark}: Root root-new`)); await settle(); await settle();
    expect(text()).toContain(THREADS_COPY.en.count(1));
    p.newestAt = '2026-12-12T13:00:00Z'; p.newestOffPage = true;
    await press(exposed(THREADS_COPY.en.refresh)); await settle(); await settle();
    expect(text()).toContain(THREADS_COPY.en.count(2));
  });
  it('keeps a mark to its own visit, person, worn role, organization and campaign', async () => {
    setPlatform(platform); await openDemo();
    await press(exposed(`${THREADS_COPY.en.mark}: Root root-new`)); await settle(); await settle();
    expect(text()).toContain(THREADS_COPY.en.count(1));
    for (const change of [() => { p.chapter = 'chapter-b'; }, () => { p.org = 'org-b'; }]) {
      change(); await screen!.rerender(h(DemoVisit, { hat: 'steward', view: both })); await settle(); await settle();
      expect(text()).toContain(THREADS_COPY.en.count(2)); expect(tileSays('en', 2)).toBeTruthy();
    }
    p.org = 'org-a'; p.chapter = 'chapter-a';
    await screen!.rerender(h(DemoVisit, { hat: 'steward', view: both })); await settle(); await settle();
    expect(text()).toContain(THREADS_COPY.en.count(1));
    // Another worn role is another visit, and so is another person.
    await screen!.rerender(h(DemoVisit, { hat: 'member', view: both })); await settle(); await settle();
    expect(text()).toContain(THREADS_COPY.en.count(2));
    await screen!.rerender(h(DemoVisit, { hat: 'steward', view: both })); await settle(); await settle();
    expect(text()).toContain(THREADS_COPY.en.count(2));
    p.person = 'person-b';
    await screen!.rerender(h(DemoVisit, { hat: 'steward', view: both })); await settle(); await settle();
    expect(text()).toContain(THREADS_COPY.en.count(2));
    expect(p.calls.some(c => c.name === 'mark_reply_thread_read')).toBe(false);
  });
});


describe.each<'ios' | 'android'>(['ios', 'android'])('existing native reply reader on %s', platform => {
  it.each<'en' | 'es'>(['en', 'es'])('uses G6 bilingual pages and marks the page actually displayed (%s)', async language => {
    setPlatform(platform); p.language = language; syncResumeDraftContext(app());
    function Reader() {
      const reader = useNativeReplyThreadReader({ enabled: true, root: 'root-new', channel: 'space-a', landedRoot: 'root-new' });
      return h(MessageReplies, { ...reader, sourceKind: 'channel', targetID: 'space-a', parentID: 'root-new',
        onClose: () => {}, onCompose: () => {}, readStatusFailure: 'Read status not confirmed' });
    }
    screen = await render(h(Reader)); await settle(); await settle();
    expect(text()).toContain(language === 'es' ? 'Inicio root-new' : 'Root root-new');
    expect(text()).toContain(language === 'es' ? 'Respuesta reciente' : 'Newest answer');
    expect(p.calls.find(c => c.name === 'get_my_reply_thread_page')?.args).toMatchObject({ p_root_id: 'root-new', p_channel_id: 'space-a', p_limit: 50 });
    expect(p.calls.find(c => c.name === 'mark_reply_thread_read')?.args).toEqual({ p_root_id: 'root-new', p_read_through_at: '2026-12-12T12:00:00Z', p_read_through_id: 'reply-root-new' });
    expect(text()).toContain('HST');
  });
});

it('marks the reader page it showed only in the shared demo visit', async () => {
  function DemoReader() {
    const reader = useNativeReplyThreadReader({ enabled: true, root: 'root-new', channel: 'space-a', landedRoot: 'root-new' });
    return h('div', null, h(Home), h(MessageReplies, { ...reader, sourceKind: 'channel', targetID: 'space-a', parentID: 'root-new',
      onClose: () => {}, onCompose: () => {}, readStatusFailure: 'Read status not confirmed' }));
  }
  p.demo = true; syncResumeDraftContext(app());
  screen = await render(h(DemoVisit, { hat: 'steward', view: () => h(DemoReader) })); await settle(); await settle(); await settle();
  expect(text()).toContain('Newest answer');
  expect(p.calls.find(c => c.name === 'get_my_reply_thread_page')?.args).toMatchObject({ p_root_id: 'root-new', p_channel_id: 'space-a' });
  expect(p.calls.some(c => c.name === 'mark_reply_thread_read')).toBe(false);
  expect(tileSays('en', 1)).toBeTruthy();
});

// Ledgers 1791 and 1782 (the phone Threads follow-up after #14284): the
// 30-second and resume refreshes are driven by hand, so each case says which
// refresh it runs.
describe('Threads refreshes, reader and demo totals (ledgers 1791 and 1782)', () => {
  const timers = new Map<number, () => void>();
  const resumes = new Set<(state: string) => void>();
  let nextTimer = 1;
  beforeEach(() => {
    const realSet = globalThis.setInterval, realClear = globalThis.clearInterval;
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms !== 30_000) return realSet(fn, ms);
      const id = 900_000 + nextTimer++; timers.set(id, fn); return id;
    }) as never);
    vi.spyOn(globalThis, 'clearInterval').mockImplementation(((id: number) => { if (!timers.delete(id)) realClear(id); }) as never);
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, fn: (state: string) => void) => {
      resumes.add(fn); return { remove: () => { resumes.delete(fn); } };
    }) as never);
  });
  afterEach(() => { vi.restoreAllMocks(); timers.clear(); resumes.clear(); });
  const tick = () => act(async () => { for (const fn of [...timers.values()]) fn(); });
  const resume = () => act(async () => { for (const fn of [...resumes]) fn('active'); });
  const calls = (name: string) => p.calls.filter((c) => c.name === name).length;
  const hold = () => { let release = () => {}; p.delayedRead = () => new Promise<void>((resolve) => { release = resolve; }); return () => { p.delayedRead = null; release(); }; };
  function Reader({ root = 'root-new', landed = 'root-new' }: { root?: string; landed?: string }) {
    const reader = useNativeReplyThreadReader({ enabled: true, root, channel: 'space-a', landedRoot: landed });
    return h(MessageReplies, { ...reader, sourceKind: 'channel', targetID: 'space-a', parentID: root,
      onClose: () => {}, onCompose: () => {}, readStatusFailure: 'Read status not confirmed' });
  }

  it('1791 item 1: reads and marks through Threads only for the root it landed on', async () => {
    function Probe({ root }: { root: string }) {
      const reader = useNativeReplyThreadReader({ enabled: true, root, channel: 'space-a', landedRoot: 'root-new' });
      return h('div', null, reader.onShown ? 'Threads reader' : 'Channel reader');
    }
    syncResumeDraftContext(app()); screen = await render(h(Probe, { root: 'root-other' })); await settle();
    expect(text()).toBe('Channel reader');
    await screen.rerender(h(Probe, { root: 'root-new' })); await settle();
    expect(text()).toBe('Threads reader');
  });

  it('1791 item 2: a background refresh keeps the list and draws no loading step; a person\'s Refresh still does', async () => {
    await open();
    let release = hold(); await tick(); await settle();
    expect(text()).not.toContain(THREADS_COPY.en.loading); expect(text()).toContain('Root root-new');
    await act(async () => { release(); }); await settle();
    release = hold(); await resume(); await settle();
    expect(text()).not.toContain(THREADS_COPY.en.loading); expect(text()).toContain('Root root-new');
    await act(async () => { release(); }); await settle();
    release = hold(); await press(exposed('Refresh')); await settle();
    expect(text()).toContain(THREADS_COPY.en.loading);
    await act(async () => { release(); }); await settle();
    expect(text()).not.toContain(THREADS_COPY.en.loading); expect(text()).toContain('Root root-new');
  });

  it('1791 item 3: the tile keeps its count while it reads again, and reads only while Messages is in view', async () => {
    syncResumeDraftContext(app()); screen = await render(h(Home)); await settle();
    expect(tileSays('en', 2)).toBeTruthy();
    const release = hold(); await tick(); await settle();
    expect(tileSays('en', 2)).toBeTruthy();
    await act(async () => { release(); }); await settle();
    p.focused = false; await screen.rerender(h(Home)); await settle();
    const before = calls('count_my_unread_reply_threads');
    await tick(); await resume(); await settle();
    expect(calls('count_my_unread_reply_threads')).toBe(before);
    p.focused = true; p.count = 1; await screen.rerender(h(Home)); await settle();
    expect(calls('count_my_unread_reply_threads')).toBe(before + 1);
    expect(tileSays('en', 1)).toBeTruthy();
  });

  it('1791 item 4: the reader refresh reads through the current reader after a session check comes and goes', async () => {
    syncResumeDraftContext(app()); screen = await render(h(Reader)); await settle(); await settle();
    p.pending = true; syncResumeDraftContext(app()); await screen.rerender(h(Reader)); await settle();
    p.pending = false; syncResumeDraftContext(app()); await screen.rerender(h(Reader)); await settle();
    const before = calls('get_my_reply_thread_page');
    await tick(); await settle(); await settle();
    expect(calls('get_my_reply_thread_page')).toBeGreaterThan(before);
    expect(text()).not.toContain('Replies unavailable.'); expect(text()).toContain('Newest answer');
  });

  it('1791 item 5: a refresh that shows the same newest reply does not mark it again', async () => {
    syncResumeDraftContext(app()); screen = await render(h(Reader)); await settle(); await settle();
    expect(calls('mark_reply_thread_read')).toBe(1);
    await tick(); await settle(); await settle(); await tick(); await settle(); await settle();
    expect(calls('get_my_reply_thread_page')).toBeGreaterThanOrEqual(3);
    expect(calls('mark_reply_thread_read')).toBe(1);
  });

  it('1791 item 6: Threads has one Refresh, the screen\'s own', async () => {
    await open();
    expect(exposedNames(screen!.container).filter((name) => name === THREADS_COPY.en.refresh)).toHaveLength(1);
  });

  // 1782: a server of many threads, ordered as list_my_reply_threads orders them.
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  function manyThreads(total: number, target: number, at: (n: number) => string) {
    const rows = Array.from({ length: total }, (_, n) => ({ ...root(uuid(n), at(n)), unreadReplies: n === target ? 1 : 0 }))
      .sort((a, b) => a.lastActivityAt === b.lastActivityAt ? (a.rootId < b.rootId ? 1 : -1) : (a.lastActivityAt < b.lastActivityAt ? 1 : -1));
    // Another person replies to a thread: its newest reply and its place in the list move.
    const reply = (rootId: string, at: string) => {
      const row = rows.find((item) => item.rootId === rootId)!;
      row.newestReply = { ...row.newestReply, id: `reply-${rootId}-${at}`, created_at: at }; row.lastActivityAt = at;
      rows.sort((a, b) => a.lastActivityAt === b.lastActivityAt ? (a.rootId < b.rootId ? 1 : -1) : (a.lastActivityAt < b.lastActivityAt ? 1 : -1));
    };
    return Object.assign((name: string, args: Record<string, unknown>) => {
      const unread = rows.filter((row) => row.unreadReplies > 0).length;
      if (name === 'count_my_unread_reply_threads') return { data: unread, error: null };
      if (name === 'list_my_reply_threads') {
        const afterAt = args.p_after_at as string | null, afterId = args.p_after_id as string | null;
        const rest = rows.filter((row) => !afterAt || !afterId || row.lastActivityAt < afterAt || (row.lastActivityAt === afterAt && row.rootId < afterId));
        const items = rest.slice(0, 20), hasMore = rest.length > 20;
        return { data: { items, unreadCount: unread, hasMore, nextCursor: hasMore ? { rootId: items.at(-1)!.rootId, lastActivityAt: items.at(-1)!.lastActivityAt } : null }, error: null };
      }
      if (name === 'get_my_reply_thread_page') {
        const row = rows.find((item) => item.rootId === args.p_root_id);
        if (!row) return { data: null, error: { code: '42501' } };
        return { data: { parent: row.root, replies: args.p_after_id === row.newestReply.id ? [] : [row.newestReply], count: 1, hasMore: false }, error: null };
      }
      return undefined;
    }, { reply });
  }
  it.each([
    ['past the first 200 threads', 230, 215, (n: number) => new Date(Date.UTC(2026, 11, 12, 12) - n * 60_000).toISOString()],
    ['among 45 threads with the same newest-reply time', 45, 3, () => '2026-12-12T12:00:00.000Z'],
  ])('1782: the demo reader marks the exact thread it shows, %s', async (_case, total, target, at) => {
    p.server = manyThreads(total, target, at); p.demo = true; syncResumeDraftContext(app());
    function DeepReader() { return h('div', null, h(Home), h(Reader, { root: uuid(target), landed: uuid(target) })); }
    screen = await render(h(DemoVisit, { hat: 'steward', view: () => h(DeepReader) })); await settle(); await settle(); await settle(); await settle();
    expect(text()).not.toContain('Read status not confirmed');
    expect(tileSays('en', 0)).toBeTruthy();
    expect(calls('mark_reply_thread_read')).toBe(0);
    // Found at its own place in the list, never by reading pages from the top.
    expect(p.calls.filter((c) => c.name === 'list_my_reply_threads').every((c) => c.args.p_after_id !== null)).toBe(true);
  });

  // list_my_reply_threads orders threads by (newest reply time, root id)
  // and reads strictly below its cursor, so a reply that lands on the shown
  // thread after the reader reached its newest reply lifts it above the instant
  // the lookup reads from.
  const minutes = (n: number) => new Date(Date.UTC(2026, 11, 12, 12) - n * 60_000).toISOString();
  const visitChoices = () => Object.values((p.visit as { choices: Record<string, string> }).choices);
  async function raceReader(later: (lookup: number) => string | null) {
    const server = manyThreads(230, 215, minutes), target = uuid(215);
    let lookups = 0;
    p.server = (name, args) => {
      if (name === 'list_my_reply_threads' && args.p_after_id) { const at = later(++lookups); if (at) server.reply(target, at); }
      return server(name, args);
    };
    p.demo = true; syncResumeDraftContext(app());
    function DeepReader() { return h('div', null, h(Home), h(Reader, { root: target, landed: target })); }
    screen = await render(h(DemoVisit, { hat: 'steward', view: () => h(DeepReader) })); await settle(); await settle(); await settle(); await settle(); await settle();
    return () => lookups;
  }
  it('1782: a reply that lands during the lookup does not hide the thread; the visit marks only the reply shown', async () => {
    const lookups = await raceReader((n) => n === 1 ? '2026-12-12T12:30:00.000Z' : null);
    expect(lookups()).toBeGreaterThan(1);
    expect(text()).not.toContain('Read status not confirmed');
    expect(visitChoices()).toContainEqual(JSON.stringify(['space-a', minutes(215), `reply-${uuid(215)}-${minutes(215)}`]));
    expect(visitChoices().some((value) => value.includes('12:30:00'))).toBe(false);
    // The newer reply is unread in this visit too.
    expect(tileSays('en', 1)).toBeTruthy();
    expect(calls('mark_reply_thread_read')).toBe(0);
  });
  it('1782: a thread that keeps moving is looked for a bounded number of times, then fails closed', async () => {
    const lookups = await raceReader((n) => `2026-12-12T13:${String(n).padStart(2, '0')}:00.000Z`);
    expect(lookups()).toBeLessThanOrEqual(3);
    expect(text()).toContain('Read status not confirmed');
    expect(visitChoices()).toEqual([]);
    expect(calls('mark_reply_thread_read')).toBe(0);
  });
  it('1791 item 5: a refresh after a failed mark tries the mark again; after it succeeds, refreshes do not', async () => {
    p.markFailed = true; syncResumeDraftContext(app()); screen = await render(h(Reader)); await settle(); await settle();
    expect(calls('mark_reply_thread_read')).toBe(1); expect(text()).toContain('Read status not confirmed');
    p.markFailed = false; await tick(); await settle(); await settle();
    expect(calls('mark_reply_thread_read')).toBe(2); expect(text()).not.toContain('Read status not confirmed');
    await tick(); await settle(); await settle(); await tick(); await settle(); await settle();
    expect(calls('mark_reply_thread_read')).toBe(2);
  });

  it('1782: a demo total that moved during the mark checks is read again, not lowered from the old total', async () => {
    await openDemo();
    await press(exposed(`${THREADS_COPY.en.mark}: Root root-new`)); await settle(); await settle();
    expect(tileSays('en', 1)).toBeTruthy(); expect(text()).toContain(THREADS_COPY.en.count(1));
    // A reply in another thread lands while the visit's mark is being checked.
    let landed = false;
    p.server = (name, args) => { if (!landed && name === 'get_my_reply_thread_page' && args.p_after_id) { landed = true; p.count = 3; } return undefined; };
    await tick(); await settle(); await settle(); await settle();
    expect(landed).toBe(true);
    expect(tileSays('en', 2)).toBeTruthy(); expect(text()).toContain(THREADS_COPY.en.count(2));
    expect(calls('mark_reply_thread_read')).toBe(0);
  });
});
