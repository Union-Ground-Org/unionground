// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { parsePulseActivityWeek } from '../lib/pulseWeeklyActivity';
import { resolveTheme } from '../theme/tokens';
import { PulseActivityHeatmap } from './PulseActivityHeatmap';

vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', false) }));
vi.mock('../lib/useChartArrival', () => ({ useChartArrival: () => ({ ref: { current: null }, elapsed: null }) }));
vi.mock('react-native', async () => {
  const h = (await import('react')).createElement;
  return {
    View: ({ children, accessibilityRole, accessibilityLabel }: { children?: ReactNode; accessibilityRole?: string; accessibilityLabel?: string }) =>
      h('div', { role: accessibilityRole === 'image' ? 'img' : undefined, 'aria-label': accessibilityLabel }, children),
    StyleSheet: { create: <T,>(value: T) => value },
  };
});
vi.mock('react-native-svg', () => ({
  default: ({ children }: { children?: ReactNode }) => createElement('svg', null, children),
  Rect: () => null,
  Text: ({ children }: { children?: ReactNode }) => createElement('text', null, children),
}));
vi.mock('./ui', () => ({
  Body: ({ children }: { children?: ReactNode }) => createElement('p', null, children),
  Heading: ({ children }: { children?: ReactNode }) => createElement('h3', null, children),
}));

it('provides a spoken summary and presents the released counts without relying on the heatmap color', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const days = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']
    .map((date, day) => ({ date, hours: Array.from({ length: 24 }, (_, hour) => day === 1 && hour === 8 ? 25 : 0) }));
  const week = parsePulseActivityWeek({ state: 'ready', chapterId: 'north', weekStart: days[0]!.date, days }, 'north');
  if (!week) throw Error('Expected a released activity week');
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<PulseActivityHeatmap week={week} language="en" />); });
    expect(host.querySelector('[role=img]')?.getAttribute('aria-label')).toMatch(/25 interactions this week.*Busiest hours: 8/u);
    await act(async () => { root.render(<PulseActivityHeatmap week={week} language="en" showTable />); });
    expect(host.textContent).toContain('Tuesday, December 1');
    expect(host.textContent).toMatch(/8\s*AM: 25/u);
    expect(host.textContent).toContain('Other hours: 0 interactions.');
    expect(host.querySelector('svg')).toBeNull();
    // #13551, 3c: an answer that counts people says people everywhere, in both languages.
    await act(async () => { root.render(<PulseActivityHeatmap week={{ ...week, people: true }} language="en" showTable />); });
    expect(host.textContent).toContain('People active in each hour');
    expect(host.textContent).toContain('Other hours: no one.');
    expect(host.textContent).toContain('No one was active.');
    await act(async () => { root.render(<PulseActivityHeatmap week={{ ...week, people: true }} language="es" />); });
    expect(host.querySelector('[role=img]')?.getAttribute('aria-label')).toContain('Personas activas en cada hora');
    expect(host.textContent).toContain('indica más personas');
    expect(host.textContent).not.toMatch(/evento/u);
  } finally {
    await act(async () => root.unmount());
  }
});
