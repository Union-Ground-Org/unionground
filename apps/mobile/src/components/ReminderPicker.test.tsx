// @vitest-environment jsdom
import { act, createElement as h, useImperativeHandle, useLayoutEffect, type ComponentProps, type ReactNode, type Ref } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, Dimensions, accessibilityEscape, exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

const scrolled = vi.hoisted(() => ({ to: vi.fn<(place: { y: number }) => void>(), toEnd: vi.fn<() => void>() }));
vi.mock('../lib/useSessionViewerTimeZone', async () => {
  const { heldClock } = await import('../testing/heldClock');
  return { useSessionViewerTimeZone: () => heldClock };
});
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  function ScrollView({ children, ref }: { children?: ReactNode; ref?: Ref<object> }) {
    useImperativeHandle(ref, () => ({ scrollTo: scrolled.to, scrollToEnd: scrolled.toEnd }));
    return h('div', { 'data-scroll': '' }, children);
  }
  // Every block that asks where it stands is told 640.
  type Laid = ComponentProps<typeof standIn.View> & { onLayout?: (event: object) => void };
  function View(props: Laid) {
    const { onLayout } = props;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useLayoutEffect(() => { onLayout?.({ nativeEvent: { layout: { y: 640 } } }); }, []);
    return h(standIn.View, props);
  }
  return { ...standIn, ScrollView, View };
});
const language = vi.hoisted(() => ({ current: 'en' as 'en' | 'es' }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: language.current }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), error: vi.fn() } }));

import { ReminderPicker } from './ReminderPicker';
import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';

// A11Y-UG-NATIVE-IOS-SET-REMINDER-SHEET-HAS-NO-ACCESSIBLE-CONTROLS-20261111
// (#8227), executed on the shared stand-in (#8319): the "Remind me…" sheet
// was one accessible View, so VoiceOver and TalkBack reached none of its
// controls and could not leave it.
let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); language.current = 'en'; });

