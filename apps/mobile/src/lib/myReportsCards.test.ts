import { describe, expect, it, vi } from 'vitest';
import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';

import {
  addCustomToLayout, arrangeCards, buildMyReportCards, EMPTY_LAYOUT, materializeCustom, moveInLayout, myReportsCardCopy, normalizeLayout,
  removeCustomFromLayout, setHiddenInLayout, weekDays, type MyReportsInputs,
} from './myReportsCards';

// Record #13856, lines 1, 3 and 4: the website's My reports cards
// (src/views/NumbersView.jsx) from the same figures.
const NOW = new Date('2026-11-19T18:00:00Z'); // a Thursday
const inputs = (overrides: Partial<MyReportsInputs> = {}): MyReportsInputs => ({
  weekActions: [{ actionKind: 'vote', occurredAt: '2026-11-17T15:00:00Z' }, { actionKind: 'seed', occurredAt: '2026-11-18T15:00:00Z' }],
  votes: [
    { kind: 'ballot', title: 'Contract vote', cast: true, closed: false, quorum: { totalVotes: 30, quorumTarget: 40 } },
    { kind: 'ballot', title: 'Officer vote', cast: false, closed: true, quorum: { totalVotes: 52, quorumTarget: 40 } },
    { kind: 'pulse', title: 'Break room', cast: false, closed: false, quorum: null },
  ],
  cases: [{ status: 'active', caseType: 'Discipline' }, { status: 'resolved', caseType: 'Discipline' }, { status: 'resolved', caseType: 'Pay' }],
  lessons: [{ id: 'harassment', label: 'Harassment', steps: 4, completed: 4 }, { id: 'safety', label: 'Safety', steps: 4, completed: 1 }],
  workload: [{ createdAt: '2026-11-20T15:00:00Z', total: 7 }, { createdAt: '2026-11-10T15:00:00Z', total: null }, { createdAt: '2026-11-03T15:00:00Z', total: 3 }],
  union: {
    state: 'ready', privacyFloor: 25,
    wins: { withheld: false, months: [{ month: '2026-10', count: 2 }, { month: '2026-11', count: 1 }] },
    actions: { withheld: false, months: [{ month: '2026-11', count: 40 }] },
    outcomes: { withheld: false, rows: [{ outcome: 'upheld', count: 3 }, { outcome: 'settled', count: 1 }, { outcome: 'denied', count: 0 }] },
    chapters: { rows: [{ name: 'North', members: 120, openCases: 4 }, { name: 'Small', members: null, openCases: null }], openCasesWithheld: false },
  },
  ...overrides,
});
const build = (input = inputs(), language: 'en' | 'es' = 'en') => buildMyReportCards(input, language, language === 'es' ? 'es-US' : 'en-US', 'America/New_York', NOW);
const card = (key: string, input = inputs(), language: 'en' | 'es' = 'en') => build(input, language).cards.find((item) => item.key === key);

