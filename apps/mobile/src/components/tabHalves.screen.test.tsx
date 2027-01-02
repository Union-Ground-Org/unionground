// @vitest-environment jsdom
// Record 15492: while a vertical fold or
// hinge divides an Android foldable or the iPhone Duo, Home and Pulse put
// cards in both halves, and Messages and My work keep the list in the first
// with a quiet line in the other. Every other phone and pose is unchanged.
import { act, createElement as h, useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

type Layout = (event: { nativeEvent: { layout: { width: number; height: number; y: number } } }) => void;
type Style = Record<string, string | number | undefined>;
const phone = vi.hoisted(() => ({ width: 852, height: 883, fontScale: 1, left: 0, right: 0 }));
const views = vi.hoisted(() => new Map<HTMLElement, { style: object; onLayout?: unknown }>());
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  return {
    ...standIn,
    useWindowDimensions: () => ({ ...phone, scale: 2 }),
    // The stand-in, keeping each view's style and layout listener beside its element.
    View: ({ style, onLayout, testID, children }: { style?: unknown; onLayout?: Layout; testID?: string; children?: ReactNode }) => h('div', {
      'data-testid': testID,
      ref: (node: HTMLElement | null) => { if (node) views.set(node, { style: Object.assign({}, ...[style].flat(3).filter(Boolean)), onLayout }); },
    }, children),
  };
});
vi.mock('react-native-safe-area-context', async () => {
  const { createContext, useContext } = await import('react');
  const SafeAreaInsetsContext = createContext<object | null>(null);
  return { SafeAreaInsetsContext, useSafeAreaInsets: () => useContext(SafeAreaInsetsContext) ?? { top: 24, bottom: 24, left: phone.left, right: phone.right } };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));

const { render, setPlatform } = await import('../testing/reactNativeStandIn');
const { ReadingRegions, TabHalves, useReadingFrame, WindowEdges } = await import('../lib/readingRegions');
const { ToolLane, usePageHalves, usePageWidth } = await import('../lib/sideTabTools');
const { nativeUiText } = await import('../lib/nativeUiCopy');
const { spacing } = await import('../theme/tokens');
const { AdaptiveCards } = await import('./AdaptiveCards');
const { Half, HalfColumns } = await import('./HalfColumns');
const { ListHalf } = await import('./ListHalf');
const { ReadingPanes } = await import('./ReadingPanes');

type Division = { x: number; y: number; width: number; height: number };
const FOLD: Division = { x: 426, y: 0, width: 0, height: 883 };
const HINGE: Division = { x: 540, y: 0, width: 34, height: 720 };
const tabletop: Division = { x: 0, y: 441, width: 852, height: 0 };

let view: Awaited<ReturnType<typeof render>> | null = null;
afterEach(async () => {
  await view?.unmount();
  view = null;
  views.clear();
  Object.assign(phone, { width: 852, height: 883, fontScale: 1, left: 0, right: 0 });
  setPlatform('ios');
});

const tabs = (division: Division | null, page: ReactNode, lane: 'left' | 'right' | null = null) => h(ReadingRegions.Provider, {
  value: { width: phone.width, height: phone.height, divisions: division ? [division] : [], occlusions: [] },
}, h(WindowEdges.Provider, { value: { top: 24, bottom: 24, left: phone.left, right: phone.right } },
  h(ReadingPanes, { list: null, halves: true }, h(ToolLane.Provider, { value: lane }, page))));
const node = (id: string) => view!.container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const styleOf = (id: string) => views.get(node(id)!)!.style as Style;
const measure = (id: string, layout: { height: number; y?: number }) => act(async () => {
  (views.get(node(id)!)!.onLayout as Layout)({ nativeEvent: { layout: { width: 0, y: 0, ...layout } } });
});

function Room() {
  const halves = usePageHalves();
  const frame = useReadingFrame();
  return h('output', null, JSON.stringify([halves, frame?.contentWidth, usePageWidth(phone.width)]));
}
const room = () => JSON.parse(view!.container.querySelector('output')!.textContent);
function Draft() {
  const [text, setText] = useState('');
  return h('textarea', { value: text, onChange: (event: { target: { value: string } }) => setText(event.target.value) });
}

