import { usePeerInbox } from './PeerInbox';
import { useRouter } from 'expo-router';
import { useMemo, useSyncExternalStore } from 'react';

import { useChannelStore } from '../data/useChannels';
import { CATCH_UP_COPY, catchUpQueue, catchUpTileCount, channelsBySpace } from '../lib/catchUp';
import { buildMessageInbox } from '../lib/messageInbox';
import { messageInboxCopy } from '../lib/messageInboxCopy';
import type { MessagesTile } from '../lib/messagesHomeTiles';
import { useNativeUi } from '../lib/useNativeUi';
import { useApp } from '../state/AppProvider';

/**
 * The Catch up tile on Messages (record #13572). Everyone who reads Messages
 * signed in can catch up, so the tile shows whenever the row does; it opens
 * the Catch up screen.
 */
export function useCatchUpTile(): MessagesTile | null {
  const app = useApp();
  const { mode, dashboard, error } = app;
  const unreadDirect = app.storeDemo ? undefined : app.unreadDirect;
  const { language, locale } = useNativeUi();
  const peers = usePeerInbox();
  const router = useRouter();
  const store = useChannelStore();
  const version = useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
  // A channel read the server refused leaves the count unknown, as a failed load does.
  const channelStatus = store.readRefused?.() ? 'error' : store.status();
  const hydration = store.unreadHydration?.() ?? 'complete';
  const conversations = unreadDirect?.status === 'ready' ? unreadDirect.rows : dashboard?.conversations;
  const cards = useMemo(
    () => catchUpQueue(buildMessageInbox(conversations ?? [], channelStatus === 'ready' ? channelsBySpace(store.channels(), language) : [], messageInboxCopy[language], locale, false, peers.items)).length,
    // The store keeps its identity while its rows change; the version says when they did.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [channelStatus, conversations, language, locale, peers.items, store, version],
  );
  const directCards = (conversations ?? []).filter((row) => row.unreadCount > 0 && !row.awaitingReply).length;
  if (mode !== 'authenticated') return null;
  const copy = CATCH_UP_COPY[language];
  const count = catchUpTileCount({
    conversationsReady: Boolean(dashboard) && !peers.pending && unreadDirect?.status !== 'loading',
    conversationsFailed: peers.failed || (!dashboard && Boolean(error)) || unreadDirect?.status === 'failed',
    channelStatus,
    hydration,
    cards: unreadDirect?.status === 'ready' ? Math.max(0, cards - directCards) + unreadDirect.total : cards,
  });
  return {
    key: 'catchUp',
    label: copy.title,
    count,
    ...(typeof count === 'number' ? { spokenCount: copy.tileCount(count) } : {}),
    onPress: () => router.push('/catch-up' as never),
  };
}
