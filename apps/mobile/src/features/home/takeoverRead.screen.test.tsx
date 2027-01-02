// @vitest-environment jsdom
import { act, createContext, createElement, useContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HatKey } from '../../lib/hatFunctions';
import type { HomeTakeover } from '../../lib/memberHomeShared';
import type { AppMode } from '../../state/AppProvider';
import { useSharedDemoVisit } from '../../state/useSharedDemoVisit';
import { press, render, type Rendered } from '../../testing/reactNativeStandIn';
import { HomeTakeoverCards } from './HomeTakeoverCards';

const VisitContext = createContext<ReturnType<typeof useSharedDemoVisit>>(null);

const port = vi.hoisted(() => ({
  mode: 'authenticated' as AppMode,
  memberLanguage: 'en',
  sampleHat: null as HatKey | null,
  liveSampleBackend: false,
  session: null as { user: { id: string }; access_token: string } | null,
  dashboardReady: true,
  load: vi.fn(),
  clock: vi.fn<() => Promise<{ data: unknown; error: unknown }>>(),
  markConversationRead: vi.fn(),
  markMemberBroadcastRead: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
  writer: {},
}));

vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: port.push }) }));
vi.mock('../../components/ui', async () => ({
  ...await import('../../testing/uiStandIn'),
  Notice: ({ children }: { children: string }) => createElement('div', { 'aria-live': 'polite' }, children),
}));
vi.mock('../../theme/ThemeProvider', async () => {
  const { defaultThemeKey, resolveTheme } = await import('../../theme/tokens');
  return { useTheme: () => resolveTheme(defaultThemeKey) };
});
vi.mock('../../state/AppProvider', () => ({
  useApp: () => ({
    mode: port.mode,
    memberLanguage: port.memberLanguage,
    sampleHat: port.sampleHat,
    sharedDemoVisit: useContext(VisitContext),
    liveSampleBackend: port.liveSampleBackend,
    session: port.session,
    organizationID: 'organization-a',
    chapterMemberships: [{ chapterID: 'chapter-a', selected: true }],
    refresh: port.refresh,
    captureAuthenticatedSessionGuard: () => () => true,
  }),
}));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
vi.mock('../../services/memberHome', () => ({
  loadMemberHomeTakeover: port.load,
  markMemberBroadcastRead: port.markMemberBroadcastRead,
}));
vi.mock('../../services/supabase', () => ({
  captureSessionWriter: () => port.writer,
  createCapturedSessionRpcClient: () => ({ rpc: port.clock }),
  markConversationRead: port.markConversationRead,
}));

const takeover: HomeTakeover = {
  enabled: true,
  message: {
    id: 'message-a', conversationId: 'conversation-a', senderName: 'Avery',
    body: 'Fixture committee member message', truncated: false, createdAt: '2026-11-24T05:15:00Z',
  },
  broadcast: {
    id: 'broadcast-a', title: 'Fixture campaign announcement', body: 'Fixture announcement body',
    sender: null, truncated: false, publishedAt: '2026-11-24T05:15:00Z', audience: 'chapter',
  },
};
let screen: Rendered | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  port.mode = 'authenticated';
  port.memberLanguage = 'en';
  port.dashboardReady = true;
  port.sampleHat = null;
  port.liveSampleBackend = false;
  port.session = { user: { id: 'fixture-member' }, access_token: 'fixture-token' };
  port.load.mockResolvedValue(takeover);
  port.clock.mockReset().mockResolvedValue({ error: null, data: { released: true,
    organization: { timeZone: 'America/New_York' }, chapters: [{ chapterId: 'chapter-a', timeZone: 'America/Chicago' }],
    memberClock: { chapterId: 'chapter-a', timeZone: 'America/Los_Angeles' },
  } });
});

afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
});

function markReadButtons() {
  return Array.from(screen!.container.querySelectorAll('[role="button"][aria-label="Mark read"]'));
}

function HomePage() {
  const visit = useSharedDemoVisit(port.mode, port.session?.user.id, port.sampleHat);
  return (
    <VisitContext.Provider value={visit}>
      {port.mode === 'authenticated' && port.dashboardReady ? <HomeTakeoverCards /> : null}
    </VisitContext.Provider>
  );
}

