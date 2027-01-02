// @vitest-environment jsdom
import { act, createElement as h, useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import { wrapMeta } from '../lib/lineBreaks';
import palette from '../theme/palette.json';

type Reply = { data: unknown; error: unknown };
const fixture = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  rpc: vi.fn<(name: string, args: { p_action: string }) => Promise<Reply>>(),
  zoneRpc: vi.fn<() => Promise<Reply>>(),
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../components/ui', async () => {
  const primitives = await import('../testing/uiStandIn');
  return { ...primitives, Notice: ({ children }: { children: string }) => h('p', { 'aria-live': 'polite' }, children) };
});
vi.mock('expo-router', () => ({ useFocusEffect: (callback: () => void | (() => void)) => useEffect(callback, [callback]) }));
vi.mock('../services/supabase', () => ({
  createCapturedSessionRpcClient: () => ({
    rpc: (name: string, args: { p_action: string }) => name === 'get_group_time_zones' ? fixture.zoneRpc() : fixture.rpc(name, args),
  }),
}));
vi.mock('../state/AppProvider', () => {
  const session = { user: { id: 'fixture-member' }, access_token: `header.${btoa(JSON.stringify({ session_id: 'fixture-session' }))}.signature` };
  return { useApp: () => ({
    mode: 'authenticated', session, organizationID: 'fixture-org', memberLanguage: fixture.language,
    dashboard: { member: { chapterID: 'fixture-chapter' } },
  }) };
});

import { ANNOUNCEMENT_LEASE_MS, ANNOUNCEMENT_PAGE } from '../../../../src/features/platformAnnouncements/api.js';
import { NativeAnnouncementToggle } from './NativePlatformAnnouncements';

const title = 'Fictional product update';
const feed = Array.from({ length: ANNOUNCEMENT_PAGE }, (_, i) => ({
  id: `update-${i}`, announcementId: `post-${i}`, revision: 1, title: `${title} ${i + 1}`,
  body: 'Fixture details', publishedAt: '2026-11-20T15:00:00Z', expiresAt: '2099-11-20T15:00:00Z',
}));
let view: Rendered | undefined;

afterEach(async () => {
  await view?.unmount();
  view = undefined;
  fixture.rpc.mockReset();
  fixture.zoneRpc.mockReset();
  vi.useRealTimers();
});

const publicationCases: Array<{
  language: 'en' | 'es';
  opening: string;
  zone: string | null;
  stamp: string;
  memberClock?: { chapterId: string; timeZone: string };
}> = [
  { language: 'en', opening: 'Union Ground updates', zone: null, stamp: 'Jan 4, 2026, 10:17 PM EST' },
  { language: 'en', opening: 'Union Ground updates', zone: 'America/Los_Angeles', stamp: 'Jan 4, 2026, 7:17 PM PST' },
  { language: 'es', opening: 'Novedades de Union Ground', zone: 'Asia/Kathmandu', stamp: '5 ene 2026, 9:02 a. m. GMT+5:45' },
  { language: 'en', opening: 'Union Ground updates', zone: 'America/Los_Angeles', stamp: 'Jan 5, 2026, 9:02 AM GMT+5:45',
    memberClock: { chapterId: 'fixture-chapter', timeZone: 'Asia/Kathmandu' } },
  { language: 'es', opening: 'Novedades de Union Ground', zone: 'America/Los_Angeles', stamp: '5 ene 2026, 9:02 a. m. GMT+5:45',
    memberClock: { chapterId: 'fixture-chapter', timeZone: 'Asia/Kathmandu' } },
  { language: 'en', opening: 'Union Ground updates', zone: 'America/Los_Angeles', stamp: 'Jan 4, 2026, 7:17 PM PST',
    memberClock: { chapterId: 'other-chapter', timeZone: 'Asia/Kathmandu' } },
];
it.each(publicationCases)('shows publication in $language as $stamp', async ({ language, opening, zone, stamp, memberClock }) => {
  fixture.language = language;
  fixture.rpc.mockResolvedValue({
    data: { items: [{ ...feed[0], publishedAt: '2026-01-05T03:17:43Z' }], generation: 1, hidden: false },
    error: null,
  });
  fixture.zoneRpc.mockResolvedValue({
    data: zone ? {
      released: true,
      organization: { timeZone: 'America/New_York' },
      chapters: [{ chapterId: 'fixture-chapter', timeZone: zone }, { chapterId: 'other-chapter', timeZone: 'Asia/Kathmandu' }],
      memberClock,
    } : { released: false },
    error: null,
  });
  view = await render(h(NativeAnnouncementToggle, { query: '' }));
  expect(fixture.zoneRpc).not.toHaveBeenCalled();
  await press(getExposed(view.container, opening));

  expect(view.container.textContent).toContain(wrapMeta(stamp));
  expect(fixture.zoneRpc).toHaveBeenCalledTimes(1);
});

