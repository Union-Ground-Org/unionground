// Preservation orders, "Search conversations". The server searches stored titles and member names
// (list_legal_hold_conversations, 25 rows a page by offset, ordered by
// updated_at desc, id). It sends no order key, so the typed search and a
// stored system-title search (systemTitleSearches) cannot be interleaved by
// recency here. Instead a page takes rows in the server's own order, the
// typed search first and then each stored-title search, 25 rows a page,
// never showing a conversation twice across pages.
import { systemTitleSearches } from "./systemLabels.js";

const HOLD_SEARCH_PAGE = 25;
// A page skips repeats and keeps calling until it is full or the searches end,
// at most four calls a click (LEDGER-1061). A page that reaches the limit with
// nothing new keeps "Next"; the page says why instead of "No matches".
const MAX_CALLS_PER_PAGE = 4;

export function holdSearchStart(query, t) {
  const typed = String(query ?? "").trim();
  return { searches: [typed, ...systemTitleSearches(typed, t)], index: 0, offset: 0, shown: [] };
}

// `load` is api.loadHoldConversations ({ search, cursor } -> { rows, nextCursor }).
// Returns the page's rows, the cursor for "Next" (null at the end) and whether a
// call failed. A failed call keeps the rows already loaded, and "Next" retries it.
export async function loadHoldSearchPage(load, cursor, pageSize = HOLD_SEARCH_PAGE) {
  const shown = new Set(cursor.shown);
  const rows = [];
  let { index, offset } = cursor;
  let failed = false;
  for (let calls = 0; rows.length < pageSize && index < cursor.searches.length && calls < MAX_CALLS_PER_PAGE; calls += 1) {
    let page;
    try {
      page = await load({ search: cursor.searches[index], cursor: offset || null });
    } catch {
      failed = true;
      break;
    }
    const fetched = Array.isArray(page?.rows) ? page.rows : [];
    let used = 0;
    let repeats = 0;
    for (const row of fetched) {
      if (rows.length >= pageSize) break;
      used += 1;
      if (shown.has(row.id)) {
        repeats += 1;
        continue;
      }
      shown.add(row.id);
      rows.push(row);
    }
    if (used < fetched.length) {
      // The page filled part-way through the server's page: resume after the rows used.
      offset += used;
    } else if (page?.nextCursor != null) {
      // The server's own "more". A page that skipped rows already shown keeps
      // filling, so it is never empty or short while rows remain. One that
      // skipped none (every single search) ends here, as on Main, and so does
      // an empty answer that still claims more.
      offset = page.nextCursor;
      if (!repeats) break;
    } else {
      index += 1;
      offset = 0;
    }
  }
  // A first page that loaded nothing before failing has nothing to continue:
  // Search runs it again. A later page keeps its place, so "Next" retries.
  const fresh = !cursor.index && !cursor.offset && !cursor.shown.length;
  const more = index < cursor.searches.length && !(failed && fresh && rows.length === 0);
  const nextCursor = more ? { searches: cursor.searches, index, offset, shown: [...shown] } : null;
  return { rows, nextCursor, failed };
}