describe('native Home takeover read marks', () => {
  it.each([
    ['en', 'We couldn’t load unread updates.', 'Try again'],
    ['es', 'No se pudieron cargar las actualizaciones sin leer.', 'Reintentar'],
  ])('announces a failed Home read and retries in %s', async (language, message, retry) => {
    port.memberLanguage = language;
    port.sampleHat = 'member';
    port.liveSampleBackend = true;
    port.load.mockRejectedValueOnce(new Error('offline'));
    screen = await render(<HomePage />);
    expect(screen.container.querySelector('[aria-live="polite"]')?.textContent).toBe(message);
    await press(screen.container.querySelector(`[role="button"][aria-label="${retry}"]`)!);
    expect(port.load).toHaveBeenCalledTimes(2);
    expect(screen.container.querySelector('[aria-live="polite"]')).toBeNull();
    expect(screen.container.textContent).toContain('Fixture committee member message');
  });

  it('says that the committee member’s message is a chart, never its code (#14614)', async () => {
    port.load.mockResolvedValue({ ...takeover, message: { ...takeover.message!, body: '[pulse-chart:123e4567-e89b-42d3-a456-426614174000]' } });
    screen = await render(<HomePage />);
    expect(screen.container.textContent).toContain('Shared chart');
    expect(screen.container.textContent).not.toContain('pulse-chart:');
  });

  it('stays quiet when the server returns the disabled Home slot', async () => {
    port.load.mockResolvedValueOnce({ enabled: false, message: null, broadcast: null });
    screen = await render(<HomePage />);
    expect(screen.container.textContent).toBe('');
  });

  it('offers Spanish actions without changing what they do during a demo visit', async () => {
    port.memberLanguage = 'es';
    port.sampleHat = 'member';
    port.liveSampleBackend = true;
    screen = await render(<HomePage />);

    const conversation = screen.container.querySelector('[role="button"][aria-label="Abrir conversación"]');
    const markRead = screen.container.querySelectorAll('[role="button"][aria-label="Marcar como leído"]');
    expect(screen.container.querySelector('[aria-label="Actualizaciones sin leer"]')).not.toBeNull();
    expect(conversation).not.toBeNull();
    expect(markRead).toHaveLength(2);
    await press(conversation!);
    expect(port.push).toHaveBeenCalledWith('/conversation/conversation-a');

    await press(markRead[0]!);
    expect(screen.container.textContent).not.toContain('Fixture committee member message');
    expect(screen.container.textContent).toContain('Fixture campaign announcement');
    expect(port.markConversationRead).not.toHaveBeenCalled();
    expect(port.markMemberBroadcastRead).not.toHaveBeenCalled();
    expect(port.load).toHaveBeenCalledTimes(1);
  });

  it('shows failed read feedback in Spanish', async () => {
    port.memberLanguage = 'es';
    port.markConversationRead.mockRejectedValueOnce(new Error('read refused'));
    screen = await render(<HomePage />);
    await press(screen.container.querySelector('[role="button"][aria-label="Marcar como leído"]')!);
    expect(screen.container.textContent).toContain('No se pudo marcar como leído. Inténtalo de nuevo.');
  });

  it.each([
    { index: 0, dismissed: 'Fixture committee member message', remaining: 'Fixture campaign announcement' },
    { index: 1, dismissed: 'Fixture campaign announcement', remaining: 'Fixture committee member message' },
  ])('dismisses "$dismissed" on a shared demo account without writing or refreshing', async ({ index, dismissed, remaining }) => {
    port.sampleHat = 'member';
    port.liveSampleBackend = true;
    screen = await render(<HomePage />);
    const buttons = markReadButtons();
    expect(buttons).toHaveLength(2);

    await press(buttons[index]!);
    expect(screen.container.textContent).not.toContain(dismissed);
    expect(screen.container.textContent).toContain(remaining);
    expect(markReadButtons()).toHaveLength(1);

    expect(port.markConversationRead).not.toHaveBeenCalled();
    expect(port.markMemberBroadcastRead).not.toHaveBeenCalled();
    expect(port.refresh).not.toHaveBeenCalled();
    expect(port.load).toHaveBeenCalledTimes(1);
  });

  it.each([
    { language: 'en', message: 'MESSAGE FROM YOUR COMMITTEE · Nov 23, 2026, 9:15 PM PST', sender: 'Avery wrote to you', announcement: 'CAMPAIGN ANNOUNCEMENT · Nov 23, 2026, 9:15 PM PST' },
    { language: 'es', message: 'MENSAJE DE TU COMITÉ · 23 nov 2026, 9:15 p. m. PST', sender: 'Avery te escribió', announcement: 'COMUNICADO DE LA CAMPAÑA · 23 nov 2026, 9:15 p. m. PST' },
  ])('shows the Home update headings and dates in $language', async ({ language, message, sender, announcement }) => {
    port.memberLanguage = language;
    screen = await render(<HomePage />);
    await act(async () => { await vi.dynamicImportSettled(); });

    expect.soft(screen.container.textContent).toContain(message);
    expect.soft(screen.container.textContent).toContain(sender);
    expect.soft(screen.container.textContent).toContain(announcement);
    expect(screen.container.textContent).toContain('Fixture campaign announcement');
    expect(screen.container.textContent).toContain('Fixture committee member message');
  });

  it.each([
    { language: 'en', sender: 'The committee wrote to you', announcement: 'ANNOUNCEMENT · Nov 23, 2026, 9:15 PM PST' },
    { language: 'es', sender: 'El comité te escribió', announcement: 'COMUNICADO · 23 nov 2026, 9:15 p. m. PST' },
  ])('shows the unnamed committee member and organization announcement headings in $language', async ({ language, sender, announcement }) => {
    port.memberLanguage = language;
    port.load.mockResolvedValue({
      ...takeover,
      message: { ...takeover.message!, senderName: null },
      broadcast: { ...takeover.broadcast!, audience: 'organization' },
    } satisfies HomeTakeover);
    screen = await render(<HomePage />);
    await act(async () => { await vi.dynamicImportSettled(); });

    expect.soft(screen.container.textContent).toContain(sender);
    const textElements = Array.from(screen.container.querySelectorAll('span'), (element) => element.textContent);
    expect(textElements).toContain(announcement);
  });

  // #11607: the server stamps a published notice's sender as "Union officers"
  // or "Chapter steward"; a sender a person wrote stays as written.
  it.each([
    { sender: 'Union officers', en: 'Union officers', es: 'Dirigentes del sindicato' },
    // #15889: a Regional rep's notice names the region, as it is written.
    { sender: 'Regional rep · East County', en: 'Regional rep · East County', es: 'Regional rep · East County' },
    { sender: 'Campaign committee', en: 'Campaign committee', es: 'Comité de la campaña' },
    { sender: 'Bargaining Team', en: 'Bargaining Team', es: 'Bargaining Team' },
  ])('names the announcement sender $sender in the language on screen', async ({ sender, en, es }) => {
    port.load.mockResolvedValue({ ...takeover, broadcast: { ...takeover.broadcast!, sender } } satisfies HomeTakeover);
    screen = await render(<HomePage />);
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(screen.container.textContent).toContain(en);

    port.memberLanguage = 'es';
    await screen.rerender(<HomePage />);
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(screen.container.textContent).toContain(es);
    if (es !== en) expect(screen.container.textContent).not.toContain(en);
  });

  // #11607: the steward desk stamps a reply with the fixed name "Chapter
  // steward"; the Home card named it in English to a Spanish reader.
  it.each<{ language: 'en' | 'es'; heading: string; english: string | null }>([
    { language: 'en', heading: 'Campaign committee wrote to you', english: null },
    { language: 'es', heading: 'Comité de la campaña te escribió', english: 'Campaign committee' },
  ])('names the fixed committee member sender in $language on the message card', async ({ language, heading, english }) => {
    port.memberLanguage = language;
    port.load.mockResolvedValue({ ...takeover, message: { ...takeover.message!, senderName: 'Campaign committee' } } satisfies HomeTakeover);
    screen = await render(<HomePage />);
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(screen.container.textContent).toContain(heading);
    if (english) expect(screen.container.textContent).not.toContain(english);
  });

  it('keeps a shared demo dismissal from hiding the next account’s card', async () => {
    port.sampleHat = 'member';
    port.liveSampleBackend = true;
    screen = await render(<HomePage />);
    const [button] = markReadButtons();
    expect(button).toBeDefined();
    await press(button!);
    expect(screen.container.textContent).not.toContain('Fixture committee member message');

    port.sampleHat = null;
    port.session = { user: { id: 'fixture-next-member' }, access_token: 'fixture-next-token' };
    await screen.rerender(<HomePage />);
    expect(screen.container.textContent).toContain('Fixture committee member message');
  });

  it.each(['foreground resume', 'campaign switch'])('keeps both read marks through a %s', async (transition) => {
    port.sampleHat = 'member';
    port.liveSampleBackend = true;
    screen = await render(<HomePage />);
    const buttons = markReadButtons();
    expect(buttons).toHaveLength(2);
    await press(buttons[0]!);
    await press(buttons[1]!);
    expect(markReadButtons()).toHaveLength(0);

    port.dashboardReady = false;
    if (transition === 'foreground resume') {
      port.mode = 'booting';
      port.sampleHat = null;
    }
    await screen.rerender(<HomePage />);
    expect(screen.container.textContent).toBe('');
    port.dashboardReady = true;
    port.mode = 'authenticated';
    port.sampleHat = 'member';
    await screen.rerender(<HomePage />);

    expect(port.load).toHaveBeenCalledTimes(2);
    expect(markReadButtons()).toHaveLength(0);
    expect(port.markConversationRead).not.toHaveBeenCalled();
    expect(port.markMemberBroadcastRead).not.toHaveBeenCalled();
    expect(port.refresh).not.toHaveBeenCalled();
  });

  it.each(['sign out', 'different user', 'different persona'])('shows unread cards again after %s', async (transition) => {
    port.sampleHat = 'member';
    port.liveSampleBackend = true;
    screen = await render(<HomePage />);
    const buttons = markReadButtons();
    expect(buttons).toHaveLength(2);
    await press(buttons[0]!);
    await press(buttons[1]!);
    expect(markReadButtons()).toHaveLength(0);

    const previousSession = port.session;
    if (transition === 'sign out') {
      port.mode = 'signedOut';
      port.session = null;
      port.sampleHat = null;
    } else if (transition === 'different user') {
      port.session = { user: { id: 'fixture-next-member' }, access_token: 'fixture-next-token' };
    } else {
      port.sampleHat = 'steward';
    }
    await screen.rerender(<HomePage />);
    expect(markReadButtons()).toHaveLength(transition === 'sign out' ? 0 : 2);
    port.mode = 'authenticated';
    port.session = previousSession;
    port.sampleHat = 'member';
    await screen.rerender(<HomePage />);
    expect(markReadButtons()).toHaveLength(2);
  });

  it.each([
    { interruption: 'same user', restoredCards: 0 },
    { interruption: 'sign-out', restoredCards: 2 },
    { interruption: 'another user', restoredCards: 2 },
  ])('restores $restoredCards cards after a failed session check with $interruption', async ({ interruption, restoredCards }) => {
    port.sampleHat = 'member';
    port.liveSampleBackend = true;
    screen = await render(<HomePage />);
    const buttons = markReadButtons();
    expect(buttons).toHaveLength(2);
    await press(buttons[0]!);
    await press(buttons[1]!);
    expect(markReadButtons()).toHaveLength(0);

    const previousSession = port.session;
    port.dashboardReady = false;
    port.sampleHat = null;
    port.mode = 'booting';
    await screen.rerender(<HomePage />);
    port.mode = 'mfaRequired';
    await screen.rerender(<HomePage />);
    expect(screen.container.textContent).toBe('');

    if (interruption === 'sign-out') {
      port.mode = 'signedOut';
      port.session = null;
      await screen.rerender(<HomePage />);
    } else if (interruption === 'another user') {
      // The provider can publish a replacement account while still restricted.
      port.session = { user: { id: 'fixture-next-member' }, access_token: 'fixture-next-token' };
      await screen.rerender(<HomePage />);
    }

    // The original user returns. A sign-out or a replacement during the
    // challenge must have dropped the old marks before authentication returns.
    port.session = previousSession;
    port.mode = 'booting';
    await screen.rerender(<HomePage />);
    port.mode = 'authenticated';
    port.sampleHat = 'member';
    port.dashboardReady = true;
    await screen.rerender(<HomePage />);

    expect(port.load).toHaveBeenCalledTimes(2);
    expect(markReadButtons()).toHaveLength(restoredCards);
    expect(port.markConversationRead).not.toHaveBeenCalled();
    expect(port.markMemberBroadcastRead).not.toHaveBeenCalled();
    expect(port.refresh).not.toHaveBeenCalled();
  });

  it.each([
    ['en', 'Mark read', 'Wait for the other update to be marked read.'],
    ['es', 'Marcar como leído', 'Espera a que se marque como leída la otra novedad.'],
  ])('explains the second mark while the first is saving in %s', async (language, label, reason) => {
    port.memberLanguage = language;
    let finish = () => {};
    port.markConversationRead.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    screen = await render(<HomePage />);
    const buttons = () => screen!.container.querySelectorAll(`[role="button"][aria-label="${label}"]`);
    await press(buttons()[0]!);
    expect(buttons()[0]?.getAttribute('aria-busy')).toBe('true');
    const sibling = buttons()[1]!;
    expect(sibling.getAttribute('aria-disabled')).toBe('true');
    expect(sibling.getAttribute('aria-busy')).not.toBe('true');
    expect(sibling.getAttribute('aria-description')).toBe(reason);
    await press(sibling);
    expect(port.markMemberBroadcastRead).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(buttons()).toHaveLength(1);
    expect(buttons()[0]?.getAttribute('aria-disabled')).toBeNull();
  });

  it.each([false, true])('saves both marks and refreshes for an ordinary account (SAMPLE backend: %s)', async (liveSampleBackend) => {
    port.liveSampleBackend = liveSampleBackend;
    screen = await render(<HomePage />);
    const buttons = markReadButtons();
    expect(buttons).toHaveLength(2);

    await press(buttons[0]!);
    // The remaining action is remounted when its wait reason clears.
    expect(markReadButtons()).toHaveLength(1);
    await press(markReadButtons()[0]!);

    expect(port.markConversationRead).toHaveBeenCalledExactlyOnceWith(port.writer, 'fixture-member', 'conversation-a');
    expect(port.markMemberBroadcastRead).toHaveBeenCalledExactlyOnceWith('fixture-member', 'broadcast-a');
    expect(port.refresh).toHaveBeenCalledTimes(2);
    expect(markReadButtons()).toHaveLength(0);
  });
});