describe('the figure cards', () => {

  it('builds the five cards the phone lacked, then turnout and the three union panels, in the website order', () => {
    expect(build().cards.map((item) => item.key)).toEqual(['weekly', 'votes', 'actions', 'cases', 'learn', 'turnout', 'union-monthly', 'union-outcomes', 'union-chapters']);
  });

  it('counts the weekly goal and the week days as the website does, never a seed action', () => {
    expect(card('weekly')).toMatchObject({ big: '2/5', delta: '3 to go', tag: 'last 7 days' });
    expect(card('weekly')?.spark?.map((bar) => bar.valueText)).toEqual(['—', '✓', '—', '—', '—', '—', '—']);
    expect(weekDays([], NOW, 'America/New_York', ['M', 'T', 'W', 'T', 'F', 'S', 'S'])).toHaveLength(7);
  });

  it('draws the voting record, actions, issues and learning figures', () => {
    expect(card('votes')).toMatchObject({ big: '1 of 3', delta: '33%' });
    expect(card('votes')?.rows).toEqual([{ label: 'Votes', percent: 50, value: '1/2' }, { label: 'Pulses', percent: 0, value: '0/1' }]);
    expect(card('actions')).toMatchObject({ big: '1', tag: '7 days', sub: 'From your activity log', big7d: '1' });
    expect(card('cases')).toMatchObject({ big: '1 open', delta: '2 resolved', foot: '3 handled all time' });
    const labelled = buildMyReportCards(inputs(), 'es', 'es-US', 'America/New_York', NOW, (caseType) => (caseType === 'Pay' ? 'Salario' : caseType));
    expect(labelled.cards.find((item) => item.key === 'cases')?.rows?.map((row) => row.label)).toEqual(['Discipline', 'Salario']);
    expect(card('learn')).toMatchObject({ big: '63%' });
    expect(card('learn')?.rows?.map((row) => row.value)).toEqual(['✓', '25%']);
  });

  it('shows each vote against its quorum, in the quorum words of the website', () => {
    expect(card('turnout')?.rows).toEqual([
      { label: 'Contract vote · 30 of 40 votes needed for quorum', percent: 75, value: '75%' },
      { label: 'Officer vote · Quorum reached: 52 votes, 40 needed', percent: 100, value: '130%' },
    ]);
  });

  it('draws the union panels, and withholds a breakdown under the privacy floor', () => {
    expect(card('union-monthly')).toMatchObject({ big: '3', hasData: true });
    expect(card('union-outcomes')?.rows).toEqual([{ label: 'Upheld', percent: 75, value: '3' }, { label: 'Settled', percent: 25, value: '1' }]);
    expect(card('union-chapters')?.rows?.[1]).toMatchObject({ label: 'Small · — workers · — open issues', value: '—' });
    expect(card('union-chapters')?.foot).toContain('fewer than 25 people');
    const ready = inputs().union;
    if (ready?.state !== 'ready') throw new Error('fixture');
    const withheld = inputs({ union: { ...ready, outcomes: { withheld: true, rows: [] } } });
    expect(card('union-outcomes', withheld)).toMatchObject({ rows: null, foot: 'Part of this breakdown counts fewer than 25 people, so none of it is shown.' });
    expect(card('union-monthly', inputs({ union: { state: 'locked' } }))?.sub).toBe("Answer this quarter's worker survey to see your union's figures.");
    // Ledger 1702: a withheld series is left out and named; the other still shows, as on the website.
    const winsWithheld = inputs({ union: { ...ready, wins: { withheld: true, months: [] } } });
    expect(card('union-monthly', winsWithheld)).toMatchObject({ big: '40', delta: 'Actions 40', foot: 'Part of this breakdown counts fewer than 25 people, so none of it is shown.' });
    expect(card('union-monthly', winsWithheld)?.spark?.map((bar) => bar.valueText)).toEqual(['Actions 40']);
    expect(card('union-monthly')).toMatchObject({ delta: 'Wins 3 · Actions 40', foot: '' });
    const bothWithheld = inputs({ union: { ...ready, wins: { withheld: true, months: [] }, actions: { withheld: true, months: [] } } });
    expect(card('union-monthly', bothWithheld)).toMatchObject({ spark: null, big: '—' });
  });

  it('says a card is unavailable when its read failed, and leaves an empty record honest', () => {
    const failed = build(inputs({ weekActions: null, votes: null, cases: null, lessons: null, union: null }));
    expect(failed.cards.filter((item) => item.unavailable).map((item) => item.key))
      .toEqual(['weekly', 'votes', 'actions', 'cases', 'learn', 'turnout', 'union-monthly', 'union-outcomes', 'union-chapters']);
    expect(build(inputs({ votes: [], lessons: [] })).cards.map((item) => item.key)).not.toContain('votes');
  });

  it('speaks Spanish with the website words', () => {
    expect(card('weekly', inputs(), 'es')).toMatchObject({ title: 'Meta semanal', delta: 'faltan 3' });
    expect(card('cases', inputs(), 'es')).toMatchObject({ big: '1 abierto', delta: '2 resueltos' });
    expect(card('turnout', inputs(), 'es')?.rows?.[1]?.label).toBe('Officer vote · Quórum alcanzado: 52 votos, se necesitaban 40');
  });
});

