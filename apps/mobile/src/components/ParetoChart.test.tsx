// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { buildPareto, type ParetoFigures } from '../lib/chartKindsShared';
import { surveyReasonsPareto } from '../lib/surveyReasons';
import { resolveTheme } from '../theme/tokens';
import { ParetoChart } from './ParetoChart';
import { paretoChartT } from '../../../../src/lib/i18n/paretoChart.js';

// #13175: the phone's Pareto chart, the website's twin from the same figures.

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
  default: ({ children, viewBox }: { children?: ReactNode; viewBox?: string }) => createElement('svg', { viewBox }, children),
  Line: ({ y1 }: { y1?: number }) => createElement('line', { y1 }),
  Rect: ({ strokeDasharray, fill, y, height }: { strokeDasharray?: string; fill?: string; y?: number; height?: number }) => createElement('rect', { 'data-hidden': strokeDasharray ? 'yes' : undefined, fill, y, height }),
  Polyline: ({ stroke, points }: { stroke?: string; points?: string }) => createElement('polyline', { stroke, points }),
  Text: ({ children }: { children?: ReactNode }) => createElement('text', null, children),
}));
vi.mock('./ui', () => ({
  Body: ({ children, numberOfLines }: { children?: ReactNode; numberOfLines?: number }) => createElement('p', { 'data-lines': numberOfLines }, children),
  Heading: ({ children }: { children?: ReactNode }) => createElement('h3', null, children),
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => createElement('button', { onClick: onPress }, label),
}));

const figures = buildPareto([
  { key: 'Discipline', label: 'Discipline', value: 120 },
  { key: 'Scheduling', label: 'Scheduling', value: 50 },
  { key: 'Pay', label: 'Pay', value: 30 },
  { key: 'Safety', label: 'Safety', value: 8 },
], { floor: 25 }) as ParetoFigures;

async function draw(node: ReactNode) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => { root.render(node); });
  return { host, root };
}

it('draws the bars in series 1, the running share in series 2, a dashed Hidden slot and the sentence', async () => {
  language = 'en';
  const { host, root } = await draw(<ParetoChart figures={figures} use="grievances" arrivalKey="test" />);
  const theme = resolveTheme('union-ground', false);
  expect([...host.querySelectorAll('rect:not([data-hidden])')].map((rect) => rect.getAttribute('fill'))).toEqual([theme.chartSeries1, theme.chartSeries1, theme.chartSeries1]);
  expect(host.querySelectorAll('rect[data-hidden]')).toHaveLength(1);
  expect(host.querySelector('polyline')?.getAttribute('stroke')).toBe(theme.chartSeries2);
  expect(host.querySelector('[role=img]')?.getAttribute('aria-label')).toContain('Discipline and Scheduling make up 85% of the issues shown.');
  expect(host.textContent).toContain('4. Safety — Hidden: fewer than 25, to protect a small group.');
  await act(async () => { root.unmount(); });
});

// #14614: the bars stood against the largest bar and the line against 100%, so a 30% bar looked like 76%.
it('draws bars and line on the one percent scale, and says every number for a screen reader', async () => {
  language = 'en';
  const even = buildPareto([{ label: 'Pay', value: 30 }, { label: 'Discipline', value: 25 }, { label: 'Leave', value: 25 }, { label: 'Safety', value: 20 }], { floor: 10 });
  const { host, root } = await draw(<ParetoChart figures={even} use="grievances" arrivalKey="test" />);
  const at = (node: Element, name: string) => Number(node.getAttribute(name));
  const [top, , bottom] = [...host.querySelectorAll('line')].map((line) => at(line, 'y1'));
  const percent = (y: number) => Math.round(((bottom! - y) / (bottom! - top!)) * 100);
  const bars = [...host.querySelectorAll('rect')];
  expect(bars.map((bar) => percent(at(bar, 'y')))).toEqual([30, 25, 25, 20]);
  for (const bar of bars) expect(at(bar, 'y') + at(bar, 'height')).toBeCloseTo(bottom!);
  const line = host.querySelector('polyline')!.getAttribute('points')!.split(' ').map((point) => Number(point.split(',')[1]));
  expect(line.map(percent)).toEqual([30, 55, 80, 100]);
  expect(line[0]).toBeCloseTo(at(bars[0]!, 'y'));
  expect(host.textContent).toContain('2. Discipline — 25 · 25% · 55% so far');
  expect(host.textContent).toContain('Bars show each category’s share. The line adds them up.');
  expect(host.querySelector('[role=img]')?.getAttribute('aria-label')).toBe('Issues by topic. Pareto chart, 4 categories. '
    + 'Pay: Count 30, Share of total 30%, Running share 30%. Discipline: Count 25, Share of total 25%, Running share 55%. '
    + 'Leave: Count 25, Share of total 25%, Running share 80%. Safety: Count 20, Share of total 20%, Running share 100%. '
    + `Pay, Discipline, and Leave make up 80% of ${paretoChartT('en', 'paretoChart.grievances.whole')}.`);
  await act(async () => { root.unmount(); });
});

