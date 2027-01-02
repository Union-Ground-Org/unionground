// @vitest-environment jsdom
// REQ-UNIONGROUND-PULSE-CHARTING-REMAINING-20261218 (#14614): where a sheet scrolls to show a part.
// The positions are given, not laid out; a phone proves the picture.
import { act, createElement as h, useEffect, useImperativeHandle, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import type { View } from 'react-native';
import { expect, it, vi } from 'vitest';
import { useSheetReveal } from './sheetReveal';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const box = (y: number, height: number) => ({ measureInWindow: (done: (x: number, top: number, width: number, tall: number) => void) => done(0, y, 300, height) });

// A sheet from 50 to 650 on the screen, the part `y` down it on screen and `inPage` down its page.
async function revealed(y: number, height: number, inPage: number) {
  const scrollTo = vi.fn(), page = {}, measureLayout = vi.fn((within: unknown, done: (x: number, top: number) => void) => { if (within === page) done(0, inPage); });
  const root = createRoot(document.createElement('div'));
  function Sheet() {
    const { scroll, content, reveal } = useSheetReveal(40, true), part = useRef<View>(null);
    useImperativeHandle<unknown, unknown>(scroll, () => ({ getNativeScrollRef: () => box(50, 600), scrollTo }));
    useImperativeHandle<unknown, unknown>(content, () => page);
    useImperativeHandle<unknown, unknown>(part, () => ({ ...box(y, height), measureLayout }));
    useEffect(() => { if (part.current) reveal(part.current); }, [reveal]);
    return null;
  }
  await act(async () => { root.render(h(Sheet)); });
  await act(async () => root.unmount());
  return scrollTo.mock.calls;
}

it('scrolls to a part that is above or below what shows, clear of the top', async () => {
  expect(await revealed(-900, 120, 2000)).toEqual([[{ y: 1960, animated: true }]]);
  expect(await revealed(600, 120, 2000)).toEqual([[{ y: 1960, animated: true }]]);
  expect(await revealed(-10, 60, 20)).toEqual([[{ y: 0, animated: true }]]);
});
it('leaves the page alone when the whole part shows', async () => {
  expect(await revealed(90, 560, 2000)).toEqual([]);
});
