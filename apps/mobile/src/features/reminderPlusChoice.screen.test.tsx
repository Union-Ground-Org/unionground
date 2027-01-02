// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PersonalReminderSheet } from '../components/PersonalReminderSheet';
import type { NativeDateTimePickerProps } from '../lib/nativeDateTimePicker';
import { retireRefusedResumeDraftScope, syncResumeDraftContext } from '../lib/resumeDraftHolder';
import { plusChoiceHandler, type PlusTab } from '../lib/plusChooser';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import { forgetPersonalReminderOffer } from './personalReminderOffer';
import { usePlusChooser } from './usePlusChooser';

const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  rpc: vi.fn<(name: string) => Promise<{ data: unknown }>>(),
  picked: Date.parse('2027-01-05T12:15Z'),
  asksForClock: false,
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-router', () => ({ useRouter: () => ({ navigate: vi.fn() }) }));
// The holder judges each person and place before the screens render, as in the provider.
vi.mock('../state/AppProvider', async () => {
  const { syncResumeDraftContext } = await import('../lib/resumeDraftHolder');
  return { useApp: () => { syncResumeDraftContext(port.app as never); return port.app; } };
});
// + reads the home clock before it offers Reminder. The tests that hand out answers in
// order are about the sheet's own reads, so only the offer's test lets + ask.
vi.mock('./personalReminderOffer', async (original) => {
  const real: typeof import('./personalReminderOffer') = await original();
  const { usePersonalReminderAccess } = await import('./usePersonalReminderAccess');
  return { ...real, usePersonalReminderOffered: () => {
    const { scope } = usePersonalReminderAccess();
    return port.asksForClock ? real.usePersonalReminderOffered() : scope !== null;
  } };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ children, onClose }: { children: ReactNode; onClose: () => void }) =>
    h('section', { role: 'dialog' }, children, h('button', { onClick: onClose }, 'Close')),
}));
vi.mock('../lib/nativeDateTimePicker', () => ({
  loadNativeDateTimePicker: () => ({ mode, timeZoneName, onChange }: NativeDateTimePickerProps) =>
    h('button', { onClick: () => onChange({ type: 'set', nativeEvent: { timestamp: port.picked } }) }, mode + ' ' + timeZoneName),
}));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string }; access_token?: string } | null) => {
    const userId = session?.user?.id && session.access_token ? session.user.id : null;
    return {
      userId,
      isCurrent: async () => Boolean(userId),
      client: async () => {
        if (!userId) throw new Error('Session changed');
        return { rpc: port.rpc };
      },
    };
  },
}));

function Host({ tab = 'home', enabled = true }: { tab?: PlusTab; enabled?: boolean }) {
  const { choices, choose } = usePlusChooser(tab);
  return h('main', null, choices.map(choice => h('button', { key: choice.key, onClick: () => choose(choice.key) }, choice.label)),
    h(PersonalReminderSheet, { enabled }));
}

let screen: Rendered;
const control = (label: string | RegExp) => getExposed(screen.container, label);
const member = {
  mode: 'authenticated', session: { user: { id: 'a' }, access_token: 'token' }, memberLanguage: 'en',
  sampleHat: null, sessionRestricted: false, locked: false, privacyCovered: false,
  dashboard: { member: { id: 'a', chapterID: 'away' } }, organizationID: 'org',
  chapterMemberships: [{ chapterID: 'away', selected: true, organizationID: 'org' }],
  chosenStaffRole: null, authorizedRoles: [], chapterRoles: [], organizationRoles: [],
};
const zones = { released: true, organization: { timeZone: 'Europe/Berlin' }, personTimeZone: 'Asia/Kathmandu',
  chapters: [{ chapterId: 'away', timeZone: 'America/Phoenix' }] };
const savedRow = (title = 'Call') => ({ id: '1', title, remindAt: '2027-01-05T12:15:00Z', status: 'scheduled', repeat: 'none' });

async function fillReminder(title = ' Call ') {
  await type(control('What'), title);
  await press(control(/^When · Kathmandu/));
  await press(control('datetime Asia/Kathmandu'));
}

