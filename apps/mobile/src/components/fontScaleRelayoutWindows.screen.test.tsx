// @vitest-environment jsdom
// #16082: on an iPhone a text size change took an open window away and asked for
// it again in the same moment. The phone refused it, and no window came up on
// any page until a restart.
import { act, createElement as h, useEffect, useRef, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dimensions, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { WINDOWS_SETTLE_MS } from '../lib/openWindows';

const windows = vi.hoisted(() => ({ asked: 0, taken: 0 }));
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  function Modal({ visible = true, children }: { visible?: boolean; children?: ReactNode }) {
    const shown = useRef(visible);
    shown.current = visible;
    useEffect(() => { if (visible) windows.asked += 1; }, [visible]);
    // Taken out of the page while it is up, as the relayout did.
    useEffect(() => () => { if (shown.current) windows.taken += 1; }, []);
    return visible ? h('div', { role: 'dialog' }, children) : null;
  }
  return { ...standIn, Modal };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
import { Pressable, TextInput } from '../testing/reactNativeStandIn';
import { Modal } from './AdaptiveModal';
import { FontScaleRelayout } from './FontScaleRelayout';

let screen: Rendered | null = null;
const mounts = { page: 0, window: 0 };
function PageText() { useEffect(() => { mounts.page += 1; }, []); return h('span', null, 'page'); }
function WindowText() { useEffect(() => { mounts.window += 1; }, []); return h('span', null, 'window'); }
function Page() {
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState('');
  const [second, setSecond] = useState(false);
  return h(FontScaleRelayout, null, h(PageText), h(Pressable, { accessibilityLabel: 'Open', onPress: () => setOpen(true) }),
    h(Modal, { visible: open }, h(WindowText), h(TextInput, { accessibilityLabel: 'Note', value: words, onChangeText: setWords }), h(Pressable, { accessibilityLabel: 'Close', onPress: () => setOpen(false) }),
      h(Pressable, { accessibilityLabel: 'Open the second', onPress: () => setSecond(true) }),
      h(Modal, { visible: second }, h(Pressable, { accessibilityLabel: 'Close the second', onPress: () => setSecond(false) }))));
}
const size = vi.spyOn(Dimensions, 'get');
async function textSize(fontScale: number) { size.mockReturnValue({ width: 402, height: 874, scale: 3, fontScale }); await screen!.rerender(h(Page)); }
const pass = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const dialog = () => screen!.container.querySelector('[role="dialog"]');

beforeEach(async () => {
  vi.useFakeTimers();
  windows.asked = 0; windows.taken = 0; mounts.page = 0; mounts.window = 0;
  size.mockReturnValue({ width: 402, height: 874, scale: 3, fontScale: 1 });
  screen = await render(h(Page));
});
afterEach(async () => { await screen?.unmount(); screen = null; await vi.advanceTimersByTimeAsync(WINDOWS_SETTLE_MS); vi.useRealTimers(); setPlatform('ios'); });

describe('a text size change with a window open (#16082)', () => {
  it('leaves the window and its words alone on an iPhone, and mounts the page again once it has closed', async () => {
    await press(getExposed(screen!.container, 'Open'));
    await type(getExposed(screen!.container, 'Note'), 'Bring the sheets');
    for (const fontScale of [3.571, 1, 2.143]) await textSize(fontScale);
    await pass(5_000);
    expect(windows).toEqual({ asked: 1, taken: 0 });
    expect((getExposed(screen!.container, 'Note') as HTMLInputElement).value).toBe('Bring the sheets');
    // Its content is laid out for each size, inside the window that stays.
    expect(mounts).toEqual({ page: 1, window: 4 });
    await press(getExposed(screen!.container, 'Close'));
    await pass(WINDOWS_SETTLE_MS - 1);
    expect(mounts.page).toBe(1);
    await pass(1);
    expect(mounts.page).toBe(2);
    await press(getExposed(screen!.container, 'Open'));
    expect(dialog()).not.toBeNull();
    expect(windows).toEqual({ asked: 2, taken: 0 });
  });

  it('does not mount the page again between two windows that follow one another', async () => {
    await press(getExposed(screen!.container, 'Open'));
    await textSize(3.571);
    await press(getExposed(screen!.container, 'Close'));
    await pass(600);
    await press(getExposed(screen!.container, 'Open'));
    await pass(5_000);
    expect(mounts.page).toBe(1);
    expect(windows).toEqual({ asked: 2, taken: 0 });
  });

  it('leaves a window alone while another one is open over it, and lays it out once that has closed', async () => {
    await press(getExposed(screen!.container, 'Open'));
    await press(getExposed(screen!.container, 'Open the second'));
    await textSize(3.571);
    await pass(5_000);
    expect(windows).toEqual({ asked: 2, taken: 0 });
    expect(mounts).toEqual({ page: 1, window: 1 });
    await press(getExposed(screen!.container, 'Close the second'));
    await pass(WINDOWS_SETTLE_MS);
    expect(windows).toEqual({ asked: 2, taken: 0 });
    expect(mounts).toEqual({ page: 1, window: 2 });
  });

  it('mounts the page again at once with no window open on iOS', async () => {
    await textSize(2);
    expect(mounts.page).toBe(2);
  });

  it('keeps the Android window and its focused input mounted as text grows and shrinks', async () => {
    setPlatform('android');
    await textSize(1);
    await press(getExposed(screen!.container, 'Open'));
    const input = getExposed(screen!.container, 'Note') as HTMLInputElement;
    input.focus();
    await type(input, 'Nota sin enviar');
    input.setSelectionRange(5, 8);
    for (const scale of [2, 1]) {
      await textSize(scale);
      expect(windows).toEqual({ asked: 1, taken: 0 });
      expect(getExposed(screen!.container, 'Note')).toBe(input);
      expect([document.activeElement === input, input.value, input.selectionStart, input.selectionEnd])
        .toEqual([true, 'Nota sin enviar', 5, 8]);
    }
  });
});
