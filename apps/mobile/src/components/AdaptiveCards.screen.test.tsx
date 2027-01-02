// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { render } from '../testing/reactNativeStandIn';
import { spacing } from '../theme/tokens';
import { AdaptiveCards } from './AdaptiveCards';

type Layout = (event: { nativeEvent: { layout: { width: number; height: number } } }) => void;
type Style = { width?: string | number; flexDirection?: string; position?: string; alignItems?: string; marginHorizontal?: number; paddingHorizontal?: number };
const port = vi.hoisted(() => ({ scale: 1, measure: (_width: number) => {}, cells: new Map<string, Layout>(), row: {} as Style }));
vi.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 951, fontScale: port.scale }),
  Platform: { OS: 'ios' },
  View: ({ onLayout, style, children }: {
    onLayout?: Layout;
    style: Style | Array<Style | null>; children: ReactNode;
  }) => {
    const parts: Array<Style | null> = Array.isArray(style) ? style : [style];
    const flat = parts.reduce<Style>((all, part) => ({ ...all, ...part }), {});
    // The row is the measured column; every other View is one card's cell,
    // registered under the text it holds so a test can give it a height.
    if (flat.flexDirection === 'row') {
      if (onLayout) port.measure = width => onLayout({ nativeEvent: { layout: { width, height: 400 } } });
      port.row = flat;
      return createElement('div', null, children);
    }
    return createElement('div', {
      'data-width': flat.width,
      'data-out-of-flow': flat.position === 'absolute' ? 'yes' : undefined,
      'data-padding': flat.paddingHorizontal || undefined,
      ref: (node: HTMLElement | null) => { if (node && onLayout) port.cells.set(node.textContent ?? '', onLayout); },
    }, children);
  },
}));

beforeEach(() => {
  port.scale = 1;
  port.cells.clear();
});

const widths = (container: HTMLElement) => Array.from(container.querySelectorAll('[data-width]'), el => el.getAttribute('data-width'));

it('pairs only when the measured column fits, keeping an odd chart full width and focused', async () => {
  const cards = () => <AdaptiveCards>{createElement('span', null, 'A')}{createElement('span', null, 'B')}<button>C</button></AdaptiveCards>;
  const view = await render(cards());
  const button = view.container.querySelector('button')!;
  button.focus();
  await act(async () => port.measure(639 + spacing.lg));
  expect(widths(view.container)).toEqual(['100%', '100%', '100%']);
  await act(async () => port.measure(720 + spacing.lg));
  expect(widths(view.container)).toEqual(['360', '360', '100%']);
  port.scale = 1.5;
  await view.rerender(cards());
  expect(widths(view.container)).toEqual(['100%', '100%', '100%']);
  expect(document.activeElement).toBe(button);
  await view.unmount();
});

it('takes a card that renders nothing out of the row, and brings it back when it draws', async () => {
  const cards = () => <AdaptiveCards>{createElement('span', null, 'A')}{createElement('span', null, 'B')}{createElement('span', null, 'C')}</AdaptiveCards>;
  const view = await render(cards());
  const outOfFlow = () => Array.from(view.container.querySelectorAll('[data-out-of-flow]'), el => el.textContent);
  await act(async () => port.measure(720 + spacing.lg));
  expect(widths(view.container)).toEqual(['360', '360', '100%']);
  // B measures empty: A and C pair, B adds no half-width hole and no gap.
  await act(async () => {
    port.cells.get('A')!({ nativeEvent: { layout: { width: 360, height: 120 } } });
    port.cells.get('B')!({ nativeEvent: { layout: { width: 360, height: 0 } } });
    port.cells.get('C')!({ nativeEvent: { layout: { width: 360, height: 120 } } });
  });
  expect(outOfFlow()).toEqual(['B']);
  expect(widths(view.container)).toEqual(['360', '360', '360']);
  // Cells keep their own height: a stretched cell would read its partner's
  // height and an empty card would never leave the pairing.
  expect(port.row.alignItems).toBe('flex-start');
  expect(port.row.position).toBeUndefined();
  // On a narrow column every shown card is full width and the empty one stays out.
  await act(async () => port.measure(639 + spacing.lg));
  expect(outOfFlow()).toEqual(['B']);
  expect(widths(view.container)).toEqual(['100%', '100%', '100%']);
  // Once B has something to show, it rejoins in its own place.
  await act(async () => port.measure(720 + spacing.lg));
  await act(async () => port.cells.get('B')!({ nativeEvent: { layout: { width: 360, height: 80 } } }));
  expect(outOfFlow()).toEqual([]);
  expect(widths(view.container)).toEqual(['360', '360', '100%']);
  await view.unmount();
});

it('lets a lone remaining card take the full row', async () => {
  const view = await render(<AdaptiveCards>{createElement('span', null, 'Guide')}{createElement('span', null, 'Week')}</AdaptiveCards>);
  await act(async () => port.measure(720 + spacing.lg));
  await act(async () => port.cells.get('Guide')!({ nativeEvent: { layout: { width: 360, height: 0 } } }));
  const shown = Array.from(view.container.querySelectorAll('[data-width]:not([data-out-of-flow])'), el => [el.textContent, el.getAttribute('data-width')]);
  expect(shown).toEqual([['Week', '100%']]);
  await view.unmount();
});

it('takes the whole row out of the page when every card is empty, so it adds no page gap', async () => {
  const view = await render(<AdaptiveCards>{createElement('span', null, 'Deadline')}</AdaptiveCards>);
  await act(async () => port.measure(720 + spacing.lg));
  expect(port.row.position).toBeUndefined();
  await act(async () => port.cells.get('Deadline')!({ nativeEvent: { layout: { width: 720, height: 0 } } }));
  expect(port.row.position).toBe('absolute');
  await act(async () => port.cells.get('Deadline')!({ nativeEvent: { layout: { width: 720, height: 90 } } }));
  expect(port.row.position).toBeUndefined();
  await view.unmount();
});

it('reaches past a readable column only while two cards show, and keeps a card alone on its row in the column', async () => {
  const view = await render(<AdaptiveCards reach={120}>{createElement('span', null, 'Hours')}{createElement('span', null, 'Haptics')}{createElement('span', null, 'Dues')}</AdaptiveCards>);
  const padding = () => Array.from(view.container.querySelectorAll('[data-width]'), el => el.getAttribute('data-padding'));
  await act(async () => port.measure(720 + spacing.lg));
  expect(port.row.marginHorizontal).toBe(-120);
  expect(widths(view.container)).toEqual(['360', '360', '100%']);
  expect(padding()).toEqual([null, null, '120']);
  // With one card left the row stays in the readable column.
  await act(async () => {
    port.cells.get('Hours')!({ nativeEvent: { layout: { width: 360, height: 0 } } });
    port.cells.get('Haptics')!({ nativeEvent: { layout: { width: 360, height: 0 } } });
  });
  expect(port.row.marginHorizontal).toBeUndefined();
  expect(padding()).toEqual([null, null, null]);
  await view.unmount();
});
