import { captureSessionWriter } from '../services/supabase';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';

import { channelStore, type ChannelPoll, type DemoChannel } from './demoChannels';
import { liveChannelStore, type ChannelLoadStatus, type ChannelRefreshOutcome, type ChannelRowIDs, type MarkReadOptions, type UnreadHydration } from './liveChannels';
import type { ChannelLoadDiagnosis, ChannelLoadFault } from '../lib/channelLoadDiagnosis';
import { channelInReaderLanguage, channelReaderLanguage } from '../lib/channelContent';
import { useLoginID } from '../lib/useBusinessWriter';
import { useApp } from '../state/AppProvider';

// The store surface the channel screens render from. The demo store (seeded,
// in-memory, preview mode) and the live store (real backend, authenticated
// mode) both satisfy it; poll() is nullable because a live chapter may have
// no open poll.
export type ChannelStoreLike = {
  subscribe(listener: () => void): () => void;
  getVersion(): number;
  status(): ChannelLoadStatus;
  /** Whether the older unread posts are counted yet (record #13572); a store without it has nothing more to count. */
  unreadHydration?(): UnreadHydration;
  /** The server refused the last channel read: cached rows must not be shown until a good re-read (#13728). */
  readRefused?(): boolean;
  error(): string | null;
  loadFault(): ChannelLoadFault | null;
  diagnosis(): ChannelLoadDiagnosis | null;
  markReadFault(id: string): ChannelLoadDiagnosis | null;
  refresh(): Promise<ChannelRefreshOutcome | void> | void;
  channels(): DemoChannel[];
  channel(id: string): DemoChannel | null;
  poll(): ChannelPoll | null;
  pollTotal(): number | null;
  /**
   * True once the space is read (or was already), false when the write was
   * refused, failed, or the channel cannot be found; the demo store answers at once.
   * `explicit` is a person's own Mark as read: a zero count is not taken as
   * read until the older unread posts are counted (#13728 third final).
   */
  markRead(id: string, options?: MarkReadOptions): boolean | Promise<boolean>;
  /**
   * Live store only (record #13572): moves the person's read cursor for the
   * space to just before its newest post by someone else; true once it lands.
   * The demo store has none, and Messages offers no Mark as unread there.
   */
  markUnread?(id: string): Promise<boolean>;
  /**
   * Live store only: the threads where Mark as unread lands, one per space,
   * including quiet spaces read apart from the newest 1,000 posts (ledger 1687).
   */
  markUnreadTargets?(): ReadonlySet<string>;
  toggleReaction(channelID: string, messageID: string, emoji: string): void;
  vote(index: number): void;
  send(channelID: string, body: string, author: string, initials: string, mentionIDs?: readonly string[], rowIDs?: ChannelRowIDs): boolean | Promise<boolean>;
};

// The roles that open a channel for staff on the server (private.can_read_chapter_space). A Regional rep as such is not one.
const CHANNEL_STAFF: ReadonlySet<string> = new Set(['steward', 'coordinator', 'advisor', 'admin', 'vp']);

export function useChannelStore(): ChannelStoreLike {
  const { mode, session, memberLanguage, dashboard, staffRoleChoices, authorizedRoles, staffScopeAvailable, resumeDraftReads, confirmedMembershipScope } = useApp();
  const live = mode === 'authenticated';
  // #16739: two confirmed answers about the roles are compared, for one sign-in in one place. While the roles
  // are unread nothing is known, and a move to another chapter reads the channels by itself.
  const rolesRead = live && staffScopeAvailable !== false && resumeDraftReads?.staff !== false;
  const staff = (staffRoleChoices?.length ? staffRoleChoices : authorizedRoles ?? []).some((role) => CHANNEL_STAFF.has(role));
  const login = useLoginID();
  const reader = JSON.stringify([session?.user.id ?? null, login]);
  const place = confirmedMembershipScope ? JSON.stringify(confirmedMembershipScope) : null;
  const known = useRef<{ reader: string; place: string | null; staff: boolean } | null>(null);
  useLayoutEffect(() => {
    if (!rolesRead) return;
    const last = known.current?.reader === reader ? known.current : null;
    known.current = { reader, place: place ?? last?.place ?? null, staff };
    if (!last || last.staff === staff || (place !== null && last.place !== null && place !== last.place)) return;
    if (staff) liveChannelStore.staffAccessBack();
    else liveChannelStore.staffAccessEnded();
  }, [rolesRead, reader, place, staff]);
  const store = useMemo(() => {
    if (!live) return channelStore;
    const writer = captureSessionWriter(session);
    return {
      ...liveChannelStore,
      markRead: (id: string, options?: MarkReadOptions) => liveChannelStore.markRead(writer, id, options),
      markUnread: (id: string) => liveChannelStore.markUnread(writer, id),
      toggleReaction: (channelID: string, messageID: string, kind: string) => liveChannelStore.toggleReaction(writer, channelID, messageID, kind),
      vote: (index: number) => liveChannelStore.vote(writer, index),
      send: (id: string, body: string, author: string, initials: string, mentions?: readonly string[], rowIDs?: ChannelRowIDs) => liveChannelStore.send(writer, id, body, author, initials, mentions, rowIDs),
    };
  }, [live, session]);
  const language = channelReaderLanguage(memberLanguage, dashboard?.member.language, Intl.DateTimeFormat().resolvedOptions().locale);
  useEffect(() => {
    if (!live) return;
    liveChannelStore.acquire();
    return () => liveChannelStore.release();
  }, [live]);
  return useMemo(() => {
    if (!live || language !== 'es') return store;
    // Keep the store and each displayed row stable between emissions. Callers
    // subscribe to getVersion; writes continue to use the original content.
    let projectedVersion = -1;
    let channels: DemoChannel[] = [];
    const snapshot = () => {
      const version = store.getVersion();
      if (projectedVersion !== version) {
        channels = store.channels().map((channel) => channelInReaderLanguage(channel, language));
        projectedVersion = version;
      }
      return channels;
    };
    return {
      ...store,
      channels: snapshot,
      channel: (id: string) => {
        const original = store.channel(id);
        return original ? snapshot().find((channel) => channel.id === original.id) ?? null : null;
      },
    };
  }, [store, live, language]);
}