describe.each(['ios', 'android'] as const)('Remind me sheet on %s', (os) => {
  it('exposes the heading and every control by name, and Cancel and the escape gesture close it', async () => {
    setPlatform(os);
    const onClose = vi.fn();
    screen = await render(h(ReminderPicker, { visible: true, onClose, onConfirm: vi.fn() }));
    const names = exposedNames(screen.container);
    expect(names).toContain('Set reminder');
    expect(names.filter((name) => name === 'Set reminder')).toHaveLength(2);
    getExposed(screen.container, /^Reminder time, currently /);
    getExposed(screen.container, 'Reminder note');
    await press(getExposed(screen.container, 'Cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => accessibilityEscape());
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  // #16033: at the largest text the title and the buttons filled the window, so
  // the date could not be reached and no reminder could be saved.
  it.each([[os === 'ios' ? 3.571 : 2, true], [1.786, true], [1.353, false], [1, false]])('at text size %s everything scrolls: %s', async (fontScale, all) => {
    setPlatform(os);
    language.current = 'es';
    const size = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 402, height: 874, scale: 3, fontScale });
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((run) => { run(0); return 0; });
    scrolled.to.mockClear(); scrolled.toEnd.mockClear();
    try {
      screen = await render(h(ReminderPicker, { visible: true, onClose: vi.fn(), onConfirm: vi.fn(), retained: { ...retainedAt(new Date('2027-11-19T15:00:42Z')), discardLabel: 'Descartar recordatorio' } }));
      const scrolls = (element: Element) => element.closest('[data-scroll]') !== null;
      const buttons = [...screen.container.querySelectorAll('[role="button"]')];
      const named = (words: string) => buttons.find((button) => button.textContent === words)!;
      expect(scrolls(getExposed(screen.container, /^Hora del recordatorio, actualmente /))).toBe(true);
      const note = getExposed(screen.container, 'Nota del recordatorio');
      expect(scrolls(note)).toBe(true);
      expect(scrolls(screen.container.querySelector('[role="heading"]')!)).toBe(all);
      for (const words of ['Cancelar', 'Crear recordatorio', 'Descartar recordatorio']) expect(scrolls(named(words))).toBe(all);
      await act(async () => { note.focus(); });
      expect(scrolled.to).toHaveBeenCalledTimes(all ? 1 : 0);
      expect(scrolled.toEnd).toHaveBeenCalledTimes(all ? 0 : 1);
    } finally { size.mockRestore(); vi.restoreAllMocks(); }
  });

  // #16221: the reason stood below both buttons, out of sight.
  it.each([[os === 'ios' ? 3.571 : 2, true], [1, false]])('at text size %s the reason a reminder was not saved is brought into view: %s', async (fontScale, brought) => {
    setPlatform(os);
    const size = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 402, height: 874, scale: 3, fontScale });
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((run) => frames.push(run));
    const picker = (failed: string) => h(ReminderPicker, { visible: true, onClose: vi.fn(), onConfirm: vi.fn(), retained: { ...retainedAt(new Date('2027-11-19T15:00:42Z')), failed, locked: Boolean(failed), retryLabel: 'Try again' } });
    try {
      screen = await render(picker(''));
      frames.length = 0; scrolled.to.mockClear();
      await screen.rerender(picker('That did not save. Try again.'));
      frames.forEach((run) => run(0));
      expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe('That did not save. Try again.');
      expect(scrolled.to.mock.calls.map(([place]) => place.y)).toEqual(brought ? [640] : []);
    } finally { size.mockRestore(); vi.restoreAllMocks(); }
  });

  // #12334: the chosen time shows no seconds and always names its zone, on
  // screen and in its spoken name; its UTC offset when Intl cannot
  // name the zone.
  const retainedAt = (date: Date) => ({
    value: { open: true, date: date.getTime(), chosen: true, note: '', step: null },
    onChange: vi.fn(), pending: false, locked: false, failed: '', retryLabel: '', discardLabel: '', onDiscard: vi.fn(),
  });
  it.each<[string, boolean, string]>([
    ['Intl names the zone', true, 'ET'],
    ['Intl cannot name the zone', false, 'GMT-5'],
  ])('shows and speaks the chosen time without seconds and with its zone when %s', async (_label, named, zone) => {
    setPlatform(os);
    vi.stubEnv('TZ', 'America/New_York');
    const date = new Date('2026-11-19T15:00:42Z');
    const real = Intl.DateTimeFormat.prototype.formatToParts;
    const parts = named ? null : vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockImplementation(function unnamed(this: Intl.DateTimeFormat, at) {
      return real.call(this, at).filter((part) => part.type !== 'timeZoneName');
    });
    try {
      screen = await render(h(ReminderPicker, { visible: true, onClose: vi.fn(), onConfirm: vi.fn(), retained: retainedAt(date) }));
      const text = screen.container.textContent ?? '';
      expect(text).toMatch(/Nov 19, 2026, 10:00\sAM/);
      expect(text).not.toMatch(/10:00:42/);
      expect(text).toContain(zone);
      expect(text).not.toContain('Time unavailable');
      expect(getExposed(screen.container, /^Reminder time, currently /).getAttribute('aria-label')).toMatch(new RegExp(`^Reminder time, currently Nov 19, 2026, 10:00\\sAM, ${zone}$`));
    } finally {
      parts?.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  // Record 15653: on an iPhone es-US wrote "nov 19, 2026, 10:00 a.m.".
  it.each<['en' | 'es', RegExp]>([['en', /Nov 19, 2026, 10:00\sAM/], ['es', /19 nov 2026, 10:00\sa\.m\./]])('writes the chosen day as an iPhone reader expects in %s', async (lang, shown) => {
    setPlatform(os);
    language.current = lang;
    vi.stubEnv('TZ', 'America/New_York');
    writeSpanishDatesAsAnIphone();
    try {
      screen = await render(h(ReminderPicker, { visible: true, onClose: vi.fn(), onConfirm: vi.fn(), retained: retainedAt(new Date('2026-11-19T15:00:42Z')) }));
      expect(screen.container.textContent).toMatch(shown);
    } finally {
      vi.mocked(Intl.DateTimeFormat).mockRestore();
      vi.mocked(Date.prototype.toLocaleDateString).mockRestore();
      vi.mocked(Date.prototype.toLocaleString).mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it.each<['en' | 'es', string, string]>([
    ['en', 'Set reminder', 'Choose a date and time to set this reminder.'],
    ['es', 'Crear recordatorio', 'Elige una fecha y hora para crear este recordatorio.'],
  ])('shows and announces the reason beside the blocked action in %s', async (lang, label, reason) => {
    setPlatform(os);
    language.current = lang;
    const speak = vi.spyOn(AccessibilityInfo, os === 'ios' ? 'announceForAccessibilityWithOptions' : 'announceForAccessibility');
    const onConfirm = vi.fn();
    const selected = Date.now() + 3600000;
    const picker = (chosen: boolean) => h(ReminderPicker, {
      visible: true, onClose: vi.fn(), onConfirm,
      retained: {
        value: { open: true, date: selected, chosen, note: '', step: null },
        onChange: vi.fn(), pending: false, locked: false, failed: '', retryLabel: '', discardLabel: '', onDiscard: vi.fn(),
      },
    });
    try {
      screen = await render(picker(false));
      const submit = screen.container.querySelector(`[role="button"][aria-label="${label}"]`)!;
      expect(submit.getAttribute('aria-disabled')).toBe('true');
      expect(submit.parentElement?.previousElementSibling?.textContent).toBe(reason);
      await vi.waitFor(() => expect(speak).toHaveBeenCalledWith(...(os === 'ios' ? [reason, { queue: true }] : [reason])));
      await press(submit);
      expect(onConfirm).not.toHaveBeenCalled();

      await screen.rerender(picker(true));
      expect(screen.container.textContent).not.toContain(reason);
      expect(submit.getAttribute('aria-disabled')).toBeNull();
    } finally {
      speak.mockRestore();
    }
  });
});

it.each<['en' | 'es', string, string]>([
  ['en', 'Set reminder', 'Choose a date and time to set this reminder.'],
  ['es', 'Crear recordatorio', 'Elige una fecha y hora para crear este recordatorio.'],
])('explains in %s why a reminder cannot be set yet', async (lang, label, reason) => {
  language.current = lang;
  const onConfirm = vi.fn();
  screen = await render(h(ReminderPicker, { visible: true, onClose: vi.fn(), onConfirm }));
  const submit = [...screen.container.querySelectorAll('[role="button"]')]
    .find((control) => control.getAttribute('aria-label') === label)!;
  expect(submit.getAttribute('aria-disabled')).toBe('true');
  expect(submit.getAttribute('aria-description')).toBe(reason);
  await press(submit);
  expect(onConfirm).not.toHaveBeenCalled();
});

// UX-UG-LIMITS-NEVER-STATED-BEFORE-THEY-ARE-TRIPPED-20261122 (#9467,
// M1-15): the note box stops at 500 characters, so it counts near the limit
// and says when the limit is reached. It never claims text was cut: the
// field's maxLength drops any extra before the app sees it.
describe('Remind me note limit', () => {
  async function type(value: string) {
    const input = getExposed(screen!.container, language.current === 'en' ? 'Reminder note' : 'Nota del recordatorio') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  const cases: Array<['en' | 'es', string, string]> = [
    ['en', '400 of 500 characters', 'Limit reached: 500 characters.'],
    ['es', '400 de 500 caracteres', 'Llegó al límite de 500 caracteres.'],
  ];
  it.each(cases)('says nothing for a short note, counts from 400 and says the limit at exactly 500, in %s', async (lang, near, limit) => {
    language.current = lang;
    screen = await render(h(ReminderPicker, { visible: true, onClose: vi.fn(), onConfirm: vi.fn() }));
    await type('Call the committee member back');
    expect(screen.container.textContent).not.toMatch(/characters|caracteres/);
    await type('x'.repeat(399));
    expect(screen.container.textContent).not.toMatch(/characters|caracteres/);
    await type('x'.repeat(400));
    expect(screen.container.textContent).toContain(near);
    expect(screen.container.querySelector('[role="alert"]')).toBeNull();
    await type('x'.repeat(500));
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(limit);
    expect(screen.container.textContent).not.toMatch(/cut off|se cort/);
  });
});
