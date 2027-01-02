// Mark as unread and Mark as read on a Messages row (record #13572; the
// owner's look C, December 10, 2026): press and hold a row for its menu, or
// swipe it to the right, and a screen reader gets the same as a named action.
// A swipe is never the only way.
//
// Which rows: a member's own steward conversations, whose read state is the
// read time on each steward message (src/features/messaging/unread.js); the
// member's own column grant lets the phone clear it again. And channels
// (#13728 repair), whose read state is the person's read cursor for the
// space: Mark as read stamps it (mark_chapter_space_read), and Mark as unread
// moves it to just before the space's newest top-level post by someone else
// (mark_chapter_space_unread_top_level, #13574; replies are read in Threads).
// The cursor is the space's, so Mark as unread is offered only on the thread
// that holds that newest post: the row chosen is the row that turns unread.
// A private chat uses the participant-only mark calls even when closed.
// A steward's desk rows are work waiting on a reply, not unread messages.
import type { DemoChannel } from '../data/demoChannels';
import type { MessageInboxItem } from './messageInbox';

export type ReadToggle = 'unread' | 'read';

/** How far a row must travel to the right before letting go marks it. */
export const READ_SWIPE_DISTANCE = 72;
/** How far the row follows the finger; past this it holds still. */
export const READ_SWIPE_MAX = 112;

/**
 * The choice a row offers, or null when it offers none. `channelUnreadTargets`
 * names the channel threads where Mark as unread lands (channelUnreadTargets).
 */
export function readToggleFor(item: MessageInboxItem, channelUnreadTargets: ReadonlySet<string> = new Set()): ReadToggle | null {
  if (item.peer && item.kind !== 'direct') return null;
  if (item.kind === 'channel') return item.unread > 0 ? 'read' : channelUnreadTargets.has(item.id) ? 'unread' : null;
  if (item.kind !== 'direct' || item.ownerUserId || item.awaitingReply) return null;
  return item.unread > 0 ? 'read' : 'unread';
}

