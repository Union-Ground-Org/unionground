// @vitest-environment jsdom
import { dateTimeChoiceEnds } from '../lib/dateTimeChoice';
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

// #9091 part 3: the deadline date field. iOS picks date and time in one
// dialog; Android picks the date, then the time, and the field keeps both.
import type { OrganizationRegionalFormats } from '../lib/organizationRegionalFormats';

const port = vi.hoisted(() => ({ available: true, answers: [] as number[], modes: [] as string[], regionalFormats: null as OrganizationRegionalFormats | null, language: 'en' }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: port.language, dashboard: null, regionalFormats: port.regionalFormats }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ foreground: '#21152C', destructive: '#9A1B1B' }) }));
vi.mock('../lib/nativeDateTimePicker', async () => {
  const { Pressable, Text } = await import('../testing/reactNativeStandIn');
  return {
    loadNativeDateTimePicker: () => port.available
      ? ({ mode, onChange }: { mode: string; onChange: (event: { type: string; nativeEvent: { timestamp?: number } }) => void }) => {
        port.modes.push(mode);
        return h(Pressable, { accessibilityLabel: `Pick ${mode}`, onPress: () => { const next = port.answers.shift(); onChange(next === undefined ? { type: 'dismissed', nativeEvent: {} } : { type: 'set', nativeEvent: { timestamp: next } }); } }, h(Text, null, mode));
      }
      : null,
  };
});
import { DateTimeField } from './DateTimeField';
import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); port.available = true; port.answers = []; port.modes = []; port.regionalFormats = null; port.language = 'en'; });

