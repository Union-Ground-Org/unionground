// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leadershipPulse, leadershipPulseForDisplay } from '../lib/leadershipPulse';
import { memberPollCard } from '../lib/memberPulse';
import { pulsePalette } from '../theme/pulsePalette';
import type { PulseCard } from '../lib/pulseCatalog';
import { resolveTheme } from '../theme/tokens';

// Record #12818 (ios-advisor-024, android-advisor-046, android-advisor-048):
// the chapter health portfolio drew 71 as a 94% bar because every bar scaled
// to the top chapter, and every bar was one green whatever its band. Drive the
// real renderer with a View host that keeps each style, and read the fills.
const runtime = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', dark: false }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: runtime.language, dashboard: null }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', runtime.dark) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true, reduceMotionKnown: () => true }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: ({ children }: { children?: unknown }) => children, useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('react-native', async () => {
  const h = (await import('react')).createElement;
  const flat = (style: unknown): Record<string, unknown> => Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : (style && typeof style === 'object' ? style as Record<string, unknown> : {});
  const view = ({ children, accessibilityLabel, accessibilityRole, style }: { children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string; style?: unknown }) =>
    h('div', { 'aria-label': accessibilityLabel, 'data-role': accessibilityRole, 'data-width': String(flat(style).width ?? ''), 'data-fill': String(flat(style).backgroundColor ?? '') }, children);
  const text = ({ children }: { children?: ReactNode }) => h('div', null, children);
  return {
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

import { PulseCatalogCard } from './PulseCatalog';

let root: Root, host: HTMLDivElement;
const date = new Date('2026-12-07T12:00:00-05:00');
const floors = { privacy: 25, chapterHealth: 25 };
const chapter = (chapterName: string, score: number, measuredOn = '2026-12-01') => ({ chapterName, memberCount: 50, cohortProtected: false, measuredOn, score });

function healthCard(rows: ReturnType<typeof chapter>[]): PulseCard {
  const pulse = leadershipPulseForDisplay(leadershipPulse('advisor', { floors, health: { data: rows, error: null } }, date), runtime.language);
  return pulse!.cards.find((card) => card.id === 'health')!;
}

/** Each bar's fill: the element whose width is a percentage. */
function fills(): { width: string; color: string }[] {
  return [...host.querySelectorAll('div[data-width$="%"]')].map((node) => ({ width: node.getAttribute('data-width')!, color: node.getAttribute('data-fill')! }));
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

describe('campaign health portfolio bars (#12818)', () => {
  it('draws each score on a true 0-100 track in its band colour', async () => {
    const card = healthCard([chapter('Alder Falls', 76), chapter('Birch Hollow', 71), chapter('Cedar Ridge', 40), chapter('Dogwood', 90)]);
    expect(card.healthScores).toBe(true);
    await act(async () => { root.render(createElement(PulseCatalogCard, { card, onOpen: () => undefined })); });
    const tiers = pulsePalette(resolveTheme('union-ground', false)).tiers;
    // 71 fills 71% of the track, not 71/90 of it; each fill takes its band.
    const byWidth = (a: { width: string }, b: { width: string }) => parseFloat(a.width) - parseFloat(b.width);
    expect(fills().sort(byWidth)).toEqual([
      { width: '40%', color: tiers[1] },
      { width: '71%', color: tiers[3] },
      { width: '76%', color: tiers[3] },
      { width: '90%', color: tiers[4] },
    ]);
  });

  it('says a shared measurement day once under the title, not on every row, in both languages', async () => {
    const card = healthCard([chapter('Alder Falls', 76), chapter('Birch Hollow', 71)]);
    expect(card.subtitle).toBe('Latest measurement for each campaign shown · measured Dec 1, 2026');
    expect(card.rows.map((row) => row.label).sort()).toEqual(['Alder Falls · Healthy', 'Birch Hollow · Healthy']);
    runtime.language = 'es';
    expect(healthCard([chapter('Alder Falls', 76), chapter('Birch Hollow', 71)]).subtitle).toMatch(/· medición del /);
    // Different days stay on their rows.
    runtime.language = 'en';
    const mixed = healthCard([chapter('Alder Falls', 76), chapter('Birch Hollow', 71, '2026-11-24')]);
    expect(mixed.subtitle).toBeUndefined();
    expect(mixed.rows.map((row) => row.label)).toContain('Birch Hollow · Healthy · Nov 24, 2026');
  });
});

describe('campaign poll bars (#12818, ios-member-178)', () => {
  it('draws each option as its share of the votes cast, not against the leading option', async () => {
    const long = (label: string) => `${label} evening after the regular shift change`;
    const card = memberPollCard({ question: 'Meeting night', options: [{ label: long('Tuesday'), votes: 34 }, { label: long('Wednesday'), votes: 30 }, { label: long('Thursday'), votes: 22 }], mine: null }, 'ready');
    expect(card.partsOfTotal).toBe(true);
    await act(async () => { root.render(createElement(PulseCatalogCard, { card, onOpen: () => undefined })); });
    const widths = fills().map((fill) => parseFloat(fill.width)).sort((a, b) => b - a);
    expect(widths).toHaveLength(3);
    expect(widths[0]).toBeCloseTo(34 / 86 * 100, 5);
    expect(widths[1]).toBeCloseTo(30 / 86 * 100, 5);
    expect(widths[2]).toBeCloseTo(22 / 86 * 100, 5);
  });
});
