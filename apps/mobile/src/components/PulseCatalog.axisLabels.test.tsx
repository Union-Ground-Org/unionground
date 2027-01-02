// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leadershipPulse, leadershipPulseForDisplay } from '../lib/leadershipPulse';
import type { PulseCard } from '../lib/pulseCatalog';
import { resolveTheme } from '../theme/tokens';

// R-K10 (record #9341): drive the real chart renderer with an SVG host that
// preserves text, so removing the axis-label drawing fails here. The chart
// box's spoken name is read from the same host element a screen reader gets.
const runtime = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', dark: false }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: runtime.language, dashboard: null }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', runtime.dark) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true, reduceMotionKnown: () => true }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: ({ children }: { children?: unknown }) => children, useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('react-native', async () => {
  const h = (await import('react')).createElement;
  const view = ({ children, accessibilityLabel, accessibilityRole }: { children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string }) =>
    h('div', { 'aria-label': accessibilityLabel, 'data-role': accessibilityRole }, children);
  const text = ({ children }: { children?: ReactNode }) => h('div', null, children);
  return {
    Platform: { OS: 'ios' },
    View: view, Text: text, TextInput: text, ScrollView: text,
    Modal: ({ children }: { children?: ReactNode }) => h('div', { role: 'dialog' }, children),
    Pressable: ({ children, onPress, accessibilityLabel }: { children?: ReactNode; onPress: () => void; accessibilityLabel?: string }) =>
      h('button', { onClick: onPress, 'aria-label': accessibilityLabel }, children),
    StyleSheet: { create: <T,>(value: T) => value },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  };
});
vi.mock('react-native-svg', async () => {
  const h = (await import('react')).createElement;
  return {
    default: ({ children }: { children?: ReactNode }) => h('svg', null, children),
    Line: () => null,
    Path: ({ d, fill }: { d?: string; fill?: string }) => h('path', { 'data-d': d, 'data-fill': fill }),
    Rect: ({ fill }: { fill?: string }) => h('rect', { fill }),
    Text: ({ children, x, y, fill }: { children?: ReactNode; x?: number; y?: number; fill?: string }) =>
      h('text', { 'data-x': String(x), 'data-y': String(y), fill }, children),
  };
});
vi.mock('./ui', async () => {
  const h = (await import('react')).createElement;
  const text = ({ children }: { children?: ReactNode }) => h('div', null, children);
  return {
    Body: text, Heading: text, Card: text,
    Button: ({ label, onPress }: { label: string; onPress: () => void }) => h('button', { onClick: onPress }, label),
  };
});

import { PulseCatalogCard, PulseExpandSheet } from './PulseCatalog';

let root: Root, host: HTMLDivElement;
const date = new Date('2026-11-20T12:00:00-05:00');

function staffAccessCard(enrolled = 33): PulseCard {
  const pulse = leadershipPulse('admin', {
    floors: { privacy: 25, chapterHealth: 25 },
    mfa: { data: { staffTotal: 66, staffEnrolled: enrolled }, error: null },
  }, date);
  return pulse.cards.find((card) => card.id === 'access')!;
}

function meetingComparison(): PulseCard {
  const months = ['julio', 'agosto', 'septiembre', 'octubre'];
  return {
    id: 'meeting-comparison', title: 'Asistencia a reuniones', category: 'meetings',
    period: 'Últimos cuatro meses completos', countedFrom: 'Reuniones de la campaña', notCounted: 'Otras campañas',
    rows: [33, 46, 42, 52].map((value, index) => ({ label: months[index]!, value })),
    trend: {
      series: 'Asistencias', latest: 'octubre de 2026',
      marks: months.map((month) => ({ axis: month.slice(0, 3), name: month, spoken: `${month} de 2026` })),
    },
    comparison: { label: 'Confirmaciones', values: [44, 41, 50, 51] },
  };
}

