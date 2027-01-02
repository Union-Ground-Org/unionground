// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { press, render, type Rendered } from '../../testing/reactNativeStandIn';
import { writeSpanishDatesAsAnIphone } from '../../testing/iphoneSpanishDates';
import { WelcomeBackView } from './WelcomeBack';

const port = vi.hoisted(() => ({
  language: 'en',
  ballots: vi.fn(),
  events: vi.fn(),
  push: vi.fn(),
  unreadBeyondList: 0,
  organizationID: 'org-a',
  notifications: [] as { id: string; title: string; body: string; kind: string; readAt: string | null; createdAt: string; copyKey?: string; sourceChapterID?: string }[],
}));

vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: port.push }) }));
vi.mock('../../components/ui', async () => ({
  ...await import('../../testing/uiStandIn'),
  Notice: ({ children }: { children: string }) => createElement('div', { 'aria-live': 'polite' }, children),
}));
vi.mock('../../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: port.language }) }));
vi.mock('../../theme/ThemeProvider', async () => {
  const { defaultThemeKey, resolveTheme } = await import('../../theme/tokens');
  return { useTheme: () => resolveTheme(defaultThemeKey) };
});
vi.mock('../../state/AppProvider', () => ({
  useApp: () => ({
    sampleHat: 'member',
    mode: 'authenticated',
    organizationID: port.organizationID,
    chapterMemberships: [{ chapterID: '11111111-1111-4111-8111-111111111111', organizationID: 'org-a' }, { chapterID: 'birch', organizationID: 'org-a' }, { chapterID: 'alder', organizationID: 'org-b' }],
    session: { user: { id: 'sample-member' } },
    dashboard: { member: { chapterID: '11111111-1111-4111-8111-111111111111', firstName: 'Avery' }, notifications: port.notifications, cases: [], unreadNotificationsBeyondList: port.unreadBeyondList },
  }),
}));
vi.mock('../../services/supabase', () => ({
  createCapturedSessionRpcClient: vi.fn(),
  loadMobileBallots: port.ballots,
  getSupabaseClient: () => ({
    from: () => {
      const query = { select: () => query, gte: () => query, lte: () => query, is: () => query,
        or: () => query, order: () => query, limit: port.events };
      return query;
    },
  }),
}));

let screen: Rendered | undefined;
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
  port.ballots.mockReset();
  port.events.mockReset();
  port.unreadBeyondList = 0;
  port.notifications = [];
});

