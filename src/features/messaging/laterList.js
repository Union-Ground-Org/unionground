// On the website the
// inbox's Saved filter becomes Later, with In progress, Archived and Completed
// as chips under it. The rules of the list, apart from its drawing.

export const LATER_PARTS = Object.freeze(["in_progress", "archived", "completed"]);

const PART_COUNT_KEYS = Object.freeze({ in_progress: "inProgress", archived: "archived", completed: "completed" });

// What each part offers on a row: the other two parts, then Remove. A row in
// In progress offers Complete and Archive; elsewhere the way back to In
// progress comes first.
export function laterRowMoves(part) {
  if (part === "in_progress") return ["completed", "archived"];
  if (part === "archived") return ["in_progress", "completed"];
  return ["in_progress", "archived"];
}

// The shared demo persona's Later writes: every visitor
// signs in as the same account, so a stored move or removal would change the
// tour's saved messages for every other visitor. They stay on the page, call
// no server function and say they are practice, as the archive does.
export const PRACTICE_LATER_WRITES = Object.freeze({
  setLaterStatus: async (savedId, status) => ({ id: savedId, status, practice: true }),
  removeLaterItem: async () => ({ removed: true, practice: true }),
});

// A count the server gave as a whole number of rows, or null when it could not
// be read; the chip then shows a dash, never a wrong figure.
export function laterCount(counts, part) {
  const value = counts?.[PART_COUNT_KEYS[part]];
  return Number.isInteger(value) && value >= 0 ? value : null;
}

// After a move or a removal the row leaves the part on screen, and the counts
// follow it, so the list and its chips never disagree.
export function afterLaterChange(state, savedId, from, to) {
  const items = state.items.filter((item) => item.id !== savedId);
  if (items.length === state.items.length) return state;
  const counts = state.counts ? { ...state.counts } : null;
  if (counts) {
    const fromKey = PART_COUNT_KEYS[from];
    if (Number.isInteger(counts[fromKey]) && counts[fromKey] > 0) counts[fromKey] -= 1;
    const toKey = to ? PART_COUNT_KEYS[to] : null;
    if (toKey && Number.isInteger(counts[toKey])) counts[toKey] += 1;
  }
  return { ...state, items, counts };
}

// One page appended after the rows already shown, with no row twice.
export function withLaterPage(state, page, { append = false } = {}) {
  const incoming = Array.isArray(page?.items) ? page.items : [];
  const kept = append ? state.items : [];
  const seen = new Set(kept.map((item) => item.id));
  return {
    ...state,
    items: [...kept, ...incoming.filter((item) => item?.id && !seen.has(item.id))],
    next: page?.next && page.next.id && page.next.savedAt ? page.next : null,
    counts: page?.counts ?? state.counts ?? null,
  };
}

// The row's first line in the reader's language when the source carries one.
export function laterFirstLine(item, lang) {
  if (lang === "es" && item?.firstLineEs) return item.firstLineEs;
  return item?.firstLine || "";
}
