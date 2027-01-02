import { isHiddenChannelPost, loadChannelBlocks } from "./channelBlocks.js";
import { isChannelPostUnread } from "./unread.js";

// A channel post by a person the reader blocked keeps its place on the
// website as one quiet line. Its name and words are set aside where the row is
// read, so previews, search, counts and unread marks cannot show them, and the
// open thread alone brings one back, when the reader asks for it.

/** The list was asked for in another chapter, or does not say in which: who of them holds an office here is unknown. */
export const officesUnknown = (blocks, chapterId) => Boolean(blocks?.people.length) && blocks.chapterId !== chapterId;

/** The list for posts of one chapter: an office counts only in the chapter it was asked for, as on the server. */
export const blocksInChapter = (blocks, chapterId) => (officesUnknown(blocks, chapterId) ? { ...blocks, official: [] } : blocks);

/** Whether the reader's block puts this post away, by the post's own chapter. */
export const isPutAway = (post, blocks) => isHiddenChannelPost(post, blocksInChapter(blocks, post?.chapter_id));

const SET_ASIDE = ["author_name", "author_initials", "body", "body_es", "mentioned_user_ids"];

/** @template {object} T @param {T[]} rows @param {any} blocks @returns {T[]} */
export function withholdChannelPosts(rows, blocks) {
  if (!blocks?.people?.length) return rows;
  return rows.map((row) => (isPutAway(row, blocks) ? {
    ...row,
    author_name: null, author_initials: null, body: "", body_es: null, mentioned_user_ids: [],
    withheld: Object.fromEntries(SET_ASIDE.map((key) => [key, row[key]])),
  } : row));
}

/** The post as written, for the reader who asked for it. */
export function openWithheldPost({ withheld, ...post }) {
  return { ...post, ...withheld };
}

/** Rows already on screen, brought in line with the blocks known now: the same array when nothing changes. */
export function followChannelBlocks(rows, blocks) {
  if (!Array.isArray(rows)) return rows;
  let changed = false;
  const next = rows.map((row) => {
    const hidden = isPutAway(row, blocks);
    if (hidden === Boolean(row.withheld)) return row;
    changed = true;
    return hidden ? withholdChannelPosts([row], blocks)[0] : openWithheldPost(row);
  });
  return changed ? next : rows;
}

/**
 * The member data right after a block or its end was confirmed, before anything
 * is read again: words, previews and counts follow at once. A count moves only
 * by posts it is known to hold (the loaded ones and the older unread ones kept
 * without words), so what this page never read waits for the next read.
 */
export function channelBlocksProjection(blocks) {
  return (data) => {
    if (!data?.product?.spaces) return data;
    const viewer = data.member?.id ?? null;
    const readAt = new Map(data.product.spaces.map((space) => [space.id, space.readAt]));
    const follow = (thread) => {
      const posts = followChannelBlocks(thread.posts, blocks);
      const older = followChannelBlocks(thread.olderUnread, blocks);
      const latest = thread.latestUnreadPost && followChannelBlocks([thread.latestUnreadPost], blocks)[0];
      if (posts === thread.posts && older === thread.olderUnread && latest === thread.latestUnreadPost) return thread;
      const unread = (rows) => (rows ?? []).filter((row) => !row.parent_post_id && isChannelPostUnread(row, readAt.get(thread.space_id), viewer)).length;
      const moved = unread(posts) + unread(older) - unread(thread.posts) - unread(thread.olderUnread);
      return { ...thread, posts, olderUnread: older, latestUnreadPost: latest, unreadCount: Math.max(0, (Number(thread.unreadCount) || 0) + moved) };
    };
    const channelBlocksUnknown = Boolean(blocks.partial || (data.member?.chapterId && officesUnknown(blocks, data.member.chapterId)));
    return { ...data, product: { ...data.product, channelBlocks: blocks, channelBlocksUnknown,
      channelsDegraded: channelBlocksUnknown || data.product.channelsDegraded,
      spaces: data.product.spaces.map((space) => ({ ...space, threads: (space.threads || []).map(follow) })),
      unreadThreads: (data.product.unreadThreads ?? []).map(follow),
    } };
  };
}

export const shownChannelPosts = (posts) => (Array.isArray(posts) ? posts : []).filter((post) => !post.withheld);

/**
 * The member load's own read of the blocks, from what the session loader
 * answered. `blocks` is null while the read is switched off. A read that failed
 * keeps the blocks known before it; `unknown` says that these are not the whole
 * list: none is known, or only a block of this visit. A list of another
 * chapter is unknown in part as well, however it was read. So is one that failed
 * while the private chats show more blocks (`blockedChats`, their ids) than it has people,
 * or a block it does not stand for (`chats`, noted by the session loader).
 */
export async function memberChannelBlocks(result, chapterId, blockedChats = []) {
  const failed = Boolean(result.refreshFailure ?? result.error);
  if (!result.data) return { blocks: null, failed, unknown: failed };
  const { partial = false, chats } = result.data;
  const blocks = { ...await loadChannelBlocks({ rpc: async () => ({ data: result.data }) }), partial };
  const newer = blockedChats.length > blocks.people.length || Boolean(chats && blockedChats.some((id) => !chats.includes(id)));
  return { blocks, failed, unknown: partial || (failed && newer) || Boolean(chapterId && officesUnknown(blocks, chapterId)) };
}
