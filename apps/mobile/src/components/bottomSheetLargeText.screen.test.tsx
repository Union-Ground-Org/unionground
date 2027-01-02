// @vitest-environment jsdom
// A11Y-UNIONGROUND-PHONE-SHEETS-FIXED-BUTTONS-LEAVE-NO-ROOM-AT-LARGE-TEXT-20261224
// (#15926): the shared sheet's buttons at large text and the field that is
// typed in, run on the React Native stand-in with the body's and the field's
// place given by hand.
import { act, createElement as h, isValidElement, useImperativeHandle, type ComponentProps, type ReactNode, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';

type Measured = (x: number, y: number, width: number, height: number) => void;
// The sheet's body and one field in it, as the phone lays them out in the
// window: the body's top and height, and the field's place in the content.
const page = vi.hoisted(() => ({
  top: 300, height: 400, offset: 0, fieldTop: 0, fieldHeight: 60, moved: [] as number[], ends: 0,
  heard: new Map<string, Set<(event: object) => void>>(),
  scrolled: (_offset: number) => {},
  footerLaidOut: null as null | ((event: object) => void), footerTouched: null as null | (() => void),
  hand: {} as { onTouchStart?: (event: object) => void; onTouchEnd?: (event: object) => void; onTouchCancel?: (event: object) => void; onScrollBeginDrag?: (event: object) => void },
  // React Native's ScrollView takes a touch over when the body scrolls under it, and the press is cancelled.
  touching: false, taken: false,
  input: null as null | { style?: unknown; scrollEnabled?: boolean; onPressIn?: (event: object) => void; onPress?: (event: object) => void; onLayout?: (event: object) => void; onChange?: (event: object) => void },
}));

vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  return {
    ...standIn,
    View: (props: { children?: ReactNode; onLayout?: (event: object) => void; onTouchEnd?: () => void }) => {
      if (props.onLayout && isValidElement(props.children) && props.children.type === 'i') { page.footerLaidOut = props.onLayout; page.footerTouched = props.onTouchEnd ?? null; }
      return h(standIn.View, props);
    },
    ScrollView: ({ ref, onScroll, onTouchStart, onTouchEnd, onTouchCancel, onScrollBeginDrag, ...props }: typeof page.hand & { ref?: Ref<unknown>; onScroll?: (event: unknown) => void; children?: ReactNode }) => {
      page.hand = { onTouchStart, onTouchEnd, onTouchCancel, onScrollBeginDrag };
      const scrollTo = (offset: number) => { page.offset = offset; if (page.touching) page.taken = true; onScroll?.({ nativeEvent: { contentOffset: { x: 0, y: offset } } }); };
      page.scrolled = scrollTo;
      useImperativeHandle(ref, () => ({
        getNativeScrollRef: () => ({ measureInWindow: (tell: Measured) => tell(0, page.top, 390, page.height) }),
        scrollToEnd: () => { page.ends += 1; },
        scrollTo: ({ y }: { y: number }) => { page.moved.push(y); scrollTo(y); },
      }));
      return h('div', { 'data-sheet-body': true }, h(standIn.View, props));
    },
    TextInput: ({ ref, ...props }: { ref?: Ref<unknown>; style?: unknown }) => {
      page.input = props;
      useImperativeHandle(ref, () => ({ measureInWindow: (tell: Measured) => tell(0, page.top + page.fieldTop - page.offset, 390, page.fieldHeight) }));
      return h(standIn.TextInput, props as Parameters<typeof standIn.TextInput>[0]);
    },
    Keyboard: {
      ...standIn.Keyboard,
      addListener: (event: string, heard: (event: object) => void) => {
        const all = page.heard.get(event) ?? new Set();
        page.heard.set(event, all.add(heard));
        return { remove: () => { all.delete(heard); } };
      },
    },
  };
});
vi.mock('react-native-gesture-handler', async () => {
  const { View } = await import('../testing/reactNativeStandIn');
  const pan = { runOnJS: () => pan, activeOffsetY: () => pan, failOffsetX: () => pan, onUpdate: () => pan, onEnd: () => pan };
  return { Gesture: { Pan: () => pan }, GestureDetector: ({ children }: { children?: ReactNode }) => children, GestureHandlerRootView: View };
});
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ t: (text: string) => text }) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/windowInsets', () => ({ useWindowBottomInset: () => 34 }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./ui', () => ({ Button: ({ label, onPress }: { label: string; onPress: () => void }) => h('div', { role: 'button', 'aria-label': label, onClick: onPress }) }));

