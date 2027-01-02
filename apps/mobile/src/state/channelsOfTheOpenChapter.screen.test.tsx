// @vitest-environment jsdom
// #17403: the database gives the channels of the chapter that is open THERE. When a chapter switch got no answer, or the
// chapter was changed on the website, that can be another one than the phone shows. Run on the real AppProvider, the
// real chapter list and the real channel store; only the server and the phone's own parts are stand-ins.
import * as harness from '../testing/lifecycleServer';
import '../testing/lifecycleMocks';
import { act, createElement as h, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SupabaseModule from '../services/supabase';
import { createChannelBackend } from '../testing/channelBackendStandIn';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';

const PERSON = '2b1d5d4e-0000-4000-8000-00000000000a';
const SID = '6f1a2b3c-0000-4000-8000-0000000000a1';
const NAMES = { north: 'Tamarack North', south: 'Tamarack South' } as const;
type Place = keyof typeof NAMES;
const PLACES: readonly Place[] = ['north', 'south'];

const channelsOf = (place: Place) => createChannelBackend({
  chapter_spaces: [{ id: `space-${place}`, chapter_id: place, name: `${place} talk`, name_es: null, description: '', description_es: null, visibility: 'chapter', archived_at: null }],
  chapter_threads: [{ id: `thread-${place}`, space_id: `space-${place}`, chapter_id: place, title: null, status: 'open', kind: 'topic', created_at: '2026-12-30T12:00:00.000Z' }],
  chapter_thread_posts: [{ id: `post-${place}`, thread_id: `thread-${place}`, author_id: 'member-b', body: `Words of ${place}`, body_es: null, author_name: 'Worker B', author_initials: 'MB', author_role: null, created_at: '2026-12-30T12:00:00.000Z' }],
}, PERSON);
// The server: which chapter is open there, and whether the chapter list can be read.
const there = { open: 'north' as Place, listFails: false, lapsed: false, lists: 0, north: channelsOf('north'), south: channelsOf('south') };
// As the database does: only the open chapter's channels are read, and only they take a post.
const from = (table: string) => {
  const query = there[there.open].client.from(table);
  const insert = query.insert;
  query.insert = (row) => {
    const thread = (Array.isArray(row) ? row[0] : row)?.thread_id;
    if (table !== 'chapter_thread_posts' || thread === `thread-${there.open}`) return insert(row);
    query.single = async () => ({ data: null, error: { code: '42501', message: 'new row violates row-level security policy' } });
    return query;
  };
  return query;
};
const client = {
  ...harness.client,
  from,
  channel: () => there.north.client.channel(),
  removeChannel: async () => undefined,
};
const list = () => PLACES.map((place) => ({ ...harness.memberships[0]!, chapterID: place, name: NAMES[place], selected: place === there.open }));

vi.doMock('../services/supabase', async (importOriginal) => ({
  ...await importOriginal<typeof SupabaseModule>(),
  getSupabaseClient: () => client,
  sessionNeedsMfa: async () => false,
  readPersistedMobileSession: async () => harness.server.session,
  clearCapturedMobileSessionLocally: async () => true,
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => client, session?.user?.id ?? PERSON),
  createCapturedSessionRpcClient: () => client,
  loadDashboard: async (userID: string) => { const read = harness.member(userID); return { ...read, member: { ...read.member, chapterID: there.open } }; },
  loadMobileChapterMemberships: async (onSelection?: (selected: unknown[]) => void, onAvailable?: (available: boolean) => void) => {
    there.lists += 1;
    if (there.listFails) throw new TypeError('Network request failed');
    // As the database does: no error, no row.
    if (there.lapsed) { onSelection?.([]); onAvailable?.(true); return []; }
    onSelection?.([{ chapterID: there.open, organizationID: 'org-admin' }]); onAvailable?.(true);
    return list();
  },
  loadMobileStaffScope: async (onAvailable?: (available: boolean) => void) => { onAvailable?.(true); return harness.staffScope; },
  loadMobileDuesContext: async () => null,
  loadConversationSummaries: async () => [],
}));
vi.doMock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.doMock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 60, bottom: 34, left: 0, right: 0 }) }));
vi.mock('../components/SwipeDownKeyboardDismiss', () => ({ SwipeDownKeyboardDismiss: ({ children }: { children: unknown }) => children }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));

const { AppProvider, useApp } = await import('./AppProvider');
const { useChannelStore } = await import('../data/useChannels');
const { liveChannelStore } = await import('../data/liveChannels');
const { ChapterRail } = await import('../components/ChapterRail');

let app: ReturnType<typeof useApp>;
let store: ReturnType<typeof useChannelStore>;
function Page() {
  app = useApp();
  store = useChannelStore();
  useSyncExternalStore(store.subscribe, store.getVersion);
  return h(ChapterRail, { open: true, onClose: () => undefined });
}
const settle = async (rounds = 30) => { await act(async () => { for (let i = 0; i < rounds; i += 1) await new Promise((done) => setTimeout(done, 0)); }); };
const shown = () => ({ chapter: app.chapterMemberships.find((entry) => entry.selected)?.name, channels: store.channels().map((channel) => channel.name) });
const refresh = async () => { await act(async () => { await store.refresh(); }); await settle(); };
let screen: Rendered | undefined;

