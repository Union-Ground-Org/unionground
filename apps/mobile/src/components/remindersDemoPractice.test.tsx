// @vitest-environment jsdom
import { createRequire } from 'node:module';
import { act, createContext, createElement as h, useContext, type PropsWithChildren, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppCoverContext } from '../lib/appCover';
import { FontScaleRelayout } from './FontScaleRelayout';
import { LARGEST_TEXT_SCALE } from '../lib/textScale';
import { originalLogin, replacementLogin, staffCaseTestSession } from '../testing/staffCaseFixtures';
import type { HatKey } from '../lib/hatFunctions';
import type { ConnectedReminder } from '../lib/connectedWorkflows';
import type { AppMode } from '../state/AppProvider';
import { useSharedDemoVisit } from '../state/useSharedDemoVisit';
import { harnessApp } from '../testing/retainedDraftHarness';
import { Dimensions, getExposed, press, render, setPlatform, View, Text, Pressable, type Rendered } from '../testing/reactNativeStandIn';

// BUG-UNIONGROUND-PHONE-DEMO-REMINDER-ACTIONS-SAVED-ON-SHARED-ACCOUNT-20261125
// (Refs #10151): every phone demo visitor signs in as the same shared persona,
// so Complete, Cancel and Snooze on Reminders were real writes the next
// visitor inherited. A demo visit now keeps them in visit state, as the rights
// and event marks do (#10141, #10156); outside the demo they still save.
const VisitContext = createContext<ReturnType<typeof useSharedDemoVisit>>(null);
const port = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es', sampleHat: null as HatKey | null, userID: 'member-a',
  chapter: 'chapter-a', login: '', rotation: 0, role: '', checking: 'ready' as 'ready' | 'booting' | 'loading',
  staffFailed: false, refreshing: false, refresh: vi.fn(), restricted: false,
  list: vi.fn(), update: vi.fn(), history: vi.fn(), push: vi.fn(), announce: vi.fn(),
}));
vi.mock('../lib/useSessionViewerTimeZone', async () => {
  const { heldClock } = await import('../testing/heldClock');
  return { useSessionViewerTimeZone: () => heldClock };
});
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-router', () => ({ Redirect: () => null, useRouter: () => ({ push: port.push }) }));
// The route reads the mode: the signed-in one, from the shared signed-in fixture.
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  refresh: port.refresh, refreshing: port.refreshing, sessionRestricted: port.restricted,
  ...(port.staffFailed ? {
    resumeDraftReads: { dashboard: true, memberships: true, staff: false },
    chapterMemberships: [{ chapterID: port.chapter, organizationID: 'org-a', selected: true }],
  } : {}),
  mode: port.checking === 'booting' ? 'booting' : SIGNED_IN, session: staffCaseTestSession(port.userID, port.login, port.rotation),
  organizationID: port.checking === 'ready' ? 'org-a' : null, authorizedRoles: port.role ? [port.role] : [], chapterRoles: [], organizationRoles: [],
  dashboard: port.checking === 'ready' ? { member: { chapterID: port.chapter, language: port.language } } : null, memberLanguage: port.language,
  sampleHat: port.checking === 'booting' ? null : port.sampleHat, sharedDemoVisit: useContext(VisitContext),
}) }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({}) }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => port.announce }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => ({ listReminders: port.list, updateReminder: port.update }) }));
vi.mock('../../../../src/features/messaging/remindHere.js', () => ({ listChannelHereReminders: port.history }));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: PropsWithChildren) => h(View, null, children) }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));