it('gives a tab both halves of a fold or hinge, and no more than one half anywhere else', async () => {
  view = await render(tabs(FOLD, h(Room)));
  expect(room()).toEqual([{ left: 426, gap: 0, right: 426 }, 852, 426]);
  Object.assign(phone, { width: 1114, height: 720 });
  await view.rerender(tabs(HINGE, h(Room)));
  expect(room()).toEqual([{ left: 540, gap: 34, right: 540 }, 1114, 540]);
  // The camera's edge and the controls beside the page come out of their own half.
  Object.assign(phone, { width: 951, height: 669, left: 0, right: 84 });
  await view.rerender(tabs({ x: 455, y: 0, width: 40, height: 669 }, h(Room), 'right'));
  expect(room()).toEqual([{ left: 455, gap: 40, right: 372 - 56 }, 867, 316]);
  Object.assign(phone, { width: 852, height: 883, right: 0 });
  await view.rerender(tabs(null, h(Room)));
  expect(room()).toEqual([null, 852, 852]);
  await view.rerender(tabs(tabletop, h(Room)));
  expect(room()).toEqual([null, 852, 852]);
  // Text too large for two halves keeps the page in the half beside the tabs.
  phone.fontScale = 1.5;
  await view.rerender(tabs(FOLD, h(Room)));
  expect(room()).toEqual([null, 426, 426]);
});

const home = (updates = 'Update') => h(HalfColumns, null,
  h(Half, { side: 'left', order: 0 }, updates), h(Half, { side: 'left', order: 2 }, 'Campaign', h(Draft)),
  h(Half, { side: 'right', order: 0 }, 'Quarter'), h(Half, { side: 'left', order: 1 }, 'What matters now'),
  h(Half, { side: 'right', order: 1 }, 'Quick actions'));

it('stands the groups of Home in two columns, in the order each half names, with no hole for an empty one', async () => {
  view = await render(tabs(FOLD, home()));
  // Nothing is drawn where it would jump from: the columns wait for their start.
  expect(styleOf('half-left-1').opacity).toBe(0);
  await measure('half-columns', { height: 0, y: 200 });
  await measure('half-left-0', { height: 0 });
  await measure('half-left-1', { height: 170 });
  await measure('half-left-2', { height: 66 });
  await measure('half-right-0', { height: 250 });
  await measure('half-right-1', { height: 300 });
  const place = (id: string) => { const { top, left, width, opacity } = styleOf(id); return [top, left, width, opacity]; };
  expect(place('half-left-1')).toEqual([200, spacing.lg, 426 - 2 * spacing.lg, 1]);
  expect(place('half-left-2')).toEqual([200 + 170 + spacing.lg, spacing.lg, 426 - 2 * spacing.lg, 1]);
  expect(place('half-right-0')).toEqual([200, 426 + spacing.lg, 426 - 2 * spacing.lg, 1]);
  expect(place('half-right-1')).toEqual([200 + 250 + spacing.lg, 426 + spacing.lg, 426 - 2 * spacing.lg, 1]);
  // The page is as tall as its taller column.
  expect(styleOf('half-columns').height).toBe(250 + spacing.lg + 300);
});

