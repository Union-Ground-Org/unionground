// @vitest-environment jsdom
// Tooling ledger 1494: My work and Search draw their rows through one shared
// part, the work row, and the part has its Kit entry (standards list 2.16, S1).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';
import { render, type Rendered } from '../testing/reactNativeStandIn';

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name }: { name: string }) => h('i', { 'data-icon': name }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./Text', () => ({
  Text: ({ numberOfLines, children }: { numberOfLines?: number; children?: ReactNode }) => h('span', { 'data-lines': numberOfLines === undefined ? 'none' : String(numberOfLines) }, children),
}));
vi.mock('./StatusPill', () => ({ StatusPill: ({ label }: { label: string }) => h('b', null, label) }));
const { workRowStyles } = await import('./WorkRow');
const { SearchResultRow } = await import('./SearchResultRow');
const kit = await import('../testing/workRowStories');

const source = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

let mounted: Rendered | undefined;
afterEach(async () => { await mounted?.unmount(); mounted = undefined; });

describe('the work row’s Kit entry', () => {

  const stories = { Task: kit.Task, CaseWithStage: kit.CaseWithStage, Done: kit.Done, NoGreyLine: kit.NoGreyLine, LargeTextWraps: kit.LargeTextWraps, OneList: kit.OneList };
  it.each(Object.entries(stories))('draws the %s story with every row’s words', async (_name, story) => {
    mounted = await render(story.render(story.args));
    for (const row of story.args.rows) {
      expect(mounted.container.textContent).toContain(row.title);
      if (row.meta) expect(mounted.container.textContent).toContain(row.meta);
      if (row.stage) expect(mounted.container.textContent).toContain(row.stage.step);
    }
    expect(mounted.container.querySelectorAll('[data-icon="chevron-forward"]').length).toBe(story.args.rows.filter((row) => row.opens).length);
  });
});

describe('one row for My work and Search', () => {
  it('keeps the row exactly as My work drew it', () => {
    expect(workRowStyles.lead).toMatchObject({ width: 48, minHeight: 48 });
    expect(workRowStyles.kindMark).toMatchObject({ width: 24, height: 24, borderRadius: 6 });
    expect(workRowStyles.kindMarkText).toMatchObject({ fontSize: 12, lineHeight: 16 });
    expect(workRowStyles.rowTitle).toMatchObject({ fontSize: 15, lineHeight: 20 });
    expect(workRowStyles.rowMeta).toMatchObject({ fontSize: 13, lineHeight: 18 });
    expect(workRowStyles.rowTitleDone).toEqual({ textDecorationLine: 'line-through' });
  });

  it.each(['../features/MyWorkList.tsx', './SearchResultRow.tsx'])('%s draws through the shared part and keeps no copy of its styles', (path) => {
    const text = source(path);
    expect(text).toMatch(/from '(?:\.\.\/components|\.)\/WorkRow';/);
    for (const copied of ['kindMark:', 'rowBody:', 'rowTitle:', 'rowMeta:', 'rowEnd:']) expect(text).not.toContain(copied);
  });
});

// The #13735 reader's finding: no value means no line limit. Search keeps one
// line; the Kit's large-text story wraps, as My work does at large text sizes
// (myWorkListLargeText.screen.test.tsx).
describe('line limits', () => {
  const lines = (container: HTMLElement) => [...container.querySelectorAll('[data-lines]')].map((node) => node.getAttribute('data-lines'));

  it('keeps a Search result\u2019s title and grey line to one line each', async () => {
    mounted = await render(h(SearchResultRow, { mark: 'C', title: 'Overtime denied on the night shift', meta: 'GR-2026-92042 \u00b7 Issue', opens: true }));
    expect(lines(mounted.container).slice(-2)).toEqual(['1', '1']);
  });

  it('lets the Kit\u2019s large-text story wrap and keeps the others to one line', async () => {
    mounted = await render(kit.LargeTextWraps.render(kit.LargeTextWraps.args));
    expect(lines(mounted.container).slice(-2)).toEqual(['none', 'none']);
    await mounted.unmount();
    mounted = await render(kit.Task.render(kit.Task.args));
    const row = kit.Task.args.rows[0]!;
    const limit = (text: string | null | undefined) => [...mounted!.container.querySelectorAll('[data-lines]')].find((node) => node.textContent === text)?.getAttribute('data-lines');
    expect([limit(row.title), limit(row.meta)]).toEqual(['1', '1']);
  });
});