// Exercise the real sheet; stand in only for the system date and time dialogs.
const SNOOZED_TO = '2026-11-21T20:00:00.000Z';
const nativeRequire = createRequire(import.meta.url);
const pickerPath = nativeRequire.resolve('@react-native-community/datetimepicker');
const previousPicker = nativeRequire.cache[pickerPath];
function SystemPicker({ mode, onChange }: { mode: string; onChange: (event: unknown) => void }) {
  return h('div', null,
    h('button', { 'aria-label': mode, onClick: () => onChange({ type: 'set', nativeEvent: { timestamp: Date.parse(SNOOZED_TO) } }) }, mode),
    // Android answers a chosen day with the clock time the picker opened on.
    mode === 'date' && h('button', { 'aria-label': 'Next day', onClick: () => onChange({ type: 'set', nativeEvent: { timestamp: Date.parse('2026-11-22T20:00:00.000Z') } }) }),
    mode === 'time' && h('button', { 'aria-label': 'Dismiss clock', onClick: () => onChange({ type: 'dismissed' }) }));
}
Object.defineProperty(nativeRequire.cache, pickerPath, { configurable: true, writable: true, value: { id: pickerPath, filename: pickerPath, loaded: true, exports: { default: SystemPicker } } });
afterAll(() => {
  if (previousPicker) Object.defineProperty(nativeRequire.cache, pickerPath, { configurable: true, writable: true, value: previousPicker });
  else Reflect.deleteProperty(nativeRequire.cache, pickerPath);
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../components/ui', () => ({
  Screen: ({ children }: PropsWithChildren) => h(FontScaleRelayout, null, children),
  Card: ({ children }: PropsWithChildren) => h(View, { testID: 'reminder-card' }, children),
  ButtonRow: ({ children }: PropsWithChildren) => h(View, null, children),
  Heading: ({ children }: PropsWithChildren) => h(Text, { accessibilityRole: 'header' }, children),
  Body: ({ children }: PropsWithChildren) => h(Text, null, children),
  StateMessage: ({ title, body }: { title: string; body: string }) => h(Text, null, title, body),
  Button: ({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) => h(Pressable, { accessibilityLabel: label, onPress, disabled }, h(Text, null, label)),
}));

import RemindersRoute from '../../app/reminders';

const NOTE = 'Demo practice: Complete, Delete and Snooze stay in this visit, and nothing is saved.';
// #12816: Delete reminder asks first; the confirmation sends the server's `cancel`.
const deleteReminder = async (card: HTMLElement) => {
  await press(getExposed(card, 'Delete reminder'));
  await settle();
  expect(card.textContent).toContain('Delete this reminder? It will not remind you again.');
  await press(getExposed(card, 'Yes, delete it'));
};
const KEPT = 'Practice only: kept for this demo visit, and nothing was saved.';
const reminder = (id: string, fields: Partial<ConnectedReminder> = {}): ConnectedReminder => ({
  id, kind: 'event', sourceId: id, remindAt: '2026-11-19T15:00:00Z', note: '',
  status: 'scheduled', snoozeCount: 0, completedAt: null, createdAt: '', updatedAt: '',
  available: true, sourceState: 'available', href: '/m/events', title: null, ...fields,
});

// The visit lives above the screen, as AppProvider holds it.
const SIGNED_IN = harnessApp().mode as AppMode;
function VisitHost({ children }: { children: ReactNode }) {
  const booting = port.checking === 'booting';
  const visit = useSharedDemoVisit(booting ? 'booting' : SIGNED_IN, port.userID, booting ? null : port.sampleHat);
  return h(VisitContext.Provider, { value: visit }, children);
}
const tree = (showScreen = true, covered = false) => h(VisitHost, null,
  h(AppCoverContext.Provider, { value: covered ? 'covered' : 'none' }, showScreen ? h(RemindersRoute) : null));

let screen: Rendered | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-18T12:00:00Z'));
  vi.clearAllMocks(); port.language = 'en'; port.sampleHat = null; port.userID = 'member-a'; port.chapter = 'chapter-a'; port.login = originalLogin; port.rotation = 0;
  port.history.mockResolvedValue([]);
  port.checking = 'ready'; port.role = '';
  port.staffFailed = false; port.refreshing = false; port.restricted = false;
  port.list.mockResolvedValue({ items: [
    reminder('shift', { title: 'Quillmere shift meeting', note: 'Bring the original' }),
    reminder('safety', { title: 'Quillmere safety meeting' }),
  ], nextCursor: null });
  port.update.mockResolvedValue({ available: false });
});
afterEach(async () => { await screen?.unmount(); screen = null; vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); setPlatform('ios'); });
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const cards = () => [...screen!.container.querySelectorAll<HTMLElement>('[data-testid="reminder-card"]')];
const text = () => screen!.container.textContent ?? '';
const cardTitled = (title: string) => cards().find((card) => card.textContent?.includes(title))!;
const titles = () => cards().map((card) => (card.textContent ?? '').match(/Quillmere \w+ meeting/)?.[0]);
async function open() {
  screen = await render(tree());
  await settle();
}
async function reopen() {
  await screen!.rerender(tree(false));
  await screen!.rerender(tree());
  await settle();
}

