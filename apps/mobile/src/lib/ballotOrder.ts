// Tooling ledger 1154: the phone Voting list is in date order, not the order
// the ballots were seeded in. Open ballots come first, the one closing soonest
// at the top; closed ballots follow, the most recently closed first. A ballot
// with no readable date keeps its place after the dated ones of its group.
type DatedBallot = { closed: boolean; closesAt: string };

function closingTime(ballot: DatedBallot): number | null {
  const time = Date.parse(ballot.closesAt);
  return Number.isFinite(time) ? time : null;
}

export function ballotsInDateOrder<T extends DatedBallot>(ballots: readonly T[]): T[] {
  const byDate = (direction: 1 | -1) => (left: T, right: T) => {
    const a = closingTime(left), b = closingTime(right);
    if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
    return (a - b) * direction;
  };
  return [
    ...ballots.filter((ballot) => !ballot.closed).sort(byDate(1)),
    ...ballots.filter((ballot) => ballot.closed).sort(byDate(-1)),
  ];
}
