import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { boundedRows, cappedLimit } from "../../lib/boundedPage.js";
import { isPutAway } from "./blockedChannelPosts.js";
import { shownChannelPostsFilter } from "./channelBlocks.js";

const PAGE = 500;

// Read independently of the newest-post window, including quiet spaces and
// posts whose author account was removed. RLS remains authoritative.
export async function loadChannelUnreadTarget(client, spaceId, viewerId, blocks = null) {
  // A post by a person the reader blocked never becomes the unread one.
  // `blocks` is the page's list for this channel's chapter (blocksInChapter).
  const shown = shownChannelPostsFilter(blocks);
  const filterLocally = blocks?.people.length && !shown;
  let before = null;
  for (let page = 0; page < MAX_POST_PAGES; page += 1) {
    let query = client.from("chapter_thread_posts")
      // The block list may arrive before the mark is confirmed. Keep the facts needed then.
      .select("id,thread_id,body,author_id,created_at,chapter_id,author_role,written_in_office,written_as_staff,chapter_threads!inner(space_id,chapter_spaces!inner(archived_at))")
      .eq("chapter_threads.space_id", spaceId)
      .is("chapter_threads.chapter_spaces.archived_at", null)
      .is("deleted_at", null)
      // Website channel unread counts top-level posts; replies are read in Threads.
      .is("parent_post_id", null)
      .or(`author_id.is.null,author_id.neq.${JSON.stringify(viewerId)}`);
    if (shown) query = query.or(shown);
    if (before) {
      const at = JSON.stringify(before.created_at);
      query = query.or(`created_at.lt.${at},and(created_at.eq.${at},id.lt.${JSON.stringify(before.id)})`);
    }
    const result = await withLoadDeadline(query.order("created_at", { ascending: false }).order("id", { ascending: false })
      .limit(filterLocally ? PAGE : 1));
    if (result.error) throw result.error;
    const rows = result.data;
    if (!Array.isArray(rows)) throw new Error("Channel post read incomplete");
    const target = rows.find(post => !isPutAway(post, blocks));
    if (target) return target;
    if (!filterLocally || rows.length < PAGE) return null;
    const last = rows.at(-1);
    if (!last?.id || !last.created_at || last.id === before?.id) throw new Error("Channel post read did not advance");
    before = last;
  }
  throw new Error("Channel post read incomplete");
}

// The website counts top-level posts only, so it marks with the
// top-level call; installed phones keep mark_chapter_space_unread (every post).
export async function markChannelUnread(client, spaceId) {
  const result = await client.rpc("mark_chapter_space_unread_top_level", { p_space_id: spaceId });
  if (result.error) throw result.error;
}

const SPACE_BATCH = 100;
const THREAD_BATCH = 50;
const MAX_THREAD_PAGES = 20;
const MAX_POST_PAGES = 64;