const dialog = () => screen!.container.querySelector<HTMLElement>('[role="dialog"]')!;
const timeRow = () => getExposed(dialog(), /^(Reminder time, currently|Hora del recordatorio, actualmente) /);
const confirm = () => dialog().querySelector<HTMLElement>(`[role="button"][aria-label="${port.language === 'es' ? 'Posponer' : 'Snooze'}"]`)!;
async function protect() {
  port.checking = 'booting';
  await screen!.rerender(tree(true, true));
  expect(dialog()).toBeNull();
  port.rotation += 1;
  port.checking = 'loading';
  await screen!.rerender(tree(true, true));
  expect(dialog()).toBeNull();
  port.checking = 'ready';
}
async function returnAtLargeText(os: 'ios' | 'android', revalidate = true) {
  if (revalidate) await protect();
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: LARGEST_TEXT_SCALE[os] });
  await screen!.rerender(tree());
}
async function pickTime(os: 'ios' | 'android') {
  await press(timeRow());
  for (const step of os === 'ios' ? ['datetime'] : ['date', 'time']) await press(getExposed(dialog(), step));
}

it.each<'en' | 'es'>(['en', 'es'])('keeps Snooze disabled when the first Android clock is dismissed (%s)', async language => {
  setPlatform('android');
  port.language = language;
  await open();
  await press(getExposed(cards()[0]!, language === 'es' ? 'Posponer…' : 'Snooze…'));
  await press(timeRow());
  await press(getExposed(dialog(), 'date'));
  await press(getExposed(dialog(), 'Dismiss clock'));
  expect(confirm().getAttribute('aria-disabled')).toBe('true');
  await returnAtLargeText('android');
  expect(confirm().getAttribute('aria-disabled')).toBe('true');
  expect(port.update).not.toHaveBeenCalled();
});

it.each<'en' | 'es'>(['en', 'es'])('keeps the submitted day after dismissing the Android clock and returning (%s)', async language => {
  setPlatform('android');
  port.language = language;
  const submitted = '2026-11-22T20:00:00.000Z';
  port.update.mockRejectedValueOnce({ code: 'invalid_input', reason: 'remind_at' });
  await open();
  await press(getExposed(cards()[0]!, language === 'es' ? 'Posponer…' : 'Snooze…'));
  await pickTime('android');
  await press(timeRow());
  await press(getExposed(dialog(), 'Next day'));
  await press(getExposed(dialog(), 'Dismiss clock'));
  const selected = timeRow().getAttribute('aria-label');
  await press(confirm());
  expect(port.update).toHaveBeenCalledWith('shift', 'snooze', submitted);
  expect(timeRow().getAttribute('aria-label')).toBe(selected);
  await returnAtLargeText('android');
  expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(language === 'es' ? '12 meses' : '12 months');
  expect(timeRow().getAttribute('aria-label')).toBe(selected);
  expect(port.update).toHaveBeenCalledOnce();
  expect(cards()[0]!.textContent).toContain('Bring the original');
  await press(getExposed(dialog(), language === 'es' ? 'Reintentar' : 'Try again'));
  expect(port.update.mock.calls).toEqual([['shift', 'snooze', submitted], ['shift', 'snooze', submitted]]);
  expect(dialog()).toBeNull();
  expect(cards()[0]!.textContent).toContain('Bring the original');
});