beforeEach(async () => {
  await import('./PersonalReminderForm');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T12:00Z'));
  forgetPersonalReminderOffer();
  port.asksForClock = false;
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  port.app = member;
  port.rpc.mockReset().mockImplementation(async name => ({ data: name === 'get_group_time_zones' ? zones
    : name === 'list_personal_reminders' ? { items: [], nextCursor: null }
    : savedRow() }));
});
afterEach(async () => { await screen?.unmount(); setPlatform('ios'); vi.useRealTimers(); });

it.each(['ios', 'android'] as const)('offers a private reminder on all four tabs and saves once on the home clock (%s)', async os => {
  setPlatform(os);
  const es = os === 'android';
  if (es) port.app = { ...member, memberLanguage: 'es', authorizedRoles: ['coordinator'], chosenStaffRole: 'coordinator' };
  screen = await render(h(Host, {}));
  const choice = es ? 'Recordatorio' : 'Reminder';
  for (const tab of ['home', 'home', 'campaign', 'work'] as const) {
    await screen.rerender(h(Host, { tab }));
    await press(control(choice));
    expect(screen.container.querySelector('[role="dialog"]')).toBeTruthy();
    if (tab !== 'work') await press(control('Close'));
  }
  const button = es ? 'Crear recordatorio' : 'Set reminder';
  await press(control(button));
  expect(port.rpc.mock.calls.every(([name]) => name === 'get_group_time_zones')).toBe(true);
  await type(control(es ? 'Qué' : 'What'), ' Call ');
  await press(control(/^(When|Cuándo) · Kathmandu/));
  if (es) {
    await press(control('date Asia/Kathmandu'));
    await press(control('time Asia/Kathmandu'));
  } else await press(control('datetime Asia/Kathmandu'));
  expect(screen.container.textContent).toContain('GMT+5:45');
  const save = control(button);
  await act(async () => { save.click(); save.click(); });
  expect(port.rpc.mock.calls.filter(([name]) => name === 'save_personal_reminder')).toEqual([['save_personal_reminder', {
    p_id: null, p_title: 'Call', p_note: '', p_repeat: 'none', p_remind_at: '2027-01-05T12:15:00.000Z', p_time_zone: 'Asia/Kathmandu',
  }]]);
  expect(screen.container.textContent).toContain(es ? 'Recordatorio programado' : 'Reminder set');
  expect(screen.container.textContent).toContain(es
    ? '5\u00a0ene\u00a02027, 6:00\u00a0p.\u00a0m.\u00a0GMT+5:45'
    : 'Jan\u00a05, 2027, 6:00\u00a0PM\u00a0GMT+5:45');
});

// While group time zones are held no reminder can be set, and the sheet's Try again can never work.
it('does not offer a reminder while the home clock is held, and still offers it when the clock could not be read', async () => {
  port.asksForClock = true;
  port.rpc.mockReset().mockResolvedValue({ data: { released: false } });
  screen = await render(h(Host, {}));
  await act(async () => { await Promise.resolve(); });
  expect(exposedNames(screen.container)).toEqual(['Message', 'Ask the Guide']);
  expect(port.rpc.mock.calls.map(([name]) => name)).toEqual(['get_group_time_zones']);

  // The app stays in memory: the next return to it asks again, and finds the release.
  port.rpc.mockReset().mockResolvedValue({ data: zones });
  port.app = { ...member, privacyCovered: true };
  await screen.rerender(h(Host, {}));
  port.app = member;
  await screen.rerender(h(Host, {}));
  await act(async () => { await Promise.resolve(); });
  expect(exposedNames(screen.container)).toEqual(['Reminder', 'Message', 'Ask the Guide']);
  await screen.unmount();

  forgetPersonalReminderOffer();
  port.rpc.mockReset().mockRejectedValue(new Error('offline'));
  screen = await render(h(Host, {}));
  await act(async () => { await Promise.resolve(); });
  expect(exposedNames(screen.container)).toEqual(['Reminder', 'Message', 'Ask the Guide']);
});

