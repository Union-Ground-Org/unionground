// @vitest-environment jsdom
// BUG-UNIONGROUND-HELD-RIGHTS-AND-PAY-FEATURES-FIXES-BEFORE-RELEASE-20261223
// (#15633): the shut-off and legal-threat form took today for the day it
// happened, and sent it when nobody had chosen a day. It asks for the day now,
// as the website does, and case and report carry exactly that day or nothing
// goes out. The real form, date field and draft holder; the system calendar is
// a stand-in through the require cache, as in dateField.screen.test.
import { createRequire } from 'node:module';
import { act, createElement as h, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { signIn } from '../testing/retainedDraftHarness';
import { nativeUiText, type NativeUiKey } from '../lib/nativeUiCopy';

type Sent = Record<string, unknown>;
type Save = (session: unknown, input: Sent) => Promise<unknown>;
const port = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  zone: null as string | null,
  uuid: 0,
  openCase: vi.fn<(session: unknown, input: Record<string, unknown>) => Promise<unknown>>(),
  submitReport: vi.fn<(session: unknown, input: Record<string, unknown>) => Promise<unknown>>(),
}));

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('../components/ShutOffResponseStepsCard', () => ({ ShutOffResponseStepsCard: () => null }));
vi.mock('../services/shutOffIntake', () => ({
  newRetaliationIdempotencyKey: () => `report-${++port.uuid}`,
  openShutOffOrLegalThreatCase: port.openCase,
  submitShutOffRetaliationReport: port.submitReport,
}));
vi.mock('./BallotRetaliationGuide', () => ({ BallotRetaliationGuide: () => null }));
vi.mock('../services/memberSwitches', () => ({ useMemberOrganizationSwitchRead: () => true }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../state/AppProvider', async () => {
  const { appProviderStandIn } = await import('../testing/retainedDraftHarness');
  return { useApp: () => ({ ...appProviderStandIn.useApp(), refresh: async () => undefined }) };
});
vi.mock('../lib/useNativeUi', async () => {
  const copy = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ language: port.language, locale: port.language === 'es' ? 'es-US' : 'en-US', t: copy.nativeUiText(port.language) }) };
});
vi.mock('../lib/useSessionViewerTimeZone', () => ({
  useSessionViewerTimeZone: () => ({
    viewerZone: port.zone ?? 'America/New_York',
    zones: port.zone ? { released: true, organization: { timeZone: port.zone }, chapters: [], units: [] } : { released: false },
    resolvedViewerZone: port.zone,
  }),
}));

const nativeRequire = createRequire(import.meta.url);
const pickerPath = nativeRequire.resolve('@react-native-community/datetimepicker');
const previousPicker = nativeRequire.cache[pickerPath];
type PickerProps = { maximumDate?: Date; onChange: (event: unknown) => void };
const calendar: { latest: Date | undefined; pick: Date } = { latest: undefined, pick: new Date(0) };
Object.defineProperty(nativeRequire.cache, pickerPath, { configurable: true, writable: true, value: { id: pickerPath, filename: pickerPath, loaded: true,
  exports: { default: ({ maximumDate, onChange }: PickerProps): ReactNode => {
    calendar.latest = maximumDate;
    return h('button', { 'aria-label': 'Native pick', onClick: () => onChange({ type: 'set', nativeEvent: { timestamp: calendar.pick.getTime() } }) });
  } } } });
afterAll(() => {
  if (previousPicker) Object.defineProperty(nativeRequire.cache, pickerPath, { configurable: true, writable: true, value: previousPicker });
  else Reflect.deleteProperty(nativeRequire.cache, pickerPath);
});
const { ShutOffCaseIntakeCard } = await import('./ShutOffCaseIntakeCard');
const { isoCalendarDay } = await import('../components/DateField');

// The website's words (src/lib/i18n/caseIntake.js, shutOffDay*).
const words: Record<'en' | 'es', { missing: string; past: string; help: string }> = {
  en: {
    missing: 'Add the day it happened. Reminders in the app count from it.',
    past: 'Choose the day it happened: today or earlier.',
    help: 'Required for this type of issue. Reminders in the app count from this day.',
  },
  es: {
    missing: 'Indica el día en que pasó. Los recordatorios de la aplicación cuentan desde ese día.',
    past: 'Elige el día en que pasó: hoy o antes.',
    help: 'Obligatoria para este tipo de asunto. Los recordatorios de la aplicación cuentan desde este día.',
  },
};

