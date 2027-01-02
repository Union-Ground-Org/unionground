import { filterMessageInbox, type MessageInboxItem } from './messageInbox';
import { hasUnreadChannelMention } from './messageWorkflow';

// #13762: Messages' strip above the tabs.
// As drawn: All, DMs, Mentions, Alerts. A control whose list cannot be read
// yet is left off the strip, never drawn doing nothing: Mentions appears only
// when the organization's mention search switch is on, and Alerts stays off
// until Messages has a backed alerts list reader.

export type MessagesStripFilter = 'all' | 'dms' | 'mentions';

export function messagesStripOptions({ mentionsAvailable }: { mentionsAvailable: boolean }): MessagesStripFilter[] {
  return mentionsAvailable ? ['all', 'dms', 'mentions'] : ['all', 'dms'];
}

/**
 * Channels in which the signed-in person has an unread mention (matching the
 * Sections Mentions rule in messageWorkflow.ts), filtered by the inbox's
 * accent-folded search query and kept in newest-first order.
 */
export function filterMentionedChannels(
  items: readonly MessageInboxItem[],
  mentionedAt: ReadonlyMap<string, readonly string[]>,
  query: string,
  locale = 'en-US',
): MessageInboxItem[] {
  const mentioned = items.filter((item) => hasUnreadChannelMention(item, mentionedAt));
  return filterMessageInbox(mentioned, 'all', query, locale);
}