it('keeps shared demo, signed-out, restricted, locked, tokenless and covered sessions out and withdraws on a pushed host', async () => {
  screen = await render(h(Host, { enabled: false }));
  expect(plusChoiceHandler('reminder')).toBeNull();
  for (const change of [{ storeDemo: true }, { assuranceUnavailable: true }, { signOutBusy: true }, { sampleHat: 'member' }, { mode: 'signedOut' }, { mode: 'mfaRequired' }, { sessionRestricted: true },
    { locked: true }, { privacyCovered: true }, { session: null }, { session: { user: { id: 'a' }, access_token: '' } }, { dashboard: null }]) {
    port.app = { ...member, ...change };
    await screen.rerender(h(Host, {}));
    expect(exposedNames(screen.container)).not.toContain('Reminder');
    expect(plusChoiceHandler('reminder')).toBeNull();
  }
  expect(port.rpc).not.toHaveBeenCalled();
});

it('closes and discards the sheet and draft on hat, campaign, account, lock or sign-in proof loss, even on return', async () => {
  screen = await render(h(Host, {}));
  for (const change of [{ chosenStaffRole: 'steward' }, { dashboard: { member: { id: 'a', chapterID: 'other' } } },
    { session: { user: { id: 'b' }, access_token: 'other' } }, { session: { user: { id: 'a' }, access_token: '' } }, { locked: true }]) {
    await press(control('Reminder'));
    expect((control('What') as HTMLInputElement).value).toBe('');
    await type(control('What'), 'Private');
    port.app = { ...member, ...change };
    await screen.rerender(h(Host, {}));
    expect(screen.container.querySelector('input')).toBeNull();
    if ('access_token' in (change.session ?? {}) && !change.session?.access_token) {
      expect(exposedNames(screen.container)).not.toContain('Reminder');
      expect(plusChoiceHandler('reminder')).toBeNull();
    }
    port.app = member;
    await screen.rerender(h(Host, {}));
    expect(screen.container.querySelector('input')).toBeNull();
  }
});

it('refuses unreleased and missing home clocks before dispatch, then retries without guessing', async () => {
  port.rpc.mockResolvedValueOnce({ data: { released: false } });
  port.rpc.mockResolvedValueOnce({ data: { ...zones, personTimeZone: undefined } });
  screen = await render(h(Host, {}));
  await press(control('Reminder'));
  expect(screen.container.textContent).toContain('Your home time zone could not be loaded.');
  expect(exposedNames(screen.container)).not.toContain('Set reminder');
  await press(control('Try again'));
  expect(screen.container.textContent).toContain('Your home time zone could not be loaded.');
  expect(exposedNames(screen.container)).not.toContain('Set reminder');
  await press(control('Try again'));
  expect(screen.container.textContent).toContain('Kathmandu');
  expect(port.rpc.mock.calls.some(([name]) => name === 'save_personal_reminder')).toBe(false);
});

it('keeps an ambiguous lost reply non-resubmittable across negative reads until a late commit appears', async () => {
  const row = savedRow('Late commit');
  port.rpc.mockReset()
    .mockResolvedValueOnce({ data: zones })
    .mockResolvedValueOnce({ data: { items: [], nextCursor: null } })
    .mockResolvedValueOnce({ data: zones })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ data: zones })
    .mockResolvedValueOnce({ data: { items: [], nextCursor: null } })
    .mockResolvedValueOnce({ data: { items: [row], nextCursor: null } });
  screen = await render(h(Host, {}));
  await press(control('Reminder'));
  await fillReminder('Late commit');
  await press(control('Set reminder'));
  expect(screen.container.textContent).toContain('We could not confirm this reminder. Use Check reminders, or check My work after restarting, instead of entering it again.');
  expect(screen.container.textContent).not.toContain('before trying again');
  expect((control('What') as HTMLInputElement).value).toBe('Late commit');
  expect(screen.container.textContent).toContain('GMT+5:45');
  expect(exposedNames(screen.container)).toContain('Check reminders');
  expect(exposedNames(screen.container)).not.toContain('Set reminder');

  // Closing to check Mine and reopening keeps the draft; a negative list before commit still refuses resubmission.
  await press(control('Close'));
  await press(control('Reminder'));
  expect((control('What') as HTMLInputElement).value).toBe('Late commit');
  await press(control('Check reminders'));
  expect(screen.container.textContent).toContain('We could not confirm this reminder. Use Check reminders, or check My work after restarting, instead of entering it again.');
  expect(screen.container.textContent).not.toContain('before trying again');
  expect(exposedNames(screen.container)).not.toContain('Set reminder');
  expect(port.rpc.mock.calls.filter(([name]) => name === 'save_personal_reminder')).toHaveLength(1);

  // Once the late commit appears in Mine, Check reminders reconciles as existing with no false saved state.
  await press(control('Check reminders'));
  expect(screen.container.textContent).toContain('This reminder is already in My work.');
  expect(screen.container.textContent).not.toContain('Reminder set');
  expect(port.rpc.mock.calls.filter(([name]) => name === 'save_personal_reminder')).toHaveLength(1);
});

