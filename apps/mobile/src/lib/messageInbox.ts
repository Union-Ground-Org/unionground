import { STORED_COMMITTEE_SENDER } from './storedNoticeWords';
import type { DemoChannel } from '../data/demoChannels';
import { channelContentLanguage, newestShownPost, shownChannelPostText } from './channelContent';
import type { MemberConversation } from '../models/member';
import { countUnreadInboxItems, inboxUnreadCount, isInboxItemUnread } from './messagingShared';
import { nativeUiText } from './nativeUiCopy';
import { chartReference } from './savedPulseCharts';
import { peerInitials, type PeerConversation } from './peerConversations';
import { compareLabels } from './compareText';
import { foldForSearch } from '../../../../src/lib/nameSearch.js';

export const MESSAGE_FILTERS = ['all', 'unread', 'direct', 'channel', 'task'] as const;

export type MessageFilter = (typeof MESSAGE_FILTERS)[number];

export type MessageInboxItem = {
  key: string;
  id: string;
  kind: 'direct' | 'channel';
  ownerUserId?: string;
  title: string;
  /** Channel name without the decorative display prefix; retain real punctuation. */
  accessibilityTitle?: string;
  meta: string;
  preview: string;
  initials: string | null;
  unread: number;
  unreadCapped?: boolean;
  timestamp: number;
  fallbackTime: string;
  /** Channel rows only: staff pinned this thread and the organization's pinning switch is on. */
  pinned?: boolean;
  /** Direct rows only: a private two-person conversation (public.member_peer_*), opened on its own screen (#9162). */
  peer?: boolean;
  /**
   * #12808 (android-steward-066, ios-steward-539): a member is waiting on the
   * steward. The row shows its meta as a due pill, not the same grey caption
   * as "Private conversation".
   */
  awaitingReply?: boolean;
  /** #12808 (android-advisor-041): a staff-only channel, marked with a lock, not the member channel's "#". */
  staffOnly?: boolean;
  /** Channel rows only: the space's read marker `unread` was counted against (#13639); a mention after it is unread. */
  readCursor?: string;
  /** Catch up only: the card's content was taken out because the person may no longer read it (#13728). */
  concealed?: boolean;
};

export type MessageInboxSourceCopy = {
  privateConversation: string;
  awaitingReply: string;
  privateStaffChannel: string;
  chapterChannel: string;
  authorizedMessages: string;
  messageRemoved: string;
  sharedChart: string;
  privatePeerConversation: string;
  peerConversationEmpty: string;
  /** #11607: the general steward thread's fixed title, in this language. */
  chapterStewardThread?: string;
};

const defaultSourceCopy: MessageInboxSourceCopy = {
  privateConversation: 'Private conversation',
  awaitingReply: 'Awaiting reply',
  privateStaffChannel: 'Private staff channel',
  chapterChannel: 'Campaign channel',
  authorizedMessages: 'Open to read the messages.',
  messageRemoved: nativeUiText('en')('Message removed.'),
  sharedChart: nativeUiText('en')('Shared chart'),
  privatePeerConversation: 'Private worker conversation',
  peerConversationEmpty: 'Accepted — write the first message.',
};

