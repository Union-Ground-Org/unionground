import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import { presentSearchRow, pressSearchRow, searchRowParts, type SearchRowItem } from './searchRowPresentation';
import { nativeUiText } from '../lib/nativeUiCopy';

function featureSearchSource(): string {
  const source = readFileSync(fileURLToPath(new URL('./LiveFeatureScreens.tsx', import.meta.url)), 'utf8');
  const start = source.indexOf('export function LiveSearchScreen()');
  return source.slice(start, source.indexOf('\nexport function', start + 1));
}

function featureSearchMap(): string {
  const live = featureSearchSource().replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
  return live.slice(live.indexOf('<SearchResultList>{results.map((item, index) => {')).replace(/\s+/g, ' ');
}

const casesRow: SearchRowItem = {
  id: 'c1',
  title: 'GR-2026-014 · Weingarten request',
  body: 'Issue · Step 2',
  href: '/issue/c1',
};

const hreflessRows: SearchRowItem[] = [
  { id: 'e1', title: 'Campaign meeting', body: 'Tue 7pm · Union Hall' },
  { id: 'f1', title: 'Committee intake', body: 'Submitted' },
  { id: 'r1', title: 'Weingarten rights', body: 'Ask for a committee member before an investigatory interview.' },
  { id: 'b1', title: 'Contract ratification', body: 'Closes Jul 21 · 64% turnout' },
];

describe('presentSearchRow', () => {
  it('makes a issues row pressable with a button role and its destination', () => {
    const row = presentSearchRow(casesRow);
    expect(row.kind).toBe('pressable');
    expect(row.accessibilityRole).toBe('button');
    expect(row.accessibilityLabel).toBe(casesRow.title);
    if (row.kind !== 'pressable') throw new Error('expected pressable');
    expect(row.href).toBe('/issue/c1');
  });

  it.each(hreflessRows)('keeps $title static so VoiceOver can still read the detail', (item) => {
    const row = presentSearchRow(item);
    expect(row.kind).toBe('static');
    expect(row.accessibilityRole).toBeUndefined();
    expect(row.accessibilityLabel).toContain(item.title);
    expect(row.accessibilityLabel).toContain(item.body);
    expect(row.accessibilityLabel).not.toBe(item.title);
  });
});

describe('pressSearchRow', () => {
  it('pushes the issues href and ignores a hrefless row in the same fixture pair', () => {
    const push = vi.fn();
    const cases = presentSearchRow(casesRow);
    const events = presentSearchRow(hreflessRows[0]!);

    pressSearchRow(cases, push);
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith('/issue/c1');

    pressSearchRow(events, push);
    expect(push).toHaveBeenCalledTimes(1);
  });
});

describe('SearchFeature hosts the helper directly', () => {
  it('draws every result in one list, the issues row as Pressable and a hrefless row as View, with no extra handler wrapper', () => {
    const map = featureSearchMap();
    expect(map).toContain('<SearchResultList>{results.map((item, index) => {');
    expect(map).toContain('const row = presentSearchRow(item, parts.spoken);');
    expect(map).toContain("if (row.kind === 'pressable') { return ( <Pressable key={item.id} accessibilityRole={row.accessibilityRole} accessibilityLabel={row.accessibilityLabel} onPress={() => { void haptics.select(); pressSearchRow(row, open); }}");
    expect(map).toContain('return ( <View key={item.id} accessible accessibilityRole={row.accessibilityRole} accessibilityLabel={row.accessibilityLabel}');
    expect(map.match(/<Pressable/g)?.length).toBe(1);
    expect(map).not.toContain('accessibilityRole="button"');
    expect(map).not.toContain('onPress={() => { return;');
    // #12812 (item 1 B): no card per result; the title is never the number and subject run together.
    expect(map.slice(0, map.indexOf('</SearchResultList>'))).not.toContain('<Card');
    expect(featureSearchSource()).toContain('title: item.title,');
    expect(featureSearchSource()).not.toContain('title: `${item.reference} · ${item.title}`');
  });
});

