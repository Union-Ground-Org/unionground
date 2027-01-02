export const SPACE_ARCHIVE_PAGE_SIZE = 20;

export function moveDemoChapterSpace(product, space, archivedAt) {
  const source = archivedAt ? "spaces" : "archivedSpaces";
  const destination = archivedAt ? "archivedSpaces" : "spaces";
  const current = product?.[source]?.find((row) => row.id === space.id);
  if (!current || (current.archived_at ?? null) !== (space.archived_at ?? null)) return product;
  return { ...product,
    [source]: product[source].filter((row) => row !== current),
    [destination]: [{ ...current, archived_at: archivedAt }, ...(product[destination] ?? [])],
  };
}

export async function listArchivedChapterSpaces(client, chapterId, page) {
  if (!chapterId) throw new Error("Chapter required");
  const start = (page - 1) * SPACE_ARCHIVE_PAGE_SIZE;
  const { data, error } = await client.from("chapter_spaces")
    .select("id,chapter_id,name,name_es,archived_at")
    .eq("chapter_id", chapterId)
    .not("archived_at", "is", null)
    .order("archived_at", { ascending: false }).order("id")
    .range(start, start + SPACE_ARCHIVE_PAGE_SIZE);
  if (error || !Array.isArray(data)) throw error ?? new Error("Archive unavailable");
  return { spaces: data.slice(0, SPACE_ARCHIVE_PAGE_SIZE), hasMore: data.length > SPACE_ARCHIVE_PAGE_SIZE };
}

export async function restoreArchivedChapterSpace(client, chapterId, space) {
  if (!chapterId || space?.chapter_id !== chapterId || !space.id || !space.archived_at) {
    throw new Error("Archive entry unavailable");
  }
  // The table grants this column to current chapter staff. Its restrictive
  // MFA policy and statement locks apply to the update; the archive stamp
  // prevents a stale request restoring a later archive of the same space.
  const { data, error } = await client.from("chapter_spaces").update({ archived_at: null })
    .eq("chapter_id", chapterId).eq("id", space.id).eq("archived_at", space.archived_at)
    .select("id").maybeSingle();
  if (error || data?.id !== space.id) throw error ?? new Error("Archive entry no longer available");
  return data;
}