it('preserves a pending draft when Close is pressed before settlement, reconciles on reopen, and clears on scope loss', async () => {
  const row = savedRow('Closed mid-flight');
  const pending = Promise.withResolvers<{ data: unknown }>();
  try {
    port.rpc.mockReset()
      .mockResolvedValueOnce({ data: zones })
      .mockResolvedValueOnce({ data: { items: [], nextCursor: null } })
      .mockResolvedValueOnce({ data: zones })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ data: zones })
      .mockResolvedValueOnce({ data: zones })
      .mockResolvedValueOnce({ data: { items: [], nextCursor: null } })
      .mockResolvedValueOnce({ data: { items: [row], nextCursor: null } });
    screen = await render(h(Host, {}));
    await press(control('Reminder'));
    await fillReminder('Closed mid-flight');

    // Close before the dispatched write settles.
    await act(async () => { control('Set reminder').click(); await Promise.resolve(); });
    await press(control('Close'));
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();

    // Reopen while still in flight: reconciles as pending with What and When visible.
    await press(control('Reminder'));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect((control('What') as HTMLInputElement).value).toBe('Closed mid-flight');
    expect(screen.container.textContent).toContain('GMT+5:45');
    expect(screen.container.textContent).toContain('Still saving this reminder.');
    expect(exposedNames(screen.container)).not.toContain('Set reminder');

    // Close again, transport drops, reopen: reconciles as uncertain (non-resubmittable).
    await press(control('Close'));
    await act(async () => { pending.reject(new Error('offline')); await Promise.resolve(); await Promise.resolve(); });
    await press(control('Reminder'));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect((control('What') as HTMLInputElement).value).toBe('Closed mid-flight');
    expect(screen.container.textContent).toContain('We could not confirm this reminder. Use Check reminders, or check My work after restarting, instead of entering it again.');
  expect(screen.container.textContent).not.toContain('before trying again');
    expect(exposedNames(screen.container)).not.toContain('Set reminder');

    // Reopen check after late commit lands reconciles as existing.
    await press(control('Check reminders'));
    expect(screen.container.textContent).toContain('This reminder is already in My work.');
    expect(port.rpc.mock.calls.filter(([name]) => name === 'save_personal_reminder')).toHaveLength(1);

    // Scope loss while closed with a pending snapshot clears the retained draft even on return.
    const second = Promise.withResolvers<{ data: unknown }>();
    try {
      port.rpc.mockReset()
        .mockResolvedValueOnce({ data: zones })
        .mockResolvedValueOnce({ data: { items: [], nextCursor: null } })
        .mockResolvedValueOnce({ data: zones })
        .mockReturnValueOnce(second.promise)
        .mockResolvedValueOnce({ data: zones });
      await press(control('Close'));
      await press(control('Reminder'));
      await fillReminder('Dropped on scope');
      await act(async () => { control('Set reminder').click(); await Promise.resolve(); });
      await press(control('Close'));
      port.app = { ...member, locked: true };
      await screen.rerender(h(Host, {}));
      port.app = member;
      await screen.rerender(h(Host, {}));
      await press(control('Reminder'));
      expect((control('What') as HTMLInputElement).value).toBe('');
    } finally {
      second.resolve({ data: savedRow('Dropped on scope') });
      await act(async () => { await Promise.resolve(); });
    }
  } finally {
    pending.resolve({ data: row });
    await act(async () => { await Promise.resolve(); });
  }
});

