import { MemberApiError } from "./memberApiError.js";

const CHAPTER_THREAD_HISTORY_PAGE = 25;
const quoteFilterValue = (value) => `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

// May a window thread still come after the cursor in (created_at, id)
// descending order? Counted generously (to the millisecond, inclusive): an
// extra row only widens the read, a missing one could end the walk early.
function mayFollow(row, cursor) {
  if (!cursor) return true;
  const at = Date.parse(row.created_at);
  const bound = Date.parse(cursor.created_at);
  return !(Number.isFinite(at) && Number.isFinite(bound)) || at <= bound;
}

// Organize, Spaces shows the newest 200 threads, and the phone reads
// every thread of every open space. This walks every other thread with the
// same signed-in client and row policies, 25 at a time.
//
// A reply moves a thread's updated_at, so the walk orders by created_at and
// id, which never change, and leaves out the threads this visit's window
// already shows (`window`, frozen when the page loaded). Their ids stay out of
// the URL: each read asks for the page, one look-ahead row, and every window
// thread that can still come after the cursor, and drops those here, so one
// request always fills a page when one exists.
export async function loadOlderChapterThreads(client, { window, cursor = null }, { signal } = {}) {
  const shown = new Set(window.map((row) => row.id));
  const skipped = window.filter((row) => mayFollow(row, cursor)).length;
  let query = client.from("chapter_threads").select("*");
  if (cursor) {
    const at = quoteFilterValue(cursor.created_at);
    query = query.or(`created_at.lt.${at},and(created_at.eq.${at},id.lt.${quoteFilterValue(cursor.id)})`);
  }
  const { data, error } = await query
    .order("created_at", { ascending: false }).order("id", { ascending: false })
    .limit(CHAPTER_THREAD_HISTORY_PAGE + 1 + skipped).abortSignal(signal);
  if (error) throw new MemberApiError("Older chapter threads", error);
  if (!Array.isArray(data)) throw new Error("Older chapter threads unavailable");
  const older = data.filter((row) => !shown.has(row.id));
  const rows = older.slice(0, CHAPTER_THREAD_HISTORY_PAGE);
  const last = rows.at(-1);
  return {
    rows,
    nextCursor: older.length > CHAPTER_THREAD_HISTORY_PAGE && last ? { created_at: last.created_at, id: last.id } : null,
  };
}