describe.each<'ios' | 'android'>(['ios', 'android'])('Snooze on %s', (os) => {
  it.each<'en' | 'es'>(['en', 'es'])('offers recovery when role verification fails on entry or return (%s)', async language => {
    setPlatform(os); port.language = language; port.staffFailed = true;
    const retry = language === 'es' ? 'Reintentar' : 'Try again';
    await open();
    expect(text()).toContain(language === 'es' ? 'confirmar tu acceso' : 'confirm your access');
    await reopen();
    expect(port.list).not.toHaveBeenCalled();
    await press(getExposed(screen!.container, retry));
    expect(port.refresh).toHaveBeenCalledWith('user-refresh');
    port.staffFailed = false;
    await screen!.rerender(tree());
    expect(cards()).toHaveLength(2);
    await press(getExposed(cards()[0]!, language === 'es' ? 'Posponer…' : 'Snooze…'));
    await pickTime(os);
    const selected = timeRow().getAttribute('aria-label');
    await protect();
    port.staffFailed = true;
    await screen!.rerender(tree());
    expect(dialog()).toBeNull();
    expect(cards()).toHaveLength(0);
    await press(getExposed(screen!.container, retry));
    expect(port.refresh).toHaveBeenCalledTimes(2);
    port.refreshing = true;
    await screen!.rerender(tree());
    expect(dialog()).toBeNull();
    expect(text()).not.toContain(retry);
    port.refreshing = false; port.staffFailed = false;
    await screen!.rerender(tree());
    expect(timeRow().getAttribute('aria-label')).toBe(selected);
    expect(port.update).not.toHaveBeenCalled();
  });

  it.each<'en' | 'es'>(['en', 'es'])('offers only a time and keeps it on refusal and return at large text (%s)', async (language) => {
    setPlatform(os); port.language = language;
    const es = language === 'es';
    port.update.mockRejectedValueOnce({ code: 'invalid_input', reason: 'remind_at' });
    await open();
    await press(getExposed(cards()[0]!, es ? 'Posponer…' : 'Snooze…'));
    expect(dialog().querySelector('input, textarea')).toBeNull();
    expect(dialog().textContent).not.toMatch(/Note \(optional\)|Nota \(opcional\)/);
    expect(confirm().getAttribute('aria-disabled')).toBe('true');
    await pickTime(os);
    const selected = timeRow().getAttribute('aria-label');
    await press(confirm());
    expect(port.update).toHaveBeenCalledWith('shift', 'snooze', SNOOZED_TO);
    await returnAtLargeText(os, false);
    expect(timeRow().getAttribute('aria-label')).toBe(selected);
    await returnAtLargeText(os);
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(es ? '12 meses' : '12 months');
    expect(timeRow().getAttribute('aria-label')).toBe(selected);
    expect(dialog().querySelector('input, textarea')).toBeNull();
    expect(cards()[0]!.textContent).toContain('Bring the original');
    port.list.mockResolvedValueOnce({ items: [reminder('shift', { note: 'Bring the original', remindAt: SNOOZED_TO })], nextCursor: null });
    await press(getExposed(dialog(), es ? 'Reintentar' : 'Try again'));
    expect(port.update.mock.calls).toEqual([['shift', 'snooze', SNOOZED_TO], ['shift', 'snooze', SNOOZED_TO]]);
    expect(dialog()).toBeNull();
    expect(cards()[0]!.textContent).toContain('Bring the original');
  });

  it('never retries or restores a choice through a confirmed session restriction', async () => {
    setPlatform(os);
    await open();
    await press(getExposed(cards()[0]!, 'Snooze…'));
    await pickTime(os);
    await protect();
    port.restricted = true; port.staffFailed = true;
    await screen!.rerender(tree());
    expect(dialog()).toBeNull();
    expect(text()).not.toContain('Try again');
    expect(port.list).toHaveBeenCalledTimes(1);
    port.restricted = false; port.staffFailed = false;
    await screen!.rerender(tree());
    expect(cards()).toHaveLength(2);
    expect(dialog()).toBeNull();
    expect(port.update).not.toHaveBeenCalled();
  });

  it('waits for a fresh read and retires a missing reminder', async () => {
    setPlatform(os);
    await open();
    await press(getExposed(cards()[0]!, 'Snooze…'));
    await pickTime(os);
    await protect();
    let finish!: (page: { items: ConnectedReminder[]; nextCursor: null }) => void;
    port.list.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await screen!.rerender(tree());
    expect(dialog()).toBeNull();
    await act(async () => { finish({ items: [], nextCursor: null }); });
    expect(dialog()).toBeNull();
    await protect();
    await screen!.rerender(tree());
    expect(cards()).toHaveLength(2);
    expect(dialog()).toBeNull();
    expect(port.update).not.toHaveBeenCalled();
  });

  it('ignores a late refusal from the previous campaign, even for the same reminder id', async () => {
    setPlatform(os);
    let refuse!: (reason: unknown) => void;
    port.update.mockReturnValueOnce(new Promise((_, reject) => { refuse = reject; }));
    await open();
    await press(getExposed(cards()[0]!, 'Snooze…'));
    await pickTime(os);
    await press(confirm());
    expect(port.update).toHaveBeenCalledTimes(1);
    port.chapter = 'chapter-b';
    await screen!.rerender(tree());
    await press(getExposed(cards()[0]!, 'Snooze…'));
    await act(async () => { refuse({ code: 'source_unavailable' }); });
    expect(dialog().querySelector('[role="alert"]')).toBeNull();
    expect(timeRow().getAttribute('aria-label')).toContain('not selected');
  });

  it('keeps a pending snooze single through revalidation and retires the retry on Cancel', async () => {
    setPlatform(os);
    let refuse!: (reason: unknown) => void;
    port.update.mockReturnValueOnce(new Promise((_, reject) => { refuse = reject; }));
    await open();
    await press(getExposed(cards()[0]!, 'Snooze…'));
    await pickTime(os);
    const selected = timeRow().getAttribute('aria-label');
    await press(confirm());
    await returnAtLargeText(os);
    expect(dialog()).toBeNull();
    await act(async () => { refuse({ code: 'rate_limited' }); });
    expect(getExposed(dialog(), 'Try again')).toBeTruthy();
    expect(timeRow().getAttribute('aria-label')).toBe(selected);
    await press(getExposed(dialog(), 'Cancel'));
    await protect();
    await screen!.rerender(tree());
    expect(dialog()).toBeNull();
    expect(port.update).toHaveBeenCalledTimes(1);
  });

  it.each(['account', 'chapter', 'login', 'hat', 'role'])('drops an interrupted choice on a change of %s', async (change) => {
    setPlatform(os);
    if (change === 'hat') port.sampleHat = 'member';
    await open();
    await press(getExposed(cards()[0]!, 'Snooze…'));
    await pickTime(os);
    await protect();
    if (change === 'role') port.role = 'steward';
    if (change === 'account') port.userID = 'member-b';
    if (change === 'chapter') port.chapter = 'chapter-b';
    if (change === 'login') port.login = replacementLogin;
    if (change === 'hat') port.sampleHat = 'steward';
    await screen!.rerender(tree());
    expect(dialog()).toBeNull();
    await press(getExposed(cards()[0]!, 'Snooze…'));
    expect(timeRow().getAttribute('aria-label')).toContain('not selected');
    expect(port.update).not.toHaveBeenCalled();
  });
});

