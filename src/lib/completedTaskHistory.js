import { MemberApiError } from "./memberApiError.js";

const PAGE_SIZE = 25;
const quoteFilterValue = (value) => `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

// The active board has a separate 60-day window. This read uses the same
// chapter_tasks row policies and retrieves just the history row labels.
export async function loadCompletedTaskPage(client, chapterId, after, signal) {
  let query = client.from("chapter_tasks").select("id,title,done_at")
    .eq("chapter_id", chapterId).eq("status", "done").is("deleted_at", null).not("done_at", "is", null);
  if (after) {
    // Preserve the server's fractional seconds; Date would truncate the cursor.
    const at = quoteFilterValue(after.done_at);
    query = query.or(`done_at.lt.${at},and(done_at.eq.${at},id.lt.${quoteFilterValue(after.id)})`);
  }
  const { data, error } = await query.order("done_at", { ascending: false })
    .order("id", { ascending: false }).limit(PAGE_SIZE + 1).abortSignal(signal);
  if (error) throw new MemberApiError("Completed task history", error);
  if (!Array.isArray(data)) throw new Error("Completed task history unavailable");
  const rows = data.slice(0, PAGE_SIZE);
  return { rows, nextCursor: data.length > PAGE_SIZE ? rows.at(-1) : null };
}
