// @vitest-environment jsdom
// UX-UNIONGROUND-PHONE-ANSWER-BELOW-FIXED-BUTTONS-PEOPLE-AND-NOTICES-20261225
// (#16055): what a sheet's fixed button answers must be on the screen. The
// places are given by hand; a phone proves the picture.
import { act, createElement as h, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';

type Measured = (x: number, y: number, width: number, height: number) => void;
// A body from 200 to 600 on the screen; the answer's place is in its content.
const page = vi.hoisted(() => ({ top: 200, height: 400, offset: 0, answerTop: 0, answerHeight: 60, moved: [] as number[] }));

vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  return {
    ...standIn,
    View: ({ ref, ...props }: { ref?: Ref<unknown>; children?: ReactNode; collapsable?: boolean }) => {
      useImperativeHandle(ref, () => ({ measureInWindow: (tell: Measured) => tell(0, page.top + page.answerTop - page.offset, 350, page.answerHeight) }));
      return h(standIn.View, props);
    },
    ScrollView: ({ ref, onScroll, ...props }: { ref?: Ref<unknown>; onScroll?: (event: unknown) => void; children?: ReactNode }) => {
      useImperativeHandle(ref, () => ({
        getNativeScrollRef: () => ({ measureInWindow: (tell: Measured) => tell(0, page.top, 390, page.height) }),
        scrollTo: ({ y }: { y: number }) => { page.moved.push(y); page.offset = y; onScroll?.({ nativeEvent: { contentOffset: { x: 0, y } } }); },
      }));
      return h(standIn.View, props);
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
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./ui', () => ({ Button: ({ label, onPress }: { label: string; onPress: () => void }) => h('div', { role: 'button', 'aria-label': label, onClick: onPress }) }));

const { render, setPlatform, TextInput } = await import('../testing/reactNativeStandIn');
const { BottomSheet } = await import('./BottomSheet');
const { SheetAnswer } = await import('./SheetAnswer');
const { OUTCOME_LAYOUT_MS, useOutcomeInView } = await import('./useOutcomeInView');
const { RevealContext } = await import('./keyboardRevealContext');

let unmount: (() => Promise<void>) | null = null;
beforeEach(() => { page.offset = 0; page.moved = []; page.answerHeight = 60; });
afterEach(async () => { await unmount?.(); unmount = null; });

const sheet = (press: number) => h(BottomSheet, {
  open: true, title: 'Update', onClose: () => undefined, footer: 'Save update',
  children: press ? h(SheetAnswer, { answer: press, children: 'Practice only.' }) : 'Form',
});
const laidOut = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, OUTCOME_LAYOUT_MS + 20)); });

describe.each<'ios' | 'android'>(['ios', 'android'])('the answer of a sheet on %s', (platform) => {
  beforeEach(() => { setPlatform(platform); });
  const pressed = async () => {
    const view = await render(sheet(0));
    unmount = view.unmount;
    return async (press: number) => { await view.rerender(sheet(press)); await laidOut(); return page.moved; };
  };

  it('comes above the fixed buttons, and again when the same answer comes again', async () => {
    page.answerTop = 500;
    const press = await pressed();
    expect(await press(1)).toEqual([160]);
    // The person scrolled back up and pressed once more.
    page.offset = 0;
    expect(await press(2)).toHaveLength(2);
  });

  it('comes back down from above the body, and leaves the form where it is when it already shows', async () => {
    page.answerTop = 100;
    const press = await pressed();
    expect(await press(1)).toEqual([]);
    await act(async () => { page.offset = 300; });
    expect(await press(2)).toHaveLength(1);
  });

  it('shows the beginning of an answer taller than the body', async () => {
    page.answerTop = 500;
    page.answerHeight = 900;
    expect(await (await pressed())(1)).toEqual([500]);
  });
});

// #16457: a form that is busy and also names its press. The field in focus
// when the request ends is not the one it was pressed from.
describe('the answer of a form that names its press and is busy', () => {
  let inField = 'message';
  const bringIntoView = vi.fn<() => void>();
  function Form({ press, busy }: { press: number; busy: boolean }) {
    useOutcomeInView(press && !busy ? `answer ${press}` : null, busy, press);
    return h('div', null, 'Form');
  }
  const form = (press: number, busy: boolean) => h(RevealContext.Provider, { value: { reveal: () => undefined, release: () => undefined, bringIntoView } }, h(Form, { press, busy }));
  beforeEach(() => { bringIntoView.mockClear(); inField = 'message'; Object.assign(TextInput, { State: { currentlyFocusedInput: () => inField } }); });
  afterEach(() => { Reflect.deleteProperty(TextInput, 'State'); });

  it.each<[string, number]>([['message', 1], ['title', 0]])('with %s in focus at its end moves the page %i times', async (field, times) => {
    const view = await render(form(0, false));
    unmount = view.unmount;
    await view.rerender(form(1, true));
    inField = field;
    await view.rerender(form(1, false));
    await laidOut();
    expect(bringIntoView).toHaveBeenCalledTimes(times);
  });
});
