// @vitest-environment jsdom
// #13579 area 3: the Chapter tasks screen is retired. Its route sends a plain
// link to My work's Chapter view and a linked task to the task's own screen,
// and keeps only the two tools the Display sheet opens: Saved filters (whose
// filter is the one My work applies) and Archived tasks with Restore, each for
// the people the old screen offered it to.
import { createElement as h, type ReactNode } from 'react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { myWorkFiltersFor, resetMyWorkFilters } from '../lib/myWorkFilters';
import { stubPlainRequire } from '../testing/plainRequire';
import { render, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

const port = vi.hoisted(() => ({ app: {} as Record<string, unknown>, back: vi.fn(), restore: null as null | ((id: string) => void) }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({
  useRouter: () => ({ back: port.back }),
  Redirect: ({ href }: { href: unknown }) => h('a', { 'data-redirect': JSON.stringify(href) }),
}));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ screenName, children }: { screenName: string; children?: ReactNode }) => h('main', { 'aria-label': screenName }, children) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./NativeTaskArchive', () => ({
  NativeTaskArchive: ({ onRestored }: { onRestored: (id: string) => void }) => { port.restore = onRestored; return h('section', null, 'archive'); },
}));
vi.mock('./WorkFilterPresetsCard', () => ({
  WorkFilterButton: ({ label, onPress }: { label: string; onPress: () => void }) => h('button', { onClick: onPress }, label),
  WorkFilterPresetsCard: ({ scope, query, onQuery }: { scope: string; query: string; onQuery: (query: string) => void }) =>
    h('button', { 'data-scope': scope, 'data-query': query, onClick: () => onQuery('room') }, 'Apply room'),
}));

import { ChapterTasksRoute } from './ChapterTaskTools';

afterAll(stubPlainRequire({ '../lib/config': { mobileConfig: { supabaseUrl: 'https://backend.example' } } }));

const steward = {
  mode: 'authenticated', session: { user: { id: 'staff-a' } }, memberLanguage: 'en', organizationID: 'org-a', sessionRestricted: false,
  chapterMemberships: [{ organizationID: 'org-a', chapterID: 'chapter-a', selected: true }],
  chapterRoles: ['steward'], organizationRoles: [], authorizedRoles: ['steward'], dashboard: { member: { chapterID: 'chapter-a' } }, sampleHat: null,
};

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  resetMyWorkFilters();
  port.back.mockReset();
  port.restore = null;
});

const redirect = () => JSON.parse(screen!.container.querySelector('a')?.getAttribute('data-redirect') ?? 'null');
const text = () => screen!.container.textContent ?? '';

describe('links to the retired screen', () => {
  it('opens My work on Campaign', async () => {
    port.app = steward;
    screen = await render(h(ChapterTasksRoute, {}));
    expect(redirect()).toEqual({ pathname: '/work', params: { scope: 'chapter' } });
  });

  it('opens a linked task on its own screen', async () => {
    port.app = steward;
    screen = await render(h(ChapterTasksRoute, { source: 'task/1 a' }));
    expect(redirect()).toBe('/task/task%2F1%20a');
  });
});

describe('Saved filters', () => {
  it('edits the filter My work applies, and choosing one shows Campaign', async () => {
    port.app = steward;
    screen = await render(h(ChapterTasksRoute, { view: 'filters' }));
    expect(screen.container.querySelector('main')?.getAttribute('aria-label')).toBe('Saved filters');
    const card = screen.container.querySelector('[data-scope]')!;
    expect(card.getAttribute('data-scope')).toContain('chapter-a');
    (card as HTMLButtonElement).click();
    expect(myWorkFiltersFor('staff-a')).toMatchObject({ scope: 'chapter', query: 'room' });
    await screen.rerender(h(ChapterTasksRoute, { view: 'filters' }));
    expect(screen.container.querySelector('[data-scope]')?.getAttribute('data-query')).toBe('room');
    const reset = [...screen.container.querySelectorAll('button')].find((button) => button.textContent === 'Reset filter') as HTMLButtonElement;
    reset.click();
    expect(myWorkFiltersFor('staff-a').query).toBe('');
  });

  // Ledger 1700: while the session settles, the page loads, not refuses.
  it('says it is loading while the app is still settling the session', async () => {
    const settling: ReadonlyArray<readonly [Record<string, unknown>, string]> = [[{ ...steward, mode: 'booting' }, 'filters'], [{ ...steward, dashboard: null }, 'archived']];
    for (const [app, view] of settling) {
      port.app = app;
      screen = await render(h(ChapterTasksRoute, { view }));
      expect(text()).toContain('Loading campaign tasks');
      expect(text()).not.toContain("Only staff who manage the campaign's tasks can open this.");
      await screen.unmount(); screen = null;
    }
  });

  it('is not offered to a worker, or in a restricted session', async () => {
    port.app = { ...steward, chapterRoles: ['member'], authorizedRoles: ['member'] };
    screen = await render(h(ChapterTasksRoute, { view: 'filters' }));
    expect(text()).toContain("Only staff who manage the campaign's tasks can open this.");
    expect(screen.container.querySelector('[data-scope]')).toBeNull();
    await screen.unmount();
    port.app = { ...steward, sessionRestricted: true };
    screen = await render(h(ChapterTasksRoute, { view: 'filters' }));
    expect(screen.container.querySelector('[data-scope]')).toBeNull();
  });
});

it('opens the shared quick-add sheet from the old New task address', async () => {
  port.app = steward;
  screen = await render(h(ChapterTasksRoute, { view: 'new' }));
  expect(redirect()).toEqual({ pathname: '/work', params: { add: 'task' } });
  expect(screen.container.querySelector('form')).toBeNull();
});

describe('Archived tasks', () => {
  it('lists archived tasks for a campaign staff hat, and a restore makes My work read again', async () => {
    port.app = steward;
    screen = await render(h(ChapterTasksRoute, { view: 'archived' }));
    expect(screen.container.querySelector('main')?.getAttribute('aria-label')).toBe('Archived tasks');
    expect(text()).toContain('archive');
    expect(myWorkFiltersFor('staff-a').revision).toBe(0);
    port.restore?.('task-1');
    expect(myWorkFiltersFor('staff-a').revision).toBe(1);
  });

  it('is not offered in the demo, or when the chosen campaign is not the dashboard\'s', async () => {
    port.app = { ...steward, sampleHat: 'steward' };
    screen = await render(h(ChapterTasksRoute, { view: 'archived' }));
    expect(text()).not.toContain('archive');
    await screen.unmount();
    port.app = { ...steward, dashboard: { member: { chapterID: 'chapter-b' } } };
    screen = await render(h(ChapterTasksRoute, { view: 'archived' }));
    expect(text()).not.toContain('archive');
  });

  it('reads in Spanish', async () => {
    port.app = { ...steward, memberLanguage: 'es', sampleHat: 'steward' };
    screen = await render(h(ChapterTasksRoute, { view: 'archived' }));
    expect(screen.container.querySelector('main')?.getAttribute('aria-label')).toBe('Tareas archivadas');
    expect(text()).toContain('Solo el personal que gestiona las tareas de la campaña puede abrir esto.');
  });
});
