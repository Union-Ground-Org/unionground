// @vitest-environment jsdom
// UX-UNIONGROUND-AUDIT-APPS-CONTROL-UNCLEAR-OR-DEAD-20261207 (#12816,
// ios-member-117, ios-steward-193): a date is chosen in the system date picker,
// not typed as YYYY-MM-DD, and the screen still reads and writes an ISO
// calendar day. The picker is the package's default export, swapped here for a
// stand-in through the require cache, as connectedEditorResume does.
import { createRequire } from 'node:module';
import { createElement as h, useState, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';

type Language = 'en' | 'es';
const app = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ language: app.language, locale: app.language === 'es' ? 'es-US' : 'en-US', t: nativeUiText(app.language) }) };
});
const { getExposed, exposedNames, press, render, setPlatform } = await import('../testing/reactNativeStandIn');
const { nativeUiText } = await import('../lib/nativeUiCopy');

const nativeRequire = createRequire(import.meta.url);
const pickerPath = nativeRequire.resolve('@react-native-community/datetimepicker');
const previousPicker = nativeRequire.cache[pickerPath];
type PickerProps = { mode: string; display: string; value: Date; minimumDate?: Date; maximumDate?: Date; onChange: (event: unknown) => void };
const picker = vi.hoisted(() => ({ last: null as null | { mode: string; display: string; value: Date; minimumDate?: Date; maximumDate?: Date }, pick: new Date(2026, 5, 1, 9) }));
function installPicker() {
  Object.defineProperty(nativeRequire.cache, pickerPath, { configurable: true, writable: true, value: { id: pickerPath, filename: pickerPath, loaded: true,
    exports: { default: ({ mode, display, value, minimumDate, maximumDate, onChange }: PickerProps) => {
      picker.last = { mode, display, value, minimumDate, maximumDate };
      return h('div', null,
        h('button', { 'aria-label': 'Native pick', onClick: () => onChange({ type: 'set', nativeEvent: { timestamp: picker.pick.getTime() } }) }),
        h('button', { 'aria-label': 'Native dismiss', onClick: () => onChange({ type: 'dismissed', nativeEvent: {} }) }));
    } } } });
}
function removePicker() {
  if (previousPicker) Object.defineProperty(nativeRequire.cache, pickerPath, { configurable: true, writable: true, value: previousPicker });
  else Reflect.deleteProperty(nativeRequire.cache, pickerPath);
}

// Installed before DateField first loads the picker (it keeps the module it loaded).
installPicker();
const { DateField, isoCalendarDay } = await import('./DateField');
afterAll(removePicker);

let view: Awaited<ReturnType<typeof render>> | null = null;
const changes: string[] = [];
async function renderField(props: { value?: string; editable?: boolean; minimumDate?: string; maximumDate?: string; error?: string } = {}) {
  function Holder(): ReactNode {
    const [value, setValue] = useState(props.value ?? '');
    return h(DateField, {
      label: 'Due date', title: 'Due date', value, editable: props.editable, minimumDate: props.minimumDate, maximumDate: props.maximumDate, error: props.error,
      onChange: (next: string) => { changes.push(next); setValue(next); },
      fallback: h('input', { 'aria-label': 'Due date (YYYY-MM-DD)' }),
    });
  }
  view = await render(h(Holder));
  return view.container;
}

beforeEach(() => { app.language = 'en'; changes.length = 0; picker.last = null; });
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); });

