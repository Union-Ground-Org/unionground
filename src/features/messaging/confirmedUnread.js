// The website's Mark as unread, and the read writes
// that end it. Kept apart from App.jsx so the shell and its tests share one copy.
import { channelUnreadCount } from "./unread.js";

// The steward's newest message that is not removed loses its read time, as
// markConversationUnread does. The rows only; the count is the summaries'.
function withNewestStewardRowUnread(item) {
  const messages = [...(item.messages || [])];
  const index = messages.findLastIndex((message) => message.sender_kind === "steward" && !message.redacted_at);
  if (index < 0) return item;
  messages[index] = { ...messages[index], read_at: null };
  return { ...item, messages };
}

const countedUnread = (item) => ({ ...item, unread: Math.max(1, Number(item.unread) || 0) });

// Mark as unread, as the demo applies it.
export function withNewestStewardUnread(item) {
  const marked = withNewestStewardRowUnread(item);
  return marked === item ? item : countedUnread(marked);
}

// A Mark as unread the server confirmed: the steward's newest message may lie
// outside the loaded window (memberApi reads the newest 1,000 messages across
// conversations), so the conversation counts unread even when no steward
// message is loaded.
export function withConfirmedStewardUnread(item) {
  return countedUnread(withNewestStewardRowUnread(item));
}

// A read the server confirmed: markConversationRead gives a read time to
// every steward message still without one when it lands, so it covers every
// steward message there was by then. Which ones is taken from the steward
// messages the member had loaded as the write left, read or not, never from
// a clock: the browser's clock and the database's can differ, so a reply
// compared by time could be hidden. Read
// ones count too: a message an earlier kept read already shows as read is
// still covered by a second read, so it is never counted again.
export function stewardMessageIds(item) {
  return new Set((item?.messages || []).filter((message) => message.sender_kind === "steward").map((message) => message.id));
}
function withStewardRowsRead(item, covered, readAt) {
  return { ...item, messages: (item.messages || []).map((message) => covered.has(message.id) && !message.read_at ? { ...message, read_at: readAt } : message) };
}
// The count a landed read leaves: only the steward's unread messages it did
// not cover, so a reply that came after it counts at once, in the messages as
// read now.
function withCountAfterRead(item, covered) {
  const unread = (item.messages || []).filter((message) => message.sender_kind === "steward" && !message.read_at && !message.redacted_at && !covered.has(message.id)).length;
  return { ...item, unread };
}

function withConversation(data, conversationId, patch) {
  if (!data?.conversations?.some((item) => item.id === conversationId)) return data;
  return { ...data, conversations: data.conversations.map((item) => (item.id === conversationId ? patch(item) : item)) };
}

// A landed Mark as unread or read of a conversation is confirmed in the
// session loader at the write itself, whichever page shows when it lands, one resource at a time: the count
// comes from member_conversation_summaries and the read times from
// member_messages, so each is kept only until its own read completes a good
// read after the write. A good read of either always wins over what was kept.
const COUNT_RESOURCES = Object.freeze(["table:member_conversation_summaries"]);
const ROW_RESOURCES = Object.freeze(["table:member_messages"]);

function confirm(loader, conversationId, count, rows) {
  if (!loader) return;
  loader.confirmProjection(`conversation-count:${conversationId}`, COUNT_RESOURCES, (data) => withConversation(data, conversationId, count));
  loader.confirmProjection(`conversation-rows:${conversationId}`, ROW_RESOURCES, (data) => withConversation(data, conversationId, rows));
}

/** A landed Mark as unread: counted unread, its steward's newest message unread. */
export function confirmConversationUnread(loader, conversationId) {
  confirm(loader, conversationId, countedUnread, withNewestStewardRowUnread);
}

/**
 * A landed read that covered the steward messages `covered` (their ids):
 * those read, and counted only the unread ones it did not cover. `readAt` is
 * only the read time shown on them.
 */
export function confirmConversationRead(loader, conversationId, covered, readAt) {
  confirm(loader, conversationId, (item) => withCountAfterRead(item, covered), (item) => withStewardRowsRead(item, covered, readAt));
}

// A channel's unread counts come from its space's read cursor.
export const SPACE_READ_RESOURCES = Object.freeze(["table:chapter_space_reads"]);
export const spaceReadConfirmation = (spaceId) => `space-read-state:${spaceId}`;

/**
 * Over a projection (or the shown data): the landed Mark as read of a channel
 * space at `readAt` (mark_chapter_space_read moves the space's cursor). Kept
 * only for the cursor: each thread counts what others posted after it, from
 * the posts as read now, never more than it counted.
 */
export function confirmedSpaceReadProjection(spaceId, readAt) {
  return (data) => {
    const spaces = data?.product?.spaces;
    if (!spaces?.some((space) => space.id === spaceId)) return data;
    const viewer = data.member?.id ?? null;
    return {
      ...data,
      product: {
        ...data.product,
        unreadThreads: (data.product.unreadThreads ?? []).map(thread => thread.space_id !== spaceId ? thread : {
          ...thread, unreadCount: Math.min(Number(thread.unreadCount) || 0, channelUnreadCount(thread.posts, readAt, viewer)),
        }),
        spaces: spaces.map((space) => space.id !== spaceId ? space : {
          ...space,
          readAt,
          threads: (space.threads || []).map((thread) => {
            const unreadCount = Math.min(Number(thread.unreadCount ?? thread.unread) || 0, channelUnreadCount(thread.posts, readAt, viewer));
            return { ...thread, unreadCount, ...(thread.unread === undefined ? {} : { unread: unreadCount }) };
          }),
        }),
      },
    };
  };
}