// Discover independently of Organize's 200-thread seed. Metadata and unread
// posts use bounded batches/keyset pages, never a request per thread. The
// caller supplies the remaining route budget; an incomplete read is unknown.
export async function loadChannelUnreadOutsideWindow(client, threads, spaces, cursorFor, viewerId, before,
  { hasOlderThreads = false, deadlineMs = 2000, countsAvailable = true, blocks = null } = {}) {
  const byThread = new Map();
  const visible = [...new Set(spaces.filter((space) => !space.archived_at).map((space) => space.id))];
  const currentThreads = new Map();
  let threadsRead = false;
  if ((!before && !hasOlderThreads) || !visible.length) return { byThread, threads, threadsRead, degraded: false };
  if (!(deadlineMs > 0)) return { byThread, threads: [], threadsRead, degraded: true };
  let active = true;
  const checked = result => {
    if (!active || result?.error || result?.refreshFailure || !Array.isArray(result?.data)) throw new Error("Channel unread read unavailable");
    return result.data;
  };
  const read = async () => {
    let pages = 0;
    for (let index = 0; index < visible.length; index += SPACE_BATCH) {
      const ids = visible.slice(index, index + SPACE_BATCH);
      let after = null;
      for (;;) {
        if (!active || ++pages > MAX_THREAD_PAGES) throw new Error("Channel thread read incomplete");
        let query = client.from("chapter_threads").select("*").in("space_id", ids);
        if (after) query = query.gt("id", after);
        const page = boundedRows(checked(await query.order("id").limit(cappedLimit(PAGE))), PAGE);
        for (const thread of page.rows) {
          if (!thread.id || !ids.includes(thread.space_id) || currentThreads.has(thread.id)) throw new Error("Channel thread read did not advance");
          currentThreads.set(thread.id, thread);
        }
        if (!page.more) break;
        after = page.rows.at(-1).id;
      }
    }
    threadsRead = true;
    if (!countsAvailable) throw new Error("Channel cursor unavailable");
    const all = [...currentThreads.values()];
    pages = 0;
    const seen = new Set();
    for (const thread of all) byThread.set(thread.id, { count: 0, post: null, facts: [] });
    for (let index = 0; index < all.length; index += THREAD_BATCH) {
      const batch = all.slice(index, index + THREAD_BATCH);
      const groups = new Map();
      for (const thread of batch) {
        const cursor = cursorFor(thread.space_id);
        if (cursor != null && !Number.isFinite(Date.parse(cursor))) throw new Error("Channel cursor unavailable");
        if (!groups.has(cursor)) groups.set(cursor, []);
        groups.get(cursor).push(thread.id);
      }
      const author = `or(author_id.is.null,author_id.neq.${JSON.stringify(viewerId)})`;
      const filter = [...groups].map(([cursor, ids]) => `and(thread_id.in.(${ids.map(id => JSON.stringify(id)).join(",")}),${cursor ? `created_at.gt.${JSON.stringify(cursor)},` : ""}${author})`).join(",");
      let after = null;
      for (;;) {
        if (!active || ++pages > MAX_POST_PAGES) throw new Error("Channel post read incomplete");
        let query = client.from("chapter_thread_posts").select("*", { count: "exact" })
          .in("thread_id", batch.map(thread => thread.id)).is("deleted_at", null).is("parent_post_id", null).or(filter);
        if (after) query = query.gt("id", after);
        const result = await query.order("id").limit(cappedLimit(PAGE));
        const rows = checked(result);
        const page = boundedRows(rows, PAGE);
        if (!Number.isSafeInteger(result.count) || result.count < rows.length || (!page.more && result.count !== rows.length)) throw new Error("Channel post count incomplete");
        for (const post of page.rows) {
          const thread = currentThreads.get(post.thread_id);
          if (!post.id || !batch.some(row => row.id === post.thread_id) || seen.has(post.id) || post.author_id === viewerId || post.deleted_at || post.parent_post_id
            || !Number.isFinite(Date.parse(post.created_at))
            || (cursorFor(thread.space_id) && !(Date.parse(post.created_at) > Date.parse(cursorFor(thread.space_id))))) throw new Error("Channel post read invalid");
          seen.add(post.id);
          const counted = byThread.get(post.thread_id);
          const hidden = isPutAway(post, blocks);
          // Who wrote it and when, never a word: enough to move the count when
          // the reader blocks or unblocks somebody before the next read.
          // Hidden posts are read too, so that ending a block counts them at once.
          counted.facts.push({ ...postFact(post), ...(hidden && { withheld: {} }) });
          if (hidden) continue;
          counted.count += 1;
          if (!counted.post || post.created_at > counted.post.created_at || (post.created_at === counted.post.created_at && post.id > counted.post.id)) counted.post = post;
        }
        if (!page.more) break;
        after = page.rows.at(-1).id;
      }
    }
    return { byThread, threads: all, threadsRead, degraded: false };
  };
  try {
    return await withLoadDeadline(read(), deadlineMs);
  } catch {
    return { byThread: new Map(), threads: threadsRead ? [...currentThreads.values()] : [], threadsRead, degraded: true };
  } finally { active = false; }
}

const postFact = ({ id, chapter_id, author_id, author_role, written_in_office, written_as_staff, removed_at, created_at }) => (
  { id, chapter_id, author_id, author_role, written_in_office, written_as_staff, removed_at, created_at });

// The server confirmed the space cursor moved backwards. Retain the known
// unread row until a good cursor read after this write; never resurrect a
// space or thread that a current access read removed.
export function confirmedSpaceUnreadProjection(spaceId, threadId, target = null) {
  return (data) => {
    if (!data?.product?.spaces?.some(space => space.id === spaceId)) return data;
    // The reader blocked its author meanwhile: no mark on a quiet line. Which
    // post is unread instead, only the next cursor read can say.
    if (isPutAway(target, data.product.channelBlocks)) return data;
    const readAt = target?.created_at ? new Date(Date.parse(target.created_at) - 1).toISOString() : null;
    const authoritative = data.product.channelUnreadThreads?.find(thread => thread.id === threadId && thread.space_id === spaceId);
    const extra = data.product.unreadThreads ?? [];
    // The marked post counts like any other: a later block of its author takes it out.
    const older = thread => !target?.id || [...(thread.posts ?? []), ...(thread.olderUnread ?? [])].some(post => post.id === target.id)
      ? thread.olderUnread : [...(thread.olderUnread ?? []), postFact(target)];
    const mark = thread => ({ ...thread, olderUnread: older(thread), unreadCount: Math.max(1, Number(thread.unreadCount) || 0) });
    const seeded = data.product.spaces.some(space => space.threads?.some(thread => thread.id === threadId));
    const added = !seeded && authoritative && data.product.channelSpacesRead
      ? [{ ...mark({ ...authoritative, posts: [] }), latestUnreadPost: data.product.channelsDegraded ? null : target, earlierCursor: null }]
      : [];
    return ({
    ...data,
    product: { ...data.product, unreadThreads: [...extra.filter(thread => thread.id !== threadId), ...added], spaces: data.product.spaces.map((space) => space.id !== spaceId ? space : ({
      ...space,
      ...(readAt && { readAt }),
      threads: (space.threads || []).map((thread) => thread.id !== threadId ? thread : mark(thread)),
    })) },
  }); };
}