async function render(card: PulseCard) {
  await act(async () => { root.render(createElement(PulseCatalogCard, { card, onOpen: () => undefined })); });
}

/** Axis names under the bars, grouped by their drawn x, lines joined in y order. Grid ticks sit at x=318. */
function axisNames(): { x: number; name: string }[] {
  const groups = new Map<number, { y: number; line: string }[]>();
  for (const node of host.querySelectorAll('svg text')) {
    const x = Number(node.getAttribute('data-x'));
    if (x === 318) continue;
    groups.set(x, [...(groups.get(x) ?? []), { y: Number(node.getAttribute('data-y')), line: node.textContent ?? '' }]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([x, lines]) => ({ x, name: lines.sort((a, b) => a.y - b.y).map((entry) => entry.line).join(' ') }));
}

/** Bar centers parsed from the drawn column paths (M{x},… with the bar width in the top edge). */
function barCenters(): number[] {
  return [...host.querySelectorAll('svg path')].map((node) => {
    const d = node.getAttribute('data-d') ?? '';
    const start = Number(/^M([\d.]+),/.exec(d)?.[1]);
    return start + 11;
  });
}

function spokenChartName(): string {
  return host.querySelector('[data-role="image"]')?.getAttribute('aria-label') ?? '';
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  runtime.language = 'en';
  runtime.dark = false;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe('Pulse chart axis labels (real renderer)', () => {
  it.each([false, true])('draws RSVP badges and reads both measures in the chart and Spanish table (dark: %s)', async (dark) => {
    runtime.language = 'es';
    runtime.dark = dark;
    const card = meetingComparison();
    const theme = resolveTheme('union-ground', dark);
    await render(card);
    expect(host.querySelector('svg path')?.getAttribute('data-fill')).toBe('none');
    const badges = [...host.querySelectorAll('svg rect')];
    expect(badges.map((badge) => badge.getAttribute('fill'))).toEqual(Array.from({ length: 4 }, () => theme.muted));
    expect([...host.querySelectorAll('svg text')].filter((node) => ['44', '41', '50', '51'].includes(node.textContent ?? ''))
      .map((node) => [node.textContent, node.getAttribute('fill')])).toEqual(
      ['44', '41', '50', '51'].map((value) => [value, theme.foreground]),
    );
    expect(spokenChartName()).toContain('agosto de 2026: Asistencias 46, Confirmaciones 41');
    await act(async () => { root.render(createElement(PulseExpandSheet, { card, onClose: () => undefined })); });
    const table = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('tabla'));
    expect(table).toBeDefined();
    await act(async () => { table!.click(); });
    expect(host.textContent).toContain('Asistencias 46 · Confirmaciones 41');
    expect(host.querySelector('svg')).toBeNull();
  });

  it('does not display unpaired comparison figures or a misleading legend', async () => {
    await render({ ...meetingComparison(), comparison: { label: 'Confirmaciones', values: [50] } });
    expect(host.querySelector('svg rect')).toBeNull();
    expect(host.textContent).not.toContain('Confirmaciones');
    expect(spokenChartName()).toContain('agosto de 2026: 46');
  });

  it.each(['card', 'sheet'])('renders the Staff access description in Spanish in the %s', async (surface) => {
    runtime.language = 'es';
    const card = staffAccessCard();
    if (surface === 'card') await render(card);
    else await act(async () => { root.render(createElement(PulseExpandSheet, { card, onClose: () => undefined })); });
    expect(host.textContent).toContain('Personal con acceso en esta organización ahora');
    expect(host.textContent).not.toContain('Staff with access in this organization now');
    expect(card.period).toBe('Staff with access in this organization now');
  });

  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Latest measurement for each campaign shown', 'Recorded campaign health measurements.',
      'Some campaigns have no measurement yet or their scores are hidden for privacy.',
      'The chart excludes campaigns whose scores are hidden for privacy'],
    ['es', 'Última medición de cada campaña que se muestra', 'Mediciones de salud registradas para las campañas.',
      'Algunas campañas aún no tienen una medición o sus puntuaciones se ocultan por privacidad.',
      'El gráfico excluye las campañas cuyas puntuaciones se ocultan por privacidad'],
  ])('explains the campaign health card and its sources in %s', async (language, period, source, partial, exclusions) => {
    runtime.language = language;
    const visible = { chapterName: 'Harbor Campaign', memberCount: 50, cohortProtected: false, measuredOn: '2026-10-31', score: 70 };
    const hidden = { ...visible, chapterName: 'PRIVATE CAMPAIGN', memberCount: 20, cohortProtected: true };
    const model = leadershipPulse('advisor', {
      floors: { privacy: 25, chapterHealth: 25 },
      health: { data: [visible, hidden], error: null },
    }, date);
    const card = leadershipPulseForDisplay(model, language)!.cards.find(({ id }) => id === 'health')!;
    await render(card);
    expect.soft(host.textContent).toContain(period);
    expect.soft(host.textContent).toContain(partial);
    expect(host.textContent).not.toContain('PRIVATE CAMPAIGN');

    await act(async () => { root.render(createElement(PulseExpandSheet, { card, onClose: () => undefined })); });
    expect.soft(host.textContent).toContain(source);
    expect.soft(host.textContent).toContain(exclusions);
    expect(host.textContent).not.toContain('PRIVATE CAMPAIGN');
  });

  // Record #12818, ios-admin-113: the staff
  // who still need two-step wait on the administrator, so they are an amber
  // figure with words and a Waiting on you pill, not a bar.
  it('lists the Staff access counts and shows who still needs two-step as a count that waits on you, in English', async () => {
    const card = staffAccessCard();
    expect(card).toMatchObject({ separateMeasures: true, waiting: { value: 33, words: 'staff still need two-step' } });
    await render(card);
    expect(host.querySelector('svg')).toBeNull();
    expect(axisNames()).toEqual([]);
    expect(host.querySelector('div[aria-label="Staff accounts: 66"]')).not.toBeNull();
    expect(host.querySelector('div[aria-label="Two-step enrolled: 33"]')).not.toBeNull();
    expect(host.querySelector('div[aria-label="33 staff still need two-step, Waiting on you"]')).not.toBeNull();
    expect(host.textContent).not.toContain('Two-step enrollment needed');
  });

  it('says the Staff access counts and the waiting count in Spanish when the app language is Spanish', async () => {
    runtime.language = 'es';
    await render(staffAccessCard());
    expect(host.querySelector('div[aria-label="Cuentas del personal: 66"]')).not.toBeNull();
    expect(host.querySelector('div[aria-label="33 del personal aún sin verificación en dos pasos, Pendiente de ti"]')).not.toBeNull();
    expect(host.textContent).not.toContain('Staff accounts');
  });

  it('shows no Staff access figures when the not-yet-enrolled group is under the privacy floor', () => {
    const card = staffAccessCard(60);
    expect(card.rows).toEqual([]);
    expect(card.waiting).toBeUndefined();
  });

  it('keeps member-authored names untranslated on the axis', async () => {
    runtime.language = 'es';
    const card: PulseCard = {
      id: 'meetings', title: 'Can the campaign act?', category: 'meetings',
      period: 'Latest meetings', countedFrom: 'recorded check-ins.', notCounted: 'Future meetings excluded.',
      rows: [
        { label: 'Fiesta Anual · checked in', value: 30 },
        { label: 'Fiesta Anual · quorum target', value: 25 },
      ],
    };
    await render(card);
    expect(axisNames().map((entry) => entry.name)).toEqual(['Fiesta Anual · checked in', 'Fiesta Anual · quorum target']);
  });

  it('draws no chart labels for a privacy-hidden or empty card', async () => {
    await render(staffAccessCard(24));
    expect(axisNames()).toEqual([]);
    expect(host.querySelector('svg')).toBeNull();
    expect(host.textContent).toContain('Withheld');
    expect(host.textContent).not.toContain('Staff accounts');

    const empty: PulseCard = {
      id: 'empty', title: 'Nothing recorded', category: 'chapter',
      period: 'Current', countedFrom: 'nothing.', notCounted: 'Everything else excluded.',
      rows: [], message: 'No recorded figures in this view.',
    };
    await render(empty);
    expect(host.querySelector('svg')).toBeNull();
    expect(host.textContent).toContain('No recorded figures in this view.');
  });

  it('draws each bar under its own name, once, when names cannot fit under columns', async () => {
    const dense: PulseCard = {
      id: 'dense', title: 'Dense breakdown', category: 'chapter',
      period: 'Current', countedFrom: 'recorded rows.', notCounted: 'Drafts excluded.',
      rows: Array.from({ length: 8 }, (_, index) => ({ label: `Category number ${index} with a long name`, value: index + 1 })),
    };
    await render(dense);
    // No unnamed columns above a second list of the same figures.
    expect(host.querySelector('svg')).toBeNull();
    for (let index = 0; index < 8; index += 1) {
      const row = host.querySelector(`[aria-label="Category number ${index} with a long name: ${index + 1}"]`);
      expect(row?.textContent).toBe(`Category number ${index} with a long name${index + 1}`);
    }
    expect(host.textContent!.split('Category number 7 with a long name')).toHaveLength(2);
  });

  it('shows one figure as a number, not a one-column chart', async () => {
    const single: PulseCard = {
      id: 'forms', title: 'Forms waiting', category: 'chapter',
      period: 'Today', countedFrom: 'the forms queue.', notCounted: 'Drafts excluded.',
      rows: [{ label: 'Waiting for review', value: 12 }],
    };
    await render(single);
    expect(host.querySelector('svg')).toBeNull();
    expect(host.querySelector('[aria-label="Waiting for review: 12"]')?.textContent).toBe('12Waiting for review');
    expect(host.textContent!.split('Waiting for review')).toHaveLength(2);
    expect(host.querySelector('button')?.getAttribute('aria-label')).toBe('Forms waiting. Waiting for review: 12. Expand details');

    await act(async () => { root.render(createElement(PulseExpandSheet, { card: single, onClose: () => undefined })); });
    const buttons = [...host.querySelectorAll('button')].map((node) => node.textContent);
    expect(buttons).toEqual(['Close']);
    expect(host.textContent).toContain('12Waiting for review');
  });

  it('draws each meeting once, its check-ins against its quorum, in the reader’s language', async () => {
    runtime.language = 'es';
    const quorum: PulseCard = {
      id: 'quorum', title: 'Meeting quorum', category: 'meetings', goals: true,
      period: 'Latest meetings', countedFrom: 'recorded check-ins.', notCounted: 'RSVPs excluded.',
      rows: [
        { label: 'Fiesta Anual · checked in', value: 31, subject: 'Fiesta Anual', measure: 'checked in' },
        { label: 'Fiesta Anual · quorum target', value: 25, subject: 'Fiesta Anual', measure: 'quorum target' },
        { label: 'Safety review · checked in', value: 18, subject: 'Safety review', measure: 'checked in' },
        { label: 'Safety review · quorum target', value: 25, subject: 'Safety review', measure: 'quorum target' },
      ],
    };
    await render(quorum);
    expect(host.querySelector('svg')).toBeNull();
    // Member-authored titles pass through; app-owned measures are translated.
    expect(host.querySelector('[aria-label="Fiesta Anual: 31 registraron asistencia · quórum requerido: 25"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Safety review: 18 registraron asistencia · quórum requerido: 25"]')).not.toBeNull();
    expect(host.textContent!.split('Fiesta Anual')).toHaveLength(2);
    expect(host.textContent).not.toContain('checked in');
  });
});