function timestampOf(value: string | undefined): number {
  if (!value) return 0;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export function buildMessageInbox(
  conversations: readonly MemberConversation[],
  channels: readonly DemoChannel[],
  copy: MessageInboxSourceCopy = defaultSourceCopy,
  locale = 'en-US',
  pinningOn = false,
  peers: readonly PeerConversation[] = [],
): MessageInboxItem[] {
  // A shared chart is a code in the message itself; a list says what it is.
  const words = (body: string) => (chartReference(body) ? copy.sharedChart : body);
  return [
    ...conversations.map((conversation): MessageInboxItem => ({
      key: `direct-${conversation.id}`,
      id: conversation.id,
      kind: 'direct',
      ...(conversation.ownerUserId ? { ownerUserId: conversation.ownerUserId } : {}),
      // #11607: a member's own general steward thread is titled "Chapter
      // steward" (start_member_conversation); name it in the copy's language.
      // A steward's desk row (ownerUserId set) names the member as written.
      title: !conversation.ownerUserId && (conversation.title === STORED_COMMITTEE_SENDER || conversation.title === 'Campaign committee') && copy.chapterStewardThread ? copy.chapterStewardThread : conversation.title,
      meta: conversation.awaitingReply ? copy.awaitingReply : copy.privateConversation,
      ...(conversation.awaitingReply ? { awaitingReply: true } : {}),
      preview: conversation.latestMessageRemoved ? copy.messageRemoved : (conversation.latestMessage ? words(conversation.latestMessage) : copy.authorizedMessages),
      initials: conversation.initials,
      // TEST-UG-SHARED-UNREAD-CONTRACT: normalized through the same module
      // responsive web uses, so a phone badge and a browser badge cannot mean
      // different things.
      unread: conversation.awaitingReply ? 0 : inboxUnreadCount('direct', conversation.unreadCount),
      timestamp: timestampOf(conversation.updatedAt),
      fallbackTime: '',
    })),
    // Every two-person conversation of the signed-in person, listed as the
    // website lists it: a direct row named for the other person (#9162). Its
    // unread count is the server's (#13650), under the one direct-message rule.
    ...peers.map((conversation): MessageInboxItem => {
      const latest = conversation.messages.at(-1);
      return {
        key: `peer-${conversation.id}`,
        id: conversation.id,
        kind: 'direct',
        peer: true,
        // A conversation whose other person has no name from the server still
        // gets a readable row title, never a blank one.
        title: conversation.peerName || copy.privatePeerConversation,
        meta: copy.privatePeerConversation,
        preview: latest?.body ?? copy.peerConversationEmpty,
        initials: peerInitials(conversation),
        unread: inboxUnreadCount('direct', conversation.unreadCount),
        timestamp: timestampOf(conversation.updatedAt ?? latest?.createdAt),
        fallbackTime: '',
      };
    }),
    ...channels.map((channel): MessageInboxItem => {
      const latest = newestShownPost(channel);
      return {
        key: `channel-${channel.id}`,
        id: channel.id,
        kind: 'channel',
        title: `# ${channel.name}`,
        accessibilityTitle: channel.name,
        meta: `${pinningOn && channel.pinnedAt ? nativeUiText(locale.startsWith('es') ? 'es' : 'en')('Pinned · ') : ''}${channel.locked ? copy.privateStaffChannel : copy.chapterChannel}`,
        pinned: pinningOn && Boolean(channel.pinnedAt),
        ...(channel.locked ? { staffOnly: true } : {}),
        preview: latest?.removedAt
          ? shownChannelPostText(latest, channelContentLanguage(locale))
          : latest ? words(latest.body) : channel.topic,
        initials: null,
        unread: inboxUnreadCount('channel', channel.unread),
        ...(channel.unreadCapped ? { unreadCapped: true } : {}),
        ...(channel.lastReadAt ? { readCursor: channel.lastReadAt } : {}),
        timestamp: timestampOf(latest?.createdAt),
        fallbackTime: latest?.time ?? '',
      };
    }),
  ].sort((left, right) => right.timestamp - left.timestamp || compareLabels(left.title, right.title, locale));
}

export function countMessageFilters(items: readonly MessageInboxItem[], taskCount = 0): Record<MessageFilter, number> {
  return {
    all: items.length + taskCount,
    unread: countUnreadInboxItems(items.map((item) => ({ type: item.kind, unread: item.unread }))),
    direct: items.filter((item) => item.kind === 'direct').length,
    channel: items.filter((item) => item.kind === 'channel').length,
    task: taskCount,
  };
}

export function nativeInboxUnreadItemCount(
  conversations: readonly MemberConversation[],
  channels: readonly DemoChannel[],
  peers: readonly PeerConversation[] = [],
): number {
  return countMessageFilters(buildMessageInbox(conversations, channels, undefined, undefined, false, peers)).unread;
}

// BUG-UG-MOBILE-MESSAGES-TAB-BADGE-COUNTS-DIRECT-THREADS-ONLY-20260914
// (Android window 4, 2026-09-26): once, on a tab re-entry, the badge read the
// direct-thread count alone while the live channel store was still loading.
// In authenticated mode the store publishes an EMPTY channel list while it is
// 'idle' or 'loading' (a fresh acquire, a session reset, a chapter switch),
// and the shared formula over that list is exactly the direct-only sum the
// record describes. This settles the badge instead: while the store has not
// completed a load in this session and holds no channels, the badge shows the
// last count a completed load produced, or nothing at all - never the
// channel-less sum. Once the store is 'ready' (including the authorized-empty
// reading, where zero channels is the truth) or has failed ('error', where the
// inbox screen shows the fault), the shared formula applies unchanged. Preview
// mode is untouched: the demo store is always ready.
export type InboxChannelLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export function settleInboxUnreadBadge({ authenticated, status, channelCount, computed, lastSettled, peersReady = true }: {
  authenticated: boolean;
  peersReady?: boolean;
  status: InboxChannelLoadStatus;
  channelCount: number;
  computed: number;
  lastSettled: number | null;
}): number | null {
  if (!authenticated) return computed;
  // A missing or failed private list cannot establish a new total.
  if (!peersReady) return lastSettled;
  if (channelCount === 0 && (status === 'idle' || status === 'loading')) return lastSettled;
  return computed;
}

// The badge remembers a count only from a completed load ('ready'); a count
// computed while loading or after a failure is never carried forward.
export function inboxUnreadBadgeSettles(status: InboxChannelLoadStatus): boolean {
  return status === 'ready';
}

// One search rule for the Messages tab: accents folded away and case
// lowered, so "comite" finds "Comité" in every row kind, task discussions
// included.
export function foldMessageSearch(value: string, locale = 'en-US'): string {
  return foldForSearch(value).toLocaleLowerCase(locale);
}

export function filterMessageInbox(
  items: readonly MessageInboxItem[],
  filter: MessageFilter,
  query: string,
  locale = 'en-US',
): MessageInboxItem[] {
  if (filter === 'task') return [];
  const fold = (value: string) => foldMessageSearch(value, locale);
  const needle = fold(query.trim());
  const kept = items.filter((item) => {
    if (filter === 'unread' && !isInboxItemUnread({ type: item.kind, unread: item.unread })) return false;
    if (filter !== 'all' && filter !== 'unread' && item.kind !== filter) return false;
    if (!needle) return true;
    return fold(`${item.title} ${item.meta} ${item.preview}`).includes(needle);
  });
  // The inbox stays chronological; the Channels filter is the channel list, so
  // pinned threads lead it (REQ-UG-CHANNEL-CONTROLS-RESTORED-20261001).
  if (filter !== 'channel') return kept;
  return [...kept.filter((item) => item.pinned), ...kept.filter((item) => !item.pinned)];
}
