// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { readingPanes, type Rect } from '../lib/readingSpace';
import { EdgeReserve } from '../lib/openedEdge';
import { ReadingRegions, useReadingFrame } from '../lib/readingRegions';
import { ReadingPanes } from './ReadingPanes';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const outer = { width: 466, height: 678, left: 0, right: 54, top: 0, bottom: 28, fontScale: 1 };
let viewport = { ...outer };
vi.mock('react-native', async () => ({
  ...await import('../testing/reactNativeStandIn'),
  useWindowDimensions: () => ({ width: viewport.width, height: viewport.height, fontScale: viewport.fontScale }),
}));
// The real hook reads the nearest provider; the window's insets stand in for the root one.
vi.mock('react-native-safe-area-context', async () => {
  const { createContext, useContext } = await import('react');
  const SafeAreaInsetsContext = createContext<{ top: number; bottom: number; left: number; right: number } | null>(null);
  return { SafeAreaInsetsContext, useSafeAreaInsets: () => useContext(SafeAreaInsetsContext) ?? {
    top: viewport.top, bottom: viewport.bottom, left: viewport.left, right: viewport.right,
  } };
});
let view: Rendered | null = null;
afterEach(async () => {
  await view?.unmount();
  view = null;
  setPlatform('ios');
  viewport = { ...outer };
});

function Editor() {
  const [text, setText] = useState('');
  return <div data-scroll=""><textarea value={text} onChange={e => setText(e.target.value)} /></div>;
}
const scene = (division: Rect | null = null) => (
  <ReadingRegions.Provider value={{ ...viewport, divisions: division ? [division] : [], occlusions: [] }}>
    <ReadingPanes list={<span>List</span>}><Editor /></ReadingPanes>
  </ReadingRegions.Provider>
);

it('publishes the tab host origin when a horizontal fold moves within one window', async () => {
  viewport = { ...outer, width: 951, height: 669, bottom: 24, right: 84 };
  function Host() {
    const frame = useReadingFrame();
    return frame ? `${frame.windowY}:${frame.height}` : null;
  }
  const folded = (y: number) => (
    <ReadingRegions.Provider value={{ ...viewport, divisions: [{ x: 0, y, width: 951, height: 19 }], occlusions: [] }}>
      <ReadingPanes list={null}><Host /></ReadingPanes>
    </ReadingRegions.Provider>
  );
  view = await render(folded(150));
  expect(view.container.textContent).toBe('169:500');
  await view.rerender(folded(120));
  expect(view.container.textContent).toBe('139:530');
});

it('collapses and restores the list on a fold without a window resize', async () => {
  setPlatform('ios');
  viewport = { ...outer, width: 951, height: 669 };
  view = await render(scene());
  const editor = view.container.querySelector('textarea');
  expect(view.container.textContent).toContain('List');
  await view.rerender(scene({ x: 0, y: 320, width: 951, height: 28 }));
  expect(view.container.textContent).not.toContain('List');
  await view.rerender(scene());
  expect(view.container.textContent).toContain('List');
  expect(view.container.querySelector('textarea')).toBe(editor);
});

