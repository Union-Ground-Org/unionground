// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localizePulseHistoryCard, pulseHistoryCards } from '../lib/pulseHistory';
import { pulseShape, type PulseCard } from '../lib/pulseCatalog';
import { resolveTheme } from '../theme/tokens';

// Record #12818: the weekly check-in history drew twelve weeks as a stack of
// named bars and left a withheld week out (android-advisor-164,
// android-admin-162, ios-coordinator-205). Drive the real renderer and read
// what it draws.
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

import { PulseCatalogCard } from './PulseCatalog';

let root: Root, host: HTMLDivElement;
const point = (week: string, value: number | null, withheld = false) => ({ week, value, withheld, recorded: true });
const weeks = Array.from({ length: 12 }, (_, index) => new Date(Date.UTC(2026, 8, 14 + index * 7)).toISOString().slice(0, 10));
const historyCard = (withheldAt: number | null): PulseCard => pulseHistoryCards({
  locked: false, privacyFloor: 25, since: weeks[0], complete: true, weeks,
  series: [{ level: 'chapter', measure: 'meeting_checkins', direction: 'up', points: weeks.map((week, index) => index === withheldAt ? point(week, null, true) : point(week, 20 + index)) }],
})[0]!;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  runtime.language = 'en';
  runtime.dark = false;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe('weekly check-in history (#12818)', () => {
  it('stands on round numbers, with room for the newest figure above its column', async () => {
    const card = historyCard(null);
    await act(async () => { root.render(createElement(PulseCatalogCard, { card, onOpen: () => {} })); });
    // The newest week is 31: the old scale read 35 and 18.
    expect([...host.querySelectorAll('text')].map((node) => node.textContent)).toEqual(expect.arrayContaining(['0', '20', '40']));
  });
  it('says the note under a headline too: nothing inside the card can be reached on an iPhone (#14614)', async () => {
    const card = historyCard(3);
    await act(async () => { root.render(createElement(PulseCatalogCard, { card, onOpen: () => {} })); });
    expect(card.message).toBeTruthy();
    expect(host.querySelector('button')?.getAttribute('aria-valuetext')).toBe(card.message);
  });
  it('draws twelve columns, the withheld week as a dashed Hidden slot in its place', async () => {
    const card = historyCard(3);
    expect(pulseShape(card)).toBe('trend');
    await act(async () => { root.render(createElement(PulseCatalogCard, { card, onOpen: () => undefined })); });
    // Eleven drawn columns and one dashed slot: twelve weeks, as the period says.
    expect(host.querySelectorAll('path[data-d^="M"]')).toHaveLength(11);
    const slots = [...host.querySelectorAll('rect[data-dash]')];
    expect(slots).toHaveLength(1);
    expect(slots[0]!.getAttribute('fill')).toBe('none');
    const chart = host.querySelector('div[data-role="image"]')!.getAttribute('aria-label')!;
    expect(chart).toContain('Week of Oct 5, 2026: Hidden');
    expect(chart).not.toContain('Week of Oct 5, 2026: 0');
    // No named bars (each scaled to its peak) are drawn for a run of weeks.
    expect(host.querySelectorAll('div[data-width$="%"]:not([data-fill=""])')).toHaveLength(0);
  });

  it('never leads with a withheld newest week', async () => {
    await act(async () => { root.render(createElement(PulseCatalogCard, { card: historyCard(11), onOpen: () => undefined })); });
    expect(host.querySelector('button')!.getAttribute('aria-label')).toBe('Meeting check-ins by week. Expand chart');
  });

  // Tooling ledger 1696 (standards 2.11): the withheld week reads Hidden with
  // the small-group reason; one small group can hide a large week, so the note
  // never says the week had fewer people than the floor.
  it.each<['en' | 'es', string, string, RegExp]>([
    ['en', ': Hidden', '1 week was withheld to protect a small group.', /fewer than|Sin mostrar/],
    ['es', ': Oculto', 'Se ocultó 1 semana para proteger a un grupo pequeño.', /menos de|Sin mostrar|Hidden/],
  ])('names the withheld week and its reason in %s, shown and spoken', async (language, hidden, note, wrong) => {
    runtime.language = language;
    const card = language === 'es' ? localizePulseHistoryCard(historyCard(3), 'es') : historyCard(3);
    expect(card.message).toContain(note);
    await act(async () => { root.render(createElement(PulseCatalogCard, { card, onOpen: () => undefined })); });
    const chart = host.querySelector('div[data-role="image"]')!.getAttribute('aria-label')!;
    expect(chart).toContain(hidden);
    expect(chart).not.toMatch(wrong);
    expect(host.textContent).not.toMatch(wrong);
  });
});