const { render, getExposed, setPlatform } = await import('../testing/reactNativeStandIn');
const { BottomSheet } = await import('./BottomSheet');
const { sheetFieldOffset, SHEET_FIELD_MARGIN } = await import('./SheetFieldReveal');
const { TextInput } = await import('./Text');

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => { await unmount?.(); unmount = null; });

async function frame() {
  await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
}

// #15926: at the largest text three fixed buttons left about 30 points for
// the form. The rule is the sheet's own; no sheet carries a copy.
describe('the buttons of a sheet at large text', () => {
  const words = 'The words of the form';
  it.each([[1, false], [1.29, false], [1.3, true], [3.571, true]])('at a text size of %s: at the end of the scrolling body: %s', async (fontScale, inBody) => {
    const standIn = await import('../testing/reactNativeStandIn');
    const spy = vi.spyOn(standIn.Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });
    try {
      const view = await render(h(BottomSheet, { open: true, title: 'New task', onClose: () => undefined, testID: 'sheet',
        footer: h('button', { type: 'button' }, 'Create task'), children: h('span', null, words) }));
      unmount = view.unmount;
      const body = view.container.querySelector('[data-sheet-body]')!;
      // From 1.5 the title scrolls with the form too (#16180).
      expect(body.textContent).toBe(`${fontScale >= 1.5 ? 'New task' : ''}${words}${inBody ? 'Create task' : ''}`);
      // Once, and after the form in either place: the order a screen reader takes.
      const all = view.container.querySelector('[data-testid="sheet"]')!.textContent!;
      expect(all.split('Create task')).toHaveLength(2);
      expect(all.indexOf('Create task')).toBeGreaterThan(all.indexOf(words));
    } finally { spy.mockRestore(); }
  });
});

describe('the reason under a button at the end of the form', () => {
  it('is brought into view after a touch, and a button that only fits its words leaves the form where it is', async () => {
    const standIn = await import('../testing/reactNativeStandIn');
    const spy = vi.spyOn(standIn.Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 3.571 });
    try {
      page.ends = 0;
      const step = (page: string) => h(BottomSheet, { open: true, title: 'New task', onClose: () => undefined, page, footer: h('i', null, 'Create task'), children: 'Form' });
      const view = await render(step('form'));
      unmount = view.unmount;
      const laidOut = async (height: number) => {
        await act(async () => { page.footerLaidOut?.({ nativeEvent: { layout: { x: 0, y: 0, width: 350, height } } }); await frame(); });
        return page.ends;
      };
      expect(await laidOut(80)).toBe(0);
      expect(await laidOut(160)).toBe(0);
      page.footerTouched?.();
      expect(await laidOut(160)).toBe(0);
      expect(await laidOut(400)).toBe(1);
      expect(await laidOut(160)).toBe(1);
      // Back to another step, whose button is taller: that step starts at its top.
      page.footerTouched?.();
      await view.rerender(step('person'));
      expect(await laidOut(240)).toBe(1);
    } finally { spy.mockRestore(); }
  });
});

const sheet = (children: ReactNode) => h(BottomSheet, { open: true, title: 'Display', onClose: () => undefined, testID: 'sheet', children });