it('says that the percents are of the shown categories when some are hidden, and never 0% for a real count', async () => {
  language = 'en';
  const tiny = buildPareto([{ label: 'Pay', value: 9990 }, { label: 'Leave', value: 25 }, { label: 'Safety', value: 8 }], { floor: 25 });
  const { host, root } = await draw(<ParetoChart figures={tiny} use="grievances" arrivalKey="test" />);
  expect(host.textContent).toContain('2. Leave — 25 · under 1% · 100% so far');
  expect(host.textContent).toContain('Bars show each category’s share of the ones shown. The line adds them up.');
  expect(host.querySelector('[role=img]')?.getAttribute('aria-label')).toContain('Leave: Count 25, Share of total under 1%');
  await act(async () => { root.unmount(); });
});

// #15602: at the largest text the scale's fixed column put the sign on its own line, "100 / %".
it.each<'en' | 'es'>(['en', 'es'])('keeps each step of the percent scale on one line, in a column of its own beside the plot (%s)', async (next) => {
  language = next;
  const { host, root } = await draw(<ParetoChart figures={figures} use="grievances" arrivalKey="test" />);
  const scale = [...host.querySelectorAll('p[data-lines]')];
  expect(scale.map((step) => step.textContent?.replace(/\s/gu, ''))).toEqual(['100%', '50%', '0%']);
  expect(scale.every((step) => step.getAttribute('data-lines') === '1')).toBe(true);
  const svg = host.querySelector('svg')!;
  expect(svg.getAttribute('viewBox')).toBe('0 0 280 162');
  expect(svg.parentElement!.nextElementSibling!.contains(scale[0]!)).toBe(true);
  await act(async () => { root.unmount(); });
});

it('puts the same numbers in a table one tap away, in Spanish too', async () => {
  language = 'es';
  const { host, root } = await draw(<ParetoChart figures={figures} use="grievances" arrivalKey="test" />);
  await act(async () => { host.querySelector('button')!.click(); });
  expect(host.querySelector('[role=img]')).toBeNull();
  expect(host.textContent).toContain('Discipline: Cantidad 120, Porcentaje del total 60');
  expect(host.textContent).toContain('Safety: Oculto: menos de 25');
  expect(host.textContent).toContain('Discipline y Scheduling representan el 85');
  await act(async () => { root.unmount(); });
});

it('draws survey reasons only for a released "select all that apply" question', () => {
  const options = [{ value: 'Pay & Benefits', count: 40 }, { value: 'Workload', count: 30 }, { value: 'Other', count: 3 }];
  expect(surveyReasonsPareto({ type: 'radio', withheld: false, options }, 25)).toBeNull();
  expect(surveyReasonsPareto({ type: 'checkbox', withheld: true, options }, 25)).toBeNull();
  const reasons = surveyReasonsPareto({ type: 'checkbox', withheld: false, options }, 25);
  expect(reasons?.bars.map((row) => row.label)).toEqual(['Pay & Benefits', 'Workload', 'Other']);
  expect(reasons?.hidden).toEqual([]);
});

// #13433: a card that owns its figures' read says so while they load, and when
// they cannot load it says so and offers Try again, in both languages.
it('says the figures are loading, then that they could not load, with Try again', async () => {
  language = 'en';
  const loading = await draw(<ParetoChart status="loading" use="intake" arrivalKey="test" />);
  expect(loading.host.textContent).toContain('Reports by type');
  expect(loading.host.textContent).toContain('Loading the chart');
  expect(loading.host.querySelector('[role=img]')).toBeNull();
  await act(async () => { loading.root.unmount(); });
  let retried = 0;
  const failed = await draw(<ParetoChart status="error" use="intake" arrivalKey="test" onRetry={() => { retried += 1; }} />);
  expect(failed.host.textContent).toContain('This chart could not be loaded.');
  await act(async () => { failed.host.querySelector('button')!.click(); });
  expect(retried).toBe(1);
  await act(async () => { failed.root.unmount(); });
  language = 'es';
  const spanish = await draw(<ParetoChart status="error" use="intake" arrivalKey="test" onRetry={() => {}} />);
  expect(spanish.host.textContent).toContain('Reportes por tipo');
  expect(spanish.host.textContent).toContain('No se pudo cargar este gráfico.');
  await act(async () => { spanish.root.unmount(); });
});

