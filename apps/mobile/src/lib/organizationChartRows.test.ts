import { describe, expect, it } from 'vitest';

import { buildOrganizationChartForest } from '../../../../src/features/organizationIntelligence/model.js';
import {
  organizationChartColumns,
  organizationChartFocusTarget,
  organizationChartForest,
  organizationChartLevel,
  type OrganizationChartNode,
} from './organizationChartRows';

const node = (id: string, label: string, nodeKind = 'team'): OrganizationChartNode => ({ id, label, nodeKind });
const forest: OrganizationChartNode[] = [
  { ...node('a', 'Agency of Labor', 'organization'), children: [
    { ...node('b', 'Public Services'), children: [node('c', 'Claims'), node('p', 'Dana Ortiz', 'person')] },
    node('d', 'Public Works'),
  ] },
  node('e', 'Statewide Union Council', 'organization'),
];

// Record 12818 (option B as drawn): the phone's organization charts open as the
// website's card grid; a unit's chart is one tap away, with a breadcrumb of
// where it sits.
describe('organization chart card grid', () => {
  it('shows the top units first, each with how many units sit directly inside', () => {
    const top = organizationChartLevel(forest, []);
    expect(top.crumbs).toEqual([]);
    expect(top.cards.map((card) => [card.label, card.inside, card.level, card.parentLabel])).toEqual([
      ['Agency of Labor', 2, 1, null], ['Statewide Union Council', 0, 1, null],
    ]);
  });

  it('opens a unit: its breadcrumb and its own units as cards, each knowing the unit above it', () => {
    const open = organizationChartLevel(forest, ['a', 'b']);
    expect(open.crumbs).toEqual(['Agency of Labor', 'Public Services']);
    expect(open.cards.map((card) => [card.label, card.level, card.parentLabel])).toEqual([
      ['Claims', 3, 'Public Services'], ['Dana Ortiz', 3, 'Public Services'],
    ]);
  });

  it('drops path ids that no longer exist, keeping what was found', () => {
    expect(organizationChartLevel(forest, ['a', 'gone', 'b'])).toMatchObject({ path: ['a'], crumbs: ['Agency of Labor'] });
  });

  it('keeps a node the forest misses as a top unit, once', () => {
    const tree: OrganizationChartNode[] = [{ ...node('a', 'Board'), children: [node('b', 'Campaign chair', 'person')] }];
    const all = organizationChartForest(tree, [node('a', 'Board'), node('b', 'Campaign chair', 'person'), node('x', 'Orphan unit')]);
    expect(organizationChartLevel(all, []).cards.map((card) => card.label)).toEqual(['Board', 'Orphan unit']);
  });

  it('draws two cards to a row near the top and one full-width card from the third level down', () => {
    expect([1, 2, 3, 6].map(organizationChartColumns)).toEqual([2, 2, 1, 1]);
  });

  it('reads the shared model forest for one chart kind', () => {
    const snapshot = { chartNodes: [
      { id: '11111111-1111-4111-8111-111111111111', chartKind: 'union', nodeKind: 'organization', label: 'Executive board', parentId: null, sortOrder: 0 },
      { id: '22222222-2222-4222-8222-222222222222', chartKind: 'union', nodeKind: 'person', label: 'Treasurer', parentId: '11111111-1111-4111-8111-111111111111', sortOrder: 1 },
    ] };
    const chart = buildOrganizationChartForest(snapshot);
    const union = organizationChartForest(chart.byKind.union ?? [], chart.nodes.filter((item: { chartKind: string }) => item.chartKind === 'union'));
    expect(organizationChartLevel(union, []).cards.map((card) => `${card.label}:${card.inside}`)).toEqual(['Executive board:1']);
    expect(organizationChartLevel(union, ['11111111-1111-4111-8111-111111111111']).cards.map((card) => `${card.label}:${card.parentLabel}`)).toEqual(['Treasurer:Executive board']);
  });

  it('moves screen-reader focus to the breadcrumb inside a unit and to the first card at the top (ledger 1433)', () => {
    expect(organizationChartFocusTarget(organizationChartLevel(forest, ['a']))).toBe('breadcrumb');
    expect(organizationChartFocusTarget(organizationChartLevel(forest, []))).toBe('first-card');
    expect(organizationChartFocusTarget({ crumbs: [], cards: [] })).toBeNull();
  });
});