describe('the field that is typed in, above the keyboard', () => {
  const heard = async (event: string) => { await act(async () => { for (const work of page.heard.get(event) ?? []) work({ endCoordinates: { screenX: 0, screenY: 508, width: 390, height: 336 } }); }); };
  const open = async () => {
    const view = await render(sheet(h(TextInput, { accessibilityLabel: 'Message', multiline: true })));
    unmount = view.unmount;
    return getExposed(view.container, 'Message');
  };
  beforeEach(() => { Object.assign(page, { top: 300, height: 400, offset: 0, fieldTop: 250, fieldHeight: 60, moved: [] }); });
  afterEach(() => { setPlatform('ios'); });

  it('moves the body on the iPhone once the keyboard stands, just far enough, and not again', async () => {
    const field = await open();
    await heard('keyboardDidShow');
    await act(async () => { field.focus(); });
    expect(page.moved).toEqual([]);
    page.top = 100;
    page.height = 200;
    await heard('keyboardDidShow');
    expect(page.moved).toEqual([250 + 60 + SHEET_FIELD_MARGIN - 200]);
    await heard('keyboardDidShow');
    expect(page.moved).toHaveLength(1);
    // The suggestion bar takes a little more of the body.
    page.height = 160;
    await heard('keyboardDidChangeFrame');
    expect(page.offset).toBe(250 + 60 + SHEET_FIELD_MARGIN - 160);
    await act(async () => { field.blur(); });
    page.scrolled(0);
    await heard('keyboardDidShow');
    expect(page.moved).toHaveLength(2);
  });

  it('never scrolls inside itself on the iPhone at large text, so that a drag over it moves the form', async () => {
    const standIn = await import('../testing/reactNativeStandIn');
    const spy = vi.spyOn(standIn.Dimensions, 'get');
    const drawn = async (fontScale: number, props: Partial<ComponentProps<typeof TextInput>>) => {
      spy.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });
      const view = await render(sheet(h(TextInput, { accessibilityLabel: 'Message', value: 'A long text', multiline: true, ...props })));
      const own: { inside: boolean; below?: number } = { inside: page.input?.scrollEnabled ?? true, below: ([page.input?.style].flat(4).filter(Boolean) as { paddingBottom?: number }[]).findLast((one) => one.paddingBottom !== undefined)?.paddingBottom };
      await view.unmount();
      return own;
    };
    try {
      const style = { fontSize: 16, lineHeight: 24, paddingVertical: 10 };
      // One spare line, at the size the text is drawn in.
      expect(await drawn(2, { style })).toEqual({ inside: false, below: 58 });
      expect(await drawn(2, { style, maxFontSizeMultiplier: 1.5 })).toEqual({ inside: false, below: 46 });
      expect(await drawn(2, { style: { fontSize: 16 } })).toEqual({ inside: false, below: 48 });
      // Below that size, on one line, and at a set height nothing changes.
      const unchanged: [number, Partial<ComponentProps<typeof TextInput>>][] = [
        [1.29, { style }], [2, { style, multiline: false }], [2, { style: { ...style, maxHeight: 160 } }], [2, { style: { ...style, height: 90 } }]];
      for (const [scale, props] of unchanged) {
        expect(await drawn(scale, props)).toEqual({ inside: true, below: undefined });
      }
      setPlatform('android');
      expect(await drawn(2, { style })).toEqual({ inside: true, below: undefined });
    } finally { spy.mockRestore(); setPlatform('ios'); }
  });

  it('leaves it to Android, which does it by itself', async () => {
    setPlatform('android');
    const field = await open();
    page.height = 100;
    await act(async () => { field.focus(); });
    await heard('keyboardDidShow');
    expect(page.moved).toEqual([]);
  });

  it('shows a field that fits whole, and leaves one that is in view alone', () => {
    const body = { top: 100, bottom: 300 };
    expect(sheetFieldOffset({ top: 150, bottom: 250 }, body, 40, 1, 0)).toBeNull();
    expect(sheetFieldOffset({ top: 80, bottom: 140 }, body, 40, 1, 0)).toBe(40 - 20 - SHEET_FIELD_MARGIN);
    expect(sheetFieldOffset({ top: 95, bottom: 140 }, body, 5, 1, 0)).toBe(0);
    expect(sheetFieldOffset({ top: 280, bottom: 340 }, body, 40, 1, 20)).toBe(40 + 40 + SHEET_FIELD_MARGIN);
  });

  it('shows the tapped line of a field taller than the body, and follows each line it grows by', () => {
    const body = { top: 100, bottom: 300 };
    const tall = { top: 110, bottom: 510 };
    expect(sheetFieldOffset(tall, body, 0, 0, 0)).toBeNull();
    expect(sheetFieldOffset(tall, body, 0, 200, 0)).toBe(310 + 48 + SHEET_FIELD_MARGIN - 300);
    expect(sheetFieldOffset(tall, body, 0, 400, 0)).toBe(510 + SHEET_FIELD_MARGIN - 300);
    expect(sheetFieldOffset({ top: -300, bottom: 292 }, body, 400, 0, 0)).toBe(0);
    expect(sheetFieldOffset({ top: 110, bottom: 340 }, body, 0, 230, 40)).toBe(40);
    expect(sheetFieldOffset({ top: 60, bottom: 310 }, body, 50, 250, 40)).toBe(50 + 10 + SHEET_FIELD_MARGIN);
    expect(sheetFieldOffset({ top: 0, bottom: 280 }, body, 50, 280, 40)).toBeNull();
    // A tap under the last line means that line, not the spare one under it.
    expect(sheetFieldOffset(tall, body, 0, 390, 0, 80)).toBe(430 + 80 + SHEET_FIELD_MARGIN - 300);
    // A tapped line in view stays, wherever it stands in the text.
    for (const line of [60, 100, 140]) expect(sheetFieldOffset({ top: -400, bottom: 900 }, body, 500, 500 + line, 0)).toBeNull();
  });

  it('leaves a tall field that no tap placed the caret in where it is, unless it is out of view', () => {
    const body = { top: 100, bottom: 300 };
    expect(sheetFieldOffset({ top: 190, bottom: 900 }, body, 0, null, 0)).toBeNull();
    expect(sheetFieldOffset({ top: -400, bottom: 210 }, body, 500, null, 0)).toBeNull();
    expect(sheetFieldOffset({ top: 290, bottom: 900 }, body, 0, null, 0)).toBe(290 + 100 + SHEET_FIELD_MARGIN - 300);
    expect(sheetFieldOffset({ top: -500, bottom: 120 }, body, 700, null, 0)).toBe(700 + 20 - 100 - SHEET_FIELD_MARGIN);
  });

  it('keeps the tapped line in view when the keyboard comes, also the second time, and after lines were typed', async () => {
    Object.assign(page, { top: 100, height: 400, fieldTop: 50, fieldHeight: 1200, offset: 300 });
    const field = await open();
    page.scrolled(300);
    const tap = async (locationY: number) => { await act(async () => { page.input?.onPressIn?.({ nativeEvent: { locationY } }); field.focus(); page.input?.onPress?.({ nativeEvent: { locationY } }); }); };
    // 310 in the field stands 60 below the body's top, and the keyboard leaves it in view.
    for (let time = 0; time < 2; time += 1) {
      await tap(310);
      page.height = 200;
      await heard('keyboardDidShow');
      expect(page.moved).toEqual([]);
      await act(async () => { field.blur(); });
      page.height = 400;
    }
    await tap(600);
    page.height = 200;
    await heard('keyboardDidShow');
    // 600 in the field stands 350 below the body's top; it comes up into view with room below it.
    expect(page.offset).toBe(300 + 350 + 48 + SHEET_FIELD_MARGIN - 200);
    const placed = page.offset;
    // Two lines typed there: the body follows them, and a new keyboard height does not go back.
    page.fieldHeight = 1248;
    await heard('keyboardDidChangeFrame');
    expect(page.offset).toBe(placed + 48);
    await heard('keyboardDidChangeFrame');
    expect(page.offset).toBe(placed + 48);
    // A field that asks again without having grown moves nothing.
    page.scrolled(0);
    await act(async () => { page.input?.onLayout?.({ nativeEvent: {} }); });
    expect(page.offset).toBe(0);
    // Nor does a focus that no tap gave, also after a drag that began on the field.
    page.scrolled(300);
    await act(async () => { field.blur(); page.input?.onPressIn?.({ nativeEvent: { locationY: 900 } }); });
    const before = page.moved.length;
    const later = Date.now() + 5_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    try {
      await act(async () => { field.focus(); });
      await heard('keyboardDidShow');
      expect(page.moved).toHaveLength(before);
    } finally { clock.mockRestore(); }
  });

  // #17026 on an iPhone 16e at the largest text: the person scrolled from the
  // field to Log contact, and the phone reported its keyboard again at the tap.
  describe('with the button below the field, which is out of view', () => {
    const finger = (touches: number) => ({ nativeEvent: { touches: Array.from({ length: touches }, () => ({})) } });
    const down = () => act(async () => { page.touching = true; page.taken = false; page.hand.onTouchStart?.(finger(1)); });
    /** Whether the button under the finger got its press. */
    const up = async () => { const pressed = !page.taken; await act(async () => { page.touching = false; page.hand.onTouchEnd?.(finger(0)); }); return pressed; };
    const drag = async (offset: number) => {
      await down();
      await act(async () => { page.hand.onScrollBeginDrag?.({}); page.touching = false; page.hand.onTouchCancel?.(finger(0)); page.scrolled(offset); });
    };
    const typing = async (place = { fieldTop: 1000, fieldHeight: 254 }) => {
      Object.assign(page, { top: 177, height: 323, offset: 950, touching: false, ...place });
      const field = await open();
      page.scrolled(950);
      await act(async () => { field.focus(); });
      await heard('keyboardDidShow');
      expect(page.moved).toEqual([]);
      return field;
    };

    it.each(['keyboardDidShow', 'keyboardDidChangeFrame'])('the first tap counts when the phone says %s at that touch, and the page stays', async (event) => {
      await typing();
      await drag(1090);
      await down();
      await heard(event);
      expect(await up()).toBe(true);
      expect(page.moved).toEqual([]);
      await heard(event);
      expect(page.offset).toBe(1090);
    });

    it('a taller keyboard that covers the field after a small drag moves nothing, and the first letter typed brings the field back', async () => {
      await typing({ fieldTop: 1150, fieldHeight: 60 });
      await drag(960);
      // The emoji keyboard: the body now ends above the field's last line.
      page.height = 200;
      await heard('keyboardDidChangeFrame');
      expect(page.moved).toEqual([]);
      await act(async () => { page.input?.onChange?.({ nativeEvent: { text: 'x' } }); });
      expect(page.offset).toBe(1150 + 60 + SHEET_FIELD_MARGIN - 200);
      await act(async () => { page.input?.onChange?.({ nativeEvent: { text: 'xy' } }); });
      expect(page.moved).toHaveLength(1);
    });

    it('a touch without a drag before it counts too, and the field comes back once the finger is gone', async () => {
      await typing();
      page.scrolled(1090);
      await down();
      await heard('keyboardDidChangeFrame');
      expect(await up()).toBe(true);
      expect(page.moved).toEqual([1000 - SHEET_FIELD_MARGIN]);
    });

    it('waits for the last of two fingers, and forgets the wait when the touch became a drag', async () => {
      await typing();
      page.scrolled(1090);
      await down();
      await heard('keyboardDidChangeFrame');
      await act(async () => { page.hand.onTouchEnd?.(finger(1)); });
      expect(page.moved).toEqual([]);
      await drag(1100);
      expect(page.moved).toEqual([]);
    });

    it.each<[string, (field: { focus: () => void; blur: () => void }) => void]>([
      ['types on', () => { page.input?.onChange?.({ nativeEvent: { text: 'Green test note' } }); }],
      ['taps the field', () => { page.input?.onPressIn?.({ nativeEvent: { locationY: 40 } }); page.input?.onPress?.({ nativeEvent: { locationY: 40 } }); }],
      ['comes back to it from elsewhere', (field) => { field.blur(); field.focus(); }],
      ['writes a new line', () => { page.fieldHeight += 50; page.input?.onLayout?.({ nativeEvent: {} }); }],
    ])('the field is followed again once the person %s', async (_what, back) => {
      const field = await typing();
      await drag(1090);
      await act(async () => { back(field); });
      await heard('keyboardDidChangeFrame');
      expect(page.moved.length).toBeGreaterThan(0);
      expect(page.offset).toBeLessThan(1090);
    });
  });
});