describe('deadline date field', () => {
  // Record 15653: on an iPhone es-US wrote "dic 15, 2026".
  it.each([['en', 'Dec 15, 2026'], ['es', '15 dic 2026']])('writes a chosen date as an iPhone reader expects in %s', async (language, shown) => {
    port.language = language;
    writeSpanishDatesAsAnIphone();
    try {
      screen = await render(h(DateTimeField, { label: 'Day', mode: 'date', value: new Date(2026, 11, 15, 12), onChange: vi.fn() }));
      getExposed(screen.container, `Day: ${shown}`);
    } finally {
      vi.mocked(Intl.DateTimeFormat).mockRestore();
      vi.mocked(Date.prototype.toLocaleDateString).mockRestore();
      vi.mocked(Date.prototype.toLocaleString).mockRestore();
    }
  });

  it('takes date and time from one dialog on iOS', async () => {
    const onChange = vi.fn();
    port.answers = [Date.parse('2026-12-15T17:30:00Z')];
    screen = await render(h(DateTimeField, { label: 'Due date and time', value: null, onChange }));
    await press(getExposed(screen.container, 'Due date and time: Choose date and time'));
    await press(getExposed(screen.container, 'Pick datetime'));
    expect(onChange).toHaveBeenCalledWith(new Date('2026-12-15T17:30:00Z'));
  });

  // An iPhone holds the day and the clock as two buttons and reports every turn of a
  // wheel. Closing at the first turn left the minutes and AM or PM as they were.
  it('stays open on iPhone while the hour, the minutes and AM or PM are set, then closes with its clock', async () => {
    const onChange = vi.fn<(at: Date) => void>();
    const start = new Date('2026-12-15T04:38:00Z');
    const turns = ['2026-12-15T10:38:00Z', '2026-12-15T10:00:00Z', '2026-12-15T22:00:00Z'].map((at) => new Date(at));
    port.answers = turns.map((at) => at.getTime());
    screen = await render(h(DateTimeField, { label: 'Due', value: start, onChange }));
    await press(getExposed(screen.container, /^Due:/));
    for (const _ of turns) await press(getExposed(screen.container, 'Pick datetime'));
    expect(onChange.mock.calls.map(([at]) => at)).toEqual(turns);
    await press(getExposed(screen.container, 'Pick datetime')); // the popover closes
    expect(() => getExposed(screen!.container, 'Pick datetime')).toThrow();
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('keeps the iPhone picker after a day alone, so its clock can be set; the field closes it', async () => {
    const onChange = vi.fn<(at: Date) => void>();
    const start = new Date(2026, 11, 15, 9, 30);
    const day = new Date(2026, 11, 22, 9, 30);
    port.answers = [day.getTime()];
    screen = await render(h(DateTimeField, { label: 'Due', value: start, onChange }));
    const field = () => getExposed(screen!.container, /^Due:/);
    await press(field());
    await press(getExposed(screen.container, 'Pick datetime'));
    await press(getExposed(screen.container, 'Pick datetime')); // the calendar closes
    getExposed(screen.container, 'Pick datetime');
    await press(field());
    expect(() => getExposed(screen!.container, 'Pick datetime')).toThrow();
    expect(onChange.mock.calls).toEqual([[day]]);
  });

  it('reads the clock the field shows, when the phone and that zone change their clocks on different days', () => {
    vi.stubEnv('TZ', 'America/New_York');
    const [march10, march20] = [new Date('2027-03-10T16:00:00Z'), new Date('2027-03-20T16:00:00Z')]; // 9:00 AM in Phoenix, both days
    expect(dateTimeChoiceEnds(march10, march20, 'America/Phoenix')).toBe(false);
    expect(dateTimeChoiceEnds(march10, march20)).toBe(true);
    vi.unstubAllEnvs();
  });

  it('closes the iPhone picker when its form locks, and it does not come back by itself', async () => {
    port.answers = [Date.parse('2026-12-15T17:30:00Z')];
    const form = (disabled: boolean) => h(DateTimeField, { label: 'Due', value: null, disabled, onChange: () => undefined });
    screen = await render(form(false));
    await press(getExposed(screen.container, /^Due:/));
    await screen.rerender(form(true));
    expect(() => getExposed(screen!.container, 'Pick datetime')).toThrow();
    await screen.rerender(form(false));
    expect(() => getExposed(screen!.container, 'Pick datetime')).toThrow();
  });

  it('shows one iPhone picker at a time in a form with two times', async () => {
    const onChange = vi.fn<(at: Date) => void>();
    port.answers = [Date.parse('2026-12-15T17:30:00Z')];
    screen = await render(h('div', null, h(DateTimeField, { label: 'Starts', value: null, onChange: () => undefined }), h(DateTimeField, { label: 'Ends', value: null, onChange })));
    await press(getExposed(screen.container, /^Starts:/));
    await press(getExposed(screen.container, /^Ends:/));
    expect(screen.container.querySelectorAll('[aria-label="Pick datetime"]')).toHaveLength(1);
    await press(getExposed(screen.container, 'Pick datetime'));
    expect(onChange).toHaveBeenCalledWith(new Date('2026-12-15T17:30:00Z'));
  });

  it('takes the iPhone picker away when the form empties the field, and opens again at the next press', async () => {
    port.answers = [Date.parse('2026-12-15T17:30:00Z')];
    const form = (value: Date | null) => h(DateTimeField, { label: 'Due', value, onChange: () => undefined });
    screen = await render(form(null));
    await press(getExposed(screen.container, /^Due:/));
    await press(getExposed(screen.container, 'Pick datetime'));
    await screen.rerender(form(new Date('2026-12-15T17:30:00Z')));
    getExposed(screen.container, 'Pick datetime');
    await screen.rerender(form(null));
    expect(() => getExposed(screen!.container, 'Pick datetime')).toThrow();
    await press(getExposed(screen.container, /^Due:/));
    getExposed(screen.container, 'Pick datetime');
  });

  it('takes the date, then the time, on Android', async () => {
    setPlatform('android');
    const onChange = vi.fn();
    port.answers = [Date.parse('2026-12-15T09:00:00Z'), Date.parse('2026-12-15T17:30:00Z')];
    screen = await render(h(DateTimeField, { label: 'Due date and time', value: null, onChange }));
    await press(getExposed(screen.container, 'Due date and time: Choose date and time'));
    await press(getExposed(screen.container, 'Pick date'));
    await press(getExposed(screen.container, 'Pick time'));
    expect(port.modes).toEqual(['date', 'time']);
    expect(onChange).toHaveBeenCalledWith(new Date('2026-12-15T17:30:00Z'));
  });

  it('changes nothing when the dialog is dismissed', async () => {
    const onChange = vi.fn();
    screen = await render(h(DateTimeField, { label: 'Due date and time', value: null, onChange }));
    await press(getExposed(screen.container, 'Due date and time: Choose date and time'));
    await press(getExposed(screen.container, 'Pick datetime'));
    expect(onChange).not.toHaveBeenCalled();
    expect(() => getExposed(screen!.container, 'Pick datetime')).toThrow();
  });

  it('shows a chosen time in Eastern time with the zone named', async () => {
    screen = await render(h(DateTimeField, { label: 'Due date and time', value: new Date('2026-12-15T22:30:00Z'), onChange: vi.fn() }));
    expect(getExposed(screen.container, 'Due date and time: Dec 15, 2026 · 5:30 PM ET')).toBeTruthy();
  });

  it('shows the saved date order and clock even when the organization country stays US', async () => {
    port.regionalFormats = { country: 'US', dateOrder: 'DMY', clock: 'h23', weekStart: 1, weekendDays: [6, 7] };
    screen = await render(h(DateTimeField, { label: 'Due date and time', value: new Date('2026-12-15T22:30:00Z'), onChange: vi.fn() }));
    expect(getExposed(screen.container, 'Due date and time: 15 Dec 2026 · 17:30 ET')).toBeTruthy();
  });

  it('says so when the build has no system date picker', async () => {
    port.available = false;
    screen = await render(h(DateTimeField, { label: 'Due date and time', value: null, onChange: vi.fn() }));
    await press(getExposed(screen.container, 'Due date and time: Choose date and time'));
    expect(screen.container.textContent).toContain('This build cannot open the system date picker.');
  });
});