it('names reports by type in its sentence', async () => {
  language = 'en';
  const reports = buildPareto([{ key: 'workplace_issue', label: 'Worksite issue', value: 90 }, { key: 'safety', label: 'Safety', value: 30 }], { floor: 25 }) as ParetoFigures;
  const { host, root } = await draw(<ParetoChart figures={reports} use="intake" arrivalKey="test" />);
  expect(host.querySelector('[role=img]')?.getAttribute('aria-label')).toContain('make up 100% of reports.');
  await act(async () => { root.unmount(); });
});

it('keeps a reason the server withheld as Hidden, never as zero or a gap', () => {
  const options = [{ value: 'Pay & Benefits', count: 40 }, { value: 'Workload', count: 30 }, { value: 'Return-to-Office Policy', count: null }];
  const reasons = surveyReasonsPareto({ type: 'checkbox', withheld: false, options }, 25);
  expect(reasons?.bars.map((row) => row.label)).toEqual(['Pay & Benefits', 'Workload']);
  expect(reasons?.hidden.map((row) => row.label)).toEqual(['Return-to-Office Policy']);
  expect(reasons?.bars.at(-1)?.cumulative).toBe(100);
});

// #13710: in Statistics a chart that would hide one issue is withheld whole,
// so its number cannot be worked out from the Open and Resolved totals.
it('says why a withheld chart is not drawn, and names no issue, in Spanish too', async () => {
  language = 'es';
  const withheld = buildPareto([{ label: 'Discipline', value: 100 }, { label: 'Safety', value: 7 }], { floor: 25, withholdSmallGroups: true });
  expect(withheld.withheld).toBe(true);
  const { host, root } = await draw(<ParetoChart figures={withheld} use="grievances" arrivalKey="test" />);
  expect(host.textContent).toContain('Este gráfico está oculto: un grupo tiene menos de 25, y mostrar los demás permitiría calcular su número a partir de los totales.');
  expect(host.textContent).not.toContain('Safety');
  expect(host.textContent).not.toContain('Discipline');
  await act(async () => { root.unmount(); });
});

// BUG-UNIONGROUND-PHONE-ANALYTICS-CRASH-WHERE-INTL-LISTFORMAT-IS-MISSING-20261214:
// Hermes lacks Intl.ListFormat; ParetoChart must render across every use in
// English and Spanish without throwing into the app error boundary.
it('renders issues, intake and survey Pareto charts when Intl.ListFormat is missing (Hermes)', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(Intl, 'ListFormat');
  Reflect.deleteProperty(Intl, 'ListFormat');
  try {
    language = 'en';
    const grievances = await draw(<ParetoChart figures={figures} use="grievances" arrivalKey="hermes:grievances" />);
    expect(grievances.host.textContent).toContain('Discipline and Scheduling make up 85% of the issues shown.');
    await act(async () => { grievances.root.unmount(); });

    const surveyFigures = buildPareto([
      { key: 'pay', label: 'Pay', value: 40 },
      { key: 'hours', label: 'Hours', value: 30 },
      { key: 'safety', label: 'Safety', value: 20 },
      { key: 'other', label: 'Other', value: 10 },
    ], { floor: 10 });
    const survey = await draw(<ParetoChart figures={surveyFigures} use="survey" arrivalKey="hermes:survey" />);
    expect(survey.host.textContent).toContain('Pay, Hours, and Safety make up 90% of answers.');
    await act(async () => { survey.root.unmount(); });

    language = 'es';
    const intakeFigures = buildPareto([
      { key: 'horario', label: 'Horario', value: 50 },
      { key: 'igualdad', label: 'Igualdad', value: 40 },
      { key: 'otros', label: 'Otros', value: 10 },
    ], { floor: 10 });
    const intake = await draw(<ParetoChart figures={intakeFigures} use="intake" arrivalKey="hermes:intake" />);
    expect(intake.host.textContent).toContain('Horario e Igualdad representan el 90');
    await act(async () => { intake.root.unmount(); });
  } finally {
    if (descriptor) Object.defineProperty(Intl, 'ListFormat', descriptor);
  }
});