beforeEach(() => {
  harness.reset(PERSON, SID, 'password');
  Object.assign(there, { open: 'north', listFails: false, lapsed: false, lists: 0, north: channelsOf('north'), south: channelsOf('south') });
});
afterEach(async () => { await screen?.unmount(); screen = undefined; harness.appState.listeners.clear(); setPlatform('ios'); vi.restoreAllMocks(); });

describe.each(['ios', 'android'] as const)('the channels on %s', (platform) => {
  async function open() {
    setPlatform(platform);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    screen = await render(h(AppProvider, null, h(Page)));
    await settle();
    expect(shown()).toEqual({ chapter: NAMES.north, channels: ['north talk'] });
  }

  const post = async () => { await act(async () => { const channel = store.channels()[0]; if (channel) await store.send(channel.id, 'For the workers of Tamarack North only', 'Me', 'M'); }); };
  const loseTheSwitch = async () => {
    harness.server.handlers.switch_my_chapter = () => { there.open = 'south'; there.listFails = true; return { error: { code: '', message: 'Network request failed' } }; };
    await press(getExposed(screen!.container, `${NAMES.south}, switch campaign`));
    await settle();
  };
  const both = { chapter: NAMES.south, channels: ['south talk'] };

  it('never stand under the other campaign\'s name after a switch without an answer, and no post goes there', async () => {
    await open();
    await loseTheSwitch();
    await refresh();
    expect(shown()).toEqual({ chapter: NAMES.north, channels: ['north talk'] });
    await post();
    expect(there.south.writes).toEqual([]);
    // The list can be read again: the next reading of the channels changes the chapter on screen, too.
    there.listFails = false;
    await refresh();
    expect(shown()).toEqual(both);
    await post();
    expect(there.south.writes).toHaveLength(1);
  });

  it('bring the campaign on screen along when it was changed on the website', async () => {
    await open();
    there.open = 'south';
    await refresh();
    expect(shown()).toEqual(both);
    expect(there.north.writes).toEqual([]);
  });

  it('say that they did not load, instead of showing the other campaign\'s, when nothing was shown before', async () => {
    await open();
    there.open = 'south'; there.listFails = true;
    await act(async () => { liveChannelStore.resetForSession(); });
    await settle();
    expect(shown()).toEqual({ chapter: NAMES.north, channels: [] });
    expect(store.status()).toBe('error');
  });

  it('do not call a linked post of the other campaign gone while the campaign list cannot be read', async () => {
    await open();
    harness.server.handlers.get_connected_workflow_context = () => ({ data: { available: true, state: 'current' } });
    there.open = 'south'; there.listFails = true;
    await act(async () => { await expect(liveChannelStore.hydrateSource('thread-south', 'post-south')).rejects.toThrow('Another campaign'); });
    await settle();
    expect(shown()).toEqual({ chapter: NAMES.north, channels: ['north talk'] });
    // Try again, with a connection.
    there.listFails = false;
    await act(async () => { await liveChannelStore.hydrateSource('thread-south', 'post-south').catch(() => undefined); });
    await settle();
    expect(app.chapterMemberships.find((entry) => entry.selected)?.name).toBe(NAMES.south);
    let read: boolean | undefined;
    await act(async () => { read = await liveChannelStore.hydrateSource('thread-south', 'post-south'); });
    expect(read).toBe(true);
  });

  it('leave the campaign on screen alone when two-step sign-in ran out and every read answers empty', async () => {
    await open();
    there.north = createChannelBackend({ chapter_spaces: [], chapter_threads: [], chapter_thread_posts: [] }, PERSON);
    there.lapsed = true;
    await refresh();
    expect(app.chapterMemberships.find((entry) => entry.selected)?.name).toBe(NAMES.north);
    expect(app.dashboard).not.toBeNull();
  });

  it('go at once when the workspace is read for another campaign', async () => {
    await open();
    there.open = 'south';
    await act(async () => { await app.refresh(); });
    await settle();
    expect(shown()).toEqual(both);
  });

  it('read no campaign list of their own while a switch is under way, and follow an answered one', async () => {
    await open();
    const answer = Promise.withResolvers<harness.Reply>();
    harness.server.handlers.switch_my_chapter = () => { there.open = 'south'; return answer.promise; };
    await press(getExposed(screen!.container, `${NAMES.south}, switch campaign`));
    const lists = there.lists;
    await refresh();
    expect(shown()).toEqual({ chapter: NAMES.north, channels: ['north talk'] });
    expect(there.lists).toBe(lists);
    await act(async () => { answer.resolve({ data: {} }); });
    await settle();
    expect(shown()).toEqual(both);
  });
});
