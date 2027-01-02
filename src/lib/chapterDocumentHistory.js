import { MemberApiError } from "./memberApiError.js";

const PAGE_SIZE = 25;
const quoteFilterValue = (value) => `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

// The existing Library snapshot can include authorized partner documents.
// This history walks only the selected chapter's published documents, as on
// the phone, and uses the same signed-in client and row policies as the Library.
export async function loadOlderChapterDocuments(client, chapterId, after, { staffAccess, signal }) {
  const at = quoteFilterValue(after.updated_at);
  let query = client.from("chapter_documents")
    .select("id,title,document_type,summary,body,version,status,updated_at")
    .eq("chapter_id", chapterId).eq("status", "published");
  // An account that can switch to staff should still get the member view
  // while wearing its member hat. The server still enforces container access.
  if (!staffAccess) query = query.eq("visibility", "chapter");
  const { data, error } = await query
    .or(`updated_at.lt.${at},and(updated_at.eq.${at},id.lt.${quoteFilterValue(after.id)})`)
    .order("updated_at", { ascending: false }).order("id", { ascending: false })
    .limit(PAGE_SIZE + 1).abortSignal(signal);
  if (error) throw new MemberApiError("Older chapter documents", error);
  if (!Array.isArray(data)) throw new Error("Older chapter documents unavailable");
  const rows = data.slice(0, PAGE_SIZE);
  return { rows, nextCursor: data.length > PAGE_SIZE ? rows.at(-1) : null };
}
