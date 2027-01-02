// @vitest-environment jsdom
// BUG-UNIONGROUND-PHONE-MESSAGE-CHECK-MAKES-OTHER-PAGES-READ-AGAIN-20261224:
// Home and My work read their lists after a refresh, a write the dashboard
// shows, a change of role, a return to the page, and the next check for
// messages after a read that failed. A new message alone makes none of them
// read. The four readers here are the real ones; only their services are stood in.
// src/state/sessionCheckRecovery.test.ts proves the same on the real provider.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { act, createElement as h, Fragment } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { render, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  reads: {} as Record<string, number>,
  fail: null as string | null,
  stall: null as string | null,
  reminders: { scope: 'mine', writer: { userId: 'member-a' } },
}));
const read = vi.hoisted(() => (name: string, value: unknown) => async () => {
  port.reads[name] = (port.reads[name] ?? 0) + 1;
  if (port.fail === name) throw new Error('offline');
  if (port.stall === name) await new Promise<never>(() => undefined);
  return value;
});
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York' }) }));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://sample.unionground.example', supabaseUrl: null, backendConfigured: false } }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => null }));
// As in Production today: group time zones are held, so there is no home clock to read.
vi.mock('../features/usePersonalReminderAccess', () => ({ usePersonalReminderAccess: () => port.reminders }));
vi.mock('../services/personalReminders', () => ({
  onReminderSaved: () => () => undefined, readPersonalReminderClock: async () => { throw new Error('Missing home clock'); },
}));
vi.mock('../services/myWorkTasks', () => ({ loadMyWorkTasks: read('my work', []), loadChapterWorkTasks: read('my work', []) }));
vi.mock('../services/myWorkKinds', () => ({
  loadMyWorkKinds: async () => ({ forms: [], templates: port.fail === 'form names' ? null : [], reminders: [], personalReminders: [], ballots: [], appointments: [] }),
}));
vi.mock('../services/memberHomeAttention', () => ({
  loadWhatMattersSwitch: async () => { if (port.fail === 'the switch') throw new Error('offline'); return true; }, loadWhatMattersBallots: read('what matters', []), loadWhatMattersEvents: async () => [],
  loadWhatMattersSurveys: async () => [], loadWhatMattersNotices: async () => [], loadWhatMattersTasks: async () => [],
}));
vi.mock('../services/supabase', () => {
  const rows = (name: string) => {
    const chain: Record<string, unknown> = {};
    for (const step of ['select', 'eq', 'neq', 'gte', 'lte', 'order', 'limit', 'in']) chain[step] = () => chain;
    chain.then = (done: (value: unknown) => unknown, failed: (error: unknown) => unknown) => read(name, { data: [], error: null })().then(done, failed);
    return chain;
  };
  return {
    loadMobileMemberIssueSignals: read('issue signal', { enabled: true, signals: [] }),
    // The real two-step loader runs: supabase-js reports an error in its reply.
    getSupabaseClient: () => ({
      from: () => rows('committee member deadline'),
      rpc: () => read('two-step', { data: { blocked: false }, error: null })().catch((error: unknown) => ({ data: null, error })),
    }),
    createCapturedSessionRpcClient: () => ({
      from: () => rows('other vitals'),
      rpc: (name: string) => (name === 'get_member_rewards_summary'
        ? read('vitals', { data: { totalPoints: 5 }, error: null })() : Promise.resolve({ data: { offered: 0, answered: 0 }, error: null })),
    }),
  };
});

import { StaffTwoStepNotice } from '../components/StaffTwoStepNotice';
import { IssueSignalHomeCard } from '../features/IssueSignalHomeCard';
import { useWhatMattersNow } from '../features/home/WhatMattersNow';
import { useMyWork } from '../features/useMyWork';
import { useApp } from '../state/AppProvider';
import { createConversationUnreadPoller } from './conversationUnread';
import { READ_DEADLINE_MS } from './readDeadline';
import { announceWorkChanged } from './workChanged';
import { useDashboardReading, usePageReturns } from './workspaceReading';

const READERS = ['issue signal', 'my work', 'two-step', 'what matters'];
// These two show nothing the person can change on another page.
const NOT_ON_RETURN = ['issue signal', 'two-step'];

const conversation = { id: 'thread-1', unreadCount: 0 };
const fresh = () => ({
  member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [], notifications: [{ id: 'n', readAt: null }], weeklyActions: [],
  conversations: [conversation],
});

// As Home and My work call them.
function Pages({ focused = true }: { focused?: boolean }) {
  const { dashboard } = useApp();
  const reading = useDashboardReading(dashboard);
  const returns = usePageReturns(focused);
  useWhatMattersNow({ returns });
  useMyWork([], true, 'mine', 'all', returns);
  return h(Fragment, null, h(IssueSignalHomeCard, { refreshKey: reading }), h(StaffTwoStepNotice));
}

let screen: Rendered;
const settle = () => act(async () => { for (let i = 0; i < 12; i += 1) await new Promise((done) => { setTimeout(done, 0); }); });
/** The readers that read again during one change, each once. */
async function readAgain(change: () => unknown): Promise<string[]> {
  port.reads = {};
  await act(async () => { await change(); });
  await screen.rerender(h(Pages));
  await settle();
  for (const name of READERS) expect(port.reads[name] ?? 0, `${name} read more than once`).toBeLessThanOrEqual(1);
  return READERS.filter((name) => port.reads[name]);
}
const dashboard = (next: object) => { port.app = { ...port.app, dashboard: { ...port.app.dashboard as object, ...next } }; };