it('keeps single-flight during a timed-out save, keeps What and When visible, and reconciles without false saved state', async () => {
  vi.useRealTimers();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-15T12:00Z'));
  const row = savedRow('Timed out');
  const pending = Promise.withResolvers<{ data: unknown }>();
  try {
    port.rpc.mockReset()
      .mockResolvedValueOnce({ data: zones })
      .mockResolvedValueOnce({ data: { items: [], nextCursor: null } })
      .mockResolvedValueOnce({ data: zones })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ data: { items: [row], nextCursor: null } });
    screen = await render(h(Host, {}));
    await press(control('Reminder'));
    await fillReminder('Timed out');
    await act(async () => {
      control('Set reminder').click();
      await vi.advanceTimersByTimeAsync(21_000);
    });
    expect(screen.container.textContent).toContain('We could not confirm this reminder. Use Check reminders, or check My work after restarting, instead of entering it again.');
  expect(screen.container.textContent).not.toContain('before trying again');
    expect((control('What') as HTMLInputElement).value).toBe('Timed out');
    expect(screen.container.textContent).toContain('GMT+5:45');
    await act(async () => {
      control('Check reminders').click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.container.textContent).toContain('Still saving this reminder.');
    expect(port.rpc.mock.calls.filter(([name]) => name === 'save_personal_reminder')).toHaveLength(1);
    await act(async () => {
      pending.resolve({ data: row });
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      control('Check reminders').click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.container.textContent).toContain('This reminder is already in My work.');
    expect(screen.container.textContent).not.toContain('Reminder set');
    expect(port.rpc.mock.calls.filter(([name]) => name === 'save_personal_reminder')).toHaveLength(1);
  } finally {
    pending.resolve({ data: row });
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
  }
});

it('keeps What and When visible on a full list, preserves through absent across close/reopen, and clears on explicit discard or scope loss', async () => {
  const fullPages = Array.from({ length: 200 }, (_, i) => ({
    id: String(i).padStart(3, '0'), title: 'Other ' + i, remindAt: '2027-02-01T09:14:00Z',
  }));
  port.rpc.mockReset()
    .mockResolvedValueOnce({ data: zones })
    .mockResolvedValueOnce({ data: { items: fullPages.slice(0, 50), nextCursor: fullPages[49] } })
    .mockResolvedValueOnce({ data: { items: fullPages.slice(50, 100), nextCursor: fullPages[99] } })
    .mockResolvedValueOnce({ data: { items: fullPages.slice(100, 150), nextCursor: fullPages[149] } })
    .mockResolvedValueOnce({ data: { items: fullPages.slice(150, 200), nextCursor: null } })
    .mockResolvedValueOnce({ data: { items: [], nextCursor: null } })
    .mockResolvedValueOnce({ data: zones });
  screen = await render(h(Host, {}));
  await press(control('Reminder'));
  await fillReminder('Full list draft');
  await press(control('Set reminder'));
  expect(screen.container.textContent).toContain('You already have 200 scheduled reminders.');
  expect((control('What') as HTMLInputElement).value).toBe('Full list draft');
  expect(exposedNames(screen.container)).toContain('Check reminders');
  expect(exposedNames(screen.container)).not.toContain('Set reminder');

  await press(control('Check reminders'));
  expect(screen.container.textContent).toContain('This reminder is not in My work yet.');
  expect(exposedNames(screen.container)).toContain('Set reminder');

  // Closing and reopening while in absent still keeps the draft until confirmed or explicitly discarded.
  await press(control('Close'));
  await press(control('Reminder'));
  expect((control('What') as HTMLInputElement).value).toBe('Full list draft');
  expect(exposedNames(screen.container)).toContain('Set reminder');

  // Explicit Discard clears the draft.
  await press(control('Discard'));
  expect((control('What') as HTMLInputElement).value).toBe('');
  expect(port.rpc.mock.calls.some(([name]) => name === 'save_personal_reminder')).toBe(false);
});

