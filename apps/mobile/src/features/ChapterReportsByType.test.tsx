// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { resolveTheme } from '../theme/tokens';

// #13433: the chapter desk's reports by type on the phone's Be heard screen,
// from the server's counts, for a steward or coordinator wearing that role.

const server = vi.hoisted(() => ({ reads: 0, fail: false, rows: [] as { key: string; label: string; value: number }[] }));
vi.mock('../services/beHeard', () => ({
  loadChapterIntakeByType: async () => {
    server.reads += 1;
    if (server.fail) throw Object.assign(new Error('permission denied'), { code: '42501' });
    return server.rows;
  },
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', false) }));
vi.mock('../lib/useChartArrival', () => ({ useChartArrival: () => ({ ref: { current: null }, elapsed: null }) }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: 'en', t: (text: string) => text, catalogLabel: (text: string) => (text === 'Safety' ? 'Seguridad' : text) }) }));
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
  Line: () => null,
  Rect: ({ strokeDasharray }: { strokeDasharray?: string }) => createElement('rect', { 'data-hidden': strokeDasharray ? 'yes' : undefined }),
  Polyline: () => createElement('polyline'),
  Text: ({ children }: { children?: ReactNode }) => createElement('text', null, children),
}));
vi.mock('../components/ui', () => ({
  Body: ({ children }: { children?: ReactNode }) => createElement('p', null, children),
  Card: ({ children }: { children?: ReactNode }) => createElement('section', null, children),
  Heading: ({ children }: { children?: ReactNode }) => createElement('h3', null, children),
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => createElement('button', { onClick: onPress }, label),
}));

// #14158 (AS4): the group step under the chart; its own test is StewardEscalationCards.test.tsx.
vi.mock('./StewardEscalationCards', () => ({
  GroupStepProposals: ({ types }: { types: readonly { label: string }[] }) => createElement('aside', null, types.map((type) => type.label).join('|')),
}));

const { ChapterReportsByType, showsChapterReportsByType } = await import('./ChapterReportsByType');

async function draw(refresh = '', groupStep = false) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => { root.render(<ChapterReportsByType refresh={refresh} groupStep={groupStep} />); });
  return { host, root };
}

beforeEach(() => {
  server.reads = 0;
  server.fail = false;
  server.rows = [
    { key: 'workplace_issue', label: 'Worksite issue', value: 240 },
    { key: 'question', label: 'Question', value: 60 },
    { key: 'safety', label: 'Safety', value: 7 },
    { key: 'app_feedback', label: 'App feedback', value: 0 },
    { key: 'other', label: 'Other', value: 30 },
  ];
});

it('shows only for a committee member or campaign lead wearing that role in the campaign', () => {
  expect(showsChapterReportsByType('steward', ['steward'])).toBe(true);
  expect(showsChapterReportsByType('coordinator', ['steward', 'coordinator'])).toBe(true);
  expect(showsChapterReportsByType('steward', [])).toBe(false);
  expect(showsChapterReportsByType('advisor', ['advisor'])).toBe(false);
  expect(showsChapterReportsByType('admin', ['steward'])).toBe(false);
  expect(showsChapterReportsByType(null, ['steward'])).toBe(false);
});

it('draws every counted report by type, with a type under 25 Hidden and a type with none left out', async () => {
  const { host, root } = await draw();
  expect(server.reads).toBe(1);
  expect(host.querySelectorAll('rect:not([data-hidden])')).toHaveLength(3);
  expect(host.querySelectorAll('rect[data-hidden]')).toHaveLength(1);
  expect(host.textContent).toContain('Seguridad — Hidden: fewer than 25, to protect a small group.');
  expect(host.textContent).not.toContain('App feedback');
  // 240 + 60 of the 330 shown: past the 80% that names the leaders.
  expect(host.querySelector('[role=img]')?.getAttribute('aria-label')).toContain('Worksite issue and Question make up 91% of the reports shown.');
  await act(async () => { root.unmount(); });
});

it('keeps the historical App feedback label when the campaign has enough reports to show', async () => {
  server.rows = [{ key: 'app_feedback', label: 'App feedback', value: 25 }];
  const { host, root } = await draw();
  expect(host.textContent).toContain('App feedback');
  await act(async () => { root.unmount(); });
});

it('offers a committee member the group step for the types shown, never a Hidden one, and nobody else', async () => {
  const steward = await draw('', true);
  expect(steward.host.querySelector('aside')?.textContent).toBe('Worksite issue|Question|Other');
  await act(async () => { steward.root.unmount(); });
  const other = await draw();
  expect(other.host.querySelector('aside')).toBeNull();
  await act(async () => { other.root.unmount(); });
  server.fail = true;
  const failed = await draw('', true);
  expect(failed.host.querySelector('aside')).toBeNull();
  await act(async () => { failed.root.unmount(); });
});

it('says when the counts could not load, and Try again reads them again', async () => {
  server.fail = true;
  const { host, root } = await draw();
  expect(host.textContent).toContain('This chart could not be loaded.');
  expect(host.querySelector('[role=img]')).toBeNull();
  server.fail = false;
  await act(async () => { host.querySelector('button')!.click(); });
  expect(server.reads).toBe(2);
  expect(host.textContent).not.toContain('This chart could not be loaded.');
  expect(host.querySelector('[role=img]')).not.toBeNull();
  await act(async () => { root.unmount(); });
});

it('reads the counts again when a report is sent', async () => {
  const { root } = await draw('a');
  await act(async () => { root.render(<ChapterReportsByType refresh="a|b" />); });
  expect(server.reads).toBe(2);
  await act(async () => { root.unmount(); });
});