describe.each(['ios', 'android'] as const)('Reminders in a shared demo visit on %s', (os) => {
  it('says the actions are practice and completes a reminder in the visit only', async () => {
    setPlatform(os); port.sampleHat = 'member';
    await open();
    expect(text()).toContain(NOTE);
    expect(text()).not.toContain(KEPT);
    await press(getExposed(cards()[0]!, 'Complete'));
    await settle();
    expect(port.update).not.toHaveBeenCalled();
    expect(cards()).toHaveLength(1);
    expect(text()).not.toContain('Quillmere shift meeting');
    expect(text()).toContain(KEPT);
    expect(port.announce).toHaveBeenCalledWith(KEPT);
    await reopen();
    expect(cards()).toHaveLength(1);
    expect(port.update).not.toHaveBeenCalled();
  });

  it('cancels a reminder in the visit only, and says when none are left', async () => {
    setPlatform(os); port.sampleHat = 'member';
    await open();
    await deleteReminder(cards()[0]!);
    await settle();
    await deleteReminder(cards()[0]!);
    await settle();
    expect(port.update).not.toHaveBeenCalled();
    expect(cards()).toHaveLength(0);
    expect(text()).toContain('No active reminders.');
  });

  it.each<'en' | 'es'>(['en', 'es'])('keeps only the new time in this visit after a text-size change (%s)', async (language) => {
    setPlatform(os); port.sampleHat = 'member'; port.language = language;
    vi.stubEnv('TZ', 'America/New_York');
    await open();
    const original = cards()[0]!.textContent;
    await press(getExposed(cards()[0]!, language === 'es' ? 'Posponer…' : 'Snooze…'));
    await pickTime(os);
    await returnAtLargeText(os);
    expect(dialog().querySelector('input, textarea')).toBeNull();
    await press(confirm());
    await settle();
    expect(port.update).not.toHaveBeenCalled();
    expect(cards()).toHaveLength(2);
    const changed = cardTitled('Quillmere shift meeting').textContent;
    expect(changed).toMatch(/3:00\s[pP]/);
    expect(changed).toContain('Bring the original');
    expect(port.announce).toHaveBeenCalledWith(language === 'es' ? 'Solo práctica: se mantiene en esta visita de demostración y no se guardó nada.' : KEPT);
    await reopen();
    expect(cardTitled('Quillmere shift meeting').textContent).toBe(changed);
    port.sampleHat = 'steward';
    await screen!.rerender(tree());
    port.sampleHat = 'member';
    await screen!.rerender(tree());
    expect(cardTitled('Quillmere shift meeting').textContent).toBe(original);
  });

  it('moves a practised snooze to where the server would list it', async () => {
    setPlatform(os); port.sampleHat = 'member';
    port.list.mockResolvedValue({ items: [
      reminder('shift', { title: 'Quillmere shift meeting', remindAt: '2026-11-19T15:00:00Z' }),
      reminder('safety', { title: 'Quillmere safety meeting', remindAt: '2026-11-19T16:00:00Z' }),
    ], nextCursor: null });
    await open();
    expect(titles()).toEqual(['Quillmere shift meeting', 'Quillmere safety meeting']);
    await press(getExposed(cardTitled('Quillmere shift meeting'), 'Snooze…'));
    await pickTime(os);
    await press(confirm());
    await settle();
    expect(titles()).toEqual(['Quillmere safety meeting', 'Quillmere shift meeting']);
    expect(port.update).not.toHaveBeenCalled();
  });

  it('does not say none are left while more reminders can be loaded', async () => {
    setPlatform(os); port.sampleHat = 'member';
    port.list.mockResolvedValue({ items: [reminder('shift', { title: 'Quillmere shift meeting' })], nextCursor: 'next-page' });
    await open();
    await press(getExposed(cards()[0]!, 'Complete'));
    await settle();
    expect(cards()).toHaveLength(0);
    expect(text()).not.toContain('No active reminders.');
    expect(getExposed(screen!.container, 'More reminders')).toBeTruthy();
    expect(port.update).not.toHaveBeenCalled();
  });

  it('starts the next demo visit from the stored reminders', async () => {
    setPlatform(os); port.sampleHat = 'member';
    await open();
    await press(getExposed(cards()[0]!, 'Complete'));
    await settle();
    expect(cards()).toHaveLength(1);
    port.sampleHat = 'steward';
    await screen!.rerender(tree());
    port.sampleHat = 'member';
    await screen!.rerender(tree());
    await settle();
    expect(cards()).toHaveLength(2);
    expect(text()).not.toContain(KEPT);
  });

  it('still opens the original for real in the demo', async () => {
    setPlatform(os); port.sampleHat = 'member';
    await open();
    await press(getExposed(cards()[0]!, 'Open original'));
    expect(port.update).toHaveBeenCalledWith('shift', 'open', undefined);
  });

  it('says it is practice in Spanish', async () => {
    setPlatform(os); port.sampleHat = 'member'; port.language = 'es';
    await open();
    expect(text()).toContain('Práctica de demostración: Completar, Eliminar y Posponer se quedan en esta visita, y no se guarda nada.');
    await press(getExposed(cards()[0]!, 'Completar'));
    await settle();
    expect(text()).toContain('Solo práctica: se mantiene en esta visita de demostración y no se guardó nada.');
    expect(port.update).not.toHaveBeenCalled();
  });
});

describe.each(['ios', 'android'] as const)('Reminders outside the demo on %s', (os) => {
  it('still completes a reminder for real', async () => {
    setPlatform(os);
    await open();
    expect(text()).not.toContain('Demo practice');
    await press(getExposed(cards()[0]!, 'Complete'));
    await settle();
    expect(port.update).toHaveBeenCalledWith('shift', 'complete', undefined);
  });

  it('still cancels a reminder for real', async () => {
    setPlatform(os);
    await open();
    await press(getExposed(cards()[0]!, 'Delete reminder'));
    await settle();
    await press(getExposed(cards()[0]!, 'Keep it'));
    await settle();
    expect(port.update).not.toHaveBeenCalled();
    expect(getExposed(cards()[0]!, 'Delete reminder')).toBeTruthy();
    await deleteReminder(cards()[0]!);
    await settle();
    expect(port.update).toHaveBeenCalledWith('shift', 'cancel', undefined);
  });

  it('still snoozes a reminder for real', async () => {
    setPlatform(os);
    await open();
    await press(getExposed(cards()[0]!, 'Snooze…'));
    await pickTime(os);
    await press(confirm());
    await settle();
    expect(port.update).toHaveBeenCalledWith('shift', 'snooze', SNOOZED_TO);
  });
});