it('directs Spanish users to Check reminders instead of re-entering after an uncertain save, and unlocks after a late 403 refusal', async () => {
  vi.useRealTimers();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-15T12:00Z'));
  const pending = Promise.withResolvers<{ status: number; data: null; error: { code: string; message: string; details: null; hint: null } }>();
  try {
    port.app = { ...member, memberLanguage: 'es' };
    port.rpc.mockReset()
      .mockResolvedValueOnce({ data: zones })
      .mockResolvedValueOnce({ data: { items: [], nextCursor: null } })
      .mockResolvedValueOnce({ data: zones })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ data: { items: [], nextCursor: null } });
    screen = await render(h(Host, {}));
    await press(control('Recordatorio'));
    await type(control('Qué'), 'Revisión tardía');
    await press(control(/^Cuándo · Kathmandu/));
    await press(control('datetime Asia/Kathmandu'));
    await act(async () => {
      control('Crear recordatorio').click();
      await vi.advanceTimersByTimeAsync(21_000);
    });
    expect(screen.container.textContent).toContain('No pudimos confirmar este recordatorio. Usa Revisar los recordatorios, o revisa Mi trabajo si reinicias la aplicación, en lugar de volver a escribirlo.');
    expect(screen.container.textContent).not.toContain('antes de volver a intentarlo');

    await act(async () => {
      pending.resolve({ status: 403, data: null, error: { code: '42501', message: 'Denied', details: null, hint: null } });
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      control('Revisar los recordatorios').click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.container.textContent).toContain('Este recordatorio aún no está en Mi trabajo.');
    expect(exposedNames(screen.container)).toContain('Crear recordatorio');
  } finally {
    pending.resolve({ status: 403, data: null, error: { code: '42501', message: 'Denied', details: null, hint: null } });
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
  }
});

// #16042: what was typed and not set yet went with the sheet.
it.each<'ios' | 'android'>(['ios', 'android'])('has the title and the time again after closing on %s, and drops them once set or cleared', async (os) => {
  setPlatform(os);
  screen = await render(h(Host, {}));
  await press(control('Reminder'));
  await type(control('What'), 'Call');
  await press(control(/^When · Kathmandu/));
  for (const step of os === 'ios' ? ['datetime'] : ['date', 'time']) await press(control(step + ' Asia/Kathmandu'));
  await press(control('Close'));
  await press(control('Reminder'));
  expect((control('What') as HTMLInputElement).value).toBe('Call');
  expect(screen.container.textContent).toContain('GMT+5:45');
  await press(control('Set reminder'));
  expect(port.rpc.mock.calls.filter(([name]) => name === 'save_personal_reminder')).toHaveLength(1);
  await press(control('Close'));
  await press(control('Reminder'));
  expect((control('What') as HTMLInputElement).value).toBe('');
  await type(control('What'), 'Not this');
  await type(control('What'), '');
  await press(control('Close'));
  await press(control('Reminder'));
  expect((control('What') as HTMLInputElement).value).toBe('');
});

it.each([false, true])('has the title again after a return to the app, unless it was locked meanwhile (%s)', async (locked) => {
  const show = async (app: typeof member) => { port.app = app; await screen.rerender(h(Host, {})); };
  screen = await render(h(Host, {}));
  await press(control('Reminder'));
  await type(control('What'), 'Call the lawyer');
  const covered = { ...member, privacyCovered: true };
  await show(covered);
  await show({ ...covered, mode: 'booting', dashboard: null as never, organizationID: null as never, chapterMemberships: [] });
  await show(covered);
  if (locked) await show({ ...member, locked: true });
  await show(member);
  expect(screen.container.querySelector('input')).toBeNull();
  await press(control('Reminder'));
  expect((control('What') as HTMLInputElement).value).toBe(locked ? '' : 'Call the lawyer');
});

