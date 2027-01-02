// @vitest-environment jsdom
// #14672, seen on an iPhone 15 Plus on December 31, 2026: at the largest text the month calendar was
// wider than its card. Saturday touched the edge, and in Spanish the next month's arrow crossed it.
// The widths are given by hand; a phone proves the picture.
import { createRequire } from 'node:module';
import { act, createElement as h } from 'react';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';

type Layout = { nativeEvent: { layout: { x: number; y: number; width: number; height: number } } };
type ViewProps = { testID?: string; style?: unknown; onLayout?: (event: Layout) => void; children?: ReactNode };
const phone = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', views: [] as unknown[], picker: null as unknown }));
vi.mock('react-native', async () => {
  const base = await import('../testing/reactNativeStandIn');
  return { ...base, View: (props: ViewProps) => { phone.views.push(props); return base.View(props); } };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ language: phone.language, locale: phone.language === 'es' ? 'es-US' : 'en-US', t: nativeUiText(phone.language) }) };
});
const { getExposed, press, render, setPlatform } = await import('../testing/reactNativeStandIn');

type PickerProps = { display: string; locale: string; onLayout?: (event: Layout) => void; onChange: (event: unknown) => void };
const nativeRequire = createRequire(import.meta.url);
const pickerPath = nativeRequire.resolve('@react-native-community/datetimepicker');
const previousPicker = nativeRequire.cache[pickerPath];
Object.defineProperty(nativeRequire.cache, pickerPath, { configurable: true, writable: true, value: { id: pickerPath, filename: pickerPath, loaded: true,
  exports: { default: (props: PickerProps) => { phone.picker = props; return h('button', { 'aria-label': 'calendar' }); } } } });
const { DateField } = await import('./DateField');
afterAll(() => {
  if (previousPicker) Object.defineProperty(nativeRequire.cache, pickerPath, { configurable: true, writable: true, value: previousPicker });
  else Reflect.deleteProperty(nativeRequire.cache, pickerPath);
});

let view: Awaited<ReturnType<typeof render>> | null = null;
beforeEach(() => { phone.views = []; phone.picker = null; });
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); });

const picker = () => phone.picker as PickerProps;
const size = (width: number, height: number): Layout => ({ nativeEvent: { layout: { x: 0, y: 0, width, height } } });
const views = () => phone.views as ViewProps[];
const frame = () => views().findLast(props => props.testID === 'date-field-calendar');
const drawn = () => {
  const inner = frame()?.children as { props: ViewProps } | undefined;
  return { frame: frame()?.style, inner: inner?.props.style };
};
async function open(language: 'en' | 'es') {
  phone.language = language;
  view = await render(h(DateField, { label: 'Day', value: '2026-12-26', onChange: () => undefined, clearable: false, fallback: null }));
  await press(getExposed(view.container, /^Day: /));
}
async function measured(room: number, width: number, height: number) {
  await act(async () => { frame()?.onLayout?.(size(room, 20)); picker().onLayout?.(size(width, height)); });
}

describe.each(['en', 'es'] as const)('the month calendar in %s', language => {
  it('is drawn whole inside its card on the iPhone when its own width is more than the card has', async () => {
    await open(language);
    await measured(365, 408, 520);
    const scale = 365 / 408;
    expect(drawn()).toEqual({ frame: { height: 520 * scale }, inner: { width: 408, transform: [{ scale }], transformOrigin: 'top left' } });
    // A wider page (the phone turned) gives it its own size back.
    await measured(700, 408, 520);
    expect(drawn()).toEqual({ frame: null, inner: null });
  });

  it('keeps its own size on the iPhone while it fits', async () => {
    await open(language);
    await measured(365, 330, 340);
    expect(frame()).toBeTruthy();
    expect(drawn()).toEqual({ frame: null, inner: null });
  });

  it('leaves Android its own calendar window', async () => {
    setPlatform('android');
    await open(language);
    expect(picker().display).toBe('default');
    expect(frame()).toBeUndefined();
    expect(picker().onLayout).toBeUndefined();
  });
});
