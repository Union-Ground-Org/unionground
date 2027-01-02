import { isChannelPostUnread } from './messagingShared';

// G6 makes space Mark as unread target top-level posts. Replies are counted
// separately by count_my_unread_reply_threads, including outside the window.
export function isNativeChannelRootUnread(post: { parent_post_id?: string | null; parentMessageID?: string | null;
  created_at?: string; createdAt?: string; author_id?: string | null; mine?: boolean }, cursor: string | null | undefined, viewer: string | null = null): boolean {
  return !post.parent_post_id && !post.parentMessageID && Boolean(isChannelPostUnread(post, cursor, viewer));
}
