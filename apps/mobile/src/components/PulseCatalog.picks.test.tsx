// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leadershipPulse, leadershipPulseForDisplay } from '../lib/leadershipPulse';
import { pulseShape, type PulseCard } from '../lib/pulseCatalog';
import { resolveTheme } from '../theme/tokens';

// How the Pulse cards are drawn (record #12818).
// Drive the real card
// renderer and read what it draws.
const runtime = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', dark: false }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: runtime.language, dashboard: null }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', runtime.dark) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true, reduceMotionKnown: () => true }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: ({ children }: { children?: unknown }) => children, useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('react-native', async () => {
  const h = (await import('react')).createElement;
  const flat = (style: unknown): Record<string, unknown> => Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : (style && typeof style === 'object' ? style as Record<string, unknown> : {});
  const view = ({ children, accessibilityLabel, accessibilityRole, style, testID }: { children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string; style?: unknown; testID?: string }) =>
    h('div', { 'aria-label': accessibilityLabel, 'data-role': accessibilityRole, 'data-testid': testID, 'data-gap': String(flat(style).gap ?? ''), 'data-width': String(flat(style).width ?? ''), 'data-fill': String(flat(style).backgroundColor ?? '') }, children);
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
    Button: ({ label, onPress, variant }: { label: string; onPress: () => void; variant?: string }) => h('button', { onClick: onPress, 'data-variant': variant }, label),
  };
});

vi.mock('./StatusPill', async () => {
  const h = (await import('react')).createElement;
  return { StatusPill: ({ label, tone }: { label: string; tone?: string }) => h('span', { 'data-tone': tone }, label) };
});

import { PulseCatalogCard } from './PulseCatalog';

let root: Root, host: HTMLDivElement;
const date = new Date('2026-12-07T12:00:00-05:00');
const health = (): PulseCard => leadershipPulseForDisplay(leadershipPulse('advisor', { floors: { privacy: 25, chapterHealth: 25 }, health: { data: [
  { chapterName: 'Alder Falls', memberCount: 50, cohortProtected: false, measuredOn: '2026-12-01', score: 76 },
  { chapterName: 'Birch Hollow', memberCount: 50, cohortProtected: false, measuredOn: '2026-12-01', score: 40 },
], error: null } }, date), runtime.language)!.cards.find((card) => card.id === 'health')!;
const week: PulseCard = {
  id: 'week', title: 'Your week', category: 'chapter', period: 'This week', separateMeasures: true, countedFrom: '', notCounted: '',
  rows: [{ label: 'Actions this week', value: 3 }, { label: 'Week streak', value: 6 }, { label: 'Confirmed points', value: 454 }, { label: 'Actions this year', value: 41 }],
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  runtime.language = 'en';
  runtime.dark = false;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe('the Pulse picks of December 10, 2026 (#12818)', () => {
  it('lists figures of different measures by name and draws no chart (item 14 A)', async () => {
    expect(pulseShape(week)).toBe('list');
    expect(pulseShape({ ...week, rows: week.rows.slice(0, 1) })).toBe('figure');
    expect(pulseShape({ ...week, separateMeasures: undefined })).not.toBe('list');
    await act(async () => { root.render(createElement(PulseCatalogCard, { card: week, onOpen: () => undefined })); });
    expect(host.querySelector('svg')).toBeNull();
    expect(host.querySelectorAll('div[data-width$="%"]:not([data-fill=""])')).toHaveLength(0);
    expect([...host.querySelectorAll('div[aria-label]')].map((node) => node.getAttribute('aria-label'))).toEqual(expect.arrayContaining(['Actions this week: 3', 'Week streak: 6', 'Confirmed points: 454', 'Actions this year: 41']));
  });

  it('puts the five-band key inside a health card, each band with its range (item 5 A)', async () => {
    await act(async () => { root.render(createElement(PulseCatalogCard, { card: health(), onOpen: () => undefined })); });
    const key = host.querySelector('div[data-testid="pulse-band-key"]');
    expect(key?.getAttribute('aria-label')).toBe('Critical 0–24, Concerning 25–44, Moderate 45–64, Healthy 65–84, Excellent 85–100');
    expect(key?.textContent).toBe('Critical0–24Concerning25–44Moderate45–64Healthy65–84Excellent85–100');
    runtime.language = 'es';
    await act(async () => { root.render(createElement(PulseCatalogCard, { card: health(), onOpen: () => undefined })); });
    expect(host.querySelector('div[data-testid="pulse-band-key"]')?.textContent).toContain('Crítico0–24');
  });

  it('draws a card action as a quiet text button in the card foot (item 6 A)', async () => {
    const onPress = vi.fn();
    await act(async () => { root.render(createElement(PulseCatalogCard, { card: week, onOpen: () => undefined, footerAction: { label: 'Load older weeks', onPress } })); });
    const button = [...host.querySelectorAll('button')].find((node) => node.textContent === 'Load older weeks')!;
    expect(button.getAttribute('data-variant')).toBe('quiet');
    await act(async () => { button.click(); });
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('sets bars 12 apart and a label 4 from its own bar (item 7 A)', async () => {
    await act(async () => { root.render(createElement(PulseCatalogCard, { card: health(), onOpen: () => undefined })); });
    const gaps = [...host.querySelectorAll('div[data-gap]')].map((node) => node.getAttribute('data-gap'));
    expect(gaps).toContain('12');
    expect(gaps).toContain('4');
    expect(gaps).not.toContain('6');
  });
});
