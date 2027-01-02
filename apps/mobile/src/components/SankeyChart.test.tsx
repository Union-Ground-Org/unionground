// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { buildSankey } from '../lib/sankeyShared';
import { resolveTheme } from '../theme/tokens';
import { SankeyChart } from './SankeyChart';

// #13244: the phone's Sankey chart, the website's twin from the same figures.

let language: 'en' | 'es' = 'en';
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', false) }));
vi.mock('../lib/useChartArrival', () => ({ useChartArrival: () => ({ ref: { current: null }, elapsed: null }) }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language, t: (text: string) => text }) }));
vi.mock('react-native', async () => {
  const h = (await import('react')).createElement;
  return {
    View: ({ children, accessibilityRole, accessibilityLabel }: { children?: ReactNode; accessibilityRole?: string; accessibilityLabel?: string }) =>
      h('div', { role: accessibilityRole === 'image' ? 'img' : accessibilityRole, 'aria-label': accessibilityLabel }, children),
    StyleSheet: { create: <T,>(value: T) => value },
  };
});
vi.mock('react-native-svg', () => ({
  default: ({ children }: { children?: ReactNode }) => createElement('svg', null, children),
  Path: ({ fill }: { fill?: string }) => createElement('path', { fill }),
  Rect: ({ fill }: { fill?: string }) => createElement('rect', { fill }),
  Text: ({ children, fill }: { children?: ReactNode; fill?: string }) => createElement('text', { fill }, children),
}));
vi.mock('./ui', () => ({
  Body: ({ children }: { children?: ReactNode }) => createElement('p', null, children),
  Heading: ({ children }: { children?: ReactNode }) => createElement('h3', null, children),
  Button: ({ label, onPress, selected }: { label: string; onPress: () => void; selected?: boolean }) => createElement('button', { onClick: onPress, 'aria-pressed': selected }, label),
}));

const model = buildSankey([
  { from: 'Discipline', to: 'Active', value: 60 },
  { from: 'Discipline', to: 'Resolved', value: 40 },
  { from: 'Pay', to: 'Resolved', value: 30 },
  { from: 'Pay', to: 'Active', value: 5 },
], { floor: 25 });

async function draw(node: ReactNode) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => { root.render(node); });
  return { host, root };
}

it('is picked as a chart type beside the table, and draws flows in the series colours with ink labels', async () => {
  language = 'en';
  const { host, root } = await draw(<SankeyChart model={model} arrivalKey="test" />);
  expect(host.textContent).toContain('Discipline to Active: 60');
  expect(host.textContent).toContain('Pay to Active: Hidden: this flow has fewer than 25, to protect a small group.');
  const sankey = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Sankey')!;
  await act(async () => { sankey.click(); });
  const theme = resolveTheme('union-ground', false);
  expect([...host.querySelectorAll('path')].map((path) => path.getAttribute('fill'))).toEqual([theme.chartSeries1, theme.chartSeries1, theme.chartSeries2]);
  expect(host.querySelector('[role=img]')?.getAttribute('aria-label')).toContain('3 flows from 2 groups to 2 groups. Largest: Discipline to Active, 60.');
  expect([...host.querySelectorAll('text')].filter((text) => text.getAttribute('fill') === theme.foreground).map((text) => text.textContent)).toContain('Discipline 100');
  expect(host.textContent).toContain('Pay to Active: Hidden');
  await act(async () => { root.unmount(); });
});

it('speaks Spanish and says when every flow is hidden', async () => {
  language = 'es';
  const { host, root } = await draw(<SankeyChart model={buildSankey([{ from: 'Pay', to: 'Active', value: 3 }], { floor: 25 })} arrivalKey="test" />);
  expect(host.textContent).toContain('Cada flujo tiene menos de 25');
  expect(host.querySelector('button')).toBeNull();
  await act(async () => { root.unmount(); });
});

// Tooling ledger 1573: beside the totals its flows add up to, a chart that
// would hide a flow is withheld whole, with one line saying why.
it('draws no flow, name or table when the chart is withheld, only the one line', async () => {
  language = 'en';
  const withheld = buildSankey([
    { from: 'Discipline', to: 'Active', value: 60 },
    { from: 'Pay', to: 'Active', value: 5 },
  ], { floor: 25, withholdSmallFlows: true });
  const { host, root } = await draw(<SankeyChart model={withheld} arrivalKey="test" initialKind="sankey" />);
  expect(host.textContent).toContain('This chart is hidden: a group has fewer than 25, and showing the others would let its number be worked out from the totals.');
  expect(host.textContent).not.toMatch(/Discipline|Pay|Hidden:/);
  expect(host.querySelector('button, svg, [role=img]')).toBeNull();
  await act(async () => { root.unmount(); });
});
