import { inboxUnreadCount } from "./unread.js";

export function memberInboxTaskThreads(tasks, taskMessages, memberId) {
  const messagesByTask = new Map();
  for (const message of taskMessages ?? []) {
    if (message.senderId !== memberId && message.recipientId !== memberId) continue;
    if (!messagesByTask.has(message.taskId)) messagesByTask.set(message.taskId, []);
    messagesByTask.get(message.taskId).push(message);
  }
  return (tasks ?? []).flatMap((task) => {
    const messages = messagesByTask.get(task.id);
    return messages ? [{ task, messages }] : [];
  });
}

function unreadItems(sources, type, unreadFor) {
  return sources.map((source) => ({ source, type, unread: inboxUnreadCount(type, unreadFor(source)) }));
}

// Use the inbox's authorized source rows for the shell count as well as the
// page. Saved messages and reminders never represent unread deliveries.
export function memberInboxUnreadItems(
  data,
  taskThreads = memberInboxTaskThreads(data.tasks, data.taskMessages, data.member?.id || ""),
  peerWorkspace = data.peerContact,
) {
  const spaces = data.product?.spaces ?? [];
  const topics = spaces.flatMap((space) => space.threads ?? []);
  const ids = new Set(topics.map(thread => thread.id));
  const visible = new Set(spaces.filter(space => !space.archived_at).map(space => space.id));
  topics.push(...(data.product?.unreadThreads ?? []).filter(thread => !ids.has(thread.id) && visible.has(thread.space_id)));
  return {
    direct: unreadItems(data.conversations ?? [], "direct", (row) => row.unread),
    peers: unreadItems(peerWorkspace?.conversations ?? [], "direct", (row) => row.unreadCount ?? row.unread),
    channels: unreadItems(topics, "channel", (row) => row.unreadCount ?? row.unread),
    tasks: unreadItems(taskThreads, "task", ({ task }) => task.unreadCount),
    announcements: unreadItems(data.broadcasts ?? [], "announcement", (row) => row.unread),
  };
}

// A failed channel refresh may retain old rows. Their counts are not part
// of the known lower bound until the channels can be checked again.
export function knownMemberInboxUnreadItems(data) {
  if (!data) return [];
  const sources = memberInboxUnreadItems(data);
  const incomplete = Boolean(data.product?.channelsDegraded);
  return Object.entries(sources).flatMap(([kind, rows]) => incomplete && kind === "channels" ? [] : rows);
}

// Until Messages has read every source in this visit, Home knows only some of
// them (the announcements): the badge says that something is unread, with no
// number, instead of a count that jumps once Messages opens.
export const UNREAD_WITHOUT_COUNT = "•";

export function unreadBadgeValue(count, incomplete = false, uncounted = false) {
  const known = Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0;
  if (uncounted) return known ? UNREAD_WITHOUT_COUNT : null;
  return incomplete ? `${known}+` : known || null;
}
