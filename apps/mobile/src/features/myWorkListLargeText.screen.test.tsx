// @vitest-environment jsdom
// The #13735 reader's finding: at large text sizes My work passes no line
// limit, so a row's title and grey line wrap instead of being cut off. Drawn
// through the shared work row (WorkRow.tsx, ledger 1494), a default of one
// line once replaced that missing value; this test fails on that code.
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MyWorkTask } from '../services/myWorkTasks';
import { Dimensions, render, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import { MyWorkList } from './MyWorkList';

// Each stand-in is one stable value, as the app's hooks are between renders.
const port = vi.hoisted(() => ({
  load: vi.fn<(userID: string, chapterID: string | null) => Promise<MyWorkTask[]>>(),
  push: vi.fn(),
  announce: vi.fn(),
  writer: { client: vi.fn(), isCurrent: vi.fn() },
  app: {
    mode: 'authenticated', memberLanguage: 'en',
    session: { access_token: 'token', user: { id: 'member-a' } },
    dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [] },
    authorizedRoles: ['steward'], regionalFormats: null,
  },
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
// The status pill (ledger 1514, #13738) marked so a test can find it beside the wrapping title.
vi.mock('../components/ui', async () => ({
  ...(await import('../testing/uiStandIn')),
  StatusPill: ({ label, tone }: { label: string; tone: string }) => h('b', { 'data-pill': tone }, label),
}));
// The app's Text, with its line limit on the element so a test can read it.
vi.mock('../components/Text', () => ({
  Text: ({ numberOfLines, children }: { numberOfLines?: number; children?: ReactNode }) => h('span', { 'data-lines': numberOfLines === undefined ? 'none' : String(numberOfLines) }, children),
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: port.push }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => port.announce }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York' }) }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => null }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({}) }));
vi.mock('../lib/useBusinessWriter', () => ({ useBusinessWriter: () => port.writer }));
vi.mock('../services/myWorkTasks', async (original) => ({
  ...(await original() as typeof import('../services/myWorkTasks')),
  loadMyWorkTasks: port.load,
}));
const NO_OTHER_KINDS = { forms: [], templates: [], reminders: [], ballots: [], appointments: [] };
vi.mock('../services/myWorkKinds', () => ({ loadMyWorkKinds: async () => NO_OTHER_KINDS }));

const TITLE = 'Call Luis about the overtime that was denied on the night shift last week';
let screen: Rendered | null = null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T15:00:00Z'));
  port.load.mockResolvedValue([{
    id: 'task-1', title: TITLE, status: 'in_progress', priority: 'high', workstream: 'Night shift',
    dueDate: '2026-12-09', doneAt: null, updatedAt: '2026-12-01T14:00:00Z',
  }]);
});
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function linesAt(fontScale: number) {
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });
  screen = await render(h(MyWorkList, { cases: [] }));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  const line = (text: string) => [...screen!.container.querySelectorAll('[data-lines]')].find((node) => node.textContent === text)?.getAttribute('data-lines');
  const pill = screen!.container.querySelector('[data-pill]');
  return { title: line(TITLE), meta: line('Task · Night shift'), pill: pill ? `${pill.textContent} (${pill.getAttribute('data-pill')})` : null };
}

it('lets a row’s title and grey line wrap at large text sizes, with its status pill in place', async () => {
  const shown = await linesAt(1.4);
  expect(shown).toMatchObject({ title: 'none', meta: 'none' });
  expect(shown.pill).toMatch(/^In progress \(\w+\)$/u);
});

it('keeps each to one line at ordinary text sizes, with the same pill', async () => {
  const shown = await linesAt(1);
  expect(shown).toMatchObject({ title: '1', meta: '1' });
  expect(shown.pill).toMatch(/^In progress \(\w+\)$/u);
});
