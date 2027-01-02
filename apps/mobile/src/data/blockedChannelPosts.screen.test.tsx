import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h, Fragment, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

// UX-UNIONGROUND-BLOCKED-PERSONS-CHANNEL-POSTS-STILL-SHOW-20261224 (#15989): the
// real channel screen and channel store for a reader who blocked somebody. Two
// people share one name, so nothing here can pass by matching names.
const backend = vi.hoisted(() => ({ client: null as unknown, blocks: { data: null as unknown, error: null as unknown }, selects: [] as string[], filters: [] as string[] }));
const app = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }));
const told = vi.hoisted(() => ({ screenReader: vi.fn() }));
vi.mock('react-native', async () => {
  const native = (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks;
  return { ...native, AccessibilityInfo: { ...native.AccessibilityInfo, announceForAccessibility: told.screenReader, announceForAccessibilityWithOptions: told.screenReader } };
});
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/ui', async () => ({ ...(await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen,
  Avatar: ({ initials }: { initials: string }) => h('i', null, initials) }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('expo-router', () => ({ useLocalSearchParams: () => ({ id: 'thread-1' }), Redirect: () => null, useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => stubSessionWriter(() => backend.client), getSupabaseClient: () => backend.client }));
const device = vi.hoisted(() => new Map<string, string>());
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device',
  getItemAsync: async (key: string) => device.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { device.set(key, value); },
  deleteItemAsync: async (key: string) => { device.delete(key); },
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', session: { user: { id: 'member-a' } }, organizationID: 'org-1', previewHat: null, authorizedRoles: ['member'], sharedDemoVisit: null, memberLanguage: app.language,
  dashboard: { member: { id: 'member-a', chapterID: 'chapter-1', name: 'Worker A', initials: 'MA', language: app.language } },
  chapterMemberships: [{ chapterID: 'chapter-1', organizationID: 'org-1', selected: true }],
}) }));
vi.mock('./channelControls', async () => {
  const actual = (await vi.importActual('./channelControls')) as typeof import('./channelControls');
  const shared = (await vi.importActual('../lib/channelControlsShared')) as typeof import('../lib/channelControlsShared');
  return { ...actual, useChannelControls: () => ({ controls: shared.UNAVAILABLE_CHANNEL_CONTROLS, live: true, status: 'ready', applySetting: () => undefined, reload: async () => undefined }) };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), error: vi.fn(), impact: vi.fn(), warning: vi.fn() } }));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h(Fragment, null, children), useScreenNameAlreadySpoken: () => ({ duplicate: false }) }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowMessageActions: ({ children, accessibilityLabel }: { children?: ReactNode; accessibilityLabel?: string }) => h('article', { 'aria-label': accessibilityLabel }, children) }));
vi.mock('../components/MessageReactions', () => ({ AddReactionChip: () => null, MessageReactionButton: () => null, MessageReactionPicker: () => null }));
vi.mock('../components/NativeMessageActions', () => ({ NativeMessageActions: () => null }));
vi.mock('../components/ChannelPollCard', () => ({ ChannelPollCard: () => null }));
vi.mock('../components/MessageReplies', () => ({ MessageReplies: () => null, ParentMessageControl: ({ author }: { author?: string }) => h('u', null, `Replying to ${author ?? ''}`), ReplyCountControl: () => null, useMessageReplyCounts: () => ({}) }));
vi.mock('../features/SavedPulseCharts', () => ({ LiveChartMessage: () => null }));
vi.mock('../../../../src/features/learningPeriod/undoneSignal.js', () => ({ announceLearningUndone: vi.fn(), useLearningUndone: () => undefined }));

import { createChannelBackend } from '../testing/channelBackendStandIn';
import { channelsBySpace } from '../lib/catchUp';
import { buildMessageInbox } from '../lib/messageInbox';
import { forgetBlockedPeople, openBlockedPeople } from '../services/blockedPeopleStore';
import { liveChannelStore } from './liveChannels';
import { setMyPeerConversationBlock } from '../services/peerConversations';
import * as channelBlocks from '../../../../src/features/messaging/channelBlocks.js';
import ChannelScreen from '../../app/channel/[id]';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const blocked = id(1), twin = id(2), officer = id(3), steward = id(4);
const SAME_NAME = 'Alex Rivera';
const row = (postID: string, author: string, name: string, body: string, minute: number, extra: Record<string, unknown> = {}) => ({
  id: postID, thread_id: 'thread-1', author_id: author, author_name: name, author_initials: 'AR', author_role: null, body, body_es: null, parent_post_id: null, deleted_at: null,
  mentioned_user_ids: [], created_at: `2026-12-24T12:0${minute}:00.000Z`, ...extra,
});
const posts = () => [
  row('post-twin', twin, SAME_NAME, 'Words of the other Alex', 1),
  row('post-officer', officer, 'Olive Officer', 'An official notice', 2, { written_in_office: true }),
  row('post-steward', steward, 'Sam committee member', 'A Committee writes', 3, { author_role: 'steward', written_in_office: null }),
  row('post-reply', twin, SAME_NAME, 'An answer', 4, { parent_post_id: 'post-blocked' }),
  row('post-blocked', blocked, SAME_NAME, 'Words nobody should see', 5, { body_es: 'Palabras ocultas', mentioned_user_ids: ['member-a'] }),
];
const HIDDEN = /Words nobody should see|Palabras ocultas/;

let screen: Rendered | null = null;
const spoken = () => told.screenReader.mock.calls.map((call) => String((call as unknown[])[0]));
const until = (check: () => void) => vi.waitFor(async () => {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  check();
}, { timeout: 3000, interval: 1 });
const html = () => screen!.container.innerHTML;
const articles = () => Array.from(screen!.container.querySelectorAll('article')).map((node) => node.getAttribute('aria-label'));
const line = (action: string) => getExposed(screen!.container, action);
const channel = () => liveChannelStore.channel('thread-1')!;
async function open() {
  screen = await render(h(ChannelScreen));
  await until(() => expect(html()).toContain('A Committee writes'));
}

const space = (spaceID: string, name: string) => ({ id: spaceID, chapter_id: 'chapter-a', name, description: 'Safety talk', visibility: 'chapter', archived_at: null });
const thread = (threadID: string, spaceID: string, title: string) => ({ id: threadID, space_id: spaceID, title, status: 'open', created_at: '2026-12-24T11:00:00.000Z', pinned_at: null });
function serve(chapterPosts: Record<string, unknown>[], quiet = false) {
  const stand = createChannelBackend({
    chapter_spaces: [space('space-1', 'Safety'), ...(quiet ? [space('space-2', 'Quiet')] : [])],
    chapter_threads: [thread('thread-1', 'space-1', 'Night shift'), ...(quiet ? [thread('thread-2', 'space-2', 'Older talk')] : [])],
    chapter_thread_posts: chapterPosts,
  });
  backend.client = { ...stand.client,
    from: (table: string) => {
      const query = stand.client.from(table);
      const { select, or } = query;
      return Object.assign(query, {
        select: (...args: unknown[]) => { if (table === 'chapter_thread_posts') backend.selects.push(String(args[0])); return (select as (...a: unknown[]) => typeof query)(...args); },
        or: (...args: unknown[]) => { backend.filters.push(String(args[0])); return (or as (...a: unknown[]) => typeof query)(...args); },
      });
    },
    // The server names the open chapter with every list.
    rpc: async (name: string) => (name === 'get_my_channel_blocks'
      ? { ...backend.blocks, data: backend.blocks.data ? { chapterId: 'chapter-a', ...(backend.blocks.data as object) } : null } : { data: null, error: null }) };
}
beforeEach(() => {
  backend.selects.length = 0;
  backend.filters.length = 0;
  backend.blocks = { data: { people: [blocked, officer, steward], official: [] }, error: null };
  serve(posts());
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); app.language = 'en'; });