it('starts the columns below a notice that is in neither, so its Try again is not under them', async () => {
  view = await render(tabs(FOLD, h(HalfColumns, null, h('b', null, 'Unread updates did not load'), h(Half, { side: 'left', order: 0 }, 'Campaign'))));
  const notice = view.container.querySelector('b')!;
  // The room the columns take, and so where they start, comes after the notice.
  expect(notice.compareDocumentPosition(node('half-columns')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await measure('half-columns', { height: 0, y: 320 });
  await measure('half-left-0', { height: 66 });
  expect(styleOf('half-left-0').top).toBe(320);
});

it('keeps the page order and every group in place when the phone opens flat or closes', async () => {
  view = await render(tabs(FOLD, home()));
  const draft = view.container.querySelector('textarea')!;
  draft.focus();
  const words = () => view!.container.textContent;
  const before = words();
  for (const [width, division] of [[852, null], [443, null], [852, FOLD]] as const) {
    phone.width = width;
    await view.rerender(tabs(division, home()));
    expect(view.container.querySelector('textarea')).toBe(draft);
    expect(document.activeElement).toBe(draft);
    expect(words()).toBe(before);
    expect(Boolean(node('half-columns'))).toBe(division !== null);
    // An undivided page lays the groups out itself, as if they were not wrapped.
    if (!division) expect(views.get(draft.parentElement!)!.style).toEqual({ display: 'contents' });
  }
});

it('puts one Pulse card of a pair on each side of a hinge and keeps a card alone in the first half', async () => {
  Object.assign(phone, { width: 1114, height: 720 });
  view = await render(tabs(HINGE, h(AdaptiveCards, null, h('i', { key: 'a' }), h('i', { key: 'b' }), h('i', { key: 'c' }))));
  const cells = [...view.container.querySelectorAll('i')].map((card) => views.get(card.parentElement!)!.style as Style);
  const row = views.get(view.container.querySelector('i')!.parentElement!.parentElement!)!.style as Style;
  const card = 540 - 2 * spacing.lg;
  expect(cells.map(({ width }) => width)).toEqual([card, card, '100%']);
  // The second card starts one page margin past the hinge.
  expect(row.columnGap).toBe(34 + 2 * spacing.lg);
  expect(row.marginRight).toBe(-(34 + 540));
  expect(cells[2]!.paddingRight).toBe(34 + 540);
});

it('starts Pulse charts beside its controls, sides taking turns, and closes up when a filter hides some', async () => {
  const pulse = (charts: string[]) => h(HalfColumns, null, h(Half, { side: 'left', order: 0 }, 'Controls'),
    h(AdaptiveCards, { beside: true }, charts.map((chart) => h('i', { key: chart }, chart))));
  view = await render(tabs(FOLD, pulse(['a', 'b', 'c'])));
  await measure('half-columns', { height: 0, y: 150 });
  await measure('half-left-0', { height: 400 });
  await measure('half-right-1', { height: 230 });
  await measure('half-left-2', { height: 230 });
  await measure('half-right-3', { height: 230 });
  expect(['half-right-1', 'half-left-2', 'half-right-3'].map((id) => [node(id)!.textContent, styleOf(id).top])).toEqual([
    ['a', 150], ['b', 150 + 400 + spacing.lg], ['c', 150 + 230 + spacing.lg],
  ]);
  expect(styleOf('half-columns').height).toBe(400 + spacing.lg + 230);
  await view.rerender(tabs(FOLD, pulse(['a'])));
  expect(styleOf('half-columns').height).toBe(400);
  // A search that hides every chart leaves no blank room behind.
  await view.rerender(tabs(FOLD, pulse([])));
  expect(styleOf('half-columns').height).toBe(400);
  await view.rerender(tabs(FOLD, h(HalfColumns, null)));
  expect(styleOf('half-columns').height).toBe(0);
  await view.rerender(tabs(FOLD, pulse(['a'])));
  const kept = view.container.querySelector('i');
  // Opened flat, the same cards are the ordinary measured row again.
  await view.rerender(tabs(null, pulse(['a'])));
  expect(view.container.querySelector('i')).toBe(kept);
  expect(node('half-right-1')).toBeNull();
  expect((views.get(kept!.parentElement!)!.style as Style).width).toBe('100%');
});

it.each([
  ['Open a conversation\nto read it here.', 'Abre una conversación\npara leerla aquí.'],
  ['Open something from My work\nand it shows here.', 'Abre algo de Mi trabajo\ny se mostrará aquí.'],
] as const)('keeps the list first and says "%s" beside it, in both languages', async (english, spanish) => {
  Object.assign(phone, { width: 951, height: 669, right: 84 });
  const fold = { x: 455, y: 0, width: 0, height: 669 };
  const page = (hint: string | null, division: Division | null = fold) => tabs(division, h(ListHalf, { icon: 'home-outline', hint }, h(Draft), h(Room)));
  view = await render(page(nativeUiText('en')(english)));
  const draft = view.container.querySelector('textarea');
  expect(node('half-hint')!.textContent).toBe(english);
  expect(styleOf('half-hint').left).toBe(455);
  // The list is an ordinary phone page as wide as its half.
  expect(room()).toEqual([null, 455, 455]);
  await view.rerender(page(nativeUiText('es')(english)));
  expect(node('half-hint')!.textContent).toBe(spanish);
  // No list to open anything from: the half stays quiet.
  await view.rerender(page(null));
  expect(node('half-hint')!.textContent).toBe('');
  await view.rerender(page(english, null));
  expect(node('half-hint')).toBeNull();
  expect(room()).toEqual([null, 867, 867]);
  expect(view.container.querySelector('textarea')).toBe(draft);
});

it('starts a list pane without the two halves of the tab behind it', async () => {
  view = await render(h(TabHalves.Provider, { value: { leading: 426, gap: 0 } }, h(ReadingPanes, { list: null }, h(Room))));
  expect(room()[0]).toBeNull();
});
