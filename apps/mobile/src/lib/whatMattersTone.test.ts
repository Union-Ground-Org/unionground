import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { WhatMattersItem } from './whatMattersShared';
import { whatMattersTone } from './whatMattersTone';

// #12808: late is red, close is due, the rest stay calm (standards 2.8).
const caseSummary = { id: 'case-1', title: 'Shift cover', reference: 'GR-1', step: null } as never;
const task = (days: number, urgency: 'warning' | 'info'): WhatMattersItem => ({ kind: 'assigned_task', urgency, task: { id: 't', title: 'Call back' }, days, deadline: null, action: { kind: 'open_task', taskId: 't' } });

describe('whatMattersTone', () => {
  // The pairs the ranker produces (whatMattersNow.js): 'warning' only when
  // overdue, 'info' for every upcoming task (#13497).
  it('marks an overdue task late, one due today or tomorrow due, and a later one calm', () => {
    expect(whatMattersTone(task(-9, 'warning'))).toBe('danger');
    expect(whatMattersTone(task(0, 'info'))).toBe('due');
    expect(whatMattersTone(task(1, 'info'))).toBe('due');
    expect(whatMattersTone(task(2, 'info'))).toBe('calm');
  });

  it('keeps notices, votes and issues in progress calm', () => {
    expect(whatMattersTone({ kind: 'unread_notice', urgency: 'info', notice: { id: 'n', title: 'Welcome' }, unread: 1, action: { kind: 'open_notices' } })).toBe('calm');
    expect(whatMattersTone({ kind: 'case_in_progress', urgency: 'info', case: caseSummary, deadline: null, action: { kind: 'open_case', caseId: 'case-1' } })).toBe('calm');
  });
});

// #13497: the Home card turns its tone into the stripe colour, so an
// overdue assigned task draws statusDanger and one due today draws statusDue.
describe('Home card stripe colour', () => {
  const card = readFileSync(join(__dirname, '../features/home/WhatMattersNow.tsx'), 'utf8');
  it('maps danger to statusDanger, due to statusDue and the rest to the brand stripe', () => {
    expect(card).toContain('const tone = whatMattersTone(item);');
    expect(card).toContain("const accent = tone === 'danger' ? theme.statusDanger : tone === 'due' ? theme.statusDue : theme.primary;");
    expect(card).toContain('<Card hero={hero} accent={accent} style={styles.card}>');
  });
  it('gives an overdue task the danger stripe and a task due today the due stripe', () => {
    expect(whatMattersTone(task(-1, 'warning'))).toBe('danger');
    expect(whatMattersTone(task(0, 'info'))).toBe('due');
  });
});
