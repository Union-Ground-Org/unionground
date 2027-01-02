import { withSoftRpcDeadline } from '../../lib/memberApiError.js';

const count = (value) => Number.isSafeInteger(value) && value >= 0;
const message = (row) => row && typeof row.id === 'string' && typeof row.body === 'string'
  && typeof row.created_at === 'string' && Number.isFinite(Date.parse(row.created_at));

export async function loadReplyThreads(client, cursor = null) {
  if (!client) throw new Error('Threads unavailable');
  const { data, error } = await withSoftRpcDeadline(client.rpc('list_my_reply_threads', {
    p_after_at: cursor?.lastActivityAt ?? null, p_after_id: cursor?.rootId ?? null, p_limit: 20,
  }), 20_000);
  if (error) throw error;
  if (!data || !Array.isArray(data.items) || data.items.length > 20 || !count(data.unreadCount)
    || typeof data.hasMore !== 'boolean'
    || (data.hasMore && (!data.nextCursor?.rootId || !data.nextCursor?.lastActivityAt))
    || data.items.some((row) => !row.rootId || !row.channelId || !row.threadId
      || typeof row.channelName !== 'string' || !message(row.root) || row.root.id !== row.rootId
      || !message(row.newestReply) || !Array.isArray(row.people)
      || row.people.some((name) => typeof name !== 'string') || !count(row.replyCount) || !count(row.unreadReplies))) {
    throw new Error('Threads unavailable');
  }
  return data;
}

export async function countUnreadReplyThreads(client) {
  if (!client) throw new Error('Threads unavailable');
  const { data, error } = await withSoftRpcDeadline(client.rpc('count_my_unread_reply_threads'), 20_000);
  if (error) throw error;
  if (!count(data)) throw new Error('Threads unavailable');
  return data;
}

export async function loadReplyThreadPage(client, rootId, channelId, cursor = null) {
  if (!client || !rootId || !channelId) throw new Error('Thread unavailable');
  const { data, error } = await withSoftRpcDeadline(client.rpc('get_my_reply_thread_page', {
    p_root_id: rootId, p_channel_id: channelId,
    p_after_at: cursor?.created_at ?? null, p_after_id: cursor?.id ?? null, p_limit: 50,
  }), 20_000);
  if (error) throw error;
  if (!data || !message(data.parent) || data.parent.id !== rootId || !Array.isArray(data.replies)
    || data.replies.length > 50 || data.replies.some((row) => !message(row))
    || typeof data.hasMore !== 'boolean' || (data.hasMore && data.replies.length === 0)) throw new Error('Thread unavailable');
  return data;
}

export async function markReplyThreadRead(client, rootId, reply) {
  if (!client || !rootId || !message(reply)) throw new Error('Thread unavailable');
  const { error } = await withSoftRpcDeadline(client.rpc('mark_reply_thread_read', {
    p_root_id: rootId, p_read_through_at: reply.created_at, p_read_through_id: reply.id,
  }), 20_000);
  if (error) throw error;
}
