import { describe, expect, it } from 'vitest';

import { collectiveActionGoalSave, normalizeCollectiveActionGoalBreakdown, parseCollectiveActionGoal } from './collectiveActionGoal';

// BUG-UG-COLLECTIVE-ACTION-GOAL-FIXED-AT-100-20261111 (#8220).
describe('native collective action goal', () => {
  it('accepts only a whole number of people the server allows', () => {
    expect(parseCollectiveActionGoal('61')).toBe(61);
    expect(parseCollectiveActionGoal(' 250 ')).toBe(250);
    expect(parseCollectiveActionGoal('1000000')).toBe(1_000_000);
    for (const value of ['', ' ', '0', '-5', '6.5', '1e3', '1000001', '61 people', 'abc']) {
      expect(parseCollectiveActionGoal(value)).toBeNull();
    }
  });

  it('corrects only the goal, resending the action as it is', () => {
    expect(collectiveActionGoalSave({
      id: 'a-1', chapterId: 'harbor', kind: 'pledge', title: 'Safe staffing', summary: 'Sign by Friday.',
      status: 'published', startsAt: '2026-11-12T14:00:00Z', endsAt: null,
    }, 61)).toEqual({
      p_id: 'a-1', p_chapter_id: 'harbor', p_action_kind: 'pledge', p_title: 'Safe staffing', p_summary: 'Sign by Friday.',
      p_status: 'published', p_target_count: 61, p_starts_at: '2026-11-12T14:00:00Z', p_ends_at: null,
    });
  });

  // The create form's goal and the editor's Change goal are executed in
  // features/mi1/collectiveActionGoal.screen.test.tsx (#8319).
});

describe('private collective-action goal dimensions', () => {
  const payload = (byShift: unknown[], byClassification: unknown[] = []) => ({
    actionId: 'action-1', targetCount: 100, participantCount: 49, byShift, byClassification,
  });

  it.each([0, 1, 24])('hides the entire dimension with a legacy group of %i, including its larger peer', (small) => {
    const value = normalizeCollectiveActionGoalBreakdown(payload([
      { label: 'Day', count: small, suppressed: false }, { label: 'Night', count: 25, suppressed: false },
    ]), 'action-1');
    expect(value.participantCount).toBe(49);
    expect(value.byShift).toEqual([
      { label: 'Day', count: null, suppressed: true }, { label: 'Night', count: null, suppressed: true },
    ]);
  });

  it.each([25, 26, 100])('keeps an unsuppressed group of %i visible', (count) => {
    expect(normalizeCollectiveActionGoalBreakdown(payload([{ label: 'Day', count, suppressed: false }]), 'action-1').byShift)
      .toEqual([{ label: 'Day', count, suppressed: false }]);
  });

  it('keeps the dimensions independent, retains Not shared, and honors the server suppression flag', () => {
    const result = normalizeCollectiveActionGoalBreakdown(payload([
      { label: null, count: null, suppressed: true }, { label: 'Night', count: 40, suppressed: false },
    ], [{ label: 'Technician', count: 25, suppressed: false }]), 'action-1');
    expect(result.byShift.map(row => row.count)).toEqual([null, null]);
    expect(result.byShift[0]?.label).toBeNull();
    expect(result.byClassification[0]?.count).toBe(25);
  });

  it('honors suppression caused by a group beyond the server display limit', () => {
    const rows = Array.from({ length: 50 }, (_, index) => ({ label: `Shift ${index}`, count: null, suppressed: true }));
    expect(normalizeCollectiveActionGoalBreakdown(payload(rows), 'action-1').byShift)
      .toEqual(rows);
  });

  it('preserves a real empty result', () => {
    expect(normalizeCollectiveActionGoalBreakdown({ ...payload([]), participantCount: 0 }, 'action-1'))
      .toMatchObject({ participantCount: 0, byShift: [], byClassification: [] });
  });

  it.each([
    null, {}, { ...payload([]), actionId: 'another-action' }, { ...payload([]), participantCount: null },
    { ...payload([]), targetCount: '100' }, { ...payload([]), byShift: null },
    payload([null]), payload([{ label: 'Day', count: -1 }]), payload([{ label: 5, count: 30 }]),
  ])('refuses an unverified response instead of inventing zero: %j', (value) => {
    expect(() => normalizeCollectiveActionGoalBreakdown(value, 'action-1')).toThrow(/could not be verified/);
  });
});
