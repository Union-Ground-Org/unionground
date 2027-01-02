// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pulseShape, type PulseCard } from '../lib/pulseCatalog';
import { chapterChartFigures } from '../services/pulseChapterCharts';
import { readyPulseCard } from '../services/pulseReadyCharts';
import { resolveTheme } from '../theme/tokens';

// #13551: the chapter charts drawn by the real card. Read what a person sees
// and what a screen reader says.
const runtime = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', dark: false }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: runtime.language, dashboard: null }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', runtime.dark) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true, reduceMotionKnown: () => true }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('react-native', async () => {
  const h = (await import('react')).createElement;
  const flat = (style: unknown): Record<string, unknown> => Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : (style && typeof style === 'object' ? style as Record<string, unknown> : {});
  const view = ({ children, accessibilityLabel, accessibilityRole, style }: { children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string; style?: unknown }) =>
    h('div', { 'aria-label': accessibilityLabel, 'data-role': accessibilityRole, 'data-width': String(flat(style).width ?? ''), 'data-fill': String(flat(style).backgroundColor ?? '') }, children);
  const text = ({ children }: { children?: ReactNode }) => h('div', null, children);
  return {
    View: view, Text: text, TextInput: text, ScrollView: text,
    Modal: ({ children }: { children?: ReactNode }) => h('div', { role: 'dialog' }, children),
    Pressable: ({ children, onPress, accessibilityLabel, accessibilityValue }: { children?: ReactNode; onPress: () => void; accessibilityLabel?: string; accessibilityValue?: { text: string } }) =>
      h('button', { onClick: onPress, 'aria-label': accessibilityLabel, 'aria-valuetext': accessibilityValue?.text }, children),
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
    Rect: ({ fill, strokeDasharray }: { fill?: string; strokeDasharray?: string }) => h('rect', { fill, 'data-dash': strokeDasharray }),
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
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  runtime.language = 'en'; runtime.dark = false;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

type Key = Parameters<typeof chapterChartFigures>[0];
function card(key: Key, payload: Record<string, unknown>, language: 'en' | 'es' = 'en'): PulseCard {
  const figures = chapterChartFigures(key, { state: 'ready', chapterId: 'c', ...payload }, 'c', language);
  if (!figures) throw new Error(`${key} did not read`);
  return { ...readyPulseCard(key, language, 'ready'), ...figures };
}
const draw = (value: PulseCard) => act(() => root.render(createElement(PulseCatalogCard, { card: value, onOpen: () => undefined })));
const labels = () => [...host.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label'));

const coverage = { covered: 1, total: 2, rows: [{ worksite: 'North shop', covered: true }, { worksite: 'South yard', covered: false, stewards: 0 }] };
const score = { days: 180, firstDay: '2026-06-04', lastDay: '2026-11-30', score: 36, parts: [['meeting_check_in', 30], ['qa_contribution', 25], ['event_rsvp', 15], ['poll_vote', 10], ['survey_response', 10], ['authorized_contact', 10]].map(([kind, most]) => ({ kind, most, points: 6 })) };

describe('the campaign charts on the card (#13551)', () => {
  it('keeps a hidden kind in its place as a dashed slot that says Hidden, never as zero', () => {
    const value: PulseCard = { ...readyPulseCard('ready:notice-reach', 'en', 'ready'), message: undefined, rows: [{ label: 'Meeting check-ins', value: 30 }, { label: 'Votes in polls and votes', value: 0, hidden: true }, { label: 'Surveys sent in', value: 33 }] };
    expect(pulseShape(value)).toBe('bars');
    draw(value);
    expect(labels()).toContain('Votes in polls and votes: Hidden');
    expect(labels()).toContain('Meeting check-ins: 30');
    expect(host.textContent).not.toContain('Votes in polls and ballots0');
    // One hidden figure alone is still a hidden slot, never the number zero.
    expect(pulseShape({ ...value, rows: [{ label: 'Votes', value: 0, hidden: true }] })).toBe('bars');
  });

  it('leads committee coverage with its headline and says which worksites have a committee member', () => {
    const value = card('ready:steward-coverage', coverage);
    expect(pulseShape(value)).toBe('list');
    draw(value);
    expect(host.querySelector('button')!.getAttribute('aria-label')).toBe('Committee coverage. 1 of 2 worksites. Expand details');
    expect(labels()).toEqual(expect.arrayContaining(['North shop: Has a committee member', 'South yard: No committee member']));
    expect(host.textContent).toContain('1of 2 worksites');
    // On an iPhone the card is one button: its value says the worksites too.
    expect(host.querySelector('button')!.getAttribute('aria-valuetext')).toContain('North shop: Has a committee member. South yard: No committee member');
    // A single worksite reads the same way.
    const one = card('ready:steward-coverage', { covered: 0, total: 1, rows: [{ worksite: 'North shop', covered: false, stewards: 0 }] });
    draw(one);
    expect(labels()).toContain('North shop: 0');
    // A worksite keeps the name people gave it, also where the app has a Spanish word for it.
    runtime.language = 'es';
    draw(card('ready:steward-coverage', { ...coverage, rows: [{ worksite: 'Training', covered: true }, coverage.rows[1]] }, 'es'));
    expect(labels()).toContain('Training: Tiene miembro del comité');
  });

  it('draws each part of the score against the most it can be, and the score alone when the parts are hidden', () => {
    draw(card('ready:engagement-score', score));
    expect(host.textContent).toContain('36of 100');
    expect(labels()).toContain('Meeting check-ins: 6 points · most possible 30');
    expect(host.querySelector('button')!.getAttribute('aria-valuetext')).toContain('Meeting check-ins: 6 points · most possible 30');
    draw(card('ready:engagement-score', { ...score, parts: null }, 'es'));
    expect(host.textContent).toContain('36de 100');
    expect(host.textContent).toContain('Lo que forma el índice está oculto para proteger a un grupo pequeño.');
  });
});