describe.each([
  { language: 'en', opening: 'Union Ground updates', hide: 'Hide these updates', older: 'Older updates',
    description: 'Product announcements',
    failure: 'Your choice could not be saved. Try again.', unavailable: 'Updates are unavailable. Refresh to try again.', empty: 'No product updates to show.' },
  { language: 'es', opening: 'Novedades de Union Ground', hide: 'Ocultar estas novedades', older: 'Novedades anteriores',
    description: 'Anuncios del producto',
    failure: 'No se pudo guardar tu elección. Inténtalo de nuevo.', unavailable: 'Las novedades no están disponibles. Actualiza para volver a intentar.', empty: 'No hay novedades del producto.' },
] as const)('Product updates in $language', ({ language, opening, hide, older, description, failure, unavailable, empty }) => {
  it('keeps the visible name and announces the expanded state', async () => {
    fixture.language = language;
    fixture.rpc.mockResolvedValue({ data: { items: feed, generation: 1, hidden: false }, error: null });
    view = await render(h(NativeAnnouncementToggle, { query: '' }));
    const { container } = view;
    const toggle = getExposed(container, opening);
    expect(toggle.textContent).toContain(description);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-description')).toBeNull();
    expect(fixture.rpc).not.toHaveBeenCalled();
    await press(toggle);
    const expandedToggle = getExposed(container, opening);
    expect(expandedToggle.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain(title);
    await press(expandedToggle);
    expect(getExposed(container, opening).getAttribute('aria-expanded')).toBe('false');
    expect(container.textContent).not.toContain(title);
  });

  it('retains a leased page if the hide fails, then lets the worker retry', async () => {
    fixture.language = language;
    let rejectHide: (reason: Error) => void = () => {};
    fixture.rpc
      .mockResolvedValueOnce({ data: { items: feed, generation: 1, hidden: false }, error: null })
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectHide = reject; }))
      .mockResolvedValueOnce({ data: { hidden: true }, error: null })
      .mockResolvedValueOnce({ data: { items: [], generation: 1, hidden: true }, error: null });

    view = await render(h(NativeAnnouncementToggle, { query: '' }));
    const { container } = view;
    await press(getExposed(container, opening));
    await press(getExposed(container, hide));
    expect.soft(container.textContent).toContain(title);
    const olderButton = [...container.querySelectorAll('[role="button"]')].find(button => button.getAttribute('aria-label') === older);
    expect.soft(olderButton?.getAttribute('aria-disabled')).toBe('true');
    await act(async () => { rejectHide(new Error('fixture connection lost')); });
    expect.soft(container.querySelector('[aria-live="polite"]')?.textContent).toBe(failure);
    expect.soft(container.textContent).toContain(title);
    expect.soft(container.textContent).not.toContain(unavailable);
    expect.soft(container.textContent).not.toContain(empty);
    expect(fixture.rpc).toHaveBeenCalledTimes(2);

    await press(getExposed(container, hide));
    expect(container.textContent).not.toContain(title);
    expect(container.textContent).not.toContain(failure);
    expect(fixture.rpc).toHaveBeenCalledTimes(4);
  });

  it.each(['denied', 'expired'] as const)('drops the content when its access is %s', async (access) => {
    vi.useFakeTimers();
    fixture.language = language;
    fixture.rpc.mockResolvedValueOnce({ data: { items: feed, generation: 1, hidden: false }, error: null });
    if (access === 'denied') fixture.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
    else fixture.rpc.mockRejectedValueOnce(new Error('fixture connection lost'));

    view = await render(h(NativeAnnouncementToggle, { query: '' }));
    const { container } = view;
    await press(getExposed(container, opening));
    expect(container.textContent).toContain(title);
    await press(getExposed(container, hide));
    if (access === 'expired') await act(async () => { await vi.advanceTimersByTimeAsync(ANNOUNCEMENT_LEASE_MS); });

    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe(failure);
    expect(container.textContent).not.toContain(title);
    expect(container.textContent).not.toContain(empty);
  });

  it('clears expired content while a hide is pending and still reports its result', async () => {
    vi.useFakeTimers();
    fixture.language = language;
    let rejectHide: (reason: Error) => void = () => {};
    fixture.rpc
      .mockResolvedValueOnce({ data: { items: feed, generation: 1, hidden: false }, error: null })
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectHide = reject; }));
    view = await render(h(NativeAnnouncementToggle, { query: '' }));
    const { container } = view;
    await press(getExposed(container, opening));
    await press(getExposed(container, hide));
    await act(async () => { await vi.advanceTimersByTimeAsync(ANNOUNCEMENT_LEASE_MS); });
    expect(container.textContent).not.toContain(title);
    expect.soft(getExposed(container, hide).getAttribute('aria-disabled')).toBe('true');

    await act(async () => { rejectHide(new Error('fixture connection lost')); });
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe(failure);
    expect(getExposed(container, hide).getAttribute('aria-disabled')).toBeNull();
    expect(container.textContent).not.toContain(title);
  });
});
