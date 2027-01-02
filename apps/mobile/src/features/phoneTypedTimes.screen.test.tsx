// @vitest-environment jsdom
import { act, createElement as h, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { signIn } from '../testing/retainedDraftHarness';
import { ReminderPicker } from '../components/ReminderPicker';
import { CoordinatorCaseWritesCard } from './CoordinatorCaseWritesCard';

// #9446: a time typed on the phone is on the clock of the group it belongs to,
// never the phone's. The phone here is in Los Angeles, the reader's own group is
// in New York and the case's chapter is in Tokyo.
type Answer = { data: unknown; error: unknown };
type Picked = { type: string; nativeEvent: { timestamp: number } };
const port = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<Answer>>(),
  clock: vi.fn<() => Promise<Answer>>(),
  deadlines: [] as Record<string, unknown>[],
  pick: 0,
  // The zone each system picker was opened on.
  zones: [] as (string | undefined)[],
}));
vi.mock('react-native', async () => (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('../lib/nativeDateTimePicker', async () => {
  const { Pressable, Text } = await import('../testing/reactNativeStandIn');
  const Picker = ({ mode, timeZoneName, onChange }: { mode: string; timeZoneName?: string; onChange: (event: Picked) => void }) => {
    port.zones.push(timeZoneName);
    return h(Pressable, { accessibilityLabel: `Pick ${mode}`, onPress: () => onChange({ type: 'set', nativeEvent: { timestamp: port.pick } }) }, h(Text, null, mode));
  };
  return { loadNativeDateTimePicker: () => Picker };
});
vi.mock('../state/AppProvider', async () => {
  const { appProviderStandIn } = await import('../testing/retainedDraftHarness');
  return { useApp: () => ({ ...appProviderStandIn.useApp(), memberLanguage: port.language }) };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../services/supabase', async () => {
  const { stubSessionWriter, tableStandIn } = await import('../testing/stubSessionWriter');
  const read = tableStandIn((table) => ({ rows: table === 'casework_deadlines' ? port.deadlines : [], error: null }));
  const client = { rpc: port.rpc, from: (table: string) => ({ ...read(table), select: () => ({ ...read(table), in: () => read(table) }) }) };
  return { getSupabaseClient: () => client, createCapturedSessionRpcClient: () => ({ rpc: port.clock }), captureSessionWriter: () => stubSessionWriter(() => client) };
});

const released = (caseZone: string): Answer => ({ data: {
  released: true, personTimeZone: 'America/New_York',
  organization: { timeZone: 'Europe/Berlin', confirmed: true, canChange: false },
  chapters: [{ chapterId: 'chapter-case', name: 'Issue campaign', ownTimeZone: caseZone, timeZone: caseZone, canChange: false }], units: [],
}, error: null });
const text = () => (screen?.container.textContent ?? '').replace(/[\u00a0\u202f]/gu, ' ');
const settle = () => act(async () => { await vi.dynamicImportSettled(); });
const changed = vi.fn(async () => null);

let screen: Rendered | null = null;
beforeEach(() => {
  vi.stubEnv('TZ', 'America/Los_Angeles');
  signIn('chapter');
  port.language = 'en';
  port.zones = [];
  port.deadlines = [];
  port.clock.mockReset().mockResolvedValue(released('Asia/Tokyo'));
  port.rpc.mockReset().mockResolvedValue({ data: { id: 'row' }, error: null });
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); vi.unstubAllEnvs(); });

describe.each<['en' | 'es', string, string, string, string, string]>([
  ['en', 'Due date and time: Choose date and time', 'Due date and time: Dec 15, 2026, 5:00 PM', 'Reminder (optional): Choose date and time', 'Contacted at: Choose date and time', 'Group time zone: Tokyo'],
  ['es', 'Fecha y hora límite: Elegir fecha y hora', 'Fecha y hora límite: 15 dic 2026, 5:00 p. m.', 'Recordatorio (opcional): Elegir fecha y hora', 'Fecha y hora del contacto: Elegir fecha y hora', 'Zona horaria del grupo: Tokyo'],
])('a time typed on an issue in %s', (language, due, dueChosen, reminder, contacted, named) => {
  beforeEach(() => { port.language = language; });

  it('is on the clock of the issue’s campaign for a contact', async () => {
    await contact();
    expect(text()).toContain(named);
    await press(getExposed(screen!.container, contacted));
    expect(new Set(port.zones)).toEqual(new Set(['Asia/Tokyo']));
  });
});

it('takes the second of an hour that comes twice, as the website does', async () => {
  port.clock.mockResolvedValue(released('America/Chicago'));
  await contact();
  port.pick = Date.parse('2026-11-01T06:30:00Z'); // 1:30 AM CDT, the first one
  await press(getExposed(screen!.container, 'Contacted at: Choose date and time'));
  await press(getExposed(screen!.container, 'Pick datetime'));
  getExposed(screen!.container, 'Contacted at: Nov 1, 2026, 1:30 AM CST');
});

it('logs a contact at the hour it happened in the first pass of a repeated hour', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-01T05:35:00Z')); // 1:35 AM EDT; 1:30 AM EST is still to come
  try {
    port.clock.mockResolvedValue(released('America/New_York'));
    await contact();
    port.pick = Date.parse('2026-11-01T05:30:00Z');
    await press(getExposed(screen!.container, 'Contacted at: Choose date and time'));
    await press(getExposed(screen!.container, 'Pick datetime'));
    getExposed(screen!.container, 'Contacted at: Nov 1, 2026, 1:30 AM EDT');
  } finally { vi.useRealTimers(); }
});
async function contact() {
  screen = await render(h(CoordinatorCaseWritesCard, { caseID: 'case-1', chapterID: 'chapter-case', currentDeadline: null, staffTools: false, onChanged: changed, onRefresh: changed }));
  await settle();
}


describe('a message reminder', () => {
  const chosen = { value: { open: true, date: Date.parse('2026-12-15T17:00:00Z'), chosen: true, note: '', step: null },
    onChange: vi.fn(), pending: false, locked: false, failed: '', retryLabel: '', discardLabel: '', onDiscard: vi.fn() };
  const onConfirm = vi.fn();
  const open = async () => {
    onConfirm.mockClear();
    screen = await render(h(ReminderPicker, { visible: true, onClose: vi.fn(), onConfirm, retained: chosen }));
    await settle();
  };
  it('reads on the person’s own group clock, not the phone’s', async () => {
    await open();
    expect(getExposed(screen!.container, /^Reminder time, currently /).getAttribute('aria-label')?.replace(/\u202f/gu, ' ')).toBe('Reminder time, currently Dec 15, 2026, 12:00 PM, ET');
  });
  it('says that the clock could not be read, and reads it again', async () => {
    port.clock.mockResolvedValue({ data: null, error: { message: 'offline' } });
    await open();
    expect(text()).toContain('Your home time zone could not be loaded.');
    expect(text()).not.toMatch(/\d:\d\d/);
    const set = [...screen!.container.querySelectorAll<HTMLElement>('[role="button"]')].find((button) => button.textContent === 'Set reminder')!;
    expect(set.getAttribute('aria-disabled')).toBe('true');
    await press(set);
    expect(onConfirm).not.toHaveBeenCalled();
    port.clock.mockResolvedValue(released('Asia/Tokyo'));
    await press(getExposed(screen!.container, 'Try again'));
    await settle();
    expect(text()).toMatch(/12:00 PM/);
  });
});