describe('native Welcome Back details', () => {
  it('shows the Home unread total and offers updates even when none of those notices is loaded', async () => {
    port.language = 'en';
    port.unreadBeyondList = 205;
    port.ballots.mockResolvedValue([]);
    port.events.mockResolvedValue({ data: [], error: null });
    screen = await render(<WelcomeBackView onDismiss={vi.fn()} />);
    expect(screen.container.textContent).toContain('205 unread updates');
    const action = screen.container.querySelector('[role="button"][aria-label="Catch up on 205 updates"]');
    expect(action).not.toBeNull();
    await press(action!);
    expect(port.push).toHaveBeenLastCalledWith('/notifications');
  });

  it.each([
    { language: 'en', missing: 'events', message: 'We couldn’t load upcoming meetings.', retry: 'Try again', home: 'Show my full Home' },
    { language: 'es', missing: 'openPolls', message: 'No se pudieron cargar las votaciones abiertas.', retry: 'Reintentar', home: 'Mostrar mi inicio completo' },
  ])('announces missing $missing in $language and retries', async ({ language, missing, message, retry, home }) => {
    port.language = language;
    port.ballots.mockResolvedValue([{ id: 'poll-a', title: 'Contract vote', closed: false, receiptCode: null }]);
    port.events.mockResolvedValue({ data: [{ id: 'event-a', title: 'Campaign meeting', starts_at: '2035-01-01T14:00:00Z' }], error: null });
    if (missing === 'events') port.events.mockResolvedValueOnce({ data: null, error: { code: '503' } });
    else port.ballots.mockRejectedValueOnce(new Error('offline'));
    const dismiss = vi.fn();
    screen = await render(<WelcomeBackView onDismiss={dismiss} />);
    const { container } = screen;
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe(message);
    expect(container.textContent).toContain(missing === 'events' ? 'Contract vote' : 'Campaign meeting');
    const homeButton = container.querySelector(`[role="button"][aria-label="${home}"]`);
    expect(homeButton).not.toBeNull();
    await press(container.querySelector(`[role="button"][aria-label="${retry}"]`)!);
    expect(missing === 'events' ? port.events : port.ballots).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[aria-live="polite"]')).toBeNull();
    expect(container.textContent).toContain('Campaign meeting');
    await press(homeButton!);
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it.each([['en', 'Jan 3'], ['es', '3 ene']])('writes the next meeting\u2019s day as an iPhone reader expects in %s (#15653)', async (language, day) => {
    port.language = language;
    port.ballots.mockResolvedValue([]);
    port.events.mockResolvedValue({ data: [{ id: 'event-a', title: 'Campaign meeting', starts_at: '2035-01-03T17:00:00Z' }], error: null });
    writeSpanishDatesAsAnIphone();
    try {
      screen = await render(<WelcomeBackView onDismiss={vi.fn()} />);
      expect(screen.container.textContent).toContain('Campaign meeting');
      expect(screen.container.textContent).toContain(day);
    } finally {
      vi.mocked(Intl.DateTimeFormat).mockRestore();
      vi.mocked(Date.prototype.toLocaleDateString).mockRestore();
    }
  });

  it('shows the normal fallback only after both reads confirm there is nothing upcoming', async () => {
    port.language = 'en';
    port.ballots.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
    port.events.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ data: [], error: null });
    screen = await render(<WelcomeBackView onDismiss={vi.fn()} />);
    const { container } = screen;
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe('We couldn’t load upcoming meetings or open votes.');
    expect(container.textContent).not.toContain('Your campaign kept moving');
    expect(container.textContent).not.toContain('Open organizing rights');
    await press(container.querySelector('[role="button"][aria-label="Try again"]')!);
    expect(container.querySelector('[aria-live="polite"]')).toBeNull();
    expect(container.textContent).toContain('Your campaign kept moving');
    expect(container.textContent).toContain('Open organizing rights');
  });

  it.each<['en' | 'es', string, string]>([
    ['es', 'Your committee member changed', 'Cambió tu miembro del comité'],
    ['en', 'Cambió tu miembro del comité', 'Your committee member changed'],
  ])('localizes the newest unread accepted-handoff notice title when reading in %s (#13855)', async (language, storedTitle, displayedTitle) => {
    port.language = language;
    port.notifications = [{
      id: 'handoff-1', kind: 'general', title: storedTitle, body: '',
      readAt: null, createdAt: '2026-12-16T20:00:00Z',
    }];
    port.ballots.mockResolvedValue([]);
    port.events.mockResolvedValue({ data: [], error: null });
    screen = await render(<WelcomeBackView onDismiss={vi.fn()} />);
    expect(screen.container.textContent).toContain(displayedTitle);
    expect(screen.container.textContent).not.toContain(storedTitle);
  });

  it.each<['en' | 'es', string]>([
    ['en', 'A new issue is waiting for a committee member'], ['es', 'Un asunto nuevo todavía no tiene un miembro del comité a cargo'],
  ])('names a new issue by the campaign that is open, as Activity does, in %s (#16124)', async (language, displayedTitle) => {
    port.language = language;
    port.notifications = [{ id: 'case-1', kind: 'cases', copyKey: 'case.waiting.new.other_chapter', sourceChapterID: '11111111-1111-4111-8111-111111111111',
      title: 'A new issue is waiting in another campaign', body: 'Look on the Committee desk. Some issues show only while that campaign is open.', readAt: null, createdAt: '2026-12-30T12:00:00Z' }];
    port.ballots.mockResolvedValue([]);
    port.events.mockResolvedValue({ data: [], error: null });
    screen = await render(<WelcomeBackView onDismiss={vi.fn()} />);
    expect(screen.container.textContent).toContain(displayedTitle);
  });

  it.each([
    ['its campaign is open', '11111111-1111-4111-8111-111111111111', 'A new issue is in your Issue queue'],
    ['another campaign of the organization', 'birch', 'A new issue is in another campaign'],
    ['another organization', 'alder', 'A new issue is in another campaign'],
    ['an organization the phone cannot tell', 'elsewhere', 'A new issue is in another campaign'],
  ])('puts a new issue in the open Issue queue only when it is there: %s (#16124)', async (_whose, sourceChapterID, displayedTitle) => {
    port.language = 'en';
    port.notifications = [{ id: 'case-2', kind: 'cases', copyKey: 'case.queue.new.other_chapter', sourceChapterID,
      title: 'A new issue is in another campaign', body: 'The Issue queue lists it while that campaign is open.', readAt: null, createdAt: '2026-12-30T12:00:00Z' }];
    port.ballots.mockResolvedValue([]);
    port.events.mockResolvedValue({ data: [], error: null });
    screen = await render(<WelcomeBackView onDismiss={vi.fn()} />);
    expect(screen.container.textContent).toContain(displayedTitle);
  });
});