describe('custom charts', () => {
  const copy = myReportsCardCopy('en');
  it('falls back to a shape the figures can fill, and takes the picked range for actions', () => {
    const { byMetric } = build();
    expect(materializeCustom({ id: 'c-1', metric: 'votes', kind: 'spark', range: 'recent' }, byMetric, copy)).toMatchObject({ spark: null, custom: true });
    expect(materializeCustom({ id: 'c-2', metric: 'actions', kind: 'spark', range: 'recent' }, byMetric, copy)).toMatchObject({ big: '1', tag: '7 days · custom', spark: null, rows: null });
    expect(materializeCustom({ id: 'c-3', metric: 'actions', kind: 'stat', range: 'ytd' }, byMetric, copy)).toMatchObject({ big: '1' });
    expect(materializeCustom({ id: 'c-4', metric: 'hours', kind: 'rows', range: 'all' }, byMetric, copy)?.spark).toHaveLength(2);
    expect(materializeCustom({ id: 'c-5', metric: 'votes', kind: 'stat', range: 'all' }, {}, copy)).toBeNull();
  });
});

describe('the saved layout', () => {
  const copy = myReportsCardCopy('en');
  it('reads only the website layout fields, keeping keys it does not draw', () => {
    expect(normalizeLayout({ order: ['weekly', 7, 'website-only'], hidden: ['cases'], custom: [{ id: 'c-1', metric: 'votes', kind: 'rows', range: 'all' }, { id: 'c-2', metric: 'cases', kind: 'rows', range: 'all' }] }))
      .toEqual({ order: ['weekly', 'website-only'], hidden: ['cases'], custom: [{ id: 'c-1', metric: 'votes', kind: 'rows', range: 'all' }] });
    expect(normalizeLayout(null)).toBeNull();
  });

  it('orders, hides, moves, adds and removes cards', () => {
    const built = build();
    let layout = setHiddenInLayout({ ...EMPTY_LAYOUT, order: ['cases', 'weekly'] }, 'learn', true);
    let arranged = arrangeCards(built, layout, copy);
    expect(arranged.visible.slice(0, 3).map((item) => item.key)).toEqual(['cases', 'weekly', 'votes']);
    expect(arranged.hidden.map((item) => item.key)).toEqual(['learn']);
    layout = moveInLayout(layout, arranged.all.map((item) => item.key), 'weekly', -1);
    expect(arrangeCards(built, layout, copy).all.slice(0, 2).map((item) => item.key)).toEqual(['weekly', 'cases']);
    expect(moveInLayout(layout, ['weekly'], 'weekly', -1)).toBe(layout);
    layout = addCustomToLayout(layout, { id: 'c-1', metric: 'votes', kind: 'rows', range: 'all' });
    arranged = arrangeCards(built, layout, copy);
    expect(arranged.all.at(-1)).toMatchObject({ key: 'c-1', custom: true, title: 'Votes record' });
    layout = removeCustomFromLayout(setHiddenInLayout(layout, 'c-1', true), 'c-1');
    expect(layout).toMatchObject({ hidden: ['learn'], custom: [] });
    expect(layout.order).not.toContain('c-1');
  });
});

// Record 15653: on an iPhone es-US wrote "nov 20, 2026".
it('dates each workload log day first in Spanish on an iPhone', () => {
  writeSpanishDatesAsAnIphone();
  try {
    expect(build(inputs(), 'es').byMetric.hours?.spark?.map((bar) => bar.label)).toEqual(['3 nov 2026', '20 nov 2026']);
    expect(build().byMetric.hours?.spark?.map((bar) => bar.label)).toEqual(['Nov 3, 2026', 'Nov 20, 2026']);
  } finally {
    vi.restoreAllMocks();
  }
});
