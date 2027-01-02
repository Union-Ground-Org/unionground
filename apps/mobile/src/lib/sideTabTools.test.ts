import { expect, it } from 'vitest';
import { sideToolFrame, toolKeyboardTop } from './sideTabTools';

const edges = { top: 0, bottom: 24, left: 0, right: 84 };

it('keeps Add above the keyboard in a lower pane and ignores cutouts above that pane', () => {
  const cutout = { x: 900, y: 110, width: 36, height: 40 };
  const lower = (keyboard: number) => sideToolFrame('right', edges, 500, keyboard, [cutout], true, true, 169);
  expect(lower(Infinity).adjacent).toBe(false);
  const { adjacent, position } = lower(374);
  expect(adjacent).toBe(true);
  expect(position.top + position.height + 169).toBeLessThan(374);
  expect(position.height).toBeGreaterThanOrEqual(100);
});

it('does not move the tools over the role switcher when a fold reports a hidden keyboard', () => {
  const top = toolKeyboardTop({ screenY: 0, height: 0 });
  const { adjacent, position } = sideToolFrame('right', edges, 669, top, [], true, true);
  expect(adjacent).toBe(false);
  expect(position.top).toBeGreaterThan(100);
  expect(toolKeyboardTop({ screenY: 374, height: 304 })).toBe(374);
});

it('fits four filter targets and Add between the status area and native tabs, on either edge', () => {
  for (const side of ['right', 'left'] as const) {
    const { position, adjacent } = sideToolFrame(side, { ...edges, [side]: 84 }, 669, Infinity, [], true, true);
    expect(adjacent).toBe(false);
    expect(position.top).toBeGreaterThanOrEqual(154);
    expect(position.top + position.height).toBeLessThanOrEqual(440);
    expect(position.width).toBeGreaterThanOrEqual(48);
    expect(position.height).toBeGreaterThanOrEqual(5 * 48 + 4 * 4);
    expect((position[side] ?? 0) + position.width).toBeLessThanOrEqual(84);
  }
});

it('keeps one column on the closed phone turned on its side, with the filters folded into one button', () => {
  for (const side of ['right', 'left'] as const) {
    const { position, adjacent, folded } = sideToolFrame(side, { top: 0, bottom: 24, left: 0, right: 0, [side]: 84 }, 466, Infinity, [], true, true);
    expect(adjacent).toBe(false);
    expect(folded).toBe(true);
    // Under the clock and battery, over the tabs, inside the edge the tabs use.
    expect(position.top).toBeGreaterThanOrEqual(108);
    expect(position.top + position.height).toBeLessThanOrEqual(466 - 236 - 12);
    expect((position[side] ?? 0) + position.width).toBeLessThanOrEqual(84);
    expect(position.height).toBe(2 * 48 + 4);
  }
  // Upright, closed or open, the filters stay out in the column.
  expect(sideToolFrame('right', edges, 678, Infinity, [], true, true).folded).toBe(false);
  expect(sideToolFrame('right', edges, 669, Infinity, [], true, true).folded).toBe(false);
  // Without filters there is nothing to fold.
  expect(sideToolFrame('right', edges, 466, Infinity, [], false, true).folded).toBe(false);
});

it('moves inwards on the same side only if a fold or keyboard leaves too little height', () => {
  for (const [height, keyboard] of [[300, Infinity], [669, 210]] as const) {
    const { position, adjacent } = sideToolFrame('right', edges, height, keyboard, [], true, true);
    expect(adjacent).toBe(true);
    expect(position.right).toBeGreaterThanOrEqual(edges.right);
    expect(position.top + position.height).toBeLessThanOrEqual(Math.min(keyboard, height - edges.bottom));
    expect(position.height).toBeGreaterThanOrEqual(100);
  }
  const cutout = { x: 900, y: 150, width: 36, height: 40 };
  const { position, adjacent } = sideToolFrame('right', edges, 669, Infinity, [cutout], true, true);
  expect(adjacent).toBe(false);
  expect(position.top).toBeGreaterThan(190);
});
