import { useCallback } from 'react';
import { useBusinessRequests, useBusinessWriter } from './useBusinessWriter';
import { nativeThreadsApi, threadScope, type ReplyReaderMessage } from './nativeReplyThreads';
import { practiseThreadRead } from './replyThreadPractice';
import { useApp } from '../state/AppProvider';

// Optional adapter for the existing MessageReplies component. The ordinary
// channel/ Later reader and its action/composer lifecycle remain the default.
// Ledger 1791 item 1: it reads and marks only the root a Threads landing opened
// (`landedRoot`). Another root's replies, opened from there, take the ordinary
// channel reader, as they do outside Threads, where a read mark for a root the
// server does not list for this person was refused with a retry that could not work.
export function useNativeReplyThreadReader({ enabled, root, channel, landedRoot }: { enabled: boolean; root: string | null; channel: string | null; landedRoot: string | null | undefined }) {
  const app = useApp();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, JSON.stringify([threadScope(app), root, channel]));
  const available = enabled && Boolean(root && channel) && root === landedRoot && app.mode === 'authenticated'
    && !app.sessionRestricted && !app.sessionRestrictionPending;
  const visit = app.sharedDemoVisit;
  const scope = threadScope(app);
  const readPage = useCallback(async (cursor: ReplyReaderMessage | null) => {
    if (!available || !root || !channel) throw new Error('Thread unavailable');
    const ticket = requests.capture();
    return nativeThreadsApi(writer, ticket.isCurrent).page(root, channel, cursor);
  }, [available, root, channel, requests, writer]);
  const onShown = useCallback(async (reply: ReplyReaderMessage) => {
    if (!available || !root || !channel) return false;
    const ticket = requests.capture();
    const api = nativeThreadsApi(writer, ticket.isCurrent);
    if (visit) {
      // Shared demo: the page shown is read in this visit only, through the reply
      // displayed, and only for a thread the list shows unread. Nothing is written.
      const row = await api.findRow(root, channel, reply);
      if (!ticket.isCurrent() || !row) return false;
      return row.unreadReplies > 0 ? practiseThreadRead(visit, scope, row, reply) : true;
    }
    return await api.mark({ rootId: root, newestReply: reply }) === 'current';
  }, [available, root, channel, requests, writer, visit, scope]);
  return available ? { readPage, onShown } : {};
}
