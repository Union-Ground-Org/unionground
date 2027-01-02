// Rounds of the
// same poll are grouped under the newest. One entry per poll title: the open
// round leads (or, with none open, the most recent closed one), and the
// earlier rounds sit under it, newest first.

const titleKey = (item) => String(item?.title ?? "").normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase();
const closesMs = (item) => {
  const ms = Date.parse(item?.closesAt ?? "");
  return Number.isFinite(ms) ? ms : -Infinity;
};
const newestFirst = (a, b) => closesMs(b) - closesMs(a);

/**
 * @template {{ id: string, title?: string, closed?: boolean, closesAt?: string | null }} T
 * @param {T[]} polls the member's polls, in the order the page lists them
 * @returns {{ lead: T, earlier: T[] }[]} one group per title, in the order each title first appears
 */
export function groupPollRounds(polls) {
  const groups = new Map();
  for (const poll of polls ?? []) {
    const key = titleKey(poll);
    // A poll with no title is never merged with another.
    const slot = key ? key : `\u0000${poll.id}`;
    if (!groups.has(slot)) groups.set(slot, []);
    groups.get(slot).push(poll);
  }
  // Only closed rounds fold: a round still open keeps its own card, so it can
  // still be answered (two open rounds of one title are rare).
  return [...groups.values()].flatMap((rounds) => {
    const open = rounds.filter((round) => !round.closed).sort(newestFirst);
    const closed = rounds.filter((round) => round.closed).sort(newestFirst);
    const lead = open[0] ?? closed[0];
    return [
      { lead, earlier: closed.filter((round) => round !== lead) },
      ...open.slice(1).map((round) => ({ lead: round, earlier: [] })),
    ];
  });
}