describe.each<'ios' | 'android'>(['ios', 'android'])('a channel for a reader who blocked somebody, on %s', (os) => {
  beforeEach(() => { setPlatform(os); });

  it.each<['en' | 'es', string, string, string]>([['en', 'You blocked this person. Show post', 'You blocked this person. Hide post', 'Words nobody should see'],
    ['es', 'Bloqueaste a esta persona. Mostrar publicación', 'Bloqueaste a esta persona. Ocultar publicación', 'Palabras ocultas']])('keeps the post as one line that opens it for this visit (%s)', async (language, show, hide, words) => {
    app.language = language;
    await open();
    expect(html()).not.toMatch(HIDDEN);
    expect(articles()).toEqual([`${SAME_NAME}: Words of the other Alex`, 'Olive Officer: An official notice', 'Sam committee member: A Committee writes', `${SAME_NAME}: An answer`]);
    // The line names nobody, for a screen reader either, and neither does a reply to that post.
    expect(line(show).textContent).toBe(show);
    expect(html()).toContain('Replying to </u>');

    await press(line(show));
    expect(articles().at(-1)).toBe(`${SAME_NAME}: ${words}`);
    expect(line(hide).getAttribute('aria-expanded')).toBe('true');
    await press(line(hide));
    expect(html()).not.toMatch(HIDDEN);

    await press(line(show));
    await screen!.unmount();
    await open();
    expect(html()).not.toMatch(HIDDEN);
  });

  it('counts, previews and catches up without it', async () => {
    // The store alone: an open channel marks itself read.
    liveChannelStore.acquire();
    await until(() => expect(liveChannelStore.channels()).toHaveLength(1));
    const inbox = () => buildMessageInbox([], liveChannelStore.channels())[0]!;
    // Top-level posts by others: the other Alex, the officer and the Steward.
    expect(channel().unread).toBe(3);
    expect(inbox().preview).toBe('An answer');
    expect(channelsBySpace(liveChannelStore.channels())[0]!.messages.every((message) => !HIDDEN.test(message.body) || message.withheld)).toBe(true);
    expect(channel().messages.at(-1)).toMatchObject({ author: '', initials: '', body: '', bodyEs: null, mentionsMe: undefined });
    expect(channel().messages.some((message) => message.mentionsMe)).toBe(false);

    backend.blocks = { data: { people: [], official: [] }, error: null };
    liveChannelStore.blocksChanged();
    await until(() => expect(channel().unread).toBe(4));
    expect(inbox().preview).toBe('Words nobody should see');
    liveChannelStore.release();
  });

  it('brings the post back at once when the block ends', async () => {
    await open();
    backend.blocks = { data: { people: [], official: [] }, error: null };
    await act(async () => { liveChannelStore.blocksChanged(); });
    await until(() => expect(articles().at(-1)).toBe(`${SAME_NAME}: Words nobody should see`));
  });

  it('keeps what it knew when a later read of the list fails', async () => {
    await open();
    backend.blocks = { data: null, error: { code: '57014', message: 'timeout' } };
    await act(async () => { await liveChannelStore.refresh(); });
    expect(html()).not.toMatch(HIDDEN);
  });

  // Monday's build can reach people before 20261221077900 is on the server.
  it.each<['en' | 'es', string]>([['en', 'Words nobody should see'], ['es', 'Palabras ocultas']])('behaves as the app before it on a server without the function (%s)', async (language, words) => {
    app.language = language;
    backend.blocks = { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.get_my_channel_blocks' } };
    const rpc = vi.spyOn(backend.client as { rpc: (name: string) => Promise<unknown> }, 'rpc');
    const asked = () => rpc.mock.calls.filter(([name]) => name === 'get_my_channel_blocks').length;
    // Counted and previewed as before, before anybody opens the channel.
    liveChannelStore.acquire();
    await until(() => expect(liveChannelStore.channels()).toHaveLength(1));
    const same = () => {
      expect(channel().unread).toBe(4);
      expect(buildMessageInbox([], liveChannelStore.channels())[0]!.preview).toBe('Words nobody should see');
      expect(channel().messages.map((message) => [message.author, message.body, message.withheld])).toEqual(posts().map((post) => [post.author_name, post.body, undefined]));
      expect(channel().messages.at(-1)).toMatchObject({ initials: 'AR', bodyEs: 'Palabras ocultas', mentionsMe: true });
    };
    same();
    // The function is asked for once; no other request differs from the app before.
    await act(async () => { await liveChannelStore.refresh(); });
    expect(asked()).toBe(1);
    expect(new Set(backend.selects)).toEqual(new Set(['id,thread_id,author_id,body,body_es,author_name,author_initials,author_role,created_at,parent_post_id,mentioned_user_ids,removed_at,chapter_threads!inner(id,space_id,chapter_spaces!inner(archived_at)),chapter_channel_polls!chapter_channel_polls_post_id_fkey(id,space_id,question,closes_at)']));
    expect(backend.filters).toEqual([]);
    // A block made there changes nothing in the channel, and neither does a return to the app.
    await act(async () => { liveChannelStore.blocksChanged(); });
    await until(same);
    await act(async () => { liveChannelStore.resetForSession(); });
    await until(() => { expect(liveChannelStore.channels()).toHaveLength(1); same(); });
    liveChannelStore.release();

    await open();
    expect(articles()).toHaveLength(5);
    expect(articles().at(-1)).toBe(`${SAME_NAME}: ${words}`);
    expect(html()).toContain(`Replying to ${SAME_NAME}`);
    expect(html()).not.toMatch(/You blocked this person|Bloqueaste a esta persona/);
    expect(screen!.container.querySelector('[role=alert]')).toBeNull();
  });

  it('reads office stamps before the first block but never asks an old server for the column', async () => {
    await open();
    expect(backend.selects[0]).toContain('written_in_office');
    await screen!.unmount(); screen = null;
    backend.selects.length = 0;
    backend.blocks = { data: { people: [], official: [] }, error: null };
    await open();
    expect(backend.selects[0]).toContain('written_in_office');
    await screen!.unmount(); screen = null;
    backend.selects.length = 0;
    backend.blocks = { data: null, error: { code: 'PGRST202' } };
    await open();
    expect(backend.selects.join()).not.toContain('written_in_office');
  });
});


// What a review of this change found: the list must hold through a return to
// the app, a late answer and a server that gets the function in the meantime.
describe('the list of blocked people, when a read goes wrong', () => {
  const failed = { data: null, error: { code: '57014', message: 'timeout' } };
  const shown = () => channel().messages.some((message) => HIDDEN.test(message.body));
  const loaded = () => vi.waitFor(() => expect(liveChannelStore.channels()).toHaveLength(1));
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true }); liveChannelStore.acquire(); });
  afterEach(() => { liveChannelStore.release(); vi.useRealTimers(); });

  it('keeps the last good list when the app comes back and the first read fails, and asks again', async () => {
    await loaded();
    const good = backend.blocks;
    backend.blocks = failed;
    liveChannelStore.resetForSession();
    await loaded();
    expect(shown()).toBe(false);
    // The next answer counts again: here the block has ended.
    backend.blocks = { data: { ...(good.data as object), people: [] }, error: null };
    await vi.advanceTimersByTimeAsync(5_100);
    await vi.waitFor(() => expect(shown()).toBe(true));
  });

  it('asks again on its own when the very first read fails, a few times at most', async () => {
    liveChannelStore.release();
    const rpc = vi.spyOn(backend.client as { rpc: (name: string) => Promise<unknown> }, 'rpc');
    const asked = () => rpc.mock.calls.filter(([name]) => name === 'get_my_channel_blocks').length;
    backend.blocks = failed;
    liveChannelStore.acquire();
    await loaded();
    for (let round = 0; round < 8; round += 1) await vi.advanceTimersByTimeAsync(5_100);
    expect(asked()).toBe(4);
  });

  it('asks the server again at a block, also when it had no such function before', async () => {
    const good = backend.blocks;
    backend.blocks = { data: null, error: { code: 'PGRST202', message: 'missing' } };
    liveChannelStore.resetForSession();
    await loaded();
    expect(shown()).toBe(true);
    backend.blocks = good;
    liveChannelStore.blocksChanged();
    await vi.waitFor(() => expect(shown()).toBe(false));
  });

  it('still follows a block when a reaction retires the refresh on its way', async () => {
    const good = backend.blocks;
    backend.blocks = { data: { people: [], official: [] }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    expect(shown()).toBe(true);
    backend.blocks = good;
    liveChannelStore.blocksChanged();
    liveChannelStore.acceptConfirmedActions('thread-1', 'post-twin', []);
    await vi.advanceTimersByTimeAsync(500);
    await vi.waitFor(() => expect(shown()).toBe(false));
  });

  it.each([['only the list', false], ['every read', true]])('takes the posts away at once at a block, when %s fails right after it', async (_what, everything) => {
    backend.blocks = { data: { people: [], official: [] }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    expect(shown()).toBe(true);
    backend.blocks = failed;
    if (everything) (backend.client as { from: unknown }).from = () => { throw new TypeError('Network request failed'); };
    liveChannelStore.blocksChanged(blocked);
    // Before any answer, and after the failed ones.
    expect(shown()).toBe(false);
    expect(channel().messages.at(-1)).toMatchObject({ author: '', body: '' });
    expect(buildMessageInbox([], liveChannelStore.channels())[0]!.preview).toBe('An answer');
    for (let round = 0; round < 5; round += 1) await vi.advanceTimersByTimeAsync(5_100);
    expect(shown()).toBe(false);
    if (!everything) {
      // A page of earlier posts an open screen already holds goes with them.
      backend.blocks = { data: { people: [], official: [] }, error: null };
      liveChannelStore.resetForSession();
      await loaded();
      await liveChannelStore.earlierPosts('thread-1', { createdAt: '2026-12-25T00:00:00.000Z', id: 'z' });
      expect(liveChannelStore.earlierWithheld('post-blocked')).toBe(false);
      liveChannelStore.blocksChanged(blocked);
      expect(['post-blocked', 'post-twin', 'post-steward'].map((postID) => liveChannelStore.earlierWithheld(postID))).toEqual([true, false, false]);
    }
    // The other person of the same name and the Steward keep theirs.
    expect(channel().messages.filter((message) => message.withheld)).toHaveLength(1);
  });

  it('keeps only the legacy and stamped official posts across an offline block, unblock and reblock', async () => {
    serve([
      row('legacy', officer, 'Olive', 'Legacy', 1, { written_in_office: null }),
      row('personal', officer, 'Olive', 'Private', 2, { written_in_office: false, author_role: 'steward' }),
      row('official', officer, 'Olive', 'Stamped', 3, { written_in_office: true }),
      row('removed', officer, 'Olive', 'Gone', 4, { removed_at: '2026-12-24T12:06:00Z' }),
    ]);
    backend.blocks = { data: { people: [], official: [], chapterId: 'chapter-a' }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    const client = backend.client as { from: unknown; rpc: (name: string) => Promise<unknown> };
    client.from = () => { throw new TypeError('Network request failed'); };
    const change = async (block: boolean, extra: Record<string, unknown>) => {
      client.rpc = async (name) => name === 'set_peer_conversation_block'
        ? { data: { id: 'peer', state: block ? 'blocked_by_viewer' : 'open', blockedId: block ? officer : null, ...extra }, error: null }
        : failed;
      await setMyPeerConversationBlock(null, 'peer', block, { chapterID: 'chapter-a', current: () => true });
      await vi.advanceTimersByTimeAsync(10);
    };
    const bodies = () => channel().messages.map((message) => message.body);
    await change(true, { blockedId: null, blockedOfficialId: officer, chapterId: 'chapter-a' });
    expect(bodies()).toEqual(['Legacy', '', 'Stamped', '']);
    expect(channel().unread).toBe(2);
    expect(channel().messages.at(-1)?.withheld).toBeUndefined();
    await change(false, { unblockedId: officer });
    expect(bodies()).toEqual(['Legacy', 'Private', 'Stamped', '']);
    for (const extra of [{}, { blockedId: null, blockedOfficialId: officer, chapterId: 'chapter-b' }, { blockedOfficialId: 'true', chapterId: 'chapter-a' }]) {
      await change(true, extra);
      expect(bodies()).toEqual(['', '', 'Stamped', '']);
      expect(channel().unread).toBe(1);
      await change(false, { unblockedId: officer });
    }
  });

  it.each(['timeout', 'confirmed', 'revoked'])('resumes only the current login’s office after a %s list read', async (result) => {
    serve([
      row('legacy', officer, 'Olive', 'Legacy', 1, { written_in_office: null }),
      row('personal', officer, 'Olive', 'Private', 2, { written_in_office: false }),
    ]);
    backend.blocks = { data: { people: [], official: [] }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    const client = backend.client as { rpc: (name: string) => Promise<unknown> };
    client.rpc = async (name) => name === 'set_peer_conversation_block'
      ? { data: { id: 'peer', state: 'blocked_by_viewer', blockedId: null, blockedOfficialId: officer, chapterId: 'chapter-a' }, error: null }
      : failed;
    let sameLogin = true;
    await setMyPeerConversationBlock(null, 'peer', true, { chapterID: 'chapter-a', current: () => sameLogin });
    if (result !== 'timeout') {
      // The companion list reader supplies the caller's chapter (#16472).
      const list = { people: [officer], official: result === 'confirmed' ? [officer] : [], chapterId: 'chapter-a' };
      const read = vi.spyOn(channelBlocks, 'loadChannelBlocks').mockResolvedValueOnce(list);
      try { await liveChannelStore.refresh(); } finally { read.mockRestore(); }
    }
    liveChannelStore.resetForSession();
    await loaded();
    expect(channel().messages.map((message) => message.body)).toEqual([result === 'revoked' ? '' : 'Legacy', '']);
    expect(channel().unread).toBe(result === 'revoked' ? 0 : 1);
    liveChannelStore.resetForSession();
    sameLogin = false;
    await loaded();
    expect(channel().messages.map((message) => message.body)).toEqual(['', '']);
  });

  // #16486: every return to the app clears the channels; the officers came from an ordinary read.
  it.each([['the same login', id(7), 'Legacy'], ['another login', id(8), '']])('comes back with %s while the list fails', async (_what, next, body) => {
    const token = (login: string) => `x.${Buffer.from(JSON.stringify({ session_id: login })).toString('base64url')}.x`;
    const signedInAs = (login: string) => {
      const client = backend.client as ReturnType<typeof createChannelBackend>['client'];
      client.auth.getSession = (async () => ({ data: { session: { user: { id: 'member-a' }, access_token: token(login) } } })) as typeof client.auth.getSession;
    };
    serve([row('legacy', officer, 'Olive', 'Legacy', 1, { written_in_office: null }), row('personal', officer, 'Olive', 'Private', 2, { written_in_office: false })]);
    backend.blocks = { data: { people: [officer], official: [officer], chapterId: 'chapter-a' }, error: null };
    signedInAs(id(7));
    liveChannelStore.resetForSession();
    await loaded();
    expect(channel().messages.map((message) => message.body)).toEqual(['Legacy', '']);
    backend.blocks = failed;
    signedInAs(next);
    liveChannelStore.resetForSession();
    await loaded();
    expect(channel().messages.map((message) => message.body)).toEqual([body, '']);
    expect(channel().unread).toBe(body ? 1 : 0);
  });

  // The load every case starts with has a list of its own; opening the account writes it.
  const emptyPhone = async () => {
    await vi.advanceTimersByTimeAsync(50);
    await openBlockedPeople('member-a', 'org-1');
    await vi.advanceTimersByTimeAsync(50);
    device.clear();
  };
  // The app first knows only the account, and the union a moment later.
  const accountOnly = async () => {
    vi.resetModules();
    const store = await import('../services/blockedPeopleStore');
    await store.openBlockedPeople('member-a', null);
    return { store, live: (await import('./liveChannels')).liveChannelStore };
  };
  const newStart = async (union = 'org-1') => {
    const { store, live } = await accountOnly();
    await store.openBlockedPeople('member-a', union);
    return live;
  };
  // #16465: a new start of the app knows nothing but what this phone kept.
  it.each([['the same login', id(7), 'Legacy'], ['another login', id(8), '']])('starts again with %s while the list fails, and shows no words of a blocked person', async (_what, next, body) => {
    const signedInAs = (login: string) => {
      const token = `x.${Buffer.from(JSON.stringify({ session_id: login })).toString('base64url')}.x`;
      const client = backend.client as ReturnType<typeof createChannelBackend>['client'];
      client.auth.getSession = (async () => ({ data: { session: { user: { id: 'member-a' }, access_token: token } } })) as typeof client.auth.getSession;
    };
    await emptyPhone();
    serve([row('words', blocked, SAME_NAME, 'Words nobody should see', 1), row('legacy', officer, 'Olive', 'Legacy', 2, { written_in_office: null })]);
    backend.blocks = { data: { people: [blocked, officer], official: [officer], chapterId: 'chapter-a' }, error: null };
    signedInAs(id(7));
    liveChannelStore.resetForSession();
    await loaded();
    await vi.advanceTimersByTimeAsync(50);
    // Account ids only: no name and no words.
    expect([...device.values()].join()).toContain(blocked);
    expect([...device.values()].join()).not.toMatch(/Alex|Olive|Words|Legacy/);
    liveChannelStore.release();
    const started = await newStart();
    backend.blocks = failed;
    signedInAs(next);
    started.acquire();
    await vi.waitFor(() => expect(started.status()).toBe('ready'));
    expect(started.channel('thread-1')!.messages.map((message) => message.body)).toEqual(['', body]);
    // In another sign-in the officer's notice is away, so the channel says that the list was not read.
    expect(started.blockedPeopleUnknown()).toBe(!body);
    started.release();
  });

  const signIn = (login: string) => {
    const token = `x.${Buffer.from(JSON.stringify({ session_id: login })).toString('base64url')}.x`;
    const client = backend.client as ReturnType<typeof createChannelBackend>['client'];
    client.auth.getSession = (async () => ({ data: { session: { user: { id: 'member-a' }, access_token: token } } })) as typeof client.auth.getSession;
  };
  // The private chat can be open before the channels have read any list.
  const words = [row('first', blocked, SAME_NAME, 'Blocked long ago', 1), row('second', twin, SAME_NAME, 'Blocked long ago too', 2), row('third', steward, 'Sam committee member', 'Blocked just now', 3)];
  it.each<[string, boolean, 'block' | 'unblock', string[], string[], boolean]>([
    ['a block, with a kept list', true, 'block', ['', '', ''], [blocked, twin, steward], false],
    ['an unblock, with a kept list', true, 'unblock', ['', 'Blocked long ago too', 'Blocked just now'], [blocked], false],
    ['a block, with nothing kept', false, 'block', ['Blocked long ago', 'Blocked long ago too', ''], [steward], true],
    ['an unblock, with nothing kept', false, 'unblock', ['Blocked long ago', 'Blocked long ago too', 'Blocked just now'], [], true],
  ])('changes one person before any list was read: %s', async (_what, listed, press2, shown, stored, unknown) => {
    await emptyPhone();
    serve(words);
    signIn(id(7));
    if (listed) {
      backend.blocks = { data: { people: [blocked, twin], official: [] }, error: null };
      liveChannelStore.resetForSession();
      await loaded();
      await vi.advanceTimersByTimeAsync(50);
    }
    liveChannelStore.release();
    const started = await newStart();
    backend.blocks = failed;
    if (press2 === 'block') started.blocksChanged(steward, 'member-a');
    else started.blocksChanged(null, 'member-a', { unblockedID: twin });
    await vi.advanceTimersByTimeAsync(50);
    for (const person of [blocked, twin, steward]) expect([...device.values()].join().includes(person)).toBe(stored.includes(person));
    const says = (store: typeof liveChannelStore) => [store.channel('thread-1')!.messages.map((message) => message.body), store.blockedPeopleUnknown()];
    // In this run, after coming back to the app, and at the next start.
    started.acquire();
    await vi.waitFor(() => expect(started.status()).toBe('ready'));
    expect(says(started)).toEqual([shown, unknown]);
    started.resetForSession();
    await vi.waitFor(() => expect(started.status()).toBe('ready'));
    expect(says(started)).toEqual([shown, unknown]);
    started.release();
    const again = await newStart();
    again.acquire();
    await vi.waitFor(() => expect(again.status()).toBe('ready'));
    expect(says(again)).toEqual([shown, unknown]);
    // The server's list wins, also a shorter one.
    backend.blocks = { data: { people: [twin], official: [] }, error: null };
    await again.refresh();
    await vi.advanceTimersByTimeAsync(50);
    expect(says(again)).toEqual([['Blocked long ago', '', 'Blocked just now'], false]);
    expect([...device.values()].join()).toContain(twin);
    expect([...device.values()].join()).not.toContain(blocked);
    again.release();
    liveChannelStore.acquire();
  });

  // The tab bar reads the channels before the app knows the union.
  it.each<['soon' | 'late']>([['soon'], ['late']])('shows no words of a blocked person at a start whose union is known %s, and keeps the first list', async (when) => {
    await emptyPhone();
    liveChannelStore.release();
    serve([row('words', blocked, SAME_NAME, 'Words nobody should see', 1)]);
    signIn(id(7));
    backend.blocks = { data: { people: [blocked], official: [] }, error: null };
    const first = await accountOnly();
    first.live.acquire();
    await vi.waitFor(() => expect(first.live.status()).toBe('ready'));
    expect(device.size).toBe(0);
    await first.store.openBlockedPeople('member-a', 'org-1');
    await vi.advanceTimersByTimeAsync(50);
    expect([...device.values()].join()).toContain(blocked);
    first.live.release();

    const second = await accountOnly();
    const seen: string[] = [];
    second.live.subscribe(() => { seen.push(...(second.live.channel('thread-1')?.messages.map((message) => message.body) ?? [])); });
    backend.blocks = failed;
    second.live.acquire();
    await vi.advanceTimersByTimeAsync(when === 'soon' ? 500 : 3_100);
    if (when === 'late') {
      // The wait is over: the posts show, and the channel says why that can be.
      await vi.waitFor(() => expect(second.live.status()).toBe('ready'));
      expect(second.live.blockedPeopleUnknown()).toBe(true);
      seen.length = 0;
    }
    await second.store.openBlockedPeople('member-a', 'org-1');
    await vi.waitFor(() => expect([second.live.status(), second.live.blockedPeopleUnknown()]).toEqual(['ready', false]));
    expect(second.live.channel('thread-1')!.messages.map((message) => message.body)).toEqual(['']);
    if (when === 'soon') expect(seen.join()).not.toMatch(HIDDEN);
    second.live.release();
    liveChannelStore.acquire();
  });

  it('hides somebody blocked in one union at a start in another one, whose list was kept before', async () => {
    await emptyPhone();
    liveChannelStore.release();
    serve(words);
    backend.blocks = { data: { people: [blocked], official: [] }, error: null };
    const second = await newStart('org-2');
    second.acquire();
    await vi.waitFor(() => expect(second.status()).toBe('ready'));
    second.release();
    const first = await newStart('org-1');
    first.acquire();
    await vi.waitFor(() => expect(first.status()).toBe('ready'));
    backend.blocks = { data: { people: [blocked, steward], official: [] }, error: null };
    first.blocksChanged(steward, 'member-a');
    await vi.advanceTimersByTimeAsync(50);
    first.release();
    backend.blocks = failed;
    const again = await newStart('org-2');
    again.acquire();
    await vi.waitFor(() => expect(again.status()).toBe('ready'));
    expect(again.channel('thread-1')!.messages.map((message) => message.body)).toEqual(['', 'Blocked long ago too', '']);
    // Whether that person holds an office here is not known, so the channel says that the list was not read.
    expect(again.blockedPeopleUnknown()).toBe(true);
    again.release();
    // A union that was never open on this phone uses the same people.
    const third = await newStart('org-3');
    third.acquire();
    await vi.waitFor(() => expect(third.status()).toBe('ready'));
    expect([third.channel('thread-1')!.messages.map((message) => message.body), third.blockedPeopleUnknown()]).toEqual([['', 'Blocked long ago too', ''], true]);
    third.release();
    liveChannelStore.acquire();
  });

  // Review bot on #16809: only the returned list lost the office of an earlier sign-in, not the known one.
  it('never counts an office of an earlier sign-in again after another block', async () => {
    const signedInAs = (login: string) => {
      const token = `x.${Buffer.from(JSON.stringify({ session_id: login })).toString('base64url')}.x`;
      const client = backend.client as ReturnType<typeof createChannelBackend>['client'];
      client.auth.getSession = (async () => ({ data: { session: { user: { id: 'member-a' }, access_token: token } } })) as typeof client.auth.getSession;
    };
    serve([row('legacy', officer, 'Olive', 'Legacy', 1, { written_in_office: null }), row('other', blocked, SAME_NAME, 'Words nobody should see', 2)]);
    backend.blocks = { data: { people: [officer], official: [officer], chapterId: 'chapter-a' }, error: null };
    signedInAs(id(7));
    liveChannelStore.resetForSession();
    await loaded();
    const bodies = () => channel().messages.map((message) => message.body);
    await vi.waitFor(() => expect(bodies()).toEqual(['Legacy', 'Words nobody should see']));
    backend.blocks = failed;
    signedInAs(id(8));
    await liveChannelStore.refresh();
    expect(bodies()).toEqual(['', 'Words nobody should see']);
    // The whole read after the next answers fails too, so what they left behind decides an earlier page.
    const client = backend.client as ReturnType<typeof createChannelBackend>['client'];
    const from = client.from;
    const earlier = async (receipt: () => void) => {
      client.from = (table) => { if (table === 'chapter_spaces') throw new TypeError('Network request failed'); return from(table); };
      receipt();
      await vi.advanceTimersByTimeAsync(50);
      client.from = from;
      const page = await liveChannelStore.earlierPosts('thread-1', { createdAt: '2026-12-25T00:00:00.000Z', id: 'z' });
      return page.messages.map((message) => message.body);
    };
    expect(await earlier(() => { liveChannelStore.blocksChanged(blocked, 'member-a', { login: id(8) }); })).toEqual(['', '']);
    expect(await earlier(() => { liveChannelStore.blocksChanged(null, 'member-a', { unblockedID: blocked, login: id(8) }); })).toEqual(['', 'Words nobody should see']);
  });

  it('says that the list is not whole also when a kept office belongs to another campaign', async () => {
    await emptyPhone();
    liveChannelStore.release();
    serve(words);
    const many = Array.from({ length: 45 }, (_unused, n) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`);
    const { store } = await accountOnly();
    await store.openBlockedPeople('member-a', 'org-1');
    await store.keepBlockedPeople('member-a', { people: [...many, blocked], official: [blocked], chapterId: 'chapter-elsewhere', login: id(7) });
    backend.blocks = failed;
    const client = backend.client as ReturnType<typeof createChannelBackend>['client'];
    const token = `x.${Buffer.from(JSON.stringify({ session_id: id(7) })).toString('base64url')}.x`;
    client.auth.getSession = (async () => ({ data: { session: { user: { id: 'member-a' }, access_token: token } } })) as typeof client.auth.getSession;
    const started = await newStart();
    started.acquire();
    await vi.waitFor(() => expect(started.status()).toBe('ready'));
    expect(started.channel('thread-1')!.messages.map((message) => message.body)).toEqual(['', 'Blocked long ago too', 'Blocked just now']);
    expect(started.blockedPeopleUnknown()).toBe(true);
    started.release();
    liveChannelStore.acquire();
  });

  // #16833: people lent to a union without a list took the office away in the next union, and a list
  // read in another chapter counted as whole.
  it.each<[string, boolean]>([['people lent to the union before', true], ['a list read in the union before', false]])('keeps an office known here after a change of union with %s', async (_what, lent) => {
    await emptyPhone();
    liveChannelStore.release();
    serve([row('legacy', officer, 'Olive', 'Legacy', 1, { written_in_office: null }), row('other', steward, 'Sam', 'Blocked just now', 2)]);
    const token = `x.${Buffer.from(JSON.stringify({ session_id: id(7) })).toString('base64url')}.x`;
    const client = backend.client as ReturnType<typeof createChannelBackend>['client'];
    client.auth.getSession = (async () => ({ data: { session: { user: { id: 'member-a' }, access_token: token } } })) as typeof client.auth.getSession;
    const { store, live } = await accountOnly();
    await store.openBlockedPeople('member-a', 'org-1');
    await store.keepBlockedPeople('member-a', { people: [officer], official: [officer], chapterId: 'chapter-a', login: id(7) });
    const says = () => [live.channel('thread-1')!.messages.map((message) => message.body), live.blockedPeopleUnknown()];
    backend.blocks = lent ? failed : { data: { people: [officer], official: [], chapterId: 'chapter-b' }, error: null };
    await store.openBlockedPeople('member-a', 'org-2');
    live.acquire();
    await vi.waitFor(() => expect(live.status()).toBe('ready'));
    await vi.advanceTimersByTimeAsync(50);
    expect(says()).toEqual([['', 'Blocked just now'], lent]);
    backend.blocks = failed;
    await store.openBlockedPeople('member-a', 'org-1');
    if (!lent) {
      // Nobody asked this phone's copy yet: the officer's notice is away, and the channel says that the list was not read.
      await live.refresh();
      expect(says()).toEqual([['', 'Blocked just now'], true]);
      live.blocksChanged(steward, 'member-a', { login: id(7) });
      await vi.advanceTimersByTimeAsync(50);
    }
    await live.refresh();
    expect(says()).toEqual([['Legacy', lent ? 'Blocked just now' : ''], false]);
    live.release();
    liveChannelStore.acquire();
  });

  it('says that the list could not be read only after a read has failed, not while one is on its way', async () => {
    backend.blocks = { data: null, error: { code: 'PGRST202', message: 'missing' } };
    liveChannelStore.resetForSession();
    await loaded();
    await open();
    told.screenReader.mockClear();
    const gate = Promise.withResolvers<{ data: null; error: { code: string; message: string } }>();
    const client = backend.client as { rpc: (name: string) => Promise<unknown> };
    client.rpc = (name) => (name === 'get_my_channel_blocks' ? gate.promise : Promise.resolve({ data: null, error: null }));
    await act(async () => { liveChannelStore.blocksChanged(blocked, 'member-a'); await vi.advanceTimersByTimeAsync(100); });
    expect(html()).not.toContain('We could not read your list');
    expect(spoken().join()).not.toContain('We could not read your list');
    gate.resolve(failed);
    await until(() => expect(html()).toContain('We could not read your list'));
    await until(() => expect(spoken().filter((words) => words.startsWith('We could not read your list'))).toHaveLength(1));
  });

  // Four rare orders of #16797, all while the list cannot be read: a list whose offices are unknown here is not whole.
  it('says so after an officer is blocked in another campaign than the list was read in, also at the next start', async () => {
    await emptyPhone();
    serve([row('legacy', officer, 'Olive', 'Legacy', 1, { written_in_office: null }), row('third', steward, 'Sam', 'Blocked just now', 2, { written_in_office: null })]);
    signIn(id(7));
    backend.blocks = { data: { people: [officer], official: [officer], chapterId: 'chapter-b' }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    await vi.advanceTimersByTimeAsync(50);
    backend.blocks = failed;
    // Before any read of this chapter has failed.
    liveChannelStore.blocksChanged(steward, 'member-a', { officialChapterID: 'chapter-a', loginCurrent: () => true, login: id(7) });
    await vi.waitFor(() => expect(liveChannelStore.blockedPeopleUnknown()).toBe(true));
    const bodies = (store: typeof liveChannelStore) => store.channel('thread-1')!.messages.map((message) => message.body);
    expect(bodies(liveChannelStore)).toEqual(['', 'Blocked just now']);
    await vi.advanceTimersByTimeAsync(50);
    liveChannelStore.release();
    const again = await newStart();
    again.acquire();
    await vi.waitFor(() => expect(again.status()).toBe('ready'));
    expect([bodies(again), again.blockedPeopleUnknown()]).toEqual([['', 'Blocked just now'], true]);
    again.release();
    liveChannelStore.acquire();
  });

  it('leaves the offices kept for the open union alone when somebody is blocked before its first read', async () => {
    await emptyPhone();
    liveChannelStore.release();
    serve([row('legacy', officer, 'Olive', 'Legacy', 1, { written_in_office: null }), row('third', steward, 'Sam', 'Blocked just now', 2, { written_in_office: null })]);
    signIn(id(7));
    const { store, live } = await accountOnly();
    await store.openBlockedPeople('member-a', 'org-1');
    await store.keepBlockedPeople('member-a', { people: [officer], official: [officer], chapterId: 'chapter-a', login: id(7) });
    await store.openBlockedPeople('member-a', 'org-2');
    backend.blocks = { data: { people: [officer], official: [], chapterId: 'chapter-b' }, error: null };
    live.acquire();
    await vi.waitFor(() => expect(live.status()).toBe('ready'));
    await vi.advanceTimersByTimeAsync(50);
    backend.blocks = failed;
    await store.openBlockedPeople('member-a', 'org-1');
    live.blocksChanged(steward, 'member-a', { login: id(7) });
    await vi.advanceTimersByTimeAsync(50);
    live.release();
    expect(await store.readBlockedPeople('member-a')).toMatchObject({ people: [officer, steward], official: [officer], chapterId: 'chapter-a' });
    liveChannelStore.acquire();
  });

  it.each<[string, Record<string, unknown>, string, boolean]>([
    ['nobody in office, in another sign-in', { people: [blocked], official: [], chapterId: 'chapter-a' }, id(8), false],
    ['no campaign named', { people: [blocked], official: [], chapterId: null }, id(7), true],
    ['nobody blocked and no campaign named', { people: [], official: [], chapterId: null }, id(7), false],
  ])('knows whether a list is whole: %s', async (_what, data, login, unknown) => {
    await emptyPhone();
    liveChannelStore.release();
    serve([row('words', blocked, SAME_NAME, 'Words nobody should see', 1)]);
    signIn(id(7));
    backend.blocks = { data, error: null };
    // A module of its own: nothing an earlier case said about a sign-in is left.
    const started = await newStart();
    started.acquire();
    await vi.waitFor(() => expect(started.status()).toBe('ready'));
    backend.blocks = failed;
    signIn(login);
    await started.refresh();
    expect(started.blockedPeopleUnknown()).toBe(unknown);
    expect(started.channel('thread-1')!.messages.map((message) => message.body)).toEqual([(data.people as string[]).length ? '' : 'Words nobody should see']);
    started.release();
    liveChannelStore.acquire();
  });

  it.each<[string, string[], string[], string | undefined, boolean]>([
    ['the first block ever leaves a whole list', [], [], undefined, false],
    ['a block in another sign-in, with an officer in the list', [officer], [officer], undefined, true],
    ['a block in another sign-in, with nobody in office', [officer], [], undefined, false],
    ['the first block ever, of an officer in another campaign than the list', [], [], 'chapter-a', false],
  ])('keeps for the next start whether the list is whole: %s', async (_what, people, official, officeIn, unknown) => {
    await emptyPhone();
    liveChannelStore.release();
    serve([row('words', blocked, SAME_NAME, 'Words nobody should see', 1), row('legacy', officer, 'Olive', 'Legacy', 2, { written_in_office: null })]);
    signIn(id(7));
    backend.blocks = { data: { people, official, chapterId: officeIn ? 'chapter-b' : 'chapter-a' }, error: null };
    const first = await newStart();
    first.acquire();
    await vi.waitFor(() => expect(first.status()).toBe('ready'));
    await vi.advanceTimersByTimeAsync(50);
    backend.blocks = failed;
    signIn(id(8));
    // The answer comes before any read in the new sign-in.
    first.blocksChanged(blocked, 'member-a', { login: id(8), ...(officeIn ? { officialChapterID: officeIn, loginCurrent: () => true } : {}) });
    await vi.waitFor(() => expect(first.status()).toBe('ready'));
    await vi.advanceTimersByTimeAsync(50);
    expect(first.blockedPeopleUnknown()).toBe(unknown);
    first.release();
    const again = await newStart();
    again.acquire();
    await vi.waitFor(() => expect(again.status()).toBe('ready'));
    expect(again.blockedPeopleUnknown()).toBe(unknown);
    expect(again.channel('thread-1')!.messages.map((message) => message.body)).toEqual([officeIn ? 'Words nobody should see' : '', people.length ? '' : 'Legacy']);
    again.release();
    liveChannelStore.acquire();
  });

  it.each<[string, string, boolean]>([
    ['in another campaign than the empty list was read in', 'chapter-b', false],
    ['while an earlier block is in doubt', 'chapter-a', true],
  ])('does not keep the first block as a whole list %s', async (_what, readIn, inDoubt) => {
    await emptyPhone();
    liveChannelStore.release();
    serve([row('legacy', officer, 'Olive', 'Legacy', 1, { written_in_office: null })]);
    signIn(id(7));
    backend.blocks = { data: { people: [], official: [], chapterId: readIn }, error: null };
    const first = await newStart();
    first.acquire();
    await vi.waitFor(() => expect(first.status()).toBe('ready'));
    backend.blocks = failed;
    if (inDoubt) first.blocksChanged(null, 'member-a', { inDoubt: true });
    first.blocksChanged(officer, 'member-a', { login: id(7) });
    await vi.advanceTimersByTimeAsync(50);
    await vi.waitFor(() => expect(first.blockedPeopleUnknown()).toBe(true));
    first.release();
    // The kept list has to say it too: this start knows of no doubt and of no other chapter.
    const again = await newStart();
    again.acquire();
    await vi.waitFor(() => expect(again.status()).toBe('ready'));
    expect([again.channel('thread-1')!.messages.map((message) => message.body), again.blockedPeopleUnknown()]).toEqual([[''], true]);
    expect([...device.values()].join()).toContain('"x":1');
    again.release();
    liveChannelStore.acquire();
  });

  it('says so after a block that may be stored without this phone knowing of whom, until a good read', async () => {
    serve([row('words', blocked, SAME_NAME, 'Words nobody should see', 1)]);
    backend.blocks = { data: { people: [], official: [] }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    const good = { data: { people: [blocked], official: [] }, error: null };
    backend.blocks = failed;
    await liveChannelStore.refresh();
    expect(liveChannelStore.blockedPeopleUnknown()).toBe(false);
    liveChannelStore.blocksChanged(null, 'member-a', { inDoubt: true });
    await vi.waitFor(() => expect(liveChannelStore.blockedPeopleUnknown()).toBe(true));
    // Also after coming back to the app.
    liveChannelStore.resetForSession();
    await loaded();
    expect([shown(), liveChannelStore.blockedPeopleUnknown()]).toEqual([true, true]);
    backend.blocks = good;
    await liveChannelStore.refresh();
    expect([shown(), liveChannelStore.blockedPeopleUnknown()]).toEqual([false, false]);
    backend.blocks = failed;
    await liveChannelStore.refresh();
    expect([shown(), liveChannelStore.blockedPeopleUnknown()]).toEqual([false, false]);
  });

  it('leaves nothing on the phone when a channel read ends after the sign-out clean-up', async () => {
    await emptyPhone();
    serve([row('words', blocked, SAME_NAME, 'Words nobody should see', 1)]);
    backend.blocks = { data: { people: [blocked], official: [] }, error: null };
    await liveChannelStore.refresh();
    await vi.advanceTimersByTimeAsync(50);
    expect([...device.values()].join()).toContain(blocked);
    // The posts arrive only when the test lets them; the list has answered by then.
    const client = backend.client as { from: (table: string) => object };
    const from = client.from;
    const gate = Promise.withResolvers<void>();
    client.from = (table) => {
      const query = from(table);
      if (table !== 'chapter_space_reads') return query;
      return { select: () => gate.promise.then(() => ({ data: [], error: null })) };
    };
    const read = liveChannelStore.refresh();
    await vi.advanceTimersByTimeAsync(50);
    await forgetBlockedPeople('member-a');
    expect(device.size).toBe(0);
    gate.resolve();
    expect(await read).toEqual({ kind: 'loaded' });
    await vi.advanceTimersByTimeAsync(50);
    expect(device.size).toBe(0);
    client.from = from;
  });

  it('keeps a notice written as staff after the office ended, also right after a block', async () => {
    serve([row('staff', blocked, SAME_NAME, 'A notice', 1, { written_in_office: null, written_as_staff: true }), row('plain', blocked, SAME_NAME, 'Words nobody should see', 2, { written_in_office: null, written_as_staff: false })]);
    backend.blocks = { data: { people: [], official: [] }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    backend.blocks = failed;
    liveChannelStore.blocksChanged(blocked);
    expect(channel().messages.map((message) => message.body)).toEqual(['A notice', '']);
    backend.blocks = { data: { people: [blocked], official: [] }, error: null };
    await liveChannelStore.refresh();
    expect(channel().messages.map((message) => message.body)).toEqual(['A notice', '']);
  });

  it.each<['en' | 'es', string]>([['en', 'We could not read your list of blocked people, so a post by one of them may show.'], ['es', 'No pudimos leer tu lista de personas bloqueadas, así que puede verse alguna publicación suya.']])('says that the list of blocked people could not be read, until one is known (%s)', async (language, words) => {
    app.language = language;
    told.screenReader.mockClear();
    // A server without the function: no list is known from before.
    backend.blocks = { data: null, error: { code: 'PGRST202' } };
    liveChannelStore.resetForSession();
    await loaded();
    backend.blocks = failed;
    liveChannelStore.resetForSession();
    screen = await render(h(ChannelScreen));
    await until(() => expect(html()).toContain('A Committee writes'));
    expect(html()).toContain(words);
    // Said once to a screen reader, also when the same read fails again.
    await until(() => expect(spoken().filter((text) => text === words)).toHaveLength(1));
    await act(async () => { await liveChannelStore.refresh(); });
    expect(spoken().filter((text) => text === words)).toHaveLength(1);
    backend.blocks = { data: { people: [blocked], official: [] }, error: null };
    await act(async () => { await liveChannelStore.refresh(); });
    expect(html()).not.toContain(words);
    backend.blocks = failed;
    await act(async () => { await liveChannelStore.refresh(); });
    expect(html()).not.toContain(words);
  });

  it('discards an older list and limits a cached office acknowledgement to its campaign', async () => {
    const legacy = row('legacy', officer, 'Olive', 'Legacy notice', 1, { written_in_office: null });
    serve([legacy]);
    backend.blocks = { data: { people: [], official: [] }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    const client = backend.client as { rpc: (name: string) => Promise<unknown> };
    let finish!: (answer: unknown) => void;
    const stale = new Promise((resolve) => { finish = resolve; });
    const rpc = vi.fn().mockReturnValueOnce(stale).mockResolvedValue(failed);
    client.rpc = rpc;
    const pending = liveChannelStore.refresh();
    await vi.waitFor(() => expect(rpc).toHaveBeenCalled());
    liveChannelStore.blocksChanged(officer, 'member-a', { officialChapterID: 'chapter-a' });
    await vi.advanceTimersByTimeAsync(20);
    expect(channel().messages[0]?.body).toBe('Legacy notice');
    liveChannelStore.blocksChanged(officer, 'member-a', { officialChapterID: 'chapter-b' });
    finish({ data: { people: [], official: [] }, error: null });
    expect((await pending).kind).toBe('superseded');
    await vi.advanceTimersByTimeAsync(20);
    expect(channel().messages[0]?.body).toBe('');
    expect(channel().unread).toBe(0);
  });

  it('keeps the removal sentence and its timestamp when a block cannot refresh', async () => {
    const gone = row('gone', blocked, SAME_NAME, 'Words nobody should see', 5, { removed_at: '2026-12-24T12:06:00Z' });
    serve([row('old', twin, SAME_NAME, 'Older post', 1), gone]);
    backend.blocks = { data: { people: [], official: [] }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    (backend.client as { from: unknown }).from = () => { throw new TypeError('Network request failed'); };
    liveChannelStore.blocksChanged(blocked);
    await vi.advanceTimersByTimeAsync(5_100);
    const notices: [string, string][] = [['en', 'This post was removed'], ['es', 'Esta publicación fue eliminada']];
    for (const [locale, preview] of notices) {
      expect(buildMessageInbox([], [channel()], undefined, locale)[0]).toMatchObject({ preview, timestamp: Date.parse(gone.created_at) });
    }
    expect(JSON.stringify(channel())).not.toMatch(HIDDEN);
  });

  it('keeps an already confirmed official post through a second block with no refresh', async () => {
    backend.blocks = { data: { people: [blocked], official: [] }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    (backend.client as { from: unknown }).from = () => { throw new TypeError('Network request failed'); };
    liveChannelStore.blocksChanged(officer);
    await vi.advanceTimersByTimeAsync(5_100);
    expect(channel().messages.find((message) => message.id === 'post-officer')?.body).toBe('An official notice');
    expect(channel().unread).toBe(3);
  });

  it('clears the unread badge and divider when the only unread post is blocked and refresh fails', async () => {
    serve([row('only', blocked, SAME_NAME, 'Words nobody should see', 1)]);
    backend.blocks = { data: { people: [], official: [] }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    expect(channel()).toMatchObject({ unread: 1, messages: [{ newDivider: true }] });
    (backend.client as { from: unknown }).from = () => { throw new TypeError('Network request failed'); };
    liveChannelStore.blocksChanged(blocked);
    expect(channel().unread).toBe(0);
    expect(channel().messages[0]?.newDivider).toBeFalsy();
    await vi.advanceTimersByTimeAsync(5_100);
    expect(channel().unread).toBe(0);
  });

  // #16428: a removed post has no words left to hide, so the list keeps saying it was removed.
  it.each<['en' | 'es', string]>([['en', 'This post was removed'], ['es', 'Esta publicación fue eliminada']])('keeps a blocked person\'s removed newest post as the preview when the refresh fails (%s)', async (language, sentence) => {
    app.language = language;
    serve([row('older', twin, SAME_NAME, 'Words of the other Alex', 1), row('gone', blocked, SAME_NAME, '', 5, { removed_at: '2026-12-24T12:06:00.000Z' })]);
    backend.blocks = { data: { people: [], official: [] }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    const inbox = () => buildMessageInbox([], liveChannelStore.channels(), undefined, language)[0]!;
    const before = inbox();
    expect(before.preview).toBe(sentence);
    (backend.client as { from: unknown }).from = () => { throw new TypeError('Network request failed'); };
    liveChannelStore.blocksChanged(blocked);
    expect(inbox()).toMatchObject({ preview: sentence, timestamp: before.timestamp, unread: 1 });
    await vi.advanceTimersByTimeAsync(5_100);
    expect(inbox()).toMatchObject({ preview: sentence, timestamp: before.timestamp, unread: 1 });
  });

  it('keeps an acknowledged block across a failed refresh and cache reset only for its reader', async () => {
    backend.blocks = { data: { people: [], official: [] }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    expect(shown()).toBe(true);
    backend.blocks = failed;
    liveChannelStore.blocksChanged(blocked);
    await liveChannelStore.refresh();
    expect(shown()).toBe(false);
    liveChannelStore.resetForSession();
    await loaded();
    expect(shown()).toBe(false);
    const client = backend.client as ReturnType<typeof createChannelBackend>['client'];
    client.auth = createChannelBackend({}, 'member-b').client.auth;
    liveChannelStore.resetForSession();
    await loaded();
    expect(shown()).toBe(true);
  });

  it('remembers a block made with channels closed until the reader gets an authoritative list', async () => {
    backend.blocks = { data: { people: [], official: [] }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    liveChannelStore.release();
    backend.blocks = failed;
    liveChannelStore.blocksChanged(blocked, 'member-a');
    liveChannelStore.acquire();
    await loaded();
    expect(shown()).toBe(false);
    backend.blocks = { data: { people: [], official: [] }, error: null };
    await liveChannelStore.refresh();
    expect(shown()).toBe(true);
  });

  it('never restores a withheld post from pending history when the refresh fails', async () => {
    backend.blocks = { data: { people: [], official: [] }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    const before = { createdAt: '2026-12-25T00:00:00.000Z', id: 'z' };
    await liveChannelStore.earlierPosts('thread-1', before);
    expect(liveChannelStore.earlierWithheld('post-blocked')).toBe(false);
    const client = backend.client as ReturnType<typeof createChannelBackend>['client'];
    const requested = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const from = client.from;
    client.from = (table) => {
      const query = from(table);
      if (table === 'chapter_thread_posts') {
        const then = query.then;
        query.then = (resolve, reject) => {
          requested.resolve();
          return release.promise.then(() => then(resolve, reject));
        };
      }
      return query;
    };
    const pending = liveChannelStore.earlierPosts('thread-1', before);
    await requested.promise;
    client.from = (table) => {
      if (table === 'chapter_spaces') throw new TypeError('Network request failed');
      return from(table);
    };
    liveChannelStore.blocksChanged(blocked);
    expect(liveChannelStore.earlierWithheld('post-blocked')).toBe(true);
    release.resolve();
    await expect(pending).rejects.toMatchObject({ name: 'StaleResponseError' });
    expect(liveChannelStore.earlierWithheld('post-blocked')).toBe(true);
  });

  it('still follows a block when the whole read after it fails on a dropped connection', async () => {
    const good = backend.blocks;
    backend.blocks = { data: { people: [], official: [] }, error: null };
    liveChannelStore.resetForSession();
    await loaded();
    expect(shown()).toBe(true);
    backend.blocks = good;
    const client = backend.client as { from: (table: string) => unknown };
    const from = client.from;
    client.from = () => { throw new TypeError('Network request failed'); };
    liveChannelStore.blocksChanged();
    await vi.advanceTimersByTimeAsync(100);
    client.from = from;
    expect(shown()).toBe(true);
    await vi.advanceTimersByTimeAsync(5_100);
    await vi.waitFor(() => expect(shown()).toBe(false));
  });

  it('offers no Mark as unread for a post it hides when more people are blocked than a request line holds', async () => {
    const people = [blocked, ...Array.from({ length: 120 }, (_unused, n) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`)];
    backend.blocks = { data: { people, official: [] }, error: null };
    // The newest 1,000 posts are the reader's own, so the other space's older posts are read apart.
    const own = Array.from({ length: 1_001 }, (_unused, n) => row(`own-${n}`, 'member-a', 'Worker A', 'Mine', 9, { created_at: new Date(Date.UTC(2026, 11, 24, 13) + n * 1_000).toISOString() }));
    const older = [row('older-blocked', blocked, SAME_NAME, 'Words nobody should see', 8, { thread_id: 'thread-2' })];
    const offered = async (chapterPosts: Record<string, unknown>[]) => {
      serve(chapterPosts, true);
      liveChannelStore.resetForSession();
      await vi.waitFor(() => expect(liveChannelStore.channels()).toHaveLength(2));
      await vi.advanceTimersByTimeAsync(50);
      return [...liveChannelStore.markUnreadTargets()];
    };
    expect(await offered([...own, ...older])).toEqual([]);
    expect(await offered([...own, ...older, row('older-twin', twin, SAME_NAME, 'Words of the other Alex', 7, { thread_id: 'thread-2' })])).toEqual(['thread-2']);
  });
});

// #16465: the store clears a removed post, also its mark of being hidden.
describe('a post by a blocked person on an earlier page that is open', () => {
  it('never shows its words again when it is removed', async () => {
    liveChannelStore.resetForSession();
    // A full window, so that the thread has earlier posts. Another topic fills it: the screen draws one.
    const newest = Array.from({ length: 1000 }, (_unused, n) => row(`window-${n}`, twin, SAME_NAME, `Window ${n}`, 1, {
      created_at: new Date(Date.parse('2026-12-24T13:00:00.000Z') + n * 1000).toISOString(), ...(n < 999 ? { thread_id: 'thread-2' } : {}) }));
    const older = [row('older', blocked, SAME_NAME, 'Words nobody should see', 1), row('older-open', twin, SAME_NAME, 'An older open post', 2)];
    serve([...older, ...newest], true);
    backend.blocks = { data: { people: [blocked], official: [] }, error: null };
    screen = await render(h(ChannelScreen));
    await until(() => expect(html()).toContain('Window 999'));
    serve(older, true);
    await press(line('Show earlier messages'));
    await until(() => expect(html()).toContain('An older open post'));
    expect(html()).not.toMatch(HIDDEN);
    expect(liveChannelStore.earlierWithheld('older')).toBe(true);

    const shown: string[] = [];
    const watch = new MutationObserver(() => { if (HIDDEN.test(html())) shown.push('for a moment'); });
    watch.observe(screen.container, { childList: true, subtree: true, characterData: true });
    const removedAt = '2026-12-30T10:00:00.000Z';
    serve([{ ...older[0]!, removed_at: removedAt }, older[1]!], true);
    await act(async () => { liveChannelStore.acceptConfirmedRemoval('thread-1', { postId: 'older', body: '', removedAt }); });
    watch.disconnect();
    if (HIDDEN.test(html())) shown.push('and still');
    expect(shown).toEqual([]);
    expect(liveChannelStore.earlierWithheld('older')).toBeUndefined();
  });
});