let screen: Rendered | null = null;
const t = (key: NativeUiKey): string => nativeUiText(port.language)(key);
const settle = () => act(async () => { for (let round = 0; round < 12; round += 1) await Promise.resolve(); });
const show = async () => { screen = await render(h(ShutOffCaseIntakeCard)); await settle(); };
const leave = async () => { await screen?.unmount(); screen = null; };
const text = () => screen!.container.textContent ?? '';
const tap = async (name: string) => { await press(getExposed(screen!.container, name)); await settle(); };
const write = (key: NativeUiKey, value: string) => type(getExposed(screen!.container, t(key)), value);
const dayField = (): string => {
  const name = exposedNames(screen!.container).find((candidate) => candidate.startsWith(`${t('Date it happened')}: `));
  expect(name, 'the day field').toBeDefined();
  return name!;
};
const noDay = () => `${t('Date it happened')}: ${t('not selected')}`;
const pick = async (day: string) => {
  const [year, month, date] = day.split('-').map(Number);
  calendar.pick = new Date(year!, month! - 1, date!, 9);
  await tap(dayField());
  await tap('Native pick');
};
const send = () => tap(t('Open issue and retaliation report'));
const fillAllButTheDay = async () => {
  await show();
  await tap(t('Report account shut off or legal threat'));
  await write('Short title', 'Account locked');
  await write('Who shut off the account or sent the threat', 'Fleet dispatch');
  await write('What happened before this', 'Asked coworkers about wait time');
  await write('What the notice or threat says', 'Account deactivated at once');
};
const nothingSent = () => {
  expect(port.openCase).not.toHaveBeenCalled();
  expect(port.submitReport).not.toHaveBeenCalled();
};
const sentDays = () => [port.openCase.mock.calls[0]?.[1].incidentDate, port.submitReport.mock.calls[0]?.[1].incidentAt];

