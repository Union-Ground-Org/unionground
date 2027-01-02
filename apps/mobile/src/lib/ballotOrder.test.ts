// Tooling ledger 1154: the phone Voting list is in date order.
import { describe, expect, it } from 'vitest';
import { ballotsInDateOrder } from './ballotOrder';

const ballot = (id: string, closesAt: string, closed: boolean) => ({ id, closesAt, closed });

describe('votes in date order', () => {
  it('puts open votes first, closing soonest, then closed votes, most recent first', () => {
    const ordered = ballotsInDateOrder([
      ballot('closed-old', '2026-09-01T15:00:00Z', true),
      ballot('open-late', '2026-12-20T15:00:00Z', false),
      ballot('closed-new', '2026-11-28T15:00:00Z', true),
      ballot('open-soon', '2026-12-08T15:00:00Z', false),
    ]);
    expect(ordered.map(({ id }) => id)).toEqual(['open-soon', 'open-late', 'closed-new', 'closed-old']);
  });

  it('keeps a vote with no readable date after the dated ones of its group, in its original order', () => {
    const ordered = ballotsInDateOrder([
      ballot('open-undated-a', 'not a date', false),
      ballot('open-dated', '2026-12-10T15:00:00Z', false),
      ballot('open-undated-b', '', false),
      ballot('closed-undated', 'unknown', true),
      ballot('closed-dated', '2026-10-10T15:00:00Z', true),
    ]);
    expect(ordered.map(({ id }) => id)).toEqual(['open-dated', 'open-undated-a', 'open-undated-b', 'closed-dated', 'closed-undated']);
  });

  it('does not change the list it is given', () => {
    const input = [ballot('b', '2026-12-10T15:00:00Z', false), ballot('a', '2026-12-09T15:00:00Z', false)];
    ballotsInDateOrder(input);
    expect(input.map(({ id }) => id)).toEqual(['b', 'a']);
  });
});