// Record #12812 (android-admin-307, android-member-274, android-steward-317,
// ios-admin-096).
describe('searchRowParts', () => {
  const en = nativeUiText('en');
  const es = nativeUiText('es');
  const kase: SearchRowItem = { id: 'cases:1', scope: 'cases', title: 'Overtime denied on the night shift', reference: 'GR-2026-92042', body: 'Issue · In review', href: '/issue/1' };

  it('gives an issue its mark, its number once in the grey line, and says the number first', () => {
    expect(searchRowParts(kase, en, { type: 'Issue', step: 'In review' })).toEqual({
      mark: 'I',
      meta: 'GR-2026-92042 · Issue',
      spoken: 'Issue GR-2026-92042, Overtime denied on the night shift, Issue, In review',
    });
    expect(searchRowParts(kase, en, { type: 'Issue', step: 'In review' }).meta).not.toContain(kase.title);
  });

  it('names what every other result is, in the grey line and aloud', () => {
    expect(searchRowParts({ id: 'forms:1', scope: 'forms', title: 'Issue intake form', body: 'Submitted' }, en)).toEqual({ mark: 'F', meta: 'Form · Submitted', spoken: 'Form, Issue intake form, Submitted' });
    expect(searchRowParts({ id: 'events:1', scope: 'events', title: 'Issue training', body: 'Thu Dec 17' }, en)).toEqual({ mark: 'M', meta: 'Meeting · Thu Dec 17', spoken: 'Meeting, Issue training, Thu Dec 17' });
    expect(searchRowParts({ id: 'rights:1', scope: 'rights', title: 'Your right to a committee member', body: 'Ask for a committee member before an investigatory interview.' }, en)).toEqual({ mark: 'R', meta: 'Organizing rights', spoken: 'Organizing rights, Your right to a committee member' });
    expect(searchRowParts({ id: 'ballots:1', scope: 'ballots', title: 'Contract ratification', body: 'Closes Dec 18' }, en)).toEqual({ mark: 'V', meta: 'Vote · Closes Dec 18', spoken: 'Vote, Contract ratification, Closes Dec 18' });
  });

  // Record #14728: a tool row is a kind mark, the tool's name
  // and one grey line saying it is a tool; a screen reader hears the kind and
  // the name, and the whole row opens the tool.
  it('names a tool row in English and Spanish', () => {
    const tool: SearchRowItem = { id: 'tools:voting', scope: 'tools', title: 'Votes', body: '', href: '/feature/voting' };
    expect(searchRowParts(tool, en)).toEqual({ mark: 'T', meta: 'Tool', spoken: 'Tool, Votes' });
    expect(searchRowParts({ ...tool, title: 'Votación' }, es)).toEqual({ mark: 'H', meta: 'Herramienta', spoken: 'Herramienta, Votación' });
    expect(presentSearchRow(tool, 'Tool, Votes')).toEqual({ kind: 'pressable', href: '/feature/voting', accessibilityRole: 'button', accessibilityLabel: 'Tool, Votes' });
  });

  it('lists tools before every other kind, only while text is typed', () => {
    expect(featureSearchSource()).toContain('const results = needle ? [...tools, ...records] : records;');
    expect(featureSearchSource()).toContain("scope === 'all' ? matchingSearchTools(toolGroups, query,");
  });

  it('says the kinds in Spanish', () => {
    expect(searchRowParts(kase, es, { type: 'Asunto', step: 'En revisión' }).spoken).toBe('Asunto GR-2026-92042, Overtime denied on the night shift, Asunto, En revisión');
    expect(searchRowParts({ id: 'events:1', scope: 'events', title: 'Capacitación', body: 'jue 17 dic' }, es).meta).toBe('Reunión · jue 17 dic');
    expect(searchRowParts({ id: 'rights:1', scope: 'rights', title: 'Derecho', body: '' }, es)).toMatchObject({ mark: 'D', meta: 'Derechos de organización' });
  });

  it('gives the pressable row its whole spoken name', () => {
    const parts = searchRowParts(kase, en, { type: 'Issue', step: 'In review' });
    expect(presentSearchRow(kase, parts.spoken).accessibilityLabel).toBe(parts.spoken);
  });
});