beforeEach(() => {
  signIn();
  Object.assign(port, { language: 'en', zone: 'America/New_York', uuid: 0 });
  port.openCase.mockReset().mockImplementation((async () => ({ caseId: 'case-7', reference: 'GR-2026-7' })) satisfies Save);
  port.submitReport.mockReset().mockImplementation((async () => undefined) satisfies Save);
  calendar.latest = undefined;
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-29T17:00:00Z') });
});
afterEach(async () => {
  await leave();
  setPlatform('ios');
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const phones: ['ios' | 'android', 'en' | 'es'][] = [['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']];
describe.each(phones)('the day of a shut-off on %s in %s', (os, language) => {
  beforeEach(() => { setPlatform(os); port.language = language; });

  it('sends nothing without a day, and asks for it', async () => {
    await fillAllButTheDay();
    expect(dayField()).toBe(noDay());
    expect(text()).toContain(words[language].help);
    await send();
    nothingSent();
    expect(text()).toContain(words[language].missing);
    // The answer clears the question.
    await pick('2026-12-01');
    expect(text()).not.toContain(words[language].missing);
  });

  it('saves no day with another entry, and an earlier draft still asks for it', async () => {
    await fillAllButTheDay();
    await tap(t('Legal threat'));
    await leave();
    vi.setSystemTime(new Date('2027-01-02T17:00:00Z'));
    await show();
    expect(dayField()).toBe(noDay());
    await send();
    nothingSent();
    expect(text()).toContain(words[language].missing);
  });

  it('refuses a day after today', async () => {
    await fillAllButTheDay();
    await pick('2026-12-30');
    expect(isoCalendarDay(calendar.latest!)).toBe('2026-12-29');
    await send();
    nothingSent();
    expect(text()).toContain(words[language].past);
  });

  it('sends issue and report with exactly the day that was chosen, also from a draft', async () => {
    await fillAllButTheDay();
    await pick('2026-12-01');
    await leave();
    await show();
    await send();
    expect(sentDays()).toEqual(['2026-12-01', '2026-12-01T17:00:00.000Z']);
  });

  it('calls it no deadline', async () => {
    await fillAllButTheDay();
    await send();
    expect(text()).not.toMatch(/deadline|plazo|fecha límite/i);
    expect(text()).not.toMatch(/Defaults to today|Hoy por defecto/);
  });
});

// An iPhone's calendar opens on a day it already marks and reports only a change,
// so a tap on that day may send nothing. The button under it takes that day.
describe.each<['en' | 'es', string, string]>([
  ['en', 'Use Tuesday, December 29, 2026', 'Use Monday, December 28, 2026'],
  ['es', 'Usar el martes, 29 de diciembre de 2026', 'Usar el lunes, 28 de diciembre de 2026'],
])('the day an iPhone’s calendar already marks, in %s', (language, useToday, useDayBefore) => {
  beforeEach(() => { port.language = language; });

  it('is taken by the button when the calendar reports no change', async () => {
    await fillAllButTheDay();
    expect(exposedNames(screen!.container)).not.toContain(useToday);
    await tap(dayField());
    await tap(useToday);
    expect(exposedNames(screen!.container)).not.toContain('Native pick');
    await send();
    expect(sentDays()).toEqual(['2026-12-29', '2026-12-29T17:00:00.000Z']);
  });

  it('is not taken by opening and closing the calendar', async () => {
    await fillAllButTheDay();
    await tap(dayField());
    expect(exposedNames(screen!.container)).toContain(useToday);
    await tap(dayField());
    expect(exposedNames(screen!.container)).not.toContain(useToday);
    expect(dayField()).toBe(noDay());
    await send();
    nothingSent();
    expect(text()).toContain(words[language].missing);
  });

  it('is the campaign’s today when the phone is a day ahead, also over a later day chosen before', async () => {
    vi.setSystemTime(new Date('2026-12-29T05:00:00Z'));
    port.zone = null;
    await fillAllButTheDay();
    await pick('2026-12-29');
    await leave();
    port.zone = 'America/Los_Angeles';
    await show();
    await tap(dayField());
    await tap(useDayBefore);
    await send();
    expect(sentDays()).toEqual(['2026-12-28', '2026-12-28T20:00:00.000Z']);
  });

  it('needs no button on Android, whose calendar has its own OK', async () => {
    setPlatform('android');
    await fillAllButTheDay();
    await tap(dayField());
    expect(exposedNames(screen!.container)).toContain('Native pick');
    expect(exposedNames(screen!.container)).not.toContain(useToday);
  });
});

// The phone itself stands on UTC in these tests (vitest.config.ts).
describe('the campaign’s clock and the day of a shut-off', () => {
  it.each([
    ['is a day ahead of the phone', 'Pacific/Kiritimati', '2026-12-29T10:30:00Z', '2026-12-30', '2026-12-29T22:00:00.000Z'],
    ['is a day behind the phone', 'America/Los_Angeles', '2026-12-30T05:00:00Z', '2026-12-29', '2026-12-29T20:00:00.000Z'],
    ['is the phone’s', 'UTC', '2026-12-29T00:30:00Z', '2026-12-29', '2026-12-29T12:00:00.000Z'],
  ])('sends its today as today when it %s', async (_name, zone, now, today, incidentAt) => {
    vi.setSystemTime(new Date(now));
    port.zone = zone;
    await fillAllButTheDay();
    await pick(today);
    expect(isoCalendarDay(calendar.latest!)).toBe(today);
    await send();
    expect(sentDays()).toEqual([today, incidentAt]);
  });

  it('refuses the phone’s today while it is still tomorrow for the campaign', async () => {
    vi.setSystemTime(new Date('2026-12-30T05:00:00Z'));
    port.zone = 'America/Los_Angeles';
    await fillAllButTheDay();
    await pick('2026-12-30');
    await send();
    nothingSent();
    expect(text()).toContain(words.en.past);
  });

  it('sends nothing when the report could only name another day than the chosen one', async () => {
    // No chapter clock, and a phone whose day is the 30th while noon UTC of it is more than 24 hours away.
    vi.stubEnv('TZ', 'Pacific/Kiritimati');
    vi.setSystemTime(new Date('2026-12-29T10:30:00Z'));
    expect(isoCalendarDay(new Date())).toBe('2026-12-30');
    port.zone = null;
    await fillAllButTheDay();
    await pick('2026-12-30');
    await send();
    nothingSent();
    expect(text()).toContain(words.en.past);
  });

  it('repeats a report as it was sent when the campaign’s clock cannot be read any more', async () => {
    vi.setSystemTime(new Date('2026-12-29T10:30:00Z'));
    port.zone = 'Pacific/Kiritimati';
    port.submitReport.mockRejectedValueOnce(new TypeError('Network request failed'));
    await fillAllButTheDay();
    await pick('2026-12-30');
    await send();
    await leave();
    port.zone = null;
    await show();
    await tap(t('Retry saving retaliation report'));
    expect(port.openCase).toHaveBeenCalledTimes(1);
    expect(port.submitReport).toHaveBeenCalledTimes(2);
    expect(port.submitReport.mock.calls[1]![1]).toEqual(port.submitReport.mock.calls[0]![1]);
  });
});