it.each([
  ['another person', { session: { user: { id: 'b' }, access_token: 'other' }, dashboard: { member: { id: 'b', chapterID: 'away' } } }],
  ['another organization', { organizationID: 'org-2' }],
  ['nobody signed in', { mode: 'signedOut', session: null, dashboard: null }],
])('never shows a title kept from a closed sheet to %s, nor after the way back', async (_who, change) => {
  screen = await render(h(Host, {}));
  await press(control('Reminder'));
  await type(control('What'), 'Call the lawyer');
  await press(control('Close'));
  for (const next of [{ ...member, ...change }, member]) {
    port.app = next;
    await screen.rerender(h(Host, {}));
    if (!next.session) continue;
    await press(control('Reminder'));
    expect((control('What') as HTMLInputElement).value).toBe('');
    await press(control('Close'));
  }
});

// #15526: a PIN session that is asked for the password is the same person.
it('keeps the title while the password is asked for, out of sight, unless the app is locked', async () => {
  const show = async (app: typeof member) => { port.app = app; await screen.rerender(h(Host, {})); };
  screen = await render(h(Host, {}));
  await press(control('Reminder'));
  await fillReminder('Call the lawyer');
  await show({ ...member, sessionRestricted: true });
  expect(screen.container.textContent).not.toContain('What');
  // Leaving the app for the password covers and checks it.
  await show({ ...member, sessionRestricted: true, privacyCovered: true });
  await show({ ...member, sessionRestricted: true });
  await show({ ...member, mode: 'booting', dashboard: null as never, organizationID: null as never, chapterMemberships: [] });
  await show({ ...member, session: { user: { id: 'a' }, access_token: 'after the password' } });
  await press(control('Reminder'));
  expect((control('What') as HTMLInputElement).value).toBe('Call the lawyer');
  expect(screen.container.textContent).toContain('GMT+5:45');
  // A lock in between ends the words.
  await show({ ...member, sessionRestricted: true });
  await show({ ...member, sessionRestricted: true, locked: true });
  await show(member);
  expect(screen.container.querySelector('input')).toBeNull();
  await press(control('Reminder'));
  expect((control('What') as HTMLInputElement).value).toBe('');
  expect(screen.container.textContent).not.toContain('GMT+5:45');
});

it.each(['membership', 'token', 'covered token', 'account', 'organization'])('drops the restricted draft on loss of %s, even on return', async loss => {
  screen = await render(h(Host, {}));
  await press(control('Reminder'));
  await fillReminder('Private call');
  port.app = { ...member, sessionRestricted: true };
  await screen.rerender(h(Host, {}));
  expect(plusChoiceHandler('reminder')).toBeNull();
  if (loss === 'membership') {
    await act(async () => { retireRefusedResumeDraftScope('a', { code: '42501' }, 'memberships'); });
  } else {
    const change = loss === 'account' ? { session: { user: { id: 'b' }, access_token: 'other' }, dashboard: { member: { id: 'b', chapterID: 'away' } } }
      : loss === 'organization' ? { organizationID: 'other', chapterMemberships: [] }
      : { session: { user: { id: 'a' }, access_token: '' }, privacyCovered: loss === 'covered token' };
    port.app = { ...member, ...change, sessionRestricted: true };
    await screen.rerender(h(Host, {}));
  }
  expect(screen.container.querySelector('input')).toBeNull();
  port.app = member;
  await screen.rerender(h(Host, {}));
  await press(control('Reminder'));
  expect((control('What') as HTMLInputElement).value).toBe('');
  expect(screen.container.textContent).not.toContain('GMT+5:45');
});