beforeEach(async () => {
  port.fail = null;
  port.stall = null;
  port.reads = {};
  port.app = {
    mode: 'authenticated', memberLanguage: 'en', organizationID: 'org-a', chosenStaffRole: null, authorizedRoles: ['steward'], regionalFormats: null,
    chapterMemberships: [{ chapterID: 'chapter-a', selected: true }], session: { access_token: 'token', user: { id: 'member-a' } }, dashboard: fresh(),
  };
});
afterEach(async () => { await screen.unmount(); vi.useRealTimers(); });
async function open() { screen = await render(h(Pages)); await settle(); }

describe('the pages that read their own lists', () => {
  it('each read once when they open, and never again for a new message', async () => {
    await open();
    expect(READERS.filter((name) => port.reads[name] === 1)).toEqual(READERS);
    const poller = createConversationUnreadPoller('member-a', { load: async () => [], unchanged: () => true });
    for (let check = 1; check <= 3; check += 1) expect(await readAgain(() => poller.tick())).toEqual([]);
    for (const unreadCount of [1, 2, 0]) {
      expect(await readAgain(() => dashboard({ conversations: [{ ...conversation, unreadCount }] }))).toEqual([]);
    }
  });

  it('all read again after a refresh, and after a notice is marked read', async () => {
    await open();
    expect(await readAgain(() => { port.app = { ...port.app, dashboard: fresh() }; })).toEqual(READERS);
    expect(await readAgain(() => dashboard({ notifications: [{ id: 'n', readAt: '2026-12-24T12:00:00Z' }] }))).toEqual(READERS);
  });

  it('read again in another campaign and in another role', async () => {
    await open();
    expect(await readAgain(() => {
      const next = fresh(); next.member.chapterID = 'chapter-b';
      port.app = { ...port.app, dashboard: next, chapterMemberships: [{ chapterID: 'chapter-b', selected: true }] };
    })).toEqual(READERS);
    expect(await readAgain(() => { port.app = { ...port.app, chosenStaffRole: 'advisor' }; })).toEqual(['my work', 'what matters']);
  });

  it('read again on the return from another page, where a vote or a task may be done', async () => {
    await open();
    port.reads = {};
    await screen.rerender(h(Pages, { focused: false }));
    await settle();
    expect(port.reads).toEqual({});
    expect(await readAgain(() => undefined)).toEqual(READERS.filter((name) => !NOT_ON_RETURN.includes(name)));
  });

  it.each(READERS)('try %s again with the next check for messages after it failed, and not after it worked', async (name) => {
    port.fail = name;
    await open();
    const poller = createConversationUnreadPoller('member-a', { load: async () => [], unchanged: () => true });
    port.fail = null;
    expect(await readAgain(() => poller.tick())).toEqual([name]);
    expect(await readAgain(() => poller.tick())).toEqual([]);
  });

  it.each([['the switch', 'what matters'], ['form names', 'my work']])('try again when only %s failed', async (part, name) => {
    port.fail = part;
    await open();
    const poller = createConversationUnreadPoller('member-a', { load: async () => [], unchanged: () => true });
    port.fail = null;
    expect(await readAgain(() => poller.tick())).toEqual([name]);
    expect(await readAgain(() => poller.tick())).toEqual([]);
  });

  it('a read that goes on failing is tried less and less often', async () => {
    port.fail = 'my work';
    await open();
    const poller = createConversationUnreadPoller('member-a', { load: async () => [], unchanged: () => true });
    const tried: number[] = [];
    for (let check = 1; check <= 16; check += 1) if ((await readAgain(() => poller.tick())).length) tried.push(check);
    expect(tried).toEqual([1, 2, 4, 8, 16]);
  });

  it.each(READERS)('try %s again after a read that never came back', async (name) => {
    vi.useFakeTimers();
    port.stall = name;
    screen = await render(h(Pages));
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1); });
    port.stall = null;
    port.reads = {};
    const poller = createConversationUnreadPoller('member-a', { load: async () => [], unchanged: () => true });
    await act(async () => { await poller.tick(); await vi.advanceTimersByTimeAsync(100); });
    expect(READERS.filter((reader) => port.reads[reader])).toEqual([name]);
  });

  it('read My work again when a vote, a form or a task is finished on another page', async () => {
    await open();
    expect(await readAgain(() => announceWorkChanged())).toEqual(['my work']);
  });
});

// The class: a hook that reads and depends on the whole dashboard reads with
// every new message. These depend on it and read nothing from the server.
const MAY_DEPEND_ON_THE_DASHBOARD = [
  'app/messages.tsx', // the link that opens a new message
  'app/_layout.tsx', // the place named in a problem report
  'app/(tabs)/account.tsx', // the name fields
  'src/components/TaskQuickAddSheet.tsx', // the link that opens a new task
  'src/features/LiveFeatureScreens.tsx', 'src/features/PreviewFeatureScreen.tsx', // the search rows
  'src/features/WorkScreen.tsx', // the board column in view
  'src/state/AppProvider.tsx', // where the dashboard is made
];

it('no other hook on the phones depends on the whole dashboard', () => {
  const root = resolve(process.cwd());
  const files = ['src', 'app'].flatMap((folder) => readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' }).map((name) => join(root, folder, name)))
    .filter((name) => /\.tsx?$/u.test(name) && !name.includes('.test.'));
  const found = files.filter((name) => {
    // The Steward's urgent alerts read with every check on purpose (#16076, AppProvider.tsx).
    const source = readFileSync(name, 'utf8').replace(/<StewardAlertStrip\b[^>]*>/gu, '');
    return /,\s*\[(?:[^\]]*[\s,[])?(?:app\.)?dashboard(?:[\s,][^\]]*)?\]\s*,?\s*\)/u.test(source) || /(?:refreshKey|reload)=\{dashboard\}/u.test(source);
  }).map((name) => relative(root, name)).sort();
  expect(found).toEqual([...MAY_DEPEND_ON_THE_DASHBOARD].sort());
});