it('does not replace a focused editor or lose its scroll, draft and selection through folds and Split View', async () => {
  setPlatform('ios');
  view = await render(scene());
  const input = view.container.querySelector('textarea')!;
  const scroll = input.parentElement!;
  input.focus();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Meet at noon');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  input.setSelectionRange(5,7);
  scroll.scrollTop = 120;
  for (const [width,height,wide] of [[951,669,true],[669,951,false],[951,669,true],[433,669,false],[466,678,false]] as const) {
    viewport = { ...outer, width, height };
    await view.rerender(scene());
    expect(Boolean(view.container.querySelector('[data-testid="reading-list"]'))).toBe(wide);
    expect(view.container.querySelector('textarea')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('Meet at noon');
    expect([input.selectionStart,input.selectionEnd,scroll.scrollTop]).toEqual([5,7,120]);
  }
});

it('accounts for the actual fold and asymmetric bars, without a gap on a flat screen', () => {
  const wide = { ...outer, width: 951, height: 669 };
  // Master-detail proportion on a flat wide display: 360pt sidebar + 537pt detail.
  expect(readingPanes(wide)).toEqual({ leading: 360, gap: 0, trailing: 537 });
  const division = { x: 455, y: 0, width: 40, height: 669 };
  expect(readingPanes({ ...wide, division })).toEqual({ leading: 455, gap: 40, trailing: 402 });
  expect(readingPanes({ ...wide, left: 54, right: 0, division })).toEqual({ leading: 401, gap: 40, trailing: 456 });
  expect(readingPanes({ ...wide, division: { x: 0, y: 320, width: 951, height: 28 } })).toBeNull();
  expect(readingPanes({ ...wide, fontScale: 2 })).toBeNull();
  expect(readingPanes({ ...wide, division: { ...division, x: 310 } })).toBeNull();
});

it('pairs on an open Android foldable and keeps the draft when it folds (record 15462)', async () => {
  setPlatform('android');
  viewport.width = 951;
  view = await render(scene());
  expect(view.container.querySelector('[data-testid="reading-list"]')).not.toBeNull();
  const draft = view.container.querySelector('textarea');
  expect(draft).not.toBeNull();
  viewport.width = 443;
  await view.rerender(scene());
  expect(view.container.querySelector('[data-testid="reading-list"]')).toBeNull();
  expect(view.container.querySelector('textarea')).toBe(draft);
});

// #14617: with the camera on the leading edge, the list pane takes
// that inset and the conversation beside it does not lose it a second time.
it('keeps the list and the half beside the tabs when an opened screen has a side column on a folded Android', async () => {
  setPlatform('android');
  viewport = { width: 852, height: 883, left: 0, right: 0, top: 24, bottom: 24, fontScale: 1 };
  function Width() { return `width ${useReadingFrame()?.width}`; }
  const opened = (list: string | null, division: Rect | null) => (
    <ReadingRegions.Provider value={{ ...viewport, divisions: division ? [division] : [], occlusions: [] }}>
      <EdgeReserve.Provider value={72}>
        <ReadingPanes list={list}><Width /></ReadingPanes>
      </EdgeReserve.Provider>
    </ReadingRegions.Provider>
  );
  const fold = { x: 426, y: 0, width: 0, height: 883 };
  view = await render(opened('List', fold));
  // The list fills the left half; the item has the right half less the column.
  expect(view.container.querySelector('[data-testid="reading-list"]')).not.toBeNull();
  expect(view.container.textContent).toContain('width 354');
  // With no list the page stays in the half beside the tabs.
  await view.rerender(opened(null, fold));
  expect(view.container.textContent).toContain('width 354');
  // Flat, the column comes off the whole window.
  await view.rerender(opened(null, null));
  expect(view.container.textContent).toContain('width 780');
});

it('gives each pane only the window edges it touches', async () => {
  setPlatform('ios');
  viewport = { ...outer, width: 951, height: 669, left: 54, right: 0 };
  const Edges = ({ id }: { id: string }) => {
    const insets = useSafeAreaInsets();
    return <span data-testid={id}>{[insets.left, insets.right, insets.top, insets.bottom].join(',')}</span>;
  };
  const panes = () => <ReadingRegions.Provider value={{ ...viewport, divisions: [], occlusions: [] }}>
    <ReadingPanes list={<Edges id="list-edges" />}><Edges id="detail-edges" /></ReadingPanes>
  </ReadingRegions.Provider>;
  view = await render(panes());
  const edges = (id: string) => view!.container.querySelector(`[data-testid="${id}"]`)?.textContent;
  expect(edges('list-edges')).toBe('0,0,0,0');
  expect(edges('detail-edges')).toBe('0,0,0,28');
  const detail = view.container.querySelector('[data-testid="detail-edges"]');
  // One pane on the outer display: the conversation keeps the full window edges, in place.
  viewport = { ...viewport, width: 466, height: 678 };
  await view.rerender(panes());
  expect(view.container.querySelector('[data-testid="reading-list"]')).toBeNull();
  expect(edges('detail-edges')).toBe('54,0,0,28');
  expect(view.container.querySelector('[data-testid="detail-edges"]')).toBe(detail);
});

it('ends an Android page at a tabletop fold, with no system bar inset there', async () => {
  setPlatform('android');
  viewport = { ...outer, width: 883, height: 852, top: 24, bottom: 24, right: 0 };
  function Host() {
    const frame = useReadingFrame();
    return frame ? `${frame.height}:${useSafeAreaInsets().bottom}` : null;
  }
  const page = (divisions: Rect[]) => (
    <ReadingRegions.Provider value={{ ...viewport, divisions, occlusions: [] }}>
      <ReadingPanes list={null}><Host /></ReadingPanes>
    </ReadingRegions.Provider>
  );
  view = await render(page([{ x: 0, y: 426, width: 883, height: 0 }]));
  expect(view.container.textContent).toBe('426:0');
  await view.rerender(page([]));
  expect(view.container.textContent).toBe('852:24');
});
