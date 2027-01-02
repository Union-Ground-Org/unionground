// @vitest-environment jsdom
// Record 15492: Home's summary columns read the page, which a fold, a pane or
// a side column makes narrower than the window.
import { createElement as h } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ReadingFrame } from '../../lib/readingRegions';
import { ToolLane } from '../../lib/sideTabTools';

const window = vi.hoisted(() => ({ width: 852, height: 883, scale: 2.4375, fontScale: 1 }));
vi.mock('react-native', async () => ({ ...await import('../../testing/reactNativeStandIn'), useWindowDimensions: () => window }));

const { render } = await import('../../testing/reactNativeStandIn');
const { useMemberSummaryColumnWidth } = await import('./useMemberSummaryColumnWidth');

const LABELS = ['Open issues', 'Activity', 'Unread threads', 'This week'];
function Row() {
  return h('output', null, useMemberSummaryColumnWidth(LABELS));
}
let unmount: (() => Promise<void>) | null = null;
afterEach(async () => { await unmount?.(); unmount = null; });

async function columns(contentWidth: number | null, lane: 'right' | null = null): Promise<string | null> {
  const frame = contentWidth === null ? null : { width: contentWidth, contentWidth, height: 883 };
  const view = await render(h(ReadingFrame.Provider, { value: frame }, h(ToolLane.Provider, { value: lane }, h(Row))));
  const text = view.container.textContent;
  await view.unmount();
  return text;
}

it('takes the columns that fit the page, not the window around it', async () => {
  expect(await columns(null)).toBe('25%');
  expect(await columns(852)).toBe('25%');
  // Half of the same window, beside a half-open fold and the side column.
  expect(await columns(330)).toBe('50%');
});

it('leaves room for page tools that stand beside the page', async () => {
  expect(await columns(360)).toBe('25%');
  expect(await columns(360, 'right')).toBe('50%');
});
