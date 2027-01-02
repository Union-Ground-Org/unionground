// Catch up on the website (area 3; the owner's look A,
// December 10, 2026): a Catch up button over
// Messages opens one card at a time in a panel. The same rules as the phone
// apps (apps/mobile/src/lib/catchUp.ts): the cards are the unread steward
// conversations, private two-person chats and unread channels, newest first. Keep
// unread writes nothing and moves on. Mark as read moves on only once its
// write succeeds; a failure keeps the card and the count, and the panel says
// why. The cards are fixed when the panel opens, so the refresh after each
// Mark as read never reshuffles them.

/** Unread steward conversations, private chats and channels. */
function isCatchUpItem(item) {
  return Boolean(item) && Number(item.unread) > 0 && ["conversation", "peer", "channel"].includes(item.sourceType);
}

/**
 * The cards to catch up on, newest first; a tie in time breaks on the card
 * key, so the order is stable. A channel's read cursor belongs to its space
 * (mark_chapter_space_read), so the threads of one space make one card, named
 * for the space, counting every thread's unread posts and showing the newest
 * thread: a card per thread would let one card's Mark as read undo another's
 * Keep unread.
 */
export function catchUpQueue(items, spaceNames = new Map()) {
  const cards = [];
  const bySpace = new Map();
  for (const item of (items || []).filter(isCatchUpItem)) {
    const space = item.sourceType === "channel" ? item.source?.space_id ?? item.source?.spaceId ?? null : null;
    if (!space) { cards.push(item); continue; }
    const group = bySpace.get(space);
    if (!group) {
      const card = { ...item, key: `space-${space}`, title: spaceNames.get(space) ?? item.title, unread: Number(item.unread) };
      bySpace.set(space, card);
      cards.push(card);
      continue;
    }
    group.unread += Number(item.unread);
    if ((item.timestamp || 0) > (group.timestamp || 0)) Object.assign(group, { timestamp: item.timestamp, time: item.time, preview: item.preview, source: item.source });
  }
  return cards.sort((left, right) => (right.timestamp || 0) - (left.timestamp || 0) || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
}

export function startCatchUp(items, spaceNames) {
  return { queue: catchUpQueue(items, spaceNames), position: 0, pending: null, failed: null, kept: 0, read: 0 };
}

/**
 * Bring the cards still to come up to date with what the person can read now: order and decisions stay, each undecided card shows its
 * conversation as it is now (a removed message no longer shows), and a card
 * whose conversation is gone, refused or read elsewhere leaves the stack. A
 * card whose Mark as read is on its way stays until its answer.
 *
 * While the channels could not all be read (keepChannels), a channel card is
 * either what this refresh shows, when it still shows something unread, or a
 * marker with no posts: what the reads that came back show always wins, and
 * nothing a good read could have removed (a post, a preview, a count) is kept
 * in place of it. The marker only says the channel may still have unread
 * posts; the panel says channels could not be read. A space
 * the good spaces read no longer lists is gone, not unread, and leaves.
 */
export function reconcileCatchUp(state, items, spaceNames, { keepChannels = false, spacesRead = false } = {}) {
  const now = new Map(catchUpQueue(items, spaceNames).map((card) => [card.key, card]));
  const decided = state.queue.slice(0, state.position);
  const ahead = state.queue.slice(state.position).flatMap((card) => {
    const current = now.get(card.key);
    if (current) return [current];
    const space = card.source?.space_id ?? card.source?.spaceId ?? null;
    const spaceGone = spacesRead && space && !spaceNames?.has(space);
    if (keepChannels && card.sourceType === "channel" && space && !spaceGone) {
      return [{ key: card.key, sourceType: card.sourceType, source: { space_id: space }, title: spaceNames?.get(space) ?? null, unread: card.unread, unrefreshed: true }];
    }
    // A card whose Mark as read is on its way stays until its answer, but keeps
    // only its key: its conversation has left what the person may read, so
    // none of its content shows.
    return card.key === state.pending ? [{ key: card.key, sourceType: card.sourceType, source: card.source, unread: card.unread, concealed: true }] : [];
  });
  const shown = (card) => (card ? JSON.stringify([card.key, card.title, card.preview, card.unread, card.timestamp]) : "");
  if (ahead.length === state.queue.length - state.position && ahead.every((card, index) => shown(card) === shown(state.queue[state.position + index]))) return state;
  const failed = state.failed && ahead.some((card) => card.key === state.failed) ? state.failed : null;
  // A failure whose card then left (read elsewhere, or no longer the person's
  // to read) is still said, with none of its content, until the next choice
  // (the phones' rule).
  return { ...state, queue: [...decided, ...ahead], failed, ...(state.failed && !failed ? { lostFailure: true } : {}) };
}

export function currentCard(state) {
  return state?.queue[state.position] ?? null;
}

/** Cards not yet decided, the current one included. */
export function cardsLeft(state) {
  return Math.max(0, (state?.queue.length ?? 0) - (state?.position ?? 0));
}

export function isCaughtUp(state) {
  return cardsLeft(state) === 0;
}

function advance(state, change) {
  return { ...state, ...change, position: state.position + 1, pending: null, failed: null, lostFailure: false };
}

/** Keep unread: nothing is written; the next card shows. Refused while a write is on its way. */
export function keepUnread(state) {
  if (state.pending || isCaughtUp(state)) return state;
  return advance(state, { kept: state.kept + 1 });
}

/** Mark as read was pressed for the current card. */
export function markReadStarted(state) {
  const card = currentCard(state);
  if (!card || state.pending) return state;
  return { ...state, pending: card.key, failed: null, lostFailure: false };
}

/** The write for `key` succeeded: the next card shows. */
export function markReadSucceeded(state, key) {
  if (state.pending !== key || currentCard(state)?.key !== key) return state;
  return advance(state, { read: state.read + 1 });
}

/** The write for `key` failed: the card stays, nothing is counted, and the panel says why. */
export function markReadFailed(state, key) {
  if (state.pending !== key) return state;
  return { ...state, pending: null, failed: key };
}

/** What Mark as read writes for a card: a steward conversation by its id, a channel by its space. */
export function catchUpTarget(card) {
  if (!card) return null;
  if (card.sourceType === "conversation") return { kind: "conversation", id: card.source?.id ?? null };
  if (card.sourceType === "peer") return { kind: "peer", id: card.source?.id ?? null };
  if (card.sourceType === "channel") return { kind: "channel", id: card.source?.space_id ?? card.source?.spaceId ?? null };
  return null;
}