describe('DateField', () => {
  describe.each<'ios' | 'android'>(['ios', 'android'])('on %s', (os) => {
    beforeEach(() => setPlatform(os));

    it('opens the system date picker and stores the chosen day as an ISO date', async () => {
      const container = await renderField();
      expect(exposedNames(container)).not.toContain('Due date (YYYY-MM-DD)');
      expect(container.textContent).toContain('Choose a date');
      await press(getExposed(container, 'Due date: not selected'));
      expect(picker.last).toMatchObject({ mode: 'date', display: os === 'ios' ? 'inline' : 'default' });
      await press(getExposed(container, 'Native pick'));
      expect(changes).toEqual(['2026-06-01']);
      expect(getExposed(container, 'Due date: Jun 1, 2026')).toBeTruthy();
      expect(exposedNames(container)).not.toContain('Native pick');
      await press(getExposed(container, 'Clear date, Due date'));
      expect(changes).toEqual(['2026-06-01', '']);
      expect(container.textContent).toContain('Choose a date');
    });

    it('changes nothing when the picker is dismissed, and starts at the current value inside its limits', async () => {
      const container = await renderField({ value: '2026-03-15', minimumDate: '2026-01-01', maximumDate: '2026-12-31' });
      await press(getExposed(container, 'Due date: Mar 15, 2026'));
      expect(picker.last?.value.getFullYear()).toBe(2026);
      expect([picker.last?.value.getMonth(), picker.last?.value.getDate()]).toEqual([2, 15]);
      expect([picker.last?.minimumDate?.getMonth(), picker.last?.maximumDate?.getMonth()]).toEqual([0, 11]);
      await press(getExposed(container, 'Native dismiss'));
      expect(changes).toEqual([]);
      expect(exposedNames(container)).toContain('Due date: Mar 15, 2026');
    });
  });

  // A date opened on January 1, 2000, its earliest day.
  it.each([
    ['today inside the range', { minimumDate: '2000-01-01', maximumDate: '2099-12-31' }, null],
    ['the first day of a range still to come', { minimumDate: '2099-01-01' }, '2099-01-01'],
    ['the last day of a range already over', { minimumDate: '2000-01-01', maximumDate: '2001-06-30' }, '2001-06-30'],
  ])('opens an empty field on %s', async (_name, limits, day) => {
    const container = await renderField({ value: '', ...limits });
    await press(getExposed(container, /not selected/));
    expect(isoCalendarDay(picker.last!.value)).toBe(day ?? isoCalendarDay(new Date()));
  });

  // Lab iPhone 15 Plus, December 31, 2026: an issue dated tomorrow could not be set to today, the day
  // its calendar marked, because the iPhone's calendar reports only a change.
  describe.each<[Language, string, string]>([
    ['en', 'Use Thursday, January 1, 2026', 'Use '],
    ['es', 'Usar el jueves, 1 de enero de 2026', 'Usar '],
  ])('the day the calendar marks, in %s', (language, use, begins) => {
    beforeEach(() => { app.language = language; });
    const offered = (container: HTMLElement) => exposedNames(container).filter((name) => name.startsWith(begins));
    const open = async (container: HTMLElement) => { await press(getExposed(container, /^Due date: /)); };

    it.each([['later than the last day', '2026-01-02', { maximumDate: '2026-01-01' }], ['earlier than the first day', '2025-12-31', { minimumDate: '2026-01-01' }]])('takes it when the field holds a day %s', async (_name, value, limits) => {
      const container = await renderField({ value, ...limits });
      await open(container);
      expect(offered(container)).toEqual([use]);
      await press(getExposed(container, use));
      expect(changes).toEqual(['2026-01-01']);
      // The calendar closed, and the next opening has nothing left to offer.
      expect(exposedNames(container)).not.toContain('Native pick');
      await open(container);
      expect(offered(container)).toEqual([]);
    });

    it('takes it when the field is empty, and chooses nothing by opening and closing', async () => {
      const container = await renderField({ maximumDate: '2026-01-01' });
      await open(container);
      await open(container);
      expect(changes).toEqual([]);
      await open(container);
      await press(getExposed(container, use));
      expect(changes).toEqual(['2026-01-01']);
    });

    it('leaves it to Android, whose calendar has its own OK', async () => {
      setPlatform('android');
      const container = await renderField({ value: '2026-01-02', maximumDate: '2026-01-01' });
      await open(container);
      expect(offered(container)).toEqual([]);
    });
  });

  it('reads a locked date without opening anything', async () => {
    const container = await renderField({ value: '2026-03-15', editable: false });
    const locked = getExposed(container, 'Due date: Mar 15, 2026');
    await press(locked);
    expect(picker.last).toBeNull();
    expect(exposedNames(container)).not.toContain('Clear date, Due date');
  });

  it('shows the screen\'s problem with the value', async () => {
    const container = await renderField({ value: '2026-03-15', error: 'Use a date on or after today.' });
    expect(container.textContent).toContain('Use a date on or after today.');
  });

  it.each<[Language, string, string]>([
    ['en', 'Choose a date', 'Clear date'],
    ['es', 'Elegir una fecha', 'Borrar fecha'],
  ])('speaks %s', async (language, choose, clear) => {
    app.language = language;
    const t = nativeUiText(language);
    const container = await renderField();
    expect(container.textContent).toContain(choose);
    await press(getExposed(container, `Due date: ${t('not selected')}`));
    await press(getExposed(container, 'Native pick'));
    expect(exposedNames(container)).toContain(`${clear}, Due date`);
  });
});