function postTime(createdAt: string | undefined): number {
  const time = createdAt ? Date.parse(createdAt) : Number.NaN;
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

/**
 * Where a space's Mark as unread lands: the thread holding its newest post by
 * someone else, and that post's time. `removed`: that post was removed. The
 * server still puts the marker there, and a removed post is never unread, so
 * nothing would turn unread and the row offers no Mark as unread (#16428).
 */
export type ChannelUnreadTarget = { thread: string; at: number; removed?: true };

/**
 * For each space, the thread holding its newest top-level post by someone
 * else: where mark_chapter_space_unread_top_level makes a post unread again. The held posts are the
 * chapter's newest 1,000, so a space with no such post among them takes it
 * from `outside`, the store's own read of each quiet space (ledger 1687 (b)).
 * A space with neither has none: all its posts are the person's own, or the
 * read has not answered, so there is nothing to offer.
 */
export function channelUnreadTargetPosts(
  channels: readonly DemoChannel[], outside: ReadonlyMap<string, ChannelUnreadTarget> = new Map(),
): ReadonlyMap<string, ChannelUnreadTarget> {
  const newest = new Map<string, ChannelUnreadTarget>();
  const spaces = new Set<string>();
  for (const channel of channels) {
    const space = channel.spaceID ?? `channel:${channel.id}`;
    spaces.add(space);
    for (const message of channel.messages) {
      if (message.mine || message.withheld || message.parentMessageID) continue;
      const at = postTime(message.createdAt);
      const held = newest.get(space);
      // Of two at one moment, the post that is still there turns unread.
      if (!held || at > held.at || (at === held.at && held.removed && !message.removedAt)) newest.set(space, { thread: channel.id, at, ...(message.removedAt ? { removed: true } : {}) });
    }
  }
  const threads = new Set(channels.map((channel) => channel.id));
  for (const space of spaces) {
    const quiet = outside.get(space);
    if (!newest.has(space) && quiet && threads.has(quiet.thread)) newest.set(space, quiet);
  }
  return newest;
}

/** The threads where Mark as unread turns a post unread, one per space at most. */
export function channelUnreadTargets(
  channels: readonly DemoChannel[], outside: ReadonlyMap<string, ChannelUnreadTarget> = new Map(),
): ReadonlySet<string> {
  return new Set([...channelUnreadTargetPosts(channels, outside).values()].filter((entry) => !entry.removed).map((entry) => entry.thread));
}

/** Where the row sits while it is dragged: only to the right, never past the most it may travel. */
export function readSwipeOffset(translationX: number): number {
  if (!Number.isFinite(translationX) || translationX <= 0) return 0;
  return Math.min(translationX, READ_SWIPE_MAX);
}

/** Letting go far enough to the right marks the row. */
export function readSwipeCommits(translationX: number): boolean {
  return Number.isFinite(translationX) && translationX >= READ_SWIPE_DISTANCE;
}

export type ReadToggleCopy = {
  markUnread: string;
  markRead: string;
  menu: string;
  marking: Record<ReadToggle, string>;
  failed: Record<ReadToggle, string>;
  nothingToMark: string;
  noPeerMessage: string;
  /** A channel's words (Spanish "canal" is masculine). */
  channel: { markUnread: string; markRead: string; failed: Record<ReadToggle, string> };
};

export const READ_TOGGLE_COPY: Readonly<Record<'en' | 'es', ReadToggleCopy>> = {
  en: {
    markUnread: 'Mark as unread',
    markRead: 'Mark as read',
    menu: 'Conversation actions',
    marking: { unread: 'Marking as unread…', read: 'Marking as read…' },
    failed: {
      unread: 'This conversation could not be marked as unread, so it is still read. Check your connection and try again.',
      read: 'This conversation could not be marked as read, so it is still unread. Check your connection and try again.',
    },
    noPeerMessage: 'There is no message from the other person to mark as unread.',
    nothingToMark: 'This conversation has no message from the committee yet, so there is nothing to mark as unread.',
    channel: {
      markUnread: 'Mark as unread',
      markRead: 'Mark as read',
      failed: {
        unread: 'This channel could not be marked as unread, so it is still read. Check your connection and try again.',
        read: 'This channel could not be marked as read, so it is still unread. Check your connection and try again.',
      },
    },
  },
  es: {
    markUnread: 'Marcar como no leída',
    markRead: 'Marcar como leída',
    menu: 'Acciones de la conversación',
    marking: { unread: 'Marcando como no leída…', read: 'Marcando como leída…' },
    failed: {
      unread: 'No se pudo marcar esta conversación como no leída, así que sigue leída. Revisa tu conexión e inténtalo de nuevo.',
      read: 'No se pudo marcar esta conversación como leída, así que sigue sin leer. Revisa tu conexión e inténtalo de nuevo.',
    },
    noPeerMessage: 'No hay mensajes de la otra persona que puedas marcar como no leídos.',
    nothingToMark: 'Esta conversación aún no tiene mensajes del comité, así que no hay nada que marcar como no leído.',
    channel: {
      markUnread: 'Marcar como no leído',
      markRead: 'Marcar como leído',
      failed: {
        unread: 'No se pudo marcar este canal como no leído, así que sigue leído. Revisa tu conexión e inténtalo de nuevo.',
        read: 'No se pudo marcar este canal como leído, así que sigue sin leer. Revisa tu conexión e inténtalo de nuevo.',
      },
    },
  },
};

/** The menu item or named action's words for a row's choice. */
export function readToggleLabel(toggle: ReadToggle, copy: ReadToggleCopy, kind: MessageInboxItem['kind'] = 'direct'): string {
  const words = kind === 'channel' ? copy.channel : copy;
  return toggle === 'unread' ? words.markUnread : words.markRead;
}

/** What a failure says, in words, for a row's choice. */
export function readToggleFailure(toggle: ReadToggle, copy: ReadToggleCopy, kind: MessageInboxItem['kind'] = 'direct'): string {
  return (kind === 'channel' ? copy.channel.failed : copy.failed)[toggle];
}
