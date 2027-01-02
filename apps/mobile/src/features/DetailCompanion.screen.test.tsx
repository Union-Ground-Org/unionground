// @vitest-environment jsdom
import { act, createElement, useMemo } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { detailLayout } from './detailLayout';
import { ReadingRegions, WindowMetrics } from '../lib/readingRegions';
import type { MemberConversation } from '../models/member';
import { createLoadedDirect, InboxOrigins, LoadedDirectRows, loadedDirectScope, publishLoadedDirect, usePublishLoadedDirect, type OriginMap } from '../lib/inboxOrigin';

const port = vi.hoisted(() => ({
  width: 951, focused: true, refused: false, failed: false, replace: vi.fn(),
  app: {} as Record<string, unknown>, work: vi.fn(),
}));
vi.mock('react-native', async () => ({
  ...await import('../testing/reactNativeStandIn'),
  useWindowDimensions: () => ({ width: port.width, height: 669, fontScale: 1 }),
}));
vi.mock('react-native-safe-area-context', async () => {
  const { createContext, useContext } = await import('react');
  const SafeAreaInsetsContext = createContext<object | null>(null);
  return { SafeAreaInsetsContext, useSafeAreaInsets: () => useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 24, left: 0, right: 54 } };
});
vi.mock('expo-router', () => ({ useRouter: () => ({ replace: port.replace }), useIsFocused: () => port.focused }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../theme/typeface', () => ({ typeface: {} }));
vi.mock('../components/Text', async () => ({ Text: (await import('../testing/reactNativeStandIn')).Text }));
vi.mock('../components/ui', async () => ({
  Body: 'span', Notice: 'div', Heading: 'h2', SearchField: (await import('../testing/reactNativeStandIn')).TextInput,
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => <button onClick={onPress}>{label}</button>,
}));
vi.mock('../lib/chapterTaskAccess', () => ({ useChapterTaskTools: () => ({ canSeeChapter: false }) }));
vi.mock('./useMyWork', () => ({ useMyWork: port.work }));
vi.mock('./useTaskDiscussions', () => ({ useTaskDiscussions: () => ({
  items: [{ taskID: 't1', title: 'Schedule a meeting' }], pending: false, failed: port.failed,
}) }));
vi.mock('./OpenedScreen', () => ({ OpenedScreen: ({ children }: { children?: unknown }) => children }));
vi.mock('./PeerInbox', () => ({ usePeerInbox: () => ({
  items: [{ id: 'alice', peerName: 'Alice', messages: [], unreadCount: 0 }], failed: port.failed,
}) }));
vi.mock('../data/useChannels', () => ({
  useChannelStore: () => ({
    subscribe: () => () => {}, getVersion: () => 1, status: () => 'ready',
    readRefused: () => port.refused, channels: () => [{ id: 'abc', name: 'Announcements', messages: [], unread: 0 }],
  }),
}));

let view: Rendered | null = null;
beforeEach(() => {
  setPlatform('ios');
  port.app = { mode: 'authenticated', session: { user: { id: 'viewer' } },
    organizationID: 'org', confirmedMembershipScope: [{ organizationID: 'org', chapterID: 'here' }],
    dashboard: { member: { id: 'viewer', chapterID: 'here' }, cases: [], conversations: [{ id: 'd1', title: 'Anita', unreadCount: 0 }] } };
  port.refused = port.failed = false;
  port.focused = true;
  port.width = 951;
  port.replace.mockClear();
  port.work.mockReset().mockReturnValue({ rows: [
    { kind: 'task', title: 'Book room', task: { id: 't1' }, due: null },
    { kind: 'case', title: 'Leave request', item: { id: 'c1', reference: '17' }, due: null },
  ], failedReads: [], today: '2026-12-17', weekEnd: '2026-12-20' });
});
afterEach(async () => { await view?.unmount(); view = null; });
const scene = (name = 'conversation/[id]', id = 'd1', inboxOrigin?: string) =>
  detailLayout({ route: { name, params: { id, inboxOrigin } }, children: <textarea /> });

it('selects the active item and changes conversations without stacking another Back destination', async () => {
  view = await render(scene());
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(view.container.querySelector('[aria-selected=true]')?.textContent).toContain('Anita');
  const peer = view.container.querySelector<HTMLElement>('[aria-label^="Alice"]')!;
  await act(async () => peer.click());
  expect(port.replace).toHaveBeenCalledWith('/peer-conversation/alice');
  expect(view.container.textContent).toContain('Announcements');
  port.refused = port.failed = true;
  await view.rerender(scene());
  expect(view.container.textContent).not.toMatch(/Alice|Announcements/);
});
it('keeps only the original DM results when switching rows, intersected with current access', async () => {
  const origins: OriginMap = new Map([['inbox', {
    scope: JSON.stringify(['viewer', 'org', 'here']), keys: new Set(['direct-d1', 'peer-alice']),
  }]]);
  const filtered = () => <InboxOrigins.Provider value={origins}>
    {scene('conversation/[id]', 'd1', 'inbox')}
  </InboxOrigins.Provider>;
  view = await render(filtered());
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(view.container.textContent).not.toMatch(/Announcements|Schedule a meeting/);
  expect(view.container.textContent).toContain('Anita');
  await act(async () => view!.container.querySelector<HTMLElement>('[aria-label^="Alice"]')!.click());
  expect(port.replace).toHaveBeenCalledWith('/peer-conversation/alice?inboxOrigin=inbox');
  port.failed = true;
  await view.rerender(filtered());
  expect(view.container.textContent).not.toContain('Alice');
});

// #14617: Messages loaded an older page; a conversation
// opened from it is listed and selected, and only under the same account and hat.
it('lists and selects a conversation from a later Messages page, only in the same scope', async () => {
  const older = { id: 'd9', title: 'Bruno', unreadCount: 0 };
  const loaded = createLoadedDirect();
  publishLoadedDirect(loaded, { scope: loadedDirectScope(port.app)!, rows: [{ id: 'd1', title: 'Anita', unreadCount: 0 }, older] as never });
  const origins: OriginMap = new Map([['inbox', {
    scope: JSON.stringify(['viewer', 'org', 'here']), keys: new Set(['direct-d9']),
  }]]);
  const paged = () => <LoadedDirectRows.Provider value={loaded}><InboxOrigins.Provider value={origins}>
    {scene('conversation/[id]', 'd9', 'inbox')}
  </InboxOrigins.Provider></LoadedDirectRows.Provider>;
  view = await render(paged());
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(view.container.querySelector('[aria-selected=true]')?.textContent).toContain('Bruno');
  expect(view.container.textContent).not.toContain('Nothing to show yet.');
  expect(view.container.textContent.match(/Anita/g)).toBeNull();
  port.app = { ...port.app, sampleHat: 'steward' };
  await view.rerender(paged());
  expect(view.container.textContent).not.toContain('Bruno');
});

// #14617: the list follows each publish while it is shown, so
// a pager that clears its older pages clears them here, and Messages keeps
// only rows outside the first page, so a row the dashboard drops stays gone.
it('follows each publish and never brings back a row the first page dropped', async () => {
  const loaded = createLoadedDirect();
  const scope = loadedDirectScope(port.app)!;
  const row = (id: string, title: string): MemberConversation => ({ id, title, initials: title.slice(0, 2),
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', unreadCount: 0, latestMessage: null });
  const rows = [row('d1', 'Anita'), row('d2', 'Carmen'), row('d9', 'Bruno')];
  // The pager lists the first page as the dashboard has it, then its later rows.
  function Publisher({ firstPage }: { firstPage: MemberConversation[] }) {
    usePublishLoadedDirect(scope, useMemo(() => [...firstPage, ...rows.slice(2)], [firstPage]), firstPage);
    return null;
  }
  const paged = (firstPage: MemberConversation[]) => <LoadedDirectRows.Provider value={loaded}>
    <Publisher firstPage={firstPage} />{scene('conversation/[id]', 'd9')}
  </LoadedDirectRows.Provider>;
  const dashboard = port.app.dashboard as Record<string, unknown>;
  port.app = { ...port.app, dashboard: { ...dashboard, conversations: rows.slice(0, 2) } };
  view = await render(paged(rows.slice(0, 2)));
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(loaded.current?.rows.map(entry => entry.id)).toEqual(['d9']);
  expect(view.container.querySelector('[aria-selected=true]')?.textContent).toContain('Bruno');
  expect(view.container.textContent).toContain('Carmen');
  port.app = { ...port.app, dashboard: { ...dashboard, conversations: rows.slice(0, 1) } };
  await view.rerender(paged(rows.slice(0, 1)));
  expect(view.container.textContent).not.toContain('Carmen');
  await act(async () => publishLoadedDirect(loaded, { scope, rows: [] }));
  expect(view.container.textContent).not.toContain('Bruno');
  expect(view.container.textContent).toContain('Anita');
});

it.each(['locked', 'privacyCovered', 'assuranceUnavailable', 'sessionRestricted', 'sessionRestrictionPending'])('withdraws the list immediately on %s', async flag => {
  view = await render(scene());
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(view.container.textContent).toContain('Anita');
  port.app[flag] = true;
  await view.rerender(scene());
  expect(view.container.textContent).not.toMatch(/Alice|Anita|Announcements/);
});
it('selects task conversations from Messages and removes a failed snapshot', async () => {
  view = await render(scene('task-conversation/[id]', 't1'));
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(view.container.querySelector('[aria-selected=true]')?.textContent).toContain('Schedule a meeting');
  port.failed = true;
  await view.rerender(scene('task-conversation/[id]', 't1'));
  expect(view.container.textContent).not.toContain('Schedule a meeting');
});

it('drops old campaign titles before a membership switch finishes and holds reads until confirmed', async () => {
  view = await render(scene());
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(view.container.textContent).toContain('Anita');
  port.app.confirmedMembershipScope = [{ organizationID: 'org', chapterID: 'other' }];
  await view.rerender(scene());
  expect(view.container.textContent).not.toContain('Anita');
  await view.rerender(scene('issue/[id]', 'c1'));
  expect(port.work).not.toHaveBeenCalled();
  port.app.confirmedMembershipScope = [{ organizationID: 'org', chapterID: 'here' }];
  port.app.resumeDraftReads = { dashboard: true, memberships: true, staff: false };
  await view.rerender(scene('issue/[id]', 'c1'));
  expect(port.work).not.toHaveBeenCalled();
  port.app.resumeDraftReads = { dashboard: true, memberships: true, staff: true };
  await view.rerender(scene('issue/[id]', 'c1'));
  expect(view.container.textContent).toContain('Leave request');
});

it('does not start companion reads on the outer display and switches from a task to an issue when open', async () => {
  port.width = 466;
  view = await render(scene('task/[id]', 't1'));
  expect(port.work).not.toHaveBeenCalled();
  port.width = 951;
  await view.rerender(scene('task/[id]', 't1'));
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(view.container.querySelector('[aria-selected=true]')?.textContent).toContain('Book room');
  const next = view.container.querySelector<HTMLElement>('[aria-label^="Leave request"]')!;
  await act(async () => next.click());
  expect(port.replace).toHaveBeenCalledWith('/issue/c1');
});

// Record 15492: beside a fold the list a page was opened from
// stays in the first half, whatever kind of row it was. A flat screen is unchanged.
it.each([['work', 'My work', 'Vote on the contract'], ['messages', 'Messages', 'Anita'], ['home', null, null]] as const)(
  'keeps the %s tab beside a page opened from it, only while a fold divides the screen', async (tab, title, row) => {
    port.work.mockReturnValue({ rows: [
      { kind: 'vote', key: 'vote:v1', title: 'Vote on the contract', due: null, href: '/feature/voting' },
      { kind: 'reminder', key: 'personal:p1', personal: true, title: 'Call Dana', due: null, href: '/work' },
    ], failedReads: [], today: '2026-12-17', weekEnd: '2026-12-20' });
    const route = { key: 'forms-1', name: 'feature/[key]', params: { key: 'forms' } };
    const navigation = { getState: () => ({ routes: [
      { key: 'tabs-1', name: '(tabs)', state: { index: 1, routes: [{ name: 'home' }, { name: tab }] } }, route,
    ] }) };
    const page = (divided: boolean) => <WindowMetrics.Provider value={{ width: 951, height: 669, fontScale: 1 }}><ReadingRegions.Provider value={{ width: 951, height: 669, occlusions: [],
      divisions: divided ? [{ x: 455, y: 0, width: 0, height: 669 }] : [] }}>
      {detailLayout({ route, navigation, children: createElement('textarea') })}
    </ReadingRegions.Provider></WindowMetrics.Provider>;
    view = await render(page(true));
    await act(async () => { await vi.dynamicImportSettled(); });
    const list = () => view!.container.querySelector('[data-testid="reading-list"]');
    const draft = view.container.querySelector('textarea');
    if (title && row) {
      expect(list()?.textContent).toContain(title);
      expect(list()?.textContent).toContain(row);
      // A personal reminder opens only on My work itself.
      expect(list()?.textContent).not.toContain('Call Dana');
      if (tab === 'work') {
        expect(port.work).toHaveBeenLastCalledWith([], true, 'mine', 'all');
        await act(async () => list()!.querySelector<HTMLElement>('[aria-label^="Vote on the contract"]')!.click());
        expect(port.replace).toHaveBeenCalledWith('/feature/voting');
      }
    } else {
      expect(list()).toBeNull();
    }
    await view.rerender(page(false));
    expect(list()).toBeNull();
    expect(view.container.querySelector('textarea')).toBe(draft);
  });

it('selects the rows of the page already open, so a press cannot drop a vote begun there', async () => {
  port.work.mockReturnValue({ rows: [
    { kind: 'vote', key: 'vote:v1', title: 'Vote on the contract', due: null, href: '/feature/voting' },
    { kind: 'vote', key: 'vote:v2', title: 'Elect a committee member', due: null, href: '/feature/voting' },
    { kind: 'form', key: 'form:f1', title: 'Overtime pay claim', due: null, href: '/feature/forms' },
  ], failedReads: [], today: '2026-12-17', weekEnd: '2026-12-20' });
  const tabs = { key: 'tabs-1', name: '(tabs)', state: { index: 1, routes: [{ name: 'home' }, { name: 'work' }] } };
  const voting = { key: 'voting-1', name: 'feature/[key]', params: { key: 'voting' } };
  const page = (...between: { key: string; name: string }[]) => <WindowMetrics.Provider value={{ width: 951, height: 669, fontScale: 1 }}>
    <ReadingRegions.Provider value={{ width: 951, height: 669, occlusions: [], divisions: [{ x: 455, y: 0, width: 0, height: 669 }] }}>
      {detailLayout({ route: voting, navigation: { getState: () => ({ routes: [tabs, ...between, voting] }) }, children: createElement('textarea') })}
    </ReadingRegions.Provider></WindowMetrics.Provider>;
  const errors: string[] = [];
  const watched = vi.spyOn(console, 'error').mockImplementation((message: unknown) => { errors.push(String(message)); });
  view = await render(page());
  await act(async () => { await vi.dynamicImportSettled(); });
  const row = (title: string) => view!.container.querySelector<HTMLElement>(`[aria-label^="${title}"]`)!;
  for (const title of ['Vote on the contract', 'Elect a committee member']) {
    expect(row(title).getAttribute('aria-selected')).toBe('true');
    await act(async () => row(title).click());
  }
  expect(port.replace).not.toHaveBeenCalled();
  await act(async () => row('Overtime pay claim').click());
  expect(port.replace).toHaveBeenCalledWith('/feature/forms');
  // Two votes share an address, never a React key.
  expect(errors.filter((message) => message.includes('same key'))).toEqual([]);
  watched.mockRestore();
  // Opened from a task that My work opened, the list is still there.
  await view.rerender(page({ key: 'task-1', name: 'task/[id]' }));
  expect(view.container.querySelector('[data-testid="reading-list"]')?.textContent).toContain('Overtime pay claim');
});

it('names every kind that did not load beside a fold, and only tasks on a flat screen', async () => {
  const retry = vi.fn();
  port.work.mockReturnValue({ rows: [], failedReads: ['forms', 'personalReminders', 'ballots'], loading: false, tasksLoading: false, retry,
    today: '2026-12-17', weekEnd: '2026-12-20' });
  const page = (divided: boolean) => <WindowMetrics.Provider value={{ width: 951, height: 669, fontScale: 1 }}>
    <ReadingRegions.Provider value={{ width: 951, height: 669, occlusions: [], divisions: divided ? [{ x: 455, y: 0, width: 0, height: 669 }] : [] }}>
      {scene('task/[id]', 't1')}
    </ReadingRegions.Provider></WindowMetrics.Provider>;
  view = await render(page(true));
  await act(async () => { await vi.dynamicImportSettled(); });
  const list = () => view!.container.querySelector('[data-testid="reading-list"]')!;
  // Personal reminders are never listed here, so nothing is said about them.
  expect(list().textContent).toContain('Some of your work could not be loaded: Forms, Votes. Everything else is shown below.');
  expect(list().textContent).not.toContain('Nothing to show yet.');
  await act(async () => Array.from(list().querySelectorAll('button')).find(button => button.textContent === 'Try again')!.click());
  expect(retry).toHaveBeenCalledTimes(1);
  await view.rerender(page(false));
  expect(list().textContent).not.toMatch(/could not be/);
});