it('reconciles a late save across a password prompt without sending again', async () => {
  const pending = Promise.withResolvers<{ data: unknown }>();
  const row = savedRow('Still saving');
  port.rpc.mockReset()
    .mockResolvedValueOnce({ data: zones })
    .mockResolvedValueOnce({ data: { items: [], nextCursor: null } })
    .mockResolvedValueOnce({ data: zones })
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ data: zones })
    .mockResolvedValueOnce({ data: { items: [row], nextCursor: null } });
  screen = await render(h(Host, {}));
  await press(control('Reminder'));
  await fillReminder(row.title);
  await act(async () => { control('Set reminder').click(); });
  expect(port.rpc.mock.calls.filter(([name]) => name === 'save_personal_reminder')).toHaveLength(1);
  port.app = { ...member, sessionRestricted: true };
  await screen.rerender(h(Host, {}));
  await act(async () => { pending.resolve({ data: row }); });
  expect(screen.container.querySelector('input')).toBeNull();
  port.app = member;
  await screen.rerender(h(Host, {}));
  await press(control('Reminder'));
  expect(screen.container.textContent).toContain('This reminder is already in My work.');
  expect(port.rpc.mock.calls.filter(([name]) => name === 'save_personal_reminder')).toHaveLength(1);
});

it('ignores a late reply from the restricted account after another person starts a reminder', async () => {
  const pending = Promise.withResolvers<{ data: unknown }>();
  port.rpc.mockReset().mockImplementation(async name => {
    if (name === 'save_personal_reminder') return pending.promise;
    return { data: name === 'get_group_time_zones' ? zones : { items: [], nextCursor: null } };
  });
  screen = await render(h(Host, {}));
  await press(control('Reminder'));
  await fillReminder('Private to A');
  await act(async () => { control('Set reminder').click(); });
  expect(port.rpc.mock.calls.filter(([name]) => name === 'save_personal_reminder')).toHaveLength(1);
  port.app = { ...member, sessionRestricted: true };
  await screen.rerender(h(Host, {}));
  port.app = { ...member, session: { user: { id: 'b' }, access_token: 'other' }, dashboard: { member: { id: 'b', chapterID: 'away' } } };
  await screen.rerender(h(Host, {}));
  await press(control('Reminder'));
  expect((control('What') as HTMLInputElement).value).toBe('');
  await type(control('What'), 'Private to B');
  await act(async () => { pending.resolve({ data: savedRow('Private to A') }); });
  await press(control('Close'));
  await press(control('Reminder'));
  expect((control('What') as HTMLInputElement).value).toBe('Private to B');
  expect(screen.container.textContent).not.toContain('Reminder set');
});

// As in the app: the tabs and an opened page each hold a sheet, one of them off.
function BothSheets({ page }: { page: boolean }) {
  const { choices, choose } = usePlusChooser('home');
  return h('main', null, choices.map(choice => h('button', { key: choice.key, onClick: () => choose(choice.key) }, choice.label)),
    h(PersonalReminderSheet, { key: 'tabs', enabled: !page }), h(PersonalReminderSheet, { key: 'page', enabled: page }));
}
it.each([true, false])('has the title again after closing while the other sheet is off (opened page %s)', async (page) => {
  screen = await render(h(BothSheets, { page }));
  await press(control('Reminder'));
  await type(control('What'), 'Call the lawyer');
  await press(control('Close'));
  await press(control('Reminder'));
  expect((control('What') as HTMLInputElement).value).toBe('Call the lawyer');
});

it.each([true, false])('drops the title at a lock that is opened before the session check has ended (opened page %s)', async (page) => {
  const show = async (app: typeof member) => { port.app = app; await screen.rerender(h(BothSheets, { page })); };
  screen = await render(h(BothSheets, { page }));
  await press(control('Reminder'));
  await type(control('What'), 'Call the lawyer');
  const checking = { ...member, privacyCovered: true, mode: 'booting', dashboard: null as never, organizationID: null as never, chapterMemberships: [] };
  await show({ ...member, privacyCovered: true });
  await show({ ...checking, locked: true });
  await show(checking);
  await show(member);
  await press(control('Reminder'));
  expect((control('What') as HTMLInputElement).value).toBe('');
  // The lock ends what was typed before it, not what is typed after.
  await type(control('What'), 'Call the committee member');
  await press(control('Close'));
  await press(control('Reminder'));
  expect((control('What') as HTMLInputElement).value).toBe('Call the committee member');
});
